// The mock's crew row (.crew / .crew.hs): 44 dp real faces with their names in a horizontal radio group.
// Without `onChange` the row is fixed (display only); `disabled` keeps the group's roles and blocks presses.
// Passing `values` switches to a multi-select checkbox group (`onToggle`), with a frame + check mark on selected faces.
// `leading` adds an extra radio option at the start (e.g. the vault's すべて).
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { BotAvatar } from '../features/bots/BotAvatar';
import { displayName, readBotMeta } from '../hermes/bots/bot-meta';
import type { ProfileRow } from '../hermes/transport/client';
import { fontStyle, useTheme } from '../theme';
import { Tap } from './Tap';

export interface CrewPickerLeadingOption {
  value: string;
  label: string;
  icon: React.ReactNode;
}

export interface CrewPickerProps {
  profiles: readonly ProfileRow[];
  /** The selected profile's `name` (single-select). */
  value?: string;
  /** Omit for a fixed row. */
  onChange?: (name: string) => void;
  /** Selected names for the multi-select checkbox form. */
  values?: readonly string[];
  /** Multi-select toggle; omit for a fixed multi row. */
  onToggle?: (name: string) => void;
  /** An extra leading radio option (single-select only). */
  leading?: CrewPickerLeadingOption;
  /** The group's name for TalkBack (default 担当). */
  label?: string;
  disabled?: boolean;
}

export function CrewPicker({
  profiles, value, onChange, values, onToggle, leading, label = '担当', disabled,
}: CrewPickerProps) {
  const { theme } = useTheme();
  const multiple = values !== undefined;
  const interactive = multiple ? !!onToggle : !!onChange;
  const option = (id: string, name: string, avatar: React.ReactNode) => {
    const on = values ? values.includes(id) : id === value;
    const style = { minWidth: 72, borderRadius: 20, paddingVertical: 7, paddingHorizontal: 5, alignItems: 'center',
      gap: 2, opacity: disabled ? 0.5 : 1 } as const;
    const body = (
      <>
        {!multiple && on ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 20, backgroundColor: theme.fill }]} /> : null}
        {avatar}
        <Text numberOfLines={1} style={{ maxWidth: '100%', paddingHorizontal: 4, textAlign: 'center', ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>
          {name}
        </Text>
        {on ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 20, borderWidth: 2.5, borderColor: theme.inv }]} /> : null}
        {multiple && on ? (
          <View pointerEvents="none"
            style={{ position: 'absolute', top: 3, right: 3, width: 20, height: 20, borderRadius: 10, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
            <Text allowFontScaling={false} style={{ color: theme.invfg, fontSize: 14, lineHeight: 18, fontWeight: 'bold' }}>✓</Text>
          </View>
        ) : null}
      </>
    );
    return interactive ? (
      <Tap key={id} accessibilityRole={multiple ? 'checkbox' : 'radio'}
        accessibilityState={{ checked: on, disabled: !!disabled }} accessibilityLabel={name} disabled={!!disabled}
        onPress={() => { if (!disabled) (multiple ? onToggle : onChange)?.(id); }} style={style}>
        {body}
      </Tap>
    ) : (
      <View key={id} accessible accessibilityLabel={name} style={style}>{body}</View>
    );
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole={interactive && !multiple ? 'radiogroup' : undefined}
      role={interactive && multiple ? 'group' : undefined}
      accessibilityLabel={interactive ? label : undefined}
      style={{ flexGrow: 0, marginHorizontal: -20 }}
      contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 3, gap: 2, flexDirection: 'row', alignItems: 'flex-start' }}
    >
      {leading && !multiple ? option(leading.value, leading.label,
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
          {leading.icon}
        </View>) : null}
      {profiles.map((profile) => {
        const meta = readBotMeta(profile);
        return option(profile.name, displayName(profile, meta), <BotAvatar row={profile} meta={meta} size={44} />);
      })}
    </ScrollView>
  );
}
