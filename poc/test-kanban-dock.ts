// bun poc/test-kanban-dock.ts — selection on an empty tab must own the dock even without KanbanBoard.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { DEFAULT_WORKFLOW } from '../src/hermes/kanban/workflow';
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
mock.module('@react-navigation/native', () => ({ useFocusEffect: noop }));
mock.module('react-native', () => ({ View: 'View', Text: 'Text', ScrollView: 'ScrollView' }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 24 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: THEMES.light }), fontStyle: noop, readableInk: noop, TABULAR_NUMS: {} }));
mock.module('../src/components', () => ({
  AppIcon: noop, ConfirmDialog: noop, EmptyState: noop, FloatingPopover: noop, HeaderBack: noop, HeaderCircleButton: noop,
  PressableRow: noop, PrimaryButton: noop, ScreenHeader: noop, Spinner: noop, Tap: noop, hapticSelection: noop,
  useDockFoot: () => 24, useDockPad: () => 110, useHeaderPad: () => 0,
}));
let replaced: boolean | undefined;
mock.module('../src/navigation/hub-mode', () => ({ BACK_TO_HUB: {}, useTabReplacement: (value: boolean) => { replaced = value; } }));
mock.module('../src/features/connectors/parts', () => ({ Notice: noop }));
mock.module('../src/features/bots/Toast', () => ({ useToast: () => ({ show: noop }) }));
mock.module('../src/features/kanban/parts', () => ({ KanbanLoading: noop, useAgentName: () => noop }));
for (const name of ['BoardDiagnosticsSheet', 'BoardFormSheet', 'BoardManagementSheet', 'BulkActionSheet', 'BulkResultSheet',
  'FilterSheet', 'NewTaskSheet', 'OrchestrationSheet', 'StageMoveSheet', 'StatsSheet', 'TaskReassignSheet', 'KanbanBoard']) {
  mock.module(`../src/features/kanban/${name}`, () => ({ [name]: noop }));
}
mock.module('../src/features/kanban/use-kanban', () => ({ useKanban: () => ({
  boardSlug: 'empty', board: { columns: [] }, boards: [], state: 'ready', connected: true,
  workflow: DEFAULT_WORKFLOW, filters: { assignee: '', tenant: '', includeArchived: false }, activeWorkers: [],
}) }));
const { KanbanScreen } = await import('../src/features/kanban/KanbanScreen');
function controls(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(controls);
  return tree?.props ? [tree.props, ...controls(tree.props.children)] : [];
}
function render() {
  cursor = 0;
  replaced = undefined;
  const props = controls(KanbanScreen({ navigation: {}, route: { name: 'BoardTab' } } as any));
  return (label: string) => props.find(p => (p.label ?? p.accessibilityLabel) === label);
}
const start = render();
assert.equal(replaced, false);
start('選択して一括操作').onPress();
const select = render();
assert.equal(replaced, true);
select('複数選択をキャンセル').onPress();
assert.equal(render()('複数選択をキャンセル'), undefined);
assert.equal(replaced, false);
console.log('OK: empty board selection replaces tabs until cancelled');
