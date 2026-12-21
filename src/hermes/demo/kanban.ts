// Offline demo Kanban backend: in-memory boards/tasks/comments/events/attachments/links
// served under `/api/plugins/kanban/*` through `DemoBackend.http()`. The shapes and
// status rules mirror `plugins/kanban/dashboard/plugin_api.py` so the real API client
// runs unchanged against the offline demo (no network, resets with each DemoBackend).
import { buildScheduleBlockReason, parseScheduledMarker } from '../kanban/schedule';
import type {
  KanbanAssignee, KanbanAttachment, KanbanBoard, KanbanBoardMeta, KanbanBoardsResponse,
  KanbanChildResult, KanbanComment, KanbanEvent, KanbanLinkTask, KanbanModelProvider, KanbanOrchestration,
  KanbanProfile, KanbanProject, KanbanRun, KanbanTask, KanbanTaskDetail, KanbanWorkflow,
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
  skill_count: number;
}

const DEMO_PROJECTS = [
  { id: 'demo-library', slug: 'library', name: '月面図書館', primary_path: '/demo/projects/library',
    icon: '📚', color: '#fbbf24', profile: 'default' },
  { id: 'demo-observatory', slug: 'observatory', name: '月面観測所', primary_path: '/demo/projects/observatory',
    icon: '🔭', color: '#a78bfa', profile: 'research-bot' },
];

const DEMO_MODEL_PROVIDERS: KanbanModelProvider[] = [
  { slug: 'moon-demo', label: '月面デモ', models: ['Luna Mini', 'Luna Plus'] },
  { slug: 'anthropic-demo', label: 'Anthropic デモ', models: ['Opus', 'Sonnet'] },
  { slug: 'codex-demo', label: 'Codex デモ', models: ['Codex Mini', 'Codex Max'] },
];

const nowSec = () => now();
const trimOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const substantive = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const pyRepr = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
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
    nextComment: 1, nextEvent: 1, nextAttachment: 1, nextRun: 1, nextTask: 0x10000000,
  };
}

export class DemoKanban {
  private readonly boards = new Map<string, BoardState>();
  private readonly profileSource: () => DemoKanbanProfile[];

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
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(this.listBoards());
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
          description: p.description, description_auto: false, skill_count: p.skill_count,
        } satisfies KanbanProfile)) });
      }
      if (path === '/model-options') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json({ providers: DEMO_MODEL_PROVIDERS });
      }
      if (path === '/orchestration') {
        if (method !== 'GET') throw httpError(405, 'Method Not Allowed');
        return json(this.getOrchestration());
      }
      if (path === '/dispatch') {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        this.resolveBoard(params.get('board'));
        return json({ spawned: [], reclaimed: 0, promoted: 0 });
      }
      if (path === '/tasks') {
        if (method !== 'POST') throw httpError(405, 'Method Not Allowed');
        return json(this.createTask(this.resolveBoard(params.get('board')), this.parseBody(init)));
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
    return {
      orchestrator_profile: '',
      default_assignee: '',
      auto_decompose: true,
      auto_promote_children: true,
      resolved_orchestrator_profile: active,
      resolved_default_assignee: active,
      active_profile: active,
    };
  }

  private profileRows(): ProfileRow[] {
    return this.profileSource().map((p) => ({
      name: p.name,
      is_default: p.is_default === true || p.name === 'default',
      model: p.model ?? 'Luna Mini',
      provider: p.provider ?? 'moon-demo',
      description: p.description ?? '',
      skill_count: p.skill_count ?? 1,
    }));
  }

  // ---------------------------------------------------------------- board resolution / metadata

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

  private boardCounts(board: BoardState): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const task of board.tasks.values()) counts[task.status] = (counts[task.status] ?? 0) + 1;
    return counts;
  }

  private listBoards(): KanbanBoardsResponse {
    const current = 'default';
    const boards: KanbanBoardMeta[] = [...this.boards.values()].map((board) => {
      const counts = this.boardCounts(board);
      const total = Object.entries(counts).reduce((sum, [status, n]) => sum + (status === 'archived' ? 0 : n), 0);
      return {
        ...board.meta,
        db_path: `demo/kanban/${board.meta.slug}/kanban.db`,
        is_current: board.meta.slug === current,
        counts,
        total,
        default_workspace_kind: board.meta.default_workdir ? 'dir' : 'scratch',
        project_name: null,
        project_owner_missing: false,
      };
    });
    return { boards, current };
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
    return {
      task: this.taskView(board, task, false),
      comments: board.comments.filter((c) => c.task_id === taskId).sort((a, b) => a.id - b.id),
      events: board.events.filter((e) => e.task_id === taskId).sort((a, b) => a.id - b.id),
      attachments: board.attachments.filter((a) => a.task_id === taskId).sort((a, b) => a.id - b.id),
      links,
      link_tasks: linkTasks,
      child_results: childResults,
      runs,
    };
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
    const workspaceKind = typeof workspaceKindRaw === 'string' && workspaceKindRaw.trim() ? workspaceKindRaw.trim() : 'scratch';
    if (!(WORKSPACE_KINDS as readonly string[]).includes(workspaceKind)) {
      throw httpError(400, `workspace_kind must be one of ${JSON.stringify([...WORKSPACE_KINDS].sort())}, got ${pyRepr(workspaceKind)}`);
    }
    const workspacePath = typeof input.workspace_path === 'string' && input.workspace_path.trim() ? input.workspace_path.trim() : null;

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
    const taskId = `t_${(++board.nextTask).toString(16).padStart(8, '0')}`;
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
      project_id: trimOrNull(input.project_id),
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
      icon: '📚', color: '#fbbf24', default_workdir: null, project_id: null,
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

    const blockedId = 't_a7b8c9d0';
    const blockedReason = '月面ホールの貸出時間を確認してください（22時まで利用可か、当日の当番は誰か）';
    defaultBoard.tasks.set(blockedId, makeTask({
      id: blockedId, title: '星見会の会場予約', status: 'blocked',
      body: '星見会を開くための月面ホールの予約を確認する。\n\n- 21:30 から片付けができるか\n- 人数分の椅子と星図を用意できるか',
      assignee: 'default', priority: 3, tenant: '基地', created_by: 'ルナ',
      created_at: at - 14400, block_kind: 'needs_input', block_recurrences: 1,
    }));
    this.appendEvent(defaultBoard, blockedId, 'created', { assignee: 'default', status: 'ready', parents: [], tenant: '基地', workspace_kind: 'scratch' });
    const blockedRun = this.addRun(defaultBoard, blockedId, {
      profile: 'default', status: 'done', outcome: 'blocked', started_at: at - 6000, ended_at: at - 5700, summary: blockedReason,
    });
    this.appendEvent(defaultBoard, blockedId, 'blocked', {
      reason: blockedReason, kind: 'needs_input', recurrences: 1, source_status: 'ready',
    }, blockedRun.id);
    this.addComment(defaultBoard, blockedId, 'ルナ', '月面ホールの担当者に、22時までの利用で大丈夫か確認しています。', at - 5400);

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
  }
}
