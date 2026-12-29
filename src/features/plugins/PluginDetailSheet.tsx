// プラグイン詳細シート: 説明と提供元、非秘密設定の型別編集（変更分のみ）、inspect→確認付きの個別更新、
// ユーザー追加プラグインのみ明示確認で削除。restart_required はスイッチ状態と別に持続案内し、ServerSystem へ誘導する。
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import {
  BottomSheet, ConfirmDialog, FieldNote, Spinner, SwitchRow, TextButton, TextField,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import {
  inspectPlugin, pluginFailureOf, removePlugin, savePluginSettings, updatePlugin,
  type PluginFailure, type PluginSource,
} from '../../hermes/plugins/plugins-api';
import type { PluginScanFinding, PluginsManageResult } from '../../hermes/vendor/gateway-contract.generated';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Chip, MainButton, Note, Notice } from '../connectors/parts';
import { DeltaPanel, FailureNotice, FindingsPanel, InspectionPanel } from './PluginPanels';
import {
  describePluginInspection, editableSettingFields, initialSettingsDraft, interpretPluginUpdateResult,
  isRemovablePlugin, isUserPlugin, pluginInstallLocationProblem, pluginSourceLabel, pluginUpdateInspectionProblem,
  pluginUpdatePlan, replaceRawPlugin, samePluginSha, secretSettingCount, validateSettingsDraft,
  type PluginInspectionView, type PluginRestartNotice, type PluginRowView, type SettingsDraft,
} from './plugins-logic';

interface UpdateState {
  stage: 'idle' | 'inspecting' | 'review' | 'working' | 'consent' | 'scan' | 'done';
  source: PluginSource | null;
  inspection: PluginInspectionView | null;
  confirmedSha: string | null;
  deltaLines: string[];
  consentSha: string | null;
  verdict: string | null;
  findings: PluginScanFinding[];
  failure: PluginFailure | null;
  text: string | null;
  notes: string[];
  restartRequired: boolean;
}

const IDLE_UPDATE: UpdateState = {
  stage: 'idle', source: null, inspection: null, confirmedSha: null, deltaLines: [], consentSha: null,
  verdict: null, findings: [], failure: null, text: null, notes: [], restartRequired: false,
};

export interface PluginDetailSheetProps {
  visible: boolean;
  row: PluginRowView | null;
  profile: string;
  scope: string;
  writable: boolean;
  writeBlockedText: string | null;
  restartNotice: PluginRestartNotice | null;
  onClose: () => void;
  onOpenSystem: () => void;
  onPatch: (scope: string, update: (raw: PluginsManageResult) => PluginsManageResult) => void;
  onReload: () => void;
  onRemoved: (row: PluginRowView, result: PluginsManageResult) => void;
  onRestartChange: (key: string, name: string, restartRequired: boolean, clearWhenNotRequired: boolean) => void;
}

export function PluginDetailSheet({
  visible, row, profile, scope, writable, writeBlockedText, restartNotice,
  onClose, onOpenSystem, onPatch, onReload, onRemoved, onRestartChange,
}: PluginDetailSheetProps) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const rowId = row?.id ?? null;
  const [busy, setBusy] = useState<'settings' | 'update' | 'remove' | null>(null);
  const busyRef = useRef<symbol | null>(null);
  const tokenRef = useRef(0);

  // Settings form (non-secret fields only).
  const [draft, setDraft] = useState<SettingsDraft>({});
  const [settingsNotice, setSettingsNotice] = useState<{ tone: 'info' | 'error' | 'warn'; text: string } | null>(null);
  const [settingsFailure, setSettingsFailure] = useState<PluginFailure | null>(null);
  const [deleteFailure, setDeleteFailure] = useState<PluginFailure | null>(null);
  const [removeConfirm, setRemoveConfirm] = useState(false);

  // Individual update flow.
  const [update, setUpdate] = useState<UpdateState>(IDLE_UPDATE);
  const [updateConfirmOpen, setUpdateConfirmOpen] = useState(false);
  const [consentConfirmOpen, setConsentConfirmOpen] = useState(false);

  useEffect(() => {
    tokenRef.current++;
    busyRef.current = null;
    setBusy(null);
    setUpdateConfirmOpen(false);
    setConsentConfirmOpen(false);
    setRemoveConfirm(false);
    if (!visible) return;
    setSettingsNotice(null);
    setSettingsFailure(null);
    setDeleteFailure(null);
    setUpdate(IDLE_UPDATE);
    setDraft({});
  }, [visible, rowId, profile]);

  const schema = row?.settingsSchema ?? [];
  const editable = useMemo(() => editableSettingFields(schema), [schema]);
  const initial = useMemo(() => initialSettingsDraft(schema), [schema]);
  const secrets = useMemo(() => secretSettingCount(schema), [schema]);
  const validation = useMemo(() => validateSettingsDraft(schema, draft), [schema, draft]);

  const aliveFor = (token: number, epoch: number, profileAtStart: string) =>
    token === tokenRef.current && epoch === currentAccount().epoch && profileAtStart === profileRef.current;

  const close = () => {
    if (busyRef.current || removeConfirm || updateConfirmOpen || consentConfirmOpen) return;
    onClose();
  };

  const begin = (kind: 'settings' | 'update' | 'remove'): symbol | null => {
    if (busyRef.current) return null;
    const op = Symbol(kind);
    busyRef.current = op;
    setBusy(kind);
    return op;
  };

  const end = (op: symbol) => {
    if (busyRef.current === op) {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const saveSettings = async () => {
    if (!row?.key || !writable || !validation.ok || !validation.changed) return;
    const op = begin('settings');
    if (!op) return;
    const key = row.key;
    const values = validation.values;
    const token = tokenRef.current;
    const epoch = currentAccount().epoch;
    const profileAtStart = profile;
    const scopeAtStart = scope;
    setSettingsFailure(null);
    setSettingsNotice(null);
    try {
      const result = await savePluginSettings(client, profileAtStart, key, values);
      if (!aliveFor(token, epoch, profileAtStart)) return;
      if (result.ok !== true) throw new Error(result.error || '設定を保存できませんでした。');
      const plugin = result.plugin;
      if (plugin?.key === key) onPatch(scopeAtStart, (raw) => replaceRawPlugin(raw, key, plugin));
      else onReload();
      setDraft({});
      setSettingsNotice({ tone: 'info', text: '設定を保存しました。' });
    } catch (error) {
      if (!aliveFor(token, epoch, profileAtStart)) return;
      const failure = pluginFailureOf(error, '設定を保存できませんでした。');
      setSettingsFailure(failure);
      if (failure.kind === 'temporary') onReload();
    } finally {
      end(op);
    }
  };

  const inspectUpdateSource = async () => {
    if (!row || !writable) return;
    const plan = pluginUpdatePlan(row);
    if (plan.kind === 'blocked') {
      setUpdate({ ...IDLE_UPDATE, failure: { kind: 'refused', message: plan.message, detail: null, code: null, reason: null } });
      return;
    }
    const op = begin('update');
    if (!op) return;
    const token = tokenRef.current;
    const epoch = currentAccount().epoch;
    const profileAtStart = profile;
    setUpdate({ ...IDLE_UPDATE, stage: 'inspecting', source: plan.source });
    try {
      const result = await inspectPlugin(client, profileAtStart, plan.source);
      if (!aliveFor(token, epoch, profileAtStart)) return;
      const inspection = describePluginInspection(result, plan.source.kind === 'catalog'
        ? { catalogName: plan.source.catalogName } : { identifier: plan.source.identifier });
      const problem = pluginUpdateInspectionProblem(inspection);
      if (problem) {
        setUpdate({ ...IDLE_UPDATE, failure: { kind: 'refused', message: problem, detail: null, code: null, reason: null } });
        return;
      }
      setUpdate({ ...IDLE_UPDATE, stage: 'review', source: plan.source, inspection, confirmedSha: inspection.sha });
    } catch (error) {
      if (!aliveFor(token, epoch, profileAtStart)) return;
      setUpdate({ ...IDLE_UPDATE, failure: pluginFailureOf(error, '配布元を確認できませんでした。') });
    } finally {
      end(op);
    }
  };

  const performUpdate = async (
    acceptCapabilities: boolean, source: PluginSource, inspection: PluginInspectionView, confirmedSha: string,
  ) => {
    if (!row?.key || !writable) return;
    const plan = pluginUpdatePlan(row);
    if (plan.kind !== 'source' || (source.kind === 'catalog'
      ? plan.source.kind !== 'catalog' || source.catalogName !== plan.source.catalogName
      : plan.source.kind !== 'identifier' || source.identifier !== plan.source.identifier)) {
      resetUpdate();
      return;
    }
    setUpdateConfirmOpen(false);
    setConsentConfirmOpen(false);
    const op = begin('update');
    if (!op) return;
    const key = row.key;
    const name = row.name;
    const token = tokenRef.current;
    const epoch = currentAccount().epoch;
    const profileAtStart = profile;
    setUpdate((prev) => ({
      ...prev, stage: 'working', failure: null, text: null, notes: [], deltaLines: [],
      verdict: null, findings: [], restartRequired: false,
    }));
    try {
      const result = await updatePlugin(client, profileAtStart, key,
        acceptCapabilities ? { acceptCapabilities: true } : {});
      if (!aliveFor(token, epoch, profileAtStart)) return;
      const outcome = interpretPluginUpdateResult(result, confirmedSha, acceptCapabilities);
      if (outcome.kind === 'applied') {
        const notes = [...outcome.warnings];
        if (outcome.sha && outcome.sha !== confirmedSha) {
          notes.push(`確認した版と異なる SHA が適用されました: ${outcome.sha}`);
        }
        if (outcome.missingDependencies.length) {
          notes.push(`追加の依存があります: ${outcome.missingDependencies.join('、')}${outcome.missingIn.length ? `（${outcome.missingIn.join('・')}）` : ''}`);
        }
        if (outcome.restartRequired) onRestartChange(key, name, true, false);
        setUpdate({
          ...IDLE_UPDATE, stage: 'done', source, inspection, confirmedSha,
          text: outcome.unchanged ? '最新の状態です。変更はありません。' : '更新しました。',
          notes, restartRequired: outcome.restartRequired,
        });
        onReload();
        return;
      }
      if (outcome.kind === 'consent') {
        if (outcome.canAccept) {
          setUpdate({
            ...IDLE_UPDATE, stage: 'consent', source, inspection, confirmedSha,
            deltaLines: outcome.deltaLines, consentSha: outcome.sha,
          });
          return;
        }
        const message = outcome.sha && outcome.sha !== confirmedSha
          ? '確認した版と異なる更新が提示されたため、同意は送信しませんでした。配布元をもう一度確認してください。'
          : acceptCapabilities
            ? '同意を送ったあとにも差分が提示されました。配布元をもう一度確認してください。'
            : '更新の SHA または権限の差分を確認できません。配布元をもう一度確認してください。';
        setUpdate({ ...IDLE_UPDATE, failure: { kind: 'refused', message, detail: null, code: null, reason: null } });
        return;
      }
      if (outcome.kind === 'scan') {
        setUpdate({
          ...IDLE_UPDATE, stage: 'scan', source, inspection, confirmedSha,
          verdict: outcome.verdict, findings: outcome.findings,
        });
        return;
      }
      const rawError = outcome.error?.trim();
      setUpdate({
        ...IDLE_UPDATE,
        failure: rawError
          ? pluginFailureOf(new Error(rawError), '更新できませんでした。')
          : { kind: 'refused', message: '更新できませんでした。', detail: null, code: null, reason: null },
      });
    } catch (error) {
      if (!aliveFor(token, epoch, profileAtStart)) return;
      const failure = pluginFailureOf(error, '更新できませんでした。');
      if (failure.kind === 'temporary') onReload();
      setUpdate({ ...IDLE_UPDATE, failure });
    } finally {
      end(op);
    }
  };

  const remove = async () => {
    setRemoveConfirm(false);
    if (!row?.key || !isRemovablePlugin(row) || !writable) return;
    const op = begin('remove');
    if (!op) return;
    const key = row.key;
    const token = tokenRef.current;
    const epoch = currentAccount().epoch;
    const profileAtStart = profile;
    setDeleteFailure(null);
    try {
      const result = await removePlugin(client, profileAtStart, key);
      if (!aliveFor(token, epoch, profileAtStart)) return;
      if (result.ok !== true) throw new Error(result.error || '削除できませんでした。');
      onRemoved(row, result);
    } catch (error) {
      if (!aliveFor(token, epoch, profileAtStart)) return;
      const failure = pluginFailureOf(error, '削除できませんでした。');
      setDeleteFailure(failure);
      if (failure.kind === 'temporary') onReload();
    } finally {
      end(op);
    }
  };

  const resetUpdate = () => {
    if (busyRef.current) return;
    setUpdate(IDLE_UPDATE);
    setUpdateConfirmOpen(false);
    setConsentConfirmOpen(false);
  };

  if (!row) {
    return <BottomSheet visible={false} onClose={onClose} title="">{null}</BottomSheet>;
  }

  const updatePlan = pluginUpdatePlan(row);
  const updateGuidance = updatePlan.kind === 'blocked' ? updatePlan.message : null;
  const removeProblem = pluginInstallLocationProblem(row);
  const canEdit = writable && !!row.key;
  const settingsBusy = busy === 'settings';
  const updateBusy = busy === 'update';
  const removeBusy = busy === 'remove';
  const canSaveSettings = canEdit && !busy && validation.ok && validation.changed;
  const updateProblem = update.inspection ? pluginUpdateInspectionProblem(update.inspection) : null;
  const consentMatches = !!update.confirmedSha && samePluginSha(update.confirmedSha, update.consentSha);
  const disabled = !!busy;
  const openSystemWhenIdle = () => {
    if (busyRef.current) return;
    onOpenSystem();
  };
  const fieldLabel = { ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 } as const;

  const updateBadge = row.updateAvailable ? (
    <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, backgroundColor: theme.blue_t }}>
      <Text style={{ ...fontStyle('700'), fontSize: 11, lineHeight: 16, color: theme.blue }}>更新あり</Text>
    </View>
  ) : null;

  return (
    <>
      <BottomSheet visible={visible} onClose={close} title={row.name} avoidKeyboard>
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 6, gap: 4 }}>
          {writeBlockedText ? <Notice tone="info" text={writeBlockedText} style={{ marginBottom: 8 }} /> : null}
          {!row.key ? (
            <Notice tone="warn" text="このサーバーではプラグインの識別キーが返らないため、変更操作はできません。" style={{ marginBottom: 8 }} />
          ) : null}

          <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 24, color: theme.fg }}>
            {row.description || '説明はありません。'}
          </Text>

          <View style={{ marginTop: 10, padding: 14, borderRadius: 18, backgroundColor: theme.fill, gap: 6 }}>
            <MetaRow label="識別子" value={row.key ?? 'なし'} mono />
            <MetaRow label="提供元" value={pluginSourceLabel(row.source)} />
            <MetaRow label="バージョン" value={row.version || '—'} />
            {row.catalogName ? <MetaRow label="カタログ" value={row.catalogName} /> : null}
            {row.installedSource ? <MetaRow label="インストール元" value={row.installedSource} /> : null}
            {row.installedSha ? <MetaRow label="インストール版" value={row.installedSha} mono /> : null}
            {row.pinnedSha ? <MetaRow label="固定版 SHA" value={row.pinnedSha} mono /> : null}
          </View>

          {restartNotice && !update.restartRequired ? (
            <Notice tone="warn" text={restartNotice.text}
              action={disabled ? undefined : restartNotice.actionLabel}
              onAction={disabled ? undefined : openSystemWhenIdle}
              style={{ marginTop: 12 }} />
          ) : null}

          {/* ---------------- update ---------------- */}
          <SectionHeading title="更新" accessory={updateBadge} />
          {updateGuidance ? (
            <Note>{updateGuidance}</Note>
          ) : update.stage === 'idle' ? (
            <>
              {update.failure ? <FailureNotice failure={update.failure} style={{ marginBottom: 8 }} /> : null}
              <Note>更新する前に、配布元の内容と要求される権限を確認します。</Note>
              <MainButton label={update.failure ? 'もう一度確認' : '更新を確認'} icon="refresh-cw" tone="secondary" height={48}
                disabled={!writable || busy !== null} onPress={() => { void inspectUpdateSource(); }} style={{ marginTop: 10 }} />
            </>
          ) : update.stage === 'inspecting' ? (
            <BusyLine label="配布元の内容を確認しています…" />
          ) : update.stage === 'review' && update.inspection ? (
            <>
              <InspectionPanel inspection={update.inspection} />
              {update.inspection.sha && row.installedSha && update.inspection.sha === row.installedSha.toLowerCase() ? (
                <Note>確認した SHA は現在インストールされている版と同じです。</Note>
              ) : null}
              {updateProblem ? <Notice tone="warn" text={updateProblem} style={{ marginTop: 8 }} /> : null}
              <Notice tone="info" style={{ marginTop: 8 }}
                text="更新する版は固定できません。確認後に配布元が変わると、別の版が適用されることがあります。" />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <MainButton label="やめる" tone="secondary" height={48} disabled={disabled || !writable}
                  onPress={resetUpdate} style={{ flex: 1 }} />
                <MainButton label="更新する" icon="arrow-down" height={48}
                  disabled={disabled || !writable || !!updateProblem || !update.confirmedSha}
                  onPress={() => setUpdateConfirmOpen(true)} style={{ flex: 1.4 }} />
              </View>
            </>
          ) : update.stage === 'working' ? (
            <BusyLine label="更新しています…" />
          ) : update.stage === 'consent' ? (
            <>
              <DeltaPanel lines={update.deltaLines} />
              <Note style={{ marginTop: 8 }}>
                {`確認した SHA: ${update.confirmedSha ?? '—'}。同意すると追加の権限を許可して更新します。更新する版は固定できません。`}
              </Note>
              {!consentMatches ? (
                <Notice tone="warn" text="確認した SHA と一致しないため、同意は送信できません。配布元をもう一度確認してください。" style={{ marginTop: 8 }} />
              ) : null}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <MainButton label="キャンセル" tone="secondary" height={48} disabled={disabled || !writable}
                  onPress={resetUpdate} style={{ flex: 1 }} />
                <MainButton label="同意して更新" icon="shield-check" height={48}
                  disabled={disabled || !writable || !consentMatches}
                  onPress={() => setConsentConfirmOpen(true)} style={{ flex: 1.5 }} />
              </View>
            </>
          ) : update.stage === 'scan' ? (
            <>
              <FindingsPanel verdict={update.verdict ?? 'dangerous'} findings={update.findings} />
              <MainButton label="確認を終える" tone="secondary" height={48} disabled={disabled}
                onPress={resetUpdate} style={{ marginTop: 10 }} />
            </>
          ) : update.stage === 'done' ? (
            <>
              <Notice tone="info" text={update.text ?? '更新しました。'} />
              {update.notes.map((line, index) => (
                <Note key={`${index}:${line}`} style={{ marginTop: 4 }}>{line}</Note>
              ))}
              {update.restartRequired ? (
                <Notice tone="warn" style={{ marginTop: 8 }} text="更新を反映するには再起動が必要です。"
                  action={disabled ? undefined : 'システム管理'}
                  onAction={disabled ? undefined : openSystemWhenIdle} />
              ) : null}
              <MainButton label="確認を終える" tone="secondary" height={48} disabled={disabled}
                onPress={resetUpdate} style={{ marginTop: 10 }} />
            </>
          ) : null}

          {/* ---------------- settings (non-secret) ---------------- */}
          {(editable.length > 0 || secrets > 0) ? (
            <>
              <SectionHeading title="設定" />
              {editable.length === 0 ? (
                <Note>このアプリから編集できる設定項目はありません。</Note>
              ) : (
                <View style={{ gap: 12 }}>
                  {editable.map((field) => {
                    const key = field.key;
                    const error = validation.errors[key];
                    const value = draft[key] ?? initial[key];
                    const fieldDisabled = !canEdit || disabled;
                    if (field.type === 'boolean') {
                      return (
                        <View key={key} style={{ opacity: fieldDisabled ? 0.6 : 1 }}>
                          <SwitchRow label={field.label || key} description={field.description || undefined}
                            value={value === true} disabled={fieldDisabled}
                            onValueChange={(on) => setDraft((prev) => ({ ...prev, [key]: on }))} />
                          {error ? <FieldNote alert>{error}</FieldNote> : null}
                        </View>
                      );
                    }
                    if (field.type === 'enum') {
                      const choices = field.choices ?? [];
                      return (
                        <View key={key} style={{ gap: 6 }}>
                          <Text style={fieldLabel}>{field.label || key}</Text>
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, opacity: fieldDisabled ? 0.55 : 1 }}>
                            {choices.map((choice) => (
                              <Chip key={choice} label={choice} on={value === choice}
                                onPress={() => {
                                  if (!fieldDisabled) setDraft((prev) => ({ ...prev, [key]: choice }));
                                }} />
                            ))}
                          </View>
                          {error ? <FieldNote alert>{error}</FieldNote>
                            : field.description ? <FieldNote>{field.description}</FieldNote> : null}
                        </View>
                      );
                    }
                    if (field.type === 'json') {
                      return (
                        <View key={key} style={{ gap: 6 }}>
                          <Text style={fieldLabel}>{field.label || key}</Text>
                          <TextInput multiline editable={!fieldDisabled}
                            accessibilityLabel={field.label || key}
                            value={typeof value === 'string' ? value : ''}
                            onChangeText={(text) => setDraft((prev) => ({ ...prev, [key]: text }))}
                            autoCapitalize="none" autoCorrect={false}
                            placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
                            style={{
                              minHeight: 94, padding: 14, borderRadius: 18, backgroundColor: theme.fill,
                              ...fontStyle('400', true), fontSize: 13, lineHeight: 19, color: theme.fg,
                              textAlignVertical: 'top', opacity: fieldDisabled ? 0.55 : 1,
                              ...(error ? { boxShadow: `0 0 0 2px ${theme.warn}` } : null),
                            }} />
                          {error ? <FieldNote alert>{error}</FieldNote>
                            : field.description ? <FieldNote>{field.description}</FieldNote> : null}
                        </View>
                      );
                    }
                    return (
                      <TextField key={key} label={field.label || key}
                        value={typeof value === 'string' ? value : ''}
                        onChangeText={(text) => setDraft((prev) => ({ ...prev, [key]: text }))}
                        editable={!fieldDisabled} error={!!error}
                        keyboardType={field.type === 'number' ? 'decimal-pad' : 'default'}
                        autoCapitalize="none" autoCorrect={false}
                      >
                        {error ? <FieldNote alert>{error}</FieldNote>
                          : field.description ? <FieldNote>{field.description}</FieldNote> : null}
                      </TextField>
                    );
                  })}
                </View>
              )}
              {secrets > 0 ? (
                <Note style={{ marginTop: 8 }}>{`秘密の設定項目（${secrets} 件）はこのアプリでは表示・変更しません。サーバーの設定画面で変更してください。`}</Note>
              ) : null}
              {editable.length > 0 ? (
                <>
                  {settingsFailure ? <FailureNotice failure={settingsFailure} style={{ marginTop: 8 }} /> : null}
                  {settingsNotice ? <Notice tone={settingsNotice.tone} text={settingsNotice.text} style={{ marginTop: 8 }} /> : null}
                  <MainButton label={settingsBusy ? '保存しています' : '変更を保存'} tone="secondary" height={48}
                    busy={settingsBusy} disabled={!canSaveSettings} onPress={() => { void saveSettings(); }}
                    style={{ marginTop: 10 }} />
                  {!validation.ok ? <FieldNote alert>入力内容を確認してください。</FieldNote> : null}
                </>
              ) : null}
            </>
          ) : null}

          {/* ---------------- remove (user installs only) ---------------- */}
          {row.key && isUserPlugin(row) ? (
            <>
              <SectionHeading title="削除" />
              <Note>{removeProblem ?? 'ユーザーが追加したプラグインを削除できます。同梱プラグインは削除できません。'}</Note>
              {deleteFailure ? <FailureNotice failure={deleteFailure} style={{ marginTop: 8 }} /> : null}
              {removeBusy ? <BusyLine label="削除しています…" /> : (
                <TextButton label="プラグインを削除" icon="trash-2" danger
                  disabled={!canEdit || busy !== null || !isRemovablePlugin(row)} onPress={() => setRemoveConfirm(true)}
                  style={{ marginTop: 8 }} />
              )}
            </>
          ) : null}
        </ScrollView>
      </BottomSheet>

      <ConfirmDialog
        visible={updateConfirmOpen && update.stage === 'review'}
        title={`「${row.name}」を更新しますか？`}
        body={update.inspection ? [
          `対象: ${update.inspection.targetName}`,
          `確認した SHA: ${update.confirmedSha ?? '—'}`,
          update.inspection.insecure ? '危険: 安全でない接続方式が含まれています。' : null,
          update.inspection.warnings.length ? `警告: ${update.inspection.warnings.length} 件` : null,
          update.inspection.capabilities?.length
            ? `要求される権限: ${update.inspection.capabilities.map((capability) => capability.id).join('、')}`
            : '申告された権限はありません。',
          '確認後に配布元が変わると、別の版が適用されることがあります。',
        ].filter(Boolean).join('\n') : ''}
        confirmLabel="更新" confirmIcon="arrow-down"
        onCancel={() => { if (!updateBusy) setUpdateConfirmOpen(false); }}
        onConfirm={() => {
          if (update.stage === 'review' && update.source && update.inspection && update.confirmedSha) {
            void performUpdate(false, update.source, update.inspection, update.confirmedSha);
          }
        }}
      />

      <ConfirmDialog
        visible={consentConfirmOpen && update.stage === 'consent' && consentMatches}
        title="権限の拡大に同意しますか？"
        body={[
          `確認した SHA: ${update.confirmedSha ?? '—'}`,
          ...update.deltaLines,
          '追加の権限を許可します。確認後に配布元が変わると、別の版が適用されることがあります。',
        ].join('\n')}
        confirmLabel="同意して更新" confirmIcon="shield-check"
        onCancel={() => { if (!updateBusy) setConsentConfirmOpen(false); }}
        onConfirm={() => {
          if (update.stage === 'consent' && update.source && update.inspection && update.confirmedSha && consentMatches) {
            void performUpdate(true, update.source, update.inspection, update.confirmedSha);
          }
        }}
      />

      <ConfirmDialog
        visible={removeConfirm}
        title={`「${row.name}」を削除しますか？`}
        body={`識別子: ${row.key ?? '—'}\nこの操作は取り消せません。プラグイン本体とインストール情報を削除します。`}
        confirmLabel="削除" confirmIcon="trash-2"
        onCancel={() => { if (!removeBusy) setRemoveConfirm(false); }}
        onConfirm={() => { void remove(); }}
      />
    </>
  );
}

// ---------------------------------------------------------------- local pieces

function SectionHeading({ title, accessory }: { title: string; accessory?: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 18, marginBottom: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg }}>{title}</Text>
      {accessory}
    </View>
  );
}

function MetaRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
      <Text style={{ width: 100, ...fontStyle('700'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{label}</Text>
      <Text selectable style={{
        flex: 1, minWidth: 0, ...TABULAR_NUMS,
        ...fontStyle('400', !!mono), fontSize: mono ? 12 : 14, lineHeight: 19, color: theme.fg,
      }}>{value}</Text>
    </View>
  );
}

function BusyLine({ label }: { label: string }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 4 }}>
      <Spinner size={16} />
      <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{label}</Text>
    </View>
  );
}
