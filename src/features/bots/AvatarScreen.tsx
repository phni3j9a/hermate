// D-Avatar (#227): the 外見 panel from design/mock/js/agent.js + PAGES.self look mode — the profile's own face
// stays above the same rounded paper slab on the Agent's pale colour, with 顔 / 画像を生成 / 写真 tabs, the 13
// contours, 8 colours, random, one-stroke redraw, pin, generated image and a photo clipped to the contour (with
// camera as a quiet alternative), plus 顔に戻す and 完了. Saving happens on 完了 itself (test mode is read-only).
import React, { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import {
  BotFace, HeaderBack, PageSlab, PrimaryButton, SegmentedControl, Spinner, Tap, faceOf, hapticSelection, useHeaderPad,
} from '../../components';
import { FORM_NAMES, SHAPES, normalizeOutline, type ShapeName } from '../../components/face-shapes';
import { DEMO_UNAVAILABLE } from '../../hermes/demo/backend';
import { useHermesClient } from '../../hermes/client-context';
import type { ImageGenerateParams, ImageGenerateResult } from '../../hermes/vendor/gateway-contract.generated';
import type { RootScreenProps } from '../../navigation/types';
import { agentSurface, fontStyle, useTheme } from '../../theme';
import { ProfilePreview } from './ProfilePreview';
import { AgentColorPicker } from './agent-color-picker';
import { StrokeCanvas, type StrokeCanvasResult } from './stroke-canvas';
import {
  avatarLookPatch, randomAvatarLook, resolveAvatarLook, type AvatarDraft,
} from './avatar-draft';
import { BotIcon } from './bot-icons';
import { AreaField, CardRow, NoticeBar, PaperHeading, QuietAction } from './bot-parts';
import { guardMessage, useBotActions } from './bot-actions';
import { canWriteProfile, TEST_MODE_NOTICE } from './guard-message';
import { useToast } from './Toast';
import { useBot, useBotAvatar } from './use-bot';

const TABS = [{ value: 'face', label: '顔' }, { value: 'art', label: '画像を生成' }, { value: 'photo', label: '写真' }] as const;
type Tab = (typeof TABS)[number]['value'];
const SHAPE_IDS = Object.keys(SHAPES) as ShapeName[];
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
  const top = useHeaderPad(64);
  const windowWidth = useWindowDimensions().width;
  const client = useHermesClient();
  const bot = useBot(profile);
  const picture = useBotAvatar(bot.row, bot.meta);
  const { saveMeta, setAvatar } = useBotActions();
  const toast = useToast();
  const auto = faceOf(profile);
  const [initialLook] = useState(() => ({ face: bot.face, custom: !!bot.meta.custom }));
  const [look, setLook] = useState<AvatarDraft>(() => ({
    face: bot.face, custom: !!bot.meta.custom, auto, who: bot.tag ? `${bot.name} — ${bot.tag}` : bot.name,
  }));
  const [tab, setTab] = useState<Tab>('face');
  const [prompt, setPrompt] = useState('');
  const [promptFocused, setPromptFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generated, setGenerated] = useState<string[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [drawReject, setDrawReject] = useState<string | null>(null);
  const canWrite = canWriteProfile(profile);
  const locked = !canWrite || saving || busy;

  const resolved = resolveAvatarLook(bot.meta, look, auto);
  const image = look.image === undefined ? picture : look.image ?? undefined;
  const color = resolved.color;
  const outline = resolved.outline;
  const face = resolved.face;
  const fixed = resolved.fixed;
  const pageBg = agentSurface(color, theme);
  const noPicture = picture ? null : undefined;
  const clearPicturePatch = image ? { image: noPicture } : {};
  const update = (patch: Partial<AvatarDraft>) => setLook((prev) => ({ ...prev, ...patch }));

  function pickShape(id: ShapeName) {
    if (locked) return;
    hapticSelection();
    update({ face: id, custom: true, clearOutline: true, outline: null, ...clearPicturePatch });
  }

  function pickColor(next: string) {
    if (locked) return;
    update({ color: next });
  }

  function roll() {
    if (locked) return;
    const next = randomAvatarLook(face, color);
    hapticSelection();
    update({ face: next.face, color: next.color, custom: true, clearOutline: true, outline: null, ...clearPicturePatch });
  }

  function togglePin(on: boolean) {
    if (locked) return;
    if (on) update({ custom: true, face });
    else update({ custom: false, clearOutline: true, outline: null });
  }

  function removePicture() {
    if (locked || !image) return;
    update({ image: noPicture });
  }

  async function usePhoto(uri: string) {
    try {
      update({ image: await toPng(uri) });
      toast.show('写真を切り抜いて使っています');
    } catch {
      toast.show('画像を使えませんでした');
    }
  }

  async function generate() {
    if (locked) return;
    if (client.getSnapshot().demo) return toast.show(DEMO_UNAVAILABLE);
    if (busy) return;
    setBusy(true);
    try {
      const text = prompt.trim() || `Cute minimal robot avatar for an AI agent named "${look.who || 'Agent'}". `
        + 'Friendly simple mascot face, bold flat vector style, solid color background, centered, no text.';
      // the contract has no `profile` (4000): it runs on the connection's profile, the test one under TEST_PROFILE_ONLY
      const res = await client.writeRpc<ImageGenerateResult>('image.generate', { prompt: text, aspect_ratio: 'square' } satisfies ImageGenerateParams);
      if (res.available === false) toast.show('画像モデルが設定されていません');
      else if (res.success && res.image_data) {
        const png = await toPng(res.image_data);
        setGenerated((prev) => [png, ...prev.filter((item) => item !== png)].slice(0, 3));
      } else toast.show('生成できませんでした');
    } catch (e) {
      toast.show(guarded(e) ? guardMessage(e) : '生成できませんでした');
    } finally {
      setBusy(false);
    }
  }

  async function pick(camera: boolean) {
    if (locked) return;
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
      await usePhoto(asset.uri);
    } catch {
      toast.show('画像を読み込めませんでした');
    }
  }

  function completeDraw(result: StrokeCanvasResult) {
    if (!canWrite) return;
    const shape = normalizeOutline(result.shape.shape);
    if (!shape) {
      toast.show('描いた形を読み取れませんでした');
      return;
    }
    update({ outline: shape, custom: true, clearOutline: false, ...clearPicturePatch });
    setDrawing(false);
    setDrawReject(null);
  }

  async function done() {
    if (saving) return;
    if (!canWrite) {
      navigation.goBack();
      return;
    }
    const patch = avatarLookPatch({ meta: bot.meta, draft: look, initial: initialLook, auto });
    const hasMeta = Object.keys(patch.meta).length > 0;
    if (patch.image === undefined && !hasMeta) {
      navigation.goBack();
      return;
    }
    setSaving(true);
    try {
      if (patch.image !== undefined) await setAvatar(profile, patch.image);
      if (hasMeta) await saveMeta(profile, patch.meta);
      navigation.goBack();
    } catch (e) {
      toast.show(guardMessage(e));
    } finally {
      setSaving(false);
    }
  }

  if (drawing) {
    return (
      <View style={{ flex: 1, backgroundColor: pageBg }}>
        <StrokeCanvas
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
          inkColor={theme.fg}
          onDrawingChange={(active) => { if (active) setDrawReject(null); }}
          onComplete={completeDraw}
          onReject={(message) => { setDrawReject(message); toast.show(message); }}
        />
        <View pointerEvents="box-none" style={{
          position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0,
          paddingTop: (insets.top ?? 0) + 6, paddingHorizontal: 12, flexDirection: 'row',
        }}>
          <HeaderBack label="外見に戻る" onPress={() => { setDrawing(false); setDrawReject(null); }} />
        </View>
        <View pointerEvents="none" style={{ position: 'absolute', left: 22, right: 22, bottom: 34 + (insets.bottom ?? 0) }}>
          <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 28, lineHeight: 38, color: theme.fg }}>一筆で描き直す</Text>
          <Text style={{ marginTop: 6, ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>指で輪郭を描いてください。離すと反映します。</Text>
          {drawReject ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
              style={{ marginTop: 8, ...fontStyle('700'), fontSize: 14, lineHeight: 22, color: theme.warn }}>{drawReject}</Text>
          ) : null}
        </View>
        {toast.node}
      </View>
    );
  }

  const actionStyle = {
    height: 58, borderRadius: 29, backgroundColor: theme.fill,
    flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 8,
  };
  const tile = Math.max(72, Math.floor((windowWidth - 40 - 16) / 3));

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: pageBg }}>
      <View pointerEvents="box-none" style={{
        position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0,
        paddingTop: (insets.top ?? 0) + 6, paddingHorizontal: 12, flexDirection: 'row',
      }}>
        <HeaderBack label="戻る" onPress={() => navigation.goBack()} />
      </View>
      <View style={{ alignItems: 'center', paddingTop: top, paddingBottom: 10 }}>
        <ProfilePreview profile={profile} look={resolved} image={image} ground={pageBg} size={124}
          label={image ? '選んだ画像' : '選んだ顔'} textLength={tab === 'art' && promptFocused ? prompt.length : undefined} />
      </View>

      <View style={{ flex: 1, borderTopLeftRadius: 34, borderTopRightRadius: 34, backgroundColor: theme.surface, overflow: 'hidden' }}>
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1 }}>
          <PageSlab style={{ paddingTop: 26, paddingBottom: 32 + (insets.bottom ?? 0) }}>
            {!canWrite ? <NoticeBar icon="lock" text={TEST_MODE_NOTICE} style={{ marginBottom: 12 }} /> : null}
            <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 27, lineHeight: 35, letterSpacing: -0.5, color: theme.fg }}>外見</Text>
            <View style={{ marginTop: 12 }}>
              <SegmentedControl label="外見の設定方法" options={TABS} value={tab} onChange={setTab} stretch />
            </View>

            {tab === 'face' ? (
              <>
                <PaperHeading>形</PaperHeading>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}
                  style={{ marginHorizontal: -20 }}
                  contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 3, gap: 6 }}
                  accessibilityRole="radiogroup" accessibilityLabel="形">
                  {SHAPE_IDS.map((id) => {
                    const on = !outline && face === id;
                    return (
                      <Tap key={id} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: locked }}
                        accessibilityLabel={FORM_NAMES[id]} disabled={locked} onPress={() => pickShape(id)}
                        style={{
                          width: 60, height: 60, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
                          backgroundColor: on ? theme.fill : 'transparent',
                          boxShadow: on ? `inset 0 0 0 2.5px ${theme.fg}` : undefined,
                          opacity: locked ? 0.5 : 1,
                        }}>
                        <BotFace name={id} size={50} color={color} />
                      </Tap>
                    );
                  })}
                </ScrollView>

                <PaperHeading>色</PaperHeading>
                <AgentColorPicker value={color} onChange={pickColor} ringColor={theme.surface} disabled={locked} style={{ marginHorizontal: -2 }} />

                <View style={{ marginTop: 16, flexDirection: 'row', gap: 8 }}>
                  <Tap accessibilityLabel="ランダム" accessibilityState={{ disabled: locked }} disabled={locked} onPress={roll}
                    style={{ ...actionStyle, paddingHorizontal: 18, opacity: locked ? 0.5 : 1 }}>
                    <BotIcon name="rotate-cw" size={20} strokeWidth={2.2} color={theme.fg} />
                    <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 21, color: theme.fg }}>ランダム</Text>
                  </Tap>
                  <Tap accessibilityLabel="一筆で描き直す" accessibilityState={{ disabled: locked }} disabled={locked}
                    onPress={() => { if (!locked) { setDrawReject(null); setDrawing(true); } }}
                    style={{ ...actionStyle, flex: 1, opacity: locked ? 0.5 : 1 }}>
                    <BotIcon name="pencil" size={19} strokeWidth={2.2} color={theme.fg} />
                    <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 21, color: theme.fg }}>一筆で描き直す</Text>
                  </Tap>
                </View>

                <View style={{ marginTop: 10 }}>
                  <CardRow paper first label="顔を固定"
                    note={fixed ? '名前を変えても、この顔のままです' : '顔は、名前に合わせて変わります'}
                    toggle={{ value: fixed, onChange: togglePin }} disabled={locked} />
                </View>
              </>
            ) : null}

            {tab === 'art' ? (
              <>
                <View style={{ marginTop: 16 }}>
                  <AreaField variant="paper" label="画像の説明" height={58} value={prompt} onChangeText={setPrompt}
                    onFocus={() => setPromptFocused(true)} onBlur={() => setPromptFocused(false)}
                    editable={!locked && !busy} placeholder="例: 月の図書館、夜、淡い色" />
                </View>
                {busy ? (
                  <View accessible accessibilityRole="progressbar" accessibilityLabel="描いています"
                    style={{ marginTop: 10, minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Spinner size={16} />
                    <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>描いています</Text>
                  </View>
                ) : null}
                {!busy && generated.length ? (
                  <View style={{ marginTop: 14, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {generated.map((uri, i) => {
                      const on = image === uri;
                      return (
                        <Tap key={`${i}-${uri.slice(-24)}`} accessibilityLabel={`生成した画像${i + 1}を使う`}
                          accessibilityState={{ selected: on, disabled: locked }} disabled={locked}
                          onPress={() => {
                            update({ image: uri });
                            hapticSelection();
                            toast.show('画像に変更しました');
                          }}
                          style={{
                            width: tile, height: tile, borderRadius: 20, overflow: 'hidden',
                            boxShadow: on ? `0 0 0 3px ${theme.surface}, 0 0 0 6px ${theme.fg}` : undefined,
                          }}>
                          <Image source={{ uri }} style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
                        </Tap>
                      );
                    })}
                  </View>
                ) : null}
                <PrimaryButton label={generated.length ? '再生成' : '画像を生成'} disabled={locked || busy}
                  onPress={() => void generate()} style={{ marginTop: 14 }} />
              </>
            ) : null}

            {tab === 'photo' ? (
              <>
                <Text style={{ marginTop: 16, ...fontStyle(), fontSize: 14, lineHeight: 24, color: theme.fg2 }}>
                  選んだ写真は、アイコンの形に切り抜いて使います。
                </Text>
                <PrimaryButton label="写真を選ぶ" icon="image" disabled={locked || busy}
                  onPress={() => void pick(false)} style={{ marginTop: 12 }} />
                <QuietAction icon="camera" label="カメラで撮る" disabled={locked || busy} onPress={() => void pick(true)} />
                <Text style={{ marginTop: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                  PNG、JPEG、WebP、GIF が使えます。15 MB まで。カメラで撮った写真も同じ形に切り抜きます。
                </Text>
              </>
            ) : null}

            {image ? (
              <PrimaryButton tone="quiet" label="顔に戻す" disabled={locked} onPress={removePicture} style={{ marginTop: 12 }} />
            ) : null}
            <View style={{ height: 12 }} />
            <PrimaryButton tone="quiet" label="完了" busy={saving} disabled={saving || busy} onPress={() => void done()} />
          </PageSlab>
        </ScrollView>
      </View>
      {toast.node}
    </KeyboardAvoidingView>
  );
}
