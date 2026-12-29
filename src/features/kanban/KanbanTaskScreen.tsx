// Task detail (#233 paper/ink redesign, #258 actions): the task title above a
// rounded paper slab with a stage banner, blocked reason, live worker /
// stale-heartbeat reclaim, editable Markdown description, one consolidated model
// row, dependencies, comments + requeue, attachments, seven collapsible sections
// (runs, inline worker log, diagnostics, estimate, notifications, execution
// controls, activity), top-right … menu for copy/archive/restore/delete, and the
// bottom move / reply-only sheet dock. Existing domain logic and sheets are kept;
// 409s show the parsed reason + blockers and refetch; every write nudges the
// dispatcher.
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomActionBar, BottomSheet, ConfirmDialog, EmptyState, FieldNote, FloatingPopover, HeaderBack,
  HeaderCircleButton, PressableRow, PrimaryButton, ScreenHeader, SecondaryButton, Spinner, TAB_ROW, Tap,
  useHeaderPad, useKeyboardHeight,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  KanbanConflict, createKanbanApi, toKanbanError, type KanbanError, type KanbanTaskPatch,
} from '../../hermes/kanban/kanban-api';
import { kanbanWritable } from '../../hermes/kanban/scope';
import type {
  KanbanActiveWorker, KanbanAssignee, KanbanModelProvider, KanbanProfile, KanbanTask, KanbanTaskDetail, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { DEFAULT_WORKFLOW, allowedTargets, canCommentAndRequeue, canMove, normalizeWorkflow } from '../../hermes/kanban/workflow';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { useToast } from '../bots/Toast';
import { supportsFeature } from '../backend-features';
import { FeatureUnavailable } from '../FeatureUnavailable';
import { Markdown } from '../chat/thread/Markdown';
import { Field, Note, Notice } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import { boardMoveResultMessage } from './kanban-board-logic';
import { PersonRow, StageBanner } from './detail-parts';
import {
  REASONING_EFFORT_OPTIONS, conflictText, describeKanbanFailure, formatTaskTime, overrideDraftFromTask,
  overridePatch, reasoningEffortLabel, stageMovePatch, stepPriority, taskBlockedReason, taskScheduledUntilMs,
  titleBodyPatch, type KanbanOverrideDraft, type KanbanStageMove,
} from './kanban-logic';
import { BriefField, FoldSection, KanbanLoading, OptionChip, PaperRow, PriorityStepper, SectionHeading, SectionTitle, useAgentName } from './parts';
import { StageMoveSheet } from './StageMoveSheet';
import { assigneeProfileNames, findActiveWorker, heartbeatInfo } from './kanban-phase3-logic';
import { workspaceKindLabel } from './kanban-phase4-logic';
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
import { TaskReplySheet } from './TaskReplySheet';
import { TaskRuns } from './TaskRuns';
import { TaskWorkerLog } from './TaskWorkerLog';
import { TaskCrewPicker } from './TaskCrewPicker';
import { useActiveWorkersPoll } from './use-active-workers-poll';
import { useCrewProfiles } from './use-crew-profiles';
import { useKanbanSync } from './use-kanban-sync';

type LoadKind = 'loading' | 'ready' | 'unsupported' | 'auth' | 'error';

export function KanbanTaskScreen(props: RootScreenProps<'KanbanTask'>) {
  const snap = useAuthState();
  if (!supportsFeature(snap, 'kanban')) {
    return <FeatureUnavailable feature="kanban" onBack={() => props.navigation.goBack()} />;
  }
  return <KanbanTaskView {...props} />;
}

function KanbanTaskView({ navigation, route }: RootScreenProps<'KanbanTask'>) {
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
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreAnchor, setMoreAnchor] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const moreRef = useRef<React.ComponentRef<typeof View>>(null);
  const [reclaimRun, setReclaimRun] = useState<number | null>(null);
  const [heartbeatReclaimBusy, setHeartbeatReclaimBusy] = useState(false);
  const heartbeatReclaimBusyRef = useRef(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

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
    setMoreOpen(false);
    setMoreAnchor(null);
    setReplyOpen(false);
    setReclaimRun(null);
    setHeartbeatReclaimBusy(false);
    heartbeatReclaimBusyRef.current = false;
    modelOptionsRef.current = null;
    setModelOptions(null);
    setModelOptionsError(null);
    invalidateWorkersPoll();
  }, [taskId, board, invalidateWorkersPoll]);

  // Reclaim targets a task, not a run. Cancel if the worker recovered or was replaced.
  const activeWorker = task?.status === 'running' ? findActiveWorker(activeWorkers, task.id) : null;
  const reclaimCurrent = !readOnly && !!activeWorker && activeWorker.run_id === reclaimRun
    && heartbeatInfo(activeWorker.last_heartbeat_at).stale;
  useEffect(() => {
    if (!reclaimCurrent) setReclaimRun(null);
  }, [reclaimCurrent]);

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

  const agentNames = useMemo(() => assigneeProfileNames(profiles, assignees), [profiles, assignees]);
  const crewProfiles = useCrewProfiles(agentNames);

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

  const openMore = () => {
    if (!task) return;
    moreRef.current?.measureInWindow((x, y, width, height) => {
      setMoreAnchor({ x, y, width, height });
      setMoreOpen(true);
    });
  };
  const closeMore = () => setMoreOpen(false);

  const openAssignee = () => {
    if (!canEditFields) return;
    setAssigneeError(null);
    setAssigneeOpen(true);
  };
  const chooseAssignee = async (name: string) => {
    if (!task || assigneeBusy || readOnly || archived) return;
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
    if (deleting || readOnly) { setDeleteAsk(false); return; }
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
    const updated = await applyPatch(stageMovePatch(move));
    toast.show(boardMoveResultMessage(workflow, move.status, updated?.status));
  };

  const confirmHeartbeatReclaim = async () => {
    if (!task || !reclaimCurrent || heartbeatReclaimBusyRef.current) return;
    setReclaimRun(null);
    heartbeatReclaimBusyRef.current = true;
    setHeartbeatReclaimBusy(true);
    setActionError(null);
    try {
      await api.reclaimTask(task.id);
      toast.show('実行権を回収しました');
      await load();
    } catch (e) {
      handleWriteError(e);
      setActionError(describeKanbanFailure(e, workflow));
    } finally {
      heartbeatReclaimBusyRef.current = false;
      setHeartbeatReclaimBusy(false);
    }
  };

  const replyAvailable = !!task && canWrite && task.status === 'blocked' && canCommentAndRequeue(task.status, workflow);
  const moveAvailable = !!task && canChangeStatus;
  const showDock = !!task && canWrite && keyboard === 0 && (replyAvailable || moveAvailable);
  const blockedReason = task?.status === 'blocked'
    ? (taskBlockedReason(task, detail?.events) ?? '理由は書かれていません。')
    : null;

  // Revoked writes / a move past blocked close the write sheets instead of
  // leaving a submit path that could act on stale state.
  useEffect(() => {
    if (!replyAvailable) setReplyOpen(false);
    if (!canEditFields) setAssigneeOpen(false);
    if (!canWrite) setDeleteAsk(false);
  }, [replyAvailable, canEditFields, canWrite]);

  let body: React.ReactNode;
  if (task) {
    const text = (task.body ?? '').trim();
    const blocked = task.status === 'blocked' ? blockedReason : null;
    const scheduledMs = taskScheduledUntilMs(task, detail?.events);
    const showScheduledRow = task.status === 'scheduled';
    const scheduledText = scheduledMs !== null ? formatTaskTime(Math.floor(scheduledMs / 1000)) : '';
    const stageNote = showScheduledRow
      ? (scheduledText ? `${scheduledText} に始まります` : '予定日時が未設定です')
      : undefined;
    const createdText = task.created_at ? formatTaskTime(task.created_at) : '';
    const startedText = task.started_at ? formatTaskTime(task.started_at) : '';
    const completedText = task.completed_at ? formatTaskTime(task.completed_at) : '';
    const metaFacts = [
      createdText ? `作成 ${createdText}` : '',
      startedText ? `開始 ${startedText}` : '',
      completedText ? `完了 ${completedText}` : '',
    ].filter(Boolean).join('・');
    const diagnosticsCount = task.diagnostics?.length ?? 0;
    const eventCount = detail?.events?.length ?? 0;
    const runCount = detail?.runs?.length ?? 0;
    const modelValue = (task.model_override ?? '').trim() || '担当のまま';
    const providerValue = (task.provider_override ?? '').trim();
    const effortValue = reasoningEffortLabel(task.reasoning_effort);
    const modelSubtitle = [
      `思考の深さ: ${effortValue}`,
      providerValue ? `プロバイダー: ${providerValue}` : '',
    ].filter(Boolean).join('・');
    const workspaceValue = workspaceKindLabel(task.workspace_kind);
    const hasNotices = !!conflict || !!actionError || (!!error && state === 'ready') || (readOnly && connected);

    body = (
      <ScrollView ref={scrollRef} automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: showDock ? 0 : 24 + insets.bottom }}>
        <View style={{ paddingHorizontal: 22, paddingBottom: 18 }}>
          <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 27, lineHeight: 35, letterSpacing: -0.4, color: theme.fg }}>
            {task.title}
          </Text>
        </View>

        <View
          style={{ flexGrow: 1, borderTopLeftRadius: 34, borderTopRightRadius: 34, backgroundColor: theme.surface, paddingHorizontal: 20, paddingTop: 24, paddingBottom: 24 }}>
          {hasNotices ? (
            <View style={{ gap: 8, marginBottom: 12 }}>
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
            </View>
          ) : null}

          <StageBanner stage={task.status} workflow={workflow} assignee={task.assignee} note={stageNote} />

          {blocked ? (
            <Text selectable style={{ marginTop: 14, ...fontStyle('700'), fontSize: 19, lineHeight: 31, color: theme.fg }}>
              {blocked}
            </Text>
          ) : null}

          {task.status === 'running' && (activeWorker || (!!task.progress && task.progress.total > 0)) ? (
            <View style={{ marginTop: 12 }}>
              <TaskLiveWorkerCard
                worker={activeWorker}
                assignee={task.assignee}
                progress={task.progress ?? null}
                readOnly={readOnly}
                reclaimBusy={heartbeatReclaimBusy}
                onReclaim={activeWorker ? () => setReclaimRun(activeWorker.run_id) : undefined}
              />
            </View>
          ) : null}

          <SectionHeading
            title="説明"
            action={canWrite ? '編集' : undefined}
            actionIcon="pencil"
            onAction={canWrite ? openEdit : undefined}
          />
          <View style={{ paddingTop: 4, paddingHorizontal: 2 }}>
            {text ? (
              <Markdown text={text} variant="document" base={{ fontSize: 16, lineHeight: 27 }} />
            ) : (
              <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>説明はありません。</Text>
            )}
          </View>

          <View style={{ marginTop: 18 }}>
            <PersonRow first label="担当" name={task.assignee} onPress={canEditFields ? openAssignee : undefined} />
            <PaperRow title="優先度" icon="arrow-up" value={String(task.priority)}
              onPress={canEditFields ? openPriority : undefined} />
            <PaperRow title="モデル" icon="brain" value={modelValue}
              subtitle={modelSubtitle}
              onPress={canEditFields ? openOverrides : undefined} />
            {task.tenant ? <PaperRow title="テナント" icon="folder" value={task.tenant} /> : null}
            <PaperRow title="作業場所" icon="folder" value={workspaceValue}
              subtitle={task.workspace_path ?? undefined} />
            {showScheduledRow ? (
              <PaperRow title="予定日時" icon="calendar" value={scheduledText || '未設定'} />
            ) : null}
          </View>
          {metaFacts ? (
            <Text style={{ paddingHorizontal: 2, marginTop: 10, ...fontStyle('400'), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
              {metaFacts}
            </Text>
          ) : null}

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

          <View>
            <FoldSection first title="実行履歴" summary={`${runCount} 件`}>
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
            </FoldSection>
            <TaskWorkerLog
              taskId={task.id}
              taskStatus={task.status}
              api={api}
              workflow={workflow}
              connected={connected}
              onToast={toast.show}
            />
            <FoldSection title="診断" summary={diagnosticsCount > 0 ? `${diagnosticsCount} 件` : '問題なし'}>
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
            </FoldSection>
            {!readOnly ? (
              <FoldSection title="規模の見積もり" summary="補助モデル">
                <TaskEstimate taskId={task.id} title={task.title} body={task.body} readOnly={readOnly} api={api} />
              </FoldSection>
            ) : null}
            <FoldSection title="完了通知">
              <TaskNotifications taskId={task.id} api={api} readOnly={readOnly} onToast={toast.show} />
            </FoldSection>
            {!readOnly ? (
              <FoldSection title="実行操作">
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
              </FoldSection>
            ) : null}
            <FoldSection title="アクティビティ" summary={`${eventCount} 件`}>
              <TaskActivity taskId={task.id} events={detail?.events ?? []} />
            </FoldSection>
          </View>
        </View>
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
      <ScreenHeader
        title="タスク"
        left={<HeaderBack label="タスクに戻る" onPress={() => navigation.goBack()} />}
        right={task ? (
          <View ref={moreRef} collapsable={false}>
            <HeaderCircleButton
              icon="ellipsis"
              label="このタスクの操作"
              accessibilityState={{ expanded: moreOpen }}
              onPress={openMore}
            />
          </View>
        ) : undefined}
      />

      <FloatingPopover
        visible={moreOpen && !!task}
        onClose={closeMore}
        anchor={moreAnchor ?? undefined}
        align="right"
        width={272}
        accessibilityLabel="このタスクの操作"
      >
        <View style={{ padding: 6 }}>
          {task ? (
            <>
              <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8, gap: 2 }}>
                <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>
                  {task.title}
                </Text>
                <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                  {`ID ${task.id}`}
                </Text>
              </View>
              <View style={{ height: 1, marginHorizontal: 12, marginBottom: 4, backgroundColor: theme.line }} />
              <TaskMenuRow icon="copy" label="タイトルをコピー"
                onPress={() => { closeMore(); void copyText(task.title, 'タイトルをコピーしました'); }} />
              <TaskMenuRow icon="copy" label="タスク ID をコピー"
                onPress={() => { closeMore(); void copyText(task.id, 'タスク ID をコピーしました'); }} />
              {canWrite ? (
                <View style={{ height: 1, marginHorizontal: 12, marginVertical: 4, backgroundColor: theme.line }} />
              ) : null}
              {canWrite && !archived && canMove(workflow, task.status, archiveStage) ? (
                <TaskMenuRow icon="archive" label="アーカイブ" disabled={archiving || deleting}
                  onPress={() => { closeMore(); void archiveTask(); }} />
              ) : null}
              {canWrite && archived && restoreTargets.length > 0 ? (
                <TaskMenuRow icon="refresh-cw" label="アーカイブから戻す" disabled={archiving || deleting}
                  onPress={() => { closeMore(); setMoveOpen(true); }} />
              ) : null}
              {canWrite && archived && restoreTargets.length === 0 ? (
                <TaskMenuRow icon="refresh-cw" label="アーカイブから戻す" disabled
                  subtitle="このワークフローでは戻せません" />
              ) : null}
              {canWrite ? (
                <TaskMenuRow icon="trash-2" label="削除" danger disabled={archiving || deleting}
                  onPress={() => { closeMore(); setDeleteAsk(true); }} />
              ) : null}
            </>
          ) : null}
        </View>
      </FloatingPopover>

      {showDock && task ? (
        <BottomActionBar>
          <View style={{
            height: TAB_ROW, borderRadius: TAB_ROW / 2,
            backgroundColor: theme.inv, boxShadow: theme.elev2, padding: 6, flexDirection: 'row', gap: 6,
            alignItems: 'center',
          }}>
            {replyAvailable && moveAvailable ? (
              <Tap accessibilityRole="button" accessibilityLabel={archived ? 'アーカイブから戻す' : '移動'}
                onPress={() => setMoveOpen(true)}
                style={{ height: 56, paddingHorizontal: 20, borderRadius: 28, backgroundColor: theme.dockActive, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.invfg }}>{archived ? '戻す' : '移動'}</Text>
              </Tap>
            ) : null}
            {replyAvailable || moveAvailable ? (
              <Tap accessibilityRole="button" accessibilityLabel={replyAvailable ? '返信' : archived ? 'アーカイブから戻す' : '移動'}
                onPress={replyAvailable ? () => setReplyOpen(true) : () => setMoveOpen(true)}
                style={{ flex: 1, height: 56, borderRadius: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <AppIcon name={replyAvailable ? 'message-circle' : archived ? 'refresh-cw' : 'arrow-left-right'} size={20} strokeWidth={2.2} color={theme.invfg} />
                <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.invfg }}>
                  {replyAvailable ? '返信' : archived ? '戻す' : '移動'}
                </Text>
              </Tap>
            ) : null}
          </View>
        </BottomActionBar>
      ) : null}

      <StageMoveSheet visible={moveOpen && canWrite} task={task} workflow={workflow}
        onClose={() => setMoveOpen(false)} onMove={handleMove} />

      <TaskReplySheet
        visible={replyOpen && replyAvailable}
        task={task}
        workflow={workflow}
        readOnly={readOnly}
        api={api}
        blockedReason={blockedReason}
        onClose={() => setReplyOpen(false)}
        onChanged={refreshDetail}
        onWriteError={handleWriteError}
        onToast={toast.show}
      />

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
            onPress={() => void saveEdit()} style={{ flex: 1, height: 48, borderRadius: 24 }} />
        </View>
      </KeyboardSheet>

      <BottomSheet visible={assigneeOpen && canEditFields} onClose={() => { if (!assigneeBusy) setAssigneeOpen(false); }} title="担当を変更">
        <ScrollView style={{ maxHeight: sheetScrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 10, paddingTop: 4, paddingBottom: 8 }}>
            {assigneeError ? <Notice tone="error" text={assigneeError} /> : null}
            {assigneeBusy ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 }}>
                <Spinner size={14} />
                <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>変更しています…</Text>
              </View>
            ) : null}
            <TaskCrewPicker
              profiles={crewProfiles}
              value={(task?.assignee ?? '').trim()}
              onChange={(name) => void chooseAssignee(name)}
              label="担当"
              disabled={assigneeBusy}
            />
            <Note icon="info">担当を外すと、開始待ちでは既定の担当が割り当てられる場合があります。</Note>
          </View>
        </ScrollView>
      </BottomSheet>

      <BottomSheet visible={priorityOpen} onClose={() => { if (!priorityBusy) setPriorityOpen(false); }} title="優先度">
        <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
          <PriorityStepper value={priorityValue} onChange={setPriorityValue} />
          {priorityError ? <Notice tone="error" text={priorityError} /> : null}
        </View>
        <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="キャンセル" disabled={priorityBusy} onPress={() => setPriorityOpen(false)} />
          <PrimaryButton label={priorityBusy ? '保存中…' : '保存'} busy={priorityBusy}
            disabled={priorityBusy || priorityValue === (task?.priority ?? 0)} onPress={() => void savePriority()}
            style={{ flex: 1, height: 48, borderRadius: 24 }} />
        </View>
      </BottomSheet>

      <BottomSheet visible={overrideOpen} onClose={closeOverrides} title="このタスクのモデル">
        <ScrollView style={{ maxHeight: sheetScrollMax }} showsVerticalScrollIndicator={false}>
          <View style={{ gap: 10, paddingTop: 4, paddingBottom: 8 }}>
            <SectionTitle>プロバイダー</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 2 }}>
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
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 2 }}>
              <OptionChip label="担当のまま" on={ovDraft.model === ''}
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
            <SectionTitle>思考の深さ</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 2 }}>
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
            onPress={() => void saveOverrides()} style={{ flex: 1, height: 48, borderRadius: 24 }} />
        </View>
      </BottomSheet>

      <ConfirmDialog
        visible={reclaimCurrent}
        title="実行権を回収しますか？"
        body="実行中のワーカーを停止し、タスクをキューに戻します。"
        confirmLabel="回収する"
        confirmIcon="refresh-cw"
        onCancel={() => { if (!heartbeatReclaimBusyRef.current) setReclaimRun(null); }}
        onConfirm={() => void confirmHeartbeatReclaim()}
      />

      <ConfirmDialog
        visible={deleteAsk && canWrite}
        title="タスクを削除しますか？"
        body={'コメント、添付、実行履歴も削除されます。\n元に戻せません。'}
        confirmLabel="削除する"
        confirmIcon="trash-2"
        onCancel={() => setDeleteAsk(false)}
        onConfirm={() => void confirmDelete()}
      />

      {toast.node}
    </View>
  );
}

function TaskMenuRow({ icon, label, onPress, danger = false, disabled = false, subtitle }: {
  icon: React.ComponentProps<typeof AppIcon>['name']; label: string; onPress?: () => void;
  danger?: boolean; disabled?: boolean; subtitle?: string;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow
      disabled={disabled || !onPress}
      accessibilityLabel={subtitle ? `${label}、${subtitle}` : label}
      onPress={onPress}
      style={{
        minHeight: 48, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6,
        flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.5 : 1,
      }}
    >
      <AppIcon name={icon} size={20} strokeWidth={2} color={danger ? theme.red : theme.fg2} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: danger ? theme.red : theme.fg }}>{label}</Text>
        {subtitle ? (
          <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{subtitle}</Text>
        ) : null}
      </View>
    </PressableRow>
  );
}
