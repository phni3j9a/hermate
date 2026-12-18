import { setStringAsync } from 'expo-clipboard';
import { openBrowserAsync } from 'expo-web-browser';
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, BackHandler, DeviceEventEmitter, findNodeHandle, Keyboard, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import WebView from 'react-native-webview';
import { hapticLight } from '../../components';
import { useTheme } from '../../theme';
import { BrowserDock, BrowserHeader, PageError, TabSheet } from './BrowserChrome';
import { handlePageMessage, registerPageController } from './bridge';
import { nativeBrowser } from './native';
import { blockedNavigation, downloadBlocked, historyOnLoadStart, isCurrentView, navigationHistory,
  type BrowserView, type HistoryPhase } from './navigation';
import { hostLayout } from './presentation';
import { ActStatus, BrowserNotice } from './PreviewMiniBar';
import { browserStore, type BrowserSnapshot, type BrowserTab } from './store';

function minimize() {
  Keyboard.dismiss();
  browserStore.show(null);
}

const downloadNotice = 'ダウンロードはブロックしました。外部ブラウザで開いてください';

const blank = { uri: 'about:blank' };
function newMount(key: number, uri: string) {
  return { key, uri, source: nativeBrowser ? blank : { uri } };
}

function Page({ tab, state, visible, docked, expanded, showTabs }: {
  tab: BrowserTab; state: BrowserSnapshot; visible: boolean; docked: boolean; expanded: boolean; showTabs: () => void;
}) {
  const { id, sessionId, canGoBack } = tab;
  const full = visible && !docked;
  const count = state.tabs.filter(t => t.sessionId === sessionId).length;
  const notice = state.notice.get(sessionId);
  const duplicate = notice === tab.error || (notice === downloadNotice && tab.error === downloadBlocked(false).error);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!visible) setCopyNote(null);
    return () => clearTimeout(copyTimer.current);
  }, [visible]);
  async function copy() {
    const copied = await setStringAsync(tab.url).catch(() => false);
    const current = browserStore.getSnapshot();
    if (current.shownSessionId !== sessionId || current.activeTabBySession.get(sessionId) !== id) return;
    if (copied) hapticLight();
    setCopyNote(copied ? 'URL をコピーしました' : 'URL をコピーできませんでした');
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyNote(null), 1600);
  }
  const web = useRef<WebView<object>>(null);
  // Switch once from the neutral document to the requested URL. Navigation never drives source.
  const [mount, setMount] = useState(() => newMount(0, tab.requestedUrl));
  const currentView = useRef<BrowserView | null>(null);
  const history = useRef<HistoryPhase>(nativeBrowser ? 'dirty' : 'trusted');
  const started = useRef(false);
  const blocked = useRef(false);
  const [crashed, setCrashed] = useState(false);
  const [progress, setProgress] = useState(0);
  useLayoutEffect(() => {
    if (!nativeBrowser) return;
    const sub = DeviceEventEmitter.addListener('HermateBrowserDownloadBlocked', ({ viewTag }: { viewTag: number }) => {
      if (viewTag !== currentView.current?.tag) return;
      if (!started.current) blocked.current = true;
      browserStore.patchTab(id, downloadBlocked(started.current));
      browserStore.setNotice(sessionId, downloadNotice);
    });
    return () => { currentView.current = null; sub.remove(); };
  }, [id, sessionId]);
  const latestReload = useRef(reload);
  useLayoutEffect(() => { latestReload.current = reload; });
  useLayoutEffect(() => registerPageController(id, {
    inject: script => web.current?.injectJavaScript(script),
    tap: nativeBrowser?.tap && (async (x, y) => {
      const tag = currentView.current?.tag;
      if (tag == null) throw Object.assign(Error('No browser view'), { code: 'E_BROWSER_TAP_UNAVAILABLE' });
      await nativeBrowser!.tap!(tag, x, y); // Keep the native module as the call receiver.
    }),
    goBack: () => web.current?.goBack(),
    goForward: () => web.current?.goForward(),
    reload: () => latestReload.current(),
  }), [id]);
  useEffect(() => {
    if (!full) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (browserStore.getSnapshot().shownSessionId !== sessionId) return false;
      if (canGoBack) web.current?.goBack(); else minimize();
      return true;
    });
    return () => sub.remove();
  }, [full, sessionId, canGoBack]);

  function fail(error: string) {
    browserStore.patchTab(id, { error, loading: false });
  }
  function initialBlank(url: string) {
    return !started.current && url === blank.uri;
  }
  function allowNavigation(url: string) {
    if (blocked.current || initialBlank(url)) return false;
    const reason = blockedNavigation(url, true, browserStore.blockedHost);
    if (reason) {
      blocked.current = true;
      web.current?.stopLoading();
      fail(reason);
      browserStore.setNotice(sessionId, reason);
      return false;
    }
    return mount.source !== blank;
  }
  function reload() {
    if (crashed || blocked.current || mount.source === blank) {
      currentView.current = null;
      history.current = nativeBrowser ? 'dirty' : 'trusted';
      started.current = blocked.current = false;
      browserStore.patchTab(id, { loading: true, error: null, canGoBack: false, canGoForward: false });
      setMount(newMount(mount.key + 1, tab.url));
      setCrashed(false);
    } else {
      browserStore.patchTab(id, { loading: true, error: null });
      web.current?.reload();
    }
  }
  function openExternal() {
    void openBrowserAsync(tab.url).catch(() => browserStore.setNotice(sessionId, '外部ブラウザを開けませんでした'));
  }
  function confirmClear() {
    const message = nativeBrowser
      ? '内蔵ブラウザ全体の Cookie・ログイン状態・サイトデータ・キャッシュと、このタブの履歴を消去して再読み込みします。'
      : 'キャッシュと保存データ（現在のサイトとこのタブの履歴）のみ消去して再読み込みします。Cookie はアプリ更新後に消去できます。';
    Alert.alert('ブラウザデータを消去', message, [
      { text: 'キャンセル', style: 'cancel' },
      { text: '消去', style: 'destructive', onPress: async () => {
        const view = web.current;
        if (!view) return;
        view.clearCache(true);
        view.clearHistory?.();
        view.injectJavaScript('try{localStorage.clear();sessionStorage.clear()}catch(e){};true;');
        try {
          await nativeBrowser?.clearData();
          if (web.current === view) reload();
        } catch { browserStore.setNotice(sessionId, 'ブラウザデータを消去できませんでした'); }
      } },
    ]);
  }

  const hideChrome = docked ? { display: 'none' as const } : undefined;
  return <View style={[StyleSheet.absoluteFill, { opacity: visible ? 1 : 0 }]} pointerEvents={visible ? 'auto' : 'none'}
    importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!visible}>
    <View style={hideChrome}>
      <BrowserHeader tab={tab} visible={full} progress={progress} minimize={minimize} copy={copy}
        openExternal={openExternal} confirmClear={confirmClear} clearDisabled={crashed || mount.source === blank} />
    </View>
    <View style={{ flex: 1 }}>
      {/* WebView sends non-whitelisted schemes to Linking before our callback; route ALL schemes through it. */}
      <WebView<object> key={mount.key} ref={web} source={mount.source} incognito={false} javaScriptEnabled domStorageEnabled
        originWhitelist={['*']} allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows={false} javaScriptCanOpenWindowsAutomatically={false} mixedContentMode="never"
        onLayout={e => {
          if (!nativeBrowser || mount.source !== blank || currentView.current) return;
          // WebView's imperative ref is not a host node. onLayout targets the Fabric RNCWebViewWrapper.
          const tag = findNodeHandle(e.currentTarget);
          const error = 'ブラウザの権限を制限できませんでした';
          if (tag == null) return fail(error);
          const view = { key: mount.key, tag };
          currentView.current = view;
          void nativeBrowser.harden(tag).then(() => {
            if (isCurrentView(currentView.current, view)) setMount({ ...mount, source: { uri: mount.uri } });
          }, () => { if (isCurrentView(currentView.current, view)) fail(error); });
        }}
        onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
          if (initialBlank(url)) return true;
          if (blocked.current || mount.source === blank) return false;
          const reason = blockedNavigation(url, isTopFrame, browserStore.blockedHost);
          if (reason) browserStore.setNotice(sessionId, reason);
          return !reason;
        }}
        onNavigationStateChange={event => {
          if (!allowNavigation(event.url)) return;
          const { phase, canGoBack, canGoForward } = navigationHistory(history.current, event);
          history.current = phase;
          browserStore.patchTab(id, { url: event.url, title: event.title || '', canGoBack, canGoForward });
        }}
        onLoadStart={({ nativeEvent: { url, loading } }) => {
          if (!allowNavigation(url)) return;
          // Android has committed the first page here; waiting for load end could erase a later pushState.
          if (history.current === 'dirty') web.current?.clearHistory?.();
          history.current = historyOnLoadStart(history.current);
          // Android also reports history.pushState here, without a matching load end.
          setProgress(0);
          browserStore.patchTab(id, { url, loading: !started.current || loading, error: null });
          started.current = true;
        }}
        onLoadProgress={e => setProgress(e.nativeEvent.progress)}
        onLoadEnd={({ nativeEvent }) => {
          const { url } = nativeEvent;
          if ('code' in nativeEvent || !allowNavigation(url)) return;
          if (history.current === 'cleared') history.current = 'ending';
          browserStore.patchTab(id, { url, loading: false });
        }}
        onError={e => { e.preventDefault(); fail('ページを読み込めませんでした'); }}
        onHttpError={e => fail(`ページを読み込めませんでした（HTTP ${e.nativeEvent.statusCode}）`)}
        onRenderProcessGone={() => {
          setCrashed(true);
          browserStore.patchTab(id, { loading: false, canGoBack: false, canGoForward: false, error: 'ページの表示が中断されました' });
        }}
        onMessage={e => handlePageMessage(id, e.nativeEvent.data, e.nativeEvent.url ?? '')} />
      {visible && tab.error && <PageError error={tab.error} reload={reload} openExternal={openExternal} />}
      {full && <View pointerEvents="box-none" style={{ position: 'absolute', top: 8, left: 16, right: 16, alignItems: 'center' }}>
        <View pointerEvents="box-none" style={{ width: '100%', maxWidth: 360, alignItems: 'center', gap: 6 }}>
          <ActStatus sessionId={sessionId} state={state} />
          <BrowserNotice message={copyNote ?? (duplicate ? null : notice)} />
        </View>
      </View>}
    </View>
    <View style={hideChrome}>
      <BrowserDock tab={tab} visible={full} started={started.current} count={count} expanded={expanded} showTabs={showTabs}
        back={() => web.current?.goBack()} forward={() => web.current?.goForward()} reload={reload} stop={() => {
          web.current?.stopLoading();
          browserStore.patchTab(id, { loading: false });
        }} />
    </View>
  </View>;
}

export function BrowserHost() {
  const { theme } = useTheme();
  const state = useSyncExternalStore(browserStore.subscribe, browserStore.getSnapshot);
  const layout = hostLayout(state);
  const fullSession = layout.mode === 'full' ? layout.sessionId : null;
  const [sheetSession, setSheetSession] = useState<string | null>(null);
  useLayoutEffect(() => { setSheetSession(null); }, [fullSession]);
  if (!state.tabs.length) return null;
  const active = layout.mode === 'hidden' ? null : layout.tabId;
  const expanded = !!fullSession && sheetSession === fullSession;
  const docked = layout.mode === 'dock', hidden = layout.mode === 'hidden';
  const frame = layout.mode === 'dock'
    ? { position: 'absolute' as const, left: layout.rect.x, top: layout.rect.y, width: layout.rect.width, height: layout.rect.height }
    : StyleSheet.absoluteFill;
  // Every tab keeps its own fixed header and dock, even when hidden, so Chromium never reflows.
  return <SafeAreaView edges={docked ? [] : ['top', 'left', 'right']}
    style={[frame, { opacity: hidden ? 0 : 1, backgroundColor: theme.bg }]}
    pointerEvents={hidden ? 'none' : 'auto'} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
    accessibilityElementsHidden={hidden}>
    <View style={{ flex: 1 }}>
      {state.tabs.map(tab => <Page key={tab.id} tab={tab} state={state} visible={active === tab.id} docked={docked}
        expanded={expanded && active === tab.id} showTabs={() => setSheetSession(tab.sessionId)} />)}
    </View>
    {layout.mode === 'full' && active && <TabSheet key={fullSession} active={active}
      tabs={state.tabs.filter(tab => tab.sessionId === fullSession)} visible={expanded} onClose={() => setSheetSession(null)} />}
  </SafeAreaView>;
}
