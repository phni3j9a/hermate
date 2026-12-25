// A labelled switch row (the mock's .r.sw): label / description on the left, AppSwitch on the right.
import React from 'react';
import { Text, View } from 'react-native';
import { fontStyle, useTheme } from '../theme';
import { AppSwitch } from './AppSwitch';

export interface SwitchRowProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

export function SwitchRow({ value, onValueChange, label, description, disabled }: SwitchRowProps) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
        {description ? (
          <Text style={{ marginTop: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{description}</Text>
        ) : null}
      </View>
      <AppSwitch label={label} value={value} onValueChange={onValueChange} disabled={disabled} />
    </View>
  );
}
