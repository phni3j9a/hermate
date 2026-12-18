// Typed RPC access + defensive normalization for the Execution sheet (Issue #178).
// Client→server canonical RPCs only: subagent.*, process.*, session.control.read (read-only),
// delegation.status / delegation.pause. Never uses subagent.roster, spawn_tree.*, agents.list or
// session.automation (which has viewer-driving side effects on the server).
import type { HermesClient } from '../../hermes/transport/client';
import type {
  DelegationPauseParams, DelegationPauseResult, DelegationStatusResult,
  ProcessKillParams, ProcessKillResult, ProcessKillStatus, ProcessListParams, ProcessListResult,
  ProcessStopParams, ProcessStopResult,
  ProfileParams, SessionControlReadParams, SessionControlReadResult, SessionParams,
  SteerStatus, SubagentIdParams, SubagentInterruptResult, SubagentListResult, SubagentSteerParams,
  SubagentSteerResult, SubagentTailResult,
} from '../../hermes/vendor/gateway-contract.generated';
import { automationKindLabel, automationStatusLabel, processStatusLabel, sortProcesses, sortSubagents, subagentStatusLabel, toEpochSeconds } from './logic';
import type {
  AutomationRow, DelegationView, ProcessDisplayStatus, ProcessView, SubagentDisplayStatus, SubagentTail, SubagentView,
} from './types';

export type ExecutionClient = Pick<HermesClient, 'readRpc' | 'writeRpc'>;

export type SteerOutcome = { status: SteerStatus; subagentId: string; text: string };
export type InterruptOutcome = { found: boolean; subagentId: string };
export type KillOutcome = { status: ProcessKillStatus; processId: string; error: string | null };
export type StopOutcome = { killed: number; delegations: number };
export type DelegationPauseOutcome = { paused: boolean };

// ---------------------------------------------------------------- normalization helpers

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const obj = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const integer = (value: unknown): number | null => {
  const n = finite(value);
  return n === null ? null : Math.trunc(n);
};
const positiveInt = (value: unknown): number => {
  const n = integer(value);
  return n !== null && n > 0 ? n : 0;
};

const SUBAGENT_STATUSES = new Set<SubagentDisplayStatus>([
  'queued', 'running', 'completed', 'failed', 'error', 'timeout', 'interrupted',
]);

function normalizeSubagentStatus(value: unknown, fallback: SubagentDisplayStatus): SubagentDisplayStatus {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return SUBAGENT_STATUSES.has(key as SubagentDisplayStatus) ? (key as SubagentDisplayStatus) : fallback;
}

function formatSeconds(value: number): string {
  const total = Math.max(0, Math.trunc(value));
  if (total < 60) return `${total}秒`;
  const minutes = Math.floor(total / 60), seconds = total % 60;
  return seconds ? `${minutes}分${seconds}秒` : `${minutes}分`;
}

function subagentFromSnapshot(row: Record<string, unknown>): SubagentView | null {
  const id = text(row.subagent_id);
  if (!id) return null;
  const status = normalizeSubagentStatus(row.status, 'unknown');
  const rawAccepting = row.accepting_steer;
  const acceptingSteer = rawAccepting === true || (typeof rawAccepting !== 'boolean' && status === 'running');
  return {
    id,
    origin: 'subagent',
    goal: text(row.goal),
    status,
    statusLabel: subagentStatusLabel(status),
    startedAt: toEpochSeconds(row.started_at),
    endedAt: null,
    model: text(row.model),
    depth: integer(row.depth),
    toolCount: integer(row.tool_count),
    lastTool: text(row.last_tool),
    acceptingSteer,
    childSessionId: text(row.child_session_id),
    delegationId: text(row.delegation_id),
    error: null,
    retained: false,
  };
}

function subagentFromDelegation(row: Record<string, unknown>): SubagentView | null {
  const delegationId = text(row.delegation_id);
  if (!delegationId) return null;
  const taskIndex = integer(row.task_index);
  const status = normalizeSubagentStatus(row.status, 'failed');
  return {
    id: `delegation:${delegationId}:${taskIndex ?? 0}`,
    origin: 'delegation',
    goal: text(row.goal),
    status,
    statusLabel: subagentStatusLabel(status),
    startedAt: toEpochSeconds(row.dispatched_at),
    endedAt: toEpochSeconds(row.completed_at),
    model: null,
    depth: null,
    toolCount: null,
    lastTool: null,
    acceptingSteer: false,
    childSessionId: null,
    delegationId,
    error: text(row.error),
    retained: false,
  };
}

/** Normalize `subagent.list`: live children plus optional recently failed async delegations. */
export function normalizeSubagentList(raw: unknown): SubagentView[] {
  const root = obj(raw);
  const byId = new Map<string, SubagentView>();
  for (const row of Array.isArray(root.subagents) ? root.subagents : []) {
    if (!isRecord(row)) continue;
    const view = subagentFromSnapshot(row);
    if (view && !byId.has(view.id)) byId.set(view.id, view);
  }
  for (const row of Array.isArray(root.delegations) ? root.delegations : []) {
    if (!isRecord(row)) continue;
    const view = subagentFromDelegation(row);
    if (view && !byId.has(view.id)) byId.set(view.id, view);
  }
  return sortSubagents([...byId.values()]);
}

function normalizeProcessStatus(value: unknown): ProcessDisplayStatus {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return key === 'running' || key === 'exited' ? key : 'unknown';
}

/** Normalize `process.list`; authority rows carry only command/status/exit_code/started_epoch/exited_at/completion_reason/output_tail/session_id. */
export function normalizeProcessList(raw: unknown): ProcessView[] {
  const root = obj(raw);
  const rows: ProcessView[] = [];
  for (const row of Array.isArray(root.processes) ? root.processes : []) {
    if (!isRecord(row)) continue;
    const id = text(row.session_id);
    if (!id) continue;
    const status = normalizeProcessStatus(row.status);
    const outputTail = typeof row.output_tail === 'string'
      ? row.output_tail
      : typeof row.output_preview === 'string' ? row.output_preview : '';
    rows.push({
      id,
      command: text(row.command) ?? 'コマンド不明',
      status,
      statusLabel: processStatusLabel(status),
      running: status === 'running',
      exitCode: integer(row.exit_code),
      startedAt: toEpochSeconds(row.started_epoch) ?? toEpochSeconds(row.started_at),
      exitedAt: toEpochSeconds(row.exited_at),
      completionReason: text(row.completion_reason),
      outputTail,
    });
  }
  return sortProcesses(rows);
}

function normalizeAutomationStatus(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : 'unknown';
}

function automationGoalRow(raw: Record<string, unknown>): AutomationRow {
  const status = normalizeAutomationStatus(raw.status);
  const contract = obj(raw.contract);
  const subgoals = Array.isArray(raw.subgoals)
    ? raw.subgoals.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const turnsUsed = integer(raw.turns_used), maxTurns = integer(raw.max_turns);
  const details: string[] = [];
  if (subgoals.length) details.push(`サブゴール ${subgoals.length}件`);
  if (turnsUsed !== null && maxTurns !== null && maxTurns > 0) details.push(`ターン ${turnsUsed}/${maxTurns}`);
  return {
    kind: 'goal',
    kindLabel: automationKindLabel('goal'),
    title: text(raw.title) ?? 'ゴール',
    text: text(contract.outcome) ?? text(contract.verification) ?? text(contract.constraints) ?? null,
    status,
    statusLabel: automationStatusLabel(status),
    detail: details.length ? details.join(' ・ ') : null,
  };
}

function automationLoopRow(raw: Record<string, unknown>): AutomationRow {
  const status = normalizeAutomationStatus(raw.status);
  const details: string[] = [];
  const interval = finite(raw.interval_seconds);
  if (interval !== null && interval > 0) details.push(`間隔 ${formatSeconds(interval)}`);
  const fired = integer(raw.ticks_fired), max = integer(raw.max_ticks);
  if (fired !== null) details.push(max !== null && max > 0 ? `実行 ${fired}/${max}回` : `実行 ${fired}回`);
  return {
    kind: 'loop',
    kindLabel: automationKindLabel('loop'),
    title: 'ループ',
    text: text(raw.prompt),
    status,
    statusLabel: automationStatusLabel(status),
    detail: details.length ? details.join(' ・ ') : null,
  };
}

function automationHeartbeatRow(raw: Record<string, unknown>): AutomationRow {
  const status = normalizeAutomationStatus(raw.status);
  const details: string[] = [];
  const interval = finite(raw.interval_seconds);
  if (interval !== null && interval > 0) details.push(`間隔 ${formatSeconds(interval)}`);
  const count = integer(raw.fire_count);
  if (count !== null) details.push(`実行 ${count}回`);
  return {
    kind: 'heartbeat',
    kindLabel: automationKindLabel('heartbeat'),
    title: 'ハートビート',
    text: text(raw.prompt),
    status,
    statusLabel: automationStatusLabel(status),
    detail: details.length ? details.join(' ・ ') : null,
  };
}

/** Normalize `session.control.read` (accepts the result wrapper or a bare snapshot) into read-only rows. */
export function normalizeAutomation(raw: unknown): AutomationRow[] {
  const root = obj(raw);
  const control = isRecord(root.control) ? root.control : root;
  const rows: AutomationRow[] = [];
  const goal = control.goal, loop = control.loop, heartbeat = control.heartbeat;
  if (isRecord(goal) && Object.keys(goal).length) rows.push(automationGoalRow(goal));
  if (isRecord(loop) && Object.keys(loop).length) rows.push(automationLoopRow(loop));
  if (isRecord(heartbeat) && Object.keys(heartbeat).length) rows.push(automationHeartbeatRow(heartbeat));
  return rows;
}

export function normalizeDelegationStatus(raw: unknown): DelegationView {
  return { paused: obj(raw).paused === true };
}

export function normalizeSubagentTail(raw: unknown): SubagentTail {
  const row = obj(raw);
  const body = typeof row.text === 'string' ? row.text : '';
  const available = row.available === true || (typeof row.available !== 'boolean' && body.length > 0);
  return {
    available,
    text: body,
    truncated: row.truncated === true,
  };
}

export function normalizeSteerResult(raw: unknown, fallbackSubagentId: string, fallbackText: string): SteerOutcome {
  const row = obj(raw);
  const status: SteerStatus = row.status === 'queued' ? 'queued' : 'rejected';
  return {
    status,
    subagentId: text(row.subagent_id) ?? fallbackSubagentId,
    text: typeof row.text === 'string' ? row.text : fallbackText,
  };
}

export function normalizeInterruptResult(raw: unknown, fallbackSubagentId: string): InterruptOutcome {
  const row = obj(raw);
  return { found: row.found === true, subagentId: text(row.subagent_id) ?? fallbackSubagentId };
}

export function normalizeKillResult(raw: unknown, fallbackProcessId: string): KillOutcome {
  const row = obj(raw);
  const rawStatus = row.status;
  const status: ProcessKillStatus = rawStatus === 'killed' || rawStatus === 'already_exited'
    || rawStatus === 'not_found' || rawStatus === 'error' ? rawStatus : 'error';
  return {
    status,
    processId: text(row.session_id) ?? fallbackProcessId,
    error: text(row.error) ?? null,
  };
}

export function normalizeStopResult(raw: unknown): StopOutcome {
  const row = obj(raw);
  return { killed: positiveInt(row.killed), delegations: positiveInt(row.delegations) };
}

export function normalizeDelegationPauseResult(raw: unknown, requested: boolean): DelegationPauseOutcome {
  const row = obj(raw);
  return { paused: typeof row.paused === 'boolean' ? row.paused : requested };
}

// ---------------------------------------------------------------- RPC calls

export async function fetchSubagentList(
  client: ExecutionClient, profile: string, sessionId: string,
): Promise<SubagentView[]> {
  const params = { session_id: sessionId, profile } satisfies SessionParams;
  return normalizeSubagentList(await client.readRpc<SubagentListResult>('subagent.list', params));
}

export async function fetchSubagentTail(
  client: ExecutionClient, profile: string, sessionId: string, subagentId: string,
): Promise<SubagentTail> {
  const params = { session_id: sessionId, profile, subagent_id: subagentId } satisfies SubagentIdParams;
  return normalizeSubagentTail(await client.writeRpc<SubagentTailResult>('subagent.tail', params));
}

export async function steerSubagent(
  client: ExecutionClient, profile: string, sessionId: string, subagentId: string, textValue: string,
): Promise<SteerOutcome> {
  const params = { session_id: sessionId, profile, subagent_id: subagentId, text: textValue } satisfies SubagentSteerParams;
  return normalizeSteerResult(
    await client.writeRpc<SubagentSteerResult>('subagent.steer', params), subagentId, textValue,
  );
}

export async function interruptSubagent(
  client: ExecutionClient, profile: string, sessionId: string, subagentId: string,
): Promise<InterruptOutcome> {
  const params = { session_id: sessionId, profile, subagent_id: subagentId } satisfies SubagentIdParams;
  return normalizeInterruptResult(
    await client.writeRpc<SubagentInterruptResult>('subagent.interrupt', params), subagentId,
  );
}

export async function fetchProcessList(
  client: ExecutionClient, profile: string, sessionId: string,
): Promise<ProcessView[]> {
  const params = { session_id: sessionId, profile } satisfies ProcessListParams;
  return normalizeProcessList(await client.readRpc<ProcessListResult>('process.list', params));
}

export async function killProcess(
  client: ExecutionClient, profile: string, sessionId: string, processId: string,
): Promise<KillOutcome> {
  const params = { session_id: sessionId, process_id: processId, profile } satisfies ProcessKillParams;
  return normalizeKillResult(
    await client.writeRpc<ProcessKillResult>('process.kill', params), processId,
  );
}

export async function stopProcesses(
  client: ExecutionClient, profile: string, sessionId: string,
): Promise<StopOutcome> {
  const params = { session_id: sessionId, profile } satisfies ProcessStopParams;
  return normalizeStopResult(await client.writeRpc<ProcessStopResult>('process.stop', params));
}

export async function fetchAutomation(
  client: ExecutionClient, profile: string, sessionId: string,
): Promise<AutomationRow[]> {
  const params = { session_id: sessionId, profile } satisfies SessionControlReadParams;
  // Read-only RPC, but client.ts's READ_ONLY guard excludes `.read` (e.g. inbox.read mutates), so send like subagent.tail.
  return normalizeAutomation(await client.writeRpc<SessionControlReadResult>('session.control.read', params));
}

export async function fetchDelegationStatus(
  client: ExecutionClient, profile: string,
): Promise<DelegationView> {
  const params = { profile } satisfies ProfileParams;
  return normalizeDelegationStatus(await client.readRpc<DelegationStatusResult>('delegation.status', params));
}

export async function pauseDelegation(
  client: ExecutionClient, profile: string, paused: boolean,
): Promise<DelegationPauseOutcome> {
  const params = { paused, profile } satisfies DelegationPauseParams;
  return normalizeDelegationPauseResult(await client.writeRpc<DelegationPauseResult>('delegation.pause', params), paused);
}
