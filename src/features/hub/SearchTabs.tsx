import { useState } from 'react';
import { ScrollView, Text, type LayoutRectangle } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { SPRING_PILL, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { FILTERS, type Category } from './search-logic';

export function SearchTabs({ category, onChange }: { category: Category; onChange: (key: Category) => void }) {
  const { theme } = useTheme();
  const [cells, setCells] = useState<Partial<Record<Category, LayoutRectangle>>>({});
  const selected = cells[category];
  const underline = useAnimatedStyle(() => ({
    width: withSpring(selected?.width ?? 0, SPRING_PILL),
    transform: [{ translateX: withSpring(selected?.x ?? 0, SPRING_PILL) }],
  }));
  return (
    <ScrollView horizontal accessibilityRole="tablist" keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -12, height: 45, borderBottomWidth: 1, borderBottomColor: theme.line }}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 24 }}>
      {(Object.keys(FILTERS) as Category[]).map(key => {
        const on = category === key;
        return (
          <Tap key={key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(key)}
            onLayout={({ nativeEvent: { layout } }) => setCells(prev => ({ ...prev, [key]: layout }))}
            style={{ height: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 22, ...fontStyle(on ? '600' : '500'), color: on ? theme.fg : theme.fg2 }}>
              {FILTERS[key]}
            </Text>
          </Tap>
        );
      })}
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, bottom: 0, height: 2, backgroundColor: theme.fg }, underline]} />
    </ScrollView>
  );
}
