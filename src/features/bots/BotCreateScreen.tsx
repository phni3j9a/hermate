// The new-Agent creation screen (#227): design/mock/js/create.js + README.
// A horizontal ring of the 12 LINE-order faces (drawn shapes join the ring), live 8-colour choice,
// the centred face's colour as the page surface, and the mock's bottom paper form: 名前 → 担当する仕事 →
// 追加する, with 詳細設定 folded below (性格とルール / favourite model pills + all models + 思考 / skill
// inheritance from up to 5 Agents with skills). The reusable Skia freehand canvas keeps the existing
// create/resume/expensive-model confirmation flow, and a chosen source Agent's skills are inherited once.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BotFace, BottomSheet, ConfirmDialog, CrewPicker, FieldNote, HeaderBack, HeaderCircleButton, PillButton, PillRow,
  PrimaryButton, ScreenHeader, Spinner, SwitchRow, Tap, faceOf, hapticSelection, useKeyboardHeight,
} from '../../components';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import {
  botProfileIdentity, PROFILE_NAME_PROBLEMS, profileNameProblem, type BotMeta,
} from '../../hermes/bots/bot-meta';
import {
  formatSkillInheritanceResult, inheritSkills, type SkillInheritanceResult,
} from '../../hermes/bots/skill-inheritance';
import { normalizeOutline } from '../../components/face-shapes';
import type { ProfilesDescribeResult } from '../../hermes/vendor/gateway-contract.generated';
import type { ProfileRow } from '../../hermes/transport/client';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { usePrefs, type ReasoningLevel } from '../../storage/prefs-store';
import { agentSurface, fontStyle, normalizeAgentColor, useTheme } from '../../theme';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { setBotDesktopAutoStart, setBotModel, setProfileReasoning, shortModelName } from '../chat/logic/api';
import { clampEffortToModel, modelEfforts } from '../chat/logic/effort';
import { AgentColorPicker } from './agent-color-picker';
import { guardMessage, useBotActions } from './bot-actions';
import { EffortRow, NoticeBar } from './bot-parts';
import { DraftModelList, type ModelChoice } from './draft-model-list';
import { LookCarousel, LookGlyph, type LookCarouselHandle } from './look-carousel';
import type { LookBirth } from './look-birth';
import {
  addDrawnLook, applyLookColor, initialLook, lookFormLabel, type LookEntry,
} from './look-logic';
import { StrokeCanvas, type StrokeCanvasResult } from './stroke-canvas';
import { useToast } from './Toast';

interface DoneState {
  profile: string;
  name: string;
  entry: LookEntry;
  inheritance?: { result: SkillInheritanceResult } | { error: string };
}

function useSkillSources(rows: readonly ProfileRow[], active: boolean) {
  const client = useHermesClient();
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const namesKey = rows.map((row) => row.name).join('\n');
  const [state, setState] = useState<{ loading: boolean; loadedKey: string; sources: ProfileRow[] }>({
    loading: false, loadedKey: '', sources: [],
  });
  useEffect(() => {
    if (!active) return;
    let live = true;
    setState((prev) => ({ ...prev, loading: true }));
    void Promise.all(rowsRef.current.map(async (row) => {
      try {
        const count = row.skill_count ?? (await client.readRpc<ProfilesDescribeResult>('profiles.describe', { name: row.name })).skills?.length ?? 0;
        return count > 0 ? row : null;
      } catch {
        return null;
      }
    })).then((results) => {
      if (!live) return;
      setState({
        loading: false, loadedKey: namesKey,
        sources: results.filter((row): row is ProfileRow => row !== null).slice(0, 5),
      });
    }, () => {
      if (live) setState({ loading: false, loadedKey: namesKey, sources: [] });
    });
    return () => { live = false; };
  }, [client, namesKey, active]);
  return {
    loading: (active && state.loadedKey !== namesKey) || state.loading,
    sources: state.loadedKey === namesKey ? state.sources : [],
  };
}

export function BotCreateScreen({ navigation }: RootScreenProps<'BotEdit'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const topInset = insets.top ?? 0;
  const bottomInset = insets.bottom ?? 0;
  const { height: windowHeight = 780 } = useWindowDimensions();
  const client = useHermesClient();
  const profiles = useProfiles();
  const prefs = usePrefs();
  const toast = useToast();
  const { saveMeta, createBot } = useBotActions();
  const options = useModelOptions();
  const initial = useState(() => initialLook(profiles))[0];

  const [entries, setEntries] = useState<LookEntry[]>(initial.entries);
  const [selected, setSelected] = useState(initial.startIndex);
  const [hue, setHue] = useState<string | null>(null);
  const [mode, setMode] = useState<'pick' | 'draw'>('pick');
  const [drawing, setDrawing] = useState(false);
  const [rejectMessage, setRejectMessage] = useState<string | null>(null);
  const [hintVisible, setHintVisible] = useState(true);
  const [birth, setBirth] = useState<LookBirth | null>(null);
  const carouselRef = useRef<LookCarouselHandle>(null);

  const [name, setName] = useState('');
  const [nameFocused, setNameFocused] = useState(false);
  const [role, setRole] = useState('');
  const [soul, setSoul] = useState('');
  const [autoStart, setAutoStart] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [choice, setChoice] = useState<ModelChoice | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [effort, setEffort] = useState<ReasoningLevel | null>('medium');
  const loadedEffort = useRef<ReasoningLevel | null>('medium');
  const [inheritFrom, setInheritFrom] = useState('');
  const skillState = useSkillSources(profiles, advanced);
  const [busy, setBusy] = useState<'save' | null>(null);
  const [askModel, setAskModel] = useState<string | null>(null);
  const [done, setDone] = useState<DoneState | null>(null);
  const made = useRef<string | null>(null);
  const inheritedFor = useRef<string | null>(null);
  // Undefined until the first attempt, null once verified. Keep the result across model retries.
  const [autoStartResult, setAutoStartResult] = useState<string | null>();
  const saving = useRef(false);

  const current = entries[selected] ?? entries[0]!;
  const pageBg = agentSurface(current.color, theme);
  const hasMine = entries.some((entry) => entry.form === 'mine');
  const n = name.trim(), d = role.trim();
  const { slug, title } = botProfileIdentity(n);
  const nameProblem = n && slug !== made.current ? profileNameProblem(slug, profiles.map((row) => row.name)) : null;
  const badName = !!nameProblem;
  const blocked = TEST_PROFILE_ONLY ? 'テストモードでは追加できません' : null;
  const keyboard = useKeyboardHeight();
  const lockedFields = busy === 'save' || !!made.current || !!blocked;
  const botModel = choice?.model ?? options.model;
  const allowed = modelEfforts(options, botModel, choice?.provider ?? options.provider);
  const favorites = (prefs?.favoriteModels ?? []).map((ref) => ({ ...ref }));
  const selectedOutside = choice && !favorites.some((ref) => ref.provider === choice.provider && ref.model === choice.model)
    ? choice : null;
  const modelOptions = [
    ...favorites.map((ref) => ({ value: `${ref.provider}\0${ref.model}`, label: shortModelName(ref.model) })),
    ...(selectedOutside ? [{ value: `${selectedOutside.provider}\0${selectedOutside.model}`, label: shortModelName(selectedOutside.model) }] : []),
  ];
  const modelValue = choice ? `${choice.provider}\0${choice.model}` : '';
  const formMaxHeight = Math.min(windowHeight * 0.66, 580);
  const detailsToggle = (
    <Tap
      accessibilityRole="button"
      accessibilityState={{ expanded: advanced }}
      accessibilityLabel="詳細設定"
      onPress={() => setAdvanced((open) => !open)}
      style={{ marginTop: 10, minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>詳細設定</Text>
      <AppIcon name={advanced ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.6} color={theme.fg2} />
    </Tap>
  );

  useEffect(() => {
    if (!made.current && !skillState.loading && inheritFrom && !skillState.sources.some((source) => source.name === inheritFrom)) {
      setInheritFrom('');
    }
  }, [skillState.loading, skillState.sources, inheritFrom]);

  const selectForm = useCallback((index: number) => {
    setSelected(index);
  }, []);
  const interactionStart = useCallback(() => {
    setHintVisible(false);
  }, []);

  function pickModel(value: string) {
    const ref = [...favorites, ...(selectedOutside ? [selectedOutside] : [])]
      .find((item) => `${item.provider}\0${item.model}` === value);
    if (!ref) return;
    hapticSelection();
    setChoice({ model: ref.model, provider: ref.provider });
  }

  async function saveAutoStart(profile: string) {
    const error = await setBotDesktopAutoStart(client, profile, autoStart).then(() => null, guardMessage);
    setAutoStartResult(error);
    return error;
  }

  async function save(modelDecision?: 'confirm' | 'skip') {
    if (saving.current || busy || done) return;
    if (blocked) {
      toast.show(blocked);
      return;
    }
    const entry = entries[selected] ?? entries[0];
    if (!entry || !n || badName) return;
    setAskModel(null);
    saving.current = true;
    setBusy('save');
    try {
      const level = effort && allowed.length ? clampEffortToModel(effort, allowed, botModel) : effort;
      const newEffort = level && level !== loadedEffort.current ? level : null;
      const outline = entry.form === 'mine' && entry.outline ? normalizeOutline(entry.outline) : undefined;
      if (entry.form === 'mine' && !outline) throw Error('描いた形を読み取れませんでした');
      const look: Partial<BotMeta> = {
        custom: true,
        color: entry.color,
        ...(outline
          ? { outline: [...outline], shape: undefined }
          : { shape: entry.form, outline: undefined }),
      };
      made.current ??= await createBot({ name: n, description: d, soul: soul.trim() });
      if (!modelDecision) {
        await saveMeta(made.current, { ...look, created: Date.now(), description: d, title });
        if (newEffort) await setProfileReasoning(client, made.current, newEffort);
      }
      const autoStartError = autoStartResult === undefined ? await saveAutoStart(made.current) : autoStartResult;
      if (choice && modelDecision !== 'skip') {
        const result = await setBotModel(client, made.current, choice.model, choice.provider, { confirmExpensive: modelDecision === 'confirm' });
        if (!result.ok) {
          setAskModel(result.confirmMessage);
          return;
        }
        await client.refreshProfiles().catch(() => {});
      }
      const profile = made.current;
      let inheritance: DoneState['inheritance'];
      if (inheritFrom && inheritedFor.current !== profile) {
        inheritedFor.current = profile;
        try {
          inheritance = { result: await inheritSkills(client, inheritFrom, profile) };
          await client.refreshProfiles().catch(() => {});
        } catch (e) {
          inheritance = { error: e instanceof Error ? e.message : String(e) };
        }
      }
      if (inheritance || autoStartError) {
        setDone({
          profile,
          name: n,
          entry: { ...entry, ...(outline ? { outline: [...outline] } : {}) },
          inheritance,
        });
        return;
      }
      navigation.goBack();
    } catch (e) {
      toast.show(guardMessage(e));
    } finally {
      saving.current = false;
      setBusy(null);
    }
  }

  async function retryAutoStart() {
    if (saving.current || busy || !made.current || !autoStartResult) return;
    saving.current = true;
    setBusy('save');
    try {
      await saveAutoStart(made.current);
    } finally {
      saving.current = false;
      setBusy(null);
    }
  }

  function completeDraw(result: StrokeCanvasResult) {
    try {
      const added = addDrawnLook(entries, selected, result.shape.shape, hue);
      setBirth(result.shape);
      setEntries(added.entries);
      setSelected(added.index);
      setMode('pick');
      setDrawing(false);
      setRejectMessage(null);
      setHintVisible(false);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : '描いた形を読み取れませんでした');
    }
  }

  function drawFromStart() {
    if (blocked || busy === 'save') return;
    setBirth(null);
    setRejectMessage(null);
    setMode('draw');
  }

  const autoStartNotice = autoStartResult ? (
    <NoticeBar tone="warn" icon="circle-alert"
      text={`エージェントは作成済みです。${autoStartResult}。再試行するか、あとから編集画面で変更できます。`}
      action={done ? undefined : '再試行'} onAction={() => void retryAutoStart()}
      style={{ marginTop: 12, alignSelf: 'stretch' }} />
  ) : null;

  if (done) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView contentContainerStyle={{
          paddingHorizontal: 16, paddingTop: topInset + 68, paddingBottom: 28 + bottomInset, alignItems: 'center',
        }}>
          <BotFace
            name={done.entry.form === 'mine' ? faceOf(done.profile) : done.entry.form}
            size={104}
            color={done.entry.color}
            outline={done.entry.form === 'mine' ? done.entry.outline : undefined}
          />
          <Text accessibilityRole="header" style={{ marginTop: 14, textAlign: 'center', ...fontStyle('700'), fontSize: 22, lineHeight: 30, color: theme.fg }}>
            {`${done.name || done.profile} を追加しました`}
          </Text>
          {done.inheritance ? (
            <View style={{ marginTop: 20, alignSelf: 'stretch', padding: 16, gap: 8, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elevSoft }}>
              <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>スキルの引き継ぎ</Text>
              <Text
                accessibilityLiveRegion="polite"
                style={{
                  ...fontStyle('400'), fontSize: 14, lineHeight: 22,
                  color: 'error' in done.inheritance ? theme.warn : theme.fg,
                }}
              >{'result' in done.inheritance
                ? formatSkillInheritanceResult(done.inheritance.result)
                : `スキルを引き継げませんでした。\n${done.inheritance.error}`}</Text>
            </View>
          ) : null}
          {autoStartNotice}
          {autoStartResult ? (
            <PrimaryButton label="再試行" busy={busy === 'save'} disabled={busy === 'save'}
              onPress={() => void retryAutoStart()} style={{ marginTop: 12, alignSelf: 'stretch' }} />
          ) : null}
          <PrimaryButton label="一覧へ" tone={autoStartResult ? 'quiet' : 'default'} disabled={busy === 'save'}
            onPress={() => navigation.goBack()} style={{ marginTop: autoStartResult ? 10 : 20, alignSelf: 'stretch' }} />
        </ScrollView>
        <ScreenHeader title="新しいエージェント" left={<HeaderBack label="一覧に戻る" onPress={() => navigation.goBack()} />} />
      </View>
    );
  }

  const header = (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute', zIndex: 10, top: 0, left: 0, right: 0,
        paddingTop: topInset + 4, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8,
      }}
    >
      {mode === 'pick' ? (
        <HeaderCircleButton icon="x" label="キャンセル" onPress={() => navigation.goBack()} />
      ) : (
        <HeaderBack label="戻る" onPress={() => { setMode('pick'); setRejectMessage(null); }} />
      )}
      {mode === 'pick' ? (
        <>
          <Text numberOfLines={1} accessibilityRole="header"
            style={{ flex: 1, marginLeft: 2, ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg }}>
            新しいエージェント
          </Text>
          <Tap
            accessibilityLabel={hasMine ? '描き直す' : '自分で描く'}
            accessibilityState={{ disabled: !!blocked || busy === 'save' }}
            disabled={!!blocked || busy === 'save'}
            onPress={drawFromStart}
            style={{
              height: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: theme.fill,
              flexDirection: 'row', alignItems: 'center', gap: 6,
            }}
          >
            <AppIcon name="pencil" size={16} strokeWidth={2.2} color={theme.fg} />
            <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{hasMine ? '描き直す' : '自分で描く'}</Text>
          </Tap>
        </>
      ) : <View style={{ flex: 1 }} />}
    </View>
  );

  if (mode === 'draw') {
    return (
      <View style={{ flex: 1, backgroundColor: pageBg }}>
        <StrokeCanvas
          style={StyleSheet.absoluteFill}
          inkColor={theme.fg}
          onDrawingChange={setDrawing}
          onComplete={completeDraw}
          onReject={(message) => {
            setDrawing(false);
            setRejectMessage(message);
            toast.show(message);
          }}
        />
        {header}
        <View pointerEvents="none" style={{
          position: 'absolute', zIndex: 2, left: 22, right: 22, bottom: 98 + bottomInset, opacity: drawing ? 0 : 1,
        }}>
          <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 34, lineHeight: 43, letterSpacing: -0.6, color: theme.fg }}>
            一筆で、エージェントを描く
          </Text>
          <Text style={{ marginTop: 8, ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>
            どんな形でも構いません。指を離すと動きます。
          </Text>
          {rejectMessage ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
              style={{ marginTop: 8, ...fontStyle('600'), fontSize: 14, lineHeight: 22, color: theme.warn }}>
              {rejectMessage}
            </Text>
          ) : null}
        </View>
        <View style={{ position: 'absolute', zIndex: 2, left: 22, right: 22, bottom: 26 + bottomInset }}>
          <PrimaryButton label="形の一覧から選ぶ" tone="quiet" onPress={() => { setMode('pick'); setRejectMessage(null); }} />
        </View>
        {toast.node}
      </View>
    );
  }

  const fieldLabel = { ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg } as const;
  const noteText = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: pageBg }}>
      {header}
      <View style={{ flex: 1, paddingTop: topInset + 54 }}>
        <View style={keyboard ? { height: 0, overflow: 'hidden' } : { flex: 1, minHeight: 100, zIndex: birth ? 1 : 0 }}>
          <LookCarousel
            ref={carouselRef}
            entries={entries}
            initialIndex={selected}
            onSelect={selectForm}
            onInteractionStart={interactionStart}
            birth={birth}
            onBirthDone={() => setBirth(null)}
            disabled={!!blocked || busy === 'save'}
            style={{ flex: 1 }}
          />
          <Tap
            accessibilityRole="button"
            accessibilityLabel="前の形"
            accessibilityState={{ disabled: !!blocked }}
            disabled={!!blocked || busy === 'save'}
            onPress={() => { setHintVisible(false); carouselRef.current?.step(-1); }}
            style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 56, alignItems: 'center', justifyContent: 'center' }}
          >
            <View style={{ transform: [{ rotate: '180deg' }] }}>
              <AppIcon name="chevron-right" size={26} strokeWidth={2.2} color={theme.fg2} />
            </View>
          </Tap>
          <Tap
            accessibilityRole="button"
            accessibilityLabel="次の形"
            accessibilityState={{ disabled: !!blocked }}
            disabled={!!blocked || busy === 'save'}
            onPress={() => { setHintVisible(false); carouselRef.current?.step(1); }}
            style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 56, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name="chevron-right" size={26} strokeWidth={2.2} color={theme.fg2} />
          </Tap>
        </View>

        {!keyboard && !advanced ? (
          <View style={{ paddingHorizontal: 14, paddingBottom: 12, gap: 2 }}>
            <Text style={{
              textAlign: 'center', ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg,
              opacity: hintVisible ? 1 : 0,
            }}>
              左右にスワイプして形を選択
            </Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="形" style={{ flexDirection: 'row', paddingHorizontal: 2, height: 44 }}>
              {entries.map((entry, index) => {
                const on = index === selected;
                return (
                  <Tap
                    key={entry.key}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    disabled={!!blocked || busy === 'save'}
                    accessibilityLabel={lookFormLabel(entry.form)}
                    onPress={() => {
                      hapticSelection();
                      setHintVisible(false);
                      carouselRef.current?.goTo(index);
                    }}
                    style={{ flex: 1, minWidth: 0, height: 44, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <LookGlyph entry={entry} size={on ? 27 : 19} color={theme.fg} />
                  </Tap>
                );
              })}
            </View>
            <AgentColorPicker
              value={current.color}
              ringColor={pageBg}
              disabled={!!blocked || busy === 'save'}
              onChange={(color) => {
                const light = normalizeAgentColor(color) ?? color;
                setHue(light);
                setEntries((list) => applyLookColor(list, light));
              }}
            />
          </View>
        ) : null}
        <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={styles.srOnly}>
          {`形: ${lookFormLabel(current.form)}`}
        </Text>

        <View style={{
          ...(keyboard ? { flex: 1 } : { maxHeight: formMaxHeight, flexShrink: 1 }), borderTopLeftRadius: 34, borderTopRightRadius: 34,
          backgroundColor: theme.surface, overflow: 'hidden',
        }}>
          <ScrollView
            style={{ flexShrink: 1 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 22, paddingTop: 20, paddingBottom: 2 }}
          >
            {blocked ? <NoticeBar icon="lock" text={blocked} style={{ marginBottom: 12 }} /> : null}
            <TextInput
              value={name}
              onChangeText={setName}
              onFocus={() => setNameFocused(true)}
              onBlur={() => setNameFocused(false)}
              placeholder="名前"
              placeholderTextColor={theme.fg2}
              accessibilityLabel="名前"
              maxLength={64}
              editable={!lockedFields}
              returnKeyType="next"
              cursorColor={theme.fg}
              selectionColor={theme.badge}
              style={{
                width: '100%', paddingVertical: 4, ...fontStyle('700'), fontSize: 28, lineHeight: 36, letterSpacing: -0.56,
                color: theme.fg, borderBottomWidth: 2, borderBottomColor: nameFocused ? theme.fg : 'transparent',
              }}
            />
            {nameProblem ? (
              <View style={{ marginTop: 6 }}>
                <FieldNote alert icon={<AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />}>
                  {PROFILE_NAME_PROBLEMS[nameProblem]}
                </FieldNote>
              </View>
            ) : null}
            <TextInput
              value={role}
              onChangeText={setRole}
              placeholder="担当する仕事"
              placeholderTextColor={theme.fg2}
              accessibilityLabel="担当する仕事"
              editable={!lockedFields}
              multiline
              textAlignVertical="top"
              cursorColor={theme.fg}
              selectionColor={theme.badge}
              style={{
                width: '100%', marginTop: 12, minHeight: 76, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 18,
                backgroundColor: theme.fill, ...fontStyle(), fontSize: 16, lineHeight: 25, color: theme.fg,
              }}
            />

            {advanced ? detailsToggle : null}
            {advanced ? (
              <View style={{ paddingTop: 2, paddingBottom: 8 }}>
                <Text style={{ ...fieldLabel, marginTop: 12, marginBottom: 6 }}>性格とルール</Text>
                <TextInput
                  value={soul}
                  onChangeText={setSoul}
                  placeholder="ルールや話し方など"
                  placeholderTextColor={theme.fg2}
                  accessibilityLabel="性格とルール"
                  editable={!lockedFields}
                  multiline
                  textAlignVertical="top"
                  cursorColor={theme.fg}
                  selectionColor={theme.badge}
                  style={{
                    width: '100%', minHeight: 96, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 18,
                    backgroundColor: theme.fill, ...fontStyle(), fontSize: 16, lineHeight: 25, color: theme.fg,
                  }}
                />

                <Text style={{ ...fieldLabel, marginTop: 12, marginBottom: 2 }}>モデル</Text>
                {modelOptions.length ? (
                  <PillRow
                    label="モデル"
                    options={modelOptions}
                    value={modelValue}
                    onChange={pickModel}
                    disabled={!!blocked || busy === 'save'}
                  />
                ) : null}
                <PillButton
                  label="すべてのモデル"
                  disabled={!!blocked || busy === 'save'}
                  onPress={() => setModelOpen(true)}
                  style={{ alignSelf: 'flex-start', marginTop: 2 }}
                />
                {!favorites.length && !choice ? (
                  <Text style={{ paddingHorizontal: 4, ...noteText }}>お気に入りのモデルはありません。「すべてのモデル」から選べます。</Text>
                ) : null}
                <View style={{ marginTop: 6 }}>
                  <EffortRow model={botModel} allowed={allowed} value={effort} onChange={setEffort} />
                </View>

                <View style={{ marginTop: 6 }}>
                  <SwitchRow
                    label="画面を自動起動"
                    description="画面操作が必要なときに仮想デスクトップを自動で起動します"
                    value={autoStart}
                    onValueChange={setAutoStart}
                    disabled={lockedFields}
                  />
                </View>

                <Text style={{ ...fieldLabel, marginTop: 12, marginBottom: 6 }}>スキルを引き継ぐ</Text>
                {skillState.loading && !skillState.sources.length ? (
                  <View style={{ height: 44, justifyContent: 'center' }}><Spinner size={16} /></View>
                ) : skillState.sources.length ? (
                  <CrewPicker label="スキルを引き継ぐ" profiles={skillState.sources} value={inheritFrom}
                    disabled={!!blocked || busy === 'save'} onChange={(profile) => {
                      hapticSelection();
                      setInheritFrom(profile === inheritFrom ? '' : profile);
                    }} />
                ) : (
                  <Text style={{ paddingHorizontal: 4, ...noteText }}>スキルを持つ Agent がいません。</Text>
                )}
              </View>
            ) : null}
          </ScrollView>
          <View style={{ paddingHorizontal: 22, paddingTop: 12, paddingBottom: 14 + bottomInset }}>
            {!busy && !askModel ? autoStartNotice : null}
            <PrimaryButton
              label={made.current ? '残りの設定を保存' : '追加する'}
              busy={busy === 'save'}
              disabled={!!blocked || !n || badName || busy === 'save'}
              onPress={() => void save()}
              style={{ height: 58, borderRadius: 29 }}
            />
            {!advanced ? detailsToggle : null}
          </View>
        </View>
      </View>

      <BottomSheet title="モデル" visible={modelOpen} onClose={() => setModelOpen(false)}>
        <DraftModelList choice={choice} pick={(picked) => { hapticSelection(); setChoice(picked); setModelOpen(false); }} />
      </BottomSheet>
      <ConfirmDialog
        visible={askModel != null}
        title="モデルを変更しますか？"
        body={askModel ?? ''}
        confirmLabel="変更"
        confirmIcon="check"
        onCancel={() => void save('skip')}
        onConfirm={() => void save('confirm')}
      />
      {toast.node}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden' },
});
