// A segmented control (segtrack / seghit / segpill): 44 dp tall targets around 30 dp pills; one raised pill
// (segon + elev) glides to the chosen segment on the UI thread.
import React, { useEffect, useRef } from 'react';
import { Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { fontStyle, useTheme } from '../theme';
import { SPRING_PILL, hapticSelection } from './motion';
import { Tap } from './Tap';

export interface SegmentedControlProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** The group's name for TalkBack. */
  label: string;
  /** `seg` on a card, `seg0` on the page background (default). */
  track?: 'seg' | 'seg0';
  /** Minimum pill width (44 in the mock's popover, 58 for the theme switch). */
  minWidth?: number;
  /** Segments share the width of the track. */
  stretch?: boolean;
  /** Narrow label padding, so up to seven short labels share one row (the model popover's 思考). */
  compact?: boolean;
  /** Allow extra room for large type on screens that can grow vertically. */
  pillHeight?: number;
}

export function SegmentedControl<T extends string>({
  options, value, onChange, disabled, label, track = 'seg0', minWidth = 44, stretch, compact, pillHeight = 30,
}: SegmentedControlProps<T>) {
  const { theme } = useTheme();
  // segment boxes by value (onLayout); the pill's x / width on the UI thread, hidden until first placed
  const cells = useRef(new Map<string, { x: number; width: number }>()).current;
  for (const k of cells.keys()) if (!options.some((o) => o.value === k)) cells.delete(k);
  const known = options.some((o) => o.value === value);
  const placed = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const shown = useSharedValue(0);
  const place = () => {
    const c = cells.get(valueRef.current);
    if (!c) return;
    x.value = placed.current ? withSpring(c.x, SPRING_PILL) : c.x;
    w.value = placed.current ? withSpring(c.width, SPRING_PILL) : c.width;
    shown.value = 1;
    placed.current = true;
  };
  useEffect(() => {
    if (known) return place();
    placed.current = false;
    shown.value = 0;
  }, [value, known]); // a segment laid out later places it from onLayout
  const pill = useAnimatedStyle(() => ({ opacity: shown.value, width: w.value, transform: [{ translateX: x.value }] }));
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}
      style={{ flexDirection: 'row', padding: 3, borderRadius: pillHeight / 2 + 3, backgroundColor: theme[track] }}>
      {/* 6 dp down: the 44 dp target starts 1 dp above the track's content (3 padding − 4 margin), the pill 7 dp into it */}
      <Animated.View pointerEvents="none"
        style={[{ position: 'absolute', left: 0, top: 6, height: pillHeight, borderRadius: pillHeight / 2, backgroundColor: theme.segon, boxShadow: theme.elev }, pill]} />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Tap key={o.value} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} accessibilityLabel={o.label} disabled={disabled}
            onPress={() => {
              if (!on) hapticSelection();
              onChange(o.value);
            }}
            onLayout={(e) => {
              cells.set(o.value, { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width });
              if (o.value === valueRef.current) place();
            }}
            style={{ height: pillHeight + 14, marginVertical: -4, justifyContent: 'center', flex: stretch ? 1 : undefined }}>
            <View style={{ minWidth, height: pillHeight, paddingHorizontal: compact ? 2 : 10, alignItems: 'center', justifyContent: 'center' }}>
              <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: on ? theme.fg : theme.fg2 }}>{o.label}</Text>
            </View>
          </Tap>
        );
      })}
    </View>
  );
}
