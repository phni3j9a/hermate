// D-Server: where the app is connected, a reachability check, how it signed in, and leaving the server.
import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, Card, ConfirmDialog, HeaderBack, KeyValue, ListRow, PillButton, ScreenHeader, SectionLabel, Separator, Spinner,
  TextButton, useHeaderPad, type StatusTone,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { connectionStatus, hostOf, serverName } from '../connection';
import { ServerRow } from './ServerRow';
import { SIGN_OUT_COPY } from './SettingsScreen';

type Check = { kind: 'idle' } | { kind: 'testing' } | { kind: 'ok'; ms: number } | { kind: 'failed' };

export function ServerScreen({ navigation }: RootScreenProps<'Server'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const snap = useAuthState();
  const [check, setCheck] = useState<Check>({ kind: 'idle' });
  const [ask, setAsk] = useState<'out' | 'switch' | null>(null);

  const ping = useCallback(() => {
    setCheck({ kind: 'testing' });
    Promise.resolve()
      .then(() => client.ping())
      .then(
        (s) => setCheck({ kind: 'ok', ms: Math.round(s.latencyMs) }),
        () => setCheck({ kind: 'failed' }),
      );
  }, [client]);
  useEffect(ping, [ping]);

  const live = connectionStatus(snap);
  const status: { tone: StatusTone; label: string } =
    check.kind === 'ok'
      ? { tone: 'ok', label: '正常です · たったいま確認' }
      : check.kind === 'failed'
        ? { tone: 'error', label: '応答がありません · たったいま確認' }
        : live;
  const https = snap.origin?.startsWith('https://');
  const value = { ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        <Card>
          <ServerRow
            host={hostOf(snap.origin)}
            tone={status.tone}
            status={check.kind === 'testing' ? '確認しています…' : status.label}
            statusNode={
              check.kind === 'testing' ? (
                <>
                  <Spinner size={12} />
                  <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>確認しています…</Text>
                </>
              ) : undefined
            }
            accessory={
              <PillButton label="確認" icon="activity" onCard disabled={check.kind === 'testing'} onPress={ping}
                accessibilityLabel="接続を確認" />
            }
          />
        </Card>

        <SectionLabel inset={4} style={{ marginTop: 8 }}>サーバー</SectionLabel>
        <Card style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
          <KeyValue label="アドレス" first>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, color: theme.fg, ...fontStyle('400', true) }}>{snap.origin ?? '—'}</Text>
          </KeyValue>
          <KeyValue label="バージョン"><Text style={value}>{serverName(snap) ?? '—'}</Text></KeyValue>
          <KeyValue label="通信">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {https ? <AppIcon name="lock" size={14} strokeWidth={2.2} color={theme.fg2} /> : null}
              <Text style={value}>{https ? '暗号化（HTTPS）' : '暗号化なし（開発用）'}</Text>
            </View>
          </KeyValue>
          <KeyValue label="応答"><Text style={[value, TABULAR_NUMS]}>{check.kind === 'ok' ? `${check.ms} ms` : '—'}</Text></KeyValue>
        </Card>

        <SectionLabel inset={4} style={{ marginTop: 8 }}>サインイン</SectionLabel>
        <Card>
          <ListRow label="ユーザー名" value={snap.username ?? '—'} />
          <Separator />
          <ListRow label="方法" value={snap.devAttach ? '開発用アタッチ' : 'パスワード'} />
          <Separator />
          <ListRow
            label="サインイン情報"
            accessibilityLabel="サインイン情報、端末の安全な領域に保存"
            accessory={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <AppIcon name="lock" size={14} strokeWidth={2.2} color={theme.fg2} />
                <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>端末の安全な領域に保存</Text>
              </View>
            }
          />
        </Card>

        <Card style={{ marginTop: 16 }}>
          <ListRow icon="arrow-left-right" label="別のサーバーにつなぐ" onPress={() => setAsk('switch')} />
        </Card>
        <Text style={{ marginTop: 8, paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {'つなげるサーバーは 1 つです。\n切り替えるとサインアウトします。\n会話や Bot は元のサーバーに残ります。'}
        </Text>

        <TextButton label="サインアウト" icon="log-out" danger onPress={() => setAsk('out')} style={{ marginTop: 8 }} />
      </ScrollView>

      <ScreenHeader title="接続先" left={<HeaderBack onPress={() => navigation.goBack()} />} />

      <ConfirmDialog
        visible={ask === 'out'}
        title={SIGN_OUT_COPY.title}
        body={SIGN_OUT_COPY.body}
        confirmLabel="サインアウト"
        confirmIcon="log-out"
        onCancel={() => setAsk(null)}
        onConfirm={() => {
          setAsk(null);
          void client.signOut().catch(() => {});
        }}
      />
      <ConfirmDialog
        visible={ask === 'switch'}
        title="別のサーバーにつなぎますか？"
        body={'いまのサーバーからサインアウトして、\nサインインの画面に戻ります。'}
        confirmLabel="切り替える"
        confirmIcon="arrow-left-right"
        onCancel={() => setAsk(null)}
        onConfirm={() => {
          setAsk(null);
          void client.signOut().catch(() => {});
        }}
      />
    </View>
  );
}
