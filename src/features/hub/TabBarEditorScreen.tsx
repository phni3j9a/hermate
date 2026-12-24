// Tap-only tab bar editor: up/down order, × to remove (disabled at one), and + in 追加できる画面.
// Four pinned tabs is the limit; adding a fifth asks which pinned tab to replace in a sheet.
import React, { useState } from 'react';
import { AccessibilityInfo, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, Card, HeaderBack, PressableRow, ScreenHeader, Separator, Tap, useHeaderPad,
} from '../../components';
import {
  FEATURE_IDS, MAX_PINNED, MIN_PINNED, moveItem, pinFeature, replacePinned, unpinFeature,
  type FeatureId,
} from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { FEATURES } from './feature-meta';
import { OrderRow } from './OrderRow';

export function TabBarEditorScreen({ navigation }: RootScreenProps<'TabBarEditor'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(72);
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

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: top, paddingHorizontal: 16, paddingBottom: 28 + insets.bottom }}>
        <Text style={{ marginBottom: 10, paddingHorizontal: 4, fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          よく使う画面を4つまで表示できます。
        </Text>
        <Card>
          {pinnedTabs.map((id, index) => {
            const feature = FEATURES[id];
            const locked = pinnedTabs.length <= MIN_PINNED;
            return (
              <React.Fragment key={id}>
                {index > 0 ? <Separator left={44} /> : null}
                <OrderRow icon={feature.rest} title={feature.label} index={index} count={pinnedTabs.length} onMove={move}
                  trailing={
                    <Tap accessibilityLabel={`${feature.label}をタブから外す`} accessibilityState={{ disabled: locked }}
                      disabled={locked} onPress={() => remove(id)}
                      style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: locked ? 0.25 : 1 }}>
                      <AppIcon name="x" size={19} strokeWidth={2.2} color={theme.fg} />
                    </Tap>
                  } />
              </React.Fragment>
            );
          })}
        </Card>

        <Text accessibilityRole="header" style={{ marginTop: 24, marginBottom: 8, paddingHorizontal: 4, ...fontStyle('700'), fontSize: 18, lineHeight: 24, color: theme.fg }}>
          追加できる画面
        </Text>
        <Card>
          {available.map((id, index) => {
            const feature = FEATURES[id];
            return (
              <React.Fragment key={id}>
                {index > 0 ? <Separator left={48} /> : null}
                <PressableRow accessibilityLabel={`${feature.label}を追加`} onPress={() => add(id)}
                  style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View style={{ width: 24, alignItems: 'center' }}>
                    <AppIcon name={feature.rest} size={20} strokeWidth={1.9} color={theme.fg2} />
                  </View>
                  <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{feature.label}</Text>
                  <AppIcon name="plus" size={20} strokeWidth={2.2} color={theme.fg2} />
                </PressableRow>
              </React.Fragment>
            );
          })}
        </Card>

        <Text style={{ marginTop: 12, paddingHorizontal: 4, fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          「管理」と「依頼」は、常に右側に表示されます。
        </Text>
      </ScrollView>

      <ScreenHeader title="タブバー" left={<HeaderBack label="戻る" onPress={() => navigation.goBack()} />} />

      <BottomSheet visible={!!replacing} onClose={() => setReplacing(null)} title="入れ替えるタブを選択">
        <View style={{ paddingTop: 6 }}>
          <Card>
            {pinnedTabs.map((target, index) => {
              const label = FEATURES[target].label;
              return (
                <React.Fragment key={target}>
                  {index > 0 ? <Separator left={48} /> : null}
                  <PressableRow accessibilityLabel={replacing ? `${label}を${FEATURES[replacing].label}に置き換える` : label}
                    onPress={() => swap(target)}
                    style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ width: 24, alignItems: 'center' }}>
                      <AppIcon name={FEATURES[target].rest} size={20} strokeWidth={1.9} color={theme.fg2} />
                    </View>
                    <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
                  </PressableRow>
                </React.Fragment>
              );
            })}
          </Card>
        </View>
      </BottomSheet>
    </View>
  );
}
