// The one-time tooltip above the tab bar's 依頼 button (design/mock #tip): a paper bubble with a small tail,
// shown only while firstAskTipPending is true. Tap opens Ask; an outside tap dismisses and consumes it.
import React, { useEffect } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import { SPRING_GENTLE, Tap, useReducedMotion } from '../../components';
import { fontStyle, useTheme } from '../../theme';

export function FirstAskTip({ onPress }: { onPress: () => void }) {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const appear = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    appear.value = reduced ? 1 : withDelay(700, withSpring(1, SPRING_GENTLE));
    return () => cancelAnimation(appear);
  }, [appear, reduced]);
  const rise = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, appear.value)),
    transform: [{ translateY: (1 - Math.min(1, appear.value)) * 8 }],
  }));
  const maxWidth = Math.min(250, Math.max(0, width - 28));
  return (
    <Animated.View style={[{ maxWidth }, rise]}>
      <View pointerEvents="none" style={{
        position: 'absolute', right: 40, bottom: -8, width: 20, height: 20,
        backgroundColor: theme.surface, borderBottomRightRadius: 6, transform: [{ rotate: '45deg' }],
      }} />
      <Tap
        accessible
        accessibilityRole="button"
        accessibilityLabel="最初の依頼は、ここから。担当は、内容から選びます。"
        accessibilityHint="タップして依頼を入力します"
        accessibilityLiveRegion="polite"
        onPress={onPress}
        style={{
          zIndex: 1, paddingTop: 13, paddingHorizontal: 20, paddingBottom: 14, borderRadius: 24,
          backgroundColor: theme.surface, boxShadow: theme.elev2,
        }}
      >
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>最初の依頼は、ここから</Text>
        <Text style={{ marginTop: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg }}>担当は、内容から選びます。</Text>
      </Tap>
    </Animated.View>
  );
}
