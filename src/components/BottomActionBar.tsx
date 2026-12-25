import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme';

/** Outside the scroll view: even wrapped actions reserve their full height and never expose rows beneath. */
export function BottomActionBar({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  const { left, right, bottom } = useSafeAreaInsets();
  return (
    <View style={{ backgroundColor: theme.surface, paddingTop: 12, paddingBottom: Math.max(12, bottom),
      paddingLeft: left + 12, paddingRight: right + 12 }}>
      {children}
    </View>
  );
}
