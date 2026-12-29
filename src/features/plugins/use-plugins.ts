// Data for the Plugins screen: loads one Agent's plugins on focus (and when the scope changes), keeps the last
// good list per account + profile, ignores stale async answers, and patches the list only for the scope a
// write was sent to. nanoHermes is blocked at the entrance via /api/status; an old server's -32601/4017 still
// arrives as an unsupported failure from the RPC.
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { listPlugins, pluginFailureOf, pluginProfile, type PluginFailure } from '../../hermes/plugins/plugins-api';
import { isNanoHermesStatus, type ServerSystemStatus } from '../../hermes/system/system-api';
import { isNanoHermes } from '../../hermes/transport/client';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import type { PluginsManageResult } from '../../hermes/vendor/gateway-contract.generated';
import { normalizePluginRows, type PluginRowView } from './plugins-logic';

const cache = new Map<string, PluginsManageResult>();
onAccountChange(() => cache.clear());

export interface PluginsRemote {
  /** Identity of the list currently shown (account + profile); writes capture it before sending. */
  scope: string;
  rows: PluginRowView[] | null;
  failure: PluginFailure | null;
  nano: boolean;
  loading: boolean;
  refreshing: boolean;
  connected: boolean;
  reload: () => Promise<PluginsManageResult | null>;
  refresh: () => Promise<void>;
  /** Applies a write result only if the same scope is still shown and the account has not changed. */
  patch: (scope: string, update: (raw: PluginsManageResult) => PluginsManageResult) => void;
}

export function usePlugins(profile: string): PluginsRemote {
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const knownNano = isNanoHermes(snap);
  const scope = `${currentAccount().epoch}\n${snap.connectionId}\n${profile}`;
  const [raw, setRaw] = useState<PluginsManageResult | null>(() => cache.get(scope) ?? null);
  const [failure, setFailure] = useState<PluginFailure | null>(null);
  const [nano, setNano] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [shownScope, setShownScope] = useState(scope);
  const seq = useRef(0);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const ownerEpoch = useRef(currentAccount().epoch);
  ownerEpoch.current = currentAccount().epoch;

  if (shownScope !== scope) {
    seq.current++;
    setShownScope(scope);
    setRaw(cache.get(scope) ?? null);
    setNano(false);
    setFailure(null);
    setLoading(false);
    setRefreshing(false);
  }

  const rows = useMemo(() => (raw ? normalizePluginRows(raw) : null), [raw]);

  const reload = useCallback(async (): Promise<PluginsManageResult | null> => {
    if (knownNano || scope !== currentScope.current) return null;
    const n = ++seq.current;
    const owner = currentAccount().epoch;
    const alive = () => n === seq.current && owner === currentAccount().epoch;
    setLoading(true);
    try {
      const target = pluginProfile(profile);
      // A gateway-only connection may not serve /api/status. Never treat a rejected login as missing support.
      const status = await client.requestJson<ServerSystemStatus>('/api/status').catch((error) => {
        if (error?.status === 401 || error?.status === 403) throw error;
        return null;
      });
      if (!alive()) return null;
      if (isNanoHermesStatus(status)) {
        setNano(true);
        setFailure(null);
        setRaw(null);
        return null;
      }
      setNano(false);
      const result = await listPlugins(client, target);
      if (!alive()) return null;
      if (!Array.isArray(result?.plugins)) {
        setRaw(null);
        setFailure({ kind: 'unsupported', message: 'プラグイン一覧を取得できないサーバーです。', detail: null, code: null, reason: null });
        return null;
      }
      cache.set(scope, result);
      setRaw(result);
      setFailure(null);
      return result;
    } catch (error) {
      if (alive()) setFailure(pluginFailureOf(error, 'プラグインの一覧を読み込めませんでした。'));
      return null;
    } finally {
      if (alive()) setLoading(false);
    }
  }, [client, profile, scope, knownNano]);

  useFocusEffect(
    useCallback(() => {
      if (connected) void reload();
    }, [connected, reload]),
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  const patch = useCallback((scopeKey: string, update: (current: PluginsManageResult) => PluginsManageResult) => {
    if (scopeKey !== currentScope.current || ownerEpoch.current !== currentAccount().epoch) return;
    // A list read that started before the write must not put the old rows back.
    seq.current++;
    setLoading(false);
    setRaw((previous) => {
      const base = previous ?? cache.get(scopeKey);
      if (!base) return previous;
      const next = update(base);
      cache.set(scopeKey, next);
      return next;
    });
  }, []);

  return { scope, rows, failure, nano: knownNano || nano, loading, refreshing, connected, reload, refresh, patch };
}
