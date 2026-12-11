// D-Connectors: the apps linked through the Nous portal, the gateway's MCP servers and the way to passwords & keys.
// すべて (the default) puts what needs the person first (an expired app reconnects in place), then the connected apps
// and servers as a row of tiles, the catalog by category, MCP and passwords. The title switches to the full list of
// what is connected (接続済み) or only what needs the person (要対応); + opens the menu of things to connect; the bar
// over the tab bar searches what is connected and the catalog.
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  BrandTile, EmptyState, FloatingPopover, HeaderCircleButton, PressableRow, ScreenHeader, TAB_ROW, Tap, hapticSelection, useDockFoot,
  useDockPad, useHeaderPad, useKeyboardHeight, type FloatingPopoverProps,
} from '../../components';
import {
  appAction, appBadge, catalogSections, categoryLabel, filterCatalog, linkedApps, managerSummary, matchesQuery, mcpBadge, mcpPhase,
  tileStrip, type AppItem, type Badge, type McpPhase,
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
  IconTile, McpTile, Loading, Logo, Note, Notice, RowPill, Section, spaced, StatusLine, TwoLine, Waiting,
} from './parts';
import { SearchDock } from './SearchDock';
import { useApps, useConnectFlow, useMcpServers } from './use-connectors';

const passwordRow = { height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 } as const;
/** Catalog rows (the tab's categories, search): a little taller, a plain + at the right. */
const catalogRowStyle = { height: 72, paddingLeft: 16, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 12 } as const;
/** Room above each block of すべて. */
const lead = { marginTop: 8 };
const WAITING = 'ブラウザでの許可を待っています';
const GAP = 10;
const MODE_W = 232;

type AppRow = { item: AppItem; badge: Badge };
type McpRow = { server: McpServerSummary; phase: McpPhase; badge: Badge };
type Box = NonNullable<FloatingPopoverProps['anchor']>;
type Mode = 'all' | 'linked' | 'warn';
const MODES: Record<Mode, string> = { all: 'すべて', linked: '接続済み', warn: '要対応' };

export function ConnectorsScreen({ navigation }: MainTabScreenProps<'Connectors'>) {
  const { theme } = useTheme();
  const top = useHeaderPad(60);
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const padTabs = useDockPad('dockt');
  // with the keyboard up the search bar rides on it: the last rows stay reachable above it
  const bottom = useDockPad('dock') + Math.max(0, keyboard - TAB_ROW - foot);
  const { width } = useWindowDimensions();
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
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<Mode>('all');
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  // a new view or a new query starts at the top
  useEffect(() => scroller.current?.scrollTo({ y: 0, animated: false }), [mode, q.trim()]);
  // back from 接続済み / 要対応 returns to すべて (only while this tab is shown)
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
  const sections = useMemo(() => (apps.data?.available ? catalogSections(apps.data.items) : []), [apps.data]);
  const nLinked = appRows.length + mcpRows.length;
  const nWarn = [...appRows, ...mcpRows].filter((r) => r.badge.attention).length + lockedCount;

  const reloadAll = () => { void apps.reload(); void mcp.reload(); };
  const refreshAll = () => { void apps.refresh(); void mcp.refresh(); void vault.refresh(); void sources.refresh(); void envKeys.refresh(); };
  const toCatalog = () => navigation.navigate('Catalog', {});
  const toMcpAdd = () => navigation.navigate('McpAdd', {});
  const toManagers = () => navigation.navigate('Managers', {});
  const toVault = () => navigation.navigate('Vault', {});
  const toApp = (slug: string) => navigation.navigate('AppDetail', { slug });
  const toMcp = (name: string) => navigation.navigate('McpDetail', { name });

  // ---------------------------------------------------------------- header: settings, the view, + (popovers hang from them)
  const plusRef = useRef<React.ComponentRef<typeof View>>(null);
  const [add, setAdd] = useState<{ open: boolean; anchor?: Box }>({ open: false });
  const closeAdd = () => setAdd((a) => ({ ...a, open: false }));
  const modeRef = useRef<React.ComponentRef<typeof View>>(null);
  const [modes, setModes] = useState<{ open: boolean; anchor?: Box }>({ open: false });
  const closeModes = () => setModes((m) => ({ ...m, open: false }));
  // the list hangs centred under the title: the anchor is widened to the panel around the title's middle
  const openModes = () => modeRef.current?.measureInWindow((x, y, w, height) =>
    setModes({ open: true, anchor: { x: x + w / 2 - MODE_W / 2, y, width: MODE_W, height } }));

  const settings = <HeaderCircleButton icon="settings" label="設定" onPress={() => navigation.navigate('Settings')} />;
  const plus = (
    <View ref={plusRef} collapsable={false}>
      <HeaderCircleButton icon="plus" strokeWidth={2.3} label="コネクタを追加" accessibilityState={{ expanded: add.open }}
        onPress={() => plusRef.current?.measureInWindow((x, y, w, height) => setAdd({ open: true, anchor: { x, y, width: w, height } }))} />
    </View>
  );
  const addItems: [ConnectorIconName, string, () => void][] = [
    ['layout-grid', 'アプリをつなぐ', toCatalog],
    ['server', 'MCP サーバーを追加', toMcpAdd],
    ['key-round', 'パスワード管理をつなぐ', toManagers],
  ];
  const addMenu = (
    <FloatingPopover visible={add.open} onClose={closeAdd} anchor={add.anchor} align="right" width={260} accessibilityLabel="コネクタを追加">
      <View style={{ padding: 6 }}>
        {addItems.map(([icon, label, go]) => <PopRow key={label} icon={icon} label={label} onPress={() => { closeAdd(); go(); }} />)}
      </View>
    </FloatingPopover>
  );

  const refresh = (
    <RefreshControl refreshing={apps.refreshing || mcp.refreshing || vault.refreshing || sources.refreshing || envKeys.refreshing} onRefresh={refreshAll} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const connected = apps.connected;
  const loaded = !!apps.data && !!mcp.data;
  const error = connected ? apps.error ?? mcp.error : null;
  const testNote = TEST_PROFILE_ONLY ? <Note icon="flask-conical" center style={{ marginTop: 16, paddingHorizontal: 20 }}>{`テスト中: ${TEST_PROFILE} の設定を表示しています`}</Note> : null;

  // ---------------------------------------------------------------- nothing yet: loading / offline / failed
  // (one list still on its way waits for the other, so the layout does not flash in half-filled)
  const pending = connected && ((!apps.data && !apps.error) || (!mcp.data && !mcp.error));
  if ((!apps.data && !mcp.data) || pending) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView showsVerticalScrollIndicator={false} refreshControl={refresh} contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: padTabs, paddingHorizontal: 16 }}>
          {!connected ? (
            <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、つないだアプリと\nMCP サーバーを表示します。'} />
          ) : error ? (
            <EmptyState icon="circle-alert" title="読み込めませんでした" body={error}>
              <View style={{ marginTop: 16 }}><RowPill label="もう一度試す" icon="refresh-cw" onPress={reloadAll} /></View>
            </EmptyState>
          ) : <Loading style={{ flex: 1 }} />}
        </ScrollView>
        {/* no search bar here: the tab bar's fade (it leaves this tab to the screen, AppNavigator DOCKED) */}
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: TAB_ROW + foot + 14,
          backgroundImage: `linear-gradient(${theme.bg0}, ${theme.bg} 18px)` }} />
        <ScreenHeader title="コネクタ" left={settings} right={plus} />
        {addMenu}
      </View>
    );
  }

  // ---------------------------------------------------------------- the list
  const needle = q.trim();
  const warnOnly = mode === 'warn' && !needle;
  const shownApps = appRows.filter((r) => matchesQuery(needle, r.item.name, r.item.slug) && (!warnOnly || r.badge.attention));
  const shownMcp = mcpRows.filter((r) => matchesQuery(needle, r.server.name) && (!warnOnly || r.badge.attention));
  const managerTitle = source?.displayName ?? '外部パスワード管理';
  const locked = source?.state === 'locked';
  // すべて lists a locked manager under 要対応, so the password rows leave it out there
  const all = mode === 'all' && !needle;
  const showVault = !warnOnly && matchesQuery(needle, 'Hermes の保管庫', 'ログイン', 'パスワード');
  const showManager = (!warnOnly || lockedCount > 0) && !(all && locked) && matchesQuery(needle, managerTitle, 'パスワード管理');
  const showKeys = !warnOnly && matchesQuery(needle, 'API キー');
  const found = needle && apps.data?.available ? filterCatalog(apps.data.items, needle).filter((i) => i.phase === 'available') : [];
  const none = !shownApps.length && !shownMcp.length && !showVault && !showManager && !showKeys && !found.length;
  const flowFailed = flow.step === 'failed' && flow.slug ? appRows.find((r) => r.item.slug === flow.slug)?.item.name ?? flow.slug : null;
  const nothing = loaded && !appRows.length && !mcpRows.length && !source && !vault.data?.length && !keyCount;
  const warnApps = appRows.filter((r) => r.badge.attention);
  const warnMcp = mcpRows.filter((r) => r.badge.attention);

  const appRow = ({ item, badge }: AppRow) => {
    const action = appAction(item.phase);
    const waiting = flow.step === 'waiting' && flow.slug === item.slug;
    return (
      <PressableRow key={item.slug} onPress={() => toApp(item.slug)} accessibilityLabel={`${item.name}、${waiting ? WAITING : badge.label}`}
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
    const open = () => toMcp(server.name);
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

  /** An app not linked yet: AppDetail has つなぐ (consent, then the browser). */
  const catalogRow = (item: AppItem) => {
    const sub = item.description || categoryLabel(item.category);
    return (
      <PressableRow key={item.slug} onPress={() => toApp(item.slug)} accessibilityLabel={[item.name, sub].filter(Boolean).join('、')} style={catalogRowStyle}>
        <Logo slug={item.slug} url={item.logoUrl} name={item.name} />
        <TwoLine title={item.name}>{sub}</TwoLine>
        <PlainPlus label={`${spaced(item.name)}をつなぐ`} onPress={() => toApp(item.slug)} />
      </PressableRow>
    );
  };

  const managerRow = (
    <View key="manager" style={{ flexDirection: 'row', alignItems: 'center' }}>
      <PressableRow onPress={toManagers} style={[passwordRow, { flex: 1 }]}>
        {source ? <BrandTile slug={source.name} name={managerTitle} /> : <IconTile icon="key-round" />}
        <TwoLine title={managerTitle}>{locked ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Icon name="lock" size={14} color={theme.fg2} />
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{SOURCE_STATE_LABEL.locked}</Text>
          </View>
        ) : source ? SOURCE_STATE_LABEL[source.state] : sources.data ? '未設定' : 'パスワード管理の設定'}</TwoLine>
        {!locked ? <Icon name="chevron-right" size={16} color={theme.fg2} /> : null}
      </PressableRow>
      {source && locked ? <View style={{ marginRight: 12 }}><RowPill label="解除" accessibilityLabel={`${managerTitle} のロックを解除`} disabled={!sources.connected} onPress={() => setUnlock(source)} /></View> : null}
    </View>
  );

  const passwords = showVault || showManager || showKeys ? (
    <>
      <Section title="パスワードとログイン" style={all ? lead : undefined} />
      {showVault ? (
        <PressableRow accessibilityLabel={`Hermes の保管庫、${vaultSub}`} onPress={toVault} style={passwordRow}>
          <IconTile icon="vault" />
          <TwoLine title="Hermes の保管庫">{vaultSub}</TwoLine>
          <Icon name="chevron-right" size={16} color={theme.fg2} />
        </PressableRow>
      ) : null}
      {showManager ? managerRow : null}
      {showKeys ? (
        <PressableRow onPress={() => navigation.navigate('ApiKeys')} style={passwordRow}>
          <IconTile icon="key-square" />
          <TwoLine title="API キー">{keyCount == null ? 'キーを管理' : `${keyCount} 件`}</TwoLine>
          <Icon name="chevron-right" size={16} color={theme.fg2} />
        </PressableRow>
      ) : null}
    </>
  ) : null;

  const unavailableNote = (
    <>
      <Section title="アプリ" style={all ? lead : undefined} />
      <Note icon="info" style={{ paddingHorizontal: 20 }}>このサーバーではアプリの接続が使えません。MCP サーバーは追加できます。</Note>
    </>
  );

  // the connected tiles: as many as fit (up to 6, 44–52 dp), the last one +N when there are more
  const room = width - 32;
  const max = Math.min(6, Math.max(1, Math.floor((room + GAP) / (44 + GAP))));
  const size = Math.min(52, Math.floor((room - GAP * (max - 1)) / max));
  const tileBox = { width: size, height: size, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.line,
    alignItems: 'center', justifyContent: 'center' } as const;
  const dots: Partial<Record<Badge['tone'], string>> = { busy: theme.blue, attention: theme.yellow, error: theme.red };
  const tiles = [
    ...appRows.map(({ item, badge }) => {
      const waiting = flow.step === 'waiting' && flow.slug === item.slug;
      return { key: `app:${item.slug}`, label: `${item.name}、${waiting ? WAITING : badge.label}`, dot: dots[waiting ? 'busy' : badge.tone],
        logo: <Logo bare slug={item.slug} url={item.logoUrl} name={item.name} />, open: () => toApp(item.slug) };
    }),
    ...mcpRows.map(({ server, badge }) => ({ key: `mcp:${server.name}`, label: `${server.name}、${badge.label}`, dot: dots[badge.tone],
      logo: <McpTile bare name={server.name} />, open: () => toMcp(server.name) })),
  ];
  const strip = tileStrip(tiles, max);

  const everything = (
    <>
      {nothing ? (
        <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4, gap: 4 }}>
          <Text accessibilityRole="header" style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>まだ何もつないでいません</Text>
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>メールや予定、ツール、ログイン情報を、Bot が使えるようにします。</Text>
        </View>
      ) : null}

      {warnApps.length || warnMcp.length || locked ? (
        <>
          <Section title="要対応" style={lead} />
          {warnApps.map(appRow)}
          {warnMcp.map(mcpRow)}
          {locked ? managerRow : null}
        </>
      ) : null}

      {tiles.length ? (
        <>
          <SectionLink title="接続済み" label={`接続済み ${tiles.length} 件。すべて表示`} onPress={() => setMode('linked')} />
          <View style={{ paddingHorizontal: 16, paddingTop: 2, paddingBottom: 8, flexDirection: 'row', gap: GAP }}>
            {strip.shown.map((t) => (
              <Tap key={t.key} accessibilityLabel={t.label} onPress={t.open} style={[tileBox, { backgroundColor: theme.surface }]}>
                {t.logo}
                {t.dot ? (
                  <View style={{ position: 'absolute', top: -3, right: -3, width: 10, height: 10, borderRadius: 5, backgroundColor: t.dot,
                    boxShadow: `0 0 0 2px ${theme.bg}` }} />
                ) : null}
              </Tap>
            ))}
            {strip.more ? (
              <Tap accessibilityLabel={`ほか ${strip.more} 件。接続済みをすべて表示`} onPress={() => setMode('linked')}
                style={[tileBox, { backgroundColor: theme.fill }]}>
                <Text style={{ ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 15, color: theme.fg }}>{`+${strip.more}`}</Text>
              </Tap>
            ) : null}
          </View>
        </>
      ) : null}

      {apps.data?.available ? (
        <>
          {sections.map((s) => (
            <React.Fragment key={s.category}>
              <SectionLink title={s.label} label={`${s.label}のアプリ ${s.total} 件。すべて表示`}
                onPress={() => navigation.navigate('Catalog', { category: s.category })} />
              {s.items.map(catalogRow)}
            </React.Fragment>
          ))}
          <Tap accessibilityLabel="すべてのアプリを見る" onPress={toCatalog}
            style={{ alignSelf: 'flex-start', height: 44, marginTop: 4, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{ ...fontStyle('600'), fontSize: 14, color: theme.fg }}>すべてのアプリを見る</Text>
            <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
          </Tap>
        </>
      ) : apps.data ? unavailableNote : null}

      <Section title="MCP サーバー" style={lead} />
      <PressableRow onPress={toMcpAdd} accessibilityLabel="MCP サーバーを追加、開発ツールや自前のしくみにつなぐ" style={catalogRowStyle}>
        <IconTile icon="server" />
        <TwoLine title="MCP サーバーを追加">開発ツールや自前のしくみにつなぐ</TwoLine>
        <PlainPlus label="MCP サーバーを追加" onPress={toMcpAdd} />
      </PressableRow>

      {passwords}
    </>
  );

  const list = (
    <>
      {needle && (shownApps.length || shownMcp.length) ? <Section title="接続済み" /> : null}
      {!needle && shownApps.length ? <Section title="アプリ" /> : null}
      {shownApps.map(appRow)}
      {apps.data && !apps.data.available && !needle && !warnOnly ? unavailableNote : null}
      {!needle && shownMcp.length ? <Section title="MCP サーバー" /> : null}
      {shownMcp.map(mcpRow)}
      {passwords}
      {found.length ? <Section title="アプリを探す" /> : null}
      {found.map(catalogRow)}
      {none ? (
        <Text style={{ marginTop: 56, paddingHorizontal: 40, textAlign: 'center', ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {needle ? `「${needle}」に一致するコネクタはありません。` : '要対応のコネクタはありません。'}
        </Text>
      ) : null}
    </>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView ref={scroller} showsVerticalScrollIndicator={false} refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: bottom }}>
        {!connected || error || flowFailed ? (
          <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
            {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
            {error ? <Notice tone="error" text={error} action="再試行" onAction={reloadAll} /> : null}
            {flowFailed ? <Notice tone="error" text={`${flowFailed}: ${flow.error ?? '接続できませんでした'}`} action="閉じる" onAction={flow.reset} /> : null}
          </View>
        ) : null}
        {all ? everything : list}
        {testNote}
      </ScrollView>

      <SearchDock value={q} onChangeText={setQ} />

      <ScreenHeader
        left={settings}
        center={
          <View ref={modeRef} collapsable={false}>
            <Tap accessibilityLabel={`表示: ${MODES[mode]}。接続済み ${nLinked}、要対応 ${nWarn}。タップで切り替え`}
              accessibilityState={{ expanded: modes.open }} onPress={openModes}
              style={{ height: 44, paddingLeft: 12, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 17, lineHeight: 24, color: theme.fg }}>{mode === 'all' ? 'コネクタ' : MODES[mode]}</Text>
              <Icon name="chevron-down" size={16} strokeWidth={2.4} color={theme.fg2} />
            </Tap>
          </View>
        }
        right={plus}
      />

      <FloatingPopover visible={modes.open} onClose={closeModes} anchor={modes.anchor} width={MODE_W} accessibilityLabel="表示">
        <View accessibilityRole="radiogroup" accessibilityLabel="表示" style={{ padding: 6 }}>
          {(['all', 'linked', 'warn'] as const).map((m) => {
            const on = m === mode;
            const n = m === 'linked' ? nLinked : m === 'warn' ? nWarn : null;
            return (
              <PressableRow key={m} accessibilityRole="radio" accessibilityState={{ checked: on }}
                accessibilityLabel={n == null ? MODES[m] : `${MODES[m]}、${n} 件`}
                onPress={() => { hapticSelection(); setMode(m); setQ(''); closeModes(); }}
                style={{ height: 48, paddingLeft: 12, paddingRight: 10, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('500'), fontSize: 15, color: theme.fg }}>{MODES[m]}</Text>
                {m === 'warn' && n ? <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: theme.yellow }} /> : null}
                {n != null ? <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, color: theme.fg2 }}>{n}</Text> : null}
                <View style={{ width: 20, alignItems: 'flex-end' }}>{on ? <Icon name="check" size={18} strokeWidth={2.4} color={theme.fg} /> : null}</View>
              </PressableRow>
            );
          })}
        </View>
      </FloatingPopover>
      {addMenu}

      <UnlockSheet source={unlock} profile={vaultProfile()} onClose={() => setUnlock(null)}
        onDone={() => { setUnlock(null); void sources.reload(); void vault.reload(); }} />
    </View>
  );
}

/** A popover row (BotsScreen's poprow): 48 dp, a 20 dp icon and a 15/500 label. */
function PopRow({ icon, label, onPress }: { icon: ConnectorIconName; label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityLabel={label} onPress={onPress}
      style={{ height: 48, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Icon name={icon} size={20} strokeWidth={2} />
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('500'), fontSize: 15, color: theme.fg }}>{label}</Text>
    </PressableRow>
  );
}

/** A section heading that opens its full list (13/600 fg2 and a chevron), in a 44 dp target. */
function SectionLink({ title, label, onPress }: { title: string; label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="header" style={lead}>
      <Tap accessibilityLabel={label} onPress={onPress}
        style={{ alignSelf: 'flex-start', height: 44, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
        <Text style={{ fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>{title}</Text>
        <Icon name="chevron-right" size={14} strokeWidth={2.4} color={theme.fg2} />
      </Tap>
    </View>
  );
}

/** The catalog rows' plain + (no disc), in a 44 dp target. */
function PlainPlus({ label, onPress }: { label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} onPress={onPress} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="plus" size={22} strokeWidth={2} color={theme.fg2} />
    </Tap>
  );
}
