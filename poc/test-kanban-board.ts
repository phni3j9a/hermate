// bun poc/test-kanban-board.ts — pure grouped-board logic for Issue #233:
// 4-column stage grouping (incl. unknown stages / archive), per-column
// first-occurrence owner faces, card view data from real task fields, strict
// workflow drop resolution (no archive / running), review → todo redirect copy,
// and column/drop-band geometry.
import assert from 'node:assert/strict';
import { DEFAULT_WORKFLOW, allowedTargets, canMove, normalizeWorkflow } from '../src/hermes/kanban/workflow';
import {
  BOARD_COLUMNS, BOARD_DROP_HEIGHT, boardColumnForStage, boardColumnIndexAtOffset, boardColumnOffsetFor,
  boardColumnSelectAllLabel, boardColumnTasks, boardColumnWidthFor, boardDropBandGeometry, boardDropPlan,
  boardDropPlans, boardDropSummary, boardMoveResultMessage, boardStageNeedsInput, boardStagesForColumn,
  buildBoardColumns, dropColumnIndexAt, moveDestinationNote,
} from '../src/features/kanban/kanban-board-logic';
import type { KanbanTask, KanbanWorkflow } from '../src/hermes/kanban/types';

const task = (over: Partial<KanbanTask> & { id: string; title: string }): KanbanTask => ({
  id: over.id, title: over.title, body: over.body ?? null, assignee: over.assignee ?? null,
  status: over.status ?? 'todo', priority: over.priority ?? 0, created_by: 'demo',
  created_at: 1000, started_at: null, completed_at: null, workspace_kind: 'scratch',
  workspace_path: null, claim_lock: null, claim_expires: null, tenant: over.tenant ?? null,
  ...over,
});

// ---------------------------------------------------------------- stage → grouped column

assert.deepEqual(BOARD_COLUMNS.map((c) => [c.id, c.name]), [
  ['wait', '確認待ち'], ['run', '進行中'], ['todo', '未着手'], ['done', '完了'],
]);
assert.equal(boardColumnForStage('blocked', DEFAULT_WORKFLOW), 'wait');
assert.equal(boardColumnForStage('running', DEFAULT_WORKFLOW), 'run');
assert.equal(boardColumnForStage('review', DEFAULT_WORKFLOW), 'run');
for (const stage of ['ready', 'scheduled', 'todo', 'triage', 'mystery', '']) {
  assert.equal(boardColumnForStage(stage, DEFAULT_WORKFLOW), 'todo', stage);
}
assert.equal(boardColumnForStage('done', DEFAULT_WORKFLOW), 'done');
assert.equal(boardColumnForStage('archived', DEFAULT_WORKFLOW), 'done');
assert.equal(boardColumnForStage('archived', { ...DEFAULT_WORKFLOW, archived: 'gone' }), 'done');
assert.equal(boardColumnForStage('gone', { ...DEFAULT_WORKFLOW, archived: 'gone' }), 'done');
assert.deepEqual(boardStagesForColumn('done', DEFAULT_WORKFLOW), ['done', 'archived']);
assert.deepEqual(boardStagesForColumn('done', { ...DEFAULT_WORKFLOW, archived: 'gone' }), ['done', 'archived', 'gone']);
assert.deepEqual(boardStagesForColumn('wait', DEFAULT_WORKFLOW), ['blocked']);
for (const stage of ['scheduled', 'blocked', 'done']) assert.equal(boardStageNeedsInput(stage), true, stage);
for (const stage of ['ready', 'todo', 'triage', 'running', 'review', 'archive']) {
  assert.equal(boardStageNeedsInput(stage), false, stage);
}

// ---------------------------------------------------------------- grouping, hints, subheadings, unknown stages

{
  const tasks: KanbanTask[] = [
    task({ id: 't_blocked', title: '確認待ち', status: 'blocked', assignee: 'luna' }),
    task({ id: 't_running', title: '実行中', status: 'running', assignee: 'mech' }),
    task({ id: 't_review', title: 'レビュー', status: 'review', assignee: 'luna' }),
    task({ id: 't_ready', title: 'Ready', status: 'ready', assignee: 'luna' }),
    task({ id: 't_scheduled', title: '予定', status: 'scheduled', assignee: 'mech' }),
    task({ id: 't_todo', title: 'Todo', status: 'todo', assignee: null }),
    task({ id: 't_triage', title: 'Triage', status: 'triage', assignee: 'mech' }),
    task({ id: 't_unknown', title: '未知', status: 'mystery', assignee: 'luna' }),
    task({ id: 't_mystery2', title: '未知2', status: 'mystery', assignee: 'luna' }),
    task({ id: 't_other', title: '未知3', status: 'zebra', assignee: 'mech' }),
    task({ id: 't_done', title: '完了', status: 'done', assignee: 'luna' }),
    task({ id: 't_archived', title: 'アーカイブ', status: 'archived', assignee: 'mech' }),
  ];
  const columns = buildBoardColumns(tasks, DEFAULT_WORKFLOW);
  assert.deepEqual(columns.map((c) => c.id), ['wait', 'run', 'todo', 'done']);
  assert.deepEqual(columns.map((c) => c.name), ['確認待ち', '進行中', '未着手', '完了']);
  assert.deepEqual(columns.map((c) => c.count), [1, 2, 7, 2]);
  assert.deepEqual(columns.map((c) => c.showStageHeadings), [false, true, true, true]);

  // wait has no subheading sections for one stage; run/todo/done keep known stage order.
  assert.deepEqual(columns[0]!.sections.map((s) => s.stage), ['blocked']);
  assert.deepEqual(columns[1]!.sections.map((s) => s.stage), ['running', 'review']);
  assert.deepEqual(columns[2]!.sections.map((s) => s.stage), ['ready', 'scheduled', 'todo', 'triage', 'mystery', 'zebra']);
  assert.deepEqual(columns[3]!.sections.map((s) => s.stage), ['done', 'archived']);
  assert.deepEqual(columns[2]!.sections.find((s) => s.stage === 'mystery')!.cards.map((c) => c.task.id),
    ['t_unknown', 't_mystery2'], 'unknown stage keeps input order');
  assert.equal(columns[2]!.sections.find((s) => s.stage === 'mystery')!.label, 'mystery');
  assert.equal(columns[2]!.sections.find((s) => s.stage === 'mystery')!.help, '');

  // Hints: run counts only visible running cards; subtitles keep stage help.
  assert.equal(columns[0]!.hint, '返信すると再開します');
  assert.equal(columns[1]!.hint, '1件のワーカーが動いています');
  assert.equal(columns[2]!.hint, '順番待ちです');
  assert.equal(columns[3]!.hint, '直近1週間に完了');
  assert.match(columns[1]!.sections[1]!.help, /レビュー/);
  assert.equal(columns[1]!.sections[1]!.label, 'レビュー');

  // Flat task list for select-all follows displayed section/card order.
  assert.deepEqual(boardColumnTasks(columns[2]!).map((t) => t.id),
    ['t_ready', 't_scheduled', 't_todo', 't_triage', 't_unknown', 't_mystery2', 't_other']);
  assert.deepEqual(boardColumnTasks(null), []);

  // Only review (no running) falls back to the base run hint.
  const reviewOnly = buildBoardColumns([task({ id: 'r', title: 'R', status: 'review' })], DEFAULT_WORKFLOW);
  assert.equal(reviewOnly[1]!.hint, '実行中です');
  assert.equal(reviewOnly[1]!.count, 1);

  // Empty hints differ for search/filter vs a genuinely empty board.
  const plainEmpty = buildBoardColumns([], DEFAULT_WORKFLOW);
  assert(plainEmpty.every((c) => c.hint === 'タスクはありません'));
  const filteredEmpty = buildBoardColumns([], DEFAULT_WORKFLOW, { filtered: true });
  assert(filteredEmpty.every((c) => c.hint === '一致するタスクはありません'));

  // A filtered column with matches keeps its normal hint.
  const filteredRun = buildBoardColumns([task({ id: 'run', title: 'R', status: 'running' })], DEFAULT_WORKFLOW, { filtered: true });
  assert.equal(filteredRun[1]!.hint, '1件のワーカーが動いています');
  assert.equal(filteredRun[0]!.hint, '一致するタスクはありません');

  // Tasks with an empty/blank status stay visible in 未着手 as an unknown section.
  const blankStatus = buildBoardColumns([task({ id: 'blank', title: 'Blank', status: '  ' })], DEFAULT_WORKFLOW);
  assert.equal(blankStatus[2]!.count, 1);
  assert.equal(blankStatus[2]!.sections[0]!.stage, 'unknown');
}

{
  // A custom workflow column (unknown to the fixed groups) lands in 未着手 and keeps its workflow label.
  const customWorkflow = normalizeWorkflow({
    columns: [
      { key: 'triage', label: 'T', icon: '', drag_target: true },
      { key: 'custom', label: '検証', icon: '?', drag_target: true },
      { key: 'done', label: 'D', icon: '', drag_target: true },
    ],
    manual: { custom: ['done'], done: ['custom'] },
  });
  const columns = buildBoardColumns([
    task({ id: 'c', title: 'Custom', status: 'custom' }),
    task({ id: 'd', title: 'Done', status: 'done' }),
  ], customWorkflow);
  assert.equal(columns[2]!.count, 1);
  assert.equal(columns[2]!.sections[0]!.stage, 'custom');
  assert.equal(columns[2]!.sections[0]!.label, '検証');
  assert.equal(columns[3]!.count, 1);
  assert.equal(columns[2]!.sections[0]!.cards[0]!.stageLabel, '検証');
}

// ---------------------------------------------------------------- per-column first-occurrence owner faces

{
  const tasks: KanbanTask[] = [
    task({ id: 'a1', title: 'A ready', status: 'ready', assignee: 'luna' }),
    task({ id: 'a2', title: 'A sched', status: 'scheduled', assignee: 'luna' }),
    task({ id: 'b1', title: 'B todo', status: 'todo', assignee: 'mech' }),
    task({ id: 'none1', title: 'Unassigned', status: 'triage', assignee: null }),
    task({ id: 'none2', title: 'Blank assignee', status: 'triage', assignee: '  ' }),
    task({ id: 'b2', title: 'B mystery', status: 'mystery', assignee: 'mech' }),
    task({ id: 'a3', title: 'A mystery', status: 'mystery', assignee: 'luna' }),
    // Other columns reset the first-occurrence rule.
    task({ id: 'a4', title: 'A blocked', status: 'blocked', assignee: 'luna' }),
    task({ id: 'a5', title: 'A review', status: 'review', assignee: 'luna' }),
    task({ id: 'a6', title: 'A running', status: 'running', assignee: 'luna' }),
    task({ id: 'a7', title: 'A done', status: 'done', assignee: 'luna' }),
  ];
  const columns = buildBoardColumns(tasks, DEFAULT_WORKFLOW);
  const cards = (columnIndex: number) =>
    columns[columnIndex]!.sections.flatMap((section) => section.cards);
  const todo = cards(2);
  assert.deepEqual(todo.map((c) => [c.task.id, c.peeks, c.miniFace]), [
    ['a1', true, false],
    ['a2', false, true],
    ['b1', true, false],
    ['none1', false, false],
    ['none2', false, false],
    ['b2', false, true],
    ['a3', false, true],
  ]);
  // First luna in run is review (workflow order running before review? sections order running, review => a6 first).
  assert.deepEqual(cards(1).map((c) => [c.task.id, c.peeks, c.miniFace]), [
    ['a6', true, false],
    ['a5', false, true],
  ]);
  assert.deepEqual(cards(0).map((c) => [c.task.id, c.peeks, c.miniFace]), [['a4', true, false]]);
  assert.deepEqual(cards(3).map((c) => [c.task.id, c.peeks, c.miniFace]), [['a7', true, false]]);
}

// ---------------------------------------------------------------- card model from real fields

{
  const tasks: KanbanTask[] = [
    task({
      id: 'blocked', title: 'Blocked', status: 'blocked', assignee: 'luna', latest_summary: '  予算の確認が必要です  ',
      priority: 2, comment_count: 3, attachment_count: 1, link_counts: { parents: 1, children: 2 },
      warnings: { count: 1 }, diagnostics: [], progress: { done: 1, total: 3 },
    }),
    task({ id: 'blocked-noreason', title: 'No reason', status: 'blocked', latest_summary: null }),
    task({
      id: 'scheduled', title: 'Scheduled', status: 'scheduled', body: '  説明文  ',
      scheduled_until: Math.floor(new Date(2026, 11, 8, 18, 13, 0, 0).getTime() / 1000),
      comment_count: 0, attachment_count: 0, link_counts: { parents: 0, children: 0 },
    }),
    task({
      id: 'scheduled-marker', title: 'Marker', status: 'scheduled', latest_summary: 'SCHEDULED_UNTIL=2026-10-14T09:30:00',
      progress: { done: 5, total: 3 }, diagnostics: [{ kind: 'x', severity: 'warning', title: 't', detail: 'd', actions: [], count: 1, last_seen_at: 1, data: {} }],
    }),
    task({ id: 'scheduled-none', title: 'No date', status: 'scheduled' }),
    task({ id: 'done', title: 'Done', status: 'done', body: '結果の説明', progress: { done: 0, total: 2 } }),
    task({ id: 'running', title: 'Running', status: 'running', progress: { done: 0, total: 0 }, warnings: { count: 0 } }),
  ];
  const columns = buildBoardColumns(tasks, DEFAULT_WORKFLOW);
  const byId = new Map(columns.flatMap((column) => column.sections.flatMap((s) => s.cards)).map((c) => [c.task.id, c]));
  const blocked = byId.get('blocked')!;
  assert.equal(blocked.blockedReason, '予算の確認が必要です');
  assert.equal(blocked.description, '');
  assert.equal(blocked.warning, true);
  assert.deepEqual(blocked.progress, { done: 1, total: 3 });
  assert.equal(blocked.progressText, '1/3');
  assert.equal(blocked.scheduledText, '');
  assert.deepEqual(blocked.counts, { comments: 3, attachments: 1, links: 3 });

  assert.equal(byId.get('blocked-noreason')!.blockedReason, '理由は書かれていません。');
  assert.equal(byId.get('blocked-noreason')!.description, '');

  const scheduled = byId.get('scheduled')!;
  assert.equal(scheduled.blockedReason, null);
  assert.equal(scheduled.description, '説明文');
  assert.equal(scheduled.scheduledText, '12/8 18:13');
  assert.equal(scheduled.progress, null);
  assert.equal(scheduled.progressText, '');

  const marker = byId.get('scheduled-marker')!;
  assert.equal(marker.scheduledText, '10/14 09:30');
  assert.deepEqual(marker.progress, { done: 3, total: 3 }, 'done is clamped to total');
  assert.equal(marker.progressText, '3/3');
  assert.equal(marker.warning, true, 'diagnostics also flag a warning');

  assert.equal(byId.get('scheduled-none')!.scheduledText, '予定');
  assert.equal(byId.get('done')!.description, '結果の説明');
  assert.equal(byId.get('done')!.scheduledText, '');
  assert.deepEqual(byId.get('done')!.progress, { done: 0, total: 2 });
  assert.equal(byId.get('running')!.progress, null, 'total <= 0 is not shown as progress');
  assert.equal(byId.get('running')!.warning, false);
}

// ---------------------------------------------------------------- drop resolution: strict workflow, no archive/running

{
  const plans = boardDropPlans(task({ id: 'ready', title: 'Ready', status: 'ready' }), DEFAULT_WORKFLOW);
  assert.equal(plans.todo.enabled, false, 'ready already lives in 未着手');
  assert.equal(plans.todo.immediateTarget, null);
  assert.equal(plans.wait.inputTarget, 'blocked');
  assert.equal(plans.run.immediateTarget, 'review');
  assert.equal(plans.done.inputTarget, 'done');
  // Review is a valid manual target from ready, running is never one.
  assert(!plans.run.targets.includes('running'));
  // Dropping back onto the card's own grouped column is a no-op refusal (internal
  // stage moves like ready → scheduled use the card menu, not a same-column drop).
  assert.equal(boardDropPlans(task({ id: 'ready', title: 'Ready', status: 'ready' }), DEFAULT_WORKFLOW).todo.enabled, false);
  assert.match(boardDropPlans(task({ id: 'ready', title: 'Ready', status: 'ready' }), DEFAULT_WORKFLOW).todo.reason!, /現在の列/);
  assert.equal(boardDropPlans(task({ id: 'mix', title: 'Mix', status: 'running' }), DEFAULT_WORKFLOW).run.enabled, false);
  assert.equal(boardDropPlans(task({ id: 'mix', title: 'Mix', status: 'review' }), DEFAULT_WORKFLOW).run.enabled, false);
  assert.equal(boardDropPlans(task({ id: 'mix', title: 'Mix', status: 'done' }), DEFAULT_WORKFLOW).done.enabled, false);
  assert.equal(boardDropPlans(task({ id: 'mix', title: 'Mix', status: 'archived' }), DEFAULT_WORKFLOW).done.enabled, false);

  // Every offered drop target is an allowed manual move, lives in a different
  // column, and every allowed target in another column is offered exactly once.
  // No plan ever offers archive or running (and the done column never archives).
  for (const status of ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'archived']) {
    const from = task({ id: `t_${status}`, title: status, status });
    const byColumn = boardDropPlans(from, DEFAULT_WORKFLOW);
    const offered = BOARD_COLUMNS.flatMap((column) => byColumn[column.id].targets);
    const currentColumn = boardColumnForStage(status, DEFAULT_WORKFLOW);
    const expected = allowedTargets(DEFAULT_WORKFLOW, status)
      .filter((target) => boardColumnForStage(target, DEFAULT_WORKFLOW) !== currentColumn);
    assert.deepEqual([...offered].sort(), [...expected].sort(), status);
    assert.equal(byColumn[currentColumn].enabled, false, `${status} own column is refused`);
    for (const target of offered) {
      assert(canMove(DEFAULT_WORKFLOW, status, target), `${status} -> ${target}`);
      assert.notEqual(target, 'archived');
      assert.notEqual(target, 'running');
      assert.notEqual(boardColumnForStage(target, DEFAULT_WORKFLOW), currentColumn);
      assert(!BOARD_COLUMNS.some((column) => column.id === 'done' && byColumn.done.targets.includes('archived')));
    }
    for (const column of BOARD_COLUMNS) {
      const plan = byColumn[column.id];
      if (!plan.enabled) {
        assert.equal(plan.targets.length, 0);
        assert.equal(plan.immediateTarget, null);
        assert.equal(plan.inputTarget, null);
        assert.deepEqual(plan.pickTargets, []);
        assert.ok(plan.reason && plan.reason.includes(column.name), `${status} -> ${column.id} reason`);
      } else if (plan.targets.length === 1) {
        assert.equal(plan.pickTargets.length, 0);
        assert.equal(Boolean(plan.immediateTarget) !== Boolean(plan.inputTarget), true);
        assert.equal(plan.immediateTarget ?? plan.inputTarget, plan.targets[0]);
      } else {
        assert.deepEqual(plan.pickTargets, plan.targets);
        assert.equal(plan.immediateTarget, null);
        assert.equal(plan.inputTarget, null);
      }
    }
  }

  // Wait column (blocked) refuses its own column and only offers 未着手 / 完了 candidates.
  const blocked = boardDropPlans(task({ id: 'b', title: 'B', status: 'blocked' }), DEFAULT_WORKFLOW);
  assert.equal(blocked.wait.enabled, false);
  assert.match(blocked.wait.reason!, /現在の列/);
  assert.deepEqual(blocked.todo.pickTargets, ['triage', 'todo', 'scheduled', 'ready']);
  assert.deepEqual(blocked.run.pickTargets, []);
  assert.equal(blocked.run.enabled, false);
  assert.equal(blocked.done.inputTarget, 'done');

  // 完了 refuses 完了→完了 and never auto-archives.
  const done = boardDropPlans(task({ id: 'd', title: 'D', status: 'done' }), DEFAULT_WORKFLOW);
  assert.equal(done.done.enabled, false);
  assert.match(done.done.reason!, /現在の列/);
  assert.deepEqual(done.todo.pickTargets, ['triage', 'todo', 'ready']);
  assert.equal(done.wait.enabled, false);
  assert.equal(done.run.enabled, false);

  // Archived restores to 未着手 only; no archive candidate anywhere.
  const archived = boardDropPlans(task({ id: 'a', title: 'A', status: 'archived' }), DEFAULT_WORKFLOW);
  assert.equal(archived.done.enabled, false);
  assert.equal(archived.wait.enabled, false);
  assert.equal(archived.run.enabled, false);
  assert.deepEqual(archived.todo.pickTargets, ['triage', 'todo', 'ready']);

  // Review → 未着手: three candidates and an explicit Ready redirect note.
  const review = boardDropPlans(task({ id: 'r', title: 'R', status: 'review' }), DEFAULT_WORKFLOW);
  assert.deepEqual(review.todo.pickTargets, ['triage', 'todo', 'ready']);
  assert.equal(review.todo.immediateTarget, null);
  assert.equal(review.done.inputTarget, 'done');
  assert.equal(review.run.enabled, false);
  assert.equal(review.wait.enabled, false);
  assert.equal(moveDestinationNote(DEFAULT_WORKFLOW, 'review', 'todo'), '先行タスクがなければ Ready に戻ります');
  assert.equal(moveDestinationNote(DEFAULT_WORKFLOW, 'review', 'ready'), null);
  assert.equal(moveDestinationNote(DEFAULT_WORKFLOW, 'todo', 'todo'), null);
  assert.equal(moveDestinationNote(DEFAULT_WORKFLOW, 'ready', 'todo'), null);
  const withoutReady = normalizeWorkflow({
    columns: [{ key: 'triage', label: 'T', icon: '', drag_target: true }, { key: 'todo', label: 'Todo', icon: '', drag_target: true }],
    manual: { review: ['todo'] },
  });
  assert.equal(moveDestinationNote(withoutReady, 'review', 'todo'), null);

  // Running cannot be dropped back onto 進行中 (review lives in the same column);
  // 確認待ち needs the blocked reason, 未着手 offers its candidates, 完了 needs a note.
  const running = boardDropPlans(task({ id: 'run', title: 'Run', status: 'running' }), DEFAULT_WORKFLOW);
  assert.equal(running.run.enabled, false);
  assert.equal(running.wait.inputTarget, 'blocked');
  assert.deepEqual(running.todo.pickTargets, ['triage', 'todo', 'scheduled', 'ready']);
  assert.equal(running.done.inputTarget, 'done');

  // Triage's only allowed targets live in 未着手 (its own column), so no column accepts a drop.
  const triage = boardDropPlans(task({ id: 'tr', title: 'Triage', status: 'triage' }), DEFAULT_WORKFLOW);
  assert.equal(triage.done.enabled, false);
  assert.equal(triage.wait.enabled, false);
  assert.equal(triage.run.enabled, false);
  assert.equal(triage.todo.enabled, false);
  assert.match(triage.todo.reason!, /現在の列/);

  // Null / missing status is refused safely with 不明 copy.
  const unknown = boardDropPlan(null, 'todo', DEFAULT_WORKFLOW);
  assert.equal(unknown.enabled, false);
  assert.match(unknown.reason!, /不明.*未着手/);

  // A malformed workflow that lists an archived column still never offers archive as a drop target.
  const withArchivedColumn: KanbanWorkflow = {
    columns: [
      ...DEFAULT_WORKFLOW.columns,
      { key: 'archived', label: 'Archive', icon: '', drag_target: true },
    ],
    manual: { ready: ['archived', 'done', 'review'] },
    archived: 'archived',
  };
  const guarded = boardDropPlans(task({ id: 'r', title: 'R', status: 'ready' }), withArchivedColumn);
  assert(!guarded.done.targets.includes('archived'));
  assert.equal(guarded.done.inputTarget, 'done');
}

{
  // Custom workflow: unknown stages live in 未着手, so same-column custom → scheduled
  // is not a drag drop; blocked (確認待ち) and done (完了) stay reachable.
  const custom = normalizeWorkflow({
    columns: [
      { key: 'triage', label: 'T', icon: '', drag_target: true },
      { key: 'blocked', label: 'B', icon: '', drag_target: true },
      { key: 'scheduled', label: 'S', icon: '', drag_target: true },
      { key: 'custom', label: '検証', icon: '?', drag_target: true },
      { key: 'done', label: 'D', icon: '', drag_target: true },
    ],
    manual: {
      custom: ['blocked', 'scheduled', 'done', 'custom'],
      blocked: ['custom'],
      triage: ['triage', 'custom'],
      done: ['triage', 'custom'],
    },
  });
  const customPlans = boardDropPlans(task({ id: 'c', title: 'C', status: 'custom' }), custom);
  assert.equal(customPlans.todo.enabled, false, 'custom lives in the 未着手 column');
  assert.equal(customPlans.wait.inputTarget, 'blocked');
  assert.equal(customPlans.done.inputTarget, 'done');
  // blocked (確認待ち) → custom (未着手) is a single non-input candidate ⇒ immediate move.
  const blockedPlans = boardDropPlans(task({ id: 'b', title: 'B', status: 'blocked' }), custom);
  assert.equal(blockedPlans.todo.immediateTarget, 'custom');
  const customDone = boardDropPlans(task({ id: 'd', title: 'D', status: 'done' }), custom);
  assert.equal(customDone.run.enabled, false);
  assert.equal(customDone.wait.enabled, false);
  assert.equal(customDone.done.enabled, false);
  assert.deepEqual(customDone.todo.pickTargets, ['triage', 'custom']);
  // Same-stage is never a move even if manual lists it.
  assert.deepEqual(boardDropPlans(task({ id: 't', title: 'T', status: 'triage' }), custom).todo.targets, []);

  // A single cross-column scheduled target opens the input step directly.
  const scheduleFlow = normalizeWorkflow({
    columns: [
      { key: 'blocked', label: 'B', icon: '', drag_target: true },
      { key: 'scheduled', label: 'S', icon: '', drag_target: true },
    ],
    manual: { blocked: ['scheduled'] },
  });
  const scheduledOnly = boardDropPlan(task({ id: 'b', title: 'B', status: 'blocked' }), 'todo', scheduleFlow);
  assert.equal(scheduledOnly.enabled, true);
  assert.equal(scheduledOnly.inputTarget, 'scheduled');
  assert.equal(scheduledOnly.immediateTarget, null);
  assert.equal(scheduledOnly.pickTargets.length, 0);
}

// ---------------------------------------------------------------- move result / hover copy

{
  assert.equal(boardMoveResultMessage(DEFAULT_WORKFLOW, 'ready', 'ready'), '「Ready」に移動しました');
  assert.equal(boardMoveResultMessage(DEFAULT_WORKFLOW, 'blocked', 'blocked'), '「ブロック」に移動しました');
  assert.equal(boardMoveResultMessage(DEFAULT_WORKFLOW, 'todo', 'ready'),
    '「Ready」に移動しました（レビューから戻すと Ready になります）');
  assert.equal(boardMoveResultMessage(DEFAULT_WORKFLOW, 'todo', null), '「Todo」に移動しました');
  assert.match(boardMoveResultMessage(DEFAULT_WORKFLOW, 'ready', 'todo'), /Todo.*Ready/);

  const blocked = boardDropPlan(task({ id: 'b', title: 'B', status: 'blocked' }), 'wait', DEFAULT_WORKFLOW);
  assert.equal(boardDropSummary(blocked, DEFAULT_WORKFLOW), '「確認待ち」は現在の列です');
  const refused = boardDropPlan(task({ id: 'tr', title: 'TR', status: 'triage' }), 'done', DEFAULT_WORKFLOW);
  assert.match(boardDropSummary(refused, DEFAULT_WORKFLOW), /移動できません/);
  const ready = boardDropPlans(task({ id: 'r', title: 'R', status: 'ready' }), DEFAULT_WORKFLOW);
  assert.equal(boardDropSummary(ready.run, DEFAULT_WORKFLOW), '「レビュー」へ移動');
  assert.equal(boardDropSummary(ready.wait, DEFAULT_WORKFLOW), '「ブロック」の入力を開く');
  assert.equal(boardDropSummary(ready.done, DEFAULT_WORKFLOW), '「完了」の入力を開く');
  assert.equal(boardDropSummary(ready.todo, DEFAULT_WORKFLOW), '「未着手」は現在の列です');
  const review = boardDropPlan(task({ id: 'rv', title: 'RV', status: 'review' }), 'todo', DEFAULT_WORKFLOW);
  assert.equal(boardDropSummary(review, DEFAULT_WORKFLOW), '候補: トリアージ・Todo・Ready（Todo は Ready になる場合があります）');
}

// ---------------------------------------------------------------- select-all label + geometry

{
  assert.equal(boardColumnSelectAllLabel(false), '列をすべて選択');
  assert.equal(boardColumnSelectAllLabel(true), '列の選択を解除');

  assert.equal(boardColumnWidthFor(393), 359);
  assert.equal(boardColumnWidthFor(320), 286);
  assert.equal(boardColumnWidthFor(0), 359);
  assert.equal(boardColumnWidthFor(NaN), 359);
  assert.equal(boardColumnWidthFor(768), 640);
  assert.equal(boardColumnWidthFor(100), 220);
  assert.equal(boardColumnOffsetFor(0, 359), 0);
  assert.equal(boardColumnOffsetFor(2, 359), 742);
  assert.equal(boardColumnOffsetFor(2, 359, 10), 738);
  assert.equal(boardColumnIndexAtOffset(0, 359, 4), 0);
  assert.equal(boardColumnIndexAtOffset(371 * 2, 359, 4), 2);
  assert.equal(boardColumnIndexAtOffset(99999, 359, 4), 3);
  assert.equal(boardColumnIndexAtOffset(-30, 359, 4), 0);
  assert.equal(boardColumnIndexAtOffset(300, 359, 0), 0);

  const geo = boardDropBandGeometry(393, 800, 106);
  assert.equal(geo.left, 18);
  assert.equal(geo.cellWidth, (393 - 48) / 4);
  assert.equal(geo.gap, 4);
  assert.equal(geo.height, BOARD_DROP_HEIGHT);
  assert.equal(geo.top, 800 - 106 - BOARD_DROP_HEIGHT);
  const stride = geo.cellWidth + geo.gap;
  for (let i = 0; i < 4; i++) {
    assert.equal(dropColumnIndexAt(geo.left + i * stride + geo.cellWidth / 2, geo), i);
  }
  assert.equal(dropColumnIndexAt(-100, geo), 0);
  assert.equal(dropColumnIndexAt(0, geo), 0);
  assert.equal(dropColumnIndexAt(9999, geo), 3);
  assert.equal(dropColumnIndexAt(geo.left + geo.cellWidth + geo.gap / 2, geo), 0, 'the gap stays with the preceding cell');
  assert.equal(dropColumnIndexAt(geo.left + stride + 0.01, geo), 1);
  assert.equal(dropColumnIndexAt(100, { left: 0, cellWidth: 0, gap: 0 }), 0);
  assert.equal(dropColumnIndexAt(100, geo, 0), 0);
}

console.log('kanban board logic OK');
