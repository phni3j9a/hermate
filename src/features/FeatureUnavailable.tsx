// Friendly fallback for a nanoHermes connection that does not advertise an optional feature (Kanban / groups / display).
import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, Tap } from '../components';
import { fontStyle, useTheme } from '../theme';
import { featureUnavailableCopy, type BackendFeature } from './backend-features';

export function FeatureUnavailable({ feature, onBack }: { feature: BackendFeature; onBack?: () => void }) {
  const { theme } = useTheme();
  const copy = featureUnavailableCopy(feature);
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
      {onBack ? (
        <Tap accessibilityLabel="戻る" onPress={onBack}
          style={{ position: 'absolute', left: 16, top: 24, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="arrow-left" size={22} strokeWidth={2.2} color={theme.fg} />
        </Tap>
      ) : null}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="cloud-off" size={32} strokeWidth={1.8} color={theme.fg2} />
      </View>
      <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg, textAlign: 'center' }}>
        {copy.title}
      </Text>
      <Text style={{ marginTop: 6, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>
        {copy.body}
      </Text>
    </View>
  );
}
