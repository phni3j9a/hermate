// All non-visual Bot Screen live-viewer state and actions, shared by ComputerScreen and the chat panel.
import { useEffect, useMemo, useRef, useState } from 'react';
import type WebView from 'react-native-webview';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import * as api from '../../hermes/computer/display-api';
import { supportsFeature } from '../backend-features';
import { rfbHtml } from '../../hermes/computer/rfb-html';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { DisplayLease, DisplayLeasePayload, DisplayStatus } from '../../hermes/vendor/gateway-contract.generated';
import { useTheme } from '../../theme';
import { nativeBrowser } from '../browser/native';
import { useBot } from '../bots/use-bot';
import { useStepUp } from '../lock/use-step-up';
import { closeDecision, displayTexts, displayZoomScript, mergeStatus, parseRfbEvent, streamPlan, takeOverOutcome, type DisplaySource } from './display-logic';
import { displayOperation, pushRecentOperation, toolOperation, type RecentOperation } from './live-operations';

export interface DisplayViewerOptions {
  profile: string;
  origin: string | null;
  /** Host screen is focused/active. Leaving engagement releases the lease as ComputerScreen always has. */
  engaged: boolean;
  /** The live surface is actually on screen. Hidden hosts stop RFB frames but keep a human lease. */
  visible: boolean;
}

export function useDisplayViewer({ profile, origin, engaged, visible }: DisplayViewerOptions) {
  const client = useHermesClient();
  const snap = useAuthState();
  const displaySupported = supportsFeature(snap, 'display');
  const bot = useBot(profile);
  const { theme } = useTheme();
  const restricted = TEST_PROFILE_ONLY && profile !== TEST_PROFILE;
  const [status, setStatus] = useState<DisplayStatus>();
  const [statusFailed, setStatusFailed] = useState(false);
  const [thumb, setThumb] = useState<string>();
  const [url, setUrl] = useState('');
  const [live, setLive] = useState(false);
  const [lost, setLost] = useState('');
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [mods, setMods] = useState({ ctrl: false, alt: false });
  const [recent, setRecent] = useState<RecentOperation[]>([]);
  const web = useRef<WebView<object>>(null), alive = useRef(true), retries = useRef(0), lock = useRef(false);
  const engagedRef = useRef(engaged);
  engagedRef.current = engaged;
  const liveRef = useRef(false), pendingKeyboard = useRef(false);
  const viewer = useRef({ id: '', digest: '' }), current = useRef<DisplayStatus | undefined>(undefined);
  const session = useRef('');
  const running = !!status?.running, human = status?.lease.holder === 'human';
  const mode = status && api.screenMode(status, status.lease, viewer.current.digest);
  const holding = api.holdsLease(status?.lease, viewer.current.digest);
  const unavailable = mode === 'unavailable', off = mode === 'off';
  // The framed viewport (dock PIP and full screen) letterboxes on fill2 in both themes.
  const color = theme.fill2, colorRef = useRef(color);
  colorRef.current = color;
  const source = useMemo<DisplaySource>(() => url && origin ? { html: rfbHtml(url, colorRef.current), baseUrl: origin + '/' } : null, [url, origin]);
  const authorize = useStepUp(profile, mode, url, live, lost);

  function apply(s: DisplayStatus) {
    if (!alive.current) return;
    current.current = mergeStatus(current.current, s);
    setStatus(current.current);
    setStatusFailed(false);
  }
  function lease(l: DisplayLease) { if (current.current) apply({ ...current.current, lease: l }); }
  async function refresh() { if (displaySupported) apply(await api.displayStatus(client, profile)); }
  function updateLive(value: boolean) { liveRef.current = value; setLive(value); }
  function drop() { setZoom(1); setMods({ ctrl: false, alt: false }); pendingKeyboard.current = false; session.current = ''; setUrl(''); updateLive(false); }
  // Keep the last RFB frame on screen after a disconnect (same WebView/source); retry drops it explicitly.
  function disconnect() { inject('screenControl?.(true,false)'); setMods({ ctrl: false, alt: false }); session.current = ''; updateLive(false); }
  function restart() { drop(); setLost(''); retry(n => n + 1); }
  function control(keyboard?: boolean) {
    // A trackpad click need not have focused the native WebView.
    if (keyboard && live && mode === 'you') web.current?.requestFocus();
    web.current?.injectJavaScript(`window.screenControl?.(${mode !== 'you'},${keyboard});true;`);
  }
  function inject(call: string) { web.current?.injectJavaScript(`window.${call};true;`); }
  function toggleZoom() { inject(displayZoomScript(!(zoom > 1))); }
  function sendKey(key: string) { inject(`screenKey?.(${JSON.stringify(key)})`); }
  function toggleModifier(name: 'ctrl' | 'alt') {
    const next = !mods[name];
    setMods({ ...mods, [name]: next });
    inject(`screenModifier?.(${JSON.stringify(name)},${next})`);
  }
  function onMessage(raw: string, viewTag?: number) {
    if (!url || url !== session.current) return;
    const event = parseRfbEvent(raw);
    if (!event) return;
    if (event.kind === 'keyboard') {
      // Android WebView can focus the DOM field but suppress the IME until a native touch.
      if (viewTag != null && live && visible && engaged && mode === 'you') nativeBrowser?.showKeyboard?.(viewTag);
      return;
    }
    if (event.kind === 'zoom') { setZoom(event.scale); return; }
    if (event.kind === 'modifiers') { setMods({ ctrl: event.ctrl, alt: event.alt }); return; }
    if (event.kind === 'connected') { retries.current = 0; updateLive(true); return; }
    const wasLive = liveRef.current;
    const leaseNow = current.current?.lease;
    // A frame we actually rendered can stay as the disconnected last frame in bot mode or while we hold the lease.
    // Another human's screen is dropped (thumbnails are server-suppressed for human leases too).
    const keepFrame = wasLive && !(event.kind === 'closed' && event.code === 4403) && (!leaseNow || leaseNow.holder !== 'human' || api.holdsLease(leaseNow, viewer.current.digest));
    const decision = closeDecision(event, retries.current, !!current.current);
    if (decision.kind === 'stopped') {
      drop();
      if (current.current) { apply({ ...current.current, running: false }); void refresh().catch(() => {}); }
    } else if (decision.kind === 'retry') {
      retries.current = decision.retries;
      restart();
    } else {
      if (decision.retries !== undefined) retries.current = decision.retries;
      if (keepFrame) disconnect(); else drop();
      setLost(decision.text);
    }
  }

  useEffect(() => {
    if (!engaged) { setConfirm(false); return; }
    alive.current = true; setBusy(lock.current); setStatusFailed(false);
    if (!displaySupported) {
      setStatusFailed(true);
      setLost('このサーバーは画面に対応していません。');
      return () => { alive.current = false; };
    }
    void refresh().catch(() => { if (alive.current) { setStatusFailed(true); setLost('状態を取得できませんでした。'); } });
    const offEvent = client.onEvent(e => {
      if (e.type !== 'display.status' && e.type !== 'display.lease') return;
      const p = e.payload as DisplayLeasePayload;
      if (!current.current || current.current.profile_key !== p.profile_key) return;
      if (e.type === 'display.status') apply(p as DisplayStatus); else lease(p.lease);
    });
    return () => {
      alive.current = false; offEvent(); session.current = '';
      // A late close of this viewer must not release a lease taken after refocus: the next focus observes as a new viewer.
      const { id, digest } = viewer.current; viewer.current = { id: '', digest: '' };
      if (api.holdsLease(current.current?.lease, digest)) void api.displayRelease(client, profile, id).catch(() => {});
    };
  }, [client, profile, engaged, displaySupported]);

  useEffect(() => {
    let active = true; setThumb(undefined);
    if (engaged && visible && running && !human && !restricted) void api.displayThumbnail(client, profile).then(t => {
      if (active && !t.suppressed && t.data_url?.startsWith('data:image/')) setThumb(t.data_url);
    }).catch(() => {});
    return () => { active = false; };
  }, [client, profile, engaged, visible, running, human, restricted, attempt]);

  useEffect(() => {
    setLost('');
    const plan = streamPlan({ engaged, visible, running, restricted, holding: api.holdsLease(current.current?.lease, viewer.current.digest) });
    if (plan === 'pause') {
      // Hidden while this viewer holds the human lease: close RFB non-cleanly (server keeps the lease) and
      // keep the WebView/source until the next show re-observes with the same viewer id.
      session.current = ''; updateLive(false); inject('screenPause?.()');
      return;
    }
    let active = true; drop();
    if (plan !== 'observe') return;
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
  }, [client, profile, origin, running, restricted, attempt, engaged, visible]);

  useEffect(() => {
    if (!url || live || lost || !visible || !engaged) return;
    const id = setTimeout(() => { drop(); setLost('画面が応答しませんでした。'); }, 20000);
    return () => clearTimeout(id);
  }, [url, live, lost, visible, engaged]);
  useEffect(() => { if (live) control(); }, [live, mode]);
  useEffect(() => { if (mode !== 'you') setMods({ ctrl: false, alt: false }); }, [mode]);
  // A pending keyboard request (menu / strip) focuses the RFB input once the lease is ours and the stream is live.
  useEffect(() => {
    if (!pendingKeyboard.current || busy) return;
    pendingKeyboard.current = false;
    if (live && visible && engaged && mode === 'you') control(true);
  }, [live, visible, engaged, mode, busy]);

  // Display lifecycle transitions are real operations; the first observed status seeds the baseline without a line.
  const previousStatus = useRef<{ running: boolean; holder: 'agent' | 'human'; ours: boolean } | null>(null);
  useEffect(() => {
    const next = status ? { running: status.running, holder: status.lease.holder, ours: holding } : null;
    if (!engaged) { previousStatus.current = null; setRecent([]); return; }
    const prev = previousStatus.current;
    previousStatus.current = next;
    if (!next) return;
    const op = displayOperation(prev, next, bot.name);
    if (op) setRecent(list => pushRecentOperation(list, op.text, op.key, Date.now()));
  }, [engaged, status, holding, bot.name]);
  useEffect(() => {
    if (!engaged) return;
    return client.onEvent((e) => {
      if (e.profile && e.profile !== profile) return;
      const payload = (e.payload ?? {}) as { name?: unknown };
      const op = toolOperation({ type: e.type, name: payload.name, replayed: e.replayed === true });
      if (op) setRecent(list => pushRecentOperation(list, op.text, op.key, Date.now()));
    });
  }, [client, profile, engaged]);

  async function run<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
    if (lock.current) return fallback;
    lock.current = true; setBusy(true); setNotice('');
    try { return await fn(); } catch {
      if (alive.current) setNotice('操作を完了できませんでした。接続と操作権を確認してください。');
      return fallback;
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  async function runStart() {
    if (!off || restricted) return false;
    if (!await authorize('Computer Use を開始する')) return false;
    apply(await api.displayStart(client, profile));
    return alive.current;
  }
  async function runRetry() {
    retries.current = 0;
    await refresh();
    if (!alive.current) return false;
    restart();
    return true;
  }
  async function runHandBack() {
    const id = viewer.current.id;
    if (!id || !api.holdsLease(current.current?.lease, viewer.current.digest)) return false;
    const result = await api.displayRelease(client, profile, id);
    if (!alive.current || !engagedRef.current || viewer.current.id !== id) return false;
    lease(result.lease);
    return current.current?.lease.holder === 'agent';
  }
  async function runTakeOver() {
    if (!status?.running || !live || restricted || lost || (mode !== 'bot' && mode !== 'other-human')) return false;
    const id = viewer.current.id;
    const keep = () => takeOverOutcome({ alive: alive.current, engaged: engagedRef.current,
      viewerId: viewer.current.id, acquiredViewerId: id }) === 'keep';
    if (!await authorize('Computer Use の操作を引き継ぐ', keep)) return false;
    const result = await api.displayAcquire(client, profile, id);
    if (!keep()) { await api.displayRelease(client, profile, id); return false; }
    lease(result.lease);
    return true;
  }
  async function runKeyboard() {
    if (!live || restricted || lost) return false;
    if (mode === 'you') {
      control(true);
      return true;
    }
    // A display.lease event can beat the acquire response. Recheck once run() clears busy.
    if (!await runTakeOver()) return false;
    pendingKeyboard.current = true;
    return true;
  }
  async function runStop() {
    if (!current.current?.running || current.current.lease.holder === 'human' || restricted) return false;
    apply(await api.displayStop(client, profile));
    return alive.current;
  }
  const start = () => run(runStart, false);
  const takeOver = () => run(runTakeOver, false);
  const handBack = () => run(runHandBack, false);
  const reconnect = () => run(runRetry, false);
  const stop = () => run(runStop, false);
  const openKeyboard = () => run(runKeyboard, false);
  const { label, title, detail } = displayTexts({ botName: bot.name, status, mode, live, lost, restricted });

  return {
    profile, botName: bot.name, client, status, statusKnown: status !== undefined, statusFailed, mode,
    running, human, holding, restricted, unavailable, off,
    live, lost, busy, notice, confirm, setConfirm, thumb, zoom, mods,
    recent, label, title, detail, url, source, web, onMessage,
    takeOver, handBack, start, stop, reconnect, openKeyboard,
    control, inject, sendKey, toggleModifier, toggleZoom,
  };
}
export type DisplayViewer = ReturnType<typeof useDisplayViewer>;
