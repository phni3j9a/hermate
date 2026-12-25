// bun poc/test-parity3-chat.ts — Parity 3 chat sheets without native views:
// ContextSheet's independent モデル / 思考の深さ rows, ToolDetail's summary-before-input/output order,
// the 添付 bottom sheet (entries + limit note), and ModelMenu's 思考の深さ pills above the model list.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const noop = () => {};
const theme = {
  dark: false, bg: '#fff', bg0: '#fff', surface: '#fff', fill: '#eee', fill2: '#eee', line: '#ddd', fg: '#111', fg2: '#555',
  inv: '#111', invfg: '#fff', invfg2: '#ccc', warn: '#c33', red: '#c33', red_t: '#fee', green: '#393', yellow: '#cc3',
  blue: '#07c', cyan: '#099', magenta: '#a26', codebg: '#f4f4f4', badge: '#ccf', elev: {}, elev2: {}, elevSoft: {}, scrim: '#000',
  warnbg: '#fee', warnfg: '#c33', blue_t: '#def',
};

// ---------------------------------------------------------------- tiny React hook harness
const react = await import('react');
let current: { slots: any[]; cursor: number } | null = null;
function withComponent<T>(fn: (props: any) => T, props: any): T {
  const prev = current;
  current = { slots: [], cursor: 0 };
  try { return fn(props); } finally { current = prev; }
}
mock.module('react', () => ({
  ...react,
  useState(initial: any) {
    const ctx = current!;
    const i = ctx.cursor++;
    if (!(i in ctx.slots)) ctx.slots[i] = typeof initial === 'function' ? initial() : initial;
    const set = (v: any) => { ctx.slots[i] = typeof v === 'function' ? v(ctx.slots[i]) : v; };
    return [ctx.slots[i], set];
  },
  useRef(initial: any) {
    const ctx = current!;
    const i = ctx.cursor++;
    if (!(i in ctx.slots)) ctx.slots[i] = { current: initial };
    return ctx.slots[i];
  },
  useEffect(fn: () => any) {
    const ctx = current!;
    const i = ctx.cursor++;
    if (!(i in ctx.slots)) {
      ctx.slots[i] = true;
      const cleanup = fn();
      if (typeof cleanup === 'function') ctx.slots[i] = cleanup;
    }
  },
  useMemo(fn: () => any) { return fn(); },
  useCallback(fn: () => any) { return fn; },
  useSyncExternalStore(_: any, read: () => any) { return read(); },
}));

mock.module('react-native', () => ({
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', Modal: 'Modal', Image: 'Image', Alert: { alert: noop },
  useWindowDimensions: () => ({ width: 390, height: 844 }), StyleSheet: { absoluteFill: {} },
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
mock.module('react-native-reanimated', () => ({
  default: { View: 'AnimatedView' },
  LinearTransition: { springify: () => ({ damping: () => ({}) }) },
  useAnimatedStyle: () => ({}), withSpring: (v: unknown) => v,
}));
mock.module('lucide-react-native/icons/download', () => ({ default: 'Download' }));
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {}, agentColor: (c: string) => c,
  THEMES: { dark: theme }, FONT: {}, SPRING: {},
}));
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', BottomSheet: 'BottomSheet', PressableRow: 'PressableRow', PrimaryButton: 'PrimaryButton',
  SecondaryButton: 'SecondaryButton', Spinner: 'Spinner', CopyButton: 'CopyButton', Tap: 'Tap', PillRow: 'PillRow',
  AppSwitch: 'AppSwitch', FloatingPopover: 'FloatingPopover', BrandMark: 'BrandMark', MockPage: 'MockPage',
  ConfirmDialog: 'ConfirmDialog', PillButton: 'PillButton', TextField: 'TextField',
}));
mock.module('../src/components/motion', () => ({ SPRING_SNAPPY: {} }));
mock.module('../src/features/rate-limits/UsageLimitsSection', () => ({ UsageLimitsSection: 'UsageLimitsSection' }));
mock.module('../src/features/chat/thread/Icon', () => ({ Icon: 'Icon' }));
mock.module('../src/features/chat/parts', () => ({
  ChatIcon: 'ChatIcon', PopRow: 'PopRow', RoundRow: 'RoundRow', StarToggle: 'StarToggle', useSettled: (loading: boolean) => !loading,
}));
mock.module('../src/features/artifacts/files', () => ({ saveLocal: async () => {} }));
const menuOptions = {
  providers: [{
    slug: 'moon', name: '月面モデル', authenticated: true, is_current: true, models: ['luna-mini', 'luna-pro'],
    capabilities: { 'luna-mini': { reasoning: true, can_disable_reasoning: true } },
  }],
  model: 'luna-mini', provider: 'moon',
};
mock.module('../src/features/chat/hooks/useModelOptions', () => ({
  useModelOptions: () => ({ ...menuOptions, ready: true, loading: false, error: null, refresh: async () => {}, refreshAfterBotSave: async () => [] }),
}));
mock.module('../src/storage/prefs-store', () => ({
  usePrefs: () => ({ favoriteModels: [], hiddenModels: [], hiddenProviders: [] }),
  isFavoriteModel: () => false,
}));
mock.module('../src/features/chat/default-model', () => ({ saveDefaultModel: async () => ({ ok: true }) }));
mock.module('../src/features/chat/ModelControlsCard', () => ({ ModelControlsCard: 'ModelControlsCard' }));
mock.module('../src/features/chat/thread/ChatBanner', () => ({ InlineNotice: 'InlineNotice' }));
const fakeWrites: [string, any][] = [];
const fakeClient = {
  async readRpc(method: string, params: any) {
    if (method === 'config.get') return { value: params.key === 'reasoning' ? 'medium' : null };
    if (method === 'model.options') return menuOptions;
    throw Error('unexpected read ' + method);
  },
  async writeRpc(method: string, params: any) {
    fakeWrites.push([method, params]);
    if (method === 'config.set') return {};
    throw Error('unexpected write ' + method);
  },
  async refreshProfiles() { return []; },
  async requestHttp() { throw Error('No HTTP session'); },
  async requestJson() { throw Error('No HTTP session'); },
};
mock.module('../src/hermes/client-context', () => ({
  useAuthState: () => ({ state: 'connected', demo: false, devAttach: false }),
  useHermesClient: () => fakeClient,
  useProfiles: () => [{ name: 'luna', path: 'luna', display_name: 'ルナ' }],
}));

const { ContextSheet } = await import('../src/features/chat/thread/ContextSheet');
const { ToolDetailSheet } = await import('../src/features/chat/thread/ToolDetailSheet');
const { AttachMenu } = await import('../src/features/chat/thread/Attachments');
const { ModelMenu } = await import('../src/features/chat/ModelMenu');
const { ModelPickerScreen } = await import('../src/features/chat/ModelPickerScreen');
const { liveBotSession } = await import('../src/features/bots/use-bot');
const { modelEfforts } = await import('../src/features/chat/logic/effort');
const { effortLabels, toHermesEffort } = await import('../src/features/chat/logic/api');

// ---------------------------------------------------------------- render / tree helpers
function render(node: any): any {
  if (Array.isArray(node)) return node.map(render);
  if (node == null || typeof node !== 'object' || !('props' in node)) return node;
  if (typeof node.type === 'function') return render(withComponent(node.type, node.props));
  const children = node.props?.children !== undefined ? render(node.props.children) : undefined;
  return children === node.props?.children ? node : { ...node, props: { ...node.props, children } };
}
function mount(comp: Function, props: any): any {
  return render(withComponent(comp, props));
}
/** Persistent top-level hook slots, for a screen whose effect settles after its first render. */
function persistentMount(comp: (props: any) => any, props: any) {
  const ctx = { slots: [] as any[], cursor: 0 };
  const draw = () => {
    const prev = current;
    current = ctx;
    ctx.cursor = 0;
    let out: any;
    try { out = comp(props); } finally { current = prev; }
    return render(out);
  };
  return { draw, ctx };
}
function walk(node: any, out: any[] = []): any[] {
  if (Array.isArray(node)) { for (const n of node) walk(n, out); return out; }
  if (!node || typeof node !== 'object' || !('props' in node)) return out;
  out.push(node);
  walk(node.props.children, out);
  return out;
}
function texts(tree: any): string[] {
  const out: string[] = [];
  const visit = (n: any) => {
    if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return; }
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    if (n && typeof n === 'object' && 'props' in n) visit(n.props.children);
  };
  visit(tree);
  return out;
}
const byType = (tree: any, type: string) => walk(tree).filter((n) => n.type === type);
const textOf = (tree: any, value: string) => walk(tree).find((n) => n.type === 'Text' && n.props.children === value);

// ---------------------------------------------------------------- ContextSheet: モデル + 思考の深さ are separate rows
{
  let modelPresses = 0, reasoningPresses = 0;
  const tree = mount(ContextSheet, {
    visible: true, onClose: noop, usage: null, limits: { providers: [] }, sessionId: 's1', running: false,
    offline: false, compacting: false, onCompact: async () => true, breakdown: null, loading: false,
    title: '会話', subtitle: 'ルナ', model: 'luna-mini', reasoning: '中',
    onChangeModel: () => { modelPresses++; }, onChangeReasoning: () => { reasoningPresses++; },
  });
  const rows = byType(tree, 'PressableRow');
  const modelRow = rows.find((r) => r.props.accessibilityLabel?.startsWith('モデル、'));
  const reasoningRow = rows.find((r) => r.props.accessibilityLabel?.startsWith('思考の深さ、'));
  assert.ok(modelRow, 'model row rendered');
  assert.ok(reasoningRow, '思考の深さ row rendered independently');
  assert.equal(reasoningRow.props.accessibilityLabel, '思考の深さ、中。タップで思考の深さを変更');
  const labels = rows.map((r) => r.props.accessibilityLabel ?? '');
  assert.ok(labels.indexOf(modelRow.props.accessibilityLabel) < labels.indexOf(reasoningRow.props.accessibilityLabel), 'model row above 思考の深さ');
  assert.equal(reasoningRow.props.accessibilityRole, 'button');
  reasoningRow.props.onPress();
  assert.deepEqual([modelPresses, reasoningPresses], [0, 1], 'tapping 思考の深さ never changes the model');
  modelRow.props.onPress();
  assert.deepEqual([modelPresses, reasoningPresses], [1, 1]);
  // without a callback the row is shown read-only (no chevron/action)
  const readOnly = mount(ContextSheet, {
    visible: true, onClose: noop, usage: null, limits: { providers: [] }, sessionId: 's1', running: false,
    offline: true, compacting: false, onCompact: async () => true, breakdown: null, loading: false,
    title: '会話', subtitle: 'ルナ', model: 'luna-mini', reasoning: '中',
  });
  const ro = byType(readOnly, 'PressableRow').find((r) => r.props.accessibilityLabel?.startsWith('思考の深さ、'));
  assert.ok(ro, 'read-only 思考の深さ row still shown');
  assert.equal(ro.props.accessibilityState.disabled, true);
  assert.equal(ro.props.onPress, undefined);
}

// ---------------------------------------------------------------- ToolDetailSheet: 状態・開始・所要時間 before 入力・出力
{
  const tool = {
    toolId: 't1', name: 'terminal', args: { command: 'ls -la' }, output: 'file-a\nfile-b', preview: '',
    status: 'error', exitCode: 1, startedAt: new Date(2026, 0, 1, 9, 36, 12).getTime(), endedAt: new Date(2026, 0, 1, 9, 36, 13).getTime(),
    progress: '',
  };
  const tree = mount(ToolDetailSheet, { tool, onClose: noop });
  const all = texts(tree);
  const at = (s: string) => all.indexOf(s);
  for (const label of ['状態', '開始', '所要時間', '入力', '出力']) assert.ok(at(label) >= 0, `${label} shown`);
  assert.ok(at('状態') < at('入力') && at('開始') < at('入力') && at('所要時間') < at('入力'), 'summary before 入力');
  assert.ok(at('入力') < at('出力'), '入力 before 出力');
  assert.equal(all[at('状態') + 1], '失敗 · 終了コード 1');
  assert.equal(all[at('開始') + 1], '09:36:12');
  assert.equal(all[at('所要時間') + 1], '1.0 秒');
  assert.ok(all.includes('ls -la'), 'command input kept');
  assert.ok(all.includes('file-a\nfile-b'), 'output kept');
  // stored tool without timing: only the state line, still before 入力 / 出力
  const stored = mount(ToolDetailSheet, {
    tool: { toolId: 't2', name: 'search_files', args: {}, output: '', preview: '保存された入力', status: 'done', exitCode: null, startedAt: null, endedAt: null, progress: '' },
    onClose: noop,
  });
  const storedTexts = texts(stored);
  assert.ok(storedTexts.indexOf('状態') < storedTexts.indexOf('入力'));
  assert.equal(storedTexts.includes('開始'), false);
  assert.equal(storedTexts.includes('所要時間'), false);
}

// ---------------------------------------------------------------- AttachMenu: bottom sheet entries + limit note
{
  const events: string[] = [];
  const tree = mount(AttachMenu, {
    visible: true, bottom: 80, onClose: () => events.push('close'),
    onPick: (src: string) => events.push('pick:' + src), onCommand: () => events.push('command'),
  });
  const sheet = byType(tree, 'BottomSheet')[0];
  assert.equal(sheet.props.title, '添付');
  assert.ok(texts(tree).some((t) => t === '1回に10件、1件あたり画像は25MB、ファイルは16MBまで'), 'limit note shown');
  const labels = byType(tree, 'PressableRow').map((r) => r.props.accessibilityLabel);
  assert.deepEqual(labels, ['写真を選ぶ', 'カメラで撮る', 'ファイルを選ぶ', 'コマンドを使う']);
  const rows = byType(tree, 'PressableRow');
  rows[2].props.onPress();
  rows[3].props.onPress();
  assert.deepEqual(events, ['close', 'pick:file', 'close', 'command']);
  // group chats pass no onCommand: the command row disappears
  const group = mount(AttachMenu, { visible: true, bottom: 80, onClose: noop, onPick: noop });
  assert.ok(texts(group).includes('1回に8件、1件12MB、合計25MBまで'));
  assert.deepEqual(byType(group, 'PressableRow').map((r) => r.props.accessibilityLabel), ['写真を選ぶ', 'カメラで撮る', 'ファイルを選ぶ']);
}

// ---------------------------------------------------------------- ModelMenu: 思考の深さ pills above the model list
{
  const picked: [string, string, string][] = [];
  const tree = mount(ModelMenu, {
    visible: true, onClose: () => picked.push(['close', '', '']), value: { model: 'luna-mini', provider: 'moon', reasoning: 'medium' },
    onPickModel: (model: string, provider: string) => picked.push(['model', model, provider]),
    onPickReasoning: (level: string) => picked.push(['reasoning', level, '']),
  });
  const pill = byType(tree, 'PillRow')[0];
  assert.ok(pill, 'PillRow drawn in the quick menu');
  assert.equal(pill.props.label, '思考の深さ');
  const allowed = modelEfforts(menuOptions as never, 'luna-mini', 'moon');
  assert.deepEqual(pill.props.options.map((o: any) => o.label), allowed.map((l) => effortLabels[toHermesEffort(l)]));
  assert.equal(pill.props.value, 'medium');
  pill.props.onChange('high');
  assert.deepEqual(picked.at(-1), ['reasoning', 'high', '']);
  const all = texts(tree);
  assert.ok(all.indexOf('思考の深さ') < all.indexOf('月面モデル'), '思考の深さ before the model rows');
  const modelRow = byType(tree, 'RoundRow').find((r) => r.props.accessibilityLabel?.startsWith('luna-pro'));
  assert.ok(modelRow);
  modelRow.props.onPress();
  assert.deepEqual(picked.at(-2), ['model', 'luna-pro', 'moon']);
  assert.deepEqual(picked.at(-1), ['close', '', '']);
}

// ---------------------------------------------------------------- ModelPicker: one MockPage paper + PillRow 思考の深さ
{
  const picker = persistentMount(ModelPickerScreen, {
    navigation: { goBack: noop, navigate: noop },
    route: { params: { scope: 'bot', profile: 'luna' } },
  });
  picker.draw();
  await Bun.sleep(0);
  const tree = picker.draw();
  const page = byType(tree, 'MockPage')[0];
  assert.ok(page, 'picker lays out inside one MockPage paper');
  assert.equal(page.props.title, 'モデル');
  const pill = byType(tree, 'PillRow')[0];
  assert.ok(pill, '思考の深さ drawn as horizontal PillRow');
  assert.equal(pill.props.label, '思考の深さ');
  assert.equal(pill.props.value, 'medium');
  const allowed = modelEfforts(menuOptions as never, 'luna-mini', 'moon');
  assert.deepEqual(pill.props.options.map((o: any) => [o.value, o.label]),
    allowed.map((l) => [l, effortLabels[toHermesEffort(l)]]));
  assert.ok(byType(tree, 'TextField').length >= 1, 'search field rendered in the same paper');
  assert.ok(byType(tree, 'PressableRow').some((r) => r.props.accessibilityRole === 'radio' && r.props.accessibilityLabel?.includes('luna-mini')),
    'flat model rows rendered in the same paper');
  // Changing 思考の深さ writes only reasoning, never the model.
  liveBotSession.set('luna', 's-live');
  fakeWrites.length = 0;
  pill.props.onChange('high');
  await Bun.sleep(0);
  const after = picker.draw();
  assert.equal(byType(after, 'PillRow')[0].props.value, 'high');
  assert.deepEqual(fakeWrites, [['config.set', { key: 'reasoning', value: 'high', scope: 'global', profile: 'luna', session_id: 's-live' }]]);
}

console.log('parity3 chat: ContextSheet 思考の深さ, ToolDetail order, AttachMenu sheet, ModelMenu pills and ModelPicker paper passed');
