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
  last_seen_at: number;
  data: Record<string, unknown>;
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
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  default_workdir?: string | null;
  project_id?: string | null;
  project_profile?: string | null;
  created_at?: number | null;
  archived?: boolean;
  db_path?: string;
  is_current?: boolean;
  counts?: Record<string, number>;
  total?: number;
  default_workspace_kind?: string;
  project_name?: string | null;
  project_owner_missing?: boolean;
}

export interface KanbanBoardsResponse {
  boards: KanbanBoardMeta[];
  current: string;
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

/** `GET /orchestration` — read-only dispatcher knobs plus the resolved values. */
export interface KanbanOrchestration {
  orchestrator_profile: string;
  default_assignee: string;
  auto_decompose: boolean;
  auto_promote_children?: boolean;
  resolved_orchestrator_profile: string;
  resolved_default_assignee: string;
  active_profile?: string;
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
