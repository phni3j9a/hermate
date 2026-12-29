// bun poc/test-kanban-dock.ts — Kanban board menus moved to bottom sheets (board name / selection count),
// independent root routes for NewTask / Stats / BoardDiagnostics / Orchestration / BoardManagement, and the
// selection dock replacing the tab bar on an empty board.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { DEFAULT_WORKFLOW } from '../src/hermes/kanban/workflow';
import { defaultCreateStage } from '../src/features/kanban/kanban-logic';
import { THEMES } from '../src/theme/tokens';

const react = await import('react');
const noop = () => {};
const slots: unknown[] = [];
let cursor = 0;
const resolve = (value: any, prev?: unknown) => typeof value === 'function' ? value(prev) : value;
mock.module('react', () => ({
  ...react, useRef: (current: unknown) => ({ current }), useCallback: (fn: Function) => fn,
  useMemo: (fn: Function) => fn(), useEffect: noop,
  useState(initial: unknown) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = resolve(initial);
    return [slots[i], (next: unknown) => { slots[i] = resolve(next, slots[i]); }];
  },
}));
mock.module('@react-navigation/native', () => ({ useFocusEffect: noop, useIsFocused: () => true }));
mock.module('react-native', () => ({ View: 'View', Text: 'Text', ScrollView: 'ScrollView' }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 24 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: THEMES.light }), fontStyle: noop, readableInk: noop, TABULAR_NUMS: {} }));
mock.module('../src/components', () => ({
  AppIcon: noop, BottomSheet: noop, ConfirmDialog: noop, EmptyState: noop, HeaderBack: noop, HeaderCircleButton: noop,
  PressableRow: noop, PrimaryButton: noop, ScreenHeader: noop, Spinner: noop, Tap: noop, hapticSelection: noop,
  useDockFoot: () => 24, useDockPad: () => 110, useHeaderPad: () => 0,
}));
let replaced: boolean | undefined;
mock.module('../src/navigation/tab-replacement', () => ({ useTabReplacement: (value: boolean) => { replaced = value; } }));
mock.module('../src/features/connectors/parts', () => ({ Notice: noop }));
mock.module('../src/features/bots/Toast', () => ({ useToast: () => ({ show: noop, node: null }) }));
mock.module('../src/features/kanban/parts', () => ({ KanbanLoading: noop, PaperRow: noop, useAgentName: () => noop }));
for (const name of ['BulkActionSheet', 'BulkResultSheet', 'FilterSheet', 'StageMoveSheet', 'KanbanBoard']) {
  mock.module(`../src/features/kanban/${name}`, () => ({ [name]: noop }));
}
mock.module('../src/features/kanban/use-kanban', () => ({ useKanban: () => ({
  boardSlug: 'empty', board: { columns: [] }, boards: [], boardMeta: { slug: 'empty', name: 'Moon Base' },
  state: 'ready', connected: true, workflow: DEFAULT_WORKFLOW,
  filters: { assignee: '', tenant: '', includeArchived: false }, activeWorkers: [],
  profiles: [], assignees: [], error: null, conflict: null, notice: null, readOnly: false,
  refresh: noop, reload: noop, setFilters: noop, clearFilters: noop, clearConflict: noop, clearNotice: noop,
}) }));
const { KanbanScreen } = await import('../src/features/kanban/KanbanScreen');

const navCalls: { name: string; params: any }[] = [];
const nav = {
  navigate(name: string, params?: any) { navCalls.push({ name, params }); },
  goBack: noop, dispatch: noop,
};
function elements(node: any, out: any[] = []): any[] {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const item of node) elements(item, out); return out; }
  if ('props' in node) {
    out.push(node);
    for (const value of Object.values(node.props ?? {})) {
      if (value && typeof value === 'object') elements(value, out);
    }
  }
  return out;
}
const propsOf = (tree: any) => elements(tree).map((el) => el.props ?? {});
function render(route: any = { name: 'BoardTab' }) {
  cursor = 0;
  replaced = undefined;
  return propsOf(KanbanScreen({ navigation: nav, route } as any));
}
const find = (list: any[], label: string) => list.find((p) =>
  p.title === label || p.label === label || p.accessibilityLabel === label);
const openMenu = () => {
  const menuButton = find(render(), 'メニュー');
  assert.ok(menuButton?.onPress, 'header menu button');
  menuButton.onPress();
};

// Initial state: board pill opens management, the board menu is a bottom sheet titled by board name.
let view = render();
assert.equal(replaced, false);
assert.equal(find(view, 'ボード: Moon Base、タップで管理')?.onPress !== undefined, true);
find(view, 'ボード: Moon Base、タップで管理')!.onPress();
assert.deepEqual(navCalls.at(-1), { name: 'BoardManagement', params: { board: 'empty' } });

// Board operations live in the board-name bottom sheet, not a header popover.
openMenu();
view = render();
const boardSheet = view.find((p) => p.visible === true && p.title === 'Moon Base');
assert.ok(boardSheet, 'board menu bottom sheet titled by board name');
assert.ok(find(view, '選択して一括操作'), 'bulk select action inside board sheet');
find(view, '選択して一括操作')!.onPress();
view = render();
assert.equal(replaced, true, 'selection bar replaces tabs');

// Bulk operations live in a bottom sheet titled by the selection count; the dock stays usable.
const bulkButton = view.find((p) => p.accessibilityLabel === 'タスクを選択してください');
assert.ok(bulkButton);
assert.ok(view.find((p) => p.visible === false && p.title === '一括操作'));
const cancel = render().find((p) => p.accessibilityLabel === '複数選択をキャンセル');
assert.ok(cancel?.onPress);
cancel.onPress();
assert.equal(render().find((p) => p.accessibilityLabel === '複数選択をキャンセル'), undefined);
assert.equal(replaced, false);

// Independent root routes from the board menu / header new button.
for (const [label, route] of [
  ['ボードの統計', 'Stats'],
  ['ボード診断', 'BoardDiagnostics'],
  ['オーケストレーション設定', 'Orchestration'],
  ['ボードを管理', 'BoardManagement'],
] as const) {
  openMenu();
  const item = find(render(), label);
  assert.ok(item?.onPress, label);
  item.onPress();
  assert.deepEqual(navCalls.at(-1), { name: route, params: { board: 'empty' } }, label);
}
const newButton = find(render(), 'タスクを作成');
assert.ok(newButton?.onPress);
newButton.onPress();
assert.deepEqual(navCalls.at(-1), {
  name: 'NewTask', params: { board: 'empty', initialStage: defaultCreateStage(DEFAULT_WORKFLOW) },
});

// Scoped Kanban entry forwards profile / assignee to the independent pages.
const scoped = render({ name: 'Kanban', params: { profile: 'luna', assignee: 'research' } });
find(scoped, 'ボード: Moon Base、タップで管理').onPress();
assert.deepEqual(navCalls.at(-1), {
  name: 'BoardManagement', params: { board: 'empty', profile: 'luna', assignee: 'research' },
});

console.log('OK: board/bulk bottom menus, root routes, and empty-board selection dock');
