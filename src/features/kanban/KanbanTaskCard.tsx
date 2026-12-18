import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, Card, PressableRow, Spinner, StatusDot, type StatusTone } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { commentCount, isRunning, priorityLabel, statusLabel, taskTimeLabel } from './logic';
import type { KanbanTask } from './types';

const labels: Record<string, string> = {
  triage: '仕分け', todo: '未着手', scheduled: '予約済み', ready: '実行待ち', running: '実行中',
  blocked: 'ブロック中', review: 'レビュー待ち', done: '完了', archived: 'アーカイブ済み',
};

export function statusName(status: string) {
  return Object.hasOwn(labels, status) ? labels[status] : statusLabel(status);
}

export function TaskStatus({ status }: { status: string }) {
  const { theme } = useTheme();
  const tone: StatusTone = status === 'done' ? 'ok' : status === 'blocked' || status === 'review' ? 'attention' : 'idle';
  return (
    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexShrink: 1 }}>
      {isRunning({ status }) ? <Spinner size={13} /> : <StatusDot tone={tone} />}
      <Text style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: tone === 'idle' ? theme.fg2 : theme.fg }}>
        {statusName(status)}
      </Text>
    </View>
  );
}

export function KanbanTaskCard({ task, onPress }: { task: KanbanTask; onPress: () => void }) {
  const { theme } = useTheme();
  const title = task.title || task.id;
  const assignee = task.assignee || '未割り当て';
  const priority = priorityLabel(task.priority);
  const comments = commentCount(task);
  const age = taskTimeLabel(task.createdAt);
  const blockedHint = task.status === 'blocked' && (task.blockReason?.trim() || '詳細で状況を確認してください。');
  const meta = { ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const pair = { flexDirection: 'row', gap: 5, alignItems: 'center', maxWidth: '100%' } as const;
  return (
    <Card style={{ boxShadow: theme.elevSoft, marginHorizontal: 16, marginBottom: 10 }}>
      <PressableRow onPress={onPress} accessibilityLabel={[title, statusName(task.status), blockedHint, `担当: ${assignee}`,
        `優先度: ${priority}`, `コメント ${comments} 件`, age && `作成: ${age}`].filter(Boolean).join('、')}
        style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 6 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 8 }}>
          <TaskStatus status={task.status} />
          {!!age && <Text style={meta}>{age}</Text>}
        </View>
        <Text style={{ ...fontStyle('600'), fontSize: 17, lineHeight: 24, color: theme.fg }}>{title}</Text>
        {!!blockedHint && <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{blockedHint}</Text>}
        <View style={{ marginTop: 2, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16, rowGap: 4 }}>
          <View style={[pair, { flexGrow: 1 }]}>
            <AppIcon name="user-round" size={15} color={theme.fg2} />
            <Text style={[meta, { flexShrink: 1 }]}>{assignee}</Text>
          </View>
          <View style={pair}>
            <AppIcon name={task.priority > 0 ? 'arrow-up' : task.priority < 0 ? 'arrow-down' : 'scale'}
              size={15} strokeWidth={task.priority > 0 ? 2.6 : 2} color={task.priority >= 2 ? theme.red : task.priority === 1 ? theme.yellow : theme.fg2} />
            <Text style={[meta, task.priority > 0 && { ...fontStyle('600'), color: theme.fg }]}>{priority}</Text>
          </View>
          <View style={pair}>
            <AppIcon name="message-circle" size={15} color={theme.fg2} />
            <Text style={meta}>{comments}</Text>
          </View>
        </View>
      </PressableRow>
    </Card>
  );
}
