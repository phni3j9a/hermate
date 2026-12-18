import React, { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { Card } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { formatCompactTokens, formatCost, shortDayLabel, usageMetricSeries, weekdayLabel } from './logic';
import type { UsageAnalyticsData, UsageDay, UsageMetricKey, UsageMetricSeries } from './types';
import { MetricSwitch, UsageHeading } from './UsageControls';

const names = { cost: '推定コスト', tokens: 'トークン', sessions: 'セッション数', apiCalls: 'API 呼び出し数' };
const height = 148, top = 8, bottom = height - 8;

function format(metric: UsageMetricKey, value: number) {
  if (metric === 'cost') return formatCost(value);
  if (metric === 'tokens' && value >= 1000) return formatCompactTokens(value);
  return value.toLocaleString('ja-JP', { maximumFractionDigits: 2 });
}

/** Native text below the plot scales with the phone. The date range in the heading stays visible even at XL. */
function DayLabels({ days, width }: { days: UsageDay[]; width: number }) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const weekdays = days.length <= 8 && width >= days.length * 18 * fontScale;
  const count = weekdays ? days.length : Math.min(days.length, 5, Math.floor(width / (48 * fontScale)));
  if (count < 2) return null;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      {Array.from({ length: count }, (_, i) => {
        const { day } = days[Math.round(i * (days.length - 1) / (count - 1))];
        return <Text key={day} style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, color: theme.fg2 }}>
          {weekdays ? weekdayLabel(day) : shortDayLabel(day)}
        </Text>;
      })}
    </View>
  );
}

function Plot({ days, series }: { days: UsageDay[]; series: UsageMetricSeries }) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const { values, average, peak, metric } = series;
  const high = format(metric, peak.value);
  const y = (value: number) => bottom - Math.max(0, value) / peak.value * (bottom - top);
  const points = values.map((value, i) => ({ x: 6 + (width - 12) * i / Math.max(1, values.length - 1), y: y(value) }));
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
  const label = { ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, lineHeight: 16, color: theme.fg2 };
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1, gap: 4 }} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        <View style={{ height }}>
          {width > 12 && <Svg width={width} height={height}>
            {[top, height / 2, bottom].map(v => <Line key={v} x1={0} x2={width} y1={v} y2={v} stroke={theme.line} />)}
            <Path d={`${line} L${width - 6} ${bottom} L6 ${bottom} Z`} fill={theme.blue_t} />
            <Line x1={0} x2={width} y1={y(average)} y2={y(average)} stroke={theme.fg2} strokeDasharray="4 4" />
            <Path d={line} fill="none" stroke={theme.blue} strokeWidth={values.length > 45 ? 1.5 : 2.25}
              strokeLinecap="round" strokeLinejoin="round" />
            {points.map(({ x, y }, i) => {
              const isPeak = days[i].day === peak.day;
              if (!isPeak && points.length > 8) return null;
              return <Circle key={i} cx={x} cy={y} r={isPeak ? 5 : 3.5} fill={theme.blue} stroke={theme.surface} strokeWidth={1.5} />;
            })}
          </Svg>}
        </View>
        <DayLabels days={days} width={width} />
      </View>
      {fontScale <= 1.4 && high.length <= 10 && <View style={{ height, justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <Text style={label}>{high}</Text>
        <Text style={label}>0</Text>
      </View>}
    </View>
  );
}

export function UsageChart({ data, metric, onChange }: {
  data: UsageAnalyticsData; metric: UsageMetricKey; onChange: (metric: UsageMetricKey) => void;
}) {
  const { theme } = useTheme();
  const { days, periodDays, totals } = data;
  const series = usageMetricSeries(days, metric, periodDays);
  const total = format(metric, metric === 'cost' ? totals.estimatedCost : totals[metric]);
  const average = format(metric, series.average);
  const hasPeak = series.peak.value > 0;
  const peak = format(metric, series.peak.value);
  const peakDay = `${shortDayLabel(series.peak.day)}（${weekdayLabel(series.peak.day)}）`;
  const range = days.length ? `${shortDayLabel(days[0].day)} – ${shortDayLabel(days[days.length - 1].day)}` : '';
  const description = `${names[metric]}、過去${periodDays}日間、合計 ${total}、1日平均 ${average}、ピーク${hasPeak ? ` ${peakDay} ${peak}` : 'なし'}`;
  const label = { ...fontStyle('500'), ...TABULAR_NUMS, fontSize: 13, color: theme.fg2 };
  const value = { ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 18, color: theme.fg };
  return (
    <View>
      <UsageHeading title="日別推移" note={range} />
      <Card>
        <View style={{ padding: 16, gap: 16 }}>
          <MetricSwitch value={metric} onChange={onChange} />
          <View accessible accessibilityRole="image" accessibilityLabel={description} style={{ gap: 16 }}>
            {hasPeak ? <>
              <Plot days={days} series={series} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Svg width={20} height={4}><Line x1={0} x2={20} y1={2} y2={2} stroke={theme.fg2} strokeDasharray="4 4" /></Svg>
                    <Text style={label}>1日平均</Text>
                  </View>
                  <Text style={value}>{average}</Text>
                </View>
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.blue }} />
                    <Text style={{ ...label, flexShrink: 1 }}>ピーク · {peakDay}</Text>
                  </View>
                  <Text style={value}>{peak}</Text>
                </View>
              </View>
            </> : <View style={{ minHeight: height, justifyContent: 'center', alignItems: 'center', gap: 6 }}>
              <Text style={value}>{format(metric, 0)}</Text>
              <Text style={{ ...label, textAlign: 'center' }}>この期間に{names[metric]}の記録はありません</Text>
            </View>}
          </View>
        </View>
      </Card>
    </View>
  );
}
