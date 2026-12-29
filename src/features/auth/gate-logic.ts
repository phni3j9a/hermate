// Gate screens' pure view logic (#240 Phase 7): URL stages, sign-in face/voice rules, setup guide,
// offline states with real connection data, and the lock-screen ground. No React Native imports.
import { agentColor, mix } from '../../theme/tokens';
import { normalizeOrigin, type ConnectionState, type LoginOptions } from '../../hermes/transport/client';
import type { BackendKind } from '../../storage/auth-record';
import { serverBackendName } from '../backend-features';
import { clock, dayDiff } from '../../hermes/routines/routine-format';
import { hostOf } from '../connection';
import type { Region } from '../agent-world/types';
import type { OfflinePhase } from '../agent-world/gate-scenes';
import { classifyServerInput, setupPrompt, type SetupMode } from './onboarding';
import { serverUpdateNotice } from '../settings/settings-logic';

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

/** A successful probe can recommend an update without becoming a URL error. */
export function urlNotice(stage: UrlStage, version?: string, kind?: BackendKind): GateNoticeCopy | null {
  if (stage === 'up') {
    const text = serverUpdateNotice(version, kind);
    return text ? { tone: 'warn', text } : null;
  }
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

/** `<Hermes Agent / nanoHermes> <real version>・接続できます` from the live /api/status result. */
export function serverOptionsLine(options: Pick<LoginOptions, 'server'>, fallbackKind?: BackendKind): string {
  const version = options.server.version?.trim();
  return version ? `${serverBackendName(options.server.backend ?? fallbackKind)} ${version}・接続できます` : '接続できます';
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

// ---- Welcome copy / PC frame layout ----------------------------------------------------------------
export const WELCOME_HEADING = 'エージェントは、あなたの PC で動きます';
export const WELCOME_BODY = '接続先は、自分の Hermes だけです。Hermate 開発元のサーバーは経由しません。';
export const WELCOME_DEMO_LABEL = '接続せずにデモを試す';

export type WelcomeActionKey = 'guide' | 'signin' | 'demo';
export interface WelcomeAction { key: WelcomeActionKey; label: string; primary?: boolean; plain?: boolean }

/** Welcome actions: first-time (from Intro) leads with PC setup; a revisit leads with sign-in. */
export function welcomeActions(fromIntro: boolean): readonly WelcomeAction[] {
  return fromIntro
    ? [
        { key: 'guide', label: 'PC の準備を始める', primary: true },
        { key: 'signin', label: '準備済みの PC にサインイン' },
        { key: 'demo', label: WELCOME_DEMO_LABEL, plain: true },
      ]
    : [
        { key: 'signin', label: 'サインイン', primary: true },
        { key: 'guide', label: '別の PC を準備する' },
        { key: 'demo', label: WELCOME_DEMO_LABEL, plain: true },
      ];
}

export interface WelcomePcBox { x: number; y: number; w: number; h: number; }
export interface WelcomePcLayout { box: WelcomePcBox; region: Region; }

/**
 * The PC drawn under the Welcome cast (design/mock gate.js pcBox/gateRegion). The frame always stays
 * between the top inset/back button and the copy below, and the agents jostle inside the screen bezel.
 */
export function welcomePcLayout(input: {
  width: number; height: number; insetTop: number; fromIntro?: boolean;
}): WelcomePcLayout {
  const width = Math.max(0, input.width);
  const y1 = Math.max(0, input.height - 16);
  const wantedTop = input.fromIntro ? input.insetTop + 44 : Math.max(30, input.insetTop + 4);
  const y0 = Math.max(0, Math.min(wantedTop, y1 - 120));
  const available = Math.max(0, y1 - y0);
  const h = Math.max(0, Math.min(available - 30, (width - 56) * 0.92));
  const w = Math.max(0, Math.min(width - 56, h * 1.42));
  const x = (width - w) / 2;
  const y = y0 + (available - h - 22) / 2;
  const pad = 12;
  return {
    box: { x, y, w, h },
    region: { x0: x + pad, y0: y + pad, x1: x + w - pad, y1: y + h - pad },
  };
}

// ---- Ready copy / label layout ---------------------------------------------------------------------
export const READY_LOCK_LABEL = 'アプリをロックする';
export const READY_LOCK_SUB = '開くときに、指紋か端末の PIN で確認します';
export const READY_START_LABEL = 'はじめる';

export function readyHeading(count: number): string {
  return `${Math.max(0, Math.floor(count))}人のエージェントに接続しました`;
}

/** Ready's heap region: below the top inset/mode banner and above the copy at the bottom. */
export function readyStageRegion(input: { width: number; height: number; insetTop: number }): Region {
  const x0 = 7;
  const x1 = Math.max(x0 + 33, Math.max(0, input.width) - 7);
  const y1 = Math.max(0, input.height - 14);
  const wantTop = Math.max(30, input.insetTop + 4);
  const y0 = Math.min(wantTop, Math.max(0, y1 - 100));
  return { x0, y0, x1, y1: Math.max(y0 + 40, y1) };
}

export interface ReadyNameMate {
  name: string; away: boolean; members?: readonly unknown[];
  x: number; y: number; ox: number; oy: number; vis: number; R: { x: number };
}
export interface ReadyNameLabel {
  name: string; x: number; y: number; size: number; alpha: number; maxWidth: number;
}

/**
 * Mock gateSc.over(): each body's name appears after it has settled, in drop order (t0 + i*.13).
 * Reduced motion shows every settled name immediately.
 */
export function readyNameLabel(
  m: ReadyNameMate, dropAt: number, now: number, reducedMotion = false,
): ReadyNameLabel | null {
  const name = m.name.trim();
  if (!name) return null;
  const alpha = reducedMotion ? 1 : Math.max(0, Math.min(1, (now - dropAt - 0.9) * 3));
  if (m.away || m.R.x < 24 || alpha <= 0) return null;
  const vis = Math.max(0, m.vis);
  const size = Math.round(Math.min(19, Math.max(13, vis * 0.25)) * 2) / 2;
  return {
    name, x: m.x + m.ox, y: m.y + m.oy + vis * (m.members ? 0.62 : 0.5),
    size, alpha, maxWidth: vis * 1.6,
  };
}

// ---- Paste from the PC AI result / a URL -----------------------------------------------------------
export type SignInPasteProblem = 'http' | 'path';
export interface SignInPasteResult {
  origin: string | null;
  username: string | null;
  /** Set when a server-looking URL was rejected; the screen reuses the existing URL notice copy. */
  problem: SignInPasteProblem | null;
}

const MAX_PASTE_TEXT = 32_000;
const SCHEME_URL = /https?:\/\/[^\s、。]+/gi;
const SERVER_LABEL = /(?:(?:サーバー|サーバ|接続先|ゲートウェイ|gateway|server)[^\n:：]{0,14}?(?:url|アドレス|オリジン|origin|address)|(?:サーバー|サーバ|接続先|ゲートウェイ|gateway|server)\s*[:：=→]|^\s*(?:url|オリジン|origin)\s*[:：=→])/i;
const BAD_USERNAME = /^(?:パスワード|password|pass|passwd|pwd|トークン|token|secret|シークレット|cookie|セッション|session|bearer|basic|oauth|ldap|sso|none|null|undefined|unknown|user|username|ユーザー名|ユーザー|ログイン|未設定|なし|不明|空欄|任意|example|例)$/i;
const SECRET_WORDS = /パスワード|password|トークン|token|secret|シークレット|cookie|セッション|session/i;

function cleanPastedToken(raw: string): string {
  return raw
    .replace(/^[<\[({（「『"'`*]+/, '')
    .replace(/[>\]})）」』"'`*,;!、。・]+$/, '');
}

function isPlausibleBareHost(value: string): boolean {
  const m = /^([A-Za-z0-9.-]+)(?::(\d{1,5}))?\/?$/.exec(value);
  if (!m) return false;
  const host = m[1];
  if (/^(?:localhost|127\.0\.0\.1)$/i.test(host)) return true;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) return true;
  const labels = host.split('.');
  if (labels.length < 2) return false;
  if (labels.some((l) => !l || l.length > 63 || !/^[A-Za-z0-9-]+$/.test(l) || l.startsWith('-') || l.endsWith('-'))) return false;
  const tld = labels[labels.length - 1];
  return tld.length >= 2 && /[A-Za-z]/.test(tld);
}

function classifyOriginToken(raw: string): { origin: string | null; problem: SignInPasteProblem | null } {
  const token = cleanPastedToken(raw.trim());
  if (!token) return { origin: null, problem: null };
  const kind = classifyGateUrl(token);
  if (kind === 'ok') {
    try { return { origin: normalizeOrigin(token), problem: null }; } catch { return { origin: null, problem: 'path' }; }
  }
  if (kind === 'http') return { origin: null, problem: 'http' };
  if (kind === 'path') return { origin: null, problem: 'path' };
  return { origin: null, problem: null };
}

function findPasteOrigin(input: string): { origin: string | null; problem: SignInPasteProblem | null } {
  const single = cleanPastedToken(input.trim());
  if (!/\s/.test(single) && (/^[^\s/:：]+:\//.test(single) || isPlausibleBareHost(single))) {
    return classifyOriginToken(single);
  }

  // Never extract just the hostname from userinfo, mail, another protocol or a URL with a path.
  // The named server wins even if invalid; a later documentation link is not a fallback.
  const lines = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const label = SERVER_LABEL.exec(line);
    if (!label) continue;
    const value = line.slice(label.index + label[0].length)
      .replace(/^[*\s]*(?:[（(]オリジンのみ[）)])?[*\s:：=→]*/, '') || lines[i + 1] || '';
    const token = cleanPastedToken(value.split(/[\s、。]/, 1)[0]);
    if (/^https?:\/\//i.test(token) || isPlausibleBareHost(token)) return classifyOriginToken(token);
    return { origin: null, problem: 'path' };
  }

  let problem: SignInPasteProblem | null = null;
  for (const token of input.match(SCHEME_URL) ?? []) {
    const result = classifyOriginToken(token);
    if (result.origin) return result;
    problem ??= result.problem;
  }
  return { origin: null, problem };
}

function maskForUsername(line: string): string {
  return line
    .replace(SCHEME_URL, ' ')
    .replace(/[A-Za-z0-9._%+-]+:[^\s/@]+@[^\s]+/g, ' ')
    .replace(/(?:パスワード|password|passwd|pass|トークン|token|シークレット|secret|cookie|セッション|session)\s*[:：=→]\s*[^\s、,;；。]+/gi, ' ');
}

function validUsername(raw: string): string | null {
  const value = raw.replace(/^[「『"'`]+/, '').replace(/[」』"'`]+$/, '').trim();
  if (!value || value.length > 128) return null;
  if (!/[\p{L}\p{N}]/u.test(value)) return null;
  if (!/^[\p{L}\p{N}._@+-]+$/u.test(value)) return null;
  if (BAD_USERNAME.test(value) || SECRET_WORDS.test(value) || /認証|方式|auth(?:entication)?$/i.test(value)) return null;
  return value;
}

function explicitUsername(line: string): string | null {
  const masked = maskForUsername(line).replace(/\*\*/g, '');
  const patterns = [
    /(?:ユーザー名|ログインユーザー|ユーザーID)\s*(?:は|:|：|=|→)\s*[「『"'`]?([^\s、,;；。・()（）\[\]「」『』"'`<>:：/\\]{1,128})/g,
    /(?:^|[^A-Za-z_])(?:username|user[ \t]*name|user)["']?\s*(?::|：|=|→)\s*[「『"'`]?([^\s、,;；。・()（）\[\]「」『』"'`<>:：/\\]{1,128})/gi,
    /(?:ユーザー名|ログインユーザー|ユーザーID)[ \t]+([A-Za-z0-9._@+-]{1,128})/g,
  ] as const;
  for (const pattern of patterns) {
    for (const match of masked.matchAll(pattern)) {
      const value = validUsername(match[1]);
      if (value) return value;
    }
  }
  return null;
}

function usernameFromLoginLine(line: string): string | null {
  const masked = maskForUsername(line).replace(/\*\*/g, '');
  const match = /(?:ログイン方法とユーザー名|login\s+method\s+and\s+username)["']?\s*[:：=→]\s*(.+)$/i.exec(masked.trim());
  if (!match) return null;
  const rest = match[1];
  // Only a method wording makes a trailing name safe to read; a bare password value is never a username.
  if (!/(?:認証|方式|方法|auth(?:entication)?|method|basic|oauth|ldap|sso)/i.test(rest)) return null;
  for (const part of rest.split(/[\/／|｜・,、()（）]+/).map((s) => s.trim()).filter(Boolean)) {
    const value = validUsername(part);
    if (value) return value;
  }
  return null;
}

function findPasteUsername(input: string): string | null {
  const lines = input.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const direct = explicitUsername(line);
    if (direct) return direct;
    const login = usernameFromLoginLine(line);
    if (login) return login;
    const bareLabel = /^(?:ユーザー名|ログインユーザー|ユーザーID|username|user[ \t]*name|user)\s*[:：]?\s*$/i.test(maskForUsername(line).trim());
    if (bareLabel) {
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (next) {
        const value = validUsername(cleanPastedToken(maskForUsername(next).trim()).split(/[\s、,;；。]/)[0] ?? '');
        if (value) return value;
      }
    }
    const loginLabelOnly = /^(?:ログイン方法とユーザー名|login\s+method\s+and\s+username)\s*[:：]?\s*$/i.test(maskForUsername(line).trim());
    if (loginLabelOnly) {
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (next) {
        const value = usernameFromLoginLine(`ログイン方法とユーザー名: ${next}`);
        if (value) return value;
      }
    }
  }
  return null;
}

/**
 * Parse a pasted URL or the PC AI result into an origin-only server and, when clearly labelled, a username.
 * Strict origin validation and the existing http/path boundaries stay in charge; passwords, tokens, URL
 * userinfo and ambiguous prose are never returned.
 */
export function parseSignInPaste(text: string): SignInPasteResult {
  // Do not turn an incomplete token at the clipboard limit into a different, valid origin.
  let input = text.slice(0, MAX_PASTE_TEXT);
  if (text.length > MAX_PASTE_TEXT) input = input.slice(0, input.lastIndexOf('\n') + 1);
  const { origin, problem } = findPasteOrigin(input);
  if (!origin) return { origin: null, username: null, problem };
  return { origin, username: findPasteUsername(input), problem: null };
}
