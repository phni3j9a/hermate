// bun poc/test-kanban-logic.ts — pure Kanban logic: workflow transitions, schedule markers,
// POST/PATCH body builders, and per-connection/profile/board scoping; no React Native.
import assert from 'node:assert/strict';
import {
  allowedTargets, canCommentAndRequeue, canMove, DEFAULT_WORKFLOW, fallbackWorkflow, isStage, normalizeWorkflow,
  STAGE_COPY, stageHelp, stageIcon, stageLabel,
} from '../src/hermes/kanban/workflow';
import {
  filterLinkCandidates, formatAttachmentSize, linkAncestors, linkDescendants, matchesTaskQuery,
} from '../src/features/kanban/kanban-logic';
import type { KanbanTask } from '../src/hermes/kanban/types';
import {
  buildScheduleBlockReason, formatLocalIso, parseScheduledMarker, parseUntilIso, scheduledUntilFromReason,
} from '../src/hermes/kanban/schedule';
import {
  buildClearModelPatch, buildClearReasoningPatch, buildCreateTaskBody, buildPatchBody, buildReasoningPatch,
  buildStatusPatch, buildUnassignPatch, parseConflictDetail,
} from '../src/hermes/kanban/kanban-api';
import {
  kanbanBoardStorageKey, kanbanConnectionKey, kanbanFiltersStorageKey, kanbanScopeKey, kanbanWritable,
  loadKanbanBoard, loadKanbanFilters, parseKanbanFilters, parseSelectedBoard, saveKanbanBoard, saveKanbanFilters,
  serializeKanbanFilters,
} from '../src/hermes/kanban/scope';
import { scopeOf } from '../src/storage/account-scope';
import { TEST_PROFILE_ONLY } from '../src/hermes/transport/client';

// ---------------------------------------------------------------- workflow

assert.deepEqual(DEFAULT_WORKFLOW.columns.map((c) => c.key),
  ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done']);
assert.deepEqual(DEFAULT_WORKFLOW.columns.map((c) => c.icon), ['◇', '◻', '⏱', '▶', '●', '⊘', '◎', '✓']);
assert.deepEqual(DEFAULT_WORKFLOW.columns.map((c) => c.drag_target),
  [true, true, false, true, false, true, false, true]);
assert.equal(DEFAULT_WORKFLOW.archived, 'archived');
assert.deepEqual(DEFAULT_WORKFLOW, fallbackWorkflow());
assert.deepEqual(DEFAULT_WORKFLOW.manual, {
  triage: ['ready', 'todo'],
  todo: ['ready', 'scheduled', 'triage'],
  scheduled: ['ready', 'todo', 'triage'],
  ready: ['blocked', 'done', 'review', 'scheduled', 'todo', 'triage'],
  running: ['blocked', 'done', 'ready', 'review', 'scheduled', 'todo', 'triage'],
  blocked: ['done', 'ready', 'scheduled', 'todo', 'triage'],
  review: ['done', 'ready', 'todo', 'triage'],
  done: ['ready', 'todo', 'triage'],
  archived: ['ready', 'todo', 'triage'],
});
// fallbackWorkflow hands out fresh arrays each call.
{
  const a = fallbackWorkflow(), b = fallbackWorkflow();
  a.columns.pop();
  a.manual.triage.push('running');
  assert.equal(b.columns.length, 8);
  assert.deepEqual(b.manual.triage, ['ready', 'todo']);
}
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'triage'), ['todo', 'ready']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'todo'), ['triage', 'scheduled', 'ready']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'scheduled'), ['triage', 'todo', 'ready']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'ready'), ['triage', 'todo', 'scheduled', 'blocked', 'review', 'done']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'running'), ['triage', 'todo', 'scheduled', 'ready', 'blocked', 'review', 'done']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'blocked'), ['triage', 'todo', 'scheduled', 'ready', 'done']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'review'), ['triage', 'todo', 'ready', 'done']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'done'), ['triage', 'todo', 'ready']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'archived'), ['triage', 'todo', 'ready']);
assert.deepEqual(allowedTargets(DEFAULT_WORKFLOW, 'nope'), []);
for (const key of ['triage', 'todo', 'scheduled', 'ready', 'blocked', 'review', 'done', 'archived']) {
  assert(!allowedTargets(DEFAULT_WORKFLOW, key).includes('running'), `${key} never offers running`);
}
// canMove mirrors Workflow.can_move: archive/restore always allowed, same status is not a move.
assert.equal(canMove(DEFAULT_WORKFLOW, 'triage', 'ready'), true);
assert.equal(canMove(DEFAULT_WORKFLOW, 'triage', 'blocked'), false);
assert.equal(canMove(DEFAULT_WORKFLOW, 'running', 'blocked'), true);
assert.equal(canMove(DEFAULT_WORKFLOW, 'blocked', 'todo'), true);
assert.equal(canMove(DEFAULT_WORKFLOW, 'done', 'ready'), true);
assert.equal(canMove(DEFAULT_WORKFLOW, 'archived', 'triage'), true);
assert.equal(canMove(DEFAULT_WORKFLOW, 'triage', 'archived'), true);
assert.equal(canMove(DEFAULT_WORKFLOW, 'ready', 'ready'), false);
assert.equal(canMove(DEFAULT_WORKFLOW, 'archived', 'archived'), false);
assert.equal(canMove(DEFAULT_WORKFLOW, 'triage', 'running'), false);
assert.equal(canMove(DEFAULT_WORKFLOW, 'nope', 'todo'), false);
assert.equal(canMove(DEFAULT_WORKFLOW, 'archived', 'nope'), false);
// Every manual pair agrees with allowedTargets; running is filtered even if a server lists it.
for (const col of DEFAULT_WORKFLOW.columns) {
  for (const dst of DEFAULT_WORKFLOW.columns) {
    if (dst.key === col.key) continue;
    assert.equal(canMove(DEFAULT_WORKFLOW, col.key, dst.key), allowedTargets(DEFAULT_WORKFLOW, col.key).includes(dst.key));
  }
}
{
  const rogue = normalizeWorkflow({
    columns: [{ key: 'triage', label: 'T', icon: '◇', drag_target: true }, { key: 'ready', label: 'R', icon: '▶', drag_target: true }, { key: 'running', label: 'Run', icon: '●', drag_target: false }],
    manual: { triage: ['ready', 'running'], ready: ['triage', 'running'] },
  });
  assert.deepEqual(allowedTargets(rogue, 'triage'), ['ready']);
  assert.equal(canMove(rogue, 'triage', 'running'), false);
  assert.equal(rogue.archived, 'archived');
}
assert.equal(normalizeWorkflow(null).columns.length, 8);
assert.equal(normalizeWorkflow({ columns: [] }).columns.length, 8);
assert.equal(normalizeWorkflow({ columns: [{ key: 'a' }, { key: 'a' }] }).columns.length, 8);
assert.equal(normalizeWorkflow({ columns: [{ key: 'triage' }], archived: 'gone', manual: {} }).archived, 'gone');

assert.equal(stageLabel('triage'), STAGE_COPY.triage.label);
assert.equal(stageLabel('running'), '実行中');
assert.equal(stageLabel('dashboard'), 'dashboard');
assert.equal(stageLabel('custom', normalizeWorkflow({ columns: [{ key: 'custom', label: 'Custom', icon: 'x', drag_target: true }], manual: {} })), 'Custom');
assert.match(stageHelp('blocked'), /返信を待っています/);
assert.equal(stageHelp('unknown'), '');
assert.equal(stageIcon('triage'), '◇');
assert.equal(stageIcon('done', normalizeWorkflow({ columns: [{ key: 'done', label: 'D', icon: '★', drag_target: true }], manual: {} })), '★');
assert.equal(isStage(DEFAULT_WORKFLOW, 'ready'), true);
assert.equal(isStage(DEFAULT_WORKFLOW, 'archived'), false);

// ---------------------------------------------------------------- schedule markers

{
  const d = new Date(2026, 9, 14, 9, 30, 0, 0);
  const iso = formatLocalIso(d);
  assert.match(iso, /^2026-10-14T09:30:00[+-]\d{2}:\d{2}$/);
  const offset = -d.getTimezoneOffset();
  const expectedOffset = `${offset >= 0 ? '+' : '-'}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')}:${String(Math.abs(offset) % 60).padStart(2, '0')}`;
  assert(iso.endsWith(expectedOffset), `${iso} ends with ${expectedOffset}`);
  assert.equal(parseUntilIso(iso), d.getTime());
  const withMs = new Date(2026, 9, 14, 9, 30, 5, 123);
  const isoMs = formatLocalIso(withMs);
  assert.match(isoMs, /\.123[+-]\d{2}:\d{2}$/);
  assert.equal(parseUntilIso(isoMs), withMs.getTime());

  const reason = buildScheduleBlockReason(d);
  assert.equal(reason, `SCHEDULED_UNTIL=${iso}`);
  assert.deepEqual(parseScheduledMarker(reason), { raw: iso, deadline: d.getTime() });
  assert.equal(scheduledUntilFromReason(reason), d.getTime());
  assert.equal(scheduledUntilFromReason('no marker here'), null);
  assert.equal(buildScheduleBlockReason(d.getTime()), reason);
  assert.throws(() => buildScheduleBlockReason('not a time'), /Invalid scheduled time/);
  assert.throws(() => formatLocalIso(new Date(NaN)), /Invalid date/);
}

// parseUntilIso follows Python's fromisoformat subset with local naive timestamps.
assert.equal(parseUntilIso('2026-10-14T09:30:00+03:00'), Date.UTC(2026, 9, 14, 6, 30));
assert.equal(parseUntilIso('2026-10-14T09:30:00+0900'), Date.UTC(2026, 9, 14, 0, 30));
assert.equal(parseUntilIso('2026-10-14T09:30:00-05:30'), Date.UTC(2026, 9, 14, 15, 0));
assert.equal(parseUntilIso('2026-10-14T09:30:00Z'), Date.UTC(2026, 9, 14, 9, 30));
assert.equal(parseUntilIso('2026-10-14T09:30:00z'), Date.UTC(2026, 9, 14, 9, 30));
assert.equal(parseUntilIso('2026-10-14T09:30'), new Date(2026, 9, 14, 9, 30).getTime());
assert.equal(parseUntilIso('2026-10-14 09:30'), new Date(2026, 9, 14, 9, 30).getTime());
assert.equal(parseUntilIso('2026-10-14'), new Date(2026, 9, 14, 0, 0).getTime());
assert.equal(parseUntilIso('2026-10-14T09:30:00,25+00:00'), Date.UTC(2026, 9, 14, 9, 30, 0, 250));
assert.equal(parseUntilIso('2026-10-14T09:30:00.123456+00:00'), Date.UTC(2026, 9, 14, 9, 30, 0, 123));
for (const bad of ['', 'not a date', '2026-02-30T00:00:00Z', '2026-13-01', '2026-10-14T25:00:00Z',
  '2026-10-14T09:60:00Z', '2026-10-14T09:30:00+24:00', '2026-10-14T09:30:00+09:99', '2026-10-14T09:30:00.1234567Z']) {
  assert.equal(parseUntilIso(bad), null, bad);
}

// parseScheduledMarker mirrors the marker grammar (including unreadable near-misses).
assert.deepEqual(parseScheduledMarker(null), { raw: null, deadline: null });
assert.deepEqual(parseScheduledMarker(''), { raw: null, deadline: null });
assert.deepEqual(parseScheduledMarker('ただの理由'), { raw: null, deadline: null });
{
  const raw = '2026-10-20T09:20:00+09:00';
  const deadline = Date.UTC(2026, 9, 20, 0, 20);
  for (const text of [
    `SCHEDULED_UNTIL=${raw}`,
    `SCHEDULED_UNTIL: ${raw}`,
    `SCHEDULED_UNTIL = ${raw}`,
    `明日の点検 SCHEDULED_UNTIL=${raw} を確認`,
    '`SCHEDULED_UNTIL=' + raw + '`',
    `SCHEDULED_UNTIL=${raw}.`,
    `SCHEDULED_UNTIL=${raw} - 朝の点検`,
    `SCHEDULED_UNTIL=${raw}, memo`,
  ]) {
    assert.deepEqual(parseScheduledMarker(text), { raw, deadline }, text);
  }
  assert.deepEqual(parseScheduledMarker('SCHEDULED_UNTIL=2026-10-20T09:20:00,500Z'),
    { raw: '2026-10-20T09:20:00,500Z', deadline: Date.UTC(2026, 9, 20, 9, 20, 0, 500) });
  assert.deepEqual(parseScheduledMarker('SCHEDULED_UNTIL=2026-10-20T09:20Z'),
    { raw: '2026-10-20T09:20Z', deadline: Date.UTC(2026, 9, 20, 9, 20) });
  assert.deepEqual(parseScheduledMarker('SCHEDULED_UNTIL=2026-10-20T09:20'),
    { raw: '2026-10-20T09:20', deadline: new Date(2026, 9, 20, 9, 20).getTime() });
  assert.deepEqual(parseScheduledMarker('SCHEDULED_UNTIL=2026-10-20'),
    { raw: '2026-10-20', deadline: new Date(2026, 9, 20).getTime() });
  assert.deepEqual(parseScheduledMarker('メモ SCHEDULED_UNTIL: `2026-10-20T09:20:00Z` (UTC)'),
    { raw: '2026-10-20T09:20:00Z', deadline: Date.UTC(2026, 9, 20, 9, 20) });
}
for (const [text, raw] of [
  ['SCHEDULED_UNTIL 2026-10-20T09:20:00Z', '2026-10-20T09:20:00Z'],
  ['SCHEDULED_UNTIL=2026-10-20 9:20', '2026-10-20'],
  ['SCHEDULED_UNTIL=2026-10-20T09:20:00.1234567Z', '2026-10-20T09:20:00.1234567Z'],
  ['SCHEDULED_UNTIL=2026-10-20T14:20:00+24:00', '2026-10-20T14:20:00+24:00'],
  ['SCHEDULED_UNTIL=2026-13-40', '2026-13-40'],
  ['SCHEDULED_UNTIL=2026-10-20T09:20:00Zmore', '2026-10-20T09:20:00Zmore'],
  ['SCHEDULED_UNTIL=', ''],
] as const) {
  const parsed = parseScheduledMarker(text);
  assert.equal(parsed.deadline, null, text);
  assert.equal(parsed.raw, raw, text);
}

// ---------------------------------------------------------------- PATCH / POST builders

assert.deepEqual(buildCreateTaskBody({ title: '  夕方の点検  ' }), {
  title: '夕方の点検', priority: 0, parents: [], triage: false, goal_mode: false,
});
assert.throws(() => buildCreateTaskBody({ title: '   ' }), /title is required/);

{
  const body = buildCreateTaskBody({
    title: ' 朝の点検 ', body: ' 本文 ', assignee: ' daily-helper ', tenant: ' 基地 ',
    priority: 3.9, workspaceKind: ' dir ', workspacePath: ' /srv/demo ', parents: [' t_a ', '', 't_b'],
    stage: 'triage', idempotencyKey: ' key-1 ', maxRuntimeSeconds: 1200.7,
    skills: [' demo-notes ', '', 'demo-notes', 'star-map'],
    goalMode: true, goalMaxTurns: 4.2, modelOverride: ' Luna Plus ', providerOverride: ' moon-demo ',
    reasoningEffort: ' high ', projectId: ' demo-library ',
  });
  assert.deepEqual(body, {
    title: '朝の点検', priority: 3, parents: ['t_a', 't_b'], triage: true, goal_mode: true,
    body: '本文', assignee: 'daily-helper', tenant: '基地', workspace_kind: 'dir', workspace_path: '/srv/demo',
    idempotency_key: 'key-1', max_runtime_seconds: 1200, skills: ['demo-notes', 'demo-notes', 'star-map'],
    goal_max_turns: 4, model_override: 'Luna Plus', provider_override: 'moon-demo',
    reasoning_effort: 'high', project_id: 'demo-library',
  });
  // No unknown keys, and optional fields stay out when unset.
  const minimal = buildCreateTaskBody({ title: 'x' });
  const allowed = new Set(['title', 'body', 'assignee', 'tenant', 'priority', 'workspace_kind', 'workspace_path',
    'parents', 'triage', 'idempotency_key', 'max_runtime_seconds', 'skills', 'goal_mode', 'goal_max_turns',
    'model_override', 'provider_override', 'reasoning_effort', 'project_id']);
  for (const key of Object.keys(body)) assert(allowed.has(key), key);
  for (const key of Object.keys(minimal)) assert(allowed.has(key), key);
  assert(!('idempotency_key' in minimal) && !('skills' in minimal) && !('model_override' in minimal));
  assert.equal(buildCreateTaskBody({ title: 'x', stage: 'ready', triage: true }).triage, false, 'stage wins over triage flag');
  assert.equal(buildCreateTaskBody({ title: 'x', triage: true }).triage, true);
  assert.equal(buildCreateTaskBody({ title: 'x', stage: 'triage' }).triage, true);
}
assert.throws(() => buildCreateTaskBody({ title: 'x', providerOverride: 'moon-demo' }), /provider_override requires a model_override/);

// PATCH semantics: unassign = "", explicit clears, `none` is a real reasoning effort.
assert.deepEqual(buildPatchBody({ assignee: null }), { assignee: '' });
assert.deepEqual(buildPatchBody({ assignee: '' }), { assignee: '' });
assert.deepEqual(buildPatchBody({ assignee: '  research-bot ' }), { assignee: 'research-bot' });
assert.deepEqual(buildUnassignPatch(), { assignee: '' });
assert.deepEqual(buildPatchBody({ modelOverride: null }), { clear_model_override: true });
assert.deepEqual(buildPatchBody({ clearModelOverride: true }), { clear_model_override: true });
assert.deepEqual(buildPatchBody({ modelOverride: '  ' }), { clear_model_override: true });
assert.deepEqual(buildPatchBody({ modelOverride: ' Luna Plus ', providerOverride: ' moon-demo ' }),
  { model_override: 'Luna Plus', provider_override: 'moon-demo' });
assert.deepEqual(buildPatchBody({ modelOverride: 'Luna Plus' }), { model_override: 'Luna Plus' });
assert.deepEqual(buildClearModelPatch(), { clear_model_override: true });
assert.throws(() => buildPatchBody({ providerOverride: 'moon-demo' }), /provider_override requires a model_override/);
assert.throws(() => buildPatchBody({ clearModelOverride: true, providerOverride: 'moon-demo' }), /provider_override requires a model_override/);
assert.deepEqual(buildPatchBody({ reasoningEffort: 'none' }), { reasoning_effort: 'none' });
assert.deepEqual(buildPatchBody({ reasoningEffort: ' high ' }), { reasoning_effort: 'high' });
assert.deepEqual(buildPatchBody({ reasoningEffort: null }), { clear_reasoning_effort: true });
assert.deepEqual(buildPatchBody({ reasoningEffort: '' }), { clear_reasoning_effort: true });
assert.deepEqual(buildPatchBody({ clearReasoningEffort: true }), { clear_reasoning_effort: true });
assert.deepEqual(buildPatchBody({ clearReasoningEffort: true, reasoningEffort: 'high' }), { clear_reasoning_effort: true });
assert.deepEqual(buildClearReasoningPatch(), { clear_reasoning_effort: true });
assert.deepEqual(buildReasoningPatch(' none '), { reasoning_effort: 'none' });

{
  const plain = buildPatchBody({
    title: ' 新しい題名 ', body: '本文', priority: 2.8, result: '完了', summary: '要約',
    metadata: { a: 1 }, blockReason: '理由', assignee: 'default',
  });
  assert.deepEqual(plain, {
    title: ' 新しい題名 ', body: '本文', priority: 2, result: '完了', summary: '要約',
    metadata: { a: 1 }, block_reason: '理由', assignee: 'default',
  });
  assert.deepEqual(buildPatchBody({ modelOverride: 'Luna Plus', reasoningEffort: 'none' }),
    { model_override: 'Luna Plus', reasoning_effort: 'none' });
  assert.equal('clear_model_override' in buildPatchBody({ modelOverride: 'Luna Plus' }), false);
  assert.equal('clear_reasoning_effort' in buildPatchBody({ reasoningEffort: 'none' }), false);
}
{
  const when = new Date(2026, 9, 14, 9, 30, 0, 0);
  const scheduled = buildPatchBody({ status: 'scheduled', scheduledUntil: when });
  assert.equal(scheduled.status, 'scheduled');
  assert.equal(scheduled.block_reason, `SCHEDULED_UNTIL=${formatLocalIso(when)}`);
  assert.equal(parseScheduledMarker(scheduled.block_reason).deadline, when.getTime());
  assert.deepEqual(buildPatchBody({ status: 'scheduled', blockReason: 'until later' }),
    { status: 'scheduled', block_reason: 'until later' });
  assert.deepEqual(buildPatchBody({ status: 'scheduled' }), { status: 'scheduled' });
  assert.throws(() => buildPatchBody({ status: 'running' }), /Cannot set status to 'running' directly/);
}
{
  const status = buildStatusPatch('scheduled', { until: new Date(2026, 9, 14, 9, 30, 0, 0) });
  assert.equal(status.status, 'scheduled');
  assert.match(status.block_reason ?? '', /^SCHEDULED_UNTIL=2026-10-14T09:30:00[+-]\d{2}:\d{2}$/);
  assert.deepEqual(buildStatusPatch('scheduled', { blockReason: 'SCHEDULED_UNTIL=2026-10-14T09:30:00+09:00' }),
    { status: 'scheduled', block_reason: 'SCHEDULED_UNTIL=2026-10-14T09:30:00+09:00' });
  assert.throws(() => buildStatusPatch('scheduled'), /requires an until time or block reason/);
  assert.deepEqual(buildStatusPatch('blocked', { blockReason: '入力待ち' }), { status: 'blocked', block_reason: '入力待ち' });
  assert.deepEqual(buildStatusPatch('blocked'), { status: 'blocked' });
  assert.deepEqual(buildStatusPatch('ready'), { status: 'ready' });
  assert.deepEqual(buildStatusPatch('archived'), { status: 'archived' });
  assert.throws(() => buildStatusPatch('running'), /Cannot set status to 'running' directly/);
}

// ---------------------------------------------------------------- 409 blocker parsing

{
  const detail = "Cannot move to 'ready': blocked by parent(s) not done — '月面の灯り' (t_p1, status=todo), 'It\\'s done' (t_p2, status=blocked)";
  assert.deepEqual(parseConflictDetail(detail), {
    raw: detail, reason: 'parents', target: 'ready',
    blockers: [{ title: '月面の灯り', id: 't_p1', status: 'todo' }, { title: "It's done", id: 't_p2', status: 'blocked' }],
  });
  assert.deepEqual(parseConflictDetail('Cannot move to \'ready\': blocked by parent(s) not done — ').blockers, []);
  // Python !r switches to double quotes when a title contains an apostrophe.
  const doubleQuoted = `Cannot move to 'ready': blocked by parent(s) not done — "Alice's Task" (t_p2, status=todo), '月面の灯り' (t_p1, status=ready)`;
  assert.deepEqual(parseConflictDetail(doubleQuoted), {
    raw: doubleQuoted, reason: 'parents', target: 'ready',
    blockers: [{ title: "Alice's Task", id: 't_p2', status: 'todo' }, { title: '月面の灯り', id: 't_p1', status: 'ready' }],
  });
  const unsat = "cannot move t_c1 to 'done': unsatisfied parent dependencies: t_p1 (ready), t_p2 (blocked); complete the parents first (done or archived)";
  assert.deepEqual(parseConflictDetail(unsat), {
    raw: unsat, reason: 'unsatisfied-parents', target: 'done',
    blockers: [{ id: 't_p1', status: 'ready' }, { id: 't_p2', status: 'blocked' }],
  });
  const reviewUnsat = "cannot move t_c1 to 'review': unsatisfied parent dependencies: t_p1 (todo); complete the parents first (done or archived)";
  assert.equal(parseConflictDetail(reviewUnsat).target, 'review');
  const transition = "status transition to 'blocked' not valid from current state";
  assert.deepEqual(parseConflictDetail(transition), { raw: transition, reason: 'transition', target: 'blocked', blockers: [] });
  const reassign = 'cannot reassign t_r1: currently running (claimed). Wait for completion or reclaim the stale lock first.';
  assert.deepEqual(parseConflictDetail(reassign), { raw: reassign, reason: 'reassign-running', blockers: [] });
  assert.deepEqual(parseConflictDetail('something else'), { raw: 'something else', reason: 'unknown', blockers: [] });
}

// ---------------------------------------------------------------- scoping

{
  const snap = { origin: 'https://gw.example', username: 'Alice', devAttach: false, runtime: null, issuer: null, subject: 'u1', demo: false };
  assert.equal(kanbanConnectionKey(snap), 'https://gw.example\nAlice');
  assert.notEqual(kanbanConnectionKey({ ...snap, username: 'Bob' }), kanbanConnectionKey(snap));
  assert.notEqual(kanbanConnectionKey({ ...snap, origin: 'https://other.example' }), kanbanConnectionKey(snap));
  assert.equal(kanbanConnectionKey({ ...snap, issuer: 'oidc', subject: 'sub-1' }), scopeOf({ ...snap, issuer: 'oidc', subject: 'sub-1' }));
  assert.match(kanbanConnectionKey({ ...snap, issuer: 'oidc', subject: 'sub-1' }), /^acct1\|/);
  assert.equal(kanbanConnectionKey({ ...snap, username: null, devAttach: true, runtime: { instance_id: 'dev-1' } as never }),
    'dev-attach\ndev-1');
  assert.equal(kanbanConnectionKey({ ...snap, username: null, devAttach: true, runtime: null }), 'dev-attach\n');
  assert.notEqual(kanbanConnectionKey({ ...snap, demo: true }), kanbanConnectionKey(snap));

  const k1 = kanbanScopeKey(snap, 'default', 'default');
  assert.equal(k1, kanbanScopeKey(snap, 'default', 'default'));
  assert.notEqual(k1, kanbanScopeKey(snap, 'research-bot', 'default'));
  assert.notEqual(k1, kanbanScopeKey(snap, 'default', 'library'));
  assert.notEqual(k1, kanbanScopeKey({ ...snap, username: 'Bob' }, 'default', 'default'));
  assert.notEqual(kanbanScopeKey(snap, 'a|b', 'c'), kanbanScopeKey(snap, 'a', 'b|c'));
  assert.equal(kanbanScopeKey(snap, '  ', ''), kanbanScopeKey(snap));

  assert.equal(TEST_PROFILE_ONLY, false);
  assert.equal(kanbanWritable({ devAttach: false, demo: true, writable: false }), true, 'demo stays writable');
  assert.equal(kanbanWritable({ devAttach: false, demo: false, writable: true }), !TEST_PROFILE_ONLY,
    'TEST_PROFILE_ONLY hides Kanban writes up front');
  assert.equal(kanbanWritable({ devAttach: false, demo: false, writable: false }), false);
  assert.equal(kanbanWritable({ devAttach: true, demo: false, writable: true }), false);

  assert.equal(parseSelectedBoard(null), '');
  assert.equal(parseSelectedBoard('  library '), 'library');
  assert.deepEqual(parseKanbanFilters(null), { assignee: '', tenant: '', includeArchived: false });
  assert.deepEqual(parseKanbanFilters('{not json'), { assignee: '', tenant: '', includeArchived: false });
  assert.deepEqual(parseKanbanFilters('[1]'), { assignee: '', tenant: '', includeArchived: false });
  assert.deepEqual(parseKanbanFilters(JSON.stringify({ assignee: ' research-bot ', tenant: ' 基地 ', includeArchived: true, x: 1 })),
    { assignee: 'research-bot', tenant: '基地', includeArchived: true });
  assert.deepEqual(parseKanbanFilters(JSON.stringify({ includeArchived: 'yes' })), { assignee: '', tenant: '', includeArchived: false });
  assert.equal(serializeKanbanFilters({ assignee: ' default ', tenant: ' 図書館 ', includeArchived: true }),
    JSON.stringify({ assignee: 'default', tenant: '図書館', includeArchived: true }));

  const map = new Map<string, string>();
  const storage = {
    async getItem(key: string) { return map.get(key) ?? null; },
    async setItem(key: string, value: string) { map.set(key, value); },
  };
  assert.equal(kanbanBoardStorageKey(snap, 'default').startsWith('hermate.kanban.board.v1:'), true);
  assert.equal(kanbanFiltersStorageKey(snap, 'default', 'library').startsWith('hermate.kanban.filters.v1:'), true);
  assert.equal(await loadKanbanBoard(storage, snap, 'default'), '');
  assert.deepEqual(await loadKanbanFilters(storage, snap, 'default', 'default'), { assignee: '', tenant: '', includeArchived: false });
  await saveKanbanBoard(storage, snap, 'default', ' library ');
  assert.equal(await loadKanbanBoard(storage, snap, 'default'), 'library');
  assert.equal(await loadKanbanBoard(storage, snap, 'research-bot'), '', 'profiles keep separate selection');
  assert.equal(await loadKanbanBoard(storage, { ...snap, username: 'Bob' }, 'default'), '', 'accounts keep separate selection');
  await saveKanbanFilters(storage, snap, 'default', 'library', { assignee: 'default', tenant: '図書館', includeArchived: true });
  assert.deepEqual(await loadKanbanFilters(storage, snap, 'default', 'library'), { assignee: 'default', tenant: '図書館', includeArchived: true });
  assert.deepEqual(await loadKanbanFilters(storage, snap, 'default', 'default'), { assignee: '', tenant: '', includeArchived: false }, 'boards keep separate filters');
  assert.deepEqual(await loadKanbanFilters(storage, snap, 'research-bot', 'library'), { assignee: '', tenant: '', includeArchived: false });
  map.set(kanbanBoardStorageKey(snap, 'default'), '  default  ');
  assert.equal(await loadKanbanBoard(storage, snap, 'default'), 'default');
  map.set(kanbanFiltersStorageKey(snap, 'default', 'library'), 'garbage');
  assert.deepEqual(await loadKanbanFilters(storage, snap, 'default', 'library'), { assignee: '', tenant: '', includeArchived: false });
}


// ---------------------------------------------------------------- comment & requeue predicate

{
  for (const status of ['blocked', 'review', 'scheduled', 'todo', 'triage', 'done', 'archived']) {
    assert.equal(canCommentAndRequeue(status), true, status);
  }
  for (const status of ['running', 'ready', 'unknown', '', null, undefined]) {
    assert.equal(canCommentAndRequeue(status), false, String(status));
  }
  const custom = normalizeWorkflow({
    columns: [{ key: 'ready', label: 'R', drag_target: true }, { key: 'blocked', label: 'B', drag_target: true }],
    manual: { blocked: ['ready'] },
  });
  assert.equal(canCommentAndRequeue('blocked', custom), true);
  assert.equal(canCommentAndRequeue('ready', custom), false);
}

// ---------------------------------------------------------------- link candidates + attachment size

{
  const tasks = [
    { id: 't_a', title: 'A', body: 'alpha', status: 'ready' },
    { id: 't_b', title: 'B', body: 'beta', status: 'todo' },
    { id: 't_c', title: 'C', body: 'gamma', status: 'ready' },
    { id: 't_d', title: 'D', body: 'delta', status: 'running' },
    { id: 't_e', title: 'E', body: 'archive', status: 'archived' },
    { id: 't_f', title: 'F', body: 'alpha two', status: 'blocked' },
  ] as KanbanTask[];
  // Graph: A -> B, B -> C, A -> D. So A's descendants are B, C, D; C's ancestors are B, A.
  const edges = [
    { parent: 't_a', child: 't_b' },
    { parent: 't_b', child: 't_c' },
    { parent: 't_a', child: 't_d' },
  ];
  assert.deepEqual([...linkDescendants(edges, 't_a')].sort(), ['t_b', 't_c', 't_d']);
  assert.deepEqual([...linkAncestors(edges, 't_c')].sort(), ['t_a', 't_b']);
  assert.deepEqual([...linkDescendants(edges, 't_f')], []);
  assert.deepEqual([...linkAncestors(edges, 't_a')], []);

  // Picking a parent for C: exclude self, existing parent B, and descendants of C (none);
  // A is an ancestor and allowed, running D allowed, archived E hidden.
  assert.deepEqual(
    filterLinkCandidates(tasks, { selfId: 't_c', direction: 'parent', edges, selfStatus: 'ready' }).map((t) => t.id),
    ['t_a', 't_d', 't_f'],
  );
  // Existing direct parent is excluded even without edges; existingIds works without edges.
  assert.deepEqual(
    filterLinkCandidates(tasks, { selfId: 't_c', direction: 'parent', existingIds: ['t_b'] }).map((t) => t.id),
    ['t_a', 't_d', 't_f'],
  );
  // Picking a child for A: exclude self, existing children B and D; C is already a grandchild
  // and a direct A -> C edge does not cycle, F allowed, archived E hidden.
  assert.deepEqual(
    filterLinkCandidates(tasks, { selfId: 't_a', direction: 'child', edges, selfStatus: 'ready' }).map((t) => t.id),
    ['t_c', 't_f'],
  );
  // Child candidates never include a running task.
  assert.deepEqual(
    filterLinkCandidates(tasks, { selfId: 't_f', direction: 'child', edges }).map((t) => t.id),
    ['t_a', 't_b', 't_c'],
  );
  // A running task cannot gain a parent (server refuses linking to a running child).
  assert.deepEqual(
    filterLinkCandidates(tasks, { selfId: 't_d', direction: 'parent', edges, selfStatus: 'running' }),
    [],
  );
  // Search is title/body/id and combines with exclusions; includeArchived shows archived cards.
  assert.deepEqual(
    filterLinkCandidates(tasks, { selfId: 't_c', direction: 'parent', edges, query: 'ALPHA' }).map((t) => t.id),
    ['t_a', 't_f'],
  );
  assert.deepEqual(
    filterLinkCandidates(tasks, { selfId: 't_c', direction: 'parent', edges, query: 'archive', includeArchived: true })
      .map((t) => t.id),
    ['t_e'],
  );
  assert.deepEqual(
    filterLinkCandidates(tasks, { selfId: 't_c', direction: 'parent', edges, query: 't_f' }).map((t) => t.id),
    ['t_f'],
  );
  assert.deepEqual(filterLinkCandidates(tasks, { selfId: '', direction: 'parent' }), []);
  assert.equal(matchesTaskQuery(tasks[0]!, 'alpha'), true);

  assert.equal(formatAttachmentSize(null), '');
  assert.equal(formatAttachmentSize(-1), '');
  assert.equal(formatAttachmentSize(0), '0 B');
  assert.equal(formatAttachmentSize(512), '512 B');
  assert.equal(formatAttachmentSize(1536), '2 KB');
  assert.equal(formatAttachmentSize(25 * 1024 * 1024), '25 MB');
  assert.equal(formatAttachmentSize(1.25 * 1024 * 1024), '1.3 MB');
  assert.equal(formatAttachmentSize(12 * 1024 * 1024), '12 MB');
}

console.log('kanban logic: workflow, schedule, patch/post builders, conflicts and scoping OK');
