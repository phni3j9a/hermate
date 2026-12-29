// bun poc/test-group-pages.ts — the mock-aligned group pages (#258): GroupNew's MockPage face grid and
// dynamic fixed bottom create action, GroupDetail's MockPage heading / rename sheet / radio responder rows /
// CrewPicker leader faces / disband confirmation, and GroupScreen's personal-chat-style header, radio bottom
// sheet for the recipient and single composer dock. No native renderer, no network.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const noop = () => {};
const tick = () => Bun.sleep(0);
const settle = async () => { await tick(); await tick(); };
const settleMore = async () => { for (let i = 0; i < 6; i++) await settle(); };

// ---------------------------------------------------------------- React hooks (tiny synchronous harness)
const hookSlots: any[] = [];
let hookCursor = 0;
function canReuse(slot: any, deps?: unknown[]) {
  return !!slot && (!deps || (slot.deps.length === deps.length && deps.every((d, i) => Object.is(d, slot.deps[i]))));
}
const react = await import('react');
mock.module('react', () => ({
  ...react,
  useState(initial: any) {
    const i = hookCursor++;
    if (!(i in hookSlots)) hookSlots[i] = { value: typeof initial === 'function' ? initial() : initial };
    return [hookSlots[i].value, (next: any) => {
      hookSlots[i].value = typeof next === 'function' ? next(hookSlots[i].value) : next;
    }];
  },
  useRef(initial: any) {
    const i = hookCursor++;
    if (!(i in hookSlots)) hookSlots[i] = { current: initial };
    return hookSlots[i];
  },
  useMemo(fn: () => any, deps?: unknown[]) {
    const i = hookCursor++;
    if (!canReuse(hookSlots[i], deps)) hookSlots[i] = { deps, value: fn() };
    return hookSlots[i].value;
  },
  useCallback(fn: any, deps?: unknown[]) {
    const i = hookCursor++;
    if (!canReuse(hookSlots[i], deps)) hookSlots[i] = { deps, value: fn };
    return hookSlots[i].value;
  },
  useEffect(fn: () => any, deps?: unknown[]) {
    const i = hookCursor++;
    if (!canReuse(hookSlots[i], deps)) {
      hookSlots[i]?.cleanup?.();
      hookSlots[i] = { deps, cleanup: fn() };
    }
  },
  useLayoutEffect(fn: () => any, deps?: unknown[]) {
    const i = hookCursor++;
    if (!canReuse(hookSlots[i], deps)) {
      hookSlots[i]?.cleanup?.();
      hookSlots[i] = { deps, cleanup: fn() };
    }
  },
}));

// ---------------------------------------------------------------- mutable test fixtures
const alerts: unknown[][] = [];
const profiles: any[] = [
  { name: 'luna', path: '/robots/luna', display_name: 'ルナ', description: '観測係', ui_meta: {} },
  { name: 'letter', path: '/robots/letter', display_name: '広報', description: '広報係', ui_meta: {} },
  { name: 'mech', path: '/robots/mech', display_name: '整備', description: '整備係', ui_meta: {} },
];
const readCalls: { method: string; params: any }[] = [];
const writeCalls: { method: string; params: any }[] = [];
let readImpl: (method: string, params: any) => any = () => { throw Error('unexpected read'); };
let writeImpl: (method: string, params: any) => any = () => { throw Error('unexpected write'); };
const client = {
  readRpc: async (method: string, params: any) => { readCalls.push({ method, params }); return readImpl(method, params); },
  writeRpc: async (method: string, params: any) => { writeCalls.push({ method, params }); return writeImpl(method, params); },
};
const auth = { state: 'connected', profiles, kind: 'hermes', capabilities: [] };

let roomHook: any;
let attachment = '';
const pick = (kind: string) => { attachment = kind; };
let draftText = '';
const nav = {
  calls: [] as any[],
  navigate(name: string, params?: any) { this.calls.push({ kind: 'navigate', name, params }); },
  goBack() { this.calls.push({ kind: 'goBack' }); },
  popTo(name: string, params?: any) { this.calls.push({ kind: 'popTo', name, params }); },
  isFocused() { return true; },
};
function resetNav() { nav.calls.length = 0; }
function resetCalls() { readCalls.length = 0; writeCalls.length = 0; alerts.length = 0; resetNav(); }
function mount() { hookSlots.length = 0; hookCursor = 0; }
function rerender<T>(fn: () => T): T { hookCursor = 0; return fn(); }

// ---------------------------------------------------------------- module mocks (no native views / network)
const theme = {
  dark: false, bg: '#fafafa', surface: '#fff', fill: '#f0f0f0', fill2: '#f0f0f0', line: '#e4e4e4',
  fg: '#383a42', fg2: '#5d606b', inv: '#383a42', invfg: '#fafafa', invfg2: '#c5c8d0',
  blue: '#0184bc', green: '#50a14f', red: '#b5352a', warn: '#b5352a', yellow: '#c18401',
  badge: '#bfceff', elevSoft: {}, elev: {}, elev2: {}, scrim: '#000', bg0: 'rgba(0,0,0,0)',
  warnbg: '#fee', warnfg: '#b5352a', dockActive: '#4a4d57', blue_t: '#def', red_t: '#fee',
};
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {}, mix: (v: any) => v,
}));
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', ScrollView: 'ScrollView',
  FlatList: 'FlatList', RefreshControl: 'RefreshControl', KeyboardAvoidingView: 'KeyboardAvoidingView',
  Modal: 'Modal', StyleSheet: { absoluteFill: {}, flatten: (x: any) => x },
  useWindowDimensions: () => ({ width: 393, height: 852 }),
  BackHandler: { addEventListener: () => ({ remove: noop }) },
  Alert: { alert: (...args: unknown[]) => { alerts.push(args); } },
}));
mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));
mock.module('lucide-react-native/icons/at-sign', () => ({ default: 'AtSign' }));
mock.module('lucide-react-native/icons/corner-down-right', () => ({ default: 'CornerDownRight' }));
mock.module('lucide-react-native/icons/users', () => ({ default: 'Users' }));
mock.module('../src/components', () => ({
  HeaderBack: 'HeaderBack', ScreenHeader: 'ScreenHeader',
  AppIcon: 'AppIcon', BottomSheet: 'BottomSheet', ConfirmDialog: 'ConfirmDialog', CrewPicker: 'CrewPicker',
  FieldNote: 'FieldNote', MockPage: 'MockPage', PressableRow: 'PressableRow', PrimaryButton: 'PrimaryButton',
  SecondaryButton: 'SecondaryButton', Spinner: 'Spinner', Tap: 'Tap', TextButton: 'TextButton', TextField: 'TextField',
  hapticLight: noop, hapticSelection: noop, useDockFoot: () => 0, useKeyboardHeight: () => 0, useHeaderPad: () => 62,
  faceOf: () => 'haru',
}));
mock.module('../src/hermes/client-context', () => ({
  useAuthState: () => auth, useHermesClient: () => client, useProfiles: () => profiles,
}));
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE: 'hermate-test', TEST_PROFILE_ONLY: false }));
mock.module('../src/features/notifications/first-push-offer', () => ({ noteFirstRealSend: noop }));
mock.module('../src/storage/prefs-store', () => ({ getPrefs: () => ({}) }));
mock.module('../src/navigation/tabs', () => ({ homeLink: (link: any) => link }));
mock.module('@react-navigation/native', () => ({ useIsFocused: () => true }));
mock.module('../src/features/chat/thread/ApprovalBody', () => ({ ApprovalBody: 'ApprovalBody' }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: 'BotAvatar' }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: 'BotIcon' }));
mock.module('../src/features/bots/bot-parts', () => ({ AreaField: 'AreaField', HeaderAction: 'HeaderAction' }));
mock.module('../src/features/bots/chat-parts', () => ({ DayMark: 'DayMark' }));
mock.module('../src/features/artifacts/Artifacts', () => ({ ArtifactChips: 'ArtifactChips', ArtifactHost: 'ArtifactHost' }));
mock.module('../src/hermes/artifacts/refs', () => ({ safeName: (n: string) => n }));
let uuidSerial = 0;
mock.module('../src/features/chat/logic/api', () => ({ uuid: () => `uuid-${++uuidSerial}` }));
mock.module('../src/features/chat/thread/TurnParts', () => ({ ToolRow: 'ToolRow' }));
mock.module('../src/features/chat/thread/ToolDetailSheet', () => ({ ToolDetailSheet: 'ToolDetailSheet' }));
mock.module('../src/features/chat/thread/format', () => ({ friendlyError: (s: string) => s, toolTitle: (s: string) => s }));
mock.module('../src/features/chat/thread/Markdown', () => ({ Markdown: 'Markdown' }));
mock.module('../src/features/chat/thread/Attachments', () => ({ AttachMenu: 'AttachMenu' }));
mock.module('../src/features/chat/thread/ConversationMessages', () => ({ InkUserBubble: 'InkUserBubble' }));
mock.module('../src/features/chat/thread/FindBar', () => ({ FindBar: 'FindBar' }));
mock.module('../src/features/chat/thread/Fill', () => ({ Fill: 'Fill' }));
mock.module('../src/features/chat/thread/pickers', () => ({ deviceIO: { base64: async () => '' }, discard: noop }));
let flashNote = '';
mock.module('../src/features/chat/thread/InputBar', () => ({
  FlashNote: 'FlashNote', InputBar: 'InputBar',
  useFlash: () => ({ note: flashNote, flash: noop }),
  useComposerDraft: () => ({ items: [], preparing: false, menu: false, anchor: undefined, pick, closeMenu: noop, clear: noop, remove: noop }),
}));
const reading = { props: {}, onFailed: () => false, awayFromLatest: false, jumpToLatest: mock(noop) };
mock.module('../src/storage/use-drafts', () => ({
  useDraft: () => ({ text: draftText, setText: (v: string) => { draftText = v; }, entry: { update: noop, read: () => undefined } }),
  useReading: () => reading,
}));
mock.module('../src/features/groups/use-room', () => ({ useRoom: () => roomHook }));

const { GroupNewScreen } = await import('../src/features/groups/GroupNewScreen');
const { GroupDetailScreen } = await import('../src/features/groups/GroupDetailScreen');
const { GroupScreen } = await import('../src/features/groups/GroupScreen');
const { JumpToLatest } = await import('../src/features/chat/thread/JumpToLatest');
const { createActionLabel, groupSubtitle, routingSummary } = await import('../src/features/groups/group-view');
const { FaceCluster, MemberRow, RadioRow, Radio, useCrewRows } = await import('../src/features/groups/group-parts');

// ---------------------------------------------------------------- tree helpers (elements only)
function walk(node: any, out: any[] = []): any[] {
  if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) { for (const item of node) walk(item, out); return out; }
  if (typeof node !== 'object') return out;
  if ('props' in node) {
    out.push(node);
    const visit = (value: any) => {
      if (Array.isArray(value)) { for (const item of value) visit(item); return; }
      if (value && typeof value === 'object' && '$$typeof' in value) walk(value, out);
    };
    for (const value of Object.values(node.props ?? {})) visit(value);
  }
  return out;
}
const elements = (tree: any) => walk(tree);
const find = (tree: any, pred: (el: any) => boolean) => elements(tree).find(pred);
const findType = (tree: any, type: string) => elements(tree).find((el) => el.type === type);
const textList = (tree: any): string[] => {
  const out: string[] = [];
  const visit = (n: any) => {
    if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return; }
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (n && typeof n === 'object' && 'props' in n) visit(n.props?.children);
  };
  visit(tree);
  return out;
};

// ---------------------------------------------------------------- pure helpers
assert.equal(createActionLabel(0), 'あと2人選んでください');
assert.equal(createActionLabel(1), 'あと1人選んでください');
assert.equal(createActionLabel(2), '2人で作成');
assert.equal(createActionLabel(6), '6人で作成');
assert.equal(groupSubtitle(3), 'グループチャット · 3人');

// ---------------------------------------------------------------- RadioRow / MemberRow shapes
{
  const radio = RadioRow({ title: '全員', sub: '3人全員が回答します', checked: true, onPress: noop, first: true });
  assert.equal(radio.type, 'PressableRow');
  assert.equal(radio.props.accessibilityRole, 'radio');
  assert.equal(radio.props.accessibilityLabel, '全員、3人全員が回答します');
  assert.deepEqual(radio.props.accessibilityState, { checked: true, disabled: false });
  assert.ok(elements(radio).some((el) => el.type === Radio && el.props.on === true), 'checked radio ring');
  const member = MemberRow({
    member: { member_id: 'm1', profile: 'luna', display_name: 'ルナ' },
    name: 'ルナ',
    lead: true,
    first: true,
    onPress: noop,
  });
  assert.equal(member.type, 'PressableRow');
  assert.equal(member.props.accessibilityLabel, 'ルナ、観測係、リーダー');
  assert.ok(elements(member).some((el) => el.type === 'Text' && el.props.children === '観測係'), 'role tag is the sub line');
  assert.ok(elements(member).some((el) => el.type === 'Text' && el.props.children === 'リーダー'), 'leader is plain text');
}

// Group management must not probe unsupported methods, including the member editor's capabilities.
{
  auth.kind = 'nanohermes';
  resetCalls();
  mount();
  assert.equal(GroupNewScreen({ navigation: nav } as any).props.feature, 'groups');
  mount();
  assert.equal(GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any).props.feature, 'groups');
  assert.deepEqual(readCalls, []);
  auth.kind = 'hermes';
}

// ---------------------------------------------------------------- GroupNew: MockPage, 3-column grid, dynamic bottom action, create
{
  resetCalls();
  readImpl = (method) => {
    assert.equal(method, 'groups.capabilities');
    return {
      driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw',
      seatable_profiles: ['luna', 'letter', 'mech'],
    };
  };
  writeImpl = (method, params) => {
    if (method === 'groups.create') return { room: { room_id: 'r1', name: params.name, members: params.members } };
    if (method === 'groups.context') return { context: { purpose: params.purpose, notes: params.notes }, event: {} };
    throw Error(`unexpected ${method}`);
  };
  mount();
  let tree = GroupNewScreen({ navigation: nav } as any);
  let page = findType(tree, 'MockPage');
  assert.ok(page, 'GroupNew renders MockPage');
  assert.equal(page.props.title, 'グループを作成');
  assert.equal(page.props.subtitle, '2〜6人で1つの会話をします');
  assert.equal(page.props.close, true);
  assert.equal(page.props.backLabel, '作成をやめる');
  assert.equal(page.props.right, undefined);
  assert.equal(page.props.act.label, 'あと2人選んでください');
  assert.equal(page.props.act.disabled, true);
  page.props.onBack();
  assert.deepEqual(nav.calls.pop(), { kind: 'goBack' });

  await settle();
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  page = findType(tree, 'MockPage');
  assert.equal(page.props.act.label, 'あと2人選んでください');
  const grid = elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox');
  assert.deepEqual(grid.map((el) => el.props.accessibilityLabel), ['ルナ', '広報', '整備']);
  const firstWrap = find(tree, (el) => el.type === 'View' && el.props.style?.width === '33.333%');
  assert.ok(firstWrap, 'grid items are a third wide');
  assert.ok(elements(tree).some((el) => typeof el.type === 'function' && el.type.name === 'MemberFace' && el.props.size === 62), 'faces are 62 dp');
  assert.ok(textList(tree).includes('メンバーは作成後にグループ詳細から変更できます。'));
  assert.equal(textList(tree).includes('メンバーは作成時に決まり、後から変更できません。'), false);
  assert.ok(textList(tree).includes('メンバー'));

  // one person is not enough
  grid[0].props.onPress();
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  page = findType(tree, 'MockPage');
  assert.equal(page.props.act.label, 'あと1人選んでください');
  assert.equal(page.props.act.disabled, true);

  // two people: an empty group name falls back to their display names
  const grid2 = elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox');
  grid2[1].props.onPress();
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  page = findType(tree, 'MockPage');
  assert.equal(page.props.act.label, '2人で作成');
  assert.equal(page.props.act.disabled, false);
  assert.equal(elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === 'ルナ').props.accessibilityState.checked, true);

  const nameField = elements(tree).find((el) => el.type === 'TextField' && el.props.label === 'グループ名');
  nameField.props.onChangeText('観測会準備室');
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  const purposeField = elements(tree).find((el) => el.type === 'TextField' && el.props.label === '目的（任意）');
  purposeField.props.onChangeText('金曜の観測会を進める');
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  page = findType(tree, 'MockPage');
  assert.equal(page.props.act.label, '2人で作成');
  assert.equal(page.props.act.disabled, false);
  await page.props.act.onPress();
  await settle();

  assert.deepEqual(writeCalls.map((c) => c.method), ['groups.create', 'groups.context']);
  const created = writeCalls[0].params;
  assert.equal(created.name, '観測会準備室');
  assert.equal(created.profile, 'default');
  assert.deepEqual(created.members, [
    { member_id: 'luna', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } },
    { member_id: 'letter', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } },
  ]);
  assert.equal(writeCalls[1].params.purpose, '金曜の観測会を進める');
  assert.equal(writeCalls[1].params.notes, '');
  assert.deepEqual(nav.calls.pop(), { kind: 'popTo', name: 'Main', params: { screen: 'Group', params: { groupId: 'r1' } } });
}

// ---------------------------------------------------------------- GroupNew: seatable filter, unsupported capabilities, purpose save fallback
{
  resetCalls();
  readImpl = () => ({ seatable_profiles: ['luna'] });
  mount();
  GroupNewScreen({ navigation: nav } as any);
  await settle();
  let tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  assert.deepEqual(elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox').map((el) => el.props.accessibilityLabel), ['ルナ']);
  assert.ok(textList(tree).includes('メンバーは作成時に決まり、後から変更できません。'), 'unsupported capabilities keep the fixed notice');

  // capabilities unsupported (rejected): keep all profiles and let the person create
  resetCalls();
  readImpl = () => { throw Error('capabilities unavailable'); };
  writeImpl = (method, params) => {
    if (method === 'groups.create') return { room: { room_id: 'r3', name: params.name, members: params.members } };
    if (method === 'groups.context') throw Error('context unsupported');
    throw Error(`unexpected ${method}`);
  };
  mount();
  GroupNewScreen({ navigation: nav } as any);
  await settle();
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  const boxes = elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox');
  assert.deepEqual(boxes.map((el) => el.props.accessibilityLabel), ['ルナ', '広報', '整備']);
  assert.ok(textList(tree).includes('メンバーは作成時に決まり、後から変更できません。'), 'missing capabilities do not claim editing');
  boxes[0].props.onPress();
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox')[1].props.onPress();
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  elements(tree).find((el) => el.type === 'TextField' && el.props.label === '目的（任意）').props.onChangeText('目的あり');
  tree = rerender(() => GroupNewScreen({ navigation: nav } as any));
  await findType(tree, 'MockPage').props.act.onPress();
  await settle();
  assert.equal(writeCalls[0].params.name, 'ルナ・広報');
  assert.equal(alerts.length, 1, 'purpose save fallback alerts once');
  assert.equal(alerts[0][0], 'グループは作成しました');
  assert.deepEqual(nav.calls.pop(), { kind: 'popTo', name: 'Main', params: { screen: 'Group', params: { groupId: 'r3' } } });
}

// ---------------------------------------------------------------- GroupDetail: heading, responders, CrewPicker leader, save, rename sheet, disband
{
  const members = [
    { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ' },
    { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報' },
    { member_id: 'm3', profile: 'mech', handle: 'mech', display_name: '整備' },
  ];
  resetCalls();
  let detailState: any = {
    room: { room_id: 'r1', name: '観測会準備室', members, revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '金曜の観測会', notes: '会場は展望デッキ', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method, params) => {
    if (method === 'groups.capabilities') {
      return {
        driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw',
        seatable_profiles: ['luna', 'letter', 'mech'],
      };
    }
    assert.equal(method, 'groups.state');
    assert.equal(params.room_id, 'r1');
    return detailState;
  };
  writeImpl = (method, params) => {
    if (method === 'groups.context') {
      const context = { purpose: params.purpose, notes: params.notes, routing: params.routing, lead_member_id: params.lead_member_id };
      detailState = { ...detailState, context };
      return { context, event: {} };
    }
    if (method === 'groups.rename') {
      const room = { ...detailState.room, name: params.name };
      detailState = { ...detailState, room };
      return { room };
    }
    if (method === 'groups.disband') return { tombstone: { room_id: 'r1' } };
    throw Error(`unexpected ${method}`);
  };
  mount();
  let tree = GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any);
  await settle();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  let page = findType(tree, 'MockPage');
  assert.ok(page, 'GroupDetail renders MockPage');
  assert.equal(page.props.title, '観測会準備室');
  assert.equal(page.props.subtitle, 'グループチャット · 3人');
  assert.equal(page.props.act.label, '保存');
  assert.equal(page.props.act.disabled, true);
  assert.ok(page.props.right, 'rename control sits at the top right');
  assert.equal(page.props.right.props.accessibilityLabel, '名前を変更');
  const memberRows = elements(tree).filter((el) => el.type === MemberRow);
  assert.deepEqual(memberRows.map((r) => r.props.name), ['ルナ', '広報', '整備']);
  assert.ok(memberRows.every((r) => r.props.first === undefined || typeof r.props.first === 'boolean'));
  assert.ok(memberRows.every((r) => r.props.disabled === false));
  memberRows[0].props.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'BotDetail', params: { profile: 'luna' } });
  assert.ok(textList(tree).includes('メンバーは「メンバーを変更」から追加・削除できます。'));
  assert.equal(textList(tree).includes('メンバーはグループ作成時に決まります。'), false);
  assert.ok(elements(tree).some((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更'), 'supported gateway offers メンバーを変更');
  let radios = elements(tree).filter((el) => el.type === RadioRow);
  assert.deepEqual(radios.map((r) => r.props.title), ['全員が回答', 'リーダーが選択']);
  assert.ok(!radios.some((r) => r.props.title === '自動で選択'), 'auto hidden without gateway support');
  assert.equal(radios[0].props.checked, true);
  assert.equal(radios[0].props.sub, '全メンバーが順に回答します。');
  assert.equal(elements(tree).some((el) => el.type === 'CrewPicker'), false);

  // choosing リーダーが選択 shows the CrewPicker crew built from the members' member_ids
  radios[1].props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  const crew = findType(tree, 'CrewPicker');
  assert.ok(crew, 'leader faces use the shared CrewPicker');
  assert.equal(crew.props.label, 'リーダー');
  assert.equal(crew.props.value, 'm1');
  assert.deepEqual(crew.props.profiles.map((p: any) => [p.name, p.display_name]), [['m1', 'ルナ'], ['m2', '広報'], ['m3', '整備']]);
  assert.ok(crew.props.profiles.every((p: any) => p.has_avatar === false && p.ui_meta?.['hermes-bots']?.custom === true));
  page = findType(tree, 'MockPage');
  assert.equal(page.props.act.disabled, false, 'routing change marks the draft dirty');
  crew.props.onChange('m2');
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.equal(findType(tree, 'CrewPicker').props.value, 'm2');
  page = findType(tree, 'MockPage');
  await page.props.act.onPress();
  await settle();
  const saved = writeCalls.find((c) => c.method === 'groups.context');
  assert.ok(saved);
  assert.equal(saved.params.purpose, '金曜の観測会');
  assert.equal(saved.params.notes, '会場は展望デッキ');
  assert.equal(saved.params.routing, 'lead');
  assert.equal(saved.params.lead_member_id, 'm2');
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.equal(findType(tree, 'MockPage').props.act.disabled, true);

  // top-right pencil opens the rename BottomSheet and saves through groups.rename
  const edit = elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '名前を変更');
  edit.props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  let sheet = findType(tree, 'BottomSheet');
  assert.ok(sheet && sheet.props.visible && sheet.props.title === 'グループ名を変更');
  const nameField = elements(tree).find((el) => el.type === 'TextField' && el.props.label === 'グループ名');
  assert.equal(nameField.props.value, '観測会準備室');
  nameField.props.onChangeText('観測会本部');
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  const saveName = elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.label === '保存');
  assert.equal(saveName.props.disabled, false);
  saveName.props.onPress();
  await settle();
  assert.equal(writeCalls.find((c) => c.method === 'groups.rename')?.params.name, '観測会本部');
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.equal(findType(tree, 'MockPage').props.title, '観測会本部');

  // disband asks for confirmation first, then disbands and pops to home
  const disband = elements(tree).find((el) => el.type === 'PressableRow' && el.props.accessibilityLabel === 'グループを解散');
  disband.props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  let confirm = find(tree, (el) => el.type === 'ConfirmDialog' && el.props.title === 'グループチャットを解散しますか？');
  assert.ok(confirm && confirm.props.visible);
  assert.equal(writeCalls.some((c) => c.method === 'groups.disband'), false, 'no disband before confirming');
  confirm.props.onConfirm();
  await settle();
  assert.equal(writeCalls.filter((c) => c.method === 'groups.disband').length, 1);
  assert.deepEqual(nav.calls.pop(), { kind: 'popTo', name: 'Main', params: { screen: 'BotsHome', pop: true } });
}

// ---------------------------------------------------------------- GroupDetail: auto shown only when the gateway supports it
{
  resetCalls();
  const members = [{ member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ' }];
  readImpl = (method) => {
    if (method === 'groups.capabilities') return { driver: false, methods: ['groups.rename'], authority_gateway_id: 'gw' };
    return {
      room: { room_id: 'r1', name: '部屋', members, revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
      context: { purpose: '', notes: '', routing: 'auto', lead_member_id: '' },
      driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead', 'auto'], peer_routes: [] },
    };
  };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  await settle();
  const tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  const radios = elements(tree).filter((el) => el.type === RadioRow);
  assert.deepEqual(radios.map((r) => r.props.title), ['全員が回答', 'リーダーが選択', '自動で選択']);
  assert.equal(radios[2].props.checked, true);
  assert.ok(textList(tree).includes('メンバーはグループ作成時に決まります。'), 'unsupported gateway keeps the fixed notice');
  assert.equal(elements(tree).some((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更'), false);
}

// ---------------------------------------------------------------- GroupDetail: メンバーを変更 success, undo selection, re-fetch, draft preserved
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const mech = { member_id: 'mech', profile: 'mech', handle: 'mech', display_name: '整備', target: { kind: 'local', profile: 'mech' } };
  let detailState: any = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1, latest_seq: 0 },
    context: { purpose: '金曜の観測会', notes: '会場は展望デッキ', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method, params) => {
    if (method === 'groups.capabilities') {
      return { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw', seatable_profiles: ['luna', 'mech'] };
    }
    assert.equal(method, 'groups.state');
    assert.equal(params.room_id, 'r1');
    return detailState;
  };
  writeImpl = (method, params) => {
    if (method !== 'groups.members.update') throw Error(`unexpected ${method}`);
    const room = { ...detailState.room, members: params.members, revision: detailState.room.revision + 1, latest_seq: detailState.room.latest_seq + 1 };
    detailState = { ...detailState, room };
    return { room };
  };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.ok(textList(tree).includes('メンバーは「メンバーを変更」から追加・削除できます。'));

  // Unsaved context edits must survive opening/saving members and the groups.state re-read.
  elements(tree).find((el) => el.type === 'TextField' && el.props.label === '目的').props.onChangeText('未保存の目的');
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  let sheet = elements(tree).find((el) => el.type === 'BottomSheet' && el.props.title === 'メンバーを変更');
  assert.ok(sheet && sheet.props.visible, 'メンバーを変更 opens the shared BottomSheet');

  // Candidates are seatable_profiles ∩ live Bots plus the saved seats (even when a saved profile is not seatable).
  let checks = elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox');
  assert.deepEqual(checks.map((el) => el.props.accessibilityLabel), ['ルナ', '広報', '整備']);
  assert.deepEqual(checks.map((el) => el.props.accessibilityState.checked), [true, true, false]);
  checks[2].props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.equal(elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.accessibilityState.checked, true);

  // Undoing the change restores the saved roster and disables Save again.
  elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.equal(elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.accessibilityState.checked, false);
  assert.equal(elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.disabled, true);
  elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  const saveMembers = elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存');
  assert.equal(saveMembers.props.disabled, false);
  saveMembers.props.onPress();
  await settleMore();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));

  const update = writeCalls.find((c) => c.method === 'groups.members.update');
  assert.ok(update);
  assert.equal(update.params.profile, 'luna');
  assert.equal(update.params.room_id, 'r1');
  assert.equal(update.params.expected_revision, 1);
  assert.match(String(update.params.event_id), /^uuid-\d+$/);
  assert.deepEqual(update.params.members, [luna, letter, mech], 'kept seats keep descriptors/order; new seat appends');
  assert.ok(readCalls.filter((c) => c.method === 'groups.state').length >= 2, 'groups.state re-read after success');
  sheet = elements(tree).find((el) => el.type === 'BottomSheet' && el.props.title === 'メンバーを変更');
  assert.equal(sheet.props.visible, false, 'sheet closes after saving');
  assert.equal(findType(tree, 'MockPage').props.subtitle, 'グループチャット · 3人');
  assert.deepEqual(elements(tree).filter((el) => el.type === MemberRow).map((r) => r.props.name), ['ルナ', '広報', '整備']);
  assert.equal(elements(tree).find((el) => el.type === 'TextField' && el.props.label === '目的').props.value, '未保存の目的', 'unsaved context edits survive');
  assert.equal(findType(tree, 'MockPage').props.act.disabled, false, 'the preserved draft is still savable');
}

// ---------------------------------------------------------------- GroupDetail: member error maps to Japanese and retry reuses the event id
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const mech = { member_id: 'mech', profile: 'mech', handle: 'mech', display_name: '整備', target: { kind: 'local', profile: 'mech' } };
  let detailState: any = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '', notes: '', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method) => method === 'groups.capabilities'
    ? { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw', seatable_profiles: ['luna', 'letter', 'mech'] }
    : detailState;
  let attempts = 0;
  writeImpl = (method, params) => {
    if (method !== 'groups.members.update') throw Error(`unexpected ${method}`);
    attempts++;
    if (attempts === 1) throw Object.assign(Error('busy'), { data: { reason: 'room_membership_busy' } });
    const room = { ...detailState.room, members: params.members, revision: detailState.room.revision + 1 };
    detailState = { ...detailState, room };
    return { room };
  };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.onPress();
  await settleMore();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  const alert = elements(tree).find((el) => el.type === 'FieldNote' && el.props.alert === true);
  assert.ok(alert);
  assert.match(String(alert.props.children), /グループで作業中/);
  assert.equal(elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.accessibilityState.checked, true, 'selection kept for retry');
  const retry = elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存');
  assert.equal(retry.props.disabled, false, 'same selection can be retried');
  retry.props.onPress();
  await settleMore();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  const updates = writeCalls.filter((c) => c.method === 'groups.members.update');
  assert.equal(updates.length, 2);
  assert.equal(updates[0].params.event_id, updates[1].params.event_id, 'same retry reuses the same UUID');
  assert.deepEqual(updates[1].params.members, [luna, letter, mech]);
  assert.equal(elements(tree).find((el) => el.type === 'BottomSheet' && el.props.title === 'メンバーを変更').props.visible, false);
}

// ---------------------------------------------------------------- GroupDetail: conflict refreshes groups.state and resets selection (no silent overwrite)
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const mech = { member_id: 'mech', profile: 'mech', handle: 'mech', display_name: '整備', target: { kind: 'local', profile: 'mech' } };
  let detailState: any = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '初期の目的', notes: '', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method) => method === 'groups.capabilities'
    ? { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw', seatable_profiles: ['luna', 'letter', 'mech'] }
    : detailState;
  let attempts = 0;
  writeImpl = (method, params) => {
    if (method !== 'groups.members.update') throw Error(`unexpected ${method}`);
    attempts++;
    if (attempts === 1) {
      // Another client edited the roster while this sheet was open.
      detailState = {
        ...detailState,
        room: { ...detailState.room, revision: 2, members: [luna, mech] },
        context: { ...detailState.context, purpose: 'サーバー側の目的' },
      };
      throw Object.assign(Error('conflict'), { data: { reason: 'room_membership_conflict' } });
    }
    const room = { ...detailState.room, members: params.members, revision: detailState.room.revision + 1 };
    detailState = { ...detailState, room };
    return { room };
  };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'TextField' && el.props.label === '目的').props.onChangeText('未保存の目的');
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.onPress();
  await settleMore();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));

  const updates = writeCalls.filter((c) => c.method === 'groups.members.update');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].params.expected_revision, 1);
  const memberSheet = elements(tree).find((el) => el.type === 'BottomSheet' && el.props.title === 'メンバーを変更');
  assert.equal(memberSheet.props.visible, true, 'sheet stays open on the refreshed roster');
  assert.ok(textList(tree).some((text) => text.includes('グループの内容を読み込み直しました')));
  assert.ok(textList(tree).some((text) => text.includes('選び直してください')));
  // Fresh roster: 整備 is now an existing checked seat, 広報 is now available again; nothing is silently saved.
  assert.deepEqual(elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox')
    .map((el) => [el.props.accessibilityLabel, el.props.accessibilityState.checked]),
    [['ルナ', true], ['整備', true], ['広報', false]]);
  assert.equal(elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.disabled, true);
  assert.equal(elements(tree).find((el) => el.type === 'TextField' && el.props.label === '目的').props.value, '未保存の目的', 'draft survives conflict refresh');
  assert.ok(readCalls.filter((c) => c.method === 'groups.state').length >= 2, 'conflict re-reads groups.state');

  // Reselect explicitly; the next save uses the refreshed revision and a fresh event id.
  elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '広報').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.onPress();
  await settleMore();
  const after = writeCalls.filter((c) => c.method === 'groups.members.update');
  assert.equal(after.length, 2);
  assert.equal(after[1].params.expected_revision, 2);
  assert.notEqual(after[1].params.event_id, after[0].params.event_id);
  assert.deepEqual(after[1].params.members, [luna, mech, {
    member_id: 'letter', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' },
  }]);
}

// ---------------------------------------------------------------- GroupDetail: peer and lead seats are locked (idle room)
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const peer = { member_id: 'm2', profile: 'remote', handle: 'remote', display_name: '外部', target: {
    kind: 'peer', peer_id: 'peer', installation_id: 'install', profile: 'remote', capability_digest: 'a'.repeat(64),
  } };
  const letter = { member_id: 'm3', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const detailState = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, peer, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '', notes: '', routing: 'lead', lead_member_id: 'm1' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method) => method === 'groups.capabilities'
    ? { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw', seatable_profiles: ['luna', 'letter', 'mech'] }
    : detailState;
  writeImpl = () => { throw Error('no write expected'); };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  const checks = elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox');
  const byPrefix = (prefix: string) => checks.find((el) => String(el.props.accessibilityLabel).startsWith(prefix));
  assert.equal(byPrefix('ルナ').props.accessibilityState.disabled, true, 'lead seat is locked');
  assert.match(String(byPrefix('ルナ').props.accessibilityLabel), /リーダーを変更/);
  assert.equal(byPrefix('外部').props.accessibilityState.disabled, true, 'peer seat is locked');
  assert.match(String(byPrefix('外部').props.accessibilityLabel), /別のゲートウェイ/);
  assert.equal(byPrefix('広報').props.accessibilityState.disabled, false);
  assert.equal(byPrefix('整備').props.accessibilityState.disabled, false);
  byPrefix('ルナ').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(elements(tree).find((el) => el.type === 'Tap' && String(el.props.accessibilityLabel).startsWith('ルナ')).props.accessibilityState.checked, true);
  assert.equal(elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.disabled, true);
}

// ---------------------------------------------------------------- GroupDetail: pending actions mark the room busy in the editor
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const detailState = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '', notes: '', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: true, working: false, blocked: false, counts: {}, pending_actions: [{ kind: 'continue', discussion_event_id: 'e1' }], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method) => method === 'groups.capabilities'
    ? { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw', seatable_profiles: ['luna', 'letter', 'mech'] }
    : detailState;
  writeImpl = () => { throw Error('no write expected'); };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  const mech = elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備');
  assert.equal(mech.props.accessibilityState.disabled, true, 'busy room disables additions');
  assert.ok(textList(tree).some((text) => text.includes('グループで作業中') && text.includes('停止')));
  assert.equal(elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.disabled, true);
}

// ---------------------------------------------------------------- GroupDetail: missing seatable_profiles never fails open; cancel closes
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const detailState = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '', notes: '', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method) => method === 'groups.capabilities'
    ? { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw' }
    : detailState;
  writeImpl = () => { throw Error('no write expected'); };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  const labels = elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox').map((el) => el.props.accessibilityLabel);
  assert.deepEqual(labels, ['ルナ', '広報'], 'missing seatable_profiles offers no new Bot');
  assert.ok(textList(tree).some((text) => text.includes('追加できるボットを確認できませんでした')));
  const cancels = elements(tree).filter((el) => el.type === 'SecondaryButton' && el.props.label === 'キャンセル');
  assert.ok(cancels.length >= 2);
  cancels[cancels.length - 1].props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(elements(tree).find((el) => el.type === 'BottomSheet' && el.props.title === 'メンバーを変更').props.visible, false);
}

// ---------------------------------------------------------------- GroupDetail: capabilities failure stays closed (no edit affordance)
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  readImpl = (method) => {
    if (method === 'groups.capabilities') throw Error('capabilities unavailable');
    return {
      room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
      context: { purpose: '', notes: '', routing: 'everyone', lead_member_id: '' },
      driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
    };
  };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  await settle();
  const tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.ok(textList(tree).includes('メンバーはグループ作成時に決まります。'));
  assert.equal(elements(tree).some((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更'), false);
}

// ---------------------------------------------------------------- useCrewRows: local face meta vs peer isolation
{
  const original = [...profiles];
  profiles.length = 0;
  profiles.push({ name: 'luna', path: '/p/luna', display_name: 'ルナ', description: '観測係', has_avatar: true, ui_meta: { 'hermes-bots': { custom: true, shape: 'yui', color: '#7ABADC' } } });
  mount();
  const rows = useCrewRows([
    { member_id: 'm1', profile: 'luna', display_name: 'ルナ' },
    { member_id: 'm2', profile: 'luna', target: { kind: 'peer' }, display_name: '外部ルナ' },
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].name, rows[0].display_name], ['m1', 'ルナ']);
  assert.equal(rows[0].has_avatar, false, 'never fetches a local avatar under a member id');
  assert.equal(rows[0].ui_meta?.['hermes-bots']?.shape, 'yui');
  assert.equal(rows[0].ui_meta?.['hermes-bots']?.color, '#7ABADC');
  assert.deepEqual([rows[1].name, rows[1].display_name], ['m2', '外部ルナ']);
  assert.notEqual(rows[1].ui_meta?.['hermes-bots']?.color, '#7ABADC', 'peer never borrows local Bot meta');
  profiles.length = 0;
  profiles.push(...original);
}

// ---------------------------------------------------------------- GroupScreen: personal-chat header, radio bottom sheet, single dock
{
  resetCalls();
  const members = [
    { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ' },
    { member_id: 'm2', profile: 'mech', handle: 'mech', display_name: '整備' },
  ];
  const roomState = {
    room: { room_id: 'r1', name: '観測会準備室', members },
    context: { purpose: '観測会', notes: '', routing: 'lead', lead_member_id: 'm1' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  const apiCalls: string[] = [];
  roomHook = {
    state: roomState, events: [], error: '', loaded: true, refresh: noop,
    api: {
      send: async () => { apiCalls.push('send'); }, stop: async () => { apiCalls.push('stop'); },
      approve: async () => { apiCalls.push('approve'); }, continue: async () => { apiCalls.push('continue'); },
      retry: async () => { apiCalls.push('retry'); }, discard: async () => { apiCalls.push('discard'); },
      upload: async () => ({ attachment_id: 'a1', name: 'f', mime: 'text/plain', kind: 'file', size: 1 }),
    },
  };
  mount();
  let tree = GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  assert.equal(elements(tree).some((el) => el.type === 'MockPage'), false);
  const nameTap = elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '観測会準備室の詳細を開く');
  assert.ok(nameTap, 'group name is the centred header target');
  nameTap.props.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'GroupDetail', params: { groupId: 'r1', profile: undefined } });
  assert.ok(elements(nameTap).some((el) => el.type === FaceCluster && el.props.size === 48), 'the face disc and the name are one button');
  assert.ok(nameTap.props.style.minHeight >= 48 && nameTap.props.style.minWidth >= 48);
  const subTap = elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === 'グループチャット · 2人。グループの詳細を開く');
  assert.ok(subTap, 'sub line shows the group subtitle');
  assert.equal(subTap.props.style.minHeight, 48);
  assert.ok(elements(tree).some((el) => el.type === 'Tap' && el.props.accessibilityLabel === '戻る'));
  assert.ok(elements(tree).some((el) => el.type === 'Tap' && el.props.accessibilityLabel === 'この会話を検索'));
  assert.equal(elements(tree).filter((el) => el.type === 'FlatList').length, 1);
  assert.ok(elements(tree).some((el) => el.type === 'View' && el.props.style?.marginTop === 160), 'content starts below the 136 dp chat header');

  const menu = findType(tree, 'AttachMenu');
  menu.props.onPick('image');
  assert.equal(attachment, 'image');
  const tool = { toolId: 'tool-1' };
  const toolRow = findType(tree, 'FlatList').props.renderItem({
    index: 0, item: { key: 'msg-1', kind: 'bot', member: members[0], attachments: [], tools: [tool] },
  });
  findType(toolRow, 'ToolRow').props.onOpen();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(findType(tree, 'ToolDetailSheet').props.tool, tool);
  findType(tree, 'ToolDetailSheet').props.onClose();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(findType(tree, 'ToolDetailSheet').props.tool, null);
  assert.ok(elements(tree).some(el => el.props.accessibilityLabel === 'メンバー'));

  // the recipient pill opens the radio-style bottom sheet instead of a popover
  let pill = elements(tree).find((el) => el.type === 'Tap' && typeof el.props.accessibilityLabel === 'string' && el.props.accessibilityLabel.startsWith('宛先:'));
  assert.equal(pill.props.accessibilityLabel, '宛先: 指名しない。タップで変更');
  assert.ok(textList(pill).includes('指名しない'));
  pill.props.onPress();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  let sheet = findType(tree, 'BottomSheet');
  assert.ok(sheet && sheet.props.visible && sheet.props.title === '回答者を選択');
  const rows = elements(tree).filter((el) => el.type === RadioRow);
  assert.deepEqual(rows.map((r) => r.props.title), ['指名しない', '全員', 'ルナ', '整備']);
  assert.equal(rows[0].props.checked, true);
  assert.equal(rows[0].props.sub, routingSummary('lead', members, 'm1'));
  assert.equal(rows[1].props.sub, '2人全員が回答します');
  assert.ok(String(rows[2].props.sub).includes('@luna'));
  assert.ok(rows[2].props.sub.includes('リーダー'));
  rows[2].props.onPress();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  sheet = findType(tree, 'BottomSheet');
  assert.equal(sheet.props.visible, false);
  pill = elements(tree).find((el) => el.type === 'Tap' && typeof el.props.accessibilityLabel === 'string' && el.props.accessibilityLabel.startsWith('宛先:'));
  assert.equal(pill.props.accessibilityLabel, '宛先: ルナ。タップで変更');
  assert.ok(textList(pill).includes('ルナ'));

  // The jump button appears only when away, and stays out of the search bar's way.
  const jump = () => find(tree, (el) => el.type === JumpToLatest);
  assert.equal(jump(), undefined);
  reading.awayFromLatest = true;
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  const props = jump().props;
  const panelBottom = 300;
  const tight = { ...props, above: 852 - panelBottom - 53, topInset: panelBottom };
  assert.equal(JumpToLatest(tight), null, 'keyboard and panel leave too little space for the button');
  assert.ok(JumpToLatest({ ...tight, above: tight.above - 1 }));
  const button = findType(JumpToLatest(props), 'Tap');
  assert.equal(button.props.accessibilityLabel, '最新へジャンプ');
  assert.equal(button.props.children.props.name, 'arrow-down');
  button.props.onPress();
  assert.equal(reading.jumpToLatest.mock.calls.length, 1);
  flashNote = '添付できません';
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(jump(), undefined, 'do not cover the notice above the composer');
  flashNote = '';

  // single composer dock remains (one InputBar) and search still opens in that dock
  assert.equal(elements(tree).filter((el) => el.type === 'InputBar').length, 1);
  const searchTap = elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === 'この会話を検索');
  searchTap.props.onPress();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.ok(elements(tree).some((el) => el.type === 'FindBar'));
  assert.equal(jump(), undefined);
  const close = elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '検索を閉じる');
  assert.ok(close);
  close.props.onPress();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(elements(tree).some((el) => el.type === 'FindBar'), false);
  assert.ok(jump());
}

// ---------------------------------------------------------------- GroupScreen: a removed destination is safely corrected, never silently broadcast
{
  resetCalls();
  draftText = '';
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const sent: any[] = [];
  roomHook = {
    state: {
      room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1 },
      context: { purpose: '', notes: '', routing: 'everyone', lead_member_id: '' },
      driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
    },
    events: [], error: '', loaded: true, refresh: noop,
    api: {
      send: async (...args: any[]) => { sent.push(args); return { client_event_id: args[2] }; },
      stop: async () => {}, approve: async () => {}, continue: async () => {}, retry: async () => {}, discard: async () => {},
      upload: async () => ({ attachment_id: 'a1', name: 'f', mime: 'text/plain', kind: 'file', size: 1 }),
    },
  };
  mount();
  let tree = GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  let pill = elements(tree).find((el) => el.type === 'Tap' && String(el.props.accessibilityLabel).startsWith('宛先:'));
  pill.props.onPress();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === RadioRow && el.props.title === 'ルナ').props.onPress();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  pill = elements(tree).find((el) => el.type === 'Tap' && String(el.props.accessibilityLabel).startsWith('宛先:'));
  assert.equal(pill.props.accessibilityLabel, '宛先: ルナ。タップで変更');
  draftText = 'ルナだけに届けたい用事';
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(findType(tree, 'InputBar').props.canSend, true);

  // The targeted member leaves the group while the draft is in progress.
  roomHook.state = { ...roomHook.state, room: { ...roomHook.state.room, revision: 2, members: [letter] } };
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  pill = elements(tree).find((el) => el.type === 'Tap' && String(el.props.accessibilityLabel).startsWith('宛先:'));
  assert.equal(pill.props.accessibilityLabel, '宛先: 指名しない。タップで変更', 'stale destination is corrected off the removed handle');
  assert.equal(findType(tree, 'InputBar').props.canSend, false, 'the still-addressed draft cannot be sent until a destination is chosen');
  assert.ok(textList(tree).some((text) => text.includes('選択していた宛先のメンバーがグループから外れました')));
  findType(tree, 'InputBar').props.onSend();
  await settle();
  assert.equal(sent.length, 0, 'no silent send after the target disappeared');

  // Explicitly choosing 指名しない clears the guard and sends without a mention.
  pill.props.onPress();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === RadioRow && el.props.title === '指名しない').props.onPress();
  tree = rerender(() => GroupScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(elements(tree).some((el) => typeof el.props.children === 'string' && el.props.children.includes('選択していた宛先')), false);
  assert.equal(findType(tree, 'InputBar').props.canSend, true);
  findType(tree, 'InputBar').props.onSend();
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1], 'ルナだけに届けたい用事');
  draftText = '';
}

// ---------------------------------------------------------------- GroupDetail: reload merge keeps local fields only (fresh routing/notes win)
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const mech = { member_id: 'mech', profile: 'mech', handle: 'mech', display_name: '整備', target: { kind: 'local', profile: 'mech' } };
  let detailState: any = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '元の目的', notes: '元のメモ', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method) => method === 'groups.capabilities'
    ? { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw', seatable_profiles: ['luna', 'mech'] }
    : detailState;
  writeImpl = (method, params) => {
    if (method === 'groups.members.update') {
      const room = { ...detailState.room, members: params.members, revision: detailState.room.revision + 1 };
      // Another client also changed the saved context while this roster edit was in flight.
      detailState = {
        ...detailState, room,
        context: { purpose: '別画面の目的', notes: '別画面のメモ', routing: 'lead', lead_member_id: 'm2' },
      };
      return { room };
    }
    if (method === 'groups.context') {
      const context = {
        purpose: params.purpose, notes: params.notes,
        routing: params.routing ?? detailState.context.routing,
        lead_member_id: params.routing !== undefined ? (params.lead_member_id ?? '') : detailState.context.lead_member_id,
      };
      detailState = { ...detailState, context };
      return { context };
    }
    throw Error(`unexpected ${method}`);
  };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  elements(tree).find((el) => el.type === 'TextField' && el.props.label === '目的').props.onChangeText('ローカル目的');
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.onPress();
  await settleMore();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.equal(elements(tree).find((el) => el.type === 'TextField' && el.props.label === '目的').props.value, 'ローカル目的');
  assert.equal(elements(tree).find((el) => el.type === 'AreaField' && el.props.label === '共有メモ').props.value, '別画面のメモ', 'untouched notes pick up the remote value');
  const radios = elements(tree).filter((el) => el.type === RadioRow);
  assert.equal(radios.find((el) => el.props.title === 'リーダーが選択').props.checked, true, 'untouched routing picks up the remote value');
  assert.equal(findType(tree, 'CrewPicker').props.value, 'm2');

  findType(tree, 'MockPage').props.act.onPress();
  await settleMore();
  const contextWrite = writeCalls.find((call) => call.method === 'groups.context');
  assert.ok(contextWrite);
  assert.equal(contextWrite.params.purpose, 'ローカル目的');
  assert.equal(contextWrite.params.notes, '別画面のメモ');
  assert.equal(contextWrite.params.routing, undefined, 'stale routing is never sent over the remote routing');
  assert.equal(contextWrite.params.lead_member_id, undefined);
}

// ---------------------------------------------------------------- GroupDetail: removed unsaved leader restores saved routing + guidance
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const mech = { member_id: 'm3', profile: 'mech', handle: 'mech', display_name: '整備', target: { kind: 'local', profile: 'mech' } };
  let detailState: any = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter, mech], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '', notes: '', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: false, working: false, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  readImpl = (method) => method === 'groups.capabilities'
    ? { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw', seatable_profiles: ['luna', 'letter', 'mech'] }
    : detailState;
  writeImpl = (method, params) => {
    if (method !== 'groups.members.update') throw Error(`unexpected ${method}`);
    const room = { ...detailState.room, members: params.members, revision: detailState.room.revision + 1 };
    detailState = {
      ...detailState, room,
      context: { purpose: '', notes: '', routing: 'lead', lead_member_id: 'm2' },
    };
    return { room };
  };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  elements(tree).find((el) => el.type === RadioRow && el.props.title === 'リーダーが選択').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.equal(findType(tree, 'CrewPicker').props.value, 'm1');
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === 'ルナ').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.onPress();
  await settleMore();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1', profile: 'luna' } } } as any));
  assert.equal(elements(tree).find((el) => el.type === 'BottomSheet' && el.props.title === 'メンバーを変更').props.visible, false);
  assert.ok(textList(tree).some((text) => text.includes('リーダーを選び直してください')), 'removed unsaved leader shows reselect guidance');
  const radios = elements(tree).filter((el) => el.type === RadioRow);
  assert.equal(radios.find((el) => el.props.title === 'リーダーが選択').props.checked, true, 'saved lead routing stays');
  assert.equal(findType(tree, 'CrewPicker').props.value, 'm2', 'latest saved leader is restored, not the removed one');
  assert.equal(findType(tree, 'MockPage').props.act.disabled, true, 'restored draft has no stale local routing change');
}

// ---------------------------------------------------------------- GroupDetail editor: manual 再読み込み while busy recovers after error
{
  resetCalls();
  const luna = { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } };
  const letter = { member_id: 'm2', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } };
  const mech = { member_id: 'mech', profile: 'mech', handle: 'mech', display_name: '整備', target: { kind: 'local', profile: 'mech' } };
  let detailState: any = {
    room: { room_id: 'r1', name: '観測会準備室', members: [luna, letter], revision: 1, authority_gateway_id: 'gw', authority_epoch: 1, created_at: 1, updated_at: 1 },
    context: { purpose: '', notes: '', routing: 'everyone', lead_member_id: '' },
    driver_status: { running: true, working: true, blocked: false, counts: {}, pending_actions: [], routing_modes: ['everyone', 'lead'], peer_routes: [] },
  };
  let failState = false;
  readImpl = (method) => {
    if (method === 'groups.capabilities') {
      return { driver: true, methods: ['groups.members.update'], authority_gateway_id: 'gw', seatable_profiles: ['luna', 'letter', 'mech'] };
    }
    assert.equal(method, 'groups.state');
    if (failState) throw Error('offline');
    return detailState;
  };
  writeImpl = (method, params) => {
    if (method !== 'groups.members.update') throw Error(`unexpected ${method}`);
    const room = { ...detailState.room, members: params.members, revision: detailState.room.revision + 1 };
    detailState = { ...detailState, room };
    return { room };
  };
  mount();
  GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any);
  await settle();
  let tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'TextButton' && el.props.label === 'メンバーを変更').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '整備').props.accessibilityState.disabled, true);
  let reload = elements(tree).find((el) => el.type === 'TextButton' && el.props.accessibilityLabel === '再読み込み');
  assert.ok(reload && reload.props.disabled === false, 'busy editor offers manual 再読み込み');

  failState = true;
  reload.props.onPress();
  await settleMore();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.match(String(elements(tree).find((el) => el.type === 'FieldNote' && el.props.alert === true).props.children), /読み込めませんでした/);
  assert.equal(elements(tree).find((el) => el.type === 'BottomSheet' && el.props.title === 'メンバーを変更').props.visible, true, 'sheet stays open after reload error');
  reload = elements(tree).find((el) => el.type === 'TextButton' && el.props.accessibilityLabel === '再読み込み');
  assert.equal(reload.props.disabled, false, 'reload can be retried after an error');

  // The background work finished and another client changed the roster/revision meanwhile.
  failState = false;
  detailState = {
    ...detailState,
    room: { ...detailState.room, members: [luna, mech], revision: 2 },
    driver_status: { ...detailState.driver_status, running: false, working: false },
  };
  reload.props.onPress();
  await settleMore();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  assert.equal(elements(tree).some((el) => el.type === 'FieldNote' && el.props.alert === true), false, 'error clears after successful reload');
  assert.ok(textList(tree).some((text) => text.includes('最新の状態を読み込みました')));
  const freshChecks = elements(tree).filter((el) => el.type === 'Tap' && el.props.accessibilityRole === 'checkbox');
  assert.deepEqual(freshChecks.map((el) => [el.props.accessibilityLabel, el.props.accessibilityState.checked, el.props.accessibilityState.disabled]),
    [['ルナ', true, false], ['整備', true, false], ['広報', false, false]], 'fresh roster/choices are enabled after work completes');
  elements(tree).find((el) => el.type === 'Tap' && el.props.accessibilityLabel === '広報').props.onPress();
  tree = rerender(() => GroupDetailScreen({ navigation: nav, route: { params: { groupId: 'r1' } } } as any));
  elements(tree).find((el) => el.type === 'PrimaryButton' && el.props.accessibilityLabel === 'メンバーを保存').props.onPress();
  await settleMore();
  const updates = writeCalls.filter((call) => call.method === 'groups.members.update');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].params.expected_revision, 2, 'save uses the freshly reloaded revision');
  assert.deepEqual(updates[0].params.members, [luna, mech, {
    member_id: 'letter', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' },
  }]);
}

console.log('test-group-pages: GroupNew / GroupDetail / GroupScreen mock pages passed');
