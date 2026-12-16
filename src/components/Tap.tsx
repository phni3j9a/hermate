// Pressed feedback from the mock's CSS, `.hm-tap` (shrink + dim) and `.hm-row` (row background → fill), as UI-thread
// springs: the press never waits on the JS thread.
import React, { useRef } from 'react';
import { Pressable, StyleSheet, type GestureResponderEvent, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';
import { useTheme } from '../theme';
import { SPRING_SNAPPY, hapticLight, hapticSelection } from './motion';

type Props = Omit<PressableProps, 'style'> & {
  ref?: React.Ref<React.ComponentRef<typeof Pressable>>;
  style?: StyleProp<ViewStyle>;
  /** A tick when the press lands. */
  haptic?: 'light' | 'selection';
};

const APressable = Animated.createAnimatedComponent(Pressable);
const FADE = { duration: 120, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.System };

/** Press state on the UI thread: `down` springs (scale), `dim` eases (opacity, background). */
function usePress({ disabled, haptic, onPressIn, onPressOut, onPress }: Pick<Props, 'disabled' | 'haptic' | 'onPressIn' | 'onPressOut' | 'onPress'>) {
  const down = useSharedValue(0);
  const dim = useSharedValue(0);
  const since = useRef(0);
  const set = (to: number, wait = 0) => {
    down.value = withDelay(wait, withSpring(to, SPRING_SNAPPY));
    dim.value = withDelay(wait, withTiming(to, FADE));
  };
  return {
    down,
    dim,
    onPressIn: (e: GestureResponderEvent) => {
      since.current = Date.now();
      if (!disabled) set(1);
      onPressIn?.(e);
    },
    onPressOut: (e: GestureResponderEvent) => {
      // a quick tap still shows its press: release no sooner than 90 ms after it began
      set(0, Math.max(0, 90 - (Date.now() - since.current)));
      onPressOut?.(e);
    },
    onPress: onPress && ((e: GestureResponderEvent) => {
      if (haptic) (haptic === 'light' ? hapticLight : hapticSelection)();
      onPress(e);
    }),
  };
}

/** The style's own opacity and transform (the animated style would replace them) and its corner radius. */
function own(style: StyleProp<ViewStyle>) {
  const flat = StyleSheet.flatten(style) ?? {};
  return { opacity: flat.opacity ?? 1, transform: Array.isArray(flat.transform) ? flat.transform : undefined, radius: flat.borderRadius };
}

/** A control that shrinks a little while pressed (buttons, pills, circles). */
export function Tap({ style, accessibilityRole = 'button', haptic, onPressIn, onPressOut, onPress, ...rest }: Props) {
  const { down, dim, ...press } = usePress({ disabled: rest.disabled, haptic, onPressIn, onPressOut, onPress });
  const { opacity, transform } = own(style);
  const pressed = useAnimatedStyle(() => ({
    opacity: opacity * (1 - 0.15 * dim.value),
    transform: [...(transform ?? []), { scale: 1 - 0.03 * down.value }],
  }));
  return <APressable accessibilityRole={accessibilityRole} {...rest} {...press} style={[style, pressed]} />;
}

/** A row whose background crossfades to `fill` while pressed. The fill is its own layer over the row's colour (Android
 * Fabric drops a rounded view's radius when its backgroundColor flips), and the press waits 60 ms so starting a scroll
 * does not flash the row. */
export function PressableRow({ style, accessibilityRole = 'button', haptic, onPressIn, onPressOut, onPress, children, ...rest }: Props) {
  const { theme } = useTheme();
  const { down, dim, ...press } = usePress({ disabled: rest.disabled, haptic, onPressIn, onPressOut, onPress });
  const { transform, radius } = own(style);
  const shrink = useAnimatedStyle(() => ({ transform: [...(transform ?? []), { scale: 1 - 0.012 * down.value }] }));
  const fade = useAnimatedStyle(() => ({ opacity: dim.value }));
  const layer = (
    <Animated.View pointerEvents="none"
      style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: theme.fill }, fade]} />
  );
  return (
    <APressable accessibilityRole={accessibilityRole} unstable_pressDelay={60} {...rest} {...press} style={[style, shrink]}>
      {typeof children === 'function' ? (state) => <>{layer}{children(state)}</> : <>{layer}{children}</>}
    </APressable>
  );
}
