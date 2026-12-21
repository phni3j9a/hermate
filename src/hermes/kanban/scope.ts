// Per-connection / account / target profile / board scoping for Kanban state
// (query caches, selected board, filters, pinned boards + order) and tiny
// AsyncStorage-shaped helpers for the persisted board + filter selection. Pure
// TS: the caller hands in AsyncStorage, so bun tests use a Map and no React
// Native module is imported.
import { TEST_PROFILE_ONLY, type HermesSnapshot } from '../transport/client';
import { scopeOf, scopedKey } from '../../storage/account-scope';

export type KanbanScopeSnapshot = Pick<
  HermesSnapshot, 'origin' | 'username' | 'devAttach' | 'runtime' | 'issuer' | 'subject' | 'demo'
>;

/**
 * The connection/account segment for cache keys: same shape as `routines-api.accountKey`
 * (external login → account scope, dev-attach → gateway instance, else origin + user),
 * with the offline demo marked so its state never shares a real gateway's keys.
 */
export function kanbanConnectionKey(s: KanbanScopeSnapshot): string {
  if (s.issuer) return scopeOf(s) ?? '';
  if (s.demo) return `demo\n${s.origin ?? ''}\n${s.username ?? 'demo'}`;
  return s.devAttach
    ? `dev-attach\n${s.runtime?.instance_id ?? ''}`
    : `${s.origin ?? ''}\n${s.username ?? ''}`;
}

/** Target profile segment ('' = no profile filter). */
export const kanbanProfileKey = (profile?: string | null) => (profile ?? '').trim();

/**
 * Deterministic key for caches / selected board / filters: connection + target
 * profile + board slug (each URI-encoded, so separators inside a part are safe).
 */
export function kanbanScopeKey(s: KanbanScopeSnapshot, profile?: string | null, boardSlug?: string | null): string {
  return [kanbanConnectionKey(s), kanbanProfileKey(profile), (boardSlug ?? '').trim()]
    .map((part) => encodeURIComponent(part)).join('|');
}

/** Whether Kanban writes are allowed up front (demo or a writable real session;
 * not dev-attach, and not the TEST_PROFILE_ONLY HTTP write guard). */
export function kanbanWritable(s: Pick<HermesSnapshot, 'devAttach' | 'demo' | 'writable'>): boolean {
  return !s.devAttach && (s.demo || (s.writable && !TEST_PROFILE_ONLY));
}

// ---------------------------------------------------------------- persisted view selection

export const KANBAN_BOARD_KEY = 'hermate.kanban.board.v1';
export const KANBAN_FILTERS_KEY = 'hermate.kanban.filters.v1';
export const KANBAN_BOARD_PREFS_KEY = 'hermate.kanban.board-prefs.v1';

export interface KanbanFilters {
  /** '' = all assignees. */
  assignee: string;
  /** '' = all tenants. */
  tenant: string;
  includeArchived: boolean;
}

export const emptyKanbanFilters = (): KanbanFilters => ({ assignee: '', tenant: '', includeArchived: false });

/**
 * Locally persisted board layout for a connection/account + target profile:
 * pinned slugs in display order and the display order for the remaining boards.
 * Slugs that no longer exist are tolerated (kept hidden until the board returns).
 */
export interface KanbanBoardPrefs {
  pinned: string[];
  order: string[];
}

export const emptyKanbanBoardPrefs = (): KanbanBoardPrefs => ({ pinned: [], order: [] });

const cleanSlugList = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const slug = item.trim();
    if (slug && !out.includes(slug)) out.push(slug);
  }
  return out;
};

export function normalizeKanbanBoardPrefs(prefs?: Partial<KanbanBoardPrefs> | null): KanbanBoardPrefs {
  return { pinned: cleanSlugList(prefs?.pinned), order: cleanSlugList(prefs?.order) };
}

export function parseKanbanBoardPrefs(raw: string | null | undefined): KanbanBoardPrefs {
  if (!raw) return emptyKanbanBoardPrefs();
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyKanbanBoardPrefs();
    const rec = value as Record<string, unknown>;
    return normalizeKanbanBoardPrefs({ pinned: cleanSlugList(rec.pinned), order: cleanSlugList(rec.order) });
  } catch {
    return emptyKanbanBoardPrefs();
  }
}

export const serializeKanbanBoardPrefs = (prefs?: Partial<KanbanBoardPrefs> | null) =>
  JSON.stringify(normalizeKanbanBoardPrefs(prefs));

/** Storage key for the selected board slug (connection + target profile). */
export const kanbanBoardStorageKey = (s: KanbanScopeSnapshot, profile?: string | null) =>
  scopedKey(KANBAN_BOARD_KEY, kanbanScopeKey(s, profile));

/** Storage key for board filters (connection + target profile + board slug). */
export const kanbanFiltersStorageKey = (s: KanbanScopeSnapshot, profile?: string | null, boardSlug?: string | null) =>
  scopedKey(KANBAN_FILTERS_KEY, kanbanScopeKey(s, profile, boardSlug));

/** Storage key for pinned slugs + board display order (connection + target profile). */
export const kanbanBoardPrefsStorageKey = (s: KanbanScopeSnapshot, profile?: string | null) =>
  scopedKey(KANBAN_BOARD_PREFS_KEY, kanbanScopeKey(s, profile));

export function parseSelectedBoard(raw: string | null | undefined): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

export function parseKanbanFilters(raw: string | null | undefined): KanbanFilters {
  if (!raw) return emptyKanbanFilters();
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyKanbanFilters();
    const rec = value as Record<string, unknown>;
    return {
      assignee: typeof rec.assignee === 'string' ? rec.assignee.trim() : '',
      tenant: typeof rec.tenant === 'string' ? rec.tenant.trim() : '',
      includeArchived: rec.includeArchived === true,
    };
  } catch {
    return emptyKanbanFilters();
  }
}

export const serializeKanbanFilters = (filters: KanbanFilters) =>
  JSON.stringify({ assignee: filters.assignee.trim(), tenant: filters.tenant.trim(), includeArchived: !!filters.includeArchived });

export interface KanbanKeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export async function loadKanbanBoard(
  storage: KanbanKeyValueStorage, s: KanbanScopeSnapshot, profile?: string | null,
): Promise<string> {
  return parseSelectedBoard(await storage.getItem(kanbanBoardStorageKey(s, profile)));
}

export async function saveKanbanBoard(
  storage: KanbanKeyValueStorage, s: KanbanScopeSnapshot, profile: string | null | undefined, board: string,
): Promise<void> {
  await storage.setItem(kanbanBoardStorageKey(s, profile), parseSelectedBoard(board));
}

export async function loadKanbanFilters(
  storage: KanbanKeyValueStorage, s: KanbanScopeSnapshot, profile: string | null | undefined, boardSlug?: string | null,
): Promise<KanbanFilters> {
  return parseKanbanFilters(await storage.getItem(kanbanFiltersStorageKey(s, profile, boardSlug)));
}

export async function saveKanbanFilters(
  storage: KanbanKeyValueStorage, s: KanbanScopeSnapshot, profile: string | null | undefined, boardSlug: string | null | undefined,
  filters: KanbanFilters,
): Promise<void> {
  await storage.setItem(kanbanFiltersStorageKey(s, profile, boardSlug), serializeKanbanFilters(filters));
}

export async function loadKanbanBoardPrefs(
  storage: KanbanKeyValueStorage, s: KanbanScopeSnapshot, profile?: string | null,
): Promise<KanbanBoardPrefs> {
  return parseKanbanBoardPrefs(await storage.getItem(kanbanBoardPrefsStorageKey(s, profile)));
}

export async function saveKanbanBoardPrefs(
  storage: KanbanKeyValueStorage, s: KanbanScopeSnapshot, profile: string | null | undefined, prefs: KanbanBoardPrefs,
): Promise<void> {
  await storage.setItem(kanbanBoardPrefsStorageKey(s, profile), serializeKanbanBoardPrefs(prefs));
}
