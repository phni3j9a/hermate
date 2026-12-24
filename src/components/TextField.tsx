// A labelled input (lab + field): a 52 dp wash row with 18 dp corners, an ink focus ring and a warning-red error ring.
import React, { useState } from 'react';
import { Text, TextInput, View, type TextInputProps } from 'react-native';
import { fontStyle, useTheme } from '../theme';

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: boolean;
  /** A control or mark at the right end (the password eye, a check). */
  right?: React.ReactNode;
  /** Lines under the field (status, alert). */
  children?: React.ReactNode;
  fontSize?: number;
  ref?: React.Ref<React.ComponentRef<typeof TextInput>>;
}

export function TextField({ label, error, right, children, fontSize = 16, ref, onFocus, onBlur, ...input }: TextFieldProps) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const ring = error ? `0 0 0 2px ${theme.warn}` : focused ? `0 0 0 2.5px ${theme.inv}` : undefined;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ paddingHorizontal: 4, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      <View
        style={{
          height: 52,
          paddingLeft: 16,
          paddingRight: right ? 4 : 16,
          borderRadius: 18,
          backgroundColor: theme.fill,
          boxShadow: ring,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={theme.fg2}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={{ flex: 1, height: 52, padding: 0, ...fontStyle('400'), fontSize, color: theme.fg }}
          {...input}
        />
        {right}
      </View>
      {children}
    </View>
  );
}

/** A short line under a field; `alert` marks an error (red icon, announced). */
export function FieldNote({ children, alert, icon }: { children: string; alert?: boolean; icon?: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View
      accessible
      accessibilityRole={alert ? 'alert' : 'text'}
      accessibilityLiveRegion={alert ? 'assertive' : 'polite'}
      style={{ paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 6 }}
    >
      {icon}
      <Text style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: alert ? theme.warn : theme.fg2 }}>{children}</Text>
    </View>
  );
}
