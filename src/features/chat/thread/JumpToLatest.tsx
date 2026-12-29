import React from 'react';
import { useWindowDimensions, View } from 'react-native';
import { AppIcon, Tap } from '../../../components';
import { useTheme } from '../../../theme';

const SIZE = 48;

export function JumpToLatest({ above, topInset, onPress }: { above: number; topInset: number; onPress: () => void }) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const bottom = above + 6;
  if (height - bottom - topInset < SIZE) return null;
  return (
    <View pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom, alignItems: 'center' }}>
      <Tap accessibilityRole="button" accessibilityLabel="最新へジャンプ" onPress={onPress}
        style={{ width: SIZE, height: SIZE, borderRadius: SIZE / 2, backgroundColor: theme.surface, boxShadow: theme.elev,
          alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="arrow-down" size={22} strokeWidth={2.2} color={theme.fg} />
      </Tap>
    </View>
  );
}
