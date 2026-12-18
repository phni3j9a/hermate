// Pure helpers for the Bot Chat right sidebar (#156): row titles/previews, the unread flag, and how local
// title/preview matches combine with server search hits. No React Native imports so bun tests can import it.
import type { SessionSummary } from '../chat/logic/history';
import { sessionUnread, type BotsLocalState } from '../../hermes/bots/local-state';
import { sideChatRows } from './conversation';

/** A side chat's title with the preview as fallback, then a neutral name for a row carrying neither. */
export function sideChatTitle(row: Pick<SessionSummary, 'title' | 'preview'>): string {
  return row.title.trim() || row.preview.trim() || '新しいサイドチャット';
}

/** The preview line under a side chat's title ('' when there is none or it only repeats the title). */
export function sideChatPreview(row: Pick<SessionSummary, 'title' | 'preview'>): string {
  const preview = row.preview.trim();
  return preview && preview !== sideChatTitle(row) ? preview : '';
}

/**
 * Whether a side-chat row shows its unread dot in the sidebar: it has unseen messages and is not the conversation
 * currently on screen.
 */
export function sideRowUnread(
  local: Pick<BotsLocalState, 'sessionSeen'>,
  profile: string,
  row: Pick<SessionSummary, 'id' | 'messageCount'>,
  currentId?: string | null,
): boolean {
  if (currentId && row.id === currentId) return false;
  return sessionUnread(local, profile, row) > 0;
}

export interface SideSearchHit {
  row: SessionSummary;
  /** The row is archived: open it in the read-only view. */
  archived: boolean;
}

/**
 * Sidebar search results: local title/preview matches from the active side-chat list first (always writable), then
 * server hits for messages the local list does not know, excluding canonical sessions and cron runs and collapsing
 * duplicate ids. A server row reported archived opens read-only.
 */
export function mergeSideSearch(
  localRows: readonly SessionSummary[],
  serverRows: readonly SessionSummary[],
  canonical: readonly string[],
  query: string,
): SideSearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const seen = new Set<string>();
  const hits: SideSearchHit[] = [];
  for (const row of sideChatRows(localRows, canonical)) {
    if (!row.id || seen.has(row.id)) continue;
    if (!`${row.title}\n${row.preview}`.toLowerCase().includes(q)) continue;
    seen.add(row.id);
    hits.push({ row, archived: false });
  }
  for (const row of sideChatRows(serverRows, canonical)) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    hits.push({ row, archived: row.archived === true });
  }
  return hits;
}
