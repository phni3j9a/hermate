// The Inbox on the gateway: `inbox.list` / `inbox.read` (the read watermark other clients share) and the approvals
// a running routine waits on. Pure TS over the HermesClient methods, so the bun test drives it with a fake.
import type { HermesClient } from '../../hermes/transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type {
  ApprovalPendingResult, CanonicalSnapshot, InboxListResult, InboxReadResult, PromptResponseResult,
} from '../../hermes/vendor/gateway-contract.generated';
import { mergeEntries, toEntries, type ApprovalCard, type InboxEntry } from './inbox-model';

export type InboxClient = Pick<HermesClient, 'readRpc' | 'writeRpc'>;

/** `inbox.list` reads the newest 200 runs and counts unread over them (gateway/session_inbox.py LIST_MAX). */
const LIST_LIMIT = 200;

/** Whose Inboxes to read: the test profile under TEST_PROFILE_ONLY, else the given one, else every profile. */
export function inboxProfiles(scope: string | undefined, all: readonly string[]): string[] {
  return TEST_PROFILE_ONLY ? [TEST_PROFILE] : scope ? [scope] : [...all];
}

export async function fetchInbox(client: InboxClient, profiles: readonly string[]): Promise<InboxEntry[]> {
  const lists = await Promise.allSettled(
    profiles.map(async (profile) =>
      toEntries(profile, (await client.readRpc<InboxListResult>('inbox.list', { limit: LIST_LIMIT, profile })).items ?? []),
    ),
  );
  const ok = lists.flatMap((l) => (l.status === 'fulfilled' ? [l.value] : []));
  // one profile failing should not hide the others; all failing is an error
  const failed = lists.find((l): l is PromiseRejectedResult => l.status === 'rejected');
  if (!ok.length && failed) throw failed.reason;
  return mergeEntries(ok);
}

export function setInboxRead(client: InboxClient, entry: Pick<InboxEntry, 'session_id' | 'profile'>, read: boolean) {
  return client.writeRpc<InboxReadResult>('inbox.read', { session_id: entry.session_id, read, profile: entry.profile });
}

/** Approvals the running results wait on. A run that left the gateway's memory answers not_found: no card. */
export async function fetchApprovals(client: InboxClient, entries: readonly InboxEntry[]): Promise<ApprovalCard[]> {
  const running = entries.filter((e) => e.running);
  const lists = await Promise.all(
    running.map((e) =>
      client
        .readRpc<ApprovalPendingResult>('approval.pending', { session_id: e.session_id, profile: e.profile })
        .then((r) =>
          (r.approvals ?? []).flatMap((a): ApprovalCard[] =>
            a.request_id
              ? [{
                  sessionId: e.session_id, profile: e.profile, requestId: a.request_id,
                  command: a.command ?? '', description: a.description ?? '', choices: a.choices ?? ['once', 'deny'],
                  bot: e.bot, title: e.title, since: e.delivered_at * 1000,
                }]
              : [],
          ),
        )
        .catch(() => []),
    ),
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
