// Shared result rows for Ask inline results and BotSearchScreen: conversation hits (Agent avatar, title,
// highlighted snippet) and connector / setting destinations (icon tile, title, subtitle).
import React from 'react';
import { Text, View } from 'react-native';
import { PressableRow } from '../../components';
import { timeLabel } from '../../hermes/bots/roster';
import { highlight, snippetParts } from '../chat/logic/history';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import type { UnifiedItem } from './search-unified';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';

type Parts = readonly { text: string; hit: boolean }[];

export function MarkParts({ parts }: { parts: Parts }) {
  const { theme } = useTheme();
  return (
    <>
      {parts.map((part, i) => part.hit
        ? <Text key={i} style={{ ...fontStyle('700'), color: theme.fg }}>{part.text}</Text>
        : <Text key={i}>{part.text}</Text>)}
    </>
  );
}

export function ConversationRow({ item, query, now, onPress, compact = false }: {
  item: UnifiedItem; query: string; now: Date; onPress: () => void; compact?: boolean;
}) {
  const { theme } = useTheme();
  const when = item.lastActive ? timeLabel(Math.floor(item.lastActive / 1000), now) : '';
  const titleParts = highlight(item.title, query);
  const bodyParts = item.snippet ? snippetParts(item.snippet, query) : [];
  const snippet = bodyParts.map((p) => p.text).join('');
  const showBody = !!snippet && (compact ? snippet !== item.title : true);
  const showTitleLine = item.title && item.title !== item.bot?.name && item.title !== snippet;
  const label = compact
    ? [item.bot?.name, item.archived ? 'アーカイブ済み' : '', item.title, snippet].filter(Boolean).join('、')
    : [item.bot?.name, item.archived ? 'アーカイブ済み' : '', when, item.title, snippet].filter(Boolean).join('、');
  const avatar = item.bot
    ? <BotAvatar row={item.bot.row} meta={item.bot.meta} size={compact ? 42 : 60} box={compact ? 36 : 48} />
    : (
      <View style={{ width: compact ? 36 : 44, height: compact ? 36 : 44, borderRadius: compact ? 12 : 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
        <BotIcon name="message-circle" size={compact ? 19 : 21} strokeWidth={2} color={theme.fg2} />
      </View>
    );
  return (
    <PressableRow
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: compact ? 52 : 76,
        paddingHorizontal: compact ? 8 : 16,
        paddingVertical: compact ? 7 : 8,
        borderRadius: compact ? 16 : 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: compact ? 10 : 12,
      }}
    >
      {avatar}
      <View style={{ flex: 1, minWidth: 0, gap: compact ? 1 : 2 }}>
        {compact ? (
          <>
            <Text numberOfLines={1} style={{ fontSize: 14, ...fontStyle('600'), lineHeight: 20, color: theme.fg }}>
              <MarkParts parts={titleParts} />
            </Text>
            {showBody ? (
              <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>
                <MarkParts parts={bodyParts} />
              </Text>
            ) : null}
          </>
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>
                {item.bot?.name ?? '会話'}
              </Text>
              {item.archived ? (
                <Text style={{ ...fontStyle('500'), fontSize: 11, lineHeight: 16, color: theme.fg2 }}>アーカイブ</Text>
              ) : null}
              {when ? (
                <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{when}</Text>
              ) : null}
            </View>
            {showTitleLine ? (
              <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                <MarkParts parts={titleParts} />
              </Text>
            ) : null}
            {showBody ? (
              <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
                <MarkParts parts={bodyParts} />
              </Text>
            ) : null}
          </>
        )}
      </View>
      {!compact ? <BotIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
    </PressableRow>
  );
}

export function LinkRow({ item, query, onPress, compact = false }: {
  item: UnifiedItem; query: string; onPress: () => void; compact?: boolean;
}) {
  const { theme } = useTheme();
  const size = compact ? 36 : 44;
  const line = compact ? (item.snippet || item.subtitle || '設定と機能') : (item.snippet || item.subtitle || '設定と機能');
  const label = [item.title, item.subtitle, item.snippet].filter(Boolean).join('、');
  return (
    <PressableRow
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: compact ? 52 : 60,
        paddingHorizontal: compact ? 8 : 16,
        paddingVertical: compact ? 7 : 8,
        borderRadius: compact ? 16 : 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: compact ? 10 : 12,
      }}
    >
      <View style={{ width: size, height: size, borderRadius: compact ? 12 : 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
        <BotIcon name={item.icon ?? 'settings'} size={compact ? 19 : 21} strokeWidth={1.9} color={theme.fg2} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: compact ? 14 : 16, ...fontStyle('600'), lineHeight: compact ? 20 : 22, color: theme.fg }}>
          <MarkParts parts={highlight(item.title, query)} />
        </Text>
        {line ? (
          <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: compact ? 13 : 14, lineHeight: compact ? 19 : 20, color: theme.fg2 }}>
            <MarkParts parts={snippetParts(line, query)} />
          </Text>
        ) : null}
      </View>
      {!compact ? <BotIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
    </PressableRow>
  );
}
