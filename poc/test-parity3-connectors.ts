// bun poc/test-parity3-connectors.ts — Connectors parity 3 regressions without a native renderer:
// shared MockPage on all five connector screens, the aggregated external password-manager row opening Managers,
// the account sheet order (rename → re-sign-in → remove), the real permission step after OAuth success, MCP add's
// fixed bottom 追加, secret clearing, MCP detail's state-based bottom action (サインイン / API キーを設定 / 接続をテスト),
// offline states and the no-JS-scroll (120 Hz) guard.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';

const noop = () => {};
const THEMES = (await import('../src/theme/tokens')).THEMES;
const react = await import('react');

// ---------------------------------------------------------------- controllable gateway/UI state
type Remote<T> = { data: T | null; error: string | null; refreshing: boolean; connected: boolean; refresh: () => Promise<void>; reload: () => Promise<T | null> };
const remote = <T>(over: Partial<Remote<T>> = {}): Remote<T> => ({
  data: null, error: null, refreshing: false, connected: true,
  refresh: async () => {}, reload: async () => null, ...over,
});
const app = (slug: string, name: string, phase: any, extra: any = {}) => ({
  slug, name, description: `${name} の説明`, category: 'Communication', logoUrl: null, phase, accounts: [], ...extra,
});
const mcpServer = (name: string, extra: any = {}) => ({
  name, transport: 'http', url: `https://${name}.example/mcp`, args: [] as string[], env: [] as string[],
  enabled: true, source: 'config', ...extra,
});
const runtimeRow = (name: string, status: any, extra: any = {}) => ({
  name, transport: 'http', tools: 1, connected: status === 'connected', disabled: false, source: 'config', status, ...extra,
});
const policyData = (slug: string, disabled: string[], revision: string | null = 'r1') => ({
  layers: revision ? [{ kind: 'member', revision, body: { mode: 'deny', disabled_connectors: [], tools: { [slug]: disabled } } }] : [],
  effective: { version: 1, revision: revision ?? 'eff', issued_at_ms: 0, mode: 'unrestricted' },
});
const tool = (slug: string, name: string, facet: any = 'read') => ({
  slug, name, description: '', facet, hints: [], categories: [], no_auth: false, deprecated: false,
});

const store: any = {
  account: { epoch: 1, demo: false, scope: null },
  auth: { state: 'connected', demo: false, runtime: null, profiles: [] as any[] },
  authorized: true,
  stepUps: [] as string[],
  apiCalls: [] as { name: string; args: any[] }[],
  navCalls: [] as any[],
  apps: remote(),
  mcp: remote(),
  vault: remote({ data: [] }),
  sources: remote({ data: [] }),
  envKeys: remote({ data: [] }),
  remoteAccounts: remote(),
  remoteTools: remote(),
  remotePolicy: remote(),
  flow: null as any,
  flowStarts: [] as any[],
  flowResets: 0,
  flowCancels: 0,
  addBehavior: null as null | ((...args: any[]) => Promise<any>),
  testResult: { ok: true, tools: [], oauth_needed: false },
  oauthPromise: null as null | Promise<any>,
};
const nav = {
  navigate: (...args: any[]) => store.navCalls.push(['navigate', ...args]),
  dispatch: (action: any) => store.navCalls.push(['dispatch', action]),
  goBack: () => store.navCalls.push(['goBack']),
  replace: (...args: any[]) => store.navCalls.push(['replace', ...args]),
  isFocused: () => true,
  setParams: noop,
};
const flowIdle = (over: any = {}) => ({
  slug: null, step: 'idle', reconnect: false, error: null, outcome: null,
  start: (...args: any[]) => store.flowStarts.push(args),
  cancel: () => { store.flowCancels++; },
  reset: () => { store.flowResets++; },
  ...over,
});
store.flow = flowIdle();
const client = {
  getSnapshot: () => ({ state: store.auth.state, demo: store.auth.demo, runtime: store.auth.runtime, profiles: store.auth.profiles }),
  readRpc: async () => ({}), writeRpc: async () => ({}), on: () => noop,
};

// ---------------------------------------------------------------- tiny hooks runtime (direct calls, no native)
let currentSlots: any[] = [];
let cursor = 0;
let pendingEffects: { fn: () => void }[] = [];
const changed = (a: unknown[] | undefined, b: unknown[] | undefined) =>
  !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
const slot = (i: number, make: () => any) => (currentSlots[i] ??= make());
mock.module('react', () => ({
  ...react,
  useState(initial: any) {
    const i = cursor++;
    const s = slot(i, () => ({ value: typeof initial === 'function' ? initial() : initial }));
    return [s.value, (next: any) => { s.value = typeof next === 'function' ? next(s.value) : next; }];
  },
  useRef(initial: any) {
    const i = cursor++;
    return slot(i, () => ({ current: initial }));
  },
  useMemo(fn: () => any, deps: unknown[]) {
    const i = cursor++;
    const s = slot(i, () => ({ deps: undefined as unknown[] | undefined, value: undefined as any }));
    if (!s.deps || changed(s.deps, deps)) { s.value = fn(); s.deps = deps; }
    return s.value;
  },
  useCallback(fn: Function, deps: unknown[]) {
    const i = cursor++;
    const s = slot(i, () => ({ deps: undefined as unknown[] | undefined, value: fn as Function }));
    if (!s.deps || changed(s.deps, deps)) { s.value = fn; s.deps = deps; }
    return s.value;
  },
  useEffect(fn: () => any, deps?: unknown[]) {
    const i = cursor++;
    const s = slot(i, () => ({ deps: undefined as unknown[] | undefined, ran: false }));
    if (!s.ran || !deps || changed(s.deps, deps)) {
      s.ran = true; s.deps = deps;
      pendingEffects.push({ fn: () => { fn(); } });
    }
  },
  useLayoutEffect(fn: () => any, deps?: unknown[]) {
    const i = cursor++;
    const s = slot(i, () => ({ deps: undefined as unknown[] | undefined, ran: false }));
    if (!s.ran || !deps || changed(s.deps, deps)) {
      s.ran = true; s.deps = deps;
      pendingEffects.push({ fn: () => { fn(); } });
    }
  },
}));
function renderer() {
  const slots: any[] = [];
  return (fn: () => any) => {
    currentSlots = slots; cursor = 0; pendingEffects = [];
    const tree = fn();
    const effects = pendingEffects; pendingEffects = [];
    for (const effect of effects) effect.fn();
    return tree;
  };
}

// ---------------------------------------------------------------- module mocks (shared components, hooks, gateway)
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', RefreshControl: 'RefreshControl',
  BackHandler: { addEventListener: () => ({ remove: noop }) }, Platform: { OS: 'android' },
}));
mock.module('@react-navigation/native', () => ({
  useFocusEffect: noop, useNavigation: () => nav, useIsFocused: () => true,
  StackActions: { popTo: (name: string) => ({ type: 'POP_TO', payload: { name } }) },
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) }));
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme: THEMES.light }),
  fontStyle: () => ({}), TABULAR_NUMS: {}, MONO: 'mono',
}));
mock.module('../src/components', () => ({
  MockPage: 'MockPage', PillRow: 'PillRow', PressableRow: 'PressableRow', SwitchRow: 'SwitchRow',
  BottomSheet: 'BottomSheet', ConfirmDialog: 'ConfirmDialog', FieldNote: 'FieldNote', BrandMark: 'BrandMark',
  EmptyState: 'EmptyState', Tap: 'Tap', Spinner: 'Spinner', KeyValue: 'KeyValue',
  SegmentedControl: 'SegmentedControl', HeaderCircleButton: 'HeaderCircleButton', useDockPad: () => 98,
}));
mock.module('../src/features/connectors/icons', () => ({ Icon: 'Icon' }));
mock.module('../src/features/connectors/parts', () => ({
  Blank: 'Blank', Chip: 'Chip', IconTile: 'IconTile', Loading: 'Loading', Logo: 'Logo', McpTile: 'McpTile',
  Note: 'Note', Notice: 'Notice', PageSection: 'PageSection', SearchField: 'SearchField', StatusLine: 'StatusLine',
  TwoLine: 'TwoLine', Field: 'Field', MainButton: 'MainButton', DangerLink: 'DangerLink', MiniAction: 'MiniAction',
  Waiting: 'Waiting', RowPill: 'RowPill', Radio: 'Radio',
  NOUS_NEEDED: 'Nous アカウントへのサインインが必要です',
  spaced: (name: string) => name + (name.charCodeAt(name.length - 1) < 128 ? ' ' : ''),
}));
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE: 'hermate-test', TEST_PROFILE_ONLY: false }));
mock.module('../src/hermes/client-context', () => ({
  useHermesClient: () => client, useAuthState: () => store.auth, useProfiles: () => store.auth.profiles,
}));
mock.module('../src/hermes/vault/providers-api', () => ({
  apiKeyGroups: (keys: any[]) => ({ set: keys.map((k: any) => k.name ?? k) }),
}));
mock.module('../src/hermes/vault/vault-api', () => ({
  SOURCE_STATE_LABEL: { ready: '使えます', locked: 'ロック中', unlocked: '解除済み', off: '使いません', missing: 'サーバーに見つかりません' },
}));
mock.module('../src/features/vault/use-vault', () => ({
  useVault: () => store.vault, useVaultSources: () => store.sources, useEnvKeys: () => store.envKeys,
}));
mock.module('../src/features/vault/parts', () => ({ KeyboardSheet: 'KeyboardSheet' }));
mock.module('../src/storage/account-data', () => ({
  currentAccount: () => store.account, onAccountChange: () => noop,
}));
mock.module('../src/navigation/hub-mode', () => ({ BACK_TO_HUB: { type: 'BACK_TO_HUB' } }));
mock.module('../src/features/lock/use-step-up', () => ({
  useStepUp: () => async (message: string, valid?: () => boolean) => {
    store.stepUps.push(message);
    return store.authorized && (!valid || valid());
  },
}));
mock.module('expo-clipboard', () => ({ getStringAsync: async () => 'http://127.0.0.1/cb?code=test' }));
const record = (name: string, fn?: (...args: any[]) => any) => async (...args: any[]) => {
  store.apiCalls.push({ name, args });
  return fn ? fn(...args) : undefined;
};
mock.module('../src/hermes/connectors/connectors-api', () => {
  const memberLayer = (policy: any) => policy?.layers?.find((l: any) => l.kind === 'member');
  const disabledTools = (policy: any, slug: string) => {
    const body = memberLayer(policy)?.body;
    return body && (body.mode === 'deny' || body.mode === 'allow') ? (body.tools?.[slug] ?? []) : [];
  };
  class FlowCancelled extends Error { constructor() { super('Cancelled by user'); } }
  const splitCommand = (line: string) => {
    const parts = (line.match(/(?:"[^"]*"|'[^']*'|[^\s"']+)+/g) ?? []).map((w) => w.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'));
    return { command: parts[0] ?? '', args: parts.slice(1) };
  };
  return {
    connectorProfile: (p?: string | null) => p || 'default',
    describeError: (e: any, fallback?: string) => e?.message || fallback || 'うまくいきませんでした',
    disabledTools, memberRevision: (policy: any) => memberLayer(policy)?.revision ?? null,
    connectorAccounts: record('connectorAccounts', () => ({ accounts: [] })),
    connectorPolicy: record('connectorPolicy', () => policyData('gmail', [])),
    connectorTools: record('connectorTools', () => ({ tools: [] })),
    setDisabledTools: record('setDisabledTools', () => store.policySave ?? ({ revision: 'r-next', effective: { version: 1, revision: 'r-next', issued_at_ms: 0, mode: 'unrestricted' } })),
    renameAccount: record('renameAccount', (_c: any, id: string, alias: string) => ({ connection_id: id, connector: 'gmail', status: 'active', label: 'me@example.com', alias, active: true, created_at: '', updated_at: '' })),
    removeAccount: record('removeAccount', () => ({ status: 'removed' })),
    addMcpServer: async (...args: any[]) => {
      store.apiCalls.push({ name: 'addMcpServer', args });
      if (store.addBehavior) return store.addBehavior(...args);
      return { name: args[1]?.name ?? 'saved' };
    },
    splitCommand,
    FlowCancelled,
    relayMcpRedirect: record('relayMcpRedirect', () => ({ ok: true })),
    runMcpOauth: (...args: any[]) => {
      store.apiCalls.push({ name: 'runMcpOauth', args });
      return store.oauthPromise ?? Promise.resolve([]);
    },
    setMcpApiKey: record('setMcpApiKey', () => ({ ok: true })),
    testMcpServer: record('testMcpServer', async () => store.testResult),
    removeMcpServer: record('removeMcpServer', () => ({ ok: true, removed: true })),
  };
});
mock.module('../src/features/connectors/use-connectors', () => ({
  useApps: () => store.apps,
  useMcpServers: () => store.mcp,
  useConnectFlow: () => store.flow,
  openInBrowser: async () => ({ type: 'opened' }),
  useRemote: (name: string) => name.startsWith('accounts:') ? store.remoteAccounts
    : name.startsWith('tools:') ? store.remoteTools
      : name === 'policy' ? store.remotePolicy : remote(),
}));

const { ConnectorsScreen } = await import('../src/features/connectors/ConnectorsScreen');
const { CatalogScreen, ConnectPermissions } = await import('../src/features/connectors/CatalogScreen');
const { AppDetailScreen } = await import('../src/features/connectors/AppDetailScreen');
const { McpAddScreen } = await import('../src/features/connectors/McpAddScreen');
const { McpDetailScreen, mcpPrimaryActionKind } = await import('../src/features/connectors/McpDetailScreen');
const renderDetail = (name: string) => {
  const wrap: any = McpDetailScreen({ route: { params: { name } }, navigation: nav } as any);
  return wrap.type(wrap.props);
};

// ---------------------------------------------------------------- tree inspection
type El = { type: any; props: any };
function collect(node: any, out: El[] = []): El[] {
  if (Array.isArray(node)) { for (const n of node) collect(n, out); return out; }
  if (!node || typeof node !== 'object' || !('props' in node)) return out;
  out.push(node);
  const c = node.props?.children;
  if (c != null) collect(c, out);
  return out;
}
const byType = (tree: any, type: any) => collect(tree).filter((e) => e.type === type);
const texts = (node: any, out: string[] = []): string[] => {
  if (typeof node === 'string') { out.push(node); return out; }
  if (Array.isArray(node)) { for (const n of node) texts(n, out); return out; }
  if (!node || typeof node !== 'object' || !('props' in node)) return out;
  for (const key of ['children', 'text', 'title', 'subtitle', 'label', 'accessibilityLabel', 'placeholder', 'body']) {
    const v = node.props?.[key];
    if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') texts(v, out);
  }
  return out;
};
const hasText = (tree: any, needle: string) => texts(tree).some((t) => t.includes(needle));
const button = (tree: any, label: string) => collect(tree).find((e) =>
  (e.props?.label === label || e.props?.accessibilityLabel === label) && typeof e.props?.onPress === 'function');
const wake = async () => { await Bun.sleep(0); await Bun.sleep(0); };

// ---------------------------------------------------------------- 1. MCP detail primary action mapping
{
  const base = { needsAuth: false, plugin: false, showKey: true, auth: 'header', phase: 'failed', probeFailed: true, keySaved: false, hasEnv: false } as any;
  assert.equal(mcpPrimaryActionKind({ ...base, needsAuth: true }), 'signin');
  assert.equal(mcpPrimaryActionKind(base), 'key');
  assert.equal(mcpPrimaryActionKind({ ...base, keySaved: true }), 'test');
  assert.equal(mcpPrimaryActionKind({ ...base, probeFailed: false, phase: 'idle' }), 'test');
  assert.equal(mcpPrimaryActionKind({ ...base, plugin: true }), 'test');
  assert.equal(mcpPrimaryActionKind({ ...base, auth: null, hasEnv: true }), 'key');
  assert.equal(mcpPrimaryActionKind({ ...base, auth: null, hasEnv: false }), 'test');
}

// ---------------------------------------------------------------- 2. Connectors: one aggregated manager row, Managers route
{
  store.navCalls.length = 0;
  store.apps = remote({ connected: true, data: { available: true, items: [app('gmail', 'Gmail', 'connected')] } });
  store.mcp = remote({ connected: true, data: { servers: [mcpServer('ticker')], runtime: { ticker: runtimeRow('ticker', 'connected') } } });
  store.vault = remote({ data: [{ id: 'v1', kind: 'login' }] });
  store.sources = remote({ data: [
    { name: 'onepassword', displayName: '1Password', state: 'locked', external: true },
    { name: 'bitwarden', displayName: 'Bitwarden', state: 'unlocked', external: true },
  ] });
  store.envKeys = remote({ data: [{ name: 'OPENAI_API_KEY' }] });
  const render = renderer();
  let tree = render(() => ConnectorsScreen({ route: { name: 'ConnectTab' } } as any));
  const page = byType(tree, 'MockPage')[0];
  assert.ok(page, 'Connectors uses MockPage');
  assert.equal(page.props.title, '連携');
  assert.equal(page.props.subtitle, 'メール、予定、ツールを利用できるようにします');
  assert.equal(page.props.act, null, 'root tab has no bottom アプリを連携 action');
  assert.ok(byType(page.props.right, 'HeaderCircleButton').length === 1, 'settings stays reachable');
  assert.ok(hasText(tree, 'Gmail') && hasText(tree, 'ticker'));
  const managerRows = byType(tree, 'PressableRow').filter((e) => String(e.props.accessibilityLabel ?? '').startsWith('外部パスワード管理、'));
  assert.equal(managerRows.length, 1, 'external password managers are aggregated into one row');
  assert.equal(managerRows[0].props.accessibilityLabel, '外部パスワード管理、1Password、Bitwarden・ロック中');
  managerRows[0].props.onPress();
  assert.deepEqual(store.navCalls.at(-1), ['navigate', 'Managers', {}]);
  const lockNotice = byType(tree, 'Notice').find((e) => e.props.tone === 'warn' && texts(e.props.text).join('').includes('外部パスワード管理'));
  assert.ok(lockNotice, 'locked manager warning notice');
  lockNotice!.props.onAction();
  assert.deepEqual(store.navCalls.at(-1), ['navigate', 'Managers', {}], '解除 goes to the existing Managers screen');
  // hub variant: bottom アプリを連携, back to Hub, catalog navigation
  const renderHub = renderer();
  tree = renderHub(() => ConnectorsScreen({ route: { name: 'HubConnect' } } as any));
  const hubPage = byType(tree, 'MockPage')[0];
  assert.equal(hubPage.props.backLabel, '管理に戻る');
  assert.equal(hubPage.props.act.label, 'アプリを連携');
  hubPage.props.act.onPress();
  assert.deepEqual(store.navCalls.at(-1), ['navigate', 'Catalog', {}]);
  hubPage.props.onBack();
  assert.deepEqual(store.navCalls.at(-1), ['dispatch', { type: 'BACK_TO_HUB' }]);
  // offline keeps cached content and shows the offline notice
  store.apps = remote({ connected: false, data: { available: true, items: [app('gmail', 'Gmail', 'connected')] } });
  store.mcp = remote({ connected: false, data: { servers: [mcpServer('ticker')], runtime: { ticker: runtimeRow('ticker', 'connected') } } });
  const renderOffline = renderer();
  tree = renderOffline(() => ConnectorsScreen({ route: { name: 'ConnectTab' } } as any));
  assert.ok(byType(tree, 'Notice').some((e) => e.props.tone === 'offline' && texts(e.props.text).join('').includes('前回の内容を表示しています')));
  assert.ok(hasText(tree, 'Gmail'), 'cached row stays visible offline');
}

// ---------------------------------------------------------------- 3. Catalog: connect sheet → real permissions step
{
  store.navCalls.length = 0; store.flowStarts.length = 0; store.apiCalls.length = 0;
  store.authorized = true;
  store.flow = flowIdle();
  const notion = app('notion', 'Notion', 'available', { description: 'Docs' });
  store.apps = remote({ connected: true, data: { available: true, items: [notion, app('gmail', 'Gmail', 'connected')] } });
  const render = renderer();
  let tree = render(() => CatalogScreen({ route: { params: {} }, navigation: nav } as any));
  assert.equal(byType(tree, 'MockPage')[0].props.title, 'アプリを連携');
  const pill = byType(tree, 'PillRow')[0];
  assert.ok(pill.props.options.some((o: any) => o.label === 'すべて'), 'category pills use the shared PillRow options');
  const card = byType(tree, 'Tap').find((e) => String(e.props.accessibilityLabel ?? '').includes('Notion'));
  assert.ok(card, 'catalog connect card');
  card!.props.onPress();
  tree = render(() => CatalogScreen({ route: { params: {} }, navigation: nav } as any));
  let sheet = byType(tree, 'BottomSheet')[0];
  assert.equal(sheet.props.visible, true);
  assert.match(sheet.props.title, /Notion.*を接続/);
  assert.ok(hasText(sheet, 'ブラウザで Notion にサインインして'), 'sheet explains the browser sign-in');
  const alias = collect(sheet).find((e) => e.type === 'Field' && e.props.label === '呼び名（任意）');
  assert.ok(alias, 'optional alias field');
  const go = button(sheet, 'ブラウザで続ける');
  await go!.props.onPress();
  await wake();
  assert.deepEqual(store.flowStarts.at(-1), ['notion', { reconnect: false }]);
  assert.ok(store.stepUps.includes('コネクタを接続する'));
  // the gateway settled: account appears, flow done → same sheet shows the real permission step
  store.apps = remote({ connected: true, data: { available: true, items: [
    app('notion', 'Notion', 'connected', { description: 'Docs', accounts: [{ connection_id: 'c1', connector: 'notion', status: 'active', label: 'me@example.com', alias: null, active: true, created_at: '', updated_at: '' }] }),
    app('gmail', 'Gmail', 'connected'),
  ] } });
  store.flow = flowIdle({ slug: 'notion', step: 'done', outcome: { target: { connection_id: 'c1' } } });
  tree = render(() => CatalogScreen({ route: { params: {} }, navigation: nav } as any));
  sheet = byType(tree, 'BottomSheet')[0];
  assert.equal(sheet.props.visible, true);
  assert.ok(hasText(sheet, '連携しました。'), 'success message');
  assert.ok(hasText(sheet, 'me@example.com'), 'linked account shown');
  assert.ok(collect(sheet).some((e) => e.type === ConnectPermissions), 'real permissions step sits in the same flow');
  assert.ok(!hasText(sheet, '利用できるエージェント'), 'no fabricated agent assignment');
  assert.ok(button(sheet, '完了'), '完了 closes the flow');
  // render the real permissions step with tools + member layer; toggle writes with revision via step-up
  store.remoteTools = remote({ connected: true, data: { tools: [tool('read', '読む'), tool('send', '送る', 'write')] } });
  store.remotePolicy = remote({ connected: true, data: policyData('notion', ['send']) });
  store.apiCalls.length = 0; store.stepUps.length = 0;
  const renderPerm = renderer();
  const props = collect(sheet).find((e) => e.type === ConnectPermissions)!.props;
  renderPerm(() => ConnectPermissions(props));
  const permTree = renderPerm(() => ConnectPermissions(props));
  const switches = byType(permTree, 'SwitchRow');
  assert.deepEqual(switches.map((s) => [s.props.label, s.props.value]), [['読む', true], ['送る', false]]);
  assert.ok(collect(permTree).some((e) => e.type === 'PressableRow' && e.props.accessibilityLabel === 'アプリの詳細を開く'));
  switches[1].props.onValueChange(true);
  await wake();
  const write = store.apiCalls.find((c) => c.name === 'setDisabledTools');
  assert.ok(write, 'permission change writes through connectors.policy.set');
  assert.deepEqual(write!.args.slice(1), ['notion', [], 'r1', 'default']);
  assert.ok(store.stepUps.includes('コネクタの操作権限を変更する'));
  // A slow/failed permission write must not disappear behind a closed sheet or the details page.
  let rejectSave!: (reason: Error) => void;
  store.policySave = new Promise((_resolve, reject) => { rejectSave = reject; });
  const next = renderPerm(() => ConnectPermissions(props));
  byType(next, 'SwitchRow')[0].props.onValueChange(false);
  await wake();
  const getSheet = () => byType(render(() => CatalogScreen({ route: { params: {} }, navigation: nav } as any)), 'BottomSheet')[0];
  const saving = getSheet();
  assert.equal(button(saving, '完了')!.props.disabled, true);
  saving.props.onClose();
  props.onOpenDetail();
  assert.equal(getSheet().props.visible, true);
  assert.equal(store.navCalls.length, 0);
  rejectSave(Error('revision conflict'));
  await wake();
  const rolledBack = renderPerm(() => ConnectPermissions(props));
  assert.equal(byType(rolledBack, 'SwitchRow')[0].props.value, true);
  const failed = getSheet();
  const failure = byType(failed, 'Notice').find((e) => e.props.text === 'revision conflict');
  assert.ok(failure && !byType(failed, 'ScrollView').some((el) => collect(el).includes(failure)), 'failure stays visible outside the scroll area');
  assert.equal(button(failed, '完了')!.props.disabled, true);
  failed.props.onClose();
  props.onOpenDetail();
  assert.equal(getSheet().props.visible, true);
  assert.equal(store.navCalls.length, 0);
  failure.props.onAction();
  assert.equal(button(getSheet(), '完了')!.props.disabled, false);
  store.policySave = null;
  // read-only when the policy has no member layer: switch is disabled and no write occurs
  store.remotePolicy = remote({ connected: true, data: policyData('notion', [], null) });
  store.apiCalls.length = 0;
  const renderRo = renderer();
  renderRo(() => ConnectPermissions(props));
  const roTree = renderRo(() => ConnectPermissions(props));
  assert.ok(byType(roTree, 'SwitchRow').every((s) => s.props.disabled === true), 'read-only policy disables switches');
  assert.ok(hasText(roTree, 'この接続先では、許可する操作を変えられません。'));
  // offline catalog: cached list stays, cards disabled, offline notice shown
  store.flow = flowIdle();
  store.apps = remote({ connected: false, data: { available: true, items: [notion] } });
  const renderOffline = renderer();
  const offTree = renderOffline(() => CatalogScreen({ route: { params: {} }, navigation: nav } as any));
  assert.ok(byType(offTree, 'Notice').some((e) => e.props.tone === 'offline'));
  assert.ok(byType(offTree, 'Tap').every((e) => e.props.disabled === true), 'connect cards disabled offline');
  store.apps = remote({ connected: true });
}

// ---------------------------------------------------------------- 4. AppDetail: account sheet order + reconnect options
{
  store.navCalls.length = 0; store.flowStarts.length = 0; store.apiCalls.length = 0; store.stepUps.length = 0;
  store.flow = flowIdle();
  store.authorized = true;
  store.apps = remote({ connected: true, data: { available: true, items: [app('gmail', 'Gmail', 'connected')] } });
  const account = { connection_id: 'c1', connector: 'gmail', status: 'active', label: 'me@example.com', alias: 'work', active: true, created_at: '', updated_at: '' };
  store.remoteAccounts = remote({ connected: true, data: [account] });
  store.remoteTools = remote({ connected: true, data: { tools: [tool('read', '読む')] } });
  store.remotePolicy = remote({ connected: true, data: policyData('gmail', []) });
  const render = renderer();
  let tree = render(() => AppDetailScreen({ route: { params: { slug: 'gmail' } }, navigation: nav } as any));
  const page = byType(tree, 'MockPage')[0];
  assert.equal(page.props.title, 'Gmail');
  assert.equal(page.props.backLabel, '連携に戻る');
  assert.ok(!hasText(tree, '利用できるエージェント'), 'no fabricated agent assignment');
  assert.equal(byType(tree, 'SwitchRow').length, 1, 'tools use the shared SwitchRow');
  const row = byType(tree, 'PressableRow').find((e) => String(e.props.accessibilityLabel ?? '').startsWith('work'));
  assert.ok(row, 'account row');
  row!.props.onPress();
  tree = render(() => AppDetailScreen({ route: { params: { slug: 'gmail' } }, navigation: nav } as any));
  const sheet = byType(tree, 'BottomSheet').find((e) => e.props.visible)!;
  assert.equal(sheet.props.title, 'work');
  const ordered = collect(sheet.props.children);
  const indexOf = (pred: (e: El) => boolean) => ordered.findIndex(pred);
  const editAt = indexOf((e) => e.type === 'Field' && e.props.label === '呼び名');
  const saveAt = indexOf((e) => e.type === 'MainButton' && e.props.label === '保存');
  const reAt = indexOf((e) => e.type === 'PressableRow' && String(e.props.accessibilityLabel ?? '').includes('再サインイン'));
  const rmAt = indexOf((e) => e.type === 'PressableRow' && String(e.props.accessibilityLabel ?? '').includes('を外す'));
  assert.ok(editAt >= 0 && editAt < saveAt && saveAt < reAt && reAt < rmAt, 'edit → save → re-sign-in → remove order');
  assert.ok(!hasText(sheet, '利用できるエージェント'));
  // rename saves with the gateway
  const alias = collect(sheet).find((e) => e.type === 'Field' && e.props.label === '呼び名')!;
  alias.props.onChangeText('home');
  tree = render(() => AppDetailScreen({ route: { params: { slug: 'gmail' } }, navigation: nav } as any));
  const save = button(tree, '保存')!;
  await save.props.onPress();
  await wake();
  const rename = store.apiCalls.find((c) => c.name === 'renameAccount');
  assert.ok(rename);
  assert.deepEqual(rename!.args.slice(1), ['c1', 'home', 'default']);
  // re-sign-in opens the reconnect connect sheet naming the account id
  const reRow = byType(tree, 'PressableRow').find((e) => String(e.props.accessibilityLabel ?? '').includes('再サインイン'))!;
  reRow.props.onPress();
  tree = render(() => AppDetailScreen({ route: { params: { slug: 'gmail' } }, navigation: nav } as any));
  const connectSheet = byType(tree, 'BottomSheet').find((e) => e.props.visible)!;
  assert.match(connectSheet.props.title, /再サインイン/);
  const go = button(connectSheet, 'ブラウザで続ける')!;
  await go.props.onPress();
  await wake();
  assert.deepEqual(store.flowStarts.at(-1), ['gmail', { reconnect: true, address: { connectionId: 'c1' } }]);
  // offline shows cached content + notice
  store.apps = remote({ connected: false, data: { available: true, items: [app('gmail', 'Gmail', 'connected')] } });
  const renderOffline = renderer();
  const offTree = renderOffline(() => AppDetailScreen({ route: { params: { slug: 'gmail' } }, navigation: nav } as any));
  assert.ok(byType(offTree, 'Notice').some((e) => e.props.tone === 'offline'));
  assert.ok(hasText(offTree, 'work'), 'cached account remains visible');
  store.apps = remote({ connected: true });
}

// ---------------------------------------------------------------- 5. McpAdd: fixed bottom 追加, offline, step-up, secret clearing
{
  store.navCalls.length = 0; store.apiCalls.length = 0; store.stepUps.length = 0;
  store.authorized = false;
  store.auth = { ...store.auth, state: 'offline' };
  store.addBehavior = null;
  const render = renderer();
  let tree = render(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  const addAction = (t: any) => {
    const footer = collect(t).find((e) => e.props?.right?.props?.label === '追加');
    assert.ok(footer, 'add action sits in the fixed bottom footer');
    return footer!.props.right.props;
  };
  assert.ok(collect(tree).some((e) => e.props?.title === 'MCP サーバーを追加'), 'PageHead keeps the title');
  assert.ok(byType(tree, 'ScrollView').length === 1, 'the form scrolls under PageHead → PageSlab');
  assert.ok(button(tree, '追加をやめる'), '× stays at the upper left');
  assert.equal(addAction(tree).label, '追加', 'add action sits on the bottom bar');
  assert.equal(addAction(tree).disabled, true);
  assert.ok(byType(tree, 'Notice').some((e) => e.props.tone === 'offline'));
  store.auth = { ...store.auth, state: 'connected' };
  tree = render(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  assert.equal(addAction(tree).disabled, true, 'invalid form disables 追加');
  const nameField = collect(tree).find((e) => e.type === 'Field' && e.props.label === '名前')!;
  const urlField = collect(tree).find((e) => e.type === 'Field' && e.props.label === 'アドレス')!;
  nameField.props.onChangeText('tools');
  urlField.props.onChangeText('https://example.com/mcp');
  tree = render(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  assert.equal(addAction(tree).disabled, false);
  await addAction(tree).onPress();
  await wake();
  assert.equal(store.apiCalls.length, 0, 'step-up refusal blocks the add');
  assert.ok(store.stepUps.includes('MCP サーバーを追加する'));
  store.authorized = true;
  store.addBehavior = async () => { throw { code: 4090 }; };
  await addAction(tree).onPress();
  await wake();
  tree = render(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  assert.ok(hasText(tree, '同じ名前のサーバーがあります'));
  const addName = collect(tree).find((e) => e.type === 'Field' && e.props.label === '名前')!;
  addName.props.onChangeText('other');
  tree = render(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  store.addBehavior = async (_c: any, draft: any) => ({ name: draft.name });
  await addAction(tree).onPress();
  await wake();
  const addCalls = store.apiCalls.filter((c) => c.name === 'addMcpServer');
  assert.equal(addCalls.length, 2, 'the refused duplicate and the accepted retry both reached the gateway');
  const addCall = addCalls.at(-1);
  assert.deepEqual(addCall!.args.slice(1), [{ name: 'other', url: 'https://example.com/mcp', auth: undefined, apiKey: undefined }, 'research']);
  assert.deepEqual(store.navCalls.at(-1), ['replace', 'McpDetail', { name: 'other', profile: 'research' }]);
  // API key mode is a secure field and the typed key is cleared after a successful add
  const renderKey = renderer();
  store.apiCalls.length = 0; store.navCalls.length = 0;
  let keyTree = renderKey(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  const authKey = byType(keyTree, 'PressableRow').find((e) => String(e.props.accessibilityLabel ?? '').startsWith('API キー、'))!;
  authKey.props.onPress();
  keyTree = renderKey(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  const keyField = collect(keyTree).find((e) => e.type === 'Field' && e.props.label === 'API キー')!;
  assert.equal(keyField.props.secureTextEntry, true);
  assert.equal(keyField.props.autoComplete, 'off');
  assert.equal(keyField.props.textContentType, 'none');
  collect(keyTree).find((e) => e.type === 'Field' && e.props.label === '名前')!.props.onChangeText('keyed');
  collect(keyTree).find((e) => e.type === 'Field' && e.props.label === 'アドレス')!.props.onChangeText('https://k.example/mcp');
  keyField.props.onChangeText('sk-secret-value');
  keyTree = renderKey(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  await addAction(keyTree).onPress();
  await wake();
  const keyAdd = store.apiCalls.find((c) => c.name === 'addMcpServer');
  assert.equal(keyAdd!.args[1].apiKey, 'sk-secret-value');
  keyTree = renderKey(() => McpAddScreen({ route: { params: { profile: 'research' } }, navigation: nav } as any));
  const cleared = collect(keyTree).find((e) => e.type === 'Field' && e.props.label === 'API キー')!;
  assert.equal(cleared.props.value, '', 'the API key is cleared once the add succeeds');
}

// ---------------------------------------------------------------- 6. McpDetail: state-dependent bottom action, offline, key sheet
{
  store.navCalls.length = 0; store.apiCalls.length = 0; store.stepUps.length = 0; store.authorized = true;
  store.auth = { state: 'connected', demo: false, runtime: null, profiles: [] };
  // OAuth server needing sign-in → サインイン
  store.mcp = remote({ connected: true, data: {
    servers: [mcpServer('shopping', { auth: 'oauth', oauth_tokens_present: false, url: 'https://shop.example/mcp' })],
    runtime: { shopping: runtimeRow('shopping', 'configured', { needs_auth: true }) },
  } });
  let render = renderer();
  let tree = render(() => renderDetail('shopping'));
  let page = byType(tree, 'MockPage')[0];
  assert.equal(page.props.title, 'shopping');
  assert.equal(page.props.act.label, 'サインイン');
  assert.ok(!hasText(tree, '利用できるエージェント'), 'no fabricated agent assignment');
  // press サインイン → waiting + paste field in the same page; cancel returns
  store.oauthPromise = new Promise(() => {});
  await page.props.act.onPress();
  await wake();
  tree = render(() => renderDetail('shopping'));
  page = byType(tree, 'MockPage')[0];
  assert.equal(page.props.act, null, 'bottom bar hides while the paste step has its own actions');
  const pasteField = collect(tree).find((e) => e.type === 'Field' && String(e.props.label).includes('ページのアドレスを貼り付け'));
  assert.ok(pasteField, 'paste fallback field stays available');
  assert.equal(store.apiCalls.some((c) => c.name === 'runMcpOauth'), true);
  const cancel = button(tree, 'キャンセル')!;
  cancel.props.onPress();
  tree = render(() => renderDetail('shopping'));
  assert.equal(byType(tree, 'MockPage')[0].props.act.label, 'サインイン');
  store.oauthPromise = null;

  // API-key server that failed → API キーを設定 (+ a backup test action)
  store.apiCalls.length = 0;
  store.mcp = remote({ connected: true, data: {
    servers: [mcpServer('greenhouse', { auth: 'header', env: ['GREENHOUSE_TOKEN'], url: 'https://gh.example/mcp' })],
    runtime: { greenhouse: runtimeRow('greenhouse', 'failed') },
  } });
  render = renderer();
  tree = render(() => renderDetail('greenhouse'));
  page = byType(tree, 'MockPage')[0];
  assert.equal(page.props.act.label, 'API キーを設定');
  assert.ok(collect(tree).some((e) => e.type === 'RowPill' && e.props.label === 'テスト'), 'test stays reachable from the key state');
  page.props.act.onPress();
  tree = render(() => renderDetail('greenhouse'));
  const keySheet = byType(tree, 'KeyboardSheet')[0];
  assert.equal(keySheet.props.visible, true);
  const keyField = collect(keySheet).find((e) => e.type === 'Field' && (e.props.label === '新しいキー' || e.props.label === 'キー'))!;
  assert.equal(keyField.props.secureTextEntry, true);
  assert.equal(keyField.props.autoComplete, 'off');
  keyField.props.onChangeText('sk-mcp-secret');
  tree = render(() => renderDetail('greenhouse'));
  const save = button(byType(tree, 'KeyboardSheet')[0], '保存')!;
  await save.props.onPress();
  await wake();
  const keyCall = store.apiCalls.find((c) => c.name === 'setMcpApiKey');
  assert.ok(keyCall);
  assert.deepEqual(keyCall!.args.slice(1, 3), ['greenhouse', 'sk-mcp-secret']);
  assert.ok(store.stepUps.includes('MCP サーバーの API キーを保存する'));
  tree = render(() => renderDetail('greenhouse'));
  assert.equal(byType(tree, 'KeyboardSheet')[0].props.visible, false, 'sheet closes after save');
  assert.equal(byType(tree, 'MockPage')[0].props.act.label, '接続をテスト', 'after saving, the primary action moves to test');

  // Connected plain server → 接続をテスト; offline keeps cached data and disables it
  store.mcp = remote({ connected: true, data: {
    servers: [mcpServer('telescope', { transport: 'stdio', command: 'npx', args: ['-y', '@moon/telescope-mcp'], auth: 'none', url: null, env: [] })],
    runtime: { telescope: runtimeRow('telescope', 'connected') },
  } });
  store.testResult = { ok: true, tools: [], oauth_needed: false };
  store.apiCalls.length = 0;
  render = renderer();
  tree = render(() => renderDetail('telescope'));
  page = byType(tree, 'MockPage')[0];
  assert.equal(page.props.act.label, '接続をテスト');
  // The automatic fetch on open reuses the gateway's live-tools cache (refresh false).
  const autoTest = store.apiCalls.filter((c) => c.name === 'testMcpServer').at(-1);
  assert.ok(autoTest, 'connected detail auto-tests once on open');
  assert.deepEqual(autoTest!.args.slice(1), ['telescope', 'default', false]);
  // The explicit bottom action bypasses the cache (refresh true).
  page.props.act.onPress();
  await wake();
  const manualTest = store.apiCalls.filter((c) => c.name === 'testMcpServer').at(-1);
  assert.deepEqual(manualTest!.args.slice(1), ['telescope', 'default', true]);
  tree = render(() => renderDetail('telescope'));
  page = byType(tree, 'MockPage')[0];
  assert.equal(page.props.act.label, '接続をテスト');
  // A probe failure's 再試行 is also an explicit test.
  store.apiCalls.length = 0;
  store.mcp = remote({ connected: true, data: {
    servers: [mcpServer('telescope', { transport: 'stdio', command: 'npx', args: ['-y', '@moon/telescope-mcp'], auth: 'none', url: null, env: [] })],
    runtime: { telescope: runtimeRow('telescope', 'failed') },
  } });
  let rejectTest!: (reason: Error) => void;
  store.testResult = new Promise((_res, reject) => { rejectTest = reject; });
  render = renderer();
  tree = render(() => renderDetail('telescope'));
  page = byType(tree, 'MockPage')[0];
  page.props.act.onPress();
  await wake();
  rejectTest(Error('probe failed'));
  await wake();
  tree = render(() => renderDetail('telescope'));
  const retryNotice = byType(tree, 'Notice').find((e) => e.props.action === '再試行');
  assert.ok(retryNotice, 'probe failure exposes 再試行');
  retryNotice!.props.onAction();
  const retryCall = store.apiCalls.filter((c) => c.name === 'testMcpServer').at(-1);
  assert.equal(retryCall!.args[3], true, '再試行 also refreshes');
  store.testResult = { ok: true, tools: [], oauth_needed: false };
  store.mcp = remote({ connected: false, data: {
    servers: [mcpServer('telescope', { transport: 'stdio', command: 'npx', args: ['-y', '@moon/telescope-mcp'], auth: 'none', url: null, env: [] })],
    runtime: { telescope: runtimeRow('telescope', 'connected') },
  } });
  render = renderer();
  tree = render(() => renderDetail('telescope'));
  page = byType(tree, 'MockPage')[0];
  assert.equal(page.props.act.label, '接続をテスト');
  assert.equal(page.props.act.disabled, true, 'offline disables the primary action');
  assert.ok(byType(tree, 'Notice').some((e) => e.props.tone === 'offline'));
  assert.ok(hasText(tree, 'telescope'), 'cached server stays visible offline');
}

// ---------------------------------------------------------------- 7. 120 Hz / MockPage / parity source guards
{
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const files = ['ConnectorsScreen', 'CatalogScreen', 'AppDetailScreen', 'McpAddScreen', 'McpDetailScreen']
    .map((name) => [`../src/features/connectors/${name}.tsx`, read(`../src/features/connectors/${name}.tsx`)] as const);
  for (const [path, source] of files) {
    if (path.endsWith('McpAddScreen.tsx')) {
      assert.doesNotMatch(source, /MockPage/, 'MCP add keeps its own fixed footer');
    } else {
      assert.match(source, /MockPage/, `${path} uses the shared MockPage`);
    }
    assert.doesNotMatch(source, /onScroll\s*=/, `${path} adds no JS scroll handler (120 Hz)`);
    assert.doesNotMatch(source, /ScreenHeader/, `${path} no longer uses the old ScreenHeader`);
  }
  const [connectors, catalog, appDetail, mcpAdd, mcpDetail] = files.map(([, source]) => source);
  assert.doesNotMatch(connectors, /UnlockSheet/, 'Connectors no longer opens the unlock sheet inline');
  assert.match(connectors, /navigate\('Managers'/, 'manager actions go to the existing Managers screen');
  assert.match(catalog, /ConnectPermissions/, 'Catalog continues into the real permissions step');
  assert.match(mcpAdd, /label="追加"/, 'MCP add has the fixed 追加 action');
  assert.match(mcpAdd, /BottomActionBar/, 'MCP add fixes 追加 in BottomActionBar');
  assert.match(mcpAdd, /PrimaryButton/, 'MCP add uses the shared PrimaryButton');
  assert.doesNotMatch(mcpAdd, /HeaderAction/, 'MCP add no longer puts 追加 in the header');
  assert.match(mcpDetail, /label: 'サインイン'/, 'MCP detail has サインイン');
  assert.match(mcpDetail, /label: 'API キーを設定'/, 'MCP detail has API キーを設定');
  assert.match(mcpDetail, /onPress: \(\) => runTest\(true\),\s+disabled: !mcp.connected \|\| busy/);
  assert.match(mcpDetail, /runTest\(false\);/, 'initial tool fetch passes refresh false');
  assert.match(mcpDetail, /testMcpServer\(client, name, p, refresh\)/);
  assert.match(mcpDetail, /label: '接続をテスト'/, 'MCP detail has 接続をテスト');
  assert.ok(appDetail.indexOf('再サインイン') < appDetail.indexOf('このアカウントを外す'), 'account sheet keeps its order');
  for (const [path, source] of [[files[0][0], connectors], [files[1][0], catalog], [files[3][0], mcpAdd], [files[4][0], mcpDetail]] as const) {
    assert.match(source, /TEST_PROFILE_ONLY/, `${path} keeps test-mode handling`);
  }
  assert.match(connectors, /テスト中:/, 'Connectors keeps the test-mode note');
  assert.match(catalog, /テスト中:/, 'Catalog keeps the test-mode note');
  assert.match(mcpAdd, /テスト中:/, 'MCP add keeps the test-mode note');
}

console.log('test-parity3-connectors: all assertions passed');
