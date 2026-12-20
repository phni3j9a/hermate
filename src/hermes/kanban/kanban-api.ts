// Kanban REST client over the app's authenticated HTTP layer (`HermesClient.requestJson`).
// Pure TS (no React Native imports), driven by a fake in `poc/test-kanban-api.ts`.
//
// Paths mirror `plugins/kanban/dashboard/plugin_api.py` mounted at `/api/plugins/kanban`.
// Board switching never calls the server-wide `/boards/{slug}/switch`; every request
// carries `?board=<slug>` (the selected board) instead.
import type { HermesClient } from '../transport/client';
import { buildScheduleBlockReason } from './schedule';
import type {
  KanbanAssignee, KanbanBoard, KanbanBoardsResponse, KanbanDeleted, KanbanDispatchResult,
  KanbanModelProvider, KanbanOrchestration, KanbanProfile, KanbanProject, KanbanTask, KanbanTaskDetail, KanbanWorkflow,
} from './types';

export type KanbanClient = Pick<HermesClient, 'getSnapshot' | 'requestJson'>;

const KANBAN_BASE = '/api/plugins/kanban';

// ---------------------------------------------------------------- errors

export type KanbanErrorKind = 'unsupported' | 'read-only' | 'auth' | 'conflict' | 'request';

export class KanbanError extends Error {
  readonly kind: KanbanErrorKind;
  readonly status?: number;
  readonly detail?: string;

  constructor(message: string, kind: KanbanErrorKind, status?: number, detail?: string) {
    super(message);
    this.name = new.target.name;
    this.kind = kind;
    if (status !== undefined) this.status = status;
    if (detail !== undefined) this.detail = detail;
  }
}

/** `GET /boards` 404 (server has no Kanban plugin) or no HTTP session (dev-attach). */
export class KanbanUnsupported extends KanbanError {
  constructor(message = 'このサーバーは Kanban に対応していません', detail?: string) {
    super(message, 'unsupported', undefined, detail);
  }
}

/** The app's TEST_PROFILE_ONLY HTTP write guard refused the write (`Test authority required`). */
export class KanbanReadOnly extends KanbanError {
  constructor(message = 'テストモード中は Kanban を変更できません', detail = 'Test authority required') {
    super(message, 'read-only', undefined, detail);
  }
}

/** 401 / 403. */
export class KanbanAuthError extends KanbanError {
  constructor(message: string, status: number, detail?: string) {
    super(message, 'auth', status, detail);
  }
}

export type KanbanConflictReason = 'parents' | 'unsatisfied-parents' | 'transition' | 'reassign-running' | 'unknown';

export interface KanbanConflictBlocker {
  id: string;
  status?: string;
  title?: string;
}

export interface KanbanConflictDetail {
  raw: string;
  reason: KanbanConflictReason;
  /** Requested destination stage when the server named one. */
  target?: string;
  blockers: KanbanConflictBlocker[];
}

const unescapePy = (value: string) => value.replace(/\\(.)/g, '$1');

/**
 * Parse the server's 409 `detail` strings from `plugin_api.py`:
 * - `Cannot move to 'ready': blocked by parent(s) not done — 'Title' (id, status=todo), …`
 * - `cannot move <id> to 'done': unsatisfied parent dependencies: id (status), …; complete the parents first (done or archived)`
 * - `status transition to 'x' not valid from current state`
 * - `cannot reassign <id>: currently running (claimed). …`
 */
export function parseConflictDetail(detail: string): KanbanConflictDetail {
  const raw = detail ?? '';
  const ready = /^Cannot move to '([^']+)': blocked by parent\(s\) not done — ([\s\S]*)$/.exec(raw);
  if (ready) {
    const blockers: KanbanConflictBlocker[] = [];
    // Python `!r` uses single quotes normally, but double quotes when the title
    // contains an apostrophe (e.g. "Alice's Task"). Accept both forms.
    const re = /(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")\s*\(([^,()]+), status=([^)]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(ready[2])) !== null) {
      blockers.push({ title: unescapePy(m[1] !== undefined ? m[1] : m[2]), id: m[3], status: m[4] });
    }
    return { raw, reason: 'parents', target: ready[1], blockers };
  }
  const unsatisfied = /^cannot move (.+?) to '([^']+)': unsatisfied parent dependencies: ([\s\S]*?); complete the parents first/.exec(raw);
  if (unsatisfied) {
    const blockers: KanbanConflictBlocker[] = [];
    const re = /([^,\s()]+)\s*\(([^)]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(unsatisfied[3])) !== null) blockers.push({ id: m[1], status: m[2] });
    return { raw, reason: 'unsatisfied-parents', target: unsatisfied[2], blockers };
  }
  const transition = /^status transition to '([^']+)' not valid from current state$/.exec(raw);
  if (transition) return { raw, reason: 'transition', target: transition[1], blockers: [] };
  if (/^cannot reassign .*currently running/.test(raw)) return { raw, reason: 'reassign-running', blockers: [] };
  return { raw, reason: 'unknown', blockers: [] };
}

/** 409 — keeps the server's blocker words and the parsed detail. */
export class KanbanConflict extends KanbanError {
  readonly conflict: KanbanConflictDetail;

  constructor(detail: string, conflict = parseConflictDetail(detail)) {
    super(detail, 'conflict', 409, detail);
    this.conflict = conflict;
  }

  get blockers(): KanbanConflictBlocker[] {
    return this.conflict.blockers;
  }
}

/** Any other HTTP / transport failure. */
export class KanbanRequestError extends KanbanError {
  constructor(message: string, status?: number, detail?: string) {
    super(message, 'request', status, detail);
  }
}

const isNoHttpSession = (e: unknown) =>
  (e as { message?: string } | null)?.message === 'No HTTP session'
  || (e as { message?: string } | null)?.message === 'Needs an HTTP session';

export function toKanbanError(e: unknown, opts: { unsupportedOn404?: boolean } = {}): KanbanError {
  if (e instanceof KanbanError) return e;
  const rec = (typeof e === 'object' && e ? e : {}) as { message?: unknown; status?: unknown; detail?: unknown };
  const message = typeof rec.message === 'string' ? rec.message : '';
  const status = typeof rec.status === 'number' ? rec.status : undefined;
  const detail = typeof rec.detail === 'string' && rec.detail ? rec.detail : undefined;
  if (isNoHttpSession(e)) {
    return new KanbanUnsupported('この接続では Kanban を利用できません', detail ?? message);
  }
  if (message === 'Test authority required') return new KanbanReadOnly();
  if (status === 401 || status === 403) {
    const authMessage = detail
      ?? (message && !/^(?:Gateway )?HTTP \d+$/.test(message) ? message : '認証が必要です。サインインし直してください');
    return new KanbanAuthError(authMessage, status, detail);
  }
  if (status === 404 && opts.unsupportedOn404) {
    return new KanbanUnsupported('このサーバーは Kanban に対応していません', detail ?? message);
  }
  if (status === 409) return new KanbanConflict(detail ?? message);
  return new KanbanRequestError(
    detail ?? (message || (status !== undefined ? `HTTP ${status}` : 'Kanban リクエストに失敗しました')),
    status,
    detail,
  );
}

// ---------------------------------------------------------------- PATCH / POST bodies

export interface CreateTaskBody {
  title: string;
  body?: string;
  assignee?: string;
  tenant?: string;
  priority: number;
  workspace_kind?: string;
  workspace_path?: string;
  parents: string[];
  triage: boolean;
  idempotency_key?: string;
  max_runtime_seconds?: number;
  skills?: string[];
  goal_mode: boolean;
  goal_max_turns?: number;
  model_override?: string;
  provider_override?: string;
  reasoning_effort?: string;
  project_id?: string;
}

export interface UpdateTaskBody {
  status?: string;
  assignee?: string;
  priority?: number;
  title?: string;
  body?: string;
  result?: string;
  block_reason?: string;
  summary?: string;
  metadata?: Record<string, unknown>;
  model_override?: string;
  provider_override?: string;
  clear_model_override?: boolean;
  reasoning_effort?: string;
  clear_reasoning_effort?: boolean;
}

/** Input for the New Task sheet (camelCase; maps to `CreateTaskBody`). */
export interface NewKanbanTaskInput {
  title: string;
  body?: string;
  assignee?: string;
  tenant?: string;
  priority?: number;
  workspaceKind?: string;
  workspacePath?: string;
  parents?: string[];
  triage?: boolean;
  idempotencyKey?: string;
  maxRuntimeSeconds?: number;
  skills?: string[];
  goalMode?: boolean;
  goalMaxTurns?: number;
  modelOverride?: string;
  providerOverride?: string;
  reasoningEffort?: string;
  projectId?: string;
  /** Destination stage chosen in the sheet; sets `triage` and drives the follow-up PATCH. */
  stage?: string;
  /** For `stage: 'scheduled'` — becomes `block_reason: SCHEDULED_UNTIL=<ISO8601>`. */
  scheduledUntil?: Date | number | string;
  /** For `stage: 'blocked'` (or an explicit scheduled reason). */
  blockReason?: string;
  /** For `stage: 'done'` — sent as `result` on the follow-up PATCH (Hermes requires evidence). */
  completionNote?: string;
}

const trimmed = (value: string | undefined | null) => {
  const s = (value ?? '').trim();
  return s ? s : undefined;
};

const cleanList = (items?: string[]) =>
  (items ?? []).map((item) => item.trim()).filter(Boolean);

const int = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined;

/** POST /tasks body (all fields are accepted by `plugin_api.CreateTaskBody`). */
export function buildCreateTaskBody(input: NewKanbanTaskInput): CreateTaskBody {
  const title = input.title.trim();
  if (!title) throw new Error('title is required');
  const model = trimmed(input.modelOverride);
  const provider = trimmed(input.providerOverride);
  if (provider && !model) throw new Error('provider_override requires a model_override');
  const triage = input.stage !== undefined ? input.stage === 'triage' : input.triage === true;
  const body: CreateTaskBody = {
    title,
    priority: int(input.priority) ?? 0,
    parents: cleanList(input.parents),
    triage,
    goal_mode: input.goalMode === true,
  };
  const optional: Partial<CreateTaskBody> = {
    body: trimmed(input.body),
    assignee: trimmed(input.assignee),
    tenant: trimmed(input.tenant),
    workspace_kind: trimmed(input.workspaceKind),
    workspace_path: trimmed(input.workspacePath),
    idempotency_key: trimmed(input.idempotencyKey),
    max_runtime_seconds: int(input.maxRuntimeSeconds),
    skills: cleanList(input.skills).length ? cleanList(input.skills) : undefined,
    goal_max_turns: int(input.goalMaxTurns),
    model_override: model,
    provider_override: model ? provider : undefined,
    reasoning_effort: trimmed(input.reasoningEffort),
    project_id: trimmed(input.projectId),
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) (body as unknown as Record<string, unknown>)[key] = value;
  }
  return body;
}

/** CamelCase PATCH input; `null` on overrides/assignee means the explicit clear/unassign. */
export interface KanbanTaskPatch {
  status?: string;
  /** `null` or `''` unassigns (sent as `assignee: ""`). */
  assignee?: string | null;
  priority?: number;
  title?: string;
  body?: string;
  result?: string;
  summary?: string;
  metadata?: Record<string, unknown>;
  blockReason?: string;
  /** `null` or blank clears via `clear_model_override: true`. */
  modelOverride?: string | null;
  providerOverride?: string | null;
  clearModelOverride?: boolean;
  /** `'none'` is a real value (thinking OFF); `null` or blank clears. */
  reasoningEffort?: string | null;
  clearReasoningEffort?: boolean;
  /** With `status: 'scheduled'`, builds `SCHEDULED_UNTIL=<...>` when `blockReason` is absent. */
  scheduledUntil?: Date | number | string;
}

export const buildUnassignPatch = (): UpdateTaskBody => ({ assignee: '' });
export const buildClearModelPatch = (): UpdateTaskBody => ({ clear_model_override: true });
export const buildClearReasoningPatch = (): UpdateTaskBody => ({ clear_reasoning_effort: true });
export const buildReasoningPatch = (effort: string): UpdateTaskBody => ({ reasoning_effort: effort.trim() });

/** PATCH /tasks/{id} body from the sheet/edit camelCase shape. */
export function buildPatchBody(patch: KanbanTaskPatch): UpdateTaskBody {
  if (patch.status === 'running') {
    throw new Error("Cannot set status to 'running' directly; use the dispatcher/claim path");
  }
  const body: UpdateTaskBody = {};
  if (patch.status !== undefined) body.status = patch.status;
  if (patch.assignee !== undefined) body.assignee = patch.assignee === null ? '' : patch.assignee.trim();
  if (patch.priority !== undefined) body.priority = Math.trunc(patch.priority);
  if (patch.title !== undefined) body.title = patch.title;
  if (patch.body !== undefined) body.body = patch.body;
  if (patch.result !== undefined) body.result = patch.result;
  if (patch.summary !== undefined) body.summary = patch.summary;
  if (patch.metadata !== undefined) body.metadata = patch.metadata;
  if (patch.blockReason !== undefined) body.block_reason = patch.blockReason;
  if (patch.status === 'scheduled' && patch.blockReason === undefined && patch.scheduledUntil !== undefined) {
    body.block_reason = buildScheduleBlockReason(patch.scheduledUntil);
  }

  const modelRaw = patch.modelOverride;
  const model = modelRaw === undefined || modelRaw === null ? undefined : modelRaw.trim();
  const provider = patch.providerOverride === undefined || patch.providerOverride === null
    ? undefined : patch.providerOverride.trim();
  const clearModel = patch.clearModelOverride === true || modelRaw === null || model === '';
  if (clearModel) {
    if (provider) throw new Error('provider_override requires a model_override');
    if (patch.clearModelOverride === true || modelRaw !== undefined) body.clear_model_override = true;
  } else if (model) {
    body.model_override = model;
    if (provider) body.provider_override = provider;
  } else if (provider) {
    throw new Error('provider_override requires a model_override');
  }

  const effortRaw = patch.reasoningEffort;
  const effort = effortRaw === undefined || effortRaw === null ? undefined : effortRaw.trim();
  if (patch.clearReasoningEffort === true || effortRaw === null || effort === '') {
    body.clear_reasoning_effort = true;
  } else if (effort !== undefined) {
    body.reasoning_effort = effort;
  }
  return body;
}

export interface StatusPatchOptions {
  until?: Date | number | string;
  blockReason?: string;
}

/**
 * Status-only PATCH body. `scheduled` always carries a `SCHEDULED_UNTIL` block
 * reason; `running` is never a manual destination and throws.
 */
export function buildStatusPatch(status: string, opts: StatusPatchOptions = {}): UpdateTaskBody {
  if (status === 'running') {
    throw new Error("Cannot set status to 'running' directly; use the dispatcher/claim path");
  }
  if (status === 'scheduled') {
    const reason = opts.blockReason !== undefined
      ? opts.blockReason
      : opts.until !== undefined && opts.until !== null ? buildScheduleBlockReason(opts.until) : undefined;
    if (reason === undefined) throw new Error('scheduled status requires an until time or block reason');
    return { status, block_reason: reason };
  }
  if (status === 'blocked' && opts.blockReason !== undefined) {
    return { status, block_reason: opts.blockReason };
  }
  return { status };
}

// ---------------------------------------------------------------- request plumbing

interface RequestOptions {
  query?: Record<string, string | undefined>;
  unsupportedOn404?: boolean;
}

function boardPath(path: string, board: string | null | undefined, params?: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== '') search.set(key, value);
  }
  if (board) search.set('board', board);
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function request<T>(
  client: KanbanClient,
  board: string | null | undefined,
  path: string,
  init?: RequestInit,
  opts: RequestOptions = {},
): Promise<T> {
  if (client.getSnapshot().devAttach) throw new KanbanUnsupported('この接続では Kanban を利用できません');
  const url = boardPath(`${KANBAN_BASE}${path}`, board, opts.query);
  try {
    return await client.requestJson<T>(url, init);
  } catch (e) {
    throw toKanbanError(e, { unsupportedOn404: opts.unsupportedOn404 });
  }
}

// ---------------------------------------------------------------- dispatch debounce

export interface KanbanTimer {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const defaultTimer: KanbanTimer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const KANBAN_DISPATCH_DELAY_MS = 400;

/** Direct `POST /dispatch` nudge (honours `?dry_run=` / `?max=` like the endpoint). */
export function dispatchKanban(
  client: KanbanClient,
  board?: string | null,
  opts: { dryRun?: boolean; max?: number } = {},
): Promise<KanbanDispatchResult> {
  const query: Record<string, string | undefined> = {};
  if (opts.dryRun) query.dry_run = 'true';
  if (opts.max !== undefined) query.max = String(opts.max);
  return request<KanbanDispatchResult>(client, board, '/dispatch', jsonInit('POST', {}), { query });
}

export interface KanbanCreateResult {
  /** Task after a successful follow-up PATCH, else the task as created. */
  task: KanbanTask;
  /** Exact POST /tasks answer. */
  created: KanbanTask;
  warning?: string;
  /** Follow-up status PATCH error; `task` is still the created card. */
  error?: KanbanError;
  /** Destination stage still pending after `error`. */
  pendingStatus?: string;
  /** Retry just the follow-up status PATCH (present only when `error` is set). */
  retry?: () => Promise<KanbanTask>;
}

export interface KanbanApiOptions {
  board?: string | (() => string | null | undefined) | null;
  timer?: KanbanTimer;
  dispatchDelayMs?: number;
}

export interface KanbanBoardOptions {
  includeArchived?: boolean;
  tenant?: string;
}

export interface KanbanApi {
  /** Currently selected board slug ('' = server's active board). */
  board(): string;
  fetchBoards(): Promise<KanbanBoardsResponse>;
  fetchBoard(options?: KanbanBoardOptions): Promise<KanbanBoard>;
  fetchWorkflow(): Promise<KanbanWorkflow>;
  fetchAssignees(): Promise<KanbanAssignee[]>;
  fetchProfiles(): Promise<KanbanProfile[]>;
  fetchProjects(options?: { allAgents?: boolean }): Promise<KanbanProject[]>;
  fetchModelOptions(): Promise<KanbanModelProvider[]>;
  fetchOrchestration(): Promise<KanbanOrchestration>;
  fetchTask(id: string): Promise<KanbanTaskDetail>;
  createTask(input: NewKanbanTaskInput): Promise<KanbanCreateResult>;
  patchTask(id: string, patch: KanbanTaskPatch): Promise<KanbanTask>;
  deleteTask(id: string): Promise<KanbanDeleted>;
  dispatch(options?: { dryRun?: boolean; max?: number }): Promise<KanbanDispatchResult>;
  /** Flush any pending debounced dispatch immediately (unmount / client swap). */
  dispose(): void;
}

const emptyList = <T>(raw: unknown): T[] => (Array.isArray(raw) ? raw as T[] : []);

export function createKanbanApi(client: KanbanClient, options: KanbanApiOptions = {}): KanbanApi {
  const timer = options.timer ?? defaultTimer;
  const delayMs = options.dispatchDelayMs ?? KANBAN_DISPATCH_DELAY_MS;
  const boardOf = (): string => {
    const raw = typeof options.board === 'function' ? options.board() : options.board;
    return typeof raw === 'string' ? raw.trim() : '';
  };

  // One debounced (400 ms) nudge per board slug, like Desktop's api.ts, but
  // pinned to the board the write started on: a switch within the window still
  // dispatches the board that was written. Failures are non-events (the
  // periodic dispatcher tick still runs).
  const pending = new Map<string, unknown>();
  let disposed = false;

  const nudge = (board: string) => {
    if (disposed) return;
    if (pending.has(board)) {
      timer.clear(pending.get(board));
      pending.delete(board);
    }
    const handle = timer.set(() => {
      pending.delete(board);
      if (disposed) return;
      void dispatchKanban(client, board).catch(() => undefined);
    }, delayMs);
    pending.set(board, handle);
  };

  const patchTask = async (id: string, patch: KanbanTaskPatch): Promise<KanbanTask> => {
    const board = boardOf();
    const body = buildPatchBody(patch);
    const res = await request<{ task: KanbanTask | null }>(
      client, board, `/tasks/${encodeURIComponent(id)}`, jsonInit('PATCH', body),
    );
    if (!res || !res.task) throw new KanbanRequestError('task not found', 404, 'task not found');
    nudge(board);
    return res.task;
  };

  return {
    board: boardOf,
    fetchBoards: () => request<KanbanBoardsResponse>(
      client, boardOf(), '/boards', undefined, { unsupportedOn404: true },
    ),
    fetchBoard: async (opts = {}) => {
      const query: Record<string, string | undefined> = {};
      if (opts.includeArchived) query.include_archived = 'true';
      if (trimmed(opts.tenant)) query.tenant = trimmed(opts.tenant);
      return request<KanbanBoard>(client, boardOf(), '/board', undefined, { query });
    },
    fetchWorkflow: () => request<KanbanWorkflow>(client, boardOf(), '/workflow'),
    fetchAssignees: async () => {
      const res = await request<{ assignees?: KanbanAssignee[] }>(client, boardOf(), '/assignees');
      return emptyList<KanbanAssignee>(res?.assignees);
    },
    fetchProfiles: async () => {
      const res = await request<{ profiles?: KanbanProfile[] }>(client, boardOf(), '/profiles');
      return emptyList<KanbanProfile>(res?.profiles);
    },
    fetchProjects: async (opts = {}) => {
      const query = opts.allAgents ? { all_agents: '1' } : undefined;
      const res = await request<{ projects?: KanbanProject[] }>(client, boardOf(), '/projects', undefined, { query });
      return emptyList<KanbanProject>(res?.projects);
    },
    fetchModelOptions: async () => {
      const res = await request<{ providers?: KanbanModelProvider[] }>(client, boardOf(), '/model-options');
      return emptyList<KanbanModelProvider>(res?.providers);
    },
    fetchOrchestration: () => request<KanbanOrchestration>(client, boardOf(), '/orchestration'),
    fetchTask: (id: string) =>
      request<KanbanTaskDetail>(client, boardOf(), `/tasks/${encodeURIComponent(id)}`),
    patchTask,
    createTask: async (input) => {
      const board = boardOf();
      const desiredStage = input.stage !== undefined ? input.stage : input.triage === true ? 'triage' : undefined;
      // Build the follow-up before POST so a missing scheduled time never loses a created card.
      const followUp = desiredStage
        ? buildStatusPatch(desiredStage, { until: input.scheduledUntil, blockReason: input.blockReason })
        : null;
      const completionNote = trimmed(input.completionNote);
      if (followUp && desiredStage === 'done' && completionNote) followUp.result = completionNote;
      const body = buildCreateTaskBody(input);
      const res = await request<{ task: KanbanTask | null; warning?: string | null }>(
        client, board, '/tasks', jsonInit('POST', body),
      );
      if (!res || !res.task) throw new KanbanRequestError('task was not created');
      const created = res.task;
      let task = created;
      let error: KanbanError | undefined;
      if (desiredStage && followUp && created.status !== desiredStage) {
        // Nudge only after the follow-up PATCH succeeds; a failed follow-up
        // leaves the card in the POST status (e.g. ready) without dispatching it.
        try {
          const patched = await request<{ task: KanbanTask | null }>(
            client, board, `/tasks/${encodeURIComponent(created.id)}`, jsonInit('PATCH', followUp),
          );
          if (!patched || !patched.task) throw new KanbanRequestError('task not found', 404, 'task not found');
          task = patched.task;
          nudge(board);
        } catch (e) {
          error = toKanbanError(e);
        }
      } else {
        nudge(board);
      }
      const result: KanbanCreateResult = { task, created };
      if (typeof res.warning === 'string' && res.warning) result.warning = res.warning;
      if (error) {
        result.error = error;
        result.pendingStatus = desiredStage;
        if (followUp) {
          const patchBody = followUp;
          result.retry = async () => {
            const patched = await request<{ task: KanbanTask | null }>(
              client, board, `/tasks/${encodeURIComponent(created.id)}`, jsonInit('PATCH', patchBody),
            );
            if (!patched || !patched.task) throw new KanbanRequestError('task not found', 404, 'task not found');
            nudge(board);
            return patched.task;
          };
        }
      }
      return result;
    },
    deleteTask: async (id: string) => {
      const board = boardOf();
      const res = await request<KanbanDeleted>(client, board, `/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
      nudge(board);
      return res;
    },
    dispatch: (opts = {}) => dispatchKanban(client, boardOf(), opts),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      const entries = [...pending.entries()];
      pending.clear();
      for (const [board, handle] of entries) {
        if (handle !== undefined) timer.clear(handle);
        // Fire the pending nudge now instead of dropping it: the screen may be
        // unmounting right after a delete/patch and the dispatcher still needs it.
        void dispatchKanban(client, board).catch(() => undefined);
      }
    },
  };
}
