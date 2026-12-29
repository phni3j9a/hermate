// D-Server: where the app is connected, a reachability check, how it signed in, and leaving the server.
// Following design/mock PAGES.server: a wash server card, the check button, kv rows for サーバー / サインイン,
// then 別のサーバーに接続 and サインアウト with their confirmations and the one-server note.
import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, ConfirmDialog, HeaderBack, PressableRow, ScreenHeader, Spinner, StatusDot, useHeaderPad, type StatusTone,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { authMethod, connectionStatus, displayHost, signOutBody } from '../connection';
import { MainButton, Note, PageHead, PageSection, PageSlab } from '../connectors/parts';
import { KVList } from './rows';
import { serverUpdateNotice } from './settings-logic';

type Check = { kind: 'idle' } | { kind: 'testing' } | { kind: 'ok'; ms: number } | { kind: 'failed' };

export function ServerScreen({ navigation }: RootScreenProps<'Server'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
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
    snap.state !== 'connected' ? live : check.kind === 'ok'
      ? { tone: 'ok', label: '正常です' }
      : check.kind === 'failed'
        ? { tone: 'error', label: '応答がありません' }
        : live;
  const https = snap.origin?.startsWith('https://');
  const testing = check.kind === 'testing';
  const value = { ...fontStyle('400'), fontSize: 15, lineHeight: 24, color: theme.fg } as const;
  const versionNotice = serverUpdateNotice(snap.server?.version);
  // Server is also on the auth-expired stack, where the app-only ServerSystem route is not registered.
  const canOpenSystem = snap.state !== 'auth_expired' && snap.state !== 'signed_out';

  const rowStyle = { minHeight: 58, paddingVertical: 8, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const lockLine = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <AppIcon name="lock" size={14} strokeWidth={2.2} color={theme.fg2} />
      <Text style={[value, { flexShrink: 1 }]}>端末の安全な領域に保存</Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="接続先" />
        <PageSlab style={{ paddingBottom: 28 + insets.bottom }}>
          <View style={{ backgroundColor: theme.fill, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 16 }}>
            <Text accessibilityRole="header" numberOfLines={2}
              style={{ ...fontStyle('700'), fontSize: 20, lineHeight: 28, color: theme.fg }}>{displayHost(snap) || '接続先'}</Text>
            <Text numberOfLines={2} style={{ marginTop: 2, ...fontStyle('400', true), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
              {snap.origin ?? '—'}
            </Text>
            <View accessibilityLiveRegion="polite" style={{ marginTop: 8, minHeight: 22, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {testing ? (
                <>
                  <Spinner size={13} />
                  <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>確認しています…</Text>
                </>
              ) : (
                <>
                  <StatusDot tone={status.tone} />
                  <Text style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{status.label}</Text>
                </>
              )}
            </View>
          </View>

          <MainButton label={testing ? '確認しています…' : '接続を確認'} icon="activity" tone="secondary" height={52}
            busy={testing} disabled={testing} accessibilityLabel="接続を確認" onPress={ping} style={{ marginTop: 8 }} />

          <PageSection title="サーバー" />
          <KVList rows={[
            { label: 'バージョン', value: snap.server?.version ?? '—' },
            {
              label: '通信',
              value: (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {https ? <AppIcon name="lock" size={14} strokeWidth={2.2} color={theme.fg2} /> : null}
                  <Text style={[value, { flexShrink: 1 }]}>{https ? '暗号化（HTTPS）' : '暗号化なし（開発用）'}</Text>
                </View>
              ),
            },
            {
              label: '応答',
              value: (
                <Text style={[value, TABULAR_NUMS]}>
                  {check.kind === 'ok' ? `${check.ms} ミリ秒` : '—'}
                </Text>
              ),
            },
          ]} />
          {versionNotice ? <Note icon="info" style={{ marginTop: 8 }}>{versionNotice}</Note> : null}

          <PageSection title="サインイン" />
          <KVList rows={[
            { label: 'ユーザー名', value: snap.username ?? '—' },
            { label: '方法', value: authMethod(snap) || '—' },
            { label: 'サインイン情報', value: snap.devAttach ? '保存していません' : lockLine },
          ]} />

          {canOpenSystem ? (
            <>
              <PageSection title="サーバー管理" />
              <PressableRow accessibilityLabel="システム管理" accessibilityRole="button"
                onPress={() => navigation.navigate('ServerSystem')}
                style={{ minHeight: 64, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 24, backgroundColor: theme.fill,
                  flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <AppIcon name="settings" size={20} strokeWidth={2} color={theme.fg} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>システム管理</Text>
                  <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>状態、再起動、更新</Text>
                </View>
                <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
              </PressableRow>
            </>
          ) : null}

          <View style={{ marginTop: 20, borderTopWidth: 1, borderTopColor: theme.line }}>
            <PressableRow accessibilityLabel="別のサーバーに接続" onPress={() => setAsk('switch')} style={rowStyle}>
              <AppIcon name="arrow-left-right" size={20} strokeWidth={2} color={theme.fg} />
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>別のサーバーに接続</Text>
              <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
            </PressableRow>
            <PressableRow accessibilityLabel="サインアウト" onPress={() => setAsk('out')}
              style={[rowStyle, { borderTopWidth: 1, borderTopColor: theme.line }]}>
              <AppIcon name="log-out" size={20} strokeWidth={2} color={theme.warn} />
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.warn }}>サインアウト</Text>
              <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
            </PressableRow>
          </View>
          <Note style={{ marginTop: 10 }}>
            {'つなげるサーバーは 1 つです。\n切り替えるとサインアウトしますが、\n会話やエージェントは元のサーバーに残ります。'}
          </Note>
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} />

      <ConfirmDialog
        visible={ask === 'out'}
        title="サインアウトしますか？"
        body={signOutBody(snap)}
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
        body={signOutBody(snap, true)}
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
