// Connectors (hosted apps through the Nous portal) and MCP servers on the gateway: Hermes v0.23.6 `connectors.*` and
// `mcp.*`, plus the two browser sign-in flows (connect an app; MCP OAuth). Pure TS over HermesClient.readRpc/writeRpc,
// so `bun poc/test-connectors-mcp.ts` drives it with a fake. Every call names its profile; under TEST_PROFILE_ONLY
// writeRpc refuses any profile but the test one.
import type { HermesClient } from '../transport/client';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../transport/client';
import { JsonRpcGatewayError, jsonRpcErrorReason } from '../vendor/json-rpc-channel';
import type {
  ConnectionOperationStatus, ConnectionOperationTarget, ConnectionTargetState, ConnectorAccountRow,
  ConnectorAccountsRemoveResult, ConnectorAccountsResult, ConnectorCatalogRow, ConnectorPolicyGetResult,
  ConnectorPolicySetResult, ConnectorsCatalogResult, ConnectorsConnectResult, ConnectorsListResult, ConnectorToolsResult,
  McpCatalogResult, McpOauthCancelResult, McpOauthCallbackResult, McpOauthPollResult, McpOauthStartResult, McpProbeTool,
  McpServersAddResult, McpServersListResult, McpServersRemoveResult, McpServersSetApiKeyResult, McpServersStatusResult,
  McpServersTestResult,
} from '../vendor/gateway-contract.generated';

/** `on` (gateway events) lets a sign-in hear its operation settle at once; without it the flow only polls. */
export type ConnectorClient = Pick<HermesClient, 'readRpc' | 'writeRpc'> & Partial<Pick<HermesClient, 'on'>>;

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
  UNKNOWN_OPERATION: 'この接続の手続きはもう終わっています。一覧で状態を確認してください',
};
/** A short Japanese message for a failed call; never includes params. */
export function describeError(e: unknown, fallback = 'うまくいきませんでした'): string {
  const reason = jsonRpcErrorReason(e) ?? (e as { reason?: unknown } | null)?.reason;
  if (typeof reason === 'string' && REASON_TEXT[reason]) return REASON_TEXT[reason];
  const message = (e as Error | null)?.message ?? '';
  if (e instanceof FlowCancelled) return 'キャンセルしました';
  if (e instanceof FlowTimeout) return '時間内に終わりませんでした。もう一度お試しください';
  if (message === 'Test authority required') return 'テスト中は hermate-test 以外を変更できません';
  if (message === 'Cancelled' || /not connected|websocket closed|disconnected/i.test(message)) return 'サーバーにつながっていません';
  if (e instanceof JsonRpcGatewayError && e.code === 5024) return mcpOauthText(message, fallback);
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

/** A transport hiccup (the socket closed while the browser was in front, a reconnect, a timeout), not a refusal: the
 * upstream TUI's rule (a coded gateway refusal below 5000 ends a wait; anything else is retried). */
export const isTransient = (e: unknown) => !(e instanceof JsonRpcGatewayError) || e.code === undefined || e.code >= 5000;
/** connectors.operation.status only answers open operations: 4004 means it already settled (or never existed). */
const isGone = (e: unknown) => e instanceof JsonRpcGatewayError && (e.code === 4004 || jsonRpcErrorReason(e) === 'UNKNOWN_OPERATION');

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
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => { onAbort = () => reject(new FlowCancelled()); });
  aborted.catch(() => {});
  signal?.addEventListener('abort', onAbort);
  try {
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
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Polls (on its own abort controller, tied to the caller's signal) and opens the sign-in page once `urlOf` has one
 * (the start's answer, or a later status). Fails if the page cannot open; the poll stops on any exit; a flow the caller
 * already cancelled never opens the browser.
 */
async function pollWithBrowser<T>(
  o: BrowserFlowOptions, step: () => Promise<T | null>, urlOf: () => string | null | undefined, onReturn?: () => void,
  early?: Promise<T>,
): Promise<T> {
  if (o.signal?.aborted) throw new FlowCancelled();
  const inner = new AbortController();
  const stop = () => inner.abort();
  o.signal?.addEventListener('abort', stop);
  let failOpen: (e: unknown) => void = () => {};
  const openFailed = new Promise<never>((_, reject) => { failOpen = reject; });
  openFailed.catch(() => {});
  let opened = false;
  let foreground: { remove(): void } | undefined;
  const tryOpen = () => {
    const url = urlOf();
    if (opened || !url || inner.signal.aborted) return;
    opened = true;
    try { // synchronously after the abort check, so a cancelled flow never opens the page
      o.openUrl(url).then((result) => {
        if (!onReturn || inner.signal.aborted) return;
        // Android Custom Tabs resolve on launch; iOS resolves when the browser closes.
        if ((result as { type?: string } | null)?.type !== 'opened') return onReturn();
        foreground = o.appState?.addEventListener('change', (state) => {
          if (state === 'active' && !inner.signal.aborted) onReturn();
        });
      }, failOpen);
    } catch (e) {
      failOpen(e);
    }
  };
  tryOpen();
  const poll = pollUntil(async () => {
    const value = await step();
    if (value === null) tryOpen();
    return value;
  }, { ...o, signal: inner.signal });
  poll.catch(() => {});
  try {
    return await Promise.race(early ? [poll, openFailed, early] : [poll, openFailed]);
  } finally {
    o.signal?.removeEventListener('abort', stop);
    inner.abort();
    foreground?.remove();
  }
}

export interface BrowserFlowOptions extends PollOptions {
  profile?: string;
  /** Opens the sign-in page (the app passes expo-web-browser's openBrowserAsync). */
  openUrl: (url: string) => Promise<unknown>;
  /** Injected by the app; polling alone still works without React Native. */
  appState?: Pick<typeof import('react-native').AppState, 'addEventListener'>;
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

/** Shown when the operation ended out of sight and the accounts could not tell how. */
export const CONNECT_UNSURE = '接続できたか確かめられませんでした。一覧で状態を確認してください';
const GONE = Symbol('gone');
const UNSURE = Symbol('unsure');

/**
 * The account a sign-in that settled out of sight left behind (its status says whether it connected), null when none
 * did, UNSURE when the accounts cannot tell. `id` / `alias` name the account the operation worked on; `prior` is the
 * list from before the sign-in (null: unread).
 */
function settledAccount(
  after: ConnectorAccountRow[], prior: ConnectorAccountRow[] | null, id: string | null | undefined, alias: string | undefined,
  reconnect: boolean,
): ConnectorAccountRow | null | typeof UNSURE {
  const live = after.filter((a) => !a.disabled);
  const was = (a: ConnectorAccountRow) => prior?.find((p) => p.connection_id === a.connection_id);
  // live accounts active now that were not before (only with a before-picture)
  const fresh = prior ? live.filter((a) => a.status === 'active' && was(a)?.status !== 'active') : null;
  const one = (rows: ConnectorAccountRow[] | null | undefined) => (rows?.length === 1 ? rows[0] : UNSURE);
  if (id) {
    const row = after.find((a) => a.connection_id === id);
    // a reconnect may retire the repaired account and go on as a new one under the same name
    return row?.disabled ? one(fresh?.filter((a) => (a.alias ?? null) === (row.alias ?? null))) : row ?? null;
  }
  if (alias) return live.find((a) => a.alias === alias) ?? null;
  if (!fresh) return UNSURE;
  // a reconnect repairs an account that was there before; a plain connect makes an unnamed one
  if (reconnect) return one(fresh.filter(was));
  const unnamed = fresh.filter((a) => !a.alias);
  return unnamed.length > 1 ? UNSURE : unnamed[0] ?? null;
}

/**
 * connectors.connect → open the target's connect_url → poll connectors.operation.status (and listen for its
 * connection.update) until the target resolves or the operation settles. While the browser is in front the socket may
 * drop: those polls are retried within the deadline. A settled operation is no longer polled (4004), so then the
 * app's accounts tell whether it connected. Cancel (signal), timeout or a refusal gives the operation up.
 */
export async function runConnectFlow(c: ConnectorClient, slug: string, o: ConnectFlowOptions): Promise<ConnectOutcome> {
  const { profile } = o;
  const starting = startConnect(c, slug, profile, o.reconnect ?? false, o.address);
  // The accounts before the sign-in, read beside the start; the browser opens only once they are in (or failed), so
  // they predate it. They tell what a sign-in that settled out of sight did when no status named its account.
  let prior: ConnectorAccountRow[] | null | undefined; // undefined: still reading
  const before = connectorAccounts(c, profile, slug).then((r) => r.accounts ?? null, () => null).then((rows) => { prior = rows; });
  const start = await starting;
  o.onStarted?.(start.op_id);
  const targetOf = (s: ConnectionOperationStatus) => s.targets.find((t) => t.name === slug) ?? s.targets[0] ?? null;
  const done = (s: ConnectionOperationStatus) => {
    const t = targetOf(s);
    return s.settled || (t !== null && RESOLVED.includes(t.state));
  };
  let last: ConnectionOperationStatus = start;
  // connection.update carries no connection_id; the last status's is kept
  const outcome = (s: ConnectionOperationStatus): ConnectOutcome => {
    const t = targetOf(s);
    const id = t?.connection_id ?? targetOf(last)?.connection_id;
    return { ok: t?.state === 'connected', target: t && id ? { ...t, connection_id: id } : t, status: s };
  };
  if (done(start)) return outcome(start);
  // listening from the start: an operation reused from another device may settle while the accounts are still read
  let heard: (s: ConnectionOperationStatus) => void = () => {};
  const update = new Promise<ConnectionOperationStatus>((resolve) => { heard = resolve; });
  const off = c.on?.('connection.update', ({ payload }) => {
    // a late update older than what a status showed (a retried operation keeps its op_id) is not the end
    if (payload?.op_id === start.op_id && payload.seq >= last.seq && done(payload)) heard(payload);
  });
  let waited = false;
  const step = async (): Promise<ConnectionOperationStatus | typeof GONE | null> => {
    if (!waited) {
      // the first round only waits for the accounts (raced against cancel and connection.update like any poll); its
      // null opens the known link at once, and polling follows
      await before;
      waited = true;
      return null;
    }
    try {
      last = await operationStatus(c, start.op_id, profile);
    } catch (e) {
      if (isGone(e)) return GONE;
      if (isTransient(e)) return null; // not counted: the socket comes back once the app is in front again
      throw e;
    }
    return done(last) ? last : null;
  };
  const fromAccounts = async (signal: AbortSignal): Promise<ConnectOutcome> => {
    const rows = await pollUntil(async () => {
      try {
        return (await connectorAccounts(c, profile, slug)).accounts;
      } catch (e) {
        if (isTransient(e)) return null;
        throw e;
      }
    }, { ...o, signal, timeoutMs: 30_000 }).catch((e: unknown) => {
      throw e instanceof FlowCancelled ? e : Error(CONNECT_UNSURE);
    });
    const t = targetOf(last);
    const id = t?.connection_id ?? (o.reconnect ? o.address?.connectionId : undefined);
    const row = settledAccount(rows.filter((a) => a.connector === slug), prior ?? null, id, o.address?.alias, !!o.reconnect);
    if (row === UNSURE) throw Error(CONNECT_UNSURE);
    const ok = row?.status === 'active' && !row.disabled;
    const state: ConnectionTargetState = ok ? 'connected' : 'not_connected';
    return { ok, target: t ? { ...t, state, connection_id: row?.connection_id ?? t.connection_id } : null, status: { ...last, settled: true } };
  };

  // a slow prepare answers without the link; a later status carries it
  const urlOf = () => (prior === undefined ? null : last.targets.find((t) => t.connect_url)?.connect_url);
  try {
    let end: ConnectionOperationStatus | typeof GONE;
    try {
      end = await pollWithBrowser(o, step, urlOf, () => void wakeOperation(c, start.op_id, profile).catch(() => {}), update);
    } catch (e) {
      // Only the wait ends. A pending account it may have made is left for the user to remove: no RPC removes it only
      // while still pending, and a sign-in that finishes meanwhile must not lose its account.
      await giveUpOperation(c, start.op_id, profile).catch(() => {});
      throw e;
    }
    if (end !== GONE) return outcome(end);
    // Settled while no poll could see it (the app was behind the browser); nothing is left to give up. Its
    // connection.update may still be on the way: whichever of it and the accounts answers first decides.
    const reading = new AbortController();
    const stop = () => reading.abort();
    o.signal?.addEventListener('abort', stop);
    if (o.signal?.aborted) stop();
    try {
      const fallback = fromAccounts(reading.signal);
      fallback.catch(() => {});
      return await Promise.race([fallback, update.then(outcome)]);
    } finally {
      o.signal?.removeEventListener('abort', stop);
      reading.abort();
    }
  } finally {
    off?.();
  }
}

// ---------------------------------------------------------------- MCP OAuth (browser sign-in)
export interface McpOauthOptions extends BrowserFlowOptions {
  /** The flow id, for a pasted-redirect relay (relayMcpRedirect) while the poll runs. */
  onStarted?: (sessionId: string, authUrl: string) => void;
}

/** OAuth start can refuse with RPC 5024; poll and callback carry the reason in error_message. */
function mcpOauthText(message: string | null | undefined, fallback: string): string {
  if (!message) return fallback;
  if (/OAuth session not found or expired/i.test(message)) return 'サインインの有効期限が切れました。もう一度お試しください';
  if (/already in progress/i.test(message)) return 'すでにサインインの手続き中です。しばらく待ってからもう一度お試しください';
  if (/invalid_grant/i.test(message)) return '認可コードが無効か、期限が切れています。もう一度サインインしてください';
  if (/state mismatch/i.test(message)) return 'このサインインに対応するアドレスを貼り付けてください';
  if (/timed out|timeout/i.test(message)) return '時間内に終わりませんでした。もう一度お試しください';
  if (/cancell?ed/i.test(message)) return 'サインインがキャンセルされました';
  if (/access_denied/i.test(message)) return 'サインインが拒否されました';
  return fallback;
}

/** mcp.servers.oauth.start → open auth_url → poll mcp.servers.oauth.poll; cancel/timeout cancels the flow. Returns the tools. */
export async function runMcpOauth(c: ConnectorClient, name: string, o: McpOauthOptions): Promise<McpProbeTool[]> {
  const { profile } = o;
  const start = await write<McpOauthStartResult>(c, 'mcp.servers.oauth.start', profile, { name });
  const flow = { name, session_id: start.session_id };
  o.onStarted?.(start.session_id, start.auth_url);
  const step = async () => {
    try {
      const r = await write<McpOauthPollResult>(c, 'mcp.servers.oauth.poll', profile, flow);
      return r.status === 'pending' ? null : r;
    } catch (e) {
      if (isTransient(e)) return null;
      throw e;
    }
  };
  let result: McpOauthPollResult;
  try {
    result = await pollWithBrowser(o, step, () => start.auth_url);
  } catch (e) {
    await write<McpOauthCancelResult>(c, 'mcp.servers.oauth.cancel', profile, flow).catch(() => {});
    throw e;
  }
  if (result.status !== 'approved') throw Error(mcpOauthText(result.error_message, 'サインインできませんでした'));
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
  if (!r.ok) throw Error(mcpOauthText(r.error_message, 'コードを受け付けませんでした'));
  return r;
}

export type { ConnectorCatalogRow, McpProbeTool };
