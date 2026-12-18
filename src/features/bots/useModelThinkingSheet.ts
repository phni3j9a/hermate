// Controller for the Model & Thinking quick sheet (#170). It owns the sheet's open/confirm/pending state and all
// writes, and returns ONE object (ModelThinkingSheet) the sheet component renders from. No JSX or styles here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ModelOptionsResult } from '../../hermes/vendor/gateway-contract.generated';
import type { ModelRef } from '../../storage/model-ref';
import type { ReasoningLevel } from '../../storage/prefs-store';
import {
  getProfileReasoning, getSessionFast, getSessionYolo, setProfileReasoning, setSessionReasoning,
  setSessionServiceTier, setSessionYolo, shortModelName, type ChatTransport,
} from '../chat/logic/api';
import { saveAgentModel } from '../chat/logic/agent-model';
import { resolveBotModel } from '../chat/logic/bot-model';
import { resolveProvider } from '../chat/logic/model-list';
import { friendlyError } from '../chat/thread/format';
import { guardMessage } from './guard-message';
import type { ConversationDraftModel } from './conversation';
import {
  buildModelSheetView, confirmApproveWrite, invalidateApproveProbe, resetApproveProbe, settleApproveProbe,
  startApproveProbe, thinkingLabel, toggledThinking,
  type ApproveProbeState, type ModelThinkingSheet, type SheetConfirm, type SheetLiveInfo, type SheetScope,
} from './model-sheet';
import { liveBotSession } from './use-bot';

export type { ModelThinkingSheet } from './model-sheet';

/** The `useModelOptions` shape the sheet reads (options list plus its reload helpers). */
export interface ModelSheetOptions extends ModelOptionsResult {
  ready: boolean;
  error?: string | null;
  refreshAfterBotSave(choice: ModelRef): Promise<unknown>;
}

export interface ModelThinkingSheetInput {
  /** Effective write scope: main chat → agent, side chat → session, unsent draft → draft (promoted draft → session). */
  scope: SheetScope;
  /** Trigger visibility: writable, not edit-resend, ready (archived/read-only/test-guard states are false). */
  available: boolean;
  profile: string;
  /** The open conversation's runtime session id (null while a draft has no session). */
  sessionId: string | null;
  /** Model/provider from the session snapshot (main/side). */
  model: string | null;
  provider: string | null;
  /** The Agent's profile row (Agent default model resolution). */
  profileRow?: { model?: string | null; provider?: string | null } | null;
  options: ModelSheetOptions;
  /** Live session settings from the snapshot + session.info. */
  live: SheetLiveInfo;
  setLive: React.Dispatch<React.SetStateAction<SheetLiveInfo>>;
  favorites: readonly ModelRef[];
  /** Draft's local override and its saver (shell state). */
  draftModel?: ConversationDraftModel;
  saveDraftModel: (next: ConversationDraftModel | undefined) => void;
  /** Shared apply functions also used by the existing /model picker handoff. */
  applyDraftModel: (model: string, provider: string) => Promise<boolean>;
  applySessionModel: (model: string, provider: string) => Promise<boolean>;
  /** Existing model picker routes (main → ModelPicker bot, side/draft → session handoff picker). */
  openAllModels: () => void;
  /** Keep the conversation's model/provider state in step after an Agent-default change. */
  onModelChange?: (model: string, provider: string) => void;
  fence: React.MutableRefObject<{ revision: number | null; generation: number | null }>;
  toast: (message: string) => void;
  client: ChatTransport;
  refreshProfiles: () => Promise<unknown>;
  /** Re-read the open conversation when a CAS fence may have moved (same as branch conflicts). */
  refreshSession?: () => void;
  /** Optional step-up auth guard (same policy as "always allow" tool approvals) before enabling session YOLO. */
  authorizeApprove?: (message: string, valid: () => boolean) => Promise<boolean>;
}

const errorText = (e: unknown) => {
  const friendly = friendlyError(String(e));
  return friendly === '問題が起きました。もう一度試してください' ? guardMessage(e) : friendly;
};

/**
 * The Model & Thinking sheet controller for one BotConversation. Scope rules mirror `/model` exactly:
 * main = Agent default (`setBotModel` / `setProfileReasoning`), side = this conversation only (`session.mutate`
 * model/reasoning), draft = local draft state passed to `createChat`'s reasoning on first send. Fast and Approve
 * are session-scoped `config.set` writes; enabling Approve (YOLO) requires the returned confirmation first.
 */
export function useModelThinkingSheet(input: ModelThinkingSheetInput): ModelThinkingSheet {
  const {
    scope, available, profile, sessionId, model, provider, profileRow, options, live, setLive, favorites,
    draftModel, saveDraftModel, applyDraftModel, applySessionModel, openAllModels, onModelChange, fence, toast,
    client, refreshProfiles, refreshSession, authorizeApprove,
  } = input;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const [open, setOpenState] = useState(false);
  const [confirm, setConfirm] = useState<SheetConfirm | null>(null);
  const [busy, setBusy] = useState(0);
  const pendingRef = useRef(false);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const lastOnRef = useRef<ReasoningLevel | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [yoloKnown, setYoloKnown] = useState(false);
  const [probeNonce, setProbeNonce] = useState(0);
  const probeRef = useRef<ApproveProbeState>({ token: 0, sessionId: null, known: false });
  const fastProbeSeq = useRef(0);

  const pending = busy > 0;

  const setOpen = useCallback((next: boolean) => {
    if (!next) setConfirm(null);
    if (next) {
      // Opening always starts unconfirmed until the live probe answers (a stale snapshot must not assert off).
      probeRef.current = resetApproveProbe(probeRef.current);
      fastProbeSeq.current++;
      setYoloKnown(false);
      setProbeNonce((n) => n + 1);
    }
    setOpenState(next);
  }, []);

  useEffect(() => { if (!available) { setOpenState(false); setConfirm(null); } }, [available]);

  const run = useCallback((task: () => Promise<void>) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setBusy((n) => n + 1);
    const next = queueRef.current.then(task, task).catch((e) => { toast(errorText(e)); });
    queueRef.current = next.then(() => {
      pendingRef.current = false;
      setBusy((n) => Math.max(0, n - 1));
    });
  }, [toast]);

  // Agent default model (resolveBotModel over model.options + profile row, exactly like BotDetail).
  const agentDefault = useMemo(() => {
    const resolved = resolveBotModel(
      { ...options, ready: options.ready, error: options.error ?? null },
      profileRow ?? undefined,
    );
    return resolved.state === 'selected' ? resolved.choice : null;
  }, [options.providers, options.model, options.provider, options.ready, options.error, profileRow]);

  // The conversation's effective current model/provider.
  let currentModel: string | undefined;
  let currentProvider: string | undefined;
  if (scope === 'draft') {
    currentModel = draftModel?.model ?? agentDefault?.model ?? options.model;
    currentProvider = draftModel?.model ? draftModel.provider : agentDefault?.provider ?? options.provider;
  } else if (scope === 'agent') {
    currentModel = agentDefault?.model ?? model ?? options.model ?? undefined;
    currentProvider = agentDefault?.provider ?? provider ?? options.provider ?? undefined;
  } else {
    currentModel = model ?? undefined;
    currentProvider = provider ?? undefined;
  }
  if (currentModel && !currentProvider) currentProvider = resolveProvider(options, { model: currentModel }) ?? undefined;

  const draftOverride = scope === 'draft' && !!draftModel && (!!draftModel.model || draftModel.reasoning !== undefined);
  const reasoning = (scope === 'draft' ? draftModel?.reasoning ?? live.reasoning : live.reasoning) ?? null;

  useEffect(() => {
    if (reasoning && reasoning !== 'off') lastOnRef.current = reasoning;
  }, [reasoning]);

  // Main chat (and a draft's initial value): fall back to the profile's reasoning when the snapshot has none.
  useEffect(() => {
    if (scope === 'session' || live.reasoning !== undefined) return;
    let alive = true;
    const sessionArg = scope === 'agent' ? liveBotSession.get(profile) ?? sessionId ?? undefined : undefined;
    getProfileReasoning(client, profile, sessionArg).then((value) => {
      if (alive && value) setLive((prev) => prev.reasoning === undefined ? { ...prev, reasoning: value } : prev);
    }).catch(() => {});
    return () => { alive = false; };
  }, [scope, profile, client, sessionId, live.reasoning, setLive]);

  // Each time the sheet opens (or its live runtime id changes), reconfirm the session-scoped Approve/Fast state:
  // after a gateway restart the snapshot's yolo can read false while the persisted bypass is restored only by
  // `config.get yolo`. Until the answer lands (or when it fails) Approve stays unknown/disabled, never "off".
  useEffect(() => {
    if (!open) return;
    if (scope === 'draft' || !sessionId) {
      probeRef.current = startApproveProbe(probeRef.current, null).state;
      fastProbeSeq.current++;
      setYoloKnown(false);
      return;
    }
    const id = sessionId;
    const started = startApproveProbe(probeRef.current, id);
    probeRef.current = started.state;
    setYoloKnown(false);
    const fastToken = ++fastProbeSeq.current;
    void getSessionYolo(client, id, profile).then((value) => {
      const next = settleApproveProbe(probeRef.current, started.token, id, value);
      if (next === probeRef.current) return;
      probeRef.current = next;
      setYoloKnown(next.known);
      if (value !== null) setLive((prev) => ({ ...prev, yolo: value }));
    }, () => { /* stay unknown */ });
    void getSessionFast(client, id, profile).then((tier) => {
      if (fastToken !== fastProbeSeq.current || !tier) return;
      setLive((prev) => ({ ...prev, serviceTier: tier, fast: tier === 'fast' || tier === 'ultrafast' }));
    }, () => {});
    return () => {
      if (probeRef.current.token === started.token) probeRef.current = invalidateApproveProbe(probeRef.current);
      if (fastProbeSeq.current === fastToken) fastProbeSeq.current++;
    };
  }, [open, probeNonce, scope, sessionId, profile, client, setLive]);

  const view = buildModelSheetView({
    scope, options, current: { model: currentModel, provider: currentProvider }, agentDefault, reasoning,
    fast: live.fast, serviceTier: live.serviceTier, yolo: live.yolo, yoloKnown, approvalMode: live.approvalMode,
    favorites, hasDraftOverride: draftOverride,
  });

  const writeAgentReasoning = useCallback(async (level: ReasoningLevel) => {
    const before = liveRef.current.reasoning;
    setLive((prev) => ({ ...prev, reasoning: level }));
    try {
      await setProfileReasoning(client, profile, level, liveBotSession.get(profile) ?? sessionId ?? undefined);
    } catch (e) {
      setLive((prev) => ({ ...prev, reasoning: before }));
      throw e;
    }
  }, [client, profile, sessionId, setLive]);

  const writeSessionReasoning = useCallback(async (level: ReasoningLevel) => {
    const id = sessionId;
    if (!id) throw Error('セッション情報を取得できません');
    const before = liveRef.current.reasoning;
    setLive((prev) => ({ ...prev, reasoning: level }));
    try {
      const r = await setSessionReasoning(client, id, level, { ...fence.current }, profile);
      if (typeof r?.revision === 'number') fence.current.revision = r.revision;
      if (typeof r?.execution_generation === 'number') fence.current.generation = r.execution_generation;
    } catch (e) {
      setLive((prev) => ({ ...prev, reasoning: before }));
      throw e;
    }
  }, [client, profile, sessionId, fence, setLive]);

  const writeSessionFast = useCallback(async (on: boolean) => {
    const id = sessionId;
    if (!id) throw Error('セッション情報を取得できません');
    const before = { fast: liveRef.current.fast, serviceTier: liveRef.current.serviceTier };
    fastProbeSeq.current++;
    setLive((prev) => ({ ...prev, fast: on, serviceTier: on ? 'fast' : 'normal' }));
    try {
      await setSessionServiceTier(client, id, on, profile);
    } catch (e) {
      setLive((prev) => ({ ...prev, ...before }));
      throw e;
    }
  }, [client, profile, sessionId, setLive]);

  const writeSessionYolo = useCallback(async (on: boolean) => {
    const id = sessionId;
    if (!id) throw Error('セッション情報を取得できません');
    const before = liveRef.current.yolo;
    // A local write confirms this session and invalidates any probe that started before it.
    probeRef.current = confirmApproveWrite(probeRef.current, id);
    setYoloKnown(probeRef.current.known);
    setLive((prev) => ({ ...prev, yolo: on }));
    try {
      await setSessionYolo(client, id, on, profile);
    } catch (e) {
      setLive((prev) => ({ ...prev, yolo: before }));
      throw e;
    }
  }, [client, profile, sessionId, setLive]);

  async function applyAgentModel(ref: ModelRef, confirmExpensive: boolean) {
    const result = await saveAgentModel(client, profile, ref, optionsRef.current, {
      confirmExpensive,
      sessionId: liveBotSession.get(profile) ?? sessionId ?? undefined,
      currentReasoning: liveRef.current.reasoning,
      onReasoningWrite: (level) => setLive((prev) => ({ ...prev, reasoning: level })),
      onReasoningRollback: (previous) => setLive((prev) => ({ ...prev, reasoning: previous ?? undefined })),
    });
    if (!result.ok) {
      setConfirm({
        title: 'モデルを変更しますか？',
        message: result.confirmMessage,
        confirmLabel: '変更',
        onConfirm: () => { setConfirm(null); run(() => applyAgentModel(ref, true)); },
        onCancel: () => setConfirm(null),
      });
      return;
    }
    if (result.clamped && !result.effortFailed && result.clamped !== 'off') lastOnRef.current = result.clamped;
    onModelChange?.(ref.model, ref.provider);
    await Promise.allSettled([optionsRef.current.refreshAfterBotSave(ref), refreshProfiles()]);
    toast(result.effortFailed ? 'モデルは変更しました。思考の設定は変更できませんでした'
      : `Agent の既定モデルを ${shortModelName(ref.model)} に変更しました${result.clamped ? `、思考を ${thinkingLabel(result.clamped)} に変更しました` : ''}`);
  }

  function selectEffort(level: ReasoningLevel): void {
    if (!available || pendingRef.current) return;
    if (!view.thinking.supported || !view.thinking.levels.includes(level)) return;
    if (level === reasoning) return;
    run(async () => {
      const prevLast = lastOnRef.current;
      if (level !== 'off') lastOnRef.current = level;
      try {
        if (scope === 'draft') saveDraftModel({ ...(draftModel ?? {}), reasoning: level });
        else if (scope === 'agent') await writeAgentReasoning(level);
        else await writeSessionReasoning(level);
      } catch (e) {
        lastOnRef.current = prevLast;
        if (scope === 'session') refreshSession?.();
        throw e;
      }
    });
  }

  function toggleThinking(): void {
    const next = toggledThinking(reasoning, lastOnRef.current, view.thinking.levels, view.current.model);
    if (next) selectEffort(next);
  }

  function toggleFast(): void {
    if (!available || pendingRef.current || !view.fast?.available) return;
    const next = !view.fast.on;
    run(() => writeSessionFast(next));
  }

  function toggleYolo(): void {
    if (!available || pendingRef.current || !view.approve?.available || !view.approve.known) return;
    if (view.approve.yolo) {
      run(() => writeSessionYolo(false));
      return;
    }
    setConfirm({
      title: 'Approve をオンにしますか？',
      message: 'この会話では、ツールを実行する前に確認せず、自動で承認するようになります。\n信頼できる操作にだけ使ってください。',
      confirmLabel: 'オンにする',
      destructive: true,
      onConfirm: () => {
        setConfirm(null);
        const targetSession = sessionIdRef.current;
        run(async () => {
          if (authorizeApprove) {
            const ok = await authorizeApprove(
              'この会話で自動承認（Approve）をオンにする',
              () => !!targetSession && targetSession === sessionIdRef.current,
            );
            if (!ok) return;
          }
          await writeSessionYolo(true);
        });
      },
      onCancel: () => setConfirm(null),
    });
  }

  function selectModel(ref: ModelRef): void {
    if (!available || pendingRef.current || !ref.model || !ref.provider) return;
    if (currentModel === ref.model && currentProvider === ref.provider) return;
    if (scope === 'draft') {
      run(async () => {
        const ok = await applyDraftModel(ref.model, ref.provider);
        if (!ok) throw Error('モデルを変更できませんでした');
      });
    } else if (scope === 'session') {
      run(async () => {
        try {
          const ok = await applySessionModel(ref.model, ref.provider);
          if (!ok) throw Error('このチャットのモデルを変更できませんでした');
        } catch (e) {
          refreshSession?.();
          throw e;
        }
      });
    } else {
      run(() => applyAgentModel(ref, false));
    }
  }

  function resetToAgentDefault(): void {
    if (!available || pendingRef.current || !view.canResetToAgentDefault) return;
    if (scope === 'draft') {
      saveDraftModel(undefined);
      toast('Agent の既定に戻しました');
      return;
    }
    if (scope !== 'session' || !agentDefault?.model || !agentDefault.provider) return;
    const target = { model: agentDefault.model, provider: agentDefault.provider };
    run(async () => {
      try {
        const ok = await applySessionModel(target.model, target.provider);
        if (!ok) throw Error('Agent の既定に戻せませんでした');
      } catch (e) {
        refreshSession?.();
        throw e;
      }
    });
  }

  return {
    ...view,
    available,
    open,
    setOpen,
    pending,
    confirm,
    actions: {
      selectEffort,
      toggleThinking,
      toggleFast,
      toggleYolo,
      selectModel,
      openAllModels,
      resetToAgentDefault,
    },
  };
}
