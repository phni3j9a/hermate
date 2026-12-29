// bun poc/test-approval-inbox.ts — the Inbox approval card keeps its job selection across detail loads,
// polling and parent re-renders, and only offers the explicit detail lookup for identified approvals.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const noop = () => {};
let currentSlots: any[] = [];
let cursor = 0;
let pendingEffects: { fn: () => void }[] = [];
const changed = (a: unknown[] | undefined, b: unknown[] | undefined) =>
  !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
const slot = (i: number, make: () => any) => (currentSlots[i] ??= make());
const react = await import('react');
mock.module('react', () => ({
  ...react,
  useState(initial: any) {
    const i = cursor++;
    const s = slot(i, () => ({ value: typeof initial === 'function' ? initial() : initial }));
    return [s.value, (next: any) => { s.value = typeof next === 'function' ? next(s.value) : next; }];
  },
  useRef(initial: any) {
    const i = cursor++;
    return slot(i, () => ({ current: initial }));
  },
  useMemo(fn: () => any, deps: unknown[]) {
    const i = cursor++;
    const s = slot(i, () => ({ deps: undefined as unknown[] | undefined, value: undefined as any }));
    if (!s.deps || changed(s.deps, deps)) { s.value = fn(); s.deps = deps; }
    return s.value;
  },
  useCallback(fn: Function, deps: unknown[]) {
    const i = cursor++;
    const s = slot(i, () => ({ deps: undefined as unknown[] | undefined, value: fn as Function }));
    if (!s.deps || changed(s.deps, deps)) { s.value = fn; s.deps = deps; }
    return s.value;
  },
  useEffect(fn: () => any, deps?: unknown[]) {
    const i = cursor++;
    const s = slot(i, () => ({ deps: undefined as unknown[] | undefined, ran: false }));
    if (!s.ran || !deps || changed(s.deps, deps)) {
      s.ran = true; s.deps = deps;
      pendingEffects.push({ fn });
    }
  },
  useLayoutEffect(fn: () => any, deps?: unknown[]) {
    const i = cursor++;
    const s = slot(i, () => ({ deps: undefined as unknown[] | undefined, ran: false }));
    if (!s.ran || !deps || changed(s.deps, deps)) {
      s.ran = true; s.deps = deps;
      pendingEffects.push({ fn });
    }
  },
}));
function renderer() {
  const slots: any[] = [];
  return (fn: () => any) => {
    currentSlots = slots; cursor = 0; pendingEffects = [];
    const tree = fn();
    const effects = pendingEffects; pendingEffects = [];
    for (const effect of effects) effect.fn();
    return tree;
  };
}

mock.module('react-native', () => ({
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', RefreshControl: 'RefreshControl',
  useWindowDimensions: () => ({ width: 393, height: 852, fontScale: 1 }),
}));
mock.module('@react-navigation/native', () => ({ useIsFocused: () => true }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme: {
    fg: '#000', fg2: '#555', fill: '#eee', fill2: '#ddd', surface: '#fff', inv: '#000', invfg: '#fff',
    dark: false, codebg: '#f4f4f4', green: '#0a0', warn: '#b00', warnbg: '#fee', line: '#ccc',
  } }),
  fontStyle: () => ({}), TABULAR_NUMS: {}, mix: () => '#000',
}));
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', BottomSheet: 'BottomSheet', EmptyState: 'EmptyState', HeaderCircleButton: 'HeaderCircleButton',
  MockPage: 'MockPage', PillRow: 'PillRow', PressableRow: 'PressableRow', PrimaryButton: 'PrimaryButton',
  SecondaryButton: 'SecondaryButton', Spinner: 'Spinner', Tap: 'Tap', useDockPad: () => 0, useHeaderPad: () => 0,
}));
mock.module('../src/hermes/client-context', () => ({
  useAuthState: () => ({ state: 'connected', profiles: [] }), useHermesClient: () => ({}),
}));
mock.module('../src/hermes/bots/bot-meta', () => ({ displayName: (row: any) => row?.name ?? '' }));
mock.module('../src/features/bots/conversation', () => ({ isCanonical: () => false }));
mock.module('../src/hermes/routines/routines-api', () => ({ fetchRunOutput: async () => '' }));
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE: 'hermate-test', TEST_PROFILE_ONLY: false }));
mock.module('../src/storage/prefs-store', () => ({ getPrefs: () => ({ pinnedTabs: [] }) }));
mock.module('../src/navigation/hub-layout', () => ({ featureLink: () => ({}) }));
mock.module('../src/navigation/hub-mode', () => ({ BACK_TO_HUB: {} }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: 'BotAvatar' }));
mock.module('../src/features/connectors/parts', () => ({ Chip: 'Chip' }));
mock.module('../src/features/bots/bots-store', () => ({ useRosterStatus: () => ({}) }));
mock.module('../src/features/chat/thread/Markdown', () => ({ Markdown: 'Markdown' }));
mock.module('../src/features/lock/use-step-up', () => ({ useStepUp: () => async () => true }));
mock.module('../src/features/notifications/use-inbox', () => ({ useInbox: () => ({}), heldByBotChat: () => false }));

const { WaitingApprovalCard } = await import('../src/features/notifications/InboxScreen');
const { ApprovalJobList, ApprovalDiffView } = await import('../src/features/approvals/ApprovalParts');
type ApprovalCard = import('../src/features/notifications/inbox-model').ApprovalCard;

function collect(node: any, out: any[] = []): any[] {
  if (Array.isArray(node)) { for (const item of node) collect(item, out); return out; }
  if (!node || typeof node !== 'object' || !node.props) return out;
  out.push(node);
  if (node.props.children != null) collect(node.props.children, out);
  return out;
}
const byType = (tree: any, type: unknown) => collect(tree).find((node) => node.type === type);
const byLabel = (tree: any, label: string) =>
  collect(tree).find((node) => node.props?.accessibilityLabel === label);
const action = (tree: any, label: string) =>
  collect(tree).find((node) => node.props?.label === label);

// The owner puts the full payload size and fingerprint in the original command, not in the partial diff.
{
  const render = renderer();
  const command = 'full new content: 60000 bytes, sha256: test';
  const draw = (partial: boolean) => render(() => ApprovalDiffView({ command, fileDiff: { partial, path: 'file', diff: '-a\n+b' } }));
  const toggle = (tree: any) => collect(tree).find(node => node.type === 'Tap' && node.props.accessibilityState?.expanded !== undefined);
  assert.equal(toggle(draw(false)), undefined);
  const button = toggle(draw(true));
  assert.equal(button.props.accessibilityState.expanded, false);
  button.props.onPress();
  const open = draw(true);
  assert.equal(toggle(open).props.accessibilityState.expanded, true);
  assert.ok(collect(open).some(node => node.props.selectable && node.props.children === command));
}

const jobs = [
  { index: 3, name: '三番目のジョブ', summary: 'C' },
  { index: 1, name: '一番目のジョブ', summary: 'A' },
  { index: 2, name: '二番目のジョブ', summary: '' },
];
const base: ApprovalCard = {
  kind: 'approval', profile: 'hermate-test', sessionId: 's-1', requestId: 'req-1',
  command: 'echo hi', description: '夜のジョブ', choices: ['once', 'deny'],
  routine: false, bot: 'hermate-test', title: 'チャット', since: 0, jobs,
};

{
  const render = renderer();
  const events: string[] = [];
  let card: ApprovalCard = { ...base };
  let readOnly = false;
  const props = () => ({
    card, bot: 'テスト', meta: 'テスト・今', busy: false, readOnly,
    onOpen: () => events.push('open'),
    onAnswer: (choice: string, selected: readonly number[]) => events.push(`answer:${choice}:${selected.join(',')}`),
    onLoadDetails: async () => { events.push('details'); },
  });
  const jobList = (tree: any) => byType(tree, ApprovalJobList);

  let tree = render(() => WaitingApprovalCard(props()));
  assert.deepEqual(jobList(tree).props.selected, [3, 1, 2], 'default selection is all jobs');
  assert.equal(action(tree, '今回だけ許可').props.disabled, false);
  assert.ok(byLabel(tree, '承認の詳細を確認'), 'an identified approval offers explicit detail confirmation');

  // Select a subset, then clear all.
  jobList(tree).props.onToggle(1);
  tree = render(() => WaitingApprovalCard(props()));
  assert.deepEqual(jobList(tree).props.selected, [3, 2]);
  jobList(tree).props.onClear();
  tree = render(() => WaitingApprovalCard(props()));
  assert.deepEqual(jobList(tree).props.selected, []);
  assert.equal(action(tree, '今回だけ許可').props.disabled, true, 'all cleared disables allow');
  assert.equal(action(tree, '拒否').props.disabled, false, 'deny stays possible with all cleared');

  // Detail fetch / poll / parent re-render replaces the card object and adds generation/details:
  // the cleared selection must stay cleared (not fall back to all jobs).
  card = { ...base, jobs: base.jobs!.map((job) => ({ ...job })), generation: 9, detailsLoaded: true, why: '理由' };
  tree = render(() => WaitingApprovalCard(props()));
  assert.deepEqual(jobList(tree).props.selected, [], 'detail load / poll does not reset the selection');
  assert.equal(action(tree, '今回だけ許可').props.disabled, true);
  assert.equal(action(tree, '拒否').props.disabled, false);
  assert.equal(byLabel(tree, '承認の詳細を確認'), undefined, 'loaded cards hide the detail action');

  // Tick one job, then poll again with a fresh card object: the choice survives and allow sends only it.
  jobList(tree).props.onToggle(2);
  tree = render(() => WaitingApprovalCard(props()));
  assert.deepEqual(jobList(tree).props.selected, [2]);
  card = { ...card, jobs: card.jobs!.map((job) => ({ ...job })) };
  tree = render(() => WaitingApprovalCard(props()));
  assert.deepEqual(jobList(tree).props.selected, [2], 'polling with fresh objects keeps the selected job');
  action(tree, '今回だけ許可').props.onPress();
  assert.equal(events.at(-1), 'answer:once:2');
  action(tree, '拒否').props.onPress();
  assert.equal(events.at(-1), 'answer:deny:2');

  // If the same card's rows change externally (same index, different job), ticks are cleared rather than
  // carried onto the new job; it never falls back to selecting all rows.
  card = { ...card, jobs: card.jobs!.map((job) => job.index === 2 ? { ...job, name: '別のジョブ' } : job) };
  tree = render(() => WaitingApprovalCard(props()));
  tree = render(() => WaitingApprovalCard(props()));
  assert.deepEqual(jobList(tree).props.selected, []);
  assert.equal(action(tree, '今回だけ許可').props.disabled, true);

  // The detail action is explicit: pressing it invokes the lookup; read-only disables it.
  card = { ...base };
  tree = render(() => WaitingApprovalCard(props()));
  assert.equal(typeof byLabel(tree, '承認の詳細を確認').props.onPress, 'function');
  byLabel(tree, '承認の詳細を確認').props.onPress();
  await Promise.resolve();
  assert.ok(events.includes('details'), 'the detail button only fetches when pressed');

  readOnly = true;
  tree = render(() => WaitingApprovalCard(props()));
  assert.equal(byLabel(tree, '承認の詳細を確認').props.disabled, true);
  assert.equal(action(tree, '今回だけ許可').props.disabled, true);
  assert.equal(action(tree, '拒否').props.disabled, true);
}

// Unidentified / srq- / malformed approvals never offer the detail action; malformed jobs stay deny-only.
{
  const render = renderer();
  const propsFor = (card: ApprovalCard) => ({
    card, bot: 'テスト', meta: 'テスト・今', busy: false, readOnly: false,
    onOpen: noop, onAnswer: noop, onLoadDetails: async () => {},
  });
  for (const card of [
    { ...base, requestId: 'srq-1' }, { ...base, kind: 'clarify' as const },
    { ...base, jobs: undefined, jobs_invalid: true as const },
  ]) {
    const tree = render(() => WaitingApprovalCard(propsFor(card)));
    assert.equal(byLabel(tree, '承認の詳細を確認'), undefined);
  }
  const invalidTree = render(() => WaitingApprovalCard(propsFor({ ...base, jobs: undefined, jobs_invalid: true })));
  assert.equal(action(invalidTree, '今回だけ許可').props.disabled, true);
  assert.equal(action(invalidTree, '拒否').props.disabled, false);
}

console.log('approval inbox card: detail action, selection persistence and fail-closed jobs passed');
