import React, { useEffect, useRef } from 'react';
import { Animated, Easing, ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Spinner, Tap, useReducedMotion } from '../../components';
import { fontStyle, useTheme } from '../../theme';

/** The live dot breathes like the mock's hm-pulse (1.4 s). */
export function Pulse({ children }: { children: React.ReactNode }) {
  const reduced = useReducedMotion(), v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return void v.setValue(0);
    const ease = Easing.inOut(Easing.ease), loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, easing: ease, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 700, easing: ease, useNativeDriver: true })]));
    loop.start(); return () => loop.stop();
  }, [reduced, v]);
  return <Animated.View style={{ opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }) }] }}>{children}</Animated.View>;
}

/** The bottom bar's 52 dp pills: primary (inv; fill with fg2 words while it cannot act) and secondary (fill2), with an 18 dp icon. */
export function BarButton({ label, icon: Icon, primary, disabled, busy, onPress, style }: { label: string; icon?: LucideIcon; primary?: boolean; disabled?: boolean; busy?: boolean; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  const fg = !primary ? theme.fg : disabled ? theme.fg2 : theme.invfg;
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled || busy} onPress={onPress}
    style={[{ flex: 1, height: 52, borderRadius: 26, backgroundColor: !primary ? theme.fill2 : disabled ? theme.fill : theme.inv, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: primary ? 8 : 6 }, style]}>
    {busy ? <Spinner size={18} color={fg} /> : Icon ? <Icon size={18} strokeWidth={2.2} color={fg} /> : null}
    <Text numberOfLines={1} style={{ fontSize: primary ? 16 : 15, ...fontStyle('600'), color: fg }}>{label}</Text>
  </Tap>;
}

export function Tool({ icon: Icon, label, onPress, disabled }: { icon: LucideIcon; label: string; onPress: () => void; disabled?: boolean }) {
  const { theme } = useTheme();
  return <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
    <Icon size={20} color={disabled ? theme.fg2 : theme.fg} />
  </Tap>;
}

const keys = [
  ['Esc', 'Escape', 'エスケープ'], ['Tab', 'Tab', 'タブ'], ['Ctrl', 'ctrl', 'コントロール'], ['Alt', 'alt', 'オルト'],
  ['↑', 'ArrowUp', '上矢印'], ['↓', 'ArrowDown', '下矢印'], ['←', 'ArrowLeft', '左矢印'], ['→', 'ArrowRight', '右矢印'],
  ['BS', 'Backspace', 'バックスペース'], ['Enter', 'Enter', 'エンター'],
] as const;

export interface DisplayKeysProps {
  mods: { ctrl: boolean; alt: boolean };
  sendKey: (key: string) => void;
  toggleModifier: (name: 'ctrl' | 'alt') => void;
}
/** The full-screen modifier / special-key row (host positions it above the keyboard). */
export function DisplayKeys({ viewer }: { viewer: DisplayKeysProps }) {
  const { theme } = useTheme();
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 4, paddingHorizontal: 8 }}>
    {keys.map(([text, key, description]) => {
      const mod = key === 'ctrl' || key === 'alt' ? key : null, held = mod && viewer.mods[mod];
      return <Tap key={key} haptic="selection" accessibilityLabel={description} accessibilityState={mod ? { selected: !!held } : undefined} onPress={() => {
        if (mod) viewer.toggleModifier(mod); else viewer.sendKey(key);
      }} style={{ height: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: held ? theme.inv : theme.fill2 }}>
        <Text style={{ ...fontStyle('500', true), color: held ? theme.invfg : theme.fg }}>{text}</Text>
      </Tap>;
    })}
  </ScrollView>;
}
