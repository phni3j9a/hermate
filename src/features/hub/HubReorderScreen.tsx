// Tap-only management section order on the mock page (design/mock PAGES.hubedit): one paper slab with the
// rows to move and the links to the tab bar and the restore confirmation; the fixed bottom action closes.
import React, { useState } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import * as UI from '../../components';
import { moveItem, HUB_SECTION_IDS, type HubSectionId } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { resetNavLayout, updatePrefs, usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { HUB_SECTIONS } from './feature-meta';
import { MoveButton } from './OrderRow';

export function HubReorderScreen({ navigation }: RootScreenProps<'HubReorder'>) {
  const { theme } = useTheme();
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

  const moveRow = { minHeight: 58, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 2 };
  const row = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };

  return (
    <View style={{ flex: 1 }}>
      <UI.MockPage
        title="並べ替え"
        subtitle="管理のセクションの並びを変えられます"
        onBack={() => navigation.goBack()}
        backLabel="管理に戻る"
        act={{ label: '完了', onPress: () => navigation.goBack() }}
      >
        <View style={{ marginTop: -6 }}>
          {hubCardOrder.map((id: HubSectionId, index) => {
            const label = HUB_SECTIONS[id].label;
            return (
              <View key={id} style={[moveRow, index > 0 && { borderTopWidth: 1, borderTopColor: theme.line }]}>
                <Text numberOfLines={1} style={{ flex: 1, paddingVertical: 9, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>
                  {label}
                </Text>
                <MoveButton direction="up" label={`${label}を上へ`} disabled={index <= 0} onPress={() => move(index, index - 1)} />
                <MoveButton direction="down" label={`${label}を下へ`} disabled={index >= hubCardOrder.length - 1} onPress={() => move(index, index + 1)} />
              </View>
            );
          })}
        </View>

        <UI.PressableRow
          accessibilityLabel={`タブバーを編集、${pinnedTabs.length} 件`}
          onPress={() => navigation.navigate('TabBarEditor')}
          style={row}
        >
          <View style={{ width: 24, alignItems: 'center' }}>
            <UI.AppIcon name="pin" size={20} strokeWidth={2} color={theme.fg2} />
          </View>
          <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>タブバーを編集</Text>
          <UI.AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
        </UI.PressableRow>
        <UI.PressableRow
          accessibilityLabel="初期設定に戻す"
          onPress={() => setReset(true)}
          style={[row, { borderTopWidth: 1, borderTopColor: theme.line }]}
        >
          <View style={{ width: 24, alignItems: 'center' }}>
            <UI.AppIcon name="refresh-cw" size={20} strokeWidth={2} color={theme.fg2} />
          </View>
          <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>初期設定に戻す</Text>
          <UI.AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
        </UI.PressableRow>
      </UI.MockPage>

      <UI.ConfirmDialog visible={reset} title="配置を戻しますか？" body="タブと管理画面の並びを初期状態に戻します。"
        confirmLabel="戻す" confirmIcon="refresh-cw" onCancel={() => setReset(false)} onConfirm={restore} />
    </View>
  );
}
