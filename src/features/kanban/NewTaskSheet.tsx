// New Task bottom sheet: title, description, destination stage (triage / todo /
// ready / blocked / done — never dispatcher-owned running/review or archived), auto-assign or a
// AssigneeFace assignee picker, the stage-specific inputs, priority stepper and a
// collapsible Advanced section (parents, skills, workspace, model/provider/effort,
// goal mode + max turns, max runtime). One idempotency key per open; a follow-up
// PATCH failure keeps the created card and offers retry via result.retry().
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, AppSwitch, FieldNote, PillButton, PressableRow, PrimaryButton, SecondaryButton, SegmentedControl,
  Spinner, Tap, useKeyboardHeight,
} from '../../components';
import type { KanbanCreateResult, NewKanbanTaskInput } from '../../hermes/kanban/kanban-api';
import type {
  KanbanAssignee, KanbanBoardMeta, KanbanModelProvider, KanbanOrchestration, KanbanProfile, KanbanTask,
  KanbanTaskEstimate, KanbanWorkflow,
} from '../../hermes/kanban/types';
import { stageHelp, stageIcon, stageLabel } from '../../hermes/kanban/workflow';
import { fontStyle, useTheme } from '../../theme';
import { Field, Note, Notice } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import {
  REASONING_EFFORT_OPTIONS, autoAssigneeName, createIdempotencyKey, createPayloadSignature, createStages,
  defaultCreateStage, describeKanbanFailure, retryIdempotencyKey, validateDateTimeInput,
} from './kanban-logic';
import { estimateFailureMessage, formatEstimateSummary } from './kanban-phase3-logic';
import {
  AssigneeFace, BriefField, ChoiceRow, OptionChip, PriorityStepper, ScheduleInput, SectionTitle, useAgentName, WarnCallout,
} from './parts';

const WORKSPACE_KINDS = ['scratch', 'worktree', 'dir'] as const;

type FieldError = { field: 'schedule' | 'done' | 'turns' | 'runtime' | 'model'; message: string };

export interface NewTaskSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Active column's stage (or the column's + preset); invalid/running falls back to triage. */
  initialStage: string;
  workflow: KanbanWorkflow;
  boardMeta: KanbanBoardMeta | null;
  /** Every card currently on the board (for the parent picker). */
  boardTasks: KanbanTask[];
  profiles: KanbanProfile[];
  assignees: KanbanAssignee[];
  /** GET /orchestration (read-only); null when unavailable -> `/profiles` fallback. */
  orchestration: KanbanOrchestration | null;
  modelOptions: KanbanModelProvider[] | null;
  modelOptionsLoading: boolean;
  modelOptionsError: string | null;
  onLoadModelOptions: () => void;
  onCreate: (input: NewKanbanTaskInput) => Promise<KanbanCreateResult>;
  onRetry: (result: KanbanCreateResult) => Promise<KanbanTask>;
  /** When read-only, the explicit estimate button is hidden. */
  readOnly: boolean;
  /** `POST /estimate` (pre-creation, explicit user action only). */
  onEstimate: (title: string, body?: string) => Promise<KanbanTaskEstimate>;
}

export function NewTaskSheet({
  visible, onClose, initialStage, workflow, boardMeta, boardTasks, profiles, assignees, orchestration,
  modelOptions, modelOptionsLoading, modelOptionsError, onLoadModelOptions, onCreate, onRetry,
  readOnly, onEstimate,
}: NewTaskSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const keyboard = useKeyboardHeight();
  const nameOf = useAgentName();

  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [stage, setStage] = useState('triage');
  const [autoAssign, setAutoAssign] = useState(true);
  const [assignee, setAssignee] = useState('');
  const [priority, setPriority] = useState(0);
  const [scheduledText, setScheduledText] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [completionNote, setCompletionNote] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [parents, setParents] = useState<string[]>([]);
  const [skills, setSkills] = useState('');
  const [workspaceKind, setWorkspaceKind] = useState('scratch');
  const [workspacePath, setWorkspacePath] = useState('');
  const [modelOverride, setModelOverride] = useState('');
  const [providerOverride, setProviderOverride] = useState('');
  const [reasoningEffort, setReasoningEffort] = useState('');
  const [goalMode, setGoalMode] = useState(false);
  const [goalMaxTurns, setGoalMaxTurns] = useState('');
  const [maxRuntime, setMaxRuntime] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [pending, setPending] = useState<KanbanCreateResult | null>(null);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [estimate, setEstimate] = useState<KanbanTaskEstimate | null>(null);
  const [estimateBusy, setEstimateBusy] = useState(false);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const estimateSeqRef = useRef(0);
  const estimateBusyRef = useRef(false);
  const idKeyRef = useRef('');
  const failedPayloadRef = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const retryingRef = useRef(false);

  // Latest values for the once-per-open reset (the workflow object is replaced on every board refresh).
  const defaultsRef = useRef({ workflow, initialStage, boardMeta });
  defaultsRef.current = { workflow, initialStage, boardMeta };
  const loadOptionsRef = useRef(onLoadModelOptions);
  loadOptionsRef.current = onLoadModelOptions;

  useEffect(() => {
    if (!visible) return;
    const d = defaultsRef.current;
    setTitle(''); setBrief(''); setStage(defaultCreateStage(d.workflow, d.initialStage));
    setAutoAssign(true); setAssignee(''); setPriority(0);
    setScheduledText(''); setBlockReason(''); setCompletionNote('');
    setAdvanced(false); setParents([]); setSkills('');
    setWorkspaceKind(d.boardMeta?.default_workspace_kind || 'scratch'); setWorkspacePath('');
    setModelOverride(''); setProviderOverride(''); setReasoningEffort('');
    setGoalMode(false); setGoalMaxTurns(''); setMaxRuntime('');
    setBusy(false); setError(null); setFieldError(null);
    setPending(null); setPendingError(null); setRetrying(false);
    setEstimate(null); setEstimateBusy(false); setEstimateError(null);
    estimateSeqRef.current++; estimateBusyRef.current = false;
    sendingRef.current = false; retryingRef.current = false;
    failedPayloadRef.current = null;
    idKeyRef.current = createIdempotencyKey();
    void loadOptionsRef.current();
  }, [visible]);

  // Editing the title or description invalidates any shown/in-flight estimate.
  useEffect(() => {
    estimateSeqRef.current++;
    estimateBusyRef.current = false;
    setEstimate(null);
    setEstimateBusy(false);
    setEstimateError(null);
  }, [title, brief]);

  const agentNames = useMemo(() => {
    const out: string[] = [];
    const add = (name: string) => { if (name && !out.includes(name)) out.push(name); };
    for (const p of profiles) add(p.name);
    for (const a of assignees) add(a.name);
    return out;
  }, [profiles, assignees]);
  const parentOptions = useMemo(() => boardTasks.filter((t) => t.status !== 'archived'), [boardTasks]);
  const defaultAgent = autoAssigneeName(orchestration, profiles);
  const effectiveAssignee = autoAssign ? defaultAgent : assignee.trim();
  const orchestrationDefault = (orchestration?.default_assignee ?? '').trim()
    || (orchestration?.resolved_default_assignee ?? '').trim();
  const stages = useMemo(() => { const list = createStages(workflow); return list.length ? list : ['triage', 'todo']; }, [workflow]);
  const modelChoices = useMemo(() => {
    const providers = modelOptions ?? [];
    const list = providerOverride ? providers.filter((p) => p.slug === providerOverride) : providers;
    return list.flatMap((p) => p.models.map((model) => ({ key: `${p.slug}:${model}`, label: model, model, provider: p.slug })));
  }, [modelOptions, providerOverride]);
  const scrollMax = Math.max(150, Math.min(height * 0.62, height - keyboard - 190));
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;
  const label = { ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const canSubmit = title.trim().length > 0 && !busy && !pending;

  const close = () => {
    if (busy || retrying || sendingRef.current || retryingRef.current) return;
    onClose();
  };

  const runEstimate = async () => {
    const text = title.trim();
    if (!text || readOnly || estimateBusyRef.current) return;
    const seq = ++estimateSeqRef.current;
    estimateBusyRef.current = true;
    setEstimateBusy(true);
    setEstimateError(null);
    try {
      const result = await onEstimate(text, brief.trim());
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
    setError(null); setFieldError(null);
    if (!title.trim()) { setError('タイトルを入力してください'); return; }
    const input: NewKanbanTaskInput = {
      title: title.trim(),
      body: brief.trim() || undefined,
      assignee: effectiveAssignee || undefined,
      priority,
      workspaceKind,
      workspacePath: workspaceKind !== 'scratch' && workspacePath.trim() ? workspacePath.trim() : undefined,
      parents,
      skills: skills.split(/[,、]/).map((s) => s.trim()).filter(Boolean),
      goalMode,
      reasoningEffort: reasoningEffort || undefined,
      stage,
    };
    if (stage === 'scheduled') {
      const v = validateDateTimeInput(scheduledText);
      if (!v.ok) { setFieldError({ field: 'schedule', message: v.error }); return; }
      input.scheduledUntil = v.at;
    }
    if (stage === 'blocked' && blockReason.trim()) input.blockReason = blockReason.trim();
    if (stage === 'done') {
      const text = completionNote.trim();
      if (!text) { setFieldError({ field: 'done', message: '完了メモを入力してください' }); return; }
      input.completionNote = text;
    }
    if (providerOverride && !modelOverride) {
      setFieldError({ field: 'model', message: 'プロバイダーを指定するときはモデルも選んでください' });
      setAdvanced(true);
      return;
    }
    if (goalMode && goalMaxTurns.trim()) {
      if (!/^\d+$/.test(goalMaxTurns.trim()) || Number(goalMaxTurns.trim()) < 1) {
        setFieldError({ field: 'turns', message: '最大ターン数は 1 以上の整数で入力してください' });
        setAdvanced(true);
        return;
      }
      input.goalMaxTurns = Number(goalMaxTurns.trim());
    }
    if (maxRuntime.trim()) {
      if (!/^\d+$/.test(maxRuntime.trim()) || Number(maxRuntime.trim()) < 1) {
        setFieldError({ field: 'runtime', message: '最大実行時間は 1 以上の秒数で入力してください' });
        setAdvanced(true);
        return;
      }
      input.maxRuntimeSeconds = Number(maxRuntime.trim());
    }
    if (modelOverride) {
      input.modelOverride = modelOverride;
      input.providerOverride = providerOverride || undefined;
    }
    if (!input.skills?.length) delete input.skills;
    // Unchanged resubmit after an uncertain POST keeps the key (lost-response
    // dedupe); editing any field rotates it so a changed task is created.
    const signature = createPayloadSignature(input);
    idKeyRef.current = retryIdempotencyKey(idKeyRef.current, failedPayloadRef.current, signature);
    input.idempotencyKey = idKeyRef.current;

    sendingRef.current = true;
    setBusy(true);
    try {
      const result = await onCreate(input);
      failedPayloadRef.current = null;
      if (result.error) {
        setPending(result);
        setPendingError(describeKanbanFailure(result.error, workflow));
        return;
      }
      sendingRef.current = false;
      setBusy(false);
      onClose();
    } catch (e) {
      failedPayloadRef.current = signature;
      setError(describeKanbanFailure(e, workflow));
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const retry = async () => {
    if (!pending || !pending.retry || retrying || retryingRef.current) return;
    retryingRef.current = true;
    setRetrying(true);
    setPendingError(null);
    try {
      await onRetry(pending);
      retryingRef.current = false;
      setRetrying(false);
      onClose();
    } catch (e) {
      setPendingError(describeKanbanFailure(e, workflow));
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  };

  const pendingView = pending ? (
    <>
      <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false}>
        <View style={{ gap: 10, paddingTop: 6, paddingBottom: 8 }}>
          <Notice tone="error" text={pendingError ?? '移動できませんでした'} />
          <Note icon="info">
            {`タスクは作成されました（ID: ${pending.created.id}）。現在のステータスは「${stageLabel(pending.created.status, workflow)}」です。担当や既定の担当がいれば、このままワーカーが実行することがあります。ボードには表示されています。移動だけ再試行できます。`}
          </Note>
          {pending.warning ? <Note icon="info">{pending.warning}</Note> : null}
        </View>
      </ScrollView>
      <View style={{ marginTop: 12, flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="閉じる" onPress={() => { if (!retrying) onClose(); }} />
        <PrimaryButton label={retrying ? '再試行中…' : '再試行'} icon="refresh-cw" busy={retrying}
          disabled={retrying || !pending.retry} onPress={() => void retry()} style={{ flex: 1, height: 48 }} />
      </View>
    </>
  ) : null;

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

  return (
    <KeyboardSheet visible={visible} onClose={close} title="新しいタスク">
      {pendingView ?? (
        <>
          <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
              <Field flat label="タイトル" value={title} onChangeText={setTitle} autoFocus
                placeholder={stage === 'triage' ? '大まかなアイデア — スペシファイアが具体化します' : 'タイトル'} />

              <BriefField value={brief} onChangeText={setBrief} label="説明（任意）"
                placeholder="やることを書いておくと、エージェントが理解しやすくなります" />

              <View style={{ gap: 8 }}>
                <SectionTitle>作成先のステージ</SectionTitle>
                <View accessibilityRole="radiogroup" accessibilityLabel="作成先のステージ" style={{ flexDirection: 'row', flexWrap: 'wrap', margin: -4 }}>
                  {stages.map((key) => {
                    const on = stage === key;
                    return (
                      <View key={key} style={{ width: '50%', padding: 4 }}>
                        <Tap haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: on }}
                          accessibilityLabel={`${stageLabel(key, workflow)}、${stageHelp(key)}`}
                          onPress={() => { setStage(key); setFieldError(null); }}
                          style={{ height: 44, borderRadius: 14, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, backgroundColor: theme.fill2 }}>
                          {on ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 14, backgroundColor: theme.inv }]} /> : null}
                          <Text style={{ fontSize: 13, lineHeight: 18, color: on ? theme.invfg2 : theme.fg2 }}>{stageIcon(key, workflow)}</Text>
                          <Text numberOfLines={1} style={{ fontSize: 13.5, ...fontStyle('600'), lineHeight: 18, color: on ? theme.invfg : theme.fg }}>{stageLabel(key, workflow)}</Text>
                        </Tap>
                      </View>
                    );
                  })}
                </View>
                {stageHelp(stage) ? <Note icon="info">{stageHelp(stage)}</Note> : null}
                {readyWarning}
                {readyUnassigned}
                {todoPromotion}
              </View>

              <View style={{ borderRadius: 16, backgroundColor: theme.fill2, paddingLeft: 14, paddingRight: 6, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ flex: 1, gap: 1 }}>
                  <Text style={label}>自動で割り当て</Text>
                  <Text style={sub}>{autoAssign ? `「${nameOf(defaultAgent)}」に割り当てます` : '担当を選んでください'}</Text>
                </View>
                <AppSwitch label="自動で割り当て" value={autoAssign} onValueChange={setAutoAssign} />
              </View>
              {!autoAssign ? (
                <View accessibilityRole="radiogroup" accessibilityLabel="担当"
                  style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 4 }}>
                  <ChoiceRow title="未割当" subtitle="Ready では既定の担当が割り当てられる場合があります" selected={assignee === ''}
                    leading={<View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ ...fontStyle('600'), fontSize: 12, color: theme.fg2 }}>–</Text>
                    </View>}
                    onPress={() => setAssignee('')} />
                  {agentNames.map((name) => {
                    const display = nameOf(name);
                    return (
                      <ChoiceRow key={name} title={display} subtitle={display !== name ? name : undefined}
                        leading={<AssigneeFace name={name} size={24} />} selected={assignee === name}
                        accessibilityLabel={`担当: ${display}`} onPress={() => setAssignee(name)} />
                    );
                  })}
                </View>
              ) : null}

              {stage === 'scheduled' ? (
                <>
                  <ScheduleInput value={scheduledText}
                    onChangeText={(v) => { setScheduledText(v); if (fieldError?.field === 'schedule') setFieldError(null); }}
                    error={fieldError?.field === 'schedule'} />
                  {fieldError?.field === 'schedule' ? <FieldNote alert>{fieldError.message}</FieldNote> : null}
                </>
              ) : null}

              {stage === 'blocked' ? (
                <Field flat label="ブロックする理由（任意）" value={blockReason} onChangeText={setBlockReason} placeholder="何を確認してほしいか" />
              ) : null}

              {stage === 'done' ? (
                <>
                  <BriefField label="完了メモ" value={completionNote}
                    onChangeText={(v) => { setCompletionNote(v); if (fieldError?.field === 'done') setFieldError(null); }}
                    placeholder="何をしたか・結果" minHeight={76} />
                  <Note icon="info">完了には結果または完了メモが必要です。</Note>
                  {fieldError?.field === 'done' ? <FieldNote alert>{fieldError.message}</FieldNote> : null}
                </>
              ) : null}

              <View style={{ borderRadius: 16, backgroundColor: theme.fill2, paddingHorizontal: 12, paddingVertical: 8 }}>
                <PriorityStepper value={priority} onChange={setPriority} />
              </View>

              <Tap accessibilityRole="button" accessibilityLabel="詳細設定" accessibilityState={{ expanded: advanced }}
                onPress={() => setAdvanced((v) => !v)}
                style={{ height: 48, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 14, ...fontStyle('600'), lineHeight: 20, color: theme.fg }}>詳細設定</Text>
                <View style={{ transform: [{ rotate: advanced ? '180deg' : '0deg' }] }}>
                  <AppIcon name="chevron-down" size={18} strokeWidth={2.2} color={theme.fg2} />
                </View>
              </Tap>

              {advanced ? (
                <View style={{ gap: 14 }}>
                  <View style={{ gap: 6 }}>
                    <SectionTitle>親タスク（完了するまでブロック）</SectionTitle>
                    {parentOptions.length ? (
                      <View style={{ borderRadius: 18, backgroundColor: theme.fill, padding: 4 }}>
                        {parentOptions.map((t) => {
                          const on = parents.includes(t.id);
                          return (
                            <PressableRow key={t.id} haptic="selection" accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                              accessibilityLabel={`${t.title}、${stageLabel(t.status, workflow)}`}
                              onPress={() => setParents((prev) => (on ? prev.filter((id) => id !== t.id) : [...prev, t.id]))}
                              style={{ minHeight: 44, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                              <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: on ? theme.inv : theme.fg2, backgroundColor: on ? theme.inv : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                                {on ? <AppIcon name="check" size={13} strokeWidth={3} color={theme.invfg} /> : null}
                              </View>
                              <Text numberOfLines={1} style={{ flex: 1, fontSize: 14, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>{t.title}</Text>
                              <Text style={{ fontSize: 11.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }}>{stageLabel(t.status, workflow)}</Text>
                            </PressableRow>
                          );
                        })}
                      </View>
                    ) : <Note icon="info">このボードにはほかのタスクがありません。</Note>}
                  </View>

                  <Field flat label="スキル（カンマ区切り）" value={skills} onChangeText={setSkills}
                    placeholder="translation, github" autoCapitalize="none" autoCorrect={false} />

                  <View style={{ gap: 8 }}>
                    <SectionTitle>ワークスペース</SectionTitle>
                    <SegmentedControl options={WORKSPACE_KINDS.map((value) => ({ value, label: value }))} value={workspaceKind}
                      onChange={setWorkspaceKind} label="ワークスペースの種類" track="seg" />
                    {workspaceKind !== 'scratch' ? (
                      <Field flat label="ワークスペースのパス（任意）" value={workspacePath} onChangeText={setWorkspacePath}
                        placeholder={boardMeta?.default_workdir || 'ボードの既定を継承'} autoCapitalize="none" autoCorrect={false} />
                    ) : null}
                    <Note icon="info">
                      {workspaceKind === 'scratch' ? 'scratch は一時的な作業ディレクトリで実行します。'
                        : boardMeta?.default_workdir ? `空欄にすると ${boardMeta.default_workdir} を継承します。`
                          : '空欄にするとボードのプロジェクト既定に従います。'}
                    </Note>
                  </View>

                  <View style={{ gap: 8 }}>
                    <SectionTitle>モデル・思考深度（任意）</SectionTitle>
                    {modelOptionsLoading && !modelOptions ? <Note icon="info">モデル一覧を読み込んでいます…</Note> : null}
                    {modelOptionsError ? <Notice tone="error" text={modelOptionsError} action="再読み込み" onAction={() => loadOptionsRef.current()} /> : null}
                    {modelOptions ? (
                      <>
                        <Text style={label}>プロバイダー</Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 0 }}>
                          <OptionChip label="継承" on={providerOverride === ''}
                            onPress={() => { setProviderOverride(''); if (fieldError?.field === 'model') setFieldError(null); }} />
                          {modelOptions.map((p) => (
                            <OptionChip key={p.slug} label={p.label} on={providerOverride === p.slug}
                              onPress={() => {
                                setProviderOverride(p.slug);
                                if (modelOverride && !p.models.includes(modelOverride)) setModelOverride('');
                                if (fieldError?.field === 'model') setFieldError(null);
                              }} />
                          ))}
                        </View>
                        <Text style={label}>モデル</Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 0 }}>
                          <OptionChip label="継承" on={modelOverride === ''}
                            onPress={() => { setModelOverride(''); setProviderOverride(''); if (fieldError?.field === 'model') setFieldError(null); }} />
                          {modelChoices.map((m) => (
                            <OptionChip key={m.key} label={m.label} on={modelOverride === m.model}
                              onPress={() => {
                                setModelOverride(m.model); setProviderOverride(m.provider);
                                if (fieldError?.field === 'model') setFieldError(null);
                              }} />
                          ))}
                        </View>
                      </>
                    ) : null}
                    <Text style={label}>思考深度（Reasoning Effort）</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 0 }}>
                      <OptionChip label="継承" on={reasoningEffort === ''} onPress={() => setReasoningEffort('')} />
                      {REASONING_EFFORT_OPTIONS.map((o) => (
                        <OptionChip key={o.value} label={o.label} on={reasoningEffort === o.value}
                          onPress={() => setReasoningEffort(o.value)} />
                      ))}
                    </View>
                    <Note icon="info">未設定なら担当プロファイルの設定を使います。「オフ」は思考なし（none）です。</Note>
                    {fieldError?.field === 'model' ? <FieldNote alert>{fieldError.message}</FieldNote> : null}
                  </View>

                  <View style={{ borderRadius: 16, backgroundColor: theme.fill2, paddingLeft: 14, paddingRight: 6, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1, gap: 1 }}>
                      <Text style={label}>ゴールモード</Text>
                      <Text style={sub}>ジャッジが完了と認めるまでワーカーが繰り返します</Text>
                    </View>
                    <AppSwitch label="ゴールモード" value={goalMode} onValueChange={setGoalMode} />
                  </View>
                  {goalMode ? (
                    <>
                      <Field flat label="最大ターン数（任意）" value={goalMaxTurns}
                        onChangeText={(v) => { setGoalMaxTurns(v); if (fieldError?.field === 'turns') setFieldError(null); }}
                        placeholder="自動" keyboardType="number-pad" error={fieldError?.field === 'turns'} />
                      {fieldError?.field === 'turns' ? <FieldNote alert>{fieldError.message}</FieldNote> : null}
                    </>
                  ) : null}

                  <Field flat label="最大実行時間（秒・任意）" value={maxRuntime}
                    onChangeText={(v) => { setMaxRuntime(v); if (fieldError?.field === 'runtime') setFieldError(null); }}
                    placeholder="既定" keyboardType="number-pad" error={fieldError?.field === 'runtime'} />
                  {fieldError?.field === 'runtime' ? <FieldNote alert>{fieldError.message}</FieldNote> : null}

                  {!readOnly ? (
                    <View style={{ gap: 8 }}>
                      <SectionTitle>規模の見積もり</SectionTitle>
                      {estimate?.ok ? (
                        <View style={{ borderRadius: 16, backgroundColor: theme.fill2, padding: 12, gap: 4 }}>
                          <Text selectable style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 22, color: theme.fg }}>
                            {formatEstimateSummary(estimate) || '概算'}
                          </Text>
                          {estimate.rationale ? (
                            <Text selectable style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
                              {estimate.rationale}
                            </Text>
                          ) : null}
                          <Text style={sub}>補助モデルによる概算（目安であり、請求ではありません）。</Text>
                        </View>
                      ) : null}
                      {estimateError ? (
                        <Notice tone="error" text={estimateError} action="閉じる" onAction={() => setEstimateError(null)} />
                      ) : null}
                      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <PillButton
                          label={estimateBusy ? '見積もり中…' : estimate?.ok ? '再見積もり' : '規模を見積もる'}
                          icon={estimateBusy ? undefined : 'scale'}
                          leading={estimateBusy ? <Spinner size={14} /> : undefined}
                          disabled={!title.trim() || estimateBusy}
                          onPress={() => void runEstimate()}
                        />
                        <Text style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
                          補助モデルを呼び出します（目安であり、請求ではありません）。
                        </Text>
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          </ScrollView>

          <View style={{ marginTop: 12, gap: 8 }}>
            {error ? <Notice tone="error" text={error} /> : null}
            <PrimaryButton label={busy ? '作成中…' : 'タスクを作成'} icon="plus" busy={busy}
              disabled={!canSubmit} onPress={() => void submit()} />
          </View>
        </>
      )}
    </KeyboardSheet>
  );
}

