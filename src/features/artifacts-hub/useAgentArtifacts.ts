// React hook for the cross-Agent Artifacts hub (#184). Loads derived artifacts from the latest
// sessions + assistant transcripts, guarded by connection identity + a request-generation gate
// (same pattern as useMemoryLearning / usePlugins). Collected data lives in memory only.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { canonicalIds } from '../../hermes/bots/roster';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import {
  ArtifactsUnavailableError, collectArtifacts, isArtifactsUnavailableError, type ArtifactsClient,
  type CollectArtifactsOptions,
} from './api';
import {
  ARTIFACTS_OFFLINE_MESSAGE, ARTIFACTS_UNAVAILABLE_MESSAGE, artifactsConnectionKey, artifactsErrorMessage,
  artifactsOfflineUpdate, createRequestGate,
} from './logic';
import type { ArtifactItem } from './types';

export type AgentArtifactsStatus = 'loading' | 'ready' | 'unavailable' | 'error';

export interface UseAgentArtifactsResult {
  /** 'loading' until the first collection settles; 'unavailable' when session/transcript RPCs are
   *  missing; 'error' for a failed first load; 'ready' once any collection succeeded. A later
   *  refresh failure keeps previous items and sets `error`. */
  status: AgentArtifactsStatus;
  /** Newest first, deduped across sessions. Filter/group via logic helpers. */
  items: ArtifactItem[];
  /** True when the latest collection hit the session or transcript-page cap. */
  truncated: boolean;
  /** Session ids whose transcript could not be read during the latest collection. */
  failedSessions: string[];
  /** Latest user-facing Japanese error (also set for unavailable/offline); null when clean. */
  error: string | null;
  /** True while the initial collection or a refresh is in flight (previous items are kept). */
  refreshing: boolean;
  /** Re-collect artifacts (supersedes any in-flight load; errors land in state, never throw). */
  refresh: () => Promise<void>;
}

interface RawState {
  key: string;
  items: ArtifactItem[];
  truncated: boolean;
  failedSessions: string[];
  loaded: boolean;
  error: string | null;
  unavailable: boolean;
  refreshing: boolean;
}

const emptyState = (key: string): RawState => ({
  key, items: [], truncated: false, failedSessions: [], loaded: false, error: null, unavailable: false, refreshing: false,
});

/** Options for useAgentArtifacts (same bounds as collectArtifacts). */
export interface UseAgentArtifactsOptions extends Omit<CollectArtifactsOptions, 'shouldContinue' | 'signal'> {}

export function useAgentArtifacts(profile: string, options: UseAgentArtifactsOptions = {}): UseAgentArtifactsResult {
  const client = useHermesClient();
  const auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const connected = auth.state === 'connected';
  const key = artifactsConnectionKey(auth, owner, profile);
  // Profile rows arrive with the connection snapshot; pass the canonical main-chat ids so hidden
  // main-chat transcripts are collected without an extra profiles.list fetch.
  const canonicalSessionIds = useMemo(() => {
    const row = auth.profiles.find((item) => item.name === profile);
    return row ? canonicalIds(row) : [];
  }, [auth.profiles, profile]);
  const gate = useRef(createRequestGate()).current;
  const mounted = useRef(true);
  const keyRef = useRef(key);
  keyRef.current = key;
  const inFlight = useRef<number | null>(null);
  const [raw, setRaw] = useState<RawState>(() => emptyState(key));
  const state = raw.key === key ? raw : emptyState(key);

  // Callers normally pass literals; keep the latest bounds without restarting loads on every render.
  const maxSessions = options.maxSessions;
  const pagesPerSession = options.pagesPerSession;
  const concurrency = options.concurrency;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      gate.invalidate();
    };
  }, [gate]);

  // Account/profile/connection identity changed: discard everything owned by the previous key.
  useEffect(() => {
    setRaw((prev) => (prev.key === key ? prev : emptyState(key)));
    inFlight.current = null;
    gate.invalidate();
  }, [key, gate]);

  const load = useCallback(async (force: boolean): Promise<void> => {
    if (!mounted.current || !connected || !profile) return;
    if (!force && inFlight.current !== null && gate.isCurrent(inFlight.current)) return;
    const myKey = keyRef.current;
    const myOwner = owner;
    const myClient: ArtifactsClient = client;
    const myProfile = profile;
    const myCanonicalIds = canonicalSessionIds;
    const token = gate.begin();
    inFlight.current = token;
    const isCurrent = () => mounted.current && gate.isCurrent(token)
      && currentAccount() === myOwner && keyRef.current === myKey;
    setRaw((prev) => {
      const base = prev.key === myKey ? prev : emptyState(myKey);
      return { ...base, error: null, unavailable: false, refreshing: true };
    });
    try {
      const result = await collectArtifacts(myClient, myProfile, {
        ...(maxSessions !== undefined ? { maxSessions } : {}),
        ...(pagesPerSession !== undefined ? { pagesPerSession } : {}),
        ...(concurrency !== undefined ? { concurrency } : {}),
        canonicalSessionIds: myCanonicalIds,
        shouldContinue: isCurrent,
      });
      if (!isCurrent()) return;
      if (inFlight.current === token) inFlight.current = null;
      setRaw({
        key: myKey, items: result.items, truncated: result.truncated, failedSessions: result.failedSessions,
        loaded: true, error: null, unavailable: false, refreshing: false,
      });
    } catch (error) {
      if (!isCurrent()) return;
      if (inFlight.current === token) inFlight.current = null;
      if (error instanceof ArtifactsUnavailableError || isArtifactsUnavailableError(error)) {
        setRaw({
          key: myKey, items: [], truncated: false, failedSessions: [], loaded: false,
          error: ARTIFACTS_UNAVAILABLE_MESSAGE, unavailable: true, refreshing: false,
        });
        return;
      }
      const message = artifactsErrorMessage(error);
      setRaw((prev) => {
        const base = prev.key === myKey ? prev : emptyState(myKey);
        return { ...base, error: message, refreshing: false };
      });
    }
  }, [client, connected, owner, profile, key, gate, maxSessions, pagesPerSession, concurrency, canonicalSessionIds]);

  useEffect(() => {
    if (connected) void load(false);
  }, [connected, load, key]);

  // Returning to the screen re-checks the server (skipped while a load for this key is in flight).
  const loadOnFocus = useCallback(() => {
    if (connected) void load(false);
  }, [connected, load]);
  useFocusEffect(loadOnFocus);

  // Offline: keep already-loaded data (clearing any in-flight refresh spinner); with nothing loaded
  // yet, surface a connection error instead of an endless spinner.
  useEffect(() => {
    if (connected) return;
    gate.invalidate();
    inFlight.current = null;
    setRaw((prev) => {
      const base = prev.key === key ? prev : emptyState(key);
      const next = artifactsOfflineUpdate(base, ARTIFACTS_OFFLINE_MESSAGE);
      return next === base ? prev : next;
    });
  }, [connected, key, gate]);

  const refresh = useCallback(() => load(true), [load]);

  const status: AgentArtifactsStatus = state.loaded
    ? 'ready'
    : state.unavailable
      ? 'unavailable'
      : state.error
        ? 'error'
        : 'loading';

  return {
    status,
    items: state.items,
    truncated: state.truncated,
    failedSessions: state.failedSessions,
    error: state.error,
    refreshing: state.refreshing,
    refresh,
  };
}
