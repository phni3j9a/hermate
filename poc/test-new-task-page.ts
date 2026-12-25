// bun poc/test-new-task-page.ts — the standalone New Task MockPage (#258):
// pure payload/guard/skill logic plus the screen with fake hooks and a fake useKanban.
// Verifies useKanban({ board, profile, assignee: '' }) preserves board filters, the connection /
// loading / board-match / read-only gates, real crew faces via useCrewProfiles, auto / unassigned
// assignment, stage pills and conditional inputs, real per-assignee skills, the collapsible advanced
// settings, estimate invalidation, single idempotent creation, partial-success retry and safe return.
import { assigneeProfileNames } from '../src/features/kanban/kanban-phase3-logic';
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { DEFAULT_WORKFLOW } from '../src/hermes/kanban/workflow';
import { THEMES } from '../src/theme/tokens';
import {
  WORKSPACE_KINDS, buildNewTaskInput, newTaskGate, normalizeWorkspaceKind,
  skillsFromDescribe, toggleSkillName, type NewTaskDraft,
} from '../src/features/kanban/new-task-screen-logic';

const noop = () => {};
const defaultAgent = 'luna';

// ---------------------------------------------------------------- pure logic

assert.deepEqual(WORKSPACE_KINDS, ['scratch', 'worktree', 'dir']);
assert.equal(normalizeWorkspaceKind('worktree'), 'worktree');
assert.equal(normalizeWorkspaceKind(' dir '), 'dir');
assert.equal(normalizeWorkspaceKind('board'), 'scratch', 'mock-only workspace kinds are not invented');
assert.equal(normalizeWorkspaceKind(null), 'scratch');

assert.deepEqual(
  assigneeProfileNames([{ name: 'luna' }, { name: 'mech' }, { name: 'luna' }], [{ name: 'mech' }, { name: ' research-bot ' }, { name: '' }]),
  ['luna', 'mech', 'research-bot'],
);
assert.deepEqual(skillsFromDescribe({ skills: [{ name: ' demo-notes ', enabled: true }, { name: 'demo-notes' }, 'library-guide', { name: 'off', enabled: false }, { name: '' }, 4] }),
  ['demo-notes', 'library-guide']);
assert.deepEqual(skillsFromDescribe({ skills: 'broken' }), []);
assert.deepEqual(skillsFromDescribe(null), []);
assert.deepEqual(toggleSkillName([], 'demo-notes'), ['demo-notes']);
assert.deepEqual(toggleSkillName(['demo-notes', 'library-guide'], 'library-guide'), ['demo-notes']);
assert.deepEqual(toggleSkillName(['demo-notes'], 'demo-notes'), []);
assert.deepEqual(toggleSkillName(['a'], '  '), ['a']);

const readyGate = {
  connected: true, state: 'ready', boardInput: 'lib', boardSlug: 'lib', hasBoard: true, apiBoard: 'lib', readOnly: false,
};
assert.equal(newTaskGate(readyGate), 'ready');
assert.equal(newTaskGate({ ...readyGate, connected: false }), 'offline');
assert.equal(newTaskGate({ ...readyGate, state: 'loading' }), 'loading');
assert.equal(newTaskGate({ ...readyGate, state: 'unsupported' }), 'unsupported');
assert.equal(newTaskGate({ ...readyGate, state: 'auth' }), 'auth');
assert.equal(newTaskGate({ ...readyGate, state: 'error' }), 'error');
assert.equal(newTaskGate({ ...readyGate, state: 'weird' }), 'loading');
assert.equal(newTaskGate({ ...readyGate, boardSlug: 'other' }), 'board-missing', 'fallback board is refused');
assert.equal(newTaskGate({ ...readyGate, boardInput: '' }), 'board-missing');
assert.equal(newTaskGate({ ...readyGate, hasBoard: false }), 'board-missing');
assert.equal(newTaskGate({ ...readyGate, apiBoard: 'other' }), 'board-missing', 'api board must match the route');
assert.equal(newTaskGate({ ...readyGate, readOnly: true }), 'read-only');

const baseDraft: NewTaskDraft = {
  title: '  入口の案内板を作る  ',
  brief: '  星図コーナーへ案内する  ',
  stage: 'todo',
  autoAssign: true,
  assignee: 'mech',
  priority: 2,
  scheduledText: '',
  blockReason: '',
  completionNote: '',
  parents: ['t_parent'],
  skills: ['demo-notes', ' library-guide ', 'demo-notes'],
  workspaceKind: 'worktree',
  workspacePath: ' /srv/base  ',
  modelOverride: 'luna-pro',
  providerOverride: 'moon',
  reasoningEffort: 'high',
  goalMode: true,
  goalMaxTurns: ' 20 ',
  maxRuntime: ' 120 ',
  tenant: ' 図書館 ',
};
const context = { workflow: DEFAULT_WORKFLOW, defaultAssignee: defaultAgent, nowMs: new Date(2026, 9, 14, 10, 0).getTime() };
const built = buildNewTaskInput(baseDraft, context);
assert(built.ok);
if (built.ok) {
  assert.deepEqual(built.input, {
    title: '入口の案内板を作る',
    body: '星図コーナーへ案内する',
    assignee: 'luna', // auto assign ignores the manual pick
    tenant: '図書館',
    priority: 2,
    workspaceKind: 'worktree',
    workspacePath: '/srv/base',
    parents: ['t_parent'],
    skills: ['demo-notes', 'library-guide'],
    goalMode: true,
    reasoningEffort: 'high',
    stage: 'todo',
    goalMaxTurns: 20,
    maxRuntimeSeconds: 120,
    modelOverride: 'luna-pro',
    providerOverride: 'moon',
  });
}

// Title required; stage-specific validation; manual / unassigned assignee; reusable worktree path.
const minimal: NewTaskDraft = {
  ...baseDraft, title: '  ', brief: '', stage: 'ready', autoAssign: false, assignee: '', priority: 0,
  parents: [], skills: [], workspaceKind: 'scratch', workspacePath: '/ignored', modelOverride: '', providerOverride: '',
  reasoningEffort: '', goalMode: false, goalMaxTurns: 'abc', maxRuntime: '', tenant: '',
};
assert.deepEqual(buildNewTaskInput(minimal, context), { ok: false, kind: 'title', message: 'タイトルを入力してください' });
const scratch = buildNewTaskInput({ ...minimal, title: '案内板' }, context);
assert(scratch.ok);
if (scratch.ok) {
  assert.equal(scratch.input.assignee, undefined, 'unassigned stays unassigned');
  assert.equal(scratch.input.body, undefined);
  assert.equal(scratch.input.tenant, undefined);
  assert.equal(scratch.input.workspaceKind, 'scratch');
  assert.equal(scratch.input.workspacePath, undefined, 'scratch drops any path');
  assert.equal('skills' in scratch.input, false, 'empty skills are omitted');
  assert.equal('goalMaxTurns' in scratch.input, false, 'goal mode off ignores turns');
  assert.equal(scratch.input.goalMode, false);
}
const manual = buildNewTaskInput({ ...minimal, title: '案内板', autoAssign: false, assignee: ' mech ' }, context);
assert(manual.ok);
if (manual.ok) assert.equal(manual.input.assignee, 'mech');

const past = new Date(2026, 9, 14, 9, 0).getTime();
const scheduledBad = buildNewTaskInput({ ...minimal, title: '予定', stage: 'scheduled', scheduledText: '' }, context);
assert.deepEqual(scheduledBad, { ok: false, kind: 'field', field: 'schedule', message: '予定日時を入力してください' });
const scheduledPast = buildNewTaskInput({ ...minimal, title: '予定', stage: 'scheduled', scheduledText: '2026-10-14 09:00' }, context);
assert(!scheduledPast.ok && scheduledPast.kind === 'field' && scheduledPast.field === 'schedule');
const scheduledFuture = buildNewTaskInput({ ...minimal, title: '予定', stage: 'scheduled', scheduledText: '2026-10-14 11:00' }, context);
assert(scheduledFuture.ok);
if (scheduledFuture.ok) assert.equal(scheduledFuture.input.scheduledUntil, new Date(2026, 9, 14, 11, 0).getTime());

const blocked = buildNewTaskInput({ ...minimal, title: '確認', stage: 'blocked', blockReason: '  会場の予約  ' }, context);
assert(blocked.ok);
if (blocked.ok) assert.equal(blocked.input.blockReason, '会場の予約');
const blockedEmpty = buildNewTaskInput({ ...minimal, title: '確認', stage: 'blocked' }, context);
assert(blockedEmpty.ok);
if (blockedEmpty.ok) assert.equal('blockReason' in blockedEmpty.input, false);

assert.deepEqual(buildNewTaskInput({ ...minimal, title: '完了', stage: 'done' }, context),
  { ok: false, kind: 'field', field: 'done', message: '完了メモを入力してください' });
const done = buildNewTaskInput({ ...minimal, title: '完了', stage: 'done', completionNote: '  配信しました  ' }, context);
assert(done.ok);
if (done.ok) assert.equal(done.input.completionNote, '配信しました');

assert.deepEqual(buildNewTaskInput({ ...minimal, title: 'モデル', providerOverride: 'moon' }, context),
  { ok: false, kind: 'field', field: 'model', message: 'プロバイダーを指定するときはモデルも選んでください', openAdvanced: true });
const modelOnly = buildNewTaskInput({ ...minimal, title: 'モデル', modelOverride: 'm1' }, context);
assert(modelOnly.ok);
if (modelOnly.ok) {
  assert.equal(modelOnly.input.modelOverride, 'm1');
  assert.equal(modelOnly.input.providerOverride, undefined);
}
for (const raw of ['0', 'abc', '-1', '1.5']) {
  const badTurns = buildNewTaskInput({ ...minimal, title: '目標', goalMode: true, goalMaxTurns: raw }, context);
  assert.deepEqual(badTurns, { ok: false, kind: 'field', field: 'turns', message: '最大ターン数は 1 以上の整数で入力してください', openAdvanced: true });
}
assert.deepEqual(buildNewTaskInput({ ...minimal, title: '時間', maxRuntime: '0' }, context),
  { ok: false, kind: 'field', field: 'runtime', message: '最大実行時間は 1 以上の秒数で入力してください', openAdvanced: true });

const invalidStage = buildNewTaskInput({ ...minimal, title: '移動中', stage: 'running' }, context);
assert(invalidStage.ok);
if (invalidStage.ok) assert.equal(invalidStage.input.stage, 'triage', 'running/review/archived are never create destinations');
const mockWorkspace = buildNewTaskInput({ ...minimal, title: '作業場所', workspaceKind: 'board' }, context);
assert(mockWorkspace.ok);
if (mockWorkspace.ok) {
  assert.equal(mockWorkspace.input.workspaceKind, 'scratch');
  assert.equal(mockWorkspace.input.workspacePath, undefined);
}

// ---------------------------------------------------------------- fake React + module mocks

const react = await import('react');
const hookSlots: any[] = [];
let hookCursor = 0;
function canReuse(slot: any, deps?: unknown[]) {
  return !!slot && (!deps || (slot.deps.length === deps.length && deps.every((d, i) => Object.is(d, slot.deps[i]))));
}
const resolveValue = (value: any, prev?: any) => typeof value === 'function' ? value(prev) : value;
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

let removalBlocked = false;
mock.module('@react-navigation/native', () => ({
  usePreventRemove: (prevent: boolean) => { removalBlocked = prevent; },
}));
mock.module('react-native', () => ({ View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView' }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: THEMES.light }), fontStyle: () => ({}), TABULAR_NUMS: {} }));

const profileRows = [
  { name: 'luna', path: '/profiles/luna', display_name: 'ルナ', is_default: true },
  { name: 'mech', path: '/profiles/mech', display_name: 'メック', is_default: false },
];
function nameOf(name?: string | null) {
  if (!name) return '未割当';
  const row = profileRows.find((p) => p.name === name);
  return row?.display_name || row?.name || name;
}
const skillsByAssignee: Record<string, string[]> = {
  luna: ['demo-notes', 'library-guide'],
  mech: ['deploy-check'],
  'research-bot': ['observation-log'],
};
const calls = {
  readRpc: [] as [string, any][], reconnect: 0, goBack: 0, reload: 0, loadModelOptions: 0,
  create: [] as any[], retry: [] as any[], estimate: [] as [string, string][],
};
let focused = true;
let readRpcImpl: (method: string, params: any) => Promise<any> = async (method, params) => ({
  name: params?.name,
  skills: (skillsByAssignee[params?.name] ?? []).map((name) => ({ name, enabled: true })),
});
const client = {
  readRpc: (method: string, params: any) => {
    calls.readRpc.push([method, params]);
    return readRpcImpl(method, params);
  },
  reconnect: async () => { calls.reconnect++; },
};
const nav = {
  isFocused: () => focused,
  goBack: () => { calls.goBack++; },
};

mock.module('../src/hermes/client-context', () => ({
  useProfiles: () => profileRows,
  useHermesClient: () => client,
  useAuthState: () => ({ state: 'connected', profiles: profileRows }),
}));
mock.module('../src/features/connectors/parts', () => ({ Note: 'Note', Notice: 'Notice' }));
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', CrewPicker: 'CrewPicker', EmptyState: 'EmptyState', FieldNote: 'FieldNote', MockPage: 'MockPage',
  PillButton: 'PillButton', PillRow: 'PillRow', PressableRow: 'PressableRow', PrimaryButton: 'PrimaryButton',
  SegmentedControl: 'SegmentedControl', Spinner: 'Spinner', SwitchRow: 'SwitchRow',
}));
mock.module('../src/features/kanban/parts', () => ({
  KanbanLoading: 'KanbanLoading', OptionChip: 'OptionChip', PriorityStepper: 'PriorityStepper',
  ScheduleInput: 'ScheduleInput', WarnCallout: 'WarnCallout', useAgentName: () => nameOf,
}));

const task = (id: string, title: string, status: string) => ({
  id, title, body: null, assignee: 'luna', status, priority: 0, created_by: 'demo', created_at: 1,
  started_at: null, completed_at: null, workspace_kind: 'scratch', workspace_path: null, claim_lock: null,
  claim_expires: null, tenant: null,
});
function makeCreated(over: Record<string, any> = {}) {
  return {
    id: 't_new', title: '入口の案内板を作る', body: null, assignee: 'luna', status: 'ready', priority: 0,
    created_by: 'demo', created_at: 2, started_at: null, completed_at: null, workspace_kind: 'scratch',
    workspace_path: null, claim_lock: null, claim_expires: null, tenant: null, ...over,
  };
}
function makeKanban(over: Record<string, any> = {}) {
  return {
    connected: true,
    state: 'ready',
    error: null,
    boardSlug: 'lib',
    board: {
      columns: [
        { key: 'triage', tasks: [task('t_parent', '既存の親タスク', 'todo')] },
        { key: 'done', tasks: [task('t_arch', 'アーカイブ済み', 'archived')] },
      ],
      tenants: ['図書館'], assignees: ['luna'], latest_event_id: 0, now: 0,
    },
    boardMeta: { slug: 'lib', name: '月面図書館', default_workspace_kind: 'scratch', default_workdir: '/srv/lib' },
    workflow: DEFAULT_WORKFLOW,
    profiles: [
      { name: 'luna', is_default: true, model: 'luna-pro', provider: 'moon', description: '', description_auto: false, skill_count: 2 },
      { name: 'mech', is_default: false, model: 'mech-pro', provider: 'moon', description: '', description_auto: false, skill_count: 1 },
    ],
    assignees: [{ name: 'research-bot', on_disk: true, counts: {} }],
    orchestration: {
      orchestrator_profile: '', default_assignee: '', auto_decompose: true, auto_promote_children: true,
      resolved_orchestrator_profile: 'luna', resolved_default_assignee: 'luna', active_profile: 'luna',
    },
    modelOptions: null,
    modelOptionsLoading: false,
    modelOptionsError: null,
    readOnly: false,
    ...over,
  };
}
let kb: any = makeKanban();
let latestKanbanArgs: any = null;
let onReload: (() => void) | null = null;
let createImpl: (input: any) => Promise<any> = async (input: any) => {
  const created = makeCreated({ title: input.title });
  return { task: created, created };
};
let retryImpl: (result: any) => Promise<any> = async (result: any) => result.task ?? makeCreated();
let estimateImpl: (title: string, body?: string) => Promise<any> = async () => ({
  ok: true, est_tokens: 1200, complexity: 'M', rationale: '短い作業です', model: 'aux-model',
});
let loadModelOptionsImpl: () => Promise<any> = async () => kb.modelOptions;
let routeParams: Record<string, any> = { board: 'lib', profile: 'ops', assignee: 'luna', initialStage: 'todo' };

mock.module('../src/features/kanban/use-kanban', () => ({
  useKanban: (options: any) => {
    latestKanbanArgs = options;
    return {
      ...kb,
      reload: async () => { calls.reload++; onReload?.(); },
      createTask: (input: any) => { calls.create.push(input); return createImpl(input); },
      retryCreate: (result: any) => { calls.retry.push(result); return retryImpl(result); },
      loadModelOptions: () => { calls.loadModelOptions++; return loadModelOptionsImpl(); },
      api: {
        board: () => kb.apiBoard ?? kb.boardSlug,
        estimateNewTask: (title: string, body?: string) => {
          calls.estimate.push([title, body ?? '']);
          return estimateImpl(title, body);
        },
      },
    };
  },
}));

const { NewTaskScreen } = await import('../src/features/kanban/NewTaskScreen');

type El = { type: any; props: any };
function walk(node: any, out: El[] = []): El[] {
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
function elements(tree: any): El[] { return walk(tree); }
function typed(tree: any, name: string): El[] {
  return elements(tree).filter((el) => el.type === name || el.type?.name === name);
}
function one(tree: any, name: string): El {
  const found = typed(tree, name);
  assert.equal(found.length, 1, `expected one ${name}, got ${found.length}`);
  return found[0]!;
}
function field(tree: any, label: string): El {
  return elements(tree).find((el) => el.type?.name === 'PageField' && el.props.label === label) ?? (() => {
    throw new Error(`missing PageField ${label}`);
  })();
}
function switchRow(tree: any, label: string): El {
  return typed(tree, 'SwitchRow').find((el) => el.props.label === label) ?? (() => {
    throw new Error(`missing SwitchRow ${label}`);
  })();
}
function pillRow(tree: any, label: string): El {
  return typed(tree, 'PillRow').find((el) => el.props.label === label) ?? (() => {
    throw new Error(`missing PillRow ${label}`);
  })();
}
function noticeTexts(tree: any): string[] {
  return [
    ...typed(tree, 'Notice').map((el) => String(el.props.text)),
    ...typed(tree, 'FieldNote').map((el) => String(el.props.children)),
    ...typed(tree, 'Note').map((el) => String(el.props.children)),
  ];
}
function flatText(node: any): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flatText).join(' ');
  if (node && typeof node === 'object' && 'props' in node) return flatText(node.props?.children);
  return '';
}
function hasText(tree: any, needle: string): boolean {
  return noticeTexts(tree).some((text) => text.includes(needle))
    || typed(tree, 'Text').some((el) => flatText(el.props.children).includes(needle))
    || typed(tree, 'EmptyState').some((el) => `${el.props.title ?? ''} ${el.props.body ?? ''}`.includes(needle));
}
function advancedFold(tree: any): El {
  const found = elements(tree).find((el) => el.type?.name === 'AdvancedFold');
  assert.ok(found, 'advanced fold present');
  return found!;
}
function renderScreen() {
  hookCursor = 0;
  return NewTaskScreen({ navigation: nav, route: { name: 'NewTask', params: routeParams } } as any);
}
/** Effects run during the first render in this harness; the second returns the settled tree. */
function draw() {
  renderScreen();
  return renderScreen();
}
const tick = async () => { await Bun.sleep(0); };
function reset() {
  for (const slot of hookSlots) slot?.cleanup?.();
  hookSlots.length = 0;
  hookCursor = 0;
  kb = makeKanban();
  latestKanbanArgs = null;
  onReload = null;
  calls.readRpc.length = 0; calls.create.length = 0; calls.retry.length = 0; calls.estimate.length = 0;
  calls.reconnect = 0; calls.goBack = 0; calls.reload = 0; calls.loadModelOptions = 0;
  focused = true;
  readRpcImpl = async (method, params) => ({
    name: params?.name,
    skills: (skillsByAssignee[params?.name] ?? []).map((name) => ({ name, enabled: true })),
  });
  createImpl = async (input: any) => {
    const created = makeCreated({ title: input.title });
    return { task: created, created };
  };
  retryImpl = async (result: any) => result.task ?? makeCreated();
  estimateImpl = async () => ({ ok: true, est_tokens: 1200, complexity: 'M', rationale: '短い作業です', model: 'aux-model' });
  loadModelOptionsImpl = async () => kb.modelOptions;
  routeParams = { board: 'lib', profile: 'ops', assignee: 'luna', initialStage: 'todo' };
}

// ---------------------------------------------------------------- page, data source, crew, stages

{
  reset();
  const tree = draw();
  assert.deepEqual(latestKanbanArgs, { board: 'lib', profile: 'ops', assignee: '' },
    'empty assignee keeps the persisted board filters untouched');
  const page = one(tree, 'MockPage');
  assert.equal(page.props.title, 'タスクを作成');
  assert.equal(page.props.close, true);
  assert.equal(page.props.backLabel, '作成をやめる');
  assert.equal(typeof page.props.onBack, 'function');
  assert.equal(page.props.act.label, '追加');
  assert.equal(page.props.act.disabled, true, 'empty title disables the fixed add action');
  assert.equal(page.props.act.busy, false);
  assert.equal(page.props.act.icon.props.name, 'plus');
  assert.equal(page.props.alt, null);
  assert.equal(calls.loadModelOptions, 1, 'model options load once when ready');

  assert.equal(field(tree, 'タイトル').props.value, '');
  assert.equal(field(tree, '説明（任意）').props.multiline, true);
  assert.match(field(tree, '説明（任意）').props.placeholder, /作業内容/);

  const crew = one(tree, 'CrewPicker');
  assert.deepEqual(crew.props.profiles.map((row: any) => row.name), ['luna', 'mech', 'research-bot']);
  assert.equal(crew.props.profiles[0], profileRows[0], 'useCrewProfiles resolves the live roster row');
  assert.deepEqual(crew.props.profiles[2], { name: 'research-bot', path: '' }, 'board-only assignee keeps a placeholder');
  assert.equal(crew.props.value, '');

  const auto = switchRow(tree, '自動で割り当て');
  assert.equal(auto.props.value, true);
  assert.match(auto.props.description, /ルナ/);
  const unassigned = typed(tree, 'OptionChip').find((el) => el.props.label === '未割当')!;
  assert.ok(unassigned);
  assert.equal(unassigned.props.on, false);
  assert.equal(unassigned.props.accessibilityLabel, '担当: 未割当');

  const stage = pillRow(tree, '作成先のステージ');
  assert.deepEqual(stage.props.options, [
    { value: 'triage', label: 'トリアージ' }, { value: 'todo', label: 'Todo' }, { value: 'scheduled', label: 'スケジュール' },
    { value: 'ready', label: 'Ready' }, { value: 'blocked', label: 'ブロック' }, { value: 'done', label: '完了' },
  ]);
  assert.equal(stage.props.value, 'todo', 'route initialStage selects the destination');
  assert.ok(hasText(tree, '先行タスクの完了か、担当の決定を待っています。'));

  const fold = advancedFold(tree);
  assert.equal(fold.props.open, false);
  // Advanced fields stay mounted while collapsed.
  assert.equal(typed(tree, 'PriorityStepper').length, 1);
  assert.ok(field(tree, '最大実行時間（秒・任意）'));
}

// ---------------------------------------------------------------- title, assignee modes, stage inputs

{
  reset();
  let tree = draw();
  field(tree, 'タイトル').props.onChangeText('  入口の案内板  ');
  tree = draw();
  assert.equal(one(tree, 'MockPage').props.act.disabled, false);
  assert.equal(one(tree, 'MockPage').props.act.label, '追加');

  // Pick a real face -> manual assignment; stage note names that agent.
  one(tree, 'CrewPicker').props.onChange('mech');
  pillRow(tree, '作成先のステージ').props.onChange('ready');
  tree = draw();
  assert.equal(switchRow(tree, '自動で割り当て').props.value, false);
  assert.equal(one(tree, 'CrewPicker').props.value, 'mech');
  let warning = one(tree, 'WarnCallout');
  assert.equal(warning.props.title, 'Ready に割り当てて作成します');
  assert.match(warning.props.children, /メック/);

  // Unassigned keeps the existing unassigned path.
  typed(tree, 'OptionChip').find((el) => el.props.label === '未割当')!.props.onPress();
  tree = draw();
  assert.equal(switchRow(tree, '自動で割り当て').props.value, false);
  assert.equal(one(tree, 'CrewPicker').props.value, '');
  assert.equal(typed(tree, 'OptionChip').find((el) => el.props.label === '未割当')!.props.on, true);
  warning = one(tree, 'WarnCallout');
  assert.equal(warning.props.title, 'Ready に担当なしで作成します');
  assert.match(warning.props.children, /既定の担当「ルナ」/);

  // Auto assignment restores the default agent.
  switchRow(tree, '自動で割り当て').props.onValueChange(true);
  tree = draw();
  assert.equal(switchRow(tree, '自動で割り当て').props.value, true);
  warning = one(tree, 'WarnCallout');
  assert.match(warning.props.children, /ルナ/);

  // Conditional stage inputs.
  pillRow(tree, '作成先のステージ').props.onChange('scheduled');
  tree = draw();
  const schedule = one(tree, 'ScheduleInput');
  assert.equal(schedule.props.value, '');
  assert.equal(schedule.props.error, false);
  assert.equal(elements(tree).some((el) => el.type?.name === 'PageField' && el.props.label === '完了メモ'), false);
  schedule.props.onChangeText('2026-10-14 11:00');
  tree = draw();
  assert.equal(one(tree, 'ScheduleInput').props.value, '2026-10-14 11:00');

  pillRow(tree, '作成先のステージ').props.onChange('blocked');
  tree = draw();
  assert.equal(typed(tree, 'ScheduleInput').length, 0);
  const why = field(tree, 'ブロックする理由（任意）');
  why.props.onChangeText('会場の予約を確認');
  tree = draw();
  assert.equal(field(tree, 'ブロックする理由（任意）').props.value, '会場の予約を確認');

  pillRow(tree, '作成先のステージ').props.onChange('done');
  tree = draw();
  assert.equal(typed(tree, 'ScheduleInput').length, 0);
  const memo = field(tree, '完了メモ');
  assert.equal(memo.props.value, '');
  assert.ok(hasText(tree, '完了には結果または完了メモが必要です。'));

  // Blank completion is refused with a field error and never calls create.
  pillRow(tree, '作成先のステージ').props.onChange('done');
  tree = draw();
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  assert.equal(calls.create.length, 0);
  assert.ok(hasText(tree, '完了メモを入力してください'));
  assert.equal(field(tree, '完了メモ').props.error, true);

  // Editing the completion note clears its field error.
  field(tree, '完了メモ').props.onChangeText('配信しました');
  tree = draw();
  assert.equal(hasText(tree, '完了メモを入力してください'), false);
  assert.equal(field(tree, '完了メモ').props.value, '配信しました');
}

// ---------------------------------------------------------------- advanced settings and real skills

{
  reset();
  kb = makeKanban({ modelOptions: [{ slug: 'moon', label: '月', models: ['luna-pro', 'm2'] }, { slug: 'star', label: '星', models: ['s1'] }] });
  let tree = draw();
  await tick();
  tree = draw();

  // Open the collapsible advanced section.
  advancedFold(tree).props.onToggle();
  tree = draw();
  assert.equal(advancedFold(tree).props.open, true);

  // Priority.
  one(tree, 'PriorityStepper').props.onChange(3);
  tree = draw();
  assert.equal(one(tree, 'PriorityStepper').props.value, 3);

  // Model provider / model / thinking pills.
  const provider = pillRow(tree, 'プロバイダー');
  assert.deepEqual(provider.props.options, [{ value: '', label: '継承' }, { value: 'moon', label: '月' }, { value: 'star', label: '星' }]);
  provider.props.onChange('moon');
  tree = draw();
  assert.equal(pillRow(tree, 'プロバイダー').props.value, 'moon');
  const model = pillRow(tree, 'モデル');
  assert.deepEqual(model.props.options, [{ value: '', label: '継承' }, { value: 'moon:luna-pro', label: 'luna-pro' }, { value: 'moon:m2', label: 'm2' }]);
  model.props.onChange('moon:m2');
  tree = draw();
  assert.equal(pillRow(tree, 'モデル').props.value, 'moon:m2');
  const thinking = pillRow(tree, '思考の深さ');
  assert.deepEqual(thinking.props.options.map((o: any) => o.value), ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
  thinking.props.onChange('high');
  tree = draw();
  assert.equal(pillRow(tree, '思考の深さ').props.value, 'high');

  // Provider without a model is refused, opens the fold, and marks the field.
  pillRow(tree, 'プロバイダー').props.onChange('star');
  tree = draw();
  assert.equal(pillRow(tree, 'モデル').props.value, '', 'changing provider clears an unavailable model');
  field(tree, 'タイトル').props.onChangeText('モデルの確認');
  tree = draw();
  // Collapse first to prove a field error reopens advanced.
  advancedFold(tree).props.onToggle();
  tree = draw();
  assert.equal(advancedFold(tree).props.open, false);
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  assert.equal(calls.create.length, 0);
  assert.ok(hasText(tree, 'プロバイダーを指定するときはモデルも選んでください'));
  assert.equal(advancedFold(tree).props.open, true);
  pillRow(tree, 'モデル').props.onChange('star:s1');
  tree = draw();
  assert.equal(pillRow(tree, 'モデル').props.value, 'star:s1');

  // Thinking inheritance resets to ''.
  pillRow(tree, '思考の深さ').props.onChange('');
  tree = draw();
  assert.equal(pillRow(tree, '思考の深さ').props.value, '');

  // Real per-assignee skills (profiles.describe for the effective assignee).
  const lunaRpc = calls.readRpc.find(([, params]) => params?.name === 'luna');
  assert.ok(lunaRpc, 'default auto assignee skills load via profiles.describe');
  assert.equal(lunaRpc![0], 'profiles.describe');
  assert.deepEqual(typed(tree, 'SwitchRow').filter((el) => ['demo-notes', 'library-guide'].includes(el.props.label)).map((el) => el.props.value),
    [false, false]);
  switchRow(tree, 'demo-notes').props.onValueChange(true);
  tree = draw();
  assert.equal(switchRow(tree, 'demo-notes').props.value, true);

  // Switching assignee clears earlier choices and loads the new assignee's real skills.
  one(tree, 'CrewPicker').props.onChange('mech');
  tree = draw();
  await tick();
  tree = draw();
  assert.equal(calls.readRpc.some(([, params]) => params?.name === 'mech'), true);
  assert.equal(switchRow(tree, 'deploy-check').props.value, false, 'prior assignee skills are cleared');
  assert.equal(typed(tree, 'SwitchRow').some((el) => el.props.label === 'demo-notes'), false);
  switchRow(tree, 'deploy-check').props.onValueChange(true);
  tree = draw();
  assert.equal(switchRow(tree, 'deploy-check').props.value, true);

  // Unassigned has no skills; the mock note remains honest.
  typed(tree, 'OptionChip').find((el) => el.props.label === '未割当')!.props.onPress();
  tree = draw();
  assert.ok(hasText(tree, '担当を選ぶと、そのスキルから選べます。'));

  // Pick mech again so the final payload carries a real selected skill.
  one(tree, 'CrewPicker').props.onChange('mech');
  tree = draw();
  await tick();
  tree = draw();
  switchRow(tree, 'deploy-check').props.onValueChange(true);
  tree = draw();
  assert.equal(switchRow(tree, 'deploy-check').props.value, true);

  // Workspace: board recommendation is honored, path appears for non-scratch, and scratch hides it.
  kb = makeKanban({
    boardMeta: { slug: 'lib', name: '月面図書館', default_workspace_kind: 'worktree', default_workdir: '/srv/lib' },
    modelOptions: [{ slug: 'moon', label: '月', models: ['luna-pro', 'm2'] }, { slug: 'star', label: '星', models: ['s1'] }],
  });
  tree = draw();
  await tick();
  tree = draw();
  const workspace = one(tree, 'SegmentedControl');
  assert.equal(workspace.props.value, 'worktree');
  assert.equal(field(tree, 'ワークスペースのパス（任意）').props.placeholder, '/srv/lib');
  assert.ok(hasText(tree, '空欄にすると /srv/lib を継承します。'));
  workspace.props.onChange('scratch');
  tree = draw();
  assert.equal(typed(tree, 'SegmentedControl')[0]!.props.value, 'scratch');
  assert.equal(elements(tree).some((el) => el.type?.name === 'PageField' && el.props.label === 'ワークスペースのパス（任意）'), false);
  one(tree, 'SegmentedControl').props.onChange('dir');
  tree = draw();
  field(tree, 'ワークスペースのパス（任意）').props.onChangeText('/srv/custom');
  tree = draw();
  assert.equal(field(tree, 'ワークスペースのパス（任意）').props.value, '/srv/custom');

  // Goal mode + turns validation / runtime validation, parents (archived hidden), tenant.
  switchRow(tree, 'ゴールモード').props.onValueChange(true);
  tree = draw();
  field(tree, '最大ターン数（任意）').props.onChangeText('0');
  field(tree, '最大実行時間（秒・任意）').props.onChangeText('abc');
  tree = draw();
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  assert.equal(calls.create.length, 0);
  assert.ok(hasText(tree, '最大ターン数は 1 以上の整数で入力してください'));
  field(tree, '最大ターン数（任意）').props.onChangeText('20');
  tree = draw();
  assert.equal(hasText(tree, '最大ターン数は 1 以上の整数で入力してください'), false);
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  assert.equal(calls.create.length, 0);
  assert.ok(hasText(tree, '最大実行時間は 1 以上の秒数で入力してください'));
  field(tree, '最大実行時間（秒・任意）').props.onChangeText('120');
  tree = draw();
  field(tree, 'テナント（任意）').props.onChangeText(' 図書館 ');
  tree = draw();

  const parentRows = typed(tree, 'PressableRow').filter((el) => el.props.accessibilityRole === 'checkbox');
  assert.equal(parentRows.length, 1, 'archived tasks are not offered as parents');
  assert.equal(parentRows[0]!.props.accessibilityLabel, '既存の親タスク、Todo');
  parentRows[0]!.props.onPress();
  tree = draw();
  assert.equal(typed(tree, 'PressableRow').find((el) => el.props.accessibilityRole === 'checkbox')!.props.accessibilityState.checked, true);

  // Submit carries every advanced condition plus the selected skill.
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  assert.equal(calls.create.length, 1);
  const input = calls.create[0];
  assert.deepEqual(input, {
    title: 'モデルの確認',
    body: undefined,
    assignee: 'mech',
    tenant: '図書館',
    priority: 3,
    workspaceKind: 'dir',
    workspacePath: '/srv/custom',
    parents: ['t_parent'],
    skills: ['deploy-check'],
    goalMode: true,
    reasoningEffort: undefined,
    stage: 'todo',
    goalMaxTurns: 20,
    maxRuntimeSeconds: 120,
    modelOverride: 's1',
    providerOverride: 'star',
    idempotencyKey: input.idempotencyKey,
  });
  assert.match(input.idempotencyKey, /^kanban-/);
  draw();
  assert.equal(calls.goBack, 1);
}

// ---------------------------------------------------------------- model load / skill error states

{
  reset();
  kb = makeKanban({ modelOptionsLoading: true, modelOptionsError: null });
  let tree = draw();
  assert.ok(hasText(tree, 'モデル一覧を読み込んでいます…'));
  kb = makeKanban({ modelOptions: null, modelOptionsError: '一覧を取得できませんでした' });
  tree = draw();
  const retryOptions = typed(tree, 'Notice').find((el) => el.props.action === '再読み込み')!;
  assert.ok(retryOptions);
  const before = calls.loadModelOptions;
  retryOptions.props.onAction();
  assert.equal(calls.loadModelOptions, before + 1);

  reset();
  readRpcImpl = async () => { throw new Error('describe refused'); };
  tree = draw();
  await tick();
  tree = draw();
  assert.ok(hasText(tree, 'スキルを読み込めませんでした: describe refused'));
  const skillRetry = typed(tree, 'Notice').find((el) => el.props.action === '再読み込み')!;
  const rpcBefore = calls.readRpc.length;
  skillRetry.props.onAction();
  tree = draw();
  await tick();
  assert.equal(calls.readRpc.length, rpcBefore + 1, 'retry re-reads profiles.describe');
  tree = draw();
}

// ---------------------------------------------------------------- guards

{
  reset();
  kb = makeKanban({ connected: false, state: 'loading', boardSlug: '', board: null, boardMeta: null });
  let tree = draw();
  let page = one(tree, 'MockPage');
  assert.equal(page.props.act, null);
  assert.equal(one(tree, 'EmptyState').props.title, 'サーバーにつながっていません');
  one(tree, 'PrimaryButton').props.onPress();
  assert.equal(calls.reconnect, 1);
  assert.equal(calls.create.length, 0);

  reset();
  kb = makeKanban({ state: 'loading', boardSlug: '', board: null, boardMeta: null });
  tree = draw();
  assert.equal(one(tree, 'MockPage').props.act, null);
  assert.equal(one(tree, 'KanbanLoading').props.label, 'ボードを読み込んでいます');

  reset();
  kb = makeKanban({ state: 'unsupported', error: { kind: 'unsupported', message: 'プラグインがありません' } });
  tree = draw();
  assert.equal(one(tree, 'EmptyState').props.title, 'このサーバーは Kanban に対応していません');
  assert.equal(one(tree, 'EmptyState').props.body, 'プラグインがありません');
  assert.equal(one(tree, 'MockPage').props.act, null);

  reset();
  kb = makeKanban({ state: 'auth', error: { kind: 'auth', message: 'サインインし直してください' } });
  tree = draw();
  assert.equal(one(tree, 'EmptyState').props.title, 'サインインが必要です');
  one(tree, 'PrimaryButton').props.onPress();
  await tick();
  assert.equal(calls.reload, 1);

  reset();
  kb = makeKanban({ state: 'error', error: { kind: 'request', message: 'サーバーが応答しません' } });
  tree = draw();
  assert.equal(one(tree, 'EmptyState').props.title, 'ボードを読み込めませんでした');
  assert.equal(one(tree, 'EmptyState').props.body, '操作できませんでした: サーバーが応答しません');
  one(tree, 'PrimaryButton').props.onPress();
  await tick();
  assert.equal(calls.reload, 1);

  reset();
  kb = makeKanban({ boardSlug: 'other' });
  tree = draw();
  page = one(tree, 'MockPage');
  assert.equal(page.props.act, null);
  assert.equal(one(tree, 'EmptyState').props.title, 'ボードが見つかりません');
  one(tree, 'PrimaryButton').props.onPress();
  assert.equal(calls.goBack, 1);
  assert.equal(calls.create.length, 0);

  reset();
  kb = makeKanban({ boardSlug: 'lib', apiBoard: 'other' });
  tree = draw();
  assert.equal(one(tree, 'EmptyState').props.title, 'ボードが見つかりません', 'the Kanban api board must match the route');
  assert.equal(one(tree, 'MockPage').props.act, null);

  reset();
  kb = makeKanban({ readOnly: true });
  tree = draw();
  page = one(tree, 'MockPage');
  assert.equal(page.props.act.label, '追加');
  assert.equal(page.props.act.disabled, true);
  assert.ok(hasText(tree, '読み取り専用のため、タスクは作成できません。'));
  assert.equal(typed(tree, 'PillButton').length, 0, 'the explicit estimate action is hidden read-only');
  field(tree, 'タイトル').props.onChangeText('読み取り専用でも入力は残る');
  tree = draw();
  assert.equal(one(tree, 'MockPage').props.act.disabled, true, 'read-only never enables 追加');
  one(tree, 'MockPage').props.act.onPress();
  await tick();
  assert.equal(calls.create.length, 0);
  one(tree, 'MockPage').props.onBack();
  assert.equal(calls.goBack, 1);

  // A refresh error with a ready board still shows the form with a retry notice.
  reset();
  kb = makeKanban({ error: { kind: 'request', message: '更新に失敗' } });
  tree = draw();
  assert.ok(hasText(tree, '操作できませんでした: 更新に失敗'));
  const reloadNotice = typed(tree, 'Notice').find((el) => el.props.action === '再読み込み')!;
  reloadNotice.props.onAction();
  await tick();
  assert.equal(calls.reload, 1);
}

// ---------------------------------------------------------------- submit: idempotency, double tap, failure, safe back

{
  reset();
  let tree = draw();
  field(tree, 'タイトル').props.onChangeText('  入口の案内板  ');
  tree = draw();
  pillRow(tree, '作成先のステージ').props.onChange('ready');
  tree = draw();
  // A deferred POST proves repeated taps cannot create twice.
  let finish!: (value: any) => void;
  createImpl = (input) => new Promise((resolve) => {
    finish = () => {
      const created = makeCreated({ title: input.title });
      resolve({ task: created, created });
    };
  });
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  const page = one(tree, 'MockPage');
  assert.equal(page.props.act.busy, true);
  assert.equal(page.props.act.disabled, true);
  page.props.act.onPress();
  assert.equal(calls.create.length, 1, 'double tap is blocked while sending');
  assert.equal(removalBlocked, true, 'system back and swipe are blocked during creation');
  // Back is ignored while sending.
  page.props.onBack();
  assert.equal(calls.goBack, 0);
  assert.equal(calls.create[0].assignee, 'luna');
  assert.equal(calls.create[0].stage, 'ready');
  finish(null);
  await tick();
  draw();
  assert.equal(calls.goBack, 1);
  assert.equal(calls.create.length, 1);

  assert.equal(removalBlocked, false);
  reset();
  createImpl = async () => {
    const created = makeCreated({});
    return { task: created, created, warning: '設定を確認してください' };
  };
  field(draw(), 'タイトル').props.onChangeText('警告つき');
  one(draw(), 'MockPage').props.act.onPress();
  await tick();
  tree = draw();
  assert.ok(hasText(tree, '設定を確認してください'));
  assert.equal(calls.goBack, 0);
  one(tree, 'MockPage').props.act.onPress();
  assert.equal(calls.goBack, 1);
  assert.equal(calls.create.length, 1, 'acknowledging a warning must not create a second task');

  // Safe return: losing focus before the response does not pop another screen.
  reset();
  focused = false;
  tree = draw();
  field(tree, 'タイトル').props.onChangeText('フォーカス');
  tree = draw();
  one(tree, 'MockPage').props.act.onPress();
  await tick();
  assert.equal(calls.create.length, 1);
  draw();
  assert.equal(calls.goBack, 0, 'unfocused page must not navigate back');

  // Uncertain failure keeps the key for an unchanged retry and rotates it after an edit.
  reset();
  let failures = 2;
  const keys: string[] = [];
  createImpl = async (input) => {
    keys.push(input.idempotencyKey);
    if (failures-- > 0) throw new Error('network lost');
    const created = makeCreated({ title: input.title });
    return { task: created, created };
  };
  tree = draw();
  field(tree, 'タイトル').props.onChangeText('再送');
  tree = draw();
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  tree = draw();
  assert.ok(hasText(tree, 'network lost'));
  assert.equal(calls.create.length, 1);
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  assert.equal(calls.create.length, 2);
  assert.equal(keys[1], keys[0], 'unchanged resubmit reuses the idempotency key');
  field(tree, 'タイトル').props.onChangeText('再送して修正');
  tree = draw();
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  assert.equal(calls.create.length, 3);
  assert.notEqual(keys[2], keys[1], 'an edited payload gets a fresh key');
  draw();
  assert.equal(calls.goBack, 1);
}

// ---------------------------------------------------------------- partial success + retry

{
  reset();
  let tree = draw();
  field(tree, 'タイトル').props.onChangeText('部分成功');
  tree = draw();
  const created = makeCreated({ id: 't_partial', status: 'ready' });
  const partial: any = {
    task: created, created, warning: '移動はまだです',
    error: { kind: 'request', message: 'PATCH failed' },
    retry: async () => created,
  };
  createImpl = async () => partial;
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  tree = draw();
  let page = one(tree, 'MockPage');
  assert.equal(page.props.act.label, '再試行');
  assert.equal(page.props.act.disabled, false);
  assert.equal(page.props.alt.label, '閉じる');
  assert.equal(page.props.alt.disabled, false);
  assert.ok(hasText(tree, 'PATCH failed'));
  assert.ok(hasText(tree, 't_partial'));
  assert.ok(hasText(tree, '移動はまだです'));
  assert.equal(elements(tree).some((el) => el.type?.name === 'PageField' && el.props.label === 'タイトル'), false, 'the form is not shown after creation');

  // Close is allowed before retry.
  page.props.alt.onPress();
  assert.equal(calls.goBack, 1);

  // Retry failing keeps the pending view with the error; a later success returns safely.
  reset();
  tree = draw();
  field(tree, 'タイトル').props.onChangeText('再試行');
  tree = draw();
  const retryCreated = makeCreated({ id: 't_retry', status: 'ready' });
  const pendingResult: any = {
    task: retryCreated, created: retryCreated, error: { kind: 'request', message: 'PATCH failed' },
    retry: async () => retryCreated,
  };
  createImpl = async () => pendingResult;
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  tree = draw();
  retryImpl = async (result) => {
    assert.equal(result, pendingResult);
    throw new Error('still failing');
  };
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  tree = draw();
  assert.equal(calls.retry.length, 1);
  assert.ok(hasText(tree, 'still failing'));
  assert.equal(one(tree, 'MockPage').props.act.label, '再試行');
  retryImpl = async () => retryCreated;
  one(tree, 'MockPage').props.act.onPress();
  draw();
  assert.equal(removalBlocked, true, 'system back is blocked during retry');
  await tick();
  assert.equal(calls.retry.length, 2);
  draw();
  assert.equal(calls.goBack, 1);

  // No retry function -> the retry action is disabled, close still works.
  reset();
  tree = draw();
  field(tree, 'タイトル').props.onChangeText('再試行なし');
  tree = draw();
  createImpl = async () => ({ task: created, created, error: { kind: 'request', message: 'PATCH failed' } });
  one(tree, 'MockPage').props.act.onPress();
  tree = draw();
  await tick();
  tree = draw();
  page = one(tree, 'MockPage');
  assert.equal(page.props.act.label, '再試行');
  assert.equal(page.props.act.disabled, true);
  page.props.alt.onPress();
  assert.equal(calls.goBack, 1);
}

// ---------------------------------------------------------------- estimate: run, invalidation, failure

{
  reset();
  let tree = draw();
  field(tree, 'タイトル').props.onChangeText('見積もり対象');
  tree = draw();
  const estimateButton = () => typed(tree, 'PillButton').find((el) => el.props.label === '規模を見積もる' || el.props.label === '再見積もり');
  assert.ok(estimateButton());
  estimateButton()!.props.onPress();
  tree = draw();
  assert.equal(calls.estimate.length, 1);
  assert.deepEqual(calls.estimate[0], ['見積もり対象', '']);
  await tick();
  tree = draw();
  assert.ok(hasText(tree, '~1,200 tok'));
  assert.ok(hasText(tree, '短い作業です'));
  assert.equal(estimateButton()!.props.label, '再見積もり', 'an edit-free rerun is offered');

  // Editing the title immediately drops the shown estimate and closes the request.
  field(tree, 'タイトル').props.onChangeText('見積もり対象（変更）');
  tree = draw();
  assert.equal(hasText(tree, '~1,200 tok'), false);

  // An in-flight answer after a title edit is ignored (stale sequence).
  let resolveEstimate!: (value: any) => void;
  estimateImpl = () => new Promise((resolve) => { resolveEstimate = resolve; });
  estimateButton()!.props.onPress();
  field(tree, 'タイトル').props.onChangeText('別の作業');
  tree = draw();
  resolveEstimate({ ok: true, est_tokens: 9999, complexity: 'L', rationale: '古い結果' });
  await tick();
  tree = draw();
  assert.equal(hasText(tree, '~9,999 tok'), false);
  assert.equal(hasText(tree, '古い結果'), false);

  // ok:false shows the server reason inline and no summary.
  estimateImpl = async () => ({ ok: false, reason: 'too vague' });
  estimateButton()!.props.onPress();
  await tick();
  tree = draw();
  assert.ok(hasText(tree, '見積もりできませんでした: too vague'));
  assert.equal(estimateButton()!.props.label, '規模を見積もる');
  field(tree, 'タイトル').props.onChangeText('別の作業2');
  tree = draw();
  assert.equal(hasText(tree, 'too vague'), false);

  // The explicit estimate action is hidden when read-only.
  reset();
  kb = makeKanban({ readOnly: true });
  tree = draw();
  assert.equal(typed(tree, 'PillButton').length, 0);
}

console.log('OK: New Task MockPage, crew/skills, guards, estimate and create/retry flows');
