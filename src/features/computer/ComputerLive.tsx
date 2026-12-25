// Shared Computer Use UI: the same framed full-screen surface, header/menu, watching panel and manual controls for
// the standalone Computer screen and the chat's live panel. The chat targets keep one <DisplaySurface> at a stable
// tree path (root > body > frame > surface) while switching between the compact paper PIP and full screen, so the
// RFB WebView and lease survive the transition.
import React, { useState } from 'react';
import { Keyboard, ScrollView, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import Hand from 'lucide-react-native/icons/hand';
import KeyboardIcon from 'lucide-react-native/icons/keyboard';
import Maximize2 from 'lucide-react-native/icons/maximize-2';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import Minus from 'lucide-react-native/icons/minus';
import Power from 'lucide-react-native/icons/power';
import RotateCw from 'lucide-react-native/icons/rotate-cw';
import Touchpad from 'lucide-react-native/icons/touchpad';
import TouchpadOff from 'lucide-react-native/icons/touchpad-off';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import ZoomIn from 'lucide-react-native/icons/zoom-in';
import ZoomOut from 'lucide-react-native/icons/zoom-out';
import { ConfirmDialog, FloatingPopover, HeaderCircleButton, Spinner, StatusDot, Tap } from '../../components';
import { TEST_PROFILE } from '../../hermes/transport/client';
import { agentSurface, fontStyle, useTheme } from '../../theme';
import { agentFaceColor } from '../bots/avatar-draft';
import { BotAvatar } from '../bots/BotAvatar';
import { useBot } from '../bots/use-bot';
import { PIP_HEIGHT } from '../live/live-panel';
import { DisplayKeys, Pulse, Tool } from './display-ui';
import { DisplaySurface } from './DisplaySurface';
import { Trackpad } from './Trackpad';
import { displayStatusLine } from './display-logic';
import type { RecentOperation } from './live-operations';
import type { DisplayViewer } from './use-display-viewer';

type IconComponent = React.ComponentType<{ size: number; strokeWidth?: number; color: string }>;

export interface ComputerLiveProps {
  viewer: DisplayViewer;
  profile: string;
  botName: string;
  /** `hidden`: keep the tree mounted off-screen; `dock`: paper PIP; `full`: framed full-screen UI. */
  mode: 'hidden' | 'dock' | 'full';
  /** Full-screen exit / back. */
  onExitFull?: () => void;
  backLabel?: string;
  /** PIP → full screen. */
  onExpand?: () => void;
  /** PIP minimize → chat pill. */
  onMinimize?: () => void;
  /** Header menu and watching panel "会話を見る". */
  onOpenChat?: () => void;
  /** Whether the finish-and-continue action is available (chat: canContinue; standalone: true). */
  canFinish?: boolean;
  finishing?: boolean;
  onFinish?: () => void;
  /** Physical keyboard height from useKeyboardHeight (0 when closed). */
  keyboard: number;
  /** Bottom inset when the IME is closed (chat: tab bar; standalone: safe area). */
  bottomInset: number;
}

interface MenuAnchor { x: number; y: number; width: number; height: number }

function ActionButton({ label, accessibilityLabel, icon: Icon, primary, disabled, busy, onPress, style, height = 44 }: {
  label: string; accessibilityLabel?: string; icon?: IconComponent; primary?: boolean;
  disabled?: boolean; busy?: boolean; onPress: () => void; style?: StyleProp<ViewStyle>; height?: number;
}) {
  const { theme } = useTheme();
  const off = !!(disabled || busy);
  const fg = primary ? (disabled ? theme.fg2 : theme.invfg) : theme.fg;
  return <Tap accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: off, busy: !!busy }} disabled={off} haptic="light" onPress={onPress}
    style={[{ height, borderRadius: height / 2, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      backgroundColor: primary ? (disabled ? theme.fill : theme.inv) : theme.fill2, opacity: disabled ? 0.55 : 1 }, style]}>
    {busy ? <Spinner size={16} color={fg} /> : Icon ? <Icon size={17} strokeWidth={2.1} color={fg} /> : null}
    <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: fg }}>{label}</Text>
  </Tap>;
}

function StripButton({ label, accessibilityLabel, selected, icon: Icon, busy, disabled, onPress }: {
  label: string; accessibilityLabel?: string; selected?: boolean; icon: IconComponent;
  busy?: boolean; disabled?: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  const off = !!(disabled || busy);
  const fg = selected ? theme.invfg : theme.fg;
  return <Tap accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ selected: !!selected, disabled: off, busy: !!busy }} disabled={off} haptic="selection" onPress={onPress}
    style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 22, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
      backgroundColor: selected ? theme.inv : theme.surface, boxShadow: selected ? undefined : theme.elevSoft, opacity: disabled ? 0.55 : 1 }}>
    {busy ? <Spinner size={14} color={fg} /> : <Icon size={17} strokeWidth={2.1} color={fg} />}
    <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: fg }}>{label}</Text>
  </Tap>;
}

function MenuRow({ label, icon: Icon, onPress, disabled, busy, danger }: {
  label: string; icon: IconComponent; onPress: () => void; disabled?: boolean; busy?: boolean; danger?: boolean;
}) {
  const { theme } = useTheme();
  const color = disabled ? theme.fg2 : danger ? theme.warn : theme.fg;
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }} disabled={!!(disabled || busy)} onPress={onPress}
    style={{ minHeight: 48, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: disabled ? 0.55 : 1 }}>
    {busy ? <Spinner size={18} color={color} /> : <Icon size={19} strokeWidth={2} color={color} />}
    <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color }}>{label}</Text>
  </Tap>;
}

function FullHeader({ viewer, profile, botName, backLabel, onBack, onOpenChat, keyboard }: {
  viewer: DisplayViewer; profile: string; botName: string; backLabel: string; onBack: () => void; onOpenChat?: () => void; keyboard: number;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const bot = useBot(profile);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<MenuAnchor>();
  const more = React.useRef<React.ComponentRef<typeof View>>(null);
  const status = displayStatusLine({ botName, status: viewer.status, mode: viewer.mode, live: viewer.live, lost: viewer.lost, restricted: viewer.restricted });
  const typing = viewer.live && viewer.mode === 'you' && keyboard > 0;
  const canKeyboard = viewer.live && !viewer.lost && !viewer.off && !viewer.unavailable && !viewer.restricted;
  const canReconnect = viewer.running && !viewer.restricted && !viewer.unavailable && !viewer.off;
  const canStop = viewer.running && !viewer.human && !viewer.restricted && !viewer.unavailable;
  const toggleMenu = () => {
    if (open) { setOpen(false); return; }
    more.current?.measureInWindow((x, y, width, height) => { setAnchor({ x, y, width, height }); setOpen(true); });
  };
  const pressKeyboard = () => {
    setOpen(false);
    if (typing) { viewer.control(false); Keyboard.dismiss(); }
    else void viewer.openKeyboard();
  };
  return <>
    <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 12, height: insets.top + 56, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <HeaderCircleButton icon="arrow-left" label={backLabel} onPress={onBack} />
      <View pointerEvents="none" style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
        <View accessible accessibilityLabel={viewer.label} style={{ maxWidth: '100%', height: 44, paddingLeft: 5, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elevSoft, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <BotAvatar row={bot.row} meta={bot.meta} size={34} box={30} />
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{status}</Text>
        </View>
      </View>
      <View ref={more} collapsable={false}>
        <Tap accessibilityLabel="画面のメニュー" accessibilityState={{ expanded: open }} haptic="light" onPress={toggleMenu}
          style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elevSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Ellipsis size={22} strokeWidth={2.2} color={theme.fg} />
        </Tap>
      </View>
    </View>
    <FloatingPopover visible={open} onClose={() => setOpen(false)} anchor={anchor} align="right" width={248} accessibilityLabel="画面のメニュー">
      <View style={{ padding: 6 }}>
        <MenuRow icon={KeyboardIcon} label="キーボード" disabled={!canKeyboard} busy={viewer.busy && canKeyboard} onPress={pressKeyboard} />
        <MenuRow icon={MessageCircle} label="会話を見る" onPress={() => { setOpen(false); onOpenChat?.(); }} />
        <MenuRow icon={RotateCw} label="再接続" disabled={!canReconnect} busy={viewer.busy && canReconnect} onPress={() => { setOpen(false); void viewer.reconnect(); }} />
        <MenuRow icon={Power} label="画面を停止" danger disabled={!canStop} busy={viewer.busy && canStop} onPress={() => { setOpen(false); viewer.setConfirm(true); }} />
      </View>
    </FloatingPopover>
    <ConfirmDialog visible={viewer.confirm} title="画面を停止しますか？" body="デスクトップで実行中の作業は終了します。" confirmIcon="power" confirmLabel="画面を停止"
      onCancel={() => viewer.setConfirm(false)} onConfirm={() => { viewer.setConfirm(false); void viewer.stop(); }} />
  </>;
}

function DockSide({ viewer, botName, onExpand, onMinimize }: {
  viewer: DisplayViewer; botName: string; onExpand?: () => void; onMinimize?: () => void;
}) {
  const { theme } = useTheme();
  const you = viewer.mode === 'you';
  const status = displayStatusLine({ botName, status: viewer.status, mode: viewer.mode, live: viewer.live, lost: viewer.lost, restricted: viewer.restricted });
  const subline = viewer.lost || (viewer.off ? '画面は起動していません' : viewer.recent[0]?.text ?? viewer.title);
  const mark = viewer.unavailable || viewer.off || (viewer.restricted && viewer.status?.running) ? <StatusDot tone="idle" />
    : viewer.lost ? <WifiOff size={15} strokeWidth={2.2} color={theme.red} />
    : !viewer.live ? <Spinner size={13} />
    : <Pulse><StatusDot tone={you ? 'attention' : 'busy'} /></Pulse>;
  const takeOverAndExpand = async () => {
    if (await viewer.takeOver()) onExpand?.();
  };
  let quick: { label: string; onPress: () => void; primary?: boolean; busy?: boolean; disabled?: boolean } | null = null;
  if (viewer.off) {
    if (!viewer.restricted) quick = { label: '画面を起動', onPress: () => { void viewer.start(); }, busy: viewer.busy, primary: true };
  } else if (viewer.unavailable || viewer.restricted) {
    quick = null;
  } else if (viewer.holding) {
    // An interrupted RFB connection does not necessarily release the lease.
    quick = { label: '戻す', onPress: () => { void viewer.handBack(); }, busy: viewer.busy };
  } else if (viewer.lost) {
    quick = { label: '再接続', onPress: () => { void viewer.reconnect(); }, busy: viewer.busy, primary: true };
  } else if (viewer.mode === 'bot' || viewer.mode === 'other-human') {
    quick = { label: '引き継ぐ', onPress: () => { void takeOverAndExpand(); }, primary: true, busy: viewer.busy, disabled: !viewer.live || viewer.busy };
  }
  return <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', gap: 2 }}>
    <View style={{ minWidth: 0, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
        <View pointerEvents="none" style={{ width: 16, alignItems: 'center' }}>{mark}</View>
        <Text accessibilityLabel={`${status}、${botName}`} accessibilityLiveRegion="polite" numberOfLines={1} style={{ flex: 1, minWidth: 0, ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{status}</Text>
      </View>
      <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{subline}</Text>
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: -4 }}>
      {quick && <ActionButton {...quick} style={{ flexShrink: 1, paddingHorizontal: 6 }} />}
      <Tool icon={Maximize2} label="全画面で見る" onPress={() => onExpand?.()} />
      <Tool icon={Minus} label="小さくする" onPress={() => onMinimize?.()} />
    </View>
  </View>;
}

function RecentOperations({ recent }: { recent: RecentOperation[] }) {
  const { theme } = useTheme();
  if (!recent.length) return null;
  return <View style={{ gap: 3 }}>
    <Text style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>これまでの操作</Text>
    <ScrollView style={{ maxHeight: 78 }} nestedScrollEnabled showsVerticalScrollIndicator={false} accessibilityLabel="これまでの操作">
      {recent.map((op, i) => <View key={`${op.key}:${op.at}:${i}`} style={{ paddingVertical: 6, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: theme.line }}>
        <Text numberOfLines={2} style={{ ...fontStyle(i === 0 ? '600' : '400'), fontSize: 13, lineHeight: 19, color: i === 0 ? theme.fg : theme.fg2 }}>{op.text}</Text>
      </View>)}
    </ScrollView>
  </View>;
}

function StatePanel({ viewer, botName, onOpenChat, recent }: {
  viewer: DisplayViewer; botName: string; onOpenChat?: () => void; recent: RecentOperation[];
}) {
  const { theme } = useTheme();
  let title: string;
  let body = '';
  let actions: React.ReactNode = null;
  let showRecent = false;
  if (viewer.restricted) {
    title = 'テストモード';
    body = `テスト中は ${TEST_PROFILE} でのみライブ接続・起動・操作ができます。`;
  } else if (viewer.unavailable) {
    title = 'コンピューターを利用できません';
    body = viewer.detail || 'この環境には対応していません。';
  } else if (viewer.off) {
    title = `${botName}の画面は起動していません`;
    body = '起動すると、開いているアプリやファイルをここで見て、代わりに操作できます。';
    actions = <ActionButton height={52} primary label="画面を起動" icon={Power} busy={viewer.busy} onPress={() => { void viewer.start(); }} style={{ flex: 1 }} />;
  } else if (viewer.lost) {
    title = '接続が切れています';
    body = viewer.lost || 'もう一度つなぐと続きを見られます。';
    actions = <>
      {viewer.holding && <ActionButton height={52} label={`${botName}に戻す`} disabled={viewer.busy} onPress={() => { void viewer.handBack(); }} style={{ flex: 1 }} />}
      <ActionButton height={52} primary label="再接続" icon={RotateCw} busy={viewer.busy} onPress={() => { void viewer.reconnect(); }} style={{ flex: 1 }} />
    </>;
  } else if (!viewer.live) {
    title = '接続しています…';
  } else if (viewer.mode === 'bot' || viewer.mode === 'other-human') {
    title = viewer.mode === 'bot' ? `${botName}が操作中` : 'ほかの人が操作中';
    body = viewer.mode === 'bot' ? `いつでも操作を引き継げます。引き継ぎ中、${botName}は待機します。` : '操作を引き継ぐと、画面に入力できます。';
    showRecent = true;
    actions = <>
      {onOpenChat ? <ActionButton height={52} label="会話を見る" icon={MessageCircle} onPress={onOpenChat} style={{ flex: 1 }} /> : null}
      <ActionButton height={52} primary label="引き継ぐ" icon={Hand} busy={viewer.busy} disabled={viewer.busy} onPress={() => { void viewer.takeOver(); }} style={{ flex: 1.15 }} />
    </>;
  } else {
    title = displayStatusLine({ botName, status: viewer.status, mode: viewer.mode, live: viewer.live, lost: viewer.lost, restricted: viewer.restricted });
  }
  return <View style={{ borderRadius: 24, backgroundColor: theme.surface, paddingHorizontal: 14, paddingVertical: 12, gap: 8, boxShadow: theme.elev }}>
    <View style={{ gap: 2 }}>
      <Text accessibilityLiveRegion="polite" numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg }}>{title}</Text>
      {body ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{body}</Text> : null}
    </View>
    {showRecent ? <RecentOperations recent={recent} /> : null}
    {actions ? <View style={{ flexDirection: 'row', gap: 8 }}>{actions}</View> : null}
  </View>;
}

function ManualPanel({ viewer, botName, typing, canFinish, finishing, onFinish }: {
  viewer: DisplayViewer; botName: string; typing: boolean; canFinish?: boolean; finishing?: boolean; onFinish?: () => void;
}) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const [pad, setPad] = useState(true);
  const padHeight = Math.max(118, Math.min(176, Math.round(height * 0.21)));
  const zoomed = viewer.zoom > 1;
  const showFinish = !!(canFinish && onFinish);
  const closeKeyboard = () => { if (typing) { viewer.control(false); Keyboard.dismiss(); } };
  return <>
    {typing ? <View style={{ height: 44 }}><DisplayKeys viewer={viewer} /></View>
      : pad ? <Trackpad viewer={viewer} height={padHeight} /> : <View style={{ minHeight: 44 }} />}
    <View style={{ flexDirection: 'row', gap: 6 }}>
      <StripButton icon={pad && !typing ? TouchpadOff : Touchpad} label="パッド" selected={pad && !typing} accessibilityLabel={pad && !typing ? 'トラックパッドを隠す' : 'トラックパッドを表示'}
        onPress={() => { if (typing) { closeKeyboard(); setPad(true); } else setPad(value => !value); }} />
      <StripButton icon={KeyboardIcon} label="キーボード" selected={typing} accessibilityLabel={typing ? 'キーボードを閉じる' : 'キーボードを開く'} busy={viewer.busy && !typing}
        onPress={() => { if (typing) { viewer.control(false); Keyboard.dismiss(); } else void viewer.openKeyboard(); }} />
      <StripButton icon={zoomed ? ZoomOut : ZoomIn} label={zoomed ? 'ズームを戻す' : 'ズーム'} selected={zoomed} accessibilityLabel={zoomed ? 'ズームを元に戻す' : '2倍にズーム'} onPress={viewer.toggleZoom} />
    </View>
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <ActionButton height={52} primary={!showFinish} label={`${botName}に戻す`} accessibilityLabel={`${botName}に戻す`}
        disabled={viewer.busy || !!finishing} busy={viewer.busy && !finishing} onPress={() => { closeKeyboard(); void viewer.handBack(); }} style={{ flex: 1, minWidth: 0 }} />
      {showFinish ? <ActionButton height={52} primary label="完了して続きを依頼"
        disabled={viewer.busy || !!finishing} busy={!!finishing} onPress={() => { closeKeyboard(); onFinish!(); }} style={{ flex: 1.15, minWidth: 0 }} /> : null}
    </View>
  </>;
}

export function ComputerLive({
  viewer, profile, botName, mode, onExitFull, backLabel = '戻る', onExpand, onMinimize, onOpenChat,
  canFinish, finishing, onFinish, keyboard, bottomInset,
}: ComputerLiveProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const bot = useBot(profile);
  const color = agentFaceColor(bot.meta.color, bot.face);
  const pageBg = agentSurface(color, theme);
  const full = mode === 'full';
  const dock = mode === 'dock';
  const shown = full || dock;
  const manual = viewer.live && viewer.mode === 'you';
  const typing = manual && keyboard > 0;
  const previewWidth = Math.max(80, Math.min(148, win.width - insets.left - insets.right - 216));
  const previewHeight = Math.max(65, Math.round(previewWidth * 10 / 16));
  const exitFull = () => {
    if (typing) { viewer.control(false); Keyboard.dismiss(); }
    onExitFull?.();
  };
  const rootStyle: StyleProp<ViewStyle> = full
    ? { flex: 1, alignSelf: 'stretch', backgroundColor: pageBg, opacity: 1, overflow: 'hidden' }
    : dock
      ? { width: '100%', maxWidth: 560, alignSelf: 'center', height: PIP_HEIGHT, justifyContent: 'center', padding: 8, borderRadius: 24, backgroundColor: theme.surface, boxShadow: theme.elev, opacity: 1 }
      : { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 };
  const bodyStyle: StyleProp<ViewStyle> = full
    ? { flex: 1, minHeight: 0, paddingHorizontal: 12, paddingTop: 4, paddingBottom: 8 }
    : { minWidth: 0, flexDirection: 'row', gap: 12 };
  const frameStyle: StyleProp<ViewStyle> = full
    ? { flex: 1, maxHeight: Math.min(560, (win.width - 24) * 0.75), marginVertical: 'auto', minHeight: 0, borderRadius: 22, overflow: 'hidden', backgroundColor: theme.fill2, boxShadow: theme.elevSoft }
    : { width: previewWidth, height: previewHeight, alignSelf: 'center', borderRadius: 16, overflow: 'hidden', backgroundColor: theme.fill2 };
  return <View pointerEvents={shown ? 'auto' : 'none'} importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
    accessibilityElementsHidden={!shown} style={rootStyle}>
    {full ? <FullHeader viewer={viewer} profile={profile} botName={botName} backLabel={backLabel} onBack={exitFull} onOpenChat={onOpenChat} keyboard={keyboard} /> : null}
    <View style={bodyStyle}>
      <View pointerEvents={dock || !!viewer.lost ? 'none' : 'auto'} importantForAccessibility={dock ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={dock} style={frameStyle}>
        <DisplaySurface viewer={viewer} />
        {full && viewer.live && !manual && <Tap accessibilityLabel={viewer.zoom > 1 ? 'ズームを元に戻す' : '2倍にズーム'}
          onPress={viewer.toggleZoom} style={{ position: 'absolute', right: 6, bottom: 6, width: 44, height: 44, borderRadius: 22,
            alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surface, boxShadow: theme.elev }}>
          {viewer.zoom > 1 ? <ZoomOut size={20} color={theme.fg} /> : <ZoomIn size={20} color={theme.fg} />}
        </Tap>}
      </View>
      {dock ? <DockSide viewer={viewer} botName={botName} onExpand={onExpand} onMinimize={onMinimize} /> : null}
    </View>
    {full ? (
      <View style={{ paddingHorizontal: 12, paddingBottom: (keyboard > 0 ? keyboard : bottomInset) + (typing ? 4 : 10), gap: 8 }}>
        {manual ? <ManualPanel viewer={viewer} botName={botName} typing={typing} canFinish={canFinish} finishing={finishing} onFinish={onFinish} />
          : <StatePanel viewer={viewer} botName={botName} onOpenChat={onOpenChat} recent={viewer.recent} />}
      </View>
    ) : null}
    {shown && viewer.notice ? (
      <View pointerEvents="none" style={{ position: 'absolute', left: full ? 16 : 8, right: full ? 16 : 8,
        top: full ? insets.top + 62 : undefined, bottom: full ? undefined : 8, alignItems: 'center' }}>
        <View style={{ maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: theme.surface, boxShadow: theme.elev }}>
          <Text accessibilityLiveRegion="polite" style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{viewer.notice}</Text>
        </View>
      </View>
    ) : null}
  </View>;
}
