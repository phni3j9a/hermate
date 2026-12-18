import React from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';
import { BottomSheet, PressableRow, SecondaryButton, Tap } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotIcon } from '../bots/bot-icons';
import { relativeTime } from '../chat/logic/history';
import { CodeBlock } from '../chat/thread/Markdown';
import { ARTIFACT_KIND_LABELS, ARTIFACT_KINDS, type ArtifactKindFilter } from './logic';
import type { ArtifactItem } from './types';

const icons = { code: 'code-xml', data: 'table-2', link: 'link', image: 'image', file: 'file-text' } as const;

export function KindFilters({ counts, value, onChange }: {
  counts: Record<ArtifactKindFilter, number>; value: ArtifactKindFilter; onChange: (kind: ArtifactKindFilter) => void;
}) {
  const { theme } = useTheme();
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
    style={{ marginHorizontal: -16 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingTop: 8 }}>
    {(['all', ...ARTIFACT_KINDS] as const).filter(kind => counts[kind]).map(kind => {
      const selected = value === kind;
      const label = kind === 'all' ? 'すべて' : ARTIFACT_KIND_LABELS[kind];
      return <Tap key={kind} accessibilityState={{ selected }} accessibilityLabel={`${label}、${counts[kind]} 件`}
        haptic={selected ? undefined : 'selection'} onPress={() => { Keyboard.dismiss(); onChange(kind); }}
        style={{ minHeight: 44, justifyContent: 'center', paddingVertical: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7,
          borderRadius: 18, backgroundColor: selected ? theme.inv : theme.fill }}>
          <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: selected ? theme.invfg : theme.fg }}>{label}</Text>
          <Text style={{ ...fontStyle('500'), ...TABULAR_NUMS, fontSize: 13, color: selected ? theme.invfg2 : theme.fg2 }}>{counts[kind]}</Text>
        </View>
      </Tap>;
    })}
  </ScrollView>;
}

export function KindHeading({ label, count, expanded, onPress }: { label: string; count: number; expanded: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return <Tap accessibilityLabel={`${label}、${count} 件`} accessibilityState={{ expanded }} onPress={onPress}
    style={{ minHeight: 44, paddingVertical: 8, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
    <Text style={{ flex: 1, ...fontStyle('500'), ...TABULAR_NUMS, fontSize: 13, color: theme.fg2 }}>{count}</Text>
    <BotIcon name={expanded ? 'chevron-down' : 'chevron-right'} size={16} color={theme.fg2} />
  </Tap>;
}

export function ArtifactRow({ item, onOpen, onJump }: { item: ArtifactItem; onOpen: () => void; onJump: () => void }) {
  const { theme } = useTheme();
  const time = relativeTime(item.at);
  const label = [ARTIFACT_KIND_LABELS[item.kind], item.title, item.sessionTitle, time].filter(Boolean).join('、');
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <PressableRow accessibilityRole={item.url ? 'link' : 'button'} accessibilityLabel={label}
      accessibilityHint={item.url ? '外部リンクを開く' : item.ref ? 'ファイル操作を表示' : 'プレビューを表示'} onPress={onOpen}
      style={{ flex: 1, minHeight: 68, paddingLeft: 4, paddingVertical: 10, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <BotIcon name={icons[item.kind]} size={20} color={theme.fg2} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text numberOfLines={2} style={{ ...fontStyle('500', !!item.code), fontSize: item.code ? 14 : 16, lineHeight: 22, color: theme.fg }}>{item.title}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{item.sessionTitle}</Text>
          {!!time && <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{`· ${time}`}</Text>}
        </View>
      </View>
    </PressableRow>
    <Tap accessibilityLabel={`元のチャットへ、${item.sessionTitle}、${item.title}`} onPress={onJump}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
        <BotIcon name="message-circle" size={19} color={theme.fg2} />
      </View>
    </Tap>
  </View>;
}

export function CodeSheet({ item, visible, onClose, onJump }: { item: ArtifactItem; visible: boolean; onClose: () => void; onJump: () => void }) {
  const { theme } = useTheme();
  const title = ARTIFACT_KIND_LABELS[item.kind];
  return <BottomSheet visible={visible} title={title} onClose={onClose}>
    <View style={{ flexShrink: 1, width: '100%', maxWidth: 760, alignSelf: 'center', paddingTop: 8, gap: 12 }}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 8 }}>
        <Text numberOfLines={2} style={{ paddingHorizontal: 4, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{item.sessionTitle}</Text>
        <CodeBlock lang={item.lang || title} text={item.code ?? ''} copyLabel={`${title}をコピー`} onSurface />
      </ScrollView>
      <SecondaryButton icon="message-circle" label="元のチャットへ" onPress={onJump} style={{ flex: 0, height: 'auto', minHeight: 48, paddingVertical: 10 }} />
    </View>
  </BottomSheet>;
}
