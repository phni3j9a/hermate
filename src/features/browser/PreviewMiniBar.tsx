import { Globe, X } from 'lucide-react-native';
import { useIsFocused } from '@react-navigation/native';
import React, { useLayoutEffect, useSyncExternalStore } from 'react';
import { AppState, Keyboard, Text, View } from 'react-native';
import { Spinner, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { useLockCovered } from '../lock/lock-store';
import { pageTitle } from './navigation';
import { browserStore } from './store';

export function BrowserNotice({ message }: { message?: string }) {
  const { theme } = useTheme();
  if (!message) return null;
  return <Text accessibilityLiveRegion="polite" style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 19,
    backgroundColor: theme.warnbg, color: theme.warnfg, paddingHorizontal: 14, paddingVertical: 8,
    marginHorizontal: 14, marginBottom: 6, borderRadius: 14 }}>{message}</Text>;
}

export function PreviewMiniBar({ sessionId }: { sessionId: string | null }) {
  const { theme } = useTheme();
  const state = useSyncExternalStore(browserStore.subscribe, browserStore.getSnapshot);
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
  if (!sessionId) return null;
  const tabs = state.tabs.filter(t => t.sessionId === sessionId);
  const tab = tabs.find(t => t.id === state.activeTabBySession.get(sessionId));
  return <>
    <BrowserNotice message={state.notice.get(sessionId)} />
    {tab && <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: 14, marginBottom: 6,
      borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <Tap accessibilityLabel="ブラウザを開く" accessibilityHint={pageTitle(tab)} haptic="light"
        onPress={() => { Keyboard.dismiss(); browserStore.show(sessionId); }}
        style={{ flex: 1, minHeight: 44, paddingLeft: 14, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Globe size={17} color={theme.fg2} />
        <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('600'), fontSize: 14, color: theme.fg }}>{pageTitle(tab)}</Text>
        {tab.loading && <Spinner size={14} />}
        {tabs.length > 1 && <Text style={{ ...fontStyle('500'), fontSize: 12, color: theme.fg2 }}>{tabs.length} タブ</Text>}
      </Tap>
      <Tap accessibilityLabel="タブを閉じる" haptic="light" onPress={() => browserStore.closeTab(tab.id)}
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <X size={18} color={theme.fg2} />
      </Tap>
    </View>}
  </>;
}
