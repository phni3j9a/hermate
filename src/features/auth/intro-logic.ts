// Pure copy, timing, layout and navigation rules for the first-run Intro (#262 / mock intro.js).
// No React Native / Skia imports so `bun poc/test-intro*.ts` can drive everything directly.
import { AGENT_PALETTE } from '../../theme/tokens';

export type IntroPhase = 'cover' | 'touch' | 'ask' | 'work' | 'big' | 'allow' | 'done';
export const INTRO_PHASES: readonly IntroPhase[] = ['cover', 'touch', 'ask', 'work', 'big', 'allow', 'done'];

/** The six dedicated practice bodies (mock CAST + MATES). They never touch the real roster. */
export const INTRO_CAST = [
  { id: 'luna', name: 'ルナ', role: '月面図書館の案内役', color: AGENT_PALETTE[0].light, darkColor: AGENT_PALETTE[0].dark, face: 'sora', state: 'idle' },
  { id: 'research', name: 'リサーチ', role: '星の観測記録の整理', color: AGENT_PALETTE[1].light, darkColor: AGENT_PALETTE[1].dark, face: 'tomo', state: 'idle' },
  { id: 'letter', name: '広報', role: '基地の朝の予定のとりまとめ', color: AGENT_PALETTE[2].light, darkColor: AGENT_PALETTE[2].dark, face: 'ren', state: 'idle' },
  { id: 'mech', name: '整備士', role: '月面車と望遠鏡の保守', color: AGENT_PALETTE[4].light, darkColor: AGENT_PALETTE[4].dark, face: 'haru', state: 'idle' },
  { id: 'garden', name: '温室管理', role: '温室の散水と温度の管理', color: AGENT_PALETTE[3].light, darkColor: AGENT_PALETTE[3].dark, face: 'tsumugi', state: 'idle' },
  { id: 'money', name: '経理', role: '備品の購入と予算の管理', color: AGENT_PALETTE[5].light, darkColor: AGENT_PALETTE[5].dark, face: 'yui', state: 'idle' },
] as const;

export interface IntroTry {
  readonly q: string;
  readonly s: readonly string[];
  readonly a: string;
}
/** Three practice requests; nothing is ever sent (mock TRY). */
export const INTRO_TRIES: readonly IntroTry[] = [
  { q: '今日の予定をまとめて', s: ['予定表を確認', '天気を確認'], a: '10時に打ち合わせ、15時に歯科の予約があります。夕方から雨の予報です。' },
  { q: 'ダウンロードフォルダを整理して', s: ['214件を確認', '種類ごとに分類'], a: '214件を3種類に分けました。削除したファイルはありません。' },
  { q: '毎朝7時にニュースをまとめて', s: ['ルーティンを作成'], a: '毎朝7時にお届けします。最初の配信は明日です。' },
];

/** Mock COVER: light/dark pairs for the sky, lower coral ground, face and ink. */
export const INTRO_COVER_PALETTE = {
  sky: { light: '#7ABADC', dark: '#2B4C61' },
  low: { light: '#EFA29B', dark: '#673F42' },
  white: { light: '#FFFFFF', dark: '#DCDFE4' },
  ink: { light: '#383A42', dark: '#21252B' },
} as const;

// ---- Copy (mock inSay / inDraw / labels) --------------------------------------------------------------
export const INTRO_HEADINGS: Record<IntroPhase, string> = {
  cover: '',
  touch: '触れると、会話が始まります',
  ask: 'ひとことで、依頼できます',
  work: 'あとは、任せておけます',
  big: '待っている相手ほど、大きくなります',
  allow: '確認が必要な操作は、先に聞きます',
  done: '許可するまで、実行しません',
};
export const INTRO_BODIES: Record<IntroPhase, string | null> = {
  cover: null,
  touch: 'エージェントに触れてみてください。',
  ask: '試しに、ひとつ選んでください。練習なので、実際には送信しません。',
  work: 'アプリを閉じても、作業は PC で続きます。',
  big: 'いちばん大きい相手に触れて、用件を確認します。',
  allow: null,
  done: '今回だけの許可も、この会話中だけの許可もできます。',
};
export const INTRO_COVER_LEAD = '自分の PC で動くエージェントに、どこからでも依頼。';
export const INTRO_START_LABEL = 'はじめる';
export const INTRO_SIGN_IN_LABEL = 'Hermes を使っている方はサインイン';
export const INTRO_WORK_NEXT_LABEL = '次へ';
export const INTRO_DONE_CONNECT_LABEL = 'PC につなぐ';
export const INTRO_DONE_CLOSE_LABEL = '使い方を閉じる';
export const INTRO_SKIP_LABEL = 'スキップ';
export const INTRO_CLOSE_LABEL = '閉じる';
export const INTRO_BACK_LABEL = '戻る';
export const INTRO_APPROVAL = {
  eyebrow: '経理が許可を待っています',
  title: '請求書を3件、取引先に送信する',
  amount: '合計 128,400円',
  deny: '拒否',
  hold: '長押しで許可',
  holding: '押し続けてください',
  tapAllow: '長押しせずに許可する',
  confirmTitle: 'この操作を許可しますか？',
  confirmBody: '練習なので、実際には送信しません。',
  confirmAllow: '許可する',
  cancel: 'キャンセル',
} as const;
export const INTRO_BIG_LABEL_QUESTION = '請求書を3件、送信してよいですか？';
export const INTRO_DONE_SENT = '請求書を3件、送信しました';
export const INTRO_DONE_DENIED = '請求書は送信していません';

export function introDoneText(yes: boolean): string { return yes ? INTRO_DONE_SENT : INTRO_DONE_DENIED; }
export function introDoneButtonLabel(again: boolean): string { return again ? INTRO_DONE_CLOSE_LABEL : INTRO_DONE_CONNECT_LABEL; }
export function introSkipLabel(again: boolean): string { return again ? INTRO_CLOSE_LABEL : INTRO_SKIP_LABEL; }
export function introTapLabel(phase: IntroPhase, moneyName = '経理'): string | null {
  if (phase === 'touch') return 'エージェントに触れて、会話を始める';
  if (phase === 'big') return `${moneyName}に触れて、用件を確認する`;
  return null;
}
export function introBigLabel(): { name: string; question: string } {
  return { name: '経理', question: INTRO_BIG_LABEL_QUESTION };
}

// ---- Flow / navigation (mock ORDER, inBack, inNext, inEnd, swipe) --------------------------------------
export type IntroBackAction = 'close' | IntroPhase | null;
export type IntroNextAction = 'start' | 'end' | IntroPhase;

export function introBackAction(phase: IntroPhase, again: boolean): IntroBackAction {
  const i = INTRO_PHASES.indexOf(phase);
  if (i <= (again ? 1 : 0)) return again ? 'close' : null;
  if (phase === 'big') return INTRO_PHASES[2]; // ask
  if (phase === 'done') return INTRO_PHASES[4]; // big
  return INTRO_PHASES[i - 1] ?? null;
}

export function introNextAction(phase: IntroPhase): IntroNextAction {
  if (phase === 'cover') return 'start';
  if (phase === 'allow' || phase === 'done') return 'end';
  const i = INTRO_PHASES.indexOf(phase);
  return INTRO_PHASES[i + 1] ?? 'end';
}

/** Skipping or finishing: replay closes back to settings; first run moves on to Welcome. */
export function introSkipAction(again: boolean): 'close' | 'welcome' {
  return again ? 'close' : 'welcome';
}

export function introSwipeAction(dx: number, dy: number): 'next' | 'back' | null {
  if (Math.abs(dx) > INTRO_SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * INTRO_SWIPE_RATIO) return dx < 0 ? 'next' : 'back';
  return null;
}
export const INTRO_SWIPE_MIN = 64;
export const INTRO_SWIPE_RATIO = 1.8;

/** Three progress marks: big is the 2nd lesson, allow/done the 3rd (mock inDraw index map). */
export function introStepIndex(phase: IntroPhase): number {
  if (phase === 'big') return 1;
  if (phase === 'allow' || phase === 'done') return 2;
  return 0;
}
export function introStepLabel(phase: IntroPhase): string {
  return `3つのうち${introStepIndex(phase) + 1}つ目`;
}

/** Hero body index: money for big/allow/done, luna everywhere else (mock intro.face). */
export function introHeroIndex(phase: IntroPhase): number {
  return phase === 'big' || phase === 'allow' || phase === 'done' ? 5 : 0;
}

// ---- Layout / motion measurements (mock inBox, coverS, inLead, introSc.face/tick) ----------------------
export interface IntroBox { x0: number; y0: number; x1: number; y1: number; }

export function introBox(width: number, barTop: number, textTop: number, phase: IntroPhase): IntroBox {
  const y0 = barTop + (phase === 'cover' ? 4 : 54);
  const y1 = Math.max(y0 + 90, textTop - 12);
  return { x0: 7, y0, x1: width - 7, y1 };
}
/** Mock coverS(): the logo scale for the cover screen. */
export function introCoverScale(width: number, box: IntroBox): number {
  return Math.min((width * 0.74) / 800, ((box.y1 - box.y0) * 0.84) / 744, 0.46);
}
/** Mock inLead(): vertical lead that centers face + talk above the bottom copy. */
export function introLead(box: IntroBox, phase: IntroPhase, height: number): number {
  const small = height < 640;
  const reserve = phase === 'done' ? 120 : small ? 210 : 300;
  return Math.max(4, Math.min(150, (box.y1 - box.y0 - reserve) * 0.46));
}
export const INTRO_DEFAULT_GAP_RATIO = 31 / 42;
export type IntroFaceTarget = readonly [y: number, h: number, gapRatio: number];

/** Mock boot wrapper + introSc.face(): target face anchor [y, h, gap ratio]. */
export function introFaceTarget(phase: IntroPhase, width: number, height: number, box: IntroBox, age: number, out: number, reduced = false): IntroFaceTarget {
  const mid = (box.y0 + box.y1) / 2;
  if (phase === 'cover') {
    const s = introCoverScale(width, box);
    if (out > 0) return [mid, 62, 0.72];
    // Reduced motion skips the entrance: the finished logo face is already at the centre.
    return [reduced || age >= INTRO_COVER_SHIFT_AT ? mid : height / 2, 200 * s, 0.69];
  }
  if (phase === 'work' || phase === 'done') {
    const h = introWorkFaceHeight(height);
    return [box.y0 + introLead(box, phase, height) + h / 2, h, INTRO_DEFAULT_GAP_RATIO];
  }
  return [mid, Math.max(38, Math.min(62, (box.y1 - box.y0) * 0.22)), INTRO_DEFAULT_GAP_RATIO];
}
export function introWorkFaceHeight(height: number): number { return height < 640 ? 42 : 56; }
/** Mock tick: where #introTalk is placed in work/done. */
export function introTalkTop(box: IntroBox, phase: IntroPhase, height: number): number {
  return box.y0 + introLead(box, phase, height) + introWorkFaceHeight(height) + (height < 640 ? 14 : 34);
}
/** Bottom copy top from its measured height (absolute bottom=bottomPad). */
export function introTextTop(height: number, bottomPad: number, textHeight: number): number {
  return height - bottomPad - textHeight;
}
/** Card eat target: the expanded hero's mouth (mock money.mouthAt with e=1). */
export function introMouth(face: { x: number; y: number; h: number }): { x: number; y: number } {
  return { x: face.x, y: face.y + face.h * 1.5 };
}

// ---- Timing --------------------------------------------------------------------------------------------
export const INTRO_COVER_OUT_SECONDS = 0.5;
export const INTRO_COVER_SHIFT_AT = 0.75;
export const INTRO_GHOST_DELAY = 1.5;
export const INTRO_GHOST_PERIOD = 2.7;
export const INTRO_BIG_LABEL_DELAY = 1.1;
export const INTRO_BIG_LABEL_MIN_RADIUS = 74;
export const INTRO_HOLD_MS = 720;
export const INTRO_WORK_STEP_MS = 620;
export const INTRO_WORK_ANSWER_MS = 760;
export const INTRO_EAT_MS = 760;
export const INTRO_EAT_MOUTH_OPEN_MS = 160;
export const INTRO_EAT_DONE_EXTRA_MS = 340;
export const INTRO_TOSS_MS = 520;
/** Hold-button idle hint (mock --v pulse): starts 1.6s after entry, 3.2s period, sine bump .24. */
export const INTRO_HINT = {
  delayMs: 1600, riseMs: 450, fallMs: 450, restMs: 2300, peak: 0.24,
} as const;

export interface IntroOutcomeTiming {
  mouthOpenMs: number; landMs: number; doneMs: number; tossMs: number;
}
/** Reduced motion skips the eat / toss choreography and advances immediately. */
export function introOutcomeTiming(reduced: boolean): IntroOutcomeTiming {
  if (reduced) return { mouthOpenMs: 0, landMs: 0, doneMs: 0, tossMs: 0 };
  return {
    mouthOpenMs: INTRO_EAT_MOUTH_OPEN_MS,
    landMs: INTRO_EAT_MS,
    doneMs: INTRO_EAT_MS + INTRO_EAT_DONE_EXTRA_MS,
    tossMs: INTRO_TOSS_MS,
  };
}

/** Mock pace(): work steps wait 620 ms each, answer 760 ms later; reduced motion is immediate. */
export function introWorkDelay(kind: 'step' | 'answer', reduced: boolean): number {
  if (reduced) return 0;
  return kind === 'step' ? INTRO_WORK_STEP_MS : INTRO_WORK_ANSWER_MS;
}

/** Ghost finger keyframes (mock drawGhost) for `u = seconds since phase start - 1.5`. */
export function introGhostFrame(u: number, dark: boolean) {
  const T = INTRO_GHOST_PERIOD;
  const q = ((u % T) + T) % T;
  const cycle = Math.floor(u / T);
  const a = q < 0.3 ? q / 0.3 : q < 0.95 ? 1 : Math.max(0, Math.min(1, 1 - (q - 0.95) / 0.3));
  const s = q < 0.5
    ? 1.35 + (0.9 - 1.35) * Math.max(0, Math.min(1, q / 0.5))
    : 0.9 + (1.2 - 0.9) * Math.max(0, Math.min(1, (q - 0.7) / 0.4));
  const ripple = q > 0.5 && q < 1.5 ? { radius: 20 + ((q - 0.5) / 1) * 34, alpha: 0.8 * (1 - (q - 0.5) / 1) } : null;
  return { q, cycle, alpha: a, scale: s, ripple, pokeDue: q > 0.5, dark };
}

/** Cover panel cut depth / face polygon inputs, shared by renderer and tests. */
export function coverGeometry(width: number, height: number, box: IntroBox, face: { x: number; y: number }, tip: number, edge: number, up: number, dn: number, reduced: boolean, t: number, age: number) {
  const s = introCoverScale(width, box);
  const cx = width / 2, cy = face.y;
  const far = Math.max(cy, height - cy) + 90;
  const br = reduced ? 0 : Math.sin(t * 1.7) * 5 * s * Math.max(0, Math.min(1, age - 2));
  return {
    s, cx, cy,
    hw: (width / 2 + 120) + (400 * s - (width / 2 + 120)) * edge + (up + dn) * 9 * s,
    hh: far + (372 * s - far) * edge,
    bt: far + (148 * s - far) * tip,
    R: 214 * s,
    br,
  };
}
