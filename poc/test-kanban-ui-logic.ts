// bun poc/test-kanban-ui-logic.ts — pure Kanban UI logic: search/filters, column paging,
// schedule presets/parsing, create-stage selection, error/conflict copy and small helpers.
import assert from 'node:assert/strict';
import {
  REASONING_EFFORT_OPTIONS, assigneeMatches, attachmentDataUri, attachmentPreviewKind, autoAssigneeName,
  bytesToBase64, clipKanbanTextPreview, columnIndexAtOffset, columnOffsetFor, columnWidthFor, conflictText,
  createIdempotencyKey, createPayloadSignature, createStages, decodeKanbanText, defaultAssigneeName,
  defaultCreateStage, describeAttachmentFailure, describeKanbanFailure, filterKanbanTasks, filterLinkCandidates,
  formatDateTimeInput, formatScheduleShort, formatTaskTime, hasActiveFilters, isLongKanbanText,
  isValidCreateStage, kanbanLinkSections, kanbanSyncActive, linkEdgesFromDetails, matchesTaskQuery, openTaskCount,
  KANBAN_TAB_SNAP_INSET, overrideDraftFromTask, overridePatch, parseDateTimeInput, pillScrollX, reasoningEffortLabel,
  requeueOutcomeMessage, requeueRetryBlockedReason, retryIdempotencyKey, schedulePresets, shortTaskId,
  sortKanbanComments, stageMovePatch, stepPriority, taskBlockedReason, taskScheduledUntilMs, titleBodyPatch,
  UNASSIGNED_FILTER, validateDateTimeInput,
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
assert.equal(KANBAN_TAB_SNAP_INSET, 22);
assert.equal(pillScrollX(22), 0);
assert.equal(pillScrollX(400), 378);
assert.equal(pillScrollX(10), 0);
assert.equal(pillScrollX(NaN), 0);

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
// Realtime refresh while editing: compare against the base captured at edit start,
// so untouched fields (here title) are not sent back with stale values.
const refreshedTask = { title: '他の人のタイトル', body: '他の人の説明' };
assert.deepEqual(titleBodyPatch(editBase, { title: '朝の点検', body: '自分の説明' }), { body: '自分の説明' });
assert.deepEqual(titleBodyPatch(editBase, { title: '自分のタイトル', body: '内容' }), { title: '自分のタイトル' });
assert.notEqual(refreshedTask.body, editBase.body);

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
// Base-at-open comparison: a refreshed task cannot drag untouched override fields
// into the PATCH (here only the effort the person changed from the base is sent).
assert.deepEqual(overridePatch(ovSet, { model: 'Luna Plus', provider: 'moon-demo', effort: 'low' }),
  { reasoningEffort: 'low' });

assert.equal(openTaskCount({ ready: 2, todo: 1, done: 3, archived: 1, triage: 1 }), 4);
assert.equal(openTaskCount({ done: 2, archived: 3 }), 0);
assert.equal(openTaskCount({}), 0);
assert.equal(openTaskCount(null), 0);
assert.equal(openTaskCount(undefined), 0);
assert.equal(openTaskCount({ ready: NaN, todo: -1 }), 0);

// ---------------------------------------------------------------- conflict + failure copy

const parents = new KanbanConflict("Cannot move to 'ready': blocked by parent(s) not done — '親タスク' (t_p1, status=todo), 'もう一つ' (t_p2, status=review)");
assert.equal(conflictText(parents.conflict, DEFAULT_WORKFLOW),
  '「開始待ち」へ移動できません。親タスクが未完了です。\n'
  + '・親タスク（ID: t_p1、状態: 先行待ち）\n'
  + '・もう一つ（ID: t_p2、状態: レビュー中）');
const unsatisfied = new KanbanConflict("cannot move t_c1 to 'done': unsatisfied parent dependencies: t_p1 (ready); complete the parents first (done or archived)");
assert.equal(conflictText(unsatisfied.conflict, DEFAULT_WORKFLOW),
  '「完了」へ移動できません。依存する親タスクが未完了です。\n・ID: t_p1（状態: 開始待ち）');
const transition = new KanbanConflict("status transition to 'blocked' not valid from current state");
assert.equal(conflictText(transition.conflict, DEFAULT_WORKFLOW), '「対応待ち」へは現在の状態から移動できません。');
const reassign = new KanbanConflict('cannot reassign t_r1: currently running (claimed). Wait.');
assert.equal(conflictText(reassign.conflict, DEFAULT_WORKFLOW), '実行中のタスクの担当は変更できません。');
const unknown = new KanbanConflict('something odd');
assert.equal(conflictText(unknown.conflict, DEFAULT_WORKFLOW), '操作できませんでした。something odd');
const apostrophe = new KanbanConflict(`Cannot move to 'ready': blocked by parent(s) not done — "Alice's Task" (t_p1, status=todo)`);
assert.equal(conflictText(apostrophe.conflict, DEFAULT_WORKFLOW),
  '「開始待ち」へ移動できません。親タスクが未完了です。\n・Alice\'s Task（ID: t_p1、状態: 先行待ち）');
const unparsedParents = new KanbanConflict("Cannot move to 'ready': blocked by parent(s) not done — ???");
assert.equal(conflictText(unparsedParents.conflict, DEFAULT_WORKFLOW),
  "「開始待ち」へ移動できません。親タスクが未完了です。\nCannot move to 'ready': blocked by parent(s) not done — ???",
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

// ---------------------------------------------------------------- Phase 2: sync, comments, links, attachments

// Requeue retry safety: running/ready/nope are blocked with JA reasons; requeue
// outcome toast follows the status the server actually returned.
assert.equal(requeueRetryBlockedReason('blocked', DEFAULT_WORKFLOW), null);
assert.equal(requeueRetryBlockedReason('review', DEFAULT_WORKFLOW), null);
assert.match(requeueRetryBlockedReason('running', DEFAULT_WORKFLOW) ?? '', /実行中.*開始待ちに戻せません/);
assert.match(requeueRetryBlockedReason('ready', DEFAULT_WORKFLOW) ?? '', /開始待ちになったため、開始待ちに戻せません/);
assert.equal(requeueOutcomeMessage('ready', DEFAULT_WORKFLOW, { commented: true }), '返信しました。順番に再開します');
assert.equal(requeueOutcomeMessage('todo', DEFAULT_WORKFLOW, { commented: true }), '先行タスクが終わるまで、先行待ちに戻しました');
assert.equal(requeueOutcomeMessage('ready', DEFAULT_WORKFLOW), '開始待ちに戻しました');
assert.equal(requeueOutcomeMessage('todo', DEFAULT_WORKFLOW), '先行タスクが終わるまで、先行待ちに戻しました');
assert.equal(requeueOutcomeMessage('review', DEFAULT_WORKFLOW), 'レビュー中に戻しました');


assert.equal(kanbanSyncActive(true, 'active'), true);
assert.equal(kanbanSyncActive(false, 'active'), false);
assert.equal(kanbanSyncActive(true, 'background'), false);
assert.equal(kanbanSyncActive(true, 'inactive'), false);
assert.equal(kanbanSyncActive(true, 'active', false), false);
assert.equal(kanbanSyncActive(true, null), false);
assert.equal(kanbanSyncActive(true, undefined), false);

{
  const rows = [
    { id: 3, task_id: 't', author: 'B', body: '三', created_at: 200 },
    { id: 1, task_id: 't', author: 'A', body: '一', created_at: 100 },
    { id: 2, task_id: 't', author: 'A', body: '二', created_at: 200 },
    { id: 4, task_id: 't', author: 'C', body: '四', created_at: NaN },
  ];
  assert.deepEqual(sortKanbanComments(rows).map((c) => c.id), [4, 1, 2, 3], 'oldest first, ties by id, bad time last');
  assert.deepEqual(rows.map((c) => c.id), [3, 1, 2, 4], 'input array is not mutated');
  assert.deepEqual(sortKanbanComments(null), []);
  assert.deepEqual(sortKanbanComments(undefined), []);
}

{
  const detail = {
    links: { parents: ['t_p1', 't_p2', 't_p1', 't_missing'], children: ['t_c1', 't_c2'] },
    link_tasks: [
      { id: 't_p1', title: '親1', status: 'ready' },
      { id: 't_p2', title: '', status: 'done' },
      { id: 't_c1', title: '子1', status: 'todo' },
    ],
    child_results: [
      { id: 't_c1', title: '子1（結果の題名）', status: 'done', latest_summary: null, result: null },
      { id: 't_c2', title: '子2', status: 'running', latest_summary: null, result: null },
    ],
  };
  assert.deepEqual(kanbanLinkSections(detail as never), {
    parents: [
      { id: 't_p1', title: '親1', status: 'ready' },
      { id: 't_p2', title: '', status: 'done' },
      { id: 't_missing', title: '', status: '' },
    ],
    children: [
      { id: 't_c1', title: '子1', status: 'todo' },
      { id: 't_c2', title: '子2', status: 'running' },
    ],
  });
  assert.deepEqual(kanbanLinkSections(null), { parents: [], children: [] });
  assert.deepEqual(kanbanLinkSections({ links: { parents: [], children: [] } } as never), { parents: [], children: [] });
}

{
  const edges = linkEdgesFromDetails([
    { task: { id: 't_a' }, links: { parents: ['t_z'], children: ['t_b', 't_c'] } },
    { task: { id: 't_b' }, links: { parents: ['t_a'], children: ['t_d'] } },
    { task: { id: 't_a' }, links: { parents: ['t_z'], children: ['t_b'] } },
    { task: { id: '' }, links: { parents: ['t_x'], children: [] } },
    { task: { id: 't_self' }, links: { parents: ['t_self'], children: [] } },
  ] as never);
  assert.deepEqual(edges, [
    { parent: 't_z', child: 't_a' },
    { parent: 't_a', child: 't_b' },
    { parent: 't_a', child: 't_c' },
    { parent: 't_b', child: 't_d' },
  ]);
  assert.deepEqual(linkEdgesFromDetails(null), []);

  const graph = linkEdgesFromDetails([
    { task: { id: 't_self' }, links: { parents: ['t_parent'], children: ['t_child'] } },
    { task: { id: 't_child' }, links: { parents: ['t_self'], children: ['t_grand'] } },
  ] as never);
  const tasks = ['t_self', 't_parent', 't_child', 't_grand', 't_other'].map((id) => task({ id, title: id }));
  assert.deepEqual(
    filterLinkCandidates(tasks, {
      selfId: 't_self', direction: 'parent', edges: graph, existingIds: ['t_parent'], selfStatus: 'ready',
    }).map((t) => t.id),
    ['t_other'],
  );
  // A grandchild may become a direct child (no cycle); the grandparent is an ancestor and
  // therefore allowed as a parent too, while a cycle-forming choice is hidden on each side.
  assert.deepEqual(
    filterLinkCandidates(tasks, {
      selfId: 't_self', direction: 'child', edges: graph, existingIds: ['t_child'], selfStatus: 'ready',
    }).map((t) => t.id),
    ['t_grand', 't_other'],
  );
  assert.deepEqual(
    filterLinkCandidates(tasks, {
      selfId: 't_child', direction: 'parent', edges: graph, existingIds: ['t_self'], selfStatus: 'ready',
    }).map((t) => t.id),
    ['t_parent', 't_other'],
  );
}

assert.equal(isLongKanbanText(''), false);
assert.equal(isLongKanbanText(null), false);
assert.equal(isLongKanbanText('短い'), false);
assert.equal(isLongKanbanText('a'.repeat(280)), false);
assert.equal(isLongKanbanText('a'.repeat(281)), true);
assert.equal(isLongKanbanText('1\n2\n3\n4\n5\n6'), false);
assert.equal(isLongKanbanText('1\n2\n3\n4\n5\n6\n7'), true);

assert.equal(attachmentPreviewKind('photo.png', 'image/png'), 'image');
assert.equal(attachmentPreviewKind('photo.jpg', 'image/jpeg; charset=binary'), 'image');
assert.equal(attachmentPreviewKind('photo.png', null), 'image');
assert.equal(attachmentPreviewKind('photo.png', 'application/octet-stream'), 'image');
assert.equal(attachmentPreviewKind('scan.heic', 'image/heic'), 'download');
assert.equal(attachmentPreviewKind('vector.svg', 'image/svg+xml'), 'download');
assert.equal(attachmentPreviewKind('icon.svg', null), 'download');
assert.equal(attachmentPreviewKind('notes.md', 'text/markdown'), 'text');
assert.equal(attachmentPreviewKind('notes.md', 'application/octet-stream'), 'text');
assert.equal(attachmentPreviewKind('notes.md', null), 'text');
assert.equal(attachmentPreviewKind('README', 'text/plain'), 'text');
assert.equal(attachmentPreviewKind('data.json', 'application/json'), 'text');
assert.equal(attachmentPreviewKind('table.csv', ''), 'text');
assert.equal(attachmentPreviewKind('report.pdf', 'application/pdf'), 'download');
assert.equal(attachmentPreviewKind('archive.zip', 'application/zip'), 'download');
assert.equal(attachmentPreviewKind('noext', ''), 'download');

assert.equal(bytesToBase64(new Uint8Array([])), '');
assert.equal(bytesToBase64(new TextEncoder().encode('hello')), 'aGVsbG8=');
assert.equal(attachmentDataUri(new TextEncoder().encode('hi'), 'text/plain'), 'data:text/plain;base64,aGk=');
assert.equal(attachmentDataUri(new Uint8Array([1, 2]), 'IMAGE/PNG; charset=x'), 'data:image/png;base64,AQI=');
assert.equal(attachmentDataUri(new Uint8Array([1]), null), 'data:application/octet-stream;base64,AQ==');
{
  const big = new Uint8Array(9000);
  for (let i = 0; i < big.length; i++) big[i] = i % 251;
  const decoded = new Uint8Array(Buffer.from(bytesToBase64(big), 'base64'));
  assert.deepEqual(decoded, big, 'base64 handles more than one encoder chunk');
  assert.equal(decodeKanbanText(new TextEncoder().encode('日本語テキスト')), '日本語テキスト');
}
assert.deepEqual(clipKanbanTextPreview('hello', 10), { text: 'hello', truncated: false });
assert.deepEqual(clipKanbanTextPreview('0123456789', 4), { text: '0123', truncated: true });
assert.deepEqual(clipKanbanTextPreview('abc', 0), { text: '', truncated: true });

assert.equal(describeAttachmentFailure(new Error('デモモードでは利用できません'), 'save'),
  'デモモードではファイルを保存したり、他のアプリで開いたりできません。');
assert.equal(describeAttachmentFailure(new Error('No viewer'), 'open'), '開けるアプリがありません。「保存」をお試しください');
assert.equal(describeAttachmentFailure(new KanbanRequestError('添付ファイルが大きすぎます（25 MB まで）', 413), 'upload'),
  '添付ファイルが大きすぎます（25 MB まで）');
assert.equal(describeAttachmentFailure(new KanbanRequestError('Network request failed', 500), 'upload'),
  'アップロードできませんでした。接続を確かめてください');
assert.equal(describeAttachmentFailure(new KanbanRequestError('Network request failed', 500), 'save'),
  'ファイルを保存できませんでした');
assert.equal(describeAttachmentFailure(new KanbanReadOnly(), 'upload'), 'テストモード中は Kanban を変更できません');
assert.equal(describeAttachmentFailure(new Error('写真を使う許可がありません'), 'upload'), '写真を使う許可がありません');
assert.equal(describeAttachmentFailure('boom', 'open'), 'ファイルを開けませんでした。「保存」をお試しください');

console.log('kanban ui logic: search/filter, paging, schedule presets, create stages, conflict copy, phase 2 helpers OK');
