// Normalized shapes for the Hermes Kanban plugin REST API (`/api/plugins/kanban/*`).
// Wire payloads are snake_case and carry internal columns; the app works with these typed,
// camelCase known fields only (raw responses are never stored or logged).

export interface KanbanTaskAge {
  createdAgeSeconds: number | null;
  startedAgeSeconds: number | null;
  timeToCompleteSeconds: number | null;
}

export interface KanbanTaskProgress {
  done: number;
  total: number;
}

export interface KanbanTaskLinkCounts {
  parents: number;
  children: number;
}

export interface KanbanTask {
  id: string;
  title: string;
  body: string | null;
  status: string;
  assignee: string | null;
  priority: number;
  createdBy: string | null;
  createdAt: number | null;
  startedAt: number | null;
  completedAt: number | null;
  scheduledUntil: number | null;
  result: string | null;
  latestSummary: string | null;
  currentRunStartedAt: number | null;
  age: KanbanTaskAge;
  workspaceKind: string;
  blockKind: string | null;
  blockReason: string | null;
  blockRecurrences: number;
  consecutiveFailures: number;
  lastFailureError: string | null;
  tenant: string | null;
  /** `comment_count` rollup on board cards (0 when the server omits it). */
  commentCount: number;
  linkCounts: KanbanTaskLinkCounts;
  progress: KanbanTaskProgress | null;
}

export interface KanbanColumn {
  /** Stable status key from the server (could be a custom/unknown workflow status). */
  name: string;
  /** Display label (server workflow labels where known, humanized fallback otherwise). */
  label: string;
  tasks: KanbanTask[];
}

export interface KanbanBoardMeta {
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  archived: boolean;
  isCurrent: boolean;
  total: number;
  counts: Record<string, number>;
}

export interface KanbanBoardsData {
  boards: KanbanBoardMeta[];
  /** The server's active board slug (selection is still client-local). */
  current: string | null;
}

export interface KanbanBoardData {
  columns: KanbanColumn[];
  tenants: string[];
  assignees: string[];
  latestEventId: number;
  now: number;
}

export interface KanbanAssignee {
  name: string;
  onDisk: boolean;
  counts: Record<string, number>;
}

export interface KanbanProfile {
  name: string;
  isDefault: boolean;
  model: string;
  provider: string;
  description: string;
}

export interface KanbanComment {
  id: number;
  taskId: string;
  author: string;
  body: string;
  createdAt: number;
}

export interface KanbanEvent {
  id: number;
  taskId: string;
  kind: string;
  payload: Record<string, unknown> | null;
  createdAt: number;
  runId: number | null;
}

export interface KanbanAttachment {
  id: number;
  filename: string;
  contentType: string | null;
  size: number;
  uploadedBy: string | null;
  createdAt: number;
}

export interface KanbanRun {
  id: number;
  taskId: string;
  profile: string | null;
  status: string;
  outcome: string | null;
  summary: string | null;
  error: string | null;
  startedAt: number | null;
  endedAt: number | null;
  maxRuntimeSeconds: number | null;
}

export interface KanbanTaskLinks {
  parents: string[];
  children: string[];
}

export interface KanbanLinkTask {
  id: string;
  title: string;
  status: string;
}

export interface KanbanChildResult {
  id: string;
  title: string;
  status: string;
  latestSummary: string | null;
  result: string | null;
}

export interface KanbanTaskDetail {
  task: KanbanTask;
  comments: KanbanComment[];
  events: KanbanEvent[];
  attachments: KanbanAttachment[];
  runs: KanbanRun[];
  links: KanbanTaskLinks;
  linkTasks: KanbanLinkTask[];
  childResults: KanbanChildResult[];
}

export interface KanbanTaskPatch {
  status?: string;
  /** `null` / `''` unassigns (sent to Hermes as `assignee: ""`); `undefined` leaves unchanged. */
  assignee?: string | null;
  priority?: number;
  title?: string;
  body?: string | null;
  result?: string | null;
  /** Hermes `block_reason`, used when moving to `blocked` (and `scheduled`). */
  blockReason?: string | null;
  summary?: string | null;
}

export interface KanbanCreateInput {
  title: string;
  body?: string | null;
  assignee?: string | null;
  priority?: number;
  triage?: boolean;
  tenant?: string | null;
  parents?: string[];
}

export interface KanbanCreateResult {
  task: KanbanTask;
  warning: string | null;
}

/** Mutation outcome returned by the hooks: never rejects, so UI can show toasts directly. */
export interface KanbanActionResult<T = undefined> {
  ok: boolean;
  value: T | undefined;
  error: string | null;
  unavailable: boolean;
}
