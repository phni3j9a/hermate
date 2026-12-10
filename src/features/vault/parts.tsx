// Pieces shared by D-Vault / D-VaultItem / D-Managers / D-Providers / D-ApiKeys: the extra Lucide marks, the secret
// field (masked, with the eye), the amber test-mode banner and a bottom sheet that rides over the keyboard.
import React, { useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LucideIcon } from 'lucide-react-native';
import AppWindow from 'lucide-react-native/icons/app-window';
import Cpu from 'lucide-react-native/icons/cpu';
import CreditCard from 'lucide-react-native/icons/credit-card';
import Globe from 'lucide-react-native/icons/globe';
import LockOpen from 'lucide-react-native/icons/lock-open';
import MapPin from 'lucide-react-native/icons/map-pin';
import { Tap, useKeyboardHeight, usePresence } from '../../components';
import { useTheme } from '../../theme';
import { Icon as ConnectorIcon, type ConnectorIconName } from '../connectors/icons';
import { Field } from '../connectors/parts';

const MORE = {
  'app-window': AppWindow, cpu: Cpu, 'credit-card': CreditCard, globe: Globe, 'lock-open': LockOpen, 'map-pin': MapPin,
} satisfies Record<string, LucideIcon>;

export type VaultIconName = ConnectorIconName | keyof typeof MORE;

export function VaultIcon({ name, size = 24, strokeWidth = 2, color }: { name: VaultIconName; size?: number; strokeWidth?: number; color?: string }) {
  const { theme } = useTheme();
  if (!(name in MORE)) return <ConnectorIcon name={name as ConnectorIconName} size={size} strokeWidth={strokeWidth} color={color} />;
  const Mark = MORE[name as keyof typeof MORE];
  return <Mark size={size} strokeWidth={strokeWidth} color={color ?? theme.fg} />;
}

/**
 * A secret input (password, card code, API key): masked until the eye is pressed, never autocorrected, autofilled or
 * remembered by the keyboard. The value lives only in the caller's state; clear it on submit and on unmount.
 */
export function SecretField({ label, value, onChangeText, placeholder, flat, mono, error, onSubmitEditing, autoFocus, numeric, children }: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; flat?: boolean; mono?: boolean;
  error?: boolean; onSubmitEditing?: () => void; autoFocus?: boolean; numeric?: boolean; children?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const [shown, setShown] = useState(false);
  return (
    <Field flat={flat} mono={mono} label={label} value={value} onChangeText={onChangeText} placeholder={placeholder} error={error}
      secureTextEntry={!shown} autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no"
      spellCheck={false} textContentType="none" keyboardType={numeric ? 'number-pad' : shown ? 'visible-password' : 'default'} autoFocus={autoFocus}
      contextMenuHidden={!shown} onSubmitEditing={onSubmitEditing}
      right={
        <Tap accessibilityLabel={shown ? `${label}を隠す` : `${label}を表示`} accessibilityState={{ selected: shown }}
          onPress={() => setShown((v) => !v)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <VaultIcon name={shown ? 'eye-off' : 'eye'} size={20} strokeWidth={2} color={theme.fg2} />
        </Tap>
      }>
      {children}
    </Field>
  );
}

/** The amber test-mode notice (warnbg / warnfg): what is shown and why some writes are held back. */
export function TestModeBanner({ title, children, style }: { title: string; children: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityRole="summary" accessibilityLabel={`${title}。${children}`}
      style={[{ borderRadius: 18, backgroundColor: theme.warnbg, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', gap: 10 }, style]}>
      <View style={{ height: 20, justifyContent: 'center' }}>
        <VaultIcon name="flask-conical" size={16} strokeWidth={2.2} color={theme.warnfg} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 13.5, fontWeight: '600', lineHeight: 20, color: theme.warnfg }}>{title}</Text>
        <Text style={{ fontSize: 13, lineHeight: 20, color: theme.warnfg }}>{children}</Text>
      </View>
    </View>
  );
}

/**
 * The bottom sheet (shade + sheet + grab + sheethead) of the mock, lifted above the keyboard so its field stays in view.
 * Closes on the shade, the back button and its × button.
 */
export function KeyboardSheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const { theme } = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const keyboard = useKeyboardHeight();
  const { mounted, progress } = usePresence(visible, 200);
  if (!mounted) return null;
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
      </Animated.View>
      <Animated.View accessibilityViewIsModal
        style={{
          position: 'absolute', left: 0, right: 0, bottom: keyboard, paddingTop: 10, paddingHorizontal: 16,
          paddingBottom: 20 + (keyboard ? 0 : bottom), borderTopLeftRadius: 28, borderTopRightRadius: 28,
          backgroundColor: theme.surface, boxShadow: theme.elev2, opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
        }}>
        <View style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: theme.fill2 }} />
        <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text accessibilityRole="header" numberOfLines={2}
            style={{ flex: 1, paddingLeft: 4, fontSize: 18, fontWeight: '600', lineHeight: 26, color: theme.fg }}>{title}</Text>
          <Tap accessibilityLabel="閉じる" onPress={onClose}
            style={{ width: 44, height: 44, marginRight: -6, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
              <VaultIcon name="x" size={17} strokeWidth={2.4} />
            </View>
          </Tap>
        </View>
        {children}
      </Animated.View>
    </Modal>
  );
}
