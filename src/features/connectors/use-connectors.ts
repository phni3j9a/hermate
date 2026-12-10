// Data for the Connectors screens: loads on focus and on (re)connect, keeps the last good value per account + profile
// (so a revisit or the next screen starts filled), pull-to-refresh, and the browser opener the sign-in flows use.
import { useFocusEffect } from '@react-navigation/native';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useRef, useState } from 'react';
import {
  connectorAccounts, connectorCatalog, connectorProfile, describeError, listConnectors, listMcpServers, mcpStatus,
  type ConnectorClient,
} from '../../hermes/connectors/connectors-api';
import { joinApps, type AppItem } from '../../hermes/connectors/connectors-format';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { accountKey } from '../../hermes/routines/routines-api';
import type { McpServerRuntimeRow, McpServerSummary } from '../../hermes/vendor/gateway-contract.generated';

const cache = new Map<string, unknown>();

export interface Remote<T> {
  data: T | null;
  error: string | null;
  refreshing: boolean;
  connected: boolean;
  /** Pull-to-refresh: shows the spinner while it runs. */
  refresh: () => Promise<void>;
  /** A quiet reload (after a write). */
  reload: () => Promise<void>;
}

/** Runs `load` on focus and when the connection comes up; `name` + the profile key the cache. */
export function useRemote<T>(name: string, profile: string, load: (c: ConnectorClient, profile: string) => Promise<T>, fallback: string): Remote<T> {
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const key = `${accountKey(snap)}\n${profile}\n${name}`;
  const [data, setData] = useState<T | null>(() => (cache.get(key) as T | undefined) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setData((cache.get(key) as T | undefined) ?? null);
  }
  const seq = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const value = await loadRef.current(client, profile);
      if (n !== seq.current) return;
      cache.set(key, value);
      setData(value);
      setError(null);
    } catch (e) {
      if (n === seq.current) setError(describeError(e, fallback));
    }
  }, [client, profile, key, fallback]);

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

  return { data, error, refreshing, connected, refresh, reload };
}

export interface AppsData {
  /** False when the gateway has no hosted connectors (connectors.list `available: false`). */
  available: boolean;
  items: AppItem[];
}
export async function loadApps(c: ConnectorClient, profile: string): Promise<AppsData> {
  const [catalog, list, accounts] = await Promise.all([
    connectorCatalog(c, profile), listConnectors(c, profile), connectorAccounts(c, profile),
  ]);
  return { available: list.available, items: joinApps(catalog.connectors, list.connectors, accounts.accounts) };
}

export interface McpData {
  servers: McpServerSummary[];
  runtime: Record<string, McpServerRuntimeRow>;
}
export async function loadMcp(c: ConnectorClient, profile: string): Promise<McpData> {
  const [list, status] = await Promise.all([listMcpServers(c, profile), mcpStatus(c, profile)]);
  return { servers: list.servers, runtime: Object.fromEntries(status.servers.map((s) => [s.name, s])) };
}

export const useApps = (profile?: string) => useRemote('apps', connectorProfile(profile), loadApps, 'アプリを読み込めませんでした');
export const useMcpServers = (profile?: string) => useRemote('mcp', connectorProfile(profile), loadMcp, 'MCP サーバーを読み込めませんでした');

/** The sign-in flows' opener: an in-app browser tab (Custom Tabs on Android). */
export const openInBrowser = (url: string) => WebBrowser.openBrowserAsync(url);
