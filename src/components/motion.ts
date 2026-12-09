// Enter / leave animation for overlays (sheet, dialog, drawer), with the mock's prefers-reduced-motion rule.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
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
