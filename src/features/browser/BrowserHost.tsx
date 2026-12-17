import { openBrowserAsync } from 'expo-web-browser';
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RotateCw, Square, Trash2, X, type LucideIcon } from 'lucide-react-native';
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, BackHandler, DeviceEventEmitter, findNodeHandle, Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import WebView from 'react-native-webview';
import { PrimaryButton, Spinner, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { handlePageMessage, registerPageController } from './bridge';
import { nativeBrowser } from './native';
import { blockedNavigation, downloadBlocked, historyOnLoadStart, isCurrentView, navigationHistory, pageTitle,
  type BrowserView, type HistoryPhase } from './navigation';
import { ActStatus, BrowserNotice } from './PreviewMiniBar';
import { browserStore, type BrowserTab } from './store';

function minimize() {
  Keyboard.dismiss();
  browserStore.show(null);
}

function Action({ visible, icon: Icon, label, onPress, disabled = false }: {
  visible: boolean; icon: LucideIcon; label: string; onPress: () => void; disabled?: boolean;
}) {
  const { theme } = useTheme();
  return <Tap focusable={visible && !disabled} accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} haptic="light" onPress={onPress}
    style={{ width: 48, height: 48, justifyContent: 'center', alignItems: 'center', opacity: disabled ? 0.35 : 1 }}>
    <Icon size={22} color={theme.fg} />
  </Tap>;
}

function Header({ active, tabs, visible }: { active: BrowserTab; tabs: readonly BrowserTab[]; visible: boolean }) {
  const { theme } = useTheme();
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 4 }}>
      <Action visible={visible} icon={ChevronDown} label="チャットに戻る" onPress={minimize} />
      <View style={{ flex: 1, paddingHorizontal: 6 }}>
        <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 16, color: theme.fg }}>{pageTitle(active)}</Text>
        <Text numberOfLines={1} ellipsizeMode="middle" style={{ ...fontStyle(), fontSize: 12, color: theme.fg2 }}>{new URL(active.url).origin}</Text>
      </View>
      {active.loading && <Spinner />}
      <Action visible={visible} icon={X} label="タブを閉じる" onPress={() => browserStore.closeTab(active.id)} />
    </View>
    {tabs.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 14, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
      {tabs.map(tab => {
        const selected = tab.id === active.id;
        return <View key={tab.id} style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 18,
          backgroundColor: selected ? theme.inv : theme.fill }}>
          <Tap focusable={visible} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={pageTitle(tab)} haptic="selection"
            onPress={() => browserStore.activate(tab.id)} style={{ minHeight: 40, maxWidth: 156, justifyContent: 'center', paddingLeft: 14 }}>
            <Text numberOfLines={1} style={{ ...fontStyle('500'), fontSize: 13, color: selected ? theme.invfg : theme.fg }}>{pageTitle(tab)}</Text>
          </Tap>
          <Tap focusable={visible} accessibilityLabel={`${pageTitle(tab)} のタブを閉じる`} onPress={() => browserStore.closeTab(tab.id)}
            style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
            <X size={16} color={selected ? theme.invfg : theme.fg2} />
          </Tap>
        </View>;
      })}
    </ScrollView>}
  </>;
}

const blank = { uri: 'about:blank' };
function newMount(key: number, uri: string) {
  return { key, uri, source: nativeBrowser ? blank : { uri } };
}

function Page({ tab, visible }: { tab: BrowserTab; visible: boolean }) {
  const { theme } = useTheme();
  const { id, sessionId, canGoBack, canGoForward } = tab;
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
      browserStore.setNotice(sessionId, 'ダウンロードはブロックしました。外部ブラウザで開いてください');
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
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (browserStore.getSnapshot().shownSessionId !== sessionId) return false;
      if (canGoBack) web.current?.goBack(); else minimize();
      return true;
    });
    return () => sub.remove();
  }, [visible, sessionId, canGoBack]);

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

  return <View style={[StyleSheet.absoluteFill, { opacity: visible ? 1 : 0 }]} pointerEvents={visible ? 'auto' : 'none'}
    importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!visible}>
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
      {visible && tab.loading && <View pointerEvents="none" style={{ position: 'absolute', top: 0, height: 2,
        width: `${progress * 100}%`, backgroundColor: theme.blue }} />}
      {visible && tab.error && <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center',
        backgroundColor: theme.bg, padding: 24, gap: 16 }]}>
        <Text accessibilityRole="alert" style={{ ...fontStyle('500'), fontSize: 15, color: theme.fg }}>{tab.error}</Text>
        <PrimaryButton label="再読み込み" onPress={reload} style={{ paddingHorizontal: 24 }} />
        <PrimaryButton label="外部ブラウザで開く" tone="quiet" onPress={openExternal} style={{ paddingHorizontal: 24 }} />
      </View>}
    </View>
    <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 4,
      borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.line }}>
      <Action visible={visible} icon={ChevronLeft} label="戻る" disabled={!canGoBack} onPress={() => web.current?.goBack()} />
      <Action visible={visible} icon={ChevronRight} label="進む" disabled={!canGoForward} onPress={() => web.current?.goForward()} />
      {tab.loading ? <Action visible={visible} icon={Square} label="停止" disabled={!started.current} onPress={() => {
        web.current?.stopLoading();
        browserStore.patchTab(id, { loading: false });
      }} /> : <Action visible={visible} icon={RotateCw} label="再読み込み" onPress={reload} />}
      <Action visible={visible} icon={ExternalLink} label="外部ブラウザで開く" onPress={openExternal} />
      <Action visible={visible} icon={Trash2} label="ブラウザデータを消去" disabled={crashed || mount.source === blank} onPress={confirmClear} />
    </View>
  </View>;
}

export function BrowserHost() {
  const { theme } = useTheme();
  const state = useSyncExternalStore(browserStore.subscribe, browserStore.getSnapshot);
  const lastSession = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (state.shownSessionId) lastSession.current = state.shownSessionId;
  }, [state.shownSessionId]);
  if (!state.tabs.length) return null;
  // Keep the same chrome while minimized so Chromium doesn't reflow the page.
  const session = state.shownSessionId ?? lastSession.current;
  const header = state.tabs.find(tab => session && tab.id === state.activeTabBySession.get(session)) ?? state.tabs[0];
  const tabs = state.tabs.filter(tab => tab.sessionId === header.sessionId);
  const active = state.shownSessionId ? header : undefined;
  return <SafeAreaView style={[StyleSheet.absoluteFill, { opacity: active ? 1 : 0, backgroundColor: theme.bg }]}
    pointerEvents={active ? 'auto' : 'none'} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    accessibilityElementsHidden={!active}>
    <Header active={header} tabs={tabs} visible={!!active} />
    <View style={{ flex: 1 }}>
      {state.tabs.map(tab => <Page key={tab.id} tab={tab} visible={active?.id === tab.id} />)}
      {active && <View pointerEvents="box-none" style={{ position: 'absolute', bottom: 60, left: 0, right: 0 }}>
        <ActStatus sessionId={active.sessionId} state={state} />
      </View>}
      {active && <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0 }}>
        <BrowserNotice message={state.notice.get(active.sessionId)} />
      </View>}
    </View>
  </SafeAreaView>;
}
