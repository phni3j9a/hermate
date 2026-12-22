// What each Hub card shows of the place it opens: who is there, how much is left, what is open, what is connected.
// Everything is read quietly; until it is known (or when the server does not offer it) a card says what it is for.
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { BrandMark, LivingFace, Spinner, StatusDot, peekTop } from '../../components';
import { appPhase } from '../../hermes/connectors/connectors-format';
import { listConnectors, listMcpServers, type ConnectorClient } from '../../hermes/connectors/connectors-api';
import { buildRoster, type RosterBot } from '../../hermes/bots/roster';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { createKanbanApi } from '../../hermes/kanban/kanban-api';
import type { FeatureId } from '../../navigation/hub-layout';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useBotsLocal } from '../bots/bots-store';
import { useBotAvatar } from '../bots/use-bot';
import { chatProfile } from '../chat/logic/api';
import { connectionStatus, displayHost } from '../connection';
import { useRemote } from '../connectors/use-connectors';
import { openTaskCount } from '../kanban/kanban-logic';
import { CompactBar } from '../rate-limits/bars';
import { focusWindows } from '../rate-limits/logic';
import { useRateLimits } from '../rate-limits/useRateLimits';

/** The room under a card's label. */
export const CARD_BODY = 64;
const ABOUT: Record<FeatureId, string> = {
  agents: '会話と Agent の一覧', connectors: 'アプリ、MCP、API キー', rateLimits: 'AI の利用枠の残り', settings: 'サーバーとアプリの設定',
  kanban: 'Agent に任せたタスク',
};

export interface CardFacts {
  /** Read after the card's name. */
  words?: string;
  body: React.ReactNode;
}

function Line({ children, strong, lines = strong ? 1 : 2 }: { children: React.ReactNode; strong?: boolean; lines?: number }) {
  const { theme } = useTheme();
  return <Text numberOfLines={lines} style={{ ...fontStyle(strong ? '500' : '400'), ...TABULAR_NUMS, flexShrink: 1, fontSize: 13, lineHeight: 19,
    color: strong ? theme.fg : theme.fg2 }}>{children}</Text>;
}

function Figure({ n, unit, note }: { n: number; unit: string; note: string }) {
  const { theme } = useTheme();
  return (
    <View>
      <Text style={{ color: theme.fg, ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 30, lineHeight: 36, letterSpacing: -0.5 }}>
        {n}<Text style={{ ...fontStyle('500'), fontSize: 14, letterSpacing: 0, color: theme.fg2 }}> {unit}</Text>
      </Text>
      <Line lines={1}>{note}</Line>
    </View>
  );
}

const CREW = 4, FACE = 82;
function CrewFace({ bot, left, seed, live, mood }: { bot: RosterBot; left: number; seed: number; live: boolean; mood: 'idle' | 'asleep' }) {
  const uri = useBotAvatar(bot.row, bot.meta);
  return (
    <View style={{ position: 'absolute', left, bottom: peekTop(bot.face, FACE) - FACE }}>
      <LivingFace name={bot.face} uri={uri} size={FACE} seed={seed} live={live} mood={mood} />
    </View>
  );
}

/** The Agents themselves, looking over the card's lower edge. */
function Crew({ bots, width, live, asleep }: { bots: RosterBot[]; width: number; live: boolean; asleep: boolean }) {
  const shown = bots.slice(0, CREW);
  const step = Math.min(54, (width - 8 - FACE) / Math.max(1, shown.length - 1));
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      {shown.map((bot, i) => <CrewFace key={bot.row.name} bot={bot} left={4 + i * step} seed={i * 0.29} live={live} mood={asleep ? 'asleep' : 'idle'} />)}
    </View>
  );
}

const loadLinked = async (c: ConnectorClient, profile: string) => {
  const [apps, mcp] = await Promise.all([listConnectors(c, profile), listMcpServers(c, profile)]);
  const linked = apps.available ? apps.connectors.filter((r) => r.connected && r.enabled) : [];
  return {
    apps: linked.filter((r) => appPhase(r) === 'connected').map((r) => r.connector),
    broken: linked.filter((r) => appPhase(r) !== 'connected').length,
    mcp: mcp.servers.filter((s) => s.enabled).length,
  };
};

export function useHubFacts(width: number): Record<FeatureId, CardFacts> {
  const { theme } = useTheme();
  const client = useHermesClient(), auth = useAuthState();
  const focused = useIsFocused();
  const local = useBotsLocal();
  const bots = useMemo(() => buildRoster(auth.profiles, { folders: local.folders, status: {}, seen: local.seen, filter: 'all' })
    .sections.flatMap((s) => s.bots), [auth.profiles, local.folders, local.seen]);
  const linked = useRemote('hub-linked', chatProfile(), loadLinked, '').data;
  const stats = useRemote('hub-kanban', '', async () => {
    const api = createKanbanApi(client, { board: '' });
    try { return await api.fetchStats(); } finally { api.dispose(); }
  }, '').data;
  const limits = useRateLimits();
  const about = (id: FeatureId): CardFacts => ({ body: <Line>{ABOUT[id]}</Line> });

  const facts: Record<FeatureId, CardFacts> = {
    agents: about('agents'), connectors: about('connectors'), rateLimits: about('rateLimits'), settings: about('settings'), kanban: about('kanban'),
  };
  if (bots.length) facts.agents = {
    words: `${bots.length} 体`,
    body: <Crew bots={bots} width={width} live={focused} asleep={auth.state === 'offline' || auth.state === 'auth_expired'} />,
  };
  if (linked) {
    const n = linked.apps.length + linked.mcp;
    const note = linked.broken ? `${linked.broken} 件は再接続が必要` : '接続中';
    if (n || linked.broken) facts.connectors = {
      words: `${n} 件接続中${linked.broken ? `、${note}` : ''}`,
      body: linked.apps.length ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>{linked.apps.slice(0, 4).map((slug) => <BrandMark key={slug} slug={slug} name={slug} size={24} />)}</View>
          <Line>{linked.broken ? note : `${n} 件接続中`}</Line>
        </View>
      ) : <Figure n={n} unit="件" note={note} />,
    };
    else facts.connectors = { words: '未接続', body: <View><Line strong>未接続</Line><Line>アプリや MCP を追加</Line></View> };
  }
  const provider = limits.current ?? limits.providers[0];
  const windows = provider ? focusWindows(provider).windows.slice(0, 2) : [];
  if (windows.length) facts.rateLimits = {
    words: `${provider.name}、${windows.map((w) => `${w.label} 残り ${w.remainingPercent}%`).join('、')}`,
    body: (
      <View style={{ gap: 9 }}>
        {windows.map((w) => (
          <View key={`${w.scope}:${w.label}`} style={{ gap: 5 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle(), fontSize: 12.5, lineHeight: 17, color: theme.fg2 }}>{w.label}</Text>
              <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 12.5, lineHeight: 17, color: theme.fg }}>{w.remainingPercent}%</Text>
            </View>
            <CompactBar percent={w.remainingPercent} />
          </View>
        ))}
      </View>
    ),
  };
  if (stats) {
    const open = openTaskCount(stats.by_status), count = (key: string) => stats.by_status[key] || 0;
    const parts = ([['running', '実行中'], ['blocked', 'ブロック中'], ['review', 'レビュー待ち']] as const).filter(([k]) => count(k)).map(([k, label]) => `${label} ${count(k)}`);
    const note = parts.slice(0, 2).join('・') || (open ? '未完了のタスク' : count('done') ? 'すべて完了' : 'タスクはまだありません');
    facts.kanban = { words: `未完了 ${open} 件、${note}`, body: <Figure n={open} unit="件" note={note} /> };
  }
  const { tone, label } = auth.demo ? { tone: 'ok' as const, label: 'デモモード' } : connectionStatus(auth);
  const state = label.split(' · ')[0], host = auth.demo ? '架空のデータ' : displayHost(auth);
  facts.settings = {
    words: [state, host].filter(Boolean).join('、'),
    body: (
      <View style={{ gap: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          {tone === 'busy' ? <Spinner size={12} /> : <StatusDot tone={tone} />}<Line strong>{state}</Line>
        </View>
        {host ? <Text numberOfLines={1} ellipsizeMode="middle" style={{ ...fontStyle(), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{host}</Text> : null}
      </View>
    ),
  };
  return facts;
}
