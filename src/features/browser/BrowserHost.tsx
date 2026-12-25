import { setStringAsync } from 'expo-clipboard';
import { openBrowserAsync } from 'expo-web-browser';
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, BackHandler, DeviceEventEmitter, findNodeHandle, Keyboard, StyleSheet, View, useWindowDimensions,
  type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView from 'react-native-webview';
import { HEADER_GAP, hapticLight } from '../../components';
import { useTheme } from '../../theme';
import { useLockCovered } from '../lock/lock-store';
import { BROWSER_BAR_HEIGHT, BrowserBar, BrowserHeader, BrowserNotice, DownloadBanner, PageError, TabSheet } from './BrowserChrome';
import { handlePageMessage, registerPageController } from './bridge';
import { nativeBrowser } from './native';
import { blockedNavigation, downloadBlocked, historyOnLoadStart, isCurrentView, navigationHistory,
  type BrowserView, type HistoryPhase } from './navigation';
import { activeTabOf, browserPreviewTransform } from './presentation';
import { browserStore, type BrowserSnapshot, type BrowserTab } from './store';

function minimize() {
  Keyboard.dismiss();
  browserStore.show(null);
}

const downloadNotice = 'ダウンロードをブロックしました。必要な場合は外部ブラウザで開いてください。';
const PAGE_MARGIN = 10;

const blank = { uri: 'about:blank' };
function newMount(key: number, uri: string) {
  return { key, uri, source: nativeBrowser ? blank : { uri } };
}

function Page({ tab, state, fullVisible, preview, expanded, showTabs }: {
  tab: BrowserTab; state: BrowserSnapshot; fullVisible: boolean; preview: boolean; expanded: boolean; showTabs: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { id, sessionId, canGoBack } = tab;
  const count = state.tabs.filter(t => t.sessionId === sessionId).length;
  const notice = state.notice.get(sessionId);
  const downloadError = downloadBlocked(false).error;
  const [downloadBanner, setDownloadBanner] = useState(() => tab.error === downloadError);
  const duplicate = notice === tab.error || (notice === downloadNotice && downloadBanner);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!fullVisible) setCopyNote(null);
    return () => clearTimeout(copyTimer.current);
  }, [fullVisible]);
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
      setDownloadBanner(true);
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
    if (!fullVisible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (browserStore.getSnapshot().shownSessionId !== sessionId) return false;
      if (canGoBack) web.current?.goBack(); else minimize();
      return true;
    });
    return () => sub.remove();
  }, [fullVisible, sessionId, canGoBack]);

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
    setDownloadBanner(false);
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
  function dismissDownload() {
    setDownloadBanner(false);
    if (browserStore.getSnapshot().notice.get(sessionId) === downloadNotice) browserStore.setNotice(sessionId, null);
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

  const paused = state.actPaused.has(sessionId);
  const acting = state.acting.get(sessionId);
  const toggleAct = () => paused ? browserStore.resumeActs(sessionId) : browserStore.pauseActs(sessionId);
  return <View style={[StyleSheet.absoluteFill, { opacity: fullVisible || preview ? 1 : 0, backgroundColor: theme.bg }]}>
    {/* Native SafeAreaView would recalculate its insets when the page moves into the preview. */}
    <View style={{ flex: 1, paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: insets.bottom }}>
      <BrowserHeader tab={tab} visible={fullVisible} preview={preview} acting={acting} paused={paused}
        onMinimize={minimize} onToggleAct={toggleAct} />
      <View style={{ flex: 1, marginHorizontal: PAGE_MARGIN, marginBottom: PAGE_MARGIN, borderRadius: 28, overflow: 'hidden', backgroundColor: theme.surface }}>
        <BrowserBar tab={tab} visible={fullVisible} preview={preview} expanded={expanded} count={count} progress={progress}
          started={started.current} back={() => web.current?.goBack()} forward={() => web.current?.goForward()}
          stop={() => {
            web.current?.stopLoading();
            browserStore.patchTab(id, { loading: false });
          }} reload={reload} copy={copy} openExternal={openExternal} confirmClear={confirmClear}
          clearDisabled={crashed || mount.source === blank} showTabs={showTabs} />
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
          {fullVisible && tab.error &&
            <PageError error={tab.error} reload={reload} openExternal={openExternal} />}
          {fullVisible && <View pointerEvents="box-none" style={{ position: 'absolute', top: 8, left: 16, right: 16, alignItems: 'center' }}>
            <View pointerEvents="box-none" style={{ width: '100%', maxWidth: 360, alignItems: 'center', gap: 6 }}>
              <BrowserNotice message={copyNote ?? (duplicate ? null : notice)} />
            </View>
          </View>}
          {fullVisible && downloadBanner && <View pointerEvents="box-none"
            style={{ position: 'absolute', left: 12, right: 12, bottom: 12, alignItems: 'center' }}>
            <View style={{ width: '100%', maxWidth: 560 }}><DownloadBanner onDismiss={dismissDownload} /></View>
          </View>}
        </View>
      </View>
    </View>
  </View>;
}

export function BrowserHost() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const locked = useLockCovered();
  const state = useSyncExternalStore(browserStore.subscribe, browserStore.getSnapshot);
  const { preview: surface, shownSessionId: session, sheetSessionId: sheetSession } = state;
  if (!state.tabs.length && !sheetSession) return null;
  const fullTab = !locked && session ? activeTabOf(state, session) : undefined;
  const previewTab = !locked && !session && surface && state.chatViews.has(surface.sessionId)
    ? activeTabOf(state, surface.sessionId) : undefined;
  const transform = surface && previewTab && !previewTab.loading && !previewTab.error
    ? browserPreviewTransform({ windowWidth: win.width, topInset: insets.top,
        leftInset: insets.left + PAGE_MARGIN, rightInset: insets.right + PAGE_MARGIN,
        headerHeight: HEADER_GAP + BROWSER_BAR_HEIGHT, previewWidth: surface.width }) : null;
  const sheetTabs = sheetSession ? state.tabs.filter(tab => tab.sessionId === sheetSession) : [];
  const sheetActive = sheetSession ? state.activeTabBySession.get(sheetSession) ?? null : null;
  return <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    {state.tabs.map(tab => {
      const full = tab.id === fullTab?.id;
      const preview = !!transform && tab.id === previewTab?.id;
      const outerStyle: StyleProp<ViewStyle> = preview && surface
        ? { position: 'absolute', left: surface.left, top: surface.top, width: surface.width, height: surface.height,
            borderRadius: 16, overflow: 'hidden', backgroundColor: theme.fill2 }
        : [StyleSheet.absoluteFill, { opacity: full ? 1 : 0 }];
      const innerStyle: StyleProp<ViewStyle> = { position: 'absolute', width: win.width, height: win.height,
        ...(preview && transform ? { left: transform.offsetX, top: transform.offsetY,
          transformOrigin: [0, 0, 0], transform: [{ scale: transform.scale }] } : { left: 0, top: 0 }) };
      return <View key={tab.id} collapsable={false} pointerEvents={full ? 'auto' : 'none'}
        importantForAccessibility={full ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!full} style={outerStyle}>
        <View style={innerStyle}>
          <Page tab={tab} state={state} fullVisible={full} preview={preview}
            expanded={!!sheetSession && sheetSession === tab.sessionId && sheetActive === tab.id}
            showTabs={() => browserStore.showTabs(tab.sessionId)} />
        </View>
      </View>;
    })}
    {sheetSession ? <TabSheet key={sheetSession} sessionId={sheetSession} tabs={sheetTabs} active={sheetActive}
      visible onClose={() => browserStore.showTabs(null)} /> : null}
  </View>;
}
