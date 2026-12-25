// bun poc/test-hub-controls.ts — exercise the actual tab and editor callbacks without a native renderer.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { enterDemoAccount } from '../src/storage/account-data';
import { FEATURE_TAB_ROUTE, DEFAULT_HUB_CARD_ORDER, DEFAULT_PINNED_TABS } from '../src/navigation/hub-layout';
import { FONT, THEMES, fontStyle as realFontStyle } from '../src/theme/tokens';

const react = await import('react');
const noop = () => {};
let state: unknown;
mock.module('react', () => ({
  ...react, useSyncExternalStore: (_: unknown, get: Function) => get(),
  useState: (initial: unknown) => [state ?? initial, (next: unknown) => { state = next; }],
}));
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', AccessibilityInfo: { announceForAccessibility: noop },
  useWindowDimensions: () => ({ width: 320 }),
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ left: 0, right: 0, bottom: 0 }) }));
mock.module('@react-native-async-storage/async-storage', () => ({ default: {} }));
let currentTheme = THEMES.light;
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: currentTheme }), fontStyle: realFontStyle }));
mock.module('../src/components/AppIcon', () => ({ AppIcon: 'AppIcon' }));
mock.module('../src/components/Tap', () => ({ Tap: 'Tap' }));
mock.module('../src/components/motion', () => ({ hapticSelection: noop }));
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', BottomSheet: 'BottomSheet', Card: 'Card', ConfirmDialog: 'ConfirmDialog', HeaderBack: 'Back',
  ListRow: 'ListRow', PillButton: 'PillButton', PressableRow: 'PressableRow', ScreenHeader: 'Header',
  Separator: 'Separator', Tap: 'Tap', useHeaderPad: () => 0,
}));
const { getPrefs } = await import('../src/storage/prefs-store');
const { FloatingTabBar, setTabAttention } = await import('../src/components/FloatingTabBar');
const { TabBarEditorScreen } = await import('../src/features/hub/TabBarEditorScreen');
const { HubReorderScreen } = await import('../src/features/hub/HubReorderScreen');
const exitDemo = enterDemoAccount();
const visits: string[] = [];
const navigation = { navigate: (route: string) => visits.push(route), getParent: () => navigation, emit: () => ({}) };
const routes = [...Object.values(FEATURE_TAB_ROUTE), 'Hub'].map(name => ({ key: name, name }));
const dock = () => FloatingTabBar({ state: { routes, index: 0 }, navigation } as any);
const editor = () => TabBarEditorScreen({ navigation } as any);
const reorder = () => HubReorderScreen({ navigation } as any);
function controls(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(controls);
  if (!tree?.props) return [];
  if (typeof tree.type === 'function') return controls(tree.type(tree.props));
  if (tree.props.visible === false) return [];
  return [tree.props, ...controls(tree.props.children)];
}
function find(render: Function, label: string) {
  const button = controls(render()).find(p => (p.accessibilityLabel ?? p.label ?? p.title) === label);
  assert.ok(button, `missing ${label}`);
  return button;
}
const tap = (render: Function, label: string) => {
  const button = find(render, label);
  assert.ok(!button.disabled);
  button.onPress();
};
assert.equal(find(dock, 'チーム').accessibilityState.selected, true);
// Tab bar details (mock #dock): ink pill with the light-only 1.5 dp edge, 13 dp tab labels, 16 / 800 for 依頼.
const tabList = () => controls(dock()).find(p => p.accessibilityRole === 'tablist');
assert.equal(tabList().style.boxShadow, '0 0 0 1.5px rgba(255, 255, 255, 0.14)');
const textNode = (label: string) => controls(dock()).find(p => p.children === label && p.style);
const teamLabel = textNode('チーム');
assert.equal(teamLabel.style.fontSize, 13);
assert.equal(teamLabel.style.lineHeight, 16);
assert.equal(teamLabel.style.fontFamily, FONT.bold);
const requestLabel = textNode('依頼');
assert.equal(requestLabel.style.fontSize, 16);
assert.equal(requestLabel.style.fontFamily, FONT.extraBold);
assert.equal(requestLabel.style.fontWeight, '800');
// Small-phone dock keeps 44 dp tab and request targets (320 dp window in this mock).
const requestTap = find(dock, '依頼');
assert.ok(requestTap.style.width >= 44 && requestTap.style.height >= 44);
for (const tab of controls(dock()).filter(p => p.accessibilityRole === 'tab')) {
  const flat = Array.isArray(tab.style) ? Object.assign({}, ...tab.style.filter(Boolean)) : tab.style;
  assert.ok((flat.minHeight ?? flat.height ?? 44) >= 44, `tab ${tab.accessibilityLabel} touch target`);
}
currentTheme = THEMES.dark;
assert.equal(tabList().style.boxShadow, undefined, 'dark dock has no border');
currentTheme = THEMES.light;
tap(dock, '今日');
tap(dock, '管理');
tap(dock, '依頼');
tap(reorder, 'タブバーを編集、3 件');
assert.deepEqual(visits, ['TodayTab', 'Hub', 'Main', 'TabBarEditor']);
assert.equal(find(editor, 'チームを上へ').disabled, true);
tap(editor, 'チームを下へ');
tap(editor, '受信を追加');
assert.deepEqual(getPrefs().pinnedTabs, ['today', 'home', 'board', 'inbox']);
setTabAttention('inbox', true);
assert.equal(find(dock, '受信、要対応あり').accessibilityRole, 'tab');
tap(editor, '連携を追加');
assert.equal(find(editor, '入れ替えるタブを選択').visible, true);
tap(editor, 'タスクを連携に置き換える');
assert.deepEqual(getPrefs().pinnedTabs, ['today', 'home', 'connect', 'inbox']);
for (const name of ['チーム', '今日', '連携']) tap(editor, `${name}をタブから外す`);
assert.equal(find(editor, '受信をタブから外す').disabled, true);
assert.deepEqual(getPrefs().pinnedTabs, ['inbox']);
tap(reorder, '連携中を上へ');
tap(reorder, '初期設定に戻す');
assert.equal(getPrefs().hubCardOrder[0], 'connect');
find(reorder, '配置を戻しますか？').onConfirm();
assert.deepEqual(getPrefs().pinnedTabs, DEFAULT_PINNED_TABS);
assert.deepEqual(getPrefs().hubCardOrder, DEFAULT_HUB_CARD_ORDER);
exitDemo();
console.log('OK: 墨のタブバー・タブ編集・管理の並べ替えと初期化');
