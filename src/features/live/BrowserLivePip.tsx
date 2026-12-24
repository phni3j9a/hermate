// The chat browser target's paper PIP card. Controls live here; the real page thumbnail is the already-hardened
// active tab's WebView, clipped/scaled in place by BrowserHost at the registered preview rect (no second WebView,
// no remount, no viewport change). Only this rendered card registers the surface, so hidden/covered chats never
// leak a preview.
import React, { useLayoutEffect, useRef } from 'react';
import { Keyboard, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Globe from 'lucide-react-native/icons/globe';
import Maximize2 from 'lucide-react-native/icons/maximize-2';
import Minus from 'lucide-react-native/icons/minus';
import Pause from 'lucide-react-native/icons/pause';
import Play from 'lucide-react-native/icons/play';
import { Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { browserPipCopy } from '../browser/presentation';
import { browserStore, type BrowserSnapshot, type BrowserTab } from '../browser/store';

import { PIP_HEIGHT, type LiveView } from './live-panel';

export interface BrowserLivePipProps {
  sessionId: string;
  tab: BrowserTab;
  state: BrowserSnapshot;
  botName: string;
  /** Re-measure when preceding rows or the chat header move. */
  panelTop: number;
  preceding: LiveView | null;
}

export function BrowserLivePip({ sessionId, tab, state, botName, panelTop, preceding }: BrowserLivePipProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const previewRef = useRef<React.ComponentRef<typeof View>>(null);
  const measureToken = useRef(0);
  const copy = browserPipCopy(state, sessionId, tab, botName);
  const paused = state.actPaused.has(sessionId);
  const width = Math.max(64, Math.min(148, win.width - insets.left - insets.right - 232));

  function measure() {
    const token = ++measureToken.current;
    previewRef.current?.measureInWindow((left, top, width, height) => {
      if (token === measureToken.current) browserStore.setPreview(sessionId, { left, top, width, height });
    });
  }
  useLayoutEffect(() => {
    measure();
    return () => { measureToken.current++; browserStore.setPreview(sessionId, null); };
  }, [sessionId, panelTop, preceding, win.width, win.height, insets.left, insets.right]);

  return <View style={{ width: '100%', maxWidth: 560, height: PIP_HEIGHT, padding: 8, borderRadius: 24,
    backgroundColor: theme.surface, boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
    <View ref={previewRef} collapsable={false} onLayout={measure} pointerEvents="none"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width, height: Math.max(56, Math.round(width * 10 / 16)), borderRadius: 16,
        overflow: 'hidden', backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
      {copy.initial
        ? <Text style={{ ...fontStyle('800'), fontSize: 22, lineHeight: 26, color: theme.fg2 }}>{copy.initial}</Text>
        : <Globe size={22} strokeWidth={1.8} color={theme.fg2} />}
      <Text numberOfLines={1} style={{ maxWidth: '100%', paddingHorizontal: 6, ...fontStyle('600'), fontSize: 11, lineHeight: 14, color: theme.fg2 }}>
        {copy.livePreview ? copy.domain : copy.fallbackLabel}
      </Text>
      {!copy.livePreview && <Text numberOfLines={1} style={{ maxWidth: '100%', paddingHorizontal: 6, ...fontStyle(), fontSize: 10, lineHeight: 13, color: theme.fg2 }}>
        {copy.domain}
      </Text>}
    </View>
    <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', gap: 4 }}>
      <View style={{ minWidth: 0 }}>
        <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 19, color: theme.fg }}>{copy.heading}</Text>
        <Text numberOfLines={1} ellipsizeMode="middle" style={{ ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{copy.detail}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: -4 }}>
        <Tap accessibilityLabel={paused ? `${botName}の自動操作を再開` : `${botName}の自動操作を停止`} haptic="light"
          onPress={() => paused ? browserStore.resumeActs(sessionId) : browserStore.pauseActs(sessionId)}
          style={{ height: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 2 }}>
          <View style={{ height: 32, flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, borderRadius: 16,
            backgroundColor: paused ? theme.inv : theme.fill2 }}>
            {paused ? <Play size={12} strokeWidth={2.3} color={theme.invfg} /> : <Pause size={12} strokeWidth={2.3} color={theme.fg} />}
            <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: paused ? theme.invfg : theme.fg }}>{paused ? '再開' : '停止'}</Text>
          </View>
        </Tap>
        <Tap accessibilityLabel="全画面で見る" haptic="light" onPress={() => { Keyboard.dismiss(); browserStore.show(sessionId); }}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Maximize2 size={19} strokeWidth={2.1} color={theme.fg} />
        </Tap>
        <Tap accessibilityLabel="小さくする" haptic="light" onPress={() => browserStore.minimizeChat(sessionId)}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Minus size={20} strokeWidth={2.2} color={theme.fg} />
        </Tap>
      </View>
    </View>
  </View>;
}
