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
  useEffect: (fn: Function) => { const i = cursor++; if (!(i in slots)) { slots[i] = true; cleanups.push(fn() || noop); } },
  useSyncExternalStore: (_s: any, read: Function) => read(),
}));
mock.module('react-native', () => ({
  View: 'View', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', FlatList: 'FlatList',
  KeyboardAvoidingView: 'KeyboardAvoidingView', StyleSheet: { absoluteFill: {}, create: (s: any) => s },
  useWindowDimensions: () => ({ width: 393, height: 852, fontScale: 1 }),
}));
const theme = new Proxy({}, { get: (_t, key) => key === 'badge' ? '#00f' : '#111' });
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {}, agentSurface: () => '#fff',
}));
mock.module('../src/components', () => ({
  MockPage: 'MockPage', BottomSheet: 'BottomSheet', BrandMark: 'BrandMark', ConfirmDialog: 'ConfirmDialog', Spinner: 'Spinner',
  Tap: 'Tap', TextField: 'TextField', hapticSelection: noop, EmptyState: 'EmptyState', PillRow: 'PillRow', PressableRow: 'PressableRow',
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
mock.module('../src/features/bots/BotMenuSheet', () => ({ DeleteBotDialog: 'DeleteBotDialog', FolderSheet: noop, BotDetailMenu: noop }));

const profile = 'b';
const row = { name: profile, path: profile, display_name: 'ビー', description: '旧説明', ui_meta: {} };
let profiles: any[] = [row];
let modelWrites: any[] = [];
const actionCalls = { configure: [] as any[], saveMeta: [] as any[], deleteBot: [] as string[] };
const soulSaves: string[] = [];
const feedback: string[] = [];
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
      if (params.model === 'expensive' && !params.confirm_expensive_model) {
        return { confirm_required: true, confirm_message: '高価なモデルです。' };
      }
      return { applied: { model: true } };
    }
    assert.fail(`unexpected write ${method} ${JSON.stringify(params)}`);
  },
  async refreshProfiles() { return profiles; },
  async requestHttp() { return { ok: true, json: async () => ({ agent: { reasoning_effort: 'medium' } }) }; },
  async requestJson() { throw Error('No HTTP session'); },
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
    configure: async (_profile: string, params: any) => { actionCalls.configure.push(params); },
    saveMeta: async (_profile: string, patch: any) => { actionCalls.saveMeta.push(patch); return patch; },
    deleteBot: async (name: string) => { actionCalls.deleteBot.push(name); },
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
for (const text of ['placeholder="名前を入力"', 'borderBottomColor: nameFocused ? theme.fg : theme.line', '担当する仕事（任意）', 'placeholder="担当する仕事"', '詳細設定', '追加する', 'PillRow', 'すべてのモデル', 'スキルを引き継ぐ']) {
  assert.ok(create.includes(text), `BotCreate has ${text}`);
}
assert.ok(create.indexOf('placeholder="名前を入力"') < create.indexOf('担当する仕事（任意）'));
assert.ok(create.indexOf('担当する仕事（任意）') < create.indexOf('placeholder="担当する仕事"'));
assert.ok(create.indexOf('placeholder="担当する仕事"') < create.indexOf('label="追加する"'));
assert.ok(create.indexOf('label="追加する"') < create.indexOf('{!advanced ? detailsToggle'));
assert.ok(create.includes('<CrewPicker label="スキルを引き継ぐ"'));
assert.ok(create.includes('const [advanced, setAdvanced] = useState(false);'), '詳細設定 starts folded');
const avatar = source('AvatarScreen.tsx');
for (const text of ['PageSlab', 'ProfilePreview', 'backgroundColor: pageBg', '顔', '画像を生成', '写真', 'icon="camera"', 'label="完了"']) {
  assert.ok(avatar.includes(text), `Avatar has ${text}`);
}
console.log('parity3 agents: edit model sheet/save, search page structure, create/avatar contracts passed');
