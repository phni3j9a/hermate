// One disposable gateway per visit. No native modules, storage or transport fallback.
import type { GatewayEvent } from '../vendor/json-rpc-gateway';
import type { CanonicalSnapshot } from '../vendor/gateway-contract.generated';
import { DemoConfigLogs } from './config-logs';
import { DemoPlugins } from './plugins';
import { DemoGroups } from './groups';
import { DemoKanban } from './kanban';
import {
  bots, conversation, fixtures, inboxFixtures, jobFixtures, memoryFixtures, model, now, provider, runtime,
  souls as soulFixtures, type Conversation, type DemoLearningSkillFixture,
} from './data';
import { memoryCharCount, parseMemoryNodeId, sliceMemoryChars } from '../../features/memory/memory-logic';

export const DEMO_UNAVAILABLE = 'デモモードでは利用できません';
const unavailable = (): never => { throw Error(DEMO_UNAVAILABLE); };
const refusal = (reason: string): never => { throw Object.assign(Error(reason), { data: { reason } }); };
const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const summary = (c: Conversation) => ({
  id: c.id, resolved_id: c.id, session_id: c.id, title: c.title, model: c.model, source: c.source,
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

const skillFailure = (status: number, detail: string) => Object.assign(Error(`HTTP ${status}`), { status, detail });
const SKILL_FRONTMATTER_END = /\n---\s*\n/;
/** A small subset of tools/skill_manager_tool.py's frontmatter checks, enough to exercise the editor's errors. */
function demoSkillFrontmatter(content: string): { fields: Record<string, string> } | string {
  const text = content.replace(/^\ufeff/, '');
  if (!text.trim()) return 'Content cannot be empty.';
  if (!text.startsWith('---')) return 'SKILL.md must start with YAML frontmatter (---). See existing skills for format.';
  const end = SKILL_FRONTMATTER_END.exec(text.slice(3));
  if (!end) return "SKILL.md frontmatter is not closed. Ensure you have a closing '---' line.";
  const block = text.slice(3, 3 + end.index);
  const body = text.slice(3 + end.index + end[0].length);
  if (!block.trim()) return 'Frontmatter must be a YAML mapping (key: value pairs).';
  const fields: Record<string, string> = {};
  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\s/.test(line)) continue;
    const match = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line);
    if (!match) return 'Frontmatter must be a YAML mapping (key: value pairs).';
    let value = match[2].trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'")))) value = value.slice(1, -1);
    fields[match[1]] = value;
  }
  if (!('name' in fields)) return "Frontmatter must include 'name' field.";
  if (!('description' in fields)) return "Frontmatter must include 'description' field.";
  if (fields.description.length > 1024) return 'Description exceeds 1024 characters.';
  if (!body.trim()) return 'SKILL.md must have content after the frontmatter (instructions, procedures, etc.).';
  return { fields };
}
function demoSkillError(content: string, before?: string): string | null {
  const parsed = demoSkillFrontmatter(content);
  if (typeof parsed === 'string') return parsed;
  if (content.length > 100_000) {
    return `SKILL.md content is ${content.length.toLocaleString('en-US')} characters (limit: 100,000). Consider splitting into a smaller SKILL.md with supporting files in references/ or templates/.`;
  }
  if (parsed.fields.description.length > 60) {
    const previous = before === undefined ? undefined : demoSkillFrontmatter(before);
    const previousDesc = previous && typeof previous !== 'string' ? previous.fields.description : undefined;
    if (parsed.fields.description !== previousDesc) {
      return `Description is ${parsed.fields.description.length} chars; a skill description must fit the 60-char skill index (one sentence, trigger first, ends with a period, without repeating the category name). The index clips anything longer. Move detail into the skill body.`;
    }
  }
  return null;
}

// ---------------------------------------------------------------- Memory & learning demo state (#199)

interface DemoMemoryState {
  memory: string[];
  profile: string[];
  /** File mtimes (epoch seconds): `agent/learning_graph.py _memory_cards` dates every entry as
   *  file mtime + chunk index; a write/delete rewrites the file, bumping its mtime to now. */
  memoryMtime: number;
  profileMtime: number;
  skills: DemoLearningSkillFixture[];
}

interface DemoLearningCard {
  source: 'memory' | 'profile';
  /** Global index in the combined MEMORY.md + USER.md card list. */
  index: number;
  localIndex: number;
  id: string;
  title: string;
  body: string;
  content: string;
  fingerprint: string;
  timestamp: number;
}

const DEMO_MEMORY_DELIMITER = '\n§\n';
const DEMO_MEMORY_PREVIEW = 1200;
const learningHttpError = (status: number, detail: string) =>
  Object.assign(Error(`HTTP ${status}`), { status, detail });
const demoCompareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const demoFormatInt = (n: number): string => String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export type DemoGraphEdge = { source: string; target: string };

/** `agent/learning_graph.py _tokenize`: lowercase ASCII alphanumerics, keeping tokens of 3+ chars. */
export function tokenizeLikeServer(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length >= 3));
}

/**
 * `agent/learning_graph.py _memory_skill_edges`: per memory card, score every skill by
 * name-substring bonus 6 plus overlapping name tokens (the skill name is tokenized, not
 * the text); keep score > 0, sort by (-score, name) with plain code-unit order, top 4.
 * `text` is the card's `title\nbody` (body already sliced to 1,200 code points like the
 * server's `chunk[:1200]`).
 */
export function memorySkillEdges(
  cards: readonly { id: string; title: string; body: string }[],
  skills: readonly { name: string }[],
): DemoGraphEdge[] {
  const edges: DemoGraphEdge[] = [];
  const skillMeta = skills.map((skill) => ({
    name: skill.name,
    tokens: tokenizeLikeServer(skill.name),
    nameLower: skill.name.toLowerCase(),
  }));
  for (const card of cards) {
    const text = `${card.title}\n${card.body}`.toLowerCase();
    const textTokens = tokenizeLikeServer(text);
    const scored = skillMeta
      .map((skill) => {
        let overlap = 0;
        for (const token of skill.tokens) if (textTokens.has(token)) overlap++;
        const score = (text.includes(skill.nameLower) ? 6 : 0) + overlap;
        return { name: skill.name, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || demoCompareIds(a.name, b.name))
      .slice(0, 4);
    for (const { name } of scored) edges.push({ source: card.id, target: name });
  }
  return edges;
}

/**
 * `agent/learning_graph.py build_edges`: undirected declared related_skills links where
 * both endpoints exist (target != self), deduped as sorted name pairs in first-seen order.
 */
export function buildSkillEdges(skills: readonly Pick<DemoLearningSkillFixture, 'name' | 'related'>[]): DemoGraphEdge[] {
  const present = new Set(skills.map((skill) => skill.name));
  const seen = new Set<string>();
  const edges: DemoGraphEdge[] = [];
  for (const skill of skills) {
    for (const target of skill.related) {
      if (!present.has(target) || target === skill.name) continue;
      const a = demoCompareIds(skill.name, target) <= 0 ? skill.name : target;
      const b = a === skill.name ? target : skill.name;
      const key = `${a}\u0000${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: a, target: b });
    }
  }
  return edges;
}

/** Demo-only 12-hex content fingerprint (stands in for the server's sha256[:12] memory id part). */
function demoMemoryFingerprint(content: string): string {
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  const text = content.trim();
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 12);
}

function demoMemoryFirstLine(content: string): string {
  return content.trim().split(/\r?\n/)[0]?.trim().replace(/^[#\s]+/, '').trim() ?? '';
}

function demoMemoryTitle(content: string): string {
  const first = demoMemoryFirstLine(content);
  return memoryCharCount(first) > 80 ? `${sliceMemoryChars(first, 80)}…` : first;
}

function demoLearningCards(state: DemoMemoryState): DemoLearningCard[] {
  const entries = [
    ...state.memory.map((content, localIndex) => ({ source: 'memory' as const, localIndex, content })),
    ...state.profile.map((content, localIndex) => ({ source: 'profile' as const, localIndex, content })),
  ];
  return entries.map((entry, index) => {
    const content = entry.content.trim();
    const fingerprint = demoMemoryFingerprint(content);
    const mtime = entry.source === 'memory' ? state.memoryMtime : state.profileMtime;
    return {
      source: entry.source,
      index,
      localIndex: entry.localIndex,
      id: `memory:${entry.source}:${index}:${fingerprint}`,
      title: demoMemoryTitle(content),
      body: sliceMemoryChars(content, DEMO_MEMORY_PREVIEW),
      content,
      fingerprint,
      timestamp: mtime + entry.localIndex,
    };
  });
}

/**
 * Resolve a memory node id like the server's `agent/learning_mutations.py _locate_memory`:
 * a fingerprinted id names the entry by source + text fingerprint (its index may have
 * shifted after an earlier delete/edit); a legacy id without a fingerprint resolves by
 * the global card index within its source.
 */
function locateDemoMemory(state: DemoMemoryState, id: string): DemoLearningCard | null {
  const parsed = parseMemoryNodeId(id);
  if (!parsed) return null;
  const cards = demoLearningCards(state);
  if (parsed.fingerprint) {
    return cards.find((card) => card.source === parsed.source && card.fingerprint === parsed.fingerprint) ?? null;
  }
  return cards.find((card) => card.source === parsed.source && card.index === parsed.index) ?? null;
}

function demoLimits() {
  const at = Date.now(), reset = (minutes: number) => new Date(at + minutes * 60000).toISOString();
  const session = { label: 'Session', used_percent: 61, resets_at: reset(130) };
  const weekly = { label: 'Weekly', used_percent: 43, resets_at: reset(4740) };
  return [
    { name: 'Moon Demo', slug: provider, authenticated: true, is_current: true, models: [model, 'Luna Plus'],
      usage: { windows: [session, weekly] } },
    { name: 'Anthropic Demo', slug: 'anthropic-demo', authenticated: true, models: ['Opus', 'Sonnet'],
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

// ---------------------------------------------------------------- Server System demo (#291)

export type DemoSystemScenario = 'available' | 'managed' | 'refused' | 'failed' | 'rollback';

const DEMO_VERSION = 'v1.1.2', DEMO_TARGET = 'v1.1.3', DEMO_ROLLBACK = 'v1.1.1';
const DEMO_UPDATE_WAIT_MS = 8_000, DEMO_UPDATE_RUN_MS = 11_000;
const DEMO_GATEWAY_ACTION_MS = 900, DEMO_GATEWAY_RECOVER_MS = 2_500;
const DEMO_COMMITS = [
  { sha: 'a1b2c3d', summary: '月面基地の観測メモを改善', author: 'Luna', at: 1_760_000_000 },
  { sha: '9f8e7d6', summary: 'Gateway の再起動待ちを安定化', author: 'Luna', at: 1_759_996_400 },
];
interface DemoUpdateRun {
  actionId: string; pid: number; startedAt: number; finishedAt: number | null;
  outcome: 'success' | 'failed' | 'interrupted' | null; fail: boolean; preVersion: string; target: string;
}
interface DemoGatewayRun { pid: number; startedAt: number; completedAt: number | null }
const httpError = (status: number, detail: string) => Object.assign(Error(`HTTP ${status}`), { status, detail });

export class DemoBackend {
  readonly runtime = runtime;
  private chats = fixtures();
  private serial = 0;
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private roster = [...bots];
  private profileState = new Map<string, ProfileState>();
  private readonly configLogs: DemoConfigLogs;
  private serviceTiers = new Map<string, 'normal' | 'fast'>();
  private jobs: JobRecord[] = [];
  private jobRuns = new Map<string, string[]>();
  private inbox: InboxRecord[] = [];
  private soulDocs = new Map<string, string>(Object.entries(soulFixtures));
  private memoryState = new Map<string, DemoMemoryState>();
  private disabledSkills = new Map<string, Set<string>>();
  private readonly kanban = new DemoKanban({ profiles: () => this.profiles });
  private systemScenario: DemoSystemScenario = 'available';
  private systemClockOffsetMs = 0;
  private installedVersion = DEMO_VERSION;
  private updateRun: DemoUpdateRun | null = null;
  private updateSerial = 0;
  private gatewayRun: DemoGatewayRun | null = null;
  private gatewaySerial = 0;
  private gatewayUpdatedAt = new Date().toISOString();
  private readonly groups: DemoGroups;
  private readonly plugins = new DemoPlugins((name) => this.profileState.has(name));
  dispatch: (event: GatewayEvent) => void = () => {};

  constructor() {
    for (const [name, , description] of bots) {
      this.profileState.set(name, { model, provider, description, metaRev: 0 });
      const memory = memoryFixtures[name];
      const memoryEntries = memory?.memory ?? [];
      const profileEntries = memory?.profile ?? [];
      const builtAt = now();
      this.memoryState.set(name, {
        memory: [...memoryEntries],
        profile: [...profileEntries],
        memoryMtime: builtAt - (memory?.memoryAge ?? 2 * 86_400),
        profileMtime: builtAt - (memory?.profileAge ?? 7 * 86_400),
        skills: (memory?.skills ?? []).map((skill) => ({
          ...skill, related: [...skill.related],
        })),
      });
    }
    this.configLogs = new DemoConfigLogs(
      [...this.profileState.entries()].map(([name, state]) => ({ name, model: state.model })),
      (profile) => this.demoModelOptions(profile),
    );
    this.groups = new DemoGroups({
      profiles: () => this.roster.map(([name, display_name]) => ({ name, display_name })),
      emit: (event) => this.dispatch(event),
    });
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
    return this.roster.map(([name, display_name]) => {
      const state = this.profileState.get(name)!;
      return { name, display_name, description: state.description, path: `demo/profiles/${name}`,
        model: state.model, provider: state.provider, is_default: name === 'default',
        skill_count: this.memoryState.get(name)?.skills.length ?? 0, has_avatar: false,
        canonical_session: summary(this.chat('bot-' + name)),
        ...(state.uiMeta ? { ui_meta: state.uiMeta, ui_meta_revisions: { 'hermes-bots': state.metaRev } } : {}) };
    });
  }
  dispose() {
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
    this.groups.dispose();
    this.dispatch = () => {};
  }

  /** Demo-only: choose the update outcome the System screen exercises (available by default). */
  setDemoSystemScenario(scenario: DemoSystemScenario) { this.systemScenario = scenario; }
  /** Demo-only clock advance so tests can step update/gateway progress without real timers. */
  advanceDemoSystem(ms: number) { if (Number.isFinite(ms) && ms > 0) this.systemClockOffsetMs += ms; }

  private demoNow() { return Date.now() + this.systemClockOffsetMs; }
  private syncGateway() {
    const run = this.gatewayRun;
    if (!run || run.completedAt !== null || this.demoNow() - run.startedAt < DEMO_GATEWAY_RECOVER_MS) return;
    run.completedAt = run.startedAt + DEMO_GATEWAY_RECOVER_MS;
    const at = new Date(run.completedAt).toISOString();
    this.gatewayUpdatedAt = at === this.gatewayUpdatedAt ? new Date(run.completedAt + 1).toISOString() : at;
  }
  private syncUpdate() {
    const run = this.updateRun;
    if (!run || run.finishedAt !== null || this.demoNow() - run.startedAt < DEMO_UPDATE_RUN_MS) return;
    run.finishedAt = run.startedAt + DEMO_UPDATE_RUN_MS;
    run.outcome = run.fail ? 'failed' : 'success';
    if (run.outcome === 'success') this.installedVersion = run.target;
  }
  private demoReceipt(run: DemoUpdateRun) {
    const iso = (ms: number | null) => ms === null ? null : new Date(ms).toISOString();
    const success = run.outcome === 'success';
    const summary = {
      outcome: run.outcome ?? 'running', started_at: iso(run.startedAt), finished_at: iso(run.finishedAt),
      action_id: run.actionId, pre_sha: null, post_sha: null, post_version: success ? run.target : null,
      fleet_states: [], followups: [], user_action: null,
    };
    return {
      summary,
      receipt: { ...summary, schema: 1, kind: 'update', pid: run.pid, argv: ['hermes', 'update'],
        pre_update: { version: run.preVersion }, post_update: success ? { version: run.target } : {},
        steps: [], skips: [], fleet: [], update_id: `demo-${run.actionId}`, correlation_id: null },
    };
  }
  private demoUpdateCheck() {
    const current = this.installedVersion;
    const base = {
      install_method: 'git', current_version: current, behind: 2 as number | null, update_available: true, can_apply: true,
      channel_selectable: true, update_command: 'hermes update', message: null as string | null,
    };
    if (this.systemScenario === 'managed') return {
      install_method: 'docker', current_version: current, behind: null, update_available: false, can_apply: false,
      update_command: 'docker compose pull', message: 'コンテナの管理元で更新してください。',
    };
    if (current === DEMO_TARGET) return { ...base, behind: 0, update_available: false, source_version: current, message: "You're on the latest version." };
    if (this.systemScenario === 'rollback') {
      if (current === DEMO_ROLLBACK) return { ...base, behind: 0, update_available: false, source_version: current, message: "You're on the latest version." };
      return { ...base, behind: 1, rollback_to: DEMO_ROLLBACK, source_version: DEMO_ROLLBACK, ahead_of_release: true,
        message: `This build is newer than the stable release. Updating moves it back to ${DEMO_ROLLBACK}.`, commits: DEMO_COMMITS.slice(0, 1) };
    }
    return { ...base, source_version: DEMO_TARGET, channel: 'stable', branch: 'main', ahead_of_release: false, commits: DEMO_COMMITS };
  }
  private demoActiveWork() {
    return [{ kind: 'chat', session_key: 'agent:default:local:dm:demo-work', session_id: 'demo-work-session', profile: 'default',
      title: '月面図書館の案内', model, current_tool: null, elapsed_s: 42, waiting_for_user: false, pid: 4242, job_id: null, work_id: 'demo-work-1' }];
  }
  private demoUpdateStatus() {
    this.syncUpdate();
    const run = this.updateRun;
    if (!run) return { name: 'hermes-update', running: false, exit_code: null, pid: null, lines: [],
      waiting_for_idle: false, can_cancel: false, cancelling: false, cancelled: false, wait_remaining_s: null };
    const elapsed = this.demoNow() - run.startedAt, running = run.finishedAt === null;
    const waiting = running && elapsed < DEMO_UPDATE_WAIT_MS;
    const remaining = waiting ? Math.max(1, Math.ceil((DEMO_UPDATE_WAIT_MS - elapsed) / 1000)) : null;
    const started = `=== hermes-update started ${run.actionId} ===`;
    const lines = waiting ? [started, '⏳ Waiting for in-flight turns to finish…']
      : running ? [started, '→ Applying update']
      : run.outcome === 'success' ? [started, '✓ Code updated!', '✓ Gateway restarted']
      : run.outcome === 'failed' ? [started, '✗ Update failed (demo).'] : [started, '✕ Update cancelled before modifying files.'];
    return {
      name: 'hermes-update', running, exit_code: running ? null : run.outcome === 'failed' ? 1 : 0, pid: run.pid, lines,
      action_id: run.actionId, waiting_for_idle: waiting, can_cancel: waiting, cancelling: false,
      cancelled: run.outcome === 'interrupted', wait_remaining_s: remaining,
      active_work: waiting ? this.demoActiveWork() : [], receipt: this.demoReceipt(run).summary,
    };
  }
  private demoStartUpdate() {
    if (this.systemScenario === 'refused' || this.systemScenario === 'managed') return { ok: false, pid: null, name: 'hermes-update', error: 'update_not_in_place',
      message: 'この環境ではアプリから更新できません。サーバー上で hermes update を実行してください。', update_command: 'hermes update' };
    this.syncUpdate();
    if (this.updateRun && this.updateRun.finishedAt === null) return {
      ok: true, pid: this.updateRun.pid, name: 'hermes-update', already_running: true, action_id: this.updateRun.actionId };
    const serial = ++this.updateSerial, actionId = serial.toString(16).padStart(32, '0');
    const target = this.systemScenario === 'rollback' ? DEMO_ROLLBACK : DEMO_TARGET;
    this.updateRun = { actionId, pid: 5200 + serial, startedAt: this.demoNow(), finishedAt: null, outcome: null,
      fail: this.systemScenario === 'failed', preVersion: this.installedVersion, target };
    return { ok: true, pid: this.updateRun.pid, name: 'hermes-update', action_id: actionId };
  }
  private demoCancelUpdate(init?: RequestInit) {
    let actionId = '';
    try {
      const parsed = init?.body ? JSON.parse(String(init.body)) : null;
      if (parsed && typeof parsed === 'object' && typeof (parsed as { action_id?: unknown }).action_id === 'string') actionId = (parsed as { action_id: string }).action_id;
    } catch { /* ignore malformed body */ }
    this.syncUpdate();
    const run = this.updateRun;
    if (!run || run.finishedAt !== null) throw httpError(409, 'No running update to cancel.');
    if (actionId && actionId !== run.actionId) throw httpError(409, 'Update action is no longer current.');
    if (this.demoNow() - run.startedAt >= DEMO_UPDATE_WAIT_MS) throw httpError(409, 'Update has already begun modifying files and can no longer be cancelled safely.');
    run.finishedAt = this.demoNow(); run.outcome = 'interrupted';
    return { ok: true, cancelled: true, pending_exit: false };
  }
  private demoSystemStats() {
    return {
      os: 'Linux', os_release: '6.8.0-demo', os_version: '#1 SMP DEMO', platform: 'Linux (moon-base)', arch: 'x86_64',
      hostname: 'moon-base', python_version: '3.12.3', python_impl: 'CPython', hermes_version: this.installedVersion.replace(/^v/, ''),
      cpu_count: 6, psutil: true, memory: { total: 34_359_738_368, available: 21_474_836_480, used: 12_884_901_888, percent: 37.5 },
      disk: { total: 274_877_906_944, used: 96_636_764_160, free: 178_241_142_784, percent: 35.2 },
      cpu_percent: 12.5, load_avg: [0.42, 0.31, 0.28], uptime_seconds: 3 * 86_400 + Math.floor(this.systemClockOffsetMs / 1000),
      process: { pid: 4100, rss: 187_695_104, create_time: Math.floor(this.demoNow() / 1000) - 3 * 86_400, num_threads: 14 },
    };
  }
  private demoServerStatus() {
    this.syncUpdate();
    this.syncGateway();
    const run = this.gatewayRun, elapsed = run ? this.demoNow() - run.startedAt : Number.POSITIVE_INFINITY;
    const restarting = !!run && elapsed < DEMO_GATEWAY_RECOVER_MS;
    const gatewayRunning = !restarting || elapsed >= DEMO_GATEWAY_ACTION_MS;
    const gatewayState = !restarting ? 'running' : gatewayRunning ? 'starting' : 'stopped';
    const healthy = gatewayRunning && gatewayState === 'running';
    return {
      version: this.installedVersion, release_date: '2026-09-24', can_update_hermes: true,
      gateway_running: gatewayRunning, gateway_state: gatewayState,
      gateway_platforms: { local: { state: healthy ? 'connected' : 'disconnected', configured: true } },
      gateway_updated_at: this.gatewayUpdatedAt, gateway_heartbeat_stale_s: null,
      gateway_shared_with: healthy ? this.roster.map(([name]) => name) : null,
      active_agents: healthy ? 1 : 0, active_sessions: healthy ? 1 : 0, gateway_busy: healthy, gateway_drainable: healthy,
      restart_drain_timeout: 30, auth_required: true, auth_providers: ['password'], auth_flows: ['cookie', 'native_pkce'],
      profiles: this.roster.map(([name]) => name), gateway_mode: 'multiplex', isolated_profile: null,
      overall: healthy ? 'ok' : 'degraded',
      components: {
        gateway: { status: healthy ? 'ok' : 'degraded', state: gatewayState },
        dashboard: { status: 'ok', recent_unhandled_errors: 0, last_error_at: null, selftest: 'ok' },
        storage: { status: 'ok' }, platforms: { status: healthy ? 'ok' : 'degraded', configured: 1, connected: healthy ? 1 : 0 },
      },
      memory: { pressure: 'ok', gateway_rss_mb: 179 }, disk: { pressure: 'ok', total_mb: 262_144 },
    };
  }
  private demoGatewayStatus() {
    this.syncGateway();
    const run = this.gatewayRun;
    if (!run) return { name: 'gateway-restart', running: false, exit_code: null, pid: null, lines: [] };
    const done = this.demoNow() - run.startedAt >= DEMO_GATEWAY_ACTION_MS;
    return { name: 'gateway-restart', running: !done, exit_code: done ? 0 : null, pid: run.pid,
      lines: done ? ['=== gateway-restart started ===', '✓ Gateway restart handed off'] : ['=== gateway-restart started ===', '→ Restarting gateway…'] };
  }
  private demoRestartGateway(params: URLSearchParams) {
    const requested = params.get('profile');
    if (requested && requested !== 'default' && !this.profileState.has(requested)) throw httpError(404, `Profile '${requested}' not found`);
    this.syncGateway();
    const active = this.gatewayRun;
    if (active && active.completedAt === null && this.demoNow() - active.startedAt < DEMO_GATEWAY_RECOVER_MS) return { ok: true, pid: active.pid, name: 'gateway-restart' };
    const pid = 6100 + (++this.gatewaySerial);
    this.gatewayRun = { pid, startedAt: this.demoNow(), completedAt: null };
    return { ok: true, pid, name: 'gateway-restart' };
  }
  private systemHttp(route: string, method: string, params: URLSearchParams, init?: RequestInit): unknown {
    const only = (wanted: string) => { if (method !== wanted) throw httpError(405, 'Method Not Allowed'); };
    switch (route) {
      case '/api/status': only('GET'); return this.demoServerStatus();
      case '/api/system/stats': only('GET'); return this.demoSystemStats();
      case '/api/profiles/active': only('GET'); return { active: 'default', current: 'default' };
      case '/api/hermes/update/check': only('GET'); return this.demoUpdateCheck();
      case '/api/hermes/update/active-work': only('GET'); { const work = this.demoActiveWork(); return { active_work: work, count: work.length }; }
      case '/api/hermes/update': only('POST'); return this.demoStartUpdate();
      case '/api/hermes/update/cancel': only('POST'); return this.demoCancelUpdate(init);
      case '/api/hermes/update/receipt': only('GET'); {
        this.syncUpdate();
        if (!this.updateRun) throw httpError(404, 'No update receipt found (no `hermes update` run recorded).');
        return this.demoReceipt(this.updateRun);
      }
      case '/api/actions/hermes-update/status': only('GET'); return this.demoUpdateStatus();
      case '/api/gateway/restart': only('POST'); return this.demoRestartGateway(params);
      case '/api/actions/gateway-restart/status': only('GET'); return this.demoGatewayStatus();
      default: return undefined;
    }
  }

  private demoModelOptions(profile: string): string[] {
    const state = this.profileState.get(profile);
    const base = state?.provider === 'anthropic-demo' ? ['Sonnet'] : ['Luna Mini', 'Luna Plus'];
    return state && !base.includes(state.model) ? [...base, state.model] : [...base];
  }
  private syncModelFromConfig(profile: string) {
    const value = this.configLogs.effective(profile).model;
    if (typeof value !== 'string' || !value.trim()) return;
    const state = this.profileState.get(profile);
    if (state) state.model = value;
  }
  private profileReasoning(profile: string): string {
    const agent = this.configLogs.effective(profile).agent;
    const value = isObjectRecord(agent) ? agent.reasoning_effort : undefined;
    return typeof value === 'string' ? value : 'medium';
  }
  private configLogsHttp(route: string, method: string, params: URLSearchParams, init?: RequestInit): unknown {
    if (!route.startsWith('/api/config') && route !== '/api/logs') return undefined;
    const only = (wanted: string) => { if (method !== wanted) throw httpError(405, 'Method Not Allowed'); };
    const profileFor = () => {
      const requested = params.get('profile') ?? 'default';
      if (!this.profileState.has(requested)) throw httpError(404, `Profile '${requested}' not found`);
      return requested;
    };
    const jsonBody = () => {
      try { return init?.body ? JSON.parse(String(init.body)) as unknown : null; }
      catch { throw httpError(400, 'Invalid JSON body'); }
    };
    switch (route) {
      case '/api/config/schema': only('GET'); return this.configLogs.schema(profileFor());
      case '/api/config/issues': only('GET'); return { issues: this.configLogs.issues(profileFor()) };
      case '/api/config/raw': {
        if (method === 'GET') return this.configLogs.raw(profileFor());
        if (method === 'PUT') {
          const profile = profileFor();
          const body = jsonBody();
          if (!body || typeof body !== 'object' || Array.isArray(body)
            || typeof (body as { yaml_text?: unknown }).yaml_text !== 'string') {
            throw httpError(400, 'yaml_text must be a string');
          }
          this.configLogs.replaceRaw(profile, (body as { yaml_text: string }).yaml_text);
          this.syncModelFromConfig(profile);
          return { ok: true };
        }
        throw httpError(405, 'Method Not Allowed');
      }
      case '/api/config': {
        if (method === 'GET') {
          const profile = profileFor();
          return params.get('include_defaults') === 'false'
            ? this.configLogs.explicit(profile) : this.configLogs.effective(profile);
        }
        if (method === 'PUT') {
          const profile = profileFor();
          const body = jsonBody();
          const rec = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
          if (!rec || !rec.config || typeof rec.config !== 'object' || Array.isArray(rec.config)) {
            throw httpError(400, 'config must be a mapping');
          }
          this.configLogs.applyPatch(profile, rec.config as Record<string, unknown>);
          this.syncModelFromConfig(profile);
          return { ok: true };
        }
        throw httpError(405, 'Method Not Allowed');
      }
      case '/api/logs': {
        only('GET');
        const profile = profileFor();
        const file = params.get('file') ?? 'agent';
        if (file !== 'agent' && file !== 'gateway') throw httpError(400, `Unknown log file: ${file}`);
        const linesRaw = params.get('lines');
        let lines = 100;
        if (linesRaw !== null && linesRaw !== '') {
          if (!/^\d+$/.test(linesRaw)) throw httpError(400, 'lines must be an integer');
          lines = Number(linesRaw);
        }
        lines = Math.max(0, Math.min(500, lines));
        const level = params.get('level') ?? 'ALL';
        const component = params.get('component');
        if (component && component.toLowerCase() !== 'all') throw httpError(400, `Unknown component: ${component}`);
        const search = params.get('search') || undefined;
        return { file, lines: this.configLogs.logs(profile, file, lines, level, search) };
      }
      default: return undefined;
    }
  }

  private chat(id: unknown) {
    return this.chats.get(String(id)) ?? unavailable();
  }
  /** Demo route support: every demo model offers fast except Sonnet (the mock's non-supporting example). */
  private fastOptions(c: Conversation) {
    const effective = c.id === 'bot-' + c.profile ? this.profileState.get(c.profile)?.model : c.model;
    return effective === 'Sonnet' ? [] : ['normal', 'fast', 'auto', 'cold'];
  }
  private httpChat(id: string): Conversation {
    const chat = this.chats.get(id);
    if (!chat) throw Object.assign(Error('HTTP 404'), { status: 404 });
    return chat;
  }
  private list(profile: string) {
    return [...this.chats.values()].filter(c => c.profile === profile);
  }
  private snapshot(c: Conversation): CanonicalSnapshot {
    return { session_id: c.id, stored_session_id: c.id, subscription_id: 'sub-' + c.id, messages: [...c.messages],
      message_count: c.messages.length, running: !!(c.prompt || c.admission), authority_epoch: 1, replay_epoch: 'demo',
      last_sequence: c.seq, revision: c.revision, execution_generation: c.generation, pending: [], prompts: c.prompt ? [c.prompt] : [],
      info: { desktop_protocol: 'hermes-gateway-v1', title: c.title, model: c.model, provider: c.provider,
        reasoning_effort: c.reasoning ?? this.profileReasoning(c.profile), context_length: 8192 } };
  }
  private emit(c: Conversation, event: GatewayEvent) {
    this.dispatch({ session_id: c.id, profile: c.profile, seq: ++c.seq, execution_generation: c.generation,
      admission_id: c.admission || undefined, ...event });
  }
  private finish(c: Conversation, text: string, status: 'complete' | 'interrupted' = 'complete') {
    clearInterval(this.timers.get(c.id));
    this.timers.delete(c.id);
    c.append('assistant', text);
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
    // Let the admission receipt reach both chat reducers before the first event.
    let i = 0;
    this.timers.set(c.id, setInterval(() => {
      if (!i) {
        this.emit(c, { type: 'session.title', payload: { session_id: c.id, title: c.title } });
        this.emit(c, { type: 'message.start', payload: {} });
      }
      if (i < parts.length) this.emit(c, { type: 'message.delta', payload: { text: parts[i++] } });
      else this.finish(c, parts.join(''));
    }, 120));
    return { status: 'started', admission_id: c.admission, execution_generation: c.generation };
  }
  private compress(c: Conversation, data: Record<string, unknown>) {
    const focus = typeof data.focus === 'string' ? data.focus.trim() : '';
    const visible = c.messages.filter(m => m.row_kind !== 'compaction');
    if (focus.startsWith('--preview')) {
      const removed = Math.max(0, visible.length - 2);
      return { status: 'preview', lines: [`${removed} 件の古いメッセージを要約して短くします。`, `直近 ${Math.min(2, visible.length)} 件はそのまま残ります。`] };
    }
    if (visible.length < 4) return { status: 'noop', message_count: visible.length };
    const older = visible.slice(0, -2), keep = visible.slice(-2);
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
  rpc(method: string, p: Record<string, unknown> = {}): unknown {
    const profile = String(p.profile ?? 'default');
    const chat = () => this.chat(p.session_id);
    switch (method) {
      case 'runtime.describe': return runtime;
      case 'profiles.list': return { profiles: this.profiles };
      case 'profiles.create': {
        const name = String(p.name ?? '').trim();
        if (p.clone_from) return unavailable();
        if (!name || this.profileState.has(name)) return refusal('invalid_params');
        const description = String(p.description ?? '');
        this.roster.push([name, name, description]);
        this.profileState.set(name, { model, provider, description, metaRev: 0 });
        this.configLogs.ensure(name, model);
        this.memoryState.set(name, { memory: [], profile: [], memoryMtime: now(), profileMtime: now(), skills: [] });
        if (typeof p.soul === 'string' && p.soul) this.soulDocs.set(name, p.soul);
        const chat = conversation('bot-' + name, name, [], name, true);
        this.chats.set(chat.id, chat);
        return { ok: true, name };
      }
      case 'profiles.describe': {
        const name = String(p.name ?? '');
        const state = this.profileState.get(name);
        const skills = this.memoryState.get(name)?.skills ?? [];
        return { name: p.name, description: state?.description, soul: this.soulDocs.get(name) ?? '',
          model: { default: state?.model ?? model, provider: state?.provider ?? provider },
          skills: skills.map((skill) => ({
            name: skill.name, enabled: !this.disabledSkills.get(name)?.has(skill.name) })),
          toolsets: [{ name: 'demo-calendar', label: '架空のカレンダー', enabled: true, tool_count: 1 }], mcp_servers: [] };
      }
      case 'profiles.configure': {
        const name = String(p.name ?? profile);
        const state = this.profileState.get(name) ?? unavailable();
        const applied: Record<string, boolean> = {};
        if (typeof p.description === 'string') { state.description = p.description; applied.description = true; }
        if (Array.isArray(p.disabled_skills)) {
          this.disabledSkills.set(name, new Set(p.disabled_skills.filter((s): s is string => typeof s === 'string')));
          applied.skills = true;
        }
        if (typeof p.soul === 'string') this.soulDocs.set(name, p.soul);
        if (p.soul !== undefined) applied.soul = true;
        if (typeof p.model === 'string' && typeof p.provider === 'string') {
          state.model = p.model; state.provider = p.provider; applied.model = true;
          this.configLogs.setPath(name, 'model', p.model);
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
          case 'rename':
            c.title = String(data.title ?? '');
            this.emit(c, { type: 'session.title', payload: { session_id: c.id, title: c.title } });
            break;
          case 'archive': c.archived = !!data.archived; break;
          case 'sidebar': c.pinned = !!data.pinned; break;
          case 'model': {
            if (typeof data.model !== 'string' || !data.model.trim()) return unavailable();
            c.model = data.model;
            if (typeof data.provider === 'string' && data.provider) c.provider = data.provider;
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
        if (p.key === 'approvals.mode' || p.key === 'approval_mode') {
          const approvals = this.configLogs.effective(profile).approvals;
          return { value: isObjectRecord(approvals) ? approvals.mode ?? 'smart' : 'smart' };
        }
        if (p.key === 'service_tier') {
          if (typeof p.session_id !== 'string' || !p.session_id) return refusal('invalid_params');
          const c = this.chat(p.session_id);
          return { value: this.serviceTiers.get(c.id) ?? 'normal', options: this.fastOptions(c) };
        }
        if (p.key !== 'reasoning') return unavailable();
        const c = typeof p.session_id === 'string' ? this.chats.get(p.session_id) : undefined;
        return { value: c?.reasoning ?? this.profileReasoning(profile) };
      }
      case 'config.set': {
        if (p.key === 'approvals.mode' || p.key === 'approval_mode') {
          const raw = typeof p.value === 'string' ? p.value.trim().toLowerCase() : '';
          if (raw !== 'manual' && raw !== 'smart' && raw !== 'off') return refusal('invalid_params');
          this.configLogs.setPath(profile, 'approvals.mode', raw);
          return { key: 'approvals.mode', value: raw };
        }
        if (p.key === 'fast') {
          if (typeof p.session_id !== 'string' || !p.session_id) return refusal('invalid_params');
          const c = this.chat(p.session_id);
          const word = typeof p.value === 'string' ? p.value.trim().toLowerCase() : '';
          if (word !== 'fast' && word !== 'normal') return refusal('invalid_params');
          if (word === 'fast' && !this.fastOptions(c).includes('fast')) return refusal('fast_unavailable');
          this.serviceTiers.set(c.id, word);
          return { key: 'fast', value: word };
        }
        if (p.key !== 'reasoning') return unavailable();
        const value = typeof p.value === 'string' ? p.value : unavailable();
        this.configLogs.setPath(profile, 'agent.reasoning_effort', value);
        if (typeof p.session_id === 'string') {
          const c = this.chat(p.session_id);
          c.reasoning = value;
          c.revision++;
          this.emit(c, { type: 'session.info', payload: { session_id: c.id, model: c.model, provider: c.provider,
            reasoning_effort: value, revision: c.revision, execution_generation: c.generation } });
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
        return { categories: [], context_max: 8192, context_used: used, estimated_total: used,
          context_estimated: true, context_percent: Math.round(used / 8192 * 100), context_source: 'local_estimate', model: c.model };
      }
      case 'groups.capabilities':
      case 'groups.list':
      case 'groups.state':
      case 'groups.log':
      case 'groups.create':
      case 'groups.members.update':
      case 'groups.context':
      case 'groups.rename':
      case 'groups.disband':
      case 'groups.send':
      case 'groups.stop':
        return this.groups.rpc(method, p);
      case 'vault.list': return { items: [{ id: 'demo-login', label: '月面図書館', kind: 'login', identifier: 'demo', backend: 'local' },
        { id: 'demo-address', label: '月面基地', kind: 'address', backend: 'local' }] };
      case 'vault.sources': return { sources: [{ name: 'local', display_name: 'デモ', enabled: true, installed: true, needs_unlock: false, unlocked: true }] };
      case 'connectors.list': return { available: true, connectors: [
        { connector: 'demo-calendar', enabled: true, connected: true, connection_status: 'active', status_reason: null, gateway_disabled_tools: [] },
        { connector: 'demo-notes', enabled: true, connected: true, connection_status: 'expired', status_reason: 'サインインの期限が切れています', gateway_disabled_tools: [] },
      ] };
      case 'connectors.catalog': return { connectors: [
        { slug: 'demo-calendar', name: '月面カレンダー', description: '架空の予定表', category: '予定' },
        { slug: 'demo-notes', name: '月面ノート', description: '架空の観測ノート', category: '書類' },
        { slug: 'demo-mail', name: '月面メール', description: '架空の連絡先', category: '連絡' },
      ] };
      case 'connectors.accounts': {
        const at = new Date(now() * 1000).toISOString();
        return { accounts: [
          { connection_id: 'demo-calendar-1', connector: 'demo-calendar', status: 'active', label: '月面図書館', alias: 'library', active: true,
            created_at: at, updated_at: at },
          { connection_id: 'demo-notes-1', connector: 'demo-notes', status: 'expired', status_reason: 'サインインの期限が切れています', label: '観測ノート', alias: 'observations', active: true,
            created_at: at, updated_at: at },
        ] };
      }
      case 'connectors.tools': return { connector: p.slug, tools: [], source: 'cache', stale: false, fetched_at: now() };
      case 'connectors.policy.get': return { layers: [], effective: { version: 1, revision: 'demo', mode: 'unrestricted', issued_at_ms: Date.now() } };
      case 'mcp.servers.list': case 'mcp.servers.status': return { servers: [], checked_at: now() };
      case 'display.thumbnail': return { data_url: null };
      case 'display.status': return { profile, profile_key: profile, supported: false, installed: false, running: false,
        missing: [], geometry: '', blocker: DEMO_UNAVAILABLE, lease: { holder: 'agent', epoch: 1, since: 0 } };
      case 'plugins.manage': return this.plugins.manage(p);
      case 'plugins.catalog.lookup': return this.plugins.lookup(p);
      default: return unavailable();
    }
  }

  private learningState(profile: string): DemoMemoryState {
    const state = this.memoryState.get(profile);
    if (!state) throw learningHttpError(404, `Profile '${profile}' does not exist.`);
    return state;
  }

  private findDemoSkill(state: DemoMemoryState, name: string) {
    const relative = (skill: DemoLearningSkillFixture) => (skill.category ? `${skill.category}/${skill.name}` : skill.name);
    return state.skills.find((entry) => relative(entry) === name)
      ?? state.skills.find((entry) => entry.name === name);
  }

  /** Directory path for a demo skill; mirrors `GET /api/skills`'s `path` and the SKILL.md response location. */
  private demoSkillDirectory(profile: string, state: DemoMemoryState, skill: DemoLearningSkillFixture): string {
    const duplicate = state.skills.filter((entry) => entry.name === skill.name).length > 1;
    const relative = duplicate && skill.category ? `${skill.category}/${skill.name}` : skill.name;
    return `demo/profiles/${profile}/skills/${relative}`;
  }

  /** `GET /api/skills?profile=`: declared name when unique, relative path for a same-named duplicate. */
  private skillCatalog(profile: string) {
    const state = this.learningState(profile);
    const disabled = this.disabledSkills.get(profile);
    return state.skills.map((skill) => {
      const name = this.demoSkillDirectory(profile, state, skill).slice(`demo/profiles/${profile}/skills/`.length);
      const description = /^description:\s*(.*)$/m.exec(skill.content)?.[1]?.trim() ?? '';
      return {
        name, description, category: skill.category || null,
        path: this.demoSkillDirectory(profile, state, skill),
        enabled: !disabled?.has(skill.name) && !disabled?.has(name),
        provenance: 'agent', locked: false,
      };
    });
  }

  private learningGraphPayload(state: DemoMemoryState) {
    const cards = demoLearningCards(state);
    const skillEdges = buildSkillEdges(state.skills);
    const memoryEdges = memorySkillEdges(cards, state.skills);
    const counts = new Map<string, number>();
    for (const skill of state.skills) counts.set(skill.category, (counts.get(skill.category) ?? 0) + 1);
    if (cards.length) counts.set('memory', cards.length);
    const clusters = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || demoCompareIds(a[0], b[0]))
      .map(([category, count]) => ({ category, count }));
    const linked = new Set(skillEdges.flatMap((edge) => [edge.source, edge.target]));
    const skillCategoryCounts = new Map<string, number>();
    for (const skill of state.skills) skillCategoryCounts.set(skill.category, (skillCategoryCounts.get(skill.category) ?? 0) + 1);
    const topCategories = [...skillCategoryCounts.entries()]
      .sort((a, b) => b[1] - a[1] || demoCompareIds(a[0], b[0]))
      .slice(0, 8)
      .map(([category, count]) => [category, count]);
    const timestamp = now();
    return {
      nodes: [
        ...state.skills.map((skill) => ({
          id: skill.name, label: skill.name, kind: 'skill', timestamp: timestamp - (skill.age ?? 3600),
          category: skill.category, useCount: skill.useCount ?? 0, state: skill.state ?? 'active',
          createdBy: skill.createdBy === undefined ? 'agent' : skill.createdBy, pinned: skill.pinned ?? false,
        })),
        ...cards.map((card) => ({
          id: card.id, label: card.title, kind: 'memory', memorySource: card.source,
          timestamp: card.timestamp, category: 'memory', useCount: 0, state: 'active', createdBy: 'memory', pinned: false,
        })),
      ],
      edges: [...skillEdges, ...memoryEdges],
      clusters,
      memory: cards.map((card) => ({
        source: card.source, timestamp: card.timestamp, title: card.title, body: card.body, fingerprint: card.fingerprint,
      })),
      stats: {
        nodes: state.skills.length,
        related_edges: skillEdges.length,
        edges_per_node: Math.round((skillEdges.length / (state.skills.length || 1)) * 1000) / 1000,
        linked_nodes: linked.size,
        isolated_pct: state.skills.length
          ? Math.round((1000 * (state.skills.length - linked.size)) / state.skills.length) / 10 : 0,
        categories: skillCategoryCounts.size,
        agent_created: state.skills.filter((skill) => skill.createdBy === 'agent').length,
        used: state.skills.filter((skill) => (skill.useCount ?? 0) > 0).length,
        top_categories: topCategories,
        memory_nodes: cards.length,
        memory_skill_edges: memoryEdges.length,
        learned_skills: state.skills.length,
      },
    };
  }

  private learningHttp(route: string, method: string, params: URLSearchParams, init?: RequestInit): unknown {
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
      if (id.startsWith('memory:')) {
        const parsed = parseMemoryNodeId(id);
        if (!parsed) throw learningHttpError(404, `bad memory node id: '${id}'`);
        const card = locateDemoMemory(state, id);
        if (!card) throw learningHttpError(404, 'memory node id is stale — refresh the graph');
        return { ok: true, kind: 'memory', id, label: demoMemoryFirstLine(card.content).slice(0, 80), content: card.content };
      }
      throw learningHttpError(404, `skill '${id}' not found`);
    }
    if (method !== 'PUT' && method !== 'DELETE') throw learningHttpError(405, 'Method Not Allowed');
    let body: Record<string, unknown> = {};
    if (init?.body) {
      try {
        const parsed: unknown = JSON.parse(String(init.body));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('bad body');
        body = parsed as Record<string, unknown>;
      } catch {
        throw learningHttpError(400, 'Invalid JSON body');
      }
    }
    const bodyProfile = typeof body.profile === 'string' && body.profile ? body.profile : undefined;
    const targetProfile = bodyProfile ?? params.get('profile') ?? 'default';
    const state = this.learningState(targetProfile);
    const id = typeof body.id === 'string' ? body.id : '';
    if (!id) throw learningHttpError(400, 'id is required');
    if (method === 'DELETE') {
      if (id.startsWith('memory:')) {
        const parsed = parseMemoryNodeId(id);
        if (!parsed) throw learningHttpError(400, `bad memory node id: '${id}'`);
        const card = locateDemoMemory(state, id);
        if (!card) throw learningHttpError(400, 'memory node id is stale — refresh the graph');
        // Mirror MemoryStore._mutate: entries are de-duplicated/stripped on every mutation,
        // then the selected text is removed (later card indices/fingerprints shift).
        const entries = [...new Set(state[card.source].map((entry) => entry.trim()).filter(Boolean))];
        const at = entries.indexOf(card.content);
        if (at < 0) throw learningHttpError(400, 'memory node id is stale — refresh the graph');
        entries.splice(at, 1);
        state[card.source] = entries;
        if (card.source === 'memory') state.memoryMtime = now(); else state.profileMtime = now();
        return { ok: true, message: `deleted memory from ${card.source === 'memory' ? 'MEMORY.md' : 'USER.md'}` };
      }
      const skillIndex = state.skills.findIndex((entry) => entry.name === id);
      if (skillIndex < 0) throw learningHttpError(400, `skill '${id}' not found`);
      const skill = state.skills[skillIndex]!;
      if (skill.pinned) {
        throw learningHttpError(400, `'${id}' is pinned — unpin it first (hermes curator unpin ${id})`);
      }
      // Server `archive_skill` moves the skill dir into skills/.archive (excluded from the
      // graph scan), so the skill and every edge touching it vanish from the next graph.
      state.skills.splice(skillIndex, 1);
      return { ok: true, message: `archived '${id}' — restore with: hermes curator restore ${id}` };
    }
    if (id.startsWith('memory:')) {
      const parsed = parseMemoryNodeId(id);
      if (!parsed) throw learningHttpError(400, `bad memory node id: '${id}'`);
      const card = locateDemoMemory(state, id);
      if (!card) throw learningHttpError(400, 'memory node id is stale — refresh the graph');
      if (typeof body.content !== 'string') throw learningHttpError(400, 'content is required');
      const content = body.content.replace(/\r\n?/g, '\n').trim();
      if (!content) throw learningHttpError(400, 'empty memory — use delete to remove it');
      // Mirror MemoryStore._mutate: stored entries are stripped, de-duplicated before the
      // edit (so indices can shift like the server), then the selected text is replaced.
      const entries = [...new Set(state[card.source].map((entry) => entry.trim()).filter(Boolean))];
      const at = entries.indexOf(card.content);
      if (at < 0) throw learningHttpError(400, 'memory node id is stale — refresh the graph');
      entries[at] = content;
      const total = memoryCharCount(entries.join(DEMO_MEMORY_DELIMITER));
      const limit = this.configLogs.memoryLimit(targetProfile, card.source);
      if (total > limit) {
        throw learningHttpError(400,
          `Replacement would put memory at ${demoFormatInt(total)}/${demoFormatInt(limit)} chars. Shorten the new content.`);
      }
      state[card.source] = entries;
      if (card.source === 'memory') state.memoryMtime = now(); else state.profileMtime = now();
      return { ok: true, message: `updated memory in ${card.source === 'memory' ? 'MEMORY.md' : 'USER.md'}` };
    }
    const skill = state.skills.find((entry) => entry.name === id);
    if (!skill) throw learningHttpError(400, `skill '${id}' not found`);
    if (typeof body.content !== 'string') throw learningHttpError(400, 'content is required');
    if (!body.content.trim()) throw learningHttpError(400, 'Content cannot be empty.');
    skill.content = body.content;
    return { ok: true, message: `updated '${skill.name}'` };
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

  http(path: string, init?: RequestInit): Response | Promise<Response> {
    const method = (init?.method ?? 'GET').toUpperCase();
    const [route, query] = path.split('?'), params = new URLSearchParams(query);
    const profile = params.get('profile') ?? 'default';
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
    if (route.startsWith('/api/plugins/kanban/')) return this.kanban.http(route, method, params, init);
    const system = this.systemHttp(route, method, params, init);
    if (system !== undefined) return json(system);
    const configLogs = this.configLogsHttp(route, method, params, init);
    if (configLogs !== undefined) return json(configLogs);
    if (method !== 'GET' && /^\/api\/cron\/jobs\//.test(route)) return json(this.cronWrite(route, params, init));
    if (route === '/api/skills') {
      if (method === 'GET') return json(this.skillCatalog(profile));
      if (method === 'POST') {
        let body: unknown;
        try { body = init?.body ? JSON.parse(String(init.body)) : null; } catch { body = null; }
        const rec = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
        const name = typeof rec?.name === 'string' ? rec.name.trim() : '';
        const content = typeof rec?.content === 'string' ? rec.content : null;
        if (!name || content === null) throw skillFailure(400, 'name and content must be strings.');
        const bodyProfile = typeof rec?.profile === 'string' && rec.profile ? rec.profile : undefined;
        const targetProfile = bodyProfile ?? profile;
        const state = this.learningState(targetProfile);
        if (state.skills.some((skill) => skill.name === name)) {
          throw skillFailure(400, `Skill '${name}' already exists.`);
        }
        const error = demoSkillError(content);
        if (error) throw skillFailure(400, error);
        const category = typeof rec?.category === 'string' ? rec.category.trim() : '';
        state.skills.push({
          name, category, content, related: [], age: 0, useCount: 0, state: 'active', createdBy: 'agent',
        });
        return json({ success: true, message: `Skill '${name}' created.` });
      }
      throw Object.assign(Error('HTTP 405'), { status: 405 });
    }
    if (route === '/api/skills/content') {
      if (method === 'PUT') {
        let body: unknown;
        try { body = init?.body ? JSON.parse(String(init.body)) : null; } catch { body = null; }
        const rec = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
        const name = typeof rec?.name === 'string' ? rec.name : null;
        const content = typeof rec?.content === 'string' ? rec.content : null;
        const bodyProfile = typeof rec?.profile === 'string' && rec.profile ? rec.profile : undefined;
        const targetProfile = bodyProfile ?? profile;
        if (name === null || content === null) throw skillFailure(400, 'name and content must be strings.');
        if (rec && 'path' in rec && typeof rec.path !== 'string') throw skillFailure(422, 'path must be a string.');
        const requestedPath = typeof rec?.path === 'string' && rec.path ? rec.path : undefined;
        const state = this.memoryState.get(targetProfile);
        const skill = state
          ? requestedPath
            ? state.skills.find((entry) => this.demoSkillDirectory(targetProfile, state, entry) === requestedPath)
            : this.findDemoSkill(state, name)
          : undefined;
        if (!skill || !state) throw skillFailure(404, `Skill '${name}' not found in active profile '${targetProfile}'.`);
        const error = demoSkillError(content, skill.content);
        if (error) throw skillFailure(400, error);
        skill.content = content;
        return json({ success: true, message: `Skill '${name}' updated (full rewrite).`,
          path: `${this.demoSkillDirectory(targetProfile, state, skill)}/SKILL.md` });
      }
      if (method === 'GET') {
        const name = params.get('name');
        if (!name) throw skillFailure(400, 'name query parameter is required.');
        const requestedPath = params.get('path') || undefined;
        const state = this.memoryState.get(profile);
        const skill = state
          ? requestedPath
            ? state.skills.find((entry) => this.demoSkillDirectory(profile, state, entry) === requestedPath)
            : this.findDemoSkill(state, name)
          : undefined;
        if (!skill || !state) throw skillFailure(404, `Skill '${name}' not found.`);
        return json({ name, content: skill.content, path: `${this.demoSkillDirectory(profile, state, skill)}/SKILL.md` });
      }
      throw Object.assign(Error('HTTP 405'), { status: 405 });
    }
    if (route === '/api/learning/graph' || route === '/api/learning/node') {
      return json(this.learningHttp(route, method, params, init));
    }
    const soul = /^\/api\/profiles\/([^/]+)\/soul$/.exec(route);
    if (soul) {
      const name = decodeURIComponent(soul[1]);
      if (!this.profileState.has(name)) throw Object.assign(Error('HTTP 404'), { status: 404 });
      if (method === 'GET') {
        const content = this.soulDocs.get(name);
        return json(content === undefined ? { content: '', exists: false } : { content, exists: true });
      }
      if (method === 'PUT') {
        let body: unknown;
        try { body = init?.body ? JSON.parse(String(init.body)) : null; } catch { body = null; }
        const next = body && typeof body === 'object' && !Array.isArray(body)
          ? (body as { content?: unknown }).content : undefined;
        if (typeof next !== 'string') throw Object.assign(Error('HTTP 400'), { status: 400 });
        this.soulDocs.set(name, next);
        return json({ ok: true });
      }
      throw Object.assign(Error('HTTP 405'), { status: 405 });
    }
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
