// The two-row Fast / Approve card at the top of a chat's ModelPicker. Shown only with chat context (main or
// side /model; never Settings' app default or BotDetail / BotEdit). Fast is session-scoped; Approve is the
// Agent's profile-wide approvals.mode and changing to Off always asks first. Card reads are independent of
// the model list: their loading/failure never blocks the list, and a failure offers its own retry.
import React, { useEffect, useRef, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import {
  AppIcon, AppSwitch, Card, ConfirmDialog, FloatingPopover, PillButton, PressableRow, Separator, Spinner,
  type FloatingPopoverProps,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import type { ModelPickerChatContext } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { getProfileApprovalMode, getSessionFast } from './logic/api';
import {
  APPROVAL_OPTIONS, approvalModeLabel, approvalOffBody, approvalOffTitle, approvalRowSub, approvalScope,
  needsOffConfirmation, resolveApprovalState, resolveFastState,
  type ApprovalMode, type SessionFast,
} from './logic/model-controls';
import { changeApprovalMode, changeSessionFast } from './logic/model-controls-actions';
import { InlineNotice } from './thread/ChatBanner';
import { Fill } from './thread/Fill';

type ApproveIcon = 'sparkles' | 'hand' | 'shield-ban';
const APPROVAL_ICON: Record<ApprovalMode, ApproveIcon> = {
  smart: 'sparkles',
  manual: 'hand',
  off: 'shield-ban',
};

export function ModelControlsCard({ chat, agentName, connected, modelKey = '' }: {
  chat: ModelPickerChatContext;
  agentName: string;
  connected: boolean;
  /** Changes when the picker's effective model changes, so the route's fast options are re-read. */
  modelKey?: string;
}) {
  const client = useHermesClient();
  const authorize = useStepUp(client, chat.profile, connected);
  const { theme } = useTheme();
  const { width: screenW } = useWindowDimensions();
  const menuWidth = Math.min(370, Math.max(260, screenW - 32));

  // ---- Fast: session-scoped service tier ----
  const canLoadFast = connected && !chat.draft && !!chat.sessionId;
  const [fastStatus, setFastStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(canLoadFast ? 'loading' : 'idle');
  const [fastResult, setFastResult] = useState<SessionFast | null>(null);
  const [fastError, setFastError] = useState<unknown>(null);
  const [fastPending, setFastPending] = useState(false);
  const fastSeq = useRef(0);

  // ---- Approve: profile-wide approvals.mode ----
  const [approveStatus, setApproveStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(connected ? 'loading' : 'idle');
  const [approvalMode, setApprovalMode] = useState<ApprovalMode | null>(null);
  const [approveError, setApproveError] = useState<unknown>(null);
  const [approvePending, setApprovePending] = useState(false);
  const approveSeq = useRef(0);

  const [notice, setNotice] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState<FloatingPopoverProps['anchor']>();
  const [confirmOff, setConfirmOff] = useState(false);
  const approveRowRef = useRef<React.ComponentRef<typeof View>>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++fastSeq.current;
      ++approveSeq.current;
    };
  }, []);

  const loadFast = async () => {
    if (!connected || chat.draft || !chat.sessionId) return;
    const seq = ++fastSeq.current;
    setFastStatus('loading');
    setFastError(null);
    try {
      const result = await getSessionFast(client, chat.profile, chat.sessionId);
      if (!alive.current || seq !== fastSeq.current) return;
      setFastResult(result);
      setFastStatus('ready');
    } catch (e) {
      if (!alive.current || seq !== fastSeq.current) return;
      setFastError(e);
      setFastStatus('error');
    }
  };
  const loadApprove = async () => {
    if (!connected) return;
    const seq = ++approveSeq.current;
    setApproveStatus('loading');
    setApproveError(null);
    try {
      const mode = await getProfileApprovalMode(client, chat.profile);
      if (!alive.current || seq !== approveSeq.current) return;
      setApprovalMode(mode);
      setApproveStatus('ready');
    } catch (e) {
      if (!alive.current || seq !== approveSeq.current) return;
      setApproveError(e);
      setApproveStatus('error');
    }
  };

  useEffect(() => {
    if (!connected || chat.draft || !chat.sessionId) {
      setFastStatus('idle');
      setFastResult(null);
      setFastError(null);
      return;
    }
    void loadFast();
  }, [connected, chat.draft, chat.profile, chat.sessionId, modelKey]);

  useEffect(() => {
    if (!connected) {
      setConfirmOff(false);
      setMenuOpen(false);
      setApproveStatus('idle');
      setApprovalMode(null);
      setApproveError(null);
      return;
    }
    void loadApprove();
  }, [connected, chat.profile]);

  const fastState = resolveFastState({
    connected,
    draft: !!chat.draft,
    sessionId: chat.sessionId,
    loading: fastStatus === 'loading' || (fastStatus === 'idle' && canLoadFast),
    error: fastStatus === 'error' ? (fastError ?? true) : null,
    result: fastStatus === 'ready' ? fastResult : null,
  });
  const approvalState = resolveApprovalState({
    connected,
    loading: approveStatus === 'loading' || (approveStatus === 'idle' && connected),
    error: approveStatus === 'error' ? (approveError ?? true) : null,
    mode: approveStatus === 'ready' ? approvalMode : null,
  });

  const toggleFast = async (on: boolean) => {
    if (fastState.kind !== 'ready' || fastPending || !chat.sessionId) return;
    setNotice(null);
    setFastPending(true);
    // Share fastSeq with loadFast so the post-write re-read cannot overwrite a newer model's options.
    const seq = ++fastSeq.current;
    const outcome = await changeSessionFast(client, chat.profile, chat.sessionId, on);
    if (!alive.current) return;
    if (seq === fastSeq.current) {
      if (outcome.ok) {
        setFastResult(outcome.value);
        setFastStatus('ready');
      } else if (outcome.value) {
        setFastResult(outcome.value);
        setFastStatus('ready');
        setNotice(outcome.message);
      } else {
        setFastError(outcome.message);
        setFastStatus('error');
        setNotice(outcome.message);
      }
    }
    setFastPending(false);
  };

  const applyApproval = async (next: ApprovalMode) => {
    if (approvePending || approvalState.kind !== 'ready') return;
    setMenuOpen(false);
    setNotice(null);
    setApprovePending(true);
    // Disabling prompts for the entire profile is at least as sensitive as “always allow”.
    if (next === 'off' && !await authorize(`${agentName}のコマンド承認をオフにする`)) {
      if (alive.current) setApprovePending(false);
      return;
    }
    const outcome = await changeApprovalMode(client, chat.profile, next);
    if (!alive.current) return;
    if (outcome.ok) {
      setApprovalMode(outcome.value);
      setApproveStatus('ready');
    } else if (outcome.value) {
      setApprovalMode(outcome.value);
      setApproveStatus('ready');
      setNotice(outcome.message);
    } else {
      setApproveError(outcome.message);
      setApproveStatus('error');
      setNotice(outcome.message);
    }
    setApprovePending(false);
  };

  const chooseApproval = (mode: ApprovalMode) => {
    if (approvalState.kind !== 'ready' || approvePending) return;
    setMenuOpen(false);
    if (needsOffConfirmation(approvalState.mode, mode)) {
      setConfirmOff(true);
      return;
    }
    if (mode === approvalState.mode) return;
    void applyApproval(mode);
  };

  const openApproveMenu = () => {
    if (approvalState.kind !== 'ready' || approvePending) return;
    approveRowRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
      setMenuOpen(true);
    });
  };

  const retryCards = () => {
    if (fastState.kind === 'error') void loadFast();
    if (approvalState.kind === 'error') void loadApprove();
  };

  const fastReady = fastState.kind === 'ready';
  const fastOn = fastReady ? fastState.on : false;
  const fastDim = !fastReady;
  const approveReady = approvalState.kind === 'ready';
  const approveLabel = approveReady ? approvalModeLabel(approvalState.mode) : approvalState.kind === 'loading' ? '' : '—';
  const showRetry = fastState.kind === 'error' || approvalState.kind === 'error';

  return (
    <View style={{ marginBottom: 8 }}>
      <Card>
        <View style={{ minHeight: 64, paddingLeft: 16, paddingRight: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ opacity: fastDim ? 0.5 : 1 }}>
            <AppIcon name="zap" size={20} strokeWidth={2} color={fastReady && fastOn ? theme.yellow : theme.fg2}
              fill={fastReady && fastOn ? theme.yellow : 'none'} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 16, lineHeight: 22, ...fontStyle('500'), color: theme.fg, opacity: fastDim ? 0.5 : 1 }}>Fast</Text>
            <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle(), color: theme.fg2 }}>{fastState.sub}</Text>
          </View>
          <AppSwitch label={`Fast、${fastState.sub}`} value={fastOn} disabled={!fastReady || fastPending}
            onValueChange={(on) => void toggleFast(on)} />
        </View>
        <Separator left={48} />
        <View ref={approveRowRef} collapsable={false}>
          <PressableRow
            accessibilityRole="button"
            accessibilityLabel={`Approve、${approvalRowSub(agentName)}${approveLabel ? `、${approveLabel}` : ''}`}
            accessibilityState={{ expanded: menuOpen, disabled: !approveReady || approvePending }}
            disabled={!approveReady || approvePending}
            onPress={openApproveMenu}
            style={[
              { minHeight: 64, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
              menuOpen ? { backgroundColor: theme.codebg } : null,
            ]}
          >
            <AppIcon name="shield-check" size={20} strokeWidth={2} color={theme.fg2} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 16, lineHeight: 22, ...fontStyle('500'), color: theme.fg }}>Approve</Text>
              <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle(), color: theme.fg2 }}>
                {approvalState.kind === 'disabled' ? approvalState.sub : approvalRowSub(agentName)}
              </Text>
            </View>
            {approvalState.kind === 'loading' || approvePending ? (
              <View style={{ width: 52, height: 44, alignItems: 'center', justifyContent: 'center' }}><Spinner size={16} /></View>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 15, lineHeight: 20, ...fontStyle(), color: theme.fg2 }}>{approveLabel}</Text>
                <View style={{ transform: [{ rotate: menuOpen ? '180deg' : '0deg' }] }}>
                  <AppIcon name="chevron-down" size={16} strokeWidth={2.2} color={theme.fg2} />
                </View>
              </View>
            )}
          </PressableRow>
        </View>
        {showRetry ? (
          <>
            <Separator left={16} />
            <View style={{ minHeight: 52, paddingLeft: 16, paddingRight: 8, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <AppIcon name="circle-alert" size={16} strokeWidth={2.2} color={theme.red} />
              <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, ...fontStyle(), color: theme.fg2 }}>設定を読み込めませんでした</Text>
              <PillButton label="再読み込み" icon="refresh-cw" onCard onPress={retryCards}
                accessibilityLabel="Fast と Approve の設定を再読み込み" />
            </View>
          </>
        ) : null}
      </Card>

      {notice ? (
        <View style={{ marginTop: 8 }}>
          <InlineNotice message={notice} onDismiss={() => setNotice(null)} />
        </View>
      ) : null}

      <FloatingPopover visible={menuOpen && approveReady} onClose={() => setMenuOpen(false)} anchor={anchor} align="right"
        width={menuWidth} accessibilityLabel="コマンドの承認">
        <View style={{ padding: 6 }}>
          <Text accessibilityRole="header"
            style={{ fontSize: 15, lineHeight: 22, ...fontStyle('600'), color: theme.fg, paddingTop: 10, paddingHorizontal: 12, paddingBottom: 1 }}>
            コマンドの承認
          </Text>
          <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle(), color: theme.fg2, paddingHorizontal: 12, paddingBottom: 12 }}>
            {approvalScope(agentName)}
          </Text>
          <View style={{ height: 1, marginHorizontal: 12, marginBottom: 4, backgroundColor: theme.line }} />
          <View accessibilityRole="radiogroup" accessibilityLabel="コマンドの承認">
            {APPROVAL_OPTIONS.map(({ mode, label, description }) => {
              const selected = approvalState.kind === 'ready' && approvalState.mode === mode;
              return (
                <PressableRow key={mode} accessibilityRole="radio" accessibilityLabel={`${label}、${description}`}
                  accessibilityState={{ checked: selected, disabled: approvePending }} haptic="selection"
                  disabled={approvePending} onPress={() => chooseApproval(mode)}
                  style={{ minHeight: 56, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 15, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {selected ? <Fill radius={15} color={theme.fill} /> : null}
                  <AppIcon name={APPROVAL_ICON[mode]} size={20} strokeWidth={2} color={theme.fg} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ fontSize: 15, lineHeight: 22, ...fontStyle('600'), color: theme.fg }}>{label}</Text>
                    <Text style={{ fontSize: 13, lineHeight: 19, ...fontStyle(), color: theme.fg2 }}>{description}</Text>
                  </View>
                  <View style={{ width: 18, opacity: selected ? 1 : 0 }}>
                    <AppIcon name="check" size={18} strokeWidth={2.5} color={theme.fg} />
                  </View>
                </PressableRow>
              );
            })}
          </View>
        </View>
      </FloatingPopover>

      <ConfirmDialog visible={confirmOff && approveReady} title={approvalOffTitle()} body={approvalOffBody(agentName)}
        confirmLabel="オフにする" confirmIcon="shield-ban"
        onCancel={() => { setConfirmOff(false); setMenuOpen(true); }}
        onConfirm={() => { setConfirmOff(false); void applyApproval('off'); }} />
    </View>
  );
}
