// 高速化（Fast） in a conversation's ModelPicker: this session's service tier. Its read is independent of the model
// list: loading or failing never blocks the list, and a failure offers its own retry.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AppIcon, AppSwitch, PillButton } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import type { ModelPickerChatContext } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { getSessionFast } from './logic/api';
import { resolveFastState, type SessionFast } from './logic/model-controls';
import { changeSessionFast } from './logic/model-controls-actions';
import { InlineNotice } from './thread/ChatBanner';

export function FastRow({ chat, connected, modelKey = '' }: {
  chat: ModelPickerChatContext;
  connected: boolean;
  /** Changes when the picker's effective model changes, so the route's fast options are re-read. */
  modelKey?: string;
}) {
  const client = useHermesClient();
  const { theme } = useTheme();
  const canLoad = connected && !chat.draft && !!chat.sessionId;
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(canLoad ? 'loading' : 'idle');
  const [result, setResult] = useState<SessionFast | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const seq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; ++seq.current; };
  }, []);

  const load = async () => {
    if (!connected || chat.draft || !chat.sessionId) return;
    const n = ++seq.current;
    setStatus('loading');
    setError(null);
    try {
      const value = await getSessionFast(client, chat.profile, chat.sessionId);
      if (!alive.current || n !== seq.current) return;
      setResult(value);
      setStatus('ready');
    } catch (e) {
      if (!alive.current || n !== seq.current) return;
      setError(e);
      setStatus('error');
    }
  };

  useEffect(() => {
    if (!canLoad) {
      setStatus('idle');
      setResult(null);
      setError(null);
      return;
    }
    void load();
  }, [connected, chat.draft, chat.profile, chat.sessionId, modelKey]);

  const state = resolveFastState({
    connected,
    draft: !!chat.draft,
    sessionId: chat.sessionId,
    loading: status === 'loading' || (status === 'idle' && canLoad),
    error: status === 'error' ? (error ?? true) : null,
    result: status === 'ready' ? result : null,
  });

  const toggle = async (next: boolean) => {
    if (state.kind !== 'ready' || pending || !chat.sessionId) return;
    setNotice(null);
    setPending(true);
    // Share seq with load so the post-write re-read cannot overwrite a newer model's options.
    const n = ++seq.current;
    const outcome = await changeSessionFast(client, chat.profile, chat.sessionId, next);
    if (!alive.current) return;
    if (n === seq.current) {
      if (outcome.value) {
        setResult(outcome.value);
        setStatus('ready');
      } else {
        setError(outcome.ok ? null : outcome.message);
        setStatus('error');
      }
      if (!outcome.ok) setNotice(outcome.message);
    }
    setPending(false);
  };

  const ready = state.kind === 'ready', on = ready && state.on;
  return (
    <View>
      <View style={{ minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ opacity: ready ? 1 : 0.5 }}>
          <AppIcon name="zap" size={20} strokeWidth={2} color={on ? theme.fg : theme.fg2} fill={on ? theme.fg : 'none'} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: 16, lineHeight: 23, ...fontStyle('700'), color: ready ? theme.fg : theme.fg2 }}>高速化（Fast）</Text>
          <Text style={{ fontSize: 14, lineHeight: 21, ...fontStyle(), color: theme.fg2 }}>{state.sub}</Text>
        </View>
        {state.kind === 'error' ? (
          <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void load()} accessibilityLabel="Fast の設定を再読み込み" />
        ) : (
          <AppSwitch label={`高速化（Fast）、${state.sub}`} value={on} disabled={!ready || pending} onValueChange={(next) => void toggle(next)} />
        )}
      </View>
      {notice ? <InlineNotice message={notice} onDismiss={() => setNotice(null)} /> : null}
    </View>
  );
}
