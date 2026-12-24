// The paper cards of an Agent conversation (#229 Phase 5a): approval (hold-to-allow + explicit confirm dialog)
// and clarify (single / multi / other / skip). Both reuse the conversation's existing respond/useStepUp path.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, TextInput, View } from 'react-native';
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import type { CanonicalPendingPrompt } from '../../../hermes/vendor/gateway-contract.generated';
import { hapticSelection, PrimaryButton, SecondaryButton, Spinner, Tap } from '../../../components';
import { AGENT_PALETTE, agentColor, fontStyle, mix, useTheme } from '../../../theme';
import {
  APPROVAL_HOLD_MS, APPROVAL_SCOPE_LABELS, approvalAllowsDeny, approvalChoiceAllowed, approvalScopes, clarifyAnswerValue,
  clarifyChoices, defaultApprovalScope, type ApprovalScope,
} from '../logic/conversation-content';
import { ChatDialog } from '../parts';
import { Fill } from './Fill';
import { Icon } from './Icon';

const HOLD_HEIGHT = 58;

function paperFor(theme: ReturnType<typeof useTheme>['theme'], accentColor?: string) {
  return theme.dark && accentColor ? mix(accentColor, theme.surface, 0.08) : theme.surface;
}

/** Paper 承認カード: eyebrow, description, readable command, offered-only scope segment, deny, hold-to-allow
 *  (720 ms) and the non-hold confirmation dialog. Both allow paths call the same `onAnswer` (parent revalidates
 *  the card and runs useStepUp for 常に). */
export function ApprovalPromptCard({ card, accentColor, onAnswer }: {
  card: CanonicalPendingPrompt;
  accentColor?: string;
  onAnswer: (choice: string) => Promise<boolean>;
}) {
  const { theme } = useTheme();
  const scopes = approvalScopes(card.choices);
  const canDeny = approvalAllowsDeny(card.choices);
  const [scope, setScope] = useState<ApprovalScope | undefined>(() => defaultApprovalScope(card.choices));
  const [busy, setBusy] = useState(false);
  const [pressing, setPressing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmScope, setConfirmScope] = useState<ApprovalScope | undefined>(undefined);
  const [holdWidth, setHoldWidth] = useState(0);
  const fill = useSharedValue(0);
  const lock = useRef(false);
  const holdActive = useRef(false);
  const confirmActive = useRef(false);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pressScope = useRef<ApprovalScope | undefined>(undefined);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const cardKey = [
    card.prompt_id, card.execution_generation, (card.choices ?? []).join(','), card.command ?? '', card.description ?? '',
  ].join('|');

  const resetHold = useCallback(() => {
    holdActive.current = false;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    setPressing(false);
    cancelAnimation(fill);
    fill.value = 0;
  }, [fill]);

  const cancelHold = useCallback(() => {
    if (!holdActive.current) return;
    holdActive.current = false;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    setPressing(false);
    cancelAnimation(fill);
    fill.value = withTiming(0, { duration: 220, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never });
  }, [fill]);

  const beginAnswer = useCallback((choice: string) => {
    if (lock.current || !approvalChoiceAllowed(card.choices, choice)) return false;
    lock.current = true;
    setBusy(true);
    void (async () => {
      let sent = false;
      try {
        sent = await onAnswer(choice);
      } catch {
        sent = false;
      }
      if (!alive.current) return;
      if (!sent) {
        lock.current = false;
        setBusy(false);
        resetHold();
      }
    })();
    return true;
  }, [card.choices, onAnswer, resetHold]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      holdActive.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = undefined;
      }
      cancelAnimation(fill);
    };
  }, [fill]);

  // A different prompt, generation or choice set owns this card now: cancel any hold / dialog and reset.
  useEffect(() => {
    resetHold();
    lock.current = false;
    confirmActive.current = false;
    setBusy(false);
    setConfirmOpen(false);
    setConfirmScope(undefined);
    const next = approvalScopes(card.choices);
    setScope((prev) => (prev && next.includes(prev) ? prev : defaultApprovalScope(card.choices)));
  }, [cardKey, resetHold]);

  // Leaving the app mid-hold must not approve when the timer wakes up.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') cancelHold();
    });
    return () => sub.remove();
  }, [cancelHold]);

  const disabled = busy || pressing;
  const canAllow = !!scope && approvalChoiceAllowed(card.choices, scope);
  const accent = accentColor ?? agentColor(AGENT_PALETTE[0].light, theme.dark);
  const onAccent = theme.dark ? theme.bg : theme.fg;

  const startHold = () => {
    if (lock.current || holdActive.current || confirmOpen || disabled) return;
    const current = scopeRef.current;
    if (!current || !approvalChoiceAllowed(card.choices, current)) return;
    holdActive.current = true;
    pressScope.current = current;
    setPressing(true);
    cancelAnimation(fill);
    fill.value = 0;
    fill.value = withTiming(1, { duration: APPROVAL_HOLD_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      if (!alive.current || lock.current || !holdActive.current) return;
      const chosen = pressScope.current;
      if (!chosen || chosen !== scopeRef.current || !approvalChoiceAllowed(card.choices, chosen)) {
        cancelHold();
        return;
      }
      holdActive.current = false;
      setPressing(false);
      if (!beginAnswer(chosen)) {
        resetHold();
        return;
      }
      fill.value = 1;
    }, APPROVAL_HOLD_MS);
  };

  const openConfirm = () => {
    if (lock.current || holdActive.current || busy) return;
    if (!scope || !approvalChoiceAllowed(card.choices, scope)) return;
    confirmActive.current = true;
    setConfirmScope(scope);
    setConfirmOpen(true);
  };
  const closeConfirm = () => {
    confirmActive.current = false;
    setConfirmOpen(false);
  };
  const confirmAllow = () => {
    if (!confirmActive.current) return;
    confirmActive.current = false;
    const chosen = confirmScope;
    setConfirmOpen(false);
    if (!chosen || lock.current || holdActive.current) return;
    if (!approvalChoiceAllowed(card.choices, chosen)) return;
    beginAnswer(chosen);
  };

  const fillStyle = useAnimatedStyle(() => ({
    width: Math.max(0, Math.min(1, fill.value)) * holdWidth,
  }));
  const label = pressing ? '押し続けてください' : '長押しで許可';
  const title = card.description?.trim() || 'コマンドの実行を許可しますか？';

  return (
    <View accessibilityLabel="承認の依頼"
      style={{ borderRadius: 26, paddingTop: 19, paddingHorizontal: 20, paddingBottom: canAllow || canDeny ? 12 : 19,
        backgroundColor: paperFor(theme, accentColor), boxShadow: theme.elevSoft }}>
      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>許可を待っています</Text>
      <Text accessibilityRole="header" style={{ marginTop: 3, ...fontStyle('700'), fontSize: 19, lineHeight: 27, color: theme.fg }}>
        {title}
      </Text>
      {card.command?.trim() ? (
        <Text selectable accessibilityLabel={`実行されるコマンド ${card.command}`}
          style={{ marginTop: 10, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.codebg,
            ...fontStyle('400', true), fontSize: 13, lineHeight: 22, color: theme.fg }}>
          {card.command}
        </Text>
      ) : null}
      {scopes.length ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="許可の範囲"
          style={{ flexDirection: 'row', marginTop: 14, padding: 4, borderRadius: 17, backgroundColor: theme.fill }}>
          {scopes.map((option) => {
            const on = option === scope;
            return (
              <Tap key={option} accessibilityRole="radio" accessibilityLabel={APPROVAL_SCOPE_LABELS[option]}
                accessibilityState={{ checked: on, disabled }} disabled={disabled}
                onPress={() => {
                  if (lock.current || holdActive.current) return;
                  hapticSelection();
                  setScope(option);
                }}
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
              onPress={() => {
                if (lock.current || holdActive.current) return;
                beginAnswer('deny');
              }}
              style={{ flex: 1, height: HOLD_HEIGHT, borderRadius: HOLD_HEIGHT / 2, backgroundColor: theme.fill2,
                alignItems: 'center', justifyContent: 'center', opacity: !canDeny || busy ? 0.6 : 1 }}>
              <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>拒否</Text>
            </Tap>
          ) : null}
          {canAllow ? (
            <Pressable
              accessible
              accessibilityRole="button"
              accessibilityLabel="長押しで許可"
              accessibilityHint="押し続けると許可します。長押しできない場合は「長押しせずに許可する」を使ってください"
              accessibilityState={{ disabled: disabled || !canAllow, busy }}
              disabled={disabled || !canAllow}
              onPressIn={startHold}
              onPressOut={cancelHold}
              onLayout={(e) => setHoldWidth(e.nativeEvent.layout.width)}
              style={{ flex: 1.6, height: HOLD_HEIGHT, borderRadius: HOLD_HEIGHT / 2, overflow: 'hidden',
                backgroundColor: theme.inv, opacity: !canAllow ? 0.5 : 1, transform: [{ scale: pressing ? 0.985 : 1 }] }}
            >
              <View pointerEvents="none" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.invfg }}>{label}</Text>
              </View>
              <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, overflow: 'hidden',
                backgroundColor: accent }, fillStyle]}>
                <View style={{ width: holdWidth, height: '100%', alignItems: 'center', justifyContent: 'center' }}>
                  <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: onAccent }}>{label}</Text>
                </View>
              </Animated.View>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Text style={{ marginTop: 12, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          この依頼に選べる操作はありません
        </Text>
      )}
      {canAllow ? (
        <Tap accessibilityRole="button" accessibilityLabel="長押しせずに許可する" accessibilityState={{ disabled }}
          disabled={disabled} onPress={openConfirm}
          style={{ minHeight: 44, marginTop: 4, marginBottom: -8, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>長押しせずに許可する</Text>
        </Tap>
      ) : null}

      <ChatDialog visible={confirmOpen} onClose={closeConfirm} title="この操作を許可しますか？" alert>
        <Text style={{ ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg }}>{title}</Text>
        {card.command?.trim() ? (
          <Text numberOfLines={3} style={{ marginTop: 4, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12,
            backgroundColor: theme.codebg, ...fontStyle('400', true), fontSize: 13, lineHeight: 21, color: theme.fg }}>
            {card.command}
          </Text>
        ) : null}
        <Text style={{ marginTop: 4, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
          {`範囲: ${confirmScope ? APPROVAL_SCOPE_LABELS[confirmScope] : ''}`}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <SecondaryButton label="キャンセル" onPress={closeConfirm} style={{ flex: 1 }} />
          <PrimaryButton label="許可する" disabled={!confirmOpen || !confirmScope || !approvalChoiceAllowed(card.choices, confirmScope)}
            onPress={confirmAllow} style={{ flex: 1, height: 48, borderRadius: 24 }} />
        </View>
      </ChatDialog>
    </View>
  );
}

/** Paper 質問カード: single/multi choices, その他, スキップ, keeping Bot Chat's clarify.respond wire format. */
export function ClarifyPromptCard({ card, whoName, accentColor, onAnswer }: {
  card: CanonicalPendingPrompt;
  whoName?: string;
  accentColor?: string;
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
  const cardKey = [
    card.prompt_id, card.execution_generation, card.question ?? '', (card.choices ?? []).join(','), multi ? 'multi' : 'single',
  ].join('|');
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
      style={{ borderRadius: 26, paddingTop: 19, paddingHorizontal: 20, paddingBottom: 16,
        backgroundColor: paperFor(theme, accentColor), boxShadow: theme.elevSoft }}>
      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
        {whoName ? `${whoName}からの質問` : '質問'}
      </Text>
      <Text accessibilityRole="header" style={{ marginTop: 3, ...fontStyle('700'), fontSize: 19, lineHeight: 27, color: theme.fg }}>
        {card.question || '確認したいことがあります'}
      </Text>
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
    </View>
  );
}
