// #176: data for the Agents home L-tree — up to 2 most recently active side chats per displayed Agent, plus
// whether a "すべて見る" row is needed. Pure selection lives in sidebar-logic.ts; this module and the
// `useHomeSideChats` hook in bots-store.ts never add side-chat unread to the parent Agent or Inbox counts.
import type { ChatTransport } from '../chat/logic/api';
import { listSessions } from '../chat/logic/api';
import type { SessionSummary } from '../chat/logic/history';
import type { BotsLocalState } from '../../hermes/bots/local-state';
import {
  HOME_SIDE_CHAT_LIMIT, homeSideChatCandidates, selectHomeSideChats, sideChatTitle, sideRowUnread,
} from './sidebar-logic';

export type HomeSideChat = { id: string; title: string; running: boolean; unread: boolean };
export type HomeSideChats = { rows: HomeSideChat[]; hasMore: boolean };
export type HomeSideEntry = { rows: SessionSummary[]; hasMore: boolean };
export type HomeSideEntries = Record<string, HomeSideEntry>;

// shortcut: read bounded 8-row pages instead of paging until 2 side chats remain. The HTTP query already excludes
// archived/cron rows, but the main chat and pinned-first ordering are only known client-side, so up to
// HOME_SIDE_CHAT_MAX_PAGES (3) pages are read while fewer than 2 unpinned side chats are seen; selection still
// orders strictly by lastActive.
export const HOME_SIDE_CHAT_FETCH = 8;
export const HOME_SIDE_CHAT_MAX_PAGES = 3;
export const HOME_SIDE_CHAT_CONCURRENCY = 3;

// Prototype-less dictionaries keep Agent names like `constructor`, `toString` or `__proto__` as ordinary keys.
export const emptyHomeSideEntries = (): HomeSideEntries => Object.create(null) as HomeSideEntries;
export function copyHomeSideEntries(entries: HomeSideEntries): HomeSideEntries {
  const next = emptyHomeSideEntries();
  for (const name of Object.keys(entries)) next[name] = entries[name];
  return next;
}
export function readHomeSideEntry(entries: HomeSideEntries, name: string): HomeSideEntry | undefined {
  return Object.prototype.hasOwnProperty.call(entries, name) ? entries[name] : undefined;
}
export function mergeHomeSideEntries(base: HomeSideEntries, updates: HomeSideEntries): HomeSideEntries {
  const next = copyHomeSideEntries(base);
  for (const name of Object.keys(updates)) next[name] = updates[name];
  return next;
}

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
  const rows: SessionSummary[] = [];
  let hasMore = false;
  let offset = 0;
  // Pinned-first servers can push recent unpinned rows past the first page: keep paging (bounded) until two
  // unpinned side chats are known, then let selectHomeSideChats order the accumulated rows by lastActive.
  for (let page = 1; page <= HOME_SIDE_CHAT_MAX_PAGES; page++) {
    const result = await listSessions(t, { archived: false, size: HOME_SIDE_CHAT_FETCH, offset }, profile);
    rows.push(...result.rows);
    offset += result.count;
    hasMore = result.hasMore;
    if (!hasMore) break;
    const unpinned = homeSideChatCandidates(rows, canonical).filter((row) => !row.pinned);
    if (unpinned.length >= HOME_SIDE_CHAT_LIMIT) break;
  }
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

const POOL_SKIPPED = new Error('runPool: skipped after stop');

/** Run thunks with at most `limit` in flight, keeping settled results in input order. `canStart` is checked before
 *  each task starts; once it returns false the remaining tasks are skipped and settle as rejected with
 *  POOL_SKIPPED so callers can ignore them. */
export async function runPool<T>(
  tasks: readonly (() => Promise<T>)[],
  limit: number,
  canStart: () => boolean = () => true,
): Promise<PromiseSettledResult<T>[]> {
  const results: (PromiseSettledResult<T> | undefined)[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      if (!canStart()) break;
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
  return Array.from(results, (result) => result ?? { status: 'rejected' as const, reason: POOL_SKIPPED });
}

/** Serialize refreshes: at most one run in flight. Requests made meanwhile coalesce into exactly one trailing run;
 *  every returned promise resolves after a run covering it finishes (or after skipping when `canRun` is false). */
export function createSingleFlight(
  run: () => Promise<void>,
  canRun: () => boolean = () => true,
): () => Promise<void> {
  let running = false, pending = false;
  let waiters: (() => void)[] = [];
  const settle = () => {
    const list = waiters;
    waiters = [];
    for (const done of list) done();
  };
  const loop = async () => {
    running = true;
    try {
      do {
        pending = false;
        if (!canRun()) break;
        try {
          await run();
        } catch {
          // run reports its own errors; the loop and its waiters still settle.
        }
      } while (pending && canRun());
    } finally {
      running = false;
      settle();
    }
  };
  return () => {
    const done = new Promise<void>((resolve) => waiters.push(resolve));
    if (running) pending = true;
    else void loop();
    return done;
  };
}
