// Under the status bar once the sheet has come up to it: a page without header controls keeps the clock readable.
import React from 'react';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme';

export function StatusBacking({ reveal }: { reveal: SharedValue<number> }) {
  const { theme } = useTheme();
  const top = useSafeAreaInsets().top;
  const style = useAnimatedStyle(() => ({ opacity: reveal.value }));
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, height: top + 12,
    backgroundImage: `linear-gradient(${theme.bg}, ${theme.bg0})` }, style]} />;
}
