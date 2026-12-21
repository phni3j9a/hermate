// bun poc/test-kanban-demo.ts — offline demo Kanban end to end through HermesClient +
// createKanbanApi + raw DemoBackend.http(): boards, workflow, sample cards, create/patch,
// transition gates (409 details), archive/delete and dispatch. No network.
import assert from 'node:assert/strict';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import {
  createKanbanApi, KanbanConflict, KanbanLinkError, KanbanRequestError, mintKanbanPluginTicket,
  type KanbanTimer,
} from '../src/hermes/kanban/kanban-api';
import { createKanbanEvents } from '../src/hermes/kanban/kanban-events';
import { fallbackWorkflow } from '../src/hermes/kanban/workflow';
import { buildScheduleBlockReason, parseScheduledMarker } from '../src/hermes/kanban/schedule';
import type { KanbanTask } from '../src/hermes/kanban/types';

const timer: KanbanTimer = { set: () => 1, clear: () => {} };
const storage = { load: async () => null, save: async () => {}, clear: async () => {} };

const client = new HermesClient({ storage });
await client.startDemo(new DemoBackend());
const api = createKanbanApi(client, { board: 'default', timer });
const libraryApi = createKanbanApi(client, { board: 'library', timer });
const rawBackend = new DemoBackend();
const raw = (path: string, init?: RequestInit) => rawBackend.http(path, init);
const isStatus = (status: number, detail?: RegExp) => (e: unknown) => {
  assert(e instanceof KanbanRequestError, String(e));
  assert.equal(e.kind, 'request');
  assert.equal(e.status, status);
  if (detail) assert.match(e.detail ?? '', detail);
  return true;
};

const allTasks = (columns: { name: string; tasks: KanbanTask[] }[]) => columns.flatMap((c) => c.tasks);
const findCard = (columns: { name: string; tasks: KanbanTask[] }[], id: string) =>
  allTasks(columns).find((t) => t.id === id);

// ---------------------------------------------------------------- boards, workflow, profiles, projects

const boards = await api.fetchBoards();
assert.equal(boards.current, 'default');
assert.deepEqual(boards.boards.map((b) => b.slug), ['default', 'library']);
const defaultMeta = boards.boards.find((b) => b.slug === 'default')!;
assert.equal(defaultMeta.name, '月面基地');
assert.equal(defaultMeta.is_current, true);
assert.equal(defaultMeta.total, 8, 'archived cards are not counted in total');
assert.deepEqual(defaultMeta.counts, {
  triage: 1, todo: 1, scheduled: 1, ready: 1, running: 1, blocked: 1, review: 1, done: 1, archived: 1,
});
assert.equal(defaultMeta.default_workspace_kind, 'scratch');
assert.equal(boards.boards.find((b) => b.slug === 'library')?.is_current, false);
assert.equal(boards.boards.find((b) => b.slug === 'library')?.total, 4);

assert.deepEqual(await api.fetchWorkflow(), fallbackWorkflow());

const profiles = await api.fetchProfiles();
assert.deepEqual(profiles.map((p) => p.name), ['default', 'research-bot', 'daily-helper']);
assert.equal(profiles[0]?.is_default, true);
assert.match(profiles[0]?.description ?? '', /月面図書館/);
assert.equal(profiles[1]?.model, 'Luna Mini');

const assignees = await api.fetchAssignees();
assert.deepEqual(assignees.map((a) => a.name), ['daily-helper', 'default', 'research-bot']);
assert(assignees.every((a) => a.on_disk));
assert.equal(assignees.find((a) => a.name === 'research-bot')?.counts.running, 1);

const projects = await api.fetchProjects();
assert.deepEqual(projects.map((p) => p.id), ['demo-library', 'demo-observatory']);
assert.equal(projects[0]?.slug, 'library');
const agentProjects = await api.fetchProjects({ allAgents: true });
assert.deepEqual(agentProjects, [
  { id: 'demo-library', name: '月面図書館', profile: 'default' },
  { id: 'demo-observatory', name: '月面観測所', profile: 'research-bot' },
]);
const providers = await api.fetchModelOptions();
assert.equal(providers.length, 3);
assert.deepEqual(providers[0], { slug: 'moon-demo', label: '月面デモ', models: ['Luna Mini', 'Luna Plus'] });

const orchestration = await api.fetchOrchestration();
assert.equal(orchestration.resolved_default_assignee, 'default');
assert.equal(orchestration.resolved_orchestrator_profile, 'default');
assert.equal(orchestration.active_profile, 'default');
assert.equal(orchestration.auto_decompose, true);
assert.equal(orchestration.auto_promote_children, true);

// ---------------------------------------------------------------- board snapshot

const board = await api.fetchBoard();
assert.deepEqual(board.columns.map((c) => c.name),
  ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done']);
for (const column of board.columns) assert.equal(column.tasks.length, 1, `${column.name} has a sample card`);
assert(board.tenants.includes('基地') && board.tenants.includes('図書館') && board.tenants.includes('観測所'));
assert.deepEqual(board.assignees, ['daily-helper', 'default', 'research-bot']);
assert(board.now > 0 && board.latest_event_id > 0);

const triageCard = board.columns.find((c) => c.name === 'triage')!.tasks[0]!;
assert.equal(triageCard.status, 'triage');
assert.equal(triageCard.assignee, null);
assert.match(triageCard.body ?? '', /読み聞かせ会/);
assert.equal(triageCard.comment_count, 1);

const readyCard = board.columns.find((c) => c.name === 'ready')!.tasks[0]!;
assert.equal(readyCard.assignee, 'daily-helper');
assert.equal(readyCard.priority, 2);
assert.equal(readyCard.comment_count, 2);
assert.equal(readyCard.attachment_count, 1, 'demo fills the additive attachment count');
assert.deepEqual(readyCard.link_counts, { parents: 1, children: 0 });
assert.deepEqual(readyCard.progress, null);
assert.deepEqual(readyCard.progress, null);
assert.equal(readyCard.latest_summary, null);
assert(readyCard.age?.created_age_seconds != null);

const reviewCard = board.columns.find((c) => c.name === 'review')!.tasks[0]!;
assert.equal(reviewCard.id, 't_c3d4e5f6');
assert.deepEqual(reviewCard.progress, { done: 0, total: 1 });
assert.deepEqual(reviewCard.link_counts, { parents: 0, children: 1 });
assert.equal(reviewCard.assignee, 'default');
assert.match(reviewCard.latest_summary ?? '', /最終確認をお願いします/);
assert.equal(reviewCard.attachment_count, 1);

const todoCard = board.columns.find((c) => c.name === 'todo')!.tasks[0]!;
assert.equal(todoCard.id, 't_b2c3d4e5');
assert.deepEqual(todoCard.link_counts, { parents: 1, children: 0 });
assert.equal(todoCard.assignee, 'research-bot');

const runningCard = board.columns.find((c) => c.name === 'running')!.tasks[0]!;
assert.equal(runningCard.worker_pid, 4821);
assert.equal(runningCard.claim_lock, 'demo-host:4821');
assert.equal(runningCard.current_run_started_at, runningCard.started_at);
assert.equal(runningCard.last_heartbeat_at != null, true);
assert.equal(runningCard.latest_summary, null);

const blockedCard = board.columns.find((c) => c.name === 'blocked')!.tasks[0]!;
assert.equal(blockedCard.block_kind, 'needs_input');
assert.equal(blockedCard.block_recurrences, 1);
assert.match(blockedCard.latest_summary ?? '', /月面ホールの貸出時間/);
assert.equal(blockedCard.attachment_count, 0);

const scheduledCard = board.columns.find((c) => c.name === 'scheduled')!.tasks[0]!;
assert.equal(scheduledCard.id, 't_d4e5f6a7');
assert(scheduledCard.scheduled_until != null && scheduledCard.scheduled_until > board.now);

const doneCard = board.columns.find((c) => c.name === 'done')!.tasks[0]!;
assert.equal(doneCard.assignee, 'daily-helper');
assert.equal(doneCard.result, '第12号を基地のチャットと朝のたよりに配信しました。');
assert.deepEqual(doneCard.link_counts, { parents: 0, children: 1 });
assert.deepEqual(doneCard.progress, { done: 0, total: 1 });
assert.equal(doneCard.comment_count, 2);
assert.equal(doneCard.attachment_count, 1);

// include_archived adds the 9th column and the archived card; false hides it.
assert(!allTasks(board.columns).some((t) => t.id === 't_d0e1f2a3'));
const withArchived = await api.fetchBoard({ includeArchived: true });
assert.deepEqual(withArchived.columns.map((c) => c.name), [
  'triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'archived',
]);
assert.equal(withArchived.columns.at(-1)?.tasks[0]?.id, 't_d0e1f2a3');
assert.equal(withArchived.columns.at(-1)?.tasks[0]?.title, '先月の蔵書点検メモ');

// Tenant filter applies to board tasks.
const libraryTenant = await api.fetchBoard({ tenant: '図書館' });
assert(allTasks(libraryTenant.columns).every((t) => t.tenant === '図書館'));
assert.equal(libraryTenant.columns.find((c) => c.name === 'triage')?.tasks.length, 1);
assert.equal(libraryTenant.columns.find((c) => c.name === 'ready')?.tasks.length, 1);
assert.equal(libraryTenant.columns.find((c) => c.name === 'done')?.tasks.length, 0);

// Second board has its own tasks; board param is case-insensitive and validated.
const libraryBoard = await libraryApi.fetchBoard();
assert.deepEqual(libraryBoard.columns.map((c) => c.name),
  ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done']);
assert.equal(libraryBoard.columns.find((c) => c.name === 'ready')?.tasks[0]?.title, '絵本コーナーの展示案内');
assert.equal(libraryBoard.columns.find((c) => c.name === 'blocked')?.tasks[0]?.title, '読み聞かせ会の申込フォーム確認');
assert.equal(libraryBoard.columns.find((c) => c.name === 'scheduled')?.tasks[0]?.title, '夜の読み聞かせ会リハーサル');
assert.equal(libraryBoard.columns.find((c) => c.name === 'done')?.tasks[0]?.title, '蔵書点検の棚卸し');
assert.equal(allTasks(libraryBoard.columns).some((t) => t.id === 't_a1b2c3d4'), false);
{
  const upper = createKanbanApi(client, { board: 'DEFAULT', timer });
  const same = await upper.fetchBoard();
  assert.equal(findCard(same.columns, 't_a1b2c3d4')?.status, 'triage');
  const invalid = createKanbanApi(client, { board: 'bad slug', timer });
  await assert.rejects(invalid.fetchBoard(), isStatus(400, /invalid board slug/));
  const missing = createKanbanApi(client, { board: 'nope', timer });
  await assert.rejects(missing.fetchBoard(), isStatus(404, /board 'nope' does not exist/));
  upper.dispose(); invalid.dispose(); missing.dispose();
}

// ---------------------------------------------------------------- task detail

const reviewDetail = await api.fetchTask('t_c3d4e5f6');
assert.equal(reviewDetail.task.id, 't_c3d4e5f6');
assert.match(reviewDetail.task.latest_summary ?? '', /観測記録をまとめました/);
assert.equal(reviewDetail.comments.length, 1);
assert.match(reviewDetail.comments[0]!.body, /三日月の幅/);
assert.equal(reviewDetail.attachments.length, 1);
assert.equal(reviewDetail.attachments[0]!.filename, '観測記録.md');
assert.equal(reviewDetail.attachments[0]!.content_type, 'text/markdown');
assert.equal(reviewDetail.attachments[0]!.stored_path, '/demo/attachments/t_c3d4e5f6/観測記録.md');
assert.deepEqual(reviewDetail.links, { parents: [], children: ['t_b2c3d4e5'] });
assert.deepEqual(reviewDetail.link_tasks, [{ id: 't_b2c3d4e5', title: '観測記録の公開用まとめ', status: 'todo' }]);
assert.deepEqual(reviewDetail.child_results?.map((c) => [c.id, c.status]), [['t_b2c3d4e5', 'todo']]);
assert.equal(reviewDetail.events.some((e) => e.kind === 'review_requested'), true);
assert.deepEqual(reviewDetail.runs.map((r) => [r.outcome, r.summary]),
  [['review_requested', '観測記録をまとめました。最終確認をお願いします。']]);

const runningDetail = await api.fetchTask('t_f6a7b8c9');
assert.equal(runningDetail.runs.length, 1);
assert.equal(runningDetail.runs[0]!.status, 'running');
assert.equal(runningDetail.runs[0]!.ended_at, null);
assert.equal(runningDetail.runs[0]!.worker_pid, 4821);
assert.equal(runningDetail.task.current_run_started_at, runningDetail.runs[0]!.started_at);

const blockedDetail = await api.fetchTask('t_a7b8c9d0');
const blockedEvent = blockedDetail.events.find((e) => e.kind === 'blocked');
assert.match(String(blockedEvent?.payload?.reason ?? ''), /月面ホールの貸出時間/);
const scheduledDetail = await api.fetchTask('t_d4e5f6a7');
const scheduledEvent = scheduledDetail.events.find((e) => e.kind === 'scheduled');
assert.equal(parseScheduledMarker(String(scheduledEvent?.payload?.reason ?? '')).deadline,
  scheduledDetail.task.scheduled_until! * 1000);
await assert.rejects(api.fetchTask('t_missing'), isStatus(404, /task t_missing not found/));

// ---------------------------------------------------------------- create: triage, idempotency, advanced, follow-up

{
  const triage = await api.createTask({ title: '  昼の読み聞かせ会のちらし  ', stage: 'triage', idempotencyKey: 'demo-idem-1' });
  assert.equal(triage.task.status, 'triage');
  assert.equal(triage.created.status, 'triage');
  assert.equal(triage.error, undefined);
  assert.equal(triage.task.title, '昼の読み聞かせ会のちらし');
  assert.equal(triage.task.body, null);
  assert.equal(triage.task.priority, 0);
  assert.equal(triage.task.workspace_kind, 'scratch');
  assert.equal(triage.task.idempotency_key, 'demo-idem-1');
  assert.equal(triage.task.goal_mode, false);
  assert.equal(triage.task.skills, null);
  assert.equal(triage.task.attachment_count, 0);
  const before = allTasks((await api.fetchBoard()).columns).length;
  const again = await api.createTask({ title: '別の題名でも同じキー', stage: 'triage', idempotencyKey: 'demo-idem-1' });
  assert.equal(again.task.id, triage.task.id, 'idempotency_key returns the existing card');
  assert.equal(allTasks((await api.fetchBoard()).columns).length, before);
  const detail = await api.fetchTask(triage.task.id);
  assert.equal(detail.events.filter((e) => e.kind === 'created').length, 1);
}

let advancedId = '';
{
  const result = await api.createTask({
    title: '  月面ホールの椅子並べ  ', body: ' 星見会の前に椅子を 20 脚並べる。 ', assignee: 'daily-helper',
    tenant: '基地', priority: 2, stage: 'todo', idempotencyKey: 'demo-adv-1',
    skills: [' demo-notes ', 'star-map'], goalMode: true, goalMaxTurns: 4, maxRuntimeSeconds: 1800,
    modelOverride: 'Luna Plus', providerOverride: 'moon-demo', reasoningEffort: 'high',
    workspaceKind: 'dir', workspacePath: '/demo/worktrees/hall', projectId: 'demo-library',
  });
  advancedId = result.task.id;
  assert.equal(result.created.status, 'ready', 'POST creates ready; follow-up moves to todo');
  assert.equal(result.task.status, 'todo');
  assert.equal(result.task.title, '月面ホールの椅子並べ');
  assert.equal(result.task.body, '星見会の前に椅子を 20 脚並べる。');
  assert.equal(result.task.assignee, 'daily-helper');
  assert.equal(result.task.tenant, '基地');
  assert.equal(result.task.priority, 2);
  assert.deepEqual(result.task.skills, ['demo-notes', 'star-map']);
  assert.equal(result.task.goal_mode, true);
  assert.equal(result.task.goal_max_turns, 4);
  assert.equal(result.task.max_runtime_seconds, 1800);
  assert.equal(result.task.model_override, 'Luna Plus');
  assert.equal(result.task.provider_override, 'moon-demo');
  assert.equal(result.task.reasoning_effort, 'high');
  assert.equal(result.task.workspace_kind, 'dir');
  assert.equal(result.task.workspace_path, '/demo/worktrees/hall');
  assert.equal(result.task.project_id, 'demo-library');
  assert.equal(result.task.idempotency_key, 'demo-adv-1');
  const detail = await api.fetchTask(advancedId);
  const statusEvent = detail.events.find((e) => e.kind === 'status');
  assert.deepEqual(statusEvent?.payload, { status: 'todo', requested_status: 'todo' });
}

{
  // Scheduled destination carries status + SCHEDULED_UNTIL through the follow-up PATCH.
  const when = new Date(2026, 9, 14, 9, 30, 0, 0);
  const result = await api.createTask({ title: '朝の点検リマインダー', stage: 'scheduled', scheduledUntil: when });
  assert.equal(result.task.status, 'scheduled');
  assert.equal(result.task.scheduled_until, Math.floor(when.getTime() / 1000));
  const detail = await api.fetchTask(result.task.id);
  const event = detail.events.find((e) => e.kind === 'scheduled');
  assert.equal(event?.payload?.reason, buildScheduleBlockReason(when));
  assert.equal(event?.payload?.scheduled_until, Math.floor(when.getTime() / 1000));
}

{
  // Blocked destination includes the reason; later blocked transitions record it in events.
  const result = await api.createTask({ title: '会場の鍵の受け取り', stage: 'blocked', blockReason: '当番の確認待ち' });
  assert.equal(result.task.status, 'blocked');
  const detail = await api.fetchTask(result.task.id);
  const event = detail.events.find((e) => e.kind === 'blocked');
  assert.equal(event?.payload?.reason, '当番の確認待ち');
  assert.equal(event?.payload?.kind, null);
  assert.equal(detail.task.block_recurrences, 1);
}

{
  // Created card stays available when the follow-up PATCH is refused (done needs evidence).
  const result = await api.createTask({ title: '配布物の確認', stage: 'done' });
  assert.equal(result.created.status, 'ready');
  assert.equal(result.task.status, 'ready');
  assert.equal(result.pendingStatus, 'done');
  assert(result.error instanceof KanbanRequestError);
  assert.equal(result.error?.status, 400);
  assert.match(result.error?.detail ?? '', /has no result or summary evidence/);
  assert.equal((await api.fetchTask(result.task.id)).task.status, 'ready');
}

// Parent/child creation: open parent parks the child in todo and links it.
let parentId = '';
let childId = '';
{
  const parent = await api.createTask({ title: '観測メモの清書', stage: 'ready' });
  parentId = parent.task.id;
  const child = await api.createTask({ title: '観測メモの掲示', stage: 'ready', parents: [parentId] });
  childId = child.task.id;
  assert.equal(child.task.status, 'todo', 'open parents keep a new card in todo');
  assert.deepEqual(child.task.link_counts, { parents: 1, children: 0 });
  const parentCard = findCard((await api.fetchBoard()).columns, parentId);
  assert.deepEqual(parentCard?.progress, { done: 0, total: 1 });
  assert.deepEqual(parentCard?.link_counts, { parents: 0, children: 1 });
  const detail = await api.fetchTask(childId);
  assert.deepEqual(detail.links, { parents: [parentId], children: [] });
  assert.deepEqual(detail.link_tasks, [{ id: parentId, title: '観測メモの清書', status: 'ready' }]);
  // Unknown parent -> 400.
  await assert.rejects(api.createTask({ title: 'だめ', parents: ['t_nope'] }), isStatus(400, /unknown parent task\(s\): t_nope/));
  // Ready with open parent is refused with actionable blocker details.
  await assert.rejects(api.patchTask(childId, { status: 'ready' }), (e: unknown) => {
    assert(e instanceof KanbanConflict);
    assert.equal(e.conflict.reason, 'parents');
    assert.equal(e.conflict.target, 'ready');
    assert.deepEqual(e.blockers, [{ title: '観測メモの清書', id: parentId, status: 'ready' }]);
    assert.match(e.detail ?? '', /blocked by parent\(s\) not done/);
    return true;
  });
  await assert.rejects(api.patchTask(childId, { status: 'done', summary: 'x' }), (e: unknown) => {
    assert(e instanceof KanbanConflict);
    assert.equal(e.conflict.reason, 'unsatisfied-parents');
    assert.equal(e.conflict.target, 'done');
    assert.deepEqual(e.blockers, [{ id: parentId, status: 'ready' }]);
    return true;
  });
  // Completing the parent promotes the child from todo to ready.
  await api.patchTask(parentId, { status: 'done', summary: '清書が終わりました' });
  assert.equal((await api.fetchTask(childId)).task.status, 'ready');
  assert.deepEqual(findCard((await api.fetchBoard()).columns, parentId)?.progress, { done: 0, total: 1 });
  // Deleting the child clears the parent's progress rollup.
  await api.deleteTask(childId);
  assert.equal(findCard((await api.fetchBoard()).columns, parentId)?.progress, null);
  await assert.rejects(api.fetchTask(childId), isStatus(404));
}

// ---------------------------------------------------------------- patch fields and transitions

let editId = '';
{
  await api.deleteTask(advancedId).catch(() => undefined);
  const created = await api.createTask({ title: '編集テスト', body: '最初の本文', stage: 'ready', assignee: 'default' });
  editId = created.task.id;
  const edited = await api.patchTask(editId, {
    title: '  編集した題名  ', body: '新しい本文', priority: 4, assignee: 'research-bot',
    modelOverride: 'Luna Plus', providerOverride: 'moon-demo', reasoningEffort: 'none',
  });
  assert.equal(edited.title, '編集した題名');
  assert.equal(edited.body, '新しい本文');
  assert.equal(edited.priority, 4);
  assert.equal(edited.assignee, 'research-bot');
  assert.equal(edited.model_override, 'Luna Plus');
  assert.equal(edited.provider_override, 'moon-demo');
  assert.equal(edited.reasoning_effort, 'none', '"none" is stored as a real value');
  let detail = await api.fetchTask(editId);
  assert.deepEqual(detail.events.filter((e) => e.kind === 'edited').map((e) => e.payload), [null]);
  assert.equal(detail.events.filter((e) => e.kind === 'reprioritized').length, 1);
  assert.equal(detail.events.some((e) => e.kind === 'model_override_set'), true);

  const cleared = await api.patchTask(editId, {
    assignee: null, clearModelOverride: true, clearReasoningEffort: true,
  });
  assert.equal(cleared.assignee, null);
  assert.equal(cleared.model_override, null);
  assert.equal(cleared.provider_override, null);
  assert.equal(cleared.reasoning_effort, null);
  const assignedEvents = (await api.fetchTask(editId)).events.filter((e) => e.kind === 'assigned');
  assert.equal(assignedEvents.at(-1)?.payload?.assignee, null);

  const normalized = await api.patchTask(editId, { reasoningEffort: 'none' });
  assert.equal(normalized.reasoning_effort, 'none');
  await assert.rejects(api.patchTask(editId, { reasoningEffort: 'extreme' }), isStatus(400, /reasoning_effort must be one of none, minimal/));

  // Blank title is refused; nothing changes.
  await assert.rejects(api.patchTask(editId, { title: '   ', body: 'x' }), isStatus(400, /title cannot be empty/));
  assert.equal((await api.fetchTask(editId)).task.title, '編集した題名');

  // todo <-> ready and triage moves.
  assert.equal((await api.patchTask(editId, { status: 'todo' })).status, 'todo');
  assert.equal((await api.patchTask(editId, { status: 'ready' })).status, 'ready');
  assert.equal((await api.patchTask(editId, { status: 'triage' })).status, 'triage');
  // triage -> blocked is not in the manual matrix.
  await assert.rejects(api.patchTask(editId, { status: 'blocked', blockReason: 'x' }), (e: unknown) => {
    assert(e instanceof KanbanConflict);
    assert.equal(e.conflict.reason, 'transition');
    assert.equal(e.conflict.target, 'blocked');
    assert.deepEqual(e.blockers, []);
    return true;
  });
  // `running` is never a manual destination (the client builder refuses before the server).
  await assert.rejects(api.patchTask(editId, { status: 'running' }), /Cannot set status to 'running' directly/);

  // scheduled with an unreadable marker -> 400 before any write.
  await api.patchTask(editId, { status: 'ready' });
  await assert.rejects(
    api.patchTask(editId, { status: 'scheduled', blockReason: 'SCHEDULED_UNTIL=2026-10-20 9:20' }),
    isStatus(400, /unreadable SCHEDULED_UNTIL marker '2026-10-20'/),
  );
  assert.equal((await api.fetchTask(editId)).task.status, 'ready');
  const validWhen = new Date(2026, 9, 20, 9, 20, 0, 0);
  const scheduled = await api.patchTask(editId, { status: 'scheduled', scheduledUntil: validWhen });
  assert.equal(scheduled.status, 'scheduled');
  assert.equal(scheduled.scheduled_until, Math.floor(validWhen.getTime() / 1000));
  // scheduled -> ready unblocks and clears scheduled_until.
  const unblocked = await api.patchTask(editId, { status: 'ready' });
  assert.equal(unblocked.status, 'ready');
  assert.equal(unblocked.scheduled_until, null);

  // blocked -> ready unblocks; blocked -> scheduled is allowed; blocked stays off ready? no: allowed.
  const blocked = await api.patchTask(editId, { status: 'blocked', blockReason: '当番待ち' });
  assert.equal(blocked.status, 'blocked');
  const blockEvent = (await api.fetchTask(editId)).events.filter((e) => e.kind === 'blocked').at(-1);
  assert.equal(blockEvent?.payload?.reason, '当番待ち');
  const reblockedScheduled = await api.patchTask(editId, { status: 'scheduled', scheduledUntil: validWhen });
  assert.equal(reblockedScheduled.status, 'scheduled');
  assert.equal(blocked.status, 'blocked');
  assert.equal((await api.patchTask(editId, { status: 'ready' })).status, 'ready');
}

{
  // Running task reassign is a 409 conflict with the server's words.
  const runningId = 't_f6a7b8c9';
  await assert.rejects(api.patchTask(runningId, { assignee: null }), (e: unknown) => {
    assert(e instanceof KanbanConflict);
    assert.equal(e.conflict.reason, 'reassign-running');
    assert.match(e.detail ?? '', /cannot reassign t_f6a7b8c9: currently running/);
    return true;
  });
  // Model/reasoning overrides work while running (applies next dispatch).
  const patched = await api.patchTask(runningId, { modelOverride: 'Luna Plus', reasoningEffort: 'low' });
  assert.equal(patched.model_override, 'Luna Plus');
  assert.equal(patched.reasoning_effort, 'low');
  await api.patchTask(runningId, { clearModelOverride: true, clearReasoningEffort: true });
}

{
  // Seeded review card: done (approval is evidence-exempt), then children promote and links resolve.
  const reviewId = 't_c3d4e5f6';
  const completed = await api.patchTask(reviewId, { status: 'done' });
  assert.equal(completed.status, 'done');
  assert(completed.completed_at != null);
  const detail = await api.fetchTask(reviewId);
  assert.equal(detail.runs.at(-1)?.outcome, 'completed');
  assert.equal(detail.events.at(-1)?.kind, 'completed');
  // Its todo child had a parent blocked? parent is now done so recompute promoted it.
  assert.equal((await api.fetchTask('t_b2c3d4e5')).task.status, 'ready');
  assert.deepEqual(findCard((await api.fetchBoard()).columns, reviewId)?.progress, { done: 0, total: 1 });
}

{
  // Done needs result/summary evidence unless approving from review.
  const created = await api.createTask({ title: '完了テスト', stage: 'ready' });
  await assert.rejects(api.patchTask(created.task.id, { status: 'done' }), isStatus(400, /has no result or summary evidence/));
  assert.equal((await api.fetchTask(created.task.id)).task.status, 'ready');
  const done = await api.patchTask(created.task.id, { status: 'done', summary: '確認まで終わりました' });
  assert.equal(done.status, 'done');
  assert(done.completed_at != null);
  // Done -> todo/ready/triage allowed; archived is allowed; restore from archive works; already archived is 409.
  assert.equal((await api.patchTask(created.task.id, { status: 'ready' })).status, 'ready');
  assert.equal((await api.patchTask(created.task.id, { status: 'archived' })).status, 'archived');
  assert.equal(findCard((await api.fetchBoard()).columns, created.task.id), undefined);
  assert.equal(findCard((await api.fetchBoard({ includeArchived: true })).columns, created.task.id)?.status, 'archived');
  await assert.rejects(api.patchTask(created.task.id, { status: 'archived' }), (e: unknown) => {
    assert(e instanceof KanbanConflict && e.conflict.reason === 'transition');
    return true;
  });
  // archived -> done is not allowed; archived -> triage is.
  await assert.rejects(api.patchTask(created.task.id, { status: 'done', summary: 'x' }), (e: unknown) =>
    e instanceof KanbanConflict && e.conflict.reason === 'transition');
  assert.equal((await api.patchTask(created.task.id, { status: 'triage' })).status, 'triage');
}

{
  // Archiving a running card closes its live run as reclaimed and clears the worker.
  const runningId = 't_f6a7b8c9';
  const archived = await api.patchTask(runningId, { status: 'archived' });
  assert.equal(archived.status, 'archived');
  assert.equal(archived.worker_pid, null);
  assert.equal(archived.claim_lock, null);
  const detail = await api.fetchTask(runningId);
  assert.equal(detail.runs[0]?.outcome, 'reclaimed');
  assert(detail.runs[0]?.ended_at != null);
  assert.equal(detail.runs[0]?.summary, 'task archived with run still active');
}

{
  // Permanent delete via DELETE /tasks/{id}.
  const created = await api.createTask({ title: '削除テスト', stage: 'ready' });
  const deleted = await api.deleteTask(created.task.id);
  assert.deepEqual(deleted, { deleted: true, task_id: created.task.id });
  await assert.rejects(api.fetchTask(created.task.id), isStatus(404));
  await assert.rejects(api.deleteTask(created.task.id), isStatus(404, /task .* not found/));
  // Deleting a linked parent removes the edge (no dangling parent refusal later).
  const parent = await api.createTask({ title: '親の削除テスト', stage: 'ready' });
  const child = await api.createTask({ title: '子の削除テスト', stage: 'ready', parents: [parent.task.id] });
  await api.deleteTask(parent.task.id);
  assert.equal((await api.fetchTask(child.task.id)).task.status, 'ready', 'removing the gating parent promotes the child');
  assert.deepEqual((await api.fetchTask(child.task.id)).links, { parents: [], children: [] });
  assert.equal((await api.patchTask(child.task.id, { status: 'todo' })).status, 'todo');
  await api.deleteTask(child.task.id);
}

// ---------------------------------------------------------------- dispatch

{
  const result = await api.dispatch();
  assert.deepEqual(result, { spawned: [], reclaimed: 0, promoted: 0 });
  const dry = await api.dispatch({ dryRun: true, max: 1 });
  assert.deepEqual(dry, { spawned: [], reclaimed: 0, promoted: 0 });
}

// ---------------------------------------------------------------- raw DemoBackend statuses / validation

{
  const response = raw('/api/plugins/kanban/workflow');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), fallbackWorkflow());
  const rawOrchestration = (await raw('/api/plugins/kanban/orchestration').json()) as { resolved_default_assignee: string };
  assert.equal(rawOrchestration.resolved_default_assignee, 'default');
  assert.throws(() => raw('/api/plugins/kanban/orchestration', { method: 'POST' }),
    (e: unknown) => (e as { status?: number }).status === 405);

  assert.throws(() => raw('/api/plugins/kanban/nope'),
    (e: unknown) => (e as { status?: number }).status === 404 && (e as { detail?: string }).detail === 'Not Found');
  assert.throws(() => raw('/api/plugins/kanban/board', { method: 'POST' }),
    (e: unknown) => (e as { status?: number }).status === 405);

  const created = (await raw('/api/plugins/kanban/tasks?board=default', {
    method: 'POST', body: JSON.stringify({ title: '生 API テスト', assignee: 'default' }),
  }).json()) as { task: KanbanTask };
  const id = created.task.id;
  // Direct change to running is a 400 from the server (the client builder also guards it).
  assert.throws(() => raw(`/api/plugins/kanban/tasks/${id}?board=default`, {
    method: 'PATCH', body: JSON.stringify({ status: 'running' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && (e as { detail?: string }).detail === "Cannot set status to 'running' directly; use the dispatcher/claim path");
  assert.throws(() => raw(`/api/plugins/kanban/tasks/${id}?board=default`, {
    method: 'PATCH', body: JSON.stringify({ status: 'nope' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && (e as { detail?: string }).detail === 'unknown status: nope');
  assert.throws(() => raw('/api/plugins/kanban/tasks?board=default', {
    method: 'POST', body: '{bad json',
  }), (e: unknown) => (e as { status?: number }).status === 400);
  assert.throws(() => raw('/api/plugins/kanban/tasks?board=default', {
    method: 'POST', body: JSON.stringify({ title: '   ' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && (e as { detail?: string }).detail === 'title is required');
  assert.throws(() => raw('/api/plugins/kanban/tasks?board=default', {
    method: 'POST', body: JSON.stringify({ title: 'x', workspace_kind: 'bogus' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && /workspace_kind must be one of/.test((e as { detail?: string }).detail ?? ''));
  assert.throws(() => raw('/api/plugins/kanban/tasks?board=default', {
    method: 'POST', body: JSON.stringify({ title: 'x', provider_override: 'moon-demo' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && (e as { detail?: string }).detail === 'provider_override requires a model_override');
  assert.throws(() => raw('/api/plugins/kanban/tasks?board=default', {
    method: 'POST', body: JSON.stringify({ title: 'x', skills: ['a,b'] }),
  }), (e: unknown) => (e as { status?: number }).status === 400);
  assert.throws(() => raw(`/api/plugins/kanban/tasks/${id}?board=default`, {
    method: 'PATCH', body: JSON.stringify({ title: '   ' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && (e as { detail?: string }).detail === 'title cannot be empty');
  const cleared = (await raw(`/api/plugins/kanban/tasks/${id}?board=default`, {
    method: 'PATCH', body: JSON.stringify({ clear_reasoning_effort: true }),
  }).json()) as { task: KanbanTask };
  assert.equal(cleared.task.reasoning_effort, null);
}

{
  // The run_state filter validation mirrors the backend contract.
  assert.throws(() => raw('/api/plugins/kanban/tasks/t_c3d4e5f6?board=default&run_state_type=status'), (e: unknown) =>
    (e as { status?: number; detail?: string }).status === 400
    && /must be passed together/.test((e as { detail?: string }).detail ?? ''));
  assert.throws(() => raw('/api/plugins/kanban/tasks/t_c3d4e5f6?board=default&run_state_type=x&run_state_name=y'), (e: unknown) =>
    (e as { status?: number; detail?: string }).status === 400
    && /run_state_type must be/.test((e as { detail?: string }).detail ?? ''));
  const filtered = (await raw('/api/plugins/kanban/tasks/t_f6a7b8c9?board=default&run_state_type=status&run_state_name=running')
    .json()) as { runs: unknown[] };
  assert.equal(filtered.runs.length, 1);
}

// ---------------------------------------------------------------- comments (Phase 2)

{
  const before = await api.fetchBoard();
  const res = await api.addComment('t_c3d4e5f6', '  確認お願いします  ');
  assert.deepEqual(res, { ok: true });
  const detail = await api.fetchTask('t_c3d4e5f6');
  assert.equal(detail.comments.length, 2);
  const comment = detail.comments.at(-1)!;
  assert.equal(comment.body, '確認お願いします');
  assert.equal(comment.author, 'demo');
  const event = detail.events.at(-1)!;
  assert.equal(event.kind, 'commented');
  assert.deepEqual(event.payload, { author: 'demo', len: '確認お願いします'.length });
  const after = await api.fetchBoard();
  assert(after.latest_event_id > before.latest_event_id, 'comment advances latest_event_id');
  assert.equal(after.latest_event_id, event.id);
  assert.equal(findCard(after.columns, 't_c3d4e5f6')?.comment_count, 2);

  await assert.rejects(api.addComment('t_c3d4e5f6', '   '), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /コメントを入力してください/.test(e.message));
  assert.equal((await api.fetchBoard()).latest_event_id, after.latest_event_id);
  await assert.rejects(api.addComment('t_missing', 'メモ'), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /task t_missing not found/.test(e.detail ?? ''));
  assert.throws(() => raw('/api/plugins/kanban/tasks/t_c3d4e5f6/comments?board=default', {
    method: 'POST', body: JSON.stringify({ body: '  ' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && (e as { detail?: string }).detail === 'body is required');
  assert.throws(() => raw('/api/plugins/kanban/tasks/t_missing/comments?board=default', {
    method: 'POST', body: JSON.stringify({ body: 'x' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 404
    && (e as { detail?: string }).detail === 'task t_missing not found');
  // Author fallback (loopback) keeps a client-supplied author when present.
  assert.deepEqual((await raw('/api/plugins/kanban/tasks/t_b2c3d4e5/comments?board=default', {
    method: 'POST', body: JSON.stringify({ body: '作者つき', author: ' ルナ ' }),
  })).status, 200);
  const rawDetail = await raw('/api/plugins/kanban/tasks/t_b2c3d4e5?board=default').json() as {
    comments: Array<{ author: string; body: string }>;
  };
  assert.equal(rawDetail.comments.at(-1)?.author, 'ルナ');
  assert.equal(rawDetail.comments.at(-1)?.body, '作者つき');
}

// ---------------------------------------------------------------- links (Phase 2)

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

{
  const linkTimer = manualTimer();
  const linkApi = createKanbanApi(client, { board: 'library', timer: linkTimer.timer });
  // Self-link / missing task / running child: server 400s mapped to KanbanLinkError with JA copy.
  await assert.rejects(linkApi.addLink('t_1a2b3c4d', 't_1a2b3c4d'), (e: unknown) =>
    e instanceof KanbanLinkError && e.reason === 'self' && e.status === 400 && /タスク自身/.test(e.message));
  await assert.rejects(linkApi.addLink('t_1a2b3c4d', 't_missing'), (e: unknown) =>
    e instanceof KanbanLinkError && e.reason === 'missing-task' && e.status === 400 && /t_missing/.test(e.message));
  await assert.rejects(linkApi.addLink('t_1a2b3c4d', 't_9a8b7c6d'), (e: unknown) =>
    e instanceof KanbanLinkError && e.reason === 'missing-task');
  assert.equal(linkTimer.pending.size, 0, 'failed links never nudge the dispatcher');

  // Running-child refusal shape (checked on a fresh raw demo backend whose seeded running card is live).
  assert.throws(() => raw('/api/plugins/kanban/links?board=default', {
    method: 'POST', body: JSON.stringify({ parent_id: 't_e5f6a7b8', child_id: 't_f6a7b8c9' }),
  }), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && (e as { detail?: string }).detail === 'cannot link t_e5f6a7b8 -> t_f6a7b8c9: child is already running');

  // Create two ready cards, link parent -> child (gated: ready child demotes to todo).
  const parent = await libraryApi.createTask({ title: '依存関係の親', stage: 'ready' });
  const child = await libraryApi.createTask({ title: '依存関係の子', stage: 'ready' });
  const parentId = parent.task.id, childId = child.task.id;
  const beforeLinkBoard = await linkApi.fetchBoard();
  const added = await linkApi.addLink(parentId, childId);
  assert.deepEqual(added, { ok: true, gated: true });
  const childDetail = await linkApi.fetchTask(childId);
  assert.equal(childDetail.task.status, 'todo', 'open parent demotes a ready child');
  assert.deepEqual(childDetail.links, { parents: [parentId], children: [] });
  assert.deepEqual(childDetail.link_tasks, [{ id: parentId, title: '依存関係の親', status: 'ready' }]);
  assert.equal(childDetail.events.at(-2)?.kind, 'dependency_wait');
  assert.deepEqual(childDetail.events.at(-2)?.payload, {
    reason: 'parent_not_done', demoted: true, parent: parentId,
  });
  assert.equal(childDetail.events.at(-1)?.kind, 'linked');
  assert.deepEqual(childDetail.events.at(-1)?.payload, { parent: parentId, child: childId });
  const parentDetail = await linkApi.fetchTask(parentId);
  assert.deepEqual(parentDetail.links, { parents: [], children: [childId] });
  assert.deepEqual(parentDetail.child_results?.map((c) => [c.id, c.status, c.result]), [[childId, 'todo', null]]);
  const afterLinkBoard = await linkApi.fetchBoard();
  assert(afterLinkBoard.latest_event_id > beforeLinkBoard.latest_event_id, 'linked + dependency_wait events advance');
  assert.equal(afterLinkBoard.latest_event_id, childDetail.events.at(-1)?.id);
  assert.equal(linkTimer.pending.size, 1, 'link add nudges the dispatcher');
  assert.equal([...linkTimer.pending.values()][0]?.ms, 400);
  assert(linkTimer.run());
  await Bun.sleep(0);
  assert.equal(linkTimer.pending.size, 0);

  // Duplicate link is idempotent on the real server (INSERT OR IGNORE + linked event).
  const duplicate = await linkApi.addLink(parentId, childId);
  assert.deepEqual(duplicate, { ok: true, gated: false });
  assert.equal((await linkApi.fetchTask(childId)).links.parents.length, 1);
  assert.equal(linkTimer.pending.size, 1);
  assert(linkTimer.run());
  await Bun.sleep(0);

  // Cycle: child -> parent would create a cycle (400, no edge, no event).
  const beforeCycle = await linkApi.fetchTask(parentId);
  await assert.rejects(linkApi.addLink(childId, parentId), (e: unknown) =>
    e instanceof KanbanLinkError && e.reason === 'cycle' && e.status === 400 && /循環/.test(e.message));
  const afterCycle = await linkApi.fetchTask(parentId);
  assert.equal(afterCycle.links.parents.length, beforeCycle.links.parents.length);
  assert.equal(afterCycle.events.length, beforeCycle.events.length, 'failed cycle link records no event');
  assert.equal(linkTimer.pending.size, 0);

  // Remove the edge: child promotes back to ready, unlinked event, dispatcher nudge.
  const beforeRemoveBoard = await linkApi.fetchBoard();
  assert.deepEqual(await linkApi.removeLink(parentId, childId), { ok: true });
  const unlinked = await linkApi.fetchTask(childId);
  assert.equal(unlinked.task.status, 'ready');
  assert.deepEqual(unlinked.links, { parents: [], children: [] });
  assert.equal(unlinked.events.at(-2)?.kind, 'unlinked');
  assert.deepEqual(unlinked.events.at(-2)?.payload, { parent: parentId, child: childId });
  assert.equal(unlinked.events.at(-1)?.kind, 'promoted', 'recompute_ready promotes the unblocked child');
  const afterRemoveBoard = await linkApi.fetchBoard();
  assert(afterRemoveBoard.latest_event_id > beforeRemoveBoard.latest_event_id);
  assert.equal(afterRemoveBoard.latest_event_id, unlinked.events.at(-1)?.id);
  assert.equal(linkTimer.pending.size, 1);
  assert(linkTimer.run());
  await Bun.sleep(0);
  // Removing a missing edge answers ok:false without an event.
  const beforeMissingRemove = (await linkApi.fetchBoard()).latest_event_id;
  assert.deepEqual(await linkApi.removeLink(parentId, childId), { ok: false });
  assert.equal((await linkApi.fetchBoard()).latest_event_id, beforeMissingRemove);
  assert.equal(linkTimer.pending.size, 1, 'endpoint success still nudges');

  // Cleanup created cards.
  linkApi.dispose();
  await Bun.sleep(0);
  await libraryApi.deleteTask(childId);
  await libraryApi.deleteTask(parentId);
}

// ---------------------------------------------------------------- attachments (Phase 2)

{
  const reviewDetail = await api.fetchTask('t_c3d4e5f6');
  const seeded = reviewDetail.attachments[0]!;
  assert.equal(seeded.filename, '観測記録.md');
  const downloaded = await api.downloadAttachment(seeded);
  assert.equal(downloaded.name, '観測記録.md');
  assert.equal(downloaded.mime, 'text/markdown');
  assert.equal(downloaded.size, seeded.size);
  assert.equal(downloaded.saveOnly, false);
  assert.match(new TextDecoder().decode(downloaded.bytes), /ほうき星の観測記録/);
  assert.deepEqual((await api.fetchAttachments('t_c3d4e5f6')).map((a) => a.id), [seeded.id]);
  // Raw GET /attachments/{id} mirrors FileResponse headers/bytes.
  const rawDownload = await raw(`/api/plugins/kanban/attachments/${seeded.id}?board=default`);
  assert.equal(rawDownload.headers.get('content-type'), 'text/markdown');
  assert.match(rawDownload.headers.get('content-disposition') ?? '', /^attachment; filename="attachment"; filename\*=UTF-8''%E8%A6%B3%E6%B8%AC%E8%A8%98%E9%8C%B2\.md$/);
  assert.deepEqual(new Uint8Array(await rawDownload.arrayBuffer()), downloaded.bytes);
  assert.throws(() => raw('/api/plugins/kanban/attachments/999999?board=default'), (e: unknown) =>
    (e as { status?: number; detail?: string }).status === 404 && (e as { detail?: string }).detail === 'attachment not found');

  // Scheduled card was enriched with a downloadable small file.
  const scheduledFiles = await api.fetchAttachments('t_d4e5f6a7');
  assert.equal(scheduledFiles.length, 1);
  assert.equal(scheduledFiles[0]!.filename, '点検チェックリスト.txt');
  assert.match(new TextDecoder().decode((await api.downloadAttachment(scheduledFiles[0]!)).bytes), /冷却水/);

  // Upload (multipart `file` field) through the demo; source path is sanitized.
  const beforeUpload = await api.fetchBoard();
  const content = new TextEncoder().encode('確認しました');
  const uploaded = await api.uploadAttachment('t_c3d4e5f6', {
    filename: '../確認メモ.txt', contentType: 'text/plain', bytes: content,
  });
  assert.equal(uploaded.filename, '確認メモ.txt');
  assert.match(uploaded.content_type ?? '', /^text\/plain/);
  assert.equal(uploaded.size, content.byteLength);
  assert.equal(uploaded.uploaded_by, 'demo');
  assert.equal(uploaded.stored_path, '/demo/attachments/t_c3d4e5f6/確認メモ.txt');
  const detailAfterUpload = await api.fetchTask('t_c3d4e5f6');
  const afterUpload = await api.fetchBoard();
  assert(afterUpload.latest_event_id > beforeUpload.latest_event_id);
  assert.equal(afterUpload.latest_event_id, detailAfterUpload.events.at(-1)?.id);
  assert.equal(detailAfterUpload.attachments.length, 2);
  assert.equal(detailAfterUpload.events.at(-1)?.kind, 'attached');
  assert.deepEqual(detailAfterUpload.events.at(-1)?.payload, {
    filename: '確認メモ.txt', size: content.byteLength, by: 'demo',
  });
  assert.equal(new TextDecoder().decode((await api.downloadAttachment(uploaded)).bytes), '確認しました');

  // Filename collision gets the server's ` (1)` suffix.
  const second = await api.uploadAttachment('t_c3d4e5f6', {
    filename: '確認メモ.txt', contentType: 'text/plain', bytes: new TextEncoder().encode('2'),
  });
  assert.equal(second.filename, '確認メモ (1).txt');

  // Delete removes metadata + bytes, records attachment_removed, advances latest_event_id.
  const beforeDelete = (await api.fetchBoard()).latest_event_id;
  assert.deepEqual(await api.deleteAttachment(uploaded.id), { ok: true, id: uploaded.id });
  const detailAfterDelete = await api.fetchTask('t_c3d4e5f6');
  const afterDelete = await api.fetchBoard();
  assert(afterDelete.latest_event_id > beforeDelete);
  assert.equal(afterDelete.latest_event_id, detailAfterDelete.events.at(-1)?.id);
  assert.equal(detailAfterDelete.attachments.some((a) => a.id === uploaded.id), false);
  assert.equal(detailAfterDelete.events.at(-1)?.kind, 'attachment_removed');
  assert.deepEqual(detailAfterDelete.events.at(-1)?.payload, { filename: '確認メモ.txt' });
  await assert.rejects(api.downloadAttachment(uploaded), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /添付ファイルが見つかりません/.test(e.message));

  // Refusals mirror the server shapes: invalid filename 400, missing task 404, missing attachment 404.
  await assert.rejects(api.uploadAttachment('t_c3d4e5f6', { filename: '...', bytes: new Uint8Array([1]) }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 400 && /添付ファイル名が不正/.test(e.message));
  await assert.rejects(api.uploadAttachment('t_missing', { filename: 'a.txt', bytes: new Uint8Array([1]) }), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /task t_missing not found/.test(e.detail ?? ''));
  await assert.rejects(api.deleteAttachment(999999), (e: unknown) =>
    e instanceof KanbanRequestError && e.status === 404 && /attachment not found/.test(e.detail ?? ''));
  await assert.rejects(Promise.resolve(raw('/api/plugins/kanban/tasks/t_c3d4e5f6/attachments?board=default', {
    method: 'POST', body: new FormData(),
  })), (e: unknown) => (e as { status?: number; detail?: string }).status === 400
    && (e as { detail?: string }).detail === 'file is required');
  // React Native's FormData exposes `_parts`/`getParts()` but no `get()`; the demo runs before the
  // native fetch serializer, so uploads from the device demo use that shape.
  {
    const rnBytes = new TextEncoder().encode('rn upload');
    const rnForm = {
      _parts: [['file', { name: 'rn-upload.txt', type: 'text/plain', bytes: async () => rnBytes }]],
      getParts: () => [],
    } as unknown as FormData;
    const res = await raw('/api/plugins/kanban/tasks/t_c3d4e5f6/attachments?board=default', { method: 'POST', body: rnForm });
    const payload = await res.json() as { attachment: { id: number; filename: string; content_type: string | null; size: number } };
    assert.equal(payload.attachment.filename, 'rn-upload.txt');
    assert.equal(payload.attachment.size, rnBytes.byteLength);
    const downloaded = await raw(`/api/plugins/kanban/attachments/${payload.attachment.id}?board=default`);
    assert.equal(await downloaded.text(), 'rn upload');
  }
  // Unsafe attachment id segment is a 404 in the demo router.
  assert.throws(() => raw('/api/plugins/kanban/attachments/not-a-number?board=default'), (e: unknown) =>
    (e as { status?: number }).status === 404);

  // Deleting a card removes its attachment blobs too.
  const temp = await api.createTask({ title: '添付削除テスト', stage: 'ready' });
  const tempAtt = await api.uploadAttachment(temp.task.id, { filename: 'temp.txt', bytes: new TextEncoder().encode('x') });
  assert.equal((await api.fetchAttachments(temp.task.id)).length, 1);
  await api.deleteTask(temp.task.id);
  await assert.rejects(api.downloadAttachment(tempAtt), (e: unknown) => e instanceof KanbanRequestError && e.status === 404);
}

// ---------------------------------------------------------------- demo: WS unavailable → polling

{
  assert.equal(await mintKanbanPluginTicket(client), null, 'demo reports plugin sockets unavailable');
  const clock = manualTimer();
  const calls: string[] = [];
  const controller = createKanbanEvents({
    target: () => ({ origin: 'https://demo.hermate.invalid', account: 'demo', profile: '', board: 'default' }),
    fetchLatestEventId: async () => (await api.fetchBoard()).latest_event_id,
    mintTicket: () => mintKanbanPluginTicket(client),
    onChange: (ctx) => { calls.push(ctx.reason); },
    timer: clock.timer,
    connectTimeoutMs: 0,
  });
  controller.setActive(true);
  assert.deepEqual(calls, ['activate']);
  await Bun.sleep(0);
  assert.equal(controller.status(), 'polling');
  assert.deepEqual([...clock.pending.values()].map((entry) => entry.ms), [30_000]);
  const before = (await api.fetchBoard()).latest_event_id;
  await api.addComment('t_b2c3d4e5', 'ポーリング確認');
  assert((await api.fetchBoard()).latest_event_id > before);
  assert(clock.run());
  assert.deepEqual(calls, ['activate', 'poll']);
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

// Existing demo endpoints still work alongside the Kanban routes.
const demoConfig = await client.requestJson<{
  agent?: { reasoning_effort?: string };
  approvals?: { mode?: string };
}>('/api/config?profile=default');
assert.deepEqual(demoConfig.agent, { reasoning_effort: 'medium' });
assert.deepEqual(demoConfig.approvals, { mode: 'smart' });

api.dispose();
libraryApi.dispose();
client.stopDemo();
console.log('kanban demo: boards, workflow, cards, detail, create/patch/transitions, archive/delete and dispatch OK');
