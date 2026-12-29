// The Inbox's state (D-Inbox): routine results from `inbox.list` with the shared read state, the approvals a
// running result waits on. Pure TS so the bun test can drive it.
import { parseRoutineName } from '../../hermes/routines/routine-format';
import type { InboxItem } from '../../hermes/vendor/gateway-contract.generated';
import { sameApprovalJobs, type ApprovalDetails } from '../approvals/approval-card';

export interface InboxEntry extends InboxItem {
  /** The profile whose Inbox listed it (the write target of `inbox.read`). */
  profile: string;
  bot: string | null;
  title: string;
}

/** One pending approval or a question located on demand. */
export interface ApprovalCard extends ApprovalDetails {
  kind: 'approval' | 'clarify';
  /** The full prompt details were loaded on demand from `session.resume` (`approval.pending` omits them). */
  detailsLoaded?: boolean;
  generation?: number;
  question?: string;
  multiSelect?: boolean;
  sessionId: string;
  profile: string;
  /** The approval's prompt id (`request_id` in `approval.pending`, `prompt_id` in the snapshot). */
  requestId: string;
  command: string;
  description: string;
  choices: string[];
  /** From a routine run (a cron session), else from a chat. */
  routine: boolean;
  bot: string | null;
  /** The routine's title, the chat's title, or チャット for an Agent's own chat. */
  title: string;
  /** When this client first saw the request (ms). */
  since: number;
}

export function toEntries(profile: string, items: readonly InboxItem[]): InboxEntry[] {
  return items.map((item) => ({ ...item, profile, ...parseRoutineName(item.job_name || item.job_id) }));
}

/** Newest first across profiles. */
export function mergeEntries(lists: readonly InboxEntry[][]): InboxEntry[] {
  return lists.flat().sort((a, b) => b.delivered_at - a.delivered_at);
}

/**
 * Read states this client wrote and the server has not confirmed yet (session id → read). A list that lands in
 * the middle of a write must not paint the old value back (Desktop store/inbox.ts does the same); a write the
 * list confirms is dropped from `pending`.
 */
export function overlayWrites(items: readonly InboxEntry[], pending: Map<string, boolean>): InboxEntry[] {
  return items.map((item) => {
    const read = pending.get(item.session_id);
    if (read === undefined) return item;
    if (item.unread === !read) pending.delete(item.session_id);
    return { ...item, unread: !read };
  });
}

export function setReadLocal(items: readonly InboxEntry[], ids: readonly string[], read: boolean): InboxEntry[] {
  const set = new Set(ids);
  return items.map((item) => (set.has(item.session_id) && item.unread === read ? { ...item, unread: !read } : item));
}

export const unreadCount = (items: readonly InboxEntry[]) => items.filter((i) => i.unread).length;
/** What すべて既読にする marks. */
export const unreadIds = (items: readonly InboxEntry[]) => items.filter((i) => i.unread).map((i) => i.session_id);

/** The same approval card (a refresh replaces its object, so identity is by its ids). */
export function sameApproval(
  a: Pick<ApprovalCard, 'profile' | 'sessionId' | 'requestId' | 'generation'>,
  b: Pick<ApprovalCard, 'profile' | 'sessionId' | 'requestId' | 'generation'>,
): boolean {
  return a.profile === b.profile && a.sessionId === b.sessionId && a.requestId === b.requestId
    && (a.generation === undefined || b.generation === undefined || a.generation === b.generation);
}

export const approvalKey = (card: Pick<ApprovalCard, 'profile' | 'sessionId' | 'requestId'>) =>
  `${card.profile}\u0000${card.sessionId}\u0000${card.requestId}`;

/** Fill the card with the matching prompt's details, refusing a changed generation or job list. */
export function mergeApprovalDetails(
  card: ApprovalCard,
  generation: number,
  details: ApprovalDetails,
): ApprovalCard | null {
  if (card.generation !== undefined && card.generation !== generation) return null;
  if (card.jobs_invalid || details.jobs_invalid) return null;
  if ((card.jobs?.length ?? 0) > 0 && !sameApprovalJobs(card.jobs, details.jobs)) return null;
  return {
    ...card,
    ...details,
    ...(details.jobs ?? card.jobs ? { jobs: details.jobs ?? card.jobs } : {}),
    generation,
    detailsLoaded: true,
  };
}

/** Keep details loaded on demand when a poll returns the same card (same prompt, rows and choices). */
export function preserveApprovalDetails(fresh: ApprovalCard, previous: ApprovalCard): ApprovalCard {
  if (!previous.detailsLoaded) return fresh;
  if (fresh.kind !== previous.kind || !sameApproval(fresh, previous)) return fresh;
  if (fresh.jobs_invalid) return fresh;
  if ((fresh.command ?? '') !== (previous.command ?? '') || (fresh.description ?? '') !== (previous.description ?? '')) return fresh;
  if (fresh.choices.length !== previous.choices.length || fresh.choices.some((choice, i) => choice !== previous.choices[i])) {
    return fresh;
  }
  const freshJobs = fresh.jobs ?? [];
  const previousJobs = previous.jobs ?? [];
  if (freshJobs.length && (!previousJobs.length || !sameApprovalJobs(freshJobs, previousJobs))) return fresh;
  const merged: ApprovalCard = { ...previous, ...fresh, detailsLoaded: true };
  if (!freshJobs.length && previousJobs.length) merged.jobs = previous.jobs;
  if (merged.generation === undefined && previous.generation !== undefined) merged.generation = previous.generation;
  return merged;
}

export const findApproval = (approvals: readonly ApprovalCard[], card: ApprovalCard) =>
  approvals.find((a) => sameApproval(a, card) && a.command === card.command && a.description === card.description);

/** The request as it stands now, or why an answer given on `shown` no longer counts: ticks belong to the jobs on screen. */
export function standingApproval(approvals: readonly ApprovalCard[], shown: ApprovalCard, denying: boolean): ApprovalCard | 'gone' | 'changed' {
  const card = findApproval(approvals, shown);
  if (!card) return 'gone';
  return denying || (!card.jobs_invalid && sameApprovalJobs(card.jobs, shown.jobs)) ? card : 'changed';
}

// session.active_list does not distinguish secrets from other server requests. Do not resume an
// unidentified session to find out: the client would decline pending server requests on attach.
type WaitingSession = { id: string; profile: string };
export function otherWaitingSessions(
  waiting: readonly WaitingSession[], failed: readonly WaitingSession[], approvals: readonly ApprovalCard[],
  isQuestion: (session: WaitingSession) => boolean,
) {
  return waiting.filter(({ id, profile }) => !failed.some(s => s.id === id && s.profile === profile)
    && !approvals.some(a => a.sessionId === id && a.profile === profile) && !isQuestion({ id, profile }));
}

/** What is left once `card` is answered: its session waits on nothing else, unless another approval of it does. */
export function withoutAnswered(
  { approvals, waiting }: { approvals: ApprovalCard[]; waiting: WaitingSession[] }, card: ApprovalCard,
) {
  const same = (profile: string, session: string) => profile === card.profile && session === card.sessionId;
  const left = approvals.filter((a) => !same(a.profile, a.sessionId) || a.requestId !== card.requestId);
  return { approvals: left, waiting: left.some((a) => same(a.profile, a.sessionId)) ? waiting : waiting.filter((s) => !same(s.profile, s.id)) };
}

/** Answering from the Inbox is refused while the test-mode read-only guard locks writes. */
export function inboxAnswerBlocked(testProfileOnly: boolean, connected: boolean): string | null {
  if (testProfileOnly) return 'テストモードでは回答できません';
  return connected ? null : '回答できませんでした。接続を確かめてください。';
}
