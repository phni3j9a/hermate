// bun poc/test-kanban-api.ts — Kanban REST client over a fake HermesClient: paths/queries,
// bodies, error kinds, 409 blocker parsing, debounced dispatch and create + follow-up recovery.
import assert from 'node:assert/strict';
import {
  createKanbanApi, KanbanAuthError, KanbanConflict, KanbanReadOnly, KanbanRequestError,
  KanbanUnsupported, parseConflictDetail, toKanbanError, type KanbanClient, type KanbanTimer,
} from '../src/hermes/kanban/kanban-api';
import { buildScheduleBlockReason, parseScheduledMarker } from '../src/hermes/kanban/schedule';
import type { KanbanTask } from '../src/hermes/kanban/types';

const httpError = (status: number, detail?: string, message = `Gateway HTTP ${status}`) =>
  Object.assign(Error(message), detail !== undefined ? { status, detail } : { status });

type Call = { method: string; path: string; body: unknown; init?: RequestInit };
type Answer = unknown | ((path: string, init?: RequestInit) => unknown);

function fake(answers: Record<string, Answer> = {}, opts: { devAttach?: boolean; noHttp?: boolean } = {}) {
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

const nowSec = () => Math.floor(Date.now() / 1000);
const task = (over: Partial<KanbanTask> = {}): KanbanTask => ({
  id: 't_12345678', title: '朝の点検', body: null, assignee: 'daily-helper', status: 'ready',
  priority: 0, created_by: 'demo', created_at: nowSec(), started_at: null, completed_at: null,
  workspace_kind: 'scratch', workspace_path: null, claim_lock: null, claim_expires: null,
  tenant: '基地', ...over,
});
const BASE = '/api/plugins/kanban';

// ---------------------------------------------------------------- reads: paths, queries, board param

{
  const boards = { boards: [{ slug: 'default', name: '月面基地' }], current: 'default' };
  const board = { columns: [{ name: 'ready', tasks: [task()] }], tenants: ['基地'], assignees: ['daily-helper'], latest_event_id: 12, now: nowSec() };
  const workflow = { columns: [], manual: {}, archived: 'archived' };
  const detail = { task: task(), comments: [], events: [], attachments: [], links: { parents: [], children: [] }, runs: [] };
  const orchestration = {
    orchestrator_profile: '', default_assignee: '', auto_decompose: true, auto_promote_children: true,
    resolved_orchestrator_profile: 'default', resolved_default_assignee: 'research-bot', active_profile: 'default',
  };
  const f = fake({
    [`GET ${BASE}/boards?board=library`]: boards,
    [`GET ${BASE}/board?include_archived=true&tenant=${encodeURIComponent('図書館')}&board=library`]: board,
    [`GET ${BASE}/workflow?board=library`]: workflow,
    [`GET ${BASE}/assignees?board=library`]: { assignees: [{ name: 'default', on_disk: true, counts: { ready: 1 } }] },
    [`GET ${BASE}/profiles?board=library`]: { profiles: [{ name: 'default', is_default: true, model: 'Luna Mini', provider: 'moon-demo', description: '', description_auto: false, skill_count: 1 }] },
    [`GET ${BASE}/projects?board=library`]: { projects: [{ id: 'demo-library', slug: 'library', name: '月面図書館', primary_path: '/demo/projects/library', icon: '📚', color: '#fbbf24' }] },
    [`GET ${BASE}/projects?all_agents=1&board=library`]: { projects: [{ id: 'demo-library', name: '月面図書館', profile: 'default' }] },
    [`GET ${BASE}/model-options?board=library`]: { providers: [{ slug: 'moon-demo', label: '月面デモ', models: ['Luna Mini'] }] },
    [`GET ${BASE}/orchestration?board=library`]: orchestration,
    [`GET ${BASE}/tasks/t%2F1%20a?board=library`]: detail,
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  assert.deepEqual(await api.fetchBoards(), boards);
  assert.deepEqual(await api.fetchBoard({ includeArchived: true, tenant: ' 図書館 ' }), board);
  assert.deepEqual(await api.fetchWorkflow(), workflow);
  assert.deepEqual(await api.fetchAssignees(), [{ name: 'default', on_disk: true, counts: { ready: 1 } }]);
  assert.equal((await api.fetchProfiles())[0]?.name, 'default');
  assert.deepEqual(await api.fetchProjects(), [{ id: 'demo-library', slug: 'library', name: '月面図書館', primary_path: '/demo/projects/library', icon: '📚', color: '#fbbf24' }]);
  assert.deepEqual(await api.fetchProjects({ allAgents: true }), [{ id: 'demo-library', name: '月面図書館', profile: 'default' }]);
  assert.deepEqual(await api.fetchModelOptions(), [{ slug: 'moon-demo', label: '月面デモ', models: ['Luna Mini'] }]);
  assert.deepEqual(await api.fetchOrchestration(), orchestration);
  assert.deepEqual(await api.fetchTask('t/1 a'), detail);
  assert.equal(f.calls.length, 10);
  for (const call of f.calls) {
    assert.equal(call.method, 'GET');
    assert.equal(new URL('https://x' + call.path).searchParams.get('board'), 'library', call.path);
    assert(!call.path.includes('/switch'), 'never calls the server-wide switch route');
  }
  assert.equal(f.calls[1]?.path, `${BASE}/board?include_archived=true&tenant=${encodeURIComponent('図書館')}&board=library`);
}

{
  // No selected board: no board query at all; function getter is read per call.
  const f = fake({
    [`GET ${BASE}/boards`]: { boards: [], current: 'default' },
    [`GET ${BASE}/boards?board=library`]: { boards: [], current: 'library' },
  });
  let selected = '';
  const api = createKanbanApi(f.client, { board: () => selected });
  assert.equal(api.board(), '');
  assert.deepEqual(await api.fetchBoards(), { boards: [], current: 'default' });
  assert.equal(f.calls[0]?.path, `${BASE}/boards`);
  selected = 'library';
  assert.equal(api.board(), 'library');
  assert.deepEqual(await api.fetchBoards(), { boards: [], current: 'library' });
  assert.equal(f.calls[1]?.path, `${BASE}/boards?board=library`);
}

// ---------------------------------------------------------------- writes: bodies, dispatch debounce, create flow

{
  const timer = manualTimer();
  const created = task({ id: 't_new1', status: 'ready' });
  const moved = task({ id: 't_new1', status: 'todo' });
  const f = fake({
    [`POST ${BASE}/tasks?board=library`]: { task: created },
    [`PATCH ${BASE}/tasks/t_new1?board=library`]: { task: moved },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [] },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  const result = await api.createTask({
    title: '  夜の読み聞かせ会の準備  ', body: ' 本文 ', assignee: 'default', tenant: '図書館', priority: 2,
    stage: 'todo', idempotencyKey: 'key-123', skills: ['demo-notes'], goalMode: true, goalMaxTurns: 3,
    maxRuntimeSeconds: 900, modelOverride: 'Luna Plus', providerOverride: 'moon-demo', reasoningEffort: 'high',
    workspaceKind: 'scratch', parents: ['t_parent'],
  });
  assert.equal(result.created.status, 'ready');
  assert.equal(result.task.status, 'todo');
  assert.equal(result.error, undefined);
  assert.equal(result.pendingStatus, undefined);
  // POST body matches CreateTaskBody exactly; idempotency_key + all Advanced fields are present.
  assert.equal(f.calls[0]?.method, 'POST');
  assert.deepEqual(f.calls[0]?.body, {
    title: '夜の読み聞かせ会の準備', body: '本文', assignee: 'default', tenant: '図書館', priority: 2,
    parents: ['t_parent'], triage: false, goal_mode: true, workspace_kind: 'scratch',
    idempotency_key: 'key-123', max_runtime_seconds: 900, skills: ['demo-notes'], goal_max_turns: 3,
    model_override: 'Luna Plus', provider_override: 'moon-demo', reasoning_effort: 'high',
  });
  assert.equal(new Headers(f.calls[0]?.init?.headers).get('content-type'), 'application/json');
  // Follow-up PATCH because POST returned ready while 'todo' was chosen.
  assert.equal(f.calls[1]?.method, 'PATCH');
  assert.deepEqual(f.calls[1]?.body, { status: 'todo' });
  // Only the successful follow-up schedules the 400 ms nudge: one pending timer.
  assert.equal(timer.pending.size, 1);
  assert.equal([...timer.pending.values()][0]?.ms, 400);
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f.calls[2]?.method, 'POST');
  assert.equal(f.calls[2]?.path, `${BASE}/dispatch?board=library`);
  assert.deepEqual(f.calls[2]?.body, {});
  assert.equal(timer.pending.size, 0);
  api.dispose();
}

{
  // Chosen scheduled stage builds status + SCHEDULED_UNTIL reason in the follow-up PATCH.
  const timer = manualTimer();
  const when = new Date(2026, 9, 14, 9, 30, 0, 0);
  const created = task({ id: 't_sched', status: 'ready' });
  const scheduled = task({ id: 't_sched', status: 'scheduled' });
  const f = fake({
    [`POST ${BASE}/tasks?board=library`]: { task: created, warning: 'ディスパッチャが動いていません' },
    [`PATCH ${BASE}/tasks/t_sched?board=library`]: { task: scheduled },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [] },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  const result = await api.createTask({ title: '夜の点検', stage: 'scheduled', scheduledUntil: when });
  assert.equal(result.warning, 'ディスパッチャが動いていません');
  assert.equal(result.task.status, 'scheduled');
  assert.equal(result.error, undefined);
  assert.equal(f.calls[1]?.method, 'PATCH');
  assert.equal(f.calls[1]?.body?.status, 'scheduled');
  const reason = (f.calls[1]?.body as { block_reason: string }).block_reason;
  assert.equal(reason, buildScheduleBlockReason(when));
  assert.equal(parseScheduledMarker(reason).deadline, when.getTime());
  assert.equal(timer.pending.size, 1);
  api.dispose();
  await Bun.sleep(0);
  assert.equal(timer.pending.size, 0, 'dispose clears the pending timer');
  assert(!timer.run());
  assert.equal(f.calls.at(-1)?.method, 'POST');
  assert.equal(f.calls.at(-1)?.path, `${BASE}/dispatch?board=library`, 'dispose flushes the pending dispatch');
}

{
  // Chosen stage equals POST's status: no follow-up PATCH; triage sends triage: true.
  const timer = manualTimer();
  const created = task({ id: 't_triage', status: 'triage' });
  const f = fake({ [`POST ${BASE}/tasks?board=library`]: { task: created } });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  const result = await api.createTask({ title: 'アイデア', stage: 'triage' });
  assert.equal(result.task.status, 'triage');
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0]?.body, { title: 'アイデア', priority: 0, parents: [], triage: true, goal_mode: false });
  api.dispose();
}

{
  // POST succeeded, follow-up PATCH failed (409): keep the created task + error + pending stage;
  // no nudge on the failed follow-up; retry() pins the original board and nudges on success.
  const timer = manualTimer();
  const created = task({ id: 't_keep', status: 'todo' });
  const blockerDetail = "Cannot move to 'ready': blocked by parent(s) not done — '親タスク' (t_p1, status=todo)";
  let patchAttempts = 0;
  let selected = 'library';
  const f = fake({
    [`POST ${BASE}/tasks?board=library`]: () => { selected = 'other'; return { task: created }; },
    [`PATCH ${BASE}/tasks/t_keep?board=library`]: () => {
      patchAttempts++;
      if (patchAttempts === 1) throw httpError(409, blockerDetail);
      return { task: task({ id: 't_keep', status: 'ready' }) };
    },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [] },
  });
  const api = createKanbanApi(f.client, { board: () => selected, timer: timer.timer });
  const result = await api.createTask({ title: '子タスク', stage: 'ready', parents: ['t_p1'] });
  assert.equal(result.created.id, 't_keep');
  assert.equal(result.created.status, 'todo');
  assert.equal(result.task.id, 't_keep');
  assert.equal(result.task.status, 'todo');
  assert.equal(result.pendingStatus, 'ready');
  assert(result.error instanceof KanbanConflict, 'error is a typed conflict');
  assert.equal(result.error?.status, 409);
  assert.equal(result.error?.detail, blockerDetail);
  assert.deepEqual(result.error?.blockers, [{ title: '親タスク', id: 't_p1', status: 'todo' }]);
  assert.equal((result.error as KanbanConflict).conflict.reason, 'parents');
  assert.equal(timer.pending.size, 0, 'a failed follow-up does not nudge the dispatcher');
  assert(!timer.run());
  // Retrying only the follow-up PATCH succeeds without re-POSTing the card.
  assert(result.retry);
  const retried = await result.retry!();
  assert.equal(retried.status, 'ready');
  assert.equal(patchAttempts, 2);
  assert.equal(f.calls.filter((c) => c.method === 'PATCH').every((c) => c.path === `${BASE}/tasks/t_keep?board=library`), true,
    'follow-up PATCH and retry stay pinned to the board the create started on');
  assert.equal(f.calls.filter((c) => c.method === 'POST' && c.path.startsWith(`${BASE}/tasks`)).length, 1);
  assert.equal(timer.pending.size, 1, 'retry nudges after the PATCH succeeds');
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f.calls.at(-1)?.method, 'POST');
  assert.equal(f.calls.at(-1)?.path, `${BASE}/dispatch?board=library`);
  api.dispose();
}

{
  // POST failure rejects with a typed request error and schedules nothing.
  const timer = manualTimer();
  const f = fake({
    [`POST ${BASE}/tasks?board=library`]: () => { throw httpError(400, 'title is required'); },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  await assert.rejects(api.createTask({ title: 'x', stage: 'todo' }),
    (e: unknown) => e instanceof KanbanRequestError && e.status === 400 && e.detail === 'title is required');
  assert.equal(timer.pending.size, 0);
  await assert.rejects(api.createTask({ title: '   ' }), /title is required/);
  assert.equal(f.calls.length, 1, 'blank title never hits the server');
  // Invalid scheduled stage (no time) fails before POST too, so no orphan card is created.
  await assert.rejects(api.createTask({ title: 'x', stage: 'scheduled' }), /scheduled status requires/);
  assert.equal(f.calls.length, 1);
  api.dispose();
}

{
  // Debounced dispatch: rapid writes collapse to one nudge after 400 ms; failed writes schedule nothing.
  const timer = manualTimer();
  const t1 = task({ id: 't_a' });
  // Answer depends on the call count so we can see every sequential write succeed.
  let n = 0;
  const f2 = fake({
    [`PATCH ${BASE}/tasks/t_a?board=library`]: () => ({ task: n++ === 0 ? t1 : { ...t1, priority: 5 } }),
    [`DELETE ${BASE}/tasks/t_a?board=library`]: { deleted: true, task_id: 't_a' },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [] },
  });
  const api = createKanbanApi(f2.client, { board: 'library', timer: timer.timer });
  // Unassign, clear model, clear reasoning, `none` reasoning PATCH bodies.
  await api.patchTask('t_a', { assignee: null });
  assert.deepEqual(f2.calls[0]?.body, { assignee: '' });
  assert.equal(timer.pending.size, 1);
  await api.patchTask('t_a', { clearModelOverride: true });
  assert.deepEqual(f2.calls[1]?.body, { clear_model_override: true });
  assert.equal(timer.pending.size, 1, 'previous timer cleared');
  await api.patchTask('t_a', { clearReasoningEffort: true });
  assert.deepEqual(f2.calls[2]?.body, { clear_reasoning_effort: true });
  await api.patchTask('t_a', { reasoningEffort: 'none', priority: 5 });
  assert.deepEqual(f2.calls[3]?.body, { priority: 5, reasoning_effort: 'none' });
  assert.equal(timer.pending.size, 1);
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f2.calls.filter((c) => c.method === 'POST').length, 1);
  assert.equal(f2.calls.at(-1)?.path, `${BASE}/dispatch?board=library`);
  // A rejected write does not nudge; a 409 retains the typed conflict.
  const conflictDetail = "status transition to 'blocked' not valid from current state";
  const f3 = fake({
    [`PATCH ${BASE}/tasks/t_a?board=library`]: () => { throw httpError(409, conflictDetail); },
  });
  const api3 = createKanbanApi(f3.client, { board: 'library', timer: timer.timer });
  await assert.rejects(api3.patchTask('t_a', { status: 'blocked' }),
    (e: unknown) => e instanceof KanbanConflict && e.conflict.reason === 'transition'
      && e.conflict.target === 'blocked' && e.blockers.length === 0 && e.detail === conflictDetail);
  assert.equal(timer.pending.size, 0);
  assert(!timer.run());
  // Delete nudges once.
  const del = await api.deleteTask('t_a');
  assert.deepEqual(del, { deleted: true, task_id: 't_a' });
  assert.equal(f2.calls.at(-1)?.method, 'DELETE');
  assert.equal(f2.calls.at(-1)?.init?.body, undefined);
  assert.equal(timer.pending.size, 1);
  api.dispose(); api3.dispose();
}

{
  // Writes pin their board for the debounced dispatch: debounce is per board
  // slug, a switch within 400 ms still dispatches the written board, and
  // dispose flushes every pending nudge.
  const timer = manualTimer();
  const t1 = task({ id: 't_a' });
  let selected = 'library';
  const f = fake({
    [`PATCH ${BASE}/tasks/t_a?board=library`]: { task: t1 },
    [`PATCH ${BASE}/tasks/t_a?board=other`]: { task: t1 },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [] },
    [`POST ${BASE}/dispatch?board=other`]: { spawned: [] },
  });
  const api = createKanbanApi(f.client, { board: () => selected, timer: timer.timer });
  await api.patchTask('t_a', { priority: 1 });
  selected = 'other';
  await api.patchTask('t_a', { priority: 2 });
  assert.equal(timer.pending.size, 2, 'debounce is per board slug');
  selected = 'third';
  assert(timer.run(), 'library timer fires');
  await Bun.sleep(0);
  assert.equal(f.calls.filter((c) => c.method === 'POST').at(-1)?.path, `${BASE}/dispatch?board=library`);
  api.dispose();
  await Bun.sleep(0);
  assert.equal(timer.pending.size, 0, 'dispose flushes the remaining board timer');
  assert(!timer.run());
  assert.deepEqual(
    f.calls.filter((c) => c.method === 'POST').map((c) => c.path),
    [`${BASE}/dispatch?board=library`, `${BASE}/dispatch?board=other`],
  );
}

{
  // Explicit dispatch honours dry_run/max query parameters and surfaces errors.
  const f = fake({ [`POST ${BASE}/dispatch?dry_run=true&max=2&board=library`]: { spawned: [] } });
  const api = createKanbanApi(f.client, { board: 'library' });
  assert.deepEqual(await api.dispatch({ dryRun: true, max: 2 }), { spawned: [] });
  assert.deepEqual(f.calls[0]?.body, {});
  const down = createKanbanApi(fake({}).client, { board: 'library' });
  await assert.rejects(down.dispatch(), (e: unknown) => e instanceof KanbanRequestError && e.status === 404);
  api.dispose(); down.dispose();
}

{
  // GET /orchestration is read-only and has no board query when no board is selected; 404 stays a request error.
  const orchestration = {
    orchestrator_profile: '', default_assignee: '', auto_decompose: true, auto_promote_children: true,
    resolved_orchestrator_profile: 'default', resolved_default_assignee: 'default', active_profile: 'default',
  };
  const f = fake({ [`GET ${BASE}/orchestration`]: orchestration });
  const api = createKanbanApi(f.client);
  assert.deepEqual(await api.fetchOrchestration(), orchestration);
  assert.equal(f.calls[0]?.method, 'GET');
  assert.equal(f.calls[0]?.path, `${BASE}/orchestration`);
  const missing = createKanbanApi(fake({}).client, { board: 'library' });
  await assert.rejects(missing.fetchOrchestration(), (e: unknown) =>
    e instanceof KanbanRequestError && !(e instanceof KanbanUnsupported) && e.status === 404);
  api.dispose(); missing.dispose();
}

// ---------------------------------------------------------------- errors

{
  // GET /boards 404 = Kanban API unsupported; other 404s are ordinary request errors.
  const f = fake({});
  const api = createKanbanApi(f.client, { board: 'library' });
  await assert.rejects(api.fetchBoards(), (e: unknown) =>
    e instanceof KanbanUnsupported && e.kind === 'unsupported' && e.status === undefined
    && /対応していません/.test(e.message));
  await assert.rejects(api.fetchTask('missing'), (e: unknown) =>
    e instanceof KanbanRequestError && !(e instanceof KanbanUnsupported) && e.kind === 'request'
    && e.status === 404 && e.detail === 'Not Found');
  api.dispose();
}

{
  // No HTTP session / dev-attach -> unsupported before any request; Test authority required -> read-only.
  const dev = fake({}, { devAttach: true });
  const api = createKanbanApi(dev.client, { board: 'library' });
  for (const run of [() => api.fetchBoards(), () => api.fetchBoard(), () => api.fetchTask('x'), () => api.patchTask('x', { priority: 1 })]) {
    await assert.rejects(run(), (e: unknown) => e instanceof KanbanUnsupported && e.kind === 'unsupported' && /この接続では/.test(e.message));
  }
  assert.deepEqual(dev.calls, [], 'dev-attach never sends a request');
  api.dispose();

  const noHttp = fake({}, { noHttp: true });
  await assert.rejects(createKanbanApi(noHttp.client).fetchBoard(), (e: unknown) =>
    e instanceof KanbanUnsupported && /この接続では/.test(e.message));

  const guarded = fake({
    [`PATCH ${BASE}/tasks/t_a?board=library`]: () => { throw Error('Test authority required'); },
  });
  const guardApi = createKanbanApi(guarded.client, { board: 'library' });
  await assert.rejects(guardApi.patchTask('t_a', { priority: 1 }), (e: unknown) =>
    e instanceof KanbanReadOnly && e.kind === 'read-only' && /テストモード/.test(e.message)
    && e.detail === 'Test authority required');
  guardApi.dispose();
}

{
  // 401 / 403 -> auth error with status + detail kept.
  const auth = fake({
    [`GET ${BASE}/board?board=library`]: () => { throw httpError(401, 'Session expired'); },
    [`GET ${BASE}/workflow?board=library`]: () => { throw httpError(403); },
    [`GET ${BASE}/board?board=other`]: () => { throw httpError(500, 'boom'); },
  });
  const api = createKanbanApi(auth.client, { board: 'library' });
  await assert.rejects(api.fetchBoard(), (e: unknown) =>
    e instanceof KanbanAuthError && e.kind === 'auth' && e.status === 401 && e.detail === 'Session expired' && e.message === 'Session expired');
  await assert.rejects(api.fetchWorkflow(), (e: unknown) =>
    e instanceof KanbanAuthError && e.status === 403 && /認証が必要/.test(e.message));
  const other = createKanbanApi(auth.client, { board: 'other' });
  await assert.rejects(other.fetchBoard(), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 500 && e.detail === 'boom' && e.message === 'boom');
  api.dispose(); other.dispose();
}

{
  // Transport failures stay request errors (no status); toKanbanError is idempotent.
  const f = fake({
    [`GET ${BASE}/board?board=library`]: () => { throw new TypeError('Network request failed'); },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  await assert.rejects(api.fetchBoard(), (e: unknown) =>
    e instanceof KanbanRequestError && e.kind === 'request' && e.status === undefined && /Network request failed/.test(e.message));
  const existing = new KanbanConflict('x');
  assert.equal(toKanbanError(existing), existing);
  api.dispose();
}

{
  // 409 blocker details from the real Hermes message shapes.
  const detail = "cannot move t_c1 to 'done': unsatisfied parent dependencies: t_p1 (ready); complete the parents first (done or archived)";
  const f = fake({
    [`PATCH ${BASE}/tasks/t_c1?board=library`]: () => { throw httpError(409, detail); },
    [`PATCH ${BASE}/tasks/t_r1?board=library`]: () => { throw httpError(409, 'cannot reassign t_r1: currently running (claimed). Wait for completion or reclaim the stale lock first.'); },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  await assert.rejects(api.patchTask('t_c1', { status: 'done', summary: 's' }), (e: unknown) => {
    assert(e instanceof KanbanConflict);
    assert.equal(e.conflict.reason, 'unsatisfied-parents');
    assert.equal(e.conflict.target, 'done');
    assert.deepEqual(e.blockers, [{ id: 't_p1', status: 'ready' }]);
    return true;
  });
  await assert.rejects(api.patchTask('t_r1', { assignee: 'default' }), (e: unknown) => {
    assert(e instanceof KanbanConflict);
    assert.equal(e.conflict.reason, 'reassign-running');
    assert.deepEqual(e.blockers, []);
    return true;
  });
  api.dispose();
}

{
  // New Task destination done: completionNote is sent as `result` on the follow-up PATCH.
  const timer = manualTimer();
  const created = task({ id: 't_done', status: 'ready' });
  const f = fake({
    [`POST ${BASE}/tasks?board=library`]: { task: created },
    [`PATCH ${BASE}/tasks/t_done?board=library`]: { task: task({ id: 't_done', status: 'done' }) },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  const result = await api.createTask({ title: '完了済み', stage: 'done', completionNote: ' 配信しました ' });
  assert.equal(result.task.status, 'done');
  assert.deepEqual(f.calls[1]?.body, { status: 'done', result: '配信しました' });
  api.dispose();
}

// Standalone parser sanity (also exercised in test-kanban-logic).
assert.equal(parseConflictDetail('x').reason, 'unknown');

console.log('kanban api: paths/queries, bodies, create recovery, debounce dispatch and error kinds OK');
