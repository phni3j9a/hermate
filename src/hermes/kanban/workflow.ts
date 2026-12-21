// Kanban board columns and manual move matrix — the client-side copy of
// `hermes_cli/kanban_workflow.py` (`DEFAULT_WORKFLOW.to_dict()`), used as the fallback
// when `GET /workflow` is unavailable and for validating transitions before PATCH.
import type { KanbanWorkflow, KanbanWorkflowColumn } from './types';

export const ARCHIVED = 'archived';
export const RUNNING = 'running';

const defaultColumns = (): KanbanWorkflowColumn[] => [
  { key: 'triage', label: 'Triage', icon: '◇', drag_target: true },
  { key: 'todo', label: 'Todo', icon: '◻', drag_target: true },
  { key: 'scheduled', label: 'Scheduled', icon: '⏱', drag_target: false },
  { key: 'ready', label: 'Ready', icon: '▶', drag_target: true },
  { key: 'running', label: 'Running', icon: '●', drag_target: false },
  { key: 'blocked', label: 'Blocked', icon: '⊘', drag_target: true },
  { key: 'review', label: 'Review', icon: '◎', drag_target: false },
  { key: 'done', label: 'Done', icon: '✓', drag_target: true },
];

/** Exact `DEFAULT_WORKFLOW.to_dict()` shape (arrays mirror Python's sorted `manual` sets). */
export function fallbackWorkflow(): KanbanWorkflow {
  return {
    columns: defaultColumns(),
    manual: {
      triage: ['ready', 'todo'],
      todo: ['ready', 'scheduled', 'triage'],
      scheduled: ['ready', 'todo', 'triage'],
      ready: ['blocked', 'done', 'review', 'scheduled', 'todo', 'triage'],
      running: ['blocked', 'done', 'ready', 'review', 'scheduled', 'todo', 'triage'],
      blocked: ['done', 'ready', 'scheduled', 'todo', 'triage'],
      review: ['done', 'ready', 'todo', 'triage'],
      done: ['ready', 'todo', 'triage'],
      archived: ['ready', 'todo', 'triage'],
    },
    archived: ARCHIVED,
  };
}

/** Shared frozen default workflow for rendering before `/workflow` loads. */
export const DEFAULT_WORKFLOW: KanbanWorkflow = fallbackWorkflow();

/**
 * Accept a `/workflow` payload, falling back to the official 8 columns when the
 * shape is missing/broken. Never lets `running` appear as a manual destination.
 */
export function normalizeWorkflow(raw: unknown): KanbanWorkflow {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallbackWorkflow();
  const record = raw as { columns?: unknown; manual?: unknown; archived?: unknown };
  if (!Array.isArray(record.columns) || !record.columns.length) return fallbackWorkflow();
  const columns: KanbanWorkflowColumn[] = [];
  for (const item of record.columns) {
    if (!item || typeof item !== 'object') return fallbackWorkflow();
    const c = item as Record<string, unknown>;
    if (typeof c.key !== 'string' || !c.key.trim() || columns.some((x) => x.key === c.key)) return fallbackWorkflow();
    columns.push({
      key: c.key,
      label: typeof c.label === 'string' && c.label ? c.label : c.key,
      icon: typeof c.icon === 'string' ? c.icon : '',
      drag_target: c.drag_target !== false,
    });
  }
  const manual: Record<string, string[]> = {};
  if (record.manual && typeof record.manual === 'object' && !Array.isArray(record.manual)) {
    for (const [src, list] of Object.entries(record.manual as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const targets = list.filter((x): x is string => typeof x === 'string' && x !== RUNNING);
      manual[src] = [...new Set(targets)];
    }
  }
  const archived = typeof record.archived === 'string' && record.archived ? record.archived : ARCHIVED;
  return { columns, manual, archived };
}

const isKnownStage = (workflow: KanbanWorkflow, key: string) => workflow.columns.some((c) => c.key === key);

/** True when `from` is a real board column (not the archive filter). */
export function isStage(workflow: KanbanWorkflow, key: string): boolean {
  return isKnownStage(workflow, key);
}

/** Destinations a person may pick from `from`, in board column order. */
export function allowedTargets(workflow: KanbanWorkflow, from: string): string[] {
  if (from === workflow.archived) {
    const allowed = new Set((workflow.manual[from] ?? []).filter((key) => key !== RUNNING));
    return workflow.columns.map((c) => c.key).filter((key) => allowed.has(key));
  }
  if (!isKnownStage(workflow, from)) return [];
  const allowed = new Set(workflow.manual[from] ?? []);
  return workflow.columns.map((c) => c.key).filter((key) => key !== RUNNING && allowed.has(key));
}

/**
 * Mirrors `Workflow.can_move`: archiving is always allowed from a column;
 * `archived` is a valid restore source; same status is not a move. `running`
 * is never a manual destination even if a server payload lists it.
 */
export function canMove(workflow: KanbanWorkflow, from: string, to: string): boolean {
  if (from === to) return false;
  if (from !== workflow.archived && !isKnownStage(workflow, from)) return false;
  if (to === workflow.archived) return true;
  if (to === RUNNING || !isKnownStage(workflow, to)) return false;
  return (workflow.manual[from] ?? []).includes(to);
}

/** JA copy (the app is JA-only), from Hermes Desktop's kanban `ja` bundle. */
export const STAGE_COPY: Record<string, { label: string; help: string }> = {
  triage: { label: 'トリアージ', help: '生のアイデア — スペシファイアが仕様に整えます。' },
  todo: { label: 'Todo', help: '依存関係の待ち、または未割り当て。' },
  scheduled: { label: 'スケジュール', help: '予定時刻を待っています。' },
  ready: { label: 'Ready', help: '依存関係が解決済み — プロフィールを割り当てるとディスパッチャが実行します。' },
  running: { label: '実行中', help: 'ワーカーが取得済み — エージェントが作業中。ディスパッチャが設定します。' },
  blocked: { label: 'ブロック', help: 'ワーカーが人間の入力を求めています。' },
  review: { label: 'レビュー', help: 'レビューエージェントが作業を確認中。ディスパッチャが設定します。' },
  done: { label: '完了', help: '完了。依存する子タスクが Ready になります。' },
  archived: { label: 'アーカイブ', help: 'デフォルトのボード表示から非表示。' },
};

/**
 * Whether "comment & requeue" (post a note, then move the card back to `ready`
 * via the status PATCH) is valid from `status`. Mirrors the server's manual
 * move matrix and never includes `running` — a running worker needs
 * `POST /tasks/{id}/reclaim`, which is Phase 3.
 */
export function canCommentAndRequeue(
  status: string | null | undefined,
  workflow: KanbanWorkflow = DEFAULT_WORKFLOW,
): boolean {
  const from = (status ?? '').trim();
  if (!from || from === RUNNING) return false;
  return (workflow.manual[from] ?? []).includes('ready');
}

/** Stage label: JA copy when known, else the `/workflow` label, else the key. */
export function stageLabel(key: string, workflow?: KanbanWorkflow): string {
  return STAGE_COPY[key]?.label ?? workflow?.columns.find((c) => c.key === key)?.label ?? key;
}

/** Stage description: JA copy when known, else empty. */
export function stageHelp(key: string): string {
  return STAGE_COPY[key]?.help ?? '';
}

/** Single-glyph column icon from `/workflow` (or the fallback). */
export function stageIcon(key: string, workflow?: KanbanWorkflow): string {
  return workflow?.columns.find((c) => c.key === key)?.icon ?? DEFAULT_WORKFLOW.columns.find((c) => c.key === key)?.icon ?? '';
}
