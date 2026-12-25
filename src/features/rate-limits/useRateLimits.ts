import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { HermesClient } from '../../hermes/transport/client';
import type { ModelOptionsParams, ModelOptionsResult } from '../../hermes/vendor/gateway-contract.generated';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { scopeOf } from '../../storage/account-scope';
import { chatProfile } from '../chat/logic/api';
import { hasUsageData, isQuotaError, mergePickerUsage, normalizeProviders, onDemandSlugs } from './logic';

export type RateLimitParams = {
  profile?: string | null; provider?: string | null;
};
type PickerParams = ModelOptionsParams & { picker_usage?: true };
type Snapshot = {
  data: ModelOptionsResult | null; checkedAt: number | null; pending: boolean; error: string | null;
  canRetry: boolean;
};
const ttl = 5 * 60_000;
function createStore(client: HermesClient, owner: ReturnType<typeof currentAccount>, profile: string) {
  const empty: Snapshot = { data: null, checkedAt: null, pending: false, error: null, canRetry: false };
  let snapshot = empty;
  let attempted = -Infinity, quotaAt = -Infinity, request = 0;
  let quotaPending = false;
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();
  function update(patch: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const fn of listeners) fn();
  }
  async function load(mode: 'auto' | 'refresh' | 'retry' = 'auto') {
    if (currentAccount() !== owner || client.getSnapshot().state !== 'connected' || snapshot.pending) return;
    if (mode === 'auto' && Date.now() - attempted < ttl) return;
    if (mode === 'retry' && !snapshot.canRetry) return;
    const n = ++request, first = attempted === -Infinity;
    const force = mode === 'refresh';
    attempted = Date.now();
    update({ pending: true, error: null, canRetry: false });
    try {
      let data = await client.readRpc<ModelOptionsResult>('model.options', { profile, ...(force && { refresh: true }) });
      if (n !== request || owner !== currentAccount()) return;
      if (!Array.isArray(data?.providers)) throw Error('invalid model.options');
      let error = null;
      if (onDemandSlugs(data).length) {
        try {
          const picker = { profile, picker_usage: true } satisfies PickerParams;
          data = mergePickerUsage(data, await client.readRpc('model.options', picker));
        } catch {
          if (snapshot.data) data = mergePickerUsage(data, snapshot.data);
          error = '一部の利用状況を取得できませんでした';
        }
      }
      const providers = data.providers.filter(p => typeof p?.slug === 'string').map(({ slug, name, is_current, usage, plan_usage }) =>
        ({ slug, name, is_current, usage, plan_usage }));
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
    quotaPending = false;
    attempted = quotaAt = -Infinity;
    update(empty);
    if (listeners.size) void refresh();
  }
  function subscribe(fn: () => void) {
    listeners.add(fn);
    if (!unsubscribe) unsubscribe = client.onEvent(e => {
      if (currentAccount() !== owner || e.replayed || (e.profile && e.profile !== profile)) return;
      const type: string = e.type;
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

export function useRateLimits(params: RateLimitParams = {}, enabled = true) {
  const client = useHermesClient(), auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const profile = params.profile || chatProfile();
  const key = JSON.stringify([auth.origin, scopeOf(auth), profile]);
  let stores = cache.get(owner);
  if (!stores) cache.set(owner, stores = new Map());
  let store = stores.get(key);
  if (!store || store.client !== client) {
    for (const [k, entry] of stores) if (entry.expired()) stores.delete(k);
    stores.set(key, store = createStore(client, owner, profile));
  }
  const { data, pending, checkedAt, error, canRetry } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const offline = auth.state !== 'connected';
  useEffect(() => { if (enabled && !offline) void store.load(); }, [enabled, offline, store]);
  useEffect(() => {
    if (!enabled || offline || !canRetry || hasUsageData(data, params.provider)) return;
    const timer = setTimeout(() => void store.load('retry'), 3000);
    return () => clearTimeout(timer);
  }, [enabled, offline, canRetry, data, params.provider, store]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!data) return;
    const timer = setInterval(() => tick(v => v + 1), 60_000);
    return () => clearInterval(timer);
  }, [data]);
  const now = Date.now();
  const providers = normalizeProviders(data, now, params.provider);
  const current = providers.find(p => p.isCurrent) ?? null;
  const routeParams = { profile, provider: current?.slug ?? params.provider ?? undefined };
  return { providers, current, routeParams, checkedAt, error, offline, now,
    refreshOnQuota: store.refreshOnQuota,
    loading: !offline && (!data ? pending || !error : !providers.length && (canRetry || pending)), refreshing: !!data && pending, refresh: store.refresh };
}
