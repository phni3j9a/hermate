// Orchestration settings + Agent Kanban descriptions (Phase 4), opened from the
// board menu. Loads `GET /orchestration` and `GET /profiles` fresh each open;
// edits are a local draft sent as a partial `PUT /orchestration` (only changed
// fields, empty profile clears), and each profile description saves/auto-
// generates independently (`PATCH /profiles/{name}`, `POST .../describe-auto`
// with an inline confirm before overwriting manual text). Read-only hides every
// write control while still letting the settings and descriptions be read.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, AppSwitch, PillButton, PrimaryButton, SecondaryButton, Spinner, useKeyboardHeight,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanOrchestration, KanbanProfile } from '../../hermes/kanban/types';
import { fontStyle, useTheme } from '../../theme';
import { Note, Notice } from '../connectors/parts';
import { KeyboardSheet } from '../vault/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  buildOrchestrationPatch, canSaveOrchestration, effectiveOrchestrationProfile, kanbanPhase4Capabilities,
  orchestrationDraftFrom, orchestrationProfileSummary, profileDescriptionBlockedByActiveProfile,
  profileDescriptionState, sameProfileName, type KanbanOrchestrationDraft,
} from './kanban-phase4-logic';
import { AssigneeFace, BriefField, KanbanLoading, OptionChip, SectionTitle, useAgentName } from './parts';

export interface OrchestrationSheetProps {
  visible: boolean;
  api: KanbanApi;
  readOnly: boolean;
  onClose: () => void;
  /** Called after a successful orchestration save so the board refreshes `useKanban().orchestration`. */
  onChanged?: () => void;
}

type DescBusy = 'save' | 'auto';
type DescStatus = { tone: 'info' | 'error'; text: string };

export function OrchestrationSheet({ visible, api, readOnly, onClose, onChanged }: OrchestrationSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const keyboard = useKeyboardHeight();
  const nameOf = useAgentName();
  const caps = kanbanPhase4Capabilities(readOnly);

  const [settings, setSettings] = useState<KanbanOrchestration | null>(null);
  const [roster, setRoster] = useState<KanbanProfile[]>([]);
  const [draft, setDraft] = useState<KanbanOrchestrationDraft>(orchestrationDraftFrom(null));
  const [descDrafts, setDescDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [descBusy, setDescBusy] = useState<Record<string, DescBusy | undefined>>({});
  const [descStatus, setDescStatus] = useState<Record<string, DescStatus | undefined>>({});
  const [overwriteAsk, setOverwriteAsk] = useState<string | null>(null);
  const seqRef = useRef(0);
  const savingRef = useRef(false);
  const descBusyRef = useRef<Record<string, DescBusy | undefined>>({});

  // Load fresh settings + roster whenever the sheet opens (or retries). Closing
  // invalidates every in-flight response so a late save/describe can't mutate
  // the closed (or next-opened) sheet.
  useEffect(() => {
    if (!visible) {
      setOverwriteAsk(null);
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
    setSettings(null);
    setRoster([]);
    setDraft(orchestrationDraftFrom(null));
    setDescDrafts({});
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
        setLoadError(describeKanbanFailure(e));
        setLoading(false);
      }
    })();
    return () => { seqRef.current++; };
  }, [visible, api, reloadTick]);

  useEffect(() => {
    if (readOnly) setOverwriteAsk(null);
  }, [readOnly]);

  const updateDraft = (patch: Partial<KanbanOrchestrationDraft>) => {
    if (savingRef.current) return;
    setDraft((prev) => ({ ...prev, ...patch }));
    if (saveError) setSaveError(null);
    if (savedNotice) setSavedNotice(null);
  };

  const saveOrchestration = async () => {
    const patch = buildOrchestrationPatch(settings, draft);
    if (!canSaveOrchestration(readOnly, settings, draft, savingRef.current) || !Object.keys(patch).length) return;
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
      setSavedNotice('オーケストレーション設定を保存しました');
      onChanged?.();
    } catch (e) {
      if (seq !== seqRef.current) return;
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
      readOnly,
      saving: descBusy[profile.name] === 'save',
      describing: descBusy[profile.name] === 'auto',
      blockedWriteTarget: profileDescriptionBlockedByActiveProfile(profile.name, settings?.active_profile),
    },
  );

  const clearDescStatus = (name: string) => {
    setDescStatus((prev) => ({ ...prev, [name]: undefined }));
  };

  const updateDescDraft = (name: string, value: string) => {
    if (descBusyRef.current[name]) return;
    setDescDrafts((prev) => ({ ...prev, [name]: value }));
    if (descStatus[name]) clearDescStatus(name);
  };

  const setStatus = (name: string, status: DescStatus) => {
    setDescStatus((prev) => ({ ...prev, [name]: status }));
  };

  const saveDescription = async (profile: KanbanProfile) => {
    const state = descStateOf(profile);
    if (!caps.editProfileDescriptions || !state.canSave || descBusyRef.current[profile.name]) return;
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
      setStatus(profile.name, { tone: 'error', text: describeKanbanFailure(e) });
    } finally {
      if (seq === seqRef.current) {
        delete descBusyRef.current[profile.name];
        setDescBusy((prev) => ({ ...prev, [profile.name]: undefined }));
      }
    }
  };

  const runAutoDescription = async (profile: KanbanProfile) => {
    if (!caps.describeProfilesAuto || descBusyRef.current[profile.name]) return;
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
    if (!caps.describeProfilesAuto || !state.canAuto || descBusyRef.current[profile.name]) return;
    if (state.needsOverwriteConfirm) {
      setOverwriteAsk(profile.name);
      return;
    }
    void runAutoDescription(profile);
  };

  const scrollMax = Math.max(180, Math.min(height * 0.62, height - keyboard - 190));
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;
  const labelStyle = { ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const canSave = canSaveOrchestration(readOnly, settings, draft, saving);
  // Preview the effective profile after saving from the draft: an installed
  // pick is used as-is, an unset/unknown one falls back to the server's active
  // / resolved fallback.
  const effectiveResolved = (draftValue: string, serverResolved: string | undefined, active: string | undefined) =>
    effectiveOrchestrationProfile(draftValue, serverResolved, active, roster.map((p) => p.name));

  const renderProfilePicker = (
    label: string,
    value: string,
    resolved: string | undefined,
    active: string | undefined,
    hint: string,
    onChange: (next: string) => void,
  ) => (
    <View style={{ gap: 6 }}>
      <Text style={labelStyle}>{label}</Text>
      {readOnly ? (
        <View style={{ alignSelf: 'flex-start', borderRadius: 14, backgroundColor: theme.fill2, paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ fontSize: 14, ...fontStyle('500'), lineHeight: 21, color: theme.fg }}>
            {value.trim() ? nameOf(value.trim()) : '未設定'}
          </Text>
        </View>
      ) : (
        <View accessibilityRole="radiogroup" accessibilityLabel={label}
          style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 0 }}>
          <OptionChip label="未設定" on={value.trim() === ''} accessibilityLabel={`${label}: 未設定`}
            onPress={() => onChange('')} />
          {roster.map((profile) => {
            const display = nameOf(profile.name);
            return (
              <OptionChip key={profile.name} label={display} on={sameProfileName(value, profile.name)}
                accessibilityLabel={`${label}: ${display}`} onPress={() => onChange(profile.name)} />
            );
          })}
        </View>
      )}
      <Text style={sub}>{orchestrationProfileSummary(value, resolved, active, nameOf)}</Text>
      <Text style={sub}>{hint}</Text>
    </View>
  );

  return (
    <KeyboardSheet visible={visible} onClose={onClose} title="オーケストレーション設定">
      <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 14, paddingTop: 4, paddingBottom: 8 }}>
          {readOnly ? (
            <Note icon="info">テストモード中はオーケストレーション設定と Agent の説明を変更できません。閲覧のみできます。</Note>
          ) : null}
          {loading ? (
            <KanbanLoading label="オーケストレーション設定を読み込んでいます" />
          ) : loadError ? (
            <Notice tone="error" text={loadError} action="再試行" onAction={() => setReloadTick((tick) => tick + 1)} />
          ) : settings ? (
            <>
              <View style={{ gap: 14 }}>
                <SectionTitle style={{ paddingHorizontal: 2 }}>オーケストレーション</SectionTitle>
                {saveError ? (
                  <Notice tone="error" text={saveError} action="閉じる" onAction={() => setSaveError(null)} />
                ) : null}
                {savedNotice ? (
                  <Notice tone="info" text={savedNotice} action="閉じる" onAction={() => setSavedNotice(null)} />
                ) : null}

                {renderProfilePicker(
                  'オーケストレータープロフィール',
                  draft.orchestrator_profile,
                  settings ? effectiveResolved(draft.orchestrator_profile, settings.resolved_orchestrator_profile, settings.active_profile) : undefined,
                  settings?.active_profile,
                  '分解後のルートタスクを担当し、子タスクが完了したら結果を判定します。未設定ならルートタスクの担当、なければアクティブなプロフィールを使います。',
                  (next) => updateDraft({ orchestrator_profile: next }),
                )}
                {renderProfilePicker(
                  'デフォルトの担当',
                  draft.default_assignee,
                  settings ? effectiveResolved(draft.default_assignee, settings.resolved_default_assignee, settings.active_profile) : undefined,
                  settings?.active_profile,
                  '分解で LLM が担当を決められなかった子タスクの割り当て先です。未設定ならルートタスクの担当、なければアクティブなプロフィールを使います。',
                  (next) => updateDraft({ default_assignee: next }),
                )}

                <View style={{ borderRadius: 16, backgroundColor: theme.fill2, paddingLeft: 14, paddingRight: 6, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={labelStyle}>トリアージタスクを自動分解</Text>
                    <Text style={sub}>ディスパッチャが Triage のタスクを補助モデルで自動的に子タスクへ分解します。オフにすると、手動で「タスク分解」を実行するまで Triage に残ります。</Text>
                  </View>
                  <AppSwitch label="トリアージタスクを自動分解" value={draft.auto_decompose}
                    disabled={readOnly || saving} onValueChange={(next) => updateDraft({ auto_decompose: next })} />
                </View>
                <View style={{ borderRadius: 16, backgroundColor: theme.fill2, paddingLeft: 14, paddingRight: 6, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={labelStyle}>子タスクを自動で Ready に昇格</Text>
                    <Text style={sub}>分解で作られた子タスクに親タスクの完了待ち（ブロッカー）がなければ、自動的に Ready へ移動してディスパッチャが実行できるようにします。オフにすると Todo に残り、手動で昇格させるまで実行されません。</Text>
                  </View>
                  <AppSwitch label="子タスクを自動で Ready に昇格" value={draft.auto_promote_children}
                    disabled={readOnly || saving} onValueChange={(next) => updateDraft({ auto_promote_children: next })} />
                </View>
                <Note icon="info">
                  {'分解に使うモデルは config.yaml の auxiliary.kanban_decomposer で設定します。'}
                </Note>

                {!readOnly ? (
                  <PrimaryButton
                    label={saving ? '保存中…' : '変更を保存'}
                    busy={saving}
                    disabled={!canSave}
                    onPress={() => void saveOrchestration()}
                    style={{ height: 48 }}
                  />
                ) : null}
              </View>

              <View style={{ height: 1, backgroundColor: theme.line }} />

              <View style={{ gap: 10 }}>
                <SectionTitle style={{ paddingHorizontal: 2 }}>Agent の説明</SectionTitle>
                <Note icon="info">
                  {'説明はデコンポーザーがタスクを振り分けるときの手がかりになります。自動生成は補助モデルを使うため、完了まで最大 1 分ほどかかります。'}
                </Note>
                {roster.length ? roster.map((profile) => {
                  const display = nameOf(profile.name);
                  const busy = descBusy[profile.name];
                  const state = descStateOf(profile);
                  const status = descStatus[profile.name];
                  const savedDescription = (profile.description ?? '').trim();
                  const draftValue = descDrafts[profile.name] ?? profile.description ?? '';
                  const blockedDefault = profileDescriptionBlockedByActiveProfile(profile.name, settings?.active_profile);
                  const activeName = (settings?.active_profile ?? '').trim();
                  const savedManual = savedDescription !== '' && profile.description_auto !== true;
                  return (
                    <View key={profile.name} style={{ borderRadius: 18, backgroundColor: theme.fill2, padding: 10, gap: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 2 }}>
                        <AssigneeFace name={profile.name} size={24} />
                        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <Text numberOfLines={1} style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{display}</Text>
                            {display !== profile.name ? (
                              <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{profile.name}</Text>
                            ) : null}
                            {profile.is_default ? (
                              <Text style={{ ...fontStyle('600'), fontSize: 11.5, lineHeight: 17, color: theme.fg2 }}>既定</Text>
                            ) : null}
                          </View>
                          {profile.description_auto ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                              <AppIcon name="sparkles" size={12} strokeWidth={2.2} color={theme.fg2} />
                              <Text style={{ ...fontStyle('400'), fontSize: 11.5, lineHeight: 17, color: theme.fg2 }}>自動生成</Text>
                            </View>
                          ) : null}
                        </View>
                      </View>

                      {readOnly ? (
                        <Text selectable style={{ paddingHorizontal: 2, ...fontStyle('400'), fontSize: 13.5, lineHeight: 21, color: savedDescription ? theme.fg : theme.fg2 }}>
                          {savedDescription || '説明は未設定です。'}
                        </Text>
                      ) : (
                        <>
                          <BriefField label="Kanban の説明" value={draftValue}
                            onChangeText={(value) => updateDescDraft(profile.name, value)}
                            editable={!busy && overwriteAsk !== profile.name && !blockedDefault}
                            placeholder="この Agent の得意分野や任せたい仕事" minHeight={76}
                            accessibilityLabel={`${display} の Kanban の説明`} />
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 4 }}>
                            <PillButton
                              label={busy === 'save' ? '保存中…' : '保存'}
                              icon={busy === 'save' ? undefined : 'check'}
                              leading={busy === 'save' ? <Spinner size={14} /> : undefined}
                              disabled={!state.canSave}
                              accessibilityLabel={`${display} の説明を保存`}
                              onPress={() => void saveDescription(profile)}
                            />
                            <PillButton
                              label={busy === 'auto' ? '生成中…' : '説明を自動生成'}
                              icon={busy === 'auto' ? undefined : 'sparkles'}
                              leading={busy === 'auto' ? <Spinner size={14} /> : undefined}
                              disabled={!state.canAuto || overwriteAsk === profile.name}
                              accessibilityLabel={`${display} の説明を自動生成`}
                              onPress={() => requestAutoDescription(profile)}
                            />
                          </View>
                          {blockedDefault ? (
                            <Note icon="info">
                              {`現在のアクティブなプロファイルは「${nameOf(activeName)}」です。default の説明の保存・自動生成は、サーバー側の書き込み先がアクティブなプロファイルになるためここからは実行できません。`}
                            </Note>
                          ) : null}
                          {busy === 'auto' ? (
                            <Text style={sub}>補助モデルで説明を生成しています。完了まで最大 1 分ほどかかることがあります。</Text>
                          ) : null}
                          {overwriteAsk === profile.name ? (
                            <View style={{ borderRadius: 16, backgroundColor: theme.warnbg, padding: 12, gap: 8 }}>
                              <Text style={{ ...fontStyle('600'), fontSize: 13.5, lineHeight: 20, color: theme.warnfg }}>
                                {savedManual ? '手書きの説明を上書きしますか？' : '未保存の説明を上書きしますか？'}
                              </Text>
                              <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.warnfg }}>
                                {savedManual
                                  ? `「${display}」には手書きの説明があります。自動生成すると今の説明は置き換わります。${state.dirty ? '入力中の未保存の変更も失われます。' : ''}`
                                  : `「${display}」には未保存の説明が入力されています。自動生成すると入力中の説明は置き換わります。`}
                              </Text>
                              <View style={{ flexDirection: 'row', gap: 8 }}>
                                <SecondaryButton label="キャンセル" disabled={busy === 'auto'}
                                  onPress={() => setOverwriteAsk(null)} style={{ flex: 1, height: 48 }} />
                                <PrimaryButton
                                  label={busy === 'auto' ? '生成中…' : '上書きして自動生成'}
                                  busy={busy === 'auto'}
                                  disabled={busy === 'auto'}
                                  onPress={() => void runAutoDescription(profile)}
                                  style={{ flex: 1, height: 48 }} />
                              </View>
                            </View>
                          ) : null}
                          {status ? (
                            <Notice tone={status.tone === 'error' ? 'error' : 'info'} text={status.text}
                              action="閉じる" onAction={() => clearDescStatus(profile.name)} />
                          ) : null}
                        </>
                      )}
                    </View>
                  );
                }) : (
                  <Note icon="info">利用できる Agent がありません。</Note>
                )}
              </View>
            </>
          ) : null}
        </View>
      </ScrollView>
    </KeyboardSheet>
  );
}
