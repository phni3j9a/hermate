// Pure logic for the individual Agent chat's Model & Thinking quick sheet (#170): write-scope derivation, thinking
// toggle/restore, clamp-on-model-change, ★ favorites filtering, Fast/Approve availability and live-info parsing.
// No React and no React Native here, so bun poc/test-model-thinking-sheet.ts runs it directly.
import type { ModelCapabilities, ModelOptionsResult, ProjectRef } from '../../hermes/vendor/gateway-contract.generated';
import type { ModelRef } from '../../storage/model-ref';
import type { ReasoningLevel } from '../../storage/prefs-store';
import {
  effortLabels, parseReasoningLevel, shortModelName, toHermesEffort,
} from '../chat/logic/api';
import { capabilitiesForModel, clampEffortToModel, modelEfforts } from '../chat/logic/effort';
import { resolveProvider, usableModels } from '../chat/logic/model-list';

export { clampedThinking } from '../chat/logic/effort';

/** Where a conversation's model/thinking writes go: main = Agent default; side/draft = this conversation only. */
export type SheetScope = 'agent' | 'session' | 'draft';

/** The conversation identity kind (`main` / `session` / `draft`) → the sheet's write scope. */
export function sheetScope(kind: 'main' | 'session' | 'draft'): SheetScope {
  return kind === 'main' ? 'agent' : kind === 'session' ? 'session' : 'draft';
}

/** Whether the sheet can accept writes: hidden while a draft's first send is creating its session, since draft
 *  changes made in that window would be lost before session.create reads them. */
export function sheetAvailable(s: {
  writable: boolean;
  editing: boolean;
  ready: boolean;
  draftCreating: boolean;
}): boolean {
  return s.writable && !s.editing && s.ready && !s.draftCreating;
}

export type HandoffMode = 'draft' | 'session' | 'refuse';

/** Where a `/model` picker handoff writes, re-checked when the pick returns: a draft promoted while the picker was
 *  open applies to its side session; a draft still creating its session refuses rather than lose the change. */
export function modelHandoffMode(s: {
  startedAsDraft: boolean;
  promoted: boolean;
  hasSession: boolean;
  isMain: boolean;
  sending: boolean;
}): HandoffMode {
  if (s.startedAsDraft && !s.promoted && !s.hasSession) return s.sending ? 'refuse' : 'draft';
  return s.isMain ? 'refuse' : 'session';
}

/** Side-session model mutation payload: the clamped thinking rides in the same `session.mutate` model request
 *  (the gateway's ModelPick accepts `payload.reasoning` and commits both atomically). */
export function sessionModelPayload(
  model: string,
  provider: string,
  clamped?: ReasoningLevel | null,
): { model: string; provider: string; reasoning?: string } {
  return { model, provider, ...(clamped ? { reasoning: toHermesEffort(clamped) } : {}) };
}

/** A `session.mutate` answer with status 'deferred' only queued the pick for the next turn boundary: a running
 *  turn keeps its route, so the client must keep the previous display until session.info reports the commit. */
export const deferredMutation = (result: { status?: unknown } | null | undefined): boolean =>
  result?.status === 'deferred';

export const SHEET_SCOPE_LABEL: Record<SheetScope, string> = {
  agent: 'Agent 既定',
  session: 'この会話だけ',
  draft: 'この会話だけ',
};

/** The default level an untouched/unknown conversation starts at (Hermes' default), clamped to the model. */
export const DEFAULT_THINKING: ReasoningLevel = 'medium';

export const thinkingOn = (level: ReasoningLevel | null | undefined): boolean => !!level && level !== 'off';

/** The level's Japanese label (effortLabels wording, shared with every other thinking control). */
export const thinkingLabel = (level: ReasoningLevel): string => effortLabels[toHermesEffort(level)];

/** ON→OFF is offered only when the model takes 'off' (capabilities can disable turning reasoning off). */
export const canTurnThinkingOff = (allowed: readonly ReasoningLevel[]): boolean => allowed.includes('off');

/** Toggling thinking OFF→ON restores the last non-off level used here, else medium clamped to what the model takes. */
export function restoredThinking(
  lastOn: ReasoningLevel | null | undefined,
  allowed: readonly ReasoningLevel[],
  model?: string | null,
): ReasoningLevel | null {
  if (!allowed.length) return null;
  const next = clampEffortToModel(lastOn && lastOn !== 'off' ? lastOn : DEFAULT_THINKING, allowed, model);
  return allowed.includes(next) ? next : null;
}

/** The level the thinking toggle would write; null when the toggle is not available. */
export function toggledThinking(
  current: ReasoningLevel | null | undefined,
  lastOn: ReasoningLevel | null | undefined,
  allowed: readonly ReasoningLevel[],
  model?: string | null,
): ReasoningLevel | null {
  if (!allowed.length) return null;
  if (!thinkingOn(current)) return restoredThinking(lastOn, allowed, model);
  return canTurnThinkingOff(allowed) ? 'off' : null;
}


/** Fast is on for 'fast' or 'ultrafast'; a live `fast` boolean wins when present. */
export const isFastTier = (tier: string | null | undefined): boolean => {
  const word = (tier ?? '').trim().toLowerCase();
  return word === 'fast' || word === 'ultrafast';
};

export const fastOn = (fast: boolean | null | undefined, serviceTier: string | null | undefined): boolean =>
  typeof fast === 'boolean' ? fast : isFastTier(serviceTier);

export type FastChip = {
  on: boolean;
  available: boolean;
  reason?: 'draft' | 'unsupported';
};

/**
 * Fast chip availability. Unknown capabilities (or a model without `fast: true`) hide the chip; a draft cannot use
 * it yet (reported as unavailable with reason 'draft').
 */
export function fastChip(
  capabilities: ModelCapabilities | null | undefined,
  scope: SheetScope,
  fast?: boolean | null,
  serviceTier?: string | null,
): FastChip | undefined {
  if (capabilities?.fast !== true) return undefined;
  if (scope === 'draft') return { on: false, available: false, reason: 'draft' };
  return { on: fastOn(fast, serviceTier), available: true };
}

export type ApproveChip = {
  yolo: boolean;
  mode?: string;
  /** Whether the live session's Approve state has been confirmed (false until `config.get yolo` answers). */
  known: boolean;
  available: boolean;
  reason?: 'draft' | 'unknown';
};

/** Approve (session-scoped YOLO) availability: drafts cannot toggle it until the session exists, and a live
 *  session's toggle stays disabled until `config.get yolo` confirms its state (a snapshot's yolo can read false
 *  after a gateway restart while the persisted bypass is still on). */
export function approveChip(
  scope: SheetScope,
  yolo?: boolean | null,
  mode?: string | null,
  known = true,
): ApproveChip {
  const confirmed = scope !== 'draft' && known === true;
  const base = { yolo: yolo === true, known: confirmed, ...(mode ? { mode } : {}) };
  if (scope === 'draft') return { ...base, available: false, reason: 'draft' };
  if (!confirmed) return { ...base, available: false, reason: 'unknown' };
  return { ...base, available: true };
}

/** Confirmation state of the session-scoped Approve toggle. Each open starts a new probe (unknown until it answers);
 *  a local write or newer open invalidates older probe answers so they never overwrite a newer local write. */
export interface ApproveProbeState {
  token: number;
  sessionId: string | null;
  known: boolean;
}
export const UNKNOWN_APPROVE: ApproveProbeState = { token: 0, sessionId: null, known: false };

export function resetApproveProbe(state: ApproveProbeState): ApproveProbeState {
  return { token: state.token + 1, sessionId: null, known: false };
}

export function startApproveProbe(
  state: ApproveProbeState,
  sessionId: string | null,
): { state: ApproveProbeState; token: number } {
  const token = state.token + 1;
  return { state: { token, sessionId, known: false }, token };
}

/** A probe answer only lands for the still-current token and session; null/failure or a newer write leaves it unknown. */
export function settleApproveProbe(
  state: ApproveProbeState,
  token: number,
  sessionId: string | null,
  value: boolean | null,
): ApproveProbeState {
  if (token !== state.token || sessionId !== state.sessionId || sessionId === null || value === null) return state;
  return { ...state, known: true };
}

/** A local Approve write confirms the state and invalidates any probe older than it. */
export function confirmApproveWrite(state: ApproveProbeState, sessionId: string | null): ApproveProbeState {
  if (!sessionId) return state;
  return { token: state.token + 1, sessionId, known: true };
}

export function invalidateApproveProbe(state: ApproveProbeState): ApproveProbeState {
  return { ...state, token: state.token + 1 };
}

export interface FavoriteRow {
  ref: ModelRef;
  label: string;
  providerName: string;
  selected: boolean;
}

/**
 * `favoriteModels` (stored order) filtered to models present in the current model.options list (usable and
 * authenticated), never falling back to recent models. The selected row is marked by provider+model.
 */
export function favoriteRows(
  options: Pick<ModelOptionsResult, 'providers' | 'model' | 'provider'> | null | undefined,
  favorites: readonly ModelRef[],
  current: { model?: string | null; provider?: string | null } = {},
): FavoriteRow[] {
  if (!options) return [];
  const bySlug = new Map(options.providers.map((p) => [p.slug, p]));
  const selectedProvider = resolveProvider(options, current);
  const seen = new Set<string>();
  const out: FavoriteRow[] = [];
  for (const favorite of favorites) {
    const key = `${favorite.provider}\u0000${favorite.model}`;
    if (seen.has(key)) continue;
    const provider = bySlug.get(favorite.provider);
    if (!provider || provider.authenticated === false || !usableModels(provider).includes(favorite.model)) continue;
    seen.add(key);
    out.push({
      ref: { provider: favorite.provider, model: favorite.model },
      label: shortModelName(favorite.model),
      providerName: provider.name || favorite.provider,
      selected: current.model === favorite.model && selectedProvider === favorite.provider,
    });
  }
  return out;
}

const sameModel = (
  a: { model?: string | null; provider?: string | null },
  b: { model?: string | null; provider?: string | null },
): boolean => !!a.model && !!b.model && a.model === b.model && (a.provider ?? '') === (b.provider ?? '');

/** Live session settings parsed from a snapshot's `info` or a `session.info` payload (only present keys are set). */
export interface SheetLiveInfo {
  reasoning?: ReasoningLevel;
  serviceTier?: string;
  fast?: boolean;
  yolo?: boolean;
  approvalMode?: string;
  /** Working directory from the snapshot info / `session.info` (`null` when the server says none). */
  cwd?: string | null;
  /** Project ref from the snapshot info / `session.info` (`null` when the server says none). */
  project?: ProjectRef | null;
}

/** Normalize a `project` value from session info (id/name required); null when absent or malformed. */
export function projectRefOf(raw: unknown): ProjectRef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const id = typeof v.id === 'string' ? v.id.trim() : '';
  if (!id) return null;
  const slug = typeof v.slug === 'string' ? v.slug.trim() : '';
  const name = typeof v.name === 'string' ? v.name.trim() : '';
  const primary = typeof v.primary_path === 'string' ? v.primary_path.trim() : '';
  return { id, slug: slug || id, name: name || slug || id, ...(primary ? { primary_path: primary } : {}) };
}

/** Read the session-settings fields out of a snapshot `info` or a `session.info` payload; unknown fields are skipped. */
export function sheetInfoOf(info: object | null | undefined): SheetLiveInfo {
  if (!info) return {};
  const v = info as Record<string, unknown>;
  const out: SheetLiveInfo = {};
  const reasoning = parseReasoningLevel(v.reasoning_effort) ?? parseReasoningLevel(v.reasoning_effort_wire);
  if (reasoning) out.reasoning = reasoning;
  if (typeof v.service_tier === 'string' && v.service_tier.trim()) out.serviceTier = v.service_tier.trim();
  if (typeof v.fast === 'boolean') out.fast = v.fast;
  if (typeof v.yolo === 'boolean') out.yolo = v.yolo;
  if (typeof v.approval_mode === 'string' && v.approval_mode.trim()) out.approvalMode = v.approval_mode.trim();
  if ('cwd' in v) out.cwd = typeof v.cwd === 'string' && v.cwd.trim() ? v.cwd.trim() : null;
  if ('project' in v) out.project = projectRefOf(v.project);
  return out;
}

const normalizeSheetCwd = (value: string | null | undefined): string => {
  const raw = typeof value === 'string' ? value.trim() : '';
  return raw.replace(/\/+$/, '') || raw;
};

/** Merge a snapshot / `session.info` patch into the live settings. When the cwd moves and the patch carries
 *  no `project` key (the real server omits it after a workspace change), drop the old project ref so the
 *  displayed project re-resolves from the new cwd through the projects list. */
export function mergeSheetLiveInfo(prev: SheetLiveInfo, patch: SheetLiveInfo): SheetLiveInfo {
  const next = { ...prev, ...patch };
  if ('cwd' in patch && patch.project === undefined
    && normalizeSheetCwd(prev.cwd) !== normalizeSheetCwd(patch.cwd)) {
    next.project = null;
  }
  return next;
}

export interface ThinkingState {
  /** Levels the current model accepts (empty → unsupported). */
  levels: ReasoningLevel[];
  /** Current level (undefined until known / never set in a draft). */
  value?: ReasoningLevel;
  supported: boolean;
  /** Whether the ON/OFF toggle can act: ON→OFF needs 'off' in levels; OFF→ON needs at least one level. */
  canToggle: boolean;
  on: boolean;
  labelOf(level: ReasoningLevel): string;
}

/** The rendered model/thinking values for one conversation (the hook adds interaction state and actions). */
export interface ModelSheetView {
  /** Write scope: agent = Agent default, session/draft = this conversation only. */
  scope: SheetScope;
  /** Japanese scope label: 'Agent 既定' / 'この会話だけ'. */
  scopeLabel: string;
  current: {
    model?: string;
    provider?: string;
    /** Short model name, or '既定のモデル' when unset. */
    label: string;
    /** Provider display name (options provider name, falling back to its slug). */
    providerName?: string;
    /** Whether the conversation currently equals the Agent default model (undefined when unknowable). */
    isAgentDefault?: boolean;
  };
  thinking: ThinkingState;
  /** Undefined = hide the chip (model capabilities unknown or fast unsupported). */
  fast?: FastChip;
  /** Undefined = hide the chip; drafts report available:false, reason:'draft'. */
  approve?: ApproveChip;
  /** Favorite ★ models present in model.options, in stored order, with the selected flag. */
  favorites: FavoriteRow[];
  /** 「Agent 既定に戻す」 is offered (draft has an override; side session differs from a known Agent default). */
  canResetToAgentDefault: boolean;
  /** True when resetting pins the Agent's current default model (side session); it will not follow later changes. */
  resetPinsAgentDefault: boolean;
  /** Compact composer trigger text: model label, plus the thinking label while thinking is on. */
  triggerLabel: { model: string; thinking?: string };
}

export interface ModelSheetViewInput {
  scope: SheetScope;
  options: ModelOptionsResult | null | undefined;
  current: { model?: string | null; provider?: string | null };
  /** The Agent's current default model (resolveBotModel), when known. */
  agentDefault?: { model?: string | null; provider?: string | null } | null;
  reasoning?: ReasoningLevel | null;
  fast?: boolean | null;
  serviceTier?: string | null;
  yolo?: boolean | null;
  /** Whether the live Approve state was confirmed by `config.get yolo`; omitted → known outside drafts. */
  yoloKnown?: boolean;
  approvalMode?: string | null;
  favorites: readonly ModelRef[];
  /** Draft only: whether the draft has a local model/thinking override to clear. */
  hasDraftOverride?: boolean;
}

/** Assemble every value the Model & Thinking sheet renders from (the hook adds open/confirm/actions/pending). */
export function buildModelSheetView(input: ModelSheetViewInput): ModelSheetView {
  const { scope, options } = input;
  const model = input.current.model?.trim() || undefined;
  const provider = input.current.provider?.trim() || undefined;
  const providerName = provider ? options?.providers.find((p) => p.slug === provider)?.name ?? provider : undefined;
  const label = model ? shortModelName(model) : '既定のモデル';

  let isAgentDefault: boolean | undefined;
  if (scope === 'agent') isAgentDefault = true;
  else if (scope === 'draft' && !input.hasDraftOverride) isAgentDefault = true;
  else if (input.agentDefault?.model) isAgentDefault = sameModel({ model, provider }, input.agentDefault);

  const levels: ReasoningLevel[] = options ? modelEfforts(options, model, provider) : [];
  const value = input.reasoning ?? undefined;
  const supported = levels.length > 0;
  const on = supported && thinkingOn(value);
  const canToggle = supported && (on ? canTurnThinkingOff(levels) : true);

  const capabilities = options ? capabilitiesForModel(options, model, provider) : null;
  const fast = fastChip(capabilities, scope, input.fast, input.serviceTier);
  const approve = approveChip(scope, input.yolo, input.approvalMode, input.yoloKnown ?? scope !== 'draft');
  const favorites = favoriteRows(options, input.favorites, { model, provider });

  const canResetToAgentDefault = scope === 'draft' ? !!input.hasDraftOverride
    : scope === 'session' ? !!input.agentDefault?.model && !!input.agentDefault?.provider && !isAgentDefault
    : false;
  const resetPinsAgentDefault = scope === 'session';

  const triggerLabel: { model: string; thinking?: string } = {
    model: label,
    ...(supported && on && value ? { thinking: thinkingLabel(value) } : {}),
  };

  return {
    scope,
    scopeLabel: SHEET_SCOPE_LABEL[scope],
    current: {
      ...(model ? { model } : {}),
      ...(provider ? { provider } : {}),
      label,
      ...(providerName ? { providerName } : {}),
      ...(isAgentDefault !== undefined ? { isAgentDefault } : {}),
    },
    thinking: {
      levels,
      ...(value !== undefined ? { value } : {}),
      supported,
      canToggle,
      on,
      labelOf: thinkingLabel,
    },
    ...(fast !== undefined ? { fast } : {}),
    ...(approve !== undefined ? { approve } : {}),
    favorites,
    canResetToAgentDefault,
    resetPinsAgentDefault,
    triggerLabel,
  };
}

/** A pending confirmation the sheet renders with the existing ConfirmDialog. */
export interface SheetConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

/** The one object `useModelThinkingSheet` returns; the sheet component renders from it. */
export interface ModelThinkingSheet extends ModelSheetView {
  /** Trigger visibility (false for archived/read-only, edit-resend/textOnly and test-mode no-write states). */
  available: boolean;
  /** Sheet visibility; setOpen(false) also clears any pending confirmation. */
  open: boolean;
  setOpen(open: boolean): void;
  /** A write (or the model-clamp follow-up write) is in flight: disable controls. */
  pending: boolean;
  /** Pending security/expensive-model confirmation; render with the existing ConfirmDialog. */
  confirm: SheetConfirm | null;
  actions: {
    selectEffort(level: ReasoningLevel): void;
    toggleThinking(): void;
    toggleFast(): void;
    /** Enabling (only) opens `confirm` first; disabling writes immediately. */
    toggleYolo(): void;
    selectModel(ref: ModelRef): void;
    /** Existing /model routes: main → ModelPicker bot, side/draft → session picker handoff. */
    openAllModels(): void;
    resetToAgentDefault(): void;
  };
}
