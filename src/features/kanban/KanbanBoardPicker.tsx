import React, { useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';
import { AppIcon, BottomSheet, PressableRow, Tap } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import type { KanbanBoardMeta } from './types';

export function KanbanBoardPicker({ boards, selected, onSelect }: {
  boards: KanbanBoardMeta[]; selected: KanbanBoardMeta; onSelect: (slug: string) => void;
}) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  return <>
    <Tap accessibilityLabel={`Kanban、ボード: ${selected.name}、タスク ${selected.total} 件`} accessibilityHint="ボードを選択"
      accessibilityState={{ expanded: open }} onPress={() => { Keyboard.dismiss(); setOpen(true); }}
      style={{ flexShrink: 1, paddingHorizontal: 12, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 17, lineHeight: 24, color: theme.fg }}>{selected.name}</Text>
      <AppIcon name="chevron-down" size={17} strokeWidth={2.4} color={theme.fg2} />
    </Tap>
    <BottomSheet title="ボードを選択" visible={open} onClose={() => setOpen(false)}>
      <ScrollView contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
        <View accessibilityRole="radiogroup" accessibilityLabel="ボード">
          {boards.map(board => {
            const checked = board.slug === selected.slug;
            return <PressableRow key={board.slug} accessibilityRole="radio" accessibilityState={{ checked }}
              accessibilityLabel={`${board.name}、タスク ${board.total} 件`} haptic={checked ? undefined : 'selection'}
              onPress={() => { setOpen(false); if (!checked) onSelect(board.slug); }}
              style={{ minHeight: 56, borderRadius: 16, padding: 10, gap: 12, flexDirection: 'row', alignItems: 'center' }}>
              <AppIcon name="clipboard-list" size={20} color={theme.fg2} />
              <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 16, lineHeight: 24, color: theme.fg }}>{board.name}</Text>
              <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 14, color: theme.fg2 }}>{board.total} 件</Text>
              <View style={{ width: 20 }}>{checked && <AppIcon name="check" size={20} />}</View>
            </PressableRow>;
          })}
        </View>
      </ScrollView>
    </BottomSheet>
  </>;
}
