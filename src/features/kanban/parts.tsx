// Pieces shared by the Kanban screens and sheets: labels, chips, person rows, the
// schedule field (preset chips + manual YYYY-MM-DD HH:mm), the priority stepper,
// the multiline brief field, the warning callout, stage badge and loading spinner.
import React from 'react';
import { StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { AppIcon, BotFace, hapticSelection, PressableRow, Spinner, Tap } from '../../components';
import { useProfiles } from '../../hermes/client-context';
import type { KanbanWorkflow } from '../../hermes/kanban/types';
import { stageIcon, stageLabel } from '../../hermes/kanban/workflow';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useBot } from '../bots/use-bot';
import { Field, Note } from '../connectors/parts';
import {
  formatDateTimeInput, parseDateTimeInput, schedulePresets, stepPriority,
} from './kanban-logic';

/** A profile's display name (falls back to the profile name, then `未割当` when empty). */
export function useAgentName() {
  const profiles = useProfiles();
  return (name?: string | null) => {
    if (!name) return '未割当';
    const row = profiles.find((p) => p.name === name);
    return row?.display_name || row?.name || name;
  };
}

/** Kanban supplies profile names, not the saved look. Keep these small marks local (no photo RPC). */
export function AssigneeFace({ name, size }: { name: string; size: number }) {
  const { face, meta } = useBot(name);
  return <BotFace name={face} size={size} color={meta.color} outline={meta.outline} />;
}

export function PersonLabel({ name, size = 18, textStyle, unassigned = '未割当', style }: {
  name?: string | null; size?: number; textStyle?: StyleProp<TextStyle>; unassigned?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  if (!name) {
    return <Text numberOfLines={1} style={[{ fontSize: 12.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }, textStyle]}>{unassigned}</Text>;
  }
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 }, style]}>
      <AssigneeFace name={name} size={size} />
      <Text numberOfLines={1} style={[{ flexShrink: 1, fontSize: 12.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }, textStyle]}>
        {nameOf(name)}
      </Text>
    </View>
  );
}

/** Section label inside the board / sheets (matches RoutineNew's lab). */
export function SectionTitle({ children, style }: { children: string; style?: StyleProp<TextStyle> }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header"
      style={[{ paddingHorizontal: 4, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }, style]}>
      {children}
    </Text>
  );
}

/** A 44 dp touch-target chip (inv layer when chosen); `icon` is a small leading glyph or mark. */
export function OptionChip({ label, on, onPress, icon, accessibilityLabel, role = 'radio', style }: {
  label: string; on: boolean; onPress: () => void; icon?: React.ReactNode;
  accessibilityLabel?: string; role?: 'radio' | 'button'; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <Tap haptic="selection" accessibilityRole={role} accessibilityState={role === 'button' ? { selected: on } : { checked: on }}
      accessibilityLabel={accessibilityLabel ?? label} onPress={onPress} style={[{ height: 44, justifyContent: 'center' }, style]}>
      <View style={{ height: 34, paddingHorizontal: 12, borderRadius: 17, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
        {on ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 17, backgroundColor: theme.inv }]} /> : null}
        {icon}
        <Text numberOfLines={1} style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 18, color: on ? theme.invfg : theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

/** A selectable row (assignee picker, filter list). */
export function ChoiceRow({ title, subtitle, selected, onPress, leading, accessibilityLabel, style }: {
  title: string; subtitle?: string; selected: boolean; onPress: () => void; leading?: React.ReactNode;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: selected }}
      accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}、${subtitle}` : title)} onPress={onPress}
      style={[{ minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }, style]}>
      {leading}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>{title}</Text>
        {subtitle ? <Text numberOfLines={2} style={{ fontSize: 12.5, ...fontStyle('400'), lineHeight: 18, color: theme.fg2 }}>{subtitle}</Text> : null}
      </View>
      {selected ? <AppIcon name="check" size={18} strokeWidth={2.4} color={theme.fg} /> : null}
    </PressableRow>
  );
}

/** The amber advisory callout (warnbg / warnfg). */
export function WarnCallout({ title, children, style }: { title?: string; children: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityRole="summary" accessibilityLabel={title ? `${title}。${children}` : children}
      style={[{ borderRadius: 16, backgroundColor: theme.warnbg, paddingVertical: 10, paddingHorizontal: 12, flexDirection: 'row', gap: 8 }, style]}>
      <View style={{ height: 20, justifyContent: 'center' }}>
        <AppIcon name="triangle-alert" size={16} strokeWidth={2.2} color={theme.warnfg} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        {title ? <Text style={{ ...fontStyle('600'), fontSize: 13.5, lineHeight: 20, color: theme.warnfg }}>{title}</Text> : null}
        <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.warnfg }}>{children}</Text>
      </View>
    </View>
  );
}

/** A stage glyph + label pill (matches the routine ScheduleChip). */
export function StageChip({ stage, workflow }: { stage: string; workflow?: KanbanWorkflow }) {
  const { theme } = useTheme();
  const glyph = stageIcon(stage, workflow);
  return (
    <View style={{ alignSelf: 'flex-start', height: 26, paddingLeft: glyph ? 8 : 10, paddingRight: 10, borderRadius: 13, backgroundColor: theme.fill2, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {glyph ? <Text style={{ fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{glyph}</Text> : null}
      <Text style={{ fontSize: 12.5, ...fontStyle('600'), lineHeight: 18, color: theme.fg }}>{stageLabel(stage, workflow)}</Text>
    </View>
  );
}

/** Multiline description input matching a sheet's flat fields (fill2, radius 16). */
export function BriefField({ value, onChangeText, label = '説明（任意）', placeholder, minHeight = 84, accessibilityLabel, editable = true }: {
  value: string; onChangeText: (v: string) => void; label?: string; placeholder?: string; minHeight?: number; accessibilityLabel?: string; editable?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ paddingHorizontal: 4, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      <View style={{ minHeight, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, backgroundColor: theme.fill2, opacity: editable ? 1 : 0.6 }}>
        <TextInput multiline value={value} onChangeText={onChangeText} editable={editable} accessibilityLabel={accessibilityLabel ?? label}
          placeholder={placeholder} placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ minHeight: minHeight - 20, maxHeight: 200, padding: 0, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg, textAlignVertical: 'top' }} />
      </View>
    </View>
  );
}

/** The schedule field: preset chips (1時間後 / 今夜 / 明日 / 来週月曜) + manual `YYYY-MM-DD HH:mm`. */
export function ScheduleInput({ value, onChangeText, error, nowMs, label = '日時' }: {
  value: string; onChangeText: (v: string) => void; error?: boolean; nowMs?: number; label?: string;
}) {
  const { theme } = useTheme();
  const presets = schedulePresets(nowMs ?? Date.now());
  const parsed = parseDateTimeInput(value);
  const formatted = parsed === null ? '' : formatDateTimeInput(parsed);
  return (
    <View style={{ gap: 8 }}>
      <SectionTitle>予定日時</SectionTitle>
      <View accessibilityRole="radiogroup" accessibilityLabel="予定日時の候補" style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 2 }}>
        {presets.map((p) => (
          <OptionChip key={p.id} label={p.label} on={formatted !== '' && formatted === formatDateTimeInput(p.at)}
            accessibilityLabel={`${p.label}、${formatDateTimeInput(p.at)}`}
            onPress={() => onChangeText(formatDateTimeInput(p.at))} />
        ))}
      </View>
      <Field flat label={label} value={value} onChangeText={onChangeText} placeholder="2026-10-14 09:30"
        error={error} autoCapitalize="none" autoCorrect={false} />
      <Note icon="clock">{'YYYY-MM-DD HH:mm の形式で入力してください。\nこの端末の時刻で、未来の日時を指定します。'}</Note>
    </View>
  );
}

/** Integer priority stepper (default 0, higher = more urgent). */
export function PriorityStepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const { theme } = useTheme();
  const circle = { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center' as const, justifyContent: 'center' as const };
  const set = (next: number) => { hapticSelection(); onChange(stepPriority(next, 0)); };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>優先度</Text>
        <Text style={{ ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>数値が大きいほど優先されます（既定 0）</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Tap accessibilityLabel="優先度を下げる" accessibilityState={{ disabled: value <= 0 }} disabled={value <= 0}
          onPress={() => set(stepPriority(value, -1))} style={[{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: value <= 0 ? 0.4 : 1 }]}>
          <View style={circle}><Text style={{ fontSize: 22, lineHeight: 24, color: theme.fg }}>−</Text></View>
        </Tap>
        <Text style={{ minWidth: 36, textAlign: 'center', ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 17, lineHeight: 24, color: theme.fg }}>{value}</Text>
        <Tap accessibilityLabel="優先度を上げる" onPress={() => set(stepPriority(value, 1))} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <View style={circle}><AppIcon name="plus" size={18} strokeWidth={2.2} color={theme.fg} /></View>
        </Tap>
      </View>
    </View>
  );
}

/** A centred spinner TalkBack can name. */
export function KanbanLoading({ label = '読み込んでいます' }: { label?: string }) {
  return (
    <View accessible accessibilityLabel={label} style={{ flex: 1, minHeight: 120, alignItems: 'center', justifyContent: 'center' }}>
      <Spinner size={24} />
    </View>
  );
}
