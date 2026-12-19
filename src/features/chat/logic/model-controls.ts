// The Fast / Approve card of the chat's ModelPicker. Pure: normalisation, state resolution, confirmation
// rules, display context and error mapping (the RPC calls live in logic/api.ts, their write/reload
// sequence in logic/model-controls-actions.ts).
import type { ModelPickerChatContext } from '../../../navigation/types';

export type ApprovalMode = 'manual' | 'smart' | 'off';

export const APPROVAL_OPTIONS: readonly { mode: ApprovalMode; label: string; description: string }[] = [
  { mode: 'smart', label: 'Smart', description: 'Hermes が必要なときだけ確認します。' },
  { mode: 'manual', label: 'Manual', description: '承認対象の操作を毎回確認します。' },
  { mode: 'off', label: 'Off', description: '確認なしでコマンドを実行します。' },
];

/** `approvals.mode` as Hermes reads it (`approval.context._normalize_approval_mode`): trim/lower, and YAML's
 *  bare `off`/`on` booleans mean off/manual. Unknown values return null (the caller decides the fallback). */
export function normalizeApprovalMode(raw: unknown): ApprovalMode | null {
  if (typeof raw === 'boolean') return raw ? 'manual' : 'off';
  if (typeof raw !== 'string') return null;
  const mode = raw.trim().toLowerCase();
  return mode === 'manual' || mode === 'smart' || mode === 'off' ? mode : null;
}

export function approvalModeLabel(mode: ApprovalMode): string {
  return mode === 'off' ? 'Off' : mode === 'manual' ? 'Manual' : 'Smart';
}

/** Changing to Off needs the confirmation dialog; already Off (or any Smart/Manual choice) does not. */
export function needsOffConfirmation(current: ApprovalMode | null, next: ApprovalMode): boolean {
  return next === 'off' && current !== 'off';
}

export const approvalScope = (agentName: string) => `${agentName}のすべてのチャットに適用`;
export const approvalRowSub = (agentName: string) => `${agentName}の全チャットに適用`;
export const approvalOffTitle = () => '承認をオフにしますか？';
export const approvalOffBody = (agentName: string) => `${agentName}のすべてのチャットで、確認なしでコマンドが実行されます。`;

// ---- Fast (session-scoped service tier) ----

export type FastTier = 'normal' | 'fast' | 'auto' | 'cold' | 'ultrafast';
const FAST_TIERS: readonly FastTier[] = ['normal', 'fast', 'auto', 'cold', 'ultrafast'];

/** `agent.fast_mode.service_tier_word`: normal, fast, auto, cold, ultrafast (trim/lower; unknown -> null). */
export function normalizeFastTier(raw: unknown): FastTier | null {
  if (typeof raw !== 'string') return null;
  const word = raw.trim().toLowerCase();
  return (FAST_TIERS as readonly string[]).includes(word) ? (word as FastTier) : null;
}

/** Only the static fast tiers are shown on: fast (priority) and ultrafast; auto, cold and normal are off. */
export const fastIsOn = (tier: FastTier) => tier === 'fast' || tier === 'ultrafast';
/** The card writes the static fast tier on, normal off. */
export const fastWriteValue = (on: boolean): 'fast' | 'normal' => (on ? 'fast' : 'normal');
/** `config.get service_tier` lists the route's choices; an unsupported model/provider answers `[]`. */
export const fastSupported = (options: unknown) => Array.isArray(options) && options.includes('fast');

export type SessionFast = { value: string | null; options: string[] };

export const FAST_SUBTITLE = 'このチャットだけ高速化';
export const FAST_UNSUPPORTED = 'このモデルは非対応';
export const FAST_NO_SESSION = '最初のメッセージを送ると使えます';
export const FAST_OFFLINE = 'サーバーに接続すると使えます';
export const FAST_LOADING = '確認しています…';
export const FAST_LOAD_ERROR = '読み込みに失敗しました';

export type FastState =
  | { kind: 'disabled'; reason: 'no-session' | 'offline'; on: false; sub: string }
  | { kind: 'loading'; on: false; sub: string }
  | { kind: 'error'; on: false; sub: string }
  | { kind: 'unsupported'; on: false; sub: string }
  | { kind: 'ready'; on: boolean; tier: FastTier; options: string[]; sub: string };

export interface ResolveFastInput {
  connected: boolean;
  draft?: boolean;
  sessionId?: string | null;
  loading: boolean;
  error: unknown;
  result: SessionFast | null;
}

export function resolveFastState(input: ResolveFastInput): FastState {
  if (input.draft || !input.sessionId) return { kind: 'disabled', reason: 'no-session', on: false, sub: FAST_NO_SESSION };
  if (!input.connected) return { kind: 'disabled', reason: 'offline', on: false, sub: FAST_OFFLINE };
  if (input.loading) return { kind: 'loading', on: false, sub: FAST_LOADING };
  if (input.error) return { kind: 'error', on: false, sub: FAST_LOAD_ERROR };
  if (!input.result) return { kind: 'loading', on: false, sub: FAST_LOADING };
  const options = Array.isArray(input.result.options) ? input.result.options : [];
  if (!fastSupported(options)) return { kind: 'unsupported', on: false, sub: FAST_UNSUPPORTED };
  const tier = normalizeFastTier(input.result.value);
  if (!tier) return { kind: 'error', on: false, sub: '状態を確認できませんでした' };
  return { kind: 'ready', on: fastIsOn(tier), tier, options, sub: FAST_SUBTITLE };
}

export type ApprovalState =
  | { kind: 'disabled'; reason: 'offline'; sub: string }
  | { kind: 'loading'; sub: string }
  | { kind: 'error'; sub: string }
  | { kind: 'ready'; mode: ApprovalMode };

export interface ResolveApprovalInput {
  connected: boolean;
  loading: boolean;
  error: unknown;
  mode: ApprovalMode | null;
}

export function resolveApprovalState(input: ResolveApprovalInput): ApprovalState {
  if (!input.connected) return { kind: 'disabled', reason: 'offline', sub: FAST_OFFLINE };
  if (input.loading) return { kind: 'loading', sub: FAST_LOADING };
  if (input.error) return { kind: 'error', sub: FAST_LOAD_ERROR };
  if (!input.mode) return { kind: 'error', sub: '承認の設定を確認できませんでした' };
  return { kind: 'ready', mode: input.mode };
}

// ---- Display condition ----

export type ModelPickerParamsLike =
  | { scope: 'app'; chat?: unknown }
  | { scope: 'bot'; profile: string; chat?: ModelPickerChatContext | null }
  | { scope: 'session'; profile?: string | null; chat?: ModelPickerChatContext | null };

/** The chat context for the Fast/Approve card, or null where the picker is not answering a chat's /model:
 *  Settings' app default (scope 'app'), BotDetail / BotEdit (scope 'bot' without `chat`), and any session
 *  picker opened without one. `draft` clears the session id. */
export function pickerChatContext(params: ModelPickerParamsLike): { profile: string; sessionId?: string; draft: boolean } | null {
  if (params.scope === 'app') return null;
  const raw = params.chat;
  if (!raw || typeof raw !== 'object') return null;
  const profile = typeof raw.profile === 'string' ? raw.profile.trim() : '';
  if (!profile) return null;
  if (params.scope === 'bot' && params.profile !== profile) return null;
  if (params.scope === 'session' && params.profile && params.profile !== profile) return null;
  const draft = raw.draft === true;
  const sid = typeof raw.sessionId === 'string' && raw.sessionId.trim() ? raw.sessionId : undefined;
  return { profile, draft, ...(!draft && sid ? { sessionId: sid } : {}) };
}

// ---- Errors ----

export interface RefusalInfo {
  reason: string;
  field?: string;
  detail?: string;
  message: string;
}

export function refusalInfo(error: unknown): RefusalInfo | null {
  if (typeof error === 'string') return { reason: error, message: error };
  if (!error || typeof error !== 'object') return null;
  const e = error as { message?: unknown; data?: { reason?: unknown; field?: unknown; detail?: unknown } };
  const message = typeof e.message === 'string' ? e.message : String(error);
  const data = e.data && typeof e.data === 'object' ? e.data : undefined;
  const reason = typeof data?.reason === 'string' ? data.reason : message;
  const field = typeof data?.field === 'string' ? data.field : undefined;
  const detail = typeof data?.detail === 'string' ? data.detail : undefined;
  return { reason, message, ...(field ? { field } : {}), ...(detail ? { detail } : {}) };
}

/** The gateway refuses a managed approvals.mode with permission_denied, field approvals.mode (or detail
 *  'managed by your administrator'); get cannot tell it in advance. */
export function isManagedApprovalError(error: unknown): boolean {
  const info = refusalInfo(error);
  return !!info && info.reason === 'permission_denied'
    && (info.field === 'approvals.mode' || /managed|管理者/i.test(info.detail ?? ''));
}

const japanese = /[\u3040-\u30ff\u3400-\u9fff]/;

export function approvalErrorMessage(error: unknown, action: 'load' | 'write'): string {
  if (isManagedApprovalError(error)) return '管理者が固定しているため、承認の設定は変更できません';
  const info = refusalInfo(error);
  const reason = info?.reason ?? '';
  const message = info?.message ?? '';
  if (reason === 'permission_denied') return '承認の設定を変更する権限がありません';
  if (reason === 'profile_mismatch' || reason === 'runtime_draining' || reason === 'runtime_retired') return 'この Agent の承認設定を変更できません';
  if (reason === 'invalid_params') return '承認の設定を変更できませんでした';
  if (/test authority required/i.test(message)) return 'テスト用のプロファイル以外には書き込めません';
  if (/not connected|websocket closed/i.test(message)) return '接続していません';
  if (/timed? ?out/i.test(message)) return 'サーバーから時間内に応答がありませんでした';
  if (/反映されませんでした/.test(message) && japanese.test(message) && message.length <= 160) return message;
  return action === 'load' ? '承認の設定を読み込めませんでした' : '承認の設定を変更できませんでした';
}

export function fastErrorMessage(error: unknown, action: 'load' | 'write'): string {
  const info = refusalInfo(error);
  const reason = info?.reason ?? '';
  const message = info?.message ?? '';
  if (reason === 'fast_unavailable') return 'このモデルでは Fast を使えません';
  if (reason === 'permission_denied') return 'Fast を変更する権限がありません';
  if (reason === 'invalid_params' || reason === 'not_found' || reason === 'session_not_owned') return 'このチャットでは Fast を変更できません';
  if (reason === 'profile_mismatch' || reason === 'runtime_draining' || reason === 'runtime_retired') return 'このチャットの Fast を変更できません';
  if (/test authority required/i.test(message)) return 'テスト用のプロファイル以外には書き込めません';
  if (/not connected|websocket closed/i.test(message)) return '接続していません';
  if (/timed? ?out/i.test(message)) return 'サーバーから時間内に応答がありませんでした';
  return action === 'load' ? 'Fast の設定を読み込めませんでした' : 'Fast を変更できませんでした';
}
