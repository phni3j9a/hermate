// One disposable gateway per visit. No native modules, storage or transport fallback.
import type { GatewayEvent } from '../vendor/json-rpc-gateway';
import type { CanonicalSnapshot, ProjectInfo, ProjectRef } from '../vendor/gateway-contract.generated';
import type {
  UsageAnalyticsDailyRow, UsageAnalyticsModelRow, UsageAnalyticsResponse, UsageAnalyticsTotals,
} from '../../features/usage/types';
import { canSetStatus } from '../../features/kanban/logic';
import { appendRow, bots, conversation, demoPluginFixtures, fixtures, inboxFixtures, jobFixtures, model, now, provider, runtime, type Conversation, type DemoPluginRow } from './data';

export const DEMO_UNAVAILABLE = 'デモモードでは利用できません';
const unavailable = (): never => { throw Error(DEMO_UNAVAILABLE); };
function refuse(reason: string, extra: Record<string, unknown> = {}): never {
  throw Object.assign(Error(reason), { code: 4001, data: { reason, ...extra } });
}

// #180: demo projects/workspaces for the Session Settings sheet. Directories are a fixed fake set on the
// "server"; `base-kitchen` is deliberately outside any project (path displayed, no project).
const DEMO_PROJECTS: ProjectInfo[] = [
  { id: 'demo-project-library', slug: 'moon-library', name: '月面図書館', description: '月面図書館の蔵書と催しのフォルダ',
    primary_path: '/demo/moon-library', archived: false, created_at: 1, folders: [
      { path: '/demo/moon-library', label: '本館', is_primary: true },
      { path: '/demo/moon-library/annex', label: '別館' },
    ] },
  { id: 'demo-project-observatory', slug: 'observatory', name: '月面天文台', description: '観測記録のフォルダ',
    primary_path: '/demo/observatory', archived: false, created_at: 2, folders: [
      { path: '/demo/observatory', label: '観測室', is_primary: true },
    ] },
  { id: 'demo-project-archive', slug: 'old-shelves', name: '旧書庫', primary_path: '/demo/old-shelves', archived: true,
    created_at: 3, folders: [{ path: '/demo/old-shelves', label: '旧書庫', is_primary: true }] },
];
function demoPath(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v) return '';
  return v.replace(/\/+$/, '') || '/';
}
const DEMO_DIRS = new Map<string, string>();
for (const project of DEMO_PROJECTS) {
  for (const folder of [project.primary_path, ...(project.folders ?? []).map((f) => f.path)]) {
    const path = demoPath(folder);
    if (path) DEMO_DIRS.set(path, path);
  }
}
for (const path of ['/demo/base-kitchen', '/demo/moon-library/reading-room']) DEMO_DIRS.set(path, path);
function demoProjectRef(cwd: string): ProjectRef | null {
  const target = demoPath(cwd);
  if (!target) return null;
  let best: { project: ProjectInfo; length: number } | null = null;
  for (const project of DEMO_PROJECTS) {
    const paths = [project.primary_path, ...(project.folders ?? []).map((f) => f.path)].map(demoPath).filter(Boolean);
    for (const path of paths) {
      const hit = target === path || (path === '/' ? target.startsWith('/') : target.startsWith(`${path}/`));
      if (hit && (!best || path.length > best.length)) best = { project, length: path.length };
    }
  }
  if (!best) return null;
  const { project } = best;
  return { id: project.id, slug: project.slug, name: project.name, primary_path: project.primary_path ?? null };
}
function demoDir(cwd: unknown): string | null {
  const path = demoPath(cwd);
  return path ? DEMO_DIRS.get(path) ?? null : null;
}
interface DemoLiveTool {
  id: string; name: string; label: string; args: Record<string, unknown>; output: string;
  progress?: string; failed?: boolean; exitCode?: number;
  started?: boolean; completed?: boolean;
}
interface DemoLiveScript { reasoning: string; emittedReasoning: string; tools: DemoLiveTool[] }
const summary = (c: Conversation) => ({
  id: c.id, resolved_id: c.id, session_id: c.id, title: c.title, model: c.model, source: c.source, cwd: c.cwd,
  last_active: c.messages.at(-1)?.timestamp ?? c.started_at, started_at: c.started_at, message_count: c.messages.length,
  preview: c.messages.at(-1)?.text ?? '', pinned: c.pinned, archived: c.archived, running: !!(c.prompt || c.admission),
  runtime_revision: c.revision, runtime_generation: c.generation,
});
type JobSchedule = { kind: string; expr?: string; minutes?: number; run_at?: string; display?: string } | string;
interface JobRecord {
  id: string; profile: string; name: string; schedule: JobSchedule; prompt: string; deliver: string;
  repeat: { times: number | null; completed: number }; enabled: boolean; state: string;
  last_status: string; last_run_at: number; next_run_at: number;
}
interface InboxRecord {
  session_id: string; job_id: string; job_name: string; profile: string; unread: boolean; delivered_at: number;
}
interface ProfileState {
  model: string; provider: string; description: string;
  uiMeta?: Record<string, unknown>; metaRev: number;
}

function demoLimits() {
  const at = Date.now(), reset = (minutes: number) => new Date(at + minutes * 60000).toISOString();
  const session = { label: 'Session', used_percent: 61, resets_at: reset(130) };
  const weekly = { label: 'Weekly', used_percent: 43, resets_at: reset(4740) };
  return [
    { name: 'Moon Demo', slug: provider, authenticated: true, is_current: true, models: [model, 'Luna Plus'],
      capabilities: {
        [model]: { fast: true, reasoning: true },
        'Luna Plus': { fast: false, reasoning: true, can_disable_reasoning: false },
      },
      usage: { windows: [session, weekly] } },
    { name: 'Anthropic Demo', slug: 'anthropic-demo', authenticated: true, models: ['Opus', 'Sonnet'],
      capabilities: {
        Opus: { fast: true, reasoning: true },
        Sonnet: { fast: false, reasoning: true, can_disable_reasoning: false },
      },
      usage: { windows: [weekly, { label: 'Opus week', scope: 'model', used_percent: 100, resets_at: reset(960) }] },
      limit: { scope: 'models', models: { Opus: reset(960) } } },
    { name: 'Codex Demo', slug: 'codex-demo', authenticated: true, usage: { accounts: [
      { id: 'demo-a', label: '個人', state: 'ready', windows: [{ ...session, used_percent: 84 }, weekly] },
      { id: 'demo-b', label: '仕事', state: 'limited', windows: [{ ...session, used_percent: 100 }], resets_at: reset(130) },
      { id: 'demo-c', state: 'unknown' }, { id: 'demo-d', state: 'unavailable' },
    ] } },
    { name: 'Nous Demo', slug: 'nous-demo', authenticated: true, plan_usage: { kind: 'usage_window', plan: 'Pro', credits_pay: true,
      gauges: [{ label: 'week', style: 'bar', left_fraction: 0.09, resets_at_ms: at + 86400000 },
        { label: 'month', style: 'bar', left_fraction: 0.58, resets_at_ms: at + 12 * 86400000 }] } },
  ];
}

const USAGE_PLANS: Record<string, { main: string[]; aux: string[] }> = {
  default: { main: ['Luna Mini', 'Luna Plus'], aux: ['Opus'] },
  'research-bot': { main: ['Luna Plus', 'Sonnet'], aux: ['Opus', 'Luna Mini'] },
  'daily-helper': { main: ['Luna Mini'], aux: ['Sonnet'] },
};

function usageSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function usageMix(seed: number, index: number): number {
  let x = (seed + Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

function usageDay(base: Date, offset: number): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - offset);
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const roundCost = (value: number) => Math.round(value * 10_000) / 10_000;

function demoUsageAnalytics(profile: string, days: number, nowMs = Date.now()): UsageAnalyticsResponse {
  const plan = USAGE_PLANS[profile] ?? USAGE_PLANS.default;
  const seed = usageSeed(profile);
  const base = new Date(nowMs);
  const daily: UsageAnalyticsDailyRow[] = [];
  const totals: UsageAnalyticsTotals = {
    total_input: 0, total_output: 0, total_cache_read: 0, total_reasoning: 0,
    total_estimated_cost: 0, total_actual_cost: 0, total_sessions: 0, total_api_calls: 0,
  };
  type ModelAgg = { model: string; input: number; output: number; cost: number; sessions: number; apiCalls: number };
  const aggregates = new Map<string, ModelAgg>(plan.main.map(model => [model, { model, input: 0, output: 0, cost: 0, sessions: 0, apiCalls: 0 }]));

  for (let offset = days - 1; offset >= 0; offset--) {
    // Deterministic zero-usage days are omitted from `daily` (except the newest day) to exercise gap filling.
    if (offset > 0 && (offset + seed) % 6 === 2) continue;
    const day = usageDay(base, offset);
    const models = plan.main;
    const r1 = usageMix(seed, offset * 11 + 1), r2 = usageMix(seed, offset * 11 + 2);
    const r3 = usageMix(seed, offset * 11 + 3), r4 = usageMix(seed, offset * 11 + 4);
    const sessions = Math.max(models.length, 1 + (r1 % 5));
    const apiCalls = sessions * (1 + (r2 % 4)) + (r3 % 3);
    const input = 2_400 + (r3 % 18_000);
    const output = Math.round(input * (0.22 + (r4 % 25) / 100));
    const cacheRead = Math.round(input * (0.2 + (r1 % 45) / 100));
    const reasoning = Math.round(output * (0.08 + (r2 % 30) / 100));
    const estimated = roundCost(input * 3.2e-6 + output * 15e-6 + cacheRead * 0.32e-6);
    // Actual provider cost is reported on some days only; it is not added to the estimated cost.
    const actual = r4 % 3 === 0 ? roundCost(estimated * 0.92) : 0;
    daily.push({ day, input_tokens: input, output_tokens: output, cache_read_tokens: cacheRead,
      reasoning_tokens: reasoning, estimated_cost: estimated, actual_cost: actual, sessions, api_calls: apiCalls });
    totals.total_input = (totals.total_input ?? 0) + input;
    totals.total_output = (totals.total_output ?? 0) + output;
    totals.total_cache_read = (totals.total_cache_read ?? 0) + cacheRead;
    totals.total_reasoning = (totals.total_reasoning ?? 0) + reasoning;
    totals.total_estimated_cost = (totals.total_estimated_cost ?? 0) + estimated;
    totals.total_actual_cost = (totals.total_actual_cost ?? 0) + actual;
    totals.total_sessions = (totals.total_sessions ?? 0) + sessions;
    totals.total_api_calls = (totals.total_api_calls ?? 0) + apiCalls;

    if (models.length === 1) {
      const agg = aggregates.get(models[0])!;
      agg.input += input; agg.output += output; agg.cost += estimated; agg.sessions += sessions; agg.apiCalls += apiCalls;
    } else {
      const focus = usageMix(seed, offset * 11 + 5) % models.length;
      const weights = models.map((_, i) => i === focus ? 50 + (r1 % 15) : 20 + ((i + r2) % 10));
      const weightSum = weights.reduce((sum, w) => sum + w, 0);
      const split = (total: number) => {
        let left = total;
        return weights.map((w, i) => {
          if (i === models.length - 1) return left;
          const part = Math.floor(total * w / weightSum);
          left -= part;
          return part;
        });
      };
      const spread = (total: number) => {
        const parts = models.map(() => 1);
        let extra = total - models.length;
        for (let i = 0; extra > 0; i++, extra--) parts[(focus + i) % models.length]++;
        return parts;
      };
      const inputs = split(input), outputs = split(output);
      const sessionSplits = spread(sessions), apiSplits = spread(apiCalls);
      let costLeft = estimated;
      models.forEach((model, i) => {
        const agg = aggregates.get(model)!;
        const cost = i === models.length - 1 ? Math.max(0, costLeft) : estimated * inputs[i] / input;
        costLeft -= cost;
        agg.input += inputs[i]; agg.output += outputs[i]; agg.cost += cost;
        agg.sessions += sessionSplits[i]; agg.apiCalls += apiSplits[i];
      });
    }
  }

  const by_model: UsageAnalyticsModelRow[] = [...aggregates.values()].map(m => ({
    model: m.model, input_tokens: m.input, output_tokens: m.output, estimated_cost: m.cost,
    sessions: m.sessions, api_calls: m.apiCalls,
  }));
  // Auxiliary usage (vision/compression/...) is merged into `by_model` on the real server but never into the
  // sessions-derived `daily` / `totals`, and `_merge_aux_into_by_model` never adds sessions: aux-only rows have 0.
  plan.aux.forEach((model, i) => {
    const r = usageMix(seed, 900 + i * 17);
    const scale = days / 30;
    const input = Math.max(1, Math.round((350 + (r % 900)) * scale));
    const output = Math.max(1, Math.round((90 + ((r >>> 8) % 260)) * scale));
    by_model.push({
      model, input_tokens: input, output_tokens: output,
      estimated_cost: roundCost(input * 2.1e-6 + output * 9e-6),
      sessions: 0,
      api_calls: Math.max(1, Math.round((2 + (r % 7)) * scale)),
    });
  });
  by_model.sort((a, b) => ((b.input_tokens ?? 0) + (b.output_tokens ?? 0)) - ((a.input_tokens ?? 0) + (a.output_tokens ?? 0)));
  return { daily, by_model, totals, period_days: days };
}

// ---------------------------------------------------------------- Kanban demo state

const KANBAN_DEMO_COLUMNS = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done'] as const;
const KANBAN_DEMO_ALL_COLUMNS = [...KANBAN_DEMO_COLUMNS, 'archived'];

const kanbanHttpError = (status: number) => Object.assign(Error(`HTTP ${status}`), { status });

interface DemoKanbanBoard {
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  archived: boolean;
}

interface DemoKanbanTask {
  id: string;
  board: string;
  title: string;
  body: string | null;
  assignee: string | null;
  status: string;
  priority: number;
  created_by: string;
  created_at: number;
  started_at: number | null;
  completed_at: number | null;
  scheduled_until: number | null;
  result: string | null;
  latest_summary: string | null;
  current_run_started_at: number | null;
  block_kind: string | null;
  block_reason: string | null;
  block_recurrences: number;
  consecutive_failures: number;
  last_failure_error: string | null;
  idempotency_key: string | null;
  tenant: string | null;
}

interface DemoKanbanComment {
  id: number;
  task_id: string;
  author: string;
  body: string;
  created_at: number;
}

interface DemoKanbanRun {
  id: number;
  task_id: string;
  profile: string | null;
  status: string;
  outcome: string | null;
  summary: string | null;
  error: string | null;
  started_at: number;
  ended_at: number | null;
  max_runtime_seconds: number | null;
}

interface DemoKanbanEvent {
  id: number;
  task_id: string;
  kind: string;
  payload: Record<string, unknown> | null;
  created_at: number;
  run_id: number | null;
}

interface DemoKanbanState {
  current: string;
  boards: DemoKanbanBoard[];
  tasks: DemoKanbanTask[];
  comments: DemoKanbanComment[];
  runs: DemoKanbanRun[];
  events: DemoKanbanEvent[];
  nextId: number;
}

function seedKanban(): DemoKanbanState {
  const t = now();
  const task = (patch: Partial<DemoKanbanTask> & Pick<DemoKanbanTask, 'id' | 'board' | 'title' | 'status'>): DemoKanbanTask => ({
    body: null, assignee: null, priority: 0, created_by: 'demo', created_at: t - 3600, started_at: null,
    completed_at: null, scheduled_until: null, result: null, latest_summary: null, current_run_started_at: null,
    block_kind: null, block_reason: null, block_recurrences: 0, consecutive_failures: 0, last_failure_error: null,
    idempotency_key: null, tenant: null, ...patch,
  });
  const boards: DemoKanbanBoard[] = [
    { slug: 'default', name: '月面図書館', description: '月面図書館の業務ボード', icon: '', color: '', archived: false },
    { slug: 'observatory', name: '観測所', description: '月面望遠鏡の観測タスク', icon: '', color: '', archived: false },
  ];
  const tasks: DemoKanbanTask[] = [
    task({ id: 'demo-k-triage', board: 'default', title: '新しい展示の相談', status: 'triage', priority: 0,
      body: '星の絵本コーナーの企画を相談したい。', created_at: t - 7200 }),
    task({ id: 'demo-k-todo', board: 'default', title: '星図の分類を整理', status: 'todo', priority: 1,
      assignee: 'research-bot', body: '観測所の星図データを分類する。', created_at: t - 10800 }),
    task({ id: 'demo-k-scheduled', board: 'default', title: '夜間の点検を予約', status: 'scheduled', priority: 0,
      assignee: 'daily-helper', body: '月面車と照明の点検を夜間に予約する。', scheduled_until: t + 3600, created_at: t - 15000 }),
    task({ id: 'demo-k-ready', board: 'default', title: 'ほうき星の観測記録', status: 'ready', priority: 2,
      assignee: 'research-bot', body: '昨夜のほうき星の尾の長さを記録する。', created_at: t - 21600 }),
    task({ id: 'demo-k-running', board: 'default', title: '朝の予定表を作成', status: 'running', priority: 1,
      assignee: 'daily-helper', body: '月面基地の朝の予定をまとめる。', created_at: t - 3000, started_at: t - 600,
      current_run_started_at: t - 600 }),
    task({ id: 'demo-k-blocked', board: 'default', title: '月面望遠鏡の調整', status: 'blocked', priority: 1,
      assignee: 'research-bot', body: '冷却装置の交換後に光軸を合わせる。', created_at: t - 50000, started_at: t - 12000,
      block_kind: 'needs_input', block_reason: '望遠鏡の部品待ち', block_recurrences: 1,
      latest_summary: '望遠鏡の部品待ち' }),
    task({ id: 'demo-k-review', board: 'default', title: '今週の観測まとめ', status: 'review', priority: 0,
      assignee: 'research-bot', body: '今週の観測記録を1つのレポートにまとめる。', created_at: t - 40000,
      started_at: t - 20000, latest_summary: '観測記録3件をまとめました' }),
    task({ id: 'demo-k-done', board: 'default', title: '先月の観測記録を公開', status: 'done', priority: 0,
      assignee: 'default', body: '先月分の観測記録を書架に公開する。', created_at: t - 200000,
      started_at: t - 190000, completed_at: t - 180000, result: '公開済み',
      latest_summary: '月面図書館の書架に公開しました' }),
    task({ id: 'demo-o-todo', board: 'observatory', title: '望遠鏡の冷却スケジュール', status: 'todo', priority: 1,
      assignee: 'daily-helper', body: '冷却装置の運転時刻を決める。', created_at: t - 9000 }),
    task({ id: 'demo-o-ready', board: 'observatory', title: 'オーロラ観測の準備', status: 'ready', priority: 2,
      assignee: 'research-bot', body: 'カメラと三脚を観測ドームへ運ぶ。', created_at: t - 18000 }),
    task({ id: 'demo-o-done', board: 'observatory', title: '流星群レポートの共有', status: 'done', priority: 0,
      assignee: 'research-bot', created_at: t - 100000, started_at: t - 95000, completed_at: t - 86400,
      result: '共有済み', latest_summary: '観測所メンバーに共有しました' }),
  ];
  const comments: DemoKanbanComment[] = [
    { id: 1, task_id: 'demo-k-ready', author: 'demo', body: '尾の長さは三日月の幅まで伸びていました。', created_at: t - 18000 },
    { id: 2, task_id: 'demo-k-ready', author: 'research-bot', body: '星図アプリの記録も添えます。', created_at: t - 17000 },
    { id: 3, task_id: 'demo-k-blocked', author: 'demo', body: '部品の到着予定は来週です。', created_at: t - 5000 },
    { id: 4, task_id: 'demo-o-ready', author: 'daily-helper', body: '三脚は観測ドームの入口にあります。', created_at: t - 12000 },
  ];
  const runs: DemoKanbanRun[] = [
    { id: 1, task_id: 'demo-k-done', profile: 'default', status: 'done', outcome: 'completed',
      summary: '月面図書館の書架に公開しました', error: null, started_at: t - 190000, ended_at: t - 180000,
      max_runtime_seconds: 3600 },
    { id: 2, task_id: 'demo-k-review', profile: 'research-bot', status: 'review', outcome: 'completed',
      summary: '観測記録3件をまとめました', error: null, started_at: t - 20000, ended_at: t - 19000,
      max_runtime_seconds: 3600 },
    { id: 3, task_id: 'demo-k-blocked', profile: 'research-bot', status: 'blocked', outcome: 'blocked',
      summary: '望遠鏡の部品待ち', error: null, started_at: t - 12000, ended_at: t - 4000,
      max_runtime_seconds: 3600 },
    { id: 4, task_id: 'demo-k-running', profile: 'daily-helper', status: 'running', outcome: null,
      summary: null, error: null, started_at: t - 600, ended_at: null, max_runtime_seconds: 3600 },
    { id: 5, task_id: 'demo-o-done', profile: 'research-bot', status: 'done', outcome: 'completed',
      summary: '観測所メンバーに共有しました', error: null, started_at: t - 95000, ended_at: t - 86400,
      max_runtime_seconds: 3600 },
  ];
  const events: DemoKanbanEvent[] = [
    { id: 1, task_id: 'demo-k-blocked', kind: 'blocked', payload: {
      kind: 'needs_input', reason: '望遠鏡の部品待ち', source_status: 'ready' }, created_at: t - 4000, run_id: 3 },
    { id: 2, task_id: 'demo-k-review', kind: 'review_requested', payload: {
      summary: '観測記録3件をまとめました' }, created_at: t - 19000, run_id: 2 },
    { id: 3, task_id: 'demo-k-done', kind: 'completed', payload: {
      result: '公開済み', summary: '月面図書館の書架に公開しました' }, created_at: t - 180000, run_id: 1 },
    { id: 4, task_id: 'demo-k-running', kind: 'claimed', payload: { profile: 'daily-helper' }, created_at: t - 600, run_id: 4 },
  ];
  return { current: 'default', boards, tasks, comments, runs, events, nextId: 100 };
}

// ---------------------------------------------------------------- Execution demo state

const DEMO_EXECUTION_SESSION = 'bot-default';
const DEMO_TAIL_STEPS = [
  '[progress] 書架の案内板を確認しています',
  '[progress] 読み聞かせ会の開催時刻を確認しています',
  '[progress] 案内文の下書きをまとめています',
];
interface DemoExecutionSubagent {
  subagent_id: string; parent_id: string; depth: number; goal: string; delegation_id: string;
  model: string; started_at: number; status: 'queued' | 'running'; tool_count: number;
  last_tool: string | null; accepting_steer: boolean; child_session_id: string;
  transcript: string; steps: number;
}
interface DemoExecutionProcess {
  session_id: string; command: string; status: 'running' | 'exited'; exit_code: number | null;
  started_epoch: number; exited_at: number | null; completion_reason: string | null; output_tail: string;
}
interface DemoExecutionState {
  subagents: DemoExecutionSubagent[];
  processes: DemoExecutionProcess[];
  control: {
    goal: Record<string, unknown> | null; loop: Record<string, unknown> | null;
    heartbeat: Record<string, unknown> | null; revision: string; updated_at: number;
  };
}
function seedDemoExecution(): DemoExecutionState {
  const t = now();
  return {
    subagents: [
      { subagent_id: 'demo-sub-reading', parent_id: DEMO_EXECUTION_SESSION, depth: 1,
        goal: '金曜の読み聞かせ会の案内文を下書きする', delegation_id: 'demo-del-reading', model,
        started_at: t - 95, status: 'running', tool_count: 3, last_tool: 'read_file', accepting_steer: true,
        child_session_id: 'demo-child-reading', steps: 0,
        transcript: '[start] 金曜の読み聞かせ会の案内文を作成します\n[read_file] 月面図書館/案内.md を確認\n[read_file] 月面図書館/蔵書目録.md を確認' },
      { subagent_id: 'demo-sub-catalog', parent_id: DEMO_EXECUTION_SESSION, depth: 1,
        goal: '新刊の絵本リストを確認する', delegation_id: 'demo-del-catalog', model,
        started_at: t - 40, status: 'queued', tool_count: 0, last_tool: null, accepting_steer: false,
        child_session_id: 'demo-child-catalog', steps: 0, transcript: '' },
    ],
    processes: [
      { session_id: 'demo-proc-server', command: 'python -m http.server 8000 --directory /moon/library',
        status: 'running', exit_code: null, started_epoch: t - 300, exited_at: null, completion_reason: null,
        output_tail: 'Serving HTTP on 0.0.0.0 port 8000 ...\nGET /index.html 200\nGET /books/star-postman.html 200' },
      { session_id: 'demo-proc-check', command: 'ls /moon/library/closed-stacks', status: 'exited', exit_code: 2,
        started_epoch: t - 520, exited_at: t - 518, completion_reason: 'exit_code',
        output_tail: "ls: cannot access '/moon/library/closed-stacks': No such file or directory" },
    ],
    control: {
      goal: {
        title: '月面図書館の金曜イベントの案内を仕上げる', status: 'active', turns_used: 2, max_turns: 8,
        contract: { outcome: '金曜の読み聞かせ会の案内文と持ち物リスト', verification: '館内掲示と配布用の2種類を確認' },
        subgoals: ['開催時刻と会場を確認する', '持ち物リストをまとめる', '案内文の下書きを作る'],
        gates: [{ command: 'demo-check', timeout_seconds: 30, max_retries: 1, attempts: 0, last_exit_code: null }],
        created_at: t - 1800, updated_at: t - 120,
      },
      loop: {
        prompt: '月面図書館の予約状況を確認して、変化があれば知らせる', status: 'paused', mode: 'interval',
        interval_seconds: 300, current_delay: 0, times: 0, until: '', max_ticks: 0, ticks_fired: 4,
        created_at: t - 1800, last_fired_at: t - 600, next_due_at: t + 300, awaiting_response: false,
        deferred_by_goal: true, paused_reason: 'ゴール実行中',
      },
      heartbeat: null, revision: 'demo-exec-1', updated_at: t - 120,
    },
  };
}

// ---------------------------------------------------------------- Memory & learning demo state (#182)

interface DemoLearningSkill {
  name: string; category: string; content: string; useCount: number; state: string;
  createdBy: string; pinned: boolean; timestamp: number; related: string[]; keywords: string[];
}
interface DemoLearningMemory {
  source: 'memory' | 'profile'; content: string; timestamp: number;
}
interface DemoLearningState {
  skills: DemoLearningSkill[];
  memories: DemoLearningMemory[];
}
const DEMO_MEMORY_LIMITS: Record<'memory' | 'profile', number> = { memory: 2200, profile: 1375 };
const learningHttpError = (status: number, detail: string) =>
  Object.assign(Error(`HTTP ${status}`), { status, detail });

/** Demo-only 12-hex content fingerprint (stands in for the server's sha256[:12] memory id part). */
function demoLearningFingerprint(content: string): string {
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  const text = content.trim();
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 12);
}

function demoMemoryTitle(content: string): string {
  const first = content.trim().split(/\r?\n/)[0]?.trim().replace(/^#+\s*/, '').trim() ?? '';
  return first.length > 80 ? `${first.slice(0, 80)}…` : first;
}

function demoSkillContent(name: string, category: string, summary: string, body: string): string {
  return [
    '---', `name: ${name}`, `description: ${summary}`, `category: ${category}`, '---', '', `# ${summary}`, '', body,
  ].join('\n');
}

function seedDemoLearning(): DemoLearningState {
  const t = now();
  return {
    skills: [
      { name: 'moon-library-guide', category: 'library', useCount: 7, state: 'active', createdBy: 'agent', pinned: true,
        timestamp: t - 7200, related: ['star-storytelling', 'lunar-calendar-check'],
        keywords: ['図書館', '来館', '案内', '開館', '読み聞かせ'],
        content: demoSkillContent('moon-library-guide', 'library', '月面図書館の案内手順',
          '来館者にはまず星図コーナーを案内し、金曜の夜の読み聞かせ会は 19:00 開始と伝える。\n閉架書庫は司書室で鍵を借りる。') },
      { name: 'star-storytelling', category: 'library', useCount: 4, state: 'active', createdBy: 'agent', pinned: false,
        timestamp: t - 5400, related: ['moon-library-guide', 'stargazing-etiquette'],
        keywords: ['読み聞かせ', '絵本', '星', 'ランタン'],
        content: demoSkillContent('star-storytelling', 'library', '星の絵本の読み聞かせ会',
          '月の石のランタンの下で星の絵本を読む。持ち物は星図と温かいココア。\n読み終えたら星図コーナーへ案内する。') },
      { name: 'lunar-calendar-check', category: 'operations', useCount: 2, state: 'active', createdBy: 'learn', pinned: false,
        timestamp: t - 3600, related: ['moon-library-guide'],
        keywords: ['予定', 'カレンダー', '金曜', '開館', '催し'],
        content: demoSkillContent('lunar-calendar-check', 'operations', '月面の催し予定を確認する',
          '開館予定と週末の催しを月面カレンダーで確認する。金曜の夜は読み聞かせ会がある。') },
      { name: 'stargazing-etiquette', category: 'events', useCount: 1, state: 'active', createdBy: 'agent', pinned: false,
        timestamp: t - 1800, related: ['star-storytelling'],
        keywords: ['観察', '望遠鏡', '天体', '星空'],
        content: demoSkillContent('stargazing-etiquette', 'events', '星空観察会のマナー',
          '望遠鏡は順番にのぞき、天体観察の間はライトを消す。星空の案内は静かに行う。') },
    ],
    memories: [
      { source: 'memory', timestamp: t - 8000,
        content: '月面図書館の開館時間は毎日 10:00〜18:00（月曜休館）。\n金曜の夜は 19:00 から読み聞かせ会を開く。' },
      { source: 'memory', timestamp: t - 8000,
        content: '星空ピクニックの持ち物は、星図・月の石のランタン・温かいココア。' },
      { source: 'memory', timestamp: t - 8000,
        content: '案内ツアーは星図コーナーから始めると館内の移動が少ない。' },
      { source: 'memory', timestamp: t - 8000,
        content: '閉架書庫の鍵は司書室の棚にあり、貸出時は利用者カードを確認する。' },
      { source: 'profile', timestamp: t - 8000,
        content: '利用者は日本語で話し、簡潔な案内を好む。' },
      { source: 'profile', timestamp: t - 8000,
        content: '星の絵本と月面のお菓子が好き。' },
    ],
  };
}

interface DemoLearningCard {
  source: 'memory' | 'profile'; index: number; id: string; title: string; body: string;
  timestamp: number; fingerprint: string;
}

function demoLearningCards(state: DemoLearningState): DemoLearningCard[] {
  return state.memories.map((entry, index) => {
    const fingerprint = demoLearningFingerprint(entry.content);
    return {
      source: entry.source, index, id: `memory:${entry.source}:${index}:${fingerprint}`,
      title: demoMemoryTitle(entry.content), body: entry.content.slice(0, 1200),
      timestamp: entry.timestamp + index, fingerprint,
    };
  });
}

function demoSkillEdges(state: DemoLearningState): { source: string; target: string }[] {
  const present = new Set(state.skills.map((skill) => skill.name));
  const edges: { source: string; target: string }[] = [];
  const seen = new Set<string>();
  for (const skill of state.skills) {
    for (const target of skill.related) {
      if (!present.has(target) || target === skill.name) continue;
      const a = skill.name < target ? skill.name : target;
      const b = skill.name < target ? target : skill.name;
      const key = `${a}\u0000${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: a, target: b });
    }
  }
  return edges;
}

function demoMemorySkillEdges(state: DemoLearningState, cards: DemoLearningCard[]): { source: string; target: string }[] {
  const edges: { source: string; target: string }[] = [];
  for (const card of cards) {
    const text = `${card.title}\n${card.body}`;
    const scored = state.skills
      .map((skill) => ({
        skill,
        score: skill.keywords.reduce((sum, keyword) => sum + (text.includes(keyword) ? 1 : 0), 0)
          + (text.includes(skill.name) ? 6 : 0),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
      .slice(0, 4);
    for (const { skill } of scored) edges.push({ source: card.id, target: skill.name });
  }
  return edges;
}

function locateDemoMemory(state: DemoLearningState, id: string): DemoLearningCard | null {
  const cards = demoLearningCards(state);
  const exact = cards.find((card) => card.id === id);
  if (exact) return exact;
  // Legacy id without fingerprint (`memory:<source>:<index>`) resolves by position, like the server.
  const parts = id.split(':');
  if (parts.length === 3 && parts[0] === 'memory' && (parts[1] === 'memory' || parts[1] === 'profile')) {
    const index = Number(parts[2]);
    const card = Number.isInteger(index) ? cards[index] : undefined;
    if (card && card.source === parts[1]) return card;
  }
  return null;
}

export class DemoBackend {
  readonly runtime = runtime;
  private chats = fixtures();
  private learning = new Map<string, DemoLearningState>();
  private plugins = new Map<string, DemoPluginRow[]>();
  private demoExecution: DemoExecutionState = seedDemoExecution();
  private delegationPaused = false;
  private serial = 0;
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private profileState = new Map<string, ProfileState>();
  private reasoning = new Map<string, string>();
  private scripts = new Map<string, DemoLiveScript>();
  private jobs: JobRecord[] = [];
  private jobRuns = new Map<string, string[]>();
  private inbox: InboxRecord[] = [];
  private kanban: DemoKanbanState = seedKanban();
  dispatch: (event: GatewayEvent) => void = () => {};

  constructor() {
    for (const [name, , description] of bots) {
      this.profileState.set(name, { model, provider, description, metaRev: 0 });
      this.reasoning.set(name, 'medium');
      this.learning.set(name, seedDemoLearning());
      this.plugins.set(name, demoPluginFixtures());
    }
    this.jobs = jobFixtures.map((j) => {
      const run = this.chat(j.runId);
      const last = run.messages.at(-1)?.timestamp ?? run.started_at;
      this.jobRuns.set(j.id, [j.runId]);
      return { id: j.id, profile: j.profile, name: j.name, schedule: j.schedule, prompt: j.prompt, deliver: j.deliver,
        repeat: { ...j.repeat }, enabled: true, state: 'scheduled', last_status: 'ok',
        last_run_at: last, next_run_at: last + 86400 };
    });
    this.inbox = inboxFixtures.map((item) => {
      const run = this.chat(item.session_id);
      return { ...item, delivered_at: run.messages.at(-1)?.timestamp ?? run.started_at };
    });
  }

  get profiles() {
    return bots.map(([name, display_name]) => {
      const state = this.profileState.get(name)!;
      return { name, display_name, description: state.description, path: `demo/profiles/${name}`,
        model: state.model, provider: state.provider, is_default: name === 'default', skill_count: 1, has_avatar: false,
        canonical_session: summary(this.chat('bot-' + name)),
        ...(state.uiMeta ? { ui_meta: state.uiMeta, ui_meta_revisions: { 'hermes-bots': state.metaRev } } : {}) };
    });
  }
  dispose() {
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
    this.scripts.clear();
    this.dispatch = () => {};
  }
  private chat(id: unknown) {
    return this.chats.get(String(id)) ?? unavailable();
  }
  private httpChat(id: string): Conversation {
    const chat = this.chats.get(id);
    if (!chat) throw Object.assign(Error('HTTP 404'), { status: 404 });
    return chat;
  }
  private list(profile: string) {
    return [...this.chats.values()].filter(c => c.profile === profile);
  }
  private liveInfo(c: Conversation) {
    return { session_id: c.id, model: c.model, provider: c.provider, title: c.title,
      reasoning_effort: c.reasoning ?? this.reasoning.get(c.profile) ?? 'medium',
      service_tier: c.serviceTier, fast: c.serviceTier === 'fast' || c.serviceTier === 'ultrafast',
      yolo: c.yolo, approval_mode: 'manual', cwd: c.cwd, project: demoProjectRef(c.cwd),
      revision: c.revision, execution_generation: c.generation };
  }
  private snapshot(c: Conversation): CanonicalSnapshot {
    const live = this.liveInfo(c);
    const info = { desktop_protocol: 'hermes-gateway-v1' as const, title: c.title, model: c.model, provider: c.provider,
      reasoning_effort: live.reasoning_effort, service_tier: live.service_tier, fast: live.fast,
      yolo: live.yolo, approval_mode: live.approval_mode, context_length: 8192, cwd: c.cwd, project: demoProjectRef(c.cwd) };
    return { session_id: c.id, stored_session_id: c.id, subscription_id: 'sub-' + c.id, messages: [...c.messages],
      message_count: c.messages.length, running: !!(c.prompt || c.admission), authority_epoch: 1, replay_epoch: 'demo',
      last_sequence: c.seq, revision: c.revision, execution_generation: c.generation, pending: [], prompts: c.prompt ? [c.prompt] : [],
      info };
  }
  private emit(c: Conversation, event: GatewayEvent) {
    this.dispatch({ session_id: c.id, profile: c.profile, seq: ++c.seq, execution_generation: c.generation,
      admission_id: c.admission || undefined, ...event });
  }
  private finish(c: Conversation, text: string, status: 'complete' | 'interrupted' = 'complete') {
    clearInterval(this.timers.get(c.id));
    this.timers.delete(c.id);
    const script = this.scripts.get(c.id);
    this.scripts.delete(c.id);
    if (script) {
      const tools = script.tools.filter((tool) => tool.started);
      if (script.emittedReasoning || tools.length) {
        appendRow(c, { role: 'assistant', text: '', ...(script.emittedReasoning && { reasoning: script.emittedReasoning }),
          ...(tools.length && { tool_calls: tools.map((tool) => ({ id: tool.id, function: { name: tool.name, arguments: JSON.stringify(tool.args) } })) }) });
        for (const tool of tools) {
          if (!tool.completed) continue;
          appendRow(c, { role: 'tool', tool_call_id: tool.id, name: tool.name, context: tool.label, args: tool.args, text: tool.output,
            ...(tool.failed && { is_error: true, exit_code: tool.exitCode ?? 1 }) });
        }
      }
      appendRow(c, { role: 'assistant', text });
    } else c.append('assistant', text);
    const admission_id = c.admission || undefined;
    c.admission = '';
    this.emit(c, { type: 'session.usage', payload: { provider, context_tokens: 128, context_length: 8192 } });
    this.emit(c, { type: 'message.complete', admission_id, payload: { text, status } });
    this.emit(c, { type: 'sessions.changed' });
  }
  private submit(c: Conversation, text: string, submission: string) {
    if (c.prompt || c.admission) throw Error('進行中の操作が終わってから送信してください');
    c.generation++;
    c.admission = 'turn-' + ++this.serial;
    c.append('user', text, submission);
    if (!c.title) c.title = text.slice(0, 32);
    const parts = ['メッセージを', '受け取りました。', '\n\nこれは', 'オフラインの', 'デモ返信です。', '会話は', 'デモを終了すると', '消えます。'];
    // #168: demo turns stream reasoning + tool activity (one success, one failure), and finish() stores matching rows.
    const stamp = `${c.id}-${c.generation}`;
    const script: DemoLiveScript = {
      reasoning: '月面図書館の案内板と蔵書目録を確認して、返事をまとめます。',
      emittedReasoning: '',
      tools: [
        { id: `${stamp}-read`, name: 'read_file', label: '案内板を確認', args: { path: '月面図書館/案内.md' },
          progress: '案内板を読んでいます', output: '月面図書館は毎週金曜の夜に読み聞かせ会を開いています。' },
        { id: `${stamp}-missing`, name: 'terminal', label: '閉架目録を確認', args: { command: 'cat /moon/library/閉架目録.txt' },
          output: '閉架目録は見つかりませんでした', failed: true, exitCode: 2 },
      ],
    };
    // #182: a plausible live memory update when the user explicitly asks to remember something.
    if (/覚えて|メモして|記憶して|忘れないで|保存して/.test(text)) {
      const memoryArgs = { target: 'memory', operations: [{ action: 'add', content: text.trim().slice(0, 120) }] };
      script.tools.push({
        id: `${stamp}-memory`, name: 'memory', label: 'メモリを更新', args: memoryArgs,
        progress: 'メモリに保存しています',
        output: JSON.stringify({ success: true, done: true, target: 'memory', message: 'Entry added.', entry_count: 5 }),
      });
    }
    this.scripts.set(c.id, script);
    const steps: (() => void)[] = [];
    const half = Math.ceil(script.reasoning.length / 2);
    steps.push(() => {
      const text = script.reasoning.slice(0, half);
      script.emittedReasoning += text;
      this.emit(c, { type: 'reasoning.delta', payload: { text } });
    });
    steps.push(() => this.emit(c, { type: 'thinking.delta', payload: { text: '(•‿•) pondering...' } }));
    steps.push(() => {
      const text = script.reasoning.slice(half);
      script.emittedReasoning += text;
      this.emit(c, { type: 'reasoning.delta', payload: { text } });
    });
    for (const tool of script.tools) {
      const labels = [{ kind: 'tool' as const, app: '', action: '', emoji: '', text: tool.label, name: tool.name }];
      steps.push(() => {
        tool.started = true;
        this.emit(c, { type: 'tool.start', payload: { tool_id: tool.id, name: tool.name, args: tool.args, labels } });
      });
      if (!tool.failed && tool.progress) {
        steps.push(() => this.emit(c, { type: 'tool.progress', payload: { tool_id: tool.id, name: tool.name, message: tool.progress, percent: 50 } }));
      }
      steps.push(() => {
        tool.completed = true;
        this.emit(c, { type: 'tool.complete', payload: { tool_id: tool.id, name: tool.name, result_text: tool.output,
          ...(tool.failed ? { result: { exit_code: tool.exitCode ?? 1, output: tool.output } } : {}) } });
      });
    }
    // Let the admission receipt reach both chat reducers before the first event.
    let step = 0;
    this.timers.set(c.id, setInterval(() => {
      if (!step) {
        this.emit(c, { type: 'session.title', payload: { session_id: c.id, title: c.title } });
        this.emit(c, { type: 'message.start', payload: {} });
      }
      if (step < steps.length) steps[step++]();
      else if (step < steps.length + parts.length) {
        const i = step++ - steps.length;
        this.emit(c, { type: 'message.delta', payload: { text: parts[i] } });
      } else this.finish(c, parts.join(''));
    }, 120));
    return { status: 'started', admission_id: c.admission, execution_generation: c.generation };
  }
  private compress(c: Conversation, data: Record<string, unknown>) {
    const focus = typeof data.focus === 'string' ? data.focus.trim() : '';
    const visible = c.messages.filter(m => m.row_kind !== 'compaction');
    // Keep the newest turn from its last user prompt through the answer (a demo answer turn is 5 rows).
    let keepStart = visible.length;
    for (let i = visible.length - 1; i >= 0; i--) if (visible[i].role === 'user') { keepStart = i; break; }
    if (keepStart === visible.length) keepStart = Math.max(0, visible.length - 2);
    const older = visible.slice(0, keepStart), keep = visible.slice(keepStart);
    if (focus.startsWith('--preview')) {
      return { status: 'preview', lines: [`${older.length} 件の古いメッセージを要約して短くします。`, `直近 ${keep.length} 件はそのまま残ります。`] };
    }
    if (older.length < 2) return { status: 'noop', message_count: visible.length };
    const lastOld = older[older.length - 1];
    const compaction = { row_kind: 'compaction', role: 'user', display_kind: 'hidden', timestamp: now(), display_metadata: undefined,
      row_id: typeof lastOld?.row_id === 'number' ? lastOld.row_id : Math.max(0, ...older.map(m => m.row_id ?? 0)),
      text: `[CONTEXT SUMMARY]: これまでの会話（${older.length} 件）を要約しました。${focus ? ` 焦点: ${focus}` : ''}` };
    c.messages.splice(0, c.messages.length, compaction, ...keep);
    return { status: 'compressed', message_count: c.messages.length,
      summary: { headline: '会話を圧縮しました', token_line: `${older.length} 件のメッセージを要約`, ...(focus ? { note: `焦点: ${focus}` } : {}) } };
  }
  private branch(c: Conversation, data: Record<string, unknown>) {
    const through = Number(data.through_message_id);
    if (!Number.isSafeInteger(through) || through <= 0) throw Error('invalid_params');
    if (!c.messages.some(m => m.row_id === through)) throw Error('invalid_params');
    const copied = c.messages
      .filter(m => typeof m.row_id === 'number' && m.row_id <= through)
      .map(m => ({ ...m }));
    if (!copied.length) throw Error('invalid_params');
    const requested = typeof data.title === 'string' ? data.title.trim() : '';
    const title = requested || (c.title.trim() ? `${c.title.trim()} の分岐` : '分岐したチャット');
    // The route (model/provider/thinking) carries over; session-only Fast and YOLO do not (as on the gateway).
    const child = conversation('demo-branch-' + ++this.serial, title, [], c.profile, false, 0,
      { provider: c.provider, reasoning: c.reasoning });
    child.model = c.model;
    child.started_at = typeof copied[0].timestamp === 'number' ? copied[0].timestamp : now();
    child.messages.splice(0, child.messages.length, ...copied);
    this.chats.set(child.id, child);
    return child;
  }
  private jobRecord(job: JobRecord) {
    return { id: job.id, profile: job.profile, name: job.name, enabled: job.enabled, state: job.state,
      schedule: job.schedule, prompt: job.prompt, deliver: job.deliver, repeat: job.repeat,
      last_status: job.last_status, last_run_at: job.last_run_at, next_run_at: job.next_run_at };
  }
  private scheduleText(schedule: JobSchedule) {
    if (typeof schedule === 'string') return schedule;
    if (schedule.kind === 'interval' && schedule.minutes) return `every ${schedule.minutes}m`;
    if (schedule.kind === 'once') return schedule.display ?? schedule.expr ?? '';
    return schedule.expr ?? schedule.display ?? '';
  }
  private cronRow(job: JobRecord) {
    return { job_id: job.id, profile: job.profile, name: job.name, schedule: this.scheduleText(job.schedule),
      prompt_preview: job.prompt.slice(0, 100), model, provider, repeat: job.repeat, deliver: job.deliver,
      next_run_at: job.next_run_at, last_run_at: job.last_run_at, last_status: job.last_status,
      enabled: job.enabled, state: job.state };
  }
  private jobById(id: string): JobRecord {
    const job = this.jobs.find(j => j.id === id);
    if (!job) throw Object.assign(Error('HTTP 404'), { status: 404 });
    return job;
  }
  private manageCron(p: Record<string, unknown>) {
    const action = String(p.action ?? 'list');
    const profile = typeof p.profile === 'string' ? p.profile : undefined;
    if (action === 'list') {
      const jobs = profile ? this.jobs.filter(j => j.profile === profile) : this.jobs;
      return { success: true, jobs: jobs.map(j => this.cronRow(j)), count: jobs.length, ...(profile ? { scoped: profile } : {}) };
    }
    if (action === 'add') {
      const name = String(p.name ?? '');
      if (!name.trim()) return { success: false, error: 'name required' };
      const jobProfile = profile ?? /^\[bot:([^\]]+)\]/.exec(name)?.[1] ?? 'default';
      const raw = typeof p.schedule === 'string' ? p.schedule.trim() : '';
      const schedule: JobSchedule = /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(raw) ? { kind: 'cron', expr: raw } : raw;
      const job: JobRecord = { id: 'demo-job-' + ++this.serial, profile: jobProfile, name,
        schedule, prompt: String(p.prompt ?? ''), deliver: String(p.deliver ?? 'inbox'),
        repeat: { times: typeof p.repeat === 'number' ? p.repeat : null, completed: 0 },
        enabled: true, state: 'scheduled', last_status: '', last_run_at: 0, next_run_at: now() + 3600 };
      this.jobs.push(job);
      this.jobRuns.set(job.id, []);
      this.dispatch({ type: 'cron.changed', payload: {} });
      return { success: true, job_id: job.id, name: job.name, job: this.cronRow(job), ...(profile ? { scoped: profile } : {}) };
    }
    const job = this.jobs.find(j => j.id === String(p.name ?? '') && (!profile || j.profile === profile));
    if (!job) return { success: false, error: 'job not found' };
    if (action === 'pause') { job.enabled = false; job.state = 'paused'; }
    else if (action === 'resume') { job.enabled = true; job.state = 'scheduled'; }
    else if (action === 'remove') {
      this.jobs = this.jobs.filter(j => j !== job);
      this.jobRuns.delete(job.id);
      this.dispatch({ type: 'cron.changed', payload: {} });
      return { success: true, removed_job: { id: job.id, name: job.name, schedule: this.scheduleText(job.schedule) } };
    } else return { success: false, error: 'unsupported action' };
    this.dispatch({ type: 'cron.changed', payload: {} });
    return { success: true, job_id: job.id, name: job.name, job: this.cronRow(job) };
  }
  private runJob(job: JobRecord) {
    const label = job.name.replace(/^\[bot:[^\]]*\]\s*/, '') || job.name;
    const reply = `デモの実行結果です。「${label}」の内容をまとめました。`;
    const run = conversation('demo-run-' + ++this.serial, job.name, [job.prompt, reply], job.profile, true, 0, { source: 'cron' });
    this.chats.set(run.id, run);
    const ids = this.jobRuns.get(job.id) ?? [];
    ids.unshift(run.id);
    this.jobRuns.set(job.id, ids);
    job.last_run_at = now();
    job.last_status = 'ok';
    job.enabled = true; // Hermes' forced fire resumes a paused job
    job.state = 'scheduled';
    job.next_run_at = job.last_run_at + 86400;
    job.repeat = { ...job.repeat, completed: job.repeat.completed + 1 };
    const delivery = job.deliver.split(',').map(part => part.trim().toLowerCase());
    if (delivery.includes('inbox')) {
      this.inbox.push({ session_id: run.id, job_id: job.id, job_name: job.name, profile: job.profile, unread: true,
        delivered_at: run.messages.at(-1)?.timestamp ?? now() });
    }
    if (delivery.includes('bot-chat')) {
      const canonical = this.chats.get('bot-' + job.profile);
      if (canonical) {
        canonical.append('user', `[Cronjob "${job.name}" output]\n${reply}`);
        this.emit(canonical, { type: 'sessions.changed' });
      }
    }
    this.emit(run, { type: 'sessions.changed' });
    this.dispatch({ type: 'cron.changed', payload: {} });
    return job;
  }
  private inboxRows(profile: string, limit = 200) {
    return this.inbox.filter(i => i.profile === profile).sort((a, b) => b.delivered_at - a.delivered_at).slice(0, limit);
  }
  private inboxEntry(item: InboxRecord) {
    const c = this.chats.get(item.session_id);
    return { session_id: item.session_id, job_id: item.job_id, job_name: item.job_name, delivered_at: item.delivered_at,
      preview: c ? summary(c).preview : '', unread: item.unread, running: false };
  }
  private demoExecutionSession(p: Record<string, unknown>): string | null {
    const sid = typeof p.session_id === 'string' ? p.session_id : '';
    if (!sid || !this.chats.has(sid)) throw Error('not_found');
    return sid === DEMO_EXECUTION_SESSION ? sid : null;
  }
  private demoSubagentRow(s: DemoExecutionSubagent) {
    return {
      subagent_id: s.subagent_id, parent_id: s.parent_id, depth: s.depth, goal: s.goal,
      delegation_id: s.delegation_id, model: s.model, started_at: s.started_at, status: s.status,
      tool_count: s.tool_count, last_tool: s.last_tool, accepting_steer: s.accepting_steer,
      child_session_id: s.child_session_id,
    };
  }
  rpc(method: string, p: Record<string, unknown> = {}): unknown {
    const profile = String(p.profile ?? 'default');
    const chat = () => this.chat(p.session_id);
    switch (method) {
      case 'subagent.list': {
        const sid = this.demoExecutionSession(p);
        if (!sid) return { subagents: [], delegations: [] };
        return { subagents: this.demoExecution.subagents.map(s => this.demoSubagentRow(s)), delegations: [] };
      }
      case 'subagent.tail': {
        const sid = this.demoExecutionSession(p);
        const subagentId = String(p.subagent_id ?? '');
        const sub = sid ? this.demoExecution.subagents.find(s => s.subagent_id === subagentId) : undefined;
        if (!sub || sub.status !== 'running') return { subagent_id: subagentId, available: false, text: '', truncated: false };
        sub.transcript += `\n${DEMO_TAIL_STEPS[sub.steps % DEMO_TAIL_STEPS.length]}`;
        sub.steps += 1;
        return { subagent_id: sub.subagent_id, available: true, text: sub.transcript.slice(-16384),
          truncated: sub.transcript.length > 16384 };
      }
      case 'subagent.steer': {
        const sid = this.demoExecutionSession(p);
        const subagentId = String(p.subagent_id ?? '');
        const value = typeof p.text === 'string' ? p.text.trim() : '';
        if (!value) throw Error('invalid_params');
        const sub = sid ? this.demoExecution.subagents.find(s => s.subagent_id === subagentId) : undefined;
        if (sub && sub.status === 'running' && sub.accepting_steer) {
          sub.transcript += `\n[steer] ${value}`;
          return { status: 'queued', subagent_id: subagentId, text: value };
        }
        return { status: 'rejected', subagent_id: subagentId, text: value };
      }
      case 'subagent.interrupt': {
        const sid = this.demoExecutionSession(p);
        const subagentId = String(p.subagent_id ?? '');
        const index = sid ? this.demoExecution.subagents.findIndex(s => s.subagent_id === subagentId) : -1;
        if (index < 0) return { found: false, subagent_id: subagentId };
        this.demoExecution.subagents.splice(index, 1);
        return { found: true, subagent_id: subagentId };
      }
      case 'process.list': {
        const sid = this.demoExecutionSession(p);
        return { processes: sid ? this.demoExecution.processes.map(row => ({ ...row })) : [] };
      }
      case 'process.kill': {
        const sid = this.demoExecutionSession(p);
        const processId = typeof p.process_id === 'string' ? p.process_id : '';
        const proc = sid ? this.demoExecution.processes.find(row => row.session_id === processId) : undefined;
        if (!proc) return { status: 'not_found', session_id: processId };
        if (proc.status !== 'running') {
          return { status: 'already_exited', session_id: processId, command: proc.command,
            exit_code: proc.exit_code, completion_reason: proc.completion_reason };
        }
        proc.status = 'exited'; proc.exited_at = now(); proc.exit_code = null; proc.completion_reason = 'killed';
        proc.output_tail += '\n[stopped] プロセスを停止しました';
        return { status: 'killed', session_id: processId, command: proc.command, exit_code: null, completion_reason: 'killed' };
      }
      case 'process.stop': {
        const sid = this.demoExecutionSession(p);
        if (!sid) return { killed: 0, delegations: 0 };
        let killed = 0;
        for (const proc of this.demoExecution.processes) {
          if (proc.status !== 'running') continue;
          proc.status = 'exited'; proc.exited_at = now(); proc.exit_code = null; proc.completion_reason = 'stopped';
          killed += 1;
        }
        const delegations = this.demoExecution.subagents.length;
        this.demoExecution.subagents.length = 0;
        return { killed, delegations };
      }
      case 'session.control.read': {
        const sid = this.demoExecutionSession(p);
        return { control: sid ? JSON.parse(JSON.stringify(this.demoExecution.control)) :
          { goal: null, loop: null, heartbeat: null, revision: '', updated_at: 0 } };
      }
      case 'delegation.status':
        return {
          active: this.demoExecution.subagents.filter(s => s.status === 'running').map(s => ({
            subagent_id: s.subagent_id, parent_id: s.parent_id, depth: s.depth, goal: s.goal,
            delegation_id: s.delegation_id, model: s.model, started_at: s.started_at, status: s.status,
            tool_count: s.tool_count, owner_agent_session_id: s.parent_id,
          })),
          paused: this.delegationPaused, max_spawn_depth: 3, max_concurrent_children: 4,
        };
      case 'delegation.pause': {
        const paused = p.paused === undefined ? true : p.paused === true;
        this.delegationPaused = paused;
        return { paused };
      }
      case 'runtime.describe': return runtime;
      case 'projects.list': return { projects: DEMO_PROJECTS, active_id: 'demo-project-library' };
      case 'profiles.list': return { profiles: this.profiles };
      case 'profiles.describe': {
        const name = String(p.name ?? '');
        const state = this.profileState.get(name);
        return { name: p.name, description: state?.description, soul: '',
          model: { default: state?.model ?? model, provider: state?.provider ?? provider },
          skills: [{ name: 'demo-notes', enabled: true }],
          toolsets: [{ name: 'demo-calendar', label: '架空のカレンダー', enabled: true, tool_count: 1 }], mcp_servers: [] };
      }
      case 'profiles.configure': {
        const name = String(p.name ?? profile);
        const state = this.profileState.get(name) ?? unavailable();
        const applied: Record<string, boolean> = {};
        if (typeof p.description === 'string') { state.description = p.description; applied.description = true; }
        if (p.soul !== undefined) applied.soul = true;
        if (typeof p.model === 'string' && typeof p.provider === 'string') {
          state.model = p.model; state.provider = p.provider; applied.model = true;
        }
        if (p.ui_meta && typeof p.ui_meta === 'object' && !Array.isArray(p.ui_meta)) {
          const expected = p.ui_meta_expected_revisions && typeof p.ui_meta_expected_revisions === 'object'
            ? p.ui_meta_expected_revisions as Record<string, unknown> : {};
          const conflicts: Record<string, unknown> = {};
          for (const [key, want] of Object.entries(expected)) {
            const actual = key === 'hermes-bots' ? state.metaRev : 0;
            if (want !== actual) conflicts[key] = { expected: want, actual };
          }
          if (Object.keys(conflicts).length) return { ok: false, applied: { ui_meta_conflicts: conflicts } };
          state.uiMeta = p.ui_meta as Record<string, unknown>;
          state.metaRev += 1;
          applied.ui_meta = true;
        }
        return { ok: true, applied };
      }
      case 'profiles.get_asset': return { data: null };
      case 'session.list': return { sessions: this.list(profile).filter(c => p.include_hidden || !c.hidden).map(summary) };
      case 'session.create': {
        const state = this.profileState.get(profile);
        const c = conversation('demo-new-' + ++this.serial, String(p.title ?? ''), [], profile, !!p.hidden, 0, {
          source: typeof p.source === 'string' ? p.source : 'gui',
          provider: typeof p.provider === 'string' ? p.provider : state?.provider,
        });
        if (state?.model) c.model = state.model;
        if (typeof p.model === 'string' && p.model) c.model = p.model;
        if (typeof p.reasoning === 'string' && p.reasoning) c.reasoning = p.reasoning;
        this.chats.set(c.id, c);
        return this.snapshot(c);
      }
      case 'session.resume': return this.snapshot(chat());
      case 'session.detach': return { ok: true };
      case 'session.transcript': return { session_id: p.session_id, rows: [...chat().messages], next_cursor: null, reset: false };
      case 'session.mutate': {
        const c = chat(), data = (p.payload ?? {}) as Record<string, unknown>;
        switch (p.operation) {
          case 'rename': {
            if (c.hidden && c.source !== 'cron') refuse('canonical_title_locked', { field: 'title' });
            const title = typeof data.title === 'string' ? data.title.trim() : '';
            if (!title) refuse('invalid_params', { field: 'title' });
            if (Array.from(title).length > 100) refuse('invalid_params', { field: 'title', detail: 'Title too long' });
            const duplicate = [...this.chats.values()].find((other) =>
              other.id !== c.id && other.profile === c.profile && other.title.trim() === title);
            if (duplicate) refuse('title_conflict', { field: 'title' });
            c.title = title;
            this.emit(c, { type: 'session.title', payload: { session_id: c.id, title: c.title } });
            break;
          }
          case 'workspace': {
            const target = demoDir(data.cwd);
            if (!target) refuse('invalid_params', { field: 'cwd', detail: 'not a directory' });
            if (c.prompt || c.admission) refuse('session_busy');
            c.cwd = target;
            break;
          }
          case 'archive': c.archived = !!data.archived; break;
          case 'sidebar': c.pinned = !!data.pinned; break;
          case 'model': {
            if (typeof data.model !== 'string' || !data.model.trim()) return unavailable();
            c.model = data.model;
            if (typeof data.provider === 'string' && data.provider) c.provider = data.provider;
            // Like the gateway's ModelPick.reasoning: a thinking level picked with the model commits with it.
            if (typeof data.reasoning === 'string' && data.reasoning) c.reasoning = data.reasoning;
            break;
          }
          case 'reasoning': {
            const effort = data.effort ?? data.reasoning_effort ?? data.value;
            if (typeof effort !== 'string' || !effort) return unavailable();
            c.reasoning = effort;
            break;
          }
          case 'compress': {
            const result = this.compress(c, data);
            if (result.status === 'preview') return { session_id: c.id, operation: 'compress', ...result };
            if (result.status !== 'noop') c.revision++;
            this.emit(c, { type: 'sessions.changed' });
            return { session_id: c.id, operation: 'compress', ...result, revision: c.revision };
          }
          case 'branch': {
            const child = this.branch(c, data);
            this.emit(c, { type: 'sessions.changed' });
            return { session_id: c.id, operation: 'branch', revision: c.revision, branched_session_id: child.id, title: child.title };
          }
          case 'delete':
            if (c.hidden || c.admission || c.prompt) return unavailable();
            this.chats.delete(c.id);
            this.emit(c, { type: 'sessions.changed' });
            return { session_id: c.id, operation: 'delete', revision: c.revision };
          default: return unavailable();
        }
        c.revision++;
        if (p.operation === 'reasoning' || p.operation === 'model' || p.operation === 'workspace') {
          this.emit(c, { type: 'session.info', payload: this.liveInfo(c) });
        }
        this.emit(c, { type: 'sessions.changed' });
        return { ...summary(c), operation: p.operation, revision: c.revision, execution_generation: c.generation };
      }
      case 'prompt.submit': return this.submit(chat(), String(p.text), String(p.submission_id));
      case 'session.interrupt': {
        const c = chat();
        if (!c.admission || c.generation !== p.execution_generation) return unavailable();
        this.finish(c, '返信を停止しました。', 'interrupted');
        return { ok: true };
      }
      case 'session.active_list': return { sessions: this.list(profile).filter(c => c.prompt || c.admission)
        .map(c => ({ ...summary(c), status: c.prompt ? 'waiting' : 'streaming' })) };
      case 'approval.pending': {
        const prompt = chat().prompt;
        return { approvals: prompt ? [{ ...prompt, request_id: prompt.prompt_id }] : [] };
      }
      case 'approval.respond': {
        const c = chat(), prompt = c.prompt;
        if (!prompt || p.prompt_id !== prompt.prompt_id || p.execution_generation !== c.generation)
          return { status: 'already_resolved', prompt_id: p.prompt_id };
        if (p.choice !== 'once' && p.choice !== 'deny') return unavailable();
        c.prompt = null;
        this.emit(c, { type: 'approval.settled', payload: { prompt_id: prompt.prompt_id } });
        this.finish(c, p.choice === 'deny' ? '予定の追加を取りやめました。' : '架空のカレンダーに星見会を追加しました。');
        return { status: 'resolved', prompt_id: p.prompt_id };
      }
      case 'inbox.list': {
        const items = this.inboxRows(profile, Number(p.limit ?? 200));
        return { items: items.map(i => this.inboxEntry(i)), unread_count: items.filter(i => i.unread).length };
      }
      case 'inbox.read': {
        const item = this.inbox.find(i => i.session_id === p.session_id) ?? unavailable();
        item.unread = p.read === false;
        return { session_id: item.session_id, unread: item.unread };
      }
      case 'cron.manage': return this.manageCron(p);
      case 'commands.catalog': return { pairs: [], commands: {} };
      case 'complete.slash': return { items: [] };
      case 'config.get': {
        if (p.key === 'reasoning') {
          const c = typeof p.session_id === 'string' ? this.chats.get(p.session_id) : undefined;
          return { value: c?.reasoning ?? this.reasoning.get(profile) ?? 'medium' };
        }
        if (p.key === 'fast' || p.key === 'service_tier') {
          const c = this.chat(p.session_id);
          return { value: c.serviceTier ?? 'normal' };
        }
        if (p.key === 'yolo') {
          const c = this.chat(p.session_id);
          return { value: c.yolo ? '1' : '0' };
        }
        return unavailable();
      }
      case 'config.set': {
        if (p.key === 'service_tier') {
          if (typeof p.session_id !== 'string' || !p.session_id) return unavailable();
          const c = this.chat(p.session_id);
          const value = p.value === 'fast' || p.value === 'normal' ? p.value : unavailable();
          c.serviceTier = value;
          c.revision++;
          this.emit(c, { type: 'session.info', payload: this.liveInfo(c) });
          this.emit(c, { type: 'sessions.changed' });
          return { key: 'service_tier', value, scope: 'session' };
        }
        if (p.key === 'yolo') {
          if (typeof p.session_id !== 'string' || !p.session_id) return unavailable();
          const c = this.chat(p.session_id);
          const value = p.value === 'on' || p.value === 'off' ? p.value : unavailable();
          c.yolo = value === 'on';
          c.revision++;
          this.emit(c, { type: 'session.info', payload: this.liveInfo(c) });
          this.emit(c, { type: 'sessions.changed' });
          return { key: 'yolo', value: c.yolo ? '1' : '0', scope: 'session' };
        }
        if (p.key !== 'reasoning') return unavailable();
        const value = typeof p.value === 'string' ? p.value : unavailable();
        this.reasoning.set(profile, value);
        if (typeof p.session_id === 'string') {
          const c = this.chat(p.session_id);
          c.reasoning = value;
          c.revision++;
          this.emit(c, { type: 'session.info', payload: this.liveInfo(c) });
          this.emit(c, { type: 'sessions.changed' });
        }
        return { key: 'reasoning', value };
      }
      case 'model.options': {
        const c = typeof p.session_id === 'string' ? this.chat(p.session_id) : undefined;
        const state = this.profileState.get(profile);
        return { model: c?.model ?? state?.model ?? model, provider: c?.provider ?? state?.provider ?? provider, providers: demoLimits() };
      }
      case 'session.context_breakdown': {
        const c = chat(), used = c.messages.length ? 128 : 0;
        const categories = used ? [
          { id: 'system_prompt', label: 'System prompt', tokens: 32 },
          { id: 'tool_definitions', label: 'Tools', tokens: 48 },
          { id: 'memory', label: 'Memory', tokens: 16 },
          { id: 'conversation', label: 'Conversation', tokens: 32 },
        ] : [];
        return { categories, context_max: 8192, context_used: used, estimated_total: used,
          context_estimated: true, context_percent: Math.round(used / 8192 * 100), context_source: 'local_estimate', model: c.model };
      }
      case 'groups.list': return { rooms: [], next_offset: null };
      case 'groups.capabilities': return { seatable_profiles: bots.map(([name]) => name) };
      case 'vault.list': return { items: [{ id: 'demo-login', label: '月面図書館', kind: 'login', identifier: 'demo', backend: 'local' },
        { id: 'demo-address', label: '月面基地', kind: 'address', backend: 'local' }] };
      case 'vault.sources': return { sources: [{ name: 'local', display_name: 'デモ', enabled: true, installed: true, needs_unlock: false, unlocked: true }] };
      case 'connectors.list': return { available: true, connectors: [] };
      case 'plugins.manage': return this.managePlugins(p);
      case 'connectors.catalog': return { connectors: [{ slug: 'demo-calendar', name: '月面カレンダー', description: '架空の予定表', category: 'Demo' }] };
      case 'connectors.accounts': return { accounts: [] };
      case 'connectors.tools': return { connector: p.slug, tools: [], source: 'cache', stale: false, fetched_at: now() };
      case 'connectors.policy.get': return { layers: [], effective: { version: 1, revision: 'demo', mode: 'unrestricted', issued_at_ms: Date.now() } };
      case 'mcp.servers.list': case 'mcp.servers.status': return { servers: [], checked_at: now() };
      case 'display.thumbnail': return { data_url: null };
      case 'display.status': return { profile, profile_key: profile, supported: false, installed: false, running: false,
        missing: [], geometry: '', blocker: DEMO_UNAVAILABLE, lease: { holder: 'agent', epoch: 1, since: 0 } };
      default: return unavailable();
    }
  }

  private cronWrite(route: string, params: URLSearchParams, init?: RequestInit): unknown {
    const match = /^\/api\/cron\/jobs\/([^/]+)(\/trigger|\/cancel)?$/.exec(route);
    if (!match) return unavailable();
    const job = this.jobs.find(j => j.id === decodeURIComponent(match[1]));
    if (!job) throw Object.assign(Error('HTTP 404'), { status: 404 });
    if (match[2] === '/trigger') return this.jobRecord(this.runJob(job));
    if (match[2] === '/cancel') return { cancelled: false };
    const body = init?.body ? JSON.parse(String(init.body)) as { updates?: Record<string, unknown> } : undefined;
    const updates = body?.updates ?? {};
    if (params.get('profile') && job.profile !== params.get('profile')) return unavailable();
    if (typeof updates.name === 'string') job.name = updates.name;
    if (typeof updates.prompt === 'string') job.prompt = updates.prompt;
    if (typeof updates.schedule === 'string') job.schedule = updates.schedule;
    if (typeof updates.deliver === 'string') job.deliver = updates.deliver;
    if (typeof updates.repeat === 'number') job.repeat = { ...job.repeat, times: updates.repeat };
    else if (updates.repeat === null) job.repeat = { ...job.repeat, times: null };
    this.dispatch({ type: 'cron.changed', payload: {} });
    return this.jobRecord(job);
  }

  // ---------------------------------------------------------------- Kanban plugin REST

  private kanbanBoard(slug?: string | null): DemoKanbanBoard {
    const wanted = (slug ?? '').trim() || this.kanban.current;
    const board = this.kanban.boards.find((b) => b.slug === wanted && !b.archived);
    if (!board) throw kanbanHttpError(404);
    return board;
  }

  private kanbanTask(boardSlug: string, taskId: string): DemoKanbanTask {
    const task = this.kanban.tasks.find((t) => t.board === boardSlug && t.id === taskId);
    if (!task) throw kanbanHttpError(404);
    return task;
  }

  private kanbanTaskRow(task: DemoKanbanTask, full = false) {
    const nowSec = now();
    const comments = this.kanban.comments.filter((c) => c.task_id === task.id).length;
    const runs = this.kanban.runs.filter((r) => r.task_id === task.id).sort((a, b) => a.started_at - b.started_at || a.id - b.id);
    const lastRunSummary = [...runs].reverse().find((r) => r.summary !== null)?.summary ?? null;
    const summary = task.latest_summary ?? lastRunSummary;
    const activeRun = runs.find((r) => r.ended_at === null && r.status === 'running') ?? null;
    return {
      id: task.id, title: task.title, body: task.body, assignee: task.assignee, status: task.status,
      priority: task.priority, created_by: task.created_by, created_at: task.created_at,
      started_at: task.started_at, completed_at: task.completed_at,
      workspace_kind: 'scratch', workspace_path: null, claim_lock: null, claim_expires: null, tenant: task.tenant,
      result: task.result, latest_summary: full ? summary : summary ? summary.slice(0, 200) : null,
      current_run_started_at: task.current_run_started_at ?? activeRun?.started_at ?? null,
      age: {
        created_age_seconds: Math.max(0, nowSec - task.created_at),
        started_age_seconds: task.started_at !== null ? Math.max(0, nowSec - task.started_at) : null,
        time_to_complete_seconds: task.completed_at !== null
          ? Math.max(0, task.completed_at - (task.started_at ?? task.created_at)) : null,
      },
      block_kind: task.block_kind, block_reason: task.block_reason, block_recurrences: task.block_recurrences,
      scheduled_until: task.scheduled_until, consecutive_failures: task.consecutive_failures,
      last_failure_error: task.last_failure_error,
      link_counts: { parents: 0, children: 0 }, comment_count: comments, progress: null, goal_mode: false,
    };
  }

  private kanbanAssignees(boardSlug: string) {
    const tasks = this.kanban.tasks.filter((t) => t.board === boardSlug && t.status !== 'archived');
    const names = new Set<string>(bots.map(([name]) => name));
    for (const task of tasks) if (task.assignee) names.add(task.assignee);
    return [...names].sort().map((name) => {
      const counts: Record<string, number> = {};
      for (const task of tasks) {
        if (task.assignee === name) counts[task.status] = (counts[task.status] ?? 0) + 1;
      }
      return { name, on_disk: bots.some(([botName]) => botName === name), counts };
    });
  }

  private kanbanDetail(task: DemoKanbanTask) {
    const comments = this.kanban.comments.filter((c) => c.task_id === task.id)
      .sort((a, b) => a.created_at - b.created_at || a.id - b.id);
    const events = this.kanban.events.filter((e) => e.task_id === task.id)
      .sort((a, b) => a.created_at - b.created_at || a.id - b.id);
    const runs = this.kanban.runs.filter((r) => r.task_id === task.id)
      .sort((a, b) => a.started_at - b.started_at || a.id - b.id);
    return {
      task: this.kanbanTaskRow(task, true),
      comments: comments.map((c) => ({ ...c })),
      events: events.map((e) => ({ ...e })),
      attachments: [],
      links: { parents: [], children: [] },
      link_tasks: [],
      child_results: [],
      runs: runs.map((r) => ({
        id: r.id, task_id: r.task_id, profile: r.profile, step_key: null, status: r.status,
        claim_lock: null, claim_expires: null, worker_pid: null, max_runtime_seconds: r.max_runtime_seconds,
        last_heartbeat_at: null, started_at: r.started_at, ended_at: r.ended_at, outcome: r.outcome,
        summary: r.summary, metadata: null, error: r.error,
      })),
    };
  }

  private kanbanHttp(route: string, method: string, params: URLSearchParams, init?: RequestInit): unknown {
    const base = '/api/plugins/kanban';
    const parseBody = (): Record<string, unknown> => {
      if (!init?.body) return {};
      try {
        const parsed: unknown = JSON.parse(String(init.body));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('bad body');
        return parsed as Record<string, unknown>;
      } catch {
        throw kanbanHttpError(400);
      }
    };

    if (route === `${base}/boards` && method === 'GET') {
      const includeArchived = params.get('include_archived') === 'true';
      const boards = this.kanban.boards.filter((b) => includeArchived || !b.archived).map((board) => {
        const counts: Record<string, number> = {};
        for (const task of this.kanban.tasks) {
          if (task.board === board.slug && task.status !== 'archived') {
            counts[task.status] = (counts[task.status] ?? 0) + 1;
          }
        }
        return {
          slug: board.slug, name: board.name, description: board.description, icon: board.icon, color: board.color,
          archived: board.archived, is_current: board.slug === this.kanban.current, counts,
          total: Object.values(counts).reduce((sum, n) => sum + n, 0),
        };
      });
      return { boards, current: this.kanban.current };
    }

    if (route === `${base}/board` && method === 'GET') {
      const board = this.kanbanBoard(params.get('board'));
      const includeArchived = params.get('include_archived') === 'true';
      const columns = (includeArchived ? KANBAN_DEMO_ALL_COLUMNS : KANBAN_DEMO_COLUMNS).map((name) => {
        const rows = this.kanban.tasks.filter((task) => task.board === board.slug && task.status === name);
        if (name === 'done') {
          rows.sort((a, b) => (b.completed_at ?? 0) - (a.completed_at ?? 0) || b.id.localeCompare(a.id));
        } else {
          rows.sort((a, b) => b.priority - a.priority || a.created_at - b.created_at || a.id.localeCompare(b.id));
        }
        return { name, tasks: rows.map((task) => this.kanbanTaskRow(task)) };
      });
      const latestEventId = this.kanban.events.reduce((max, event) => Math.max(max, event.id), 0);
      return {
        columns,
        tenants: [],
        assignees: this.kanbanAssignees(board.slug).map((entry) => entry.name),
        latest_event_id: latestEventId,
        now: now(),
      };
    }

    if (route === `${base}/assignees` && method === 'GET') {
      const board = this.kanbanBoard(params.get('board'));
      return { assignees: this.kanbanAssignees(board.slug) };
    }

    if (route === `${base}/profiles` && method === 'GET') {
      return {
        profiles: bots.map(([name, , description]) => ({
          name, is_default: name === 'default', model, provider, description,
          description_auto: false, skill_count: 1,
        })),
      };
    }

    if (route === `${base}/tasks` && method === 'POST') {
      const board = this.kanbanBoard(params.get('board'));
      const payload = parseBody();
      const title = typeof payload.title === 'string' ? payload.title.trim() : '';
      if (!title) throw kanbanHttpError(400);
      const idempotencyKey = typeof payload.idempotency_key === 'string' && payload.idempotency_key.trim()
        ? payload.idempotency_key.trim() : null;
      if (idempotencyKey) {
        const existing = this.kanban.tasks.find((task) => task.board === board.slug
          && task.idempotency_key === idempotencyKey && task.status !== 'archived');
        if (existing) return { task: this.kanbanTaskRow(existing) };
      }
      const parents = Array.isArray(payload.parents)
        ? payload.parents.filter((p): p is string => typeof p === 'string' && !!p) : [];
      const parentTasks = parents.map((parentId) => {
        const parent = this.kanban.tasks.find((task) => task.board === board.slug && task.id === parentId);
        if (!parent) throw kanbanHttpError(400);
        return parent;
      });
      const assignee = typeof payload.assignee === 'string' && payload.assignee.trim()
        ? payload.assignee.trim().toLowerCase() : null;
      const priority = typeof payload.priority === 'number' && Number.isFinite(payload.priority)
        ? Math.trunc(payload.priority) : 0;
      const triage = payload.triage === true;
      const status = triage ? 'triage' : parentTasks.some((p) => p.status !== 'done') ? 'todo' : 'ready';
      const createdAt = now();
      const nextTask: DemoKanbanTask = {
        id: `demo-t-${++this.kanban.nextId}`, board: board.slug, title,
        body: typeof payload.body === 'string' ? payload.body : null,
        assignee, status, priority,
        created_by: typeof payload.created_by === 'string' && payload.created_by.trim() ? payload.created_by.trim() : 'demo',
        created_at: createdAt, started_at: null, completed_at: null, scheduled_until: null, result: null,
        latest_summary: null, current_run_started_at: null, block_kind: null, block_reason: null,
        block_recurrences: 0, consecutive_failures: 0, last_failure_error: null,
        idempotency_key: idempotencyKey,
        tenant: typeof payload.tenant === 'string' && payload.tenant.trim() ? payload.tenant.trim() : null,
      };
      this.kanban.tasks.push(nextTask);
      this.kanban.events.push({
        id: ++this.kanban.nextId, task_id: nextTask.id, kind: 'created',
        payload: { status, assignee, priority }, created_at: createdAt, run_id: null,
      });
      return { task: this.kanbanTaskRow(nextTask) };
    }

    const commentsMatch = new RegExp(`^${base}/tasks/([^/]+)/comments$`).exec(route);
    if (commentsMatch && method === 'POST') {
      const board = this.kanbanBoard(params.get('board'));
      const task = this.kanbanTask(board.slug, decodeURIComponent(commentsMatch[1]));
      const payload = parseBody();
      const body = typeof payload.body === 'string' ? payload.body : '';
      if (!body.trim()) throw kanbanHttpError(400);
      const author = typeof payload.author === 'string' && payload.author.trim() ? payload.author.trim() : 'demo';
      this.kanban.comments.push({
        id: ++this.kanban.nextId, task_id: task.id, author, body, created_at: now(),
      });
      return { ok: true };
    }

    const taskMatch = new RegExp(`^${base}/tasks/([^/]+)$`).exec(route);
    if (taskMatch) {
      const taskId = decodeURIComponent(taskMatch[1]);
      const board = this.kanbanBoard(params.get('board'));
      if (method === 'GET') {
        const task = this.kanbanTask(board.slug, taskId);
        return this.kanbanDetail(task);
      }
      if (method === 'DELETE') {
        const task = this.kanbanTask(board.slug, taskId);
        this.kanban.tasks = this.kanban.tasks.filter((item) => item !== task);
        this.kanban.comments = this.kanban.comments.filter((item) => item.task_id !== task.id);
        this.kanban.runs = this.kanban.runs.filter((item) => item.task_id !== task.id);
        this.kanban.events = this.kanban.events.filter((item) => item.task_id !== task.id);
        return { deleted: true, task_id: task.id };
      }
      if (method === 'PATCH') {
        const task = this.kanbanTask(board.slug, taskId);
        const payload = parseBody();
        const nowSec = now();
        if (payload.title !== undefined && payload.title !== null) {
          if (typeof payload.title !== 'string' || !payload.title.trim()) throw kanbanHttpError(400);
        }
        if (typeof payload.assignee === 'string') {
          const next = payload.assignee.trim() ? payload.assignee.trim().toLowerCase() : null;
          if (task.status === 'running' && next !== task.assignee) throw kanbanHttpError(409);
          if (next !== task.assignee) {
            task.assignee = next;
            this.kanban.events.push({
              id: ++this.kanban.nextId, task_id: task.id, kind: 'assigned',
              payload: { assignee: next }, created_at: nowSec, run_id: null,
            });
          }
        }
        if (payload.status !== undefined && payload.status !== null) {
          if (typeof payload.status !== 'string' || !payload.status.trim()) throw kanbanHttpError(400);
          const next = payload.status.trim();
          if (next === 'running') throw kanbanHttpError(400);
          if (!(KANBAN_DEMO_ALL_COLUMNS as readonly string[]).includes(next)) throw kanbanHttpError(400);
          const prev = task.status;
          if (!canSetStatus(prev, next)) throw kanbanHttpError(409);
          if (prev === 'running') {
            // Leaving `running` closes its active run so board rows don't keep showing a live clock.
            const runStatus = next === 'blocked' ? 'blocked'
              : next === 'done' ? 'done'
              : next === 'review' ? 'review'
              : next === 'scheduled' ? 'scheduled' : 'reclaimed';
            const runOutcome = next === 'blocked' ? 'blocked'
              : next === 'done' || next === 'review' ? 'completed'
              : next === 'scheduled' ? 'scheduled' : 'reclaimed';
            const blockReason = typeof payload.block_reason === 'string' && payload.block_reason.trim()
              ? payload.block_reason.trim() : null;
            for (const run of this.kanban.runs) {
              if (run.task_id !== task.id || run.ended_at !== null || run.status !== 'running') continue;
              run.status = runStatus;
              run.outcome = runOutcome;
              run.ended_at = nowSec;
              if (next === 'blocked' && blockReason) run.summary = blockReason;
              else if (next === 'done' && typeof payload.summary === 'string' && payload.summary.trim()) {
                run.summary = payload.summary;
              }
            }
          }
          if (next === 'blocked') {
            task.status = 'blocked';
            task.block_kind = typeof payload.block_kind === 'string' ? payload.block_kind : null;
            task.block_reason = typeof payload.block_reason === 'string'
              ? payload.block_reason : payload.block_reason === null ? null : null;
            task.block_recurrences += 1;
            task.completed_at = null;
            task.current_run_started_at = null;
            if (task.block_reason) task.latest_summary = task.block_reason;
          } else if (next === 'done') {
            task.status = 'done';
            task.completed_at = nowSec;
            task.block_kind = null;
            task.block_reason = null;
            task.current_run_started_at = null;
            if (typeof payload.result === 'string') task.result = payload.result;
            else if (payload.result === null) task.result = null;
            if (typeof payload.summary === 'string') task.latest_summary = payload.summary;
            else if (payload.summary === null) task.latest_summary = null;
            else if (!task.latest_summary && task.result) task.latest_summary = task.result;
          } else {
            task.status = next;
            task.block_kind = null;
            task.block_reason = null;
            task.current_run_started_at = null;
            if (prev === 'done') task.completed_at = null;
            if (next === 'scheduled' && typeof payload.scheduled_until === 'number' && Number.isFinite(payload.scheduled_until)) {
              task.scheduled_until = Math.trunc(payload.scheduled_until);
            }
            if (next === 'review' && typeof payload.summary === 'string') task.latest_summary = payload.summary;
          }
          const kind = next === 'blocked' ? 'blocked' : next === 'done' ? 'completed' : next === 'review' ? 'review_requested' : 'status';
          const eventPayload: Record<string, unknown> = next === 'blocked'
            ? { kind: task.block_kind, reason: task.block_reason, source_status: prev }
            : next === 'done' ? { result: task.result, summary: task.latest_summary }
            : next === 'review' ? { summary: task.latest_summary }
            : { status: next, requested_status: next };
          this.kanban.events.push({
            id: ++this.kanban.nextId, task_id: task.id, kind, payload: eventPayload, created_at: nowSec, run_id: null,
          });
        }
        if (typeof payload.priority === 'number' && Number.isFinite(payload.priority)) {
          task.priority = Math.trunc(payload.priority);
        }
        if (typeof payload.title === 'string') task.title = payload.title.trim();
        if (typeof payload.body === 'string') task.body = payload.body;
        return { task: this.kanbanTaskRow(task) };
      }
    }

    throw kanbanHttpError(404);
  }

  // ---------------------------------------------------------------- Plugins (#184)

  private pluginRow(plugin: DemoPluginRow) {
    return {
      ...plugin,
      servers: plugin.servers.map((server) => ({ ...server })),
      tools: [...plugin.tools],
    };
  }

  private managePlugins(p: Record<string, unknown>): unknown {
    const profile = String(p.profile ?? 'default');
    const action = typeof p.action === 'string' && p.action ? p.action : 'list';
    const plugins = this.plugins.get(profile);
    if (!plugins) {
      throw Object.assign(Error('Unknown profile'), { code: 4064, data: { reason: 'unknown_profile' } });
    }
    if (action === 'list') {
      return {
        plugins: plugins.map((plugin) => this.pluginRow(plugin)),
        user_count: plugins.filter((plugin) => plugin.source !== 'bundled').length,
        bundled_count: plugins.filter((plugin) => plugin.source === 'bundled').length,
      };
    }
    if (action === 'toggle') {
      const rawKey = typeof p.key === 'string' && p.key.trim() ? p.key.trim()
        : typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '';
      if (!rawKey) throw Object.assign(Error('key or name is required'), { code: 4019 });
      const target = plugins.find((plugin) => plugin.key === rawKey || plugin.name === rawKey);
      if (!target) {
        throw Object.assign(Error(`Plugin '${rawKey}' is not installed or bundled.`), {
          code: 5026, data: { reason: 'toggle_failed' },
        });
      }
      const enable = p.enable === true;
      const wasEnabled = target.status === 'enabled';
      const changed = wasEnabled !== enable;
      if (changed) target.status = enable ? 'enabled' : 'disabled';
      return {
        ok: true,
        unchanged: !changed,
        restart_required: !enable && changed,
        gateway_reloaded: enable && changed,
        name: target.key,
        plugin: this.pluginRow(target),
      };
    }
    return unavailable();
  }

  private learningState(profile: string): DemoLearningState {
    const state = this.learning.get(profile);
    if (!state) throw learningHttpError(404, 'Unknown profile');
    return state;
  }

  private learningGraphPayload(state: DemoLearningState) {
    const cards = demoLearningCards(state);
    const skillEdges = demoSkillEdges(state);
    const memoryEdges = demoMemorySkillEdges(state, cards);
    const nodes = [
      ...state.skills.map((skill) => ({
        id: skill.name, label: skill.name, kind: 'skill', timestamp: skill.timestamp,
        category: skill.category, useCount: skill.useCount, state: skill.state,
        createdBy: skill.createdBy, pinned: skill.pinned,
      })),
      ...cards.map((card) => ({
        id: card.id, label: card.title, kind: 'memory', memorySource: card.source,
        timestamp: card.timestamp, category: 'memory', useCount: 0, state: 'active',
        createdBy: 'memory', pinned: false,
      })),
    ];
    const counts = new Map<string, number>();
    for (const skill of state.skills) counts.set(skill.category, (counts.get(skill.category) ?? 0) + 1);
    if (cards.length) counts.set('memory', cards.length);
    const clusters = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([category, count]) => ({ category, count }));
    const linked = new Set(skillEdges.flatMap((edge) => [edge.source, edge.target]));
    return {
      nodes,
      edges: [...skillEdges, ...memoryEdges],
      clusters,
      memory: cards.map((card) => ({
        source: card.source, timestamp: card.timestamp, title: card.title, body: card.body,
        fingerprint: card.fingerprint,
      })),
      stats: {
        nodes: state.skills.length,
        related_edges: skillEdges.length,
        edges_per_node: Math.round((skillEdges.length / (state.skills.length || 1)) * 1000) / 1000,
        linked_nodes: linked.size,
        isolated_pct: state.skills.length
          ? Math.round((1000 * (state.skills.length - linked.size)) / state.skills.length) / 10 : 0,
        categories: clusters.length,
        agent_created: state.skills.filter((skill) => skill.createdBy === 'agent').length,
        used: state.skills.filter((skill) => skill.useCount > 0).length,
        top_categories: clusters.slice(0, 8).map((cluster) => [cluster.category, cluster.count]),
        memory_nodes: cards.length,
        memory_skill_edges: memoryEdges.length,
        learned_skills: state.skills.length,
      },
    };
  }

  private learningHttp(route: string, method: string, params: URLSearchParams, init?: RequestInit): unknown {
    const parseBody = (): Record<string, unknown> => {
      if (!init?.body) return {};
      try {
        const parsed: unknown = JSON.parse(String(init.body));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('bad body');
        return parsed as Record<string, unknown>;
      } catch {
        throw learningHttpError(400, 'Invalid JSON body');
      }
    };
    if (route === '/api/learning/graph') {
      if (method !== 'GET') throw learningHttpError(405, 'Method Not Allowed');
      return this.learningGraphPayload(this.learningState(params.get('profile') ?? 'default'));
    }
    if (route !== '/api/learning/node') throw learningHttpError(404, 'not found');
    if (method === 'GET') {
      const state = this.learningState(params.get('profile') ?? 'default');
      const id = params.get('id') ?? '';
      const skill = state.skills.find((entry) => entry.name === id);
      if (skill) return { ok: true, kind: 'skill', id: skill.name, label: skill.name, content: skill.content };
      const memory = locateDemoMemory(state, id);
      if (memory) {
        const entry = state.memories[memory.index];
        return { ok: true, kind: 'memory', id: memory.id, label: memory.title, content: entry.content };
      }
      if (id.startsWith('memory:')) throw learningHttpError(404, 'memory node id is stale — refresh the graph');
      throw learningHttpError(404, `skill '${id}' not found`);
    }
    if (method !== 'PUT' && method !== 'DELETE') throw learningHttpError(405, 'Method Not Allowed');
    const body = parseBody();
    const bodyProfile = typeof body.profile === 'string' && body.profile ? body.profile : undefined;
    const state = this.learningState(bodyProfile ?? params.get('profile') ?? 'default');
    const id = typeof body.id === 'string' ? body.id : '';
    if (!id) throw learningHttpError(400, 'id is required');
    if (id.startsWith('memory:')) {
      const memory = locateDemoMemory(state, id);
      if (method === 'DELETE') {
        if (!memory) throw learningHttpError(400, 'memory node id is stale — refresh the graph');
        const entry = state.memories[memory.index];
        state.memories.splice(memory.index, 1);
        return { ok: true, message: `deleted memory from ${entry.source === 'memory' ? 'MEMORY.md' : 'USER.md'}` };
      }
      if (!memory) throw learningHttpError(400, 'memory node id is stale — refresh the graph');
      if (typeof body.content !== 'string') throw learningHttpError(400, 'content is required');
      const content = body.content.trim();
      if (!content) throw learningHttpError(400, 'empty memory — use delete to remove it');
      const entry = state.memories[memory.index];
      const updated = state.memories
        .map((item, index) => (item.source === entry.source ? (index === memory.index ? content : item.content) : null))
        .filter((item): item is string => item !== null);
      const total = updated.join('\n§\n').length;
      const limit = DEMO_MEMORY_LIMITS[entry.source];
      if (total > limit) {
        throw learningHttpError(400, `Replacement would put memory at ${total}/${limit} chars. Shorten the new content.`);
      }
      state.memories[memory.index] = { ...entry, content };
      return { ok: true, message: `updated memory in ${entry.source === 'memory' ? 'MEMORY.md' : 'USER.md'}` };
    }
    const at = state.skills.findIndex((entry) => entry.name === id);
    if (at < 0) throw learningHttpError(400, `skill '${id}' not found`);
    const skill = state.skills[at];
    if (method === 'DELETE') {
      if (skill.pinned) {
        throw learningHttpError(400, `'${skill.name}' is pinned — unpin it first (hermes curator unpin ${skill.name})`);
      }
      state.skills.splice(at, 1);
      return { ok: true, message: `archived '${skill.name}' — restore with: hermes curator restore ${skill.name}` };
    }
    if (typeof body.content !== 'string') throw learningHttpError(400, 'content is required');
    if (!body.content.trim()) throw learningHttpError(400, 'Skill content cannot be empty.');
    skill.content = body.content;
    return { ok: true, message: `updated '${skill.name}'` };
  }

  http(path: string, init?: RequestInit): Response {
    const method = (init?.method ?? 'GET').toUpperCase();
    const [route, query] = path.split('?'), params = new URLSearchParams(query);
    const profile = params.get('profile') ?? 'default';
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
    if (route === '/api/plugins/kanban' || route.startsWith('/api/plugins/kanban/')) {
      return json(this.kanbanHttp(route, method, params, init));
    }
    if (route === '/api/learning/graph' || route === '/api/learning/node') {
      return json(this.learningHttp(route, method, params, init));
    }
    if (method === 'PUT' && route === '/api/config') {
      const body = init?.body ? JSON.parse(String(init.body)) as { config?: { agent?: { reasoning_effort?: unknown } } } : undefined;
      const raw = body?.config?.agent?.reasoning_effort;
      if (typeof raw === 'string' || typeof raw === 'boolean') this.reasoning.set(profile, String(raw));
      return json({ ok: true });
    }
    if (method !== 'GET' && /^\/api\/cron\/jobs\//.test(route)) return json(this.cronWrite(route, params, init));
    if (method !== 'GET') return unavailable();
    switch (route) {
      case '/api/sessions': {
        const offset = Number(params.get('offset') ?? 0), limit = Number(params.get('limit') ?? 50);
        const excluded = (params.get('exclude_sources') ?? '').split(',').map(s => s.trim()).filter(Boolean);
        const archivedOnly = params.get('archived') === 'only';
        const rows = this.list(profile)
          .filter(c => !c.hidden && c.archived === archivedOnly && !excluded.includes(c.source))
          .map(summary).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.last_active - a.last_active);
        return json({ sessions: rows.slice(offset, offset + limit), total: rows.length });
      }
      case '/api/sessions/search': {
        const q = (params.get('q') ?? '').trim().toLowerCase();
        const limit = Number(params.get('limit') ?? 100);
        if (!q) return json({ results: [] });
        const excluded = (params.get('exclude_sources') ?? '').split(',').map(s => s.trim()).filter(Boolean);
        const results = this.list(profile).filter(c => !excluded.includes(c.source)).flatMap(c => {
          const body = c.messages.find(m => m.row_kind !== 'compaction' && String(m.text ?? '').toLowerCase().includes(q))?.text;
          if (!body && !c.title.toLowerCase().includes(q)) return [];
          return [{ ...summary(c), ...(body ? { snippet: body } : {}) }];
        }).sort((a, b) => b.last_active - a.last_active).slice(0, limit);
        return json({ results });
      }
      case '/api/cron/jobs': return json(profile === 'all' ? this.jobs.map(j => this.jobRecord(j))
        : this.jobs.filter(j => j.profile === profile).map(j => this.jobRecord(j)));
      case '/api/cron/delivery-targets': return json({ targets: [] });
      case '/api/config': return json({ agent: { reasoning_effort: this.reasoning.get(profile) ?? 'medium' } });
      case '/api/analytics/usage': {
        const rawDays = params.get('days');
        const days = rawDays === null ? 30 : Number(rawDays);
        if (!Number.isInteger(days) || days < 1 || days > 365) throw Object.assign(Error('HTTP 422'), { status: 422 });
        return json(demoUsageAnalytics(profile || 'default', days));
      }
      case '/api/env': return json({});
      case '/api/providers/oauth': return json({ providers: [] });
    }
    const cron = /^\/api\/cron\/jobs\/([^/]+)$/.exec(route);
    if (cron) return json(this.jobRecord(this.jobById(decodeURIComponent(cron[1]))));
    const runs = /^\/api\/cron\/jobs\/([^/]+)\/runs$/.exec(route);
    if (runs) {
      const job = this.jobById(decodeURIComponent(runs[1]));
      const ids = this.jobRuns.get(job.id) ?? [];
      return json(ids.map(id => {
        const c = this.chat(id);
        return { ...summary(c), profile: c.profile, ended_at: c.messages.at(-1)?.timestamp ?? c.started_at,
          is_active: false, scheduler_owned: false };
      }));
    }
    const one = /^\/api\/sessions\/([^/]+)$/.exec(route);
    if (one) return json(summary(this.httpChat(decodeURIComponent(one[1]))));
    const match = /^\/api\/sessions\/([^/]+)\/(.+)$/.exec(route);
    if (match) {
      const c = this.httpChat(decodeURIComponent(match[1]));
      switch (match[2]) {
        case 'mutation-snapshot': return json(summary(c));
        case 'messages/around': return json({ messages: c.messages.map(m => ({ ...m, id: m.row_id })) });
        case 'timeline': return json({
          entries: c.messages.filter(m => m.role === 'user' && m.row_kind !== 'compaction').map(m => ({ ...m, preview: m.text })),
          pagination: { has_more: false, next_cursor: null },
        });
      }
    }
    return unavailable();
  }
}
