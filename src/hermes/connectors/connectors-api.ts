// Connectors (hosted apps through the Nous portal) and MCP servers on the gateway: Hermes v0.23.6 `connectors.*` and
// `mcp.*`, plus the two browser sign-in flows (connect an app; MCP OAuth). Pure TS over HermesClient.readRpc/writeRpc,
// so `bun poc/test-connectors-mcp.ts` drives it with a fake. Every call names its profile; under TEST_PROFILE_ONLY
// writeRpc refuses any profile but the test one.
import type { HermesClient } from '../transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../transport/client';
import { jsonRpcErrorReason } from '../vendor/json-rpc-channel';
import type {
  ConnectionOperationStatus, ConnectionOperationTarget, ConnectionTargetState, ConnectorAccountRow,
  ConnectorAccountsRemoveResult, ConnectorAccountsResult, ConnectorCatalogRow, ConnectorPolicyGetResult,
  ConnectorPolicySetResult, ConnectorsCatalogResult, ConnectorsConnectResult, ConnectorsListResult, ConnectorToolsResult,
  McpCatalogResult, McpOauthCancelResult, McpOauthCallbackResult, McpOauthPollResult, McpOauthStartResult, McpProbeTool,
  McpServersAddResult, McpServersListResult, McpServersRemoveResult, McpServersSetApiKeyResult, McpServersStatusResult,
  McpServersTestResult,
} from '../vendor/gateway-contract.generated';

export type ConnectorClient = Pick<HermesClient, 'readRpc' | 'writeRpc'>;

/** The profile a connector / MCP call targets: the given one, else the test profile (TEST_PROFILE_ONLY) or `default`. */
export function connectorProfile(profile?: string | null): string {
  return profile || (TEST_PROFILE_ONLY ? TEST_PROFILE : 'default');
}

const ACCOUNT = { type: 'account' } as const;
const read = <T>(c: ConnectorClient, method: string, profile: string | null | undefined, params: Record<string, unknown> = {}) =>
  c.readRpc<T>(method, { ...params, profile: connectorProfile(profile) });
const write = <T>(c: ConnectorClient, method: string, profile: string | null | undefined, params: Record<string, unknown> = {}) =>
  c.writeRpc<T>(method, { ...params, profile: connectorProfile(profile) });

// ---------------------------------------------------------------- hosted connectors (reads)
// connectors.list (marks connected apps as seen) and connectors.tools (may create the guest identity) write on the
// server, so they go through writeRpc's profile guard although their names read like reads.
export const listConnectors = (c: ConnectorClient, profile?: string) =>
  write<ConnectorsListResult>(c, 'connectors.list', profile, { owner: ACCOUNT });
export const connectorCatalog = (c: ConnectorClient, profile?: string) =>
  read<ConnectorsCatalogResult>(c, 'connectors.catalog', profile);
export const connectorAccounts = (c: ConnectorClient, profile?: string, connector?: string) =>
  read<ConnectorAccountsResult>(c, 'connectors.accounts', profile, connector ? { connector } : {});
export const connectorTools = (c: ConnectorClient, slug: string, profile?: string, refresh = false) =>
  write<ConnectorToolsResult>(c, 'connectors.tools', profile, { slug, refresh });
export const connectorPolicy = (c: ConnectorClient, profile?: string) =>
  read<ConnectorPolicyGetResult>(c, 'connectors.policy.get', profile);
export const operationStatus = (c: ConnectorClient, opId: string, profile?: string) =>
  read<ConnectionOperationStatus>(c, 'connectors.operation.status', profile, { owner: ACCOUNT, op_id: opId });

// ---------------------------------------------------------------- hosted connectors (writes)
export interface ConnectAddress {
  /** Names the account to add or repair. */
  alias?: string;
  /** Repairs an unnamed account (only with reconnect). */
  connectionId?: string;
}

export function startConnect(c: ConnectorClient, slug: string, profile?: string, reconnect = false, address: ConnectAddress = {}) {
  const params: Record<string, unknown> = { owner: ACCOUNT, connectors: [slug], reconnect };
  if (address.alias) params.alias = address.alias;
  else if (reconnect && address.connectionId) params.connection_id = address.connectionId;
  return write<ConnectorsConnectResult>(c, 'connectors.connect', profile, params);
}
export const wakeOperation = (c: ConnectorClient, opId: string, profile?: string) =>
  write<{ status: 'ok' }>(c, 'connectors.operation.wake', profile, { owner: ACCOUNT, op_id: opId });
/** Ends an open sign-in (the desktop's "stop waiting"): the operation settles as `continue`. */
export const giveUpOperation = (c: ConnectorClient, opId: string, profile?: string) =>
  write<{ status: 'ok'; settled: boolean }>(c, 'connection.respond', profile, { owner: ACCOUNT, op_id: opId, result: { settled_by: 'continue' } });
export const renameAccount = (c: ConnectorClient, connectionId: string, alias: string, profile?: string) =>
  write<ConnectorAccountRow>(c, 'connectors.accounts.rename', profile, { connection_id: connectionId, alias: alias.trim() });
export const removeAccount = (c: ConnectorClient, connectionId: string, profile?: string) =>
  write<ConnectorAccountsRemoveResult>(c, 'connectors.accounts.remove', profile, { connection_id: connectionId });

/** The member layer's revision, the only one a write may name; null = the rules are read-only here. */
export function memberRevision(policy: ConnectorPolicyGetResult | null | undefined): string | null {
  return policy?.layers.find((l) => l.kind === 'member')?.revision ?? null;
}
/** Tools the member layer turned off for one connector. */
export function disabledTools(policy: ConnectorPolicyGetResult | null | undefined, slug: string): string[] {
  const body = policy?.layers.find((l) => l.kind === 'member')?.body;
  return body && 'tools' in body ? [...(body.tools[slug] ?? [])] : [];
}
export function setDisabledTools(c: ConnectorClient, slug: string, disabled: readonly string[], revision: string, profile?: string) {
  return write<ConnectorPolicySetResult>(c, 'connectors.policy.set', profile, {
    change: { type: 'tools', connector: slug, disabled_tools: [...new Set(disabled)] }, expected_revision: revision,
  });
}
export function setConnectorEnabled(c: ConnectorClient, slug: string, enabled: boolean, revision: string, profile?: string) {
  return write<ConnectorPolicySetResult>(c, 'connectors.policy.set', profile, {
    change: { type: 'connector', connector: slug, enabled }, expected_revision: revision,
  });
}

// ---------------------------------------------------------------- MCP servers
export const listMcpServers = (c: ConnectorClient, profile?: string) => read<McpServersListResult>(c, 'mcp.servers.list', profile);
export const mcpStatus = (c: ConnectorClient, profile?: string) => read<McpServersStatusResult>(c, 'mcp.servers.status', profile);
export const mcpCatalog = (c: ConnectorClient, profile?: string) => read<McpCatalogResult>(c, 'mcp.catalog', profile);

export interface McpServerDraft {
  name: string;
  /** A catalog entry's name; its url / command fill in what `config` leaves out. */
  preset?: string;
  url?: string;
  command?: string;
  args?: string[];
  /** stdio env (values go to the server's config; prefer setMcpApiKey for secrets). */
  env?: Record<string, string>;
  /** `oauth` asks for a browser sign-in after adding. */
  auth?: 'oauth';
  /** Sent as `bearer_token` (written to the profile's .env); never logged nor echoed in errors. */
  apiKey?: string;
}

export async function addMcpServer(c: ConnectorClient, draft: McpServerDraft, profile?: string): Promise<McpServersAddResult> {
  const config: Record<string, unknown> = {};
  if (draft.url?.trim()) config.url = draft.url.trim();
  if (draft.command?.trim()) {
    config.command = draft.command.trim();
    config.args = draft.args ?? [];
    if (draft.env && Object.keys(draft.env).length) config.env = draft.env;
  }
  if (draft.auth) config.auth = draft.auth;
  const params: Record<string, unknown> = { name: draft.name.trim() };
  if (draft.preset) params.preset = draft.preset;
  if (Object.keys(config).length) params.config = config;
  const key = draft.apiKey?.trim();
  if (key) params.bearer_token = key;
  return guardSecret(write<McpServersAddResult>(c, 'mcp.servers.add', profile, params), key);
}
export const removeMcpServer = (c: ConnectorClient, name: string, profile?: string) =>
  write<McpServersRemoveResult>(c, 'mcp.servers.remove', profile, { name });
export const testMcpServer = (c: ConnectorClient, name: string, profile?: string) =>
  write<McpServersTestResult>(c, 'mcp.servers.test', profile, { name });
/** `envVar`: the variable a stdio server reads (default `MCP_<NAME>_API_KEY`; URL servers get a Bearer header). */
export function setMcpApiKey(c: ConnectorClient, name: string, value: string, profile?: string, envVar?: string) {
  const params: Record<string, unknown> = { name, value };
  if (envVar?.trim()) params.env_var = envVar.trim();
  return guardSecret(write<McpServersSetApiKeyResult>(c, 'mcp.servers.set_api_key', profile, params), value);
}

/** Splits a typed command line into command + args (quotes group words; no shell expansion). */
export function splitCommand(line: string): { command: string; args: string[] } {
  const parts = (line.match(/(?:"[^"]*"|'[^']*'|[^\s"']+)+/g) ?? []).map((w) => w.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'));
  return { command: parts[0] ?? '', args: parts.slice(1) };
}

// ---------------------------------------------------------------- secrets & errors
const MASK = '••••';
/** Replaces every occurrence of the secrets in a text. */
export function redact(text: string, secrets: readonly (string | null | undefined)[]): string {
  return secrets.reduce<string>((t, s) => (s ? t.split(s).join(MASK) : t), text);
}
/** Rejects with an error whose message cannot carry the secret (no cause, no data kept). */
async function guardSecret<T>(pending: Promise<T>, secret: string | null | undefined): Promise<T> {
  try {
    return await pending;
  } catch (e) {
    const err = Error(redact((e as Error)?.message ?? String(e), [secret]));
    const code = (e as { code?: unknown })?.code;
    const reason = jsonRpcErrorReason(e);
    throw Object.assign(err, code !== undefined ? { code } : {}, reason !== undefined ? { reason } : {});
  }
}

const REASON_TEXT: Record<string, string> = {
  CONNECTORS_UNAVAILABLE: 'このサーバーではアプリの接続が使えません',
  NEEDS_NOUS_AUTH: 'Nous アカウントへのサインインが必要です',
  POLICY_CONFLICT: 'ほかの場所で設定が変わりました。読み込み直してからもう一度お試しください',
  POLICY_UNAVAILABLE: '許可の設定を読み込めませんでした',
  FORBIDDEN_SCOPE: 'この設定は変更できません',
  ALIAS_TAKEN: 'その呼び名はほかのアカウントで使われています',
  LINK_STILL_VALID: '前のサインインがまだ有効です。ブラウザで続けてください',
  CONNECTION_NOT_FOUND: 'アカウントが見つかりません',
};
/** A short Japanese message for a failed call; never includes params. */
export function describeError(e: unknown, fallback = 'うまくいきませんでした'): string {
  const reason = jsonRpcErrorReason(e) ?? (e as { reason?: unknown } | null)?.reason;
  if (typeof reason === 'string' && REASON_TEXT[reason]) return REASON_TEXT[reason];
  const message = (e as Error | null)?.message ?? '';
  if (e instanceof FlowCancelled) return 'キャンセルしました';
  if (e instanceof FlowTimeout) return '時間内に終わりませんでした。もう一度お試しください';
  if (message === 'Test authority required') return 'テスト中は hermate-test 以外を変更できません';
  if (message === 'Not connected' || message === 'Cancelled') return 'サーバーにつながっていません';
  // the flows' own refusals are already Japanese (gateway texts are English and may carry details)
  return /[\u3040-\u30ff\u4e00-\u9fff]/.test(message) ? message : fallback;
}

// ---------------------------------------------------------------- polling
export class FlowCancelled extends Error {
  constructor() { super('Cancelled by user'); this.name = 'FlowCancelled'; }
}
export class FlowTimeout extends Error {
  constructor() { super('Timed out'); this.name = 'FlowTimeout'; }
}

export interface PollOptions {
  signal?: AbortSignal;
  intervalMs?: number;
  timeoutMs?: number;
  /** Consecutive failed polls tolerated (a reconnect blip) before the last error is thrown. */
  maxErrors?: number;
  /** Test hooks. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });
}

/** Runs `step` until it returns a value (not null), the signal aborts (FlowCancelled) or time runs out (FlowTimeout). */
export async function pollUntil<T>(step: () => Promise<T | null>, o: PollOptions = {}): Promise<T> {
  const { signal, intervalMs = 2000, timeoutMs = 600_000, maxErrors = 3, sleep = abortableSleep, now = Date.now } = o;
  const end = now() + timeoutMs;
  // an in-flight step loses to the abort (its late answer is dropped)
  const aborted = new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(new FlowCancelled());
    signal?.addEventListener('abort', () => reject(new FlowCancelled()), { once: true });
  });
  aborted.catch(() => {});
  let errors = 0;
  for (;;) {
    if (signal?.aborted) throw new FlowCancelled();
    let value: T | null = null;
    try {
      value = await Promise.race([step(), aborted]);
      errors = 0;
    } catch (e) {
      if (signal?.aborted) throw new FlowCancelled();
      if (++errors > maxErrors) throw e;
    }
    if (signal?.aborted) throw new FlowCancelled();
    if (value !== null) return value;
    if (now() >= end) throw new FlowTimeout();
    await sleep(intervalMs, signal);
  }
}

/**
 * Polls (on its own abort controller, tied to the caller's signal) and opens the sign-in page once `urlOf` has one
 * (the start's answer, or a later status). Fails if the page cannot open; the poll stops on any exit; a flow the caller
 * already cancelled never opens the browser.
 */
async function pollWithBrowser<T>(
  o: BrowserFlowOptions, step: () => Promise<T | null>, urlOf: () => string | null | undefined, onReturn?: () => void,
): Promise<T> {
  if (o.signal?.aborted) throw new FlowCancelled();
  const inner = new AbortController();
  const stop = () => inner.abort();
  o.signal?.addEventListener('abort', stop);
  let failOpen: (e: unknown) => void = () => {};
  const openFailed = new Promise<never>((_, reject) => { failOpen = reject; });
  openFailed.catch(() => {});
  let opened = false;
  const tryOpen = () => {
    const url = urlOf();
    if (opened || !url || inner.signal.aborted) return;
    opened = true;
    Promise.resolve().then(() => o.openUrl(url)).then(() => { if (!inner.signal.aborted) onReturn?.(); }, failOpen);
  };
  tryOpen();
  const poll = pollUntil(async () => {
    const value = await step();
    if (value === null) tryOpen();
    return value;
  }, { ...o, signal: inner.signal });
  poll.catch(() => {});
  try {
    return await Promise.race([poll, openFailed]);
  } finally {
    o.signal?.removeEventListener('abort', stop);
    inner.abort();
  }
}

export interface BrowserFlowOptions extends PollOptions {
  profile?: string;
  /** Opens the sign-in page (the app passes expo-web-browser's openBrowserAsync). */
  openUrl: (url: string) => Promise<unknown>;
}

// ---------------------------------------------------------------- connect an app (browser sign-in)
const RESOLVED: readonly ConnectionTargetState[] = ['connected', 'skipped', 'failed', 'expired', 'not_connected'];

export interface ConnectOutcome {
  ok: boolean;
  target: ConnectionOperationTarget | null;
  status: ConnectionOperationStatus;
}

export interface ConnectFlowOptions extends BrowserFlowOptions {
  reconnect?: boolean;
  address?: ConnectAddress;
  onStarted?: (opId: string) => void;
}

/**
 * connectors.connect → open the target's connect_url → poll connectors.operation.status until the target resolves or
 * the operation settles. Cancel (signal) or timeout gives the operation up and removes the half-made account.
 */
export async function runConnectFlow(c: ConnectorClient, slug: string, o: ConnectFlowOptions): Promise<ConnectOutcome> {
  const { profile } = o;
  const start = await startConnect(c, slug, profile, o.reconnect ?? false, o.address);
  o.onStarted?.(start.op_id);
  const targetOf = (s: ConnectionOperationStatus) => s.targets.find((t) => t.name === slug) ?? s.targets[0] ?? null;
  const outcome = (s: ConnectionOperationStatus): ConnectOutcome => {
    const target = targetOf(s);
    return { ok: target?.state === 'connected', target, status: s };
  };
  const done = (s: ConnectionOperationStatus) => {
    const t = targetOf(s);
    return s.settled || (t !== null && RESOLVED.includes(t.state));
  };
  if (done(start)) return outcome(start);
  let last: ConnectionOperationStatus = start;
  const step = async () => {
    last = await operationStatus(c, start.op_id, profile);
    return done(last) ? last : null;
  };
  // a slow prepare answers without the link; a later status carries it
  const urlOf = () => last.targets.find((t) => t.connect_url)?.connect_url;
  try {
    return outcome(await pollWithBrowser(o, step, urlOf, () => void wakeOperation(c, start.op_id, profile).catch(() => {})));
  } catch (e) {
    await giveUpOperation(c, start.op_id, profile).catch(() => {});
    // An add leaves a pending account behind. Only accounts the server still calls pending go (one that finished
    // signing in meanwhile stays); a reconnect's id is the user's existing account, which always stays.
    const ids = new Set(last.targets.map((t) => t.connection_id).filter(Boolean));
    if (!o.reconnect && ids.size) {
      const fresh = await connectorAccounts(c, profile, slug).catch(() => null);
      for (const a of fresh?.accounts ?? []) {
        if (ids.has(a.connection_id) && a.status === 'pending') await removeAccount(c, a.connection_id, profile).catch(() => {});
      }
    }
    throw e;
  }
}

// ---------------------------------------------------------------- MCP OAuth (browser sign-in)
export interface McpOauthOptions extends BrowserFlowOptions {
  /** The flow id, for a pasted-redirect relay (relayMcpRedirect) while the poll runs. */
  onStarted?: (sessionId: string, authUrl: string) => void;
}

/** mcp.servers.oauth.start → open auth_url → poll mcp.servers.oauth.poll; cancel/timeout cancels the flow. Returns the tools. */
export async function runMcpOauth(c: ConnectorClient, name: string, o: McpOauthOptions): Promise<McpProbeTool[]> {
  const { profile } = o;
  const start = await write<McpOauthStartResult>(c, 'mcp.servers.oauth.start', profile, { name });
  const flow = { name, session_id: start.session_id };
  o.onStarted?.(start.session_id, start.auth_url);
  const step = async () => {
    const r = await write<McpOauthPollResult>(c, 'mcp.servers.oauth.poll', profile, flow);
    return r.status === 'pending' ? null : r;
  };
  let result: McpOauthPollResult;
  try {
    result = await pollWithBrowser(o, step, () => start.auth_url);
  } catch (e) {
    await write<McpOauthCancelResult>(c, 'mcp.servers.oauth.cancel', profile, flow).catch(() => {});
    throw e;
  }
  if (result.status !== 'approved') throw Error(result.error_message || 'サインインできませんでした');
  return result.tools ?? [];
}

/** Explicit cancel of a known flow (e.g. a screen leaving with no poll running). */
export const cancelMcpOauth = (c: ConnectorClient, name: string, sessionId: string, profile?: string) =>
  write<McpOauthCancelResult>(c, 'mcp.servers.oauth.cancel', profile, { name, session_id: sessionId });

/** The code / state / error / iss of an OAuth redirect URL (what a phone's browser shows after a loopback redirect). */
export function parseOauthRedirect(text: string): { code?: string; state?: string; error?: string; iss?: string } | null {
  const q = text.trim().match(/\?([^#\s]*)/)?.[1];
  if (!q) return null;
  const params = new URLSearchParams(q);
  const pick = (k: string) => params.get(k) || undefined;
  const out = { code: pick('code'), state: pick('state'), error: pick('error'), iss: pick('iss') };
  return out.code || out.error ? out : null;
}

/**
 * The gateway's OAuth redirect points at 127.0.0.1 on the gateway host, which a phone cannot reach; the user pastes the
 * address the browser ended on and the code is relayed (mcp.servers.oauth.callback). The running poll then sees approval.
 */
export async function relayMcpRedirect(c: ConnectorClient, name: string, sessionId: string, pasted: string, profile?: string) {
  const parsed = parseOauthRedirect(pasted);
  if (!parsed) throw Error('アドレスに認可コードが見つかりません');
  const r = await write<McpOauthCallbackResult>(c, 'mcp.servers.oauth.callback', profile, { name, session_id: sessionId, ...parsed });
  if (!r.ok) throw Error(r.error_message || 'コードを受け付けませんでした');
  return r;
}

export type { ConnectorCatalogRow, McpProbeTool };
