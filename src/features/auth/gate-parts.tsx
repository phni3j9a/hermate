// Shared building blocks for the gate screens (#240 Phase 7): paper-slab fields/notices/rows, copy actions,
// the three bouncing loading dots, and the shared Skia world host with the gate cast.
import * as Clipboard from 'expo-clipboard';
import { PaintStyle, Skia, type NonUniformRRect, type SkCanvas, type SkPaint } from '@shopify/react-native-skia';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, Animated, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import {
  AppIcon, PressableRow, PrimaryButton, Tap, hapticSuccess, useReducedMotion, type IconName,
} from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { GATE_CAST, type AgentWorld, type ReadyScene, type WorldScene } from '../agent-world';
import { useAgentWorld } from '../agent-world/react';
import { drawText, measureText } from '../memory/starmap/skia-text';
import { gateGood, readyNameLabel, type ReadyNameLabel, type WelcomePcBox } from './gate-logic';

export type GateScene = WorldScene & {
  enter?: (world: AgentWorld) => void;
  leave?: (world: AgentWorld) => void;
};

/** Keep the shared world on the gate cast and activate `scene` while the screen is focused. */
export function useGateWorldScene(scene: GateScene, active: boolean): AgentWorld {
  const { world, syncMates, invalidate } = useAgentWorld();
  useLayoutEffect(() => {
    if (!active) return;
    syncMates(GATE_CAST);
    scene.enter?.(world);
    invalidate();
    return () => { scene.leave?.(world); };
  }, [active, scene, world, syncMates, invalidate]);
  return world;
}

export interface GateFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  mono?: boolean;
  right?: React.ReactNode;
  children?: React.ReactNode;
  inputRef?: React.Ref<React.ComponentRef<typeof TextInput>>;
  fieldRef?: React.Ref<React.ComponentRef<typeof View>>;
}

/** The mock's .fld1/.fi: label 14/700 over a wash 18 dp field with an ink focus ring; grows with font scale. */
export function GateField({
  label, mono, right, children, inputRef, fieldRef, onFocus, onBlur, ...input
}: GateFieldProps) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{label}</Text>
      <View ref={fieldRef} collapsable={false}
        style={{
          minHeight: 52, paddingLeft: 16, paddingRight: right ? 4 : 16, borderRadius: 18,
          backgroundColor: theme.fill, boxShadow: focused ? `0 0 0 2.5px ${theme.fg}` : undefined,
          flexDirection: 'row', alignItems: 'center', gap: 8,
        }}>
        <TextInput
          ref={inputRef}
          accessibilityLabel={label}
          placeholderTextColor={theme.fg2}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          style={{
            flex: 1, minWidth: 0, minHeight: 52, paddingVertical: 12, paddingHorizontal: 0,
            ...fontStyle('400', mono), fontSize: mono ? 15 : 16, lineHeight: 24, color: theme.fg,
          }}
          {...input}
        />
        {right}
      </View>
      {children}
    </View>
  );
}

/** The mock's .notice: a wash row with a warning mark and fg words. */
export function GateNotice({ text, tone = 'warn', alert = false, style }: {
  text: string; tone?: 'warn' | 'error'; alert?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const isAlert = alert || tone === 'error';
  return (
    <View accessibilityRole={isAlert ? 'alert' : 'summary'} accessibilityLiveRegion={isAlert ? 'polite' : 'none'}
      style={[styles.notice, { backgroundColor: theme.fill }, style]}>
      <AppIcon name={tone === 'error' ? 'circle-alert' : 'triangle-alert'} size={20} strokeWidth={2.1} color={theme.warn} />
      <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: tone === 'error' ? theme.warn : theme.fg }}>{text}</Text>
    </View>
  );
}

/** Mock .loading: three hopping ink dots + label; static under reduced motion. */
export function GateLoading({ label, style }: { label: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const values = useRef([new Animated.Value(0), new Animated.Value(0), new Animated.Value(0)]).current;
  useEffect(() => {
    if (reduced) {
      for (const v of values) v.setValue(0);
      return;
    }
    const anims = values.map((v, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 130),
      Animated.timing(v, { toValue: 1, duration: 260, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 260, useNativeDriver: true }),
      Animated.delay((values.length - 1 - i) * 130),
    ])));
    for (const a of anims) a.start();
    return () => {
      for (const a of anims) a.stop();
      for (const v of values) v.setValue(0);
    };
  }, [reduced, values]);
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={[styles.loading, style]}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {values.map((v, i) => (
          <Animated.View key={i} style={{
            width: 7, height: 7, borderRadius: 3.5, backgroundColor: theme.fg,
            transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -6] }) }],
          }} />
        ))}
      </View>
      <Text style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{label}</Text>
    </View>
  );
}

/** Mock .rows .r: a 58 dp row with an icon, title, optional sub and chevron. */
export function GateRow({ icon, title, subtitle, onPress, first, disabled, accessibilityLabel }: {
  icon: IconName; title: string; subtitle?: string; onPress: () => void;
  first?: boolean; disabled?: boolean; accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow
      accessibilityLabel={accessibilityLabel ?? [title, subtitle].filter(Boolean).join('、')}
      onPress={onPress} disabled={disabled}
      style={{
        minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
        borderTopWidth: first ? 0 : 1.5, borderTopColor: theme.line, opacity: disabled ? 0.48 : 1,
      }}>
      <View style={{ width: 24, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name={icon} size={21} strokeWidth={2} color={theme.fg2} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{title}</Text>
        {subtitle ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{subtitle}</Text> : null}
      </View>
      <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );
}

/** Mock .or: または between two hairlines. */
export function GateDivider({ label = 'または' }: { label?: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, marginBottom: 6 }}>
      <View style={{ flex: 1, height: 1.5, backgroundColor: theme.line }} />
      <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      <View style={{ flex: 1, height: 1.5, backgroundColor: theme.line }} />
    </View>
  );
}

/** Copy to the clipboard with check feedback for 1.6 s. */
export function useCopy(value: string, announce = 'コピーしました') {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { setCopied(false); clearTimeout(timer.current); }, [value]);
  const copy = async () => {
    try { await Clipboard.setStringAsync(value); } catch { return; }
    hapticSuccess();
    AccessibilityInfo.announceForAccessibility(announce);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  };
  return { copied, copy: () => void copy() };
}

/** A full-width ink copy button (SetupGuide's 依頼文をコピー). */
export function GateCopyButton({ value, label, style }: {
  value: string; label: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const { copied, copy } = useCopy(value);
  return (
    <Tap accessibilityLabel={label} onPress={copy}
      style={[{
        minHeight: 52, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 26,
        backgroundColor: theme.inv, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
      }, style]}>
      <AppIcon name={copied ? 'check' : 'copy'} size={18} strokeWidth={copied ? 2.6 : 2.2} color={theme.invfg} />
      <Text style={{ flexShrink: 1, textAlign: 'center', ...fontStyle('700'), fontSize: 15, lineHeight: 21, color: theme.invfg }}>{label}</Text>
    </Tap>
  );
}

/** Mock .codeb: a wash code block with a copy action in its caption; wraps long lines on paper. */
export function GateCode({ text, label }: { text: string; label: string }) {
  const { theme } = useTheme();
  const { copied, copy } = useCopy(text);
  const good = gateGood(theme.dark);
  return (
    <View style={{ marginTop: 12, backgroundColor: theme.fill, borderRadius: 18, overflow: 'hidden' }}>
      <View style={{ minHeight: 44, paddingLeft: 14, paddingRight: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
        <Tap accessibilityLabel={copied ? `${label}をコピーしました` : `${label}をコピー`} onPress={copy}
          style={{ minHeight: 44, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <AppIcon name={copied ? 'check' : 'copy'} size={18} strokeWidth={copied ? 2.6 : 2} color={copied ? good : theme.fg2} />
          <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: copied ? good : theme.fg2 }}>{copied ? 'コピー済み' : 'コピー'}</Text>
        </Tap>
      </View>
      <Text selectable style={{
        paddingHorizontal: 14, paddingBottom: 14, ...fontStyle('400', true),
        fontSize: 13, lineHeight: 22.75, color: theme.fg,
      }}>{text}</Text>
    </View>
  );
}

/** The 58 dp big button (ink or quiet wash), height auto so large font sizes grow it. */
export function GateButton({ label, onPress, icon, quiet, disabled, busy, style, accessibilityLabel }: {
  label: string; onPress: () => void; icon?: IconName; quiet?: boolean;
  disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle>; accessibilityLabel?: string;
}) {
  return (
    <PrimaryButton label={label} onPress={onPress} icon={icon} tone={quiet ? 'quiet' : 'default'}
      disabled={disabled} busy={busy} accessibilityLabel={accessibilityLabel}
      style={[{ height: 'auto', minHeight: 58, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 29 }, style]} />
  );
}

/** A borderless placeholder button (mock .plain / 接続せずにデモを試す on Welcome). */
export function GatePlainButton({ label, onPress, disabled, style }: {
  label: string; onPress: () => void; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={[{ minHeight: 48, paddingVertical: 10, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg, textAlign: 'center' }}>{label}</Text>
    </Tap>
  );
}

/** The round back control at the top-left of gate screens. */
export function GateBackButton({ onPress, style, label = '戻る' }: {
  onPress: () => void; style?: StyleProp<ViewStyle>; label?: string;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} onPress={onPress}
      style={[{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }, style]}>
      <AppIcon name="arrow-left" size={26} strokeWidth={2.2} color={theme.fg} />
    </Tap>
  );
}

/** Mock .note1: 14/22–24 soft explanatory note. */
export function GateNote({ children, style }: { children: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <Text style={[{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 24, color: theme.fg2 }, style]}>
      {children}
    </Text>
  );
}

// ---- Gate Skia drawing (Welcome PC frame under the cast; Ready names over the real agents) ----------------
type GateRGB = [number, number, number];
const GATE_WHITE: GateRGB = [250, 250, 250];
const GATE_NIGHT: GateRGB = [40, 44, 52];
const GATE_INK: GateRGB = [56, 58, 66];
const GATE_INKN: GateRGB = [33, 37, 43];
const GATE_PAINT_COLOR = new Float32Array(4);
const GATE_TEXT_COLOR = new Float32Array(4);
let gatePaint: SkPaint | null = null;

function paintOf(): SkPaint {
  if (!gatePaint) {
    gatePaint = Skia.Paint();
    gatePaint.setAntiAlias(true);
  }
  return gatePaint;
}

function setPaintColor(paint: SkPaint, c: GateRGB, alpha = 1): void {
  GATE_PAINT_COLOR[0] = Math.max(0, Math.min(255, c[0])) / 255;
  GATE_PAINT_COLOR[1] = Math.max(0, Math.min(255, c[1])) / 255;
  GATE_PAINT_COLOR[2] = Math.max(0, Math.min(255, c[2])) / 255;
  GATE_PAINT_COLOR[3] = Math.max(0, Math.min(1, alpha));
  paint.setColor(GATE_PAINT_COLOR);
}

function mixGate(a: GateRGB, b: GateRGB, t: number): GateRGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function roundRect(x: number, y: number, w: number, h: number, radii: readonly [number, number, number, number]): NonUniformRRect {
  const tl = Math.max(0, radii[0]), tr = Math.max(0, radii[1]);
  const br = Math.max(0, radii[2]), bl = Math.max(0, radii[3]);
  return {
    rect: Skia.XYWHRect(x, y, Math.max(0, w), Math.max(0, h)),
    topLeft: { x: tl, y: tl }, topRight: { x: tr, y: tr },
    bottomRight: { x: br, y: br }, bottomLeft: { x: bl, y: bl },
  };
}

/** Mock gateSc.under(): the monitor bezel and stand the Welcome cast drops into (drawn under the bodies). */
export function drawWelcomePcFrame(canvas: SkCanvas, world: AgentWorld, box: WelcomePcBox, drop = 0): void {
  const { x, y, w, h } = box;
  if (!(w > 0) || !(h > 0)) return;
  const n = Math.max(0, Math.min(1, world.dark.x));
  const frame = mixGate(GATE_INK, [92, 99, 112], n);
  const paint = paintOf();
  paint.setStyle(PaintStyle.Fill);
  paint.setAlphaf(1);
  canvas.save();
  if (drop) canvas.translate(0, drop);
  setPaintColor(paint, mixGate(frame, GATE_WHITE, 0.24 - 0.1 * n));
  canvas.drawRRect(roundRect(x - 22, y + h + 4, w + 44, 18, [5, 5, 15, 15]), paint);
  setPaintColor(paint, mixGate(frame, GATE_WHITE, 0.04));
  canvas.drawRRect(roundRect(x + w / 2 - 34, y + h + 4, 68, 6, [0, 0, 6, 6]), paint);
  setPaintColor(paint, frame);
  canvas.drawRRect(roundRect(x, y, w, h + 4, [26, 26, 8, 8]), paint);
  setPaintColor(paint, mixGate(GATE_WHITE, GATE_NIGHT, n));
  canvas.drawRRect(roundRect(x + 9, y + 9, w - 18, h - 14, [18, 18, 6, 6]), paint);
  canvas.restore();
  paint.setAlphaf(1);
}

function fittedReadyNameSize(label: ReadyNameLabel): number {
  const width = measureText(label.name, { size: label.size, weight: '700' });
  if (width <= 0 || width <= label.maxWidth) return label.size;
  const scaled = label.size * Math.max(0, label.maxWidth) / width;
  return Math.max(8, Math.round(scaled * 2) / 2);
}

/** Mock gateSc.over(): names drawn after every body, in drop order, alpha fading in as each one settles. */
export function drawReadyNames(canvas: SkCanvas, world: AgentWorld, scene: ReadyScene): void {
  const dark = Math.max(0, Math.min(1, world.dark.x));
  const ink = mixGate(GATE_INK, GATE_INKN, dark);
  for (const mate of world.mates) {
    const label = readyNameLabel(mate, scene.dropStartOf(mate.id), world.t, world.reducedMotion);
    if (!label) continue;
    GATE_TEXT_COLOR[0] = ink[0] / 255;
    GATE_TEXT_COLOR[1] = ink[1] / 255;
    GATE_TEXT_COLOR[2] = ink[2] / 255;
    GATE_TEXT_COLOR[3] = label.alpha;
    drawText(canvas, label.name, label.x, label.y, {
      size: fittedReadyNameSize(label), weight: '700', color: GATE_TEXT_COLOR,
      align: 'center', dynamicAlpha: true,
    });
  }
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 18,
    paddingHorizontal: 14, paddingVertical: 10, minHeight: 44,
  },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
});
