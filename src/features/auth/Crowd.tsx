// The first thing anyone sees: the faces come up from behind the edge one after another and look around. Each can be poked.
import React, { useEffect } from 'react';
import { Pressable, useWindowDimensions } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import Animated, { interpolate, Extrapolation, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withSpring, type SharedValue } from 'react-native-reanimated';
import { LivingFace, SPRING_JELLY, SPRING_SNAPPY, hapticLight, peekTop } from '../../components';
import type { FaceName } from '../../components/faces';

/** Back to front: where the middle stands (share of the width) and the size (share of the big one). */
const CREW: { name: FaceName; at: number; size: number }[] = [
  { name: 'yui', at: 0.05, size: 0.62 },
  { name: 'haru', at: 0.97, size: 0.7 },
  { name: 'sora', at: 0.25, size: 0.8 },
  { name: 'tomo', at: 0.71, size: 0.92 },
  { name: 'tsumugi', at: 0.465, size: 0.4 },
];

function Member({ name, left, size, edge, order, scroll, live }: {
  name: FaceName; left: number; size: number; edge: number; order: number; scroll: SharedValue<number>; live: boolean;
}) {
  const low = useSharedValue(1), press = useSharedValue(0);
  useEffect(() => { low.value = withDelay(180 + order * 110, withSpring(0, SPRING_JELLY)); }, [low, order]);
  const rise = useAnimatedStyle(() => ({ transform: [{ translateY: low.value * size * 0.75 }] }));
  const gazeY = useDerivedValue(() => interpolate(scroll.value, [0, 120], [0, 1.2], Extrapolation.CLAMP));
  return (
    <Animated.View style={[{ position: 'absolute', left, top: edge - peekTop(name, size) }, rise]}>
      <Pressable accessible={false} onPressIn={() => { hapticLight(); press.value = withSpring(1, SPRING_SNAPPY); }}
        onPressOut={() => { press.value = withSpring(0, SPRING_JELLY); }}>
        <LivingFace name={name} size={size} live={live} press={press} gazeY={gazeY} seed={(order * 0.37) % 1} />
      </Pressable>
    </Animated.View>
  );
}

export function Crowd({ edge, size, scroll }: { edge: number; size: number; scroll: SharedValue<number> }) {
  const { width } = useWindowDimensions();
  const live = useIsFocused();
  return (
    <Animated.View pointerEvents="box-none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: edge }}>
      {CREW.map((c, i) => <Member key={c.name} name={c.name} order={[1, 3, 0, 2, 4][i]} size={c.size * size} left={c.at * width - (c.size * size) / 2}
        edge={edge} scroll={scroll} live={live} />)}
    </Animated.View>
  );
}
