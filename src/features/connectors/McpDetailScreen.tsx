// D-McpDetail: one MCP server on the gateway — its state on the shared MockPage, the state-dependent bottom primary
// action (サインイン / API キーを設定 / 接続をテスト), the browser sign-in for OAuth servers (the gateway redirects to
// its own 127.0.0.1, which a phone cannot open, so the address the browser ends on can be pasted back), how it
// connects, the tools the last test or sign-in listed, an API key, and deleting it. Per-tool switches use the
// sessionless tools.configure RPC only when this screen's profile is the connected authority and the server has a
// plain config-managed literal exclude filter; otherwise the list stays read-only and says why. Every change is
// confirmed by reloading the server list.
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import {
  ConfirmDialog, EmptyState, FieldNote, KeyValue, MockPage, PressableRow, Spinner, SwitchRow, Tap,
} from '../../components';
import {
  connectorProfile, describeError, FlowCancelled, relayMcpRedirect, removeMcpServer, runMcpOauth, setMcpApiKey,
  testMcpServer, type McpProbeTool,
} from '../../hermes/connectors/connectors-api';
import { mcpAuthLabel, mcpBadge, mcpPhase, mcpTransportLabel, type Badge, type McpPhase } from '../../hermes/connectors/connectors-format';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, MONO, TABULAR_NUMS, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { KeyboardSheet } from '../vault/parts';
import { Icon } from './icons';
import {
  DangerLink, Field, IconTile, Loading, MainButton, McpTile, Note, Notice, PageSection, RowPill, StatusLine, Waiting,
} from './parts';
import {
  applyMcpToolToggle, mcpDeleteConfirmText, mcpToolEnabled, mcpToolErrorText, mcpToolOffText, mcpToolsPolicy, validEnvVarName,
} from './connector-logic';
import { openInBrowser, useMcpServers } from './use-connectors';

const FIRST_TOOLS = 12;

export type McpPrimaryAction = 'signin' | 'key' | 'test';

/** The bottom primary action for the server's real state (mock PAGES.mcp act). */
export function mcpPrimaryActionKind(input: {
  needsAuth: boolean;
  plugin: boolean;
  showKey: boolean;
  auth: string | null | undefined;
  phase: McpPhase;
  probeFailed: boolean;
  keySaved: boolean;
  hasEnv: boolean;
}): McpPrimaryAction {
  if (input.needsAuth) return 'signin';
  const keyAuth = input.auth === 'header' || input.hasEnv;
  if (!input.plugin && input.showKey && !input.keySaved && keyAuth && input.probeFailed) return 'key';
  return 'test';
}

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
  const client = useHermesClient();
  const auth = useAuthState();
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
  const badEnv = !validEnvVarName(envVar);
  const [keyState, setKeyState] = useState<{ busy: boolean; saved: boolean; error: string | null }>({ busy: false, saved: false, error: null });
  const [ask, setAsk] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [toolBusy, setToolBusy] = useState<string | null>(null);
  const [toolNotice, setToolNotice] = useState<{ tone: 'info' | 'error' | 'warn'; text: string } | null>(null);
  const toolPending = useRef(false);
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  // ---------------------------------------------------------------- test
  const { reload } = mcp;
  // The automatic fetch on open reuses cached live tools; only an explicit test bypasses the cache.
  const runTest = useCallback((refresh = false) => {
    if (toolPending.current) return;
    setTools(null);
    setAllTools(false);
    setToolNotice(null);
    setProbe({ kind: 'testing' });
    setProbeError(null);
    testMcpServer(client, name, p, refresh).then(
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
      runTest(false);
    }
  }, [phase, mcp.connected, probe.kind, probeError, runTest]);

  // ---------------------------------------------------------------- OAuth sign-in
  const authorize = useStepUp(p, name, server, mcp.connected, mcp.data, signIn, pasted, keyOpen, key, envVar, ask, tools,
    auth.state, auth.demo, auth.runtime, auth.profiles);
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
        setToolNotice(null);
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
  const openKey = () => { setKeyState((s) => ({ ...s, error: null })); setKeyOpen(true); };
  const saveKey = async () => {
    if (!mcp.connected || !key.trim() || keyState.busy || badEnv) return;
    if (!await authorize('MCP サーバーの API キーを保存する')) return;
    setKeyState((s) => ({ ...s, busy: true, error: null }));
    setMcpApiKey(client, name, key.trim(), p, server?.command ? envVar : undefined).then(
      () => {
        closeKey();
        setKeyState({ busy: false, saved: true, error: null });
        void mcp.reload();
      },
      (e: unknown) => setKeyState((s) => ({ ...s, busy: false, error: describeError(e, 'キーを保存できませんでした') })),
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

  const refresh = (
    <RefreshControl refreshing={mcp.refreshing} onRefresh={() => void mcp.refresh()}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const note = { ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const body = { ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 } as const;

  if (!server) {
    return (
      <MockPage
        title={name}
        onBack={() => navigation.goBack()}
        backLabel="連携に戻る"
        refreshControl={refresh}
      >
        {mcp.data ? (
          <EmptyState icon="circle-alert" title="サーバーが見つかりません" body={'削除されたか、\n名前が変わった可能性があります。'} />
        ) : !mcp.connected ? (
          <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、このサーバーの状態を表示します。" />
        ) : mcp.error ? (
          <EmptyState icon="circle-alert" title="読み込めませんでした" body={mcp.error}>
            <View style={{ marginTop: 12 }}><MainButton label="もう一度試す" tone="secondary" height={48} onPress={() => void mcp.reload()} /></View>
          </EmptyState>
        ) : <Loading />}
      </MockPage>
    );
  }

  const plugin = server.source === 'plugin';
  // oauth.start refuses plugin servers (their config is the plugin's), so they get no sign-in button
  const needsAuth = !plugin && (probe.kind === 'auth' || (phase === 'auth' && probe.kind !== 'ok'));
  const status: Badge | null = probe.kind === 'ok'
    ? { tone: 'ok', label: `${probe.signedIn ? 'サインインしました' : '正常です'} · ツール ${probe.tools}`, attention: false }
    : probe.kind === 'down' ? { tone: 'error', label: '接続できません', attention: true }
      : probe.kind === 'auth' ? mcpBadge('auth')
        : signIn.step === 'waiting' ? { tone: 'busy', label: 'サインインしています…', attention: false }
          : probe.kind === 'testing' ? null : mcpBadge(phase, runtime?.tools ?? 0);
  const busy = probe.kind === 'testing' || signIn.step === 'waiting' || toolBusy !== null;
  const where = server.command ? [server.command, ...server.args].join(' ') : server.url ?? '';
  const showKey = !plugin && (!!server.command || server.auth !== 'oauth');
  const keyStatus = server.auth === 'header' || keyState.saved ? '設定済み' : server.command && server.env.length ? '環境変数を編集' : '未設定';
  const shownTools = tools ? (allTools ? tools : tools.slice(0, FIRST_TOOLS)) : [];
  const toolPolicy = tools && tools.length
    ? mcpToolsPolicy({ snapshot: auth, profile: p, testMode: TEST_PROFILE_ONLY, server, tools })
    : null;
  const editableTools = toolPolicy && toolPolicy.editable ? toolPolicy : null;
  const primaryKind = mcpPrimaryActionKind({
    needsAuth, plugin, showKey, auth: server.auth, phase,
    probeFailed: probe.kind === 'down' || phase === 'failed',
    keySaved: keyState.saved, hasEnv: server.env.length > 0,
  });
  const toggleTool = async (toolName: string, enabled: boolean) => {
    if (!editableTools || toolPending.current) return;
    toolPending.current = true;
    setToolBusy(toolName);
    setToolNotice(null);
    try {
      if (!await authorize('MCP ツールの利用を変更する')) return;
      const result = await applyMcpToolToggle({
        getSnapshot: () => {
          const snap = client.getSnapshot();
          return { state: snap.state, demo: snap.demo, runtime: snap.runtime, profiles: snap.profiles };
        },
        writeRpc: (method, params) => client.writeRpc<unknown>(method, params),
        loadServers: async () => {
          const data = await reload();
          return data ? data.servers : null;
        },
      }, {
        profile: p, testMode: TEST_PROFILE_ONLY, serverName: server.name, toolName, enabled, probeTools: tools ?? [],
      });
      setToolNotice({ tone: result.ok ? (result.warning ? 'warn' : 'info') : 'error', text: result.message });
    } catch (e) {
      void reload();
      setToolNotice({ tone: 'error', text: mcpToolErrorText(e) });
    } finally {
      toolPending.current = false;
      setToolBusy(null);
    }
  };
  const probeOkNotice = probe.kind === 'ok' ? (
    <Notice tone="info" icon={probe.signedIn ? 'badge-check' : 'check'}
      text={probe.signedIn
        ? `サインインしました。ツールが ${probe.tools} 個見つかりました。`
        : `正常です。ツールが ${probe.tools} 個見つかりました。`}
      style={{ marginBottom: 12 }} />
  ) : null;
  const emptyTools = !tools && (phase === 'connected' || probeError || probe.kind === 'down');
  const act = primaryKind === 'signin' ? (
    signIn.step === 'waiting' ? null : {
      label: 'サインイン',
      onPress: () => { void startSignIn(); },
      disabled: !mcp.connected,
      icon: <Icon name="external-link" size={20} strokeWidth={2.2} color={theme.invfg} />,
    }
  ) : primaryKind === 'key' ? {
    label: 'API キーを設定',
    onPress: openKey,
    disabled: !mcp.connected || keyState.busy,
    busy: keyState.busy,
    icon: <Icon name="key-round" size={20} strokeWidth={2.2} color={theme.invfg} />,
  } : {
    label: '接続をテスト',
    onPress: () => runTest(true),
    disabled: !mcp.connected || busy,
    busy: probe.kind === 'testing',
    icon: <Icon name="activity" size={20} strokeWidth={2.2} color={theme.invfg} />,
  };
  const rowBase = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };

  return (
    <View style={{ flex: 1 }}>
      <MockPage
        title={server.name}
        onBack={() => navigation.goBack()}
        backLabel="連携に戻る"
        refreshControl={refresh}
        act={act}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <McpTile name={server.name} />
          <View accessibilityLiveRegion="polite" style={{ flex: 1, minWidth: 0 }}>
            {status ? <StatusLine badge={status} small /> : <Waiting label="確認しています…" small />}
          </View>
          {primaryKind === 'key' && !busy ? (
            <RowPill label="テスト" icon="activity" disabled={!mcp.connected}
              accessibilityLabel={`${server.name} の接続をテスト`} onPress={() => runTest(true)} />
          ) : null}
        </View>

        {!mcp.connected || probeError || failure ? (
          <View style={{ gap: 8, marginBottom: 12 }}>
            {!mcp.connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
            {probeError ? <Notice tone="error" text={probeError} action="再試行" onAction={() => runTest(true)} /> : null}
            {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
          </View>
        ) : null}

        {probeOkNotice}

        {needsAuth ? (
          signIn.step === 'waiting' ? (
            <View style={{ gap: 12, marginBottom: 12 }}>
              <View accessibilityRole="progressbar" accessibilityLabel="ブラウザでの許可を待っています"
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Spinner size={18} />
                <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>ブラウザでの許可を待っています</Text>
              </View>
              <Text style={body}>
                {'サインインのあと、ブラウザが「接続できません」と表示したら、そのページのアドレスをコピーしてここに貼り付けてください。'}
              </Text>
              <Field flat mono label="戻らないときは、ページのアドレスを貼り付け" value={pasted} onChangeText={setPasted}
                placeholder="http://127.0.0.1:…/callback?code=…" autoCapitalize="none" autoCorrect={false} autoComplete="off"
                keyboardType="url" returnKeyType="send" onSubmitEditing={() => void sendRedirect()}
                right={
                  <Tap accessibilityLabel="クリップボードから貼り付け" onPress={paste}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="clipboard-paste" size={19} strokeWidth={2} color={theme.fg2} />
                  </Tap>
                } />
              {relay.error ? <Notice tone="error" text={relay.error} /> : null}
              {relay.sent ? <Note icon="check">受け付けました。サインインを確かめています…</Note> : null}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <MainButton label="キャンセル" tone="secondary" height={50} onPress={stopSignIn} style={{ flex: 1 }} />
                <MainButton label="送る" height={50} busy={relay.busy} disabled={!pasted.trim() || !signIn.sessionId}
                  onPress={() => void sendRedirect()} style={{ flex: 1 }} />
              </View>
            </View>
          ) : (
            <View style={{ gap: 10, marginBottom: 12 }}>
              <Notice tone="warn" text={`${server.name} のツールを使うには、ブラウザでサインインして許可する必要があります。`} />
              {signIn.error ? <Notice tone="error" text={signIn.error} /> : null}
            </View>
          )
        ) : probe.kind === 'down' ? (
          <Notice tone="error" text={probe.error || 'サーバーから応答がありませんでした。URL と、サーバーが動いているかを確認してください。'}
            style={{ marginBottom: 12 }} />
        ) : null}

        {/* ---------------------------------------------------------------- how it connects */}
        <View style={{ marginTop: needsAuth || probe.kind === 'down' ? 4 : 0 }}>
          <KeyValue label="接続方法" first>
            <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{mcpTransportLabel(server)}</Text>
          </KeyValue>
          {where ? (
            <KeyValue label={server.command ? 'コマンド' : 'アドレス'}>
              <Text numberOfLines={1} ellipsizeMode="middle" selectable
                style={{ flexShrink: 1, fontFamily: MONO, fontSize: 13, lineHeight: 20, color: theme.fg }}>{where}</Text>
            </KeyValue>
          ) : null}
          <KeyValue label="認証">
            <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{mcpAuthLabel(server)}</Text>
          </KeyValue>
        </View>

        {plugin ? <Note icon="puzzle" style={{ marginTop: 8 }}>{`プラグイン ${server.plugin ?? ''} が追加したサーバーです。ここでは変更や削除はできません。`}</Note> : null}

        {/* ---------------------------------------------------------------- tools */}
        <PageSection title={tools ? `ツール ${tools.length} 個` : 'ツール'} style={{ marginTop: 22 }} />
        {toolNotice ? (
          <Notice tone={toolNotice.tone} text={toolNotice.text} action="閉じる" onAction={() => setToolNotice(null)}
            style={{ marginBottom: 10 }} />
        ) : null}
        {probe.kind === 'testing' ? <Loading style={{ minHeight: 100 }} /> : tools && tools.length ? (
          <>
            {shownTools.map((t, i) => (
              <React.Fragment key={t.name}>
                {i ? <View style={{ height: 1, backgroundColor: theme.line }} /> : null}
                {editableTools ? (
                  <SwitchRow label={t.name} description={t.description || undefined}
                    value={mcpToolEnabled(editableTools, t.name)}
                    disabled={toolBusy !== null || !mcp.connected}
                    onValueChange={(on) => void toggleTool(t.name, on)} />
                ) : (
                  <View accessible accessibilityLabel={t.description ? `${t.name}、${t.description}` : t.name}
                    style={{ minHeight: 54, paddingVertical: 9, justifyContent: 'center', gap: 2 }}>
                    <Text numberOfLines={1} style={{ ...fontStyle('400', true), fontSize: 14, lineHeight: 20, color: theme.fg }}>{t.name}</Text>
                    {t.description ? <Text numberOfLines={2} style={note}>{t.description}</Text> : null}
                  </View>
                )}
              </React.Fragment>
            ))}
            {tools.length > FIRST_TOOLS ? (
              <PressableRow onPress={() => setAllTools((v) => !v)} accessibilityState={{ expanded: allTools }}
                accessibilityLabel={allTools ? '少なく表示' : `すべて表示、${tools.length} 件`}
                style={{ minHeight: 52, borderTopWidth: 1, borderTopColor: theme.line, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                <Text style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{allTools ? '少なく表示' : `すべて表示（${tools.length}）`}</Text>
                <View style={{ transform: [{ rotate: allTools ? '180deg' : '0deg' }] }}>
                  <Icon name="chevron-down" size={16} strokeWidth={2.2} color={theme.fg2} />
                </View>
              </PressableRow>
            ) : null}
            {toolPolicy ? (
              <Note style={{ marginTop: 8 }}>{toolPolicy.editable ? mcpToolOffText(p) : toolPolicy.message}</Note>
            ) : null}
          </>
        ) : emptyTools ? null : (
          <View style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 16 }}>
            <Text style={{ ...body, textAlign: 'center' }}>
              {tools ? 'このサーバーにはツールがありません。'
                : needsAuth ? 'サインインすると、使えるツールがここに並びます。'
                  : 'つながると、使えるツールがここに並びます。'}
            </Text>
          </View>
        )}

        {showKey ? (
          <PressableRow accessibilityLabel={`API キー、${keyStatus}`} accessibilityState={{ disabled: keyState.busy }} disabled={keyState.busy}
            onPress={openKey}
            style={[rowBase, { marginTop: 18, borderTopWidth: 1, borderTopColor: theme.line }]}>
            <IconTile icon="key-square" />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>API キー</Text>
              {server.command && server.env.length ? <Text numberOfLines={1} style={note}>{`環境変数: ${server.env.join(', ')}`}</Text> : null}
            </View>
            <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{keyStatus}</Text>
            <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
          </PressableRow>
        ) : null}

        {plugin ? null : (
          <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
            <DangerLink row label="このサーバーを削除" icon="trash-2" busy={removing} onPress={() => setAsk(true)} style={{ alignSelf: 'stretch' }} />
          </View>
        )}
      </MockPage>

      <KeyboardSheet visible={keyOpen} title="API キー" onClose={keyState.busy ? () => {} : closeKey}>
        <View style={{ gap: 10, marginTop: 8 }}>
          {server.command ? (
            <Field flat mono label="環境変数名" value={envVar} onChangeText={setEnvVar} error={badEnv}
              placeholder="例: SERVICE_TOKEN（空欄なら既定の名前）"
              autoCapitalize="characters" autoCorrect={false} autoComplete="off">
              {badEnv ? <FieldNote alert>英数字と _ で入力してください</FieldNote> : <FieldNote>空欄なら既定の名前を使います</FieldNote>}
            </Field>
          ) : null}
          <Field flat mono label={server.auth === 'header' ? '新しいキー' : 'キー'} value={key}
            onChangeText={setKey}
            placeholder="キーを貼り付け" secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off"
            importantForAutofill="no" textContentType="none" returnKeyType="done" onSubmitEditing={() => void saveKey()} />
          {keyState.error ? <Notice tone="error" text={keyState.error} /> : null}
          <Note icon="lock">{server.command && server.env.length ? `環境変数: ${server.env.join(', ')}`
            : 'キーはサーバーに保存され、保存したあとは表示されません。'}</Note>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
            <MainButton label="キャンセル" tone="secondary" height={50} disabled={keyState.busy} onPress={closeKey} style={{ flex: 1 }} />
            <MainButton label="保存" height={50} busy={keyState.busy} disabled={!key.trim() || badEnv || !mcp.connected}
              onPress={() => void saveKey()} style={{ flex: 1.4 }} />
          </View>
        </View>
      </KeyboardSheet>
      <ConfirmDialog
        visible={ask}
        title={`${server.name} を削除しますか？`}
        body={mcpDeleteConfirmText(p)}
        confirmLabel="削除する"
        confirmIcon="trash-2"
        onCancel={() => setAsk(false)}
        onConfirm={() => void remove()}
      />
    </View>
  );
}
