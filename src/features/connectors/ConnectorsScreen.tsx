// The Connectors tab, Phase 1A: an empty state in the D-ConnectorsEmpty look; connecting things comes later.
import React from 'react';
import { View } from 'react-native';
import { EmptyState, ScreenHeader, useDockPad, useHeaderPad } from '../../components';
import { useTheme } from '../../theme';

export function ConnectorsScreen() {
  const { theme } = useTheme();
  const top = useHeaderPad();
  const bottom = useDockPad('dockt');
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1, paddingTop: top, paddingHorizontal: 16, paddingBottom: bottom }}>
        <EmptyState
          icon="plug"
          title="コネクタは準備中です"
          body={'メールや予定、ツール、ログイン情報を、\nBot が使えるようにします。'}
          style={{ paddingHorizontal: 12 }}
        />
      </View>
      <ScreenHeader title="コネクタ" />
    </View>
  );
}
