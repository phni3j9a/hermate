import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { ProfileRow } from '../../hermes/transport/client';
import type { CanonicalSessionListRow } from '../../hermes/vendor/gateway-contract.generated';
import { onAccountChange } from '../../storage/account-data';
import { createLocalStore, type BotsLocalState } from '../../hermes/bots/local-state';
import { canonicalIds, liveBotStatus, type BotStatus } from '../../hermes/bots/roster';
import { sideChatActive, type SideChatSessionLike } from './team-model';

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
onAccountChange(() => { attention = {}; sessionOwners.clear(); attentionOwner = undefined; });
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
/** What each Bot waits on, by conversation: `MAIN_ATTENTION_KEY` or a side chat's stored id. */
export function useAttentionNotes(): Readonly<Record<string, Readonly<Record<string, AttentionNote>>>> {
  const { origin, username } = useAuthState();
  const owner = JSON.stringify([origin, username]);
  return useSyncExternalStore(subscribe, () => attentionOwner === owner ? attention : noPrompts);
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
export type RosterStatus = BotStatus & { question?: boolean; attentionSessionId?: string; sideActive?: boolean };
type RosterSnapshot = { live: BotStatus; sessions: SideChatSessionLike[] };
/** BotStatus per Bot, plus `question`: what it waits on is a question (clarify) rather than an approval. */
export function useRosterStatus(rows: ProfileRow[], seen?: BotsLocalState['sessionSeen'], refreshDelay?: () => number): Record<string, RosterStatus> {
  const client = useHermesClient();
  const { origin, username } = useAuthState();
  const owner = JSON.stringify([origin, username]);
  const prompts = useSyncExternalStore(subscribe, () => attentionOwner === owner ? attention : noPrompts);
  const [status, setStatus] = useState<Record<string, RosterSnapshot>>({});
  useEffect(() => {
    setStatus({});
    if (attentionOwner === owner) return;
    // Prompt text from another sign-in must not surface under a same-named bot.
    if (attentionOwner !== undefined) { attention = {}; sessionOwners.clear(); }
    attentionOwner = owner;
    for (const l of listeners) l();
  }, [owner]);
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
        if (g === generation && attentionOwner === owner) rememberSessions(name, ids, sessions);
        // Only read counts and identifiers are needed to recompute the side-chat dot.
        const summaries = sessions.map(({ id, resolved_id, session_id, source, running, message_count }) =>
          ({ id, resolved_id, session_id, source, running, message_count }));
        return [name, { live: liveBotStatus(ids, sessions), sessions: summaries }] as const;
      }));
      if (g !== generation) return;
      setStatus(prev => Object.fromEntries(results.map((r,i) => r.status === 'fulfilled'
        ? r.value : [targets[i].name, prev[targets[i].name] ?? { live: {}, sessions: [] }])));
    }
    const delay = refreshDelay?.();
    if (delay) timer = setTimeout(refresh, delay);
    else void refresh();
    const off = client.onEvent(e => {
      if (!['message.complete', 'sessions.changed', 'approval.request', 'clarify.request'].includes(e.type) && !e.type.endsWith('.settled')) return;
      clearTimeout(timer); timer = setTimeout(refresh, 800);
    });
    return () => { generation++; clearTimeout(timer); off(); };
  }, [client, targets, owner, refreshDelay]));
  return useMemo(() => Object.fromEntries(rows.map((row) => {
    const { name } = row;
    const notes = prompts[name];
    const entries = notes ? Object.entries(notes) : [];
    const picked = entries.find(([, note]) => note.question)
      ?? (notes?.[MAIN_ATTENTION_KEY] ? [MAIN_ATTENTION_KEY, notes[MAIN_ATTENTION_KEY]] as const : undefined)
      ?? entries[0];
    const [key, note] = picked ?? [];
    const list = entries.map(([, value]) => value);
    return [name, {
      ...status[name]?.live, attention: !!note, attentionText: note?.text || undefined,
      question: list.some(n => n.question), attentionSessionId: key && key !== MAIN_ATTENTION_KEY ? key : undefined,
      sideActive: seen && sideChatActive(seen, name, status[name]?.sessions ?? [], canonicalIds(row)),
    }];
  })), [rows, prompts, status, seen]);
}
