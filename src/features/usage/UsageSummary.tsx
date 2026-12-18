import React from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Card, Separator } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { formatCompactTokens, formatCost } from './logic';
import type { UsageTotals } from './types';

export function UsageSummary({ totals }: { totals: UsageTotals }) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const pair = { flexDirection: 'row', flexWrap: 'wrap', gap: 12 } as const;
  const cell = { flexGrow: 1, flexShrink: 1, flexBasis: 120 * fontScale, gap: 4 };
  const label = { ...fontStyle('500'), fontSize: 13, color: theme.fg2 };
  const value = { ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 26, color: theme.fg };
  const detail = { ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, lineHeight: 18, color: theme.fg2 };
  return (
    <Card>
      <View style={{ padding: 16, gap: 16 }}>
        <View style={pair}>
          <View accessible style={cell}>
            <Text style={label}>トークン</Text>
            <Text style={value}>{formatCompactTokens(totals.tokens)}</Text>
            <View style={{ ...pair, columnGap: 8, rowGap: 0 }}>
              <Text style={detail}>入力 {formatCompactTokens(totals.inputTokens)}</Text>
              <Text style={detail}>出力 {formatCompactTokens(totals.outputTokens)}</Text>
            </View>
          </View>
          <View accessible style={cell}>
            <Text style={label}>推定コスト</Text>
            <Text style={value}>{formatCost(totals.estimatedCost)}</Text>
            {totals.actualCost > 0 && <Text style={detail}>実額 {formatCost(totals.actualCost)}</Text>}
          </View>
        </View>
        <View style={pair}>
          <View accessible style={cell}>
            <Text style={label}>セッション数</Text>
            <Text style={{ ...value, fontSize: 21 }}>{totals.sessions.toLocaleString('ja-JP')}</Text>
          </View>
          <View accessible style={cell}>
            <Text style={label}>API 呼び出し数</Text>
            <Text style={{ ...value, fontSize: 21 }}>{totals.apiCalls.toLocaleString('ja-JP')}</Text>
          </View>
        </View>
      </View>
      <Separator />
      <View style={{ ...pair, rowGap: 4, paddingHorizontal: 16, paddingVertical: 12 }}>
        <Text style={{ ...cell, ...detail }}>キャッシュ読込 {formatCompactTokens(totals.cacheReadTokens)}</Text>
        <Text style={{ ...cell, ...detail }}>推論 {formatCompactTokens(totals.reasoningTokens)}</Text>
      </View>
    </Card>
  );
}
