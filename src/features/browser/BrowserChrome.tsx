import { Check, ChevronLeft, ChevronRight, CircleAlert, Download, Globe, Info, Lock, RotateCw, Square, X } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppIcon, BottomSheet, EmptyState, FieldNote, HEADER_GAP, HeaderCircleButton, PressableRow, PrimaryButton, StatusDot, Tap,
  TextField, useReducedMotion } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { PopRow, RoundRow } from '../chat/parts';
import { openPreviewCard } from './bridge';
import { pageTitle } from './navigation';
import { siteInitial, validateNewTabInput } from './presentation';
import { browserStore, type BrowserTab } from './store';

/** Height of the URL / navigation bar under the browser header. */
export const BROWSER_BAR_HEIGHT = 56;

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

/** Browser title (or the acting status), with Stop / Resume on the right like the mock's #webTop. */
export function BrowserHeader({ tab, visible, preview, acting, paused, onMinimize, onToggleAct }: {
  tab: BrowserTab; visible: boolean; preview?: boolean; acting?: string; paused: boolean;
  onMinimize: () => void; onToggleAct: () => void;
}) {
  const { theme } = useTheme();
  const { host } = new URL(tab.url);
  const title = pageTitle(tab);
  const active = paused || !!acting;
  const state = paused ? '自動操作を停止中' : acting ? `操作中 · ${acting}` : '';
  const toggle = paused ? '再開' : '停止';
  return <View style={{ height: HEADER_GAP, flexShrink: 0, paddingTop: 6, paddingBottom: 12, paddingHorizontal: 12,
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.bg, opacity: preview ? 0 : 1 }}>
    <HeaderCircleButton accessible={visible} focusable={visible} icon="x" label="チャットに戻る" onPress={onMinimize} />
    <View pointerEvents="none" accessible accessibilityRole="header"
      accessibilityLabel={active ? `${state}、${title}、${host}` : `${title === host ? host : `${title}、${host}`}`}
      style={{ flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' }}>
      {active ? <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
          <ActDot paused={paused} />
          <Text numberOfLines={1} accessibilityLiveRegion="polite" style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{state}</Text>
        </View>
        <Text numberOfLines={1} style={{ maxWidth: '100%', ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{title}</Text>
      </> : <Text numberOfLines={1} style={{ maxWidth: '100%', ...fontStyle('600'), fontSize: 15, lineHeight: 21, color: theme.fg }}>{title}</Text>}
    </View>
    {active ? <Tap accessible={visible} focusable={visible} accessibilityLabel={`エージェントの操作を${toggle}`}
      accessibilityState={{ selected: paused }} haptic="light" onPress={onToggleAct}
      style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: theme.inv, flexDirection: 'row',
        alignItems: 'center', justifyContent: 'center', gap: 5 }}>
      <AppIcon name={paused ? 'play' : 'pause'} size={14} strokeWidth={2.2} color={theme.invfg} />
      <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.invfg }}>{toggle}</Text>
    </Tap> : <View style={{ width: 44 }} />}
  </View>;
}

function BarAction({ visible, disabled = false, label, onPress, children }: {
  visible: boolean; disabled?: boolean; label: string; onPress: () => void; children: React.ReactNode;
}) {
  return <Tap accessible={visible} focusable={visible && !disabled} disabled={disabled} accessibilityLabel={label}
    accessibilityState={{ disabled }} haptic="light" onPress={onPress}
    style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.35 : 1 }}>
    {children}
  </Tap>;
}

/** The single URL / navigation bar inside the page paper: prev, next, URL, reload, tabs, menu. */
export function BrowserBar({ tab, visible, preview, expanded, count, progress, started, back, forward, stop, reload, copy, openExternal, confirmClear, clearDisabled, showTabs }: {
  tab: BrowserTab; visible: boolean; preview?: boolean; expanded: boolean; count: number; progress: number; started: boolean;
  back: () => void; forward: () => void; stop: () => void; reload: () => void; copy: () => void; openExternal: () => void;
  confirmClear: () => void; clearDisabled: boolean; showTabs: () => void;
}) {
  const { theme } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { if (!visible) setMenuOpen(false); }, [visible]);
  function choose(action: () => void) {
    setMenuOpen(false);
    action();
  }
  const { host, protocol } = new URL(tab.url);
  const Icon = protocol === 'https:' ? Lock : Globe;
  return <>
    <View style={{ height: BROWSER_BAR_HEIGHT, flexShrink: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6,
      backgroundColor: theme.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.line, opacity: preview ? 0 : 1 }}>
      <BarAction visible={visible} label="前のページ" disabled={!tab.canGoBack} onPress={back}>
        <ChevronLeft size={23} color={theme.fg} />
      </BarAction>
      <BarAction visible={visible} label="次のページ" disabled={!tab.canGoForward} onPress={forward}>
        <ChevronRight size={23} color={theme.fg} />
      </BarAction>
      <Tap accessible={visible} focusable={visible} onPress={copy} accessibilityLabel={`URL をコピー、${host}`}
        style={{ flex: 1, minWidth: 0, height: 44, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon size={15} color={theme.fg2} />
        <Text numberOfLines={1} ellipsizeMode="middle" style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 19, color: theme.fg }}>{host}</Text>
      </Tap>
      <BarAction visible={visible} label={tab.loading ? '停止' : '再読み込み'} disabled={tab.loading && !started} onPress={tab.loading ? stop : reload}>
        {tab.loading ? <Square size={17} fill={theme.fg} color={theme.fg} /> : <RotateCw size={21} color={theme.fg} />}
      </BarAction>
      <Tap accessible={visible} focusable={visible} accessibilityLabel={`タブ一覧、${count}枚`} accessibilityState={{ expanded }}
        haptic="light" onPress={showTabs}
        style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: theme.fg,
          alignItems: 'center', justifyContent: 'center' }}>
          <Text allowFontScaling={false} style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 12, lineHeight: 15, color: theme.fg }}>{count}</Text>
        </View>
      </Tap>
      <Tap accessible={visible} focusable={visible} accessibilityLabel="ブラウザメニュー" accessibilityState={{ expanded: menuOpen }}
        haptic="light" onPress={() => setMenuOpen(true)}
        style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="ellipsis" size={22} strokeWidth={2.2} color={theme.fg} />
      </Tap>
      {tab.loading && <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2,
        backgroundColor: theme.fill2 }}>
        <View style={{ height: 2, width: `${progress * 100}%`, backgroundColor: theme.fg }} />
      </View>}
    </View>
    {visible && <BottomSheet title="ブラウザメニュー" visible={menuOpen} onClose={() => setMenuOpen(false)}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingTop: 6, gap: 2 }} keyboardShouldPersistTaps="handled">
        <PopRow multiline icon="copy" label="URL をコピー" onPress={() => choose(copy)} />
        <PopRow multiline icon="external-link" label="外部ブラウザで開く" onPress={() => choose(openExternal)} />
        <PopRow multiline icon="x" label="このタブを閉じる" onPress={() => choose(() => browserStore.closeTab(tab.id))} />
        <View style={{ height: 1, backgroundColor: theme.line, marginHorizontal: 12, marginVertical: 6 }} />
        <RoundRow radius={16} disabled={clearDisabled} accessibilityState={{ disabled: clearDisabled }} accessibilityLabel="ブラウザデータを消去"
          onPress={() => choose(confirmClear)} style={{ minHeight: 48, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16,
            flexDirection: 'row', alignItems: 'center', gap: 12, opacity: clearDisabled ? 0.35 : 1 }}>
          <AppIcon name="trash-2" size={19} color={theme.warn} />
          <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.warn }}>ブラウザデータを消去</Text>
        </RoundRow>
      </ScrollView>
    </BottomSheet>}
  </>;
}

export function TabSheet({ sessionId, tabs, active, visible, onClose }: {
  sessionId: string; tabs: readonly BrowserTab[]; active: string | null; visible: boolean; onClose: () => void;
}) {
  const { theme } = useTheme();
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!visible) { setAdding(false); setUrl(''); setError(null); } }, [visible]);
  function cancelAdd() { setAdding(false); setUrl(''); setError(null); }
  function submit() {
    const checked = validateNewTabInput(url, browserStore.blockedHost);
    if ('reason' in checked) { setError(checked.reason); return; }
    if (browserStore.getSnapshot().sheetSessionId !== sessionId || !browserStore.isPresent(sessionId)) return;
    const id = openPreviewCard(sessionId, checked.url);
    if (!id) {
      setError(browserStore.getSnapshot().notice.get(sessionId) ?? '新しいタブを開けませんでした');
      return;
    }
    if (browserStore.getSnapshot().shownSessionId !== sessionId) browserStore.show(sessionId);
    setAdding(false); setUrl(''); setError(null); onClose();
  }
  return <BottomSheet title={`${tabs.length}枚のタブ`} visible={visible} onClose={onClose} avoidKeyboard={adding}>
    <ScrollView style={{ flexShrink: 1, minHeight: 0 }} contentContainerStyle={{ paddingTop: 6, gap: 6, paddingBottom: 4 }}
      keyboardShouldPersistTaps="handled">
      {!tabs.length ? <EmptyState icon="globe" title="開いているタブはありません" body="「新しいタブ」から URL を開けます。"
        style={{ flex: 0, paddingVertical: 24, paddingHorizontal: 24 }} /> : (
        <View style={{ gap: 4 }}>
          {tabs.map(tab => {
            const selected = tab.id === active, title = pageTitle(tab);
            const { host, hostname } = new URL(tab.url);
            const initial = siteInitial(hostname);
            return <View key={tab.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 4, borderRadius: 16,
              backgroundColor: selected ? theme.navpill : undefined }}>
              <PressableRow accessibilityRole="tab" accessibilityState={{ selected }}
                accessibilityLabel={title === host ? host : `${title}、${host}`} haptic="selection"
                onPress={() => { browserStore.activate(tab.id); browserStore.show(sessionId); }}
                style={{ flex: 1, minWidth: 0, minHeight: 64, paddingLeft: 12, paddingVertical: 8, gap: 12, borderRadius: 16,
                  flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                  {initial ? <Text style={{ ...fontStyle('600'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{initial}</Text>
                    : <Globe size={19} color={theme.fg2} />}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} ellipsizeMode={title === host ? 'middle' : 'tail'}
                    style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{title}</Text>
                  {title !== host && <Text numberOfLines={1} ellipsizeMode="middle"
                    style={{ ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{host}</Text>}
                </View>
                {selected && <Check size={18} strokeWidth={2.4} color={theme.fg} />}
              </PressableRow>
              <Tap accessibilityLabel={`${title} のタブを閉じる`} onPress={() => browserStore.closeTab(tab.id)}
                style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <X size={17} strokeWidth={2.4} color={theme.fg2} />
              </Tap>
            </View>;
          })}
        </View>
      )}
      {adding ? <View style={{ gap: 2 }}>
        <TextField label="新しいタブの URL" value={url} onChangeText={(value) => { setUrl(value); if (error) setError(null); }}
          autoFocus autoCapitalize="none" autoCorrect={false} keyboardType="url" returnKeyType="go"
          placeholder="https://example.com" error={!!error} onSubmitEditing={submit}
          right={<Tap accessibilityLabel="入力した URL を開く" disabled={!url.trim()} accessibilityState={{ disabled: !url.trim() }}
            onPress={submit} style={{ height: 44, minWidth: 52, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 20, color: url.trim() ? theme.fg : theme.fg2 }}>開く</Text>
          </Tap>}>
          {error ? <FieldNote alert>{error}</FieldNote> : null}
        </TextField>
        <Tap accessibilityLabel="新しいタブをやめる" onPress={cancelAdd}
          style={{ alignSelf: 'flex-start', minHeight: 44, paddingHorizontal: 8, justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>キャンセル</Text>
        </Tap>
      </View> : <Tap accessibilityLabel="新しいタブを開く" haptic="light" onPress={() => setAdding(true)}
        style={{ minHeight: 48, paddingHorizontal: 12, borderRadius: 16, backgroundColor: theme.fill,
          flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <AppIcon name="plus" size={18} strokeWidth={2.2} color={theme.fg} />
        <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>新しいタブ</Text>
      </Tap>}
    </ScrollView>
  </BottomSheet>;
}

export function DownloadBanner({ onDismiss }: { onDismiss: () => void }) {
  const { theme } = useTheme();
  return <View accessibilityRole="alert" accessibilityLiveRegion="polite"
    style={{ width: '100%', minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 14, paddingRight: 4,
      paddingVertical: 6, borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elev }}>
    <Download size={19} strokeWidth={2} color={theme.fg2} />
    <Text style={{ flex: 1, minWidth: 0, ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg }}>
      ダウンロードをブロックしました。必要な場合は外部ブラウザで開いてください。
    </Text>
    <Tap accessibilityLabel="ダウンロードの通知を閉じる" haptic="light" onPress={onDismiss}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <X size={18} strokeWidth={2.4} color={theme.fg2} />
    </Tap>
  </View>;
}

export function PageError({ error, reload, openExternal }: { error: string; reload: () => void; openExternal: () => void }) {
  const { theme } = useTheme();
  useEffect(() => { AccessibilityInfo.announceForAccessibility(error); }, [error]);
  const retry = { label: '再読み込み', icon: 'refresh-cw', onPress: reload } as const;
  const external = { label: '外部ブラウザで開く', icon: 'external-link', onPress: openExternal } as const;
  return <ScrollView style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg }]}
    contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingVertical: 24 }}>
    <EmptyState style={{ flex: 0, paddingHorizontal: 24 }} icon="circle-alert" title={error}
      body="再読み込みするか、外部ブラウザで開いてください。">
      <View style={{ marginTop: 16, width: '100%', maxWidth: 320, gap: 8 }}>
        <PrimaryButton {...retry} style={{ paddingHorizontal: 16 }} />
        <PrimaryButton {...external} tone="quiet" style={{ paddingHorizontal: 16 }} />
      </View>
    </EmptyState>
  </ScrollView>;
}
