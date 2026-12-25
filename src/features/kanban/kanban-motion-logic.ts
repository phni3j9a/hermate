// Pure motion values for the Kanban board (#247): the running card's current
// progress bead pulse, the successful drop's shrink/fall/fade and the shared
// haptic kind used at each drag moment. Components only apply these values.

/** Full pulse cycle (0.55 → 1 → 0.55): 1.3 s. Each direction is half of it. */
export const KANBAN_PULSE_PERIOD_MS = 1300;
export const KANBAN_PULSE_STEP_MS = KANBAN_PULSE_PERIOD_MS / 2;
export const KANBAN_PULSE_MIN_OPACITY = 0.55;
/** The current bead is half-filled, like the mock's `--v: .5`. */
export const KANBAN_PULSE_CURRENT_FILL = 0.5;

export interface KanbanPulseMotion {
  stepMs: number;
  minOpacity: number;
  fill: number;
  repeat: number;
  reverse: boolean;
}

export function kanbanPulseMotion(reduced: boolean): KanbanPulseMotion {
  return reduced
    ? { stepMs: 0, minOpacity: 1, fill: KANBAN_PULSE_CURRENT_FILL, repeat: 0, reverse: false }
    : {
      stepMs: KANBAN_PULSE_STEP_MS,
      minOpacity: KANBAN_PULSE_MIN_OPACITY,
      fill: KANBAN_PULSE_CURRENT_FILL,
      repeat: -1,
      reverse: true,
    };
}

export interface KanbanProgressBeadLayout {
  count: number;
  filled: number;
  /** Current bead index while a running task still has unfinished progress; -1 otherwise. */
  current: number;
}

/** Map task progress to at most 12 beads, marking the current bead only while running. */
export function kanbanProgressBeadLayout(
  progress: { done?: number | null; total?: number | null } | null | undefined,
  running: boolean,
): KanbanProgressBeadLayout {
  const totalRaw = progress?.total;
  const total = typeof totalRaw === 'number' && Number.isFinite(totalRaw) ? Math.trunc(totalRaw) : 0;
  if (!(total > 0)) return { count: 0, filled: 0, current: -1 };

  const doneRaw = progress?.done;
  const done = Math.min(total, Math.max(0,
    typeof doneRaw === 'number' && Number.isFinite(doneRaw) ? Math.trunc(doneRaw) : 0));
  const count = Math.min(total, 12);
  if (done >= total) return { count, filled: count, current: -1 };
  const filled = Math.min(count - 1, Math.ceil(done * count / total));
  return { count, filled, current: running ? filled : -1 };
}

export const KANBAN_DROP_DURATION_MS = 240;
export const KANBAN_DROP_SCALE = 0.3;
export const KANBAN_DROP_TRANSLATE_Y = 60;

export interface KanbanDropMotion {
  durationMs: number;
  scale: number;
  translateY: number;
  opacity: number;
}

export function kanbanDropMotion(reduced: boolean): KanbanDropMotion {
  return {
    durationMs: reduced ? 0 : KANBAN_DROP_DURATION_MS,
    scale: KANBAN_DROP_SCALE,
    translateY: KANBAN_DROP_TRANSLATE_Y,
    opacity: 0,
  };
}

export type KanbanBuzzKind = 'light' | 'selection' | 'double';
export type KanbanDragBuzzEvent = 'lift' | 'boundary' | 'drop';

/** One shared haptic kind per drag moment (lift / column boundary / successful drop). */
export const KANBAN_DRAG_BUZZ: Readonly<Record<KanbanDragBuzzEvent, KanbanBuzzKind>> = {
  lift: 'light',
  boundary: 'selection',
  drop: 'double',
};
