// D-ChatDictate's recording bar, in place of the input row while it is mounted: × (やめる), level bars, the
// elapsed time and ✓ (話し終えて文字にする), then 文字にしています… until the words land in the input box.
// Speech-to-text only. The recorder lives here so it exists (and polls) only while dictating.
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Text, View } from 'react-native';
import { RecordingPresets, getRecordingPermissionsAsync, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { BottomSheet, KeyValue, PrimaryButton, SecondaryButton, Spinner, Tap } from '../../../components';
import { useHermesClient } from '../../../hermes/client-context';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../../theme';
import { elapsedLabel, levelOf, STT_UNAVAILABLE, sttAvailable, transcribe } from '../logic/dictation';
import { Icon } from './Icon';
import { discard } from './pickers';

const BARS = 30;
const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
// mono AAC at 64 kb/s: speech needs no more, and a minute stays under 0.5 MB
const OPTIONS = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000, isMeteringEnabled: true };

/** What dictation is doing, for the screen's hero status (DictationStatus); null = not dictating. */
export type DictationPhase = 'listening' | 'transcribing';

export function DictationStatus({ phase }: { phase: DictationPhase | null }) {
  const { theme } = useTheme();
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (phase === 'listening') pulse.value = withRepeat(withTiming(1, { duration: 600 }), -1, true);
    return () => { cancelAnimation(pulse); pulse.value = 0; };
  }, [phase, pulse]);
  const dot = useAnimatedStyle(() => ({ opacity: 1 - 0.65 * pulse.value, transform: [{ scale: 1 - 0.3 * pulse.value }] }));
  if (!phase) return null;
  return (
    <View accessible accessibilityLiveRegion="polite" style={{ height: 24, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {phase === 'listening' ? <Animated.View style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.fg }, dot]} /> : <Spinner size={14} />}
      <Text style={{ ...fontStyle('500'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
        {phase === 'listening' ? '聴いています' : '文字にしています…'}
      </Text>
    </View>
  );
}

export interface DictateBarProps {
  /** The profile whose speech-to-text settings transcribe the recording. */
  profile: string;
  onPhase?: (phase: DictationPhase | null) => void;
  onText: (text: string) => void;
  /** The bar is done; `note` is a sentence to show (refused microphone, nothing heard, an error). */
  onClose: (note?: string) => void;
  /** `ink`: inside the ink composer (Bot Chat); `paper`: the default paper dock (Hub search). */
  tone?: 'paper' | 'ink';
  /** Agent colour for the done button; when omitted the ink/paper default is used. */
  accentColor?: string;
}

export function DictateBar({ profile, onPhase, onText, onClose, tone = 'paper', accentColor }: DictateBarProps) {
  const { theme } = useTheme();
  const onInk = tone === 'ink';
  const fg = onInk ? theme.invfg : theme.fg;
  const fg2 = onInk ? theme.invfg2 : theme.fg2;
  const okBg = accentColor ?? (onInk ? theme.invfg : theme.inv);
  const okFg = accentColor ? (theme.dark ? theme.bg : theme.fg) : (onInk ? theme.inv : theme.invfg);
  const client = useHermesClient();
  const recorder = useAudioRecorder(OPTIONS);
  const [phase, setPhase] = useState<'start' | 'permission' | 'request' | 'rec' | 'busy' | 'unavailable' | 'checking'>('start');
  const [ms, setMs] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));
  const alive = useRef(true);
  const abort = useRef(new AbortController());
  const armed = useRef(false);
  const uri = useRef<string | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  // start on mount; the recorder is released (and stops) on unmount, the recording file goes with it
  useEffect(() => {
    alive.current = true;
    abort.current = new AbortController();
    return () => {
      alive.current = false;
      abort.current.abort();
      if (uri.current) discard(uri.current);
      void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    };
  }, []);

  useEffect(() => {
    onPhase?.(phase === 'rec' ? 'listening' : phase === 'busy' || phase === 'checking' ? 'transcribing' : null);
    return () => onPhase?.(null);
  }, [phase, onPhase]);

  useEffect(() => {
    if (phase !== 'start' && phase !== 'request') return;
    let cancelled = false;
    void (async () => {
      try {
        const perm = phase === 'request' ? await requestRecordingPermissionsAsync() : await getRecordingPermissionsAsync();
        if (cancelled) return;
        if (phase === 'start' && !perm.granted && perm.canAskAgain) return setPhase('permission');
        if (!perm.granted)
          return close.current(perm.canAskAgain ? 'マイクを使う許可がありません' : 'マイクが許可されていません。端末の設定から許可してください');
        armed.current = true;
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        if (cancelled) return;
        await recorder.prepareToRecordAsync();
        if (cancelled) return;
        recorder.record();
        uri.current = recorder.uri;
        setPhase('rec');
        AccessibilityInfo.announceForAccessibility('聴いています');
      } catch {
        if (!cancelled) close.current('録音を始められませんでした');
      }
    })();
    return () => { cancelled = true; };
  }, [phase, recorder]);

  // leaving the app ends it: armed once the microphone is granted, since the permission dialog itself backgrounds
  // the app; a late 'active' from that dialog is harmless
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active' && armed.current) close.current();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (phase !== 'rec') return;
    const t = setInterval(() => {
      const s = recorder.getStatus();
      setMs(s.durationMillis);
      setLevels((l) => [...l.slice(1), s.metering === undefined ? 0.25 : levelOf(s.metering)]);
    }, 100);
    return () => clearInterval(t);
  }, [phase, recorder]);

  const done = async () => {
    if (phase !== 'rec' && phase !== 'unavailable') return;
    setPhase(phase === 'rec' ? 'busy' : 'checking');
    AccessibilityInfo.announceForAccessibility('文字にしています');
    try {
      if (phase === 'unavailable' && await sttAvailable(client, profile) === false) {
        if (alive.current) setPhase('unavailable');
        return;
      }
      if (!alive.current) return;
      if (phase === 'rec') await recorder.stop();
      const file = recorder.uri ?? uri.current;
      uri.current = file;
      if (!file) throw Error('録音を読み込めませんでした');
      const audio = await new File(file).base64();
      if (!alive.current) return;
      const text = await transcribe(client, profile, audio, { signal: abort.current.signal });
      if (!alive.current) return;
      onText(text);
      close.current();
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof Error && e.message === STT_UNAVAILABLE) return setPhase('unavailable');
      close.current(e instanceof Error && /[\u3040-\u30ff]/.test(e.message) ? e.message : '文字にできませんでした');
    }
  };

  const body = { ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 };
  const rec = phase === 'rec';
  const busy = phase === 'busy';
  return (
    <View style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center' }}>
      <Tap accessibilityLabel="音声入力をやめる" onPress={() => close.current()} style={HIT}>
        <Icon name="x" size={22} strokeWidth={2} color={fg} />
      </Tap>
      {busy ? (
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
          style={{ flex: 1, minWidth: 0, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: fg }}>文字にしています…</Text>
        </View>
      ) : (
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
          style={{ flex: 1, minWidth: 0, height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, overflow: 'hidden' }}>
          {levels.map((l, i) => (
            <View key={i} style={{ width: 4, height: rec ? 4 + Math.round(l * 30) : 4, borderRadius: 2, backgroundColor: rec ? fg : fg2 }} />
          ))}
        </View>
      )}
      {!rec ? (
        <View style={HIT} />
      ) : (
        <>
          <Text accessibilityLabel={`録音の長さ ${Math.floor(ms / 1000)} 秒`}
            style={{ paddingLeft: 8, paddingRight: 6, ...fontStyle('700'), ...TABULAR_NUMS, fontSize: 15, lineHeight: 20, color: fg }}>
            {elapsedLabel(ms)}
          </Text>
          <Tap accessibilityLabel="話し終えて文字にする" accessibilityState={{ disabled: !rec }} disabled={!rec} onPress={() => void done()} style={HIT}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: okBg, opacity: rec ? 1 : 0.5, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="check" size={23} strokeWidth={2.6} color={okFg} />
            </View>
          </Tap>
        </>
      )}
      <BottomSheet title="マイクを使えるようにしますか？" visible={phase === 'permission'} onClose={() => close.current()}>
        <View style={{ alignSelf: 'center', width: 56, height: 56, borderRadius: 28, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="mic" size={26} color={theme.fg} />
        </View>
        <Text style={[body, { textAlign: 'center', marginVertical: 12 }]}>話した内容を文字にするために使います。マイクを使うのは、音声入力と音声会話のあいだだけです。</Text>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <SecondaryButton label="あとで" onPress={() => close.current()} />
          <PrimaryButton label="許可する" style={{ flex: 1.4 }} onPress={() => setPhase('request')} />
        </View>
      </BottomSheet>
      <BottomSheet title={STT_UNAVAILABLE} visible={phase === 'unavailable' || phase === 'checking'} onClose={() => close.current()}>
        <View style={{ flexDirection: 'row', gap: 10, marginVertical: 8 }}>
          <Icon name="triangle-alert" size={20} color={theme.yellow} />
          <Text style={[body, { flex: 1 }]}>サーバーで音声認識が使える状態になっていません。サーバーの設定で音声認識の方法を選ぶと、ここから話して入力できます。</Text>
        </View>
        <View style={{ paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.fill2 }}>
          <KeyValue first label="設定の場所"><Text style={[body, fontStyle('400', true), { color: theme.fg }]}>config.yaml の stt</Text></KeyValue>
          <KeyValue label="いまの状態"><View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {phase === 'checking' && <Spinner size={13} />}<Text style={[body, { color: theme.fg }]}>{phase === 'checking' ? '確認しています…' : '使えません'}</Text>
          </View></KeyValue>
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 16 }}>
          <SecondaryButton label="閉じる" onPress={() => close.current()} />
          <PrimaryButton label="もう一度確認" icon="refresh-cw" disabled={phase === 'checking'} style={{ flex: 1.4 }} onPress={() => void done()} />
        </View>
      </BottomSheet>
    </View>
  );
}
