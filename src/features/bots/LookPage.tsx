// The page where an Agent gets its look: whatever is chosen stands on the stage at once. A new face comes up from behind
// the edge with a bounce while the field turns to its colour.
import React, { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PeekFace, PeekPage, SPRING_JELLY, agentPalette, faceOf, usePeekSize } from '../../components';
import { useTheme } from '../../theme';

/** Its contents rise from behind the edge as they mount, unless they were there from the start. */
function Rise({ from, children }: { from: number; children: React.ReactNode }) {
  const low = useSharedValue(from);
  useEffect(() => { low.value = withSpring(0, SPRING_JELLY); }, [low]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: low.value }] }));
  return <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, style]}>{children}</Animated.View>;
}

export function LookPage({ face: name, uri, label, share = 0.72, header, children }: {
  face: string; uri?: string;
  /** What a screen reader calls the picture. */
  label: string;
  share?: number;
  header: (reveal: SharedValue<number>) => React.ReactNode;
  children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const live = useIsFocused();
  const face = faceOf(name);
  const { field } = agentPalette(face, theme);
  const size = usePeekSize(share), edge = Math.round(insets.top + 58 + size * 0.6);
  const color = useAnimatedStyle(() => ({ backgroundColor: withTiming(field, { duration: 260, reduceMotion: ReduceMotion.Never }) }), [field]);
  const shown = useRef(false);
  useEffect(() => { shown.current = true; }, []);
  return (
    <PeekPage edge={edge} field={field} fieldStyle={color} header={header} keyboardShouldPersistTaps="handled"
      style={{ paddingTop: 20, paddingHorizontal: 16, paddingBottom: 28 + insets.bottom }}
      stage={(scroll) => (
        <Animated.View accessible accessibilityRole="image" accessibilityLabel={label} style={StyleSheet.absoluteFill}>
          <Rise key={uri ?? face} from={shown.current ? size * 0.5 : 0}>
            <PeekFace name={face} uri={uri} whole={!!uri} size={size} edge={edge} scroll={scroll} live={live} />
          </Rise>
        </Animated.View>
      )}>
      {children}
    </PeekPage>
  );
}
