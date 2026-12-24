// Task detail 実行操作: status-driven specify / decompose (triage), reclaim /
// terminate (running) and reassign, plus the confirm dialogs and the reassign
// sheet. Write/exec controls disappear entirely while the connection is
// read-only; the API layer nudges the dispatcher, so success only refetches.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import {
  ConfirmDialog, Spinner, type IconName,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type {
  KanbanAssignee, KanbanProfile, KanbanRun, KanbanTask, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  decomposeSuccessMessage, latestRunningRun, runningRunById, taskExecutionActions,
  type KanbanExecutionAction,
} from './kanban-phase3-logic';
import { PaperRow, useAgentName } from './parts';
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
  const actions = readOnly || task.status === workflow.archived ? [] : taskExecutionActions(task, runs);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [terminateRunId, setTerminateRunId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<KanbanExecutionAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reassignOpen, setReassignOpen] = useState(false);
  const busyRef = useRef(false);

  // A pinned terminate target that ended (or was replaced) while the confirm was
  // open cancels the dialog rather than falling through to a newer run. Declared
  // before the task reset so switching tasks never leaves a stale error behind.
  useEffect(() => {
    if (confirm !== 'terminate' || terminateRunId == null) return;
    if (runningRunById(runs, terminateRunId)) return;
    const endedId = terminateRunId;
    setConfirm(null);
    setTerminateRunId(null);
    setError(`実行 #${endedId} はすでに終了しています。最新の状態を読み込み直してください。`);
  }, [confirm, terminateRunId, runs]);

  useEffect(() => {
    setConfirm(null);
    setTerminateRunId(null);
    setBusyAction(null);
    setError(null);
    setReassignOpen(false);
    busyRef.current = false;
  }, [task.id]);

  // Sync may revoke the action while its confirm dialog is on screen.
  const confirmAllowed = confirm !== null && actions.includes(confirm);
  const reassignAllowed = actions.includes('reassign');
  useEffect(() => {
    if (!confirmAllowed) {
      setConfirm(null);
      setTerminateRunId(null);
    }
    if (!reassignAllowed) setReassignOpen(false);
  }, [confirmAllowed, reassignAllowed]);

  const execute = async (action: ConfirmAction) => {
    if (!actions.includes(action) || busyRef.current) return;
    const pinnedRunId = terminateRunId;
    setConfirm(null);
    setTerminateRunId(null);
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
          onToast(decomposeSuccessMessage(result));
          await onChanged();
        } else {
          setError(`タスク分解できませんでした: ${result.reason || '理由が返されませんでした'}`);
        }
      } else if (action === 'reclaim') {
        await api.reclaimTask(task.id);
        onToast('実行権を回収しました');
        await onChanged();
      } else {
        if (pinnedRunId == null || !runningRunById(runs, pinnedRunId)) {
          setError('対象の実行はすでに終了しています。最新の状態を読み込み直してください。');
          return;
        }
        await api.terminateRun(pinnedRunId);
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

  if (readOnly) return null;

  const confirmCopy = confirm === 'terminate'
    ? {
      title: '実行を停止しますか？',
      body: `実行中のラン${terminateRunId != null ? ` #${terminateRunId}` : ''}を停止し、タスクをキューに戻します。`,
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
          body: '補助モデルを呼び出して説明を仕様に整え、トリアージから進めます（未完了の親タスクがなければ Ready まで自動で進みます）。タイトルと説明が書き換わります。',
          confirmLabel: '仕様化する',
          confirmIcon: 'sparkles' as IconName,
        };

  const rows: { action: KanbanExecutionAction; title: string; subtitle: string; icon: IconName; danger?: boolean }[] = [
    { action: 'specify', title: '仕様化', subtitle: '補助モデルが説明を仕様に整えます', icon: 'sparkles' },
    { action: 'decompose', title: 'タスク分解', subtitle: '子タスクに分け、このタスクは完了を待ちます', icon: 'layout-grid-circles' },
    { action: 'reassign', title: '再割当', subtitle: '担当を変更して最初から実行します', icon: 'user-round' },
    { action: 'reclaim', title: '実行権回収', subtitle: '停止したワーカーから回収します', icon: 'refresh-cw' },
    { action: 'terminate', title: '実行停止', subtitle: '実行を止めて、タスクをキューに戻します', icon: 'square', danger: true },
  ];

  const press = (action: KanbanExecutionAction) => {
    if (!actions.includes(action) || busyAction !== null) return;
    if (action === 'reassign') {
      setError(null);
      setReassignOpen(true);
    } else if (action === 'terminate') {
      const run = latestRunningRun(runs);
      if (!run) {
        setError('実行中のランが見つかりませんでした。再読み込みしてください。');
        return;
      }
      setError(null);
      setTerminateRunId(run.id);
      setConfirm('terminate');
    } else {
      setError(null);
      setConfirm(action);
    }
  };

  return (
    <View>
      {error ? (
        <View style={{ marginBottom: 10 }}>
          <Notice tone="error" text={error} action="閉じる" onAction={() => setError(null)} />
        </View>
      ) : null}
      <View style={{ paddingTop: 2 }}>
        {rows.map((row, index) => {
          const enabled = actions.includes(row.action);
          const busy = busyAction === row.action;
          return (
            <PaperRow
              key={row.action}
              first={index === 0}
              icon={busy ? undefined : row.icon}
              leading={busy ? <Spinner size={16} /> : undefined}
              title={busy ? ACTION_META[row.action].busyLabel : row.title}
              subtitle={row.subtitle}
              danger={row.danger}
              disabled={!enabled || busyAction !== null}
              accessibilityLabel={`${row.title}${enabled ? '' : '、現在は使えません'}、${row.subtitle}`}
              chevron={enabled}
              onPress={() => press(row.action)}
            />
          );
        })}
      </View>
      {task.status === 'running' ? (
        <Text style={{ paddingHorizontal: 2, paddingTop: 10, ...fontStyle('400'), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
          実行権の回収・停止はディスパッチャに反映され、タスクはキューに戻ります。
        </Text>
      ) : null}
      {task.status === 'triage' ? (
        <Text style={{ paddingHorizontal: 2, paddingTop: 10, ...fontStyle('400'), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
          仕様化とタスク分解は補助モデルを呼び出します。
        </Text>
      ) : null}

      <ConfirmDialog
        visible={confirmAllowed}
        title={confirmCopy.title}
        body={confirmCopy.body}
        confirmLabel={confirmCopy.confirmLabel}
        confirmIcon={confirmCopy.confirmIcon}
        onCancel={() => { if (!busyAction) setConfirm(null); }}
        onConfirm={() => { if (confirm) void execute(confirm); }}
      />

      <TaskReassignSheet
        visible={reassignOpen && reassignAllowed}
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
