import React, { useEffect, useRef } from 'react';
import { findNodeHandle, Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import WebView from 'react-native-webview';
import Maximize2 from 'lucide-react-native/icons/maximize-2';
import MonitorOff from 'lucide-react-native/icons/monitor-off';
import { Spinner, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import type { DisplayViewer } from './use-display-viewer';

export interface DisplaySurfaceProps {
  viewer: DisplayViewer;
  expanded: boolean;
  onExpand?: () => void;
  /** Docked card height (default 226); ignored while expanded, where the surface flexes to fill its parent. */
  height?: number;
  /** Corner radius while docked (default 18); 0 when the surface sits edge-to-edge inside a panel card. */
  radius?: number;
  /** Draw the card's own elevation shadow (default true); false when nested in a panel card. */
  elevated?: boolean;
  /** Extra styles on the outer card/shadow view (margins, host layout). */
  style?: StyleProp<ViewStyle>;
}

/** The Bot Screen live surface (RFB WebView / last thumbnail / placeholders). Styles only change between
 *  docked and expanded, so the WebView is never remounted by the layout switch. */
export function DisplaySurface({ viewer, expanded, onExpand, height = 226, radius = 18, elevated = true, style }: DisplaySurfaceProps) {
  const { theme } = useTheme();
  const viewTag = useRef<number | undefined>(undefined);
  const corner = expanded ? 0 : radius;
  const color = expanded ? theme.bg : theme.fill2;
  useEffect(() => { if (viewer.live) viewer.inject(`screenTheme?.(${JSON.stringify(color)})`); }, [viewer.live, color]);
  useEffect(() => {
    if (!viewer.live) return;
    const tag = viewer.mode === 'bot' ? { name: viewer.botName, bg: theme.blue_t, fg: theme.fg }
      : viewer.mode === 'you' ? { name: 'あなた', bg: theme.inv, fg: theme.invfg } : null;
    viewer.inject(`screenTag?.(${JSON.stringify(tag)})`);
  }, [viewer.live, viewer.mode, viewer.botName, theme]);
  const { source, running, thumb, human, live, lost, off, unavailable, restricted, zoom } = viewer;
  return <View style={[{ height: expanded ? undefined : height, flex: expanded ? 1 : undefined, borderRadius: corner, boxShadow: expanded || !elevated ? undefined : theme.elev }, style]}>
    <View style={{ flex: 1, backgroundColor: color, borderRadius: corner, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      {source && running ? <WebView<object> key={viewer.url} ref={viewer.web} source={source} nestedScrollEnabled javaScriptEnabled originWhitelist={['*']} allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false} javaScriptCanOpenWindowsAutomatically={false} onOpenWindow={() => {}} keyboardDisplayRequiresUserAction={false}
        onLayout={e => { viewTag.current = findNodeHandle(e.currentTarget); }}
        onShouldStartLoadWithRequest={req => req.url === source.baseUrl || req.url === 'about:blank'} containerStyle={StyleSheet.absoluteFill} style={{ backgroundColor: color }}
        onError={() => viewer.onMessage('{"type":"error","reason":"画面を読み込めませんでした。"}')} onMessage={e => viewer.onMessage(e.nativeEvent.data, viewTag.current)} /> : thumb && running && !human ? <Image accessibilityLabel="最後に取得した画面" source={{ uri: thumb }} resizeMode="contain" style={[StyleSheet.absoluteFill, { opacity: lost ? 0.4 : 1 }]} /> : null}
      {!live && !lost && !off && !unavailable && !restricted ? <Spinner size={26} /> : !live ? (off ? <View style={{ alignItems: 'center', gap: 8 }}><MonitorOff size={30} strokeWidth={1.7} color={theme.fg2} /><Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>画面はオフです</Text></View>
        : thumb && !human ? <View style={{ position: 'absolute', left: 10, bottom: 10, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: theme.surface, boxShadow: theme.elev, justifyContent: 'center' }}><Text style={{ fontSize: 13, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>最後に表示した画面</Text></View>
        : <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>画面の表示はありません</Text>) : null}
      {!expanded && zoom > 1 && <Tap accessibilityLabel="ズームをリセット" onPress={() => viewer.inject('screenZoomReset?.()')}
        style={{ position: 'absolute', right: 6, top: 0, height: 44, justifyContent: 'center' }}>
        <View style={{ borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: theme.surface, boxShadow: theme.elev }}>
          <Text style={{ ...fontStyle('500'), fontSize: 13, color: theme.fg }}>リセット</Text>
        </View>
      </Tap>}
      {live && !expanded && onExpand && <Tap accessibilityLabel="全画面で表示" onPress={onExpand} style={{ position: 'absolute', right: 2, bottom: 2, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.surface, boxShadow: theme.elev, alignItems: 'center', justifyContent: 'center' }}><Maximize2 size={15} strokeWidth={2.2} color={theme.fg} /></View>
      </Tap>}
    </View>
  </View>;
}
