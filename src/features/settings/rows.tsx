import React from 'react';
import { Text, View } from 'react-native';
import { AppIcon, AppSwitch, type IconName } from '../../components';
import { fontStyle, useTheme } from '../../theme';

export function ToggleRow({ label, sub, icon, value, onValueChange, disabled, first }: {
  label: string;
  sub?: string;
  icon?: IconName;
  value: boolean;
  onValueChange: (on: boolean) => void;
  disabled?: boolean;
  first?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={[
      { minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
      !first && { borderTopWidth: 1, borderTopColor: theme.line },
    ]}>
      {icon ? (
        <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name={icon} size={20} strokeWidth={2} color={theme.fg} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
        {sub ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{sub}</Text> : null}
      </View>
      <AppSwitch label={label} value={value} disabled={disabled} onValueChange={onValueChange} />
    </View>
  );
}

export function KVList({ rows }: { rows: readonly { label: string; value: React.ReactNode }[] }) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 6 }}>
      {rows.map(({ label, value }) => (
        <View key={label} accessible style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 4 }}>
          <Text style={{ maxWidth: '48%', ...fontStyle('700'), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>{label}</Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            {typeof value === 'string' ? (
              <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 24, color: theme.fg }}>{value}</Text>
            ) : value}
          </View>
        </View>
      ))}
    </View>
  );
}
