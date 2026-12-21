// bun poc/test-kanban-phase4-ui.ts — pure Kanban Phase 4 UI logic: board
// pin/order persistence + ordering, fallback board choice + missing-board error
// detection, multi-select pruning/column state, bulk result summaries incl.
// per-id delete folding, and board form validation / create+update body building.
import assert from 'node:assert/strict';
import { KanbanRequestError } from '../src/hermes/kanban/kanban-api';
import {
  emptyKanbanBoardPrefs, kanbanBoardPrefsStorageKey, loadKanbanBoardPrefs, normalizeKanbanBoardPrefs,
  parseKanbanBoardPrefs, saveKanbanBoardPrefs, serializeKanbanBoardPrefs, type KanbanScopeSnapshot,
} from '../src/hermes/kanban/scope';
import type { KanbanBoardMeta, KanbanProject } from '../src/hermes/kanban/types';
import { DEFAULT_WORKFLOW } from '../src/hermes/kanban/workflow';
import {
  BOARD_COLOR_PRESETS, BOARD_NAME_REQUIRED_MESSAGE, BOARD_SLUG_MESSAGE, BOARD_SLUG_REQUIRED_MESSAGE,
  BOARD_WORKDIR_ABSOLUTE_MESSAGE, boardColor, boardFormFromMeta, boardSlugFromName, boardTaskCount,
  buildBoardCreateInput, buildBoardUpdatePatch, buildKanbanBulkResult, bulkStatusTargets, bulkSuccessMessage,
  canMoveBoard, columnSelection, commonPriority, emptyKanbanBoardForm, fallbackBoardSlug, findBoardProject,
  foldBulkDeleteSettled, groupProjectsByAgent, isBoardGoneError, isBoardPinned, moveBoardOrder, normalizeSelectedIds,
  orderBoardSlugs, orderKanbanBoards, pruneSelection, sameSelection, selectionAfterBulk, setColumnSelection,
  summarizeBulkResult, toggleBoardPin, toggleSelectedId, workspaceKindLabel, type KanbanBoardFormState,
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
  assert.equal(boardColor('#60a5fa'), '#60a5fa');
  assert.equal(boardColor(' #ABC '), '#ABC');
  assert.equal(boardColor('red'), null);
  assert.equal(boardColor(''), null);
  assert.equal(boardColor(null), null);
  assert.ok(BOARD_COLOR_PRESETS.length >= 4);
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

console.log('kanban phase4 ui: board prefs, selection, bulk summary and board form OK');
