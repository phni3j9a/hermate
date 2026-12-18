// Pure logic for the Execution sheet: Japanese labels, elapsed time, sorting/running detection,
// method-not-found/unavailable classification, error messages, connection key + request gate
// (reusing the Kanban request gate / key builders), ended-subagent retention and section state helpers.
import {
  JSON_RPC_METHOD_NOT_FOUND, JsonRpcGatewayError, jsonRpcErrorReason,
} from '../../hermes/vendor/json-rpc-channel';
import type { ProcessKillStatus, SteerStatus } from '../../hermes/vendor/gateway-contract.generated';
import {
  createRequestGate, kanbanConnectionKey, type KanbanOwnerIdentity, type KanbanServerIdentity,
} from '../kanban/logic';
import type {
  ActionResult, AutomationKind, ProcessView, SectionState, SubagentDisplayStatus, SubagentView,
} from './types';

export { createRequestGate };

export const EXECUTION_POLL_MS = 3000;
export const SUBAGENT_TAIL_POLL_MS = 2500;
export const MAX_RETAINED_ENDED_SUBAGENTS = 20;
export const DEMO_UNAVAILABLE_MESSAGE = 'デモモードでは利用できません';
export const EXECUTION_UNAVAILABLE_MESSAGE = 'このサーバーでは実行状況を取得できません';
export const NO_SESSION_MESSAGE = '会話を開いていません';

// ---------------------------------------------------------------- labels

const SUBAGENT_STATUS_LABELS: Record<string, string> = {
  queued: '待機中',
  running: '実行中',
  completed: '完了',
  failed: '失敗',
  error: 'エラー',
  timeout: 'タイムアウト',
  interrupted: '中断',
  ended: '終了',
  unknown: '不明',
};
const PROCESS_STATUS_LABELS: Record<string, string> = {
  running: '実行中',
  exited: '終了',
  unknown: '不明',
};
const AUTOMATION_STATUS_LABELS: Record<string, string> = {
  active: '実行中', running: '実行中', executing: '実行中', in_progress: '実行中',
  paused: '一時停止', suspended: '一時停止', deferred: '一時停止',
  waiting: '待機中', awaiting: '待機中', awaiting_response: '待機中', queued: '待機中',
  completed: '完了', done: '完了', finished: '完了', succeeded: '完了',
  failed: '失敗', error: '失敗',
  cleared: 'なし', stopped: '停止', inactive: '停止', idle: '停止',
  unknown: '不明',
};

const labelOf = (table: Record<string, string>, value: unknown, fallback: string): string => {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return key && Object.hasOwn(table, key) ? table[key] : fallback;
};

/** Short Japanese label for a subagent/delegation status (unknown -> 不明). */
export function subagentStatusLabel(status: unknown): string {
  return labelOf(SUBAGENT_STATUS_LABELS, status, '不明');
}

/** Short Japanese label for a background process status. */
export function processStatusLabel(status: unknown): string {
  return labelOf(PROCESS_STATUS_LABELS, status, '不明');
}

/** Short Japanese label for a goal / loop / heartbeat status. */
export function automationStatusLabel(status: unknown): string {
  return labelOf(AUTOMATION_STATUS_LABELS, status, '不明');
}

export function automationKindLabel(kind: AutomationKind): string {
  return kind === 'goal' ? 'ゴール' : kind === 'loop' ? 'ループ' : 'ハートビート';
}

// ---------------------------------------------------------------- time helpers

/** Parse epoch seconds (numbers; ms-sized values are tolerated) or a date string into epoch seconds. */
export function toEpochSeconds(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value > 1e11 ? Math.floor(value / 1000) : value;
  }
  if (typeof value === 'string' && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) return toEpochSeconds(asNumber);
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed / 1000) : null;
  }
  return null;
}

/**
 * Short Japanese elapsed duration from epoch-second start/end stamps.
 * `nowMs` is milliseconds (`Date.now()`), `endedAt` epoch seconds; when `endedAt` is invalid the
 * duration runs up to `nowMs`. Returns '' for an invalid/missing start.
 */
export function formatElapsed(
  startedAt: number | null | undefined,
  nowMs: number = Date.now(),
  endedAt?: number | null,
): string {
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt) || startedAt <= 0) return '';
  const endMs = typeof endedAt === 'number' && Number.isFinite(endedAt) && endedAt > 0
    ? endedAt * 1000
    : nowMs;
  if (!Number.isFinite(endMs)) return '';
  const total = Math.max(0, Math.floor((endMs - startedAt * 1000) / 1000));
  if (total < 60) return `${total}秒`;
  if (total < 3600) return `${Math.floor(total / 60)}分`;
  if (total < 86400) {
    const hours = Math.floor(total / 3600), minutes = Math.floor((total % 3600) / 60);
    return minutes ? `${hours}時間${minutes}分` : `${hours}時間`;
  }
  return `${Math.floor(total / 86400)}日`;
}

// ---------------------------------------------------------------- running detection + sorting

/** Queued or running live children count as active work (matches the header running dot). */
export function isSubagentRunning(status: unknown): boolean {
  const key = typeof status === 'string' ? status.trim().toLowerCase() : '';
  return key === 'running' || key === 'queued';
}

export function isProcessRunning(process: Pick<ProcessView, 'status' | 'running'> | null | undefined): boolean {
  if (!process) return false;
  return process.running === true || process.status === 'running';
}

/** Any live (non-delegation) child queued/running or any background process running. */
export function anyExecutionRunning(
  subagents: readonly SubagentView[] | null | undefined,
  processes: readonly ProcessView[] | null | undefined,
): boolean {
  const subs = Array.isArray(subagents) ? subagents : [];
  const procs = Array.isArray(processes) ? processes : [];
  return subs.some((s) => s.origin === 'subagent' && isSubagentRunning(s.status))
    || procs.some((p) => isProcessRunning(p));
}

export interface ExecutionPollConditions {
  active: boolean;
  connected: boolean;
  sessionId: string | null;
  running: boolean;
  busy: boolean;
}

/** Auto-refresh timer condition: sheet visible while something is running or a chat turn is in progress. */
export function shouldPollExecution({ active, connected, sessionId, running, busy }: ExecutionPollConditions): boolean {
  return active && connected && !!sessionId && (running || busy);
}

/** A polling tick may refresh only while polling is appropriate and no refresh is already in flight. */
export function shouldStartExecutionPollTick(
  conditions: ExecutionPollConditions & { refreshing: boolean },
): boolean {
  return !conditions.refreshing && shouldPollExecution(conditions);
}

/** Can a live child be interrupted? (delegation rows and ended/terminal items are not addressable) */
export function canInterruptSubagent(subagent: Pick<SubagentView, 'origin' | 'status'> | null | undefined): boolean {
  return !!subagent && subagent.origin === 'subagent' && (subagent.status === 'running' || subagent.status === 'queued');
}

/** Can steering be sent now? Only a running child that reports accepting steer. */
export function canSteerSubagent(
  subagent: Pick<SubagentView, 'origin' | 'status' | 'acceptingSteer'> | null | undefined,
): boolean {
  return !!subagent && subagent.origin === 'subagent' && subagent.status === 'running' && subagent.acceptingSteer === true;
}

function subagentRank(status: SubagentDisplayStatus): number {
  if (status === 'running') return 0;
  if (status === 'queued') return 1;
  if (status === 'ended') return 3;
  return 2;
}

/** Running first, then queued, terminal rows, and retained ended rows last (recency desc, id tiebreak). */
export function sortSubagents(subagents: readonly SubagentView[]): SubagentView[] {
  return [...subagents].sort((a, b) =>
    subagentRank(a.status) - subagentRank(b.status)
    || (b.endedAt ?? b.startedAt ?? 0) - (a.endedAt ?? a.startedAt ?? 0)
    || a.id.localeCompare(b.id));
}

export function sortProcesses(processes: readonly ProcessView[]): ProcessView[] {
  return [...processes].sort((a, b) =>
    Number(b.running) - Number(a.running)
    || (b.startedAt ?? 0) - (a.startedAt ?? 0)
    || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------- errors / unavailable

const errorMessageText = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : '';
};

/** JSON-RPC method-not-found (`-32601`), via JsonRpcGatewayError or a plain error carrying `code`. */
export function isMethodNotFound(error: unknown): boolean {
  if (error instanceof JsonRpcGatewayError) return error.code === JSON_RPC_METHOD_NOT_FOUND;
  const code = (error as { code?: unknown } | null)?.code;
  return code === JSON_RPC_METHOD_NOT_FOUND;
}

/** Method not found OR the demo backend's "not available in demo mode" refusal. */
export function isExecutionUnavailable(error: unknown): boolean {
  return isMethodNotFound(error) || errorMessageText(error).includes(DEMO_UNAVAILABLE_MESSAGE);
}

export type ExecutionErrorKind =
  | 'unavailable' | 'not_found' | 'process_not_found' | 'permission' | 'invalid_params' | 'stale' | 'generic';

export function executionErrorKind(error: unknown): ExecutionErrorKind {
  if (isExecutionUnavailable(error)) return 'unavailable';
  const rawReason = jsonRpcErrorReason(error);
  const reason = typeof rawReason === 'string'
    ? rawReason.toLowerCase()
    : typeof (error as { data?: { reason?: unknown } } | null)?.data?.reason === 'string'
      ? String((error as { data: { reason: string } }).data.reason).toLowerCase()
      : '';
  const rawCode = (error as { code?: unknown } | null)?.code;
  const code = typeof rawCode === 'number' && Number.isFinite(rawCode) ? rawCode : undefined;
  const message = errorMessageText(error).toLowerCase();
  if (reason === 'process_not_found' || reason.startsWith('process_not_found') || code === 4044 || message.includes('process_not_found')) {
    return 'process_not_found';
  }
  if (reason === 'not_found' || reason.includes('not_found') || code === 4001 || message === 'not_found'
    || message.includes('session not found') || message.includes('session_not_found')) {
    return 'not_found';
  }
  if (reason === 'permission_denied' || reason === 'forbidden' || reason === 'unauthorized'
    || reason.includes('permission') || code === 401 || code === 403
    || /\bpermission\b|permission denied|forbidden|unauthorized/.test(message)) {
    return 'permission';
  }
  if (reason === 'stale_generation' || reason === 'execution_not_ready') return 'stale';
  if (reason === 'invalid_params' || reason.startsWith('invalid_params')
    || code === 4000 || code === 4002 || code === 4004 || code === 4012
    || message === 'invalid_params') {
    return 'invalid_params';
  }
  return 'generic';
}

/** User-facing Japanese message for an Execution RPC/action error. */
export function executionErrorMessage(error: unknown): string {
  switch (executionErrorKind(error)) {
    case 'unavailable': return EXECUTION_UNAVAILABLE_MESSAGE;
    case 'process_not_found': return 'プロセスが見つかりませんでした（すでに終了した可能性があります）';
    case 'not_found': return '会話が見つかりませんでした（開き直してください）';
    case 'permission': return 'この操作を行う権限がありません';
    case 'invalid_params': return '入力内容を確認してください';
    case 'stale': return '会話の状態が更新されました。もう一度お試しください';
    default: return '操作に失敗しました';
  }
}

// ---------------------------------------------------------------- connection key

/**
 * Connection identity for Execution requests/state: account/server identity (same exclusions as
 * Kanban: transient connection state is ignored so a same-account reconnect keeps the key)
 * plus profile and runtime session id.
 */
export function executionConnectionKey(
  auth: KanbanServerIdentity,
  owner: KanbanOwnerIdentity,
  profile: string,
  sessionId: string | null,
): string {
  return [kanbanConnectionKey(auth, owner), profile, sessionId ?? ''].join('\n');
}

// ---------------------------------------------------------------- ended-subagent retention

/** True when a retained item is a normalized SubagentView record we can safely merge. */
const isSubagentRecord = (value: unknown): value is SubagentView =>
  !!value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string'
  && (value as { id: string }).id.length > 0;

/**
 * Merge a fresh `subagent.list` snapshot with the previous list, retaining live children that
 * disappeared as neutral `ended` rows (with an ended-at timestamp) instead of inventing a terminal
 * status. Failed delegation rows disappear when the server stops returning them; retained ended
 * rows persist and are capped (newest first) at `cap` (default 20).
 */
export function mergeSubagentList(
  previous: readonly SubagentView[] | null | undefined,
  fresh: readonly SubagentView[] | null | undefined,
  options: { nowSeconds?: number; cap?: number } = {},
): SubagentView[] {
  const nowSeconds = typeof options.nowSeconds === 'number' && Number.isFinite(options.nowSeconds)
    ? Math.floor(options.nowSeconds)
    : Math.floor(Date.now() / 1000);
  const cap = typeof options.cap === 'number' && Number.isFinite(options.cap)
    ? Math.max(0, Math.trunc(options.cap))
    : MAX_RETAINED_ENDED_SUBAGENTS;
  const freshList = Array.isArray(fresh) ? fresh.filter(isSubagentRecord) : [];
  const previousList = Array.isArray(previous) ? previous.filter(isSubagentRecord) : [];
  const freshIds = new Set(freshList.map((item) => item.id));
  const ended: SubagentView[] = [];
  const seen = new Set<string>();
  for (const item of previousList) {
    if (freshIds.has(item.id) || seen.has(item.id)) continue;
    if (item.origin !== 'subagent') continue;
    seen.add(item.id);
    const alreadyEnded = item.status === 'ended';
    const endedAt = typeof item.endedAt === 'number' && Number.isFinite(item.endedAt) && item.endedAt > 0
      ? item.endedAt
      : nowSeconds;
    if (alreadyEnded) {
      ended.push({ ...item, statusLabel: subagentStatusLabel('ended'), acceptingSteer: false, retained: true });
    } else {
      ended.push({
        ...item,
        status: 'ended',
        statusLabel: subagentStatusLabel('ended'),
        endedAt,
        acceptingSteer: false,
        retained: true,
      });
    }
  }
  ended.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0) || a.id.localeCompare(b.id));
  return sortSubagents([...freshList.map((item) => ({ ...item })), ...ended.slice(0, cap)]);
}

// ---------------------------------------------------------------- section state

export type SectionOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; unavailable: boolean; message: string };

export function idleSection<T>(): SectionState<T> {
  return { status: 'idle', data: null, error: null };
}

/** Starting a fetch: only idle/loading sections change; ready/unavailable/error stay flicker-free. */
export function beginSection<T>(section: SectionState<T>): SectionState<T> {
  return section.status === 'idle' || section.status === 'loading'
    ? { ...section, status: 'loading', error: null }
    : section;
}

/** Apply one section's settled outcome without touching sibling sections. */
export function applySectionOutcome<T>(
  previous: SectionState<T>,
  outcome: SectionOutcome<T>,
  merge?: (old: T | null, fresh: T) => T,
): SectionState<T> {
  if (outcome.ok) {
    return { status: 'ready', data: merge ? merge(previous.data, outcome.data) : outcome.data, error: null };
  }
  if (outcome.unavailable) return { status: 'unavailable', data: previous.data, error: null };
  return { status: 'error', data: previous.data, error: outcome.message };
}

export function sectionError(error: unknown): { ok: false; unavailable: boolean; message: string } {
  return { ok: false, unavailable: isExecutionUnavailable(error), message: executionErrorMessage(error) };
}

/** Capture one request's outcome so sibling sections still apply when this one fails. */
export async function captureSection<T>(task: () => Promise<T>): Promise<SectionOutcome<T>> {
  try {
    return { ok: true, data: await task() };
  } catch (error) {
    return sectionError(error);
  }
}

// ---------------------------------------------------------------- action messages

export function steerResultMessage(status: SteerStatus): ActionResult {
  return status === 'queued'
    ? { ok: true, message: 'ステアリングを送信しました' }
    : { ok: false, message: 'ステアリングを受け付けられませんでした' };
}

export function interruptResultMessage(found: boolean): ActionResult {
  return found
    ? { ok: true, message: 'サブエージェントを中断しました' }
    : { ok: false, message: 'サブエージェントはすでに終了しています' };
}

export function killResultMessage(status: ProcessKillStatus, error?: string | null): ActionResult {
  switch (status) {
    case 'killed': return { ok: true, message: 'プロセスを停止しました' };
    case 'already_exited': return { ok: false, message: 'プロセスはすでに終了しています' };
    case 'not_found': return { ok: false, message: 'プロセスが見つかりませんでした' };
    default: {
      const detail = typeof error === 'string' && error.trim() ? error.trim() : '';
      return { ok: false, message: detail ? `プロセスを停止できませんでした（${detail}）` : 'プロセスを停止できませんでした' };
    }
  }
}

export function stopResultMessage(killed: number, delegations = 0): ActionResult {
  const k = typeof killed === 'number' && Number.isFinite(killed) && killed > 0 ? Math.trunc(killed) : 0;
  const d = typeof delegations === 'number' && Number.isFinite(delegations) && delegations > 0 ? Math.trunc(delegations) : 0;
  if (!k && !d) return { ok: false, message: '停止するプロセスはありませんでした' };
  if (!k && d) return { ok: true, message: `実行中の委任を${d}件中断しました` };
  const extra = d ? `（委任を${d}件中断）` : '';
  return { ok: true, message: `バックグラウンドプロセスを${k}件停止しました${extra}` };
}

export function delegationPauseResultMessage(paused: boolean): ActionResult {
  return { ok: true, message: paused ? '新しい委任を一時停止しました' : '新しい委任の一時停止を解除しました' };
}

