// The Bot Screen target of the chat live panel: one persistent viewer/DisplaySurface tree for pill, dock and
// full screen. Hiding never unmounts the surface (the hook pauses RFB with a non-clean close while a human
// lease is held); only leaving the chat (engaged=false) releases the lease like ComputerScreen.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackHandler, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Hand from 'lucide-react-native/icons/hand';
import Keyboard from 'lucide-react-native/icons/keyboard';
import CircleCheck from 'lucide-react-native/icons/circle-check';
import Minimize2 from 'lucide-react-native/icons/minimize-2';
import Minus from 'lucide-react-native/icons/minus';
import Power from 'lucide-react-native/icons/power';
import RotateCw from 'lucide-react-native/icons/rotate-cw';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import { Spinner, StatusDot, TAB_ROW, Tap, useDockFoot, useKeyboardHeight } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { DisplaySurface } from '../computer/DisplaySurface';
import { splitLabel } from '../computer/display-logic';
import { DisplayKeys, Pulse, Tool } from '../computer/display-ui';
import { useDisplayViewer } from '../computer/use-display-viewer';
import { continueAfterRelease, LIVE_DOCK_FOOTER_HEIGHT, LIVE_DOCK_SURFACE_HEIGHT, type LiveView } from './live-panel';

export interface BotLiveSummary {
  /** Bot Screen target can be shown: status known, supported, installed, not restricted, online, not unavailable. */
  available: boolean;
  /** Pill status text ({bot}が操作中 / あなたが操作中); null when the Bot pill should stay hidden. */
  pillText: string | null;
  /** Attention tone for the pill while this viewer holds the human lease. */
  attention: boolean;
  /** Dock renders the you-mode footer row (hand back / finish), adding LIVE_DOCK_FOOTER_HEIGHT below the surface. */
  dockFooter: boolean;
}

export const EMPTY_BOT_SUMMARY: BotLiveSummary = { available: false, pillText: null, attention: false, dockFooter: false };

export function sameBotSummary(a: BotLiveSummary, b: BotLiveSummary) {
  return a.available === b.available && a.pillText === b.pillText && a.attention === b.attention && a.dockFooter === b.dockFooter;
}

export interface BotLivePanelProps {
  profile: string;
  botName: string;
  origin: string | null;
  online: boolean;
  /** Chat navigation-focused: false releases the human lease like ComputerScreen. */
  engaged: boolean;
  /** App lock coverage: pause the stream without releasing the human lease. */
  covered: boolean;
  /** Search or an in-tree overlay/drawer is hiding the chat panel. */
  suppressed: boolean;
  /** Slash completions or the focused composer leave no room for the dock: pause it, keeping its state. */
  dockSuppressed: boolean;
  panelView: LiveView;
  canContinue: boolean;
  onSummary: (summary: BotLiveSummary) => void;
  onExpand: () => void;
  onCollapseFull: () => void;
  onMinimize: () => void;
  onContinue: () => void;
}

function ToolbarTextAction({ label, icon: Icon, busy, onPress }: {
  label: string; icon: React.ComponentType<{ size: number; strokeWidth: number; color: string }>; busy?: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!busy, busy: !!busy }} disabled={busy} onPress={onPress}
    style={{ height: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
    {busy ? <Spinner size={16} color={theme.fg} /> : <Icon size={18} strokeWidth={2.2} color={theme.fg} />}
    <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{label}</Text>
  </Tap>;
}

function DockPill({ label, icon: Icon, busy, disabled, onPress }: {
  label: string; icon: React.ComponentType<{ size: number; strokeWidth: number; color: string }>;
  busy?: boolean; disabled?: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled || busy}
    haptic="light" onPress={onPress} style={{ height: 44, justifyContent: 'center', flexShrink: 0 }}>
    <View style={{ height: 32, borderRadius: 16, paddingHorizontal: 12, flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 5,
      backgroundColor: theme.blue_t, opacity: disabled ? 0.45 : 1 }}>
      {busy ? <Spinner size={13} color={theme.fg} /> : <Icon size={15} strokeWidth={2.2} color={theme.fg} />}
      <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{label}</Text>
    </View>
  </Tap>;
}

function DockFooterButton({ label, primary, busy, disabled, onPress }: {
  label: string; primary?: boolean; busy?: boolean; disabled?: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled || busy}
    haptic="light" onPress={onPress} style={{ flex: 1, minWidth: 0, height: 44, justifyContent: 'center' }}>
    <View style={{ height: 36, borderRadius: 18, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      backgroundColor: primary ? theme.blue_t : theme.fill2, opacity: disabled ? 0.45 : 1 }}>
      {busy ? <Spinner size={14} color={theme.fg} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{label}</Text>
    </View>
  </Tap>;
}

export function BotLivePanel(props: BotLivePanelProps) {
  const {
    profile, botName, origin, online, engaged, covered, suppressed, dockSuppressed, panelView, canContinue,
    onSummary, onExpand, onCollapseFull, onMinimize, onContinue,
  } = props;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const foot = useDockFoot();
  // Same offset as the chat composer: the tab bar is under the surface/toolbar when the keyboard is closed.
  const dockBottom = keyboard || TAB_ROW + foot;
  // visible = engaged && not covered && view !== pill && not suppressed && dock has room.
  // Availability is checked for the visual surface and for the hook's stream plan (visible also requires available).
  const requestedVisible = engaged && !covered && panelView !== 'pill' && !suppressed
    && !(dockSuppressed && panelView === 'dock');
  const viewer = useDisplayViewer({ profile, origin, engaged, visible: requestedVisible });
  const available = !!viewer.statusKnown && !!viewer.status?.supported && !!viewer.status?.installed
    && !viewer.restricted && !viewer.statusFailed && online && !viewer.unavailable;
  const visible = requestedVisible && available;
  const showDock = visible && panelView === 'dock';
  const showFull = visible && panelView === 'full';
  const shown = showDock || showFull;
  const running = !!viewer.status?.running;
  const holding = viewer.holding;
  const you = viewer.mode === 'you' || (holding && !running);
  const pillText = !available ? null : you ? 'あなたが操作中'
    : viewer.mode === 'other-human' ? 'ほかの人が操作中'
    : running ? `${botName}が操作中` : null;
  const attention = available && you;
  // Lease-based (not viewer.live): the footer height stays stable while the stream pauses or reconnects.
  const dockFooter = available && viewer.mode === 'you';

  useLayoutEffect(() => {
    onSummary({ available, pillText, attention, dockFooter });
  }, [available, pillText, attention, dockFooter, onSummary]);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [continuing, setContinuing] = useState(false);
  const finish = async () => {
    if (!canContinue || viewer.busy || continuing) return;
    setContinuing(true);
    try {
      await continueAfterRelease(() => viewer.handBack(), () => { if (mounted.current) onContinue(); });
    } finally {
      if (mounted.current) setContinuing(false);
    }
  };
  const handBack = () => { if (!viewer.busy) void viewer.handBack(); };

  useEffect(() => {
    if (!showFull) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onCollapseFull(); return true; });
    return () => sub.remove();
  }, [showFull, onCollapseFull]);

  const statusMark = viewer.unavailable || viewer.off || (viewer.restricted && viewer.status?.running) ? <StatusDot tone="idle" />
    : viewer.lost ? <WifiOff size={15} strokeWidth={2.2} color={theme.red} />
    : !viewer.live ? <Spinner size={13} />
    : <Pulse><StatusDot tone={you ? 'attention' : 'busy'} /></Pulse>;

  // Compact header text: "ライブ · test2が操作中" -> "test2が操作中", "画面に接続中…" -> "接続中…" (a11y keeps the full label).
  const { head, tail } = splitLabel(viewer.label);
  const compactLabel = (tail ?? head).replace(/^画面に/, '');
  // Header pill only for non-you actions: connecting shows the header spinner, you-mode uses the footer.
  const headerAction = viewer.unavailable || viewer.restricted ? null
    : viewer.off ? <DockPill label="画面を起動" icon={Power} busy={viewer.busy} onPress={() => void viewer.start()} />
    : viewer.lost ? <DockPill label="再接続" icon={RotateCw} busy={viewer.busy} onPress={() => void viewer.reconnect()} />
    : !viewer.live ? null
    : viewer.mode === 'bot' || viewer.mode === 'other-human'
      ? <DockPill label="引き継ぐ" icon={Hand} busy={viewer.busy} disabled={viewer.busy} onPress={() => void viewer.takeOver()} />
      : null;

  const header = (
    <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 2, gap: 4 }}>
      <View pointerEvents="none" style={{ width: 16, alignItems: 'center' }}>{statusMark}</View>
      <Text numberOfLines={1} accessibilityLabel={viewer.label} accessibilityLiveRegion="polite"
        style={{ flex: 1, minWidth: 0, ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{compactLabel}</Text>
      {headerAction}
      <Tool icon={Minus} label="パネルを最小化" onPress={onMinimize} />
    </View>
  );

  const footerRow = dockFooter ? (
    <View style={{ height: LIVE_DOCK_FOOTER_HEIGHT, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      <DockFooterButton primary={!canContinue} label={`${botName}に戻す`} busy={viewer.busy && !continuing} onPress={handBack} />
      {canContinue ? <DockFooterButton primary label="完了して続きを依頼" busy={continuing} disabled={viewer.busy && !continuing}
        onPress={() => void finish()} /> : null}
    </View>
  ) : null;

  const containerStyle: StyleProp<ViewStyle> = showFull
    ? { flex: 1, alignSelf: 'stretch', backgroundColor: theme.bg, opacity: 1 }
    : showDock
      ? { width: '100%', maxWidth: 560, alignSelf: 'center', borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elev, opacity: 1 }
      // Hidden while another target / pill / search owns the panel: never unmount the surface.
      : { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 };
  const innerStyle: StyleProp<ViewStyle> = showFull
    ? { flex: 1, backgroundColor: theme.bg }
    : { borderRadius: 18, overflow: 'hidden', backgroundColor: theme.surface };

  return (
    <View pointerEvents={shown ? 'auto' : 'none'} importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!shown} style={containerStyle}>
      <View style={innerStyle}>
        <View style={showDock ? undefined : { display: 'none' }}>{header}</View>
        <DisplaySurface key="surface" viewer={viewer} expanded={showFull} onExpand={showDock ? onExpand : undefined}
          height={LIVE_DOCK_SURFACE_HEIGHT} radius={0} elevated={false}
          style={showFull ? { marginTop: insets.top, marginBottom: dockBottom } : undefined} />
        {footerRow ? <View style={showDock ? undefined : { display: 'none' }}>{footerRow}</View> : null}
      </View>
      {showFull ? (
        <>
          <View style={{ position: 'absolute', alignSelf: 'center', bottom: keyboard ? keyboard + 56 : dockBottom + 12,
            maxWidth: '100%', paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.surface + 'eb',
            borderRadius: 26, boxShadow: theme.elev2 }}>
            <View accessible accessibilityLabel={viewer.label} style={{ paddingHorizontal: 8 }}>{statusMark}</View>
            {viewer.off ? <ToolbarTextAction label="画面を起動" icon={Power} busy={viewer.busy} onPress={() => void viewer.start()} />
              : viewer.lost ? <ToolbarTextAction label="再接続" icon={RotateCw} busy={viewer.busy} onPress={() => void viewer.reconnect()} />
              : !viewer.live && !viewer.unavailable && !viewer.restricted ? (
                <View style={{ height: 44, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Spinner size={15} />
                  <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>接続しています…</Text>
                </View>
              ) : viewer.mode === 'you' ? (
                <>
                  <Tool icon={Hand} label={`${botName}に戻す`} disabled={viewer.busy || continuing} onPress={handBack} />
                  <Tool icon={Keyboard} label="キーボードを切り替える" onPress={() => viewer.control(true)} />
                  {canContinue ? <Tool icon={CircleCheck} label="完了して続きを依頼" disabled={viewer.busy || continuing}
                    onPress={() => void finish()} /> : null}
                </>
              ) : viewer.mode === 'bot' || viewer.mode === 'other-human' ? (
                <Tool icon={Hand} label="引き継ぐ" disabled={viewer.busy || !viewer.live} onPress={() => void viewer.takeOver()} />
              ) : null}
            {viewer.zoom > 1 ? <Tool icon={RotateCw} label="ズームをリセット" onPress={() => viewer.inject('screenZoomReset?.()')} /> : null}
            <Tool icon={Minimize2} label="全画面表示を終了" onPress={onCollapseFull} />
          </View>
          {viewer.mode === 'you' && keyboard > 0 ? (
            <View style={{ position: 'absolute', left: 0, right: 0, bottom: keyboard, backgroundColor: theme.bg }}>
              <DisplayKeys viewer={viewer} />
            </View>
          ) : null}
        </>
      ) : null}
      {shown && viewer.notice ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: showFull ? 16 : 8, right: showFull ? 16 : 8,
          ...(showFull ? { top: insets.top + 8 } : { bottom: dockFooter ? LIVE_DOCK_FOOTER_HEIGHT + 8 : 8 }), alignItems: 'center' }}>
          <View style={{ maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: theme.surface, boxShadow: theme.elev }}>
            <Text accessibilityLiveRegion="polite" style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{viewer.notice}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

