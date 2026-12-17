// bun poc/test-hub-layout.ts — タブとハブの独立した並び・メニュー・保存・寸法
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import {
  DEFAULT_PINNED_TABS, FEATURE_IDS, FEATURE_TAB_ROUTE, cardMenu, dragSlotAt, featureLink, featureOfRoute, hubAttention, moveItem,
  normalizeHubCardOrder, normalizePinnedTabs, pinFeature, replacePinned, startupTabRoute, tabBarGeometry,
  tabMenu, unpinFeature, visibleTabRoutes,
} from '../src/navigation/hub-layout';
import { enterDemoAccount } from '../src/storage/account-data';

const defaults = ['chat', 'bots'] as const;
for (const [feature, tab, hub] of [
  ['chat', 'Chat', 'HubChat'], ['bots', 'Bots', 'HubBots'], ['connectors', 'Connectors', 'HubConnectors'],
  ['rateLimits', 'RateLimitsTab', 'HubRateLimits'], ['settings', 'SettingsTab', 'HubSettings'],
] as const) {
  assert.deepEqual(featureLink([feature], feature), { screen: tab, params: undefined });
  assert.deepEqual(featureLink([], feature), { screen: 'Hub', params: { screen: hub, params: undefined, initial: false } });
}
const thread = { screen: 'ChatThread', params: { storedSessionId: 'session', searchQuery: 'text' } } as const;
const bot = { screen: 'BotChat', params: { profile: 'profile' } } as const;
assert.deepEqual(featureLink(defaults, 'chat', thread), { screen: 'Chat', params: { ...thread, initial: false } });
assert.deepEqual(featureLink(['bots'], 'chat', thread), {
  screen: 'Hub', params: { screen: 'HubChat', initial: false, params: { ...thread, initial: false } },
});
assert.deepEqual(featureLink(defaults, 'bots', bot), { screen: 'Bots', params: { ...bot, initial: false } });
assert.deepEqual(featureLink(['chat'], 'bots', bot), {
  screen: 'Hub', params: { screen: 'HubBots', initial: false, params: { ...bot, initial: false } },
});
assert.deepEqual(featureLink(['chat'], 'bots', { screen: 'BotsHome', pop: true }), {
  screen: 'Hub', params: { screen: 'HubBots', initial: false, params: { screen: 'BotsHome', pop: true, initial: false } },
});
const full = ['chat', 'bots', 'settings', 'rateLimits'] as const;
for (const raw of [undefined, null, {}, 'chat', [], [false, 'Hub', '__proto__']]) {
  assert.deepEqual(normalizePinnedTabs(raw), defaults);
  assert.notEqual(normalizePinnedTabs(raw), DEFAULT_PINNED_TABS);
  assert.deepEqual(normalizeHubCardOrder(raw), FEATURE_IDS);
}
assert.deepEqual(normalizePinnedTabs(['chat', 'chat', 7, 'unknown', ...full, 'connectors']), full);
assert.deepEqual(normalizeHubCardOrder(['settings', null, 'settings', 'bad', 'bots']),
  ['settings', 'bots', 'chat', 'connectors', 'rateLimits']);
assert.deepEqual(pinFeature(defaults, 'settings'), ['chat', 'bots', 'settings']);
assert.deepEqual(pinFeature(defaults, 'chat'), defaults);
assert.deepEqual(pinFeature(full, 'connectors'), full);
assert.deepEqual(unpinFeature(defaults, 'chat'), ['bots']);
assert.deepEqual(unpinFeature(['bots'], 'bots'), ['bots']);
assert.deepEqual(replacePinned(full, 'bots', 'connectors'), ['chat', 'connectors', 'settings', 'rateLimits']);
assert.deepEqual(replacePinned(full, 'bots', 'chat'), full);
assert.deepEqual(replacePinned(defaults, 'settings', 'connectors'), defaults);
assert.deepEqual(moveItem([], 0, 5), []);
assert.deepEqual(moveItem(full, -1, 99), ['bots', 'settings', 'rateLimits', 'chat']);
assert.deepEqual(full, ['chat', 'bots', 'settings', 'rateLimits']);

const grid = (x: number, y: number) => dragSlotAt(x, y, 186.5, 120, 5);
assert.equal(grid(-500, -500), 0);
assert.equal(grid(93, 59), 0);
assert.equal(grid(94, 59), 1);
assert.equal(grid(-1, 61), 2);
assert.equal(grid(500, 120), 3);
assert.equal(grid(0, 240), 4);
assert.equal(grid(186.5, 240), 4); // empty sixth slot
assert.equal(grid(500, 500), 4);
for (const pinned of [1, 2, 3, 4]) {
  const { cellWidth } = tabBarGeometry(pinned + 1, 393);
  assert.equal(dragSlotAt(-cellWidth, 0, cellWidth, 0, pinned), 0);
  assert.equal(dragSlotAt(cellWidth * pinned, 0, cellWidth, 0, pinned), pinned - 1); // Hub
  assert.equal(dragSlotAt(cellWidth * 0.51, 500, cellWidth, 0, pinned), Math.min(1, pinned - 1));
}

assert.deepEqual(cardMenu(['chat'], 'chat'), { kind: 'pinned', canUnpin: false, canReorder: true });
assert.deepEqual(cardMenu(full, 'chat'), { kind: 'pinned', canUnpin: true, canReorder: true });
assert.deepEqual(cardMenu(defaults, 'settings'), { kind: 'pin' });
assert.deepEqual(cardMenu(full, 'connectors'), { kind: 'replace', candidates: full });
assert.deepEqual(tabMenu(['chat'], 'chat'), { canUnpin: false, canReorder: false, replacement: undefined });
assert.deepEqual(tabMenu(defaults, 'bots'), { canUnpin: true, canReorder: true, replacement: undefined });
assert.equal(tabMenu(full, 'bots').replacement, 'connectors');
assert.equal(tabMenu(full, 'connectors').replacement, undefined);
for (const id of FEATURE_IDS) assert.equal(featureOfRoute(FEATURE_TAB_ROUTE[id]), id);
assert.equal(featureOfRoute('Hub'), undefined);
assert.deepEqual(visibleTabRoutes(defaults), ['Chat', 'Bots', 'Hub']);
assert.deepEqual(visibleTabRoutes(full), ['Chat', 'Bots', 'SettingsTab', 'RateLimitsTab', 'Hub']);
assert.equal(startupTabRoute([]), 'Chat');
assert.equal(hubAttention(defaults, { bots: true }), false);
assert.equal(hubAttention(['chat'], { bots: false }), false);
assert.equal(hubAttention(['chat'], { bots: true }), true);

for (const width of [768, 800, 1024]) {
  for (let n = 2; n <= 5; n++) {
    const { marginHorizontal, cellWidth } = tabBarGeometry(n, width);
    assert.equal(cellWidth * n, 480);
    assert.equal(marginHorizontal, (width - 480) / 2);
  }
}
for (const width of [320, 393]) {
  const three = tabBarGeometry(3, width);
  assert.equal(three.marginHorizontal, 38);
  assert.equal(three.pillWidth, 68);
  for (let n = 2; n <= 5; n++) {
    const { marginHorizontal, cellWidth, pillWidth } = tabBarGeometry(n, width);
    assert.equal(2 * marginHorizontal + n * cellWidth, width);
    assert.ok(pillWidth >= 48 && pillWidth <= cellWidth - 8);
    if (n > 2) assert.ok(marginHorizontal < tabBarGeometry(n - 1, width).marginHorizontal);
  }
}
assert.deepEqual([2, 3, 4, 5].map(n => {
  const { marginHorizontal, pillWidth } = tabBarGeometry(n, 393);
  return [marginHorizontal, pillWidth];
}), [[72, 72], [38, 68], [24, 64], [16, 56]]);
assert.deepEqual(tabBarGeometry(5, 230), { marginHorizontal: 5, cellWidth: 44, pillWidth: 36 });
assert.deepEqual(tabBarGeometry(5, 200), { marginHorizontal: 0, cellWidth: 40, pillWidth: 32 });
assert.deepEqual(tabBarGeometry(1, 393), tabBarGeometry(2, 393));
assert.deepEqual(tabBarGeometry(6, 393), tabBarGeometry(5, 393));
for (const width of [-1, 0, 1, 50, NaN]) {
  for (const value of Object.values(tabBarGeometry(5, width))) assert.ok(Number.isFinite(value) && value >= 0);
}

const key = 'hermate.prefs.v1';
let failSave = false;
const disk = new Map([[key, JSON.stringify({ pinnedTabs: ['chat', 'bad', 'chat', 'bots'], hubCardOrder: ['chat', 4] })]]);
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (k: string) => disk.get(k) ?? null,
  setItem: async (k: string, value: string) => {
    if (failSave) throw new Error('storage full');
    disk.set(k, value);
  },
} }));
const { DEFAULT_PREFS, getPrefs, loadPrefs, updatePrefs, setPinnedTabs, setHubCardOrder, resetNavLayout } =
  await import('../src/storage/prefs-store');
const stored = () => JSON.parse(disk.get(key)!);
assert.deepEqual((await loadPrefs()).pinnedTabs, defaults);
assert.deepEqual(getPrefs().hubCardOrder, FEATURE_IDS);
const pins = moveItem(getPrefs().pinnedTabs, 1, 0);
await setPinnedTabs(pins);
assert.equal(startupTabRoute(getPrefs().pinnedTabs), 'Bots');
assert.deepEqual(stored().pinnedTabs, ['bots', 'chat']);
assert.deepEqual(stored().hubCardOrder, FEATURE_IDS);
const cards = moveItem(getPrefs().hubCardOrder, 4, 0);
await setHubCardOrder(cards);
assert.deepEqual(stored().hubCardOrder, cards);
assert.deepEqual(stored().pinnedTabs, pins);
const reloaded = await import('../src/storage/prefs-store.ts?reload');
assert.deepEqual(await reloaded.loadPrefs(), getPrefs());

const beforeDemo = disk.get(key);
const exitDemo = enterDemoAccount();
assert.notEqual(getPrefs().pinnedTabs, DEFAULT_PREFS.pinnedTabs);
assert.notEqual(getPrefs().hubCardOrder, DEFAULT_PREFS.hubCardOrder);
const invalid = { pinnedTabs: ['bots', 'bots', null], hubCardOrder: ['settings', 'bad'] };
await updatePrefs(invalid as any);
assert.deepEqual(getPrefs().pinnedTabs, ['bots']);
assert.deepEqual(getPrefs().hubCardOrder, cards);
assert.equal(disk.get(key), beforeDemo);
exitDemo();
assert.deepEqual(getPrefs().pinnedTabs, pins);
await updatePrefs(invalid as any);
assert.deepEqual(stored().pinnedTabs, ['bots']);
assert.deepEqual(stored().hubCardOrder, cards);
assert.deepEqual(getPrefs(), stored());
await resetNavLayout();
assert.deepEqual(stored().pinnedTabs, defaults);
assert.deepEqual(stored().hubCardOrder, FEATURE_IDS);
assert.deepEqual(getPrefs(), stored());
failSave = true;
await assert.rejects(setPinnedTabs(pins), /storage full/);
await assert.rejects(setHubCardOrder(cards), /storage full/);
console.log('hub-layout: OK');
