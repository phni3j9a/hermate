// コマンドの承認 (design/mock agent.js 「できること」): one agent's approvals.mode, used by all of its conversations.
// Turning the check off always asks first, then runs the existing device check and refuses a changed target.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { AppIcon, BottomSheet, ConfirmDialog, PressableRow } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { fontStyle, useTheme } from '../../theme';
import { getProfileApprovalMode } from '../chat/logic/api';
import {
  APPROVAL_OPTIONS, approvalModeLabel, approvalOffBody, approvalOffTitle, approvalScope, needsOffConfirmation,
  resolveApprovalState, type ApprovalMode,
} from '../chat/logic/model-controls';
import { changeApprovalMode } from '../chat/logic/model-controls-actions';
import { useStepUp } from '../lock/use-step-up';
import { CardRow } from './bot-parts';

const ICON = { smart: 'sparkles', manual: 'hand', off: 'shield-ban' } as const satisfies Record<ApprovalMode, string>;

export function ApprovalRow({ profile, agentName, connected, disabled, first, notify }: {
  profile: string;
  agentName: string;
  connected: boolean;
  disabled?: boolean;
  first?: boolean;
  /** Says a change or why it failed. */
  notify: (text: string) => void;
}) {
  const client = useHermesClient();
  const authorize = useStepUp(client, profile, connected);
  const { theme } = useTheme();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [mode, setMode] = useState<ApprovalMode | null>(null);
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const seq = useRef(0);
  const alive = useRef(true);
  // Re-read after the device check, so a target change cannot inherit the authorization.
  const target = useRef({ profile, agentName, connected });
  target.current = { profile, agentName, connected };

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; ++seq.current; };
  }, []);

  const load = async () => {
    const n = ++seq.current;
    setStatus('loading');
    try {
      const value = await getProfileApprovalMode(client, profile);
      if (!alive.current || n !== seq.current) return;
      setMode(value);
      setStatus('ready');
    } catch {
      if (alive.current && n === seq.current) setStatus('error');
    }
  };
  useEffect(() => {
    setMode(null);
    setOpen(false);
    setConfirmOff(false);
    if (connected) void load();
    else ++seq.current;
  }, [connected, profile]);

  // Returning from another screen (for example Config after changing approvals.mode) reads the value again.
  const loadRef = useRef(load);
  loadRef.current = load;
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const leftOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (leftOnce.current && connectedRef.current) void loadRef.current();
    return () => { leftOnce.current = true; };
  }, []));

  const state = resolveApprovalState({ connected, loading: status === 'loading', error: status === 'error' ? true : null, mode });
  const ready = state.kind === 'ready';

  const apply = async (next: ApprovalMode) => {
    if (pending || !ready) return;
    setOpen(false);
    setPending(true);
    const stillTarget = () => alive.current && target.current.profile === profile
      && target.current.agentName === agentName && target.current.connected;
    // Turning the prompts off for a whole agent is at least as sensitive as “always allow”.
    if (next === 'off' && !await authorize(`${agentName}のコマンドの承認をオフにする`, stillTarget) || !stillTarget()) {
      if (alive.current) setPending(false);
      return;
    }
    const outcome = await changeApprovalMode(client, profile, next);
    if (!alive.current) return;
    if (outcome.value) {
      setMode(outcome.value);
      setStatus('ready');
    } else setStatus('error');
    setPending(false);
    notify(outcome.ok ? `「${approvalModeLabel(outcome.value)}」に変更しました` : outcome.message);
  };
  const choose = (next: ApprovalMode) => {
    if (!ready || pending) return;
    setOpen(false);
    if (needsOffConfirmation(state.mode, next)) setConfirmOff(true);
    else if (next !== state.mode) void apply(next);
  };

  return (
    <>
      <CardRow paper first={first} icon="shield" label="コマンドの承認" disabled={disabled}
        value={ready ? approvalModeLabel(state.mode) : state.kind === 'loading' ? '…' : state.kind === 'error' ? '再読み込み' : '—'}
        onPress={!connected || pending || state.kind === 'loading' ? undefined : ready ? () => setOpen(true) : () => void load()} />
      <BottomSheet visible={open && ready} onClose={() => setOpen(false)} title="コマンドの承認">
        <Text style={{ paddingHorizontal: 4, paddingBottom: 10, fontSize: 14, lineHeight: 21, ...fontStyle(), color: theme.fg2 }}>
          {approvalScope(agentName)}
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="コマンドの承認">
          {APPROVAL_OPTIONS.map(({ mode: value, label, description }, i) => {
            const on = ready && state.mode === value;
            return (
              <PressableRow key={value} accessibilityRole="radio" accessibilityLabel={`${label}、${description}`}
                accessibilityState={{ checked: on, disabled: pending }} haptic="selection" disabled={pending} onPress={() => choose(value)}
                style={{ minHeight: 58, paddingVertical: 9, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 12,
                  borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
                <AppIcon name={ICON[value]} size={20} strokeWidth={2} color={theme.fg} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={{ fontSize: 16, lineHeight: 22, ...fontStyle('700'), color: theme.fg }}>{label}</Text>
                  <Text style={{ fontSize: 14, lineHeight: 20, ...fontStyle(), color: theme.fg2 }}>{description}</Text>
                </View>
                <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? theme.inv : theme.fg2,
                  alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.inv }} /> : null}
                </View>
              </PressableRow>
            );
          })}
        </View>
      </BottomSheet>
      <ConfirmDialog visible={confirmOff && ready} title={approvalOffTitle()} body={approvalOffBody(agentName)}
        confirmLabel="確認しない" confirmIcon="shield-ban"
        onCancel={() => { setConfirmOff(false); setOpen(true); }}
        onConfirm={() => { setConfirmOff(false); void apply('off'); }} />
    </>
  );
}
