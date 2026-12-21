// Pure, timer-injected controller for the task detail's worker-log polling.
//
// Mirrors Hermes Desktop's log cadence (3 s while the task is running, 15 s
// otherwise) while adding the mobile lifecycle rules: polling is active only
// while the log sheet is open, the screen is focused and the app is in the
// foreground. The React hook (`use-worker-log-poll.ts`) owns the focus/AppState
// wiring; everything time/race related lives here so bun tests can drive it
// with a fake timer.
//
// Request discipline:
// - recursive setTimeout scheduled after each request finishes → no overlapping
//   in-flight requests (manual refreshes queue one follow-up at most);
// - a generation counter increments on every activate/deactivate/dispose; any
//   response whose generation no longer matches is discarded (a reactivation
//   while an old request is still in flight waits for it to settle, then starts
//   a fresh request instead of overlapping).
import { KANBAN_LOG_POLL_IDLE_MS, KANBAN_LOG_POLL_RUNNING_MS, type KanbanTimer } from '../../hermes/kanban/kanban-api';
import type { KanbanWorkerLog } from '../../hermes/kanban/types';

export interface WorkerLogPollOptions {
  fetchLog: () => Promise<KanbanWorkerLog>;
  onLog: (log: KanbanWorkerLog) => void;
  onError: (error: unknown) => void;
  /** Fired whenever an actual network request starts (hook disables manual refresh / shows a spinner). */
  onFetchStart?: () => void;
  /** Fired when that request settles (even if its response is discarded). Skipped after dispose. */
  onFetchEnd?: () => void;
  timer?: KanbanTimer;
  /** Initial running state (defaults to false → 15 s idle cadence). */
  running?: boolean;
  runningMs?: number;
  idleMs?: number;
}

export interface WorkerLogPollController {
  /** The sheet is open AND the screen is focused AND the app is foreground. */
  setActive(active: boolean): void;
  /** Task status is `running` → 3 s cadence, else 15 s. Reschedules a pending timer in place. */
  setRunning(running: boolean): void;
  /** Manual 手動更新: immediate fetch (or one queued after the in-flight request). */
  refreshNow(): void;
  dispose(): void;
  isActive(): boolean;
  isRunning(): boolean;
}

const defaultTimer: KanbanTimer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createWorkerLogPoll(options: WorkerLogPollOptions): WorkerLogPollController {
  const timer = options.timer ?? defaultTimer;
  const runningMs = options.runningMs ?? KANBAN_LOG_POLL_RUNNING_MS;
  const idleMs = options.idleMs ?? KANBAN_LOG_POLL_IDLE_MS;

  let active = false;
  let running = options.running === true;
  let disposed = false;
  let generation = 0;
  let inFlight = false;
  let waitingRefresh = false;
  let scheduled = false;
  let timerHandle: unknown = null;

  const intervalMs = () => (running ? runningMs : idleMs);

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
        waitingRefresh = true;
        return;
      }
      void runFetch();
    }, intervalMs());
  };

  const runFetch = async (): Promise<void> => {
    if (disposed) return;
    if (inFlight) {
      waitingRefresh = true;
      return;
    }
    clearTimer();
    inFlight = true;
    waitingRefresh = false;
    const gen = generation;
    options.onFetchStart?.();

    let ok = false;
    let log: KanbanWorkerLog | null = null;
    let failure: unknown;
    try {
      log = await options.fetchLog();
      ok = true;
    } catch (error) {
      failure = error;
    }

    inFlight = false;
    if (disposed) return;
    options.onFetchEnd?.();

    if (gen === generation) {
      if (ok && log) options.onLog(log);
      else options.onError(failure);
    }

    if (gen !== generation) {
      // A deactivate invalidated this request. If we were reactivated while it
      // was still settling, start the fresh request now (never overlap).
      if (active && waitingRefresh) {
        waitingRefresh = false;
        void runFetch();
      }
      return;
    }
    if (waitingRefresh) {
      waitingRefresh = false;
      void runFetch();
      return;
    }
    if (active) schedule();
  };

  return {
    setActive(next: boolean) {
      if (disposed || active === next) return;
      active = next;
      generation++;
      if (!active) {
        clearTimer();
        waitingRefresh = false;
        return;
      }
      clearTimer();
      if (inFlight) {
        // Old request is still running: discard its response and start fresh
        // as soon as it settles.
        waitingRefresh = true;
        return;
      }
      void runFetch();
    },
    setRunning(next: boolean) {
      if (disposed || running === next) return;
      running = next;
      if (scheduled && !inFlight) schedule();
    },
    refreshNow() {
      if (disposed) return;
      if (inFlight) {
        waitingRefresh = true;
        return;
      }
      clearTimer();
      void runFetch();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      active = false;
      waitingRefresh = false;
      clearTimer();
    },
    isActive: () => active,
    isRunning: () => running,
  };
}
