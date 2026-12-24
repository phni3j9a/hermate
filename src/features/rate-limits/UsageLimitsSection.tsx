import { useNavigation } from '@react-navigation/native';
import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, BrandMark, Tap } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { CompactBar } from './bars';
import { stateText } from './colors';
import { focusWindows, resetCountdown, severity, type RateWindow } from './logic';
import type { useRateLimits } from './useRateLimits';

export type UsageLimitsData = Pick<ReturnType<typeof useRateLimits>, 'current' | 'routeParams' | 'now' | 'loading'>;

export function UsageLimitsSection({ limits, onClose }: { limits: UsageLimitsData; onClose: () => void }) {
  const navigation = useNavigation();
  const { theme } = useTheme();
  const { current, routeParams, now } = limits;
  const name = current?.name ?? routeParams.provider;
  const { account, windows } = current ? focusWindows(current) : { account: null, windows: [] };
  // Name the pool account only when its rows are shown; tag them when provider-wide rows sit beside them.
  const mine = (w: RateWindow) => !!account?.windows.includes(w);
  const shown = windows.some(mine) ? account : null, mixed = !!shown && !windows.every(mine);
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {name && <BrandMark slug={current?.slug ?? routeParams.provider} name={name} size={16} />}
        <View style={{ flex: 1 }}>
          {name && <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 15, color: theme.fg }}>{name}</Text>}
          {shown && !mixed && <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 12, color: theme.fg2 }}>
            {shown.label}
          </Text>}
        </View>
        <Tap accessibilityRole="button" accessibilityLabel="使用状況とレート制限をすべて見る" onPress={() => {
          onClose();
          navigation.navigate('RateLimits', routeParams);
        }} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 2 }}>
          <Text style={{ ...fontStyle('700'), fontSize: 13, color: theme.fg }}>すべて見る</Text>
          <AppIcon name="chevron-right" size={15} color={theme.fg2} />
        </Tap>
      </View>
      <View style={{ backgroundColor: theme.fill2, borderRadius: 16, padding: 14, gap: 10 }}>
        {windows.map((w, i) => {
          const label = mixed && mine(w) ? `${w.label} · ${shown?.label}` : w.label;
          const remaining = `残り ${w.remainingPercent}%`;
          const reset = w.resetsAtMs === null ? null : resetCountdown(w.resetsAtMs, now);
          return (
            <View key={i} accessible accessibilityLabel={[label, remaining, reset && `リセット: ${reset}`].filter(Boolean).join('、')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text numberOfLines={1} style={{ width: '30%', ...fontStyle(), fontSize: 13, color: theme.fg2 }}>{label}</Text>
              <View style={{ flex: 1 }}><CompactBar percent={w.remainingPercent} pace={w.pace} /></View>
              <View style={{ alignItems: 'flex-end', minWidth: 84 }}>
                <Text style={{ ...fontStyle('700'), ...TABULAR_NUMS, fontSize: 13, color: stateText(theme, severity(w.remainingPercent), theme.fill2) }}>
                  残り <Text style={{ ...fontStyle('800') }}>{w.remainingPercent}%</Text>
                </Text>
                {reset && <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, color: theme.fg2 }}>{reset}</Text>}
              </View>
            </View>
          );
        })}
        {!windows.length && <Text style={{ ...fontStyle(), fontSize: 13, color: theme.fg2 }}>
          {limits.loading ? '取得しています…' : '現在の利用枠の情報はありません'}
        </Text>}
      </View>
    </>
  );
}
