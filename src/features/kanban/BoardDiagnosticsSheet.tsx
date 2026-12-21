// Board diagnostics sheet (`GET /diagnostics`): task groups with severity-toned
// diagnostic cards, tappable headers that navigate to the task detail, and
// recovery actions. `reclaim` confirms inline and runs `POST /tasks/{id}/reclaim`;
// `reassign` hands off to the shared reassign sheet (the parent closes this
// sheet first so modals never stack); unblock/comment open the task detail and
// cli_hint shows the command hint (tap to copy). Write actions are hidden while
// read-only; reads stay available.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, BottomSheet, EmptyState, PressableRow, PrimaryButton, SecondaryButton,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanTaskDiagnostics, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import { groupDiagnosticsByTask, type KanbanDiagnosticGroup } from './kanban-phase3-logic';
import { DiagnosticList } from './DiagnosticList';
import { KanbanLoading, PersonLabel, StageChip } from './parts';
import type { KanbanTaskReassignTarget } from './TaskReassignSheet';

export interface BoardDiagnosticsSheetProps {
  visible: boolean;
  api: KanbanApi;
  workflow: KanbanWorkflow;
  readOnly: boolean;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
  onRequestReassign: (target: KanbanTaskReassignTarget) => void;
  onToast: (message: string) => void;
  /** Refresh the board / active workers after a recovery action. */
  onChanged: () => Promise<void> | void;
}

export function BoardDiagnosticsSheet({
  visible, api, workflow, readOnly, onClose, onOpenTask, onRequestReassign, onToast, onChanged,
}: BoardDiagnosticsSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const workflowRef = useRef(workflow);
  workflowRef.current = workflow;

  const [rows, setRows] = useState<KanbanDiagnosticGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reclaimAsk, setReclaimAsk] = useState<KanbanTaskDiagnostics | null>(null);
  const [reclaimBusy, setReclaimBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);
  const reclaimBusyRef = useRef(false);

  useEffect(() => {
    if (!readOnly) return;
    setReclaimAsk(null);
  }, [readOnly]);

  useEffect(() => {
    if (!visible) {
      seqRef.current++;
      setLoading(false);
      setReclaimAsk(null);
      setActionError(null);
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    // Keep actionError across reloads so a failed reclaim stays visible after
    // the refetch; it clears on a new action or when the sheet closes/reopens.
    setReclaimAsk(null);
    setRows([]);
    void (async () => {
      try {
        const result = await api.fetchDiagnostics();
        if (seq !== seqRef.current) return;
        setRows(groupDiagnosticsByTask(result?.diagnostics ?? []));
        setLoading(false);
      } catch (e) {
        if (seq !== seqRef.current) return;
        setError(describeKanbanFailure(e, workflowRef.current));
        setLoading(false);
      }
    })();
  }, [visible, api, reloadTick]);

  const confirmReclaim = async () => {
    const group = reclaimAsk;
    if (!group || readOnly || reclaimBusyRef.current) return;
    reclaimBusyRef.current = true;
    setReclaimBusy(true);
    setActionError(null);
    try {
      await api.reclaimTask(group.task_id);
      onToast('実行権を回収しました');
      setReclaimAsk(null);
      setReloadTick((tick) => tick + 1);
      void onChanged();
    } catch (e) {
      setReclaimAsk(null);
      setActionError(describeKanbanFailure(e, workflowRef.current));
      setReloadTick((tick) => tick + 1);
      void onChanged();
    } finally {
      reclaimBusyRef.current = false;
      setReclaimBusy(false);
    }
  };

  const scrollMax = Math.max(160, Math.min(height * 0.55, height - 320));

  return (
    <BottomSheet visible={visible} onClose={onClose} title="ボード診断">
      <View style={{ gap: 10, paddingTop: 4 }}>
        {actionError ? (
          <Notice tone="error" text={actionError} action="閉じる" onAction={() => setActionError(null)} />
        ) : null}
        {reclaimAsk ? (
          <View style={{ borderRadius: 16, backgroundColor: theme.warnbg, padding: 12, gap: 8 }}>
            <Text style={{ ...fontStyle('600'), fontSize: 13.5, lineHeight: 20, color: theme.warnfg }}>実行権を回収しますか？</Text>
            <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.warnfg }}>
              {`「${reclaimAsk.task_title || reclaimAsk.task_id}」の実行中のワーカーを停止し、タスクをキューに戻します。`}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <SecondaryButton label="キャンセル" disabled={reclaimBusy} onPress={() => setReclaimAsk(null)} />
              <PrimaryButton label={reclaimBusy ? '回収中…' : '回収する'} busy={reclaimBusy} disabled={reclaimBusy}
                onPress={() => void confirmReclaim()} style={{ flex: 1, height: 48 }} />
            </View>
          </View>
        ) : null}

        <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
          {loading ? (
            <KanbanLoading label="診断を読み込んでいます" />
          ) : error ? (
            <View style={{ gap: 10 }}>
              <Notice tone="error" text={error} action="再試行" onAction={() => setReloadTick((tick) => tick + 1)} />
            </View>
          ) : !rows.length ? (
            <EmptyState icon="shield-check" title="問題は見つかりませんでした"
              body="現在、対応が必要な診断はありません。"
              style={{ flex: 0, paddingVertical: 24, paddingHorizontal: 8 }} />
          ) : (
            rows.map((group) => (
              <View key={group.task_id} style={{ gap: 6 }}>
                <PressableRow
                  accessibilityLabel={`${group.task_title || group.task_id}、タスクを開く`}
                  onPress={() => onOpenTask(group.task_id)}
                  style={{ borderRadius: 18, backgroundColor: theme.fill, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                    <Text numberOfLines={2} style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 21, color: theme.fg }}>
                      {group.task_title || group.task_id}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                      {group.task_status ? <StageChip stage={group.task_status} workflow={workflow} /> : null}
                      <PersonLabel name={group.task_assignee} size={16} />
                    </View>
                  </View>
                  <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                </PressableRow>
                <DiagnosticList
                  diagnostics={group.diagnostics}
                  readOnly={readOnly}
                  busy={reclaimBusy}
                  onActionStart={() => setActionError(null)}
                  onReclaim={() => setReclaimAsk(group)}
                  onReassign={() => onRequestReassign({
                    id: group.task_id,
                    title: group.task_title,
                    assignee: group.task_assignee,
                    status: group.task_status,
                  })}
                  onOpenTask={() => onOpenTask(group.task_id)}
                  onToast={onToast}
                />
              </View>
            ))
          )}
        </ScrollView>
      </View>
    </BottomSheet>
  );
}
