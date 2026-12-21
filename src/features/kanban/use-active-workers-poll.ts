// React wiring for the active-workers poll controller (`active-workers-poll.ts`):
// refreshes `GET /workers/active` every ~30 s while enabled, focused and in the
// foreground, so heartbeat freshness does not go stale between WS heartbeats.
// Callers can pass `invalidate()` after a full load applied fresher workers.
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import type { KanbanActiveWorker } from '../../hermes/kanban/types';
import { createActiveWorkersPoll } from './active-workers-poll';
import { kanbanSyncActive } from './kanban-logic';

export interface UseActiveWorkersPollOptions {
  fetchWorkers: () => Promise<KanbanActiveWorker[]>;
  /** Poll while this surface should refresh workers (still gated by focus + foreground). */
  enabled: boolean;
  onWorkers: (workers: KanbanActiveWorker[]) => void;
}

export interface ActiveWorkersPollHandle {
  /** Discard an in-flight poll response after a full reload applied fresher workers. */
  invalidate: () => void;
}

export function useActiveWorkersPoll({
  fetchWorkers, enabled, onWorkers,
}: UseActiveWorkersPollOptions): ActiveWorkersPollHandle {
  const fetchRef = useRef(fetchWorkers);
  fetchRef.current = fetchWorkers;
  const onWorkersRef = useRef(onWorkers);
  onWorkersRef.current = onWorkers;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const focusedRef = useRef(false);

  const controller = useMemo(() => createActiveWorkersPoll({
    fetchWorkers: () => fetchRef.current(),
    onWorkers: (workers) => onWorkersRef.current(workers),
  }), []);

  useEffect(() => () => controller.dispose(), [controller]);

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

  useEffect(() => {
    if (!focusedRef.current) return;
    controller.setActive(kanbanSyncActive(true, AppState.currentState, enabled));
  }, [controller, enabled]);

  const invalidate = useCallback(() => controller.invalidate(), [controller]);
  return useMemo(() => ({ invalidate }), [invalidate]);
}
