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
            style={{ paddingVertical: 4, gap: 4 }}>
            <Text style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg }}>{data.countsText}</Text>
            {data.failedCount > 0 ? (
              <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                失敗したタスクは選択されたままです。原因を確認して再試行できます。
              </Text>
            ) : null}
          </View>
        ) : null}
        <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 8 }}>
          {rows.map((row, index) => (
            <View key={row.id} accessible accessibilityLabel={`${row.title}、${row.reason}`}
              style={{
                paddingVertical: 10, gap: 3,
                borderTopWidth: index > 0 ? 1 : 0, borderTopColor: theme.line,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AppIcon name="circle-alert" size={16} strokeWidth={2.1} color={theme.red} />
                <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{row.title}</Text>
                {row.title !== row.id ? (
                  <Text style={{ ...TABULAR_NUMS, ...fontStyle('400', true), fontSize: 11.5, lineHeight: 16, color: theme.fg2 }}>{row.id}</Text>
                ) : null}
              </View>
              <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.red }}>{row.reason}</Text>
            </View>
          ))}
        </ScrollView>
        <PrimaryButton label="閉じる" onPress={onClose} style={{ height: 48, borderRadius: 24 }} />
      </View>
    </BottomSheet>
  );
}
