// The context window's fill (#57) beside the header's conversation title (design/mock `ring()`): a small ring
// that turns warning / danger colour near the limit. `~` marks an estimate. Tapping the header row opens the
// context sheet; the older round header variant is kept for callers that still mount it on its own.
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
export function ContextRing({ percent, color, size, stroke, trackColor, trackOpacity }: {
  percent: number; color: string; size: number; stroke: number; trackColor?: string; trackOpacity?: number;
}) {
  const { theme } = useTheme();
  const r = (size - stroke) / 2,
    c = 2 * Math.PI * r;
  return (
    <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={trackColor ?? theme.fill2} strokeWidth={stroke} strokeOpacity={trackOpacity} fill="none" />
      {percent > 0 ? (
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={`${(c * Math.min(percent, 100)) / 100} ${c}`} />
      ) : null}
    </Svg>
  );
}

export interface ContextIndicatorProps {
  usage: ContextUsage | null;
  onPress?: () => void;
  /** Inline ring for the header's context sub-row: no circle backing, no percent text, decorative (the row labels it). */
  inline?: boolean;
}

export function ContextIndicator({ usage, onPress, inline = false }: ContextIndicatorProps) {
  const { theme } = useTheme();
  const tier = contextTier(usage?.percent ?? 0);
  if (inline) {
    const size = 18;
    // Mock ring: the soft ink until the near-limit threshold, then the warning red.
    const color = usage && usage.percent > 85 ? theme.red : theme.fg2;
    return (
      <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <ContextRing percent={usage?.percent ?? 0} color={color} size={size} stroke={3.2}
          trackColor={theme.fg2} trackOpacity={0.25} />
      </View>
    );
  }
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={usage
        ? `コンテキスト使用率 ${usage.estimated ? '約' : ''}${usage.percent}%${tierWords[tier]}（${formatTokens(usage.used)} / ${formatTokens(usage.max)} トークン）。使用状況を開く`
        : 'コンテキスト使用率は未取得。使用状況を開く'}
      onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
        alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
        <ContextRing percent={usage?.percent ?? 0} color={tierColor(theme, tier)} size={36} stroke={3} />
        {/* `~100%` is the widest: it shrinks to fit inside the ring */}
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
          style={{ maxWidth: 28, textAlign: 'center', ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 10.5, lineHeight: 14,
            color: usage ? theme.fg : theme.fg2 }}>
          {usage ? percentLabel(usage) : '—'}
        </Text>
      </View>
    </Tap>
  );
}
