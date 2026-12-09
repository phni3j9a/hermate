// The status dot (STYLES dot).
import React from 'react';
import { View } from 'react-native';
import { useTheme } from '../theme';

export type StatusTone = 'ok' | 'busy' | 'idle' | 'attention' | 'error';

/** A 7 dp dot; the hue is the state (green connected, blue working, yellow needs the person, red failed). */
export function StatusDot({ tone }: { tone: StatusTone }) {
  const { theme } = useTheme();
  const color = { ok: theme.green, busy: theme.blue, idle: theme.fg2, attention: theme.yellow, error: theme.red }[tone];
  return <View accessibilityElementsHidden importantForAccessibility="no" style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: color }} />;
}
