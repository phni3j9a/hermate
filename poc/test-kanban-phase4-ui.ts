// bun poc/test-kanban-phase4-ui.ts — pure Kanban Phase 4 UI logic: board
// pin/order persistence + ordering, fallback board choice + missing-board error
// detection, multi-select pruning/column state, bulk result summaries incl.
// per-id delete folding, and board form validation / create+update body building.
import assert from 'node:assert/strict';
import { AGENT_PALETTE, THEMES, contrast, readableInk } from '../src/theme/tokens';
import { KanbanRequestError } from '../src/hermes/kanban/kanban-api';
import {
  emptyKanbanBoardPrefs, kanbanBoardPrefsStorageKey, loadKanbanBoardPrefs, normalizeKanbanBoardPrefs,
  parseKanbanBoardPrefs, saveKanbanBoardPrefs, serializeKanbanBoardPrefs, type KanbanScopeSnapshot,
} from '../src/hermes/kanban/scope';
import type { KanbanBoardMeta, KanbanBoardStats, KanbanHomeChannel, KanbanOrchestration, KanbanProject } from '../src/hermes/kanban/types';
import { DEFAULT_WORKFLOW } from '../src/hermes/kanban/workflow';
import {
  BOARD_COLOR_PRESETS, BOARD_NAME_REQUIRED_MESSAGE, BOARD_SLUG_EXISTS_MESSAGE, BOARD_SLUG_MESSAGE,
  BOARD_SLUG_REQUIRED_MESSAGE, BOARD_WORKDIR_ABSOLUTE_MESSAGE, boardColor, boardFormFromMeta, boardSlugFromName,
  boardTaskCount, buildBoardCreateInput, buildBoardUpdatePatch, buildKanbanBulkResult, bulkNeedsCompletionNote,
  bulkOpIsCurrent, bulkStatusPatch, bulkStatusTargets, bulkSuccessMessage, bulkUncertainFailureText,
  canMoveBoard, columnSelection, commonPriority, effectiveOrchestrationProfile, emptyKanbanBoardForm,
  fallbackBoardSlug, findBoardProject, foldBulkDeleteSettled, groupProjectsByAgent, initialBoardSlug,
  isBoardGoneError, isBoardPinned, isUncertainBulkFailure, moveBoardOrder, normalizeSelectedIds,
  orderBoardSlugs, orderKanbanBoards, pruneSelection, recheckBulkDeleteTargets, sameSelection, selectionAfterBulk,
  setColumnSelection, summarizeBulkResult, toggleBoardPin, toggleSelectedId, workspaceKindLabel,
  type KanbanBoardFormState, UNASSIGNED_STATS_LABEL, buildOrchestrationPatch, canSaveOrchestration,
  canToggleSubscription, formatKanbanAge, homeChannelTarget, kanbanPhase4Capabilities, oldestReadyAgeText,
  orchestrationDraftFrom, orchestrationProfileSummary, planSubscriptionToggle, platformLabel,
  profileDescriptionBlockedByActiveProfile, profileDescriptionState, sameProfileName, statsAssigneeRows,
  statsStageRows, statsTotal, withChannelSubscription,
} from '../src/features/kanban/kanban-phase4-logic';

const snap: KanbanScopeSnapshot = {
  origin: 'https://gw.example', username: 'Alice', devAttach: false, runtime: null,
  issuer: null, subject: 'u1', demo: false,
};

// ---------------------------------------------------------------- board prefs persistence (scope.ts)

{
  assert.deepEqual(emptyKanbanBoardPrefs(), { pinned: [], order: [] });
  assert.deepEqual(normalizeKanbanBoardPrefs(null), { pinned: [], order: [] });
  assert.deepEqual(normalizeKanbanBoardPrefs({ pinned: [' a ', '', 'a', 7 as never], order: ['b', 'b', ' '] }),
    { pinned: ['a'], order: ['b'] });
  assert.deepEqual(parseKanbanBoardPrefs(null), { pinned: [], order: [] });
  assert.deepEqual(parseKanbanBoardPrefs('{not json'), { pinned: [], order: [] });
  assert.deepEqual(parseKanbanBoardPrefs('[1]'), { pinned: [], order: [] });
  assert.deepEqual(parseKanbanBoardPrefs(JSON.stringify({
    pinned: [' library ', 'gone', 7, 'library'], order: ['default', 'library', 'gone', 'default'], extra: 1,
  })), { pinned: ['library', 'gone'], order: ['default', 'library', 'gone'] });
  assert.deepEqual(parseKanbanBoardPrefs(JSON.stringify({ pinned: 'library', order: null })),
    { pinned: [], order: [] });
  assert.equal(serializeKanbanBoardPrefs({ pinned: [' a ', 'a', ''], order: [' b ', 'b'] }),
    JSON.stringify({ pinned: ['a'], order: ['b'] }));

  assert.equal(kanbanBoardPrefsStorageKey(snap, 'default').startsWith('hermate.kanban.board-prefs.v1:'), true);
  const map = new Map<string, string>();
  const storage = {
    async getItem(key: string) { return map.get(key) ?? null; },
    async setItem(key: string, value: string) { map.set(key, value); },
  };
  assert.deepEqual(await loadKanbanBoardPrefs(storage, snap, 'default'), { pinned: [], order: [] });
  await saveKanbanBoardPrefs(storage, snap, 'default', { pinned: [' library '], order: ['default', 'library'] });
  assert.deepEqual(await loadKanbanBoardPrefs(storage, snap, 'default'),
    { pinned: ['library'], order: ['default', 'library'] });
  assert.deepEqual(await loadKanbanBoardPrefs(storage, snap, 'research-bot'), { pinned: [], order: [] },
    'profiles keep separate pins/order');
  assert.deepEqual(await loadKanbanBoardPrefs(storage, { ...snap, username: 'Bob' }, 'default'),
    { pinned: [], order: [] }, 'accounts keep separate pins/order');
  map.set(kanbanBoardPrefsStorageKey(snap, 'default'), 'garbage');
  assert.deepEqual(await loadKanbanBoardPrefs(storage, snap, 'default'), { pinned: [], order: [] });
}

// ---------------------------------------------------------------- ordering / pins

{
  const slugs = ['default', 'library', 'moon-lab', 'lab-two'];
  const prefs = {
    pinned: ['moon-lab', 'gone-board', 'library'],
    order: ['lab-two', 'gone-board', 'library', 'default', 'removed'],
  };
  assert.deepEqual(orderBoardSlugs(slugs, prefs), ['moon-lab', 'library', 'lab-two', 'default']);
  assert.deepEqual(orderBoardSlugs(slugs, null), slugs);
  assert.deepEqual(orderBoardSlugs([], prefs), []);
  assert.deepEqual(orderBoardSlugs([' s1 ', 's2', 's1'], { pinned: ['s2'], order: [] }), ['s2', 's1']);
  assert.equal(isBoardPinned(prefs, 'moon-lab'), true);
  assert.equal(isBoardPinned(prefs, 'default'), false);
  assert.equal(isBoardPinned(prefs, ''), false);
  assert.equal(isBoardPinned(null, 'default'), false);

  const boards = [
    { slug: 'default', name: 'D' }, { slug: 'library', name: 'L' },
    { slug: 'moon-lab', name: 'M' }, { slug: 'lab-two', name: 'T' },
  ];
  const ordered = orderKanbanBoards(boards, prefs);
  assert.deepEqual(ordered.map((b) => b.slug), ['moon-lab', 'library', 'lab-two', 'default']);
  assert.equal(ordered[0], boards[2], 'preserves board object identity');
  assert.deepEqual(orderKanbanBoards(boards, null).map((b) => b.slug), ['default', 'library', 'moon-lab', 'lab-two']);

  const base = { pinned: ['library'], order: ['default', 'library', 'moon-lab'] };
  const pinned = toggleBoardPin(slugs, base, 'moon-lab');
  assert.deepEqual(pinned, { pinned: ['library', 'moon-lab'], order: ['default', 'library', 'moon-lab'] });
  assert.deepEqual(toggleBoardPin(slugs, pinned, 'library'),
    { pinned: ['moon-lab'], order: ['default', 'library', 'moon-lab'] });
  assert.deepEqual(toggleBoardPin(slugs, pinned, 'removed-board'), pinned, 'unknown board is a no-op');
  assert.deepEqual(toggleBoardPin(slugs, pinned, ' '), pinned);

  // Move inside the pinned group changes the pin order; crossing into the
  // unpinned group (or out of range) is a no-op.
  const three = ['default', 'library', 'moon-lab'];
  const pinnedOrder = { pinned: ['moon-lab', 'library'], order: ['default', 'library', 'moon-lab'] };
  assert.deepEqual(canMoveBoard(three, pinnedOrder, 'moon-lab'), { up: false, down: true });
  assert.deepEqual(canMoveBoard(three, pinnedOrder, 'library'), { up: true, down: false });
  assert.deepEqual(canMoveBoard(three, pinnedOrder, 'default'), { up: false, down: false });
  assert.deepEqual(canMoveBoard(three, pinnedOrder, 'missing'), { up: false, down: false });
  const movedPinned = moveBoardOrder(three, pinnedOrder, 'moon-lab', 1);
  assert.deepEqual(movedPinned, { pinned: ['library', 'moon-lab'], order: ['library', 'moon-lab', 'default'] });
  assert.deepEqual(moveBoardOrder(three, pinnedOrder, 'library', 1), normalizeKanbanBoardPrefs(pinnedOrder),
    'last pinned board cannot move below the unpinned group');
  assert.deepEqual(moveBoardOrder(three, pinnedOrder, 'default', -1), normalizeKanbanBoardPrefs(pinnedOrder),
    'first unpinned board cannot move above the pinned group');

  // Unpinned reorder + unknown stored slugs stay hidden in storage.
  const mixed = { pinned: ['gone-pin', 'moon-lab'], order: ['gone-order', 'default', 'library', 'moon-lab'] };
  assert.deepEqual(canMoveBoard(slugs, mixed, 'default'), { up: false, down: true });
  assert.deepEqual(canMoveBoard(slugs, mixed, 'library'), { up: true, down: true });
  const movedUnpinned = moveBoardOrder(slugs, mixed, 'default', 1);
  assert.deepEqual(movedUnpinned.pinned, ['moon-lab', 'gone-pin']);
  assert.deepEqual(movedUnpinned.order, ['moon-lab', 'library', 'default', 'lab-two', 'gone-order']);
  assert.deepEqual(orderBoardSlugs(slugs, movedUnpinned), ['moon-lab', 'library', 'default', 'lab-two']);
  assert.deepEqual(moveBoardOrder(slugs, mixed, 'lab-two', 1), normalizeKanbanBoardPrefs(mixed));
}

// ---------------------------------------------------------------- board meta helpers

{
  assert.equal(boardTaskCount({ total: 5, counts: { ready: 2 } }), 5);
  assert.equal(boardTaskCount({ counts: { ready: 2, archived: 4, done: 1 } }), 3);
  assert.equal(boardTaskCount(null), 0);
  assert.equal(boardColor('#60a5fa', THEMES.light), '#60a5fa');
  assert.equal(boardColor(' #ABC ', THEMES.light), '#AABBCC');
  for (const theme of Object.values(THEMES)) {
    for (const bad of ['red', '', null, '#12345', '#1234567']) assert.equal(boardColor(bad, theme), null);
    assert.equal(boardColor('#fff0', theme), theme.surface);
    assert.deepEqual(BOARD_COLOR_PRESETS.map(p => boardColor(p.value, theme)), AGENT_PALETTE.map(p => p[theme.scheme]));
    for (const value of ['#000', '#fff', '#6060607F', '#777', '#60a5fa', '#f87171', '#a78bfa', '#f472b6']) {
      const bg = boardColor(value, theme)!;
      assert.ok(contrast(readableInk(bg), bg) >= 4.5, value);
    }
  }
  assert.equal(workspaceKindLabel('scratch'), 'スクラッチ（一時領域）');
  assert.equal(workspaceKindLabel('worktree'), 'ワークツリー');
  assert.equal(workspaceKindLabel('dir'), 'ディレクトリ');
  assert.equal(workspaceKindLabel(''), '未設定');
  assert.equal(workspaceKindLabel('custom'), 'custom');
}

// ---------------------------------------------------------------- fallback board choice

{
  assert.equal(fallbackBoardSlug([{ slug: 'library' }, { slug: 'default' }], 'library'), 'default');
  assert.equal(fallbackBoardSlug([{ slug: 'library' }, { slug: 'moon' }], 'moon'), 'moon');
  assert.equal(fallbackBoardSlug([{ slug: 'library' }, { slug: 'moon' }], 'gone'), 'library');
  assert.equal(fallbackBoardSlug([{ slug: 'default', archived: true }, { slug: 'moon' }], 'default'), 'moon');
  assert.equal(fallbackBoardSlug([{ slug: 'default' }, { slug: 'moon' }], 'gone'), 'default');
  assert.equal(fallbackBoardSlug([{ slug: ' ' }, { slug: 'moon' }], ''), 'moon');
  assert.equal(fallbackBoardSlug([], 'default'), '');
  assert.equal(fallbackBoardSlug(null, 'default'), '');

  // Fresh selection (no stored board): prefer the server's current board.
  assert.equal(initialBoardSlug([{ slug: 'default' }, { slug: 'library' }], 'library'), 'library');
  assert.equal(initialBoardSlug([{ slug: 'library' }, { slug: 'default' }], 'library'), 'library');
  assert.equal(initialBoardSlug([{ slug: 'default' }, { slug: 'library' }], 'gone'), 'default');
  assert.equal(initialBoardSlug([{ slug: 'library' }, { slug: 'moon' }], ''), 'library');
  assert.equal(initialBoardSlug([{ slug: 'default', archived: true }, { slug: 'moon' }], 'default'), 'moon');
  assert.equal(initialBoardSlug([{ slug: ' ' }, { slug: 'moon' }], ''), 'moon');
  assert.equal(initialBoardSlug([], 'default'), '');
  assert.equal(initialBoardSlug(null, 'default'), '');

  assert.equal(isBoardGoneError(new KanbanRequestError(
    "board 'moon-lab' is archived", 404, "board 'moon-lab' is archived")), true);
  assert.equal(isBoardGoneError(new KanbanRequestError(
    'ボードが見つかりません', 404, "board 'x' does not exist")), true);
  assert.equal(isBoardGoneError(new KanbanRequestError(
    'アーカイブ済みのボードは操作できません', 404, "board 'x' is archived")), true);
  assert.equal(isBoardGoneError({ status: 404, detail: "board 'x' does not exist", message: 'HTTP 404' }), true);
  assert.equal(isBoardGoneError({ status: 404, detail: 'Not Found', message: 'Not Found' }), false);
  assert.equal(isBoardGoneError({ status: 500, message: "board 'x' is archived" }), false);
  assert.equal(isBoardGoneError(null), false);
  assert.equal(isBoardGoneError('board x is archived'), false);
}

// ---------------------------------------------------------------- multi-select

{
  assert.deepEqual(normalizeSelectedIds([' a ', '', 'a', 'b']), ['a', 'b']);
  const selected = new Set(['a', 'b', 'c']);
  const pruned = pruneSelection(selected, ['b', 'd']);
  assert.deepEqual(Array.from(pruned), ['b']);
  assert.equal(sameSelection(selected, new Set(['c', 'a', 'b'])), true);
  assert.equal(sameSelection(selected, pruned), false);
  assert.equal(sameSelection(new Set(), new Set()), true);
  assert.deepEqual(Array.from(toggleSelectedId(selected, 'b')).sort(), ['a', 'c']);
  assert.deepEqual(Array.from(toggleSelectedId(new Set(['a']), 'b')).sort(), ['a', 'b']);
  assert.deepEqual(Array.from(toggleSelectedId(new Set(['a']), '')).sort(), ['a']);

  const tasks = [{ id: 't1' }, { id: 't2' }];
  assert.deepEqual(columnSelection(tasks, new Set(['t1'])), { selectedCount: 1, allSelected: false, someSelected: true });
  assert.deepEqual(columnSelection(tasks, new Set(['t1', 't2'])), { selectedCount: 2, allSelected: true, someSelected: true });
  assert.deepEqual(columnSelection(tasks, new Set()), { selectedCount: 0, allSelected: false, someSelected: false });
  assert.deepEqual(columnSelection([], new Set(['t1'])), { selectedCount: 0, allSelected: false, someSelected: false });
  assert.deepEqual(Array.from(setColumnSelection(new Set(['x']), ['t1', 't2', ' '], true)).sort(), ['t1', 't2', 'x']);
  assert.deepEqual(Array.from(setColumnSelection(new Set(['x', 't1']), ['t1'], false)), ['x']);

  assert.equal(commonPriority([{ priority: 2 }, { priority: 2 }]), 2);
  assert.equal(commonPriority([{ priority: 2 }, { priority: 1 }]), 0);
  assert.equal(commonPriority([]), 0);
  assert.equal(commonPriority([{ priority: Number.NaN }, { priority: 0 }]), 0);
}

// ---------------------------------------------------------------- bulk results

{
  assert.deepEqual(bulkStatusTargets(DEFAULT_WORKFLOW), ['triage', 'todo', 'ready', 'blocked', 'done']);
  assert.deepEqual(bulkStatusTargets(null), []);
  const customWf = {
    ...DEFAULT_WORKFLOW,
    columns: [
      { key: 'triage', label: 'T', icon: '', drag_target: true },
      { key: 'running', label: 'R', icon: '', drag_target: false },
      { key: 'review', label: 'V', icon: '', drag_target: false },
      { key: 'scheduled', label: 'S', icon: '', drag_target: false },
      { key: 'done', label: 'D', icon: '', drag_target: true },
      { key: 'archived', label: 'A', icon: '', drag_target: false },
    ],
    archived: 'archived',
  };
  assert.deepEqual(bulkStatusTargets(customWf), ['triage', 'done']);

  const built = buildKanbanBulkResult([
    { id: 't1', ok: true },
    { id: 't2', ok: false, error: '' },
    { id: 't3', ok: false, error: 'not found' },
    { id: '', ok: true },
    null as never,
  ]);
  assert.deepEqual(built, {
    results: [{ id: 't1', ok: true }, { id: 't2', ok: false }, { id: 't3', ok: false, error: 'not found' }],
    okIds: ['t1'],
    failed: [{ id: 't2', reason: '操作に失敗しました' }, { id: 't3', reason: 'not found' }],
    okCount: 1,
    failedCount: 2,
  });

  const settled: PromiseSettledResult<unknown>[] = [
    { status: 'fulfilled', value: { deleted: true, task_id: 'a' } },
    { status: 'rejected', reason: new Error('nope') },
    { status: 'rejected', reason: new Error('') },
  ];
  const folded = foldBulkDeleteSettled(['a', 'b', 'c', 'd'], settled, (reason) => (
    reason instanceof Error ? reason.message : '操作に失敗しました'
  ));
  assert.deepEqual(folded.okIds, ['a']);
  assert.deepEqual(folded.failed, [
    { id: 'b', reason: 'nope' },
    { id: 'c', reason: '操作に失敗しました' },
    { id: 'd', reason: '操作に失敗しました' },
  ]);
  assert.equal(folded.okCount, 1);
  assert.equal(folded.failedCount, 3);
  assert.deepEqual(folded.results, [
    { id: 'a', ok: true },
    { id: 'b', ok: false, error: 'nope' },
    { id: 'c', ok: false, error: '操作に失敗しました' },
    { id: 'd', ok: false, error: '操作に失敗しました' },
  ]);
  const allDeleted = foldBulkDeleteSettled(['a'], [{ status: 'fulfilled', value: {} }], () => 'x');
  assert.equal(allDeleted.okCount, 1);
  assert.equal(allDeleted.failedCount, 0);

  const summary = summarizeBulkResult(folded, (id) => (
    id === 'b' ? 'Task B' : id === 'c' ? '  ' : undefined
  ));
  assert.equal(summary.countsText, '成功 1 件・失敗 3 件');
  assert.equal(summary.allOk, false);
  assert.deepEqual(summary.failed, [
    { id: 'b', title: 'Task B', reason: 'nope' },
    { id: 'c', title: 'c', reason: '操作に失敗しました' },
    { id: 'd', title: 'd', reason: '操作に失敗しました' },
  ]);
  const okSummary = summarizeBulkResult({ okCount: 2, failedCount: 0, failed: [] }, () => 'x');
  assert.equal(okSummary.allOk, true);
  assert.equal(okSummary.countsText, '成功 2 件・失敗 0 件');

  assert.equal(bulkSuccessMessage('status', 2), '2 件のステータスを移動しました');
  assert.equal(bulkSuccessMessage('assignee', 3), '3 件の担当を変更しました');
  assert.equal(bulkSuccessMessage('priority', 1), '1 件の優先度を変更しました');
  assert.equal(bulkSuccessMessage('archive', 4), '4 件をアーカイブしました');
  assert.equal(bulkSuccessMessage('delete', 2), '2 件を削除しました');

  const remaining = selectionAfterBulk(new Set(['a', 'b', 'c']), { okIds: ['a'] });
  assert.deepEqual(Array.from(remaining).sort(), ['b', 'c']);
  assert.deepEqual(Array.from(selectionAfterBulk(new Set(['a', 'b']), { okIds: [] })).sort(), ['a', 'b']);
  assert.equal(selectionAfterBulk(new Set(), { okIds: ['a'] }).size, 0);

  // Bulk delete confirmation is re-checked against the current selection + visible tasks.
  assert.deepEqual(recheckBulkDeleteTargets(['a', 'b'], ['b', 'a'], true), { action: 'confirm', ids: ['b', 'a'] });
  assert.deepEqual(recheckBulkDeleteTargets([' a ', 'a'], ['a'], true), { action: 'confirm', ids: ['a'] });
  assert.deepEqual(recheckBulkDeleteTargets(['a', 'b'], ['a'], true), { action: 'update', ids: ['a'] });
  assert.deepEqual(recheckBulkDeleteTargets(null, ['a'], true), { action: 'update', ids: ['a'] });
  assert.deepEqual(recheckBulkDeleteTargets(['a'], ['a'], false), { action: 'cancel', ids: [] });
  assert.deepEqual(recheckBulkDeleteTargets(['a'], [], true), { action: 'cancel', ids: [] });
  assert.deepEqual(recheckBulkDeleteTargets(['a'], null, true), { action: 'cancel', ids: [] });

  // Bulk generation/board context discards stale results.
  const op = { boardSlug: 'library', generation: 2 };
  assert.equal(bulkOpIsCurrent(op, 'library', 2), true);
  assert.equal(bulkOpIsCurrent(op, 'default', 2), false, 'board changed');
  assert.equal(bulkOpIsCurrent(op, 'library', 3), false, 'generation reset / left screen');

  // Non-per-id uncertainty detection + copy.
  assert.equal(isUncertainBulkFailure({ kind: 'request', status: 500 }), true);
  assert.equal(isUncertainBulkFailure({ kind: 'request', status: 503 }), true);
  assert.equal(isUncertainBulkFailure({ kind: 'request', status: 400 }), false);
  assert.equal(isUncertainBulkFailure({ kind: 'request', message: '一括操作の応答がタイムアウトしました' }), true);
  assert.equal(isUncertainBulkFailure({ kind: 'request', message: 'Network request failed' }), true);
  assert.equal(isUncertainBulkFailure({ kind: 'read-only' }), false);
  assert.equal(isUncertainBulkFailure({ kind: 'auth', status: 401 }), false);
  assert.equal(isUncertainBulkFailure({ kind: 'conflict', status: 409 }), false);
  assert.equal(isUncertainBulkFailure({ kind: 'unsupported' }), false);
  assert.equal(isUncertainBulkFailure(null), false);
  assert.equal(isUncertainBulkFailure('timeout'), false);
  assert.match(bulkUncertainFailureText('操作できませんでした: timeout'), /反映された可能性/);
  assert.match(bulkUncertainFailureText('操作できませんでした: timeout'), /timeout/);
  assert.doesNotMatch(bulkUncertainFailureText('  '), /\n/);

  // Bulk status patch mirrors the single-task done note -> result mapping.
  assert.deepEqual(bulkStatusPatch('done', ' 配信しました '), { status: 'done', result: '配信しました' });
  assert.deepEqual(bulkStatusPatch('done', '   '), { status: 'done' });
  assert.deepEqual(bulkStatusPatch('done'), { status: 'done' });
  assert.deepEqual(bulkStatusPatch('ready', 'ignored'), { status: 'ready' });
  assert.equal(bulkNeedsCompletionNote([{ status: 'review' }, { status: 'review' }]), false);
  assert.equal(bulkNeedsCompletionNote([{ status: 'review' }, { status: 'ready' }]), true);
  assert.equal(bulkNeedsCompletionNote([{ status: 'done' }]), true);
  assert.equal(bulkNeedsCompletionNote([]), false);
  assert.equal(bulkNeedsCompletionNote(null), false);
}

// ---------------------------------------------------------------- board form

{
  assert.equal(boardSlugFromName('  Moon Lab! '), 'moon-lab');
  assert.equal(boardSlugFromName('---'), '');
  assert.equal(boardSlugFromName('月面ラボ'), '');
  assert.equal(boardSlugFromName('A_B C'), 'a-b-c');
  assert.equal(boardSlugFromName(''), '');
  assert.deepEqual(emptyKanbanBoardForm(), {
    name: '', slug: '', description: '', icon: '', color: '',
    defaultWorkdir: '', projectId: '', projectProfile: '',
  });

  const meta: KanbanBoardMeta = {
    slug: 'library', name: '月面図書館', description: '蔵書点検', icon: '📚', color: '#fbbf24',
    default_workdir: '/demo/projects/library', default_workspace_kind: 'dir',
    project_id: 'demo-library', project_profile: null, project_name: '月面図書館',
    project_owner_missing: false, created_at: 123,
  };
  const formFromMeta = boardFormFromMeta(meta);
  assert.deepEqual(formFromMeta, {
    name: '月面図書館', slug: 'library', description: '蔵書点検', icon: '📚', color: '#fbbf24',
    defaultWorkdir: '/demo/projects/library', projectId: 'demo-library', projectProfile: '',
  });
  assert.deepEqual(boardFormFromMeta(null), emptyKanbanBoardForm());

  const validForm: KanbanBoardFormState = {
    name: ' 月面ラボ ', slug: ' Moon-Lab ', description: ' 説明 ', icon: ' 🧪 ', color: ' #22c55e ',
    defaultWorkdir: ' /demo/lab ', projectId: ' demo-observatory ', projectProfile: ' research-bot ',
  };
  assert.deepEqual(buildBoardCreateInput(validForm), {
    ok: true,
    value: {
      slug: 'moon-lab', name: '月面ラボ', description: '説明', icon: '🧪', color: '#22c55e',
      defaultWorkdir: '/demo/lab', projectId: 'demo-observatory', projectProfile: 'research-bot',
    },
  });
  assert.deepEqual(buildBoardCreateInput({
    ...emptyKanbanBoardForm(), name: 'Plain', slug: 'plain', projectProfile: 'research-bot', defaultWorkdir: '  ',
  }), { ok: true, value: { slug: 'plain', name: 'Plain' } }, 'profile is omitted without project id');
  assert.equal(buildBoardCreateInput({
    ...emptyKanbanBoardForm(), name: 'Home', slug: 'home', defaultWorkdir: '~/work',
  }).ok, true);
  assert.deepEqual(buildBoardCreateInput({ ...emptyKanbanBoardForm(), slug: 'x' }),
    { ok: false, field: 'name', message: BOARD_NAME_REQUIRED_MESSAGE });
  assert.deepEqual(buildBoardCreateInput({ ...emptyKanbanBoardForm(), name: 'X' }),
    { ok: false, field: 'slug', message: BOARD_SLUG_REQUIRED_MESSAGE });
  for (const badSlug of ['-bad', '_bad', 'UPPER?', 'a'.repeat(65), 'with space']) {
    assert.deepEqual(buildBoardCreateInput({ ...emptyKanbanBoardForm(), name: 'X', slug: badSlug }),
      { ok: false, field: 'slug', message: BOARD_SLUG_MESSAGE }, badSlug);
  }
  assert.equal(buildBoardCreateInput({ ...emptyKanbanBoardForm(), name: 'X', slug: 'A_B' }).ok, true);
  assert.deepEqual(buildBoardCreateInput({
    ...emptyKanbanBoardForm(), name: 'X', slug: 'ok', defaultWorkdir: 'relative/path',
  }), { ok: false, field: 'defaultWorkdir', message: BOARD_WORKDIR_ABSOLUTE_MESSAGE });
  const liveBoards = [{ slug: 'library', archived: false }, { slug: 'archived-one', archived: true }];
  assert.deepEqual(buildBoardCreateInput({
    ...emptyKanbanBoardForm(), name: 'Library', slug: ' Library ',
  }, liveBoards), { ok: false, field: 'slug', message: BOARD_SLUG_EXISTS_MESSAGE });
  assert.equal(buildBoardCreateInput({
    ...emptyKanbanBoardForm(), name: 'New', slug: 'new-board',
  }, liveBoards).ok, true);
  assert.equal(buildBoardCreateInput({
    ...emptyKanbanBoardForm(), name: 'Archived', slug: 'archived-one',
  }, liveBoards).ok, true, 'reviving an archived slug is allowed');
  assert.equal(buildBoardCreateInput({
    ...emptyKanbanBoardForm(), name: 'Library', slug: 'library',
  }, [{ slug: 'library', archived: true }]).ok, true, 'archived tombstones do not collide');

  // Editing unchanged metadata only sends the fields the form owns; workdir and
  // project stay omitted so the server keeps its mirroring behaviour.
  let updated = buildBoardUpdatePatch(formFromMeta, meta);
  assert.equal(updated.ok, true);
  if (updated.ok) {
    assert.deepEqual(updated.value, {
      name: '月面図書館', description: '蔵書点検', icon: '📚', color: '#fbbf24',
    });
  }
  updated = buildBoardUpdatePatch({ ...formFromMeta, description: ' 新説明 ', icon: '', color: '' }, meta);
  assert.equal(updated.ok, true);
  if (updated.ok) {
    assert.deepEqual(updated.value, { name: '月面図書館', description: '新説明', icon: '', color: '' });
  }
  updated = buildBoardUpdatePatch({ ...formFromMeta, defaultWorkdir: '/demo/new' }, meta);
  assert.equal(updated.ok, true);
  if (updated.ok) assert.equal(updated.value.defaultWorkdir, '/demo/new');
  updated = buildBoardUpdatePatch({ ...formFromMeta, defaultWorkdir: '  ' }, meta);
  assert.equal(updated.ok, true);
  if (updated.ok) assert.equal(updated.value.defaultWorkdir, '');
  // Linking a project without touching the workdir field leaves it out so the
  // server mirrors the project's primary repo.
  updated = buildBoardUpdatePatch({
    ...formFromMeta, projectId: 'demo-observatory', projectProfile: 'research-bot',
  }, meta);
  assert.equal(updated.ok, true);
  if (updated.ok) {
    assert.equal(updated.value.projectId, 'demo-observatory');
    assert.equal(updated.value.projectProfile, 'research-bot');
    assert.equal('defaultWorkdir' in updated.value, false);
    assert.equal('name' in updated.value, true);
  }
  updated = buildBoardUpdatePatch({ ...formFromMeta, projectId: '', projectProfile: '' }, meta);
  assert.equal(updated.ok, true);
  if (updated.ok) {
    assert.equal(updated.value.projectId, '');
    assert.equal('projectProfile' in updated.value, false);
  }
  // Older board with no recorded owner: resolving the owner from the project
  // list must not make an unchanged project look changed.
  updated = buildBoardUpdatePatch({ ...formFromMeta, projectProfile: 'default' }, meta);
  assert.equal(updated.ok, true);
  if (updated.ok) assert.equal('projectId' in updated.value, false);
  updated = buildBoardUpdatePatch({ ...formFromMeta, name: '  ' }, meta);
  assert.deepEqual(updated, { ok: false, field: 'name', message: BOARD_NAME_REQUIRED_MESSAGE });
  updated = buildBoardUpdatePatch({ ...formFromMeta, defaultWorkdir: 'rel' }, meta);
  assert.deepEqual(updated, { ok: false, field: 'defaultWorkdir', message: BOARD_WORKDIR_ABSOLUTE_MESSAGE });

  const projects: KanbanProject[] = [
    { id: 'demo-library', slug: 'library', name: '月面図書館', primary_path: '/demo/projects/library', icon: '📚', color: '#fbbf24', profile: 'default' },
    { id: 'demo-observatory', slug: 'observatory', name: '月面観測所', primary_path: '/demo/projects/observatory', profile: 'research-bot' },
    { id: 'p3', name: 'Third', profile: '' },
    { id: 'p4', name: 'Other', profile: 'research-bot' },
  ];
  const groups = groupProjectsByAgent(projects);
  assert.deepEqual(groups.map((g) => g.profile), ['default', 'research-bot', '']);
  assert.deepEqual(groups[1]!.projects.map((p) => p.id), ['demo-observatory', 'p4']);
  assert.deepEqual(groupProjectsByAgent(null), []);
  assert.equal(findBoardProject(projects, 'demo-observatory')?.name, '月面観測所');
  assert.equal(findBoardProject(projects, 'demo-observatory', 'research-bot')?.id, 'demo-observatory');
  assert.equal(findBoardProject(projects, 'observatory')?.id, 'demo-observatory');
  assert.equal(findBoardProject(projects, 'demo-observatory', 'default')?.profile, 'research-bot');
  assert.equal(findBoardProject(projects, 'nope'), null);
  assert.equal(findBoardProject(projects, ''), null);
}

// ---------------------------------------------------------------- read-only gating

{
  const writable = kanbanPhase4Capabilities(false);
  assert.deepEqual(writable, {
    editBoards: true, bulkActions: true, saveOrchestration: true, editProfileDescriptions: true,
    describeProfilesAuto: true, toggleSubscriptions: true,
    viewOrchestration: true, viewStats: true, viewSubscriptions: true,
  });
  const readOnly = kanbanPhase4Capabilities(true);
  assert.deepEqual(readOnly, {
    editBoards: false, bulkActions: false, saveOrchestration: false, editProfileDescriptions: false,
    describeProfilesAuto: false, toggleSubscriptions: false,
    viewOrchestration: true, viewStats: true, viewSubscriptions: true,
  });
  assert.equal(canToggleSubscription(false, false), true);
  assert.equal(canToggleSubscription(false, true), false);
  assert.equal(canToggleSubscription(true, false), false);
}

// ---------------------------------------------------------------- orchestration settings

{
  const base: KanbanOrchestration = {
    orchestrator_profile: '', default_assignee: 'research-bot', auto_decompose: true, auto_promote_children: false,
    resolved_orchestrator_profile: 'default', resolved_default_assignee: 'research-bot', active_profile: 'default',
  };
  assert.deepEqual(orchestrationDraftFrom(null), {
    orchestrator_profile: '', default_assignee: '', auto_decompose: false, auto_promote_children: false,
  });
  const draft = orchestrationDraftFrom(base);
  assert.deepEqual(draft, {
    orchestrator_profile: '', default_assignee: 'research-bot', auto_decompose: true, auto_promote_children: false,
  });
  assert.deepEqual(buildOrchestrationPatch(base, draft), {});
  assert.deepEqual(buildOrchestrationPatch(null, draft), {}, 'unloaded base never sends a patch');
  assert.deepEqual(buildOrchestrationPatch(base, { ...draft, orchestrator_profile: ' default ' }),
    { orchestrator_profile: 'default' });
  assert.deepEqual(buildOrchestrationPatch(base, { ...draft, default_assignee: '' }),
    { default_assignee: '' }, 'empty string clears the override');
  assert.deepEqual(buildOrchestrationPatch(base, { ...draft, auto_decompose: false, auto_promote_children: true }),
    { auto_decompose: false, auto_promote_children: true });
  assert.deepEqual(buildOrchestrationPatch(base, {
    orchestrator_profile: ' daily-helper ', default_assignee: 'default', auto_decompose: false, auto_promote_children: true,
  }), {
    orchestrator_profile: 'daily-helper', default_assignee: 'default', auto_decompose: false, auto_promote_children: true,
  });
  assert.equal(canSaveOrchestration(false, base, draft), false);
  assert.equal(canSaveOrchestration(false, base, { ...draft, orchestrator_profile: 'default' }), true);
  assert.equal(canSaveOrchestration(false, base, { ...draft, orchestrator_profile: 'default' }, true), false);
  assert.equal(canSaveOrchestration(true, base, { ...draft, orchestrator_profile: 'default' }), false);
  assert.equal(canSaveOrchestration(false, null, { ...draft, orchestrator_profile: 'default' }), false);

  assert.equal(sameProfileName(' Research-Bot ', 'research-bot'), true);
  assert.equal(sameProfileName('', ''), false);
  assert.equal(sameProfileName(null, 'default'), false);
  assert.equal(orchestrationProfileSummary('', 'default', 'default'), '未設定（有効: default）');
  assert.equal(orchestrationProfileSummary('research-bot', 'research-bot', 'default'), '有効: research-bot');
  assert.equal(orchestrationProfileSummary('research-bot', 'default', 'default'),
    '指定: research-bot（有効: default）');
  assert.equal(orchestrationProfileSummary('Default', 'default', 'default'), '有効: default');
  assert.equal(orchestrationProfileSummary('', '', '', () => ''), '未設定');
  assert.equal(orchestrationProfileSummary('', 'default', 'default', (name) => (name === 'default' ? 'ルナ' : name)),
    '未設定（有効: ルナ）');

  // Preview after unsetting uses the active profile, not the stale resolved value.
  const installed = ['research-bot', 'daily-helper'];
  assert.equal(effectiveOrchestrationProfile('', 'research-bot', 'default', installed), 'default');
  assert.equal(effectiveOrchestrationProfile('', 'research-bot', '', installed), 'research-bot');
  assert.equal(effectiveOrchestrationProfile('research-bot', 'default', 'default', installed), 'research-bot');
  assert.equal(effectiveOrchestrationProfile(' Research-Bot ', 'default', 'default', installed), 'Research-Bot');
  assert.equal(effectiveOrchestrationProfile('unknown', 'research-bot', 'default', installed), 'default');
  assert.equal(effectiveOrchestrationProfile('unknown', 'research-bot', '', installed), 'research-bot');
  assert.equal(effectiveOrchestrationProfile('', '', '', installed), '');
}

// ---------------------------------------------------------------- profile descriptions

{
  const manual = { description: ' 手書きの説明 ', description_auto: false };
  let state = profileDescriptionState(manual, '手書きの説明');
  assert.deepEqual(state, {
    trimmedDraft: '手書きの説明', dirty: false, canSave: false, canAuto: true, needsOverwriteConfirm: true,
  });
  state = profileDescriptionState(manual, ' 新しい説明 ');
  assert.equal(state.trimmedDraft, '新しい説明');
  assert.equal(state.dirty, true);
  assert.equal(state.canSave, true);
  assert.equal(state.canAuto, true);
  assert.equal(state.needsOverwriteConfirm, true);
  state = profileDescriptionState(manual, ' 手書きの説明 ');
  assert.equal(state.dirty, false, 'whitespace-only edits are not dirty');
  state = profileDescriptionState(manual, '');
  assert.equal(state.dirty, true, 'empty draft clears a saved description');
  assert.equal(state.canSave, true);

  state = profileDescriptionState(manual, '新しい説明', { readOnly: true });
  assert.equal(state.canSave, false);
  assert.equal(state.canAuto, false);
  assert.equal(state.needsOverwriteConfirm, false);
  state = profileDescriptionState(manual, '新しい説明', { saving: true });
  assert.equal(state.canSave, false);
  assert.equal(state.canAuto, false);
  state = profileDescriptionState(manual, '新しい説明', { describing: true });
  assert.equal(state.canSave, false);
  assert.equal(state.canAuto, false);

  const auto = { description: '自動の説明', description_auto: true };
  state = profileDescriptionState(auto, '自動の説明');
  assert.equal(state.needsOverwriteConfirm, false, 'auto descriptions can be regenerated without confirm');
  state = profileDescriptionState(auto, '書き換え');
  assert.equal(state.canSave, true);
  assert.equal(state.needsOverwriteConfirm, true, 'an unsaved manual draft also needs overwrite confirm');
  state = profileDescriptionState(auto, '');
  assert.equal(state.needsOverwriteConfirm, false, 'cleared auto text has no draft to protect');
  const empty = { description: '  ', description_auto: false };
  state = profileDescriptionState(empty, '');
  assert.equal(state.dirty, false);
  assert.equal(state.needsOverwriteConfirm, false);
  assert.equal(state.canAuto, true);
  state = profileDescriptionState(empty, '下書き');
  assert.equal(state.needsOverwriteConfirm, true, 'draft over an empty description is confirmed');
  state = profileDescriptionState(empty, '  ');
  assert.equal(state.needsOverwriteConfirm, false);

  // The server's `default` profile write target is the active profile's home.
  assert.equal(profileDescriptionBlockedByActiveProfile('default', 'research-bot'), true);
  assert.equal(profileDescriptionBlockedByActiveProfile(' Default ', 'research-bot'), true);
  assert.equal(profileDescriptionBlockedByActiveProfile('default', 'default'), false);
  assert.equal(profileDescriptionBlockedByActiveProfile('default', ''), false);
  assert.equal(profileDescriptionBlockedByActiveProfile('default', null), false);
  assert.equal(profileDescriptionBlockedByActiveProfile('research-bot', 'default'), false);
  state = profileDescriptionState(manual, '新しい説明', { blockedWriteTarget: true });
  assert.equal(state.canSave, false);
  assert.equal(state.canAuto, false);
  assert.equal(state.needsOverwriteConfirm, false);
}

// ---------------------------------------------------------------- home-channel subscriptions

{
  const channels: KanbanHomeChannel[] = [
    { platform: 'discord', chat_id: 'd1', thread_id: 't1', name: 'スタッフ', subscribed: false },
    { platform: 'telegram', chat_id: 'g1', thread_id: '', name: '基地', subscribed: true },
  ];
  const subscribe = planSubscriptionToggle(channels, 'discord', true);
  assert.ok(subscribe);
  assert.equal(subscribe.action, 'subscribe');
  assert.equal(subscribe.previous, false);
  assert.deepEqual(subscribe.optimistic.map((c) => [c.platform, c.subscribed]),
    [['discord', true], ['telegram', true]]);
  assert.equal(channels[0]!.subscribed, false, 'input list is not mutated');
  assert.equal(planSubscriptionToggle(channels, 'discord', false), null, 'same state is a no-op');
  assert.equal(planSubscriptionToggle(channels, 'slack', true), null, 'unknown platform is refused');
  assert.equal(planSubscriptionToggle(null as never, 'discord', true), null);

  const unsubscribe = planSubscriptionToggle(channels, 'telegram', false);
  assert.ok(unsubscribe);
  assert.equal(unsubscribe.action, 'unsubscribe');
  assert.equal(unsubscribe.previous, true);
  const rolledBack = withChannelSubscription(unsubscribe.optimistic, 'telegram', unsubscribe.previous);
  assert.deepEqual(rolledBack.map((c) => [c.platform, c.subscribed]),
    [['discord', false], ['telegram', true]], 'failure rollback restores the previous state');
  assert.deepEqual(withChannelSubscription(channels, 'slack', true).map((c) => c.subscribed), [false, true]);

  assert.equal(platformLabel('discord'), 'Discord');
  assert.equal(platformLabel('TELEGRAM'), 'Telegram');
  assert.equal(platformLabel('mastodon'), 'Mastodon');
  assert.equal(platformLabel(''), '');
  assert.equal(platformLabel(null), '');
  assert.equal(homeChannelTarget(channels[0]), 'スタッフ（d1 / スレッド t1）');
  assert.equal(homeChannelTarget(channels[1]), '基地（g1）');
  assert.equal(homeChannelTarget({ name: '', chat_id: 'c1', thread_id: '' }), 'c1');
  assert.equal(homeChannelTarget({ name: '', chat_id: '', thread_id: 't9' }), 'スレッド t9');
  assert.equal(homeChannelTarget({ name: '', chat_id: '', thread_id: '' }), '');
  assert.equal(homeChannelTarget(null), '');
}

// ---------------------------------------------------------------- board stats

{
  const stats: KanbanBoardStats = {
    by_status: { triage: 1, ready: 2, running: 1, done: 3, custom: 1, archived: 9 },
    by_assignee: {
      'research-bot': { ready: 1, running: 1, done: 1, archived: 4 },
      default: { triage: 1 },
      'daily-helper': { done: 2 },
      zero: { archived: 2 },
    },
    oldest_ready_age_seconds: 90061,
    now: 1000000,
  };
  assert.equal(statsTotal(stats), 8);
  assert.equal(statsTotal({ by_status: { archived: 5 } }), 0);
  assert.equal(statsTotal(null), 0);

  const stages = statsStageRows(stats, DEFAULT_WORKFLOW);
  assert.deepEqual(stages.map((r) => [r.key, r.label, r.count]), [
    ['triage', 'トリアージ', 1], ['todo', 'Todo', 0], ['scheduled', 'スケジュール', 0],
    ['ready', 'Ready', 2], ['running', '実行中', 1], ['blocked', 'ブロック', 0],
    ['review', 'レビュー', 0], ['done', '完了', 3], ['custom', 'custom', 1],
  ]);
  assert.equal(stages[0]!.icon, '◇');
  assert.equal(stages[3]!.icon, '▶');
  assert.equal(stages[7]!.icon, '✓');
  assert.deepEqual(statsStageRows(null, null).map((r) => r.count), [0, 0, 0, 0, 0, 0, 0, 0]);

  const rows = statsAssigneeRows(stats, DEFAULT_WORKFLOW);
  assert.deepEqual(rows.map((r) => [r.unassigned ? UNASSIGNED_STATS_LABEL : r.name, r.total]), [
    ['research-bot', 3], ['daily-helper', 2], ['default', 1], [UNASSIGNED_STATS_LABEL, 2],
  ]);
  assert.deepEqual(rows[0]!.breakdown, [
    { key: 'ready', label: 'Ready', count: 1 },
    { key: 'running', label: '実行中', count: 1 },
    { key: 'done', label: '完了', count: 1 },
  ]);
  const unassigned = rows[3]!;
  assert.deepEqual(unassigned.breakdown, [
    { key: 'ready', label: 'Ready', count: 1 },
    { key: 'custom', label: 'custom', count: 1 },
  ]);
  assert.equal(UNASSIGNED_STATS_LABEL, '未割当');

  const tie = statsAssigneeRows({
    by_status: { ready: 2 },
    by_assignee: { beta: { ready: 1 }, Alpha: { ready: 1 }, gamma: { ready: 0, archived: 3 } },
    oldest_ready_age_seconds: null,
    now: 1,
  }, DEFAULT_WORKFLOW);
  assert.deepEqual(tie.map((r) => r.name), ['Alpha', 'beta']);
  const onlyUnassigned = statsAssigneeRows({
    by_status: { ready: 2 },
    by_assignee: { zero: { archived: 1 } },
    oldest_ready_age_seconds: null,
    now: 1,
  }, DEFAULT_WORKFLOW);
  assert.equal(onlyUnassigned.length, 1);
  assert.equal(onlyUnassigned[0]!.unassigned, true);
  assert.equal(onlyUnassigned[0]!.total, 2);
  assert.deepEqual(onlyUnassigned[0]!.breakdown, [{ key: 'ready', label: 'Ready', count: 2 }]);
  assert.deepEqual(statsAssigneeRows(null, null), []);

  assert.equal(formatKanbanAge(0), '0 秒');
  assert.equal(formatKanbanAge(59.9), '59 秒');
  assert.equal(formatKanbanAge(60), '1 分');
  assert.equal(formatKanbanAge(3599), '59 分');
  assert.equal(formatKanbanAge(3600), '1 時間');
  assert.equal(formatKanbanAge(3660), '1 時間 1 分');
  assert.equal(formatKanbanAge(86399), '23 時間 59 分');
  assert.equal(formatKanbanAge(86400), '1 日');
  assert.equal(formatKanbanAge(90061), '1 日 1 時間');
  assert.equal(formatKanbanAge(-5), '0 秒');
  assert.equal(formatKanbanAge(null), '');
  assert.equal(formatKanbanAge(Number.NaN), '');
  assert.equal(oldestReadyAgeText(null), 'Ready のタスクはありません');
  assert.equal(oldestReadyAgeText(undefined), 'Ready のタスクはありません');
  assert.equal(oldestReadyAgeText(90061), '1 日 1 時間');
  assert.equal(oldestReadyAgeText(0), '0 秒');
}

console.log('kanban phase4 ui: board prefs, selection, bulk summary, board form, orchestration, descriptions, subscriptions, stats and gating OK');
