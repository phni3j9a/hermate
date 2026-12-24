// Pure logic for the grouped Kanban board (Issue #233): folds the server's
// workflow stages into the mock's four columns (確認待ち / 進行中 / 未着手 / 完了),
// keeps unknown stages visible in 未着手, assigns the per-column first-occurrence
// owner face, and resolves drag/drop destinations strictly through the server
// workflow's `allowedTargets` / `canMove` (never archive, never running).
import type { KanbanTask, KanbanWorkflow } from '../../hermes/kanban/types';
import { allowedTargets, canMove, stageHelp, stageLabel } from '../../hermes/kanban/workflow';
import {
  formatScheduleShort, taskBlockedReason, taskScheduledUntilMs,
} from './kanban-logic';

export type BoardColumnId = 'wait' | 'run' | 'todo' | 'done';

export interface BoardColumnDef {
  id: BoardColumnId;
  name: string;
  hint: string;
  /** Known stages shown in the column (unknown stages always fall into `todo`). */
  stages: readonly string[];
  /** Show per-stage subheadings when the column merges multiple stages. */
  showStageHeadings: boolean;
}

export const BOARD_COLUMNS: readonly BoardColumnDef[] = [
  { id: 'wait', name: '確認待ち', hint: '返信すると再開します', stages: ['blocked'], showStageHeadings: false },
  { id: 'run', name: '進行中', hint: '実行中です', stages: ['running', 'review'], showStageHeadings: true },
  { id: 'todo', name: '未着手', hint: '順番待ちです', stages: ['ready', 'scheduled', 'todo', 'triage'], showStageHeadings: true },
  { id: 'done', name: '完了', hint: '直近1週間に完了', stages: ['done', 'archived'], showStageHeadings: true },
] as const;

export const BOARD_COLUMN_WIDTH_MAX = 640;
export const BOARD_COLUMN_GAP = 12;
export const BOARD_COLUMN_SIDE_PAD = 16;
export const BOARD_DROP_MARGIN = 12;
export const BOARD_DROP_PADDING = 6;
export const BOARD_DROP_GAP = 4;
export const BOARD_DROP_HEIGHT = 68;
export const BOARD_DROP_HOVER_SLOP = 16;
export const BOARD_PEEK_TOP = 32;
export const BOARD_PEEK_FACE_SIZE = 60;

export const BOARD_MOVE_INPUT_STAGES: readonly string[] = ['scheduled', 'blocked', 'done'];

const finiteOr = (value: number, fallback: number): number =>
  (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function boardStageNeedsInput(stage: string): boolean {
  return BOARD_MOVE_INPUT_STAGES.includes(stage);
}

export function boardColumnForStage(stage: string | null | undefined, workflow?: KanbanWorkflow | null): BoardColumnId {
  const key = (stage ?? '').trim();
  if (key === 'blocked') return 'wait';
  if (key === 'running' || key === 'review') return 'run';
  if (key === 'done' || key === 'archived') return 'done';
  const archived = (workflow?.archived ?? '').trim();
  if (archived && key === archived) return 'done';
  // ready / scheduled / todo / triage and every unknown stage stay visible in 未着手.
  return 'todo';
}

export function boardColumnDef(column: BoardColumnId): BoardColumnDef {
  return BOARD_COLUMNS.find((c) => c.id === column) ?? BOARD_COLUMNS[0]!;
}

/** Known stages in display order for a column (`archived` follows the workflow's archive key). */
export function boardStagesForColumn(column: BoardColumnId, workflow?: KanbanWorkflow | null): string[] {
  const def = boardColumnDef(column);
  const stages = [...def.stages];
  const archived = (workflow?.archived ?? '').trim();
  if (column === 'done' && archived && !stages.includes(archived)) stages.push(archived);
  return stages;
}

// ---------------------------------------------------------------- cards & grouping

export interface BoardCardProgress {
  done: number;
  total: number;
}

export interface BoardCardCounts {
  comments: number;
  attachments: number;
  links: number;
}

export interface BoardCardModel {
  task: KanbanTask;
  /** The grouped section's stage key (unknown keys stay as-is). */
  stage: string;
  stageLabel: string;
  /** First assignment of this agent in its column: draw the peeking BotFace above the paper. */
  peeks: boolean;
  /** Later assignments in the same column: draw the small face in the meta row. */
  miniFace: boolean;
  /** Blocked reason (fallback copy when empty), null outside blocked. */
  blockedReason: string | null;
  /** Non-blocked description body ('' when none). */
  description: string;
  scheduledText: string;
  progress: BoardCardProgress | null;
  progressText: string;
  counts: BoardCardCounts;
  warning: boolean;
}

export interface BoardStageSection {
  stage: string;
  label: string;
  help: string;
  cards: BoardCardModel[];
}

export interface BoardColumnModel {
  id: BoardColumnId;
  name: string;
  hint: string;
  count: number;
  sections: BoardStageSection[];
  showStageHeadings: boolean;
}

const positiveInt = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.trunc(value);
};

function cardModel(
  task: KanbanTask,
  stage: string,
  workflow: KanbanWorkflow,
  peeks: boolean,
  miniFace: boolean,
): BoardCardModel {
  const blocked = (task.status ?? '').trim() === 'blocked' || stage === 'blocked';
  const blockedReason = blocked
    ? (taskBlockedReason(task) || '理由は書かれていません。')
    : null;
  const description = blocked ? '' : (task.body ?? '').trim();

  const scheduledMs = task.status === 'scheduled' ? taskScheduledUntilMs(task) : null;
  const scheduledText = task.status === 'scheduled'
    ? (scheduledMs !== null ? (formatScheduleShort(scheduledMs) || '予定') : '予定')
    : '';

  const rawProgress = task.progress ?? null;
  let progress: BoardCardProgress | null = null;
  if (rawProgress && typeof rawProgress.total === 'number' && Number.isFinite(rawProgress.total) && rawProgress.total > 0) {
    const total = Math.trunc(rawProgress.total);
    const rawDone = typeof rawProgress.done === 'number' && Number.isFinite(rawProgress.done) ? Math.trunc(rawProgress.done) : 0;
    progress = { done: Math.max(0, Math.min(total, rawDone)), total };
  }
  const progressText = progress ? `${progress.done}/${progress.total}` : '';

  const comments = positiveInt(task.comment_count);
  const attachments = positiveInt(task.attachment_count);
  const links = positiveInt(task.link_counts?.parents) + positiveInt(task.link_counts?.children);
  const warning = positiveInt(task.warnings?.count) > 0
    || (Array.isArray(task.diagnostics) && task.diagnostics.length > 0);

  return {
    task,
    stage,
    stageLabel: stageLabel(stage, workflow),
    peeks,
    miniFace,
    blockedReason,
    description,
    scheduledText,
    progress,
    progressText,
    counts: { comments, attachments, links },
    warning,
  };
}

export interface BuildBoardColumnsOptions {
  /** There is a search/filter active, so empty columns say 「一致するタスクはありません」. */
  filtered?: boolean;
}

/**
 * Group tasks into the four columns. Known stages use each column's display order;
 * unknown stages append to 未着手 in first-seen order. The first appearance of an
 * assigned agent in a column peeks over its card; later ones get the mini face.
 */
export function buildBoardColumns(
  tasks: readonly KanbanTask[] | null | undefined,
  workflow: KanbanWorkflow,
  options: BuildBoardColumnsOptions = {},
): BoardColumnModel[] {
  const filtered = options.filtered === true;
  const buckets = new Map<BoardColumnId, Map<string, KanbanTask[]>>();
  const seenOrder = new Map<BoardColumnId, string[]>();
  for (const column of BOARD_COLUMNS) {
    buckets.set(column.id, new Map());
    seenOrder.set(column.id, []);
  }

  for (const task of tasks ?? []) {
    if (!task) continue;
    const rawStage = typeof task.status === 'string' ? task.status.trim() : '';
    const stage = rawStage || 'unknown';
    const columnId = boardColumnForStage(rawStage, workflow);
    const byStage = buckets.get(columnId)!;
    let list = byStage.get(stage);
    if (!list) {
      list = [];
      byStage.set(stage, list);
      seenOrder.get(columnId)!.push(stage);
    }
    list.push(task);
  }

  return BOARD_COLUMNS.map((def) => {
    const byStage = buckets.get(def.id)!;
    const known = boardStagesForColumn(def.id, workflow);
    const orderedStages = [
      ...known.filter((stage) => byStage.has(stage)),
      ...seenOrder.get(def.id)!.filter((stage) => !known.includes(stage)),
    ];
    const seenOwners = new Set<string>();
    let count = 0;
    const sections: BoardStageSection[] = [];
    for (const stage of orderedStages) {
      const list = byStage.get(stage) ?? [];
      const cards = list.map((task) => {
        const assignee = (task.assignee ?? '').trim();
        const peeks = assignee !== '' && !seenOwners.has(assignee);
        const miniFace = assignee !== '' && !peeks;
        if (assignee !== '') seenOwners.add(assignee);
        count++;
        return cardModel(task, stage, workflow, peeks, miniFace);
      });
      sections.push({
        stage,
        label: stageLabel(stage, workflow),
        help: stageHelp(stage),
        cards,
      });
    }

    const runningCount = def.id === 'run' ? (byStage.get('running')?.length ?? 0) : 0;
    let hint: string;
    if (count === 0) hint = filtered ? '一致するタスクはありません' : 'タスクはありません';
    else if (def.id === 'run' && runningCount > 0) hint = `${runningCount}件のワーカーが動いています`;
    else hint = def.hint;

    return {
      id: def.id,
      name: def.name,
      hint,
      count,
      sections,
      showStageHeadings: def.showStageHeadings,
    };
  });
}

/** Flat task list of one grouped column (for select-all in the active column). */
export function boardColumnTasks(column: BoardColumnModel | null | undefined): KanbanTask[] {
  if (!column) return [];
  const out: KanbanTask[] = [];
  for (const section of column.sections) {
    for (const card of section.cards) out.push(card.task);
  }
  return out;
}

/** Label for the active column's select-all toggle. */
export function boardColumnSelectAllLabel(allSelected: boolean): string {
  return allSelected ? '列の選択を解除' : '列をすべて選択';
}

// ---------------------------------------------------------------- drag/drop resolution

export interface BoardDropPlan {
  column: BoardColumnId;
  fromStage: string;
  /** Allowed target stages inside this column (server allowedTargets order). */
  targets: string[];
  enabled: boolean;
  /** Why the column refuses this card; null when enabled. */
  reason: string | null;
  /** Single candidate with no input step -> move immediately. */
  immediateTarget: string | null;
  /** Single candidate needing a schedule / block reason / completion note. */
  inputTarget: string | null;
  /** Multiple candidates -> open the move sheet with only these targets. */
  pickTargets: string[];
}

export type BoardDropPlans = Record<BoardColumnId, BoardDropPlan>;

/**
 * Resolve one grouped column as a drop destination. Strictly follows the server
 * workflow: candidates are `allowedTargets(from)` filtered by `canMove` and the
 * column's stages. `archived` is never offered here (archiving stays the separate
 * card action), and `running` is never a manual destination.
 */
export function boardDropPlan(
  task: Pick<KanbanTask, 'status'> | null | undefined,
  column: BoardColumnId,
  workflow: KanbanWorkflow,
): BoardDropPlan {
  const def = boardColumnDef(column);
  const from = typeof task?.status === 'string' ? task.status.trim() : '';
  if (from && boardColumnForStage(from, workflow) === column) {
    return {
      column,
      fromStage: from,
      targets: [],
      enabled: false,
      reason: `「${def.name}」は現在の列です`,
      immediateTarget: null,
      inputTarget: null,
      pickTargets: [],
    };
  }
  const allowed = from ? allowedTargets(workflow, from) : [];
  const archived = (workflow.archived ?? '').trim();
  const targets = allowed.filter((target) =>
    target !== 'archived' && target !== archived
    && boardColumnForStage(target, workflow) === column
    && canMove(workflow, from, target));

  if (targets.length === 0) {
    const fromLabel = from ? stageLabel(from, workflow) : '不明';
    return {
      column,
      fromStage: from,
      targets: [],
      enabled: false,
      reason: `「${fromLabel}」から「${def.name}」へは移動できません`,
      immediateTarget: null,
      inputTarget: null,
      pickTargets: [],
    };
  }

  if (targets.length === 1) {
    const target = targets[0]!;
    return {
      column,
      fromStage: from,
      targets,
      enabled: true,
      reason: null,
      immediateTarget: boardStageNeedsInput(target) ? null : target,
      inputTarget: boardStageNeedsInput(target) ? target : null,
      pickTargets: [],
    };
  }

  return {
    column,
    fromStage: from,
    targets,
    enabled: true,
    reason: null,
    immediateTarget: null,
    inputTarget: null,
    pickTargets: targets,
  };
}

export function boardDropPlans(task: Pick<KanbanTask, 'status'> | null | undefined, workflow: KanbanWorkflow): BoardDropPlans {
  const out = {} as BoardDropPlans;
  for (const column of BOARD_COLUMNS) out[column.id] = boardDropPlan(task, column.id, workflow);
  return out;
}

/**
 * What a move will actually land on. The server's review reopen ignores `todo`
 * and lands `ready` when parents are satisfied — show that explicitly instead of
 * claiming the requested destination.
 */
export function moveDestinationNote(
  workflow: KanbanWorkflow,
  from: string | null | undefined,
  to: string,
): string | null {
  if ((from ?? '').trim() !== 'review' || to !== 'todo') return null;
  const hasReady = workflow.columns.some((column) => column.key === 'ready');
  return hasReady ? '先行タスクがなければ Ready に戻ります' : null;
}

/** Toast after a move, using the server's actual settled status when available. */
export function boardMoveResultMessage(
  workflow: KanbanWorkflow,
  requested: string,
  actualStatus?: string | null,
): string {
  const requestedKey = (requested ?? '').trim();
  const actual = (actualStatus ?? '').trim() || requestedKey;
  const actualLabel = stageLabel(actual, workflow);
  if (actual !== requestedKey) {
    if (requestedKey === 'todo' && actual === 'ready') {
      return '「Ready」に移動しました（レビューから戻すと Ready になります）';
    }
    const requestedLabel = stageLabel(requestedKey, workflow);
    return `「${actualLabel}」に移動しました（${requestedLabel}ではなく${actualLabel}になりました）`;
  }
  return `「${actualLabel}」に移動しました`;
}

/** Hover label above the drop band (enabled preview or the refusal reason). */
export function boardDropSummary(plan: BoardDropPlan, workflow: KanbanWorkflow): string {
  if (!plan.enabled) return plan.reason ?? '移動できません';
  const labels = plan.targets.map((target) => stageLabel(target, workflow));
  if (plan.targets.length === 1) {
    const target = plan.targets[0]!;
    const label = labels[0] ?? target;
    const base = plan.inputTarget ? `「${label}」の入力を開く` : `「${label}」へ移動`;
    const note = moveDestinationNote(workflow, plan.fromStage, target);
    return note ? `${base}（${note}）` : base;
  }
  const note = plan.fromStage === 'review' && plan.targets.includes('todo')
    ? '（Todo は Ready になる場合があります）'
    : '';
  return `候補: ${labels.join('・')}${note}`;
}

/** + button stage for the active grouped column (falls back to the workflow default). */
// ---------------------------------------------------------------- column geometry

/** Peek-paging grouped column width: almost the full window, leaving the next column's edge. */
export function boardColumnWidthFor(windowWidth: number): number {
  const width = typeof windowWidth === 'number' && Number.isFinite(windowWidth) && windowWidth > 0 ? windowWidth : 393;
  return Math.max(220, Math.min(BOARD_COLUMN_WIDTH_MAX, Math.round(width - 34)));
}

export function boardColumnOffsetFor(index: number, columnWidth: number, gap = BOARD_COLUMN_GAP): number {
  const w = Math.max(1, finiteOr(columnWidth, 1));
  return Math.max(0, Math.trunc(finiteOr(index, 0))) * (w + gap);
}

export function boardColumnIndexAtOffset(
  offsetX: number,
  columnWidth: number,
  count: number,
  gap = BOARD_COLUMN_GAP,
): number {
  if (!(count > 0)) return 0;
  const stride = Math.max(1, finiteOr(columnWidth, 1) + gap);
  const raw = Math.round(finiteOr(offsetX, 0) / stride);
  return Math.max(0, Math.min(count - 1, raw));
}

export interface BoardDropBandGeometry {
  /** x of the first cell's left edge. */
  left: number;
  cellWidth: number;
  gap: number;
  top: number;
  height: number;
  bottomOffset: number;
}

export function boardDropBandGeometry(
  screenWidth: number,
  screenHeight: number,
  bottomOffset: number,
): BoardDropBandGeometry {
  const width = typeof screenWidth === 'number' && Number.isFinite(screenWidth) && screenWidth > 0 ? screenWidth : 393;
  const height = typeof screenHeight === 'number' && Number.isFinite(screenHeight) && screenHeight > 0 ? screenHeight : 800;
  const bottom = Math.max(0, finiteOr(bottomOffset, 0));
  const inner = Math.max(1, width - 2 * BOARD_DROP_MARGIN - 2 * BOARD_DROP_PADDING - BOARD_DROP_GAP * 3);
  return {
    left: BOARD_DROP_MARGIN + BOARD_DROP_PADDING,
    cellWidth: inner / 4,
    gap: BOARD_DROP_GAP,
    top: height - bottom - BOARD_DROP_HEIGHT,
    height: BOARD_DROP_HEIGHT,
    bottomOffset: bottom,
  };
}

/** Which of the four drop cells an x coordinate falls in (0–3, clamped). */
export function dropColumnIndexAt(
  x: number,
  geometry: Pick<BoardDropBandGeometry, 'left' | 'cellWidth' | 'gap'>,
  count = 4,
): number {
  if (!(count > 0)) return 0;
  const stride = finiteOr(geometry.cellWidth, 0) + finiteOr(geometry.gap, 0);
  if (!(stride > 0)) return 0;
  const local = finiteOr(x, geometry.left) - finiteOr(geometry.left, 0);
  const raw = Math.floor(local / stride);
  return Math.max(0, Math.min(count - 1, raw));
}
