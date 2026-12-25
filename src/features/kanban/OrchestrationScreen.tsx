// Assignment rules page (mock PAGES.bdorch): the board's orchestration settings
// and the roster's Kanban descriptions as an independent MockPage. Two crew
// pickers (orchestrator / default assignee) with real faces resolved from the
// live roster through `useCrewProfiles` and a なし tile, two SwitchRows, and the
// description list opening one edit sheet per agent. The fixed 変更を保存 sends
// only changed fields (`PUT /orchestration`); auto-describe is an auxiliary
// server write behind the manual-text overwrite guard. Saves/descriptions
// require a live connection and the writable guard. The API instance is pinned
// to the route's board.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, EmptyState, MockPage, PrimaryButton, SecondaryButton, SwitchRow, useKeyboardHeight,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { createKanbanApi, toKanbanError } from '../../hermes/kanban/kanban-api';
import { kanbanWritable } from '../../hermes/kanban/scope';
import type { KanbanOrchestration, KanbanProfile } from '../../hermes/kanban/types';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { Note, Notice } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  buildOrchestrationPatch, canSaveOrchestration, effectiveOrchestrationProfile, orchestrationDraftFrom,
  orchestrationProfileSummary, profileDescriptionBlockedByActiveProfile, profileDescriptionState,
  sameProfileName, type KanbanOrchestrationDraft,
} from './kanban-phase4-logic';
import { AssigneeFace, BriefField, KanbanLoading, PaperRow, SectionHeading, useAgentName } from './parts';
import { TaskCrewPicker } from './TaskCrewPicker';
import { useCrewProfiles } from './use-crew-profiles';

type DescBusy = 'save' | 'auto';
type DescStatus = { tone: 'info' | 'error'; text: string };

export function OrchestrationScreen({ navigation, route }: RootScreenProps<'Orchestration'>) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const keyboard = useKeyboardHeight();
  const nameOf = useAgentName();
  const board = (route.params.board ?? '').trim();
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const api = useMemo(() => createKanbanApi(client, { board }), [client, board]);
  useEffect(() => () => api.dispose(), [api]);

  const [guardReadOnly, setGuardReadOnly] = useState(false);
  const readOnly = guardReadOnly || !kanbanWritable(snap);
  const canWrite = connected && !!board && !readOnly;

  const [settings, setSettings] = useState<KanbanOrchestration | null>(null);
  const [roster, setRoster] = useState<KanbanProfile[]>([]);
  const [draft, setDraft] = useState<KanbanOrchestrationDraft>(orchestrationDraftFrom(null));
  const [descDrafts, setDescDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(connected && !!board);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [descBusy, setDescBusy] = useState<Record<string, DescBusy | undefined>>({});
  const [descStatus, setDescStatus] = useState<Record<string, DescStatus | undefined>>({});
  const [overwriteAsk, setOverwriteAsk] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string | null>(null);
  const seqRef = useRef(0);
  const savingRef = useRef(false);
  const descBusyRef = useRef<Record<string, DescBusy | undefined>>({});

  const rosterNames = useMemo(() => roster.map((profile) => profile.name), [roster]);
  const crewProfiles = useCrewProfiles(rosterNames);

  useEffect(() => {
    if (!connected || !board) {
      seqRef.current++;
      setLoading(false);
      return;
    }
    const seq = ++seqRef.current;
    savingRef.current = false;
    descBusyRef.current = {};
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    setSavedNotice(null);
    setSaving(false);
    setDescBusy({});
    setDescStatus({});
    setOverwriteAsk(null);
    void (async () => {
      try {
        const [nextSettings, nextRoster] = await Promise.all([
          api.fetchOrchestration(), api.fetchProfiles(),
        ]);
        if (seq !== seqRef.current) return;
        const drafts: Record<string, string> = {};
        for (const profile of nextRoster) drafts[profile.name] = profile.description ?? '';
        setSettings(nextSettings);
        setDraft(orchestrationDraftFrom(nextSettings));
        setRoster(nextRoster);
        setDescDrafts(drafts);
        setLoading(false);
      } catch (e) {
        if (seq !== seqRef.current) return;
        const err = toKanbanError(e);
        if (err.kind === 'read-only') setGuardReadOnly(true);
        setLoadError(describeKanbanFailure(e));
        setLoading(false);
      }
    })();
    return () => { seqRef.current++; };
  }, [connected, board, api, reloadTick]);

  useEffect(() => {
    setGuardReadOnly(false);
    setSettings(null);
    setRoster([]);
    setDraft(orchestrationDraftFrom(null));
    setDescDrafts({});
    setSaveError(null);
    setSavedNotice(null);
    setEditingName(null);
    setOverwriteAsk(null);
  }, [board]);

  useEffect(() => {
    if (canWrite) return;
    setOverwriteAsk(null);
  }, [canWrite]);

  const updateDraft = (patch: Partial<KanbanOrchestrationDraft>) => {
    if (!canWrite || savingRef.current) return;
    setDraft((prev) => ({ ...prev, ...patch }));
    if (saveError) setSaveError(null);
    if (savedNotice) setSavedNotice(null);
  };

  const saveOrchestration = async () => {
    if (!canWrite || !settings) return;
    const patch = buildOrchestrationPatch(settings, draft);
    if (!canSaveOrchestration(!canWrite, settings, draft, savingRef.current) || !Object.keys(patch).length) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    setSavedNotice(null);
    const seq = seqRef.current;
    try {
      const fresh = await api.saveOrchestration(patch);
      if (seq !== seqRef.current) return;
      setSettings(fresh);
      setDraft(orchestrationDraftFrom(fresh));
      setSavedNotice('割り当てルールを保存しました');
    } catch (e) {
      if (seq !== seqRef.current) return;
      const err = toKanbanError(e);
      if (err.kind === 'read-only') setGuardReadOnly(true);
      setSaveError(describeKanbanFailure(e));
    } finally {
      if (seq === seqRef.current) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  };

  const descStateOf = (profile: KanbanProfile) => profileDescriptionState(
    profile,
    descDrafts[profile.name] ?? profile.description ?? '',
    {
      readOnly: !canWrite,
      saving: descBusy[profile.name] === 'save',
      describing: descBusy[profile.name] === 'auto',
      blockedWriteTarget: profileDescriptionBlockedByActiveProfile(profile.name, settings?.active_profile),
    },
  );

  const clearDescStatus = (name: string) => {
    setDescStatus((prev) => ({ ...prev, [name]: undefined }));
  };

  const updateDescDraft = (name: string, value: string) => {
    if (!canWrite || descBusyRef.current[name]) return;
    setDescDrafts((prev) => ({ ...prev, [name]: value }));
    if (descStatus[name]) clearDescStatus(name);
  };

  const setStatus = (name: string, status: DescStatus) => {
    setDescStatus((prev) => ({ ...prev, [name]: status }));
  };

  const saveDescription = async (profile: KanbanProfile) => {
    const state = descStateOf(profile);
    if (!canWrite || !state.canSave || descBusyRef.current[profile.name]) return;
    descBusyRef.current[profile.name] = 'save';
    setDescBusy((prev) => ({ ...prev, [profile.name]: 'save' }));
    clearDescStatus(profile.name);
    setOverwriteAsk(null);
    const seq = seqRef.current;
    try {
      const result = await api.updateProfileDescription(profile.name, state.trimmedDraft);
      if (seq !== seqRef.current) return;
      const nextDescription = result.description ?? state.trimmedDraft;
      setRoster((prev) => prev.map((p) => (
        p.name === profile.name ? { ...p, description: nextDescription, description_auto: false } : p
      )));
      setDescDrafts((prev) => ({ ...prev, [profile.name]: nextDescription }));
      setStatus(profile.name, { tone: 'info', text: '説明を保存しました' });
    } catch (e) {
      if (seq !== seqRef.current) return;
      const err = toKanbanError(e);
      if (err.kind === 'read-only') setGuardReadOnly(true);
      setStatus(profile.name, { tone: 'error', text: describeKanbanFailure(e) });
    } finally {
      if (seq === seqRef.current) {
        delete descBusyRef.current[profile.name];
        setDescBusy((prev) => ({ ...prev, [profile.name]: undefined }));
      }
    }
  };

  const runAutoDescription = async (profile: KanbanProfile) => {
    if (!canWrite || descBusyRef.current[profile.name]) return;
    if (profileDescriptionBlockedByActiveProfile(profile.name, settings?.active_profile)) return;
    descBusyRef.current[profile.name] = 'auto';
    setDescBusy((prev) => ({ ...prev, [profile.name]: 'auto' }));
    clearDescStatus(profile.name);
    setOverwriteAsk(null);
    const seq = seqRef.current;
    try {
      // Desktop sends overwrite: true; the confirm above guards manual text.
      const result = await api.describeProfileAuto(profile.name);
      if (seq !== seqRef.current) return;
      if (result.ok) {
        const description = result.description ?? '';
        setRoster((prev) => prev.map((p) => (
          p.name === profile.name ? { ...p, description, description_auto: true } : p
        )));
        setDescDrafts((prev) => ({ ...prev, [profile.name]: description }));
        setStatus(profile.name, { tone: 'info', text: '説明を自動生成しました' });
      } else {
        const reason = (result.reason ?? '').trim() || '理由は返されませんでした';
        setStatus(profile.name, { tone: 'error', text: `説明を自動生成できませんでした: ${reason}` });
      }
    } catch (e) {
      if (seq !== seqRef.current) return;
      const err = toKanbanError(e);
      if (err.kind === 'read-only') setGuardReadOnly(true);
      setStatus(profile.name, { tone: 'error', text: describeKanbanFailure(e) });
    } finally {
      if (seq === seqRef.current) {
        delete descBusyRef.current[profile.name];
        setDescBusy((prev) => ({ ...prev, [profile.name]: undefined }));
      }
    }
  };

  const requestAutoDescription = (profile: KanbanProfile) => {
    const state = descStateOf(profile);
    if (!canWrite || !state.canAuto || descBusyRef.current[profile.name]) return;
    if (state.needsOverwriteConfirm) {
      setOverwriteAsk(profile.name);
      return;
    }
    void runAutoDescription(profile);
  };

  const openDescription = (profile: KanbanProfile) => {
    setOverwriteAsk(null);
    clearDescStatus(profile.name);
    setEditingName(profile.name);
  };

  const effectiveResolved = (draftValue: string, serverResolved: string | undefined, active: string | undefined) =>
    effectiveOrchestrationProfile(draftValue, serverResolved, active, rosterNames);

  const crewValue = (raw: string) =>
    crewProfiles.find((profile) => sameProfileName(profile.name, raw))?.name ?? raw;

  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;
  const noteText = { ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 } as const;
  const labelStyle = { ...fontStyle('700'), fontSize: 14, lineHeight: 21, color: theme.fg } as const;

  const renderProfilePicker = (
    label: string,
    value: string,
    resolved: string | undefined,
    active: string | undefined,
    hint: string,
    onChange: (next: string) => void,
  ) => (
    <View style={{ gap: 4 }}>
      <Text style={labelStyle}>{label}</Text>
      <TaskCrewPicker empty="なし" profiles={crewProfiles} value={crewValue(value)} onChange={onChange}
        label={label} disabled={!canWrite || saving} />
      <Text style={noteText}>{hint}</Text>
      <Text style={sub}>{orchestrationProfileSummary(value, resolved, active, nameOf)}</Text>
    </View>
  );

  const editingProfile = editingName ? roster.find((profile) => profile.name === editingName) ?? null : null;
  const editingDisplay = editingProfile ? nameOf(editingProfile.name) : '';
  const editingDraft = editingProfile ? descDrafts[editingProfile.name] ?? editingProfile.description ?? '' : '';
  const editingState = editingProfile ? descStateOf(editingProfile) : null;
  const editingBusy = editingProfile ? descBusy[editingProfile.name] : undefined;
  const editingStatus = editingProfile ? descStatus[editingProfile.name] : undefined;
  const editingBlocked = editingProfile
    ? profileDescriptionBlockedByActiveProfile(editingProfile.name, settings?.active_profile) : false;
  const editingSaved = (editingProfile?.description ?? '').trim();
  const editingSavedManual = editingSaved !== '' && editingProfile?.description_auto !== true;
  const scrollMax = Math.max(180, Math.min(height * 0.62, height - keyboard - 190));
  const canSave = canSaveOrchestration(!canWrite, settings, draft, saving);
  const act = readOnly ? null : {
    label: '変更を保存',
    onPress: () => { void saveOrchestration(); },
    disabled: !canWrite || !canSave || loading || !!loadError || !settings,
    busy: saving,
  };

  let body: React.ReactNode;
  if (!board) {
    body = (
      <EmptyState icon="circle-alert" title="ボードが指定されていません"
        body="ボードを開き直してから割り当てルールを表示してください。"
        style={{ flex: 0, paddingVertical: 28, paddingHorizontal: 8 }} />
    );
  } else if (loading && !settings) {
    body = <KanbanLoading label="割り当てルールを読み込んでいます" />;
  } else if (loadError && !settings) {
    body = (
      <Notice tone="error" text={loadError} action="再試行"
        onAction={() => setReloadTick((tick) => tick + 1)} />
    );
  } else if (!settings) {
    body = !connected ? (
      <EmptyState icon="cloud-off" title="サーバーにつながっていません"
        body="つながると、割り当てルールを表示します。"
        style={{ flex: 0, paddingVertical: 28, paddingHorizontal: 8 }} />
    ) : null;
  } else {
    body = (
      <>
        {saveError ? (
          <Notice tone="error" text={saveError} action="閉じる" onAction={() => setSaveError(null)} />
        ) : null}
        {savedNotice ? (
          <Notice tone="info" text={savedNotice} action="閉じる" onAction={() => setSavedNotice(null)} />
        ) : null}

        {renderProfilePicker(
          '統括',
          draft.orchestrator_profile,
          effectiveResolved(draft.orchestrator_profile, settings.resolved_orchestrator_profile, settings.active_profile),
          settings.active_profile,
          '分解元のタスクを担当し、子タスクの完了後に結果を判定します。',
          (next) => updateDraft({ orchestrator_profile: next }),
        )}
        {renderProfilePicker(
          '既定の担当',
          draft.default_assignee,
          effectiveResolved(draft.default_assignee, settings.resolved_default_assignee, settings.active_profile),
          settings.active_profile,
          '担当が決まらない子タスクを担当します。',
          (next) => updateDraft({ default_assignee: next }),
        )}

        <View>
          <SwitchRow
            value={draft.auto_decompose}
            onValueChange={(next) => updateDraft({ auto_decompose: next })}
            label="トリアージを自動で分解"
            description="オフにすると、手動で分解するまで残ります"
            disabled={!canWrite || saving}
          />
          <View style={{ height: 1, backgroundColor: theme.line }} />
          <SwitchRow
            value={draft.auto_promote_children}
            onValueChange={(next) => updateDraft({ auto_promote_children: next })}
            label="子タスクを自動で Ready に"
            description="先行タスクがなければ、すぐに開始します"
            disabled={!canWrite || saving}
          />
        </View>

        <Text style={noteText}>
          {'分解に使うモデルは '}
          <Text style={{ ...fontStyle('500', true), fontSize: 13.5, lineHeight: 22, color: theme.fg }}>config.yaml</Text>
          {' の '}
          <Text style={{ ...fontStyle('500', true), fontSize: 13.5, lineHeight: 22, color: theme.fg }}>auxiliary.kanban_decomposer</Text>
          {' で決めます。'}
        </Text>

        <SectionHeading title="エージェントの説明" style={{ marginTop: 4 }} />
        <Text style={[noteText, { marginTop: -8 }]}>割り当て先を決めるときに使われます。</Text>
        {roster.length ? roster.map((profile, index) => {
          const display = nameOf(profile.name);
          const saved = (profile.description ?? '').trim();
          const subtitle = `${profile.description_auto && saved ? '自動生成・' : ''}${saved || '説明は未設定です。'}`;
          return (
            <PaperRow
              key={profile.name}
              first={index === 0}
              title={display}
              subtitle={subtitle}
              leading={<AssigneeFace name={profile.name} size={40} />}
              onPress={() => openDescription(profile)}
              accessibilityLabel={`${display}の説明、${subtitle}`}
            />
          );
        }) : (
          <Note icon="info">利用できるエージェントがありません。</Note>
        )}
      </>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <MockPage
        title="割り当てルール"
        subtitle="オーケストレーション設定"
        onBack={() => navigation.goBack()}
        act={act}
      >
        <View style={{ gap: 12 }}>
          {connected || !settings ? null : <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" />}
          {readOnly && connected ? (
            <Note icon="info">テストモード中は割り当てルールとエージェントの説明を変更できません。閲覧のみできます。</Note>
          ) : null}
          {body}
        </View>
      </MockPage>

      <KeyboardSheet
        visible={!!editingProfile}
        onClose={() => { if (!editingBusy) { setEditingName(null); setOverwriteAsk(null); } }}
        title={editingProfile ? `${editingDisplay}の説明` : 'エージェントの説明'}
      >
        {editingProfile && editingState ? (
          <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
              {!canWrite ? (
                <>
                  <Note icon="info">
                    {readOnly
                      ? 'テストモード中は説明を変更できません。閲覧のみできます。'
                      : 'サーバーにつながるまで説明は変更できません。'}
                  </Note>
                  <Text selectable style={{ paddingHorizontal: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: editingSaved ? theme.fg : theme.fg2 }}>
                    {editingSaved || '説明は未設定です。'}
                  </Text>
                </>
              ) : (
                <>
                  {editingProfile.description_auto ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                      <AppIcon name="sparkles" size={12} strokeWidth={2.2} color={theme.fg2} />
                      <Text style={sub}>自動生成</Text>
                    </View>
                  ) : null}
                  <BriefField
                    label="得意なこと"
                    value={editingDraft}
                    onChangeText={(value) => updateDescDraft(editingProfile.name, value)}
                    editable={!editingBusy && overwriteAsk !== editingProfile.name && !editingBlocked}
                    placeholder="このエージェントの得意分野や任せたい仕事"
                    minHeight={100}
                    accessibilityLabel={`${editingDisplay} の説明`}
                  />
                  {editingBlocked ? (
                    <Note icon="info">
                      {`現在のアクティブなプロファイルは「${nameOf((settings?.active_profile ?? '').trim())}」です。default の説明の保存・自動生成は、サーバー側の書き込み先がアクティブなプロファイルになるためここからは実行できません。`}
                    </Note>
                  ) : null}
                  {editingBusy === 'auto' ? (
                    <Text style={sub}>補助モデルで説明を生成しています。完了まで最大 1 分ほどかかることがあります。</Text>
                  ) : null}
                  {overwriteAsk === editingProfile.name ? (
                    <View style={{ borderRadius: 16, backgroundColor: theme.warnbg, padding: 12, gap: 8 }}>
                      <Text style={{ ...fontStyle('600'), fontSize: 13.5, lineHeight: 20, color: theme.warnfg }}>
                        {editingSavedManual ? '手書きの説明を上書きしますか？' : '未保存の説明を上書きしますか？'}
                      </Text>
                      <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.warnfg }}>
                        {editingSavedManual
                          ? `「${editingDisplay}」には手書きの説明があります。自動生成すると今の説明は置き換わります。${editingState.dirty ? '入力中の未保存の変更も失われます。' : ''}`
                          : `「${editingDisplay}」には未保存の説明が入力されています。自動生成すると入力中の説明は置き換わります。`}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <SecondaryButton label="キャンセル" disabled={editingBusy === 'auto'}
                          onPress={() => setOverwriteAsk(null)} style={{ flex: 1, height: 48 }} />
                        <PrimaryButton
                          label={editingBusy === 'auto' ? '生成中…' : '上書きして自動生成'}
                          busy={editingBusy === 'auto'}
                          disabled={editingBusy === 'auto'}
                          onPress={() => void runAutoDescription(editingProfile)}
                          style={{ flex: 1, height: 48, borderRadius: 24 }}
                        />
                      </View>
                    </View>
                  ) : null}
                  {editingStatus ? (
                    <Notice tone={editingStatus.tone === 'error' ? 'error' : 'info'} text={editingStatus.text}
                      action="閉じる" onAction={() => clearDescStatus(editingProfile.name)} />
                  ) : null}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <SecondaryButton
                      label={editingBusy === 'auto' ? '生成中…' : '説明を自動生成'}
                      icon={editingBusy === 'auto' ? undefined : 'sparkles'}
                      disabled={!editingState.canAuto || overwriteAsk === editingProfile.name || editingBusy === 'auto'}
                      accessibilityLabel={`${editingDisplay} の説明を自動生成`}
                      onPress={() => requestAutoDescription(editingProfile)}
                      style={{ flex: 1, height: 48 }}
                    />
                    <PrimaryButton
                      label={editingBusy === 'save' ? '保存中…' : '保存'}
                      busy={editingBusy === 'save'}
                      disabled={!editingState.canSave || editingBusy === 'save'}
                      accessibilityLabel={`${editingDisplay} の説明を保存`}
                      onPress={() => void saveDescription(editingProfile)}
                      style={{ flex: 1, height: 48, borderRadius: 24 }}
                    />
                  </View>
                </>
              )}
            </View>
          </ScrollView>
        ) : null}
      </KeyboardSheet>
    </View>
  );
}
