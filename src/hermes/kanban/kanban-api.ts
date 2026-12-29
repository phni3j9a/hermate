// Kanban REST client over the app's authenticated HTTP layer (`HermesClient.requestJson`).
// Pure TS (no React Native imports), driven by a fake in `poc/test-kanban-api.ts`.
//
// Paths mirror `plugins/kanban/dashboard/plugin_api.py` mounted at `/api/plugins/kanban`.
// Board switching never calls the server-wide `/boards/{slug}/switch`; every request
// carries `?board=<slug>` (the selected board) instead.
import type { HermesClient } from '../transport/client';
import type { Download } from '../artifacts/download';
import { safeName, saveOnly } from '../artifacts/refs';
import { buildScheduleBlockReason } from './schedule';
import { canCommentAndRequeue } from './workflow';
import type {
  KanbanActiveWorkersResult, KanbanAssignee, KanbanAttachment, KanbanAttachmentDeleteResult,
  KanbanAttachmentUploadResult, KanbanAttachmentsResponse, KanbanBoard, KanbanBoardCreateResult,
  KanbanBoardDeleteResult, KanbanBoardMeta, KanbanBoardStats, KanbanBoardsResponse, KanbanBulkFailure,
  KanbanBulkItem, KanbanBulkResult, KanbanCommentResult, KanbanConfig, KanbanDecomposeResult, KanbanDeleted,
  KanbanDiagnosticsResult, KanbanDispatchResult, KanbanHomeChannel, KanbanHomeChannelsResponse,
  KanbanHomeSubscribeResult, KanbanLinkDeleteResult, KanbanLinkResult, KanbanModelProvider, KanbanOrchestration,
  KanbanProfile, KanbanProfileDescribeResult, KanbanProfileDescriptionResult, KanbanProject,
  KanbanReassignResult, KanbanReclaimResult, KanbanRun, KanbanRunInspect, KanbanRunTerminateResult,
  KanbanSpecifyResult, KanbanTask, KanbanTaskDetail, KanbanTaskEstimate, KanbanWorkerLog, KanbanWorkflow,
} from './types';

export type KanbanClient = Pick<HermesClient, 'getSnapshot' | 'requestJson'>
  & Partial<Pick<HermesClient, 'requestHttp'>>;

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

export type KanbanConflictReason =
  | 'parents' | 'unsatisfied-parents' | 'transition' | 'reassign-running'
  | 'reclaim-refused' | 'run-ended' | 'unknown';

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
 * - `cannot reassign <id>: currently running (claimed). …` (PATCH assignee)
 * - `cannot reassign <id>: unknown id, or still running (pass reclaim_first=true to release the claim first)`
 * - `cannot reclaim <id>: not in a claimable state (not running, or unknown id)`
 * - `run <id> already ended`
 * - `cannot terminate run <id>: task <task_id> is no longer in a reclaimable state`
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
  if (/^cannot reassign .*(?:currently running|still running)/.test(raw)) {
    return { raw, reason: 'reassign-running', blockers: [] };
  }
  if (/^cannot reclaim .*: not in a claimable state \(not running, or unknown id\)$/.test(raw)) {
    return { raw, reason: 'reclaim-refused', blockers: [] };
  }
  if (/^run \d+ already ended$/.test(raw)) return { raw, reason: 'run-ended', blockers: [] };
  if (/^cannot terminate run \d+: task .+ is no longer in a reclaimable state$/.test(raw)) {
    return { raw, reason: 'reclaim-refused', blockers: [] };
  }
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

export type KanbanLinkErrorReason = 'self' | 'cycle' | 'missing-task' | 'child-running' | 'duplicate' | 'unknown';

export interface KanbanLinkErrorCopy {
  reason: KanbanLinkErrorReason;
  message: string;
}

/** Map the server's link validation words (`kanban_db.link_tasks`) to a JA message + kind. */
export function parseLinkErrorDetail(detail: string): KanbanLinkErrorCopy | null {
  const raw = (detail ?? '').trim();
  if (!raw) return null;
  if (/^a task cannot depend on itself$/i.test(raw)) {
    return { reason: 'self', message: 'タスク自身を親または子には設定できません' };
  }
  if (/would create a cycle/i.test(raw)) {
    return { reason: 'cycle', message: '依存関係が循環するためリンクできません' };
  }
  const missing = /^unknown task\(s\):\s*([\s\S]+)$/i.exec(raw);
  if (missing) {
    return { reason: 'missing-task', message: `指定したタスクが見つかりません（${missing[1].trim()}）` };
  }
  if (/child is already running/i.test(raw)) {
    return { reason: 'child-running', message: '実行中のタスクには依存関係を追加できません' };
  }
  if (/already linked|already exists|duplicate link/i.test(raw)) {
    return { reason: 'duplicate', message: 'すでに同じ依存関係が設定されています' };
  }
  return null;
}

/** 400/409 dependency-edge refusal with a parsed reason and a ready-to-show JA message. */
export class KanbanLinkError extends KanbanError {
  readonly reason: KanbanLinkErrorReason;

  constructor(message: string, reason: KanbanLinkErrorReason, status = 400, detail?: string) {
    super(message, 'request', status, detail);
    this.name = 'KanbanLinkError';
    this.reason = reason;
  }
}

function toLinkError(e: unknown): KanbanError {
  const wrapped = e instanceof KanbanError ? e : toKanbanError(e);
  if (wrapped instanceof KanbanLinkError) return wrapped;
  if (wrapped.status === 400 || wrapped.status === 409) {
    const parsed = parseLinkErrorDetail(wrapped.detail ?? '');
    if (parsed) return new KanbanLinkError(parsed.message, parsed.reason, wrapped.status, wrapped.detail ?? wrapped.message);
  }
  return wrapped;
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

export interface CommentBody {
  body: string;
  author?: string;
}

/** POST /tasks/{id}/comments body; blank comments are refused before hitting the server. */
export function buildCommentBody(body: string, author?: string): CommentBody {
  const text = (body ?? '').trim();
  if (!text) throw new KanbanRequestError('コメントを入力してください', 400, 'body is required');
  const out: CommentBody = { body: text };
  const name = trimmed(author);
  if (name) out.author = name;
  return out;
}

export interface LinkBody {
  parent_id: string;
  child_id: string;
}

export function buildLinkBody(parentId: string, childId: string): LinkBody {
  const parent = (parentId ?? '').trim();
  const child = (childId ?? '').trim();
  if (!parent || !child) throw new KanbanRequestError('親タスクと子タスクを指定してください');
  return { parent_id: parent, child_id: child };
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

// ---------------------------------------------------------------- Phase 4 bodies

export interface CreateBoardBody {
  slug: string;
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  default_workdir?: string;
  project_id?: string;
  project_profile?: string;
}

/** Input for board creation (camelCase; maps to `CreateBoardBody`). */
export interface NewKanbanBoardInput {
  /** Lowercased/trimmed client-side; server normalization is 1-64 [a-z0-9-_], leading alnum. */
  slug: string;
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  /** Absolute directory on the server (omit for none). */
  defaultWorkdir?: string;
  /** Hermes project id or slug; a linked project's primary repo becomes the workdir. */
  projectId?: string;
  /** Agent whose projects.db holds `projectId` (omit for the requesting agent's store). */
  projectProfile?: string;
}

/** PATCH /boards/{slug} body (`RenameBoardBody`). `''` clears/restores defaults. */
export interface UpdateBoardBody {
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  default_workdir?: string;
  project_id?: string;
  project_profile?: string;
}

/** CamelCase board edit; `undefined` leaves a field unchanged, `''`/null clears where supported. */
export interface KanbanBoardPatch {
  /** `''` resets to the server's default display name. */
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  /** `''` or `null` clears; otherwise an absolute directory on the server. */
  defaultWorkdir?: string | null;
  /** Project id or slug; `''` or `null` clears the project scope. */
  projectId?: string | null;
  /** Owning agent for `projectId`; omit for the requesting agent's store. */
  projectProfile?: string | null;
}

/** POST /tasks/bulk body (all fields `BulkTaskBody` accepts; ids required). */
export interface BulkTaskBody {
  ids: string[];
  status?: string;
  /** `''` unassigns (same as omitted only when key is present; null = unchanged server-side). */
  assignee?: string;
  priority?: number;
  archive?: boolean;
  result?: string;
  summary?: string;
  metadata?: Record<string, unknown>;
  reclaim_first?: boolean;
  model_override?: string;
  provider_override?: string;
  clear_model_override?: boolean;
  reasoning_effort?: string;
  clear_reasoning_effort?: boolean;
}

/** CamelCase bulk patch; maps to `BulkTaskBody`. `null` clears overrides/assignee like `patchTask`. */
export interface KanbanBulkTaskPatch {
  status?: string;
  /** `null` or `''` unassigns (sent as `assignee: ''`). */
  assignee?: string | null;
  priority?: number;
  archive?: boolean;
  result?: string;
  summary?: string;
  metadata?: Record<string, unknown>;
  /** Release running claims before reassigning (Desktop defaults false for bulk). */
  reclaimFirst?: boolean;
  modelOverride?: string | null;
  providerOverride?: string | null;
  clearModelOverride?: boolean;
  reasoningEffort?: string | null;
  clearReasoningEffort?: boolean;
}

/** PUT /orchestration partial patch; omitted = unchanged, `''` clears a profile override. */
export interface KanbanOrchestrationPatch {
  orchestrator_profile?: string;
  default_assignee?: string;
  auto_decompose?: boolean;
  auto_promote_children?: boolean;
}

export interface OrchestrationSettingsBody {
  orchestrator_profile?: string;
  default_assignee?: string;
  auto_decompose?: boolean;
  auto_promote_children?: boolean;
}

export interface ProfileDescriptionBody {
  description: string;
}

export interface DescribeAutoBody {
  overwrite: boolean;
}

const BOARD_SLUG_RE = /^[a-z0-9][a-z0-9\-_]{0,63}$/;
const PROFILE_NAME_RE = /^[a-z0-9][a-z0-9\-_]{0,63}$/;

function normalizeBoardSlug(raw: string): string {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) {
    throw new KanbanRequestError('ボードの slug を入力してください', 400, 'board slug is required');
  }
  if (!BOARD_SLUG_RE.test(value)) {
    throw new KanbanRequestError(
      'ボード slug は半角英小文字・数字・ハイフン・アンダースコアで 1〜64 文字にしてください（先頭は英数字）',
      400,
      `invalid board slug '${raw}': must be 1-64 chars, lowercase alphanumerics / hyphens / underscores, not starting with '-' or '_'`,
    );
  }
  return value;
}

function normalizeProfileTarget(raw: string): string {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) throw new KanbanRequestError('エージェント名を指定してください', 400, 'profile name cannot be empty');
  // Server `get_profile_dir` rejects non-ids, but the PATCH handler wraps that as a 500;
  // refuse before any request (also keeps `..` out of the request path).
  if (!PROFILE_NAME_RE.test(value)) {
    throw new KanbanRequestError('エージェント名の形式が不正です', 400, 'invalid profile name');
  }
  return value;
}

function checkedWorkdir(raw: string): string {
  const value = raw.trim();
  if (value && !value.startsWith('/') && !value.startsWith('~')) {
    // Server `_validate_workdir`: Path(raw).expanduser().is_absolute().
    throw new KanbanRequestError('作業ディレクトリは絶対パスで指定してください', 400, 'Project directory must be an absolute path.');
  }
  return value;
}

/** `POST /boards` body builder. */
export function buildCreateBoardBody(input: NewKanbanBoardInput): CreateBoardBody {
  const slug = normalizeBoardSlug(input?.slug ?? '');
  const body: CreateBoardBody = { slug };
  const name = trimmed(input.name);
  if (name) body.name = name;
  const description = input.description === undefined ? undefined : input.description.trim();
  if (description) body.description = description;
  const icon = input.icon === undefined ? undefined : input.icon.trim();
  if (icon) body.icon = icon;
  const color = input.color === undefined ? undefined : input.color.trim();
  if (color) body.color = color;
  const workdir = input.defaultWorkdir === undefined ? undefined : checkedWorkdir(input.defaultWorkdir);
  if (workdir) body.default_workdir = workdir;
  const projectId = trimmed(input.projectId);
  if (projectId) {
    body.project_id = projectId;
    const profile = trimmed(input.projectProfile);
    if (profile) body.project_profile = profile;
  }
  return body;
}

/** `PATCH /boards/{slug}` body builder. */
export function buildUpdateBoardBody(patch: KanbanBoardPatch): UpdateBoardBody {
  const body: UpdateBoardBody = {};
  if (patch.name !== undefined && patch.name !== null) body.name = patch.name.trim();
  if (patch.description !== undefined && patch.description !== null) body.description = patch.description.trim();
  if (patch.icon !== undefined && patch.icon !== null) body.icon = patch.icon.trim();
  if (patch.color !== undefined && patch.color !== null) body.color = patch.color.trim();
  if (patch.defaultWorkdir !== undefined) {
    body.default_workdir = patch.defaultWorkdir === null ? '' : checkedWorkdir(patch.defaultWorkdir);
  }
  if (patch.projectId !== undefined) {
    const projectId = patch.projectId === null ? '' : patch.projectId.trim();
    body.project_id = projectId;
    if (projectId) {
      const profile = trimmed(patch.projectProfile ?? undefined);
      if (profile) body.project_profile = profile;
    }
  }
  return body;
}

/** `POST /tasks/bulk` body builder; blank ids are dropped and duplicates removed. */
export function buildBulkTaskBody(ids: string[], patch: KanbanBulkTaskPatch = {}): BulkTaskBody {
  const cleanIds = [...new Set((ids ?? []).map((id) => String(id ?? '').trim()).filter(Boolean))];
  if (!cleanIds.length) {
    throw new KanbanRequestError('一括操作の対象タスクを選択してください', 400, 'ids is required');
  }
  const body: BulkTaskBody = { ids: cleanIds };
  if (patch.status !== undefined) body.status = patch.status;
  if (patch.assignee !== undefined) {
    body.assignee = patch.assignee === null ? '' : patch.assignee.trim();
  }
  if (patch.priority !== undefined) body.priority = Math.trunc(patch.priority);
  if (patch.archive !== undefined) body.archive = patch.archive === true;
  if (patch.result !== undefined) body.result = patch.result;
  if (patch.summary !== undefined) body.summary = patch.summary;
  if (patch.metadata !== undefined) body.metadata = patch.metadata;
  if (patch.reclaimFirst !== undefined) body.reclaim_first = patch.reclaimFirst === true;

  const modelRaw = patch.modelOverride;
  const model = modelRaw === undefined || modelRaw === null ? undefined : modelRaw.trim();
  const providerRaw = patch.providerOverride;
  const provider = providerRaw === undefined || providerRaw === null ? undefined : providerRaw.trim();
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

/** `PUT /orchestration` body builder; undefined fields omitted, `''` clears a profile override. */
export function buildOrchestrationBody(patch: KanbanOrchestrationPatch): OrchestrationSettingsBody {
  const body: OrchestrationSettingsBody = {};
  if (patch.orchestrator_profile !== undefined) body.orchestrator_profile = patch.orchestrator_profile.trim();
  if (patch.default_assignee !== undefined) body.default_assignee = patch.default_assignee.trim();
  if (patch.auto_decompose !== undefined) body.auto_decompose = patch.auto_decompose === true;
  if (patch.auto_promote_children !== undefined) body.auto_promote_children = patch.auto_promote_children === true;
  return body;
}

/** `PATCH /profiles/{name}` body builder. */
export function buildProfileDescriptionBody(description: string): ProfileDescriptionBody {
  return { description: (description ?? '').trim() };
}

/** `POST /profiles/{name}/describe-auto` body builder (Desktop sends overwrite true). */
export function buildDescribeAutoBody(options: { overwrite?: boolean } = {}): DescribeAutoBody {
  return { overwrite: options.overwrite !== false };
}

const stripPyQuotes = (value: string): string => {
  const s = value.trim();
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
    return unescapePy(s.slice(1, -1));
  }
  return s;
};

function rewriteRequestError(e: unknown, rewrite: (err: KanbanRequestError) => string | null): KanbanError {
  const err = toKanbanError(e);
  if (err instanceof KanbanRequestError) {
    const message = rewrite(err);
    if (message) return new KanbanRequestError(message, err.status, err.detail);
  }
  return err;
}

function boardErrorMessage(err: KanbanRequestError): string | null {
  const detail = (err.detail ?? '').trim();
  if (detail === "the 'default' board cannot be removed") return 'default ボードは削除・アーカイブできません';
  if (detail === 'board slug is required') return 'ボードの slug を入力してください';
  if (detail.startsWith('invalid board slug ')) {
    return 'ボード slug は半角英小文字・数字・ハイフン・アンダースコアで 1〜64 文字にしてください（先頭は英数字）';
  }
  if (/^board .+ does not exist$/.test(detail)) return 'ボードが見つかりません';
  if (/^board .+ is archived$/.test(detail)) return 'アーカイブ済みのボードは操作できません';
  if (/^project .+ does not exist$/.test(detail)) return '指定したプロジェクトが見つかりません';
  if (detail === 'Project directory must be an absolute path.') {
    return '作業ディレクトリは絶対パスで指定してください';
  }
  if (detail === 'Project directory must be an existing directory.') {
    return '作業ディレクトリがサーバー上に存在しません';
  }
  return null;
}

function profileErrorMessage(err: KanbanRequestError): string | null {
  const detail = (err.detail ?? '').trim();
  const missing = /^profile (.+?) (?:does not exist|not found)$/.exec(detail);
  if (missing) return `エージェントが見つかりません（${stripPyQuotes(missing[1] ?? '')}）`;
  return null;
}

function homeChannelErrorMessage(err: KanbanRequestError): string | null {
  const detail = (err.detail ?? '').trim();
  const missing = /^No home channel configured for platform (.+?)\./.exec(detail);
  if (missing) return `通知先のホームチャネルが設定されていません（${stripPyQuotes(missing[1] ?? '')}）`;
  const task = /^task (\S+) not found$/.exec(detail);
  if (task) return `タスクが見つかりません（${task[1]}）`;
  return null;
}

function bulkErrorMessage(err: KanbanRequestError): string | null {
  if ((err.detail ?? '').trim() === 'ids is required') return '一括操作の対象タスクを選択してください';
  return null;
}

// ---------------------------------------------------------------- attachments

/** Server cap (`KANBAN_ATTACHMENT_MAX_BYTES` in `kanban_db.py`): 25 MB. */
export const KANBAN_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const KANBAN_ATTACHMENT_TOO_LARGE_MESSAGE =
  `添付ファイルが大きすぎます（${KANBAN_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB まで）`;

export type KanbanAttachmentBytesInput = ArrayBuffer | ArrayBufferView | Uint8Array;
export type KanbanAttachmentBytes = KanbanAttachmentBytesInput
  | (() => KanbanAttachmentBytesInput | Promise<KanbanAttachmentBytesInput>);

export interface KanbanAttachmentUpload {
  filename: string;
  contentType?: string;
  /** Raw bytes, or a lazy reader such as `() => new File(uri).bytes()`. */
  bytes: KanbanAttachmentBytes;
  /** Loopback attribution only; a verified login overrides it server-side. */
  uploadedBy?: string;
}

/** Minimal attachment descriptor needed by `fetchKanbanAttachment` (a full `KanbanAttachment` fits). */
export interface KanbanAttachmentRef {
  id: number;
  filename: string;
  content_type?: string | null;
  size?: number;
}

async function resolveAttachmentBytes(input: KanbanAttachmentBytes): Promise<Uint8Array<ArrayBuffer>> {
  const raw = typeof input === 'function' ? await input() : input;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw.slice(0));
  if (ArrayBuffer.isView(raw)) {
    const copy = new Uint8Array(raw.byteLength);
    copy.set(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    return copy;
  }
  throw new TypeError('attachment bytes must be binary data');
}

/** Browser-style multipart quoted-string escaping: keep UTF-8 raw, encode only delimiters. */
function escapeMultipartFilename(name: string): string {
  return name.replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(/"/g, '%22');
}

function multipartBoundary(): string {
  const random = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `----HermateKanban${random.replace(/[^a-zA-Z0-9]/g, '')}`;
}

export interface KanbanMultipartFile {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
  boundary: string;
}

/**
 * Serialize the `file` field (and optional `uploaded_by`) as a raw
 * multipart/form-data body. Expo's FormData converter percent-encodes
 * `filename`, and Starlette/python-multipart does not decode it, so device
 * uploads would store `%E3%83%A1...` instead of the real UTF-8 name. Building
 * the bytes like a browser keeps non-ASCII filenames intact.
 */
export function buildAttachmentMultipart(
  filename: string,
  contentType: string,
  bytes: Uint8Array,
  uploadedBy?: string,
  boundary = multipartBoundary(),
): KanbanMultipartFile {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const pushText = (value: string) => { chunks.push(encoder.encode(value)); };
  const safeType = contentType.replace(/[\r\n]/g, '').trim() || 'application/octet-stream';
  pushText(`--${boundary}\r\n`);
  pushText(`Content-Disposition: form-data; name="file"; filename="${escapeMultipartFilename(filename)}"\r\n`);
  pushText(`Content-Type: ${safeType}\r\n\r\n`);
  chunks.push(bytes);
  pushText('\r\n');
  if (uploadedBy) {
    pushText(`--${boundary}\r\n`);
    pushText('Content-Disposition: form-data; name="uploaded_by"\r\n\r\n');
    pushText(uploadedBy);
    pushText('\r\n');
  }
  pushText(`--${boundary}--\r\n`);
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}`, boundary };
}

function toAttachmentWriteError(e: unknown): KanbanError {
  const err = toKanbanError(e);
  if (err instanceof KanbanRequestError) {
    if (err.status === 413) return new KanbanRequestError(KANBAN_ATTACHMENT_TOO_LARGE_MESSAGE, 413, err.detail);
    if (err.status === 400 && /invalid attachment filename/i.test(err.detail ?? '')) {
      return new KanbanRequestError('添付ファイル名が不正です', 400, err.detail);
    }
  }
  return err;
}

async function readBoundedBytes(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new KanbanRequestError(KANBAN_ATTACHMENT_TOO_LARGE_MESSAGE, 413);
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw tooLarge();
  const reader = response.body?.getReader?.();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > limit) throw tooLarge();
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      size += value.byteLength;
      if (size > limit) throw tooLarge();
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Authenticated `GET /attachments/{id}` download into memory. The result has
 * the same shape as `src/hermes/artifacts/download.ts`'s `Download`, so the UI
 * can pass it to `cacheDownload` + `openExternal` / `saveLocal`
 * (`src/features/artifacts/files.ts`).
 */
export async function fetchKanbanAttachment(
  client: Pick<HermesClient, 'getSnapshot'> & Partial<Pick<HermesClient, 'requestHttp'>>,
  board: string | null | undefined,
  attachment: KanbanAttachmentRef,
  opts: { signal?: AbortSignal } = {},
): Promise<Download> {
  if (client.getSnapshot().devAttach) throw new KanbanUnsupported('この接続ではファイルを取得できません');
  const requestHttp = client.requestHttp;
  if (typeof requestHttp !== 'function') throw new KanbanRequestError('この接続ではファイルを取得できません');
  const path = boardPath(`${KANBAN_BASE}/attachments/${encodeURIComponent(String(attachment.id))}`, board);
  let response: Response;
  try {
    response = await requestHttp.call(client, path, opts.signal ? { signal: opts.signal } : undefined);
  } catch (e) {
    const err = toKanbanError(e);
    if (err instanceof KanbanRequestError && err.status === 404) {
      throw new KanbanRequestError('添付ファイルが見つかりません', 404, err.detail);
    }
    throw err;
  }
  const bytes = await readBoundedBytes(response, KANBAN_ATTACHMENT_MAX_BYTES);
  const name = safeName((attachment.filename ?? '').trim() || 'file');
  const headerMime = (response.headers.get('content-type') ?? '').split(';', 1)[0]?.trim().toLowerCase();
  const declaredMime = (attachment.content_type ?? '').split(';', 1)[0]?.trim().toLowerCase();
  const mime = headerMime || declaredMime || 'application/octet-stream';
  return { bytes, name, mime, size: bytes.byteLength, saveOnly: saveOnly({ name, mime }) };
}

// ---------------------------------------------------------------- plugin socket ticket / events URL

export const KANBAN_PLUGIN_ID = 'kanban';
export const KANBAN_WS_PROTOCOL = 'hermes-plugin-v1';
export const KANBAN_WS_TICKET_PREFIX = 'hermes-plugin-ticket.';
export const KANBAN_EVENTS_PATH = '/api/plugins/kanban/events';
/** Same-origin plugin ticket mint (`POST`, no profile = the connection's active profile). */
export const KANBAN_SOCKET_TICKET_PATH = '/api/webapp/socket-ticket?socket=plugin&plugin=kanban';

/** WebSocket URL for the board event stream: `ws(s)://<origin>/api/plugins/kanban/events?board=..&since=..`. */
export function kanbanEventsUrl(origin: string, board?: string | null, since?: number | null): string {
  const raw = (origin ?? '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('origin is required');
  const normalized = /^wss?:\/\//i.test(raw)
    ? raw
    : /^https?:\/\//i.test(raw) ? raw.replace(/^http/i, 'ws') : `wss://${raw}`;
  const url = new URL(normalized);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${KANBAN_EVENTS_PATH}`;
  url.hash = '';
  const params = new URLSearchParams();
  const slug = (board ?? '').trim();
  if (slug) params.set('board', slug);
  if (since !== undefined && since !== null && Number.isFinite(since)) {
    params.set('since', String(Math.max(0, Math.trunc(since))));
  }
  url.search = params.toString();
  return url.toString();
}

export function kanbanTicketProtocols(ticket: string): string[] {
  const value = (ticket ?? '').trim();
  if (!value) throw new Error('ticket is required');
  return [KANBAN_WS_PROTOCOL, `${KANBAN_WS_TICKET_PREFIX}${value}`];
}

/** Ticket refusals that mean "this gateway cannot open plugin sockets" (stay on REST polling). */
export function isKanbanTicketUnsupportedError(error: unknown): boolean {
  if (error instanceof KanbanReadOnly || error instanceof KanbanUnsupported) return true;
  const rec = (typeof error === 'object' && error ? error : {}) as { status?: unknown; message?: unknown };
  if (rec.status === 400 || rec.status === 401 || rec.status === 403 || rec.status === 404 || rec.status === 405) return true;
  const message = typeof rec.message === 'string' ? rec.message : String(error ?? '');
  return /test authority required|no http session|needs an http session|デモモードでは利用できません|unsupported|not supported/i.test(message);
}

/**
 * Mint a single-use plugin socket ticket through the normal authenticated HTTP
 * path (`HermesClient.requestHttp`). Returns `null` when the gateway, the
 * offline demo, or the TEST_PROFILE_ONLY write guard refuses the ticket — the
 * events controller then falls back to REST polling without weakening the guard.
 */
export async function mintKanbanPluginTicket(
  client: Pick<HermesClient, 'getSnapshot'> & Partial<Pick<HermesClient, 'requestHttp'>>,
): Promise<string | null> {
  const snap = client.getSnapshot();
  if (snap.demo || snap.devAttach) return null;
  const requestHttp = client.requestHttp;
  if (typeof requestHttp !== 'function') return null;
  let response: Response;
  try {
    response = await requestHttp.call(client, KANBAN_SOCKET_TICKET_PATH, { method: 'POST' });
  } catch (e) {
    if (isKanbanTicketUnsupportedError(e)) return null;
    throw toKanbanError(e);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object') return null;
  const rec = payload as { ticket?: unknown; plugin?: unknown };
  if (typeof rec.plugin === 'string' && rec.plugin !== KANBAN_PLUGIN_ID) return null;
  const ticket = typeof rec.ticket === 'string' ? rec.ticket.trim() : '';
  return ticket || null;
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

/**
 * Auxiliary-model endpoints (specify / decompose / estimate / describe-auto)
 * legitimately hold the HTTP response far longer than the transport's 10 s
 * default. Hermes server-side model timeouts are 120 s (specify), 180 s
 * (decompose), 60 s (estimate) and 60 s (profile describe-auto); a caller-
 * provided `signal` replaces `withTimeout`'s default, so each call gets its
 * own AbortController deadline a little above the server's.
 */
export const KANBAN_AUX_TIMEOUT_GRACE_MS = 15_000;
export const KANBAN_SPECIFY_TIMEOUT_MS = 120_000 + KANBAN_AUX_TIMEOUT_GRACE_MS;
export const KANBAN_DECOMPOSE_TIMEOUT_MS = 180_000 + KANBAN_AUX_TIMEOUT_GRACE_MS;
export const KANBAN_ESTIMATE_TIMEOUT_MS = 60_000 + KANBAN_AUX_TIMEOUT_GRACE_MS;
export const KANBAN_DESCRIBE_AUTO_TIMEOUT_MS = 60_000 + KANBAN_AUX_TIMEOUT_GRACE_MS;

/**
 * Bulk ops run per id server-side and may wait ~5 s per running task
 * (reclaim/archive), so the deadline scales with the number of unique ids.
 */
export const KANBAN_BULK_BASE_TIMEOUT_MS = 10_000;
export const KANBAN_BULK_PER_ID_TIMEOUT_MS = 6_000;
export const KANBAN_BULK_MAX_TIMEOUT_MS = 120_000;

export function kanbanBulkTimeoutMs(idCount: number): number {
  const count = typeof idCount === 'number' && Number.isFinite(idCount) ? Math.max(0, Math.trunc(idCount)) : 0;
  return Math.min(KANBAN_BULK_MAX_TIMEOUT_MS, KANBAN_BULK_BASE_TIMEOUT_MS + count * KANBAN_BULK_PER_ID_TIMEOUT_MS);
}

async function requestWithDeadline<T>(
  client: KanbanClient,
  board: string | null | undefined,
  path: string,
  init: RequestInit,
  timeoutMs: number,
  label: string,
  timeoutMessage?: string,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const timeoutError = () => new KanbanRequestError(
    timeoutMessage ?? `補助モデルの応答がタイムアウトしました（${label}）。しばらく待ってから再試行してください`,
    undefined,
    'timeout',
  );
  try {
    const result = await request<T>(client, board, path, { ...init, signal: controller.signal });
    if (timedOut) throw timeoutError();
    return result;
  } catch (e) {
    if (timedOut) throw timeoutError();
    throw e;
  } finally {
    clearTimeout(timer);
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

/**
 * Endpoints whose successful response schedules the same 400 ms debounced
 * `POST /dispatch` nudge as Desktop's `nudged(...)` writes. The client methods
 * (`terminateRun`, `reclaimTask`, `reassignTask`, `specifyTask`,
 * `decomposeTask`, `bulkTasks`) already fire it after a successful state
 * change; `bulkTasks` nudges only when at least one id succeeded. The UI
 * only needs to refetch task/board state. `specifyTask`/`decomposeTask` never
 * nudge when the server answers `{ok: false}`. Estimates, reads and board /
 * orchestration / profile writes never nudge.
 */
export const KANBAN_DISPATCH_NUDGED_ENDPOINTS = [
  'POST /runs/{id}/terminate',
  'POST /tasks/{id}/reclaim',
  'POST /tasks/{id}/reassign',
  'POST /tasks/{id}/specify',
  'POST /tasks/{id}/decompose',
  'POST /tasks/bulk',
] as const;

export type KanbanDispatchNudgedEndpoint = (typeof KANBAN_DISPATCH_NUDGED_ENDPOINTS)[number];

/** Desktop drawer fetches `GET /tasks/{id}/log?tail=16384` (last 16 KiB). */
export const KANBAN_LOG_TAIL_BYTES = 16 * 1024;
/** Server `tail` query limit (`plugin_api.get_task_log`: ge=1, le=2_000_000). */
export const KANBAN_LOG_TAIL_MAX_BYTES = 2_000_000;
/** Desktop polls the worker log every 3 s while the task is running, else every 15 s. */
export const KANBAN_LOG_POLL_RUNNING_MS = 3_000;
export const KANBAN_LOG_POLL_IDLE_MS = 15_000;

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

export interface KanbanCommentRequeueResult {
  /** The comment POST succeeded; a failed status move leaves it posted. */
  commentPosted: true;
  /** Task after the move to `ready` succeeded. */
  task?: KanbanTask;
  /** Status move error (e.g. 409 blockers); comment stays posted. */
  error?: KanbanError;
  /** Retry just the status move when `error` is set. */
  retry?: () => Promise<KanbanTask>;
}

export interface KanbanApi {
  /** Currently selected board slug ('' = server's active board). */
  board(): string;
  /** `GET /boards` — metadata list + active slug; `includeArchived` maps `?include_archived=true`. */
  fetchBoards(options?: { includeArchived?: boolean }): Promise<KanbanBoardsResponse>;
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
  /** Post a comment on a task; blank bodies are refused client-side. */
  addComment(id: string, body: string, opts?: { author?: string }): Promise<KanbanCommentResult>;
  /** Add a dependency edge `parent -> child`; nudges the dispatcher on success. */
  addLink(parentId: string, childId: string): Promise<KanbanLinkResult>;
  /** Remove a dependency edge; nudges the dispatcher on success. */
  removeLink(parentId: string, childId: string): Promise<KanbanLinkDeleteResult>;
  /** List a task's attachments (`GET /tasks/{id}/attachments`). */
  fetchAttachments(taskId: string): Promise<KanbanAttachment[]>;
  /** Multipart upload under the server's `file` field. */
  uploadAttachment(taskId: string, upload: KanbanAttachmentUpload): Promise<KanbanAttachment>;
  /** Authenticated download to bytes (pass to artifacts `cacheDownload` / view / save). */
  downloadAttachment(attachment: KanbanAttachmentRef, opts?: { signal?: AbortSignal }): Promise<Download>;
  deleteAttachment(attachmentId: number): Promise<KanbanAttachmentDeleteResult>;
  /**
   * Post a comment then move the task back to `ready` (PATCH + debounced
   * dispatch). Pass `status` so non-requeueable states (notably `running`,
   * which needs Phase 3 reclaim) are refused before posting.
   */
  commentAndRequeue(id: string, body: string, opts?: { status?: string | null }): Promise<KanbanCommentRequeueResult>;
  dispatch(options?: { dryRun?: boolean; max?: number }): Promise<KanbanDispatchResult>;
  /** `GET /diagnostics` — active distress signals grouped per task (optional `severity` filter). */
  fetchDiagnostics(options?: { severity?: string }): Promise<KanbanDiagnosticsResult>;
  /** `GET /workers/active` — running cards with a recorded worker and their heartbeat. */
  fetchActiveWorkers(): Promise<KanbanActiveWorkersResult>;
  /** `GET /runs/{id}` — one attempt row (`{run}` envelope unwrapped, 404 -> request error). */
  fetchRun(runId: number): Promise<KanbanRun>;
  /** `GET /runs/{id}/inspect` — live psutil stats or `{alive: false, reason}`. */
  inspectRun(runId: number): Promise<KanbanRunInspect>;
  /** `POST /runs/{id}/terminate` — reclaims the run's task; nudges dispatcher on success. */
  terminateRun(runId: number, options?: { reason?: string }): Promise<KanbanRunTerminateResult>;
  /** `POST /tasks/{id}/reclaim` — release a claim now; nudges dispatcher on success. */
  reclaimTask(id: string, options?: { reason?: string }): Promise<KanbanReclaimResult>;
  /** `POST /tasks/{id}/specify` — auxiliary LLM; non-OK is 200 `{ok:false}`; nudges only when ok. */
  specifyTask(id: string, options?: { author?: string }): Promise<KanbanSpecifyResult>;
  /**
   * `POST /tasks/{id}/reassign`. Defaults to `reclaim_first: true` like
   * Desktop's `reassignTask` (click-to-reassign also releases a running worker);
   * pass `{ reclaimFirst: false }` for the server's raw default. Nudges on success.
   */
  reassignTask(id: string, profile: string | null | undefined, options?: { reclaimFirst?: boolean; reason?: string }): Promise<KanbanReassignResult>;
  /** `POST /tasks/{id}/decompose` — auxiliary LLM fan-out; nudges only when ok. */
  decomposeTask(id: string, options?: { author?: string }): Promise<KanbanDecomposeResult>;
  /** `GET /tasks/{id}/log` — worker stdout/stderr tail (defaults to Desktop's 16 KiB `tail`). */
  fetchTaskLog(id: string, options?: { tail?: number }): Promise<KanbanWorkerLog>;
  /** `POST /tasks/{id}/estimate` — auxiliary-model estimate for an existing task (explicit action only). */
  estimateTask(id: string): Promise<KanbanTaskEstimate>;
  /** `POST /estimate` — pre-creation estimate from title/body (no board query; explicit action only). */
  estimateNewTask(title: string, body?: string): Promise<KanbanTaskEstimate>;
  /** Flush any pending debounced dispatch immediately (unmount / client swap). */
  dispose(): void;

  // ---- Phase 4: board CRUD, bulk, config, home subscription, stats, orchestration/description

  /** `POST /boards` (no `?board=` query) — create/update board metadata; returns annotated board + current. */
  createBoard(input: NewKanbanBoardInput): Promise<KanbanBoardCreateResult>;
  /** `PATCH /boards/{slug}` (no `?board=`) — edit metadata, default workdir, project link; returns annotated board. */
  updateBoard(slug: string, patch: KanbanBoardPatch): Promise<KanbanBoardMeta>;
  /**
   * `DELETE /boards/{slug}` (no `?board=`): archives by default (recoverable tombstone),
   * hard-deletes the board directory with `{ hardDelete: true }` (`?delete=true`).
   * Refuses `default` client-side; archived boards are excluded from `GET /boards`.
   */
  deleteBoard(slug: string, options?: { hardDelete?: boolean }): Promise<KanbanBoardDeleteResult>;
  /** `POST /tasks/bulk?board=<slug>` — per-id results + structured ok/failed summary; nudges when any id ok.
   * Own deadline scaled by id count (server may wait ~5 s per running task). */
  bulkTasks(ids: string[], patch?: KanbanBulkTaskPatch): Promise<KanbanBulkResult>;
  /** `GET /config` (no board query) — dashboard preferences (`default_tenant`, lanes, markdown...). */
  fetchConfig(): Promise<KanbanConfig>;
  /** `GET /home-channels` — configured platforms; pass `taskId` to read per-task `subscribed` state. */
  fetchHomeChannels(options?: { taskId?: string }): Promise<KanbanHomeChannel[]>;
  /** `POST /tasks/{id}/home-subscribe/{platform}?board=` — subscribe a task to a platform home channel. */
  subscribeHomeChannel(taskId: string, platform: string): Promise<KanbanHomeSubscribeResult>;
  /** `DELETE /tasks/{id}/home-subscribe/{platform}?board=` — idempotently remove that subscription. */
  unsubscribeHomeChannel(taskId: string, platform: string): Promise<KanbanHomeSubscribeResult>;
  /** `GET /stats?board=` — per-status / per-assignee counts and oldest-ready age. */
  fetchStats(): Promise<KanbanBoardStats>;
  /** `PUT /orchestration` (partial, no board query) — empty profile string clears; returns resolved state. */
  saveOrchestration(patch: KanbanOrchestrationPatch): Promise<KanbanOrchestration>;
  /** `PATCH /profiles/{name}` — set (empty clears) a profile's Kanban description; marks `description_auto: false`. */
  updateProfileDescription(profile: string, description: string): Promise<KanbanProfileDescriptionResult>;
  /**
   * `POST /profiles/{name}/describe-auto` — auxiliary-model description (explicit action only,
   * own 75 s deadline). Defaults `overwrite: true` like Desktop; non-OK is a 200 `{ok:false}`.
   */
  describeProfileAuto(profile: string, options?: { overwrite?: boolean }): Promise<KanbanProfileDescribeResult>;
}

const emptyList = <T>(raw: unknown): T[] => (Array.isArray(raw) ? raw as T[] : []);

function runPathId(runId: number): string {
  if (!Number.isFinite(runId)) throw new KanbanRequestError('実行 ID が不正です');
  return encodeURIComponent(String(Math.trunc(runId)));
}

const reasonBody = (reason: string | undefined): { reason?: string } => {
  const value = trimmed(reason);
  return value ? { reason: value } : {};
};

const authorBody = (author: string | undefined): { author?: string } => {
  const value = trimmed(author);
  return value ? { author: value } : {};
};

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

  const patchOnBoard = async (board: string, id: string, body: UpdateTaskBody): Promise<KanbanTask> => {
    const res = await request<{ task: KanbanTask | null }>(
      client, board, `/tasks/${encodeURIComponent(id)}`, jsonInit('PATCH', body),
    );
    if (!res || !res.task) throw new KanbanRequestError('task not found', 404, 'task not found');
    nudge(board);
    return res.task;
  };

  const patchTask = async (id: string, patch: KanbanTaskPatch): Promise<KanbanTask> => {
    const board = boardOf();
    return patchOnBoard(board, id, buildPatchBody(patch));
  };

  const addComment = async (id: string, body: string, opts: { author?: string } = {}): Promise<KanbanCommentResult> => {
    const board = boardOf();
    const payload = buildCommentBody(body, opts.author);
    return request<KanbanCommentResult>(
      client, board, `/tasks/${encodeURIComponent(id)}/comments`, jsonInit('POST', payload),
    );
  };

  const addLink = async (parentId: string, childId: string): Promise<KanbanLinkResult> => {
    const board = boardOf();
    const body = buildLinkBody(parentId, childId);
    try {
      const res = await request<KanbanLinkResult>(client, board, '/links', jsonInit('POST', body));
      nudge(board);
      return { ok: true, gated: res?.gated === true };
    } catch (e) {
      throw toLinkError(e);
    }
  };

  const removeLink = async (parentId: string, childId: string): Promise<KanbanLinkDeleteResult> => {
    const board = boardOf();
    const body = buildLinkBody(parentId, childId);
    let res: KanbanLinkDeleteResult;
    try {
      res = await request<KanbanLinkDeleteResult>(client, board, '/links', { method: 'DELETE' }, {
        query: { parent_id: body.parent_id, child_id: body.child_id },
      });
    } catch (e) {
      throw toLinkError(e);
    }
    nudge(board);
    return { ok: res?.ok === true };
  };

  return {
    board: boardOf,
    fetchBoards: (opts = {}) => request<KanbanBoardsResponse>(
      client, boardOf(), '/boards', undefined, {
        query: opts.includeArchived ? { include_archived: 'true' } : undefined,
        unsupportedOn404: true,
      },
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
    addComment,
    addLink,
    removeLink,
    fetchAttachments: async (taskId: string) => {
      const res = await request<KanbanAttachmentsResponse>(
        client, boardOf(), `/tasks/${encodeURIComponent(taskId)}/attachments`,
      );
      return emptyList<KanbanAttachment>(res?.attachments);
    },
    uploadAttachment: async (taskId: string, upload: KanbanAttachmentUpload) => {
      const board = boardOf();
      const filename = (upload?.filename ?? '').trim();
      if (!filename) throw new KanbanRequestError('添付ファイル名がありません', 400);
      const contentType = trimmed(upload.contentType) ?? 'application/octet-stream';
      const bytes = await resolveAttachmentBytes(upload.bytes);
      if (bytes.byteLength > KANBAN_ATTACHMENT_MAX_BYTES) {
        throw new KanbanRequestError(KANBAN_ATTACHMENT_TOO_LARGE_MESSAGE, 413);
      }
      const uploadedBy = trimmed(upload.uploadedBy);
      const multipart = buildAttachmentMultipart(filename, contentType, bytes, uploadedBy);
      let res: KanbanAttachmentUploadResult;
      try {
        res = await request<KanbanAttachmentUploadResult>(
          client, board, `/tasks/${encodeURIComponent(taskId)}/attachments`,
          {
            method: 'POST',
            headers: { 'Content-Type': multipart.contentType },
            body: multipart.body,
          },
        );
      } catch (e) {
        throw toAttachmentWriteError(e);
      }
      if (!res || !res.attachment) throw new KanbanRequestError('添付ファイルを登録できませんでした');
      return res.attachment;
    },
    downloadAttachment: async (attachment, opts = {}) => {
      const board = boardOf();
      return fetchKanbanAttachment(client, board, attachment, opts);
    },
    deleteAttachment: async (attachmentId: number) => {
      if (!Number.isFinite(attachmentId)) throw new KanbanRequestError('添付ファイル ID が不正です');
      const board = boardOf();
      return request<KanbanAttachmentDeleteResult>(
        client, board, `/attachments/${encodeURIComponent(String(Math.trunc(attachmentId)))}`, { method: 'DELETE' },
      );
    },
    commentAndRequeue: async (id, body, opts = {}) => {
      const board = boardOf();
      const status = opts.status;
      if (status !== undefined && status !== null && !canCommentAndRequeue(status)) {
        throw new KanbanRequestError(
          status.trim() === 'running'
            ? '実行中のタスクは開始待ちに戻せません（ワーカーの再実行は未対応です）'
            : 'この状態のタスクは開始待ちに戻せません',
          400,
        );
      }
      const payload = buildCommentBody(body);
      await request<KanbanCommentResult>(
        client, board, `/tasks/${encodeURIComponent(id)}/comments`, jsonInit('POST', payload),
      );
      const result: KanbanCommentRequeueResult = { commentPosted: true };
      const moveBody = buildStatusPatch('ready');
      try {
        result.task = await patchOnBoard(board, id, moveBody);
      } catch (e) {
        result.error = toKanbanError(e);
        // Re-read the server status first: PATCHing `ready` over a task a worker
        // claimed meanwhile would stop that live run.
        result.retry = async () => {
          const latest = await request<KanbanTaskDetail>(client, board, `/tasks/${encodeURIComponent(id)}`);
          const now = latest?.task?.status;
          if (typeof now !== 'string' || !canCommentAndRequeue(now)) {
            throw new KanbanRequestError('タスクの状態が変わったため、開始待ちに戻すのを中止しました', 409);
          }
          return patchOnBoard(board, id, moveBody);
        };
      }
      return result;
    },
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
    fetchDiagnostics: async (opts = {}) => {
      const query: Record<string, string | undefined> = {};
      const severity = trimmed(opts.severity);
      if (severity) query.severity = severity;
      return request<KanbanDiagnosticsResult>(client, boardOf(), '/diagnostics', undefined, { query });
    },
    fetchActiveWorkers: () => request<KanbanActiveWorkersResult>(client, boardOf(), '/workers/active'),
    fetchRun: async (runId: number) => {
      const res = await request<{ run?: KanbanRun | null }>(client, boardOf(), `/runs/${runPathId(runId)}`);
      if (!res || !res.run) throw new KanbanRequestError('実行が見つかりません', 404);
      return res.run;
    },
    inspectRun: async (runId: number) =>
      request<KanbanRunInspect>(client, boardOf(), `/runs/${runPathId(runId)}/inspect`),
    terminateRun: async (runId: number, opts: { reason?: string } = {}) => {
      const board = boardOf();
      const res = await request<KanbanRunTerminateResult>(
        client, board, `/runs/${runPathId(runId)}/terminate`,
        jsonInit('POST', reasonBody(opts.reason)),
      );
      nudge(board);
      return res;
    },
    reclaimTask: async (id: string, opts: { reason?: string } = {}) => {
      const board = boardOf();
      const res = await request<KanbanReclaimResult>(
        client, board, `/tasks/${encodeURIComponent(id)}/reclaim`,
        jsonInit('POST', reasonBody(opts.reason)),
      );
      nudge(board);
      return res;
    },
    specifyTask: async (id: string, opts: { author?: string } = {}) => {
      const board = boardOf();
      const res = await requestWithDeadline<KanbanSpecifyResult>(
        client, board, `/tasks/${encodeURIComponent(id)}/specify`,
        jsonInit('POST', authorBody(opts.author)),
        KANBAN_SPECIFY_TIMEOUT_MS, '仕様化',
      );
      if (res?.ok === true) nudge(board);
      return res;
    },
    reassignTask: async (id: string, profile: string | null | undefined, opts: { reclaimFirst?: boolean; reason?: string } = {}) => {
      const board = boardOf();
      const body: Record<string, unknown> = {
        reclaim_first: opts.reclaimFirst !== false,
      };
      const nextProfile = typeof profile === 'string' ? profile.trim() : '';
      // Omit `profile` when unassigning: Hermes treats omitted/None as unassign, while the transport's
      // `unsafeProfileAlias` guard refuses an explicit empty `profile` field in JSON bodies.
      if (nextProfile) body.profile = nextProfile;
      const reason = trimmed(opts.reason);
      if (reason) body.reason = reason;
      const res = await request<KanbanReassignResult>(
        client, board, `/tasks/${encodeURIComponent(id)}/reassign`, jsonInit('POST', body),
      );
      nudge(board);
      return res;
    },
    decomposeTask: async (id: string, opts: { author?: string } = {}) => {
      const board = boardOf();
      const res = await requestWithDeadline<KanbanDecomposeResult>(
        client, board, `/tasks/${encodeURIComponent(id)}/decompose`,
        jsonInit('POST', authorBody(opts.author)),
        KANBAN_DECOMPOSE_TIMEOUT_MS, 'タスク分解',
      );
      if (res?.ok === true) nudge(board);
      return res;
    },
    fetchTaskLog: async (id: string, opts: { tail?: number } = {}) => {
      const tail = opts.tail === undefined ? KANBAN_LOG_TAIL_BYTES : Math.trunc(opts.tail);
      return request<KanbanWorkerLog>(client, boardOf(), `/tasks/${encodeURIComponent(id)}/log`, undefined, {
        query: { tail: String(tail) },
      });
    },
    estimateTask: async (id: string) =>
      requestWithDeadline<KanbanTaskEstimate>(
        client, boardOf(), `/tasks/${encodeURIComponent(id)}/estimate`, jsonInit('POST', {}),
        KANBAN_ESTIMATE_TIMEOUT_MS, '見積もり',
      ),
    estimateNewTask: async (title: string, body?: string) => {
      const payload: { title: string; body?: string } = { title: (title ?? '').trim() };
      const text = trimmed(body);
      if (text !== undefined) payload.body = text;
      // The server handler takes no `board` query param (Desktop omits it too).
      return requestWithDeadline<KanbanTaskEstimate>(
        client, undefined, '/estimate', jsonInit('POST', payload),
        KANBAN_ESTIMATE_TIMEOUT_MS, '見積もり',
      );
    },
    createBoard: async (input) => {
      const body = buildCreateBoardBody(input);
      try {
        const res = await request<KanbanBoardCreateResult>(client, undefined, '/boards', jsonInit('POST', body));
        if (!res || !res.board) throw new KanbanRequestError('ボードを作成できませんでした');
        return res;
      } catch (e) {
        throw rewriteRequestError(e, boardErrorMessage);
      }
    },
    updateBoard: async (slug, patch) => {
      const normalized = normalizeBoardSlug(slug);
      const body = buildUpdateBoardBody(patch);
      try {
        const res = await request<{ board?: KanbanBoardMeta | null }>(
          client, undefined, `/boards/${encodeURIComponent(normalized)}`, jsonInit('PATCH', body),
        );
        if (!res || !res.board) throw new KanbanRequestError('ボードを更新できませんでした');
        return res.board;
      } catch (e) {
        throw rewriteRequestError(e, boardErrorMessage);
      }
    },
    deleteBoard: async (slug, opts = {}) => {
      const normalized = normalizeBoardSlug(slug);
      if (normalized === 'default') {
        throw new KanbanRequestError(
          'default ボードは削除・アーカイブできません', 400, "the 'default' board cannot be removed",
        );
      }
      const query = opts.hardDelete === true ? { delete: 'true' } : undefined;
      try {
        return await request<KanbanBoardDeleteResult>(
          client, undefined, `/boards/${encodeURIComponent(normalized)}`, { method: 'DELETE' }, { query },
        );
      } catch (e) {
        throw rewriteRequestError(e, boardErrorMessage);
      }
    },
    bulkTasks: async (ids, patch = {}) => {
      const board = boardOf();
      const body = buildBulkTaskBody(ids, patch);
      let res: { results?: unknown } | null | undefined;
      try {
        res = await requestWithDeadline<{ results?: unknown }>(
          client, board, '/tasks/bulk', jsonInit('POST', body),
          kanbanBulkTimeoutMs(body.ids.length), '一括操作',
          '一括操作の応答がタイムアウトしました。一部のタスクにだけ反映された可能性があるため、ボードを再読み込みして結果を確認してください',
        );
      } catch (e) {
        throw rewriteRequestError(e, bulkErrorMessage);
      }
      const results: KanbanBulkItem[] = [];
      const okIds: string[] = [];
      const failed: KanbanBulkFailure[] = [];
      const rawResults = Array.isArray(res?.results) ? res.results : [];
      for (const raw of rawResults) {
        if (!raw || typeof raw !== 'object') continue;
        const entry = raw as { id?: unknown; ok?: unknown; error?: unknown };
        const id = typeof entry.id === 'string' ? entry.id : '';
        const ok = entry.ok === true;
        const error = typeof entry.error === 'string' && entry.error ? entry.error : undefined;
        const item: KanbanBulkItem = { id, ok };
        if (error !== undefined) item.error = error;
        results.push(item);
        if (ok) okIds.push(id);
        else failed.push({ id, reason: error ?? '操作に失敗しました' });
      }
      if (okIds.length > 0) nudge(board);
      return { results, okIds, failed, okCount: okIds.length, failedCount: failed.length };
    },
    fetchConfig: () => request<KanbanConfig>(client, undefined, '/config'),
    fetchHomeChannels: async (opts = {}) => {
      const taskId = trimmed(opts.taskId);
      const res = await request<KanbanHomeChannelsResponse>(
        client, taskId ? boardOf() : undefined, '/home-channels', undefined,
        { query: taskId ? { task_id: taskId } : undefined },
      );
      return emptyList<KanbanHomeChannel>(res?.home_channels);
    },
    subscribeHomeChannel: async (taskId, platform) => {
      const id = trimmed(taskId);
      const target = trimmed(platform);
      if (!id) throw new KanbanRequestError('タスク ID を指定してください', 400, 'task_id is required');
      if (!target) throw new KanbanRequestError('通知先プラットフォームを指定してください', 400, 'platform is required');
      try {
        return await request<KanbanHomeSubscribeResult>(
          client, boardOf(),
          `/tasks/${encodeURIComponent(id)}/home-subscribe/${encodeURIComponent(target)}`,
          { method: 'POST' },
        );
      } catch (e) {
        throw rewriteRequestError(e, homeChannelErrorMessage);
      }
    },
    unsubscribeHomeChannel: async (taskId, platform) => {
      const id = trimmed(taskId);
      const target = trimmed(platform);
      if (!id) throw new KanbanRequestError('タスク ID を指定してください', 400, 'task_id is required');
      if (!target) throw new KanbanRequestError('通知先プラットフォームを指定してください', 400, 'platform is required');
      try {
        return await request<KanbanHomeSubscribeResult>(
          client, boardOf(),
          `/tasks/${encodeURIComponent(id)}/home-subscribe/${encodeURIComponent(target)}`,
          { method: 'DELETE' },
        );
      } catch (e) {
        throw rewriteRequestError(e, homeChannelErrorMessage);
      }
    },
    fetchStats: () => request<KanbanBoardStats>(client, boardOf(), '/stats'),
    saveOrchestration: async (patch) => {
      const body = buildOrchestrationBody(patch);
      try {
        return await request<KanbanOrchestration>(client, undefined, '/orchestration', jsonInit('PUT', body));
      } catch (e) {
        throw rewriteRequestError(e, profileErrorMessage);
      }
    },
    updateProfileDescription: async (profile, description) => {
      const name = normalizeProfileTarget(profile);
      try {
        return await request<KanbanProfileDescriptionResult>(
          client, undefined, `/profiles/${encodeURIComponent(name)}`,
          jsonInit('PATCH', buildProfileDescriptionBody(description)),
        );
      } catch (e) {
        throw rewriteRequestError(e, profileErrorMessage);
      }
    },
    describeProfileAuto: async (profile, opts = {}) => {
      const name = normalizeProfileTarget(profile);
      try {
        return await requestWithDeadline<KanbanProfileDescribeResult>(
          client, undefined, `/profiles/${encodeURIComponent(name)}/describe-auto`,
          jsonInit('POST', buildDescribeAutoBody(opts)),
          KANBAN_DESCRIBE_AUTO_TIMEOUT_MS, 'エージェント説明の自動生成',
        );
      } catch (e) {
        throw rewriteRequestError(e, profileErrorMessage);
      }
    },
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
