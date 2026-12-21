// Offline demo Kanban backend: in-memory boards/tasks/comments/events/attachments/links
// served under `/api/plugins/kanban/*` through `DemoBackend.http()`. The shapes and
// status rules mirror `plugins/kanban/dashboard/plugin_api.py` so the real API client
// runs unchanged against the offline demo (no network, resets with each DemoBackend).
import { buildScheduleBlockReason, parseScheduledMarker } from '../kanban/schedule';
import type {
  KanbanActiveWorker, KanbanActiveWorkersResult, KanbanAssignee, KanbanAttachment, KanbanBoard,
  KanbanBoardCreateResult, KanbanBoardDeleteResult, KanbanBoardMeta, KanbanBoardStats, KanbanBoardsResponse,
  KanbanChildResult, KanbanComment, KanbanConfig, KanbanDecomposeResult, KanbanDiagnostic,
  KanbanDiagnosticsResult, KanbanEvent, KanbanHomeChannel, KanbanHomeChannelInfo, KanbanHomeChannelsResponse,
  KanbanHomeSubscribeResult, KanbanLinkTask, KanbanModelProvider, KanbanOrchestration, KanbanProfile,
  KanbanProfileDescribeResult, KanbanProfileDescriptionResult, KanbanProject, KanbanReassignResult,
  KanbanReclaimResult, KanbanRun, KanbanRunInspect, KanbanRunTerminateResult, KanbanSpecifyResult,
  KanbanTask, KanbanTaskDetail, KanbanTaskDiagnostics, KanbanTaskEstimate, KanbanWorkerLog, KanbanWorkflow,
} from '../kanban/types';
import { DEFAULT_WORKFLOW, fallbackWorkflow } from '../kanban/workflow';
import { bots, now } from './data';

const PREFIX = '/api/plugins/kanban';
const RUNNING_DIRECT_MSG = "Cannot set status to 'running' directly; use the dispatcher/claim path";
const WORKSPACE_KINDS = ['scratch', 'worktree', 'dir'] as const;
const KANBAN_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
const DEFAULT_ATTACHMENT_AUTHOR = 'demo';
const REASONING_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'] as const;
const BOARD_SLUG_RE = /^[a-z0-9][a-z0-9\-_]{0,63}$/;
const SEVERITY_ORDER = ['warning', 'error', 'critical'] as const;
const FAILURE_OUTCOMES = new Set(['spawn_failed', 'timed_out', 'crashed']);

const httpError = (status: number, detail: string) =>
  Object.assign(Error(`HTTP ${status}`), { status, detail });

interface BoardMetaCore {
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  default_workdir: string | null;
  project_id: string | null;
  project_profile: string | null;
  archived: boolean;
  created_at: number;
}

interface LinkEdge {
  parent: string;
  child: string;
}

interface BoardState {
  meta: BoardMetaCore;
  tasks: Map<string, KanbanTask>;
  comments: KanbanComment[];
  events: KanbanEvent[];
  attachments: KanbanAttachment[];
  attachmentFiles: Map<number, Uint8Array<ArrayBuffer>>;
  links: LinkEdge[];
  runs: KanbanRun[];
  /** Worker stdout/stderr log per task id (absent = log file never created). */
  logs: Map<string, string>;
  /** Home-channel notification subscriptions: `${taskId}\0${platform}`. */
  notifySubs: Set<string>;
  nextComment: number;
  nextEvent: number;
  nextAttachment: number;
  nextRun: number;
  nextTask: number;
}

function toBytes(value: unknown): Uint8Array<ArrayBuffer> | null {
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    const copy = new Uint8Array(value.byteLength);
    copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return copy;
  }
  return null;
}

/** `kanban_db._safe_attachment_name`: strip directories/control chars/leading dots; empty refuses. */
function safeAttachmentName(raw: string): string | null {
  let name = (raw ?? '').replace(/\\/g, '/').split('/').pop()?.trim() ?? '';
  name = [...name].filter((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f);
  }).join('').trim().replace(/^\.+/, '').trim();
  if (!name) return null;
  return name.slice(0, 200);
}

/** `kanban_db._collision_free_path`: `foo.pdf` → `foo (1).pdf`, … within the same task. */
function collisionFreeName(board: BoardState, taskId: string, safeName: string): string {
  const existing = new Set(board.attachments.filter((a) => a.task_id === taskId).map((a) => a.filename));
  if (!existing.has(safeName)) return safeName;
  const dot = safeName.indexOf('.');
  const stem = dot >= 0 ? safeName.slice(0, dot) : safeName;
  const ext = dot >= 0 ? safeName.slice(dot) : '';
  let n = 1;
  while (existing.has(`${stem} (${n})${ext}`)) n++;
  return `${stem} (${n})${ext}`;
}

interface DemoUpload {
  filename: string;
  contentType: string;
  bytes: Uint8Array<ArrayBuffer>;
  uploadedBy: string | null;
}

const CRLF_BYTES = new Uint8Array([13, 10]);
const HEADER_END_BYTES = new Uint8Array([13, 10, 13, 10]);

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  if (!needle.length || haystack.length < needle.length) return -1;
  outer: for (let i = Math.max(0, from); i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function headerValue(headers: RequestInit['headers'], name: string): string | null {
  if (!headers) return null;
  const lower = name.toLowerCase();
  if (typeof Headers !== 'undefined' && headers instanceof Headers) return headers.get(lower);
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) if (String(key).toLowerCase() === lower) return String(value);
    return null;
  }
  if (typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
      if (key.toLowerCase() === lower && value != null) return String(value);
    }
  }
  return null;
}

/** Parse a raw multipart/form-data byte body (the app's browser-like upload path). */
function readRawMultipartUpload(bytes: Uint8Array, init?: RequestInit): DemoUpload | null {
  if (!bytes.byteLength) return null;
  const decoder = new TextDecoder();
  const contentTypeHeader = headerValue(init?.headers, 'content-type') ?? '';
  const headerBoundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentTypeHeader);
  let boundary = (headerBoundary?.[1] ?? headerBoundary?.[2] ?? '').trim();
  if (!boundary) {
    const lineEnd = indexOfBytes(bytes, CRLF_BYTES, 0);
    if (lineEnd < 2 || bytes[0] !== 0x2d || bytes[1] !== 0x2d) return null;
    boundary = decoder.decode(bytes.subarray(2, lineEnd)).trim();
  }
  if (!boundary) return null;
  const encoder = new TextEncoder();
  const delimiter = encoder.encode(`--${boundary}`);
  const nextDelimiter = encoder.encode(`\r\n--${boundary}`);
  let pos = indexOfBytes(bytes, delimiter, 0);
  if (pos < 0) return null;
  let file: { filename: string; contentType: string; bytes: Uint8Array<ArrayBuffer> } | null = null;
  let uploadedBy: string | null = null;
  while (pos >= 0) {
    let start = pos + delimiter.length;
    if (bytes[start] === 0x2d && bytes[start + 1] === 0x2d) break;
    if (bytes[start] === 0x0d && bytes[start + 1] === 0x0a) start += 2;
    else if (bytes[start] === 0x0a) start += 1;
    const headerEnd = indexOfBytes(bytes, HEADER_END_BYTES, start);
    if (headerEnd < 0) break;
    const headerText = decoder.decode(bytes.subarray(start, headerEnd));
    const contentStart = headerEnd + 4;
    const contentEnd = indexOfBytes(bytes, nextDelimiter, contentStart);
    if (contentEnd < 0) break;
    const lines = headerText.split(/\r?\n/);
    const disposition = lines.find((line) => /^content-disposition:/i.test(line)) ?? '';
    const name = /(?:^|;)\s*name="([^"]*)"/i.exec(disposition)?.[1] ?? '';
    const filename = /(?:^|;)\s*filename="([^"]*)"/i.exec(disposition)?.[1] ?? '';
    const typeLine = lines.find((line) => /^content-type:/i.test(line));
    const partType = typeLine ? typeLine.slice(typeLine.indexOf(':') + 1).trim() : 'application/octet-stream';
    const content = bytes.subarray(contentStart, contentEnd);
    if (name === 'file' && filename && file == null) {
      const copy = new Uint8Array(content.byteLength);
      copy.set(content);
      file = { filename, contentType: partType || 'application/octet-stream', bytes: copy };
    } else if (name === 'uploaded_by' && uploadedBy == null) {
      const value = decoder.decode(content).trim();
      uploadedBy = value || null;
    }
    pos = indexOfBytes(bytes, delimiter, contentEnd + 2);
  }
  if (!file) return null;
  return { filename: file.filename, contentType: file.contentType, bytes: file.bytes, uploadedBy };
}

/**
 * Read the multipart `file` part from a raw multipart body, Expo's
 * `{name,type,bytes}` or a standard Blob/File. React Native's FormData has no
 * `get()` (only `_parts` / `getParts()`), and in demo mode the request never
 * reaches the native serializer, so read that shape directly too.
 */
async function readMultipartUpload(body: unknown, init?: RequestInit): Promise<DemoUpload | null> {
  if (!body || typeof body !== 'object') return null;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    const raw = toBytes(body);
    return raw ? readRawMultipartUpload(raw, init) : null;
  }
  const form = body as {
    get?: (key: string) => unknown;
    _parts?: unknown[];
    getParts?: () => Array<{ fieldName?: string; string?: string; name?: string; type?: string; bytes?: unknown; arrayBuffer?: unknown }>;
  };
  let file: unknown = null;
  let uploadedRaw: unknown = null;
  if (typeof form.get === 'function') {
    file = form.get('file');
    uploadedRaw = form.get('uploaded_by');
  } else if (Array.isArray(form._parts)) {
    for (const entry of form._parts) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      if (entry[0] === 'file' && file == null) file = entry[1];
      else if (entry[0] === 'uploaded_by' && uploadedRaw == null) uploadedRaw = entry[1];
    }
  } else if (typeof form.getParts === 'function') {
    for (const part of form.getParts()) {
      if (part.fieldName === 'file' && file == null) file = part;
      else if (part.fieldName === 'uploaded_by' && uploadedRaw == null) uploadedRaw = part.string;
    }
  }
  if (file == null || typeof file === 'string') return null;
  const rec = file as { name?: unknown; type?: unknown; bytes?: unknown; arrayBuffer?: unknown };
  const filename = typeof rec.name === 'string' ? rec.name : '';
  const contentType = typeof rec.type === 'string' && rec.type ? rec.type : 'application/octet-stream';
  let rawBytes: unknown = null;
  if (typeof rec.bytes === 'function') rawBytes = await (rec.bytes as () => Promise<unknown>)();
  else if (typeof rec.arrayBuffer === 'function') rawBytes = await (rec.arrayBuffer as () => Promise<ArrayBuffer>)();
  const bytes = toBytes(rawBytes);
  if (!bytes) return null;
  const uploadedBy = typeof uploadedRaw === 'string' && uploadedRaw.trim() ? uploadedRaw.trim() : null;
  return { filename, contentType, bytes, uploadedBy };
}

export interface DemoKanbanProfile {
  name: string;
  is_default?: boolean;
  model?: string;
  provider?: string;
  description?: string;
  skill_count?: number;
}

export interface DemoKanbanOptions {
  /** Live demo Agent roster (defaults to the static `bots` fixtures). */
  profiles?: () => DemoKanbanProfile[];
}

interface ProfileRow {
  name: string;
  is_default: boolean;
  model: string;
  provider: string;
  description: string;
  description_auto: boolean;
  skill_count: number;
}

const DEMO_PROJECTS = [
  { id: 'demo-library', slug: 'library', name: '月面図書館', primary_path: '/demo/projects/library',
    icon: '📚', color: '#fbbf24', profile: 'default' },
  { id: 'demo-observatory', slug: 'observatory', name: '月面観測所', primary_path: '/demo/projects/observatory',
    icon: '🔭', color: '#a78bfa', profile: 'research-bot' },
];

/** Configured gateway home channels (sorted by platform like `_configured_home_channels`). */
const DEMO_HOME_CHANNELS: KanbanHomeChannelInfo[] = [
  { platform: 'discord', chat_id: 'demo-discord-2002', thread_id: 'demo-thread-42', name: '図書館スタッフ' },
  { platform: 'telegram', chat_id: 'demo-telegram-1001', thread_id: '', name: '月面基地チャット' },
];

const DEMO_CONFIG: KanbanConfig = {
  default_tenant: '',
  lane_by_profile: true,
  include_archived_by_default: false,
  render_markdown: true,
};

const DEMO_MODEL_PROVIDERS: KanbanModelProvider[] = [
  { slug: 'moon-demo', label: '月面デモ', models: ['Luna Mini', 'Luna Plus'] },
  { slug: 'anthropic-demo', label: 'Anthropic デモ', models: ['Opus', 'Sonnet'] },
  { slug: 'codex-demo', label: 'Codex デモ', models: ['Codex Mini', 'Codex Max'] },
];

const nowSec = () => now();
const trimOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const substantive = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const optionalBodyString = (body: Record<string, unknown>, key: string): string | null => {
  const raw = body[key];
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw httpError(400, `${key} must be a string`);
  return raw;
};
const severityRank = (severity: string): number =>
  SEVERITY_ORDER.indexOf(severity as (typeof SEVERITY_ORDER)[number]);
const severityAtOrAbove = (severity: string, threshold: string): boolean => {
  const have = severityRank(severity);
  const need = severityRank(threshold);
  return have >= 0 && need >= 0 && have >= need;
};
const pyRepr = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const errorDetail = (e: unknown): string | null => {
  if (e && typeof e === 'object' && 'detail' in e) {
    const detail = (e as { detail?: unknown }).detail;
    if (typeof detail === 'string' && detail) return detail;
  }
  if (e instanceof Error && e.message) return e.message;
  return null;
};
const firstLine = (value: string | null | undefined, max = 400) => {
  if (!value) return null;
  const line = value.trim().split(/\r?\n/, 1)[0] ?? '';
  return line ? line.slice(0, max) : null;
};

const canonicalAssignee = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  return s || null;
};

function normalizeReasoning(value: unknown): string | null {
  const effort = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!effort) return null;
  if (effort === 'none' || (REASONING_EFFORTS as readonly string[]).includes(effort)) return effort;
  const allowed = ['none', ...REASONING_EFFORTS].join(', ');
  throw httpError(400, `reasoning_effort must be one of ${allowed}, got ${JSON.stringify(String(value))}`);
}

const parseBool = (raw: string | null) =>
  raw !== null && ['1', 'true', 't', 'yes', 'on'].includes(raw.trim().toLowerCase());

function makeTask(p: Partial<KanbanTask> & { id: string; title: string; status: string }): KanbanTask {
  return {
    id: p.id,
    title: p.title,
    body: p.body ?? null,
    assignee: p.assignee ?? null,
    status: p.status,
    priority: p.priority ?? 0,
    created_by: p.created_by ?? 'demo',
    created_at: p.created_at ?? nowSec(),
    started_at: p.started_at ?? null,
    completed_at: p.completed_at ?? null,
    workspace_kind: p.workspace_kind ?? 'scratch',
    workspace_path: p.workspace_path ?? null,
    claim_lock: p.claim_lock ?? null,
    claim_expires: p.claim_expires ?? null,
    tenant: p.tenant ?? null,
    branch_name: p.branch_name ?? null,
    project_id: p.project_id ?? null,
    result: p.result ?? null,
    idempotency_key: p.idempotency_key ?? null,
    consecutive_failures: p.consecutive_failures ?? 0,
    worker_pid: p.worker_pid ?? null,
    last_failure_error: p.last_failure_error ?? null,
    max_runtime_seconds: p.max_runtime_seconds ?? null,
    last_heartbeat_at: p.last_heartbeat_at ?? null,
    current_run_id: p.current_run_id ?? null,
    workflow_template_id: p.workflow_template_id ?? null,
    current_step_key: p.current_step_key ?? null,
    skills: p.skills ?? null,
    model_override: p.model_override ?? null,
    provider_override: p.provider_override ?? null,
    reasoning_effort: p.reasoning_effort ?? null,
    max_retries: p.max_retries ?? null,
    goal_mode: p.goal_mode ?? false,
    goal_max_turns: p.goal_max_turns ?? null,
    session_id: p.session_id ?? null,
    block_kind: p.block_kind ?? null,
    block_recurrences: p.block_recurrences ?? 0,
    completion_contract: p.completion_contract ?? null,
    scheduled_until: p.scheduled_until ?? null,
  };
}

function blankBoard(meta: BoardMetaCore): BoardState {
  return {
    meta, tasks: new Map(), comments: [], events: [], attachments: [], attachmentFiles: new Map(), links: [], runs: [],
    logs: new Map(), notifySubs: new Set(), nextComment: 1, nextEvent: 1, nextAttachment: 1, nextRun: 1, nextTask: 0x10000000,
  };
}

export class DemoKanban {
  private readonly boards = new Map<string, BoardState>();
  private readonly profileSource: () => DemoKanbanProfile[];
  private readonly profileOverrides = new Map<string, { description: string; descriptionAuto: boolean }>();
  private readonly orchestration = {
    orchestrator_profile: '', default_assignee: '', auto_decompose: true, auto_promote_children: true,
  };

  constructor(options: DemoKanbanOptions = {}) {
    this.profileSource = options.profiles ?? (() => bots.map(([name, , description]) => ({
      name, is_default: name === 'default', model: 'Luna Mini', provider: 'moon-demo', description, skill_count: 1,
    })));
    this.seed();
  }

  // ---------------------------------------------------------------- HTTP entry

  http(route: string, method: string, params: URLSearchParams, init?: RequestInit): Response | Promise<Response> {
    if (!route.startsWith(PREFIX)) throw httpError(404, 'Not Found');
    const path = route.slice(PREFIX.length);
    const json = (value: unknown) => new Response(JSON.stringify(value), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
    try {
      if (path === '/boards') {
        if (method === 'GET') return json(this.listBoards(parseBool(params.get('include_archived'))));
        if (method === 'POST') return json(this.createBoardApi(this.parseBody(init)));
        throw httpError(405, 'Method Not Allowed');
      }
      const boardSlugRoute = /^\/boards\/([^/]+)$/.exec(path);
      if (boardSlugRoute) {
        const slug = this.decodeSegment(boardSlugRoute[1]);
        if (method === 'PATCH') return json(this.updateBoardApi(slug, this.parseBody(init)));
        if (method === 'DELETE') return json(this.deleteBoardApi(slug, parseBool(params.get('delete'))));
        throw httpError(405, 'Method Not Allowed');
      }
      if (path === '/config') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(DEMO_CONFIG);
      }
      if (path === '/home-channels') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(this.listHomeChannels(params));
      }
      if (path === '/stats') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(this.boardStats(this.resolveBoard(params.get('board'))));
      }
      if (path === '/board') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(this.getBoard(params));
      }
      if (path === '/workflow') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(fallbackWorkflow() as KanbanWorkflow);
      }
      if (path === '/projects') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(this.listProjects(parseBool(params.get('all_agents'))));
      }
      if (path === '/assignees') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json({ assignees: this.listAssignees(this.resolveBoard(params.get('board'))) });
      }
      if (path === '/profiles') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json({ profiles: this.profileRows().map((p) => ({
          name: p.name, is_default: p.is_default, model: p.model, provider: p.provider,
          description: p.description, description_auto: p.description_auto, skill_count: p.skill_count,
        } satisfies KanbanProfile)) });
      }
      const describeAutoRoute = /^\/profiles\/([^/]+)\/describe-auto$/.exec(path);
      if (describeAutoRoute) {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        return json(this.describeProfileAutoApi(this.decodeSegment(describeAutoRoute[1]), this.parseBody(init)));
      }
      const profileRoute = /^\/profiles\/([^/]+)$/.exec(path);
      if (profileRoute) {
        if (method !== 'PATCH') throw httpError(405, 'Method Not Allowed');
        return json(this.updateProfileDescriptionApi(this.decodeSegment(profileRoute[1]), this.parseBody(init)));
      }
      if (path === '/model-options') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json({ providers: DEMO_MODEL_PROVIDERS });
      }
      if (path === '/orchestration') {
        if (method === 'GET') return json(this.getOrchestration());
        if (method === 'PUT') return json(this.putOrchestration(this.parseBody(init)));
        throw httpError(405, 'Method Not Allowed');
      }
      if (path === '/dispatch') {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        this.resolveBoard(params.get('board'));
        return json({ spawned: [], reclaimed: 0, promoted: 0 });
      }
      if (path === '/diagnostics') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(this.listDiagnostics(this.resolveBoard(params.get('board')), params.get('severity')));
      }
      if (path === '/workers/active') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(this.listActiveWorkers(this.resolveBoard(params.get('board'))));
      }
      if (path === '/estimate') {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        return json(this.estimateFromText(this.parseBody(init)));
      }
      const runActionRoute = /^\/runs\/([^/]+)\/(inspect|terminate)$/.exec(path);
      if (runActionRoute) {
        const board = this.resolveBoard(params.get('board'));
        const runId = this.parseRunId(runActionRoute[1]);
        if (runActionRoute[2] === 'inspect') {
          if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
          return json(this.inspectRun(board, runId));
        }
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        return json(this.terminateRunApi(board, runId, this.parseBody(init)));
      }
      const runRoute = /^\/runs\/([^/]+)$/.exec(path);
      if (runRoute) {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        const board = this.resolveBoard(params.get('board'));
        return json({ run: this.requireRun(board, this.parseRunId(runRoute[1])) });
      }
      if (path === '/tasks') {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        return json(this.createTask(this.resolveBoard(params.get('board')), this.parseBody(init)));
      }
      if (path === '/tasks/bulk') {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        return json(this.bulkTasksApi(this.resolveBoard(params.get('board')), this.parseBody(init)));
      }
      const homeSubRoute = /^\/tasks\/([^/]+)\/home-subscribe\/([^/]+)$/.exec(path);
      if (homeSubRoute) {
        const taskId = this.decodeSegment(homeSubRoute[1]);
        const platform = this.decodeSegment(homeSubRoute[2]);
        if (method === 'POST') return json(this.subscribeHomeApi(params, taskId, platform));
        if (method === 'DELETE') return json(this.unsubscribeHomeApi(params, taskId, platform));
        throw httpError(405, 'Method Not Allowed');
      }
      if (path === '/links') {
        const board = this.resolveBoard(params.get('board'));
        if (method === 'POST') {
          const body = this.parseBody(init);
          return json(this.addLinkApi(board, body.parent_id, body.child_id));
        }
        if (method === 'DELETE') {
          const parentId = params.get('parent_id');
          const childId = params.get('child_id');
          if (!parentId || !childId) throw httpError(400, 'parent_id and child_id are required');
          return json(this.removeLinkApi(board, parentId, childId));
        }
        throw httpError(405, 'Method Not Allowed');
      }
      const attachmentRoute = /^\/attachments\/([^/]+)$/.exec(path);
      if (attachmentRoute) {
        const board = this.resolveBoard(params.get('board'));
        const attachmentId = Number(this.decodeSegment(attachmentRoute[1]));
        if (!Number.isInteger(attachmentId) || attachmentId <= 0) throw httpError(404, 'attachment not found');
        if (method === 'GET') return this.downloadAttachment(board, attachmentId);
        if (method === 'DELETE') return json(this.deleteAttachmentApi(board, attachmentId));
        throw httpError(405, 'Method Not Allowed');
      }
      const taskAttachmentRoute = /^\/tasks\/([^/]+)\/attachments$/.exec(path);
      if (taskAttachmentRoute) {
        const board = this.resolveBoard(params.get('board'));
        const taskId = this.decodeSegment(taskAttachmentRoute[1]);
        if (method === 'GET') return json(this.listAttachments(board, taskId));
        if (method === 'POST') return this.uploadAttachmentAsync(board, taskId, init);
        throw httpError(405, 'Method Not Allowed');
      }
      const taskCommentRoute = /^\/tasks\/([^/]+)\/comments$/.exec(path);
      if (taskCommentRoute) {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        const board = this.resolveBoard(params.get('board'));
        const taskId = this.decodeSegment(taskCommentRoute[1]);
        return json(this.addCommentApi(board, taskId, this.parseBody(init)));
      }
      const taskLogRoute = /^\/tasks\/([^/]+)\/log$/.exec(path);
      if (taskLogRoute) {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        const board = this.resolveBoard(params.get('board'));
        return json(this.getTaskLog(board, this.decodeSegment(taskLogRoute[1]), params));
      }
      const taskEstimateRoute = /^\/tasks\/([^/]+)\/estimate$/.exec(path);
      if (taskEstimateRoute) {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        const board = this.resolveBoard(params.get('board'));
        const taskId = this.decodeSegment(taskEstimateRoute[1]);
        const task = board.tasks.get(taskId);
        if (!task) throw httpError(404, `task ${taskId} not found`);
        return json(this.estimateTaskRecord(task));
      }
      const taskActionRoute = /^\/tasks\/([^/]+)\/(reclaim|specify|reassign|decompose)$/.exec(path);
      if (taskActionRoute) {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        const board = this.resolveBoard(params.get('board'));
        const taskId = this.decodeSegment(taskActionRoute[1]);
        const body = this.parseBody(init);
        const action = taskActionRoute[2];
        if (action === 'reclaim') return json(this.reclaimTaskApi(board, taskId, body));
        if (action === 'specify') return json(this.specifyTaskApi(board, taskId, body));
        if (action === 'reassign') return json(this.reassignTaskApi(board, taskId, body));
        return json(this.decomposeTaskApi(board, taskId, body));
      }
      const taskRoute = /^\/tasks\/([^/]+)$/.exec(path);
      if (taskRoute) {
        const board = this.resolveBoard(params.get('board'));
        const taskId = this.decodeSegment(taskRoute[1]);
        if (method === 'GET') return json(this.getTaskDetail(board, taskId, params));
        if (method === 'PATCH') return json(this.patchTask(board, taskId, this.parseBody(init)));
        if (method === 'DELETE') {
          if (!board.tasks.has(taskId)) throw httpError(404, `task ${taskId} not found`);
          this.deleteTask(board, taskId);
          return json({ deleted: true, task_id: taskId });
        }
        throw httpError(405, 'Method Not Allowed');
      }
      throw httpError(404, 'Not Found');
    } catch (e) {
      throw e;
    }
  }

  private decodeSegment(raw: string): string {
    try {
      return decodeURIComponent(raw);
    } catch {
      throw httpError(400, 'invalid path segment');
    }
  }

  private parseBody(init?: RequestInit): Record<string, unknown> {
    if (init?.body == null) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(init.body));
    } catch {
      throw httpError(400, 'invalid JSON body');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw httpError(400, 'invalid request body');
    return parsed as Record<string, unknown>;
  }

  private getOrchestration(): KanbanOrchestration {
    const rows = this.profileRows();
    const active = rows.find((p) => p.is_default)?.name || rows[0]?.name || 'default';
    const resolve = (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) return active;
      const match = rows.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
      return match ? trimmed : active;
    };
    return {
      orchestrator_profile: this.orchestration.orchestrator_profile,
      default_assignee: this.orchestration.default_assignee,
      auto_decompose: this.orchestration.auto_decompose,
      auto_promote_children: this.orchestration.auto_promote_children,
      resolved_orchestrator_profile: resolve(this.orchestration.orchestrator_profile),
      resolved_default_assignee: resolve(this.orchestration.default_assignee),
      active_profile: active,
    };
  }

  private putOrchestration(input: Record<string, unknown>): KanbanOrchestration {
    const assignProfile = (key: 'orchestrator_profile' | 'default_assignee') => {
      const raw = input[key];
      if (raw === undefined || raw === null) return;
      if (typeof raw !== 'string') throw httpError(422, `${key} must be a string`);
      const value = raw.trim();
      if (value && !this.profileRows().some((p) => p.name.toLowerCase() === value.toLowerCase())) {
        throw httpError(400, `profile ${pyRepr(value)} does not exist`);
      }
      this.orchestration[key] = value;
    };
    assignProfile('orchestrator_profile');
    assignProfile('default_assignee');
    for (const key of ['auto_decompose', 'auto_promote_children'] as const) {
      const raw = input[key];
      if (raw === undefined || raw === null) continue;
      if (typeof raw !== 'boolean') throw httpError(422, `${key} must be a boolean`);
      this.orchestration[key] = raw;
    }
    return this.getOrchestration();
  }

  private profileRows(): ProfileRow[] {
    return this.profileSource().map((p) => {
      const key = p.name.trim().toLowerCase();
      const override = this.profileOverrides.get(key);
      return {
        name: p.name,
        is_default: p.is_default === true || key === 'default',
        model: p.model ?? 'Luna Mini',
        provider: p.provider ?? 'moon-demo',
        description: override ? override.description : (p.description ?? ''),
        description_auto: override ? override.descriptionAuto : false,
        skill_count: p.skill_count ?? 1,
      };
    });
  }

  private updateProfileDescriptionApi(rawName: string, input: Record<string, unknown>): KanbanProfileDescriptionResult {
    const rawDescription = input.description;
    if (rawDescription !== undefined && rawDescription !== null && typeof rawDescription !== 'string') {
      throw httpError(400, 'description must be a string');
    }
    const canon = (rawName ?? '').trim().toLowerCase();
    if (!canon) throw httpError(400, 'profile name cannot be empty');
    if (!this.profileRows().some((p) => p.name.toLowerCase() === canon)) {
      throw httpError(404, `profile ${pyRepr(rawName)} not found`);
    }
    const text = (typeof rawDescription === 'string' ? rawDescription : '').trim();
    this.profileOverrides.set(canon, { description: text, descriptionAuto: false });
    return { ok: true, profile: canon, description: text };
  }

  private autoDescriptionFor(row: ProfileRow): string {
    const known: Record<string, string> = {
      default: '月面図書館の運営と読み聞かせ会の進行を担当し、日々の案内や記録づくりをまとめます。',
      'research-bot': '星図と観測記録を整理し、調査・分析と確認作業を担当します。',
      'daily-helper': 'おたよりやリマインダーなど、毎日の連絡と段取りを担当します。',
    };
    const key = row.name.trim().toLowerCase();
    if (known[key]) return known[key]!;
    const skills = row.skill_count > 0 ? `（スキル ${row.skill_count} 件）` : '';
    return `${row.name} の得意分野をまとめ、タスクの振り分けに使える説明です${skills}。`;
  }

  private describeProfileAutoApi(rawName: string, input: Record<string, unknown>): KanbanProfileDescribeResult {
    const rawOverwrite = input.overwrite;
    if (rawOverwrite !== undefined && rawOverwrite !== null && typeof rawOverwrite !== 'boolean') {
      throw httpError(400, 'overwrite must be a boolean');
    }
    const overwrite = rawOverwrite === true;
    const canon = (rawName ?? '').trim().toLowerCase();
    if (!canon) return { ok: false, profile: canon, reason: 'profile not found', description: null };
    const row = this.profileRows().find((p) => p.name.toLowerCase() === canon);
    if (!row) return { ok: false, profile: canon, reason: 'profile not found', description: null };
    if (row.description.trim() && !row.description_auto && !overwrite) {
      return {
        ok: false, profile: canon,
        reason: 'profile already has a user-authored description (use --overwrite to replace)',
        description: null,
      };
    }
    const description = this.autoDescriptionFor(row);
    this.profileOverrides.set(canon, { description, descriptionAuto: true });
    return { ok: true, profile: canon, reason: 'described', description };
  }

  // ---------------------------------------------------------------- board resolution / metadata / CRUD

  private resolveBoard(raw: string | null | undefined): BoardState {
    if (raw === null || raw === undefined || raw === '') return this.boards.get('default')!;
    const slug = raw.trim().toLowerCase();
    if (!slug) return this.boards.get('default')!;
    if (!BOARD_SLUG_RE.test(slug)) {
      throw httpError(400, `invalid board slug ${pyRepr(raw)}: must be 1-64 chars, lowercase alphanumerics / hyphens / underscores, not starting with '-' or '_'`);
    }
    const board = this.boards.get(slug);
    if (!board) throw httpError(404, `board ${pyRepr(slug)} does not exist`);
    if (board.meta.archived) throw httpError(404, `board ${pyRepr(slug)} is archived`);
    return board;
  }

  private defaultBoardDisplayName(slug: string): string {
    return slug.replace(/_/g, '-').split('-').filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') || slug;
  }

  /** `create_board` / `remove_board` `_require_slug`: empty → 400, invalid → 400. */
  private normalizeBoardSlug(raw: unknown): string {
    const rawStr = typeof raw === 'string' ? raw : '';
    const value = rawStr.trim().toLowerCase();
    if (!value) throw httpError(400, 'board slug is required');
    if (!BOARD_SLUG_RE.test(value)) {
      throw httpError(400, `invalid board slug ${pyRepr(rawStr)}: must be 1-64 chars, lowercase alphanumerics / hyphens / underscores, not starting with '-' or '_'`);
    }
    return value;
  }

  /** `_existing_board_slug` (PATCH): invalid → 400, missing → 404; archived tombstones still exist. */
  private existingBoardSlug(raw: string): string {
    const rawStr = raw ?? '';
    const value = rawStr.trim().toLowerCase();
    if (!value) throw httpError(404, `board ${pyRepr(rawStr)} does not exist`);
    if (!BOARD_SLUG_RE.test(value)) {
      throw httpError(400, `invalid board slug ${pyRepr(rawStr)}: must be 1-64 chars, lowercase alphanumerics / hyphens / underscores, not starting with '-' or '_'`);
    }
    if (!this.boards.has(value)) throw httpError(404, `board ${pyRepr(rawStr)} does not exist`);
    return value;
  }

  private requireAbsoluteWorkdir(raw: string): string {
    const value = raw.trim();
    if (!value) throw httpError(400, 'Project directory must be an absolute path.');
    if (!value.startsWith('/') && !value.startsWith('~')) {
      throw httpError(400, 'Project directory must be an absolute path.');
    }
    return value;
  }

  private resolveDemoProject(ref: string, owner?: string | null): { id: string; name: string; primary_path: string | null; owner: string | null } {
    const value = ref.trim();
    const ownerKey = owner && owner.trim() ? owner.trim().toLowerCase() : null;
    const matches = DEMO_PROJECTS.filter((p) => p.id === value || p.slug === value);
    const project = ownerKey
      ? matches.find((p) => p.profile.trim().toLowerCase() === ownerKey)
      : matches[0];
    if (!project) throw httpError(400, `project ${pyRepr(value)} does not exist`);
    return { id: project.id, name: project.name, primary_path: project.primary_path || null, owner: ownerKey };
  }

  private projectForBoard(meta: BoardMetaCore): { name: string | null; ownerMissing: boolean } {
    if (!meta.project_id) return { name: null, ownerMissing: false };
    const project = DEMO_PROJECTS.find((p) => p.id === meta.project_id || p.slug === meta.project_id);
    if (!project) return { name: null, ownerMissing: true };
    const owner = meta.project_profile?.trim();
    if (owner && owner.toLowerCase() !== project.profile.trim().toLowerCase()) {
      return { name: null, ownerMissing: true };
    }
    return { name: project.name, ownerMissing: false };
  }

  private annotateBoardMeta(meta: BoardMetaCore): KanbanBoardMeta {
    const project = this.projectForBoard(meta);
    return {
      ...meta,
      db_path: `demo/kanban/${meta.slug}/kanban.db`,
      default_workspace_kind: meta.default_workdir ? 'dir' : 'scratch',
      project_name: project.name,
      project_owner_missing: project.ownerMissing,
    };
  }

  private boardCounts(board: BoardState): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const task of board.tasks.values()) counts[task.status] = (counts[task.status] ?? 0) + 1;
    return counts;
  }

  private listBoards(includeArchived = false): KanbanBoardsResponse {
    const current = 'default';
    const ordered = [...this.boards.values()].sort((a, b) => {
      if (a.meta.slug === 'default') return -1;
      if (b.meta.slug === 'default') return 1;
      return a.meta.slug.toLowerCase() < b.meta.slug.toLowerCase() ? -1 : 1;
    });
    const boards: KanbanBoardMeta[] = ordered
      .filter((board) => includeArchived || !board.meta.archived)
      .map((board) => {
        const counts = this.boardCounts(board);
        const total = Object.entries(counts).reduce((sum, [status, n]) => sum + (status === 'archived' ? 0 : n), 0);
        return {
          ...this.annotateBoardMeta(board.meta),
          is_current: board.meta.slug === current,
          counts,
          total,
        };
      });
    return { boards, current };
  }

  private createBoardApi(input: Record<string, unknown>): KanbanBoardCreateResult {
    if (typeof input.slug !== 'string') throw httpError(422, 'slug is required');
    const slug = this.normalizeBoardSlug(input.slug);
    const optionalString = (key: string): string | null | undefined => {
      const raw = input[key];
      if (raw === undefined) return undefined;
      if (raw === null) return null;
      if (typeof raw !== 'string') throw httpError(400, `${key} must be a string`);
      return raw;
    };
    const nameRaw = optionalString('name');
    const descriptionRaw = optionalString('description');
    const iconRaw = optionalString('icon');
    const colorRaw = optionalString('color');
    const workdirRaw = optionalString('default_workdir');
    const projectRefRaw = optionalString('project_id');
    const projectProfileRaw = optionalString('project_profile');

    let workdirUpdate: string | undefined;
    if (workdirRaw) workdirUpdate = this.requireAbsoluteWorkdir(workdirRaw);
    let projectIdUpdate: string | undefined;
    let projectProfileUpdate: string | null | undefined;
    if (projectRefRaw && projectRefRaw.trim()) {
      const owner = projectProfileRaw && projectProfileRaw.trim() ? projectProfileRaw.trim() : null;
      const resolved = this.resolveDemoProject(projectRefRaw, owner);
      projectIdUpdate = resolved.id;
      projectProfileUpdate = resolved.owner;
      if (resolved.primary_path && !workdirUpdate) workdirUpdate = resolved.primary_path;
    }

    const existing = this.boards.get(slug);
    if (existing && existing.meta.archived) {
      const meta: BoardMetaCore = { ...existing.meta, archived: false };
      if (nameRaw !== undefined && nameRaw !== null) meta.name = nameRaw.trim() || this.defaultBoardDisplayName(slug);
      if (descriptionRaw !== undefined && descriptionRaw !== null) meta.description = descriptionRaw;
      if (iconRaw !== undefined && iconRaw !== null) meta.icon = iconRaw;
      if (colorRaw !== undefined && colorRaw !== null) meta.color = colorRaw;
      if (workdirUpdate !== undefined) meta.default_workdir = workdirUpdate;
      if (projectIdUpdate !== undefined) {
        meta.project_id = projectIdUpdate;
        meta.project_profile = projectProfileUpdate ?? null;
      }
      this.boards.set(slug, blankBoard(meta));
      return { board: this.annotateBoardMeta(meta), current: 'default' };
    }

    let meta: BoardMetaCore;
    if (existing) {
      meta = existing.meta;
      if (nameRaw !== undefined && nameRaw !== null) meta.name = nameRaw.trim() || this.defaultBoardDisplayName(slug);
      if (descriptionRaw !== undefined && descriptionRaw !== null) meta.description = descriptionRaw;
      if (iconRaw !== undefined && iconRaw !== null) meta.icon = iconRaw;
      if (colorRaw !== undefined && colorRaw !== null) meta.color = colorRaw;
      if (workdirUpdate !== undefined) meta.default_workdir = workdirUpdate;
      if (projectIdUpdate !== undefined) {
        meta.project_id = projectIdUpdate;
        meta.project_profile = projectProfileUpdate ?? null;
      }
    } else {
      meta = {
        slug, name: this.defaultBoardDisplayName(slug), description: '', icon: '', color: '',
        default_workdir: null, project_id: null, project_profile: null, archived: false, created_at: nowSec(),
      };
      if (nameRaw !== undefined && nameRaw !== null) meta.name = nameRaw.trim() || this.defaultBoardDisplayName(slug);
      if (descriptionRaw !== undefined && descriptionRaw !== null) meta.description = descriptionRaw;
      if (iconRaw !== undefined && iconRaw !== null) meta.icon = iconRaw;
      if (colorRaw !== undefined && colorRaw !== null) meta.color = colorRaw;
      if (workdirUpdate !== undefined) meta.default_workdir = workdirUpdate;
      if (projectIdUpdate !== undefined) {
        meta.project_id = projectIdUpdate;
        meta.project_profile = projectProfileUpdate ?? null;
      }
      this.boards.set(slug, blankBoard(meta));
    }
    return { board: this.annotateBoardMeta(meta), current: 'default' };
  }

  private updateBoardApi(rawSlug: string, input: Record<string, unknown>): { board: KanbanBoardMeta } {
    const slug = this.existingBoardSlug(rawSlug);
    const meta = this.boards.get(slug)!.meta;
    const optionalString = (key: string): string | null | undefined => {
      const raw = input[key];
      if (raw === undefined) return undefined;
      if (raw === null) return null;
      if (typeof raw !== 'string') throw httpError(400, `${key} must be a string`);
      return raw;
    };
    const nameRaw = optionalString('name');
    const descriptionRaw = optionalString('description');
    const iconRaw = optionalString('icon');
    const colorRaw = optionalString('color');
    const workdirRaw = optionalString('default_workdir');
    const projectRefRaw = optionalString('project_id');
    const projectProfileRaw = optionalString('project_profile');

    let workdirUpdate: string | undefined;
    if (workdirRaw !== undefined && workdirRaw !== null) {
      const raw = workdirRaw.trim();
      workdirUpdate = raw ? this.requireAbsoluteWorkdir(raw) : '';
    }
    let projectIdUpdate: string | undefined;
    let projectProfileUpdate: string | null | undefined;
    if (projectRefRaw !== undefined && projectRefRaw !== null) {
      const ref = projectRefRaw.trim();
      if (!ref) {
        projectIdUpdate = '';
        projectProfileUpdate = null;
      } else {
        const owner = projectProfileRaw && projectProfileRaw.trim() ? projectProfileRaw.trim() : null;
        const resolved = this.resolveDemoProject(ref, owner);
        projectIdUpdate = resolved.id;
        projectProfileUpdate = resolved.owner;
        if (resolved.primary_path && workdirUpdate === undefined) workdirUpdate = resolved.primary_path;
      }
    }

    if (nameRaw !== undefined && nameRaw !== null) meta.name = nameRaw.trim() || this.defaultBoardDisplayName(slug);
    if (descriptionRaw !== undefined && descriptionRaw !== null) meta.description = descriptionRaw;
    if (iconRaw !== undefined && iconRaw !== null) meta.icon = iconRaw;
    if (colorRaw !== undefined && colorRaw !== null) meta.color = colorRaw;
    if (workdirUpdate !== undefined) meta.default_workdir = workdirUpdate || null;
    if (projectIdUpdate !== undefined) {
      if (!projectIdUpdate) {
        meta.project_id = null;
        meta.project_profile = null;
      } else {
        meta.project_id = projectIdUpdate;
        meta.project_profile = projectProfileUpdate ?? null;
      }
    }
    return { board: this.annotateBoardMeta(meta) };
  }

  private deleteBoardApi(rawSlug: string, hardDelete: boolean): KanbanBoardDeleteResult {
    const slug = this.normalizeBoardSlug(rawSlug);
    if (slug === 'default') throw httpError(400, "the 'default' board cannot be removed");
    const board = this.boards.get(slug);
    if (!board) throw httpError(400, `board ${pyRepr(slug)} does not exist`);
    if (hardDelete) {
      this.boards.delete(slug);
      return { result: { slug, action: 'deleted', new_path: '' }, current: 'default' };
    }
    const prior = board.meta;
    const ts = nowSec();
    const archivedMeta: BoardMetaCore = {
      slug, name: prior.name, description: prior.description, icon: prior.icon, color: prior.color,
      default_workdir: prior.default_workdir, project_id: prior.project_id, project_profile: prior.project_profile,
      archived: true, created_at: ts,
    };
    this.boards.set(slug, blankBoard(archivedMeta));
    return {
      result: { slug, action: 'archived', new_path: `/demo/kanban/boards/_archived/${slug}-${ts}` },
      current: 'default',
    };
  }

  // ---------------------------------------------------------------- config / home channels / stats

  private listHomeChannels(params: URLSearchParams): KanbanHomeChannelsResponse {
    const taskIdRaw = params.get('task_id');
    const taskId = taskIdRaw !== null && taskIdRaw.trim() ? taskIdRaw.trim() : null;
    const subscribed = new Set<string>();
    if (taskId) {
      const board = this.resolveBoard(params.get('board'));
      for (const key of board.notifySubs) {
        const separator = key.indexOf('\0');
        if (separator < 0) continue;
        if (key.slice(0, separator) === taskId) subscribed.add(key.slice(separator + 1));
      }
    }
    return {
      home_channels: DEMO_HOME_CHANNELS.map((home) => ({
        ...home, subscribed: subscribed.has(home.platform),
      } satisfies KanbanHomeChannel)),
    };
  }

  private requireHomeChannel(platform: string): KanbanHomeChannelInfo {
    const home = DEMO_HOME_CHANNELS.find((h) => h.platform === platform);
    if (!home) {
      throw httpError(404, `No home channel configured for platform ${pyRepr(platform)}. `
        + `Set one from the messenger via /sethome, or configure gateway.platforms.${platform}.home_channel in config.yaml.`);
    }
    return home;
  }

  private subscribeHomeApi(params: URLSearchParams, taskId: string, platform: string): KanbanHomeSubscribeResult {
    const home = this.requireHomeChannel(platform);
    const board = this.resolveBoard(params.get('board'));
    if (!board.tasks.has(taskId)) throw httpError(404, `task ${taskId} not found`);
    board.notifySubs.add(`${taskId}\0${platform}`);
    return { ok: true, task_id: taskId, home_channel: { ...home } };
  }

  private unsubscribeHomeApi(params: URLSearchParams, taskId: string, platform: string): KanbanHomeSubscribeResult {
    const home = this.requireHomeChannel(platform);
    const board = this.resolveBoard(params.get('board'));
    board.notifySubs.delete(`${taskId}\0${platform}`);
    return { ok: true, task_id: taskId, home_channel: { ...home } };
  }

  private boardStats(board: BoardState): KanbanBoardStats {
    const by_status: Record<string, number> = {};
    const by_assignee: Record<string, Record<string, number>> = {};
    let oldestReadyAt: number | null = null;
    for (const task of board.tasks.values()) {
      if (task.status === 'archived') continue;
      by_status[task.status] = (by_status[task.status] ?? 0) + 1;
      if (task.assignee !== null && task.assignee !== undefined) {
        const row = by_assignee[task.assignee] ??= {};
        row[task.status] = (row[task.status] ?? 0) + 1;
      }
      if (task.status === 'ready' && task.created_at != null) {
        if (oldestReadyAt === null || task.created_at < oldestReadyAt) oldestReadyAt = task.created_at;
      }
    }
    const at = nowSec();
    return {
      by_status,
      by_assignee,
      oldest_ready_age_seconds: oldestReadyAt === null ? null : at - oldestReadyAt,
      now: at,
    };
  }

  private listProjects(allAgents: boolean): { projects: KanbanProject[] } {
    if (allAgents) {
      return { projects: DEMO_PROJECTS.map(({ id, name, profile }) => ({ id, name, profile })) };
    }
    return { projects: DEMO_PROJECTS.map(({ id, slug, name, primary_path, icon, color }) => ({
      id, slug, name, primary_path, icon, color,
    })) };
  }

  private knownAssignees(board: BoardState): KanbanAssignee[] {
    const onDisk = new Set(this.profileRows().map((p) => p.name));
    const counts: Record<string, Record<string, number>> = {};
    for (const task of board.tasks.values()) {
      if (!task.assignee || task.status === 'archived') continue;
      const row = counts[task.assignee] ??= {};
      row[task.status] = (row[task.status] ?? 0) + 1;
    }
    const names = [...new Set([...onDisk, ...Object.keys(counts)])].filter(Boolean).sort();
    return names.map((name) => ({ name, on_disk: onDisk.has(name), counts: counts[name] ?? {} }));
  }

  private listAssignees(board: BoardState): KanbanAssignee[] {
    return this.knownAssignees(board);
  }

  // ---------------------------------------------------------------- read views

  private taskLinks(board: BoardState, taskId: string) {
    const parents = board.links.filter((l) => l.child === taskId).map((l) => l.parent).sort();
    const children = board.links.filter((l) => l.parent === taskId).map((l) => l.child).sort();
    return { parents, children };
  }

  private latestSummary(board: BoardState, taskId: string, preview: boolean): string | null {
    const runs = board.runs.filter((r) => r.task_id === taskId && substantive(r.summary));
    for (let i = runs.length - 1; i >= 0; i--) {
      const summary = runs[i].summary!;
      return preview ? summary.slice(0, 200) : summary;
    }
    return null;
  }

  private currentRunStartedAt(board: BoardState, task: KanbanTask): number | null {
    if (task.current_run_id == null) return null;
    return board.runs.find((r) => r.task_id === task.id && r.id === task.current_run_id)?.started_at ?? null;
  }

  private taskAge(task: KanbanTask, at = nowSec()): KanbanTask['age'] {
    const base = task.started_at ?? task.created_at ?? null;
    return {
      created_age_seconds: task.created_at != null ? at - task.created_at : null,
      started_age_seconds: task.started_at != null ? at - task.started_at : null,
      time_to_complete_seconds: task.completed_at != null && base != null ? task.completed_at - base : null,
    };
  }

  /** Card shape for `/board` (preview summary) and `/tasks/{id}` (full summary). */
  private taskView(board: BoardState, task: KanbanTask, preview: boolean): KanbanTask {
    const links = this.taskLinks(board, task.id);
    const linkCounts = { parents: links.parents.length, children: links.children.length };
    const children = links.children.map((id) => board.tasks.get(id)).filter((t): t is KanbanTask => !!t);
    const progress = children.length
      ? { done: children.filter((c) => c.status === 'done').length, total: children.length }
      : null;
    return {
      ...task,
      age: this.taskAge(task),
      latest_summary: this.latestSummary(board, task.id, preview),
      current_run_started_at: this.currentRunStartedAt(board, task),
      link_counts: linkCounts,
      comment_count: board.comments.filter((c) => c.task_id === task.id).length,
      progress,
      attachment_count: board.attachments.filter((a) => a.task_id === task.id).length,
    };
  }

  private getBoard(params: URLSearchParams): KanbanBoard {
    const board = this.resolveBoard(params.get('board'));
    const includeArchived = parseBool(params.get('include_archived'));
    const tenant = params.get('tenant');
    const tenantFilter = tenant && tenant.trim() ? tenant.trim() : null;
    const workflow = DEFAULT_WORKFLOW;
    const names = [...workflow.columns.map((c) => c.key), ...(includeArchived ? ['archived'] : [])];
    const columns: KanbanBoard['columns'] = names.map((name) => ({ name, tasks: [] }));
    const byName = new Map(columns.map((col) => [col.name, col]));

    const listed = [...board.tasks.values()].filter((task) => {
      if (!includeArchived && task.status === 'archived') return false;
      if (tenantFilter !== null && task.tenant !== tenantFilter) return false;
      return true;
    });
    const queue = listed.slice().sort((a, b) =>
      (b.priority ?? 0) - (a.priority ?? 0)
      || (a.created_at ?? 0) - (b.created_at ?? 0));
    for (const task of queue) {
      const col = byName.get(task.status) ?? byName.get('todo')!;
      col.tasks.push(this.taskView(board, task, true));
    }
    const done = byName.get('done');
    if (done) {
      done.tasks.sort((a, b) => {
        const ac = a.completed_at, bc = b.completed_at;
        if (ac !== bc) {
          if (ac == null) return 1;
          if (bc == null) return -1;
          return bc - ac;
        }
        return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
      });
    }
    const tenants = [...new Set([...board.tasks.values()].map((t) => t.tenant).filter((t): t is string => !!t))].sort();
    const latestEvent = board.events.reduce((max, e) => Math.max(max, e.id), 0);
    return {
      columns,
      tenants,
      assignees: this.knownAssignees(board).map((a) => a.name),
      latest_event_id: latestEvent,
      now: nowSec(),
    };
  }

  private getTaskDetail(board: BoardState, taskId: string, params: URLSearchParams): KanbanTaskDetail {
    const task = board.tasks.get(taskId);
    if (!task) throw httpError(404, `task ${taskId} not found`);
    const stateType = params.get('run_state_type');
    const stateName = params.get('run_state_name');
    if ((stateType === null) !== (stateName === null)) {
      throw httpError(400, 'run_state_type and run_state_name must be passed together or omitted');
    }
    if (stateType !== null && stateType !== 'status' && stateType !== 'outcome') {
      throw httpError(400, "run_state_type must be 'status' or 'outcome'");
    }
    const links = this.taskLinks(board, taskId);
    const linkTasks: KanbanLinkTask[] = [];
    for (const id of [...new Set([...links.parents, ...links.children])]) {
      const linked = board.tasks.get(id);
      if (linked) linkTasks.push({ id: linked.id, title: linked.title, status: linked.status });
    }
    const childResults: KanbanChildResult[] = [];
    for (const id of links.children) {
      const child = board.tasks.get(id);
      if (!child) continue;
      childResults.push({
        id: child.id, title: child.title, status: child.status,
        latest_summary: this.latestSummary(board, child.id, false),
        result: child.result ?? null,
      });
    }
    const runs = board.runs.filter((run) => {
      if (run.task_id !== taskId) return false;
      if (stateType === 'status') return run.status === stateName;
      if (stateType === 'outcome') return run.outcome === stateName;
      return true;
    }).sort((a, b) => a.started_at - b.started_at || a.id - b.id);
    const view = this.taskView(board, task, false);
    const diagnostics = this.diagnosticsForTask(board, task, nowSec());
    if (diagnostics.length) view.diagnostics = diagnostics;
    return {
      task: view,
      comments: board.comments.filter((c) => c.task_id === taskId).sort((a, b) => a.id - b.id),
      events: board.events.filter((e) => e.task_id === taskId).sort((a, b) => a.id - b.id),
      attachments: board.attachments.filter((a) => a.task_id === taskId).sort((a, b) => a.id - b.id),
      links,
      link_tasks: linkTasks,
      child_results: childResults,
      runs,
    };
  }

  // ---------------------------------------------------------------- Phase 3: diagnostics / workers / runs / logs / actions / estimate

  private parseRunId(raw: string): number {
    const value = this.decodeSegment(raw);
    if (!/^-?\d+$/.test(value)) throw httpError(422, 'run_id must be an integer');
    return Number(value);
  }

  private requireRun(board: BoardState, runId: number): KanbanRun {
    const run = board.runs.find((row) => row.id === runId);
    if (!run) throw httpError(404, `run ${runId} not found`);
    return run;
  }

  private listActiveWorkers(board: BoardState): KanbanActiveWorkersResult {
    const rows = board.runs
      .filter((run) => run.ended_at === null && run.worker_pid !== null)
      .map((run) => ({ run, task: board.tasks.get(run.task_id) }))
      .filter((entry): entry is { run: KanbanRun; task: KanbanTask } => !!entry.task && entry.task.status === 'running')
      .sort((a, b) => a.run.started_at - b.run.started_at || a.run.id - b.run.id);
    const workers: KanbanActiveWorker[] = rows.map(({ run, task }) => ({
      run_id: run.id, task_id: run.task_id, task_title: task.title, task_status: task.status,
      task_assignee: task.assignee, profile: run.profile, worker_pid: run.worker_pid,
      started_at: run.started_at, claim_lock: run.claim_lock, claim_expires: run.claim_expires,
      last_heartbeat_at: run.last_heartbeat_at, max_runtime_seconds: run.max_runtime_seconds,
    }));
    return { workers, count: workers.length, checked_at: nowSec() };
  }

  private inspectRun(board: BoardState, runId: number): KanbanRunInspect {
    const run = this.requireRun(board, runId);
    if (run.ended_at !== null) return { run_id: runId, alive: false, reason: 'run already ended' };
    if (run.worker_pid === null) return { run_id: runId, alive: false, reason: 'no worker_pid recorded' };
    const pid = run.worker_pid;
    return {
      run_id: runId, alive: true, pid,
      cpu_percent: 12.5,
      memory_rss_bytes: 188_743_680,
      memory_vms_bytes: 524_288_000,
      num_threads: 6,
      num_fds: 19,
      status: 'sleeping',
      create_time: run.started_at,
      cmdline: ['hermes', 'kanban', 'worker', '--task', run.task_id, '--profile', run.profile ?? 'default'],
    };
  }

  private getTaskLog(board: BoardState, taskId: string, params: URLSearchParams): KanbanWorkerLog {
    if (!board.tasks.has(taskId)) throw httpError(404, `task ${taskId} not found`);
    const rawTail = params.get('tail');
    let tail: number | null = null;
    if (rawTail !== null) {
      if (!/^\d+$/.test(rawTail)) throw httpError(422, 'tail must be an integer');
      tail = Number(rawTail);
      if (tail < 1 || tail > 2_000_000) throw httpError(422, 'tail must be between 1 and 2000000');
    }
    const path = `/demo/kanban/${board.meta.slug}/logs/${taskId}.log`;
    const text = board.logs.get(taskId);
    if (text === undefined) {
      return { task_id: taskId, path, exists: false, size_bytes: 0, content: '', truncated: false };
    }
    const bytes = new TextEncoder().encode(text);
    const size = bytes.byteLength;
    let content = text;
    if (tail !== null && size > tail) {
      const window = new TextDecoder().decode(bytes.slice(size - tail));
      const newline = window.indexOf('\n');
      content = newline >= 0 ? window.slice(newline + 1) : window;
    }
    return {
      task_id: taskId, path, exists: true, size_bytes: size, content,
      truncated: tail !== null && size > tail,
    };
  }

  private diagnosticsForTask(board: BoardState, task: KanbanTask, at: number): KanbanDiagnostic[] {
    const out: KanbanDiagnostic[] = [];

    if (task.status === 'triage' && !task.assignee) {
      const ts = task.created_at ?? at;
      out.push({
        kind: 'unassigned', severity: 'warning',
        title: '担当者が未割り当てのトリアージタスクです',
        detail: 'トリアージのまま担当プロファイルが決まっていません。担当を割り当てるか、仕様化・タスク分解で先へ進めてください。',
        actions: [
          { kind: 'reassign', label: '担当を割り当てる', payload: { current_assignee: null }, suggested: true },
          {
            kind: 'cli_hint', label: `CLI で割り当て: hermes kanban reassign ${task.id} <profile>`,
            payload: { command: `hermes kanban reassign ${task.id} <profile>` },
          },
        ],
        count: 1, first_seen_at: ts, last_seen_at: ts, run_id: null,
        data: { status: 'triage', assignee: null },
      });
    }

    if (task.status === 'blocked') {
      const blockedEvent = [...board.events].reverse()
        .find((event) => event.task_id === task.id && event.kind === 'blocked');
      const reason = typeof blockedEvent?.payload?.reason === 'string' ? blockedEvent.payload.reason : null;
      const ts = blockedEvent?.created_at ?? task.created_at ?? at;
      out.push({
        kind: 'blocked', severity: 'warning',
        title: task.block_kind === 'needs_input' ? '入力待ちでブロックされています' : 'ブロックされています',
        detail: reason ? `ブロック理由: ${reason}` : 'ブロック中のタスクです。理由を確認して対応してください。',
        actions: [
          { kind: 'comment', label: 'コメントで回答する', payload: {}, suggested: true },
          { kind: 'unblock', label: 'ブロックを解除する', payload: {} },
        ],
        count: 1, first_seen_at: ts, last_seen_at: ts, run_id: null,
        data: {
          block_kind: task.block_kind ?? null, block_recurrences: task.block_recurrences ?? 0, reason,
        },
      });
    }

    const failures = task.consecutive_failures ?? 0;
    if (task.status !== 'done' && task.status !== 'archived' && task.status !== 'running' && failures >= 2) {
      const failedRun = [...board.runs].reverse()
        .find((run) => run.task_id === task.id && FAILURE_OUTCOMES.has(run.outcome ?? ''));
      const lastError = task.last_failure_error ?? failedRun?.error ?? null;
      const outcome = failedRun?.outcome ?? null;
      const ts = failedRun?.ended_at ?? failedRun?.started_at ?? task.created_at ?? at;
      out.push({
        kind: 'repeated_failures', severity: failures >= 4 ? 'critical' : 'error',
        title: `エージェントが ${failures} 回連続で失敗しました`,
        detail: lastError
          ? `このタスクは ${failures} 回連続で失敗しています。直近のエラー: ${lastError}`
          : `このタスクは ${failures} 回連続で失敗しています。ログを確認してください。`,
        actions: [
          {
            kind: 'cli_hint', label: `ログ確認: hermes kanban log ${task.id}`,
            payload: { command: `hermes kanban log ${task.id}` }, suggested: true,
          },
          { kind: 'reassign', label: '別のプロファイルに再割当', payload: { reclaim_first: false } },
        ],
        count: failures, first_seen_at: ts, last_seen_at: ts, run_id: failedRun?.id ?? null,
        data: {
          consecutive_failures: failures, most_recent_outcome: outcome, last_error: lastError,
          failure_threshold: 2, failure_limit: 2,
        },
      });
    }

    if (task.status === 'ready' && task.assignee && !task.claim_lock) {
      const resetEvent = [...board.events].reverse().find((event) => event.task_id === task.id
        && ['created', 'promoted', 'reclaimed', 'unblocked'].includes(event.kind));
      const since = resetEvent && resetEvent.kind !== 'created'
        ? resetEvent.created_at
        : task.created_at ?? resetEvent?.created_at ?? at;
      const ageSeconds = Math.max(0, at - since);
      const threshold = 30 * 60;
      if (ageSeconds >= threshold) {
        const ageLabel = ageSeconds >= 3600 ? `${(ageSeconds / 3600).toFixed(1)}h` : `${Math.floor(ageSeconds / 60)}m`;
        const severity = ageSeconds >= threshold * 6 ? 'critical' : ageSeconds >= threshold * 2 ? 'error' : 'warning';
        out.push({
          kind: 'stranded_in_ready', severity,
          title: `ready のまま ${ageLabel} ワーカーがありません`,
          detail: `このタスクは ${ageLabel} 前から ready ですが、まだ誰も処理を開始していません。担当プロファイルが正しいか、ワーカーが動いているか確認してください。`,
          actions: [
            {
              kind: 'reassign', label: '別のワーカーに再割当',
              payload: { current_assignee: task.assignee }, suggested: true,
            },
            {
              kind: 'cli_hint', label: 'ディスパッチャを確認: hermes kanban diagnostics',
              payload: { command: 'hermes kanban diagnostics' },
            },
          ],
          count: 1, first_seen_at: since, last_seen_at: since, run_id: null,
          data: {
            ready_since: since, age_seconds: Math.trunc(ageSeconds),
            assignee: task.assignee, threshold_seconds: threshold,
          },
        });
      }
    }

    if (task.status === 'running' && task.claim_expires != null) {
      const expiredSeconds = at - task.claim_expires;
      const grace = 60 * 60;
      const heartbeatStale = task.last_heartbeat_at == null || at - task.last_heartbeat_at > grace;
      if (expiredSeconds >= grace && heartbeatStale) {
        const ageLabel = expiredSeconds >= 3600
          ? `${(expiredSeconds / 3600).toFixed(1)}h` : `${Math.trunc(expiredSeconds / 60)}m`;
        const severity = expiredSeconds >= grace * 6 ? 'critical' : expiredSeconds >= grace * 2 ? 'error' : 'warning';
        const pids = task.worker_pid ? [task.worker_pid] : [];
        out.push({
          kind: 'stale_running', severity,
          title: `実行中のままクレーム期限切れから ${ageLabel} 経過し、生存ワーカーがいません`,
          detail: `クレームの有効期限が ${ageLabel} 前に切れ、心拍も届いていません。ログを確認してから実行を回収してください。`,
          actions: [
            { kind: 'reclaim', label: '実行権を回収する', payload: {}, suggested: true },
            {
              kind: 'cli_hint', label: `CLI で回収: hermes kanban reclaim ${task.id}`,
              payload: { command: `hermes kanban reclaim ${task.id}` },
            },
          ],
          count: 1, first_seen_at: task.claim_expires, last_seen_at: task.claim_expires, run_id: task.current_run_id ?? null,
          data: {
            claim_expires: task.claim_expires, expired_seconds: Math.trunc(expiredSeconds),
            recorded_pids: pids, last_heartbeat_at: task.last_heartbeat_at, grace_seconds: grace,
          },
        });
      }
    }

    out.sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || b.last_seen_at - a.last_seen_at);
    return out;
  }

  private listDiagnostics(board: BoardState, severity: string | null): KanbanDiagnosticsResult {
    const at = nowSec();
    const rows: KanbanTaskDiagnostics[] = [];
    for (const task of board.tasks.values()) {
      if (task.status === 'archived') continue;
      let diags = this.diagnosticsForTask(board, task, at);
      if (!diags.length) continue;
      if (severity) diags = diags.filter((diag) => severityAtOrAbove(diag.severity, severity));
      if (!diags.length) continue;
      rows.push({
        task_id: task.id, task_title: task.title, task_status: task.status,
        task_assignee: task.assignee, diagnostics: diags,
      });
    }
    rows.sort((a, b) => {
      const sa = severityRank(a.diagnostics[0]?.severity ?? '');
      const sb = severityRank(b.diagnostics[0]?.severity ?? '');
      if (sa !== sb) return sb - sa;
      return (b.diagnostics[0]?.last_seen_at ?? 0) - (a.diagnostics[0]?.last_seen_at ?? 0);
    });
    return { diagnostics: rows, count: rows.reduce((sum, row) => sum + row.diagnostics.length, 0) };
  }

  private buildEstimate(title: string, body: string | null): KanbanTaskEstimate {
    if (!title.trim()) return { ok: false, reason: 'a title is required to estimate' };
    const text = `${title.trim()}\n${(body ?? '').trim()}`;
    const lines = text.split(/\r?\n/).filter((line) => line.trim()).length;
    let complexity: 'S' | 'M' | 'L';
    let est_tokens: number;
    let rationale: string;
    if (text.length <= 120 && lines <= 3) {
      complexity = 'S';
      est_tokens = 6000;
      rationale = '短い単発の作業なので小規模と見積もりました。';
    } else if (text.length <= 600 && lines <= 12) {
      complexity = 'M';
      est_tokens = 28000;
      rationale = '複数ファイルの確認と編集が必要な中規模の作業です。';
    } else {
      complexity = 'L';
      est_tokens = 84000;
      rationale = '広い範囲の調査と複数の手順が必要な大規模な作業です。';
    }
    return { ok: true, est_tokens, complexity, rationale, model: 'demo-estimator' };
  }

  private estimateFromText(input: Record<string, unknown>): KanbanTaskEstimate {
    const rawTitle = input.title;
    if (rawTitle !== undefined && rawTitle !== null && typeof rawTitle !== 'string') {
      throw httpError(400, 'title must be a string');
    }
    const rawBody = input.body;
    if (rawBody !== undefined && rawBody !== null && typeof rawBody !== 'string') {
      throw httpError(400, 'body must be a string');
    }
    return this.buildEstimate(typeof rawTitle === 'string' ? rawTitle : '', typeof rawBody === 'string' ? rawBody : null);
  }

  private estimateTaskRecord(task: KanbanTask): KanbanTaskEstimate {
    return this.buildEstimate(task.title, task.body);
  }

  private retryStatusForRun(board: BoardState, task: KanbanTask): string {
    const runId = task.current_run_id;
    if (runId == null) return 'ready';
    const claimed = [...board.events].reverse()
      .find((event) => event.task_id === task.id && event.kind === 'claimed' && event.run_id === runId);
    return claimed?.payload?.source_status === 'review' ? 'review' : 'ready';
  }

  private reclaimOnBoard(board: BoardState, taskId: string, reason: string | null): { ok: boolean } {
    const task = board.tasks.get(taskId);
    if (!task) return { ok: false };
    if (task.status !== 'running' && task.claim_lock === null) return { ok: false };
    if (!['running', 'ready', 'blocked'].includes(task.status)) return { ok: false };
    const prevLock = task.claim_lock;
    const retryStatus = this.retryStatusForRun(board, task);
    const eventRunId = task.current_run_id ?? null;
    const active = eventRunId != null
      ? board.runs.find((run) => run.id === eventRunId && run.task_id === taskId && run.ended_at === null)
      : undefined;
    const pid = task.worker_pid ?? null;
    const hostLocal = pid !== null && !!prevLock;
    const termination = {
      prev_pid: pid, host_local: hostLocal, termination_attempted: hostLocal, terminated: hostLocal, sigkill: false,
    };
    task.status = retryStatus;
    task.claim_lock = null;
    task.claim_expires = null;
    task.worker_pid = null;
    task.current_run_id = null;
    task.consecutive_failures = 0;
    task.last_failure_error = null;
    if (active) {
      active.ended_at = nowSec();
      active.status = 'reclaimed';
      active.outcome = 'reclaimed';
      active.summary = null;
      active.error = reason ? `manual_reclaim: ${reason}` : `manual_reclaim lock=${prevLock ?? 'None'}`;
      active.metadata = termination;
      active.claim_expires = null;
    }
    this.appendEvent(board, taskId, 'reclaimed', {
      manual: true, reason, prev_lock: prevLock, retry_status: retryStatus, ...termination,
    }, eventRunId);
    return { ok: true };
  }

  private reclaimTaskApi(board: BoardState, taskId: string, body: Record<string, unknown>): KanbanReclaimResult {
    const reason = optionalBodyString(body, 'reason');
    if (!this.reclaimOnBoard(board, taskId, reason).ok) {
      throw httpError(409, `cannot reclaim ${taskId}: not in a claimable state (not running, or unknown id)`);
    }
    return { ok: true, task_id: taskId };
  }

  private terminateRunApi(board: BoardState, runId: number, body: Record<string, unknown>): KanbanRunTerminateResult {
    const run = this.requireRun(board, runId);
    if (run.ended_at !== null) throw httpError(409, `run ${runId} already ended`);
    const reason = optionalBodyString(body, 'reason');
    if (!this.reclaimOnBoard(board, run.task_id, reason).ok) {
      throw httpError(409, `cannot terminate run ${runId}: task ${run.task_id} is no longer in a reclaimable state`);
    }
    return { ok: true, run_id: runId, task_id: run.task_id };
  }

  private specificationFor(task: KanbanTask): { title: string; body: string } {
    const title = task.title.trim();
    const existing = (task.body ?? '').trim();
    return {
      title,
      body: [
        '## 目的',
        `${title} を実現する。`,
        '',
        '## 背景・詳細',
        existing || '（元のメモなし）',
        '',
        '## 完了条件',
        '- 内容を確認し、関係者に共有する',
      ].join('\n'),
    };
  }

  private specifyTaskApi(board: BoardState, taskId: string, body: Record<string, unknown>): KanbanSpecifyResult {
    const author = optionalBodyString(body, 'author')?.trim() || DEFAULT_ATTACHMENT_AUTHOR;
    const task = board.tasks.get(taskId);
    if (!task) return { ok: false, task_id: taskId, reason: 'unknown task id', new_title: null };
    if (task.status !== 'triage') {
      return {
        ok: false, task_id: taskId, reason: `task is not in triage (status=${pyRepr(task.status)})`, new_title: null,
      };
    }
    const spec = this.specificationFor(task);
    const changed: string[] = [];
    if (spec.title !== task.title) {
      task.title = spec.title;
      changed.push('title');
    }
    if (spec.body !== (task.body ?? '')) {
      task.body = spec.body;
      changed.push('body');
    }
    task.status = 'todo';
    if (changed.length) {
      this.addComment(board, taskId, author, `Specified — updated ${changed.join(', ')} and promoted to todo.`);
    }
    this.appendEvent(board, taskId, 'specified', changed.length ? { changed_fields: changed } : null);
    this.recomputeReady(board);
    return { ok: true, task_id: taskId, reason: 'specified', new_title: spec.title };
  }

  private reassignTaskApi(board: BoardState, taskId: string, body: Record<string, unknown>): KanbanReassignResult {
    const profileRaw = optionalBodyString(body, 'profile');
    const reclaimFirst = body.reclaim_first === true;
    const reason = optionalBodyString(body, 'reason');
    if (reclaimFirst) this.reclaimOnBoard(board, taskId, reason || 'reassign');
    const task = board.tasks.get(taskId);
    if (!task || (task.status === 'running' && task.claim_lock !== null)) {
      throw httpError(409, `cannot reassign ${taskId}: unknown id, or still running (pass reclaim_first=true to release the claim first)`);
    }
    const target = profileRaw ? canonicalAssignee(profileRaw) : null;
    const from = task.assignee;
    if (from !== target) {
      task.assignee = target;
      task.consecutive_failures = 0;
      task.last_failure_error = null;
    } else {
      task.assignee = target;
    }
    this.appendEvent(board, task.id, 'assigned', { assignee: target, from });
    return { ok: true, task_id: taskId, assignee: profileRaw || null };
  }

  private decomposeTaskApi(board: BoardState, taskId: string, body: Record<string, unknown>): KanbanDecomposeResult {
    const author = optionalBodyString(body, 'author')?.trim() || DEFAULT_ATTACHMENT_AUTHOR;
    const task = board.tasks.get(taskId);
    if (!task) return { ok: false, task_id: taskId, reason: 'unknown task id', fanout: false, child_ids: [], new_title: null };
    if (task.status !== 'triage') {
      return {
        ok: false, task_id: taskId, reason: `task is not in triage (status=${pyRepr(task.status)})`,
        fanout: false, child_ids: [], new_title: null,
      };
    }
    if (board.events.some((event) => event.task_id === taskId && event.kind === 'decomposed')) {
      return {
        ok: false, task_id: taskId, reason: 'task already decomposed or moved out of triage',
        fanout: false, child_ids: [], new_title: null,
      };
    }
    const rootTitle = task.title.trim();
    const specs: Array<{ title: string; body: string; parents: number[] }> = [
      { title: `${rootTitle} — 下調べ`, body: `${rootTitle}に必要な情報を集め、方針をメモにまとめる。`, parents: [] },
      { title: `${rootTitle} — 作業`, body: `下調べのメモをもとに、${rootTitle}を進める。`, parents: [0] },
      { title: `${rootTitle} — 確認`, body: `作業の結果を確認し、抜けや誤りがないか見直す。`, parents: [1] },
    ];
    // Mirror `kanban_decompose._load_routing`: explicit config if it names an
    // existing profile, else the root's assignee, else the active profile.
    const rows = this.profileRows();
    const active = rows.find((row) => row.is_default)?.name ?? rows[0]?.name ?? 'default';
    const profileNames = rows.map((row) => row.name);
    const matchProfile = (raw: string | null | undefined): string | null => {
      const value = (raw ?? '').trim();
      if (!value) return null;
      return profileNames.find((name) => name.toLowerCase() === value.toLowerCase()) ?? null;
    };
    const rootAssignee = matchProfile(task.assignee);
    const resolveRoute = (raw: string): string => matchProfile(raw) ?? rootAssignee ?? active;
    const orchestrator = resolveRoute(this.orchestration.orchestrator_profile);
    const defaultAssignee = resolveRoute(this.orchestration.default_assignee);
    const autoPromote = this.orchestration.auto_promote_children !== false;
    const rootKind = task.workspace_kind || 'scratch';
    const at = nowSec();
    const childIds: string[] = [];
    for (const spec of specs) {
      const id = this.allocateTaskId(board);
      const childKind = rootKind;
      const childPath = childKind === 'worktree' ? null : task.workspace_path ?? null;
      board.tasks.set(id, makeTask({
        id, title: spec.title, body: spec.body, assignee: defaultAssignee, status: 'todo', priority: 0,
        tenant: task.tenant, created_by: author, created_at: at,
        workspace_kind: childKind, workspace_path: childPath,
      }));
      childIds.push(id);
      this.appendEvent(board, id, 'created', { by: author, from_decompose_of: taskId });
    }
    specs.forEach((spec, idx) => {
      for (const pIdx of spec.parents) {
        const parentId = childIds[pIdx];
        const childId = childIds[idx];
        if (!parentId || !childId || parentId === childId) continue;
        if (!board.links.some((edge) => edge.parent === parentId && edge.child === childId)) {
          board.links.push({ parent: parentId, child: childId });
        }
        this.appendEvent(board, childId, 'linked', { parent: parentId, child: childId });
      }
    });
    for (const childId of childIds) {
      if (!board.links.some((edge) => edge.parent === childId && edge.child === taskId)) {
        board.links.push({ parent: childId, child: taskId });
      }
    }
    task.status = 'todo';
    task.assignee = orchestrator;
    this.addComment(board, taskId, author, `Decomposed into ${childIds.join(', ')}. Root will wake when all children complete.`, at);
    this.appendEvent(board, taskId, 'decomposed', { child_ids: childIds, root_assignee: orchestrator });
    if (autoPromote) this.recomputeReady(board);
    return {
      ok: true, task_id: taskId, reason: `decomposed into ${childIds.length} children`,
      fanout: true, child_ids: childIds, new_title: null,
    };
  }

  private allocateTaskId(board: BoardState): string {
    return `t_${(++board.nextTask).toString(16).padStart(8, '0')}`;
  }

  private activeProfileName(): string {
    const rows = this.profileRows();
    return rows.find((row) => row.is_default)?.name ?? rows[0]?.name ?? 'default';
  }

  // ---------------------------------------------------------------- bulk operations (POST /tasks/bulk)

  private archiveForBulk(board: BoardState, task: KanbanTask): boolean {
    if (task.status === 'archived' || !DEFAULT_WORKFLOW.columns.some((c) => c.key === task.status)) return false;
    const runId = this.endRun(board, task, 'reclaimed', 'reclaimed', 'task archived with run still active');
    task.status = 'archived';
    task.claim_lock = null;
    task.claim_expires = null;
    task.worker_pid = null;
    this.appendEvent(board, task.id, 'archived', null, runId);
    this.recomputeReady(board);
    return true;
  }

  /** Bulk status applies the server's per-verb effects, returning the per-id error text (null = ok). */
  private bulkApplyStatus(board: BoardState, task: KanbanTask, body: Record<string, unknown>, target: string): string | null {
    if (target === 'running') return RUNNING_DIRECT_MSG;
    if (!DEFAULT_WORKFLOW.columns.some((c) => c.key === target)) return `unknown status ${pyRepr(target)}`;
    const blockers = this.openParents(board, task.id);
    if ((target === 'ready' || target === 'done' || target === 'review') && blockers.length) {
      if (target === 'ready') return "transition to 'ready' refused";
      return this.unsatisfiedParentMessage(task.id, target, blockers);
    }
    try {
      this.applyStatus(board, task, body, target);
      return null;
    } catch (e) {
      const detail = errorDetail(e);
      if (!detail) return `transition to ${pyRepr(target)} refused`;
      if (/^status transition to .* not valid from current state$/.test(detail)) {
        return `transition to ${pyRepr(target)} refused`;
      }
      return detail;
    }
  }

  // Reproducible seeded partial failures:
  // - `t_f6a7b8c9` (running, claimed) refuses bulk assignee unless reclaim_first=true;
  // - `t_b2c3d4e5` (todo child of review `t_c3d4e5f6`) refuses bulk status ready;
  // - `t_d0e1f2a3` (archived) refuses model/reasoning overrides (priority still applies).
  private bulkTasksApi(board: BoardState, input: Record<string, unknown>): { results: Array<{ id: string; ok: boolean; error?: string }> } {
    if (!Array.isArray(input.ids) || input.ids.some((id) => typeof id !== 'string')) {
      throw httpError(422, 'ids must be a list of strings');
    }
    const ids = (input.ids as string[]).filter((id) => !!id);
    if (!ids.length) throw httpError(400, 'ids is required');

    const optionalBool = (key: string, fallback: boolean): boolean => {
      const raw = input[key];
      if (raw === undefined || raw === null) return fallback;
      if (typeof raw !== 'boolean') throw httpError(422, `${key} must be a boolean`);
      return raw;
    };
    const optionalString = (key: string): string | null => {
      const raw = input[key];
      if (raw === undefined || raw === null) return null;
      if (typeof raw !== 'string') throw httpError(422, `${key} must be a string`);
      return raw;
    };
    if (input.priority !== undefined && input.priority !== null
      && (typeof input.priority !== 'number' || !Number.isFinite(input.priority))) {
      throw httpError(422, 'priority must be an integer');
    }
    const priority = typeof input.priority === 'number' ? Math.trunc(input.priority) : null;
    if (input.metadata !== undefined && input.metadata !== null
      && (typeof input.metadata !== 'object' || Array.isArray(input.metadata))) {
      throw httpError(422, 'metadata must be a dict');
    }
    const metadata = input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
      ? input.metadata as Record<string, unknown> : null;

    const status = optionalString('status');
    const assigneeRaw = optionalString('assignee');
    const resultText = optionalString('result');
    const summaryText = optionalString('summary');
    const archive = optionalBool('archive', false);
    const reclaimFirst = optionalBool('reclaim_first', false);
    const clearModel = optionalBool('clear_model_override', false);
    const modelRaw = optionalString('model_override');
    const providerRaw = optionalString('provider_override');
    const clearReasoning = optionalBool('clear_reasoning_effort', false);
    const reasoningRaw = optionalString('reasoning_effort');

    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of ids) {
      const entry: { id: string; ok: boolean; error?: string } = { id, ok: true };
      const fail = (message: string) => { entry.ok = false; entry.error = message; };
      const task = board.tasks.get(id);
      if (!task) {
        fail('not found');
        results.push(entry);
        continue;
      }
      if (archive) {
        if (!this.archiveForBulk(board, task)) fail('archive refused');
      }
      if (status !== null && !archive) {
        const statusBody: Record<string, unknown> = {
          ...(resultText !== null ? { result: resultText } : {}),
          ...(summaryText !== null ? { summary: summaryText } : {}),
          ...(metadata !== null ? { metadata } : {}),
          ...(assigneeRaw !== null ? { assignee: assigneeRaw } : {}),
        };
        const message = this.bulkApplyStatus(board, task, statusBody, status);
        if (message) fail(message);
      }
      if (assigneeRaw !== null) {
        const target = assigneeRaw.trim() ? canonicalAssignee(assigneeRaw) : null;
        if (reclaimFirst) this.reclaimOnBoard(board, task.id, 'reassign');
        try {
          this.assignTask(board, task, target);
        } catch (e) {
          fail(errorDetail(e) ?? 'assign refused');
        }
      }
      if (priority !== null) {
        task.priority = priority;
        this.appendEvent(board, task.id, 'reprioritized', { priority: task.priority });
      }
      if (clearModel || modelRaw !== null) {
        if (task.status === 'archived') {
          fail(`cannot set model override on archived task ${task.id}`);
        } else {
          try {
            const newModel = clearModel ? null : trimOrNull(modelRaw);
            const provider = trimOrNull(providerRaw);
            if (provider && !newModel) throw httpError(400, 'provider_override requires a model_override');
            task.model_override = newModel;
            task.provider_override = newModel ? provider : null;
            this.appendEvent(board, task.id, 'model_override_set', {
              model: task.model_override, provider: task.provider_override,
            });
          } catch (e) {
            fail(errorDetail(e) ?? 'model override refused');
          }
        }
      }
      if (clearReasoning || reasoningRaw !== null) {
        if (task.status === 'archived') {
          fail(`cannot set reasoning effort on archived task ${task.id}`);
        } else {
          try {
            const effort = clearReasoning ? null : normalizeReasoning(reasoningRaw);
            task.reasoning_effort = effort;
            this.appendEvent(board, task.id, 'reasoning_effort_set', { reasoning_effort: task.reasoning_effort });
          } catch (e) {
            fail(errorDetail(e) ?? 'reasoning override refused');
          }
        }
      }
      results.push(entry);
    }
    return { results };
  }

  // ---------------------------------------------------------------- comments / links / attachments API

  private addCommentApi(board: BoardState, taskId: string, input: Record<string, unknown>): { ok: true } {
    const rawBody = typeof input.body === 'string' ? input.body : '';
    // Mirror the endpoint: blank-body 400 happens before the task lookup.
    if (!rawBody.trim()) throw httpError(400, 'body is required');
    if (!board.tasks.has(taskId)) throw httpError(404, `task ${taskId} not found`);
    const author = typeof input.author === 'string' && input.author.trim()
      ? input.author.trim() : DEFAULT_ATTACHMENT_AUTHOR;
    this.addComment(board, taskId, author, rawBody.trim());
    this.appendEvent(board, taskId, 'commented', { author, len: rawBody.length });
    return { ok: true };
  }

  private linkWouldCycle(board: BoardState, parentId: string, childId: string): boolean {
    const seen = new Set<string>();
    const stack = [childId];
    while (stack.length) {
      const node = stack.pop()!;
      if (node === parentId) return true;
      if (seen.has(node)) continue;
      seen.add(node);
      for (const edge of board.links) if (edge.parent === node) stack.push(edge.child);
    }
    return false;
  }

  private addLinkApi(board: BoardState, parentRaw: unknown, childRaw: unknown): { ok: true; gated: boolean } {
    if (typeof parentRaw !== 'string' || typeof childRaw !== 'string') {
      throw httpError(400, 'parent_id and child_id are required');
    }
    const parentId = parentRaw.trim();
    const childId = childRaw.trim();
    if (!parentId || !childId) throw httpError(400, 'parent_id and child_id are required');
    if (parentId === childId) throw httpError(400, 'a task cannot depend on itself');
    const missing = [parentId, childId].filter((id, index, list) => !board.tasks.has(id) && list.indexOf(id) === index);
    if (missing.length) throw httpError(400, `unknown task(s): ${missing.join(', ')}`);
    const child = board.tasks.get(childId)!;
    if (child.status === 'running') {
      throw httpError(400, `cannot link ${parentId} -> ${childId}: child is already running`);
    }
    if (this.linkWouldCycle(board, parentId, childId)) {
      throw httpError(400, `linking ${parentId} -> ${childId} would create a cycle`);
    }
    if (!board.links.some((edge) => edge.parent === parentId && edge.child === childId)) {
      board.links.push({ parent: parentId, child: childId });
    }
    const parent = board.tasks.get(parentId)!;
    let gated = false;
    if (parent.status !== 'done' && parent.status !== 'archived' && child.status === 'ready') {
      child.status = 'todo';
      gated = true;
      this.appendEvent(board, childId, 'dependency_wait', {
        reason: 'parent_not_done', demoted: true, parent: parentId,
      });
    }
    this.appendEvent(board, childId, 'linked', { parent: parentId, child: childId });
    return { ok: true, gated };
  }

  private removeLinkApi(board: BoardState, parentId: string, childId: string): { ok: boolean } {
    const index = board.links.findIndex((edge) => edge.parent === parentId && edge.child === childId);
    if (index < 0) return { ok: false };
    board.links.splice(index, 1);
    this.appendEvent(board, childId, 'unlinked', { parent: parentId, child: childId });
    this.recomputeReady(board);
    return { ok: true };
  }

  private listAttachments(board: BoardState, taskId: string): { attachments: KanbanAttachment[] } {
    if (!board.tasks.has(taskId)) throw httpError(404, `task ${taskId} not found`);
    return {
      attachments: board.attachments.filter((a) => a.task_id === taskId)
        .sort((a, b) => a.created_at - b.created_at || a.id - b.id),
    };
  }

  private async uploadAttachmentAsync(board: BoardState, taskId: string, init?: RequestInit): Promise<Response> {
    if (!board.tasks.has(taskId)) throw httpError(404, `task ${taskId} not found`);
    const upload = await readMultipartUpload(init?.body, init);
    if (!upload) throw httpError(400, 'file is required');
    const safeName = safeAttachmentName(upload.filename);
    if (!safeName) throw httpError(400, 'invalid attachment filename');
    if (upload.bytes.byteLength > KANBAN_ATTACHMENT_MAX_BYTES) {
      throw httpError(413, `attachment exceeds ${KANBAN_ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB limit`);
    }
    const filename = collisionFreeName(board, taskId, safeName);
    const uploadedBy = upload.uploadedBy ?? DEFAULT_ATTACHMENT_AUTHOR;
    const attachment = this.storeAttachment(board, taskId, filename, upload.contentType, upload.bytes, uploadedBy);
    this.appendEvent(board, taskId, 'attached', {
      filename, size: upload.bytes.byteLength, by: uploadedBy,
    });
    return new Response(JSON.stringify({ attachment }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  private downloadAttachment(board: BoardState, attachmentId: number): Response {
    const attachment = board.attachments.find((a) => a.id === attachmentId);
    if (!attachment) throw httpError(404, 'attachment not found');
    const bytes = board.attachmentFiles.get(attachmentId);
    if (!bytes) throw httpError(404, 'attachment file missing on disk');
    const asciiName = /^[\x20-\x7e]+$/.test(attachment.filename) && !/["\\]/.test(attachment.filename)
      ? attachment.filename : 'attachment';
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': attachment.content_type || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
        'Content-Length': String(bytes.byteLength),
      },
    });
  }

  private deleteAttachmentApi(board: BoardState, attachmentId: number): { ok: true; id: number } {
    const index = board.attachments.findIndex((a) => a.id === attachmentId);
    if (index < 0) throw httpError(404, 'attachment not found');
    const [attachment] = board.attachments.splice(index, 1);
    board.attachmentFiles.delete(attachmentId);
    this.appendEvent(board, attachment!.task_id, 'attachment_removed', { filename: attachment!.filename });
    return { ok: true, id: attachmentId };
  }

  // ---------------------------------------------------------------- small event/run helpers

  private appendEvent(board: BoardState, taskId: string, kind: string, payload: Record<string, unknown> | null, runId: number | null = null): KanbanEvent {
    const event: KanbanEvent = {
      id: board.nextEvent++, task_id: taskId, kind, payload, created_at: nowSec(), run_id: runId,
    };
    board.events.push(event);
    return event;
  }

  private addComment(board: BoardState, taskId: string, author: string, body: string, createdAt = nowSec()): KanbanComment {
    const comment: KanbanComment = { id: board.nextComment++, task_id: taskId, author, body, created_at: createdAt };
    board.comments.push(comment);
    return comment;
  }

  private storeAttachment(board: BoardState, taskId: string, filename: string, contentType: string, bytes: Uint8Array<ArrayBuffer>, uploadedBy: string, createdAt = nowSec()): KanbanAttachment {
    const id = board.nextAttachment++;
    const attachment: KanbanAttachment = {
      id, task_id: taskId, filename, content_type: contentType, size: bytes.byteLength,
      uploaded_by: uploadedBy, stored_path: `/demo/attachments/${taskId}/${filename}`, created_at: createdAt,
    };
    board.attachments.push(attachment);
    board.attachmentFiles.set(id, bytes);
    return attachment;
  }

  private addAttachment(board: BoardState, taskId: string, filename: string, contentType: string, content: string, uploadedBy: string, createdAt = nowSec()): KanbanAttachment {
    const bytes = new TextEncoder().encode(content);
    return this.storeAttachment(board, taskId, filename, contentType, new Uint8Array(bytes), uploadedBy, createdAt);
  }

  private addRun(board: BoardState, taskId: string, p: Partial<KanbanRun> = {}): KanbanRun {
    const startedAt = p.started_at ?? nowSec();
    const run: KanbanRun = {
      id: p.id ?? board.nextRun++,
      task_id: taskId,
      profile: p.profile ?? null,
      step_key: p.step_key ?? null,
      status: p.status ?? 'running',
      claim_lock: p.claim_lock ?? null,
      claim_expires: p.claim_expires ?? null,
      worker_pid: p.worker_pid ?? null,
      max_runtime_seconds: p.max_runtime_seconds ?? null,
      last_heartbeat_at: p.last_heartbeat_at ?? null,
      started_at: startedAt,
      ended_at: p.ended_at ?? null,
      outcome: p.outcome ?? null,
      summary: p.summary ?? null,
      metadata: p.metadata ?? null,
      error: p.error ?? null,
    };
    board.runs.push(run);
    return run;
  }

  private activeRun(board: BoardState, task: KanbanTask): KanbanRun | undefined {
    if (task.current_run_id == null) return undefined;
    return board.runs.find((r) => r.task_id === task.id && r.id === task.current_run_id && r.ended_at == null);
  }

  private endRun(board: BoardState, task: KanbanTask, outcome: string, status: string, summary: string | null): number | null {
    const active = this.activeRun(board, task);
    if (!active) return null;
    active.ended_at = nowSec();
    active.outcome = outcome;
    active.status = status;
    active.summary = summary ?? active.summary;
    task.current_run_id = null;
    return active.id;
  }

  private synthesizeRun(board: BoardState, task: KanbanTask, outcome: string, status: string, summary: string | null, profile?: string | null): number {
    const at = nowSec();
    const run = this.addRun(board, task.id, {
      profile: profile ?? task.assignee ?? null, status, outcome, summary,
      started_at: task.started_at ?? at, ended_at: at,
    });
    return run.id;
  }

  // ---------------------------------------------------------------- links / parents

  private openParents(board: BoardState, taskId: string): KanbanTask[] {
    return board.links.filter((l) => l.child === taskId)
      .map((l) => board.tasks.get(l.parent))
      .filter((t): t is KanbanTask => !!t && t.status !== 'done' && t.status !== 'archived')
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  private parentsSatisfied(board: BoardState, taskId: string): boolean {
    return this.openParents(board, taskId).length === 0;
  }

  private linkParentBlockMessage(board: BoardState, taskId: string): string {
    const names = this.openParents(board, taskId)
      .map((p) => `${pyRepr(p.title)} (${p.id}, status=${p.status})`).join(', ');
    return `Cannot move to 'ready': blocked by parent(s) not done — ${names}`;
  }

  private unsatisfiedParentMessage(taskId: string, target: string, blockers: KanbanTask[]): string {
    const detail = blockers.map((p) => `${p.id} (${p.status})`).join(', ');
    return `cannot move ${taskId} to ${pyRepr(target)}: unsatisfied parent dependencies: ${detail}; complete the parents first (done or archived)`;
  }

  /** Promote `todo` children whose parents are all done/archived (Hermes recompute_ready). */
  private recomputeReady(board: BoardState): void {
    for (const task of board.tasks.values()) {
      if (task.status !== 'todo' || !this.parentsSatisfied(board, task.id)) continue;
      task.status = 'ready';
      this.appendEvent(board, task.id, 'promoted', null);
    }
  }

  private setLink(board: BoardState, parentId: string, childId: string): void {
    if (parentId === childId) throw httpError(400, 'a task cannot be its own parent');
    if (board.links.some((l) => l.parent === parentId && l.child === childId)) return;
    board.links.push({ parent: parentId, child: childId });
  }

  // ---------------------------------------------------------------- create

  private createTask(board: BoardState, input: Record<string, unknown>): { task: KanbanTask } {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title) throw httpError(400, 'title is required');
    if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') {
      throw httpError(400, 'body must be a string');
    }
    if (input.priority !== undefined && input.priority !== null && (typeof input.priority !== 'number' || !Number.isFinite(input.priority))) {
      throw httpError(400, 'priority must be an integer');
    }
    const priority = typeof input.priority === 'number' ? Math.trunc(input.priority) : 0;

    const assignee = canonicalAssignee(input.assignee);
    const tenantInput = trimOrNull(input.tenant);

    const workspaceKindRaw = input.workspace_kind;
    if (workspaceKindRaw !== undefined && workspaceKindRaw !== null && typeof workspaceKindRaw !== 'string') {
      throw httpError(400, 'workspace_kind must be a string');
    }
    const explicitWorkspaceKind = typeof workspaceKindRaw === 'string' && workspaceKindRaw.trim() ? workspaceKindRaw.trim() : null;
    if (explicitWorkspaceKind !== null && !(WORKSPACE_KINDS as readonly string[]).includes(explicitWorkspaceKind)) {
      throw httpError(400, `workspace_kind must be one of ${JSON.stringify([...WORKSPACE_KINDS].sort())}, got ${pyRepr(explicitWorkspaceKind)}`);
    }
    let workspaceKind = explicitWorkspaceKind ?? 'scratch';
    let workspacePath = typeof input.workspace_path === 'string' && input.workspace_path.trim() ? input.workspace_path.trim() : null;

    // Mirror `create_task`: an omitted `project_id` inherits the board's scoped
    // project unless `workspace_kind` was explicitly `scratch`; resolving a
    // project for a scratch task upgrades it to a worktree in the project repo.
    const projectProvided = input.project_id !== undefined && input.project_id !== null;
    let projectId = trimOrNull(input.project_id);
    if (!projectProvided && workspaceKindRaw !== 'scratch') {
      projectId = trimOrNull(board.meta.project_id);
    }
    let resolvedProject: (typeof DEMO_PROJECTS)[number] | null = null;
    if (projectId) {
      resolvedProject = DEMO_PROJECTS.find((project) => project.id === projectId || project.slug === projectId) ?? null;
      projectId = resolvedProject?.id ?? null;
      if (resolvedProject?.primary_path && workspaceKind === 'scratch') workspaceKind = 'worktree';
    }

    if (input.skills !== undefined && input.skills !== null && !Array.isArray(input.skills)) {
      throw httpError(400, 'skills must be a list');
    }
    let skills: string[] | null = null;
    if (Array.isArray(input.skills)) {
      const cleaned: string[] = [];
      for (const raw of input.skills) {
        if (typeof raw !== 'string') continue;
        const name = raw.trim();
        if (!name) continue;
        if (name.includes(',')) {
          throw httpError(400, `skill name cannot contain comma: ${pyRepr(name)} (pass a list of separate names instead of a comma-joined string)`);
        }
        if (!cleaned.includes(name)) cleaned.push(name);
      }
      skills = cleaned;
    }

    const modelRaw = trimOrNull(input.model_override);
    const providerRaw = trimOrNull(input.provider_override);
    if (providerRaw && !modelRaw) throw httpError(400, 'provider_override requires a model_override');
    const reasoning = normalizeReasoning(input.reasoning_effort);

    const triage = input.triage === true;
    const parents = Array.isArray(input.parents)
      ? [...new Set(input.parents.filter((v): v is string => typeof v === 'string' && !!v.trim()).map((v) => v.trim()))]
      : [];
    if (input.parents !== undefined && input.parents !== null && !Array.isArray(input.parents)) {
      throw httpError(400, 'parents must be a list');
    }

    const idempotencyKey = trimOrNull(input.idempotency_key);
    if (idempotencyKey) {
      for (const existing of board.tasks.values()) {
        if (existing.idempotency_key === idempotencyKey && existing.status !== 'archived') {
          return { task: this.taskView(board, existing, false) };
        }
      }
    }

    const missing = parents.filter((pid) => !board.tasks.has(pid));
    if (missing.length) throw httpError(400, `unknown parent task(s): ${missing.join(', ')}`);
    const parentTasks = parents.map((pid) => board.tasks.get(pid)!);

    const nowAt = nowSec();
    let status: string;
    if (triage) status = 'triage';
    else if (parentTasks.some((p) => p.status !== 'done' && p.status !== 'archived')) status = 'todo';
    else status = 'ready';

    const tenant = tenantInput ?? parentTasks.find((p) => p.tenant)?.tenant ?? null;
    const taskId = this.allocateTaskId(board);
    if (workspacePath === null) {
      if (resolvedProject?.primary_path && workspaceKind === 'worktree') {
        workspacePath = `${resolvedProject.primary_path.replace(/\/+$/, '')}/.worktrees/${taskId}`;
      } else if (workspaceKind === 'dir' || workspaceKind === 'worktree') {
        workspacePath = trimOrNull(board.meta.default_workdir);
      }
    }
    const task = makeTask({
      id: taskId, title, body: typeof input.body === 'string' ? input.body : null,
      assignee, status, priority, tenant, created_by: 'demo', created_at: nowAt,
      workspace_kind: workspaceKind, workspace_path: workspacePath,
      idempotency_key: idempotencyKey,
      max_runtime_seconds: typeof input.max_runtime_seconds === 'number' && Number.isFinite(input.max_runtime_seconds)
        ? Math.trunc(input.max_runtime_seconds) : null,
      skills,
      goal_mode: input.goal_mode === true,
      goal_max_turns: typeof input.goal_max_turns === 'number' && Number.isFinite(input.goal_max_turns)
        ? Math.trunc(input.goal_max_turns) : null,
      model_override: modelRaw,
      provider_override: modelRaw ? providerRaw : null,
      reasoning_effort: reasoning,
      project_id: projectId,
      scheduled_until: null,
    });
    board.tasks.set(taskId, task);
    for (const pid of parents) this.setLink(board, pid, taskId);

    this.appendEvent(board, taskId, 'created', {
      assignee, status, parents, creator_task_id: null, tenant, workspace_kind: workspaceKind,
      workspace_path: workspacePath, branch_name: null, project_id: task.project_id,
      skills: skills && skills.length ? skills : null,
      goal_mode: task.goal_mode ? true : null,
      model_override: task.model_override ?? null, provider_override: task.provider_override ?? null,
    });
    if (status === 'todo') {
      const gating = parentTasks.find((p) => p.status !== 'done' && p.status !== 'archived');
      if (gating) this.appendEvent(board, taskId, 'dependency_wait', { reason: 'parent_not_done', parent: gating.id });
    }
    return { task: this.taskView(board, task, false) };
  }

  // ---------------------------------------------------------------- patch

  private patchTask(board: BoardState, taskId: string, body: Record<string, unknown>): { task: KanbanTask } {
    const task = board.tasks.get(taskId);
    if (!task) throw httpError(404, `task ${taskId} not found`);
    if (body.status !== undefined && body.status !== null && typeof body.status !== 'string') {
      throw httpError(400, 'status must be a string');
    }
    const statusTarget = typeof body.status === 'string' ? body.status : undefined;

    if (body.assignee !== undefined && body.assignee !== null && typeof body.assignee !== 'string') {
      throw httpError(400, 'assignee must be a string');
    }
    const hasAssignee = typeof body.assignee === 'string';
    const deferredReviewAssignee = statusTarget === 'review' && hasAssignee;

    // 1. assignee (applied before status except for a combined review handoff)
    if (hasAssignee && !deferredReviewAssignee) {
      this.assignTask(board, task, canonicalAssignee(body.assignee));
    }

    // 2. status verb
    if (statusTarget !== undefined) {
      this.applyStatus(board, task, body, statusTarget);
      if (statusTarget === 'review' && deferredReviewAssignee && !canonicalAssignee(body.assignee)) {
        this.assignTask(board, task, null);
      }
    }

    // 3. model / provider override
    const wantsModelClear = body.clear_model_override === true;
    const wantsModelSet = body.model_override !== undefined && body.model_override !== null;
    if (wantsModelClear || wantsModelSet) {
      if (task.status === 'archived') throw httpError(404, 'task not found');
      const newModel = wantsModelClear ? null : trimOrNull(body.model_override);
      const provider = trimOrNull(body.provider_override);
      if (provider && !newModel) throw httpError(400, 'provider_override requires a model_override');
      task.model_override = newModel;
      task.provider_override = newModel ? provider : null;
      this.appendEvent(board, task.id, 'model_override_set', { model: task.model_override, provider: task.provider_override });
    }

    // 4. reasoning effort (`"none"` is a real value: thinking OFF)
    const wantsReasoningClear = body.clear_reasoning_effort === true;
    const wantsReasoningSet = body.reasoning_effort !== undefined && body.reasoning_effort !== null;
    if (wantsReasoningClear || wantsReasoningSet) {
      if (task.status === 'archived') throw httpError(404, 'task not found');
      const effort = wantsReasoningClear ? null : normalizeReasoning(body.reasoning_effort);
      task.reasoning_effort = effort;
      this.appendEvent(board, task.id, 'reasoning_effort_set', { reasoning_effort: task.reasoning_effort });
    }

    // 5. priority
    if (body.priority !== undefined && body.priority !== null) {
      if (typeof body.priority !== 'number' || !Number.isFinite(body.priority)) {
        throw httpError(400, 'priority must be an integer');
      }
      task.priority = Math.trunc(body.priority);
      this.appendEvent(board, task.id, 'reprioritized', { priority: task.priority });
    }

    // 6. title / body
    if (body.title !== undefined && body.title !== null) {
      if (typeof body.title !== 'string') throw httpError(400, 'title must be a string');
      if (!body.title.trim()) throw httpError(400, 'title cannot be empty');
    }
    if (body.body !== undefined && body.body !== null && typeof body.body !== 'string') {
      throw httpError(400, 'body must be a string');
    }
    if ((body.title !== undefined && body.title !== null) || (body.body !== undefined && body.body !== null)) {
      if (typeof body.title === 'string') task.title = body.title.trim();
      if (typeof body.body === 'string') task.body = body.body;
      this.appendEvent(board, task.id, 'edited', null);
    }
    return { task: this.taskView(board, task, false) };
  }

  private assignTask(board: BoardState, task: KanbanTask, assignee: string | null): void {
    if (task.status === 'running') {
      throw httpError(409, `cannot reassign ${task.id}: currently running (claimed). Wait for completion or reclaim the stale lock first.`);
    }
    const from = task.assignee;
    task.assignee = assignee;
    this.appendEvent(board, task.id, 'assigned', { assignee, from });
  }

  private applyStatus(board: BoardState, task: KanbanTask, body: Record<string, unknown>, target: string): void {
    const from = task.status;
    if (target === 'running') throw httpError(400, RUNNING_DIRECT_MSG);

    if (target === 'archived') {
      if (from === 'archived' || !DEFAULT_WORKFLOW.columns.some((c) => c.key === from)) {
        throw httpError(409, `status transition to ${pyRepr(target)} not valid from current state`);
      }
      const runId = this.endRun(board, task, 'reclaimed', 'reclaimed', 'task archived with run still active');
      task.status = 'archived';
      task.claim_lock = null;
      task.claim_expires = null;
      task.worker_pid = null;
      this.appendEvent(board, task.id, 'archived', null, runId);
      this.recomputeReady(board);
      return;
    }

    if (!DEFAULT_WORKFLOW.columns.some((c) => c.key === target)) {
      throw httpError(400, `unknown status: ${target}`);
    }

    // Parent gates (named so the UI can show an actionable toast). Unblocking a
    // blocked/scheduled card (or reopening a review) lands in ``todo`` when parents
    // are still open instead of refusing; direct moves to ready are gated.
    if (target === 'done' || target === 'review') {
      const blockers = this.openParents(board, task.id);
      if (blockers.length) throw httpError(409, this.unsatisfiedParentMessage(task.id, target, blockers));
    }
    if (target === 'ready' && from !== 'blocked' && from !== 'scheduled' && from !== 'review') {
      const blockers = this.openParents(board, task.id);
      if (blockers.length) throw httpError(409, this.linkParentBlockMessage(board, task.id));
    }

    const manual = DEFAULT_WORKFLOW.manual[from] ?? [];
    if (from === target || !manual.includes(target)) {
      throw httpError(409, `status transition to ${pyRepr(target)} not valid from current state`);
    }

    switch (target) {
      case 'ready': return this.intoReady(board, task, from);
      case 'todo': return this.intoTodo(board, task, from);
      case 'triage': return this.intoStatusDirect(board, task, from, 'triage');
      case 'blocked': return this.intoBlocked(board, task, body);
      case 'scheduled': return this.intoScheduled(board, task, body);
      case 'review': return this.intoReview(board, task, body);
      case 'done': return this.intoDone(board, task, from, body);
      default: throw httpError(409, `status transition to ${pyRepr(target)} not valid from current state`);
    }
  }

  private clearClaim(task: KanbanTask): void {
    task.claim_lock = null;
    task.claim_expires = null;
    task.worker_pid = null;
  }

  private intoStatusDirect(board: BoardState, task: KanbanTask, from: string, status: string): void {
    const runId = from === 'running' && status !== 'running'
      ? this.endRun(board, task, 'reclaimed', 'reclaimed', `status changed to ${status} (dashboard/direct)`)
      : null;
    task.status = status;
    if (status !== 'running') this.clearClaim(task);
    this.appendEvent(board, task.id, 'status', { status, requested_status: status }, runId);
    if (status === 'ready' || status === 'review') this.recomputeReady(board);
  }

  private reopenReview(board: BoardState, task: KanbanTask): string {
    const landing = this.parentsSatisfied(board, task.id) ? 'ready' : 'todo';
    const reviewEvent = [...board.events].reverse().find((e) => e.task_id === task.id && e.kind === 'review_requested');
    const implementer = typeof reviewEvent?.payload?.implementer === 'string' ? reviewEvent.payload.implementer : null;
    this.endRun(board, task, 'reclaimed', 'reclaimed', 'review reopened');
    task.status = landing;
    this.clearClaim(task);
    task.current_run_id = null;
    if (implementer) task.assignee = implementer;
    const payload: Record<string, unknown> = { status: landing };
    if (implementer) payload.implementer = implementer;
    this.appendEvent(board, task.id, 'review_reopened', payload.status === 'ready' && !payload.implementer ? null : payload);
    return landing;
  }

  private intoReady(board: BoardState, task: KanbanTask, from: string): void {
    if (from === 'blocked' || from === 'scheduled') {
      const landing = this.parentsSatisfied(board, task.id) ? 'ready' : 'todo';
      this.endRun(board, task, 'reclaimed', 'reclaimed', null);
      task.status = landing;
      this.clearClaim(task);
      task.current_run_id = null;
      task.scheduled_until = null;
      this.appendEvent(board, task.id, 'unblocked', landing === 'ready' ? null : { status: landing });
      if (landing === 'ready') this.recomputeReady(board);
      return;
    }
    if (from === 'review') {
      this.reopenReview(board, task);
      return;
    }
    this.intoStatusDirect(board, task, from, 'ready');
  }

  private intoTodo(board: BoardState, task: KanbanTask, from: string): void {
    if (from === 'review') {
      // Hermes' known redirect: reopen_review_task ignores the requested destination
      // and lands ``ready`` when parents are satisfied.
      this.reopenReview(board, task);
      return;
    }
    this.intoStatusDirect(board, task, from, 'todo');
  }

  private intoBlocked(board: BoardState, task: KanbanTask, body: Record<string, unknown>): void {
    if (body.block_reason !== undefined && body.block_reason !== null && typeof body.block_reason !== 'string') {
      throw httpError(400, 'block_reason must be a string');
    }
    const reason = typeof body.block_reason === 'string' ? body.block_reason : null;
    const prevKind = task.block_kind ?? null;
    const prevRec = task.block_recurrences ?? 0;
    const recurrences = prevKind === null ? prevRec + 1 : 1;
    const runId = this.endRun(board, task, 'blocked', 'blocked', reason)
      ?? (substantive(reason) ? this.synthesizeRun(board, task, 'blocked', 'blocked', reason) : null);
    task.status = 'blocked';
    this.clearClaim(task);
    task.block_kind = null;
    task.block_recurrences = recurrences;
    this.appendEvent(board, task.id, 'blocked', { reason, kind: null, recurrences, source_status: 'ready' }, runId);
  }

  private intoScheduled(board: BoardState, task: KanbanTask, body: Record<string, unknown>): void {
    if (body.block_reason !== undefined && body.block_reason !== null && typeof body.block_reason !== 'string') {
      throw httpError(400, 'block_reason must be a string');
    }
    const reason = typeof body.block_reason === 'string' ? body.block_reason : null;
    let deadlineMs: number | null = null;
    if (reason !== null) {
      const marker = parseScheduledMarker(reason);
      if (marker.raw !== null && marker.deadline === null) {
        throw httpError(400, `unreadable SCHEDULED_UNTIL marker ${pyRepr(marker.raw)}: expected SCHEDULED_UNTIL=<ISO8601>, e.g. SCHEDULED_UNTIL=2026-10-14T09:30:00+03:00`);
      }
      deadlineMs = marker.deadline;
    }
    const runId = this.endRun(board, task, 'scheduled', 'scheduled', reason)
      ?? (substantive(reason) ? this.synthesizeRun(board, task, 'scheduled', 'scheduled', reason) : null);
    task.status = 'scheduled';
    this.clearClaim(task);
    task.scheduled_until = deadlineMs === null ? null : Math.floor(deadlineMs / 1000);
    const payload: Record<string, unknown> = { reason };
    if (task.scheduled_until !== null) payload.scheduled_until = task.scheduled_until;
    this.appendEvent(board, task.id, 'scheduled', payload, runId);
  }

  private intoReview(board: BoardState, task: KanbanTask, body: Record<string, unknown>): void {
    if (body.summary !== undefined && body.summary !== null && typeof body.summary !== 'string') {
      throw httpError(400, 'summary must be a string');
    }
    const summary = typeof body.summary === 'string' ? body.summary : null;
    const hasReviewer = typeof body.assignee === 'string';
    const reviewer = hasReviewer ? canonicalAssignee(body.assignee) : null;
    const implementer = task.assignee !== reviewer ? task.assignee : null;
    const runId = this.endRun(board, task, 'review_requested', 'done', summary)
      ?? (summary ? this.synthesizeRun(board, task, 'review_requested', 'done', summary, implementer) : null);
    task.status = 'review';
    this.clearClaim(task);
    if (hasReviewer) task.assignee = reviewer;
    this.appendEvent(board, task.id, 'review_requested', {
      summary: firstLine(summary), implementer, reviewer: hasReviewer ? reviewer : null,
    }, runId);
  }

  private intoDone(board: BoardState, task: KanbanTask, from: string, body: Record<string, unknown>): void {
    if (body.result !== undefined && body.result !== null && typeof body.result !== 'string') {
      throw httpError(400, 'result must be a string');
    }
    if (body.summary !== undefined && body.summary !== null && typeof body.summary !== 'string') {
      throw httpError(400, 'summary must be a string');
    }
    const result = typeof body.result === 'string' ? body.result : null;
    const summary = typeof body.summary === 'string' ? body.summary : null;
    if (from !== 'review' && !substantive(result) && !substantive(summary) && !substantive(task.result)) {
      throw httpError(400, `completion blocked: ${task.id} has no result or summary evidence`);
    }
    const handoff = summary ?? result;
    const runId = this.endRun(board, task, 'completed', 'done', handoff)
      ?? ((handoff || from === 'review') ? this.synthesizeRun(board, task, 'completed', 'done', handoff ?? 'Review approved without additional evidence.') : null);
    task.status = 'done';
    task.result = result;
    task.completed_at = nowSec();
    this.clearClaim(task);
    task.block_kind = null;
    task.block_recurrences = 0;
    task.consecutive_failures = 0;
    task.last_failure_error = null;
    const eventPayload: Record<string, unknown> = {
      result_len: result ? result.length : 0,
      summary: firstLine(handoff) ?? (from === 'review' ? 'Review approved without additional evidence.' : null),
    };
    this.appendEvent(board, task.id, 'completed', eventPayload, runId);
    this.recomputeReady(board);
  }

  private deleteTask(board: BoardState, taskId: string): void {
    board.tasks.delete(taskId);
    board.comments = board.comments.filter((c) => c.task_id !== taskId);
    board.events = board.events.filter((e) => e.task_id !== taskId);
    for (const attachment of board.attachments) {
      if (attachment.task_id === taskId) board.attachmentFiles.delete(attachment.id);
    }
    board.attachments = board.attachments.filter((a) => a.task_id !== taskId);
    board.runs = board.runs.filter((r) => r.task_id !== taskId);
    board.links = board.links.filter((l) => l.parent !== taskId && l.child !== taskId);
    board.logs.delete(taskId);
    for (const key of [...board.notifySubs]) {
      if (key.startsWith(`${taskId}\0`)) board.notifySubs.delete(key);
    }
    this.recomputeReady(board);
  }

  // ---------------------------------------------------------------- fixtures

  private seed(): void {
    const at = nowSec();
    const defaultBoard = blankBoard({
      slug: 'default', name: '月面基地', description: '基地の毎日のしごとと観測の段取り',
      icon: '🌙', color: '#60a5fa', default_workdir: null, project_id: null,
      project_profile: null, archived: false, created_at: at - 30 * 86400,
    });
    const libraryBoard = blankBoard({
      slug: 'library', name: '月面図書館', description: '蔵書点検や夜の読み聞かせ会の準備',
      icon: '📚', color: '#fbbf24', default_workdir: '/demo/projects/library', project_id: 'demo-library',
      project_profile: null, archived: false, created_at: at - 20 * 86400,
    });
    this.boards.set('default', defaultBoard);
    this.boards.set('library', libraryBoard);

    // --- default board: one card in every stage (+ one archived)
    const triageId = 't_a1b2c3d4';
    defaultBoard.tasks.set(triageId, makeTask({
      id: triageId, title: '夜の読み聞かせ会の案内ポスター', status: 'triage',
      body: '月の石のランタンを使った夜の読み聞かせ会の告知を、図書館の掲示板と基地の朝のたよりに載せたい。\n\n- 日時: 金曜 19:00\n- 場所: 月面図書館・絵本コーナー\n- 定員: 12 名（先着順）',
      assignee: null, priority: 0, tenant: '図書館', created_by: 'ルナ', created_at: at - 1800,
    }));
    this.appendEvent(defaultBoard, triageId, 'created', { assignee: null, status: 'triage', parents: [], tenant: '図書館', workspace_kind: 'scratch' });
    this.addComment(defaultBoard, triageId, 'ルナ', '告知の文言は、やわらかい言葉で短くまとめたいです。', at - 1200);

    const reviewId = 't_c3d4e5f6';
    defaultBoard.tasks.set(reviewId, makeTask({
      id: reviewId, title: 'ほうき星の観測記録の最終確認', status: 'review',
      body: '先週まとめたほうき星の観測記録を、公開前に確認する。\n\n- 観測日時と機材の記載にぬけがないか\n- 推測と観測した事実が分かれているか',
      assignee: 'default', priority: 2, tenant: '観測所', created_by: 'リサーチ係',
      created_at: at - 9000, started_at: at - 8800,
    }));
    this.appendEvent(defaultBoard, reviewId, 'created', { assignee: 'research-bot', status: 'ready', parents: [], tenant: '観測所', workspace_kind: 'scratch' });
    this.appendEvent(defaultBoard, reviewId, 'review_requested', {
      summary: '観測記録をまとめました。最終確認をお願いします。', implementer: 'research-bot', reviewer: 'default',
    }, this.addRun(defaultBoard, reviewId, {
      profile: 'research-bot', status: 'done', outcome: 'review_requested',
      started_at: at - 8800, ended_at: at - 4500,
      summary: '観測記録をまとめました。最終確認をお願いします。',
    }).id);
    this.addComment(defaultBoard, reviewId, 'リサーチ係', '尾の長さは三日月の幅まで、という表現でまとめました。数値に単位も付けています。', at - 4200);
    this.addAttachment(defaultBoard, reviewId, '観測記録.md', 'text/markdown', [
      '# ほうき星の観測記録', '', '- 観測日: 先週土曜 22:15', '- 機材: 月面望遠鏡 20cm',
      '- 尾の長さ: 三日月の幅まで', '- 明るさ: 4.2 等', '', '推測と観測を分けてまとめました。',
    ].join('\n'), 'リサーチ係', at - 4300);

    const todoId = 't_b2c3d4e5';
    defaultBoard.tasks.set(todoId, makeTask({
      id: todoId, title: '観測記録の公開用まとめ', status: 'todo',
      body: '最終確認が終わったほうき星の観測記録を、図書館の展示用に三行でまとめる。\n\n- 観測日と機材を先に書く\n- 数値には単位を付ける\n- 未確認のことは「未確認」と明記する',
      assignee: 'research-bot', priority: 1, tenant: '観測所', created_by: 'リサーチ係', created_at: at - 7200,
    }));
    this.setLink(defaultBoard, reviewId, todoId);
    this.appendEvent(defaultBoard, todoId, 'created', { assignee: 'research-bot', status: 'todo', parents: [reviewId], tenant: '観測所', workspace_kind: 'scratch' });
    this.appendEvent(defaultBoard, todoId, 'dependency_wait', { reason: 'parent_not_done', parent: reviewId });
    this.addComment(defaultBoard, todoId, 'リサーチ係', '確認待ちのあいだに、見出しの案を考えておきます。', at - 3600);

    const scheduledDeadline = new Date(Date.now() + 2 * 86_400_000);
    scheduledDeadline.setHours(7, 30, 0, 0);
    const scheduledReason = buildScheduleBlockReason(scheduledDeadline);
    const scheduledId = 't_d4e5f6a7';
    defaultBoard.tasks.set(scheduledId, makeTask({
      id: scheduledId, title: '月面車の定期点検リマインダー', status: 'scheduled',
      body: '月面車の冷却水とタイヤの点検を、明日の朝いちばんに知らせるリマインダー。\n\n点検が終わったら、このカードを完了にしてください。',
      assignee: 'daily-helper', priority: 0, tenant: '基地', created_by: 'おたより係', created_at: at - 10800,
      scheduled_until: Math.floor(scheduledDeadline.getTime() / 1000),
    }));
    this.appendEvent(defaultBoard, scheduledId, 'created', { assignee: 'daily-helper', status: 'scheduled', parents: [], tenant: '基地', workspace_kind: 'scratch' });
    this.appendEvent(defaultBoard, scheduledId, 'scheduled', {
      reason: scheduledReason, scheduled_until: Math.floor(scheduledDeadline.getTime() / 1000),
    });
    this.addAttachment(defaultBoard, scheduledId, '点検チェックリスト.txt', 'text/plain', [
      '月面車の定期点検チェックリスト', '- 冷却水の量', '- タイヤの空気圧', '- バッテリー残量', '',
    ].join('\n'), 'おたより係', at - 2000);

    const readyId = 't_e5f6a7b8';
    defaultBoard.tasks.set(readyId, makeTask({
      id: readyId, title: '開館だよりの下書きづくり', status: 'ready',
      body: '来週の月面図書館の開館予定を、朝の基地だよりに載せる下書きを作る。\n\n- 休館日と特別開館をはっきり書く\n- 読み聞かせ会の予定を添える',
      assignee: 'daily-helper', priority: 2, tenant: '図書館', created_by: 'おたより係', created_at: at - 3600,
    }));
    this.appendEvent(defaultBoard, readyId, 'created', { assignee: 'daily-helper', status: 'ready', parents: [], tenant: '図書館', workspace_kind: 'scratch' });
    this.addComment(defaultBoard, readyId, 'おたより係', '見出しは「今週の図書館」でどうでしょう？', at - 1800);
    this.addComment(defaultBoard, readyId, 'ルナ', '特別開館の日は太字にしておくと分かりやすいです。', at - 900);
    this.addAttachment(defaultBoard, readyId, '開館予定メモ.md', 'text/markdown', [
      '# 来週の開館予定', '', '- 月曜: 通常開館', '- 木曜: 特別開館（19:00 まで）',
      '- 金曜: 夜の読み聞かせ会', '', '見出しは「今週の図書館」でまとめます。',
    ].join('\n'), 'おたより係', at - 1700);

    const runningId = 't_f6a7b8c9';
    defaultBoard.tasks.set(runningId, makeTask({
      id: runningId, title: '月面望遠鏡の冷却点検', status: 'running',
      body: '望遠鏡の冷却機が予定どおり冷えているか、星像のゆがみと合わせて点検する。\n\n- 冷却温度と外気温を記録する\n- 星像チェックの結果を観測メモに残す',
      assignee: 'research-bot', priority: 1, tenant: '観測所', created_by: 'リサーチ係',
      created_at: at - 5400, started_at: at - 600, worker_pid: 4821,
      claim_lock: 'demo-host:4821', claim_expires: at + 840, last_heartbeat_at: at - 5,
      workspace_kind: 'dir', workspace_path: '/demo/worktrees/t_f6a7b8c9',
    }));
    const runningRun = this.addRun(defaultBoard, runningId, {
      profile: 'research-bot', status: 'running', started_at: at - 600,
      worker_pid: 4821, claim_lock: 'demo-host:4821', claim_expires: at + 840,
      last_heartbeat_at: at - 5,
    });
    defaultBoard.tasks.get(runningId)!.current_run_id = runningRun.id;
    this.appendEvent(defaultBoard, runningId, 'created', { assignee: 'research-bot', status: 'ready', parents: [], tenant: '観測所', workspace_kind: 'dir', workspace_path: '/demo/worktrees/t_f6a7b8c9' });
    this.appendEvent(defaultBoard, runningId, 'claimed', { profile: 'research-bot', source_status: 'ready' }, runningRun.id);
    this.addComment(defaultBoard, runningId, 'リサーチ係', '冷却温度は -18℃ で安定しています。星像のチェックを続けます。', at - 120);
    defaultBoard.logs.set(runningId, [
      `[${new Date((at - 600) * 1000).toISOString().slice(11, 19)}] worker claimed ${runningId} (profile=research-bot)`,
      `[${new Date((at - 598) * 1000).toISOString().slice(11, 19)}] workspace /demo/worktrees/t_f6a7b8c9 ready`,
      `[${new Date((at - 590) * 1000).toISOString().slice(11, 19)}] 冷却温度を確認: -18℃（安定）`,
      `[${new Date((at - 586) * 1000).toISOString().slice(11, 19)}] 外気温: -34℃`,
      `[${new Date((at - 580) * 1000).toISOString().slice(11, 19)}] 星像チェックを開始: 月面望遠鏡 20cm`,
      `[${new Date((at - 560) * 1000).toISOString().slice(11, 19)}] 星像のゆがみ: 0.4 秒角`,
      `[${new Date((at - 540) * 1000).toISOString().slice(11, 19)}] 観測メモを更新中…`,
    ].join('\n') + '\n');

    const blockedId = 't_a7b8c9d0';
    const blockedReason = '月面ホールの貸出時間を確認してください（22時まで利用可か、当日の当番は誰か）';
    const blockedError = 'worker exited with code 137 (SIGKILL): memory limit reached while rendering the star chart';
    defaultBoard.tasks.set(blockedId, makeTask({
      id: blockedId, title: '星見会の会場予約', status: 'blocked',
      body: '星見会を開くための月面ホールの予約を確認する。\n\n- 21:30 から片付けができるか\n- 人数分の椅子と星図を用意できるか',
      assignee: 'default', priority: 3, tenant: '基地', created_by: 'ルナ',
      created_at: at - 14400, started_at: at - 7200, block_kind: 'needs_input', block_recurrences: 1,
      consecutive_failures: 2, last_failure_error: blockedError,
    }));
    this.appendEvent(defaultBoard, blockedId, 'created', { assignee: 'default', status: 'ready', parents: [], tenant: '基地', workspace_kind: 'scratch' });
    const failedRun = this.addRun(defaultBoard, blockedId, {
      profile: 'default', status: 'failed', outcome: 'crashed', started_at: at - 7200, ended_at: at - 6900,
      error: blockedError, metadata: { failures: 2, retry_status: 'ready' },
    });
    this.appendEvent(defaultBoard, blockedId, 'crashed', {
      error: blockedError, failures: 2, retry_status: 'ready',
    }, failedRun.id);
    const blockedRun = this.addRun(defaultBoard, blockedId, {
      profile: 'default', status: 'done', outcome: 'blocked', started_at: at - 6000, ended_at: at - 5700, summary: blockedReason,
    });
    this.appendEvent(defaultBoard, blockedId, 'blocked', {
      reason: blockedReason, kind: 'needs_input', recurrences: 1, source_status: 'ready',
    }, blockedRun.id);
    this.addComment(defaultBoard, blockedId, 'ルナ', '月面ホールの担当者に、22時までの利用で大丈夫か確認しています。', at - 5400);
    defaultBoard.logs.set(blockedId, [
      `[${new Date((at - 7200) * 1000).toISOString().slice(11, 19)}] worker claimed ${blockedId} (profile=default)`,
      `[${new Date((at - 7198) * 1000).toISOString().slice(11, 19)}] 星見会の会場予約を確認中`,
      `[${new Date((at - 7180) * 1000).toISOString().slice(11, 19)}] 月面ホールの予約システムに接続しました`,
      `[${new Date((at - 7160) * 1000).toISOString().slice(11, 19)}] ERROR: ${blockedError}`,
    ].join('\n') + '\n');

    const doneId = 't_b8c9d0e1';
    defaultBoard.tasks.set(doneId, makeTask({
      id: doneId, title: '朝の基地だより 第12号', status: 'done',
      body: '月面基地の朝の予定をまとめた第12号。\n\n- 午前: 月面車の点検\n- 午後: 星見会の準備\n- 昼食: 星のかたちのパンと月面スープ',
      assignee: 'daily-helper', priority: 0, tenant: '基地', created_by: 'おたより係',
      created_at: at - 90000, started_at: at - 89500, completed_at: at - 86400,
      result: '第12号を基地のチャットと朝のたよりに配信しました。',
    }));
    this.appendEvent(defaultBoard, doneId, 'created', { assignee: 'daily-helper', status: 'ready', parents: [], tenant: '基地', workspace_kind: 'scratch' });
    const doneRun = this.addRun(defaultBoard, doneId, {
      profile: 'daily-helper', status: 'done', outcome: 'completed', started_at: at - 89500, ended_at: at - 86400,
      summary: '第12号を基地のチャットと朝のたよりに配信しました。',
    });
    this.appendEvent(defaultBoard, doneId, 'completed', {
      result_len: '第12号を基地のチャットと朝のたよりに配信しました。'.length, summary: '第12号を基地のチャットと朝のたよりに配信しました。',
    }, doneRun.id);
    defaultBoard.logs.set(doneId, [
      `[${new Date((at - 89500) * 1000).toISOString().slice(11, 19)}] worker claimed ${doneId} (profile=daily-helper)`,
      `[${new Date((at - 89480) * 1000).toISOString().slice(11, 19)}] 第12号の下書きを読み込みました`,
      `[${new Date((at - 89440) * 1000).toISOString().slice(11, 19)}] 朝の基地だよりを配信しました`,
      `[${new Date((at - 89400) * 1000).toISOString().slice(11, 19)}] completed: 第12号を基地のチャットと朝のたよりに配信しました。`,
    ].join('\n') + '\n');
    this.addComment(defaultBoard, doneId, 'おたより係', '朝のたよりに配信しました。', at - 86600);
    this.addComment(defaultBoard, doneId, 'ルナ', '読みやすくまとまっています。', at - 86000);
    this.addAttachment(defaultBoard, doneId, '基地だより第12号.md', 'text/markdown', [
      '# 朝の基地だより 第12号', '', '- 午前: 月面車の点検', '- 午後: 星見会の準備',
      '- 昼食: 星のかたちのパンと月面スープ', '', '配信済み。',
    ].join('\n'), 'おたより係', at - 86450);
    this.setLink(defaultBoard, doneId, readyId);
    this.appendEvent(defaultBoard, readyId, 'linked', { parent: doneId, child: readyId });

    const archivedId = 't_d0e1f2a3';
    defaultBoard.tasks.set(archivedId, makeTask({
      id: archivedId, title: '先月の蔵書点検メモ', status: 'archived',
      body: '先月の月面図書館の蔵書点検の記録。\n\n- 返却期限の過ぎた本を書架に戻した\n- 絵本コーナーの棚を低くした',
      assignee: 'default', priority: 0, tenant: '図書館', created_by: 'ルナ',
      created_at: at - 30 * 86400, completed_at: at - 25 * 86400,
      result: '蔵書点検が終わり、棚の配置を更新しました。',
    }));
    this.appendEvent(defaultBoard, archivedId, 'created', { assignee: 'default', status: 'ready', parents: [], tenant: '図書館', workspace_kind: 'scratch' });
    this.appendEvent(defaultBoard, archivedId, 'archived', null);
    this.addComment(defaultBoard, archivedId, 'ルナ', '絵本コーナーの棚が見やすくなりました。', at - 25 * 86400);

    // --- second board: a smaller board so switching has visible content
    const lReady = 't_1a2b3c4d';
    libraryBoard.tasks.set(lReady, makeTask({
      id: lReady, title: '絵本コーナーの展示案内', status: 'ready',
      body: '星の絵本コーナーの展示替えに合わせて、小さな案内板を作る。\n\n- 今月のおすすめを三冊のせる\n- 貸出中の本には「貸出中」と書く',
      assignee: 'default', priority: 1, tenant: '図書館', created_by: 'ルナ', created_at: at - 5400,
    }));
    this.appendEvent(libraryBoard, lReady, 'created', { assignee: 'default', status: 'ready', parents: [], tenant: '図書館', workspace_kind: 'scratch' });
    this.addComment(libraryBoard, lReady, 'ルナ', '案内板の文字は大きめにして、やわらかい色にします。', at - 3000);
    this.addAttachment(libraryBoard, lReady, 'おすすめ三冊.txt', 'text/plain', [
      '今月のおすすめ', '1. 星の絵本', '2. 月の石のランタン', '3. ほうき星のたび', '',
    ].join('\n'), 'ルナ', at - 3200);

    const lBlocked = 't_2b3c4d5e';
    const lReason = '申込フォームの定員欄が 10 名のままになっているので、12 名に直せるか確認してください。';
    libraryBoard.tasks.set(lBlocked, makeTask({
      id: lBlocked, title: '読み聞かせ会の申込フォーム確認', status: 'blocked',
      body: '夜の読み聞かせ会の申込フォームを、今週から受付できるように確認する。\n\n- 定員は 12 名\n- 申込締切は前日の 17:00',
      assignee: 'daily-helper', priority: 1, tenant: '図書館', created_by: 'おたより係',
      created_at: at - 7200, block_kind: 'needs_input', block_recurrences: 1,
    }));
    this.appendEvent(libraryBoard, lBlocked, 'created', { assignee: 'daily-helper', status: 'ready', parents: [], tenant: '図書館', workspace_kind: 'scratch' });
    const lBlockedRun = this.addRun(libraryBoard, lBlocked, {
      profile: 'daily-helper', status: 'done', outcome: 'blocked', started_at: at - 6000, ended_at: at - 5500, summary: lReason,
    });
    this.appendEvent(libraryBoard, lBlocked, 'blocked', { reason: lReason, kind: 'needs_input', recurrences: 1, source_status: 'ready' }, lBlockedRun.id);

    const lScheduledAt = new Date(Date.now() + 86_400_000);
    lScheduledAt.setHours(18, 0, 0, 0);
    const lScheduledReason = buildScheduleBlockReason(lScheduledAt);
    const lScheduled = 't_3c4d5e6f';
    libraryBoard.tasks.set(lScheduled, makeTask({
      id: lScheduled, title: '夜の読み聞かせ会リハーサル', status: 'scheduled',
      body: '金曜の夜の読み聞かせ会に向けて、照明と読み方のリハーサルをする。',
      assignee: 'default', priority: 0, tenant: '図書館', created_by: 'ルナ',
      created_at: at - 86400, scheduled_until: Math.floor(lScheduledAt.getTime() / 1000),
    }));
    this.appendEvent(libraryBoard, lScheduled, 'created', { assignee: 'default', status: 'scheduled', parents: [], tenant: '図書館', workspace_kind: 'scratch' });
    this.appendEvent(libraryBoard, lScheduled, 'scheduled', {
      reason: lScheduledReason, scheduled_until: Math.floor(lScheduledAt.getTime() / 1000),
    });

    const lDone = 't_4d5e6f70';
    libraryBoard.tasks.set(lDone, makeTask({
      id: lDone, title: '蔵書点検の棚卸し', status: 'done',
      body: '月面図書館の全 420 冊の棚卸しを終える。',
      assignee: 'default', priority: 0, tenant: '図書館', created_by: 'ルナ',
      created_at: at - 4 * 86400, started_at: at - 4 * 86400 + 1200, completed_at: at - 172800,
      result: '全 420 冊の棚卸しが完了しました。',
    }));
    this.appendEvent(libraryBoard, lDone, 'created', { assignee: 'default', status: 'ready', parents: [], tenant: '図書館', workspace_kind: 'scratch' });
    const lDoneRun = this.addRun(libraryBoard, lDone, {
      profile: 'default', status: 'done', outcome: 'completed', started_at: at - 4 * 86400 + 1200,
      ended_at: at - 172800, summary: '全 420 冊の棚卸しが完了しました。',
    });
    this.appendEvent(libraryBoard, lDone, 'completed', { result_len: '全 420 冊の棚卸しが完了しました。'.length, summary: '全 420 冊の棚卸しが完了しました。' }, lDoneRun.id);
    this.addComment(libraryBoard, lDone, 'ルナ', 'おつかれさまでした。書架の場所も見直しました。', at - 172000);
    this.addAttachment(libraryBoard, lDone, '棚卸し結果.csv', 'text/csv', '書架,冊数\n絵本,120\n星図,80\n読み物,220\n', 'ルナ', at - 172500);
    this.setLink(libraryBoard, lBlocked, lScheduled);
    this.appendEvent(libraryBoard, lScheduled, 'linked', { parent: lBlocked, child: lScheduled });
    this.setLink(libraryBoard, lDone, lReady);
    this.appendEvent(libraryBoard, lReady, 'linked', { parent: lDone, child: lReady });

    // One seeded home-channel subscription so the detail toggle starts with an ON row.
    defaultBoard.notifySubs.add(`${runningId}\0telegram`);
  }
}
