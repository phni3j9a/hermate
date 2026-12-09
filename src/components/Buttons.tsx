// Buttons from STYLES: primary (52 dp main action), secondary / danger (48 dp dialog pills), pillhit + pill / pill2
// (a small action in a row), and the quiet text action under a card (接続先を確認, サインアウト).
import React from 'react';
import { ActivityIndicator, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
import { Tap } from './Tap';

interface BaseProps {
  label: string;
  onPress: () => void;
  icon?: IconName;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export interface PrimaryButtonProps extends BaseProps {
  /** Shows a spinner and blocks presses (signing in). */
  busy?: boolean;
  /** `quiet`: fill background with fg text (Offline やめる). */
  tone?: 'default' | 'quiet';
}

export function PrimaryButton({ label, onPress, icon, disabled, busy, tone = 'default', accessibilityLabel, style }: PrimaryButtonProps) {
  const { theme } = useTheme();
  const off = disabled || busy;
  const quiet = tone === 'quiet';
  const fg = disabled ? theme.fg2 : quiet ? theme.fg : theme.invfg;
  return (
    <Tap
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={[
        {
          height: 52,
          borderRadius: 26,
          backgroundColor: disabled || quiet ? theme.fill : theme.inv,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <AppIcon name={icon} size={18} strokeWidth={2.2} color={fg} /> : null}
      <Text style={{ fontSize: 16, fontWeight: '600', color: fg }}>{label}</Text>
    </Tap>
  );
}

function DialogButton({ label, onPress, icon, iconColor, background, disabled, accessibilityLabel, style }: BaseProps & { iconColor: string; background: string }) {
  const { theme } = useTheme();
  return (
    <Tap
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        {
          flex: 1,
          height: 48,
          borderRadius: 24,
          backgroundColor: background,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          opacity: disabled ? 0.6 : 1,
        },
        style,
      ]}
    >
      {icon ? <AppIcon name={icon} size={17} strokeWidth={2.2} color={iconColor} /> : null}
      <Text style={{ fontSize: 15, fontWeight: '600', color: theme.fg, textAlign: 'center' }}>{label}</Text>
    </Tap>
  );
}

export function SecondaryButton(props: BaseProps) {
  const { theme } = useTheme();
  return <DialogButton {...props} background={theme.fill2} iconColor={theme.fg} />;
}

/** A destructive action: red_t pill with a red icon; the words stay fg (colour carries the meaning). */
export function DangerButton(props: BaseProps) {
  const { theme } = useTheme();
  return <DialogButton {...props} background={theme.red_t} iconColor={theme.red} />;
}

export interface PillButtonProps extends BaseProps {
  /** On a card: pill2 (fill2). */
  onCard?: boolean;
  /** Replaces the icon (e.g. a spinner while checking). */
  leading?: React.ReactNode;
}

export function PillButton({ label, onPress, icon, disabled, onCard, leading, accessibilityLabel, style }: PillButtonProps) {
  const { theme } = useTheme();
  return (
    <Tap
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[{ height: 44, justifyContent: 'center' }, style]}
    >
      <View
        style={{
          height: 36,
          paddingHorizontal: 14,
          borderRadius: 18,
          backgroundColor: onCard ? theme.fill2 : theme.fill,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
        }}
      >
        {leading ?? (icon ? <AppIcon name={icon} size={15} strokeWidth={2.2} /> : null)}
        <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', color: theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

export interface TextButtonProps extends BaseProps {
  /** A red icon marks a destructive action (サインアウト). */
  danger?: boolean;
}

/** A 48 dp action without a background, centred under a card. */
export function TextButton({ label, onPress, icon, danger, disabled, accessibilityLabel, style }: TextButtonProps) {
  const { theme } = useTheme();
  return (
    <Tap
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[{ alignSelf: 'center', height: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}
    >
      {icon ? <AppIcon name={icon} size={18} strokeWidth={2} color={danger ? theme.red : theme.fg} /> : null}
      <Text style={{ fontSize: 15, fontWeight: '600', color: theme.fg }}>{label}</Text>
    </Tap>
  );
}
