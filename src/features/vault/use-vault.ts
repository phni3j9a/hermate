// Data for the Vault / Managers / Providers / ApiKeys screens: loads on focus and on (re)connect, keeps the last good
// value per account + profile (a revisit starts filled), pull-to-refresh, and the provider browser sign-in flow.
// Only metadata and masked previews are cached — never a secret (the screens keep typed secrets in local state only).
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { accountKey } from '../../hermes/routines/routines-api';
import type { HermesClient } from '../../hermes/transport/client';
import {
  loadEnvKeys, loadProviders, runProviderOauth, settingsProfile, submitProviderOauthCode, type EnvKey, type OauthStart,
  type ProvidersData,
} from '../../hermes/vault/providers-api';
import { describeError } from '../../hermes/vault/secrets';
import { listVault, vaultProfile, vaultSources, type VaultEntry, type VaultSourceRow } from '../../hermes/vault/vault-api';
import { openInBrowser } from '../connectors/use-connectors';

const cache = new Map<string, unknown>();
onAccountChange(() => cache.clear());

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

/** Runs `load` on focus and when the connection comes up; `name` + `profile` key the cache. */
export function useRemote<T>(name: string, profile: string, load: (c: HermesClient, profile: string) => Promise<T>, fallback: string): Remote<T> {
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
    seq.current++; // An offline owner switch may not start a new request to invalidate the previous owner.
    setShownKey(key);
    setData((cache.get(key) as T | undefined) ?? null);
    setError(null);
  }
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const n = ++seq.current, owner = currentAccount();
    try {
      const value = await loadRef.current(client, profile);
      if (n !== seq.current || owner !== currentAccount()) return;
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

/**
 * How many items each vault holds (D-Vault's scope menu): the cached lists at once, then fresh ones while `active`
 * (each kept in the cache, so a vault opened next starts filled). A vault never loaded has no count.
 */
export function useVaultCounts(profiles: readonly string[], active: boolean): Record<string, number | undefined> {
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const account = accountKey(snap);
  const [, bump] = useState(0);
  const joined = profiles.join('\n');
  useEffect(() => {
    if (!active || !connected) return;
    let live = true;
    const owner = currentAccount();
    for (const p of joined.split('\n')) {
      listVault(client, p).then((items) => {
        if (owner !== currentAccount()) return;
        cache.set(`${account}\n${p}\nvault`, items); // useVault's key
        if (live) bump((n) => n + 1);
      }, () => {}); // a vault that cannot be read keeps its last count, or none
    }
    return () => { live = false; };
  }, [active, connected, client, account, joined]);
  return Object.fromEntries(profiles.map((p) => [p, (cache.get(`${account}\n${p}\nvault`) as VaultEntry[] | undefined)?.length]));
}

export const useVault = (profile?: string) =>
  useRemote<VaultEntry[]>('vault', vaultProfile(profile), listVault, '保管庫を読み込めませんでした');
export const useVaultSources = (profile?: string) =>
  useRemote<VaultSourceRow[]>('vault-sources', vaultProfile(profile), vaultSources, 'パスワード管理の状態を読み込めませんでした');
export const useProviders = () =>
  useRemote<ProvidersData>('providers', settingsProfile(), loadProviders, 'AI プロバイダーを読み込めませんでした');
export const useEnvKeys = () =>
  useRemote<EnvKey[]>('env', settingsProfile(), loadEnvKeys, 'API キーを読み込めませんでした');

// ---------------------------------------------------------------- provider browser sign-in (one at a time per screen)
export type OauthStep = 'idle' | 'starting' | 'waiting' | 'done' | 'failed';
export interface OauthState {
  id: string | null;
  step: OauthStep;
  /** The started flow: the user code to type (device code), or a PKCE session that takes a pasted code. */
  start: OauthStart | null;
  isWaiting: () => boolean;
  account: string | null;
  error: string | null;
}
const IDLE: OauthState = { id: null, step: 'idle', start: null, isWaiting: () => false, account: null, error: null };

/**
 * runProviderOauth with the in-app browser and an AbortController per run (cancel(), a new start() and unmount abort
 * it: the server session is cancelled), `onSettled` after every run. submitCode relays a pasted PKCE code.
 */
export function useProviderOauth(onSettled?: () => void) {
  const client = useHermesClient();
  const [state, setState] = useState<OauthState>(IDLE);
  const run = useRef<AbortController | null>(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => () => run.current?.abort(), []);

  const start = useCallback((id: string) => {
    run.current?.abort();
    const ac = new AbortController();
    run.current = ac;
    setState({ ...IDLE, id, step: 'starting' });
    runProviderOauth(client, id, {
      signal: ac.signal, openUrl: openInBrowser,
      onStarted: (s, isWaiting) => { if (!ac.signal.aborted) setState((st) => ({ ...st, step: 'waiting', start: s, isWaiting })); },
    }).then(
      ({ account }) => { if (!ac.signal.aborted) setState({ ...IDLE, id, step: 'done', account }); },
      (e) => { if (!ac.signal.aborted) setState({ ...IDLE, id, step: 'failed', error: describeError(e, 'サインインできませんでした') }); },
    ).finally(() => {
      if (run.current === ac) run.current = null;
      settled.current?.();
    });
  }, [client]);

  const cancel = useCallback(() => {
    run.current?.abort();
    run.current = null;
    setState(IDLE);
  }, []);

  const submitCode = useCallback(async (code: string) => {
    const s = state.start;
    if (!state.id || !s) return;
    await submitProviderOauthCode(client, state.id, s.sessionId, code);
  }, [client, state.id, state.start]);

  return { state, start, cancel, submitCode };
}
