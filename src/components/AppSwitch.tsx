// The mock's switch(): a 52×32 track in a 52×44 target; on = inv track with an invfg knob, off = fg2 ring with a
// smaller fg2 knob. One spring drives the knob's travel, size and colour and the track's ring and fill together.
import React, { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useTheme } from '../theme';
import { SPRING_PILL, hapticLight } from './motion';

export interface AppSwitchProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  /** Read out by TalkBack (the row's label). */
  label: string;
  disabled?: boolean;
  busy?: boolean;
}

export function AppSwitch({ value, onValueChange, label, disabled, busy }: AppSwitchProps) {
  const { theme } = useTheme();
  const { fg2, inv, invfg } = theme;
  const on = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    on.value = withSpring(value ? 1 : 0, SPRING_PILL);
  }, [value, on]);
  // the theme's colours are in the closures, so a theme change rebuilds the styles
  const ring = useAnimatedStyle(() => ({ borderColor: interpolateColor(on.value, [0, 1], [fg2, inv]) }));
  const fill = useAnimatedStyle(() => ({ opacity: on.value }));
  const knob = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(on.value, [0, 1], [fg2, invfg]),
    transform: [{ translateX: 20 * on.value }, { scale: 0.67 + 0.33 * on.value }],
  }));
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled, busy }}
      disabled={disabled}
      onPress={() => {
        hapticLight();
        onValueChange(!value);
      }}
      style={{ width: 52, height: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}
    >
      {/* 2 dp border + 2 dp padding = the mock's 4 px padding inside a 2 px inset ring */}
      <Animated.View style={[{ width: 52, height: 32, padding: 2, borderRadius: 16, borderWidth: 2, justifyContent: 'center' }, ring]}>
        {/* the on fill is a layer that fades in (a rounded view's own backgroundColor flipping from clear loses its
            radius on Android Fabric) */}
        <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: 14, backgroundColor: inv }, fill]} />
        <Animated.View style={[{ width: 24, height: 24, borderRadius: 12 }, knob]} />
      </Animated.View>
    </Pressable>
  );
}
