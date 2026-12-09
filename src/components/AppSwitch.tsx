// The mock's switch(): a 52×32 track in a 52×44 target; on = inv track with an invfg knob, off = fg2 ring with a
// smaller fg2 knob.
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, View } from 'react-native';
import { useTheme } from '../theme';
import { useReducedMotion } from './motion';

export interface AppSwitchProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  /** Read out by TalkBack (the row's label). */
  label: string;
  disabled?: boolean;
}

export function AppSwitch({ value, onValueChange, label, disabled }: AppSwitchProps) {
  const { theme } = useTheme();
  const on = useRef(new Animated.Value(value ? 1 : 0)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    Animated.timing(on, {
      toValue: value ? 1 : 0,
      duration: reduced ? 0 : 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [value, on, reduced]);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={{ width: 52, height: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}
    >
      {/* 2 dp border + 2 dp padding = the mock's 4 px padding inside a 2 px inset ring */}
      <View
        style={{
          width: 52,
          height: 32,
          padding: 2,
          borderRadius: 16,
          borderWidth: 2,
          borderColor: value ? theme.inv : theme.fg2,
          backgroundColor: value ? theme.inv : 'transparent',
          justifyContent: 'center',
        }}
      >
        <Animated.View
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            backgroundColor: value ? theme.invfg : theme.fg2,
            transform: [
              { translateX: on.interpolate({ inputRange: [0, 1], outputRange: [0, 20] }) },
              { scale: on.interpolate({ inputRange: [0, 1], outputRange: [0.67, 1] }) },
            ],
          }}
        />
      </View>
    </Pressable>
  );
}
