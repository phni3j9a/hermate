import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { compactBarColors, richBarColors } from './colors';
import type { Pace } from './logic';

type BarProps = { percent: number; pace?: Pace | null };
const decorative = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;
const marker = { position: 'absolute', marginLeft: -0.75, width: 1.5, borderRadius: 1 } as const;

/** The compact meter inside conversation / model sheets. */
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

/** Paint the exact same row inside and outside the rounded fill, clipping its contrasting ink with the fill. */
export function RichRemainingBar({ percent, label, colorIndex, accessibilityLabel }: {
  percent: number; label: string; colorIndex: number; accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(0);
  const colors = richBarColors(theme, percent, colorIndex);
  const row = (color: string) => (
    <View {...decorative} style={{ height: 58, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center',
      justifyContent: 'space-between', gap: 10 }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color }}>{label}</Text>
      <Text numberOfLines={1} style={{ ...fontStyle('800'), ...TABULAR_NUMS, fontSize: 21, lineHeight: 28, letterSpacing: -0.4, color }}>
        <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 28, letterSpacing: 0, color }}>{'残り '}</Text>
        {`${percent}%`}
      </Text>
    </View>
  );
  return (
    <View accessible={!!accessibilityLabel} accessibilityLabel={accessibilityLabel}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{ borderRadius: 20, backgroundColor: colors.track, overflow: 'hidden' }}>
      {row(theme.fg)}
      {width > 0 && percent > 0 ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, bottom: 0,
          width: `${percent}%`, borderRadius: 20, overflow: 'hidden', backgroundColor: colors.fill }}>
          <View style={{ width }}>{row(colors.onFill)}</View>
        </View>
      ) : null}
    </View>
  );
}
