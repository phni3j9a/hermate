// bun poc/test-offline-screens.ts — render the empty branches and exercise their actions without native views.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const noop = () => {};
const zero = () => 0;
let focus: () => void;
const slots: any[] = [];
let cursor = 0;
function useState(initial: any) {
  const i = cursor++;
  if (!(i in slots)) slots[i] = initial;
  return [slots[i], (value: any) => { slots[i] = value; }];
}
const react = await import('react');
mock.module('@react-navigation/native', () => ({
  useIsFocused: () => true, useFocusEffect: (fn: typeof focus) => { focus = fn; }, StackActions: { popTo: (name: string) => ({ type: 'POP_TO', payload: { name } }) },
}));
const { InHub } = await import('../src/navigation/hub-mode');
let inHub = false;
mock.module('react', () => ({
  ...react, useContext: (ctx: any) => ctx === InHub ? inHub : [false, noop], useState, useRef: (current: any) => useState({ current })[0], useEffect: noop,
  useCallback: (fn: Function) => fn, useMemo: (fn: Function) => fn(),
}));
mock.module('react-native', () => ({
  useWindowDimensions: () => ({ width: 393, fontScale: 1 }), Animated: {}, Easing: {}, StyleSheet: {}, AccessibilityInfo: {}, View: noop, ScrollView: noop, RefreshControl: noop,
  Text: noop, TextInput: noop, FlatList: noop, KeyboardAvoidingView: noop,
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
mock.module('react-native-reanimated', () => ({ interpolateColor: noop, useAnimatedStyle: noop, useSharedValue: (value: unknown) => ({ value }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), TABULAR_NUMS: {}, fontStyle: noop }));
mock.module('../src/components', () => ({
  Card: noop, FieldNote: noop, SegmentedControl: noop, Separator: noop,
  EmptyState: noop, BotFace: noop, FloatingPopover: noop, HeaderCircleButton: noop, HeaderBack: noop, SectionLabel: noop,
  PillButton: noop, PrimaryButton: noop, PressableRow: noop, ScreenHeader: noop, Spinner: noop, Tap: noop,
  TAB_ROW: 0, setTabAttention: noop, useDockFoot: zero, useDockPad: zero, useHeaderPad: zero, useKeyboardHeight: zero, useReducedMotion: noop,
  PeekFace: noop, PeekPage: noop, agentPalette: () => ({}), faceOf: noop, usePeekSize: zero,
}));
const snap = { state: 'offline', profiles: [] };
let reconnects = 0, failProfiles = false, failGroups = true;
const client = {
  onEvent: () => noop,
  reconnect: async () => { reconnects++; },
  refreshProfiles: async () => {
    if (failProfiles) throw Error('timeout');
    snap.profiles = [];
  },
};
mock.module('../src/hermes/client-context', () => ({ useAuthState: () => snap, useHermesClient: () => client }));
mock.module('../src/features/groups/group-parts', () => ({
  GroupIcon: noop, RoomRow: noop, useGroups: () => ({ list: async () => {
    if (failGroups) throw Error('timeout');
    return [];
  } }),
}));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: noop }));
mock.module('../src/features/bots/AgentStage', () => ({ AgentStage: noop, StageWords: noop }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: noop }));
mock.module('../src/features/bots/BotMenuSheet', () => ({ BotMenuSheet: noop }));
mock.module('../src/features/bots/QuickSendDock', () => ({ QuickSendDock: noop }));
mock.module('../src/features/bots/bots-store', () => ({
  useBotsLocal: () => ({ folders: [], seen: {} }), useRosterStatus: () => ({}), updateBotsLocal: noop,
}));
mock.module('../src/features/notifications/use-inbox', () => ({ useInbox: () => ({ items: [], approvals: [] }) }));
const { BotsScreen } = await import('../src/features/bots/BotsScreen');
function bots() {
  cursor = 0;
  const [page, menu] = BotsScreen({} as any).props.children;
  const { props } = page.props.children;
  // the words under the stage (a title, a line and one action), or the spinner while loading
  const [heading, , action] = Array.isArray(props.children) ? props.children : [];
  const title = heading?.props.children;
  if (title !== 'Agent はまだありません') {
    assert(!menu && !page.props.header(), 'no create menu until both lists have loaded');
  } else assert.equal(page.props.header().props.right.props.children.props.label, 'Agent またはグループを作成');
  return { title, action: action?.props, loading: props.accessibilityLabel, mood: page.props.stage().props.mood };
}
// The same offline state in the Hub must still offer a way back, without the create menu.
inHub = true;
let backs = 0;
const hubHeader = BotsScreen({ navigation: { dispatch: (a: any) => { assert.equal(a.payload.name, 'HubHome'); backs++; } } } as any).props.children[0].props.header();
assert.equal(hubHeader.props.left.props.label, 'Hub に戻る');
assert.equal(hubHeader.props.right, undefined);
hubHeader.props.left.props.onPress();
assert.equal(backs, 1);
inHub = false;
let view = bots();
assert.equal(view.title, 'Agent 一覧を表示できません');
assert.equal(view.mood, 'asleep');
assert.equal(view.action.label, '再接続');
view.action.onPress();
assert.equal(reconnects, 1);
snap.state = 'connected';
assert.equal(bots().loading, 'Agent 一覧を読み込んでいます');
focus!();
await Bun.sleep(0);
view = bots();
assert.equal(view.title, 'Agent 一覧を読み込めませんでした');
assert.equal(view.action.label, '再読み込み');
failGroups = false;
failProfiles = true;
view.action.onPress();
await Bun.sleep(0);
view = bots();
assert.equal(view.title, 'Agent 一覧を読み込めませんでした');
failProfiles = false;
view.action.onPress();
await Bun.sleep(0);
view = bots();
assert.equal(view.title, 'Agent はまだありません');
assert.equal(view.action.label, 'Agent を作成');

// MCP manual setup needs no initial read. A valid draft survives reconnect and requires step-up before writing.
slots.length = 0;
snap.state = 'offline';
focus = noop;
let authorized = false, reads = 0;
const writes: unknown[] = [], routes: unknown[] = [];
Object.assign(client, {
  // Count instead of throwing: useRemote would swallow a throw.
  readRpc: async () => { reads++; return {}; },
  writeRpc: async (method: string, params: unknown) => {
    writes.push([method, params]);
    if (writes.length === 1) throw { code: 4090 };
    return { name: 'saved' };
  },
});
mock.module('../src/features/connectors/icons', () => ({ Icon: noop }));
mock.module('../src/features/connectors/parts', () => ({ Field: noop, HeaderAction: noop, Note: noop, Notice: noop, Radio: noop }));
mock.module('../src/features/lock/use-step-up', () => ({ useStepUp: () => async () => authorized }));
const { McpAddScreen } = await import('../src/features/connectors/McpAddScreen');
function mcpAdd() {
  cursor = 0;
  const navigation = { replace: (...args: unknown[]) => routes.push(args) };
  const [scroll, header] = McpAddScreen({ navigation, route: { params: { profile: 'research' } } } as any).props.children;
  const [notices, name, , , form] = scroll.props.children;
  return { notices: notices?.props.children, name: name.props, url: form.props.children[0].props.children.props, add: header.props.right.props };
}
const setup = mcpAdd();
assert.equal(setup.notices[0].props.tone, 'offline');
assert.equal(setup.add.label, '追加');
assert.equal(setup.name.label, '名前');
assert.equal(setup.url.label, 'URL');
setup.name.onChangeText('tools');
setup.url.onChangeText('https://example.com/mcp');
assert.equal(mcpAdd().add.disabled, true);
snap.state = 'connected';
assert.equal(mcpAdd().add.disabled, false);
focus();
await Bun.sleep(0);
assert.equal(reads, 0, 'MCP setup should not read from the gateway');
await mcpAdd().add.onPress();
assert.deepEqual(writes, []);
authorized = true;
await mcpAdd().add.onPress();
assert.equal(mcpAdd().notices[1].props.text, '同じ名前のサーバーがあります');
assert.deepEqual(routes, []);
mcpAdd().name.onChangeText('other');
await mcpAdd().add.onPress();
assert.deepEqual(writes[1], ['mcp.servers.add', { name: 'other', profile: 'research', config: { url: 'https://example.com/mcp' } }]);
assert.deepEqual(routes, [['McpDetail', { name: 'saved', profile: 'research' }]]);
console.log('test-offline-screens: all assertions passed');
