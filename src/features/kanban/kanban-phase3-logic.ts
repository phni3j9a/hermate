// Pure Kanban Phase 3 UI logic (no React Native): execution actions by status,
// run ordering/duration/labels, event-feed prose, heartbeat freshness, active
// worker summary, diagnostics grouping, estimate formatting and dispatch copy.
import type {
  KanbanActiveWorker, KanbanAssignee, KanbanDecomposeResult, KanbanDiagnostic, KanbanDiagnosticAction,
  KanbanDispatchResult, KanbanEvent, KanbanProfile, KanbanRun, KanbanTask, KanbanTaskDiagnostics,
  KanbanTaskEstimate,
} from '../../hermes/kanban/types';
import { stageLabel } from '../../hermes/kanban/workflow';
import { formatTaskTime } from './kanban-logic';

// ---------------------------------------------------------------- execution actions

export type KanbanExecutionAction = 'specify' | 'decompose' | 'reassign' | 'reclaim' | 'terminate';

/** Runs newest → oldest (started_at desc, id desc); never mutates the input. */
export function sortKanbanRuns(runs: readonly KanbanRun[] | null | undefined): KanbanRun[] {
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  return [...(runs ?? [])].sort((a, b) => num(b?.started_at) - num(a?.started_at) || num(b?.id) - num(a?.id));
}

/** A run is still going while it has no `ended_at` (the server closes it on completion/termination). */
export function runIsActive(run: Pick<KanbanRun, 'ended_at'> | null | undefined): boolean {
  return !!run && run.ended_at == null;
}

/** Newest still-open run, if any (drives the task detail's 実行停止 target). */
export function latestRunningRun(runs: readonly KanbanRun[] | null | undefined): KanbanRun | null {
  return sortKanbanRuns(runs).find((run) => runIsActive(run)) ?? null;
}

/**
 * The still-active run with this exact id, or null when it is missing, already
 * ended, or was replaced. Terminate confirmations pin this id so a confirm can
 * never target a different (newer) run.
 */
export function runningRunById(
  runs: readonly KanbanRun[] | null | undefined,
  runId: number | null | undefined,
): KanbanRun | null {
  if (typeof runId !== 'number' || !Number.isFinite(runId)) return null;
  const run = (runs ?? []).find((row) => row?.id === runId) ?? null;
  return run && runIsActive(run) ? run : null;
}

/**
 * Latest `runs` prop row wins over a previously fetched run snapshot (live
 * sync). An ended row always beats a still-open one, so a stale prop can never
 * hide that the run already ended.
 */
export function mergeRunSnapshot(
  detail: KanbanRun | null | undefined,
  latest: KanbanRun | null | undefined,
): KanbanRun | null {
  if (!detail && !latest) return null;
  if (!detail) return latest ?? null;
  if (!latest) return detail;
  if (runIsActive(detail) && !runIsActive(latest)) return { ...detail, ...latest };
  if (!runIsActive(detail) && runIsActive(latest)) return { ...latest, ...detail };
  return { ...detail, ...latest };
}

/** Toast for a successful `POST /tasks/{id}/decompose` (fanout=false = specified as one task). */
export function decomposeSuccessMessage(result: Pick<KanbanDecomposeResult, 'fanout' | 'child_ids'>): string {
  if (!result.fanout) return '分解は不要と判断され、タスクを仕様化しました';
  const count = Array.isArray(result.child_ids) ? result.child_ids.length : 0;
  return `タスクを ${count} 件の子タスクに分解しました`;
}

/**
 * Which execution actions the task detail may offer for a status (before the
 * read-only guard hides all of them):
 * - triage: specify + decompose (server `kanban_specify`/`kanban_decompose`
 *   only accept `status == 'triage'`) + reassign
 * - running: reclaim, terminate (only when an open run exists) + reassign
 * - other live statuses: reassign (`POST /tasks/{id}/reassign`)
 * - archived: none
 */
export function taskExecutionActions(
  task: Pick<KanbanTask, 'status'> | null | undefined,
  runs: readonly KanbanRun[] | null | undefined,
): KanbanExecutionAction[] {
  const status = (task?.status ?? '').trim();
  if (!status || status === 'archived') return [];
  if (status === 'triage') return ['specify', 'decompose', 'reassign'];
  if (status === 'running') return latestRunningRun(runs) ? ['reclaim', 'terminate', 'reassign'] : ['reclaim', 'reassign'];
  return ['reassign'];
}

/** Profile names offered by the reassign picker (profiles first, then board assignees). */
export function assigneeProfileNames(
  profiles: readonly Pick<KanbanProfile, 'name'>[] | null | undefined,
  assignees: readonly Pick<KanbanAssignee, 'name'>[] | null | undefined,
): string[] {
  const out: string[] = [];
  const add = (name?: string | null) => {
    const value = (name ?? '').trim();
    if (value && !out.includes(value)) out.push(value);
  };
  for (const profile of profiles ?? []) add(profile?.name);
  for (const assignee of assignees ?? []) add(assignee?.name);
  return out;
}

// ---------------------------------------------------------------- runs

/** Whole seconds between start and end; null until the run has ended (or timestamps are invalid). */
export function runDurationSeconds(run: Pick<KanbanRun, 'started_at' | 'ended_at'> | null | undefined): number | null {
  const start = run?.started_at;
  const end = run?.ended_at;
  if (typeof start !== 'number' || !Number.isFinite(start)) return null;
  if (typeof end !== 'number' || !Number.isFinite(end)) return null;
  if (end < start) return null;
  return Math.trunc(end - start);
}

/** Compact duration ("42秒", "3分", "2時間", "1日"); '' when the end is missing/invalid. */
export function formatRunDuration(startedAt: number | null | undefined, endedAt: number | null | undefined): string {
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) return '';
  if (typeof endedAt !== 'number' || !Number.isFinite(endedAt)) return '';
  if (endedAt < startedAt) return '';
  const seconds = Math.trunc(endedAt - startedAt);
  if (seconds < 60) return `${seconds}秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}時間`;
  return `${Math.floor(seconds / 86400)}日`;
}

const runStatusKey = (run: Pick<KanbanRun, 'status' | 'outcome'>): string =>
  (run.outcome ?? run.status ?? '').trim().toLowerCase();

const RUN_STATUS_LABELS: Record<string, string> = {
  running: '実行中',
  claimed: '開始待ち',
  queued: '待機中',
  done: '完了',
  completed: '完了',
  success: '完了',
  ok: '完了',
  blocked: 'ブロック',
  failed: '失敗',
  error: '失敗',
  crashed: 'クラッシュ',
  crash: 'クラッシュ',
  timed_out: 'タイムアウト',
  gave_up: '中断',
  spawn_failed: '起動失敗',
  reclaimed: '回収',
  cancelled: 'キャンセル',
  canceled: 'キャンセル',
  stopped: '停止',
  terminated: '停止',
};

export function runStatusKeyOf(run: Pick<KanbanRun, 'status' | 'outcome'>): string {
  return runStatusKey(run);
}

export function runStatusLabel(run: Pick<KanbanRun, 'status' | 'outcome'>): string {
  const key = runStatusKey(run);
  return RUN_STATUS_LABELS[key] ?? (key || '不明');
}

const FAILED_RUN_OUTCOMES = new Set(['crashed', 'failed', 'timed_out', 'gave_up', 'error', 'spawn_failed']);

/** Mirrors Desktop `drawer.tsx`: crashed / failed / timed_out / gave_up are destructive. */
export function runIsFailed(run: Pick<KanbanRun, 'status' | 'outcome'>): boolean {
  return FAILED_RUN_OUTCOMES.has(runStatusKey(run));
}

/** Compact, truncated `key=value` summary of a run's `metadata`; '' when empty. */
export function formatRunMetadata(
  metadata: Record<string, unknown> | null | undefined,
  opts: { maxLength?: number; maxValueLength?: number } = {},
): string {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return '';
  const maxLength = opts.maxLength ?? 160;
  const maxValueLength = opts.maxValueLength ?? 48;
  const parts: string[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    if (value === undefined) continue;
    let text: string;
    if (typeof value === 'string') text = value;
    else if (value === null || typeof value === 'number' || typeof value === 'boolean') text = String(value);
    else {
      try { text = JSON.stringify(value) ?? String(value); } catch { text = String(value); }
    }
    const compact = text.replace(/\s+/g, ' ').trim();
    const clipped = compact.length > maxValueLength ? `${compact.slice(0, maxValueLength - 1)}…` : compact;
    parts.push(`${key}=${clipped}`);
  }
  if (!parts.length) return '';
  const joined = parts.join(' · ');
  return joined.length > maxLength ? `${joined.slice(0, maxLength - 1)}…` : joined;
}

/** Japanese copy for `GET /runs/{id}/inspect` `alive: false` reason strings. */
export function inspectReasonText(reason: string | null | undefined): string {
  const raw = (reason ?? '').trim();
  if (!raw) return 'プロセス情報を取得できませんでした';
  if (/^run already ended$/i.test(raw)) return '実行はすでに終了しています';
  if (/^no worker_pid recorded$/i.test(raw)) return 'ワーカー PID が記録されていません';
  if (/^process not found$/i.test(raw)) return 'プロセスが見つかりません（すでに終了した可能性があります）';
  if (/^psutil not available$/i.test(raw)) return 'サーバーで psutil が利用できません';
  return raw;
}

// ---------------------------------------------------------------- heartbeat / workers

/** Desktop's running arc turns stale after 2+ minutes without a heartbeat (`ui.tsx`). */
export const KANBAN_HEARTBEAT_STALE_SECONDS = 120;

export interface KanbanHeartbeatInfo {
  ageSeconds: number | null;
  stale: boolean;
  label: string;
}

/** Freshness label for a running worker's `last_heartbeat_at` (epoch seconds). */
export function heartbeatInfo(
  lastHeartbeatAt: number | null | undefined,
  nowMs = Date.now(),
): KanbanHeartbeatInfo {
  if (typeof lastHeartbeatAt !== 'number' || !Number.isFinite(lastHeartbeatAt) || lastHeartbeatAt <= 0) {
    return { ageSeconds: null, stale: false, label: 'Heartbeat 未記録' };
  }
  const nowSec = Math.floor((Number.isFinite(nowMs) ? nowMs : Date.now()) / 1000);
  const ageSeconds = Math.max(0, nowSec - Math.floor(lastHeartbeatAt));
  const stale = ageSeconds > KANBAN_HEARTBEAT_STALE_SECONDS;
  let relative: string;
  if (ageSeconds < 60) relative = `${ageSeconds}秒前`;
  else if (ageSeconds < 3600) relative = `${Math.floor(ageSeconds / 60)}分前`;
  else if (ageSeconds < 86400) relative = `${Math.floor(ageSeconds / 3600)}時間前`;
  else relative = `${Math.floor(ageSeconds / 86400)}日前`;
  return { ageSeconds, stale, label: `Heartbeat ${relative}` };
}

export function findActiveWorker(
  workers: readonly KanbanActiveWorker[] | null | undefined,
  taskId: string | null | undefined,
): KanbanActiveWorker | null {
  const id = (taskId ?? '').trim();
  if (!id) return null;
  return (workers ?? []).find((worker) => worker?.task_id === id) ?? null;
}

export interface KanbanActiveWorkersSummary {
  count: number;
  staleCount: number;
  label: string;
}

/** Compact board chip copy: 「稼働中 N」 plus a stale-heartbeat warning count. */
export function activeWorkersSummary(
  workers: readonly KanbanActiveWorker[] | null | undefined,
  nowMs = Date.now(),
): KanbanActiveWorkersSummary {
  const list = workers ?? [];
  const staleCount = list.filter((worker) => heartbeatInfo(worker.last_heartbeat_at, nowMs).stale).length;
  const count = list.length;
  const label = staleCount > 0 ? `稼働中 ${count}・心拍遅延 ${staleCount}` : `稼働中 ${count}`;
  return { count, staleCount, label };
}

// ---------------------------------------------------------------- activity feed

export interface KanbanEventDescription {
  label: string;
  summary: string;
}

function eventPayload(event: Pick<KanbanEvent, 'payload'>): Record<string, unknown> {
  const raw: unknown = event.payload;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  return {};
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim()) : [];

/** Turn a `task_events` row into Japanese prose + a compact payload summary. */
export function describeKanbanEvent(event: Pick<KanbanEvent, 'kind' | 'payload'>): KanbanEventDescription {
  const kind = (event.kind ?? '').trim();
  const p = eventPayload(event);
  const str = (key: string): string => {
    const value = p[key];
    return typeof value === 'string' ? value.trim() : '';
  };
  const num = (key: string): string => {
    const value = p[key];
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  };
  switch (kind) {
    case 'created': {
      const parts: string[] = [];
      const status = str('status');
      if (status) parts.push(stageLabel(status));
      const assignee = str('assignee');
      if (assignee) parts.push(`担当: ${assignee}`);
      return { label: '作成', summary: parts.join('・') };
    }
    case 'status': {
      const status = str('status');
      const reason = str('reason');
      const parent = str('parent');
      const requested = str('requested_status');
      const summary = reason === 'parent_reopened'
        ? `親 ${parent || '不明'} が再オープン`
        : reason || (requested ? `要求: ${stageLabel(requested)}` : '');
      return { label: status ? `${stageLabel(status)}へ移動` : 'ステータス変更', summary };
    }
    case 'assigned': {
      const assignee = str('assignee');
      const from = str('from');
      return {
        label: assignee ? `${assignee} に割り当て` : '割り当て解除',
        summary: from && from !== assignee ? `以前: ${from}` : '',
      };
    }
    case 'unassigned': {
      const from = str('from');
      return { label: '割り当て解除', summary: from ? `以前: ${from}` : '' };
    }
    case 'commented': {
      const author = str('author');
      return { label: author ? `${author} のコメント` : 'コメント', summary: '' };
    }
    case 'claimed':
      return {
        label: str('source_status') === 'review' ? 'レビューエージェントが取得' : 'ワーカーが取得',
        summary: str('profile') ? `プロファイル: ${str('profile')}` : '',
      };
    case 'spawned': {
      const pid = num('pid');
      return { label: 'ワーカー開始', summary: pid ? `pid ${pid}` : '' };
    }
    case 'completed':
      return { label: '完了', summary: str('summary') || str('result_preview') };
    case 'blocked':
      return { label: 'ブロック — 人間の入力が必要', summary: str('reason') };
    case 'unblocked': {
      const status = str('status');
      return {
        label: status ? `ブロック解除 → ${stageLabel(status)}` : 'ブロック解除 → Ready',
        summary: str('reason'),
      };
    }
    case 'reclaimed': {
      const retry = str('retry_status');
      return {
        label: '再取得 — キューに戻しました',
        summary: str('reason') || (retry ? `戻り先: ${stageLabel(retry)}` : ''),
      };
    }
    case 'specified': {
      const fields = stringList(p.changed_fields);
      return {
        label: 'トリアージエージェントが仕様を作成',
        summary: fields.length ? `更新: ${fields.join(', ')}` : str('new_title'),
      };
    }
    case 'promoted': {
      const status = str('status');
      return {
        label: status ? `昇格 → ${stageLabel(status)}` : '依存関係が完了 — Ready に昇格',
        summary: '',
      };
    }
    case 'scheduled':
      return { label: '後で実行するようスケジュール', summary: str('reason') };
    case 'archived':
      return { label: 'アーカイブ済み', summary: '' };
    case 'reprioritized': {
      const priority = num('priority');
      return { label: priority ? `優先度を ${priority} に設定` : '優先度を変更', summary: '' };
    }
    case 'decomposed': {
      const children = stringList(p.child_ids);
      return { label: 'タスク分解', summary: children.length ? `子タスク ${children.length} 件` : '' };
    }
    case 'crashed': {
      const failures = num('failures');
      return {
        label: 'クラッシュ',
        summary: str('error') || (failures ? `${failures} 回連続失敗` : ''),
      };
    }
    case 'review_requested':
      return { label: 'レビュー依頼', summary: str('reviewer') || str('profile') };
    case 'review_reopened':
      return { label: 'レビュー差し戻し', summary: str('reason') };
    case 'dependency_wait': {
      const parent = str('parent');
      return {
        label: '依存待ち',
        summary: parent ? `親タスク ${parent} の完了待ち` : str('reason'),
      };
    }
    case 'linked': {
      const parent = str('parent');
      const child = str('child');
      return { label: '依存関係を追加', summary: parent && child ? `${parent} → ${child}` : '' };
    }
    case 'unlinked': {
      const parent = str('parent');
      const child = str('child');
      return { label: '依存関係を解除', summary: parent && child ? `${parent} → ${child}` : '' };
    }
    case 'attached':
      return { label: '添付を追加', summary: str('filename') };
    case 'attachment_removed':
      return { label: '添付を削除', summary: str('filename') };
    case 'edited': {
      const fields = stringList(p.fields);
      return { label: '編集', summary: fields.length ? `更新: ${fields.join(', ')}` : '' };
    }
    default: {
      const label = kind ? kind.replace(/_/g, ' ') : 'イベント';
      const parts: string[] = [];
      for (const [key, value] of Object.entries(p)) {
        if (parts.length >= 3) break;
        if (value == null || typeof value === 'object') continue;
        const text = typeof value === 'string' ? value.trim() : String(value);
        if (!text || text.length > 80) continue;
        parts.push(`${key}=${text}`);
      }
      return { label, summary: parts.join(' ') };
    }
  }
}

/** Events newest → oldest by default (created_at desc, id desc). */
export function sortKanbanEvents(events: readonly KanbanEvent[] | null | undefined, newestFirst = true): KanbanEvent[] {
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  return [...(events ?? [])].sort((a, b) => {
    const delta = num(b?.created_at) - num(a?.created_at) || num(b?.id) - num(a?.id);
    return newestFirst ? delta : -delta;
  });
}

/** Relative time for recent events, falling back to the absolute task time after a week. */
export function formatRelativeTime(epochSeconds: number | null | undefined, nowMs = Date.now()): string {
  if (typeof epochSeconds !== 'number' || !Number.isFinite(epochSeconds) || epochSeconds <= 0) return '';
  const effectiveNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const nowSec = Math.floor(effectiveNowMs / 1000);
  const diff = Math.max(0, nowSec - Math.floor(epochSeconds));
  if (diff < 5) return 'たった今';
  if (diff < 60) return `${diff}秒前`;
  if (diff < 3600) return `${Math.floor(diff / 60)}分前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}時間前`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)}日前`;
  return formatTaskTime(epochSeconds, new Date(effectiveNowMs));
}

// ---------------------------------------------------------------- diagnostics

const severityRank = (severity: string | null | undefined): number => {
  switch ((severity ?? '').trim().toLowerCase()) {
    case 'critical': return 3;
    case 'error': return 2;
    case 'warning': return 1;
    default: return 0;
  }
};

export type KanbanDiagnosticTone = 'danger' | 'warning' | 'neutral';

/** Desktop SEVERITY_TONE: critical/error = destructive, warning = amber, else neutral. */
export function diagnosticTone(severity: string | null | undefined): KanbanDiagnosticTone {
  const rank = severityRank(severity);
  if (rank >= 2) return 'danger';
  if (rank === 1) return 'warning';
  return 'neutral';
}

export interface KanbanDiagnosticGroup extends KanbanTaskDiagnostics {
  highestSeverity: string;
  lastSeenAt: number;
  diagnostics: KanbanDiagnostic[];
}

/**
 * Normalize `GET /diagnostics` rows into task groups: drop empty rows, sort
 * each group's diagnostics by severity then recency, and order groups by
 * highest severity then newest diagnostic (mirrors plugin_api).
 */
export function groupDiagnosticsByTask(
  rows: readonly KanbanTaskDiagnostics[] | null | undefined,
): KanbanDiagnosticGroup[] {
  const out: KanbanDiagnosticGroup[] = [];
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  for (const row of rows ?? []) {
    if (!row || !row.task_id) continue;
    const diagnostics = [...(row.diagnostics ?? [])];
    if (!diagnostics.length) continue;
    diagnostics.sort((a, b) => severityRank(b.severity) - severityRank(a.severity)
      || num(b.last_seen_at) - num(a.last_seen_at));
    const highestSeverity = diagnostics[0]?.severity ?? '';
    const lastSeenAt = diagnostics.reduce((max, diag) => Math.max(max, num(diag.last_seen_at)), 0);
    out.push({ ...row, diagnostics, highestSeverity, lastSeenAt });
  }
  out.sort((a, b) => severityRank(b.highestSeverity) - severityRank(a.highestSeverity)
    || b.lastSeenAt - a.lastSeenAt
    || a.task_id.localeCompare(b.task_id));
  return out;
}

/** Japanese button labels for structured recovery actions (backend labels are English). */
export function diagnosticActionLabel(action: Pick<KanbanDiagnosticAction, 'kind' | 'label'>): string {
  switch (action.kind) {
    case 'reclaim':
      return '実行権を回収';
    case 'reassign':
      return '再割当';
    case 'unblock':
      return 'ブロックを解除';
    case 'comment':
      return 'コメントを追加';
    default:
      return action.label;
  }
}

// ---------------------------------------------------------------- estimates / dispatch

const formatCommas = (value: number): string => {
  const rounded = Math.round(value);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

export function estimateComplexityLabel(complexity: string | null | undefined): string {
  const key = (complexity ?? '').trim().toUpperCase();
  if (key === 'S') return '小';
  if (key === 'M') return '中';
  if (key === 'L') return '大';
  return key;
}

/** `~6,000 tok · 小（S）`; '' for failed/empty estimates. */
export function formatEstimateSummary(
  estimate: Pick<KanbanTaskEstimate, 'ok' | 'est_tokens' | 'complexity'> | null | undefined,
): string {
  if (!estimate?.ok) return '';
  const parts: string[] = [];
  if (typeof estimate.est_tokens === 'number' && Number.isFinite(estimate.est_tokens) && estimate.est_tokens >= 0) {
    parts.push(`~${formatCommas(estimate.est_tokens)} tok`);
  }
  const raw = (estimate.complexity ?? '').trim().toUpperCase();
  const label = estimateComplexityLabel(raw);
  if (label) parts.push(raw ? `${label}（${raw}）` : label);
  return parts.join(' · ');
}

export function estimateFailureMessage(
  result: Pick<KanbanTaskEstimate, 'reason'> | null | undefined,
  fallback = '見積もりできませんでした',
): string {
  const reason = (result?.reason ?? '').trim();
  return reason ? `${fallback}: ${reason}` : fallback;
}

/** Toast after the board menu's explicit `POST /dispatch`. */
export function dispatchResultMessage(result: KanbanDispatchResult | null | undefined): string {
  const spawned = Array.isArray(result?.spawned) ? result.spawned.length : 0;
  const reclaimed = typeof result?.reclaimed === 'number' && Number.isFinite(result.reclaimed) ? result.reclaimed : 0;
  const promoted = typeof result?.promoted === 'number' && Number.isFinite(result.promoted) ? result.promoted : 0;
  const parts = [`起動 ${spawned} 件`];
  if (reclaimed > 0) parts.push(`回収 ${reclaimed} 件`);
  if (promoted > 0) parts.push(`昇格 ${promoted} 件`);
  return `ディスパッチを実行しました（${parts.join('・')}）`;
}
