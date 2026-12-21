// アクティビティ timeline for the task detail: newest-first `detail.events`
// rendered as Japanese prose + short payload summary + relative/absolute time,
// showing the latest page first with a もっと見る control. Read-only.
import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Card, Separator, TextButton } from '../../components';
import type { KanbanEvent } from '../../hermes/kanban/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { formatTaskTime } from './kanban-logic';
import {
  describeKanbanEvent, formatRelativeTime, sortKanbanEvents,
} from './kanban-phase3-logic';
import { SectionTitle } from './parts';

export const ACTIVITY_PAGE_SIZE = 5;

export interface TaskActivityProps {
  taskId: string;
  events: KanbanEvent[];
  /** Override for tests; defaults to Date.now() each render. */
  nowMs?: number;
}

export function TaskActivity({ taskId, events, nowMs = Date.now() }: TaskActivityProps) {
  const { theme } = useTheme();
  const sorted = useMemo(() => sortKanbanEvents(events), [events]);
  const [visibleCount, setVisibleCount] = useState(ACTIVITY_PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(ACTIVITY_PAGE_SIZE);
  }, [taskId]);

  const shown = sorted.slice(0, visibleCount);
  const remaining = Math.max(0, sorted.length - shown.length);

  return (
    <View style={{ gap: 8 }}>
      <View style={{ paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <SectionTitle style={{ paddingHorizontal: 0 }}>アクティビティ</SectionTitle>
        <Text accessibilityLabel={`アクティビティ ${sorted.length} 件`}
          style={{ ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {sorted.length} 件
        </Text>
      </View>
      {shown.length ? (
        <>
          <Card>
            {shown.map((event, index) => {
              const desc = describeKanbanEvent(event);
              const relative = formatRelativeTime(event.created_at, nowMs);
              const absolute = formatTaskTime(event.created_at);
              return (
                <View key={event.id}>
                  {index > 0 ? <Separator left={12} /> : null}
                  <View accessible
                    accessibilityLabel={[desc.label, desc.summary, absolute || relative].filter(Boolean).join('、')}
                    style={{ paddingHorizontal: 12, paddingVertical: 9, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                      <Text style={{ flexShrink: 1, ...fontStyle('500'), fontSize: 13.5, lineHeight: 20, color: theme.fg }}>
                        {desc.label}
                      </Text>
                      <View style={{ flex: 1 }} />
                      {relative ? (
                        <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
                          {relative}
                        </Text>
                      ) : null}
                    </View>
                    {desc.summary ? (
                      <Text selectable numberOfLines={2}
                        style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                        {desc.summary}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </Card>
          {remaining > 0 ? (
            <TextButton
              label="もっと見る"
              icon="chevron-down"
              accessibilityLabel={`もっと見る（残り ${remaining} 件）`}
              onPress={() => setVisibleCount((count) => count + ACTIVITY_PAGE_SIZE)}
            />
          ) : null}
        </>
      ) : (
        <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg2 }}>
          アクティビティはまだありません。
        </Text>
      )}
    </View>
  );
}
