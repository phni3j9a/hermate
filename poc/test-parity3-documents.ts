// bun poc/test-parity3-documents.ts — Parity 3 document shells: read-mode edit at top right, fixed bottom
// キャンセル／保存 while editing, unsaved-change guard, real SKILL.md usage info and SkillsScreen archived rows.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const noop = () => {};
const DAY = 86_400;

// ---------------------------------------------------------------- tiny React hook harness
const hookSlots: any[] = [];
const pendingEffects: number[] = [];
let hookCursor = 0;
const react = await import('react');

const sameDeps = (a?: readonly unknown[], b?: readonly unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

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
  useMemo(fn: () => any, deps?: readonly unknown[]) {
    const i = hookCursor++;
    if (!(i in hookSlots) || !sameDeps(hookSlots[i].deps, deps)) hookSlots[i] = { deps, value: fn() };
    return hookSlots[i].value;
  },
  useCallback(fn: any, deps?: readonly unknown[]) {
    const i = hookCursor++;
    if (!(i in hookSlots) || !sameDeps(hookSlots[i].deps, deps)) hookSlots[i] = { deps, value: fn };
    return hookSlots[i].value;
  },
  useEffect(fn: () => void | (() => void), deps?: readonly unknown[]) {
    const i = hookCursor++;
    if (!(i in hookSlots) || !sameDeps(hookSlots[i].deps, deps)) {
      const cleanup = hookSlots[i]?.cleanup;
      hookSlots[i] = { deps, fn, cleanup };
      pendingEffects.push(i);
    }
  },
}));

function flushEffects() {
  const pending = pendingEffects.splice(0);
  for (const i of pending) {
    const slot = hookSlots[i];
    if (!slot?.fn) continue;
    if (typeof slot.cleanup === 'function') slot.cleanup();
    slot.cleanup = slot.fn();
  }
}

function resetHooks() {
  for (const slot of hookSlots) if (slot && typeof slot.cleanup === 'function') slot.cleanup();
  hookSlots.length = 0;
  pendingEffects.length = 0;
  hookCursor = 0;
  focusEffect = undefined;
  preventRemove = undefined;
}

/** Render functional components depth-first so parent and child hooks keep stable slot order. */
function expand(node: any): any {
  if (node == null || typeof node === 'boolean') return node;
  if (Array.isArray(node)) return node.map(expand);
  if (typeof node !== 'object') return node;
  if (typeof node.type === 'function') return expand(node.type(node.props));
  if (node.props) {
    const next: any = {};
    for (const [key, value] of Object.entries(node.props)) {
      next[key] = ['children', 'left', 'right', 'center', 'action'].includes(key) ? expand(value) : value;
    }
    return { ...node, props: next };
  }
  return node;
}

function renderComponent(Component: any, props: any) {
  hookCursor = 0;
  pendingEffects.length = 0;
  const tree = expand(Component(props));
  flushEffects();
  return tree;
}

const settle = async () => { await Bun.sleep(0); await Bun.sleep(0); };

// ---------------------------------------------------------------- shared controlled modules
let keyboardHeight = 0;
let focusEffect: any;
let preventRemove: any;
const announcements: string[] = [];
let describeResult: any = { name: 'default', skills: [], toolsets: [], mcp_servers: [] };
let graphBehavior: () => Promise<any> = async () => ({ nodes: [], edges: [], cards: [], hasMemoryCards: true, clusters: [], stats: {} });
let skillContent = '---\nname: demo-notes\ndescription: デモ\ndescription2: メモ\n---\n\n# 手順';
let skillSaveBehavior: (text: string) => Promise<any> = async (text) => ({ exists: true, text });
const skillLoads: { profile: string; name: string; options: any }[] = [];
const skillSaves: { profile: string; name: string; text: string; path?: string }[] = [];

const client = {
  getSnapshot: () => ({ devAttach: false }),
  readRpc: async () => describeResult,
  requestJson: async () => { throw Error('unexpected'); },
};

const theme = {
  bg: '#eee', bg0: '#ddd', surface: '#fff', fill: '#f3f3f3', fill2: '#e1e1e1', line: '#ccc',
  fg: '#111', fg2: '#555', inv: '#111', invfg: '#fff', red: '#c00', badge: '#00f',
  dockActive: '#333', warn: '#c90', warnfg: '#930', elev: {}, elevSoft: {}, dark: false,
};

const circleMock = (name: string) => (props: any) => ({
  type: name, props: { ...props, accessibilityLabel: props.label, onPress: props.onPress },
});
const primaryMock = (props: any) => ({
  type: 'PrimaryButton', props: { ...props, accessibilityLabel: props.label },
});
const components = {
  AppIcon: 'AppIcon', BottomActionBar: 'BottomActionBar', ConfirmDialog: 'ConfirmDialog', EmptyState: 'EmptyState',
  FieldNote: 'FieldNote', HeaderBack: circleMock('HeaderBack'), HeaderCircleButton: circleMock('HeaderCircleButton'),
  PrimaryButton: primaryMock, ScreenHeader: 'ScreenHeader', SegmentedControl: 'SegmentedControl', Spinner: 'Spinner', Tap: 'Tap',
  hapticSuccess: noop,
  useHeaderPad: (gap = 62) => 20 + gap,
  useKeyboardHeight: () => keyboardHeight,
};

mock.module('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: (text: string) => announcements.push(text) },
  Keyboard: { dismiss: noop },
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  Platform: { OS: 'ios' },
  ScrollView: 'ScrollView', StyleSheet: { hairlineWidth: 1 }, Text: 'Text', TextInput: 'TextInput', View: 'View',
}));
mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, bottom: 10, left: 0, right: 0 }),
}));
mock.module('@react-navigation/native', () => ({
  usePreventRemove: (enabled: boolean, callback: () => void) => { preventRemove = { enabled, callback }; },
  useFocusEffect: (callback: any) => { focusEffect = callback; },
}));
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {}, agentSurface: (s: string) => s,
}));
mock.module('../src/components', () => components);
mock.module('../src/components/face-colors', () => ({ faceColors: () => ({ head: '#eee' }), faceOf: () => 'sora' }));
mock.module('../src/features/chat/thread/Markdown', () => ({ Markdown: 'Markdown' }));
mock.module('../src/hermes/client-context', () => ({ useHermesClient: () => client }));
mock.module('../src/hermes/bots/memory-api', () => ({ fetchMemoryGraph: () => graphBehavior() }));
mock.module('../src/hermes/bots/skill-content-api', () => ({
  loadSkillDocument: async (_client: unknown, _profile: string, _name: string, options?: any) => {
    skillLoads.push({ profile: _profile, name: _name, options });
    return { exists: true, text: skillContent };
  },
  saveSkillDocument: async (_client: unknown, _profile: string, _name: string, text: string, path?: string) => {
    skillSaves.push({ profile: _profile, name: _name, text, ...(path ? { path } : {}) });
    const res = await skillSaveBehavior(text);
    return { exists: res.exists, text: res.text };
  },
}));
mock.module('../src/features/bots/skills-logic', () => ({
  loadSkillRows: async (_client: any, _profile: string, rows: any[]) => rows.map((row: any) => ({
    name: row.name, label: row.name, on: row.enabled !== false, openName: row.openName ?? row.name,
    ...(row.path ? { path: row.path } : {}), ...(row.expectedPath ? { expectedPath: row.expectedPath } : {}),
  })),
  filterSkillItems: (items: any[], query: string, filter: string) => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'on' && !item.on) return false;
      if (filter === 'off' && item.on) return false;
      return !needle || [item.label, item.name, item.note ?? ''].join(' ').toLowerCase().includes(needle);
    });
  },
  SKILL_LIST_FILTERS: [
    { value: 'all', label: 'すべて' }, { value: 'on', label: 'オン' }, { value: 'off', label: 'オフ' },
  ],
  mcpTransportNote: () => undefined,
  toolsetNote: () => undefined,
  skillSaveRefusal: () => null,
  verifyMemorySkill: async () => ({ ok: true }),
  SKILL_DUPLICATE_NOTE: '', SKILL_TARGET_AMBIGUOUS_TEXT: '', SKILL_TARGET_UNAVAILABLE_TEXT: '', SKILL_TARGET_UNIDENTIFIED_TEXT: '',
}));
mock.module('../src/features/bots/bot-parts', () => ({ CardRow: 'CardRow', PaperHeading: 'PaperHeading', QuietAction: 'QuietAction' }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: 'BotIcon' }));
mock.module('../src/features/bots/Toast', () => ({ useToast: () => ({ show: noop, node: null }) }));
mock.module('../src/features/bots/bot-actions', () => ({
  guardMessage: (e: unknown) => String(e), useBotActions: () => ({ configure: async () => ({}) }),
}));
mock.module('../src/features/bots/use-bot', () => ({ useBot: () => ({ name: 'ルナ', face: 'sora', meta: { color: '#E5C98B' } }) }));
mock.module('../src/features/bots/avatar-draft', () => ({ agentFaceColor: () => '#E5C98B' }));
mock.module('../src/storage/account-data', () => ({ currentAccount: () => ({ epoch: 1 }) }));
mock.module('../src/features/lock/use-step-up', () => ({ useStepUp: () => async () => true }));

(globalThis as any).requestAnimationFrame = (fn: (t: number) => void) => { fn(0); return 1; };
(globalThis as any).cancelAnimationFrame = noop;

const { DocumentScreen } = await import('../src/features/documents/DocumentScreen');
const { BotSkillScreen, skillUsageFromGraph, formatSkillLastUsed } = await import('../src/features/bots/BotSkillScreen');
const { SkillsScreen, addSkillStats } = await import('../src/features/bots/SkillsScreen');

// ---------------------------------------------------------------- tree helpers
function collect(node: any, out: any[] = []): any[] {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const item of node) collect(item, out); return out; }
  out.push(node);
  const p = node.props;
  if (p) for (const key of ['children', 'left', 'right', 'center', 'action']) if (p[key] != null) collect(p[key], out);
  return out;
}
function texts(node: any, out: string[] = []): string[] {
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const item of node) texts(item, out); return out; }
  if (node && typeof node === 'object' && node.props) texts(node.props.children, out);
  return out;
}
const byLabel = (tree: any, label: string) => collect(tree).find((e) => e.props?.accessibilityLabel === label && typeof e.props?.onPress === 'function');
const byType = (tree: any, type: string) => collect(tree).filter((el) => el.type === type);

// ---------------------------------------------------------------- DocumentScreen: read/edit shell, save, cancel, guard
const DOC_TEXT = '---\nname: demo-notes\ndescription: デモ\n---\n\n# 手順\n\n本文です。';
let docText = DOC_TEXT;
let saveCalls: string[] = [];
let saveImpl: (text: string) => Promise<{ exists: boolean; text: string }> = async (text) => ({ exists: true, text });
const marker = { type: 'MoreInfo', props: { mark: 'usage info' } };
const docProps = {
  title: 'SKILL.md', subtitle: 'demo-notes', onBack: noop, frontmatter: true, paper: true,
  empty: { title: 'まだ内容がありません' },
  load: async () => ({ exists: true, text: docText }),
  save: async (text: string) => { saveCalls.push(text); return saveImpl(text); },
  more: marker,
};

{
  resetHooks();
  let tree = renderComponent(DocumentScreen, docProps);
  await settle();
  tree = renderComponent(DocumentScreen, docProps);
  // Read mode: body + read-only extra info, top-right edit icon, no bottom bar.
  assert.ok(byType(tree, 'Markdown').some((e) => String(e.props.text).includes('# 手順')));
  assert.ok(byLabel(tree, 'SKILL.md を編集'), 'read mode has top-right edit');
  assert.equal(byType(tree, 'BottomActionBar').length, 0, 'no action bar while reading');
  assert.ok(byType(tree, 'MoreInfo').length === 1, 'extra document info renders below the body');

  // Enter edit: top-right edit disappears; fixed bottom bar has キャンセル and 保存.
  byLabel(tree, 'SKILL.md を編集')!.props.onPress();
  tree = renderComponent(DocumentScreen, docProps);
  assert.equal(byLabel(tree, 'SKILL.md を編集'), undefined, 'edit button hides while editing');
  assert.equal(byType(tree, 'BottomActionBar').length, 1, 'fixed bottom bar while editing');
  const cancel = () => byLabel(tree, 'キャンセル')!;
  const save = () => byLabel(tree, '保存')!;
  assert.ok(cancel() && save(), 'both cancel and save buttons exist');
  assert.equal(save().props.disabled, true, 'unchanged draft cannot be saved');
  assert.equal(byType(tree, 'TextInput').length, 1);
  assert.equal(byType(tree, 'TextInput')[0].props.value, DOC_TEXT);
  assert.equal(byType(tree, 'MoreInfo').length, 0, 'read-only info is not shown inside the editor');

  // Clean cancel closes edit immediately without saving.
  cancel().props.onPress();
  tree = renderComponent(DocumentScreen, docProps);
  assert.equal(byType(tree, 'BottomActionBar').length, 0);
  assert.equal(saveCalls.length, 0);

  // Dirty cancel asks for confirmation; discarding restores the saved text.
  byLabel(tree, 'SKILL.md を編集')!.props.onPress();
  tree = renderComponent(DocumentScreen, docProps);
  byType(tree, 'TextInput')[0].props.onChangeText('編集中の本文');
  tree = renderComponent(DocumentScreen, docProps);
  assert.equal(byLabel(tree, '保存')!.props.disabled, false, 'dirty draft can be saved');
  cancel().props.onPress();
  tree = renderComponent(DocumentScreen, docProps);
  let dialog = byType(tree, 'ConfirmDialog').find((e) => e.props.visible === true);
  assert.ok(dialog && dialog.props.confirmLabel === '破棄', 'discard confirmation appears');
  // Hardware back with a dirty draft asks the same question (unsaved-change guard).
  byLabel(tree, 'キャンセル')?.props.onPress();
  tree = renderComponent(DocumentScreen, docProps);
  assert.ok(byType(tree, 'ConfirmDialog').some((e) => e.props.visible === true));
  dialog = byType(tree, 'ConfirmDialog').find((e) => e.props.visible === true)!;
  dialog.props.onConfirm();
  tree = renderComponent(DocumentScreen, docProps);
  assert.equal(byType(tree, 'BottomActionBar').length, 0);
  assert.ok(String(byType(tree, 'Markdown')[0].props.text).includes('本文です。'), 'discard restores saved text');
  assert.equal(saveCalls.length, 0);

  // Save stays disabled while clean; when dirty it enters saving, blocks cancel, then returns to read mode.
  byLabel(tree, 'SKILL.md を編集')!.props.onPress();
  tree = renderComponent(DocumentScreen, docProps);
  byType(tree, 'TextInput')[0].props.onChangeText('新しい手順');
  tree = renderComponent(DocumentScreen, docProps);
  let resolveSave: ((v: { exists: boolean; text: string }) => void) | undefined;
  saveImpl = (text) => new Promise((resolve) => { resolveSave = () => resolve({ exists: true, text }); });
  byLabel(tree, '保存')!.props.onPress();
  tree = renderComponent(DocumentScreen, docProps);
  const savingSave = byLabel(tree, '保存しています…');
  assert.ok(savingSave, 'busy label while saving');
  assert.equal(savingSave.props.disabled, true);
  assert.equal(byLabel(tree, 'キャンセル')!.props.disabled, true, 'cancel is disabled while saving');
  resolveSave!({ exists: true, text: '新しい手順' });
  await settle();
  tree = renderComponent(DocumentScreen, docProps);
  assert.deepEqual(saveCalls, ['新しい手順']);
  assert.equal(byType(tree, 'BottomActionBar').length, 0);
  assert.ok(String(byType(tree, 'Markdown')[0].props.text).includes('新しい手順'));
  assert.ok(announcements.includes('保存しました'));

  // A failed save keeps the editor open with the failure text and preserves the draft.
  docText = '新しい手順';
  byLabel(tree, 'SKILL.md を編集')!.props.onPress();
  tree = renderComponent(DocumentScreen, docProps);
  byType(tree, 'TextInput')[0].props.onChangeText('失敗する下書き');
  tree = renderComponent(DocumentScreen, docProps);
  saveImpl = async () => { throw Error('boom'); };
  byLabel(tree, '保存')!.props.onPress();
  await settle();
  tree = renderComponent(DocumentScreen, docProps);
  assert.equal(byType(tree, 'TextInput')[0].props.value, '失敗する下書き', 'draft survives a failed save');
  assert.equal(byLabel(tree, '保存')!.props.disabled, false);
  assert.ok(texts(tree).some((t) => t.includes('保存できませんでした')));

  // Read-only documents have no edit action or bottom bar.
  resetHooks();
  const readOnly = { ...docProps, save: undefined };
  let roTree = renderComponent(DocumentScreen, readOnly);
  await settle();
  roTree = renderComponent(DocumentScreen, readOnly);
  assert.equal(byLabel(roTree, 'SKILL.md を編集'), undefined);
  assert.equal(byType(roTree, 'BottomActionBar').length, 0);
}

// ---------------------------------------------------------------- SKILL.md real usage info
{
  const now = Math.floor(Date.now() / 1000);
  const graph = (nodes: any[]) => ({ nodes, edges: [], cards: [], hasMemoryCards: true, clusters: [], stats: {} });
  const node = (over: any = {}) => ({
    id: 'demo-notes', label: 'demo-notes', kind: 'skill', memorySource: null, category: 'library',
    useCount: 6, timestamp: now - 4 * DAY, state: 'active', createdBy: 'agent', pinned: false, ...over,
  });
  assert.deepEqual(skillUsageFromGraph(graph([node()]), 'demo-notes'), { useCount: 6, lastUsed: now - 4 * DAY });
  assert.deepEqual(skillUsageFromGraph(graph([node({ useCount: 0 })]), 'demo-notes'), { useCount: 0, lastUsed: null });
  assert.equal(skillUsageFromGraph(graph([node()]), 'other'), null, 'no usage guessed for an unknown skill');
  assert.equal(skillUsageFromGraph(graph([node(), node()]), 'demo-notes'), null, 'ambiguous graph nodes give no info');
  assert.deepEqual(skillUsageFromGraph(graph([node({ timestamp: null, useCount: 0 })]), 'demo-notes'), { useCount: 0, lastUsed: null });
  assert.equal(formatSkillLastUsed(now - 4 * DAY, now), '4日前');
  assert.equal(formatSkillLastUsed(now - 1 * DAY, now), '1日前');
  assert.equal(formatSkillLastUsed(now + 100, now), '今日');
  assert.equal(formatSkillLastUsed(null, now), null);
  assert.equal(formatSkillLastUsed(0, now), null);
  assert.equal(formatSkillLastUsed(now - 4 * DAY, Number.NaN), null);

  const route = { params: { profile: 'default', name: 'demo-notes' } };
  // The read-only SKILL.md body gets このスキル with real count and relative last-used day.
  resetHooks();
  graphBehavior = async () => graph([node()]);
  skillContent = '---\nname: demo-notes\ndescription: デモ\n---\n\n# 手順';
  let tree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route } as any);
  await settle();
  tree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route } as any);
  const rows = byType(tree, 'CardRow');
  assert.ok(byType(tree, 'PaperHeading').some((e) => texts(e).includes('このスキル')));
  assert.equal(rows.find((e) => e.props.label === '使われた回数')?.props.value, '6回');
  assert.equal(rows.find((e) => e.props.label === '最後に使った日')?.props.value, '4日前');

  // Missing timestamp: keep the real count, omit the day row instead of inventing one.
  resetHooks();
  graphBehavior = async () => graph([node({ useCount: 2, timestamp: null })]);
  tree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route } as any);
  await settle();
  tree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route } as any);
  const rows2 = byType(tree, 'CardRow');
  assert.equal(rows2.find((e) => e.props.label === '使われた回数')?.props.value, '2回');
  assert.equal(rows2.find((e) => e.props.label === '最後に使った日'), undefined);

  // Unsupported/failed graph read: no skill info block at all (body still loads).
  resetHooks();
  graphBehavior = async () => { throw Error('unsupported'); };
  tree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route } as any);
  await settle();
  tree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route } as any);
  assert.equal(byType(tree, 'CardRow').length, 0);
  assert.ok(String(byType(tree, 'Markdown')[0].props.text).includes('# 手順'));
}

// A duplicate selection carries the catalog directory path into GET and PUT (not the content response's
// SKILL.md file path).
{
  resetHooks();
  graphBehavior = async () => graph([]);
  skillContent = '---\nname: axolotl\ndescription: デモ\n---\n\n# 手順';
  skillLoads.length = 0; skillSaves.length = 0;
  const dir = '/home/u/.hermes/profiles/p/skills/mlops/axolotl';
  const pathRoute = { params: { profile: 'p', name: 'mlops/axolotl', path: dir } };
  let pathTree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route: pathRoute } as any);
  await settle();
  pathTree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route: pathRoute } as any);
  assert.deepEqual(skillLoads.at(-1), {
    profile: 'p', name: 'mlops/axolotl', options: { path: dir },
  }, 'load forwards the catalog directory path');
  byLabel(pathTree, 'SKILL.md を編集')!.props.onPress();
  pathTree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route: pathRoute } as any);
  byType(pathTree, 'TextInput')[0].props.onChangeText('---\nname: axolotl\ndescription: 更新\n---\n\n# 更新');
  pathTree = renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route: pathRoute } as any);
  byLabel(pathTree, '保存')!.props.onPress();
  await settle();
  assert.deepEqual(skillSaves.at(-1), {
    profile: 'p', name: 'mlops/axolotl', text: '---\nname: axolotl\ndescription: 更新\n---\n\n# 更新', path: dir,
  }, 'save forwards the same directory path in the PUT body');
  // Without a catalog path the old pathless call shape stays (legacy compatibility).
  resetHooks();
  skillLoads.length = 0;
  const oldRoute = { params: { profile: 'default', name: 'demo-notes' } };
  renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route: oldRoute } as any);
  await settle();
  renderComponent(BotSkillScreen, { navigation: { goBack: noop }, route: oldRoute } as any);
  assert.equal(skillLoads.at(-1)?.options, undefined);
}

// ---------------------------------------------------------------- SkillsScreen: archived + use count from graph
{
  const graphNodes = [
    { id: 'demo-notes', label: 'demo-notes', kind: 'skill', category: 'library', useCount: 6, timestamp: 1, state: 'active' },
    { id: 'library-guide', label: 'library-guide', kind: 'skill', category: 'library', useCount: 3, timestamp: 1, state: 'active' },
    { id: 'reading-aloud', label: 'reading-aloud', kind: 'skill', category: 'events', useCount: 1, timestamp: 1, state: 'stale' },
    { id: 'closed-stack-map', label: 'closed-stack-map', kind: 'skill', category: 'library', useCount: 0, timestamp: 1, state: 'archived' },
  ];
  const graphOf = (nodes: any[]) => ({ nodes, edges: [], cards: [], hasMemoryCards: true, clusters: [], stats: {} });
  const rows = ['demo-notes', 'library-guide', 'reading-aloud', 'closed-stack-map'].map((name) => ({
    name, label: name, on: true, openName: name,
  }));
  const merged = addSkillStats(rows, graphOf(graphNodes));
  assert.equal(merged.find((r) => r.name === 'demo-notes')?.note, '6回使用');
  assert.equal(merged.find((r) => r.name === 'demo-notes')?.archived, false);
  assert.equal(merged.find((r) => r.name === 'closed-stack-map')?.archived, true);
  // Duplicate names are not guessed, and archived nodes missing from describe get a restore row.
  const dupes = addSkillStats([
    { name: 'axolotl', label: 'axolotl', note: 'mlops', on: true, openName: 'mlops/axolotl' },
    { name: 'axolotl', label: 'axolotl', note: 'research', on: true, openName: 'research/axolotl' },
  ], graphOf([{ id: 'axolotl', label: 'axolotl', kind: 'skill', useCount: 9, state: 'archived', timestamp: 1 }]));
  assert.equal(dupes.length, 2);
  assert.equal(dupes[0].note, 'mlops', 'duplicate rows keep their notes');
  assert.equal(dupes[0].archived, undefined);
  const extra = addSkillStats([{ name: 'demo-notes', label: 'demo-notes', on: true, openName: 'demo-notes' }], graphOf([
    { id: 'demo-notes', label: 'demo-notes', kind: 'skill', useCount: 1, state: 'active', timestamp: 1 },
    { id: 'old-skill', label: '', kind: 'skill', useCount: 2, state: 'archived', timestamp: 1 },
  ]));
  assert.equal(extra.find((r) => r.name === 'old-skill')?.archived, true);
  assert.equal(extra.find((r) => r.name === 'old-skill')?.label, 'old-skill');

  describeResult = {
    name: 'default',
    skills: ['demo-notes', 'library-guide', 'reading-aloud', 'closed-stack-map'].map((name) => ({ name, enabled: true })),
    toolsets: [], mcp_servers: [],
  };
  const renderSkills = () => {
    const tree = renderComponent(SkillsScreen, { navigation: { navigate: noop, goBack: noop }, route: { params: { profile: 'default' } } } as any);
    focusEffect!();
    return tree;
  };
  resetHooks();
  graphBehavior = async () => graphOf(graphNodes);
  renderSkills();
  await settle();
  let tree = renderComponent(SkillsScreen, { navigation: { navigate: noop, goBack: noop }, route: { params: { profile: 'default' } } } as any);
  const seg = byType(tree, 'SegmentedControl')[0];
  assert.equal(seg.props.options.find((o: any) => o.value === 'skills')?.label, 'スキル 3', 'archived skill is not counted');
  const activeRows = byType(tree, 'CardRow').filter((e) => e.props.label !== undefined);
  assert.deepEqual(activeRows.map((e) => e.props.label), ['demo-notes', 'library-guide', 'reading-aloud']);
  assert.equal(activeRows[0].props.note, '6回使用');
  assert.equal(activeRows[1].props.note, '3回使用');
  assert.equal(activeRows[2].props.note, '1回使用');
  assert.ok(byType(tree, 'CardRow').every((e) => e.props.label !== 'closed-stack-map'));
  const bodyText = texts(tree).join(' ');
  assert.match(bodyText, /アーカイブしたスキル/);
  assert.match(bodyText, /アーカイブ済み・hermes curator restore closed-stack-map/);

  const described = describeResult;
  describeResult = { ...described, skills: [] };
  resetHooks();
  renderSkills();
  await settle();
  tree = renderComponent(SkillsScreen, { navigation: { navigate: noop, goBack: noop }, route: { params: { profile: 'default' } } } as any);
  assert.match(texts(tree).join(' '), /アーカイブ済み・hermes curator restore closed-stack-map/, 'the last archived skill remains visible');
  describeResult = described;

  // Graph unsupported: every described row stays listed without invented notes.
  resetHooks();
  graphBehavior = async () => { throw Error('old gateway'); };
  renderSkills();
  await settle();
  tree = renderComponent(SkillsScreen, { navigation: { navigate: noop, goBack: noop }, route: { params: { profile: 'default' } } } as any);
  const segOffline = byType(tree, 'SegmentedControl')[0];
  assert.equal(segOffline.props.options.find((o: any) => o.value === 'skills')?.label, 'スキル 4');
  const rowsOffline = byType(tree, 'CardRow').filter((e) => e.props.label !== undefined);
  assert.deepEqual(rowsOffline.map((e) => e.props.label), ['demo-notes', 'library-guide', 'reading-aloud', 'closed-stack-map']);
  assert.ok(rowsOffline.every((e) => e.props.note === undefined), 'no invented use count or archive section');
  assert.doesNotMatch(texts(tree).join(' '), /アーカイブしたスキル/);
}

// Selecting one same-named row in SkillsScreen forwards its own directory path to BotSkill.
{
  const renderSkillsWithNav = (navs: any[]) => {
    const tree = renderComponent(SkillsScreen, {
      navigation: { navigate: (...args: any[]) => navs.push(args), goBack: noop },
      route: { params: { profile: 'default' } },
    } as any);
    focusEffect?.();
    return tree;
  };
  const dirA = '/home/u/.hermes/profiles/default/skills/mlops/axolotl';
  const dirB = '/home/u/.hermes/profiles/default/skills/research/axolotl';
  describeResult = {
    name: 'default',
    skills: [
      { name: 'axolotl', openName: 'mlops/axolotl', path: dirA },
      { name: 'axolotl', openName: 'research/axolotl', path: dirB },
    ],
    toolsets: [], mcp_servers: [],
  };
  const navigations: any[] = [];
  resetHooks();
  graphBehavior = async () => ({ nodes: [], edges: [], cards: [], hasMemoryCards: true, clusters: [], stats: {} });
  renderSkillsWithNav(navigations);
  await settle();
  const navTree = renderSkillsWithNav(navigations);
  const rows = byType(navTree, 'CardRow').filter((e) => e.props.label === 'axolotl');
  assert.equal(rows.length, 2);
  rows[1]!.props.onPress();
  assert.deepEqual(navigations.at(-1), ['BotSkill', {
    profile: 'default', name: 'research/axolotl', path: dirB,
  }]);
  rows[0]!.props.onPress();
  assert.deepEqual(navigations.at(-1), ['BotSkill', {
    profile: 'default', name: 'mlops/axolotl', path: dirA,
  }]);
}

console.log('parity3 documents: edit shell, bottom save/cancel, guard, SKILL.md usage and SkillsScreen archive OK');
