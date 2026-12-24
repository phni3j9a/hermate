// The in-conversation find bar and its action card (design/mock chat.js `.find` / `.ov`): an ink pill with the
// search field, match count, previous/next and close; above it, a paper card of find-mode actions.
import React, { useEffect, useState } from 'react';
import { Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { PressableRow, Spinner, Tap } from '../../../components';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../../theme';
import { Icon, type ThreadIconName } from './Icon';

export interface FindBarProps {
  value: string;
  onChangeText: (value: string) => void;
  onClose: () => void;
  /** `2 / 5`, `一致なし`, or empty while the query is blank. */
  countLabel: string;
  countAccessibilityLabel?: string;
  onPrev?: () => void;
  onNext?: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
  onSubmit?: () => void;
  placeholder?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

const NAV = { width: 44, height: 56, alignItems: 'center', justifyContent: 'center' } as const;

export function FindBar({
  value, onChangeText, onClose, countLabel, countAccessibilityLabel, onPrev, onNext, disabled, autoFocus,
  onSubmit, placeholder = 'この会話を検索', accessibilityLabel, style,
}: FindBarProps) {
  const { theme } = useTheme();
  return (
    <View style={[{
      minHeight: 68, borderRadius: 34, backgroundColor: theme.inv, flexDirection: 'row', alignItems: 'center',
      paddingLeft: 20, paddingRight: 4,
    }, style]}>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.invfg2}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={onSubmit}
        cursorColor={theme.invfg}
        selectionColor={theme.badge}
        style={{ flex: 1, minWidth: 0, minHeight: 56, paddingVertical: 0, paddingHorizontal: 4, ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.invfg }}
      />
      <Text
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={countAccessibilityLabel ?? (countLabel || '検索結果なし')}
        numberOfLines={1}
        style={{ paddingHorizontal: 4, ...fontStyle('700'), ...TABULAR_NUMS, fontSize: 14, lineHeight: 20, color: theme.invfg }}
      >
        {countLabel}
      </Text>
      {onPrev ? (
        <Tap accessibilityRole="button" accessibilityLabel="前の一致（新しい方）" accessibilityState={{ disabled: !!disabled }} disabled={disabled || !onPrev}
          onPress={onPrev} style={NAV}>
          <Icon name="arrow-up" size={22} strokeWidth={2.2} color={disabled ? theme.invfg2 : theme.invfg} />
        </Tap>
      ) : null}
      {onNext ? (
        <Tap accessibilityRole="button" accessibilityLabel="次の一致（古い方）" accessibilityState={{ disabled: !!disabled }} disabled={disabled || !onNext}
          onPress={onNext} style={NAV}>
          <Icon name="arrow-down" size={22} strokeWidth={2.2} color={disabled ? theme.invfg2 : theme.invfg} />
        </Tap>
      ) : null}
      <Tap accessibilityRole="button" accessibilityLabel="会話内検索を閉じる" onPress={onClose} style={NAV}>
        <Icon name="x" size={22} strokeWidth={2.2} color={theme.invfg} />
      </Tap>
    </View>
  );
}

export interface FindAction {
  key: string;
  label: string;
  icon: ThreadIconName;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  hint?: string;
}

/** The paper card of find-mode actions (mock `#over [data-k]`): さらに前 / 以前の依頼 / すべての会話.
 *  `collapsible` keeps it to one compact row by default (used over a chat whose hits must stay visible) and
 *  remembers the person's choice until the card switches between having matches and not. */
export function FindActions({ actions, collapsible = false }: { actions: readonly FindAction[]; collapsible?: boolean }) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (collapsible) setExpanded(false);
  }, [collapsible]);
  if (!actions.length) return null;
  const card = { borderRadius: 26, backgroundColor: theme.surface, boxShadow: theme.elev2, padding: 8 } as const;
  if (collapsible && !expanded) {
    return (
      <View accessibilityLabel="会話内検索の操作" style={card}>
        <PressableRow
          accessibilityRole="button"
          accessibilityLabel="検索の操作を開く"
          accessibilityState={{ expanded: false }}
          onPress={() => setExpanded(true)}
          style={{ minHeight: 44, paddingVertical: 4, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}
        >
          <Icon name="chevron-down" size={19} strokeWidth={2.1} color={theme.fg} />
          <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>検索の操作</Text>
        </PressableRow>
      </View>
    );
  }
  return (
    <View accessibilityLabel="会話内検索の操作" style={card}>
      {collapsible ? (
        <PressableRow
          accessibilityRole="button"
          accessibilityLabel="検索の操作を折り畳む"
          accessibilityState={{ expanded: true }}
          onPress={() => setExpanded(false)}
          style={{ minHeight: 44, paddingVertical: 4, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}
        >
          <Icon name="chevron-up" size={19} strokeWidth={2.1} color={theme.fg} />
          <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>検索の操作</Text>
        </PressableRow>
      ) : null}
      {actions.map((action) => {
        const off = !!action.disabled || !!action.busy;
        return (
          <PressableRow
            key={action.key}
            accessibilityLabel={action.label}
            accessibilityHint={action.hint}
            accessibilityState={{ disabled: off, busy: !!action.busy }}
            disabled={off}
            onPress={action.onPress}
            style={{ minHeight: 46, paddingVertical: 4, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: off ? 0.5 : 1 }}
          >
            {action.busy ? <Spinner size={18} /> : <Icon name={action.icon} size={19} strokeWidth={2.1} color={theme.fg} />}
            <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{action.label}</Text>
          </PressableRow>
        );
      })}
    </View>
  );
}

