// Pure Ask-mode recipient inference: name, role, description, SOUL.md, skills and keywords are compared with
// the typed request; a hand-picked recipient always wins. No React Native imports so bun tests can drive it.

export interface AskSkill { name?: string; description?: string; }
export interface AskCandidate {
  id: string;
  name: string;
  role?: string;
  description?: string;
  soul?: string;
  skills?: readonly (string | AskSkill)[];
  /** Extra request keywords supplied by a caller (a skill tag, an alias, …). */
  keywords?: readonly string[];
  /** Groups are only auto-picked by their full name; a tap can still choose them by hand. */
  group?: boolean;
}

export interface AskPickState { pickedByHand?: boolean; pickId?: string | null; }

const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['お金', '金額', '料金', '費用', '経費', '予算', '会計', '経理', '支払', '支払い', '購入', '買う', '買い物', '発注', 'レシート', '請求', '見積', '残高', '備品'],
  ['水やり', '水遣り', '散水', '給水', '植物', '温室', 'トマト', '葉', '土', '育てる', '栽培', '世話'],
  ['直す', '直して', '修理', '点検', '整備', '保守', '故障', '壊れ', 'メンテナンス', 'テスト', 'バグ', 'コード', 'プログラム', '修正', 'エラー', '月面車', '望遠鏡'],
  ['朝', 'おはよう', 'たより', '便り', 'お知らせ', '知らせ', 'メール', '連絡', '申し送り', '献立', '昼食', '予定表', 'スケジュール', '予定', 'まとめ', 'とりまとめ', 'ルーティン'],
  ['観測', '調査', '研究', 'リサーチ', '調べる', '調べて', 'まとめる', '写真', '画像', '計測', '測定', '比較', 'グラフ', '表', 'データ', '分析', '論文', '彗星', '星', '流星', 'オーロラ', '記録'],
  ['本', '書籍', '図書', '図書館', '読書', '朗読', '案内', '紹介', 'おすすめ', '小説', '物語', '司書'],
];

const STOP_TERMS = new Set([
  'お願いします', 'お願い', 'ください', 'して', 'します', 'して下さい', 'おはようございます', 'ありがとう',
  'ありがとうございます', 'こんにちは', 'こんばんは', 'おやすみ', 'おやすみなさい',
]);

const fold = (value: string): string =>
  value.normalize('NFKC').toLowerCase().replace(/[*_`#>|]/g, ' ').replace(/\s+/g, ' ').trim();

function termsOf(text: string): Set<string> {
  const out = new Set<string>();
  const normalized = fold(text);
  if (!normalized) return out;
  for (const word of normalized.split(/[\s、。，．,.!?！？・:;／/\\()（）「」『』【】\[\]〜~]+/)) {
    if (word.length >= 2 && !STOP_TERMS.has(word)) out.add(word);
  }
  // Kanji / katakana / Latin runs inside unsegmented Japanese sentences (e.g. 「図書館でおすすめの本」).
  for (const run of normalized.match(/[a-z0-9]+|[\p{Script=Han}]+|[\p{Script=Katakana}ー]+/gu) ?? []) {
    if (run.length >= 1 && !STOP_TERMS.has(run)) out.add(run);
  }
  return out;
}

function fieldText(value: string | undefined): string {
  return value ? fold(value) : '';
}

function skillText(skills: AskCandidate['skills']): string {
  return (skills ?? []).map((s) => typeof s === 'string' ? s : [s.name, s.description].filter(Boolean).join(' ')).join(' ');
}

const termWeight = (term: string): number => term.length <= 1 ? 1.1 : Math.min(term.length, 5) * 1.4;

function fieldScore(text: string, direct: ReadonlySet<string>, expanded: ReadonlySet<string>, weight: number): number {
  if (!text) return 0;
  let sum = 0;
  for (const term of direct) if (text.includes(term)) sum += termWeight(term);
  for (const term of expanded) if (!direct.has(term) && text.includes(term)) sum += termWeight(term) * 0.6;
  return Math.min(sum, 20) * weight;
}

function scoreCandidate(queryNorm: string, direct: ReadonlySet<string>, expanded: ReadonlySet<string>, c: AskCandidate): number {
  const name = fold(c.name);
  // Never route a partial name or generic keyword to a whole room.
  const mentioned = name.length >= 2 && queryNorm.includes(name);
  if (c.group && queryNorm !== name && !mentioned) return 0;
  let score = 0;

  // Name: exact mention is the strongest and unambiguous signal.
  if (name) {
    if (queryNorm === name) score += 320;
    else if (mentioned) score += 220 + name.length * 8;
    else if (name.length === 1 && queryNorm.includes(name)) score += 100;
    else if (queryNorm.length >= 2 && name.includes(queryNorm)) score += 140 + queryNorm.length * 5;
  }

  // Explicit keywords (aliases supplied by callers) score separately from profile prose.
  for (const keyword of c.keywords ?? []) {
    const kw = fold(keyword);
    if (!kw) continue;
    if (queryNorm.includes(kw)) score += 60 + kw.length * 8;
    else if (queryNorm.length >= 2 && kw.includes(queryNorm)) score += 20;
  }

  // Groups are named as a whole; their role (グループ) must not catch generic requests.
  if (c.group) return score;

  score += fieldScore(name, direct, expanded, 8);
  score += fieldScore(fieldText(c.role), direct, expanded, 5);
  score += fieldScore(fieldText(c.description), direct, expanded, 4.5);
  score += fieldScore(fold(skillText(c.skills)), direct, expanded, 4.5);
  score += fieldScore(fieldText(c.soul), direct, expanded, 2);
  return score;
}

/** Lowest score that means a real match rather than a stray syllable in a long profile. */
export const ASK_MIN_SCORE = 3;

/** Infer the best recipient for `query`; null when nothing matches meaningfully. Stable for ties (input order). */
export function inferAskAgent(query: string, candidates: readonly AskCandidate[]): string | null {
  const queryNorm = fold(query);
  if (!queryNorm || !candidates.length) return null;
  const direct = termsOf(query);
  if (!direct.size) return null;

  // A request word triggers its everyday synonym group so 「水やり」 can find 「散水」 and vice versa.
  const expanded = new Set<string>();
  for (const group of SYNONYM_GROUPS) {
    if (!group.some((word) => queryNorm.includes(fold(word)))) continue;
    for (const word of group) {
      const term = fold(word);
      if (term && !direct.has(term)) expanded.add(term);
    }
  }

  let bestId: string | null = null;
  let bestScore = ASK_MIN_SCORE;
  for (const candidate of candidates) {
    const score = scoreCandidate(queryNorm, direct, expanded, candidate);
    if (score > bestScore) {
      bestScore = score;
      bestId = candidate.id;
    }
  }
  return bestId;
}

/** Manual tap always wins; otherwise auto-infer from the current text. */
export function resolveAskPick(query: string, candidates: readonly AskCandidate[], state: AskPickState = {}): string | null {
  if (state.pickedByHand) {
    return state.pickId && candidates.some((c) => c.id === state.pickId) ? state.pickId : null;
  }
  return inferAskAgent(query, candidates);
}

/** Recipient used when the person sends without an explicit or inferred pick (never default to a group). */
export function askFallbackId(candidates: readonly AskCandidate[]): string | null {
  return candidates.find((c) => !c.group)?.id ?? null;
}
