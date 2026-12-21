// React wiring for the worker-log poll controller (`worker-log-poll.ts`):
// active only while the log sheet is open, the task screen is focused and the
// app is foreground; the cadence switches 3 s / 15 s with the task status and
// focus/backgrounding stops and resumes polling.
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { KanbanWorkerLog } from '../../hermes/kanban/types';
import { kanbanSyncActive } from './kanban-logic';
import { createWorkerLogPoll } from './worker-log-poll';

export interface UseWorkerLogPollOptions {
  fetchLog: () => Promise<KanbanWorkerLog>;
  /** Sheet open + connection usable. */
  enabled: boolean;
  /** Task status is `running` → 3 s, else 15 s. */
  running: boolean;
  /** Clear the cached log when the task changes. */
  resetKey?: string | null;
}

export interface WorkerLogPollState {
  log: KanbanWorkerLog | null;
  error: unknown;
  /** A request is currently in flight (initial load or manual refresh). */
  loading: boolean;
  refresh: () => void;
}

export function useWorkerLogPoll({
  fetchLog, enabled, running, resetKey,
}: UseWorkerLogPollOptions): WorkerLogPollState {
  const [log, setLog] = useState<KanbanWorkerLog | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  const fetchRef = useRef(fetchLog);
  fetchRef.current = fetchLog;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const focusedRef = useRef(false);

  const controller = useMemo(() => createWorkerLogPoll({
    fetchLog: () => fetchRef.current(),
    running: false,
    onLog: (next) => {
      setLog(next);
      setError(null);
    },
    onError: (err) => setError(err),
    onFetchStart: () => setLoading(true),
    onFetchEnd: () => setLoading(false),
  }), []);

  useEffect(() => () => controller.dispose(), [controller]);

  useEffect(() => {
    controller.setRunning(running);
  }, [controller, running]);

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    const apply = () => {
      controller.setActive(kanbanSyncActive(focusedRef.current, AppState.currentState, enabledRef.current));
    };
    apply();
    const subscription = AppState.addEventListener('change', () => apply());
    return () => {
      focusedRef.current = false;
      subscription.remove();
      controller.setActive(false);
    };
  }, [controller]));

  // Opening/closing the sheet or the connection changing while focused.
  useEffect(() => {
    if (!focusedRef.current) return;
    controller.setActive(kanbanSyncActive(true, AppState.currentState, enabled));
  }, [controller, enabled]);

  // Clear the old task's log/error when the task changes; polling (if any)
  // restarts on the next enable/focus transition.
  const resetRef = useRef(resetKey);
  useEffect(() => {
    if (resetRef.current === resetKey) return;
    resetRef.current = resetKey;
    setLog(null);
    setError(null);
    setLoading(false);
    if (focusedRef.current) {
      const activeNow = kanbanSyncActive(true, AppState.currentState, enabledRef.current);
      controller.setActive(false);
      if (activeNow) controller.setActive(true);
    }
  }, [controller, resetKey]);

  useEffect(() => {
    if (enabled) return;
    setError(null);
  }, [enabled]);

  return { log, error, loading, refresh: controller.refreshNow };
}
