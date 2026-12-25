// Board diagnostics page (mock PAGES.bddiag): the board-scoped
// `GET /diagnostics` as severity-toned cards with the task row linking to the
// task detail. Individual recoveries stay in their sheets/dialogs: reassign
// hands off to the shared TaskReassignSheet (existing props) and reclaim asks in
// a ConfirmDialog before `POST /tasks/{id}/reclaim`. Write actions require both
// a live connection and the writable guard (never while read-only); reads stay
// available. The API instance is pinned to the route's board.
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { ConfirmDialog, EmptyState, MockPage, PrimaryButton } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { createKanbanApi, toKanbanError } from '../../hermes/kanban/kanban-api';
import { kanbanWritable } from '../../hermes/kanban/scope';
import type { KanbanAssignee, KanbanProfile } from '../../hermes/kanban/types';
import { DEFAULT_WORKFLOW, normalizeWorkflow } from '../../hermes/kanban/workflow';
import type { RootScreenProps } from '../../navigation/types';
import { useToast } from '../bots/Toast';
import { Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import { groupDiagnosticsByTask, type KanbanDiagnosticGroup } from './kanban-phase3-logic';
import { DiagnosticList } from './DiagnosticList';
import { KanbanLoading, useAgentName } from './parts';
import { TaskReassignSheet, type KanbanTaskReassignTarget } from './TaskReassignSheet';

export function BoardDiagnosticsScreen({ navigation, route }: RootScreenProps<'BoardDiagnostics'>) {
  const board = (route.params.board ?? '').trim();
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const toast = useToast();
  const nameOf = useAgentName();
  const api = useMemo(() => createKanbanApi(client, { board }), [client, board]);
  useEffect(() => () => api.dispose(), [api]);

  const [guardReadOnly, setGuardReadOnly] = useState(false);
  const readOnly = guardReadOnly || !kanbanWritable(snap);
  const focused = useIsFocused();

  const [workflow, setWorkflow] = useState(DEFAULT_WORKFLOW);
  const [profiles, setProfiles] = useState<KanbanProfile[]>([]);
  const [assignees, setAssignees] = useState<KanbanAssignee[]>([]);
  const [rows, setRows] = useState<KanbanDiagnosticGroup[]>([]);
  const [loading, setLoading] = useState(connected && !!board);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reclaimAsk, setReclaimAsk] = useState<KanbanDiagnosticGroup | null>(null);
  const [reclaimBusy, setReclaimBusy] = useState(false);
  const [reassignTarget, setReassignTarget] = useState<KanbanTaskReassignTarget | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const canWrite = focused && connected && !!board && !readOnly && !loading && !error;
  const seqRef = useRef(0);
  const reclaimBusyRef = useRef(false);
  const workflowRef = useRef(workflow);
  workflowRef.current = workflow;

  const load = useCallback(async () => {
    if (!connected || !board) {
      seqRef.current++;
      setLoading(false);
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [diagRes, workflowRes, profilesRes, assigneesRes] = await Promise.allSettled([
        api.fetchDiagnostics(), api.fetchWorkflow(), api.fetchProfiles(), api.fetchAssignees(),
      ]);
      if (seq !== seqRef.current) return;
      if (diagRes.status === 'rejected') throw diagRes.reason;
      setWorkflow(workflowRes.status === 'fulfilled' ? normalizeWorkflow(workflowRes.value) : DEFAULT_WORKFLOW);
      setProfiles(profilesRes.status === 'fulfilled' ? profilesRes.value : []);
      setAssignees(assigneesRes.status === 'fulfilled' ? assigneesRes.value : []);
      setRows(groupDiagnosticsByTask(diagRes.value?.diagnostics ?? []));
      setLoading(false);
    } catch (e) {
      if (seq !== seqRef.current) return;
      const err = toKanbanError(e);
      if (err.kind === 'read-only') setGuardReadOnly(true);
      setError(describeKanbanFailure(e, workflowRef.current));
      setLoading(false);
    }
  }, [api, board, connected]);

  useEffect(() => {
    // A task opened from this list may already have a different worker on return.
    if (!focused) {
      setRows([]);
      setLoading(true);
      return;
    }
    void load();
    return () => { seqRef.current++; };
  }, [focused, load, reloadTick]);

  useEffect(() => {
    setGuardReadOnly(false);
    setRows([]);
    setProfiles([]);
    setAssignees([]);
    setWorkflow(DEFAULT_WORKFLOW);
    setActionError(null);
    setReclaimAsk(null);
    setReassignTarget(null);
  }, [board]);

  useEffect(() => {
    if (canWrite) return;
    setReclaimAsk(null);
    setReassignTarget(null);
  }, [canWrite]);

  const confirmReclaim = async () => {
    const group = reclaimAsk;
    if (!group || !canWrite || reclaimBusyRef.current) return;
    reclaimBusyRef.current = true;
    setReclaimBusy(true);
    setReclaimAsk(null);
    setActionError(null);
    try {
      await api.reclaimTask(group.task_id);
      toast.show('実行権を回収しました');
      setReloadTick((tick) => tick + 1);
    } catch (e) {
      const err = toKanbanError(e);
      if (err.kind === 'read-only') setGuardReadOnly(true);
      setActionError(describeKanbanFailure(e, workflowRef.current));
      setReloadTick((tick) => tick + 1);
    } finally {
      reclaimBusyRef.current = false;
      setReclaimBusy(false);
    }
  };

  const requestReassign = (target: KanbanTaskReassignTarget) => {
    if (!canWrite) return;
    setActionError(null);
    setReassignTarget(target);
  };

  const openTask = (taskId: string) => {
    navigation.navigate('KanbanTask', {
      taskId,
      board,
      ...(route.params.profile ? { profile: route.params.profile } : {}),
      ...(route.params.assignee ? { assignee: route.params.assignee } : {}),
    });
  };

  let body: React.ReactNode;
  if (!board) {
    body = (
      <EmptyState icon="circle-alert" title="ボードが指定されていません"
        body="ボードを開き直してから診断を表示してください。"
        style={{ flex: 0, paddingVertical: 28, paddingHorizontal: 8 }} />
    );
  } else if (loading && !rows.length && !error) {
    body = <KanbanLoading label="診断を読み込んでいます" />;
  } else if (error && !rows.length) {
    body = (
      <Notice tone="error" text={error} action="再試行"
        onAction={() => setReloadTick((tick) => tick + 1)} />
    );
  } else if (!rows.length) {
    body = !connected ? (
      <EmptyState icon="cloud-off" title="サーバーにつながっていません"
        body="つながると、ボードの診断を表示します。"
        style={{ flex: 0, paddingVertical: 28, paddingHorizontal: 8 }}>
        {snap.state === 'offline' ? (
          <PrimaryButton label="再接続" icon="refresh-cw"
            onPress={() => { void client.reconnect().catch(() => {}); }} style={{ marginTop: 16 }} />
        ) : null}
      </EmptyState>
    ) : (
      <EmptyState icon="shield-check" title="問題は見つかりませんでした"
        body="現在、対応が必要な診断はありません。"
        style={{ flex: 0, paddingVertical: 24, paddingHorizontal: 8 }} />
    );
  } else {
    body = (
      <>
        {error ? (
          <Notice tone="error" text={error} action="再試行"
            onAction={() => setReloadTick((tick) => tick + 1)} />
        ) : null}
        {rows.map((group) => (
          <DiagnosticList
            key={group.task_id}
            diagnostics={group.diagnostics}
            task={group}
            readOnly={!canWrite}
            busy={reclaimBusy}
            onActionStart={() => setActionError(null)}
            onReclaim={() => { if (canWrite) setReclaimAsk(group); }}
            onReassign={() => requestReassign({
              id: group.task_id,
              title: group.task_title,
              assignee: group.task_assignee,
              status: group.task_status,
            })}
            onOpenTask={() => openTask(group.task_id)}
            onToast={toast.show}
          />
        ))}
      </>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <MockPage
        title="ボード診断"
        subtitle="検出した問題と対処方法"
        onBack={() => navigation.goBack()}
      >
        <View style={{ gap: 10 }}>
          {connected || !rows.length ? null : <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" />}
          {readOnly && connected ? (
            <Notice tone="info" text="テストモード中は回復操作を実行できません。閲覧のみできます。" />
          ) : null}
          {actionError ? (
            <Notice tone="error" text={actionError} action="閉じる" onAction={() => setActionError(null)} />
          ) : null}
          {body}
        </View>
      </MockPage>
      <ConfirmDialog
        visible={!!reclaimAsk && canWrite}
        title="実行権を回収しますか？"
        body={reclaimAsk
          ? `「${reclaimAsk.task_title || reclaimAsk.task_id}」の実行中のワーカーを停止し、タスクをキューに戻します。`
          : ''}
        confirmLabel="回収する"
        confirmIcon="refresh-cw"
        onCancel={() => { if (!reclaimBusyRef.current) setReclaimAsk(null); }}
        onConfirm={() => { void confirmReclaim(); }}
      />
      <TaskReassignSheet
        visible={!!reassignTarget && canWrite}
        target={reassignTarget}
        profiles={profiles}
        assignees={assignees}
        readOnly={!canWrite}
        api={api}
        workflow={workflow}
        onClose={() => setReassignTarget(null)}
        onDone={async (result) => {
          toast.show(result.assignee ? `「${nameOf(result.assignee)}」に再割当しました` : '担当を外して再割当しました');
          setReloadTick((tick) => tick + 1);
        }}
        onWriteError={(e) => {
          const err = toKanbanError(e);
          if (err.kind === 'read-only') setGuardReadOnly(true);
          setActionError(describeKanbanFailure(e, workflowRef.current));
          return e;
        }}
      />
      {toast.node}
    </View>
  );
}
