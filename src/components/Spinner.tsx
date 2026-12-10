// The mock's [[spin n]]: a 2 px ring in blue_t with a blue head, turning. `color` paints the head instead (a
// button's text colour) over a faint ring of it.
import React, { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { useTheme } from '../theme';
import { useReducedMotion } from './motion';

export function Spinner({ size = 16, color }: { size?: number; color?: string }) {
  const { theme } = useTheme();
  const turn = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: 800, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [turn, reduced]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 2,
        // a faint ring needs a hex to add alpha to; any other colour draws the head alone
        borderColor: !color ? theme.blue_t : /^#[0-9a-f]{6}$/i.test(color) ? `${color}33` : 'transparent',
        borderTopColor: color ?? theme.blue,
        transform: [{ rotate }],
      }}
    />
  );
}
