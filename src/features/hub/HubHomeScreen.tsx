// Minimal interim Hub screen for the Phase 2 navigation milestone: search (HubSearch), the five Hub
// section titles in their saved order, and 並べ替える → HubReorder. The full summary cards land next.
import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { AppIcon, Tap, useDockPad, useHeaderPad } from '../../components';
import type { HubStackScreenProps } from '../../navigation/types';
import { usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { HUB_SECTIONS } from './feature-meta';
import { HubSearch } from './HubSearch';

export function HubHomeScreen({ navigation }: HubStackScreenProps<'HubHome'>) {
  const { theme } = useTheme();
  const top = useHeaderPad(20);
  const bottom = useDockPad('dock');
  const { hubCardOrder } = usePrefs();
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <HubSearch editing={false}>
        <ScrollView showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: bottom }}>
          <Text accessibilityRole="header" style={{ paddingHorizontal: 4, ...fontStyle('700'), fontSize: 29, lineHeight: 37, color: theme.fg }}>
            管理
          </Text>
          {hubCardOrder.map((id) => (
            <View key={id} style={{ marginTop: 24, paddingHorizontal: 4, minHeight: 44, justifyContent: 'center' }}>
              <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 24, color: theme.fg }}>
                {HUB_SECTIONS[id].label}
              </Text>
            </View>
          ))}
          <Tap accessibilityLabel="並べ替える" onPress={() => navigation.navigate('HubReorder')}
            style={{ marginTop: 24, height: 52, borderRadius: 26, backgroundColor: theme.fill,
              flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <AppIcon name="grip-horizontal" size={20} strokeWidth={2.1} color={theme.fg} />
            <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>並べ替える</Text>
          </Tap>
        </ScrollView>
      </HubSearch>
    </View>
  );
}
