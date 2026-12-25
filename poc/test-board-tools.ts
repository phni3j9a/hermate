// bun poc/test-board-tools.ts — behavioural checks for the three board tool pages
// (Stats / BoardDiagnostics / Orchestration) without a native renderer: each is a
// route-owned MockPage pinned to its board (createKanbanApi board option), honours
// connection + read-only guards, routes task links, confirms reclaim before the
// API call, hands reassign to the existing TaskReassignSheet props, and keeps
// orchestration saves partial and auto-describe behind the overwrite guard.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { DEFAULT_WORKFLOW } from '../src/hermes/kanban/workflow';
import type {
  KanbanAssignee, KanbanBoardStats, KanbanDiagnostic, KanbanDiagnosticsResult, KanbanOrchestration,
  KanbanProfile, KanbanWorkflow,
} from '../src/hermes/kanban/types';

const noop = () => {};
const now = 1_800_000_000;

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

// ---------------------------------------------------------------- controlled modules
const liveProfiles = [
  { name: 'luna', path: '', display_name: 'ルナ' },
  { name: 'research-bot', path: '', display_name: 'リサーチ' },
  { name: 'default', path: '', display_name: '既定' },
  { name: 'mech', path: '', display_name: 'メカ' },
];
let auth: any = {
  state: 'connected', devAttach: false, demo: false, writable: true, profiles: liveProfiles, origin: 'https://gw.example',
  username: 'tester', subject: 'u1', issuer: null,
};
const fakeClient: any = { reconnect: async () => {} };
const toasts: string[] = [];
const nav = {
  calls: [] as { kind: string; name?: string; params?: any }[],
  navigate(name: string, params?: any) { this.calls.push({ kind: 'navigate', name, params }); },
  goBack() { this.calls.push({ kind: 'goBack' }); },
  isFocused() { return true; },
};

let focused = true;
mock.module('@react-navigation/native', () => ({ useIsFocused: () => focused }));
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView', RefreshControl: 'RefreshControl',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
mock.module('../src/theme', () => {
  const theme = {
    dark: false, bg: '#fff', surface: '#fff', fill: '#eee', fill2: '#eee', line: '#ddd', fg: '#111', fg2: '#555',
    inv: '#111', invfg: '#fff', invfg2: '#ccc', blue: '#07c', green: '#393', red: '#c33', warn: '#c33', yellow: '#cc3',
    badge: '#ccf', elevSoft: {}, elev: {}, elev2: {}, scrim: '#000', bg0: 'transparent', warnbg: '#fee', warnfg: '#c33',
    blue_t: '#def', red_t: '#fee', cyan: '#099', magenta: '#a26', dockActive: '#222',
  };
  return { useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {} };
});
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', ConfirmDialog: 'ConfirmDialog', CrewPicker: 'CrewPicker', EmptyState: 'EmptyState',
  MockPage: 'MockPage', OptionChip: 'OptionChip', PrimaryButton: 'PrimaryButton', SecondaryButton: 'SecondaryButton',
  SwitchRow: 'SwitchRow', Tap: 'Tap', PressableRow: 'PressableRow', useKeyboardHeight: () => 0,
}));
mock.module('../src/features/kanban/parts', () => ({
  AssigneeFace: 'AssigneeFace', BriefField: 'BriefField', KanbanLoading: 'KanbanLoading', PaperRow: 'PaperRow',
  SectionHeading: 'SectionHeading',
  useAgentName: () => (name?: string | null) => {
    if (!name) return '未割当';
    const row = liveProfiles.find((p) => p.name === name);
    return row?.display_name || row?.name || name;
  },
}));
mock.module('../src/features/kanban/kanban-logic', () => ({
  describeKanbanFailure: (e: any) => e?.message ?? String(e ?? '操作できませんでした。'),
  formatTaskTime: (seconds: number) => `${seconds}`,
}));
mock.module('../src/features/kanban/TaskReassignSheet', () => ({ TaskReassignSheet: 'TaskReassignSheet' }));
mock.module('../src/features/vault/parts', () => ({ KeyboardSheet: 'KeyboardSheet' }));
mock.module('../src/features/connectors/parts', () => ({ Note: 'Note', Notice: 'Notice' }));
mock.module('../src/features/bots/Toast', () => ({
  useToast: () => ({ show: (message: string) => { toasts.push(message); }, node: null }),
}));
mock.module('expo-clipboard', () => ({ setStringAsync: async () => {} }));
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE_ONLY: false, TEST_PROFILE: 'hermate-test' }));
mock.module('../src/hermes/client-context', () => ({
  useHermesClient: () => fakeClient,
  useAuthState: () => auth,
  useProfiles: () => liveProfiles,
}));

type ApiCall = [string, ...any[]];
let apiCalls: ApiCall[] = [];
let apiOptions: any[] = [];
let fakeApi: any;
let apiBehavior: Record<string, (args: any[]) => any> = {};

function makeApi() {
  apiCalls = [];
  fakeApi = {
    dispose: noop,
    board: () => apiOptions.at(-1)?.board ?? '',
    fetchStats: async () => { apiCalls.push(['fetchStats']); return apiBehavior.fetchStats?.([]); },
    fetchWorkflow: async () => { apiCalls.push(['fetchWorkflow']); return apiBehavior.fetchWorkflow?.([]) ?? DEFAULT_WORKFLOW; },
    fetchDiagnostics: async () => { apiCalls.push(['fetchDiagnostics']); return apiBehavior.fetchDiagnostics?.([]); },
    fetchProfiles: async () => { apiCalls.push(['fetchProfiles']); return apiBehavior.fetchProfiles?.([]) ?? []; },
    fetchAssignees: async () => { apiCalls.push(['fetchAssignees']); return apiBehavior.fetchAssignees?.([]) ?? []; },
    fetchOrchestration: async () => { apiCalls.push(['fetchOrchestration']); return apiBehavior.fetchOrchestration?.([]); },
    saveOrchestration: async (patch: any) => { apiCalls.push(['saveOrchestration', patch]); return apiBehavior.saveOrchestration?.([patch]) ?? patch; },
    updateProfileDescription: async (profile: string, description: string) => {
      apiCalls.push(['updateProfileDescription', profile, description]);
      return apiBehavior.updateProfileDescription?.([profile, description]) ?? { ok: true, profile, description: description.trim() };
    },
    describeProfileAuto: async (profile: string) => {
      apiCalls.push(['describeProfileAuto', profile]);
      return apiBehavior.describeProfileAuto?.([profile]) ?? { ok: true, profile, reason: 'described', description: '自動の説明' };
    },
    reclaimTask: async (id: string) => {
      apiCalls.push(['reclaimTask', id]);
      return apiBehavior.reclaimTask?.([id]) ?? { ok: true, task_id: id };
    },
  };
  return fakeApi;
}
mock.module('../src/hermes/kanban/kanban-api', () => ({
  createKanbanApi: (_client: any, options: any) => {
    apiOptions.push(options);
    return fakeApi;
  },
  toKanbanError: (error: any) => error,
}));

const { StatsScreen } = await import('../src/features/kanban/StatsScreen');
const { BoardDiagnosticsScreen } = await import('../src/features/kanban/BoardDiagnosticsScreen');
const { OrchestrationScreen } = await import('../src/features/kanban/OrchestrationScreen');

// ---------------------------------------------------------------- tree helpers (function components expanded, native mocks stay strings)
type El = { type: any; props: any };
function walk(node: any, out: El[] = []): El[] {
  if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) { for (const item of node) walk(item, out); return out; }
  if (typeof node !== 'object' || !('type' in node) || !('props' in node)) return out;
  const el = node as El;
  out.push(el);
  if (typeof el.type === 'function') {
    walk(el.type(el.props), out);
    return out;
  }
  for (const value of Object.values(el.props ?? {})) {
    if (value && typeof value === 'object') walk(value, out);
  }
  return out;
}
function elements(tree: any) { return walk(tree); }
function findAll(tree: any, pred: (el: El) => boolean) { return elements(tree).filter(pred); }
function find(tree: any, pred: (el: El) => boolean) { return elements(tree).find(pred); }
function findByType(tree: any, type: string) { return find(tree, (el) => el.type === type); }
function findLabel(tree: any, label: string) {
  return find(tree, (el) => el.props?.accessibilityLabel === label);
}
function primitives(node: any): string[] {
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(primitives);
  return [];
}
function textList(tree: any): string[] {
  const out: string[] = [];
  for (const el of elements(tree)) {
    out.push(...primitives(el.props?.children));
    if (el.type === 'Notice' && typeof el.props?.text === 'string') out.push(el.props.text);
  }
  return out;
}
const tick = () => Bun.sleep(0);

function reset(overrides: { auth?: Partial<typeof auth>; behaviors?: typeof apiBehavior } = {}) {
  for (const slot of hookSlots) slot?.cleanup?.();
  hookSlots.length = 0; hookCursor = 0;
  toasts.length = 0; nav.calls.length = 0;
  apiOptions = [];
  apiBehavior = overrides.behaviors ?? {};
  auth = {
    state: 'connected', devAttach: false, demo: false, writable: true, profiles: liveProfiles,
    origin: 'https://gw.example', username: 'tester', subject: 'u1', issuer: null,
    ...overrides.auth,
  };
  makeApi();
}

function renderStats(board = 'library') {
  hookCursor = 0;
  return StatsScreen({ navigation: nav, route: { params: { board } } } as any);
}
function renderDiagnostics(board = 'library', extra: Record<string, any> = {}) {
  hookCursor = 0;
  return BoardDiagnosticsScreen({ navigation: nav, route: { params: { board, ...extra } } } as any);
}
function renderOrchestration(board = 'library') {
  hookCursor = 0;
  return OrchestrationScreen({ navigation: nav, route: { params: { board } } } as any);
}

// ---------------------------------------------------------------- Stats page
{
  const stats: KanbanBoardStats = {
    by_status: { triage: 1, ready: 2, blocked: 1, running: 0, archived: 5 },
    by_assignee: { luna: { ready: 2 }, 'research-bot': { triage: 1 } },
    oldest_ready_age_seconds: 21_600,
    now,
  };
  const workflow: KanbanWorkflow = {
    ...DEFAULT_WORKFLOW,
    columns: [...DEFAULT_WORKFLOW.columns],
  };
  reset({ behaviors: { fetchStats: () => stats, fetchWorkflow: () => workflow } });
  renderStats('library');
  await tick();
  const tree = renderStats('library');
  assert.deepEqual(apiOptions.at(-1), { board: 'library' }, 'stats API is pinned to the route board');
  const page = findByType(tree, 'MockPage');
  assert.ok(page, 'stats renders MockPage');
  assert.equal(page.props.title, 'ボードの統計');
  assert.equal(page.props.subtitle, undefined);
  assert.equal(page.props.who, undefined);
  assert.ok(page.props.refreshControl, 'stats keeps pull-to-refresh');
  const texts = textList(tree);
  for (const expected of ['合計', '最長の Ready 待ち', '6 時間', 'アーカイブしたタスクは含みません。']) {
    assert.ok(texts.includes(expected), `stats text ${expected}`);
  }
  assert.deepEqual(findAll(tree, (el) => el.type === 'SectionHeading').map((el) => el.props.title),
    ['ステータス別', '担当別'], 'stats section headings');
  assert.ok(findAll(tree, (el) => el.type === 'AssigneeFace' && el.props.name === 'luna').length > 0, 'real face for assigned rows');
  assert.ok(findAll(tree, (el) => el.type === 'AssigneeFace' && el.props.name === 'research-bot').length > 0);
  // Stage rows keep board order / Japanese labels and counts.
  for (const label of ['トリアージ', 'Ready', 'ブロック', '実行中']) assert.ok(texts.includes(label), `stage label ${label}`);
  assert.ok(texts.includes('未割当'), 'unassigned row is always present');
  assert.ok(find(tree, (el) => el.props?.accessibilityLabel === '合計 4 件'), 'total = non-archived counts');
  assert.ok(apiCalls.some(([name]) => name === 'fetchStats'));
  // No cached stats + offline → honest empty state, no API call.
  reset({ auth: { state: 'offline' }, behaviors: { fetchStats: () => stats } });
  renderStats('library');
  await tick();
  const offline = renderStats('library');
  assert.equal(apiOptions.at(-1)?.board, 'library');
  assert.ok(!apiCalls.some(([name]) => name === 'fetchStats'), 'no stats fetch while offline');
  assert.equal(findByType(offline, 'EmptyState')?.props.title, 'サーバーにつながっていません');
  // Missing board param never falls back to the server's active board.
  reset({ behaviors: { fetchStats: () => stats } });
  renderStats('  ');
  await tick();
  const noBoard = renderStats('  ');
  assert.equal(apiOptions.at(-1)?.board, '');
  assert.ok(!apiCalls.some(([name]) => name === 'fetchStats'), 'empty board never fetches stats');
  assert.equal(findByType(noBoard, 'EmptyState')?.props.title, 'ボードが指定されていません');
}

// ---------------------------------------------------------------- Board diagnostics page
{
  const diagnostics: KanbanDiagnosticsResult = {
    count: 2,
    diagnostics: [
      {
        task_id: 't1', task_title: '棚の寸法を測る', task_status: 'running', task_assignee: 'mech',
        diagnostics: [{
          kind: 'stale_heartbeat', severity: 'critical', title: '心拍が2分以上届いていません', detail: 'ワーカーが止まっている可能性があります。',
          actions: [{ kind: 'reclaim', label: 'Reclaim' }, { kind: 'reassign', label: 'Reassign' }],
          count: 1, first_seen_at: now - 120, last_seen_at: now, data: {},
        }],
      },
      {
        task_id: 't2', task_title: '担当なしタスク', task_status: 'ready', task_assignee: null,
        diagnostics: [{
          kind: 'unassigned', severity: 'warning', title: '担当がいません', detail: '既定の担当も未設定です。',
          actions: [{ kind: 'reassign', label: 'Reassign' }, { kind: 'comment', label: 'Comment' }],
          count: 1, last_seen_at: now - 60, data: {},
        }],
      },
    ],
  };
  const profiles: KanbanProfile[] = [
    { name: 'luna', is_default: false, model: '', provider: '', description: '', description_auto: false, skill_count: 0 },
    { name: 'research-bot', is_default: false, model: '', provider: '', description: '', description_auto: false, skill_count: 0 },
  ];
  const assignees: KanbanAssignee[] = [{ name: 'mech', on_disk: true, counts: {} }];

  reset({
    behaviors: {
      fetchDiagnostics: () => diagnostics,
      fetchProfiles: () => profiles,
      fetchAssignees: () => assignees,
    },
  });
  renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });
  await tick();
  let tree = renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });
  assert.deepEqual(apiOptions.at(-1), { board: 'library' }, 'diagnostics API is pinned to the route board');
  let page = findByType(tree, 'MockPage');
  assert.equal(page.props.title, 'ボード診断');
  assert.equal(page.props.subtitle, '検出した問題と対処方法');
  let texts = textList(tree);
  assert.ok(texts.includes('心拍が2分以上届いていません'));
  assert.ok(texts.includes('棚の寸法を測る'));
  assert.ok(texts.includes('担当なしタスク'));
  assert.ok(texts.includes('重大'));
  assert.ok(texts.includes('警告'));

  // Task row navigates with the same board (and profile/assignee context).
  const taskRow = findLabel(tree, '棚の寸法を測る、タスクを開く');
  assert.ok(taskRow, 'diagnostic card carries a task row');
  taskRow.props.onPress();
  assert.deepEqual(nav.calls.at(-1), {
    kind: 'navigate', name: 'KanbanTask', params: { taskId: 't1', board: 'library', profile: 'p1', assignee: 'luna' },
  });

  focused = false;
  renderDiagnostics();
  focused = true;
  tree = renderDiagnostics();
  assert.equal(findLabel(tree, '実行権を回収'), undefined, 'never act on stale diagnostics after opening a task');
  await tick();
  tree = renderDiagnostics();
  assert.equal(apiCalls.filter(([name]) => name === 'fetchDiagnostics').length, 2);

  // Reclaim asks first; cancel never calls the API.
  let reclaimBtn = findLabel(tree, '実行権を回収');
  assert.ok(reclaimBtn);
  reclaimBtn.props.onPress();
  tree = renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });
  let dialog = findAll(tree, (el) => el.type === 'ConfirmDialog' && el.props.visible);
  assert.equal(dialog.length, 1);
  assert.equal(dialog[0]!.props.title, '実行権を回収しますか？');
  assert.ok(dialog[0]!.props.body.includes('棚の寸法を測る'));
  assert.ok(!apiCalls.some(([name]) => name === 'reclaimTask'), 'reclaim is never sent before confirmation');
  dialog[0]!.props.onCancel();
  tree = renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });
  assert.equal(findAll(tree, (el) => el.type === 'ConfirmDialog' && el.props.visible).length, 0);
  reclaimBtn = findLabel(tree, '実行権を回収');
  reclaimBtn.props.onPress();
  tree = renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });
  dialog = findAll(tree, (el) => el.type === 'ConfirmDialog' && el.props.visible);
  dialog[0]!.props.onConfirm();
  await tick();
  assert.ok(apiCalls.some((c) => c[0] === 'reclaimTask' && c[1] === 't1'), 'reclaim runs after confirmation');
  assert.ok(toasts.includes('実行権を回収しました'));
  tree = renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });
  await tick();
  assert.ok(apiCalls.filter(([name]) => name === 'fetchDiagnostics').length >= 2, 'diagnostics reload after reclaim');
  tree = renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });

  // Reassign opens the existing TaskReassignSheet props; its done hook refreshes and toasts.
  const reassignBtn = findLabel(tree, '再割当');
  assert.ok(reassignBtn);
  reassignBtn.props.onPress();
  tree = renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });
  const sheet = findByType(tree, 'TaskReassignSheet');
  assert.ok(sheet);
  assert.equal(sheet.props.visible, true);
  assert.deepEqual(sheet.props.target, { id: 't1', title: '棚の寸法を測る', assignee: 'mech', status: 'running' });
  assert.deepEqual(sheet.props.profiles, profiles);
  assert.deepEqual(sheet.props.assignees, assignees);
  assert.equal(sheet.props.readOnly, false);
  assert.equal(sheet.props.api, fakeApi);
  assert.equal(sheet.props.workflow.columns.length, DEFAULT_WORKFLOW.columns.length);
  await sheet.props.onDone({ ok: true, task_id: 't1', assignee: 'research-bot' });
  await tick();
  assert.ok(toasts.includes('「リサーチ」に再割当しました'));
  sheet.props.onClose();
  tree = renderDiagnostics('library', { profile: 'p1', assignee: 'luna' });
  assert.equal(findByType(tree, 'TaskReassignSheet').props.visible, false);

  // Read-only: reads + task links stay, write actions are hidden, text actions collapse to open-task.
  reset({
    auth: { devAttach: true },
    behaviors: { fetchDiagnostics: () => diagnostics, fetchProfiles: () => profiles, fetchAssignees: () => assignees },
  });
  renderDiagnostics('library');
  await tick();
  tree = renderDiagnostics('library');
  texts = textList(tree);
  assert.ok(texts.some((t) => t.includes('テストモード中は回復操作を実行できません')));
  assert.equal(findLabel(tree, '実行権を回収'), undefined, 'no reclaim action while read-only');
  assert.equal(findLabel(tree, '再割当'), undefined, 'no reassign action while read-only');
  assert.ok(findLabel(tree, 'タスクを開く'), 'non-write actions collapse to タスクを開く');
  assert.ok(findLabel(tree, '棚の寸法を測る、タスクを開く'), 'task row still opens the task');
  // A read-only write rejection flips the guard too.
  reset({
    behaviors: {
      fetchDiagnostics: () => diagnostics,
      reclaimTask: () => { throw Object.assign(new Error('テストモード中は Kanban を変更できません'), { kind: 'read-only' }); },
    },
  });
  renderDiagnostics('library');
  await tick();
  tree = renderDiagnostics('library');
  findLabel(tree, '実行権を回収')!.props.onPress();
  tree = renderDiagnostics('library');
  findAll(tree, (el) => el.type === 'ConfirmDialog' && el.props.visible)[0]!.props.onConfirm();
  await tick();
  tree = renderDiagnostics('library');
  assert.ok(textList(tree).some((t) => t.includes('テストモード中は Kanban を変更できません')));
  assert.equal(findLabel(tree, '実行権を回収'), undefined, 'API read-only error adds the guard');

  // Offline: no fetch, offline empty state.
  reset({ auth: { state: 'offline' } });
  renderDiagnostics('library');
  await tick();
  tree = renderDiagnostics('library');
  assert.ok(!apiCalls.some(([name]) => name === 'fetchDiagnostics'), 'no diagnostics fetch while offline');
  assert.equal(findByType(tree, 'EmptyState')?.props.title, 'サーバーにつながっていません');
  // Empty board guard.
  reset();
  renderDiagnostics('');
  await tick();
  tree = renderDiagnostics('');
  assert.equal(findByType(tree, 'EmptyState')?.props.title, 'ボードが指定されていません');
  assert.ok(!apiCalls.some(([name]) => name === 'fetchDiagnostics'));
}

// ---------------------------------------------------------------- Orchestration page
{
  let orchState: KanbanOrchestration = {
    orchestrator_profile: 'luna', default_assignee: '', auto_decompose: true, auto_promote_children: false,
    resolved_orchestrator_profile: 'luna', resolved_default_assignee: 'luna', active_profile: 'luna',
  };
  const profiles: KanbanProfile[] = [
    { name: 'luna', is_default: false, model: '', provider: '', description: '月面案内が得意', description_auto: false, skill_count: 0 },
    { name: 'research-bot', is_default: false, model: '', provider: '', description: '', description_auto: false, skill_count: 0 },
    { name: 'default', is_default: true, model: '', provider: '', description: '手書きの既定説明', description_auto: false, skill_count: 0 },
  ];
  reset({
    behaviors: {
      fetchOrchestration: () => orchState,
      fetchProfiles: () => profiles,
      saveOrchestration: ([patch]: any[]) => { orchState = { ...orchState, ...patch }; return orchState; },
      describeProfileAuto: ([name]: any[]) => ({ ok: true, profile: name, reason: 'described', description: '自動生成した説明' }),
      updateProfileDescription: ([name, description]: any[]) => ({ ok: true, profile: name, description: description.trim() }),
    },
  });
  renderOrchestration('library');
  await tick();
  let tree = renderOrchestration('library');
  assert.deepEqual(apiOptions.at(-1), { board: 'library' }, 'orchestration API is pinned to the route board');
  let page = findByType(tree, 'MockPage');
  assert.equal(page.props.title, '割り当てルール');
  assert.equal(page.props.subtitle, 'オーケストレーション設定');
  assert.equal(page.props.who, undefined);
  assert.equal(page.props.act?.label, '変更を保存');
  assert.equal(page.props.act?.disabled, true, 'save waits for a change');

  // Two real-face crew pickers resolved through useCrewProfiles + なし option.
  const pickers = findAll(tree, (el) => el.type === 'CrewPicker');
  assert.equal(pickers.length, 2);
  assert.deepEqual(pickers[0]!.props.profiles.map((p: any) => p.name), ['luna', 'research-bot', 'default']);
  assert.equal(pickers[0]!.props.profiles[0].display_name, 'ルナ');
  assert.equal(pickers[0]!.props.label, '統括');
  assert.equal(pickers[0]!.props.value, 'luna');
  assert.equal(pickers[1]!.props.label, '既定の担当');
  assert.equal(pickers[1]!.props.value, '');
  const noneOrch = findLabel(tree, '統括: なし');
  const noneDefault = findLabel(tree, '既定の担当: なし');
  assert.ok(noneOrch && noneDefault, 'なし option stays beside the crew picker');
  assert.equal(noneOrch!.props.accessibilityState.checked, false);
  assert.equal(noneDefault!.props.accessibilityState.checked, true);

  // Two SwitchRow controls with the mock copy.
  const switches = findAll(tree, (el) => el.type === 'SwitchRow');
  assert.equal(switches.length, 2);
  assert.equal(switches[0]!.props.label, 'トリアージを自動で分解');
  assert.equal(switches[0]!.props.value, true);
  assert.equal(switches[0]!.props.description, 'オフにすると、手動で分解するまで残ります');
  assert.equal(switches[1]!.props.label, '子タスクを自動で Ready に');
  assert.equal(switches[1]!.props.value, false);
  assert.equal(switches[1]!.props.description, '先行タスクがなければ、すぐに開始します');
  assert.ok(textList(tree).includes('config.yaml'));
  assert.ok(textList(tree).includes('auxiliary.kanban_decomposer'));
  assert.ok(findAll(tree, (el) => el.type === 'SectionHeading').some((el) => el.props.title === 'エージェントの説明'));
  assert.ok(textList(tree).includes('割り当て先を決めるときに使われます。'));

  // Partial save: only changed fields, then the saved state refreshes and clears the dirty action.
  switches[0]!.props.onValueChange(false);
  tree = renderOrchestration('library');
  page = findByType(tree, 'MockPage');
  assert.equal(page.props.act.disabled, false);
  page.props.act.onPress();
  await tick();
  assert.deepEqual(apiCalls.find(([name]) => name === 'saveOrchestration'), ['saveOrchestration', { auto_decompose: false }]);
  tree = renderOrchestration('library');
  page = findByType(tree, 'MockPage');
  assert.equal(page.props.act.disabled, true, 'fresh server state matches the draft');
  assert.ok(textList(tree).includes('割り当てルールを保存しました'));

  // Crew picker change sends default_assignee; なし clears the selected orchestrator.
  findLabel(tree, '既定の担当: なし').props.onPress(); // already selected no-op
  findAll(tree, (el) => el.type === 'CrewPicker')[1]!.props.onChange('research-bot');
  tree = renderOrchestration('library');
  page = findByType(tree, 'MockPage');
  page.props.act.onPress();
  await tick();
  assert.deepEqual(apiCalls.filter(([name]) => name === 'saveOrchestration').at(-1), ['saveOrchestration', { default_assignee: 'research-bot' }]);
  tree = renderOrchestration('library');
  findLabel(tree, '統括: なし').props.onPress();
  tree = renderOrchestration('library');
  assert.equal(findAll(tree, (el) => el.type === 'CrewPicker')[0]!.props.value, '');
  assert.ok(textList(tree).includes('未設定（有効: ルナ）'));

  // Descriptions list from the roster.
  const rows = findAll(tree, (el) => el.type === 'PaperRow');
  assert.equal(rows.length, 3);
  assert.equal(rows[0]!.props.title, 'ルナ');
  assert.ok(rows[0]!.props.subtitle.includes('月面案内が得意'));
  assert.equal(rows[1]!.props.title, 'リサーチ');
  assert.equal(rows[1]!.props.subtitle, '説明は未設定です。');

  // Edit sheet: manual save writes trimmed text through PATCH, stays behind dirty state.
  rows[1]!.props.onPress();
  tree = renderOrchestration('library');
  let sheet = findByType(tree, 'KeyboardSheet');
  assert.ok(sheet && sheet.props.visible);
  assert.equal(sheet.props.title, 'リサーチの説明');
  let field = findByType(tree, 'BriefField');
  assert.equal(field!.props.label, '得意なこと');
  assert.equal(field!.props.value, '');
  assert.equal(findLabel(tree, 'リサーチ の説明を保存').props.disabled, true);
  field!.props.onChangeText('  観察が得意  ');
  tree = renderOrchestration('library');
  field = findByType(tree, 'BriefField');
  assert.equal(field!.props.value, '  観察が得意  ');
  findLabel(tree, 'リサーチ の説明を保存').props.onPress();
  await tick();
  assert.deepEqual(apiCalls.find(([name]) => name === 'updateProfileDescription'),
    ['updateProfileDescription', 'research-bot', '観察が得意']);
  tree = renderOrchestration('library');
  assert.ok(textList(tree).includes('説明を保存しました'));
  assert.ok(findAll(tree, (el) => el.type === 'PaperRow')[1]!.props.subtitle.includes('観察が得意'));
  sheet = findByType(tree, 'KeyboardSheet');
  sheet.props.onClose();
  tree = renderOrchestration('library');
  assert.equal(findByType(tree, 'KeyboardSheet').props.visible, false);

  // Auto-describe on a profile without saved manual text writes immediately.
  reset({
    behaviors: {
      fetchOrchestration: () => orchState,
      fetchProfiles: () => profiles,
      describeProfileAuto: ([name]: any[]) => ({ ok: true, profile: name, reason: 'described', description: '自動生成した説明' }),
    },
  });
  renderOrchestration('library');
  await tick();
  tree = renderOrchestration('library');
  findAll(tree, (el) => el.type === 'PaperRow')[1]!.props.onPress();
  tree = renderOrchestration('library');
  findLabel(tree, 'リサーチ の説明を自動生成').props.onPress();
  await tick();
  assert.ok(apiCalls.some(([name, profile]) => name === 'describeProfileAuto' && profile === 'research-bot'));
  tree = renderOrchestration('library');
  assert.ok(textList(tree).includes('説明を自動生成しました'));
  assert.equal(findByType(tree, 'BriefField')!.props.value, '自動生成した説明');
  findByType(tree, 'KeyboardSheet').props.onClose();
  tree = renderOrchestration('library');

  // Manual saved description triggers the overwrite guard; cancel does not call the API.
  findAll(tree, (el) => el.type === 'PaperRow')[0]!.props.onPress();
  tree = renderOrchestration('library');
  const savedStart = apiCalls.filter(([name]) => name === 'describeProfileAuto').length;
  findLabel(tree, 'ルナ の説明を自動生成').props.onPress();
  tree = renderOrchestration('library');
  assert.ok(textList(tree).includes('手書きの説明を上書きしますか？'));
  assert.equal(apiCalls.filter(([name]) => name === 'describeProfileAuto').length, savedStart, 'manual text is never overwritten without confirmation');
  findLabel(tree, 'ルナ の説明を自動生成').props.disabled === true;
  // cancel inline confirm
  const cancel = findByType(tree, 'SecondaryButton');
  assert.ok(cancel);
  findAll(tree, (el) => el.type === 'SecondaryButton' && el.props.label === 'キャンセル')[0]!.props.onPress();
  tree = renderOrchestration('library');
  assert.ok(!textList(tree).includes('手書きの説明を上書きしますか？'));
  findLabel(tree, 'ルナ の説明を自動生成').props.onPress();
  tree = renderOrchestration('library');
  const confirmAuto = findAll(tree, (el) => el.type === 'PrimaryButton' && el.props.label === '上書きして自動生成')[0]!;
  confirmAuto.props.onPress();
  await tick();
  assert.equal(apiCalls.filter(([name]) => name === 'describeProfileAuto').length, savedStart + 1);
  tree = renderOrchestration('library');
  assert.ok(textList(tree).includes('説明を自動生成しました'));
  findByType(tree, 'KeyboardSheet').props.onClose();
  tree = renderOrchestration('library');

  // Unsaved draft also asks before overwriting.
  findAll(tree, (el) => el.type === 'PaperRow')[1]!.props.onPress();
  tree = renderOrchestration('library');
  findByType(tree, 'BriefField')!.props.onChangeText('未保存の下書き');
  tree = renderOrchestration('library');
  const beforeDraft = apiCalls.filter(([name]) => name === 'describeProfileAuto').length;
  findLabel(tree, 'リサーチ の説明を自動生成').props.onPress();
  tree = renderOrchestration('library');
  assert.ok(textList(tree).includes('未保存の説明を上書きしますか？'));
  assert.equal(apiCalls.filter(([name]) => name === 'describeProfileAuto').length, beforeDraft);
  findByType(tree, 'KeyboardSheet').props.onClose();
  tree = renderOrchestration('library');

  // default description writes are blocked when another profile is active.
  findAll(tree, (el) => el.type === 'PaperRow')[2]!.props.onPress();
  tree = renderOrchestration('library');
  assert.ok(textList(tree).some((t) => t.includes('default の説明の保存・自動生成は')));
  assert.equal(findLabel(tree, '既定 の説明を自動生成').props.disabled, true);
  assert.equal(findLabel(tree, '既定 の説明を保存').props.disabled, true);
  findLabel(tree, '既定 の説明を自動生成').props.onPress();
  await tick();
  assert.equal(apiCalls.filter(([name, profile]) => name === 'describeProfileAuto' && profile === 'default').length, 0);
  findByType(tree, 'KeyboardSheet').props.onClose();

  // Read-only: save action hidden, controls disabled, descriptions can still be viewed.
  reset({
    auth: { devAttach: true },
    behaviors: { fetchOrchestration: () => orchState, fetchProfiles: () => profiles },
  });
  renderOrchestration('library');
  await tick();
  tree = renderOrchestration('library');
  page = findByType(tree, 'MockPage');
  assert.equal(page.props.act, null, 'no fixed save action while read-only');
  assert.ok(textList(tree).some((t) => t.includes('テストモード中は割り当てルールとエージェントの説明を変更できません')));
  assert.equal(findAll(tree, (el) => el.type === 'CrewPicker')[0]!.props.disabled, true);
  assert.equal(findAll(tree, (el) => el.type === 'SwitchRow')[0]!.props.disabled, true);
  assert.equal(findLabel(tree, '統括: なし').props.disabled, true);
  findAll(tree, (el) => el.type === 'PaperRow')[0]!.props.onPress();
  tree = renderOrchestration('library');
  assert.ok(textList(tree).some((t) => t.includes('テストモード中は説明を変更できません。閲覧のみできます。')));
  assert.equal(findByType(tree, 'BriefField'), undefined, 'no edit field while read-only');
  assert.equal(findLabel(tree, 'ルナ の説明を保存'), undefined);
  assert.equal(findLabel(tree, 'ルナ の説明を自動生成'), undefined);

  // Offline: no fetch and disabled save action; empty board never fetches.
  reset({ auth: { state: 'offline' }, behaviors: { fetchOrchestration: () => orchState, fetchProfiles: () => profiles } });
  renderOrchestration('library');
  await tick();
  tree = renderOrchestration('library');
  assert.ok(!apiCalls.some(([name]) => name === 'fetchOrchestration'));
  assert.equal(findByType(tree, 'EmptyState')?.props.title, 'サーバーにつながっていません');
  assert.equal(findByType(tree, 'MockPage').props.act?.disabled, true);
  reset();
  renderOrchestration('');
  await tick();
  tree = renderOrchestration('');
  assert.equal(findByType(tree, 'EmptyState')?.props.title, 'ボードが指定されていません');
  assert.ok(!apiCalls.some(([name]) => name === 'fetchOrchestration'));

  // Save failure shows an error and keeps the draft.
  reset({
    behaviors: {
      fetchOrchestration: () => orchState,
      fetchProfiles: () => profiles,
      saveOrchestration: () => { throw new Error('ボードが見つかりません'); },
    },
  });
  renderOrchestration('library');
  await tick();
  tree = renderOrchestration('library');
  findAll(tree, (el) => el.type === 'SwitchRow')[1]!.props.onValueChange(true);
  tree = renderOrchestration('library');
  findByType(tree, 'MockPage').props.act.onPress();
  await tick();
  tree = renderOrchestration('library');
  assert.ok(textList(tree).some((t) => t.includes('ボードが見つかりません')));
  assert.equal(findAll(tree, (el) => el.type === 'SwitchRow')[1]!.props.value, true, 'draft stays after a failed save');

  auth.state = 'offline';
  renderOrchestration();
  apiBehavior.fetchOrchestration = () => { throw new Error('再取得に失敗'); };
  auth.state = 'connected';
  renderOrchestration();
  await tick();
  tree = renderOrchestration();
  const retry = find(tree, el => el.type === 'Notice' && el.props.action === '再試行');
  assert.equal(retry.props.text, '再取得に失敗');
  apiBehavior.fetchOrchestration = () => orchState;
  retry.props.onAction();
  renderOrchestration();
  await tick();
  assert.equal(findAll(renderOrchestration(), el => el.type === 'SwitchRow').length, 2);
}

console.log('board tool pages (stats / diagnostics / orchestration) passed');
