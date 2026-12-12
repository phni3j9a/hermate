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
mock.module('react', () => ({
  ...react, useState, useRef: (current: any) => useState({ current })[0], useEffect: noop,
  useCallback: (fn: Function) => fn, useMemo: (fn: Function) => fn(),
}));
mock.module('react-native', () => ({
  Animated: {}, Easing: {}, StyleSheet: {}, AccessibilityInfo: {}, View: noop, ScrollView: noop, RefreshControl: noop,
  Text: noop, TextInput: noop, FlatList: noop,
}));
mock.module('@react-navigation/native', () => ({ useFocusEffect: (fn: typeof focus) => { focus = fn; } }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), TABULAR_NUMS: {}, fontStyle: noop }));
mock.module('../src/components', () => ({
  EmptyState: noop, BotFace: noop, FloatingPopover: noop, HeaderCircleButton: noop, HeaderBack: noop, SectionLabel: noop,
  PillButton: noop, PrimaryButton: noop, PressableRow: noop, ScreenHeader: noop, Spinner: noop, Tap: noop,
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
  useBotsLocal: () => ({ folders: [], seen: {} }), useRosterStatus: () => ({}), updateBotsLocal: noop,
}));
mock.module('../src/features/notifications/use-inbox', () => ({ useInbox: () => ({ items: [], approvals: [] }) }));
const { BotsScreen } = await import('../src/features/bots/BotsScreen');
function bots() {
  cursor = 0;
  const [scroll, header] = BotsScreen({} as any).props.children;
  const state = scroll.props.children.props;
  if (state.title !== 'Bot はまだありません') assert(!header, 'no create menu until both lists have loaded');
  return state;
}
let view = bots();
assert.equal(view.icon, 'cloud-off');
assert.equal(view.children.props.label, '再接続');
view.children.props.onPress();
assert.equal(reconnects, 1);
snap.state = 'connected';
assert.equal(bots().accessibilityLabel, 'Bot 一覧を読み込んでいます');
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
assert.equal(view.title, 'Bot はまだありません');
assert.equal(view.children.props.label, 'Bot を作成');

const search = { connected: false, query: '資料', results: [], recent: [], error: '', retry: noop };
mock.module('../src/features/chat/hooks/useChatSearch', () => ({ useChatSearch: () => search }));
mock.module('../src/features/chat/parts', () => ({ ChatIcon: noop, NoteCard: noop }));
const { ChatSearchScreen } = await import('../src/features/chat/ChatSearchScreen');
const result = () => ChatSearchScreen({} as any).props.children[0].props.ListEmptyComponent.props;
assert.match(result().body, /サーバーにつながると/);
assert.equal(result().children.props.label, '再接続');
search.connected = true;
for (const error of ['Not connected', 'Network request failed', 'Timeout']) {
  search.error = error;
  assert.doesNotMatch(result().body, /言葉|言い方/);
  assert.equal(result().children.props.label, '再試行');
  assert.equal(result().children.props.onPress, search.retry);
}
search.error = '';
assert.match(result().body, /短い言葉/);
console.log('test-offline-screens: all assertions passed');
