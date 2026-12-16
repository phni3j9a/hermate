import { openBrowserAsync } from 'expo-web-browser';
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RotateCw, Square, Trash2, X, type LucideIcon } from 'lucide-react-native';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, BackHandler, Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import WebView from 'react-native-webview';
import { PrimaryButton, Spinner, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { handlePageMessage, registerPageReader } from './bridge';
import { blockedNavigation, pageTitle } from './navigation';
import { BrowserNotice } from './PreviewMiniBar';
import { browserStore, type BrowserTab } from './store';

function minimize() {
  Keyboard.dismiss();
  browserStore.show(null);
}

function Action({ icon: Icon, label, onPress, disabled = false }: {
  icon: LucideIcon; label: string; onPress: () => void; disabled?: boolean;
}) {
  const { theme } = useTheme();
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} haptic="light" onPress={onPress}
    style={{ width: 48, height: 48, justifyContent: 'center', alignItems: 'center', opacity: disabled ? 0.35 : 1 }}>
    <Icon size={22} color={theme.fg} />
  </Tap>;
}

function Header({ active, tabs }: { active: BrowserTab; tabs: readonly BrowserTab[] }) {
  const { theme } = useTheme();
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 4 }}>
      <Action icon={ChevronDown} label="チャットに戻る" onPress={minimize} />
      <View style={{ flex: 1, paddingHorizontal: 6 }}>
        <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 16, color: theme.fg }}>{pageTitle(active)}</Text>
        <Text numberOfLines={1} ellipsizeMode="middle" style={{ ...fontStyle(), fontSize: 12, color: theme.fg2 }}>{new URL(active.url).origin}</Text>
      </View>
      {active.loading && <Spinner />}
      <Action icon={X} label="タブを閉じる" onPress={() => browserStore.closeTab(active.id)} />
    </View>
    {tabs.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 14, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
      {tabs.map(tab => {
        const selected = tab.id === active.id;
        return <View key={tab.id} style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 18,
          backgroundColor: selected ? theme.inv : theme.fill }}>
          <Tap accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={pageTitle(tab)} haptic="selection"
            onPress={() => browserStore.activate(tab.id)} style={{ minHeight: 40, maxWidth: 156, justifyContent: 'center', paddingLeft: 14 }}>
            <Text numberOfLines={1} style={{ ...fontStyle('500'), fontSize: 13, color: selected ? theme.invfg : theme.fg }}>{pageTitle(tab)}</Text>
          </Tap>
          <Tap accessibilityLabel={`${pageTitle(tab)} のタブを閉じる`} onPress={() => browserStore.closeTab(tab.id)}
            style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
            <X size={16} color={selected ? theme.invfg : theme.fg2} />
          </Tap>
        </View>;
      })}
    </ScrollView>}
  </>;
}

function Page({ tab, visible }: { tab: BrowserTab; visible: boolean }) {
  const { theme } = useTheme();
  const { id, sessionId, canGoBack, canGoForward } = tab;
  const web = useRef<WebView<object>>(null);
  // Never feed navigation updates into source. Only a dead renderer needs a new WebView.
  const [mount, setMount] = useState(() => ({ key: 0, source: { uri: tab.requestedUrl } }));
  const [crashed, setCrashed] = useState(false);
  const [progress, setProgress] = useState(0);
  useEffect(() => registerPageReader(id, script => web.current?.injectJavaScript(script)), [id, mount]);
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
  function reload() {
    browserStore.patchTab(id, { loading: true, error: null });
    if (crashed) {
      setMount({ key: mount.key + 1, source: { uri: tab.url } });
      setCrashed(false);
    } else web.current?.reload();
  }
  function confirmClear() {
    Alert.alert('ブラウザデータを消去', '内蔵ブラウザ全体のキャッシュ、このタブの履歴と現在のサイトのローカル・セッションストレージを消去し、再読み込みします。Cookie やログイン状態は残る場合があります。', [
      { text: 'キャンセル', style: 'cancel' },
      { text: '消去', style: 'destructive', onPress: () => {
        const view = web.current;
        if (!view) return;
        view.clearCache(true);
        view.clearHistory?.();
        view.injectJavaScript('try{localStorage.clear();sessionStorage.clear()}catch(e){};true;');
        reload();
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
        onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
          const reason = blockedNavigation(url, isTopFrame);
          if (reason) browserStore.setNotice(sessionId, reason);
          return !reason;
        }}
        onNavigationStateChange={({ url, title, canGoBack, canGoForward }) =>
          browserStore.patchTab(id, { url, title: title || '', canGoBack, canGoForward })}
        onLoadStart={e => {
          // Android also reports history.pushState here, without a matching load end.
          setProgress(0);
          browserStore.patchTab(id, { loading: e.nativeEvent.loading, error: null });
        }}
        onLoadProgress={e => setProgress(e.nativeEvent.progress)}
        onLoadEnd={() => browserStore.patchTab(id, { loading: false })}
        onError={e => { e.preventDefault(); fail('ページを読み込めませんでした'); }}
        onHttpError={e => fail(`ページを読み込めませんでした（HTTP ${e.nativeEvent.statusCode}）`)}
        onRenderProcessGone={() => {
          setCrashed(true);
          browserStore.patchTab(id, { loading: false, canGoBack: false, canGoForward: false, error: 'ページの表示が中断されました' });
        }}
        onMessage={e => handlePageMessage(id, e.nativeEvent.data)} />
      {visible && tab.loading && <View pointerEvents="none" style={{ position: 'absolute', top: 0, height: 2,
        width: `${progress * 100}%`, backgroundColor: theme.blue }} />}
      {visible && tab.error && <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center',
        backgroundColor: theme.bg, padding: 24, gap: 16 }]}>
        <Text accessibilityRole="alert" style={{ ...fontStyle('500'), fontSize: 15, color: theme.fg }}>{tab.error}</Text>
        <PrimaryButton label="再読み込み" onPress={reload} />
      </View>}
    </View>
    {visible && <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 4,
      borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.line }}>
      <Action icon={ChevronLeft} label="戻る" disabled={!canGoBack} onPress={() => web.current?.goBack()} />
      <Action icon={ChevronRight} label="進む" disabled={!canGoForward} onPress={() => web.current?.goForward()} />
      {tab.loading ? <Action icon={Square} label="停止" onPress={() => {
        web.current?.stopLoading();
        browserStore.patchTab(id, { loading: false });
      }} /> : <Action icon={RotateCw} label="再読み込み" onPress={reload} />}
      <Action icon={ExternalLink} label="外部ブラウザで開く" onPress={() => {
        void openBrowserAsync(tab.url).catch(() => browserStore.setNotice(sessionId, '外部ブラウザを開けませんでした'));
      }} />
      <Action icon={Trash2} label="ブラウザデータを消去" disabled={crashed} onPress={confirmClear} />
    </View>}
  </View>;
}

export function BrowserHost() {
  const { theme } = useTheme();
  const state = useSyncExternalStore(browserStore.subscribe, browserStore.getSnapshot);
  if (!state.tabs.length) return null;
  const session = state.shownSessionId;
  const tabs = state.tabs.filter(tab => tab.sessionId === session);
  const active = session ? tabs.find(tab => tab.id === state.activeTabBySession.get(session)) : undefined;
  return <SafeAreaView style={[StyleSheet.absoluteFill, { opacity: active ? 1 : 0, backgroundColor: theme.bg }]}
    pointerEvents={active ? 'auto' : 'none'} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    accessibilityElementsHidden={!active}>
    {active && <Header active={active} tabs={tabs} />}
    {active && <BrowserNotice message={state.notice.get(active.sessionId)} />}
    <View style={{ flex: 1 }}>
      {state.tabs.map(tab => <Page key={tab.id} tab={tab} visible={active?.id === tab.id} />)}
    </View>
  </SafeAreaView>;
}
