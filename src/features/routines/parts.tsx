// Pieces the routine screens share: a Bot's display name, a result mark, the schedule chip, the sheets'
// label / value lines, the instruction / output box, the code chip, the alert line and the full-width sheet buttons.
import React from 'react';
import { ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { FieldNote, Spinner, Tap } from '../../components';
import { useProfiles } from '../../hermes/client-context';
import { nextWhen, type LastResult } from '../../hermes/routines/routine-format';
import type { Routine } from '../../hermes/routines/routines-api';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Icon, type FeatureIconName } from './icons';

/** A profile's display name (falls back to the profile name, then `Agent`). */
export function useBotName() {
  const profiles = useProfiles();
  return (name?: string | null) => {
    const p = profiles.find((x) => x.name === name);
    return p?.display_name || p?.name || name || 'Agent';
  };
}

/** 次回 明日 7:00 / 一時停止中 / nothing (no next run, or done). */
export function nextText(job: Routine): string {
  if (!job.enabled && job.state !== 'completed') return '一時停止中';
  return job.enabled && job.nextRunAt ? `次回 ${nextWhen(job.nextRunAt)}` : '';
}

export function ResultMark({ kind, size }: { kind: LastResult; size: number }) {
  const { theme } = useTheme();
  if (kind === 'running') return <Spinner size={size - 2} />;
  const [name, stroke, color] = ({
    ok: ['check', 2.8, theme.green],
    error: ['x', 2.8, theme.red],
    half: ['triangle-alert', 2.2, theme.yellow],
    none: ['minus', 2.6, theme.fg2],
  } as const)[kind];
  return <Icon name={name} size={size} strokeWidth={stroke} color={color} />;
}

/** chip2 with calendar-clock: 毎日 7:00. */
export function ScheduleChip({ label }: { label: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexShrink: 0, height: 26, paddingLeft: 8, paddingRight: 10, borderRadius: 13, backgroundColor: theme.fill2, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Icon name="calendar-clock" size={14} strokeWidth={2.2} color={theme.fg2} />
      <Text numberOfLines={1} style={{ ...TABULAR_NUMS, fontSize: 13, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>{label}</Text>
    </View>
  );
}

/** A raw schedule string; `onCard` on a sheet (fill2 / fg2), else on the page (fill / fg). */
export function Code({ children, onCard }: { children: string; onCard?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexShrink: 1, paddingHorizontal: 7, paddingVertical: onCard ? 2 : 1, borderRadius: 7, backgroundColor: onCard ? theme.fill2 : theme.fill }}>
      <Text numberOfLines={1} style={{ ...fontStyle('400', true), fontSize: 12.5, lineHeight: 18, color: onCard ? theme.fg2 : theme.fg }}>{children}</Text>
    </View>
  );
}

/** A 40 dp label / value line of a sheet's dl (no hairlines, unlike KeyValue). */
export function Line({ label, children }: { label: string; children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View accessible style={{ height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>{label}</Text>
      {typeof children === 'string' ? (
        <Text numberOfLines={1} style={{ flexShrink: 1, ...TABULAR_NUMS, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg }}>{children}</Text>
      ) : children}
    </View>
  );
}

/** The fill2 box of an instruction or an output; scrolls inside when long. */
export function TextBox({ children, maxHeight = 180 }: { children: React.ReactNode; maxHeight?: number }) {
  const { theme } = useTheme();
  return (
    <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={{ flexGrow: 0, marginTop: 6, maxHeight, borderRadius: 16, backgroundColor: theme.fill2 }}
      contentContainerStyle={{ paddingVertical: 12, paddingHorizontal: 14 }}>
      {typeof children === 'string' ? <Text selectable style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg }}>{children}</Text> : children}
    </ScrollView>
  );
}

export function AlertLine({ children }: { children: string }) {
  const { theme } = useTheme();
  return <FieldNote alert icon={<Icon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />}>{children}</FieldNote>;
}

/** The mock's secondary / red_t pill at full width, with any icon (history, trash-2); `busy` shows a spinner and disables it. */
export function WideButton({ label, icon, danger, busy, onPress, style }: {
  label: string; icon: FeatureIconName; danger?: boolean; busy?: boolean; onPress: () => void; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={onPress}
      style={[{ height: 48, borderRadius: 24, backgroundColor: danger ? theme.red_t : theme.fill2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }, style]}>
      {busy ? <Spinner size={16} /> : <Icon name={icon} size={17} strokeWidth={2.2} color={danger ? theme.red : theme.fg} />}
      <Text style={{ fontSize: 15, ...fontStyle('600'), color: busy ? theme.fg2 : theme.fg }}>{label}</Text>
    </Tap>
  );
}

/** A run-now / stop result above the list: red when it went wrong, else a plain note. */
export function NoticeLine({ notice }: { notice: { text: string; alert: boolean } }) {
  const { theme } = useTheme();
  return notice.alert ? <AlertLine>{notice.text}</AlertLine>
    : <FieldNote icon={<Icon name="info" size={15} strokeWidth={2.2} color={theme.fg2} />}>{notice.text}</FieldNote>;
}

/** A centred spinner TalkBack can name. */
export function Loading() {
  return (
    <View accessible accessibilityLabel="読み込んでいます" style={{ flex: 1, minHeight: 120, alignItems: 'center', justifyContent: 'center' }}>
      <Spinner size={24} />
    </View>
  );
}

/** A compact pill action on a routine card / sheet (48 dp target, 44 dp pill). */
export function ActionPill({ label, onPress, primary, disabled, icon, accessibilityLabel, style }: {
  label: string; onPress: () => void; primary?: boolean; disabled?: boolean; icon?: FeatureIconName;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const fg = primary ? theme.invfg : theme.fg;
  return (
    <Tap accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={[{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: primary ? theme.inv : theme.fill2,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: disabled ? 0.5 : 1 }, style]}>
      {icon ? <Icon name={icon} size={16} strokeWidth={2.2} color={fg} /> : null}
      <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: fg }}>{label}</Text>
    </Tap>
  );
}

/** A section heading inside a sheet (13 / 20, fg2). */
export function SheetSection({ children, style }: { children: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={[{ marginTop: 14, paddingHorizontal: 4, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }, style]}>
      {children}
    </Text>
  );
}
