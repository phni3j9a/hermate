// Data for the Vault / Managers / Providers / ApiKeys screens: loads on focus and on (re)connect, keeps the last good
// value per account + profile (a revisit starts filled), pull-to-refresh, and the provider browser sign-in flow.
// Only metadata and masked previews are cached — never a secret (the screens keep typed secrets in local state only).
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

// A mutation invalidates in-flight lists as well as mounted (including unfocused) screens.
// Notify once per batch rather than reloading every vault after each individual write.
const vaultVersions = new Map<string, number>();
const listeners = new Set<(profiles: ReadonlySet<string>) => void>();
onAccountChange(() => vaultVersions.clear());

export function invalidateVaultCache(profiles: readonly string[]) {
  if (!profiles.length) return;
  const changed = new Set(profiles);
  for (const profile of changed) vaultVersions.set(profile, (vaultVersions.get(profile) ?? 0) + 1);
  for (const key of cache.keys()) {
    if (profiles.some((profile) => key.endsWith(`\n${profile}\nvault`))) cache.delete(key);
  }
  for (const notify of listeners) notify(changed);
}

interface VaultProfileState {
  profile: string;
  data: VaultEntry[] | null;
  error: string | null;
  fresh: boolean;
}

/** One cache entry per real owner, shared with the single-vault hub and search. A failed list is not an empty vault. */
export function useAllVaults(profiles: readonly string[]) {
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const account = accountKey(snap);
  const owner = currentAccount();
  const namesKey = JSON.stringify(profiles);
  const names = useMemo(() => [...new Set(profiles)], [namesKey]);
  const key = JSON.stringify([owner.epoch, account, namesKey]);
  const cacheKey = useCallback((profile: string) => `${account}\n${profile}\nvault`, [account]);
  const cached = (): VaultProfileState[] => names.map((profile) => ({
    profile, data: (cache.get(cacheKey(profile)) as VaultEntry[] | undefined) ?? null, error: null, fresh: false,
  }));
  const [states, setStates] = useState(cached);
  const [refreshing, setRefreshing] = useState(false);
  const [shownKey, setShownKey] = useState(key);
  const seq = useRef(0);
  if (shownKey !== key) {
    seq.current++;
    setShownKey(key);
    setStates(cached());
  }

  const reload = useCallback(async () => {
    if (currentAccount() !== owner) return;
    const run = ++seq.current;
    setStates((prev) => prev.map((state) => ({ ...state, fresh: false })));
    const values = await Promise.all(names.map(async (profile): Promise<VaultProfileState> => {
      const version = vaultVersions.get(profile);
      const id = cacheKey(profile);
      let error: string | null = null;
      try {
        const data = await listVault(client, profile);
        if (run === seq.current && currentAccount() === owner && vaultVersions.get(profile) === version) {
          cache.set(id, data);
          return { profile, data, error, fresh: true };
        }
      } catch (e) {
        error = describeError(e, '保管庫を読み込めませんでした');
      }
      return { profile, data: (cache.get(id) as VaultEntry[] | undefined) ?? null, error, fresh: false };
    }));
    if (run === seq.current && currentAccount() === owner) setStates(values);
  }, [client, owner, cacheKey, names]);

  useEffect(() => {
    const invalidate = (changed: ReadonlySet<string>) => {
      if (!names.some((name) => changed.has(name))) return;
      seq.current++;
      setStates((prev) => prev.map((state) => changed.has(state.profile)
        ? { ...state, data: null, fresh: false, error: null } : state));
    };
    listeners.add(invalidate);
    return () => { seq.current++; listeners.delete(invalidate); };
  }, [names]);
  useFocusEffect(useCallback(() => {
    if (!connected) return;
    void reload();
    const refreshChanged = (changed: ReadonlySet<string>) => {
      if (names.some((name) => changed.has(name))) void reload();
    };
    listeners.add(refreshChanged);
    return () => { listeners.delete(refreshChanged); };
  }, [connected, reload, names]));

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try { await reload(); } finally { setRefreshing(false); }
  }, [reload]);
  return { connected, states, refreshing, refresh, reload };
}

export function useVault(profile?: string): Remote<VaultEntry[]> {
  const { states, ...remote } = useAllVaults([vaultProfile(profile)]);
  return { ...remote, data: states[0].data, error: states[0].error };
}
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
