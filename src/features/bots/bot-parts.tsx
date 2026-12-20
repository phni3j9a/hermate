// Pieces shared by the Bot detail / edit / avatar / skills screens: a card row with a Lucide icon (ListRow only takes
// AppIcon names), the header's text action (hact / hactoff), a multi-line field, and the quiet action under a card.
import React from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { AppSwitch, PressableRow, SegmentedControl, Spinner, Tap } from '../../components';
import { FACES } from '../../components/faces';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotIcon, type BotIconName } from './bot-icons';
import type { ReasoningLevel } from '../../storage/prefs-store';
import { effortLabels, toHermesEffort } from '../chat/logic/api';
import { clampEffortToModel } from '../chat/logic/effort';

/** A face key other than `except` (ren-thinking is a state of ren, not a face). */
export function randomFace(except: string, pool: readonly string[] = Object.keys(FACES).filter((k) => k !== 'ren-thinking')) {
  const rest = pool.filter((k) => k !== except);
  return rest[Math.floor(Math.random() * rest.length)] ?? except;
}

/** row / navrow: icon 20 fg2, the label (and a one-line note under it), a value, then a chevron or a switch. */
export function CardRow({ icon, label, note, value, onPress, disabled, toggle, strong, accessibilityLabel, hint }: {
  icon?: BotIconName; label: string; note?: string; value?: string; onPress?: () => void; disabled?: boolean;
  /** The label at 500 (a name in a list). */
  strong?: boolean;
  toggle?: { value: boolean; onChange: (on: boolean) => void };
  /** Overrides the label read for the row's own action (the switch keeps `label`). */
  accessibilityLabel?: string;
  hint?: string;
}) {
  const { theme } = useTheme();
  const contents = (
    <>
      {icon ? <BotIcon name={icon} size={20} strokeWidth={2} color={theme.fg2} /> : null}
      <View style={{ flex: 1, minWidth: 0, paddingVertical: note ? 10 : 0, gap: 2 }}>
        <Text numberOfLines={note ? 1 : undefined} style={{ fontSize: 16, lineHeight: 22, ...fontStyle(strong ? '500' : '400'), color: theme.fg }}>{label}</Text>
        {note ? <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{note}</Text> : null}
      </View>
      {value ? <Text numberOfLines={1} style={{ flexShrink: 1, maxWidth: '50%', ...TABULAR_NUMS, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{value}</Text> : null}
    </>
  );
  const chevron = <BotIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />;
  // A row that both opens a screen and carries a switch: the label area is the button, the switch stays its own target
  // (a nested pressable would let a switch tap open the screen too).
  if (toggle && onPress) {
    return (
      <View style={{ minHeight: note ? 64 : 52, flexDirection: 'row', alignItems: 'center', opacity: disabled ? 0.5 : 1 }}>
        <PressableRow accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? (value ? `${label}、${value}` : label)}
          accessibilityHint={hint} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
          style={{ flex: 1, minHeight: note ? 64 : 52, paddingLeft: 16, paddingRight: 12,
            flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {contents}{chevron}
        </PressableRow>
        <View style={{ paddingRight: 12 }}>
          <AppSwitch label={label} value={toggle.value} onValueChange={toggle.onChange} disabled={disabled} />
        </View>
      </View>
    );
  }
  const body = (
    <>
      {contents}
      {toggle ? <AppSwitch label={label} value={toggle.value} onValueChange={toggle.onChange} /> : onPress || disabled ? chevron : null}
    </>
  );
  const style = { minHeight: note ? 64 : 52, paddingLeft: 16, paddingRight: toggle ? 12 : 16,
    flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.5 : 1 } as const;
  if (!onPress || disabled) {
    return <View accessible={!toggle} accessibilityState={disabled ? { disabled: true } : undefined}
      accessibilityLabel={toggle ? undefined : [label, note, value].filter(Boolean).join('、')} style={style}>{body}</View>;
  }
  return <PressableRow accessibilityLabel={accessibilityLabel ?? (value ? `${label}、${value}` : label)}
    accessibilityHint={hint} onPress={onPress} style={style}>{body}</PressableRow>;
}

/** 思考: the levels the Bot's model takes, one tap each (blank until the current one is known); 非対応 when it takes none. */
export function EffortRow({ model, allowed, value, onChange }: {
  model: string | null | undefined; allowed: readonly ReasoningLevel[]; value: ReasoningLevel | null; onChange: (level: ReasoningLevel) => void;
}) {
  const { theme } = useTheme();
  if (!allowed.length) return <CardRow icon="brain" label="思考" value="非対応" />;
  return (
    <View style={{ paddingLeft: 16, paddingRight: 12, paddingVertical: 12, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <BotIcon name="brain" size={20} strokeWidth={2} color={theme.fg2} />
        <Text style={{ fontSize: 16, lineHeight: 22, ...fontStyle(), color: theme.fg }}>思考</Text>
      </View>
      <SegmentedControl<ReasoningLevel | ''> label="思考" track="seg" stretch compact minWidth={0}
        value={value ? clampEffortToModel(value, allowed, model) : ''} onChange={(v) => v && onChange(v)}
        options={allowed.map((v) => ({ value: v, label: effortLabels[toHermesEffort(v)] }))} />
    </View>
  );
}

/** The header's text action: hact (inv) when it can act, hactoff (fill, fg2) when not; a spinner while it works. */
export function HeaderAction({ label, onPress, disabled, busy }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean }) {
  const { theme } = useTheme();
  const off = disabled || busy;
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress}
      style={{ height: 44, minWidth: 64, paddingHorizontal: 18, borderRadius: 22, boxShadow: disabled ? undefined : theme.elev,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      {/* the fill is remounted per state rather than recoloured (Fabric's rounded-background rule) */}
      <View key={disabled ? 'off' : 'on'} style={[StyleSheet.absoluteFill, { borderRadius: 22, backgroundColor: disabled ? theme.fill : theme.inv }]} />
      {busy ? <Spinner size={14} /> : null}
      <Text style={{ fontSize: 15, ...fontStyle('600'), color: disabled ? theme.fg2 : theme.invfg }}>{label}</Text>
    </Tap>
  );
}

/** lab + a multi-line field (field; height auto, 14 / 16 padding), with an optional mark at the label's right. */
export function AreaField({ label, aside, height, children, ...input }: Omit<TextInputProps, 'style'> & {
  label: string; aside?: string; height: number; children?: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <View style={{ paddingHorizontal: 4, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>{label}</Text>
        {aside ? <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{aside}</Text> : null}
      </View>
      <View style={{ paddingVertical: 14, paddingHorizontal: 16, borderRadius: 16, backgroundColor: theme.surface, boxShadow: theme.elev }}>
        <TextInput multiline accessibilityLabel={label} placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          textAlignVertical="top" style={{ height, padding: 0, ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg }} {...input} />
        {children}
      </View>
    </View>
  );
}

/** A 48 dp action without a background under a card; a red icon marks a destructive one. */
export function QuietAction({ icon, label, onPress, busy, disabled, danger }: {
  icon: BotIconName; label: string; onPress: () => void; busy?: boolean; disabled?: boolean; danger?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      style={{ alignSelf: 'center', height: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {busy ? <View style={{ width: 18, alignItems: 'center' }}><Spinner size={16} /></View>
        : <BotIcon name={icon} size={18} strokeWidth={2} color={danger ? theme.red : theme.fg} />}
      <Text style={{ fontSize: 15, ...fontStyle('600'), color: theme.fg }}>{label}</Text>
    </Tap>
  );
}
