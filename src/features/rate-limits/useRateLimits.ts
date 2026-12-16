import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { HermesClient } from '../../hermes/transport/client';
import type { ModelOptionsParams, ModelOptionsResult } from '../../hermes/vendor/gateway-contract.generated';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { scopeOf } from '../../storage/account-scope';
import { chatProfile } from '../chat/logic/api';
import { hasUsageData, isQuotaError, mergePickerUsage, normalizeProviders, normalizeSession, onDemandSlugs } from './logic';

export type RateLimitParams = {
  profile?: string | null; sessionId?: string | null; provider?: string | null; model?: string | null;
};
type PickerParams = ModelOptionsParams & { picker_usage?: true };
type Snapshot = {
  data: ModelOptionsResult | null; checkedAt: number | null; pending: boolean; error: string | null;
  canRetry: boolean; sessionLoading: boolean; sessionError: boolean; stats: { payload: unknown; at: number } | null;
};
const ttl = 5 * 60_000;
function createStore(client: HermesClient, owner: ReturnType<typeof currentAccount>, profile: string, sessionId: string | null) {
  const empty: Snapshot = { data: null, checkedAt: null, pending: false, error: null, stats: null,
    canRetry: false, sessionLoading: !!sessionId, sessionError: false };
  let snapshot = empty;
  let attempted = -Infinity, quotaAt = -Infinity, request = 0, statsRequest = 0;
  let quotaPending = false;
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();
  function update(patch: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const fn of listeners) fn();
  }
  function ingest(payload: unknown) {
    ++statsRequest; // A live tick supersedes an older session.stats RPC.
    update({ stats: { payload, at: Date.now() }, sessionLoading: false, sessionError: false });
  }
  async function load(mode: 'auto' | 'refresh' | 'retry' = 'auto') {
    if (currentAccount() !== owner || client.getSnapshot().state !== 'connected' || snapshot.pending) return;
    if (mode === 'auto' && Date.now() - attempted < ttl) return;
    if (mode === 'retry' && !snapshot.canRetry) return;
    const n = ++request, first = attempted === -Infinity;
    const force = mode === 'refresh';
    attempted = Date.now();
    update({ pending: true, error: null, canRetry: false });
    const params = { profile, ...(sessionId && { session_id: sessionId }) };
    // session.stats is optional; never create or resume a session, or replace a newer live tick.
    if (sessionId && mode !== 'retry') {
      const id = ++statsRequest;
      update({ sessionLoading: true, sessionError: false });
      void client.readRpc('session.stats', params).then(value => {
        if (id === statsRequest) ingest(value);
      }).catch(() => {
        if (id === statsRequest) update({ sessionLoading: false, sessionError: true });
      });
    }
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
      // Publish partial results while the gateway warms its usage cache.
      if (n === request) update({ data: { ...data, providers }, checkedAt: Date.now(), pending: false, error, canRetry: first });
    } catch {
      if (n === request) update({ pending: false, error: '利用状況を取得できませんでした' });
    } finally {
      if (n === request && quotaPending) {
        quotaPending = false;
        if (listeners.size) void refresh();
      }
    }
  }
  const refresh = () => load('refresh');
  function refreshOnQuota() {
    if (Date.now() - quotaAt < 10_000) return;
    quotaAt = Date.now();
    if (snapshot.pending) quotaPending = true;
    else void refresh();
  }
  function invalidate() {
    ++request;
    ++statsRequest;
    quotaPending = false;
    attempted = quotaAt = -Infinity;
    update(empty);
    if (listeners.size) void refresh();
  }
  function subscribe(fn: () => void) {
    listeners.add(fn);
    if (sessionId && !unsubscribe) unsubscribe = client.onEvent(e => {
      if (currentAccount() !== owner || e.replayed || e.session_id !== sessionId || (e.profile && e.profile !== profile)) return;
      const type: string = e.type;
      const payload = e.payload;
      if ((type === 'session.usage' || type === 'session.stats') && payload && typeof payload === 'object'
        && ('rate_limit' in payload || 'plan_gauge' in payload)) ingest(payload);
      const failed = type === 'error' || (type === 'message.complete' && (e.payload as { status?: string })?.status === 'error');
      if (failed && isQuotaError(e.payload)) refreshOnQuota();
    });
    return () => {
      listeners.delete(fn);
      if (!listeners.size) { unsubscribe?.(); unsubscribe = undefined; quotaPending = false; }
    };
  }
  const expired = () => !listeners.size && Date.now() - attempted >= ttl;
  return { subscribe, getSnapshot: () => snapshot, load, refresh, refreshOnQuota, expired, invalidate, client, profile };
}

// The account object changes even on demo exit/re-entry. Old requests only ever update their own store.
const cache = new WeakMap<ReturnType<typeof currentAccount>, Map<string, ReturnType<typeof createStore>>>();
export function invalidateRateLimits(client: HermesClient, profile?: string) {
  // Bots may inherit default OAuth. The inventory doesn't identify those profiles.
  for (const store of cache.get(currentAccount())?.values() ?? []) {
    if (store.client === client && (!profile || profile === 'default' || store.profile === profile)) store.invalidate();
  }
}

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
  const { data, pending, checkedAt, error, stats, canRetry, sessionLoading, sessionError } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const offline = auth.state !== 'connected';
  useEffect(() => { if (!offline) void store.load(); }, [offline, store]);
  useEffect(() => {
    if (offline || !canRetry || hasUsageData(data, params.provider)) return;
    const timer = setTimeout(() => void store.load('retry'), 3000);
    return () => clearTimeout(timer);
  }, [offline, canRetry, data, params.provider, store]);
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
  return { providers, current, routeParams, session, sessionLoading, sessionError, checkedAt, error, offline, now,
    refreshOnQuota: store.refreshOnQuota,
    loading: !offline && (!data ? pending || !error : !providers.length && (canRetry || pending)), refreshing: !!data && pending, refresh: store.refresh };
}
