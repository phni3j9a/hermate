import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon } from '../../components';
import { fontStyle, useTheme } from '../../theme';

export function AuthHeader() {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 60, alignItems: 'flex-start' }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ width: 60, height: 60, borderRadius: 19, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="face-fill" size={36} color={theme.invfg} />
      </View>
      <Text accessibilityRole="header"
        style={{ marginTop: 18, fontSize: 28, ...fontStyle('700'), lineHeight: 36, letterSpacing: -0.28, color: theme.fg }}>
        Hermate
      </Text>
    </View>
  );
}
