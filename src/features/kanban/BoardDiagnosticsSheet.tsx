// Board diagnostics sheet (`GET /diagnostics`): task groups with severity-toned
// diagnostic cards, tappable headers that navigate to the task detail, and
// recovery actions. `reclaim` confirms inline and runs `POST /tasks/{id}/reclaim`;
// `reassign` hands off to the shared reassign sheet (the parent closes this
// sheet first so modals never stack); unblock/comment open the task detail and
// cli_hint shows the command hint (tap to copy). Write actions are hidden while
// read-only; reads stay available.
import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, BottomSheet, EmptyState, PillButton, PressableRow, PrimaryButton, SecondaryButton, Tap, type IconName,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type {
  KanbanDiagnostic, KanbanDiagnosticAction, KanbanTaskDiagnostics, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  diagnosticActionLabel, diagnosticTone, formatRelativeTime, groupDiagnosticsByTask,
  type KanbanDiagnosticGroup,
} from './kanban-phase3-logic';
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

function actionIcon(action: KanbanDiagnosticAction): IconName {
  if (action.kind === 'reclaim') return 'refresh-cw';
  if (action.kind === 'reassign') return 'user-round';
  if (action.kind === 'comment') return 'message-circle';
  if (action.kind === 'unblock') return 'circle-check';
  return 'chevron-right';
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
    setActionError(null);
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

  const copyHint = async (action: KanbanDiagnosticAction) => {
    const raw = action.payload?.command;
    const command = typeof raw === 'string' && raw.trim() ? raw.trim() : action.label;
    try {
      await Clipboard.setStringAsync(command);
      onToast('コマンドをコピーしました');
    } catch {
      onToast('コピーできませんでした');
    }
  };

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

  const renderAction = (group: KanbanTaskDiagnostics, action: KanbanDiagnosticAction, index: number) => {
    const key = `${action.kind}-${action.label}-${index}`;
    if (action.kind === 'reclaim') {
      if (readOnly) return null;
      return (
        <PillButton key={key} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
          disabled={reclaimBusy} onPress={() => { setActionError(null); setReclaimAsk(group); }} />
      );
    }
    if (action.kind === 'reassign') {
      if (readOnly) return null;
      return (
        <PillButton key={key} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
          onPress={() => onRequestReassign({
            id: group.task_id,
            title: group.task_title,
            assignee: group.task_assignee,
            status: group.task_status,
          })} />
      );
    }
    // unblock / comment / unknown recovery actions: open the task detail to act there.
    return (
      <PillButton key={key} label={diagnosticActionLabel(action)} icon={actionIcon(action)}
        onPress={() => onOpenTask(group.task_id)} />
    );
  };

  const renderDiagnostic = (group: KanbanTaskDiagnostics, diag: KanbanDiagnostic, diagIndex: number) => {
    const tone = diagnosticTone(diag.severity);
    const danger = tone === 'danger';
    const warn = tone === 'warning';
    const bg = danger ? theme.red_t : warn ? theme.warnbg : theme.fill2;
    const fg = warn ? theme.warnfg : theme.fg;
    const accent = danger ? theme.red : warn ? theme.warnfg : theme.fg2;
    const icon: IconName = danger ? 'circle-alert' : warn ? 'triangle-alert' : 'info';
    const actions = diag.actions ?? [];
    const buttonActions = actions.filter((action) => action.kind !== 'cli_hint');
    const hintActions = actions.filter((action) => action.kind === 'cli_hint');
    const lastSeen = formatRelativeTime(diag.last_seen_at);
    return (
      <View key={`${diag.kind}-${diag.run_id ?? 'task'}-${diag.last_seen_at}-${diagIndex}`}
        style={{ borderRadius: 16, backgroundColor: bg, padding: 12, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <AppIcon name={icon} size={16} strokeWidth={2.2} color={accent} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text selectable style={{ ...fontStyle('600'), fontSize: 13.5, lineHeight: 20, color: fg }}>
              {`${diag.title}${diag.count > 1 ? ` ×${diag.count}` : ''}`}
            </Text>
            {lastSeen ? (
              <Text style={{ ...fontStyle('400'), fontSize: 11.5, lineHeight: 17, color: fg, opacity: 0.8 }}>{lastSeen}</Text>
            ) : null}
          </View>
        </View>
        <Text selectable style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: fg }}>{diag.detail}</Text>
        {buttonActions.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 2, marginTop: 2 }}>
            {buttonActions.map((action, index) => renderAction(group, action, index))}
          </View>
        ) : null}
        {hintActions.map((action, index) => (
          <Tap key={`${action.kind}-${action.label}-${index}`} accessibilityLabel={`${action.label} をコピー`}
            onPress={() => void copyHint(action)}
            style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, minHeight: 36, paddingVertical: 4 }}>
            <View style={{ height: 20, justifyContent: 'center' }}>
              <AppIcon name="copy" size={14} strokeWidth={2} color={fg} />
            </View>
            <Text selectable style={{ flex: 1, ...fontStyle('400'), fontSize: 12, lineHeight: 18, color: fg }}>
              {action.label}
            </Text>
          </Tap>
        ))}
      </View>
    );
  };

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
                {group.diagnostics.map((diag, diagIndex) => renderDiagnostic(group, diag, diagIndex))}
              </View>
            ))
          )}
        </ScrollView>
      </View>
    </BottomSheet>
  );
}
