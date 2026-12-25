// React pieces of the first-run Intro (#262): the small rise-in reveal, the hold-to-allow paper card
// with its 720 ms hold / idle hint / non-hold confirmation sheet, and the eat / toss clone.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing, ReduceMotion, cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { BottomSheet, PrimaryButton, SecondaryButton, Tap } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import type { Rect } from '../chat/logic/chat-motion';
import { ApprovalHold, eatMotionAt, tossMotionAt } from '../chat/logic/chat-motion';
import {
  INTRO_APPROVAL, INTRO_EAT_MS, INTRO_HINT, INTRO_TOSS_MS,
} from './intro-logic';

const RISE = { duration: 550, easing: Easing.bezier(0.2, 0.8, 0.2, 1), reduceMotion: ReduceMotion.System } as const;

/** Mock `rise`: translateY(16px) + fade; reduced motion jumps to the end. */
export function Reveal({ delay = 0, reduced, pointerEvents = 'box-none', style, children }: {
  delay?: number; reduced: boolean; pointerEvents?: 'box-none' | 'none' | 'auto';
  style?: StyleProp<ViewStyle>; children: React.ReactNode;
}) {
  const progress = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) { progress.value = 1; return; }
    progress.value = 0;
    progress.value = withDelay(delay, withTiming(1, RISE));
    return () => cancelAnimation(progress);
  }, [progress, delay, reduced]);
  const anim = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 16 }],
  }));
  return <Animated.View pointerEvents={pointerEvents} style={[style, anim]}>{children}</Animated.View>;
}

export interface IntroApprovalVisual {
  label: string;
  fill: number;
  accent: string;
  onAccent: string;
  compact: boolean;
}

function ApprovalBody({ label, fill, accent, onAccent, compact }: IntroApprovalVisual) {
  const { theme } = useTheme();
  const [holdWidth, setHoldWidth] = useState(0);
  const fillStyle = { position: 'absolute' as const, left: 0, top: 0, bottom: 0, width: holdWidth * fill, overflow: 'hidden' as const, backgroundColor: accent };
  return (
    <>
      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2, marginBottom: 3 }}>
        {INTRO_APPROVAL.eyebrow}
      </Text>
      <Text style={{ ...fontStyle('700'), fontSize: compact ? 17 : 19, lineHeight: compact ? 24 : 27, color: theme.fg }}>
        {INTRO_APPROVAL.title}
      </Text>
      <Text style={{ marginTop: 6, ...fontStyle('400'), fontSize: 15, lineHeight: 25, color: theme.fg }}>
        {INTRO_APPROVAL.amount}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8, marginTop: compact ? 10 : 12 }}>
        <View style={{ minHeight: 58, paddingHorizontal: 18, borderRadius: 29, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{INTRO_APPROVAL.deny}</Text>
        </View>
        <View
          onLayout={(e) => setHoldWidth((w) => (Math.abs(w - e.nativeEvent.layout.width) < 0.5 ? w : e.nativeEvent.layout.width))}
          style={{ flex: 1, minHeight: 58, borderRadius: 29, overflow: 'hidden', backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('800'), fontSize: 16, lineHeight: 22, color: theme.invfg }}>{label}</Text>
          {fill > 0 ? (
            <View pointerEvents="none" style={fillStyle}>
              <View style={{ width: holdWidth || 1, height: '100%', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ ...fontStyle('800'), fontSize: 16, lineHeight: 22, color: onAccent }}>{label}</Text>
              </View>
            </View>
          ) : null}
        </View>
      </View>
      <View style={{ minHeight: 44, marginTop: 4, marginBottom: -8, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{INTRO_APPROVAL.tapAllow}</Text>
      </View>
    </>
  );
}

/** Non-interactive frozen copy shown while the card is eaten or tossed. */
export function IntroCardClone({ label, fill, accent, onAccent, compact, shadow = true }: IntroApprovalVisual & { shadow?: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
      style={{
        borderRadius: 26, paddingTop: compact ? 14 : 19, paddingHorizontal: compact ? 16 : 20, paddingBottom: compact ? 14 : 19,
        backgroundColor: theme.surface,
        boxShadow: shadow ? '0 14px 40px rgba(56, 58, 66, 0.24)' : theme.elevSoft,
      }}>
      <ApprovalBody label={label} fill={fill} accent={accent} onAccent={onAccent} compact={compact} />
    </View>
  );
}

export function IntroCardMotion({ kind, rect, mouth, label, fill, accent, onAccent, compact, reduced }: {
  kind: 'eat' | 'toss'; rect: Rect; mouth: { x: number; y: number };
  label: string; fill: number; accent: string; onAccent: string; compact: boolean; reduced: boolean;
}) {
  const progress = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) { progress.value = 1; return; }
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: kind === 'eat' ? INTRO_EAT_MS : INTRO_TOSS_MS,
      easing: kind === 'eat' ? Easing.bezier(0.55, 0, 0.6, 1) : Easing.bezier(0.5, 0, 0.7, 1),
      reduceMotion: ReduceMotion.System,
    });
    return () => cancelAnimation(progress);
  }, [kind, reduced, progress, rect.x, rect.y, rect.width, rect.height, label, fill]);
  const style = useAnimatedStyle(() => {
    const f = kind === 'eat' ? eatMotionAt(progress.value, rect, mouth) : tossMotionAt(progress.value, rect);
    return {
      opacity: progress.value >= 1 ? 0 : f.opacity,
      transform: [{ translateX: f.x }, { translateY: f.y }, { scale: f.scale }, { rotate: `${f.rotate}deg` }],
    };
  });
  if (reduced) return null;
  return (
    <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[{ position: 'absolute', zIndex: 30, left: rect.x, top: rect.y, width: rect.width }, style]}>
      <IntroCardClone label={label} fill={fill} accent={accent} onAccent={onAccent} compact={compact} />
    </Animated.View>
  );
}

export interface AllowCardProps {
  active: boolean;
  reduced: boolean;
  hidden: boolean;
  compact: boolean;
  accent: string;
  origin: () => { x: number; y: number };
  onHoldProgress: (value: number) => void;
  onAllow: (rect: Rect | null, label: string, fill: number) => void;
  onDeny: (rect: Rect | null, label: string) => void;
}

/** Mock `.paper.askc` in the allow step: hold 720 ms (rAF), release decay, idle hint, deny toss, tap confirm sheet. */
export function AllowCard({
  active, reduced, hidden, compact, accent, origin, onHoldProgress, onAllow, onDeny,
}: AllowCardProps) {
  const { theme } = useTheme();
  const onAccent = theme.dark ? '#21252B' : '#383A42';
  const machine = useRef(new ApprovalHold()).current;
  const [pressing, setPressing] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [holdWidth, setHoldWidth] = useState(0);
  const fill = useSharedValue(0);
  const hint = useSharedValue(0);
  const raf = useRef<number | null>(null);
  const lastTs = useRef<number | null>(null);
  const cardRef = useRef<React.ComponentRef<typeof View>>(null);
  const latest = useRef({ active, reduced, hidden, origin, onHoldProgress, onAllow, onDeny });
  latest.current = { active, reduced, hidden, origin, onHoldProgress, onAllow, onDeny };

  const stopClock = useCallback(() => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = null;
    lastTs.current = null;
  }, []);
  const stopAll = useCallback(() => {
    stopClock();
    machine.reset();
    fill.value = 0;
    latest.current.onHoldProgress(0);
  }, [machine, fill, stopClock]);

  // Leaving the card / background clears hold credit and the hint.
  useLayoutEffect(() => {
    if (!active || hidden) {
      stopAll();
      setPressing(false);
      cancelAnimation(hint); hint.value = 0;
    }
  }, [active, hidden, stopAll, hint]);
  useEffect(() => () => { stopAll(); cancelAnimation(hint); hint.value = 0; }, [stopAll, hint]);

  // Mock idle hint `--v`: untouched only, 1.6 s delay then a .9 s sine bump every 3.2 s.
  useEffect(() => {
    if (reduced || touched || hidden || busy || !active) {
      cancelAnimation(hint); hint.value = 0;
      return;
    }
    hint.value = 0;
    hint.value = withDelay(INTRO_HINT.delayMs, withRepeat(withSequence(
      withTiming(INTRO_HINT.peak, { duration: INTRO_HINT.riseMs, easing: Easing.inOut(Easing.sin), reduceMotion: ReduceMotion.System }),
      withTiming(0, { duration: INTRO_HINT.fallMs, easing: Easing.inOut(Easing.sin), reduceMotion: ReduceMotion.System }),
      withDelay(INTRO_HINT.restMs, withTiming(0, { duration: 0, reduceMotion: ReduceMotion.System })),
    ), -1, false));
    return () => { cancelAnimation(hint); hint.value = 0; };
  }, [reduced, touched, hidden, busy, active, hint]);

  const markTouched = () => {
    setTouched(true);
  };

  const measure = (cb: (rect: Rect | null) => void) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (rect: Rect | null) => { if (done) return; done = true; if (timer) clearTimeout(timer); cb(rect); };
    timer = setTimeout(() => finish(null), 120);
    const node = cardRef.current;
    if (!node) { finish(null); return; }
    node.measureInWindow((x, y, width, height) => {
      const o = latest.current.origin();
      finish(width > 0 && height > 0 ? { x: x - o.x, y: y - o.y, width, height } : null);
    });
  };

  const tick = useCallback(() => {
    raf.current = null;
    const now = performance.now();
    const result = machine.step(now - (lastTs.current ?? now));
    lastTs.current = now;
    fill.value = machine.value;
    latest.current.onHoldProgress(machine.value);
    if (result === 'complete') {
      stopClock();
      setBusy(true);
      const label = INTRO_APPROVAL.holding;
      measure((rect) => latest.current.onAllow(rect, label, 1));
    } else if (result === 'active') {
      raf.current = requestAnimationFrame(tick);
    }
  }, [machine, fill, stopClock]);

  const startHold = () => {
    if (!latest.current.active || latest.current.hidden || busy || machine.done || machine.pressed) return;
    const now = performance.now();
    if (lastTs.current !== null) machine.step(now - lastTs.current);
    machine.press();
    lastTs.current = now;
    markTouched();
    setPressing(true);
    if (raf.current === null) raf.current = requestAnimationFrame(tick);
  };
  const releaseHold = () => {
    if (!machine.pressed) return;
    machine.release();
    lastTs.current = performance.now();
    setPressing(false);
  };
  const deny = () => {
    if (!latest.current.active || latest.current.hidden || busy || machine.pressed || machine.done) return;
    machine.done = true;
    setBusy(true);
    markTouched();
    stopClock();
    const label = INTRO_APPROVAL.hold;
    measure((rect) => latest.current.onDeny(rect, label));
  };
  const openConfirm = () => {
    if (!latest.current.active || latest.current.hidden || busy || machine.pressed || machine.done) return;
    setConfirmOpen(true);
  };
  const confirmAllow = () => {
    setConfirmOpen(false);
    if (!latest.current.active || busy || machine.done) return;
    machine.done = true;
    setBusy(true);
    markTouched();
    stopClock();
    const label = INTRO_APPROVAL.hold;
    fill.value = 0;
    measure((rect) => latest.current.onAllow(rect, label, 0));
  };

  const label = pressing ? INTRO_APPROVAL.holding : INTRO_APPROVAL.hold;
  const fillWidth = useAnimatedStyle(() => ({
    width: Math.max(0, Math.min(1, Math.max(fill.value, hint.value))) * holdWidth,
  }));

  return (
    <View pointerEvents="box-none">
      <View ref={cardRef} collapsable={false} accessibilityLabel="承認の依頼"
        pointerEvents={hidden ? 'none' : 'auto'}
        accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
        style={{
          marginTop: compact ? 12 : 18, paddingTop: compact ? 14 : 19, paddingHorizontal: compact ? 16 : 20,
          paddingBottom: compact ? 14 : 19, borderRadius: 26, backgroundColor: theme.surface, boxShadow: theme.elevSoft,
          opacity: hidden ? 0 : 1,
        }}>
        <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2, marginBottom: 3 }}>
          {INTRO_APPROVAL.eyebrow}
        </Text>
        <Text style={{ ...fontStyle('700'), fontSize: compact ? 17 : 19, lineHeight: compact ? 24 : 27, color: theme.fg }}>
          {INTRO_APPROVAL.title}
        </Text>
        <Text style={{ marginTop: 6, ...fontStyle('400'), fontSize: 15, lineHeight: 25, color: theme.fg }}>
          {INTRO_APPROVAL.amount}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8, marginTop: compact ? 10 : 12 }}>
          <Tap accessibilityLabel={INTRO_APPROVAL.deny} disabled={busy || hidden} onPress={deny}
            style={{ minHeight: 58, paddingHorizontal: 18, borderRadius: 29, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{INTRO_APPROVAL.deny}</Text>
          </Tap>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint="押し続けると許可します。長押しできない場合は「長押しせずに許可する」を使ってください"
            accessibilityState={{ disabled: busy || hidden }}
            disabled={busy || hidden}
            onPressIn={startHold}
            onPressOut={releaseHold}
            onTouchEnd={releaseHold}
            onTouchCancel={releaseHold}
            onLayout={(e) => setHoldWidth((w) => (Math.abs(w - e.nativeEvent.layout.width) < 0.5 ? w : e.nativeEvent.layout.width))}
            style={{
              flex: 1, minHeight: 58, borderRadius: 29, overflow: 'hidden', backgroundColor: theme.inv,
              alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressing ? 0.97 : 1 }],
            }}>
            <Text style={{ ...fontStyle('800'), fontSize: 16, lineHeight: 22, color: theme.invfg }}>{label}</Text>
            <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, overflow: 'hidden', backgroundColor: accent }, fillWidth]}>
              <View style={{ width: holdWidth || 1, height: '100%', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ ...fontStyle('800'), fontSize: 16, lineHeight: 22, color: onAccent }}>{label}</Text>
              </View>
            </Animated.View>
          </Pressable>
        </View>
        <Tap accessibilityLabel={INTRO_APPROVAL.tapAllow} disabled={busy || hidden} onPress={openConfirm}
          style={{ minHeight: 44, marginTop: 4, marginBottom: -8, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{INTRO_APPROVAL.tapAllow}</Text>
        </Tap>
      </View>

      <BottomSheet visible={confirmOpen} onClose={() => setConfirmOpen(false)} title={INTRO_APPROVAL.confirmTitle}>
        <View style={{ marginTop: 8, gap: 6 }}>
          <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 23, color: theme.fg }}>{INTRO_APPROVAL.title}</Text>
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{INTRO_APPROVAL.confirmBody}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 18 }}>
          <SecondaryButton label={INTRO_APPROVAL.cancel} onPress={() => setConfirmOpen(false)} style={{ flex: 1 }} />
          <PrimaryButton label={INTRO_APPROVAL.confirmAllow} onPress={confirmAllow} style={{ flex: 1, height: 48, borderRadius: 24 }} />
        </View>
      </BottomSheet>
    </View>
  );
}
