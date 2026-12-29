// Shared approval-card knowledge for Bot Chat and the Inbox (#282). Pure TS: no React Native imports,
// so `poc/test-approval-cards.ts` drives parsing, presentation and the approval.respond selection guard.
import type {
  ApprovalBoundary, ApprovalEffect, ApprovalFileDiff, ApprovalJob, ApprovalKind, CanonicalPendingPrompt,
} from '../../hermes/vendor/gateway-contract.generated';

export type { ApprovalBoundary, ApprovalEffect, ApprovalFileDiff, ApprovalJob, ApprovalKind } from '../../hermes/vendor/gateway-contract.generated';

export const APPROVAL_KINDS: readonly ApprovalKind[] = ['command', 'access', 'network', 'schedule', 'schedule_edit'];

/** The approval fields both the canonical prompt (snapshot / live event) and `approval.pending` carry.
 *  Keys are only present when the wire carried them, so an older owner's prompt stays compact. */
export interface ApprovalDetails {
  approval_kind?: ApprovalKind;
  jobs?: ApprovalJob[];
  /** A non-empty `jobs` field that could not be read safely: allow stays blocked, deny remains possible. */
  jobs_invalid?: true;
  optional?: boolean;
  why?: string;
  effect?: ApprovalEffect;
  file_diff?: ApprovalFileDiff;
  runs_on?: string;
  boundary?: ApprovalBoundary;
  deadline_at?: number;
  remaining_s?: number;
  restored?: boolean;
}

/** A canonical prompt as the chat screen keeps it: the contract fields plus the normalized details above. */
export type ApprovalPrompt = Omit<CanonicalPendingPrompt,
  'approval_kind' | 'jobs' | 'optional' | 'why' | 'effect' | 'file_diff' | 'deadline_at' | 'remaining_s' | 'restored'
> & ApprovalDetails & {
  kind: 'approval' | 'clarify';
  prompt_id: string;
  execution_generation: number;
  choices: string[];
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined =>
  allowed.includes(v as T) ? (v as T) : undefined;

const parseApprovalKind = (raw: unknown): ApprovalKind | undefined =>
  oneOf(raw, APPROVAL_KINDS);

const isPositiveSafeInteger = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/** All-or-nothing: a non-empty jobs array with a bad or duplicate index is invalid, never a plain approval. */
const parseApprovalJobs = (raw: unknown): { jobs?: ApprovalJob[]; invalid?: true } | undefined => {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return { invalid: true };
  if (!raw.length) return undefined;
  const seen = new Set<number>();
  const jobs: ApprovalJob[] = [];
  for (const job of raw) {
    if (!isRecord(job) || !isPositiveSafeInteger(job.index) || seen.has(job.index)) return { invalid: true };
    seen.add(job.index);
    jobs.push({
      index: job.index,
      name: isString(job.name) ? job.name : '',
      summary: isString(job.summary) ? job.summary : '',
    });
  }
  return { jobs };
};

const EFFECT_ACTIONS = ['send', 'draft', 'delete'] as const;
const parseApprovalEffect = (raw: unknown): ApprovalEffect | undefined => {
  if (!isRecord(raw)) return undefined;
  const action = oneOf(raw.action, EFFECT_ACTIONS);
  if (!action) return undefined;
  const effect: ApprovalEffect = {
    action,
    recipients: Array.isArray(raw.recipients) ? raw.recipients.filter(isString) : [],
    unreadable: Array.isArray(raw.unreadable) ? raw.unreadable.filter(isString) : [],
  };
  if (raw.account === null || isString(raw.account)) effect.account = raw.account;
  if (typeof raw.reversible === 'boolean' || raw.reversible === null) effect.reversible = raw.reversible;
  return effect;
};

const parseApprovalFileDiff = (raw: unknown): ApprovalFileDiff | undefined => {
  if (!isRecord(raw) || !isString(raw.path) || !raw.path.trim() || !isString(raw.diff) || !raw.diff.trim()) return undefined;
  const diff: ApprovalFileDiff = { path: raw.path, diff: raw.diff };
  if (typeof raw.partial === 'boolean') diff.partial = raw.partial;
  return diff;
};

const BACKEND_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const parseApprovalRunsOn = (raw: unknown): string | undefined =>
  isString(raw) && BACKEND_NAME.test(raw) ? raw : undefined;

const SOURCES = ['verified', 'configured', 'unknown'] as const;
const parseApprovalBoundary = (raw: unknown): ApprovalBoundary | undefined => {
  if (!isRecord(raw)) return undefined;
  const mounts = isRecord(raw.mounts) ? raw.mounts : undefined;
  const network = isRecord(raw.network) ? raw.network : undefined;
  const host = oneOf(raw.host, ['tool_host', 'device'] as const);
  const availability = oneOf(raw.availability, ['verified', 'configured', 'unavailable', 'unknown'] as const);
  const scope = oneOf(mounts?.scope, ['host', 'device', 'listed', 'unknown'] as const);
  const mountSource = oneOf(mounts?.source, SOURCES);
  const policy = oneOf(network?.policy, ['unrestricted', 'on', 'off', 'unknown'] as const);
  const networkSource = oneOf(network?.source, SOURCES);
  if (!host || !availability || !mounts || !network || !scope || !mountSource || !policy || !networkSource) return undefined;
  return {
    ...raw,
    host,
    availability,
    mounts: {
      ...mounts,
      scope,
      source: mountSource,
      ...(Array.isArray(mounts.paths) ? { paths: mounts.paths.filter(isString) } : {}),
    },
    network: { ...network, policy, source: networkSource },
  } as ApprovalBoundary;
};

/** The normalized details present on a canonical prompt, `approval.pending` entry or live request payload. */
export function pickApprovalDetails(raw: unknown): ApprovalDetails {
  const details: ApprovalDetails = {};
  if (!isRecord(raw)) return details;
  // Canonical prompts name the approval kind `approval_kind`; `approval.pending` and server requests use `kind`.
  const approvalKind = parseApprovalKind(raw.approval_kind) ?? parseApprovalKind(raw.kind);
  if (approvalKind) details.approval_kind = approvalKind;
  const jobs = parseApprovalJobs(raw.jobs);
  if (jobs?.invalid || raw.jobs_invalid === true) details.jobs_invalid = true;
  else if (jobs?.jobs?.length) details.jobs = jobs.jobs;
  if (typeof raw.optional === 'boolean') details.optional = raw.optional;
  if (isString(raw.why) && raw.why.trim()) details.why = raw.why;
  const effect = parseApprovalEffect(raw.effect);
  if (effect) details.effect = effect;
  const fileDiff = parseApprovalFileDiff(raw.file_diff);
  if (fileDiff) details.file_diff = fileDiff;
  const runsOn = parseApprovalRunsOn(raw.runs_on);
  if (runsOn) details.runs_on = runsOn;
  const boundary = parseApprovalBoundary(raw.boundary);
  if (boundary) details.boundary = boundary;
  if (isFiniteNumber(raw.deadline_at)) details.deadline_at = raw.deadline_at;
  if (isFiniteNumber(raw.remaining_s)) details.remaining_s = raw.remaining_s;
  if (typeof raw.restored === 'boolean') details.restored = raw.restored;
  return details;
}

export interface NormalizePromptOptions {
  kind?: unknown;
  generation?: number;
  /** Legacy approval events omitted `choices`; the chat falls back to once/deny as it did before. */
  legacyApprovalChoices?: boolean;
}

/** A canonical snapshot prompt or `approval.request` / `clarify.request` payload, keeping every card field. */
export function normalizeCanonicalPrompt(raw: unknown, options: NormalizePromptOptions = {}): ApprovalPrompt | null {
  if (!isRecord(raw)) return null;
  const kind = options.kind === 'approval' || options.kind === 'clarify' ? options.kind
    : raw.kind === 'approval' || raw.kind === 'clarify' ? raw.kind : null;
  if (!kind) return null;
  const promptId = isString(raw.prompt_id) ? raw.prompt_id : isString(raw.request_id) ? raw.request_id : '';
  if (!promptId) return null;
  const generation = isFiniteNumber(raw.execution_generation) ? raw.execution_generation : options.generation;
  if (!isFiniteNumber(generation)) return null;
  const choices = Array.isArray(raw.choices)
    ? raw.choices.filter(isString)
    : kind === 'approval' && raw.choices == null && options.legacyApprovalChoices ? ['once', 'deny'] : [];
  const card: ApprovalPrompt = { kind, prompt_id: promptId, execution_generation: generation, choices };
  for (const key of ['command', 'description', 'question'] as const) {
    if (isString(raw[key])) card[key] = raw[key];
  }
  if (typeof raw.multi_select === 'boolean') card.multi_select = raw.multi_select;
  if (isRecord(raw.edit)) card.edit = raw.edit;
  if (isFiniteNumber(raw.timeout_s)) card.timeout_s = raw.timeout_s;
  if (isFiniteNumber(raw.created_at)) card.created_at = raw.created_at;
  return { ...card, ...pickApprovalDetails(raw) };
}

export function normalizeCanonicalPrompts(raws: readonly unknown[] | null | undefined): ApprovalPrompt[] {
  return (raws ?? []).flatMap((raw) => {
    const card = normalizeCanonicalPrompt(raw, { legacyApprovalChoices: true });
    return card ? [card] : [];
  });
}

// ---- Selection ----

const approvalJobIndexes = (jobs: readonly ApprovalJob[] | null | undefined): number[] =>
  (jobs ?? []).map((job) => job.index);

/** The default selection is every job, in the card's own order (index numbers are the wire's 1-based ids). */
export const defaultApprovalSelection = approvalJobIndexes;

/** Whether two job lists are the same rows in the same order (ids and visible text). */
export function sameApprovalJobs(
  a: readonly ApprovalJob[] | null | undefined,
  b: readonly ApprovalJob[] | null | undefined,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((job, position) => {
    const other = right[position];
    return job.index === other.index && (job.name ?? '') === (other.name ?? '')
      && (job.summary ?? '') === (other.summary ?? '');
  });
}

/** Only job indices on the card, deduplicated and kept in the card's original order. */
export function normalizeApprovalSelection(
  jobs: readonly ApprovalJob[] | null | undefined,
  selected: readonly number[] | null | undefined,
): number[] {
  const wanted = new Set(selected ?? []);
  const seen = new Set<number>();
  return approvalJobIndexes(jobs).filter((index) => {
    if (!wanted.has(index) || seen.has(index)) return false;
    seen.add(index);
    return true;
  });
}

export function toggleApprovalJob(
  jobs: readonly ApprovalJob[] | null | undefined,
  selected: readonly number[] | null | undefined,
  index: number,
): number[] {
  if (!(jobs ?? []).some((job) => job.index === index)) return normalizeApprovalSelection(jobs, selected);
  const current = new Set(selected === null || selected === undefined
    ? defaultApprovalSelection(jobs)
    : normalizeApprovalSelection(jobs, selected));
  if (current.has(index)) current.delete(index);
  else current.add(index);
  return approvalJobIndexes(jobs).filter((value) => current.has(value));
}

export interface ApprovalJobsSummary {
  total: number;
  selected: number;
  all: boolean;
  none: boolean;
  canAllow: boolean;
  /** `3 件中 2 件を選択`. */
  text: string;
  /** Shown while nothing is selected; an allow must never go out then. */
  hint: string | null;
}

export function approvalSelectionSummary(
  jobs: readonly ApprovalJob[] | null | undefined,
  selected: readonly number[] | null | undefined,
  jobsInvalid = false,
): ApprovalJobsSummary {
  const all = defaultApprovalSelection(jobs);
  const picked = selected === null || selected === undefined ? all : normalizeApprovalSelection(jobs, selected);
  const total = all.length;
  const count = picked.length;
  const none = total > 0 && count === 0;
  return {
    total,
    selected: count,
    all: !jobsInvalid && total > 0 && count === total,
    none: !jobsInvalid && none,
    canAllow: !jobsInvalid && (total === 0 || count > 0),
    text: total ? `${total} 件中 ${count} 件を選択` : '',
    hint: jobsInvalid ? 'ジョブの情報を読み取れませんでした。拒否のみできます'
      : none ? '許可するジョブを 1 つ以上選択してください' : null,
  };
}

const validApprovalJobIndexes = (jobs: readonly ApprovalJob[]): number[] | null => {
  const seen = new Set<number>();
  const indexes: number[] = [];
  for (const job of jobs) {
    if (!isRecord(job) || !isPositiveSafeInteger(job.index) || seen.has(job.index)) return null;
    seen.add(job.index);
    indexes.push(job.index);
  }
  return indexes;
};

export type ApprovalRespondPlan =
  | {
    ok: true;
    params: {
      session_id: string;
      execution_generation: number;
      prompt_id: string;
      choice: string;
      include?: number[];
      profile?: string;
    };
  }
  | { ok: false; reason: 'selection_required' | 'invalid_selection' };

/**
 * The one approval.respond payload builder. A batched card's allow always names its kept jobs as the
 * 1-based `include` list (Hermes refuses an allow without it and reads an empty one as nothing kept;
 * an older peer might read either as every job, so this client never sends that). Deny never carries
 * `include` and stays possible with every box unticked.
 */
export function approvalRespondParams(input: {
  sessionId: string;
  profile?: string;
  promptId: string;
  generation: number;
  choice: string;
  jobs?: readonly ApprovalJob[] | null;
  jobsInvalid?: boolean;
  selection?: readonly number[] | null;
}): ApprovalRespondPlan {
  const jobs = input.jobs ?? [];
  let include: number[] | undefined;
  if (input.choice !== 'deny') {
    if (input.jobsInvalid) return { ok: false, reason: 'invalid_selection' };
    if (jobs.length) {
      const allowedIndexes = validApprovalJobIndexes(jobs);
      if (!allowedIndexes) return { ok: false, reason: 'invalid_selection' };
      const selection = input.selection;
      if (!Array.isArray(selection) || selection.length === 0) return { ok: false, reason: 'selection_required' };
      const allowed = new Set(allowedIndexes);
      const selected = new Set<number>();
      for (const value of selection) {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || !allowed.has(value)) {
          return { ok: false, reason: 'invalid_selection' };
        }
        selected.add(value);
      }
      include = normalizeApprovalSelection(jobs, [...selected]);
      if (!include.length) return { ok: false, reason: 'selection_required' };
    }
  }
  return {
    ok: true,
    params: {
      session_id: input.sessionId,
      execution_generation: input.generation,
      prompt_id: input.promptId,
      choice: input.choice,
      ...(include ? { include } : {}),
      ...(input.profile !== undefined ? { profile: input.profile } : {}),
    },
  };
}

// ---- Presentation ----

export interface ApprovalNotice {
  tone: 'info' | 'warn';
  text: string;
}

export interface ApprovalEffectFacts {
  title: string;
  lines: string[];
}

export interface ApprovalFactsPresentation {
  kindLabel: string | null;
  why: string | null;
  effect: ApprovalEffectFacts | null;
  runsOn: string | null;
  boundaryLines: string[];
}

export interface ApprovalDiffLine {
  kind: 'add' | 'remove' | 'context';
  text: string;
}

export interface ApprovalDiffPresentation {
  path: string;
  summary: string;
  additions: number;
  removals: number;
  lines: ApprovalDiffLine[];
  partialNote: string | null;
}

const KIND_LABELS: Record<ApprovalKind, string | null> = {
  command: null,
  access: 'フォルダーアクセス',
  network: 'サイトへのアクセス',
  schedule: 'ジョブのスケジュール',
  schedule_edit: 'ジョブの変更',
};

export function approvalHeading(card: Pick<ApprovalDetails, 'approval_kind' | 'jobs'> & {
  description?: string | null;
}): string {
  const description = card.description?.trim();
  if (description) return description;
  const kind = card.approval_kind ?? 'command';
  if (kind === 'schedule' || (card.jobs?.length ?? 0) > 1) {
    return (card.jobs?.length ?? 0) > 1 ? 'これらのジョブをスケジュールしますか？' : 'ジョブをスケジュールしますか？';
  }
  if (kind === 'schedule_edit') return 'ジョブの変更を許可しますか？';
  if (kind === 'access') return 'フォルダーへのアクセスを許可しますか？';
  if (kind === 'network') return 'サイトへのアクセスを許可しますか？';
  return 'コマンドの実行を許可しますか？';
}

function formatRemainingSeconds(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s < 60) return `${s} 秒`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} 分`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h} 時間 ${rem} 分` : `${h} 時間`;
}

const localClock = (ms: number): string => {
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

export function approvalDeadlineText(
  card: Pick<ApprovalDetails, 'deadline_at' | 'remaining_s'>,
  nowMs = Date.now(),
): string | null {
  const deadline = isFiniteNumber(card.deadline_at) ? card.deadline_at * 1000 : null;
  const remaining = deadline !== null
    ? Math.max(0, (deadline - nowMs) / 1000)
    : isFiniteNumber(card.remaining_s) ? Math.max(0, card.remaining_s) : null;
  if (remaining === null) return null;
  if (remaining <= 0) return deadline !== null ? `期限 ${localClock(deadline)}（期限切れ）` : '期限切れ';
  const left = `残り ${formatRemainingSeconds(remaining)}`;
  return deadline !== null ? `期限 ${localClock(deadline)}（${left}）` : left;
}

export function approvalNotices(
  card: Pick<ApprovalDetails, 'optional' | 'restored' | 'deadline_at' | 'remaining_s' | 'boundary' | 'jobs_invalid'> & { kind?: 'approval' | 'clarify' },
  kind: 'approval' | 'clarify' = card.kind ?? 'approval',
  nowMs = Date.now(),
): ApprovalNotice[] {
  const notices: ApprovalNotice[] = [];
  if (card.jobs_invalid) notices.push({ tone: 'warn', text: 'ジョブの情報を読み取れませんでした。この依頼は拒否のみできます。' });
  if (card.restored) notices.push({ tone: 'info', text: kind === 'clarify' ? '復元された質問です' : '復元された依頼です' });
  const deadline = approvalDeadlineText(card, nowMs);
  if (deadline) notices.push({ tone: 'info', text: deadline });
  if (card.optional) notices.push({ tone: 'info', text: '任意の提案です。次のメッセージを送るか、拒否すると見送れます。' });
  if (card.boundary?.availability === 'unavailable') {
    notices.push({
      tone: 'warn',
      text: '現在利用できません。このコマンドは実行されず、Hermes が別の場所で代わりに実行することもありません。',
    });
  }
  return notices;
}

function approvalRunsOnText(runsOn: string): string {
  const label = runsOn === 'device'
    ? 'あなたのコンピューターで実行（このアプリ経由で、エージェントのマシンやサンドボックスの外で実行されます）'
    : runsOn === 'ssh' ? 'エージェントのSSHホストで実行'
      : runsOn === 'docker' ? 'エージェントのDockerコンテナで実行'
        : ['modal', 'managed_modal', 'daytona', 'vercel_sandbox'].includes(runsOn) ? 'エージェントのクラウドサンドボックスで実行'
          : runsOn === 'local' ? 'エージェントのツールホストで実行'
            : `エージェントの${runsOn}環境で実行`;
  return `実行先: ${label}`;
}

const SOURCE_LABELS = { verified: '確認済み', configured: '設定値', unknown: '不明' } as const;
const MOUNT_PATH_CAP = 12;

function approvalBoundaryLines(boundary: ApprovalBoundary): string[] {
  const lines = [
    `実行場所: ${boundary.host === 'device' ? 'このコンピューター' : 'エージェントのツールホスト'}`,
    `利用可否: ${{
      verified: '今確認済み', configured: '設定済み（未確認）', unavailable: '利用不可', unknown: '不明',
    }[boundary.availability]}`,
  ];
  const mounts = boundary.mounts;
  let files: string;
  if (mounts.scope === 'listed') {
    const paths = Array.isArray(mounts.paths) ? mounts.paths.filter((path) => typeof path === 'string' && path.length) : null;
    if (!paths) files = '報告なし';
    else if (!paths.length) files = 'マウントされたフォルダーなし';
    else {
      const shown = paths.slice(0, MOUNT_PATH_CAP);
      const more = paths.length - shown.length;
      files = `${shown.join('、')}${more > 0 ? `、ほか ${more} 件` : ''}`;
    }
  } else files = mounts.scope === 'host' ? 'そのマシン全体' : mounts.scope === 'device' ? 'このコンピューター全体' : '報告なし';
  if (mounts.host_access) files += '・ホストアクセス有効';
  lines.push(`ファイル: ${files}（${SOURCE_LABELS[mounts.source]}）`);
  lines.push(`ネットワーク: ${{
    unrestricted: 'サンドボックス制限なし', on: 'オン', off: 'オフ', unknown: '報告なし',
  }[boundary.network.policy]}（${SOURCE_LABELS[boundary.network.source]}）`);
  return lines;
}

export function approvalFacts(card: ApprovalDetails): ApprovalFactsPresentation {
  const kind = card.approval_kind ?? 'command';
  const why = card.why?.trim() ? `理由: ${card.why.trim()}` : null;
  let effect: ApprovalEffectFacts | null = null;
  if (card.effect) {
    const e = card.effect;
    const action = e.action === 'draft' ? '下書き先' : e.action === 'delete' ? '削除対象' : '送信先';
    const recipients = e.recipients?.length ? e.recipients.join('、') : '受信者は確認できていません';
    const lines = [`${action}: ${recipients}`];
    if (e.action === 'draft') lines.push('下書きとして保存され、送信はされません。');
    lines.push(`実行アカウント: ${typeof e.account === 'string' && e.account ? e.account : '不明（まだ確認できていません）'}`);
    lines.push(e.reversible === true ? '元に戻せます。' : e.reversible === false ? '元に戻せません。' : '元に戻せるかは不明です。');
    if (e.unreadable?.length) lines.push(`確認できていない項目: ${e.unreadable.join('、')}`);
    effect = { title: '影響', lines };
  }
  return {
    kindLabel: KIND_LABELS[kind],
    why,
    effect,
    runsOn: card.runs_on ? approvalRunsOnText(card.runs_on) : null,
    boundaryLines: card.boundary ? approvalBoundaryLines(card.boundary) : [],
  };
}

function parseApprovalDiff(diff: string): {
  lines: ApprovalDiffLine[];
  additions: number;
  removals: number;
  hunks: number;
} {
  const rawLines = diff.replace(/\r\n/g, '\n').split('\n');
  const lines: ApprovalDiffLine[] = [];
  let additions = 0;
  let removals = 0;
  let hunks = 0;
  const firstHunk = rawLines.findIndex((line) => line.startsWith('@@'));
  const body = firstHunk >= 0
    ? rawLines.slice(firstHunk)
    : rawLines.filter((line) => !/^(?:diff --git |index |--- |\+\+\+ )/.test(line));
  for (const line of body) {
    if (line.startsWith('@@')) {
      if (firstHunk >= 0) hunks += 1;
      continue;
    }
    if (line.startsWith('\\')) continue;
    if (line.startsWith('+')) {
      additions += 1;
      lines.push({ kind: 'add', text: line.slice(1) });
    } else if (line.startsWith('-')) {
      removals += 1;
      lines.push({ kind: 'remove', text: line.slice(1) });
    } else if (line.startsWith(' ')) {
      lines.push({ kind: 'context', text: line.slice(1) });
    } else if (line.length) {
      lines.push({ kind: 'context', text: line });
    }
  }
  return { lines, additions, removals, hunks };
}

export function approvalFileDiffPresentation(fileDiff: ApprovalFileDiff): ApprovalDiffPresentation {
  const parsed = parseApprovalDiff(fileDiff.diff);
  return {
    path: fileDiff.path,
    summary: `追加 ${parsed.additions} 行・削除 ${parsed.removals} 行`,
    additions: parsed.additions,
    removals: parsed.removals,
    lines: parsed.lines,
    partialNote: fileDiff.partial ? '長い変更のため、中間を省略しています' : null,
  };
}
