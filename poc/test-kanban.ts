// bun poc/test-kanban.ts — Kanban logic, REST API contracts, race/unavailable guards and demo backend CRUD.
import assert from 'node:assert/strict';
import {
  KANBAN_STATUS_ORDER, canSetStatus, columnCounts, commentCount, createRequestGate, currentBlockReason, filterTasks,
  isRunning, kanbanConnectionKey, kanbanErrorMessage, manualStatusOptions, normalizePriority, orderStatuses,
  priorityLabel, resolveBoardSlug, sortByPriority, statusCounts, statusLabel, statusRank, taskTimeLabel,
} from '../src/features/kanban/logic';
import {
  CreateIdempotencyKeys, KanbanNotFoundError, KanbanStatusError, KanbanUnavailableError, KanbanValidationError,
  addKanbanComment, assertKanbanPatch, buildCreateTaskBody, buildTaskPatch, createKanbanTask, createTaskFingerprint,
  deleteKanbanTask, fetchKanbanAssignees, fetchKanbanBoard, fetchKanbanBoards, fetchKanbanProfiles, fetchKanbanTask,
  isKanbanUnavailable, normalizeBoardResponse, updateKanbanTask, type KanbanClient,
} from '../src/features/kanban/api';
import type { KanbanTask } from '../src/features/kanban/types';
import { DemoBackend } from '../src/hermes/demo/backend';

// ---------------------------------------------------------------- status labels / ordering / transitions
assert.deepEqual(KANBAN_STATUS_ORDER, ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done']);
assert.equal(statusLabel('ready'), 'Ready');
assert.equal(statusLabel('DONE'), 'Done');
assert.equal(statusLabel('archived'), 'Archived');
assert.equal(statusLabel('in_progress'), 'In Progress');
assert.equal(statusLabel('qa-ready'), 'Qa Ready');
assert.equal(statusLabel(''), 'Unknown');
assert.equal(statusLabel('__'), 'Unknown');
assert.equal(statusRank('triage'), 0);
assert.equal(statusRank('done'), 7);
assert.ok(statusRank('backlog') > statusRank('done'));
assert.deepEqual(orderStatuses(['custom', 'done', 'todo', 'custom']), ['todo', 'done', 'custom']);
assert.deepEqual(orderStatuses([]), []);

for (const from of ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'archived']) {
  assert.equal(canSetStatus(from, 'running'), false, `running forbidden from ${from}`);
}
assert.deepEqual(manualStatusOptions('ready'), ['triage', 'todo', 'blocked', 'review', 'done']);
assert.deepEqual(manualStatusOptions('ready', { includeArchived: true }),
  ['triage', 'todo', 'blocked', 'review', 'done', 'archived']);
assert.deepEqual(manualStatusOptions('triage'), ['todo', 'ready']);
assert.deepEqual(manualStatusOptions('done'), ['triage', 'todo', 'ready']);
assert.deepEqual(manualStatusOptions('archived'), ['triage', 'todo', 'ready']);
assert.deepEqual(manualStatusOptions('custom'), []);
// review -> todo is redirected server-side to ready/todo via reopen_review_task; ready is the honest target.
assert.deepEqual(manualStatusOptions('review'), ['triage', 'ready', 'done']);
assert.equal(canSetStatus('review', 'todo'), false);
assert.equal(canSetStatus('review', 'ready'), true);
assert.equal(canSetStatus('review', 'triage'), true);
// The client cannot set a scheduled wake deadline; offering scheduled would park forever.
assert.deepEqual(manualStatusOptions('scheduled'), ['triage', 'todo', 'ready']);
assert.equal(canSetStatus('ready', 'scheduled'), false);
assert.equal(canSetStatus('todo', 'scheduled'), false);
assert.equal(canSetStatus('running', 'scheduled'), false);
assert.equal(canSetStatus('blocked', 'scheduled'), false);
assert.equal(canSetStatus('scheduled', 'triage'), true);
assert.equal(canSetStatus('scheduled', 'todo'), true);
assert.equal(canSetStatus('scheduled', 'ready'), true);
// Custom workflow names must not resolve to inherited object members in the card or status picker.
for (const name of ['constructor', '__proto__', 'toString']) {
  assert.equal(typeof statusLabel(name), 'string');
  assert.deepEqual(manualStatusOptions(name), []);
}
assert.equal(canSetStatus('ready', 'ready'), false);
assert.equal(canSetStatus('ready', 'weird'), false);
assert.equal(canSetStatus('what', 'archived'), true);
assert.equal(canSetStatus('archived', 'archived'), false);
assert.equal(canSetStatus('done', 'archived'), true);
assert.equal(canSetStatus('archived', 'ready'), true);
assert.equal(canSetStatus('blocked', 'review'), false);
assert.equal(canSetStatus('review', 'done'), true);
assert.equal(canSetStatus('triage', 'blocked'), false);

// ---------------------------------------------------------------- tasks: search, counts, priority, time
const task = (patch: Partial<KanbanTask> = {}): KanbanTask => ({
  id: 't1', title: 'Star chart', body: null, status: 'todo', assignee: null, priority: 0, createdBy: 'demo',
  createdAt: 100, startedAt: null, completedAt: null, scheduledUntil: null, result: null, latestSummary: null,
  currentRunStartedAt: null, age: { createdAgeSeconds: 1, startedAgeSeconds: null, timeToCompleteSeconds: null },
  workspaceKind: 'scratch', blockKind: null, blockReason: null, blockRecurrences: 0, consecutiveFailures: 0,
  lastFailureError: null, tenant: null, commentCount: 0, linkCounts: { parents: 0, children: 0 }, progress: null,
  ...patch,
});
const tasks = [
  task({ id: 'k1', title: '星図の整理', assignee: 'research-bot', status: 'todo' }),
  task({ id: 'k2', title: '支払い', body: '見積もりを確認', assignee: 'daily-helper', status: 'done', commentCount: 3, priority: 2 }),
  task({ id: 'k3', title: '会議', status: 'unknown', priority: -1 }),
];
assert.deepEqual(filterTasks(tasks, '星図').map((t) => t.id), ['k1']);
assert.deepEqual(filterTasks(tasks, '見積').map((t) => t.id), ['k2']);
assert.deepEqual(filterTasks(tasks, 'DAILY').map((t) => t.id), ['k2']);
assert.deepEqual(filterTasks(tasks, 'K3').map((t) => t.id), ['k3']);
assert.equal(filterTasks(tasks, '  ').length, 3);
assert.equal(filterTasks(tasks, 'nothing').length, 0);
assert.deepEqual(statusCounts(tasks), { todo: 1, done: 1, unknown: 1 });
assert.deepEqual(columnCounts([{ name: 'todo', label: 'Todo', tasks: [tasks[0], tasks[2]] }, { name: 'done', label: 'Done', tasks: [tasks[1]] }]),
  { todo: 2, done: 1 });
assert.equal(commentCount(tasks[0]), 0);
assert.equal(commentCount(tasks[1]), 3);
assert.equal(commentCount(null), 0);
assert.equal(isRunning(tasks[0]), false);
assert.equal(isRunning({ status: 'running' }), true);
assert.equal(isRunning(null), false);
assert.equal(priorityLabel(0), '通常');
assert.equal(priorityLabel(1), '高');
assert.equal(priorityLabel(2), '緊急');
assert.equal(priorityLabel(3), 'P3');
assert.equal(priorityLabel(-1), '低 (-1)');
assert.equal(normalizePriority(2.9), 2);
assert.equal(normalizePriority(NaN), 0);
assert.equal(normalizePriority('3'), 0);
assert.equal(normalizePriority('3', 1), 1);
assert.deepEqual(
  sortByPriority([task({ id: 'a', priority: 0 }), task({ id: 'b', priority: 2 }), task({ id: 'c', priority: 2 })]).map((t) => t.id),
  ['b', 'c', 'a'],
);
assert.equal(taskTimeLabel(null), '');
assert.equal(taskTimeLabel(0), '');
assert.equal(taskTimeLabel(1_700_000_000 - 120, new Date(1_700_000_000_000)), '2分前');

// ---------------------------------------------------------------- connection identity key (reconnect keeps key)
{
  const owner = { demo: false, scope: 'acct1|https%3A%2F%2Fa.example|alice' };
  const base = {
    demo: false, origin: 'https://a.example', username: 'alice', subject: 'u1', issuer: 'provider:github',
  };
  const connectedKey = kanbanConnectionKey({ ...base, state: 'connected' }, owner);
  assert.equal(kanbanConnectionKey({ ...base, state: 'reconnecting' }, owner), connectedKey);
  assert.equal(kanbanConnectionKey({ ...base, state: 'offline' }, owner), connectedKey);
  assert.notEqual(kanbanConnectionKey({ ...base, state: 'connected', origin: 'https://b.example' }, owner), connectedKey);
  assert.notEqual(kanbanConnectionKey({ ...base, state: 'connected' }, { ...owner, scope: 'acct1|other|alice' }), connectedKey);
  assert.notEqual(kanbanConnectionKey({ ...base, demo: true, state: 'connected' }, owner), connectedKey);
  assert.notEqual(kanbanConnectionKey({ ...base, state: 'connected' }, { ...owner, demo: true }), connectedKey);
}

// ---------------------------------------------------------------- current block reason from events
{
  const blockedTask = task({ status: 'blocked', blockReason: 'fallback', latestSummary: 'summary only' });
  const event = (id: number, kind: string, payload: Record<string, unknown> | null = null) => ({
    id, taskId: 't1', kind, payload, createdAt: id, runId: null,
  });
  assert.equal(currentBlockReason(task({ status: 'ready' }), [event(1, 'blocked', { reason: 'x' })]), null);
  assert.equal(currentBlockReason(blockedTask, []), 'fallback');
  assert.equal(currentBlockReason(task({ status: 'blocked', blockReason: null, latestSummary: 'summary only' }), []), null);
  assert.equal(currentBlockReason(blockedTask, [event(1, 'blocked', { reason: '部品待ち' })]), '部品待ち');
  assert.equal(currentBlockReason(blockedTask, [event(2, 'blocked', { reason: '新' }), event(1, 'blocked', { reason: '旧' })]), '新');
  assert.equal(currentBlockReason(blockedTask, [event(1, 'blocked', { reason: '旧' }), event(2, 'unblocked')]), 'fallback');
  assert.equal(currentBlockReason(blockedTask, [event(1, 'blocked', { reason: '旧' }), event(2, 'status', { status: 'ready' })]), 'fallback');
  assert.equal(currentBlockReason(blockedTask, [event(1, 'blocked', { reason: '旧' }), event(2, 'gave_up', { error: '上限到達' })]), '上限到達');
  assert.equal(currentBlockReason(blockedTask, [event(1, 'blocked', { reason: '旧' }), event(2, 'gave_up', {})]), 'fallback');
  assert.equal(currentBlockReason(task({ status: 'blocked', blockReason: null }),
    [event(2, 'gave_up', { error: '再試行上限' }), event(1, 'blocked', { reason: '旧' })]), '再試行上限');
  assert.equal(currentBlockReason(blockedTask, [event(1, 'blocked', { reason: '待ち' }), event(2, 'commented', {})]), '待ち');
  assert.equal(currentBlockReason(blockedTask, [event(1, 'blocked', {})]), 'fallback');
}

// ---------------------------------------------------------------- board selection + stale-response gate
const boardList = [{ slug: 'default' }, { slug: 'observatory' }];
assert.equal(resolveBoardSlug(boardList, 'observatory', 'default'), 'default');
assert.equal(resolveBoardSlug(boardList, 'observatory', 'gone'), 'observatory');
assert.equal(resolveBoardSlug(boardList, 'gone', null), 'default');
assert.equal(resolveBoardSlug([], 'default', 'default'), null);

const gate = createRequestGate();
const tokenA = gate.begin(), tokenB = gate.begin();
assert.equal(gate.isCurrent(tokenA), false);
assert.equal(gate.isCurrent(tokenB), true);
gate.invalidate();
assert.equal(gate.isCurrent(tokenB), false);
assert.equal(gate.isCurrent(gate.begin()), true);

// Board switch race: a slow fetch for the previous board resolves after the new board and is ignored.
{
  const raceGate = createRequestGate();
  const applied: string[] = [];
  const loadBoard = async (slug: string, delay: number) => {
    const token = raceGate.begin();
    await Bun.sleep(delay);
    if (raceGate.isCurrent(token)) applied.push(slug);
  };
  await Promise.all([loadBoard('slow-board', 20), loadBoard('fast-board', 1)]);
  assert.deepEqual(applied, ['fast-board']);
}

// ---------------------------------------------------------------- API: paths, normalization, unknown status columns
const rawTask = (id: string, status: string, patch: Record<string, unknown> = {}) => ({
  id, title: `Task ${id}`, body: null, assignee: null, status, priority: 0, created_at: 100,
  workspace_kind: 'scratch', age: {}, link_counts: { parents: 0, children: 0 }, comment_count: 0, ...patch,
});

type Recorded = { path: string; init?: RequestInit };
function fakeClient(handler: (path: string, init?: RequestInit) => unknown) {
  const calls: Recorded[] = [];
  const client: KanbanClient = {
    requestJson: async <T,>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return await handler(path, init) as T;
    },
  };
  return { client, calls };
}

{
  const boardPayload = {
    columns: [
      { name: 'todo', tasks: [rawTask('t1', 'todo'), rawTask('t2', 'qa_hold')] },
      { name: 'backlog', tasks: [rawTask('t3', 'backlog')] },
      { name: 'done', tasks: [{ ...rawTask('t4', 'done'), completed_at: 200, priority: 3, block_reason: '部品待ち', comment_count: 2 }] },
    ],
    tenants: ['alpha'], assignees: ['default'], latest_event_id: 9, now: 1234,
  };
  const normalized = normalizeBoardResponse(boardPayload);
  assert.deepEqual(normalized.columns.map((c) => c.name), ['todo', 'backlog', 'done', 'qa_hold']);
  assert.deepEqual(normalized.columns.map((c) => c.label), ['Todo', 'Backlog', 'Done', 'Qa Hold']);
  assert.deepEqual(normalized.columns[3].tasks.map((t) => t.id), ['t2']);
  assert.equal(normalized.columns[2].tasks[0].commentCount, 2);
  assert.equal(normalized.columns[2].tasks[0].blockReason, '部品待ち');
  assert.equal(normalized.columns[2].tasks[0].priority, 3);
  assert.equal(normalized.latestEventId, 9);
  assert.equal(normalized.now, 1234);
}

{
  const { client, calls } = fakeClient((path) => {
    if (path.startsWith('/api/plugins/kanban/boards')) {
      return {
        boards: [
          { slug: 'default', name: 'Default', is_current: true, counts: { todo: 1 }, total: 1 },
          { slug: 'lab', name: 'Lab', counts: { done: 2 } },
        ],
        current: 'default',
      };
    }
    if (path === '/api/plugins/kanban/board?board=default&include_archived=false') {
      return { columns: [{ name: 'todo', tasks: [rawTask('t1', 'todo')] }], tenants: [], assignees: [], latest_event_id: 1, now: 5 };
    }
    if (path.startsWith('/api/plugins/kanban/assignees')) return { assignees: [{ name: 'default', on_disk: true, counts: { todo: 1 } }] };
    if (path === '/api/plugins/kanban/profiles') return { profiles: [{ name: 'default', is_default: true, model: 'm', provider: 'p', description: 'd' }] };
    if (path.startsWith('/api/plugins/kanban/tasks/')) {
      return {
        task: rawTask('a/b c', 'todo'), comments: [], events: [], attachments: [], links: { parents: ['p'], children: [] },
        link_tasks: [{ id: 'p', title: 'Parent', status: 'done' }], child_results: [],
        runs: [{ id: 1, task_id: 'a/b c', profile: 'default', status: 'done', outcome: 'completed', summary: 'ok' }],
      };
    }
    throw Error('unexpected path ' + path);
  });
  const boards = await fetchKanbanBoards(client);
  assert.deepEqual(boards.boards.map((b) => b.slug), ['default', 'lab']);
  assert.equal(boards.current, 'default');
  assert.equal(boards.boards[0].isCurrent, true);
  assert.equal(boards.boards[1].total, 2);
  const board = await fetchKanbanBoard(client, 'default');
  assert.deepEqual(board.columns.map((c) => c.name), ['todo']);
  const assignees = await fetchKanbanAssignees(client, 'default');
  assert.deepEqual(assignees, [{ name: 'default', onDisk: true, counts: { todo: 1 } }]);
  const profiles = await fetchKanbanProfiles(client);
  assert.deepEqual(profiles, [{ name: 'default', isDefault: true, model: 'm', provider: 'p', description: 'd' }]);
  const detail = await fetchKanbanTask(client, 'board one', 'a/b c');
  assert.equal(detail.task.id, 'a/b c');
  assert.deepEqual(detail.links, { parents: ['p'], children: [] });
  assert.equal(detail.linkTasks[0].title, 'Parent');
  assert.equal(detail.runs[0].summary, 'ok');
  assert.equal(calls[0].path, '/api/plugins/kanban/boards?include_archived=false');
  assert.equal(calls.at(-1)?.path, '/api/plugins/kanban/tasks/a%2Fb%20c?board=board%20one');
}

// ---------------------------------------------------------------- API: patch guards + builders (running never sent)
{
  let called = 0;
  const { client } = fakeClient(() => { called++; return { task: rawTask('t1', 'todo') }; });
  await assert.rejects(updateKanbanTask(client, 'default', 't1', { status: 'running' }),
    (e: unknown) => e instanceof KanbanStatusError);
  await assert.rejects(updateKanbanTask(client, 'default', 't1', { status: 'done' }, { currentStatus: 'triage' }),
    (e: unknown) => e instanceof KanbanStatusError);
  await assert.rejects(updateKanbanTask(client, 'default', 't1', { status: 'running' }, { currentStatus: 'ready' }),
    (e: unknown) => e instanceof KanbanStatusError);
  await assert.rejects(updateKanbanTask(client, 'default', 't1', { status: 'blocked' }, { currentStatus: 'done' }),
    (e: unknown) => e instanceof KanbanStatusError);
  await assert.rejects(updateKanbanTask(client, 'default', 't1', { status: 'todo' }, { currentStatus: 'review' }),
    (e: unknown) => e instanceof KanbanStatusError);
  await assert.rejects(updateKanbanTask(client, 'default', 't1', { status: 'scheduled' }, { currentStatus: 'ready' }),
    (e: unknown) => e instanceof KanbanStatusError);
  await assert.rejects(createKanbanTask(client, 'default', { title: '   ' }),
    (e: unknown) => e instanceof KanbanValidationError);
  await assert.rejects(addKanbanComment(client, 'default', 't1', { body: '   ' }),
    (e: unknown) => e instanceof KanbanValidationError);
  assert.equal(called, 0, 'guards must refuse before any request is sent');
  assert.throws(() => assertKanbanPatch({ title: '  ' }), (e: unknown) => e instanceof KanbanValidationError);
  assert.throws(() => assertKanbanPatch({ status: 'todo' }, 'review'), (e: unknown) => e instanceof KanbanStatusError);
  assert.throws(() => assertKanbanPatch({ status: 'scheduled' }, 'ready'), (e: unknown) => e instanceof KanbanStatusError);
}

assert.deepEqual(buildTaskPatch({ assignee: null }), { assignee: '' });
assert.deepEqual(buildTaskPatch({ assignee: '' }), { assignee: '' });
assert.deepEqual(buildTaskPatch({ assignee: '  research-bot ' }), { assignee: 'research-bot' });
assert.deepEqual(buildTaskPatch({}), {});
assert.deepEqual(
  buildTaskPatch({ status: 'blocked', blockReason: '部品待ち', priority: 2.8, title: ' 新しい ' }),
  { status: 'blocked', block_reason: '部品待ち', priority: 2, title: '新しい' },
);
assert.throws(() => buildCreateTaskBody({ title: ' ' }, 'key'), (e: unknown) => e instanceof KanbanValidationError);

{
  const calls: Recorded[] = [];
  const { client } = fakeClient((path, init) => {
    calls.push({ path, init });
    return { task: rawTask('t1', 'todo', { assignee: null }) };
  });
  const updated = await updateKanbanTask(client, 'default', 't1', { assignee: null });
  assert.equal(updated.assignee, null);
  assert.equal(calls[0].init?.method, 'PATCH');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { assignee: '' });
  assert.equal(calls[0].path, '/api/plugins/kanban/tasks/t1?board=default');
  assert.equal(calls[0].init?.headers && (calls[0].init?.headers as Record<string, string>)['Content-Type'], 'application/json');
}

{
  const bodies: Record<string, unknown>[] = [];
  const { client, calls } = fakeClient((_path, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return { task: rawTask(`new-${bodies.length}`, 'triage'), warning: 'dispatcher not running' };
  });
  const first = await createKanbanTask(client, 'default', {
    title: ' 新しいタスク ', body: '本文', assignee: 'research-bot', priority: 1, triage: true,
  });
  const second = await createKanbanTask(client, 'default', { title: '別のタスク' });
  const explicit = await createKanbanTask(client, 'default', { title: '再送タスク' }, 'fixed-idempotency-key');
  assert.equal(first.task.id, 'new-1');
  assert.equal(first.warning, 'dispatcher not running');
  assert.equal(second.task.id, 'new-2');
  assert.equal(explicit.task.id, 'new-3');
  assert.equal(bodies[0].title, '新しいタスク');
  assert.equal(bodies[0].triage, true);
  assert.equal(bodies[0].assignee, 'research-bot');
  assert.equal(typeof bodies[0].idempotency_key, 'string');
  assert.ok((bodies[0].idempotency_key as string).length > 0);
  assert.notEqual(bodies[0].idempotency_key, bodies[1].idempotency_key);
  assert.equal(bodies[2].idempotency_key, 'fixed-idempotency-key');
  assert.equal(calls[0].path, '/api/plugins/kanban/tasks?board=default');
  assert.equal(calls[0].init?.method, 'POST');
}

// Retrying an unconfirmed create reuses its key; changed content or a confirmed create gets a new key.
{
  const input = { title: '  再送タスク ', body: '本文', assignee: ' research-bot ', priority: 1.9, triage: true };
  const fingerprint = createTaskFingerprint('default', input);
  assert.equal(createTaskFingerprint(' default ', { ...input, title: '\t再送タスク' }), fingerprint);
  assert.notEqual(createTaskFingerprint('other', input), fingerprint);
  assert.notEqual(createTaskFingerprint('default', { ...input, title: '別のタスク' }), fingerprint);
  const pending = new CreateIdempotencyKeys();
  const retryKey = pending.keyFor(fingerprint);
  assert.equal(pending.keyFor(fingerprint), retryKey, 'same unconfirmed input reuses key');
  const changed = createTaskFingerprint('default', { ...input, priority: 0 });
  const changedKey = pending.keyFor(changed);
  assert.notEqual(changedKey, retryKey, 'changed input gets a new key');
  pending.resolve(fingerprint);
  const nextKey = pending.keyFor(fingerprint);
  assert.notEqual(nextKey, retryKey, 'success clears the pending key');
  pending.clear();
  assert.notEqual(pending.keyFor(fingerprint), nextKey);
}

// ---------------------------------------------------------------- unavailable classification (404 / plugin off)
const httpError = (status: number) => Object.assign(Error(`HTTP ${status}`), { status });
assert.equal(isKanbanUnavailable(httpError(404)), true);
assert.equal(isKanbanUnavailable(httpError(405)), true);
assert.equal(isKanbanUnavailable(httpError(501)), true);
assert.equal(isKanbanUnavailable(httpError(500)), false);
assert.equal(isKanbanUnavailable(httpError(409)), false);
assert.equal(isKanbanUnavailable(new KanbanUnavailableError()), true);
assert.equal(isKanbanUnavailable(new KanbanNotFoundError()), false);
assert.equal(isKanbanUnavailable(new SyntaxError('bad json')), true);
assert.equal(isKanbanUnavailable(Error('No HTTP session')), true);
assert.equal(isKanbanUnavailable(Error('network down')), false);
assert.match(kanbanErrorMessage(new KanbanUnavailableError()), /Kanban プラグイン/);
assert.match(kanbanErrorMessage(new KanbanStatusError('実行中 (running) へは直接変更できません')), /実行中/);
assert.match(kanbanErrorMessage(httpError(409)), /状態を変更できませんでした/);
assert.match(kanbanErrorMessage(new KanbanNotFoundError()), /見つかりません/);

{
  const unavailable = fakeClient(() => { throw httpError(404); });
  await assert.rejects(fetchKanbanBoards(unavailable.client),
    (e: unknown) => e instanceof KanbanUnavailableError && isKanbanUnavailable(e));
  await assert.rejects(fetchKanbanBoard(unavailable.client, 'default'),
    (e: unknown) => e instanceof KanbanUnavailableError);
  const missing = fakeClient(() => { throw httpError(404); });
  await assert.rejects(fetchKanbanTask(missing.client, 'default', 'missing'),
    (e: unknown) => e instanceof KanbanNotFoundError && !isKanbanUnavailable(e));
  await assert.rejects(deleteKanbanTask(missing.client, 'default', 'missing'),
    (e: unknown) => e instanceof KanbanNotFoundError);
  const serverError = fakeClient(() => { throw httpError(500); });
  await assert.rejects(fetchKanbanBoards(serverError.client),
    (e: unknown) => !(e instanceof KanbanUnavailableError) && !isKanbanUnavailable(e));
}

// ---------------------------------------------------------------- demo backend CRUD round trip
{
  const backend = new DemoBackend();
  const demoClient: KanbanClient = {
    requestJson: async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const response = backend.http(path, init);
      return await response.json() as T;
    },
  };

  const boardsData = await fetchKanbanBoards(demoClient);
  assert.equal(boardsData.current, 'default');
  const defaultMeta = boardsData.boards.find((b) => b.slug === 'default');
  const observatoryMeta = boardsData.boards.find((b) => b.slug === 'observatory');
  assert.ok(defaultMeta && observatoryMeta, 'demo has at least two boards');
  assert.ok(defaultMeta.total >= 8);
  assert.notEqual(defaultMeta.total, observatoryMeta.total, 'boards have different task counts');
  for (const status of ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done']) {
    assert.ok((defaultMeta.counts[status] ?? 0) >= 1, `demo default board has ${status}`);
  }

  // Switching the local selection is just passing another board slug; the server-wide current stays default.
  const observatory = await fetchKanbanBoard(demoClient, 'observatory');
  const observatoryTasks = observatory.columns.flatMap((c) => c.tasks);
  assert.equal(observatoryTasks.length, observatoryMeta.total);
  assert.equal((await fetchKanbanBoards(demoClient)).current, 'default');

  const board = await fetchKanbanBoard(demoClient, 'default');
  assert.deepEqual(board.columns.map((c) => c.name), ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done']);
  const blockedTask = board.columns.find((c) => c.name === 'blocked')!.tasks[0];
  assert.equal(blockedTask.blockReason, '望遠鏡の部品待ち');
  assert.ok(blockedTask.priority > 0);
  const readyTask = board.columns.find((c) => c.name === 'ready')!.tasks.find((t) => t.id === 'demo-k-ready')!;
  assert.equal(readyTask.commentCount, 2);
  assert.ok(board.columns.find((c) => c.name === 'running')!.tasks.some((t) => isRunning(t)));

  const assignees = await fetchKanbanAssignees(demoClient, 'default');
  assert.ok(assignees.some((a) => a.name === 'research-bot' && a.onDisk));
  assert.ok(assignees.some((a) => a.name === 'daily-helper' && a.onDisk));
  const profiles = await fetchKanbanProfiles(demoClient);
  assert.deepEqual(profiles.map((p) => p.name), ['default', 'research-bot', 'daily-helper']);
  assert.equal(profiles.find((p) => p.name === 'default')!.isDefault, true);

  const seededDetail = await fetchKanbanTask(demoClient, 'default', 'demo-k-blocked');
  assert.equal(seededDetail.task.status, 'blocked');
  assert.equal(seededDetail.task.blockReason, '望遠鏡の部品待ち');
  assert.ok(seededDetail.comments.length >= 1);
  assert.ok(seededDetail.runs.length >= 1);
  assert.ok(seededDetail.events.some((e) => e.kind === 'blocked' && e.payload?.reason === '望遠鏡の部品待ち'));

  await assert.rejects(fetchKanbanBoard(demoClient, 'missing-board'),
    (e: unknown) => e instanceof KanbanUnavailableError && isKanbanUnavailable(e));

  // Server-side rule: manual PATCH to running is refused (400), and invalid transitions 409.
  assert.throws(() => backend.http('/api/plugins/kanban/tasks/demo-k-ready?board=default', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'running' }),
  }), (e: unknown) => (e as { status?: number }).status === 400);
  assert.throws(() => backend.http('/api/plugins/kanban/tasks/demo-k-triage?board=default', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'done' }),
  }), (e: unknown) => (e as { status?: number }).status === 409);

  // create (with idempotency) → appears on board → detail shows it
  const created = await createKanbanTask(demoClient, 'default', {
    title: 'デモの新規タスク', body: '本文', assignee: 'research-bot', priority: 2, triage: true,
  });
  const newId = created.task.id;
  assert.equal(created.task.status, 'triage');
  assert.equal(created.task.assignee, 'research-bot');
  assert.equal(created.task.priority, 2);
  assert.equal(created.warning, null);
  const afterCreate = await fetchKanbanBoard(demoClient, 'default');
  assert.ok(afterCreate.columns.find((c) => c.name === 'triage')!.tasks.some((t) => t.id === newId));

  const idemPayload = { title: '重複タスク', idempotency_key: 'same-demo-key' };
  const firstDup = await demoClient.requestJson<{ task: { id: string } }>('/api/plugins/kanban/tasks?board=default', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(idemPayload),
  });
  const secondDup = await demoClient.requestJson<{ task: { id: string } }>('/api/plugins/kanban/tasks?board=default', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(idemPayload),
  });
  assert.equal(firstDup.task.id, secondDup.task.id);

  let detail = await fetchKanbanTask(demoClient, 'default', newId);
  assert.equal(detail.task.id, newId);
  assert.ok(detail.events.some((e) => e.kind === 'created'));

  // patch status (triage → ready → blocked with block_reason) and assignee (unassign sends "")
  const movedReady = await updateKanbanTask(demoClient, 'default', newId, { status: 'ready', priority: 1 }, { currentStatus: 'triage' });
  assert.equal(movedReady.status, 'ready');
  assert.equal(movedReady.priority, 1);
  const movedBlocked = await updateKanbanTask(demoClient, 'default', newId,
    { status: 'blocked', blockReason: '確認待ち' }, { currentStatus: 'ready' });
  assert.equal(movedBlocked.status, 'blocked');
  assert.equal(movedBlocked.blockReason, '確認待ち');
  const assigned = await updateKanbanTask(demoClient, 'default', newId, { assignee: 'daily-helper' }, { currentStatus: 'blocked' });
  assert.equal(assigned.assignee, 'daily-helper');
  const unassigned = await updateKanbanTask(demoClient, 'default', newId, { assignee: null }, { currentStatus: 'blocked' });
  assert.equal(unassigned.assignee, null);
  const rawAfterUnassign = await fetchKanbanTask(demoClient, 'default', newId);
  assert.equal(rawAfterUnassign.task.assignee, null);
  // demo treats null assignee as "not specified" (unchanged); "" unassigns
  const rawAssigned = await demoClient.requestJson<{ task: { assignee: string } }>(
    `/api/plugins/kanban/tasks/${newId}?board=default`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assignee: 'research-bot' }) },
  );
  assert.equal(rawAssigned.task.assignee, 'research-bot');
  const nullPatch = await demoClient.requestJson<{ task: { assignee: string } }>(
    `/api/plugins/kanban/tasks/${newId}?board=default`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assignee: null }) },
  );
  assert.equal(nullPatch.task.assignee, 'research-bot', 'null assignee is not specified');
  const emptyPatch = await demoClient.requestJson<{ task: { assignee: string | null } }>(
    `/api/plugins/kanban/tasks/${newId}?board=default`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assignee: '' }) },
  );
  assert.equal(emptyPatch.task.assignee, null);

  // comment
  await addKanbanComment(demoClient, 'default', newId, { body: 'デモのコメント', author: 'demo' });
  detail = await fetchKanbanTask(demoClient, 'default', newId);
  assert.ok(detail.comments.some((c) => c.body === 'デモのコメント' && c.author === 'demo'));
  assert.equal(detail.task.commentCount, 1);

  // delete → gone from board and detail 404
  await deleteKanbanTask(demoClient, 'default', newId);
  await assert.rejects(fetchKanbanTask(demoClient, 'default', newId),
    (e: unknown) => e instanceof KanbanNotFoundError);
  await assert.rejects(deleteKanbanTask(demoClient, 'default', newId),
    (e: unknown) => e instanceof KanbanNotFoundError);
  const afterDelete = await fetchKanbanBoard(demoClient, 'default');
  assert.ok(!afterDelete.columns.some((c) => c.tasks.some((t) => t.id === newId)));
}

// ---------------------------------------------------------------- demo backend closes active run on status change
for (const target of ['blocked', 'done'] as const) {
  const backend = new DemoBackend();
  const demoClient: KanbanClient = {
    requestJson: async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const response = backend.http(path, init);
      return await response.json() as T;
    },
  };
  const before = await fetchKanbanTask(demoClient, 'default', 'demo-k-running');
  assert.notEqual(before.task.currentRunStartedAt, null);
  const active = before.runs.find((run) => run.status === 'running');
  assert.ok(active && active.endedAt === null);
  const moved = await updateKanbanTask(demoClient, 'default', 'demo-k-running',
    target === 'blocked' ? { status: 'blocked', blockReason: '点検待ち' }
      : { status: 'done', result: '完了', summary: '実行完了' },
    { currentStatus: 'running' });
  assert.equal(moved.status, target);
  assert.equal(moved.currentRunStartedAt, null);
  const after = await fetchKanbanTask(demoClient, 'default', 'demo-k-running');
  const closed = after.runs.find((run) => run.id === active.id)!;
  assert.equal(closed.endedAt !== null, true);
  assert.equal(closed.status, target);
  assert.equal(closed.outcome, target === 'blocked' ? 'blocked' : 'completed');
  if (target === 'blocked') assert.equal(closed.summary, '点検待ち');
  const afterBoard = await fetchKanbanBoard(demoClient, 'default');
  const row = afterBoard.columns.find((column) => column.name === target)!.tasks
    .find((entry) => entry.id === 'demo-k-running');
  assert.ok(row);
  assert.equal(row.currentRunStartedAt, null);
}

console.log('OK: Kanban logic / API / demo');
