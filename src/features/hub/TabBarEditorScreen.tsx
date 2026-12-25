// Tap-only tab bar editor on the mock page (design/mock PAGES.tabs): one paper slab with the pinned tabs
// (up/down and ×) and the screens that can be added; the fixed bottom action closes.
// Four pinned tabs is the limit; adding a fifth asks which pinned tab to replace in a sheet.
import React, { useState } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import * as UI from '../../components';
import {
  FEATURE_IDS, MAX_PINNED, MIN_PINNED, moveItem, pinFeature, replacePinned, unpinFeature,
  type FeatureId,
} from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { FEATURES } from './feature-meta';
import { MoveButton } from './OrderRow';

export function TabBarEditorScreen({ navigation }: RootScreenProps<'TabBarEditor'>) {
  const { theme } = useTheme();
  const { pinnedTabs } = usePrefs();
  const [replacing, setReplacing] = useState<FeatureId | null>(null);
  const available = FEATURE_IDS.filter(id => !pinnedTabs.includes(id));

  const move = (from: number, to: number) => {
    if (to < 0 || to >= pinnedTabs.length || from === to) return;
    const id = pinnedTabs[from];
    void updatePrefs(p => ({ pinnedTabs: moveItem(p.pinnedTabs, from, to) })).catch(() => {});
    AccessibilityInfo.announceForAccessibility(`${FEATURES[id].label}、${pinnedTabs.length}件中${to + 1}番目`);
  };

  const remove = (id: FeatureId) => {
    if (pinnedTabs.length <= MIN_PINNED) return;
    void updatePrefs(p => ({ pinnedTabs: unpinFeature(p.pinnedTabs, id) })).catch(() => {});
    AccessibilityInfo.announceForAccessibility(`「${FEATURES[id].label}」を外しました`);
  };

  const add = (id: FeatureId) => {
    if (pinnedTabs.includes(id)) return;
    if (pinnedTabs.length >= MAX_PINNED) {
      setReplacing(id);
      return;
    }
    void updatePrefs(p => ({ pinnedTabs: pinFeature(p.pinnedTabs, id) })).catch(() => {});
    AccessibilityInfo.announceForAccessibility(`「${FEATURES[id].label}」を追加しました`);
  };

  const swap = (target: FeatureId) => {
    const id = replacing;
    setReplacing(null);
    if (!id) return;
    void updatePrefs(p => ({ pinnedTabs: replacePinned(p.pinnedTabs, target, id) })).catch(() => {});
    AccessibilityInfo.announceForAccessibility(`「${FEATURES[target].label}」を「${FEATURES[id].label}」に入れ替えました`);
  };

  const moveRow = { minHeight: 58, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 2 };
  const row = { minHeight: 58, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const lead = { width: 24, alignItems: 'center' as const };

  return (
    <View style={{ flex: 1 }}>
      <UI.MockPage
        title="タブバー"
        subtitle="よく使う画面を4つまで表示できます"
        onBack={() => navigation.goBack()}
        act={{ label: '完了', onPress: () => navigation.goBack() }}
      >
        <View style={{ marginTop: -6 }}>
          {pinnedTabs.map((id, index) => {
            const feature = FEATURES[id];
            const locked = pinnedTabs.length <= MIN_PINNED;
            return (
              <View key={id} style={[moveRow, index > 0 && { borderTopWidth: 1, borderTopColor: theme.line }]}>
                <View style={lead}>
                  <UI.AppIcon name={feature.rest} size={23} strokeWidth={2} color={theme.fg} />
                </View>
                <Text numberOfLines={1} style={{ flex: 1, paddingVertical: 9, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>
                  {feature.label}
                </Text>
                <MoveButton direction="up" label={`${feature.label}を上へ`} disabled={index <= 0} onPress={() => move(index, index - 1)} />
                <MoveButton direction="down" label={`${feature.label}を下へ`} disabled={index >= pinnedTabs.length - 1} onPress={() => move(index, index + 1)} />
                <UI.Tap accessibilityLabel={`${feature.label}をタブから外す`} accessibilityState={{ disabled: locked }}
                  disabled={locked} onPress={() => remove(id)}
                  style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: locked ? 0.25 : 1 }}>
                  <UI.AppIcon name="x" size={19} strokeWidth={2.2} color={theme.fg} />
                </UI.Tap>
              </View>
            );
          })}
        </View>

        <Text accessibilityRole="header" style={{ marginTop: 24, marginBottom: 2, ...fontStyle('700'), fontSize: 18, lineHeight: 25, color: theme.fg }}>
          追加できる画面
        </Text>
        <View>
          {available.map((id, index) => {
            const feature = FEATURES[id];
            return (
              <UI.PressableRow key={id} accessibilityLabel={`${feature.label}を追加`} onPress={() => add(id)}
                style={[row, { gap: 12 }, index > 0 && { borderTopWidth: 1, borderTopColor: theme.line }]}>
                <View style={lead}>
                  <UI.AppIcon name={feature.rest} size={20} strokeWidth={1.9} color={theme.fg2} />
                </View>
                <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{feature.label}</Text>
                <UI.AppIcon name="plus" size={20} strokeWidth={2.2} color={theme.fg2} />
              </UI.PressableRow>
            );
          })}
        </View>

        <Text style={{ marginTop: 10, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          「管理」と「依頼」は、常に右側に表示されます。
        </Text>
      </UI.MockPage>

      <UI.BottomSheet visible={!!replacing} onClose={() => setReplacing(null)} title="入れ替えるタブを選択">
        <View style={{ paddingTop: 6 }}>
          {pinnedTabs.map((target, index) => {
            const label = FEATURES[target].label;
            return (
              <UI.PressableRow key={target}
                accessibilityLabel={replacing ? `${label}を${FEATURES[replacing].label}に置き換える` : label}
                onPress={() => swap(target)}
                style={[row, { gap: 12 }, index > 0 && { borderTopWidth: 1, borderTopColor: theme.line }]}>
                <View style={lead}>
                  <UI.AppIcon name={FEATURES[target].rest} size={20} strokeWidth={1.9} color={theme.fg2} />
                </View>
                <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{label}</Text>
              </UI.PressableRow>
            );
          })}
        </View>
      </UI.BottomSheet>
    </View>
  );
}
