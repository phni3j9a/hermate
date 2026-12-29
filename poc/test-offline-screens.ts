// bun poc/test-offline-screens.ts — render the empty branches and exercise their actions without native views.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const noop = () => {};
const zero = () => 0;
let focus: () => void, askFocus: () => () => void;
const slots: any[] = [];
let cursor = 0;
function useState(initial: any) {
  const i = cursor++;
  if (!(i in slots)) slots[i] = initial;
  return [slots[i], (value: any) => { slots[i] = value; }];
}
const react = await import('react');
mock.module('@react-navigation/native', () => ({
  useIsFocused: () => true,
  useFocusEffect: (fn: typeof focus) => { askFocus = focus as typeof askFocus; focus = fn; }, StackActions: { popTo: (name: string) => ({ type: 'POP_TO', payload: { name } }) },
}));
mock.module('react', () => ({
  ...react, useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useContext: () => [false, noop], useState, useRef: (current: any) => useState({ current })[0], useEffect: noop,
  useCallback: (fn: Function) => fn, useMemo: (fn: Function) => fn(),
}));
mock.module('react-native', () => ({
  AppState: { currentState: 'active' }, useWindowDimensions: () => ({ width: 393, fontScale: 1 }), Animated: {}, Easing: {}, StyleSheet: { absoluteFill: {} }, AccessibilityInfo: {},
  View: noop, ScrollView: noop, RefreshControl: noop, Text: noop, TextInput: noop, FlatList: noop, KeyboardAvoidingView: noop, Keyboard: { dismiss: noop }, BackHandler: { addEventListener: () => ({ remove: noop }) },
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ left: 0, right: 0, bottom: 0 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), TABULAR_NUMS: {}, fontStyle: noop }));
mock.module('../src/components', () => ({
  AppIcon: noop, BottomSheet: noop, Card: noop, FieldNote: noop, SegmentedControl: noop, Separator: noop,
  EmptyState: noop, BotFace: noop, FloatingPopover: noop, HeaderCircleButton: noop, HeaderBack: noop, SectionLabel: noop,
  PillButton: noop, PrimaryButton: noop, PressableRow: noop, ScreenHeader: noop, Spinner: noop, Tap: noop,
  TAB_ROW: 0, useDockFoot: zero, useDockPad: zero, useHeaderPad: zero, useKeyboardHeight: zero, useReducedMotion: noop,
}));
const snap = { state: 'offline', profiles: [] as any[] };
let reconnects = 0, failProfiles = false, failGroups = true;
let groupRooms: any[] = [], groupEvents: any[] = [], groupDriver: any = null, rosterStatus: any = {}, waitingItems: any[] = [], inboxState: any = { items: [], approvals: [] };
let botsLocal: any = { folders: [], seen: {}, sessionSeen: {}, collapsed: {} };
const client = {
  getSnapshot: () => snap,
  onEvent: () => noop,
  reconnect: async () => { reconnects++; },
  refreshProfiles: async () => {
    if (failProfiles) throw Error('timeout');
    snap.profiles = [];
  },
};
mock.module('../src/hermes/client-context', () => ({ useAuthState: () => snap, useHermesClient: () => client, useProfiles: () => snap.profiles }));
mock.module('../src/features/agent-world/react', () => ({ TeamView: noop, useAgentWorld: () => ({ world: { mates: [] }, invalidate: noop }) }));
const confirmed = mock(() => {});
mock.module('../src/features/notifications/first-push-offer', () => ({ noteFirstRealSend: confirmed }));
const attempts: { text: string; id: string }[] = [];
const feedback: string[] = [];
mock.module('../src/features/groups/group-parts', () => ({
  FaceCluster: noop, GroupIcon: noop, SheetRow: noop, RoomRow: noop, useGroups: () => ({
    send: async (_: unknown, text: string, id: string) => {
      attempts.push({ text, id });
      if (attempts.length === 1) throw Error('send failed');
    },
    list: async () => { if (failGroups) throw Error('timeout'); return groupRooms; },
    state: async () => ({ driver_status: groupDriver }),
    log: async () => ({ events: groupEvents, latest_seq: 0, has_more: false, cursor: 0 }),
  }),
}));
mock.module('../src/features/bots/FirstAskTip', () => ({ FirstAskTip: 'FirstAskTip' }));
mock.module('../src/features/notifications/FirstPushOffer', () => ({ FirstPushOfferHost: 'FirstPushOfferHost' }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: noop }));
mock.module('../src/config/release', () => ({ pushEnabled: false }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: noop }));
mock.module('../src/features/bots/BotMenuSheet', () => ({ BotMenuSheet: noop }));
mock.module('../src/features/bots/bot-actions', () => ({ guardMessage: (e: unknown) => String(e), useBotActions: () => ({ saveMeta: async () => ({}) }) }));
mock.module('../src/features/bots/Toast', () => ({ useToast: () => ({ show: (m: string) => feedback.push(m), node: null }) }));
mock.module('../src/features/bots/bots-store', () => ({
  useBotsLocal: () => botsLocal, useRosterStatus: () => rosterStatus, updateBotsLocal: noop,
}));
mock.module('../src/features/notifications/use-waiting', () => ({ useWaiting: () => ({ items: waitingItems, inbox: inboxState, links: [] }) }));
let land: (() => void) | undefined;
mock.module('../src/features/agent-world/use-team-feed', () => ({
  useTeamFeed: () => ({
    start: (_id: string, _text: string, _point: unknown, _list: boolean, done: () => void) => { land = done; return true; },
    cancel: () => { const done = land; land = undefined; done?.(); },
    lookRef: { current: null }, node: null,
  }),
}));
const disk = new Map<string, string>();
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); },
} }));
const { getPrefs, updatePrefs } = await import('../src/storage/prefs-store');
const { BotsScreen } = await import('../src/features/bots/BotsScreen');

function collect(node: any, out: any[] = []): any[] {
  if (Array.isArray(node)) { for (const item of node) collect(item, out); return out; }
  if (!node || typeof node !== 'object' || !node.props) return out;
  out.push(node);
  for (const key of ['children', 'left', 'right', 'center', 'action', 'refreshControl']) {
    if (node.props[key] != null) collect(node.props[key], out);
  }
  return out;
}
function render(navigation: any = {}) {
  cursor = 0;
  return BotsScreen({ navigation } as any);
}
function byProps(tree: any, pred: (p: any) => boolean) {
  return props(tree).filter((p) => p && pred(p));
}
function props(tree: any) { return collect(tree).map((e) => e.props); }
function headerOf(tree: any) { return props(tree).find((p) => p && 'left' in p && 'right' in p); }
function teamOf(tree: any) { return props(tree).find((p) => p && 'rowTargets' in p); }
function headlineOf(tree: any) {
  return props(tree).find((p) => p && p.accessibilityRole === 'header' && typeof p.children === 'string')?.children;
}
function panelOf(tree: any, title: string) { return props(tree).find((p) => p && p.title === title); }

// Header: date on the left, 全体 / 一覧 and add on the right. What waits is the inbox slip's to say.
const initial = render();
const header = headerOf(initial);
assert.ok(header, 'header rendered');
assert.match(collect(header.left).map((e) => e.props?.children).filter((x) => typeof x === 'string').join(' '), /\d+月\d+日 [日月火水木金土]曜日/);
assert.ok(collect(header.right).some((e) => e.props?.label === 'エージェントまたはグループを作成'));
assert.ok(!collect(header.right).some((e) => /受信/.test(e.props?.label ?? '')));
/** The header's 全体 / 一覧, called as the person taps it. */
const viewSwitch = (tree: any) => collect(headerOf(tree).right).find((e) => 'onChange' in (e.props ?? {}))!.props;
assert.equal(viewSwitch(initial).value, 'body');
assert.equal(headlineOf(initial), '接続していません');
assert.equal(teamOf(initial).view, 'offline');
// The offline branch keeps the create menu available and shows the reconnect action.
const offlinePanel = panelOf(initial, '一覧を表示できません');
assert.ok(offlinePanel && offlinePanel.icon === 'cloud-off');
assert.equal(offlinePanel.action.props.label, '再接続');
offlinePanel.action.props.onPress();
assert.equal(reconnects, 1);
assert.ok(props(initial).some((p) => p?.label === 'エージェントを作成'));
assert.ok(props(initial).some((p) => p?.label === 'グループを作成'));

// Connected: loading -> error (groups) -> error (profiles) -> empty.
snap.state = 'connected';
const loadingTree = render();
assert.ok(props(loadingTree).some((p) => p?.accessibilityLabel === 'エージェントを読み込んでいます'));
assert.equal(headlineOf(loadingTree), '読み込んでいます');
assert.equal(teamOf(loadingTree).view, 'loading');
focus!();
await Bun.sleep(0);
let tree = render();
assert.equal(headlineOf(tree), '読み込めませんでした');
let panel = panelOf(tree, '一覧を表示できません');
assert.ok(panel && panel.icon === 'circle-alert');
assert.equal(panel.action.props.label, '再接続');
assert.equal(teamOf(tree).view, 'error');
failGroups = false;
failProfiles = true;
panel.action.props.onPress();
await Bun.sleep(0);
tree = render();
panel = panelOf(tree, '一覧を表示できません');
assert.ok(panel && panel.icon === 'circle-alert');
// Reconnect replaces profiles without going through the screen's retry handler.
snap.profiles = [];
assert.equal(teamOf(render()).view, 'empty');
failProfiles = false;
panel.action.props.onPress();
await Bun.sleep(0);
tree = render();
assert.equal(headlineOf(tree), 'エージェントがいません');
panel = panelOf(tree, '最初のエージェントを作成してください');
assert.ok(panel);
assert.equal(panel.action.props.label, 'エージェントを作成');
assert.equal(teamOf(tree).view, 'empty');


// Populated roster: TeamItem descriptors, list sections/rows, filters, badges and existing navigation.
const meta = (v: Record<string, unknown>) => ({ 'hermes-bots': v });
const profile = (name: string, m: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name, path: name, display_name: m.title || name, description: m.description || '',
  ui_meta: meta(m), ...extra,
});
const profiles = [
  profile('a', { title: 'アルファ', description: '案内役', pinned: true, sectionId: 'f1', sectionName: '仕事', color: '#E5C98B', outline: Array(48).fill(1) },
    { canonical_session: { id: 'main-a', resolved_id: 'main-a', message_count: 3, last_active: 300 } }),
  profile('b', { title: 'ベータ', hidden: true }, { canonical_session: { id: 'main-b', resolved_id: 'main-b', message_count: 1, last_active: 50 } }),
  profile('c', { title: 'チャーリー', sectionId: 'f1', sectionName: '仕事' },
    { canonical_session: { id: 'main-c', resolved_id: 'main-c', message_count: 2, last_active: 200 } }),
  profile('d', { title: 'デルタ' }, { canonical_session: { id: 'main-d', resolved_id: 'main-d', message_count: 1, last_active: 100 } }),
];
const teamRoom = {
  room_id: 'r1', name: 'グループ1', members: [
    { member_id: 'a', profile: 'a', display_name: 'アルファ', target: { kind: 'local' } },
    { member_id: 'c', profile: 'c', display_name: 'チャーリー', target: { kind: 'local' } },
  ], authority_gateway_id: 'gw', authority_epoch: 1, revision: 1, created_at: 1, updated_at: 1,
};
snap.profiles = profiles;
rosterStatus = {
  a: { attention: true, attentionText: '承認してよいですか？', attentionSessionId: 'side-a', running: false, lastReply: '**最新の返信**', lastActive: 300, sideActive: true },
  c: { running: false, lastReply: '新着の返信', lastActive: 200 },
  d: { lastReply: 'メモ', lastActive: 100 },
};
botsLocal = {
  folders: [{ id: 'f1', name: '仕事' }], seen: { a: { count: 1, at: 1 }, c: { count: 0, at: 1 }, d: { count: 1, at: 1 } },
  sessionSeen: {}, collapsed: {},
};
inboxState = { items: [{ session_id: 'res-1', unread: true }], approvals: [] };
groupRooms = [teamRoom];
groupDriver = { blocked: true, running: false, working: false, pending_actions: [{}] };
focus!();
await Bun.sleep(0);
const teamRoutes: any[] = [];
let focused = true;
const nav = { isFocused: () => focused, navigate: (...args: any[]) => teamRoutes.push(args), dispatch: noop };
let rich = render(nav);
let team = teamOf(rich);
assert.equal(team.view, 'ok');
const item = (id: string) => team.items.find((i: any) => i.id === id);
assert.equal(item('a').state, 'wait');
assert.equal(item('a').color, '#E5C98B');
assert.equal(item('a').darkColor, '#D9BC82');
assert.equal(item('a').outline.length, 48);
assert.equal(item('a').row.name, 'a');
assert.equal(item('a').meta.title, 'アルファ');
assert.equal(item('a').line, '承認してよいですか？');
assert.equal(item('a').away, false);
assert.equal(item('b').state, 'sleep');
assert.equal(item('b').line, '');
assert.equal(item('b').away, true);
assert.equal(item('c').state, 'news');
assert.equal(item('c').line, '新しい返信');
assert.equal(item('d').state, 'idle');
assert.equal(item('d').line, '');
assert.equal(item('group:r1').state, 'wait');
assert.equal(item('group:r1').line, '対応待ち');
assert.equal(item('group:r1').color, '#E2E4E9');
assert.equal(item('group:r1').darkColor, '#9AA1AF');
assert.deepEqual(item('group:r1').members, ['a', 'c']);
assert.equal(headlineOf(rich), 'アルファが待っています');
assert.equal(byProps(rich, (p) => typeof p.label === 'string' && p.label.startsWith('受信')).length, 0);

// A job tag does not confer ownership of a different profile's session.
inboxState.approvals = [
  { profile: 'a', bot: 'd', routine: true, sessionId: 'foreign' },
  { profile: 'c', bot: 'c', routine: false, sessionId: 'side-c' },
  { profile: 'c', bot: 'c', routine: false, sessionId: 'side-c-2' },
];
const waiting = render(nav);
teamOf(waiting).onOpen('d');
teamOf(waiting).onOpen('c');
assert.deepEqual(teamRoutes.splice(0), [
  ['BotChat', { profile: 'd' }],
  ['BotChat', { profile: 'c', sessionId: 'side-c' }],
]);
inboxState.approvals = [];

// A blocked task waits on the person without a conversation to open; an input only its conversation takes has one.
waitingItems = [
  { kind: 'task', id: 't:1', profile: 'd' }, { kind: 'task', id: 't:2' },
  { kind: 'input', id: 's:c:side', profile: 'c', sessionId: 'side' },
];
const owed = teamOf(render(nav));
assert.deepEqual([owed.items.find((i: any) => i.id === 'd')].map((i: any) => [i.owes, i.state, i.line]), [[true, 'idle', '対応待ち']]);
assert.deepEqual([owed.items.find((i: any) => i.id === 'c')].map((i: any) => [i.owes, i.state]), [[false, 'wait']]);
owed.onOpen('d');
owed.onOpen('c');
assert.deepEqual(teamRoutes.splice(0), [['BotChat', { profile: 'd' }], ['BotChat', { profile: 'c', sessionId: 'side' }]]);
waitingItems = [];

// Tap/long-press navigation: main, side chat for a waiting side chat, group, and the existing menus.
team.onOpen('a');
team.onOpen('d');
team.onOpen('group:r1');
assert.deepEqual(teamRoutes.splice(0), [
  ['BotChat', { profile: 'a', sessionId: 'side-a' }],
  ['BotChat', { profile: 'd' }],
  ['Group', { groupId: 'r1' }],
]);
team.onMenu('a');
rich = render(nav);
const botSheet = byProps(rich, (p) => p.profile === 'a' && 'onChat' in p)[0];
assert.equal(botSheet.visible, true);
botSheet.onDetail(); botSheet.onEdit(); botSheet.onComputer(); botSheet.onChat();
const navCalls = teamRoutes.splice(0);
assert.deepEqual(navCalls.slice(0, 3), [
  ['BotDetail', { profile: 'a' }], ['BotEdit', { profile: 'a' }], ['Computer', { profile: 'a' }],
]);
assert.equal(navCalls[3][0], 'BotChat');
assert.equal(navCalls[3][1].profile, 'a');
assert.equal(typeof navCalls[3][1].draftId, 'string');

// Hidden lists need no native rows or onLayout callbacks to prepare the handoff.
assert.equal(byProps(rich, (p) => typeof p.menuLabel === 'string').length, 0);
const body = collect(rich).find(e => Array.isArray(e.props.children) && e.props.children[0]?.props === teamOf(rich));
const layout = { nativeEvent: { layout: { x: 0, y: 135, width: 390, height: 500 } } };
body.props.onLayout(layout);
rich = render(nav);
const bounds = teamOf(rich).bounds;
body.props.onLayout(layout);
assert.equal(teamOf(render(nav)).bounds, bounds, 'unchanged bounds preserve identity');
viewSwitch(rich).onChange('list');
await Bun.sleep(0);
assert.equal(JSON.parse(disk.get('hermate.prefs.v1')!).teamView, 'list', 'the choice is remembered');
rich = render(nav);
assert.equal(viewSwitch(rich).value, 'list');
team = teamOf(rich);
assert.deepEqual([...team.rowTargets].map(([id, target]: any) => [id, target.y]),
  [['a', 144], ['c', 270], ['d', 396], ['group:r1', 522]], 'fixed heights include search and section headers');
const heads = byProps(rich, (p) => typeof p.title === 'string' && 'count' in p);
assert.deepEqual(heads.map((p) => [p.title, p.count, p.open]), [
  ['お気に入り', 1, true], ['仕事', 1, true], ['フォルダなし', 1, true], ['グループ', 1, true], ['非表示', 1, false],
]);
const listRows = byProps(rich, (p) => typeof p.menuLabel === 'string');
assert.deepEqual(listRows.map((p) => p.title), ['アルファ', 'チャーリー', 'デルタ', 'グループ1']);
const rowA = listRows[0], rowC = listRows[1], rowG = listRows[3];
assert.equal(rowA.tag, '案内役');
assert.equal(rowA.state, 'wait');
assert.equal(rowA.preview, '承認してよいですか？');
assert.equal(rowA.sideActive, true);
assert.ok(rowA.time);
assert.equal(rowC.state, 'news');
assert.equal(rowC.preview, '新着の返信');
assert.equal(rowG.tag, '2人');
assert.equal(rowG.state, 'wait');
assert.equal(rowG.preview, 'アルファ、チャーリー');

// Only the faces at work move in the list, and only while connected.
const moving = () => byProps(render(nav), (p) => typeof p.menuLabel === 'string').map((p) => !!p.avatar.props.running);
assert.deepEqual(moving(), [false, false, false, false]);
rosterStatus.d.running = true;
assert.deepEqual(moving(), [false, false, true, false]);
snap.state = 'offline';
assert.deepEqual(moving(), [false, false, false, false]);
snap.state = 'connected';
rosterStatus.d.running = false;
render(nav);

// The list keeps the latest message even when the face shows a different status or approval.
rosterStatus.d.running = true;
groupEvents = [{ kind: 'message.member', payload: { member_id: 'a', text: '**進めますか？**\n補足です' } }];
async function refreshRoom(driver: unknown) {
  groupDriver = driver;
  focus!();
  await Bun.sleep(0);
  rich = render(nav);
  team = teamOf(rich);
  return item('group:r1').line;
}
assert.equal(await refreshRoom({}), '');
assert.equal(item('d').line, '作業中');
assert.equal(item('d').doing, undefined);
rosterStatus.d.running = false;
assert.equal(await refreshRoom({ running: true }), '作業中');
assert.equal(await refreshRoom({ blocked: true }), '進めますか？');
const attempt = { member_id: 'c', task_id: 'task', execution_generation: 1 };
assert.equal(await refreshRoom({ pending_actions: [{ ...attempt, kind: 'retry' }, { ...attempt, kind: 'discard' }] }), '対応待ち');
assert.equal(await refreshRoom({ pending_actions: [{
  ...attempt, kind: 'approval', request_id: 'q',
  approval: { choices: ['once', 'deny'], description: '予定の登録を許可しますか？詳細' },
}] }), '予定の登録を許可しますか？');
assert.equal(byProps(rich, (p) => p.title === 'グループ1')[0].preview, 'アルファ: 進めますか？ 補足です');
const pills = byProps(rich, (p) => p.accessibilityRole === 'radio' && typeof p.accessibilityLabel === 'string');
assert.deepEqual(pills.map((p) => p.accessibilityLabel), ['すべて', 'お気に入り', '仕事', 'グループ']);
// Filter to a folder: pinned member + other folder member stay, other agents/groups are away.
pills[2].onPress();
rich = render(nav);
team = teamOf(rich);
assert.equal(team.items.find((i: any) => i.id === 'a').away, false);
assert.equal(team.items.find((i: any) => i.id === 'c').away, false);
assert.equal(team.items.find((i: any) => i.id === 'd').away, true);
assert.equal(team.items.find((i: any) => i.id === 'group:r1').away, true);
const folderHeads = byProps(rich, (p) => typeof p.title === 'string' && 'count' in p);
assert.deepEqual(folderHeads.map((p) => [p.title, p.count]), [['仕事', 2]]);
// Expand hidden and restore via its row (tap-only).
rich = render(nav);
const allPill = byProps(rich, (p) => p.accessibilityLabel === 'すべて' && typeof p.onPress === 'function')[0];
allPill.onPress();
rich = render(nav);
const hiddenFold = byProps(rich, (p) => p.title === '非表示' && 'count' in p)[0];
hiddenFold.onPress();
rich = render(nav);
const hiddenRow = byProps(rich, (p) => p.bot && typeof p.onRestore === 'function')[0];
assert.equal(hiddenRow.bot.name, 'ベータ');
assert.equal(typeof hiddenRow.onRestore, 'function');
// Group long-press / … opens the existing group actions.
team = teamOf(rich);
team.onMenu('group:r1');
rich = render(nav);
const groupSheet = byProps(rich, (p) => p.room && typeof p.onDetail === 'function' && typeof p.onOpen === 'function')[0];
assert.equal(groupSheet.visible, true);
assert.equal(groupSheet.room.name, 'グループ1');
groupSheet.onOpen();
assert.deepEqual(teamRoutes.splice(0), [['Group', { groupId: 'r1' }]]);

// Blurring during a group feed hands it off once, then restores a failed request with its retry id.
const { requestAsk, isAskOpen } = await import('../src/features/bots/ask-store');
requestAsk();
const blurAsk = askFocus!();
const askDock = () => byProps(render(nav), (p) => p.onSubmit && 'recipientName' in p)[0];
teamOf(render(nav)).onOpen('group:r1');
// in the list the rows become the recipients, one of them picked
const asked = byProps(render(nav), (p) => 'avatar' in p && 'on' in p);
assert.deepEqual(asked.map((p) => [p.name, p.on]), [['アルファ', false], ['チャーリー', false], ['デルタ', false], ['グループ1', true]]);
assert.equal(viewSwitch(render(nav)).disabled, true);
askDock().onChangeText('チームに依頼');
const send = askDock().onSubmit;
send(); send();
assert.equal(attempts.length, 0);
focused = false;
blurAsk();
assert.equal(attempts.length, 1);
assert.equal(isAskOpen(), false);
await Bun.sleep(0);
focused = true;
askFocus!();
assert.equal(isAskOpen(), true);
assert.match(feedback.at(-1)!, /send failed/);
assert.equal(confirmed.mock.calls.length, 0, 'failed group sends must not claim the push offer');
assert.equal(askDock().value, 'チームに依頼');
assert.equal(askDock().busy, false);
askDock().onSubmit();
askDock().onClose(); // back during the retry flight, then a successful RPC
await Bun.sleep(0);
assert.equal(attempts.length, 2);
assert.equal(confirmed.mock.calls.length, 1, 'the successful group retry claims the offer');
assert.deepEqual(attempts[1], attempts[0]);
assert.equal(isAskOpen(), false);
assert.deepEqual(teamRoutes.splice(0), [['Group', { groupId: 'r1' }]]);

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
mock.module('../src/features/connectors/parts', () => ({ Field: noop, HeaderAction: noop, Note: noop, Notice: noop, PageHead: noop, PageSlab: noop, Radio: noop }));
mock.module('../src/features/lock/use-step-up', () => ({ useStepUp: () => async () => authorized }));
const { McpAddScreen } = await import('../src/features/connectors/McpAddScreen');
function mcpAdd() {
  cursor = 0;
  const navigation = { replace: (...args: unknown[]) => routes.push(args) };
  const [scroll, header] = McpAddScreen({ navigation, route: { params: { profile: 'research' } } } as any).props.children;
  const [notices, name, , , form] = scroll.props.children[1].props.children;
  return { notices: notices?.props.children, name: name.props, url: form.props.children[0].props.children.props, add: header.props.right.props };
}
const setup = mcpAdd();
assert.equal(setup.notices[0].props.tone, 'offline');
assert.equal(setup.add.label, '追加');
assert.equal(setup.name.label, '名前');
assert.equal(setup.url.label, 'アドレス');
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
