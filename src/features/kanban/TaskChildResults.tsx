// Child results on the task detail: `GET /tasks/:id` `child_results` (one row per
// child with its title, stage, latest summary and result). Long text collapses
// behind a "もっと見る" toggle so the card stays readable.
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Card, Separator, Tap } from '../../components';
import type { KanbanChildResult, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { isLongKanbanText, shortTaskId } from './kanban-logic';
import { SectionTitle, StageChip } from './parts';

export interface TaskChildResultsProps {
  childResults: KanbanChildResult[];
  workflow: KanbanWorkflow;
}

export function TaskChildResults({ childResults, workflow }: TaskChildResultsProps) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const rows = (childResults ?? []).filter((child) => !!child && !!child.id);
  if (!rows.length) return null;

  const toggle = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const renderText = (childId: string, kind: 'summary' | 'result', label: string, text: string) => {
    const key = `${childId}:${kind}`;
    const long = isLongKanbanText(text);
    const open = expanded[key] === true;
    return (
      <View style={{ gap: 2 }}>
        <Text style={{ ...fontStyle('600'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{label}</Text>
        <Text selectable numberOfLines={long && !open ? 6 : undefined}
          style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg }}>
          {text}
        </Text>
        {long ? (
          <Tap accessibilityLabel={`${label}を${open ? '閉じる' : '全文表示'}`} onPress={() => toggle(key)}
            style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.blue }}>
              {open ? '閉じる' : 'もっと見る'}
            </Text>
          </Tap>
        ) : null}
      </View>
    );
  };

  return (
    <View style={{ gap: 8 }}>
      <SectionTitle style={{ paddingHorizontal: 2 }}>子タスクの結果</SectionTitle>
      <Card>
        {rows.map((child, index) => {
          const summary = (child.latest_summary ?? '').trim();
          const result = (child.result ?? '').trim();
          const showSummary = !!summary && summary !== result;
          const showResult = !!result;
          return (
            <View key={child.id}>
              {index > 0 ? <Separator left={12} /> : null}
              <View style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {child.status ? <StageChip stage={child.status} workflow={workflow} /> : null}
                  <Text numberOfLines={2} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 14.5, lineHeight: 21, color: theme.fg }}>
                    {child.title || `タスク ${shortTaskId(child.id)}`}
                  </Text>
                </View>
                <Text style={{ ...fontStyle('400', true), fontSize: 11.5, lineHeight: 16, color: theme.fg2 }}>{child.id}</Text>
                {showSummary ? renderText(child.id, 'summary', '最新の要約', summary) : null}
                {showResult ? renderText(child.id, 'result', '結果', result) : null}
                {!showSummary && !showResult ? (
                  <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                    結果はまだありません。
                  </Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </Card>
    </View>
  );
}
