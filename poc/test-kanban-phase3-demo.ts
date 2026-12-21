// bun poc/test-kanban-phase3-demo.ts — offline demo Kanban Phase 3 end to end through
// HermesClient + createKanbanApi + DemoBackend.http(): seeded runs/inspect/log/events,
// diagnostics, reclaim/terminate/reassign/specify/decompose and estimates.
import assert from 'node:assert/strict';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import {
  createKanbanApi, KanbanConflict, KanbanRequestError, KANBAN_LOG_TAIL_BYTES,
  type KanbanApi, type KanbanTimer,
} from '../src/hermes/kanban/kanban-api';
import type { KanbanTask } from '../src/hermes/kanban/types';

const storage = { load: async () => null, save: async () => {}, clear: async () => {} };
const noopTimer: KanbanTimer = { set: () => 1, clear: () => {} };

function manualTimer() {
  let seq = 0;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const timer: KanbanTimer = {
    set(fn, ms) { const id = ++seq; pending.set(id, { fn, ms }); return id; },
    clear(handle) { pending.delete(handle as number); },
  };
  return {
    timer,
    pending,
    run() {
      const first = pending.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      pending.delete(id);
      entry.fn();
      return true;
    },
  };
}

async function fresh(board = 'default', timer: KanbanTimer = noopTimer) {
  const backend = new DemoBackend();
  const client = new HermesClient({ storage });
  await client.startDemo(backend);
  const api = createKanbanApi(client, { board, timer });
  const raw = (path: string, init?: RequestInit) => backend.http(path, init);
  return { backend, client, api, raw };
}

const allTasks = (columns: { name: string; tasks: KanbanTask[] }[]) => columns.flatMap((c) => c.tasks);
const findCard = (columns: { name: string; tasks: KanbanTask[] }[], id: string) =>
  allTasks(columns).find((t) => t.id === id);
const isNotFound = (detail: RegExp) => (e: unknown) => {
  assert(e instanceof KanbanRequestError, String(e));
  assert.equal(e.status, 404);
  assert.match(e.detail ?? '', detail);
  return true;
};
const isConflict = (reason: string, detail: RegExp) => (e: unknown) => {
  assert(e instanceof KanbanConflict, String(e));
  assert.equal(e.kind, 'conflict');
  assert.equal(e.status, 409);
  assert.equal(e.conflict.reason, reason);
  assert.match(e.detail ?? '', detail);
  return true;
};

// ---------------------------------------------------------------- seeded runs / workers / inspect / logs / events

{
  const { client, api } = await fresh();
  const runningDetail = await api.fetchTask('t_f6a7b8c9');
  assert.equal(runningDetail.runs.length, 1);
  const run = runningDetail.runs[0]!;
  assert.equal(run.task_id, 't_f6a7b8c9');
  assert.equal(run.profile, 'research-bot');
  assert.equal(run.status, 'running');
  assert.equal(run.ended_at, null);
  assert.equal(run.worker_pid, 4821);
  assert.equal(run.claim_lock, 'demo-host:4821');
  assert.ok(run.claim_expires! > Math.floor(Date.now() / 1000));
  assert.ok(run.started_at > 0 && run.last_heartbeat_at! >= run.started_at);
  assert.equal(runningDetail.task.current_run_started_at, run.started_at);
  assert(runningDetail.events.some((e) => e.kind === 'claimed' && e.run_id === run.id));

  // Multi-line worker log + tail slicing (server read_worker_log shape).
  const log = await api.fetchTaskLog('t_f6a7b8c9');
  assert.equal(log.task_id, 't_f6a7b8c9');
  assert.equal(log.path, '/demo/kanban/default/logs/t_f6a7b8c9.log');
  assert.equal(log.exists, true);
  assert.equal(log.truncated, false);
  assert.match(log.content, /worker claimed t_f6a7b8c9/);
  assert.match(log.content, /冷却温度を確認/);
  assert.match(log.content, /観測メモを更新中/);
  assert.ok(log.content.trim().split('\n').length >= 7, 'multi-line log');
  assert.equal(log.size_bytes, new TextEncoder().encode(log.content).byteLength);
  const tailed = await api.fetchTaskLog('t_f6a7b8c9', { tail: 96 });
  assert.equal(tailed.truncated, true);
  assert.equal(tailed.size_bytes, log.size_bytes);
  assert.ok(tailed.content.length < log.content.length);
  assert.ok(log.content.endsWith(tailed.content), 'tail keeps the end of the log');
  assert.equal(tailed.path, log.path);
  const absentLog = await api.fetchTaskLog('t_c3d4e5f6');
  assert.deepEqual(absentLog, {
    task_id: 't_c3d4e5f6', path: '/demo/kanban/default/logs/t_c3d4e5f6.log',
    exists: false, size_bytes: 0, content: '', truncated: false,
  });
  await assert.rejects(api.fetchTaskLog('t_missing'), isNotFound(/task t_missing not found/));
  assert.equal(KANBAN_LOG_TAIL_BYTES, 16384);

  // Completed + failed runs carry outcome/summary/error.
  const blockedDetail = await api.fetchTask('t_a7b8c9d0');
  assert.equal(blockedDetail.task.consecutive_failures, 2);
  assert.match(blockedDetail.task.last_failure_error ?? '', /code 137/);
  const failedRun = blockedDetail.runs.find((r) => r.outcome === 'crashed')!;
  assert(failedRun);
  assert.equal(failedRun.status, 'failed');
  assert.equal(failedRun.ended_at != null, true);
  assert.match(failedRun.error ?? '', /memory limit/);
  assert.equal(failedRun.summary, null);
  const blockedRun = blockedDetail.runs.find((r) => r.outcome === 'blocked')!;
  assert.match(blockedRun.summary ?? '', /月面ホールの貸出時間/);
  const doneDetail = await api.fetchTask('t_b8c9d0e1');
  assert.equal(doneDetail.runs[0]?.outcome, 'completed');
  assert.match(doneDetail.runs[0]?.summary ?? '', /第12号を基地のチャット/);
  const doneLog = await api.fetchTaskLog('t_b8c9d0e1');
  assert.equal(doneLog.exists, true);
  assert.match(doneLog.content, /completed:/);

  // Active workers joins open runs with running cards.
  const workers = await api.fetchActiveWorkers();
  assert.equal(workers.count, 1);
  assert.deepEqual(workers.workers, [{
    run_id: run.id, task_id: 't_f6a7b8c9', task_title: '月面望遠鏡の冷却点検', task_status: 'running',
    task_assignee: 'research-bot', profile: 'research-bot', worker_pid: 4821, started_at: run.started_at,
    claim_lock: 'demo-host:4821', claim_expires: run.claim_expires,
    last_heartbeat_at: run.last_heartbeat_at, max_runtime_seconds: null,
  }]);
  assert.ok(workers.checked_at > 0);
  const libraryApi = createKanbanApi(client, { board: 'library' });
  assert.deepEqual((await libraryApi.fetchActiveWorkers()).workers, []);
  assert.equal((await libraryApi.fetchActiveWorkers()).count, 0);
  libraryApi.dispose();

  // GET /runs/{id} + inspect live/dead.
  assert.deepEqual(await api.fetchRun(run.id), run);
  await assert.rejects(api.fetchRun(999999), isNotFound(/run 999999 not found/));
  const inspect = await api.inspectRun(run.id);
  assert.equal(inspect.run_id, run.id);
  assert.equal(inspect.alive, true);
  assert.equal(inspect.pid, 4821);
  assert.equal(typeof inspect.cpu_percent, 'number');
  assert.ok((inspect.memory_rss_bytes ?? 0) > 0);
  assert.ok((inspect.memory_vms_bytes ?? 0) >= (inspect.memory_rss_bytes ?? 0));
  assert.ok((inspect.num_threads ?? 0) > 0);
  assert.ok((inspect.num_fds ?? 0) >= 0);
  assert.equal(inspect.status, 'sleeping');
  assert.equal(inspect.create_time, run.started_at);
  assert.deepEqual(inspect.cmdline, ['hermes', 'kanban', 'worker', '--task', 't_f6a7b8c9', '--profile', 'research-bot']);
  await assert.rejects(api.inspectRun(999999), isNotFound(/run 999999 not found/));

  const reviewDetail = await api.fetchTask('t_c3d4e5f6');
  const endedRun = reviewDetail.runs[0]!;
  const dead = await api.inspectRun(endedRun.id);
  assert.deepEqual(dead, { run_id: endedRun.id, alive: false, reason: 'run already ended' });
  assert.equal('pid' in dead, false);

  client.stopDemo();
  api.dispose();
}

// ---------------------------------------------------------------- diagnostics

{
  const { client, api } = await fresh();
  const diag = await api.fetchDiagnostics();
  assert.equal(diag.count, diag.diagnostics.reduce((sum, row) => sum + row.diagnostics.length, 0));
  assert.ok(diag.count >= 3);
  for (const row of diag.diagnostics) {
    assert.equal(typeof row.task_id, 'string');
    assert.equal(typeof row.task_title, 'string');
    assert.equal(typeof row.task_status, 'string');
    assert.ok(row.task_assignee === null || typeof row.task_assignee === 'string');
    assert.ok(row.diagnostics.length > 0);
    for (const d of row.diagnostics) {
      assert.equal(typeof d.kind, 'string');
      assert.ok(['warning', 'error', 'critical'].includes(d.severity));
      assert.equal(typeof d.title, 'string');
      assert.equal(typeof d.detail, 'string');
      assert.ok(Array.isArray(d.actions));
      for (const action of d.actions) {
        assert.equal(typeof action.kind, 'string');
        assert.equal(typeof action.label, 'string');
      }
      assert.ok(d.count >= 1);
      assert.equal(typeof d.first_seen_at, 'number');
      assert.equal(typeof d.last_seen_at, 'number');
      assert.equal(typeof d.data, 'object');
    }
  }
  const rowOf = (id: string) => diag.diagnostics.find((r) => r.task_id === id);
  const triageRow = rowOf('t_a1b2c3d4')!;
  assert.equal(triageRow.task_status, 'triage');
  assert.equal(triageRow.task_assignee, null);
  assert.equal(triageRow.diagnostics[0]?.kind, 'unassigned');
  assert.equal(triageRow.diagnostics[0]?.severity, 'warning');
  assert.ok(triageRow.diagnostics[0]?.actions.some((a) => a.kind === 'reassign'));

  const blockedRow = rowOf('t_a7b8c9d0')!;
  assert.equal(blockedRow.task_status, 'blocked');
  assert.deepEqual(blockedRow.diagnostics.map((d) => d.kind), ['repeated_failures', 'blocked']);
  const failures = blockedRow.diagnostics[0]!;
  assert.equal(failures.severity, 'error');
  assert.equal(failures.count, 2);
  assert.match(failures.detail, /code 137/);
  assert.equal(failures.data.consecutive_failures, 2);
  assert.equal(failures.data.most_recent_outcome, 'crashed');
  assert.ok(failures.actions.some((a) => a.kind === 'cli_hint'));
  const blocked = blockedRow.diagnostics[1]!;
  assert.equal(blocked.severity, 'warning');
  assert.match(blocked.detail, /月面ホールの貸出時間/);
  assert.deepEqual(blocked.actions.map((a) => a.kind), ['comment', 'unblock']);

  const readyRow = rowOf('t_e5f6a7b8')!;
  assert.equal(readyRow.task_status, 'ready');
  assert.equal(readyRow.diagnostics[0]?.kind, 'stranded_in_ready');
  assert.equal(readyRow.diagnostics[0]?.data.assignee, 'daily-helper');
  assert.ok(readyRow.diagnostics[0]?.actions.some((a) => a.kind === 'reassign'));

  // GET /tasks/{id} carries the same task-level diagnostics as the board sheet.
  const triageTask = await api.fetchTask('t_a1b2c3d4');
  assert.equal(triageTask.task.diagnostics?.[0]?.kind, 'unassigned');
  const blockedTask = await api.fetchTask('t_a7b8c9d0');
  assert.deepEqual(blockedTask.task.diagnostics?.map((d) => d.kind), ['repeated_failures', 'blocked']);
  assert.equal((await api.fetchTask('t_b8c9d0e1')).task.diagnostics, undefined, 'no diagnostics when healthy');

  // Severity filter mirrors severity_at_or_above (unknown => empty).
  const errors = await api.fetchDiagnostics({ severity: 'error' });
  assert.equal(errors.count, 2);
  assert.deepEqual(errors.diagnostics.map((r) => r.task_id), ['t_e5f6a7b8', 't_a7b8c9d0']);
  assert.deepEqual(errors.diagnostics[0]?.diagnostics.map((d) => d.kind), ['stranded_in_ready']);
  assert.deepEqual(errors.diagnostics[1]?.diagnostics.map((d) => d.kind), ['repeated_failures']);
  assert.deepEqual(await api.fetchDiagnostics({ severity: 'critical' }), { diagnostics: [], count: 0 });
  assert.deepEqual(await api.fetchDiagnostics({ severity: 'nope' }), { diagnostics: [], count: 0 });
  assert.deepEqual(await api.fetchDiagnostics(), diag);

  // Second board returns its own diagnostics.
  const libraryApi = createKanbanApi(client, { board: 'library' });
  const libraryDiag = await libraryApi.fetchDiagnostics();
  assert(libraryDiag.count >= 2);
  assert(libraryDiag.diagnostics.some((r) => r.task_id === 't_2b3c4d5e' && r.diagnostics.some((d) => d.kind === 'blocked')));
  assert(libraryDiag.diagnostics.some((r) => r.task_id === 't_1a2b3c4d' && r.diagnostics.some((d) => d.kind === 'stranded_in_ready')));
  libraryApi.dispose();
  client.stopDemo();
  api.dispose();
}

// ---------------------------------------------------------------- reclaim / terminate

{
  const { client, api } = await fresh();
  await assert.rejects(api.reclaimTask('t_e5f6a7b8'), isConflict('reclaim-refused', /cannot reclaim t_e5f6a7b8: not in a claimable state/));
  await assert.rejects(api.reclaimTask('t_missing'), isConflict('reclaim-refused', /cannot reclaim t_missing: not in a claimable state/));

  const before = await api.fetchBoard();
  const detailBefore = await api.fetchTask('t_f6a7b8c9');
  const runId = detailBefore.runs[0]!.id;
  assert.deepEqual(await api.reclaimTask('t_f6a7b8c9', { reason: '  ブラウザから回収  ' }), { ok: true, task_id: 't_f6a7b8c9' });
  const detailAfter = await api.fetchTask('t_f6a7b8c9');
  assert.equal(detailAfter.task.status, 'ready');
  assert.equal(detailAfter.task.claim_lock, null);
  assert.equal(detailAfter.task.claim_expires, null);
  assert.equal(detailAfter.task.worker_pid, null);
  assert.equal(detailAfter.task.current_run_id, null);
  assert.equal(detailAfter.task.consecutive_failures, 0);
  assert.equal(detailAfter.task.last_failure_error, null);
  assert.equal(detailAfter.task.started_at, detailBefore.task.started_at, 'first-ever start is preserved');
  const closed = detailAfter.runs[0]!;
  assert.equal(closed.id, runId);
  assert.equal(closed.status, 'reclaimed');
  assert.equal(closed.outcome, 'reclaimed');
  assert.ok(closed.ended_at != null);
  assert.equal(closed.summary, null);
  assert.equal(closed.error, 'manual_reclaim: ブラウザから回収');
  assert.equal(closed.claim_expires, null);
  assert.deepEqual(closed.metadata, {
    prev_pid: 4821, host_local: true, termination_attempted: true, terminated: true, sigkill: false,
  });
  const reclaimedEvent = detailAfter.events.at(-1)!;
  assert.equal(reclaimedEvent.kind, 'reclaimed');
  assert.equal(reclaimedEvent.run_id, runId);
  assert.deepEqual(reclaimedEvent.payload, {
    manual: true, reason: 'ブラウザから回収', prev_lock: 'demo-host:4821', retry_status: 'ready',
    prev_pid: 4821, host_local: true, termination_attempted: true, terminated: true, sigkill: false,
  });
  const after = await api.fetchBoard();
  assert.ok(after.latest_event_id > before.latest_event_id);
  assert.equal(after.latest_event_id, reclaimedEvent.id);
  assert.equal(findCard(after.columns, 't_f6a7b8c9')?.status, 'ready');
  assert.equal((await api.fetchActiveWorkers()).count, 0);
  assert.deepEqual(await api.inspectRun(runId), { run_id: runId, alive: false, reason: 'run already ended' });
  await assert.rejects(api.reclaimTask('t_f6a7b8c9'), isConflict('reclaim-refused', /not in a claimable state/));

  client.stopDemo();
  api.dispose();
}

{
  // terminate mirrors reclaim; ended/unknown runs have distinct 409/404 errors.
  const { client, api } = await fresh();
  const runningDetail = await api.fetchTask('t_f6a7b8c9');
  const runId = runningDetail.runs[0]!.id;
  const before = await api.fetchBoard();
  assert.deepEqual(await api.terminateRun(runId, { reason: ' 停止テスト ' }), {
    ok: true, run_id: runId, task_id: 't_f6a7b8c9',
  });
  const detail = await api.fetchTask('t_f6a7b8c9');
  assert.equal(detail.task.status, 'ready');
  assert.equal(detail.task.worker_pid, null);
  assert.equal(detail.task.current_run_id, null);
  assert.equal(detail.runs[0]?.outcome, 'reclaimed');
  assert.equal(detail.runs[0]?.error, 'manual_reclaim: 停止テスト');
  assert.equal((await api.fetchActiveWorkers()).count, 0);
  const event = detail.events.at(-1)!;
  assert.equal(event.kind, 'reclaimed');
  assert.equal(event.payload?.reason, '停止テスト');
  assert.ok((await api.fetchBoard()).latest_event_id > before.latest_event_id);
  await assert.rejects(api.terminateRun(runId), isConflict('run-ended', new RegExp(`run ${runId} already ended`)));

  const reviewRun = (await api.fetchTask('t_c3d4e5f6')).runs[0]!;
  await assert.rejects(api.terminateRun(reviewRun.id), isConflict('run-ended', /already ended/));
  await assert.rejects(api.terminateRun(999999), isNotFound(/run 999999 not found/));
  client.stopDemo();
  api.dispose();
}

// ---------------------------------------------------------------- reassign

{
  const { client, api } = await fresh();
  // Blocked task reassign resets the failure streak and clears repeated_failures diagnostics.
  assert.deepEqual(await api.reassignTask('t_a7b8c9d0', 'research-bot', { reclaimFirst: false }), {
    ok: true, task_id: 't_a7b8c9d0', assignee: 'research-bot',
  });
  const blockedDetail = await api.fetchTask('t_a7b8c9d0');
  assert.equal(blockedDetail.task.assignee, 'research-bot');
  assert.equal(blockedDetail.task.consecutive_failures, 0);
  assert.equal(blockedDetail.task.last_failure_error, null);
  const assigned = blockedDetail.events.at(-1)!;
  assert.equal(assigned.kind, 'assigned');
  assert.deepEqual(assigned.payload, { assignee: 'research-bot', from: 'default' });
  const afterReassign = await api.fetchDiagnostics();
  const blockedRow = afterReassign.diagnostics.find((r) => r.task_id === 't_a7b8c9d0')!;
  assert.deepEqual(blockedRow.diagnostics.map((d) => d.kind), ['blocked']);

  // Unassign sends null through and logs `from`.
  assert.deepEqual(await api.reassignTask('t_e5f6a7b8', null), {
    ok: true, task_id: 't_e5f6a7b8', assignee: null,
  });
  const unassigned = await api.fetchTask('t_e5f6a7b8');
  assert.equal(unassigned.task.assignee, null);
  assert.deepEqual(unassigned.events.at(-1)?.payload, { assignee: null, from: 'daily-helper' });

  // Running task: server default (reclaim_first=false) refuses with a 409 conflict.
  await assert.rejects(api.reassignTask('t_f6a7b8c9', 'daily-helper', { reclaimFirst: false }),
    isConflict('reassign-running', /unknown id, or still running/));
  assert.equal((await api.fetchTask('t_f6a7b8c9')).task.status, 'running');
  await assert.rejects(api.reassignTask('t_missing', 'default', { reclaimFirst: false }),
    isConflict('reassign-running', /cannot reassign t_missing/));

  // Client default reclaim_first=true mirrors Desktop: reclaim the run, then assign.
  const before = await api.fetchBoard();
  assert.deepEqual(await api.reassignTask('t_f6a7b8c9', 'daily-helper'), {
    ok: true, task_id: 't_f6a7b8c9', assignee: 'daily-helper',
  });
  const reassigned = await api.fetchTask('t_f6a7b8c9');
  assert.equal(reassigned.task.status, 'ready');
  assert.equal(reassigned.task.assignee, 'daily-helper');
  assert.equal(reassigned.task.worker_pid, null);
  assert.equal(reassigned.task.current_run_id, null);
  assert.equal(reassigned.task.claim_lock, null);
  assert.equal(reassigned.runs[0]?.outcome, 'reclaimed');
  assert.equal(reassigned.runs[0]?.error, 'manual_reclaim: reassign');
  const tailKinds = reassigned.events.slice(-2).map((e) => e.kind);
  assert.deepEqual(tailKinds, ['reclaimed', 'assigned']);
  assert.equal(reassigned.events.at(-2)?.payload?.reason, 'reassign');
  assert.deepEqual(reassigned.events.at(-1)?.payload, { assignee: 'daily-helper', from: 'research-bot' });
  assert.ok((await api.fetchBoard()).latest_event_id > before.latest_event_id);
  assert.equal((await api.fetchActiveWorkers()).count, 0);

  // Explicit reason is forwarded to the reclaim step and the run error.
  const f2 = await fresh();
  await f2.api.reassignTask('t_f6a7b8c9', 'daily-helper', { reason: ' モデル切替 ' });
  const reassignedWithReason = await f2.api.fetchTask('t_f6a7b8c9');
  assert.equal(reassignedWithReason.runs[0]?.error, 'manual_reclaim: モデル切替');
  assert.equal(reassignedWithReason.events.at(-2)?.payload?.reason, 'モデル切替');
  f2.client.stopDemo();
  f2.api.dispose();

  client.stopDemo();
  api.dispose();
}

// ---------------------------------------------------------------- specify

{
  const { client, api } = await fresh();
  const before = await api.fetchBoard();
  const result = await api.specifyTask('t_a1b2c3d4', { author: ' ルナ ' });
  assert.deepEqual(result, {
    ok: true, task_id: 't_a1b2c3d4', reason: 'specified', new_title: '夜の読み聞かせ会の案内ポスター',
  });
  const detail = await api.fetchTask('t_a1b2c3d4');
  assert.equal(detail.task.status, 'ready', 'moved triage -> todo -> recompute_ready promoted it');
  assert.equal(detail.task.title, '夜の読み聞かせ会の案内ポスター');
  assert.match(detail.task.body ?? '', /^## 目的\n夜の読み聞かせ会の案内ポスター を実現する。/);
  assert.match(detail.task.body ?? '', /告知を、図書館の掲示板と基地の朝のたよりに載せたい/);
  assert.match(detail.task.body ?? '', /## 完了条件\n- 内容を確認し、関係者に共有する/);
  assert.equal(detail.task.assignee, null);
  const comment = detail.comments.at(-1)!;
  assert.equal(comment.author, 'ルナ');
  assert.equal(comment.body, 'Specified — updated body and promoted to todo.');
  assert.deepEqual(detail.events.slice(-2).map((e) => [e.kind, e.payload]), [
    ['specified', { changed_fields: ['body'] }],
    ['promoted', null],
  ]);
  const after = await api.fetchBoard();
  assert.ok(after.latest_event_id > before.latest_event_id);
  assert.equal(after.latest_event_id, detail.events.at(-1)?.id);
  assert.equal(findCard(after.columns, 't_a1b2c3d4')?.status, 'ready');
  assert.equal(allTasks(after.columns).some((t) => t.status === 'triage'), false);
  // Unassigned triage diagnostic clears once the card leaves triage.
  const diag = await api.fetchDiagnostics();
  assert.equal(diag.diagnostics.some((r) => r.task_id === 't_a1b2c3d4'), false);

  // Non-triage / unknown answer 200 {ok:false} and never mutate or advance events.
  const latest = (await api.fetchBoard()).latest_event_id;
  assert.deepEqual(await api.specifyTask('t_a1b2c3d4'), {
    ok: false, task_id: 't_a1b2c3d4', reason: "task is not in triage (status='ready')", new_title: null,
  });
  assert.deepEqual(await api.specifyTask('t_missing'), {
    ok: false, task_id: 't_missing', reason: 'unknown task id', new_title: null,
  });
  assert.equal((await api.fetchBoard()).latest_event_id, latest);

  // Default author fallback and a body-less triage card.
  const created = await api.createTask({ title: '朝の放送の相談', stage: 'triage' });
  assert.equal(created.task.status, 'triage');
  const spec2 = await api.specifyTask(created.task.id);
  assert.equal(spec2.ok, true);
  const detail2 = await api.fetchTask(created.task.id);
  assert.equal(detail2.task.status, 'ready');
  assert.match(detail2.task.body ?? '', /（元のメモなし）/);
  assert.equal(detail2.comments.at(-1)?.author, 'demo');

  // Raw handler accepts {author} only; blank author falls back.
  client.stopDemo();
  api.dispose();
}

// ---------------------------------------------------------------- decompose

{
  const { client, api } = await fresh();
  const before = await api.fetchBoard();
  const rootId = 't_a1b2c3d4';
  const result = await api.decomposeTask(rootId, { author: ' ルナ ' });
  assert.equal(result.ok, true);
  assert.equal(result.task_id, rootId);
  assert.equal(result.reason, 'decomposed into 3 children');
  assert.equal(result.fanout, true);
  assert.equal(result.new_title, null);
  assert.equal(result.child_ids.length, 3);
  for (const id of result.child_ids) assert.match(id, /^t_[0-9a-f]{8}$/);
  const [c0, c1, c2] = result.child_ids as [string, string, string];

  const root = await api.fetchTask(rootId);
  assert.equal(root.task.status, 'todo', 'root waits on every child');
  assert.equal(root.task.assignee, 'default');
  assert.equal(root.task.title, '夜の読み聞かせ会の案内ポスター');
  assert.deepEqual(root.links.parents, [...result.child_ids].sort());
  assert.deepEqual(root.links.children, []);
  assert.deepEqual(root.link_tasks?.map((t) => t.id).sort(), [...result.child_ids].sort());
  assert.equal(root.events.at(-1)?.kind, 'decomposed');
  assert.deepEqual(root.events.at(-1)?.payload, { child_ids: result.child_ids, root_assignee: 'default' });
  assert.equal(root.comments.at(-1)?.author, 'ルナ');
  assert.equal(root.comments.at(-1)?.body, `Decomposed into ${result.child_ids.join(', ')}. Root will wake when all children complete.`);

  const child0 = await api.fetchTask(c0);
  const child1 = await api.fetchTask(c1);
  const child2 = await api.fetchTask(c2);
  assert.equal(child0.task.status, 'ready');
  assert.equal(child1.task.status, 'todo');
  assert.equal(child2.task.status, 'todo');
  assert.equal(child0.task.title, '夜の読み聞かせ会の案内ポスター — 下調べ');
  assert.equal(child1.task.title, '夜の読み聞かせ会の案内ポスター — 作業');
  assert.equal(child2.task.title, '夜の読み聞かせ会の案内ポスター — 確認');
  for (const child of [child0, child1, child2]) {
    assert.equal(child.task.assignee, 'default');
    assert.equal(child.task.tenant, '図書館');
    assert.equal(child.task.created_by, 'ルナ');
    assert.equal(child.task.workspace_kind, 'scratch');
    assert.ok(child.links.children.includes(rootId), 'root waits on every child');
    assert.deepEqual(child.events[0], {
      ...child.events[0]!, kind: 'created', payload: { by: 'ルナ', from_decompose_of: rootId },
    });
  }
  assert.deepEqual(child0.links.parents, []);
  assert.deepEqual(child1.links.parents, [c0]);
  assert.deepEqual(child2.links.parents, [c1]);
  assert.deepEqual(child0.links.children, [c1, rootId].sort());
  assert.deepEqual(child1.links.children, [c2, rootId].sort());
  assert.deepEqual(child2.links.children, [rootId]);
  assert.equal(child0.events.at(-1)?.kind, 'promoted');
  assert.deepEqual(child1.events.at(-1), {
    ...child1.events.at(-1)!, kind: 'linked', payload: { parent: c0, child: c1 },
  });
  assert.deepEqual(child2.events.at(-1), {
    ...child2.events.at(-1)!, kind: 'linked', payload: { parent: c1, child: c2 },
  });

  const after = await api.fetchBoard();
  assert.ok(after.latest_event_id > before.latest_event_id);
  assert.equal(findCard(after.columns, rootId)?.status, 'todo');
  assert.equal(findCard(after.columns, c0)?.status, 'ready');
  assert.equal(findCard(after.columns, c1)?.status, 'todo');
  assert.equal(findCard(after.columns, c2)?.status, 'todo');
  assert.deepEqual(findCard(after.columns, rootId)?.link_counts, { parents: 3, children: 0 });

  // Not in triage / unknown answer 200 {ok:false} without new cards.
  const latest = after.latest_event_id;
  assert.deepEqual(await api.decomposeTask(rootId), {
    ok: false, task_id: rootId, reason: "task is not in triage (status='todo')",
    fanout: false, child_ids: [], new_title: null,
  });
  assert.deepEqual(await api.decomposeTask('t_missing'), {
    ok: false, task_id: 't_missing', reason: 'unknown task id',
    fanout: false, child_ids: [], new_title: null,
  });
  assert.equal((await api.fetchBoard()).latest_event_id, latest);

  // Completing the chain wakes the root when every child is done.
  await api.patchTask(c0, { status: 'done', summary: '下調べ完了' });
  assert.equal((await api.fetchTask(c1)).task.status, 'ready');
  await api.patchTask(c1, { status: 'done', summary: '作業完了' });
  assert.equal((await api.fetchTask(c2)).task.status, 'ready');
  await api.patchTask(c2, { status: 'done', summary: '確認完了' });
  const rootReady = await api.fetchTask(rootId);
  assert.equal(rootReady.task.status, 'ready');
  assert.equal(rootReady.events.at(-1)?.kind, 'promoted');

  // A re-triaged root with prior decomposed history refuses a second fan-out.
  await api.patchTask(rootId, { status: 'triage' });
  assert.deepEqual(await api.decomposeTask(rootId), {
    ok: false, task_id: rootId, reason: 'task already decomposed or moved out of triage',
    fanout: false, child_ids: [], new_title: null,
  });

  // A fresh triage card works too (default author, no root assignee).
  const freshCard = await api.createTask({ title: '夜の読み聞かせ会のちらし', stage: 'triage' });
  const res2 = await api.decomposeTask(freshCard.task.id);
  assert.equal(res2.ok, true);
  assert.equal(res2.child_ids.length, 3);
  const root2 = await api.fetchTask(freshCard.task.id);
  assert.equal(root2.task.assignee, 'default');
  assert.equal(root2.comments.at(-1)?.author, 'demo');
  const root2Child0 = await api.fetchTask(res2.child_ids[0]!);
  assert.equal(root2Child0.task.status, 'ready');
  assert.equal(root2Child0.task.title, '夜の読み聞かせ会のちらし — 下調べ');

  client.stopDemo();
  api.dispose();
}

// ---------------------------------------------------------------- estimate (demo deterministic, no mutation)

{
  const timer = manualTimer();
  const { client, api } = await fresh('default', timer.timer);
  const before = await api.fetchBoard();
  const small = await api.estimateNewTask('短い作業');
  assert.deepEqual(small, {
    ok: true, est_tokens: 6000, complexity: 'S',
    rationale: '短い単発の作業なので小規模と見積もりました。', model: 'demo-estimator',
  });
  assert.deepEqual(await api.estimateNewTask('  短い作業  '), small, 'deterministic and trimmed');
  const withBody = await api.estimateNewTask('短い作業', '本文あり');
  assert.equal(withBody.ok, true);
  assert.equal(withBody.complexity, 'S');
  const medium = await api.estimateNewTask('中くらいの作業', 'あ'.repeat(200));
  assert.equal(medium.ok, true);
  assert.equal(medium.complexity, 'M');
  assert.equal(medium.est_tokens, 28000);
  const large = await api.estimateNewTask('大きな改修', Array.from({ length: 20 }, () => '行'.repeat(20)).join('\n'));
  assert.equal(large.ok, true);
  assert.equal(large.complexity, 'L');
  assert.equal(large.est_tokens, 84000);
  assert.deepEqual(await api.estimateNewTask('   ', '詳細'), { ok: false, reason: 'a title is required to estimate' });
  assert.deepEqual(await api.estimateNewTask(''), { ok: false, reason: 'a title is required to estimate' });

  const existing = await api.estimateTask('t_c3d4e5f6');
  assert.equal(existing.ok, true);
  assert.equal(existing.complexity, 'M');
  assert.equal(existing.est_tokens, 28000);
  assert.equal(typeof existing.rationale, 'string');
  assert.equal(existing.model, 'demo-estimator');
  assert.deepEqual(await api.estimateTask('t_c3d4e5f6'), existing);
  await assert.rejects(api.estimateTask('t_missing'), isNotFound(/task t_missing not found/));

  // Estimates never mutate the board or nudge the dispatcher.
  assert.equal((await api.fetchBoard()).latest_event_id, before.latest_event_id);
  assert.equal(timer.pending.size, 0, 'estimate methods never schedule a dispatch');

  const rawEstimate = await client.requestJson<Record<string, unknown>>(
    '/api/plugins/kanban/estimate', { method: 'POST', body: JSON.stringify({}) },
  );
  assert.deepEqual(rawEstimate, { ok: false, reason: 'a title is required to estimate' });
  await assert.rejects(
    client.requestJson('/api/plugins/kanban/tasks/t_missing/estimate?board=default', { method: 'POST', body: '{}' }),
    (e: unknown) => (e as { status?: number; detail?: string }).status === 404
      && (e as { detail?: string }).detail === 'task t_missing not found',
  );
  client.stopDemo();
  api.dispose();
}

// ---------------------------------------------------------------- raw routing / method guards

{
  const { client, api, raw } = await fresh();
  assert.throws(() => raw('/api/plugins/kanban/diagnostics', { method: 'POST' }), (e: unknown) =>
    (e as { status?: number }).status === 405);
  assert.throws(() => raw('/api/plugins/kanban/estimate'), (e: unknown) =>
    (e as { status?: number }).status === 405);
  assert.throws(() => raw('/api/plugins/kanban/workers/active', { method: 'POST' }), (e: unknown) =>
    (e as { status?: number }).status === 405);
  const runningRun = (await api.fetchTask('t_f6a7b8c9')).runs[0]!;
  assert.throws(() => raw(`/api/plugins/kanban/runs/${runningRun.id}/terminate`), (e: unknown) =>
    (e as { status?: number }).status === 405);
  assert.throws(() => raw(`/api/plugins/kanban/runs/${runningRun.id}/inspect`, { method: 'POST' }), (e: unknown) =>
    (e as { status?: number }).status === 405);
  assert.throws(() => raw('/api/plugins/kanban/runs/not-an-int'), (e: unknown) =>
    (e as { status?: number }).status === 422);
  assert.throws(() => raw('/api/plugins/kanban/tasks/t_f6a7b8c9/log?tail=0'), (e: unknown) =>
    (e as { status?: number }).status === 422);
  assert.throws(() => raw('/api/plugins/kanban/tasks/t_f6a7b8c9/log?tail=nope'), (e: unknown) =>
    (e as { status?: number }).status === 422);
  const rawLog = await raw('/api/plugins/kanban/tasks/t_f6a7b8c9/log?board=default');
  const rawLogBody = await rawLog.json() as { content: string; exists: boolean; truncated: boolean };
  assert.equal(rawLogBody.exists, true);
  assert.equal(rawLogBody.truncated, false);
  assert.match(rawLogBody.content, /worker claimed t_f6a7b8c9/);
  client.stopDemo();
  api.dispose();
}

console.log('kanban phase3 demo: runs, inspect, log, diagnostics, control actions, specify/decompose and estimates OK');
