// A face large enough to have a life (face-life.ts). The head and the eyes are two still drawings; only their transforms
// move, so nothing is redrawn while it breathes. An Agent with its own picture gets the body's motion without the eyes.
import React, { useCallback, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, ReduceMotion, useAnimatedStyle, useFrameCallback, useReducedMotion as useReducedAtLaunch, useSharedValue, withTiming,
  type FrameInfo, type SharedValue,
} from 'react-native-reanimated';
import { BotFace } from './BotFace';
import { faceOf } from './face-colors';
import { EYE_TRAVEL, FEELINGS, lifePose, type Mood } from './face-life';
import { EYE_Y, LOOP_MS } from './face-motion';
import { useReducedMotion } from './motion';

export interface LivingFaceProps {
  /** A face key (haru, ren, …) or a profile name. */
  name?: string;
  /** The Agent's own picture; drawn round instead of a face. */
  uri?: string;
  size: number;
  mood?: Mood;
  /** Off: it holds its pose (a screen out of sight, a face far from the middle). */
  live?: boolean;
  /** Where it looks, −1…1 each way, on top of its own glances. */
  gazeX?: SharedValue<number>;
  gazeY?: SharedValue<number>;
  /** 0–1 under a finger: it squashes and shuts its eyes; a spring back past 0 makes it wobble. */
  press?: SharedValue<number>;
  /** 0–1: faces side by side should not move as one. */
  seed?: number;
}

const EASE = { duration: 320, easing: Easing.inOut(Easing.quad), reduceMotion: ReduceMotion.Never };

export function LivingFace({ name, uri, size, mood = 'idle', live = true, gazeX, gazeY, press, seed = 0 }: LivingFaceProps) {
  const reduced = useReducedMotion(useReducedAtLaunch());
  const clock = useSharedValue(0);
  const feeling = FEELINGS[mood];
  const think = useSharedValue(feeling.think), alert = useSharedValue(feeling.alert), sleep = useSharedValue(feeling.sleep);
  const none = useSharedValue(0);
  const lookX = gazeX ?? none, lookY = gazeY ?? none, down = press ?? none;
  useEffect(() => {
    think.value = withTiming(feeling.think, EASE);
    alert.value = withTiming(feeling.alert, EASE);
    sleep.value = withTiming(feeling.sleep, EASE);
  }, [feeling, think, alert, sleep]);
  // kept: a new function would be registered on the UI thread again at every render
  const frame = useFrameCallback(useCallback(({ timeSincePreviousFrame }: FrameInfo) => {
    'worklet';
    // (a long gap is a pause, not time lived)
    clock.value = (clock.value + Math.min(timeSincePreviousFrame ?? 16, 64) / LOOP_MS) % 1;
  }, [clock]), false);
  useEffect(() => {
    if (reduced) clock.value = 0;
    frame.setActive(live && !reduced);
    return () => frame.setActive(false);
  }, [live, reduced, frame, clock]);

  // At rest (reduced motion) every face looks straight ahead: the seed only offsets a running loop.
  const shift = reduced ? 0 : seed;
  const face = faceOf(name);
  // the eyes close about their own line, not the middle of the drawing
  const eyeLine = ((EYE_Y[face] - 50) / 100) * size;
  const unit = size / 100;
  const body = useAnimatedStyle(() => {
    const pose = lifePose(clock.value, { think: think.value, alert: alert.value, sleep: sleep.value }, shift);
    return {
      transform: [
        { translateX: lookX.value * 1.6 * unit },
        // it stands on its feet: a squash lowers the top, not the middle
        { translateY: (-pose.lift + 50 * (1 - pose.scaleY) + 5 * down.value) * unit },
        { rotate: `${pose.tilt}deg` },
        { scaleX: pose.scaleX * (1 + 0.05 * down.value) },
        { scaleY: pose.scaleY * (1 - 0.08 * down.value) },
      ],
    };
  });
  const eyes = useAnimatedStyle(() => {
    const pose = lifePose(clock.value, { think: think.value, alert: alert.value, sleep: sleep.value }, shift);
    const open = pose.open * pose.wide * (1 - 0.88 * Math.max(0, Math.min(1, down.value)));
    const x = Math.max(-1.6, Math.min(1.6, pose.eyeX + lookX.value));
    const y = Math.max(-1.4, Math.min(1.4, pose.eyeY + lookY.value));
    return {
      transform: [
        { translateX: x * EYE_TRAVEL * unit },
        { translateY: y * EYE_TRAVEL * 0.8 * unit + eyeLine * (1 - open) },
        { scaleX: pose.wide },
        { scaleY: open },
      ],
    };
  });
  return (
    <Animated.View style={[{ width: size, height: size }, body]}>
      {uri ? <View style={{ alignItems: 'center', justifyContent: 'center', width: size, height: size }}><BotFace uri={uri} size={size * 0.72} /></View> : <>
        <BotFace name={face} size={size} part="head" />
        <Animated.View style={[StyleSheet.absoluteFill, eyes]}><BotFace name={face} size={size} part="eyes" /></Animated.View>
      </>}
    </Animated.View>
  );
}
