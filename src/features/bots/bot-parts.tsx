// Pieces shared by the Bot detail / edit / avatar / skills screens: a card row with a Lucide icon (ListRow only takes
// AppIcon names), the header's text action (hact / hactoff), a multi-line field, the thinking slider, notices and
// the quiet action under a card.
import React, { useRef, useState } from 'react';
import {
  StyleSheet, Text, TextInput, View,
  type LayoutChangeEvent, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { AppSwitch, PressableRow, SegmentedControl, Spinner, Tap, hapticSelection } from '../../components';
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

/** row / navrow: icon 20 fg2, the label (and a one-line note under it), a value, then a chevron or a switch.
 *  `paper` is the row inside a paper sheet (58 dp, hairline above all but the first, bold label, no side padding). */
export function CardRow({ icon, label, note, value, onPress, disabled, toggle, strong, accessibilityLabel, hint, paper, first, valueMono }: {
  icon?: BotIconName; label: string; note?: string; value?: string; onPress?: () => void; disabled?: boolean;
  /** The label at 500 (a name in a list). */
  strong?: boolean;
  toggle?: { value: boolean; onChange: (on: boolean) => void };
  /** Overrides the label read for the row's own action (the switch keeps `label`). */
  accessibilityLabel?: string;
  hint?: string;
  paper?: boolean;
  first?: boolean;
  valueMono?: boolean;
}) {
  const { theme } = useTheme();
  const contents = (
    <>
      {icon ? <BotIcon name={icon} size={paper ? 23 : 20} strokeWidth={2} color={theme.fg2} /> : null}
      <View style={{ flex: 1, minWidth: 0, paddingVertical: note ? (paper ? 0 : 10) : 0, gap: 2 }}>
        <Text numberOfLines={note ? 1 : undefined}
          style={{ fontSize: 16, lineHeight: paper ? 23 : 22, ...fontStyle(strong ? '500' : paper ? '700' : '400'), color: theme.fg }}>
          {label}
        </Text>
        {note ? <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: paper ? 14 : 13, lineHeight: paper ? 21 : 20, color: theme.fg2 }}>{note}</Text> : null}
      </View>
      {value ? (
        <Text numberOfLines={1}
          style={{ flexShrink: 1, maxWidth: paper ? '52%' : '50%', ...TABULAR_NUMS, ...fontStyle(valueMono ? '500' : '400', valueMono), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
          {value}
        </Text>
      ) : null}
    </>
  );
  const chevron = <BotIcon name="chevron-right" size={paper ? 18 : 16} strokeWidth={2.2} color={theme.fg2} />;
  const padLeft = paper ? 0 : 16;
  const padRight = paper ? 0 : toggle ? 12 : 16;
  const border = paper && !first ? { borderTopWidth: 1, borderTopColor: theme.line } : null;
  const rowHeight = paper ? 58 : note ? 64 : 52;
  // A row that both opens a screen and carries a switch: the label area is the button, the switch stays its own target
  // (a nested pressable would let a switch tap open the screen too).
  if (toggle && onPress) {
    return (
      <View style={[{ minHeight: rowHeight, flexDirection: 'row', alignItems: 'center', opacity: disabled ? 0.5 : 1 }, border]}>
        <PressableRow accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? (value ? `${label}、${value}` : label)}
          accessibilityHint={hint} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
          style={{ flex: 1, minHeight: rowHeight, paddingLeft: padLeft, paddingRight: paper ? 12 : 12,
            paddingVertical: paper ? 9 : 0, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {contents}{chevron}
        </PressableRow>
        <View style={{ paddingRight: paper ? 0 : 12 }}>
          <AppSwitch label={label} value={toggle.value} onValueChange={toggle.onChange} disabled={disabled} />
        </View>
      </View>
    );
  }
  const body = (
    <>
      {contents}
      {toggle ? <AppSwitch label={label} value={toggle.value} onValueChange={toggle.onChange} disabled={disabled} />
        : onPress || disabled ? chevron : null}
    </>
  );
  const style = [
    { minHeight: rowHeight, paddingLeft: padLeft, paddingRight: padRight, paddingVertical: paper ? 9 : 0,
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, opacity: disabled ? 0.5 : 1 },
    border,
  ];
  if (!onPress || disabled) {
    return <View accessible={!toggle} accessibilityState={disabled ? { disabled: true } : undefined}
      accessibilityLabel={toggle ? undefined : [label, note, value].filter(Boolean).join('、')} style={style}>{body}</View>;
  }
  return <PressableRow accessibilityLabel={accessibilityLabel ?? (value ? `${label}、${value}` : label)}
    accessibilityHint={hint} onPress={onPress} style={style}>{body}</PressableRow>;
}

/** 思考: the levels the Bot's model takes, one tap each (blank until the current one is known); 非対応 when it takes none. */
export function EffortRow({ model, allowed, value, onChange, paper }: {
  model: string | null | undefined; allowed: readonly ReasoningLevel[]; value: ReasoningLevel | null; onChange: (level: ReasoningLevel) => void; paper?: boolean;
}) {
  const { theme } = useTheme();
  if (!allowed.length) return <CardRow paper={paper} first icon="brain" label="思考" value="非対応" />;
  return (
    <View style={{ paddingLeft: paper ? 0 : 16, paddingRight: paper ? 0 : 12, paddingVertical: 12, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <BotIcon name="brain" size={paper ? 23 : 20} strokeWidth={2} color={theme.fg2} />
        <Text style={{ fontSize: 16, lineHeight: 22, ...fontStyle(paper ? '700' : '400'), color: theme.fg }}>思考</Text>
      </View>
      <SegmentedControl<ReasoningLevel | ''> label="思考" track="seg" stretch compact minWidth={0}
        value={value ? clampEffortToModel(value, allowed, model) : ''} onChange={(v) => v && onChange(v)}
        options={allowed.map((v) => ({ value: v, label: effortLabels[toHermesEffort(v)] }))} />
    </View>
  );
}

const EFFORT_TEXT: Record<ReasoningLevel, readonly [string, string]> = {
  off: ['オフ', '思考なし・即答'], minimal: ['最小', '軽め'], low: ['低', '軽め'], medium: ['中', '標準'],
  high: ['高', '深め'], xhigh: ['特高', '深め'], max: ['最大', '最も深い'], ultra: ['ウルトラ', '最も深い'],
};

/** The pause label for a depth (mock THINK). */
export function effortSummary(level: ReasoningLevel): readonly [string, string] {
  return EFFORT_TEXT[level];
}

/** 思考の深さ: the mock's 44 dp slider over the levels this model takes, committed on release.
 *  `onPreview` reports the level under the finger while dragging (and null on release/cancel) for live cues. */
export function EffortSlider({ model, allowed, value, onChange, onPreview, disabled }: {
  model: string | null | undefined; allowed: readonly ReasoningLevel[]; value: ReasoningLevel | null;
  onChange: (level: ReasoningLevel) => void; onPreview?: (level: ReasoningLevel | null) => void; disabled?: boolean;
}) {
  const { theme } = useTheme();
  const [trackW, setTrackW] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  if (!allowed.length) return <CardRow paper first icon="brain" label="思考の深さ" value="非対応" />;
  const current = value ? clampEffortToModel(value, allowed, model) : null;
  const index = current ? Math.max(0, allowed.indexOf(current)) : -1;
  const max = allowed.length - 1;
  const shown = drag ?? (index >= 0 ? index : 0);
  const level = allowed[shown] ?? allowed[0]!;
  const summary = current || drag !== null ? effortSummary(level) : null;
  const usable = Math.max(0, trackW - 32);
  const ratio = max > 0 ? shown / max : 0;
  const interactive = !disabled && max > 0 && current !== null;
  const indexAt = (x: number) => {
    if (max <= 0 || usable <= 0) return 0;
    return Math.max(0, Math.min(max, Math.round(((x - 16) / usable) * max)));
  };
  const commit = (next: number) => {
    const nextLevel = allowed[next];
    if (!nextLevel || nextLevel === current) return;
    hapticSelection();
    onChange(nextLevel);
  };
  const preview = (next: number | null) => {
    if (dragRef.current === next) return;
    dragRef.current = next;
    setDrag(next);
    onPreview?.(next == null ? null : allowed[next] ?? null);
  };
  const onLayout = (e: LayoutChangeEvent) => setTrackW(e.nativeEvent.layout.width);
  const onRelease = (e: { nativeEvent: { locationX: number } }) => {
    if (!interactive) return;
    const next = indexAt(e.nativeEvent.locationX);
    preview(null);
    commit(next);
  };
  return (
    <View style={{ marginTop: 2, marginBottom: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>思考の深さ</Text>
        <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 21, color: theme.fg2, textAlign: 'right' }}>
          {summary ? summary.join('・') : ''}
        </Text>
      </View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="思考の深さ"
        accessibilityState={{ disabled: !interactive }}
        accessibilityValue={current && summary ? { min: 0, max, now: shown, text: summary.join('・') } : undefined}
        accessibilityActions={[{ name: 'increment', label: '深くする' }, { name: 'decrement', label: '浅くする' }]}
        onAccessibilityAction={(e) => {
          if (!interactive) return;
          const name = e.nativeEvent.actionName;
          if (name === 'increment') commit(Math.min(max, index + 1));
          else if (name === 'decrement') commit(Math.max(0, index - 1));
        }}
        onLayout={onLayout}
        onStartShouldSetResponder={() => interactive}
        onMoveShouldSetResponder={() => interactive}
        onResponderGrant={(e) => { if (interactive) preview(indexAt(e.nativeEvent.locationX)); }}
        onResponderMove={(e) => { if (interactive) preview(indexAt(e.nativeEvent.locationX)); }}
        onResponderRelease={onRelease}
        onResponderTerminate={() => preview(null)}
        style={{ height: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}
      >
        <View pointerEvents="none" style={{ height: 14, borderRadius: 7, backgroundColor: theme.fill, overflow: 'hidden' }}>
          <View style={{ width: `${Math.min(100, ratio * 100)}%`, height: 14, borderRadius: 7, backgroundColor: theme.fg }} />
        </View>
        {current !== null ? (
          <View pointerEvents="none" style={{
            position: 'absolute', top: 6, width: 32, height: 32, borderRadius: 16, backgroundColor: theme.fg,
            borderWidth: 5, borderColor: theme.surface, boxShadow: '0 1px 5px rgba(0, 0, 0, 0.3)',
            left: 16 + ratio * usable - 16,
          }} />
        ) : null}
      </View>
    </View>
  );
}

/** h3 in a paper slab (18 / 700). `first` drops the top gap when it starts the sheet. */
export function PaperHeading({ children, first, style }: { children: string; first?: boolean; style?: StyleProp<TextStyle> }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header"
      style={[{ marginTop: first ? 0 : 22, marginBottom: 4, ...fontStyle('700'), fontSize: 18, lineHeight: 26, color: theme.fg }, style]}>
      {children}
    </Text>
  );
}

/** The mock's `.notice`: a wash pill with an icon, a line and an optional ink action. */
export function NoticeBar({ icon = 'info', text, tone, action, onAction, style }: {
  icon?: BotIconName; text: string; tone?: 'warn'; action?: string; onAction?: () => void; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="alert"
      style={[{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.fill }, style]}>
      <BotIcon name={icon} size={20} strokeWidth={2} color={tone === 'warn' ? theme.warn : theme.fg} />
      <Text style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg }}>{text}</Text>
      {action && onAction ? (
        <Tap accessibilityLabel={action} onPress={onAction}
          style={{ minHeight: 44, paddingHorizontal: 15, borderRadius: 22, backgroundColor: theme.inv, justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.invfg }}>{action}</Text>
        </Tap>
      ) : null}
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

/** lab + a multi-line field (field; height auto, 14 / 16 padding), with an optional mark at the label's right.
 *  `variant="paper"` is the mock's wash field on a paper sheet. */
export function AreaField({ label, aside, height, children, variant = 'card', mono, ...input }: Omit<TextInputProps, 'style'> & {
  label: string; aside?: string; height: number; children?: React.ReactNode;
  variant?: 'card' | 'paper'; mono?: boolean;
}) {
  const { theme } = useTheme();
  const paper = variant === 'paper';
  return (
    <View style={{ gap: 6 }}>
      <View style={{ paddingHorizontal: 4, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text style={paper
          ? { fontSize: 14, ...fontStyle('700'), lineHeight: 20, color: theme.fg }
          : { fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>{label}</Text>
        {aside ? <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{aside}</Text> : null}
      </View>
      <View style={{
        paddingVertical: paper ? 12 : 14, paddingHorizontal: 16, borderRadius: paper ? 18 : 16,
        backgroundColor: paper ? theme.fill : theme.surface, boxShadow: paper ? undefined : theme.elev,
      }}>
        <TextInput multiline accessibilityLabel={label} placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          textAlignVertical="top"
          style={{ height, padding: 0, ...(mono ? fontStyle('400', true) : fontStyle()), fontSize: 15, lineHeight: 24, color: theme.fg }}
          {...input} />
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
