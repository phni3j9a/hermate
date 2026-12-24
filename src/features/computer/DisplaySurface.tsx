import React, { useEffect, useRef } from 'react';
import { findNodeHandle, Image, StyleSheet, Text, View } from 'react-native';
import WebView from 'react-native-webview';
import MonitorOff from 'lucide-react-native/icons/monitor-off';
import { Spinner } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import type { DisplayViewer } from './use-display-viewer';

/** Keep the RFB surface mounted when the parent frame switches between PIP and full screen. */
export function DisplaySurface({ viewer }: { viewer: DisplayViewer }) {
  const { theme } = useTheme();
  const viewTag = useRef<number | undefined>(undefined);
  const color = theme.fill2;
  useEffect(() => { if (viewer.live) viewer.inject(`screenTheme?.(${JSON.stringify(color)})`); }, [viewer.live, color]);
  useEffect(() => {
    if (!viewer.live) return;
    const tag = viewer.mode === 'bot' ? { name: viewer.botName, bg: theme.blue_t, fg: theme.fg }
      : viewer.mode === 'you' ? { name: 'あなた', bg: theme.inv, fg: theme.invfg } : null;
    viewer.inject(`screenTag?.(${JSON.stringify(tag)})`);
  }, [viewer.live, viewer.mode, viewer.botName, theme]);
  const { source, running, thumb, human, live, lost, off, unavailable, restricted } = viewer;
  // Keep the WebView while a disconnected last frame is held; source is cleared on retry/stop.
  const frame = source && running && (!lost || !human || viewer.holding);
  const image = !!(thumb && running && !human && !off && !unavailable && !restricted);
  const visual = frame || image;
  return <View style={{ flex: 1, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
    {frame ? <WebView<object> key={viewer.url} ref={viewer.web} source={source} nestedScrollEnabled javaScriptEnabled originWhitelist={['*']} allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false} javaScriptCanOpenWindowsAutomatically={false} onOpenWindow={() => {}} keyboardDisplayRequiresUserAction={false}
      onLayout={e => { viewTag.current = findNodeHandle(e.currentTarget); }}
      onShouldStartLoadWithRequest={req => req.url === source.baseUrl || req.url === 'about:blank'} containerStyle={StyleSheet.absoluteFill} style={{ backgroundColor: color, opacity: lost ? 0.5 : 1 }}
      onError={() => viewer.onMessage('{"type":"error","reason":"画面を読み込めませんでした。"}')} onMessage={e => viewer.onMessage(e.nativeEvent.data, viewTag.current)} /> : image ? <Image accessibilityLabel="最後に取得した画面" source={{ uri: thumb }} resizeMode="contain" style={[StyleSheet.absoluteFill, { opacity: lost ? 0.4 : 1 }]} /> : null}
    {!visual && !off && !unavailable && !restricted && !lost ? <Spinner size={26} /> : null}
    {!visual && off ? <View style={{ alignItems: 'center', gap: 8 }}><MonitorOff size={30} strokeWidth={1.7} color={theme.fg2} /><Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>画面はオフです</Text></View> : null}
    {!visual && !off && unavailable ? <View style={{ alignItems: 'center', gap: 8 }}><MonitorOff size={30} strokeWidth={1.7} color={theme.fg2} /><Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>画面を利用できません</Text></View> : null}
    {!visual && !off && !unavailable && restricted ? <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>テストモードでは表示できません</Text> : null}
    {!visual && !off && !unavailable && !restricted && lost ? <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>画面の表示はありません</Text> : null}
    {lost && visual ? <View pointerEvents="none" style={{ position: 'absolute', left: 10, bottom: 10, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: theme.surface, boxShadow: theme.elev, justifyContent: 'center' }}>
      <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>最後に取得した画面です</Text>
    </View> : null}
    {!frame && !lost && !live && image ? <View pointerEvents="none" style={{ position: 'absolute', left: 10, bottom: 10, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: theme.surface, boxShadow: theme.elev, justifyContent: 'center' }}>
      <Text style={{ fontSize: 13, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>最後に表示した画面</Text>
    </View> : null}
  </View>;
}
