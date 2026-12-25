// Pure helpers for the standalone New Task page (design/mock PAGES.cardnew):
// board crew names, real per-assignee skill parsing/toggling, workspace kind
// normalization, connection/board/read-only guarding and create validation.
// No React Native: poc/test-new-task-page.ts exercises every branch.
import type { NewKanbanTaskInput } from '../../hermes/kanban/kanban-api';
import type { KanbanWorkflow } from '../../hermes/kanban/types';
import { defaultCreateStage, isValidCreateStage, validateDateTimeInput } from './kanban-logic';

export const WORKSPACE_KINDS = ['scratch', 'worktree', 'dir'] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];
export const WORKSPACE_LABELS: Record<WorkspaceKind, string> = {
  scratch: 'スクラッチ',
  worktree: 'ワークツリー',
  dir: 'ディレクトリ',
};

/** Board metadata recommends a workspace kind; anything unknown falls back to scratch. */
export function normalizeWorkspaceKind(value: string | null | undefined): WorkspaceKind {
  const kind = (value ?? '').trim();
  return (WORKSPACE_KINDS as readonly string[]).includes(kind) ? (kind as WorkspaceKind) : 'scratch';
}

/** `profiles.describe` -> the selected assignee's real skill names (server order). */
export function skillsFromDescribe(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object') return [];
  const list = (raw as { skills?: unknown }).skills;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    if (item && typeof item === 'object' && item.enabled === false) continue;
    const name = typeof item === 'string'
      ? item
      : item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string'
        ? (item as { name: string }).name
        : '';
    const skill = name.trim();
    if (skill && !out.includes(skill)) out.push(skill);
  }
  return out;
}

/** Toggle one skill while keeping the order the person picked them in. */
export function toggleSkillName(selected: readonly string[], name: string): string[] {
  const skill = name.trim();
  if (!skill) return [...selected];
  return selected.includes(skill) ? selected.filter((item) => item !== skill) : [...selected, skill];
}

export type NewTaskGate =
  | 'offline' | 'loading' | 'unsupported' | 'auth' | 'error'
  | 'board-missing' | 'read-only' | 'ready';

/** The single gate the New Task screen renders from; only `ready` allows writing. */
export function newTaskGate(input: {
  connected: boolean;
  state: string;
  boardInput: string;
  boardSlug: string;
  hasBoard: boolean;
  apiBoard: string;
  readOnly: boolean;
}): NewTaskGate {
  if (!input.connected) return 'offline';
  if (input.state !== 'ready') {
    if (input.state === 'loading') return 'loading';
    if (input.state === 'unsupported') return 'unsupported';
    if (input.state === 'auth') return 'auth';
    if (input.state === 'error') return 'error';
    return 'loading';
  }
  const wanted = input.boardInput.trim();
  if (!wanted || !input.hasBoard || input.boardSlug.trim() !== wanted || input.apiBoard.trim() !== wanted) {
    return 'board-missing';
  }
  if (input.readOnly) return 'read-only';
  return 'ready';
}

export type NewTaskField = 'schedule' | 'done' | 'turns' | 'runtime' | 'model';

export interface NewTaskDraft {
  title: string;
  brief: string;
  stage: string;
  autoAssign: boolean;
  assignee: string;
  priority: number;
  scheduledText: string;
  blockReason: string;
  completionNote: string;
  parents: string[];
  skills: string[];
  workspaceKind: string;
  workspacePath: string;
  modelOverride: string;
  providerOverride: string;
  reasoningEffort: string;
  goalMode: boolean;
  goalMaxTurns: string;
  maxRuntime: string;
  tenant: string;
}

export interface NewTaskBuildContext {
  workflow: KanbanWorkflow;
  defaultAssignee: string;
  nowMs?: number;
}

export type NewTaskBuildResult =
  | { ok: true; input: NewKanbanTaskInput }
  | { ok: false; kind: 'title'; message: string }
  | { ok: false; kind: 'field'; field: NewTaskField; message: string; openAdvanced?: boolean };

/** Validate and assemble `POST /tasks` input; field order and copy match the old sheet. */
export function buildNewTaskInput(draft: NewTaskDraft, context: NewTaskBuildContext): NewTaskBuildResult {
  const title = draft.title.trim();
  if (!title) return { ok: false, kind: 'title', message: 'タイトルを入力してください' };
  const stage = isValidCreateStage(context.workflow, draft.stage)
    ? draft.stage
    : defaultCreateStage(context.workflow);
  const workspaceKind = normalizeWorkspaceKind(draft.workspaceKind);
  const effectiveAssignee = (draft.autoAssign ? context.defaultAssignee : draft.assignee).trim();
  const skills = draft.skills.map((skill) => skill.trim()).filter((skill, index, list) => !!skill && list.indexOf(skill) === index);
  const input: NewKanbanTaskInput = {
    title,
    body: draft.brief.trim() || undefined,
    assignee: effectiveAssignee || undefined,
    tenant: draft.tenant.trim() || undefined,
    priority: Number.isFinite(draft.priority) ? Math.trunc(draft.priority) : 0,
    workspaceKind,
    workspacePath: workspaceKind !== 'scratch' && draft.workspacePath.trim() ? draft.workspacePath.trim() : undefined,
    parents: [...draft.parents],
    skills,
    goalMode: draft.goalMode,
    reasoningEffort: draft.reasoningEffort || undefined,
    stage,
  };
  if (stage === 'scheduled') {
    const checked = validateDateTimeInput(draft.scheduledText, context.nowMs);
    if (!checked.ok) return { ok: false, kind: 'field', field: 'schedule', message: checked.error };
    input.scheduledUntil = checked.at;
  }
  if (stage === 'blocked' && draft.blockReason.trim()) input.blockReason = draft.blockReason.trim();
  if (stage === 'done') {
    const note = draft.completionNote.trim();
    if (!note) return { ok: false, kind: 'field', field: 'done', message: '完了メモを入力してください' };
    input.completionNote = note;
  }
  if (draft.providerOverride && !draft.modelOverride) {
    return {
      ok: false, kind: 'field', field: 'model',
      message: 'プロバイダーを指定するときはモデルも選んでください', openAdvanced: true,
    };
  }
  if (draft.goalMode && draft.goalMaxTurns.trim()) {
    const raw = draft.goalMaxTurns.trim();
    if (!/^\d+$/.test(raw) || Number(raw) < 1) {
      return {
        ok: false, kind: 'field', field: 'turns',
        message: '最大ターン数は 1 以上の整数で入力してください', openAdvanced: true,
      };
    }
    input.goalMaxTurns = Number(raw);
  }
  if (draft.maxRuntime.trim()) {
    const raw = draft.maxRuntime.trim();
    if (!/^\d+$/.test(raw) || Number(raw) < 1) {
      return {
        ok: false, kind: 'field', field: 'runtime',
        message: '最大実行時間は 1 以上の秒数で入力してください', openAdvanced: true,
      };
    }
    input.maxRuntimeSeconds = Number(raw);
  }
  if (draft.modelOverride) {
    input.modelOverride = draft.modelOverride;
    input.providerOverride = draft.providerOverride || undefined;
  }
  if (!input.skills?.length) delete input.skills;
  return { ok: true, input };
}
