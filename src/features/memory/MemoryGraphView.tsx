// The memory graph drawn from real graph payloads (design-spec §2–§3): flat symbols on the
// page, thin curved edges, 44 dp press targets on top. No glow, cards, borders or shadows.
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Path, Polygon, Rect } from 'react-native-svg';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import type { MemoryGraphLayout, MemoryGraphLayoutNode, MemoryNodeClass } from './memory-logic';

const TYPE_NAMES: Record<MemoryNodeClass, string> = {
  memory: 'MEMORY.md', profile: 'USER.md', skill: 'スキル', other: 'その他',
};

export type MemoryGraphViewProps = {
  layout: MemoryGraphLayout;
  selectedId: string | null;
  activeId: string | null;
  onPressIn: (id: string) => void;
  onPressOut: (id: string) => void;
  onFocus: (id: string) => void;
  onBlur: (id: string) => void;
  onPressNode: (node: MemoryGraphLayoutNode) => void;
  onClear: () => void;
};

function diamondPoints(x: number, y: number, half: number): string {
  return `${x},${y - half} ${x + half},${y} ${x},${y + half} ${x - half},${y}`;
}

export function MemoryGraphView({
  layout, selectedId, activeId, onPressIn, onPressOut, onFocus, onBlur, onPressNode, onClear,
}: MemoryGraphViewProps) {
  const { theme } = useTheme();

  const degrees = useMemo(() => {
    const map = new Map<string, number>();
    for (const edge of layout.edges) {
      map.set(edge.source, (map.get(edge.source) ?? 0) + 1);
      map.set(edge.target, (map.get(edge.target) ?? 0) + 1);
    }
    return map;
  }, [layout.edges]);

  const connected = useMemo(() => {
    if (!activeId) return null;
    const set = new Set<string>([activeId]);
    for (const edge of layout.edges) {
      if (edge.source === activeId) set.add(edge.target);
      else if (edge.target === activeId) set.add(edge.source);
    }
    return set;
  }, [activeId, layout.edges]);

  const highlightEdges = activeId
    ? layout.edges.filter((edge) => edge.source === activeId || edge.target === activeId)
    : [];
  const normalEdges = activeId
    ? layout.edges.filter((edge) => edge.source !== activeId && edge.target !== activeId)
    : layout.edges;
  const normalOpacity = activeId ? 0.05 : layout.edgeOpacity;

  const drawn = layout.nodes.map((node) => {
    const active = node.id === activeId;
    const grow = active ? 4 : 0;
    const dim = connected !== null && !connected.has(node.id)
      && (node.nodeClass === 'skill' || node.nodeClass === 'other');
    return { node, grow, dim };
  });

  return (
    <View style={{ width: '100%', height: layout.height }}>
      <Svg
        width={layout.width}
        height={layout.height}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <G opacity={normalOpacity}>
          {normalEdges.map((edge) => (
            <Path key={`n-${edge.key}`} d={edge.d} stroke={theme.fg2} strokeWidth={1} fill="none" />
          ))}
        </G>
        {highlightEdges.length ? (
          <G opacity={0.85}>
            {highlightEdges.map((edge) => (
              <Path key={`h-${edge.key}`} d={edge.d} stroke={theme.fg2} strokeWidth={1.75} fill="none" />
            ))}
          </G>
        ) : null}

        {/* bg underlays widen every symbol by 3 so edges stop cleanly outside it */}
        <G>
          {drawn.map(({ node, grow }) => {
            const { x, y, nodeClass, symbol } = node;
            if (nodeClass === 'memory') {
              return <Circle key={`halo-${node.id}`} cx={x} cy={y} r={(symbol.size + grow) / 2 + 3} fill={theme.bg} />;
            }
            if (nodeClass === 'profile') {
              const side = symbol.size + grow;
              const rx = (symbol.size >= 26 ? 6 : 3) + (grow ? 1 : 0) + 3;
              return (
                <Rect key={`halo-${node.id}`} x={x - side / 2 - 3} y={y - side / 2 - 3}
                  width={side + 6} height={side + 6} rx={rx} fill={theme.bg} />
              );
            }
            if (nodeClass === 'skill') {
              return <Circle key={`halo-${node.id}`} cx={x} cy={y} r={(symbol.size + grow) / 2 + 3} fill={theme.bg} />;
            }
            return (
              <Polygon key={`halo-${node.id}`}
                points={diamondPoints(x, y, (symbol.size + grow) / 2 + 3 * Math.SQRT2)} fill={theme.bg} />
            );
          })}
        </G>

        <G>
          {drawn.map(({ node, grow, dim }) => {
            const { x, y, nodeClass, symbol } = node;
            const opacity = dim ? 0.4 : 1;
            if (nodeClass === 'memory') {
              return (
                <Circle key={`sym-${node.id}`} cx={x} cy={y} r={(symbol.size + grow) / 2} fill={theme.graphBlue} />
              );
            }
            if (nodeClass === 'profile') {
              const side = symbol.size + grow;
              const rx = (symbol.size >= 26 ? 6 : 3) + (grow ? 1 : 0);
              return (
                <Rect key={`sym-${node.id}`} x={x - side / 2} y={y - side / 2}
                  width={side} height={side} rx={rx} fill={theme.graphGold} />
              );
            }
            if (nodeClass === 'skill') {
              const strokeWidth = symbol.strokeWidth ?? 2;
              const outer = symbol.size + grow;
              return (
                <Circle key={`sym-${node.id}`} cx={x} cy={y} r={(outer - strokeWidth) / 2}
                  fill={theme.bg} stroke={theme.fg2} strokeWidth={strokeWidth} opacity={opacity} />
              );
            }
            return (
              <Polygon key={`sym-${node.id}`} points={diamondPoints(x, y, (symbol.size + grow) / 2)}
                fill={theme.fg} opacity={opacity} />
            );
          })}
        </G>
      </Svg>

      <View
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {layout.nodes.map((node) => {
          if (layout.mode !== 'name' || !node.labelBox || node.labelText == null) return null;
          const box = node.labelBox;
          return (
            <View key={`label-${node.id}`} style={{
              position: 'absolute', left: box.x, top: box.y, width: box.width, height: box.height,
              justifyContent: 'center', overflow: 'hidden',
            }}>
              <Text numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={1.2}
                style={{
                  fontSize: 13, lineHeight: 20, ...fontStyle('400'), color: theme.fg2,
                  textAlign: node.labelSide === 'left' ? 'right' : 'left',
                }}>{node.labelText}</Text>
            </View>
          );
        })}
        {layout.nodes.map((node) => {
          if (!node.showNumber || node.number == null) return null;
          const threeDigits = node.number >= 100;
          return (
            <View key={`num-${node.id}`} style={{
              position: 'absolute', left: node.x - 20, top: node.y - 22, width: 40, height: 44,
              alignItems: 'center', justifyContent: 'center',
            }}>
              <Text maxFontSizeMultiplier={1.1}
                style={{
                  fontSize: threeDigits ? 10 : 12, lineHeight: threeDigits ? 14 : 16,
                  ...fontStyle('600'), ...TABULAR_NUMS, color: theme.bg, textAlign: 'center',
                }}>{node.number}</Text>
            </View>
          );
        })}
      </View>

      <Pressable
        accessible={false}
        focusable={false}
        importantForAccessibility="no"
        accessibilityElementsHidden
        onPress={onClear}
        style={StyleSheet.absoluteFill}
      />

      {layout.nodes.map((node) => {
        const parts = [TYPE_NAMES[node.nodeClass]];
        if (node.number != null) parts.push(`${node.number}番`);
        parts.push(node.label);
        parts.push(`関連 ${degrees.get(node.id) ?? 0} 件`);
        const { x, y, width, height } = node.hitBox;
        return (
          <Pressable
            key={`hit-${node.id}`}
            accessibilityRole="button"
            accessibilityLabel={parts.join('、')}
            accessibilityState={{ selected: selectedId === node.id }}
            onPressIn={() => onPressIn(node.id)}
            onPressOut={() => onPressOut(node.id)}
            onFocus={() => onFocus(node.id)}
            onBlur={() => onBlur(node.id)}
            onPress={() => onPressNode(node)}
            style={{ position: 'absolute', left: x, top: y, width, height }}
          />
        );
      })}
    </View>
  );
}

/** Static legend under the graph (always memory / profile / skill; `other` only when present). */
export function MemoryLegend({ showOther }: { showOther: boolean }) {
  const { theme } = useTheme();
  const item = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6 };
  const label = { fontSize: 12, lineHeight: 20, ...fontStyle('400'), color: theme.fg2 };
  const mark = { width: 10, height: 10 };
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 16, rowGap: 4 }}>
      <View style={item}>
        <View style={mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Svg width={10} height={10}><Circle cx={5} cy={5} r={5} fill={theme.graphBlue} /></Svg>
        </View>
        <Text style={label}>MEMORY.md</Text>
      </View>
      <View style={item}>
        <View style={mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Svg width={10} height={10}><Rect x={0} y={0} width={10} height={10} rx={2} fill={theme.graphGold} /></Svg>
        </View>
        <Text style={label}>USER.md</Text>
      </View>
      <View style={item}>
        <View style={mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Svg width={10} height={10}>
            <Circle cx={5} cy={5} r={(10 - 1.75) / 2} fill={theme.bg} stroke={theme.fg2} strokeWidth={1.75} />
          </Svg>
        </View>
        <Text style={label}>スキル</Text>
      </View>
      {showOther ? (
        <View style={item}>
          <View style={mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Svg width={10} height={10}><Polygon points="5,0 10,5 5,10 0,5" fill={theme.fg} /></Svg>
          </View>
          <Text style={label}>その他</Text>
        </View>
      ) : null}
    </View>
  );
}
