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
  { id: 'wait', name: '確認待ち', hint: '確認や返信を待っています', stages: ['blocked'], showStageHeadings: false },
  { id: 'run', name: '進行中', hint: 'レビュー担当が確認中です', stages: ['running', 'review'], showStageHeadings: true },
  { id: 'todo', name: '未着手', hint: '順番待ちです', stages: ['ready', 'scheduled', 'todo', 'triage'], showStageHeadings: true },
  { id: 'done', name: '完了', hint: '終了したタスクです', stages: ['done', 'archived'], showStageHeadings: true },
] as const;

export const BOARD_COLUMN_WIDTH_MAX = 640;
export const BOARD_DROP_MARGIN = 12;
export const BOARD_DROP_PADDING = 6;
export const BOARD_DROP_GAP = 4;
export const BOARD_DROP_HEIGHT = 68;
export const BOARD_PEEK_TOP = 40;
export const BOARD_PEEK_FACE_SIZE = 60;

export const BOARD_MOVE_INPUT_STAGES: readonly string[] = ['scheduled', 'blocked', 'done'];

const finiteOr = (value: number, fallback: number): number =>
  (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function boardStageNeedsInput(stage: string): boolean {
  return BOARD_MOVE_INPUT_STAGES.includes(stage);
}

export function boardColumnForStage(stage: string | null | undefined, workflow?: KanbanWorkflow | null): BoardColumnId {
  const key = (stage ?? '').trim();
  if (key && key === workflow?.archived) return 'done';
  return BOARD_COLUMNS.find((column) => column.stages.includes(key))?.id ?? 'todo';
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
  const blocked = stage === 'blocked';
  const blockedReason = blocked
    ? (taskBlockedReason(task) || '理由は書かれていません。')
    : null;
  const description = blocked ? '' : (task.body ?? '').trim();

  const scheduledMs = task.status === 'scheduled' ? taskScheduledUntilMs(task) : null;
  const scheduledText = task.status === 'scheduled'
    ? (scheduledMs !== null ? (formatScheduleShort(scheduledMs) || '予定') : '予定')
    : '';

  const total = positiveInt(task.progress?.total);
  const progress = total ? { done: Math.min(total, positiveInt(task.progress?.done)), total } : null;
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
  for (const column of BOARD_COLUMNS) buckets.set(column.id, new Map());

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
    }
    list.push(task);
  }

  return BOARD_COLUMNS.map((def) => {
    const byStage = buckets.get(def.id)!;
    const known = boardStagesForColumn(def.id, workflow);
    const orderedStages = [
      ...known.filter((stage) => byStage.has(stage)),
      ...[...byStage.keys()].filter((stage) => !known.includes(stage)),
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
  return column.sections.flatMap((section) => section.cards.map((card) => card.task));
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
  const sameColumn = from && boardColumnForStage(from, workflow) === column;
  const targets = sameColumn ? [] : allowedTargets(workflow, from).filter((target) =>
    target !== 'archived' && boardColumnForStage(target, workflow) === column
    && canMove(workflow, from, target));
  const single = targets.length === 1 ? targets[0]! : null;
  const needsInput = single && boardStageNeedsInput(single);
  let reason: string | null = null;
  if (sameColumn) reason = `「${def.name}」は現在の列です`;
  else if (!targets.length) {
    reason = column === 'run'
      ? '進行中には移動できません。実行待ちのタスクは、順番に自動で開始されます。'
      : `「${from ? stageLabel(from, workflow) : '不明'}」から「${def.name}」へは移動できません`;
  }
  return {
    column, fromStage: from, targets, reason, enabled: targets.length > 0,
    immediateTarget: needsInput ? null : single,
    inputTarget: needsInput ? single : null,
    pickTargets: targets.length > 1 ? targets : [],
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
  return hasReady ? '未完了の先行タスクがなければ Ready に戻ります' : null;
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

// ---------------------------------------------------------------- column geometry

/** Peek-paging grouped column width: almost the full window, leaving the next column's edge. */
export function boardColumnWidthFor(windowWidth: number): number {
  const width = typeof windowWidth === 'number' && Number.isFinite(windowWidth) && windowWidth > 0 ? windowWidth : 393;
  return Math.max(220, Math.min(BOARD_COLUMN_WIDTH_MAX, Math.round(width - 34)));
}

export interface BoardDropBandGeometry {
  /** x of the first cell's left edge. */
  left: number;
  cellWidth: number;
  gap: number;
  top: number;
  height: number;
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
  };
}

/** The tab dock below the strip must never count as a drop. */
export function dropColumnIndexAt(x: number, y: number, band: BoardDropBandGeometry): number {
  const stride = band.cellWidth + band.gap;
  const right = band.left + stride * BOARD_COLUMNS.length - band.gap;
  if (!(x >= band.left && x < right && y >= band.top && y < band.top + band.height)) return -1;
  return Math.floor((x - band.left) / stride);
}
