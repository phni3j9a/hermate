// bun poc/test-kanban-phase4-api.ts — Phase 4 Kanban API layer over a fake
// HermesClient: board CRUD bodies/queries, bulk per-id results + dispatch nudge,
// config/home-channels/home-subscribe/stats, orchestration + profile description
// (describe-auto deadline), profile-guard interplay, read-only/dev-attach and
// Japanese error mapping.
import assert from 'node:assert/strict';
import {
  buildBulkTaskBody, buildCreateBoardBody, buildOrchestrationBody, buildUpdateBoardBody,
  createKanbanApi, kanbanBulkTimeoutMs, KANBAN_AUX_TIMEOUT_GRACE_MS, KANBAN_BULK_BASE_TIMEOUT_MS,
  KANBAN_BULK_MAX_TIMEOUT_MS, KANBAN_BULK_PER_ID_TIMEOUT_MS, KANBAN_DESCRIBE_AUTO_TIMEOUT_MS,
  KANBAN_DISPATCH_DELAY_MS, KANBAN_DISPATCH_NUDGED_ENDPOINTS,
  KanbanAuthError, KanbanConflict, KanbanReadOnly, KanbanRequestError, KanbanUnsupported,
  toKanbanError, type KanbanClient, type KanbanTimer,
} from '../src/hermes/kanban/kanban-api';
import { unsafeProfileAlias } from '../src/hermes/transport/profile-guard';
import type {
  KanbanBoardCreateResult, KanbanBoardDeleteResult, KanbanBoardMeta, KanbanBoardStats,
  KanbanBoardsResponse, KanbanBulkResult, KanbanConfig, KanbanHomeChannel,
  KanbanHomeSubscribeResult, KanbanOrchestration, KanbanProfileDescribeResult,
  KanbanProfileDescriptionResult,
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

const boardMeta = (over: Partial<KanbanBoardMeta> = {}): KanbanBoardMeta => ({
  slug: 'library', name: '月面図書館', description: '蔵書点検', icon: '📚', color: '#fbbf24',
  default_workdir: null, project_id: null, project_profile: null, created_at: 1700000000,
  archived: false, db_path: 'demo/kanban/boards/library/kanban.db',
  default_workspace_kind: 'scratch', project_name: null, project_owner_missing: false, ...over,
});

const assertGuardClean = (calls: Call[]) => {
  for (const call of calls) {
    assert.equal(unsafeProfileAlias(call.path, call.init), null, `profile guard sees ${call.method} ${call.path}`);
  }
};

// ---------------------------------------------------------------- exported constants

assert.equal(KANBAN_AUX_TIMEOUT_GRACE_MS, 15_000);
// Server `profile_describer.describe_profile` default timeout is 60 s.
assert.equal(KANBAN_DESCRIBE_AUTO_TIMEOUT_MS, 75_000);
assert.equal(KANBAN_DISPATCH_DELAY_MS, 400);
assert.ok(KANBAN_DISPATCH_NUDGED_ENDPOINTS.includes('POST /tasks/bulk'));
assert.ok(KANBAN_DISPATCH_NUDGED_ENDPOINTS.includes('POST /tasks/{id}/reclaim'));
assert.equal(KANBAN_BULK_BASE_TIMEOUT_MS, 10_000);
assert.equal(KANBAN_BULK_PER_ID_TIMEOUT_MS, 6_000);
assert.equal(KANBAN_BULK_MAX_TIMEOUT_MS, 120_000);
assert.equal(kanbanBulkTimeoutMs(0), 10_000);
assert.equal(kanbanBulkTimeoutMs(1), 16_000);
assert.equal(kanbanBulkTimeoutMs(5), 40_000);
assert.equal(kanbanBulkTimeoutMs(18), 118_000);
assert.equal(kanbanBulkTimeoutMs(19), 120_000, 'caps at the max deadline');
assert.equal(kanbanBulkTimeoutMs(1000), 120_000);
assert.equal(kanbanBulkTimeoutMs(-5), 10_000);
assert.equal(kanbanBulkTimeoutMs(Number.NaN), 10_000);

// ---------------------------------------------------------------- board builders / validation

{
  assert.deepEqual(buildCreateBoardBody({
    slug: '  Moon-Lab ', name: ' 月面ラボ ', description: ' 実験 ', icon: '🧪', color: ' #22c55e ',
    defaultWorkdir: ' /demo/lab ', projectId: 'demo-observatory', projectProfile: ' research-bot ',
  }), {
    slug: 'moon-lab', name: '月面ラボ', description: '実験', icon: '🧪', color: '#22c55e',
    default_workdir: '/demo/lab', project_id: 'demo-observatory', project_profile: 'research-bot',
  });
  // Empty optional fields are omitted; project_profile only travels with project_id.
  assert.deepEqual(buildCreateBoardBody({
    slug: 'plain', name: '   ', description: '', icon: '', color: '', defaultWorkdir: '  ',
    projectProfile: 'research-bot',
  }), { slug: 'plain' });
  assert.throws(() => buildCreateBoardBody({ slug: '' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /ボードの slug/.test(e.message));
  assert.throws(() => buildCreateBoardBody({ slug: 'bad slug' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && e.detail?.startsWith('invalid board slug'));
  assert.throws(() => buildCreateBoardBody({ slug: 'ok', defaultWorkdir: 'relative/path' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /絶対パス/.test(e.message));

  assert.deepEqual(buildUpdateBoardBody({
    name: '  新しい名前 ', description: ' 説明 ', icon: ' 🔭 ', color: ' #fff ',
    defaultWorkdir: ' /demo/new ', projectId: ' demo-library ', projectProfile: ' default ',
  }), {
    name: '新しい名前', description: '説明', icon: '🔭', color: '#fff',
    default_workdir: '/demo/new', project_id: 'demo-library', project_profile: 'default',
  });
  // Empty / null clears; omitted leaves unchanged.
  assert.deepEqual(buildUpdateBoardBody({
    name: '', description: '', icon: '', color: '', defaultWorkdir: null, projectId: null, projectProfile: 'x',
  }), { name: '', description: '', icon: '', color: '', default_workdir: '', project_id: '' });
  assert.deepEqual(buildUpdateBoardBody({ defaultWorkdir: '  ' }), { default_workdir: '' });
  assert.throws(() => buildUpdateBoardBody({ defaultWorkdir: 'relative' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /絶対パス/.test(e.message));
}

// ---------------------------------------------------------------- boards CRUD over fake

{
  const created: KanbanBoardCreateResult = {
    board: boardMeta({ slug: 'moon-lab', name: '月面ラボ', project_id: 'demo-observatory',
      project_profile: 'research-bot', project_name: '月面観測所' }),
    current: 'default',
  };
  const updated = boardMeta({ name: '更新後' });
  const deleted: KanbanBoardDeleteResult = {
    result: { slug: 'moon-lab', action: 'archived', new_path: '/arch/boards/moon-lab-1' }, current: 'default',
  };
  const removed: KanbanBoardDeleteResult = {
    result: { slug: 'moon-lab', action: 'deleted', new_path: '' }, current: 'default',
  };
  const f = fake({
    [`POST ${BASE}/boards`]: created,
    [`PATCH ${BASE}/boards/moon-lab`]: { board: updated },
    [`DELETE ${BASE}/boards/moon-lab`]: deleted,
    [`DELETE ${BASE}/boards/moon-lab?delete=true`]: removed,
  });
  const api = createKanbanApi(f.client, { board: 'library' });

  assert.deepEqual(await api.createBoard({ slug: 'Moon-Lab', name: '月面ラボ', projectId: 'demo-observatory', projectProfile: 'research-bot' }), created);
  // `?board=` is NOT appended to board CRUD paths.
  assert.equal(f.calls[0]?.method, 'POST');
  assert.equal(f.calls[0]?.path, `${BASE}/boards`);
  assert.deepEqual(f.calls[0]?.body, {
    slug: 'moon-lab', name: '月面ラボ', project_id: 'demo-observatory', project_profile: 'research-bot',
  });

  assert.deepEqual(await api.updateBoard('Moon-Lab', {
    name: ' 更新後 ', description: '', defaultWorkdir: null, projectId: 'demo-library',
  }), updated);
  assert.equal(f.calls[1]?.method, 'PATCH');
  assert.equal(f.calls[1]?.path, `${BASE}/boards/moon-lab`);
  assert.deepEqual(f.calls[1]?.body, {
    name: '更新後', description: '', default_workdir: '', project_id: 'demo-library',
  });

  assert.deepEqual(await api.deleteBoard('moon-lab'), deleted);
  assert.equal(f.calls[2]?.method, 'DELETE');
  assert.equal(f.calls[2]?.path, `${BASE}/boards/moon-lab`);
  assert.equal(f.calls[2]?.body, undefined);
  assert.equal(f.calls[2]?.init?.body, undefined);

  assert.deepEqual(await api.deleteBoard(' Moon-Lab ', { hardDelete: true }), removed);
  assert.equal(f.calls[3]?.path, `${BASE}/boards/moon-lab?delete=true`);
  assert.equal(new URL('https://x' + f.calls[3]!.path).searchParams.get('board'), null);

  // `default` deletion/archival is refused client-side before any request.
  const before = f.calls.length;
  await assert.rejects(api.deleteBoard('default'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400
      && /default ボードは削除・アーカイブできません/.test(e.message)
      && e.detail === "the 'default' board cannot be removed");
  await assert.rejects(api.deleteBoard(' DEFAULT '), KanbanRequestError);
  await assert.rejects(api.updateBoard('bad slug', { name: 'x' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /ボード slug/.test(e.message));
  await assert.rejects(api.createBoard({ slug: 'bad slug' }), KanbanRequestError);
  await assert.rejects(api.updateBoard('moon-lab', { defaultWorkdir: 'relative' }), KanbanRequestError);
  assert.equal(f.calls.length, before + 0, 'client-side board refusals never hit the server');

  // Server errors keep status/detail with a Japanese message.
  const errs = fake({
    [`POST ${BASE}/boards`]: () => { throw httpError(400, "project 'nope' does not exist"); },
    [`PATCH ${BASE}/boards/missing`]: () => { throw httpError(404, "board 'missing' does not exist"); },
    [`DELETE ${BASE}/boards/archived`]: () => { throw httpError(400, "board 'archived' does not exist"); },
    [`PATCH ${BASE}/boards/archived`]: () => { throw httpError(404, "board 'archived' is archived"); },
  });
  const apiErr = createKanbanApi(errs.client, { board: 'library' });
  await assert.rejects(apiErr.createBoard({ slug: 'ok', projectId: 'nope' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /指定したプロジェクトが見つかりません/.test(e.message)
      && e.detail === "project 'nope' does not exist");
  await assert.rejects(apiErr.updateBoard('missing', { name: 'x' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /ボードが見つかりません/.test(e.message)
      && e.detail === "board 'missing' does not exist");
  await assert.rejects(apiErr.deleteBoard('archived'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /ボードが見つかりません/.test(e.message));
  await assert.rejects(apiErr.updateBoard('archived', { name: 'x' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /アーカイブ済み/.test(e.message)
      && e.detail === "board 'archived' is archived");
  const legacy = fake({
    [`POST ${BASE}/boards`]: () => { throw httpError(400, "the 'default' board cannot be removed"); },
  });
  const legacyApi = createKanbanApi(legacy.client, { board: 'library' });
  await assert.rejects(legacyApi.createBoard({ slug: 'legacy' }), (e: unknown) =>
    e instanceof KanbanRequestError && /default ボードは削除・アーカイブできません/.test(e.message)
      && e.detail === "the 'default' board cannot be removed");
  assertGuardClean(f.calls);
  assertGuardClean(errs.calls);
  assertGuardClean(legacy.calls);
  api.dispose(); apiErr.dispose(); legacyApi.dispose();
}

{
  // GET /boards include_archived option keeps the selected board query.
  const boards: KanbanBoardsResponse = { boards: [boardMeta({ archived: true })], current: 'default' };
  const f = fake({
    [`GET ${BASE}/boards?include_archived=true&board=library`]: boards,
    [`GET ${BASE}/boards?include_archived=true`]: boards,
  });
  const api = createKanbanApi(f.client, { board: 'library' });
  assert.deepEqual(await api.fetchBoards({ includeArchived: true }), boards);
  assert.equal(f.calls[0]?.path, `${BASE}/boards?include_archived=true&board=library`);
  const none = createKanbanApi(f.client);
  assert.deepEqual(await none.fetchBoards({ includeArchived: true }), boards);
  assert.equal(f.calls[1]?.path, `${BASE}/boards?include_archived=true`);
  api.dispose(); none.dispose();
}

// ---------------------------------------------------------------- bulk builders / response / nudge

{
  assert.deepEqual(buildBulkTaskBody([' t_1 ', '', 't_2', 't_1'], {
    status: 'todo', assignee: null, priority: 2.9, archive: false, result: '完了', summary: '要約',
    metadata: { a: 1 }, reclaimFirst: true, modelOverride: ' Luna Plus ', providerOverride: ' moon-demo ',
    reasoningEffort: ' high ',
  }), {
    ids: ['t_1', 't_2'], status: 'todo', assignee: '', priority: 2, archive: false,
    result: '完了', summary: '要約', metadata: { a: 1 }, reclaim_first: true,
    model_override: 'Luna Plus', provider_override: 'moon-demo', reasoning_effort: 'high',
  });
  assert.deepEqual(buildBulkTaskBody(['t_1'], { assignee: ' daily-helper ', archive: true }), {
    ids: ['t_1'], assignee: 'daily-helper', archive: true,
  });
  assert.deepEqual(buildBulkTaskBody(['t_1'], { modelOverride: null, clearReasoningEffort: true }), {
    ids: ['t_1'], clear_model_override: true, clear_reasoning_effort: true,
  });
  assert.deepEqual(buildBulkTaskBody(['t_1'], { modelOverride: '', providerOverride: null }), {
    ids: ['t_1'], clear_model_override: true,
  });
  assert.throws(() => buildBulkTaskBody([]), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /対象タスクを選択/.test(e.message));
  assert.throws(() => buildBulkTaskBody(['  ', '']), KanbanRequestError);
  assert.throws(() => buildBulkTaskBody(['t_1'], { providerOverride: 'moon-demo' }), /provider_override requires a model_override/);
  assert.throws(() => buildBulkTaskBody(['t_1'], { clearModelOverride: true, providerOverride: 'moon-demo' }), /provider_override requires a model_override/);
}

{
  const timer = manualTimer();
  const partial = {
    results: [
      { id: 't_ok', ok: true },
      { id: 't_bad', ok: false, error: 'cannot reassign t_bad: currently running (claimed). Wait for completion or reclaim the stale lock first.' },
      { id: 't_gone', ok: false, error: 'not found' },
    ],
  };
  const allFailed = {
    results: [{ id: 't_bad', ok: false, error: 'transition to \'ready\' refused' }],
  };
  let bulkAnswer: unknown = partial;
  const calls: Call[] = [];
  const client = {
    getSnapshot: () => ({ devAttach: false, demo: false, writable: true }),
    requestJson: async (path: string, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      let body: unknown;
      if (typeof init?.body === 'string') body = JSON.parse(init.body);
      calls.push({ method, path, body, init });
      if (path === `${BASE}/tasks/bulk?board=library`) return bulkAnswer;
      if (path === `${BASE}/dispatch?board=library`) return { spawned: [], reclaimed: 0, promoted: 0 };
      throw httpError(404, 'Not Found');
    },
  } as unknown as KanbanClient;
  const api = createKanbanApi(client, { board: 'library', timer: timer.timer });
  const res: KanbanBulkResult = await api.bulkTasks(['t_ok', 't_bad', 't_gone'], {
    status: 'ready', assignee: 'default', reclaimFirst: true,
  });
  assert.equal(calls[0]?.method, 'POST');
  assert.equal(calls[0]?.path, `${BASE}/tasks/bulk?board=library`);
  assert.deepEqual(calls[0]?.body, {
    ids: ['t_ok', 't_bad', 't_gone'], status: 'ready', assignee: 'default', reclaim_first: true,
  });
  assert.ok(calls[0]?.init?.signal instanceof AbortSignal, 'bulk owns an AbortSignal deadline');
  assert.equal(calls[0]?.init?.signal?.aborted, false);
  assert.deepEqual(res, {
    results: partial.results,
    okIds: ['t_ok'],
    failed: [
      { id: 't_bad', reason: partial.results[1]!.error },
      { id: 't_gone', reason: 'not found' },
    ],
    okCount: 1,
    failedCount: 2,
  });
  assert.equal(timer.pending.size, 1, 'any ok id schedules the 400ms dispatch nudge');
  assert.equal([...timer.pending.values()][0]?.ms, 400);
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(calls.at(-1)?.path, `${BASE}/dispatch?board=library`);
  assert.equal(timer.pending.size, 0);

  // All-failed response: returned structured result, no dispatch nudge.
  bulkAnswer = allFailed;
  const res2 = await api.bulkTasks(['t_bad'], { status: 'ready' });
  assert.deepEqual(res2.failed, [{ id: 't_bad', reason: "transition to 'ready' refused" }]);
  assert.equal(res2.okCount, 0);
  assert.equal(res2.failedCount, 1);
  assert.equal(timer.pending.size, 0);
  assert.equal(calls.filter((c) => c.path.includes('/dispatch')).length, 1);

  // Missing error string falls back to the Japanese reason.
  bulkAnswer = { results: [{ id: 't_x', ok: false }, { id: 't_y', ok: true }] };
  const res3 = await api.bulkTasks(['t_x', 't_y']);
  assert.deepEqual(res3.failed, [{ id: 't_x', reason: '操作に失敗しました' }]);
  assert.deepEqual(res3.okIds, ['t_y']);
  assert.equal(timer.pending.size, 1, 't_y ok nudges again');

  // Client-side validation + server 400 mapping never schedule.
  const before = calls.length;
  await assert.rejects(api.bulkTasks([]), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /対象タスクを選択/.test(e.message));
  assert.equal(calls.length, before);
  const badFake = fake({
    [`POST ${BASE}/tasks/bulk?board=library`]: () => { throw httpError(400, 'ids is required'); },
  });
  const badApi = createKanbanApi(badFake.client, { board: 'library', timer: timer.timer });
  await assert.rejects(badApi.bulkTasks(['t_1']), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /対象タスクを選択/.test(e.message)
      && e.detail === 'ids is required');
  assert.equal(timer.pending.size, 1, 'only the earlier t_y nudge timer remains');
  assertGuardClean(calls);
  api.dispose(); badApi.dispose();
}

// ---------------------------------------------------------------- config / home channels / stats

{
  const config: KanbanConfig = {
    default_tenant: '基地', lane_by_profile: true, include_archived_by_default: false, render_markdown: true,
  };
  const channels: KanbanHomeChannel[] = [
    { platform: 'discord', chat_id: 'c1', thread_id: 'th', name: '図書館', subscribed: true },
    { platform: 'telegram', chat_id: 'c2', thread_id: '', name: '基地', subscribed: false },
  ];
  const sub: KanbanHomeSubscribeResult = {
    ok: true, task_id: 't/1 a', home_channel: { platform: 'discord', chat_id: 'c1', thread_id: 'th', name: '図書館' },
  };
  const stats: KanbanBoardStats = {
    by_status: { ready: 2, done: 1 },
    by_assignee: { default: { ready: 2, done: 1 } },
    oldest_ready_age_seconds: 3600,
    now: 1700000000,
  };
  const homeTaskQuery = new URLSearchParams({ task_id: 't/1 a', board: 'library' }).toString();
  const f = fake({
    [`GET ${BASE}/config`]: config,
    [`GET ${BASE}/home-channels`]: { home_channels: channels.map((c) => ({ ...c, subscribed: false })) },
    [`GET ${BASE}/home-channels?${homeTaskQuery}`]: { home_channels: channels },
    [`POST ${BASE}/tasks/${encodeURIComponent('t/1 a')}/home-subscribe/discord?board=library`]: sub,
    [`DELETE ${BASE}/tasks/${encodeURIComponent('t/1 a')}/home-subscribe/discord?board=library`]: sub,
    [`GET ${BASE}/stats?board=library`]: stats,
  });
  const api = createKanbanApi(f.client, { board: 'library' });

  assert.deepEqual(await api.fetchConfig(), config);
  assert.equal(f.calls[0]?.path, `${BASE}/config`);
  assert.equal(new URL('https://x' + f.calls[0]!.path).searchParams.get('board'), null);

  assert.deepEqual(await api.fetchHomeChannels(), channels.map((c) => ({ ...c, subscribed: false })));
  assert.equal(f.calls[1]?.path, `${BASE}/home-channels`);
  assert.deepEqual(await api.fetchHomeChannels({ taskId: ' t/1 a ' }), channels);
  assert.equal(f.calls[2]?.path, `${BASE}/home-channels?${homeTaskQuery}`);

  assert.deepEqual(await api.subscribeHomeChannel('t/1 a', 'discord'), sub);
  assert.equal(f.calls[3]?.method, 'POST');
  assert.equal(f.calls[3]?.path, `${BASE}/tasks/${encodeURIComponent('t/1 a')}/home-subscribe/discord?board=library`);
  assert.equal(f.calls[3]?.init?.body, undefined, 'subscribe sends no body');
  assert.deepEqual(await api.unsubscribeHomeChannel('t/1 a', 'discord'), sub);
  assert.equal(f.calls[4]?.method, 'DELETE');
  assert.equal(f.calls[4]?.init?.body, undefined);

  assert.deepEqual(await api.fetchStats(), stats);
  assert.equal(f.calls[5]?.path, `${BASE}/stats?board=library`);

  // Blank task/platform are refused client-side; missing home/task map to Japanese messages.
  const before = f.calls.length;
  await assert.rejects(api.subscribeHomeChannel(' ', 'discord'), KanbanRequestError);
  await assert.rejects(api.subscribeHomeChannel('t_1', ' '), KanbanRequestError);
  await assert.rejects(api.unsubscribeHomeChannel('t_1', ''), KanbanRequestError);
  assert.equal(f.calls.length, before);
  const errs = fake({
    [`POST ${BASE}/tasks/t_1/home-subscribe/telegram?board=library`]: () => {
      throw httpError(404, "No home channel configured for platform 'telegram'. Set one from the messenger via /sethome, or configure gateway.platforms.telegram.home_channel in config.yaml.");
    },
    [`POST ${BASE}/tasks/t_missing/home-subscribe/discord?board=library`]: () => {
      throw httpError(404, 'task t_missing not found');
    },
  });
  const apiErr = createKanbanApi(errs.client, { board: 'library' });
  await assert.rejects(apiErr.subscribeHomeChannel('t_1', 'telegram'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404
      && /通知先のホームチャネルが設定されていません（telegram）/.test(e.message));
  await assert.rejects(apiErr.subscribeHomeChannel('t_missing', 'discord'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /タスクが見つかりません（t_missing）/.test(e.message));
  assertGuardClean(f.calls);
  assertGuardClean(errs.calls);
  api.dispose(); apiErr.dispose();
}

// ---------------------------------------------------------------- orchestration + profile description

{
  const state: KanbanOrchestration = {
    orchestrator_profile: 'research-bot', default_assignee: '', auto_decompose: false,
    auto_promote_children: true, resolved_orchestrator_profile: 'research-bot',
    resolved_default_assignee: 'default', active_profile: 'default',
  };
  const saved: KanbanProfileDescriptionResult = { ok: true, profile: 'research-bot', description: '観測担当' };
  const autoOk: KanbanProfileDescribeResult = {
    ok: true, profile: 'research-bot', reason: 'described', description: '星図と観測記録をまとめます。',
  };
  const autoFail: KanbanProfileDescribeResult = {
    ok: false, profile: 'research-bot',
    reason: 'profile already has a user-authored description (use --overwrite to replace)', description: null,
  };
  const f = fake({
    [`PUT ${BASE}/orchestration`]: state,
    [`PATCH ${BASE}/profiles/research-bot`]: saved,
    [`POST ${BASE}/profiles/research-bot/describe-auto`]: autoOk,
    [`PATCH ${BASE}/profiles/current`]: { ok: true, profile: 'current', description: '今の担当' },
    [`POST ${BASE}/profiles/current/describe-auto`]: { ...autoOk, profile: 'current' },
    [`POST ${BASE}/profiles/protected/describe-auto`]: autoFail,
  });
  const api = createKanbanApi(f.client, { board: 'library' });

  assert.deepEqual(await api.saveOrchestration({
    orchestrator_profile: ' research-bot ', default_assignee: '', auto_decompose: false,
  }), state);
  assert.equal(f.calls[0]?.method, 'PUT');
  assert.equal(f.calls[0]?.path, `${BASE}/orchestration`);
  assert.deepEqual(f.calls[0]?.body, {
    orchestrator_profile: 'research-bot', default_assignee: '', auto_decompose: false,
  });
  assert.equal(new URL('https://x' + f.calls[0]!.path).searchParams.get('board'), null);
  assert.deepEqual(buildOrchestrationBody({ auto_promote_children: false }), { auto_promote_children: false });

  assert.deepEqual(await api.updateProfileDescription('Research-Bot', '  観測担当 '), saved);
  assert.equal(f.calls[1]?.method, 'PATCH');
  assert.equal(f.calls[1]?.path, `${BASE}/profiles/research-bot`);
  assert.deepEqual(f.calls[1]?.body, { description: '観測担当' });
  assert.deepEqual(await api.updateProfileDescription('research-bot', ''), saved);
  assert.deepEqual(f.calls[2]?.body, { description: '' });

  const before = f.calls.length;
  const auto = await api.describeProfileAuto('research-bot');
  assert.deepEqual(auto, autoOk);
  assert.equal(f.calls[before]?.method, 'POST');
  assert.equal(f.calls[before]?.path, `${BASE}/profiles/research-bot/describe-auto`);
  assert.deepEqual(f.calls[before]?.body, { overwrite: true }, 'Desktop default overwrite: true');
  assert.ok(f.calls[before]?.init?.signal instanceof AbortSignal, 'describe-auto owns an AbortSignal deadline');
  assert.equal(f.calls[before]?.init?.signal?.aborted, false);
  assert.deepEqual(await api.describeProfileAuto('research-bot', { overwrite: false }), autoOk);
  assert.deepEqual(f.calls[before + 1]?.body, { overwrite: false });
  assert.notEqual(f.calls[before]?.init?.signal, f.calls[before + 1]?.init?.signal, 'each aux call owns its controller');
  assert.deepEqual(await api.describeProfileAuto('protected'), autoFail, 'non-OK is a 200 payload');

  // A profile literally named `current` is addressed by path and never via `?profile=`
  // or a `profile` body key; profile-guard only blocks the serving-profile alias.
  assert.deepEqual(await api.updateProfileDescription('current', '今の担当'), {
    ok: true, profile: 'current', description: '今の担当',
  });
  assert.equal(f.calls.at(-1)?.path, `${BASE}/profiles/current`);
  assert.deepEqual(await api.describeProfileAuto('current'), { ...autoOk, profile: 'current' });

  // Invalid/empty profile targets are refused before any request.
  const sent = f.calls.length;
  await assert.rejects(api.updateProfileDescription('', 'x'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /Agent 名を指定/.test(e.message));
  await assert.rejects(api.updateProfileDescription('..', 'x'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && e.detail === 'invalid profile name');
  await assert.rejects(api.describeProfileAuto('bad/name'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /形式が不正/.test(e.message));
  assert.equal(f.calls.length, sent);

  // 404 / 400 profile errors get a Japanese message and preserve detail.
  const errs = fake({
    [`PATCH ${BASE}/profiles/nope`]: () => { throw httpError(404, "profile 'nope' not found"); },
    [`PUT ${BASE}/orchestration`]: () => { throw httpError(400, "profile 'nope' does not exist"); },
  });
  const apiErr = createKanbanApi(errs.client, { board: 'library' });
  await assert.rejects(apiErr.updateProfileDescription('nope', 'x'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /Agent が見つかりません（nope）/.test(e.message)
      && e.detail === "profile 'nope' not found");
  await assert.rejects(apiErr.saveOrchestration({ orchestrator_profile: 'nope' }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /Agent が見つかりません（nope）/.test(e.message)
      && e.detail === "profile 'nope' does not exist");

  // No request body/path in this section trips the profile guard.
  assertGuardClean(f.calls);
  assertGuardClean(errs.calls);
  for (const call of f.calls) assert(!call.path.includes('?profile='));
  api.dispose(); apiErr.dispose();
}

// ---------------------------------------------------------------- read-only (TEST_PROFILE_ONLY) / dev-attach / auth

{
  const timer = manualTimer();
  const f = fake({
    [`GET ${BASE}/config`]: { default_tenant: '', lane_by_profile: true, include_archived_by_default: false, render_markdown: true },
    [`GET ${BASE}/home-channels`]: { home_channels: [] },
    [`GET ${BASE}/stats?board=library`]: { by_status: {}, by_assignee: {}, oldest_ready_age_seconds: null, now: 1 },
  }, { rejectWrites: true });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  assert.equal((await api.fetchConfig()).lane_by_profile, true);
  assert.deepEqual(await api.fetchHomeChannels(), []);
  assert.deepEqual((await api.fetchStats()).by_status, {});
  const writes: Array<[string, () => Promise<unknown>]> = [
    ['createBoard', () => api.createBoard({ slug: 'ro-board' })],
    ['updateBoard', () => api.updateBoard('library', { name: 'x' })],
    ['deleteBoard', () => api.deleteBoard('library')],
    ['bulkTasks', () => api.bulkTasks(['t_1'], { priority: 1 })],
    ['saveOrchestration', () => api.saveOrchestration({ auto_decompose: false })],
    ['updateProfileDescription', () => api.updateProfileDescription('default', 'x')],
    ['describeProfileAuto', () => api.describeProfileAuto('default')],
    ['subscribeHomeChannel', () => api.subscribeHomeChannel('t_1', 'telegram')],
    ['unsubscribeHomeChannel', () => api.unsubscribeHomeChannel('t_1', 'telegram')],
  ];
  for (const [name, call] of writes) {
    await assert.rejects(call(), (e: unknown) => {
      assert(e instanceof KanbanReadOnly, name);
      assert.equal(e.kind, 'read-only');
      assert.equal(e.detail, 'Test authority required');
      return true;
    }, name);
  }
  assert.equal(timer.pending.size, 0, 'refused writes never schedule a dispatch nudge');
  api.dispose();
}

{
  // dev-attach refuses every new method before any network call.
  const f = fake({}, { devAttach: true });
  const api = createKanbanApi(f.client, { board: 'library' });
  const calls: Array<[string, () => Promise<unknown>]> = [
    ['fetchBoards', () => api.fetchBoards()],
    ['createBoard', () => api.createBoard({ slug: 'x' })],
    ['updateBoard', () => api.updateBoard('library', { name: 'x' })],
    ['deleteBoard', () => api.deleteBoard('library')],
    ['bulkTasks', () => api.bulkTasks(['t_1'])],
    ['fetchConfig', () => api.fetchConfig()],
    ['fetchHomeChannels', () => api.fetchHomeChannels()],
    ['subscribeHomeChannel', () => api.subscribeHomeChannel('t_1', 'telegram')],
    ['unsubscribeHomeChannel', () => api.unsubscribeHomeChannel('t_1', 'telegram')],
    ['fetchStats', () => api.fetchStats()],
    ['saveOrchestration', () => api.saveOrchestration({})],
    ['updateProfileDescription', () => api.updateProfileDescription('default', 'x')],
    ['describeProfileAuto', () => api.describeProfileAuto('default')],
  ];
  for (const [name, call] of calls) {
    await assert.rejects(call(), (e: unknown) =>
      e instanceof KanbanUnsupported && e.kind === 'unsupported' && /この接続では/.test(e.message), name);
  }
  assert.equal(f.calls.length, 0);

  const noHttp = fake({}, { noHttp: true });
  await assert.rejects(createKanbanApi(noHttp.client).fetchConfig(), (e: unknown) =>
    e instanceof KanbanUnsupported && /この接続では/.test(e.message));
}

{
  // 401/409/envelope errors stay typed on the new writes.
  const timer = manualTimer();
  const f = fake({
    [`PUT ${BASE}/orchestration`]: () => { throw httpError(401, 'Session expired'); },
    [`POST ${BASE}/tasks/t_1/home-subscribe/telegram?board=library`]: () => { throw httpError(403); },
    [`PATCH ${BASE}/boards/x`]: () => { throw httpError(409, 'status transition to \'ready\' not valid from current state'); },
    [`GET ${BASE}/stats?board=library`]: () => { throw httpError(409, 'conflict'); },
  });
  const api = createKanbanApi(f.client, { board: 'library', timer: timer.timer });
  await assert.rejects(api.saveOrchestration({}), (e: unknown) =>
    e instanceof KanbanAuthError && e.status === 401 && e.detail === 'Session expired');
  await assert.rejects(api.subscribeHomeChannel('t_1', 'telegram'), (e: unknown) =>
    e instanceof KanbanAuthError && e.status === 403);
  await assert.rejects(api.updateBoard('x', { name: 'y' }), (e: unknown) =>
    e instanceof KanbanConflict && e.conflict.reason === 'transition');
  await assert.rejects(api.fetchStats(), (e: unknown) => e instanceof KanbanConflict);
  assert.equal(timer.pending.size, 0);
  assert.equal(toKanbanError(httpError(409, 'x')).kind, 'conflict');
  api.dispose();
}

console.log('kanban phase4 api: boards CRUD, bulk, config/home/stats, orchestration/profiles, guards and deadlines OK');
