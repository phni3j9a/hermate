// Task-detail diagnostics section: `task.diagnostics` returned by
// `GET /tasks/{id}` (same diagnostics as the board sheet), shown near the top
// when non-empty. Reuses the shared DiagnosticList cards; reclaim confirms
// inline here and reassign opens the shared reassign sheet. Write actions are
// hidden while read-only.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ConfirmDialog } from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type {
  KanbanAssignee, KanbanProfile, KanbanTask, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { DiagnosticList } from './DiagnosticList';
import { describeKanbanFailure } from './kanban-logic';
import { useAgentName } from './parts';
import { TaskReassignSheet } from './TaskReassignSheet';

export interface TaskDiagnosticsProps {
  task: KanbanTask;
  workflow: KanbanWorkflow;
  readOnly: boolean;
  api: KanbanApi;
  profiles: KanbanProfile[];
  assignees: KanbanAssignee[];
  onChanged: () => Promise<void>;
  onWriteError: (error: unknown) => unknown;
  onToast: (message: string) => void;
}

export function TaskDiagnostics({
  task, workflow, readOnly, api, profiles, assignees, onChanged, onWriteError, onToast,
}: TaskDiagnosticsProps) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  const diagnostics = task.diagnostics ?? [];
  const [actionError, setActionError] = useState<string | null>(null);
  const [reclaimAsk, setReclaimAsk] = useState(false);
  const [reclaimBusy, setReclaimBusy] = useState(false);
  const [reassignOpen, setReassignOpen] = useState(false);
  const reclaimBusyRef = useRef(false);

  useEffect(() => {
    setActionError(null);
    setReclaimAsk(false);
    setReclaimBusy(false);
    setReassignOpen(false);
    reclaimBusyRef.current = false;
  }, [task.id]);

  useEffect(() => {
    if (readOnly) {
      setReclaimAsk(false);
      setReassignOpen(false);
    }
  }, [readOnly]);

  const confirmReclaim = async () => {
    if (readOnly || reclaimBusyRef.current) return;
    setReclaimAsk(false);
    reclaimBusyRef.current = true;
    setReclaimBusy(true);
    setActionError(null);
    try {
      await api.reclaimTask(task.id);
      onToast('実行権を回収しました');
      await onChanged();
    } catch (e) {
      onWriteError(e);
      setActionError(describeKanbanFailure(e, workflow));
    } finally {
      reclaimBusyRef.current = false;
      setReclaimBusy(false);
    }
  };

  return (
    <View style={{ gap: 10 }}>
      {actionError ? (
        <Notice tone="error" text={actionError} action="閉じる" onAction={() => setActionError(null)} />
      ) : null}
      {diagnostics.length ? (
        <DiagnosticList
          diagnostics={diagnostics}
          readOnly={readOnly}
          busy={reclaimBusy}
          onActionStart={() => setActionError(null)}
          onReclaim={() => setReclaimAsk(true)}
          onReassign={() => setReassignOpen(true)}
          onToast={onToast}
        />
      ) : (
        <Text style={{ paddingHorizontal: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          問題は見つかりませんでした。
        </Text>
      )}

      <ConfirmDialog
        visible={reclaimAsk && !readOnly}
        title="実行権を回収しますか？"
        body="実行中のワーカーを停止し、タスクをキューに戻します。"
        confirmLabel="回収する"
        confirmIcon="refresh-cw"
        onCancel={() => { if (!reclaimBusyRef.current) setReclaimAsk(false); }}
        onConfirm={() => void confirmReclaim()}
      />

      <TaskReassignSheet
        visible={reassignOpen && !readOnly}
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
