// Tap-only management section order: up/down moves every card in hubCardOrder, and reset restores both
// the Hub cards and the pinned tab bar after confirmation.
import React, { useState } from 'react';
import { AccessibilityInfo, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Card, ConfirmDialog, HeaderBack, ListRow, PillButton, ScreenHeader, Separator, useHeaderPad,
} from '../../components';
import { moveItem, HUB_SECTION_IDS, type HubSectionId } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { resetNavLayout, updatePrefs, usePrefs } from '../../storage/prefs-store';
import { useTheme } from '../../theme';
import { HUB_SECTIONS } from './feature-meta';
import { OrderRow } from './OrderRow';

export function HubReorderScreen({ navigation }: RootScreenProps<'HubReorder'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(72);
  const { hubCardOrder, pinnedTabs } = usePrefs();
  const [reset, setReset] = useState(false);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= hubCardOrder.length || from === to) return;
    const id = hubCardOrder[from];
    void updatePrefs(p => ({ hubCardOrder: moveItem(p.hubCardOrder, from, to) })).catch(() => {});
    AccessibilityInfo.announceForAccessibility(`${HUB_SECTIONS[id].label}、${HUB_SECTION_IDS.length}件中${to + 1}番目`);
  };

  const restore = () => {
    setReset(false);
    void resetNavLayout().catch(() => {});
    AccessibilityInfo.announceForAccessibility('初期設定に戻しました');
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: top, paddingHorizontal: 16, paddingBottom: 28 + insets.bottom }}>
        <Text style={{ marginBottom: 10, paddingHorizontal: 4, fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          管理のセクションの並びを変えられます。
        </Text>
        <Card>
          {hubCardOrder.map((id: HubSectionId, index) => (
            <React.Fragment key={id}>
              {index > 0 ? <Separator left={44} /> : null}
              <OrderRow icon={HUB_SECTIONS[id].icon} title={HUB_SECTIONS[id].label}
                index={index} count={hubCardOrder.length} onMove={move} />
            </React.Fragment>
          ))}
        </Card>
        <Card style={{ marginTop: 16 }}>
          <ListRow icon="pin" label="タブバーを編集" value={`${pinnedTabs.length}件`}
            accessibilityLabel={`タブバーを編集、${pinnedTabs.length} 件`} onPress={() => navigation.navigate('TabBarEditor')} />
          <Separator left={48} />
          <ListRow icon="refresh-cw" label="初期設定に戻す" onPress={() => setReset(true)} />
        </Card>
      </ScrollView>

      <ScreenHeader title="並べ替え" left={<HeaderBack label="管理に戻る" onPress={() => navigation.goBack()} />}
        right={<PillButton label="完了" onPress={() => navigation.goBack()} />} />

      <ConfirmDialog visible={reset} title="配置を戻しますか？" body="タブと管理画面の並びを初期状態に戻します。"
        confirmLabel="戻す" confirmIcon="refresh-cw" onCancel={() => setReset(false)} onConfirm={restore} />
    </View>
  );
}
