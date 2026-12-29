// bun poc/test-tabs.ts — the four fixed roots: links, when the tab bar shows, its geometry and its controls, and
// saved prefs from the versions that let people rearrange it.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { getFocusedRouteNameFromRoute } from '@react-navigation/core';
import { homeLink, isTabRoute, tabBarGeometry, tabBarVisible, tabLink, TAB_ROUTES } from '../src/navigation/tabs';
import { FONT, THEMES, contrast, fontStyle as realFontStyle } from '../src/theme/tokens';

assert.deepEqual(TAB_ROUTES, ['HomeTab', 'TodayTab', 'BoardTab', 'Hub']);
for (const name of TAB_ROUTES) assert.ok(isTabRoute(name));
for (const name of ['InboxTab', 'Main', '', undefined]) assert.ok(!isTabRoute(name));
assert.deepEqual(tabLink('TodayTab'), { screen: 'TodayTab' });
// Team stays under a conversation, even on a cold deep link
assert.deepEqual(homeLink({ screen: 'BotChat', params: { profile: 'p' } }),
  { screen: 'HomeTab', params: { screen: 'BotChat', params: { profile: 'p' }, initial: false } });
assert.deepEqual(homeLink({ screen: 'BotsHome', pop: true }), { screen: 'HomeTab', params: { screen: 'BotsHome', pop: true, initial: false } });

// ---- the bar belongs to the roots: cold link, mounted stack and back use the same rule ----
for (const tab of TAB_ROUTES) assert.ok(tabBarVisible(tab));
for (const screen of ['BotChat', 'Group']) {
  const link = { name: 'HomeTab', params: { screen } };
  const visible = (route: typeof link) => tabBarVisible('HomeTab', getFocusedRouteNameFromRoute(route));
  const routes = [{ name: 'BotsHome' }, { name: screen }];
  assert.equal(visible(link), false, `cold ${screen}`);
  assert.equal(visible({ ...link, state: { routes, index: 1 } } as typeof link), false, screen);
  assert.equal(visible({ ...link, state: { routes: routes.slice(0, 1), index: 0 } } as typeof link), true, `back from ${screen}`);
}
for (const t of Object.values(THEMES)) assert.ok(contrast(t.invfg, t.inv) >= 4.5 && contrast(t.invfg, t.dockActive) >= 4.5);

// ---- geometry: four tabs and 依頼, 44 dp targets at phone widths ----
for (const width of [280, 320, 360, 393, 430, 768, 800, 1024]) {
  const g = tabBarGeometry(width);
  assert.equal(g.barWidth + 2 * g.marginHorizontal, width);
  assert.ok(Math.abs(2 * g.padding + 4 * g.cellWidth + g.gap + g.requestWidth - g.barWidth) < 1e-9);
  assert.ok(g.cellWidth >= 44, `${width} dp: ${g.cellWidth}`);
  assert.ok(g.requestWidth >= 44 && g.requestWidth <= 78);
  assert.ok(g.pillWidth >= 44 && g.pillWidth <= g.cellWidth);
  if (width >= 768) assert.equal(g.barWidth, 480);
}
for (const width of [-1, 0, 1, 50, 200, NaN]) {
  for (const value of Object.values(tabBarGeometry(width))) assert.ok(Number.isFinite(value) && value >= 0);
}

// ---- the bar itself, without a native renderer ----
const react = await import('react');
const noop = () => {};
mock.module('react', () => ({ ...react, useSyncExternalStore: (_: unknown, get: Function) => get(), useEffect: noop }));
mock.module('react-native', () => ({ View: 'View', Text: 'Text', useWindowDimensions: () => ({ width: 320 }) }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ left: 0, right: 0, bottom: 0 }) }));
const key = 'hermate.prefs.v1';
const disk = new Map([[key, JSON.stringify({
  onboardingSeen: true, themeMode: 'dark', pinnedTabs: ['inbox', 'home'], hubCardOrder: ['app'], pushRelayUrl: 'https://old.example',
  favoriteModels: [{ provider: 'p', model: 'm' }], hiddenModels: [{ provider: 'p', model: 'x' }], teamView: 'grid', hubGauges: 'x',
})]]);
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); },
} }));
let theme = THEMES.light;
mock.module('../src/theme', () => ({ useTheme: () => ({ theme }), fontStyle: realFontStyle }));
mock.module('../src/components/AppIcon', () => ({ AppIcon: 'AppIcon' }));
mock.module('../src/components/Tap', () => ({ Tap: 'Tap' }));
mock.module('../src/components/motion', () => ({ hapticSelection: noop }));
const { FloatingTabBar, useDockPad, DOCK_T_PAD, DOCK_B_PAD } = await import('../src/components/FloatingTabBar');
const { SLIP_ROOM, setSlipWaiting } = await import('../src/features/notifications/tray-store');
const { takeAskRequest } = await import('../src/features/bots/ask-store');
const visits: unknown[][] = [];
const navigation = { navigate: (...a: unknown[]) => visits.push(a), getParent: () => navigation, emit: () => ({}) };
const routes = TAB_ROUTES.map((name) => ({ key: name, name }));
function controls(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(controls);
  if (!tree?.props) return [];
  if (typeof tree.type === 'function') return controls(tree.type(tree.props));
  return [tree.props, ...controls(tree.props.children)];
}
const bar = (index = 0) => controls(FloatingTabBar({ state: { routes, index }, navigation } as any));
const find = (label: string, index = 0) => bar(index).find((p) => p.accessibilityLabel === label)!;
assert.deepEqual(bar().filter((p) => p.accessibilityRole === 'tab').map((p) => [p.accessibilityLabel, p.accessibilityState.selected]),
  [['チーム', true], ['今日', false], ['タスク', false], ['管理', false]]);
const text = (label: string) => bar().find((p) => p.children === label && p.style).style;
assert.deepEqual([text('チーム').fontSize, text('チーム').lineHeight, text('チーム').fontFamily], [13, 16, FONT.bold]);
assert.deepEqual([text('依頼').fontSize, text('依頼').fontFamily], [16, FONT.extraBold]);
for (const tab of bar().filter((p) => p.accessibilityRole === 'tab')) assert.ok(tab.style.height >= 44);
assert.ok(find('依頼').style.width >= 44 && find('依頼').style.height >= 44);
const edge = () => bar().find((p) => p.accessibilityRole === 'tablist').style.boxShadow;
assert.equal(edge(), '0 0 0 1.5px rgba(255, 255, 255, 0.14)');
theme = THEMES.dark;
assert.equal(edge(), undefined, 'dark dock has no border');
find('今日').onPress();
find('管理').onPress();
find('チーム').onPress(); // already open: nothing to go to
find('依頼', 1).onPress();
assert.deepEqual(visits, [['TodayTab'], ['Hub'], ['Main', homeLink({ screen: 'BotsHome', pop: true })]]);
assert.equal(takeAskRequest(), true, '依頼 opens Ask on Team');

// the inbox slip's room above the tabs: only while it is there
assert.equal(useDockPad('dockt'), DOCK_T_PAD);
assert.equal(useDockPad('dockt', true), DOCK_T_PAD + SLIP_ROOM);
setSlipWaiting(true);
assert.equal(useDockPad('dockt'), DOCK_T_PAD + SLIP_ROOM);
assert.equal(useDockPad('dockb'), DOCK_B_PAD, 'a conversation has no slip');
setSlipWaiting(false);

// ---- prefs saved by older versions ----
const { getPrefs, loadPrefs, setTeamView, updatePrefs } = await import('../src/storage/prefs-store');
const { enterDemoAccount } = await import('../src/storage/account-data');
const loaded = await loadPrefs();
assert.deepEqual([loaded.themeMode, loaded.teamView, loaded.hubGauges, loaded.hiddenModels.length], ['dark', 'body', null, 1]);
for (const gone of ['pinnedTabs', 'hubCardOrder', 'favoriteModels', 'pushRelayUrl']) assert.ok(!(gone in loaded), gone);
await setTeamView('list');
const stored = JSON.parse(disk.get(key)!);
assert.equal(stored.teamView, 'list');
for (const gone of ['pinnedTabs', 'hubCardOrder', 'favoriteModels', 'pushRelayUrl']) assert.ok(!(gone in stored), `${gone} is not written back`);
const pin = { slug: 's', accountId: null, label: 'Weekly', scope: 'account' as const };
await updatePrefs({ hubGauges: [pin] });
const again = await import('../src/storage/prefs-store.ts?again');
const reread = await again.loadPrefs();
assert.deepEqual([reread.teamView, reread.hubGauges], ['list', [pin]], 'remembered on this device');
// the demo looks like the app the person left, and leaves nothing behind
const before = disk.get(key);
const exit = enterDemoAccount();
assert.deepEqual([getPrefs().teamView, getPrefs().hubGauges], ['list', null]);
await setTeamView('body');
exit();
assert.equal(getPrefs().teamView, 'list');
assert.equal(disk.get(key), before);
console.log('OK: 固定した4つのタブ（行き先・寸法・操作）と以前の設定の引き継ぎ');
