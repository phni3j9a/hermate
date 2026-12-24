// Bottom playback + scrub control for the memory tree map (#235):
// 再生/一時停止, a 90日前 → 今日 track with ring ticks, and the 今日 / N日前 readout.
import { memo, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { AppIcon, Tap } from '../../../components';
import { fontStyle, TABULAR_NUMS, THEMES } from '../../../theme';
import { cutoffLabelForReveal, revealForAgeDays } from './treering';
import type { RevealSignal } from './reveal-signal';

export interface TimelineProps {
  revealSignal: RevealSignal;
  onScrub: (reveal: number) => void;
  onTogglePlay: () => void;
  playing: boolean;
}

const NIGHT_FG = THEMES.dark.fg;
const NIGHT_SOFT = 'rgba(220,223,228,0.58)';
const TRACK = 'rgba(220,223,228,0.16)';
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const TICKS = [revealForAgeDays(30), revealForAgeDays(7)] as const;

export const Timeline = memo(function Timeline({
  revealSignal,
  onScrub,
  onTogglePlay,
  playing,
}: TimelineProps) {
  const [reveal, setReveal] = useState(() => revealSignal.get());
  const [trackW, setTrackW] = useState(0);
  const trackWRef = useRef(0);

  useEffect(() => revealSignal.subscribe(setReveal), [revealSignal]);

  const scrubAt = (x: number | undefined) => {
    const w = trackWRef.current;
    if (x == null || w <= 0) return;
    onScrub(clamp01(x / w));
  };

  const scrub = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    shouldCancelWhenOutside: false,
    onTouchesDown: (e) => scrubAt(e.allTouches[0]?.x),
    onTouchesMove: (e) => scrubAt(e.allTouches[0]?.x),
  });

  const shown = clamp01(reveal);
  const thumbLeft = Math.max(0, Math.min(Math.max(0, trackW - 20), shown * trackW - 10));

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48 }}>
      <Tap
        accessibilityRole="button"
        accessibilityLabel={playing ? '記憶の推移を一時停止' : '記憶の推移を再生'}
        onPress={onTogglePlay}
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
      >
        <View style={{
          width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(220,223,228,0.14)',
          alignItems: 'center', justifyContent: 'center',
        }}>
          <AppIcon name={playing ? 'pause' : 'play'} size={18} strokeWidth={2.2} color={NIGHT_FG} />
        </View>
      </Tap>

      <GestureDetector gesture={scrub}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="記憶の推移"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(shown * 100), text: cutoffLabelForReveal(shown) }}
          accessibilityActions={[{ name: 'increment', label: '新しい記憶を表示' }, { name: 'decrement', label: '古い記憶だけを表示' }]}
          onAccessibilityAction={(e) => {
            const name = e.nativeEvent.actionName;
            if (name === 'increment') onScrub(clamp01(shown + 0.05));
            else if (name === 'decrement') onScrub(clamp01(shown - 0.05));
          }}
          onLayout={(e) => {
            const next = e.nativeEvent.layout.width;
            trackWRef.current = next;
            setTrackW((prev) => (Math.abs(prev - next) < 0.5 ? prev : next));
          }}
          style={{ flex: 1, height: 44, justifyContent: 'center' }}
        >
          <View pointerEvents="none" style={{ height: 44, justifyContent: 'center' }}>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: TRACK, overflow: 'hidden' }}>
              <View style={{ width: `${shown * 100}%`, height: 8, borderRadius: 4, backgroundColor: NIGHT_FG }} />
            </View>
            {TICKS.map((tick) => (
              <View key={tick} style={{
                position: 'absolute', left: `${tick * 100}%`, top: 11, width: 1.5, height: 22,
                marginLeft: -0.75, borderRadius: 1, backgroundColor: NIGHT_SOFT, opacity: 0.55,
              }} />
            ))}
            {trackW > 0 ? (
              <View style={{
                position: 'absolute', top: 12, left: thumbLeft, width: 20, height: 20, borderRadius: 10,
                backgroundColor: NIGHT_FG, borderWidth: 4, borderColor: '#1B1E24',
                boxShadow: '0 1px 4px rgba(0, 0, 0, 0.45)',
              }} />
            ) : null}
          </View>
        </View>
      </GestureDetector>

      <View style={{ width: 72, alignItems: 'flex-end', justifyContent: 'center' }}>
        <View style={{
          minWidth: 68, minHeight: 32, paddingHorizontal: 8, borderRadius: 12,
          backgroundColor: 'rgba(220,223,228,0.12)', alignItems: 'center', justifyContent: 'center',
        }}>
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={1}
            style={{ fontSize: 13, lineHeight: 18, ...fontStyle('700'), ...TABULAR_NUMS, color: NIGHT_FG }}
          >
            {cutoffLabelForReveal(shown)}
          </Text>
        </View>
      </View>
    </View>
  );
});
