// Pure Kanban Phase 4 UI logic (no React Native): pinned board order + local
// board layout, missing-board fallback choice, multi-select pruning, bulk result
// summaries (incl. per-id bulk delete folding), board form validation /
// create-update body building, orchestration dirty patches, profile-description
// state, home-channel subscription toggles/rollback, board stats aggregation +
// Japanese age formatting, and read-only gating. The React Native sheets/screens
// only render these decisions; bun tests drive this module directly.
import type {
  KanbanBoardPatch, KanbanBulkTaskPatch, KanbanOrchestrationPatch, NewKanbanBoardInput,
} from '../../hermes/kanban/kanban-api';
import {
  normalizeKanbanBoardPrefs, type KanbanBoardPrefs,
} from '../../hermes/kanban/scope';
import type {
  KanbanBoardMeta, KanbanBoardStats, KanbanHomeChannel, KanbanOrchestration, KanbanProfile,
  KanbanProject, KanbanTask, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { AGENT_PALETTE, agentColor, mix, type Theme } from '../../theme/tokens';
import { DEFAULT_WORKFLOW, stageIcon, stageLabel } from '../../hermes/kanban/workflow';

// ---------------------------------------------------------------- board layout / pins

const cleanSlugs = (slugs: readonly string[] | null | undefined): string[] => {
  const out: string[] = [];
  for (const raw of slugs ?? []) {
    const slug = typeof raw === 'string' ? raw.trim() : '';
    if (slug && !out.includes(slug)) out.push(slug);
  }
  return out;
};

/**
 * Display order for the live board slugs: pinned boards first (in stored pin
 * order), then the rest in the persisted display order, then any server boards
 * the store has never seen. Unknown/removed slugs in prefs are ignored here but
 * stay in storage so a returning board keeps its slot.
 */
export function orderBoardSlugs(slugs: readonly string[], prefs?: Partial<KanbanBoardPrefs> | null): string[] {
  const known = cleanSlugs(slugs);
  const knownSet = new Set(known);
  const normalized = normalizeKanbanBoardPrefs(prefs);
  const pinned = normalized.pinned.filter((slug) => knownSet.has(slug));
  const pinnedSet = new Set(pinned);
  const ordered = [...pinned];
  const seen = new Set(ordered);
  for (const slug of normalized.order) {
    if (!knownSet.has(slug) || pinnedSet.has(slug) || seen.has(slug)) continue;
    ordered.push(slug);
    seen.add(slug);
  }
  for (const slug of known) {
    if (seen.has(slug)) continue;
    ordered.push(slug);
    seen.add(slug);
  }
  return ordered;
}

/** `orderBoardSlugs` for full board metadata objects (stable object identity). */
export function orderKanbanBoards<T extends { slug: string }>(
  boards: readonly T[], prefs?: Partial<KanbanBoardPrefs> | null,
): T[] {
  const bySlug = new Map<string, T>();
  for (const board of boards ?? []) {
    const slug = typeof board?.slug === 'string' ? board.slug.trim() : '';
    if (slug && !bySlug.has(slug)) bySlug.set(slug, board);
  }
  return orderBoardSlugs([...bySlug.keys()], prefs).map((slug) => bySlug.get(slug)!);
}

export function isBoardPinned(prefs: Partial<KanbanBoardPrefs> | null | undefined, slug: string): boolean {
  const target = (slug ?? '').trim();
  return !!target && normalizeKanbanBoardPrefs(prefs).pinned.includes(target);
}

/** Pin/unpin a live board slug (new pins append to the pinned group like Desktop). */
export function toggleBoardPin(
  slugs: readonly string[], prefs: Partial<KanbanBoardPrefs> | null | undefined, slug: string,
): KanbanBoardPrefs {
  const target = (slug ?? '').trim();
  const normalized = normalizeKanbanBoardPrefs(prefs);
  if (!target || !cleanSlugs(slugs).includes(target)) return normalized;
  const pinned = normalized.pinned.includes(target)
    ? normalized.pinned.filter((item) => item !== target)
    : [...normalized.pinned, target];
  return normalizeKanbanBoardPrefs({ pinned, order: normalized.order });
}

/** Whether moving `slug` up/down swaps with a neighbor in the same pinned group. */
export function canMoveBoard(
  slugs: readonly string[], prefs: Partial<KanbanBoardPrefs> | null | undefined, slug: string,
): { up: boolean; down: boolean } {
  const normalized = normalizeKanbanBoardPrefs(prefs);
  const display = orderBoardSlugs(slugs, normalized);
  const index = display.indexOf((slug ?? '').trim());
  if (index < 0) return { up: false, down: false };
  const pinned = new Set(normalized.pinned);
  const sameGroup = (a: string, b: string) => pinned.has(a) === pinned.has(b);
  return {
    up: index > 0 && sameGroup(display[index]!, display[index - 1]!),
    down: index < display.length - 1 && sameGroup(display[index]!, display[index + 1]!),
  };
}

/**
 * Move a board one step up (`direction = -1`) or down (`1`) inside its pinned
 * group, then persist the resulting display order. Crossing the pin boundary or
 * an out-of-range / unknown slug is a no-op. Unknown stored slugs are retained.
 */
export function moveBoardOrder(
  slugs: readonly string[], prefs: Partial<KanbanBoardPrefs> | null | undefined, slug: string, direction: -1 | 1,
): KanbanBoardPrefs {
  const normalized = normalizeKanbanBoardPrefs(prefs);
  const known = cleanSlugs(slugs);
  const display = orderBoardSlugs(known, normalized);
  const index = display.indexOf((slug ?? '').trim());
  const targetIndex = index + direction;
  if (direction !== -1 && direction !== 1) return normalized;
  if (index < 0 || targetIndex < 0 || targetIndex >= display.length) return normalized;
  const pinnedSet = new Set(normalized.pinned);
  if (pinnedSet.has(display[index]!) !== pinnedSet.has(display[targetIndex]!)) return normalized;
  const swapped = [...display];
  [swapped[index], swapped[targetIndex]] = [swapped[targetIndex]!, swapped[index]!];
  const knownSet = new Set(known);
  const hiddenPinned = normalized.pinned.filter((item) => !knownSet.has(item));
  const hiddenOrder = normalized.order.filter((item) => !knownSet.has(item));
  return normalizeKanbanBoardPrefs({
    pinned: [...swapped.filter((item) => pinnedSet.has(item)), ...hiddenPinned],
    order: [...swapped, ...hiddenOrder],
  });
}

/** Card count shown in the switcher / management rows (same rule as the board switcher). */
export function boardTaskCount(meta: Pick<KanbanBoardMeta, 'total' | 'counts'> | null | undefined): number {
  if (typeof meta?.total === 'number' && Number.isFinite(meta.total)) return meta.total;
  let sum = 0;
  for (const [key, value] of Object.entries(meta?.counts ?? {})) {
    if (key === 'archived') continue;
    if (typeof value === 'number' && Number.isFinite(value)) sum += value;
  }
  return sum;
}

/** Composite custom colours on paper before choosing the glyph ink. Keep the server value on save. */
export function boardColor(value: string | null | undefined, theme: Theme): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!/^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i.test(raw)) return null;
  const hex = raw.length <= 5 ? raw.replace(/[a-f\d]/gi, '$&$&') : raw;
  return hex.length === 9 ? mix(hex.slice(0, 7), theme.surface, parseInt(hex.slice(7), 16) / 255) : agentColor(hex, theme.dark);
}

export const BOARD_COLOR_PRESETS = AGENT_PALETTE.map(({ light, name }) => ({ value: light, label: name }));

export function workspaceKindLabel(kind: string | null | undefined): string {
  const key = (kind ?? '').trim();
  if (!key) return '未設定';
  if (key === 'scratch') return 'スクラッチ（一時領域）';
  if (key === 'worktree') return 'ワークツリー';
  if (key === 'dir') return 'ディレクトリ';
  return key;
}

// ---------------------------------------------------------------- missing-board fallback

/**
 * Safe board to show when the previous selection vanished (archived/deleted):
 * `default` whenever it still exists, else the server's current board if live,
 * else the first remaining live board. Ignores archived tombstones.
 */
export function fallbackBoardSlug(
  boards: readonly Pick<KanbanBoardMeta, 'slug' | 'archived'>[], serverCurrent?: string | null,
): string {
  const live: string[] = [];
  for (const board of boards ?? []) {
    const slug = typeof board?.slug === 'string' ? board.slug.trim() : '';
    if (!slug || board.archived === true || live.includes(slug)) continue;
    live.push(slug);
  }
  if (!live.length) return '';
  if (live.includes('default')) return 'default';
  const current = (serverCurrent ?? '').trim();
  if (current && live.includes(current)) return current;
  return live[0]!;
}

/** `fallbackBoardSlug` for a fresh connection with no stored selection: prefer the server's
 * `current` board (pre-Phase-4 behaviour), else the first live board. */
export function initialBoardSlug(
  boards: readonly Pick<KanbanBoardMeta, 'slug' | 'archived'>[], serverCurrent?: string | null,
): string {
  const live: string[] = [];
  for (const board of boards ?? []) {
    const slug = typeof board?.slug === 'string' ? board.slug.trim() : '';
    if (!slug || board.archived === true || live.includes(slug)) continue;
    live.push(slug);
  }
  if (!live.length) return '';
  const current = (serverCurrent ?? '').trim();
  if (current && live.includes(current)) return current;
  return live[0]!;
}

/** True for a 404 "board missing/archived" write/fetch failure (triggers fallback). */
export function isBoardGoneError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const rec = error as { status?: unknown; message?: unknown; detail?: unknown };
  if (rec.status !== 404) return false;
  const raw = `${typeof rec.detail === 'string' ? rec.detail : ''}\n${typeof rec.message === 'string' ? rec.message : ''}`;
  return /board ['"].+['"] (?:does not exist|is archived)/i.test(raw)
    || /ボードが見つかりません/.test(raw)
    || /アーカイブ済みのボード/.test(raw);
}

// ---------------------------------------------------------------- multi-select

export function normalizeSelectedIds(ids: Iterable<string> | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of ids ?? []) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** Drop selected ids that are not in the currently visible task set. */
export function pruneSelection(
  selected: ReadonlySet<string>, visibleIds: Iterable<string>,
): Set<string> {
  const visible = visibleIds instanceof Set ? visibleIds : new Set(visibleIds);
  const next = new Set<string>();
  for (const id of selected) {
    if (visible.has(id)) next.add(id);
  }
  return next;
}

export function sameSelection(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

export function toggleSelectedId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else if (id) next.add(id);
  return next;
}

export interface ColumnSelectionState {
  selectedCount: number;
  allSelected: boolean;
  someSelected: boolean;
}

export function columnSelection(
  tasks: readonly Pick<KanbanTask, 'id'>[], selected: ReadonlySet<string>,
): ColumnSelectionState {
  let selectedCount = 0;
  for (const task of tasks ?? []) {
    if (selected.has(task.id)) selectedCount++;
  }
  return {
    selectedCount,
    allSelected: tasks.length > 0 && selectedCount === tasks.length,
    someSelected: selectedCount > 0,
  };
}

/** Add or remove a column's task ids from the selection (other columns stay untouched). */
export function setColumnSelection(
  selected: ReadonlySet<string>, ids: Iterable<string>, on: boolean,
): Set<string> {
  const next = new Set(selected);
  for (const raw of ids) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id) continue;
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** Priority shared by every selected task, or 0 when mixed / empty. */
export function commonPriority(tasks: readonly Pick<KanbanTask, 'priority'>[]): number {
  const list = tasks ?? [];
  if (!list.length) return 0;
  const clean = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0);
  const first = clean(list[0]!.priority);
  return list.every((task) => clean(task.priority) === first) ? first : 0;
}

// ---------------------------------------------------------------- bulk operations

export type KanbanBulkAction = 'status' | 'assignee' | 'priority' | 'archive' | 'delete';

/** Dispatcher-owned columns Desktop doesn't offer as bulk move targets. */
export const LOCKED_BULK_STATUSES = ['review', 'running', 'scheduled'] as const;

/** Bulk status-move targets in workflow order (never review / running / scheduled / archived). */
export function bulkStatusTargets(workflow: KanbanWorkflow | null | undefined): string[] {
  const locked = new Set<string>(LOCKED_BULK_STATUSES);
  const archived = (workflow?.archived ?? 'archived').trim();
  const out: string[] = [];
  for (const column of workflow?.columns ?? []) {
    const key = typeof column?.key === 'string' ? column.key.trim() : '';
    if (!key || locked.has(key) || key === archived || out.includes(key)) continue;
    out.push(key);
  }
  return out;
}

/** Normalise raw per-id results into the phase-4 `KanbanBulkResult` shape. */
export function buildKanbanBulkResult(results: readonly { id: string; ok: boolean; error?: string }[]): {
  results: Array<{ id: string; ok: boolean; error?: string }>;
  okIds: string[];
  failed: Array<{ id: string; reason: string }>;
  okCount: number;
  failedCount: number;
} {
  const normalized: Array<{ id: string; ok: boolean; error?: string }> = [];
  for (const item of results ?? []) {
    const id = typeof item?.id === 'string' ? item.id : '';
    if (!id) continue;
    const ok = item.ok === true;
    const error = typeof item.error === 'string' && item.error ? item.error : undefined;
    normalized.push({ id, ok, ...(error ? { error } : {}) });
  }
  const okIds = normalized.filter((item) => item.ok).map((item) => item.id);
  const failed = normalized.filter((item) => !item.ok)
    .map((item) => ({ id: item.id, reason: item.error ?? '操作に失敗しました' }));
  return { results: normalized, okIds, failed, okCount: okIds.length, failedCount: failed.length };
}

/**
 * Fold per-id `deleteTask` outcomes (there is no server bulk delete) into the
 * same `KanbanBulkResult` shape `POST /tasks/bulk` returns. `settled` matches
 * `ids` order; rejected reasons become per-id failure text via `describeError`.
 */
export function foldBulkDeleteSettled(
  ids: readonly string[],
  settled: readonly PromiseSettledResult<unknown>[],
  describeError: (reason: unknown) => string,
): ReturnType<typeof buildKanbanBulkResult> {
  const items = ids.map((id, index) => {
    const outcome = settled[index];
    if (outcome && outcome.status === 'fulfilled') return { id, ok: true };
    const reason = outcome && outcome.status === 'rejected' ? describeError(outcome.reason) : '';
    return { id, ok: false, error: reason.trim() || '操作に失敗しました' };
  });
  return buildKanbanBulkResult(items);
}

export interface KanbanBulkFailureRow {
  id: string;
  /** Task title when known, else the id. */
  title: string;
  reason: string;
}

export interface KanbanBulkSummary {
  okCount: number;
  failedCount: number;
  allOk: boolean;
  failed: KanbanBulkFailureRow[];
  /** e.g. `成功 2 件・失敗 1 件` */
  countsText: string;
}

export function summarizeBulkResult(
  result: { okCount: number; failedCount: number; failed: readonly { id: string; reason: string }[] },
  titleOf: (id: string) => string | null | undefined,
): KanbanBulkSummary {
  const failed = (result.failed ?? []).map((row) => ({
    id: row.id,
    title: (titleOf(row.id) ?? '').trim() || row.id,
    reason: (row.reason ?? '').trim() || '操作に失敗しました',
  }));
  const okCount = Math.max(0, result.okCount);
  const failedCount = Math.max(0, result.failedCount);
  return {
    okCount,
    failedCount,
    allOk: failedCount === 0,
    failed,
    countsText: `成功 ${okCount} 件・失敗 ${failedCount} 件`,
  };
}

/** Brief all-success confirmation toast copy. */
export function bulkSuccessMessage(action: KanbanBulkAction, count: number): string {
  const n = Math.max(0, Math.trunc(count));
  switch (action) {
    case 'status': return `${n} 件のステータスを移動しました`;
    case 'assignee': return `${n} 件の担当を変更しました`;
    case 'priority': return `${n} 件の優先度を変更しました`;
    case 'archive': return `${n} 件をアーカイブしました`;
    case 'delete': return `${n} 件を削除しました`;
  }
}

/**
 * Selection after a bulk operation: succeeded ids are cleared, failed ids stay
 * selected for retry (Desktop keeps failed cards selected). Ids missing from
 * the result also stay selected rather than silently dropping.
 */
export function selectionAfterBulk(
  selected: ReadonlySet<string>, result: { okIds: readonly string[] },
): Set<string> {
  const ok = new Set(result.okIds);
  const next = new Set<string>();
  for (const id of selected) if (!ok.has(id)) next.add(id);
  return next;
}

/** Context captured when a bulk operation starts; results are dropped if stale. */
export interface KanbanBulkOpContext {
  boardSlug: string;
  generation: number;
}

export function bulkOpIsCurrent(
  op: KanbanBulkOpContext, boardSlug: string, generation: number,
): boolean {
  return op.boardSlug === boardSlug && op.generation === generation;
}

/**
 * Re-check a bulk delete confirmation against the current selection + visible
 * tasks (same board): confirm when unchanged, update the dialog when targets
 * changed, cancel when the board changed or nothing is selected anymore.
 */
export type BulkDeleteRecheck =
  | { action: 'cancel'; ids: string[] }
  | { action: 'update'; ids: string[] }
  | { action: 'confirm'; ids: string[] };

export function recheckBulkDeleteTargets(
  shownIds: readonly string[] | null | undefined,
  currentIds: readonly string[] | null | undefined,
  sameBoard: boolean,
): BulkDeleteRecheck {
  if (!sameBoard) return { action: 'cancel', ids: [] };
  const current = normalizeSelectedIds(currentIds);
  if (!current.length) return { action: 'cancel', ids: [] };
  const shown = normalizeSelectedIds(shownIds);
  const same = shown.length === current.length && shown.every((id) => current.includes(id));
  return { action: same ? 'confirm' : 'update', ids: current };
}

/** True for a non-per-id bulk failure where partial changes may have applied (timeout / network / 5xx). */
export function isUncertainBulkFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const rec = error as { kind?: unknown; status?: unknown };
  if (rec.kind === 'read-only' || rec.kind === 'auth' || rec.kind === 'unsupported' || rec.kind === 'conflict') {
    return false;
  }
  const status = typeof rec.status === 'number' ? rec.status : undefined;
  if (status !== undefined) return status >= 500;
  return true;
}

/** User-facing copy for an uncertain bulk failure (board is reloaded by the caller). */
export function bulkUncertainFailureText(described: string): string {
  const detail = (described ?? '').trim();
  const lead = '一括操作の結果を確認できませんでした。一部のタスクにだけ反映された可能性があります。ボードを再読み込みしました。';
  return detail ? `${lead}\n${detail}` : lead;
}

/** Bulk status patch mirroring the single-task move: `done` sends a common note as `result`. */
export function bulkStatusPatch(status: string, completionNote?: string | null): KanbanBulkTaskPatch {
  const patch: KanbanBulkTaskPatch = { status };
  if (status === 'done') {
    const note = (completionNote ?? '').trim();
    if (note) patch.result = note;
  }
  return patch;
}

/** `done` needs a completion note unless every selected task is coming from review. */
export function bulkNeedsCompletionNote(tasks: readonly Pick<KanbanTask, 'status'>[] | null | undefined): boolean {
  return (tasks ?? []).some((task) => !!task && task.status !== 'review');
}

// ---------------------------------------------------------------- board form

export const BOARD_SLUG_PATTERN = /^[a-z0-9][a-z0-9\-_]{0,63}$/;
export const BOARD_SLUG_MESSAGE =
  'ボード slug は半角英小文字・数字・ハイフン・アンダースコアで 1〜64 文字にしてください（先頭は英数字）';
export const BOARD_SLUG_REQUIRED_MESSAGE = 'ボードの slug を入力してください';
export const BOARD_NAME_REQUIRED_MESSAGE = 'ボード名を入力してください';
export const BOARD_WORKDIR_ABSOLUTE_MESSAGE = '作業ディレクトリは絶対パスで指定してください';
export const BOARD_SLUG_EXISTS_MESSAGE = '同じ slug のボードが既にあります。別の slug を指定してください';

/** Desktop's name → slug derivation: lowercase, non-alphanumerics collapse to `-`. */
export function boardSlugFromName(name: string): string {
  return (name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface KanbanBoardFormState {
  name: string;
  /** Create only; edit keeps the immutable board slug. */
  slug: string;
  description: string;
  icon: string;
  color: string;
  defaultWorkdir: string;
  projectId: string;
  projectProfile: string;
}

export type KanbanBoardFormMode = 'create' | 'edit';
export type KanbanBoardFormField = 'name' | 'slug' | 'defaultWorkdir';
export type BoardFormBuildResult<T> =
  | { ok: true; value: T }
  | { ok: false; field: KanbanBoardFormField; message: string };

export const emptyKanbanBoardForm = (): KanbanBoardFormState => ({
  name: '', slug: '', description: '', icon: '', color: '',
  defaultWorkdir: '', projectId: '', projectProfile: '',
});

export function boardFormFromMeta(meta: KanbanBoardMeta | null | undefined): KanbanBoardFormState {
  if (!meta) return emptyKanbanBoardForm();
  return {
    name: meta.name ?? '',
    slug: meta.slug ?? '',
    description: meta.description ?? '',
    icon: meta.icon ?? '',
    color: meta.color ?? '',
    defaultWorkdir: meta.default_workdir ?? '',
    projectId: meta.project_id ?? '',
    projectProfile: meta.project_profile ?? '',
  };
}

const isAbsoluteWorkdir = (value: string): boolean => value.startsWith('/') || value.startsWith('~');

/** Validate + map the create board form onto `POST /boards` input. */
export function buildBoardCreateInput(
  form: KanbanBoardFormState,
  existingBoards?: readonly Pick<KanbanBoardMeta, 'slug' | 'archived'>[] | null,
): BoardFormBuildResult<NewKanbanBoardInput> {
  const name = (form.name ?? '').trim();
  if (!name) return { ok: false, field: 'name', message: BOARD_NAME_REQUIRED_MESSAGE };
  const slug = (form.slug ?? '').trim().toLowerCase();
  if (!slug) return { ok: false, field: 'slug', message: BOARD_SLUG_REQUIRED_MESSAGE };
  if (!BOARD_SLUG_PATTERN.test(slug)) return { ok: false, field: 'slug', message: BOARD_SLUG_MESSAGE };
  const collides = (existingBoards ?? []).some((board) => (
    !!board && board.archived !== true && (board.slug ?? '').trim().toLowerCase() === slug
  ));
  if (collides) return { ok: false, field: 'slug', message: BOARD_SLUG_EXISTS_MESSAGE };
  const defaultWorkdir = (form.defaultWorkdir ?? '').trim();
  if (defaultWorkdir && !isAbsoluteWorkdir(defaultWorkdir)) {
    return { ok: false, field: 'defaultWorkdir', message: BOARD_WORKDIR_ABSOLUTE_MESSAGE };
  }
  const input: NewKanbanBoardInput = { slug, name };
  const description = (form.description ?? '').trim();
  if (description) input.description = description;
  const icon = (form.icon ?? '').trim();
  if (icon) input.icon = icon;
  const color = (form.color ?? '').trim();
  if (color) input.color = color;
  if (defaultWorkdir) input.defaultWorkdir = defaultWorkdir;
  const projectId = (form.projectId ?? '').trim();
  if (projectId) {
    input.projectId = projectId;
    const projectProfile = (form.projectProfile ?? '').trim();
    if (projectProfile) input.projectProfile = projectProfile;
  }
  return { ok: true, value: input };
}

/**
 * Validate + map the edit board form onto `PATCH /boards/{slug}`:
 * - metadata (`name`, `description`, `icon`, `color`) is always sent (`''` clears
 *   description/icon/color, resets the name to the server default);
 * - `defaultWorkdir` is sent only when changed from `meta` so linking a project
 *   without touching the field lets the server mirror its primary repo;
 * - project fields are sent only when the link changed (`projectId: ''` unlinks).
 */
export function buildBoardUpdatePatch(
  form: KanbanBoardFormState, meta: KanbanBoardMeta | null | undefined,
): BoardFormBuildResult<KanbanBoardPatch> {
  const name = (form.name ?? '').trim();
  if (!name) return { ok: false, field: 'name', message: BOARD_NAME_REQUIRED_MESSAGE };
  const defaultWorkdir = (form.defaultWorkdir ?? '').trim();
  if (defaultWorkdir && !isAbsoluteWorkdir(defaultWorkdir)) {
    return { ok: false, field: 'defaultWorkdir', message: BOARD_WORKDIR_ABSOLUTE_MESSAGE };
  }
  const patch: KanbanBoardPatch = {
    name,
    description: (form.description ?? '').trim(),
    icon: (form.icon ?? '').trim(),
    color: (form.color ?? '').trim(),
  };
  const metaWorkdir = (meta?.default_workdir ?? '').trim();
  if (defaultWorkdir !== metaWorkdir) patch.defaultWorkdir = defaultWorkdir;

  const metaProjectId = (meta?.project_id ?? '').trim();
  const metaProjectProfile = (meta?.project_profile ?? '').trim();
  const formProjectId = (form.projectId ?? '').trim();
  const formProjectProfile = (form.projectProfile ?? '').trim();
  const projectChanged = formProjectId !== metaProjectId
    || (formProjectId !== '' && metaProjectProfile !== '' && formProjectProfile !== metaProjectProfile);
  if (projectChanged) {
    patch.projectId = formProjectId;
    if (formProjectId && formProjectProfile) patch.projectProfile = formProjectProfile;
  }
  return { ok: true, value: patch };
}

export interface BoardProjectGroup {
  profile: string;
  projects: KanbanProject[];
}

/** Projects grouped by owning agent in first-seen order (headers in the picker). */
export function groupProjectsByAgent(projects: readonly KanbanProject[] | null | undefined): BoardProjectGroup[] {
  const groups = new Map<string, KanbanProject[]>();
  for (const project of projects ?? []) {
    if (!project || typeof project.id !== 'string' || !project.id) continue;
    const profile = (project.profile ?? '').trim();
    const list = groups.get(profile);
    if (list) list.push(project);
    else groups.set(profile, [project]);
  }
  return [...groups].map(([profile, items]) => ({ profile, projects: items }));
}

export function findBoardProject(
  projects: readonly KanbanProject[] | null | undefined, projectId: string, projectProfile?: string | null,
): KanbanProject | null {
  const id = (projectId ?? '').trim();
  if (!id) return null;
  const profile = (projectProfile ?? '').trim();
  const list = (projects ?? []).filter((p) => !!p && (p.id === id || p.slug === id));
  if (!list.length) return null;
  if (profile) {
    const exact = list.find((p) => (p.profile ?? '').trim() === profile);
    if (exact) return exact;
  }
  return list[0] ?? null;
}

// ---------------------------------------------------------------- read-only gating

/** Phase 4 write toggles vs. always-available reads; `readOnly` = test guard / dev-attach. */
export interface KanbanPhase4Capabilities {
  editBoards: boolean;
  bulkActions: boolean;
  saveOrchestration: boolean;
  editProfileDescriptions: boolean;
  describeProfilesAuto: boolean;
  toggleSubscriptions: boolean;
  viewOrchestration: boolean;
  viewStats: boolean;
  viewSubscriptions: boolean;
}

export function kanbanPhase4Capabilities(readOnly: boolean): KanbanPhase4Capabilities {
  const writable = !readOnly;
  return {
    editBoards: writable,
    bulkActions: writable,
    saveOrchestration: writable,
    editProfileDescriptions: writable,
    describeProfilesAuto: writable,
    toggleSubscriptions: writable,
    viewOrchestration: true,
    viewStats: true,
    viewSubscriptions: true,
  };
}

// ---------------------------------------------------------------- orchestration settings

export interface KanbanOrchestrationDraft {
  orchestrator_profile: string;
  default_assignee: string;
  auto_decompose: boolean;
  auto_promote_children: boolean;
}

export function orchestrationDraftFrom(settings: KanbanOrchestration | null | undefined): KanbanOrchestrationDraft {
  return {
    orchestrator_profile: (settings?.orchestrator_profile ?? '').trim(),
    default_assignee: (settings?.default_assignee ?? '').trim(),
    auto_decompose: settings?.auto_decompose === true,
    auto_promote_children: settings?.auto_promote_children === true,
  };
}

/** Compare profile names the way the server does (trimmed, case-insensitive). */
export function sameProfileName(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = (a ?? '').trim().toLowerCase();
  const right = (b ?? '').trim().toLowerCase();
  return !!left && left === right;
}

/**
 * Partial `PUT /orchestration` body: only fields that differ from the loaded
 * server state; an emptied profile is sent as `''` (clears the override).
 * A missing base yields `{}` so an unloaded form can never overwrite settings.
 */
export function buildOrchestrationPatch(
  base: KanbanOrchestration | null | undefined,
  draft: KanbanOrchestrationDraft,
): KanbanOrchestrationPatch {
  if (!base) return {};
  const patch: KanbanOrchestrationPatch = {};
  const baseOrch = (base.orchestrator_profile ?? '').trim();
  const nextOrch = (draft.orchestrator_profile ?? '').trim();
  if (nextOrch !== baseOrch) patch.orchestrator_profile = nextOrch;
  const baseDefault = (base.default_assignee ?? '').trim();
  const nextDefault = (draft.default_assignee ?? '').trim();
  if (nextDefault !== baseDefault) patch.default_assignee = nextDefault;
  if ((draft.auto_decompose === true) !== (base.auto_decompose === true)) {
    patch.auto_decompose = draft.auto_decompose === true;
  }
  if ((draft.auto_promote_children === true) !== (base.auto_promote_children === true)) {
    patch.auto_promote_children = draft.auto_promote_children === true;
  }
  return patch;
}

export function canSaveOrchestration(
  readOnly: boolean,
  base: KanbanOrchestration | null | undefined,
  draft: KanbanOrchestrationDraft,
  busy = false,
): boolean {
  if (readOnly || busy) return false;
  return Object.keys(buildOrchestrationPatch(base, draft)).length > 0;
}

/** Effective profile preview after saving from the draft: an installed pick wins;
 * an unset value (or unknown name) falls back to the current active profile, then
 * the server's last resolved value. */
export function effectiveOrchestrationProfile(
  explicit: string | null | undefined,
  serverResolved: string | null | undefined,
  active: string | null | undefined,
  installedNames: readonly string[] = [],
): string {
  const chosen = (explicit ?? '').trim();
  if (chosen && installedNames.some((name) => sameProfileName(name, chosen))) return chosen;
  const activeName = (active ?? '').trim();
  const resolvedName = (serverResolved ?? '').trim();
  if (!chosen) return activeName || resolvedName;
  return activeName || resolvedName || chosen;
}

/**
 * Effective-value line under a profile picker. Uses the server's `resolved_*`
 * for the fallback when unset and flags an explicit value the server had to
 * fall back from; `labelOf` maps raw names to Agent display names.
 */
export function orchestrationProfileSummary(
  explicit: string | null | undefined,
  resolved: string | null | undefined,
  active: string | null | undefined,
  labelOf: (name: string) => string = (name) => name,
): string {
  const chosen = (explicit ?? '').trim();
  const resolvedName = (resolved ?? '').trim();
  const activeName = (active ?? '').trim();
  const effective = resolvedName || chosen || activeName;
  if (!effective) return '未設定';
  const shown = labelOf(effective);
  if (!chosen) return `未設定（有効: ${shown}）`;
  if (resolvedName && chosen.toLowerCase() !== resolvedName.toLowerCase()) {
    return `指定: ${labelOf(chosen)}（有効: ${shown}）`;
  }
  return `有効: ${shown}`;
}

// ---------------------------------------------------------------- profile descriptions

export interface ProfileDescriptionState {
  trimmedDraft: string;
  dirty: boolean;
  canSave: boolean;
  canAuto: boolean;
  /** Auto-describe would replace an existing user-authored description. */
  needsOverwriteConfirm: boolean;
}

/** The server's `default` profile has no directory of its own: writes to
 * `/profiles/default` land in `get_hermes_home()` (the active profile). When the
 * gateway's active profile is known and isn't `default`, editing `default`'s
 * description would misdirect the write, so the UI disables save/auto for it. */
export function profileDescriptionBlockedByActiveProfile(
  profileName: string,
  activeProfile: string | null | undefined,
): boolean {
  if ((profileName ?? '').trim().toLowerCase() !== 'default') return false;
  const active = (activeProfile ?? '').trim().toLowerCase();
  return !!active && active !== 'default';
}

export function profileDescriptionState(
  profile: Pick<KanbanProfile, 'description' | 'description_auto'>,
  draft: string,
  flags: {
    readOnly?: boolean; saving?: boolean; describing?: boolean; blockedWriteTarget?: boolean;
  } = {},
): ProfileDescriptionState {
  const saved = (profile.description ?? '').trim();
  const trimmedDraft = (draft ?? '').trim();
  const dirty = trimmedDraft !== saved;
  const busy = flags.saving === true || flags.describing === true;
  const writable = flags.readOnly !== true;
  const blocked = flags.blockedWriteTarget === true;
  const hasManualSaved = saved !== '' && profile.description_auto !== true;
  const hasUnsavedDraft = dirty && trimmedDraft !== '';
  return {
    trimmedDraft,
    dirty,
    canSave: writable && !busy && !blocked && dirty,
    canAuto: writable && !busy && !blocked,
    needsOverwriteConfirm: writable && !blocked && (hasManualSaved || hasUnsavedDraft),
  };
}

// ---------------------------------------------------------------- home-channel subscriptions

export function withChannelSubscription(
  channels: readonly KanbanHomeChannel[], platform: string, subscribed: boolean,
): KanbanHomeChannel[] {
  return (channels ?? []).map((channel) => (
    channel.platform === platform ? { ...channel, subscribed } : channel
  ));
}

export interface SubscriptionTogglePlan {
  action: 'subscribe' | 'unsubscribe';
  /** Subscription state before the optimistic flip (roll back to this on failure). */
  previous: boolean;
  /** Channel list with the requested state applied. */
  optimistic: KanbanHomeChannel[];
}

/**
 * Plan a home-channel toggle: optimistic list + server action. Returns null for
 * an unknown platform or a no-op toggle, and never mutates the input list.
 */
export function planSubscriptionToggle(
  channels: readonly KanbanHomeChannel[], platform: string, nextSubscribed: boolean,
): SubscriptionTogglePlan | null {
  const target = (channels ?? []).find((channel) => channel.platform === platform);
  if (!target || target.subscribed === nextSubscribed) return null;
  return {
    action: nextSubscribed ? 'subscribe' : 'unsubscribe',
    previous: target.subscribed === true,
    optimistic: withChannelSubscription(channels, platform, nextSubscribed),
  };
}

export function canToggleSubscription(readOnly: boolean, pending = false): boolean {
  return !readOnly && !pending;
}

const PLATFORM_LABELS: Record<string, string> = {
  telegram: 'Telegram',
  discord: 'Discord',
  slack: 'Slack',
  whatsapp: 'WhatsApp',
  signal: 'Signal',
  matrix: 'Matrix',
  email: 'Email',
  teams: 'Teams',
  line: 'LINE',
};

export function platformLabel(platform: string | null | undefined): string {
  const key = (platform ?? '').trim();
  if (!key) return '';
  const known = PLATFORM_LABELS[key.toLowerCase()];
  if (known) return known;
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** `name（chat_id / スレッド thread_id）` for the subscription row subtitle. */
export function homeChannelTarget(
  channel: Pick<KanbanHomeChannel, 'name' | 'chat_id' | 'thread_id'> | null | undefined,
): string {
  if (!channel) return '';
  const name = (channel.name ?? '').trim();
  const chat = (channel.chat_id ?? '').trim();
  const thread = (channel.thread_id ?? '').trim();
  const target = [
    chat ? `${chat}${thread ? ` / スレッド ${thread}` : ''}` : thread ? `スレッド ${thread}` : '',
  ].filter(Boolean).join('');
  if (name && target) return `${name}（${target}）`;
  return name || target;
}

// ---------------------------------------------------------------- board stats

const finiteCount = (value: unknown): number => (
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
);

/** Non-archived total across all statuses in `GET /stats`. */
export function statsTotal(stats: Pick<KanbanBoardStats, 'by_status'> | null | undefined): number {
  let total = 0;
  for (const [status, count] of Object.entries(stats?.by_status ?? {})) {
    if (status === 'archived') continue;
    total += finiteCount(count);
  }
  return total;
}

export interface KanbanStatsStageRow {
  key: string;
  label: string;
  icon: string;
  count: number;
}

/** Stage counts in board column order (zeros kept); unknown non-archived statuses appended A-Z. */
export function statsStageRows(
  stats: Pick<KanbanBoardStats, 'by_status'> | null | undefined,
  workflow?: KanbanWorkflow | null,
): KanbanStatsStageRow[] {
  const wf = workflow ?? DEFAULT_WORKFLOW;
  const archived = wf.archived || 'archived';
  const counts = stats?.by_status ?? {};
  const rows: KanbanStatsStageRow[] = [];
  const seen = new Set<string>();
  for (const column of wf.columns ?? []) {
    const key = typeof column?.key === 'string' ? column.key.trim() : '';
    if (!key || key === archived || seen.has(key)) continue;
    seen.add(key);
    rows.push({ key, label: stageLabel(key, wf), icon: stageIcon(key, wf), count: finiteCount(counts[key]) });
  }
  const extras = Object.keys(counts)
    .filter((key) => key && key !== archived && !seen.has(key))
    .sort((a, b) => a.localeCompare(b));
  for (const key of extras) {
    rows.push({ key, label: stageLabel(key, wf), icon: stageIcon(key, wf), count: finiteCount(counts[key]) });
  }
  return rows;
}

export interface KanbanStatsAssigneeRow {
  /** Empty string for the synthetic unassigned row. */
  name: string;
  unassigned: boolean;
  total: number;
  breakdown: Array<{ key: string; label: string; count: number }>;
}

export const UNASSIGNED_STATS_LABEL = '未割当';

/**
 * Per-assignee counts ordered by total desc then name; a synthetic unassigned
 * row (from `by_status` total minus named assignees, since `/stats` omits
 * `assignee IS NULL`) is appended last when there are unassigned tasks.
 */
export function statsAssigneeRows(
  stats: Pick<KanbanBoardStats, 'by_status' | 'by_assignee'> | null | undefined,
  workflow?: KanbanWorkflow | null,
): KanbanStatsAssigneeRow[] {
  const wf = workflow ?? DEFAULT_WORKFLOW;
  const archived = wf.archived || 'archived';
  const statusOrder: string[] = [];
  const seenStatus = new Set<string>();
  for (const column of wf.columns ?? []) {
    const key = typeof column?.key === 'string' ? column.key.trim() : '';
    if (!key || key === archived || seenStatus.has(key)) continue;
    seenStatus.add(key);
    statusOrder.push(key);
  }
  const extraStatuses = new Set<string>();
  for (const key of Object.keys(stats?.by_status ?? {})) {
    if (key && key !== archived && !seenStatus.has(key)) extraStatuses.add(key);
  }
  for (const rawCounts of Object.values(stats?.by_assignee ?? {})) {
    if (!rawCounts || typeof rawCounts !== 'object') continue;
    for (const key of Object.keys(rawCounts)) {
      if (key && key !== archived && !seenStatus.has(key)) extraStatuses.add(key);
    }
  }
  for (const key of [...extraStatuses].sort((a, b) => a.localeCompare(b))) statusOrder.push(key);

  const breakdownOf = (counts: Record<string, number>) => statusOrder
    .map((key) => ({ key, label: stageLabel(key, wf), count: finiteCount(counts[key]) }))
    .filter((row) => row.count > 0);

  const entries: Array<{ name: string; total: number; counts: Record<string, number> }> = [];
  const assignedByStatus: Record<string, number> = {};
  for (const [rawName, rawCounts] of Object.entries(stats?.by_assignee ?? {})) {
    const name = (rawName ?? '').trim();
    if (!name || !rawCounts || typeof rawCounts !== 'object') continue;
    const counts: Record<string, number> = {};
    let total = 0;
    for (const [status, value] of Object.entries(rawCounts)) {
      if (!status || status === archived) continue;
      const count = finiteCount(value);
      if (!count) continue;
      counts[status] = (counts[status] ?? 0) + count;
      assignedByStatus[status] = (assignedByStatus[status] ?? 0) + count;
      total += count;
    }
    if (!total) continue;
    entries.push({ name, total, counts });
  }
  entries.sort((a, b) => (
    b.total - a.total
    || a.name.toLowerCase().localeCompare(b.name.toLowerCase())
    || a.name.localeCompare(b.name)
  ));
  const rows: KanbanStatsAssigneeRow[] = entries.map((entry) => ({
    name: entry.name,
    unassigned: false,
    total: entry.total,
    breakdown: breakdownOf(entry.counts),
  }));

  const unassignedCounts: Record<string, number> = {};
  let unassignedTotal = 0;
  for (const [status, value] of Object.entries(stats?.by_status ?? {})) {
    if (!status || status === archived) continue;
    const remain = Math.max(0, finiteCount(value) - (assignedByStatus[status] ?? 0));
    if (!remain) continue;
    unassignedCounts[status] = remain;
    unassignedTotal += remain;
  }
  if (unassignedTotal > 0) {
    rows.push({
      name: '',
      unassigned: true,
      total: unassignedTotal,
      breakdown: breakdownOf(unassignedCounts),
    });
  }
  return rows;
}

/** Humanised Japanese duration: seconds / minutes / hours+minutes / days+hours (floor). */
export function formatKanbanAge(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '';
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} 秒`;
  const totalMinutes = Math.floor(s / 60);
  if (totalMinutes < 60) return `${totalMinutes} 分`;
  const totalHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (totalHours < 24) return minutes ? `${totalHours} 時間 ${minutes} 分` : `${totalHours} 時間`;
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours ? `${days} 日 ${hours} 時間` : `${days} 日`;
}

/** Oldest-ready age line; null means there are no ready tasks to wait. */
export function oldestReadyAgeText(seconds: number | null | undefined): string {
  const age = formatKanbanAge(seconds);
  return age || 'Ready のタスクはありません';
}
