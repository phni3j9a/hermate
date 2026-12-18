// D-BotEdit: create a Bot (no profile) or edit one — its look, name, description and role, its model and capabilities,
// and (edit) deleting it. The look is drafted in avatar-draft.ts so the Avatar screen can change it before saving.
// While the face is not fixed it follows the name (faceOf(profile name), as the list draws it).
import React, { useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BotFace, BottomSheet, BrandMark, hapticSelection, Card, ConfirmDialog, FieldNote, HeaderBack, HeaderCircleButton, ScreenHeader, Separator, Spinner, Tap, TextField, faceOf, useHeaderPad } from '../../components';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import { botProfileIdentity, PROFILE_NAME_PROBLEMS, profileNameProblem } from '../../hermes/bots/bot-meta';
import type { ProfilesDescribeResult } from '../../hermes/vendor/gateway-contract.generated';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { getPrefs, usePrefs, type ReasoningLevel } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { SheetRow } from '../groups/group-parts';
import { getProfileReasoning, setBotModel, setProfileReasoning, shortModelName } from '../chat/logic/api';
import { botModelLabel, resolveBotModel } from '../chat/logic/bot-model';
import { clampEffortToModel, modelEfforts } from '../chat/logic/effort';
import { partitionProviderModels, sortProviders } from '../chat/logic/model-list';
import { clearAvatarDraft, setAvatarDraft, shownFace, useAvatarDraft, type AvatarDraft } from './avatar-draft';
import { BotIcon, type BotIconName } from './bot-icons';
import { AreaField, CardRow, EffortRow, HeaderAction, QuietAction, randomFace } from './bot-parts';
import { guardMessage, useBotActions } from './bot-actions';
import { DeleteBotDialog } from './BotMenuSheet';
import { useToast } from './Toast';
import { liveBotSession, useBot, useBotAvatar } from './use-bot';

function LookPill({ icon, label, onPress }: { icon: BotIconName; label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} onPress={onPress} style={{ height: 44, justifyContent: 'center' }}>
      <View style={{ height: 34, paddingLeft: 12, paddingRight: 14, borderRadius: 17, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <BotIcon name={icon} size={16} strokeWidth={2} />
        <Text style={{ fontSize: 13, ...fontStyle('600'), color: theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

type ModelChoice = { model: string; provider: string };
function DraftModelList({ choice, pick }: { choice: ModelChoice | null; pick: (c: ModelChoice | null) => void }) {
  const options = useModelOptions();
  const prefs = usePrefs();
  const { height } = useWindowDimensions();
  const [all, setAll] = useState(false);
  // as the model picker: newest first, hidden and unavailable models (and providers with nothing usable) behind ほかの N 件
  const groups = sortProviders(options.providers.filter((p) => p.models?.length), options.provider)
    .map((p) => ({ p, ...partitionProviderModels(p, prefs) }))
    .sort((a, b) => +a.providerHidden - +b.providerHidden);
  const models = groups.flatMap(({ p, visible, hidden }) => [...visible, ...(all ? hidden : [])].map((model) => ({ model, provider: p.slug, name: p.name })));
  if (choice && !models.some((m) => m.model === choice.model && m.provider === choice.provider))
    models.unshift({ ...choice, name: options.providers.find((p) => p.slug === choice.provider)?.name ?? choice.provider });
  const listed = new Set(models.map((m) => `${m.provider}\0${m.model}`));
  const rest = groups.reduce((n, g) => n + g.hidden.filter((m) => !listed.has(`${g.p.slug}\0${m}`)).length, 0);
  return (
    <FlatList showsVerticalScrollIndicator={false} style={{ maxHeight: height * 0.55 }} data={models} keyExtractor={(m) => `${m.provider}:${m.model}`}
      ListHeaderComponent={<SheetRow lead={<BotIcon name="cpu" size={20} />} title="既定のモデル" checked={!choice} onPress={() => pick(null)} />}
      ListEmptyComponent={options.loading ? <View style={{ height: 52, justifyContent: 'center' }}><Spinner size={18} /></View>
        : <SheetRow lead={<BotIcon name="rotate-cw" size={20} />} title="モデルを再読み込み" onPress={() => void options.refresh()} />}
      ListFooterComponent={rest ? <SheetRow lead={<BotIcon name="chevron-down" size={20} />} title={`ほかの ${rest} 件を表示`} onPress={() => setAll(true)} /> : undefined}
      renderItem={({ item }) => <SheetRow lead={<BrandMark slug={item.provider} name={item.name} size={22} />} title={shortModelName(item.model)} sub={item.name}
        checked={choice?.model === item.model && choice.provider === item.provider} onPress={() => pick(item)} />} />
  );
}

export function BotEditScreen({ navigation, route }: RootScreenProps<'BotEdit'>) {
  const profile = route.params?.profile;
  const key = profile ?? '';
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(52);
  const client = useHermesClient();
  const profiles = useProfiles();
  const bot = useBot(key);
  const picture = useBotAvatar(profile ? bot.row : undefined, bot.meta);
  const { configure, saveMeta, createBot, deleteBot, setAvatar } = useBotActions();
  const toast = useToast();

  const [init] = useState(() => ({
    name: profile ? bot.name : '',
    desc: profile ? bot.row?.description || bot.meta.description || '' : '',
    look: { face: bot.face, custom: !!(profile && bot.meta.custom) } as AvatarDraft,
  }));
  const [name, setName] = useState(init.name);
  const [desc, setDesc] = useState(init.desc);
  const [soul, setSoul] = useState('');
  const [soulState, setSoulState] = useState<'loading' | 'ready' | 'failed'>(profile ? 'loading' : 'ready');
  const loadedSoul = useRef('');
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [asking, setAsking] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [choice, setChoice] = useState<ModelChoice | null>(null);
  const [pin, setPin] = useState<Pick<ProfilesDescribeResult, 'name' | 'model'>>();
  const made = useRef<string | null>(null); // a created Bot whose model or picture may still need saving
  const [askModel, setAskModel] = useState<string | null>(null); // the server's question about a guarded model
  // 思考: what the profile holds (a fresh one thinks at Hermes' default, which config.get reports as medium)
  const loadedEffort = useRef<ReasoningLevel | null>(profile ? null : 'medium');
  const [effort, setEffort] = useState<ReasoningLevel | null>(loadedEffort.current);
  const options = useModelOptions(undefined, profile);
  const current = profile ? resolveBotModel(options, bot.row, pin?.name === profile ? pin.model : undefined) : null;
  const own = current ? current.choice : choice;
  const botModel = own?.model ?? options.model;
  const allowed = modelEfforts(options, botModel, own ? own.provider : options.provider);

  const n = name.trim(), d = desc.trim();
  const { slug, title } = botProfileIdentity(n);
  // the Bot this form made already (a create resumed after an error or the model question) is not a clash
  const nameProblem = !profile && n && slug !== made.current ? profileNameProblem(slug, profiles.map((r) => r.name)) : null;
  const badName = !!nameProblem;
  // while a create runs and once it has made the profile, a resumed create keeps the name, description and role it was made with
  const locked = !profile && (busy === 'save' || !!made.current);
  const auto = faceOf(profile ?? slug);
  const who = d ? `${n} — ${d}` : n;

  useEffect(() => {
    setAvatarDraft(key, init.look);
    return () => clearAvatarDraft(key);
  }, [key, init]);
  useEffect(() => setAvatarDraft(key, { auto, who }), [key, auto, who]);
  const draft: AvatarDraft = useAvatarDraft(key) ?? init.look;
  const image = draft.image === undefined ? picture : draft.image ?? undefined;
  const face = shownFace({ ...draft, auto });

  useEffect(() => {
    if (!profile) return;
    let live = true;
    client.readRpc<ProfilesDescribeResult>('profiles.describe', { name: profile }).then((res) => {
      if (!live) return;
      setPin({ name: res.name, model: res.model });
      loadedSoul.current = res.soul ?? '';
      setSoul(loadedSoul.current);
      setSoulState('ready');
    }, () => { if (live) setSoulState('failed'); });
    return () => { live = false; };
  }, [client, profile]);

  useEffect(() => {
    if (!profile) return;
    let live = true;
    getProfileReasoning(client, profile).then((v) => {
      if (!live) return;
      loadedEffort.current = v;
      setEffort((e) => e ?? v); // a pick made while it loaded stays
    }, () => {});
    return () => { live = false; };
  }, [client, profile]);

  const reroll = () => setAvatarDraft(key, {
    face: randomFace(face), custom: true, ...(image ? { image: picture ? null : undefined } : {}),
  });

  async function save(confirmExpensive = false) {
    if (!n || badName || busy) return;
    setAskModel(null);
    setBusy('save');
    try {
      // a level the (newly picked) model does not take is saved as the one shown for it
      const level = effort && allowed.length ? clampEffortToModel(effort, allowed, botModel) : effort;
      const newEffort = level && level !== loadedEffort.current ? level : null;
      const look = { shape: face, custom: draft.custom };
      // an untouched look is not written back (it may be a Desktop shape this app cannot draw)
      const touched = draft.custom !== init.look.custom || (draft.custom && draft.face !== init.look.face);
      if (profile) {
        const params: Record<string, unknown> = {};
        if (d !== init.desc.trim()) params.description = d;
        if (soulState === 'ready' && soul !== loadedSoul.current) params.soul = soul;
        if (Object.keys(params).length) await configure(profile, params);
        // the picture first, so the metadata never points at one that is not there
        if (draft.image !== undefined) await setAvatar(profile, draft.image);
        await saveMeta(profile, { ...(touched && look), title: n, description: d,
          ...(draft.image !== undefined && { imageKind: draft.image ? 'photo' : 'shape' }) });
        if (newEffort) await setProfileReasoning(client, profile, newEffort, liveBotSession.get(profile));
      } else {
        made.current ??= await createBot({ name: n, description: d, soul: soul.trim() });
        // every try: the first may have stopped after the profile was made
        await saveMeta(made.current, { ...look, created: Date.now(), description: d, title });
        if (draft.image) {
          await setAvatar(made.current, draft.image);
          await saveMeta(made.current, { imageKind: 'photo' });
        }
        // 思考 before the model: declining a guarded model below keeps it
        if (newEffort) await setProfileReasoning(client, made.current, newEffort);
        if (choice) {
          const r = await setBotModel(client, made.current, choice.model, choice.provider, { confirmExpensive });
          if (!r.ok) return setAskModel(r.confirmMessage); // created already: 作成 again (or the dialog) resumes from here
          await client.refreshProfiles().catch(() => {}); // saved already: a failed list read must not hold the form
        }
      }
      navigation.goBack();
    } catch (e) {
      toast.show(guardMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const remove = () => {
    if (!profile) return;
    setAsking(false);
    setBusy('delete');
    deleteBot(profile).then(() => navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'agents', { screen: 'BotsHome', pop: true })), (e: unknown) => {
      toast.show(guardMessage(e));
      setBusy(null);
    });
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom }}>
        <View style={{ alignItems: 'center' }}>
          <View accessible accessibilityRole="image" accessibilityLabel={image ? 'Agent の画像' : 'Agent の顔'}
            style={{ width: 104, height: 104, alignItems: 'center', justifyContent: 'center' }}>
            <BotFace name={face} size={104} uri={image} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <LookPill icon="dices" label="ランダム" onPress={reroll} />
            <LookPill icon="image" label="アイコンを選ぶ" onPress={() => navigation.navigate('Avatar', { profile: key })} />
          </View>
        </View>

        <View style={{ marginTop: 10 }}>
          <TextField label="名前" value={name} onChangeText={setName} placeholder="例: コハル" error={badName} maxLength={64} returnKeyType="next" editable={!locked}>
            {nameProblem ? <FieldNote alert icon={<AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />}>{PROFILE_NAME_PROBLEMS[nameProblem]}</FieldNote> : null}
          </TextField>
        </View>
        <View style={{ marginTop: 16 }}>
          <TextField label="説明" value={desc} onChangeText={setDesc} placeholder="この Agent は何を手伝いますか？" editable={!locked} />
        </View>
        <View style={{ marginTop: 16 }}>
          <AreaField label="役割・指示" aside="任意" height={96} value={soul} onChangeText={setSoul} editable={soulState === 'ready' && !locked}
            placeholder={soulState === 'ready' ? '口調や進め方、いつもやってほしいこと。\n空のままなら、説明をもとに用意します。' : ''}>
            {soulState === 'loading' ? (
              <View accessible accessibilityLabel="読み込んでいます" style={{ position: 'absolute', top: 14, left: 16 }}><Spinner size={16} /></View>
            ) : null}
          </AreaField>
          {soulState === 'failed' ? <View style={{ marginTop: 6 }}><FieldNote>{'役割・指示を読み込めませんでした。\nここは変更されません。'}</FieldNote></View> : null}
        </View>

        <Card style={{ marginTop: 20 }}>
          <CardRow icon="cpu" label="モデル" note={current?.choice?.provider}
            value={current ? botModelLabel(current) : choice ? shortModelName(choice.model) : '既定のモデル'}
            onPress={profile ? () => navigation.navigate('ModelPicker', { scope: 'bot', profile }) : () => setModelOpen(true)} />
          <Separator left={48} />
          <EffortRow model={botModel} allowed={allowed} value={effort} onChange={setEffort} />
          <Separator left={48} />
          <CardRow icon="sliders-horizontal" label="詳細設定" value="スキル、ツール、MCP" disabled={!profile}
            onPress={() => profile && navigation.navigate('Skills', { profile })} />
        </Card>

        {profile ? (
          <View style={{ marginTop: 12 }}>
            <QuietAction icon="trash-2" danger label="Agent を削除" busy={busy === 'delete'} disabled={!!busy} onPress={() => setAsking(true)} />
          </View>
        ) : null}
      </ScrollView>

      <ScreenHeader
        title={profile ? 'Agent を編集' : '新しい Agent'}
        left={profile ? <HeaderBack label="詳細に戻る" onPress={() => navigation.goBack()} />
          : <HeaderCircleButton icon="x" label="作成をやめる" onPress={() => navigation.goBack()} />}
        right={<HeaderAction label={profile ? '保存' : '作成'} disabled={!n || badName} busy={busy === 'save'} onPress={() => void save()} />}
      />
      <BottomSheet title="モデル" visible={modelOpen} onClose={() => setModelOpen(false)}>
        <DraftModelList choice={choice} pick={(c) => { hapticSelection(); setChoice(c); setModelOpen(false); }} />
      </BottomSheet>
      <ConfirmDialog visible={askModel != null} title="モデルを変更しますか？" body={askModel ?? ''} confirmLabel="変更" confirmIcon="check"
        // the Bot exists already: declining the model leaves its edit form, not a create form that would not save again
        onCancel={() => { setAskModel(null); if (made.current) navigation.replace('BotEdit', { profile: made.current }); }}
        onConfirm={() => void save(true)} />
      <DeleteBotDialog visible={asking} name={bot.name} onCancel={() => setAsking(false)} onConfirm={remove} />
      {toast.node}
    </KeyboardAvoidingView>
  );
}
