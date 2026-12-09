// D-Push (placeholder until the screen lands in this PR).
import React from 'react';
import { View } from 'react-native';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';

export function PushSettingsScreen(_: RootScreenProps<'Push'>) {
  const { theme } = useTheme();
  return <View style={{ flex: 1, backgroundColor: theme.bg }} />;
}
