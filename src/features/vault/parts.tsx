// Pieces shared by D-Vault / D-VaultItem / D-Managers / D-Providers / D-ApiKeys: the extra Lucide marks, the secret
// field (masked, with the eye), the amber test-mode banner, a bottom sheet that rides over the keyboard and the
// destructive step a sheet confirms in place.
import React, { useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import Reanimated, { FadeIn, LinearTransition, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LucideIcon } from 'lucide-react-native';
import AppWindow from 'lucide-react-native/icons/app-window';
import Cpu from 'lucide-react-native/icons/cpu';
import CreditCard from 'lucide-react-native/icons/credit-card';
import Globe from 'lucide-react-native/icons/globe';
import LockOpen from 'lucide-react-native/icons/lock-open';
import MapPin from 'lucide-react-native/icons/map-pin';
import {
  DangerButton, SecondaryButton, SPRING_SHEET, Tap, hapticWarning, useKeyboardHeight, usePresence, type IconName,
} from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { Icon as ConnectorIcon, type ConnectorIconName } from '../connectors/icons';
import { Field } from '../connectors/parts';
import { useLockCovered } from '../lock/lock-store';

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
export function SecretField({ label, value, onChangeText, placeholder, flat, mono, left, error, onSubmitEditing, autoFocus, numeric, children }: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; flat?: boolean; mono?: boolean; left?: React.ReactNode;
  error?: boolean; onSubmitEditing?: TextInputProps['onSubmitEditing']; autoFocus?: boolean; numeric?: boolean; children?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const [shown, setShown] = useState(false);
  return (
    <Field flat={flat} mono={mono} left={left} label={label} value={value} onChangeText={onChangeText} placeholder={placeholder} error={error}
      secureTextEntry={!shown} autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no"
      spellCheck={false} textContentType="none" keyboardType={numeric ? 'number-pad' : shown ? 'visible-password' : 'default'} autoFocus={autoFocus}
      onSubmitEditing={onSubmitEditing}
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
        <Text style={{ ...fontStyle('700'), fontSize: 13.5, lineHeight: 20, color: theme.warnfg }}>{title}</Text>
        <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.warnfg }}>{children}</Text>
      </View>
    </View>
  );
}

// the sheet's height follows its content (a confirm step, an error line, the keyboard) on the sheet spring
const RESIZE = LinearTransition.springify().damping(SPRING_SHEET.damping!).stiffness(SPRING_SHEET.stiffness!)
  .mass(SPRING_SHEET.mass!).reduceMotion(ReduceMotion.System);

/**
 * The bottom sheet (shade + sheet + grab + sheethead) of the mock, lifted above the keyboard so its field stays in view.
 * Closes on the shade, the back button and its × button. `icon` goes before the title (a brand tile).
 */
export function KeyboardSheet({ visible, onClose, title, titleMono, icon, children }: {
  visible: boolean; onClose: () => void; title: string; titleMono?: boolean; icon?: React.ReactNode; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const keyboard = useKeyboardHeight();
  const hidden = useLockCovered();
  const { mounted, progress } = usePresence(visible, 200);
  if (!mounted) return null;
  return (
    <Modal transparent visible={!hidden} animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
      </Animated.View>
      {/* a full-screen column, so the sheet's top moves (and springs) when its height changes */}
      <Animated.View pointerEvents="box-none"
        style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', paddingBottom: keyboard, opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }] }]}>
        <Reanimated.View accessibilityViewIsModal layout={RESIZE}
          style={{
            paddingTop: 10, paddingHorizontal: 16, paddingBottom: 20 + (keyboard ? 0 : bottom), borderTopLeftRadius: 28,
            borderTopRightRadius: 28, backgroundColor: theme.surface, boxShadow: theme.elev2,
          }}>
          <View style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: theme.fill2 }} />
          <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {icon}
            <Text accessibilityRole="header" numberOfLines={2}
              style={{ flex: 1, paddingLeft: icon ? 2 : 4, ...fontStyle('700', titleMono), fontSize: 18, lineHeight: 26, color: theme.fg }}>{title}</Text>
            <Tap accessibilityLabel="閉じる" onPress={onClose}
              style={{ width: 44, height: 44, marginRight: -6, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                <VaultIcon name="x" size={17} strokeWidth={2.4} />
              </View>
            </Tap>
          </View>
          {children}
        </Reanimated.View>
      </Animated.View>
    </Modal>
  );
}

/**
 * A destructive step confirmed inside its sheet (D-Providers / D-ApiKeys): while `sure`, the sheet's action row
 * (`children`) gives way to what will happen and やめる / the act; either side fades in as the sheet resizes.
 */
export function SheetConfirm({ sure, body, label, icon, onCancel, onConfirm, children }: {
  sure: boolean; body: string; label: string; icon: IconName; onCancel: () => void; onConfirm: () => void; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const fade = FadeIn.duration(160).reduceMotion(ReduceMotion.System);
  if (!sure) return <Reanimated.View key="rest" entering={fade}>{children}</Reanimated.View>;
  return (
    <Reanimated.View key="sure" entering={fade}>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={{ marginTop: 8, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{body}</Text>
      <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="キャンセル" onPress={onCancel} />
        <DangerButton label={label} icon={icon} onPress={() => { hapticWarning(); onConfirm(); }} />
      </View>
    </Reanimated.View>
  );
}
