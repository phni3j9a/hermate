import React, { memo, useMemo, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import { Card, PressableRow, Separator, Tap } from '../../components';
import { fontStyle, mix, TABULAR_NUMS, useTheme } from '../../theme';
import { BotIcon } from '../bots/bot-icons';
import { constellationLayout } from './constellation-layout';
import { kindOf, KINDS } from './memory-parts';
import type { MemoryFilterCounts, MemoryGraph, MemoryItem } from './types';

export function MemorySummary({ counts }: { counts: MemoryFilterCounts }) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  return <Card>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 16 }}>
      {(['memory', 'user', 'skill'] as const).map(key => {
        const { label, color, icon } = KINDS[key];
        return <View key={key} accessible accessibilityLabel={`${label}、${counts[key]} 件`}
          style={{ flexGrow: 1, flexBasis: 72 * fontScale, alignItems: 'center', gap: 6 }}>
          <BotIcon name={icon} size={20} color={theme[color]} />
          <Text style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 22, color: theme.fg }}>{counts[key]}</Text>
          <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
        </View>;
      })}
    </View>
  </Card>;
}

export const Constellation = memo(function Constellation({ graph, onOpen }: {
  graph: MemoryGraph; onOpen: (item: MemoryItem) => void;
}) {
  const { theme } = useTheme();
  const { fontScale, width: screenWidth } = useWindowDimensions();
  const [width, setWidth] = useState(Math.min(screenWidth - 32, 440));
  const [selected, setSelected] = useState<string>();
  const { nodes, links, height, total } = useMemo(() => constellationLayout(graph, width), [graph, width]);
  const active = nodes.find(n => n.item.id === selected) ?? nodes[0];
  if (!active) return null;
  const { item, degree } = active;
  const kind = kindOf(item);
  const accent = theme[kind.color];
  const neighbors = new Set(links.flatMap(({ a, b }) => a === active ? [b] : b === active ? [a] : []));
  const count = total === nodes.length ? `${total} 項目` : `${total} 項目中 ${nodes.length} 件を表示`;
  const note = { ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg2 };
  return <Card>
    <View accessible accessibilityRole="header" accessibilityLabel={`つながり、${count}、関連は全 ${graph.edges.length} 件`}
      style={{ paddingHorizontal: 16, paddingTop: 14, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <BotIcon name="waypoints" size={18} />
      <Text style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 22, color: theme.fg, flexGrow: 1 }}>つながり</Text>
      <Text style={note}>{count}</Text>
    </View>
    <View style={{ height, maxWidth: 440, width: '100%', alignSelf: 'center', marginVertical: 6 }}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && <>
        {/* The SVG is decorative. Native tap targets above it work with both TalkBack and VoiceOver. */}
        <Svg width={width} height={height} pointerEvents="none" accessible={false}>
          {links.map(({ a, b }, i) => {
            const lit = a === active || b === active;
            return <Line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={lit ? accent : theme.fg2}
              strokeOpacity={lit ? 0.65 : 0.24} strokeWidth={lit ? 1.6 : 1} />;
          })}
          <Circle cx={active.x} cy={active.y} r={26} fill={accent} fillOpacity={0.12} />
        </Svg>
        {nodes.map(node => {
          const { x, y, item: entry } = node;
          const { icon, color, label } = kindOf(entry);
          const chosen = node === active;
          const size = 26 + Math.min(node.degree * 2, 10) + (chosen ? 4 : 0);
          return <React.Fragment key={entry.id}>
            <Tap accessibilityLabel={`${label}、${entry.title}、関連 ${node.degree} 件`} accessibilityState={{ selected: chosen }}
              accessibilityHint="関連する項目を強調し、下にプレビューを表示します" haptic={chosen ? undefined : 'selection'}
              onPress={() => setSelected(entry.id)} style={{ position: 'absolute', left: x - 22, top: y - 22,
                width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
                backgroundColor: chosen ? theme[`${color}_t`] : theme.surface, borderWidth: chosen ? 2 : 1.5,
                borderColor: mix(theme[color], theme.surface, chosen ? 1 : neighbors.has(node) ? 0.72 : 0.3) }}>
                <BotIcon name={icon} size={size / 2} strokeWidth={2.2} color={mix(theme[color], theme.fg, 0.78)} />
              </View>
            </Tap>
            {nodes.length === 2 && fontScale <= 1.25 && <Text accessible={false} numberOfLines={1} pointerEvents="none"
              style={[note, { position: 'absolute', top: y + 20, left: x - width * 0.21, width: width * 0.42, textAlign: 'center' }]}>
              {entry.title}
            </Text>}
          </React.Fragment>;
        })}
      </>}
    </View>
    <Separator />
    <PressableRow accessibilityLabel={`${kind.label}、${item.title}、関連 ${degree} 件、詳細を開く`}
      onPress={() => onOpen(item)} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={{ ...fontStyle('600'), fontSize: 16, lineHeight: 24, color: theme.fg }}>{item.title}</Text>
        <Text style={note}>{`${kind.label}  ·  関連 ${degree} 件`}</Text>
      </View>
      <Text style={{ ...fontStyle('500'), fontSize: 14, lineHeight: 20, color: theme.fg }}>詳細</Text>
      <BotIcon name="chevron-right" size={16} color={theme.fg2} />
    </PressableRow>
  </Card>;
});
