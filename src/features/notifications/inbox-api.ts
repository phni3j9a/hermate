// The Inbox on the gateway: `inbox.list` / `inbox.read` (the read watermark other clients share) and the approvals
// a running routine waits on. Pure TS over the HermesClient methods, so the bun test drives it with a fake.
import type { InboxOpen } from '../../hermes/push/deep-link';
import type { HermesClient } from '../../hermes/transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { parseRoutineName } from '../../hermes/routines/routine-format';
import type {
  ApprovalPendingResult, CanonicalSnapshot, InboxListResult, InboxReadResult, PromptResponseResult, SessionActiveItem, SessionActiveListResult,
} from '../../hermes/vendor/gateway-contract.generated';
import { currentAccount } from '../../storage/account-data';
import { approvalRespondParams, normalizeCanonicalPrompt, pickApprovalDetails, sameApprovalJobs, type ApprovalDetails } from '../approvals/approval-card';
import { mergeEntries, toEntries, type ApprovalCard, type InboxEntry } from './inbox-model';

export type InboxClient = Pick<HermesClient, 'readRpc' | 'writeRpc'>;

/** `inbox.list` reads the newest 200 runs and counts unread over them (gateway/session_inbox.py LIST_MAX). */
const LIST_LIMIT = 200;

/** Whose Inboxes to read: the test profile under TEST_PROFILE_ONLY, else the given one, else every profile. */
export function inboxProfiles(scope: string | undefined, all: readonly string[]): string[] {
  return TEST_PROFILE_ONLY ? [TEST_PROFILE] : scope ? [scope] : [...all];
}

// A draining profile must not hide the others. If none responded, let the store keep the last good data.
async function profileLists<T>(requests: Promise<T[]>[]) {
  const lists = await Promise.allSettled(requests);
  const ok = lists.flatMap((l) => (l.status === 'fulfilled' ? [l.value] : []));
  const failed = lists.find((l) => l.status === 'rejected');
  if (!ok.length && failed) throw failed.reason;
  return ok;
}

export async function fetchInbox(client: InboxClient, profiles: readonly string[]): Promise<InboxEntry[]> {
  const lists = await profileLists(
    profiles.map(async (profile) =>
      toEntries(profile, (await client.readRpc<InboxListResult>('inbox.list', { limit: LIST_LIMIT, profile })).items ?? []),
    ),
  );
  return mergeEntries(lists);
}

export function setInboxRead(client: InboxClient, entry: Pick<InboxEntry, 'session_id' | 'profile'>, read: boolean) {
  return client.writeRpc<InboxReadResult>('inbox.read', { session_id: entry.session_id, read, profile: entry.profile });
}

function context(profile: string, row?: SessionActiveItem, entries: readonly InboxEntry[] = []) {
  const routine = row?.source === 'cron';
  const named = entries.find(e => e.session_id === row?.id) ?? parseRoutineName(row?.title);
  const chat = row?.title?.trim();
  return {
    profile, routine, bot: (routine && named.bot) || profile,
    title: routine ? named.title : chat && chat !== 'Bot Chat' ? chat : 'チャット',
  };
}

// Not a `.list` name, so readRpc's read-only gate refuses it; writeRpc still checks the profile.
async function active(client: InboxClient, profile: string) {
  return (await client.writeRpc<SessionActiveListResult>('session.active_list', { profile })).sessions ?? [];
}

/** Poll without resuming. A partial list must not dismiss an open sheet for a failed profile/session. */
export async function fetchWaiting(
  client: InboxClient, profiles: readonly string[], entries: readonly InboxEntry[] = [], now = Date.now(),
) {
  const lists = await profileLists(profiles.map(async profile => {
    const sessions = (await active(client, profile)).filter(s => s.status === 'waiting');
    const waiting = sessions.map(s => ({ id: s.id, profile }));
    const cards = await Promise.all(sessions.map(async s => {
      const pending = await client.readRpc<ApprovalPendingResult>('approval.pending', { session_id: s.id, profile }).catch(() => null);
      if (!pending) return null;
      return (pending.approvals ?? []).flatMap((a): ApprovalCard[] => a.request_id ? [{
        ...context(profile, s, entries), kind: 'approval', sessionId: s.id, requestId: a.request_id,
        command: a.command ?? '', description: a.description ?? '', choices: a.choices ?? ['once', 'deny'], since: now,
        ...pickApprovalDetails(a),
      }] : []);
    }));
    return [{ profile, waiting, approvals: cards.flatMap(c => c ?? []), failed: waiting.filter((_, i) => !cards[i]) }];
  }));
  const results = lists.flat();
  return {
    approvals: results.flatMap(r => r.approvals), waiting: results.flatMap(r => r.waiting),
    checked: results.map(r => r.profile), failed: results.flatMap(r => r.failed),
  };
}

export function resolvedElsewhere(
  card: ApprovalCard, openedAt: number, live: Awaited<ReturnType<typeof fetchWaiting>> & { refreshedAt: number },
) {
  if (live.refreshedAt <= openedAt || !live.checked.includes(card.profile)) return false;
  const same = (s: { profile: string; id: string }) => s.profile === card.profile && s.id === card.sessionId;
  if (card.kind === 'clarify') return !live.waiting.some(same);
  return !live.failed.some(same) && !live.approvals.some(a =>
    a.profile === card.profile && a.sessionId === card.sessionId && a.requestId === card.requestId);
}

export async function fetchApprovals(
  client: InboxClient, profiles: readonly string[], entries: readonly InboxEntry[] = [], now = Date.now(),
): Promise<ApprovalCard[]> {
  return (await fetchWaiting(client, profiles, entries, now)).approvals;
}

/** Sessions another screen holds (an open Bot Chat): the gateway reuses one subscription per connection, so the
 *  Inbox must not detach them. */
export type Held = (profile: string, sessionId: string) => boolean;
const NONE: Held = () => false;

/**
 * Resume subscribes this connection, so only on demand, and always released. An Agent Chat (main or side chat)
 * holds its subscription, so a held session is never detached here.
 * Never resume here for a known server request: the channel would replay open_requests before the chat is
 * mounted, so an interactive vault prompt could be declined before its viewer can claim it.
 */
async function withSession<T>(
  client: InboxClient, profile: string, sessionId: string, run: (snap: CanonicalSnapshot) => T | Promise<T>, held = NONE,
): Promise<T> {
  const snap = await client.writeRpc<CanonicalSnapshot>('session.resume', { session_id: sessionId, omit_messages: true, profile });
  try {
    return await run(snap);
  } finally {
    if (!held(profile, snap.session_id)) {
      await client.writeRpc('session.detach', { session_id: snap.session_id, subscription_id: snap.subscription_id, profile }).catch(() => {});
    }
  }
}

export type Located =
  | { status: 'found'; card: ApprovalCard }
  | { status: 'other'; sessionId: string; profile: string }
  | { status: 'gone' } | { status: 'unknown' };
const UNKNOWN: Located = { status: 'unknown' };
const GONE: Located = { status: 'gone' };

export type ApprovalDetailsStatus = 'found' | 'gone' | 'changed' | 'invalid' | 'unknown';
export type ApprovalDetailsResult =
  | { status: 'found'; generation: number; details: ApprovalDetails }
  | { status: Exclude<ApprovalDetailsStatus, 'found'> };

/** Only an identified approval card may resume its session to show the full prompt details. */
export function canLoadApprovalDetails(
  card: Pick<ApprovalCard, 'kind' | 'profile' | 'sessionId' | 'requestId' | 'jobs_invalid'>,
): boolean {
  return card.kind === 'approval' && !!card.profile && !!card.sessionId && !!card.requestId
    && !card.requestId.startsWith('srq-') && !card.jobs_invalid;
}

/**
 * Explicit "詳細を確認" only: `approval.pending` omits most details, so resume the one named session and read
 * the matching approval prompt. Never called from polling or search; `withSession` releases the subscription
 * unless an open Bot Chat already holds it.
 */
export async function fetchApprovalDetails(
  client: InboxClient, card: ApprovalCard, held = NONE,
): Promise<ApprovalDetailsResult> {
  if (!canLoadApprovalDetails(card)) return { status: 'invalid' };
  const { epoch } = currentAccount();
  try {
    return await withSession<ApprovalDetailsResult>(client, card.profile, card.sessionId, snap => {
      if (epoch !== currentAccount().epoch) return { status: 'unknown' };
      const raw = (snap.prompts ?? []).find(p => p.kind === 'approval' && p.prompt_id === card.requestId);
      if (!raw) return { status: 'gone' };
      const prompt = normalizeCanonicalPrompt(raw, { kind: 'approval' });
      if (!prompt) return { status: 'invalid' };
      if (card.generation !== undefined && card.generation !== prompt.execution_generation) return { status: 'changed' };
      if ((card.command ?? '') !== (prompt.command ?? '') || (card.description ?? '') !== (prompt.description ?? '')) {
        return { status: 'changed' };
      }
      const details = pickApprovalDetails(prompt);
      if (details.jobs_invalid) return { status: 'invalid' };
      if ((card.jobs?.length ?? 0) > 0 && !sameApprovalJobs(card.jobs, details.jobs)) return { status: 'changed' };
      return { status: 'found', generation: prompt.execution_generation, details };
    }, held);
  } catch {
    return { status: 'unknown' };
  }
}

/**
 * The one prompt a notification points at. Approvals are matched in `approval.pending` (no subscription); a
 * question needs the session's `prompts`, so only the named session is resumed. Server requests (sudo, secret,
 * vault, a batch of questions: `srq-` ids) are never resumed nor answered here. Ambiguity or failure → the list.
 */
export async function locatePrompt(
  client: InboxClient,
  /** `prompted`: the caller saw this session's `clarify.request` (a prompt), so it may be resumed without an id. */
  open: InboxOpen & { profile?: string; prompted?: boolean },
  profiles: readonly string[],
  held = NONE,
): Promise<Located> {
  const { kind, request_id, session_id } = open;
  const names = inboxProfiles(open.profile, profiles);
  if (!names.length || (open.profile && !names.includes(open.profile))) return UNKNOWN;
  try {
    if (kind === 'approval') {
      const live = await fetchWaiting(client, names);
      // a prompt id is unique; a session id may be a stored id the live list names differently
      const hits = live.approvals.filter(a => request_id ? a.requestId === request_id : a.sessionId === session_id);
      if (hits.length === 1) return { status: 'found', card: hits[0] };
      return !hits.length && request_id && !live.failed.length && live.checked.length === names.length ? GONE : UNKNOWN;
    }
    if (!session_id) return UNKNOWN; // never resume sessions just to search them
    const rows = (await profileLists(names.map(async profile =>
      (await active(client, profile)).filter(s => s.id === session_id).map(row => ({ profile, row }))))).flat();
    if (rows.length > 1) return UNKNOWN; // session ids are unique per profile only
    const row = rows[0]?.row;
    const profile = rows[0]?.profile ?? open.profile;
    if (row && row.status !== 'waiting') return GONE;
    const request = kind !== 'clarify' || !!request_id?.startsWith('srq-');
    if (request) return row ? { status: 'other', sessionId: row.id, profile: rows[0].profile } : UNKNOWN;
    // without an id it may be a batch of questions (a server request): a resume would decline it
    if (!profile || (!request_id && !open.prompted)) return UNKNOWN;
    return await withSession<Located>(client, profile, session_id, snap => {
      const other = { status: 'other', sessionId: snap.session_id, profile } as const;
      const requests = snap.open_requests ?? [];
      if (request_id && requests.some(r => r.id === request_id)) return other;
      const prompts = (snap.prompts ?? []).filter(p => request_id ? p.prompt_id === request_id : p.kind === 'clarify');
      if (!prompts.length) return !request_id && requests.length ? other : GONE;
      const p = prompts[0];
      if (prompts.length !== 1 || p.kind !== 'clarify') return UNKNOWN;
      return { status: 'found', card: {
        ...context(profile, row), kind: 'clarify', sessionId: snap.session_id, requestId: p.prompt_id,
        generation: p.execution_generation, command: p.command ?? '', description: p.description ?? '', choices: p.choices ?? [],
        question: p.question ?? '', multiSelect: !!p.multi_select, since: Date.now(),
        ...pickApprovalDetails(p),
      } };
    }, held);
  } catch {
    return UNKNOWN;
  }
}

export type InboxChoice = 'once' | 'session' | 'always' | 'deny';
export type InboxAnswerStatus = PromptResponseResult['status'] | 'selection_required' | 'invalid_selection';
type AnswerCard = Pick<ApprovalCard, 'sessionId' | 'profile' | 'requestId' | 'generation' | 'jobs' | 'jobs_invalid'>;

function respond(
  client: InboxClient, card: AnswerCard,
  response: { choice: InboxChoice; selection?: readonly number[] } | { answer: string }, held = NONE,
): Promise<InboxAnswerStatus> {
  const { profile } = card;
  const kind = 'choice' in response ? 'approval' : 'clarify';
  const { epoch } = currentAccount();
  return withSession<InboxAnswerStatus>(client, profile, card.sessionId, async snap => {
    const prompt = snap.prompts?.find(p => p.kind === kind && p.prompt_id === card.requestId);
    if (!prompt || (card.generation !== undefined && card.generation !== prompt.execution_generation)) return 'already_resolved';
    if (epoch !== currentAccount().epoch) return 'already_resolved';
    // a wider allowance must still be one the prompt offers
    if ('choice' in response && (response.choice === 'always' || response.choice === 'session')
      && prompt.choices?.length && !prompt.choices.includes(response.choice)) {
      return 'already_resolved';
    }
    if ('choice' in response) {
      // The resumed prompt is authoritative for its jobs. Allow only when the rows shown on the card are
      // still the same rows; a changed, vanished or malformed job list fails closed (deny stays possible).
      const promptDetails = pickApprovalDetails(prompt);
      const cardDetails = pickApprovalDetails(card);
      const promptJobs = promptDetails.jobs;
      const cardJobs = cardDetails.jobs;
      const jobsInvalid = !!promptDetails.jobs_invalid || !!cardDetails.jobs_invalid;
      const jobs = promptJobs ?? cardJobs;
      if (response.choice !== 'deny') {
        if (jobsInvalid) return 'invalid_selection';
        if (cardJobs?.length) {
          if (!promptJobs || !sameApprovalJobs(cardJobs, promptJobs)) return 'invalid_selection';
        } else if (promptJobs?.length) {
          return 'invalid_selection';
        }
      }
      const plan = approvalRespondParams({
        sessionId: snap.session_id, profile, promptId: prompt.prompt_id, generation: prompt.execution_generation,
        choice: response.choice, jobs, jobsInvalid, selection: response.selection,
      });
      if (!plan.ok) return plan.reason;
      const res = await client.writeRpc<PromptResponseResult>('approval.respond', plan.params);
      return res.status;
    }
    const res = await client.writeRpc<PromptResponseResult>('clarify.respond', {
      session_id: snap.session_id, execution_generation: prompt.execution_generation, prompt_id: prompt.prompt_id,
      answer: response.answer, profile,
    });
    return res.status;
  }, held);
}

export function answerApproval(
  client: InboxClient, card: AnswerCard, choice: InboxChoice, held = NONE, selection?: readonly number[],
) {
  return respond(client, card, { choice, selection }, held);
}

export function answerClarify(client: InboxClient, card: AnswerCard, answer: string, held = NONE) {
  return respond(client, card, { answer }, held);
}
