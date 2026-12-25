// D-BotEdit (#227): editing an existing Bot on its pale colour, with the name, description, SOUL.md and model in a
// rounded paper sheet, plus the look draft shared with Avatar and the existing model / effort / skills / delete
// capabilities. Creating a Bot (no profile) goes straight to BotCreateScreen.
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HeaderCircleButton, Tap, TextField, faceOf, useHeaderPad, useKeyboardHeight } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { loadSoulDocument, saveSoulDocument } from '../../hermes/bots/soul-api';
import type { ProfilesDescribeResult } from '../../hermes/vendor/gateway-contract.generated';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { getPrefs, type ReasoningLevel } from '../../storage/prefs-store';
import { agentSurface, fontStyle, useTheme } from '../../theme';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { getProfileReasoning, setProfileReasoning } from '../chat/logic/api';
import { botModelLabel, resolveBotModel } from '../chat/logic/bot-model';
import { clampEffortToModel, modelEfforts } from '../chat/logic/effort';
import {
  avatarLookPatch, clearAvatarDraft, resolveAvatarLook, setAvatarDraft, useAvatarDraft, type AvatarDraft,
} from './avatar-draft';
import { ProfilePreview } from './ProfilePreview';
import { BotIcon, type BotIconName } from './bot-icons';
import { AreaField, CardRow, EffortRow, HeaderAction, NoticeBar, QuietAction, randomFace } from './bot-parts';
import { guardMessage, useBotActions } from './bot-actions';
import { canWriteProfile, TEST_MODE_NOTICE } from './guard-message';
import { DeleteBotDialog } from './BotMenuSheet';
import { useToast } from './Toast';
import { liveBotSession, useBot, useBotAvatar } from './use-bot';

function LookPill({ icon, label, onPress, disabled }: { icon: BotIconName; label: string; onPress: () => void; disabled?: boolean }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={{ height: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
      <View style={{ height: 34, paddingLeft: 12, paddingRight: 14, borderRadius: 17, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <BotIcon name={icon} size={16} strokeWidth={2} color={theme.fg} />
        <Text style={{ fontSize: 13, ...fontStyle('600'), color: theme.fg }}>{label}</Text>
      </View>
    </Tap>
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
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(64);
  const keyboard = useKeyboardHeight();
  const client = useHermesClient();
  const bot = useBot(profile);
  const picture = useBotAvatar(bot.row, bot.meta);
  const { configure, saveMeta, deleteBot, setAvatar } = useBotActions();
  const toast = useToast();
  const canWrite = canWriteProfile(profile);

  const [init] = useState(() => ({
    name: bot.name,
    desc: bot.row?.description || bot.meta.description || '',
    look: { face: bot.face, custom: !!bot.meta.custom } as AvatarDraft,
  }));
  const [name, setName] = useState(init.name);
  const [nameFocused, setNameFocused] = useState(false);
  const [desc, setDesc] = useState(init.desc);
  const [soul, setSoul] = useState('');
  const [soulInitial, setSoulInitial] = useState('');
  const [soulReady, setSoulReady] = useState(false);
  const [soulUnavailable, setSoulUnavailable] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [asking, setAsking] = useState(false);
  const [pin, setPin] = useState<Pick<ProfilesDescribeResult, 'name' | 'model'>>();
  // 思考: what the profile holds (an unset one thinks at Hermes' default, which config.get reports as medium)
  const loadedEffort = useRef<ReasoningLevel | null>(null);
  const [effort, setEffort] = useState<ReasoningLevel | null>(null);
  const options = useModelOptions(undefined, profile);
  const current = resolveBotModel(options, bot.row, pin?.name === profile ? pin.model : undefined);
  const botModel = current.choice?.model ?? options.model;
  const allowed = modelEfforts(options, botModel, current.choice?.provider ?? options.provider);

  const n = name.trim(), d = desc.trim();
  const auto = faceOf(profile);
  const who = d ? `${n} — ${d}` : n;

  useEffect(() => {
    setAvatarDraft(profile, init.look);
    return () => clearAvatarDraft(profile);
  }, [profile, init]);
  useEffect(() => {
    setAvatarDraft(profile, { auto, who });
  }, [profile, auto, who]);

  const draft: AvatarDraft = useAvatarDraft(profile) ?? init.look;
  const image = draft.image === undefined ? picture : draft.image ?? undefined;
  const look = resolveAvatarLook(bot.meta, draft, auto);
  const pageBg = agentSurface(look.color, theme);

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

  const reroll = () => {
    if (!canWrite) return;
    setAvatarDraft(profile, {
      face: randomFace(look.face), custom: true, clearOutline: true, outline: null,
      ...(image ? { image: picture ? null : undefined } : {}),
    });
  };

  async function save() {
    if (!n || busy) return;
    if (!canWrite) {
      toast.show(TEST_MODE_NOTICE);
      return;
    }
    setBusy('save');
    try {
      // a level the (newly picked) model does not take is saved as the one shown for it
      const level = effort && allowed.length ? clampEffortToModel(effort, allowed, botModel) : effort;
      const newEffort = level && level !== loadedEffort.current ? level : null;
      if (soulReady && soul !== soulInitial) {
        await saveSoulDocument(client, profile, soul);
        setSoulInitial(soul);
      }
      if (d !== init.desc.trim()) await configure(profile, { description: d });
      const lookPatch = avatarLookPatch({ meta: bot.meta, draft, initial: init.look, auto });
      // the picture first, so the metadata never points at one that is not there
      if (lookPatch.image !== undefined) await setAvatar(profile, lookPatch.image);
      await saveMeta(profile, { ...lookPatch.meta, title: n, description: d });
      if (newEffort) await setProfileReasoning(client, profile, newEffort, liveBotSession.get(profile));
      navigation.goBack();
    } catch (e) {
      toast.show(guardMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const remove = () => {
    setAsking(false);
    if (!canWrite) {
      toast.show(TEST_MODE_NOTICE);
      return;
    }
    setBusy('delete');
    deleteBot(profile).then(
      () => navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'home', { screen: 'BotsHome', pop: true })),
      (e: unknown) => {
        toast.show(guardMessage(e));
        setBusy(null);
      },
    );
  };

  const lockedFields = !canWrite || busy === 'save' || busy === 'delete';

  const preview = <ProfilePreview profile={profile} look={look} image={image} ground={pageBg}
    size={keyboard ? 36 : 96} label={image ? 'Agent の画像' : 'Agent の顔'} textLength={nameFocused ? name.length : undefined} />;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <View pointerEvents="box-none" style={{
        position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0,
        paddingTop: (insets.top ?? 0) + 6, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8,
      }}>
        <HeaderCircleButton icon="x" label="編集をやめる" onPress={() => navigation.goBack()} />
        {keyboard ? preview : null}
        <Text numberOfLines={1} accessibilityRole="header"
          style={{ flex: 1, textAlign: 'center', ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg }}>
          名前と説明を編集
        </Text>
        <HeaderAction label="保存" disabled={!n || !canWrite} busy={busy === 'save'} onPress={() => void save()} />
      </View>

      <View style={{ flex: 1, paddingTop: keyboard ? top : 0 }}>
        {!keyboard ? (
          <View style={{ alignItems: 'center', paddingTop: top, paddingBottom: 10 }}>
            {preview}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <LookPill icon="dices" label="ランダム" disabled={!canWrite || busy === 'save'} onPress={reroll} />
              <LookPill icon="face" label="外見を編集" disabled={!canWrite || busy === 'save'} onPress={() => navigation.navigate('Avatar', { profile })} />
            </View>
          </View>
        ) : null}

        <View style={{ flex: 1, borderTopLeftRadius: 34, borderTopRightRadius: 34, backgroundColor: theme.surface, overflow: 'hidden' }}>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 26, paddingBottom: 28 + (insets.bottom ?? 0) }}>
            {!canWrite ? <NoticeBar icon="lock" text={TEST_MODE_NOTICE} style={{ marginBottom: 12 }} /> : null}

            <TextField label="名前" value={name} onChangeText={setName} onFocus={() => setNameFocused(true)}
              onBlur={() => setNameFocused(false)} placeholder="例: コハル" maxLength={64} returnKeyType="next" editable={!lockedFields} />
            <View style={{ marginTop: 14 }}>
              <AreaField variant="paper" label="説明" height={48} value={desc} onChangeText={setDesc}
                placeholder="この Agent は何を手伝いますか？" editable={!lockedFields} />
              <Text style={{ marginTop: 6, paddingHorizontal: 4, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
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
              <CardRow paper first icon="brain" label="モデル" note={current?.choice?.provider}
                value={current ? botModelLabel(current) : '既定のモデル'} valueMono
                onPress={() => navigation.navigate('ModelPicker', { scope: 'bot', profile })} />
            </View>

            <View style={{ marginTop: 20, borderTopWidth: 1, borderTopColor: theme.line }}>
              <Tap accessibilityRole="button" accessibilityState={{ expanded: advanced }} accessibilityLabel="詳細設定"
                onPress={() => setAdvanced((open) => !open)}
                style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>詳細設定</Text>
                <BotIcon name={advanced ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.4} color={theme.fg2} />
              </Tap>
              {advanced ? (
                <View style={{ paddingBottom: 8 }}>
                  <EffortRow paper model={botModel} allowed={allowed} value={effort} onChange={setEffort} />
                  <CardRow paper first icon="tools" label="スキルとツール" value="スキル、ツール、MCP"
                    onPress={() => navigation.navigate('Skills', { profile })} />
                  <CardRow paper icon="book-open" label="SOUL.md を開く" onPress={() => navigation.navigate('BotSoul', { profile })} disabled={!!busy} />
                  <CardRow paper icon="folder" label="プロファイル" value={profile} valueMono />
                </View>
              ) : null}
            </View>

            <View style={{ marginTop: 16 }}>
              <QuietAction icon="trash-2" danger label="Agent を削除" busy={busy === 'delete'} disabled={!canWrite || !!busy} onPress={() => setAsking(true)} />
            </View>
          </ScrollView>
        </View>
      </View>

      <DeleteBotDialog visible={asking} name={bot.name} onCancel={() => setAsking(false)} onConfirm={remove} />
      {toast.node}
    </KeyboardAvoidingView>
  );
}

// The create flow lives in its own module: it imports Skia, RNGH and Reanimated for the new face
// carousel / freehand canvas, which profile editing does not load (and keeps edit tests lightweight).
function loadCreateScreen() {
  return (require('./BotCreateScreen') as typeof import('./BotCreateScreen')).BotCreateScreen;
}
