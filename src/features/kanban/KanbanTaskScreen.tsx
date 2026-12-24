// Task detail (Phase 1): stage chip + copy id/title, Markdown description, status
// move via StageMoveSheet, assignee / priority / model-provider-reasoning sheets,
// read-only workspace / block reason / schedule / timestamps / link and comment
// counts, archive / restore and permanent delete. Writes are hidden while the
// connection is read-only (test guard); 409s show the parsed reason + blockers
// and refetch the latest task; every write nudges the dispatcher via the API layer.
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, Card, ConfirmDialog, EmptyState, FieldNote, HeaderBack, PrimaryButton, ScreenHeader,
  SecondaryButton, Separator, useHeaderPad, useKeyboardHeight,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  KanbanConflict, createKanbanApi, toKanbanError, type KanbanError, type KanbanTaskPatch,
} from '../../hermes/kanban/kanban-api';
import { kanbanWritable } from '../../hermes/kanban/scope';
import type {
  KanbanActiveWorker, KanbanAssignee, KanbanModelProvider, KanbanProfile, KanbanTask, KanbanTaskDetail, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { DEFAULT_WORKFLOW, allowedTargets, canMove, normalizeWorkflow, stageLabel } from '../../hermes/kanban/workflow';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useToast } from '../bots/Toast';
import { CardRow, HeaderAction, QuietAction } from '../bots/bot-parts';
import { Markdown } from '../chat/thread/Markdown';
import { Field, Note, Notice } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import { CopyTap, MetaRow, PersonRow } from './detail-parts';
import {
  REASONING_EFFORT_OPTIONS, conflictText, describeKanbanFailure, formatTaskTime, overrideDraftFromTask,
  overridePatch, reasoningEffortLabel, stageMovePatch, stepPriority, taskBlockedReason, taskScheduledUntilMs,
  titleBodyPatch, type KanbanOverrideDraft, type KanbanStageMove,
} from './kanban-logic';
import { AssigneeFace, BriefField, ChoiceRow, KanbanLoading, OptionChip, PriorityStepper, SectionTitle, StageChip, useAgentName } from './parts';
import { StageMoveSheet } from './StageMoveSheet';
import { findActiveWorker } from './kanban-phase3-logic';
import { TaskActivity } from './TaskActivity';
import { TaskAttachments } from './TaskAttachments';
import { TaskChildResults } from './TaskChildResults';
import { TaskComments } from './TaskComments';
import { TaskDiagnostics } from './TaskDiagnostics';
import { TaskEstimate } from './TaskEstimate';
import { TaskExecutionControls } from './TaskExecutionControls';
import { TaskLinks } from './TaskLinks';
import { TaskLiveWorkerCard } from './TaskLiveWorker';
import { TaskNotifications } from './TaskNotifications';
import { TaskRuns } from './TaskRuns';
import { TaskWorkerLog } from './TaskWorkerLog';
import { useActiveWorkersPoll } from './use-active-workers-poll';
import { useKanbanSync } from './use-kanban-sync';

type LoadKind = 'loading' | 'ready' | 'unsupported' | 'auth' | 'error';

export function KanbanTaskScreen({ navigation, route }: RootScreenProps<'KanbanTask'>) {
  const { taskId, board } = route.params;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const height = useWindowDimensions().height;
  const keyboard = useKeyboardHeight();
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const nameOf = useAgentName();
  const toast = useToast();
  const api = useMemo(() => createKanbanApi(client, { board: board ?? '' }), [client, board]);
  useEffect(() => () => api.dispose(), [api]);

  const [detail, setDetail] = useState<KanbanTaskDetail | null>(null);
  const [workflow, setWorkflow] = useState<KanbanWorkflow>(DEFAULT_WORKFLOW);
  const [profiles, setProfiles] = useState<KanbanProfile[]>([]);
  const [assignees, setAssignees] = useState<KanbanAssignee[]>([]);
  const [activeWorkers, setActiveWorkers] = useState<KanbanActiveWorker[]>([]);
  const [state, setState] = useState<LoadKind>('loading');
  const [error, setError] = useState<KanbanError | null>(null);
  const [conflict, setConflict] = useState<KanbanConflict | null>(null);
  const [guardReadOnly, setGuardReadOnly] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const detailRef = useRef<KanbanTaskDetail | null>(null);
  const seq = useRef(0);

  const [moveOpen, setMoveOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editBase, setEditBase] = useState<{ title: string; body: string } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [assigneeBusy, setAssigneeBusy] = useState(false);
  const [assigneeError, setAssigneeError] = useState<string | null>(null);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [priorityValue, setPriorityValue] = useState(0);
  const [priorityBusy, setPriorityBusy] = useState(false);
  const [priorityError, setPriorityError] = useState<string | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [ovDraft, setOvDraft] = useState<KanbanOverrideDraft>({ model: '', provider: '', effort: '' });
  const [ovBase, setOvBase] = useState<Pick<KanbanTask, 'model_override' | 'provider_override' | 'reasoning_effort'> | null>(null);
  const [ovBusy, setOvBusy] = useState(false);
  const [ovError, setOvError] = useState<string | null>(null);
  const [modelOptions, setModelOptions] = useState<KanbanModelProvider[] | null>(null);
  const [modelOptionsLoading, setModelOptionsLoading] = useState(false);
  const [modelOptionsError, setModelOptionsError] = useState<string | null>(null);
  const modelOptionsRef = useRef<KanbanModelProvider[] | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteAsk, setDeleteAsk] = useState(false);

  const readOnly = guardReadOnly || !kanbanWritable(snap);
  const task = detail?.task ?? null;

  // Refresh /workers/active every ~30 s while the task is running so heartbeat
  // freshness stays current (WS sync ignores heartbeat frames).
  const fetchWorkers = useCallback(
    () => api.fetchActiveWorkers().then((res) => (Array.isArray(res?.workers) ? res.workers : [])),
    [api],
  );
  const { invalidate: invalidateWorkersPoll } = useActiveWorkersPoll({
    fetchWorkers,
    enabled: connected && task?.status === 'running',
    onWorkers: setActiveWorkers,
  });

  const load = useCallback(async (isCurrent?: () => boolean) => {
    if (!connected) return;
    const n = ++seq.current;
    const valid = () => n === seq.current && (!isCurrent || isCurrent());
    try {
      const [detailRes, workflowRes, profilesRes, assigneesRes, workersRes] = await Promise.allSettled([
        api.fetchTask(taskId),
        api.fetchWorkflow(),
        api.fetchProfiles(),
        api.fetchAssignees(),
        api.fetchActiveWorkers(),
      ]);
      if (!valid()) return;
      if (detailRes.status === 'rejected') throw detailRes.reason;
      detailRef.current = detailRes.value;
      setDetail(detailRes.value);
      setWorkflow(workflowRes.status === 'fulfilled' ? normalizeWorkflow(workflowRes.value) : DEFAULT_WORKFLOW);
      setProfiles(profilesRes.status === 'fulfilled' ? profilesRes.value : []);
      setAssignees(assigneesRes.status === 'fulfilled' ? assigneesRes.value : []);
      setActiveWorkers(workersRes.status === 'fulfilled' && Array.isArray(workersRes.value?.workers)
        ? workersRes.value.workers : []);
      invalidateWorkersPoll();
      setError(null);
      setState('ready');
    } catch (e) {
      if (!valid()) return;
      const err = toKanbanError(e);
      setError(err);
      if (err.kind === 'read-only') setGuardReadOnly(true);
      const lost = err.kind === 'auth' || err.kind === 'unsupported' || err.status === 404;
      if (detailRef.current && !lost) {
        // Keep the loaded task on a refresh failure; the notice offers a retry.
        setState('ready');
      } else {
        if (lost) {
          detailRef.current = null;
          setDetail(null);
        }
        if (err.kind === 'unsupported') setState('unsupported');
        else if (err.kind === 'auth') setState('auth');
        else setState('error');
      }
    }
  }, [api, connected, taskId, invalidateWorkersPoll]);

  useEffect(() => {
    seq.current++;
    detailRef.current = null;
    setDetail(null);
    setState('loading');
    setError(null);
    setWorkflow(DEFAULT_WORKFLOW);
    setProfiles([]);
    setAssignees([]);
    setActiveWorkers([]);
    setConflict(null);
    setGuardReadOnly(false);
    setActionError(null);
    setMoveOpen(false);
    setEditOpen(false);
    setEditBase(null);
    setAssigneeOpen(false);
    setPriorityOpen(false);
    setOverrideOpen(false);
    setOvBase(null);
    setDeleteAsk(false);
    modelOptionsRef.current = null;
    setModelOptions(null);
    setModelOptionsError(null);
    invalidateWorkersPoll();
  }, [taskId, board, invalidateWorkersPoll]);

  // One controller for the open task detail; while this screen is focused the
  // board underneath is blurred and holds no active socket/polling loop.
  useKanbanSync({
    api,
    board: board ?? '',
    profile: route.params.profile,
    enabled: connected,
    onChange: (isCurrent) => load(isCurrent),
  });

  const handleWriteError = useCallback((e: unknown) => {
    const err = toKanbanError(e);
    if (err.kind === 'read-only') setGuardReadOnly(true);
    else if (err.kind === 'conflict') {
      setConflict(err instanceof KanbanConflict ? err : new KanbanConflict(err.detail ?? err.message));
      void load();
    }
    return err;
  }, [load]);

  const refreshDetail = useCallback(async () => { await load(); }, [load]);
  const openTask = useCallback((id: string) => {
    const params = route.params;
    navigation.push('KanbanTask', {
      taskId: id,
      ...(params.board ? { board: params.board } : {}),
      ...(params.profile ? { profile: params.profile } : {}),
      ...(params.assignee ? { assignee: params.assignee } : {}),
    });
  }, [navigation, route.params]);

  const applyPatch = useCallback(async (patch: KanbanTaskPatch) => {
    try {
      const updated = await api.patchTask(taskId, patch);
      setConflict(null);
      setActionError(null);
      await load();
      return updated;
    } catch (e) {
      handleWriteError(e);
      throw e;
    }
  }, [api, taskId, load, handleWriteError]);

  const loadModelOptions = useCallback(async () => {
    if (modelOptionsRef.current) {
      setModelOptions(modelOptionsRef.current);
      return;
    }
    setModelOptionsLoading(true);
    setModelOptionsError(null);
    try {
      const list = await api.fetchModelOptions();
      modelOptionsRef.current = list;
      setModelOptions(list);
    } catch (e) {
      setModelOptionsError(describeKanbanFailure(e));
    } finally {
      setModelOptionsLoading(false);
    }
  }, [api]);

  const agentNames = useMemo(() => {
    const out: string[] = [];
    const add = (name: string) => { if (name && !out.includes(name)) out.push(name); };
    for (const p of profiles) add(p.name);
    for (const a of assignees) add(a.name);
    return out;
  }, [profiles, assignees]);

  const copyText = async (text: string, message: string) => {
    try {
      await Clipboard.setStringAsync(text);
      toast.show(message);
    } catch {
      toast.show('コピーできませんでした');
    }
  };

  const openEdit = () => {
    if (!task) return;
    const base = { title: task.title, body: task.body ?? '' };
    setEditBase(base);
    setEditTitle(base.title);
    setEditBody(base.body);
    setEditError(null);
    setEditOpen(true);
  };
  const closeEdit = () => { if (!editBusy) setEditOpen(false); };
  const saveEdit = async () => {
    if (!task || editBusy) return;
    if (!editTitle.trim()) { setEditError('タイトルを入力してください'); return; }
    // Compare against the values captured when the editor opened: a realtime
    // refresh while typing must not send untouched fields back with stale values.
    const base = editBase ?? { title: task.title, body: task.body ?? '' };
    const patch = titleBodyPatch(base, { title: editTitle, body: editBody });
    if (!Object.keys(patch).length) { setEditOpen(false); return; }
    setEditBusy(true);
    setEditError(null);
    try {
      await applyPatch(patch);
      setEditBusy(false);
      setEditOpen(false);
      toast.show('保存しました');
    } catch (e) {
      setEditBusy(false);
      setEditError(describeKanbanFailure(e, workflow));
    }
  };

  const openAssignee = () => {
    setAssigneeError(null);
    setAssigneeOpen(true);
  };
  const chooseAssignee = async (name: string) => {
    if (!task || assigneeBusy) return;
    const current = (task.assignee ?? '').trim();
    if (name === current) { setAssigneeOpen(false); return; }
    setAssigneeBusy(true);
    setAssigneeError(null);
    try {
      // `''` unassigns through the step-1 patch builder (`assignee: ""`).
      await applyPatch({ assignee: name });
      setAssigneeBusy(false);
      setAssigneeOpen(false);
      toast.show(name ? `担当を「${nameOf(name)}」に変更しました` : '担当を外しました');
    } catch (e) {
      setAssigneeBusy(false);
      setAssigneeError(describeKanbanFailure(e, workflow));
    }
  };

  const openPriority = () => {
    if (!task) return;
    setPriorityValue(task.priority);
    setPriorityError(null);
    setPriorityOpen(true);
  };
  const savePriority = async () => {
    if (!task || priorityBusy) return;
    const next = stepPriority(priorityValue, 0);
    if (next === task.priority) { setPriorityOpen(false); return; }
    setPriorityBusy(true);
    setPriorityError(null);
    try {
      await applyPatch({ priority: next });
      setPriorityBusy(false);
      setPriorityOpen(false);
      toast.show('優先度を変更しました');
    } catch (e) {
      setPriorityBusy(false);
      setPriorityError(describeKanbanFailure(e, workflow));
    }
  };

  const openOverrides = () => {
    if (!task) return;
    const base = {
      model_override: task.model_override ?? null,
      provider_override: task.provider_override ?? null,
      reasoning_effort: task.reasoning_effort ?? null,
    };
    setOvBase(base);
    setOvDraft(overrideDraftFromTask(base));
    setOvError(null);
    setOverrideOpen(true);
    void loadModelOptions();
  };
  const closeOverrides = () => { if (!ovBusy) setOverrideOpen(false); };
  const saveOverrides = async () => {
    if (!task || ovBusy) return;
    const model = ovDraft.model.trim();
    const provider = ovDraft.provider.trim();
    if (provider && !model) {
      setOvError('プロバイダーを指定するときはモデルも選んでください');
      return;
    }
    // Same base-at-open rule as the title/body editor: only fields the person
    // changed are sent, so a realtime refresh cannot revert others' edits.
    const patch = overridePatch(ovBase ?? task, ovDraft);
    if (!Object.keys(patch).length) { setOverrideOpen(false); return; }
    setOvBusy(true);
    setOvError(null);
    try {
      await applyPatch(patch);
      setOvBusy(false);
      setOverrideOpen(false);
      toast.show('モデル設定を保存しました');
    } catch (e) {
      setOvBusy(false);
      setOvError(describeKanbanFailure(e, workflow));
    }
  };

  const archiveStage = workflow.archived || 'archived';
  const archived = task?.status === archiveStage;
  const canWrite = !readOnly;
  const canEditFields = canWrite && !archived;
  const targets = task ? allowedTargets(workflow, task.status) : [];
  const canChangeStatus = canWrite && targets.length > 0;
  const restoreTargets = archived ? allowedTargets(workflow, archiveStage) : [];

  const archiveTask = async () => {
    if (!task || archiving || readOnly) return;
    setArchiving(true);
    setActionError(null);
    try {
      await applyPatch({ status: archiveStage });
      setArchiving(false);
      toast.show('アーカイブしました');
    } catch (e) {
      setArchiving(false);
      setActionError(describeKanbanFailure(e, workflow));
    }
  };

  const confirmDelete = async () => {
    if (deleting) return;
    setDeleteAsk(false);
    setDeleting(true);
    setActionError(null);
    try {
      await api.deleteTask(taskId);
      navigation.goBack();
    } catch (e) {
      handleWriteError(e);
      setDeleting(false);
      setActionError(describeKanbanFailure(e, workflow));
    }
  };

  const handleMove = async (_task: KanbanTask, move: KanbanStageMove) => {
    await applyPatch(stageMovePatch(move));
    toast.show('ステータスを変更しました');
  };

  let body: React.ReactNode;
  if (task) {
    const text = (task.body ?? '').trim();
    const isBlocked = task.status === 'blocked';
    const blocked = isBlocked ? (taskBlockedReason(task, detail?.events) ?? '理由は書かれていません。') : null;
    const scheduledMs = taskScheduledUntilMs(task, detail?.events);
    const showScheduledRow = task.status === 'scheduled';
    const createdText = task.created_at ? formatTaskTime(task.created_at) : '';
    const startedText = task.started_at ? formatTaskTime(task.started_at) : '';
    const completedText = task.completed_at ? formatTaskTime(task.completed_at) : '';
    const parentsCount = detail?.links?.parents?.length ?? task.link_counts?.parents ?? 0;
    const childrenCount = detail?.links?.children?.length ?? task.link_counts?.children ?? 0;
    const commentCount = detail?.comments?.length ?? task.comment_count ?? 0;
    const stages = stageLabel(task.status, workflow);
    const activeWorker = task.status === 'running' ? findActiveWorker(activeWorkers, task.id) : null;

    body = (
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom, gap: 14 }}>
        {conflict ? (
          <Notice tone="error" text={conflictText(conflict.conflict, workflow)} action="閉じる" onAction={() => setConflict(null)} />
        ) : null}
        {actionError ? (
          <Notice tone="error" text={actionError} action="閉じる" onAction={() => setActionError(null)} />
        ) : null}
        {error && state === 'ready' ? (
          <Notice tone="error" text={error.message || 'タスクを再読み込みできませんでした'} action="再試行" onAction={() => void load()} />
        ) : null}
        {readOnly && connected ? (
          <Notice tone="info" text="テストモード中は Kanban を変更できません。閲覧のみできます。" />
        ) : null}

        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <StageChip stage={task.status} workflow={workflow} />
            <Text selectable style={{ flexShrink: 1, ...fontStyle('400', true), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{task.id}</Text>
            <CopyTap label="タスク ID をコピー" onPress={() => void copyText(task.id, 'タスク ID をコピーしました')} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 4 }}>
            <Text accessibilityRole="header" style={{ flex: 1, fontSize: 22, ...fontStyle('700'), lineHeight: 30, color: theme.fg }}>{task.title}</Text>
            <CopyTap label="タイトルをコピー" onPress={() => void copyText(task.title, 'タイトルをコピーしました')} />
          </View>
        </View>

        {blocked ? (
          <Card>
            <View style={{ padding: 12, gap: 4 }}>
              <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.red }}>ブロック中</Text>
              <Text selectable style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg }}>{blocked}</Text>
            </View>
          </Card>
        ) : null}

        <TaskDiagnostics
          task={task}
          workflow={workflow}
          readOnly={readOnly}
          api={api}
          profiles={profiles}
          assignees={assignees}
          onChanged={refreshDetail}
          onWriteError={handleWriteError}
          onToast={toast.show}
        />

        {task.status === 'running' ? <TaskLiveWorkerCard worker={activeWorker} /> : null}

        <Card>
          <CardRow icon="arrow-left-right" label={canChangeStatus ? 'ステータスを変更' : 'ステータス'} value={stages}
            onPress={canChangeStatus ? () => setMoveOpen(true) : undefined} />
          <Separator left={48} />
          <PersonRow label="担当" name={task.assignee} onPress={canEditFields ? openAssignee : undefined} />
          <Separator left={48} />
          <CardRow icon="arrow-up" label="優先度" value={String(task.priority)}
            onPress={canEditFields ? openPriority : undefined} />
        </Card>

        <Card>
          <CardRow icon="cpu" label="モデル" value={task.model_override || '継承'}
            onPress={canEditFields ? openOverrides : undefined} />
          <Separator left={48} />
          <CardRow icon="plug" label="プロバイダー" value={task.provider_override || '継承'}
            onPress={canEditFields ? openOverrides : undefined} />
          <Separator left={48} />
          <CardRow icon="brain" label="思考深度" value={reasoningEffortLabel(task.reasoning_effort)}
            onPress={canEditFields ? openOverrides : undefined} />
        </Card>

        <Card>
          <MetaRow first label="ワークスペース">
            <Text selectable style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: theme.fg }}>{task.workspace_kind}</Text>
            {task.workspace_path ? (
              <Text selectable style={{ ...fontStyle('400', true), fontSize: 13.5, lineHeight: 20, color: theme.fg2 }}>{task.workspace_path}</Text>
            ) : null}
          </MetaRow>
          {showScheduledRow ? (
            <MetaRow label="予定日時" value={scheduledMs !== null ? formatTaskTime(Math.floor(scheduledMs / 1000)) : '未設定'} />
          ) : null}
          {task.tenant ? <MetaRow label="テナント" value={task.tenant} /> : null}
          {createdText ? <MetaRow label="作成" value={createdText} /> : null}
          {startedText ? <MetaRow label="開始" value={startedText} /> : null}
          {completedText ? <MetaRow label="完了" value={completedText} /> : null}
          <MetaRow label="親タスク" value={`${parentsCount} 件`} />
          <MetaRow label="子タスク" value={`${childrenCount} 件`} />
          <MetaRow label="コメント" value={`${commentCount} 件`} />
          <MetaRow label="添付" value={`${detail?.attachments?.length ?? task.attachment_count ?? 0} 件`} />
        </Card>

        <TaskExecutionControls
          task={task}
          runs={detail?.runs ?? []}
          workflow={workflow}
          readOnly={readOnly}
          api={api}
          profiles={profiles}
          assignees={assignees}
          onChanged={refreshDetail}
          onWriteError={handleWriteError}
          onToast={toast.show}
        />

        <TaskEstimate taskId={task.id} title={task.title} body={task.body} readOnly={readOnly} api={api} />

        <TaskNotifications taskId={task.id} api={api} readOnly={readOnly} onToast={toast.show} />

        <View style={{ gap: 8, paddingHorizontal: 2 }}>
          <SectionTitle style={{ paddingHorizontal: 2 }}>説明</SectionTitle>
          {text ? (
            <Markdown text={text} variant="document" />
          ) : (
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>説明はありません。</Text>
          )}
        </View>

        <TaskRuns
          task={task}
          runs={detail?.runs ?? []}
          workflow={workflow}
          readOnly={readOnly}
          api={api}
          onChanged={refreshDetail}
          onWriteError={handleWriteError}
          onToast={toast.show}
        />

        <TaskActivity taskId={task.id} events={detail?.events ?? []} />

        <TaskWorkerLog
          taskId={task.id}
          taskStatus={task.status}
          api={api}
          workflow={workflow}
          connected={connected}
          onToast={toast.show}
        />

        <TaskLinks
          task={task}
          detail={detail!}
          workflow={workflow}
          readOnly={readOnly}
          api={api}
          onOpenTask={openTask}
          onChanged={refreshDetail}
          onWriteError={handleWriteError}
          onToast={toast.show}
        />

        <TaskChildResults childResults={detail?.child_results ?? []} workflow={workflow} />

        <TaskComments
          task={task}
          comments={detail?.comments ?? []}
          workflow={workflow}
          readOnly={readOnly}
          api={api}
          onChanged={refreshDetail}
          onWriteError={handleWriteError}
          onToast={toast.show}
        />

        <TaskAttachments
          task={task}
          attachments={detail?.attachments ?? []}
          workflow={workflow}
          readOnly={readOnly}
          api={api}
          onChanged={refreshDetail}
          onWriteError={handleWriteError}
          onToast={toast.show}
        />

        {canWrite ? (
          <View style={{ marginTop: 2, gap: 4 }}>
            {!archived && canMove(workflow, task.status, archiveStage) ? (
              <QuietAction icon="archive" label="アーカイブ" busy={archiving} disabled={archiving || deleting}
                onPress={() => void archiveTask()} />
            ) : null}
            {archived && restoreTargets.length > 0 ? (
              <QuietAction icon="refresh-cw" label="アーカイブから戻す" disabled={archiving || deleting}
                onPress={() => setMoveOpen(true)} />
            ) : null}
            {archived && restoreTargets.length === 0 ? (
              <Note icon="info" center>このワークフローではアーカイブから戻せません。</Note>
            ) : null}
            <QuietAction icon="trash-2" danger label="このタスクを削除" busy={deleting} disabled={archiving || deleting}
              onPress={() => setDeleteAsk(true)} />
          </View>
        ) : null}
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

  const headerRight = task && canWrite ? <HeaderAction label="編集" onPress={openEdit} /> : undefined;
  const editScrollMax = Math.max(180, Math.min(height * 0.58, height - keyboard - 190));
  const sheetScrollMax = Math.max(160, height * 0.6);
  const providers = modelOptions ?? [];
  const filteredProviders = ovDraft.provider ? providers.filter((p) => p.slug === ovDraft.provider) : providers;
  const modelChoices = filteredProviders.flatMap((p) => p.models.map((model) => ({ key: `${p.slug}:${model}`, label: model, model, provider: p.slug })));
  const extraModel = ovDraft.model && !modelChoices.some((m) => m.model === ovDraft.model) ? ovDraft.model : '';
  const ovInvalid = !!ovDraft.provider.trim() && !ovDraft.model.trim();
  const ovCompare = ovBase ?? task;
  const ovChanged = !!ovCompare && Object.keys(overridePatch(ovCompare, ovDraft)).length > 0;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {body}
      <ScreenHeader title="タスク" left={<HeaderBack label="Kanban に戻る" onPress={() => navigation.goBack()} />} right={headerRight} />

      <StageMoveSheet visible={moveOpen} task={task} workflow={workflow}
        onClose={() => setMoveOpen(false)} onMove={handleMove} />

      <KeyboardSheet visible={editOpen} onClose={closeEdit} title="タスクを編集">
        <ScrollView style={{ maxHeight: editScrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
            <Field flat label="タイトル" value={editTitle}
              onChangeText={(v) => { setEditTitle(v); if (editError) setEditError(null); }}
              error={!editTitle.trim()} />
            <BriefField label="説明" value={editBody} onChangeText={setEditBody}
              placeholder="やることを書いておくと、エージェントが理解しやすくなります" minHeight={140} />
            {editError ? <Notice tone="error" text={editError} /> : null}
          </View>
        </ScrollView>
        <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="キャンセル" disabled={editBusy} onPress={closeEdit} />
          <PrimaryButton label={editBusy ? '保存中…' : '保存'} busy={editBusy} disabled={editBusy || !editTitle.trim()}
            onPress={() => void saveEdit()} style={{ flex: 1, height: 48 }} />
        </View>
      </KeyboardSheet>

      <BottomSheet visible={assigneeOpen} onClose={() => { if (!assigneeBusy) setAssigneeOpen(false); }} title="担当">
        <ScrollView style={{ maxHeight: sheetScrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 8, paddingTop: 4, paddingBottom: 8 }}>
            {assigneeError ? <Notice tone="error" text={assigneeError} /> : null}
            <View accessibilityRole="radiogroup" accessibilityLabel="担当"
              style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 4 }}>
              <ChoiceRow title="未割当" subtitle="Ready では既定の担当が割り当てられる場合があります"
                selected={(task?.assignee ?? '').trim() === ''}
                leading={<View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ ...fontStyle('600'), fontSize: 12, color: theme.fg2 }}>–</Text>
                </View>}
                onPress={() => void chooseAssignee('')} />
              {agentNames.map((name) => {
                const display = nameOf(name);
                return (
                  <ChoiceRow key={name} title={display} subtitle={display !== name ? name : undefined}
                    leading={<AssigneeFace name={name} size={24} />}
                    selected={(task?.assignee ?? '').trim() === name}
                    accessibilityLabel={`担当: ${display}`} onPress={() => void chooseAssignee(name)} />
                );
              })}
            </View>
          </View>
        </ScrollView>
      </BottomSheet>

      <BottomSheet visible={priorityOpen} onClose={() => { if (!priorityBusy) setPriorityOpen(false); }} title="優先度">
        <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
          <View style={{ borderRadius: 16, backgroundColor: theme.fill2, paddingHorizontal: 12, paddingVertical: 8 }}>
            <PriorityStepper value={priorityValue} onChange={setPriorityValue} />
          </View>
          {priorityError ? <Notice tone="error" text={priorityError} /> : null}
        </View>
        <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="キャンセル" disabled={priorityBusy} onPress={() => setPriorityOpen(false)} />
          <PrimaryButton label={priorityBusy ? '保存中…' : '保存'} busy={priorityBusy}
            disabled={priorityBusy || priorityValue === (task?.priority ?? 0)} onPress={() => void savePriority()}
            style={{ flex: 1, height: 48 }} />
        </View>
      </BottomSheet>

      <BottomSheet visible={overrideOpen} onClose={closeOverrides} title="モデル・思考深度">
        <ScrollView style={{ maxHeight: sheetScrollMax }} showsVerticalScrollIndicator={false}>
          <View style={{ gap: 10, paddingTop: 4, paddingBottom: 8 }}>
            <SectionTitle>プロバイダー</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 0 }}>
              <OptionChip label="継承" on={ovDraft.provider === ''}
                onPress={() => setOvDraft((d) => ({ ...d, provider: '' }))} />
              {providers.map((p) => (
                <OptionChip key={p.slug} label={p.label} on={ovDraft.provider === p.slug}
                  onPress={() => setOvDraft((d) => ({
                    ...d, provider: p.slug, model: d.model && !p.models.includes(d.model) ? '' : d.model,
                  }))} />
              ))}
            </View>
            <SectionTitle>モデル</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 0 }}>
              <OptionChip label="継承" on={ovDraft.model === ''}
                onPress={() => setOvDraft((d) => ({ ...d, model: '', provider: '' }))} />
              {extraModel ? (
                <OptionChip label={`${extraModel}（現在）`} on={ovDraft.model === extraModel}
                  onPress={() => setOvDraft((d) => ({ ...d, model: extraModel, provider: (ovCompare?.provider_override ?? '').trim() }))} />
              ) : null}
              {modelChoices.map((m) => (
                <OptionChip key={m.key} label={m.label} on={ovDraft.model === m.model}
                  onPress={() => setOvDraft((d) => ({ ...d, model: m.model, provider: m.provider }))} />
              ))}
            </View>
            {modelOptionsLoading && !modelOptions ? <Note icon="info">モデル一覧を読み込んでいます…</Note> : null}
            {modelOptionsError ? (
              <Notice tone="error" text={modelOptionsError} action="再読み込み" onAction={() => void loadModelOptions()} />
            ) : null}
            {ovInvalid ? (
              <FieldNote alert icon={<AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />}>
                プロバイダーを指定するときはモデルも選んでください
              </FieldNote>
            ) : null}
            {!modelOptions && !modelOptionsLoading && !modelOptionsError ? (
              <Note icon="info">モデル一覧はまだ読み込まれていません。</Note>
            ) : null}
            <SectionTitle>思考深度（Reasoning Effort）</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 0 }}>
              <OptionChip label="継承" on={ovDraft.effort === ''}
                onPress={() => setOvDraft((d) => ({ ...d, effort: '' }))} />
              {REASONING_EFFORT_OPTIONS.map((o) => (
                <OptionChip key={o.value} label={o.label} on={ovDraft.effort === o.value}
                  onPress={() => setOvDraft((d) => ({ ...d, effort: o.value }))} />
              ))}
            </View>
            <Note icon="info">未設定の項目は担当プロファイルの設定を使います。「オフ」は思考なし（none）です。</Note>
            {ovError ? <Notice tone="error" text={ovError} /> : null}
          </View>
        </ScrollView>
        <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="キャンセル" disabled={ovBusy} onPress={closeOverrides} />
          <PrimaryButton label={ovBusy ? '保存中…' : '保存'} busy={ovBusy} disabled={ovBusy || !ovChanged || ovInvalid}
            onPress={() => void saveOverrides()} style={{ flex: 1, height: 48 }} />
        </View>
      </BottomSheet>

      <ConfirmDialog
        visible={deleteAsk}
        title="タスクを削除しますか？"
        body={'このタスクとコメント・履歴を完全に削除します。\n元に戻せません。'}
        confirmLabel="削除する"
        confirmIcon="trash-2"
        onCancel={() => setDeleteAsk(false)}
        onConfirm={() => void confirmDelete()}
      />

      {toast.node}
    </View>
  );
}
