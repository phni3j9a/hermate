// The paper cards of an Agent conversation (#229 Phase 5a): approval (hold-to-allow + explicit confirm dialog)
// and clarify (single / multi / other / skip). Both reuse the conversation's existing respond/useStepUp path.
// #247: the 720 ms allow hold is driven by a clamped rAF clock whose 0..1 progress feeds both the fill and the
// Mate's wide.t; releasing decays at 260 ms and re-pressing resumes from what remains. Allowing plays the paper
// eat animation (mouth, boing + smile, height shrink) once the answer is actually confirmed; denying tosses it.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, TextInput, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, type AnimatedStyle } from 'react-native-reanimated';
import { approvalHeading, approvalSelectionSummary, defaultApprovalSelection } from '../../approvals/approval-card';
import type { ApprovalPrompt } from '../../approvals/approval-card';
import { ApprovalDiffView, ApprovalFacts, ApprovalJobList, ApprovalNotices, useApprovalSelection } from '../../approvals/ApprovalParts';
import { hapticSelection, PrimaryButton, SecondaryButton, Spinner, Tap } from '../../../components';
import { buzz } from '../../../components/motion';
import { AGENT_PALETTE, agentColor, fontStyle, mix, useTheme } from '../../../theme';
import {
  APPROVAL_SCOPE_LABELS, approvalAllowsDeny, approvalChoiceAllowed, approvalScopes, clarifyAnswerValue,
  clarifyChoices, defaultApprovalScope, type ApprovalScope,
} from '../logic/conversation-content';
import {
  AnswerGate, ApprovalHold, holdCompletionAllowed, type Point, type Rect,
} from '../logic/chat-motion';
import { ChatDialog } from '../parts';
import { Fill } from './Fill';
import { Icon } from './Icon';

const HOLD_HEIGHT = 58;
const noop = () => {};

function paperFor(theme: ReturnType<typeof useTheme>['theme'], accentColor?: string) {
  return theme.dark && accentColor ? mix(accentColor, theme.surface, 0.08) : theme.surface;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

/** Everything needed to draw a faithful, non-interactive copy of an approval card (eat / toss overlay). */
export interface ApprovalCardVisual {
  card: ApprovalPrompt;
  scope?: ApprovalScope;
  selectedJobs?: readonly number[];
  accentColor?: string;
  rect?: Rect;
  /** Hold progress 0..1 at the moment the answer was sent. */
  hold: number;
  pressed: boolean;
  label: string;
  /** Measured width of the hold button so the filled layer keeps its label centred in the clone. */
  holdWidth: number;
}

interface ApprovalCardViewProps {
  card: ApprovalPrompt;
  scope?: ApprovalScope;
  selectedJobs?: readonly number[];
  onToggleJob?: (index: number) => void;
  onSelectAllJobs?: () => void;
  onClearJobs?: () => void;
  accentColor?: string;
  holdProgress?: number;
  holdWidth?: number;
  label?: string;
  pressed?: boolean;
  busy?: boolean;
  disabled?: boolean;
  clone?: boolean;
  /** Only the command and the answers, inside a card that already says who asks for what (the inbox tray, a group). */
  bare?: boolean;
  /** What the place adds under the request's facts. */
  extra?: React.ReactNode;
  /** Adds 会話を開く beside 長押しせずに許可する. */
  onOpen?: () => void;
  fillStyle?: AnimatedStyle<ViewStyle>;
  cardRef?: React.Ref<React.ComponentRef<typeof View>>;
  onRootLayout?: () => void;
  onScope?: (option: ApprovalScope) => void;
  onDeny?: () => void;
  onHoldIn?: () => void;
  onHoldOut?: () => void;
  onHoldLayout?: (width: number) => void;
  onTapAllow?: () => void;
}

/** A plain text action under a card's buttons. */
export function CardLink({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={{ minHeight: 44, flexGrow: 1, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
    </Tap>
  );
}

/** Shared visual for the live approval card and its eat / toss clone. */
export function ApprovalCardView({
  card, scope, selectedJobs, onToggleJob, onSelectAllJobs, onClearJobs, accentColor, holdProgress = 0, holdWidth = 0,
  label = '長押しで許可', pressed, busy, disabled, clone, bare, extra, onOpen, fillStyle, cardRef, onRootLayout, onScope, onDeny,
  onHoldIn, onHoldOut, onHoldLayout, onTapAllow,
}: ApprovalCardViewProps) {
  const { theme } = useTheme();
  const scopes = approvalScopes(card.choices);
  const canDeny = approvalAllowsDeny(card.choices);
  const hasJobs = (card.jobs?.length ?? 0) > 0;
  const selected = selectedJobs ?? defaultApprovalSelection(card.jobs);
  const jobsSummary = approvalSelectionSummary(card.jobs, selected, !!card.jobs_invalid);
  const canAllow = !!scope && approvalChoiceAllowed(card.choices, scope) && jobsSummary.canAllow;
  const accent = accentColor ?? agentColor(AGENT_PALETTE[0].light, theme.dark);
  const onAccent = theme.dark ? theme.bg : theme.fg;
  const title = approvalHeading(card);
  const filledWidth = clamp01(holdProgress) * holdWidth;
  return (
    <View ref={cardRef} collapsable={false} onLayout={onRootLayout} accessibilityLabel="承認の依頼"
      accessibilityElementsHidden={!!clone} importantForAccessibility={clone ? 'no-hide-descendants' : 'auto'}
      pointerEvents={clone ? 'none' : 'auto'}
      style={bare ? null : { borderRadius: 26, paddingTop: 19, paddingHorizontal: 20, paddingBottom: canAllow || canDeny ? 12 : 19,
        backgroundColor: paperFor(theme, accentColor),
        boxShadow: clone ? '0 14px 40px rgba(56,58,66,.24)' : theme.elevSoft }}>
      {bare ? null : <>
        <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>許可を待っています</Text>
        <Text accessibilityRole="header" style={{ marginTop: 3, ...fontStyle('700'), fontSize: 19, lineHeight: 27, color: theme.fg }}>
          {title}
        </Text>
      </>}
      <ApprovalNotices card={card} kind={card.kind} style={{ marginTop: 8 }} />
      {card.file_diff ? (
        <ApprovalDiffView fileDiff={card.file_diff} command={card.command} />
      ) : card.command?.trim() ? (
        <Text selectable accessibilityLabel={`実行されるコマンド ${card.command}`}
          style={{ marginTop: 10, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.codebg,
            ...fontStyle('400', true), fontSize: 13, lineHeight: 22, color: theme.fg }}>
          {card.command}
        </Text>
      ) : null}
      {hasJobs ? (
        <View style={{ marginTop: 12 }}>
          <ApprovalJobList jobs={card.jobs ?? []} selected={selected} onToggle={onToggleJob}
            onSelectAll={onSelectAllJobs ?? (clone ? noop : undefined)} onClear={onClearJobs ?? (clone ? noop : undefined)}
            disabled={!!disabled || !!clone} />
        </View>
      ) : null}
      <ApprovalFacts card={card} style={{ marginTop: 10 }} />
      {extra}
      {scopes.length === 1 ? (
        <Text style={{ marginTop: 14, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
          {`許可の範囲：${APPROVAL_SCOPE_LABELS[scopes[0]]}`}
        </Text>
      ) : scopes.length ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="許可の範囲"
          style={{ flexDirection: 'row', marginTop: 14, padding: 4, borderRadius: 17, backgroundColor: theme.fill }}>
          {scopes.map((option) => {
            const on = option === scope;
            return (
              <Tap key={option} accessibilityRole="radio" accessibilityLabel={APPROVAL_SCOPE_LABELS[option]}
                accessibilityState={{ checked: on, disabled }} disabled={disabled}
                onPress={() => { if (!clone) onScope?.(option); }}
                style={{ flex: 1, minHeight: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }}>
                <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 14,
                  backgroundColor: theme.surface, boxShadow: on ? theme.elevSoft : undefined, opacity: on ? 1 : 0 }} />
                <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: on ? theme.fg : theme.fg2 }}>
                  {APPROVAL_SCOPE_LABELS[option]}
                </Text>
              </Tap>
            );
          })}
        </View>
      ) : null}
      {canAllow || canDeny ? (
        <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8, marginTop: 12 }}>
          {canDeny ? (
            <Tap accessibilityLabel="拒否" accessibilityState={{ disabled }} disabled={disabled}
              onPress={() => { if (!clone) onDeny?.(); }}
              style={{ flex: 1, height: HOLD_HEIGHT, borderRadius: HOLD_HEIGHT / 2, backgroundColor: theme.fill2,
                alignItems: 'center', justifyContent: 'center', opacity: !canDeny || busy ? 0.6 : 1 }}>
              <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>拒否</Text>
            </Tap>
          ) : null}
          {canAllow ? (
            <Pressable
              accessible={!clone}
              accessibilityRole="button"
              accessibilityLabel="長押しで許可"
              accessibilityHint="押し続けると許可します。長押しできない場合は「長押しせずに許可する」を使ってください"
              accessibilityState={{ disabled: !!busy, busy: !!busy }}
              disabled={!!busy || !!clone}
              onPressIn={clone ? undefined : onHoldIn}
              onPressOut={onHoldOut}
              onTouchEnd={onHoldOut}
              onTouchCancel={onHoldOut}
              onLayout={clone ? undefined : (e) => onHoldLayout?.(e.nativeEvent.layout.width)}
              style={{ flex: 1.6, height: HOLD_HEIGHT, borderRadius: HOLD_HEIGHT / 2, overflow: 'hidden',
                backgroundColor: theme.inv, opacity: !canAllow ? 0.5 : 1, transform: [{ scale: pressed ? 0.985 : 1 }] }}
            >
              <View pointerEvents="none" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.invfg }}>{label}</Text>
              </View>
              <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, bottom: 0,
                overflow: 'hidden', backgroundColor: accent }, fillStyle ?? { width: filledWidth }]}>
                <View style={{ width: holdWidth, height: '100%', alignItems: 'center', justifyContent: 'center' }}>
                  <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: onAccent }}>{label}</Text>
                </View>
              </Animated.View>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Text style={{ marginTop: 12, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          {jobsSummary.hint ?? 'この依頼に選べる操作はありません'}
        </Text>
      )}
      {canAllow || onOpen ? (
        <View style={{ marginTop: 4, marginBottom: -8, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
          {canAllow ? (
            <CardLink label="長押しせずに許可する" disabled={disabled} onPress={() => { if (!clone) onTapAllow?.(); }} />
          ) : null}
          {onOpen ? <CardLink label="会話を開く" disabled={disabled} onPress={onOpen} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Paper 承認カード: eyebrow, description, readable command, offered-only scope segment, deny, hold-to-allow
 *  (720 ms, rAF-driven, linked live to the Mate's wide.t) and the non-hold confirmation dialog. Both allow paths
 *  call the same `onAnswer` (parent revalidates the card and runs useStepUp for 常に); eat / toss only play once
 *  the answer is confirmed so an immediately removed card still animates through its parent-owned clone. */
export function ApprovalPromptCard({ card, accentColor, active, reduced, bare, extra, onOpen, onAnswer, onHoldProgress = noop, onApprovalGaze = noop }: {
  card: ApprovalPrompt;
  accentColor?: string;
  active: boolean;
  reduced: boolean;
  bare?: boolean;
  extra?: React.ReactNode;
  onOpen?: () => void;
  onAnswer: (choice: string, visual: ApprovalCardVisual, include?: number[]) => Promise<boolean>;
  onHoldProgress?: (progress: number) => void;
  onApprovalGaze?: (token: object, point: Point | null) => void;
}) {
  const { theme } = useTheme();
  const [scope, setScope] = useState(() => defaultApprovalScope(card.choices));
  const [busy, setBusy] = useState(false);
  const [pressing, setPressing] = useState(false);
  const [confirmScope, setConfirmScope] = useState<ApprovalScope>();
  const [holdWidth, setHoldWidth] = useState(0);
  const fill = useSharedValue(0);
  const machine = useRef(new ApprovalHold()).current;
  const gate = useRef(new AnswerGate()).current;
  const raf = useRef<number | null>(null);
  const lastTs = useRef<number | null>(null);
  const pressedScope = useRef<ApprovalScope | undefined>(undefined);
  const cardRef = useRef<React.ComponentRef<typeof View>>(null);
  const rectRef = useRef<Rect | undefined>(undefined);
  const confirmActive = useRef(false);
  const current = useRef<ApprovalPrompt | null>(null);
  const selection = useApprovalSelection(`${card.prompt_id}:${card.execution_generation}`, card.jobs);
  const hasJobs = (card.jobs?.length ?? 0) > 0;
  const selectionSummary = approvalSelectionSummary(card.jobs, selection.selected, !!card.jobs_invalid);
  const allowBlocked = !selectionSummary.canAllow;

  const stopClock = useCallback(() => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = lastTs.current = null;
    machine.reset();
    fill.value = 0;
    onHoldProgress(0);
  }, [machine, fill, onHoldProgress]);
  const resetHold = useCallback(() => {
    stopClock();
    setPressing(false);
  }, [stopClock]);

  const closeConfirm = useCallback(() => {
    confirmActive.current = false;
    setConfirmScope(undefined);
  }, []);

  // Same-id replacements, blur and background must cancel untouched confirmations and any hold credit.
  useLayoutEffect(() => {
    current.current = card;
    gate.reset();
    resetHold();
    closeConfirm();
    setBusy(false);
    setScope(defaultApprovalScope(card.choices));
    return () => {
      current.current = null;
      gate.reset();
      stopClock();
      rectRef.current = undefined;
    };
  }, [card, gate, resetHold, stopClock, closeConfirm]);

  useLayoutEffect(() => {
    const cancel = () => { resetHold(); closeConfirm(); };
    if (!active) cancel();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') cancel();
    });
    return () => sub.remove();
  }, [active, resetHold, closeConfirm]);

  // Measurements are advisory only: never await layout before answering a prompt.
  const measure = useCallback((visual?: ApprovalCardVisual) => {
    const node = cardRef.current;
    if (!active || !node) return;
    node.measureInWindow((x, y, width, height) => {
      if (current.current !== card || node !== cardRef.current || !(width > 0 && height > 0)) return;
      rectRef.current = { x, y, width, height };
      if (visual) visual.rect = rectRef.current;
      onApprovalGaze(card, { x: x + width / 2, y: y + height / 2 });
    });
  }, [card, active, onApprovalGaze]);
  useEffect(() => {
    measure();
    return () => onApprovalGaze(card, null);
  }, [card, measure, onApprovalGaze]);

  const canAct = () => current.current === card && active && AppState.currentState === 'active' && !gate.isLocked;
  const beginAnswer = (choice: string) => {
    if (!canAct() || !approvalChoiceAllowed(card.choices, choice)) return;
    // Never send an allow for a batched card without an explicit, non-empty selection; deny stays available.
    if (choice !== 'deny' && allowBlocked) return;
    const token = gate.begin();
    if (token === null) return;
    const include = choice === 'deny' || !hasJobs ? undefined : selection.selected;
    const visual: ApprovalCardVisual = {
      card, scope, selectedJobs: selection.selected, accentColor, rect: rectRef.current, hold: machine.value, holdWidth,
      pressed: machine.done, label: machine.done ? '押し続けてください' : '長押しで許可',
    };
    if (machine.done) buzz('double', reduced);
    else resetHold();
    setBusy(true);
    if (!reduced) measure(visual);
    void onAnswer(choice, visual, include).catch(() => false).then((sent) => {
      if (gate.settle(token, sent) !== 'unlocked') return;
      setBusy(false);
      resetHold();
    });
  };

  // Keep rAF on the latest scope/callbacks, without rebuilding a timer on every chat update.
  const tick = useRef<() => void>(() => {});
  tick.current = () => {
    raf.current = null;
    const now = performance.now();
    const result = machine.step(now - (lastTs.current ?? now));
    lastTs.current = now;
    fill.value = machine.value;
    onHoldProgress(machine.value);
    if (result === 'complete') {
      const chosen = pressedScope.current;
      if (canAct() && holdCompletionAllowed(chosen, scope, card.choices)) beginAnswer(chosen);
      else resetHold();
    } else if (result === 'active') {
      raf.current = requestAnimationFrame(() => tick.current());
    }
  };
  const startHold = () => {
    if (!canAct() || machine.pressed || machine.done || confirmActive.current || !scope || !approvalChoiceAllowed(card.choices, scope) || allowBlocked) return;
    const now = performance.now();
    if (lastTs.current !== null) machine.step(now - lastTs.current); // decay since the last release frame
    machine.press();
    pressedScope.current = scope;
    lastTs.current = now;
    setPressing(true);
    if (raf.current === null) raf.current = requestAnimationFrame(() => tick.current());
  };
  const releaseHold = () => {
    if (!machine.pressed) return;
    machine.release();
    lastTs.current = performance.now();
    setPressing(false);
  };
  const openConfirm = () => {
    if (!canAct() || machine.pressed || !scope || !approvalChoiceAllowed(card.choices, scope) || allowBlocked) return;
    resetHold();
    confirmActive.current = true;
    setConfirmScope(scope);
  };
  const confirmAllow = () => {
    if (!confirmActive.current || !confirmScope || confirmScope !== scope || machine.pressed || allowBlocked) return;
    closeConfirm();
    beginAnswer(confirmScope);
  };

  const disabled = busy || pressing;
  const label = pressing ? '押し続けてください' : '長押しで許可';
  const fillStyle = useAnimatedStyle(() => ({
    width: Math.max(0, Math.min(1, fill.value)) * holdWidth,
  }));

  const title = approvalHeading(card);

  return (
    <View>
      <ApprovalCardView
        card={card} scope={scope} selectedJobs={selection.selected} accentColor={accentColor} label={label} pressed={pressing} busy={busy}
        disabled={disabled} bare={bare} extra={extra} onOpen={onOpen} fillStyle={fillStyle}
        holdWidth={holdWidth} cardRef={cardRef} onRootLayout={() => measure()}
        onToggleJob={selection.toggle} onSelectAllJobs={selection.selectAll} onClearJobs={selection.clearAll}
        onScope={(option) => {
          if (gate.isLocked || machine.pressed || busy) return;
          // Changing the scope cancels any residual release decay so a later press starts clean for the new scope.
          resetHold();
          hapticSelection();
          setScope(option);
        }}
        onDeny={() => {
          if (machine.pressed || confirmActive.current) return;
          beginAnswer('deny');
        }}
        onHoldIn={startHold}
        onHoldOut={releaseHold}
        onHoldLayout={setHoldWidth}
        onTapAllow={openConfirm}
      />
      <ChatDialog visible={!!confirmScope} onClose={closeConfirm} title="この操作を許可しますか？" alert>
        <Text style={{ ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg }}>{title}</Text>
        {card.file_diff ? (
          <Text numberOfLines={3} style={{ marginTop: 4, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12,
            backgroundColor: theme.codebg, ...fontStyle('400', true), fontSize: 13, lineHeight: 21, color: theme.fg }}>
            {card.file_diff.path}
          </Text>
        ) : card.command?.trim() ? (
          <Text numberOfLines={3} style={{ marginTop: 4, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12,
            backgroundColor: theme.codebg, ...fontStyle('400', true), fontSize: 13, lineHeight: 21, color: theme.fg }}>
            {card.command}
          </Text>
        ) : null}
        {card.jobs_invalid ? (
          <Text style={{ marginTop: 4, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.warn }}>
            {selectionSummary.hint}
          </Text>
        ) : hasJobs ? (
          <Text style={{ marginTop: 4, ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {`対象のジョブ: ${selectionSummary.text}`}
          </Text>
        ) : null}
        <Text style={{ marginTop: 4, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
          {`範囲: ${confirmScope ? APPROVAL_SCOPE_LABELS[confirmScope] : ''}`}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <SecondaryButton label="キャンセル" onPress={closeConfirm} style={{ flex: 1 }} />
          <PrimaryButton label="許可する" disabled={!confirmScope || allowBlocked || !approvalChoiceAllowed(card.choices, confirmScope)}
            onPress={confirmAllow} style={{ flex: 1, height: 48, borderRadius: 24 }} />
        </View>
      </ChatDialog>
    </View>
  );
}

/** Paper 質問カード: single/multi choices, その他, スキップ, keeping Bot Chat's clarify.respond wire format. */
export function ClarifyPromptCard({ card, whoName, accentColor, bare, onOpen, onAnswer }: {
  card: ApprovalPrompt;
  whoName?: string;
  accentColor?: string;
  bare?: boolean;
  onOpen?: () => void;
  onAnswer: (answer: string) => Promise<boolean>;
}) {
  const { theme } = useTheme();
  const choices = clarifyChoices(card.choices);
  const multi = !!card.multi_select;
  const [picked, setPicked] = useState<number[]>([]);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  const cardKey = JSON.stringify([card.prompt_id, card.execution_generation, card.question, card.choices, multi]);
  const answer = clarifyAnswerValue(card.choices, picked, other, multi);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    lock.current = false;
    setBusy(false);
    setPicked([]);
    setOther('');
  }, [cardKey]);

  const send = async (value: string) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    let sent = false;
    try {
      sent = await onAnswer(value);
    } catch {
      sent = false;
    }
    if (!alive.current) return;
    if (!sent) {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <View accessibilityLabel="質問"
      style={bare ? null : { borderRadius: 26, paddingTop: 19, paddingHorizontal: 20, paddingBottom: 16,
        backgroundColor: paperFor(theme, accentColor), boxShadow: theme.elevSoft }}>
      {bare ? null : <>
        <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {whoName ? `${whoName}からの質問` : '質問'}
        </Text>
        <Text accessibilityRole="header" style={{ marginTop: 3, ...fontStyle('700'), fontSize: 19, lineHeight: 27, color: theme.fg }}>
          {card.question || '確認したいことがあります'}
        </Text>
      </>}
      <ApprovalNotices card={card} kind="clarify" style={{ marginTop: 6 }} />
      {choices.length ? (
        <Text style={{ marginTop: 4, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {multi ? '当てはまるものをすべて選べます' : '1 つ選んでください'}
        </Text>
      ) : null}
      {choices.length ? (
        <View style={{ marginTop: 13, gap: 7 }}>
          {choices.map(({ raw, label, recommended }, i) => {
            const on = picked.includes(i);
            return (
              <Tap key={`${i}:${raw}`} haptic="selection" accessibilityRole={multi ? 'checkbox' : 'radio'}
                accessibilityLabel={recommended ? `${label}、おすすめ` : label}
                accessibilityState={{ checked: on, disabled: busy }} disabled={busy}
                onPress={() => {
                  if (lock.current) return;
                  if (multi) {
                    setPicked((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]));
                  } else {
                    setPicked([i]);
                    setOther('');
                  }
                }}
                style={{ minHeight: 50, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 17, backgroundColor: theme.fill2,
                  flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                {on ? <Fill radius={17} color={theme.inv} /> : null}
                {multi ? (
                  <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 2,
                    borderColor: on ? theme.invfg : theme.fg2, alignItems: 'center', justifyContent: 'center' }}>
                    {on ? <Icon name="check" size={13} strokeWidth={3.4} color={theme.invfg} /> : null}
                  </View>
                ) : null}
                <Text style={{ flex: 1, minWidth: 0, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: on ? theme.invfg : theme.fg }}>
                  {label}
                </Text>
                {recommended ? (
                  <Text style={{ ...fontStyle('700'), fontSize: 12, lineHeight: 18, color: on ? theme.invfg2 : theme.fg2 }}>おすすめ</Text>
                ) : null}
              </Tap>
            );
          })}
        </View>
      ) : null}
      <TextInput
        value={other}
        editable={!busy}
        placeholder="その他（回答を書く）"
        accessibilityLabel="その他の回答"
        placeholderTextColor={theme.fg2}
        cursorColor={theme.fg}
        selectionColor={theme.badge}
        onChangeText={(v) => {
          setOther(v);
          if (!multi && v.trim()) setPicked([]);
        }}
        style={{ marginTop: choices.length ? 8 : 13, minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 25,
          backgroundColor: theme.fill2, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg }}
      />
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <SecondaryButton label="スキップ" disabled={busy} onPress={() => void send('')} style={{ flex: 1 }} />
        <Tap accessibilityLabel="回答する" accessibilityState={{ disabled: !answer || busy, busy }}
          disabled={!answer || busy} onPress={() => { if (answer) void send(answer); }}
          style={{ flex: 1.6, height: 48, borderRadius: 24, backgroundColor: theme.fill2, flexDirection: 'row',
            alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          {answer ? <Fill radius={24} color={theme.inv} /> : null}
          {busy ? <Spinner size={15} color={answer ? theme.invfg : theme.fg2} /> : null}
          <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 20, color: answer ? theme.invfg : theme.fg2 }}>回答する</Text>
        </Tap>
      </View>
      {onOpen ? <View style={{ marginTop: 4, marginBottom: -8 }}><CardLink label="会話を開く" disabled={busy} onPress={onOpen} /></View> : null}
    </View>
  );
}
