import React from 'react';
import { Text, View } from 'react-native';
import { PressableRow, Spinner, StatusDot } from '../../components';
import { fontStyle, mix, useTheme } from '../../theme';
import { BotIcon } from './bot-icons';
import type { HomeSideChats } from './bots-store';

// BotRow's avatar centre is 16 + 48 / 2; align titles with its text at 16 + 48 + 12.
const TRUNK = 40, ELBOW = 6;

function Branch({ last, label, onPress, children }: {
  last: boolean; label: string; onPress: () => void; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  // The light divider is translucent; use an opaque tint so the joins don't darken.
  const line = theme.dark ? theme.line : mix(theme.fg, theme.bg, 0.14);
  return (
    <View>
      <PressableRow accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
        style={{ minHeight: 44, paddingLeft: 76, paddingRight: 16, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {children}
      </PressableRow>
      {/* Stay joined when a row shrinks on press or grows with text scaling. */}
      <View pointerEvents="none" style={{ position: 'absolute', left: TRUNK, top: 0, bottom: '50%', width: 24,
        borderLeftWidth: 1, borderBottomWidth: 1, borderBottomLeftRadius: ELBOW, borderColor: line }} />
      {last ? null : <View pointerEvents="none" style={{ position: 'absolute', left: TRUNK, top: '50%', marginTop: -ELBOW,
        bottom: 0, width: 1, backgroundColor: line }} />}
    </View>
  );
}

export function SideChatTree({ agent, chats, onOpen, onSeeAll }: {
  agent: string; chats: HomeSideChats | undefined; onOpen: (sessionId: string) => void; onSeeAll: () => void;
}) {
  const { theme } = useTheme();
  if (!chats?.rows.length) return null;
  const { rows, hasMore } = chats;
  return (
    <>
      {rows.map((chat, i) => (
        <Branch key={chat.id} last={!hasMore && i === rows.length - 1} onPress={() => onOpen(chat.id)}
          label={`サイドチャット「${chat.title}」を開く${chat.unread ? '、未読あり' : ''}${chat.running ? '、実行中' : ''}`}>
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, ...fontStyle(chat.unread ? '500' : '400'),
            fontSize: 14, lineHeight: 20, color: chat.unread ? theme.fg : theme.fg2 }}>{chat.title}</Text>
          {chat.running ? <Spinner size={13} /> : null}
          {chat.unread ? <StatusDot tone="busy" /> : null}
        </Branch>
      ))}
      {hasMore ? (
        <Branch last label={`${agent}のサイドチャットをすべて見る`} onPress={onSeeAll}>
          <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>すべて見る</Text>
          <BotIcon name="chevron-right" size={14} color={theme.fg2} />
        </Branch>
      ) : null}
    </>
  );
}
