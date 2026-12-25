// New Task as its own MockPage (design/mock/js/board.js PAGES.cardnew, pages.css paper slab):
// title + description, the board's real crew faces in a horizontal CrewPicker (auto / unassigned kept),
// destination PillRow, stage-specific inputs, and a collapsible 詳細設定 with priority, model / thinking,
// the selected assignee's real skills, workspace, goal mode, runtime, tenant, parents and the estimate.
// The bottom fixed 追加 action sends one idempotent POST /tasks; a failed follow-up PATCH keeps the created
// card and offers retry. Title/body edits invalidate any shown or in-flight estimate. All data comes from
// useKanban({ board, profile, assignee: '' }) so the board's persisted filters stay untouched.
import { usePreventRemove } from '@react-navigation/native';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import {
  AppIcon, CrewPicker, EmptyState, FieldNote, MockPage, PillButton, PillRow, PressableRow, PrimaryButton,
  SegmentedControl, Spinner, SwitchRow, type PageAction,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import type { KanbanCreateResult } from '../../hermes/kanban/kanban-api';
import type { KanbanTaskEstimate } from '../../hermes/kanban/types';
import { stageHelp, stageLabel } from '../../hermes/kanban/workflow';
import type { ProfilesDescribeResult } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { Note, Notice } from '../connectors/parts';
import {
  REASONING_EFFORT_OPTIONS, autoAssigneeName, createIdempotencyKey, createPayloadSignature, createStages,
  defaultCreateStage, describeKanbanFailure, isValidCreateStage, retryIdempotencyKey,
} from './kanban-logic';
import { assigneeProfileNames, estimateFailureMessage, formatEstimateSummary } from './kanban-phase3-logic';
import {
  WORKSPACE_KINDS, WORKSPACE_LABELS, buildNewTaskInput, newTaskGate, normalizeWorkspaceKind,
  skillsFromDescribe, toggleSkillName, type NewTaskDraft, type NewTaskField, type WorkspaceKind,
} from './new-task-screen-logic';
import { KanbanLoading, OptionChip, PriorityStepper, ScheduleInput, WarnCallout, useAgentName } from './parts';
import { useCrewProfiles } from './use-crew-profiles';
import { useKanban } from './use-kanban';

type FieldError = { field: NewTaskField; message: string };
type SkillState = {
  assignee: string;
  status: 'idle' | 'loading' | 'ready' | 'error';
  skills: string[];
  error: string | null;
};

function FieldLabel({ children }: { children: string }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ marginTop: 20, marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
      {children}
    </Text>
  );
}

function SubLabel({ children }: { children: string }) {
  const { theme } = useTheme();
  return (
    <Text style={{ marginTop: 10, marginBottom: 2, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
      {children}
    </Text>
  );
}

/** The mock .fld1 / .fi field: label above a 52 dp wash box (or a multiline box) with an ink focus ring. */
function PageField({
  label, value, onChangeText, placeholder, multiline, minHeight, mono, keyboardType, error, editable = true,
  autoFocus, autoCapitalize, autoCorrect, accessibilityLabel,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  minHeight?: number;
  mono?: boolean;
  keyboardType?: KeyboardTypeOptions;
  error?: boolean;
  editable?: boolean;
  autoFocus?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const boxHeight = multiline ? minHeight ?? 96 : 52;
  const ring = error ? `0 0 0 2px ${theme.warn}` : focused && editable ? `0 0 0 2.5px ${theme.inv}` : undefined;
  return (
    <View style={{ marginTop: 14 }}>
      <Text style={{ marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{label}</Text>
      <View
        style={{
          minHeight: boxHeight,
          maxHeight: multiline ? 220 : undefined,
          paddingHorizontal: 16,
          paddingVertical: multiline ? 13 : 12,
          borderRadius: 18,
          backgroundColor: theme.fill,
          boxShadow: ring,
          opacity: editable ? 1 : 0.5,
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          editable={editable}
          multiline={multiline}
          autoFocus={autoFocus}
          accessibilityLabel={accessibilityLabel ?? label}
          placeholder={placeholder}
          placeholderTextColor={theme.fg2}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize ?? (mono ? 'none' : undefined)}
          autoCorrect={autoCorrect ?? (mono ? false : undefined)}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          style={{
            ...fontStyle('400', mono),
            fontSize: mono ? 15 : 16,
            lineHeight: multiline ? 26 : 24,
            minHeight: multiline ? Math.max(28, boxHeight - 26) : 28,
            maxHeight: multiline ? 188 : undefined,
            padding: 0,
            color: theme.fg,
            textAlignVertical: multiline ? 'top' : 'center',
          }}
        />
      </View>
    </View>
  );
}

/** Controlled mock .fold.big; children stay mounted while collapsed so drafts and in-flight work survive. */
function AdvancedFold({ open, onToggle, children }: {
  open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
      <PressableRow
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel="詳細設定"
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>詳細設定</Text>
        <View style={{ opacity: 0.6 }}>
          <AppIcon name={open ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.4} color={theme.fg2} />
        </View>
      </PressableRow>
      <View
        pointerEvents={open ? 'auto' : 'none'}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        style={{ display: open ? 'flex' : 'none', paddingBottom: 18 }}
      >
        {children}
      </View>
    </View>
  );
}

export function NewTaskScreen({ navigation, route }: RootScreenProps<'NewTask'>) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const params = route.params;
  const board = (params.board ?? '').trim();
  const initialStage = params.initialStage;
  const kanban = useKanban({ board, profile: params.profile, assignee: '' });
  const {
    connected, state, boardSlug, board: boardData, boardMeta, workflow, profiles, assignees, orchestration,
    modelOptions, modelOptionsLoading, modelOptionsError, error: loadError, readOnly,
    createTask, retryCreate, loadModelOptions, reload, api,
  } = kanban;
  const nameOf = useAgentName();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [stageChoice, setStageChoice] = useState<string | null>(null);
  const [autoAssign, setAutoAssign] = useState(true);
  const [assignee, setAssignee] = useState('');
  const [priority, setPriority] = useState(0);
  const [scheduledText, setScheduledText] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [completionNote, setCompletionNote] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [parents, setParents] = useState<string[]>([]);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [workspaceChoice, setWorkspaceChoice] = useState<WorkspaceKind | null>(null);
  const [workspacePath, setWorkspacePath] = useState('');
  const [modelOverride, setModelOverride] = useState('');
  const [providerOverride, setProviderOverride] = useState('');
  const [reasoningEffort, setReasoningEffort] = useState('');
  const [goalMode, setGoalMode] = useState(false);
  const [goalMaxTurns, setGoalMaxTurns] = useState('');
  const [maxRuntime, setMaxRuntime] = useState('');
  const [tenant, setTenant] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [pending, setPending] = useState<KanbanCreateResult | null>(null);
  const [completed, setCompleted] = useState<string | null>(null);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [estimate, setEstimate] = useState<KanbanTaskEstimate | null>(null);
  const [estimateBusy, setEstimateBusy] = useState(false);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [skillRetry, setSkillRetry] = useState(0);
  const [skillState, setSkillState] = useState<SkillState>({ assignee: '', status: 'idle', skills: [], error: null });

  const aliveRef = useRef(true);
  const estimateSeqRef = useRef(0);
  const estimateBusyRef = useRef(false);
  const idKeyRef = useRef('');
  const failedPayloadRef = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const retryingRef = useRef(false);
  const skillSeqRef = useRef(0);
  const prevSkillAssigneeRef = useRef<string | null>(null);
  const loadOptionsRef = useRef(loadModelOptions);
  loadOptionsRef.current = loadModelOptions;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      estimateSeqRef.current++;
      skillSeqRef.current++;
    };
  }, []);

  const agentNames = useMemo(() => assigneeProfileNames(profiles, assignees), [profiles, assignees]);
  const crewProfiles = useCrewProfiles(agentNames);
  const defaultAgent = autoAssigneeName(orchestration, profiles);
  const effectiveAssignee = autoAssign ? defaultAgent : assignee.trim();
  const skillAssignee = effectiveAssignee.trim();
  const orchestrationDefault = (orchestration?.default_assignee ?? '').trim()
    || (orchestration?.resolved_default_assignee ?? '').trim();
  const stages = useMemo(() => {
    const list = createStages(workflow);
    return list.length ? list : ['triage', 'todo'];
  }, [workflow]);
  const defaultStage = defaultCreateStage(workflow, initialStage);
  const stage = stageChoice && isValidCreateStage(workflow, stageChoice) ? stageChoice : defaultStage;
  const defaultWorkspaceKind = normalizeWorkspaceKind(boardMeta?.default_workspace_kind);
  const workspaceKind = workspaceChoice ?? defaultWorkspaceKind;
  const boardTasks = useMemo(() => boardData?.columns.flatMap((column) => column.tasks) ?? [], [boardData]);
  const parentOptions = useMemo(() => boardTasks.filter((task) => task.status !== 'archived'), [boardTasks]);
  const modelChoices = useMemo(() => {
    const providers = modelOptions ?? [];
    const list = providerOverride ? providers.filter((provider) => provider.slug === providerOverride) : providers;
    return list.flatMap((provider) => provider.models.map((model) => ({
      key: `${provider.slug}:${model}`, label: model, model, provider: provider.slug,
    })));
  }, [modelOptions, providerOverride]);
  const selectedModelKey = modelOverride ? (modelChoices.find((choice) => choice.model === modelOverride)?.key ?? '') : '';
  const stageItems = useMemo(
    () => stages.map((key) => ({ value: key, label: stageLabel(key, workflow) })),
    [stages, workflow],
  );
  const providerItems = useMemo(
    () => [{ value: '', label: '継承' }, ...(modelOptions ?? []).map((provider) => ({ value: provider.slug, label: provider.label }))],
    [modelOptions],
  );
  const modelItems = useMemo(
    () => [{ value: '', label: '継承' }, ...modelChoices.map((choice) => ({ value: choice.key, label: choice.label }))],
    [modelChoices],
  );
  const reasoningItems = useMemo(
    () => [{ value: '', label: '継承' }, ...REASONING_EFFORT_OPTIONS.map((option) => ({ value: option.value, label: option.label }))],
    [],
  );
  const gate = newTaskGate({
    connected,
    state,
    boardInput: board,
    boardSlug,
    hasBoard: !!boardData,
    apiBoard: api?.board?.() ?? '',
    readOnly,
  });

  // Load the model list once the board gate opens (cached by useKanban); retry is explicit.
  useEffect(() => {
    if (gate !== 'ready' && gate !== 'read-only') return;
    void loadOptionsRef.current();
  }, [gate]);

  // Editing the title or description invalidates any shown/in-flight estimate.
  useEffect(() => {
    estimateSeqRef.current++;
    estimateBusyRef.current = false;
    setEstimate(null);
    setEstimateBusy(false);
    setEstimateError(null);
  }, [title, brief]);

  // Skills belong to the assignee; switching assignee drops the old assignee's picks.
  useEffect(() => {
    if (prevSkillAssigneeRef.current === null) {
      prevSkillAssigneeRef.current = skillAssignee;
      return;
    }
    if (prevSkillAssigneeRef.current === skillAssignee) return;
    prevSkillAssigneeRef.current = skillAssignee;
    setSelectedSkills([]);
  }, [skillAssignee]);

  // Read the selected assignee's real skill list via profiles.describe (no invented skills).
  useEffect(() => {
    const seq = ++skillSeqRef.current;
    if (!skillAssignee || (gate !== 'ready' && gate !== 'read-only')) {
      setSkillState({ assignee: skillAssignee, status: 'idle', skills: [], error: null });
      return;
    }
    setSkillState({ assignee: skillAssignee, status: 'loading', skills: [], error: null });
    let cancelled = false;
    void (async () => {
      try {
        const described = await client.readRpc<ProfilesDescribeResult>('profiles.describe', { name: skillAssignee });
        if (cancelled || seq !== skillSeqRef.current) return;
        setSkillState({ assignee: skillAssignee, status: 'ready', skills: skillsFromDescribe(described), error: null });
      } catch (e) {
        if (cancelled || seq !== skillSeqRef.current) return;
        const message = e instanceof Error ? e.message.trim() : '';
        setSkillState({
          assignee: skillAssignee, status: 'error', skills: [],
          error: message || 'スキルを読み込めませんでした',
        });
      }
    })();
    return () => { cancelled = true; };
  }, [skillAssignee, gate, skillRetry, client]);

  const activeSkills = skillState.assignee === skillAssignee ? skillState : null;
  const readOnlyView = gate === 'read-only';
  const formVisible = gate === 'ready' || readOnlyView;
  const canSubmit = completed === null && gate === 'ready' && title.trim().length > 0 && !busy && !pending;

  const scrollTop = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  // Never pop a different screen when this page has lost focus or unmounted.
  const leave = () => {
    if (!aliveRef.current) return;
    if (typeof navigation.isFocused === 'function' && !navigation.isFocused()) return;
    navigation.goBack();
  };

  // Block Android Back and swipe dismissal until the idempotent write settles.
  usePreventRemove(busy || retrying, () => {});
  useEffect(() => {
    if (completed === '' && !busy && !retrying && navigation.isFocused()) navigation.goBack();
  }, [busy, retrying, completed, navigation]);

  const close = () => {
    if (busy || retrying || sendingRef.current || retryingRef.current) return;
    leave();
  };

  const chooseAssignee = (name: string) => {
    setAutoAssign(false);
    setAssignee(name);
  };

  const chooseUnassigned = () => {
    setAutoAssign(false);
    setAssignee('');
  };

  const chooseProvider = (slug: string) => {
    setProviderOverride(slug);
    if (slug) {
      const provider = modelOptions?.find((row) => row.slug === slug);
      if (modelOverride && !provider?.models.includes(modelOverride)) setModelOverride('');
    }
    if (fieldError?.field === 'model') setFieldError(null);
  };

  const chooseModel = (key: string) => {
    if (!key) {
      setModelOverride('');
      setProviderOverride('');
    } else {
      const picked = modelChoices.find((choice) => choice.key === key);
      if (picked) {
        setModelOverride(picked.model);
        setProviderOverride(picked.provider);
      }
    }
    if (fieldError?.field === 'model') setFieldError(null);
  };

  const toggleParent = (id: string) => {
    setParents((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const toggleSkill = (name: string) => {
    setSelectedSkills((prev) => toggleSkillName(prev, name));
  };

  const runEstimate = async () => {
    const text = title.trim();
    if (!text || readOnly || gate !== 'ready' || estimateBusyRef.current) return;
    const seq = ++estimateSeqRef.current;
    estimateBusyRef.current = true;
    setEstimateBusy(true);
    setEstimateError(null);
    try {
      const result = await api.estimateNewTask(text, brief.trim());
      if (seq !== estimateSeqRef.current) return;
      if (result.ok) {
        setEstimate(result);
        setEstimateError(null);
      } else {
        setEstimate(null);
        setEstimateError(estimateFailureMessage(result));
      }
    } catch (e) {
      if (seq !== estimateSeqRef.current) return;
      setEstimate(null);
      setEstimateError(describeKanbanFailure(e, workflow));
    } finally {
      if (seq === estimateSeqRef.current) {
        estimateBusyRef.current = false;
        setEstimateBusy(false);
      }
    }
  };

  const submit = async () => {
    if (!canSubmit || pending || sendingRef.current) return;
    setError(null);
    setFieldError(null);
    const draft: NewTaskDraft = {
      title, brief, stage, autoAssign, assignee, priority, scheduledText, blockReason, completionNote,
      parents, skills: selectedSkills, workspaceKind, workspacePath, modelOverride, providerOverride,
      reasoningEffort, goalMode, goalMaxTurns, maxRuntime, tenant,
    };
    const built = buildNewTaskInput(draft, { workflow, defaultAssignee: defaultAgent, nowMs: Date.now() });
    if (!built.ok) {
      if (built.kind === 'title') {
        setError(built.message);
        scrollTop();
        return;
      }
      setFieldError({ field: built.field, message: built.message });
      if (built.openAdvanced) setAdvanced(true);
      return;
    }
    const input = built.input;
    // Unchanged resubmit after an uncertain POST keeps the key (lost-response
    // dedupe); editing any field rotates it so a changed task is created.
    const signature = createPayloadSignature(input);
    if (!idKeyRef.current) idKeyRef.current = createIdempotencyKey();
    idKeyRef.current = retryIdempotencyKey(idKeyRef.current, failedPayloadRef.current, signature);
    input.idempotencyKey = idKeyRef.current;

    sendingRef.current = true;
    setBusy(true);
    try {
      const result = await createTask(input);
      if (!aliveRef.current) return;
      failedPayloadRef.current = null;
      if (result.error) {
        setPending(result);
        setPendingError(describeKanbanFailure(result.error, workflow));
        return;
      }
      setCompleted(result.warning ?? '');
    } catch (e) {
      if (!aliveRef.current) return;
      failedPayloadRef.current = signature;
      setError(describeKanbanFailure(e, workflow));
      scrollTop();
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const retry = async () => {
    if (gate !== 'ready' || !pending?.retry || retryingRef.current || completed !== null) return;
    retryingRef.current = true;
    setRetrying(true);
    setPendingError(null);
    try {
      await retryCreate(pending);
      if (!aliveRef.current) return;
      setCompleted('');
    } catch (e) {
      if (!aliveRef.current) return;
      setPendingError(describeKanbanFailure(e, workflow));
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  };

  const readyWarning = stage === 'ready' && effectiveAssignee
    ? <WarnCallout title="Ready に割り当てて作成します">{`「${nameOf(effectiveAssignee)}」がすぐに実行を始めます。`}</WarnCallout>
    : null;
  const readyUnassigned = stage === 'ready' && !effectiveAssignee
    ? (
      <WarnCallout title="Ready に担当なしで作成します">
        {orchestrationDefault
          ? `ディスパッチャが既定の担当「${nameOf(orchestrationDefault)}」を割り当てて実行します。`
          : '担当を割り当てるか、既定の担当を設定するまで実行されません。'}
      </WarnCallout>
    )
    : null;
  const todoPromotion = stage === 'todo'
    ? <Note icon="info">未完了の親タスクがなければ、ディスパッチャが Ready に移します。</Note>
    : null;
  const workspaceNote = workspaceKind === 'scratch' ? 'scratch は一時的な作業ディレクトリで実行します。'
    : boardMeta?.default_workdir ? `空欄にすると ${boardMeta.default_workdir} を継承します。`
      : '空欄にするとボードのプロジェクト既定に従います。';

  let content: React.ReactNode;
  if (completed !== null) {
    content = (
      <View style={{ gap: 12 }}>
        <Note icon="check">タスクを追加しました。</Note>
        {completed ? <Notice tone="info" text={completed} /> : null}
      </View>
    );
  } else if (!formVisible) {
    const loadText = loadError ? describeKanbanFailure(loadError, workflow) : null;
    if (gate === 'loading') {
      content = <KanbanLoading label="ボードを読み込んでいます" />;
    } else if (gate === 'offline') {
      content = (
        <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、タスクを作成できます。"
          style={{ paddingHorizontal: 4, paddingBottom: 32 }}>
          <PrimaryButton label="再接続" icon="refresh-cw" onPress={() => { void client.reconnect().catch(() => {}); }}
            style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else if (gate === 'unsupported') {
      content = (
        <EmptyState icon="cloud-off" title="このサーバーは Kanban に対応していません" body={loadText ?? undefined}
          style={{ paddingHorizontal: 4, paddingBottom: 32 }} />
      );
    } else if (gate === 'auth') {
      content = (
        <EmptyState icon="circle-alert" title="サインインが必要です" body={loadText ?? undefined}
          style={{ paddingHorizontal: 4, paddingBottom: 32 }}>
          <PrimaryButton label="再読み込み" icon="refresh-cw" onPress={() => { void reload(); }}
            style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else if (gate === 'error') {
      content = (
        <EmptyState icon="circle-alert" title="ボードを読み込めませんでした" body={loadText ?? undefined}
          style={{ paddingHorizontal: 4, paddingBottom: 32 }}>
          <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => { void reload(); }}
            style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else if (gate === 'board-missing') {
      content = (
        <EmptyState icon="clipboard-list" title="ボードが見つかりません"
          body="このボードは削除されたか、開けません。ボードに戻って選び直してください。"
          style={{ paddingHorizontal: 4, paddingBottom: 32 }}>
          <PrimaryButton label="戻る" icon="arrow-left" onPress={leave}
            style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else {
      content = <KanbanLoading label="ボードを読み込んでいます" />;
    }
  } else if (pending) {
    content = (
      <View style={{ gap: 10, paddingTop: 6 }}>
        <Notice tone="error" text={pendingError ?? '移動できませんでした'} />
        <Note icon="info">
          {`タスクは作成されました（ID: ${pending.created.id}）。現在のステータスは「${stageLabel(pending.created.status, workflow)}」です。担当や既定の担当がいれば、このままワーカーが実行することがあります。ボードには表示されています。移動だけ再試行できます。`}
        </Note>
        {pending.warning ? <Note icon="info">{pending.warning}</Note> : null}
      </View>
    );
  } else {
    content = (
      <>
        {readOnlyView ? (
          <View style={{ marginBottom: 12 }}>
            <Notice tone="info" text="読み取り専用のため、タスクは作成できません。" />
          </View>
        ) : null}
        {loadError ? (
          <View style={{ marginBottom: 12 }}>
            <Notice tone="error" text={describeKanbanFailure(loadError, workflow)} action="再読み込み"
              onAction={() => { void reload(); }} />
          </View>
        ) : null}
        {error ? <View style={{ marginBottom: 12 }}><Notice tone="error" text={error} /></View> : null}

        <PageField label="タイトル" value={title} onChangeText={setTitle} autoFocus
          placeholder="例: 入口の案内板を作る" error={!!error && !title.trim()} />
        <PageField label="説明（任意）" value={brief} onChangeText={setBrief} multiline minHeight={104}
          placeholder="作業内容を書くと、担当が理解しやすくなります" />

        <View style={{ marginTop: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>担当</Text>
          <OptionChip label="未割当" on={!autoAssign && assignee.trim() === ''} onPress={chooseUnassigned}
            accessibilityLabel="担当: 未割当" />
        </View>
        {crewProfiles.length ? (
          <CrewPicker profiles={crewProfiles} value={autoAssign ? '' : assignee} onChange={chooseAssignee} label="担当" />
        ) : <Note icon="info">担当できるエージェントが見つかりません。</Note>}
        <SwitchRow label="自動で割り当て" description={autoAssign ? `「${nameOf(defaultAgent)}」に割り当てます` : '担当を選んでください'}
          value={autoAssign} onValueChange={setAutoAssign} />

        <FieldLabel>追加先</FieldLabel>
        <PillRow label="作成先のステージ" options={stageItems} value={stage}
          onChange={(key) => { setStageChoice(key); setFieldError(null); }} />
        {stageHelp(stage) ? <View style={{ marginTop: 6 }}><Note icon="info">{stageHelp(stage)}</Note></View> : null}
        {readyWarning ? <View style={{ marginTop: 8 }}>{readyWarning}</View> : null}
        {readyUnassigned ? <View style={{ marginTop: 8 }}>{readyUnassigned}</View> : null}
        {todoPromotion ? <View style={{ marginTop: 8 }}>{todoPromotion}</View> : null}

        {stage === 'scheduled' ? (
          <View style={{ marginTop: 12, gap: 8 }}>
            <ScheduleInput value={scheduledText}
              onChangeText={(value) => { setScheduledText(value); if (fieldError?.field === 'schedule') setFieldError(null); }}
              error={fieldError?.field === 'schedule'} />
            {fieldError?.field === 'schedule' ? <FieldNote alert>{fieldError.message}</FieldNote> : null}
          </View>
        ) : null}

        {stage === 'blocked' ? (
          <PageField label="ブロックする理由（任意）" value={blockReason} onChangeText={setBlockReason}
            multiline minHeight={78} placeholder="何を確認してほしいか" />
        ) : null}

        {stage === 'done' ? (
          <View>
            <PageField label="完了メモ" value={completionNote}
              onChangeText={(value) => { setCompletionNote(value); if (fieldError?.field === 'done') setFieldError(null); }}
              multiline minHeight={78} placeholder="何をしたか・結果" error={fieldError?.field === 'done'} />
            <View style={{ marginTop: 6, gap: 6 }}>
              <Note icon="info">完了には結果または完了メモが必要です。</Note>
              {fieldError?.field === 'done' ? <FieldNote alert>{fieldError.message}</FieldNote> : null}
            </View>
          </View>
        ) : null}

        <AdvancedFold open={advanced} onToggle={() => setAdvanced((value) => !value)}>
          <FieldLabel>優先度</FieldLabel>
          <PriorityStepper value={priority} onChange={setPriority} />

          <FieldLabel>モデル</FieldLabel>
          {modelOptionsLoading && !modelOptions ? <Note icon="info">モデル一覧を読み込んでいます…</Note> : null}
          {modelOptionsError ? (
            <View style={{ marginBottom: 8 }}>
              <Notice tone="error" text={modelOptionsError} action="再読み込み"
                onAction={() => { void loadOptionsRef.current(); }} />
            </View>
          ) : null}
          {modelOptions ? (
            <>
              <SubLabel>プロバイダー</SubLabel>
              <PillRow label="プロバイダー" options={providerItems} value={providerOverride} onChange={chooseProvider} />
              <SubLabel>モデル</SubLabel>
              <PillRow label="モデル" options={modelItems} value={selectedModelKey} onChange={chooseModel} />
            </>
          ) : null}
          {fieldError?.field === 'model' ? <View style={{ marginTop: 6 }}><FieldNote alert>{fieldError.message}</FieldNote></View> : null}

          <FieldLabel>思考の深さ</FieldLabel>
          <PillRow label="思考の深さ" options={reasoningItems} value={reasoningEffort} onChange={setReasoningEffort} />
          <View style={{ marginTop: 8 }}>
            <Note icon="info">未設定なら担当プロファイルの設定を使います。「オフ」は思考なし（none）です。</Note>
          </View>

          <FieldLabel>使うスキル</FieldLabel>
          {!skillAssignee ? (
            <Note icon="info">担当を選ぶと、そのスキルから選べます。</Note>
          ) : !activeSkills || activeSkills.status === 'loading' ? (
            <Note icon="info">スキルを読み込んでいます…</Note>
          ) : activeSkills.status === 'error' ? (
            <Notice tone="error"
              text={`スキルを読み込めませんでした${activeSkills.error ? `: ${activeSkills.error}` : ''}`}
              action="再読み込み" onAction={() => setSkillRetry((value) => value + 1)} />
          ) : activeSkills.skills.length ? (
            <View>
              {activeSkills.skills.map((skill) => (
                <SwitchRow key={skill} label={skill} value={selectedSkills.includes(skill)}
                  onValueChange={() => toggleSkill(skill)} />
              ))}
            </View>
          ) : <Note icon="info">この担当には使えるスキルがありません。</Note>}

          <FieldLabel>作業場所</FieldLabel>
          <SegmentedControl
            options={WORKSPACE_KINDS.map((value) => ({ value, label: WORKSPACE_LABELS[value] }))}
            value={workspaceKind}
            onChange={setWorkspaceChoice}
            label="ワークスペースの種類"
            track="seg"
            stretch
            compact
          />
          {workspaceKind !== 'scratch' ? (
            <PageField label="ワークスペースのパス（任意）" value={workspacePath} onChangeText={setWorkspacePath}
              placeholder={boardMeta?.default_workdir || 'ボードの既定を継承'} mono autoCapitalize="none" autoCorrect={false} />
          ) : null}
          <View style={{ marginTop: 8 }}>
            <Note icon="info">{workspaceNote}</Note>
          </View>

          <SwitchRow label="ゴールモード" description="ジャッジが完了と認めるまでワーカーが繰り返します"
            value={goalMode} onValueChange={setGoalMode} />
          {goalMode ? (
            <>
              <PageField label="最大ターン数（任意）" value={goalMaxTurns}
                onChangeText={(value) => { setGoalMaxTurns(value); if (fieldError?.field === 'turns') setFieldError(null); }}
                placeholder="自動" keyboardType="number-pad" error={fieldError?.field === 'turns'} />
              {fieldError?.field === 'turns' ? <View style={{ marginTop: 6 }}><FieldNote alert>{fieldError.message}</FieldNote></View> : null}
            </>
          ) : null}
          <PageField label="最大実行時間（秒・任意）" value={maxRuntime}
            onChangeText={(value) => { setMaxRuntime(value); if (fieldError?.field === 'runtime') setFieldError(null); }}
            placeholder="既定" keyboardType="number-pad" error={fieldError?.field === 'runtime'} />
          {fieldError?.field === 'runtime' ? <View style={{ marginTop: 6 }}><FieldNote alert>{fieldError.message}</FieldNote></View> : null}
          <PageField label="テナント（任意）" value={tenant} onChangeText={setTenant} placeholder="例: 図書館" />

          <FieldLabel>先行タスク</FieldLabel>
          {parentOptions.length ? (
            <View>
              {parentOptions.map((task, index) => {
                const on = parents.includes(task.id);
                return (
                  <PressableRow key={task.id} haptic="selection" accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                    accessibilityLabel={`${task.title}、${stageLabel(task.status, workflow)}`}
                    onPress={() => toggleParent(task.id)}
                    style={{
                      minHeight: 48, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10,
                      borderTopWidth: index > 0 ? 1 : 0, borderTopColor: theme.line,
                    }}>
                    <View style={{
                      width: 22, height: 22, borderRadius: 7, borderWidth: 2, borderColor: on ? theme.inv : theme.fg2,
                      backgroundColor: on ? theme.inv : 'transparent', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {on ? <AppIcon name="check" size={14} strokeWidth={3} color={theme.invfg} /> : null}
                    </View>
                    <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{task.title}</Text>
                    <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{stageLabel(task.status, workflow)}</Text>
                  </PressableRow>
                );
              })}
            </View>
          ) : (
            <Text style={{ paddingHorizontal: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
              このボードにはほかのタスクがありません。
            </Text>
          )}

          {!readOnly ? (
            <>
              <FieldLabel>規模の見積もり</FieldLabel>
              {estimate?.ok ? (
                <View style={{ borderRadius: 18, backgroundColor: theme.fill, paddingHorizontal: 14, paddingVertical: 12, gap: 4, marginBottom: 8 }}>
                  <Text selectable style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 23, color: theme.fg }}>
                    {formatEstimateSummary(estimate) || '概算'}
                  </Text>
                  {estimate.rationale ? (
                    <Text selectable style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: theme.fg2 }}>
                      {estimate.rationale}
                    </Text>
                  ) : null}
                  <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                    補助モデルによる概算（目安であり、請求ではありません）。
                  </Text>
                </View>
              ) : null}
              {estimateError ? (
                <View style={{ marginBottom: 8 }}>
                  <Notice tone="error" text={estimateError} action="閉じる" onAction={() => setEstimateError(null)} />
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <PillButton
                  label={estimateBusy ? '見積もり中…' : estimate?.ok ? '再見積もり' : '規模を見積もる'}
                  icon={estimateBusy ? undefined : 'scale'}
                  leading={estimateBusy ? <Spinner size={14} /> : undefined}
                  disabled={!title.trim() || estimateBusy}
                  onPress={() => { void runEstimate(); }}
                />
                <Text style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                  補助モデルを呼び出します（目安であり、請求ではありません）。
                </Text>
              </View>
            </>
          ) : null}
        </AdvancedFold>
      </>
    );
  }

  const act: PageAction | null = completed !== null ? {
    label: '閉じる', onPress: close,
  } : !formVisible ? null : pending ? {
    label: retrying ? '再試行中…' : '再試行',
    onPress: () => { void retry(); },
    disabled: readOnlyView || retrying || !pending.retry,
    busy: retrying,
    icon: <AppIcon name="refresh-cw" size={18} strokeWidth={2.2} color={theme.invfg} />,
  } : {
    label: '追加',
    onPress: () => { void submit(); },
    disabled: !canSubmit,
    busy,
    icon: <AppIcon name="plus" size={20} strokeWidth={2.4} color={theme.invfg} />,
  };
  const alt: PageAction | null = completed === null && formVisible && pending
    ? { label: '閉じる', onPress: close, disabled: retrying }
    : null;

  return (
    <MockPage
      title="タスクを作成"
      close
      onBack={close}
      backLabel="作成をやめる"
      act={act}
      alt={alt}
      who={crewProfiles.find(row => row.name === effectiveAssignee)}
      scrollRef={scrollRef}
    >
      {content}
    </MockPage>
  );
}
