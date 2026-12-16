import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { HermesClient } from '../../hermes/transport/client';
import type { ModelOptionsParams, ModelOptionsResult } from '../../hermes/vendor/gateway-contract.generated';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { scopeOf } from '../../storage/account-scope';
import { chatProfile } from '../chat/logic/api';
import { isQuotaError, mergePickerUsage, normalizeProviders, normalizeSession, onDemandSlugs } from './logic';

export type RateLimitParams = {
  profile?: string | null; sessionId?: string | null; provider?: string | null; model?: string | null;
};
type PickerParams = ModelOptionsParams & { picker_usage?: true };
type Snapshot = {
  data: ModelOptionsResult | null; checkedAt: number | null; pending: boolean; error: string | null;
  stats: { payload: unknown; at: number } | null;
};
const ttl = 5 * 60_000;
function createStore(client: HermesClient, owner: ReturnType<typeof currentAccount>, profile: string, sessionId: string | null) {
  let snapshot: Snapshot = { data: null, checkedAt: null, pending: false, error: null, stats: null };
  let attempted = -Infinity, request = 0, unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();
  function update(patch: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const fn of listeners) fn();
  }
  function ingest(payload: unknown) {
    if (!payload || typeof payload !== 'object' || !('rate_limit' in payload || 'plan_gauge' in payload)) return;
    update({ stats: { payload, at: Date.now() } });
  }
  async function load(force = false) {
    if (currentAccount() !== owner || client.getSnapshot().state !== 'connected') return;
    if (!force && (snapshot.pending || Date.now() - attempted < ttl)) return;
    const n = ++request, previous = snapshot.stats;
    attempted = Date.now();
    update({ pending: true, error: null });
    const params = { profile, ...(sessionId && { session_id: sessionId }) };
    // session.stats is optional; never create or resume a session, or replace a newer live tick.
    if (sessionId) void client.readRpc('session.stats', params).then(value => {
      if (request === n && previous === snapshot.stats) ingest(value);
    }).catch(() => {});
    try {
      let data = await client.readRpc<ModelOptionsResult>('model.options', { ...params, ...(force && { refresh: true }) });
      if (n !== request || owner !== currentAccount()) return;
      if (!Array.isArray(data?.providers)) throw Error('invalid model.options');
      let error = null;
      if (onDemandSlugs(data).length) {
        try {
          const picker = { ...params, picker_usage: true } satisfies PickerParams;
          data = mergePickerUsage(data, await client.readRpc('model.options', picker));
        } catch {
          if (snapshot.data) data = mergePickerUsage(data, snapshot.data);
          error = '一部の利用状況を取得できませんでした';
        }
      }
      // Do not retain a full model/pricing catalog for every visited session.
      const providers = data.providers.filter(p => typeof p?.slug === 'string').map(({ slug, name, is_current, limit, usage, plan_usage }) =>
        ({ slug, name, is_current, limit, usage, plan_usage }));
      if (n === request) update({ data: { ...data, providers }, checkedAt: Date.now(), pending: false, error });
    } catch {
      if (n === request) update({ pending: false, error: '利用状況を取得できませんでした' });
    }
  }
  const refresh = () => load(true);
  function subscribe(fn: () => void) {
    listeners.add(fn);
    if (sessionId && !unsubscribe) unsubscribe = client.onEvent(e => {
      if (currentAccount() !== owner || e.replayed || e.session_id !== sessionId || (e.profile && e.profile !== profile)) return;
      const type: string = e.type;
      if (type === 'session.usage' || type === 'session.stats') ingest(e.payload);
      const failed = type === 'error' || (type === 'message.complete' && (e.payload as { status?: string })?.status === 'error');
      if (failed && isQuotaError(e.payload)) void refresh();
    });
    return () => {
      listeners.delete(fn);
      if (!listeners.size) { unsubscribe?.(); unsubscribe = undefined; }
    };
  }
  const expired = () => !listeners.size && Date.now() - attempted >= ttl;
  return { subscribe, getSnapshot: () => snapshot, load, refresh, expired };
}

// The account object changes even on demo exit/re-entry. Old requests only ever update their own store.
const cache = new WeakMap<ReturnType<typeof currentAccount>, Map<string, ReturnType<typeof createStore>>>();
export function useRateLimits(params: RateLimitParams = {}) {
  const client = useHermesClient(), auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const profile = params.profile || chatProfile(), sessionId = params.sessionId || null;
  const key = JSON.stringify([auth.origin, scopeOf(auth), profile, sessionId]);
  let stores = cache.get(owner);
  if (!stores) cache.set(owner, stores = new Map());
  let store = stores.get(key);
  if (!store) {
    for (const [k, entry] of stores) if (entry.expired()) stores.delete(k);
    stores.set(key, store = createStore(client, owner, profile, sessionId));
  }
  const { data, pending, checkedAt, error, stats } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const offline = auth.state !== 'connected';
  useEffect(() => { if (!offline) void store.load(); }, [offline, store]);
  const [, tick] = useState(0);
  const now = Date.now();
  const providers = normalizeProviders(data, now, params.provider, params.model);
  const session = stats && normalizeSession(stats.payload, now, stats.at);
  const nextReset = Math.min(...(session?.buckets.map(b => b.expired ? Infinity : b.resetsAtMs ?? Infinity) ?? []));
  useEffect(() => {
    if (!data && !stats) return;
    const timer = setTimeout(() => tick(v => v + 1), Math.min(60_000, Math.max(1, nextReset - Date.now())));
    return () => clearTimeout(timer);
  }, [data, stats, nextReset, now]);
  const current = providers.find(p => p.isCurrent) ?? null;
  // Bot Chat has no model picker state of its own. Carry the session's resolved pair into details.
  const routeParams = { profile, sessionId: sessionId ?? undefined, provider: current?.slug ?? params.provider ?? undefined,
    model: params.model ?? (typeof data?.model === 'string' ? data.model : undefined) };
  return { providers, current, routeParams, session, checkedAt, error, offline, now,
    loading: !data && !offline && (pending || !error), refreshing: !!data && pending, refresh: store.refresh };
}
