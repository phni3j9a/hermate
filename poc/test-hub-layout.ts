// bun poc/test-hub-layout.ts — タブとハブの独立した並び・メニュー・保存・寸法
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import {
  DEFAULT_HUB_CARD_ORDER, DEFAULT_PINNED_TABS, FEATURE_IDS, FEATURE_TAB_ROUTE, cardMenu, dragSlotAt, featureLink,
  featureOfRoute, hubAttention, moveItem, normalizeHubCardOrder, normalizePinnedTabs, pinFeature, replacePinned,
  startupTabRoute, tabBarGeometry, tabMenu, unpinFeature, visibleTabRoutes,
} from '../src/navigation/hub-layout';
import { enterDemoAccount } from '../src/storage/account-data';

const defaults = ['agents', 'connectors'] as const;
assert.deepEqual(FEATURE_IDS, ['agents', 'connectors', 'kanban', 'usage', 'settings']);
assert.deepEqual(DEFAULT_HUB_CARD_ORDER, FEATURE_IDS);
assert.deepEqual(DEFAULT_PINNED_TABS, defaults);
for (const [feature, tab, hub] of [
  ['agents', 'Agents', 'HubAgents'], ['connectors', 'Connectors', 'HubConnectors'],
  ['kanban', 'KanbanTab', 'HubKanban'], ['usage', 'UsageTab', 'HubUsage'], ['settings', 'SettingsTab', 'HubSettings'],
] as const) {
  assert.deepEqual(featureLink([feature], feature), { screen: tab, params: undefined });
  assert.deepEqual(featureLink([], feature), { screen: 'Hub', params: { screen: hub, params: undefined, initial: false } });
}
const bot = { screen: 'BotChat', params: { profile: 'profile' } } as const;
const home = { screen: 'BotsHome', pop: true } as const;
assert.deepEqual(featureLink(defaults, 'agents', bot), { screen: 'Agents', params: { ...bot, initial: false } });
assert.deepEqual(featureLink(['connectors'], 'agents', bot), {
  screen: 'Hub', params: { screen: 'HubAgents', initial: false, params: { ...bot, initial: false } },
});
assert.deepEqual(featureLink(['connectors'], 'agents', home), {
  screen: 'Hub', params: { screen: 'HubAgents', initial: false, params: { ...home, initial: false } },
});

// --- saved layout migration from the old chat/bots feature ids ---
for (const raw of [undefined, null, {}, 'chat', [], [false, 'Hub', '__proto__']]) {
  assert.deepEqual(normalizePinnedTabs(raw), defaults);
  assert.notEqual(normalizePinnedTabs(raw), DEFAULT_PINNED_TABS);
  assert.deepEqual(normalizeHubCardOrder(raw), FEATURE_IDS);
}
for (const oldDefault of [['chat', 'bots'], ['bots', 'chat']]) {
  assert.deepEqual(normalizePinnedTabs(oldDefault), defaults, `old default ${oldDefault.join(',')}`);
  assert.deepEqual(normalizePinnedTabs(normalizePinnedTabs(oldDefault)), defaults); // works whether or not it is rewritten
  assert.deepEqual(normalizeHubCardOrder(oldDefault), FEATURE_IDS);
}
assert.deepEqual(normalizePinnedTabs(['chat', 'settings']), ['agents', 'settings']);
assert.deepEqual(normalizePinnedTabs(['bots']), ['agents']);
assert.deepEqual(normalizePinnedTabs(['settings', 'bots', 'chat', 'rateLimits']), ['settings', 'agents', 'usage']);
assert.deepEqual(normalizePinnedTabs(['chat', 'unknown', 'chat']), ['agents']);
assert.deepEqual(normalizePinnedTabs(['unknown', 7, null]), defaults);
// Rate Limits → Usage keeps the saved order and dedupes an old + new pair.
assert.deepEqual(normalizePinnedTabs(['rateLimits']), ['usage']);
assert.deepEqual(normalizePinnedTabs(['rateLimits', 'usage']), ['usage']);
assert.deepEqual(normalizePinnedTabs(['usage', 'rateLimits', 'settings']), ['usage', 'settings']);
assert.deepEqual(normalizePinnedTabs(['settings', 'rateLimits', 'agents']), ['settings', 'usage', 'agents']);
assert.deepEqual(normalizePinnedTabs(['bots', 'chat', 'rateLimits']), ['agents', 'usage']);
const full = ['agents', 'connectors', 'settings', 'usage'] as const;
assert.deepEqual(normalizePinnedTabs(['chat', 'chat', 7, 'unknown', ...full, 'connectors']), full);
assert.deepEqual(normalizeHubCardOrder(['settings', null, 'settings', 'bad', 'bots']),
  ['settings', 'agents', 'connectors', 'kanban', 'usage']);
assert.deepEqual(normalizeHubCardOrder(['chat', 'settings']), ['agents', 'settings', 'connectors', 'kanban', 'usage']);
assert.deepEqual(normalizeHubCardOrder(['rateLimits', 'usage']), ['usage', 'agents', 'connectors', 'kanban', 'settings']);
assert.deepEqual(normalizeHubCardOrder(['settings', 'rateLimits', 'agents']), ['settings', 'usage', 'agents', 'connectors', 'kanban']);
// A legacy saved order without kanban gets kanban appended at the end exactly once.
assert.deepEqual(normalizeHubCardOrder(['agents', 'connectors', 'rateLimits', 'settings']),
  ['agents', 'connectors', 'usage', 'settings', 'kanban']);
assert.deepEqual(normalizeHubCardOrder(normalizeHubCardOrder(['bots', 'chat'])), FEATURE_IDS);

assert.deepEqual(pinFeature(defaults, 'settings'), ['agents', 'connectors', 'settings']);
assert.deepEqual(pinFeature(defaults, 'agents'), defaults);
assert.deepEqual(pinFeature(['agents', 'connectors', 'settings'], 'usage'), full);
assert.deepEqual(pinFeature(full, 'connectors'), full);
assert.deepEqual(unpinFeature(defaults, 'agents'), ['connectors']);
assert.deepEqual(unpinFeature(['connectors'], 'connectors'), ['connectors']);
assert.deepEqual(replacePinned(['agents', 'connectors'], 'connectors', 'settings'), ['agents', 'settings']);
assert.deepEqual(replacePinned(full, 'agents', 'settings'), full);
for (const id of FEATURE_IDS) assert.deepEqual(replacePinned(full, id, id), full);
assert.deepEqual(moveItem([], 0, 5), []);
assert.deepEqual(moveItem(full, -1, 99), ['connectors', 'settings', 'usage', 'agents']);
assert.deepEqual(full, ['agents', 'connectors', 'settings', 'usage']);

const grid = (x: number, y: number) => dragSlotAt(x, y, 186.5, 120, 4);
assert.equal(grid(-500, -500), 0);
assert.equal(grid(93, 59), 0);
assert.equal(grid(94, 59), 1);
assert.equal(grid(-1, 61), 2);
assert.equal(grid(500, 120), 3);
assert.equal(grid(0, 240), 3); // only four Hub cards: clamped to the last
assert.equal(grid(186.5, 240), 3);
assert.equal(grid(500, 500), 3);
for (const pinned of [1, 2, 3, 4]) {
  const { cellWidth } = tabBarGeometry(pinned + 1, 393);
  assert.equal(dragSlotAt(-cellWidth, 0, cellWidth, 0, pinned), 0);
  assert.equal(dragSlotAt(cellWidth * pinned, 0, cellWidth, 0, pinned), pinned - 1); // Hub
  assert.equal(dragSlotAt(cellWidth * 0.51, 500, cellWidth, 0, pinned), Math.min(1, pinned - 1));
}

assert.deepEqual(cardMenu(['agents'], 'agents'), { kind: 'pinned', canUnpin: false, canReorder: true });
assert.deepEqual(cardMenu(full, 'agents'), { kind: 'pinned', canUnpin: true, canReorder: true });
assert.deepEqual(cardMenu(defaults, 'settings'), { kind: 'pin' });
assert.deepEqual(cardMenu(['agents', 'connectors', 'settings'], 'usage'), { kind: 'pin' });
// Four features pinned (the max): those cards are pinned, while the fifth feature (kanban) offers replacing a pinned
// tab and never exceeds MAX_PINNED; pinning kanban directly is a no-op.
for (const id of full) {
  assert.equal(cardMenu(full, id).kind, 'pinned');
  assert.deepEqual(tabMenu(full, id), { canUnpin: true, canReorder: true, replacement: 'kanban' });
  assert.deepEqual(pinFeature(full, id), full);
  assert.deepEqual(replacePinned(full, id, id), full);
}
assert.deepEqual(cardMenu(full, 'kanban'), { kind: 'replace', candidates: full });
assert.deepEqual(tabMenu(full, 'kanban'), { canUnpin: false, canReorder: false, replacement: undefined });
assert.deepEqual(pinFeature(full, 'kanban'), full);
assert.deepEqual(replacePinned(full, 'connectors', 'kanban'), ['agents', 'kanban', 'settings', 'usage']);
assert.deepEqual(tabMenu(['agents', 'connectors', 'kanban', 'usage'], 'connectors'),
  { canUnpin: true, canReorder: true, replacement: 'settings' });
assert.deepEqual(tabMenu(['agents'], 'agents'), { canUnpin: false, canReorder: false, replacement: undefined });
assert.deepEqual(tabMenu(defaults, 'connectors'), { canUnpin: true, canReorder: true, replacement: undefined });
assert.deepEqual(tabMenu(['agents', 'connectors', 'settings'], 'settings'), { canUnpin: true, canReorder: true, replacement: undefined });
for (const id of FEATURE_IDS) assert.equal(featureOfRoute(FEATURE_TAB_ROUTE[id]), id);
assert.equal(featureOfRoute('Hub'), undefined);
assert.deepEqual(visibleTabRoutes(defaults), ['Agents', 'Connectors', 'Hub']);
assert.deepEqual(visibleTabRoutes(full), ['Agents', 'Connectors', 'SettingsTab', 'UsageTab', 'Hub']);
assert.equal(startupTabRoute([]), 'Agents');
assert.equal(startupTabRoute(['connectors']), 'Connectors');
assert.equal(startupTabRoute(full), 'Agents');
assert.equal(hubAttention(defaults, { agents: true }), false);
assert.equal(hubAttention(['connectors'], { agents: false }), false);
assert.equal(hubAttention(['connectors'], { agents: true }), true);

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
// Legacy saved layout: old default pins in reverse order, old default card order, plus an unknown card id.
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
const migratedOrder = ['agents', 'connectors', 'usage', 'settings', 'kanban'];
assert.deepEqual((await loadPrefs()).pinnedTabs, defaults);
assert.deepEqual(getPrefs().hubCardOrder, migratedOrder);
// The migrated in-memory value is usable without rewriting the saved copy first, and a fresh load agrees.
assert.deepEqual(JSON.parse(disk.get(key)!).pinnedTabs, ['bots', 'chat']);
const freshLoad = await import('../src/storage/prefs-store.ts?fresh');
assert.deepEqual((await freshLoad.loadPrefs()).pinnedTabs, defaults);
assert.deepEqual(freshLoad.getPrefs().hubCardOrder, migratedOrder);
const pins = moveItem(getPrefs().pinnedTabs, 1, 0);
await setPinnedTabs(pins);
assert.equal(startupTabRoute(getPrefs().pinnedTabs), 'Connectors');
assert.deepEqual(stored().pinnedTabs, ['connectors', 'agents']);
assert.deepEqual(stored().hubCardOrder, migratedOrder);
const cards = moveItem(getPrefs().hubCardOrder, 3, 0);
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
const normalizedInvalidCards = ['settings', 'agents', 'connectors', 'kanban', 'usage'];
await updatePrefs(invalid as any);
assert.deepEqual(getPrefs().pinnedTabs, ['agents']);
assert.deepEqual(getPrefs().hubCardOrder, normalizedInvalidCards);
assert.equal(disk.get(key), beforeDemo);
exitDemo();
assert.deepEqual(getPrefs().pinnedTabs, pins);
await updatePrefs(invalid as any);
assert.deepEqual(stored().pinnedTabs, ['agents']);
assert.deepEqual(stored().hubCardOrder, normalizedInvalidCards);
assert.deepEqual(getPrefs(), stored());
await resetNavLayout();
assert.deepEqual(stored().pinnedTabs, defaults);
assert.deepEqual(stored().hubCardOrder, FEATURE_IDS);
assert.deepEqual(getPrefs(), stored());
failSave = true;
await assert.rejects(setPinnedTabs(pins), /storage full/);
await assert.rejects(setHubCardOrder(cards), /storage full/);
console.log('hub-layout: OK');
