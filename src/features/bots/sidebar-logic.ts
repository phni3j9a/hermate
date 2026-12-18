// Pure helpers for the Bot Chat right sidebar (#156, #165): row titles/previews, pinned ordering and pin toggle
// wording, the unread flag, and how local title/preview matches combine with server search hits (the Agent's main
// chat collapsed into one hit first). No React Native imports so bun tests can import it.
import type { SessionSummary } from '../chat/logic/history';
import type { ProfileRow } from '../../hermes/transport/client';
import { sessionUnread, type BotsLocalState } from '../../hermes/bots/local-state';
import { sideChatRows } from './conversation';

/** A side chat's title with the preview as fallback, then a neutral name for a row carrying neither. */
export function sideChatTitle(row: Pick<SessionSummary, 'title' | 'preview'>): string {
  return row.title.trim() || row.preview.trim() || '新しいサイドチャット';
}

/** Pinned side chats first, keeping the authoritative order within each group. */
export function orderPinnedSideChats<T extends Pick<SessionSummary, 'pinned'>>(rows: readonly T[]): T[] {
  const pinned: T[] = [];
  const rest: T[] = [];
  for (const row of rows) (row.pinned ? pinned : rest).push(row);
  return [...pinned, ...rest];
}

/** The pin / unpin menu item and accessibility action for a side chat's current state. */
export function pinAction(row: Pick<SessionSummary, 'pinned'>): {
  name: 'pin';
  label: 'ピン留め' | 'ピン留め解除';
  icon: 'pin' | 'pin-off';
  next: boolean;
} {
  return row.pinned
    ? { name: 'pin', label: 'ピン留め解除', icon: 'pin-off', next: false }
    : { name: 'pin', label: 'ピン留め', icon: 'pin', next: true };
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

export const HOME_SIDE_CHAT_LIMIT = 2;

/** Active side chats for the home L-tree: main/cron/archived excluded, duplicate ids collapsed and strictly ordered
 *  by lastActive descending (the server may place pinned rows first; the tree ignores pinning). */
export function homeSideChatCandidates<T extends SessionSummary>(rows: readonly T[], canonical: readonly string[]): T[] {
  const filtered = sideChatRows(rows, canonical).filter((row) => !!row.id && row.archived !== true);
  const sorted = [...filtered].sort((a, b) => b.lastActive - a.lastActive);
  const seen = new Set<string>();
  return sorted.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

/** The up-to-2 most recent side chats for an Agent's home row, plus whether a "see all" row is needed. `hasMore`
 *  is also true when exactly the limit remains but the server reported another page (never an exact total). */
export function selectHomeSideChats(
  rows: readonly SessionSummary[],
  canonical: readonly string[],
  opts: { hasMore?: boolean; running?: ReadonlyMap<string, boolean> } = {},
): { rows: SessionSummary[]; hasMore: boolean } {
  const all = homeSideChatCandidates(rows, canonical);
  const picked = all.slice(0, HOME_SIDE_CHAT_LIMIT);
  const shown = opts.running
    ? picked.map((row) => ({ ...row, running: opts.running!.get(row.id) ?? row.running }))
    : picked;
  return {
    rows: shown,
    hasMore: all.length > HOME_SIDE_CHAT_LIMIT || (all.length === HOME_SIDE_CHAT_LIMIT && opts.hasMore === true),
  };
}

/** Route params for BotChat's one-shot right-sidebar request: `open` applies it, `consume` clears the param. */
export function openSidebarRequest(params: { openSidebar?: boolean }): { open: boolean; consume: boolean } {
  return { open: params.openSidebar === true, consume: params.openSidebar !== undefined };
}

/** The Agent rows whose home L-tree is shown: bots in expanded visible sections, never the hidden Agents section
 *  (`roster.hidden`, or the lone always-open 未分類 section as BotsScreen renders it). */
export function homeSideChatProfiles(
  roster: {
    sections: readonly { key: string; bots: readonly { row: ProfileRow }[] }[];
    hidden: readonly { row: ProfileRow }[];
  },
  collapsed: Readonly<Record<string, boolean>>,
): ProfileRow[] {
  const lone = roster.sections.length === 1 && roster.sections[0].key === 'none';
  const hidden = new Set(roster.hidden.map((bot) => bot.row.name));
  return roster.sections.flatMap((section) =>
    lone || !collapsed[section.key]
      ? section.bots.map((bot) => bot.row).filter((row) => !hidden.has(row.name))
      : [],
  );
}

export interface SideSearchHit {
  row: SessionSummary;
  /** The row is archived: open it in the read-only view. */
  archived: boolean;
  /** The Agent's canonical main chat: open main instead of the row as a side chat. */
  main?: boolean;
}

type SearchRow = SessionSummary & { resolved_id?: string | null; session_id?: string | null };

/** A server hit for the Agent's main chat (id, compressed-chat lineage root, or session alias). */
function isMainHit(row: SearchRow, canonical: ReadonlySet<string>): boolean {
  return [row.id, row.lineageRoot, row.resolved_id, row.session_id].some((id) => !!id && canonical.has(id));
}

const isCron = (row: Pick<SessionSummary, 'source'>) => String(row.source ?? '').trim().toLowerCase() === 'cron';

/**
 * Sidebar search results: one main-chat hit first when the server matched the canonical session(s) (collapsed),
 * then local title/preview matches from the active side-chat list (always writable), then server hits for messages
 * the local list does not know, excluding cron runs and collapsing duplicate ids. A server side row reported
 * archived opens read-only.
 */
export function mergeSideSearch(
  localRows: readonly SessionSummary[],
  serverRows: readonly SessionSummary[],
  canonical: readonly string[],
  query: string,
): SideSearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const canonicalIds = new Set(canonical.filter(Boolean));
  const mainRows = serverRows.filter((row) => !!row.id && !isCron(row) && isMainHit(row, canonicalIds));
  // a compressed main chat the stale canonical list misses must not also show up as a side chat
  const seen = new Set(mainRows.map((row) => row.id));
  const sideHits: SideSearchHit[] = [];
  for (const row of sideChatRows(localRows, canonical)) {
    if (!row.id || seen.has(row.id)) continue;
    if (!`${row.title}\n${row.preview}`.toLowerCase().includes(q)) continue;
    seen.add(row.id);
    sideHits.push({ row, archived: false });
  }
  for (const row of serverRows) {
    if (!row.id || isCron(row) || seen.has(row.id)) continue;
    seen.add(row.id);
    sideHits.push({ row, archived: row.archived === true });
  }
  return mainRows.length ? [{ row: mainRows[0], archived: false, main: true }, ...sideHits] : sideHits;
}
