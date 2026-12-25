// The mock's crew row (.crew / .crew.hs): 44 dp real faces with their names in a horizontal radio group.
// Without `onChange` the row is fixed (display only); `disabled` keeps the group's roles and blocks presses.
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { BotAvatar } from '../features/bots/BotAvatar';
import { displayName, readBotMeta } from '../hermes/bots/bot-meta';
import type { ProfileRow } from '../hermes/transport/client';
import { fontStyle, useTheme } from '../theme';
import { Tap } from './Tap';

export interface CrewPickerProps {
  profiles: readonly ProfileRow[];
  /** The selected profile's `name`. */
  value?: string;
  /** Omit for a fixed row. */
  onChange?: (name: string) => void;
  /** The group's name for TalkBack (default 担当). */
  label?: string;
  disabled?: boolean;
}

export function CrewPicker({ profiles, value, onChange, label = '担当', disabled }: CrewPickerProps) {
  const { theme } = useTheme();
  const interactive = !!onChange;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole={interactive ? 'radiogroup' : undefined}
      accessibilityLabel={interactive ? label : undefined}
      style={{ flexGrow: 0, marginHorizontal: -20 }}
      contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 3, gap: 2, flexDirection: 'row', alignItems: 'flex-start' }}
    >
      {profiles.map((profile) => {
        const meta = readBotMeta(profile);
        const name = displayName(profile, meta);
        const on = profile.name === value;
        const off = !!disabled;
        const body = (
          <>
            {on ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 20, backgroundColor: theme.fill }]} /> : null}
            <BotAvatar row={profile} meta={meta} size={44} />
            <Text numberOfLines={1} style={{ maxWidth: '100%', paddingHorizontal: 4, textAlign: 'center', ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>
              {name}
            </Text>
            {on ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: 20, borderWidth: 2.5, borderColor: theme.inv }} /> : null}
          </>
        );
        const style = { minWidth: 72, borderRadius: 20, paddingVertical: 7, paddingHorizontal: 5, alignItems: 'center', gap: 2, opacity: off ? 0.5 : 1 } as const;
        return interactive ? (
          <Tap
            key={profile.name}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: off }}
            accessibilityLabel={name}
            disabled={off}
            onPress={() => { if (!off) onChange?.(profile.name); }}
            style={style}
          >
            {body}
          </Tap>
        ) : (
          <View key={profile.name} accessible accessibilityLabel={name} style={style}>{body}</View>
        );
      })}
    </ScrollView>
  );
}
