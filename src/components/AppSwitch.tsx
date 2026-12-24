// The mock's switch(): a 52×32 track in a 52×44 target; on = ink track with an invfg knob, off = line track with a
// paper knob. One spring drives the knob's travel and colour and the ink fill layer together.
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
}

export function AppSwitch({ value, onValueChange, label, disabled }: AppSwitchProps) {
  const { theme } = useTheme();
  const { inv, invfg, line, surface } = theme;
  const on = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    on.value = withSpring(value ? 1 : 0, SPRING_PILL);
  }, [value, on]);
  // the theme's colours are in the closures, so a theme change rebuilds the styles
  const fill = useAnimatedStyle(() => ({ opacity: on.value }));
  const knob = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(on.value, [0, 1], [surface, invfg]),
    transform: [{ translateX: 20 * on.value }],
  }));
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => {
        hapticLight();
        onValueChange(!value);
      }}
      style={{ width: 52, height: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}
    >
      {/* 4 dp inset; the on track is a layer that fades in (a rounded view's own backgroundColor flipping from clear
          loses its radius on Android Fabric) */}
      <Animated.View style={{ width: 52, height: 32, padding: 4, borderRadius: 16, backgroundColor: line, justifyContent: 'center' }}>
        <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: 16, backgroundColor: inv }, fill]} />
        <Animated.View style={[{ width: 24, height: 24, borderRadius: 12, boxShadow: '0 1px 3px rgba(0, 0, 0, 0.25)' }, knob]} />
      </Animated.View>
    </Pressable>
  );
}
