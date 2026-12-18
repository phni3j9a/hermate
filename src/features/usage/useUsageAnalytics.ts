// Usage analytics store + hook. Independent from the rate-limits store (a failure or missing route here never
// touches `useRateLimits`). Requests are cached per account owner + auth origin/scope + profile + period, so
// switching back is instant within the TTL and stale responses only ever update their own key.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import type { HermesClient, ProfileRow } from '../../hermes/transport/client';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { scopeOf } from '../../storage/account-scope';
import { chatProfile } from '../chat/logic/api';
import { fetchUsageAnalytics, isUsageUnsupported } from './api';
import { clampUsageDays, normalizeUsageAnalytics } from './logic';
import type { UsageAnalyticsData } from './types';

type Owner = ReturnType<typeof currentAccount>;
export type UsageStoreClient = Pick<HermesClient, 'requestJson' | 'getSnapshot'>;

export interface UsageAnalyticsSnapshot {
  data: UsageAnalyticsData | null;
  checkedAt: number | null;
  pending: boolean;
  error: string | null;
  unsupported: boolean;
}

export interface UsageAnalyticsStore {
  readonly client: UsageStoreClient;
  readonly profile: string;
  readonly days: number;
  subscribe(listener: () => void): () => void;
  getSnapshot(): UsageAnalyticsSnapshot;
  load(mode?: 'auto' | 'refresh'): Promise<void>;
  refresh(): Promise<void>;
  expired(): boolean;
}

const ttl = 5 * 60_000;

/** Non-React store for one (owner, origin/scope, profile, days) key. */
export function createUsageStore(client: UsageStoreClient, owner: Owner, profile: string, days: number): UsageAnalyticsStore {
  const empty: UsageAnalyticsSnapshot = { data: null, checkedAt: null, pending: false, error: null, unsupported: false };
  let snapshot = empty;
  let attempted = -Infinity;
  let request = 0;
  const listeners = new Set<() => void>();
  function update(patch: Partial<UsageAnalyticsSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const fn of listeners) fn();
  }
  async function load(mode: 'auto' | 'refresh' = 'auto'): Promise<void> {
    if (currentAccount() !== owner || client.getSnapshot().state !== 'connected') return;
    if (mode === 'auto' && (snapshot.pending || Date.now() - attempted < ttl)) return;
    const n = ++request;
    attempted = Date.now();
    update({ pending: true, error: null, unsupported: false });
    try {
      const raw = await fetchUsageAnalytics(client, { profile, days });
      if (n !== request || currentAccount() !== owner) return;
      update({ data: normalizeUsageAnalytics(raw), checkedAt: Date.now(), pending: false, error: null, unsupported: false });
    } catch (error) {
      if (n !== request || currentAccount() !== owner) return;
      if (isUsageUnsupported(error)) update({ pending: false, unsupported: true, error: null });
      else update({ pending: false, unsupported: false, error: '使用量を取得できませんでした' });
    }
  }
  const refresh = () => load('refresh');
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }
  const expired = () => !listeners.size && Date.now() - attempted >= ttl;
  return { subscribe, getSnapshot: () => snapshot, load, refresh, expired, client, profile, days };
}

const cache = new WeakMap<Owner, Map<string, UsageAnalyticsStore>>();

export interface UsageAnalyticsParams {
  profile?: string | null;
  days?: number;
}

export interface UseUsageAnalyticsResult {
  /** Normalized analytics with zero-filled calendar days; null until the first successful fetch. */
  data: UsageAnalyticsData | null;
  /** First load has nothing to show yet (not offline, no data, no error, not unsupported). */
  loading: boolean;
  /** Cached data is shown while a refresh/refetch is in flight. */
  refreshing: boolean;
  error: string | null;
  /** The server does not expose `/api/analytics/usage` (old server, dev-attach without HTTP, bad shape). */
  unsupported: boolean;
  offline: boolean;
  checkedAt: number | null;
  /** Forces a fetch even inside the TTL; supersedes an in-flight request. */
  refresh: () => Promise<void>;
  /** Profiles from the signed-in gateway for a profile selector. */
  profiles: ProfileRow[];
  /** The resolved profile actually fetched (`params.profile || chatProfile()`). */
  profile: string;
  /** The clamped period in days. */
  days: number;
}

export function useUsageAnalytics(params: UsageAnalyticsParams = {}): UseUsageAnalyticsResult {
  const client = useHermesClient(), auth = useAuthState();
  const profiles = useProfiles();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const profile = params.profile || chatProfile();
  const days = clampUsageDays(params.days ?? 30);
  const key = JSON.stringify([auth.origin, scopeOf(auth), profile, days]);
  let stores = cache.get(owner);
  if (!stores) cache.set(owner, stores = new Map());
  let store = stores.get(key);
  if (!store || store.client !== client) {
    for (const [k, entry] of stores) if (entry.expired()) stores.delete(k);
    stores.set(key, store = createUsageStore(client, owner, profile, days));
  }
  const { data, pending, checkedAt, error, unsupported } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const offline = auth.state !== 'connected';
  const loadOnFocus = useCallback(() => { if (!offline) void store.load(); }, [offline, store]);
  useEffect(loadOnFocus, [loadOnFocus]);
  // Tabs stay mounted: re-check the TTL when the screen regains focus (auto mode guards pending/fresh stores).
  useFocusEffect(loadOnFocus);
  const loading = !offline && !data && !error && !unsupported;
  const refreshing = !offline && !!data && pending;
  return { data, loading, refreshing, error, unsupported, offline, checkedAt, refresh: store.refresh,
    profiles, profile, days };
}
