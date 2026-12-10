// D-ChatDictate's recording bar, in place of the input row while it is mounted: × (やめる), level bars, the
// elapsed time and ✓ (話し終えて文字にする), then 文字にしています… until the words land in the input box.
// Speech-to-text only. The recorder lives here so it exists (and polls) only while dictating.
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Text, View } from 'react-native';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import { Spinner, Tap } from '../../../components';
import { useHermesClient } from '../../../hermes/client-context';
import { useTheme } from '../../../theme';
import { elapsedLabel, levelOf, transcribe } from '../logic/dictation';
import { MONO } from './format';
import { Icon } from './Icon';
import { discard } from './pickers';

const BARS = 30;
const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
// mono AAC at 64 kb/s: speech needs no more, and a minute stays under 0.5 MB
const OPTIONS = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000, isMeteringEnabled: true };

/** What dictation is doing, for the screen's hero status (DictationStatus); null = not dictating. */
export type DictationPhase = 'listening' | 'transcribing';

/** The hero status line of D-ChatDictate: ● 聴いています (pulsing) / 文字にしています…; nothing while `phase` is null.
 * CONTRACT STUB (Wave 1A): the input track fills in the look; screens render it where their greeting sits. */
export function DictationStatus({ phase }: { phase: DictationPhase | null }) {
  const { theme } = useTheme();
  if (!phase) return null;
  return (
    <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={{ fontSize: 14, lineHeight: 24, color: theme.fg2 }}>
      {phase === 'listening' ? '聴いています' : '文字にしています…'}
    </Text>
  );
}

export interface DictateBarProps {
  /** The profile whose speech-to-text settings transcribe the recording. */
  profile: string;
  onText: (text: string) => void;
  /** The bar is done; `note` is a sentence to show (refused microphone, nothing heard, an error). */
  onClose: (note?: string) => void;
}

export function DictateBar({ profile, onText, onClose }: DictateBarProps) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const recorder = useAudioRecorder(OPTIONS);
  const [phase, setPhase] = useState<'start' | 'rec' | 'busy'>('start');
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
    void (async () => {
      try {
        const perm = await requestRecordingPermissionsAsync();
        if (!alive.current) return;
        if (!perm.granted)
          return close.current(perm.canAskAgain ? 'マイクを使う許可がありません' : 'マイクが許可されていません。端末の設定から許可してください');
        armed.current = true;
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        if (!alive.current) return;
        recorder.record();
        uri.current = recorder.uri;
        setPhase('rec');
        AccessibilityInfo.announceForAccessibility('聴いています');
      } catch {
        if (alive.current) close.current('録音を始められませんでした');
      }
    })();
    return () => {
      alive.current = false;
      abort.current.abort();
      if (uri.current) discard(uri.current);
      void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    };
  }, [recorder]);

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
    if (phase !== 'rec') return;
    setPhase('busy');
    AccessibilityInfo.announceForAccessibility('文字にしています');
    try {
      await recorder.stop();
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
      if (alive.current) close.current(e instanceof Error && /[\u3040-\u30ff]/.test(e.message) ? e.message : '文字にできませんでした');
    }
  };

  const rec = phase === 'rec';
  return (
    <View style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center' }}>
      <Tap accessibilityLabel="音声入力をやめる" onPress={() => close.current()} style={HIT}>
        <Icon name="x" size={22} strokeWidth={2} color={theme.fg} />
      </Tap>
      {phase === 'busy' ? (
        <View accessible accessibilityLiveRegion="polite" accessibilityLabel="文字にしています"
          style={{ flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Spinner size={14} />
          <Text style={{ fontSize: 14, lineHeight: 20, color: theme.fg2 }}>文字にしています…</Text>
        </View>
      ) : (
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
          style={{ flex: 1, minWidth: 0, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, overflow: 'hidden' }}>
          {levels.map((l, i) => (
            <View key={i} style={{ width: 3, height: 3 + Math.round(l * 29), borderRadius: 2, backgroundColor: rec ? theme.fg : theme.fg2 }} />
          ))}
        </View>
      )}
      {phase === 'busy' ? (
        <View style={HIT} />
      ) : (
        <>
          <Text accessibilityLabel={`録音の長さ ${Math.floor(ms / 1000)} 秒`}
            style={{ paddingLeft: 8, paddingRight: 6, fontFamily: MONO, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {elapsedLabel(ms)}
          </Text>
          <Tap accessibilityLabel="話し終えて文字にする" accessibilityState={{ disabled: !rec }} disabled={!rec} onPress={() => void done()} style={HIT}>
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.inv, opacity: rec ? 1 : 0.5, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="check" size={20} strokeWidth={2.6} color={theme.invfg} />
            </View>
          </Tap>
        </>
      )}
    </View>
  );
}
