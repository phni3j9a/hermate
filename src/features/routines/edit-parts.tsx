// Pieces of RoutineNew's edit page (design/mock/js/daily.js:43-57): labelled mock fields, the large inline clock,
// the weekday chips, compact arbitrary-value aids, and the delivery targets in words.
import React, { useEffect, useState } from 'react';
import { Text, TextInput, View, type KeyboardTypeOptions, type StyleProp, type ViewStyle } from 'react-native';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import { PillRow, Tap, type PillOption } from '../../components';
import type { DeliveryTarget } from '../../hermes/routines/routines-api';
import { UNIT_WORD, WEEK, WEEK_ORDER, type Unit } from '../../hermes/routines/routine-format';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';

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

/** A mock `.fl` section label (14 / 700, ink). */
export function FormLabel({ children }: { children: string }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
      {children}
    </Text>
  );
}

/** A mock `.fi` field: 52 dp wash box with 18 dp corners, an ink focus ring, optional 3-line prompt box. */
export function EditField({ label, value, onChangeText, placeholder, mono, multiline, hint, accessibilityLabel, keyboardType, maxLength, disabled, autoCapitalize }: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; mono?: boolean; multiline?: boolean;
  hint?: string; accessibilityLabel?: string; keyboardType?: KeyboardTypeOptions; maxLength?: number; disabled?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const ring = focused ? `0 0 0 2.5px ${theme.inv}` : undefined;
  return (
    <View style={{ marginTop: 14 }}>
      <Text style={{ marginBottom: 6, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{label}</Text>
      <View
        style={{
          minHeight: multiline ? 96 : 52,
          maxHeight: multiline ? 192 : undefined,
          paddingHorizontal: 16,
          paddingVertical: multiline ? 13 : 12,
          borderRadius: 18,
          backgroundColor: theme.fill,
          boxShadow: ring,
          opacity: disabled ? 0.5 : 1,
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          editable={!disabled}
          multiline={multiline}
          accessibilityLabel={accessibilityLabel ?? label}
          placeholder={placeholder}
          placeholderTextColor={theme.fg2}
          keyboardType={keyboardType}
          maxLength={maxLength}
          autoCapitalize={autoCapitalize ?? (mono ? 'none' : 'sentences')}
          autoCorrect={mono ? false : undefined}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          style={{
            ...fontStyle('400', mono),
            fontSize: mono ? 15 : 16,
            lineHeight: multiline ? 26 : 24,
            minHeight: multiline ? 70 : 28,
            padding: 0,
            color: theme.fg,
            textAlignVertical: multiline ? 'top' : 'center',
          }}
        />
      </View>
      {hint ? <Text style={{ marginTop: 6, ...fontStyle(), fontSize: 14, lineHeight: 24, color: theme.fg2 }}>{hint}</Text> : null}
    </View>
  );
}

/** A compact auxiliary input under the schedule / zone / model pills (44 dp, 16 dp corners). */
export function SmallField({ value, onChangeText, placeholder, accessibilityLabel, keyboardType, maxLength, mono, disabled, onBlur, style }: {
  value: string; onChangeText: (v: string) => void; placeholder: string; accessibilityLabel: string;
  keyboardType?: KeyboardTypeOptions; maxLength?: number; mono?: boolean; disabled?: boolean; onBlur?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[{
        height: 44, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center',
        marginTop: 8, boxShadow: focused ? `0 0 0 2px ${theme.inv}` : undefined, opacity: disabled ? 0.5 : 1,
      }, style]}
    >
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); onBlur?.(); }}
        editable={!disabled}
        accessibilityLabel={accessibilityLabel}
        placeholder={placeholder}
        placeholderTextColor={theme.fg2}
        keyboardType={keyboardType}
        maxLength={maxLength}
        autoCapitalize="none"
        autoCorrect={false}
        cursorColor={theme.fg}
        selectionColor={theme.badge}
        style={{ flex: 1, height: 44, padding: 0, ...fontStyle('400', mono), fontSize: 14, color: theme.fg }}
      />
    </View>
  );
}

/** Keep the arbitrary-value editor out of the common path. */
export function SchedulePills({ label, options, value, onChange, onCustom, disabled, children }: {
  label: string; options: readonly PillOption[]; value: string; onChange: (value: string) => void;
  onCustom?: () => void; disabled?: boolean; children: React.ReactNode;
}) {
  const [custom, setCustom] = useState(false);
  return (
    <>
      <PillRow label={label} options={[...options, { value: 'custom', label: 'その他' }]}
        value={custom ? 'custom' : value} disabled={disabled}
        onChange={(next) => {
          setCustom(next === 'custom');
          if (next === 'custom') onCustom?.();
          else onChange(next);
        }} />
      {custom ? children : null}
    </>
  );
}

/** A compact numeric input for an arbitrary schedule value; keeps its own draft text while typing. */
export function NumberField({ value, onChangeValue, min, max, placeholder, accessibilityLabel, disabled, style }: {
  value: number | null; onChangeValue: (n: number) => void; min: number; max: number; placeholder: string;
  accessibilityLabel: string; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  useEffect(() => {
    setText(value === null ? '' : String(value));
  }, [value]);
  const commit = (raw: string) => {
    const digits = raw.replace(/[^0-9]/g, '');
    if (digits === '') { setText(''); return; }
    const n = Number(digits);
    if (n < min || n > max) return;
    setText(String(n));
    onChangeValue(n);
  };
  return (
    <SmallField
      value={text}
      onChangeText={commit}
      onBlur={() => setText(value === null ? '' : String(value))}
      placeholder={placeholder}
      accessibilityLabel={accessibilityLabel}
      keyboardType="number-pad"
      disabled={disabled}
      style={style}
    />
  );
}

/** An arbitrary interval / one-off: a number plus 分 / 時間 / 日 units. */
export function NumberUnitField({ value, onChangeValue, unit, onUnitChange, min, max, label, placeholder, disabled }: {
  value: number; onChangeValue: (n: number) => void; unit: Unit; onUnitChange: (u: Unit) => void;
  min: number; max: number; label: string; placeholder: string; disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
      <NumberField value={value} onChangeValue={onChangeValue} min={min} max={max} placeholder={placeholder}
        accessibilityLabel={label} disabled={disabled} style={{ flex: 1, marginTop: 0 }} />
      <View accessibilityRole="radiogroup" accessibilityLabel={`${label}の単位`} style={{ flexDirection: 'row', gap: 4 }}>
        {(['m', 'h', 'd'] as const).map((u) => {
          const on = u === unit;
          return (
            <Tap key={u} haptic="selection" accessibilityRole="radio" accessibilityLabel={`${UNIT_WORD[u]}単位`}
              accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={() => onUnitChange(u)}
              style={{ height: 44, paddingHorizontal: 12, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? theme.inv : theme.fill }}>
              <Text style={{ ...fontStyle('700'), fontSize: 14, color: on ? theme.invfg : theme.fg }}>{UNIT_WORD[u]}</Text>
            </Tap>
          );
        })}
      </View>
    </View>
  );
}

/** The mock's large inline clock: hour / minute stacks with ±1 hour and ±5 minute chevrons. */
export function InlineClock({ hour, minute, onHour, onMinute, disabled }: {
  hour: number; minute: number; onHour: (delta: number) => void; onMinute: (delta: number) => void; disabled?: boolean;
}) {
  const { theme } = useTheme();
  const step = (label: string, onPress: () => void, up: boolean) => (
    <Tap haptic="selection" accessibilityLabel={label} disabled={disabled} onPress={onPress}
      style={{ width: 88, height: 46, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
      {up ? <ChevronUp size={26} strokeWidth={2.3} color={theme.fg} /> : <ChevronDown size={26} strokeWidth={2.3} color={theme.fg} />}
    </Tap>
  );
  const digits = { ...TABULAR_NUMS, ...fontStyle('800'), fontSize: 58, lineHeight: 61, letterSpacing: -2.3, minWidth: 96, textAlign: 'center' as const, color: theme.fg };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 8 }}>
      <View style={{ alignItems: 'center' }}>
        {step('1時間後に', () => onHour(1), true)}
        <Text accessibilityLabel={`${hour}時`} style={digits}>{hour}</Text>
        {step('1時間前に', () => onHour(-1), false)}
      </View>
      <Text style={{ ...fontStyle('800'), fontSize: 44, lineHeight: 44, color: theme.fg }}>:</Text>
      <View style={{ alignItems: 'center' }}>
        {step('5分後に', () => onMinute(5), true)}
        <Text accessibilityLabel={`${minute}分`} style={digits}>{String(minute).padStart(2, '0')}</Text>
        {step('5分前に', () => onMinute(-5), false)}
      </View>
    </View>
  );
}

/** The mock's 7-day grid (Monday first; at least one day stays chosen). */
export function WeekdayRow({ days, onChange, disabled }: {
  days: readonly number[]; onChange: (days: number[]) => void; disabled?: boolean;
}) {
  const { theme } = useTheme();
  const toggle = (d: number) => {
    const on = days.includes(d);
    if (on) {
      if (days.length > 1) onChange(days.filter((x) => x !== d));
      return;
    }
    onChange([...days, d].sort((a, b) => a - b));
  };
  return (
    <View accessibilityRole="group" accessibilityLabel="曜日" style={{ flexDirection: 'row', gap: 5, marginTop: 8 }}>
      {WEEK_ORDER.map((d) => {
        const on = days.includes(d);
        return (
          <Tap key={d} haptic="selection" accessibilityRole="checkbox" accessibilityLabel={`${WEEK[d]}曜日`}
            accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={() => toggle(d)}
            style={{ flex: 1, minHeight: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? theme.inv : theme.fill }}>
            <Text style={{ ...fontStyle('800'), fontSize: 15, color: on ? theme.invfg : theme.fg }}>{WEEK[d]}</Text>
          </Tap>
        );
      })}
    </View>
  );
}

/** A muted mock `.note1` / `.hint` line under the form blocks. */
export function FormNote({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return <Text style={{ marginTop: 10, ...fontStyle(), fontSize: 14, lineHeight: 24, color: theme.fg2 }}>{children}</Text>;
}
