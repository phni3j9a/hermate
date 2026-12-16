import React from 'react';
import { Text } from 'react-native';
import { AppIcon, StatusDot, Tap } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { chatAlert } from './logic';
import type { useRateLimits } from './useRateLimits';

export function RateAlertPill({ limits, onPress }: {
  limits: Pick<ReturnType<typeof useRateLimits>, 'current' | 'now'>; onPress: () => void;
}) {
  const { theme } = useTheme();
  const alert = chatAlert(limits.current, limits.now);
  if (!alert) return null;
  const danger = alert.tone === 'danger';
  return (
    <Tap accessibilityRole="button" accessibilityLabel={`${alert.message}。使用状況を開く`} onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 14, marginBottom: 4, minHeight: 44,
        borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: theme.line,
        backgroundColor: danger ? theme.red_t : theme.warnbg }}>
      <StatusDot tone={danger ? 'error' : 'attention'} />
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('500'), ...TABULAR_NUMS, color: theme.fg, fontSize: 13 }}>{alert.message}</Text>
      <AppIcon name="chevron-right" size={16} color={theme.fg2} />
    </Tap>
  );
}
