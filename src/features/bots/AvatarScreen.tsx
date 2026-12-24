// D-Avatar: choose the Bot's look — a face (fixed, or following the name), a generated picture, or a photo. The choice
// stays on this screen until 完了, which hands it to BotEdit's draft (avatar-draft.ts); BotEdit saves it.
import React, { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { BotFace, Card, HeaderBack, ScreenHeader, SegmentedControl, Separator, Spinner, Tap, faceOf, useHeaderPad } from '../../components';
import { FORM_NAMES, type ShapeName } from '../../components/face-shapes';
import { DEMO_UNAVAILABLE } from '../../hermes/demo/backend';
import { useHermesClient } from '../../hermes/client-context';
import type { ImageGenerateParams, ImageGenerateResult } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { getAvatarDraft, setAvatarDraft, shownFace, type AvatarDraft } from './avatar-draft';
import { BotIcon } from './bot-icons';
import { AreaField, CardRow, HeaderAction, QuietAction, randomFace } from './bot-parts';
import { guardMessage } from './bot-actions';
import { useToast } from './Toast';
import { useBot, useBotAvatar } from './use-bot';

const TABS = [{ value: 'face', label: '顔' }, { value: 'gen', label: '生成' }, { value: 'up', label: 'アップロード' }] as const;
type Tab = (typeof TABS)[number]['value'];
const TILES: ShapeName[] = ['haru', 'tomo', 'sora', 'yui', 'ren', 'tsumugi', 'test', 'masu', 'mitsu', 'kumo', 'hana', 'mebae'];
const MAX_UPLOAD = 15 * 1024 * 1024, MAX_PNG = 2_000_000;
const guarded = (e: unknown) => e instanceof Error && e.message === 'Test authority required';

/** Any picture → a square PNG data URL (512, then 256 px when that is over the server's 2 MB). */
async function toPng(uri: string): Promise<string> {
  for (const size of [512, 256]) {
    const context = ImageManipulator.manipulate(uri).resize({ width: size, height: size });
    const ref = await context.renderAsync();
    try {
      const { base64 } = await ref.saveAsync({ format: SaveFormat.PNG, base64: true });
      if (base64 && (base64.length * 3) / 4 <= MAX_PNG) return `data:image/png;base64,${base64}`;
    } finally {
      ref.release();
      context.release();
    }
  }
  throw Error('Image too large');
}

export function AvatarScreen({ navigation, route }: RootScreenProps<'Avatar'>) {
  const { profile } = route.params;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(58);
  const tile = (useWindowDimensions().width - 32 - 30) / 4;
  const client = useHermesClient();
  const bot = useBot(profile);
  const picture = useBotAvatar(profile ? bot.row : undefined, bot.meta);
  const toast = useToast();
  // the draft BotEdit made; opened on its own, the Bot's own look
  const [look, setLook] = useState<AvatarDraft>(() => getAvatarDraft(profile) ?? {
    face: bot.face, custom: !!bot.meta.custom, auto: faceOf(profile), who: bot.tag ? `${bot.name} — ${bot.tag}` : bot.name,
  });
  const [tab, setTab] = useState<Tab>('face');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);

  const image = look.image === undefined ? picture : look.image ?? undefined;
  const face = shownFace(look);
  const outline = look.clearOutline ? undefined : bot.meta.outline;
  const fixed = look.custom || !!outline;
  /** What dropping the picture writes: remove the saved one, or just forget a new one. */
  const noPicture = picture ? null : undefined;
  const update = (patch: Partial<AvatarDraft>) => setLook((l) => ({ ...l, ...patch }));
  const pickFace = (id: string) => update({ face: id, custom: true, clearOutline: true, ...(image ? { image: noPicture } : {}) });

  async function use(uri: string) {
    try {
      update({ image: await toPng(uri) });
    } catch {
      toast.show('画像を使えませんでした');
    }
  }

  async function generate() {
    if (client.getSnapshot().demo) return toast.show(DEMO_UNAVAILABLE);
    if (busy) return;
    setBusy(true);
    try {
      const text = prompt.trim() || `Cute minimal robot avatar for an AI agent named "${look.who || 'Agent'}". `
        + 'Friendly simple mascot face, bold flat vector style, solid color background, centered, no text.';
      // the contract has no `profile` (4000): it runs on the connection's profile, the test one under TEST_PROFILE_ONLY
      const res = await client.writeRpc<ImageGenerateResult>('image.generate', { prompt: text, aspect_ratio: 'square' } satisfies ImageGenerateParams);
      if (res.available === false) toast.show('画像モデルが設定されていません');
      else if (res.success && res.image_data) await use(res.image_data);
      else toast.show('生成できませんでした');
    } catch (e) {
      toast.show(guarded(e) ? guardMessage(e) : '生成できませんでした');
    } finally {
      setBusy(false);
    }
  }

  async function pick(camera: boolean) {
    if (client.getSnapshot().demo) return toast.show(DEMO_UNAVAILABLE);
    try {
      if (camera || Platform.OS !== 'android') {
        const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) return toast.show(camera ? 'カメラを使う許可がありません' : '写真を使う許可がありません');
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 };
      const res = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      const asset = res.canceled ? undefined : res.assets[0];
      if (!asset) return;
      if ((asset.fileSize ?? 0) > MAX_UPLOAD) return toast.show('画像が大きすぎます（15 MB まで）');
      await use(asset.uri);
    } catch {
      toast.show('画像を読み込めませんでした');
    }
  }

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom }}>
        <View accessible accessibilityRole="image" accessibilityLabel={image ? '選んだ画像' : '選んだ顔'}
          style={{ height: 136, alignItems: 'center', justifyContent: 'center' }}>
          {image ? (
            <Image source={{ uri: image }} accessibilityIgnoresInvertColors
              style={{ width: 112, height: 112, borderRadius: 36, backgroundColor: theme.fill }} />
          ) : <BotFace name={face} size={124} color={bot.meta.color} outline={outline} />}
        </View>

        <View style={{ marginTop: 4 }}>
          <SegmentedControl label="アイコンの種類" options={TABS} value={tab} onChange={setTab} stretch />
        </View>

        {tab === 'face' ? (
          <>
            <View accessibilityRole="radiogroup" accessibilityLabel="顔" style={{ marginTop: 16, flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {TILES.map((id) => {
                const on = !image && !outline && face === id;
                return (
                  <Tap key={id} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={FORM_NAMES[id]} onPress={() => pickFace(id)}
                    style={{ width: tile, height: 82, borderRadius: 22, backgroundColor: theme.surface,
                      boxShadow: on ? `inset 0 0 0 2px ${theme.inv}` : theme.elev, alignItems: 'center', justifyContent: 'center' }}>
                    <BotFace name={id} size={60} color={bot.meta.color} />
                    {on ? (
                      <View style={{ position: 'absolute', right: 6, top: 6, width: 20, height: 20, borderRadius: 10, backgroundColor: theme.inv,
                        alignItems: 'center', justifyContent: 'center' }}>
                        <BotIcon name="check" size={13} strokeWidth={3.2} color={theme.invfg} />
                      </View>
                    ) : null}
                  </Tap>
                );
              })}
              <Tap accessibilityLabel="ランダム" onPress={() => pickFace(randomFace(face, TILES))}
                style={{ width: tile, height: 82, borderRadius: 22, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                <BotIcon name="dices" size={24} strokeWidth={1.9} />
                <Text style={{ fontSize: 12, ...fontStyle('600'), color: theme.fg }}>ランダム</Text>
              </Tap>
            </View>
            <Card style={{ marginTop: 16 }}>
              <CardRow label="顔を固定" note={outline ? '固定を解除して保存すると、手描きの輪郭は削除されます。'
                : fixed ? '名前を変えても、この顔のままです。' : '顔は名前に合わせて変わります。'}
                toggle={{ value: fixed, onChange: (on) => update(on ? { custom: true, face } : { custom: false, clearOutline: true }) }} />
            </Card>
          </>
        ) : null}

        {tab === 'gen' ? (
          <>
            <View style={{ marginTop: 16, gap: 6 }}>
              <AreaField label="どんなアイコンにしますか？" height={72} value={prompt} onChangeText={setPrompt}
                placeholder="例: 丸いめがねをかけた、やさしい水色のキャラクター" />
              <Text style={{ paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>空のままなら、名前と説明から自動で作ります。</Text>
            </View>
            <Tap accessibilityLabel={busy ? '生成中' : image ? 'もう一度生成' : '生成'} accessibilityState={{ disabled: busy, busy }}
              disabled={busy} onPress={() => void generate()}
              style={{ marginTop: 16, height: 52, borderRadius: 26, backgroundColor: theme.inv, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              {busy ? <Spinner size={16} /> : <BotIcon name="sparkles" size={18} strokeWidth={2} color={theme.invfg} />}
              <Text style={{ fontSize: 16, ...fontStyle('600'), color: theme.invfg }}>{busy ? '生成中…' : image ? 'もう一度生成' : '生成'}</Text>
            </Tap>
            <View accessible style={{ marginTop: 10, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
              <View style={{ height: 20, justifyContent: 'center' }}><BotIcon name="info" size={15} strokeWidth={2} color={theme.fg2} /></View>
              <Text style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{'サーバーに画像モデルが\n設定されているときに使えます。'}</Text>
            </View>
          </>
        ) : null}

        {tab === 'up' ? (
          <>
            <Card style={{ marginTop: 16 }}>
              <CardRow icon="image" label="写真を選ぶ" onPress={() => void pick(false)} />
              <Separator left={48} />
              <CardRow icon="camera" label="カメラで撮る" onPress={() => void pick(true)} />
            </Card>
            <Text style={{ marginTop: 10, paddingHorizontal: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>PNG、JPEG、WebP、GIF が使えます。15 MB まで。</Text>
          </>
        ) : null}

        {image ? (
          <View style={{ marginTop: 8 }}>
            <QuietAction icon="trash-2" danger label="画像を削除して顔に戻す" onPress={() => update({ image: noPicture })} />
          </View>
        ) : null}
      </ScrollView>

      <ScreenHeader
        title="アイコン"
        left={<HeaderBack label="編集に戻る" onPress={() => navigation.goBack()} />}
        right={<HeaderAction label="完了" onPress={() => { setAvatarDraft(profile, look); navigation.goBack(); }} />}
      />
      {toast.node}
    </KeyboardAvoidingView>
  );
}
