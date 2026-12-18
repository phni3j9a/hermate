// D-McpDetail: one MCP server on the gateway — its state and a test, the browser sign-in for OAuth servers (the gateway
// redirects to its own 127.0.0.1, which a phone cannot open, so the address the browser ends on can be pasted back),
// how it connects, an API key, the tools the last test or sign-in listed, and deleting it. There is no RPC to switch a
// server or its tools on and off, so the mock's switches are left out.
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, ConfirmDialog, EmptyState, HeaderBack, KeyValue, ListRow, PressableRow, ScreenHeader, Separator, Spinner, Tap, useHeaderPad,
} from '../../components';
import {
  connectorProfile, describeError, FlowCancelled, relayMcpRedirect, removeMcpServer, runMcpOauth, setMcpApiKey, testMcpServer,
  type McpProbeTool,
} from '../../hermes/connectors/connectors-api';
import { mcpAuthLabel, mcpBadge, mcpPhase, mcpTransportLabel, type Badge } from '../../hermes/connectors/connectors-format';
import { useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, MONO, TABULAR_NUMS, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { KeyboardSheet } from '../vault/parts';
import { Icon } from './icons';
import {
  DangerLink, Field, McpTile, Loading, MainButton, Note, Notice, RowPill, Section, StatusLine, Waiting,
} from './parts';
import { openInBrowser, useMcpServers } from './use-connectors';

const FIRST_TOOLS = 12;

type Probe =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'ok'; tools: number; signedIn?: boolean }
  | { kind: 'down'; error: string | null }
  | { kind: 'auth' };

type SignIn = { step: 'idle' | 'waiting'; sessionId: string | null; error: string | null };
const SIGNED_OUT: SignIn = { step: 'idle', sessionId: null, error: null };

export function McpDetailScreen({ navigation, route }: RootScreenProps<'McpDetail'>) {
  return <McpDetail key={JSON.stringify([route.params.profile, route.params.name])} navigation={navigation} route={route} />;
}

function McpDetail({ navigation, route }: RootScreenProps<'McpDetail'>) {
  const { name, profile } = route.params;
  const p = connectorProfile(profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const mcp = useMcpServers(profile);
  const server = mcp.data?.servers.find((s) => s.name === name);
  const runtime = mcp.data?.runtime[name];
  const phase = mcpPhase(server, runtime);

  const [probe, setProbe] = useState<Probe>({ kind: 'idle' });
  const [probeError, setProbeError] = useState<string | null>(null);
  const [tools, setTools] = useState<McpProbeTool[] | null>(null);
  const [allTools, setAllTools] = useState(false);
  const [signIn, setSignIn] = useState<SignIn>(SIGNED_OUT);
  const [pasted, setPasted] = useState('');
  const [relay, setRelay] = useState<{ busy: boolean; sent: boolean; error: string | null }>({ busy: false, sent: false, error: null });
  const [keyOpen, setKeyOpen] = useState(false);
  const [key, setKey] = useState('');
  // a stdio server reads its key from an env var it names; empty = the gateway's MCP_<NAME>_API_KEY
  const [envVar, setEnvVar] = useState('');
  const badEnv = !!envVar.trim() && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envVar.trim());
  const [keyState, setKeyState] = useState<{ busy: boolean; saved: boolean; error: string | null }>({ busy: false, saved: false, error: null });
  const [ask, setAsk] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  // ---------------------------------------------------------------- test
  const { reload } = mcp;
  const runTest = useCallback(() => {
    setTools(null);
    setAllTools(false);
    setProbe({ kind: 'testing' });
    setProbeError(null);
    testMcpServer(client, name, p).then(
      (r) => {
        if (r.ok) {
          setTools(r.tools);
          setProbe({ kind: 'ok', tools: r.tools.length });
        } else {
          setProbe(r.oauth_needed && !r.oauth_tokens_present ? { kind: 'auth' } : { kind: 'down', error: r.error ?? null });
        }
        void reload();
      },
      (e: unknown) => {
        setProbe({ kind: 'idle' });
        setProbeError(describeError(e, 'テストできませんでした'));
      },
    );
  }, [client, name, p, reload]);
  const autoTested = useRef(false);
  useEffect(() => {
    if (!autoTested.current && phase === 'connected' && mcp.connected && probe.kind === 'idle' && !probeError) {
      autoTested.current = true;
      runTest();
    }
  }, [phase, mcp.connected, probe.kind, probeError, runTest]);

  // ---------------------------------------------------------------- OAuth sign-in
  const authorize = useStepUp(p, name, server, mcp.connected, signIn, pasted, keyOpen, key, envVar, ask);
  const startSignIn = async () => {
    if (!await authorize('MCP サーバーにサインインする')) return;
    run.current?.abort();
    const ac = new AbortController();
    run.current = ac;
    setSignIn({ step: 'waiting', sessionId: null, error: null });
    setRelay({ busy: false, sent: false, error: null });
    setPasted('');
    runMcpOauth(client, name, {
      profile: p, openUrl: openInBrowser, signal: ac.signal,
      onStarted: (sessionId) => { if (run.current === ac) setSignIn((s) => ({ ...s, sessionId })); },
    }).then(
      (listed) => {
        if (run.current !== ac) return;
        run.current = null;
        setSignIn(SIGNED_OUT);
        setPasted('');
        setTools(listed);
        setProbe({ kind: 'ok', tools: listed.length, signedIn: true });
        void mcp.reload();
      },
      (e: unknown) => {
        if (run.current !== ac) return;
        run.current = null;
        setSignIn({ ...SIGNED_OUT, error: e instanceof FlowCancelled ? null : describeError(e, 'サインインできませんでした') });
      },
    );
  };
  const stopSignIn = () => {
    const ac = run.current;
    run.current = null;
    ac?.abort();
    setSignIn(SIGNED_OUT);
    setPasted('');
  };
  const sendRedirect = async () => {
    if (!signIn.sessionId || !pasted.trim() || relay.busy) return;
    if (!await authorize('MCP サーバーの認証を完了する')) return;
    setRelay({ busy: true, sent: false, error: null });
    relayMcpRedirect(client, name, signIn.sessionId, pasted, p).then(
      () => setRelay({ busy: false, sent: true, error: null }),
      (e: unknown) => setRelay({ busy: false, sent: false, error: describeError(e, '送信できませんでした') }),
    );
  };
  const paste = () => {
    Clipboard.getStringAsync().then((t) => setPasted(t.trim()), () => {});
  };

  // ---------------------------------------------------------------- API key, delete
  const closeKey = () => { setKeyOpen(false); setKey(''); setEnvVar(''); };
  const saveKey = async () => {
    if (!mcp.connected || !key.trim() || keyState.busy || badEnv) return;
    if (!await authorize('MCP サーバーの API キーを保存する')) return;
    setKeyState(s => ({ ...s, busy: true, error: null }));
    setMcpApiKey(client, name, key.trim(), p, server?.command ? envVar : undefined).then(
      () => {
        closeKey();
        setKeyState({ busy: false, saved: true, error: null });
        void mcp.reload();
      },
      (e: unknown) => setKeyState(s => ({ ...s, busy: false, error: describeError(e, 'キーを保存できませんでした') })),
    );
  };
  const remove = async () => {
    if (!await authorize('MCP サーバーを削除する')) return;
    setAsk(false);
    setRemoving(true);
    setFailure(null);
    removeMcpServer(client, name, p).then(
      () => { void mcp.reload(); navigation.goBack(); },
      (e: unknown) => { setRemoving(false); setFailure(describeError(e, '削除できませんでした')); },
    );
  };

  const back = <HeaderBack label="Connectors に戻る" onPress={() => navigation.goBack()} />;
  const refresh = (
    <RefreshControl refreshing={mcp.refreshing} onRefresh={() => void mcp.refresh()} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  if (!server) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView showsVerticalScrollIndicator={false} refreshControl={refresh} contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingHorizontal: 16, paddingBottom: 24 + insets.bottom }}>
          {mcp.data ? (
            <EmptyState icon="circle-alert" title="サーバーが見つかりません" body={'削除されたか、\n名前が変わった可能性があります。'} />
          ) : !mcp.connected ? (
            <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、このサーバーの状態を表示します。" />
          ) : mcp.error ? (
            <EmptyState icon="circle-alert" title="読み込めませんでした" body={mcp.error}>
              <View style={{ marginTop: 16 }}><RowPill label="もう一度試す" icon="refresh-cw" onPress={() => void mcp.reload()} /></View>
            </EmptyState>
          ) : <Loading style={{ flex: 1 }} />}
        </ScrollView>
        <ScreenHeader title={name} left={back} />
      </View>
    );
  }

  const plugin = server.source === 'plugin';
  // oauth.start refuses plugin servers (their config is the plugin's), so they get no sign-in button
  const needsAuth = !plugin && (probe.kind === 'auth' || (phase === 'auth' && probe.kind !== 'ok'));
  const status: Badge | null = probe.kind === 'ok'
    ? { tone: 'ok', label: `${probe.signedIn ? 'サインインしました' : '正常です'} · ツール ${probe.tools}`, attention: false }
    : probe.kind === 'down' ? { tone: 'error', label: '接続できません', attention: true }
      : probe.kind === 'auth' ? mcpBadge('auth')
        : probe.kind === 'testing' ? null : mcpBadge(phase, runtime?.tools ?? 0);
  const busy = probe.kind === 'testing' || signIn.step === 'waiting';
  const where = server.command ? [server.command, ...server.args].join(' ') : server.url ?? '';
  const showKey = !plugin && (!!server.command || server.auth !== 'oauth');
  const keyStatus = server.auth === 'header' || keyState.saved ? '設定済み' : server.command && server.env.length ? '環境変数を編集' : '未設定';
  const shownTools = tools ? (allTools ? tools : tools.slice(0, FIRST_TOOLS)) : [];
  const body = { ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 } as const;
  const note = { ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" refreshControl={refresh}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        {!mcp.connected || failure || probeError ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            {!mcp.connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
            {probeError ? <Notice tone="error" text={probeError} action="再試行" onAction={runTest} /> : null}
            {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
          </View>
        ) : null}

        {/* ---------------------------------------------------------------- status */}
        <Card>
          <View accessibilityLiveRegion="polite" style={{ minHeight: 72, paddingLeft: 16, paddingRight: busy ? 16 : 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <McpTile name={server.name} onCard />
            <View accessible style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{server.name}</Text>
              {status ? <StatusLine badge={status} small /> : <Waiting label="確認しています…" small />}
            </View>
            {busy ? null : <RowPill label="テスト" icon="activity" onCard disabled={!mcp.connected} accessibilityLabel={`${server.name} をテスト`} onPress={runTest} />}
          </View>

          {needsAuth ? (
            <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}>
              {signIn.step === 'waiting' ? (
                <>
                  <View accessibilityRole="progressbar" accessibilityLabel="ブラウザでの許可を待っています"
                    style={{ paddingTop: 4, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Spinner size={18} />
                    <Text style={{ flex: 1, fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>ブラウザでの許可を待っています</Text>
                  </View>
                  <Text style={body}>
                    {'サインインのあと、ブラウザが「接続できません」と\n表示したら、そのページのアドレスをコピーして\nここに貼り付けてください。'}
                  </Text>
                  <Field flat mono label="ブラウザに表示されたアドレスを貼り付け" value={pasted} onChangeText={setPasted}
                    placeholder="http://127.0.0.1:…/callback?code=…" autoCapitalize="none" autoCorrect={false} autoComplete="off"
                    keyboardType="url" returnKeyType="send" onSubmitEditing={sendRedirect}
                    right={
                      <Tap accessibilityLabel="クリップボードから貼り付け" onPress={paste}
                        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="clipboard-paste" size={18} strokeWidth={2} color={theme.fg2} />
                      </Tap>
                    } />
                  {relay.error ? <Notice tone="error" text={relay.error} /> : null}
                  {relay.sent ? <Note icon="check">受け付けました。サインインを確かめています…</Note> : null}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <MainButton label="やめる" tone="secondary" height={48} onPress={stopSignIn} style={{ flex: 1 }} />
                    <MainButton label="送信" height={48} busy={relay.busy} disabled={!pasted.trim() || !signIn.sessionId}
                      onPress={sendRedirect} style={{ flex: 1 }} />
                  </View>
                </>
              ) : (
                <>
                  <Text style={body}>{`${server.name} のツールを使うには、ブラウザで\nサインインして許可する必要があります。`}</Text>
                  {signIn.error ? <Notice tone="error" text={signIn.error} /> : null}
                  <MainButton label="ブラウザでサインイン" icon="external-link" height={48} disabled={!mcp.connected} onPress={startSignIn} />
                </>
              )}
            </View>
          ) : probe.kind === 'down' ? (
            <Notice tone="error" text={probe.error || 'サーバーから応答がありませんでした。URL と、サーバーが動いているかを確認してください。'} action="再試行" onAction={runTest} />
          ) : null}
        </Card>

        {/* ---------------------------------------------------------------- how it connects */}
        <Section title="接続" inset={4} style={{ marginTop: 8 }} />
        <Card>
          <View style={{ paddingVertical: 4, paddingHorizontal: 16 }}>
            <KeyValue label="つなぎ方" first>
              <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{mcpTransportLabel(server)}</Text>
            </KeyValue>
            {where ? (
              <KeyValue label={server.command ? 'コマンド' : 'URL'}>
                <Text numberOfLines={1} ellipsizeMode="middle" selectable
                  style={{ flexShrink: 1, fontFamily: MONO, fontSize: 13, lineHeight: 20, color: theme.fg }}>{where}</Text>
              </KeyValue>
            ) : null}
            <KeyValue label="認証">
              <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{mcpAuthLabel(server)}</Text>
            </KeyValue>
          </View>
          {showKey ? (
            <>
              <Separator />
              <ListRow label="API キー" value={keyStatus} onPress={keyState.busy ? undefined : () => {
                setKeyState(s => ({ ...s, error: null }));
                setKeyOpen(true);
              }} />
            </>
          ) : null}
        </Card>
        {plugin ? <Note icon="puzzle" style={{ marginTop: 8 }}>{`プラグイン ${server.plugin ?? ''} が追加したサーバーです。ここでは変更や削除はできません。`}</Note> : null}

        {/* ---------------------------------------------------------------- tools */}
        <Section title="ツール" aside={tools ? `${tools.length}` : undefined} inset={4} style={{ marginTop: 8 }} />
        {probe.kind === 'testing' ? <Loading /> : tools && tools.length ? (
          <Card>
            {shownTools.map((t, i) => (
              <React.Fragment key={t.name}>
                {i ? <Separator /> : null}
                <View accessible style={{ minHeight: 60, paddingHorizontal: 16, paddingVertical: 9, justifyContent: 'center', gap: 2 }}>
                  <Text numberOfLines={1} style={{ ...fontStyle('500', true), fontSize: 14, lineHeight: 20, color: theme.fg }}>{t.name}</Text>
                  {t.description ? <Text numberOfLines={2} style={note}>{t.description}</Text> : null}
                </View>
              </React.Fragment>
            ))}
            {tools.length > FIRST_TOOLS ? (
              <>
                <Separator />
                <PressableRow onPress={() => setAllTools((v) => !v)} accessibilityState={{ expanded: allTools }}
                  style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                  <Text style={{ ...TABULAR_NUMS, fontSize: 15, ...fontStyle('600'), color: theme.fg }}>{allTools ? '少なく表示' : `すべて表示（${tools.length}）`}</Text>
                  <View style={{ transform: [{ rotate: allTools ? '180deg' : '0deg' }] }}>
                    <Icon name="chevron-down" size={16} strokeWidth={2.2} color={theme.fg2} />
                  </View>
                </PressableRow>
              </>
            ) : null}
          </Card>
        ) : !tools && (phase === 'connected' || probeError || probe.kind === 'down') ? null : (
          <View style={{ borderRadius: 22, backgroundColor: theme.fill, padding: 16 }}>
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>
              {tools ? 'このサーバーにはツールがありません。' : 'つながると、使えるツールがここに並びます。'}
            </Text>
          </View>
        )}

        {plugin ? null : (
          <DangerLink label="このサーバーを削除" icon="trash-2" busy={removing} onPress={() => setAsk(true)} style={{ marginTop: 12 }} />
        )}
      </ScrollView>

      <ScreenHeader title={server.name} left={back} />

      <KeyboardSheet visible={keyOpen} title="API キー" onClose={keyState.busy ? () => {} : closeKey}>
        <View style={{ gap: 10, marginTop: 8 }}>
          {server.command ? (
            <Field flat mono label="環境変数名" value={envVar} onChangeText={setEnvVar} error={badEnv}
              placeholder="例: SERVICE_TOKEN（空欄なら既定の名前）"
              autoCapitalize="characters" autoCorrect={false} autoComplete="off" />
          ) : null}
          <Field flat mono label={server.auth === 'header' ? '新しいキー' : 'キー'} value={key}
            onChangeText={setKey}
            placeholder="キーを貼り付け" secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off"
            importantForAutofill="no" textContentType="none" returnKeyType="done" onSubmitEditing={saveKey} />
          {keyState.error ? <Notice tone="error" text={keyState.error} /> : null}
          <Note icon="lock">{server.command && server.env.length ? `環境変数: ${server.env.join(', ')}`
            : 'キーはサーバーに保存され、保存したあとは表示されません。'}</Note>
          <MainButton label="保存" busy={keyState.busy} disabled={!key.trim() || badEnv || !mcp.connected} onPress={saveKey} />
        </View>
      </KeyboardSheet>
      <ConfirmDialog
        visible={ask}
        title={`${server.name} を削除しますか？`}
        body={'設定とサインイン情報を消します。\nこのサーバーのツールは、\nどの Agent も使えなくなります。'}
        confirmLabel="削除する"
        confirmIcon="trash-2"
        onCancel={() => setAsk(false)}
        onConfirm={remove}
      />
    </KeyboardAvoidingView>
  );
}
