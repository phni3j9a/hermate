// bun poc/test-board-pages.ts — independent board management / board form root pages (mock pages,
// row menus, pin & order, default/last protection, confirmed archive/hard delete, board selection and
// the create/edit form order, auto slug, project/colour/directory constraints and editSlug).
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { THEMES, agentColor, fontStyle, readableInk, TABULAR_NUMS } from '../src/theme/tokens';
import { BOARD_COLOR_PRESETS, moveBoardOrder, toggleBoardPin } from '../src/features/kanban/kanban-phase4-logic';

const noop = () => {};
// ---------------------------------------------------------------- tiny React hook harness
const hookSlots: any[] = [];
let hookCursor = 0;
function canReuse(slot: any, deps?: unknown[]) {
  return !!slot && (!deps || (slot.deps.length === deps.length && deps.every((d, i) => Object.is(d, slot.deps[i]))));
}
const react = await import('react');
mock.module('react', () => ({
  ...react,
  useState(initial: any) {
    const i = hookCursor++;
    if (!(i in hookSlots)) hookSlots[i] = { value: typeof initial === 'function' ? initial() : initial };
    return [hookSlots[i].value, (next: any) => {
      hookSlots[i].value = typeof next === 'function' ? next(hookSlots[i].value) : next;
    }];
  },
  useRef(initial: any) {
    const i = hookCursor++;
    if (!(i in hookSlots)) hookSlots[i] = { current: initial };
    return hookSlots[i];
  },
  useMemo(fn: () => any, deps?: unknown[]) {
    const i = hookCursor++;
    if (!canReuse(hookSlots[i], deps)) hookSlots[i] = { deps, value: fn() };
    return hookSlots[i].value;
  },
  useCallback(fn: any, deps?: unknown[]) {
    const i = hookCursor++;
    if (!canReuse(hookSlots[i], deps)) hookSlots[i] = { deps, value: fn };
    return hookSlots[i].value;
  },
  useEffect(fn: () => any, deps?: unknown[]) {
    const i = hookCursor++;
    if (!canReuse(hookSlots[i], deps)) {
      hookSlots[i]?.cleanup?.();
      const cleanup = fn();
      hookSlots[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
    }
  },
}));

mock.module('react-native', () => ({
  View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView', RefreshControl: 'RefreshControl',
}));
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme: THEMES.light }), fontStyle, TABULAR_NUMS, readableInk, agentColor,
}));
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', BottomSheet: 'BottomSheet', ConfirmDialog: 'ConfirmDialog', EmptyState: 'EmptyState',
  FieldNote: 'FieldNote', MockPage: 'MockPage', PressableRow: 'PressableRow', PrimaryButton: 'PrimaryButton',
  Spinner: 'Spinner', Tap: 'Tap', hapticSelection: noop,
}));
mock.module('../src/features/connectors/parts', () => ({
  Field: 'Field', Note: 'Note', Notice: 'Notice',
}));
mock.module('../src/features/kanban/parts', () => ({
  PaperRow: 'PaperRow', BriefField: 'BriefField', ChoiceRow: 'ChoiceRow', SectionTitle: 'SectionTitle',
  WarnCallout: 'WarnCallout', KanbanLoading: 'KanbanLoading',
  useAgentName: () => (name?: string | null) => (name ? `Agent:${name}` : '未割当'),
}));
const toastCalls: string[] = [];
mock.module('../src/features/bots/Toast', () => ({
  useToast: () => ({ show: (message: string) => { toastCalls.push(message); }, node: null }),
}));
let lastKanbanOptions: any;
let controller: any;
mock.module('../src/features/kanban/use-kanban', () => ({
  useKanban: (options: any) => { lastKanbanOptions = options; return controller; },
}));

const { BoardManagementScreen } = await import('../src/features/kanban/BoardManagementScreen');
const { BoardFormScreen } = await import('../src/features/kanban/BoardFormScreen');

// ---------------------------------------------------------------- tree helpers
function walk(node: any, out: any[] = []): any[] {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const item of node) walk(item, out); return out; }
  if ('props' in node) {
    out.push(node);
    for (const value of Object.values(node.props ?? {})) {
      if (value && typeof value === 'object') walk(value, out);
    }
  }
  return out;
}
const elements = (tree: any) => walk(tree);
const textList = (tree: any): string[] => {
  const out: string[] = [];
  const visit = (n: any) => {
    if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return; }
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (n && typeof n === 'object' && 'props' in n) visit(n.props?.children);
  };
  visit(tree);
  return out;
};
const byType = (tree: any, type: string) => elements(tree).filter((e) => e.type === type);
const propOf = (tree: any, type: string, pred: (p: any) => boolean) =>
  elements(tree).filter((e) => e.type === type).map((e) => e.props).find(pred);
const tap = (tree: any, label: string) =>
  propOf(tree, 'Tap', (p) => p.accessibilityLabel === label)
  ?? propOf(tree, 'PressableRow', (p) => p.accessibilityLabel === label);
const field = (tree: any, label: string) => propOf(tree, 'Field', (p) => p.label === label);
const choice = (tree: any, label: string) => propOf(tree, 'ChoiceRow', (p) => p.accessibilityLabel === label || p.title === label);
const menuRows = (tree: any) => elements(tree).filter((e) => e.type === 'PaperRow').map((e) => e.props);
const rowLabel = (p: any) => `${p.title}`;

// ---------------------------------------------------------------- fixtures
const projects = [
  { id: 'p1', slug: 'observatory', name: 'Observatory', primary_path: '/srv/obs', profile: 'research' },
  { id: 'p2', slug: 'library', name: 'Library', primary_path: '/srv/lib', profile: 'luna' },
];
const boards = () => [
  { slug: 'default', name: '月面基地', description: '基地の日常業務', icon: '月', color: '#7ABADC', total: 2, counts: { ready: 2 } },
  { slug: 'library', name: '図書館の改装', description: '新刊棚を増設する', color: '#E5C98B', total: 4, counts: { ready: 4 } },
  { slug: 'observatory', name: '観測プログラム', total: 1, counts: { done: 1 } },
];
const libraryMeta = {
  slug: 'library', name: '図書館の改装', description: '新刊棚を増設する', icon: '', color: '#E5C98B',
  default_workdir: '/srv/lib', default_workspace_kind: 'dir', project_id: 'p1', project_profile: 'research', total: 4,
};
type Calls = {
  setBoard: string[]; setBoardPrefs: any[]; deleteBoard: any[]; createBoard: any[]; updateBoard: any[];
  fetchProjects: any[]; reload: number;
};
function makeController(overrides: Record<string, any> = {}) {
  const calls: Calls = {
    setBoard: [], setBoardPrefs: [], deleteBoard: [], createBoard: [], updateBoard: [], fetchProjects: [], reload: 0,
  };
  const ctl: any = {
    boards: boards(), boardSlug: 'default', boardPrefs: { pinned: ['default'], order: ['default', 'library', 'observatory'] },
    readOnly: false, state: 'ready', error: null, connected: true,
    api: {
      fetchProjects: async (opts: any) => { calls.fetchProjects.push(opts); return projects; },
    },
    reload: () => { calls.reload++; },
    setBoard: async (slug: string) => { calls.setBoard.push(slug); ctl.boardSlug = slug; },
    setBoardPrefs: (prefs: any) => { calls.setBoardPrefs.push(prefs); ctl.boardPrefs = prefs; },
    deleteBoard: async (slug: string, opts?: any) => {
      calls.deleteBoard.push({ slug, opts });
      ctl.boards = ctl.boards.filter((board: any) => board.slug !== slug);
      if (ctl.boardSlug === slug) ctl.boardSlug = ctl.boards[0]?.slug ?? '';
    },
    createBoard: async (input: any) => { calls.createBoard.push(input); return { board: { slug: input.slug, name: input.name }, current: 'default' }; },
    updateBoard: async (slug: string, patch: any) => { calls.updateBoard.push({ slug, patch }); return { slug, name: patch.name ?? slug }; },
    ...overrides,
  };
  return { ctl, calls };
}
const nav = {
  calls: [] as { kind: string; name?: string; params?: any }[],
  navigate(name: string, params?: any) { this.calls.push({ kind: 'navigate', name, params }); },
  goBack() { this.calls.push({ kind: 'goBack' }); },
  isFocused() { return true; },
};
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function reset(c: any, overrides: Record<string, any> = {}) {
  hookSlots.length = 0; hookCursor = 0;
  nav.calls.length = 0; toastCalls.length = 0; lastKanbanOptions = undefined;
  Object.assign(c.ctl, overrides);
}
function renderManagement(params: Record<string, any> = { board: 'default', profile: 'luna', assignee: 'research' }) {
  hookCursor = 0;
  return BoardManagementScreen({ navigation: nav, route: { params } } as any);
}
function renderForm(params: Record<string, any>) {
  hookCursor = 0;
  return BoardFormScreen({ navigation: nav, route: { params } } as any);
}
async function mountManagement(c: any, params?: Record<string, any>) {
  renderManagement(params);
  renderManagement(params);
  await flush();
  return renderManagement(params);
}
async function mountForm(c: any, params: Record<string, any>) {
  renderForm(params);
  renderForm(params);
  await flush();
  return renderForm(params);
}

// ---------------------------------------------------------------- management: list, order, menus, navigation
{
  const { ctl, calls } = makeController();
  controller = ctl;
  reset({ ctl });
  const tree = await mountManagement({ ctl });
  assert.deepEqual(lastKanbanOptions, { board: 'default', profile: 'luna', assignee: '' });
  const page = propOf(tree, 'MockPage', () => true);
  assert.equal(page.title, 'ボード');
  assert.equal(page.subtitle, '固定したボードが上に並びます');
  assert.equal(page.act.label, 'ボードを作成');
  assert.equal(typeof page.onBack, 'function');

  // Pinned boards come first; order within groups follows stored prefs.
  ctl.boardPrefs = { pinned: ['library'], order: ['default', 'library', 'observatory'] };
  const orderedTree = renderManagement();
  const labels = elements(orderedTree).filter((e) => e.type === 'PressableRow'
    && String(e.props.accessibilityLabel ?? '').includes('タップで切り替え')).map((e) => e.props.accessibilityLabel);
  assert.equal(labels.length, 3);
  assert.match(labels[0], /^図書館の改装、/);
  assert.match(labels[1], /^月面基地、/);
  assert.match(labels[2], /^観測プログラム、/);
  assert.ok(labels.some((l) => l.includes('固定中') && l.startsWith('図書館の改装')));
  assert.ok(labels.some((l) => l.includes('表示中') && l.startsWith('月面基地')));

  // Row menu: bottom sheet titled by board name with pin / order / edit / archive / delete.
  ctl.boardPrefs = { pinned: ['default'], order: ['default', 'library', 'observatory'] };
  renderManagement();
  tap(renderManagement(), '観測プログラムの操作').onPress();
  const opened = renderManagement();
  const sheet = propOf(opened, 'BottomSheet', (p) => p.visible === true);
  assert.equal(sheet.title, '観測プログラム');
  const rows = menuRows(opened);
  assert.deepEqual(rows.map(rowLabel), ['固定する', '上に移動', '下に移動', '編集', 'アーカイブ', '完全削除']);
  assert.equal(rows[1].disabled, false); // can move up inside the unpinned group
  assert.equal(rows[2].disabled, true);  // already last
  assert.equal(rows[4].disabled, false);
  assert.equal(rows[5].disabled, false);
  assert.equal(rows[5].danger, true);

  // Move persists the same pinned group order.
  rows[1].onPress();
  assert.equal(calls.setBoardPrefs.length, 1);
  const expectedMoved = moveBoardOrder(['default', 'library', 'observatory'],
    { pinned: ['default'], order: ['default', 'library', 'observatory'] }, 'observatory', -1);
  assert.deepEqual(calls.setBoardPrefs[0], expectedMoved);
  assert.deepEqual(ctl.boardPrefs.pinned, ['default']);
  assert.deepEqual(orderedNames(renderManagement()), ['月面基地', '観測プログラム', '図書館の改装']);

  // Pin toggles via the shared helper.
  tap(renderManagement(), '図書館の改装の操作').onPress();
  const pinMenu = renderManagement();
  const pin = menuRows(pinMenu).find((r) => r.title === '固定する');
  assert.ok(pin);
  const prefsBeforePin = JSON.parse(JSON.stringify(ctl.boardPrefs));
  pin.onPress();
  assert.deepEqual(calls.setBoardPrefs.at(-1), toggleBoardPin(
    ['default', 'observatory', 'library'], prefsBeforePin, 'library',
  ));
  assert.deepEqual(ctl.boardPrefs.pinned, ['default', 'library']);

  // Edit navigates to the independent form with editSlug and serializable scope params.
  tap(renderManagement(), '図書館の改装の操作').onPress();
  const editRow = menuRows(renderManagement()).find((r) => r.title === '編集');
  editRow.onPress();
  assert.deepEqual(nav.calls.at(-1), {
    kind: 'navigate', name: 'BoardForm',
    params: { board: 'default', profile: 'luna', assignee: 'research', editSlug: 'library' },
  });
  renderManagement();
  assert.equal(propOf(renderManagement(), 'MockPage', () => true).act.label, 'ボードを作成');
  propOf(renderManagement(), 'MockPage', () => true).act.onPress();
  assert.deepEqual(nav.calls.at(-1), {
    kind: 'navigate', name: 'BoardForm', params: { board: 'default', profile: 'luna', assignee: 'research' },
  });

  // Choosing a board persists the selection and returns to the board.
  const before = calls.setBoard.length;
  const libraryRow = elements(renderManagement()).find((e) => e.type === 'PressableRow'
    && String(e.props.accessibilityLabel ?? '').startsWith('図書館の改装、'));
  assert.ok(libraryRow);
  await libraryRow.props.onPress();
  await flush();
  assert.deepEqual(calls.setBoard, ['library']);
  assert.equal(nav.calls.at(-1).kind, 'goBack');
  assert.equal(calls.setBoard.length, before + 1);

  // default board protects archive and hard delete even with other boards present.
  ctl.boardSlug = 'default';
  renderManagement();
  tap(renderManagement(), '月面基地の操作').onPress();
  const defaultRows = menuRows(renderManagement());
  assert.equal(defaultRows.find((r) => r.title === 'アーカイブ').disabled, true);
  assert.equal(defaultRows.find((r) => r.title === '完全削除').disabled, true);
}
function orderedNames(tree: any) {
  return elements(tree).filter((e) => e.type === 'PressableRow'
    && String(e.props.accessibilityLabel ?? '').includes('タップで切り替え'))
    .map((e) => e.props.accessibilityLabel.split('、')[0]);
}

// ---------------------------------------------------------------- management: archive / hard delete confirmations
{
  const { ctl, calls } = makeController();
  controller = ctl;
  reset({ ctl });
  await mountManagement({ ctl });
  tap(renderManagement(), '図書館の改装の操作').onPress();
  menuRows(renderManagement()).find((r) => r.title === 'アーカイブ').onPress();
  const confirm = propOf(renderManagement(), 'ConfirmDialog', (p) => p.visible === true);
  assert.equal(confirm.title, '「図書館の改装」をアーカイブしますか？');
  assert.equal(confirm.confirmLabel, 'アーカイブ');
  confirm.onConfirm();
  await flush();
  assert.deepEqual(calls.deleteBoard, [{ slug: 'library', opts: undefined }]);
  assert.equal(toastCalls.at(-1), 'ボード「図書館の改装」をアーカイブしました');
  assert.ok(!elements(renderManagement()).some((e) => e.props?.accessibilityLabel?.startsWith?.('図書館の改装、')));

  // Hard delete needs confirmation too and sends hardDelete:true.
  tap(renderManagement(), '観測プログラムの操作').onPress();
  menuRows(renderManagement()).find((r) => r.title === '完全削除').onPress();
  const hard = propOf(renderManagement(), 'ConfirmDialog', (p) => p.visible === true);
  assert.equal(hard.title, '「観測プログラム」を完全に削除しますか？');
  assert.equal(hard.confirmLabel, '完全に削除');
  hard.onConfirm();
  await flush();
  assert.deepEqual(calls.deleteBoard.at(-1), { slug: 'observatory', opts: { hardDelete: true } });
  assert.equal(toastCalls.at(-1), 'ボード「観測プログラム」を完全に削除しました');
}

// ---------------------------------------------------------------- management: last board protection, read-only, empty
{
  const { ctl } = makeController({ boards: [{ slug: 'library', name: '図書館の改装', total: 1, counts: {} }], boardSlug: 'library' });
  controller = ctl;
  reset({ ctl });
  await mountManagement({ ctl });
  tap(renderManagement(), '図書館の改装の操作').onPress();
  const rows = menuRows(renderManagement());
  assert.equal(rows.find((r) => r.title === 'アーカイブ').disabled, true);
  assert.equal(rows.find((r) => r.title === '完全削除').disabled, true);
  assert.equal(rows.find((r) => r.title === '編集').disabled, undefined);
}
{
  const { ctl, calls } = makeController({ readOnly: true });
  controller = ctl;
  reset({ ctl });
  await mountManagement({ ctl });
  const tree = renderManagement();
  assert.equal(propOf(tree, 'MockPage', () => true).act, null);
  assert.ok(textList(tree).some((t) => t.includes('テストモード中はボードの作成・編集・削除はできません')));
  tap(tree, '図書館の改装の操作').onPress();
  const menu = menuRows(renderManagement());
  assert.deepEqual(menu.map(rowLabel), ['固定する', '上に移動', '下に移動']);
  // selection still works read-only
  await tap(renderManagement(), '図書館の改装、4 件、タップで切り替え').onPress();
  await flush();
  assert.deepEqual(calls.setBoard, ['library']);
}
{
  const { ctl } = makeController({ boards: [], boardSlug: '' });
  controller = ctl;
  reset({ ctl });
  await mountManagement({ ctl, }, { board: '', profile: 'luna' });
  const tree = renderManagement({ board: '', profile: 'luna' });
  assert.equal(propOf(tree, 'EmptyState', () => true).title, 'ボードがありません');
}

// ---------------------------------------------------------------- form: create order, auto slug, validation, project/colour/dir payload
{
  const { ctl, calls } = makeController({ boards: boards() });
  controller = ctl;
  reset({ ctl });
  const params = { board: 'default', profile: 'luna' };
  let tree = await mountForm({ ctl }, params);
  assert.deepEqual(lastKanbanOptions, { board: 'default', profile: 'luna', assignee: '' });
  assert.deepEqual(calls.fetchProjects, [{ allAgents: true }]);
  let page = propOf(tree, 'MockPage', () => true);
  assert.equal(page.title, '新しいボード');
  assert.equal(page.close, true);
  assert.equal(page.act.label, '作成');

  // Mock field order: name, slug, icon, description, color, workdir, project.
  const labels = layoutLabels(tree);
  const positions = ['ボード名', '識別子（slug）', 'アイコン（任意）', '説明（任意）', '色（任意）', '既定の作業ディレクトリ（任意）', 'プロジェクト']
    .map((text) => labels.indexOf(text));
  assert.ok(positions.every((pos) => pos >= 0), `all labels present: ${positions}`);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'fields follow the mock order');
  assert.equal(field(tree, '識別子（slug）').value, '');

  // Duplicate slug and relative workdir are refused in the form.
  field(renderForm(params), 'ボード名').onChangeText('Moon Lab');
  renderForm(params);
  assert.equal(field(renderForm(params), '識別子（slug）').value, 'moon-lab');
  field(renderForm(params), '識別子（slug）').onChangeText('default');
  renderForm(params);
  await propOf(renderForm(params), 'MockPage', () => true).act.onPress();
  const dupTree = renderForm(params);
  assert.equal(calls.createBoard.length, 0);
  assert.ok(textList(dupTree).some((t) => t.includes('同じ slug のボードが既にあります')));

  field(dupTree, '識別子（slug）').onChangeText('moon-lab');
  renderForm(params);
  field(renderForm(params), '既定の作業ディレクトリ（任意）').onChangeText('relative/path');
  renderForm(params);
  await propOf(renderForm(params), 'MockPage', () => true).act.onPress();
  const badDirTree = renderForm(params);
  assert.equal(calls.createBoard.length, 0);
  assert.ok(textList(badDirTree).some((t) => t.includes('作業ディレクトリは絶対パス')));

  // Fill the remaining fields and submit.
  field(badDirTree, '既定の作業ディレクトリ（任意）').onChangeText('/srv/moon');
  propOf(renderForm(params), 'BriefField', (p) => p.label === '説明（任意）').onChangeText('実験の段取り');
  const preset = BOARD_COLOR_PRESETS[0];
  tap(renderForm(params), `色: ${preset.label}`).onPress();
  renderForm(params);
  choice(renderForm(params), 'プロジェクト: Observatory').onPress();
  tree = renderForm(params);
  assert.equal(choice(tree, 'プロジェクト: Observatory').selected, true);
  assert.equal(tooltipState(tree, `色: ${preset.label}`), true);
  await propOf(renderForm(params), 'MockPage', () => true).act.onPress();
  assert.deepEqual(calls.createBoard, [{
    slug: 'moon-lab', name: 'Moon Lab', description: '実験の段取り', color: preset.value,
    defaultWorkdir: '/srv/moon', projectId: 'p1', projectProfile: 'research',
  }]);
  assert.equal(nav.calls.at(-1).kind, 'goBack');
}

function layoutLabels(tree: any): string[] {
  const out: string[] = [];
  for (const el of elements(tree)) {
    if (el.type === 'Field' || el.type === 'BriefField' || el.type === 'SectionTitle') out.push(String(el.props.label ?? el.props.children ?? ''));
    else if (el.type === 'Text' && typeof el.props.children === 'string') out.push(el.props.children);
  }
  return out;
}
function tooltipState(tree: any, label: string) {
  const el = elements(tree).find((e) => e.type === 'Tap' && e.props.accessibilityLabel === label);
  return el?.props.accessibilityState?.checked;
}

// ---------------------------------------------------------------- form: edit mode uses editSlug, keeps slug immutable
{
  const { ctl, calls } = makeController({ boards: [boards()[0], libraryMeta, boards()[2]], boardSlug: 'default' });
  controller = ctl;
  reset({ ctl });
  const params = { board: 'default', profile: 'luna', editSlug: 'library' };
  let tree = await mountForm({ ctl }, params);
  let page = propOf(tree, 'MockPage', () => true);
  assert.equal(page.title, 'ボードを編集');
  assert.equal(page.act.label, '保存');
  assert.equal(field(tree, 'ボード名').value, '図書館の改装');
  assert.equal(field(tree, '識別子（slug）'), undefined);
  assert.ok(textList(tree).some((t) => t === '識別子: library'));
  assert.equal(field(tree, '既定の作業ディレクトリ（任意）').value, '/srv/lib');
  assert.equal(propOf(tree, 'BriefField', (p) => p.label === '説明（任意）').value, '新刊棚を増設する');
  assert.equal(choice(tree, 'プロジェクト: Observatory').selected, true);

  field(tree, 'ボード名').onChangeText('図書館の改装2');
  // A live refresh updates the server metadata, not the user's untouched fields.
  ctl.boards = ctl.boards.map((b: any) => b.slug === 'library'
    ? { ...b, project_id: 'p2', default_workdir: '/srv/updated', description: '他の端末の変更' } : b);
  tree = renderForm(params);
  await propOf(tree, 'MockPage', () => true).act.onPress();
  assert.deepEqual(calls.updateBoard, [{
    slug: 'library',
    patch: { name: '図書館の改装2' },
  }]);
  assert.equal(nav.calls.at(-1).kind, 'goBack');

  // A later server error stays on the form with the message.
  ctl.updateBoard = async () => { throw new Error('このボードは更新できません'); };
  nav.calls.length = 0;
  const again = renderForm(params);
  await propOf(again, 'MockPage', () => true).act.onPress();
  const failed = renderForm(params);
  assert.equal(nav.calls.length, 0);
  const notice = propOf(failed, 'Notice', (p) => p.tone === 'error');
  assert.ok(notice && String(notice.text).includes('このボードは更新できません'));
}

// ---------------------------------------------------------------- form: missing edit target, read-only redirect
{
  const { ctl } = makeController({ boards: [boards()[0]], boardSlug: 'default' });
  controller = ctl;
  reset({ ctl });
  const tree = await mountForm({ ctl }, { board: 'default', editSlug: 'ghost' });
  assert.equal(propOf(tree, 'EmptyState', () => true).title, 'ボードが見つかりません');
}
{
  const { ctl } = makeController({ readOnly: true });
  controller = ctl;
  reset({ ctl });
  renderForm({ board: 'default' });
  renderForm({ board: 'default' });
  assert.equal(nav.calls.filter((c) => c.kind === 'goBack').length, 1);
}

console.log('OK: board management and board form pages');
