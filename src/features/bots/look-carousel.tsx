// The new-Agent face carousel (#227): design/mock/js/create.js + engine.js, drawn as crisp
// Animated SVG faces. The 12 candidates (plus a drawn shape) sit on a circular horizontal ring:
// a RNGH pan drags the ring, releases spring to the nearest/shortest projected card, and only the
// centred candidate opens its eyes. Colour changes repaint every candidate live. Reusable pieces
// are exported for the appearance screen (AgentColorPicker and StrokeCanvas live beside this).
import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion, cancelAnimation, useAnimatedProps, useAnimatedReaction, useAnimatedStyle,
  useSharedValue, withSpring, type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { G, Path } from 'react-native-svg';
import { outlineToSvgPath } from '../../components/face-shapes';
import { agentColor } from '../../theme/tokens';
import { useTheme } from '../../theme';
import {
  LOOK_SHAPE_SVG_RADIUS, lookBroad, lookOutline, lookStageMetrics, type LookEntry,
} from './look-logic';

const AnimatedG = Animated.createAnimatedComponent(G<{ opacity?: number }>);

// Same simple eyes as the mock's faceSVG(): two upright rounded strokes awake, two arcs dozing.
const OPEN_EYES = 'M39.8 44l-1.6 11M61.8 44l-1.6 11';
const CLOSED_EYES = 'M33 50q6 6 12 0M55 50q6 6 12 0';
const EYE_INK = { light: '#383A42', dark: '#21252B' } as const;

const SPRING_LOOK = {
  stiffness: 170,
  damping: 21,
  mass: 1,
  reduceMotion: ReduceMotion.System,
} as const;

export interface LookCarouselHandle {
  /** Move one candidate around the ring (-1 left / +1 right, wrapping). */
  step(direction: number): void;
  /** Glide to a candidate by its shortest way around the ring (thumbnail tap). */
  goTo(index: number): void;
}

export interface LookCarouselProps {
  entries: readonly LookEntry[];
  /** Index shown in the centre on mount (e.g. after a drawn shape joins the ring). */
  initialIndex?: number;
  onSelect?: (index: number) => void;
  /** Fired when a drag begins, e.g. to dismiss the swipe hint. */
  onInteractionStart?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

interface CandidateProps {
  entry: LookEntry;
  index: number;
  count: SharedValue<number>;
  pos: SharedValue<number>;
  stageW: SharedValue<number>;
  stageH: SharedValue<number>;
  stageR: SharedValue<number>;
  gap: SharedValue<number>;
  baseSize: number;
  /** Stage centre in local coordinates. */
  cx: number;
  cy: number;
  dark: boolean;
}

/** One face on the ring: position, tilt, size and eye state are all driven by the shared `pos`. */
const LookCandidate = React.memo(function LookCandidate({
  entry, index, count, pos, stageW, stageH, stageR, gap, baseSize, cx, cy, dark,
}: CandidateProps) {
  const path = useMemo(() => outlineToSvgPath(lookOutline(entry), LOOK_SHAPE_SVG_RADIUS), [entry]);
  const broad = useMemo(() => lookBroad(entry), [entry]);
  const fill = agentColor(entry.color, dark);
  const ink = dark ? EYE_INK.dark : EYE_INK.light;

  const asleep = useAnimatedProps(() => {
    const n = Math.max(1, count.value);
    let d = (((index - pos.value) % n) + n) % n;
    if (d > n / 2) d -= n;
    const k = Math.abs(d);
    return { opacity: Math.max(0, Math.min(1, (k - 0.2) / 0.3)) };
  });
  const awake = useAnimatedProps(() => {
    const n = Math.max(1, count.value);
    let d = (((index - pos.value) % n) + n) % n;
    if (d > n / 2) d -= n;
    const k = Math.abs(d);
    return { opacity: 1 - Math.max(0, Math.min(1, (k - 0.2) / 0.3)) };
  });

  const motion = useAnimatedStyle(() => {
    const n = Math.max(1, count.value);
    let d = (((index - pos.value) % n) + n) % n;
    if (d > n / 2) d -= n;
    const k = Math.abs(d);
    const t = Math.max(0, Math.min(1, 1 - k));
    const q = t * t * (3 - 2 * t);
    const scale = broad * (0.5 + 0.5 * q);
    const w = stageW.value, h = stageH.value, R = stageR.value;
    const x = d * gap.value;
    const y = Math.min(k, 1.6) ** 2 * R * 0.3;
    const opacity = k > 2.35 ? 0 : 1;
    const rotate = `${(d * 0.5 * 180) / Math.PI}deg`;
    return {
      opacity,
      transform: [{ translateX: x }, { translateY: y }, { rotate }, { scale }],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.face,
        {
          width: baseSize,
          height: baseSize,
          left: cx - baseSize / 2,
          top: cy - baseSize / 2,
        },
        motion,
      ]}
    >
      <Svg width="100%" height="100%" viewBox="0 0 100 100" accessible={false}>
        <Path d={path} fill={fill} />
        <AnimatedG animatedProps={asleep}>
          <Path d={CLOSED_EYES} stroke={ink} strokeWidth={5} strokeLinecap="round" fill="none" />
        </AnimatedG>
        <AnimatedG animatedProps={awake}>
          <Path d={OPEN_EYES} stroke={ink} strokeWidth={9} strokeLinecap="round" fill="none" />
        </AnimatedG>
      </Svg>
    </Animated.View>
  );
});

export const LookCarousel = React.forwardRef<LookCarouselHandle, LookCarouselProps>(function LookCarousel({
  entries, initialIndex = 0, onSelect, onInteractionStart, disabled = false, style,
}, ref) {
  const { theme } = useTheme();
  const countRef = useRef(Math.max(1, entries.length));
  countRef.current = Math.max(1, entries.length);
  const start = useRef(
    entries.length ? ((initialIndex % entries.length) + entries.length) % entries.length : 0,
  ).current;

  const pos = useSharedValue(start);
  const targetRef = useRef(start);
  const dragStart = useSharedValue(start);
  const count = useSharedValue(countRef.current);
  const stageW = useSharedValue(0);
  const stageH = useSharedValue(0);
  const stageR = useSharedValue(80);
  const gap = useSharedValue(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onInteractionRef = useRef(onInteractionStart);
  onInteractionRef.current = onInteractionStart;

  useLayoutEffect(() => {
    count.value = Math.max(1, entries.length);
  }, [entries.length, count]);

  const emitSelect = useCallback((index: number) => {
    onSelectRef.current?.(index);
  }, []);
  const emitInteraction = useCallback(() => {
    onInteractionRef.current?.();
  }, []);
  const syncTarget = useCallback((value: number) => {
    targetRef.current = value;
  }, []);

  // Announce the centred candidate as soon as the rounded position changes (including wrap).
  useAnimatedReaction(
    () => {
      const n = Math.max(1, count.value);
      return (((Math.round(pos.value) % n) + n) % n);
    },
    (current, previous) => {
      if (current !== previous) scheduleOnRN(emitSelect, current);
    },
    [emitSelect],
  );

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (!(width > 0) || !(height > 0)) return;
    const metrics = lookStageMetrics(width, height);
    stageW.value = width;
    stageH.value = height;
    stageR.value = metrics.radius;
    gap.value = metrics.gap;
    setSize((prev) => (prev.w === width && prev.h === height ? prev : { w: width, h: height }));
  }, [stageW, stageH, stageR, gap]);

  const step = useCallback((direction: number) => {
    if (disabledRef.current || !Number.isFinite(direction) || direction === 0) return;
    const next = Math.round(targetRef.current) + (direction < 0 ? -1 : 1);
    targetRef.current = next;
    pos.value = withSpring(next, SPRING_LOOK);
    onInteractionRef.current?.();
  }, [pos]);

  const goTo = useCallback((index: number) => {
    if (disabledRef.current) return;
    const n = Math.max(1, countRef.current);
    const base = Math.round(targetRef.current);
    let delta = (((index - base) % n) + n) % n;
    if (delta > n / 2) delta -= n;
    const next = base + delta;
    targetRef.current = next;
    pos.value = withSpring(next, SPRING_LOOK);
    onInteractionRef.current?.();
  }, [pos]);

  useImperativeHandle(ref, () => ({ step, goTo }), [step, goTo]);

  const pan = usePanGesture({
    enabled: !disabled,
    activeOffsetX: [-8, 8],
    failOffsetY: [-18, 18],
    maxPointers: 1,
    onActivate: () => {
      'worklet';
      dragStart.value = pos.value;
      cancelAnimation(pos);
      scheduleOnRN(emitInteraction);
    },
    onUpdate: (event) => {
      'worklet';
      const g = gap.value || 1;
      const dx = Number.isFinite(event.translationX) ? event.translationX : 0;
      pos.value = dragStart.value - dx / g;
    },
    onDeactivate: (event) => {
      'worklet';
      const g = gap.value || 1;
      const rawVelocity = Number.isFinite(event.velocityX) ? event.velocityX : 0;
      const velocity = -rawVelocity / g;
      const moved = pos.value - dragStart.value;
      const carry = Math.max(-2.4, Math.min(2.4, velocity * 0.16));
      let to = Math.round(pos.value + carry);
      if (to === Math.round(dragStart.value) && Math.abs(moved) > 0.16) to += Math.sign(moved);
      scheduleOnRN(syncTarget, to);
      pos.value = withSpring(to, {
        ...SPRING_LOOK,
        velocity: Math.max(-9, Math.min(9, velocity)),
      });
    },
  });

  const metrics = lookStageMetrics(size.w, size.h);
  const showFaces = size.w > 0 && size.h > 0 && entries.length > 0;

  useEffect(() => () => {
    cancelAnimation(pos);
  }, [pos]);

  return (
    <GestureDetector gesture={pan}>
      <View
        collapsable={false}
        accessible={false}
        onLayout={onLayout}
        style={[styles.stage, style]}
      >
        {showFaces ? entries.map((entry, index) => (
          <LookCandidate
            key={entry.key}
            entry={entry}
            index={index}
            count={count}
            pos={pos}
            stageW={stageW}
            stageH={stageH}
            stageR={stageR}
            gap={gap}
            baseSize={metrics.baseSize}
            cx={size.w / 2}
            cy={size.h / 2}
            dark={theme.dark}
          />
        )) : null}
      </View>
    </GestureDetector>
  );
});

/** The small monochrome outline used by the radio thumbnails under the stage. */
export function LookGlyph({ entry, size = 20, color }: { entry: LookEntry; size?: number; color?: string }) {
  const { theme } = useTheme();
  const path = useMemo(() => outlineToSvgPath(lookOutline(entry), 38), [entry]);
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <Path d={path} fill={color ?? theme.fg} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: 'hidden' },
  face: { position: 'absolute' },
});
