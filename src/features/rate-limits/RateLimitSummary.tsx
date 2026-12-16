import { useNavigation } from '@react-navigation/native';
import React from 'react';
import { Text, View } from 'react-native';
import { Tap } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { formatAbsoluteReset, severity, type RateWindow } from './logic';
import type { useRateLimits } from './useRateLimits';

export function RemainingBar({ percent, pace, thin }: { percent: number; pace?: RateWindow['pace']; thin?: boolean }) {
  const { theme } = useTheme();
  const color = { danger: theme.red, warning: theme.yellow, normal: theme.blue }[severity(percent)];
  return (
    <View style={{ height: thin ? 4 : 8, backgroundColor: theme.fill2, borderRadius: 4, marginVertical: 4 }}>
      <View style={{ height: '100%', width: `${percent}%`, borderRadius: 4, backgroundColor: color }} />
      {pace && <View style={{ position: 'absolute', left: `${pace.expectedRemainingPercent}%`, marginLeft: -2,
        top: -4, bottom: -4, width: 4, borderRadius: 2, borderWidth: 1, borderColor: theme.surface, backgroundColor: theme.fg }} />}
    </View>
  );
}

export type SummaryData = Pick<ReturnType<typeof useRateLimits>, 'current' | 'routeParams' | 'now' | 'loading'>;

export function RateLimitSummary({ limits, closeSheet }: { limits: SummaryData; closeSheet?: () => void }) {
  const navigation = useNavigation();
  const { theme } = useTheme();
  const { current, routeParams, now } = limits;
  // Keep the windows together: a low weekly balance on one account says nothing about the others.
  const lowest = (windows: RateWindow[]) => Math.min(...windows.map(w => w.remainingPercent));
  const account = current?.windows.length ? undefined : current?.accounts.filter(a => a.windows.length).sort((a, b) => lowest(a.windows) - lowest(b.windows))[0];
  const windows = (account?.windows ?? current?.windows ?? []).slice(0, 2);
  const until = current?.limitedUntilMs;
  const target = current?.limitedModel ? '現在のモデル' : 'アカウント全体';
  const warning = current?.needsReauth ? '利用可能なアカウントがありません（再認証が必要）'
    : current?.isLimited ? `${target}が制限中です` + (until ? until > now ? ` · ${formatAbsoluteReset(until)}に解除予定` : ' · 更新待ち' : '') : null;
  if (!windows.length && !warning && !closeSheet) return null;
  const details = '詳細を見る（使用状況とレート制限）';
  const label = [current?.name, account?.label, warning, ...windows.map(w => `${w.label} 残り${w.remainingPercent}%`), details].filter(Boolean).join('、');
  return (
    <Tap accessibilityRole="button" accessibilityLabel={label} onPress={() => {
      closeSheet?.();
      navigation.navigate('RateLimits', routeParams);
    }} style={{ minHeight: 44, justifyContent: 'center', paddingVertical: 4, paddingHorizontal: closeSheet ? 0 : 18,
      backgroundColor: closeSheet ? theme.surface : theme.bg }}>
      {warning && <Text style={{ ...fontStyle('600'), fontSize: 13, color: theme.warnfg, backgroundColor: theme.warnbg,
        paddingVertical: 6, paddingHorizontal: 10, borderRadius: 10, marginBottom: 4 }}>{warning}</Text>}
      {account && <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 12, color: theme.fg }}>{account.label}</Text>}
      {windows.map((w, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text numberOfLines={1} style={{ width: '30%', ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{w.label}</Text>
          <View style={{ flex: 1 }}><RemainingBar thin percent={w.remainingPercent} pace={w.pace} /></View>
          <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 12, color: theme.fg, minWidth: 64, textAlign: 'right' }}>残り {w.remainingPercent}%</Text>
        </View>
      ))}
      {closeSheet && !windows.length && !warning && <Text style={{ ...fontStyle(), fontSize: 13, color: theme.fg2 }}>
        {limits.loading ? '取得しています…' : '現在の利用枠の情報はありません'}
      </Text>}
      {closeSheet && <Text style={{ ...fontStyle('600'), fontSize: 14, color: theme.fg, paddingTop: 12 }}>{details}</Text>}
    </Tap>
  );
}
