// Typed HTTP access to the Hermes Kanban plugin REST API (`/api/plugins/kanban/*`).
// Uses the normal gateway HTTP session (`client.requestJson`), never the `kanban.run` RPC.
// Unreachable plugin routes (404/405/501, dev-attach without HTTP, non-JSON/bad shape) collapse
// into KanbanUnavailableError so the UI can show a distinct unavailable state.
import type { HermesClient } from '../../hermes/transport/client';
import { isForbiddenStatusPatch, statusLabel } from './logic';
import type {
  KanbanAssignee, KanbanAttachment, KanbanBoardData, KanbanBoardMeta, KanbanBoardsData, KanbanChildResult, KanbanColumn,
  KanbanComment, KanbanCreateInput, KanbanCreateResult, KanbanEvent, KanbanLinkTask, KanbanProfile, KanbanRun, KanbanTask,
  KanbanTaskDetail, KanbanTaskPatch, KanbanTaskLinks,
} from './types';

export type KanbanClient = Pick<HermesClient, 'requestJson'>;

/** The server does not expose the Kanban plugin routes (old server, plugin disabled, dev-attach without HTTP). */
export class KanbanUnavailableError extends Error {
  constructor(message = 'Kanban plugin is not available on this server') {
    super(message);
    this.name = 'KanbanUnavailableError';
  }
}

/** A task (or board/task route) answered 404 for this specific resource. */
export class KanbanNotFoundError extends Error {
  constructor(message = 'Task not found') {
    super(message);
    this.name = 'KanbanNotFoundError';
  }
}

/** A manual status change the dashboard must not send (`running`, or a disallowed transition). */
export class KanbanStatusError extends Error {
  constructor(message = 'Cannot change status') {
    super(message);
    this.name = 'KanbanStatusError';
  }
}

/** Client-side validation failure (blank title/comment etc.) detected before sending. */
export class KanbanValidationError extends Error {
  constructor(message = 'Invalid input') {
    super(message);
    this.name = 'KanbanValidationError';
  }
}

/** Any other HTTP error from the plugin (400/403/409/5xx): carries the status. */
export class KanbanRequestError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = 'KanbanRequestError';
    this.status = status;
  }
}

const statusOf = (error: unknown): number | undefined => {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && Number.isFinite(status)) return status;
  const message = (error as { message?: unknown } | null)?.message;
  const match = typeof message === 'string' ? /\bHTTP (\d{3})\b/.exec(message) : null;
  return match ? Number(match[1]) : undefined;
};

const isJsonParseError = (error: unknown): boolean =>
  error instanceof SyntaxError || (error as { name?: unknown } | null)?.name === 'SyntaxError';

/** Pure classifier for "Kanban plugin is not available here" (vs generic transport/server error). */
export function isKanbanUnavailable(error: unknown): boolean {
  if (error instanceof KanbanNotFoundError) return false;
  if (error instanceof KanbanUnavailableError) return true;
  const status = statusOf(error);
  if (status === 404 || status === 405 || status === 501) return true;
  if (isJsonParseError(error)) return true;
  return (error as { message?: unknown } | null)?.message === 'No HTTP session';
}

export function isKanbanNotFound(error: unknown): boolean {
  return error instanceof KanbanNotFoundError;
}

const KANBAN_API = '/api/plugins/kanban';

function query(params: Record<string, string | undefined>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

const boardQuery = (board?: string | null) => {
  const slug = typeof board === 'string' ? board.trim() : '';
  return slug ? query({ board: slug }) : '';
};

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

async function request<T>(
  client: KanbanClient,
  path: string,
  init?: RequestInit,
  options: { taskRoute?: boolean } = {},
): Promise<T> {
  try {
    return await client.requestJson<T>(path, init);
  } catch (error) {
    const status = statusOf(error);
    if (options.taskRoute && status === 404) throw new KanbanNotFoundError();
    if (isKanbanUnavailable(error)) throw error instanceof KanbanUnavailableError ? error : new KanbanUnavailableError();
    if (status !== undefined) throw new KanbanRequestError(status);
    throw error;
  }
}

// ---------------------------------------------------------------- normalization

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const invalidResponse = (): never => {
  throw new KanbanUnavailableError('Invalid Kanban response');
};

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const optionalText = (v: unknown): string | null => (typeof v === 'string' && v.length ? v : null);
const finiteNumber = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;
const integer = (v: unknown, fallback = 0): number => {
  const n = finiteNumber(v);
  return n === null ? fallback : Math.trunc(n);
};
const integerOrNull = (v: unknown): number | null => {
  const n = finiteNumber(v);
  return n === null ? null : Math.trunc(n);
};
const stringArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.flatMap((item) => (typeof item === 'string' && item ? [item] : [])) : [];
const numberRecord = (v: unknown): Record<string, number> => {
  if (!isRecord(v)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(v)) {
    const n = finiteNumber(value);
    if (n !== null) out[key] = Math.trunc(n);
  }
  return out;
};

export function normalizeTask(raw: unknown, fallbackStatus?: string): KanbanTask | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (!id) return null;
  const status = text(raw.status) ?? text(fallbackStatus) ?? 'todo';
  const age = isRecord(raw.age) ? raw.age : {};
  const linkCounts = isRecord(raw.link_counts) ? raw.link_counts : {};
  const progress = isRecord(raw.progress)
    ? { done: integer(raw.progress.done), total: integer(raw.progress.total) }
    : null;
  return {
    id,
    title: typeof raw.title === 'string' ? raw.title : '',
    body: optionalText(raw.body),
    status,
    assignee: text(raw.assignee),
    priority: integer(raw.priority),
    createdBy: text(raw.created_by),
    createdAt: integerOrNull(raw.created_at),
    startedAt: integerOrNull(raw.started_at),
    completedAt: integerOrNull(raw.completed_at),
    scheduledUntil: integerOrNull(raw.scheduled_until),
    result: optionalText(raw.result),
    latestSummary: optionalText(raw.latest_summary),
    currentRunStartedAt: integerOrNull(raw.current_run_started_at),
    age: {
      createdAgeSeconds: integerOrNull(age.created_age_seconds),
      startedAgeSeconds: integerOrNull(age.started_age_seconds),
      timeToCompleteSeconds: integerOrNull(age.time_to_complete_seconds),
    },
    workspaceKind: text(raw.workspace_kind) ?? 'scratch',
    blockKind: text(raw.block_kind),
    blockReason: text(raw.block_reason),
    blockRecurrences: integer(raw.block_recurrences),
    consecutiveFailures: integer(raw.consecutive_failures),
    lastFailureError: text(raw.last_failure_error),
    tenant: text(raw.tenant),
    commentCount: Math.max(0, integer(raw.comment_count)),
    linkCounts: {
      parents: Math.max(0, integer(linkCounts.parents)),
      children: Math.max(0, integer(linkCounts.children)),
    },
    progress,
  };
}

function normalizeTaskEnvelope(raw: unknown): KanbanTask {
  if (!isRecord(raw) || !isRecord(raw.task)) return invalidResponse();
  return normalizeTask(raw.task) ?? invalidResponse();
}

export function normalizeBoardMeta(raw: unknown): KanbanBoardMeta | null {
  if (!isRecord(raw)) return null;
  const slug = text(raw.slug);
  if (!slug) return null;
  const counts = numberRecord(raw.counts);
  const total = finiteNumber(raw.total) ?? Object.values(counts).reduce((sum, n) => sum + n, 0);
  return {
    slug,
    name: text(raw.name) ?? slug,
    description: typeof raw.description === 'string' ? raw.description : '',
    icon: typeof raw.icon === 'string' ? raw.icon : '',
    color: typeof raw.color === 'string' ? raw.color : '',
    archived: raw.archived === true,
    isCurrent: raw.is_current === true,
    total: Math.max(0, Math.trunc(total)),
    counts,
  };
}

export function normalizeBoardsResponse(raw: unknown): KanbanBoardsData {
  if (!isRecord(raw) || !Array.isArray(raw.boards)) return invalidResponse();
  const boards = raw.boards.flatMap((entry) => {
    const board = normalizeBoardMeta(entry);
    return board ? [board] : [];
  });
  return { boards, current: text(raw.current) };
}

/**
 * Normalize `/board`: server column order is preserved, tasks are grouped by their own status,
 * a task whose status is not present among the server columns gets its own column appended,
 * and unknown statuses get a humanized label instead of crashing.
 */
export function normalizeBoardResponse(raw: unknown): KanbanBoardData {
  if (!isRecord(raw) || !Array.isArray(raw.columns)) return invalidResponse();
  const ordered: string[] = [];
  const byStatus = new Map<string, KanbanTask[]>();
  const ensure = (status: string): KanbanTask[] => {
    let tasks = byStatus.get(status);
    if (!tasks) {
      tasks = [];
      byStatus.set(status, tasks);
      ordered.push(status);
    }
    return tasks;
  };
  const normalizedTasks: KanbanTask[] = [];
  for (const rawColumn of raw.columns) {
    if (!isRecord(rawColumn)) continue;
    const columnName = text(rawColumn.name) ?? 'unknown';
    ensure(columnName);
    if (!Array.isArray(rawColumn.tasks)) continue;
    for (const rawTask of rawColumn.tasks) {
      const task = normalizeTask(rawTask, columnName);
      if (task) normalizedTasks.push(task);
    }
  }
  // Group by the task's own status after declaring every server column, so unknown statuses are appended.
  for (const task of normalizedTasks) ensure(task.status).push(task);
  const columns: KanbanColumn[] = ordered.map((name) => ({
    name,
    label: statusLabel(name),
    tasks: byStatus.get(name) ?? [],
  }));
  return {
    columns,
    tenants: stringArray(raw.tenants),
    assignees: stringArray(raw.assignees),
    latestEventId: Math.max(0, integer(raw.latest_event_id)),
    now: finiteNumber(raw.now) ?? Math.floor(Date.now() / 1000),
  };
}

function normalizeAssigneesResponse(raw: unknown): KanbanAssignee[] {
  if (!isRecord(raw) || !Array.isArray(raw.assignees)) return invalidResponse();
  return raw.assignees.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const name = text(entry.name);
    if (!name) return [];
    return [{ name, onDisk: entry.on_disk === true, counts: numberRecord(entry.counts) }];
  });
}

function normalizeProfilesResponse(raw: unknown): KanbanProfile[] {
  if (!isRecord(raw) || !Array.isArray(raw.profiles)) return invalidResponse();
  return raw.profiles.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const name = text(entry.name);
    if (!name) return [];
    return [{
      name,
      isDefault: entry.is_default === true,
      model: typeof entry.model === 'string' ? entry.model : '',
      provider: typeof entry.provider === 'string' ? entry.provider : '',
      description: typeof entry.description === 'string' ? entry.description : '',
    }];
  });
}

function normalizeDetailResponse(raw: unknown): KanbanTaskDetail {
  if (!isRecord(raw) || !isRecord(raw.task)) return invalidResponse();
  const task = normalizeTask(raw.task) ?? invalidResponse();
  const comments: KanbanComment[] = (Array.isArray(raw.comments) ? raw.comments : []).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const id = finiteNumber(entry.id);
    if (id === null) return [];
    return [{
      id: Math.trunc(id),
      taskId: text(entry.task_id) ?? task.id,
      author: typeof entry.author === 'string' ? entry.author : '',
      body: typeof entry.body === 'string' ? entry.body : '',
      createdAt: integer(entry.created_at),
    }];
  });
  const events: KanbanEvent[] = (Array.isArray(raw.events) ? raw.events : []).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const id = finiteNumber(entry.id);
    if (id === null) return [];
    return [{
      id: Math.trunc(id),
      taskId: text(entry.task_id) ?? task.id,
      kind: text(entry.kind) ?? '',
      payload: isRecord(entry.payload) ? entry.payload : null,
      createdAt: integer(entry.created_at),
      runId: integerOrNull(entry.run_id),
    }];
  });
  const attachments: KanbanAttachment[] = (Array.isArray(raw.attachments) ? raw.attachments : []).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const id = finiteNumber(entry.id);
    if (id === null) return [];
    return [{
      id: Math.trunc(id),
      filename: text(entry.filename) ?? '',
      contentType: text(entry.content_type),
      size: Math.max(0, integer(entry.size)),
      uploadedBy: text(entry.uploaded_by),
      createdAt: integer(entry.created_at),
    }];
  });
  const runs: KanbanRun[] = (Array.isArray(raw.runs) ? raw.runs : []).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const id = finiteNumber(entry.id);
    if (id === null) return [];
    return [{
      id: Math.trunc(id),
      taskId: text(entry.task_id) ?? task.id,
      profile: text(entry.profile),
      status: text(entry.status) ?? '',
      outcome: text(entry.outcome),
      summary: optionalText(entry.summary),
      error: text(entry.error),
      startedAt: integerOrNull(entry.started_at),
      endedAt: integerOrNull(entry.ended_at),
      maxRuntimeSeconds: integerOrNull(entry.max_runtime_seconds),
    }];
  });
  const rawLinks = isRecord(raw.links) ? raw.links : {};
  const links: KanbanTaskLinks = { parents: stringArray(rawLinks.parents), children: stringArray(rawLinks.children) };
  const linkTasks: KanbanLinkTask[] = (Array.isArray(raw.link_tasks) ? raw.link_tasks : []).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const id = text(entry.id);
    if (!id) return [];
    return [{ id, title: text(entry.title) ?? id, status: text(entry.status) ?? 'todo' }];
  });
  const childResults: KanbanChildResult[] = (Array.isArray(raw.child_results) ? raw.child_results : []).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const id = text(entry.id);
    if (!id) return [];
    return [{
      id,
      title: text(entry.title) ?? id,
      status: text(entry.status) ?? 'todo',
      latestSummary: optionalText(entry.latest_summary),
      result: optionalText(entry.result),
    }];
  });
  return { task, comments, events, attachments, runs, links, linkTasks, childResults };
}

// ---------------------------------------------------------------- request builders (pure)

/**
 * Build the PATCH body. Hermes treats `assignee: null` as "not specified", so an unassign must be
 * sent as `assignee: ""`; `undefined` fields are omitted.
 */
export function buildTaskPatch(patch: KanbanTaskPatch): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (patch.status !== undefined) body.status = patch.status;
  if (patch.assignee !== undefined) body.assignee = patch.assignee === null ? '' : patch.assignee.trim();
  if (patch.priority !== undefined) body.priority = Number.isFinite(patch.priority) ? Math.trunc(patch.priority) : 0;
  if (patch.title !== undefined) body.title = patch.title.trim();
  if (patch.body !== undefined) body.body = patch.body === null ? '' : patch.body;
  if (patch.result !== undefined) body.result = patch.result;
  if (patch.blockReason !== undefined) body.block_reason = patch.blockReason;
  if (patch.summary !== undefined) body.summary = patch.summary;
  return body;
}

/**
 * Guard a PATCH before it reaches the network: `running` is never a manual target and, when the
 * current task status is known, the transition matrix must allow it. Blank titles are rejected.
 */
export function assertKanbanPatch(patch: KanbanTaskPatch, currentStatus?: string): void {
  if (patch.status !== undefined && patch.status !== 'running' && !patch.status.trim()) {
    throw new KanbanValidationError('ステータスを指定してください');
  }
  if (isForbiddenStatusPatch(patch, currentStatus)) {
    if (patch.status === 'running') {
      throw new KanbanStatusError('実行中 (running) へは直接変更できません');
    }
    throw new KanbanStatusError(`「${statusLabel(currentStatus ?? '')}」から「${statusLabel(String(patch.status))}」へは変更できません`);
  }
  if (patch.title !== undefined && !patch.title.trim()) throw new KanbanValidationError('タイトルを入力してください');
}

/** Build the POST /tasks body; always includes a per-attempt idempotency_key. */
export function buildCreateTaskBody(input: KanbanCreateInput, idempotencyKey: string): Record<string, unknown> {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw new KanbanValidationError('タイトルを入力してください');
  const body: Record<string, unknown> = { title, idempotency_key: idempotencyKey };
  if (input.body !== undefined && input.body !== null) body.body = input.body;
  if (input.assignee !== undefined && input.assignee !== null && input.assignee.trim()) {
    body.assignee = input.assignee.trim();
  }
  if (input.priority !== undefined && Number.isFinite(input.priority)) body.priority = Math.trunc(input.priority);
  if (input.triage === true) body.triage = true;
  if (input.tenant !== undefined && input.tenant !== null && input.tenant.trim()) body.tenant = input.tenant.trim();
  if (input.parents && input.parents.length) body.parents = [...input.parents];
  return body;
}

let createCounter = 0;
/** Fresh idempotency key for one create attempt. */
export function newIdempotencyKey(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return `kanban-${cryptoApi.randomUUID()}`;
  createCounter++;
  return `kanban-${Date.now().toString(36)}-${createCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Stable fingerprint of a create request: board slug + normalized body fields (the same
 * normalization as the POST body, without the per-attempt idempotency key). Used to match a
 * retry of the same unconfirmed create with its original key.
 */
export function createTaskFingerprint(board: string, input: KanbanCreateInput): string {
  const body = buildCreateTaskBody(input, '');
  delete body.idempotency_key;
  return JSON.stringify([board.trim(), body]);
}

/**
 * Keeps an idempotency key per unconfirmed create fingerprint so retrying the same normalized
 * content reuses the key (the server dedupes the lost response); a confirmed success clears it
 * and changed content gets its own fingerprint/key.
 */
export class CreateIdempotencyKeys {
  private readonly pending = new Map<string, string>();

  keyFor(fingerprint: string): string {
    const existing = this.pending.get(fingerprint);
    if (existing) return existing;
    const key = newIdempotencyKey();
    this.pending.set(fingerprint, key);
    return key;
  }

  resolve(fingerprint: string): void {
    this.pending.delete(fingerprint);
  }

  clear(): void {
    this.pending.clear();
  }
}

// ---------------------------------------------------------------- endpoints

export async function fetchKanbanBoards(client: KanbanClient): Promise<KanbanBoardsData> {
  const raw = await request<unknown>(client, `${KANBAN_API}/boards${query({ include_archived: 'false' })}`);
  return normalizeBoardsResponse(raw);
}

export async function fetchKanbanBoard(client: KanbanClient, board: string): Promise<KanbanBoardData> {
  const raw = await request<unknown>(
    client,
    `${KANBAN_API}/board${query({ board: board.trim() || undefined, include_archived: 'false' })}`,
  );
  return normalizeBoardResponse(raw);
}

export async function fetchKanbanAssignees(client: KanbanClient, board: string): Promise<KanbanAssignee[]> {
  const raw = await request<unknown>(client, `${KANBAN_API}/assignees${boardQuery(board)}`);
  return normalizeAssigneesResponse(raw);
}

export async function fetchKanbanProfiles(client: KanbanClient): Promise<KanbanProfile[]> {
  const raw = await request<unknown>(client, `${KANBAN_API}/profiles`);
  return normalizeProfilesResponse(raw);
}

export async function fetchKanbanTask(client: KanbanClient, board: string, taskId: string): Promise<KanbanTaskDetail> {
  const raw = await request<unknown>(
    client,
    `${KANBAN_API}/tasks/${encodeURIComponent(taskId)}${boardQuery(board)}`,
    undefined,
    { taskRoute: true },
  );
  return normalizeDetailResponse(raw);
}

export async function createKanbanTask(
  client: KanbanClient,
  board: string,
  input: KanbanCreateInput,
  idempotencyKey?: string,
): Promise<KanbanCreateResult> {
  const key = typeof idempotencyKey === 'string' && idempotencyKey.trim()
    ? idempotencyKey.trim()
    : newIdempotencyKey();
  const body = buildCreateTaskBody(input, key);
  const raw = await request<unknown>(client, `${KANBAN_API}/tasks${boardQuery(board)}`, jsonInit('POST', body));
  const task = normalizeTaskEnvelope(raw);
  const warning = isRecord(raw) && typeof raw.warning === 'string' && raw.warning ? raw.warning : null;
  return { task, warning };
}

export async function updateKanbanTask(
  client: KanbanClient,
  board: string,
  taskId: string,
  patch: KanbanTaskPatch,
  options: { currentStatus?: string } = {},
): Promise<KanbanTask> {
  assertKanbanPatch(patch, options.currentStatus);
  const body = buildTaskPatch(patch);
  const raw = await request<unknown>(
    client,
    `${KANBAN_API}/tasks/${encodeURIComponent(taskId)}${boardQuery(board)}`,
    jsonInit('PATCH', body),
    { taskRoute: true },
  );
  return normalizeTaskEnvelope(raw);
}

export async function deleteKanbanTask(client: KanbanClient, board: string, taskId: string): Promise<void> {
  const raw = await request<unknown>(
    client,
    `${KANBAN_API}/tasks/${encodeURIComponent(taskId)}${boardQuery(board)}`,
    { method: 'DELETE' },
    { taskRoute: true },
  );
  if (!isRecord(raw)) return invalidResponse();
}

export async function addKanbanComment(
  client: KanbanClient,
  board: string,
  taskId: string,
  input: { body: string; author?: string | null },
): Promise<void> {
  if (typeof input.body !== 'string' || !input.body.trim()) throw new KanbanValidationError('コメントを入力してください');
  const author = typeof input.author === 'string' ? input.author.trim() : '';
  const body: Record<string, unknown> = { body: input.body };
  if (author) body.author = author;
  const raw = await request<unknown>(
    client,
    `${KANBAN_API}/tasks/${encodeURIComponent(taskId)}/comments${boardQuery(board)}`,
    jsonInit('POST', body),
    { taskRoute: true },
  );
  if (!isRecord(raw)) return invalidResponse();
}
