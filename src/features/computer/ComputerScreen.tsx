import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions, Animated, BackHandler, Easing, Image, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView from 'react-native-webview';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import type { LucideIcon } from 'lucide-react-native';
import Hand from 'lucide-react-native/icons/hand';
import Keyboard from 'lucide-react-native/icons/keyboard';
import Maximize2 from 'lucide-react-native/icons/maximize-2';
import Minimize2 from 'lucide-react-native/icons/minimize-2';
import MonitorOff from 'lucide-react-native/icons/monitor-off';
import Power from 'lucide-react-native/icons/power';
import RotateCw from 'lucide-react-native/icons/rotate-cw';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import { Card, ConfirmDialog, FieldNote, HeaderBack, TextButton, useKeyboardHeight, ScreenHeader, Spinner, StatusDot, Tap, useHeaderPad, useReducedMotion } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import * as api from '../../hermes/computer/display-api';
import { rfbHtml } from '../../hermes/computer/rfb-html';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { DisplayLease, DisplayLeasePayload, DisplayStatus } from '../../hermes/vendor/gateway-contract.generated';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { BotAvatar } from '../bots/BotAvatar';
import { useBot } from '../bots/use-bot';

type Props = RootScreenProps<'Computer'>;

/** The live dot breathes like the mock's hm-pulse (1.4 s). */
function Pulse({ children }: { children: React.ReactNode }) {
  const reduced = useReducedMotion(), v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return void v.setValue(0);
    const ease = Easing.inOut(Easing.ease), loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, easing: ease, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 700, easing: ease, useNativeDriver: true })]));
    loop.start(); return () => loop.stop();
  }, [reduced, v]);
  return <Animated.View style={{ opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }) }] }}>{children}</Animated.View>;
}

/** The bottom bar's 52 dp pills: primary (inv; fill with fg2 words while it cannot act) and secondary (fill2), with an 18 dp icon. */
function BarButton({ label, icon: Icon, primary, disabled, busy, onPress, style }: { label: string; icon?: LucideIcon; primary?: boolean; disabled?: boolean; busy?: boolean; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  const fg = !primary ? theme.fg : disabled ? theme.fg2 : theme.invfg;
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled || busy} onPress={onPress}
    style={[{ flex: 1, height: 52, borderRadius: 26, backgroundColor: !primary ? theme.fill2 : disabled ? theme.fill : theme.inv, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: primary ? 8 : 6 }, style]}>
    {busy ? <Spinner size={18} color={fg} /> : Icon ? <Icon size={18} strokeWidth={2.2} color={fg} /> : null}
    <Text numberOfLines={1} style={{ fontSize: primary ? 16 : 15, ...fontStyle('600'), color: fg }}>{label}</Text>
  </Tap>;
}
const keys = [
  ['Esc', 'Escape', 'エスケープ'], ['Tab', 'Tab', 'タブ'], ['Ctrl', 'ctrl', 'コントロール'], ['Alt', 'alt', 'オルト'],
  ['↑', 'ArrowUp', '上矢印'], ['↓', 'ArrowDown', '下矢印'], ['←', 'ArrowLeft', '左矢印'], ['→', 'ArrowRight', '右矢印'],
  ['BS', 'Backspace', 'バックスペース'], ['Enter', 'Enter', 'エンター'],
] as const;
function Tool({ icon: Icon, label, onPress, disabled }: { icon: LucideIcon; label: string; onPress: () => void; disabled?: boolean }) {
  const { theme } = useTheme();
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
    <Icon size={20} color={disabled ? theme.fg2 : theme.fg} />
  </Tap>;
}
export function ComputerScreen(props: Props) {
  const { origin, devAttach, username, state } = useAuthState();
  // devTicket() validates this exact endpoint; adb reverse preserves Host and port.
  const base = origin ?? (__DEV__ && devAttach ? 'http://127.0.0.1:9120' : null);
  return <Viewer key={JSON.stringify([props.route.params.profile, base, username, state])} {...props} origin={base} />;
}

function Viewer({ route, navigation, origin }: Props & { origin: string | null }) {
  const { profile } = route.params, client = useHermesClient(), bot = useBot(profile);
  const restricted = TEST_PROFILE_ONLY && profile !== TEST_PROFILE;
  const { theme } = useTheme(), top = useHeaderPad(), insets = useSafeAreaInsets();
  const focused = useIsFocused(), keyboard = useKeyboardHeight(), { width } = useWindowDimensions();
  const [barHeight, setBarHeight] = useState(96), [zoom, setZoom] = useState(1);
  const [mods, setMods] = useState({ ctrl: false, alt: false });
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState<DisplayStatus>(), [thumb, setThumb] = useState<string>();
  const [url, setUrl] = useState(''), [live, setLive] = useState(false), [lost, setLost] = useState('');
  const [attempt, retry] = useState(0), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [confirm, setConfirm] = useState(false);
  const web = useRef<WebView<object>>(null), alive = useRef(true), retries = useRef(0), lock = useRef(false);
  const viewer = useRef({ id: '', digest: '' }), current = useRef<DisplayStatus | undefined>(undefined);
  const session = useRef('');
  function apply(s: DisplayStatus) {
    if (!alive.current) return;
    const prior = current.current?.lease;
    current.current = prior && prior.epoch > s.lease.epoch ? { ...s, lease: prior } : s;
    setStatus(current.current);
  }
  function lease(l: DisplayLease) { if (current.current) apply({ ...current.current, lease: l }); }
  async function refresh() { apply(await api.displayStatus(client, profile)); }
  function drop() { setZoom(1); setMods({ ctrl: false, alt: false }); setExpanded(false); session.current = ''; setUrl(''); setLive(false); }
  function reconnect() { drop(); setLost(''); retry(n => n + 1); }
  useEffect(() => {
    if (!focused) { setConfirm(false); return; }
    alive.current = true; setBusy(lock.current);
    void refresh().catch(() => { if (alive.current) setLost('状態を取得できませんでした。'); });
    const off = client.onEvent(e => {
      if (e.type !== 'display.status' && e.type !== 'display.lease') return;
      const p = e.payload as DisplayLeasePayload;
      if (!current.current || current.current.profile_key !== p.profile_key) return;
      if (e.type === 'display.status') apply(p as DisplayStatus); else lease(p.lease);
    });
    return () => { alive.current = false; off(); session.current = '';
      // A late close of this viewer must not release a lease taken after refocus: the next focus observes as a new viewer.
      const { id, digest } = viewer.current; viewer.current = { id: '', digest: '' };
      if (api.holdsLease(current.current?.lease, digest)) void api.displayRelease(client, profile, id).catch(() => {});
    };
  }, [client, profile, focused]);
  const running = status?.running, human = status?.lease.holder === 'human';
  useEffect(() => {
    let active = true; setThumb(undefined);
    if (running && !human) void api.displayThumbnail(client, profile).then(t => {
      if (active && !t.suppressed && t.data_url?.startsWith('data:image/')) setThumb(t.data_url);
    }).catch(() => {});
    return () => { active = false; };
  }, [client, profile, running, human, attempt]);
  useEffect(() => {
    let active = true; drop(); setLost('');
    if (!focused || !running || restricted) return;
    const deadline = setTimeout(() => { active = false; drop(); setLost('時間をおいて、もう一度お試しください。'); }, 25000);
    void (async () => {
      if (!origin) throw Error();
      const o = await api.displayObserve(client, profile, viewer.current.id || undefined);
      const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, o.viewer_id);
      if (!active) return;
      viewer.current = { id: o.viewer_id, digest }; lease(o.lease);
      session.current = api.displayWsUrl(origin, o.path, o.ticket); setUrl(session.current);
      clearTimeout(deadline);
    })().catch(() => { if (active) { clearTimeout(deadline); setLost('中継に接続できませんでした。'); } });
    return () => { active = false; clearTimeout(deadline); };
  }, [client, profile, origin, running, restricted, attempt, focused]);
  useEffect(() => {
    if (!url || live) return;
    const id = setTimeout(() => { drop(); setLost('画面が応答しませんでした。'); }, 20000);
    return () => clearTimeout(id);
  }, [url, live]);
  const mode = status && api.screenMode(status, status.lease, viewer.current.digest);
  const control = (keyboard = false) => web.current?.injectJavaScript(`window.screenControl?.(${mode !== 'you'},${keyboard});true;`);
  useEffect(() => { if (live) control(); }, [live, mode]);
  const inject = (call: string) => web.current?.injectJavaScript(`window.${call};true;`);
  const color = expanded ? theme.bg : theme.fill2, colorRef = useRef(color);
  colorRef.current = color;
  useEffect(() => { if (live) inject(`screenTheme?.(${JSON.stringify(color)})`); }, [live, color]);
  useEffect(() => {
    if (!live) return;
    const tag = mode === 'bot' ? { name: bot.name, bg: theme.blue_t, fg: theme.fg }
      : mode === 'you' ? { name: 'あなた', bg: theme.inv, fg: theme.invfg } : null;
    inject(`screenTag?.(${JSON.stringify(tag)})`);
  }, [live, mode, bot.name, theme]);
  useEffect(() => { if (mode !== 'you') setMods({ ctrl: false, alt: false }); }, [mode]);
  // the system back leaves fullscreen first (the header with its back button is hidden there)
  useEffect(() => {
    if (!expanded) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setExpanded(false); return true; });
    return () => sub.remove();
  }, [expanded]);
  const source = useMemo(() => url && origin ? { html: rfbHtml(url, colorRef.current), baseUrl: origin + '/' } : null, [url, origin]);
  function message(raw: string) {
    if (!url || url !== session.current) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m?.type === 'zoom') { if (Number.isFinite(m.scale) && m.scale >= 1 && m.scale <= 5) setZoom(m.scale); return; }
    if (m?.type === 'modifiers') { setMods({ ctrl: !!m.ctrl, alt: !!m.alt }); return; }
    if (m?.type === 'connected') { retries.current = 0; setLive(true); return; }
    if (m?.type !== 'closed' && m?.type !== 'error') return;
    drop(); const reason = api.classifyClose(m.code);
    if (reason === 'stopped' && current.current) {
      apply({ ...current.current, running: false }); void refresh().catch(() => {});
    } else if ((reason === 'reobserve' || reason === 'control-taken') && retries.current++ < 2) {
      reconnect();
    } else setLost(reason === 'forbidden' ? 'この画面への接続は許可されていません。' : m.type === 'error' ? String(m.reason) : 'もう一度つなぐと続きを見られます。');
  }
  async function action(run: () => Promise<void>) {
    if (lock.current) return; lock.current = true; setBusy(true); setNotice('');
    try { await run(); } catch { if (alive.current) setNotice('操作を完了できませんでした。接続と操作権を確認してください。'); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  const unavailable = mode === 'unavailable', off = mode === 'off';
  const label = unavailable ? '画面を利用できません' : off ? '停止中' : restricted && running ? '画面は起動中です' : lost ? '画面に接続できません' : !live ? '画面に接続中…' : `ライブ · ${mode === 'you' ? 'あなた' : mode === 'other-human' ? 'ほかの人' : bot.name}が操作中`;
  const title = unavailable ? 'コンピューターを利用できません' : lost ? '画面の中継が切れました' : mode === 'you' ? 'あなたが操作しています' : `${bot.name}のデスクトップ`;
  const blocker = status?.image_switch ? `デスクトップ対応のイメージ（${status.image_switch.target_image}）への切り替えが必要です。` : status?.missing.length ? `必要なソフトウェアがありません：${status.missing.join('、')}` : status?.blocker?.startsWith('Not enough free memory') ? `空きメモリが足りません（利用可能：${status.memory_available_mb} MB）。` : status?.blocker;
  const detail = unavailable ? blocker || (!status?.supported ? 'この環境には対応していません。' : 'デスクトップのセットアップが必要です。') : lost || (mode === 'you' ? `画面をタップするとクリックできます。その間、${bot.name}は画面を使えません。` : off ? `起動すると、${bot.name}の動きを見守り、必要なときに操作を引き継げます。` : '操作を引き継ぐと、画面に入力できます。');
  const authorize = useStepUp(profile, mode, url, live, lost);
  const primaryAction = () => void action(async () => {
    if (off) {
      if (await authorize('Computer Use を開始する')) apply(await api.displayStart(client, profile));
    } else if (lost) { retries.current = 0; await refresh(); if (alive.current) reconnect(); }
    else if (mode === 'you') lease((await api.displayRelease(client, profile, viewer.current.id)).lease);
    else {
      const id = viewer.current.id, activeSession = session.current;
      if (!await authorize('Computer Use の操作を引き継ぐ', () =>
        alive.current && activeSession === session.current && id === viewer.current.id)) return;
      const result = await api.displayAcquire(client, profile, id);
      if (!alive.current || activeSession !== session.current) await api.displayRelease(client, profile, id);
      else lease(result.lease);
    }
  });
  // Only the first separator splits: a Bot name may contain ' · ' itself.
  const cut = label.indexOf(' · '), head = cut < 0 ? label : label.slice(0, cut), tail = cut < 0 ? undefined : label.slice(cut + 3);
  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} scrollEnabled={!expanded} contentContainerStyle={expanded ? { flex: 1, width, paddingTop: insets.top, paddingBottom: keyboard || insets.bottom } : { paddingTop: top, paddingHorizontal: 16, gap: 12, paddingBottom: barHeight + 12 }}>
      <View style={{ display: expanded ? 'none' : 'flex', minHeight: 28, marginBottom: -6, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {unavailable || off || (restricted && running) ? <StatusDot tone="idle" /> : lost ? <WifiOff size={16} strokeWidth={2.2} color={theme.red} /> : !live ? <Spinner size={14} /> : <Pulse><StatusDot tone="busy" /></Pulse>}
        <Text accessibilityLiveRegion="polite" accessibilityLabel={label} style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: theme.fg, ...fontStyle('600') }}>{head}{tail ? <Text style={{ ...fontStyle('400'), color: theme.fg2 }}>{` · ${tail}`}</Text> : null}</Text>
      </View>
      {/* the shadow sits on the outer view, the inner one clips the screen to the radius */}
      <View style={{ height: expanded ? undefined : 226, flex: expanded ? 1 : undefined, borderRadius: expanded ? 0 : 18, boxShadow: expanded ? undefined : theme.elev }}>
      <View style={{ flex: 1, backgroundColor: color, borderRadius: expanded ? 0 : 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
        {source && running ? <WebView<object> key={url} ref={web} source={source} nestedScrollEnabled javaScriptEnabled originWhitelist={['*']} allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false} javaScriptCanOpenWindowsAutomatically={false} onOpenWindow={() => {}} keyboardDisplayRequiresUserAction={false}
          onShouldStartLoadWithRequest={req => req.url === source.baseUrl || req.url === 'about:blank'} containerStyle={StyleSheet.absoluteFill} style={{ backgroundColor: color }}
          onError={() => message('{"type":"error","reason":"画面を読み込めませんでした。"}')} onMessage={e => message(e.nativeEvent.data)} /> : thumb && running && !human ? <Image accessibilityLabel="最後に取得した画面" source={{ uri: thumb }} resizeMode="contain" style={[StyleSheet.absoluteFill, { opacity: lost ? 0.4 : 1 }]} /> : null}
        {!live && !lost && !off && !unavailable && !restricted ? <Spinner size={26} /> : !live ? (off ? <View style={{ alignItems: 'center', gap: 8 }}><MonitorOff size={30} strokeWidth={1.7} color={theme.fg2} /><Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>画面はオフです</Text></View>
          : thumb && !human ? <View style={{ position: 'absolute', left: 10, bottom: 10, height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: theme.surface, boxShadow: theme.elev, justifyContent: 'center' }}><Text style={{ fontSize: 13, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>最後に表示した画面</Text></View>
          : <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>画面の表示はありません</Text>) : null}
        {!expanded && zoom > 1 && <Tap accessibilityLabel="ズームをリセット" onPress={() => inject('screenZoomReset?.()')}
          style={{ position: 'absolute', right: 6, top: 0, height: 44, justifyContent: 'center' }}>
          <View style={{ borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: theme.surface, boxShadow: theme.elev }}>
            <Text style={{ ...fontStyle('500'), fontSize: 13, color: theme.fg }}>リセット</Text>
          </View>
        </Tap>}
        {live && !expanded && <Tap accessibilityLabel="全画面で表示" onPress={() => setExpanded(true)} style={{ position: 'absolute', right: 2, bottom: 2, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.surface, boxShadow: theme.elev, alignItems: 'center', justifyContent: 'center' }}><Maximize2 size={15} strokeWidth={2.2} color={theme.fg} /></View>
        </Tap>}
      </View>
      </View>
      {/* the padding goes inside: Card's inner view clips its content to the radius */}
      <Card style={{ display: expanded ? 'none' : 'flex', marginTop: 4 }}><View style={{ paddingVertical: 14, paddingHorizontal: 16, gap: 4 }}><Text style={{ color: theme.fg, fontSize: 16, ...fontStyle('600'), lineHeight: 22 }}>{title}</Text><Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle(), ...TABULAR_NUMS, color: theme.fg2 }}>{detail}</Text></View></Card>
      {!expanded && running && !human && !restricted && <TextButton icon="power" label="画面を停止" onPress={() => setConfirm(true)} />}
      {restricted && <FieldNote>{`テスト中は ${TEST_PROFILE} でのみライブ接続・起動・操作ができます。`}</FieldNote>}
      {!!notice && <FieldNote alert>{notice}</FieldNote>}
    </ScrollView>
    <View onLayout={e => { if (!expanded) setBarHeight(e.nativeEvent.layout.height); }} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundImage: `linear-gradient(${theme.bg0}, ${theme.bg} 16px)`, display: expanded ? 'none' : 'flex', paddingHorizontal: 16, paddingBottom: insets.bottom + 16, paddingTop: 14, gap: 8, flexDirection: 'row', alignItems: 'center' }}>
      {(live || restricted) && <BarButton label={mode === 'you' ? 'キーボード' : '会話を見る'} icon={mode === 'you' ? Keyboard : undefined} onPress={() => mode === 'you' ? control(true) : navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'agents', { screen: 'BotChat', params: { profile } }))} />}
      {!restricted && !unavailable && <BarButton primary style={{ flex: 1.6 }} busy={busy} disabled={!off && !lost && !live} icon={off ? Power : lost ? RotateCw : !live || mode === 'you' ? undefined : Hand} label={off ? '画面を起動' : lost ? '再接続' : !live ? '接続しています…' : mode === 'you' ? `${bot.name}に戻す` : '引き継ぐ'} onPress={primaryAction} />}
    </View>
    {expanded && <View style={{ position: 'absolute', alignSelf: 'center', bottom: keyboard ? keyboard + 56 : insets.bottom + 12, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.surface + 'eb', borderRadius: 26, boxShadow: theme.elev2 }}>
      <View accessible accessibilityLabel={label} style={{ paddingHorizontal: 8 }}>{live ? <Pulse><StatusDot tone="busy" /></Pulse> : <StatusDot tone="idle" />}</View>
      <Tool icon={Hand} label={mode === 'you' ? `${bot.name}に戻す` : '引き継ぐ'} disabled={busy || !live} onPress={primaryAction} />
      {mode === 'you' && <Tool icon={Keyboard} label="キーボードを切り替える" onPress={() => control(true)} />}
      {zoom > 1 && <Tool icon={RotateCw} label="ズームをリセット" onPress={() => inject('screenZoomReset?.()')} />}
      <Tool icon={Minimize2} label="全画面表示を終了" onPress={() => setExpanded(false)} />
    </View>}
    {mode === 'you' && keyboard > 0 && <View style={{ position: 'absolute', left: 0, right: 0, bottom: keyboard, backgroundColor: theme.bg }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 4, paddingHorizontal: 8 }}>
        {keys.map(([text, key, description]) => {
          const mod = key === 'ctrl' || key === 'alt' ? key : null, held = mod && mods[mod];
          return <Tap key={key} haptic="selection" accessibilityLabel={description} accessibilityState={mod ? { selected: !!held } : undefined} onPress={() => {
            if (mod) { setMods({ ...mods, [mod]: !held }); inject(`screenModifier?.("${mod}",${!held})`); }
            else inject(`screenKey?.("${key}")`);
          }} style={{ height: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: held ? theme.inv : theme.fill2 }}>
            <Text style={{ ...fontStyle('500', true), color: held ? theme.invfg : theme.fg }}>{text}</Text>
          </Tap>;
        })}
      </ScrollView>
    </View>}
    {!expanded && <ScreenHeader left={<HeaderBack label="Agent の詳細に戻る" onPress={() => navigation.goBack()} />} center={<View style={{ flex: 1, height: 44, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' }}><BotAvatar row={bot.row} meta={bot.meta} size={34} box={26} /><Text numberOfLines={1} accessibilityRole="header" style={{ flexShrink: 1, fontSize: 17, ...fontStyle('600'), color: theme.fg }}>{bot.name}の画面</Text></View>} />}
    <ConfirmDialog visible={confirm} title="画面を停止しますか？" body="デスクトップで実行中の作業は終了します。" confirmIcon="power" confirmLabel="画面を停止" onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); void action(async () => apply(await api.displayStop(client, profile))); }} />
  </View>;
}
