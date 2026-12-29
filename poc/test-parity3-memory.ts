// bun poc/test-parity3-memory.ts — regression for #259 parity 3 (memory):
// share confirmation sheet from the map menu, list row and profile menu; actual
// share-code scope/read-only/caution copy; snapshot guards for profile/account/
// stale/blur/lock/background/disconnect; unified read-talk-cut action labels/order;
// and list priority (search → memory rows → share/import rows).
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import type { MemoryCard, MemoryGraph, MemoryNode } from '../src/features/memory/memory-logic';

const noop = () => {};
const NOW = 1_800_000_000;
const DAY = 86_400;

// ---------------------------------------------------------------- hook harness
const hookSlots: any[] = [];
let hookCursor = 0;
const react = await import('react');
mock.module('react', () => ({
  ...react,
  useState(initial: any) {
    const i = hookCursor++;
    if (!(i in hookSlots)) hookSlots[i] = typeof initial === 'function' ? initial() : initial;
    return [hookSlots[i], (next: any) => {
      hookSlots[i] = typeof next === 'function' ? next(hookSlots[i]) : next;
    }];
  },
  useRef(initial: any) {
    const i = hookCursor++;
    if (!(i in hookSlots)) hookSlots[i] = { current: initial };
    return hookSlots[i];
  },
  useMemo(fn: () => any) { return fn(); },
  useCallback(fn: any) { return fn; },
  useEffect() {},
  useLayoutEffect() {},
  useSyncExternalStore(_subscribe: unknown, read: () => any) { return read(); },
}));

// ---------------------------------------------------------------- mutable platform state
let isFocused = true;
let detailDeleted = false, leftDetail = false;
let focusFns: ((() => (() => void) | void))[] = [];
const appState = {
  currentState: 'active' as string,
  addEventListener: () => ({ remove: noop }),
};
let lockCovered = false;
let lockState: any = {
  settings: { enabled: false, grace: '0' }, locked: false, since: null, busy: false, error: '', celebrating: false,
};
let authSnap: any = {
  state: 'connected', demo: false, origin: 'https://example.test', username: 'user', issuer: 'issuer',
  subject: 'subject', profiles: [],
};
const toasts: string[] = [];
const navs: { name: string; params: any }[] = [];
const deletes: string[] = [];
const clipboard: string[] = [];
let clipboardFails = false;
const loadQueue: (() => Promise<any>)[] = [];
let defaultGraph: MemoryGraph = { nodes: [], edges: [], cards: [], hasMemoryCards: true, clusters: [], stats: {} };
let asyncWrites: [string, string][] = [];
let secureWrites: [string, string][] = [];

mock.module('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
mock.module('@react-navigation/native', () => ({
  useIsFocused: () => isFocused,
  useFocusEffect: (fn: () => (() => void) | void) => { focusFns.push(fn); },
}));
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView',
  FlatList: 'FlatList', KeyboardAvoidingView: 'KeyboardAvoidingView',
  StyleSheet: { absoluteFill: {} },
  AccessibilityInfo: { announceForAccessibility: noop },
  AppState: appState,
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
mock.module('../src/theme', () => ({
  useTheme: () => ({
    theme: {
      dark: false, bg: '#fff', surface: '#fff', fill: '#eee', fill2: '#eee', line: '#ddd',
      fg: '#111', fg2: '#555', inv: '#111', invfg: '#fff', warn: '#c00', red: '#c00', green: '#171',
      badge: '#00f', elevSoft: {}, elev2: {},
    },
  }),
  fontStyle: () => ({}),
  TABULAR_NUMS: {},
  agentColor: (color: string) => color,
  agentSurface: () => '#fff',
}));
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', BottomSheet: 'BottomSheet', ConfirmDialog: 'ConfirmDialog',
  PressableRow: 'PressableRow', Spinner: 'Spinner', Tap: 'Tap', hapticSuccess: noop,
  EmptyState: 'EmptyState', HeaderBack: 'HeaderBack', HeaderCircleButton: 'HeaderCircleButton',
  useHeaderPad: () => 0, useKeyboardHeight: () => 0,
}));
mock.module('../src/features/lock/lock-store', () => ({
  useLockCovered: () => lockCovered,
  useLock: () => lockState,
  getLock: () => lockState,
}));
mock.module('../src/features/bots/avatar-draft', () => ({ agentFaceColor: () => '#E5C98B' }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: 'BotIcon' }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: 'BotAvatar' }));
mock.module('../src/features/bots/Toast', () => ({
  useToast: () => ({ show: (message: string) => { toasts.push(message); }, node: null }),
}));
mock.module('../src/features/bots/use-bot', () => ({
  liveBotSession: { get: () => undefined },
  useBot: () => ({
    name: 'テスト', tag: 'テスト用', face: 'sora',
    row: detailDeleted ? undefined : { name: 'bot', model: '', provider: '', skill_count: 1, description: '', path: '/p/bot', ui_meta: {} },
    meta: { color: '#E5C98B', outline: null, pinned: false, hidden: false, sectionId: null, sectionName: null },
  }),
}));
mock.module('../src/features/bots/skills-logic', () => ({
  verifyMemorySkill: async () => ({ ok: true }),
}));
mock.module('../src/features/bots/bot-actions', () => ({
  guardMessage: (e: unknown) => String(e),
  useBotActions: () => ({ saveMeta: async () => ({}), deleteBot: async () => {
    detailDeleted = true;
    return { settlementPending: true, retryCommand: 'hermes profile purge-identity bot' };
  } }),
}));
mock.module('../src/features/bots/guard-message', () => ({
  canWriteProfile: () => true,
  TEST_MODE_NOTICE: 'テストモードです。表示だけで、書き込みは止めています。',
  guardMessage: (e: unknown) => String(e),
}));
let capturedDetailMenu: any = null;
mock.module('../src/features/bots/BotMenuSheet', () => ({
  BotDetailMenu: (props: any) => { capturedDetailMenu = props; return 'BotDetailMenu'; },
  DeleteBotDialog: 'DeleteBotDialog',
  ProfileDeletePendingDialog: 'ProfileDeletePendingDialog',
  FolderSheet: 'FolderSheet',
}));
mock.module('../src/features/bots/bot-parts', () => ({
  CardRow: 'CardRow', EffortSlider: 'EffortSlider', NoticeBar: 'NoticeBar', PaperHeading: 'PaperHeading',
}));
mock.module('../src/features/bots/bots-store', () => ({
  updateBotsLocal: async (fn: any) => fn({ folders: [], notify: {}, seen: {}, sessionSeen: {}, collapsed: {} }),
  useBotsLocal: () => ({ folders: [], notify: {}, seen: {}, sessionSeen: {}, collapsed: {} }),
  useRosterStatus: () => ({}),
}));
mock.module('../src/features/bots/team-model', () => ({ mateStateForBot: () => 'idle' }));
mock.module('../src/features/agent-world/react', () => ({
  WorldSceneLayer: 'WorldSceneLayer',
  useAgentWorldFocus: () => false,
  useAgentWorld: () => ({ world: { mates: [] }, invalidate: noop }),
}));
mock.module('../src/features/chat/hooks/useModelOptions', () => ({
  useModelOptions: () => ({ providers: [], model: '', provider: '', ready: true, error: null }),
}));
mock.module('../src/features/chat/logic/api', () => ({
  getProfileReasoning: async () => 'medium',
  setProfileReasoning: async () => ({}),
  shortModelName: (model: string) => model,
}));
mock.module('../src/features/notifications/use-push', () => ({ syncBotMutes: noop }));
mock.module('../src/config/release', () => ({ pushEnabled: false }));
mock.module('../src/hermes/computer/display-api', () => ({ displayStatus: async () => ({ running: false }) }));
mock.module('../src/hermes/connectors/connectors-api', () => ({
  listConnectors: async () => ({ available: false, connectors: [] }),
  listMcpServers: async () => ({ servers: [] }),
}));
mock.module('../src/hermes/connectors/connectors-format', () => ({ appPhase: () => 'connected' }));
mock.module('../src/hermes/bots/local-state', () => ({
  folderChoices: () => [], notifyOn: () => true, setNotify: (s: any) => s, unreadCount: () => 0,
}));
mock.module('../src/hermes/kanban/kanban-api', () => ({
  createKanbanApi: () => ({ fetchAssignees: async () => [], dispose: noop }),
}));
mock.module('../src/features/kanban/kanban-logic', () => ({ openTaskCount: () => 0 }));
mock.module('../src/hermes/routines/routines-api', () => ({
  fetchRoutines: async () => [], routineScope: (profile: string) => profile,
}));
mock.module('../src/hermes/vault/vault-api', () => ({ listVault: async () => [] }));
mock.module('../src/hermes/client-context', () => ({
  useHermesClient: () => client,
  useAuthState: () => authSnap,
  useProfiles: () => [],
}));
const client = {
  getSnapshot: () => authSnap,
  requestJson: async () => { throw Error('No HTTP session'); },
  readRpc: async () => ({}),
  writeRpc: async () => ({}),
  refreshProfiles: async () => [],
  reconnect: async () => {},
  onEvent: () => noop,
};
mock.module('../src/hermes/bots/memory-api', () => {
  class FakeMemoryDeleteError extends Error {}
  return {
    loadMemoryGraph: async () => {
      const next = loadQueue.shift();
      if (next) return next();
      return { graph: defaultGraph, limits: { memory: 2200, profile: 1375 } };
    },
    fetchMemoryGraph: async () => defaultGraph,
    deleteLearningNode: async (_client: unknown, _profile: string, id: string) => {
      deletes.push(id);
      return { ok: true };
    },
    MemoryDeleteError: FakeMemoryDeleteError,
    formatMemoryDeleteError: () => '',
    memoryDeleteKind: (id: string) => (id.startsWith('memory:') ? 'memory' : 'skill'),
    MemoryUnavailable: class extends Error {},
  };
});
mock.module('../src/navigation/tabs', () => ({ homeLink: (link: unknown) => link }));
mock.module('../src/features/bots/ApprovalRow', () => ({ ApprovalRow: 'ApprovalRow' }));
mock.module('../src/storage/prefs-store', () => ({ getPrefs: () => ({}) }));
mock.module('../src/features/memory/starmap/StarMap', () => ({ StarMap: 'StarMap' }));
mock.module('../src/features/memory/starmap/ShareControls', () => ({ ShareSheet: 'ShareSheet' }));
mock.module('expo-clipboard', () => ({
  setStringAsync: async (value: string) => {
    if (clipboardFails) throw Error('copy failed');
    clipboard.push(value);
    return true;
  },
}));
mock.module('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async () => null,
    setItem: async (key: string, value: string) => { asyncWrites.push([key, value]); },
    removeItem: async () => {},
    getAllKeys: async () => [],
    multiRemove: async () => {},
  },
}));
mock.module('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async (key: string, value: string) => { secureWrites.push([key, value]); },
  deleteItemAsync: async () => {},
}));
mock.module('expo-crypto', () => ({
  getRandomBytesAsync: async (length: number) => new Uint8Array(length).fill(7),
  CryptoDigestAlgorithm: {},
  digest: async () => new Uint8Array(32),
  randomUUID: () => '00000000-0000-4000-8000-000000000000',
}));

// ---------------------------------------------------------------- real modules under test
const { MemoryScreen } = await import('../src/features/memory/MemoryScreen');
const { BotDetailScreen } = await import('../src/features/bots/BotDetailScreen');
const {
  encodeMemoryShareCode, MEMORY_SHARE_TITLE, MEMORY_SHARE_SCOPE_NOTE, MEMORY_SHARE_READONLY_NOTE, MEMORY_SHARE_SECRET_NOTE,
} = await import('../src/features/memory/MemoryShareSheet');
const { encodeShareCode, decodeShareCode } = await import('../src/features/memory/starmap/share-code');
const { toStarmapGraph } = await import('../src/features/memory/starmap/graph');
const { currentAccount, enterDemoAccount } = await import('../src/storage/account-data');
const { buildMemoryTalkDraft } = await import('../src/features/memory/memory-list');

// ---------------------------------------------------------------- tree helpers
function collect(node: any, out: any[] = []): any[] {
  if (node == null || typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return out;
  if (Array.isArray(node)) { for (const item of node) collect(item, out); return out; }
  if (typeof node !== 'object') return out;
  if (typeof node.type === 'function') { collect(node.type(node.props), out); return out; }
  if (node.props) { out.push(node); collect(node.props.children, out); }
  return out;
}
function propsOf(tree: any): any[] { return collect(tree).map((el) => el.props); }
function textOf(node: any): string[] {
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(textOf);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return textOf(node.type(node.props));
  return textOf(node.props?.children);
}
function byLabel(tree: any, label: string) {
  return propsOf(tree).find((p) => p.accessibilityLabel === label);
}
function byLabelPrefix(tree: any, prefix: string) {
  return propsOf(tree).find((p) => typeof p.accessibilityLabel === 'string' && p.accessibilityLabel.startsWith(prefix));
}
function findSheet(tree: any, title: string = MEMORY_SHARE_TITLE) {
  return propsOf(tree).find((p) => p.title === title && p.visible === true && typeof p.onClose === 'function');
}
function sheetOf(tree: any, title: string = MEMORY_SHARE_TITLE) {
  const sheet = findSheet(tree, title);
  assert.ok(sheet, `sheet ${title} is visible`);
  return sheet;
}
function sheetCopyButton(tree: any, title = MEMORY_SHARE_TITLE) {
  const sheet = sheetOf(tree, title);
  const button = propsOf(sheet.children).find((p) => p.accessibilityLabel === '共有コードをコピー');
  assert.ok(button && typeof button.onPress === 'function', 'share copy button');
  return button;
}
function actionTexts(tree: any) {
  return textOf(tree).filter((t) => ['読む・編集', 'これについて話す', '削除', 'アーカイブ'].includes(t));
}

// ---------------------------------------------------------------- fixtures
const memNode = (id: string, over: Partial<MemoryNode> = {}): MemoryNode => ({
  id, label: id, kind: 'memory', memorySource: 'memory', category: null, useCount: 0,
  timestamp: NOW - 100, state: 'active', createdBy: null, pinned: false, ...over,
});
const card = (index: number, source: 'memory' | 'profile', title: string, body: string, fingerprint: string | null, timestamp: number): MemoryCard => ({
  index, source, title, body, bodyComplete: true, fingerprint, timestamp,
});
const graphOf = (nodes: MemoryNode[], cards: MemoryCard[]): MemoryGraph => ({
  nodes, edges: [{ source: nodes[0].id, target: nodes[1]?.id ?? nodes[0].id }].filter((e) => e.source !== e.target),
  cards, hasMemoryCards: true, clusters: [], stats: {},
});
const mainGraph = graphOf([
  memNode('memory:memory:0:fpA', { label: '記憶A', memorySource: 'memory', timestamp: NOW - 1 * DAY }),
  memNode('skill-1', { label: 'スキル一', kind: 'skill', timestamp: NOW - 2 * DAY }),
], [
  card(0, 'memory', '記憶A', 'A本文', 'fpA', NOW - 1 * DAY),
]);
const expectedCode = encodeShareCode(toStarmapGraph(mainGraph));
for (const separator of ['\n', '\r\n', '\u2028']) {
  const label = `先頭行${separator}非公開の内容`;
  const source = graphOf([memNode('m', { label })], []);
  assert.equal(decodeShareCode(encodeMemoryShareCode(source)).nodes[0].label, '先頭行');
  assert.equal(source.nodes[0].label, label, 'sharing does not change the live graph');
}

// ---------------------------------------------------------------- MemoryScreen harness
function renderMemory(profile = 'bot') {
  hookCursor = 0;
  focusFns = [];
  return MemoryScreen({
    navigation: {
      navigate: (name: string, params: any) => navs.push({ name, params }),
      popTo: noop,
      goBack: noop,
    },
    route: { params: { profile } },
  } as never);
}
let leaveMemory: (() => void) | undefined;
let memoryFocusFns: ((() => (() => void) | void))[] = [];
async function bootMemory(graph: MemoryGraph = mainGraph) {
  hookSlots.length = 0;
  hookCursor = 0;
  isFocused = true;
  appState.currentState = 'active';
  lockCovered = false;
  lockState = { settings: { enabled: false, grace: '0' }, locked: false, since: null, busy: false, error: '', celebrating: false };
  authSnap = {
    state: 'connected', demo: false, origin: 'https://example.test', username: 'user', issuer: 'issuer',
    subject: 'subject', profiles: [],
  };
  clipboard.length = 0;
  clipboardFails = false;
  toasts.length = 0;
  navs.length = 0;
  deletes.length = 0;
  loadQueue.length = 0;
  defaultGraph = graph;
  renderMemory();
  memoryFocusFns = [...focusFns];
  const cleanups = memoryFocusFns.map((fn) => fn());
  const fns = cleanups.filter((x): x is () => void => typeof x === 'function');
  leaveMemory = () => fns.forEach((fn) => fn());
  await Bun.sleep(0);
  return renderMemory();
}

// ---------------------------------------------------------------- 1. share confirmation (list → sheet → copy)
{
  let tree = await bootMemory();
  byLabel(tree, 'リスト表示').onPress();
  tree = renderMemory();
  assert.equal(clipboard.length, 0, 'nothing copied on open');
  byLabel(tree, '共有コードをコピー').onPress();
  tree = renderMemory();
  assert.equal(clipboard.length, 0, 'list copy now opens the confirmation sheet first');
  const sheet = sheetOf(tree);
  const sheetText = textOf(sheet.children).join('\n');
  assert.ok(sheetText.includes(expectedCode), 'sheet shows the exact HML code before copy');
  assert.ok(sheetText.includes(MEMORY_SHARE_SCOPE_NOTE), 'sheet shows the real scope note');
  for (const word of ['スキル名', '記憶の先頭行（最大64文字）', 'カテゴリ', '使用回数', '時期', '関連', '記憶の本文や会話は含まれません', '共有先にご注意ください']) {
    assert.ok(sheetText.includes(word), `scope mentions ${word}`);
  }
  assert.ok(!sheetText.includes('関係だけ'), 'does not repeat the mock-only claim');
  assert.ok(sheetText.includes(MEMORY_SHARE_READONLY_NOTE) && sheetText.includes('閲覧専用'), 'read-only notice');
  assert.ok(sheetText.includes(MEMORY_SHARE_SECRET_NOTE) && sheetText.includes('秘密情報'), 'secret caution');
  assert.ok(sheetText.includes('共有コード'), 'code card label');
  assert.equal(byLabel(tree, '共有コードを表示中') !== undefined, true, 'trigger label does not duplicate the copy action');
  const copy = sheetCopyButton(tree);
  await copy.onPress();
  await Bun.sleep(0);
  assert.deepEqual(clipboard, [expectedCode], 'copy writes the code only after confirmation');
  assert.ok(toasts.includes('共有コードをコピーしました'));
}

// List priority: search → memory rows → share/import rows.
{
  let tree = await bootMemory();
  byLabel(tree, 'リスト表示').onPress();
  tree = renderMemory();
  const props = propsOf(tree);
  const search = props.findIndex((p) => p.placeholder === '記憶を検索');
  const row = props.findIndex((p) => typeof p.accessibilityLabel === 'string' && p.accessibilityLabel.startsWith('記憶A、'));
  const share = props.findIndex((p) => p.accessibilityLabel === '共有コードをコピー');
  const importRow = props.findIndex((p) => p.accessibilityLabel === '共有された地図を読み込む');
  assert.ok(search >= 0 && row > search && share > row && importRow > share, 'list keeps search and memory rows first');
}

// ---------------------------------------------------------------- 2. map menu also goes through the sheet
{
  let tree = await bootMemory();
  byLabel(tree, '地図の操作').onPress();
  tree = renderMemory();
  byLabel(tree, '共有コードをコピー').onPress();
  tree = renderMemory();
  assert.equal(clipboard.length, 0, 'map copy does not copy directly');
  assert.ok(textOf(sheetOf(tree).children).join('\n').includes(expectedCode));
}

// ---------------------------------------------------------------- 3. action labels/order unified (map card + list sheet)
{
  let tree = await bootMemory();
  const star = propsOf(tree).find((p) => p.graph && p.onSelect);
  assert.ok(star);
  star.onSelect('memory:memory:0:fpA');
  tree = renderMemory();
  const selected = propsOf(tree).find((p) => p.graph && p.onSelect);
  assert.ok(selected.footerTop, 'selected map card shown');
  assert.deepEqual(actionTexts(selected.footerTop), ['読む・編集', 'これについて話す', '削除'], 'map memory card order/labels');
  selected.onSelect('skill-1');
  tree = renderMemory();
  const selectedSkill = propsOf(tree).find((p) => p.graph && p.onSelect);
  assert.deepEqual(actionTexts(selectedSkill.footerTop), ['読む・編集', 'これについて話す', 'アーカイブ'], 'map skill card order/labels');

  byLabel(tree, 'リスト表示').onPress();
  tree = renderMemory();
  byLabelPrefix(tree, '記憶A、').onPress();
  tree = renderMemory();
  let listSheet = sheetOf(tree, '記憶A');
  assert.deepEqual(actionTexts(listSheet.children), ['読む・編集', 'これについて話す', '削除'], 'list memory menu order/labels');
  listSheet.onClose();
  tree = renderMemory();
  byLabelPrefix(tree, 'スキル一、').onPress();
  tree = renderMemory();
  listSheet = sheetOf(tree, 'スキル一');
  assert.deepEqual(actionTexts(listSheet.children), ['読む・編集', 'これについて話す', 'アーカイブ'], 'list skill menu order/labels');
}

// ---------------------------------------------------------------- 4. guards: disconnect / blur / lock / background / stale / profile / account / imported
const openSheet = async (graph: MemoryGraph = mainGraph) => {
  let tree = await bootMemory(graph);
  byLabel(tree, 'リスト表示').onPress();
  tree = renderMemory();
  byLabel(tree, '共有コードをコピー').onPress();
  tree = renderMemory();
  sheetOf(tree);
  return { tree, copy: sheetCopyButton(tree) };
};

// Disconnect: closed on rerender and the old handler cannot copy.
{
  const { copy } = await openSheet();
  authSnap.state = 'offline';
  const before = clipboard.length;
  await copy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, before, 'disconnect blocks the captured copy handler');
  assert.ok(toasts.some((t) => t.includes('状態が変わった')));
  const tree = renderMemory();
  assert.equal(findSheet(tree), undefined, 'sheet hidden after disconnect');
  assert.equal(textOf(tree).join('').includes(expectedCode), false, 'code not left in the tree');
}

// Blur (focus cleanup).
{
  const { copy } = await openSheet();
  isFocused = false;
  leaveMemory!();
  const before = clipboard.length;
  await copy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, before, 'blur blocks the captured copy handler');
  const tree = renderMemory();
  assert.equal(findSheet(tree), undefined, 'sheet hidden after blur');
  assert.equal(textOf(tree).join('').includes(expectedCode), false, 'code not left after blur');
}

// App lock covered.
{
  const { copy } = await openSheet();
  lockCovered = true;
  lockState = { ...lockState, locked: true };
  const before = clipboard.length;
  await copy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, before, 'lock blocks the captured copy handler');
  const tree = renderMemory();
  assert.equal(findSheet(tree), undefined, 'sheet hidden while locked');
  assert.equal(textOf(tree).join('').includes(expectedCode), false, 'code hidden while locked');
}

// Background (AppState not active).
{
  const { copy } = await openSheet();
  appState.currentState = 'background';
  const before = clipboard.length;
  await copy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, before, 'background blocks the captured copy handler');
  const tree = renderMemory();
  assert.equal(findSheet(tree), undefined, 'sheet hidden in background');
  assert.equal(textOf(tree).join('').includes(expectedCode), false, 'code hidden in background');
  appState.currentState = 'active';
}

// Stale graph refresh: opening a refresh invalidates the captured snapshot; old handler blocked.
{
  const { copy } = await openSheet();
  let resolveLoad: ((v: any) => void) | undefined;
  loadQueue.push(() => new Promise((resolve) => { resolveLoad = resolve; }));
  memoryFocusFns[0]!();
  const before = clipboard.length;
  await copy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, before, 'refresh blocks the old share copy');
  let tree = renderMemory();
  assert.equal(findSheet(tree), undefined, 'sheet closes when refresh starts');
  assert.equal(textOf(tree).join('').includes(expectedCode), false, 'stale code hidden during refresh');
  resolveLoad!({ graph: mainGraph, limits: { memory: 2200, profile: 1375 } });
  await Bun.sleep(0);
  tree = renderMemory();
  assert.equal(findSheet(tree), undefined, 'sheet stays closed after refresh');
}

// Another profile on the same screen instance.
{
  const { copy } = await openSheet();
  const tree = renderMemory('other');
  assert.equal(findSheet(tree), undefined, 'sheet hidden for a different profile');
  assert.equal(textOf(tree).join('').includes(expectedCode), false, 'old profile code hidden');
  const before = clipboard.length;
  await copy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, before, 'old profile copy handler blocked');
}

// Account switch (demo entry bumps epoch).
{
  const { copy } = await openSheet();
  const exit = enterDemoAccount();
  try {
    const tree = renderMemory();
    assert.equal(findSheet(tree), undefined, 'sheet hidden after account switch');
    const before = clipboard.length;
    await copy.onPress();
    await Bun.sleep(0);
    assert.equal(clipboard.length, before, 'account switch blocks old copy handler');
  } finally {
    exit();
  }
}

// Imported read-only map cannot be re-shared as the profile's own map.
{
  let tree = await bootMemory();
  byLabel(tree, 'リスト表示').onPress();
  tree = renderMemory();
  const shareSheet = propsOf(tree).find((p) => typeof p.onImport === 'function');
  assert.ok(shareSheet);
  shareSheet.onImport({
    nodes: [{ id: 'imp-1', label: '輸入された記憶', kind: 'memory', memorySource: 'memory', timestamp: NOW - DAY, category: '', useCount: 0, state: 'active', createdBy: null, pinned: false }],
    edges: [], clusters: [], memory: [], stats: {},
  });
  tree = renderMemory();
  byLabel(tree, '共有コードをコピー').onPress();
  tree = renderMemory();
  assert.equal(findSheet(tree), undefined, 'imported map share is blocked');
  assert.ok(toasts.some((t) => t.includes('共有コードで読み込んだ地図は共有できません')));
}

// Clipboard failure is reported and does not announce success.
{
  const { copy } = await openSheet();
  clipboardFails = true;
  await copy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, 0);
  assert.ok(toasts.includes('共有コードをコピーできませんでした'));
}

// ---------------------------------------------------------------- 5. profile menu -> direct share sheet (BotDetailScreen)
function renderDetail() {
  hookCursor = 0;
  focusFns = [];
  return BotDetailScreen({
    navigation: { navigate: noop, goBack: noop, popTo: () => { leftDetail = true; } },
    route: { params: { profile: 'bot' } },
  } as never);
}
let leaveDetail: (() => void) | undefined;
let detailFocusFns: ((() => (() => void) | void))[] = [];
let detailMenu: any;
async function bootDetail(graph: MemoryGraph = mainGraph) {
  hookSlots.length = 0;
  hookCursor = 0;
  isFocused = true;
  appState.currentState = 'active';
  lockCovered = false;
  lockState = { settings: { enabled: false, grace: '0' }, locked: false, since: null, busy: false, error: '', celebrating: false };
  authSnap = {
    state: 'connected', demo: false, origin: 'https://example.test', username: 'user', issuer: 'issuer',
    subject: 'subject', profiles: [],
  };
  clipboard.length = 0;
  clipboardFails = false;
  toasts.length = 0;
  defaultGraph = graph;
  renderDetail();
  detailFocusFns = [...focusFns];
  const cleanups = detailFocusFns.map((fn) => fn());
  const fns = cleanups.filter((x): x is () => void => typeof x === 'function');
  leaveDetail = () => fns.forEach((fn) => fn());
  await Bun.sleep(0);
  const tree = renderDetail();
  propsOf(tree);
  detailMenu = capturedDetailMenu;
  assert.ok(detailMenu && typeof detailMenu.onShare === 'function', 'BotDetailMenu receives onShare');
  return tree;
}
{
  let tree = await bootDetail();
  detailMenu.onShare();
  tree = renderDetail();
  const sheet = sheetOf(tree);
  detailMenu = capturedDetailMenu;
  assert.equal(clipboard.length, 0, 'profile share opens confirmation before copying');
  assert.ok(textOf(sheet.children).join('\n').includes(expectedCode), 'profile sheet shows this profile code');
  const copy = sheetCopyButton(tree);
  await copy.onPress();
  await Bun.sleep(0);
  assert.deepEqual(clipboard, [expectedCode]);

  // Disconnect blocks and hides the profile sheet.
  detailMenu.onShare();
  tree = renderDetail();
  sheetOf(tree);
  detailMenu = capturedDetailMenu;
  const staleCopy = sheetCopyButton(tree);
  authSnap.state = 'offline';
  const before = clipboard.length;
  await staleCopy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, before, 'profile share blocked after disconnect');
  tree = renderDetail();
  assert.equal(findSheet(tree), undefined, 'profile sheet hidden after disconnect');

  // Blur clears the profile share target and old handler.
  authSnap.state = 'connected';
  detailMenu.onShare();
  tree = renderDetail();
  sheetOf(tree);
  const blurredCopy = sheetCopyButton(tree);
  leaveDetail!();
  const afterBlur = clipboard.length;
  await blurredCopy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, afterBlur, 'profile share blocked after blur');

  // Refetching/focusing invalidates the old profile snapshot.
  await bootDetail();
  detailMenu.onShare();
  tree = renderDetail();
  sheetOf(tree);
  const refreshCopy = sheetCopyButton(tree);
  detailFocusFns[1]!();
  const afterRefresh = clipboard.length;
  await refreshCopy.onPress();
  await Bun.sleep(0);
  assert.equal(clipboard.length, afterRefresh, 'profile share blocked after refetch');
  await Bun.sleep(0);
  tree = renderDetail();
  assert.equal(findSheet(tree), undefined, 'profile sheet closed after refetch');
}

// Talk draft rule stays unchanged alongside the share sheet.
{
  const draft = buildMemoryTalkDraft({ kind: 'memory', title: '記憶A', text: 'A本文' });
  assert.ok(draft.includes('「記憶A」について話したいです。') && draft.includes('A本文'));
}

// The list refresh removes the row before the DELETE outcome reaches the detail screen.
{
  await bootDetail();
  detailMenu.onDelete();
  const confirm = collect(renderDetail()).find(node => node.type === 'DeleteBotDialog');
  confirm.props.onConfirm();
  await Bun.sleep(0);
  assert.equal(detailDeleted, true);
  const notice = collect(renderDetail()).find(node => node.type === 'ProfileDeletePendingDialog');
  assert.equal(notice?.props.visible, true);
  assert.equal(notice.props.retryCommand, 'hermes profile purge-identity bot');
  assert.equal(leftDetail, false);
  notice.props.onClose();
  assert.equal(leftDetail, true);
  leaveDetail?.();
}

console.log('parity3 memory: share confirmation, guards, action labels/order and list priority OK');
