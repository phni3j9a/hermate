// bun poc/test-kanban-ui-logic.ts — pure Kanban UI logic: search/filters, column paging,
// schedule presets/parsing, create-stage selection, error/conflict copy and small helpers.
import assert from 'node:assert/strict';
import {
  REASONING_EFFORT_OPTIONS, assigneeMatches, autoAssigneeName, columnIndexAtOffset, columnOffsetFor,
  columnWidthFor, conflictText, createIdempotencyKey, createPayloadSignature, createStages, defaultAssigneeName,
  defaultCreateStage, describeKanbanFailure, filterKanbanTasks, formatDateTimeInput, formatScheduleShort, formatTaskTime,
  hasActiveFilters, isValidCreateStage, matchesTaskQuery, openTaskCount, overrideDraftFromTask, overridePatch,
  parseDateTimeInput, pillScrollX, reasoningEffortLabel, retryIdempotencyKey, schedulePresets, shortTaskId,
  stageMovePatch, stepPriority, taskBlockedReason, taskScheduledUntilMs, titleBodyPatch, UNASSIGNED_FILTER,
  validateDateTimeInput,
} from '../src/features/kanban/kanban-logic';
import {
  KanbanConflict, KanbanLinkError, KanbanReadOnly, KanbanRequestError, KanbanUnsupported, buildPatchBody,
} from '../src/hermes/kanban/kanban-api';
import { buildScheduleBlockReason } from '../src/hermes/kanban/schedule';
import { DEFAULT_WORKFLOW, fallbackWorkflow, normalizeWorkflow } from '../src/hermes/kanban/workflow';
import type { KanbanEvent, KanbanTask } from '../src/hermes/kanban/types';

const task = (over: Partial<KanbanTask> & { id: string; title: string }): KanbanTask => ({
  id: over.id, title: over.title, body: over.body ?? null, assignee: over.assignee ?? null,
  status: over.status ?? 'todo', priority: over.priority ?? 0, created_by: 'demo',
  created_at: 1000, started_at: null, completed_at: null, workspace_kind: 'scratch',
  workspace_path: null, claim_lock: null, claim_expires: null, tenant: over.tenant ?? null,
  ...over,
});

// ---------------------------------------------------------------- search + filters

const cards = [
  task({ id: 't_a1b2c3d4', title: '夜の読み聞かせ会の案内ポスター', body: '月の石のランタンを使う', assignee: null, tenant: '図書館' }),
  task({ id: 't_b2c3d4e5', title: 'Luna Plus の設定', body: 'MODEL override を確認', assignee: 'Research-Bot', tenant: '観測所', status: 'ready' }),
  task({ id: 't_c3d4e5f6', title: '先月の蔵書点検メモ', body: null, assignee: 'default', tenant: '図書館', status: 'archived' }),
];
assert(matchesTaskQuery(cards[0], '読み聞かせ'));
assert(matchesTaskQuery(cards[0], 't_a1b2'), 'id matches');
assert(matchesTaskQuery(cards[1], 'luna plus'), 'title case-insensitive');
assert(matchesTaskQuery(cards[1], 'model'), 'body case-insensitive');
assert(matchesTaskQuery(cards[0], '　'), 'blank query matches all');
assert(!matchesTaskQuery(cards[0], '望遠鏡'));
assert(matchesTaskQuery({ id: 'x', title: 'ＡＢＣ', body: null }, 'abc'), 'NFKC folding');
assert(assigneeMatches(null, ''));
assert(assigneeMatches('research-bot', 'Research-Bot'), 'case-insensitive assignee');
assert(assigneeMatches(null, UNASSIGNED_FILTER));
assert(assigneeMatches('', UNASSIGNED_FILTER));
assert(!assigneeMatches('default', UNASSIGNED_FILTER));
assert.equal(filterKanbanTasks(cards).length, 2, 'archived hidden by default');
assert.equal(filterKanbanTasks(cards, { includeArchived: true }).length, 3);
assert.deepEqual(filterKanbanTasks(cards, { assignee: UNASSIGNED_FILTER }).map((t) => t.id), ['t_a1b2c3d4']);
assert.deepEqual(filterKanbanTasks(cards, { assignee: 'research-bot' }).map((t) => t.id), ['t_b2c3d4e5']);
assert.deepEqual(filterKanbanTasks(cards, { tenant: '図書館', includeArchived: true }).map((t) => t.id), ['t_a1b2c3d4', 't_c3d4e5f6']);
assert.deepEqual(filterKanbanTasks(cards, { query: 'model' }).map((t) => t.id), ['t_b2c3d4e5']);
assert.equal(hasActiveFilters({ assignee: '', tenant: '', includeArchived: false }), false);
assert(hasActiveFilters({ assignee: 'default', tenant: '', includeArchived: false }));
assert(hasActiveFilters({ assignee: '', tenant: '基地', includeArchived: false }));
assert(hasActiveFilters({ assignee: '', tenant: '', includeArchived: true }));

// ---------------------------------------------------------------- column paging

assert.equal(columnWidthFor(393), 322);
assert.equal(columnWidthFor(320), 262);
assert.equal(columnWidthFor(768), 560);
assert.equal(columnWidthFor(0), columnWidthFor(393));
assert.equal(columnWidthFor(NaN), columnWidthFor(393));
assert(columnWidthFor(393) < 393 - 40, 'leaves a peek of the neighbour column');
assert.equal(columnOffsetFor(0, 322), 0);
assert.equal(columnOffsetFor(2, 322), 668);
assert.equal(columnOffsetFor(2, 322, 10), 664);
assert.equal(columnIndexAtOffset(0, 322, 8), 0);
assert.equal(columnIndexAtOffset(668, 322, 8), 2);
assert.equal(columnIndexAtOffset(500, 322, 8), 1);
assert.equal(columnIndexAtOffset(99999, 322, 8), 7);
assert.equal(columnIndexAtOffset(-50, 322, 8), 0);
assert.equal(columnIndexAtOffset(100, 322, 0), 0);
assert.equal(pillScrollX(0, 80, 300), 0);
assert.equal(pillScrollX(400, 80, 300), 290);
assert.equal(pillScrollX(NaN, 80, 300), 0);

// ---------------------------------------------------------------- schedule presets / parsing

const wedMorning = new Date(2026, 9, 14, 10, 0, 0, 0).getTime();
assert.equal(new Date(wedMorning).getDay(), 3);
const presets = schedulePresets(wedMorning);
assert.deepEqual(presets.map((p) => p.label), ['1時間後', '今夜 21:00', '明日 9:00', '来週月曜 9:00']);
assert.equal(formatDateTimeInput(presets[0]!.at), '2026-10-14 11:00');
assert.equal(formatDateTimeInput(presets[1]!.at), '2026-10-14 21:00');
assert.equal(formatDateTimeInput(presets[2]!.at), '2026-10-15 09:00');
assert.equal(formatDateTimeInput(presets[3]!.at), '2026-10-19 09:00');
for (const p of presets) assert(p.at > wedMorning, `${p.label} is in the future`);

const lateNight = new Date(2026, 9, 14, 21, 30, 0, 0).getTime();
const late = schedulePresets(lateNight);
assert.equal(late[1]!.label, '明日 21:00');
assert.equal(formatDateTimeInput(late[1]!.at), '2026-10-15 21:00');
assert(late.every((p) => p.at > lateNight));

const monday = new Date(2026, 9, 19, 8, 0, 0, 0).getTime();
assert.equal(new Date(monday).getDay(), 1);
assert.equal(formatDateTimeInput(schedulePresets(monday)[3]!.at), '2026-10-26 09:00', '来週月曜 is a week out on Mondays');
const sunday = new Date(2026, 9, 18, 12, 0, 0, 0).getTime();
assert.equal(formatDateTimeInput(schedulePresets(sunday)[3]!.at), '2026-10-19 09:00', 'from Sunday, next Monday is tomorrow');

const fixed = new Date(2026, 9, 14, 9, 30, 0, 0).getTime();
assert.equal(formatDateTimeInput(fixed), '2026-10-14 09:30');
assert.equal(parseDateTimeInput('2026-10-14 09:30'), fixed);
assert.equal(parseDateTimeInput('2026/10/14 9:30'), fixed);
assert.equal(parseDateTimeInput('2026-10-14T09:30'), fixed);
assert.equal(parseDateTimeInput('2026-02-30 09:30'), null);
assert.equal(parseDateTimeInput('2026-10-14'), null);
assert.equal(parseDateTimeInput('not a date'), null);
assert.equal(formatScheduleShort(fixed), '10/14 09:30');
assert.equal(formatDateTimeInput(NaN), '');
assert.deepEqual(validateDateTimeInput('', wedMorning), { ok: false, error: '予定日時を入力してください' });
assert.deepEqual(validateDateTimeInput('tomorrow', wedMorning), { ok: false, error: '日時は YYYY-MM-DD HH:mm の形式で入力してください' });
assert.deepEqual(validateDateTimeInput('2026-10-14 09:00', wedMorning), { ok: false, error: '未来の日時を指定してください' });
assert.deepEqual(validateDateTimeInput('2026-10-14 10:00', wedMorning), { ok: false, error: '未来の日時を指定してください' });
assert.deepEqual(validateDateTimeInput('2026-10-14 10:01', wedMorning), { ok: true, at: new Date(2026, 9, 14, 10, 1).getTime() });

assert.equal(taskScheduledUntilMs({ status: 'scheduled', scheduled_until: 1760000000, latest_summary: null }), 1760000000 * 1000);
const markerAt = new Date(2026, 9, 14, 7, 30, 0, 0);
assert.equal(taskScheduledUntilMs({ status: 'scheduled', latest_summary: buildScheduleBlockReason(markerAt), scheduled_until: null }), markerAt.getTime());
assert.equal(taskScheduledUntilMs({ status: 'scheduled', latest_summary: 'just text', scheduled_until: null }), null);
assert.equal(taskScheduledUntilMs({ status: 'ready', scheduled_until: 1760000000, latest_summary: buildScheduleBlockReason(markerAt) }), null,
  'a lingering schedule is hidden outside scheduled');
assert.equal(taskBlockedReason({ status: 'blocked', latest_summary: '  会場の予約を確認してください  ' }), '会場の予約を確認してください');
assert.equal(taskBlockedReason({ status: 'blocked', latest_summary: null }), null);
assert.equal(taskBlockedReason({ status: 'ready', latest_summary: '古いブロック理由' }), null,
  'a lingering block reason is hidden outside blocked');
{
  const events = (kind: string, reason: string | null, id: number): KanbanEvent => ({
    id, task_id: 't', kind, payload: { reason }, created_at: id, run_id: null,
  });
  const oldMarker = new Date(2026, 8, 1, 7, 30, 0, 0);
  assert.equal(taskScheduledUntilMs(
    { status: 'scheduled', scheduled_until: null, latest_summary: buildScheduleBlockReason(oldMarker) },
    [events('scheduled', buildScheduleBlockReason(markerAt), 1)],
  ), markerAt.getTime(), 'the latest scheduled event reason wins over latest_summary');
  assert.equal(taskScheduledUntilMs(
    { status: 'scheduled', scheduled_until: null, latest_summary: buildScheduleBlockReason(oldMarker) },
    [events('scheduled', null, 1)],
  ), null, 'a latest scheduled event without a marker does not fall back to a stale summary');
  assert.equal(taskBlockedReason(
    { status: 'blocked', latest_summary: '古い理由' },
    [events('blocked', '最初の理由', 1), events('unblocked', null, 2), events('blocked', ' 最新の理由 ', 3)],
  ), '最新の理由');
  assert.equal(taskBlockedReason(
    { status: 'blocked', latest_summary: '古い理由' },
    [events('blocked', null, 1)],
  ), null, 'a latest blocked event without a reason does not reuse a stale summary');
}

// ---------------------------------------------------------------- create stage + helpers

assert.deepEqual(createStages(DEFAULT_WORKFLOW), ['triage', 'todo', 'scheduled', 'ready', 'blocked', 'done']);
assert(!isValidCreateStage(DEFAULT_WORKFLOW, 'running'));
assert(!isValidCreateStage(DEFAULT_WORKFLOW, 'review'));
assert(!isValidCreateStage(DEFAULT_WORKFLOW, 'archived'));
assert(isValidCreateStage(DEFAULT_WORKFLOW, 'ready'));
assert.equal(defaultCreateStage(DEFAULT_WORKFLOW, 'ready'), 'ready');
assert.equal(defaultCreateStage(DEFAULT_WORKFLOW, 'blocked'), 'blocked');
assert.equal(defaultCreateStage(DEFAULT_WORKFLOW, 'running'), 'triage');
assert.equal(defaultCreateStage(DEFAULT_WORKFLOW, 'review'), 'triage');
assert.equal(defaultCreateStage(DEFAULT_WORKFLOW, 'archived'), 'triage');
assert.equal(defaultCreateStage(DEFAULT_WORKFLOW, null), 'triage');
const noTriage = normalizeWorkflow({ columns: [{ key: 'todo', label: 'Todo' }, { key: 'ready', label: 'Ready' }], manual: {} });
assert.equal(defaultCreateStage(noTriage, 'running'), 'todo');
assert.equal(defaultCreateStage(noTriage, 'ready'), 'ready');
const custom = normalizeWorkflow({ columns: [{ key: 'idea', label: 'Idea' }], manual: { idea: ['done'] } });
assert.deepEqual(createStages(custom), ['idea']);
assert.equal(defaultCreateStage(custom, 'running'), 'idea');
assert.deepEqual(createStages(fallbackWorkflow()), createStages(DEFAULT_WORKFLOW));

assert.equal(stepPriority(0, 1), 1);
assert.equal(stepPriority(2, -1), 1);
assert.equal(stepPriority(0, -1), 0);
assert.equal(stepPriority(1.8, 1), 2);
assert.equal(stepPriority(NaN, 1), 1);
assert.equal(shortTaskId('t_a1b2c3d4'), 'a1b2c3');
assert.equal(shortTaskId('custom-task-id'), 'custom');
assert.equal(shortTaskId(''), '');
assert.equal(defaultAssigneeName([{ name: 'research-bot', is_default: false }, { name: 'luna', is_default: true }]), 'luna');
assert.equal(defaultAssigneeName([{ name: 'default', is_default: false }]), 'default');
assert.equal(defaultAssigneeName([{ name: 'only', is_default: false }]), 'only');
assert.equal(defaultAssigneeName([]), 'default');
assert.deepEqual(stageMovePatch({ status: 'todo' }), { status: 'todo' });
assert.deepEqual(stageMovePatch({ status: 'scheduled', until: 123, blockReason: 'ignored' }), { status: 'scheduled', scheduledUntil: 123 });
assert.deepEqual(stageMovePatch({ status: 'blocked', blockReason: '確認待ち' }), { status: 'blocked', blockReason: '確認待ち' });
assert.deepEqual(stageMovePatch({ status: 'done', completionNote: '配信しました' }), { status: 'done', result: '配信しました' });
assert.deepEqual(stageMovePatch({ status: 'done', completionNote: '' }), { status: 'done', result: '' });
assert.deepEqual(stageMovePatch({ status: 'ready', completionNote: 'x' }), { status: 'ready' });
const key1 = createIdempotencyKey(1000), key2 = createIdempotencyKey(1000);
assert.notEqual(key1, key2);
assert(key1.startsWith('kanban-') && key1.length > 12);
{
  const sig = createPayloadSignature({ title: 'アイデア', stage: 'triage', idempotencyKey: 'k1' });
  assert.equal(sig, createPayloadSignature({ title: 'アイデア', stage: 'triage', idempotencyKey: 'k2' }));
  assert.notEqual(sig, createPayloadSignature({ title: '別の案', stage: 'triage', idempotencyKey: 'k1' }));
  let made = 0;
  const make = () => `key-${++made}`;
  assert.equal(retryIdempotencyKey('k1', null, sig, make), 'k1', 'first submit keeps the open key');
  assert.equal(retryIdempotencyKey('k1', sig, sig, make), 'k1', 'unchanged resubmit keeps the key for dedupe');
  assert.equal(retryIdempotencyKey('k1', sig, 'changed', make), 'key-1', 'editing after a failed POST rotates the key');
  assert.equal(retryIdempotencyKey('', null, sig, make), 'key-2', 'empty key is generated');
}

// ---------------------------------------------------------------- detail helpers / orchestration default

assert.equal(autoAssigneeName({ resolved_default_assignee: 'research-bot' }, [{ name: 'default', is_default: true }]), 'research-bot');
assert.equal(autoAssigneeName({ resolved_default_assignee: '  luna  ' }, []), 'luna');
assert.equal(autoAssigneeName({ resolved_default_assignee: '' }, [{ name: 'research-bot', is_default: false }, { name: 'luna', is_default: true }]), 'luna');
assert.equal(autoAssigneeName({ resolved_default_assignee: '   ' }, [{ name: 'default', is_default: false }, { name: 'other', is_default: true }]), 'other');
assert.equal(autoAssigneeName(null, [{ name: 'only', is_default: false }]), 'only');
assert.equal(autoAssigneeName(undefined, []), 'default');

assert.equal(REASONING_EFFORT_OPTIONS[0]?.value, 'none');
assert.equal(REASONING_EFFORT_OPTIONS[0]?.label, 'オフ');
assert(REASONING_EFFORT_OPTIONS.some((o) => o.value === 'high' && o.label === '高'));
assert.equal(reasoningEffortLabel(null), '継承');
assert.equal(reasoningEffortLabel('  '), '継承');
assert.equal(reasoningEffortLabel('none'), 'オフ');
assert.equal(reasoningEffortLabel('high'), '高');
assert.equal(reasoningEffortLabel('custom'), 'custom');

const localAt = new Date(2026, 9, 14, 9, 30, 0, 0).getTime() / 1000;
assert.equal(formatTaskTime(localAt, new Date(2026, 11, 1)), '10/14 (水) 09:30');
assert.equal(formatTaskTime(localAt, new Date(2027, 0, 1)), '2026/10/14 (水) 09:30');
assert.equal(formatTaskTime(null), '');
assert.equal(formatTaskTime(0), '');
assert.equal(formatTaskTime(NaN), '');

const editBase = { title: '朝の点検', body: '内容' };
assert.deepEqual(titleBodyPatch(editBase, { title: '朝の点検', body: '内容' }), {});
assert.deepEqual(titleBodyPatch(editBase, { title: '  朝の点検 ', body: ' 内容 ' }), {});
assert.deepEqual(titleBodyPatch(editBase, { title: ' 朝の点検2 ', body: '内容' }), { title: '朝の点検2' });
assert.deepEqual(titleBodyPatch(editBase, { title: '朝の点検', body: '  ' }), { body: '' });
assert.deepEqual(titleBodyPatch(editBase, { title: '   ', body: '内容2' }), { body: '内容2' });
assert.deepEqual(buildPatchBody(titleBodyPatch(editBase, { title: '新しい', body: '新しい説明' })), { title: '新しい', body: '新しい説明' });
assert.deepEqual(buildPatchBody(titleBodyPatch(editBase, { title: '朝の点検', body: '' })), { body: '' });

const ovBase = { model_override: null, provider_override: null, reasoning_effort: null };
assert.deepEqual(overrideDraftFromTask(ovBase), { model: '', provider: '', effort: '' });
assert.deepEqual(overrideDraftFromTask({ model_override: ' Luna Plus ', provider_override: ' moon-demo ', reasoning_effort: ' none ' }),
  { model: 'Luna Plus', provider: 'moon-demo', effort: 'none' });
assert.deepEqual(overridePatch(ovBase, { model: '', provider: '', effort: '' }), {});
assert.deepEqual(buildPatchBody(overridePatch(ovBase, { model: 'Luna Plus', provider: 'moon-demo', effort: 'none' })),
  { model_override: 'Luna Plus', provider_override: 'moon-demo', reasoning_effort: 'none' });
assert.deepEqual(buildPatchBody(overridePatch(ovBase, { model: 'Luna Plus', provider: '', effort: '' })),
  { model_override: 'Luna Plus' });
const ovSet = { model_override: 'Luna Plus', provider_override: 'moon-demo', reasoning_effort: 'high' };
assert.deepEqual(overridePatch(ovSet, { model: 'Luna Plus', provider: 'moon-demo', effort: 'high' }), {});
assert.deepEqual(buildPatchBody(overridePatch(ovSet, { model: '', provider: 'moon-demo', effort: '' })),
  { clear_model_override: true, clear_reasoning_effort: true });
assert.deepEqual(buildPatchBody(overridePatch(ovSet, { model: 'Luna Plus', provider: '', effort: 'high' })),
  { model_override: 'Luna Plus' });
assert.deepEqual(buildPatchBody(overridePatch(ovSet, { model: 'Luna Plus', provider: 'other', effort: 'high' })),
  { model_override: 'Luna Plus', provider_override: 'other' });
assert.deepEqual(buildPatchBody(overridePatch(ovSet, { model: 'Sonnet', provider: 'anthropic-demo', effort: 'none' })),
  { model_override: 'Sonnet', provider_override: 'anthropic-demo', reasoning_effort: 'none' });
assert.deepEqual(overridePatch({ model_override: null, provider_override: null, reasoning_effort: 'none' },
  { model: '', provider: '', effort: '' }), { clearReasoningEffort: true });

assert.equal(openTaskCount({ ready: 2, todo: 1, done: 3, archived: 1, triage: 1 }), 4);
assert.equal(openTaskCount({ done: 2, archived: 3 }), 0);
assert.equal(openTaskCount({}), 0);
assert.equal(openTaskCount(null), 0);
assert.equal(openTaskCount(undefined), 0);
assert.equal(openTaskCount({ ready: NaN, todo: -1 }), 0);

// ---------------------------------------------------------------- conflict + failure copy

const parents = new KanbanConflict("Cannot move to 'ready': blocked by parent(s) not done — '親タスク' (t_p1, status=todo), 'もう一つ' (t_p2, status=review)");
assert.equal(conflictText(parents.conflict, DEFAULT_WORKFLOW),
  '「Ready」へ移動できません。親タスクが未完了です。\n'
  + '・親タスク（ID: t_p1、状態: Todo）\n'
  + '・もう一つ（ID: t_p2、状態: レビュー）');
const unsatisfied = new KanbanConflict("cannot move t_c1 to 'done': unsatisfied parent dependencies: t_p1 (ready); complete the parents first (done or archived)");
assert.equal(conflictText(unsatisfied.conflict, DEFAULT_WORKFLOW),
  '「完了」へ移動できません。依存する親タスクが未完了です。\n・ID: t_p1（状態: Ready）');
const transition = new KanbanConflict("status transition to 'blocked' not valid from current state");
assert.equal(conflictText(transition.conflict, DEFAULT_WORKFLOW), '「ブロック」へは現在の状態から移動できません。');
const reassign = new KanbanConflict('cannot reassign t_r1: currently running (claimed). Wait.');
assert.equal(conflictText(reassign.conflict, DEFAULT_WORKFLOW), '実行中のタスクの担当は変更できません。');
const unknown = new KanbanConflict('something odd');
assert.equal(conflictText(unknown.conflict, DEFAULT_WORKFLOW), '操作できませんでした。something odd');
const apostrophe = new KanbanConflict(`Cannot move to 'ready': blocked by parent(s) not done — "Alice's Task" (t_p1, status=todo)`);
assert.equal(conflictText(apostrophe.conflict, DEFAULT_WORKFLOW),
  '「Ready」へ移動できません。親タスクが未完了です。\n・Alice\'s Task（ID: t_p1、状態: Todo）');
const unparsedParents = new KanbanConflict("Cannot move to 'ready': blocked by parent(s) not done — ???");
assert.equal(conflictText(unparsedParents.conflict, DEFAULT_WORKFLOW),
  "「Ready」へ移動できません。親タスクが未完了です。\nCannot move to 'ready': blocked by parent(s) not done — ???",
  'unparseable blockers still show the raw server detail');
const unparsedUnsat = new KanbanConflict("cannot move t_c1 to 'done': unsatisfied parent dependencies: ???; complete the parents first (done or archived)");
assert.match(conflictText(unparsedUnsat.conflict, DEFAULT_WORKFLOW), /unsatisfied parent dependencies: \?\?\?/);

assert.equal(describeKanbanFailure(parents, DEFAULT_WORKFLOW), conflictText(parents.conflict, DEFAULT_WORKFLOW));
assert.equal(describeKanbanFailure(new KanbanRequestError('completion blocked: t_x has no result or summary evidence', 400), DEFAULT_WORKFLOW),
  '完了できませんでした。結果または完了メモが必要です。\ncompletion blocked: t_x has no result or summary evidence');
assert.equal(describeKanbanFailure(new KanbanReadOnly(), DEFAULT_WORKFLOW), 'テストモード中は Kanban を変更できません');
assert.equal(describeKanbanFailure(new KanbanUnsupported('このサーバーは Kanban に対応していません'), DEFAULT_WORKFLOW), 'このサーバーは Kanban に対応していません');
assert.equal(describeKanbanFailure(new KanbanRequestError('boom', 500), DEFAULT_WORKFLOW), '操作できませんでした: boom');
assert.equal(describeKanbanFailure(new KanbanLinkError('依存関係が循環するためリンクできません', 'cycle'), DEFAULT_WORKFLOW),
  '依存関係が循環するためリンクできません');
assert.equal(describeKanbanFailure(new Error('network down'), DEFAULT_WORKFLOW), 'network down');
assert.equal(describeKanbanFailure(null, DEFAULT_WORKFLOW), '操作できませんでした。');

console.log('kanban ui logic: search/filter, paging, schedule presets, create stages, conflict copy OK');
