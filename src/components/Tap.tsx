// Pressed feedback from the mock's CSS: `.hm-tap` (scale .96, opacity .8) and `.hm-row` (row background → fill).
import React from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../theme';

type Props = Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> };

/** A control that shrinks a little while pressed (buttons, pills, circles). */
export function Tap({ style, accessibilityRole = 'button', ...rest }: Props) {
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      style={({ pressed }) => [style, pressed && { transform: [{ scale: 0.96 }], opacity: 0.8 }]}
      {...rest}
    />
  );
}

/** A row whose background turns to `fill` while pressed. */
export function PressableRow({ style, accessibilityRole = 'button', ...rest }: Props) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      style={({ pressed }) => [style, pressed && { backgroundColor: theme.fill }]}
      {...rest}
    />
  );
}
