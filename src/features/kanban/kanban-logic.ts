// Pure Kanban UI logic (no React Native): local search + filter application,
// peek-paging column math, schedule presets/parsing, create-stage selection,
// priority steps, idempotency keys and Japanese error/conflict copy.
import { KanbanConflict, type KanbanConflictDetail, type KanbanTaskPatch } from '../../hermes/kanban/kanban-api';
import { scheduledUntilFromReason } from '../../hermes/kanban/schedule';
import type { KanbanFilters } from '../../hermes/kanban/scope';
import type { KanbanProfile, KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { RUNNING, stageLabel } from '../../hermes/kanban/workflow';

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

/** Epoch ms of a scheduled card: `scheduled_until` (seconds) first, else the SCHEDULED_UNTIL reason. */
export function taskScheduledUntilMs(task: Pick<KanbanTask, 'scheduled_until' | 'latest_summary'>): number | null {
  if (typeof task.scheduled_until === 'number' && Number.isFinite(task.scheduled_until) && task.scheduled_until > 0) {
    return task.scheduled_until * 1000;
  }
  return scheduledUntilFromReason(task.latest_summary);
}

/** Short blocked reason Hermes hands back through the latest run summary. */
export function taskBlockedReason(task: Pick<KanbanTask, 'latest_summary'>): string | null {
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

/** One idempotency key per sheet open (prevents a double-tap duplicate). */
export function createIdempotencyKey(nowMs = Date.now()): string {
  const uuid = globalThis.crypto?.randomUUID?.()
    ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const n = (Math.random() * 16) | 0;
      return (c === 'x' ? n : (n & 3) | 8).toString(16);
    });
  return `kanban-${nowMs.toString(36)}-${uuid}`;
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
  return blockers.length ? `${head}\n${blockers.map((b) => blockerLine(b, workflow)).join('\n')}` : head;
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
