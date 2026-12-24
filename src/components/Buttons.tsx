// Buttons from the three materials: primary (ink, 52 dp main action), secondary / danger (48 dp dialog pills), pillhit + pill / pill2
// (a small action in a row), the quiet text action under a card (接続先を確認, サインアウト), and the copy pill that
// turns into a check.
import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { fontStyle, useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
import { SPRING_SNAPPY, hapticSuccess, useSpringPresence } from './motion';
import { Spinner } from './Spinner';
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
      {busy ? <Spinner size={18} color={fg} /> : icon ? <AppIcon name={icon} size={18} strokeWidth={2.2} color={fg} /> : null}
      <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: fg }}>{label}</Text>
    </Tap>
  );
}

function DialogButton({ label, onPress, icon, foreground, background, disabled, accessibilityLabel, style }: BaseProps & { foreground: string; background: string }) {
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
      {icon ? <AppIcon name={icon} size={17} strokeWidth={2.2} color={foreground} /> : null}
      <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 20, color: foreground, textAlign: 'center' }}>{label}</Text>
    </Tap>
  );
}

export function SecondaryButton(props: BaseProps) {
  const { theme } = useTheme();
  return <DialogButton {...props} background={theme.fill2} foreground={theme.fg} />;
}

/** A destructive action: a solid warning-red pill with invfg words and icon (mock .ibtn.danger). */
export function DangerButton(props: BaseProps) {
  const { theme } = useTheme();
  return <DialogButton {...props} background={theme.warn} foreground={theme.invfg} />;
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
        <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

export interface TextButtonProps extends BaseProps {
  /** A red icon marks a destructive action (サインアウト). */
  danger?: boolean;
}

/** A 48 dp action without a background, centred under a card; `danger` uses the warning colour. */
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
      {icon ? <AppIcon name={icon} size={18} strokeWidth={2} color={danger ? theme.warn : theme.fg} /> : null}
      <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 20, color: danger ? theme.warn : theme.fg }}>{label}</Text>
    </Tap>
  );
}

export interface CopyButtonProps {
  /** The text, or a function that makes it at the moment of the press. */
  value: string | (() => string);
  label?: string;
  copiedLabel?: string;
  /** On a card: pill2 (fill2). */
  onCard?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/** A pill (PillButton) that copies `value`; its copy icon turns into a green check and the words into `copiedLabel`
 * for 1.6 s. */
export function CopyButton({ value, label = 'コピー', copiedLabel = 'コピー済み', onCard, accessibilityLabel, style }: CopyButtonProps) {
  const { theme } = useTheme();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const done = useSharedValue(0);
  useEffect(() => {
    done.value = withSpring(copied ? 1 : 0, SPRING_SNAPPY);
  }, [copied, done]);
  const leave = useAnimatedStyle(() => ({ opacity: 1 - done.value, transform: [{ scale: 1 - 0.5 * done.value }] }));
  const enter = useAnimatedStyle(() => ({ opacity: done.value, transform: [{ scale: 0.5 + 0.5 * done.value }] }));
  const copy = async () => {
    try {
      await Clipboard.setStringAsync(typeof value === 'function' ? value() : value);
    } catch {
      return; // nothing was copied, so nothing to confirm
    }
    hapticSuccess();
    AccessibilityInfo.announceForAccessibility(copiedLabel);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  };
  const mark = (
    <View style={{ width: 15, height: 15 }}>
      <Animated.View style={[StyleSheet.absoluteFill, leave]}>
        <AppIcon name="copy" size={15} strokeWidth={2.2} />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, enter]}>
        <AppIcon name="check" size={15} strokeWidth={2.6} color={theme.green} />
      </Animated.View>
    </View>
  );
  return (
    <PillButton label={copied ? copiedLabel : label} leading={mark} onCard={onCard} style={style}
      accessibilityLabel={copied ? copiedLabel : (accessibilityLabel ?? label)} onPress={() => void copy()} />
  );
}

export interface CopyFeedbackProps {
  /** Shown while true (springs in, fades out). */
  copied: boolean;
  label?: string;
}

/** A green check and words that pop in beside a row after it copied something. */
export function CopyFeedback({ copied, label = 'コピー済み' }: CopyFeedbackProps) {
  const { theme } = useTheme();
  const { mounted, progress } = useSpringPresence(copied, SPRING_SNAPPY);
  useEffect(() => {
    if (copied) AccessibilityInfo.announceForAccessibility(label);
  }, [copied]); // announce the change, not a new label
  const pop = useAnimatedStyle(() => ({
    opacity: Math.min(progress.value, 1),
    transform: [{ scale: 0.6 + 0.4 * progress.value }],
  }));
  if (!mounted) return null;
  return (
    <Animated.View style={[{ flexDirection: 'row', alignItems: 'center', gap: 4 }, pop]}>
      <AppIcon name="check" size={15} strokeWidth={2.6} color={theme.green} />
      <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{label}</Text>
    </Animated.View>
  );
}
