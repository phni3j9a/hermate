// The Team body, Ask dock and flying pill share a layout parent, even when the keyboard resizes it.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { buzz } from '../../components/motion';
import { fontStyle, useTheme } from '../../theme';
import type { AgentWorld } from './world';
import {
  FEED_DURATION_MS, FEED_IMPACT_BOING, FEED_IMPACT_SMILE, canFeed, createFeedGate, feedFrame,
  feedText, pointInView, type FeedFrame, type FeedGate, type FeedLook, type FeedPoint,
} from './team-feed';

type Finish = 'impact' | 'finish' | 'abort';

export function useTeamFeed(world: AgentWorld, invalidate: () => void) {
  const { theme } = useTheme();
  const body = useRef<FeedPoint | null>(null);
  const lookRef = useRef<FeedLook | null>(null);
  const active = useRef<{ id: string; gate: FeedGate; raf: number } | null>(null);
  const [pill, setPill] = useState<string | null>(null);
  const frame = useSharedValue<FeedFrame | null>(null);
  const size = useSharedValue({ width: 0, height: 0 });
  const style = useAnimatedStyle(() => {
    const f = frame.value;
    if (!f || !size.value.width) return { opacity: 0 };
    return {
      opacity: 1,
      transform: [
        { translateX: f.x - size.value.width / 2 }, { translateY: f.y - size.value.height / 2 },
        { scale: f.scale }, { rotate: `${f.rotation}deg` },
      ],
    };
  });

  const cancel = useCallback((mode: Finish) => {
    const flight = active.current;
    if (!flight) return;
    active.current = null; // onFinish may itself close Ask
    cancelAnimationFrame(flight.raf);
    lookRef.current = null;
    const mate = world.mates.find((m) => m.id === flight.id);
    if (mate) {
      mate.look = null;
      mate.mouth.t = 0;
      if (mode === 'impact') {
        mate.boing(FEED_IMPACT_BOING);
        mate.smile(FEED_IMPACT_SMILE);
        buzz('light', world.reducedMotion);
      } else mate.mouth.snap();
      invalidate();
    }
    setPill(null);
    if (mode === 'abort') flight.gate.abort();
    else flight.gate.complete();
  }, [world, invalidate]);

  useEffect(() => {
    // Home/lock can suspend rAF without blurring the navigation route. Hand off before that happens.
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') cancel('finish');
    });
    return () => { sub.remove(); cancel('abort'); };
  }, [cancel]);

  const start = useCallback((id: string, text: string, origin: FeedPoint | undefined, listing: boolean, onFinish: () => void) => {
    const mate = world.mates.find((m) => m.id === id);
    if (AppState.currentState !== 'active' || active.current || !body.current || !mate || !origin ||
        !canFeed({ reducedMotion: world.reducedMotion, listing, targetVisible: !mate.away, origin })) return false;
    const flight = { id, gate: createFeedGate(onFinish), raf: 0 };
    active.current = flight;
    lookRef.current = { id, ...pointInView(origin, body.current) };
    mate.mouth.t = 1;
    invalidate();
    setPill(feedText(text));
    size.value = { width: 0, height: 0 };
    frame.value = { ...origin, scale: 1, rotation: 0 };
    const startTime = performance.now();
    const step = () => {
      if (active.current !== flight) return;
      const offset = body.current;
      if (!offset || world.reducedMotion || mate.away || !world.mates.includes(mate)) return cancel('finish');
      const [mx, my] = mate.mouthAt();
      const t = (performance.now() - startTime) / FEED_DURATION_MS;
      if (t >= 1) return cancel('impact');
      const point = feedFrame(t, origin, { x: mx + offset.x, y: my + offset.y });
      frame.value = point;
      lookRef.current = { id, ...pointInView(point, offset) };
      flight.raf = requestAnimationFrame(step);
    };
    flight.raf = requestAnimationFrame(step);
    return true;
  }, [world, invalidate, frame, size, cancel]);

  const node = pill ? (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { zIndex: 40 }]}>
      <Animated.View onLayout={({ nativeEvent: { layout } }) => { size.value = { width: layout.width, height: layout.height }; }}
        style={[{ position: 'absolute', left: 0, top: 0, maxWidth: 250, paddingVertical: 11, paddingHorizontal: 17,
          borderRadius: 22, backgroundColor: theme.inv }, style]}>
        <Text numberOfLines={1} style={{ ...fontStyle('700'), color: theme.invfg, fontSize: 15, lineHeight: 22 }}>{pill}</Text>
      </Animated.View>
    </View>
  ) : null;

  return { start, cancel, lookRef, body, node };
}
