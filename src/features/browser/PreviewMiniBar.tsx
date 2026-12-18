import { useIsFocused } from '@react-navigation/native';
import { Check, ChevronRight, CircleAlert, Globe, Info } from 'lucide-react-native';
import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, AppState, Easing, Keyboard, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Spinner, StatusDot, Tap, useReducedMotion } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useFlash } from '../chat/thread/InputBar';
import { useLockCovered } from '../lock/lock-store';
import { pageTitle } from './navigation';
import { pillStatus } from './presentation';
import { browserStore, type BrowserSnapshot, type BrowserTab } from './store';

export function ActDot({ paused }: { paused: boolean }) {
  const reduced = useReducedMotion(), v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced || paused) return void v.setValue(0);
    const ease = Easing.inOut(Easing.ease);
    const step = (toValue: number) => Animated.timing(v, { toValue, duration: 700, easing: ease, useNativeDriver: true, isInteraction: false });
    const loop = Animated.loop(Animated.sequence([step(1), step(0)]));
    loop.start();
    return () => loop.stop();
  }, [paused, reduced, v]);
  return <Animated.View style={{ opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }),
    transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }) }] }}>
    <StatusDot tone={paused ? 'attention' : 'busy'} />
  </Animated.View>;
}

export function BrowserNotice({ message, live = true }: { message?: string | null; live?: boolean }) {
  const { theme } = useTheme();
  if (!message) return null;
  const Icon = message === 'URL をコピーしました' ? Check : message.includes('消去中') ? Info : CircleAlert;
  return <View pointerEvents="none" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, borderRadius: 18,
    backgroundColor: theme.surface, boxShadow: theme.elev, paddingHorizontal: 14, paddingVertical: 8 }}>
    <Icon size={16} strokeWidth={Icon === Check ? 2.6 : 2} color={Icon === Check ? theme.green : Icon === Info ? theme.fg2 : theme.red} />
    <Text accessibilityLiveRegion={live ? 'polite' : 'none'} style={{ flexShrink: 1, ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg }}>{message}</Text>
  </View>;
}

export function ActStatus({ sessionId, state }: { sessionId: string; state: BrowserSnapshot }) {
  const { theme } = useTheme();
  const paused = state.actPaused.has(sessionId), label = state.acting.get(sessionId);
  if (!paused && !label) return null;
  const button = paused ? '再開' : '停止';
  return <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44,
    paddingLeft: 14, paddingRight: 6, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev }}>
    <View pointerEvents="none"><ActDot paused={paused} /></View>
    <Text pointerEvents="none" numberOfLines={1} accessibilityLiveRegion="polite"
      style={{ flexShrink: 1, ...fontStyle('500'), fontSize: 13, lineHeight: 19, color: theme.fg }}>
      {paused ? '自動操作を停止中' : `操作中 · ${label}`}
    </Text>
    <Tap accessibilityLabel={`エージェントの操作を${button}`} haptic="light"
      onPress={() => paused ? browserStore.resumeActs(sessionId) : browserStore.pauseActs(sessionId)}
      style={{ height: 44, minWidth: 50, justifyContent: 'center' }}>
      <View style={{ height: 32, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 16, backgroundColor: paused ? theme.fill2 : theme.blue_t }}>
        <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>{button}</Text>
      </View>
    </Tap>
  </View>;
}

export function BrowserPill({ tab, state, onPress }: { tab: BrowserTab; state: BrowserSnapshot; onPress?: () => void }) {
  const { theme } = useTheme();
  const { sessionId } = tab, title = pageTitle(tab), status = pillStatus(state, tab);
  const count = state.tabs.filter(t => t.sessionId === sessionId).length;
  return <Tap accessibilityLabel={['ブラウザを開く', status, title, `${count} タブ`].filter(Boolean).join('、')}
    accessibilityState={{ busy: tab.loading || status === '操作中' }} haptic="light"
    onPress={() => { Keyboard.dismiss(); if (onPress) onPress(); else browserStore.show(sessionId); }}
    style={{ maxWidth: '100%', height: 44, justifyContent: 'center' }}>
    <View style={{ height: 36, flexDirection: 'row', gap: 6, alignItems: 'center', paddingLeft: 12, paddingRight: 10,
      borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      {status === '停止中' || status === '操作中' ? <>
        <ActDot paused={status === '停止中'} />
        <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{status}</Text>
      </> : tab.loading ? <Spinner size={14} /> : tab.error ? <CircleAlert size={16} color={theme.red} /> : <Globe size={16} color={theme.fg2} />}
      <Text numberOfLines={1} ellipsizeMode={title === new URL(tab.url).host ? 'middle' : 'tail'}
        style={{ minWidth: 0, flexShrink: 1, ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{title}</Text>
      {count > 1 && <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, justifyContent: 'center', alignItems: 'center', borderRadius: 10, backgroundColor: theme.fill2 }}>
        <Text allowFontScaling={false} style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 12, lineHeight: 16, color: theme.fg }}>{count}</Text>
      </View>}
      <ChevronRight size={15} strokeWidth={2.4} color={theme.fg2} />
    </View>
  </Tap>;
}

// Mounted only over the current chat. Don't replay a notice already present on return from the browser.
function PreviewMiniBar({ sessionId, top, pillVisible }: { sessionId: string; top: number; pillVisible: boolean }) {
  const state = useSyncExternalStore(browserStore.subscribe, browserStore.getSnapshot);
  const tab = pillVisible && state.tabs.find(t => t.id === state.activeTabBySession.get(sessionId));
  const message = state.notice.get(sessionId), previous = useRef(message);
  const { note, flash } = useFlash();
  useEffect(() => {
    if (message && message !== previous.current) flash(message);
    previous.current = message;
  }, [message, flash]);
  const insets = useSafeAreaInsets(), { width } = useWindowDimensions();
  if (!tab && (!note || note !== message)) return null;
  const margin = Math.max(16, (width - insets.left - insets.right - 360) / 2);
  return <View pointerEvents="box-none" style={{ position: 'absolute', top, left: insets.left + margin, right: insets.right + margin,
    zIndex: 4, alignItems: 'center', gap: 6 }}>
    {tab && <View pointerEvents="box-none" style={{ width: '100%', maxWidth: 304, alignItems: 'center' }}>
      <BrowserPill tab={tab} state={state} />
    </View>}
    <BrowserNotice message={note === message ? note : null} live={false} />
  </View>;
}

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

// Legacy chat overlay (pure pill + notice) kept for compatibility; the chat now renders ChatLivePanel.
export function useBrowserPreview(sessionId: string | null, searching: boolean, top: number) {
  const { focused, covered, snapshot, hasTab } = usePreviewPresence(sessionId);
  const visible = focused && !covered && !snapshot.shownSessionId && !!sessionId;
  const reservePillSpace = hasTab && !searching;
  return { reservePillSpace, overlay: visible ? <PreviewMiniBar key={sessionId} sessionId={sessionId} top={top} pillVisible={reservePillSpace} /> : null };
}
