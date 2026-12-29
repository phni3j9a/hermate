// The shared routine rows, confirmation dialog and form controls.
import React, { useMemo, useRef, useState } from 'react';
import { Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { FieldNote, PressableRow, Spinner, Tap } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import { useProfiles } from '../../hermes/client-context';
import type { ProfileRow } from '../../hermes/transport/client';
import { deliverLabel, nextWhen, type RunStatus } from '../../hermes/routines/routine-format';
import type { Routine } from '../../hermes/routines/routines-api';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Icon, type FeatureIconName } from './icons';

/** A profile's display name (falls back to the profile name, then `Agent`). */
export function useBotName() {
  const profiles = useProfiles();
  return useMemo(() => {
    const names = new Map(profiles.map((p) => [p.name, displayName(p)]));
    return (name?: string | null) => name ? names.get(name) ?? name : 'エージェント';
  }, [profiles]);
}

/** The profile row for a face (the profile list, else a bare name). */
export function useProfileRow() {
  const profiles = useProfiles();
  return (name?: string | null): ProfileRow | undefined => {
    if (!name) return undefined;
    return profiles.find((p) => p.name === name) ?? { name, path: '' };
  };
}

/** 次回 明日 7:00 / 一時停止中 / nothing (no next run, or done). */
export function nextText(job: Routine): string {
  if (!job.enabled && job.state !== 'completed') return '一時停止中';
  return job.enabled && job.nextRunAt ? `次回 ${nextWhen(job.nextRunAt)}` : '';
}

/** The mock history dot (.rdot): good green, bad red square, half an open red ring, running the agent-coloured bead. */
export function RunDot({ kind, size = 14 }: { kind: RunStatus; size?: number }) {
  const { theme } = useTheme();
  if (kind === 'error') {
    return <View importantForAccessibility="no" style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: theme.red }} />;
  }
  if (kind === 'half') {
    return <View importantForAccessibility="no" style={{ width: size, height: size, borderRadius: size / 2, borderWidth: Math.max(2, size * 0.25), borderColor: theme.red }} />;
  }
  if (kind === 'running') {
    return <View importantForAccessibility="no" style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.blue, borderWidth: 2, borderColor: theme.fg }} />;
  }
  return <View importantForAccessibility="no" style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.green }} />;
}

/** The mock page's section heading (.sh): 18 / 700, at least 44 dp tall, 20 dp above. */
export function PageSection({ children, right, style }: {
  children: string; right?: React.ReactNode; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <View style={[{ marginTop: 20, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, style]}>
      <Text accessibilityRole="header" style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg }}>{children}</Text>
      {typeof right === 'string'
        ? <Text numberOfLines={1} style={{ flexShrink: 1, ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{right}</Text>
        : right}
    </View>
  );
}

/** The mock .note1 under a section. */
export function PageNote({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  const { theme } = useTheme();
  return <Text style={[{ marginTop: 10, ...fontStyle('400'), fontSize: 14, lineHeight: 24, color: theme.fg2 }, style]}>{children}</Text>;
}

/** A flat paper row (mock .r): 58 dp, a hairline above all but the first, optional face / dot, value and chevron. */
export function PaperRow({ title, subtitle, leading, right, onPress, disabled, danger, first, chevron, accessibilityLabel, style }: {
  title: string; subtitle?: string; leading?: React.ReactNode; right?: React.ReactNode;
  onPress?: () => void; disabled?: boolean; danger?: boolean; first?: boolean; chevron?: boolean;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const body = (
    <>
      {leading !== undefined ? <View style={{ flexShrink: 0, minWidth: 24, alignItems: 'center', justifyContent: 'center' }}>{leading}</View> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: danger ? theme.red : theme.fg }}>{title}</Text>
        {subtitle ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{subtitle}</Text> : null}
      </View>
      {right !== undefined ? (
        typeof right === 'string' ? (
          <Text numberOfLines={2} style={{ flexShrink: 1, maxWidth: '52%', textAlign: 'right', ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{right}</Text>
        ) : right
      ) : null}
      {onPress && !disabled && chevron !== false ? <Icon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} /> : null}
    </>
  );
  const rowStyle: StyleProp<ViewStyle> = [
    {
      minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
      borderTopWidth: first ? 0 : 1, borderTopColor: theme.line, opacity: disabled ? 0.48 : 1,
    },
    style,
  ];
  const label = accessibilityLabel ?? [title, subtitle].filter(Boolean).join('、');
  if (onPress && !disabled) {
    return <PressableRow accessibilityLabel={label} onPress={onPress} style={rowStyle}>{body}</PressableRow>;
  }
  return <View accessible={!!label} accessibilityLabel={label} accessibilityState={disabled ? { disabled: true } : undefined} style={rowStyle}>{body}</View>;
}

/** A label / value line of the mock's kv list: bold soft label on the left, a wrapping value on the right. */
export function Line({ label, children, style }: { label: string; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View accessible style={[{ paddingVertical: 5, minHeight: 36, flexDirection: 'row', alignItems: 'flex-start', gap: 16 }, style]}>
      <Text style={{ flexShrink: 0, ...fontStyle('700'), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>{label}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        {typeof children === 'string' ? (
          <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 15, lineHeight: 24, color: theme.fg }}>{children}</Text>
        ) : children}
      </View>
    </View>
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

/** A compact pill action on a routine card (48 dp target, 48 dp pill, like #tdCard .obtn). */
export function ActionPill({ label, onPress, disabled, accessibilityLabel }: {
  label: string; onPress: () => void; disabled?: boolean; accessibilityLabel: string;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={{ height: 48, paddingHorizontal: 15, borderRadius: 24, backgroundColor: theme.fill,
        alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
      <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{label}</Text>
    </Tap>
  );
}

/** A collapsible paper section (mock .folds > .fold.big): 58 dp header with a chevron and a 18 dp padded body. */
export function DetailFold({ title, defaultOpen = false, children }: {
  title: string; defaultOpen?: boolean; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
      <PressableRow haptic="selection" accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{title}</Text>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.4} color={theme.fg2} />
      </PressableRow>
      {open ? <View style={{ paddingTop: 2, paddingBottom: 18 }}>{children}</View> : null}
    </View>
  );
}

type Action = 'run' | 'stop' | 'delete';
type Confirmation = { kind: Action; target: Routine };

// Freeze the target the person saw. Consume the request before any async work — the closing
// dialog stays mounted for its exit animation, and triggerRoutine checks this exact enabled flag.
export function useRoutineConfirmation() {
  const [request, setRequest] = useState<Confirmation | null>(null);
  const pending = useRef<Confirmation | null>(null);
  const ask = (kind: Action, target: Routine) => {
    pending.current = { kind, target };
    setRequest(pending.current);
  };
  const take = (kind?: Action) => {
    if (!request || request !== pending.current || (kind && request.kind !== kind)) return;
    pending.current = null;
    setRequest(null);
    return request.target;
  };
  return { ask, take, request };
}

export function runNowBody(job: Routine, nameOf: (name?: string | null) => string): string {
  const to = deliverLabel(job.deliver, nameOf(job.bot ?? job.profile), nameOf);
  const plan = job.enabled
    ? `「${job.title}」を今すぐ 1 回実行します。\n次回の予定は変わりません。`
    : `「${job.title}」の一時停止を解除して、今すぐ実行します。\nこのあとも予定どおり実行されます。`;
  return `${plan}\n結果は${to}に届きます。`;
}
