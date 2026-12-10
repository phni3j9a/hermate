// D-Connectors / D-ConnectorsEmpty: the apps linked through the Nous portal, the gateway's MCP servers and the way to
// passwords & keys. The header counts what is connected and what needs the person (a tap shows
// only those), searches by name, and its + opens the menu of things to connect. An expired app reconnects in place.
import React, { useEffect, useMemo, useState } from 'react';
import { Animated, BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  BrandTile, Card, EmptyState, HeaderCircleButton, PressableRow, ScreenHeader, Separator, Tap, useDockPad, useHeaderPad, usePresence,
} from '../../components';
import {
  appAction, appBadge, linkedApps, managerSummary, matchesQuery, mcpBadge, mcpPhase, type AppItem, type Badge, type McpPhase,
} from '../../hermes/connectors/connectors-format';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { apiKeyGroups } from '../../hermes/vault/providers-api';
import { SOURCE_STATE_LABEL, vaultProfile, type VaultSourceRow } from '../../hermes/vault/vault-api';
import type { McpServerSummary } from '../../hermes/vendor/gateway-contract.generated';
import type { MainTabScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useEnvKeys, useVault, useVaultSources } from '../vault/use-vault';
import { UnlockSheet } from '../vault/UnlockSheet';
import { Icon, type ConnectorIconName } from './icons';
import {
  IconTile, LayerPress, McpTile, Loading, Logo, Note, Notice, RowPill, SearchField, Section, StatusLine, TwoLine, Waiting,
} from './parts';
import { useApps, useConnectFlow, useMcpServers } from './use-connectors';

const passwordRow = { height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 } as const;
const WAITING = 'ブラウザでの許可を待っています';

type AppRow = { item: AppItem; badge: Badge };
type McpRow = { server: McpServerSummary; phase: McpPhase; badge: Badge };

export function ConnectorsScreen({ navigation }: MainTabScreenProps<'Connectors'>) {
  const { theme } = useTheme();
  const top = useHeaderPad(60);
  const bottom = useDockPad('dockt');
  const apps = useApps();
  const mcp = useMcpServers();
  const vault = useVault();
  const sources = useVaultSources();
  const envKeys = useEnvKeys();
  const { source, lockedCount } = managerSummary(sources.data ?? []);
  const loginCount = vault.data?.filter(e => e.kind === 'login').length;
  const keyCount = envKeys.data && !envKeys.error && envKeys.connected ? apiKeyGroups(envKeys.data).set.length : null;
  const vaultSub = loginCount == null ? 'ログイン' : loginCount ? `ログイン ${loginCount} 件` : '空';
  const [unlock, setUnlock] = useState<VaultSourceRow | null>(null);
  const flow = useConnectFlow(undefined, () => void apps.reload());
  const [menu, setMenu] = useState(false);
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState(false);

  const appRows = useMemo<AppRow[]>(
    () => (apps.data?.available ? linkedApps(apps.data.items) : []).map((item) => ({ item, badge: appBadge(item.phase, item.accounts.length) })),
    [apps.data],
  );
  const mcpRows = useMemo<McpRow[]>(() => (mcp.data?.servers ?? []).map((server) => {
    const runtime = mcp.data?.runtime[server.name];
    const phase = mcpPhase(server, runtime);
    return { server, phase, badge: mcpBadge(phase, runtime?.tools ?? 0) };
  }), [mcp.data]);
  const badges = [...appRows, ...mcpRows].map((r) => r.badge);
  const nOn = badges.filter((b) => b.tone === 'ok').length;
  const nWarn = badges.filter((b) => b.attention).length + lockedCount;

  const reloadAll = () => { void apps.reload(); void mcp.reload(); };
  const refreshAll = () => { void apps.refresh(); void mcp.refresh(); void vault.refresh(); void sources.refresh(); void envKeys.refresh(); };
  const toCatalog = () => navigation.navigate('Catalog', {});
  const toMcpAdd = () => navigation.navigate('McpAdd', {});
  const toManagers = () => navigation.navigate('Managers', {});
  const toVault = () => navigation.navigate('Vault', {});
  const endFind = () => { setFinding(false); setQ(''); };

  const refresh = (
    <RefreshControl refreshing={apps.refreshing || mcp.refreshing || vault.refreshing || sources.refreshing || envKeys.refreshing} onRefresh={refreshAll} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const connected = apps.connected;
  const loaded = !!apps.data && !!mcp.data;
  const error = connected ? apps.error ?? mcp.error : null;
  const testNote = TEST_PROFILE_ONLY ? <Note icon="flask-conical" center style={{ marginTop: 16, paddingHorizontal: 20 }}>{`テスト中: ${TEST_PROFILE} の設定を表示しています`}</Note> : null;

  // ---------------------------------------------------------------- nothing yet: loading / offline / failed
  // (one list still on its way waits for the other, so the empty layout does not flash in)
  const pending = connected && ((!apps.data && !apps.error) || (!mcp.data && !mcp.error));
  if ((!apps.data && !mcp.data) || pending) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView showsVerticalScrollIndicator={false} refreshControl={refresh} contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: bottom, paddingHorizontal: 16 }}>
          {!connected ? (
            <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、つないだアプリと\nMCP サーバーを表示します。'} />
          ) : error ? (
            <EmptyState icon="circle-alert" title="読み込めませんでした" body={error}>
              <View style={{ marginTop: 16 }}><RowPill label="もう一度試す" icon="refresh-cw" onPress={reloadAll} /></View>
            </EmptyState>
          ) : <Loading style={{ flex: 1 }} />}
        </ScrollView>
        <ScreenHeader title="コネクタ" />
      </View>
    );
  }

  // ---------------------------------------------------------------- nothing linked (D-ConnectorsEmpty)
  if (loaded && !appRows.length && !mcpRows.length && !source && !vault.data?.length && !keyCount) {
    const choices: [ConnectorIconName, string, string, () => void][] = [
      ['layout-grid', 'アプリをつなぐ', 'Gmail、カレンダー、Notion など', toCatalog],
      ['server', 'MCP サーバーを追加', '開発ツールや自前のしくみにつなぐ', toMcpAdd],
      ['key-round', 'パスワード管理をつなぐ', '1Password や Bitwarden を使う', toManagers],
    ];
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView showsVerticalScrollIndicator={false} refreshControl={refresh}
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingBottom: bottom, paddingHorizontal: 16 }}>
          {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" style={{ marginBottom: 16 }} /> : null}
          {error ? <Notice tone="error" text={error} action="再試行" onAction={reloadAll} style={{ marginBottom: 16 }} /> : null}
          <View style={{ paddingHorizontal: 12, alignItems: 'center', gap: 6 }}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="plug" size={32} strokeWidth={1.8} color={theme.fg2} />
            </View>
            <Text accessibilityRole="header" style={{ fontSize: 18, ...fontStyle('600'), lineHeight: 26, color: theme.fg, textAlign: 'center' }}>
              まだ何もつないでいません
            </Text>
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>
              {'メールや予定、ツール、ログイン情報を、\nBot が使えるようにします。'}
            </Text>
          </View>

          <View accessibilityLabel="つなぐものを選ぶ" style={{ marginTop: 22 }}>
            <Card>
              {choices.map(([icon, title, sub, go], i) => (
                <React.Fragment key={title}>
                  {i ? <Separator left={70} /> : null}
                  <PressableRow accessibilityLabel={`${title}、${sub}`} onPress={go}
                    style={{ minHeight: 72, paddingLeft: 14, paddingRight: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <IconTile icon={icon} onCard />
                    <TwoLine title={title}>{sub}</TwoLine>
                    <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                  </PressableRow>
                </React.Fragment>
              ))}
            </Card>
          </View>
          <Note center style={{ marginTop: 12, paddingHorizontal: 8 }}>つないだあとで、Bot に許可する操作を選べます。</Note>
          {/* the mock has no vault here, but it is the only way in to save a first login */}
          <Tap accessibilityLabel="Hermes の保管庫を開く" onPress={toVault}
            style={{ alignSelf: 'center', height: 44, marginTop: 4, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="vault" size={16} strokeWidth={2} color={theme.fg2} />
            <Text style={{ ...fontStyle('500'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>Hermes の保管庫を開く</Text>
          </Tap>
        </ScrollView>
      </View>
    );
  }

  // ---------------------------------------------------------------- the list (D-Connectors)
  const needle = finding ? q : '';
  const warnOnly = only && !finding;
  const shownApps = appRows.filter((r) => matchesQuery(needle, r.item.name, r.item.slug) && (!warnOnly || r.badge.attention));
  const shownMcp = mcpRows.filter((r) => matchesQuery(needle, r.server.name) && (!warnOnly || r.badge.attention));
  const showVault = !warnOnly && matchesQuery(needle, 'Hermes の保管庫', 'ログイン', 'パスワード');
  const managerTitle = source?.displayName ?? '外部パスワード管理';
  const showManager = (!warnOnly || lockedCount > 0) && matchesQuery(needle, managerTitle, 'パスワード管理');
  const showKeys = !warnOnly && matchesQuery(needle, 'API キー');
  const none = !shownApps.length && !shownMcp.length && !showVault && !showManager && !showKeys;
  const flowFailed = flow.step === 'failed' && flow.slug ? appRows.find((r) => r.item.slug === flow.slug)?.item.name ?? flow.slug : null;

  const appRow = ({ item, badge }: AppRow) => {
    const action = appAction(item.phase);
    const waiting = flow.step === 'waiting' && flow.slug === item.slug;
    const open = () => navigation.navigate('AppDetail', { slug: item.slug });
    return (
      <PressableRow key={item.slug} onPress={open} accessibilityLabel={`${item.name}、${waiting ? WAITING : badge.label}`}
        style={{ height: 68, paddingLeft: 16, paddingRight: action || waiting ? 12 : 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Logo slug={item.slug} url={item.logoUrl} name={item.name} />
        <TwoLine title={item.name}>
          <View accessibilityLiveRegion="polite">{waiting ? <Waiting label={WAITING} /> : <StatusLine badge={badge} />}</View>
        </TwoLine>
        {waiting ? null : action?.kind === 'reconnect' ? (
          <RowPill label={action.label} accessibilityLabel={`${item.name} を再接続`}
            onPress={() => flow.start(item.slug, { reconnect: true })} />
        ) : (
          <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        )}
      </PressableRow>
    );
  };

  const mcpRow = ({ server, phase, badge }: McpRow) => {
    const open = () => navigation.navigate('McpDetail', { name: server.name });
    return (
      <PressableRow key={server.name} onPress={open} accessibilityLabel={`${server.name}、${badge.label}`}
        style={{ height: 68, paddingLeft: 16, paddingRight: phase === 'auth' ? 12 : 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <McpTile name={server.name} />
        <TwoLine title={server.name}><StatusLine badge={badge} /></TwoLine>
        {phase === 'auth' ? (
          <RowPill label="サインイン" accessibilityLabel={`${server.name} にサインイン`} onPress={open} />
        ) : (
          <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        )}
      </PressableRow>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: bottom }}>
        {!connected || error || flowFailed ? (
          <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
            {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
            {error ? <Notice tone="error" text={error} action="再試行" onAction={reloadAll} /> : null}
            {flowFailed ? <Notice tone="error" text={`${flowFailed}: ${flow.error ?? '接続できませんでした'}`} action="閉じる" onAction={flow.reset} /> : null}
          </View>
        ) : null}

        {shownApps.length ? <Section title="アプリ" /> : null}
        {shownApps.map(appRow)}
        {apps.data && !apps.data.available && !needle && !warnOnly ? (
          <>
            <Section title="アプリ" />
            <Note icon="info" style={{ paddingHorizontal: 20 }}>このサーバーではアプリの接続が使えません。MCP サーバーは追加できます。</Note>
          </>
        ) : null}

        {shownMcp.length ? <Section title="MCP サーバー" /> : null}
        {shownMcp.map(mcpRow)}

        {showVault || showManager || showKeys ? <Section title="パスワードとログイン" /> : null}
        {showVault ? (
          <PressableRow accessibilityLabel={`Hermes の保管庫、${vaultSub}`} onPress={toVault} style={passwordRow}>
            <IconTile icon="vault" />
            <TwoLine title="Hermes の保管庫">{vaultSub}</TwoLine>
            <Icon name="chevron-right" size={16} color={theme.fg2} />
          </PressableRow>
        ) : null}
        {showManager ? (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <PressableRow onPress={toManagers} style={[passwordRow, { flex: 1 }]}>
              {source ? <BrandTile slug={source.name} name={managerTitle} /> : <IconTile icon="key-round" />}
              <TwoLine title={managerTitle}>{source?.state === 'locked' ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Icon name="lock" size={14} color={theme.fg2} />
                  <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{SOURCE_STATE_LABEL.locked}</Text>
                </View>
              ) : source ? SOURCE_STATE_LABEL[source.state] : sources.data ? '未設定' : 'パスワード管理の設定'}</TwoLine>
              {source?.state !== 'locked' ? <Icon name="chevron-right" size={16} color={theme.fg2} /> : null}
            </PressableRow>
            {source?.state === 'locked' ? <View style={{ marginRight: 12 }}><RowPill label="解除" accessibilityLabel={`${managerTitle} のロックを解除`} disabled={!sources.connected} onPress={() => setUnlock(source)} /></View> : null}
          </View>
        ) : null}
        {showKeys ? (
          <PressableRow onPress={() => navigation.navigate('ApiKeys')} style={passwordRow}>
            <IconTile icon="key-square" />
            <TwoLine title="API キー">{keyCount == null ? 'キーを管理' : `${keyCount} 件`}</TwoLine>
            <Icon name="chevron-right" size={16} color={theme.fg2} />
          </PressableRow>
        ) : null}

        {none ? (
          <Text style={{ marginTop: 56, paddingHorizontal: 40, textAlign: 'center', ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
            {needle.trim() ? `「${needle.trim()}」に一致するコネクタはありません。` : '要対応のコネクタはありません。'}
          </Text>
        ) : null}
        {testNote}
      </ScrollView>

      {finding ? (
        <ScreenHeader
          left={
            <View style={{ flex: 1, minWidth: 0 }}>
              <SearchField value={q} onChangeText={setQ} placeholder="コネクタを検索" autoFocus />
            </View>
          }
          right={
            <Tap onPress={endFind} accessibilityLabel="検索をやめる"
              style={{ height: 44, marginRight: -6, paddingLeft: 12, paddingRight: 10, justifyContent: 'center' }}>
              <Text style={{ fontSize: 15, ...fontStyle('600'), color: theme.fg }}>キャンセル</Text>
            </Tap>
          }
        />
      ) : (
        <ScreenHeader
          left={<HeaderCircleButton icon="search" iconSize={21} label="コネクタを検索" onPress={() => { setMenu(false); setFinding(true); }} />}
          center={
            <Tap accessibilityLabel={`接続済み ${nOn}、要対応 ${nWarn}${only ? '。要対応だけを表示中' : '。タップで要対応だけを表示'}`}
              accessibilityState={{ selected: only }} onPress={() => setOnly((v) => !v)}
              style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
                flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              {only ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 22, borderWidth: 2, borderColor: theme.fg }]} /> : null}
              {([['接続済み', nOn, theme.green], ['要対応', nWarn, theme.yellow]] as const).map(([label, n, color]) => (
                <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: color }} />
                  <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
                  <Text style={{ ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg }}>{n}</Text>
                </View>
              ))}
            </Tap>
          }
          right={<HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="コネクタを追加" onPress={() => setMenu((v) => !v)} />}
        />
      )}

      <UnlockSheet source={unlock} profile={vaultProfile()} onClose={() => setUnlock(null)}
        onDone={() => { setUnlock(null); void sources.reload(); void vault.reload(); }} />
      <AddMenu visible={menu} onClose={() => setMenu(false)}
        items={[
          ['layout-grid', 'アプリをつなぐ', toCatalog],
          ['server', 'MCP サーバーを追加', toMcpAdd],
          ['key-round', 'パスワード管理をつなぐ', toManagers],
        ]} />
    </View>
  );
}

/** The + menu (popover, 248 wide under the header's right button); a clear veil behind it closes it. */
function AddMenu({ visible, onClose, items }: { visible: boolean; onClose: () => void; items: [ConnectorIconName, string, () => void][] }) {
  const { mounted, progress } = usePresence(visible, 140);
  return mounted ? <Menu visible={visible} onClose={onClose} items={items} progress={progress} /> : null;
}

function Menu({ visible, onClose, items, progress }: {
  visible: boolean; onClose: () => void; items: [ConnectorIconName, string, () => void][]; progress: Animated.Value;
}) {
  const { theme } = useTheme();
  const top = useHeaderPad(58);
  const { width } = useWindowDimensions();
  useEffect(() => {
    if (!visible) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => back.remove();
  }, [visible, onClose]);
  return (
    <Animated.View pointerEvents={visible ? 'box-none' : 'none'} style={[StyleSheet.absoluteFill, { zIndex: 50 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="メニューを閉じる" onPress={onClose} style={StyleSheet.absoluteFill} />
      <Animated.View accessibilityViewIsModal
        style={{ position: 'absolute', top, right: 12, width: Math.min(248, width - 24), padding: 6, borderRadius: 22,
          backgroundColor: theme.surface, boxShadow: theme.elev2, opacity: progress,
          transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }}>
        {items.map(([icon, label, go]) => (
          <LayerPress key={label} radius={16} accessibilityLabel={label} onPress={() => { onClose(); go(); }}
            style={{ height: 48, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Icon name={icon} size={20} strokeWidth={2} />
            <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, ...fontStyle('500'), color: theme.fg }}>{label}</Text>
          </LayerPress>
        ))}
      </Animated.View>
    </Animated.View>
  );
}
