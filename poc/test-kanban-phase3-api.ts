// bun poc/test-kanban-phase3-api.ts — Phase 3 Kanban client over a fake HermesClient:
// diagnostics, active workers, runs/inspect/terminate, reclaim/specify/reassign/decompose,
// worker log tail, estimates, dispatch nudges, read-only guard and error mapping.
import assert from 'node:assert/strict';
import {
  createKanbanApi, KANBAN_AUX_TIMEOUT_GRACE_MS, KANBAN_DECOMPOSE_TIMEOUT_MS, KANBAN_DISPATCH_DELAY_MS,
  KANBAN_DISPATCH_NUDGED_ENDPOINTS, KANBAN_ESTIMATE_TIMEOUT_MS, KANBAN_LOG_POLL_IDLE_MS,
  KANBAN_LOG_POLL_RUNNING_MS, KANBAN_LOG_TAIL_BYTES, KANBAN_SPECIFY_TIMEOUT_MS,
  KanbanAuthError, KanbanConflict, KanbanReadOnly, KanbanRequestError, KanbanUnsupported,
  parseConflictDetail, toKanbanError, type KanbanClient, type KanbanTimer,
} from '../src/hermes/kanban/kanban-api';
import type {
  KanbanActiveWorkersResult, KanbanDiagnosticsResult, KanbanRun, KanbanRunInspect,
  KanbanTaskEstimate, KanbanWorkerLog,
} from '../src/hermes/kanban/types';

const BASE = '/api/plugins/kanban';
const httpError = (status: number, detail?: string, message = `Gateway HTTP ${status}`) =>
  Object.assign(Error(message), detail !== undefined ? { status, detail } : { status });

type Call = { method: string; path: string; body: unknown; init?: RequestInit };
type Answer = unknown | ((path: string, init?: RequestInit) => unknown);

function fake(
  answers: Record<string, Answer> = {},
  opts: { devAttach?: boolean; noHttp?: boolean; rejectWrites?: boolean } = {},
) {
  const calls: Call[] = [];
  const client = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach, demo: false, writable: true }),
    requestJson: async (path: string, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      let body: unknown;
      if (typeof init?.body === 'string') {
        try { body = JSON.parse(init.body); } catch { body = init.body; }
      }
      calls.push({ method, path, body, init });
      if (opts.noHttp) throw Error('No HTTP session');
      if (opts.rejectWrites && method !== 'GET' && method !== 'HEAD') throw Error('Test authority required');
      const key = `${method} ${path}`;
      if (!(key in answers)) throw httpError(404, 'Not Found');
      const answer = answers[key];
      return typeof answer === 'function' ? (answer as (p: string, i?: RequestInit) => unknown)(path, init) : answer;
    },
  } as unknown as KanbanClient;
  return { client, calls };
}

function manualTimer() {
  let seq = 1;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const timer: KanbanTimer = {
    set(fn, ms) { const id = seq++; pending.set(id, { fn, ms }); return id; },
    clear(handle) { pending.delete(handle as number); },
  };
  return {
    timer,
    pending,
    run(handle?: number) {
      const entry = handle !== undefined ? pending.get(handle) : [...pending.values()][0];
      if (!entry) return false;
      if (handle !== undefined) pending.delete(handle);
      else pending.delete([...pending.entries()][0][0]);
      entry.fn();
      return true;
    },
  };
}

const run: KanbanRun = {
  id: 7, task_id: 't_1', profile: 'research-bot', step_key: null, status: 'running',
  claim_lock: 'host:4821', claim_expires: 1700000900, worker_pid: 4821, max_runtime_seconds: null,
  last_heartbeat_at: 1700000000, started_at: 1700000000, ended_at: null, outcome: null,
  summary: null, metadata: null, error: null,
};

// ---------------------------------------------------------------- exported constants

assert.equal(KANBAN_DISPATCH_DELAY_MS, 400);
assert.equal(KANBAN_LOG_TAIL_BYTES, 16384);
assert.equal(KANBAN_LOG_POLL_RUNNING_MS, 3000);
assert.equal(KANBAN_LOG_POLL_IDLE_MS, 15000);
assert.deepEqual([...KANBAN_DISPATCH_NUDGED_ENDPOINTS], [
  'POST /runs/{id}/terminate',
  'POST /tasks/{id}/reclaim',
  'POST /tasks/{id}/reassign',
  'POST /tasks/{id}/specify',
  'POST /tasks/{id}/decompose',
  'POST /tasks/bulk',
]);

// ---------------------------------------------------------------- reads: paths, queries, board

{
  const diagnostics: KanbanDiagnosticsResult = {
    diagnostics: [{
      task_id: 't_1', task_title: '確認', task_status: 'blocked', task_assignee: 'default',
      diagnostics: [{
        kind: 'stuck_in_blocked', severity: 'warning', title: 'Task has been blocked for 25h',
        detail: 'Blocked.', actions: [{ kind: 'comment', label: 'Add a comment', payload: {}, suggested: true }],
        count: 1, first_seen_at: 100, last_seen_at: 200, run_id: null, data: { age_hours: 25 },
      }],
    }],
    count: 1,
  };
  const workers: KanbanActiveWorkersResult = {
    workers: [{
      run_id: 7, task_id: 't_1', task_title: '冷却点検', task_status: 'running', task_assignee: 'research-bot',
      profile: 'research-bot', worker_pid: 4821, started_at: 1700000000, claim_lock: 'host:4821',
      claim_expires: 1700000900, last_heartbeat_at: 1700000000, max_runtime_seconds: null,
    }],
    count: 1,
    checked_at: 1700000010,
  };
  const inspect: KanbanRunInspect = {
    run_id: 7, alive: true, pid: 4821, cpu_percent: 12.5, memory_rss_bytes: 1000, memory_vms_bytes: 2000,
    num_threads: 4, num_fds: 12, status: 'sleeping', create_time: 1700000000, cmdline: ['hermes', 'worker'],
  };
  const log: KanbanWorkerLog = {
    task_id: 't/1 a', path: '/srv/kanban/logs/t_1 a.log', exists: true, size_bytes: 400,
    content: 'last line\n', truncated: true,
  };
  const f = fake({
    [`GET ${BASE}/diagnostics?board=library`]: diagnostics,
    [`GET ${BASE}/diagnostics?severity=error&board=library`]: { diagnostics: [], count: 0 },
    [`GET ${BASE}/workers/active?board=library`]: workers,
    [`GET ${BASE}/runs/7?board=library`]: { run },
    [`GET ${BASE}/runs/7/inspect?board=library`]: inspect,
    [`GET ${BASE}/tasks/t%2F1%20a/log?tail=16384&board=library`]: log,
    [`GET ${BASE}/tasks/t%2F1%20a/log?tail=4096&board=library`]: { ...log, truncated: false },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  assert.deepEqual(await api.fetchDiagnostics(), diagnostics);
  assert.deepEqual(await api.fetchDiagnostics({ severity: '  error  ' }), { diagnostics: [], count: 0 });
  assert.deepEqual(await api.fetchActiveWorkers(), workers);
  assert.deepEqual(await api.fetchRun(7), run);
  assert.deepEqual(await api.inspectRun(7), inspect);
  assert.deepEqual(await api.fetchTaskLog('t/1 a'), log);
  assert.equal((await api.fetchTaskLog('t/1 a', { tail: 4096 })).truncated, false);

  assert.equal(f.calls.length, 7);
  for (const call of f.calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.init?.body, undefined);
    assert.equal(new URL('https://x' + call.path).searchParams.get('board'), 'library', call.path);
  }
  assert.equal(f.calls[1]?.path, `${BASE}/diagnostics?severity=error&board=library`);
  assert.equal(f.calls[5]?.path, `${BASE}/tasks/t%2F1%20a/log?tail=16384&board=library`);
  api.dispose();

  // No selected board: new reads never append `board`.
  const f2 = fake({
    [`GET ${BASE}/workers/active`]: { workers: [], count: 0, checked_at: 1 },
    [`GET ${BASE}/runs/7`]: { run },
  });
  const noBoard = createKanbanApi(f2.client);
  assert.deepEqual(await noBoard.fetchActiveWorkers(), { workers: [], count: 0, checked_at: 1 });
  assert.deepEqual(await noBoard.fetchRun(7), run);
  assert.equal(f2.calls[0]?.path, `${BASE}/workers/active`);
  assert.equal(f2.calls[1]?.path, `${BASE}/runs/7`);
  noBoard.dispose();
}

{
  // Run lookup failures keep the server 404 shape; a missing envelope is also a 404.
  const f = fake({
    [`GET ${BASE}/runs/99?board=library`]: () => { throw httpError(404, 'run 99 not found'); },
    [`GET ${BASE}/runs/7?board=library`]: { run: null },
    [`GET ${BASE}/runs/99/inspect?board=library`]: () => { throw httpError(404, 'run 99 not found'); },
    [`GET ${BASE}/tasks/t_missing/log?tail=16384&board=library`]: () => { throw httpError(404, 'task t_missing not found'); },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  await assert.rejects(api.fetchRun(99), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && e.detail === 'run 99 not found');
  await assert.rejects(api.fetchRun(7), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /実行が見つかりません/.test(e.message));
  await assert.rejects(api.inspectRun(99), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && e.detail === 'run 99 not found');
  await assert.rejects(api.fetchTaskLog('t_missing'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && e.detail === 'task t_missing not found');
  await assert.rejects(api.fetchRun(Number.NaN), (e: unknown) =>
    e instanceof KanbanRequestError && /実行 ID が不正です/.test(e.message));
  assert.equal(f.calls.length, 4, 'NaN run id never hits the server');
  api.dispose();
}

// ---------------------------------------------------------------- reclaim / reassign

{
  const timer = manualTimer();
  const f = fake({
    [`POST ${BASE}/tasks/t_1/reclaim?board=library`]: { ok: true, task_id: 't_1' },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [], reclaimed: 0, promoted: 0 },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  assert.deepEqual(await api.reclaimTask('t_1'), { ok: true, task_id: 't_1' });
  assert.equal(f.calls[0]?.method, 'POST');
  assert.equal(f.calls[0]?.path, `${BASE}/tasks/t_1/reclaim?board=library`);
  assert.deepEqual(f.calls[0]?.body, {});
  assert.equal(new Headers(f.calls[0]?.init?.headers).get('content-type'), 'application/json');
  assert.equal(timer.pending.size, 1);
  assert.equal([...timer.pending.values()][0]?.ms, 400);

  await api.reclaimTask('t_1', { reason: '  手動回収  ' });
  assert.deepEqual(f.calls[1]?.body, { reason: '手動回収' });
  assert.equal(timer.pending.size, 1, 'same board nudge coalesces');
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f.calls.at(-1)?.path, `${BASE}/dispatch?board=library`);
  assert(timer.pending.size === 0);
  api.dispose();
}

{
  // reclaim 409 maps to a typed conflict with `reclaim-refused`, no nudge.
  const timer = manualTimer();
  const detail = 'cannot reclaim t_1: not in a claimable state (not running, or unknown id)';
  const f = fake({
    [`POST ${BASE}/tasks/t_1/reclaim?board=library`]: () => { throw httpError(409, detail); },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  await assert.rejects(api.reclaimTask('t_1'), (e: unknown) => {
    assert(e instanceof KanbanConflict);
    assert.equal(e.conflict.reason, 'reclaim-refused');
    assert.equal(e.conflict.raw, detail);
    assert.equal(e.status, 409);
    assert.equal(e.detail, detail);
    assert.deepEqual(e.blockers, []);
    return true;
  });
  assert.equal(timer.pending.size, 0);
  assert(!timer.run());
  api.dispose();
}

{
  const timer = manualTimer();
  const f = fake({
    [`POST ${BASE}/tasks/t_1/reassign?board=library`]: { ok: true, task_id: 't_1', assignee: 'daily-helper' },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [], reclaimed: 0, promoted: 0 },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  // Desktop default: reclaim_first: true.
  assert.deepEqual(await api.reassignTask('t_1', 'daily-helper'), { ok: true, task_id: 't_1', assignee: 'daily-helper' });
  assert.equal(f.calls[0]?.path, `${BASE}/tasks/t_1/reassign?board=library`);
  assert.deepEqual(f.calls[0]?.body, { profile: 'daily-helper', reclaim_first: true });
  assert.equal(timer.pending.size, 1);

  await api.reassignTask('t_1', ' daily-helper ', { reclaimFirst: false, reason: ' モデル不調 ' });
  assert.deepEqual(f.calls[1]?.body, {
    profile: 'daily-helper', reclaim_first: false, reason: 'モデル不調',
  });
  assert.equal(timer.pending.size, 1);

  // Unassign: null / blank profile omits `profile` (matches Hermes Optional[str] = None and avoids profile-guard).
  const fNull = fake({
    [`POST ${BASE}/tasks/t_1/reassign?board=library`]: { ok: true, task_id: 't_1', assignee: null },
  });
  const apiNull = createKanbanApi(fNull.client, { board: 'library', timer: timer.timer });
  assert.deepEqual(await apiNull.reassignTask('t_1', null), { ok: true, task_id: 't_1', assignee: null });
  assert.deepEqual(fNull.calls[0]?.body, { reclaim_first: true });
  await apiNull.reassignTask('t_1', '   ');
  assert.deepEqual(fNull.calls[1]?.body, { reclaim_first: true });
  assert.equal(timer.pending.size, 2, 'each api instance debounces independently (one per board)');
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f.calls.at(-1)?.path, `${BASE}/dispatch?board=library`);
  assert(timer.pending.size === 1);
  timer.run();
  await Bun.sleep(0);
  assert.equal(timer.pending.size, 0);
  api.dispose(); apiNull.dispose();
}

{
  // Both reassign 409 wordings map to `reassign-running`; failed calls never nudge.
  const timer = manualTimer();
  const details = [
    'cannot reassign t_1: unknown id, or still running (pass reclaim_first=true to release the claim first)',
    'cannot reassign t_1: currently running (claimed). Wait for completion or reclaim the stale lock first.',
  ];
  for (const detail of details) {
    const f = fake({
      [`POST ${BASE}/tasks/t_1/reassign?board=library`]: () => { throw httpError(409, detail); },
    });
    const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
    await assert.rejects(api.reassignTask('t_1', 'default', { reclaimFirst: false }), (e: unknown) => {
      assert(e instanceof KanbanConflict);
      assert.equal(e.conflict.reason, 'reassign-running');
      assert.equal(e.detail, detail);
      return true;
    });
    assert.equal(timer.pending.size, 0);
    api.dispose();
  }
}

// ---------------------------------------------------------------- specify / decompose

{
  const timer = manualTimer();
  const ok = { ok: true, task_id: 't_1', reason: 'specified', new_title: '仕様化した題名' };
  const f = fake({
    [`POST ${BASE}/tasks/t_1/specify?board=library`]: ok,
    [`POST ${BASE}/tasks/t_2/specify?board=library`]: { ok: false, task_id: 't_2', reason: 'unknown task id', new_title: null },
    [`POST ${BASE}/tasks/t_1/decompose?board=library`]: {
      ok: true, task_id: 't_1', reason: 'decomposed into 2 children', fanout: true, child_ids: ['t_a', 't_b'], new_title: null,
    },
    [`POST ${BASE}/tasks/t_2/decompose?board=library`]: {
      ok: false, task_id: 't_2', reason: "task is not in triage (status='ready')", fanout: false, child_ids: [], new_title: null,
    },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [], reclaimed: 0, promoted: 0 },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  assert.deepEqual(await api.specifyTask('t_1'), ok);
  assert.deepEqual(f.calls[0]?.body, {});
  assert.equal(f.calls[0]?.path, `${BASE}/tasks/t_1/specify?board=library`);
  assert.equal(timer.pending.size, 1, 'ok specify nudges the dispatcher');

  // Non-OK is a 200 payload: returned inline and never nudges.
  const noOk = await api.specifyTask('t_2');
  assert.equal(noOk.ok, false);
  assert.equal(noOk.reason, 'unknown task id');
  const decomposeOk = await api.decomposeTask('t_1', { author: ' ルナ ' });
  assert.deepEqual(decomposeOk.child_ids, ['t_a', 't_b']);
  assert.deepEqual(f.calls[2]?.body, { author: 'ルナ' });
  assert.equal(f.calls[2]?.path, `${BASE}/tasks/t_1/decompose?board=library`);
  const decomposeFail = await api.decomposeTask('t_2');
  assert.equal(decomposeFail.ok, false);
  assert.deepEqual(f.calls[3]?.body, {});
  assert.equal(timer.pending.size, 1, 'still only the earlier successful specify timer');

  // Flush and check only one dispatch POST happened.
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f.calls.filter((c) => c.path === `${BASE}/dispatch?board=library`).length, 1);
  assert.equal(timer.pending.size, 0);

  // A non-OK first call schedules nothing.
  const f2 = fake({
    [`POST ${BASE}/tasks/t_3/specify?board=library`]: { ok: false, task_id: 't_3', reason: 'unknown task id', new_title: null },
    [`POST ${BASE}/tasks/t_3/decompose?board=library`]: {
      ok: false, task_id: 't_3', reason: 'unknown task id', fanout: false, child_ids: [], new_title: null,
    },
  });
  const api2 = createKanbanApi(f2.client, { board: 'library', timer: timer.timer });
  assert.equal((await api2.specifyTask('t_3')).ok, false);
  assert.equal((await api2.decomposeTask('t_3')).ok, false);
  assert.equal(timer.pending.size, 0);
  // Transport error on specify is a request error and never nudges.
  const down = fake({
    [`POST ${BASE}/tasks/t_1/specify?board=library`]: () => { throw httpError(500, 'boom'); },
  });
  const downApi = createKanbanApi(down.client, { board: 'library', timer: timer.timer });
  await assert.rejects(downApi.specifyTask('t_1'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 500 && e.detail === 'boom');
  assert.equal(timer.pending.size, 0);
  api.dispose(); api2.dispose(); downApi.dispose();
}

// ---------------------------------------------------------------- terminate / inspect

{
  const timer = manualTimer();
  const f = fake({
    [`POST ${BASE}/runs/7/terminate?board=library`]: { ok: true, run_id: 7, task_id: 't_1' },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [], reclaimed: 0, promoted: 0 },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  assert.deepEqual(await api.terminateRun(7), { ok: true, run_id: 7, task_id: 't_1' });
  assert.equal(f.calls[0]?.path, `${BASE}/runs/7/terminate?board=library`);
  assert.deepEqual(f.calls[0]?.body, {});
  assert.equal(timer.pending.size, 1);
  assert([timer.run()]);
  await Bun.sleep(0);
  assert.equal(f.calls.at(-1)?.path, `${BASE}/dispatch?board=library`);
  assert.equal(timer.pending.size, 0);

  const api2 = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  await api2.terminateRun(7, { reason: ' 停止 ' });
  assert.deepEqual(f.calls[2]?.body, { reason: '停止' });
  api.dispose(); api2.dispose();
}

{
  // terminate 404 / 409 statuses and parsed conflict reasons; no nudge on failures.
  const timer = manualTimer();
  const cases: [number, string, string | null][] = [
    [409, 'run 7 already ended', 'run-ended'],
    [409, 'cannot terminate run 7: task t_1 is no longer in a reclaimable state', 'reclaim-refused'],
  ];
  for (const [status, detail, reason] of cases) {
    const f = fake({
      [`POST ${BASE}/runs/7/terminate?board=library`]: () => { throw httpError(status, detail); },
    });
    const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
    await assert.rejects(api.terminateRun(7), (e: unknown) => {
      assert(e instanceof KanbanConflict);
      assert.equal(e.conflict.reason, reason);
      assert.equal(e.detail, detail);
      assert.equal(e.status, 409);
      return true;
    });
    assert.equal(timer.pending.size, 0);
    api.dispose();
  }
  const missing = fake({
    [`POST ${BASE}/runs/99/terminate?board=library`]: () => { throw httpError(404, 'run 99 not found'); },
  });
  const missingApi = createKanbanApi(missing.client, { board: 'library', timer: timer.timer });
  await assert.rejects(missingApi.terminateRun(99), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && e.detail === 'run 99 not found');
  assert.equal(timer.pending.size, 0);
  missingApi.dispose();
}

// ---------------------------------------------------------------- estimate (aux model, explicit only)

{
  const ok: KanbanTaskEstimate = {
    ok: true, est_tokens: 42000, complexity: 'M', rationale: 'multi-file edit', model: 'aux-mini',
  };
  const f = fake({
    [`POST ${BASE}/tasks/t_1/estimate?board=library`]: ok,
    [`POST ${BASE}/tasks/t_2/estimate?board=library`]: { ok: false, reason: 'could not parse an estimate from the model' },
    [`POST ${BASE}/tasks/t_missing/estimate?board=library`]: () => { throw httpError(404, 'task t_missing not found'); },
    [`POST ${BASE}/estimate`]: ok,
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  assert.deepEqual(await api.estimateTask('t_1'), ok);
  assert.equal(f.calls[0]?.method, 'POST');
  assert.equal(f.calls[0]?.path, `${BASE}/tasks/t_1/estimate?board=library`);
  assert.deepEqual(f.calls[0]?.body, {});
  assert.equal((await api.estimateTask('t_2')).ok, false);
  await assert.rejects(api.estimateTask('t_missing'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && e.detail === 'task t_missing not found');

  // /estimate has no board query param in the server handler (Desktop omits it too).
  assert.deepEqual(await api.estimateNewTask('  月面ホールの椅子並べ  ', '  星見会の前に椅子を 20 脚並べる。  '), ok);
  assert.equal(f.calls[3]?.method, 'POST');
  assert.equal(f.calls[3]?.path, `${BASE}/estimate`);
  assert.deepEqual(f.calls[3]?.body, { title: '月面ホールの椅子並べ', body: '星見会の前に椅子を 20 脚並べる。' });

  await api.estimateNewTask('見出しだけ');
  assert.deepEqual(f.calls[4]?.body, { title: '見出しだけ' });
  await api.estimateNewTask('   ');
  assert.deepEqual(f.calls[5]?.body, { title: '' });
  api.dispose();
}

// ---------------------------------------------------------------- aux-model deadlines (long server waits)

{
  // Hermes server-side model timeouts: specify 120 s, decompose 180 s, estimate 60 s.
  // Client deadlines sit a little above them and replace the 10 s default fetch timeout.
  assert.equal(KANBAN_AUX_TIMEOUT_GRACE_MS, 15_000);
  assert.equal(KANBAN_SPECIFY_TIMEOUT_MS, 135_000);
  assert.equal(KANBAN_DECOMPOSE_TIMEOUT_MS, 195_000);
  assert.equal(KANBAN_ESTIMATE_TIMEOUT_MS, 75_000);
  assert.ok(KANBAN_SPECIFY_TIMEOUT_MS > 120_000);
  assert.ok(KANBAN_DECOMPOSE_TIMEOUT_MS > 180_000);
  assert.ok(KANBAN_ESTIMATE_TIMEOUT_MS > 60_000);

  const timer = manualTimer();
  const f = fake({
    [`POST ${BASE}/tasks/t_1/specify?board=library`]: { ok: true, task_id: 't_1', reason: 'specified', new_title: null },
    [`POST ${BASE}/tasks/t_1/decompose?board=library`]: {
      ok: true, task_id: 't_1', reason: 'decomposed into 1 children', fanout: true, child_ids: ['t_c'], new_title: null,
    },
    [`POST ${BASE}/tasks/t_1/estimate?board=library`]: { ok: true, est_tokens: 1000, complexity: 'S' },
    [`POST ${BASE}/estimate`]: { ok: true, est_tokens: 1000, complexity: 'S' },
    [`GET ${BASE}/workers/active?board=library`]: { workers: [], count: 0, checked_at: 1 },
    [`POST ${BASE}/tasks/t_1/reclaim?board=library`]: { ok: true, task_id: 't_1' },
    [`POST ${BASE}/tasks/t_1/reassign?board=library`]: { ok: true, task_id: 't_1', assignee: 'luna' },
    [`POST ${BASE}/runs/7/terminate?board=library`]: { ok: true, run_id: 7, task_id: 't_1' },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [], reclaimed: 0, promoted: 0 },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  await api.specifyTask('t_1');
  await api.decomposeTask('t_1');
  await api.estimateTask('t_1');
  await api.estimateNewTask('見出し', '本文');
  await api.fetchActiveWorkers();
  await api.reclaimTask('t_1');
  await api.reassignTask('t_1', 'luna');
  await api.terminateRun(7);

  const auxCalls = f.calls.slice(0, 4);
  assert.deepEqual(auxCalls.map((c) => c.path), [
    `${BASE}/tasks/t_1/specify?board=library`,
    `${BASE}/tasks/t_1/decompose?board=library`,
    `${BASE}/tasks/t_1/estimate?board=library`,
    `${BASE}/estimate`,
  ]);
  for (const call of auxCalls) {
    assert.ok(call.init?.signal instanceof AbortSignal, `${call.path} passes its own AbortSignal`);
    assert.equal(call.init?.signal?.aborted, false);
  }
  assert.notEqual(auxCalls[0]?.init?.signal, auxCalls[1]?.init?.signal, 'each aux call owns its controller');
  for (const call of f.calls.slice(4, 8)) {
    assert.equal(call.init?.signal, undefined, `${call.path} keeps the transport's default deadline`);
  }
  assert.equal(timer.pending.size, 1, 'only the dispatch debounce timer is pending; aux timers cleared');
  api.dispose();
}

// ---------------------------------------------------------------- debounce coalescing across new writes

{
  const timer = manualTimer();
  const f = fake({
    [`POST ${BASE}/tasks/t_1/reclaim?board=library`]: { ok: true, task_id: 't_1' },
    [`POST ${BASE}/tasks/t_2/reassign?board=library`]: { ok: true, task_id: 't_2', assignee: 'default' },
    [`POST ${BASE}/runs/7/terminate?board=library`]: { ok: true, run_id: 7, task_id: 't_1' },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [], reclaimed: 0, promoted: 0 },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  await api.reclaimTask('t_1');
  await api.reassignTask('t_2', 'default');
  await api.terminateRun(7);
  assert.equal(timer.pending.size, 1, 'rapid state changes coalesce into one 400ms nudge');
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f.calls.filter((c) => c.path === `${BASE}/dispatch?board=library`).length, 1);
  api.dispose();
}

// ---------------------------------------------------------------- conflict parsing

{
  const parsed = (detail: string) => parseConflictDetail(detail);
  assert.equal(parsed('run 3 already ended').reason, 'run-ended');
  assert.equal(parsed('cannot reclaim t_1: not in a claimable state (not running, or unknown id)').reason, 'reclaim-refused');
  assert.equal(parsed('cannot terminate run 3: task t_1 is no longer in a reclaimable state').reason, 'reclaim-refused');
  assert.equal(parsed('cannot reassign t_1: unknown id, or still running (pass reclaim_first=true to release the claim first)').reason, 'reassign-running');
  assert.equal(parsed('cannot reassign t_1: currently running (claimed). Wait for completion or reclaim the stale lock first.').reason, 'reassign-running');
  assert.equal(parsed('something else entirely').reason, 'unknown');
  assert.equal(toKanbanError(httpError(409, 'run 3 already ended')).kind, 'conflict');
}

// ---------------------------------------------------------------- read-only guard / dev-attach / auth / board errors

{
  // TEST_PROFILE_ONLY guard refuses every POST (including estimate), maps to KanbanReadOnly.
  const f = fake({
    [`GET ${BASE}/diagnostics?board=library`]: { diagnostics: [], count: 0 },
    [`GET ${BASE}/workers/active?board=library`]: { workers: [], count: 0, checked_at: 1 },
    [`GET ${BASE}/runs/7?board=library`]: { run },
    [`GET ${BASE}/runs/7/inspect?board=library`]: { run_id: 7, alive: false, reason: 'run already ended' },
    [`GET ${BASE}/tasks/t_1/log?tail=16384&board=library`]: {
      task_id: 't_1', path: '/p', exists: false, size_bytes: 0, content: '', truncated: false,
    },
  }, { rejectWrites: true });
  const timer = manualTimer();
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  assert.deepEqual(await api.fetchDiagnostics(), { diagnostics: [], count: 0 });
  assert.deepEqual(await api.fetchActiveWorkers(), { workers: [], count: 0, checked_at: 1 });
  assert.equal((await api.fetchRun(7)).id, 7);
  assert.equal((await api.inspectRun(7)).alive, false);
  assert.equal((await api.fetchTaskLog('t_1')).exists, false);
  const writes: Array<[string, () => Promise<unknown>]> = [
    ['terminateRun', () => api.terminateRun(7)],
    ['reclaimTask', () => api.reclaimTask('t_1')],
    ['specifyTask', () => api.specifyTask('t_1')],
    ['reassignTask', () => api.reassignTask('t_1', 'default')],
    ['decomposeTask', () => api.decomposeTask('t_1')],
    ['estimateTask', () => api.estimateTask('t_1')],
    ['estimateNewTask', () => api.estimateNewTask('見積もり')],
  ];
  for (const [name, call] of writes) {
    await assert.rejects(call(), (e: unknown) => {
      assert(e instanceof KanbanReadOnly, name);
      assert.equal(e.kind, 'read-only');
      assert.equal(e.detail, 'Test authority required');
      assert.match(e.message, /テストモード中は Kanban を変更できません/);
      return true;
    }, name);
  }
  assert.equal(timer.pending.size, 0, 'refused writes never schedule a dispatch');
  api.dispose();
}

{
  // dev-attach refuses every new method before any network call.
  const f = fake({}, { devAttach: true });
  const api = createKanbanApi(f.client, { board: 'library' });
  const calls: Array<[string, () => Promise<unknown>]> = [
    ['fetchDiagnostics', () => api.fetchDiagnostics()],
    ['fetchActiveWorkers', () => api.fetchActiveWorkers()],
    ['fetchRun', () => api.fetchRun(7)],
    ['inspectRun', () => api.inspectRun(7)],
    ['terminateRun', () => api.terminateRun(7)],
    ['reclaimTask', () => api.reclaimTask('t_1')],
    ['specifyTask', () => api.specifyTask('t_1')],
    ['reassignTask', () => api.reassignTask('t_1', 'default')],
    ['decomposeTask', () => api.decomposeTask('t_1')],
    ['fetchTaskLog', () => api.fetchTaskLog('t_1')],
    ['estimateTask', () => api.estimateTask('t_1')],
    ['estimateNewTask', () => api.estimateNewTask('見積もり')],
  ];
  for (const [name, call] of calls) {
    await assert.rejects(call(), (e: unknown) =>
      e instanceof KanbanUnsupported && e.kind === 'unsupported' && /この接続では/.test(e.message), name);
  }
  assert.equal(f.calls.length, 0);
  api.dispose();

  const noHttp = fake({}, { noHttp: true });
  await assert.rejects(createKanbanApi(noHttp.client).fetchDiagnostics(), (e: unknown) =>
    e instanceof KanbanUnsupported && /この接続では/.test(e.message));
}

{
  // 401/403 -> auth error; board validation 400/404 stay request errors with detail.
  const f = fake({
    [`GET ${BASE}/diagnostics?board=library`]: () => { throw httpError(401, 'Session expired'); },
    [`GET ${BASE}/workers/active?board=library`]: () => { throw httpError(403); },
    [`GET ${BASE}/runs/7?board=library`]: () => { throw httpError(404, "board 'library' is archived"); },
    [`GET ${BASE}/tasks/t_1/log?tail=16384&board=library`]: () => { throw httpError(400, "invalid board slug 'bad slug': nope"); },
    [`GET ${BASE}/tasks/t_1/log?tail=0&board=library`]: () => { throw httpError(422); },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  await assert.rejects(api.fetchDiagnostics(), (e: unknown) =>
    e instanceof KanbanAuthError && e.status === 401 && e.detail === 'Session expired');
  await assert.rejects(api.fetchActiveWorkers(), (e: unknown) =>
    e instanceof KanbanAuthError && e.status === 403 && /認証が必要/.test(e.message));
  await assert.rejects(api.fetchRun(7), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && e.detail === "board 'library' is archived");
  await assert.rejects(api.fetchTaskLog('t_1'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /invalid board slug/.test(e.detail ?? ''));
  // Out-of-range tail is forwarded so the server can reject it (422 here).
  const rawTail = await api.fetchTaskLog('t_1', { tail: 0 }).catch((e: unknown) => e);
  assert(rawTail instanceof KanbanRequestError && rawTail.status === 422);
  const tailCall = f.calls.at(-1)!;
  assert.equal(tailCall.path, `${BASE}/tasks/t_1/log?tail=0&board=library`);
  api.dispose();
}

console.log('kanban phase3 api: endpoints, bodies, queries, dispatch nudges, guards and conflicts OK');
