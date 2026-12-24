import React from 'react';
import { Text, View } from 'react-native';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { compactBarColors, richBarColors, stateText } from './colors';
import { severity, type Pace } from './logic';

type BarProps = { percent: number; pace?: Pace | null };
const decorative = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;
const marker = { position: 'absolute', marginLeft: -0.75, width: 1.5, borderRadius: 1 } as const;

export function CompactBar({ percent, pace }: BarProps) {
  const { theme } = useTheme();
  const colors = compactBarColors(theme, percent);
  return (
    <View {...decorative} style={{ height: 4, borderRadius: 2, backgroundColor: colors.track }}>
      <View style={{ height: 4, width: `${percent}%`, borderRadius: 2, backgroundColor: colors.fill }} />
      {pace && <View style={{ ...marker, left: `${pace.expectedRemainingPercent}%`, top: -3, height: 10, backgroundColor: colors.pace }} />}
    </View>
  );
}

/** The thick meter of the Limits page (mock .tank): the provider fill, label and % / reset live below it. */
export function RichRemainingBar({ percent, slug, name, label }: BarProps & {
  resetsAtMs?: number | null; now?: number; slug?: string; name?: string; wide?: boolean; label?: string;
}) {
  const { theme } = useTheme();
  const colors = richBarColors(theme, percent, slug, name);
  const clamped = Math.max(0, Math.min(100, percent));
  const percentColor = stateText(theme, severity(clamped), colors.fill, colors.track);
  return (
    <View {...decorative} style={{ height: 58, borderRadius: 20, backgroundColor: colors.track, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: `${clamped}%`, backgroundColor: colors.fill }} />
      <View style={{ flex: 1, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {label ? (
          <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{label}</Text>
        ) : null}
        <Text style={{ marginLeft: 'auto', ...fontStyle('800'), ...TABULAR_NUMS, fontSize: 21, lineHeight: 28, letterSpacing: -0.4, color: percentColor }}>
          {clamped}%
        </Text>
      </View>
    </View>
  );
}
