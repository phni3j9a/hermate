// D-Offline: the server cannot be reached (down → trying → back), or the sign-in has expired (auth).
// trying / back follow the live connection state; auth comes from the route.
import React from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, Card, PrimaryButton, Spinner, TextButton, type IconName, type StatusTone } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { clock, dayDiff } from '../../hermes/routines/routine-format';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { Fill } from '../chat/thread/Fill';
import { hostOf, serverName } from '../connection';
import { ServerRow } from '../settings/ServerRow';

type Phase = 'down' | 'trying' | 'back' | 'auth';

const TIPS: [IconName, string][] = [
  ['wifi', 'この端末がネットワークにつながっているか'],
  ['shield-check', 'VPN（Tailscale など）がオンになっているか'],
  ['power', 'サーバーで Hermes が動いているか'],
];

function lastConnection(timestamp: number) {
  const date = new Date(timestamp);
  const diff = dayDiff(timestamp, new Date());
  const day = diff === 0 ? '今日' : diff === -1 ? '昨日' : `${date.getMonth() + 1}/${date.getDate()}`;
  return `最後の接続 ${day} ${clock(timestamp)}`;
}

export function OfflineScreen({ navigation, route }: RootScreenProps<'Offline'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const client = useHermesClient();
  const snap = useAuthState();
  const host = hostOf(snap.origin);
  const phase: Phase =
    route.params.reason === 'auth'
      ? 'auth'
      : snap.state === 'connecting' || snap.state === 'reconnecting'
        ? 'trying'
        : snap.state === 'connected'
          ? 'back'
          : 'down';

  const copy = {
    down: {
      title: 'サーバーに接続できません',
      body: 'ネットワークか VPN が切れているか、\nサーバーが止まっている可能性があります。',
    },
    trying: { title: '接続しています…', body: `${host || 'サーバー'} を呼び出しています。` },
    back: { title: '接続が戻りました', body: '会話と Agent の状態を読み込み直しました。' },
    auth: {
      title: 'もう一度サインインしてください',
      body: 'サインインの有効期限が切れました。\n会話や Agent はサーバーに残っています。',
    },
  }[phase];
  const status: { tone: StatusTone; label: string } = {
    down: { tone: 'idle' as const, label: snap.lastConnectedAt === null ? 'つながっていません' : lastConnection(snap.lastConnectedAt) },
    trying: { tone: 'busy' as const, label: '接続中…' },
    back: { tone: 'ok' as const, label: serverName(snap) ? `接続中 · ${serverName(snap)}` : '接続中' },
    auth: { tone: 'attention' as const, label: 'サインインが必要' },
  }[phase];
  // The client stops retrying once it reports 'offline', so only 'trying' promises an automatic redial.
  const foot = {
    auth: 'サインインし直すと、続きから使えます。',
    back: '',
    trying: '接続が戻ると自動でつなぎ直します。',
    down: '「再接続」で、もう一度つなぎます。',
  }[phase];

  const mark =
    phase === 'trying' ? (
      <Spinner size={30} />
    ) : phase === 'back' ? (
      <AppIcon name="check" size={32} strokeWidth={2.2} color={theme.green} />
    ) : (
      <AppIcon name={phase === 'auth' ? 'key-round' : 'cloud-off'} size={32} strokeWidth={1.8} color={theme.fg2} />
    );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: insets.top, paddingBottom: insets.bottom + 28, paddingHorizontal: 24 }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            width: 72,
            height: 72,
            marginBottom: 10,
            borderRadius: 24,
            backgroundColor: theme.fill,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {phase === 'back' && <Fill radius={24} color={theme.green_t} />}
          {mark}
        </View>
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion={phase === 'trying' || phase === 'back' ? 'polite' : 'none'}
          style={{ fontSize: 22, ...fontStyle('700'), lineHeight: 30, color: theme.fg, textAlign: 'center' }}
        >
          {copy.title}
        </Text>
        <Text style={{ maxWidth: 300, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>{copy.body}</Text>

        <Card style={{ marginTop: 14, alignSelf: 'stretch' }}>
          <ServerRow host={host || '—'} tone={status.tone} status={status.label} minHeight={64} iconSize={21} />
        </Card>

        {phase === 'down' ? (
          <View accessibilityRole="list" accessibilityLabel="確認すること" style={{ marginTop: 14, alignSelf: 'stretch', gap: 8 }}>
            {TIPS.map(([icon, text]) => (
              <View key={icon} style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 4 }}>
                <AppIcon name={icon} size={18} color={theme.fg2} />
                <Text style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{text}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      <View style={{ gap: 4 }}>
        {phase === 'down' ? (
          <PrimaryButton label="再接続" icon="refresh-cw" onPress={() => void client.reconnect().catch(() => {})} />
        ) : phase === 'trying' ? (
          <PrimaryButton label="やめる" tone="quiet" onPress={() => client.cancelReconnect()} />
        ) : phase === 'back' ? (
          <PrimaryButton
            label="チャットに戻る"
            onPress={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('Main'))}
          />
        ) : (
          <PrimaryButton label="サインイン" onPress={() => navigation.navigate('SignIn')} />
        )}
        <TextButton label="接続先を確認" onPress={() => navigation.navigate('Server')} />
        <Text style={{ minHeight: 20, textAlign: 'center', ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{foot}</Text>
      </View>
    </View>
  );
}
