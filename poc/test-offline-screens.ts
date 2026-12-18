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
  useFocusEffect: (fn: typeof focus) => { focus = fn; }, StackActions: { popTo: (name: string) => ({ type: 'POP_TO', payload: { name } }) },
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
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), TABULAR_NUMS: {}, fontStyle: noop, mix: noop }));
mock.module('../src/components', () => ({
  Card: noop, FieldNote: noop, SegmentedControl: noop, Separator: noop,
  EmptyState: noop, BotFace: noop, FloatingPopover: noop, HeaderCircleButton: noop, HeaderBack: noop, SectionLabel: noop,
  PillButton: noop, PrimaryButton: noop, PressableRow: noop, ScreenHeader: noop, Spinner: noop, StatusDot: noop, Tap: noop,
  TAB_ROW: 0, setTabAttention: noop, useDockFoot: zero, useDockPad: zero, useHeaderPad: zero, useKeyboardHeight: zero, useReducedMotion: noop,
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
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: noop }));
mock.module('../src/features/bots/BotMenuSheet', () => ({ BotMenuSheet: noop }));
mock.module('../src/features/bots/QuickSendDock', () => ({ QuickSendDock: noop }));
mock.module('../src/features/bots/bots-store', () => ({
  useBotsLocal: () => ({ folders: [], seen: {}, collapsed: {} }), useRosterStatus: () => ({}), useHomeSideChats: () => ({}),
  refreshHomeSideChats: async () => {}, updateBotsLocal: noop,
}));
mock.module('../src/features/notifications/use-inbox', () => ({ useInbox: () => ({ items: [], approvals: [] }) }));
const { BotsScreen } = await import('../src/features/bots/BotsScreen');
function bots() {
  cursor = 0;
  const [scroll, header] = BotsScreen({} as any).props.children;
  const state = scroll.props.children.props;
  if (state.title !== 'Agent はまだありません') assert(!header, 'no create menu until both lists have loaded');
  return state;
}
// The same offline state in the Hub must still offer a way back, without the create menu.
inHub = true;
let backs = 0;
const hubHeader = BotsScreen({ navigation: { dispatch: (a: any) => { assert.equal(a.payload.name, 'HubHome'); backs++; } } } as any).props.children[1];
assert.equal(hubHeader.props.left.props.label, 'Hub に戻る');
assert.equal(hubHeader.props.right, undefined);
hubHeader.props.left.props.onPress();
assert.equal(backs, 1);
inHub = false;
let view = bots();
assert.equal(view.icon, 'cloud-off');
assert.equal(view.children.props.label, '再接続');
view.children.props.onPress();
assert.equal(reconnects, 1);
snap.state = 'connected';
assert.equal(bots().accessibilityLabel, 'Agent 一覧を読み込んでいます');
focus!();
await Bun.sleep(0);
view = bots();
assert.equal(view.icon, 'circle-alert');
assert.equal(view.children.props.label, '再読み込み');
failGroups = false;
failProfiles = true;
view.children.props.onPress();
await Bun.sleep(0);
view = bots();
assert.equal(view.icon, 'circle-alert');
failProfiles = false;
view.children.props.onPress();
await Bun.sleep(0);
view = bots();
assert.equal(view.title, 'Agent はまだありません');
assert.equal(view.children.props.label, 'Agent を作成');

// A missing or empty home snapshot adds no height. Cached rows keep their actions and accessible status.
const { SideChatTree } = await import('../src/features/bots/SideChatTree');
const taps: string[] = [];
const tree = { agent: 'ルナ', onOpen: (id: string) => taps.push(id), onSeeAll: () => taps.push('all') };
assert.equal(SideChatTree({ ...tree, chats: undefined }), null);
assert.equal(SideChatTree({ ...tree, chats: { rows: [], hasMore: false } }), null);
const rows = [
  { id: 'a', title: '星見会', running: true, unread: true },
  { id: 'b', title: '月面図書館', running: false, unread: false },
];
const labels = ['サイドチャット「星見会」を開く、未読あり、実行中', 'サイドチャット「月面図書館」を開く', 'ルナのサイドチャットをすべて見る'];
for (const [count, hasMore] of [[1, false], [2, false], [2, true]] as const) {
  const [chats, more] = SideChatTree({ ...tree, chats: { rows: rows.slice(0, count), hasMore } })!.props.children;
  const branches = more ? [...chats, more] : chats;
  assert.equal(branches.length, count + Number(hasMore));
  for (const [index, branch] of branches.entries()) {
    assert.equal(branch.props.last, index === branches.length - 1);
    const button = branch.type(branch.props).props.children[0].props;
    assert.equal(button.accessibilityRole, 'button');
    assert.equal(button.accessibilityLabel, labels[index]);
    button.onPress();
  }
}
assert.deepEqual(taps, ['a', 'a', 'b', 'a', 'b', 'all']);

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
