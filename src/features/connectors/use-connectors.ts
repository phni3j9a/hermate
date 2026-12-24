// Data for the Connectors screens: loads on focus and on (re)connect, keeps the last good value per account + profile
// (so a revisit or the next screen starts filled), pull-to-refresh, and the browser opener the sign-in flows use.
import { useFocusEffect } from '@react-navigation/native';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  connectorAccounts, connectorCatalog, connectorProfile, describeError, FlowCancelled, listConnectors, listMcpServers,
  mcpStatus, runConnectFlow, type ConnectAddress, type ConnectOutcome, type ConnectorClient,
} from '../../hermes/connectors/connectors-api';
import { joinApps, type AppItem } from '../../hermes/connectors/connectors-format';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { accountKey } from '../../hermes/routines/routines-api';
import type { McpServerRuntimeRow, McpServerSummary } from '../../hermes/vendor/gateway-contract.generated';

import { currentAccount, onAccountChange } from '../../storage/account-data';

const cache = new Map<string, unknown>();
onAccountChange(() => cache.clear());

export interface Remote<T> {
  data: T | null;
  error: string | null;
  refreshing: boolean;
  connected: boolean;
  /** Pull-to-refresh: shows the spinner while it runs. */
  refresh: () => Promise<void>;
  /** A quiet reload (after a write); resolves with the fresh value, or null when reload failed/was superseded. */
  reload: () => Promise<T | null>;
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
  const seq = useRef(0);
  if (shownKey !== key) {
    seq.current++; // drop an old load even if offline or unfocused, when no new reload will supersede it
    setShownKey(key);
    setData((cache.get(key) as T | undefined) ?? null);
    setError(null);
  }
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async (): Promise<T | null> => {
    const n = ++seq.current;
    try {
      const owner = currentAccount();
      const value = await loadRef.current(client, profile);
      if (n !== seq.current || owner !== currentAccount()) return null;
      cache.set(key, value);
      setData(value);
      setError(null);
      return value;
    } catch (e) {
      if (n === seq.current) setError(describeError(e, fallback));
      return null;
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
  const [list, catalog, accounts] = await Promise.allSettled([
    listConnectors(c, profile), connectorCatalog(c, profile), connectorAccounts(c, profile),
  ]);
  if (list.status === 'rejected') throw list.reason;
  // with hosted connectors off, list says so while catalog / accounts refuse (CONNECTORS_UNAVAILABLE)
  if (!list.value.available) return { available: false, items: [] };
  if (catalog.status === 'rejected') throw catalog.reason;
  if (accounts.status === 'rejected') throw accounts.reason;
  return { available: true, items: joinApps(catalog.value.connectors, list.value.connectors, accounts.value.accounts) };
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
export const openInBrowser = (url: string) => currentAccount().demo
  ? Promise.reject(Error('デモモードでは利用できません')) : WebBrowser.openBrowserAsync(url);

// ---------------------------------------------------------------- connect an app (one flow at a time per screen)
export type ConnectStep = 'idle' | 'waiting' | 'done' | 'failed';
export interface ConnectState {
  slug: string | null;
  step: ConnectStep;
  reconnect: boolean;
  /** Why it failed (Japanese), when step is `failed`. */
  error: string | null;
  outcome: ConnectOutcome | null;
}
const IDLE: ConnectState = { slug: null, step: 'idle', reconnect: false, error: null, outcome: null };

/** What a settled operation that did not link the account says. */
function outcomeText(o: ConnectOutcome): string {
  if (o.status.settled_by === 'deadline' || o.target?.state === 'expired') return '時間内に許可されませんでした。もう一度お試しください';
  if (o.target?.state === 'failed') return '接続できませんでした。もう一度お試しください';
  return '接続は完了しませんでした';
}

/**
 * runConnectFlow with the browser opener, an AbortController per run (cancel(), a new start() and unmount abort it:
 * the flow then gives the operation up) and `onSettled` after every run (reload what the screen shows).
 */
export function useConnectFlow(profile: string | undefined, onSettled?: () => void) {
  const client = useHermesClient();
  const [state, setState] = useState<ConnectState>(IDLE);
  const run = useRef<AbortController | null>(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => () => run.current?.abort(), []);

  const start = useCallback((slug: string, o: { reconnect?: boolean; address?: ConnectAddress } = {}) => {
    run.current?.abort();
    const ac = new AbortController();
    run.current = ac;
    setState({ slug, step: 'waiting', reconnect: !!o.reconnect, error: null, outcome: null });
    runConnectFlow(client, slug, {
      profile: connectorProfile(profile), openUrl: openInBrowser, appState: AppState?.isAvailable ? AppState : undefined,
      signal: ac.signal, reconnect: o.reconnect, address: o.address,
    })
      .then(
        (outcome) => {
          if (run.current !== ac) return;
          run.current = null;
          setState((s) => ({ ...s, step: outcome.ok ? 'done' : 'failed', outcome, error: outcome.ok ? null : outcomeText(outcome) }));
        },
        (e: unknown) => {
          if (run.current !== ac) return; // cancelled, or replaced by a newer run
          run.current = null;
          const cancelled = e instanceof FlowCancelled;
          setState((s) => ({ ...s, step: cancelled ? 'idle' : 'failed', error: cancelled ? null : describeError(e, '接続できませんでした') }));
        },
      )
      .finally(() => settled.current?.());
  }, [client, profile]);

  /** Stops waiting (the operation is given up) and goes back to idle. */
  const cancel = useCallback(() => {
    const ac = run.current;
    run.current = null;
    ac?.abort();
    setState(IDLE);
  }, []);
  const reset = useCallback(() => setState(IDLE), []);

  return { ...state, start, cancel, reset };
}
