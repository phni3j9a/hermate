// D-Settings: the server and account, chat defaults (with the AI providers and API keys), notifications (with the D-Push
// entry), theme, about and sign-out.
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, Card, ConfirmDialog, FieldNote, HeaderBack, ListRow, ScreenHeader, SectionLabel, SegmentedControl,
  Separator, TextButton, useDockPad, useHeaderPad, type IconName,
} from '../../components';
import { PRIVACY_POLICY_URL, pushEnabled } from '../../config/release';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs, type Prefs } from '../../storage/prefs-store';
import { fontStyle, TABULAR_NUMS, useTheme, type ThemeMode } from '../../theme';
import { loadProviders } from '../../hermes/vault/providers-api';
import { shortModelName } from '../chat/logic/api';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { authMethod, connectionStatus, displayHost, displayUser, signOutBody } from '../connection';
import { LockSettingsSection } from '../lock/LockSettingsSection';
import { syncPushPrefs, usePushPaired } from '../notifications/use-push';
import { APP_VERSION } from './app-info';
import { ServerRow } from './ServerRow';

const THEME_OPTIONS = [
  { value: 'system', label: '自動' },
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
] as const satisfies readonly { value: ThemeMode; label: string }[];

const NOTIFY: [keyof Prefs['notifications'], string, IconName][] = [
  ['reply', '返信が届いたとき', 'message-circle'],
  ['ask', '承認や質問があるとき', 'hand'],
  ['routine', 'ルーティンの結果', 'calendar'],
];

function PushSection({ onPress }: { onPress: () => void }) {
  const client = useHermesClient();
  const prefs = usePrefs();
  const pushPaired = usePushPaired();
  return (
    <>
      <SectionLabel inset={4} style={{ marginTop: 8 }}>通知</SectionLabel>
      <Card>
        {NOTIFY.map(([key, label, icon]) => (
          <React.Fragment key={key}>
            <ListRow icon={icon} label={label} style={{ paddingRight: 12 }}
              accessory={
                <AppSwitch label={label} value={prefs.notifications[key]}
                  onValueChange={(on) => void updatePrefs({ notifications: { [key]: on } }).then(() => syncPushPrefs(client), () => {})} />
              } />
            <Separator left={48} />
          </React.Fragment>
        ))}
        <ListRow icon="bell-ring" label="プッシュ通知" value={pushPaired ? 'この端末: オン' : '未設定'} onPress={onPress} />
      </Card>
    </>
  );
}

export function SettingsScreen({ route }: RootScreenProps<'Settings'> | MainTabScreenProps<'SettingsTab'> | HubStackScreenProps<'HubSettings'>) {
  const navigation = useNavigation();
  const dockPad = useDockPad('dockt');
  const { theme, mode, setMode } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const snap = useAuthState();
  const prefs = usePrefs();
  const options = useModelOptions();
  const model = options.model ?? prefs.defaultModel;
  const [askOut, setAskOut] = useState(false);
  const [providerCount, setProviderCount] = useState<number>();
  useFocusEffect(useCallback(() => {
    let live = true;
    setProviderCount(undefined);
    if (snap.state === 'connected') {
      void loadProviders(client).then(({ providers }) => live && setProviderCount(providers.filter(p => p.connected).length), () => {});
    }
    return () => { live = false; };
  }, [client, snap.state, snap.origin, snap.username]));
  const countRow = (label: string, n?: number) => ({ label,
    accessibilityLabel: n === undefined ? label : `${label}、${n} 件`,
    accessory: n === undefined ? null : <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{n} 件</Text>,
  });
  const status = connectionStatus(snap);
  const host = displayHost(snap);
  const user = displayUser(snap);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: route.name === 'Settings' ? 24 + insets.bottom : dockPad }}>
        <Card>
          {snap.demo ? <ListRow icon="flask-conical" label="デモモード" value="オフライン・架空データ" /> :
            <ServerRow host={host} tone={status.tone} status={status.label} onPress={() => navigation.navigate('Server')} />}
          <Separator left={48} />
          <ListRow icon="user-round" label="アカウント" value={user} />
          {!snap.demo && <><Separator left={48} /><ListRow icon="key-round" label="サインイン方法" value={authMethod(snap)} /></>}
        </Card>

        <SectionLabel inset={4} style={{ marginTop: 8 }}>Agents</SectionLabel>
        <Card>
          <ListRow icon="sparkles" label="既定のモデル" value={model ? shortModelName(model) : 'サーバーの既定'}
            onPress={() => navigation.navigate('ModelPicker', { scope: 'app' })} />
          <Separator left={48} />
          <ListRow icon="eye" label="モデルの表示とお気に入り" value={prefs.favoriteModels.length ? `★ ${prefs.favoriteModels.length}` : undefined}
            accessibilityLabel={`モデルの表示とお気に入り${prefs.favoriteModels.length ? `、お気に入り ${prefs.favoriteModels.length} 件` : ''}`}
            onPress={() => navigation.navigate('ModelManage')} />
          <Separator left={48} />
          <ListRow icon="zap" {...countRow('AI プロバイダー', providerCount)} onPress={() => navigation.navigate('Providers')} />
          <Separator left={48} />
          <ListRow icon="activity" label="Rate Limits" onPress={() => navigation.navigate('RateLimits')} />
          <Separator left={48} />
          <ListRow icon="key-round" label="API キー" onPress={() => navigation.navigate('ApiKeys')} />
        </Card>

        {pushEnabled && !snap.demo && <PushSection onPress={() => navigation.navigate('Push')} />}

        {snap.demo ? <>
          <SectionLabel inset={4} style={{ marginTop: 8 }}>セキュリティ</SectionLabel>
          <Card><ListRow icon="lock" label="アプリロック・生体認証" value="デモ中は変更不可" /></Card>
        </> : <LockSettingsSection />}

        <SectionLabel inset={4} style={{ marginTop: 8 }}>表示</SectionLabel>
        <Card>
          <ListRow icon="sun-moon" label="テーマ" minHeight={56} style={{ paddingRight: 10 }}
            accessory={<SegmentedControl label="テーマ" options={THEME_OPTIONS} value={mode} onChange={setMode} track="seg" minWidth={58} />} />
          <Separator left={48} />
          <ListRow icon="monitor" label="ライブパネルを自動で開く" style={{ paddingRight: 12 }}
            accessory={<AppSwitch label="ライブパネルを自動で開く" value={prefs.liveAutoOpen}
              onValueChange={(on) => void updatePrefs({ liveAutoOpen: on }).catch(() => {})} />} />
        </Card>
        <View style={{ marginTop: 8 }}>
          <FieldNote>Computer Use や内蔵ブラウザの操作が始まると、チャット内にライブパネルを自動で開きます。</FieldNote>
        </View>

        <Card style={{ marginTop: 16 }}>
          <ListRow icon="info" label="このアプリについて" value={APP_VERSION} onPress={() => navigation.navigate('About')} />
          <Separator left={48} />
          <ListRow icon="shield" label="プライバシーポリシー" value={snap.demo ? 'オフライン' : undefined}
            onPress={snap.demo ? undefined : () => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})} />
        </Card>

        <TextButton label={snap.demo ? 'デモを終了' : 'サインアウト'} icon="log-out" danger
          onPress={() => snap.demo ? client.stopDemo() : setAskOut(true)} style={{ marginTop: 8 }} />
      </ScrollView>

      <ScreenHeader title="Settings" left={route.name === 'SettingsTab' ? null : <HeaderBack label={route.name === 'HubSettings' ? 'Hub に戻る' : undefined}
        onPress={() => route.name === 'HubSettings' ? navigation.dispatch(BACK_TO_HUB) : navigation.goBack()} />} />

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
