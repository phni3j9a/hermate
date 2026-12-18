import { Check, ChevronLeft, ChevronRight, CircleAlert, Download, Globe, Info, Lock, RotateCw, Square, X } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Keyboard, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BottomSheet, EmptyState, FloatingPopover, type FloatingPopoverProps, HEADER_GAP, HeaderCircleButton,
  PressableRow, PrimaryButton, StatusDot, TAB_ROW, Tap, useDockFoot, useReducedMotion } from '../../components';
import { tabBarGeometry } from '../../navigation/hub-layout';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { PopRow, RoundRow } from '../chat/parts';
import { downloadBlocked, pageTitle } from './navigation';
import { pillStatus, siteInitial } from './presentation';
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

/** Chat header button for a session that has an in-app browser tab: opens the fullscreen browser directly.
 *  The small dot shows long-running preview state (paused / acting / error / loading). */
export function BrowserHeaderButton({ sessionId, state }: { sessionId: string; state: BrowserSnapshot }) {
  const { theme } = useTheme();
  const tab = state.tabs.find(t => t.id === state.activeTabBySession.get(sessionId));
  if (!tab) return null;
  const paused = state.actPaused.has(sessionId), acting = state.acting.has(sessionId);
  const status = pillStatus(state, tab);
  const label = ['ブラウザを開く', status, pageTitle(tab)].filter(Boolean).join('、');
  const dot = paused || acting ? <ActDot paused={paused} />
    : tab.error ? <StatusDot tone="error" /> : tab.loading ? <StatusDot tone="busy" /> : null;
  return (
    <View style={{ position: 'relative' }}>
      <HeaderCircleButton icon="globe" label={label} iconSize={19} onPress={() => { Keyboard.dismiss(); browserStore.show(sessionId); }}
        accessibilityState={{ busy: tab.loading || acting }} />
      {dot ? <View pointerEvents="none" style={{ position: 'absolute', top: 4, right: 4, width: 11, height: 11, borderRadius: 5.5,
        backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center' }}>{dot}</View> : null}
    </View>
  );
}

export function BrowserHeader({ tab, visible, progress, minimize, copy, openExternal, confirmClear, clearDisabled }: {
  tab: BrowserTab; visible: boolean; progress: number; minimize: () => void; copy: () => void;
  openExternal: () => void; confirmClear: () => void; clearDisabled: boolean;
}) {
  const { theme } = useTheme(), { fontScale } = useWindowDimensions();
  const button = useRef<React.ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = useState<FloatingPopoverProps['anchor']>();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { if (!visible) setMenuOpen(false); }, [visible]);
  function openMenu() {
    button.current?.measureInWindow((x, y, width, height) => {
      const state = browserStore.getSnapshot();
      if (state.shownSessionId !== tab.sessionId || state.activeTabBySession.get(tab.sessionId) !== tab.id) return;
      setAnchor({ x, y, width, height });
      setMenuOpen(true);
    });
  }
  function choose(action: () => void) {
    setMenuOpen(false);
    action();
  }
  const { host, protocol } = new URL(tab.url), title = pageTitle(tab);
  const Icon = protocol === 'https:' ? Lock : Globe;
  const single = title === host || fontScale > 1.15;
  return <View style={{ height: HEADER_GAP, flexShrink: 0, paddingTop: 6, paddingBottom: 12, paddingHorizontal: 12,
    flexDirection: 'row', gap: 8, backgroundColor: theme.bg }}>
    <HeaderCircleButton accessible={visible} focusable={visible} icon="chevron-down" label="チャットに戻る" onPress={minimize} />
    <Tap accessible={visible} focusable={visible} onPress={copy} accessibilityLabel={`URL をコピー、${title === host ? host : `${title}、${host}`}`}
      style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <View style={{ flex: 1, borderRadius: 22, overflow: 'hidden', paddingHorizontal: 14, paddingBottom: 2,
        flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon size={16} color={theme.fg2} />
        <View style={{ flex: 1, minWidth: 0 }}>
          {!single && <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{title}</Text>}
          <Text numberOfLines={1} ellipsizeMode="middle" style={single
            ? { ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }
            : { ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{host}</Text>
        </View>
        {tab.loading && <View pointerEvents="none" style={{ position: 'absolute', left: 22, right: 22, bottom: 0, height: 2,
          borderRadius: 1, backgroundColor: theme.blue_t }}>
          <View style={{ height: 2, borderRadius: 1, width: `${progress * 100}%`, backgroundColor: theme.blue }} />
        </View>}
      </View>
    </Tap>
    <View ref={button} collapsable={false}>
      <HeaderCircleButton accessible={visible} focusable={visible} icon="ellipsis" label="メニュー" onPress={openMenu} accessibilityState={{ expanded: menuOpen }} />
    </View>
    {visible && <FloatingPopover visible={menuOpen} anchor={anchor} onClose={() => setMenuOpen(false)}
      align="right" width={272} accessibilityLabel="ブラウザメニュー">
      <ScrollView contentContainerStyle={{ padding: 6 }} keyboardShouldPersistTaps="handled">
        <PopRow multiline icon="copy" label="URL をコピー" onPress={() => choose(copy)} />
        <PopRow multiline icon="external-link" label="外部ブラウザで開く" onPress={() => choose(openExternal)} />
        <PopRow multiline icon="x" label="このタブを閉じる" onPress={() => choose(() => browserStore.closeTab(tab.id))} />
        <View style={{ height: 1, backgroundColor: theme.line, marginHorizontal: 12, marginVertical: 6 }} />
        <RoundRow radius={16} disabled={clearDisabled} accessibilityState={{ disabled: clearDisabled }} accessibilityLabel="ブラウザデータを消去"
          onPress={() => choose(confirmClear)} style={{ minHeight: 48, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row',
            alignItems: 'center', gap: 12, opacity: clearDisabled ? 0.35 : 1 }}>
          <AppIcon name="trash-2" size={19} color={theme.red} />
          <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>ブラウザデータを消去</Text>
        </RoundRow>
      </ScrollView>
    </FloatingPopover>}
  </View>;
}

function DockAction({ visible, disabled = false, label, onPress, children, count, expanded }: {
  visible: boolean; disabled?: boolean; label: string; onPress: () => void; children: React.ReactNode; count?: number; expanded?: boolean;
}) {
  return <Tap accessible={visible} focusable={visible && !disabled} disabled={disabled} accessibilityLabel={label} accessibilityState={{ disabled, expanded }}
    accessibilityValue={count ? { text: `${count} タブ` } : undefined} haptic="light" onPress={onPress}
    style={{ flex: 1, minWidth: 44, height: TAB_ROW, justifyContent: 'center', alignItems: 'center', opacity: disabled ? 0.35 : 1 }}>
    {children}
  </Tap>;
}

export function BrowserDock({ tab, visible, started, count, expanded, back, forward, stop, reload, showTabs }: {
  tab: BrowserTab; visible: boolean; started: boolean; count: number; expanded: boolean;
  back: () => void; forward: () => void; stop: () => void; reload: () => void; showTabs: () => void;
}) {
  const { theme } = useTheme(), foot = useDockFoot(), { width } = useWindowDimensions(), { left, right } = useSafeAreaInsets();
  const { marginHorizontal } = tabBarGeometry(4, width - left - right);
  return <View style={{ height: TAB_ROW + 8 + foot, flexShrink: 0, paddingTop: 8, backgroundColor: theme.bg }}>
    <View style={{ height: TAB_ROW, marginHorizontal, flexDirection: 'row', borderRadius: 26, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <DockAction visible={visible} label="戻る" disabled={!tab.canGoBack} onPress={back}><ChevronLeft size={24} color={theme.fg} /></DockAction>
      <DockAction visible={visible} label="進む" disabled={!tab.canGoForward} onPress={forward}><ChevronRight size={24} color={theme.fg} /></DockAction>
      <DockAction visible={visible} label={tab.loading ? '停止' : '再読み込み'} disabled={tab.loading && !started} onPress={tab.loading ? stop : reload}>
        {tab.loading ? <Square size={18} fill={theme.fg} color={theme.fg} /> : <RotateCw size={22} color={theme.fg} />}
      </DockAction>
      <DockAction visible={visible} label="タブ一覧" count={count} expanded={expanded} onPress={showTabs}>
        <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: theme.fg, alignItems: 'center', justifyContent: 'center' }}>
          <Text allowFontScaling={false} style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 12, lineHeight: 16, color: theme.fg }}>{count}</Text>
        </View>
      </DockAction>
    </View>
  </View>;
}

export function TabSheet({ tabs, active, visible, onClose }: {
  tabs: readonly BrowserTab[]; active: string; visible: boolean; onClose: () => void;
}) {
  const { theme } = useTheme();
  return <BottomSheet title="タブ一覧" visible={visible} onClose={onClose}>
    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingTop: 6, gap: 4 }} keyboardShouldPersistTaps="handled">
      {!tabs.length && <EmptyState icon="globe" title="開いているタブはありません" style={{ flex: 0, paddingVertical: 24 }} />}
      {tabs.map(tab => {
        const selected = tab.id === active, title = pageTitle(tab), { host, hostname } = new URL(tab.url);
        const initial = siteInitial(hostname);
        return <View key={tab.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 4, borderRadius: 16,
          backgroundColor: selected ? theme.navpill : undefined }}>
          <PressableRow accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={title === host ? host : `${title}、${host}`}
            haptic="selection" onPress={() => { browserStore.activate(tab.id); onClose(); }}
            style={{ flex: 1, minWidth: 0, minHeight: 64, paddingLeft: 12, paddingVertical: 8, gap: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
              {initial ? <Text style={{ ...fontStyle('600'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{initial}</Text> : <Globe size={19} color={theme.fg2} />}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} ellipsizeMode={title === host ? 'middle' : 'tail'} style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{title}</Text>
              {title !== host && <Text numberOfLines={1} ellipsizeMode="middle" style={{ ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{host}</Text>}
            </View>
            {selected && <Check size={18} strokeWidth={2.4} color={theme.blue} />}
          </PressableRow>
          <Tap accessibilityLabel={`${title} のタブを閉じる`} onPress={() => browserStore.closeTab(tab.id)}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <X size={17} strokeWidth={2.4} color={theme.fg2} />
          </Tap>
        </View>;
      })}
    </ScrollView>
  </BottomSheet>;
}

export function PageError({ error, reload, openExternal }: { error: string; reload: () => void; openExternal: () => void }) {
  const { theme } = useTheme();
  const download = error === downloadBlocked(false).error;
  const title = download ? 'ダウンロードをブロックしました' : error;
  useEffect(() => { AccessibilityInfo.announceForAccessibility(title); }, [title]);
  const retry = { label: '再読み込み', icon: 'refresh-cw', onPress: reload } as const;
  const external = { label: '外部ブラウザで開く', icon: 'external-link', onPress: openExternal } as const;
  return <ScrollView style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg }]}
    contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingVertical: 24 }}>
    <EmptyState style={{ flex: 0, paddingHorizontal: 24 }} icon="circle-alert" title={title}
      mark={download ? <View style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
        <Download size={32} strokeWidth={1.8} color={theme.fg2} />
      </View> : undefined}
      body={download ? 'ファイルをダウンロードするには、\n外部ブラウザで開いてください。' : '再読み込みするか、外部ブラウザで開いてください。'}>
      <View style={{ marginTop: 16, width: '100%', maxWidth: 320, gap: 8 }}>
        <PrimaryButton {...(download ? external : retry)} style={{ paddingHorizontal: 16 }} />
        <PrimaryButton {...(download ? retry : external)} tone="quiet" style={{ paddingHorizontal: 16 }} />
      </View>
    </EmptyState>
  </ScrollView>;
}
