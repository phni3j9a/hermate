import React, { memo } from 'react';
import { Text, View } from 'react-native';
import { Card, PressableRow } from '../../components';
import { fontStyle, mix, TABULAR_NUMS, useTheme } from '../../theme';
import { BotIcon } from '../bots/bot-icons';
import type { MemoryItem } from './types';

export const KINDS = {
  memory: { label: '記憶', icon: 'brain-circuit', color: 'green', file: 'MEMORY.md' },
  user: { label: 'ユーザー', icon: 'user-round', color: 'magenta', file: 'USER.md' },
  skill: { label: 'スキル', icon: 'puzzle', color: 'blue', file: 'SKILL.md' },
} as const;

export function kindOf(item: MemoryItem) {
  return KINDS[item.kind === 'skill' ? 'skill' : item.source === 'profile' ? 'user' : 'memory'];
}

function skillInfo(item: MemoryItem) {
  if (item.kind !== 'skill') return '';
  return [item.useCount != null && `使用 ${item.useCount} 回`,
    item.timestamp != null && new Date(item.timestamp).toLocaleDateString('ja-JP')].filter(Boolean).join('  ·  ');
}

export function ItemTags({ item, detail }: { item: MemoryItem; detail?: boolean }) {
  const { theme } = useTheme();
  const { color, label, icon, file } = kindOf(item);
  const note = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3,
      borderRadius: 12, backgroundColor: theme[`${color}_t`] }}>
      <BotIcon name={icon} size={14} color={mix(theme[color], theme.fg, 0.7)} />
      <Text style={{ ...fontStyle('500'), fontSize: 12, lineHeight: 18, color: theme.fg }}>{label}</Text>
    </View>
    {item.pinned && <BotIcon name="pin" size={15} color={theme.fg2} />}
    {item.kind === 'skill' && item.category && <Text style={[note, { flexShrink: 1 }]} numberOfLines={detail ? undefined : 1}>{item.category}</Text>}
    {detail && <Text style={note}>{file}</Text>}
  </View>;
}

export function SkillInfo({ item }: { item: MemoryItem }) {
  const { theme } = useTheme();
  const info = skillInfo(item);
  return info ? <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{info}</Text> : null;
}

export const MemoryCard = memo(function MemoryCard({ item, onOpen }: { item: MemoryItem; onOpen: (item: MemoryItem) => void }) {
  const { theme } = useTheme();
  const label = [kindOf(item).label, item.pinned && 'ピン留め', item.kind === 'skill' && item.category,
    item.title, item.preview, skillInfo(item)].filter(Boolean).join('、');
  return <Card style={{ marginBottom: 10, boxShadow: theme.elevSoft }}>
    <PressableRow accessibilityLabel={label} accessibilityHint="詳細を開く" onPress={() => onOpen(item)}
      style={{ paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1, gap: 4 }}>
        <ItemTags item={item} />
        <Text numberOfLines={2} style={{ ...fontStyle('600'), fontSize: 16, lineHeight: 24, color: theme.fg }}>{item.title}</Text>
        {!!item.preview && <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{item.preview}</Text>}
        <SkillInfo item={item} />
      </View>
      <BotIcon name="chevron-right" size={16} color={theme.fg2} />
    </PressableRow>
  </Card>;
});
