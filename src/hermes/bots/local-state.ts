import type { ProfileRow } from '../transport/client';
import type { LocalFolder } from './roster';
import { readBotMeta } from './bot-meta';

export interface SeenMark { count: number; at: number }
export interface BotsLocalState {
  v: 1; folders: LocalFolder[]; notify: Record<string, boolean>; seen: Record<string, SeenMark>;
  collapsed: Record<string, boolean>; recent: string[];
}
export const EMPTY_LOCAL: BotsLocalState = { v: 1, folders: [], notify: {}, seen: {}, collapsed: {}, recent: [] };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function entries<T>(o: unknown, valid: (v: unknown) => v is T): Record<string, T> {
  return Object.fromEntries(Object.entries(record(o) ? o : {}).filter((pair): pair is [string, T] => valid(pair[1])));
}
export function parseLocal(raw: string | null): BotsLocalState {
  let v: unknown;
  try { v = raw && JSON.parse(raw); } catch { return EMPTY_LOCAL; }
  if (!record(v) || v.v !== 1) return EMPTY_LOCAL;
  const bool = (x: unknown): x is boolean => typeof x === 'boolean';
  return { v: 1, notify: entries(v.notify, bool), collapsed: entries(v.collapsed, bool),
    seen: entries(v.seen, (x): x is SeenMark => record(x) && Number.isFinite(x.at) && Number.isInteger(x.count) && Number(x.count) >= 0),
    folders: Array.isArray(v.folders) ? v.folders.filter(f => record(f) && typeof f.id === 'string' && typeof f.name === 'string' && f.id && f.name.trim()) : [],
    recent: Array.isArray(v.recent) ? v.recent.filter(q => typeof q === 'string' && q.trim()).slice(0, 8) : [] };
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
export const LOCAL_KEY = 'hermate.bots.v1';
export interface KeyValueStore { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> }
export function createLocalStore(kv: KeyValueStore) {
  let state = EMPTY_LOCAL, tail = Promise.resolve();
  let loaded: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  function publish(s: BotsLocalState) { state = s; for (const l of listeners) l(); }
  async function load() {
    await (loaded ??= kv.getItem(LOCAL_KEY).then(raw => publish(parseLocal(raw))).catch(e => { loaded = undefined; throw e; }));
    return state;
  }
  return { load, get: () => state,
    update(fn: (s: BotsLocalState) => BotsLocalState) {
      const result = tail.then(async () => {
        await load();
        const next = fn(state);
        if (state === next) return;
        await kv.setItem(LOCAL_KEY, JSON.stringify(next));
        publish(next);
      });
      tail = result.catch(() => {});
      return result;
    },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; } };
}
