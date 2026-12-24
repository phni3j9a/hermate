// アクティビティ timeline for the task detail: newest-first `detail.events`
// rendered as Japanese prose + short payload summary + relative/absolute time,
// showing the latest page first with a もっと見る control. Read-only.
import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { TextButton } from '../../components';
import type { KanbanEvent } from '../../hermes/kanban/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { formatTaskTime } from './kanban-logic';
import {
  describeKanbanEvent, formatRelativeTime, sortKanbanEvents,
} from './kanban-phase3-logic';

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

  if (!shown.length) {
    return (
      <Text style={{ paddingHorizontal: 2, paddingTop: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
        アクティビティはまだありません。
      </Text>
    );
  }

  return (
    <View style={{ paddingTop: 2 }}>
      {shown.map((event, index) => {
        const desc = describeKanbanEvent(event);
        const relative = formatRelativeTime(event.created_at, nowMs);
        const absolute = formatTaskTime(event.created_at);
        const time = relative || absolute || '—';
        return (
          <View key={event.id} accessible
            accessibilityLabel={[time, desc.label, desc.summary].filter(Boolean).join('、')}
            style={{
              flexDirection: 'row', gap: 8, paddingVertical: 7,
              borderTopWidth: index > 0 ? 1 : 0, borderTopColor: theme.line,
            }}>
            <Text style={{ width: 64, ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 13, lineHeight: 21, color: theme.fg2 }}>
              {time}
            </Text>
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{desc.label}</Text>
              {desc.summary ? (
                <Text selectable style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>
                  {desc.summary}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
      {remaining > 0 ? (
        <TextButton
          label="もっと見る"
          icon="chevron-down"
          accessibilityLabel={`もっと見る（残り ${remaining} 件）`}
          onPress={() => setVisibleCount((count) => count + ACTIVITY_PAGE_SIZE)}
        />
      ) : null}
    </View>
  );
}
