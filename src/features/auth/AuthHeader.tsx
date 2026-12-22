import React from 'react';
import { Text, View } from 'react-native';
import { AppLogo } from '../../components';
import { fontStyle, useTheme } from '../../theme';

export function AuthHeader() {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 60, alignItems: 'flex-start' }}>
      <AppLogo size={64} />
      <Text accessibilityRole="header"
        style={{ marginTop: 18, fontSize: 28, ...fontStyle('700'), lineHeight: 36, letterSpacing: -0.28, color: theme.fg }}>
        Hermate
      </Text>
    </View>
  );
}
