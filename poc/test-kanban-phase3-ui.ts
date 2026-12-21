// bun poc/test-kanban-phase3-ui.ts — pure Kanban Phase 3 UI logic + worker-log
// poll controller: execution actions by status, run sorting/duration/inspect
// copy, event feed labels/summaries, heartbeat freshness, active worker summary,
// diagnostics grouping, estimate/dispatch formatting, conflict copy and the
// timer-injected log poll controller (3s/15s cadence, stop/resume, generation
// guard, stale responses discarded, no overlapping requests).
import assert from 'node:assert/strict';
import {
  KANBAN_DISPATCH_NUDGED_ENDPOINTS, KANBAN_LOG_POLL_IDLE_MS, KANBAN_LOG_POLL_RUNNING_MS,
  parseConflictDetail, type KanbanTimer,
} from '../src/hermes/kanban/kanban-api';
import { conflictText } from '../src/features/kanban/kanban-logic';
import {
  KANBAN_HEARTBEAT_STALE_SECONDS, activeWorkersSummary, assigneeProfileNames, decomposeSuccessMessage,
  describeKanbanEvent, diagnosticActionLabel, diagnosticTone, dispatchResultMessage, estimateComplexityLabel,
  estimateFailureMessage, findActiveWorker, formatEstimateSummary, formatRelativeTime, formatRunDuration,
  formatRunMetadata, groupDiagnosticsByTask, heartbeatInfo, inspectReasonText, latestRunningRun, mergeRunSnapshot,
  runDurationSeconds, runIsActive, runIsFailed, runStatusLabel, runningRunById, sortKanbanEvents, sortKanbanRuns,
  taskExecutionActions,
} from '../src/features/kanban/kanban-phase3-logic';
import { createActiveWorkersPoll, KANBAN_ACTIVE_WORKERS_POLL_MS } from '../src/features/kanban/active-workers-poll';
import { createWorkerLogPoll } from '../src/features/kanban/worker-log-poll';
import type {
  KanbanActiveWorker, KanbanDiagnostic, KanbanEvent, KanbanRun, KanbanWorkerLog,
} from '../src/hermes/kanban/types';

const KANBAN_LOG_RUNNING_MS = KANBAN_LOG_POLL_RUNNING_MS;
const KANBAN_LOG_IDLE_MS = KANBAN_LOG_POLL_IDLE_MS;
assert.equal(KANBAN_LOG_RUNNING_MS, 3000);
assert.equal(KANBAN_LOG_IDLE_MS, 15000);

const run = (over: Partial<KanbanRun> & { id: number }): KanbanRun => ({
  id: over.id,
  task_id: over.task_id ?? 't_task',
  profile: over.profile ?? 'luna',
  step_key: over.step_key ?? null,
  status: over.status ?? 'done',
  claim_lock: over.claim_lock ?? null,
  claim_expires: over.claim_expires ?? null,
  worker_pid: over.worker_pid ?? null,
  max_runtime_seconds: over.max_runtime_seconds ?? null,
  last_heartbeat_at: over.last_heartbeat_at ?? null,
  started_at: over.started_at ?? 100,
  ended_at: over.ended_at === undefined ? 160 : over.ended_at,
  outcome: over.outcome ?? null,
  summary: over.summary ?? null,
  metadata: over.metadata ?? null,
  error: over.error ?? null,
});

const worker = (over: Partial<KanbanActiveWorker> & { task_id: string }): KanbanActiveWorker => ({
  run_id: over.run_id ?? 1,
  task_id: over.task_id,
  task_title: over.task_title ?? 'Task',
  task_status: over.task_status ?? 'running',
  task_assignee: over.task_assignee ?? 'luna',
  profile: over.profile ?? 'luna',
  worker_pid: over.worker_pid ?? 1234,
  started_at: over.started_at ?? 1000,
  claim_lock: over.claim_lock ?? 'host:1234',
  claim_expires: over.claim_expires ?? 2000,
  last_heartbeat_at: over.last_heartbeat_at === undefined ? 1000 : over.last_heartbeat_at,
  max_runtime_seconds: over.max_runtime_seconds ?? null,
});

const diagnostic = (severity: string, last_seen_at: number, title = 'diag'): KanbanDiagnostic => ({
  kind: 'k', severity, title, detail: 'detail', actions: [], count: 1, last_seen_at, data: {},
});

// ---------------------------------------------------------------- conflict copy

{
  const reclaim = parseConflictDetail('cannot reclaim t_abc: not in a claimable state (not running, or unknown id)');
  assert.equal(reclaim.reason, 'reclaim-refused');
  assert.match(conflictText(reclaim), /実行権を回収できませんでした/);
  const terminate = parseConflictDetail('cannot terminate run 7: task t_abc is no longer in a reclaimable state');
  assert.equal(terminate.reason, 'reclaim-refused');
  assert.match(conflictText(terminate), /実行を停止できませんでした/);
  const ended = parseConflictDetail('run 7 already ended');
  assert.equal(ended.reason, 'run-ended');
  assert.match(conflictText(ended), /この実行はすでに終了しています/);
  assert.ok(KANBAN_DISPATCH_NUDGED_ENDPOINTS.includes('POST /tasks/{id}/reclaim'));
}

// ---------------------------------------------------------------- execution actions by status

{
  const openRun = run({ id: 2, status: 'running', started_at: 200, ended_at: null });
  const endedRun = run({ id: 1, status: 'done', outcome: 'completed', started_at: 100, ended_at: 160 });
  assert.deepEqual(taskExecutionActions({ status: 'triage' }, []), ['specify', 'decompose', 'reassign']);
  assert.deepEqual(taskExecutionActions({ status: 'running' }, [endedRun, openRun]), ['reclaim', 'terminate', 'reassign']);
  assert.deepEqual(taskExecutionActions({ status: 'running' }, [endedRun]), ['reclaim', 'reassign']);
  assert.deepEqual(taskExecutionActions({ status: 'blocked' }, []), ['reassign']);
  assert.deepEqual(taskExecutionActions({ status: 'review' }, []), ['reassign']);
  assert.deepEqual(taskExecutionActions({ status: 'done' }, []), ['reassign']);
  assert.deepEqual(taskExecutionActions({ status: 'archived' }, []), []);
  assert.deepEqual(taskExecutionActions(null, []), []);
  assert.deepEqual(
    assigneeProfileNames([{ name: 'luna' }, { name: 'research-bot' }], [{ name: 'research-bot' }, { name: 'daily-helper' }]),
    ['luna', 'research-bot', 'daily-helper'],
  );
  assert.deepEqual(assigneeProfileNames(null, null), []);
  assert.equal(decomposeSuccessMessage({ fanout: false, child_ids: [] }), '分解は不要と判断され、タスクを仕様化しました');
  assert.equal(decomposeSuccessMessage({ fanout: true, child_ids: ['a', 'b'] }), 'タスクを 2 件の子タスクに分解しました');
}

// ---------------------------------------------------------------- runs sorting / duration / labels

{
  const runs = [
    run({ id: 1, status: 'done', outcome: 'completed', started_at: 100, ended_at: 160 }),
    run({ id: 2, status: 'running', started_at: 200, ended_at: null }),
    run({ id: 3, status: 'failed', outcome: 'crashed', started_at: 100, ended_at: 140 }),
  ];
  assert.deepEqual(sortKanbanRuns(runs).map((r) => r.id), [2, 3, 1]);
  assert.deepEqual(sortKanbanRuns(null), []);
  assert.equal(latestRunningRun(runs)?.id, 2);
  assert.equal(latestRunningRun([runs[0], runs[2]]), null);
  assert.equal(runIsActive(runs[1]), true);
  assert.equal(runIsActive(runs[0]), false);
  assert.equal(runIsActive(null), false);

  assert.equal(runDurationSeconds(runs[0]), 60);
  assert.equal(runDurationSeconds(runs[1]), null);
  assert.equal(formatRunDuration(100, 160), '1分');
  assert.equal(formatRunDuration(100, 159), '59秒');
  assert.equal(formatRunDuration(100, 460), '6分');
  assert.equal(formatRunDuration(100, 100 + 7200 + 50), '2時間');
  assert.equal(formatRunDuration(100, 100 + 90000), '1日');
  assert.equal(formatRunDuration(100, null), '');
  assert.equal(formatRunDuration(100, 99), '');
  assert.equal(formatRunDuration(NaN, 100), '');

  assert.equal(runStatusLabel({ status: 'running', outcome: null }), '実行中');
  assert.equal(runStatusLabel({ status: 'done', outcome: 'completed' }), '完了');
  assert.equal(runStatusLabel({ status: 'failed', outcome: 'crashed' }), 'クラッシュ');
  assert.equal(runStatusLabel({ status: 'weird', outcome: null }), 'weird');
  assert.equal(runIsFailed({ status: 'failed', outcome: 'crashed' }), true);
  assert.equal(runIsFailed({ status: 'done', outcome: 'completed' }), false);
  assert.equal(runIsFailed({ status: 'done', outcome: 'blocked' }), false);

  assert.match(inspectReasonText('run already ended'), /すでに終了/);
  assert.match(inspectReasonText('no worker_pid recorded'), /PID/);
  assert.match(inspectReasonText('process not found'), /プロセス/);
  assert.match(inspectReasonText('psutil not available'), /psutil/);
  assert.equal(inspectReasonText('custom reason'), 'custom reason');

  // Pinned terminate target and inspect-sheet merge with the latest runs prop.
  assert.equal(runningRunById(runs, 2)?.id, 2);
  assert.equal(runningRunById(runs, 1), null, 'ended run is not a valid terminate target');
  assert.equal(runningRunById(runs, 99), null);
  assert.equal(runningRunById(runs, null), null);
  assert.equal(mergeRunSnapshot(null, null), null);
  assert.equal(mergeRunSnapshot(runs[0], null)?.id, 1);
  assert.equal(mergeRunSnapshot(null, runs[1])?.id, 2);
  const endedUpdate = run({ id: 2, status: 'failed', outcome: 'crashed', started_at: 200, ended_at: 260 });
  const mergedEnded = mergeRunSnapshot(runs[1], endedUpdate);
  assert.equal(mergedEnded?.ended_at, 260);
  assert.equal(runIsActive(mergedEnded!), false);
  const endedFetched = run({ id: 2, status: 'done', outcome: 'completed', started_at: 200, ended_at: 270 });
  const mergedStaleProp = mergeRunSnapshot(endedFetched, runs[1]);
  assert.equal(mergedStaleProp?.ended_at, 270, 'an ended fetched row still beats a stale active prop row');
  assert.equal(runIsActive(mergedStaleProp!), false);

  assert.equal(formatRunMetadata(null), '');
  assert.equal(formatRunMetadata({}), '');
  assert.equal(formatRunMetadata({ step: 'plan', attempt: 2, flag: true, empty: null }),
    'step=plan · attempt=2 · flag=true · empty=null');
  assert.equal(formatRunMetadata({ note: 'a\nb   c' }), 'note=a b c');
  const longValue = formatRunMetadata({ note: 'x'.repeat(60) }, { maxValueLength: 10 });
  assert.ok(longValue.startsWith('note=') && longValue.endsWith('…'));
  assert.equal(longValue.length, 15);
  assert.ok(formatRunMetadata({ a: '1', b: '2', c: '3' }, { maxLength: 12 }).endsWith('…'));
}

// ---------------------------------------------------------------- event feed descriptions

{
  assert.deepEqual(describeKanbanEvent({ kind: 'created', payload: { status: 'ready', assignee: 'luna' } }),
    { label: '作成', summary: 'Ready・担当: luna' });
  assert.deepEqual(describeKanbanEvent({ kind: 'status', payload: { status: 'blocked', reason: 'needs_input' } }),
    { label: 'ブロックへ移動', summary: 'needs_input' });
  assert.deepEqual(describeKanbanEvent({ kind: 'status', payload: { status: 'ready', reason: 'parent_reopened', parent: 't_p' } }),
    { label: 'Readyへ移動', summary: '親 t_p が再オープン' });
  assert.deepEqual(describeKanbanEvent({ kind: 'assigned', payload: { assignee: 'luna' } }),
    { label: 'luna に割り当て', summary: '' });
  assert.deepEqual(describeKanbanEvent({ kind: 'claimed', payload: { profile: 'research-bot', source_status: 'ready' } }),
    { label: 'ワーカーが取得', summary: 'プロファイル: research-bot' });
  assert.deepEqual(describeKanbanEvent({ kind: 'claimed', payload: { source_status: 'review' } }),
    { label: 'レビューエージェントが取得', summary: '' });
  assert.deepEqual(describeKanbanEvent({ kind: 'blocked', payload: { reason: '確認待ち' } }),
    { label: 'ブロック — 人間の入力が必要', summary: '確認待ち' });
  assert.deepEqual(describeKanbanEvent({ kind: 'reclaimed', payload: { reason: 'manual_reclaim', retry_status: 'ready' } }),
    { label: '再取得 — キューに戻しました', summary: 'manual_reclaim' });
  assert.deepEqual(describeKanbanEvent({ kind: 'completed', payload: { summary: '配信しました' } }),
    { label: '完了', summary: '配信しました' });
  assert.deepEqual(describeKanbanEvent({ kind: 'decomposed', payload: { child_ids: ['a', 'b'] } }),
    { label: 'タスク分解', summary: '子タスク 2 件' });
  assert.deepEqual(describeKanbanEvent({ kind: 'specified', payload: { changed_fields: ['title', 'body'] } }),
    { label: 'トリアージエージェントが仕様を作成', summary: '更新: title, body' });
  assert.deepEqual(describeKanbanEvent({ kind: 'custom_thing', payload: { foo: 'bar', n: 2, nested: { x: 1 } } }),
    { label: 'custom thing', summary: 'foo=bar n=2' });
  assert.deepEqual(describeKanbanEvent({ kind: 'status', payload: '{"status":"done"}' as unknown as KanbanEvent['payload'] }),
    { label: '完了へ移動', summary: '' });
  assert.deepEqual(describeKanbanEvent({ kind: 'archived', payload: null }), { label: 'アーカイブ済み', summary: '' });

  const events: KanbanEvent[] = [
    { id: 1, task_id: 't', kind: 'created', payload: null, created_at: 10, run_id: null },
    { id: 2, task_id: 't', kind: 'status', payload: null, created_at: 20, run_id: null },
    { id: 3, task_id: 't', kind: 'completed', payload: null, created_at: 20, run_id: null },
  ];
  assert.deepEqual(sortKanbanEvents(events).map((e) => e.id), [3, 2, 1]);
  assert.deepEqual(sortKanbanEvents(events, false).map((e) => e.id), [1, 2, 3]);
  assert.deepEqual(sortKanbanEvents(null), []);

  const nowMs = 1_760_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  assert.equal(formatRelativeTime(nowSec - 2, nowMs), 'たった今');
  assert.equal(formatRelativeTime(nowSec - 30, nowMs), '30秒前');
  assert.equal(formatRelativeTime(nowSec - 180, nowMs), '3分前');
  assert.equal(formatRelativeTime(nowSec - 7200, nowMs), '2時間前');
  assert.equal(formatRelativeTime(nowSec - 3 * 86400, nowMs), '3日前');
  assert.equal(formatRelativeTime(null), '');
  assert.notEqual(formatRelativeTime(nowSec - 10 * 86400, nowMs), '');
}

// ---------------------------------------------------------------- heartbeat / active workers

{
  const nowMs = 1_760_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  assert.equal(KANBAN_HEARTBEAT_STALE_SECONDS, 120);
  assert.deepEqual(heartbeatInfo(nowSec - 12, nowMs), { ageSeconds: 12, stale: false, label: 'Heartbeat 12秒前' });
  assert.deepEqual(heartbeatInfo(nowSec - 60, nowMs), { ageSeconds: 60, stale: false, label: 'Heartbeat 1分前' });
  assert.deepEqual(heartbeatInfo(nowSec - 121, nowMs), { ageSeconds: 121, stale: true, label: 'Heartbeat 2分前' });
  assert.deepEqual(heartbeatInfo(nowSec - 3700, nowMs), { ageSeconds: 3700, stale: true, label: 'Heartbeat 1時間前' });
  assert.deepEqual(heartbeatInfo(nowSec + 5, nowMs), { ageSeconds: 0, stale: false, label: 'Heartbeat 0秒前' });
  assert.deepEqual(heartbeatInfo(null, nowMs), { ageSeconds: null, stale: false, label: 'Heartbeat 未記録' });
  assert.deepEqual(heartbeatInfo(0, nowMs), { ageSeconds: null, stale: false, label: 'Heartbeat 未記録' });

  const ws = [
    worker({ task_id: 't_a', last_heartbeat_at: nowSec - 10 }),
    worker({ task_id: 't_b', last_heartbeat_at: nowSec - 300 }),
  ];
  assert.deepEqual(activeWorkersSummary(ws, nowMs), { count: 2, staleCount: 1, label: '稼働中 2・心拍遅延 1' });
  assert.deepEqual(activeWorkersSummary([ws[0]!], nowMs), { count: 1, staleCount: 0, label: '稼働中 1' });
  assert.deepEqual(activeWorkersSummary([], nowMs), { count: 0, staleCount: 0, label: '稼働中 0' });
  assert.equal(findActiveWorker(ws, 't_b')?.task_id, 't_b');
  assert.equal(findActiveWorker(ws, 'nope'), null);
  assert.equal(findActiveWorker(null, 't_a'), null);
}

// ---------------------------------------------------------------- diagnostics grouping

{
  const rows = [
    {
      task_id: 't_b', task_title: 'B', task_status: 'ready', task_assignee: 'luna',
      diagnostics: [diagnostic('warning', 100), diagnostic('critical', 50)],
    },
    {
      task_id: 't_a', task_title: 'A', task_status: 'blocked', task_assignee: null,
      diagnostics: [diagnostic('error', 200)],
    },
    {
      task_id: 't_c', task_title: 'C', task_status: 'triage', task_assignee: null,
      diagnostics: [diagnostic('error', 300)],
    },
    { task_id: 't_empty', task_title: 'D', task_status: 'done', task_assignee: null, diagnostics: [] },
  ];
  const groups = groupDiagnosticsByTask(rows);
  assert.deepEqual(groups.map((g) => g.task_id), ['t_b', 't_c', 't_a']);
  assert.deepEqual(groups[0]!.diagnostics.map((d) => d.severity), ['critical', 'warning']);
  assert.equal(groups[0]!.highestSeverity, 'critical');
  assert.equal(groups[0]!.lastSeenAt, 100);
  assert.deepEqual(groups[1]!.diagnostics.map((d) => d.title), ['diag']);
  assert.deepEqual(groupDiagnosticsByTask(null), []);
  assert.deepEqual(groupDiagnosticsByTask(undefined), []);

  assert.equal(diagnosticTone('critical'), 'danger');
  assert.equal(diagnosticTone('error'), 'danger');
  assert.equal(diagnosticTone('warning'), 'warning');
  assert.equal(diagnosticTone('info'), 'neutral');
  assert.equal(diagnosticTone(null), 'neutral');

  assert.equal(diagnosticActionLabel({ kind: 'reclaim', label: 'Reclaim task' }), '実行権を回収');
  assert.equal(diagnosticActionLabel({ kind: 'reassign', label: 'Reassign' }), '再割当');
  assert.equal(diagnosticActionLabel({ kind: 'unblock', label: 'Unblock' }), 'ブロックを解除');
  assert.equal(diagnosticActionLabel({ kind: 'comment', label: 'Comment' }), 'コメントを追加');
  assert.equal(diagnosticActionLabel({ kind: 'cli_hint', label: 'Check logs' }), 'Check logs');
}

// ---------------------------------------------------------------- estimate / dispatch formatting

{
  assert.equal(formatEstimateSummary({ ok: true, est_tokens: 6000, complexity: 'S' }), '~6,000 tok · 小（S）');
  assert.equal(formatEstimateSummary({ ok: true, est_tokens: 0, complexity: null }), '~0 tok');
  assert.equal(formatEstimateSummary({ ok: true, complexity: 'L' }), '大（L）');
  assert.equal(formatEstimateSummary({ ok: false, reason: 'x' }), '');
  assert.equal(formatEstimateSummary(null), '');
  assert.equal(estimateComplexityLabel('m'), '中');
  assert.equal(estimateFailureMessage({ reason: 'LLM error' }), '見積もりできませんでした: LLM error');
  assert.equal(estimateFailureMessage({ reason: null }), '見積もりできませんでした');

  assert.equal(
    dispatchResultMessage({ spawned: [['t', 'a', ''], ['t2', 'b', '']], reclaimed: 1, promoted: 2 }),
    'ディスパッチを実行しました（起動 2 件・回収 1 件・昇格 2 件）',
  );
  assert.equal(dispatchResultMessage({}), 'ディスパッチを実行しました（起動 0 件）');
}

// ---------------------------------------------------------------- worker log poll controller

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

const logOf = (content: string): KanbanWorkerLog => ({
  task_id: 't_task', path: '/tmp/log', exists: true, size_bytes: content.length, content, truncated: false,
});

function fakeTimer() {
  let seq = 0;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const timer: KanbanTimer = {
    set(fn, ms) { const id = ++seq; pending.set(id, { fn, ms }); return id; },
    clear(handle) { pending.delete(handle as number); },
  };
  const runWhere = (predicate: (ms: number) => boolean) => {
    for (const [id, entry] of pending) {
      if (!predicate(entry.ms)) continue;
      pending.delete(id);
      entry.fn();
      return true;
    }
    return false;
  };
  return {
    timer,
    pending,
    msList: () => [...pending.values()].map((entry) => entry.ms).sort((a, b) => a - b),
    runMs: (ms: number) => runWhere((value) => value === ms),
  };
}

function pollHarness() {
  const timer = fakeTimer();
  const requests: Deferred<KanbanWorkerLog>[] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const poll = createWorkerLogPoll({
    fetchLog: () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const req = deferred<KanbanWorkerLog>();
      requests.push(req);
      return req.promise.finally(() => { inFlight--; });
    },
    onLog: (log) => logs.push(log.content),
    onError: (error) => errors.push(error),
    timer: timer.timer,
  });
  return {
    timer, requests, logs, errors, poll,
    maxInFlight: () => maxInFlight,
  };
}

// Cadence: immediate fetch on open, 15 s idle → 3 s while running, back to 15 s.
{
  const h = pollHarness();
  h.poll.setActive(true);
  assert.equal(h.requests.length, 1, 'opens with an immediate fetch');
  assert.deepEqual(h.timer.msList(), [], 'no timer while the first request is still in flight');
  h.requests[0]!.resolve(logOf('first'));
  await flush();
  assert.deepEqual(h.logs, ['first']);
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_IDLE_MS]);

  h.poll.setRunning(true);
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_RUNNING_MS], 'status change reschedules the pending timer to 3 s');
  assert.equal(h.timer.runMs(KANBAN_LOG_RUNNING_MS), true);
  assert.equal(h.requests.length, 2);
  h.requests[1]!.resolve(logOf('second'));
  await flush();
  assert.deepEqual(h.logs, ['first', 'second']);
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_RUNNING_MS], 'running cadence repeats at 3 s');

  h.poll.setRunning(false);
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_IDLE_MS], 'idle cadence reschedules to 15 s');
  assert.equal(h.timer.runMs(KANBAN_LOG_IDLE_MS), true);
  assert.equal(h.requests.length, 3);

  // Stop (sheet closed / blur / background): the pending timer is cleared and
  // the in-flight response is discarded.
  h.poll.setActive(false);
  h.requests[2]!.resolve(logOf('after-stop'));
  await flush();
  assert.deepEqual(h.logs, ['first', 'second'], 'response arriving after stop is discarded');
  assert.deepEqual(h.timer.msList(), []);
  assert.equal(h.maxInFlight(), 1);
  h.poll.dispose();
}

// Running from the start → first completion schedules at 3 s.
{
  const h = pollHarness();
  h.poll.setRunning(true);
  h.poll.setActive(true);
  h.requests[0]!.resolve(logOf('running'));
  await flush();
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_RUNNING_MS]);
  h.poll.dispose();
}

// Manual refresh never overlaps an in-flight request; it queues one follow-up.
{
  const h = pollHarness();
  h.poll.setActive(true);
  assert.equal(h.requests.length, 1);
  h.poll.refreshNow();
  h.poll.refreshNow();
  assert.equal(h.requests.length, 1, 'refresh while in flight waits for the current request');
  h.requests[0]!.resolve(logOf('a'));
  await flush();
  assert.equal(h.requests.length, 2, 'the queued refresh starts after the first settles');
  h.requests[1]!.resolve(logOf('b'));
  await flush();
  assert.deepEqual(h.logs, ['a', 'b']);
  assert.equal(h.maxInFlight(), 1);
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_IDLE_MS]);
  h.poll.dispose();
}

// Generation guard across blur/re-focus while a request is still in flight:
// the old response is discarded and the fresh request starts only after the
// old one settles (no overlap).
{
  const h = pollHarness();
  h.poll.setActive(true);
  const oldReq = h.requests[0]!;
  h.poll.setActive(false); // blur / background / close
  h.poll.setActive(true); // focus returns before the old request settles
  assert.equal(h.requests.length, 1, 'does not overlap the still-running old request');
  assert.deepEqual(h.timer.msList(), []);
  oldReq.resolve(logOf('stale'));
  await flush();
  assert.deepEqual(h.logs, [], 'the pre-blur response is discarded by the generation guard');
  assert.equal(h.requests.length, 2, 'a fresh request starts once the old one settles');
  h.requests[1]!.resolve(logOf('fresh'));
  await flush();
  assert.deepEqual(h.logs, ['fresh']);
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_IDLE_MS]);
  assert.equal(h.maxInFlight(), 1);
  h.poll.dispose();
}

// Failure is reported, polling continues, and resume fetches immediately.
{
  const h = pollHarness();
  h.poll.setActive(true);
  h.requests[0]!.reject(new Error('boom'));
  await flush();
  assert.equal(h.errors.length, 1);
  assert.deepEqual(h.logs, []);
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_IDLE_MS], 'transient error still schedules the next poll');
  h.poll.setActive(false);
  assert.deepEqual(h.timer.msList(), [], 'stop clears the timer');
  h.poll.setActive(true);
  assert.equal(h.requests.length, 2, 'resume fetches immediately');
  h.requests[1]!.resolve(logOf('back'));
  await flush();
  assert.deepEqual(h.logs, ['back']);
  assert.deepEqual(h.timer.msList(), [KANBAN_LOG_IDLE_MS]);
  h.poll.dispose();
}

// Dispose drops the pending response and clears timers.
{
  const h = pollHarness();
  h.poll.setActive(true);
  h.poll.dispose();
  h.requests[0]!.resolve(logOf('late'));
  await flush();
  assert.deepEqual(h.logs, []);
  assert.deepEqual(h.timer.msList(), []);
}

// ---------------------------------------------------------------- active workers poll controller

{
  assert.equal(KANBAN_ACTIVE_WORKERS_POLL_MS, 30_000);
  const timer = fakeTimer();
  const requests: Deferred<KanbanActiveWorker[]>[] = [];
  const updates: string[][] = [];
  let errors = 0;
  const poll = createActiveWorkersPoll({
    fetchWorkers: () => {
      const req = deferred<KanbanActiveWorker[]>();
      requests.push(req);
      return req.promise;
    },
    onWorkers: (workers) => updates.push(workers.map((w) => w.task_id)),
    onError: () => { errors++; },
    timer: timer.timer,
  });

  // The initial board/task load already fetched workers; polling arms the 30 s timer.
  poll.setActive(true);
  assert.equal(requests.length, 0);
  assert.deepEqual(timer.msList(), [KANBAN_ACTIVE_WORKERS_POLL_MS]);
  assert.equal(timer.runMs(KANBAN_ACTIVE_WORKERS_POLL_MS), true);
  assert.equal(requests.length, 1);
  assert.deepEqual(timer.msList(), [], 'no next timer while the request is in flight');
  requests[0]!.resolve([worker({ task_id: 't_a' })]);
  await flush();
  assert.deepEqual(updates, [['t_a']]);
  assert.deepEqual(timer.msList(), [KANBAN_ACTIVE_WORKERS_POLL_MS]);

  // Stop (blur / background): clears the timer and discards in-flight responses.
  assert.equal(timer.runMs(KANBAN_ACTIVE_WORKERS_POLL_MS), true);
  assert.equal(requests.length, 2);
  poll.setActive(false);
  assert.deepEqual(timer.msList(), []);
  requests[1]!.resolve([worker({ task_id: 't_stale' })]);
  await flush();
  assert.deepEqual(updates, [['t_a']], 'response after stop is discarded');

  // Resume while another request is in flight: old response discarded, no overlap.
  poll.setActive(true);
  assert.equal(requests.length, 2, 'resume schedules the next interval instead of double-fetching');
  assert.deepEqual(timer.msList(), [KANBAN_ACTIVE_WORKERS_POLL_MS]);
  assert.equal(timer.runMs(KANBAN_ACTIVE_WORKERS_POLL_MS), true);
  assert.equal(requests.length, 3);
  poll.setActive(false);
  poll.setActive(true);
  assert.equal(requests.length, 3, 'does not overlap the stale in-flight request');
  requests[2]!.resolve([worker({ task_id: 't_old' })]);
  await flush();
  assert.deepEqual(updates, [['t_a']], 'pre-blur response is discarded');
  assert.equal(requests.length, 4, 'a fresh request starts once the stale one settles');
  requests[3]!.resolve([worker({ task_id: 't_new' })]);
  await flush();
  assert.deepEqual(updates, [['t_a'], ['t_new']]);
  assert.deepEqual(timer.msList(), [KANBAN_ACTIVE_WORKERS_POLL_MS]);

  // Invalidate (a full reload applied fresher workers): discard in-flight, keep cadence.
  assert.equal(timer.runMs(KANBAN_ACTIVE_WORKERS_POLL_MS), true);
  assert.equal(requests.length, 5);
  poll.invalidate();
  requests[4]!.resolve([worker({ task_id: 't_stale2' })]);
  await flush();
  assert.deepEqual(updates, [['t_a'], ['t_new']], 'invalidated response is discarded');
  assert.deepEqual(timer.msList(), [KANBAN_ACTIVE_WORKERS_POLL_MS], 'cadence continues after the stale response settles');

  // Errors keep polling; dispose drops any late response and clears timers.
  assert.equal(timer.runMs(KANBAN_ACTIVE_WORKERS_POLL_MS), true);
  requests[5]!.reject(new Error('boom'));
  await flush();
  assert.equal(errors, 1);
  assert.deepEqual(timer.msList(), [KANBAN_ACTIVE_WORKERS_POLL_MS]);
  assert.equal(timer.runMs(KANBAN_ACTIVE_WORKERS_POLL_MS), true);
  assert.equal(requests.length, 7);
  poll.dispose();
  requests[6]!.resolve([worker({ task_id: 't_late' })]);
  await flush();
  assert.deepEqual(updates, [['t_a'], ['t_new']]);
  assert.deepEqual(timer.msList(), []);
}

console.log('Kanban Phase 3 UI logic: OK');
