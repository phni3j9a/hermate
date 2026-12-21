// Pure, timer-injected controller for periodic `GET /workers/active` refreshes.
//
// Used by the task detail's live-worker card (while the task is running) and
// the board's 「稼働中 N」 chip. The React hook (`use-active-workers-poll.ts`)
// owns focus / AppState wiring; this file keeps cadence and race handling
// testable with a fake timer.
//
// Request discipline:
// - one request at a time; the next 30 s timer is armed only after a response
//   settles (no overlapping polls);
// - a generation counter increments on deactivate / invalidate / dispose, so
//   any response from an older generation is discarded (blur, background,
//   connection change, or a full load that already applied fresher workers);
// - if a request is still settling when polling resumes, a fresh request starts
//   only after it settles (never overlapping).
import type { KanbanTimer } from '../../hermes/kanban/kanban-api';
import type { KanbanActiveWorker } from '../../hermes/kanban/types';

/** Refresh cadence for heartbeat freshness (~30 s). */
export const KANBAN_ACTIVE_WORKERS_POLL_MS = 30_000;

export interface ActiveWorkersPollOptions {
  fetchWorkers: () => Promise<KanbanActiveWorker[]>;
  onWorkers: (workers: KanbanActiveWorker[]) => void;
  onError?: (error: unknown) => void;
  timer?: KanbanTimer;
  intervalMs?: number;
}

export interface ActiveWorkersPollController {
  /** Poll only while focused, foreground and enabled. */
  setActive(active: boolean): void;
  /**
   * Discard any in-flight response (a full reload just applied fresher
   * workers) and keep the cadence running from now.
   */
  invalidate(): void;
  dispose(): void;
  isActive(): boolean;
}

const defaultTimer: KanbanTimer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createActiveWorkersPoll(options: ActiveWorkersPollOptions): ActiveWorkersPollController {
  const timer = options.timer ?? defaultTimer;
  const intervalMs = options.intervalMs ?? KANBAN_ACTIVE_WORKERS_POLL_MS;

  let active = false;
  let disposed = false;
  let generation = 0;
  let inFlight = false;
  let waiting = false;
  let scheduled = false;
  let timerHandle: unknown = null;

  const clearTimer = () => {
    if (!scheduled) return;
    scheduled = false;
    const handle = timerHandle;
    timerHandle = null;
    timer.clear(handle);
  };

  const schedule = () => {
    if (disposed || !active) return;
    clearTimer();
    scheduled = true;
    timerHandle = timer.set(() => {
      scheduled = false;
      timerHandle = null;
      if (disposed || !active) return;
      if (inFlight) {
        waiting = true;
        return;
      }
      void runFetch();
    }, intervalMs);
  };

  const runFetch = async (): Promise<void> => {
    if (disposed) return;
    if (inFlight) {
      waiting = true;
      return;
    }
    clearTimer();
    inFlight = true;
    waiting = false;
    const gen = generation;

    let failed = false;
    let failure: unknown;
    let workers: KanbanActiveWorker[] = [];
    try {
      workers = await options.fetchWorkers();
    } catch (error) {
      failed = true;
      failure = error;
    }

    inFlight = false;
    if (disposed) return;

    if (gen === generation) {
      if (failed) options.onError?.(failure);
      else options.onWorkers(Array.isArray(workers) ? workers : []);
      if (active) schedule();
      return;
    }

    // Older generation (stopped / invalidated / restarted): discard the result.
    if (!active) return;
    if (waiting) {
      waiting = false;
      void runFetch();
      return;
    }
    if (!scheduled) schedule();
  };

  return {
    setActive(next: boolean) {
      if (disposed || active === next) return;
      active = next;
      generation++;
      if (!active) {
        clearTimer();
        waiting = false;
        return;
      }
      clearTimer();
      if (inFlight) {
        // The in-flight request belongs to the old generation; start fresh
        // only once it settles (never overlap).
        waiting = true;
        return;
      }
      schedule();
    },
    invalidate() {
      if (disposed) return;
      generation++;
      waiting = false;
      if (!active) return;
      clearTimer();
      if (!inFlight) schedule();
      // If a request is still in flight its response is discarded by the
      // generation check, and the next interval is armed once it settles.
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      active = false;
      waiting = false;
      clearTimer();
    },
    isActive: () => active,
  };
}
