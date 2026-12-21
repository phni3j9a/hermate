// Pure Kanban Phase 4 UI logic (no React Native): pinned board order + local
// board layout, missing-board fallback choice, multi-select pruning, bulk result
// summaries (incl. per-id bulk delete folding), and board form validation /
// create-update body building. The React Native sheets/screens only render these
// decisions; bun tests drive this module directly.
import type { KanbanBoardPatch, NewKanbanBoardInput } from '../../hermes/kanban/kanban-api';
import {
  normalizeKanbanBoardPrefs, type KanbanBoardPrefs,
} from '../../hermes/kanban/scope';
import type {
  KanbanBoardMeta, KanbanProject, KanbanTask, KanbanWorkflow,
} from '../../hermes/kanban/types';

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

/** A board icon/color glyph for the switcher and management list. */
export function boardColor(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : null;
}

export const BOARD_COLOR_PRESETS = [
  { value: '#60a5fa', label: '青' },
  { value: '#34d399', label: '緑' },
  { value: '#fbbf24', label: '琥珀' },
  { value: '#f87171', label: '赤' },
  { value: '#a78bfa', label: '紫' },
  { value: '#f472b6', label: '桃' },
] as const;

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

// ---------------------------------------------------------------- board form

export const BOARD_SLUG_PATTERN = /^[a-z0-9][a-z0-9\-_]{0,63}$/;
export const BOARD_SLUG_MESSAGE =
  'ボード slug は半角英小文字・数字・ハイフン・アンダースコアで 1〜64 文字にしてください（先頭は英数字）';
export const BOARD_SLUG_REQUIRED_MESSAGE = 'ボードの slug を入力してください';
export const BOARD_NAME_REQUIRED_MESSAGE = 'ボード名を入力してください';
export const BOARD_WORKDIR_ABSOLUTE_MESSAGE = '作業ディレクトリは絶対パスで指定してください';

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
export function buildBoardCreateInput(form: KanbanBoardFormState): BoardFormBuildResult<NewKanbanBoardInput> {
  const name = (form.name ?? '').trim();
  if (!name) return { ok: false, field: 'name', message: BOARD_NAME_REQUIRED_MESSAGE };
  const slug = (form.slug ?? '').trim().toLowerCase();
  if (!slug) return { ok: false, field: 'slug', message: BOARD_SLUG_REQUIRED_MESSAGE };
  if (!BOARD_SLUG_PATTERN.test(slug)) return { ok: false, field: 'slug', message: BOARD_SLUG_MESSAGE };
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
