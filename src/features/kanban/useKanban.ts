// React hooks for the Kanban board screen and an open task detail sheet.
// Refresh model: initial load on mount / connection change, explicit `refresh()` (wire to screen focus
// and pull-to-refresh), and a re-fetch after every mutation (success or failure). No WebSocket.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import {
  addKanbanComment, assertKanbanPatch, createKanbanTask, createTaskFingerprint, CreateIdempotencyKeys,
  deleteKanbanTask, fetchKanbanAssignees, fetchKanbanBoard, fetchKanbanBoards, fetchKanbanProfiles, fetchKanbanTask,
  isKanbanNotFound, isKanbanUnavailable, updateKanbanTask, type KanbanClient,
} from './api';
import {
  createRequestGate, kanbanConnectionKey, kanbanErrorMessage, resolveBoardSlug,
} from './logic';
import type {
  KanbanActionResult, KanbanAssignee, KanbanBoardMeta, KanbanBoardData, KanbanColumn, KanbanCreateInput,
  KanbanProfile, KanbanTask, KanbanTaskDetail, KanbanTaskPatch,
} from './types';

// Minimal in-memory board selection per connection/account (never touches the server-wide switch route).
const selectedByConnection = new Map<string, string>();

// Cross-hook invalidation: a mutation in the detail sheet refreshes the board hook (and vice versa),
// so both surfaces reconcile with the server without relying on focus changes.
const refreshers = new Set<(source: symbol) => void>();
function notifyKanbanChanged(source: symbol) {
  for (const refresh of [...refreshers]) refresh(source);
}
function useKanbanRefreshSignal(load: () => Promise<void>, active: boolean, source: symbol) {
  useEffect(() => {
    if (!active) return;
    const listener = (changedBy: symbol) => { if (changedBy !== source) void load(); };
    refreshers.add(listener);
    return () => { refreshers.delete(listener); };
  }, [active, load, source]);
}

function failed<T>(error: string, unavailable = false): KanbanActionResult<T> {
  return { ok: false, value: undefined, error, unavailable };
}

function findTask(columns: readonly KanbanColumn[] | undefined, id: string): KanbanTask | undefined {
  for (const column of columns ?? []) {
    const task = column.tasks.find((item) => item.id === id);
    if (task) return task;
  }
  return undefined;
}

interface BoardState {
  key: string;
  boards: KanbanBoardMeta[];
  selected: string | null;
  board: KanbanBoardData | null;
  assignees: KanbanAssignee[];
  profiles: KanbanProfile[];
  loaded: boolean;
  pending: boolean;
  error: string | null;
  unavailable: boolean;
}

const emptyBoardState = (key: string): BoardState => ({
  key, boards: [], selected: null, board: null, assignees: [], profiles: [],
  loaded: false, pending: false, error: null, unavailable: false,
});

export interface UseKanbanResult {
  /** Boards from `GET /boards`. */
  boards: KanbanBoardMeta[];
  /** Client-selected board slug (resolved from server `current` / first board on load). */
  selectedBoard: string | null;
  /** Switch the local board selection and fetch its board/assignees (never the server-wide switch). */
  selectBoard: (slug: string) => Promise<void>;
  /** Columns in server order (unknown statuses become their own labelled groups). */
  columns: KanbanColumn[];
  tenants: string[];
  /** Assignees for the picker (`GET /assignees?board=`). */
  assignees: KanbanAssignee[];
  /** Profiles for the picker (`GET /profiles`). */
  profiles: KanbanProfile[];
  /** Initial load (no board data yet, connected, no error/unavailable). */
  loading: boolean;
  /** A refresh/mutation re-fetch is in flight while the board is already shown. */
  refreshing: boolean;
  error: string | null;
  /** True when the Kanban plugin routes are missing (404/405/501, no HTTP session, bad shape). */
  unavailable: boolean;
  connected: boolean;
  /** Re-fetch boards + current board + assignees + profiles, keeping the selected board when it still exists. */
  refresh: () => Promise<void>;
  /** Create a task on the selected board (generates a fresh idempotency_key) and re-fetch the board. */
  createTask: (input: KanbanCreateInput) => Promise<KanbanActionResult<KanbanTask> & { warning?: string | null }>;
  /** PATCH a task (status/assignee/priority/title/body...); refuses a manual `running` status. */
  updateTask: (id: string, patch: KanbanTaskPatch) => Promise<KanbanActionResult<KanbanTask>>;
  /** Move a task to an allowed status (checks the manual transition matrix before sending). */
  setStatus: (id: string, status: string, extra?: KanbanStatusPatchOptions) => Promise<KanbanActionResult<KanbanTask>>;
  /** Assign or unassign (`null` / `''`) a task; unassign is sent as `assignee: ""`. */
  assign: (id: string, assignee: string | null) => Promise<KanbanActionResult<KanbanTask>>;
  deleteTask: (id: string) => Promise<KanbanActionResult>;
}

export interface KanbanStatusPatchOptions {
  blockReason?: string | null;
  summary?: string | null;
  result?: string | null;
  assignee?: string | null;
}

/**
 * Kanban board hook: manages boards, local board selection, normalized columns,
 * assignees/profiles, loading/refreshing/error/unavailable and mutations that re-fetch the
 * board after every attempt. Wire `refresh()` to screen focus and pull-to-refresh.
 */
export function useKanban(): UseKanbanResult {
  const client = useHermesClient();
  const auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const connected = auth.state === 'connected';
  const key = kanbanConnectionKey(auth, owner);
  const gate = useRef(createRequestGate()).current;
  const instance = useRef(Symbol('kanban-board')).current;
  const pendingCreates = useRef(new CreateIdempotencyKeys()).current;
  const keyRef = useRef(key);
  keyRef.current = key;
  const ownerRef = useRef(owner);
  ownerRef.current = owner;

  const [raw, setRaw] = useState<BoardState>(() => emptyBoardState(key));
  const state = raw.key === key ? raw : emptyBoardState(key);
  const stateRef = useRef(state);
  stateRef.current = state;

  const load = useCallback(async (preferredSlug?: string | null): Promise<void> => {
    if (!connected || keyRef.current !== key || currentAccount() !== owner) return;
    const request = gate.begin();
    const myOwner = owner;
    const myKey = key;
    const myClient: KanbanClient = client;
    setRaw((prev) => {
      const base = prev.key === myKey ? prev : emptyBoardState(myKey);
      return { ...base, pending: true, error: null };
    });
    try {
      const { boards, current } = await fetchKanbanBoards(myClient);
      if (!gate.isCurrent(request) || currentAccount() !== myOwner || keyRef.current !== myKey) return;
      const wanted = preferredSlug !== undefined
        ? preferredSlug
        : (selectedByConnection.get(myKey) ?? stateRef.current.selected);
      const slug = resolveBoardSlug(boards, current, wanted);
      if (slug) selectedByConnection.set(myKey, slug);
      else selectedByConnection.delete(myKey);
      const [board, assignees, profiles] = await Promise.all([
        slug ? fetchKanbanBoard(myClient, slug) : Promise.resolve(null),
        slug ? fetchKanbanAssignees(myClient, slug) : Promise.resolve<KanbanAssignee[]>([]),
        fetchKanbanProfiles(myClient),
      ]);
      if (!gate.isCurrent(request) || currentAccount() !== myOwner || keyRef.current !== myKey) return;
      setRaw({
        key: myKey, boards, selected: slug, board, assignees, profiles,
        loaded: true, pending: false, error: null, unavailable: false,
      });
    } catch (error) {
      if (!gate.isCurrent(request) || currentAccount() !== myOwner || keyRef.current !== myKey) return;
      const unavailable = isKanbanUnavailable(error);
      setRaw((prev) => {
        const base = prev.key === myKey ? prev : emptyBoardState(myKey);
        return {
          ...base,
          pending: false,
          loaded: true,
          unavailable,
          error: unavailable ? null : kanbanErrorMessage(error),
        };
      });
    }
  }, [client, connected, gate, key, owner]);

  useEffect(() => {
    if (!connected) {
      // Same-account reconnect: keep the selected board and stale-but-visible columns.
      gate.invalidate();
      setRaw((prev) => (prev.key === key ? { ...prev, pending: false } : emptyBoardState(key)));
      return;
    }
    setRaw((prev) => (prev.key === key ? prev : emptyBoardState(key)));
    void load();
    return () => { gate.invalidate(); };
  }, [connected, gate, key, load]);

  const selectBoard = useCallback(async (slug: string): Promise<void> => {
    const current = stateRef.current;
    if (current.key !== key || !current.boards.some((board) => board.slug === slug)) return;
    selectedByConnection.set(key, slug);
    setRaw((prev) => prev.key === key
      ? { ...prev, selected: slug, board: null, assignees: [], pending: true, error: null, unavailable: false }
      : prev);
    await load(slug);
  }, [key, load]);

  useKanbanRefreshSignal(load, connected, instance);

  const refresh = useCallback(async (): Promise<void> => {
    await load();
  }, [load]);

  const mutate = useCallback(async <T,>(action: () => Promise<T>): Promise<KanbanActionResult<T>> => {
    const myKey = keyRef.current;
    const myOwner = currentAccount();
    const isCurrent = () => keyRef.current === myKey && ownerRef.current === myOwner && currentAccount() === myOwner;
    if (!isCurrent()) return failed('接続先のアカウントが切り替わったため操作を中止しました');
    try {
      const value = await action();
      if (isCurrent()) {
        await load();
        if (isCurrent()) notifyKanbanChanged(instance);
      }
      return { ok: true, value, error: null, unavailable: false };
    } catch (error) {
      if (isCurrent()) {
        await load();
        if (isCurrent()) notifyKanbanChanged(instance);
      }
      const unavailable = isKanbanUnavailable(error);
      return { ok: false, value: undefined, error: kanbanErrorMessage(error), unavailable };
    }
  }, [instance, load]);

  const createTask = useCallback<UseKanbanResult['createTask']>(async (input) => {
    const slug = stateRef.current.selected;
    if (!slug) return failed<KanbanTask>('ボードが選択されていません');
    const myKey = keyRef.current;
    const result = await mutate(async () => {
      const fingerprint = createTaskFingerprint(slug, input);
      const pendingKey = `${myKey}\n${fingerprint}`;
      const idempotencyKey = pendingCreates.keyFor(pendingKey);
      const created = await createKanbanTask(client, slug, input, idempotencyKey);
      pendingCreates.resolve(pendingKey);
      return created;
    });
    return { ...result, value: result.value?.task, warning: result.value?.warning };
  }, [client, mutate, pendingCreates]);

  const runUpdate = useCallback(async (
    id: string,
    patch: KanbanTaskPatch,
  ): Promise<KanbanActionResult<KanbanTask>> => {
    const slug = stateRef.current.selected;
    if (!slug) return failed('ボードが選択されていません');
    const task = findTask(stateRef.current.board?.columns, id);
    try {
      assertKanbanPatch(patch, task?.status);
    } catch (error) {
      return failed(kanbanErrorMessage(error));
    }
    return mutate(() => updateKanbanTask(client, slug, id, patch, { currentStatus: task?.status }));
  }, [client, mutate]);

  const updateTask = useCallback((id: string, patch: KanbanTaskPatch) => runUpdate(id, patch), [runUpdate]);

  const setStatus = useCallback((id: string, status: string, extra: KanbanStatusPatchOptions = {}) => {
    const patch: KanbanTaskPatch = { status };
    if (extra.blockReason !== undefined) patch.blockReason = extra.blockReason;
    if (extra.summary !== undefined) patch.summary = extra.summary;
    if (extra.result !== undefined) patch.result = extra.result;
    if (extra.assignee !== undefined) patch.assignee = extra.assignee;
    return runUpdate(id, patch);
  }, [runUpdate]);

  const assign = useCallback(
    (id: string, assignee: string | null) => runUpdate(id, { assignee }),
    [runUpdate],
  );

  const deleteTask = useCallback(async (id: string): Promise<KanbanActionResult> => {
    const slug = stateRef.current.selected;
    if (!slug) return failed('ボードが選択されていません');
    return mutate(async () => {
      await deleteKanbanTask(client, slug, id);
      return undefined;
    });
  }, [client, mutate]);

  const loading = connected && !state.error && !state.unavailable
    && (!state.loaded || (state.pending && state.board === null));
  const refreshing = connected && state.pending && state.loaded && state.board !== null;
  return {
    boards: state.boards,
    selectedBoard: state.selected,
    selectBoard,
    columns: state.board?.columns ?? [],
    tenants: state.board?.tenants ?? [],
    assignees: state.assignees,
    profiles: state.profiles,
    loading,
    refreshing,
    error: state.error,
    unavailable: state.unavailable,
    connected,
    refresh,
    createTask,
    updateTask,
    setStatus,
    assign,
    deleteTask,
  };
}

interface DetailState {
  key: string;
  detail: KanbanTaskDetail | null;
  loaded: boolean;
  pending: boolean;
  error: string | null;
  unavailable: boolean;
  notFound: boolean;
}

const emptyDetailState = (key: string): DetailState => ({
  key, detail: null, loaded: false, pending: false, error: null, unavailable: false, notFound: false,
});

export interface UseKanbanTaskResult {
  task: KanbanTask | null;
  comments: KanbanTaskDetail['comments'];
  events: KanbanTaskDetail['events'];
  runs: KanbanTaskDetail['runs'];
  attachments: KanbanTaskDetail['attachments'];
  links: KanbanTaskDetail['links'];
  linkTasks: KanbanTaskDetail['linkTasks'];
  childResults: KanbanTaskDetail['childResults'];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  unavailable: boolean;
  notFound: boolean;
  connected: boolean;
  /** Re-fetch the full task detail (comments/events/runs/links). */
  refresh: () => Promise<void>;
  /** PATCH the task (refuses manual `running` and disallowed status transitions). */
  updateTask: (patch: KanbanTaskPatch) => Promise<KanbanActionResult<KanbanTask>>;
  /** Move to an allowed status (e.g. blocked with `blockReason`, done with `result`/`summary`). */
  setStatus: (status: string, extra?: KanbanStatusPatchOptions) => Promise<KanbanActionResult<KanbanTask>>;
  /** Assign or unassign (`null` / `''`); unassign is sent as `assignee: ""`. */
  assign: (assignee: string | null) => Promise<KanbanActionResult<KanbanTask>>;
  /** Add a comment (blank bodies are rejected before sending). */
  addComment: (body: string, author?: string | null) => Promise<KanbanActionResult>;
  /** Delete the open task (detail re-fetch reports notFound afterwards). */
  deleteTask: () => Promise<KanbanActionResult>;
}

/**
 * Detail hook for one open task: returns the normalized task plus comments, events, runs,
 * attachments, links and child results, with refresh + guarded mutations that re-fetch the detail
 * after every attempt. Pass `null`/`undefined` for slug or id when nothing is open.
 */
export function useKanbanTask(
  slug: string | null | undefined,
  id: string | null | undefined,
): UseKanbanTaskResult {
  const client = useHermesClient();
  const auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const connected = auth.state === 'connected';
  const baseKey = kanbanConnectionKey(auth, owner);
  const boardSlug = slug?.trim() || null;
  const taskId = id?.trim() || null;
  const resourceKey = `${baseKey}\n${boardSlug ?? ''}\n${taskId ?? ''}`;
  const gate = useRef(createRequestGate()).current;
  const instance = useRef(Symbol('kanban-detail')).current;
  const keyRef = useRef(resourceKey);
  keyRef.current = resourceKey;
  const ownerRef = useRef(owner);
  ownerRef.current = owner;

  const [raw, setRaw] = useState<DetailState>(() => emptyDetailState(resourceKey));
  const state = raw.key === resourceKey ? raw : emptyDetailState(resourceKey);
  const detailRef = useRef(state.detail);
  detailRef.current = state.detail;

  const load = useCallback(async (): Promise<void> => {
    if (!connected || !boardSlug || !taskId
      || keyRef.current !== resourceKey || currentAccount() !== owner) return;
    const request = gate.begin();
    const myOwner = owner;
    const myKey = resourceKey;
    const myClient: KanbanClient = client;
    setRaw((prev) => {
      const base = prev.key === myKey ? prev : emptyDetailState(myKey);
      return { ...base, pending: true, error: null };
    });
    try {
      const detail = await fetchKanbanTask(myClient, boardSlug, taskId);
      if (!gate.isCurrent(request) || currentAccount() !== myOwner || keyRef.current !== myKey) return;
      setRaw({ key: myKey, detail, loaded: true, pending: false, error: null, unavailable: false, notFound: false });
    } catch (error) {
      if (!gate.isCurrent(request) || currentAccount() !== myOwner || keyRef.current !== myKey) return;
      if (isKanbanNotFound(error)) {
        setRaw({ key: myKey, detail: null, loaded: true, pending: false, error: null, unavailable: false, notFound: true });
        return;
      }
      const unavailable = isKanbanUnavailable(error);
      setRaw((prev) => {
        const base = prev.key === myKey ? prev : emptyDetailState(myKey);
        return {
          ...base,
          pending: false,
          loaded: true,
          unavailable,
          notFound: false,
          error: unavailable ? null : kanbanErrorMessage(error),
        };
      });
    }
  }, [boardSlug, client, connected, gate, owner, resourceKey, taskId]);

  useEffect(() => {
    if (!connected) {
      // Same-account reconnect: keep the loaded detail (and any open editor/sheet state).
      gate.invalidate();
      setRaw((prev) => (prev.key === resourceKey ? { ...prev, pending: false } : emptyDetailState(resourceKey)));
      return;
    }
    if (!boardSlug || !taskId) {
      gate.invalidate();
      setRaw(emptyDetailState(resourceKey));
      return;
    }
    setRaw((prev) => (prev.key === resourceKey ? prev : emptyDetailState(resourceKey)));
    void load();
    return () => { gate.invalidate(); };
  }, [boardSlug, connected, gate, load, resourceKey, taskId]);

  useKanbanRefreshSignal(load, connected && !!boardSlug && !!taskId, instance);

  const refresh = useCallback(async (): Promise<void> => {
    await load();
  }, [load]);

  const runMutation = useCallback(async <T,>(action: () => Promise<T>): Promise<KanbanActionResult<T>> => {
    const myKey = keyRef.current;
    const myOwner = currentAccount();
    const isCurrent = () => keyRef.current === myKey && ownerRef.current === myOwner && currentAccount() === myOwner;
    if (!isCurrent()) return failed('接続先のアカウントが切り替わったため操作を中止しました');
    try {
      const value = await action();
      if (isCurrent()) {
        await load();
        if (isCurrent()) notifyKanbanChanged(instance);
      }
      return { ok: true, value, error: null, unavailable: false };
    } catch (error) {
      if (isCurrent()) {
        await load();
        if (isCurrent()) notifyKanbanChanged(instance);
      }
      const unavailable = isKanbanUnavailable(error);
      return { ok: false, value: undefined, error: kanbanErrorMessage(error), unavailable };
    }
  }, [instance, load]);

  const runUpdate = useCallback(async (patch: KanbanTaskPatch): Promise<KanbanActionResult<KanbanTask>> => {
    if (!boardSlug || !taskId) return failed('タスクが選択されていません');
    const currentStatus = detailRef.current?.task.status;
    try {
      assertKanbanPatch(patch, currentStatus);
    } catch (error) {
      return failed(kanbanErrorMessage(error));
    }
    return runMutation(() => updateKanbanTask(client, boardSlug, taskId, patch, { currentStatus }));
  }, [boardSlug, client, runMutation, taskId]);

  const updateTask = useCallback((patch: KanbanTaskPatch) => runUpdate(patch), [runUpdate]);

  const setStatus = useCallback((status: string, extra: KanbanStatusPatchOptions = {}) => {
    const patch: KanbanTaskPatch = { status };
    if (extra.blockReason !== undefined) patch.blockReason = extra.blockReason;
    if (extra.summary !== undefined) patch.summary = extra.summary;
    if (extra.result !== undefined) patch.result = extra.result;
    if (extra.assignee !== undefined) patch.assignee = extra.assignee;
    return runUpdate(patch);
  }, [runUpdate]);

  const assign = useCallback((assignee: string | null) => runUpdate({ assignee }), [runUpdate]);

  const addComment = useCallback(async (body: string, author?: string | null): Promise<KanbanActionResult> => {
    if (!boardSlug || !taskId) return failed('タスクが選択されていません');
    if (!body.trim()) return failed('コメントを入力してください');
    return runMutation(async () => {
      await addKanbanComment(client, boardSlug, taskId, { body, author });
      return undefined;
    });
  }, [boardSlug, client, runMutation, taskId]);

  const deleteTask = useCallback(async (): Promise<KanbanActionResult> => {
    if (!boardSlug || !taskId) return failed('タスクが選択されていません');
    return runMutation(async () => {
      await deleteKanbanTask(client, boardSlug, taskId);
      return undefined;
    });
  }, [boardSlug, client, runMutation, taskId]);

  const detail = state.detail;
  const loading = connected && !!boardSlug && !!taskId && !state.error && !state.unavailable && !state.notFound
    && (!state.loaded || (state.pending && detail === null));
  const refreshing = connected && state.pending && state.loaded && detail !== null;
  return {
    task: detail?.task ?? null,
    comments: detail?.comments ?? [],
    events: detail?.events ?? [],
    runs: detail?.runs ?? [],
    attachments: detail?.attachments ?? [],
    links: detail?.links ?? { parents: [], children: [] },
    linkTasks: detail?.linkTasks ?? [],
    childResults: detail?.childResults ?? [],
    loading,
    refreshing,
    error: state.error,
    unavailable: state.unavailable,
    notFound: state.notFound,
    connected,
    refresh,
    updateTask,
    setStatus,
    assign,
    addComment,
    deleteTask,
  };
}
