// Pure Kanban UI logic (no React Native): local search + filter application,
// peek-paging column math, schedule presets/parsing, create-stage selection,
// priority steps, idempotency keys and Japanese error/conflict copy.
import {
  KanbanConflict, KanbanLinkError, type KanbanConflictDetail, type KanbanTaskPatch, type NewKanbanTaskInput,
} from '../../hermes/kanban/kanban-api';
import { scheduledUntilFromReason } from '../../hermes/kanban/schedule';
import type { KanbanFilters } from '../../hermes/kanban/scope';
import type { KanbanEvent, KanbanOrchestration, KanbanProfile, KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { RUNNING, stageLabel } from '../../hermes/kanban/workflow';

export { canCommentAndRequeue } from '../../hermes/kanban/workflow';

/** Filter value for cards with no assignee (`KanbanFilters.assignee`). */
export const UNASSIGNED_FILTER = '__unassigned__';
export const KANBAN_COLUMN_GAP = 12;
export const KANBAN_SIDE_PAD = 16;

// ---------------------------------------------------------------- search & filters

const fold = (value: string) => value.normalize('NFKC').toLowerCase();

/** Local search over title, body and task id (case-insensitive, NFKC-folded). */
export function matchesTaskQuery(task: Pick<KanbanTask, 'title' | 'body' | 'id'>, query: string): boolean {
  const needle = fold(query.trim());
  if (!needle) return true;
  return fold(task.title ?? '').includes(needle)
    || fold(task.body ?? '').includes(needle)
    || fold(task.id ?? '').includes(needle);
}

export function assigneeMatches(assignee: string | null | undefined, filter: string): boolean {
  const f = filter.trim();
  if (!f) return true;
  const value = (assignee ?? '').trim();
  if (f === UNASSIGNED_FILTER) return !value;
  return value.toLowerCase() === f.toLowerCase();
}

export interface KanbanTaskFilterOptions {
  query?: string;
  assignee?: string;
  tenant?: string;
  includeArchived?: boolean;
}

/** Apply the local search + persisted filters to a flat task list. */
export function filterKanbanTasks(tasks: readonly KanbanTask[], opts: KanbanTaskFilterOptions = {}): KanbanTask[] {
  const query = (opts.query ?? '').trim();
  const assignee = (opts.assignee ?? '').trim();
  const tenant = (opts.tenant ?? '').trim();
  const includeArchived = opts.includeArchived === true;
  return tasks.filter((task) => {
    if (!includeArchived && task.status === 'archived') return false;
    if (tenant && (task.tenant ?? '').trim() !== tenant) return false;
    if (assignee && !assigneeMatches(task.assignee, assignee)) return false;
    return !query || matchesTaskQuery(task, query);
  });
}

export function hasActiveFilters(filters: KanbanFilters): boolean {
  return !!(filters.assignee.trim() || filters.tenant.trim() || filters.includeArchived);
}

// ---------------------------------------------------------------- column paging

/** Peek-paging column width: ~82% of the window, leaving the neighbour's edge visible. */
export function columnWidthFor(windowWidth: number): number {
  const width = Number.isFinite(windowWidth) && windowWidth > 0 ? windowWidth : 393;
  return Math.min(560, Math.max(180, Math.round(width * 0.82)), Math.max(180, width - 48));
}

export function columnOffsetFor(index: number, columnWidth: number, gap = KANBAN_COLUMN_GAP): number {
  return Math.max(0, Math.trunc(index)) * (columnWidth + gap);
}

export function columnIndexAtOffset(offsetX: number, columnWidth: number, count: number, gap = KANBAN_COLUMN_GAP): number {
  if (!(count > 0)) return 0;
  const stride = Math.max(1, columnWidth + gap);
  const raw = Number.isFinite(offsetX) ? Math.round(offsetX / stride) : 0;
  return Math.max(0, Math.min(count - 1, raw));
}

/** Scroll X that centres the active stage pill in the pill row. */
export function pillScrollX(pillX: number, pillWidth: number, viewportWidth: number): number {
  const x = Number.isFinite(pillX) ? pillX : 0;
  const w = Number.isFinite(pillWidth) ? pillWidth : 0;
  const view = Number.isFinite(viewportWidth) ? viewportWidth : 0;
  return Math.max(0, Math.round(x - (view - w) / 2));
}

// ---------------------------------------------------------------- schedule input

const pad2 = (n: number) => String(n).padStart(2, '0');

export function formatDateTimeInput(ms: number): string {
  const d = new Date(ms);
  if (!Number.isFinite(ms) || Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatScheduleShort(ms: number): string {
  const d = new Date(ms);
  if (!Number.isFinite(ms) || Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

const INPUT_RE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})$/;

/** Parse the manual `YYYY-MM-DD HH:mm` field in device local time; null when invalid. */
export function parseDateTimeInput(text: string): number | null {
  const m = INPUT_RE.exec(text.trim());
  if (!m) return null;
  const [y, mo, day, hh, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
  if (mo < 1 || mo > 12 || day < 1 || day > 31 || hh > 23 || mi > 59) return null;
  const d = new Date(0);
  d.setFullYear(y, mo - 1, day);
  d.setHours(hh, mi, 0, 0);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day
    || d.getHours() !== hh || d.getMinutes() !== mi) return null;
  return d.getTime();
}

export type DateTimeValidation = { ok: true; at: number } | { ok: false; error: string };

export function validateDateTimeInput(text: string, nowMs = Date.now()): DateTimeValidation {
  if (!text.trim()) return { ok: false, error: '予定日時を入力してください' };
  const at = parseDateTimeInput(text);
  if (at === null) return { ok: false, error: '日時は YYYY-MM-DD HH:mm の形式で入力してください' };
  if (at <= nowMs) return { ok: false, error: '未来の日時を指定してください' };
  return { ok: true, at };
}

export interface SchedulePreset {
  id: 'in1h' | 'tonight' | 'tomorrow' | 'nextMonday';
  label: string;
  at: number;
}

/** Preset chips for the schedule field; every instant is strictly in the future. */
export function schedulePresets(nowMs = Date.now()): SchedulePreset[] {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const base = new Date(now);
  const startOfDay = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, 0, 0, 0);
  const at = (days: number, hours: number, minutes = 0) =>
    new Date(startOfDay.getFullYear(), startOfDay.getMonth(), startOfDay.getDate() + days, hours, minutes, 0, 0).getTime();
  const truncated = Math.floor(now / 60_000) * 60_000;
  const in1h = truncated + 3_600_000;
  let tonight = at(0, 21, 0);
  let tonightLabel = '今夜 21:00';
  if (tonight <= now) {
    tonight = at(1, 21, 0);
    tonightLabel = '明日 21:00';
  }
  const daysToMonday = ((8 - base.getDay()) % 7) || 7;
  return [
    { id: 'in1h', label: '1時間後', at: in1h },
    { id: 'tonight', label: tonightLabel, at: tonight },
    { id: 'tomorrow', label: '明日 9:00', at: at(1, 9, 0) },
    { id: 'nextMonday', label: '来週月曜 9:00', at: at(daysToMonday, 9, 0) },
  ];
}

const latestStageEvent = (
  events: readonly KanbanEvent[] | null | undefined,
  kind: 'blocked' | 'scheduled',
): { found: boolean; reason: string | null } => {
  if (!events?.length) return { found: false, reason: null };
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind !== kind) continue;
    const rawReason = event.payload && typeof event.payload.reason === 'string' ? event.payload.reason : '';
    const reason = rawReason.trim();
    return { found: true, reason: reason || null };
  }
  return { found: false, reason: null };
};

/**
 * Epoch ms of a scheduled card (only while `status === 'scheduled'`):
 * `scheduled_until` (seconds) first, then the latest `scheduled` event's
 * `payload.reason`, else the legacy `latest_summary` marker.
 */
export function taskScheduledUntilMs(
  task: Pick<KanbanTask, 'status' | 'scheduled_until' | 'latest_summary'>,
  events?: readonly KanbanEvent[] | null,
): number | null {
  if (task.status !== 'scheduled') return null;
  if (typeof task.scheduled_until === 'number' && Number.isFinite(task.scheduled_until) && task.scheduled_until > 0) {
    return task.scheduled_until * 1000;
  }
  const event = latestStageEvent(events, 'scheduled');
  if (event.found) return scheduledUntilFromReason(event.reason);
  return scheduledUntilFromReason(task.latest_summary);
}

/**
 * Short blocked reason (only while `status === 'blocked'`): the latest
 * `blocked` event's `payload.reason` wins over the newest run summary.
 */
export function taskBlockedReason(
  task: Pick<KanbanTask, 'status' | 'latest_summary'>,
  events?: readonly KanbanEvent[] | null,
): string | null {
  if (task.status !== 'blocked') return null;
  const event = latestStageEvent(events, 'blocked');
  if (event.found) return event.reason;
  const summary = (task.latest_summary ?? '').trim();
  return summary || null;
}

// ---------------------------------------------------------------- sheet helpers

/** Stages a person may create a task into (never dispatcher-owned running/review or archived). */
export const CREATE_STAGE_EXCLUDED = [RUNNING, 'review'] as const;

export function createStages(workflow: KanbanWorkflow): string[] {
  return workflow.columns.map((c) => c.key)
    .filter((key) => key !== workflow.archived && !(CREATE_STAGE_EXCLUDED as readonly string[]).includes(key));
}

export function isValidCreateStage(workflow: KanbanWorkflow, key: string | null | undefined): boolean {
  return !!key && createStages(workflow).includes(key);
}

/** Active column's stage when it can hold a new task, else triage (then todo, else the first stage). */
export function defaultCreateStage(workflow: KanbanWorkflow, activeColumn?: string | null): string {
  if (isValidCreateStage(workflow, activeColumn)) return activeColumn!;
  if (isValidCreateStage(workflow, 'triage')) return 'triage';
  if (isValidCreateStage(workflow, 'todo')) return 'todo';
  return createStages(workflow)[0] ?? 'todo';
}

export function stepPriority(value: number, delta: number): number {
  const base = Number.isFinite(value) ? Math.trunc(value) : 0;
  const by = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return Math.max(0, base + by);
}

/** Desktop's short card id: drop the `t_` prefix and keep the first 6 hex-like chars. */
export function shortTaskId(id: string): string {
  return (id ?? '').replace(/^t_/, '').slice(0, 6);
}

/** Desktop's create-time default assignee (orchestration fallback → `default`). */
export function defaultAssigneeName(profiles: readonly Pick<KanbanProfile, 'name' | 'is_default'>[]): string {
  const list = profiles ?? [];
  return list.find((p) => p.is_default)?.name
    || (list.some((p) => p.name === 'default') ? 'default' : list[0]?.name || 'default');
}

/**
 * Create-time auto-assignee: `GET /orchestration`'s resolved default wins (like
 * Desktop), falling back to `/profiles` is_default then `default` when it is
 * absent or the request failed / 404'd.
 */
export function autoAssigneeName(
  orchestration: Pick<KanbanOrchestration, 'resolved_default_assignee'> | null | undefined,
  profiles: readonly Pick<KanbanProfile, 'name' | 'is_default'>[],
): string {
  const resolved = (orchestration?.resolved_default_assignee ?? '').trim();
  return resolved || defaultAssigneeName(profiles);
}

/** One idempotency key per sheet open (prevents a double-tap duplicate). */
export function createIdempotencyKey(nowMs = Date.now()): string {
  const uuid = globalThis.crypto?.randomUUID?.()
    ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const n = (Math.random() * 16) | 0;
      return (c === 'x' ? n : (n & 3) | 8).toString(16);
    });
  return `kanban-${nowMs.toString(36)}-${uuid}`;
}

/** Fingerprint of a create input minus its idempotency key (retry-rotation unit). */
export function createPayloadSignature(input: NewKanbanTaskInput): string {
  const { idempotencyKey: _ignored, ...rest } = input;
  return JSON.stringify(rest);
}

/**
 * After an uncertain POST failure, keep the idempotency key for an unchanged
 * resubmit (lost-response retry dedupes) and rotate it once the payload changed.
 */
export function retryIdempotencyKey(
  current: string,
  failedSignature: string | null,
  signature: string,
  makeKey: () => string = createIdempotencyKey,
): string {
  if (!current) return makeKey();
  if (failedSignature !== null && failedSignature !== signature) return makeKey();
  return current;
}

/** What the move sheet hands back for one status transition. */
export interface KanbanStageMove {
  status: string;
  /** Epoch ms for `scheduled`. */
  until?: number;
  blockReason?: string;
  completionNote?: string;
}

/** Map a move sheet choice onto `patchTask`'s camelCase patch (done note → `result`). */
export function stageMovePatch(move: KanbanStageMove): KanbanTaskPatch {
  const patch: KanbanTaskPatch = { status: move.status };
  if (move.status === 'scheduled' && move.until !== undefined) patch.scheduledUntil = move.until;
  if (move.status === 'blocked' && move.blockReason !== undefined) patch.blockReason = move.blockReason;
  if (move.status === 'done' && move.completionNote !== undefined) patch.result = move.completionNote;
  return patch;
}

// ---------------------------------------------------------------- links & attachments

/** One parent → child dependency edge (board-wide, used for cycle-safe link picking). */
export interface KanbanTaskLinkEdge {
  parent: string;
  child: string;
}

/** Transitive children of `taskId` from `edges`. */
export function linkDescendants(edges: readonly KanbanTaskLinkEdge[], taskId: string): Set<string> {
  const out = new Set<string>();
  const stack = [taskId];
  while (stack.length) {
    const node = stack.pop()!;
    for (const edge of edges ?? []) {
      if (edge.parent !== node || out.has(edge.child)) continue;
      out.add(edge.child);
      stack.push(edge.child);
    }
  }
  return out;
}

/** Transitive parents of `taskId` from `edges`. */
export function linkAncestors(edges: readonly KanbanTaskLinkEdge[], taskId: string): Set<string> {
  const out = new Set<string>();
  const stack = [taskId];
  while (stack.length) {
    const node = stack.pop()!;
    for (const edge of edges ?? []) {
      if (edge.child !== node || out.has(edge.parent)) continue;
      out.add(edge.parent);
      stack.push(edge.parent);
    }
  }
  return out;
}

export interface KanbanLinkCandidateOptions {
  /** The open task's id (never offered as its own parent/child). */
  selfId: string;
  /** `parent`: candidate would become a parent of self; `child`: candidate would become a child of self. */
  direction: 'parent' | 'child';
  /** Board dependency edges; enables cycle (ancestor/descendant) and direct-link exclusion. */
  edges?: readonly KanbanTaskLinkEdge[];
  /** Direct links on the chosen side when `edges` is unavailable. */
  existingIds?: readonly string[];
  /** The open task's status: a running child cannot gain a parent (`link_tasks` refuses). */
  selfStatus?: string | null;
  /** Search over title/body/id. */
  query?: string;
  /** Include archived cards (default false). */
  includeArchived?: boolean;
}

/**
 * Link picker candidates for the task detail sheet: excludes self, direct links
 * on the chosen side, cycle-creating relatives (descendants when picking a
 * parent, ancestors when picking a child), running child candidates, archived
 * cards, and applies the local search query. Final authority stays the server.
 */
export function filterLinkCandidates(
  tasks: readonly KanbanTask[],
  options: KanbanLinkCandidateOptions,
): KanbanTask[] {
  const selfId = (options.selfId ?? '').trim();
  if (!selfId) return [];
  if (options.direction === 'parent' && options.selfStatus === RUNNING) return [];
  const forbidden = new Set<string>([selfId, ...(options.existingIds ?? [])]);
  const edges = options.edges ?? [];
  if (edges.length) {
    for (const edge of edges) {
      if (options.direction === 'parent' && edge.child === selfId) forbidden.add(edge.parent);
      if (options.direction === 'child' && edge.parent === selfId) forbidden.add(edge.child);
    }
    const related = options.direction === 'parent'
      ? linkDescendants(edges, selfId)
      : linkAncestors(edges, selfId);
    for (const id of related) forbidden.add(id);
  }
  const query = (options.query ?? '').trim();
  return tasks.filter((task) => {
    if (!task || !task.id || forbidden.has(task.id)) return false;
    if (!options.includeArchived && task.status === 'archived') return false;
    if (options.direction === 'child' && task.status === RUNNING) return false;
    return !query || matchesTaskQuery(task, query);
  });
}

/** Attachment size label: `0 B`, `512 B`, `12 KB`, `1.2 MB`. */
export function formatAttachmentSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

// ---------------------------------------------------------------- detail screen helpers

/** Reasoning-effort choices (the task detail sheet and New Task Advanced share these). */
export const REASONING_EFFORT_OPTIONS = [
  { value: 'none', label: 'オフ' },
  { value: 'minimal', label: '最小' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '特高' },
  { value: 'max', label: '最大' },
  { value: 'ultra', label: 'ウルトラ' },
  { value: 'persistent', label: '永続' },
] as const;

/** `none` → オフ (thinking OFF); blank → 継承; unknown values stay visible verbatim. */
export function reasoningEffortLabel(value: string | null | undefined): string {
  const effort = (value ?? '').trim();
  if (!effort) return '継承';
  return REASONING_EFFORT_OPTIONS.find((o) => o.value === effort)?.label ?? effort;
}

/** Hermes epoch seconds -> `10/14 (水) 09:30`, with the year only when it is not this year. */
export function formatTaskTime(epochSeconds: number | null | undefined, now = new Date()): string {
  if (typeof epochSeconds !== 'number' || !Number.isFinite(epochSeconds) || epochSeconds <= 0) return '';
  const d = new Date(epochSeconds * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}/`;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${year}${d.getMonth() + 1}/${d.getDate()} (${'日月火水木金土'[d.getDay()]}) ${hh}:${mm}`;
}

/** PATCH for the task detail title/Brief editor: only changed fields; blank title is ignored. */
export function titleBodyPatch(
  task: Pick<KanbanTask, 'title' | 'body'>,
  draft: { title: string; body: string },
): KanbanTaskPatch {
  const patch: KanbanTaskPatch = {};
  const title = draft.title.trim();
  if (title && title !== task.title.trim()) patch.title = title;
  const body = draft.body.trim();
  if (body !== (task.body ?? '').trim()) patch.body = body;
  return patch;
}

export interface KanbanOverrideDraft {
  model: string;
  provider: string;
  /** '' = inherit, `none` = thinking OFF. */
  effort: string;
}

export function overrideDraftFromTask(
  task: Pick<KanbanTask, 'model_override' | 'provider_override' | 'reasoning_effort'>,
): KanbanOverrideDraft {
  return {
    model: (task.model_override ?? '').trim(),
    provider: (task.provider_override ?? '').trim(),
    effort: (task.reasoning_effort ?? '').trim(),
  };
}

/**
 * PATCH for the model / provider / reasoning detail sheet: a blank model clears
 * `model_override` (`clear_model_override`, provider is not sent); a changed
 * model sends `model_override` (+ provider when chosen); blank effort clears
 * via `clear_reasoning_effort`; `none` is a real value sent as-is.
 */
export function overridePatch(
  current: Pick<KanbanTask, 'model_override' | 'provider_override' | 'reasoning_effort'>,
  draft: KanbanOverrideDraft,
): KanbanTaskPatch {
  const patch: KanbanTaskPatch = {};
  const curModel = (current.model_override ?? '').trim();
  const curProvider = (current.provider_override ?? '').trim();
  const model = draft.model.trim();
  const provider = draft.provider.trim();
  if (!model) {
    if (curModel) patch.clearModelOverride = true;
  } else if (model !== curModel || provider !== curProvider) {
    patch.modelOverride = model;
    if (provider) patch.providerOverride = provider;
  }
  const curEffort = (current.reasoning_effort ?? '').trim();
  const effort = draft.effort.trim();
  if (effort !== curEffort) {
    if (effort) patch.reasoningEffort = effort;
    else patch.clearReasoningEffort = true;
  }
  return patch;
}

/** Open (non-archived, non-done) task count from `/assignees` counts. */
export function openTaskCount(counts: Record<string, number> | null | undefined): number {
  let total = 0;
  for (const [status, n] of Object.entries(counts ?? {})) {
    if (status === 'done' || status === 'archived') continue;
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

// ---------------------------------------------------------------- errors (JA)

function blockerLine(blocker: KanbanConflictDetail['blockers'][number], workflow?: KanbanWorkflow): string {
  const status = blocker.status ? stageLabel(blocker.status, workflow) : '';
  if (blocker.title && blocker.title !== blocker.id) {
    const extra = status ? `、状態: ${status}` : '';
    return `・${blocker.title}（ID: ${blocker.id}${extra}）`;
  }
  return `・ID: ${blocker.id}${status ? `（状態: ${status}）` : ''}`;
}

/** Japanese reason + blocker list for a 409 conflict. */
export function conflictText(conflict: KanbanConflictDetail, workflow?: KanbanWorkflow): string {
  const target = conflict.target ? `「${stageLabel(conflict.target, workflow)}」` : '移動先';
  let head: string;
  switch (conflict.reason) {
    case 'parents':
      head = `${target}へ移動できません。親タスクが未完了です。`;
      break;
    case 'unsatisfied-parents':
      head = `${target}へ移動できません。依存する親タスクが未完了です。`;
      break;
    case 'transition':
      head = `${target}へは現在の状態から移動できません。`;
      break;
    case 'reassign-running':
      head = '実行中のタスクの担当は変更できません。';
      break;
    default:
      head = conflict.raw ? `操作できませんでした。${conflict.raw}` : '操作できませんでした。';
  }
  const blockers = conflict.blockers ?? [];
  if (blockers.length) return `${head}\n${blockers.map((b) => blockerLine(b, workflow)).join('\n')}`;
  if ((conflict.reason === 'parents' || conflict.reason === 'unsatisfied-parents') && conflict.raw) {
    return `${head}\n${conflict.raw}`;
  }
  return head;
}

type ErrorLike = {
  kind?: unknown;
  message?: unknown;
  detail?: unknown;
  status?: unknown;
  conflict?: unknown;
};

/** User-facing Japanese text for any Kanban write failure (completion blocked called out). */
export function describeKanbanFailure(error: unknown, workflow?: KanbanWorkflow): string {
  if (!error) return '操作できませんでした。';
  if (error instanceof KanbanConflict) return conflictText(error.conflict, workflow);
  if (error instanceof KanbanLinkError) return error.message;
  const rec = (typeof error === 'object' && error ? error : {}) as ErrorLike;
  const kind = typeof rec.kind === 'string' ? rec.kind : '';
  const message = typeof rec.message === 'string' ? rec.message.trim() : '';
  const detail = typeof rec.detail === 'string' ? rec.detail.trim() : '';
  if (kind === 'conflict' && rec.conflict && typeof rec.conflict === 'object') {
    return conflictText(rec.conflict as KanbanConflictDetail, workflow);
  }
  const raw = message || detail;
  if (/completion blocked/i.test(raw)) {
    return `完了できませんでした。結果または完了メモが必要です。\n${raw}`;
  }
  if (kind === 'read-only') return raw || 'テストモード中は Kanban を変更できません';
  if (kind === 'unsupported') return raw || 'このサーバーでは Kanban を利用できません';
  if (kind === 'auth') return raw || '認証が必要です。サインインし直してください';
  if (raw) return kind === 'request' ? `操作できませんでした: ${raw}` : raw;
  return '操作できませんでした。接続を確かめてください';
}
