// D-LockSettings (#258): ロックと本人確認 on its own paper page (design/mock PAGES.locks): the app-lock switch,
// the lock-after grace time, the important-operation device check, and ロック画面を見る. The lock preview is an
// isolated static render (its own AgentWorld / LockGateScene picture, no shared host, no frame loop, no Modal and no
// lock-store writes), so the real AppLock overlay, biometric flow, modal guards and 120Hz world stay untouched and
// the preview can never unlock or change the real device lock. Demo accounts keep the same restrictions as Settings.
import React, { useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, FieldNote, MockPage, PressableRow, PrimaryButton, SegmentedControl, SwitchRow, Tap } from '../../components';
import { pushEnabled } from '../../config/release';
import { useAuthState } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { AgentWorld, GATE_CAST, LEAD_FACE_LIGHT, LockGateScene } from '../agent-world';
import { renderWorldPicture } from '../agent-world/renderer';
import { gateLockGround } from '../auth/gate-logic';
import { Loading, Note, Notice } from '../connectors/parts';
import { changeLock, loadLock, useLock } from './lock-store';
import { DEFAULT_LOCK, type LockSettings } from './lock-logic';
import { readStepUp, setStepUp } from './step-up-auth';

const GRACE = [
  { value: '0', label: 'すぐ' },
  { value: '1', label: '1分' },
  { value: '5', label: '5分' },
] as const satisfies readonly { value: LockSettings['grace']; label: string }[];

const PREVIEW_NOTE = 'プレビューです。実際のロックや本人確認は行われません。';

/** Static sleeping-face picture for the preview; separate from the shared world and its frame loop. */
function useLockPreviewPicture(width: number, height: number, dark: boolean) {
  const picture = useMemo(() => {
    if (!(width > 0 && height > 0)) return null;
    const world = new AgentWorld({ width, height, dark, reducedMotion: true });
    for (const mate of GATE_CAST) world.addMate(mate);
    const scene = new LockGateScene();
    world.setScene(scene);
    scene.enter(world, false);
    world.frame(1 / 60);
    world.frame(1 / 60);
    return renderWorldPicture(world, null, width, height);
  }, [width, height, dark]);
  useEffect(() => () => {
    if (typeof picture?.dispose === 'function') picture.dispose();
  }, [picture]);
  return picture;
}

/** The lock screen appearance, shown in place on the settings page: no real unlock, no store change, no Modal. */
export function LockPreview({ onClose }: { onClose: () => void }) {
  const { theme } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const ground = gateLockGround(LEAD_FACE_LIGHT, theme.dark, theme.bg);
  const picture = useLockPreviewPicture(width, height, theme.dark);
  const [notice, setNotice] = useState(false);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [onClose]);

  return (
    <View style={{ flex: 1, backgroundColor: ground }}>
      {picture ? (
        <Canvas style={{ position: 'absolute', left: 0, top: 0, width, height }}>
          <Picture picture={picture} />
        </Canvas>
      ) : null}
      <Tap accessibilityLabel="プレビューを閉じる" onPress={onClose}
        style={{ position: 'absolute', left: 8, top: insets.top + 4, width: 48, height: 48, borderRadius: 24,
          alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="x" size={26} strokeWidth={2.2} color={theme.fg} />
      </Tap>
      <View style={{ position: 'absolute', left: 24, right: 24, top: Math.round(height * 0.58), bottom: insets.bottom + 16 }}>
        <ScrollView contentContainerStyle={{ alignItems: 'center', paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
          <Text accessibilityRole="header" style={{
            ...fontStyle('700'), fontSize: 32, lineHeight: 42, letterSpacing: -0.3, color: theme.fg, textAlign: 'center',
          }}>ロック中</Text>
          <Text style={{ marginTop: 8, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg, textAlign: 'center', opacity: 0.82 }}>
            {PREVIEW_NOTE}
          </Text>
          <View style={{ marginTop: 20, alignItems: 'center' }}>
            <PrimaryButton label="ロックを解除" icon="key-round" accessibilityLabel="プレビュー: ロックを解除"
              onPress={() => setNotice(true)}
              style={{ height: 58, borderRadius: 29, paddingHorizontal: 30, minHeight: 58 }} />
          </View>
          {notice ? (
            <Text accessibilityLiveRegion="polite"
              style={{ marginTop: 12, ...fontStyle('700'), fontSize: 14, lineHeight: 22, color: theme.fg, textAlign: 'center' }}>
              {'プレビューではロックを解除できません。\n閉じると設定に戻ります。'}
            </Text>
          ) : null}
          <Tap accessibilityLabel="ロック画面のプレビューを閉じる" onPress={onClose}
            style={{ marginTop: 12, minHeight: 48, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 20, color: theme.fg }}>閉じる</Text>
          </Tap>
        </ScrollView>
      </View>
    </View>
  );
}

function SettingsRow({ label, onPress, first }: { label: string; onPress: () => void; first?: boolean }) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityLabel={label} onPress={onPress}
      style={[
        { minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 },
        first ? null : { borderTopWidth: 1, borderTopColor: theme.line },
      ]}>
      <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="eye" size={21} strokeWidth={2} color={theme.fg2} />
      </View>
      <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{label}</Text>
      <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );
}

export function LockSettingsScreen({ navigation }: RootScreenProps<'LockSettings'>) {
  const { theme } = useTheme();
  const snap = useAuthState();
  const { settings, busy, error } = useLock();
  const [stepUpOn, setStepUpOn] = useState<boolean | null>(null);
  const [stepUpSaving, setStepUpSaving] = useState(false);
  const [stepUpFailed, setStepUpFailed] = useState(false);
  const [preview, setPreview] = useState(false);

  useEffect(() => { void readStepUp().then(setStepUpOn, () => setStepUpFailed(true)); }, []);

  const toggleStepUp = async (next: boolean) => {
    setStepUpSaving(true);
    setStepUpFailed(false);
    try {
      if (await setStepUp(next)) setStepUpOn(next);
    } catch {
      setStepUpFailed(true);
    } finally {
      setStepUpSaving(false);
    }
  };

  if (preview) return <LockPreview onClose={() => setPreview(false)} />;

  const demo = snap.demo;
  const current = settings ?? DEFAULT_LOCK;
  const controlsDisabled = demo || (!settings && !error) || busy;

  const body = (ready: boolean) => (
    <>
      <SwitchRow label="アプリロック" description="生体認証か、端末の PIN・パターンで開きます"
        value={ready ? current.enabled : false} disabled={controlsDisabled || !ready}
        onValueChange={(enabled) => void changeLock({ ...current, enabled })} />

      {ready && current.enabled ? (
        <>
          <Text style={{ marginTop: 14, marginBottom: 8, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>ロックまで</Text>
          <SegmentedControl label="ロックまで" options={GRACE} value={current.grace} track="seg" minWidth={52}
            onChange={(grace) => void changeLock({ ...current, grace })} />
        </>
      ) : null}

      <View style={{ marginTop: 12, gap: 6 }}>
        <Note>{`起動時やアプリに戻ったときに、生体認証または端末の PIN・パターンなどで解除します。${pushEnabled ? '通知本文の表示は、プッシュ通知の「通知に内容を表示」で別に設定できます。' : ''}`}</Note>
        {Platform.OS === 'android' ? <Note>オンの間は、最近使ったアプリのプレビューを隠します。Android 12 以前ではスクリーンショットや画面録画も制限します。</Note> : null}
        {demo ? <Note>デモ中は、アプリロックと本人確認を変更できません。</Note> : null}
      </View>

      <View style={{ marginTop: 18 }}>
        <SwitchRow label="重要な操作の前に本人確認"
          value={stepUpOn === true}
          disabled={demo || stepUpOn === null || stepUpSaving || busy}
          onValueChange={(next) => void toggleStepUp(next)} />
      </View>

      <View style={{ marginTop: 8, gap: 6 }}>
        {stepUpFailed ? <FieldNote alert>{'生体認証の設定を読み書きできませんでした。'}</FieldNote> : null}
        <Note>保管庫の解除と変更、API キー・環境変数・MCP・連携の変更、Computer Use の開始・引き継ぎ、ツールの「常に許可」やコマンド承認のオフで端末認証を求めます。</Note>
      </View>

      <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
        <SettingsRow first label="ロック画面を見る" onPress={() => setPreview(true)} />
      </View>
    </>
  );

  return (
    <MockPage title="ロックと本人確認" onBack={() => navigation.goBack()}>
      {error ? (
        <Notice tone="error" text={error} action={settings ? undefined : '再試行'}
          onAction={settings ? undefined : () => void loadLock()} style={{ marginBottom: 12 }} />
      ) : null}
      {demo ? body(false) : settings ? body(true) : error ? null : <Loading />}
    </MockPage>
  );
}
