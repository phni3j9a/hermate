// React hook for the Plugins screen (#184). Loads `plugins.manage list` for one profile and toggles
// plugins optimistically; per-key locks, rollback on failure, sticky `restartPending`, and stale
// profile/connection responses ignored are implemented in the pure reducer (logic.ts).
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { fetchPlugins, isPluginsUnavailable, setPluginEnabled, type PluginsClient } from './api';
import {
  PLUGINS_OFFLINE_MESSAGE, PLUGINS_UNAVAILABLE_MESSAGE, createRequestGate, initialPluginsState,
  pluginPendingKeys, pluginsConnectionKey, pluginsErrorMessage, pluginsReducer, type PluginsState,
} from './logic';
import type { PluginItem, PluginsStatus, PluginToggleError } from './types';

export interface UsePluginsResult {
  /** 'loading' until the first list settles; 'unavailable' for unsupported/malformed servers;
   *  'error' for a failed first load; 'ready' once a list loaded (later refresh errors keep items). */
  status: PluginsStatus;
  /** Name-sorted normalized plugin rows. */
  items: PluginItem[];
  /** Latest user-facing Japanese error (also set for unavailable/offline); null when clean. */
  error: string | null;
  /** True while a list request is in flight (initial load or refresh). */
  refreshing: boolean;
  /** True after a successful toggle reported `restart_required`; sticky until a list refresh or profile/account switch. */
  restartPending: boolean;
  /** Keys with a toggle currently in flight; a second toggle for the same key is ignored. */
  pendingKeys: ReadonlySet<string>;
  /** Last failed toggle (cleared when the next toggle starts, on success of that key, or via clearToggleError). */
  toggleError: PluginToggleError | null;
  /** Re-fetch the plugin list (supersedes any in-flight load; errors land in state, never throw). */
  refresh: () => Promise<void>;
  /** Optimistic toggle: resolves true when the server accepted (or the change was unchanged),
   *  false when ignored or failed (the row is rolled back and `toggleError` is set). */
  toggle: (key: string, enable: boolean) => Promise<boolean>;
  /** Dismiss the current toggle error banner. */
  clearToggleError: () => void;
}

export function usePlugins(profile: string): UsePluginsResult {
  const client = useHermesClient();
  const auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const connected = auth.state === 'connected';
  const key = pluginsConnectionKey(auth, owner, profile);
  const loadGate = useRef(createRequestGate()).current;
  const mounted = useRef(true);
  const keyRef = useRef(key);
  keyRef.current = key;
  // Bumps on profile/account change and unmount; in-flight toggle responses from old epochs are dropped.
  const epochRef = useRef(0);
  const pendingRef = useRef<Set<string>>(new Set());
  // Bumps when a toggle starts or settles: a list fetch spanning any toggle is stale for toggled rows.
  const toggleSeqRef = useRef(0);
  const inFlight = useRef<number | null>(null);
  const [raw, setRaw] = useState<PluginsState>(() => initialPluginsState(key));
  const state = raw.connectionKey === key ? raw : initialPluginsState(key);
  const itemsRef = useRef(state.items);
  itemsRef.current = state.items;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      epochRef.current += 1;
      loadGate.invalidate();
      pendingRef.current.clear();
    };
  }, [loadGate]);

  // Account/profile/connection identity changed: discard everything owned by the previous key.
  useEffect(() => {
    setRaw((prev) => (prev.connectionKey === key ? prev : initialPluginsState(key)));
    epochRef.current += 1;
    loadGate.invalidate();
    inFlight.current = null;
    pendingRef.current.clear();
  }, [key, loadGate]);

  const load = useCallback(async (force: boolean): Promise<void> => {
    if (!mounted.current || !connected || !profile) return;
    if (!force && inFlight.current !== null && loadGate.isCurrent(inFlight.current)) return;
    const myKey = keyRef.current;
    const myOwner = owner;
    const myClient: PluginsClient = client;
    const myProfile = profile;
    const toggleSeq = toggleSeqRef.current;
    const token = loadGate.begin();
    inFlight.current = token;
    const isCurrent = () => mounted.current && loadGate.isCurrent(token)
      && currentAccount() === myOwner && keyRef.current === myKey;
    setRaw((prev) => pluginsReducer(
      prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
      { type: 'loadStart', connectionKey: myKey },
    ));
    try {
      const items = await fetchPlugins(myClient, myProfile);
      if (!isCurrent()) return;
      if (inFlight.current === token) inFlight.current = null;
      if (toggleSeqRef.current !== toggleSeq) {
        // A toggle started or settled while this list was in flight: drop the possibly stale list
        // instead of overwriting optimistic/committed toggle state or restartPending.
        setRaw((prev) => pluginsReducer(
          prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
          { type: 'loadIgnored', connectionKey: myKey },
        ));
        return;
      }
      setRaw((prev) => pluginsReducer(
        prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
        { type: 'loadSuccess', connectionKey: myKey, items },
      ));
    } catch (error) {
      if (!isCurrent()) return;
      if (inFlight.current === token) inFlight.current = null;
      if (isPluginsUnavailable(error)) {
        if (toggleSeqRef.current !== toggleSeq || pendingRef.current.size > 0) {
          // Do not let a stale unavailable list response wipe optimistic/committed toggle state.
          setRaw((prev) => pluginsReducer(
            prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
            { type: 'loadIgnored', connectionKey: myKey },
          ));
          return;
        }
        const message = error instanceof Error && error.message ? error.message : PLUGINS_UNAVAILABLE_MESSAGE;
        setRaw((prev) => pluginsReducer(
          prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
          { type: 'loadFailure', connectionKey: myKey, message, unavailable: true },
        ));
        return;
      }
      const message = pluginsErrorMessage(error);
      setRaw((prev) => pluginsReducer(
        prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
        { type: 'loadFailure', connectionKey: myKey, message },
      ));
    }
  }, [client, connected, owner, profile, key, loadGate]);

  useEffect(() => {
    if (connected) void load(false);
  }, [connected, load, key]);

  const loadOnFocus = useCallback(() => {
    if (connected) void load(false);
  }, [connected, load]);
  useFocusEffect(loadOnFocus);

  // Offline with nothing loaded yet: surface a connection error instead of an endless spinner.
  useEffect(() => {
    if (connected) return;
    loadGate.invalidate();
    inFlight.current = null;
    setRaw((prev) => {
      const base = prev.connectionKey === key ? prev : initialPluginsState(key);
      return pluginsReducer(base, { type: 'offline', connectionKey: key, message: PLUGINS_OFFLINE_MESSAGE });
    });
  }, [connected, key, loadGate]);

  const refresh = useCallback(() => load(true), [load]);

  const toggle = useCallback(async (key: string, enable: boolean): Promise<boolean> => {
    const pluginKey = typeof key === 'string' ? key.trim() : '';
    const myKey = keyRef.current;
    const myOwner = owner;
    const myProfile = profile;
    const myClient: PluginsClient = client;
    const myEpoch = epochRef.current;
    const isCurrent = () => mounted.current && epochRef.current === myEpoch
      && keyRef.current === myKey && currentAccount() === myOwner;
    if (!pluginKey || !mounted.current || !isCurrent()) return false;
    // Per-key in-flight lock: a second toggle on the same key while pending is ignored.
    if (pendingRef.current.has(pluginKey)) return false;
    if (!itemsRef.current.some((item) => item.key === pluginKey)) return false;
    pendingRef.current.add(pluginKey);
    toggleSeqRef.current += 1;
    setRaw((prev) => pluginsReducer(
      prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
      { type: 'toggleStart', connectionKey: myKey, key: pluginKey, enable },
    ));
    try {
      const result = await setPluginEnabled(myClient, myProfile, pluginKey, enable);
      if (!isCurrent()) return false; // stale profile/account response discarded
      toggleSeqRef.current += 1;
      setRaw((prev) => pluginsReducer(
        prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
        { type: 'toggleSuccess', connectionKey: myKey, key: pluginKey, result },
      ));
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      toggleSeqRef.current += 1;
      setRaw((prev) => pluginsReducer(
        prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
        { type: 'toggleFailure', connectionKey: myKey, key: pluginKey, message: pluginsErrorMessage(error) },
      ));
      return false;
    } finally {
      if (epochRef.current === myEpoch && keyRef.current === myKey) pendingRef.current.delete(pluginKey);
    }
  }, [client, owner, profile]);

  const clearToggleError = useCallback(() => {
    const myKey = keyRef.current;
    setRaw((prev) => pluginsReducer(
      prev.connectionKey === myKey ? prev : initialPluginsState(myKey),
      { type: 'clearToggleError', connectionKey: myKey },
    ));
  }, []);

  const pendingKeys = useMemo(() => pluginPendingKeys(state.pending), [state.pending]);
  const status: PluginsStatus = state.loaded
    ? 'ready'
    : state.unavailable
      ? 'unavailable'
      : state.error
        ? 'error'
        : 'loading';

  return {
    status,
    items: state.items,
    error: state.error,
    refreshing: state.refreshing,
    restartPending: state.restartPending,
    pendingKeys,
    toggleError: state.toggleError,
    refresh,
    toggle,
    clearToggleError,
  };
}
