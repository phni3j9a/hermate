// A horizontal row of filter pills, full bleed inside a paper slab (the mock's .pills.hs). The original children
// form stays for the existing screens; `options / value / onChange` draws the radio pills directly.
import React from 'react';
import { ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { fontStyle, useTheme } from '../theme';
import { Tap } from './Tap';

export interface PillOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface PillRowProps {
  /** The original form: caller-provided chips (Chip). */
  children?: React.ReactNode;
  /** The radio form: one pill per option, selected by `value`. */
  options?: readonly PillOption[];
  value?: string;
  onChange?: (value: string) => void;
  /** The group's name for TalkBack (also accepted as `accessibilityLabel`). */
  label?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

function Pill({ label, on, disabled, onPress }: { label: string; on: boolean; disabled?: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled: !!disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{ height: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}
    >
      <View style={{
        height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.fill, overflow: 'hidden',
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
      }}>
        {on ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: 22, backgroundColor: theme.inv }} /> : null}
        <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: on ? theme.invfg : theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

export function PillRow({
  children, options, value, onChange, label, accessibilityLabel, disabled, style,
}: PillRowProps) {
  const groupLabel = label ?? accessibilityLabel;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole={options || groupLabel ? 'radiogroup' : undefined}
      accessibilityLabel={groupLabel}
      style={[{ flexGrow: 0, marginHorizontal: -20 }, style]}
      contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: options ? 6 : 2, gap: 6, flexDirection: 'row', alignItems: 'center' }}
    >
      {options ? options.map((o) => {
        const off = !!disabled || !!o.disabled;
        return (
          <Pill key={o.value} label={o.label} on={o.value === value} disabled={off}
            onPress={() => { if (!off) onChange?.(o.value); }} />
        );
      }) : children}
    </ScrollView>
  );
}
