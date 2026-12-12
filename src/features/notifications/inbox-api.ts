// The Inbox on the gateway: `inbox.list` / `inbox.read` (the read watermark other clients share) and the approvals
// a running routine waits on. Pure TS over the HermesClient methods, so the bun test drives it with a fake.
import type { HermesClient } from '../../hermes/transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { parseRoutineName } from '../../hermes/routines/routine-format';
import type {
  ApprovalPendingResult, CanonicalSnapshot, InboxListResult, InboxReadResult, PromptResponseResult, SessionActiveListResult,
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

/**
 * Approvals a Bot is waiting on: the profile's live sessions in status `waiting` (`session.active_list`), asked for
 * their `approval.pending`. Mostly Bot chats: v0.23.6 resolves a cron run's approvals from `approvals.cron_mode`
 * without asking, and files a run into the Inbox only once it ends. A session that ends meanwhile answers not_found:
 * no card. Rejects when all live lists fail. `since` is `now`; the store keeps the first time it saw each request.
 */
export async function fetchApprovals(
  client: InboxClient,
  profiles: readonly string[],
  entries: readonly InboxEntry[] = [],
  now = Date.now(),
): Promise<ApprovalCard[]> {
  const lists = await profileLists(
    profiles.map(async (profile) => {
      // not a `.list` name, so readRpc's read-only gate refuses it; writeRpc still checks the profile
      const live = await client.writeRpc<SessionActiveListResult>('session.active_list', { profile });
      const waiting = (live.sessions ?? []).filter((s) => s.status === 'waiting');
      const cards = await Promise.all(
        waiting.map((s) =>
          client
            .readRpc<ApprovalPendingResult>('approval.pending', { session_id: s.id, profile })
            .then((r) => {
              const routine = s.source === 'cron';
              const named = entries.find((e) => e.session_id === s.id) ?? parseRoutineName(s.title);
              const chat = s.title.trim();
              return (r.approvals ?? []).flatMap((a): ApprovalCard[] =>
                a.request_id
                  ? [{
                      sessionId: s.id, profile, requestId: a.request_id,
                      command: a.command ?? '', description: a.description ?? '', choices: a.choices ?? ['once', 'deny'],
                      routine, bot: (routine && named.bot) || profile,
                      // a Bot's own chat is titled "Bot Chat" (docs/hermes-api.md): just チャット
                      title: routine ? named.title : chat && chat !== 'Bot Chat' ? chat : 'チャット',
                      since: now,
                    }]
                  : [],
              );
            })
            .catch(() => []),
        ),
      );
      return cards.flat();
    }),
  );
  return lists.flat();
}

/**
 * Answer one approval. `approval.respond` takes the prompt's execution generation and only from a subscriber of
 * the session (gateway/session_authority.py respond), so the run is resumed without its messages, answered, and
 * detached again.
 */
export async function answerApproval(
  client: InboxClient,
  card: Pick<ApprovalCard, 'sessionId' | 'profile' | 'requestId'>,
  choice: 'once' | 'deny',
): Promise<PromptResponseResult['status']> {
  const profile = card.profile;
  const snap = await client.writeRpc<CanonicalSnapshot>('session.resume', { session_id: card.sessionId, omit_messages: true, profile });
  try {
    const prompt = snap.prompts?.find((p) => p.kind === 'approval' && p.prompt_id === card.requestId);
    if (!prompt) return 'already_resolved';
    const res = await client.writeRpc<PromptResponseResult>('approval.respond', {
      session_id: snap.session_id, execution_generation: prompt.execution_generation, prompt_id: prompt.prompt_id, choice, profile,
    });
    return res.status;
  } finally {
    await client
      .writeRpc('session.detach', { session_id: snap.session_id, subscription_id: snap.subscription_id, profile })
      .catch(() => {});
  }
}
