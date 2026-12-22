// D-Offline: the server cannot be reached (down → trying → back), or the sign-in has expired (auth).
// trying / back follow the live connection state; auth comes from the route. The first Agent sleeps through it, stirs
// while the server is called, and is up again once it answers.
import React from 'react';
import { Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, Card, PeekFace, PeekPage, PrimaryButton, TextButton, agentPalette, faceOf, usePeekSize, type IconName, type Mood, type StatusTone,
} from '../../components';
import { faceKeyOf } from '../../hermes/bots/bot-meta';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { clock, dayDiff } from '../../hermes/routines/routine-format';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { hostOf, serverName } from '../connection';
import { ServerRow } from '../settings/ServerRow';
import { StatusBacking } from './StatusBacking';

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
      title: 'もう一度\nサインインしてください',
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

  const face = faceOf(snap.profiles[0] ? faceKeyOf(snap.profiles[0]) : 'tomo');
  const mood: Mood = ({ down: 'asleep', trying: 'thinking', back: 'attention', auth: 'idle' } as const)[phase];
  const size = usePeekSize(), edge = Math.round(insets.top + 40 + size * 0.57);
  const focused = useIsFocused();
  return (
    <PeekPage edge={edge} field={agentPalette(face, theme).field} style={{ paddingHorizontal: 24, paddingBottom: insets.bottom + 28 }}
      stage={(scroll) => <PeekFace name={face} size={size} edge={edge} scroll={scroll} live={focused} mood={mood} />}
      header={(reveal) => <StatusBacking reveal={reveal} />}>
      <Text
        accessibilityRole="header"
        accessibilityLiveRegion={phase === 'trying' || phase === 'back' ? 'polite' : 'none'}
        style={{ marginTop: 24, fontSize: 25, ...fontStyle('700'), lineHeight: 35, letterSpacing: -0.3, color: theme.fg }}
      >
        {copy.title}
      </Text>
      <Text style={{ marginTop: 4, ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>{copy.body}</Text>

      <Card style={{ marginTop: 18 }}>
        <ServerRow host={host || '—'} tone={status.tone} status={status.label} minHeight={64} iconSize={21} />
      </Card>

      {phase === 'down' ? (
        <View accessibilityRole="list" accessibilityLabel="確認すること" style={{ marginTop: 18, gap: 10 }}>
          {TIPS.map(([icon, text]) => (
            <View key={icon} style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 4 }}>
              <AppIcon name={icon} size={18} color={theme.fg2} />
              <Text style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{text}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ marginTop: 'auto', paddingTop: 28, gap: 4 }}>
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
    </PeekPage>
  );
}
