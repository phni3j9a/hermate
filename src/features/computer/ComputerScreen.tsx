import React, { useEffect, useState } from 'react';
import { useWindowDimensions, BackHandler, ScrollView, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Hand from 'lucide-react-native/icons/hand';
import Keyboard from 'lucide-react-native/icons/keyboard';
import Minimize2 from 'lucide-react-native/icons/minimize-2';
import Power from 'lucide-react-native/icons/power';
import RotateCw from 'lucide-react-native/icons/rotate-cw';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import { Card, ConfirmDialog, FieldNote, HeaderBack, ScreenHeader, Spinner, StatusDot, TextButton, useHeaderPad, useKeyboardHeight } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { TEST_PROFILE } from '../../hermes/transport/client';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { useBot } from '../bots/use-bot';
import { DisplaySurface } from './DisplaySurface';
import { BarButton, DisplayKeys, Pulse, Tool } from './display-ui';
import { displayMountKey, displayOrigin, splitLabel } from './display-logic';
import { useDisplayViewer } from './use-display-viewer';

type Props = RootScreenProps<'Computer'>;

export function ComputerScreen(props: Props) {
  const { origin, devAttach, username, state } = useAuthState();
  // devTicket() validates this exact endpoint; adb reverse preserves Host and port.
  const base = displayOrigin(origin, devAttach);
  return <Viewer key={displayMountKey(props.route.params.profile, base, username, state)} {...props} origin={base} />;
}

function Viewer({ route, navigation, origin }: Props & { origin: string | null }) {
  const { profile } = route.params, bot = useBot(profile);
  const { theme } = useTheme(), top = useHeaderPad(), insets = useSafeAreaInsets();
  const focused = useIsFocused(), keyboard = useKeyboardHeight(), { width } = useWindowDimensions();
  const [barHeight, setBarHeight] = useState(96);
  const viewer = useDisplayViewer({ profile, origin, engaged: focused, visible: true });
  const { expanded } = viewer, { head, tail } = splitLabel(viewer.label);
  useEffect(() => {
    if (!expanded) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { viewer.setExpanded(false); return true; });
    return () => sub.remove();
  }, [expanded]);
  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} scrollEnabled={!expanded} contentContainerStyle={expanded ? { flex: 1, width, paddingTop: insets.top, paddingBottom: keyboard || insets.bottom } : { paddingTop: top, paddingHorizontal: 16, gap: 12, paddingBottom: barHeight + 12 }}>
      <View style={{ display: expanded ? 'none' : 'flex', minHeight: 28, marginBottom: -6, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {viewer.unavailable || viewer.off || (viewer.restricted && viewer.running) ? <StatusDot tone="idle" /> : viewer.lost ? <WifiOff size={16} strokeWidth={2.2} color={theme.red} /> : !viewer.live ? <Spinner size={14} /> : <Pulse><StatusDot tone="busy" /></Pulse>}
        <Text accessibilityLiveRegion="polite" accessibilityLabel={viewer.label} style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: theme.fg, ...fontStyle('600') }}>{head}{tail ? <Text style={{ ...fontStyle('400'), color: theme.fg2 }}>{` · ${tail}`}</Text> : null}</Text>
      </View>
      <DisplaySurface viewer={viewer} expanded={expanded} onExpand={() => viewer.setExpanded(true)} />
      <Card style={{ display: expanded ? 'none' : 'flex', marginTop: 4 }}><View style={{ paddingVertical: 14, paddingHorizontal: 16, gap: 4 }}><Text style={{ color: theme.fg, fontSize: 16, ...fontStyle('600'), lineHeight: 22 }}>{viewer.title}</Text><Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle(), ...TABULAR_NUMS, color: theme.fg2 }}>{viewer.detail}</Text></View></Card>
      {!expanded && viewer.running && !viewer.human && !viewer.restricted && <TextButton icon="power" label="画面を停止" onPress={() => viewer.setConfirm(true)} />}
      {viewer.restricted && <FieldNote>{`テスト中は ${TEST_PROFILE} でのみライブ接続・起動・操作ができます。`}</FieldNote>}
      {!!viewer.notice && <FieldNote alert>{viewer.notice}</FieldNote>}
    </ScrollView>
    <View onLayout={e => { if (!expanded) setBarHeight(e.nativeEvent.layout.height); }} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundImage: `linear-gradient(${theme.bg0}, ${theme.bg} 16px)`, display: expanded ? 'none' : 'flex', paddingHorizontal: 16, paddingBottom: insets.bottom + 16, paddingTop: 14, gap: 8, flexDirection: 'row', alignItems: 'center' }}>
      {(viewer.live || viewer.restricted) && <BarButton label={viewer.mode === 'you' ? 'キーボード' : '会話を見る'} icon={viewer.mode === 'you' ? Keyboard : undefined} onPress={() => viewer.mode === 'you' ? viewer.control(true) : navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'agents', { screen: 'BotChat', params: { profile } }))} />}
      {!viewer.restricted && !viewer.unavailable && <BarButton primary style={{ flex: 1.6 }} busy={viewer.busy} disabled={!viewer.off && !viewer.lost && !viewer.live} icon={viewer.off ? Power : viewer.lost ? RotateCw : !viewer.live || viewer.mode === 'you' ? undefined : Hand} label={viewer.off ? '画面を起動' : viewer.lost ? '再接続' : !viewer.live ? '接続しています…' : viewer.mode === 'you' ? `${bot.name}に戻す` : '引き継ぐ'} onPress={viewer.primaryAction} />}
    </View>
    {expanded && <View style={{ position: 'absolute', alignSelf: 'center', bottom: keyboard ? keyboard + 56 : insets.bottom + 12, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.surface + 'eb', borderRadius: 26, boxShadow: theme.elev2 }}>
      <View accessible accessibilityLabel={viewer.label} style={{ paddingHorizontal: 8 }}>{viewer.live ? <Pulse><StatusDot tone="busy" /></Pulse> : <StatusDot tone="idle" />}</View>
      <Tool icon={Hand} label={viewer.mode === 'you' ? `${bot.name}に戻す` : '引き継ぐ'} disabled={viewer.busy || !viewer.live} onPress={viewer.primaryAction} />
      {viewer.mode === 'you' && <Tool icon={Keyboard} label="キーボードを切り替える" onPress={() => viewer.control(true)} />}
      {viewer.zoom > 1 && <Tool icon={RotateCw} label="ズームをリセット" onPress={() => viewer.inject('screenZoomReset?.()')} />}
      <Tool icon={Minimize2} label="全画面表示を終了" onPress={() => viewer.setExpanded(false)} />
    </View>}
    {viewer.mode === 'you' && keyboard > 0 && <View style={{ position: 'absolute', left: 0, right: 0, bottom: keyboard, backgroundColor: theme.bg }}>
      <DisplayKeys viewer={viewer} />
    </View>}
    {!expanded && <ScreenHeader left={<HeaderBack label="Agent の詳細に戻る" onPress={() => navigation.goBack()} />} center={<View style={{ flex: 1, height: 44, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' }}><BotAvatar row={bot.row} meta={bot.meta} size={34} box={26} /><Text numberOfLines={1} accessibilityRole="header" style={{ flexShrink: 1, fontSize: 17, ...fontStyle('600'), color: theme.fg }}>{bot.name}の画面</Text></View>} />}
    <ConfirmDialog visible={viewer.confirm} title="画面を停止しますか？" body="デスクトップで実行中の作業は終了します。" confirmIcon="power" confirmLabel="画面を停止" onCancel={() => viewer.setConfirm(false)} onConfirm={() => { viewer.setConfirm(false); void viewer.stop(); }} />
  </View>;
}
