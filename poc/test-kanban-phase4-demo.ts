// bun poc/test-kanban-phase4-demo.ts — offline demo Kanban Phase 4 end to end
// through HermesClient + createKanbanApi + DemoBackend.http(): board CRUD
// (project link, default protection, archive/hard-delete, revive), bulk partial
// failures + dispatch nudges, orchestration/profile description (auto-describer),
// config, home-channel subscriptions and stats.
import assert from 'node:assert/strict';
import { HermesClient } from '../src/hermes/transport/client';
import { UnsafeProfileTargetError } from '../src/hermes/transport/profile-guard';
import { DemoBackend } from '../src/hermes/demo/backend';
import {
  createKanbanApi, KanbanReadOnly, KanbanRequestError,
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
const isRequestError = (status: number, message?: RegExp, detail?: RegExp) => (e: unknown) => {
  assert(e instanceof KanbanRequestError, String(e));
  assert.equal(e.kind, 'request');
  assert.equal(e.status, status);
  if (message) assert.match(e.message, message);
  if (detail) assert.match(e.detail ?? '', detail);
  return true;
};
const isRawHttpError = (status: number, detail?: RegExp) => (e: unknown) => {
  const rec = e as { status?: number; detail?: string };
  assert.equal(rec.status, status);
  if (detail) assert.match(rec.detail ?? '', detail);
  return true;
};

// ---------------------------------------------------------------- config / seeded boards / orchestration / profiles

{
  const { api, client } = await fresh('default');
  assert.deepEqual(await api.fetchConfig(), {
    default_tenant: '', lane_by_profile: true, include_archived_by_default: false, render_markdown: true,
  });

  const boards = await api.fetchBoards();
  assert.equal(boards.current, 'default');
  assert.deepEqual(boards.boards.map((b) => b.slug), ['default', 'library']);
  const defaultMeta = boards.boards.find((b) => b.slug === 'default')!;
  assert.equal(defaultMeta.default_workspace_kind, 'scratch');
  assert.equal(defaultMeta.project_id, null);
  assert.equal(defaultMeta.project_name, null);
  assert.equal(defaultMeta.archived, false);
  const libraryMeta = boards.boards.find((b) => b.slug === 'library')!;
  assert.equal(libraryMeta.default_workdir, '/demo/projects/library');
  assert.equal(libraryMeta.default_workspace_kind, 'dir');
  assert.equal(libraryMeta.project_id, 'demo-library');
  assert.equal(libraryMeta.project_profile, null);
  assert.equal(libraryMeta.project_name, '月面図書館');
  assert.equal(libraryMeta.project_owner_missing, false);
  assert.equal(libraryMeta.total, 4);
  assert.match(libraryMeta.db_path ?? '', /demo\/kanban\/library\/kanban\.db$/);

  // Orchestration starts unset; partial PUT updates + resolves, empty string clears.
  const initial = await api.fetchOrchestration();
  assert.deepEqual(initial, {
    orchestrator_profile: '', default_assignee: '', auto_decompose: true, auto_promote_children: true,
    resolved_orchestrator_profile: 'default', resolved_default_assignee: 'default', active_profile: 'default',
  });
  const saved = await api.saveOrchestration({
    orchestrator_profile: ' research-bot ', default_assignee: 'daily-helper', auto_decompose: false,
  });
  assert.equal(saved.orchestrator_profile, 'research-bot');
  assert.equal(saved.default_assignee, 'daily-helper');
  assert.equal(saved.auto_decompose, false);
  assert.equal(saved.auto_promote_children, true);
  assert.equal(saved.resolved_orchestrator_profile, 'research-bot');
  assert.equal(saved.resolved_default_assignee, 'daily-helper');
  assert.deepEqual(await api.fetchOrchestration(), saved);
  const partial = await api.saveOrchestration({ auto_promote_children: false });
  assert.equal(partial.orchestrator_profile, 'research-bot');
  assert.equal(partial.default_assignee, 'daily-helper');
  assert.equal(partial.auto_promote_children, false);
  const cleared = await api.saveOrchestration({ orchestrator_profile: '' });
  assert.equal(cleared.orchestrator_profile, '');
  assert.equal(cleared.resolved_orchestrator_profile, 'default');
  assert.equal(cleared.default_assignee, 'daily-helper');
  assert.equal(cleared.resolved_default_assignee, 'daily-helper');
  await assert.rejects(api.saveOrchestration({ default_assignee: 'nope' }),
    isRequestError(400, /Agent が見つかりません（nope）/, /profile 'nope' does not exist/));
  assert.equal((await api.fetchOrchestration()).default_assignee, 'daily-helper', 'failed PUT keeps state');

  // Profile description editing + deterministic describe-auto.
  const profiles = await api.fetchProfiles();
  assert.equal(profiles.find((p) => p.name === 'default')?.description_auto, false);
  assert.match(profiles.find((p) => p.name === 'default')?.description ?? '', /月面図書館/);
  assert.deepEqual(await api.updateProfileDescription('research-bot', ' 星図と観測記録の担当 '), {
    ok: true, profile: 'research-bot', description: '星図と観測記録の担当',
  });
  let research = (await api.fetchProfiles()).find((p) => p.name === 'research-bot')!;
  assert.equal(research.description, '星図と観測記録の担当');
  assert.equal(research.description_auto, false);

  const denied = await api.describeProfileAuto('research-bot', { overwrite: false });
  assert.deepEqual(denied, {
    ok: false, profile: 'research-bot',
    reason: 'profile already has a user-authored description (use --overwrite to replace)',
    description: null,
  });
  const auto = await api.describeProfileAuto('research-bot'); // default overwrite: true
  assert.equal(auto.ok, true);
  assert.equal(auto.profile, 'research-bot');
  assert.equal(auto.reason, 'described');
  assert.match(auto.description ?? '', /星図と観測記録/);
  research = (await api.fetchProfiles()).find((p) => p.name === 'research-bot')!;
  assert.equal(research.description, auto.description);
  assert.equal(research.description_auto, true);
  assert.deepEqual(await api.describeProfileAuto('research-bot', { overwrite: false }), auto, 'auto-authored can be replaced');
  assert.deepEqual(await api.describeProfileAuto('research-bot'), auto, 'deterministic text');

  assert.deepEqual(await api.updateProfileDescription('research-bot', ''), {
    ok: true, profile: 'research-bot', description: '',
  });
  assert.equal((await api.fetchProfiles()).find((p) => p.name === 'research-bot')?.description, '');
  await assert.rejects(api.updateProfileDescription('nope', 'x'),
    isRequestError(404, /Agent が見つかりません（nope）/, /profile 'nope' not found/));
  assert.deepEqual(await api.describeProfileAuto('nope'), {
    ok: false, profile: 'nope', reason: 'profile not found', description: null,
  });

  // A profile literally named `current` is path-addressed (not the serving-profile alias):
  // the real HermesClient profile-guard lets it through, and the demo resolves it literally.
  await assert.rejects(api.updateProfileDescription('current', 'x'), (e: unknown) => {
    assert(!(e instanceof UnsafeProfileTargetError), 'path profile=current is not the query alias');
    return isRequestError(404, /Agent が見つかりません（current）/, /profile 'current' not found/)(e);
  });
  assert.deepEqual(await api.describeProfileAuto('current'), {
    ok: false, profile: 'current', reason: 'profile not found', description: null,
  });
  await assert.rejects(api.updateProfileDescription('..', 'x'), isRequestError(400, /Agent 名の形式が不正/));
  await assert.rejects(api.describeProfileAuto(''), isRequestError(400, /Agent 名を指定/));
  await assert.rejects(api.createBoard({ slug: 'bad slug' }), isRequestError(400, /ボード slug/));
  client.stopDemo();
}

// ---------------------------------------------------------------- boards CRUD lifecycle

{
  const timer = manualTimer();
  const { api, client, raw } = await fresh('default', timer.timer);

  const created = await api.createBoard({
    slug: '  Moon-Lab ', name: ' 月面ラボ ', description: ' 実験の段取り ', icon: '🧪', color: '#22c55e',
    projectId: 'demo-observatory', projectProfile: 'research-bot',
  });
  assert.equal(created.current, 'default');
  assert.equal(created.board.slug, 'moon-lab');
  assert.equal(created.board.name, '月面ラボ');
  assert.equal(created.board.description, '実験の段取り');
  assert.equal(created.board.icon, '🧪');
  assert.equal(created.board.color, '#22c55e');
  // Linked project's primary repo mirrors into default_workdir.
  assert.equal(created.board.default_workdir, '/demo/projects/observatory');
  assert.equal(created.board.default_workspace_kind, 'dir');
  assert.equal(created.board.project_id, 'demo-observatory');
  assert.equal(created.board.project_profile, 'research-bot');
  assert.equal(created.board.project_name, '月面観測所');
  assert.equal(created.board.archived, false);
  assert.equal(created.board.is_current, undefined, 'create response is the annotated board only');
  assert.deepEqual((await api.fetchBoards()).boards.map((b) => b.slug), ['default', 'library', 'moon-lab']);
  const moonApi = createKanbanApi(client, { board: 'moon-lab', timer: timer.timer });
  assert.equal(allTasks((await moonApi.fetchBoard()).columns).length, 0);

  // Edit metadata + explicit workdir wins over project mirror; project stays linked.
  const updated = await api.updateBoard('moon-lab', {
    name: ' 月面ラボ改 ', description: ' 更新した説明 ', icon: '🔬', color: '#38bdf8', defaultWorkdir: '/demo/lab',
  });
  assert.equal(updated.name, '月面ラボ改');
  assert.equal(updated.description, '更新した説明');
  assert.equal(updated.icon, '🔬');
  assert.equal(updated.color, '#38bdf8');
  assert.equal(updated.default_workdir, '/demo/lab');
  assert.equal(updated.project_id, 'demo-observatory');
  assert.equal(updated.project_name, '月面観測所');

  // Clearing project + text fields leaves the explicit workdir alone.
  const cleared = await api.updateBoard('moon-lab', { projectId: null, description: '', icon: '', color: '' });
  assert.equal(cleared.project_id, null);
  assert.equal(cleared.project_profile, null);
  assert.equal(cleared.project_name, null);
  assert.equal(cleared.description, '');
  assert.equal(cleared.icon, '');
  assert.equal(cleared.color, '');
  assert.equal(cleared.default_workdir, '/demo/lab');

  // Re-linking without explicit workdir mirrors the project repo again (owner omitted = null).
  const relinked = await api.updateBoard('moon-lab', { projectId: 'demo-library' });
  assert.equal(relinked.project_id, 'demo-library');
  assert.equal(relinked.project_profile, null);
  assert.equal(relinked.project_name, '月面図書館');
  assert.equal(relinked.default_workdir, '/demo/projects/library');

  // Explicit "" workdir clear wins even when project_id is also supplied.
  const both = await api.updateBoard('moon-lab', { defaultWorkdir: '', projectId: 'demo-library' });
  assert.equal(both.default_workdir, null);
  assert.equal(both.default_workspace_kind, 'scratch');
  assert.equal(both.project_id, 'demo-library');

  // Blank name resets to the server-derived display name.
  assert.equal((await api.updateBoard('moon-lab', { name: '' })).name, 'Moon Lab');

  // Client/server constraint messages.
  await assert.rejects(api.updateBoard('moon-lab', { defaultWorkdir: 'relative/path' }), isRequestError(400, /絶対パス/));
  await assert.rejects(api.updateBoard('moon-lab', { projectId: 'nope' }),
    isRequestError(400, /指定したプロジェクトが見つかりません/, /project 'nope' does not exist/));
  await assert.rejects(api.updateBoard('missing-board', { name: 'x' }),
    isRequestError(404, /ボードが見つかりません/, /board 'missing-board' does not exist/));
  await assert.rejects(api.deleteBoard('default'), (e: unknown) =>
    isRequestError(400, /default ボードは削除・アーカイブできません/, /default.*cannot be removed/)(e));
  assert.throws(() => raw('/api/plugins/kanban/boards/default', { method: 'DELETE' }),
    isRawHttpError(400, /the 'default' board cannot be removed/));
  assert.throws(() => raw('/api/plugins/kanban/boards', {
    method: 'POST', body: JSON.stringify({ slug: 'Bad Slug' }),
  }), isRawHttpError(400, /invalid board slug/));
  assert.throws(() => raw('/api/plugins/kanban/boards', {
    method: 'POST', body: JSON.stringify({ slug: 'rel', default_workdir: 'rel/path' }),
  }), isRawHttpError(400, /absolute path/));
  assert.throws(() => raw('/api/plugins/kanban/boards/nope', { method: 'DELETE' }),
    isRawHttpError(400, /board 'nope' does not exist/));

  // POST /boards on an existing active slug updates metadata and keeps its tasks.
  const dup = await api.createBoard({ slug: 'library', name: '月面図書館（更新）' });
  assert.equal(dup.board.name, '月面図書館（更新）');
  const libApi = createKanbanApi(client, { board: 'library', timer: timer.timer });
  assert.equal(allTasks((await libApi.fetchBoard()).columns).length, 4);

  // Archive -> hidden from GET /boards, included with include_archived as a tombstone.
  const archived = await api.deleteBoard('moon-lab');
  assert.equal(archived.result.slug, 'moon-lab');
  assert.equal(archived.result.action, 'archived');
  assert.match(archived.result.new_path, /\/_archived\/moon-lab-\d+/);
  assert.equal(archived.current, 'default');
  assert.deepEqual((await api.fetchBoards()).boards.map((b) => b.slug), ['default', 'library']);
  const tomb = (await api.fetchBoards({ includeArchived: true })).boards.find((b) => b.slug === 'moon-lab')!;
  assert.equal(tomb.archived, true);
  assert.deepEqual(tomb.counts, {});
  assert.equal(tomb.total, 0);
  assert.equal(tomb.is_current, false);
  await assert.rejects(moonApi.fetchBoard(),
    isRequestError(404, /ボード|board/, /board 'moon-lab' is archived/));
  await assert.rejects(moonApi.bulkTasks(['t_x'], { priority: 1 }),
    isRequestError(404, /ボード|board/, /board 'moon-lab' is archived/));

  // Creating the same slug again revives an active, empty board.
  const revived = await api.createBoard({ slug: 'moon-lab', name: '復活ラボ' });
  assert.equal(revived.board.archived, false);
  assert.equal(revived.board.name, '復活ラボ');
  const revivedBoard = await moonApi.fetchBoard();
  assert.equal(allTasks(revivedBoard.columns).length, 0);
  assert.deepEqual((await api.fetchBoards()).boards.map((b) => b.slug), ['default', 'library', 'moon-lab']);

  // Hard delete removes the board completely.
  const hard = await api.deleteBoard('moon-lab', { hardDelete: true });
  assert.deepEqual(hard, { result: { slug: 'moon-lab', action: 'deleted', new_path: '' }, current: 'default' });
  await assert.rejects(moonApi.fetchBoard(), isRequestError(404, /ボード|board/, /board 'moon-lab' does not exist/));
  assert.deepEqual((await api.fetchBoards()).boards.map((b) => b.slug), ['default', 'library']);

  // Hard-deleting an archived tombstone also removes it from include_archived.
  const libArchive = await api.deleteBoard('library');
  assert.equal(libArchive.result.action, 'archived');
  assert.deepEqual((await api.fetchBoards()).boards.map((b) => b.slug), ['default']);
  const libGone = await api.deleteBoard('library', { hardDelete: true });
  assert.equal(libGone.result.action, 'deleted');
  assert.deepEqual((await api.fetchBoards({ includeArchived: true })).boards.map((b) => b.slug), ['default']);

  // Board CRUD never nudges the dispatcher and never calls /switch.
  assert.equal(timer.pending.size, 0);
  client.stopDemo();
}

// ---------------------------------------------------------------- bulk operations & partial failures

{
  const timer = manualTimer();
  const { api, client, raw } = await fresh('default', timer.timer);

  // Reproducible partial failure #1: seeded running task t_f6a7b8c9 refuses bulk reassign
  // without reclaim_first; the ready sibling succeeds.
  const reassigned = await api.bulkTasks(['t_e5f6a7b8', 't_f6a7b8c9'], { assignee: 'default' });
  assert.deepEqual(reassigned.okIds, ['t_e5f6a7b8']);
  assert.equal(reassigned.okCount, 1);
  assert.equal(reassigned.failedCount, 1);
  assert.equal(reassigned.failed[0]?.id, 't_f6a7b8c9');
  assert.match(reassigned.failed[0]?.reason ?? '',
    /^cannot reassign t_f6a7b8c9: currently running \(claimed\)\. Wait for completion or reclaim the stale lock first\.$/);
  assert.deepEqual(reassigned.results.map((r) => [r.id, r.ok]), [['t_e5f6a7b8', true], ['t_f6a7b8c9', false]]);
  assert.equal((await api.fetchTask('t_e5f6a7b8')).task.assignee, 'default');
  assert.equal((await api.fetchTask('t_f6a7b8c9')).task.assignee, 'research-bot');
  assert.equal(timer.pending.size, 1, 'any successful id schedules the 400ms dispatch nudge');
  assert(timer.run());
  await Bun.sleep(0);
  assert.equal(timer.pending.size, 0);

  // Reproducible partial failure #2: t_b2c3d4e5 is a todo child of a review parent, so
  // bulk status ready is refused while t_d4e5f6a7 moves scheduled -> ready.
  const readyMove = await api.bulkTasks(['t_d4e5f6a7', 't_b2c3d4e5'], { status: 'ready' });
  assert.deepEqual(readyMove.okIds, ['t_d4e5f6a7']);
  assert.deepEqual(readyMove.failed, [{ id: 't_b2c3d4e5', reason: "transition to 'ready' refused" }]);
  assert.equal((await api.fetchTask('t_d4e5f6a7')).task.status, 'ready');
  assert.equal((await api.fetchTask('t_b2c3d4e5')).task.status, 'todo');
  assert(timer.run());
  await Bun.sleep(0);

  // reclaim_first: true releases the running claim before reassigning.
  const reclaimed = await api.bulkTasks(['t_f6a7b8c9'], { assignee: 'default', reclaimFirst: true });
  assert.equal(reclaimed.okCount, 1);
  const runningAfter = await api.fetchTask('t_f6a7b8c9');
  assert.equal(runningAfter.task.status, 'ready');
  assert.equal(runningAfter.task.assignee, 'default');
  assert(timer.run());
  await Bun.sleep(0);

  // Bulk archive applies per id; already-archived refuses; unknown task reports not found.
  const archived = await api.bulkTasks(['t_a1b2c3d4', 't_missing'], { archive: true });
  assert.deepEqual(archived.okIds, ['t_a1b2c3d4']);
  assert.deepEqual(archived.failed, [{ id: 't_missing', reason: 'not found' }]);
  assert.equal((await api.fetchTask('t_a1b2c3d4')).task.status, 'archived');
  const archivedAgain = await api.bulkTasks(['t_a1b2c3d4'], { archive: true });
  assert.deepEqual(archivedAgain.failed, [{ id: 't_a1b2c3d4', reason: 'archive refused' }]);
  assert(timer.run());
  await Bun.sleep(0);

  // Bulk status done enforces completion evidence per id.
  const doneDenied = await api.bulkTasks(['t_e5f6a7b8'], { status: 'done' });
  assert.equal(doneDenied.okCount, 0);
  assert.match(doneDenied.failed[0]?.reason ?? '', /has no result or summary evidence/);
  const doneOk = await api.bulkTasks(['t_e5f6a7b8'], { status: 'done', result: '配信しました' });
  assert.equal(doneOk.okCount, 1);
  const doneTask = await api.fetchTask('t_e5f6a7b8');
  assert.equal(doneTask.task.status, 'done');
  assert.equal(doneTask.task.result, '配信しました');
  assert(timer.run());
  await Bun.sleep(0);

  // Reproducible partial failure #3: overrides on the archived seeded task
  // t_d0e1f2a3 fail while priority still applies; the active sibling succeeds.
  // The last failing override (reasoning after model) owns the per-id error, like the server.
  const overrides = await api.bulkTasks(['t_e5f6a7b8', 't_d0e1f2a3'], {
    priority: 4, modelOverride: 'Luna Plus', providerOverride: 'moon-demo', reasoningEffort: 'high',
  });
  assert.deepEqual(overrides.okIds, ['t_e5f6a7b8']);
  assert.deepEqual(overrides.failed, [
    { id: 't_d0e1f2a3', reason: 'cannot set reasoning effort on archived task t_d0e1f2a3' },
  ]);
  const overridden = (await api.fetchTask('t_e5f6a7b8')).task;
  assert.equal(overridden.priority, 4);
  assert.equal(overridden.model_override, 'Luna Plus');
  assert.equal(overridden.provider_override, 'moon-demo');
  assert.equal(overridden.reasoning_effort, 'high');
  const archivedOverridden = (await api.fetchTask('t_d0e1f2a3')).task;
  assert.equal(archivedOverridden.priority, 4);
  assert.equal(archivedOverridden.model_override, null);
  assert.equal(archivedOverridden.reasoning_effort, null);

  // Clear overrides + unassign via the same bulk call.
  const cleared = await api.bulkTasks(['t_e5f6a7b8'], {
    assignee: null, modelOverride: null, reasoningEffort: null,
  });
  assert.equal(cleared.okCount, 1);
  const clearedTask = (await api.fetchTask('t_e5f6a7b8')).task;
  assert.equal(clearedTask.assignee, null);
  assert.equal(clearedTask.model_override, null);
  assert.equal(clearedTask.provider_override, null);
  assert.equal(clearedTask.reasoning_effort, null);
  assert(timer.run());
  await Bun.sleep(0);

  // Running/unknown status are per-id errors, not HTTP errors, and all-failed batches never nudge.
  assert.deepEqual((await api.bulkTasks(['t_e5f6a7b8'], { status: 'running' })).failed, [{
    id: 't_e5f6a7b8', reason: "Cannot set status to 'running' directly; use the dispatcher/claim path",
  }]);
  assert.deepEqual((await api.bulkTasks(['t_e5f6a7b8'], { status: 'bogus' })).failed, [{
    id: 't_e5f6a7b8', reason: "unknown status 'bogus'",
  }]);
  assert.equal(timer.pending.size, 0, 'all-failed batches never nudge');

  // All-failed batch returns structured results without scheduling a nudge.
  const allFailed = await api.bulkTasks(['t_missing', 't_d0e1f2a3'], { modelOverride: 'Luna Plus' });
  assert.equal(allFailed.okCount, 0);
  assert.equal(allFailed.failedCount, 2);
  assert.deepEqual(allFailed.failed.map((f) => f.id), ['t_missing', 't_d0e1f2a3']);
  assert.equal(timer.pending.size, 0, 'no ok id -> no dispatch nudge');

  // Client-side empty ids + raw server validation.
  await assert.rejects(api.bulkTasks([]), isRequestError(400, /対象タスクを選択/));
  assert.throws(() => raw('/api/plugins/kanban/tasks/bulk', {
    method: 'POST', body: JSON.stringify({ ids: [] }),
  }), isRawHttpError(400, /ids is required/));
  assert.throws(() => raw('/api/plugins/kanban/tasks/bulk', {
    method: 'POST', body: JSON.stringify({}),
  }), isRawHttpError(422));
  assert.throws(() => raw('/api/plugins/kanban/tasks/bulk?board=default', {
    method: 'POST', body: JSON.stringify({ ids: ['t_e5f6a7b8'], status: 7 }),
  }), isRawHttpError(422));

  client.stopDemo();
}

// ---------------------------------------------------------------- home channels / subscriptions

{
  const { api, client, raw } = await fresh('default');
  const libApi = createKanbanApi(client, { board: 'library' });

  const channels = await api.fetchHomeChannels();
  assert.deepEqual(channels.map((c) => c.platform), ['discord', 'telegram']);
  assert(channels.every((c) => c.subscribed === false));
  assert.deepEqual(channels.find((c) => c.platform === 'telegram'), {
    platform: 'telegram', chat_id: 'demo-telegram-1001', thread_id: '', name: '月面基地チャット', subscribed: false,
  });
  assert.deepEqual(channels.find((c) => c.platform === 'discord'), {
    platform: 'discord', chat_id: 'demo-discord-2002', thread_id: 'demo-thread-42', name: '図書館スタッフ', subscribed: false,
  });

  // Seeded subscription: running task t_f6a7b8c9 is subscribed to telegram.
  assert.deepEqual((await api.fetchHomeChannels({ taskId: 't_f6a7b8c9' })).map((c) => [c.platform, c.subscribed]), [
    ['discord', false], ['telegram', true],
  ]);
  assert((await api.fetchHomeChannels({ taskId: 't_e5f6a7b8' })).every((c) => !c.subscribed));
  // Unknown task id is a 200 with every subscribed false (server does not require the task).
  assert((await api.fetchHomeChannels({ taskId: 't_missing' })).every((c) => !c.subscribed));

  // Subscribe/unsubscribe on the default board; idempotent, returned home_channel info has no subscribed.
  const sub = await api.subscribeHomeChannel('t_e5f6a7b8', 'discord');
  assert.deepEqual(sub, {
    ok: true, task_id: 't_e5f6a7b8',
    home_channel: { platform: 'discord', chat_id: 'demo-discord-2002', thread_id: 'demo-thread-42', name: '図書館スタッフ' },
  });
  assert.equal((await api.fetchHomeChannels({ taskId: 't_e5f6a7b8' })).find((c) => c.platform === 'discord')?.subscribed, true);
  assert.deepEqual(await api.subscribeHomeChannel('t_e5f6a7b8', 'discord'), sub, 'idempotent');
  const unsub = await api.unsubscribeHomeChannel('t_e5f6a7b8', 'discord');
  assert.equal(unsub.ok, true);
  assert.equal((await api.fetchHomeChannels({ taskId: 't_e5f6a7b8' })).find((c) => c.platform === 'discord')?.subscribed, false);
  assert.equal((await api.unsubscribeHomeChannel('t_e5f6a7b8', 'discord')).ok, true, 'removing absent sub is idempotent');
  assert.equal((await api.unsubscribeHomeChannel('t_missing', 'discord')).ok, true, 'server does not require task on unsubscribe');

  // Subscriptions are per board: subscribe a library task, default board still sees false.
  const libSub = await libApi.subscribeHomeChannel('t_1a2b3c4d', 'telegram');
  assert.equal(libSub.home_channel.chat_id, 'demo-telegram-1001');
  assert.equal((await libApi.fetchHomeChannels({ taskId: 't_1a2b3c4d' })).find((c) => c.platform === 'telegram')?.subscribed, true);
  assert((await api.fetchHomeChannels({ taskId: 't_1a2b3c4d' })).every((c) => !c.subscribed));

  // Deleting a task drops its subscriptions.
  await api.subscribeHomeChannel('t_e5f6a7b8', 'telegram');
  assert.equal((await api.fetchHomeChannels({ taskId: 't_e5f6a7b8' })).find((c) => c.platform === 'telegram')?.subscribed, true);
  await api.deleteTask('t_e5f6a7b8');
  assert.equal((await api.fetchHomeChannels({ taskId: 't_e5f6a7b8' })).find((c) => c.platform === 'telegram')?.subscribed, false);

  // Errors: missing platform home / missing task / archived board.
  await assert.rejects(api.subscribeHomeChannel('t_f6a7b8c9', 'signal'), (e: unknown) =>
    isRequestError(404, /通知先のホームチャネルが設定されていません（signal）/, /No home channel configured for platform 'signal'/)(e));
  await assert.rejects(api.unsubscribeHomeChannel('t_f6a7b8c9', 'signal'), isRequestError(404, /通知先のホームチャネル/));
  await assert.rejects(api.subscribeHomeChannel('t_missing', 'discord'),
    isRequestError(404, /タスクが見つかりません（t_missing）/, /task t_missing not found/));
  await api.deleteBoard('library');
  await assert.rejects(createKanbanApi(client, { board: 'library' }).fetchHomeChannels({ taskId: 't_1a2b3c4d' }),
    isRequestError(404, /board|ボード/, /board 'library' is archived/));
  // Without task_id, GET /home-channels ignores the board query (server opens no board DB).
  assert.equal((await createKanbanApi(client, { board: 'library' }).fetchHomeChannels()).length, 2);

  assert.throws(() => raw('/api/plugins/kanban/config', { method: 'POST' }), isRawHttpError(405));
  assert.throws(() => raw('/api/plugins/kanban/stats', { method: 'POST' }), isRawHttpError(405));
  assert.throws(() => raw('/api/plugins/kanban/home-channels', { method: 'POST' }), isRawHttpError(405));
  client.stopDemo();
}

// ---------------------------------------------------------------- stats

{
  const { api, client } = await fresh('default');
  const stats = await api.fetchStats();
  assert.deepEqual(stats.by_status, {
    triage: 1, todo: 1, scheduled: 1, ready: 1, running: 1, blocked: 1, review: 1, done: 1,
  });
  assert.deepEqual(stats.by_assignee, {
    default: { review: 1, blocked: 1 },
    'research-bot': { todo: 1, running: 1 },
    'daily-helper': { scheduled: 1, ready: 1, done: 1 },
  });
  assert.equal(stats.now, Math.floor(stats.now));
  assert.ok((stats.oldest_ready_age_seconds ?? 0) >= 3590 && (stats.oldest_ready_age_seconds ?? 0) <= 3700);

  const libApi = createKanbanApi(client, { board: 'library' });
  const libStats = await libApi.fetchStats();
  assert.deepEqual(libStats.by_status, { ready: 1, blocked: 1, scheduled: 1, done: 1 });
  assert.deepEqual(libStats.by_assignee, {
    default: { ready: 1, scheduled: 1, done: 1 }, 'daily-helper': { blocked: 1 },
  });
  assert.ok((libStats.oldest_ready_age_seconds ?? 0) >= 5390 && (libStats.oldest_ready_age_seconds ?? 0) <= 5500);

  // Stats are computed live: archiving excludes the task, completing ready clears oldest age.
  await api.patchTask('t_a1b2c3d4', { status: 'archived' });
  await api.bulkTasks(['t_e5f6a7b8'], { status: 'done' }); // no evidence -> stays ready
  const afterArchive = await api.fetchStats();
  assert.equal(afterArchive.by_status.triage, undefined);
  assert.equal(afterArchive.by_status.archived, undefined);
  await api.bulkTasks(['t_e5f6a7b8'], { status: 'done', result: '配信済み' });
  const afterDone = await api.fetchStats();
  assert.equal(afterDone.by_status.ready, undefined);
  assert.equal(afterDone.by_status.done, 2);
  assert.equal(afterDone.oldest_ready_age_seconds, null);
  assert.equal(afterDone.by_assignee['daily-helper']?.done, 2);
  assert.equal(afterDone.by_assignee['daily-helper']?.ready, undefined);
  client.stopDemo();
}

// ---------------------------------------------------------------- decompose routing honours saved orchestration

{
  const { api, client } = await fresh('default');
  await api.saveOrchestration({
    orchestrator_profile: 'research-bot', default_assignee: 'daily-helper', auto_promote_children: false,
  });
  const root = await api.createTask({ title: '分解テスト', stage: 'triage', assignee: 'default' });
  const res = await api.decomposeTask(root.task.id);
  assert.equal(res.ok, true);
  assert.equal(res.child_ids.length, 3);
  const rootAfter = await api.fetchTask(root.task.id);
  assert.equal(rootAfter.task.status, 'todo');
  assert.equal(rootAfter.task.assignee, 'research-bot', 'root is assigned to orchestrator_profile');
  assert.deepEqual(rootAfter.events.at(-1)?.payload, {
    child_ids: res.child_ids, root_assignee: 'research-bot',
  });
  for (const id of res.child_ids) {
    const child = await api.fetchTask(id);
    assert.equal(child.task.assignee, 'daily-helper', 'children honour default_assignee');
    assert.equal(child.task.status, 'todo', 'auto_promote_children=false leaves children in todo');
  }

  // Unset profiles fall back to the root assignee before the active profile;
  // auto_promote_children=true promotes the first child to ready.
  await api.saveOrchestration({
    orchestrator_profile: '', default_assignee: '', auto_promote_children: true,
  });
  const root2 = await api.createTask({ title: '分解テスト2', stage: 'triage', assignee: 'research-bot' });
  const res2 = await api.decomposeTask(root2.task.id);
  assert.equal(res2.ok, true);
  const root2After = await api.fetchTask(root2.task.id);
  assert.equal(root2After.task.assignee, 'research-bot');
  const child0 = await api.fetchTask(res2.child_ids[0]!);
  const child1 = await api.fetchTask(res2.child_ids[1]!);
  assert.equal(child0.task.assignee, 'research-bot');
  assert.equal(child0.task.status, 'ready', 'auto_promote_children=true promotes a parentless child');
  assert.equal(child1.task.status, 'todo');
  client.stopDemo();
}

// ---------------------------------------------------------------- project-linked board task workspaces

{
  const { client, api } = await fresh('default');
  const libraryApi = createKanbanApi(client, { board: 'library' });

  const dirTask = await libraryApi.createTask({ title: '図書館の dir 作業', stage: 'todo', workspaceKind: 'dir' });
  assert.equal(dirTask.task.workspace_kind, 'dir');
  assert.equal(dirTask.task.project_id, 'demo-library', 'inherits the board project when workspace_path is omitted');
  assert.equal(dirTask.task.workspace_path, '/demo/projects/library', 'inherits the board default_workdir');
  const dirDetail = await libraryApi.fetchTask(dirTask.task.id);
  const dirCreated = dirDetail.events.find((e) => e.kind === 'created');
  assert.equal(dirCreated?.payload?.project_id, 'demo-library');
  assert.equal(dirCreated?.payload?.workspace_kind, 'dir');
  assert.equal(dirCreated?.payload?.workspace_path, '/demo/projects/library');

  const worktreeTask = await libraryApi.createTask({ title: '図書館の worktree 作業', stage: 'todo', workspaceKind: 'worktree' });
  assert.equal(worktreeTask.task.workspace_kind, 'worktree');
  assert.equal(worktreeTask.task.project_id, 'demo-library');
  assert.equal(worktreeTask.task.workspace_path, `/demo/projects/library/.worktrees/${worktreeTask.task.id}`);

  const omittedKind = await libraryApi.createTask({ title: '図書館の既定作業', stage: 'todo' });
  assert.equal(omittedKind.task.workspace_kind, 'worktree', 'omitted kind inherits project and becomes a worktree');
  assert.equal(omittedKind.task.project_id, 'demo-library');
  assert.equal(omittedKind.task.workspace_path, `/demo/projects/library/.worktrees/${omittedKind.task.id}`);

  const explicitPath = await libraryApi.createTask({
    title: '明示パス', stage: 'todo', workspaceKind: 'dir', workspacePath: '/demo/custom/path',
  });
  assert.equal(explicitPath.task.workspace_path, '/demo/custom/path');
  assert.equal(explicitPath.task.project_id, 'demo-library');

  const scratch = await libraryApi.createTask({ title: '明示スクラッチ', stage: 'todo', workspaceKind: 'scratch' });
  assert.equal(scratch.task.workspace_kind, 'scratch');
  assert.equal(scratch.task.project_id, null);
  assert.equal(scratch.task.workspace_path, null);

  const defaultDir = await api.createTask({ title: '既定ボードの dir', stage: 'todo', workspaceKind: 'dir' });
  assert.equal(defaultDir.task.workspace_kind, 'dir');
  assert.equal(defaultDir.task.project_id, null);
  assert.equal(defaultDir.task.workspace_path, null);
  client.stopDemo();
}

console.log('kanban phase4 demo: board CRUD, bulk partial failures, orchestration/profiles, config/home/stats OK');
