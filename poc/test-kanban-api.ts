// bun poc/test-kanban-api.ts — Kanban REST client over a fake HermesClient: paths/queries,
// bodies, error kinds, 409 blocker parsing, debounced dispatch and create + follow-up recovery.
import assert from 'node:assert/strict';
import {
  buildAttachmentMultipart, buildCommentBody, buildLinkBody, createKanbanApi, fetchKanbanAttachment,
  KANBAN_ATTACHMENT_MAX_BYTES, kanbanEventsUrl, kanbanTicketProtocols, KanbanAuthError, KanbanConflict,
  KanbanLinkError, KanbanReadOnly, KanbanRequestError, KanbanUnsupported, mintKanbanPluginTicket,
  parseConflictDetail, parseLinkErrorDetail, toKanbanError, type KanbanClient, type KanbanTimer,
} from '../src/hermes/kanban/kanban-api';
import { canCommentAndRequeue } from '../src/hermes/kanban/workflow';
import { buildScheduleBlockReason, parseScheduledMarker } from '../src/hermes/kanban/schedule';
import type { KanbanTask } from '../src/hermes/kanban/types';

const httpError = (status: number, detail?: string, message = `Gateway HTTP ${status}`) =>
  Object.assign(Error(message), detail !== undefined ? { status, detail } : { status });

type Call = { method: string; path: string; body: unknown; init?: RequestInit };
type Answer = unknown | ((path: string, init?: RequestInit) => unknown);

function fake(
  answers: Record<string, Answer> = {},
  opts: {
    devAttach?: boolean; noHttp?: boolean; demo?: boolean;
    requestHttp?: (path: string, init?: RequestInit) => Response | Promise<Response>;
  } = {},
) {
  const calls: Call[] = [];
  const httpCalls: { path: string; init?: RequestInit }[] = [];
  const client = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach, demo: !!opts.demo, writable: true }),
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
    requestHttp: async (path: string, init?: RequestInit) => {
      httpCalls.push({ path, init });
      if (opts.noHttp) throw Error('No HTTP session');
      if (!opts.requestHttp) throw httpError(404, 'Not Found');
      return opts.requestHttp(path, init);
    },
  } as unknown as KanbanClient;
  return { client, calls, httpCalls };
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


// ---------------------------------------------------------------- comments

{
  const f = fake({
    [`POST ${BASE}/tasks/t%2F1%20a/comments?board=library`]: { ok: true },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  assert.deepEqual(await api.addComment('t/1 a', '  確認お願いします\n2行目  '), { ok: true });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]?.method, 'POST');
  assert.equal(f.calls[0]?.path, `${BASE}/tasks/t%2F1%20a/comments?board=library`);
  assert.deepEqual(f.calls[0]?.body, { body: '確認お願いします\n2行目' });
  assert.equal(new Headers(f.calls[0]?.init?.headers).get('content-type'), 'application/json');
  // Optional author is sent only when provided.
  await api.addComment('t/1 a', 'メモ', { author: ' ルナ ' });
  assert.deepEqual(f.calls[1]?.body, { body: 'メモ', author: 'ルナ' });
  assert.deepEqual(buildCommentBody('  x  '), { body: 'x' });
  // Blank comment never hits the server.
  await assert.rejects(api.addComment('t/1 a', '   '), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /コメントを入力してください/.test(e.message));
  assert.equal(f.calls.length, 2);
  api.dispose();
}

// ---------------------------------------------------------------- links

{
  const timer = manualTimer();
  const f = fake({
    [`POST ${BASE}/links?board=library`]: { ok: true, gated: true },
    [`DELETE ${BASE}/links?parent_id=p+1&child_id=c+2&board=library`]: { ok: true },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [] },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  const added = await api.addLink(' p 1 ', ' c 2 ');
  assert.deepEqual(added, { ok: true, gated: true });
  assert.equal(f.calls[0]?.method, 'POST');
  assert.equal(f.calls[0]?.path, `${BASE}/links?board=library`);
  assert.deepEqual(f.calls[0]?.body, { parent_id: 'p 1', child_id: 'c 2' });
  assert.equal(timer.pending.size, 1);
  assert.equal([...timer.pending.values()][0]?.ms, 400);
  const removed = await api.removeLink('p 1', 'c 2');
  assert.deepEqual(removed, { ok: true });
  assert.equal(f.calls[1]?.method, 'DELETE');
  assert.equal(f.calls[1]?.path, `${BASE}/links?parent_id=p+1&child_id=c+2&board=library`);
  assert.equal(f.calls[1]?.init?.body, undefined);
  assert.equal(timer.pending.size, 1, 'remove coalesces into the same 400ms nudge');
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f.calls.at(-1)?.method, 'POST');
  assert.equal(f.calls.at(-1)?.path, `${BASE}/dispatch?board=library`);
  assert(timer.run() === false);
  api.dispose();

  // gated false and removed false pass through.
  const f2 = fake({
    [`POST ${BASE}/links?board=library`]: { ok: true, gated: false },
    [`DELETE ${BASE}/links?parent_id=p&child_id=c&board=library`]: { ok: false },
  });
  const api2 = createKanbanApi(f2.client, { board: 'library', timer: timer.timer });
  assert.deepEqual(await api2.addLink('p', 'c'), { ok: true, gated: false });
  assert.deepEqual(await api2.removeLink('p', 'c'), { ok: false });
  assert.equal(timer.pending.size, 1);
  api2.dispose();
}

{
  // Server link validation 400s map to KanbanLinkError with JA copy and parsed kind.
  const cases: [number, string, string][] = [
    [400, 'a task cannot depend on itself', 'self'],
    [400, 'linking p -> c would create a cycle', 'cycle'],
    [400, 'unknown task(s): t_x, t_y', 'missing-task'],
    [400, 'cannot link p -> c: child is already running', 'child-running'],
    [400, 'already linked', 'duplicate'],
    [409, 'linking p -> c would create a cycle', 'cycle'],
  ];
  for (const [status, detail, reason] of cases) {
    const f = fake({ [`POST ${BASE}/links?board=library`]: () => { throw httpError(status, detail); } });
    const api = createKanbanApi(f.client, { board: 'library', timer: manualTimer().timer });
    await assert.rejects(api.addLink('p', 'c'), (e: unknown) => {
      assert(e instanceof KanbanLinkError, `${detail}: ${String(e)}`);
      assert.equal(e.reason, reason);
      assert.equal(e.status, status);
      assert.equal(e.detail, detail);
      assert.match(e.message, /[\u3040-\u30ff]/);
      return true;
    });
    api.dispose();
  }
  // Unknown 400 stays a normal request error with server words; 409 non-link detail stays a conflict.
  const f = fake({
    [`POST ${BASE}/links?board=library`]: () => { throw httpError(400, 'board is locked'); },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: manualTimer().timer });
  await assert.rejects(api.addLink('p', 'c'), (e: unknown) =>
    e instanceof KanbanRequestError && !(e instanceof KanbanLinkError) && e.status === 400 && e.detail === 'board is locked');
  api.dispose();
  assert.equal(parseLinkErrorDetail('a task cannot depend on itself')?.reason, 'self');
  assert.equal(parseLinkErrorDetail('nothing to see'), null);
  assert.throws(() => buildLinkBody(' ', 'c'), /親タスクと子タスク/);
  // Empty ids never hit the server.
  const noCalls = fake({});
  const emptyApi = createKanbanApi(noCalls.client, { board: 'library' });
  await assert.rejects(emptyApi.addLink('', 'c'), /親タスクと子タスク/);
  assert.equal(noCalls.calls.length, 0);
  emptyApi.dispose();
}

// ---------------------------------------------------------------- attachments

{
  // Raw multipart serialization keeps the UTF-8 filename intact (Expo's FormData
  // percent-encoded it and the server did not decode it) and escapes delimiters.
  const serialized = buildAttachmentMultipart(
    'メモ a.txt', 'text/plain', new TextEncoder().encode('こんにちは'), ' ルナ ', 'BOUNDARY123',
  );
  assert.equal(serialized.contentType, 'multipart/form-data; boundary=BOUNDARY123');
  assert.equal(new TextDecoder().decode(serialized.body),
    '--BOUNDARY123\r\n'
    + 'Content-Disposition: form-data; name="file"; filename="メモ a.txt"\r\n'
    + 'Content-Type: text/plain\r\n\r\n'
    + 'こんにちは\r\n'
    + '--BOUNDARY123\r\n'
    + 'Content-Disposition: form-data; name="uploaded_by"\r\n\r\n'
    + ' ルナ \r\n'
    + '--BOUNDARY123--\r\n');
  const escaped = buildAttachmentMultipart(
    'a"b\r\nc.txt', 'text/plain\r\nX-Inject: 1', new Uint8Array([1]), undefined, 'B',
  );
  const escapedText = new TextDecoder().decode(escaped.body);
  assert.match(escapedText, /filename="a%22b%0D%0Ac\.txt"/);
  assert.match(escapedText, /Content-Type: text\/plainX-Inject: 1\r\n/);
  assert(!escapedText.includes('uploaded_by'));
  // A browser-like multipart parser reads the raw UTF-8 filename back unchanged.
  const parsed = await new Request('https://example.invalid/upload', {
    method: 'POST', headers: { 'Content-Type': serialized.contentType }, body: serialized.body,
  }).formData();
  const parsedFile = parsed.get('file') as File;
  assert.equal(parsedFile.name, 'メモ a.txt');
  assert.equal(await parsedFile.text(), 'こんにちは');
  assert.equal(parsed.get('uploaded_by'), ' ルナ ');
}

{
  const att = {
    id: 7, task_id: 't1', filename: 'メモ.txt', content_type: 'text/plain', size: 6,
    uploaded_by: 'demo', stored_path: '/srv/attachments/t1/メモ.txt', created_at: 1,
  };
  let uploadedBody: Uint8Array | null = null;
  let uploadedHeaders: HeadersInit | undefined;
  const f = fake({
    [`GET ${BASE}/tasks/t1/attachments?board=library`]: { attachments: [att] },
    [`POST ${BASE}/tasks/t1/attachments?board=library`]: (_path: string, init?: RequestInit) => {
      uploadedBody = init?.body as Uint8Array;
      uploadedHeaders = init?.headers;
      return { attachment: att };
    },
    [`DELETE ${BASE}/attachments/7?board=library`]: { ok: true, id: 7 },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  assert.deepEqual(await api.fetchAttachments('t1'), [att]);
  assert.equal(f.calls[0]?.method, 'GET');
  assert.equal(f.calls[0]?.path, `${BASE}/tasks/t1/attachments?board=library`);

  const uploaded = await api.uploadAttachment('t1', {
    filename: 'メモ.txt', contentType: 'text/plain',
    bytes: async () => new TextEncoder().encode('こんにちは'),
    uploadedBy: ' ルナ ',
  });
  assert.deepEqual(uploaded, att);
  assert.equal(f.calls[1]?.method, 'POST');
  assert.equal(f.calls[1]?.path, `${BASE}/tasks/t1/attachments?board=library`);
  const uploadType = new Headers(uploadedHeaders).get('content-type') ?? '';
  assert.match(uploadType, /^multipart\/form-data; boundary=----HermateKanban/);
  assert(uploadedBody instanceof Uint8Array, 'raw multipart bytes body');
  const uploadText = new TextDecoder().decode(uploadedBody!);
  assert(uploadText.includes('Content-Disposition: form-data; name="file"; filename="メモ.txt"\r\n'));
  assert(uploadText.includes('Content-Type: text/plain\r\n\r\nこんにちは\r\n'));
  assert(uploadText.includes('Content-Disposition: form-data; name="uploaded_by"\r\n\r\nルナ\r\n'));

  // Plain Uint8Array + default content type, no uploaded_by field.
  uploadedBody = null;
  uploadedHeaders = undefined;
  await api.uploadAttachment('t1', { filename: 'raw.bin', bytes: new Uint8Array([1, 2, 3]) });
  const rawType = new Headers(uploadedHeaders).get('content-type') ?? '';
  assert.match(rawType, /^multipart\/form-data; boundary=----HermateKanban/);
  const rawText = new TextDecoder().decode(uploadedBody!);
  assert(rawText.includes('filename="raw.bin"\r\nContent-Type: application/octet-stream\r\n\r\n'));
  assert(!rawText.includes('uploaded_by'));

  assert.deepEqual(await api.deleteAttachment(7), { ok: true, id: 7 });
  const del = f.calls.at(-1)!;
  assert.equal(del.method, 'DELETE');
  assert.equal(del.path, `${BASE}/attachments/7?board=library`);
  assert.equal(del.init?.body, undefined);

  // Empty filename refuses before network.
  await assert.rejects(api.uploadAttachment('t1', { filename: '   ', bytes: new Uint8Array() }), /添付ファイル名/);
  api.dispose();
}

{
  // Over-limit bytes are rejected in the API layer before building/sending the request.
  const f = fake({
    [`POST ${BASE}/tasks/t1/attachments?board=library`]: () => { throw Error('must not send'); },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  await assert.rejects(
    api.uploadAttachment('t1', { filename: 'big.bin', bytes: new Uint8Array(KANBAN_ATTACHMENT_MAX_BYTES + 1) }),
    (e: unknown) => e instanceof KanbanRequestError && e.status === 413 && /大きすぎます/.test(e.message),
  );
  assert.equal(f.calls.length, 0, 'oversize upload is rejected before the request');
  api.dispose();
}

{
  // Upload 413 / invalid filename map to JA messages; missing task keeps 404 details.
  const f = fake({
    [`POST ${BASE}/tasks/t1/attachments?board=library`]: () => { throw httpError(413, 'attachment exceeds 25 MB limit'); },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  await assert.rejects(api.uploadAttachment('t1', { filename: 'big.bin', bytes: new Uint8Array(4) }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 413 && /大きすぎます/.test(e.message));
  api.dispose();

  const bad = fake({
    [`POST ${BASE}/tasks/t1/attachments?board=library`]: () => { throw httpError(400, 'invalid attachment filename'); },
  });
  const badApi = createKanbanApi(bad.client, { board: 'library' });
  await assert.rejects(badApi.uploadAttachment('t1', { filename: '...', bytes: new Uint8Array() }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /添付ファイル名が不正/.test(e.message));
  badApi.dispose();

  const missing = fake({
    [`GET ${BASE}/tasks/missing/attachments?board=library`]: () => { throw httpError(404, 'task missing not found'); },
  });
  const missingApi = createKanbanApi(missing.client, { board: 'library' });
  await assert.rejects(missingApi.fetchAttachments('missing'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && e.detail === 'task missing not found');
  missingApi.dispose();
}

{
  // Download returns the artifacts Download shape via authenticated requestHttp; 404/oversize map cleanly.
  const bytes = new TextEncoder().encode('# メモ\n本文');
  let seen: { path: string; init?: RequestInit } | null = null;
  const f = fake({}, {
    requestHttp: async (path, init) => {
      seen = { path, init };
      return new Response(bytes, { status: 200, headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
    },
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  const data = await api.downloadAttachment({ id: 12, filename: '../メモ.md', content_type: null });
  assert.equal(seen!.path, `${BASE}/attachments/12?board=library`);
  assert.equal(seen!.init?.method, undefined);
  assert.equal(data.name, 'メモ.md');
  assert.equal(data.mime, 'text/markdown');
  assert.equal(data.size, bytes.byteLength);
  assert.deepEqual(data.bytes, bytes);
  assert.equal(data.saveOnly, false);
  assert.equal(f.calls.length, 0, 'download never goes through requestJson');
  api.dispose();

  const signal = new AbortController().signal;
  let downloadInit: RequestInit | undefined;
  const f2 = fake({}, {
    requestHttp: async (path, init) => {
      downloadInit = init;
      return new Response('abc', { headers: { 'Content-Type': 'application/vnd.android.package-archive' } });
    },
  });
  const fallback = await fetchKanbanAttachment(f2.client, 'library', { id: 3, filename: 'app.apk' }, { signal });
  assert.equal(downloadInit?.signal, signal);
  assert.equal(fallback.saveOnly, true);

  const missing = fake({}, {
    requestHttp: async () => { throw httpError(404, 'attachment not found'); },
  });
  await assert.rejects(fetchKanbanAttachment(missing.client, 'library', { id: 9, filename: 'x.txt' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /添付ファイルが見つかりません/.test(e.message));

  const huge = fake({}, {
    requestHttp: async () => new Response('x', { headers: { 'Content-Length': String(25 * 1024 * 1024 + 1) } }),
  });
  await assert.rejects(fetchKanbanAttachment(huge.client, 'library', { id: 9, filename: 'x.bin' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 413 && /大きすぎます/.test(e.message));

  const dev = fake({}, { devAttach: true });
  await assert.rejects(fetchKanbanAttachment(dev.client, 'library', { id: 1, filename: 'x' }), (e: unknown) =>
    e instanceof KanbanUnsupported && /ファイルを取得できません/.test(e.message));
  assert.equal(dev.httpCalls.length, 0);
}

// ---------------------------------------------------------------- comment & requeue

{
  const timer = manualTimer();
  const taskReady = task({ id: 't_req', status: 'ready' });
  const f = fake({
    [`POST ${BASE}/tasks/t_req/comments?board=library`]: { ok: true },
    [`PATCH ${BASE}/tasks/t_req?board=library`]: { task: taskReady },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [] },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  const result = await api.commentAndRequeue('t_req', ' もう一度お願いします ', { status: 'blocked' });
  assert.equal(result.commentPosted, true);
  assert.equal(result.task?.status, 'ready');
  assert.equal(result.error, undefined);
  assert.equal(result.retry, undefined);
  assert.deepEqual(f.calls[0]?.body, { body: 'もう一度お願いします' });
  assert.deepEqual(f.calls[1]?.body, { status: 'ready' });
  assert.equal(timer.pending.size, 1, 'successful move nudges the dispatcher');
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(f.calls.at(-1)?.path, `${BASE}/dispatch?board=library`);
  api.dispose();

  // running / ready / unknown states are refused before any request.
  const noCalls = fake({});
  const guardApi = createKanbanApi(noCalls.client, { board: 'library', timer: timer.timer });
  for (const status of ['running', 'ready', 'nope']) {
    await assert.rejects(guardApi.commentAndRequeue('t_req', 'x', { status }), (e: unknown) =>
      e instanceof KanbanRequestError && e.status === 400 && /開始待ちに戻せません/.test(e.message));
  }
  assert.equal(noCalls.calls.length, 0);
  assert.equal(canCommentAndRequeue('running'), false);
  assert.equal(canCommentAndRequeue('blocked'), true);
  assert.equal(canCommentAndRequeue('review'), true);
  guardApi.dispose();
}

{
  // PATCH conflict leaves the comment posted; retry re-reads the status, only PATCHes and nudges on success.
  const timer = manualTimer();
  let attempts = 0;
  let serverStatus = 'review';
  const f = fake({
    [`POST ${BASE}/tasks/t_req/comments?board=library`]: { ok: true },
    [`GET ${BASE}/tasks/t_req?board=library`]: () => ({ task: task({ id: 't_req', status: serverStatus }) }),
    [`PATCH ${BASE}/tasks/t_req?board=library`]: () => {
      attempts++;
      if (attempts === 1) throw httpError(409, "Cannot move to 'ready': blocked by parent(s) not done — '親' (t_p1, status=todo)");
      return { task: task({ id: 't_req', status: 'ready' }) };
    },
    [`POST ${BASE}/dispatch?board=library`]: { spawned: [] },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  const result = await api.commentAndRequeue('t_req', '再実行メモ', { status: 'review' });
  assert.equal(result.commentPosted, true);
  assert.equal(result.task, undefined);
  assert(result.error instanceof KanbanConflict);
  assert.deepEqual((result.error as KanbanConflict).blockers, [{ title: '親', id: 't_p1', status: 'todo' }]);
  assert.equal(timer.pending.size, 0, 'failed move does not nudge');
  assert(result.retry);
  const moved = await result.retry!();
  assert.equal(moved.status, 'ready');
  assert.equal(attempts, 2);
  assert.equal(f.calls.filter((c) => c.method === 'POST' && c.path.includes('/comments')).length, 1);
  assert.equal(timer.pending.size, 1);

  // A worker claimed the task since the failed move: retry refuses instead of PATCHing over the run.
  serverStatus = 'running';
  await assert.rejects(result.retry!(), (e: unknown) => e instanceof KanbanRequestError && e.status === 409);
  assert.equal(attempts, 2, 'no PATCH over a running task');
  api.dispose();

  // Comment failure rejects and never PATCHes.
  const commentFail = fake({
    [`POST ${BASE}/tasks/t_req/comments?board=library`]: () => { throw httpError(400, 'body is required'); },
  });
  const failApi = createKanbanApi(commentFail.client, { board: 'library', timer: timer.timer });
  await assert.rejects(failApi.commentAndRequeue('t_req', 'x', { status: 'blocked' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400);
  assert.equal(commentFail.calls.filter((c) => c.method === 'PATCH').length, 0);
  failApi.dispose();
}

// ---------------------------------------------------------------- plugin socket ticket / URL helpers

{
  assert.equal(kanbanEventsUrl('https://gw.example', 'library', 42),
    'wss://gw.example/api/plugins/kanban/events?board=library&since=42');
  assert.equal(kanbanEventsUrl('http://127.0.0.1:9000/', 'default', 0),
    'ws://127.0.0.1:9000/api/plugins/kanban/events?board=default&since=0');
  assert.equal(kanbanEventsUrl('wss://gw.example/base', '', undefined),
    'wss://gw.example/base/api/plugins/kanban/events');
  assert.equal(kanbanEventsUrl('https://gw.example', 'library', null),
    'wss://gw.example/api/plugins/kanban/events?board=library');
  assert.equal(kanbanEventsUrl('https://gw.example', '', -5),
    'wss://gw.example/api/plugins/kanban/events?since=0');
  assert.deepEqual(kanbanTicketProtocols('tok-1'), ['hermes-plugin-v1', 'hermes-plugin-ticket.tok-1']);
  assert.throws(() => kanbanTicketProtocols(' '), /ticket is required/);
}

{
  let calls = 0;
  const f = fake({}, {
    requestHttp: async (path, init) => {
      calls++;
      assert.equal(path, '/api/webapp/socket-ticket?socket=plugin&plugin=kanban');
      assert.equal((init?.method ?? '').toUpperCase(), 'POST');
      return Response.json({ ticket: 'tok-9', plugin: 'kanban', ttl_seconds: 30 });
    },
  });
  assert.equal(await mintKanbanPluginTicket(f.client), 'tok-9');
  assert.equal(calls, 1);
  assert.equal(f.calls.length, 0, 'ticket mint uses requestHttp, not requestJson');

  // Demo / dev-attach never call the server.
  const demo = fake({}, { demo: true });
  assert.equal(await mintKanbanPluginTicket(demo.client), null);
  assert.equal(demo.httpCalls.length, 0);
  const dev = fake({}, { devAttach: true });
  assert.equal(await mintKanbanPluginTicket(dev.client), null);
  assert.equal(dev.httpCalls.length, 0);

  // Ticket-unsupported answers (400/401/403/404/405 + guard refusal) => null (polling fallback).
  for (const err of [
    httpError(400, 'Invalid plugin id'), httpError(401), httpError(403), httpError(404), httpError(405),
    Error('Test authority required'), Error('No HTTP session'), Error('デモモードでは利用できません'),
  ]) {
    const fallback = fake({}, { requestHttp: async () => { throw err; } });
    assert.equal(await mintKanbanPluginTicket(fallback.client), null, String(err));
  }
  // Network / 500 errors propagate as typed request errors (controller retries/backoffs).
  const down = fake({}, { requestHttp: async () => { throw Error('Network request failed'); } });
  await assert.rejects(mintKanbanPluginTicket(down.client), (e: unknown) => e instanceof KanbanRequestError);
  const boom = fake({}, { requestHttp: async () => { throw httpError(500, 'boom'); } });
  await assert.rejects(mintKanbanPluginTicket(boom.client), (e: unknown) => e instanceof KanbanRequestError && e.status === 500);
  // Invalid / missing / wrong-plugin payloads => null.
  for (const payload of [{}, { ticket: '' }, { ticket: 'x', plugin: 'other' }]) {
    const weird = fake({}, { requestHttp: async () => Response.json(payload) });
    assert.equal(await mintKanbanPluginTicket(weird.client), null, JSON.stringify(payload));
  }
  const badJson = fake({}, { requestHttp: async () => new Response('not json') });
  assert.equal(await mintKanbanPluginTicket(badJson.client), null);
}

// Standalone parser sanity (also exercised in test-kanban-logic).
assert.equal(parseConflictDetail('x').reason, 'unknown');

console.log('kanban api: paths/queries, bodies, create recovery, debounce dispatch and error kinds OK');
