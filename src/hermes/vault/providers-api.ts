// AI providers and API keys on the gateway (D-Providers / D-ApiKeys). Pure TS over HermesClient, so
// `bun poc/test-vault-providers.ts` drives it with a fake.
// - RPC (Hermes v1.1.2 tui_gateway/methods_complete.py): model.options (read), model.save_key / model.disconnect (writes).
//   The writes' contracts carry no `profile` (an extra key answers 4000): they act on the connection's profile, the one
//   the WS ticket binds — under TEST_PROFILE_ONLY the test profile, which writeRpc requires as the connected authority.
// - HTTP (hermes_cli/web_routers/config_env.py, oauth.py): GET /api/env, GET /api/providers/oauth, the OAuth poll (reads),
//   PUT / DELETE /api/env, POST /api/providers/validate, the OAuth start / submit / sign-out (writes). Under
//   TEST_PROFILE_ONLY HermesClient.requestHttp refuses every one of these writes (auth.json is shared with `default`);
//   the code below is the real path once the guard is off. A dev-attach connection has no HTTP session at all.
// Keys are input-only: a value is sent once, never read back (GET /api/env carries redacted previews only), never
// written back from a preview, and scrubbed from any error.
import type { HermesClient } from '../transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../transport/client';
import type {
  ModelDisconnectParams, ModelDisconnectResult, ModelOptionProvider, ModelOptionsResult, ModelSaveKeyParams, ModelSaveKeyResult,
} from '../vendor/gateway-contract.generated';
import { FlowCancelled, pollUntil, type PollOptions } from '../connectors/connectors-api';
import { guardSecrets, isRedactedPreview, previewText } from './secrets';

export type ProvidersClient = Pick<HermesClient, 'readRpc' | 'writeRpc' | 'requestHttp'>;

/** The profile the settings act on: the given one, else the test profile (TEST_PROFILE_ONLY) or `default`. */
export function settingsProfile(profile?: string | null): string {
  return profile || (TEST_PROFILE_ONLY ? TEST_PROFILE : 'default');
}
/** True while HTTP writes (API keys, OAuth sign-in / sign-out) are refused by HermesClient (TEST_PROFILE_ONLY). */
export const HTTP_WRITES_GUARDED = TEST_PROFILE_ONLY;

const query = (profile?: string | null) => `?profile=${encodeURIComponent(settingsProfile(profile))}`;
const getJson = async <T>(c: ProvidersClient, path: string): Promise<T> => (await c.requestHttp(path)).json() as Promise<T>;
const sendJson = async <T>(c: ProvidersClient, method: string, path: string, body?: unknown): Promise<T> => {
  const init: RequestInit = { method };
  if (body !== undefined) Object.assign(init, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return (await c.requestHttp(path, init)).json() as Promise<T>;
};
const seg = encodeURIComponent;

/** True when the failure only means "no HTTP here" (dev-attach) or "HTTP writes are guarded" — not a server error. */
export const isHttpUnavailable = (e: unknown) =>
  ['No HTTP session', 'Test authority required'].includes((e as Error | null)?.message ?? '');

// ---------------------------------------------------------------- env (GET /api/env)
export interface EnvKey {
  name: string;
  isSet: boolean;
  /** The server's masked preview (`sk-a...wxyz`), display only; null when unset. */
  preview: string | null;
  description: string;
  /** provider | tool | skill | messaging | setting | custom */
  category: string;
  isPassword: boolean;
  tools: string[];
  advanced: boolean;
  custom: boolean;
  /** The catalog provider this variable belongs to ('' when none), and every provider sharing it. */
  provider: string;
  providers: string[];
  providerLabel: string;
  primary: boolean;
  channelManaged: boolean;
}

interface EnvRowWire {
  is_set?: boolean; redacted_value?: string | null; description?: string; category?: string; is_password?: boolean;
  tools?: string[]; advanced?: boolean; custom?: boolean; provider?: string; provider_label?: string;
  provider_profiles?: { provider?: string }[]; provider_primary?: boolean; channel_managed?: boolean;
}

export function toEnvKeys(raw: Record<string, EnvRowWire>): EnvKey[] {
  return Object.entries(raw ?? {}).map(([name, r]) => {
    const provider = r.provider ?? '';
    const providers = [...new Set([provider, ...(r.provider_profiles ?? []).map((p) => p.provider ?? '')].filter(Boolean))];
    return {
      name, isSet: !!r.is_set, preview: r.is_set ? previewText(r.redacted_value) : null, description: r.description ?? '',
      category: r.category ?? '', isPassword: !!r.is_password, tools: r.tools ?? [], advanced: !!r.advanced, custom: !!r.custom,
      provider, providers, providerLabel: r.provider_label ?? '', primary: !!r.provider_primary, channelManaged: !!r.channel_managed,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadEnvKeys(c: ProvidersClient, profile?: string): Promise<EnvKey[]> {
  return toEnvKeys(await getJson<Record<string, EnvRowWire>>(c, '/api/env' + query(profile)));
}

/**
 * D-ApiKeys' lists: `set` = secrets the person keeps on the server for skills and tools (provider keys live in
 * D-Providers, messaging credentials on their channel); `available` = known tool / skill keys not set yet.
 */
export function apiKeyGroups(keys: readonly EnvKey[]): { set: EnvKey[]; available: EnvKey[] } {
  const mine = keys.filter((k) => !k.channelManaged && k.category !== 'provider');
  return {
    set: mine.filter((k) => k.isSet && (k.isPassword || k.custom)),
    available: mine.filter((k) => !k.isSet && k.isPassword && !k.advanced && (k.category === 'tool' || k.category === 'skill')),
  };
}

const TOOL_USE: Record<string, string> = {
  web_search: 'Web 検索', web_extract: 'Web ページの取得', text_to_speech: '読み上げ', vision_analyze: '画像の解析',
  image_generate: '画像の生成', browser_navigate: 'ブラウザ操作', transcribe: '文字起こし',
};
/** What a key is for, in a few words (読み上げ / Web 検索 / 自分で追加 …). */
export function keyUse(k: EnvKey): string {
  const uses = [...new Set(k.tools.map((t) => TOOL_USE[t]).filter(Boolean))];
  if (uses.length) return uses.slice(0, 2).join('・');
  if (k.custom) return '自分で追加';
  if (k.providerLabel) return k.providerLabel;
  if (k.category === 'skill') return 'スキル';
  if (k.category === 'tool') return 'ツール';
  return k.description.split(/[.(（]/)[0].trim().slice(0, 40) || 'その他';
}

/** Why a variable name cannot be used (Japanese), or null. Names are upper-case: WEATHER_API_KEY. */
export function envNameProblem(name: string): string | null {
  const v = name.trim();
  if (!v) return '名前を入れてください';
  return /^[A-Z][A-Z0-9_]{2,}$/.test(v) ? null : '名前は英大文字・数字・_ で、3 文字以上にしてください';
}
/** Why a value cannot be written (Japanese), or null. A redacted preview never gains write authority. */
export function secretValueProblem(value: string): string | null {
  if (!value.trim()) return '値を入れてください';
  if (isRedactedPreview(value)) return '伏せ字の値は保存できません。キーをそのまま貼り付けてください';
  return null;
}

/** PUT /api/env (writes .env and rotates stale mirrors on the server). */
export async function saveEnvKey(c: ProvidersClient, name: string, value: string, profile?: string): Promise<unknown> {
  const problem = envNameProblem(name) ?? secretValueProblem(value);
  if (problem) throw Error(problem);
  return guardSecrets(sendJson(c, 'PUT', '/api/env' + query(profile), { key: name.trim(), value: value.trim() }), [value]);
}
/** DELETE /api/env (clears .env and the credential's mirrors). */
export async function deleteEnvKey(c: ProvidersClient, name: string, profile?: string): Promise<unknown> {
  const problem = envNameProblem(name);
  if (problem) throw Error(problem);
  return sendJson(c, 'DELETE', '/api/env' + query(profile), { key: name.trim() });
}

export interface KeyCheck {
  /** False only when the provider answered and refused the key. */
  ok: boolean;
  /** False when the probe could not run (no probe for this key, offline, no HTTP, guarded): save with no verdict. */
  reachable: boolean;
}
/** POST /api/providers/validate: a live probe before saving. Anything but a definite refusal lets the save go on. */
export async function checkKey(c: ProvidersClient, envVar: string | null, value: string): Promise<KeyCheck> {
  if (!envVar) return { ok: true, reachable: false };
  try {
    const r = await guardSecrets(sendJson<{ ok?: boolean; reachable?: boolean }>(c, 'POST', '/api/providers/validate', { key: envVar, value: value.trim() }), [value]);
    return { ok: r.ok !== false || r.reachable === false, reachable: !!r.reachable };
  } catch (e) {
    // the connection changed mid-probe: the save that follows would land on the new one, so stop it
    if ((e as Error | null)?.message === 'Cancelled') throw e;
    return { ok: true, reachable: false };
  }
}

// ---------------------------------------------------------------- providers (model.options + OAuth cards + env)
/** api_key: a pasted key. oauth: a browser sign-in. local: a model on the server. external: set up on the server only. */
export type ProviderKind = 'api_key' | 'oauth' | 'local' | 'external' | 'unknown';

export interface OauthCard {
  flow: 'device_code' | 'pkce' | 'external' | string;
  loggedIn: boolean;
  source: string | null;
  sourceLabel: string | null;
  /** Where the login came from (an email, a file), display only. */
  account: string | null;
  disconnectable: boolean;
  /** Signed in through the default profile; sign out there. */
  inherited: boolean;
  cliCommand: string | null;
}

export interface ProviderEntry {
  slug: string;
  name: string;
  kind: ProviderKind;
  connected: boolean;
  current: boolean;
  /** Models it offers (null when unknown). */
  models: number | null;
  /** The variable its key goes in (ANTHROPIC_API_KEY), when known. */
  keyEnv: string | null;
  keySet: boolean;
  /** The saved key's masked preview (from GET /api/env), display only. */
  keyPreview: string | null;
  oauth: OauthCard | null;
}

export interface ProvidersData {
  providers: ProviderEntry[];
  currentProvider: string | null;
  currentModel: string | null;
  /** Each provider's models as Hermes lists them (which ones the pickers show is this device's setting). */
  modelLists: ModelOptionProvider[];
  /** False when the HTTP reads failed (dev-attach): kinds of connected providers may be `unknown`. */
  httpRead: boolean;
}

interface OauthWire {
  id: string; name?: string; flow?: string; cli_command?: string | null; disconnectable?: boolean;
  disconnect_hint?: string | null;
  status?: { logged_in?: boolean; source?: string | null; source_label?: string | null; account_email?: string | null; inherited?: boolean } | null;
}

const IN_APP_FLOWS = ['device_code', 'pkce'];
const toCard = (o: OauthWire): OauthCard => ({
  flow: o.flow ?? 'external', loggedIn: !!o.status?.logged_in,
  source: o.status?.source ?? null, sourceLabel: o.status?.source_label ?? null,
  account: o.status?.account_email ?? o.status?.source_label ?? null,
  disconnectable: o.disconnectable !== false && !o.disconnect_hint, inherited: !!o.status?.inherited,
  // hermes login is deprecated: point at its replacement
  cliCommand: o.cli_command?.trim().replace(/^hermes login\b.*$/, 'hermes model') || null,
});

function kindOf(p: ModelOptionProvider, card: OauthCard | null, keySet: boolean, primaryEnv: string | null): ProviderKind {
  const at = p.auth_type ?? null;
  if (at === 'local' || p.source === 'local-runtime') return 'local';
  if (keySet) return 'api_key';
  if (card && IN_APP_FLOWS.includes(card.flow)) return 'oauth';
  // Connected rows can omit auth_type. Keep the key form alongside an external card when the key env is known.
  if (at === 'api_key' || (!at && card?.flow === 'external' && primaryEnv)) return 'api_key';
  if (at || card || p.is_user_defined) return 'external';
  return 'unknown';
}

/** Joins model.options rows (include_unconfigured), the OAuth cards and the env rows into one list, connected first. */
export function joinProviders(options: ModelOptionsResult, oauth: readonly OauthWire[] | null, env: readonly EnvKey[] | null): ProviderEntry[] {
  const cards = new Map((oauth ?? []).map((o) => [o.id, o]));
  const out: ProviderEntry[] = [];
  const seen = new Set<string>();
  for (const p of options.providers ?? []) {
    if (!p.slug || seen.has(p.slug) || p.auth_type === 'virtual') continue;
    seen.add(p.slug);
    const wire = cards.get(p.slug);
    const card = wire ? toCard(wire) : null;
    const keys = (env ?? []).filter((k) => k.providers.includes(p.slug) && k.isPassword);
    const key = keys.find((k) => k.isSet && k.primary) ?? keys.find((k) => k.isSet) ?? null;
    const primaryEnv = p.key_env || keys.find((k) => k.primary)?.name || null;
    const keyEnv = primaryEnv || keys[0]?.name || null;
    const kind = kindOf(p, card, !!key, primaryEnv);
    out.push({
      slug: p.slug, name: p.name || p.slug, kind, connected: p.authenticated !== false || !!card?.loggedIn,
      current: !!p.is_current, models: p.total_models ?? p.models?.length ?? null, keyEnv, keySet: !!key, keyPreview: key?.preview ?? null, oauth: card,
    });
  }
  // OAuth-only cards (an account sign-in model.options does not list)
  for (const o of oauth ?? []) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    const card = toCard(o);
    out.push({
      slug: o.id, name: o.name || o.id, kind: IN_APP_FLOWS.includes(card.flow) ? 'oauth' : 'external', connected: card.loggedIn,
      current: false, models: null, keyEnv: null, keySet: false, keyPreview: null, oauth: card,
    });
  }
  const rank = (e: ProviderEntry) => (e.current ? 0 : e.connected ? 1 : 2);
  return out.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).map(({ e }) => e);
}

export async function loadProviders(c: ProvidersClient, profile?: string): Promise<ProvidersData> {
  const [options, oauth, env] = await Promise.allSettled([
    c.readRpc<ModelOptionsResult>('model.options', { profile: settingsProfile(profile), include_unconfigured: true }),
    getJson<{ providers?: OauthWire[] }>(c, '/api/providers/oauth' + query(profile)),
    loadEnvKeys(c, profile),
  ]);
  if (options.status === 'rejected') throw options.reason;
  const cards = oauth.status === 'fulfilled' ? oauth.value.providers ?? [] : null;
  const keys = env.status === 'fulfilled' ? env.value : null;
  return {
    providers: joinProviders(options.value, cards, keys),
    currentProvider: options.value.provider ?? null, currentModel: options.value.model ?? null,
    modelLists: options.value.providers ?? [],
    httpRead: cards !== null && keys !== null,
  };
}

/** A server-side alternative to entering an API key, not an in-app OAuth action. */
export function providerCliCommand(e: ProviderEntry): string | null {
  return e.kind === 'api_key' && e.oauth?.flow === 'external' ? e.oauth.cliCommand ?? 'hermes model' : null;
}

/** The status line of a row (mock: API キー · 設定済み / サインイン済み / 接続済み; unset: how it connects). */
export function providerSub(e: ProviderEntry): string {
  if (e.connected) {
    if (providerCliCommand(e) && !e.keySet) return 'サーバーで設定済み';
    return { api_key: 'API キー · 設定済み', oauth: 'サインイン済み', local: 'ローカル · 接続済み', external: 'サーバーで設定済み', unknown: '接続済み' }[e.kind];
  }
  if (providerCliCommand(e)) return 'API キー / サーバー側の CLI';
  return { api_key: 'API キー', oauth: 'サインイン', local: 'サーバー上のモデル', external: 'サーバーで設定', unknown: '未設定' }[e.kind];
}
/** The short badge: API キー / サインイン済み / ローカル / 未設定. */
export function providerBadge(e: ProviderEntry): string {
  if (!e.connected) return '未設定';
  if (providerCliCommand(e) && !e.keySet) return 'サーバー';
  return { api_key: 'API キー', oauth: 'サインイン済み', local: 'ローカル', external: 'サーバー', unknown: '接続済み' }[e.kind];
}

/** What the provider sheet offers, given whether HTTP writes are allowed here. */
export interface ProviderActions {
  /** Paste a (new) key: model.save_key (RPC). */
  saveKey: boolean;
  /** Remove its keys and logins: model.disconnect (RPC). */
  disconnect: boolean;
  /** Browser sign-in: /api/providers/oauth/{id}/start (HTTP). */
  signIn: boolean;
  /** OAuth sign-out: DELETE /api/providers/oauth/{id} (HTTP). */
  signOut: boolean;
  /** Why an action is not offered (Japanese), when one is held back. */
  note: string | null;
}
export function providerActions(e: ProviderEntry, httpWritable: boolean): ProviderActions {
  const none: ProviderActions = { saveKey: false, disconnect: false, signIn: false, signOut: false, note: null };
  const guarded = HTTP_WRITES_GUARDED
    ? 'テストモード中は、ブラウザでのサインインとサインアウトは使えません（サインイン情報を default と共有しているため）'
    : 'この接続ではブラウザでのサインインを使えません。サインインして接続してください';
  if (e.kind === 'api_key') return { ...none, saveKey: true, disconnect: e.connected };
  if (e.kind === 'oauth') {
    if (e.connected && e.oauth?.inherited) return { ...none, note: 'default のプロファイルでサインインしています。外すときはそちらで行います' };
    if (e.connected && e.oauth && !e.oauth.disconnectable) return { ...none, note: 'サーバー側で管理されています。外すときはサーバーで行います' };
    const want = e.connected ? 'signOut' : 'signIn';
    return httpWritable ? { ...none, [want]: true } : { ...none, note: guarded };
  }
  // model.disconnect also drops OAuth grants: with the auth kind unknown (no HTTP reads), offer nothing destructive
  if (e.kind === 'unknown') return { ...none, note: 'つなぎ方を確かめられないため、ここでは変更できません。変えるときはサーバーで行います' };
  const cli = e.oauth?.cliCommand ?? 'hermes model';
  return { ...none, note: e.connected ? 'サーバーで設定されています。変えるときはサーバーで行います' : `サーバーで ${cli} を実行して設定します` };
}

/** True when the sheet can connect it here (a pasted key, or a browser sign-in while HTTP writes are open): つなぐ. */
export function connectsHere(e: ProviderEntry, httpWritable: boolean): boolean {
  const a = providerActions(e, httpWritable);
  return !e.connected && (a.saveKey || a.signIn);
}

/** model.save_key: the key goes to the connection's profile's .env on the server; scrubbed from any error. */
export async function saveProviderKey(c: ProvidersClient, slug: string, apiKey: string): Promise<ModelSaveKeyResult> {
  const problem = secretValueProblem(apiKey);
  if (problem) throw Error(problem);
  return guardSecrets(
    c.writeRpc<ModelSaveKeyResult>('model.save_key', { slug, api_key: apiKey.trim() } satisfies ModelSaveKeyParams), [apiKey], 'model.save_key');
}
/** model.disconnect: removes the provider's env keys and its auth-store logins in the connection's profile. */
export const disconnectProvider = (c: ProvidersClient, slug: string) =>
  c.writeRpc<ModelDisconnectResult>('model.disconnect', { slug } satisfies ModelDisconnectParams);

// ---------------------------------------------------------------- OAuth sign-in (browser)
export function deviceCodeForClipboard(providerId: string, userCode: string): string {
  return providerId === 'openai-codex' ? userCode.replace(/[-\s]/g, '') : userCode.trim();
}

export interface OauthStart {
  sessionId: string;
  flow: 'device_code' | 'pkce';
  /** The page to open (verification_url or auth_url). */
  url: string;
  /** The code to type on the page (device-code flows). */
  userCode: string | null;
  expiresIn: number;
  pollInterval: number;
}
interface StartWire {
  session_id: string; flow: string; verification_url?: string; auth_url?: string; user_code?: string;
  expires_in?: number; poll_interval?: number;
}
export async function startProviderOauth(c: ProvidersClient, id: string, profile?: string): Promise<OauthStart> {
  const r = await sendJson<StartWire>(c, 'POST', `/api/providers/oauth/${seg(id)}/start${query(profile)}`);
  const url = r.verification_url || r.auth_url;
  if (!r.session_id || !url) throw Error('サインインを始められませんでした');
  return {
    sessionId: r.session_id, flow: r.flow === 'pkce' ? 'pkce' : 'device_code', url, userCode: r.user_code ?? null,
    expiresIn: r.expires_in ?? 900, pollInterval: r.poll_interval ?? 3,
  };
}

export interface OauthPoll {
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'error' | 'cancelled' | string;
  account: string | null;
  error: string | null;
}
export async function pollProviderOauth(c: ProvidersClient, id: string, sessionId: string, profile?: string): Promise<OauthPoll> {
  const r = await getJson<{ status?: string; account_email?: string | null; error_message?: string | null }>(
    c, `/api/providers/oauth/${seg(id)}/poll/${seg(sessionId)}${query(profile)}`);
  return { status: r.status ?? 'error', account: r.account_email ?? null, error: r.error_message ?? null };
}
/** Pasted code or callback address for a PKCE flow (POST …/submit); the code is scrubbed from any error. */
export async function submitProviderOauthCode(c: ProvidersClient, id: string, sessionId: string, code: string, profile?: string) {
  const v = code.trim();
  if (!v) throw Error('コードかアドレスを貼り付けてください');
  const r = await guardSecrets(sendJson<{ ok?: boolean; status?: string; message?: string }>(
    c, 'POST', `/api/providers/oauth/${seg(id)}/submit${query(profile)}`, { session_id: sessionId, code: v }), [code]);
  if (!r.ok) throw Error('コードを受け付けませんでした。もう一度お試しください');
  return r;
}
export const cancelProviderOauth = (c: ProvidersClient, sessionId: string, profile?: string) =>
  sendJson<{ ok?: boolean }>(c, 'DELETE', `/api/providers/oauth/sessions/${seg(sessionId)}${query(profile)}`);
/** DELETE /api/providers/oauth/{id}: signs this profile out of the provider. */
export const signOutProvider = (c: ProvidersClient, id: string, profile?: string) =>
  sendJson<{ ok?: boolean }>(c, 'DELETE', `/api/providers/oauth/${seg(id)}${query(profile)}`);

const FAILED: Record<string, string> = {
  denied: 'サインインが拒否されました', expired: '時間内にサインインされませんでした。もう一度お試しください',
  cancelled: 'サインインを取り消しました',
};

export interface OauthFlowOptions extends Pick<PollOptions, 'signal' | 'sleep' | 'now' | 'timeoutMs' | 'intervalMs'> {
  profile?: string;
  /** Opens the sign-in page (the app passes expo-web-browser's openBrowserAsync). */
  openUrl: (url: string) => Promise<unknown>;
  /** Recheck this run after async clipboard work, before opening its page. */
  onStarted?: (start: OauthStart, isWaiting: () => boolean) => void;
}

/**
 * start → open the page (manual for a visible device code) → poll until approved or a definite failure.
 * Cancel (signal), timeout or an automatic open failure cancels the server session.
 */
export async function runProviderOauth(c: ProvidersClient, id: string, o: OauthFlowOptions): Promise<{ account: string | null }> {
  if (o.signal?.aborted) throw new FlowCancelled();
  const start = await startProviderOauth(c, id, o.profile);
  const inner = new AbortController();
  const stop = () => inner.abort();
  o.signal?.addEventListener('abort', stop);
  let openFailed = false;
  let sessionGone = false;
  try {
    if (o.signal?.aborted) throw new FlowCancelled();
    const now = o.now ?? Date.now;
    const timeoutMs = o.timeoutMs ?? Math.min(start.expiresIn, 900) * 1000;
    const deadline = now() + timeoutMs;
    o.onStarted?.(start, () => !inner.signal.aborted && now() < deadline);
    if (start.flow !== 'device_code' || !start.userCode) {
      o.openUrl(start.url).catch(() => { openFailed = true; inner.abort(); });
    }
    const result = await pollUntil(async () => {
      try {
        const r = await pollProviderOauth(c, id, start.sessionId, o.profile);
        return r.status === 'pending' ? null : r;
      } catch (e) {
        const { status, message } = (e ?? {}) as { status?: number; message?: string };
        // A missing session or a change of connection leaves nothing we can safely cancel.
        if (status === 404) return { gone: Error(FAILED.expired) };
        if (status === 401 || message === 'Cancelled' || isHttpUnavailable(e)) return { gone: e };
        // The browser may be in front for minutes. Keep polling until the device code expires.
        if (status == null || (status >= 500 && status < 600)) return null;
        throw e;
      }
    }, {
      signal: inner.signal, sleep: o.sleep, now: o.now,
      intervalMs: o.intervalMs ?? Math.max(2, start.pollInterval) * 1000,
      timeoutMs,
    });
    stop();
    if ('gone' in result) {
      sessionGone = true;
      throw result.gone;
    }
    if (result.status !== 'approved') throw Error(FAILED[result.status] ?? 'サインインできませんでした');
    return { account: result.account };
  } catch (e) {
    stop(); // invalidate pending clipboard work before awaiting server cleanup
    if (!sessionGone) await cancelProviderOauth(c, start.sessionId, o.profile).catch(() => {});
    if (openFailed) throw Error('ブラウザを開けませんでした');
    throw e;
  } finally {
    o.signal?.removeEventListener('abort', stop);
  }
}
