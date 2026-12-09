// D-Settings, Phase 1A: the server and account, chat defaults, notifications, theme, about and sign-out.
// (The mock's "AI プロバイダー" and "プッシュ通知" rows come with later phases.)
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, Card, ConfirmDialog, HeaderBack, ListRow, ScreenHeader, SectionLabel, SegmentedControl, Separator,
  TextButton, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs, type Prefs, type ReasoningEffort } from '../../storage/prefs-store';
import { useTheme, type ThemeMode } from '../../theme';
import { connectionStatus, displayHost, displayUser } from '../connection';
import { APP_VERSION } from './app-info';
import { ServerRow } from './ServerRow';

export const EFFORT_LABEL: Record<ReasoningEffort, string> = { off: 'オフ', low: '低', medium: '中', high: '高' };

const THEME_OPTIONS = [
  { value: 'system', label: 'システム' },
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
] as const satisfies readonly { value: ThemeMode; label: string }[];

const NOTIFY: [keyof Prefs['notifications'], string][] = [
  ['reply', '返信が届いたとき'],
  ['ask', '承認や質問があるとき'],
  ['routine', 'ルーティンの結果'],
];

export const SIGN_OUT_COPY = {
  title: 'サインアウトしますか？',
  body: 'この端末のサインイン情報を消します。\n会話や Bot はサーバーに残ります。',
} as const;

export function SettingsScreen({ navigation }: RootScreenProps<'Settings'>) {
  const { theme, mode, setMode } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const snap = useAuthState();
  const prefs = usePrefs();
  const [askOut, setAskOut] = useState(false);
  const status = connectionStatus(snap);
  const host = displayHost(snap);
  const user = displayUser(snap);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        <Card>
          <ServerRow host={host} tone={status.tone} status={status.label} onPress={() => navigation.navigate('Server')} />
          <Separator />
          <ListRow label="アカウント" value={user} />
        </Card>

        <SectionLabel inset={4} style={{ marginTop: 8 }}>チャット</SectionLabel>
        <Card>
          <ListRow label="既定のモデル" value={prefs.defaultModel ?? 'サーバーの既定'}
            onPress={() => navigation.navigate('ModelPicker', { scope: 'app' })} />
          <Separator />
          <ListRow label="思考の深さ" value={EFFORT_LABEL[prefs.defaultReasoningEffort]}
            onPress={() => navigation.navigate('ModelPicker', { scope: 'app' })} />
          <Separator />
          <ListRow label="アーカイブ済みのチャット" onPress={() => navigation.navigate('Archive')} />
        </Card>

        <SectionLabel inset={4} style={{ marginTop: 8 }}>通知</SectionLabel>
        <Card>
          {NOTIFY.map(([key, label], i) => (
            <React.Fragment key={key}>
              {i ? <Separator /> : null}
              <ListRow label={label} style={{ paddingRight: 12 }}
                accessory={
                  <AppSwitch label={label} value={prefs.notifications[key]}
                    onValueChange={(on) => void updatePrefs({ notifications: { [key]: on } }).catch(() => {})} />
                } />
            </React.Fragment>
          ))}
        </Card>

        <SectionLabel inset={4} style={{ marginTop: 8 }}>表示</SectionLabel>
        <Card>
          <ListRow label="テーマ" minHeight={56} style={{ paddingRight: 10 }}
            accessory={<SegmentedControl label="テーマ" options={THEME_OPTIONS} value={mode} onChange={setMode} track="seg" minWidth={58} />} />
        </Card>

        <Card style={{ marginTop: 16 }}>
          <ListRow label="このアプリについて" value={APP_VERSION} onPress={() => navigation.navigate('About')} />
        </Card>

        <TextButton label="サインアウト" icon="log-out" danger onPress={() => setAskOut(true)} style={{ marginTop: 8 }} />
      </ScrollView>

      <ScreenHeader title="設定" left={<HeaderBack onPress={() => navigation.goBack()} />} />

      <ConfirmDialog
        visible={askOut}
        title={SIGN_OUT_COPY.title}
        body={SIGN_OUT_COPY.body}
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
