// Pieces of RoutineNew's edit mode: a labelled one-line input row, a check row, and the delivery targets in words.
import React from 'react';
import { Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import { AppIcon, PressableRow } from '../../components';
import type { DeliveryTarget } from '../../hermes/routines/routines-api';
import { fontStyle, useTheme } from '../../theme';

/** The parts of a `deliver` / `failure_deliver` value; `local` (history only) is no target of its own. */
export const deliverParts = (v: string | null | undefined) =>
  (v ?? '').split(',').map((p) => p.trim()).filter((p) => p && p !== 'local');

/** コハルのチャット / 受信トレイ / Telegram / Telegram（-100123） / the value as written. */
export function partLabel(part: string, bot: string, nameOf: (profile: string) => string, targets: readonly DeliveryTarget[]): string {
  if (part === 'bot-chat') return `${bot}のチャット`;
  if (part.startsWith('bot-chat:')) return `${nameOf(part.slice('bot-chat:'.length))}のチャット`;
  if (part === 'inbox') return '受信トレイ';
  const exact = targets.find((t) => t.id === part);
  if (exact) return exact.name;
  const platform = targets.find((t) => part.startsWith(`${t.id}:`));
  return platform ? `${platform.name}（${part.slice(platform.id.length + 1)}）` : part;
}

/** A 52 dp row: label on the left, a right-aligned input (the 詳細 schedule, a zone, a model). */
export function InputRow({ label, value, onChangeText, placeholder, mono, keyboardType, a11y }: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder: string; mono?: boolean; keyboardType?: KeyboardTypeOptions;
  a11y?: string;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
      <TextInput value={value} onChangeText={onChangeText} accessibilityLabel={a11y ?? label} keyboardType={keyboardType}
        placeholder={placeholder} placeholderTextColor={theme.fg2} autoCapitalize="none" autoCorrect={false}
        cursorColor={theme.fg} selectionColor={theme.badge}
        style={{ flex: 1, height: 52, padding: 0, textAlign: 'right', ...fontStyle('400', mono), fontSize: mono ? 14 : 15, color: theme.fg }} />
    </View>
  );
}

/** A check row of the delivery list; `disabled` greys it out (a platform without a home channel). */
export function CheckRow({ title, note, on, disabled, onPress }: {
  title: string; note: string; on: boolean; disabled?: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow haptic="selection" accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled }} accessibilityLabel={`${title}、${note}`}
      disabled={disabled} onPress={onPress}
      style={{ minHeight: 64, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ width: 22, height: 22, borderRadius: 7, borderWidth: 2, borderColor: on ? theme.inv : theme.fg2, backgroundColor: on ? theme.inv : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {on ? <AppIcon name="check" size={14} strokeWidth={3} color={theme.invfg} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>{title}</Text>
        <Text style={{ ...fontStyle(), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>{note}</Text>
      </View>
    </PressableRow>
  );
}
