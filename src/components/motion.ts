// Motion: UI-thread springs (Reanimated) and haptics for the shared controls, plus the older Animated enter / leave
// helper that feature screens still use, both with the mock's prefers-reduced-motion rule.
import { useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import {
  Easing as REasing, ReduceMotion, useSharedValue, withSpring, withTiming, type SharedValue, type WithSpringConfig,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

// ---- spring presets (ζ = damping / 2√(stiffness·mass)); ReduceMotion.System makes them jump to the end ----
/** Press feedback: quick, a hint of give (ζ ≈ .69). */
export const SPRING_SNAPPY: WithSpringConfig = { damping: 22, stiffness: 420, mass: 0.6, reduceMotion: ReduceMotion.System };
/** Soft settles (content shifting, crossfades) (ζ ≈ .75). */
export const SPRING_GENTLE: WithSpringConfig = { damping: 20, stiffness: 180, mass: 1, reduceMotion: ReduceMotion.System };
/** Gliding pills (tabs, segments, switch knob): fast and near-critical, no visible wobble (ζ ≈ .93). */
export const SPRING_PILL: WithSpringConfig = { damping: 44, stiffness: 560, mass: 1, reduceMotion: ReduceMotion.System };
/** Bottom sheet open / close / snap back: a slight settle (ζ ≈ .84). */
export const SPRING_SHEET: WithSpringConfig = { damping: 30, stiffness: 320, mass: 1, reduceMotion: ReduceMotion.System };
/** Popovers and dialogs popping in (ζ ≈ .75). */
export const SPRING_POPOVER: WithSpringConfig = { damping: 30, stiffness: 500, mass: 0.8, reduceMotion: ReduceMotion.System };
/** A poked face: it wobbles before it settles (ζ ≈ .36). */
export const SPRING_JELLY: WithSpringConfig = { damping: 9, stiffness: 260, mass: 0.6, reduceMotion: ReduceMotion.System };

// ---- haptics: fire and forget, never throw (no vibrator, old Android, web) ----
// On Android the view's own haptic constants (respect the system touch-feedback setting); a missing constant rejects
// on older releases and falls back to the vibrator patterns.
function buzz(android: Haptics.AndroidHaptics, fallback: () => Promise<void>): void {
  try {
    (Platform.OS === 'android' ? Haptics.performAndroidHapticsAsync(android).catch(fallback) : fallback()).catch(() => {});
  } catch {
    // the native module is missing
  }
}
export const hapticLight = () => buzz(Haptics.AndroidHaptics.Virtual_Key, () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
export const hapticSelection = () => buzz(Haptics.AndroidHaptics.Clock_Tick, () => Haptics.selectionAsync());
export const hapticSuccess = () => buzz(Haptics.AndroidHaptics.Confirm, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
export const hapticWarning = () => buzz(Haptics.AndroidHaptics.Reject, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));

/** UI-thread enter / leave: `progress` springs 0 → 1 while `visible` is on, then eases back to 0 (a spring's tail
 * would hold the overlay's touches) and `mounted` turns false once it is there. */
export function useSpringPresence(visible: boolean, spring: WithSpringConfig = SPRING_POPOVER, outMs = 140): {
  mounted: boolean;
  progress: SharedValue<number>;
} {
  const progress = useSharedValue(0);
  const [shown, setShown] = useState(visible);
  useEffect(() => {
    if (visible) {
      setShown(true);
      progress.value = withSpring(1, spring);
    } else if (shown) {
      const out = { duration: outMs, easing: REasing.out(REasing.cubic), reduceMotion: ReduceMotion.System };
      progress.value = withTiming(0, out, (done) => {
        if (done) scheduleOnRN(setShown, false);
      });
    }
  }, [visible]); // only `visible` drives it; the configs are constants
  return { mounted: visible || shown, progress };
}

// ---- the older JS-driven helpers (feature screens) ----
/** `initial`: the value until the system answers (e.g. Reanimated's launch snapshot). */
export function useReducedMotion(initial = false): boolean {
  const [reduced, setReduced] = useState(initial);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => live && setReduced(v));
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

/** `progress` runs 0 → 1 while `visible` turns on and back to 0 after it turns off; `mounted` stays true until then. */
export function usePresence(visible: boolean, ms: number): { mounted: boolean; progress: Animated.Value } {
  const progress = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(visible);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (visible) setShown(true);
    const anim = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: reduced ? 0 : ms,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => finished && !visible && setShown(false));
    return () => anim.stop();
  }, [visible, ms, reduced, progress]);
  return { mounted: visible || shown, progress };
}

/** The screen this is on is the one shown (true outside a navigator): useIsFocused for shared parts that may be used
 * anywhere. What moves on its own stops with it. */
export function useOnScreen(): boolean {
  const navigation = useContext(NavigationContext);
  const [on, setOn] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => {
    if (!navigation) return;
    setOn(navigation.isFocused());
    const off = [navigation.addListener('focus', () => setOn(true)), navigation.addListener('blur', () => setOn(false))];
    return () => off.forEach((f) => f());
  }, [navigation]);
  return on;
}
