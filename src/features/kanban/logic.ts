// Pure Kanban board logic shared by the hooks, API and UI: status labels / ordering / manual
// transition matrix (based on hermes_cli.kanban_workflow.DEFAULT_WORKFLOW with client-safe
// exclusions), task search, counts, priority helpers, time formatting and request-race /
// board-selection guards.
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import { relativeTime } from '../chat/logic/history';
import type {
  KanbanBoardMeta, KanbanColumn, KanbanEvent, KanbanTask, KanbanTaskPatch,
} from './types';

export const ARCHIVED_STATUS = 'archived';

/** Default workflow board columns, in display order (matches Hermes `DEFAULT_WORKFLOW`). */
export const KANBAN_STATUS_ORDER = [
  'triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done',
] as const;

/** Every status a task can hold under the default workflow, including the archive filter. */
export const KANBAN_STATUSES = [...KANBAN_STATUS_ORDER, ARCHIVED_STATUS] as const;

const STATUS_LABELS: Record<string, string> = {
  triage: 'Triage',
  todo: 'Todo',
  scheduled: 'Scheduled',
  ready: 'Ready',
  running: 'Running',
  blocked: 'Blocked',
  review: 'Review',
  done: 'Done',
  archived: 'Archived',
};

/** Display label for a status key; unknown/custom statuses get a readable humanized fallback. */
export function statusLabel(status: string): string {
  const key = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (!key) return 'Unknown';
  if (Object.hasOwn(STATUS_LABELS, key)) return STATUS_LABELS[key];
  const fallback = key
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return fallback || 'Unknown';
}

/** Rank of a status in the default workflow; unknown statuses sort after every known one. */
export function statusRank(status: string): number {
  const index = (KANBAN_STATUSES as readonly string[]).indexOf(status);
  return index === -1 ? KANBAN_STATUSES.length : index;
}

/** Known statuses first in workflow order, then unknown statuses in first-seen order. */
export function orderStatuses(statuses: readonly string[]): string[] {
  const unique = [...new Set(statuses)];
  const known = KANBAN_STATUS_ORDER.filter((s) => unique.includes(s));
  const unknown = unique.filter((s) => !(KANBAN_STATUS_ORDER as readonly string[]).includes(s));
  return [...known, ...unknown];
}

// Manual PATCH/drag moves a human may request (`src -> dst`), based on the live dashboard API in
// hermes_cli.kanban_workflow.DEFAULT_WORKFLOW. Archiving is always allowed as a destination and is
// handled in `canSetStatus`; `running` is never a manual destination. Two server-accepted moves are
// deliberately not offered client-side: `scheduled` (the UI cannot set a wake deadline, so a task
// parked without one never auto-resumes) and `review -> todo` (the server routes it through
// `reopen_review_task`, which re-gates to `ready`/`todo`; `review -> ready` is the honest target).
// Transitions FROM `scheduled` remain as the server allows.
export const MANUAL_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  triage: ['todo', 'ready'],
  todo: ['triage', 'ready'],
  scheduled: ['triage', 'todo', 'ready'],
  ready: ['triage', 'todo', 'blocked', 'review', 'done'],
  running: ['triage', 'todo', 'ready', 'blocked', 'review', 'done'],
  blocked: ['triage', 'todo', 'ready', 'done'],
  review: ['triage', 'ready', 'done'],
  done: ['triage', 'todo', 'ready'],
  archived: ['triage', 'todo', 'ready'],
};

/**
 * True when a human may PATCH `from -> to`. `running` is forbidden as a destination (workers only
 * reach it through the dispatcher/claim path); archiving any non-archived task and restoring from
 * `archived` are allowed; `from === to` and unknown targets are refused.
 */
export function canSetStatus(from: string | null | undefined, to: string | null | undefined): boolean {
  if (typeof from !== 'string' || typeof to !== 'string') return false;
  const src = from.trim(), dst = to.trim();
  if (!src || !dst || src === dst) return false;
  if (dst === 'running') return false;
  if (dst === ARCHIVED_STATUS) return src !== ARCHIVED_STATUS;
  if (src === ARCHIVED_STATUS) return (MANUAL_TRANSITIONS[ARCHIVED_STATUS] ?? []).includes(dst);
  return Object.hasOwn(MANUAL_TRANSITIONS, src) && MANUAL_TRANSITIONS[src].includes(dst);
}

/**
 * Allowed PATCH status targets for `current`, in workflow order. Pass `includeArchived: true` to
 * offer archiving in the same picker; `running` and `scheduled` (no deadline input) are never
 * offered as destinations, and `review -> todo` is omitted in favor of `ready`.
 */
export function manualStatusOptions(
  current: string | null | undefined,
  options: { includeArchived?: boolean } = {},
): string[] {
  if (typeof current !== 'string' || !current.trim()) return [];
  const targets: string[] = [...KANBAN_STATUS_ORDER];
  if (options.includeArchived) targets.push(ARCHIVED_STATUS);
  return targets.filter((to) => canSetStatus(current, to));
}

export interface KanbanOwnerIdentity {
  demo: boolean;
  scope: string | null;
}

export interface KanbanServerIdentity {
  demo: boolean;
  origin: string | null;
  username: string | null;
  subject: string | null;
  issuer: string | null;
  /** Transient connection state; accepted for structural compatibility, intentionally excluded. */
  state?: unknown;
}

/**
 * Stable identity key for account/server-scoped Kanban state (cached selection and hook state).
 * Deliberately excludes transient connection state so a same-account reconnect keeps the board
 * and open sheets instead of resetting them.
 */
export function kanbanConnectionKey(auth: KanbanServerIdentity, owner: KanbanOwnerIdentity): string {
  return [
    owner.demo ? 'demo' : 'account',
    owner.scope ?? '',
    auth.demo ? 'demo' : 'live',
    auth.origin ?? '',
    auth.username ?? '',
    auth.subject ?? '',
    auth.issuer ?? '',
  ].join('\n');
}

/** Filter tasks by query across title, body, assignee and id (width/case insensitive). */
export function filterTasks(tasks: readonly KanbanTask[], query: string): KanbanTask[] {
  if (!query.trim()) return [...tasks];
  return tasks.filter((task) => matchesQuery(query, task.title, task.body, task.assignee, task.id));
}

const BLOCK_TRIGGER_KINDS = new Set(['blocked', 'gave_up']);
// Events that move a task out of a blocked state (or represent a later block policy outcome);
// an older `blocked` event must not be shown as the current reason after any of these.
const BLOCK_CLEAR_KINDS = new Set([
  'unblocked', 'status', 'completed', 'review_requested', 'review_reopened', 'scheduled',
  'promoted_manual', 'archived', 'block_loop_detected', 'dependency_wait',
]);

const nonBlankText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null;

/**
 * The current block reason for a task, from its newest block-trigger event (`blocked` / `gave_up`)
 * when that event is still current; an older `blocked` event is ignored if a later unblock, status
 * change, or newer block-trigger event supersedes it. Returns null unless `task.status === 'blocked'`
 * and falls back to `task.blockReason`. Never uses `latestSummary` as a block reason.
 */
export function currentBlockReason(task: KanbanTask, events: readonly KanbanEvent[]): string | null {
  if (task.status !== 'blocked') return null;
  const fallback = nonBlankText(task.blockReason);
  const ordered = [...events].sort((a, b) => b.id - a.id || b.createdAt - a.createdAt);
  for (const event of ordered) {
    if (BLOCK_TRIGGER_KINDS.has(event.kind)) {
      const payload = event.payload;
      if (!payload || typeof payload !== 'object') return fallback;
      if (event.kind === 'gave_up') {
        return nonBlankText(payload.error) ?? nonBlankText(payload.reason) ?? fallback;
      }
      return nonBlankText(payload.reason) ?? nonBlankText(payload.block_reason) ?? fallback;
    }
    if (BLOCK_CLEAR_KINDS.has(event.kind)) return fallback;
  }
  return fallback;
}

/** Per-status task counts over a flat task list (only statuses present). */
export function statusCounts(tasks: readonly KanbanTask[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of tasks) {
    const status = task.status || 'unknown';
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}

/** Counts per workflow column (same keys as `column.name`). */
export function columnCounts(columns: readonly KanbanColumn[]): Record<string, number> {
  return Object.fromEntries(columns.map((column) => [column.name, column.tasks.length]));
}

/** True when the task is being run by a worker (status `running`). */
export function isRunning(task: { status?: string | null } | null | undefined): boolean {
  return task?.status === 'running';
}

/** Safe numeric comment-count accessor for a task card. */
export function commentCount(task: Pick<KanbanTask, 'commentCount'> | null | undefined): number {
  const n = task?.commentCount;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// Priority is an integer tiebreaker on Hermes; higher is claimed first (`priority DESC`).
export const PRIORITY_OPTIONS = [
  { value: 0, label: '通常' },
  { value: 1, label: '高' },
  { value: 2, label: '緊急' },
] as const;

/** Normalize an arbitrary priority input to an integer (non-finite -> fallback, default 0). */
export function normalizePriority(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.trunc(value);
}

/** Display label for a priority; 0 is normal, 1 high, 2 urgent, higher/negative fall back to numbers. */
export function priorityLabel(priority: number): string {
  if (typeof priority !== 'number' || !Number.isFinite(priority) || priority === 0) return '通常';
  const n = Math.trunc(priority);
  if (n === 1) return '高';
  if (n === 2) return '緊急';
  if (n < 0) return `低 (${n})`;
  return `P${n}`;
}

/** Stable descending-priority sort (the dispatcher's claim order); ties keep input order. */
export function sortByPriority<T extends { priority: number }>(tasks: readonly T[]): T[] {
  return tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => normalizePriority(b.task.priority) - normalizePriority(a.task.priority) || a.index - b.index)
    .map(({ task }) => task);
}

/** Relative time from a Hermes epoch-seconds stamp, reusing the chat history formatter. */
export function taskTimeLabel(epochSeconds: number | null | undefined, now = new Date()): string {
  if (typeof epochSeconds !== 'number' || !Number.isFinite(epochSeconds) || epochSeconds <= 0) return '';
  return relativeTime(epochSeconds * 1000, now);
}

/** Pick the board slug to show: keep `preferred` if it still exists, else server `current`, else first board. */
export function resolveBoardSlug(
  boards: readonly Pick<KanbanBoardMeta, 'slug'>[],
  serverCurrent?: string | null,
  preferred?: string | null,
): string | null {
  const slugs = new Set(boards.map((b) => b.slug).filter(Boolean));
  if (preferred && slugs.has(preferred)) return preferred;
  if (serverCurrent && slugs.has(serverCurrent)) return serverCurrent;
  return boards.find((b) => !!b.slug)?.slug ?? null;
}

export interface KanbanRequestGate {
  /** Start a request and return its token; supersedes every earlier token. */
  begin(): number;
  /** True only while `token` is still the latest begun request. */
  isCurrent(token: number): boolean;
  /** Cancel everything begun so far (board/account switch or unmount). */
  invalidate(): void;
}

/** Pure stale-response guard for board switches and connection/account changes. */
export function createRequestGate(): KanbanRequestGate {
  let generation = 0;
  return {
    begin() {
      return ++generation;
    },
    isCurrent(token: number) {
      return token === generation;
    },
    invalidate() {
      generation++;
    },
  };
}

/** True when a patch carries a status transition that the client must refuse before sending. */
export function isForbiddenStatusPatch(patch: Pick<KanbanTaskPatch, 'status'>, currentStatus?: string): boolean {
  if (patch.status === undefined) return false;
  if (patch.status === 'running') return true;
  return currentStatus !== undefined && !canSetStatus(currentStatus, patch.status);
}

/** User-facing Japanese message for any Kanban error; mirrors api.ts error names/status for purity. */
export function kanbanErrorMessage(error: unknown): string {
  const name = typeof (error as { name?: unknown } | null)?.name === 'string' ? (error as { name: string }).name : '';
  const message = typeof (error as { message?: unknown } | null)?.message === 'string' ? (error as { message: string }).message : '';
  if (name === 'KanbanStatusError' || name === 'KanbanValidationError') {
    return message || '入力内容を確認してください';
  }
  if (name === 'KanbanNotFoundError') return 'タスクが見つかりませんでした';
  if (name === 'KanbanUnavailableError') return 'Kanban プラグインがサーバーで有効になっていません';
  const rawStatus = (error as { status?: unknown } | null)?.status;
  const match = /\bHTTP (\d{3})\b/.exec(message);
  const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus)
    ? rawStatus
    : match ? Number(match[1]) : undefined;
  if (status === 404 || status === 405 || status === 501) return 'Kanban プラグインがサーバーで有効になっていません';
  if (status === 409) return '状態を変更できませんでした（依存タスクや実行中の処理を確認してください）';
  if (status === 400 || status === 422) return '入力内容を確認してください';
  if (status === 403) return 'この操作を行う権限がありません';
  if (name === 'KanbanRequestError' && status !== undefined) return `操作に失敗しました (HTTP ${status})`;
  if (message === 'No HTTP session' || name === 'SyntaxError') return 'Kanban プラグインがサーバーで有効になっていません';
  return 'サーバーに接続できませんでした';
}
