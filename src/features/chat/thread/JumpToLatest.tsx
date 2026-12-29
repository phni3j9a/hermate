import React from 'react';
import { View } from 'react-native';
import { AppIcon, Tap } from '../../../components';
import { useTheme } from '../../../theme';

export function JumpToLatest({ above, onPress }: { above: number; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <View pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: above + 6, alignItems: 'center' }}>
      <Tap accessibilityRole="button" accessibilityLabel="最新へジャンプ" onPress={onPress}
        style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: theme.surface, boxShadow: theme.elev,
          alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="arrow-down" size={22} strokeWidth={2.2} color={theme.fg} />
      </Tap>
    </View>
  );
}
