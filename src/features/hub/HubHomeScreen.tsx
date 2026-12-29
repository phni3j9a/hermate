// 管理 (design/mock/js/hub.js HUB): one page for everything that is not a conversation, a routine or a task. Usage,
// connectors, the vault, models, notifications and safety, display, then this app; every item lives in one place.
// Values come from the cached project hooks; nothing is invented when a source is loading, offline or empty.
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, PressableRow, SegmentedControl, Spinner, Tap, useDockPad, type IconName,
} from '../../components';
import { pushEnabled } from '../../config/release';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { apiKeyGroups } from '../../hermes/vault/providers-api';
import { setTeamView, updatePrefs, usePrefs, type TeamView } from '../../storage/prefs-store';
import { fontStyle, TABULAR_NUMS, useTheme, type ThemeMode } from '../../theme';
import { shortModelName } from '../chat/logic/api';
import { modelCounts } from '../chat/logic/model-list';
import { connectionStatus, displayHost } from '../connection';
import { Logo, McpTile, MiniAction, Note, Notice, PageSection } from '../connectors/parts';
import { useApps, useMcpServers } from '../connectors/use-connectors';
import { useLock } from '../lock/lock-store';
import { usePushPaired } from '../notifications/use-push';
import { RichRemainingBar } from '../rate-limits/bars';
import { useRateLimits } from '../rate-limits/useRateLimits';
import { APP_VERSION } from '../settings/app-info';
import { ToggleRow } from '../settings/rows';
import { ServerRow } from '../settings/ServerRow';
import { lockSummary } from '../settings/settings-logic';
import { useEnvKeys, useProviders, useVault, useVaultSources } from '../vault/use-vault';
import { hubLimitGroups, hubLinks, hubManagerLabel, type HubLimitMeter, type HubLink } from './home-model';
import { HubSearch } from './HubSearch';

const THEME_OPTIONS = [
  { value: 'system', label: '自動' },
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
] as const satisfies readonly { value: ThemeMode; label: string }[];
const TEAM_OPTIONS = [
  { value: 'body', label: '全体（動きあり）' },
  { value: 'list', label: '一覧（軽量）' },
] as const satisfies readonly { value: TeamView; label: string }[];

export function HubHomeScreen() {
  const navigation = useNavigation();
  const { theme, mode, setMode } = useTheme();
  const insets = useSafeAreaInsets();
  const prefs = usePrefs();
  const snap = useAuthState();
  const client = useHermesClient();
  const limits = useRateLimits();
  const apps = useApps();
  const mcp = useMcpServers();
  const vault = useVault();
  const sources = useVaultSources();
  const envKeys = useEnvKeys();
  const providers = useProviders();
  const lock = useLock();
  const pushPaired = usePushPaired();
  const [searching, setSearching] = useState(false);
  const bottom = useDockPad('dockt');
  const connected = snap.state === 'connected';
  const closeSearch = useCallback(() => setSearching(false), []);

  const links = useMemo(() => hubLinks(apps.data, mcp.data), [apps.data, mcp.data]);
  const attention = links.filter((l) => l.attention).length;
  const groups = hubLimitGroups(limits.providers, prefs.hubGauges, limits.now);

  const errors = connected ? [
    limits.error, apps.error, mcp.error, vault.error, sources.error, envKeys.error, providers.error,
  ].filter((e): e is string => !!e) : [];
  const reloadAll = () => {
    void limits.refresh();
    for (const remote of [apps, mcp, vault, sources, envKeys, providers]) void remote.reload();
  };

  // ---------------------------------------------------------------- values (never invent a 0 while loading)
  const waiting = (error?: string | null) => error && connected ? '取得できません' : connected ? '…' : '—';
  const countValue = (count: number | null | undefined, error?: string | null) => count != null ? `${count}件` : waiting(error);
  const keyCount = envKeys.data ? apiKeyGroups(envKeys.data).set.length : null;
  const providerCount = providers.data ? providers.data.providers.filter((p) => p.connected).length : null;
  const model = providers.data?.currentModel ?? prefs.defaultModel;
  const modelValue = model ? shortModelName(model) : providers.data ? 'サーバーの既定' : waiting(providers.error);
  const managerValue = sources.data ? (hubManagerLabel(sources.data) ?? '—') : waiting(sources.error);
  const shown = providers.data ? modelCounts(providers.data.modelLists, prefs) : null;
  const status = connectionStatus(snap);
  const serverTone = snap.state === 'offline' || snap.state === 'auth_expired' ? 'error' as const : status.tone;
  const lockValue = lock.settings ? lockSummary(lock.settings) ?? undefined : undefined;

  const linksPending = connected && ((!apps.data && !apps.error) || (!mcp.data && !mcp.error));
  const openLink = (l: HubLink) => l.kind === 'app' ? navigation.navigate('AppDetail', { slug: l.id }) : navigation.navigate('McpDetail', { name: l.id });

  if (searching) return <View style={{ flex: 1, backgroundColor: theme.bg }}><HubSearch onClose={closeSearch} /></View>;
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingTop: insets.top + 8, paddingLeft: insets.left + 22, paddingRight: insets.right + 22 }}>
          <Text accessibilityRole="header"
            style={{ ...fontStyle('700'), fontSize: 29, lineHeight: 37, letterSpacing: -0.4, color: theme.fg }}>管理</Text>
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
            {snap.demo ? 'デモモード・架空データ' : connected ? '利用枠、連携、モデル、設定' : status.label}
          </Text>
        </View>

        <View style={{ flexGrow: 1, marginTop: 22, backgroundColor: theme.surface, borderTopLeftRadius: 34, borderTopRightRadius: 34,
          paddingTop: 26, paddingLeft: insets.left + 20, paddingRight: insets.right + 20, paddingBottom: bottom + 10 }}>
          <Tap accessibilityRole="button" accessibilityLabel="会話、エージェント、連携、設定を検索" onPress={() => setSearching(true)}
            style={{ minHeight: 50, paddingHorizontal: 15, borderRadius: 25, backgroundColor: theme.fill,
              flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <AppIcon name="search" size={20} strokeWidth={2.2} color={theme.fg2} />
            <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>
              会話、エージェント、連携、設定を検索
            </Text>
          </Tap>

          {TEST_PROFILE_ONLY || !connected || errors.length > 0 ? (
            <View style={{ gap: 8, marginTop: 8 }}>
              {TEST_PROFILE_ONLY ? (
                <Notice tone="info" text={`テストモードです。書き込みは ${TEST_PROFILE} に制限されています。`} />
              ) : null}
              {!connected ? (
                <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。"
                  action={snap.state === 'offline' ? '再接続' : undefined}
                  onAction={() => void client.reconnect().catch(() => {})} />
              ) : null}
              {errors.length > 0 ? (
                <Notice tone="error" text={errors.length === 1 ? errors[0] : '一部の情報を読み込めませんでした'}
                  action="再試行" onAction={reloadAll} />
              ) : null}
            </View>
          ) : null}

          <PageSection title="利用枠" action={<MiniAction label="すべて" accessibilityLabel="利用枠をすべて見る"
            onPress={() => navigation.navigate('RateLimits')} />} />
          {groups.length ? groups.map((g, i) => (
            <View key={g.slug} style={{ marginTop: i ? 14 : 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 10 }}>
                <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{g.name}</Text>
                {g.inUse ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>既定のモデルで使用中</Text> : null}
              </View>
              {g.meters.map((meter) => <HubMeter key={meter.key} provider={g.name} meter={meter} />)}
            </View>
          )) : limits.providers.length ? (
            <Row first icon="pin" label="表示するゲージを選ぶ" onPress={() => navigation.navigate('RateLimits')} />
          ) : limits.loading && connected ? (
            <LoadingLine label="利用枠を取得しています" />
          ) : (
            <EmptyLine>{!connected ? '接続すると利用枠を表示します' : limits.error ? '利用状況を表示できません'
              : '使用状況はまだありません。AI プロバイダーを接続すると、残りがここに表示されます。'}</EmptyLine>
          )}

          <PageSection title="連携" aside={attention ? `${attention}件は確認が必要` : undefined}
            action={<MiniAction label="すべて" accessibilityLabel="連携をすべて見る" onPress={() => navigation.navigate('Connectors')} />} />
          {links.length || !linksPending ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}
              style={{ marginLeft: -20 - insets.left, marginRight: -20 - insets.right }}
              contentContainerStyle={{ paddingTop: 6, paddingLeft: 12 + insets.left, paddingRight: 12 + insets.right }}>
              {links.map((l) => <LinkTile key={`${l.kind}:${l.id}`} link={l} onPress={() => openLink(l)} />)}
              {connected && !TEST_PROFILE_ONLY ? <LinkTile onPress={() => navigation.navigate('Catalog', {})} /> : null}
            </ScrollView>
          ) : <LoadingLine label="連携を読み込んでいます" />}
          {!links.length && !connected ? <EmptyLine>接続すると連携を表示します</EmptyLine> : null}
          <Row first={!links.length} icon="puzzle" label="プラグイン" sub="エージェントごとに追加・有効化・更新"
            onPress={() => navigation.navigate('Plugins')} />

          <PageSection title="保管庫" />
          <Row first icon="lock" label="パスワード・カード・住所" value={countValue(vault.data?.length, vault.error)}
            onPress={() => navigation.navigate('Vault')} />
          <Row icon="key-round" label="外部パスワード管理" value={managerValue} onPress={() => navigation.navigate('Managers')} />
          <Row icon="terminal" label="API キー" value={countValue(keyCount, envKeys.error)} onPress={() => navigation.navigate('ApiKeys')} />

          <PageSection title="モデル" />
          <Row first icon="brain" label="既定のモデル" value={modelValue} valueMono={!!model}
            onPress={() => navigation.navigate('ModelPicker', { scope: 'app' })} />
          <Row icon="eye" label="表示するモデル" value={shown ? `${shown.visible} / ${shown.total}件` : waiting(providers.error)}
            onPress={() => navigation.navigate('ModelManage')} />
          <Row icon="server" label="AI プロバイダー" value={providerCount != null ? `${providerCount}件接続中` : waiting(providers.error)}
            onPress={() => navigation.navigate('Providers')} />

          <PageSection title="通知と安全" />
          {pushEnabled && !snap.demo ? (
            <Row first icon="bell-ring" label="プッシュ通知" value={pushPaired ? 'この端末: オン' : '未設定'}
              onPress={() => navigation.navigate('Push')} />
          ) : null}
          <Row first={!(pushEnabled && !snap.demo)} icon="shield" label="ロックと本人確認" value={snap.demo ? 'デモ中は変更不可' : lockValue}
            onPress={snap.demo ? undefined : () => navigation.navigate('LockSettings')} />

          <PageSection title="表示" />
          <SettingLabel>テーマ</SettingLabel>
          <SegmentedControl label="テーマ" options={THEME_OPTIONS} value={mode} onChange={setMode} track="seg" stretch />
          <SettingLabel style={{ marginTop: 14 }}>チームの表示</SettingLabel>
          <SegmentedControl label="チームの表示" options={TEAM_OPTIONS} value={prefs.teamView}
            onChange={(view) => void setTeamView(view).catch(() => {})} track="seg" stretch />
          <Note style={{ marginTop: 5 }}>一覧で動くのは、作業中のエージェントだけです。重いときや、人数が多いときに向いています。</Note>
          <View style={{ marginTop: 8 }}>
            <ToggleRow first icon="monitor" label="作業の画面を自動で開く" sub="パソコンやブラウザの操作が始まると、会話の上に小さく表示します"
              value={prefs.liveAutoOpen} onValueChange={(on) => void updatePrefs({ liveAutoOpen: on }).catch(() => {})} />
          </View>

          <PageSection title="接続とアプリ" />
          {snap.demo ? (
            <>
              <Row first icon="info" label="デモモード" sub="オフライン・架空データ" />
              <Row icon="server" label="システム管理" onPress={() => navigation.navigate('ServerSystem')} />
              <Row icon="log-out" label="デモを終了" onPress={() => client.stopDemo()} />
            </>
          ) : (
            <ServerRow label="接続先" host={displayHost(snap) || '—'} tone={serverTone} status={connected ? '接続中' : status.label}
              onPress={() => navigation.navigate('Server')} />
          )}
          <Row icon="play" label="使い方を見る" onPress={() => navigation.navigate('Intro', { again: true })} />
          <Row icon="info" label="このアプリについて" value={APP_VERSION} onPress={() => navigation.navigate('About')} />
        </View>
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- pieces

function SettingLabel({ children, style }: { children: string; style?: { marginTop: number } }) {
  const { theme } = useTheme();
  return <Text style={[{ marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }, style]}>{children}</Text>;
}

/** A 58 dp row; without `onPress` it only reads. */
function Row({ icon, label, sub, value, valueMono, first, onPress }: {
  icon: IconName; label: string; sub?: string; value?: string; valueMono?: boolean; first?: boolean; onPress?: () => void;
}) {
  const { theme } = useTheme();
  const accessibilityLabel = [label, sub, value].filter(Boolean).join('、');
  const style = { minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12,
    borderTopWidth: first ? 0 : 1, borderTopColor: theme.line } as const;
  const body = (
    <>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name={icon} size={21} strokeWidth={1.9} color={theme.fg2} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{label}</Text>
        {sub ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{sub}</Text> : null}
      </View>
      {value ? (
        <Text numberOfLines={1} style={{ flexShrink: 1, maxWidth: '52%', textAlign: 'right', color: theme.fg2,
          ...fontStyle(valueMono ? '500' : '400', valueMono), fontSize: 14, lineHeight: 20, ...TABULAR_NUMS }}>{value}</Text>
      ) : null}
      {onPress ? <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
    </>
  );
  return onPress ? (
    <PressableRow accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={style}>{body}</PressableRow>
  ) : <View accessible accessibilityLabel={accessibilityLabel} style={style}>{body}</View>;
}

/** A connected app or MCP server; without `link`, the way to add one. */
function LinkTile({ link, onPress }: { link?: HubLink; onPress: () => void }) {
  const { theme } = useTheme();
  const name = link?.name ?? '追加';
  return (
    <Tap accessibilityRole="button" accessibilityLabel={link ? `${name}、${link.status}` : 'アプリを連携'} onPress={onPress}
      style={{ width: 78, alignItems: 'center', gap: 7, paddingBottom: 4 }}>
      <View style={{ width: 58, height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
        ...(link ? { backgroundColor: theme.fill } : { borderWidth: 2, borderColor: theme.line }) }}>
        {!link ? <AppIcon name="plus" size={24} strokeWidth={2.2} color={theme.fg} />
          : link.kind === 'app' ? <Logo bare slug={link.id} name={name} url={link.logoUrl} /> : <McpTile bare name={name} />}
        {link?.attention ? (
          <View style={{ position: 'absolute', top: -4, right: -4, width: 22, height: 22, borderRadius: 11, backgroundColor: theme.inv,
            alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 0 2.5px ${theme.surface}` }}>
            <Text allowFontScaling={false} style={{ ...fontStyle('800'), fontSize: 14, lineHeight: 20, color: theme.invfg }}>!</Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={2} style={{ maxWidth: 74, textAlign: 'center', ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{name}</Text>
    </Tap>
  );
}

function HubMeter({ provider, meter }: { provider: string; meter: HubLimitMeter }) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 8 }}>
      <RichRemainingBar percent={meter.percent} label={meter.label} colorIndex={meter.colorIndex}
        accessibilityLabel={[provider, meter.label, `残り ${meter.percent}%`, meter.reset].join('、')} />
      <Text style={{ marginTop: 5, paddingHorizontal: 4, ...fontStyle('400'), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
        {meter.reset}
      </Text>
    </View>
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
    <Text style={{ paddingVertical: 10, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{children}</Text>
  );
}
