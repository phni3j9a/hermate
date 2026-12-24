// Hub summary (#222), following design/mock/js/hub.js: one scroll page with 管理 + connection status, the roster
// peeking over a rounded paper sheet, the inline search entry (opens HubSearch), the five sections in
// hubCardOrder (利用枠 / 連携中 / 保管庫 / モデル / アプリ) and 並べ替える → HubReorder. Every value comes from the
// cached project hooks; nothing is invented when a source is loading, offline or empty.
import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Star from 'lucide-react-native/icons/star';
import {
  AppIcon, BotFace, BrandMark, PressableRow, Spinner, Tap, useDockPad,
} from '../../components';
import { faceKeyOf, readBotMeta } from '../../hermes/bots/bot-meta';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import { routineScope } from '../../hermes/routines/routines-api';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { apiKeyGroups } from '../../hermes/vault/providers-api';
import { featureLink } from '../../navigation/hub-layout';
import type { HubStackScreenProps } from '../../navigation/types';
import { usePrefs } from '../../storage/prefs-store';
import { AGENT_PALETTE, agentColor, fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { connectionStatus } from '../connection';
import { Icon as ConnectorIcon } from '../connectors/icons';
import { Notice } from '../connectors/parts';
import { useApps, useMcpServers } from '../connectors/use-connectors';
import { useRateLimits } from '../rate-limits/useRateLimits';
import { useRoutines } from '../routines/use-routines';
import { useEnvKeys, useProviders, useVault, useVaultSources } from '../vault/use-vault';
import { HUB_SECTIONS } from './feature-meta';
import {
  HUB_SECTION_LINK, hubConnectionSummary, hubLimitMeters, hubManagerLabel, type HubAppTile, type HubLimitMeter,
} from './home-model';
import { HubSearch } from './HubSearch';

const ROW_ICON = { width: 24, alignItems: 'center', justifyContent: 'center' } as const;

export function HubHomeScreen({ navigation }: HubStackScreenProps<'HubHome'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { hubCardOrder, pinnedTabs } = usePrefs();
  const snap = useAuthState();
  const client = useHermesClient();
  const profiles = useProfiles();
  const limits = useRateLimits();
  const apps = useApps();
  const mcp = useMcpServers();
  const vault = useVault();
  const sources = useVaultSources();
  const envKeys = useEnvKeys();
  const providers = useProviders();
  const routines = useRoutines(routineScope());
  const [searching, setSearching] = useState(false);
  const bottom = useDockPad('dockt');
  const connected = snap.state === 'connected';
  const closeSearch = useCallback(() => setSearching(false), []);

  const connections = useMemo(() => hubConnectionSummary(apps.data, mcp.data), [apps.data, mcp.data]);
  const limitMeters = useMemo(() => hubLimitMeters(limits.providers, limits.now),
    [limits.providers, limits.now]);
  const faces = useMemo(() => {
    const rows = profiles.flatMap((row) => {
      const meta = readBotMeta(row);
      if (meta.hidden) return [];
      return [{ key: row.name, face: faceKeyOf(row, meta), color: meta.color, outline: meta.outline }];
    });
    const max = width < 340 ? 5 : width < 720 ? 7 : 9;
    return rows.slice(0, max);
  }, [profiles, width]);

  const errors = connected ? [
    limits.error, apps.error, mcp.error, vault.error, sources.error, envKeys.error, providers.error, routines.error,
  ].filter((e): e is string => !!e) : [];
  const reloadAll = () => {
    void limits.refresh();
    void apps.reload();
    void mcp.reload();
    void vault.reload();
    void sources.reload();
    void envKeys.reload();
    void providers.reload();
    void routines.reload();
  };

  const subtitle = snap.demo ? 'デモモード・架空データ' : connectionStatus(snap).label;

  const openSection = (id: (typeof hubCardOrder)[number]) => {
    const link = HUB_SECTION_LINK[id];
    if (link.kind === 'feature') navigation.navigate('Main', featureLink(pinnedTabs, link.feature));
    else if (link.route === 'Vault') navigation.navigate('Vault');
    else navigation.navigate('Providers');
  };
  const openSettings = () => navigation.navigate('Main', featureLink(pinnedTabs, 'setup'));

  // ---------------------------------------------------------------- values (never invent a 0 while loading)
  const countValue = (count: number | null | undefined, error?: string | null) =>
    count != null ? `${count}件` : error && connected ? '取得できません' : connected ? '…' : '—';
  const keyCount = envKeys.data ? apiKeyGroups(envKeys.data).set.length : null;
  const providerCount = providers.data ? providers.data.providers.filter((p) => p.connected).length : null;
  const routineCount = routines.jobs ? routines.jobs.length : null;
  const model = providers.data?.currentModel ?? null;
  const modelValue = providers.data
    ? (model ?? 'サーバーの既定')
    : providers.error && connected ? '取得できません' : connected ? '…' : '—';
  const managerValue = sources.data
    ? (hubManagerLabel(sources.data) ?? '—')
    : sources.error && connected ? '取得できません' : connected ? '…' : '—';
  const providerValue = providerCount != null
    ? `${providerCount}件接続中`
    : providers.error && connected ? '取得できません' : connected ? '…' : '—';
  const serverValue = snap.demo ? 'デモ' : snap.state === 'connected' ? '接続中' : 'オフライン';

  // ---------------------------------------------------------------- section bodies
  const renderLimits = () => (
    <>
      <SectionHead title={HUB_SECTIONS.limits.label} onAll={() => openSection('limits')} />
      {limitMeters.length ? (
        limitMeters.map((meter) => <LimitMeter key={meter.key} meter={meter} />)
      ) : limits.loading && connected ? (
        <LoadingLine label="利用枠を取得しています" />
      ) : connected && limits.error ? (
        <EmptyLine>利用状況を表示できません</EmptyLine>
      ) : !connected ? (
        <EmptyLine>接続すると利用枠を表示します</EmptyLine>
      ) : (
        <EmptyLine>使用状況はまだありません。AI プロバイダーを接続すると、残りがここに表示されます。</EmptyLine>
      )}
    </>
  );

  const renderConnect = () => {
    const pending = connected && ((!apps.data && !apps.error) || (!mcp.data && !mcp.error));
    const failed = connected && (apps.error || mcp.error);
    return (
      <>
        <SectionHead title={HUB_SECTIONS.connect.label} onAll={() => openSection('connect')}
          aside={connections.attention > 0 ? (
            <Text numberOfLines={1} accessibilityLiveRegion="polite"
              style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.red }}>
              {`${connections.attention}件が対応待ち`}
            </Text>
          ) : undefined} />
        {connections.apps.length ? (
          <AppGrid apps={connections.apps} onPress={(slug) => navigation.navigate('AppDetail', { slug })} />
        ) : pending && connected ? (
          <LoadingLine label="連携を読み込んでいます" />
        ) : failed ? (
          <EmptyLine>連携を表示できません</EmptyLine>
        ) : !connected ? (
          <EmptyLine>接続すると連携を表示します</EmptyLine>
        ) : (
          <EmptyLine>連携中のアプリはまだありません</EmptyLine>
        )}
      </>
    );
  };

  const renderVault = () => (
    <>
      <SectionHead title={HUB_SECTIONS.vault.label} onAll={() => openSection('vault')} />
      <HubRow first icon={<AppIcon name="lock" size={21} strokeWidth={1.9} color={theme.fg2} />}
        label="パスワード・カード・住所" value={countValue(vault.data ? vault.data.length : null, vault.error)}
        onPress={() => navigation.navigate('Vault')} />
      <HubRow icon={<AppIcon name="key-round" size={21} strokeWidth={1.9} color={theme.fg2} />}
        label="外部パスワード管理" value={managerValue} onPress={() => navigation.navigate('Managers')} />
      <HubRow icon={<ConnectorIcon name="terminal" size={21} strokeWidth={1.9} color={theme.fg2} />}
        label="API キー" value={countValue(keyCount, envKeys.error)} onPress={() => navigation.navigate('ApiKeys')} />
    </>
  );

  const renderModels = () => (
    <>
      <SectionHead title={HUB_SECTIONS.brains.label} onAll={() => openSection('brains')} />
      <HubRow first icon={<AppIcon name="brain" size={21} strokeWidth={1.9} color={theme.fg2} />}
        label="アプリの既定" value={modelValue} valueMono={!!model}
        onPress={() => navigation.navigate('ModelPicker', { scope: 'app' })} />
      <HubRow icon={<AppIcon name="server" size={21} strokeWidth={1.9} color={theme.fg2} />}
        label="AI プロバイダー" value={providerValue} onPress={() => navigation.navigate('Providers')} />
      <HubRow icon={<Star size={20} strokeWidth={2} color={theme.fg2} />}
        label="表示とお気に入り" onPress={() => navigation.navigate('ModelManage')} />
    </>
  );

  const renderApp = () => (
    <>
      <SectionHead title={HUB_SECTIONS.app.label} onAll={() => openSection('app')} />
      <HubRow first icon={<AppIcon name="settings" size={21} strokeWidth={1.9} color={theme.fg2} />}
        label="設定" onPress={openSettings} />
      <HubRow icon={<AppIcon name="calendar" size={21} strokeWidth={1.9} color={theme.fg2} />}
        label="ルーティン" value={countValue(routineCount, routines.error)}
        onPress={() => navigation.navigate('Routines')} />
      <HubRow icon={<AppIcon name="server" size={21} strokeWidth={1.9} color={theme.fg2} />}
        label="接続先" value={serverValue} onPress={() => navigation.navigate('Server')} />
    </>
  );

  const renderSection = (id: (typeof hubCardOrder)[number]) => {
    switch (id) {
      case 'limits': return renderLimits();
      case 'connect': return renderConnect();
      case 'vault': return renderVault();
      case 'brains': return renderModels();
      case 'app': return renderApp();
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {searching ? <HubSearch onClose={closeSearch} /> : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled">
          <View style={{ paddingTop: insets.top + 8, paddingLeft: insets.left + 22, paddingRight: insets.right + 22 }}>
            <Text accessibilityRole="header"
              style={{ ...fontStyle('700'), fontSize: 29, lineHeight: 37, letterSpacing: -0.4, color: theme.fg }}>
              管理
            </Text>
            <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{subtitle}</Text>
          </View>

          <View style={{ marginTop: faces.length ? 48 : 22 }}>
            {faces.length ? (
              <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                style={{ position: 'absolute', left: insets.left + 24, right: insets.right + 24, top: -30, height: 38, zIndex: 0,
                  flexDirection: 'row', alignItems: 'flex-end', justifyContent: faces.length === 1 ? 'center' : 'space-between' }}>
                {faces.map((f, i) => (
                  <BotFace key={f.key} name={f.face} size={32 + (i % 3) * 3} color={f.color} outline={f.outline} />
                ))}
              </View>
            ) : null}

            <View style={{ zIndex: 1, backgroundColor: theme.surface, borderTopLeftRadius: 34, borderTopRightRadius: 34,
              paddingTop: 26, paddingLeft: insets.left + 20, paddingRight: insets.right + 20, paddingBottom: bottom }}>
              <Tap accessibilityRole="button" accessibilityLabel="会話、エージェント、連携、設定を検索" onPress={() => setSearching(true)}
                style={{ minHeight: 50, paddingHorizontal: 15, borderRadius: 25, backgroundColor: theme.fill,
                  flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                <AppIcon name="search" size={20} strokeWidth={2.2} color={theme.fg2} />
                <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>
                  会話、エージェント、連携、設定を検索
                </Text>
              </Tap>

              {TEST_PROFILE_ONLY || !connected || (connected && errors.length > 0) ? (
                <View style={{ gap: 8, marginTop: 8 }}>
                  {TEST_PROFILE_ONLY ? (
                    <Notice tone="info" text={`テスト中: ${TEST_PROFILE} の設定を表示しています`} />
                  ) : null}
                  {!connected ? (
                    <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。"
                      action={snap.state === 'offline' ? '再接続' : undefined}
                      onAction={() => void client.reconnect().catch(() => {})} />
                  ) : null}
                  {connected && errors.length > 0 ? (
                    <Notice tone="error" text={errors.length === 1 ? errors[0] : '一部の情報を読み込めませんでした'}
                      action="再試行" onAction={reloadAll} />
                  ) : null}
                </View>
              ) : null}

              {hubCardOrder.map((id) => (
                <View key={id} style={{ marginTop: 26 }}>
                  {renderSection(id)}
                </View>
              ))}

              <View style={{ height: 18 }} />
              <Tap accessibilityRole="button" accessibilityLabel="並べ替える" onPress={() => navigation.navigate('HubReorder')}
                style={{ marginTop: 8, height: 52, borderRadius: 26, backgroundColor: theme.fill,
                  flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <AppIcon name="grip-horizontal" size={20} strokeWidth={2.1} color={theme.fg} />
                <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>並べ替える</Text>
              </Tap>
            </View>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- pieces

function SectionHead({ title, aside, onAll }: { title: string; aside?: React.ReactNode; onAll: () => void }) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text accessibilityRole="header" numberOfLines={1}
        style={{ flex: 1, ...fontStyle('700'), fontSize: 18, lineHeight: 24, color: theme.fg }}>
        {title}
      </Text>
      {aside}
      <Tap accessibilityRole="button" accessibilityLabel={`${title}をすべて見る`} onPress={onAll}
        style={{ minHeight: 44, minWidth: 44, paddingLeft: 10, paddingRight: 4, alignItems: 'flex-end', justifyContent: 'center' }}>
        <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>すべて</Text>
      </Tap>
    </View>
  );
}

function HubRow({ icon, label, value, valueMono, first, onPress }: {
  icon: React.ReactNode; label: string; value?: string; valueMono?: boolean; first?: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  const accessibilityLabel = value ? `${label}、${value}` : label;
  return (
    <PressableRow accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress}
      style={{ minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12,
        borderTopWidth: first ? 0 : 1, borderTopColor: theme.line }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={ROW_ICON}>
        {icon}
      </View>
      <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{label}</Text>
      {value ? (
        <Text numberOfLines={1} style={{
          flexShrink: 1, maxWidth: '52%', textAlign: 'right', color: theme.fg2,
          ...(valueMono ? { ...fontStyle('500', true), fontSize: 14, lineHeight: 20 } : { ...fontStyle('400'), fontSize: 14, lineHeight: 20 }),
          ...TABULAR_NUMS,
        }}>{value}</Text>
      ) : null}
      <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );
}

function AppGrid({ apps, onPress }: { apps: readonly HubAppTile[]; onPress: (slug: string) => void }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: 2 }}>
      {apps.map((app) => (
        <View key={app.slug} style={{ width: '50%', paddingHorizontal: 4, paddingBottom: 8 }}>
          <Tap accessibilityRole="button" accessibilityLabel={`${app.name}、${app.status}`} onPress={() => onPress(app.slug)}
            style={{ minHeight: 100, borderRadius: 22, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 11,
              backgroundColor: theme.fill, gap: 9,
              ...(app.attention ? { boxShadow: `inset 0 0 0 2.5px ${theme.red}` } : null) }}>
            <View style={{ height: 26, flexDirection: 'row', alignItems: 'center' }}>
              <BrandMark slug={app.slug} name={app.name} size={24} />
            </View>
            <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 19, color: theme.fg }}>
              {app.name}
            </Text>
            {app.caption ? (
              <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.red }}>
                {app.caption}
              </Text>
            ) : null}
          </Tap>
        </View>
      ))}
    </View>
  );
}

function LimitMeter({ meter }: { meter: HubLimitMeter }) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(0);
  const palette = meter.low ? AGENT_PALETTE[5] : AGENT_PALETTE[meter.colorIndex % AGENT_PALETTE.length];
  const fill = agentColor(palette.light, theme.dark);
  const onFill = theme.dark ? theme.bg : theme.fg;
  const label = [meter.provider, meter.label, `残り ${meter.percent}%`, `リセット: ${meter.reset}`].join('、');
  const row = { height: 58, paddingHorizontal: 16, flexDirection: 'row' as const, alignItems: 'center' as const,
    justifyContent: 'space-between' as const, gap: 10 };
  const clipped = Math.max(0, Math.round(width * meter.percent / 100));
  return (
    <>
      <View accessible accessibilityRole="text" accessibilityLabel={label}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{ height: 58, marginTop: 8, borderRadius: 20, backgroundColor: theme.fill, overflow: 'hidden' }}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={row}>
          <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
            {meter.label}
          </Text>
          <Text style={{ ...fontStyle('800'), ...TABULAR_NUMS, fontSize: 21, lineHeight: 27, color: theme.fg }}>
            {`${meter.percent}%`}
          </Text>
        </View>
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${meter.percent}%`, backgroundColor: fill, borderRadius: 20 }} />
        {width > 0 ? (
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: clipped, overflow: 'hidden', borderRadius: 20 }}>
            <View style={[row, { width }]}>
              <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: onFill }}>
                {meter.label}
              </Text>
              <Text style={{ ...fontStyle('800'), ...TABULAR_NUMS, fontSize: 21, lineHeight: 27, color: onFill }}>
                {`${meter.percent}%`}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
      <Text style={{ marginTop: 5, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
        {`${meter.provider}・${meter.reset}`}
      </Text>
    </>
  );
}

function LoadingLine({ label }: { label: string }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLabel={label} style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Spinner size={16} />
      <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{`${label}…`}</Text>
    </View>
  );
}

function EmptyLine({ children }: { children: string }) {
  const { theme } = useTheme();
  return (
    <Text style={{ paddingVertical: 10, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
      {children}
    </Text>
  );
}
