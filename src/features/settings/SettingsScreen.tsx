// D-Settings: account & server, models (with providers, limits and API keys), notifications & security (push and
// app lock / step-up auth in a sheet), appearance (theme, live panel auto-open, tab bar) and this app. Following
// design/mock PAGES.setup: one paper slab with アカウント / モデル / 通知と安全 / 外観 / このアプリ sections, no
// decorative faces. The lock settings stay the existing LockSettingsSection (in a BottomSheet, no new route).
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { Linking, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, AppSwitch, BottomSheet, ConfirmDialog, HeaderBack, PressableRow, ScreenHeader, SegmentedControl,
  useDockPad, useHeaderPad, type IconName,
} from '../../components';
import { PRIVACY_POLICY_URL, pushEnabled } from '../../config/release';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs } from '../../storage/prefs-store';
import { fontStyle, TABULAR_NUMS, useTheme, type ThemeMode } from '../../theme';
import { loadProviders } from '../../hermes/vault/providers-api';
import { shortModelName } from '../chat/logic/api';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { authMethod, connectionStatus, displayHost, displayUser, signOutBody } from '../connection';
import { Loading, Notice, PageHead, PageSection, PageSlab } from '../connectors/parts';
import { LockSettingsSection } from '../lock/LockSettingsSection';
import { useLock } from '../lock/lock-store';
import { usePushPaired } from '../notifications/use-push';
import { APP_VERSION } from './app-info';
import { ServerRow } from './ServerRow';
import { lockSummary } from './settings-logic';

const THEME_OPTIONS = [
  { value: 'system', label: '自動' },
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
] as const satisfies readonly { value: ThemeMode; label: string }[];

function Row({ label, sub, value, icon, onPress, danger, disabled, first, accessibilityLabel }: {
  label: string;
  sub?: string;
  value?: string;
  icon?: IconName;
  onPress?: () => void;
  danger?: boolean;
  disabled?: boolean;
  first?: boolean;
  accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const color = danger ? theme.warn : theme.fg;
  const valueColor = danger ? theme.warn : theme.fg2;
  const body = (
    <>
      {icon ? (
        <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name={icon} size={20} strokeWidth={2} color={color} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color }}>{label}</Text>
        {sub ? <Text numberOfLines={2} style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{sub}</Text> : null}
      </View>
      {value ? (
        <Text numberOfLines={1} style={{ flexShrink: 1, maxWidth: '52%', textAlign: 'right', ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: valueColor }}>
          {value}
        </Text>
      ) : null}
      {onPress && !disabled ? <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
    </>
  );
  const style = [
    { minHeight: 58, paddingVertical: 8, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 },
    !first && { borderTopWidth: 1, borderTopColor: theme.line },
    disabled && { opacity: 0.5 },
  ];
  if (onPress && !disabled) {
    return (
      <PressableRow accessibilityLabel={accessibilityLabel ?? [label, sub, value].filter(Boolean).join('、')} onPress={onPress} style={style}>
        {body}
      </PressableRow>
    );
  }
  return (
    <View accessible accessibilityLabel={accessibilityLabel ?? [label, sub, value].filter(Boolean).join('、')} style={style}>
      {body}
    </View>
  );
}

function ToggleRow({ label, sub, icon, value, onValueChange, disabled, first }: {
  label: string;
  sub?: string;
  icon?: IconName;
  value: boolean;
  onValueChange: (on: boolean) => void;
  disabled?: boolean;
  first?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={[
      { minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
      !first && { borderTopWidth: 1, borderTopColor: theme.line },
      disabled && { opacity: 0.5 },
    ]}>
      {icon ? (
        <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name={icon} size={20} strokeWidth={2} color={theme.fg} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
        {sub ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{sub}</Text> : null}
      </View>
      <AppSwitch label={label} value={value} disabled={disabled} onValueChange={onValueChange} />
    </View>
  );
}

export function SettingsScreen({ route }: RootScreenProps<'Settings'> | MainTabScreenProps<'SetupTab'> | HubStackScreenProps<'HubSetup'>) {
  const navigation = useNavigation();
  const dockPad = useDockPad('dockt');
  const { theme, mode, setMode } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const top = useHeaderPad(60);
  const client = useHermesClient();
  const snap = useAuthState();
  const prefs = usePrefs();
  const options = useModelOptions();
  const model = options.model ?? prefs.defaultModel;
  const lock = useLock();
  const pushPaired = usePushPaired();
  const [askOut, setAskOut] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const [providerCount, setProviderCount] = useState<number>();
  useFocusEffect(useCallback(() => {
    let live = true;
    setProviderCount(undefined);
    if (snap.state === 'connected') {
      void loadProviders(client).then(({ providers }) => live && setProviderCount(providers.filter(p => p.connected).length), () => {});
    }
    return () => { live = false; };
  }, [client, snap.state, snap.origin, snap.username]));
  const status = connectionStatus(snap);
  const host = displayHost(snap);
  const user = displayUser(snap);
  const connected = snap.state === 'connected';
  const serverTone = snap.state === 'offline' || snap.state === 'auth_expired' ? 'error' as const : status.tone;
  const serverStatus = connected ? '接続中' : status.label;
  const lockValue = lock.settings ? lockSummary(lock.settings) ?? undefined : undefined;
  const showPush = pushEnabled && !snap.demo;
  const bottom = route.name === 'Settings' ? 28 + insets.bottom : dockPad + 24;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="設定" />
        <PageSlab style={{ flexGrow: 1, paddingBottom: bottom }}>
          <PageSection title="アカウント" style={{ marginTop: 0 }} />
          <View>
            {snap.demo ? (
              <>
                <Row first icon="info" label="デモモード" sub="オフライン・架空データ" />
                <Row icon="log-out" label="デモを終了" onPress={() => client.stopDemo()} />
              </>
            ) : (
              <>
                <ServerRow label="接続先" host={host || '—'} tone={serverTone} status={serverStatus}
                  onPress={() => navigation.navigate('Server')} />
                <Row icon="user-round" label="アカウント" value={user || '—'} />
                <Row icon="key-round" label="サインイン方法" value={authMethod(snap) || '—'} />
              </>
            )}
          </View>

          <PageSection title="モデル" />
          <View>
            <Row first icon="brain" label="既定のモデル" value={model ? shortModelName(model) : 'サーバーの既定'}
              onPress={() => navigation.navigate('ModelPicker', { scope: 'app' })} />
            <Row icon="eye" label="表示とお気に入り" value={`${prefs.favoriteModels.length} 件`}
              accessibilityLabel={`モデルの表示とお気に入り、お気に入り ${prefs.favoriteModels.length} 件`}
              onPress={() => navigation.navigate('ModelManage')} />
            <Row icon="server" label="AI プロバイダー" value={providerCount === undefined ? undefined : `${providerCount} 件`}
              accessibilityLabel={providerCount === undefined ? 'AI プロバイダー' : `AI プロバイダー、${providerCount} 件`}
              onPress={() => navigation.navigate('Providers')} />
            <Row icon="gauge" label="利用枠" onPress={() => navigation.navigate('RateLimits')} />
            <Row icon="key-round" label="API キー" onPress={() => navigation.navigate('ApiKeys')} />
          </View>

          <PageSection title="通知と安全" />
          <View>
            {showPush ? (
              <Row first icon="bell-ring" label="プッシュ通知" value={pushPaired ? 'この端末: オン' : '未設定'}
                onPress={() => navigation.navigate('Push')} />
            ) : null}
            {snap.demo ? (
              <Row first={!showPush} icon="lock" label="アプリロック・生体認証" value="デモ中は変更不可" disabled />
            ) : (
              <Row first={!showPush} icon="lock" label="アプリロック・生体認証" value={lockValue}
                accessibilityLabel={`アプリロック・生体認証${lockValue ? `、${lockValue}` : ''}`}
                onPress={() => setLockOpen(true)} />
            )}
          </View>

          <PageSection title="外観" />
          <Text style={{ marginTop: 2, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>テーマ</Text>
          <View style={{ marginTop: 8 }}>
            <SegmentedControl label="テーマ" options={THEME_OPTIONS} value={mode} onChange={setMode} track="seg" stretch />
          </View>
          <View style={{ marginTop: 12 }}>
            <ToggleRow first icon="monitor" label="作業の画面を自動で開く" sub="パソコンやブラウザの操作が始まると、会話の上に小さく表示します"
              value={prefs.liveAutoOpen}
              onValueChange={(on) => void updatePrefs({ liveAutoOpen: on }).catch(() => {})} />
            <Row icon="pin" label="タブバー" value={`${prefs.pinnedTabs.length} 件`}
              accessibilityLabel={`タブバー、${prefs.pinnedTabs.length} 件`}
              onPress={() => navigation.navigate('TabBarEditor')} />
          </View>

          <PageSection title="このアプリ" />
          <View>
            <Row first icon="info" label="このアプリについて" value={APP_VERSION} onPress={() => navigation.navigate('About')} />
            <Row icon="shield" label="プライバシーポリシー" value={snap.demo ? 'オフライン' : undefined}
              onPress={snap.demo ? undefined : () => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})} />
            {!snap.demo ? (
              <Row danger icon="log-out" label="サインアウト" onPress={() => setAskOut(true)} />
            ) : null}
          </View>
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={route.name === 'SetupTab' ? null : <HeaderBack label={route.name === 'HubSetup' ? '管理に戻る' : undefined}
        onPress={() => route.name === 'HubSetup' ? navigation.dispatch(BACK_TO_HUB) : navigation.goBack()} />} />

      <BottomSheet visible={lockOpen} onClose={() => setLockOpen(false)} title="ロックと本人確認">
        <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: height * 0.68 }} contentContainerStyle={{ paddingBottom: 4 }}>
          {lock.settings ? <LockSettingsSection /> : lock.error ? (
            <View style={{ marginTop: 8 }}><Notice tone="error" text={lock.error} /></View>
          ) : <Loading />}
        </ScrollView>
      </BottomSheet>

      <ConfirmDialog
        visible={askOut}
        title="サインアウトしますか？"
        body={signOutBody(snap)}
        confirmLabel="サインアウト"
        confirmIcon="log-out"
        onCancel={() => setAskOut(false)}
        onConfirm={() => {
          setAskOut(false);
          void client.signOut().catch(() => {});
        }}
      />
    </View>
  );
}
