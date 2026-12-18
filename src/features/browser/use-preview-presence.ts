import { useIsFocused } from '@react-navigation/native';
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useLockCovered } from '../lock/lock-store';
import { browserStore } from './store';

/** Focus/lock state, preview presence registration and full-screen cleanup for a chat session.
 *  Presence stays registered while the chat is focused even if the live panel is hidden (search etc.), so
 *  preview.read / preview.act remain allowed for the agent. */
export function usePreviewPresence(sessionId: string | null) {
  const focused = useIsFocused();
  const covered = useLockCovered();
  useLayoutEffect(() => {
    if (!focused || covered || !sessionId) return;
    let withdraw: (() => void) | undefined;
    const sync = () => {
      if (AppState.currentState === 'active') withdraw ??= browserStore.registerPresence(sessionId);
      else {
        withdraw?.();
        withdraw = undefined;
      }
    };
    const subscription = AppState.addEventListener('change', sync);
    sync();
    return () => { subscription.remove(); withdraw?.(); };
  }, [focused, covered, sessionId]);
  useLayoutEffect(() => {
    if (!focused || !sessionId) return;
    return () => {
      if (browserStore.getSnapshot().shownSessionId === sessionId) browserStore.show(null);
    };
  }, [focused, sessionId]);
  const snapshot = useSyncExternalStore(browserStore.subscribe, browserStore.getSnapshot);
  const hasTab = !!sessionId && snapshot.activeTabBySession.has(sessionId);
  return { focused, covered, snapshot, hasTab };
}
