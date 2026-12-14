import type { AccountSnapshot } from './account-scope';

export type Reading = { id: string; offset: number };
export type Draft = { text?: string; reading?: Reading; updatedAt: number };
export const TTL = 7 * 24 * 60 * 60 * 1000;
export const MAX_DRAFTS = 50;
export const FOLLOW_LATEST = 80;

export function draftKey({ origin, username, issuer, subject }: AccountSnapshot, conversation: string) {
  if (origin && issuer && (subject ?? username)) return JSON.stringify([origin, subject ?? username, conversation, issuer]);
  return origin && username != null ? JSON.stringify([origin, username, conversation]) : null;
}

export function prune(entries: Map<string, Draft>, now: number) {
  for (const [key, entry] of entries) if (now - entry.updatedAt >= TTL) entries.delete(key);
  // Entries are reinserted on change and serialized in update order.
  while (entries.size > MAX_DRAFTS) entries.delete(entries.keys().next().value!);
}

export function composerText(draft?: string, initialPrompt?: string, edit?: string) {
  // An explicit prompt already has its own handoff; never put it in the box for a second send.
  return edit ?? (initialPrompt !== undefined ? '' : draft ?? '');
}

// All three lists are inverted. Match Chat's maintainVisibleContentPosition threshold.
export function readingAt(y: number, cells: ReadonlyMap<string, { y: number; height: number }>): Reading | undefined {
  if (y <= FOLLOW_LATEST) return;
  // Anchor just above the dock, including when one long response fills the viewport.
  let nearest: Reading | undefined;
  for (const [id, cell] of cells) {
    if (cell.y > y + 150 || cell.y + cell.height < y) continue;
    if (!nearest || cell.y > y - nearest.offset) nearest = { id, offset: y - cell.y };
  }
  return nearest;
}

export function restoreIndex(rows: readonly { key: string }[], reading: Reading | undefined, searching: boolean) {
  return !reading || searching ? -1 : rows.findIndex((row) => row.key === reading.id);
}
