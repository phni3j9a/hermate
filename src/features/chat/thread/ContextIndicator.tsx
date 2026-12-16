// The context window's fill (#57) beside the model pill: a ring in a 44 dp header circle with the percent inside,
// quiet until 70 %, yellow to 90 %, red past it. `~` marks an estimate. Tapping it opens the context sheet.
import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Tap } from '../../../components';
import { TABULAR_NUMS, fontStyle, useTheme, type Theme } from '../../../theme';
import { contextTier, formatTokens, percentLabel, type ContextTier, type ContextUsage } from '../logic/context';

export const tierColor = (theme: Theme, tier: ContextTier) =>
  tier === 'critical' ? theme.red : tier === 'warning' ? theme.yellow : theme.fg2;

const tierWords: Record<ContextTier, string> = { normal: '', warning: '、残りわずか', critical: '、ほぼ上限' };

/** The ring alone (`size` across, `stroke` thick), filled to `percent`. */
export function ContextRing({ percent, color, size, stroke }: { percent: number; color: string; size: number; stroke: number }) {
  const { theme } = useTheme();
  const r = (size - stroke) / 2,
    c = 2 * Math.PI * r;
  return (
    <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={theme.fill2} strokeWidth={stroke} fill="none" />
      {percent > 0 ? (
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={`${(c * Math.min(percent, 100)) / 100} ${c}`} />
      ) : null}
    </Svg>
  );
}

export function ContextIndicator({ usage, rateAlert, onPress }: {
  usage: ContextUsage; rateAlert?: 'warning' | 'danger' | null; onPress: () => void;
}) {
  const { theme } = useTheme();
  const tier = contextTier(usage.percent);
  const alert = rateAlert === 'danger' ? '、利用枠: 残りわずか、制限中または要再認証' : rateAlert ? '、利用枠: 残りわずか' : '';
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={`コンテキスト使用率 ${usage.estimated ? '約' : ''}${usage.percent}%${tierWords[tier]}（${formatTokens(usage.used)} / ${formatTokens(usage.max)} トークン）${alert}。使用状況を開く`}
      onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
        alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
        <ContextRing percent={usage.percent} color={tierColor(theme, tier)} size={36} stroke={3} />
        {/* `~100%` is the widest: it shrinks to fit inside the ring */}
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
          style={{ maxWidth: 28, textAlign: 'center', ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 10.5, lineHeight: 14,
            color: theme.fg }}>
          {percentLabel(usage)}
        </Text>
        {rateAlert && <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, width: 9, height: 9, borderRadius: 5,
          borderWidth: 2, borderColor: theme.surface, backgroundColor: rateAlert === 'danger' ? theme.red : theme.yellow }} />}
      </View>
    </Tap>
  );
}
