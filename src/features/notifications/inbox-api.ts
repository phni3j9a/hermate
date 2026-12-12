// The Inbox on the gateway: `inbox.list` / `inbox.read` (the read watermark other clients share) and the approvals
// a running routine waits on. Pure TS over the HermesClient methods, so the bun test drives it with a fake.
import type { InboxOpen } from '../../hermes/push/deep-link';
import type { HermesClient } from '../../hermes/transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { parseRoutineName } from '../../hermes/routines/routine-format';
import type {
  ApprovalPendingResult, CanonicalSnapshot, InboxListResult, InboxReadResult, PromptResponseResult, SessionActiveItem, SessionActiveListResult,
} from '../../hermes/vendor/gateway-contract.generated';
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

/** Resume subscribes this connection. Only do it on demand and release even on a stale or failed answer. */
async function withSession<T>(
  client: InboxClient, profile: string, sessionId: string, run: (snap: CanonicalSnapshot) => T | Promise<T>,
): Promise<T> {
  const snap = await client.writeRpc<CanonicalSnapshot>('session.resume', { session_id: sessionId, omit_messages: true, profile });
  try {
    return await run(snap);
  } finally {
    await client.writeRpc('session.detach', { session_id: snap.session_id, subscription_id: snap.subscription_id, profile }).catch(() => {});
  }
}

type Located =
  | { status: 'found'; card: ApprovalCard }
  | { status: 'other'; sessionId: string; profile: string }
  | { status: 'gone' } | { status: 'unknown' };

export async function locatePrompt(
  client: InboxClient, open: InboxOpen & { profile?: string }, profiles: readonly string[],
): Promise<Located> {
  const { kind, request_id, session_id } = open;
  const names = inboxProfiles(open.profile, profiles);
  if (!names.length || (open.profile && !names.includes(open.profile))) return { status: 'unknown' };
  let attempts = 0;
  try {
    for (const profile of names) {
      const candidates = session_id && open.profile ? [{ id: session_id, row: undefined }]
        : (await active(client, profile)).filter(s => session_id ? s.id === session_id : s.status === 'waiting')
          .map(row => ({ id: row.id, row }));
      for (const { id, row } of candidates) {
        if (++attempts > 8) return { status: 'unknown' };
        const match = await withSession<Located | undefined>(client, profile, id, snap => {
          const sessionId = snap.session_id;
          const requests = snap.open_requests ?? [];
          const other = { status: 'other', sessionId, profile } as const;
          if (request_id && requests.some(r => r.id === request_id)) return other;
          // sudo / secret / vault: answered in the chat, never by clarify.respond; nothing open means resolved
          if (kind !== 'approval' && kind !== 'clarify') return !request_id && requests.length ? other : undefined;
          const prompts = (snap.prompts ?? []).filter(p => request_id ? p.prompt_id === request_id : p.kind === kind);
          if (!prompts.length) return !request_id && requests.length ? other : undefined;
          const p = prompts[0];
          if (prompts.length !== 1 || p.kind !== kind) return { status: 'unknown' };
          return { status: 'found', card: {
            ...context(profile, row), kind, sessionId, requestId: p.prompt_id, generation: p.execution_generation,
            command: p.command ?? '', description: p.description ?? '', choices: p.choices ?? [],
            question: p.question ?? '', multiSelect: !!p.multi_select, since: Date.now(),
          } };
        });
        if (match) return match;
      }
    }
    return { status: session_id || request_id ? 'gone' : 'unknown' };
  } catch {
    return { status: 'unknown' };
  }
}

type AnswerCard = Pick<ApprovalCard, 'sessionId' | 'profile' | 'requestId' | 'generation'>;

function respond(client: InboxClient, card: AnswerCard, response: { choice: 'once' | 'deny' } | { answer: string }) {
  const { profile } = card;
  const kind = 'choice' in response ? 'approval' : 'clarify';
  return withSession<PromptResponseResult['status']>(client, profile, card.sessionId, async snap => {
    const prompt = snap.prompts?.find(p => p.kind === kind && p.prompt_id === card.requestId);
    if (!prompt || (card.generation !== undefined && card.generation !== prompt.execution_generation)) return 'already_resolved';
    const res = await client.writeRpc<PromptResponseResult>(`${kind}.respond`, {
      session_id: snap.session_id, execution_generation: prompt.execution_generation, prompt_id: prompt.prompt_id, ...response, profile,
    });
    return res.status;
  });
}

export function answerApproval(client: InboxClient, card: AnswerCard, choice: 'once' | 'deny') {
  return respond(client, card, { choice });
}

export function answerClarify(client: InboxClient, card: AnswerCard, answer: string) {
  return respond(client, card, { answer });
}
