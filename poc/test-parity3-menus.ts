// bun poc/test-parity3-menus.ts — #259 menu parity: Bot/group long-press menus, shared bottom sheet and rename
// sheet for chat rows, BotDetailMenu share row, group local prefs and confirmed disband wiring, and the
// conversation-list menu order. Drives the real BotMenuSheet / BotsScreen components with mocked native views.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';

const noop = () => {};
const zero = () => 0;
let focus: (() => void) | undefined;
const react = await import('react');
mock.module('@react-navigation/native', () => ({
  useIsFocused: () => true,
  useFocusEffect: (fn: () => void) => { focus = fn; }, StackActions: { popTo: (name: string) => ({ type: 'POP_TO', payload: { name } }) },
}));
const { InHub } = await import('../src/navigation/hub-mode');
const inHub = false;
const slots: any[] = [];
let cursor = 0;
function useState(initial: any) {
  const i = cursor++;
  if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
  return [slots[i], (value: any) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
}
mock.module('react', () => ({
  ...react, useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useState, useRef: (current: any) => useState({ current })[0],
  useContext: (ctx: any) => ctx === InHub ? inHub : [false, noop],
  useEffect: noop, useCallback: (fn: Function) => fn, useMemo: (fn: Function) => fn(),
}));
mock.module('react-native', () => ({
  AppState: { currentState: 'active' }, useWindowDimensions: () => ({ width: 393, height: 852, fontScale: 1 }),
  Animated: { View: noop, Value: class {} }, Easing: {}, StyleSheet: { absoluteFill: {}, create: (s: any) => s },
  AccessibilityInfo: {}, View: noop, ScrollView: noop, RefreshControl: noop, Text: noop, TextInput: noop, FlatList: noop,
  KeyboardAvoidingView: noop, Keyboard: { dismiss: noop }, Modal: noop, Pressable: noop,
  BackHandler: { addEventListener: () => ({ remove: noop }) },
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ left: 0, right: 0, bottom: 0, top: 0 }) }));
const theme = new Proxy({}, { get: (_t, key) => key === 'elev2' ? {} : key === 'badge' ? '#00f' : '#111' });
const feedback: string[] = [];
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme }), TABULAR_NUMS: {}, fontStyle: () => ({}), agentSurface: () => '#fff',
}));
mock.module('../src/features/lock/lock-store', () => ({ useLockCovered: () => false }));
mock.module('../src/components', () => ({
  AppIcon: noop, BottomSheet: noop, Card: noop, FieldNote: noop, SegmentedControl: noop, Separator: noop,
  EmptyState: noop, BotFace: noop, FloatingPopover: noop, HeaderCircleButton: noop, HeaderBack: noop, SectionLabel: noop,
  PillButton: noop, PrimaryButton: noop, PressableRow: noop, ScreenHeader: noop, Spinner: noop, Tap: noop,
  CopyButton: 'CopyButton', SecondaryButton: noop, TAB_ROW: 0, setTabAttention: noop, useDockFoot: zero, useDockPad: zero, useHeaderPad: zero,
  useKeyboardHeight: zero, useReducedMotion: noop,
  usePresence: (visible: boolean) => ({ mounted: visible, progress: { interpolate: () => 0 } }),
}));

const metaKey = 'hermes-bots';
const profileRow = (name: string, m: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  name, path: name, display_name: m.title || name, description: m.description || '',
  ui_meta: { [metaKey]: m }, ...extra,
});
const profileA = profileRow('a', { title: 'アルファ', description: '案内役', sectionId: 'f1', sectionName: '仕事', color: '#E5C98B', outline: Array(48).fill(1) },
  { canonical_session: { id: 'main-a', resolved_id: 'main-a', message_count: 3, last_active: 300 } });
const profileC = profileRow('c', { title: 'チャーリー' }, { canonical_session: { id: 'main-c', resolved_id: 'main-c', message_count: 2, last_active: 200 } });
const snap: { state: string; profiles: any[]; origin?: string; username?: string } = {
  state: 'offline', profiles: [], origin: 'https://gateway.example', username: 'u',
};
const botActionCalls = { saveMeta: [] as [string, any][], duplicateBot: [] as string[], deleteBot: [] as string[] };
let deleteOutcome: any;
mock.module('../src/features/bots/bot-actions', () => ({
  guardMessage: (e: unknown) => e instanceof Error ? e.message : String(e),
  useBotActions: () => ({
    saveMeta: async (profile: string, patch: any) => { botActionCalls.saveMeta.push([profile, patch]); return patch; },
    duplicateBot: async (profile: string) => { botActionCalls.duplicateBot.push(profile); return profile + '-2'; },
    deleteBot: async (profile: string) => { botActionCalls.deleteBot.push(profile); return deleteOutcome; },
  }),
}));
mock.module('../src/features/bots/Toast', () => ({
  useToast: () => ({ show: (m: string) => feedback.push(m), node: null }),
}));
let botsLocal: any = { v: 1, folders: [{ id: 'f1', name: '仕事' }], notify: {}, seen: {}, sessionSeen: {}, collapsed: {}, recent: [] };
mock.module('../src/features/bots/bots-store', () => ({
  useBotsLocal: () => botsLocal,
  updateBotsLocal: async (fn?: (s: any) => any) => { if (fn) botsLocal = fn(botsLocal); return botsLocal; },
  useRosterStatus: () => ({}),
}));
mock.module('../src/features/bots/FirstAskTip', () => ({ FirstAskTip: 'FirstAskTip' }));
mock.module('../src/features/notifications/FirstPushOffer', () => ({ FirstPushOfferHost: 'FirstPushOfferHost' }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: noop }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: noop }));
mock.module('../src/config/release', () => ({ pushEnabled: false }));
mock.module('../src/hermes/client-context', () => ({
  useAuthState: () => snap, useHermesClient: () => client, useProfiles: () => snap.profiles,
}));
let groupRooms: any[] = [];
const groupCalls = { list: 0, disband: [] as any[] };
let disbandError: Error | null = null;
const groupApi = {
  send: async () => ({}),
  list: async () => { groupCalls.list++; return groupRooms; },
  state: async () => ({ driver_status: null }),
  log: async () => ({ events: [], latest_seq: 0, has_more: false, cursor: 0 }),
  disband: async (room: any) => {
    groupCalls.disband.push(room);
    if (disbandError) throw disbandError;
    groupRooms = groupRooms.filter((r) => r.room_id !== room.room_id);
  },
};
mock.module('../src/features/groups/group-parts', () => ({
  FaceCluster: noop, GroupIcon: noop, SheetRow: noop, RoomRow: noop, useGroups: () => groupApi,
}));
mock.module('../src/features/agent-world/react', () => ({
  TeamView: noop, useAgentWorld: () => ({ world: { mates: [] }, invalidate: noop }),
}));
mock.module('../src/features/agent-world/use-team-feed', () => ({
  useTeamFeed: () => ({
    start: () => true, cancel: noop, lookRef: { current: null }, node: null,
  }),
}));
mock.module('../src/features/notifications/use-inbox', () => ({ useInbox: () => ({ items: [], approvals: [] }) }));
const client = {
  getSnapshot: () => snap,
  onEvent: () => noop,
  reconnect: async () => {},
  refreshProfiles: async () => snap.profiles,
};
const {
  ActionMenuSheet, BotDetailMenu, BotMenuSheet, ConfirmActionSheet, DeleteBotDialog, FolderPicker,
  MenuRow, ProfileDeletePendingDialog, RenameSheet, Sheet,
} = await import('../src/features/bots/BotMenuSheet');
const { BotsScreen, GroupMenuSheet } = await import('../src/features/bots/BotsScreen');
const { EMPTY_LOCAL, parseLocal, setGroupPref } = await import('../src/hermes/bots/local-state') as any;
const { buildListSections, roomMatchesFilter } = await import('../src/features/bots/team-model');
const { threadMenuActions } = await import('../src/features/bots/sidebar-logic');

function collect(node: any, out: any[] = []): any[] {
  if (Array.isArray(node)) { for (const item of node) collect(item, out); return out; }
  if (!node || typeof node !== 'object' || !node.props) return out;
  out.push(node);
  for (const key of ['children', 'left', 'right', 'center', 'action', 'refreshControl']) {
    if (node.props[key] != null) collect(node.props[key], out);
  }
  return out;
}
function props(tree: any) { return collect(tree).map((e) => e.props); }
function byType(tree: any, type: any) { return collect(tree).filter((e) => e.type === type).map((e) => e.props); }
function reset(fresh = true) { if (fresh) slots.length = 0; cursor = 0; }

// ---- pure local storage / team model ----
assert.deepEqual(parseLocal(JSON.stringify({ v: 1, folders: [], notify: {}, seen: {}, collapsed: {}, recent: [] })),
  { v: 1, folders: [], notify: {}, seen: {}, sessionSeen: {}, collapsed: {}, recent: [] },
  'legacy records still parse without a groupPrefs key');
const withGroup = setGroupPref(EMPTY_LOCAL, 'r1', { pinned: true, sectionId: 'f1', sectionName: '仕事' });
assert.deepEqual(withGroup.groupPrefs, { r1: { pinned: true, sectionId: 'f1', sectionName: '仕事' } });
assert.deepEqual(parseLocal(JSON.stringify(withGroup)).groupPrefs, withGroup.groupPrefs);
assert.deepEqual(withGroup.folders, [{ id: 'f1', name: '仕事' }], 'a group preserves its remote folder');
assert.equal(setGroupPref(withGroup, 'r1', { pinned: undefined, sectionId: undefined, sectionName: undefined }).groupPrefs, undefined);
const hiddenGroup = setGroupPref(withGroup, 'r1', { hidden: true });
assert.equal(hiddenGroup.groupPrefs?.r1.hidden, true);
assert.equal(roomMatchesFilter('all', hiddenGroup.groupPrefs?.r1), false, 'hidden groups leave the team view');
assert.equal(roomMatchesFilter('fav', { pinned: true }), true);
assert.equal(roomMatchesFilter('folder:f1', { sectionId: 'f1' }), true);
assert.equal(roomMatchesFilter('folder:f1', { sectionId: 'f2' }), false);
assert.equal(roomMatchesFilter('group'), true, 'old one-arg callers stay valid');
assert.deepEqual(setGroupPref(hiddenGroup, 'r1', { hidden: undefined, pinned: undefined }).groupPrefs, { r1: { sectionId: 'f1', sectionName: '仕事' } });

const room = {
  room_id: 'r1', name: 'グループ1', members: [
    { member_id: 'a', profile: 'a', display_name: 'アルファ', target: { kind: 'local' } },
  ], authority_gateway_id: 'gw', authority_epoch: 1, revision: 1, created_at: 1, updated_at: 1,
};
const favRoom = { ...room, room_id: 'r2', name: 'お気に入りグループ' };
const folderRoom = { ...room, room_id: 'r3', name: '仕事グループ' };
const hiddenRoom = { ...room, room_id: 'r4', name: '隠しグループ' };
const roster = { sections: [], hidden: [], counts: { running: 0, attention: 0, unread: 0 }, total: 0 } as any;
const groupPrefs = { r2: { pinned: true }, r3: { sectionId: 'f1', sectionName: '仕事' }, r4: { hidden: true } };
const allSections = buildListSections({ rows: [], folders: [{ id: 'f1', name: '仕事' }], roster, rooms: [room, favRoom, folderRoom, hiddenRoom], filter: 'all', groupPrefs });
assert.deepEqual(allSections.map((s) => [s.key, s.title, s.kind]),
  [['fav', 'お気に入り', 'agents'], ['group', 'グループ', 'groups'], ['hid', '非表示', 'hidden']]);
const favSec = allSections[0], groupSec = allSections[1], hidSec = allSections[2];
assert.ok(favSec.kind === 'agents' && favSec.rooms?.map((r) => r.room_id).join() === 'r2', 'favorite group is in favorites');
assert.ok(groupSec.kind === 'groups' && groupSec.rooms.map((r) => r.room_id).join() === 'r1,r3', 'pinned/hidden groups left the group section');
assert.ok(hidSec.kind === 'hidden' && hidSec.rooms?.map((r) => r.room_id).join() === 'r4', 'hidden group is restorable');
const favFilter = buildListSections({ rows: [], folders: [], roster, rooms: [room, favRoom, hiddenRoom], filter: 'fav', groupPrefs });
assert.deepEqual(favFilter[0].kind === 'agents' ? favFilter[0].rooms?.map((r) => r.room_id) : [], ['r2']);
const folderFilter = buildListSections({ rows: [], folders: [{ id: 'f1', name: '仕事' }], roster, rooms: [room, folderRoom, hiddenRoom], filter: 'folder:f1', groupPrefs });
assert.deepEqual(folderFilter[0].kind === 'agents' ? folderFilter[0].rooms?.map((r) => r.room_id) : [], ['r3']);
const groupFilter = buildListSections({ rows: [], folders: [], roster, rooms: [room, favRoom, folderRoom, hiddenRoom], filter: 'group', groupPrefs });
assert.deepEqual(groupFilter[0].kind === 'groups' ? groupFilter[0].rooms.map((r) => r.room_id) : [], ['r1', 'r2', 'r3']);

// ---- Bot menu (long press): mock home.js mateMenu targets/order ----
const calls: string[] = [];
const menuProps = {
  profile: 'a', visible: true, onClose: () => calls.push('close'),
  onMainChat: () => calls.push('main'), onChat: () => calls.push('side'),
  onEdit: () => calls.push('edit'), onDetail: () => calls.push('profile'),
  onComputer: () => calls.push('screen'), onNotify: (m: string) => calls.push('notify:' + m),
};
snap.profiles = [profileA, profileC];
botsLocal = { v: 1, folders: [{ id: 'f1', name: '仕事' }], notify: {}, seen: {}, sessionSeen: {}, collapsed: {}, recent: [] };
reset();
let tree = BotMenuSheet(menuProps as any);
let rows = byType(tree, MenuRow);
assert.deepEqual(rows.map((p) => p.label), [
  '会話を開く', '新しいサイドチャット', 'プロフィール', '画面を開く',
  'お気に入りに追加', 'フォルダへ移動', '複製', '一覧に表示しない', '削除',
]);
assert.equal(rows[0].value, 'メインチャット', 'long press separates the main chat from a new side chat');
assert.equal(rows[5].value, '仕事');
const press = (label: string, from: any = tree) => {
  const row = byType(from, MenuRow).find((p) => p.label === label);
  assert.ok(row, `row ${label}`);
  row.onPress();
};
calls.length = 0; press('会話を開く'); assert.deepEqual(calls, ['close', 'main']);
calls.length = 0; press('新しいサイドチャット'); assert.deepEqual(calls, ['close', 'side']);
calls.length = 0; press('プロフィール'); assert.deepEqual(calls, ['close', 'profile']);
calls.length = 0; press('画面を開く'); assert.deepEqual(calls, ['close', 'screen']);
feedback.length = 0; botActionCalls.saveMeta.length = 0;
press('お気に入りに追加'); await Bun.sleep(0);
assert.deepEqual(botActionCalls.saveMeta, [['a', { pinned: true }]]);
assert.deepEqual(feedback, ['お気に入りに追加しました']);
reset(false); tree = BotMenuSheet(menuProps as any);
calls.length = 0; botActionCalls.duplicateBot.length = 0; press('複製');
await Bun.sleep(0);
assert.deepEqual(botActionCalls.duplicateBot, ['a']);
assert.deepEqual(calls.includes('close'), true);
assert.ok(calls.includes('notify:アルファのコピーを作成しました'));
feedback.length = 0; botActionCalls.saveMeta.length = 0;
press('一覧に表示しない'); await Bun.sleep(0);
assert.deepEqual(botActionCalls.saveMeta, [['a', { hidden: true }]]);
assert.deepEqual(feedback, ['アルファを非表示にしました']);
// folder step and assignment toast
press('フォルダへ移動');
reset(false); tree = BotMenuSheet(menuProps as any);
assert.equal(byType(tree, Sheet)[0].label, 'フォルダへ移動');
const fp = byType(tree, FolderPicker)[0];
assert.equal(fp.current, 'f1');
feedback.length = 0; botActionCalls.saveMeta.length = 0;
await fp.onAssign('', '', false);
assert.deepEqual(botActionCalls.saveMeta, [['a', { sectionId: null, sectionName: null }]]);
assert.deepEqual(feedback, ['フォルダから出しました']);
// confirmation dialog and delete
reset(); tree = BotMenuSheet(menuProps as any);
press('削除');
reset(false); tree = BotMenuSheet(menuProps as any);
const confirm = byType(tree, DeleteBotDialog)[0];
assert.equal(confirm.visible, true);
assert.ok(confirm.name === 'アルファ');
calls.length = 0; botActionCalls.deleteBot.length = 0;
confirm.onConfirm(); await Bun.sleep(0);
assert.deepEqual(botActionCalls.deleteBot, ['a']);
assert.ok(calls.includes('notify:削除しました'));
// A delete that completed while identity settlement is pending never offers another delete retry:
// it shows the post-processing state and the server's retry command (copyable, not executed).
deleteOutcome = {
  settlementPending: true, retryCommand: 'hermes profile purge-identity a',
};
reset(); tree = BotMenuSheet(menuProps as any);
press('削除');
reset(false); tree = BotMenuSheet(menuProps as any);
calls.length = 0; feedback.length = 0; botActionCalls.deleteBot.length = 0;
byType(tree, DeleteBotDialog)[0].onConfirm(); await Bun.sleep(0);
reset(false); tree = BotMenuSheet(menuProps as any);
assert.deepEqual(botActionCalls.deleteBot, ['a']);
assert.ok(calls.includes('close'), 'the sheet closes after the pending delete');
assert.ok(!feedback.includes('削除しました'), 'pending state is not reduced to a transient toast');
let pendingDialog = byType(tree, ProfileDeletePendingDialog)[0];
assert.ok(pendingDialog, 'pending delete dialog is mounted');
assert.equal(pendingDialog.visible, true);
assert.equal(pendingDialog.name, 'アルファ');
assert.equal(pendingDialog.retryCommand, 'hermes profile purge-identity a');
// The dialog content shows 後処理待ち without a delete retry, and exposes a copy control for the command.
reset();
const pendingTree = ProfileDeletePendingDialog({
  visible: true, name: 'アルファ', retryCommand: 'hermes profile purge-identity a', onClose: noop,
} as any);
const pendingProps = props(pendingTree);
assert.ok(pendingProps.some((p) => typeof p.children === 'string' && p.children.includes('削除は完了しましたが、後処理待ち')));
assert.ok(pendingProps.some((p) => typeof p.children === 'string' && p.children.includes('削除をもう一度やり直す必要はありません')));
assert.ok(pendingProps.some((p) => p.value === 'hermes profile purge-identity a' || p.children === 'hermes profile purge-identity a'));
const copy = byType(pendingTree, 'CopyButton')[0];
assert.ok(copy, 'retry command has a copy control');
assert.equal(copy.value, 'hermes profile purge-identity a');
assert.ok(!pendingProps.some((p) => p.label === '削除する'), 'no delete-retry action is offered');
// Closing the dialog clears the pending state.
reset(false); tree = BotMenuSheet(menuProps as any);
byType(tree, ProfileDeletePendingDialog)[0].onClose();
reset(false); tree = BotMenuSheet(menuProps as any);
assert.equal(byType(tree, ProfileDeletePendingDialog)[0].visible, false);
deleteOutcome = undefined;
// edit is not a mock mateMenu row, and onEdit stays wired for the existing offline-screens caller
assert.equal(rows.some((p) => p.label === '編集'), false);

// ---- BotDetailMenu: mock agent.js self-more menu with share ----
reset();
calls.length = 0;
tree = BotDetailMenu({ profile: 'a', visible: true, onClose: () => calls.push('close'), canWrite: true, hidden: false,
  onEdit: () => calls.push('edit'), onToggleHidden: () => calls.push('hide'), onShare: () => calls.push('share'), onDelete: () => calls.push('delete') } as any);
rows = byType(tree, MenuRow);
assert.deepEqual(rows.map((p) => p.label), ['名前と説明を編集', '一覧に表示しない', '共有コードをコピー', '削除']);
assert.equal(rows[2].icon, 'link');
assert.equal(rows[2].disabled, undefined, 'copying a share code is not blocked by the write guard');
press('共有コードをコピー', tree); assert.deepEqual(calls, ['close', 'share']);
reset();
const hiddenDetail = BotDetailMenu({ profile: 'a', visible: true, onClose: noop, canWrite: false, hidden: true,
  onEdit: noop, onToggleHidden: noop, onShare: noop, onDelete: noop } as any);
assert.equal(byType(hiddenDetail, MenuRow)[1].label, '一覧に表示する');

// ---- Group long-press menu: common operations + confirmed disband ----
snap.profiles = [profileA];
botsLocal = { v: 1, folders: [{ id: 'f1', name: '仕事' }], notify: {}, seen: {}, sessionSeen: {}, collapsed: {}, recent: [] };
const groupEvents: string[] = [];
const gp = {
  room, visible: true, onClose: () => groupEvents.push('close'),
  onOpen: () => groupEvents.push('open'), onDetail: () => groupEvents.push('detail'),
  onDisband: async (r: any) => { groupEvents.push('disband:' + r.room_id); },
  notify: (m: string) => groupEvents.push('notify:' + m),
};
reset();
tree = GroupMenuSheet(gp as any);
rows = byType(tree, MenuRow);
assert.deepEqual(rows.map((p) => p.label), [
  '会話を開く', 'グループの詳細', 'お気に入りに追加', 'フォルダへ移動', '一覧に表示しない', 'グループを解散',
]);
assert.equal(rows[3].value, 'なし');
groupEvents.length = 0; press('会話を開く', tree); assert.deepEqual(groupEvents, ['close', 'open']);
groupEvents.length = 0; press('グループの詳細', tree); assert.deepEqual(groupEvents, ['close', 'detail']);
feedback.length = 0; press('お気に入りに追加', tree); await Bun.sleep(0);
assert.equal(botsLocal.groupPrefs?.r1.pinned, true);
assert.deepEqual(feedback, ['お気に入りに追加しました']);
reset(false); tree = GroupMenuSheet(gp as any);
assert.ok(byType(tree, MenuRow).some((p) => p.label === 'お気に入りから外す'));
feedback.length = 0; press('一覧に表示しない', tree); await Bun.sleep(0);
assert.equal(botsLocal.groupPrefs?.r1.hidden, true);
assert.deepEqual(feedback, ['グループ1を非表示にしました']);
reset(false); tree = GroupMenuSheet(gp as any);
assert.ok(byType(tree, MenuRow).some((p) => p.label === '一覧に表示する'));
feedback.length = 0; press('一覧に表示する', tree); await Bun.sleep(0);
assert.equal(botsLocal.groupPrefs?.r1.hidden, false);
assert.deepEqual(feedback, ['グループ1を一覧に戻しました']);
// folder step
press('フォルダへ移動', tree);
reset(false); tree = GroupMenuSheet(gp as any);
assert.equal(byType(tree, Sheet)[0].label, 'フォルダへ移動');
feedback.length = 0;
await byType(tree, FolderPicker)[0].onAssign('f1', '仕事', false);
assert.equal(botsLocal.groupPrefs?.r1.sectionId, 'f1');
assert.deepEqual(feedback, ['「仕事」に移動しました']);
reset(); tree = GroupMenuSheet(gp as any);
assert.equal(byType(tree, MenuRow).find((p) => p.label === 'フォルダへ移動')?.value, '仕事');
// confirmation and disband
reset(); tree = GroupMenuSheet(gp as any);
press('グループを解散', tree);
reset(false); tree = GroupMenuSheet(gp as any);
const confirmSheet = byType(tree, ConfirmActionSheet)[0];
assert.equal(confirmSheet.visible, true);
assert.equal(confirmSheet.title, '「グループ1」を解散しますか？');
assert.equal(confirmSheet.body, 'エージェントはそのまま残ります。元に戻せません。');
assert.equal(confirmSheet.confirmLabel, '解散する');
groupEvents.length = 0; confirmSheet.onConfirm(); await Bun.sleep(0);
assert.deepEqual(groupEvents, ['disband:r1', 'close', 'notify:解散しました']);
// a failed disband stays visible and reports the guard message (no optimistic removal)
disbandError = new Error('テスト中は hermate-test 以外の Agent を含むグループには書き込めません');
reset(); tree = GroupMenuSheet({ ...gp, onDisband: async () => { throw disbandError; } } as any);
press('グループを解散', tree);
reset(false); tree = GroupMenuSheet({ ...gp, onDisband: async () => { throw disbandError; } } as any);
feedback.length = 0; groupEvents.length = 0;
byType(tree, ConfirmActionSheet)[0].onConfirm(); await Bun.sleep(0);
assert.deepEqual(groupEvents, []);
assert.deepEqual(feedback, [disbandError.message]);
disbandError = null;

// ---- shared bottom menu and rename sheet for conversation rows ----
const actionEvents: string[] = [];
reset();
tree = ActionMenuSheet({
  visible: true, onClose: () => actionEvents.push('close'), title: '古い会話', sub: '昨日',
  actions: threadMenuActions(false).map((a) => ({ icon: a.icon, label: a.label, danger: a.danger, onPress: () => actionEvents.push(a.name) })),
  label: 'サイドチャットの操作',
} as any);
rows = byType(tree, MenuRow);
assert.deepEqual(rows.map((p) => p.label), ['名前を変更', 'アーカイブ', '削除']);
assert.equal(rows[2].iconColor, '#111');
actionEvents.length = 0; press('アーカイブ', tree); assert.deepEqual(actionEvents, ['close', 'archive']);
assert.deepEqual(threadMenuActions(true).map((a) => a.label), ['履歴に戻す', '削除']);
assert.deepEqual(threadMenuActions(false).map((a) => a.label), ['名前を変更', 'アーカイブ', '削除']);

let savedName = '';
const renameProps = { visible: true, onClose: () => savedName = 'closed', initial: '古い名前', onSave: (v: string) => savedName = v };
reset();
tree = RenameSheet(renameProps as any);
const input = collect(tree).find((e) => e.props?.accessibilityLabel === '会話の名前')!;
assert.ok(input && input.props.value === '古い名前');
input.props.onChangeText(' 新しい名前 ');
reset(false); tree = RenameSheet(renameProps as any);
const save = collect(tree).find((e) => e.props?.accessibilityLabel === '保存' && typeof e.props.onPress === 'function')!;
assert.equal(save.props.disabled, false);
save.props.onPress();
assert.equal(savedName, '新しい名前');
// empty names keep the save disabled
reset();
tree = RenameSheet({ ...renameProps, initial: ' ' } as any); // shown state starts true from the visible flag
const emptySave = collect(tree).find((e) => e.props?.accessibilityLabel === '保存' && typeof e.props.onPress === 'function')!;
assert.equal(emptySave.props.disabled, true);

// ---- BotsScreen wiring: long-press bot main vs side, group disband uses groups.disband ----
snap.state = 'connected';
snap.profiles = [profileA];
groupRooms = [room];
groupCalls.list = 0; groupCalls.disband.length = 0;
botsLocal = { v: 1, folders: [{ id: 'f1', name: '仕事' }], notify: {}, seen: {}, sessionSeen: {}, collapsed: {}, recent: [] };
const routes: any[] = [];
const nav = { isFocused: () => true, navigate: (...args: any[]) => routes.push(args), dispatch: noop };
reset();
tree = BotsScreen({ navigation: nav } as any);
focus?.();
await Bun.sleep(0);
await Bun.sleep(0);
reset(false);
tree = BotsScreen({ navigation: nav } as any);
const team = props(tree).find((p) => p && 'rowTargets' in p);
assert.ok(team, 'team view rendered');
// bot long-press menu element
team.onMenu('a');
reset(false);
tree = BotsScreen({ navigation: nav } as any);
const botMenu = props(tree).find((p) => p && p.profile === 'a' && typeof p.onChat === 'function' && 'onMainChat' in p);
assert.ok(botMenu, 'BotMenuSheet receives the long-press props');
botMenu.onMainChat();
assert.deepEqual(routes.splice(0), [['BotChat', { profile: 'a' }]]);
botMenu.onChat();
const sideRoute = routes.splice(0)[0];
assert.equal(sideRoute[0], 'BotChat');
assert.equal(sideRoute[1].profile, 'a');
assert.equal(typeof sideRoute[1].draftId, 'string');
// group long-press menu element and its existing-API disband callback
reset(false);
tree = BotsScreen({ navigation: nav } as any);
props(tree).find((p) => p && 'rowTargets' in p)!.onMenu('group:r1');
reset(false);
tree = BotsScreen({ navigation: nav } as any);
const groupMenu = props(tree).find((p) => p && p.room && typeof p.onDetail === 'function' && typeof p.onOpen === 'function');
assert.ok(groupMenu && groupMenu.visible === true && groupMenu.room.name === 'グループ1');
assert.equal(typeof groupMenu.onDisband, 'function');
const beforeList = groupCalls.list;
await groupMenu.onDisband(room);
assert.deepEqual(groupCalls.disband, [room], 'uses the existing groups.disband API');
assert.ok(groupCalls.list > beforeList, 'reloads rooms from the server');
assert.equal(groupRooms.length, 0);

// ---- source contracts for the shared AgentSidebar menus ----
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const sidebar = read('../src/features/bots/AgentSidebar.tsx');
assert.ok(sidebar.includes('ActionMenuSheet') && sidebar.includes('RenameSheet'), 'sidebar uses the shared bottom menu and rename sheet');
assert.ok(!sidebar.includes('FloatingPopover'), 'row actions no longer use a floating popover');
assert.equal(sidebar.match(/<ConfirmActionSheet visible=\{!!deleting\}/g)?.length, 2);
assert.ok(!sidebar.includes('ChatDialog visible={!!renaming}'), 'rename no longer uses a centered dialog');
assert.ok(sidebar.includes('threadMenuActions(false)') && sidebar.includes('threadMenuActions(true)'));
const botSheetSource = read('../src/features/bots/BotMenuSheet.tsx');
for (const text of ["label=\"会話を開く\"", "value=\"メインチャット\"", "label=\"新しいサイドチャット\"", "label=\"プロフィール\"",
  "label=\"画面を開く\"", "label=\"フォルダへ移動\"", "label=\"複製\"", "label=\"共有コードをコピー\"",
  'onShare: () => void', 'ConfirmActionSheet', 'RenameSheet']) {
  assert.ok(botSheetSource.includes(text), `BotMenuSheet: ${text}`);
}
const botsSource = read('../src/features/bots/BotsScreen.tsx');
for (const text of ['onMainChat', 'api.disband(room)', 'groupPrefs', 'restoreHiddenGroup', 'setGroupPref', 'グループを解散']) {
  assert.ok(botsSource.includes(text), `BotsScreen: ${text}`);
}

console.log('test-parity3-menus: bot/group/thread menus, share row, group prefs, disband confirmation and wiring passed');
