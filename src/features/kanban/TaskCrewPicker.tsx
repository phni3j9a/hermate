import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, CrewPicker, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';

// Keep the clearing action separate: it is not a profile and must not fetch an avatar.
export function TaskCrewPicker({ empty = '未割当', label, value, disabled, onChange, profiles }:
  React.ComponentProps<typeof CrewPicker> & { empty?: string; onChange: (name: string) => void }) {
  const { theme } = useTheme();
  const selected = value === '';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      <Tap haptic="selection" accessibilityRole="radio" accessibilityLabel={label ? `${label}: ${empty}` : empty}
        accessibilityState={{ checked: selected, disabled: !!disabled }} disabled={disabled}
        onPress={() => { if (!disabled) onChange(''); }}
        style={{ minWidth: 72, marginTop: 3, borderRadius: 20, paddingVertical: 7, paddingHorizontal: 5,
          alignItems: 'center', gap: 2, opacity: disabled ? 0.5 : 1,
          backgroundColor: selected ? theme.fill : 'transparent',
          boxShadow: selected ? `inset 0 0 0 2.5px ${theme.inv}` : undefined }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1.5, borderColor: theme.line,
          alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="plus" size={18} strokeWidth={2.2} color={theme.fg2} />
        </View>
        <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{empty}</Text>
      </Tap>
      <View style={{ flex: 1, marginLeft: 20 }}>
        <CrewPicker profiles={profiles} value={value} onChange={onChange} label={label} disabled={disabled} />
      </View>
    </View>
  );
}
