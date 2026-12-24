import React, { useEffect, useRef } from 'react';
import { Animated, Easing, ScrollView, Text, View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Tap, useReducedMotion } from '../../components';
import { fontStyle, useTheme } from '../../theme';

/** The live dot breathes like the mock's hm-pulse (1.4 s). */
export function Pulse({ children }: { children: React.ReactNode }) {
  const reduced = useReducedMotion(), v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return void v.setValue(0);
    const ease = Easing.inOut(Easing.ease), loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, easing: ease, useNativeDriver: true, isInteraction: false }),
      Animated.timing(v, { toValue: 0, duration: 700, easing: ease, useNativeDriver: true, isInteraction: false })]));
    loop.start(); return () => loop.stop();
  }, [reduced, v]);
  return <Animated.View style={{ opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }) }] }}>{children}</Animated.View>;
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
  ['←', 'ArrowLeft', '左矢印'], ['↑', 'ArrowUp', '上矢印'], ['↓', 'ArrowDown', '下矢印'], ['→', 'ArrowRight', '右矢印'],
  ['⌫', 'Backspace', 'バックスペース'], ['Enter', 'Enter', 'エンター'],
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
