// React hook for the Memory & Learning screen (#182). Loads the profile-scoped learning graph via
// REST, reconciles stale responses through the connection identity + request-generation gates
// (same pattern as useExecution / Kanban), and exposes detail/edit/delete mutations that throw
// user-facing Japanese Errors. Memory bodies are kept in memory only (React state / caller state),
// never written to AsyncStorage. Unsupported servers surface as status 'unavailable'.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import {
  MemoryCancelledError, deleteMemoryNode, editMemoryNode, fetchMemoryGraph, fetchMemoryNode,
  isMemoryNotFound, isMemoryStale, shouldRefreshAfterMemoryError, type MemoryClient,
} from './api';
import {
  MEMORY_CANCELLED_MESSAGE, MEMORY_OFFLINE_MESSAGE, MEMORY_PINNED_DELETE_MESSAGE, MEMORY_UNAVAILABLE_MESSAGE,
  createRequestGate, isMemoryUnavailable, memoryConnectionKey, memoryErrorMessage,
} from './logic';
import type { MemoryDetail, MemoryGraph } from './types';

export type MemoryLearningStatus = 'loading' | 'ready' | 'unavailable' | 'error';

export interface UseMemoryLearningResult {
  /** 'loading' until the first graph settles; 'unavailable' when the server lacks the REST routes;
   *  'error' for a transient failure with no graph yet; 'ready' once a graph is loaded (a later
   *  refresh failure keeps the last graph and reports `error`). */
  status: MemoryLearningStatus;
  /** Last successfully loaded graph (null until ready); restrict search/filter via logic helpers. */
  graph: MemoryGraph | null;
  /** Latest user-facing Japanese error (also set for unavailable/offline); null when clean. */
  error: string | null;
  /** True while a graph request is in flight (including the initial load). */
  refreshing: boolean;
  /** Re-fetch the graph (supersedes any in-flight load; errors land in state, never throw). */
  refresh: () => Promise<void>;
  /** Fetch full content for one node. Stale-id/404 errors auto-refresh the graph before throwing
   *  a Japanese Error. Rejects with MemoryCancelledError when superseded/unmounted. */
  loadDetail: (id: string) => Promise<MemoryDetail>;
  /** Full-content edit (PUT). On success refreshes the graph; on error throws a Japanese Error and
   *  refreshes the graph when the failure suggests a stale list. Resolves silently if superseded. */
  edit: (id: string, content: string) => Promise<void>;
  /** Delete (DELETE; skills archive server-side, memories are removed). Throws Japanese Error on
   *  failure (pinned skills explain unpinning) and refreshes the graph on success. */
  remove: (id: string) => Promise<void>;
}

interface RawState {
  key: string;
  graph: MemoryGraph | null;
  error: string | null;
  unavailable: boolean;
  refreshing: boolean;
}

const emptyState = (key: string): RawState => ({
  key, graph: null, error: null, unavailable: false, refreshing: false,
});

export function useMemoryLearning(profile: string): UseMemoryLearningResult {
  const client = useHermesClient();
  const auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const connected = auth.state === 'connected';
  const key = memoryConnectionKey(auth, owner, profile);
  const graphGate = useRef(createRequestGate()).current;
  const detailGate = useRef(createRequestGate()).current;
  const actionGate = useRef(createRequestGate()).current;
  const mounted = useRef(true);
  const keyRef = useRef(key);
  keyRef.current = key;
  const inFlight = useRef<number | null>(null);
  const [raw, setRaw] = useState<RawState>(() => emptyState(key));
  const state = raw.key === key ? raw : emptyState(key);
  const graphRef = useRef(state.graph);
  graphRef.current = state.graph;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      graphGate.invalidate();
      detailGate.invalidate();
      actionGate.invalidate();
    };
  }, [graphGate, detailGate, actionGate]);

  // Account/profile/connection identity changed: discard everything owned by the previous key.
  useEffect(() => {
    setRaw((prev) => (prev.key === key ? prev : emptyState(key)));
    inFlight.current = null;
    graphGate.invalidate();
    detailGate.invalidate();
    actionGate.invalidate();
  }, [key, graphGate, detailGate, actionGate]);

  const load = useCallback(async (force: boolean): Promise<void> => {
    if (!mounted.current || !connected || !profile) return;
    if (!force && inFlight.current !== null && graphGate.isCurrent(inFlight.current)) return;
    const myKey = keyRef.current;
    const myOwner = owner;
    const myClient: MemoryClient = client;
    const myProfile = profile;
    const token = graphGate.begin();
    inFlight.current = token;
    const isCurrent = () => mounted.current && graphGate.isCurrent(token)
      && currentAccount() === myOwner && keyRef.current === myKey;
    setRaw((prev) => {
      const base = prev.key === myKey ? prev : emptyState(myKey);
      return { ...base, error: null, unavailable: false, refreshing: true };
    });
    try {
      const graph = await fetchMemoryGraph(myClient, myProfile);
      if (!isCurrent()) return;
      if (inFlight.current === token) inFlight.current = null;
      setRaw({ key: myKey, graph, error: null, unavailable: false, refreshing: false });
    } catch (error) {
      if (!isCurrent()) return;
      if (inFlight.current === token) inFlight.current = null;
      if (isMemoryUnavailable(error)) {
        setRaw({
          key: myKey, graph: null, error: MEMORY_UNAVAILABLE_MESSAGE, unavailable: true, refreshing: false,
        });
        return;
      }
      const message = memoryErrorMessage(error);
      setRaw((prev) => {
        const base = prev.key === myKey ? prev : emptyState(myKey);
        return { ...base, error: message, refreshing: false };
      });
    }
  }, [client, connected, owner, profile, key, graphGate]);

  useEffect(() => {
    if (connected) void load(false);
  }, [connected, load, key]);

  // Returning to the screen re-checks the server (skipped while a load for this key is in flight).
  const loadOnFocus = useCallback(() => {
    if (connected) void load(false);
  }, [connected, load]);
  useFocusEffect(loadOnFocus);

  // Offline with nothing loaded yet: surface a connection error instead of an endless spinner.
  useEffect(() => {
    if (connected) return;
    graphGate.invalidate();
    inFlight.current = null;
    setRaw((prev) => {
      if (prev.key !== key || prev.graph !== null || prev.unavailable) return prev;
      if (prev.error === MEMORY_OFFLINE_MESSAGE) return prev;
      return { ...prev, error: MEMORY_OFFLINE_MESSAGE, refreshing: false };
    });
  }, [connected, key, graphGate]);

  const refresh = useCallback(() => load(true), [load]);

  const loadDetail = useCallback(async (id: string): Promise<MemoryDetail> => {
    const myKey = keyRef.current;
    const myOwner = owner;
    const myClient: MemoryClient = client;
    const myProfile = profile;
    const token = detailGate.begin();
    const isCurrent = () => mounted.current && detailGate.isCurrent(token)
      && currentAccount() === myOwner && keyRef.current === myKey;
    try {
      const detail = await fetchMemoryNode(myClient, myProfile, id);
      if (!isCurrent()) throw new MemoryCancelledError(MEMORY_CANCELLED_MESSAGE);
      return detail;
    } catch (error) {
      if (!isCurrent()) throw new MemoryCancelledError(MEMORY_CANCELLED_MESSAGE);
      if (error instanceof MemoryCancelledError) throw error;
      if (isMemoryStale(error) || isMemoryNotFound(error)) {
        await load(true); // stale memory id / missing node: refresh the list for the retry
        if (!isCurrent()) throw new MemoryCancelledError(MEMORY_CANCELLED_MESSAGE);
      }
      throw new Error(memoryErrorMessage(error));
    }
  }, [client, owner, profile, detailGate, load]);

  const edit = useCallback(async (id: string, content: string): Promise<void> => {
    const myKey = keyRef.current;
    const myOwner = owner;
    const myClient: MemoryClient = client;
    const myProfile = profile;
    const token = actionGate.begin();
    const isCurrent = () => mounted.current && actionGate.isCurrent(token)
      && currentAccount() === myOwner && keyRef.current === myKey;
    try {
      await editMemoryNode(myClient, myProfile, id, content);
    } catch (error) {
      if (!isCurrent()) return;
      if (shouldRefreshAfterMemoryError(error)) await load(true);
      if (!isCurrent()) return;
      throw new Error(memoryErrorMessage(error));
    }
    if (!isCurrent()) return;
    await load(true);
  }, [client, owner, profile, actionGate, load]);

  const remove = useCallback(async (id: string): Promise<void> => {
    const myKey = keyRef.current;
    const myOwner = owner;
    const myClient: MemoryClient = client;
    const myProfile = profile;
    const item = graphRef.current?.items.find((entry) => entry.id === id);
    if (mounted.current && keyRef.current === myKey && item?.pinned) {
      throw new Error(MEMORY_PINNED_DELETE_MESSAGE);
    }
    const token = actionGate.begin();
    const isCurrent = () => mounted.current && actionGate.isCurrent(token)
      && currentAccount() === myOwner && keyRef.current === myKey;
    try {
      await deleteMemoryNode(myClient, myProfile, id);
    } catch (error) {
      if (!isCurrent()) return;
      if (shouldRefreshAfterMemoryError(error)) await load(true);
      if (!isCurrent()) return;
      throw new Error(memoryErrorMessage(error));
    }
    if (!isCurrent()) return;
    await load(true);
  }, [client, owner, profile, actionGate, load]);

  const status: MemoryLearningStatus = state.graph
    ? 'ready'
    : state.unavailable
      ? 'unavailable'
      : state.error
        ? 'error'
        : 'loading';
  return {
    status,
    graph: state.graph,
    error: state.error,
    refreshing: state.refreshing,
    refresh,
    loadDetail,
    edit,
    remove,
  };
}
