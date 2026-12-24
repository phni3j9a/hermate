// bun poc/test-hub-layout.ts — タブとハブの独立した並び・移行・保存・寸法
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import {
  DEFAULT_HUB_CARD_ORDER, DEFAULT_PINNED_TABS, FEATURE_IDS, FEATURE_TAB_ROUTE, HUB_SECTION_IDS,
  featureLink, featureOfRoute, hubAttention, moveItem, normalizeHubCardOrder, normalizePinnedTabs,
  pinFeature, replacePinned, startupTabRoute, tabBarGeometry, unpinFeature, visibleTabRoutes,
} from '../src/navigation/hub-layout';
import { enterDemoAccount } from '../src/storage/account-data';

const defaults = ['home', 'today', 'board'] as const;
assert.deepEqual(FEATURE_IDS, ['home', 'today', 'board', 'inbox', 'connect', 'limits', 'setup']);
assert.deepEqual(HUB_SECTION_IDS, ['limits', 'connect', 'vault', 'brains', 'app']);
assert.deepEqual(DEFAULT_HUB_CARD_ORDER, HUB_SECTION_IDS);
assert.deepEqual(DEFAULT_PINNED_TABS, defaults);

// All seven features: tab route, Hub route, and featureLink under/over the Hub.
for (const [feature, tab, hub] of [
  ['home', 'HomeTab', 'HubTeam'], ['today', 'TodayTab', 'HubToday'], ['board', 'BoardTab', 'HubBoard'],
  ['inbox', 'InboxTab', 'HubInbox'], ['connect', 'ConnectTab', 'HubConnect'],
  ['limits', 'LimitsTab', 'HubLimits'], ['setup', 'SetupTab', 'HubSetup'],
] as const) {
  assert.equal(FEATURE_TAB_ROUTE[feature], tab);
  assert.deepEqual(featureLink([feature], feature), { screen: tab, params: undefined });
  assert.deepEqual(featureLink([], feature), { screen: 'Hub', params: { screen: hub, params: undefined, initial: false } });
}
const bot = { screen: 'BotChat', params: { profile: 'profile' } } as const;
const home = { screen: 'BotsHome', pop: true } as const;
assert.deepEqual(featureLink(defaults, 'home', bot), { screen: 'HomeTab', params: { ...bot, initial: false } });
assert.deepEqual(featureLink(['connect'], 'home', bot), {
  screen: 'Hub', params: { screen: 'HubTeam', initial: false, params: { ...bot, initial: false } },
});
assert.deepEqual(featureLink(['connect'], 'home', home), {
  screen: 'Hub', params: { screen: 'HubTeam', initial: false, params: { ...home, initial: false } },
});
const inboxParams = { profile: 'p', open: { kind: 'approval', request_id: 'r1' } } as const;
assert.deepEqual(featureLink(['inbox'], 'inbox', inboxParams), { screen: 'InboxTab', params: inboxParams });
assert.deepEqual(featureLink([], 'inbox', inboxParams), {
  screen: 'Hub', params: { screen: 'HubInbox', params: inboxParams, initial: false },
});

// --- saved layout migration from old ids and old defaults ---
for (const raw of [undefined, null, {}, 'chat', [], [false, 'Hub', '__proto__'], ['unknown', 7, null]]) {
  assert.deepEqual(normalizePinnedTabs(raw), defaults);
  assert.notEqual(normalizePinnedTabs(raw), DEFAULT_PINNED_TABS);
  assert.deepEqual(normalizeHubCardOrder(raw), HUB_SECTION_IDS);
}
for (const oldDefault of [['chat', 'bots'], ['bots', 'chat'], ['agents', 'connectors'], ['connectors', 'agents']]) {
  assert.deepEqual(normalizePinnedTabs(oldDefault), defaults, `old default ${oldDefault.join(',')}`);
  assert.deepEqual(normalizePinnedTabs(normalizePinnedTabs(oldDefault)), defaults);
  assert.deepEqual(normalizeHubCardOrder(oldDefault), HUB_SECTION_IDS);
}
assert.deepEqual(normalizePinnedTabs(['chat', 'settings']), ['home', 'setup']);
assert.deepEqual(normalizePinnedTabs(['bots']), ['home']);
assert.deepEqual(normalizePinnedTabs(['agents']), ['home']);
assert.deepEqual(normalizePinnedTabs(['connectors']), ['connect']);
assert.deepEqual(normalizePinnedTabs(['kanban']), ['board']);
assert.deepEqual(normalizePinnedTabs(['rateLimits']), ['limits']);
assert.deepEqual(normalizePinnedTabs(['settings']), ['setup']);
assert.deepEqual(normalizePinnedTabs(['settings', 'bots', 'chat', 'rateLimits']), ['setup', 'home', 'limits']);
assert.deepEqual(normalizePinnedTabs(['chat', 'unknown', 'chat']), ['home']);
assert.deepEqual(normalizePinnedTabs(['chat', 'kanban']), ['home', 'board']);
const full = ['home', 'today', 'board', 'inbox'] as const;
assert.deepEqual(normalizePinnedTabs(['chat', 'chat', 7, 'unknown', ...full, 'connectors']), full);
// Only the exact two-item legacy defaults collapse; a custom layout migrates its ids in order.
assert.deepEqual(normalizePinnedTabs(['agents', 'connectors', 'settings']), ['home', 'connect', 'setup']);
// Hub card order keeps only the five section ids and fills in defaults in order.
assert.deepEqual(normalizeHubCardOrder(['app', 'bad', 'limits', 'app']), ['app', 'limits', 'connect', 'vault', 'brains']);
assert.deepEqual(normalizeHubCardOrder(['vault']), ['vault', 'limits', 'connect', 'brains', 'app']);
assert.deepEqual(normalizeHubCardOrder(normalizeHubCardOrder(['app', 'limits'])), normalizeHubCardOrder(['app', 'limits']));
assert.deepEqual(normalizeHubCardOrder(['agents', 'connectors', 'settings', 'rateLimits', 'kanban']), HUB_SECTION_IDS);

assert.deepEqual(pinFeature(defaults, 'setup'), ['home', 'today', 'board', 'setup']);
assert.deepEqual(pinFeature(defaults, 'home'), defaults);
assert.deepEqual(pinFeature(['home', 'today', 'board'], 'inbox'), full);
assert.deepEqual(pinFeature(full, 'setup'), full);
assert.deepEqual(unpinFeature(defaults, 'home'), ['today', 'board']);
assert.deepEqual(unpinFeature(['home'], 'home'), ['home']);
assert.deepEqual(replacePinned(['home', 'today', 'board'], 'board', 'setup'), ['home', 'today', 'setup']);
assert.deepEqual(replacePinned(defaults, 'inbox', 'setup'), defaults); // target must be pinned
for (const id of FEATURE_IDS) assert.deepEqual(replacePinned(full, id, id), full);
assert.deepEqual(moveItem([], 0, 5), []);
assert.deepEqual(moveItem(full, -1, 99), ['today', 'board', 'inbox', 'home']);
assert.deepEqual(full, ['home', 'today', 'board', 'inbox']);

for (const id of FEATURE_IDS) assert.equal(featureOfRoute(FEATURE_TAB_ROUTE[id]), id);
assert.equal(featureOfRoute('Hub'), undefined);
assert.deepEqual(visibleTabRoutes(defaults), ['HomeTab', 'TodayTab', 'BoardTab', 'Hub']);
assert.deepEqual(visibleTabRoutes(full), ['HomeTab', 'TodayTab', 'BoardTab', 'InboxTab', 'Hub']);
assert.deepEqual(visibleTabRoutes(['board']), ['BoardTab', 'Hub']);
assert.equal(startupTabRoute([]), 'HomeTab');
assert.equal(startupTabRoute(['connect']), 'ConnectTab');
assert.equal(startupTabRoute(['board', 'home', 'today']), 'BoardTab');
assert.equal(startupTabRoute(full), 'HomeTab');
assert.equal(hubAttention(defaults, { home: true, inbox: false }), false);
assert.equal(hubAttention(['today'], { home: false, inbox: false }), false);
assert.equal(hubAttention(['today'], { home: true, inbox: false }), true);
assert.equal(hubAttention(['today'], { home: false, inbox: true }), true);
assert.equal(hubAttention(['inbox'], { home: false, inbox: true }), false);

// --- tab bar geometry: 2–5 tabs + the right-aligned request pill, 44 dp touch targets at phone widths ---
for (const width of [768, 800, 1024]) {
  for (let n = 2; n <= 5; n++) {
    const { marginHorizontal, barWidth, cellWidth, requestWidth, gap, padding } = tabBarGeometry(n, width);
    assert.equal(barWidth, 480);
    assert.equal(marginHorizontal, (width - 480) / 2);
    assert.equal(2 * padding + n * cellWidth + gap + requestWidth, barWidth);
    assert.ok(cellWidth >= 44);
    assert.ok(requestWidth >= 44);
  }
}
for (const width of [280, 320, 360, 393]) {
  for (let n = 2; n <= 5; n++) {
    const g = tabBarGeometry(n, width);
    assert.equal(g.barWidth + 2 * g.marginHorizontal, width);
    assert.equal(2 * g.padding + n * g.cellWidth + g.gap + g.requestWidth, g.barWidth);
    assert.ok(g.cellWidth >= 44, `${width}px × ${n} tabs cell=${g.cellWidth}`);
    assert.ok(g.requestWidth >= 44 && g.requestWidth <= 78);
    assert.ok(g.pillWidth >= 44 && g.pillWidth <= g.cellWidth);
  }
}
const narrow5 = tabBarGeometry(5, 393);
assert.equal(narrow5.marginHorizontal, 12);
assert.equal(narrow5.requestWidth, 78);
assert.equal(narrow5.padding, 8);
assert.equal(narrow5.gap, 6);
assert.ok(Math.abs(narrow5.cellWidth - (393 - 24 - 16 - 78 - 6) / 5) < 1e-9);
for (const width of [230, 200]) {
  const g = tabBarGeometry(5, width);
  assert.equal(g.barWidth + 2 * g.marginHorizontal, width);
  assert.ok(g.cellWidth > 0 && Number.isFinite(g.cellWidth));
}
assert.deepEqual(tabBarGeometry(1, 393), tabBarGeometry(2, 393));
assert.deepEqual(tabBarGeometry(6, 393), tabBarGeometry(5, 393));
for (const width of [-1, 0, 1, 50, NaN]) {
  for (const value of Object.values(tabBarGeometry(5, width))) assert.ok(Number.isFinite(value) && value >= 0);
}

const key = 'hermate.prefs.v1';
let failSave = false;
// Legacy saved layout: old default pins, old feature ids in the Hub card order, plus an unknown card id.
const disk = new Map([[key, JSON.stringify({ pinnedTabs: ['bots', 'chat'], hubCardOrder: ['chat', 'bots', 'connectors', 'rateLimits', 'settings', 'bad'] })]]);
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
assert.deepEqual(getPrefs().hubCardOrder, HUB_SECTION_IDS);
assert.deepEqual(JSON.parse(disk.get(key)!).pinnedTabs, ['bots', 'chat']); // migrated in memory, written on next change
const freshLoad = await import('../src/storage/prefs-store.ts?fresh');
assert.deepEqual((await freshLoad.loadPrefs()).pinnedTabs, defaults);
assert.deepEqual(freshLoad.getPrefs().hubCardOrder, HUB_SECTION_IDS);
const pins = moveItem(getPrefs().pinnedTabs, 1, 0);
await setPinnedTabs(pins);
assert.deepEqual(pins, ['today', 'home', 'board']);
assert.equal(startupTabRoute(getPrefs().pinnedTabs), 'TodayTab');
assert.deepEqual(stored().pinnedTabs, pins);
assert.deepEqual(stored().hubCardOrder, HUB_SECTION_IDS);
const cards = moveItem(getPrefs().hubCardOrder, 3, 0);
assert.deepEqual(cards, ['brains', 'limits', 'connect', 'vault', 'app']);
await setHubCardOrder(cards);
assert.deepEqual(stored().hubCardOrder, cards);
assert.deepEqual(stored().pinnedTabs, pins);
const reloaded = await import('../src/storage/prefs-store.ts?reload');
assert.deepEqual(await reloaded.loadPrefs(), getPrefs());

const beforeDemo = disk.get(key);
const exitDemo = enterDemoAccount();
assert.deepEqual(getPrefs().pinnedTabs, defaults);
assert.deepEqual(getPrefs().hubCardOrder, HUB_SECTION_IDS);
assert.notEqual(getPrefs().pinnedTabs, DEFAULT_PREFS.pinnedTabs);
assert.notEqual(getPrefs().hubCardOrder, DEFAULT_PREFS.hubCardOrder);
const invalid = { pinnedTabs: ['bots', 'bots', null], hubCardOrder: ['settings', 'bad'] };
await updatePrefs(invalid as any);
assert.deepEqual(getPrefs().pinnedTabs, ['home']);
assert.deepEqual(getPrefs().hubCardOrder, HUB_SECTION_IDS);
assert.equal(disk.get(key), beforeDemo);
exitDemo();
assert.deepEqual(getPrefs().pinnedTabs, pins);
await updatePrefs(invalid as any);
assert.deepEqual(stored().pinnedTabs, ['home']);
assert.deepEqual(stored().hubCardOrder, HUB_SECTION_IDS);
assert.deepEqual(getPrefs(), stored());
// Reset restores both the pinned tabs and the Hub card order.
await setPinnedTabs(pins);
await setHubCardOrder(cards);
assert.deepEqual(stored().pinnedTabs, pins);
assert.deepEqual(stored().hubCardOrder, cards);
await resetNavLayout();
assert.deepEqual(stored().pinnedTabs, defaults);
assert.deepEqual(stored().hubCardOrder, HUB_SECTION_IDS);
assert.deepEqual(getPrefs(), stored());
failSave = true;
await assert.rejects(setPinnedTabs(pins), /storage full/);
await assert.rejects(setHubCardOrder(cards), /storage full/);
console.log('hub-layout: OK');
