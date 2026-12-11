// The `/` popover over the input bar: command (and skill) names with their one-line description. A row fills the
// input (useSlashCompletions.accept); taps are handled here so the keyboard stays up and the input keeps focus.
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';
import { PressableRow } from '../../../components';
import type { CompletionItem } from '../../../hermes/vendor/gateway-contract.generated';
import { fontStyle, useTheme } from '../../../theme';

const entrance = FadeInDown.withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] }).springify().damping(22);

export function SlashCompletions({ items, bottom, onPick }: {
  items: CompletionItem[];
  /** The composer block's top edge from the screen's foot. */
  bottom: number;
  onPick(item: CompletionItem): void;
}) {
  const { theme } = useTheme();
  return (
    <Animated.View entering={entrance} exiting={FadeOut.duration(90)}
      style={{ position: 'absolute', left: 14, right: 14, bottom: bottom + 2, borderRadius: 20, backgroundColor: theme.surface,
        borderWidth: StyleSheet.hairlineWidth, borderColor: theme.line, boxShadow: theme.elev2 }}>
      <ScrollView accessibilityLabel="コマンドの候補" keyboardShouldPersistTaps="handled" nestedScrollEnabled
        style={{ maxHeight: 240, borderRadius: 20 }} contentContainerStyle={{ padding: 6 }}>
        {items.map((item) => <Row key={item.text} item={item} onPick={onPick} />)}
      </ScrollView>
    </Animated.View>
  );
}

function Row({ item, onPick }: { item: CompletionItem; onPick(item: CompletionItem): void }) {
  const { theme } = useTheme();
  const name = item.display || item.text;
  const skill = item.kind === 'skill';
  return (
    <PressableRow accessibilityLabel={[name, skill ? 'スキル' : '', item.meta].filter(Boolean).join(' ')} onPress={() => onPick(item)}
      style={{ minHeight: 44, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center', gap: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('500', true), fontSize: 14.5, lineHeight: 22, color: theme.fg }}>{name}</Text>
        {skill ? (
          <View style={{ height: 18, paddingHorizontal: 7, borderRadius: 9, backgroundColor: theme.blue_t, justifyContent: 'center' }}>
            <Text style={{ ...fontStyle('600'), fontSize: 11, lineHeight: 14, color: theme.fg }}>スキル</Text>
          </View>
        ) : null}
      </View>
      {item.meta ? (
        <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{item.meta}</Text>
      ) : null}
    </PressableRow>
  );
}
