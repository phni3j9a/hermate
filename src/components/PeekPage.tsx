// The page an Agent lives on: a flat field of its colour, its face standing behind the edge of a sheet, and the sheet's
// words and rows. Scrolling lifts the sheet over the face, which sinks behind it and watches it come.
import React from 'react';
import { Pressable, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useDerivedValue, useSharedValue, withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme';
import { faceOf } from './face-colors';
import { PEEK } from './face-life';
import { EYE_Y } from './face-motion';
import { LivingFace, type LivingFaceProps } from './LivingFace';
import { SPRING_JELLY, SPRING_SNAPPY, hapticLight } from './motion';

export const SHEET_RADIUS = 32;

/** The size a peeking face is drawn at: large, but leaving a short or wide screen to the sheet. `share` of the default. */
export function usePeekSize(share = 1): number {
  const { width, height } = useWindowDimensions();
  return Math.round(Math.min(width * 0.8, height * 0.37, 380) * share);
}

/** From the top of a face's drawing down to the edge it stands behind. */
export function peekTop(name: string | undefined, size: number): number {
  return ((EYE_Y[faceOf(name)] + PEEK) / 100) * size;
}

export interface PeekFaceProps extends Omit<LivingFaceProps, 'gazeX' | 'gazeY' | 'press'> {
  /** The edge, from the top of the stage (its height). */
  edge: number;
  /** How far the page is scrolled: the eyes follow the sheet coming up. */
  scroll?: SharedValue<number>;
  /** All of a picture above the edge (where it is being chosen). */
  whole?: boolean;
}

/** One face behind the edge of the sheet. Poke it and it wobbles; there is nothing to announce. */
export function PeekFace({ edge, scroll, whole, ...face }: PeekFaceProps) {
  const { width } = useWindowDimensions();
  const press = useSharedValue(0);
  const gazeY = useDerivedValue(() => (scroll ? interpolate(scroll.value, [0, 120], [0, 1.2], Extrapolation.CLAMP) : 0));
  return (
    <Pressable accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
      onPressIn={() => { hapticLight(); press.value = withSpring(1, SPRING_SNAPPY); }}
      onPressOut={() => { press.value = withSpring(0, SPRING_JELLY); }}
      style={{ position: 'absolute', left: (width - face.size) / 2, top: edge - (whole ? 0.86 * face.size + 14 : peekTop(face.name, face.size)) }}>
      <LivingFace {...face} gazeY={gazeY} press={press} />
    </Pressable>
  );
}

export interface PeekPageProps extends Pick<React.ComponentProps<typeof Animated.ScrollView>, 'refreshControl' | 'keyboardShouldPersistTaps' | 'keyboardDismissMode'> {
  /** The stage's height, header included: where the sheet's edge rests. */
  edge: number;
  field: string;
  /** An animated `backgroundColor` over `field` (Home blends from one Agent to the next). */
  fieldStyle?: React.ComponentProps<typeof Animated.View>['style'];
  /** What stands behind the edge; it may reach below it. */
  stage: (scroll: SharedValue<number>) => React.ReactNode;
  /** The header, with the `reveal` to hand to ScreenHeader. */
  header?: (reveal: SharedValue<number>) => React.ReactNode;
  children: React.ReactNode;
  /** The sheet's own style (paddings). */
  style?: StyleProp<ViewStyle>;
}

export function PeekPage({ edge, field, fieldStyle, stage, header, children, style, ...scrolling }: PeekPageProps) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const top = useSafeAreaInsets().top;
  const scroll = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => { scroll.value = e.contentOffset.y; });
  // the header's backing comes in as the sheet's edge reaches it
  const reveal = useDerivedValue(() => interpolate(scroll.value, [edge - top - 72, edge - top - 36], [0, 1], Extrapolation.CLAMP));
  // the stage rises at a third of the sheet's pace, so the face sinks behind it
  const sink = useAnimatedStyle(() => ({ transform: [{ translateY: Math.max(0, scroll.value) * 0.66 }] }));
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, height: edge + 120, backgroundColor: field }, fieldStyle]} />
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }} {...scrolling}>
        <Animated.View style={[{ height: edge }, sink]}>{stage(scroll)}</Animated.View>
        <View style={[{ flexGrow: 1, minHeight: Math.max(0, height - edge), borderTopLeftRadius: SHEET_RADIUS, borderTopRightRadius: SHEET_RADIUS,
          backgroundColor: theme.bg, boxShadow: theme.dark ? '0 -10px 28px rgba(0, 0, 0, 0.22)' : '0 -10px 28px rgba(56, 58, 66, 0.10)' }, style]}>
          {children}
        </View>
      </Animated.ScrollView>
      {header?.(reveal)}
    </View>
  );
}
