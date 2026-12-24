// Gate screens' pure view logic (#240 Phase 7): URL stages, sign-in face/voice rules, setup guide,
// offline states with real connection data, and the lock-screen ground. No React Native imports.
import { agentColor, mix } from '../../theme/tokens';
import type { ConnectionState, LoginOptions } from '../../hermes/transport/client';
import { clock, dayDiff } from '../../hermes/routines/routine-format';
import { hostOf } from '../connection';
import type { OfflinePhase } from '../agent-world/gate-scenes';
import { classifyServerInput, setupPrompt, type SetupMode } from './onboarding';

export type { OfflinePhase };
export { setupPrompt, type SetupMode };

/** The real-format example (Tailscale Serve host); placeholders never use mock hosts. */
export const URL_EXAMPLE = 'https://my-pc.tailnet.ts.net';

export type GateUrlClass = 'empty' | 'http' | 'path' | 'ok';
export type UrlStage = 'idle' | 'http' | 'path' | 'look' | 'up' | 'down';

/** Map the shared server-input classifier onto the gate's four input classes. */
export function classifyGateUrl(text: string): GateUrlClass {
  const kind = classifyServerInput(text);
  if (kind === 'empty') return 'empty';
  if (kind === 'ok') return 'ok';
  if (kind === 'http') return 'http';
  return 'path';
}

export function urlStageForInput(text: string): UrlStage {
  const kind = classifyGateUrl(text);
  return kind === 'empty' ? 'idle' : kind === 'http' ? 'http' : kind === 'path' ? 'path' : 'look';
}

/** Keep room for a scrollable form when the keyboard leaves a short landscape/split window. */
export function signInSlabTop(height: number, keyboard: number, insetTop: number): number {
  return insetTop + Math.max(0, Math.min(172, height - keyboard - insetTop - 180));
}

export interface GateNoticeCopy { tone: 'warn'; text: string }

/** Warning under the server field for each non-ready URL stage (real messages from the existing sign-in flow). */
export function urlNotice(stage: UrlStage): GateNoticeCopy | null {
  if (stage === 'http') {
    return {
      tone: 'warn',
      text: 'localhost と 127.0.0.1 以外は https:// が必要です。LAN や Tailscale の IP に HTTP では接続できません。Tailscale Serve などで HTTPS を設定してください。',
    };
  }
  if (stage === 'path') {
    return {
      tone: 'warn',
      text: `パスやクエリ、ユーザー情報を含めず、サーバーの URL だけを入力してください。例: ${URL_EXAMPLE}`,
    };
  }
  if (stage === 'down') {
    return {
      tone: 'warn',
      text: 'サーバーに接続できません。URL、HTTPS の設定、VPN やネットワークの接続を確認してください。',
    };
  }
  return null;
}

export function isUrlErrorStage(stage: UrlStage): boolean {
  return stage === 'http' || stage === 'path' || stage === 'down';
}

/** `Hermes Agent <real version>・接続できます` from the live /api/status result. */
export function serverOptionsLine(options: Pick<LoginOptions, 'server'>): string {
  const version = options.server.version?.trim();
  return version ? `Hermes Agent ${version}・接続できます` : '接続できます';
}

/** Smile on the transition into a reachable server (not on every down-retry frame). */
export function probeSmiles(previous: UrlStage, next: UrlStage): boolean {
  return next === 'up' && previous !== 'up';
}

export type SignInMethod = 'password' | 'external' | 'token';

export const SIGN_IN_REQUIRED = 'ユーザー名とパスワードを入力してください。';
export const SIGN_IN_AUTH_ERROR: Record<SignInMethod, string> = {
  password: 'ユーザー名かパスワードが違います。',
  external: '外部ログインに失敗しました。もう一度お試しください',
  token: 'セッショントークンを確認してください',
};

/**
 * A user-facing failure for a thrown sign-in error. `unreachable` (probe goes down) and `cancelled`
 * (external flow stopped by the user) carry no message here.
 */
export function signInFailureMessage(method: SignInMethod, code: string): string | null {
  if (code === 'cancelled' || code === 'unreachable') return null;
  if (code === 'browser') return 'ブラウザを開けませんでした。開いたままのログイン画面を閉じてから、もう一度お試しください';
  if (code === 'timeout') return 'ログインの完了を確認できませんでした。もう一度お試しください';
  if (code === 'unsupported') return 'この端末では外部ログインを利用できません';
  if (code === 'auth') return SIGN_IN_AUTH_ERROR[method];
  return 'サインインできませんでした。もう一度お試しください';
}

export interface ProviderChoice { name: string; displayName: string }

export function selectedPasswordProvider(
  providers: readonly ProviderChoice[], preferred: string,
): ProviderChoice | undefined {
  return providers.find((p) => p.name === preferred) ?? providers[0];
}

export function externalPrimaryTarget(
  providers: readonly ProviderChoice[], passwordCount: number, preferred: string | null,
): string | null {
  if (preferred && providers.some((p) => p.name === preferred)) return preferred;
  if (passwordCount === 0 && providers.length === 1) return providers[0].name;
  return null;
}

export type SignInField = 'server' | 'user' | 'password' | 'token';

export interface SignInFaceInput {
  focusedField: SignInField | null;
  passwordVisible: boolean;
  urlStage: UrlStage;
  authFailed: boolean;
}

export interface SignInFaceCue {
  dozing: boolean;
  awake: boolean;
  lookMode: 'input' | 'scan' | null;
  worry: boolean;
  eyeUp: number;
  eyeK: number;
  wide: number;
}

/**
 * Face rule from design/mock/js/gate.js:
 *  - a hidden password field or the session-token field ALWAYS closes the eyes while focused;
 *  - a visible password (eye toggle) wakes them;
 *  - otherwise the eyes follow the focused field, or scan while the server is being checked;
 *  - URL and sign-in failures look worried.
 */
export function signInFaceCue(input: SignInFaceInput): SignInFaceCue {
  const dozing = input.focusedField === 'token'
    || (input.focusedField === 'password' && !input.passwordVisible);
  const worry = input.authFailed || isUrlErrorStage(input.urlStage);
  const lookMode: 'input' | 'scan' | null = input.focusedField
    ? 'input'
    : input.urlStage === 'look' ? 'scan' : null;
  return { dozing, awake: !dozing, lookMode, worry, eyeUp: 0.3, eyeK: 1, wide: 0 };
}

/** Where the peeking face looks: the focused field's text caret (mock's 24 + min(230, len*9), +20 y). */
export function inputLookPoint(field: { x: number; y: number }, textLength: number): { x: number; y: number } {
  return {
    x: field.x + 24 + Math.min(230, Math.max(0, Math.floor(textLength)) * 9),
    y: field.y + 20,
  };
}

// ---- SetupGuide -------------------------------------------------------------------------------------
export const SETUP_MODE_OPTIONS = [
  { value: 'fresh', label: '新規に導入' },
  { value: 'existing', label: '導入済み' },
] as const satisfies readonly { value: SetupMode; label: string }[];

export const SETUP_STEPS = [
  '下の依頼文をコピーして、PC の AI エージェント（Claude Code、Codex、Cursor、Gemini CLI など）に貼り付けます',
  '承認しながら待つと、URL とユーザー名が表示されます',
  'その URL でサインインします',
] as const;

export interface SetupGuideContent {
  mode: SetupMode;
  steps: readonly string[];
  prompt: string;
}

/** The guide's 3 steps and the full, real onboarding prompt for the chosen PC mode. */
export function setupGuideContent(mode: SetupMode): SetupGuideContent {
  return { mode, steps: SETUP_STEPS, prompt: setupPrompt(mode) };
}

export const SETUP_PROMPT_LABEL = 'PC の AI に貼る依頼文';
export const SETUP_SHARE_BUTTON = 'PC に送る';

// ---- Offline ----------------------------------------------------------------------------------------
export const OFFLINE_STONE = '#EBEBEC';
export const OFFLINE_CHECKS = [
  'この端末がネットワークに接続しているか',
  'VPN（Tailscale など）がオンになっているか',
  'サーバーで Hermes が動いているか',
] as const;

/** Four Offline states from the live snapshot and the route reason. */
export function offlinePhase(input: { reason: 'down' | 'auth'; state: ConnectionState }): OfflinePhase {
  if (input.reason === 'auth' || input.state === 'auth_expired') return 'auth';
  if (input.state === 'connecting' || input.state === 'reconnecting') return 'trying';
  if (input.state === 'connected') return 'back';
  return 'down';
}

/** `最後の接続　今日 9:38` (or yesterday / M/D), using the real lastConnectedAt timestamp. */
export function formatLastConnection(timestamp: number | null, now: Date = new Date()): string {
  if (timestamp === null) return '最後の接続　記録はありません';
  const date = new Date(timestamp);
  const diff = dayDiff(timestamp, now);
  const day = diff === 0 ? '今日' : diff === -1 ? '昨日' : `${date.getMonth() + 1}/${date.getDate()}`;
  return `最後の接続　${day} ${clock(timestamp)}`;
}

export type OfflineActionKind = 'reconnect' | 'cancel' | 'back' | 'signin' | 'old' | 'server';
export interface OfflineAction { kind: OfflineActionKind; label: string }

export interface OfflineView {
  phase: OfflinePhase;
  title: string;
  body: string;
  checks?: readonly string[];
  lastConnection?: string;
  primary: OfflineAction;
  secondary: readonly OfflineAction[];
}

/** Copy and actions for each Offline state; host and timestamps come only from real snapshot data. */
export function offlineView(input: {
  phase: OfflinePhase;
  origin: string | null;
  lastConnectedAt: number | null;
  now?: Date;
}): OfflineView {
  const host = hostOf(input.origin);
  if (input.phase === 'trying') {
    return {
      phase: 'trying',
      title: '再接続しています',
      body: host ? `${host} に接続しています。` : '接続先に接続しています。',
      primary: { kind: 'cancel', label: 'キャンセル' },
      secondary: [{ kind: 'server', label: '接続先を確認' }],
    };
  }
  if (input.phase === 'back') {
    return {
      phase: 'back',
      title: '接続が戻りました',
      body: '会話とエージェントの状態を更新しました。',
      primary: { kind: 'back', label: 'チャットに戻る' },
      secondary: [{ kind: 'server', label: '接続先を確認' }],
    };
  }
  if (input.phase === 'auth') {
    return {
      phase: 'auth',
      title: 'もう一度サインインしてください',
      body: 'サインインの有効期限が切れました。会話やエージェントは、サーバーに残っています。',
      primary: { kind: 'signin', label: 'サインイン' },
      secondary: [{ kind: 'server', label: '接続先を確認' }],
    };
  }
  return {
    phase: 'down',
    title: 'サーバーに接続できません',
    body: 'ネットワークか VPN が切れているか、サーバーが止まっている可能性があります。',
    checks: OFFLINE_CHECKS,
    lastConnection: formatLastConnection(input.lastConnectedAt, input.now),
    primary: { kind: 'reconnect', label: '再接続' },
    secondary: [
      { kind: 'old', label: '前回の内容を見る' },
      { kind: 'server', label: '接続先を確認' },
    ],
  };
}

// ---- Gate surfaces / colours ------------------------------------------------------------------------
export const GATE_GOOD = { light: '#357A3C', dark: '#98C379' } as const;

export function gateGood(dark: boolean): string {
  return dark ? GATE_GOOD.dark : GATE_GOOD.light;
}

/** AppLock ground: full agent colour in light, ~18% agent colour mixed into the dark background. */
export function gateLockGround(lightColor: string, dark: boolean, themeBg: string): string {
  return dark ? mix(agentColor(lightColor, true), themeBg, 0.18) : agentColor(lightColor, false);
}

/** Welcome ground: white paper in light, night background in dark. */
export function welcomeGround(themeBg: string, themeSurface: string, dark: boolean): string {
  return dark ? themeBg : themeSurface;
}

/** Offline ground: stone in light, night background in dark. */
export function offlineGround(themeBg: string, dark: boolean): string {
  return dark ? themeBg : OFFLINE_STONE;
}
