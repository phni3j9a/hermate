// Hermes Kanban REST (`/api/plugins/kanban/*`) response shapes, mirrored from
// `plugins/kanban/dashboard/plugin_api.py` + `hermes_cli/kanban_db.py` dataclasses
// (`Task`, `Run`, `Comment`, `Attachment`, `Event`). Pure types so bun tests can import them.

/** One card. Hermes returns the whole `Task` dataclass plus board/detail rollups. */
export interface KanbanTask {
  id: string;
  title: string;
  body: string | null;
  assignee: string | null;
  status: string;
  priority: number;
  created_by: string | null;
  /** Epoch seconds. */
  created_at: number | null;
  started_at: number | null;
  completed_at: number | null;
  workspace_kind: string;
  workspace_path: string | null;
  claim_lock: string | null;
  claim_expires: number | null;
  tenant: string | null;
  branch_name?: string | null;
  project_id?: string | null;
  result?: string | null;
  idempotency_key?: string | null;
  consecutive_failures?: number;
  worker_pid?: number | null;
  last_failure_error?: string | null;
  max_runtime_seconds?: number | null;
  last_heartbeat_at?: number | null;
  current_run_id?: number | null;
  workflow_template_id?: string | null;
  current_step_key?: string | null;
  skills?: string[] | null;
  model_override?: string | null;
  provider_override?: string | null;
  /** `none` = thinking off; null/absent = inherit the assigned profile. */
  reasoning_effort?: string | null;
  max_retries?: number | null;
  goal_mode?: boolean;
  goal_max_turns?: number | null;
  session_id?: string | null;
  block_kind?: string | null;
  block_recurrences?: number;
  completion_contract?: string | null;
  /** Epoch seconds the dispatcher wakes a `scheduled` park at. */
  scheduled_until?: number | null;

  // Board / detail rollups.
  age?: {
    created_age_seconds: number | null;
    started_age_seconds: number | null;
    time_to_complete_seconds: number | null;
  };
  latest_summary?: string | null;
  current_run_started_at?: number | null;
  link_counts?: { parents: number; children: number };
  comment_count?: number;
  /** N-of-M child completion; null/absent when the task has no children. */
  progress?: { done: number; total: number } | null;
  diagnostics?: KanbanDiagnostic[];
  warnings?: KanbanWarningSummary | null;
  /**
   * Additive only (unmodified Hermes `/board` omits it; `/tasks/{id}` carries
   * `attachments[]`). The offline demo fills it so cards can show a real count.
   */
  attachment_count?: number;
}

export interface KanbanDiagnosticAction {
  kind: string;
  label: string;
  payload?: Record<string, unknown>;
  suggested?: boolean;
}

export interface KanbanDiagnostic {
  kind: string;
  severity: 'critical' | 'error' | 'warning' | string;
  title: string;
  detail: string;
  actions: KanbanDiagnosticAction[];
  count: number;
  first_seen_at?: number;
  last_seen_at: number;
  /** Run the signal belongs to when run-scoped; null/absent = task-wide. */
  run_id?: number | null;
  data: Record<string, unknown>;
}

/** `GET /diagnostics` — one task row with its active diagnostics. */
export interface KanbanTaskDiagnostics {
  task_id: string;
  task_title: string | null;
  task_status: string | null;
  task_assignee: string | null;
  diagnostics: KanbanDiagnostic[];
}

export interface KanbanDiagnosticsResult {
  diagnostics: KanbanTaskDiagnostics[];
  /** Total diagnostics across every task row. */
  count: number;
}

export interface KanbanWarningSummary {
  count: number;
  kinds?: Record<string, number>;
  latest_at?: number;
  highest_severity?: string | null;
}

export interface KanbanRun {
  id: number;
  task_id: string;
  profile: string | null;
  step_key: string | null;
  status: string;
  claim_lock: string | null;
  claim_expires: number | null;
  worker_pid: number | null;
  max_runtime_seconds: number | null;
  last_heartbeat_at: number | null;
  started_at: number;
  ended_at: number | null;
  outcome: string | null;
  summary: string | null;
  metadata: Record<string, unknown> | null;
  error: string | null;
}

/** `GET /workers/active` — running card joined with its open run row. */
export interface KanbanActiveWorker {
  run_id: number;
  task_id: string;
  task_title: string;
  task_status: string;
  task_assignee: string | null;
  profile: string | null;
  worker_pid: number | null;
  started_at: number;
  claim_lock: string | null;
  claim_expires: number | null;
  last_heartbeat_at: number | null;
  max_runtime_seconds: number | null;
}

export interface KanbanActiveWorkersResult {
  workers: KanbanActiveWorker[];
  count: number;
  checked_at: number;
}

/**
 * `GET /runs/{id}/inspect` — live psutil stats for the run's worker.
 * `alive: false` answers `{run_id, alive, reason}` (+ `pid` when psutil is
 * unavailable); access-denied is `{run_id, alive: true, pid, error}`.
 */
export interface KanbanRunInspect {
  run_id: number;
  alive: boolean;
  pid?: number | null;
  reason?: string;
  error?: string;
  cpu_percent?: number | null;
  memory_rss_bytes?: number | null;
  memory_vms_bytes?: number | null;
  num_threads?: number | null;
  num_fds?: number | null;
  status?: string | null;
  create_time?: number | null;
  cmdline?: string[] | null;
}

/** `POST /runs/{id}/terminate` — reclaims the run's task and closes the run. */
export interface KanbanRunTerminateResult {
  ok: true;
  run_id: number;
  task_id: string;
}

/** `POST /tasks/{id}/reclaim`. */
export interface KanbanReclaimResult {
  ok: true;
  task_id: string;
}

/** `POST /tasks/{id}/reassign`. */
export interface KanbanReassignResult {
  ok: true;
  task_id: string;
  assignee: string | null;
}

/** `POST /tasks/{id}/specify` — non-OK is a 200 with the inline reason. */
export interface KanbanSpecifyResult {
  ok: boolean;
  task_id: string;
  reason: string;
  new_title: string | null;
}

/** `POST /tasks/{id}/decompose` — non-OK is a 200 with the inline reason. */
export interface KanbanDecomposeResult {
  ok: boolean;
  task_id: string;
  reason: string;
  fanout: boolean;
  child_ids: string[];
  new_title: string | null;
}

/** `POST /estimate` and `POST /tasks/{id}/estimate` — rough auxiliary-model estimate (never dollars). */
export interface KanbanTaskEstimate {
  ok: boolean;
  reason?: string | null;
  est_tokens?: number;
  complexity?: 'S' | 'M' | 'L' | null;
  rationale?: string | null;
  model?: string | null;
}

/** `GET /tasks/{id}/log` — worker stdout/stderr tail (missing file => exists false). */
export interface KanbanWorkerLog {
  task_id: string;
  path: string;
  exists: boolean;
  size_bytes: number;
  content: string;
  truncated: boolean;
}

export interface KanbanComment {
  id: number;
  task_id: string;
  author: string;
  body: string;
  created_at: number;
}

export interface KanbanEvent {
  id: number;
  task_id: string;
  kind: string;
  payload: Record<string, unknown> | null;
  created_at: number;
  run_id: number | null;
}

export interface KanbanAttachment {
  id: number;
  task_id: string;
  filename: string;
  content_type: string | null;
  size: number;
  uploaded_by: string | null;
  stored_path: string;
  created_at: number;
}

/** `GET /tasks/:id` `link_tasks` — one resolved row per linked task. */
export interface KanbanLinkTask {
  id: string;
  title: string;
  status: string;
}

export interface KanbanChildResult {
  id: string;
  title: string;
  status: string;
  latest_summary: string | null;
  result: string | null;
}

/** `GET /tasks/:id` — task plus sibling collections. */
export interface KanbanTaskDetail {
  task: KanbanTask;
  comments: KanbanComment[];
  events: KanbanEvent[];
  attachments: KanbanAttachment[];
  links: { parents: string[]; children: string[] };
  link_tasks?: KanbanLinkTask[] | null;
  child_results?: KanbanChildResult[] | null;
  runs: KanbanRun[];
}

export interface KanbanColumn {
  name: string;
  tasks: KanbanTask[];
}

/** `GET /board`. */
export interface KanbanBoard {
  columns: KanbanColumn[];
  tenants: string[];
  assignees: string[];
  latest_event_id: number;
  now: number;
}

/** `GET /boards` — board metadata (`read_board_metadata`) + list annotations. */
export interface KanbanBoardMeta {
  slug: string;
  name: string;
  /** Empty string clears; `name: ''` resets to the server's default display name. */
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  /** Absolute project directory new tasks inherit (null = none). */
  default_workdir?: string | null;
  /** Recommended workspace kind derived from `default_workdir` (read-only). */
  default_workspace_kind?: string;
  /** First-class project id/slug target (stored resolved id) + owning agent store. */
  project_id?: string | null;
  project_profile?: string | null;
  project_name?: string | null;
  /** Recorded project owner no longer has the project. */
  project_owner_missing?: boolean;
  created_at?: number | null;
  /** Archived tombstones still have board.json; board-scoped requests 404 as archived. */
  archived?: boolean;
  db_path?: string;
  is_current?: boolean;
  /** `{status: count}` including archived; `total` excludes archived. */
  counts?: Record<string, number>;
  total?: number;
}

export interface KanbanBoardsResponse {
  boards: KanbanBoardMeta[];
  current: string;
}

/** `POST /boards` answer — the annotated board plus the server's current slug. */
export interface KanbanBoardCreateResult {
  board: KanbanBoardMeta;
  current: string;
}

/** `DELETE /boards/{slug}` inner `result` (`kanban_db.remove_board`). */
export interface KanbanBoardDeleteInfo {
  slug: string;
  action: 'archived' | 'deleted' | string;
  new_path: string;
}

export interface KanbanBoardDeleteResult {
  result: KanbanBoardDeleteInfo;
  current: string;
}

/** One per-id outcome in `POST /tasks/bulk` (`results`). */
export interface KanbanBulkItem {
  id: string;
  ok: boolean;
  error?: string;
}

export interface KanbanBulkFailure {
  id: string;
  reason: string;
}

/** Structured summary of `POST /tasks/bulk` per-id results. */
export interface KanbanBulkResult {
  /** Raw per-id entries in request order. */
  results: KanbanBulkItem[];
  okIds: string[];
  failed: KanbanBulkFailure[];
  okCount: number;
  failedCount: number;
}

/** `GET /config` (`dashboard.kanban` preferences). */
export interface KanbanConfig {
  default_tenant: string;
  lane_by_profile: boolean;
  include_archived_by_default: boolean;
  render_markdown: boolean;
}

/** One configured gateway home channel (`GET /home-channels` entry without `subscribed`). */
export interface KanbanHomeChannelInfo {
  platform: string;
  chat_id: string;
  thread_id: string;
  name: string;
}

export interface KanbanHomeChannel extends KanbanHomeChannelInfo {
  /** True only when fetched with `task_id` and that task is subscribed to this home. */
  subscribed: boolean;
}

export interface KanbanHomeChannelsResponse {
  home_channels: KanbanHomeChannel[];
}

/** `POST|DELETE /tasks/{id}/home-subscribe/{platform}`. */
export interface KanbanHomeSubscribeResult {
  ok: true;
  task_id: string;
  home_channel: KanbanHomeChannelInfo;
}

/** `GET /stats` (`kanban_db.board_stats`). Archived tasks are excluded from counts. */
export interface KanbanBoardStats {
  by_status: Record<string, number>;
  by_assignee: Record<string, Record<string, number>>;
  oldest_ready_age_seconds: number | null;
  now: number;
}

/** `PATCH /profiles/{name}` — description saved with `description_auto: false`. */
export interface KanbanProfileDescriptionResult {
  ok: true;
  profile: string;
  description: string;
}

/** `POST /profiles/{name}/describe-auto` — non-OK is a 200 `{ok:false, reason}`. */
export interface KanbanProfileDescribeResult {
  ok: boolean;
  profile: string;
  reason: string;
  description: string | null;
}

/** `GET /workflow` (`kanban_workflow.Workflow.to_dict`). */
export interface KanbanWorkflowColumn {
  key: string;
  label: string;
  icon: string;
  drag_target: boolean;
}

export interface KanbanWorkflow {
  columns: KanbanWorkflowColumn[];
  /** `src -> allowed manual destinations`; sources include `archived` (restore). */
  manual: Record<string, string[]>;
  archived: string;
}

/** `GET /assignees` entry (`known_assignees`: `{name, on_disk, counts}`). */
export interface KanbanAssignee {
  name: string;
  on_disk: boolean;
  counts: Record<string, number>;
}

/** `GET /profiles` entry. */
export interface KanbanProfile {
  name: string;
  is_default: boolean;
  model: string;
  provider: string;
  description: string;
  description_auto: boolean;
  skill_count: number;
}

/** `GET /projects` (default store) entry. */
export interface KanbanProject {
  id: string;
  slug?: string;
  name: string;
  primary_path?: string;
  icon?: string;
  color?: string;
  /** Present with `?all_agents=1`: owning agent for `pdb.list_agent_projects()`. */
  profile?: string;
}

/** `GET /orchestration` — dispatcher knobs plus resolved values. */
export interface KanbanOrchestration {
  /** Explicit config value; empty = unset (resolves to active profile). */
  orchestrator_profile: string;
  default_assignee: string;
  auto_decompose: boolean;
  auto_promote_children: boolean;
  resolved_orchestrator_profile: string;
  resolved_default_assignee: string;
  active_profile: string;
}

/** `GET /model-options` provider row. */
export interface KanbanModelProvider {
  slug: string;
  label: string;
  models: string[];
}

export interface KanbanDeleted {
  deleted: boolean;
  task_id: string;
}

/** `POST /tasks/{id}/comments` answer. */
export interface KanbanCommentResult {
  ok: true;
}

/** `POST /links` answer: `gated` is true when the new parent demoted a ready child to todo. */
export interface KanbanLinkResult {
  ok: true;
  gated: boolean;
}

/** `DELETE /links` answer: `ok` is false when the edge did not exist. */
export interface KanbanLinkDeleteResult {
  ok: boolean;
}

/** `GET /tasks/{id}/attachments`. */
export interface KanbanAttachmentsResponse {
  attachments: KanbanAttachment[];
}

/** `POST /tasks/{id}/attachments`. */
export interface KanbanAttachmentUploadResult {
  attachment: KanbanAttachment | null;
}

/** `DELETE /attachments/{id}`. */
export interface KanbanAttachmentDeleteResult {
  ok: true;
  id: number;
}

/** One `/events` WebSocket frame: newly appended task events and the new cursor. */
export interface KanbanEventsFrame {
  events: KanbanEvent[];
  cursor: number;
}

export interface KanbanDispatchResult {
  spawned?: unknown[];
  reclaimed?: number;
  promoted?: number;
  [key: string]: unknown;
}
