import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView from 'react-native-webview';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { Card, ConfirmDialog, HeaderBack, HeaderCircleButton, PrimaryButton, ScreenHeader, SecondaryButton, Spinner, StatusDot, Tap, useHeaderPad } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import * as api from '../../hermes/computer/display-api';
import { rfbHtml } from '../../hermes/computer/rfb-html';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { DisplayLease, DisplayLeasePayload, DisplayStatus } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { useBot } from '../bots/use-bot';

type Props = RootScreenProps<'Computer'>;
export function ComputerScreen(props: Props) {
  const focused = useIsFocused(), { origin, devAttach, username, state } = useAuthState();
  // devTicket() validates this exact endpoint; adb reverse preserves Host and port.
  const base = origin ?? (__DEV__ && devAttach ? 'http://127.0.0.1:9120' : null);
  return focused ? <Viewer key={JSON.stringify([props.route.params.profile, base, username, state])} {...props} origin={base} /> : null;
}

function Viewer({ route, navigation, origin }: Props & { origin: string | null }) {
  const { profile } = route.params, client = useHermesClient(), bot = useBot(profile);
  const restricted = TEST_PROFILE_ONLY && profile !== TEST_PROFILE;
  const { theme } = useTheme(), top = useHeaderPad(), insets = useSafeAreaInsets();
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
  function drop() { setExpanded(false); session.current = ''; setUrl(''); setLive(false); }
  function reconnect() { drop(); setLost(''); retry(n => n + 1); }
  useEffect(() => {
    alive.current = true;
    void refresh().catch(() => { if (alive.current) setLost('状態を取得できませんでした。'); });
    const off = client.onEvent(e => {
      if (e.type !== 'display.status' && e.type !== 'display.lease') return;
      const p = e.payload as DisplayLeasePayload;
      if (!current.current || current.current.profile_key !== p.profile_key) return;
      if (e.type === 'display.status') apply(p as DisplayStatus); else lease(p.lease);
    });
    return () => { alive.current = false; off(); session.current = '';
      if (api.holdsLease(current.current?.lease, viewer.current.digest)) void api.displayRelease(client, profile, viewer.current.id).catch(() => {});
    };
  }, [client, profile]);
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
    if (!running || restricted) return;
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
  }, [client, profile, origin, running, restricted, attempt]);
  useEffect(() => {
    if (!url || live) return;
    const id = setTimeout(() => { drop(); setLost('画面が応答しませんでした。'); }, 20000);
    return () => clearTimeout(id);
  }, [url, live]);
  const mode = status && api.screenMode(status, status.lease, viewer.current.digest);
  const control = (keyboard = false) => web.current?.injectJavaScript(`window.screenControl?.(${mode !== 'you'},${keyboard});true;`);
  useEffect(() => { if (live) control(); }, [live, mode]);
  const source = useMemo(() => url && origin ? { html: rfbHtml(url), baseUrl: origin + '/' } : null, [url, origin]);
  function message(raw: string) {
    if (!url || url !== session.current) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m?.type === 'connected') { setLive(true); return; }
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
  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <ScrollView scrollEnabled={!expanded} contentContainerStyle={expanded ? { flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom } : { paddingTop: top, paddingHorizontal: 16, gap: 12, paddingBottom: 24 }}>
      <View style={{ display: expanded ? 'none' : 'flex', minHeight: 28, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <StatusDot tone={live ? 'busy' : lost ? 'error' : 'idle'} /><Text accessibilityLiveRegion="polite" style={{ color: theme.fg, fontWeight: '600' }}>{label}</Text>
      </View>
      <View style={{ height: expanded ? undefined : 226, flex: expanded ? 1 : undefined, backgroundColor: theme.fill2, borderRadius: expanded ? 0 : 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
        {source && running ? <WebView<object> key={url} ref={web} source={source} javaScriptEnabled originWhitelist={['*']} allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false} javaScriptCanOpenWindowsAutomatically={false} onOpenWindow={() => {}} keyboardDisplayRequiresUserAction={false}
          onShouldStartLoadWithRequest={req => req.url === source.baseUrl || req.url === 'about:blank'} containerStyle={StyleSheet.absoluteFill}
          onError={() => message('{"type":"error","reason":"画面を読み込めませんでした。"}')} onMessage={e => message(e.nativeEvent.data)} /> : thumb && running && !human ? <Image accessibilityLabel="最後に取得した画面" source={{ uri: thumb }} resizeMode="contain" style={StyleSheet.absoluteFill} /> : null}
        {!live && !lost && !off && !unavailable && !restricted ? <Spinner size={26} /> : !live ? <Text style={{ color: theme.fg2, backgroundColor: theme.surface, padding: 6 }}>{off ? '画面はオフです' : thumb && !human ? '最後に表示した画面' : '画面の表示はありません'}</Text> : null}
        {live && <Tap accessibilityLabel={expanded ? '全画面表示を終了' : '全画面で表示'} onPress={() => setExpanded(v => !v)} style={{ position: 'absolute', right: 4, bottom: 4, minWidth: 44, height: 44, paddingHorizontal: 10, borderRadius: 22, backgroundColor: theme.surface, justifyContent: 'center' }}><Text style={{ color: theme.fg }}>{expanded ? '元に戻す' : '全画面'}</Text></Tap>}
      </View>
      <Card style={{ display: expanded ? 'none' : 'flex', padding: 16, gap: 4 }}><Text style={{ color: theme.fg, fontSize: 16, fontWeight: '600' }}>{title}</Text><Text style={{ color: theme.fg2 }}>{detail}</Text></Card>
      {restricted && <Text style={{ color: theme.fg2 }}>テスト中は {TEST_PROFILE} でのみライブ接続・起動・操作ができます。</Text>}
      {!!notice && <Text accessibilityRole="alert" style={{ color: theme.fg }}>{notice}</Text>}
    </ScrollView>
    <View style={{ display: expanded ? 'none' : 'flex', paddingHorizontal: 16, paddingBottom: insets.bottom + 12, paddingTop: 8, gap: 8, flexDirection: 'row', alignItems: 'center' }}>
      {(live || restricted) && <SecondaryButton label={mode === 'you' ? 'キーボード' : '会話を見る'} onPress={() => mode === 'you' ? control(true) : navigation.navigate('BotChat', { profile })} />}
      {!restricted && !unavailable && <PrimaryButton style={{ flex: 1.6 }} busy={busy} disabled={!off && !lost && !live} label={off ? '画面を起動' : lost ? '再接続' : !live ? '接続しています…' : mode === 'you' ? `${bot.name}に戻す` : '引き継ぐ'} onPress={() => void action(async () => {
        if (off) apply(await api.displayStart(client, profile));
        else if (lost) { retries.current = 0; await refresh(); reconnect(); }
        else if (mode === 'you') lease((await api.displayRelease(client, profile, viewer.current.id)).lease);
        else { const id = viewer.current.id, result = await api.displayAcquire(client, profile, id);
          if (!alive.current) await api.displayRelease(client, profile, id); else lease(result.lease); }
      })} />}
    </View>
    {!expanded && <ScreenHeader left={<HeaderBack label="Bot の詳細に戻る" onPress={() => navigation.goBack()} />} center={<View style={{ flex: 1, height: 44, flexDirection: 'row', gap: 4, alignItems: 'center', justifyContent: 'center' }}><BotAvatar row={bot.row} meta={bot.meta} size={32} /><Text numberOfLines={1} accessibilityRole="header" style={{ flexShrink: 1, fontSize: 17, fontWeight: '600', color: theme.fg }}>{bot.name}の画面</Text></View>} right={running && !human && !restricted ? <HeaderCircleButton icon="power" label="画面を停止" onPress={() => setConfirm(true)} /> : undefined} />}
    <ConfirmDialog visible={confirm} title="画面を停止しますか？" body="デスクトップで実行中の作業は終了します。" confirmIcon="power" confirmLabel="画面を停止" onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); void action(async () => apply(await api.displayStop(client, profile))); }} />
  </View>;
}
