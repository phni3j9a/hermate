// Normalized view types for the individual Agent chat Execution sheet (Issue #178).
// Wire payloads are normalized defensively in api.ts; UI consumes only these shapes.

export type SectionStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

/** Per-section fetch state; sections load and fail independently. */
export interface SectionState<T> {
  status: SectionStatus;
  data: T | null;
  error: string | null;
}

export type SubagentOrigin = 'subagent' | 'delegation';

/** Live child statuses from the contract plus the neutral `ended` row retained by the hook. */
export type SubagentDisplayStatus =
  | 'queued' | 'running' | 'completed' | 'failed' | 'error' | 'timeout' | 'interrupted' | 'ended' | 'unknown';

export interface SubagentView {
  /** `subagent_id` for live children; synthetic key for failed delegation rows (not addressable by RPC). */
  id: string;
  /** `subagent`: live/observed child; `delegation`: failed async delegation row from `subagent.list.delegations`. */
  origin: SubagentOrigin;
  goal: string | null;
  status: SubagentDisplayStatus;
  statusLabel: string;
  /** Epoch seconds (from `started_at`); null when missing/invalid. */
  startedAt: number | null;
  /** Epoch seconds: observed disappearance time for `ended` rows, or `completed_at` for failed delegations. */
  endedAt: number | null;
  model: string | null;
  depth: number | null;
  toolCount: number | null;
  lastTool: string | null;
  /** Whether steering is accepted now; false for ended/terminal/delegation rows. */
  acceptingSteer: boolean;
  childSessionId: string | null;
  delegationId: string | null;
  error: string | null;
  /** True for rows retained after disappearing from `subagent.list` (neutral `ended` label). */
  retained: boolean;
}

export type ProcessDisplayStatus = 'running' | 'exited' | 'unknown';

export interface ProcessView {
  /** Process id to pass to `process.kill` (the wire `ProcessEntry.session_id`). */
  id: string;
  command: string;
  status: ProcessDisplayStatus;
  statusLabel: string;
  running: boolean;
  exitCode: number | null;
  /** Epoch seconds (from `started_epoch`, or parsed `started_at`). */
  startedAt: number | null;
  /** Epoch seconds (from `exited_at`). */
  exitedAt: number | null;
  completionReason: string | null;
  /** Last output tail (authority sends up to 32KB). */
  outputTail: string;
}

export type AutomationKind = 'goal' | 'loop' | 'heartbeat';

/** Read-only row built from `session.control.read` (goal / loop / heartbeat). */
export interface AutomationRow {
  kind: AutomationKind;
  kindLabel: string;
  title: string;
  text: string | null;
  status: string;
  statusLabel: string;
  /** Optional short detail such as subgoal count / turn progress / interval. */
  detail: string | null;
}

/** Global new-spawn gate from `delegation.status`; active children keep running. */
export interface DelegationView {
  paused: boolean;
}

export interface SubagentTail {
  available: boolean;
  text: string;
  truncated: boolean;
}

export interface SubagentTailState {
  status: SectionStatus;
  text: string;
  available: boolean;
  truncated: boolean;
  error: string | null;
}

/** Result of a UI action (Japanese toast text; confirmation dialogs are the UI's job). */
export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface ExecutionOptions {
  profile: string;
  /** Runtime/live session id of the open Agent chat (`runtimeSessionId`), not the stored id. */
  sessionId: string | null;
  /** Sheet visible; enables polling while something is running. */
  active: boolean;
  /** Chat turn in progress; flipping it triggers a refresh for the header running dot. */
  busy?: boolean;
}

export interface SubagentTailOptions {
  profile: string;
  sessionId: string | null;
  subagentId: string | null;
  active: boolean;
  running: boolean;
}
