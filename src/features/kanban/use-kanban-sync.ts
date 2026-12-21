// React wiring for the Kanban live-sync controller (`hermes/kanban/kanban-events.ts`):
// one controller per Kanban surface, active only while this screen is focused and
// the app is foreground, restarted when the target scope changes and disposed on
// unmount. The controller's `onChange` receives `isCurrent()` so the screen's
// refresh can drop results once the target switched, the screen blurred or the
// app went to background.
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { mintKanbanPluginTicket, type KanbanApi } from '../../hermes/kanban/kanban-api';
import { createKanbanEvents, type KanbanSyncStatus } from '../../hermes/kanban/kanban-events';
import { kanbanConnectionKey } from '../../hermes/kanban/scope';
import { kanbanSyncActive } from './kanban-logic';

export interface UseKanbanSyncOptions {
  api: KanbanApi;
  /** Effective board slug ('' = the server's active board). */
  board: string;
  /** Target profile segment ('' = none). */
  profile?: string;
  /** Whether a live subscription is allowed (typically the connection is up). */
  enabled?: boolean;
  /**
   * Refresh everything this surface shows. Receives the controller's current
   * guard so stale async results are dropped instead of overwriting state.
   */
  onChange: (isCurrent: () => boolean) => Promise<void> | void;
}

/**
 * Create and drive one Kanban events controller for a screen. Only the focused
 * screen has an active controller, so a pushed task detail and the board beneath
 * it never hold duplicate sockets.
 */
export function useKanbanSync({
  api, board, profile, enabled = true, onChange,
}: UseKanbanSyncOptions): KanbanSyncStatus {
  const client = useHermesClient();
  const snap = useAuthState();
  const connKey = kanbanConnectionKey(snap);
  const scopeProfile = (profile ?? '').trim();
  const boardSlug = (board ?? '').trim();
  const enabledNow = enabled && snap.state === 'connected';

  // Read through refs so the controller always sees the latest target/callback
  // without being recreated (which would drop cursors and sockets).
  const snapRef = useRef(snap);
  const clientRef = useRef(client);
  const connKeyRef = useRef(connKey);
  const profileRef = useRef(scopeProfile);
  const boardRef = useRef(boardSlug);
  const enabledRef = useRef(enabledNow);
  const onChangeRef = useRef(onChange);
  snapRef.current = snap;
  clientRef.current = client;
  connKeyRef.current = connKey;
  profileRef.current = scopeProfile;
  boardRef.current = boardSlug;
  enabledRef.current = enabledNow;
  onChangeRef.current = onChange;

  const controller = useMemo(() => createKanbanEvents({
    target: () => ({
      origin: snapRef.current.origin ?? '',
      account: connKeyRef.current,
      profile: profileRef.current,
      board: boardRef.current,
    }),
    fetchLatestEventId: async () => (await api.fetchBoard()).latest_event_id,
    mintTicket: () => mintKanbanPluginTicket(clientRef.current),
    canUseSocket: () => {
      const s = snapRef.current;
      return !s.demo && !s.devAttach;
    },
    onChange: (ctx) => {
      if (!ctx.isCurrent()) return;
      return onChangeRef.current(ctx.isCurrent);
    },
  }), [api]);

  // Restart for the new target when origin / account / profile / board changes.
  useEffect(() => {
    controller.syncTarget();
  }, [controller, connKey, snap.origin, scopeProfile, boardSlug]);

  const focusedRef = useRef(false);

  // Subscribe only while focused; AppState 'active' gates the controller inside.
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

  // The connection can come up or drop while the screen stays focused.
  useEffect(() => {
    if (focusedRef.current) {
      controller.setActive(kanbanSyncActive(true, AppState.currentState, enabledNow));
    }
  }, [controller, enabledNow]);

  useEffect(() => () => controller.dispose(), [controller]);

  return useSyncExternalStore(controller.subscribe, controller.status);
}
