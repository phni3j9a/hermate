// bun poc/test-parity3-agents.ts — #259 Agent screen parity: BotEdit's mock page (name / description / SOUL /
// model / profile) with the fixed bottom save and edit-context model sheet (selection, expensive confirmation),
// BotSearch's shared page structure (search field, range pills, recent searches, sections and empty/loading
// states), and the BotCreate / Avatar source contracts. Drives the real screens with mocked native views.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';

const noop = () => {};
const react = await import('react');

// One independent hook store per mounted screen; state survives re-renders like a real mount.
let slots: any[] = [];
let cursor = 0;
let cleanups: Function[] = [];
function useState(initial: any) {
  const state = slots, i = cursor++;
  if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
  return [state[i], (value: any) => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
}
mock.module('react', () => ({
  ...react, useState,
  useRef: (current: any) => useState({ current })[0],
  useCallback: (fn: Function) => fn,
  useMemo: (fn: Function) => fn(),
  useEffect: (fn: Function, deps?: any[]) => {
    const i = cursor++;
    const prev = slots[i] as { deps?: any[]; cleanup: Function } | undefined;
    const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length
      || deps.some((dep, index) => !Object.is(dep, prev.deps![index]));
    if (!changed) return;
    if (prev) prev.cleanup();
    const cleanup = fn();
    const entry = { deps, cleanup: typeof cleanup === 'function' ? cleanup : noop };
    slots[i] = entry;
    cleanups.push(entry.cleanup);
  },
  useSyncExternalStore: (_s: any, read: Function) => read(),
}));
mock.module('react-native', () => ({
  View: 'View', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', FlatList: 'FlatList',
  KeyboardAvoidingView: 'KeyboardAvoidingView', StyleSheet: { absoluteFill: {}, create: (s: any) => s },
  useWindowDimensions: () => ({ width: 393, height: 852, fontScale: 1 }),
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
const theme = new Proxy({}, { get: (_t, key) => key === 'badge' ? '#00f' : '#111' });
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {}, agentSurface: () => '#fff',
  normalizeAgentColor: (value: unknown) => typeof value === 'string' ? value : null,
}));
mock.module('../src/components', () => ({
  MockPage: 'MockPage', BottomSheet: 'BottomSheet', BrandMark: 'BrandMark', ConfirmDialog: 'ConfirmDialog', Spinner: 'Spinner',
  Tap: 'Tap', TextField: 'TextField', hapticSelection: noop, EmptyState: 'EmptyState', PillRow: 'PillRow', PressableRow: 'PressableRow',
  AppIcon: 'AppIcon', BotFace: 'BotFace', CrewPicker: 'CrewPicker', FieldNote: 'FieldNote', HeaderBack: 'HeaderBack',
  HeaderCircleButton: 'HeaderCircleButton', PillButton: 'PillButton', PrimaryButton: 'PrimaryButton', ScreenHeader: 'ScreenHeader',
  SwitchRow: 'SwitchRow', faceOf: () => 'sora', useKeyboardHeight: () => 0,
}));
mock.module('../src/features/connectors/parts', () => ({
  Blank: 'Blank', MiniAction: 'MiniAction', PageSection: 'PageSection', SearchField: 'SearchField',
}));
mock.module('../src/features/groups/group-parts', () => ({ SheetRow: 'SheetRow', FaceCluster: 'FaceCluster' }));
mock.module('../src/features/bots/bot-parts', () => ({
  CardRow: 'CardRow', AreaField: 'AreaField', EffortRow: 'EffortRow', NoticeBar: 'NoticeBar', QuietAction: 'QuietAction',
}));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: 'BotAvatar' }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: 'BotIcon' }));
mock.module('../src/features/bots/BotMenuSheet', () => ({ DeleteBotDialog: 'DeleteBotDialog', ProfileDeletePendingDialog: 'ProfileDeletePendingDialog', FolderSheet: noop, BotDetailMenu: noop }));
mock.module('../src/features/bots/look-carousel', () => ({ LookCarousel: 'LookCarousel', LookGlyph: 'LookGlyph' }));
mock.module('../src/features/bots/stroke-canvas', () => ({ StrokeCanvas: 'StrokeCanvas' }));
mock.module('../src/features/bots/agent-color-picker', () => ({ AgentColorPicker: 'AgentColorPicker' }));
mock.module('../src/features/bots/draft-model-list', () => ({ DraftModelList: 'DraftModelList' }));
const inheritCalls: { from: string; to: string }[] = [];
mock.module('../src/hermes/bots/skill-inheritance', () => ({
  formatSkillInheritanceResult: (result: { copied: number }) => `引き継ぎ結果: ${result.copied}件`,
  inheritSkills: async (_client: any, from: string, to: string) => {
    inheritCalls.push({ from, to });
    return { items: [], copied: 1 };
  },
}));

const profile = 'b';
const row = { name: profile, path: profile, display_name: 'ビー', description: '旧説明', ui_meta: {} };
let profiles: any[] = [row];
let modelWrites: any[] = [];
const actionCalls = { createBot: [] as any[], configure: [] as any[], saveMeta: [] as any[], deleteBot: [] as string[] };
let deleteOutcome: any;
const soulSaves: string[] = [];
const feedback: string[] = [];
let autoConfig: any = {}, autoConfigError: unknown = null, autoConfigGetGate: Promise<void> | null = null;
let autoConfigPin = false, saveMetaGate: Promise<void> | null = null;
const autoConfigPuts: { path: string; body: any }[] = [];
const client = {
  async readRpc(method: string, params: any) {
    if (method === 'profiles.describe') return { name: profile, model: { default: 'm1', provider: 'p1' } };
    if (method === 'config.get') return { value: 'medium' };
    if (method === 'model.options') return { providers: [{ slug: 'p1', name: 'プロバイダー1', models: ['m1'] }], model: 'm1', provider: 'p1' };
    assert.fail(`unexpected read ${method} ${JSON.stringify(params)}`);
  },
  async writeRpc(method: string, params: any) {
    if (method === 'profiles.configure' && params.model) {
      modelWrites.push(params);
      if (params.model === 'unavailable') throw Error('モデルを設定できませんでした');
      if (params.model === 'expensive' && !params.confirm_expensive_model) {
        return { confirm_required: true, confirm_message: '高価なモデルです。' };
      }
      return { applied: { model: true } };
    }
    assert.fail(`unexpected write ${method} ${JSON.stringify(params)}`);
  },
  async refreshProfiles() { return profiles; },
  async requestHttp(path: string, init?: RequestInit) {
    if (path.startsWith('/api/config?') && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body ?? '{}')); autoConfigPuts.push({ path, body });
      const next = body?.config?.bot_desktop?.auto_start;
      if (!autoConfigPin && typeof next === 'boolean') autoConfig = { ...autoConfig, bot_desktop: { ...(autoConfig.bot_desktop ?? {}), auto_start: next } };
      return new Response('{"ok":true}', { status: 200 });
    }
    return { ok: true, json: async () => ({ agent: { reasoning_effort: 'medium' } }) } as any;
  },
  async requestJson(path: string) {
    if (!path.startsWith('/api/config?')) throw Error('No HTTP session');
    if (autoConfigGetGate) await autoConfigGetGate;
    if (autoConfigError) throw autoConfigError;
    return autoConfig;
  },
  getSnapshot: () => ({ state: 'connected', demo: false, devAttach: false, profiles }),
  onEvent: noop,
};
mock.module('../src/hermes/client-context', () => ({
  useHermesClient: () => client, useProfiles: () => profiles, useAuthState: () => ({ state: 'connected', demo: false }),
}));
const prefs = { pinnedTabs: ['home'], favoriteModels: [], hiddenModels: [], hiddenProviders: [] };
mock.module('../src/storage/prefs-store', () => ({ usePrefs: () => prefs, getPrefs: () => prefs }));
mock.module('../src/hermes/bots/soul-api', () => ({
  loadSoulDocument: async () => ({ exists: true, text: '初期SOUL' }),
  saveSoulDocument: async (_client: any, _profile: string, text: string) => { soulSaves.push(text); return { exists: true, text }; },
}));
let modelOptionsState: any;
mock.module('../src/features/chat/hooks/useModelOptions', () => ({ useModelOptions: () => modelOptionsState }));
mock.module('../src/features/bots/bot-actions', () => ({
  guardMessage: (e: unknown) => e instanceof Error ? e.message : String(e),
  useBotActions: () => ({
    createBot: async (args: any) => { actionCalls.createBot.push(args); return 'new-bot'; },
    configure: async (_profile: string, params: any) => { actionCalls.configure.push(params); },
    saveMeta: async (_profile: string, patch: any) => { actionCalls.saveMeta.push(patch); if (saveMetaGate) await saveMetaGate; return patch; },
    deleteBot: async (name: string) => { actionCalls.deleteBot.push(name); return deleteOutcome; },
  }),
}));
mock.module('../src/features/bots/Toast', () => ({
  useToast: () => ({ show: (m: string) => feedback.push(m), node: null }),
}));
let botsLocal: any = { recent: [] };
mock.module('../src/features/bots/bots-store', () => ({
  useBotsLocal: () => botsLocal,
  updateBotsLocal: async (fn?: (s: any) => any) => { if (fn) botsLocal = fn(botsLocal); return botsLocal; },
}));
let searchResults: any = { agents: [], conversations: [], archive: [], connectors: [], settings: [] };
let searchLoading = false;
let searchWarning: string | undefined;
mock.module('../src/features/bots/use-unified-search', () => ({
  useUnifiedSearch: (_enabled: boolean, query: string) => {
    assert.equal(typeof query, 'string');
    return { results: searchResults, loading: searchLoading, warning: searchWarning };
  },
}));

const { BotEditScreen } = await import('../src/features/bots/BotEditScreen');
const { BotSearchScreen } = await import('../src/features/bots/BotSearchScreen');
const { BotCreateScreen } = await import('../src/features/bots/BotCreateScreen');

type Store = { slots: any[]; cleanups: Function[] };
function makeMount(run: () => any) {
  const store: Store = { slots: [], cleanups: [] };
  return {
    render() {
      slots = store.slots; cleanups = store.cleanups; cursor = 0;
      return run();
    },
  };
}
function collect(node: any, out: any[] = [], seen = new Set<any>()): any[] {
  if (Array.isArray(node)) { for (const n of node) collect(n, out, seen); return out; }
  if (!node || typeof node !== 'object' || !('props' in node) || seen.has(node)) return out;
  seen.add(node);
  out.push(node);
  for (const value of Object.values(node.props ?? {})) collect(value, out, seen);
  return out;
}
const ofType = (tree: any, type: string) => collect(tree).filter((n) => n.type === type);
const ofName = (tree: any, name: string) => collect(tree).filter((n) => typeof n.type === 'function' && n.type.name === name);
const oneOf = (tree: any, pred: (n: any) => boolean, label: string) => {
  const found = collect(tree).find(pred);
  assert.ok(found, `missing ${label}`);
  return found;
};

// ---------------------------------------------------------------- BotEdit: PAGES.edit + model sheet + save
modelOptionsState = {
  providers: [{ slug: 'p1', name: 'プロバイダー1', models: ['m1', 'm2', 'expensive'], authenticated: true }],
  model: 'm1', provider: 'p1', ready: true, loading: false, error: null,
  refresh: async () => {},
  refreshAfterBotSave: async (choice: { model: string; provider: string }) => {
    modelOptionsState.model = choice.model; modelOptionsState.provider = choice.provider; return [];
  },
};
const editNav = {
  goBack: (...args: any[]) => { editNav.calls.push(['goBack', ...args]); },
  popTo: (...args: any[]) => { editNav.calls.push(['popTo', ...args]); },
  navigate: (...args: any[]) => { editNav.calls.push(['navigate', ...args]); },
  calls: [] as any[][],
};
const edit = makeMount(() => {
  const root = BotEditScreen({ navigation: editNav, route: { params: { profile } } } as any);
  return root.type(root.props);
});
let tree = edit.render();
await Bun.sleep(0);
tree = edit.render();
let page = oneOf(tree, (n) => n.type === 'MockPage', 'edit page');
assert.equal(page.props.title, '名前と説明を編集');
assert.equal(page.props.who, row);
assert.equal(page.props.act.label, '保存');
assert.equal(page.props.act.disabled, false);
let modelRow = oneOf(tree, (n) => n.type === 'CardRow' && n.props.label === 'モデル', 'モデル row');
assert.equal(modelRow.props.value, 'm1');
assert.equal(modelRow.props.note, 'p1');
assert.equal(modelRow.props.onPress instanceof Function, true);
assert.ok(!collect(tree).some((n) => n.type === 'CardRow' && n.props.label === 'プロファイル'), '詳細設定 starts closed');
const fold = oneOf(tree, (n) => typeof n.type === 'function' && n.type.name === 'PressableFold', '詳細設定 fold');
fold.props.onPress();
tree = edit.render();
assert.ok(collect(tree).some((n) => n.type === 'CardRow' && n.props.label === 'プロファイル' && n.props.value === profile));
tree = edit.render();

const nameField = oneOf(tree, (n) => n.type === 'TextField' && n.props.label === '名前', '名前 field');
assert.equal(nameField.props.value, 'ビー');
nameField.props.onChangeText('新しい名前');
const descField = oneOf(tree, (n) => n.type === 'AreaField' && n.props.label === '説明', '説明 field');
descField.props.onChangeText('新しい説明');
const soulField = oneOf(tree, (n) => n.type === 'AreaField' && n.props.label === '性格とルール（SOUL.md）', 'SOUL field');
soulField.props.onChangeText('新しいSOUL');
tree = edit.render();
assert.equal(oneOf(tree, (n) => n.type === 'MockPage', 'edit page').props.act.label, '保存');

const choices = oneOf(tree, (n) => typeof n.type === 'function' && n.type.name === 'ModelChoices', 'model sheet content');
assert.equal(choices.props.selected.model, 'm1');
assert.equal(choices.props.options.providers.length, 1);
choices.props.onPick({ model: 'expensive', provider: 'p1' });
tree = edit.render();
modelRow = oneOf(tree, (n) => n.type === 'CardRow' && n.props.label === 'モデル', 'モデル row');
assert.equal(modelRow.props.value, 'expensive');
assert.equal(modelRow.props.note, 'p1');

oneOf(tree, (n) => n.type === 'MockPage', 'edit page').props.act.onPress();
await Bun.sleep(10);
assert.deepEqual(soulSaves, ['新しいSOUL']);
assert.deepEqual(actionCalls.configure, [{ description: '新しい説明' }]);
assert.equal(actionCalls.saveMeta.length, 1);
assert.equal(actionCalls.saveMeta[0].title, '新しい名前');
assert.equal(actionCalls.saveMeta[0].description, '新しい説明');
assert.equal(modelWrites.length, 1);
assert.equal(modelWrites[0].model, 'expensive');
assert.equal(modelWrites[0].provider, 'p1');
assert.equal(modelWrites[0].confirm_expensive_model, undefined);
assert.equal(editNav.calls.length, 0);

tree = edit.render();
const confirm = oneOf(tree, (n) => n.type === 'ConfirmDialog', 'confirm dialog');
assert.equal(confirm.props.visible, true);
assert.equal(confirm.props.body, '高価なモデルです。');
confirm.props.onConfirm();
await Bun.sleep(10);
assert.equal(modelWrites.length, 2);
assert.equal(modelWrites[1].confirm_expensive_model, true);
assert.deepEqual(editNav.calls, [['goBack']]);

// The concise model sheet itself: favourites first, hidden models behind ほかの N 件, search across all models.
const mcSlots: any[] = [];
const pickedModels: any[] = [];
let defaultPicks = 0;
const mcProps = { ...choices.props, onPick: (c: any) => pickedModels.push(c), onDefault: () => { defaultPicks++; } };
const renderChoices = () => { slots = mcSlots; cleanups = []; cursor = 0; return choices.type(mcProps); };
prefs.favoriteModels = [];
prefs.hiddenModels = [{ provider: 'p1', model: 'm2' }];
let mcTree = renderChoices();
let mcRows = ofType(mcTree, 'SheetRow');
assert.ok(mcRows.some((n) => n.props.title === 'アプリの既定に合わせる'));
assert.ok(mcRows.some((n) => n.props.title === 'm1'));
assert.ok(mcRows.some((n) => n.props.title === 'expensive'));
assert.ok(!mcRows.some((n) => n.props.title === 'm2'));
const more = oneOf(mcTree, (n) => n.type === 'SheetRow' && String(n.props.title).startsWith('ほかの '), 'hidden models toggle');
assert.equal(more.props.title, 'ほかの 1 件を表示');
more.props.onPress();
mcTree = renderChoices();
mcRows = ofType(mcTree, 'SheetRow');
assert.ok(mcRows.some((n) => n.props.title === 'm2'));
assert.ok(!mcRows.some((n) => String(n.props.title).startsWith('ほかの ')));
const defaultRow = oneOf(mcTree, (n) => n.type === 'SheetRow' && n.props.title === 'アプリの既定に合わせる', 'default model row');
defaultRow.props.onPress();
assert.equal(defaultPicks, 1);
const searchInput = oneOf(mcTree, (n) => n.type === 'TextField' && n.props.label === 'モデルを検索', 'model search field');
searchInput.props.onChangeText('exp');
mcTree = renderChoices();
mcRows = ofType(mcTree, 'SheetRow');
assert.deepEqual(mcRows.map((n) => n.props.title), ['expensive']);
oneOf(mcTree, (n) => n.type === 'SheetRow' && n.props.title === 'expensive', 'model row').props.onPress();
assert.deepEqual(pickedModels.map((m) => [m.model, m.provider]), [['expensive', 'p1']]);
prefs.hiddenModels = [];

// ---------------------------------------------------------------- #272 画面を自動起動 (bot_desktop.auto_start)
const navMock = () => {
  const calls: any[][] = [];
  return {
    calls,
    goBack: () => calls.push(['goBack']),
    popTo: (...args: any[]) => calls.push(['popTo', ...args]),
  };
};
const mountEditScreen = (nav: ReturnType<typeof navMock>) => makeMount(() => {
  const screen = BotEditScreen({ navigation: nav, route: { params: { profile } } } as any);
  return screen.type(screen.props);
});
const mountCreateScreen = (nav: any) => makeMount(() => BotCreateScreen({ navigation: nav, route: { params: undefined } } as any));
const autoRowOf = (t: any) => oneOf(t, (n) => n.type === 'SwitchRow' && n.props.label === '画面を自動起動', 'auto row');
const createdNotice = (t: any) => oneOf(t, (n) => n.type === 'NoticeBar' && String(n.props.text).includes('作成済み'), 'created notice');
const openEdit = (t: any) => { oneOf(t, (n) => typeof n.type === 'function' && n.type.name === 'PressableFold', 'edit details').props.onPress(); };
const editName = (t: any) => oneOf(t, (n) => n.type === 'TextField' && n.props.label === '名前', 'edit name');
const pickModel = (t: any, value: string) => { oneOf(t, (n) => n.type === 'PillRow' && n.props.label === 'モデル', 'model pill').props.onChange(value); };
const editSave = (t: any) => { oneOf(t, (n) => n.type === 'MockPage' && n.props.title === '名前と説明を編集', 'edit page').props.act.onPress(); };
const createSave = (t: any) => { oneOf(t, (n) => n.type === 'PrimaryButton' && n.props.label === '追加する', 'create save').props.onPress(); };
const doneRetry = (t: any) => oneOf(t, (n) => n.type === 'PrimaryButton' && n.props.label === '再試行', 'done retry');
const doneList = (t: any) => oneOf(t, (n) => n.type === 'PrimaryButton' && n.props.label === '一覧へ', 'done list');
const skillSource = { name: 'source-bot', path: 'source-bot', display_name: 'ソース', description: '', ui_meta: {}, skill_count: 2 };
function resetAuto(config: any = {}) {
  autoConfig = config; autoConfigError = null; autoConfigGetGate = null; autoConfigPin = false;
  autoConfigPuts.length = 0; saveMetaGate = null; inheritCalls.length = 0;
  profiles = [row]; modelWrites = []; feedback.length = 0;
  for (const list of [actionCalls.createBot, actionCalls.configure, actionCalls.saveMeta, actionCalls.deleteBot]) list.length = 0;
  prefs.favoriteModels = []; prefs.hiddenModels = []; prefs.hiddenProviders = [];
  modelOptionsState.model = 'm1';
  modelOptionsState.provider = 'p1';
}
async function editReady(config: any, error?: unknown) {
  resetAuto(config); autoConfigError = error ?? null;
  const nav = navMock(), mount = mountEditScreen(nav);
  mount.render(); await Bun.sleep(0);
  let t = mount.render(); openEdit(t); t = mount.render();
  return { nav, mount, t };
}
function createReady(opts: { details?: boolean; prepare?: () => void } = {}) {
  resetAuto(); opts.prepare?.();
  const nav = navMock(), mount = mountCreateScreen(nav);
  let t = mount.render();
  oneOf(t, (n) => n.type === 'TextInput' && n.props.accessibilityLabel === '名前', 'create name').props.onChangeText('新規ボット');
  if (opts.details) oneOf(t, (n) => n.type === 'Tap' && n.props.accessibilityLabel === '詳細設定', 'create details').props.onPress();
  t = mount.render();
  return { nav, mount, t };
}
// Edit: saved values display; unchanged saves never write; loaded false -> true and loaded true -> false write only their change.
for (const [config, initial] of [[{}, false], [{ bot_desktop: { auto_start: true } }, true]] as const) {
  const { nav, mount, t } = await editReady(config);
  assert.equal(autoRowOf(t).props.value, initial); assert.equal(autoRowOf(t).props.disabled, false);
  assert.match(autoRowOf(t).props.description, /仮想デスクトップ/);
  editName(t).props.onChangeText('別名'); let next = mount.render(); editSave(next); await Bun.sleep(0);
  assert.equal(autoConfigPuts.length, 0, 'unchanged auto_start is not written'); assert.deepEqual(nav.calls, [['goBack']]);
  nav.calls.length = 0; autoRowOf(mount.render()).props.onValueChange(!initial); next = mount.render(); editSave(next); await Bun.sleep(0);
  assert.deepEqual(autoConfigPuts.at(-1), { path: '/api/config?profile=b', body: { config: { bot_desktop: { auto_start: !initial } } } });
  assert.equal(autoConfig.bot_desktop.auto_start, !initial); assert.deepEqual(nav.calls, [['goBack']]);
}
// Edit: failed GET disables the switch with a reason while other fields still save without writing.
{
  const { nav, mount, t } = await editReady({}, Error('No HTTP session'));
  const row = autoRowOf(t);
  assert.equal(row.props.value, false); assert.equal(row.props.disabled, true);
  row.props.onValueChange(true); assert.equal(autoRowOf(mount.render()).props.value, false);
  assert.match(row.props.description, /取得できませんでした.*HTTP セッション/);
  editName(t).props.onChangeText('取得失敗でも保存'); const next = mount.render(); editSave(next); await Bun.sleep(0);
  assert.equal(autoConfigPuts.length, 0); assert.equal(actionCalls.saveMeta.at(-1).title, '取得失敗でも保存'); assert.deepEqual(nav.calls, [['goBack']]);
}
// Edit: failed write reports the reason and retries the selected value on the next save.
{
  resetAuto({ bot_desktop: { auto_start: true } }); autoConfigPin = true;
  const nav = navMock(), mount = mountEditScreen(nav);
  mount.render(); await Bun.sleep(0); let t = mount.render(); openEdit(t); t = mount.render();
  autoRowOf(t).props.onValueChange(false); t = mount.render(); editSave(t); await Bun.sleep(0); t = mount.render();
  assert.equal(nav.calls.length, 0); assert.match(feedback.at(-1) ?? '', /反映されませんでした/);
  assert.equal(autoRowOf(t).props.value, false); assert.equal(autoConfig.bot_desktop.auto_start, true);
  autoConfigPin = false; editSave(t); await Bun.sleep(0);
  assert.equal(autoConfigPuts.length, 2); assert.equal(autoConfig.bot_desktop.auto_start, false); assert.deepEqual(nav.calls, [['goBack']]);
}
// Edit: PUT applied but its verification GET failed leaves loaded unknown; reverting to the first value still re-sends it.
{
  resetAuto({ bot_desktop: { auto_start: true } });
  const nav = navMock(), mount = mountEditScreen(nav);
  mount.render(); await Bun.sleep(0); let t = mount.render(); openEdit(t); t = mount.render();
  autoRowOf(t).props.onValueChange(false); t = mount.render();
  autoConfigError = Error('Not connected');
  editSave(t); await Bun.sleep(0); t = mount.render();
  assert.equal(nav.calls.length, 0);
  assert.equal(autoConfigPuts.length, 1); assert.equal(autoConfig.bot_desktop.auto_start, false, 'PUT applied before the read-back failed');
  assert.match(feedback.at(-1) ?? '', /保存結果を確認できませんでした/);
  autoConfigError = null;
  assert.equal(autoRowOf(t).props.value, false);
  autoRowOf(t).props.onValueChange(true); t = mount.render(); editSave(t); await Bun.sleep(0);
  assert.equal(autoConfigPuts.length, 2, 'reverted value is re-sent because loaded is unknown');
  assert.deepEqual(autoConfigPuts.at(-1), { path: '/api/config?profile=b', body: { config: { bot_desktop: { auto_start: true } } } });
  assert.equal(autoConfig.bot_desktop.auto_start, true); assert.deepEqual(nav.calls, [['goBack']]);
}
// Edit: a save started while GET is pending waits on saveMeta while GET completes true; it must not PUT stale false.
{
  resetAuto({ bot_desktop: { auto_start: true } });
  let releaseGet!: () => void, releaseSave!: () => void;
  autoConfigGetGate = new Promise<void>((r) => { releaseGet = r; });
  saveMetaGate = new Promise<void>((r) => { releaseSave = r; });
  const nav = navMock(), mount = mountEditScreen(nav);
  mount.render(); await Bun.sleep(0);
  let t = mount.render(); editName(t).props.onChangeText('競合'); t = mount.render(); editSave(t); await Bun.sleep(0);
  assert.equal(actionCalls.saveMeta.length, 1);
  releaseGet(); await Bun.sleep(0); t = mount.render(); openEdit(t); t = mount.render(); assert.equal(autoRowOf(t).props.value, true);
  releaseSave(); await Bun.sleep(0);
  assert.equal(autoConfigPuts.length, 0, 'save started before GET must not PUT stale false'); assert.deepEqual(nav.calls, [['goBack']]);
}
// Create: default true is saved without opening 詳細設定.
{
  const { nav, t } = createReady();
  assert.ok(!collect(t).some((n) => n.type === 'SwitchRow' && n.props.label === '画面を自動起動'));
  createSave(t); await Bun.sleep(0);
  assert.deepEqual(actionCalls.createBot, [{ name: '新規ボット', description: '', soul: '' }]);
  assert.deepEqual(autoConfigPuts, [{ path: '/api/config?profile=new-bot', body: { config: { bot_desktop: { auto_start: true } } } }]);
  assert.equal(autoConfig.bot_desktop.auto_start, true); assert.deepEqual(nav.calls, [['goBack']]);
}
// Create: switching it off sends false.
{
  const { nav, mount, t } = createReady({ details: true });
  const sw = oneOf(t, (n) => n.type === 'SwitchRow' && n.props.label === '画面を自動起動', 'auto switch');
  assert.equal(sw.props.value, true); assert.equal(sw.props.description, '画面操作が必要なときに仮想デスクトップを自動で起動します');
  sw.props.onValueChange(false); const offTree = mount.render();
  assert.equal(oneOf(offTree, (n) => n.type === 'SwitchRow', 'auto switch').props.value, false);
  createSave(offTree); await Bun.sleep(0);
  assert.deepEqual(autoConfigPuts, [{ path: '/api/config?profile=new-bot', body: { config: { bot_desktop: { auto_start: false } } } }]);
  assert.equal(autoConfig.bot_desktop.auto_start, false); assert.deepEqual(nav.calls, [['goBack']]);
}
// Create: auto-start failure still applies the chosen model; the completion screen reports created + reason and retries only the setting.
{
  const { nav, mount, t: first } = createReady({ details: true, prepare: () => { prefs.favoriteModels = [{ provider: 'p1', model: 'm1' }]; autoConfigPin = true; } });
  pickModel(first, 'p1\0m1'); let t = mount.render(); createSave(t); await Bun.sleep(0); t = mount.render();
  assert.equal(actionCalls.createBot.length, 1); assert.equal(actionCalls.saveMeta.length, 1);
  assert.equal(autoConfigPuts.length, 1); assert.equal(modelWrites.length, 1); assert.equal(modelWrites[0].model, 'm1');
  const notice = createdNotice(t);
  assert.match(notice.props.text, /画面を自動起動/); assert.match(notice.props.text, /反映されませんでした/); assert.match(notice.props.text, /編集画面/);
  assert.ok(!collect(t).some((n) => n.type === 'PrimaryButton' && n.props.label === '追加する'));
  assert.deepEqual(nav.calls, []);
  autoConfigPin = false; doneRetry(t).props.onPress(); await Bun.sleep(0); t = mount.render();
  assert.equal(actionCalls.createBot.length, 1); assert.equal(actionCalls.saveMeta.length, 1);
  assert.equal(autoConfigPuts.length, 2); assert.equal(modelWrites.length, 1);
  assert.equal(autoConfig.bot_desktop.auto_start, true); assert.ok(!collect(t).some((n) => n.type === 'NoticeBar' && String(n.props.text).includes('作成済み')));
  assert.deepEqual(nav.calls, []);
  doneList(t).props.onPress(); assert.deepEqual(nav.calls, [['goBack']]);
}
// A separate model error keeps the form open, but must not hide the failed setting or block its retry.
{
  const { mount, t } = createReady({ details: true, prepare: () => {
    prefs.favoriteModels = [{ provider: 'p1', model: 'unavailable' }]; autoConfigPin = true;
  } });
  pickModel(t, 'p1\0unavailable'); createSave(mount.render()); await Bun.sleep(0);
  assert.match(feedback.at(-1) ?? '', /モデルを設定できません/);
  const notice = createdNotice(mount.render());
  assert.equal(notice.props.action, '再試行');
  autoConfigPin = false; notice.props.onAction(); await Bun.sleep(0);
  assert.equal(autoConfig.bot_desktop.auto_start, true);
  assert.equal(modelWrites.length, 1); assert.equal(actionCalls.createBot.length, 1);
}
// Create: auto-start failure still asks the expensive-model confirmation and inherits skills once; retry repeats neither.
{
  const { nav, mount } = createReady({ details: true, prepare: () => {
    profiles = [row, skillSource]; prefs.favoriteModels = [{ provider: 'p1', model: 'expensive' }]; autoConfigPin = true;
  } });
  await Bun.sleep(0);
  let t = mount.render();
  pickModel(t, 'p1\0expensive');
  const crew = oneOf(t, (n) => n.type === 'CrewPicker', 'skill picker');
  assert.deepEqual(crew.props.profiles.map((p: any) => p.name), ['source-bot']);
  crew.props.onChange('source-bot'); t = mount.render();
  createSave(t); await Bun.sleep(0); t = mount.render();
  assert.equal(actionCalls.createBot.length, 1); assert.equal(actionCalls.saveMeta.length, 1);
  assert.equal(autoConfigPuts.length, 1); assert.equal(modelWrites.length, 1); assert.equal(modelWrites[0].model, 'expensive');
  assert.equal(inheritCalls.length, 0, 'inheritance waits for the model confirmation'); assert.deepEqual(nav.calls, []);
  oneOf(t, (n) => n.type === 'ConfirmDialog' && n.props.visible === true, 'confirm dialog').props.onConfirm();
  await Bun.sleep(0); t = mount.render();
  assert.equal(autoConfigPuts.length, 1, 'auto_start is not re-sent on model confirmation');
  assert.equal(modelWrites.length, 2); assert.equal(modelWrites[1].confirm_expensive_model, true);
  assert.deepEqual(inheritCalls, [{ from: 'source-bot', to: 'new-bot' }]);
  assert.match(createdNotice(t).props.text, /作成済み/);
  assert.ok(collect(t).some((n) => n.type === 'Text' && String(n.props.children).includes('引き継ぎ結果: 1件')));
  autoConfigPin = false;
  const retry = doneRetry(t);
  retry.props.onPress(); retry.props.onPress(); await Bun.sleep(0); t = mount.render();
  assert.equal(autoConfigPuts.length, 2, 'double tap sends only one retry PUT');
  assert.equal(actionCalls.createBot.length, 1); assert.equal(actionCalls.saveMeta.length, 1);
  assert.equal(modelWrites.length, 2); assert.deepEqual(inheritCalls, [{ from: 'source-bot', to: 'new-bot' }]);
  assert.equal(autoConfig.bot_desktop.auto_start, true);
  assert.ok(!collect(t).some((n) => n.type === 'NoticeBar' && String(n.props.text).includes('作成済み')));
  assert.ok(collect(t).some((n) => n.type === 'Text' && String(n.props.children).includes('引き継ぎ結果: 1件')));
  assert.deepEqual(nav.calls, []);
  doneList(t).props.onPress(); assert.deepEqual(nav.calls, [['goBack']]);
}
// Create: cancelling the expensive-model confirmation keeps the failed auto-start for retry without re-sending or applying the model.
{
  const { nav, mount, t: first } = createReady({ details: true, prepare: () => { prefs.favoriteModels = [{ provider: 'p1', model: 'expensive' }]; autoConfigPin = true; } });
  pickModel(first, 'p1\0expensive'); let t = mount.render(); createSave(t); await Bun.sleep(0); t = mount.render();
  assert.equal(autoConfigPuts.length, 1); assert.equal(modelWrites.length, 1);
  oneOf(t, (n) => n.type === 'ConfirmDialog' && n.props.visible === true, 'confirm dialog').props.onCancel();
  await Bun.sleep(0); t = mount.render();
  assert.equal(autoConfigPuts.length, 1, 'skip does not re-send auto_start');
  assert.equal(modelWrites.length, 1, 'skip does not apply the model');
  assert.equal(actionCalls.createBot.length, 1); assert.deepEqual(nav.calls, []);
  assert.match(createdNotice(t).props.text, /画面を自動起動/);
  autoConfigPin = false; doneRetry(t).props.onPress(); await Bun.sleep(0); t = mount.render();
  assert.equal(autoConfigPuts.length, 2); assert.equal(autoConfig.bot_desktop.auto_start, true);
  assert.ok(!collect(t).some((n) => n.type === 'NoticeBar' && String(n.props.text).includes('作成済み')));
  doneList(t).props.onPress(); assert.deepEqual(nav.calls, [['goBack']]);
}
// Create: model confirmation re-entry saves the model and does not repeat the auto_start PUT.
{
  const { nav, mount, t: first } = createReady({ details: true, prepare: () => { prefs.favoriteModels = [{ provider: 'p1', model: 'expensive' }]; } });
  pickModel(first, 'p1\0expensive'); let t = mount.render(); createSave(t); await Bun.sleep(0); t = mount.render();
  assert.equal(autoConfigPuts.length, 1); assert.equal(autoConfig.bot_desktop.auto_start, true);
  assert.equal(modelWrites.length, 1); assert.equal(modelWrites[0].model, 'expensive'); assert.equal(modelWrites[0].confirm_expensive_model, undefined);
  const dialog = oneOf(t, (n) => n.type === 'ConfirmDialog' && n.props.visible === true, 'confirm dialog');
  assert.equal(dialog.props.body, '高価なモデルです。'); assert.deepEqual(nav.calls, []);
  dialog.props.onConfirm(); await Bun.sleep(0);
  assert.equal(modelWrites.length, 2); assert.equal(modelWrites[1].confirm_expensive_model, true);
  assert.equal(autoConfigPuts.length, 1, 'auto_start is not re-sent on model confirmation'); assert.deepEqual(nav.calls, [['goBack']]);
}
// Edit: a pending identity settlement shows the completed-delete notice before leaving, never a delete retry.
{
  const { nav, mount, t } = await editReady({});
  deleteOutcome = { settlementPending: true, retryCommand: 'hermes profile purge-identity b' };
  const del = oneOf(t, (n) => n.type === 'QuietAction' && n.props.label === 'Agent を削除', 'delete action');
  del.props.onPress();
  let next = mount.render();
  const dialog = oneOf(next, (n) => n.type === 'DeleteBotDialog', 'delete dialog');
  assert.equal(dialog.props.visible, true);
  dialog.props.onConfirm(); await Bun.sleep(0);
  next = mount.render();
  assert.deepEqual(actionCalls.deleteBot, ['b']);
  assert.deepEqual(nav.calls, [], 'pending delete waits for the notice to be dismissed');
  const pending = oneOf(next, (n) => n.type === 'ProfileDeletePendingDialog' && n.props.visible === true, 'pending notice');
  assert.equal(pending.props.name, 'ビー');
  assert.equal(pending.props.retryCommand, 'hermes profile purge-identity b');
  pending.props.onClose(); await Bun.sleep(0);
  assert.ok(nav.calls.some((c) => c[0] === 'popTo' && c[1] === 'Main'));
  // A clean delete still leaves immediately with no pending notice.
  deleteOutcome = undefined;
  nav.calls.length = 0; actionCalls.deleteBot.length = 0;
  next = mount.render();
  const del2 = oneOf(next, (n) => n.type === 'QuietAction' && n.props.label === 'Agent を削除', 'delete action again');
  del2.props.onPress(); next = mount.render();
  const dialog2 = oneOf(next, (n) => n.type === 'DeleteBotDialog', 'delete dialog again');
  dialog2.props.onConfirm(); await Bun.sleep(0); next = mount.render();
  assert.deepEqual(actionCalls.deleteBot, ['b']);
  assert.ok(nav.calls.some((c) => c[0] === 'popTo' && c[1] === 'Main'));
  assert.equal(collect(next).some((n) => n.type === 'ProfileDeletePendingDialog' && n.props.visible === true), false);
}

// ---------------------------------------------------------------- BotSearch: PAGES.search structure
const agentItem = {
  key: 'agent:luna', kind: 'agent', title: 'ルナ', subtitle: '図書館の案内役',
  bot: { row: { name: 'luna', path: 'luna' }, meta: {}, name: 'ルナ' }, target: { kind: 'agent', profile: 'luna' },
};
const conversationItem = {
  key: 'chat:1', kind: 'conversation', title: '観測の記録', snippet: '星を観測した', bot: { row: { name: 'luna', path: 'luna' }, meta: {}, name: 'ルナ' },
  lastActive: Date.now(), target: { kind: 'chat', profile: 'luna' },
};
const archivedItem = {
  key: 'chat:old', kind: 'conversation', title: '昔の観測', snippet: 'むかし', archived: true,
  bot: { row: { name: 'luna', path: 'luna' }, meta: {}, name: 'ルナ' }, target: { kind: 'chat', profile: 'luna', sessionId: 'old' },
};
const connectorItem = {
  key: 'app:github', kind: 'connector', title: 'GitHub', subtitle: 'アプリ', icon: 'plug', target: { kind: 'app', slug: 'github' },
};
const settingItem = {
  key: 'setting:server', kind: 'setting', title: '接続先', subtitle: '設定と機能', icon: 'server', target: { kind: 'route', route: 'Server' },
};
const allResults = { agents: [agentItem], conversations: [conversationItem], archive: [archivedItem], connectors: [connectorItem], settings: [settingItem] };
const searchNav = {
  goBack: (...args: any[]) => { searchNav.calls.push(['goBack', ...args]); },
  popTo: (...args: any[]) => { searchNav.calls.push(['popTo', ...args]); },
  navigate: (...args: any[]) => { searchNav.calls.push(['navigate', ...args]); },
  calls: [] as any[][],
};
const searchMount = makeMount(() => BotSearchScreen({ navigation: searchNav, route: { params: undefined } } as any));
botsLocal = { recent: ['流星群', '申し送り'] };
searchResults = { agents: [], conversations: [], archive: [], connectors: [], settings: [] };
searchLoading = false;
searchWarning = undefined;
tree = searchMount.render();
page = oneOf(tree, (n) => n.type === 'MockPage', 'search page');
assert.equal(page.props.title, '検索');
assert.equal(page.props.onBack instanceof Function, true);
assert.equal(oneOf(tree, (n) => n.type === 'SearchField', 'search field').props.placeholder, '会話、エージェント、連携、設定を検索');
assert.deepEqual(
  oneOf(tree, (n) => n.type === 'PillRow', 'range pills').props.options.map((o: any) => o.label),
  ['すべて', 'エージェント', '連携', '設定', 'アーカイブ'],
);
assert.deepEqual(ofType(tree, 'PageSection').map((n) => n.props.title), ['最近の検索']);
assert.deepEqual(
  ofType(tree, 'PressableRow').map((n) => n.props.accessibilityLabel),
  ['流星群 を検索', '申し送り を検索'],
);
assert.equal(oneOf(tree, (n) => n.type === 'MiniAction', 'recent clear').props.label, '削除');

const clear = oneOf(tree, (n) => n.type === 'MiniAction', 'recent clear');
clear.props.onPress();
await Bun.sleep(0);
tree = searchMount.render();
assert.equal(ofType(tree, 'PageSection').length, 0);
assert.equal(oneOf(tree, (n) => n.type === 'EmptyState', 'empty recent').props.title, 'まとめて検索');

// Query: sections in the mock's order, range pills filter, opening a result navigates and remembers the query.
botsLocal = { recent: [] };
searchResults = allResults;
const queryMount = makeMount(() => BotSearchScreen({ navigation: searchNav, route: { params: { query: '観測' } } } as any));
tree = queryMount.render();
oneOf(tree, (n) => n.type === 'SearchField', 'search field').props.onSubmitEditing();
assert.equal(botsLocal.recent[0], '観測', 'keyboard submit remembers the query');
assert.deepEqual(
  ofType(tree, 'PageSection').map((n) => n.props.title),
  ['エージェントとグループ', '会話', '連携', '設定と機能', 'アーカイブ'],
);
assert.ok(ofType(tree, 'PressableRow').some((n) => n.props.accessibilityLabel === 'ルナ、図書館の案内役'));
assert.equal(ofName(tree, 'ConversationRow').length, 2);
assert.equal(ofName(tree, 'LinkRow').length, 2);
const pills = oneOf(tree, (n) => n.type === 'PillRow', 'range pills');
pills.props.onChange('connectors');
tree = queryMount.render();
assert.deepEqual(ofType(tree, 'PageSection').map((n) => n.props.title), ['連携']);
const link = oneOf(tree, (n) => typeof n.type === 'function' && n.type.name === 'LinkRow' && n.props.item.key === 'app:github', 'connector row');
link.props.onPress();
assert.equal(searchNav.calls.length, 1);
assert.deepEqual(searchNav.calls[0], ['navigate', 'AppDetail', { slug: 'github' }]);
assert.equal(botsLocal.recent[0], '観測');

// Empty, loading and warning states keep their existing messages.
searchResults = { agents: [], conversations: [], archive: [], connectors: [], settings: [] };
searchLoading = false;
searchWarning = 'サーバーにつながっていません';
const emptyMount = makeMount(() => BotSearchScreen({ navigation: searchNav, route: { params: { query: 'zzz' } } } as any));
tree = emptyMount.render();
assert.equal(oneOf(tree, (n) => n.type === 'Blank', 'blank result').props.title, '見つかりませんでした');
assert.ok(collect(tree).some((n) => n.type === 'Text' && n.props.children === 'サーバーにつながっていません'));
searchWarning = undefined;
searchLoading = true;
const loadMount = makeMount(() => BotSearchScreen({ navigation: searchNav, route: { params: { query: 'zzz' } } } as any));
tree = loadMount.render();
assert.ok(collect(tree).some((n) => n.type === 'View' && n.props.accessibilityLabel === '検索しています'));

// ---------------------------------------------------------------- source contracts: create basic order / avatar continuity
const source = (name: string) => readFileSync(new URL(`../src/features/bots/${name}`, import.meta.url), 'utf8');
const create = source('BotCreateScreen.tsx');
for (const text of ['placeholder="名前"', 'placeholder="担当する仕事"', '詳細設定', '追加する', 'PillRow', 'すべてのモデル', 'スキルを引き継ぐ']) {
  assert.ok(create.includes(text), `BotCreate has ${text}`);
}
assert.ok(create.indexOf('placeholder="名前"') < create.indexOf('placeholder="担当する仕事"'));
const addLabel = create.indexOf("'追加する'");
assert.ok(create.indexOf('placeholder="担当する仕事"') < addLabel);
assert.ok(addLabel < create.indexOf('{!advanced ? detailsToggle'));
assert.ok(create.includes('<CrewPicker label="スキルを引き継ぐ"'));
assert.ok(create.includes('const [advanced, setAdvanced] = useState(false);'), '詳細設定 starts folded');
const avatar = source('AvatarScreen.tsx');
for (const text of ['PageSlab', 'ProfilePreview', 'backgroundColor: pageBg', '顔', '画像を生成', '写真', 'icon="camera"', 'label="完了"']) {
  assert.ok(avatar.includes(text), `Avatar has ${text}`);
}
console.log('parity3 agents: edit model sheet/save, search page structure, create/avatar contracts passed');
