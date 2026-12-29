// D-BotEdit (#227): editing an existing Bot as the mock's PAGES.edit — a page with the Agent's face beside the
// heading (名前と説明を編集), a paper slab holding the name, description, SOUL.md, model, effort / skills / profile
// under 詳細設定, and a fixed bottom 保存. The model row opens a concise model sheet in this edit context (all
// usable models, favourites first, hidden ones behind ほかの N 件, or the app default) and saves the chosen model
// with the rest on 保存, keeping the expensive-model confirmation. Creating a Bot (no profile) goes straight to
// BotCreateScreen. Test mode stays read-only and the profile's SOUL.md still opens in its full-screen editor when
// the Gateway does not offer inline SOUL editing.
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as Components from '../../components';
import {
  BottomSheet, BrandMark, ConfirmDialog, Spinner, SwitchRow, Tap, TextField, hapticSelection,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { loadSoulDocument, saveSoulDocument } from '../../hermes/bots/soul-api';
import type { ProfilesDescribeResult } from '../../hermes/vendor/gateway-contract.generated';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { getPrefs, usePrefs, type ReasoningLevel } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import {
  getBotDesktopAutoStart, getProfileReasoning, modelOptions, setBotDesktopAutoStart, setBotModel, setProfileReasoning,
  shortModelName,
} from '../chat/logic/api';
import { botModelLabel, resolveBotModel } from '../chat/logic/bot-model';
import { clampEffortToModel, modelEfforts } from '../chat/logic/effort';
import { partitionProviderModels, sortProviders } from '../chat/logic/model-list';
import { SheetRow } from '../groups/group-parts';
import { BotIcon } from './bot-icons';
import { AreaField, CardRow, EffortRow, NoticeBar, QuietAction } from './bot-parts';
import { guardMessage, useBotActions } from './bot-actions';
import { canWriteProfile, TEST_MODE_NOTICE } from './guard-message';
import { DeleteBotDialog, ProfileDeletePendingDialog } from './BotMenuSheet';
import { useToast } from './Toast';
import { liveBotSession, useBot } from './use-bot';

const MockPage = Components.MockPage;
type ModelPick = { model: string; provider: string };
type AutoStartState =
  | { status: 'loading' }
  | { status: 'error'; reason: string }
  // A failed read-back leaves the saved value unknown, even when the user toggles back.
  | { status: 'ready'; loaded: boolean | null; value: boolean };
const modelKey = (choice: { provider: string; model: string }) => `${choice.provider}\0${choice.model}`;

/** The concise model sheet opened from the edit page: favourites first, current even when unlisted, all providers
 *  in the picker's order, hidden / long-tail models behind ほかの N 件, and a row for the app default. */
function ModelChoices({ options, selected, onPick, onDefault, onRetry, disabled, canPick }: {
  options: ReturnType<typeof useModelOptions>;
  selected: ModelPick | null;
  onPick: (choice: ModelPick) => void;
  onDefault: () => void;
  onRetry: () => void;
  disabled: boolean;
  canPick: boolean;
}) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const prefs = usePrefs();
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const curation = {
    favoriteModels: prefs.favoriteModels ?? [],
    hiddenModels: prefs.hiddenModels ?? [],
    hiddenProviders: prefs.hiddenProviders ?? [],
  };
  const groups = sortProviders(options.providers.filter((p) => (p.models?.length ?? 0) > 0), options.provider)
    .map((p) => ({ p, ...partitionProviderModels(p, curation) }))
    .sort((a, b) => Number(a.providerHidden) - Number(b.providerHidden));
  const allEntries = groups.flatMap(({ p, visible, hidden }) =>
    [...visible, ...hidden].map((model) => ({ model, provider: p.slug, providerName: p.name })));
  const seen = new Set(allEntries.map((entry) => modelKey(entry)));
  const chosen = selected && !seen.has(modelKey(selected))
    ? { ...selected, providerName: options.providers.find((p) => p.slug === selected.provider)?.name ?? selected.provider }
    : null;
  const shownEntries = needle
    ? allEntries.filter((entry) => `${entry.model} ${entry.provider} ${entry.providerName}`.toLowerCase().includes(needle))
    : groups.flatMap(({ p, visible, hidden }) =>
      [...visible, ...(all ? hidden : [])].map((model) => ({ model, provider: p.slug, providerName: p.name })));
  const base = [...(chosen && (!needle || `${chosen.model} ${chosen.provider} ${chosen.providerName}`.toLowerCase().includes(needle)) ? [chosen] : []), ...shownEntries];
  const favorites = new Set(curation.favoriteModels.map((ref) => modelKey(ref)));
  const ordered = [...base.filter((entry) => favorites.has(modelKey(entry))), ...base.filter((entry) => !favorites.has(modelKey(entry)))];
  const shown = new Set(ordered.map((entry) => modelKey(entry)));
  const rest = groups.reduce((n, group) => n + group.hidden.filter((model) => !shown.has(`${group.p.slug}\0${model}`)).length, 0);
  const pick = (choice: ModelPick) => { if (canPick && !disabled) { hapticSelection(); onPick(choice); } };

  if (options.loading && !options.providers.length) {
    return <View style={{ height: 96, alignItems: 'center', justifyContent: 'center' }}><Spinner size={18} /></View>;
  }

  return (
    <ScrollView style={{ maxHeight: height * 0.55 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <View style={{ marginBottom: 8 }}>
        <TextField label="モデルを検索" placeholder="モデルを検索" value={query} onChangeText={setQuery}
          returnKeyType="search" autoCorrect={false} autoCapitalize="none"
          right={query ? (
            <Tap accessibilityLabel="入力を消す" onPress={() => setQuery('')}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <BotIcon name="circle-x" size={18} strokeWidth={2} color={theme.fg2} />
            </Tap>
          ) : undefined} />
      </View>
      {!needle ? (
        <SheetRow
          lead={<BotIcon name="cpu" size={20} />}
          title="アプリの既定に合わせる"
          onPress={() => { if (canPick && !disabled) onDefault(); }}
        />
      ) : null}
      {ordered.map((entry) => (
        <SheetRow
          key={modelKey(entry)}
          lead={<BrandMark slug={entry.provider} name={entry.providerName} size={22} />}
          title={shortModelName(entry.model)}
          sub={entry.providerName}
          checked={selected?.model === entry.model && selected?.provider === entry.provider}
          onPress={() => pick(entry)}
        />
      ))}
      {rest > 0 && !all && !needle ? (
        <SheetRow lead={<BotIcon name="chevron-down" size={20} />} title={`ほかの ${rest} 件を表示`} onPress={() => setAll(true)} />
      ) : null}
      {needle && !ordered.length ? (
        <Text style={{ paddingHorizontal: 8, paddingVertical: 12, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          見つかりませんでした
        </Text>
      ) : null}
      {!ordered.length && !options.loading && !needle ? (
        <SheetRow lead={<BotIcon name="rotate-cw" size={20} />} title="再読み込み" onPress={onRetry} />
      ) : null}
      {options.error && !ordered.length && !needle ? (
        <Text style={{ paddingHorizontal: 8, paddingVertical: 8, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          モデルを読み込めませんでした。
        </Text>
      ) : null}
    </ScrollView>
  );
}

export function BotEditScreen({ navigation, route }: RootScreenProps<'BotEdit'>) {
  const routeProfile = route.params?.profile;
  if (!routeProfile) {
    const CreateScreen = loadCreateScreen();
    return <CreateScreen navigation={navigation} route={route} />;
  }
  return <EditProfile key={routeProfile} profile={routeProfile} navigation={navigation} />;
}

function EditProfile({ navigation, profile }: { navigation: RootScreenProps<'BotEdit'>['navigation']; profile: string }) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const bot = useBot(profile);
  const { configure, saveMeta, deleteBot } = useBotActions();
  const toast = useToast();
  const canWrite = canWriteProfile(profile);

  const [init] = useState(() => ({
    name: bot.name,
    desc: bot.row?.description || bot.meta.description || '',
  }));
  const [name, setName] = useState(init.name);
  const [desc, setDesc] = useState(init.desc);
  const [soul, setSoul] = useState('');
  const [soulInitial, setSoulInitial] = useState('');
  const [soulReady, setSoulReady] = useState(false);
  const [soulUnavailable, setSoulUnavailable] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [asking, setAsking] = useState(false);
  const [deletePending, setDeletePending] = useState<{ name: string; retryCommand: string | null } | null>(null);
  const [pin, setPin] = useState<Pick<ProfilesDescribeResult, 'name' | 'model'>>();
  const [modelPick, setModelPick] = useState<ModelPick | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [askModel, setAskModel] = useState<string | null>(null);
  const [defaultLoading, setDefaultLoading] = useState(false);
  const pendingModel = useRef<{ choice: ModelPick; effort: ReasoningLevel | null } | null>(null);
  const saving = useRef(false);
  // 思考: what the profile holds (an unset one thinks at Hermes' default, which config.get reports as medium)
  const loadedEffort = useRef<ReasoningLevel | null>(null);
  const [effort, setEffort] = useState<ReasoningLevel | null>(null);
  // 画面を自動起動: loaded/value are one snapshot, so a save started before the GET never writes a stale choice.
  const [autoStart, setAutoStart] = useState<AutoStartState>({ status: 'loading' });
  const options = useModelOptions(undefined, profile);
  const current = resolveBotModel(options, bot.row, pin?.name === profile ? pin.model : undefined);
  const selectedModel: ModelPick | null = modelPick ?? (current.state === 'selected' ? current.choice : null);
  const effortModel = selectedModel?.model ?? options.model ?? null;
  const effortProvider = selectedModel?.provider ?? options.provider;
  const allowed = modelEfforts(options, effortModel, effortProvider);
  const shownLabel = modelPick ? shortModelName(modelPick.model) : (current ? botModelLabel(current) : '既定のモデル');
  const shownProvider = modelPick?.provider ?? current?.choice?.provider;

  const n = name.trim(), d = desc.trim();

  useEffect(() => {
    let live = true;
    client.readRpc<ProfilesDescribeResult>('profiles.describe', { name: profile }).then((res) => {
      if (live) setPin({ name: res.name, model: res.model });
    }, () => {});
    return () => { live = false; };
  }, [client, profile]);

  useEffect(() => {
    let live = true;
    getProfileReasoning(client, profile).then((v) => {
      if (!live) return;
      loadedEffort.current = v;
      setEffort((e) => e ?? v); // a pick made while it loaded stays
    }, () => {});
    return () => { live = false; };
  }, [client, profile]);

  useEffect(() => {
    let live = true;
    setAutoStart({ status: 'loading' });
    getBotDesktopAutoStart(client, profile).then((v) => {
      if (live) setAutoStart({ status: 'ready', loaded: v, value: v });
    }, (e: unknown) => {
      if (live) setAutoStart({ status: 'error', reason: guardMessage(e) });
    });
    return () => { live = false; };
  }, [client, profile]);

  useEffect(() => {
    let live = true;
    setSoulReady(false);
    setSoulUnavailable(false);
    loadSoulDocument(client, profile).then((res) => {
      if (!live) return;
      if ('unsupported' in res) {
        setSoulUnavailable(true);
        return;
      }
      setSoul(res.text);
      setSoulInitial(res.text);
      setSoulReady(true);
    }, () => { if (live) setSoulUnavailable(true); });
    return () => { live = false; };
  }, [client, profile]);

  async function chooseDefaultModel() {
    if (defaultLoading || busy) return;
    setDefaultLoading(true);
    try {
      const app = await modelOptions(client);
      if (app.model && app.provider) {
        hapticSelection();
        setModelPick({ model: app.model, provider: app.provider });
        setModelOpen(false);
      } else toast.show('既定のモデルを取得できませんでした');
    } catch (e) {
      toast.show(guardMessage(e));
    } finally {
      setDefaultLoading(false);
    }
  }

  async function saveAutoStartIfChanged() {
    if (autoStart.status !== 'ready' || autoStart.value === autoStart.loaded) return;
    try {
      await setBotDesktopAutoStart(client, profile, autoStart.value);
      setAutoStart({ ...autoStart, loaded: autoStart.value });
    } catch (e) {
      setAutoStart({ ...autoStart, loaded: null });
      throw e;
    }
  }

  async function save(decision?: 'confirm' | 'skip') {
    if (saving.current) return;
    if (decision === 'skip') {
      setAskModel(null);
      pendingModel.current = null;
      navigation.goBack();
      return;
    }
    if (!n) {
      toast.show('名前を入力してください');
      return;
    }
    if (!canWrite) {
      toast.show(TEST_MODE_NOTICE);
      return;
    }
    setAskModel(null);
    saving.current = true;
    setBusy('save');
    try {
      if (decision === 'confirm') {
        const pending = pendingModel.current;
        if (!pending) {
          navigation.goBack();
          return;
        }
        const res = await setBotModel(client, profile, pending.choice.model, pending.choice.provider, { confirmExpensive: true });
        if (!res.ok) throw Error(res.confirmMessage || 'モデルを変更できませんでした');
        await Promise.allSettled([options.refreshAfterBotSave(pending.choice), client.refreshProfiles()]);
        if (pending.effort && pending.effort !== loadedEffort.current) {
          await setProfileReasoning(client, profile, pending.effort, liveBotSession.get(profile));
          loadedEffort.current = pending.effort;
        }
        pendingModel.current = null;
        navigation.goBack();
        return;
      }
      const chosen = modelPick ?? (current.state === 'selected' ? current.choice : null);
      const modelForEffort = chosen?.model ?? options.model ?? null;
      const providerForEffort = chosen?.provider ?? options.provider;
      const allowedNow = modelEfforts(options, modelForEffort, providerForEffort);
      // a level the (newly picked) model does not take is saved as the one shown for it
      const level = effort && allowedNow.length ? clampEffortToModel(effort, allowedNow, modelForEffort) : effort;
      const newEffort = level && level !== loadedEffort.current ? level : null;
      if (soulReady && soul !== soulInitial) {
        await saveSoulDocument(client, profile, soul);
        setSoulInitial(soul);
      }
      if (d !== init.desc.trim()) await configure(profile, { description: d });
      await saveMeta(profile, { title: n, description: d });
      await saveAutoStartIfChanged();
      const needsModel = !!modelPick && (current.state !== 'selected'
        || modelPick.model !== current.choice?.model || modelPick.provider !== current.choice?.provider);
      if (needsModel && modelPick) {
        const res = await setBotModel(client, profile, modelPick.model, modelPick.provider, { confirmExpensive: false });
        if (!res.ok) {
          pendingModel.current = { choice: modelPick, effort: newEffort };
          setAskModel(res.confirmMessage);
          return;
        }
        await Promise.allSettled([options.refreshAfterBotSave(modelPick), client.refreshProfiles()]);
      }
      if (newEffort) {
        await setProfileReasoning(client, profile, newEffort, liveBotSession.get(profile));
        loadedEffort.current = newEffort;
      }
      navigation.goBack();
    } catch (e) {
      toast.show(guardMessage(e));
    } finally {
      saving.current = false;
      setBusy(null);
    }
  }

  const leaveDeleted = () => navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'home', { screen: 'BotsHome', pop: true }));
  const remove = () => {
    setAsking(false);
    if (!canWrite) {
      toast.show(TEST_MODE_NOTICE);
      return;
    }
    const name = bot.name;
    setBusy('delete');
    deleteBot(profile).then(
      (outcome) => {
        if (outcome?.settlementPending) {
          setBusy(null);
          setDeletePending({ name, retryCommand: outcome.retryCommand });
          return;
        }
        leaveDeleted();
      },
      (e: unknown) => {
        toast.show(guardMessage(e));
        setBusy(null);
      },
    );
  };

  const lockedFields = !canWrite || busy !== null;

  return (
    <MockPage
      title="名前と説明を編集"
      who={bot.row}
      close
      onBack={() => navigation.goBack()}
      backLabel="編集をやめる"
      act={{
        label: '保存',
        onPress: () => { void save(); },
        disabled: !n || !canWrite || busy !== null,
        busy: busy === 'save',
      }}
    >
      {!canWrite ? <NoticeBar icon="lock" text={TEST_MODE_NOTICE} style={{ marginBottom: 12 }} /> : null}

      <TextField label="名前" value={name} onChangeText={setName} placeholder="例: コハル" maxLength={64}
        returnKeyType="next" editable={!lockedFields} />

      <View style={{ marginTop: 14 }}>
        <AreaField variant="paper" label="説明" height={52} value={desc} onChangeText={setDesc}
          placeholder="この Agent は何を手伝いますか？" editable={!lockedFields} />
        <Text style={{ marginTop: 6, paddingHorizontal: 4, ...fontStyle(), fontSize: 14, lineHeight: 24, color: theme.fg2 }}>
          タスクの割り当てや、依頼先の選択に使われます。
        </Text>
      </View>

      <View style={{ marginTop: 14 }}>
        {soulUnavailable ? (
          <CardRow paper first icon="book-open" label="性格とルール" value="SOUL.md"
            disabled={!!busy} onPress={() => navigation.navigate('BotSoul', { profile })} />
        ) : (
          <AreaField variant="paper" mono label="性格とルール（SOUL.md）" height={176} value={soul} onChangeText={setSoul}
            editable={canWrite && soulReady && busy !== 'save'}
            placeholder={soulReady ? '例：結論から手短に答える。' : '読み込んでいます'} />
        )}
      </View>

      <View style={{ marginTop: 16 }}>
        <CardRow paper first icon="brain" label="モデル" note={shownProvider}
          value={shownLabel} valueMono
          onPress={() => { if (!busy) setModelOpen(true); }} />
      </View>

      <View style={{ marginTop: 18, borderTopWidth: 1, borderTopColor: theme.line }}>
        <PressableFold title="詳細設定" open={advanced} onPress={() => setAdvanced((open) => !open)} />
        {advanced ? (
          <View style={{ paddingBottom: 8 }}>
            <EffortRow paper model={effortModel} allowed={allowed} value={effort} onChange={setEffort} />
            <SwitchRow
              label="画面を自動起動"
              description={autoStart.status === 'loading' ? '設定を読み込んでいます…'
                : autoStart.status === 'error' ? autoStart.reason
                : '画面操作が必要なときに仮想デスクトップを自動で起動します'}
              value={autoStart.status === 'ready' && autoStart.value}
              disabled={lockedFields || autoStart.status !== 'ready'}
              onValueChange={(value) => {
                if (!lockedFields && autoStart.status === 'ready') setAutoStart({ ...autoStart, value });
              }}
            />
            <CardRow paper icon="tools" label="スキルとツール" value="スキル、ツール、MCP"
              onPress={() => navigation.navigate('Skills', { profile })} />
            {!soulUnavailable ? (
              <CardRow paper icon="book-open" label="SOUL.md を開く" onPress={() => navigation.navigate('BotSoul', { profile })} disabled={!!busy} />
            ) : null}
            <CardRow paper icon="folder" label="プロファイル" value={profile} valueMono />
          </View>
        ) : null}
      </View>

      <View style={{ marginTop: 14 }}>
        <QuietAction icon="trash-2" danger label="Agent を削除" busy={busy === 'delete'}
          disabled={!canWrite || !!busy} onPress={() => setAsking(true)} />
      </View>

      <BottomSheet title="モデル" avoidKeyboard visible={modelOpen} onClose={() => setModelOpen(false)}>
        <ModelChoices
          options={options}
          selected={selectedModel}
          canPick={canWrite && busy === null}
          disabled={defaultLoading || busy === 'save'}
          onPick={(choice) => { setModelPick(choice); setModelOpen(false); }}
          onDefault={() => { void chooseDefaultModel(); }}
          onRetry={() => { void options.refresh(); }}
        />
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
      <DeleteBotDialog visible={asking} name={bot.name} onCancel={() => setAsking(false)} onConfirm={remove} />
      <ProfileDeletePendingDialog visible={deletePending != null} name={deletePending?.name ?? bot.name}
        retryCommand={deletePending?.retryCommand ?? null}
        onClose={() => { setDeletePending(null); leaveDeleted(); }} />
      {toast.node}
    </MockPage>
  );
}

/** The mock's 詳細設定 fold: a 58 dp header with a chevron. */
function PressableFold({ title, open, onPress }: { title: string; open: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} onPress={onPress}
      style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{title}</Text>
      <BotIcon name={open ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.4} color={theme.fg2} />
    </Tap>
  );
}

// The create flow lives in its own module: it imports Skia, RNGH and Reanimated for the new face
// carousel / freehand canvas, which profile editing does not load (and keeps edit tests lightweight).
function loadCreateScreen() {
  return (require('./BotCreateScreen') as typeof import('./BotCreateScreen')).BotCreateScreen;
}
