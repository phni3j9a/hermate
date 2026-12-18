// Pure helpers for Bot Chat's long-press edit-resend / branch actions (#156): adapt Bot Chat rows to the shared
// branchTarget boundary logic (chat/logic/branch.ts) and choose titles/actions without React Native.
import type { ChatItem } from '../../hermes/bots/canonical-chat';
import type { BranchTarget } from '../chat/logic/branch';
import type { ThreadItem } from '../chat/logic/thread';
import { branchTitle } from './conversation';

export interface BranchBlockState {
  /** A new side-chat draft with no session yet: nothing is persisted to branch from. */
  draftWithoutSession: boolean;
  archived: boolean;
  canWrite: boolean;
  online: boolean;
  running: boolean;
  /** A branch / send / compaction is already in flight. */
  busy?: boolean;
  /** The composer is in edit-resend mode (old Chat disables starting another edit). */
  editing?: boolean;
}

/** Why a user message cannot be edited / branched; null when it can. Copy is always available. */
export function branchBlockReason(state: BranchBlockState, persisted: boolean): string | null {
  if (state.draftWithoutSession) return '最初のメッセージを送信してから使えます';
  if (state.archived) return 'アーカイブ済みの会話では使えません';
  if (!state.canWrite) return 'テストモードでは使えません';
  if (!state.online) return '接続していません';
  if (!persisted) return '未保存の発言';
  if (state.running || state.busy) return '実行中';
  if (state.editing) return '入力を修正中';
  return null;
}

/** A transcript row's numeric key → branchTarget's `row:<row_id>` id; day marks, optimistic `mine:` bubbles and
 *  local commands have none. */
export function branchRowId(key: string): string | null {
  return /^[1-9]\d*$/.test(key) ? `row:${key}` : null;
}

/** Bot Chat's chronological items (buildChatItems) adapted to the ThreadItem fields branchTarget reads:
 *  transcript rows keep `row:<row_id>` (so the live-row edge and skill check agree with the normal chat), while
 *  local-only items get non-row ids and are never treated as sent rows. */
export function branchItems(items: readonly ChatItem[]): ThreadItem[] {
  const out: ThreadItem[] = [];
  for (const item of items) {
    if (item.kind === 'day') continue;
    if (item.kind === 'bot' && item.metaOnly) continue;
    const rowId = branchRowId(item.key);
    if (item.kind === 'user') {
      const id = rowId ?? `local:${item.key}`;
      out.push({
        type: 'user', id, text: item.text, status: rowId ? 'sent' : 'sending',
        ...(item.skill && { skill: true }),
      });
    } else if (rowId) {
      // bot / notice transcript rows still bound the live-row edge in branchTarget
      out.push({ type: 'assistant', id: rowId, parts: [], status: 'complete', generation: null, admissionId: null });
    }
  }
  return out;
}

/** Main chat names a branch after the user's text (avoiding the server's "Bot Chat #2"); side chats let the
 *  server keep the lineage's title. */
export function branchTitleFor(isMain: boolean, text: string): string | undefined {
  if (!isMain) return undefined;
  return branchTitle(text) || undefined;
}

/** `base` made unique by appending ` (2)`, ` (3)`, … when another known title already holds it. */
export function uniqueBranchTitle(base: string, taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, (title) => String(title ?? '').trim()).filter(Boolean));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!used.has(candidate)) return candidate;
  }
}

/** The gateway refuses an explicit duplicate title (`Title '…' is already in use by session …`, plain ValueError over
 *  the RPC; newer gateways may name `title_conflict`). */
export function isDuplicateTitleError(error: unknown): boolean {
  const e = (error ?? {}) as { message?: unknown; data?: { reason?: unknown; detail?: unknown } };
  const text = [e.message, e.data?.reason, e.data?.detail].filter((v): v is string => typeof v === 'string').join(' ');
  return /already in use|title[_ ]conflict|duplicate title/i.test(text);
}

/** Run a titled branch, retrying with the next free suffix when the gateway refuses a duplicate title.
 *  `base` is the raw branch title; `knownTitles` are the titles already visible on this client. */
export async function branchWithUniqueTitle<T>(
  base: string, knownTitles: Iterable<string>, create: (title: string) => Promise<T>, retries = 3,
): Promise<T> {
  const used = new Set(Array.from(knownTitles, (title) => String(title ?? '').trim()).filter(Boolean));
  let title = uniqueBranchTitle(base, used);
  for (let attempt = 0; ; attempt++) {
    try {
      return await create(title);
    } catch (e) {
      if (attempt >= retries || !isDuplicateTitleError(e)) throw e;
      used.add(title);
      title = uniqueBranchTitle(base, used);
    }
  }
}

export type BranchAction =
  | { kind: 'branch'; through: number; generation: number; title?: string }
  | { kind: 'edit-draft'; initialPrompt: string }
  | { kind: 'edit-branch'; through: number; generation: number; title?: string; initialPrompt: string };
export type EditAction = Extract<BranchAction, { kind: 'edit-draft' | 'edit-branch' }>;

/** 「この回答までで分岐」 from a selected persisted user message. */
export function branchAction(isMain: boolean, userText: string, target: BranchTarget): Extract<BranchAction, { kind: 'branch' }> {
  const title = branchTitleFor(isMain, userText);
  return { kind: 'branch', through: target.branchThrough, generation: target.generation, ...(title && { title }) };
}

/** 「入力を修正して別案を試す」 once the edited text is sent. Before any prior history (`editThrough` null) it
 *  starts a fresh side-chat draft; otherwise it branches at the row before the edited message and sends the
 *  edited words into the child. */
export function editAction(isMain: boolean, edited: string, target: BranchTarget): EditAction {
  if (target.editThrough == null) return { kind: 'edit-draft', initialPrompt: edited };
  const title = branchTitleFor(isMain, edited);
  return {
    kind: 'edit-branch', through: target.editThrough, generation: target.generation,
    ...(title && { title }), initialPrompt: edited,
  };
}
