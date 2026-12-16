import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { compactBarColors, richBarColors } from './colors';
import { formatShortReset, type Pace } from './logic';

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

export function RichRemainingBar({ percent, pace, resetsAtMs, now, slug, name, wide }: BarProps & {
  resetsAtMs: number | null; now: number; slug?: string; name?: string; wide?: boolean;
}) {
  const { theme } = useTheme();
  const colors = richBarColors(theme, percent, slug, name);
  return (
    <View {...decorative} style={{ height: wide ? 32 : 28, borderRadius: 10, borderWidth: 1, borderColor: colors.border,
      overflow: 'hidden', backgroundColor: colors.track, justifyContent: 'center' }}>
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: `${percent}%`, backgroundColor: colors.fill,
        borderRightWidth: percent > 0 && percent < 100 ? 2 : 0, borderRightColor: colors.edge }} />
      {pace && <View style={{ ...marker, left: `${pace.expectedRemainingPercent}%`, top: 4, bottom: 4, backgroundColor: colors.pace }} />}
      {resetsAtMs !== null && <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 4,
        backgroundColor: colors.track, borderRadius: 6, marginRight: 3, paddingHorizontal: 5, paddingVertical: 1 }}>
        <AppIcon name="refresh-cw" size={11} color={theme.fg} />
        <Text numberOfLines={1} style={{ ...fontStyle('500'), ...TABULAR_NUMS, flexShrink: 1, fontSize: 12, color: theme.fg }}>
          {formatShortReset(resetsAtMs, now)}
        </Text>
      </View>}
    </View>
  );
}
