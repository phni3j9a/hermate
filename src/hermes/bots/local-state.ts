import { accountTask, BOTS_KEY, currentAccount, onAccountChange } from '../../storage/account-data';
import { scopedKey } from '../../storage/account-scope';
import type { ProfileRow } from '../transport/client';
import type { LocalFolder } from './roster';
import { readBotMeta } from './bot-meta';

export interface SeenMark { count: number; at: number }
export type SessionSeenMarks = Record<string, SeenMark>;
/** Device-side organisation for a group (groups are not profiles, so this has no server metadata). */
export interface GroupPrefs { pinned?: boolean; hidden?: boolean; sectionId?: string | null; sectionName?: string | null }
export interface BotsLocalState {
  v: 1; folders: LocalFolder[]; notify: Record<string, boolean>; seen: Record<string, SeenMark>;
  /** Side-chat read marks by profile → stored session id. Canonical `seen` is kept separate. */
  sessionSeen: Record<string, SessionSeenMarks>;
  collapsed: Record<string, boolean>; recent: string[];
  /** Group preferences by room id; omitted when empty so existing stored records keep their shape. */
  groupPrefs?: Record<string, GroupPrefs>;
}
export const EMPTY_LOCAL: BotsLocalState = { v: 1, folders: [], notify: {}, seen: {}, sessionSeen: {}, collapsed: {}, recent: [] };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function entries<T>(o: unknown, valid: (v: unknown) => v is T): Record<string, T> {
  return Object.fromEntries(Object.entries(record(o) ? o : {}).filter((pair): pair is [string, T] => valid(pair[1])));
}
const isSeenMark = (x: unknown): x is SeenMark =>
  record(x) && Number.isFinite(x.at) && Number.isInteger(x.count) && Number(x.count) >= 0;
function cleanGroupPrefs(p: GroupPrefs): GroupPrefs {
  const out: GroupPrefs = {};
  if (typeof p.pinned === 'boolean') out.pinned = p.pinned;
  if (typeof p.hidden === 'boolean') out.hidden = p.hidden;
  if (typeof p.sectionId === 'string' && p.sectionId) out.sectionId = p.sectionId;
  else if (p.sectionId === null) out.sectionId = null;
  if (typeof p.sectionName === 'string' && p.sectionName) out.sectionName = p.sectionName;
  else if (p.sectionName === null) out.sectionName = null;
  return out;
}
const isGroupPrefs = (x: unknown): x is GroupPrefs => {
  if (!record(x)) return false;
  for (const k of ['pinned', 'hidden']) if (k in x && typeof x[k] !== 'boolean') return false;
  for (const k of ['sectionId', 'sectionName']) if (k in x && x[k] !== null && typeof x[k] !== 'string') return false;
  return true;
};
export function parseLocal(raw: string | null): BotsLocalState {
  let v: unknown;
  try { v = raw && JSON.parse(raw); } catch { return EMPTY_LOCAL; }
  if (!record(v) || v.v !== 1) return EMPTY_LOCAL;
  const bool = (x: unknown): x is boolean => typeof x === 'boolean';
  const groupPrefs = Object.fromEntries(Object.entries(entries(v.groupPrefs, isGroupPrefs))
    .map(([id, p]) => [id, cleanGroupPrefs(p)] as const)
    .filter(([id, p]) => !!id && Object.keys(p).length > 0));
  return { v: 1, notify: entries(v.notify, bool), collapsed: entries(v.collapsed, bool),
    seen: entries(v.seen, isSeenMark),
    // Old v1 records have no sessionSeen field: keep them readable without losing any existing state.
    sessionSeen: Object.fromEntries(Object.entries(entries(v.sessionSeen, (x): x is SessionSeenMarks => record(x)))
      .map(([name, marks]) => [name, entries(marks, isSeenMark)] as const)
      .filter(([, marks]) => Object.keys(marks).length > 0)),
    folders: Array.isArray(v.folders) ? v.folders.filter(f => record(f) && typeof f.id === 'string' && typeof f.name === 'string' && f.id && f.name.trim()) : [],
    recent: Array.isArray(v.recent) ? v.recent.filter(q => typeof q === 'string' && q.trim()).slice(0, 8) : [],
    ...(Object.keys(groupPrefs).length ? { groupPrefs } : {}) };
}
/** Set (or clear, with undefined values) a group's local preferences. */
export function setGroupPref(s: BotsLocalState, roomId: string, patch: Partial<GroupPrefs>): BotsLocalState {
  if (!roomId) return s;
  const next: GroupPrefs = { ...(s.groupPrefs?.[roomId] ?? {}), ...patch };
  for (const key of Object.keys(patch) as (keyof GroupPrefs)[]) if (patch[key] === undefined) delete next[key];
  const clean = cleanGroupPrefs(next);
  const groupPrefs = { ...(s.groupPrefs ?? {}) };
  if (Object.keys(clean).length) groupPrefs[roomId] = clean; else delete groupPrefs[roomId];
  const updated: BotsLocalState = { ...s, groupPrefs };
  // A folder learned from a remote Agent must survive when its last Agent moves away.
  if (patch.sectionId && patch.sectionName && !s.folders.some((f) => f.id === patch.sectionId)) {
    updated.folders = [...s.folders, { id: patch.sectionId, name: patch.sectionName }];
  }
  if (!Object.keys(groupPrefs).length) delete updated.groupPrefs;
  return updated;
}
export function addFolder(s: BotsLocalState, name: string, makeId: () => string) {
  name = name.trim();
  if (!name || s.folders.some(f => f.name === name)) return { state: s, folder: null };
  const folder = { id: makeId(), name };
  return { state: { ...s, folders: [...s.folders, folder] }, folder };
}
export function folderChoices(s: Pick<BotsLocalState, 'folders'>, rows: ProfileRow[]): LocalFolder[] {
  const known = new Set(s.folders.map(f => f.id));
  const extra: LocalFolder[] = [];
  for (const row of rows) {
    const { sectionId: id, sectionName } = readBotMeta(row);
    if (!id || known.has(id)) continue;
    known.add(id);
    extra.push({ id, name: sectionName || '名前のないフォルダ' });
  }
  return [...s.folders, ...extra.sort((a,b) => a.name.localeCompare(b.name, 'ja'))];
}
export function setNotify(s: BotsLocalState, profile: string, on: boolean): BotsLocalState {
  return { ...s, notify: { ...s.notify, [profile]: on } };
}
export function notifyOn(s: BotsLocalState, profile: string) { return s.notify[profile] !== false; }
export function toggleCollapsed(s: BotsLocalState, key: string): BotsLocalState {
  return { ...s, collapsed: { ...s.collapsed, [key]: s.collapsed[key] !== true } };
}
export function removeRecent(s: BotsLocalState, q: string): BotsLocalState {
  return { ...s, recent: s.recent.filter(r => r.toLowerCase() !== q.trim().toLowerCase()) };
}
export function pushRecent(s: BotsLocalState, q: string): BotsLocalState {
  q = q.trim();
  return q ? { ...s, recent: [q, ...removeRecent(s, q).recent].slice(0, 8) } : s;
}
export function markSeen(s: BotsLocalState, profile: string, count: number, now: number): BotsLocalState {
  return { ...s, seen: { ...s.seen, [profile]: { count, at: now } } };
}
export function unreadCount(s: Pick<BotsLocalState, 'seen'>, row: ProfileRow) {
  const mark = s.seen[row.name];
  return typeof mark?.count === 'number' ? Math.max(0, (row.canonical_session?.message_count ?? 0) - mark.count) : 0;
}
export function baselineSeen(s: BotsLocalState, rows: ProfileRow[], now: number): BotsLocalState {
  const missing = rows.filter(r => !Object.prototype.hasOwnProperty.call(s.seen, r.name));
  if (!missing.length) return s;
  const marks = Object.fromEntries(missing.map(r => [r.name, { count: r.canonical_session?.message_count ?? 0, at: now }]));
  return { ...s, seen: { ...s.seen, ...marks } };
}

/** A side-chat summary: accepts SessionSummary (camelCase) and raw session-list rows (snake_case). */
export interface SessionSummaryLike {
  id?: string | null; session_id?: string | null; messageCount?: number | null; message_count?: number | null;
  running?: boolean | null;
}
const sessionSummaryId = (x: SessionSummaryLike) =>
  (typeof x.id === 'string' && x.id) || (typeof x.session_id === 'string' && x.session_id) || '';
const sessionSummaryCount = (x: SessionSummaryLike) => {
  const n = x.messageCount ?? x.message_count ?? 0;
  return Number.isFinite(n) ? Number(n) : 0;
};
/** Remember how many messages of a side chat were seen. */
export function markSessionSeen(
  s: BotsLocalState, profile: string, id: string, count: number, now = Date.now(),
): BotsLocalState {
  if (!id) return s;
  const marks = s.sessionSeen[profile] ?? {};
  const prev = marks[id];
  if (prev && prev.count === count && prev.at === now) return s;
  return { ...s, sessionSeen: { ...s.sessionSeen, [profile]: { ...marks, [id]: { count, at: now } } } };
}
/** A side chat's unread count; one not marked yet is treated as read (baseline it first). */
export function sessionUnread(s: Pick<BotsLocalState, 'sessionSeen'>, profile: string, summary: SessionSummaryLike) {
  const id = sessionSummaryId(summary);
  if (!id) return 0;
  const mark = s.sessionSeen?.[profile]?.[id];
  return typeof mark?.count === 'number' ? Math.max(0, sessionSummaryCount(summary) - mark.count) : 0;
}
/** Mark newly observed side chats at their current counts so existing messages are not reported unread. */
export function baselineSessionSeen(
  s: BotsLocalState, profile: string, sessions: readonly SessionSummaryLike[], now = Date.now(),
): BotsLocalState {
  const current = s.sessionSeen[profile] ?? {};
  const missing = sessions.filter((x) => {
    const id = sessionSummaryId(x);
    return !!id && !Object.prototype.hasOwnProperty.call(current, id);
  });
  if (!missing.length) return s;
  const marks = { ...current };
  for (const x of missing) marks[sessionSummaryId(x)] = { count: sessionSummaryCount(x), at: now };
  return { ...s, sessionSeen: { ...s.sessionSeen, [profile]: marks } };
}
/** True when a side chat other than `currentId` is unread or has a running turn (the sidebar button's dot). */
export function otherSideChatActivity(
  s: Pick<BotsLocalState, 'sessionSeen'>, profile: string, sessions: readonly SessionSummaryLike[],
  currentId?: string | null,
): boolean {
  return sessions.some((x) => {
    const id = sessionSummaryId(x);
    return !!id && id !== currentId && (x.running === true || sessionUnread(s, profile, x) > 0);
  });
}
export const LOCAL_KEY = BOTS_KEY;
export interface KeyValueStore { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> }
export function createLocalStore(kv: KeyValueStore) {
  let state = EMPTY_LOCAL, loaded = false;
  const listeners = new Set<() => void>();
  function publish(s: BotsLocalState) { state = s; for (const l of listeners) l(); }
  function run(fn?: (s: BotsLocalState) => BotsLocalState) {
    const owner = currentAccount();
    return accountTask(async () => {
      if (!owner.scope || owner !== currentAccount()) return EMPTY_LOCAL;
      const key = scopedKey(LOCAL_KEY, owner.scope);
      if (!loaded) {
        const raw = await kv.getItem(key);
        if (owner !== currentAccount()) return EMPTY_LOCAL;
        loaded = true;
        publish(parseLocal(raw));
      }
      if (fn && owner === currentAccount()) {
        const next = fn(state);
        if (state !== next) {
          await kv.setItem(key, JSON.stringify(next));
          if (owner === currentAccount()) publish(next);
        }
      }
      return owner === currentAccount() ? state : EMPTY_LOCAL;
    });
  }
  onAccountChange(() => {
    loaded = false;
    publish(EMPTY_LOCAL);
    if (listeners.size) void run().catch(() => {});
  });
  return { load: () => run(), get: () => state,
    async update(fn: (s: BotsLocalState) => BotsLocalState) { await run(fn); },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; } };
}
