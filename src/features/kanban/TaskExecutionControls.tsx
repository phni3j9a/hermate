// Task detail 実行操作: status-driven specify / decompose (triage), reclaim /
// terminate (running) and reassign, plus the confirm dialogs and the reassign
// sheet. Write/exec controls disappear entirely while the connection is
// read-only; the API layer nudges the dispatcher, so success only refetches.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  Card, ConfirmDialog, PillButton, Spinner, type IconName,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type {
  KanbanAssignee, KanbanProfile, KanbanRun, KanbanTask, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  latestRunningRun, taskExecutionActions, type KanbanExecutionAction,
} from './kanban-phase3-logic';
import { SectionTitle, useAgentName } from './parts';
import { TaskReassignSheet } from './TaskReassignSheet';

export interface TaskExecutionControlsProps {
  task: KanbanTask;
  runs: KanbanRun[];
  workflow: KanbanWorkflow;
  readOnly: boolean;
  api: KanbanApi;
  profiles: KanbanProfile[];
  assignees: KanbanAssignee[];
  onChanged: () => Promise<void>;
  onWriteError: (error: unknown) => unknown;
  onToast: (message: string) => void;
}

type ConfirmAction = 'specify' | 'decompose' | 'reclaim' | 'terminate';

const ACTION_META: Record<KanbanExecutionAction, { label: string; busyLabel: string; icon: IconName }> = {
  specify: { label: '仕様化', busyLabel: '仕様化中…', icon: 'sparkles' },
  decompose: { label: 'タスク分解', busyLabel: '分解中…', icon: 'layout-grid-circles' },
  reassign: { label: '再割当', busyLabel: '再割当中…', icon: 'user-round' },
  reclaim: { label: '実行権回収', busyLabel: '回収中…', icon: 'refresh-cw' },
  terminate: { label: '実行停止', busyLabel: '停止中…', icon: 'square' },
};

export function TaskExecutionControls({
  task, runs, workflow, readOnly, api, profiles, assignees, onChanged, onWriteError, onToast,
}: TaskExecutionControlsProps) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  const actions = readOnly ? [] : taskExecutionActions(task, runs);
  const runningRun = latestRunningRun(runs);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [busyAction, setBusyAction] = useState<KanbanExecutionAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reassignOpen, setReassignOpen] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    setConfirm(null);
    setBusyAction(null);
    setError(null);
    setReassignOpen(false);
    busyRef.current = false;
  }, [task.id]);

  useEffect(() => {
    if (readOnly) {
      setConfirm(null);
      setReassignOpen(false);
    }
  }, [readOnly]);

  const execute = async (action: ConfirmAction) => {
    if (readOnly || busyRef.current) return;
    setConfirm(null);
    busyRef.current = true;
    setBusyAction(action);
    setError(null);
    try {
      if (action === 'specify') {
        const result = await api.specifyTask(task.id);
        if (result.ok) {
          onToast('仕様化しました');
          await onChanged();
        } else {
          setError(`仕様化できませんでした: ${result.reason || '理由が返されませんでした'}`);
        }
      } else if (action === 'decompose') {
        const result = await api.decomposeTask(task.id);
        if (result.ok) {
          const count = result.child_ids?.length ?? 0;
          onToast(`タスクを ${count} 件の子タスクに分解しました`);
          await onChanged();
        } else {
          setError(`タスク分解できませんでした: ${result.reason || '理由が返されませんでした'}`);
        }
      } else if (action === 'reclaim') {
        await api.reclaimTask(task.id);
        onToast('実行権を回収しました');
        await onChanged();
      } else {
        const run = latestRunningRun(runs);
        if (!run) {
          setError('実行中のランが見つかりませんでした。再読み込みしてください。');
          return;
        }
        await api.terminateRun(run.id);
        onToast('実行を停止しました');
        await onChanged();
      }
    } catch (e) {
      onWriteError(e);
      setError(describeKanbanFailure(e, workflow));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  };

  if (readOnly || !actions.length) return null;

  const confirmCopy = confirm === 'terminate'
    ? {
      title: '実行を停止しますか？',
      body: `実行中のラン${runningRun ? ` #${runningRun.id}` : ''}を停止し、タスクをキューに戻します。`,
      confirmLabel: '停止する',
      confirmIcon: 'square' as IconName,
    }
    : confirm === 'reclaim'
      ? {
        title: '実行権を回収しますか？',
        body: '実行中のワーカーを停止し、タスクをキューに戻します。',
        confirmLabel: '回収する',
        confirmIcon: 'refresh-cw' as IconName,
      }
      : confirm === 'decompose'
        ? {
          title: 'タスクを分解しますか？',
          body: '補助モデルを呼び出してタスクを子タスクに分解します。元のタスクは子タスクの完了待ちになります。',
          confirmLabel: '分解する',
          confirmIcon: 'layout-grid-circles' as IconName,
        }
        : {
          title: '仕様化しますか？',
          body: '補助モデルを呼び出して説明を仕様に整え、トリアージから Todo へ進めます。タイトルと説明が書き換わります。',
          confirmLabel: '仕様化する',
          confirmIcon: 'sparkles' as IconName,
        };

  return (
    <View style={{ gap: 8 }}>
      <SectionTitle style={{ paddingHorizontal: 2 }}>実行操作</SectionTitle>
      <Card>
        <View style={{ padding: 12, gap: 10 }}>
          {error ? <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} /> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 2 }}>
            {actions.map((action) => {
              const meta = ACTION_META[action];
              const busy = busyAction === action;
              return (
                <PillButton
                  key={action}
                  label={busy ? meta.busyLabel : meta.label}
                  icon={busy ? undefined : meta.icon}
                  leading={busy ? <Spinner size={14} /> : undefined}
                  disabled={busyAction !== null}
                  onCard
                  onPress={() => {
                    if (action === 'reassign') {
                      setError(null);
                      setReassignOpen(true);
                    } else {
                      setConfirm(action);
                    }
                  }}
                />
              );
            })}
          </View>
          {task.status === 'running' ? (
            <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
              実行権の回収・停止はディスパッチャに反映され、タスクはキューに戻ります。
            </Text>
          ) : null}
          {task.status === 'triage' ? (
            <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
              仕様化とタスク分解は補助モデルを呼び出します。
            </Text>
          ) : null}
        </View>
      </Card>

      <ConfirmDialog
        visible={confirm !== null}
        title={confirmCopy.title}
        body={confirmCopy.body}
        confirmLabel={confirmCopy.confirmLabel}
        confirmIcon={confirmCopy.confirmIcon}
        onCancel={() => { if (!busyAction) setConfirm(null); }}
        onConfirm={() => { if (confirm) void execute(confirm); }}
      />

      <TaskReassignSheet
        visible={reassignOpen}
        target={{ id: task.id, title: task.title, assignee: task.assignee, status: task.status }}
        profiles={profiles}
        assignees={assignees}
        readOnly={readOnly}
        api={api}
        workflow={workflow}
        onClose={() => setReassignOpen(false)}
        onDone={async (result) => {
          onToast(result.assignee ? `「${nameOf(result.assignee)}」に再割当しました` : '担当を外して再割当しました');
          await onChanged();
        }}
        onWriteError={onWriteError}
      />
    </View>
  );
}
