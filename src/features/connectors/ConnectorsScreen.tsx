// D-Connectors: the apps linked through the Nous portal, the gateway's MCP servers and the way to passwords & keys.
// Following design/mock/js/hub.js PAGES.connect on the shared MockPage: search and the すべて / 接続済み / 要確認 N
// pills at the top of the paper slab, 要確認 notices for anything needing the person, then アプリ / MCP サーバー rows,
// パスワードとログイン (external managers aggregated into one row that opens the existing Managers screen) and 追加.
// No faces are drawn here: app ownership is not in the connectors RPC, so only real values (names, counts, states) show.
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, RefreshControl, ScrollView, Text, View } from 'react-native';
import {
  EmptyState, HeaderCircleButton, MockPage, PillRow, PressableRow, useDockPad,
} from '../../components';
import {
  appBadge, categoryLabel, linkedApps, managerSummary, mcpBadge, mcpPhase,
} from '../../hermes/connectors/connectors-format';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { apiKeyGroups } from '../../hermes/vault/providers-api';
import { SOURCE_STATE_LABEL } from '../../hermes/vault/vault-api';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { useEnvKeys, useVault, useVaultSources } from '../vault/use-vault';
import { Icon } from './icons';
import {
  Blank, Chip, IconTile, Loading, Logo, McpTile, Note, Notice, NOUS_NEEDED, PageSection, SearchField, StatusLine,
  TwoLine,
} from './parts';
import {
  catalogSearchResults, connectorCounts, CONNECT_FILTERS, filterConnectorRows, passwordVisibility,
  showAddSection, showConnectAction, type ConnectFilter, type ConnectorAppRow as AppRow, type ConnectorMcpRow as McpRow,
} from './connector-logic';
import { useApps, useMcpServers } from './use-connectors';

export function ConnectorsScreen({ route }: MainTabScreenProps<'ConnectTab'> | HubStackScreenProps<'HubConnect'>) {
  const navigation = useNavigation();
  const { theme } = useTheme();
  const padTabs = useDockPad('dockt');
  const inHub = route.name === 'HubConnect';
  const apps = useApps();
  const mcp = useMcpServers();
  const vault = useVault();
  const sources = useVaultSources();
  const envKeys = useEnvKeys();
  const { source, lockedCount } = managerSummary(sources.data ?? []);
  const locked = source?.state === 'locked';
  const loginCount = vault.data?.filter((e) => e.kind === 'login').length;
  const keyCount = envKeys.data && !envKeys.error ? apiKeyGroups(envKeys.data).set.length : null;
  const vaultSub = loginCount == null ? (vault.error ? '読み込めません' : 'ログイン')
    : loginCount ? `ログイン ${loginCount} 件` : '空';
  const keySub = keyCount == null ? (envKeys.error ? '読み込めません' : 'キーを管理') : `${keyCount} 件`;
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<ConnectFilter>('all');
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { scroller.current?.scrollTo({ y: 0, animated: false }); }, [mode]);
  // back from 接続済み / 要確認 returns to すべて (only while this tab is shown)
  useFocusEffect(useCallback(() => {
    if (mode === 'all') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setMode('all'); return true; });
    return () => sub.remove();
  }, [mode]));

  const appRows = useMemo<AppRow[]>(
    () => (apps.data?.available ? linkedApps(apps.data.items) : []).map((item) => ({ item, badge: appBadge(item.phase, item.accounts.length) })),
    [apps.data],
  );
  const mcpRows = useMemo<McpRow[]>(() => (mcp.data?.servers ?? []).map((server) => {
    const runtime = mcp.data?.runtime[server.name];
    const phase = mcpPhase(server, runtime);
    return { server, phase, badge: mcpBadge(phase, runtime?.tools ?? 0) };
  }), [mcp.data]);
  const counts = connectorCounts(appRows, mcpRows, lockedCount);
  const warnApps = appRows.filter((r) => r.badge.attention);
  const warnMcp = mcpRows.filter((r) => r.badge.attention);

  const reloadAll = () => { void apps.reload(); void mcp.reload(); };
  const refreshAll = () => { void apps.refresh(); void mcp.refresh(); void vault.refresh(); void sources.refresh(); void envKeys.refresh(); };
  const toCatalog = () => navigation.navigate('Catalog', {});
  const toMcpAdd = () => navigation.navigate('McpAdd', {});
  const toManagers = () => navigation.navigate('Managers', {});
  const toVault = () => navigation.navigate('Vault', {});
  const toApp = (slug: string) => navigation.navigate('AppDetail', { slug });
  const toMcp = (name: string) => navigation.navigate('McpDetail', { name });

  const settings = <HeaderCircleButton icon="settings" label="設定" onPress={() => navigation.navigate('Settings')} />;

  const refresh = (
    <RefreshControl refreshing={apps.refreshing || mcp.refreshing || vault.refreshing || sources.refreshing || envKeys.refreshing}
      onRefresh={refreshAll} colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const connected = apps.connected;
  const loaded = !!apps.data && !!mcp.data;
  const error = connected ? apps.error ?? mcp.error : null;
  const testNote = TEST_PROFILE_ONLY ? <Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} の設定を表示しています`}</Note> : null;
  const pending = connected && ((!apps.data && !apps.error) || (!mcp.data && !mcp.error));
  const initial = (!apps.data && !mcp.data && !error) || pending;

  const connectAction = showConnectAction(route.name, TEST_PROFILE_ONLY) && connected && !initial
    && !apps.error && apps.data?.available;

  // ---------------------------------------------------------------- the list
  const needle = q.trim();
  const filtered = filterConnectorRows(appRows, mcpRows, needle, mode);
  const externalManagers = (sources.data ?? []).filter((s) => s.external);
  const managerNames = externalManagers.map((s) => s.displayName).join('、');
  const managerTitle = managerNames || source?.displayName || '外部パスワード管理';
  const managerState = locked ? SOURCE_STATE_LABEL.locked : source ? SOURCE_STATE_LABEL[source.state] : sources.data ? '未設定' : '状態を確認';
  const managerDetail = managerNames ? `${managerNames}・${managerState}` : source ? `${source.displayName}・${managerState}` : sources.data ? '未設定' : sources.error ? '読み込めません' : 'パスワード管理';
  const pwd = passwordVisibility(mode, needle, { managerTitle, locked });
  const showAdd = showAddSection(mode, needle);
  const catalogMatches = apps.data?.available ? catalogSearchResults(apps.data.items, needle, mode) : [];
  const hasContent = filtered.apps.length > 0 || filtered.mcp.length > 0 || pwd.vault || pwd.manager || pwd.keys || catalogMatches.length > 0;
  const appUnavailable = !!apps.data && !apps.data.available;
  const nothing = mode === 'all' && !needle && loaded && !appRows.length && !mcpRows.length && !source && !vault.data?.length && !keyCount && !lockedCount;

  const rowBase = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const hairline = { borderTopWidth: 1, borderTopColor: theme.line };
  const chevron = <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />;

  const appRow = ({ item, badge }: AppRow, i: number) => (
    <PressableRow key={item.slug} onPress={() => toApp(item.slug)} accessibilityLabel={`${item.name}、${badge.label}`}
      style={[rowBase, i ? hairline : null]}>
      <Logo slug={item.slug} url={item.logoUrl} name={item.name} />
      <TwoLine title={item.name}>
        <View accessibilityLiveRegion="polite"><StatusLine small badge={badge} /></View>
      </TwoLine>
      {chevron}
    </PressableRow>
  );

  const mcpRow = ({ server, badge }: McpRow, i: number) => (
    <PressableRow key={server.name} onPress={() => toMcp(server.name)} accessibilityLabel={`${server.name}、${badge.label}`}
      style={[rowBase, i ? hairline : null]}>
      <McpTile name={server.name} />
      <TwoLine title={server.name}><StatusLine small badge={badge} /></TwoLine>
      {chevron}
    </PressableRow>
  );

  const managerSub = locked ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Icon name="lock" size={14} strokeWidth={2.2} color={theme.fg2} />
      <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{managerDetail}</Text>
    </View>
  ) : (
    <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{managerDetail}</Text>
  );

  const managerRow = (first: boolean) => (
    <PressableRow key="manager" onPress={toManagers} accessibilityLabel={`外部パスワード管理、${managerDetail}`}
      style={[rowBase, first ? null : hairline]}>
      <IconTile icon="key-round" />
      <TwoLine title="外部パスワード管理">{managerSub}</TwoLine>
      {chevron}
    </PressableRow>
  );

  const banners = mode === 'all' && !needle && counts.attention > 0 ? (
    <View style={{ gap: 8, marginTop: 12 }}>
      {warnApps.map(({ item, badge }) => (
        <Notice key={`app:${item.slug}`} tone="warn"
          text={<Text><Text style={{ ...fontStyle('700'), color: theme.fg }}>{item.name}</Text>{`　${badge.label}`}</Text>}
          action="確認" actionLabel={`${item.name}の詳細を確認`} onAction={() => toApp(item.slug)} />
      ))}
      {warnMcp.map(({ server, phase, badge }) => (
        <Notice key={`mcp:${server.name}`} tone="warn"
          text={<Text><Text style={{ ...fontStyle('700'), color: theme.fg }}>{server.name}</Text>{`　${badge.label}`}</Text>}
          action={phase === 'auth' ? 'サインイン' : '確認'} actionLabel={phase === 'auth' ? `${server.name}にサインイン` : `${server.name}の詳細を確認`}
          onAction={() => toMcp(server.name)} />
      ))}
      {source && locked ? (
        <Notice key="manager" tone="warn"
          text={<Text><Text style={{ ...fontStyle('700'), color: theme.fg }}>外部パスワード管理</Text>{`　${managerDetail}`}</Text>}
          action="解除" actionLabel="外部パスワード管理を開いてロックを解除"
          onAction={toManagers} />
      ) : null}
    </View>
  ) : null;

  const pwdKeysFirst = !pwd.vault && !pwd.manager;

  return (
    <MockPage
      title="連携"
      subtitle="メール、予定、ツールを利用できるようにします"
      onBack={inHub ? () => navigation.dispatch(BACK_TO_HUB) : undefined}
      backLabel={inHub ? '管理に戻る' : undefined}
      right={settings}
      act={connectAction ? {
        label: 'アプリを連携', onPress: toCatalog,
        icon: <Icon name="plus" size={22} strokeWidth={2.5} color={theme.invfg} />,
      } : null}
      refreshControl={refresh}
      scrollRef={scroller}
    >
      {initial ? (
        <>
          {!connected ? (
            <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、つないだアプリと\nMCP サーバーを表示します。'} style={{ paddingBottom: 24 }} />
          ) : <Loading />}
          {testNote}
        </>
      ) : (
        <>
          <SearchField flat height={50} value={q} onChangeText={setQ} placeholder="連携を検索" />
          <PillRow accessibilityLabel="絞り込み" style={{ marginTop: 8 }}>
            {CONNECT_FILTERS.map((f) => (
              <Chip key={f.value} label={f.label} count={f.value === 'warn' ? counts.attention : undefined}
                on={mode === f.value} onPress={() => setMode(f.value)} />
            ))}
          </PillRow>

          {!connected || error ? (
            <View style={{ gap: 8, marginTop: 12 }}>
              {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
              {error ? <Notice tone="error" text={error} action={error === NOUS_NEEDED ? '設定を開く' : '再試行'}
                onAction={error === NOUS_NEEDED ? () => navigation.navigate('Providers') : reloadAll} /> : null}
            </View>
          ) : null}

          {banners}

          {nothing ? (
            <Blank title="まだ何もつないでいません" style={{ paddingTop: 18 }}>
              メールや予定、ツール、ログイン情報を、エージェントが使えるようにします。
            </Blank>
          ) : null}

          {filtered.apps.length ? (
            <>
              <PageSection title="アプリ" />
              {filtered.apps.map((r, i) => appRow(r, i))}
            </>
          ) : appUnavailable && mode === 'all' && !needle ? (
            <>
              <PageSection title="アプリ" />
              <Note icon="info" style={{ paddingHorizontal: 0, marginTop: 2 }}>このサーバーではアプリの接続が使えません。MCP サーバーは追加できます。</Note>
            </>
          ) : null}

          {filtered.mcp.length ? (
            <>
              <PageSection title="MCP サーバー" />
              {filtered.mcp.map((r, i) => mcpRow(r, i))}
            </>
          ) : null}

          {catalogMatches.length ? (
            <>
              <PageSection title="アプリを探す" />
              {catalogMatches.map((item, i) => {
                const sub = item.description || categoryLabel(item.category);
                return (
                  <PressableRow key={item.slug} onPress={() => toApp(item.slug)}
                    accessibilityLabel={[item.name, sub, '詳細を開く'].filter(Boolean).join('、')} style={[rowBase, i ? hairline : null]}>
                    <Logo slug={item.slug} url={item.logoUrl} name={item.name} />
                    <TwoLine title={item.name}>{sub}</TwoLine>
                    {chevron}
                  </PressableRow>
                );
              })}
            </>
          ) : null}

          {pwd.vault || pwd.manager || pwd.keys ? (
            <>
              <PageSection title="パスワードとログイン" />
              {pwd.vault ? (
                <PressableRow key="vault" accessibilityLabel={`Hermes の保管庫、${vaultSub}`} onPress={toVault} style={rowBase}>
                  <IconTile icon="vault" />
                  <TwoLine title="Hermes の保管庫">{vaultSub}</TwoLine>
                  {chevron}
                </PressableRow>
              ) : null}
              {pwd.manager ? managerRow(!pwd.vault) : null}
              {pwd.keys ? (
                <PressableRow key="keys" onPress={() => navigation.navigate('ApiKeys')} accessibilityLabel={`API キー、${keySub}`}
                  style={[rowBase, pwdKeysFirst ? null : hairline]}>
                  <IconTile icon="key-square" />
                  <TwoLine title="API キー">{keySub}</TwoLine>
                  {chevron}
                </PressableRow>
              ) : null}
            </>
          ) : null}

          {showAdd ? (
            <>
              <PageSection title="追加" />
              <PressableRow onPress={toCatalog} accessibilityLabel="アプリを連携。カタログから選ぶ" style={rowBase}>
                <IconTile icon="plus" />
                <TwoLine title="アプリを連携" />
                {chevron}
              </PressableRow>
              <PressableRow onPress={toMcpAdd} accessibilityLabel="MCP サーバーを追加。アドレスやコマンドで追加" style={[rowBase, hairline]}>
                <IconTile icon="plus" />
                <TwoLine title="MCP サーバーを追加" />
                {chevron}
              </PressableRow>
            </>
          ) : null}

          {!hasContent ? (
            <Blank
              title={mode === 'warn' ? '確認が必要な連携はありません' : mode === 'linked' ? '接続済みの連携はありません' : '見つかりませんでした'}
              style={{ paddingTop: 26 }}>
              {mode === 'warn'
                ? (needle ? `「${needle}」に一致する、確認が必要な連携はありません。` : undefined)
                : mode === 'linked'
                  ? (needle ? `「${needle}」に一致する接続済みの連携はありません。` : 'アプリや MCP サーバーをつなぐと、ここに並びます。')
                  : `「${needle}」に一致する連携はありません。`}
            </Blank>
          ) : null}

          {testNote}
          {!inHub ? <View style={{ height: padTabs }} /> : null}
        </>
      )}
    </MockPage>
  );
}
