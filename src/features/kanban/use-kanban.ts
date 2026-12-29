// Board data for the Kanban screens: boards / workflow / board / assignees / profiles
// through `createKanbanApi`, selected board + filters persisted per connection, target
// profile and board slug (scope.ts), local pinned slugs + display order, board CRUD /
// bulk actions, load on focus and after writes, vanished-board fallback, typed error
// states, 409 conflict capture + refetch, read-only guard and lazily loaded model options.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  createKanbanApi, toKanbanError, type KanbanApi, type KanbanBoardPatch, type KanbanBulkTaskPatch,
  type KanbanConflict, type KanbanCreateResult, type KanbanError, type KanbanTaskPatch,
  type NewKanbanBoardInput, type NewKanbanTaskInput,
} from '../../hermes/kanban/kanban-api';
import {
  emptyKanbanBoardPrefs, emptyKanbanFilters, kanbanConnectionKey, kanbanWritable, loadKanbanBoard,
  loadKanbanBoardPrefs, loadKanbanFilters, normalizeKanbanBoardPrefs, saveKanbanBoard, saveKanbanBoardPrefs,
  saveKanbanFilters, type KanbanBoardPrefs, type KanbanFilters,
} from '../../hermes/kanban/scope';
import type {
  KanbanActiveWorker, KanbanAssignee, KanbanBoard, KanbanBoardCreateResult, KanbanBoardDeleteResult,
  KanbanBoardMeta, KanbanBulkResult, KanbanDeleted, KanbanModelProvider, KanbanOrchestration, KanbanProfile,
  KanbanTask, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { DEFAULT_WORKFLOW, normalizeWorkflow } from '../../hermes/kanban/workflow';
import { currentAccount } from '../../storage/account-data';
import { supportsFeature } from '../backend-features';
import { noteBoardRead } from '../notifications/waiting-store';
import { describeKanbanFailure } from './kanban-logic';
import {
  fallbackBoardSlug, foldBulkDeleteSettled, initialBoardSlug, isBoardGoneError, isUncertainBulkFailure,
  normalizeSelectedIds,
} from './kanban-phase4-logic';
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
  /** Local pinned slugs + board display order (per connection/account + target profile). */
  boardPrefs: KanbanBoardPrefs;
  setBoardPrefs: (prefs: KanbanBoardPrefs) => void;
  state: KanbanLoadKind;
  error: KanbanError | null;
  refreshing: boolean;
  readOnly: boolean;
  connected: boolean;
  /** False when a nanoHermes connection does not advertise nanohermes.kanban. */
  supported: boolean;
  conflict: KanbanConflict | null;
  notice: string | null;
  modelOptions: KanbanModelProvider[] | null;
  modelOptionsLoading: boolean;
  modelOptionsError: string | null;
  reload: () => Promise<void>;
  refresh: () => Promise<void>;
  setBoard: (slug: string) => Promise<void>;
  setFilters: (patch: Partial<KanbanFilters>) => void;
  clearFilters: () => void;
  clearConflict: () => void;
  clearNotice: () => void;
  patchTask: (id: string, patch: KanbanTaskPatch) => Promise<KanbanTask>;
  createTask: (input: NewKanbanTaskInput) => Promise<KanbanCreateResult>;
  retryCreate: (result: KanbanCreateResult) => Promise<KanbanTask>;
  deleteTask: (id: string) => Promise<KanbanDeleted>;
  createBoard: (input: NewKanbanBoardInput) => Promise<KanbanBoardCreateResult>;
  updateBoard: (slug: string, patch: KanbanBoardPatch) => Promise<KanbanBoardMeta>;
  deleteBoard: (slug: string, options?: { hardDelete?: boolean }) => Promise<KanbanBoardDeleteResult>;
  bulkTasks: (ids: string[], patch?: KanbanBulkTaskPatch) => Promise<KanbanBulkResult>;
  /** Per-id `deleteTask` fan-out folded into the same per-id result shape as `bulkTasks`. */
  bulkDeleteTasks: (ids: string[]) => Promise<KanbanBulkResult>;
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
  const recoveringRef = useRef(false);
  const loadRef = useRef<((isCurrent?: () => boolean) => Promise<void>) | null>(null);
  const appliedPresetRef = useRef('');
  const modelOptionsRef = useRef<KanbanModelProvider[] | null>(null);
  const modelOptionsLoadingRef = useRef(false);
  const seq = useRef(0);

  const api = useMemo(() => createKanbanApi(client, { board: () => boardRef.current }), [client]);
  useEffect(() => () => api.dispose(), [api]);
  const backendSupported = supportsFeature(snap, 'kanban');

  const initialFilters = (): KanbanFilters => ({
    ...emptyKanbanFilters(), ...(presetAssignee ? { assignee: presetAssignee } : {}),
  });
  const [shownScope, setShownScope] = useState(scopeKey);
  const [boards, setBoards] = useState<KanbanBoardMeta[]>([]);
  const [boardSlug, setBoardSlug] = useState('');
  const [boardPrefs, setBoardPrefsState] = useState<KanbanBoardPrefs>(emptyKanbanBoardPrefs);
  const [board, setBoardData] = useState<KanbanBoard | null>(null);
  const [activeWorkers, setActiveWorkers] = useState<KanbanActiveWorker[]>([]);
  const [workflow, setWorkflow] = useState<KanbanWorkflow>(DEFAULT_WORKFLOW);
  const [assignees, setAssignees] = useState<KanbanAssignee[]>([]);
  const [profiles, setProfiles] = useState<KanbanProfile[]>([]);
  const [orchestration, setOrchestration] = useState<KanbanOrchestration | null>(null);
  const [filters, setFiltersState] = useState<KanbanFilters>(initialFilters);
  const [state, setState] = useState<KanbanLoadKind>(backendSupported ? 'loading' : 'unsupported');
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
    recoveringRef.current = false;
    modelOptionsRef.current = null;
    modelOptionsLoadingRef.current = false;
    setBoardPrefsState(emptyKanbanBoardPrefs());
    const nextFilters = initialFilters();
    filtersRef.current = nextFilters;
    setFiltersState(nextFilters);
    setBoards([]); setBoardSlug(''); setBoardData(null); setActiveWorkers([]); setWorkflow(DEFAULT_WORKFLOW);
    setAssignees([]); setProfiles([]); setOrchestration(null);
    setState(supportsFeature(snapRef.current, 'kanban') ? 'loading' : 'unsupported'); setError(null); setRefreshing(false); setGuardReadOnly(false);
    setConflict(null); setNotice(null); setModelOptions(null); setModelOptionsError(null);
  }

  const readOnly = guardReadOnly || !kanbanWritable(snap);

  const load = useCallback(async (isCurrent?: () => boolean) => {
    if (!connected) return;
    if (!supportsFeature(snapRef.current, 'kanban')) {
      setState('unsupported');
      return;
    }
    const n = ++seq.current;
    const owner = currentAccount();
    const snapshot = snapRef.current;
    const valid = () => n === seq.current && owner === currentAccount() && (!isCurrent || isCurrent());
    try {
      let stored = boardRef.current || explicitBoard;
      if (!preparedRef.current) {
        const [fromStore, savedPrefs] = await Promise.all([
          loadKanbanBoard(AsyncStorage, snapshot, scopeProfile).catch(() => ''),
          loadKanbanBoardPrefs(AsyncStorage, snapshot, scopeProfile).catch(() => emptyKanbanBoardPrefs()),
        ]);
        if (!valid()) return;
        stored = explicitBoard || fromStore || '';
        setBoardPrefsState(savedPrefs);
        preparedRef.current = true;
      }
      const boardsRes = await api.fetchBoards();
      if (!valid()) return;
      const list = Array.isArray(boardsRes.boards) ? boardsRes.boards : [];
      const has = (slug: string) => !!slug && list.some((b) => b.slug === slug && b.archived !== true);
      let chosen = boardRef.current;
      let fallbackPersist = false;
      if (!chosen) {
        if (has(explicitBoard)) chosen = explicitBoard;
        else if (has(stored)) chosen = stored;
        else {
          chosen = initialBoardSlug(list, boardsRes.current);
          fallbackPersist = !!chosen && !!stored;
        }
      } else if (list.length && !has(chosen)) {
        // The selected board was archived/deleted (here or elsewhere): fall back
        // to `default` (or the first remaining board) and persist that choice.
        chosen = fallbackBoardSlug(list, boardsRes.current);
        fallbackPersist = !!chosen;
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
        if (fallbackPersist && chosen) {
          void saveKanbanBoard(AsyncStorage, snapshot, scopeProfile, chosen).catch(() => {});
        }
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
      if (!nextFilters.tenant) noteBoardRead(client, chosen, list.find((b) => b.slug === chosen)?.name || chosen, boardRes.value);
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
      // A board-scoped request can hit 404 when the board was archived/deleted
      // between `GET /boards` and the board fetch: reload once to choose the
      // live fallback (the retry loads `/boards` and persists the fallback).
      if (isBoardGoneError(err) && !recoveringRef.current) {
        recoveringRef.current = true;
        boardLoadedRef.current = false;
        setBoardData(null);
        setError(null);
        setState('loading');
        await Promise.resolve();
        try {
          await loadRef.current?.();
        } finally {
          recoveringRef.current = false;
        }
        return;
      }
      setError(err);
      if (err.kind === 'read-only') setGuardReadOnly(true);
      if (boardLoadedRef.current) setState('ready');
      else if (err.kind === 'unsupported') setState('unsupported');
      else if (err.kind === 'auth') setState('auth');
      else setState('error');
    }
  }, [api, connected, explicitBoard, presetAssignee, scopeKey, scopeProfile, invalidateWorkersPoll]);
  loadRef.current = load;

  useFocusEffect(useCallback(() => {
    if (!connected) return;
    if (!preparedRef.current || !boardRef.current) {
      void load();
      return;
    }
    // Management persists the selection before popping. Do not retarget an editor,
    // or reload the old board's filters into the new board while live sync resumes.
    if (explicitBoard) return;
    let live = true;
    const owner = currentAccount();
    void loadKanbanBoard(AsyncStorage, snapRef.current, scopeProfile).then(next => {
      if (!live || owner !== currentAccount() || !next || next === boardRef.current) return;
      boardRef.current = next;
      boardLoadedRef.current = false;
      needFiltersRef.current = true;
      setBoardSlug(next);
      setBoardData(null);
      setActiveWorkers([]);
      setConflict(null);
      setError(null);
      setNotice(null);
      setState('loading');
      void load();
    }).catch(() => {});
    return () => { live = false; };
  }, [connected, explicitBoard, load, scopeProfile]));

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

  const setBoard = useCallback((slug: string) =>
    saveKanbanBoard(AsyncStorage, snapRef.current, scopeProfile, slug), [scopeProfile]);

  const setBoardPrefs = useCallback((next: KanbanBoardPrefs) => {
    const normalized = normalizeKanbanBoardPrefs(next);
    setBoardPrefsState(normalized);
    void saveKanbanBoardPrefs(AsyncStorage, snapRef.current, scopeProfile, normalized).catch(() => {});
  }, [scopeProfile]);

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

  const createBoard = useCallback(async (input: NewKanbanBoardInput) => {
    try {
      const result = await api.createBoard(input);
      setConflict(null);
      await load();
      return result;
    } catch (e) {
      recordFailure(e, false);
      throw e;
    }
  }, [api, load, recordFailure]);

  const updateBoard = useCallback(async (slug: string, patch: KanbanBoardPatch) => {
    try {
      const updated = await api.updateBoard(slug, patch);
      setConflict(null);
      await load();
      return updated;
    } catch (e) {
      recordFailure(e, false);
      throw e;
    }
  }, [api, load, recordFailure]);

  const deleteBoard = useCallback(async (slug: string, options?: { hardDelete?: boolean }) => {
    try {
      const result = await api.deleteBoard(slug, options);
      setConflict(null);
      await load();
      return result;
    } catch (e) {
      recordFailure(e, false);
      throw e;
    }
  }, [api, load, recordFailure]);

  const bulkTasks = useCallback(async (ids: string[], patch?: KanbanBulkTaskPatch) => {
    try {
      const result = await api.bulkTasks(ids, patch ?? {});
      setConflict(null);
      await load();
      return result;
    } catch (e) {
      recordFailure(e, false);
      // A timeout / network / 5xx bulk failure may still have applied some ids
      // server-side: refresh the board so the user sees the actual outcome.
      if (isUncertainBulkFailure(e)) await load();
      throw e;
    }
  }, [api, load, recordFailure]);

  const bulkDeleteTasks = useCallback(async (ids: string[]) => {
    const clean = normalizeSelectedIds(ids);
    if (!clean.length) throw new Error('一括操作の対象タスクを選択してください');
    // No server bulk delete: fan out per id and fold the outcomes into the same
    // per-id result shape as `POST /tasks/bulk`.
    const settled = await Promise.allSettled(clean.map((id) => api.deleteTask(id)));
    for (const outcome of settled) {
      if (outcome.status === 'rejected' && toKanbanError(outcome.reason).kind === 'read-only') setGuardReadOnly(true);
    }
    const result = foldBulkDeleteSettled(clean, settled, (reason) => describeKanbanFailure(reason));
    if (result.okCount > 0) setConflict(null);
    await load();
    return result;
  }, [api, load]);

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
    boardPrefs,
    setBoardPrefs,
    state,
    error,
    refreshing,
    readOnly,
    connected,
    supported: backendSupported,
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
    createBoard,
    updateBoard,
    deleteBoard,
    bulkTasks,
    bulkDeleteTasks,
    loadModelOptions,
    api,
  };
}
