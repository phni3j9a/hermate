// bun poc/test-routine-pages.ts — routine list / detail / history / one-run page navigation and actions with
// fake hooks and gateway APIs (no native renderer, no network). Verifies the BottomSheet detail was replaced by
// independent RoutineDetail / RoutineRun routes, confirmations gate run / stop / delete, duplicate uses RoutineNew's
// duplicateId, and unavailable history is not invented.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { runWhen } from '../src/hermes/routines/routine-format';

const noop = () => {};
const now = Date.now();
const profile = { name: 'luna', path: '', display_name: 'ルナ', role: 'agent' };
const auth = { state: 'connected', demo: false, devAttach: false, profiles: [profile] };
const nav = {
  calls: [] as { kind: string; name?: string; params?: any; link?: any }[],
  navigate(name: string, params?: any) { this.calls.push({ kind: 'navigate', name, params }); },
  isFocused() { return true; },
  goBack() { this.calls.push({ kind: 'goBack' }); },
  popTo(name: string, params?: any) { this.calls.push({ kind: 'popTo', name, params }); },
  dispatch(a: any) { this.calls.push({ kind: 'dispatch', params: a }); },
};
const client = { reconnect: async () => {}, on: () => noop };

let fetchRunsImpl: (...args: any[]) => Promise<any> = async () => [];
let fetchOutputImpl: (...args: any[]) => Promise<string | null> = async () => null;
class FakeRunsUnavailable extends Error {}

const calls = {
  toggle: [] as [string, boolean][], remove: [] as string[], runNow: [] as string[], stopRun: [] as string[],
  refresh: 0, reload: 0, clearNotice: 0,
};
function job(over: Record<string, any> = {}) {
  return {
    id: 'job1', bot: 'luna', profile: 'luna', title: '朝のブリーフィング', prompt: '今日の予定をまとめる',
    schedule: '0 7 * * *', runAt: null, enabled: true, state: 'scheduled', nextRunAt: now + 3_600_000,
    lastRunAt: null, lastStatus: null, issue: null, deliver: 'bot-chat', repeat: null, continuity: false,
    kind: 'cron', contextFrom: [], failureDeliver: null, timezone: null, catchUp: null, graceMinutes: null,
    model: 'gpt-x', provider: null, enabledToolsets: null, copyBlocked: null, live: false,
    ...over,
  };
}
let routineState: Record<string, any> = {};
function setRoutines(over: Record<string, any> = {}) {
  routineState = {
    jobs: [job()], error: null, refreshing: false, connected: true, notice: null,
    refresh: async () => { calls.refresh++; },
    reload: async () => { calls.reload++; },
    toggle: async (target: any, on: boolean) => { calls.toggle.push([target.id, on]); },
    remove: async (target: any) => { calls.remove.push(target.id); },
    runNow: async (target: any) => { calls.runNow.push(target.id); },
    stopRun: async (target: any) => { calls.stopRun.push(target.id); },
    isRunning: () => false,
    isStopping: () => false,
    clearNotice: () => { calls.clearNotice++; },
    ...over,
  };
}
setRoutines();

// ---------------------------------------------------------------- tiny React hook harness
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

let focusCb: (() => any) | undefined;
mock.module('@react-navigation/native', () => ({
  useFocusEffect: (fn: () => any) => { focusCb = fn; },
}));
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView', RefreshControl: 'RefreshControl',
}));
mock.module('../src/components', () => ({
  AppSwitch: 'AppSwitch', BottomSheet: 'BottomSheet', ConfirmDialog: 'ConfirmDialog', EmptyState: 'EmptyState',
  FieldNote: 'FieldNote', MockPage: 'MockPage', PressableRow: 'PressableRow', PrimaryButton: 'PrimaryButton',
  Spinner: 'Spinner', SwitchRow: 'SwitchRow', Tap: 'Tap', TextButton: 'TextButton',
}));
mock.module('../src/theme', () => {
  const theme = {
    dark: false, bg: '#fff', surface: '#fff', fill: '#eee', fill2: '#eee', line: '#ddd', fg: '#111', fg2: '#555',
    inv: '#111', invfg: '#fff', invfg2: '#ccc', blue: '#07c', green: '#393', red: '#c33', warn: '#c33', yellow: '#cc3',
    badge: '#ccf', elevSoft: {}, elev: {}, elev2: {}, scrim: '#000', bg0: 'transparent', warnbg: '#fee', warnfg: '#c33',
    blue_t: '#def', red_t: '#fee', cyan: '#099', magenta: '#a26',
  };
  return { useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {} };
});
mock.module('../src/features/routines/icons', () => ({ Icon: 'Icon' }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: 'BotAvatar' }));
mock.module('../src/features/routines/TodayScreen', () => ({ TodayScreen: 'TodayScreen' }));
mock.module('../src/navigation/hub-mode', () => ({ BACK_TO_HUB: { type: 'BACK_TO_HUB' } }));
mock.module('../src/navigation/hub-layout', () => ({ featureLink: (_p: unknown, _f: unknown, link: unknown) => link }));
mock.module('../src/storage/prefs-store', () => ({ getPrefs: () => ({ pinnedTabs: ['home'] }) }));
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE_ONLY: false, TEST_PROFILE: 'hermate-test' }));
mock.module('../src/hermes/client-context', () => ({
  useAuthState: () => auth,
  useHermesClient: () => client,
  useProfiles: () => auth.profiles,
}));
mock.module('../src/hermes/routines/routines-api', () => ({
  routineScope: (p?: string) => p,
  RunsUnavailable: FakeRunsUnavailable,
  fetchRuns: (...args: any[]) => fetchRunsImpl(...args),
  fetchRunOutput: (...args: any[]) => fetchOutputImpl(...args),
}));
mock.module('../src/features/routines/use-routines', () => ({ useRoutines: () => routineState }));

const { RoutinesScreen } = await import('../src/features/routines/RoutinesScreen');
const { RoutineDetailScreen } = await import('../src/features/routines/RoutineDetailScreen');
const { RoutineRunsScreen } = await import('../src/features/routines/RoutineRunsScreen');
const { RoutineRunScreen } = await import('../src/features/routines/RoutineRunScreen');

// ---------------------------------------------------------------- tree helpers (elements only; no native views)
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
function elements(tree: any) { return walk(tree); }
function find(tree: any, pred: (el: any) => boolean) { return elements(tree).find(pred); }
function findType(tree: any, type: string) { return elements(tree).find((el) => el.type === type); }
function findProps(tree: any, props: Record<string, any>) {
  return elements(tree).find((el) => el.props && Object.entries(props).every(([k, v]) => el.props[k] === v));
}
function textList(tree: any): string[] {
  const out: string[] = [];
  const visit = (n: any) => {
    if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return; }
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (n && typeof n === 'object' && 'props' in n) visit(n.props?.children);
  };
  visit(tree);
  return out;
}
function mount() { hookSlots.length = 0; hookCursor = 0; }
function reset() {
  hookSlots.length = 0; hookCursor = 0;
  nav.calls.length = 0;
  calls.toggle.length = 0; calls.remove.length = 0; calls.runNow.length = 0; calls.stopRun.length = 0;
  calls.refresh = 0; calls.reload = 0; calls.clearNotice = 0;
  focusCb = undefined;
  auth.state = 'connected'; auth.devAttach = false;
}
function renderRoutines(route: any) {
  hookCursor = 0;
  return RoutinesScreen({ navigation: nav, route } as any);
}
function renderDetail(jobId: string, profileName?: string) {
  hookCursor = 0;
  return RoutineDetailScreen({ navigation: nav, route: { params: { jobId, profile: profileName } } } as any);
}
function renderRuns(jobId: string, profileName?: string, focusAt?: number, previous = false) {
  hookCursor = 0;
  return RoutineRunsScreen({ navigation: nav, route: { params: { jobId, profile: profileName, focusAt, previous } } } as any);
}
function renderRun(jobId: string, runId: string, profileName?: string) {
  hookCursor = 0;
  return RoutineRunScreen({ navigation: nav, route: { params: { jobId, runId, profile: profileName } } } as any);
}
const tick = () => Bun.sleep(0);
function rawRun(id: string, startMs: number, endMs: number | null, outcome: any, extra: Record<string, any> = {}) {
  return {
    id, title: 'session', started_at: Math.floor(startMs / 1000),
    ended_at: endMs === null ? null : Math.floor(endMs / 1000), execution_outcome: outcome, preview: '', ...extra,
  };
}

// ---------------------------------------------------------------- list: paper rows navigate to RoutineDetail / create / toggle
{
  reset();
  setRoutines({ jobs: [job(), job({ id: 'job2', title: '夜の点検', schedule: '0 22 * * *', enabled: false })] });
  mount();
  let tree = renderRoutines({ name: 'Routines', params: {} });
  let page = findType(tree, 'MockPage');
  assert.ok(page, 'routine list renders MockPage');
  assert.equal(page.props.title, 'ルーティン');
  assert.equal(page.props.subtitle, '決まった時刻に自動で実行します');
  assert.equal(page.props.act?.label, 'ルーティンを作成');
  page.props.act.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'RoutineNew', params: { profile: undefined } });
  const detailRow = findProps(tree, { accessibilityLabel: '朝のブリーフィングの詳細' });
  assert.ok(detailRow, 'a face row carries its detail label');
  assert.equal(detailRow.type, 'PressableRow');
  detailRow.props.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'RoutineDetail', params: { jobId: 'job1', profile: 'luna' } });
  const sw = find(tree, (el) => el.type === 'AppSwitch' && el.props.label === '朝のブリーフィング、有効');
  assert.ok(sw, 'row has an enable switch');
  sw.props.onValueChange(false);
  await tick();
  assert.deepEqual(calls.toggle, [['job1', false]]);
  assert.ok(elements(tree).some((el) => el.props?.children === '停止中'), 'paused section heading is rendered');

  // scoped list: subtitle names the Bot and the page carries its profile row
  reset();
  setRoutines({ jobs: [job()] });
  mount();
  tree = renderRoutines({ name: 'Routines', params: { profile: 'luna' } });
  page = findType(tree, 'MockPage');
  assert.equal(page.props.subtitle, 'ルナが決まった時刻に実行します');
  assert.equal(page.props.who?.name, 'luna');
}

// ---------------------------------------------------------------- detail: actions, confirmations, menu, history links
{
  const lastRunAt = now - 3_600_000;
  const detailJob = job({
    lastRunAt, lastStatus: 'ok', deliver: 'bot-chat,inbox', failureDeliver: 'inbox', timezone: 'Asia/Tokyo',
    continuity: true, catchUp: false, graceMinutes: 5, repeat: { times: 10, completed: 2 }, nextRunAt: now + 600_000,
  });
  reset();
  setRoutines({ jobs: [detailJob] });
  mount();
  let tree = renderDetail('job1', 'luna');
  let page = findType(tree, 'MockPage');
  assert.equal(page.props.title, '朝のブリーフィング');
  assert.ok(page.props.right, 'detail has the ... menu button');
  assert.equal(page.props.act?.label, '今すぐ実行');
  assert.equal(page.props.alt?.label, '編集');
  const sw = find(tree, (el) => el.type === 'SwitchRow');
  assert.ok(sw);
  assert.equal(sw.props.label, '有効');
  assert.equal(sw.props.value, true);
  assert.match(sw.props.description, /^次回 /);
  for (const heading of ['指示', '結果の送信先', '履歴']) {
    assert.ok(textList(tree).includes(heading), `detail section ${heading}`);
  }
  const labels = elements(tree).filter((el) => el.props?.label).map((el) => el.props.label);
  for (const label of ['成功したとき', '失敗したとき', 'タイムゾーン', '取りこぼした実行', 'モデル', '回数の上限']) {
    assert.ok(labels.includes(label), `detail line ${label}`);
  }
  assert.ok(textList(tree).includes('毎日 7:00'), 'big schedule is at the top');
  assert.ok(!textList(tree).includes('0 7 * * *'));
  assert.ok(textList(tree).includes('今日の予定をまとめる'), 'instruction text');
  assert.ok(textList(tree).some((t) => t.includes('受信トレイ')), 'delivery destination');

  // run now: confirm first, then runNow
  page.props.act.onPress();
  tree = renderDetail('job1', 'luna');
  let dialog = find(tree, (el) => el.type === 'ConfirmDialog' && el.props.title === '今すぐ実行しますか？');
  assert.ok(dialog && dialog.props.visible, 'run asks for confirmation');
  assert.deepEqual(calls.runNow, []);
  dialog.props.onConfirm();
  await tick();
  assert.deepEqual(calls.runNow, ['job1']);

  // edit alt goes straight to RoutineNew (edit mode)
  tree = renderDetail('job1', 'luna');
  findType(tree, 'MockPage').props.alt.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'RoutineNew', params: { profile: 'luna', jobId: 'job1' } });

  // ... menu: edit / duplicate / delete; duplicate keeps the source id so RoutineNew saves it paused
  tree = renderDetail('job1', 'luna');
  find(tree, (el) => el.type === 'Tap' && el.props.accessibilityLabel === 'このルーティンの操作').props.onPress();
  tree = renderDetail('job1', 'luna');
  let sheet = findType(tree, 'BottomSheet');
  assert.ok(sheet && sheet.props.visible, 'menu sheet opens');
  for (const title of ['編集', '複製', '削除']) {
    assert.ok(find(tree, (el) => el.props?.title === title), `menu action ${title}`);
  }
  find(tree, (el) => el.props?.title === '複製').props.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'RoutineNew', params: { profile: 'luna', duplicateId: 'job1' } });

  // delete: confirmation is required; cancel leaves it, confirm removes and goes back
  tree = renderDetail('job1', 'luna');
  find(tree, (el) => el.type === 'Tap' && el.props.accessibilityLabel === 'このルーティンの操作').props.onPress();
  tree = renderDetail('job1', 'luna');
  find(tree, (el) => el.props?.title === '削除').props.onPress();
  tree = renderDetail('job1', 'luna');
  dialog = find(tree, (el) => el.type === 'ConfirmDialog' && el.props.title === 'ルーティンを削除しますか？');
  assert.ok(dialog && dialog.props.visible);
  assert.deepEqual(calls.remove, [], 'no delete before confirming');
  dialog.props.onCancel();
  dialog.props.onConfirm(); // stale callback during the exit animation
  assert.deepEqual(calls.remove, []);
  tree = renderDetail('job1', 'luna');
  dialog = find(tree, (el) => el.type === 'ConfirmDialog' && el.props.title === 'ルーティンを削除しますか？');
  assert.ok(dialog && !dialog.props.visible);
  find(tree, (el) => el.type === 'Tap' && el.props.accessibilityLabel === 'このルーティンの操作').props.onPress();
  tree = renderDetail('job1', 'luna');
  find(tree, (el) => el.props?.title === '削除').props.onPress();
  tree = renderDetail('job1', 'luna');
  dialog = find(tree, (el) => el.type === 'ConfirmDialog' && el.props.title === 'ルーティンを削除しますか？');
  dialog.props.onConfirm();
  dialog.props.onConfirm();
  await tick();
  assert.deepEqual(calls.remove, ['job1']);
  assert.deepEqual(nav.calls.pop(), { kind: 'goBack' });

  // history links: all runs, and 前回 with the last run's focus time
  tree = renderDetail('job1', 'luna');
  find(tree, (el) => el.props?.title === '実行履歴').props.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'RoutineRuns', params: { jobId: 'job1', profile: 'luna', focusAt: undefined, previous: false } });
  find(tree, (el) => el.props?.title === '前回').props.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'RoutineRuns', params: { jobId: 'job1', profile: 'luna', focusAt: lastRunAt, previous: true } });
}

// ---------------------------------------------------------------- detail: running shows stop and confirms it
{
  reset();
  setRoutines({ jobs: [job()], isRunning: () => true });
  mount();
  let tree = renderDetail('job1', 'luna');
  let page = findType(tree, 'MockPage');
  assert.equal(page.props.act?.label, '今回の実行を中止');
  assert.equal(page.props.alt, undefined);
  page.props.act.onPress();
  tree = renderDetail('job1', 'luna');
  const dialog = find(tree, (el) => el.type === 'ConfirmDialog' && el.props.title === '今回の実行を中止しますか？');
  assert.ok(dialog && dialog.props.visible);
  assert.deepEqual(calls.stopRun, []);
  dialog.props.onConfirm();
  await tick();
  assert.deepEqual(calls.stopRun, ['job1']);
}

// ---------------------------------------------------------------- history: flat grouped rows open RoutineRun; focusAt opens one
{
  const todayStart = new Date(now).setHours(8, 0, 0, 0), todayEnd = todayStart + 125_000;
  const oldStart = now - 12 * 86_400_000, oldEnd = oldStart + 40_000;
  const runs = [
    rawRun('runToday', todayStart, todayEnd, { status: 'completed' }),
    rawRun('runOld', oldStart, oldEnd, { status: 'failed' }, { title: 'FAILED · タイムアウト' }),
  ];
  reset();
  setRoutines({ jobs: [job()] });
  fetchRunsImpl = async () => runs;
  fetchOutputImpl = async () => null;
  mount();
  let tree = renderRuns('job1', 'luna');
  let page = findType(tree, 'MockPage');
  assert.equal(page.props.title, '実行履歴');
  assert.equal(page.props.subtitle, '朝のブリーフィング');
  assert.ok(focusCb, 'history loads in focus effect');
  const leave = focusCb!();
  await tick();
  tree = renderRuns('job1', 'luna');
  const headings = elements(tree).filter((el) => el.props?.children === '今日' || el.props?.children === 'それ以前').map((el) => el.props.children);
  assert.ok(headings.includes('今日') && headings.includes('それ以前'), 'runs grouped 今日 / それ以前');
  const todayRow = find(tree, (el) => el.props?.title === runWhen(todayStart) && typeof el.props.onPress === 'function');
  assert.ok(todayRow, 'flat row for today run');
  assert.ok(todayRow.props.subtitle.startsWith('成功'), 'row names the result');
  todayRow.props.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'RoutineRun', params: { jobId: 'job1', runId: 'runToday', profile: 'luna' } });
  const errorRow = find(tree, (el) => el.props?.title === runWhen(oldStart) && typeof el.props.onPress === 'function');
  assert.ok(errorRow && errorRow.props.subtitle.includes('失敗') && errorRow.props.subtitle.includes('タイムアウト'));
  leave?.();

  // a focusAt in a run's minute navigates to its single-run page once
  reset();
  setRoutines({ jobs: [job()] });
  fetchRunsImpl = async () => runs;
  mount();
  renderRuns('job1', 'luna', todayStart);
  const leaveFocus = focusCb!();
  await tick();
  renderRuns('job1', 'luna', todayStart);
  assert.deepEqual(nav.calls.filter((c) => c.name === 'RoutineRun'), [
    { kind: 'navigate', name: 'RoutineRun', params: { jobId: 'job1', runId: 'runToday', profile: 'luna' } },
  ]);
  leaveFocus?.();

  reset();
  mount();
  renderRuns('job1', 'luna', todayEnd, true);
  const leavePrevious = focusCb!();
  await tick();
  renderRuns('job1', 'luna', todayEnd, true);
  assert.equal(nav.calls.pop()?.params.runId, 'runToday', '前回 matches the completion minute, not the start');
  leavePrevious?.();

  // dev-attach: history says it is unavailable instead of inventing runs
  reset();
  setRoutines({ jobs: [job()] });
  fetchRunsImpl = async () => { throw new FakeRunsUnavailable(); };
  mount();
  renderRuns('job1', 'luna');
  const leaveUnavailable = focusCb!();
  await tick();
  const unavailable = renderRuns('job1', 'luna');
  assert.ok(textList(unavailable).some((t) => t.includes('この接続では実行履歴を読み込めません')));
  leaveUnavailable?.();
}

// ---------------------------------------------------------------- one run: status, duration, destination, model, output, chat link
{
  const start = now - 180_000, end = now - 140_000;
  const runs = [rawRun('run1', start, end, { status: 'completed' }, { preview: 'プレビュー' })];
  reset();
  setRoutines({ jobs: [job({ model: 'gpt-x' })] });
  fetchRunsImpl = async () => runs;
  fetchOutputImpl = async () => 'サーバーに残った出力';
  mount();
  renderRun('job1', 'run1', 'luna');
  const leave = focusCb!();
  await tick();
  renderRun('job1', 'run1', 'luna');
  await tick();
  const tree = renderRun('job1', 'run1', 'luna');
  const page = findType(tree, 'MockPage');
  assert.equal(page.props.title, `${runWhen(start)} の実行`);
  assert.equal(page.props.subtitle, '朝のブリーフィング');
  assert.equal(page.props.act?.label, 'ルナのチャットを開く');
  const lines = elements(tree).filter((el) => el.props?.label && typeof el.props.label === 'string');
  const valueOf = (label: string) => {
    const el = lines.find((x) => x.props.label === label);
    return el ? el.props.children : undefined;
  };
  assert.equal(valueOf('所要時間'), '40 秒');
  assert.equal(valueOf('結果の送信先'), 'ルナのチャット');
  assert.equal(valueOf('モデル'), 'gpt-x');
  assert.ok(textList(tree).includes('サーバーに残った出力'), 'fetched output is shown');
  page.props.act.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'popTo', name: 'Main', params: { screen: 'BotChat', params: { profile: 'luna' } } });
  fetchOutputImpl = async () => '更新後の出力';
  page.props.refreshControl.props.onRefresh();
  await tick();
  renderRun('job1', 'run1', 'luna');
  await tick();
  assert.ok(textList(renderRun('job1', 'run1', 'luna')).includes('更新後の出力'), 'pull retries the same session');
  leave?.();

  // a failed run shows the error reason and says there is no output when there is none
  reset();
  setRoutines({ jobs: [job({ model: 'gpt-x' })] });
  fetchRunsImpl = async () => [rawRun('run2', start, end, { status: 'failed' }, { title: 'FAILED · タイムアウト' })];
  fetchOutputImpl = async () => null;
  mount();
  renderRun('job1', 'run2', 'luna');
  const leave2 = focusCb!();
  await tick();
  renderRun('job1', 'run2', 'luna');
  await tick();
  const errorTree = renderRun('job1', 'run2', 'luna');
  assert.ok(textList(errorTree).includes('失敗'));
  assert.ok(textList(errorTree).includes('タイムアウト'));
  assert.ok(textList(errorTree).includes('出力はありません。'));
  const errLine = elements(errorTree).find((el) => el.props?.label === 'エラー');
  assert.ok(errLine, 'error line is present');
  leave2?.();
}


// ---------------------------------------------------------------- dev-attach: edit / run / duplicate are disabled, never faked
{
  reset();
  auth.devAttach = true;
  setRoutines({ jobs: [job()] });
  mount();
  const tree = renderDetail('job1', 'luna');
  const page = findType(tree, 'MockPage');
  assert.equal(page.props.act?.label, '今すぐ実行');
  assert.equal(page.props.act?.disabled, true);
  assert.equal(page.props.alt?.disabled, true);
  assert.equal(find(tree, (el) => el.props?.title === '編集').props.disabled, true);
  assert.equal(find(tree, (el) => el.props?.title === '複製').props.disabled, true);
  assert.ok(textList(tree).some((t) => t.includes('この接続では編集と今すぐ実行はできません')));
  reset();
}

// ---------------------------------------------------------------- a deleted / missing routine stays an honest not-found page
{
  reset();
  setRoutines({ jobs: [] });
  mount();
  const tree = renderDetail('gone', 'luna');
  assert.equal(findType(tree, 'EmptyState')?.props.title, 'ルーティンが見つかりません');
}

// The gateway must receive exactly the enabled state the user confirmed, even after cron.changed.
{
  reset();
  const original = job();
  let sent;
  setRoutines({ jobs: [original], runNow: async (r: unknown) => { sent = r; } });
  findType(renderDetail('job1', 'luna'), 'MockPage').props.act.onPress();
  routineState.jobs = [job({ enabled: false })];
  const dialog = find(renderDetail('job1', 'luna'), e => e.type === 'ConfirmDialog' && e.props.visible);
  assert.equal(dialog.props.title, '今すぐ実行しますか？');
  dialog.props.onConfirm();
  assert.equal(sent, original);
  await tick();
  routineState.jobs = [];
  routineState.notice = { jobKey: 'luna\njob1', text: '実行しました', alert: false };
  const gone = renderDetail('job1', 'luna');
  assert.ok(find(gone, e => e.props.notice === routineState.notice));
  assert.ok(!findType(gone, 'MockPage').props.act);
  findProps(gone, { title: '実行履歴' }).props.onPress();
  assert.equal(nav.calls.pop()?.name, 'RoutineRuns');
}

// A scheduler-owned run is stoppable even when the job list has no live_execution.
{
  reset();
  setRoutines();
  const active = rawRun('active', now, null, null, { scheduler_owned: true });
  fetchRunsImpl = async () => [active];
  renderDetail('job1', 'luna');
  const blur = focusCb!();
  await tick();
  assert.equal(findType(renderDetail('job1', 'luna'), 'MockPage').props.act.label, '今回の実行を中止');
  blur?.();
  reset();
  fetchOutputImpl = async () => '途中';
  renderRun('job1', 'active', 'luna');
  const update = focusCb!;
  const leave = update();
  await tick();
  renderRun('job1', 'active', 'luna');
  await tick();
  assert.ok(textList(renderRun('job1', 'active', 'luna')).includes('途中'));
  leave?.();
  fetchRunsImpl = async () => [rawRun('active', now, now + 90_000, { status: 'completed' })];
  fetchOutputImpl = async () => '最終出力';
  const leaveAgain = update();
  await tick();
  renderRun('job1', 'active', 'luna');
  await tick();
  assert.ok(textList(renderRun('job1', 'active', 'luna')).includes('最終出力'));
  leaveAgain?.();
}

// After a one-off vanishes, the notice still opens the correct owner's history from either parent.
for (const name of ['TodayTab', 'Routines']) {
  reset();
  setRoutines({ jobs: [], notice: { jobKey: 'luna\njob1', jobId: 'job1', profile: 'luna', text: '実行しました', alert: false } });
  const parent = renderRoutines({ name });
  findProps(parent, { label: '実行履歴' }).props.onPress();
  assert.deepEqual(nav.calls.pop(), { kind: 'navigate', name: 'RoutineRuns', params: { jobId: 'job1', profile: 'luna' } });
}

console.log('routine list, detail, history and single-run pages passed');
