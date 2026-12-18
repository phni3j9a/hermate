import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { ProfileRow } from '../../hermes/transport/client';
import type { CanonicalSessionListRow } from '../../hermes/vendor/gateway-contract.generated';
import { onAccountChange } from '../../storage/account-data';
import { baselineSessionSeen, createLocalStore } from '../../hermes/bots/local-state';
import { canonicalIds, liveBotStatus, type BotStatus } from '../../hermes/bots/roster';
import type { SessionSummary } from '../chat/logic/history';
import {
  copyHomeSideEntries, createSingleFlight, emptyHomeSideEntries, fetchHomeSideChats, HOME_SIDE_CHAT_CONCURRENCY,
  mergeHomeSideEntries, readHomeSideEntry, runPool, toHomeSideChats,
  type HomeSideChats, type HomeSideEntries,
} from './home-side-chats';
export type { HomeSideChat, HomeSideChats } from './home-side-chats';

const local = createLocalStore(AsyncStorage);
export const loadBotsLocal = local.load, updateBotsLocal = local.update;
export function useBotsLocal() {
  useEffect(() => { void local.load().catch(() => {}); }, []);
  return useSyncExternalStore(local.subscribe, local.get);
}
export const MAIN_ATTENTION_KEY = 'main';
type AttentionNote = { text: string; question: boolean };
// profile → session key (main, or a side chat's stored id) → waiting prompt. Per session so one chat clearing
// its cards does not clear another conversation's badge.
let attention: Record<string, Record<string, AttentionNote>> = {};
type AttentionOwner = { profile: string; main: boolean; key: string };
// live session ids → profile/main/key, so approval events from side chats still reach their Agent row.
const sessionOwners = new Map<string, AttentionOwner[]>();
let attentionOwner: string | undefined;
let homeSideCache: { owner: string; entries: HomeSideEntries } = { owner: '', entries: emptyHomeSideEntries() };
let homeSideGeneration = 0;
let homeSideRefresh: () => Promise<void> = async () => {};
/** Refetch the mounted Agents home side-chat tree (pull-to-refresh); resolves when the refresh finishes. */
export function refreshHomeSideChats(): Promise<void> {
  return homeSideRefresh();
}
const noHomeEntries: HomeSideEntries = emptyHomeSideEntries();
onAccountChange(() => { attention = {}; sessionOwners.clear(); attentionOwner = undefined; homeSideCache = { owner: '', entries: emptyHomeSideEntries() }; homeSideGeneration++; });
const noPrompts: Record<string, Record<string, AttentionNote>> = {};
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** `sessionKey` defaults to the canonical main chat so existing main-chat callers keep working. */
export function reportAttention(profile: string, on: boolean, text = '', question = false, sessionKey = MAIN_ATTENTION_KEY) {
  const current = attention[profile] ?? {};
  const prev = current[sessionKey];
  if (on) {
    if (prev && prev.text === text && prev.question === question) return;
    attention = { ...attention, [profile]: { ...current, [sessionKey]: { text, question } } };
  } else {
    if (!prev) return;
    const next = { ...current };
    delete next[sessionKey];
    const all = { ...attention };
    if (Object.keys(next).length) all[profile] = next;
    else delete all[profile];
    attention = all;
  }
  for (const l of listeners) l();
}
function rememberSessions(profile: string, ids: readonly string[], sessions: readonly CanonicalSessionListRow[]) {
  const add = (id: string | null | undefined, main: boolean, key: string) => {
    if (!id) return;
    const list = sessionOwners.get(id) ?? [];
    const next = { profile, main, key };
    const hit = list.findIndex(o => o.profile === profile);
    if (hit >= 0) list[hit] = next;
    else list.push(next);
    sessionOwners.set(id, list);
  };
  for (const id of ids) add(id, true, MAIN_ATTENTION_KEY);
  const canonical = ids.length
    ? sessions.find(r => [r.id, r.resolved_id, r.session_id].some(id => !!id && ids.includes(id)))
    : undefined;
  for (const r of sessions) {
    const main = r === canonical;
    const key = main ? MAIN_ATTENTION_KEY : r.id || r.session_id;
    add(r.session_id, main, key);
    add(r.id, main, key);
    add(r.resolved_id, main, key);
  }
}
function ownerFor(
  sessionId: string | undefined,
  profile: string | undefined,
  targets: readonly { name: string; ids: string[] }[],
): AttentionOwner | undefined {
  const mapped = sessionId ? sessionOwners.get(sessionId) : undefined;
  // An event's own profile wins over another profile that happens to cache the same session id.
  const hit = profile ? mapped?.find(o => o.profile === profile) : mapped?.[0];
  if (hit) return hit;
  const target = sessionId ? targets.find(t => t.ids.includes(sessionId) && (!profile || t.name === profile)) : undefined;
  if (target) return { profile: target.name, main: true, key: MAIN_ATTENTION_KEY };
  if (!profile) return undefined;
  return { profile, main: false, key: sessionId || MAIN_ATTENTION_KEY };
}
/** BotStatus per Bot, plus `question`: what it waits on is a question (clarify) rather than an approval. */
export function useRosterStatus(rows: ProfileRow[]): Record<string, BotStatus & { question?: boolean; attentionSessionId?: string }> {
  const client = useHermesClient();
  const { origin, username } = useAuthState();
  const owner = JSON.stringify([origin, username]);
  const prompts = useSyncExternalStore(subscribe, () => attentionOwner === owner ? attention : noPrompts);
  useEffect(() => {
    if (attentionOwner === owner) return;
    // Prompt text from another sign-in must not surface under a same-named bot.
    if (attentionOwner !== undefined) { attention = {}; sessionOwners.clear(); }
    attentionOwner = owner;
    for (const l of listeners) l();
  }, [owner]);
  const [status, setStatus] = useState<Record<string, BotStatus>>({});
  const targets = useMemo(() => rows.map(r => ({ name: r.name, ids: canonicalIds(r) })), [rows]);
  useEffect(() => client.onEvent(e => {
    if (!['approval.request','clarify.request','approval.settled','clarify.settled'].includes(e.type)) return;
    const info = ownerFor(e.session_id, e.profile, targets);
    if (!info) return;
    const p = e.payload;
    const text = p && ('question' in p ? p.question : 'description' in p ? p.description : undefined);
    reportAttention(info.profile, e.type.endsWith('.request'), typeof text === 'string' ? text : undefined,
      e.type === 'clarify.request', info.key);
  }), [client, targets]);
  useFocusEffect(useCallback(() => {
    let generation = 0, timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      const g = ++generation;
      const results = await Promise.allSettled(targets.map(async ({ name, ids }) => {
        const { sessions } = await client.readRpc<{ sessions: CanonicalSessionListRow[] }>('session.list', { profile: name, scope: 'live', include_hidden: true, limit: 50 });
        rememberSessions(name, ids, sessions);
        return [name, liveBotStatus(ids, sessions)] as const;
      }));
      if (g !== generation) return;
      setStatus(prev => Object.fromEntries(results.map((r,i) => r.status === 'fulfilled' ? r.value : [targets[i].name, prev[targets[i].name] ?? {}])));
    }
    void refresh();
    const off = client.onEvent(e => {
      if (!['message.complete', 'sessions.changed', 'session.title', 'approval.request', 'clarify.request'].includes(e.type) && !e.type.endsWith('.settled')) return;
      clearTimeout(timer); timer = setTimeout(refresh, 800);
    });
    return () => { generation++; clearTimeout(timer); off(); };
  }, [client, targets]));
  return useMemo(() => Object.fromEntries(rows.map(({ name }) => {
    const notes = prompts[name];
    const entries = notes ? Object.entries(notes) : [];
    const picked = entries.find(([, note]) => note.question)
      ?? (notes?.[MAIN_ATTENTION_KEY] ? [MAIN_ATTENTION_KEY, notes[MAIN_ATTENTION_KEY]] as const : undefined)
      ?? entries[0];
    const [key, note] = picked ?? [];
    const list = entries.map(([, value]) => value);
    return [name, {
      ...status[name], attention: !!note, attentionText: note?.text || undefined,
      question: list.some(n => n.question), attentionSessionId: key && key !== MAIN_ATTENTION_KEY ? key : undefined,
    }];
  })), [rows, prompts, status]);
}

/** Up to 2 recent side chats per displayed Agent for the home L-tree; hidden Agents must not be passed in. */
export function useHomeSideChats(rows: ProfileRow[]): Record<string, HomeSideChats> {
  const client = useHermesClient();
  const local = useBotsLocal();
  const auth = useAuthState();
  // Cache is per profile for instant returns to home; a changed sign-in / gateway instance starts empty.
  const owner = JSON.stringify([auth.origin, auth.username, auth.runtime?.instance_id]);
  const targetKey = rows.map((row) => `${row.name}\u0000${canonicalIds(row).join('\u0000')}`).join('\n');
  const targets = useMemo(() => rows.map((row) => ({ name: row.name, ids: canonicalIds(row) })), [targetKey]);
  const [store, setStore] = useState<{ owner: string; entries: HomeSideEntries }>(() => ({
    owner, entries: homeSideCache.owner === owner ? copyHomeSideEntries(homeSideCache.entries) : emptyHomeSideEntries(),
  }));
  const entries = store.owner === owner ? store.entries : noHomeEntries;
  const [accountEpoch, setAccountEpoch] = useState(0);

  // Account switches / demo entry clear cached rows even if the auth identity string happens to be unchanged.
  useEffect(() => onAccountChange(() => {
    setStore({ owner: '', entries: emptyHomeSideEntries() });
    setAccountEpoch((epoch) => epoch + 1);
  }), []);

  useEffect(() => {
    if (homeSideCache.owner && homeSideCache.owner !== owner) homeSideCache = { owner: '', entries: emptyHomeSideEntries() };
    if (store.owner !== owner) {
      setStore({ owner, entries: homeSideCache.owner === owner ? copyHomeSideEntries(homeSideCache.entries) : emptyHomeSideEntries() });
    }
  }, [owner, store.owner]);

  useFocusEffect(useCallback(() => {
    if (auth.state !== 'connected' || !targets.length) return;
    let active = true, generation = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const effectAccount = homeSideGeneration;
    const stale = (g: number, account: number) => !active || g !== generation || account !== homeSideGeneration;
    async function runRefresh() {
      const g = generation;
      const account = homeSideGeneration;
      const list = targets;
      if (stale(g, account)) return;
      const results = await runPool(
        list.map(({ name, ids }) => () => fetchHomeSideChats(client, name, ids)),
        HOME_SIDE_CHAT_CONCURRENCY,
        () => !stale(g, account),
      );
      if (stale(g, account)) return;
      const updates = emptyHomeSideEntries();
      const observed: [string, SessionSummary[]][] = [];
      for (let i = 0; i < list.length; i++) {
        const result = results[i];
        if (!result || result.status !== 'fulfilled') continue; // keep the previous value for this profile
        const [name, fetched] = [list[i].name, result.value] as const;
        updates[name] = { rows: fetched.rows, hasMore: fetched.hasMore };
        if (fetched.observed.length) observed.push([name, fetched.observed]);
      }
      // Newly observed side chats start read, as in BotChatScreen; existing marks are left untouched.
      if (observed.length) {
        void updateBotsLocal((state) => {
          let next = state;
          for (const [name, rows] of observed) next = baselineSessionSeen(next, name, rows, Date.now());
          return next;
        }).catch(() => {});
      }
      const nextEntries = mergeHomeSideEntries(homeSideCache.owner === owner ? homeSideCache.entries : noHomeEntries, updates);
      homeSideCache = { owner, entries: nextEntries };
      setStore((prev) => ({
        owner,
        entries: mergeHomeSideEntries(prev.owner === owner ? prev.entries : nextEntries, updates),
      }));
    }
    // Single-flight: an event or manual refresh during a run queues one trailing run instead of cancelling it.
    const refresh = createSingleFlight(runRefresh, () => active && generation === 0 && homeSideGeneration === effectAccount);
    homeSideRefresh = refresh;
    void refresh();
    const off = client.onEvent((event) => {
      if (!['message.complete', 'sessions.changed', 'session.title'].includes(event.type) && !event.type.endsWith('.settled')) return;
      clearTimeout(timer); timer = setTimeout(() => void refresh(), 800);
    });
    return () => {
      active = false;
      generation++;
      clearTimeout(timer);
      off();
      if (homeSideRefresh === refresh) homeSideRefresh = async () => {};
    };
  }, [client, targets, auth.state, owner, accountEpoch]));

  return useMemo(() => {
    const out = Object.create(null) as Record<string, HomeSideChats>;
    for (const { name } of targets) {
      const entry = readHomeSideEntry(entries, name);
      if (entry) out[name] = toHomeSideChats(entry, local, name);
    }
    return out;
  }, [targets, entries, local]);
}
