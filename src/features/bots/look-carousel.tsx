// The new-Agent face carousel (#227): design/mock/js/create.js + engine.js, drawn as crisp
// Animated SVG faces. The 12 candidates (plus a drawn shape) sit on a circular horizontal ring:
// a RNGH pan drags the ring, releases spring to the nearest/shortest projected card, and only the
// centred candidate opens its eyes. Colour changes repaint every candidate live. Reusable pieces
// are exported for the appearance screen (AgentColorPicker and StrokeCanvas live beside this).
import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle,
} from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing, ReduceMotion, cancelAnimation, useAnimatedProps, useAnimatedReaction, useAnimatedStyle,
  useReducedMotion as useReanimatedReducedMotion, useSharedValue, withDelay, withSequence, withSpring,
  withTiming, type SharedValue, type WithSpringConfig,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { G, Path } from 'react-native-svg';
import { buzz, useReducedMotion as useLiveReducedMotion } from '../../components/motion';
import { agentColor } from '../../theme/tokens';
import { useTheme } from '../../theme';
import { lookBirthPath, lookBirthPose, lookCenterFaceHit, type LookBirth } from './look-birth';
import {
  goToLookTarget, lookBroad, lookPath, lookReleaseTarget, lookStageMetrics, stepLookTarget, wrapLookIndex,
  type LookEntry,
} from './look-logic';

const AnimatedG = Animated.createAnimatedComponent(G<{ opacity?: number }>);

// Same simple eyes as the mock's faceSVG(): two upright rounded strokes awake, two arcs dozing,
// two upward arcs smiling (happy).
const OPEN_EYES = 'M39.8 44l-1.6 11M61.8 44l-1.6 11';
const CLOSED_EYES = 'M33 50q6 6 12 0M55 50q6 6 12 0';
const HAPPY_EYES = 'M33 53q6-11 12 0M55 53q6-11 12 0';
const EYE_INK = { light: '#383A42', dark: '#21252B' } as const;

const SPRING_LOOK = {
  stiffness: 170,
  damping: 21,
  mass: 1,
  reduceMotion: ReduceMotion.System,
} as const;
/** The mock's fly spring (new Spring(1, 70, 14)): a quick glide with a small overshoot. */
const SPRING_BIRTH: WithSpringConfig = {
  stiffness: 70,
  damping: 14,
  mass: 1,
  reduceMotion: ReduceMotion.System,
};
const BOUNCE_ARM = { stiffness: 300, damping: 11, mass: 1, reduceMotion: ReduceMotion.System } as const;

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
  /** The newly drawn outline starts at its stroke bbox and springs into the centre (#247). */
  birth?: LookBirth | null;
  /** Called once after the birth flight lands (and buzzes), so the parent can clear `birth`. */
  onBirthDone?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

interface CandidateProps {
  entry: LookEntry;
  index: number;
  count: SharedValue<number>;
  pos: SharedValue<number>;
  stageR: SharedValue<number>;
  gap: SharedValue<number>;
  baseSize: number;
  /** Stage centre in local coordinates. */
  cx: number;
  cy: number;
  dark: boolean;
  /** True for the single drawn (`mine`) candidate that receives the birth flight. */
  birthTarget: boolean;
  birthProgress: SharedValue<number>;
  flight: SharedValue<ReturnType<typeof lookBirthPath> | null>;
  bounce: SharedValue<number>;
  bounceIndex: SharedValue<number>;
  happy: SharedValue<number>;
  happyIndex: SharedValue<number>;
}

/** One face on the ring: position, tilt, size and eye state are all driven by the shared `pos`. */
const LookCandidate = React.memo(function LookCandidate({
  entry, index, count, pos, stageR, gap, baseSize, cx, cy, dark,
  birthTarget, birthProgress, flight,
  bounce, bounceIndex, happy, happyIndex,
}: CandidateProps) {
  const path = useMemo(() => lookPath(entry), [entry]);
  const broad = useMemo(() => lookBroad(entry), [entry]);
  const fill = agentColor(entry.color, dark);
  const ink = dark ? EYE_INK.dark : EYE_INK.light;

  const asleep = useAnimatedProps(() => {
    const n = Math.max(1, count.value);
    let d = (((index - pos.value) % n) + n) % n;
    if (d > n / 2) d -= n;
    const k = Math.abs(d);
    const smile = happyIndex.value === index && k < 0.5 ? Math.max(0, Math.min(1, happy.value)) : 0;
    return { opacity: Math.max(0, Math.min(1, (k - 0.2) / 0.3)) * (1 - smile) };
  });
  const awake = useAnimatedProps(() => {
    const n = Math.max(1, count.value);
    let d = (((index - pos.value) % n) + n) % n;
    if (d > n / 2) d -= n;
    const k = Math.abs(d);
    const smile = happyIndex.value === index && k < 0.5 ? Math.max(0, Math.min(1, happy.value)) : 0;
    return { opacity: (1 - Math.max(0, Math.min(1, (k - 0.2) / 0.3))) * (1 - smile) };
  });
  const smiling = useAnimatedProps(() => {
    const n = Math.max(1, count.value);
    let d = (((index - pos.value) % n) + n) % n;
    if (d > n / 2) d -= n;
    const k = Math.abs(d);
    if (happyIndex.value !== index || k > 0.5) return { opacity: 0 };
    return { opacity: Math.max(0, Math.min(1, happy.value)) };
  });

  const motion = useAnimatedStyle(() => {
    const n = Math.max(1, count.value);
    let d = (((index - pos.value) % n) + n) % n;
    if (d > n / 2) d -= n;
    const k = Math.abs(d);
    const t = Math.max(0, Math.min(1, 1 - k));
    const q = t * t * (3 - 2 * t);
    const R = stageR.value;
    let x = d * gap.value;
    let y = Math.min(k, 1.6) ** 2 * R * 0.3;
    let scale = broad * (0.5 + 0.5 * q);
    let rotate = d * 0.5;
    let opacity = k > 2.35 ? 0 : 1;
    if (birthTarget && R > 0) {
      if (!flight.value) opacity = 0; // hidden until the stage origin is measured
      else {
        const pose = lookBirthPose(flight.value, birthProgress.value);
        x = pose.x - cx;
        y = pose.y - cy;
        scale = pose.radius / R;
        rotate = 0;
      }
    }
    const hit = bounceIndex.value === index ? bounce.value : 0;
    if (hit !== 0) scale *= 1 + 0.14 * hit;
    return {
      opacity,
      transform: [{ translateX: x }, { translateY: y }, { rotate: `${(rotate * 180) / Math.PI}deg` }, { scale }],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.face,
        {
          zIndex: birthTarget ? 1 : 0,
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
        <AnimatedG animatedProps={smiling}>
          <Path d={HAPPY_EYES} stroke={ink} strokeWidth={5} strokeLinecap="round" fill="none" />
        </AnimatedG>
      </Svg>
    </Animated.View>
  );
});

export const LookCarousel = React.forwardRef<LookCarouselHandle, LookCarouselProps>(function LookCarousel({
  entries, initialIndex = 0, onSelect, onInteractionStart, birth, onBirthDone, disabled = false, style,
}, ref) {
  const { theme } = useTheme();
  const reduced = useLiveReducedMotion(useReanimatedReducedMotion());
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const countRef = useRef(Math.max(1, entries.length));
  countRef.current = Math.max(1, entries.length);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const onBirthDoneRef = useRef(onBirthDone);
  onBirthDoneRef.current = onBirthDone;
  const start = useRef(
    entries.length ? ((initialIndex % entries.length) + entries.length) % entries.length : 0,
  ).current;
  const centerRef = useRef(start);

  const pos = useSharedValue(start);
  const targetRef = useRef(start);
  const dragStart = useSharedValue(start);
  const count = useSharedValue(countRef.current);
  const stageR = useSharedValue(80);
  const gap = useSharedValue(0);
  const stageRef = useRef<React.ComponentRef<typeof View>>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onInteractionRef = useRef(onInteractionStart);
  onInteractionRef.current = onInteractionStart;

  const bounce = useSharedValue(0);
  const bounceIndex = useSharedValue(-1);
  const happy = useSharedValue(0);
  const happyIndex = useSharedValue(-1);
  const birthProgress = useSharedValue(0);
  const flight = useSharedValue<ReturnType<typeof lookBirthPath> | null>(null);
  const birthActiveRef = useRef(false);

  useLayoutEffect(() => {
    count.value = Math.max(1, entries.length);
  }, [entries.length, count]);

  const emitSelect = useCallback((index: number) => {
    centerRef.current = index;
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
    stageR.value = metrics.radius;
    gap.value = metrics.gap;
    setSize((prev) => (prev.w === width && prev.h === height ? prev : { w: width, h: height }));
  }, [stageR, gap]);

  const triggerBounce = useCallback((index: number, still: boolean) => {
    if (still) return;
    bounceIndex.value = index;
    bounce.value = 0;
    bounce.value = withSequence(
      withTiming(1, { duration: 85, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.System }),
      withSpring(0, BOUNCE_ARM),
    );
  }, [bounce, bounceIndex]);

  const triggerSmile = useCallback((index: number, still: boolean) => {
    happyIndex.value = index;
    happy.value = 0;
    // Reduced motion still shows the expression, but changes instantly and holds it statically.
    const mode = still ? ReduceMotion.Never : ReduceMotion.System;
    happy.value = withSequence(
      withTiming(1, { duration: still ? 0 : 110, easing: Easing.out(Easing.quad), reduceMotion: mode }),
      withDelay(800, withTiming(0, { duration: still ? 0 : 220, easing: Easing.in(Easing.quad), reduceMotion: mode }), mode),
    );
  }, [happy, happyIndex]);

  const handleCenterTap = useCallback((x: number, y: number) => {
    if (disabledRef.current || birthActiveRef.current) return;
    const { w, h } = sizeRef.current;
    if (!(w > 0) || !(h > 0)) return;
    const list = entriesRef.current;
    if (!list.length) return;
    const index = wrapLookIndex(centerRef.current, list.length);
    const entry = list[index];
    if (!entry) return;
    const metrics = lookStageMetrics(w, h);
    if (!lookCenterFaceHit(x, y, w, h, metrics.radius, lookBroad(entry))) return;
    triggerBounce(index, reducedRef.current);
    triggerSmile(index, reducedRef.current);
    buzz('light', reducedRef.current);
  }, [triggerBounce, triggerSmile]);

  const endBirth = useCallback(() => {
    if (!birthActiveRef.current) return;
    birthActiveRef.current = false;
    cancelAnimation(birthProgress);
    onBirthDoneRef.current?.();
  }, [birthProgress]);

  const landBirth = useCallback(() => {
    if (!birthActiveRef.current) return;
    endBirth();
    triggerBounce(start, reducedRef.current);
  }, [start, endBirth, triggerBounce]);

  useLayoutEffect(() => {
    if (!birth || !size.w || !size.h) return;
    if (reduced) { onBirthDoneRef.current?.(); return; }
    birthActiveRef.current = true;
    let cancelled = false;
    const timer = setTimeout(endBirth, 250); // fall back if native measurement never answers
    stageRef.current?.measureInWindow((x, y, width, height) => {
      if (cancelled || !birthActiveRef.current) return;
      clearTimeout(timer);
      if (!(width > 0 && height > 0) || !Number.isFinite(x + y)) { endBirth(); return; }
      const radius = lookStageMetrics(width, height).radius * lookBroad(entriesRef.current[start]);
      flight.value = lookBirthPath(birth, { x, y, width, height }, radius);
      buzz('double', reduced);
      birthProgress.value = withSpring(1, SPRING_BIRTH, (finished) => {
        if (finished) scheduleOnRN(landBirth);
      });
    });
    return () => {
      cancelled = true;
      birthActiveRef.current = false;
      clearTimeout(timer);
      cancelAnimation(birthProgress);
    };
  }, [birth, reduced, size.w, size.h, start, flight, birthProgress, endBirth, landBirth]);

  const step = useCallback((direction: number) => {
    if (disabledRef.current || !Number.isFinite(direction) || direction === 0) return;
    endBirth();
    const next = stepLookTarget(targetRef.current, direction);
    targetRef.current = next;
    pos.value = withSpring(next, SPRING_LOOK);
    onInteractionRef.current?.();
  }, [pos, endBirth]);

  const goTo = useCallback((index: number) => {
    if (disabledRef.current) return;
    const n = Math.max(1, countRef.current);
    endBirth();
    const next = goToLookTarget(targetRef.current, index, n);
    targetRef.current = next;
    pos.value = withSpring(next, SPRING_LOOK);
    onInteractionRef.current?.();
  }, [pos, endBirth]);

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
      scheduleOnRN(endBirth);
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
      const to = lookReleaseTarget(dragStart.value, pos.value, velocity);
      scheduleOnRN(syncTarget, to);
      pos.value = withSpring(to, {
        ...SPRING_LOOK,
        velocity: Math.max(-9, Math.min(9, velocity)),
      });
    },
  });

  // Competing (race) so a drag starts the pan at once while a short press can tap the centre face.
  const tap = useTapGesture({
    enabled: !disabled,
    maxDuration: 450,
    maxDistance: 8,
    onActivate: (event) => {
      'worklet';
      scheduleOnRN(handleCenterTap, event.x, event.y);
    },
  });
  const gesture = useCompetingGestures(tap, pan);

  const metrics = lookStageMetrics(size.w, size.h);
  const showFaces = size.w > 0 && size.h > 0 && entries.length > 0;

  useEffect(() => () => {
    cancelAnimation(pos);
    cancelAnimation(bounce);
    cancelAnimation(happy);
  }, [pos, bounce, happy]);

  return (
    <GestureDetector gesture={gesture}>
      <View
        ref={stageRef}
        collapsable={false}
        accessible={false}
        onLayout={onLayout}
        style={[styles.stage, style, birth && !reduced ? { overflow: 'visible' } : null]}
      >
        {showFaces ? entries.map((entry, index) => (
          <LookCandidate
            key={entry.key}
            entry={entry}
            index={index}
            count={count}
            pos={pos}
            stageR={stageR}
            gap={gap}
            baseSize={metrics.baseSize}
            cx={size.w / 2}
            cy={size.h / 2}
            dark={theme.dark}
            birthTarget={!!birth && !reduced && entry.form === 'mine'}
            flight={flight}
            birthProgress={birthProgress}
            bounce={bounce}
            bounceIndex={bounceIndex}
            happy={happy}
            happyIndex={happyIndex}
          />
        )) : null}
      </View>
    </GestureDetector>
  );
});

/** The small monochrome outline used by the radio thumbnails under the stage. */
export function LookGlyph({ entry, size = 20, color }: { entry: LookEntry; size?: number; color?: string }) {
  const { theme } = useTheme();
  const path = useMemo(() => lookPath(entry, 38), [entry]);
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
