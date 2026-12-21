// Per-id bulk result summary: shown after a partial failure with the success /
// failure counts and each failed task's title + reason (failed cards stay
// selected on the board for retry). All-success operations use a toast instead.
import React, { useEffect, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { AppIcon, BottomSheet, PrimaryButton } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import type { KanbanBulkSummary } from './kanban-phase4-logic';

export interface BulkResultSheetProps {
  visible: boolean;
  summary: KanbanBulkSummary | null;
  onClose: () => void;
}

export function BulkResultSheet({ visible, summary, onClose }: BulkResultSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  // Keep the last summary rendered while the sheet slides out.
  const [shown, setShown] = useState<KanbanBulkSummary | null>(summary);
  useEffect(() => {
    if (visible && summary) setShown(summary);
  }, [visible, summary]);
  const data = summary ?? shown;
  const rows = data?.failed ?? [];
  const scrollMax = Math.max(140, Math.min(height * 0.5, height - 320));

  return (
    <BottomSheet visible={visible} onClose={onClose} title="一括操作の結果">
      <View style={{ gap: 10, paddingTop: 4 }}>
        {data ? (
          <View accessible accessibilityRole="summary" accessibilityLabel={data.countsText}
            style={{ borderRadius: 16, backgroundColor: theme.fill, paddingHorizontal: 14, paddingVertical: 10, gap: 4 }}>
            <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{data.countsText}</Text>
            {data.failedCount > 0 ? (
              <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                失敗したタスクは選択されたままです。原因を確認して再試行できます。
              </Text>
            ) : null}
          </View>
        ) : null}
        <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {rows.map((row) => (
            <View key={row.id} accessible accessibilityLabel={`${row.title}、${row.reason}`}
              style={{ borderRadius: 16, backgroundColor: theme.fill2, paddingHorizontal: 12, paddingVertical: 10, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />
                <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{row.title}</Text>
                {row.title !== row.id ? (
                  <Text style={{ ...TABULAR_NUMS, ...fontStyle('400', true), fontSize: 11.5, lineHeight: 16, color: theme.fg2 }}>{row.id}</Text>
                ) : null}
              </View>
              <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.red }}>{row.reason}</Text>
            </View>
          ))}
        </ScrollView>
        <View style={{ flexDirection: 'row' }}>
          <PrimaryButton label="閉じる" onPress={onClose} style={{ flex: 1, height: 48 }} />
        </View>
      </View>
    </BottomSheet>
  );
}
