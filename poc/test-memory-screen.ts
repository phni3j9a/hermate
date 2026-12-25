// bun poc/test-memory-screen.ts — behavioral regression for the memory screen
// (#235): map/list visibility and accessibility, stale delete guards (including
// legacy index shifts), node-only list rows, and the demo/signed-in talk flow.
// Uses a tiny React hook harness and repo module mocks (no native views).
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

// ---------------------------------------------------------------- controlled modules
let focusCb: (() => (() => void) | void) | undefined;
let authSnap: Record<string, unknown> = {
  demo: false, origin: 'https://example.test', username: 'user', issuer: 'issuer', subject: 'subject',
};
const toasts: string[] = [];
const navs: { name: string; params: any }[] = [];
const popCalls: { name: string; link: any }[] = [];
const deletes: string[] = [];
const loadQueue: (() => Promise<any>)[] = [];
const asyncWrites: [string, string][] = [];
const secureWrites: [string, string][] = [];
let defaultGraph: MemoryGraph = { nodes: [], edges: [], cards: [], hasMemoryCards: true, clusters: [], stats: {} };

mock.module('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
mock.module('@react-navigation/native', () => ({
  useIsFocused: () => true,
  useFocusEffect: (fn: () => (() => void) | void) => { focusCb = fn; },
}));
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView',
  StyleSheet: { absoluteFill: {} },
  AccessibilityInfo: { announceForAccessibility: noop },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
mock.module('../src/theme', () => ({
  useTheme: () => ({
    theme: {
      dark: false, bg: '#fff', surface: '#fff', fill: '#eee', fill2: '#eee', line: '#ddd',
      fg: '#111', fg2: '#555', inv: '#111', invfg: '#fff', warn: '#c00', red: '#c00',
      badge: '#00f', elevSoft: {}, elev2: {},
    },
  }),
  fontStyle: () => ({}),
  TABULAR_NUMS: {},
  agentColor: (color: string) => color,
}));
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', BottomSheet: 'BottomSheet', ConfirmDialog: 'ConfirmDialog',
  PressableRow: 'PressableRow', Spinner: 'Spinner', Tap: 'Tap', hapticSuccess: noop,
}));
mock.module('../src/features/bots/avatar-draft', () => ({ agentFaceColor: () => '#E5C98B' }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: 'BotIcon' }));
mock.module('../src/features/bots/Toast', () => ({
  useToast: () => ({ show: (message: string) => { toasts.push(message); }, node: null }),
}));
mock.module('../src/features/bots/use-bot', () => ({
  useBot: () => ({ name: 'テスト', face: 'sora', meta: { color: '#E5C98B' } }),
}));
mock.module('../src/features/bots/skills-logic', () => ({
  verifyMemorySkill: async () => ({ ok: true }),
}));
mock.module('../src/hermes/client-context', () => ({
  useHermesClient: () => ({}),
  useAuthState: () => authSnap,
}));
mock.module('../src/hermes/bots/memory-api', () => {
  class FakeMemoryDeleteError extends Error {}
  return {
    loadMemoryGraph: async () => {
      const next = loadQueue.shift();
      if (next) return next();
      return { graph: defaultGraph, limits: { memory: 2200, profile: 1375 } };
    },
    deleteLearningNode: async (_client: unknown, _profile: string, id: string) => {
      deletes.push(id);
      return { ok: true };
    },
    MemoryDeleteError: FakeMemoryDeleteError,
    formatMemoryDeleteError: () => '',
    memoryDeleteKind: (id: string) => (id.startsWith('memory:') ? 'memory' : 'skill'),
  };
});
mock.module('../src/navigation/hub-layout', () => ({
  featureLink: (_pinned: unknown, _feature: unknown, link: unknown) => link,
}));
mock.module('../src/storage/prefs-store', () => ({
  getPrefs: () => ({ pinnedTabs: ['home'] }),
}));
mock.module('../src/features/memory/starmap/StarMap', () => ({ StarMap: 'StarMap' }));
mock.module('../src/features/memory/starmap/ShareControls', () => ({ ShareSheet: 'ShareSheet' }));
mock.module('expo-clipboard', () => ({ setStringAsync: async () => {} }));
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
const { buildMemoryTalkDraft } = await import('../src/features/memory/memory-list');
const { currentAccount, enterDemoAccount } = await import('../src/storage/account-data');
const { draftKey } = await import('../src/storage/drafts-logic');
const { drafts } = await import('../src/storage/drafts-store');
const { conversationDraftKey } = await import('../src/features/bots/conversation');
const { takeQuickSend } = await import('../src/features/bots/quick-send');

// ---------------------------------------------------------------- DOM-less tree helpers
function collect(node: any, out: any[] = []): any[] {
  if (node == null || typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return out;
  if (Array.isArray(node)) {
    for (const item of node) collect(item, out);
    return out;
  }
  if (typeof node !== 'object') return out;
  if (typeof node.type === 'function') {
    collect(node.type(node.props), out);
    return out;
  }
  if (node.props) {
    out.push(node);
    collect(node.props.children, out);
  }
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
function visibleDialog(tree: any, label: string) {
  return propsOf(tree).find((p) => p.visible === true && p.confirmLabel === label && typeof p.onConfirm === 'function');
}

function renderScreen() {
  hookCursor = 0;
  return MemoryScreen({
    navigation: {
      navigate: (name: string, params: any) => navs.push({ name, params }),
      popTo: (name: string, link: any) => popCalls.push({ name, link }),
      goBack: noop,
    },
    route: { params: { profile: 'bot' } },
  } as never);
}
let leaveScreen: (() => void) | undefined;
async function boot(graph: MemoryGraph) {
  hookSlots.length = 0;
  hookCursor = 0;
  focusCb = undefined;
  leaveScreen = undefined;
  navs.length = 0;
  popCalls.length = 0;
  toasts.length = 0;
  deletes.length = 0;
  loadQueue.length = 0;
  defaultGraph = graph;
  renderScreen();
  const cleanup = focusCb!();
  if (typeof cleanup === 'function') leaveScreen = cleanup;
  await Bun.sleep(0);
  return renderScreen();
}

const memNode = (id: string, over: Partial<MemoryNode> = {}): MemoryNode => ({
  id, label: id, kind: 'memory', memorySource: 'memory', category: null, useCount: 0,
  timestamp: NOW - 100, state: 'active', createdBy: null, pinned: false, ...over,
});
const card = (index: number, source: 'memory' | 'profile', title: string, body: string, fingerprint: string | null, timestamp: number): MemoryCard => ({
  index, source, title, body, bodyComplete: true, fingerprint, timestamp,
});
const graphOf = (nodes: MemoryNode[], cards: MemoryCard[]): MemoryGraph => ({
  nodes, edges: [], cards, hasMemoryCards: true, clusters: [], stats: {},
});

// ---------------------------------------------------------------- 1. map vs list rendering, node-only rows
{
  const g1 = graphOf([
    memNode('memory:memory:0:fpA', { label: 'カードA', memorySource: 'memory', timestamp: NOW - 1 * DAY }),
    memNode('memory:memory:1:fpB', { label: 'カードなし仕事', memorySource: 'memory', timestamp: NOW - 3 * DAY }),
    memNode('memory:profile:2:fpP', { label: 'カードなし好み', memorySource: 'profile', timestamp: NOW - 4 * DAY }),
    memNode('skill-1', { label: 'スキル一', kind: 'skill', timestamp: NOW - 5 * DAY }),
    memNode('weird', { label: '不明', kind: 'other' }),
  ], [
    card(0, 'memory', 'カードA', 'A本文', 'fpA', NOW - 1 * DAY),
    card(1, 'memory', '同じ位置の別カード', '別本文', 'fpOther', NOW - 2 * DAY),
  ]);
  let tree = await boot(g1);
  // Map is the default view: the opaque list body is not mounted at all.
  assert.equal(propsOf(tree).some((p) => p.accessibilityLabel === '記憶を検索' || p.placeholder === '記憶を検索'), false,
    'list body must not render while map mode is shown');
  const mapWrap = propsOf(tree).find((p) => 'importantForAccessibility' in p);
  assert.ok(mapWrap, 'map wrapper exists');
  assert.equal(mapWrap.importantForAccessibility, 'auto');
  assert.equal(mapWrap.accessibilityElementsHidden, false);
  const starMap = propsOf(tree).find((p) => p.graph && p.onLongPressNode);
  assert.ok(starMap, 'star map rendered');
  assert.equal(starMap.active, true);
  assert.equal(starMap.showFooter, true);
  assert.equal(starMap.graph.nodes.length, 4, 'other nodes are not rendered on the map');
  assert.ok(textOf(tree).includes('4件の記憶'), 'map subtitle uses rendered node count, not list rows');
  // Toggle to list mode.
  const toggle = byLabel(tree, 'リスト表示');
  assert.ok(toggle, 'list toggle available');
  toggle.onPress();
  tree = renderScreen();
  assert.ok(propsOf(tree).some((p) => p.accessibilityLabel === '記憶を検索'), 'list body renders in list mode');
  const mapWrapList = propsOf(tree).find((p) => 'importantForAccessibility' in p);
  assert.equal(mapWrapList.importantForAccessibility, 'no-hide-descendants');
  assert.equal(mapWrapList.accessibilityElementsHidden, true);
  assert.equal(propsOf(tree).find((p) => p.graph && p.onLongPressNode).active, false);
  assert.ok(textOf(tree).includes('5件の記憶'), 'list subtitle uses list rows');
  // Compact one-line capacity meters (MEMORY.md / USER.md) and restrained 44px share rows.
  const meters = propsOf(tree).filter((p) => p.accessibilityRole === 'progressbar');
  assert.equal(meters.length, 2, 'two compact capacity meters');
  const memoryMeter = meters.find((p) => typeof p.accessibilityLabel === 'string' && p.accessibilityLabel.startsWith('MEMORY.md の使用量'));
  const profileMeter = meters.find((p) => typeof p.accessibilityLabel === 'string' && p.accessibilityLabel.startsWith('USER.md の使用量'));
  assert.ok(memoryMeter && profileMeter, 'both capacity meters have accessible labels');
  assert.match(memoryMeter.accessibilityLabel, /文字/);
  assert.match(textOf(memoryMeter.children).join(''), /2,200 文字/);
  assert.match(textOf(profileMeter.children).join(''), /1,375 文字/);
  assert.equal(memoryMeter.style.minHeight, 20, 'capacity row stays compact');
  const shareCopy = byLabel(tree, '共有コードをコピー');
  const shareImport = byLabel(tree, '共有された地図を読み込む');
  assert.equal(shareCopy.style.minHeight, 44, 'share actions stay usable but understated');
  assert.equal(shareImport.style.minHeight, 44);
  // Unmatched memory nodes without cards are listed with the right kind/source.
  const nodeMemoryRow = byLabelPrefix(tree, 'カードなし仕事、');
  const nodeProfileRow = byLabelPrefix(tree, 'カードなし好み、');
  assert.ok(nodeMemoryRow, 'node-only memory row');
  assert.match(nodeMemoryRow.accessibilityLabel, /仕事の記憶/);
  assert.ok(nodeProfileRow, 'node-only profile row');
  assert.match(nodeProfileRow.accessibilityLabel, /ユーザー情報/);
  assert.ok(byLabelPrefix(tree, '同じ位置の別カード、'), 'unmatched card stays listed next to the node-only row');
  // Opening a node-only row uses openMemoryNode with the parsed source.
  nodeMemoryRow.onPress();
  tree = renderScreen();
  byLabel(tree, 'カードなし仕事 を開いて編集').onPress();
  tree = renderScreen();
  assert.deepEqual(navs.at(-1), {
    name: 'MemoryEntry', params: { profile: 'bot', id: 'memory:memory:1:fpB', source: 'memory' },
  });
  byLabelPrefix(tree, 'カードなし好み、').onPress();
  tree = renderScreen();
  byLabel(tree, 'カードなし好み を開いて編集').onPress();
  assert.deepEqual(navs.at(-1), {
    name: 'MemoryEntry', params: { profile: 'bot', id: 'memory:profile:2:fpP', source: 'profile' },
  });
  // Imported list remains readable (read-only sheet) and has no write actions.
  propsOf(tree).find((p) => typeof p.onImport === 'function')!.onImport({
    nodes: [{ id: 'imp-1', label: '輸入された記憶', kind: 'memory', memorySource: 'memory', timestamp: NOW - DAY, category: '', useCount: 0, state: 'active', createdBy: null, pinned: false }],
    edges: [], clusters: [], memory: [], stats: {},
  });
  tree = renderScreen();
  const importedRow = byLabelPrefix(tree, '輸入された記憶、');
  assert.ok(importedRow && /読み取り専用/.test(importedRow.accessibilityLabel));
  importedRow.onPress();
  tree = renderScreen();
  assert.ok(textOf(tree).some((t) => t.includes('読み取り専用で表示しています')));
  assert.equal(byLabel(tree, '輸入された記憶 を削除'), undefined);
  byLabel(tree, '自分の一覧に戻る').onPress();
  tree = renderScreen();
  assert.ok(byLabelPrefix(tree, 'カードなし仕事、'));
}

// ---------------------------------------------------------------- 2. stale delete / refresh guards
{
  const legacy = (secondLabel: string, secondBody: string, secondFingerprint: string, secondTimestamp: number) => graphOf([
    memNode('memory:memory:0', { label: 'A', timestamp: NOW - 10 * DAY }),
    memNode('memory:memory:1', { label: secondLabel, timestamp: secondTimestamp }),
  ], [
    card(0, 'memory', 'A', 'A body', 'fp-a', NOW - 10 * DAY),
    card(1, 'memory', secondLabel, secondBody, secondFingerprint, secondTimestamp),
  ]);
  const g1 = legacy('B', 'B body', 'fp-b', NOW - 20 * DAY);
  const shifted = legacy('C', 'C body', 'fp-c', NOW - 30 * DAY);
  let tree = await boot(g1);
  byLabel(tree, 'リスト表示').onPress();
  tree = renderScreen();
  byLabelPrefix(tree, 'B、').onPress();
  tree = renderScreen();
  byLabel(tree, 'B を削除').onPress();
  tree = renderScreen();
  const oldConfirm = visibleDialog(tree, '削除');
  assert.ok(oldConfirm, 'delete confirmation opened for B');
  // Background refresh starts (deferred) with a graph where legacy index 1 is now C.
  let resolveLoad: ((value: any) => void) | undefined;
  loadQueue.push(() => new Promise((resolve) => { resolveLoad = resolve; }));
  focusCb!();
  tree = renderScreen();
  assert.equal(visibleDialog(tree, '削除'), undefined, 'confirmation invalidated when refresh starts');
  const bRow = byLabelPrefix(tree, 'B、');
  assert.equal(bRow.disabled, true, 'list rows disabled during background refresh');
  bRow.onPress();
  tree = renderScreen();
  assert.equal(propsOf(tree).some((p) => p.title === 'B' && p.visible === true), false,
    'list sheet cannot open while refreshing');
  const starMap = propsOf(tree).find((p) => p.graph && p.onLongPressNode);
  starMap.onLongPressNode({ id: 'memory:memory:1', kind: 'memory', label: 'B' });
  tree = renderScreen();
  assert.equal(propsOf(tree).some((p) => p.title === 'B' && p.visible === true), false,
    'long-press action disabled while refreshing');
  // Resolve the refresh: the old confirmation must never delete C (or anything).
  resolveLoad!({ graph: shifted, limits: { memory: 2200, profile: 1375 } });
  await Bun.sleep(0);
  tree = renderScreen();
  const cRow = byLabelPrefix(tree, 'C、');
  assert.ok(cRow && !cRow.disabled, 'fresh graph rows are enabled after refresh');
  await oldConfirm.onConfirm();
  await Bun.sleep(0);
  assert.deepEqual(deletes, [], 'stale confirmation after a legacy index shift sends no delete');
  tree = renderScreen();
  assert.ok(textOf(tree).some((t) => t.includes('項目が古くなっています')),
    'stale confirmation reports the target is stale');
  // A fresh confirmation on the new graph still works.
  defaultGraph = shifted;
  cRow.onPress();
  tree = renderScreen();
  byLabel(tree, 'C を削除').onPress();
  tree = renderScreen();
  const freshConfirm = visibleDialog(tree, '削除');
  assert.ok(freshConfirm, 'fresh confirmation for C');
  await freshConfirm.onConfirm();
  await Bun.sleep(0);
  assert.deepEqual(deletes, ['memory:memory:1']);
}

// If the user returns from editing but the reload fails, legacy indexes in the
// last rendered graph are not safe to write. Only a successful retry unlocks them.
{
  let tree = await boot(graphOf([memNode('memory:memory:0', { label: '更新前' })], []));
  byLabel(tree, 'リスト表示').onPress();
  loadQueue.push(() => Promise.reject(new Error('offline')));
  focusCb!();
  await Bun.sleep(0);
  tree = renderScreen();
  const row = byLabelPrefix(tree, '更新前、');
  assert.equal(row.disabled, true);
  row.onPress();
  assert.equal(byLabel(renderScreen(), '更新前 を削除'), undefined);
  byLabel(tree, '再取得').onPress();
  await Bun.sleep(0);
  assert.equal(byLabelPrefix(renderScreen(), '更新前、').disabled, false);
}

// ---------------------------------------------------------------- 3. talk flow (demo consent, signed-in draft)
{
  const talkGraph = graphOf([
    memNode('memory:memory:0:fpA', { label: 'カードA', memorySource: 'memory', timestamp: NOW - 1 * DAY }),
  ], [card(0, 'memory', 'カードA', 'A本文', 'fpA', NOW - 1 * DAY)]);
  const expectedDraft = buildMemoryTalkDraft({ kind: 'memory', title: 'カードA', text: 'A本文' });
  const baseAuth = { demo: false, origin: 'https://example.test', username: 'user', issuer: 'issuer', subject: 'subject' };
  authSnap = baseAuth;
  let tree = await boot(talkGraph);
  byLabel(tree, 'リスト表示').onPress();
  tree = renderScreen();
  const openTalkSheet = () => {
    byLabelPrefix(tree, 'カードA、').onPress();
    tree = renderScreen();
    byLabel(tree, 'カードA について話す').onPress();
    tree = renderScreen();
  };

  // Demo 1: stale account after preview must not queue or navigate.
  const exitDemo1 = enterDemoAccount();
  authSnap = { ...baseAuth, demo: true };
  tree = renderScreen();
  const asyncBefore = asyncWrites.length;
  const secureBefore = secureWrites.length;
  openTalkSheet();
  assert.equal(popCalls.length, 0, 'demo preview does not navigate yet');
  const previewSheet = propsOf(tree).find((p) => p.visible === true && p.title === 'デモで送信しますか？');
  assert.ok(previewSheet, 'demo sends only after explicit preview confirmation');
  assert.ok(textOf(tree).includes(expectedDraft), 'preview shows the exact fresh draft');
  const previewConfirm = byLabel(tree, 'デモで送信');
  assert.ok(previewConfirm, 'explicit demo send action');
  exitDemo1();
  previewConfirm.onPress();
  tree = renderScreen();
  assert.equal(popCalls.length, 0, 'stale demo account is rejected');
  assert.ok(toasts.some((t) => t.includes('アカウントが切り替わった')));

  // Demo 2: blur clears/guards the confirmation too.
  const exitDemo2 = enterDemoAccount();
  authSnap = { ...baseAuth, demo: true };
  tree = renderScreen();
  openTalkSheet();
  const blurConfirm = byLabel(tree, 'デモで送信');
  leaveScreen!();
  blurConfirm.onPress();
  assert.equal(popCalls.length, 0, 'blurred demo confirmation sends nothing');
  leaveScreen = undefined;
  const refocus = focusCb!();
  if (typeof refocus === 'function') leaveScreen = refocus;
  await Bun.sleep(0);
  tree = renderScreen();

  // Demo 3: consent queues a literal quick send for the exact fresh draft, with no persistent writes.
  openTalkSheet();
  const asyncBeforeSuccess = asyncWrites.length;
  const secureBeforeSuccess = secureWrites.length;
  assert.equal(asyncBeforeSuccess, asyncBefore);
  assert.equal(secureBeforeSuccess, secureBefore);
  byLabel(tree, 'デモで送信').onPress();
  tree = renderScreen();
  assert.equal(popCalls.length, 1);
  const link = popCalls[0]!.link;
  assert.equal(link.params.profile, 'bot');
  assert.equal(link.params.sessionId, undefined);
  const demoDraftId = link.params.draftId as string;
  assert.ok(demoDraftId);
  const demoConversation = { kind: 'draft' as const, profile: 'bot', draftId: demoDraftId };
  assert.deepEqual(takeQuickSend(demoConversation), { text: expectedDraft, literal: true });
  assert.equal(takeQuickSend(demoConversation), undefined);
  assert.equal(asyncWrites.length, asyncBeforeSuccess, 'demo talk does not touch AsyncStorage');
  assert.equal(secureWrites.length, secureBeforeSuccess, 'demo talk does not touch SecureStore');
  exitDemo2();
  authSnap = baseAuth;

  // Signed-in: writes the conversation draft key (no quick-send / automatic send), then navigates.
  tree = renderScreen();
  openTalkSheet();
  assert.equal(popCalls.length, 2);
  const liveLink = popCalls[1]!.link;
  const liveDraftId = liveLink.params.draftId as string;
  const liveConversation = { kind: 'draft' as const, profile: 'bot', draftId: liveDraftId };
  const expectedKey = draftKey(baseAuth, conversationDraftKey(liveConversation));
  assert.ok(expectedKey);
  assert.equal(drafts.open(expectedKey).read()?.text, expectedDraft);
  assert.equal(takeQuickSend(liveConversation), undefined, 'real chats never auto-send the talk draft');
  const writesBeforeFlush = asyncWrites.length;
  await drafts.flush();
  assert.ok(asyncWrites.length > writesBeforeFlush, 'signed-in draft persists normally');
  assert.ok(secureWrites.length > secureBeforeSuccess);

  // Signed-in without a usable draft key fails safely (no empty chat navigation, no silent draft).
  authSnap = { ...baseAuth, origin: null, username: null, issuer: null, subject: null };
  tree = renderScreen();
  byLabelPrefix(tree, 'カードA、').onPress();
  tree = renderScreen();
  byLabel(tree, 'カードA について話す').onPress();
  tree = renderScreen();
  assert.equal(popCalls.length, 2, 'missing draft key must not open an empty chat');
  assert.ok(toasts.some((t) => t.includes('下書きを作成できませんでした')));
}

console.log('memory screen: map/list visibility, stale delete guards, node-only rows and talk flow OK');
