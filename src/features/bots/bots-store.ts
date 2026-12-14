import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { ProfileRow } from '../../hermes/transport/client';
import type { CanonicalSessionListRow } from '../../hermes/vendor/gateway-contract.generated';
import { onAccountChange } from '../../storage/account-data';
import { createLocalStore } from '../../hermes/bots/local-state';
import { canonicalIds, type BotStatus } from '../../hermes/bots/roster';

const local = createLocalStore(AsyncStorage);
export const loadBotsLocal = local.load, updateBotsLocal = local.update;
export function useBotsLocal() {
  useEffect(() => { void local.load().catch(() => {}); }, []);
  return useSyncExternalStore(local.subscribe, local.get);
}
let attention: Record<string, string> = {};
let asking: Record<string, boolean> = {}; // the prompt is a question (clarify), not an approval; changes with `attention`
let attentionOwner: string | undefined;
onAccountChange(() => { attention = {}; asking = {}; attentionOwner = undefined; });
const noPrompts: Record<string, string> = {};
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export function reportAttention(profile: string, on: boolean, text = '', question = false) {
  if ((on ? text : undefined) === attention[profile] && (on && question) === !!asking[profile]) return;
  attention = { ...attention, [profile]: text };
  asking = { ...asking, [profile]: on && question };
  if (!on) delete attention[profile];
  for (const l of listeners) l();
}
/** BotStatus per Bot, plus `question`: what it waits on is a question (clarify) rather than an approval. */
export function useRosterStatus(rows: ProfileRow[]): Record<string, BotStatus & { question?: boolean }> {
  const client = useHermesClient();
  const { origin, username } = useAuthState();
  const owner = JSON.stringify([origin, username]);
  const prompts = useSyncExternalStore(subscribe, () => attentionOwner === owner ? attention : noPrompts);
  useEffect(() => {
    if (attentionOwner === owner) return;
    // Prompt text from another sign-in must not surface under a same-named bot.
    if (attentionOwner !== undefined) { attention = {}; asking = {}; }
    attentionOwner = owner;
    for (const l of listeners) l();
  }, [owner]);
  const [status, setStatus] = useState<Record<string, BotStatus>>({});
  const targets = useMemo(() => rows.map(r => ({ name: r.name, ids: canonicalIds(r) })).filter(t => t.ids.length), [rows]);
  useEffect(() => client.onEvent(e => {
    if (!['approval.request','clarify.request','approval.settled','clarify.settled'].includes(e.type)) return;
    const name = targets.find(t => e.session_id && t.ids.includes(e.session_id))?.name ?? e.profile;
    if (!name) return;
    const p = e.payload;
    const text = p && ('question' in p ? p.question : 'description' in p ? p.description : undefined);
    reportAttention(name, e.type.endsWith('.request'), typeof text === 'string' ? text : undefined, e.type === 'clarify.request');
  }), [client, targets]);
  useFocusEffect(useCallback(() => {
    let generation = 0, timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      const g = ++generation;
      const results = await Promise.allSettled(targets.map(async ({ name, ids }) => {
        const { sessions } = await client.readRpc<{ sessions: CanonicalSessionListRow[] }>('session.list', { profile: name, scope: 'live', include_hidden: true, limit: 50 });
        const s = sessions.find(r => [r.id, r.resolved_id, r.session_id].some(id => id && ids.includes(id)));
        return [name, { running: !!s?.running, lastReply: s?.last_reply || s?.preview || undefined, lastActive: s?.last_active_at ?? undefined }] as const;
      }));
      if (g !== generation) return;
      setStatus(prev => Object.fromEntries(results.map((r,i) => r.status === 'fulfilled' ? r.value : [targets[i].name, prev[targets[i].name] ?? {}])));
    }
    void refresh();
    const off = client.onEvent(e => {
      if (!['message.complete', 'sessions.changed', 'approval.request', 'clarify.request'].includes(e.type) && !e.type.endsWith('.settled')) return;
      clearTimeout(timer); timer = setTimeout(refresh, 800);
    });
    return () => { generation++; clearTimeout(timer); off(); };
  }, [client, targets]));
  return useMemo(() => Object.fromEntries(rows.map(({ name }) => {
    const text = prompts[name];
    return [name, { ...status[name], attention: typeof text === 'string', attentionText: text || undefined, question: typeof text === 'string' && !!asking[name] }];
  })), [rows, prompts, status]);
}
