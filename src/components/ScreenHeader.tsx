// The floating header (STYLES header / circle / htitle / hspace): 44 dp controls on a backing that fades out,
// over the content that scrolls beneath it.
import React from 'react';
import { StyleSheet, Text, View, type AccessibilityState } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fontStyle, useTheme } from '../theme';
import { AppIcon, type IconName } from './AppIcon';
import { Tap } from './Tap';

/** Room a screen leaves above its content for the header (the mock's 62 px gap under the status bar). */
export const HEADER_GAP = 62;

export function useHeaderPad(gap = HEADER_GAP): number {
  return useSafeAreaInsets().top + gap;
}

export interface HeaderCircleButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** `inv`: the dark disc of a create action (circleinv). */
  variant?: 'surface' | 'inv';
  iconSize?: number;
  strokeWidth?: number;
  /** e.g. `{ expanded }` for a button that opens a menu. */
  accessibilityState?: AccessibilityState;
  accessible?: boolean;
  focusable?: boolean;
}

export function HeaderCircleButton({ icon, label, onPress, variant = 'surface', iconSize = 22, strokeWidth = 2, accessibilityState, accessible, focusable }: HeaderCircleButtonProps) {
  const { theme } = useTheme();
  const inv = variant === 'inv';
  return (
    <Tap
      accessibilityLabel={label}
      accessibilityState={accessibilityState}
      accessible={accessible}
      focusable={focusable}
      onPress={onPress}
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: inv ? theme.inv : theme.surface,
        boxShadow: theme.elev,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <AppIcon name={icon} size={iconSize} strokeWidth={strokeWidth} color={inv ? theme.invfg : theme.fg} />
    </Tap>
  );
}

/** The header's back button (arrow-left in a circle). */
export function HeaderBack({ onPress, label = '戻る' }: { onPress: () => void; label?: string }) {
  return <HeaderCircleButton icon="arrow-left" label={label} onPress={onPress} />;
}

export interface ScreenHeaderProps {
  title?: string;
  left?: React.ReactNode;
  /** A control in the middle of the row (the model pill); the title is drawn over the row instead. */
  center?: React.ReactNode;
  right?: React.ReactNode;
  /** The fade's height at the bottom (dp); the rest stays solid bg. Default: the bottom 18% fades. */
  fade?: number;
  /** An Agent's field in place of bg (agent-palette.ts), dissolving into the page. */
  tint?: { field: string; field0: string };
  /** Over a coloured stage (PeekPage): how much of the backing shows, 0 at the top of the page, 1 once content runs
   * beneath the header. The title follows it. Without it the backing is always there. */
  reveal?: SharedValue<number>;
}

export function ScreenHeader({ title, left, center, right, fade, tint, reveal }: ScreenHeaderProps) {
  const { theme } = useTheme();
  const top = useSafeAreaInsets().top;
  const backing = useAnimatedStyle(() => ({ opacity: reveal ? reveal.value : 1 }));
  const solid = fade == null ? '82%' : `${Math.max(0, (1 - fade / (top + 64)) * 100).toFixed(1)}%`;
  const space = <View style={{ width: 44, height: 44 }} />;
  // the title comes first so a screen reader reads it before the controls (it sits between them, 68 dp in)
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        zIndex: 3,
        top: 0,
        left: 0,
        right: 0,
        height: top + 64,
        paddingTop: top + 6,
        paddingHorizontal: 12,
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
      }}
    >
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { bottom: tint ? -28 : 0,
        backgroundImage: tint ? `linear-gradient(${tint.field} 45%, ${tint.field0})` : `linear-gradient(${theme.bg} ${solid}, ${theme.bg0})` }, backing]} />
      {title ? (
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 68, right: 68, top: top + 6, height: 44, justifyContent: 'center' }, backing]}>
          <Text accessibilityRole="header" numberOfLines={1}
            style={{ textAlign: 'center', ...fontStyle('600'), fontSize: 17, lineHeight: 24, color: theme.fg }}>
            {title}
          </Text>
        </Animated.View>
      ) : null}
      {left ?? space}
      {center}
      {right ?? space}
    </View>
  );
}
