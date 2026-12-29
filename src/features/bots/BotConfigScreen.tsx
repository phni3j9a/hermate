// Bot Config (#293): schema-driven settings with search, typed fields, issues diagnostics, an unsaved diff
// (secrets masked) and a separate Raw YAML tab that is only fetched/shown after useStepUp. Raw saves re-run
// useStepUp, ask for explicit confirmation, and leave conflict detection to saveRaw's re-GET. Secret fields start
// masked/blank, reveal only through useStepUp, and re-mask in the background. The whole body unmounts on blur,
// account change or profile change so fetched effective values, raw YAML and typed secrets are discarded.
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, ScrollView, Text, TextInput, View } from 'react-native';
import {
  CommonActions, useFocusEffect, useIsFocused, usePreventRemove, type NavigationAction,
} from '@react-navigation/native';
import {
  AppSwitch, BottomSheet, ConfirmDialog, EmptyState, FieldNote, MockPage, PrimaryButton, PressableRow,
  SegmentedControl, Spinner, Tap, TextField,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import {
  configLogsErrorMessage, configValueAt, createConfigLogsApi, toConfigLogsError,
  type ConfigIssue, type ConfigSchema, type ConfigSnapshot, type ConfigValues, type RawConfig,
} from '../../hermes/config/config-logs-api';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { fontStyle, useTheme } from '../../theme';
import { SheetRow } from '../groups/group-parts';
import { useStepUp } from '../lock/use-step-up';
import { BotIcon } from './bot-icons';
import { NoticeBar } from './bot-parts';
import { canWriteProfile, TEST_MODE_NOTICE } from './guard-message';
import {
  configDraftChanges, configInputText, configSelectOptions, configValueSource, configValueText,
  createLatestGate, filterConfigGroups, formatConfigIssue, groupConfigFields,
  type ConfigDraft, type ConfigDraftResult, type ConfigDrafts, type ConfigFieldEntry, type ConfigGroup,
} from './config-logs-ui';
import { useToast } from './Toast';
import { useBot } from './use-bot';

type Tab = 'form' | 'raw';

function ConfigTextField({ entry, rawValue, draft, error, disabled, sourceText, maskEpoch, profile, onChange }: {
  entry: ConfigFieldEntry;
  rawValue: unknown;
  draft: ConfigDraft | undefined;
  error?: string;
  disabled: boolean;
  sourceText: string;
  maskEpoch: number;
  profile: string;
  onChange: (text: string) => void;
}) {
  const { theme } = useTheme();
  const authorize = useStepUp(profile, entry.path);
  const [revealed, setRevealed] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const authRef = useRef(false);
  useEffect(() => { setRevealed(false); }, [maskEpoch]);
  const draftText = draft?.kind === 'text' ? draft.text : null;
  const value = draftText !== null ? draftText : configInputText(entry, rawValue, revealed);
  const hasRaw = rawValue !== undefined && rawValue !== null && !(typeof rawValue === 'string' && rawValue === '');
  const placeholder = entry.secret ? (hasRaw ? '••••（変更する場合だけ入力）' : '未設定') : '未設定';
  const type = typeof entry.field.type === 'string' ? entry.field.type.trim().toLowerCase() : '';
  const toggleReveal = async () => {
    if (!entry.secret || authRef.current) return;
    if (revealed) { setRevealed(false); return; }
    authRef.current = true;
    setAuthBusy(true);
    try {
      const ok = await authorize(`${entry.title}を表示する`);
      if (ok && AppState.currentState === 'active') setRevealed(true);
    } finally {
      authRef.current = false;
      setAuthBusy(false);
    }
  };
  return (
    <View style={{ paddingVertical: 12, gap: 4 }}>
      <TextField
        label={entry.title}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        editable={!disabled}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        secureTextEntry={entry.secret && !revealed}
        autoComplete={entry.secret ? 'off' : undefined}
        importantForAutofill={entry.secret ? 'no' : undefined}
        textContentType={entry.secret ? 'none' : undefined}
        keyboardType={entry.kind === 'number' ? (type === 'integer' || type === 'int' ? 'number-pad' : 'decimal-pad') : undefined}
        returnKeyType="done"
        right={entry.secret ? (
          <Tap accessibilityLabel={revealed ? `${entry.title}を隠す` : `${entry.title}を表示`}
            accessibilityState={{ selected: revealed, disabled: disabled || authBusy }}
            disabled={disabled || authBusy} onPress={() => void toggleReveal()}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            {authBusy ? <Spinner size={16} /> : (
              <BotIcon name={revealed ? 'eye-off' : 'eye'} size={20} strokeWidth={2} color={theme.fg2} />
            )}
          </Tap>
        ) : undefined}
      />
      <FieldNote>{`${entry.path}・${sourceText}${entry.secret ? '・伏せ字' : ''}`}</FieldNote>
      {error ? <FieldNote alert>{error}</FieldNote> : null}
    </View>
  );
}

function BooleanConfigRow({ entry, value, sourceText, disabled, onChange }: {
  entry: ConfigFieldEntry;
  value: boolean;
  sourceText: string;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{entry.title}</Text>
        <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{`${entry.path}・${sourceText}`}</Text>
      </View>
      <AppSwitch label={entry.title} value={value} onValueChange={onChange} disabled={disabled} />
    </View>
  );
}

function SelectConfigRow({ entry, valueText, sourceText, disabled, onPress, hint }: {
  entry: ConfigFieldEntry;
  valueText: string;
  sourceText: string;
  disabled: boolean;
  onPress: () => void;
  hint?: string;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityRole="button"
      accessibilityLabel={`${entry.title}、${valueText}、${entry.path}、${sourceText}`}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{entry.title}</Text>
        <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
          {`${entry.path}・${sourceText}`}
        </Text>
      </View>
      <Text numberOfLines={1} style={{ flexShrink: 1, maxWidth: '42%', ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
        {valueText}
      </Text>
      <BotIcon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );
}

export function BotConfigScreen({ navigation, route }: RootScreenProps<'BotConfig'>) {
  const { theme } = useTheme();
  const focused = useIsFocused();
  const account = useSyncExternalStore(onAccountChange, currentAccount);
  const { profile, botName } = route.params;
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {focused ? (
        <ConfigBody
          key={`${profile}:${account.scope ?? ''}:${account.epoch}`}
          navigation={navigation}
          profile={profile}
          botName={botName}
        />
      ) : null}
    </View>
  );
}

function ConfigBody({ navigation, profile, botName }: {
  navigation: RootScreenProps<'BotConfig'>['navigation'];
  profile: string;
  botName?: string;
}) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const bot = useBot(profile);
  const toast = useToast();
  const authorizeRaw = useStepUp(profile, 'raw');
  const displayName = botName?.trim() || bot.name || profile;
  const canWrite = canWriteProfile(profile);

  const aliveRef = useRef(true);
  const focusedRef = useRef(true);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const authBusyRef = useRef(false);
  const loadGate = useRef(createLatestGate()).current;
  const rawGate = useRef(createLatestGate()).current;
  const stillHere = useCallback(
    () => aliveRef.current && focusedRef.current && profileRef.current === profile,
    [profile],
  );
  const api = useMemo(
    () => createConfigLogsApi(client, { isAlive: () => stillHere() }),
    [client, stillHere],
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [schema, setSchema] = useState<ConfigSchema | null>(null);
  const [effective, setEffective] = useState<ConfigValues | null>(null);
  const [explicit, setExplicit] = useState<ConfigValues>({});
  const [issues, setIssues] = useState<ConfigIssue[]>([]);
  const [tab, setTab] = useState<Tab>('form');
  const [search, setSearch] = useState('');
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<ConfigDrafts>({});
  const [selectEntry, setSelectEntry] = useState<ConfigFieldEntry | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const [raw, setRaw] = useState<RawConfig | null>(null);
  const [yamlText, setYamlText] = useState('');
  const [rawHidden, setRawHidden] = useState(false);
  const [rawBusy, setRawBusy] = useState(false);
  const rawBusyRef = useRef(false);
  const rawRef = useRef<RawConfig | null>(null);
  rawRef.current = raw;
  const [rawError, setRawError] = useState<string | null>(null);
  const [savingRaw, setSavingRaw] = useState(false);
  const savingRawRef = useRef(false);
  const [confirmRaw, setConfirmRaw] = useState(false);
  const [discardAsk, setDiscardAsk] = useState<'leave' | 'tab' | null>(null);
  const pendingActionRef = useRef<NavigationAction | null>(null);
  const [allowLeave, setAllowLeave] = useState(false);
  const [maskEpoch, setMaskEpoch] = useState(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      loadGate.invalidate();
      rawGate.invalidate();
    };
  }, [loadGate, rawGate]);
  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    return () => { focusedRef.current = false; };
  }, []));

  const authorized = useCallback(async (message: string) => {
    authBusyRef.current = true;
    try {
      return await authorizeRaw(message, stillHere);
    } finally {
      authBusyRef.current = false;
    }
  }, [authorizeRaw, stillHere]);

  const groups = useMemo<ConfigGroup[]>(() => (schema ? groupConfigFields(schema) : []), [schema]);
  const visibleGroups = useMemo(() => filterConfigGroups(groups, search), [groups, search]);
  const draftResult = useMemo<ConfigDraftResult>(
    () => (effective ? configDraftChanges(groups, effective, drafts) : { changes: [], views: [], errors: {} }),
    [groups, effective, drafts],
  );
  const invalidCount = Object.keys(draftResult.errors).length;
  const draftCount = draftResult.changes.length + invalidCount;
  const changedPaths = useMemo(
    () => new Set([...draftResult.views.map((view) => view.path), ...Object.keys(draftResult.errors)]),
    [draftResult],
  );
  const rawDirty = raw !== null && yamlText !== raw.yaml;
  const dirty = draftCount > 0 || rawDirty;
  const searchActive = search.trim().length > 0;
  const totalFields = groups.reduce((count, group) => count + group.fields.length, 0);
  const visibleFields = visibleGroups.reduce((count, group) => count + group.fields.length, 0);
  const busy = saving || savingRaw || rawBusy;

  const loadAll = useCallback(async (mode: 'initial' | 'after-save' | 'refresh') => {
    const token = loadGate.next();
    if (mode === 'initial') {
      setLoading(true);
      setLoadError(null);
      setUnsupported(false);
    }
    try {
      const support = await api.fetchSupport();
      if (!stillHere() || !loadGate.isCurrent(token)) return;
      if (!support.supported) {
        if (mode === 'initial') {
          setUnsupported(true);
          setLoading(false);
          setLoadError('このサーバーは設定とログの表示に対応していません。');
        } else {
          setActionError('このサーバーは設定とログの表示に対応していません。');
        }
        return;
      }
      const [nextSchema, snapshot, nextIssues]: [ConfigSchema, ConfigSnapshot, ConfigIssue[]] = await Promise.all([
        api.fetchSchema(profile),
        api.fetchConfig(profile),
        api.fetchIssues(profile),
      ]);
      if (!stillHere() || !loadGate.isCurrent(token)) return;
      setSchema(nextSchema);
      setEffective(snapshot.effective);
      setExplicit(snapshot.explicit);
      setIssues(nextIssues);
      setSelectEntry(null);
      setUnsupported(false);
      setLoading(false);
      setLoadError(null);
      if (mode === 'after-save') {
        setDrafts({});
        setActionError(null);
      }
    } catch (error) {
      if (!stillHere() || !loadGate.isCurrent(token)) return;
      const mapped = toConfigLogsError(error);
      const message = configLogsErrorMessage(mapped);
      if (mode === 'initial') {
        setUnsupported(mapped.kind === 'unsupported');
        setLoadError(message);
        setLoading(false);
      } else {
        setActionError(message);
      }
    }
  }, [api, loadGate, profile, stillHere]);

  useEffect(() => {
    void loadAll('initial');
    return () => { loadGate.invalidate(); };
  }, [loadAll, reloadNonce, loadGate]);

  // Background: re-mask revealed fields and cover Raw YAML until step-up again. `inactive` during the OS
  // authentication prompt is deliberately ignored; only a real background transition masks.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'background' || authBusyRef.current) return;
      setMaskEpoch((value) => value + 1);
      if (rawRef.current) setRawHidden(true);
      setConfirmRaw(false);
    });
    return () => sub.remove();
  }, []);

  const discardRaw = useCallback(() => {
    rawGate.invalidate();
    rawBusyRef.current = false;
    setRawBusy(false);
    setRaw(null);
    setYamlText('');
    setRawHidden(false);
    setRawError(null);
    setConfirmRaw(false);
  }, [rawGate]);

  // Leaving the screen or unmounting drops every fetched secret and typed draft.
  useFocusEffect(useCallback(() => () => {
    loadGate.invalidate();
    discardRaw();
    setDrafts({});
    setMaskEpoch((value) => value + 1);
  }, [discardRaw, loadGate]));

  const requestTab = (next: Tab) => {
    if (next === tab || busy || savingRef.current || savingRawRef.current || rawBusyRef.current) return;
    if (next === 'form') {
      if (raw && yamlText !== raw.yaml) {
        setDiscardAsk('tab');
        return;
      }
      discardRaw();
      setTab('form');
      return;
    }
    setActionError(null);
    setTab('raw');
  };

  const requestBack = () => {
    if (busy || savingRef.current || savingRawRef.current || rawBusyRef.current) return;
    if (!dirty) {
      navigation.goBack();
      return;
    }
    pendingActionRef.current = CommonActions.goBack();
    setDiscardAsk('leave');
  };

  usePreventRemove(busy || savingRef.current || savingRawRef.current || rawBusyRef.current || (dirty && !allowLeave), ({ data }) => {
    if (busy || savingRef.current || savingRawRef.current || rawBusyRef.current) return;
    pendingActionRef.current = data.action;
    setDiscardAsk('leave');
  });
  useEffect(() => {
    if (!allowLeave) return;
    const action = pendingActionRef.current ?? CommonActions.goBack();
    pendingActionRef.current = null;
    navigation.dispatch(action);
  }, [allowLeave, navigation]);

  const confirmDiscard = () => {
    const kind = discardAsk;
    setDiscardAsk(null);
    if (kind === 'tab') {
      discardRaw();
      setTab('form');
      return;
    }
    if (kind === 'leave') setAllowLeave(true);
  };

  const setTextDraft = (entry: ConfigFieldEntry, text: string) => {
    if (!effective) return;
    const rawValue = configValueAt(effective, entry.path);
    const baseline = entry.secret
      ? (rawValue === undefined || rawValue === null ? '' : typeof rawValue === 'string' ? rawValue : String(rawValue))
      : configInputText(entry, rawValue, false);
    setDrafts((prev) => {
      const next = { ...prev };
      if (text === baseline || (entry.secret && text === '')) delete next[entry.path];
      else next[entry.path] = { kind: 'text', text };
      return next;
    });
    if (actionError) setActionError(null);
  };

  const setBooleanDraft = (entry: ConfigFieldEntry, value: boolean) => {
    if (!effective) return;
    const rawValue = configValueAt(effective, entry.path);
    setDrafts((prev) => {
      const next = { ...prev };
      if (value === (rawValue === true)) delete next[entry.path];
      else next[entry.path] = { kind: 'boolean', value };
      return next;
    });
    if (actionError) setActionError(null);
  };

  const setSelectDraft = (entry: ConfigFieldEntry, value: unknown) => {
    if (!effective) return;
    const rawValue = configValueAt(effective, entry.path);
    setDrafts((prev) => {
      const next = { ...prev };
      if (Object.is(rawValue, value)) delete next[entry.path];
      else next[entry.path] = { kind: 'select', value };
      return next;
    });
    if (actionError) setActionError(null);
  };

  const saveForm = async () => {
    if (savingRef.current || saving || loading || !effective || !canWrite) {
      if (!canWrite) toast.show(TEST_MODE_NOTICE);
      return;
    }
    if (invalidCount > 0 || draftResult.changes.length === 0 || !stillHere()) return;
    savingRef.current = true;
    setSaving(true);
    setActionError(null);
    try {
      const result = await api.saveConfigPatch(profile, draftResult.changes, { baseline: effective });
      if (!stillHere()) return;
      setEffective(result.effective);
      setDrafts({});
      toast.show('保存しました');
      void loadAll('after-save');
    } catch (error) {
      if (!stillHere()) return;
      const mapped = toConfigLogsError(error);
      setActionError(configLogsErrorMessage(mapped));
      if (mapped.kind === 'not-applied') {
        // Show what the server actually kept instead of hiding the mismatch behind the old snapshot.
        try {
          const snapshot = await api.fetchConfig(profile);
          if (!stillHere()) return;
          setEffective(snapshot.effective);
          setExplicit(snapshot.explicit);
        } catch { /* the error above stays visible */ }
      }
    } finally {
      savingRef.current = false;
      if (aliveRef.current) setSaving(false);
    }
  };

  const readRaw = async () => {
    if (rawBusyRef.current || !stillHere()) return;
    rawBusyRef.current = true;
    setRawBusy(true);
    setRawError(null);
    const token = rawGate.next();
    try {
      const ok = await authorized('生の設定（Raw YAML）を表示する');
      if (!ok || !stillHere() || !rawGate.isCurrent(token)) return;
      const result = await api.fetchRaw(profile, true);
      if (!stillHere() || !rawGate.isCurrent(token)) return;
      setRaw(result);
      setYamlText(result.yaml);
      setRawHidden(AppState.currentState !== 'active');
      setRawError(null);
    } catch (error) {
      if (stillHere() && rawGate.isCurrent(token)) setRawError(configLogsErrorMessage(error));
    } finally {
      rawBusyRef.current = false;
      if (aliveRef.current) setRawBusy(false);
    }
  };

  const revealRaw = async () => {
    if (rawBusyRef.current || !stillHere()) return;
    if (!rawRef.current) {
      await readRaw();
      return;
    }
    rawBusyRef.current = true;
    setRawBusy(true);
    const token = rawGate.next();
    try {
      const ok = await authorized('生の設定（Raw YAML）を再表示する');
      if (ok && stillHere() && rawGate.isCurrent(token)) {
        setRawHidden(AppState.currentState !== 'active');
      }
    } finally {
      rawBusyRef.current = false;
      if (aliveRef.current) setRawBusy(false);
    }
  };

  const requestSaveRaw = async () => {
    if (!raw || rawHidden || rawBusyRef.current || savingRawRef.current || !canWrite || !stillHere()) return;
    if (yamlText === raw.yaml) return;
    rawBusyRef.current = true;
    setRawBusy(true);
    setRawError(null);
    try {
      const ok = await authorized('生の設定（Raw YAML）を保存する');
      if (!ok || !stillHere() || rawHidden || AppState.currentState !== 'active') return;
      setConfirmRaw(true);
    } finally {
      rawBusyRef.current = false;
      if (aliveRef.current) setRawBusy(false);
    }
  };

  const confirmSaveRaw = async () => {
    setConfirmRaw(false);
    if (!raw || savingRawRef.current || !canWrite || !stillHere()) return;
    const expected = raw;
    const text = yamlText;
    savingRawRef.current = true;
    setSavingRaw(true);
    setRawError(null);
    try {
      await api.saveRaw(profile, { expected, yamlText: text, stepUp: true, confirmed: true });
      if (!stillHere()) return;
      discardRaw();
      setTab('form');
      setDrafts({});
      setActionError(null);
      toast.show('保存しました');
      void loadAll('after-save');
    } catch (error) {
      if (!stillHere()) return;
      const mapped = toConfigLogsError(error);
      const message = configLogsErrorMessage(mapped);
      if (mapped.kind === 'conflict') {
        discardRaw();
        setRawError(message);
      } else {
        setRawError(message);
      }
    } finally {
      savingRawRef.current = false;
      if (aliveRef.current) setSavingRaw(false);
    }
  };

  const selectText = (entry: ConfigFieldEntry, value: unknown) => {
    const option = configSelectOptions(entry.field).find((item) => Object.is(item.value, value));
    return option ? option.label : configValueText(value, entry.secret);
  };

  const action = tab === 'form'
    ? {
      label: '保存',
      onPress: () => { void saveForm(); },
      disabled: !canWrite || saving || loading || invalidCount > 0 || draftResult.changes.length === 0,
      busy: saving,
    }
    : raw && !rawHidden
      ? {
        label: '保存',
        onPress: () => { void requestSaveRaw(); },
        disabled: !canWrite || savingRaw || rawBusy || rawHidden || !rawDirty || saving,
        busy: rawBusy || savingRaw,
      }
      : null;

  const yamlHeight = Math.min(520, Math.max(240, yamlText.split('\n').length * 21 + 30));

  return (
    <MockPage
      title="設定"
      subtitle={`${displayName}の設定・プロファイル ${profile}`}
      who={bot.row}
      onBack={requestBack}
      backLabel="戻る"
      act={action}
    >
      <SegmentedControl<Tab>
        label="設定の表示"
        track="seg"
        stretch
        options={[{ value: 'form', label: '設定' }, { value: 'raw', label: 'Raw YAML' }]}
        value={tab}
        onChange={requestTab}
      />

      {tab === 'form' ? (
        loading && !schema ? (
          <View accessible accessibilityLabel="設定を読み込んでいます" accessibilityState={{ busy: true }}
            style={{ minHeight: 240, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <Spinner size={24} />
            <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>読み込んでいます</Text>
          </View>
        ) : loadError && !schema ? (
          <EmptyState
            icon={unsupported ? 'info' : 'circle-alert'}
            title={unsupported ? '設定を利用できません' : '設定を読み込めませんでした'}
            body={loadError}
            style={{ paddingVertical: 36 }}
          >
            <PrimaryButton label="再試行" icon="refresh-cw" onPress={() => setReloadNonce((value) => value + 1)} style={{ marginTop: 16 }} />
          </EmptyState>
        ) : schema && effective ? (
          <>
            {!canWrite ? <NoticeBar icon="lock" text={TEST_MODE_NOTICE} style={{ marginTop: 12 }} /> : null}
            {actionError ? <NoticeBar icon="circle-alert" tone="warn" text={actionError} style={{ marginTop: 12 }} /> : null}
            {loadError ? <NoticeBar icon="circle-alert" tone="warn" text={loadError} style={{ marginTop: 12 }} /> : null}

            <View style={{ marginTop: 16 }}>
              <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>診断</Text>
              {issues.length === 0 ? (
                <Text style={{ marginTop: 4, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                  問題は見つかりませんでした。
                </Text>
              ) : (
                <View style={{ marginTop: 8, gap: 8 }}>
                  {issues.map((issue, index) => {
                    const view = formatConfigIssue(issue);
                    return (
                      <NoticeBar key={`${view.label}:${index}`} icon={view.tone === 'info' ? 'info' : 'shield-alert'}
                        tone={view.tone === 'info' ? undefined : 'warn'}
                        text={`${view.label}：${view.message}${view.hint ? `\n${view.hint}` : ''}`} />
                    );
                  })}
                </View>
              )}
            </View>

            <View style={{ marginTop: 16 }}>
              <TextField
                label="設定を検索"
                placeholder="名前や説明で検索"
                value={search}
                onChangeText={setSearch}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                right={search ? (
                  <Tap accessibilityLabel="検索を消す" onPress={() => setSearch('')}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <BotIcon name="circle-x" size={18} strokeWidth={2} color={theme.fg2} />
                  </Tap>
                ) : undefined}
              />
              <Text style={{ marginTop: 6, paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                {searchActive ? `${visibleFields}件が一致（全${totalFields}件）` : `全${totalFields}件`}
              </Text>
            </View>

            {draftCount > 0 ? (
              <View style={{ marginTop: 14, padding: 14, borderRadius: 18, backgroundColor: theme.fill, gap: 8 }}>
                <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>
                  {`未保存の変更 ${draftCount}件`}
                </Text>
                {searchActive ? (
                  <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                    検索で隠れている項目も含みます。
                  </Text>
                ) : null}
                {draftResult.views.map((view) => (
                  <View key={view.path} style={{ gap: 1 }}>
                    <Text style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 19, color: theme.fg }}>{view.path}</Text>
                    <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                      {`${view.before} → ${view.after}`}
                    </Text>
                  </View>
                ))}
                {invalidCount > 0 ? (
                  <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.warn }}>
                    {`入力に誤りがある項目が ${invalidCount}件あります。`}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {visibleGroups.length === 0 ? (
              <EmptyState icon="search" title="見つかりませんでした" body={'一致する設定はありません。\n別の言葉で検索してください。'}
                style={{ paddingVertical: 32 }} />
            ) : visibleGroups.map((group, groupIndex) => {
              const open = searchActive || (openCats[group.id] ?? groupIndex === 0);
              const modified = group.fields.reduce((count, field) => count + (changedPaths.has(field.path) ? 1 : 0), 0);
              return (
                <View key={group.id} style={{ marginTop: groupIndex === 0 ? 14 : 10 }}>
                  <Tap accessibilityRole="button" accessibilityLabel={`${group.label}、${group.fields.length}項目`}
                    accessibilityState={{ expanded: open }} disabled={searchActive}
                    onPress={() => setOpenCats((prev) => ({ ...prev, [group.id]: !open }))}
                    style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text accessibilityRole="header" style={{ flex: 1, ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
                      {group.label}
                    </Text>
                    {modified > 0 ? (
                      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.warn }}>{`変更 ${modified}`}</Text>
                    ) : null}
                    <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{`${group.fields.length}項目`}</Text>
                    <BotIcon name={open ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.4} color={theme.fg2} />
                  </Tap>
                  {open ? group.fields.map((entry, index) => {
                    const rawValue = configValueAt(effective, entry.path);
                    const source = configValueSource(effective, explicit, entry.path).text;
                    const draft = drafts[entry.path];
                    const error = draftResult.errors[entry.path];
                    const disabled = !canWrite || saving;
                    const first = index === 0;
                    const border = first ? null : { borderTopWidth: 1 as const, borderTopColor: theme.line };
                    return (
                      <View key={entry.path} style={border}>
                        {entry.kind === 'boolean' ? (
                          <>
                            <BooleanConfigRow entry={entry} sourceText={source} disabled={disabled}
                              value={draft?.kind === 'boolean' ? draft.value : rawValue === true}
                              onChange={(value) => setBooleanDraft(entry, value)} />
                            {error ? <View style={{ paddingBottom: 8 }}><FieldNote alert>{error}</FieldNote></View> : null}
                          </>
                        ) : entry.kind === 'select' ? (
                          <>
                            <SelectConfigRow entry={entry} sourceText={source} disabled={disabled}
                              valueText={selectText(entry, draft?.kind === 'select' ? draft.value : rawValue)}
                              hint="選択肢から値を選びます"
                              onPress={() => setSelectEntry(entry)} />
                            {error ? <View style={{ paddingBottom: 8 }}><FieldNote alert>{error}</FieldNote></View> : null}
                          </>
                        ) : entry.kind === 'complex' ? (
                          <SelectConfigRow entry={entry} sourceText={`${source}・Raw YAML で編集`} disabled={busy}
                            valueText={configValueText(rawValue, entry.secret)}
                            hint="Raw YAML のタブでファイル全体を編集します"
                            onPress={() => requestTab('raw')} />
                        ) : (
                          <ConfigTextField
                            entry={entry}
                            rawValue={rawValue}
                            draft={draft}
                            error={error}
                            disabled={disabled}
                            sourceText={source}
                            maskEpoch={maskEpoch}
                            profile={profile}
                            onChange={(text) => setTextDraft(entry, text)}
                          />
                        )}
                      </View>
                    );
                  }) : null}
                </View>
              );
            })}
          </>
        ) : null
      ) : (
        <View style={{ marginTop: 14, gap: 12 }}>
          {raw && !rawHidden ? (
            <>
              <NoticeBar icon="triangle-alert" tone="warn"
                text={`${maskRawPath(raw.path)} のファイル全体を置き換えます。コメントと書式は保持されません。`} />
              {!canWrite ? <NoticeBar icon="lock" text={TEST_MODE_NOTICE} /> : null}
              {rawError ? <NoticeBar icon="circle-alert" tone="warn" text={rawError} /> : null}
              <View style={{ gap: 6 }}>
                <Text selectable style={{ ...fontStyle('400', true), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
                  {maskRawPath(raw.path)}
                </Text>
                <View style={{ borderRadius: 18, backgroundColor: theme.codebg, padding: 14 }}>
                  <TextInput
                    multiline
                    editable={canWrite && !savingRaw && !rawBusy}
                    value={yamlText}
                    onChangeText={(text) => { setYamlText(text); if (rawError) setRawError(null); }}
                    accessibilityLabel={`${displayName}の Raw YAML`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    textAlignVertical="top"
                    style={{ height: yamlHeight, padding: 0, ...fontStyle('400', true), fontSize: 13, lineHeight: 21, color: theme.fg }}
                  />
                </View>
              </View>
              <Text style={{ paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 21, color: theme.fg2 }}>
                {rawDirty ? '未保存の変更があります。保存するとファイル全体が置き換わります。' : '変更はありません。'}
              </Text>
            </>
          ) : (
            <>
              <NoticeBar icon="triangle-alert" tone="warn"
                text="Raw YAML は設定ファイル全体を置き換えます。コメントと書式は保持されません。編集前からこの点に注意してください。" />
              {rawError ? <NoticeBar icon="circle-alert" tone="warn" text={rawError} /> : null}
              <View style={{ alignItems: 'flex-start' }}>
                <PrimaryButton
                  label={rawBusy ? '本人確認しています…' : raw && rawHidden ? '本人確認して再表示' : '本人確認して読み込む'}
                  icon="shield"
                  busy={rawBusy}
                  disabled={rawBusy}
                  onPress={() => void revealRaw()}
                />
              </View>
              <Text style={{ paddingHorizontal: 4, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                本人確認に成功したときだけ、サーバーの生の設定を表示します。画面を離れるかアプリを背景にすると表示を解除します。
              </Text>
            </>
          )}
        </View>
      )}

      <BottomSheet visible={selectEntry !== null} onClose={() => setSelectEntry(null)} title={selectEntry?.title ?? '選択'}>
        {selectEntry && effective ? (
          <View>
            <Text style={{ paddingHorizontal: 4, paddingBottom: 8, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
              {`${selectEntry.path}・${configValueSource(effective, explicit, selectEntry.path).text}`}
            </Text>
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {configSelectOptions(selectEntry.field).map((option, index) => {
                const rawValue = configValueAt(effective, selectEntry.path);
                const draft = drafts[selectEntry.path];
                const current = draft?.kind === 'select' ? draft.value : rawValue;
                const checked = Object.is(current, option.value);
                return (
                  <SheetRow
                    key={`${index}`}
                    lead={<BotIcon name="sliders-horizontal" size={20} strokeWidth={2} color={theme.fg2} />}
                    title={option.label}
                    checked={checked}
                    onPress={() => {
                      setSelectDraft(selectEntry, option.value);
                      setSelectEntry(null);
                    }}
                  />
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </BottomSheet>

      <ConfirmDialog
        visible={confirmRaw}
        title="Raw YAML を保存しますか？"
        body={`${raw ? maskRawPath(raw.path) : ''} のファイル全体を置き換えます。\nコメントと書式は保持されません。\nこの操作は元に戻せません。`}
        confirmLabel="保存"
        confirmIcon="check"
        onCancel={() => setConfirmRaw(false)}
        onConfirm={() => { void confirmSaveRaw(); }}
      />
      <ConfirmDialog
        visible={discardAsk !== null}
        title="変更を破棄しますか？"
        body={discardAsk === 'tab' ? '保存していない Raw YAML の変更は失われます。' : '保存していない設定の変更は失われます。'}
        confirmLabel="破棄する"
        confirmIcon="trash-2"
        onCancel={() => { setDiscardAsk(null); pendingActionRef.current = null; }}
        onConfirm={confirmDiscard}
      />
      {toast.node}
    </MockPage>
  );
}

/** Raw paths and values are shown only in this screen; keep a path from leaking a credential-shaped token. */
function maskRawPath(path: string): string {
  return configValueText(path);
}
