// bun poc/test-approval-inbox.ts — the inbox tray answers with the conversation's own card: it keeps its job selection
// across detail loads, polling and parent re-renders, sends only what is ticked, and reads details only when asked.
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
  View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', ScrollView: 'ScrollView',
  AppState: { currentState: 'active', addEventListener: () => ({ remove: noop }) },
}));
mock.module('react-native-reanimated', () => ({
  default: { View: 'AnimatedView' }, useAnimatedStyle: () => ({}), useSharedValue: (value: unknown) => slot(cursor++, () => ({ value })),
}));
const theme = {
  fg: '#000', fg2: '#555', bg: '#fff', fill: '#eee', fill2: '#ddd', surface: '#fff', inv: '#000', invfg: '#fff',
  dark: false, codebg: '#f4f4f4', green: '#0a0', warn: '#b00', warnbg: '#fee', line: '#ccc',
};
mock.module('../src/theme', () => ({
  useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {}, mix: () => '#000',
  agentColor: (color: string) => color, AGENT_PALETTE: [{ light: '#123456' }],
}));
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', Tap: 'Tap', Spinner: 'Spinner', PrimaryButton: 'PrimaryButton', SecondaryButton: 'SecondaryButton', hapticSelection: noop,
}));
mock.module('../src/components/motion', () => ({ buzz: noop, useReducedMotion: () => true }));
mock.module('../src/features/bots/team-model', () => ({ agentLook: () => ({ color: '#abcdef' }) }));
mock.module('../src/features/chat/parts', () => ({ ChatDialog: 'ChatDialog' }));
mock.module('../src/features/chat/thread/Icon', () => ({ Icon: 'Icon' }));
mock.module('../src/features/chat/thread/Fill', () => ({ Fill: 'Fill' }));

const { ApprovalBody } = await import('../src/features/chat/thread/ApprovalBody');
const { ApprovalPromptCard, ApprovalCardView } = await import('../src/features/chat/thread/ConversationCards');
const { ApprovalJobList, ApprovalDiffView, ApprovalFacts, ApprovalNotices } = await import('../src/features/approvals/ApprovalParts');
const { canLoadApprovalDetails } = await import('../src/features/notifications/inbox-api');
const { preserveApprovalDetails, standingApproval } = await import('../src/features/notifications/inbox-model');
type ApprovalCard = import('../src/features/notifications/inbox-model').ApprovalCard;

function collect(node: any, out: any[] = []): any[] {
  if (Array.isArray(node)) { for (const item of node) collect(item, out); return out; }
  if (!node || typeof node !== 'object' || !node.props) return out;
  out.push(node);
  if (node.props.children != null) collect(node.props.children, out);
  if (node.props.extra != null) collect(node.props.extra, out);
  return out;
}
const byType = (tree: any, type: unknown) => collect(tree).find((node) => node.type === type);
const byLabel = (tree: any, label: string) =>
  collect(tree).find((node) => node.props?.accessibilityLabel === label || (typeof node.type === 'function' && node.props?.label === label));
const settled = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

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

/** The body as the tray mounts it: its own hooks, the card's hooks, and the card's view. */
function mount(first: ApprovalCard, more: { active?: boolean; details?: () => Promise<void> } = {}) {
  const body = renderer(), prompt = renderer();
  const answers: [string, number[] | undefined][] = [];
  let card = first;
  const draw = () => {
    const outer: any = body(() => ApprovalBody({
      id: 'a:1', command: card.command, description: card.description, details: card, choices: card.choices, active: more.active ?? true,
      onDetails: more.details, onAnswer: async (choice, include) => { answers.push([choice, include]); return true; },
    }));
    assert.equal(outer.type, ApprovalPromptCard);
    const inner: any = prompt(() => ApprovalPromptCard(outer.props));
    const view = collect(inner).find((n) => n.type === ApprovalCardView);
    return { outer, inner, view: ApprovalCardView(view.props) as any };
  };
  /** Effects of a new request reset the card, so what a person sees is the draw after it. */
  const show = () => { draw(); return draw(); };
  return {
    show, draw, answers,
    put(next: ApprovalCard) { card = next; return show(); },
    jobList: () => byType(draw().view, ApprovalJobList),
    async allow() {
      byLabel(draw().view, '長押しせずに許可する').props.onPress();
      const ask = draw().inner, dialog = byType(ask, 'ChatDialog');
      assert.equal(dialog.props.visible, true, 'the way without holding asks first');
      collect(ask).find((n) => n.props.label === '許可する').props.onPress();
      await settled();
    },
  };
}

// The tray's card is the conversation's: no second head, and everything the request says is there.
{
  const m = mount({ ...base, why: '夜間の点検', runs_on: 'docker', optional: true });
  const { view, outer } = m.show();
  assert.equal(outer.props.bare, true);
  assert.equal(outer.props.card.why, '夜間の点検');
  assert.ok(byType(view, ApprovalNotices) && byType(view, ApprovalFacts));
  assert.equal(collect(view).some((n) => n.props.children === '許可を待っています'), false, 'the place draws the head');
}

{
  const m = mount({ ...base });
  m.show();
  assert.deepEqual(m.jobList().props.selected, [3, 1, 2], 'default selection is all jobs');
  assert.ok(byLabel(m.draw().view, '長押しで許可'));

  // Select a subset, then clear all: only a refusal is left.
  m.jobList().props.onToggle(1);
  assert.deepEqual(m.jobList().props.selected, [3, 2]);
  m.jobList().props.onClear();
  assert.deepEqual(m.jobList().props.selected, []);
  assert.equal(byLabel(m.draw().view, '長押しで許可'), undefined, 'all cleared leaves nothing to allow');
  assert.equal(byLabel(m.draw().view, '長押しせずに許可する'), undefined);
  assert.ok(byLabel(m.draw().view, '拒否'), 'deny stays possible with all cleared');

  // A detail load or a poll replaces the card object: the cleared selection must stay cleared.
  m.put({ ...base, jobs: jobs.map((job) => ({ ...job })), generation: 9, detailsLoaded: true, why: '理由' });
  assert.deepEqual(m.jobList().props.selected, [], 'detail load does not reset the selection');
  assert.equal(byLabel(m.draw().view, '長押しで許可'), undefined);

  // Tick one job, then poll again with fresh objects: the same card stays, and allowing sends only that job.
  m.jobList().props.onToggle(2);
  const before = m.draw().outer.props.card;
  m.put({ ...base, jobs: jobs.map((job) => ({ ...job })), generation: 9, detailsLoaded: true, why: '理由' });
  assert.equal(m.draw().outer.props.card, before, 'a poll with the same request does not restart the card under a finger');
  assert.deepEqual(m.jobList().props.selected, [2], 'polling keeps the selected job');
  await m.allow();
  assert.deepEqual(m.answers.at(-1), ['once', [2]]);

  // If the same card's rows change (same index, different job), ticks are cleared rather than carried onto the new job.
  m.put({ ...base, jobs: jobs.map((job) => job.index === 2 ? { ...job, name: '別のジョブ' } : job) });
  assert.deepEqual(m.jobList().props.selected, []);
  assert.equal(byLabel(m.draw().view, '長押しで許可'), undefined);
}

// Refusing never names jobs, whatever is ticked.
{
  const m = mount({ ...base });
  m.show();
  byLabel(m.draw().view, '拒否').props.onPress();
  await settled();
  assert.deepEqual(m.answers, [['deny', undefined]]);
}

// Reading the details is explicit, once at a time, and nothing can be answered meanwhile.
{
  let reads = 0, done = noop;
  const m = mount({ ...base }, { details: () => { reads++; return new Promise<void>((resolve) => { done = resolve; }); } });
  m.show();
  const button = () => byLabel(m.draw().view, '承認の詳細を確認');
  assert.ok(button(), 'the action sits inside the card');
  assert.equal(reads, 0, 'nothing is read by drawing it');
  button().props.onPress();
  assert.equal(reads, 1);
  assert.equal(button().props.disabled, true);
  button().props.onPress();
  assert.equal(reads, 1);
  assert.equal(m.draw().outer.props.active, false);
  byLabel(m.draw().view, '拒否').props.onPress();
  await settled();
  assert.deepEqual(m.answers, []);
  done(); await settled(); await settled();
  assert.equal(m.draw().outer.props.active, true);
  assert.equal(button().props.disabled, false);
}

// Unidentified / srq- / malformed approvals have no details to read; malformed jobs stay deny-only.
assert.equal(canLoadApprovalDetails(base), true);
for (const card of [
  { ...base, requestId: 'srq-1' }, { ...base, kind: 'clarify' as const }, { ...base, jobs: undefined, jobs_invalid: true as const },
]) assert.equal(canLoadApprovalDetails(card), false);
{
  const m = mount({ ...base, jobs: undefined, jobs_invalid: true });
  const { view } = m.show();
  assert.equal(byLabel(view, '長押しで許可'), undefined);
  byLabel(view, '拒否').props.onPress();
  await settled();
  assert.deepEqual(m.answers, [['deny', undefined]]);
}

// Between the tap and the answer (a fingerprint takes a while) the request may be replaced under the same id.
{
  const now = { ...base, jobs: jobs.map((job) => ({ ...job })) };
  assert.equal(standingApproval([now], base, false), now);
  assert.equal(standingApproval([], base, false), 'gone');
  assert.equal(standingApproval([{ ...now, command: 'rm -rf /' }], base, false), 'gone');
  const swapped = { ...now, jobs: now.jobs.map((job) => job.index === 2 ? { ...job, name: '別のジョブ' } : job) };
  assert.equal(standingApproval([swapped], base, false), 'changed', 'ticks never land on other jobs');
  assert.equal(standingApproval([swapped], base, true), swapped, 'refusing is still right');
  assert.equal(standingApproval([{ ...now, jobs: undefined }], base, false), 'changed');
  assert.equal(standingApproval([{ ...now, jobs: undefined, jobs_invalid: true }], { ...base, jobs: undefined }, false), 'changed');
}

// What was read on request stays through the polls that leave it out.
{
  const read: ApprovalCard = { ...base, generation: 4, detailsLoaded: true, effect: { action: 'send', recipients: ['a'], unreadable: [] } as any };
  const kept = preserveApprovalDetails({ ...base, since: 5 }, read);
  assert.equal(kept.detailsLoaded, true);
  assert.deepEqual(kept.effect, read.effect);
}

console.log('approval inbox card: detail action, selection persistence and fail-closed jobs passed');
