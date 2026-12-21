// Board data for the Kanban screens: boards / workflow / board / assignees / profiles
// through `createKanbanApi`, selected board + filters persisted per connection, target
// profile and board slug (scope.ts), load on focus and after writes, typed error states,
// 409 conflict capture + refetch, read-only guard and the lazily loaded model options.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  createKanbanApi, toKanbanError, type KanbanApi, type KanbanConflict, type KanbanCreateResult,
  type KanbanError, type KanbanTaskPatch, type NewKanbanTaskInput,
} from '../../hermes/kanban/kanban-api';
import {
  emptyKanbanFilters, kanbanConnectionKey, kanbanWritable, loadKanbanBoard, loadKanbanFilters,
  saveKanbanBoard, saveKanbanFilters, type KanbanFilters,
} from '../../hermes/kanban/scope';
import type {
  KanbanActiveWorker, KanbanAssignee, KanbanBoard, KanbanBoardMeta, KanbanDeleted, KanbanModelProvider,
  KanbanOrchestration, KanbanProfile, KanbanTask, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { DEFAULT_WORKFLOW, normalizeWorkflow } from '../../hermes/kanban/workflow';
import { currentAccount } from '../../storage/account-data';
import { describeKanbanFailure } from './kanban-logic';
import { useActiveWorkersPoll } from './use-active-workers-poll';
import { useKanbanSync } from './use-kanban-sync';

export type KanbanLoadKind = 'loading' | 'ready' | 'unsupported' | 'auth' | 'error';

export interface KanbanQueryOptions {
  /** Target profile segment for persisted board / filters ('' = none). */
  profile?: string;
  /** Initial assignee filter preset (e.g. from an Agent detail entry); `profile` is the fallback. */
  assignee?: string;
  /** Explicit board slug (overrides the stored selection; used by a task screen). */
  board?: string;
}

export interface KanbanController {
  boards: KanbanBoardMeta[];
  boardSlug: string;
  boardMeta: KanbanBoardMeta | null;
  workflow: KanbanWorkflow;
  board: KanbanBoard | null;
  /** Running workers from `GET /workers/active`, refreshed with every board load. */
  activeWorkers: KanbanActiveWorker[];
  assignees: KanbanAssignee[];
  profiles: KanbanProfile[];
  /** GET /orchestration (read-only); null when unavailable (fallback to `/profiles`). */
  orchestration: KanbanOrchestration | null;
  filters: KanbanFilters;
  state: KanbanLoadKind;
  error: KanbanError | null;
  refreshing: boolean;
  readOnly: boolean;
  connected: boolean;
  conflict: KanbanConflict | null;
  notice: string | null;
  modelOptions: KanbanModelProvider[] | null;
  modelOptionsLoading: boolean;
  modelOptionsError: string | null;
  reload: () => Promise<void>;
  refresh: () => Promise<void>;
  setBoard: (slug: string) => void;
  setFilters: (patch: Partial<KanbanFilters>) => void;
  clearFilters: () => void;
  clearConflict: () => void;
  clearNotice: () => void;
  patchTask: (id: string, patch: KanbanTaskPatch) => Promise<KanbanTask>;
  createTask: (input: NewKanbanTaskInput) => Promise<KanbanCreateResult>;
  retryCreate: (result: KanbanCreateResult) => Promise<KanbanTask>;
  deleteTask: (id: string) => Promise<KanbanDeleted>;
  loadModelOptions: () => Promise<KanbanModelProvider[] | null>;
  api: KanbanApi;
}

export function useKanban(options: KanbanQueryOptions = {}): KanbanController {
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const connKey = kanbanConnectionKey(snap);
  const scopeProfile = (options.profile ?? '').trim();
  const presetAssignee = (options.assignee ?? options.profile ?? '').trim();
  const explicitBoard = (options.board ?? '').trim();
  const scopeKey = `${connKey}\n${scopeProfile}`;

  const snapRef = useRef(snap);
  snapRef.current = snap;
  const boardRef = useRef('');
  const filtersRef = useRef<KanbanFilters>(emptyKanbanFilters());
  const preparedRef = useRef(false);
  const needFiltersRef = useRef(true);
  const boardLoadedRef = useRef(false);
  const appliedPresetRef = useRef('');
  const modelOptionsRef = useRef<KanbanModelProvider[] | null>(null);
  const modelOptionsLoadingRef = useRef(false);
  const seq = useRef(0);

  const api = useMemo(() => createKanbanApi(client, { board: () => boardRef.current }), [client]);
  useEffect(() => () => api.dispose(), [api]);

  const initialFilters = (): KanbanFilters => ({
    ...emptyKanbanFilters(), ...(presetAssignee ? { assignee: presetAssignee } : {}),
  });
  const [shownScope, setShownScope] = useState(scopeKey);
  const [boards, setBoards] = useState<KanbanBoardMeta[]>([]);
  const [boardSlug, setBoardSlug] = useState('');
  const [board, setBoardData] = useState<KanbanBoard | null>(null);
  const [activeWorkers, setActiveWorkers] = useState<KanbanActiveWorker[]>([]);
  const [workflow, setWorkflow] = useState<KanbanWorkflow>(DEFAULT_WORKFLOW);
  const [assignees, setAssignees] = useState<KanbanAssignee[]>([]);
  const [profiles, setProfiles] = useState<KanbanProfile[]>([]);
  const [orchestration, setOrchestration] = useState<KanbanOrchestration | null>(null);
  const [filters, setFiltersState] = useState<KanbanFilters>(initialFilters);
  const [state, setState] = useState<KanbanLoadKind>('loading');
  const [error, setError] = useState<KanbanError | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [guardReadOnly, setGuardReadOnly] = useState(false);
  const [conflict, setConflict] = useState<KanbanConflict | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modelOptions, setModelOptions] = useState<KanbanModelProvider[] | null>(null);
  const [modelOptionsLoading, setModelOptionsLoading] = useState(false);
  const [modelOptionsError, setModelOptionsError] = useState<string | null>(null);

  // Heartbeat freshness for the board's 「稼働中 N」 chip: refresh only
  // /workers/active every ~30 s while the board is visible and foregrounded.
  const fetchWorkers = useCallback(
    () => api.fetchActiveWorkers().then((res) => (Array.isArray(res?.workers) ? res.workers : [])),
    [api],
  );
  const { invalidate: invalidateWorkersPoll } = useActiveWorkersPoll({
    fetchWorkers,
    enabled: connected && !!board && !!boardSlug && state === 'ready',
    onWorkers: setActiveWorkers,
  });
  filtersRef.current = filters;

  if (shownScope !== scopeKey) {
    setShownScope(scopeKey);
    seq.current++;
    boardRef.current = '';
    preparedRef.current = false;
    needFiltersRef.current = true;
    boardLoadedRef.current = false;
    appliedPresetRef.current = '';
    modelOptionsRef.current = null;
    modelOptionsLoadingRef.current = false;
    const nextFilters = initialFilters();
    filtersRef.current = nextFilters;
    setFiltersState(nextFilters);
    setBoards([]); setBoardSlug(''); setBoardData(null); setActiveWorkers([]); setWorkflow(DEFAULT_WORKFLOW);
    setAssignees([]); setProfiles([]); setOrchestration(null);
    setState('loading'); setError(null); setRefreshing(false); setGuardReadOnly(false);
    setConflict(null); setNotice(null); setModelOptions(null); setModelOptionsError(null);
  }

  const readOnly = guardReadOnly || !kanbanWritable(snap);

  const load = useCallback(async (isCurrent?: () => boolean) => {
    if (!connected) return;
    const n = ++seq.current;
    const owner = currentAccount();
    const snapshot = snapRef.current;
    const valid = () => n === seq.current && owner === currentAccount() && (!isCurrent || isCurrent());
    try {
      let stored = boardRef.current || explicitBoard;
      if (!preparedRef.current) {
        const fromStore = await loadKanbanBoard(AsyncStorage, snapshot, scopeProfile).catch(() => '');
        if (!valid()) return;
        stored = explicitBoard || fromStore || '';
        preparedRef.current = true;
      }
      const boardsRes = await api.fetchBoards();
      if (!valid()) return;
      const list = Array.isArray(boardsRes.boards) ? boardsRes.boards : [];
      const has = (slug: string) => !!slug && list.some((b) => b.slug === slug);
      let chosen = boardRef.current;
      if (!chosen) {
        chosen = has(explicitBoard) ? explicitBoard : has(stored) ? stored
          : has(boardsRes.current) ? boardsRes.current : list[0]?.slug ?? boardsRes.current ?? '';
      } else if (list.length && !has(chosen)) {
        chosen = has(boardsRes.current) ? boardsRes.current : list[0]?.slug ?? '';
      }
      const boardChanged = chosen !== boardRef.current;
      if (boardChanged) {
        // Drop the previous board's cards/loaded flag before any await so stale
        // cards can never be acted on against the new effective board.
        boardRef.current = chosen;
        boardLoadedRef.current = false;
        setBoardSlug(chosen);
        setBoardData(null);
        setActiveWorkers([]);
        setConflict(null);
        setError(null);
        setNotice(null);
        setState('loading');
      }
      let nextFilters = filtersRef.current;
      if (needFiltersRef.current || boardChanged) {
        const loaded = await loadKanbanFilters(AsyncStorage, snapshot, scopeProfile, chosen).catch(() => emptyKanbanFilters());
        if (!valid()) return;
        const presetKey = `${scopeKey}|${chosen}|${presetAssignee}`;
        if (presetAssignee && appliedPresetRef.current !== presetKey) {
          appliedPresetRef.current = presetKey;
          if (loaded.assignee !== presetAssignee) {
            loaded.assignee = presetAssignee;
            void saveKanbanFilters(AsyncStorage, snapshot, scopeProfile, chosen, loaded).catch(() => {});
          }
        }
        nextFilters = loaded;
        needFiltersRef.current = false;
        filtersRef.current = nextFilters;
        setFiltersState(nextFilters);
      }
      boardRef.current = chosen;
      setBoards(list);
      setBoardSlug(chosen);
      const [boardRes, workflowRes, assigneesRes, profilesRes, orchestrationRes, workersRes] = await Promise.allSettled([
        api.fetchBoard({ includeArchived: nextFilters.includeArchived, tenant: nextFilters.tenant || undefined }),
        api.fetchWorkflow(),
        api.fetchAssignees(),
        api.fetchProfiles(),
        api.fetchOrchestration(),
        api.fetchActiveWorkers(),
      ]);
      if (!valid()) return;
      if (boardRes.status === 'rejected') throw boardRes.reason;
      boardLoadedRef.current = true;
      setBoardData(boardRes.value);
      setActiveWorkers(workersRes.status === 'fulfilled' && Array.isArray(workersRes.value?.workers)
        ? workersRes.value.workers : []);
      invalidateWorkersPoll();
      setWorkflow(workflowRes.status === 'fulfilled' ? normalizeWorkflow(workflowRes.value) : DEFAULT_WORKFLOW);
      setAssignees(assigneesRes.status === 'fulfilled' ? assigneesRes.value : []);
      setProfiles(profilesRes.status === 'fulfilled' ? profilesRes.value : []);
      setOrchestration(orchestrationRes.status === 'fulfilled' ? orchestrationRes.value : null);
      setError(null);
      setState('ready');
    } catch (e) {
      if (!valid()) return;
      const err = toKanbanError(e);
      setError(err);
      if (err.kind === 'read-only') setGuardReadOnly(true);
      if (boardLoadedRef.current) setState('ready');
      else if (err.kind === 'unsupported') setState('unsupported');
      else if (err.kind === 'auth') setState('auth');
      else setState('error');
    }
  }, [api, connected, explicitBoard, presetAssignee, scopeKey, scopeProfile, invalidateWorkersPoll]);

  useFocusEffect(useCallback(() => {
    // The live-sync controller owns focus-return refreshes once a board is
    // selected; this initial load only discovers/selects the board on mount.
    if (connected && !boardRef.current) void load();
  }, [connected, load]));

  // One live-sync controller for the board surface; only the focused Kanban
  // screen is active (the task detail owns its own controller while pushed).
  useKanbanSync({
    api,
    board: boardSlug,
    profile: scopeProfile,
    enabled: connected && !!boardSlug,
    onChange: (isCurrent) => load(isCurrent),
  });

  const reload = useCallback(async () => { await load(); }, [load]);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const setBoard = useCallback((slug: string) => {
    const next = slug.trim();
    if (!next || next === boardRef.current) return;
    boardRef.current = next;
    boardLoadedRef.current = false;
    needFiltersRef.current = true;
    setBoardSlug(next);
    setBoardData(null);
    setActiveWorkers([]);
    setError(null);
    setConflict(null);
    setNotice(null);
    setState('loading');
    void saveKanbanBoard(AsyncStorage, snapRef.current, scopeProfile, next).catch(() => {});
    void load();
  }, [load, scopeProfile]);

  const setFilters = useCallback((patch: Partial<KanbanFilters>) => {
    const next = { ...filtersRef.current, ...patch };
    filtersRef.current = next;
    setFiltersState(next);
    void saveKanbanFilters(AsyncStorage, snapRef.current, scopeProfile, boardRef.current, next).catch(() => {});
    if ((patch.tenant !== undefined || patch.includeArchived !== undefined) && connected) void load();
  }, [connected, load, scopeProfile]);

  const clearFilters = useCallback(() => {
    const previous = filtersRef.current;
    const next = emptyKanbanFilters();
    filtersRef.current = next;
    setFiltersState(next);
    appliedPresetRef.current = `${scopeKey}|${boardRef.current}|${presetAssignee}`;
    void saveKanbanFilters(AsyncStorage, snapRef.current, scopeProfile, boardRef.current, next).catch(() => {});
    if ((previous.tenant || previous.includeArchived) && connected) void load();
  }, [connected, load, presetAssignee, scopeKey, scopeProfile]);

  const recordFailure = useCallback((e: unknown, refetch = true) => {
    const err = toKanbanError(e);
    if (err.kind === 'read-only') setGuardReadOnly(true);
    if (err.kind === 'conflict') {
      setConflict(err as KanbanConflict);
      if (refetch) void load();
    }
  }, [load]);

  const patchTask = useCallback(async (id: string, patch: KanbanTaskPatch) => {
    try {
      const task = await api.patchTask(id, patch);
      setConflict(null);
      await load();
      return task;
    } catch (e) {
      recordFailure(e);
      throw e;
    }
  }, [api, load, recordFailure]);

  const createTask = useCallback(async (input: NewKanbanTaskInput) => {
    try {
      const result = await api.createTask(input);
      setNotice(result.warning ?? null);
      if (result.error) recordFailure(result.error, false);
      else setConflict(null);
      await load();
      return result;
    } catch (e) {
      // An uncertain POST failure may still have created the task server-side.
      recordFailure(e, false);
      await load();
      throw e;
    }
  }, [api, load, recordFailure]);

  const retryCreate = useCallback(async (result: KanbanCreateResult) => {
    if (!result.retry) throw new Error('retry is unavailable');
    try {
      const task = await result.retry();
      setConflict(null);
      await load();
      return task;
    } catch (e) {
      recordFailure(e, false);
      await load();
      throw e;
    }
  }, [load, recordFailure]);

  const deleteTask = useCallback(async (id: string) => {
    try {
      const res = await api.deleteTask(id);
      setConflict(null);
      await load();
      return res;
    } catch (e) {
      recordFailure(e);
      throw e;
    }
  }, [api, load, recordFailure]);

  const loadModelOptions = useCallback(async () => {
    if (modelOptionsRef.current) return modelOptionsRef.current;
    if (modelOptionsLoadingRef.current) return null;
    modelOptionsLoadingRef.current = true;
    setModelOptionsLoading(true);
    setModelOptionsError(null);
    try {
      const list = await api.fetchModelOptions();
      modelOptionsRef.current = list;
      setModelOptions(list);
      return list;
    } catch (e) {
      setModelOptionsError(describeKanbanFailure(e));
      return null;
    } finally {
      modelOptionsLoadingRef.current = false;
      setModelOptionsLoading(false);
    }
  }, [api]);

  return {
    boards,
    boardSlug,
    boardMeta: boards.find((b) => b.slug === boardSlug) ?? null,
    workflow,
    board,
    activeWorkers,
    assignees,
    profiles,
    orchestration,
    filters,
    state,
    error,
    refreshing,
    readOnly,
    connected,
    conflict,
    notice,
    modelOptions,
    modelOptionsLoading,
    modelOptionsError,
    reload,
    refresh,
    setBoard,
    setFilters,
    clearFilters,
    clearConflict: useCallback(() => setConflict(null), []),
    clearNotice: useCallback(() => setNotice(null), []),
    patchTask,
    createTask,
    retryCreate,
    deleteTask,
    loadModelOptions,
    api,
  };
}
