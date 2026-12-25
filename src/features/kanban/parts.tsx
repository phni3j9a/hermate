// Pieces shared by the Kanban screens and sheets: labels, rows, chips, person rows,
// collapsible folds, the schedule field (preset chips + manual YYYY-MM-DD HH:mm),
// the priority stepper, the multiline brief field, the warning callout, stage badge
// and loading spinner.
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedStyle, useReducedMotion as useInitialReducedMotion, useSharedValue,
  withRepeat, withTiming,
} from 'react-native-reanimated';
import { AppIcon, AppSwitch, BotFace, hapticSelection, PressableRow, Spinner, Tap, type IconName } from '../../components';
import { useReducedMotion } from '../../components/motion';
import { useProfiles } from '../../hermes/client-context';
import type { KanbanWorkflow } from '../../hermes/kanban/types';
import { stageIcon, stageLabel } from '../../hermes/kanban/workflow';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useBot } from '../bots/use-bot';
import { Field, Note } from '../connectors/parts';
import {
  formatDateTimeInput, parseDateTimeInput, schedulePresets, stepPriority,
} from './kanban-logic';
import { kanbanProgressBeadLayout, kanbanPulseMotion } from './kanban-motion-logic';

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

/** Group label inside a sheet (mock h3: 15 / 700). Spacing comes from the parent stack. */
export function SectionTitle({ children, style }: { children: string; style?: StyleProp<TextStyle> }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header"
      style={[{ paddingHorizontal: 2, fontSize: 15, ...fontStyle('700'), lineHeight: 22, color: theme.fg }, style]}>
      {children}
    </Text>
  );
}

/** Up to twelve beads; the last one stays empty until every child has finished. Only a running task's
 *  current bead pulses (1.3 s cycle); reduced motion keeps that bead still at full opacity. */
export function ProgressBeads({ progress, color, running = false }: {
  progress: { done: number; total: number }; color: string; running?: boolean;
}) {
  const { theme } = useTheme();
  const { done, total } = progress;
  const layout = kanbanProgressBeadLayout(progress, running);
  if (!(layout.count > 0)) return null;
  return (
    <View accessible accessibilityLabel={`進捗 ${done}/${total}`} style={{ flexDirection: 'row', gap: 5 }}>
      {Array.from({ length: layout.count }, (_, i) => (
        <View key={i} style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: theme.fill, overflow: 'hidden' }}>
          {i < layout.filled ? <View style={{ width: '100%', height: '100%', backgroundColor: color }} /> : null}
          {i === layout.current ? <CurrentBeadFill color={color} /> : null}
        </View>
      ))}
    </View>
  );
}

function CurrentBeadFill({ color }: { color: string }) {
  const reduced = useReducedMotion(useInitialReducedMotion());
  const pulse = useSharedValue(1);
  const motion = kanbanPulseMotion(reduced);
  useEffect(() => {
    if (motion.stepMs <= 0) {
      pulse.value = motion.minOpacity;
      return;
    }
    pulse.value = withRepeat(
      withTiming(motion.minOpacity, { duration: motion.stepMs, easing: Easing.inOut(Easing.ease) }),
      motion.repeat,
      motion.reverse,
    );
    return () => cancelAnimation(pulse);
  }, [pulse, motion.stepMs, motion.minOpacity, motion.repeat, motion.reverse]);
  const animated = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const width = `${motion.fill * 100}%` as `${number}%`;
  return <Animated.View style={[{ width, height: '100%', backgroundColor: color }, animated]} />;
}

/** A section heading on a paper slab (mock .sh): 18 / 700 with an optional summary and mini action. */
export function SectionHeading({ title, summary, action, actionIcon, onAction, first, style }: {
  title: string; summary?: string; action?: string; actionIcon?: IconName; onAction?: () => void;
  first?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <View style={[{ marginTop: first ? 0 : 22, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}>
      <Text accessibilityRole="header" numberOfLines={2}
        style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg }}>
        {title}
      </Text>
      <View style={{ flex: 1 }} />
      {summary ? (
        <Text numberOfLines={1} style={{ flexShrink: 1, maxWidth: '45%', ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
          {summary}
        </Text>
      ) : null}
      {action && onAction ? (
        <Tap haptic="light" accessibilityLabel={action} accessibilityRole="button" onPress={onAction}
          style={{ minHeight: 44, paddingLeft: 10, paddingRight: 2, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {actionIcon ? <AppIcon name={actionIcon} size={16} strokeWidth={2.2} color={theme.fg2} /> : null}
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{action}</Text>
        </Tap>
      ) : null}
    </View>
  );
}

/** A 58 dp row on paper or in a sheet (mock .r): optional mark, title + note, value / accessory, chevron. */
export function PaperRow({
  title, subtitle, icon, leading, value, valueMono, right, onPress, disabled, danger, chevron, first,
  minHeight = 58, accessibilityLabel, style,
}: {
  title: string; subtitle?: string; icon?: IconName; leading?: React.ReactNode; value?: string; valueMono?: boolean;
  right?: React.ReactNode; onPress?: () => void; disabled?: boolean; danger?: boolean; chevron?: boolean; first?: boolean;
  minHeight?: number; accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const body = (
    <>
      {leading ?? (icon ? (
        <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name={icon} size={21} strokeWidth={2} color={danger ? theme.red : theme.fg2} />
        </View>
      ) : null)}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: danger ? theme.red : theme.fg }}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg2 }}>{subtitle}</Text>
        ) : null}
      </View>
      {right ?? (value !== undefined && value !== '' ? (
        <Text numberOfLines={2}
          style={{
            flexShrink: 1, maxWidth: '54%', textAlign: 'right', color: theme.fg2,
            ...(valueMono
              ? { ...fontStyle('500', true), fontSize: 13.5, lineHeight: 20 }
              : { ...fontStyle('400'), fontSize: 14, lineHeight: 20 }),
          }}>
          {value}
        </Text>
      ) : null)}
      {onPress && chevron !== false ? (
        <View style={{ opacity: 0.5 }}>
          <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
        </View>
      ) : null}
    </>
  );
  const rowStyle: StyleProp<ViewStyle> = [
    {
      minHeight, paddingVertical: 8, paddingHorizontal: 0, flexDirection: 'row', alignItems: 'center', gap: 12,
      borderTopWidth: first ? 0 : 1, borderTopColor: theme.line, opacity: disabled ? 0.48 : 1,
    },
    style,
  ];
  const label = accessibilityLabel ?? [title, subtitle, value].filter(Boolean).join('、');
  if (onPress && !disabled) {
    return <PressableRow accessibilityLabel={label} onPress={onPress} style={rowStyle}>{body}</PressableRow>;
  }
  if (onPress && disabled) {
    return (
      <View accessible accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: true }} style={rowStyle}>
        {body}
      </View>
    );
  }
  return (
    <View accessible={right === undefined && !leading} accessibilityLabel={right === undefined && !leading ? label : accessibilityLabel} style={rowStyle}>
      {body}
    </View>
  );
}

/** A switch row on paper or in a sheet (mock .r.sw). The switch keeps its own touch target and label. */
export function ToggleRow({
  title, subtitle, value, onValueChange, disabled, first, style, leading, busy,
}: {
  title: string; subtitle?: string; value: boolean; onValueChange: (next: boolean) => void;
  disabled?: boolean; first?: boolean; style?: StyleProp<ViewStyle>; leading?: React.ReactNode; busy?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={[{
      minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12,
      borderTopWidth: first ? 0 : 1, borderTopColor: theme.line,
    }, style]}>
      {leading}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{title}</Text>
        {subtitle ? (
          <Text style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg2 }}>{subtitle}</Text>
        ) : null}
      </View>
      {busy ? <Spinner size={14} /> : null}
      <AppSwitch label={title} value={value} onValueChange={onValueChange} disabled={disabled} />
    </View>
  );
}

/** A collapsible section (mock .fold). Children stay mounted while collapsed so drafts and in-flight work survive. */
export function FoldSection({ title, summary, first, defaultOpen = false, children }: {
  title: string; summary?: string; first?: boolean; defaultOpen?: boolean; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={{ marginTop: first ? 24 : 0, borderTopWidth: 1, borderTopColor: theme.line }}>
      <PressableRow haptic="selection" accessibilityRole="button"
        accessibilityLabel={[title, summary].filter(Boolean).join('、')} accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{title}</Text>
        {summary ? (
          <Text numberOfLines={1} style={{ flexShrink: 1, maxWidth: '48%', ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
            {summary}
          </Text>
        ) : null}
        <View style={{ opacity: 0.6 }}>
          <AppIcon name={open ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.4} color={theme.fg2} />
        </View>
      </PressableRow>
      <View
        pointerEvents={open ? 'auto' : 'none'}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        style={{ display: open ? 'flex' : 'none', paddingBottom: 18 }}>
        {children}
      </View>
    </View>
  );
}

/** A wash callout with a short line and an ink action pill (mock .notice). */
export function ActionBanner({ icon = 'info', text, actionLabel, onAction, actionBusy, tone = 'neutral', style }: {
  icon?: IconName; text: string; actionLabel?: string; onAction?: () => void; actionBusy?: boolean;
  tone?: 'neutral' | 'warn'; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const warn = tone === 'warn';
  const fg = warn ? theme.warnfg : theme.fg;
  const iconColor = warn ? theme.warnfg : theme.fg2;
  return (
    <View
      style={[{ minHeight: 52, paddingLeft: 14, paddingRight: actionLabel ? 6 : 14, paddingVertical: 8, borderRadius: 18,
        backgroundColor: warn ? theme.warnbg : theme.fill, flexDirection: 'row', alignItems: 'center', gap: 10 }, style]}>
      <View style={{ height: 20, justifyContent: 'center' }}>
        <AppIcon name={icon} size={18} strokeWidth={2.1} color={iconColor} />
      </View>
      <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: fg }}>{text}</Text>
      {actionLabel && onAction ? (
        <Tap disabled={actionBusy} accessibilityLabel={actionLabel} accessibilityState={{ disabled: !!actionBusy, busy: !!actionBusy }}
          onPress={onAction}
          style={{ minHeight: 40, paddingHorizontal: 15, borderRadius: 22, backgroundColor: theme.inv, flexDirection: 'row', alignItems: 'center', gap: 6, opacity: actionBusy ? 0.6 : 1 }}>
          {actionBusy ? <Spinner size={13} color={theme.invfg} /> : null}
          <Text style={{ ...fontStyle('700'), fontSize: 13.5, lineHeight: 20, color: theme.invfg }}>{actionLabel}</Text>
        </Tap>
      ) : null}
    </View>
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
      <View style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
        {on ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 18, backgroundColor: theme.inv }]} /> : null}
        {icon}
        <Text numberOfLines={1} style={{ fontSize: 14, ...fontStyle('700'), lineHeight: 20, color: on ? theme.invfg : theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

/** A selectable row (assignee picker, filter list) with the mock radio mark at the right. */
export function ChoiceRow({ title, subtitle, selected, onPress, leading, accessibilityLabel, first, disabled, style }: {
  title: string; subtitle?: string; selected: boolean; onPress: () => void; leading?: React.ReactNode;
  accessibilityLabel?: string; first?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: disabled ? true : undefined }}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}、${subtitle}` : title)} onPress={onPress}
      style={[{
        minHeight: 56, paddingHorizontal: 8, paddingVertical: 9, borderRadius: 14,
        borderTopWidth: first ? 0 : 1, borderTopColor: theme.line, opacity: disabled ? 0.48 : 1,
        flexDirection: 'row', alignItems: 'center', gap: 12,
      }, style]}>
      {leading}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 23, color: theme.fg }}>{title}</Text>
        {subtitle ? <Text numberOfLines={2} style={{ fontSize: 13, ...fontStyle('400'), lineHeight: 19, color: theme.fg2 }}>{subtitle}</Text> : null}
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no"
        style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: selected ? theme.inv : theme.fg2, alignItems: 'center', justifyContent: 'center' }}>
        {selected ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.inv }} /> : null}
      </View>
    </PressableRow>
  );
}

/** The amber advisory callout (warnbg / warnfg). */
export function WarnCallout({ title, children, style }: { title?: string; children: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityRole="summary" accessibilityLabel={title ? `${title}。${children}` : children}
      style={[{ borderRadius: 18, backgroundColor: theme.warnbg, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', gap: 10 }, style]}>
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

/** A stage glyph + label pill. */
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

/** Multiline description input matching a sheet's wash fields (radius 18, ink focus ring). */
export function BriefField({ value, onChangeText, label = '説明（任意）', placeholder, minHeight = 84, accessibilityLabel, editable = true }: {
  value: string; onChangeText: (v: string) => void; label?: string; placeholder?: string; minHeight?: number; accessibilityLabel?: string; editable?: boolean;
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ paddingHorizontal: 4, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      <View style={{
        minHeight, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 18, backgroundColor: theme.fill,
        opacity: editable ? 1 : 0.6,
        ...(focused && editable ? { boxShadow: `0 0 0 2.5px ${theme.fg}` } : null),
      }}>
        <TextInput multiline value={value} onChangeText={onChangeText} editable={editable}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          accessibilityLabel={accessibilityLabel ?? label}
          placeholder={placeholder} placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ minHeight: minHeight - 26, maxHeight: 200, padding: 0, ...fontStyle('400'), fontSize: 16, lineHeight: 24, color: theme.fg, textAlignVertical: 'top' }} />
      </View>
    </View>
  );
}

/** The schedule field: preset chips (1時間後 / 今夜 / 明日 / 来週月曜) + manual `YYYY-MM-DD HH:mm`. */
export function ScheduleInput({ value, onChangeText, error, nowMs, label = '日時' }: {
  value: string; onChangeText: (v: string) => void; error?: boolean; nowMs?: number; label?: string;
}) {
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

/** Integer priority stepper (default 0, higher = more urgent), mock .stepr2. */
export function PriorityStepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const { theme } = useTheme();
  const set = (next: number) => { hapticSelection(); onChange(stepPriority(next, 0)); };
  const button = {
    width: 56, height: 48, borderRadius: 24, backgroundColor: theme.surface,
    alignItems: 'center' as const, justifyContent: 'center' as const,
  };
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 29, backgroundColor: theme.fill, padding: 5 }}>
        <Tap accessibilityLabel="優先度を下げる" accessibilityState={{ disabled: value <= 0 }} disabled={value <= 0}
          onPress={() => set(stepPriority(value, -1))} style={[button, { opacity: value <= 0 ? 0.35 : 1 }]}>
          <Text style={{ fontSize: 24, lineHeight: 28, color: theme.fg }}>−</Text>
        </Tap>
        <Text style={{ flex: 1, textAlign: 'center', ...TABULAR_NUMS, ...fontStyle('800'), fontSize: 24, lineHeight: 30, color: theme.fg }}>{value}</Text>
        <Tap accessibilityLabel="優先度を上げる" onPress={() => set(stepPriority(value, 1))} style={button}>
          <AppIcon name="plus" size={22} strokeWidth={2.4} color={theme.fg} />
        </Tap>
      </View>
      <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
        数値が大きいほど優先されます（既定 0）
      </Text>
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
