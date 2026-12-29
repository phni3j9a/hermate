// Server System administration (#291): raw authenticated REST + safety decisions (pure TS).
// - Update sends only `{}`; 200 is not success. Acceptance != completion; success needs a receipt
//   matching the tracked action_id with finished_at + outcome. Disconnects keep polling; reconnect
//   alone is never success. Gateway restart needs exit_code 0 AND fresh /api/status recovery.
// - 404/405 + nanoHermes are unsupported, 401/403 auth, transport errors temporary.
// - TEST_PROFILE_ONLY is imported (never overridden). Trackers are per currentAccount() and an API
//   instance is bound to its account, so sign-out/demo/connection changes cannot apply old actions.
import type { BackendKind, HermesClient } from '../transport/client';
import { TEST_PROFILE_ONLY } from '../transport/client';
import { isOwnProfileAlias, UnsafeProfileTargetError } from '../transport/profile-guard';
import { currentAccount } from '../../storage/account-data';

export type SystemClient = Pick<HermesClient, 'requestJson'> & { getSnapshot(): { kind: BackendKind } };

// ---------------------------------------------------------------- errors
export type SystemErrorKind = 'unsupported' | 'auth' | 'temporary' | 'read-only' | 'conflict' | 'stale' | 'request';

export class SystemApiError extends Error {
  readonly kind: SystemErrorKind;
  readonly status?: number;
  readonly detail?: string;
  constructor(message: string, kind: SystemErrorKind, status?: number, detail?: string) {
    super(message);
    this.name = 'SystemApiError';
    this.kind = kind;
    if (status !== undefined) this.status = status;
    if (detail !== undefined) this.detail = detail;
  }
}

export function toSystemError(error: unknown): SystemApiError {
  if (error instanceof SystemApiError) return error;
  const rec = (typeof error === 'object' && error ? error : {}) as { status?: unknown; detail?: unknown; message?: unknown };
  const message = typeof rec.message === 'string' ? rec.message : String(error ?? '');
  const detail = typeof rec.detail === 'string' && rec.detail ? rec.detail : undefined;
  if (error instanceof UnsafeProfileTargetError) return new SystemApiError(error.message, 'request', undefined, error.message);
  if (message === 'Test authority required') return new SystemApiError('テストモード中はシステム操作を変更できません', 'read-only', undefined, message);
  if (message === 'No HTTP session') return new SystemApiError('HTTP でのサインインが必要です', 'auth');
  if (message === 'デモモードでは利用できません') return new SystemApiError(message, 'unsupported', undefined, message);
  if (message === 'Cancelled') return new SystemApiError('接続先が変わったため操作を中断しました', 'stale');
  const status = typeof rec.status === 'number' ? rec.status : undefined;
  if (status === 401 || status === 403) return new SystemApiError(detail ?? 'サインインが必要です', 'auth', status, detail);
  if (status === 404 || status === 405) return new SystemApiError(detail ?? 'このサーバーはこの機能に対応していません', 'unsupported', status, detail);
  if (status === 409) return new SystemApiError(detail ?? 'サーバーの状態が変わりました', 'conflict', status, detail);
  if (status !== undefined) {
    if (status === 408 || status === 429 || status === 502 || status === 503 || status === 504) {
      return new SystemApiError(detail ?? 'サーバーと一時的に通信できませんでした', 'temporary', status, detail ?? message);
    }
    return new SystemApiError(detail ?? `リクエストに失敗しました (HTTP ${status})`, 'request', status, detail ?? message);
  }
  return new SystemApiError(detail ?? (message || 'サーバーと通信できませんでした'), 'temporary', undefined, detail ?? message);
}

export function systemErrorMessage(error: unknown): string {
  const err = toSystemError(error);
  switch (err.kind) {
    case 'unsupported': return 'このサーバーはこの機能に対応していません。';
    case 'auth': return 'サインインが必要です。接続を確認してからもう一度お試しください。';
    case 'temporary': return 'サーバーと通信できませんでした。時間をおいて再度お試しください。';
    case 'read-only': return 'テストモード中はシステム操作を変更できません。';
    case 'stale': return '接続先が変わったため操作を中断しました。画面を開き直してください。';
    default: return err.detail ?? err.message;
  }
}

// ---------------------------------------------------------------- REST response types (raw snake_case, optional fields)
export interface ServerSystemStatus {
  version?: string; release_date?: string; auth_required?: boolean; can_update_hermes?: boolean;
  capabilities?: unknown; gateway_busy?: boolean; gateway_drainable?: boolean;
  gateway_running?: boolean; gateway_state?: string | null; gateway_updated_at?: string | null;
  gateway_heartbeat_stale_s?: number | null; gateway_shared_with?: string[] | null;
  active_agents?: number; active_sessions?: number; gateway_mode?: string | null;
  overall?: string; components?: Record<string, { status?: string; state?: string; [key: string]: unknown } | undefined>;
  memory?: Record<string, unknown>; disk?: Record<string, unknown>; profiles?: string[];
  [key: string]: unknown;
}
export interface SystemSupport { nano: boolean; old: boolean; writable: boolean; updateWritable: boolean }
export interface HostStats {
  os?: string; platform?: string; arch?: string; hostname?: string; hermes_version?: string; cpu_count?: number | null;
  python_version?: string; psutil?: boolean; cpu_percent?: number; load_avg?: number[]; uptime_seconds?: number;
  memory?: { total?: number; available?: number; used?: number; percent?: number; [key: string]: unknown };
  disk?: { total?: number; used?: number; free?: number; percent?: number; [key: string]: unknown };
  process?: { pid?: number; rss?: number; create_time?: number; num_threads?: number; [key: string]: unknown };
  [key: string]: unknown;
}
export interface ActiveProfiles { active?: string; current?: string; [key: string]: unknown }
export interface UpdateCommit { sha?: string; summary?: string; author?: string; at?: number; [key: string]: unknown }
export interface UpdateCheck {
  install_method?: string; current_version?: string; behind?: number | null; update_available?: boolean;
  can_apply?: boolean; channel_selectable?: boolean; update_command?: string; message?: string | null;
  channel?: string; branch?: string; source_version?: string; ahead_of_release?: boolean; held?: unknown;
  rollback_to?: string | null; commits?: UpdateCommit[];
  [key: string]: unknown;
}
export function isNanoHermesStatus(status: ServerSystemStatus | null | undefined): boolean {
  if (!status || typeof status !== 'object') return false;
  const version = typeof status.version === 'string' ? status.version.trim().toLowerCase() : '';
  return status.backend === 'nanohermes' || version === 'nanohermes-v1' || Object.prototype.hasOwnProperty.call(status, 'capabilities');
}
export function serverSystemSupport(status: ServerSystemStatus | null | undefined, kind?: BackendKind): SystemSupport {
  const nano = kind === 'nanohermes' || isNanoHermesStatus(status);
  const extended = !!status && (
    typeof status.gateway_running === 'boolean' || typeof status.can_update_hermes === 'boolean'
    || status.overall === 'ok' || status.overall === 'degraded' || status.components !== undefined
  );
  const writable = extended && !nano && !TEST_PROFILE_ONLY;
  return { nano, old: !nano && !extended, writable, updateWritable: writable && status?.can_update_hermes !== false };
}
export type UpdateCheckState = 'available' | 'rollback' | 'up-to-date' | 'held' | 'not-applicable' | 'unreachable' | 'unknown';
export function updateCheckState(check: UpdateCheck): UpdateCheckState {
  if (check.can_apply === false) return 'not-applicable';
  if (check.behind === null) return 'unreachable';
  if (check.behind === 0) return check.held ? 'held' : 'up-to-date';
  if (check.update_available === true && check.can_apply === true) return check.rollback_to ? 'rollback' : 'available';
  return 'unknown';
}
const checkAllowsUpdate = (check: UpdateCheck | null | undefined): boolean =>
  !!check && check.update_available === true && check.can_apply === true
  && (check.behind === undefined || (typeof check.behind === 'number' && check.behind !== 0));
/** The only gate for offering/running an update. */
export function canApplyUpdate(status: ServerSystemStatus | null | undefined, check: UpdateCheck | null | undefined): boolean {
  return serverSystemSupport(status).updateWritable && checkAllowsUpdate(check);
}
export interface ActiveWorkItem {
  kind?: string; title?: string; profile?: string; model?: string; current_tool?: string | null;
  session_key?: string; session_id?: string; elapsed_s?: number; waiting_for_user?: boolean;
  pid?: number; job_id?: string | null; work_id?: string | null;
  [key: string]: unknown;
}
export interface ActiveWork { active_work?: ActiveWorkItem[]; count?: number; [key: string]: unknown }
export type UpdateOutcome = 'running' | 'success' | 'partial' | 'failed' | 'refused' | 'interrupted';
export type TerminalOutcome = Exclude<UpdateOutcome, 'running'>;
export interface UpdateReceiptSummary {
  outcome?: UpdateOutcome | string; started_at?: string | null; finished_at?: string | null;
  action_id?: string | null; pre_sha?: string | null; post_sha?: string | null; post_version?: string | null;
  fleet_states?: string[]; followups?: { step?: string; reason?: string }[]; user_action?: Record<string, unknown> | null;
  [key: string]: unknown;
}
export interface UpdateReceipt extends UpdateReceiptSummary {
  schema?: number; kind?: string; argv?: string[]; pid?: number; update_id?: string; correlation_id?: string | null;
  pre_update?: Record<string, unknown>; post_update?: Record<string, unknown>;
  steps?: { name?: string; ok?: boolean; detail?: string; at?: string }[];
  skips?: { name?: string; reason?: string; at?: string }[];
  gateway_restart?: Record<string, unknown>; fleet?: unknown[];
}
export interface UpdateReceiptEnvelope { receipt?: UpdateReceipt; summary?: UpdateReceiptSummary; [key: string]: unknown }
export interface UpdateStatus {
  name?: string; running?: boolean; exit_code?: number | null; pid?: number | null; lines?: string[];
  action_id?: string; waiting_for_idle?: boolean; can_cancel?: boolean; cancelling?: boolean; cancelled?: boolean;
  wait_remaining_s?: number | null; active_work?: ActiveWorkItem[]; receipt?: UpdateReceiptSummary;
  [key: string]: unknown;
}
export interface GatewayRestartStatus {
  name?: string; running?: boolean; exit_code?: number | null; pid?: number | null; lines?: string[];
  [key: string]: unknown;
}

export function receiptSummaryOf(envelope: UpdateReceiptEnvelope | null | undefined): UpdateReceiptSummary | null {
  if (!envelope) return null;
  const summary = envelope.summary;
  if (summary && typeof summary === 'object' && !Array.isArray(summary)) return summary;
  const receipt = envelope.receipt;
  return receipt && typeof receipt === 'object' && !Array.isArray(receipt) ? receipt : null;
}

// ---------------------------------------------------------------- pure decisions
const TERMINAL_OUTCOMES: readonly TerminalOutcome[] = ['success', 'partial', 'failed', 'refused', 'interrupted'];

/** A receipt outcome only when it belongs to this action and is finished. */
export function terminalReceiptOutcome(
  summary: UpdateReceiptSummary | null | undefined,
  actionId: string | null | undefined,
): TerminalOutcome | null {
  if (!summary || !actionId || summary.action_id !== actionId) return null;
  if (typeof summary.finished_at !== 'string' || !summary.finished_at.trim()) return null;
  const outcome = summary.outcome;
  return typeof outcome === 'string' && (TERMINAL_OUTCOMES as readonly string[]).includes(outcome)
    ? outcome as TerminalOutcome : null;
}

/** A receipt for this action that explicitly still reports it running (delayed final receipt). */
export function runningReceiptFor(
  summary: UpdateReceiptSummary | null | undefined,
  actionId: string | null | undefined,
): boolean {
  return !!summary && !!actionId && summary.action_id === actionId && summary.outcome === 'running';
}

export type UpdateTerminalPhase = 'succeeded' | 'partial' | 'failed' | 'refused' | 'cancelled' | 'interrupted' | 'unconfirmed';
export interface UpdateTerminalDecision { phase: UpdateTerminalPhase; receipt: UpdateReceiptSummary | null }
const PHASE_BY_OUTCOME: Record<TerminalOutcome, UpdateTerminalPhase> = {
  success: 'succeeded', partial: 'partial', failed: 'failed', refused: 'refused', interrupted: 'interrupted',
};

/** Terminal decision for a non-running action. Receipts for other actions never certify success. */
export function resolveUpdateTerminal(
  status: Pick<UpdateStatus, 'running' | 'exit_code' | 'cancelled' | 'receipt'> | null | undefined,
  receipt: UpdateReceiptSummary | null | undefined,
  actionId: string | null,
): UpdateTerminalDecision {
  let matched: UpdateReceiptSummary | null = null;
  let matchedOutcome: TerminalOutcome | null = null;
  for (const candidate of [receipt ?? null, status?.receipt ?? null]) {
    const outcome = terminalReceiptOutcome(candidate, actionId);
    if (outcome) { matched = candidate; matchedOutcome = outcome; break; }
  }
  if (status?.cancelled === true) return { phase: 'cancelled', receipt: matched };
  if (matchedOutcome) return { phase: PHASE_BY_OUTCOME[matchedOutcome], receipt: matched };
  if (status && typeof status.exit_code === 'number' && status.exit_code !== 0) return { phase: 'failed', receipt: null };
  return { phase: 'unconfirmed', receipt: null };
}

/** /api/status recovery proof: gateway running, fresh updated_at, no stale heartbeat, not starting/stopped. */
export function gatewayRecovered(status: ServerSystemStatus | null | undefined, baselineUpdatedAt: string | null): boolean {
  if (!status || status.gateway_running !== true) return false;
  if (status.gateway_state !== 'running' && status.gateway_state !== 'degraded') return false;
  if (status.gateway_heartbeat_stale_s != null) return false;
  const updated = status.gateway_updated_at;
  return typeof updated === 'string' && updated.trim() !== '' && updated !== baselineUpdatedAt;
}

/** How long to wait for /api/status recovery after the restart action has ended. */
export const GATEWAY_RECOVERY_TIMEOUT_MS = 60_000;

const gatewayPidOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

export type GatewayRestartPhase =
  | 'idle' | 'starting' | 'running' | 'recovering' | 'disconnected'
  | 'succeeded' | 'failed' | 'refused' | 'unconfirmed';

/**
 * Both the matching action result (same pid, exit_code 0) and /api/status recovery must agree before success.
 * Missing pids (older servers / lost POST response) never certify success or failure; a different pid is not
 * attributed to this attempt and keeps waiting until the recovery deadline.
 */
export function evaluateGatewayRestart(
  actionStatus: Pick<GatewayRestartStatus, 'running' | 'exit_code' | 'pid'> | null | undefined,
  systemStatus: ServerSystemStatus | null | undefined,
  baselineUpdatedAt: string | null,
  expectedPid: number | null,
): GatewayRestartPhase {
  if (!actionStatus) return 'unconfirmed';
  const actionPid = gatewayPidOf(actionStatus.pid);
  const expected = gatewayPidOf(expectedPid);
  if (expected === null || actionPid === null) return 'unconfirmed';
  if (expected !== actionPid) return 'recovering';
  if (actionStatus.running === true) return 'running';
  if (actionStatus.running !== false) return 'unconfirmed';
  const recovered = gatewayRecovered(systemStatus, baselineUpdatedAt);
  if (actionStatus.exit_code === 0) return recovered ? 'succeeded' : 'recovering';
  if (actionStatus.exit_code === null || actionStatus.exit_code === undefined) return recovered ? 'unconfirmed' : 'recovering';
  return 'failed';
}

function gatewayUnconfirmedReason(actionStatus: GatewayRestartStatus | null, expectedPid: number | null): string {
  const actionPid = gatewayPidOf(actionStatus?.pid);
  const expected = gatewayPidOf(expectedPid);
  if (expected === null) return '再起動の受付 PID を確認できないため、結果を確認できませんでした。';
  if (actionPid === null) return '再起動コマンドの PID を確認できないため、結果を確認できませんでした。';
  if (actionPid !== expected) return '別の Gateway 再起動の結果のため、この操作の結果を確認できませんでした。';
  if (actionStatus?.exit_code === null || actionStatus?.exit_code === undefined) {
    return '再起動コマンドの終了コードを確認できないため、結果を確認できませんでした。';
  }
  return 'Gateway の再起動結果を確認できませんでした。';
}

function gatewayRecoveryTimeoutReason(systemStatus: ServerSystemStatus | null, baselineUpdatedAt: string | null): string {
  const seconds = Math.round(GATEWAY_RECOVERY_TIMEOUT_MS / 1000);
  const prefix = `Gateway の復帰を ${seconds} 秒待ちましたが確認できませんでした`;
  if (!systemStatus || systemStatus.gateway_running !== true) {
    const state = nonEmpty(systemStatus?.gateway_state);
    if (state === 'stopped') return `${prefix}（Gateway は停止しています）。`;
    if (state === 'starting') return `${prefix}（Gateway は起動中のままです）。`;
    return `${prefix}（Gateway は実行されていません）。`;
  }
  if (systemStatus.gateway_state !== 'running' && systemStatus.gateway_state !== 'degraded') {
    return `${prefix}（Gateway の状態: ${nonEmpty(systemStatus.gateway_state) ?? '不明'}）。`;
  }
  if (systemStatus.gateway_heartbeat_stale_s != null) {
    return `${prefix}（ハートビートが ${systemStatus.gateway_heartbeat_stale_s} 秒更新されていません）。`;
  }
  const updated = systemStatus.gateway_updated_at;
  if (typeof updated !== 'string' || !updated.trim()) return `${prefix}（Gateway の状態更新時刻を取得できません）。`;
  if (updated === baselineUpdatedAt) return `${prefix}（Gateway の状態更新時刻が更新されていません）。`;
  return `${prefix}。`;
}

// ---------------------------------------------------------------- confirmation copy + view wording
export interface ConfirmCopy { title: string; body: string; confirmLabel: string }
export interface SystemView { title: string; detail: string | null; tone: 'ok' | 'busy' | 'idle' | 'warn' | 'error' }

const sharedProfilesText = (status: ServerSystemStatus | null): string | null =>
  Array.isArray(status?.gateway_shared_with) && status.gateway_shared_with.length ? status.gateway_shared_with.join('、') : null;
const workCount = (activeWork: ActiveWork | null | undefined): number | null => {
  if (!activeWork) return null;
  return typeof activeWork.count === 'number' ? activeWork.count : Array.isArray(activeWork.active_work) ? activeWork.active_work.length : null;
};

export function gatewayRestartConfirmation(status: ServerSystemStatus | null, activeWork?: ActiveWork | null): ConfirmCopy {
  const sessions = status?.active_sessions;
  const agents = status?.active_agents;
  const work = workCount(activeWork);
  const shared = sharedProfilesText(status);
  const lines = [
    sessions != null || agents != null
      ? `実行中のセッション: ${sessions ?? '不明'} 件 / アクティブなエージェント: ${agents ?? '不明'} 件`
      : '実行中の件数は確認できませんでした。',
    work !== null && work > 0 ? `実行中の作業: ${work} 件` : null,
    shared ? `共有プロファイル: ${shared}。すべてに影響します。`
      : status?.gateway_mode === 'multiplex' ? '共有 Gateway を再起動します。' : 'この接続先の Gateway を再起動します。',
    status?.gateway_heartbeat_stale_s != null ? `Gateway のハートビートが ${status.gateway_heartbeat_stale_s} 秒更新されていません。` : null,
    'Gateway を --interrupt で再起動します。会話や処理が中断され、一時的に接続が切れることがあります。',
  ].filter(Boolean);
  return { title: 'Gateway を再起動しますか？', body: lines.join('\n'), confirmLabel: '再起動' };
}

export function updateConfirmation(
  check: UpdateCheck | null,
  status: ServerSystemStatus | null,
  activeWork?: ActiveWork | null,
): ConfirmCopy {
  const work = workCount(activeWork);
  const shared = sharedProfilesText(status);
  const current = check?.current_version ?? '不明';
  const target = check ? check.rollback_to ?? check.source_version : null;
  const lines = [
    check ? `現在のバージョン: ${current}${target ? ` / 更新後: ${target}` : ''}` : '更新内容を確認できませんでした。',
    check?.rollback_to ? `このビルドは配布版より新しいため、更新すると ${check.rollback_to} に戻ります。` : null,
    check?.behind && check.behind > 0 ? `取り込まれる変更: ${check.behind} 件` : null,
    work === null ? '実行中の作業: 確認できません（更新は作業の完了を待つ場合があります）。'
      : work > 0 ? `実行中の作業: ${work} 件。これらが完了するまで更新は待機します。` : '実行中の作業はありません。',
    shared ? `共有プロファイル: ${shared}。` : null,
    '強制オプションは使いません。更新時の再起動で作業が中断され、一時的に接続が切れることがあります。',
    '再接続後に完了記録（receipt）を確認します。',
  ].filter(Boolean);
  return { title: 'Hermes を更新しますか？', body: lines.join('\n'), confirmLabel: '更新' };
}

export type UpdatePhase =
  | 'idle' | 'starting' | 'accepted' | 'waiting' | 'running' | 'cancelling' | 'confirming' | 'disconnected' | 'unknown'
  | 'succeeded' | 'partial' | 'failed' | 'refused' | 'cancelled' | 'interrupted' | 'unconfirmed';

export interface UpdateRefusal { error?: string; message: string; update_command?: string | null }
export interface UpdateSnapshot {
  phase: UpdatePhase; actionId: string | null; status: UpdateStatus | null; receipt: UpdateReceiptSummary | null;
  refusal: UpdateRefusal | null; error: SystemApiError | null;
  active: boolean; canStart: boolean; canCancel: boolean;
}
export type UpdateStartResult =
  | { kind: 'accepted'; actionId: string | null; alreadyRunning: boolean; snapshot: UpdateSnapshot }
  | { kind: 'refused'; source: 'client' | 'server'; message: string; snapshot: UpdateSnapshot }
  | { kind: 'blocked'; snapshot: UpdateSnapshot }
  | { kind: 'uncertain'; error: SystemApiError; snapshot: UpdateSnapshot };
export type UpdateCancelResult =
  | { kind: 'accepted'; pendingExit: boolean; snapshot: UpdateSnapshot }
  | { kind: 'refused'; message: string; snapshot: UpdateSnapshot }
  | { kind: 'uncertain'; error: SystemApiError; snapshot: UpdateSnapshot };

export function isUpdateTrackingActive(phase: UpdatePhase): boolean {
  return phase === 'starting' || phase === 'accepted' || phase === 'waiting' || phase === 'running'
    || phase === 'cancelling' || phase === 'confirming' || phase === 'disconnected' || phase === 'unknown';
}

const lastLine = (status: UpdateStatus | GatewayRestartStatus | null): string | null =>
  Array.isArray(status?.lines) ? nonEmpty(status.lines.at(-1)) : null;

export function updateTrackingView(snapshot: UpdateSnapshot): SystemView {
  switch (snapshot.phase) {
    case 'idle': return { title: '更新は実行されていません', detail: null, tone: 'idle' };
    case 'starting': return { title: '更新を開始しています…', detail: null, tone: 'busy' };
    case 'accepted': return { title: '更新を受け付けました', detail: '完了を確認しています。', tone: 'busy' };
    case 'running': return { title: '更新中です', detail: lastLine(snapshot.status), tone: 'busy' };
    case 'waiting': {
      const remaining = snapshot.status?.wait_remaining_s;
      const count = Array.isArray(snapshot.status?.active_work) ? snapshot.status.active_work.length : 0;
      const detail = [remaining != null ? `残り約 ${remaining} 秒` : null, count ? `実行中の作業 ${count} 件` : null]
        .filter(Boolean).join('・');
      return { title: '実行中の作業の完了を待っています', detail: detail || null, tone: 'busy' };
    }
    case 'cancelling': return { title: 'キャンセルを確認しています', detail: '更新の終了を待っています。', tone: 'busy' };
    case 'confirming': return { title: '更新の完了記録を確認しています', detail: '結果を再確認しています。', tone: 'busy' };
    case 'disconnected': return { title: '接続が一時的に切れました', detail: '状態を自動で再確認しています。復帰だけでは完了とは判定しません。', tone: 'warn' };
    case 'unknown': return { title: '更新を開始したか確認しています', detail: snapshot.error?.message ?? null, tone: 'warn' };
    case 'succeeded': return { title: '更新が完了しました', detail: snapshot.receipt?.post_version ? `バージョン ${snapshot.receipt.post_version}` : null, tone: 'ok' };
    case 'partial': {
      const followups = snapshot.receipt?.followups;
      const owed = Array.isArray(followups) ? followups.map((item) => nonEmpty(item?.step)).filter(Boolean).join('、') : '';
      return { title: '更新は適用されましたが、追加の対応が必要です', detail: owed || snapshot.error?.message || null, tone: 'warn' };
    }
    case 'failed': return { title: '更新に失敗しました', detail: snapshot.status?.exit_code != null ? `終了コード ${snapshot.status.exit_code}` : snapshot.error?.message ?? null, tone: 'error' };
    case 'refused': return { title: '更新できませんでした', detail: snapshot.refusal?.message ?? snapshot.error?.message ?? null, tone: 'warn' };
    case 'cancelled': return { title: '更新はキャンセルされました', detail: '変更は適用されていません。', tone: 'idle' };
    case 'interrupted': return { title: '更新が中断されました', detail: '状態を確認してから再度お試しください。', tone: 'warn' };
    case 'unconfirmed': return { title: '更新の完了を確認できません', detail: snapshot.error?.message ?? '完了記録（receipt）を確認できませんでした。', tone: 'warn' };
  }
}

export interface GatewaySnapshot {
  phase: GatewayRestartPhase; baselineUpdatedAt: string | null; pid: number | null;
  status: GatewayRestartStatus | null; systemStatus: ServerSystemStatus | null;
  recovered: boolean; error: SystemApiError | null; active: boolean; canRestart: boolean;
}
export type GatewayRestartResult =
  | { kind: 'accepted'; pid: number | null; snapshot: GatewaySnapshot }
  | { kind: 'refused'; message: string; snapshot: GatewaySnapshot }
  | { kind: 'blocked'; snapshot: GatewaySnapshot }
  | { kind: 'uncertain'; error: SystemApiError; snapshot: GatewaySnapshot };

export function isGatewayRestartActive(phase: GatewayRestartPhase): boolean {
  return phase === 'starting' || phase === 'running' || phase === 'recovering' || phase === 'disconnected';
}

export function gatewayTrackingView(snapshot: GatewaySnapshot): SystemView {
  switch (snapshot.phase) {
    case 'idle': return { title: 'Gateway の再起動は実行されていません', detail: null, tone: 'idle' };
    case 'starting': return { title: 'Gateway を再起動しています…', detail: null, tone: 'busy' };
    case 'running': return { title: 'Gateway を再起動しています…', detail: lastLine(snapshot.status), tone: 'busy' };
    case 'recovering':
      return {
        title: 'Gateway の復帰を確認しています',
        detail: snapshot.pid != null && snapshot.status?.pid === snapshot.pid && snapshot.status.exit_code === 0 ? '再起動コマンドは完了しました。Gateway の復帰を待っています。' : '再起動の結果を確認しています。',
        tone: 'busy',
      };
    case 'disconnected': return { title: '接続が一時的に切れました', detail: '状態を自動で再確認しています。', tone: 'warn' };
    case 'succeeded': return { title: 'Gateway が復帰しました', detail: null, tone: 'ok' };
    case 'failed': return { title: 'Gateway の再起動に失敗しました', detail: snapshot.status?.exit_code != null ? `終了コード ${snapshot.status.exit_code}` : snapshot.error?.message ?? null, tone: 'error' };
    case 'refused': return { title: 'Gateway を再起動できませんでした', detail: snapshot.error?.message ?? null, tone: 'warn' };
    case 'unconfirmed':
      return {
        title: 'Gateway の再起動結果を確認できません',
        detail: snapshot.error?.message ?? (snapshot.recovered
          ? 'Gateway は稼働中ですが、再起動コマンドの結果を確認できませんでした。'
          : '再起動コマンドの結果を確認できませんでした。'),
        tone: 'warn',
      };
  }
}

// ---------------------------------------------------------------- account-scoped trackers + API
const UPDATE_PATH = '/api/hermes/update';
const UPDATE_CHECK_PATH = '/api/hermes/update/check?force=true';
const UPDATE_ACTIVE_WORK_PATH = '/api/hermes/update/active-work';
const UPDATE_CANCEL_PATH = '/api/hermes/update/cancel';
const UPDATE_RECEIPT_PATH = '/api/hermes/update/receipt';
const UPDATE_STATUS_PATH = '/api/actions/hermes-update/status';
const GATEWAY_RESTART_PATH = '/api/gateway/restart';
const GATEWAY_STATUS_PATH = '/api/actions/gateway-restart/status';
/** Finished-without-matching-receipt polls allowed before giving up (delayed receipt grace). */
const RECEIPT_RETRY_POLLS = 3;

interface UpdateState {
  phase: UpdatePhase; actionId: string | null; status: UpdateStatus | null;
  receipt: UpdateReceiptSummary | null; refusal: UpdateRefusal | null; error: SystemApiError | null;
  cancelRequested: boolean; cancelBusy: boolean; receiptPolls: number; pollGeneration: number;
}
interface GatewayState {
  phase: GatewayRestartPhase; baselineUpdatedAt: string | null; pid: number | null;
  status: GatewayRestartStatus | null; systemStatus: ServerSystemStatus | null;
  recovered: boolean; error: SystemApiError | null; recoveringSince: number | null; pollGeneration: number;
}
type Account = ReturnType<typeof currentAccount>;
interface Trackers { owner: Account; update: UpdateState; gateway: GatewayState }

const idleUpdateState = (): UpdateState => ({
  phase: 'idle', actionId: null, status: null, receipt: null, refusal: null, error: null,
  cancelRequested: false, cancelBusy: false, receiptPolls: 0, pollGeneration: 0,
});
const idleGatewayState = (): GatewayState => ({
  phase: 'idle', baselineUpdatedAt: null, pid: null, status: null, systemStatus: null, recovered: false, error: null,
  recoveringSince: null, pollGeneration: 0,
});
const EMPTY_UPDATE_SNAPSHOT: UpdateSnapshot = {
  phase: 'idle', actionId: null, status: null, receipt: null, refusal: null, error: null, active: false, canStart: true, canCancel: false,
};
const EMPTY_GATEWAY_SNAPSHOT: GatewaySnapshot = {
  phase: 'idle', baselineUpdatedAt: null, pid: null, status: null, systemStatus: null, recovered: false, error: null, active: false, canRestart: true,
};

const trackerMap = new WeakMap<SystemClient, Trackers>();
const trackersFor = (client: SystemClient, owner: Account): Trackers => {
  let current = trackerMap.get(client);
  if (!current || current.owner !== owner) {
    current = { owner, update: idleUpdateState(), gateway: idleGatewayState() };
    trackerMap.set(client, current);
  }
  return current;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const nonEmpty = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
const jsonPost = (body: unknown): RequestInit => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

const clearUpdateState = (u: UpdateState) => {
  u.phase = 'idle'; u.actionId = null; u.status = null; u.receipt = null; u.refusal = null;
  u.error = null; u.cancelRequested = false; u.cancelBusy = false; u.receiptPolls = 0;
  u.pollGeneration += 1;
};
const clearGatewayState = (g: GatewayState) => {
  g.phase = 'idle'; g.baselineUpdatedAt = null; g.pid = null; g.status = null; g.systemStatus = null; g.recovered = false;
  g.error = null; g.recoveringSince = null; g.pollGeneration += 1;
};

const updateSnapshot = (u: UpdateState, g: GatewayState): UpdateSnapshot => {
  const active = isUpdateTrackingActive(u.phase);
  return {
    phase: u.phase, actionId: u.actionId, status: u.status, receipt: u.receipt, refusal: u.refusal, error: u.error,
    active,
    canStart: !active && !isGatewayRestartActive(g.phase),
    canCancel: !!u.actionId && (u.phase === 'waiting' || u.phase === 'running')
      && u.status?.can_cancel === true && u.status?.cancelling !== true && !u.cancelRequested && !u.cancelBusy,
  };
};
const gatewaySnapshot = (u: UpdateState, g: GatewayState): GatewaySnapshot => {
  const active = isGatewayRestartActive(g.phase);
  return {
    phase: g.phase, baselineUpdatedAt: g.baselineUpdatedAt, pid: g.pid, status: g.status, systemStatus: g.systemStatus,
    recovered: g.recovered, error: g.error, active,
    canRestart: !active && !isUpdateTrackingActive(u.phase),
  };
};
const setRunning = (u: UpdateState, status: UpdateStatus) => {
  u.status = status; u.receipt = null; u.error = null; u.refusal = null; u.receiptPolls = 0;
  if (status.cancelling === true || (status.cancelled === true && status.running === true)) {
    u.phase = 'cancelling'; u.cancelRequested = true;
  } else {
    u.cancelRequested = false;
    u.phase = status.waiting_for_idle === true ? 'waiting' : 'running';
  }
};
const updateRefusal = (check: UpdateCheck, deniedByServer: boolean): UpdateRefusal => {
  const error = deniedByServer || check.behind == null || check.update_available !== true ? 'not_available' : 'cannot_apply';
  const message = (typeof check.message === 'string' ? check.message.trim() : '')
    || (deniedByServer ? 'このサーバーでは更新できません。'
      : check.behind == null ? '更新元に接続できないため、更新できません。' : 'この環境ではアプリから更新できません。');
  return { error, message, update_command: typeof check.update_command === 'string' ? check.update_command : null };
};

export interface SystemApi {
  readonly writesAllowed: boolean;
  fetchStatus(): Promise<ServerSystemStatus>;
  fetchStats(): Promise<HostStats>;
  fetchActiveProfiles(): Promise<ActiveProfiles>;
  fetchUpdateCheck(): Promise<UpdateCheck>;
  fetchActiveWork(): Promise<ActiveWork>;
  fetchUpdateStatus(actionId?: string | null): Promise<UpdateStatus>;
  fetchUpdateReceipt(): Promise<UpdateReceiptEnvelope | null>;
  fetchGatewayRestartStatus(): Promise<GatewayRestartStatus>;
  getUpdateTracking(): UpdateSnapshot;
  startUpdate(check: UpdateCheck): Promise<UpdateStartResult>;
  refreshUpdateTracking(): Promise<UpdateSnapshot>;
  cancelUpdate(): Promise<UpdateCancelResult>;
  getGatewayTracking(): GatewaySnapshot;
  restartGateway(profile?: string): Promise<GatewayRestartResult>;
  refreshGatewayTracking(): Promise<GatewaySnapshot>;
  recheckGatewayTracking(): Promise<GatewaySnapshot>;
}

export function createSystemApi(client: SystemClient): SystemApi {
  const owner = currentAccount();
  const checkOwner = () => { if (currentAccount() !== owner) throw new SystemApiError('接続先が変わったため操作を中断しました', 'stale'); };
  const state = (): Trackers => { checkOwner(); return trackersFor(client, owner); };
  const writable = () => {
    if (TEST_PROFILE_ONLY) throw new SystemApiError('テストモード中はシステム操作を変更できません', 'read-only', undefined, 'Test authority required');
  };
  const call = async (path: string, init?: RequestInit): Promise<unknown> => {
    checkOwner();
    // runtime.describe may identify nanoHermes even after the management screen has opened.
    if (path !== '/api/status' && client.getSnapshot().kind === 'nanohermes') {
      throw new SystemApiError('nanoHermes ではシステム管理を利用できません。', 'unsupported');
    }
    try {
      const raw = await client.requestJson<unknown>(path, init);
      checkOwner();
      return raw;
    } catch (error) { throw toSystemError(error); }
  };
  const fetchObject = async <T extends object>(path: string, init?: RequestInit): Promise<T> => {
    const rec = asRecord(await call(path, init));
    if (!rec) throw new SystemApiError('サーバーの応答を解釈できませんでした', 'request');
    return rec as T;
  };
  const fetchStatus = () => fetchObject<ServerSystemStatus>('/api/status');
  const fetchGatewayRestartStatus = () => fetchObject<GatewayRestartStatus>(GATEWAY_STATUS_PATH);
  const fetchUpdateStatus = (actionId?: string | null): Promise<UpdateStatus> => {
    const id = nonEmpty(actionId);
    return fetchObject<UpdateStatus>(id ? `${UPDATE_STATUS_PATH}?action_id=${encodeURIComponent(id)}` : UPDATE_STATUS_PATH);
  };
  const fetchUpdateReceipt = async (): Promise<UpdateReceiptEnvelope | null> => {
    try { return await fetchObject<UpdateReceiptEnvelope>(UPDATE_RECEIPT_PATH); }
    catch (error) { if (error instanceof SystemApiError && error.status === 404) return null; throw error; }
  };
  const failUpdate = (u: UpdateState, g: GatewayState, error: unknown, status?: UpdateStatus): UpdateSnapshot => {
    const err = toSystemError(error);
    if (err.kind === 'stale') throw err;
    if (status) u.status = status;
    if (err.kind === 'temporary') { u.phase = 'disconnected'; u.error = err; return updateSnapshot(u, g); }
    u.phase = 'unconfirmed'; u.error = err; u.receiptPolls = 0;
    return updateSnapshot(u, g);
  };

  const refreshUpdateTracking = async (): Promise<UpdateSnapshot> => {
    const { update: u, gateway: g } = state();
    if (u.phase === 'starting' || u.cancelBusy || !isUpdateTrackingActive(u.phase)) return updateSnapshot(u, g);
    const generation = ++u.pollGeneration;
    const isCurrent = () => u.pollGeneration === generation;
    const settle = (status: UpdateStatus, decision: UpdateTerminalDecision, error: SystemApiError | null = null) => {
      u.status = status; u.phase = decision.phase; u.receipt = decision.receipt; u.error = error;
      u.cancelRequested = decision.phase === 'cancelled' ? u.cancelRequested : false; u.receiptPolls = 0;
      return updateSnapshot(u, g);
    };
    if (!u.actionId) {
      let status: UpdateStatus;
      try { status = await fetchUpdateStatus(); }
      catch (error) { return isCurrent() ? failUpdate(u, g, error) : updateSnapshot(u, g); }
      if (!isCurrent()) return updateSnapshot(u, g);
      if (status.running === true) {
        // The POST response (or its action_id) is unknown: never adopt a running id reported by another poll.
        // Only monitor while work is running; cancel and success/failure decisions stay disabled.
        u.status = status; u.phase = 'unknown'; u.receipt = null; u.refusal = null; u.receiptPolls = 0;
        u.cancelRequested = false;
        u.error = new SystemApiError('操作 ID を確認できないため、実行中の状態のみ監視しています。結果は判定できません。', 'request');
        return updateSnapshot(u, g);
      }
      const wasMonitoring = u.status?.running === true;
      u.status = status; u.phase = 'unconfirmed'; u.receiptPolls = 0; u.cancelRequested = false;
      u.error = new SystemApiError(wasMonitoring
        ? '実行中の更新は終了しましたが、操作 ID を確認できないため、この操作の結果を確認できませんでした。'
        : '更新を開始したか、完了したかを確認できませんでした。', 'request');
      return updateSnapshot(u, g);
    }
    const actionId = u.actionId;
    let status: UpdateStatus;
    try { status = await fetchUpdateStatus(actionId); }
    catch (error) { return isCurrent() ? failUpdate(u, g, error) : updateSnapshot(u, g); }
    if (!isCurrent()) return updateSnapshot(u, g);
    const different = status.running === true && !!nonEmpty(status.action_id) && status.action_id !== actionId;
    if (status.running === true && !different) { setRunning(u, status); return updateSnapshot(u, g); }
    let summary: UpdateReceiptSummary | null;
    try { summary = receiptSummaryOf(await fetchUpdateReceipt()); }
    catch (error) { return isCurrent() ? failUpdate(u, g, error, status) : updateSnapshot(u, g); }
    if (!isCurrent()) return updateSnapshot(u, g);
    const decision = resolveUpdateTerminal(status, summary, actionId);
    if (decision.phase !== 'unconfirmed') return settle(status, decision);
    // A terminal receipt always wins above; a matching receipt that still says "running" keeps tracking
    // even when the action status briefly reports running=false / exit_code=null (e.g. Dashboard restart).
    if (runningReceiptFor(summary, actionId) || runningReceiptFor(status.receipt, actionId)) {
      u.status = status; u.phase = 'confirming'; u.receipt = null; u.error = null; u.refusal = null; u.receiptPolls = 0;
      return updateSnapshot(u, g);
    }
    if (different) {
      return settle(status, { phase: 'unconfirmed', receipt: null },
        new SystemApiError('別の更新が実行中のため、この操作の結果を確認できませんでした。', 'request'));
    }
    u.receiptPolls += 1;
    if (u.receiptPolls < RECEIPT_RETRY_POLLS) {
      u.status = status; u.phase = 'confirming'; u.receipt = null; u.error = null;
      return updateSnapshot(u, g);
    }
    const message = status.exit_code === 0
      ? '更新コマンドは終了しましたが、この操作の完了記録（receipt）を確認できませんでした。'
      : '更新の終了結果を確認できませんでした。';
    return settle(status, { phase: 'unconfirmed', receipt: null }, new SystemApiError(message, 'request'));
  };

  const startUpdate = async (check: UpdateCheck): Promise<UpdateStartResult> => {
    writable();
    const { update: u, gateway: g } = state();
    if (isUpdateTrackingActive(u.phase) || isGatewayRestartActive(g.phase)) return { kind: 'blocked', snapshot: updateSnapshot(u, g) };
    if (!checkAllowsUpdate(check)) {
      const refusal = updateRefusal(check, false);
      clearUpdateState(u); u.phase = 'refused'; u.refusal = refusal;
      return { kind: 'refused', source: 'client', message: refusal.message, snapshot: updateSnapshot(u, g) };
    }
    clearUpdateState(u); u.phase = 'starting';
    let baseline: ServerSystemStatus;
    try { baseline = await fetchStatus(); } catch (error) { clearUpdateState(u); throw toSystemError(error); }
    const support = serverSystemSupport(baseline);
    if (support.nano || support.old) {
      clearUpdateState(u);
      throw new SystemApiError(support.nano ? 'nanoHermes では更新できません。' : 'このサーバーは更新に対応していません。', 'unsupported');
    }
    if (baseline.can_update_hermes === false || !canApplyUpdate(baseline, check)) {
      const refusal = updateRefusal(check, baseline.can_update_hermes === false);
      clearUpdateState(u); u.phase = 'refused'; u.refusal = refusal;
      return { kind: 'refused', source: 'client', message: refusal.message, snapshot: updateSnapshot(u, g) };
    }
    try {
      const rec = asRecord(await call(UPDATE_PATH, jsonPost({})));
      if (rec?.ok === true) {
        const actionId = nonEmpty(rec.action_id);
        u.actionId = actionId; u.phase = 'accepted';
        return { kind: 'accepted', actionId, alreadyRunning: rec.already_running === true, snapshot: updateSnapshot(u, g) };
      }
      if (rec?.ok === false) {
        const refusal: UpdateRefusal = {
          error: nonEmpty(rec.error) ?? 'refused', message: nonEmpty(rec.message) ?? '更新できませんでした。',
          update_command: nonEmpty(rec.update_command),
        };
        clearUpdateState(u); u.phase = 'refused'; u.refusal = refusal;
        return { kind: 'refused', source: 'server', message: refusal.message, snapshot: updateSnapshot(u, g) };
      }
      const err = new SystemApiError('更新の開始応答を解釈できませんでした。', 'request');
      u.phase = 'unknown'; u.error = err;
      return { kind: 'uncertain', error: err, snapshot: updateSnapshot(u, g) };
    } catch (error) {
      const err = toSystemError(error);
      if (err.kind === 'temporary') {
        u.phase = 'unknown'; u.error = err; u.status = null; u.receipt = null;
        return { kind: 'uncertain', error: err, snapshot: updateSnapshot(u, g) };
      }
      clearUpdateState(u);
      throw err;
    }
  };

  const cancelUpdate = async (): Promise<UpdateCancelResult> => {
    writable();
    const { update: u, gateway: g } = state();
    if (u.phase === 'cancelling' || u.cancelRequested || u.cancelBusy) {
      return { kind: 'refused', message: 'すでにキャンセルを要求しています。', snapshot: updateSnapshot(u, g) };
    }
    const id = u.actionId;
    if (!id || (u.phase !== 'waiting' && u.phase !== 'running') || u.status?.can_cancel !== true || u.status?.cancelling === true) {
      return { kind: 'refused', message: 'キャンセルできる更新がありません。', snapshot: updateSnapshot(u, g) };
    }
    const restore = () => { u.phase = u.status?.waiting_for_idle === true ? 'waiting' : 'running'; u.cancelRequested = false; };
    // Entering cancel invalidates any tracking poll that was already in flight.
    u.pollGeneration += 1;
    u.phase = 'cancelling'; u.cancelRequested = true; u.cancelBusy = true;
    try {
      const rec = asRecord(await call(UPDATE_CANCEL_PATH, jsonPost({ action_id: id })));
      if (rec?.ok === true && rec.cancelled === true) {
        u.error = null;
        return { kind: 'accepted', pendingExit: rec.pending_exit === true, snapshot: updateSnapshot(u, g) };
      }
      if (rec?.ok === false) {
        restore();
        return { kind: 'refused', message: nonEmpty(rec.message) ?? 'キャンセルできませんでした。', snapshot: updateSnapshot(u, g) };
      }
      const err = new SystemApiError('キャンセル応答を解釈できませんでした。', 'request');
      u.error = err;
      return { kind: 'uncertain', error: err, snapshot: updateSnapshot(u, g) };
    } catch (error) {
      const err = toSystemError(error);
      if (err.kind === 'conflict') { restore(); return { kind: 'refused', message: err.detail ?? err.message, snapshot: updateSnapshot(u, g) }; }
      if (err.kind === 'temporary') { u.error = err; return { kind: 'uncertain', error: err, snapshot: updateSnapshot(u, g) }; }
      restore();
      throw err;
    } finally { u.cancelBusy = false; }
  };

  const pollGateway = async (): Promise<GatewaySnapshot> => {
    const { update: u, gateway: g } = state();
    const generation = ++g.pollGeneration;
    const isCurrent = () => g.pollGeneration === generation;
    let actionStatus: GatewayRestartStatus, systemStatus: ServerSystemStatus;
    try { [actionStatus, systemStatus] = await Promise.all([fetchGatewayRestartStatus(), fetchStatus()]); }
    catch (error) {
      const err = toSystemError(error);
      if (err.kind === 'stale') throw err;
      if (!isCurrent()) return gatewaySnapshot(u, g);
      g.phase = err.kind === 'temporary' ? 'disconnected' : 'unconfirmed';
      g.error = err;
      if (g.phase === 'unconfirmed') g.recoveringSince = null;
      return gatewaySnapshot(u, g);
    }
    if (!isCurrent()) return gatewaySnapshot(u, g);
    if (!serverSystemSupport(systemStatus).writable) {
      g.phase = 'unconfirmed'; g.error = new SystemApiError('このサーバーでは Gateway の復帰を確認できません。', 'unsupported');
      g.status = actionStatus; g.systemStatus = systemStatus; g.recovered = false; g.recoveringSince = null;
      return gatewaySnapshot(u, g);
    }
    const recovered = gatewayRecovered(systemStatus, g.baselineUpdatedAt);
    const phase = evaluateGatewayRestart(actionStatus, systemStatus, g.baselineUpdatedAt, g.pid);
    g.status = actionStatus; g.systemStatus = systemStatus; g.recovered = recovered;
    if (phase === 'recovering') {
      const now = Date.now();
      if (g.recoveringSince === null) g.recoveringSince = now;
      if (now - g.recoveringSince >= GATEWAY_RECOVERY_TIMEOUT_MS) {
        g.phase = 'unconfirmed';
        const expectedPid = gatewayPidOf(g.pid);
        const actionPid = gatewayPidOf(actionStatus.pid);
        const message = expectedPid !== null && actionPid !== null && expectedPid !== actionPid
          ? `別の Gateway 再起動の結果のため、${Math.round(GATEWAY_RECOVERY_TIMEOUT_MS / 1000)} 秒待ってもこの操作の結果を確認できませんでした。`
          : gatewayRecoveryTimeoutReason(systemStatus, g.baselineUpdatedAt);
        g.error = new SystemApiError(message, 'request');
        return gatewaySnapshot(u, g);
      }
      g.phase = 'recovering'; g.error = null;
      return gatewaySnapshot(u, g);
    }
    if (phase === 'unconfirmed') {
      g.phase = 'unconfirmed';
      g.error = new SystemApiError(gatewayUnconfirmedReason(actionStatus, g.pid), 'request');
      g.recoveringSince = null;
      return gatewaySnapshot(u, g);
    }
    if (phase === 'succeeded' || phase === 'failed' || phase === 'running' || phase === 'refused') g.recoveringSince = null;
    g.phase = phase; g.error = null;
    return gatewaySnapshot(u, g);
  };

  const refreshGatewayTracking = async (): Promise<GatewaySnapshot> => {
    const { update: u, gateway: g } = state();
    if (g.phase === 'starting' || !isGatewayRestartActive(g.phase)) return gatewaySnapshot(u, g);
    return pollGateway();
  };

  const recheckGatewayTracking = async (): Promise<GatewaySnapshot> => {
    const { update: u, gateway: g } = state();
    if (g.phase !== 'unconfirmed' || isUpdateTrackingActive(u.phase)) return gatewaySnapshot(u, g);
    g.phase = 'recovering';
    return pollGateway();
  };

  const restartPath = (profile?: string): string => {
    if (profile === undefined) return GATEWAY_RESTART_PATH;
    if (typeof profile !== 'string' || isOwnProfileAlias(profile)) {
      throw toSystemError(new UnsafeProfileTargetError(typeof profile === 'string' ? profile : ''));
    }
    return `${GATEWAY_RESTART_PATH}?profile=${encodeURIComponent(profile.trim())}`;
  };

  const restartGateway = async (profile?: string): Promise<GatewayRestartResult> => {
    writable();
    const { update: u, gateway: g } = state();
    const path = restartPath(profile);
    if (isGatewayRestartActive(g.phase) || isUpdateTrackingActive(u.phase)) return { kind: 'blocked', snapshot: gatewaySnapshot(u, g) };
    g.pollGeneration += 1;
    g.phase = 'starting'; g.error = null; g.pid = null; g.recoveringSince = null;
    g.baselineUpdatedAt = null; g.status = null; g.systemStatus = null; g.recovered = false;
    try {
      const baseline = await fetchStatus();
      const support = serverSystemSupport(baseline);
      if (!support.writable) {
        throw new SystemApiError(support.nano ? 'nanoHermes では Gateway を再起動できません。' : 'このサーバーは Gateway の再起動に対応していません。', 'unsupported');
      }
      g.baselineUpdatedAt = nonEmpty(baseline.gateway_updated_at);
      g.status = null; g.systemStatus = baseline; g.recovered = false;
      let rec: Record<string, unknown> | null;
      try { rec = asRecord(await call(path, { method: 'POST' })); }
      catch (error) {
        const err = toSystemError(error);
        if (err.kind === 'temporary') {
          g.phase = 'disconnected'; g.error = err;
          return { kind: 'uncertain', error: err, snapshot: gatewaySnapshot(u, g) };
        }
        throw err;
      }
      if (rec?.ok === true) {
        const pid = gatewayPidOf(rec.pid);
        g.pid = pid;
        g.phase = 'running';
        return { kind: 'accepted', pid, snapshot: gatewaySnapshot(u, g) };
      }
      if (rec?.ok === false) {
        const message = nonEmpty(rec.message) ?? nonEmpty(rec.error) ?? 'Gateway を再起動できませんでした。';
        g.phase = 'refused'; g.error = new SystemApiError(message, 'request');
        return { kind: 'refused', message, snapshot: gatewaySnapshot(u, g) };
      }
      const err = new SystemApiError('Gateway 再起動の応答を解釈できませんでした。', 'request');
      g.phase = 'disconnected'; g.error = err;
      return { kind: 'uncertain', error: err, snapshot: gatewaySnapshot(u, g) };
    } catch (error) { clearGatewayState(g); throw toSystemError(error); }
  };

  return {
    writesAllowed: !TEST_PROFILE_ONLY,
    fetchStatus,
    fetchStats: () => fetchObject<HostStats>('/api/system/stats'),
    fetchActiveProfiles: () => fetchObject<ActiveProfiles>('/api/profiles/active'),
    fetchUpdateCheck: () => fetchObject<UpdateCheck>(UPDATE_CHECK_PATH),
    fetchActiveWork: () => fetchObject<ActiveWork>(UPDATE_ACTIVE_WORK_PATH),
    fetchUpdateStatus,
    fetchUpdateReceipt,
    fetchGatewayRestartStatus,
    getUpdateTracking: () => {
      try { const { update: u, gateway: g } = state(); return updateSnapshot(u, g); }
      catch { return EMPTY_UPDATE_SNAPSHOT; }
    },
    startUpdate,
    refreshUpdateTracking,
    cancelUpdate,
    getGatewayTracking: () => {
      try { const { update: u, gateway: g } = state(); return gatewaySnapshot(u, g); }
      catch { return EMPTY_GATEWAY_SNAPSHOT; }
    },
    restartGateway,
    refreshGatewayTracking,
    recheckGatewayTracking,
  };
}
