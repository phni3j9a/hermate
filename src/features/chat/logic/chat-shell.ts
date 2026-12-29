// Pure layout/state helpers for the Agent conversation shell (#229 Phase 5a). No React Native imports so Bun
// tests can drive the header geometry, swipe-to-back curve, composer action and sidebar row metadata.

/** Height of the conversation header below the safe-area top (face + name + context row). */
export const CHAT_HEADER_HEIGHT = 136;
/** The header's title button: the face area with the name under it, one target that opens the profile / group detail. */
export const CHAT_TITLE_WIDTH = 144;
export const CHAT_FACE_HEIGHT = 71;
export const CHAT_NAME_HEIGHT = 26;
export const CHAT_TITLE_HEIGHT = CHAT_FACE_HEIGHT + CHAT_NAME_HEIGHT;
/** The context row's words sit in the top 32 dp; its touch target reaches 48 dp, past the header's bottom edge. */
export const CHAT_SUB_ROW = 32;
export const CHAT_SUB_TARGET = 48;
/** A downward header drag past this distance goes back (mock `q.dy > 105`). */
export const CHAT_SWIPE_CLOSE = 105;

export interface ChatHeaderLayout {
  /** Absolute y of the header's bottom edge (safe top + body). */
  headerHeight: number;
  /** Eye anchor passed to the shared AgentWorld face. */
  faceY: number;
  /** Top of the title button (face + name). */
  faceTop: number;
  /** Top of the name inside the title button. */
  nameTop: number;
  /** Top of the context row, directly below the title button. */
  subTop: number;
}

export function chatHeaderLayout(safeTop: number): ChatHeaderLayout {
  const top = Math.max(0, Number.isFinite(safeTop) ? safeTop : 0);
  const faceTop = top + 2;
  return {
    headerHeight: top + CHAT_HEADER_HEIGHT,
    faceY: top + 38,
    faceTop,
    nameTop: faceTop + CHAT_FACE_HEIGHT,
    subTop: faceTop + CHAT_TITLE_HEIGHT,
  };
}

/** While dragging the header down, the body shrinks from 1 to no less than 0.3 (mock `1 - dy / 430`). */
export function chatSwipeExpansion(dy: number): number {
  const d = Math.max(0, Number.isFinite(dy) ? dy : 0);
  return Math.max(0.3, Math.min(1, 1 - d / 430));
}

/** The header words and log fade out over the first 110 dp of a downward drag. */
export function chatSwipeFade(dy: number): number {
  const d = Math.max(0, Number.isFinite(dy) ? dy : 0);
  return Math.max(0, Math.min(1, 1 - d / 110));
}

export function shouldCloseChatSwipe(dy: number): boolean {
  return Math.max(0, Number.isFinite(dy) ? dy : 0) > CHAT_SWIPE_CLOSE;
}

export type ComposerAction = 'send' | 'clock' | 'stop' | 'mic';
export interface ComposerActionInput {
  running?: boolean;
  /** Text or attachments are in the composer. */
  hasDraft?: boolean;
  /** The running turn accepts a new message choice (clock) rather than stop. */
  busySend?: boolean;
  canStop?: boolean;
  canSend?: boolean;
}

/** Which single agent-coloured action the ink composer shows at its right end. */
export function composerActionState(input: ComposerActionInput): ComposerAction {
  if (input.running) return input.hasDraft && input.busySend ? 'clock' : 'stop';
  return input.hasDraft ? 'send' : 'mic';
}

export const COMPOSER_ACTION_LABEL: Record<ComposerAction, string> = {
  send: '送る',
  clock: '送信方法を選択',
  stop: '応答を停止',
  mic: '音声入力',
};

export function composerActionDisabled(
  action: ComposerAction,
  input: Pick<ComposerActionInput, 'canSend' | 'canStop'>,
): boolean {
  if (action === 'stop') return !input.canStop;
  if (action === 'send' || action === 'clock') return !input.canSend;
  return false;
}

/** The find bar's count text: empty without a query, 一致なし when nothing matches, else `pos / total`. */
export function findCountLabel(query: string, position: number, total: number): string {
  if (!query.trim()) return '';
  if (!(total > 0)) return '一致なし';
  const pos = Math.max(1, Math.min(total, Math.floor(position)));
  return `${pos} / ${total}`;
}

export interface SideRowMetaInput {
  preview?: string;
  draft?: boolean;
  queued?: number;
  unread?: boolean;
  running?: boolean;
  time?: string;
  current?: boolean;
}

export interface SideRowMeta {
  draft: boolean;
  queued: number;
  preview: string;
  running: boolean;
  unread: boolean;
  time: string;
}

/** Sidebar row wording/precedence from the mock drawSide (`下書き`, `予約 N件`, running spinner, unread dot). */
export function sideRowMeta(input: SideRowMetaInput): SideRowMeta {
  const queued = Math.max(0, Math.floor(input.queued ?? 0));
  return {
    draft: input.draft === true,
    queued,
    preview: queued > 0 ? `予約 ${queued}件` : (input.preview?.trim() ?? ''),
    running: input.running === true,
    unread: input.unread === true,
    time: input.current ? '表示中' : (input.time ?? ''),
  };
}

/** `#RRGGBB` + alpha → `rgba(...)` for gradients over the pale agent surface. */
export function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}
