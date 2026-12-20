// Minimal task detail (step 2): status, title, id/assignee/priority and the
// Markdown body. Step 3 extends this screen with editing, transitions,
// assignee/priority/overrides, archive and delete.
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, EmptyState, HeaderBack, PrimaryButton, ScreenHeader, useHeaderPad } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { createKanbanApi, toKanbanError, type KanbanError } from '../../hermes/kanban/kanban-api';
import type { KanbanTaskDetail } from '../../hermes/kanban/types';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Markdown } from '../chat/thread/Markdown';
import { formatScheduleShort, taskBlockedReason, taskScheduledUntilMs } from './kanban-logic';
import { KanbanLoading, PersonLabel, StageChip } from './parts';

type LoadKind = 'loading' | 'ready' | 'unsupported' | 'auth' | 'error';

export function KanbanTaskScreen({ navigation, route }: RootScreenProps<'KanbanTask'>) {
  const { taskId, board } = route.params;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const connected = useAuthState().state === 'connected';
  const api = useMemo(() => createKanbanApi(client, { board: board ?? '' }), [client, board]);
  useEffect(() => () => api.dispose(), [api]);

  const [detail, setDetail] = useState<KanbanTaskDetail | null>(null);
  const [state, setState] = useState<LoadKind>('loading');
  const [error, setError] = useState<KanbanError | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    seq.current++;
    setDetail(null); setState('loading'); setError(null);
  }, [taskId, board]);

  const load = useCallback(async () => {
    if (!connected) return;
    const n = ++seq.current;
    try {
      const value = await api.fetchTask(taskId);
      if (n !== seq.current) return;
      setDetail(value);
      setError(null);
      setState('ready');
    } catch (e) {
      if (n !== seq.current) return;
      const err = toKanbanError(e);
      setError(err);
      if (err.kind === 'unsupported') setState('unsupported');
      else if (err.kind === 'auth') setState('auth');
      else setState('error');
    }
  }, [api, connected, taskId]);

  useFocusEffect(useCallback(() => {
    if (connected) void load();
  }, [connected, load]));

  const task = detail?.task ?? null;
  let body: React.ReactNode;
  if (task) {
    const text = (task.body ?? '').trim();
    const blocked = task.status === 'blocked' ? taskBlockedReason(task) : null;
    const scheduled = task.status === 'scheduled' ? taskScheduledUntilMs(task) : null;
    body = (
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom, gap: 14 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <StageChip stage={task.status} />
          <Text selectable style={{ ...fontStyle('400', true), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{task.id}</Text>
        </View>
        <Text accessibilityRole="header" style={{ fontSize: 22, ...fontStyle('700'), lineHeight: 30, color: theme.fg }}>{task.title}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          {task.assignee ? <PersonLabel name={task.assignee} size={20} /> : (
            <Text style={{ fontSize: 12.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }}>未割当</Text>
          )}
          {task.priority !== 0 ? (
            <Text style={{ ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 12.5, lineHeight: 18, color: theme.warnfg }}>優先度 {task.priority}</Text>
          ) : null}
          {scheduled !== null ? (
            <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>予定 {formatScheduleShort(scheduled)}</Text>
          ) : null}
        </View>
        {blocked ? (
          <Card>
            <View style={{ padding: 12, gap: 4 }}>
              <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.red }}>ブロック中</Text>
              <Text style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg }}>{blocked}</Text>
            </View>
          </Card>
        ) : null}
        {text ? (
          <View style={{ paddingHorizontal: 2 }}>
            <Markdown text={text} variant="document" />
          </View>
        ) : (
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>説明はありません。</Text>
        )}
      </ScrollView>
    );
  } else if (!connected && state === 'loading') {
    body = <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、このタスクを表示します。" style={{ paddingHorizontal: 24, paddingTop: top }} />;
  } else if (state === 'unsupported') {
    body = <EmptyState icon="cloud-off" title={error?.message ?? 'このサーバーは Kanban に対応していません'} style={{ paddingHorizontal: 24, paddingTop: top }} />;
  } else if (state === 'auth') {
    body = (
      <EmptyState icon="circle-alert" title="サインインが必要です" body={error?.message} style={{ paddingHorizontal: 24, paddingTop: top }}>
        <PrimaryButton label="再読み込み" icon="refresh-cw" onPress={() => void load()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    );
  } else if (state === 'error') {
    const missing = error?.status === 404;
    body = (
      <EmptyState icon={missing ? 'clipboard-list' : 'circle-alert'}
        title={missing ? 'タスクが見つかりません' : 'タスクを読み込めませんでした'}
        body={missing ? '削除されたか、別のボードのタスクです。' : error?.message} style={{ paddingHorizontal: 24, paddingTop: top }}>
        {missing ? null : <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => void load()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />}
      </EmptyState>
    );
  } else {
    body = <KanbanLoading />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {body}
      <ScreenHeader title="タスク" left={<HeaderBack label="Kanban に戻る" onPress={() => navigation.goBack()} />} />
    </View>
  );
}
