// #176: data for the Agents home L-tree — up to 2 most recently active side chats per displayed Agent, plus
// whether a "すべて見る" row is needed. Pure selection lives in sidebar-logic.ts; this module and the
// `useHomeSideChats` hook in bots-store.ts never add side-chat unread to the parent Agent or Inbox counts.
import type { ChatTransport } from '../chat/logic/api';
import { listSessions } from '../chat/logic/api';
import type { SessionSummary } from '../chat/logic/history';
import type { BotsLocalState } from '../../hermes/bots/local-state';
import { homeSideChatCandidates, selectHomeSideChats, sideChatTitle, sideRowUnread } from './sidebar-logic';

export type HomeSideChat = { id: string; title: string; running: boolean; unread: boolean };
export type HomeSideChats = { rows: HomeSideChat[]; hasMore: boolean };

// shortcut: read one small window (8) instead of paging until 2 side chats remain. The HTTP query already excludes
// archived/cron rows, but the main chat and pinned-first ordering are only known client-side, so a slightly larger
// window keeps the true top-2-by-recency right without fetching every page.
export const HOME_SIDE_CHAT_FETCH = 8;
export const HOME_SIDE_CHAT_CONCURRENCY = 3;

export interface HomeSideChatFetch {
  /** The selected ≤2 rows, strictly by lastActive descending (pinned order is not used). */
  rows: SessionSummary[];
  hasMore: boolean;
  /** Every active side chat in the fetched window (for baseline read marks). */
  observed: SessionSummary[];
}

/** Read an Agent's active side chats through the shared /api/sessions path (with listSessions' live fallback). */
export async function fetchHomeSideChats(
  t: ChatTransport,
  profile: string,
  canonical: readonly string[],
): Promise<HomeSideChatFetch> {
  const { rows, hasMore } = await listSessions(t, { archived: false, size: HOME_SIDE_CHAT_FETCH }, profile);
  const observed = homeSideChatCandidates(rows, canonical);
  const selection = selectHomeSideChats(rows, canonical, { hasMore });
  return { ...selection, observed };
}

/** Map selected session rows to the UI shape, using the sidebar's title fallback and read marks. */
export function toHomeSideChats(
  selection: { rows: readonly SessionSummary[]; hasMore: boolean },
  local: Pick<BotsLocalState, 'sessionSeen'>,
  profile: string,
): HomeSideChats {
  return {
    rows: selection.rows.map((row) => ({
      id: row.id,
      title: sideChatTitle(row),
      running: row.running === true,
      unread: sideRowUnread(local, profile, row),
    })),
    hasMore: selection.hasMore,
  };
}

/** Run thunks with at most `limit` in flight, keeping settled results in input order. */
export async function runPool<T>(
  tasks: readonly (() => Promise<T>)[],
  limit: number,
): Promise<PromiseSettledResult<T>[]> {
  const results: PromiseSettledResult<T>[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      try {
        results[index] = { status: 'fulfilled', value: await tasks[index]() };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  };
  const workers = Math.min(Math.max(1, limit), tasks.length);
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}
