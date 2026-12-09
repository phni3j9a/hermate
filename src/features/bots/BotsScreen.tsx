// The Bot tab, Phase 1A: the live profile count with a few faces; the list itself arrives with 1C.
import React, { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { BotFace, EmptyState, HeaderCircleButton, ScreenHeader, useDockPad, useHeaderPad } from '../../components';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import type { MainTabScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';

export function BotsScreen({ navigation }: MainTabScreenProps<'Bots'>) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const profiles = useProfiles();
  const top = useHeaderPad();
  const bottom = useDockPad('dockt');
  const [refreshing, setRefreshing] = useState(false);

  const refresh = () => {
    setRefreshing(true);
    Promise.resolve()
      .then(() => client.refreshProfiles())
      .catch(() => {})
      .finally(() => setRefreshing(false));
  };
  const shown = profiles.slice(0, 3);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: bottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }
      >
        <EmptyState
          mark={
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={{ flexDirection: 'row', gap: 4, marginBottom: 4 }}>
              {shown.length ? shown.map((p) => <BotFace key={p.name} name={p.name} size={64} />) : <BotFace name="haru" size={96} />}
            </View>
          }
          title={profiles.length ? `Bot ${profiles.length} 件` : 'Bot はまだありません'}
          body={'Bot 一覧は次の更新で\n使えるようになります。'}
        />
      </ScrollView>

      <ScreenHeader
        right={<HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="Bot を作成" onPress={() => navigation.navigate('BotEdit')} />}
      />
    </View>
  );
}
