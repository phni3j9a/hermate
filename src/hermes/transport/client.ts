// HermesClient: the one connection owner the app shares (sign-in, cookies, WS tickets, reconnects, RPC).
// Pure TS: no React Native / Expo imports, so `bun poc/test-client-lifecycle.ts` runs it against a fake gateway.
// Storage, fetch and the WebSocket constructor come in through HermesClientOptions.
import { enterDemoAccount, pendingAccountCleanup } from '../../storage/account-data';
import type { DemoBackend } from '../demo/backend';
import type { GatewayEvent, GatewayEventName } from '../vendor/json-rpc-gateway';
import type { CanonicalProfileRow, RuntimeDescribeResult } from '../vendor/gateway-contract.generated';
import { GatewaySession, loginSession, validateGatewayOrigin, type SocketTicket } from './session';
import { GatewayEventHub, JsonRpcGatewayClient } from '../vendor/json-rpc-gateway';

/**
 * Test-profile safety guard — the single switch. Set to false to unlock production profiles (`default` and all Bots).
 * While true, the WS ticket is minted for TEST_PROFILE only (the server locks the authority to it) and every write is
 * refused unless it targets TEST_PROFILE.
 */
export const TEST_PROFILE_ONLY = false;
export const TEST_PROFILE = 'hermate-test';

export type ConnectionState = 'signed_out' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'auth_expired';

/** What auth-store keeps in the OS secure store. Never a password. */
export interface StoredAuth {
  origin: string;
  username: string;
  cookies: Record<string, string>;
}

export interface AuthStorage {
  load(): Promise<StoredAuth | null>;
  save(auth: StoredAuth): Promise<void>;
  clear(): Promise<void>;
}

/** `GET /api/status` (unauthenticated). */
export interface ServerStatus {
  version: string;
  authRequired: boolean;
  authProviders: string[];
  authFlows: string[];
  latencyMs: number;
}

export type ProfileRow = CanonicalProfileRow;

export interface HermesSnapshot {
  state: ConnectionState;
  lastConnectedAt: number | null;
  /** Kept through 'offline' and 'auth_expired' so Offline / SignIn can show and prefill them. */
  origin: string | null;
  username: string | null;
  /** Last /api/status result for `origin` (signIn, restoreSession, probeServer or ping refresh it). */
  server: ServerStatus | null;
  runtime: RuntimeDescribeResult | null;
  profiles: ProfileRow[];
  /** True when the connected authority is TEST_PROFILE, i.e. writeRpc is allowed. */
  writable: boolean;
  devAttach: boolean;
  demo: boolean;
  /** Short, non-secret reason for the last failure (never a password, cookie or ticket). */
  error: string | null;
}

export interface HermesClientOptions {
  storage: AuthStorage;
  onSignOut?: () => Promise<void>;
  fetchImpl?: typeof fetch;
  /** Defaults to the global WebSocket; nativeAttach is the __DEV__ dev-attach path (see chat.ts). */
  createSocket?: (url: string, protocols: string[], nativeAttach: boolean) => WebSocket;
  /** Reconnect delays in ms; after the last one the state becomes 'offline'. */
  reconnectDelaysMs?: number[];
  /** Override TEST_PROFILE_ONLY (defaults to TEST_PROFILE_ONLY). Used by tests to verify the safety guard. */
  testProfileOnly?: boolean;
}

/** Adds https:// when the scheme is missing and returns a validated origin (see validateGatewayOrigin). */
export function normalizeOrigin(input: string): string {
  const value = input.trim();
  return validateGatewayOrigin(/^\w+:\/\//.test(value) ? value : `https://${value}`).origin;
}

const initial = (): HermesSnapshot => ({
  state: 'signed_out', lastConnectedAt: null, origin: null, username: null, server: null, runtime: null,
  profiles: [], writable: false, devAttach: false, demo: false, error: null,
});
const statusOf = (error: unknown) => (error as { status?: number } | null)?.status;
const HTTP_TIMEOUT_MS = 10_000;
// Android's RN fetch has no read deadline: a silent gateway would hang sign-in, reconnects and sign-out.
// shortcut: the deadline covers the response headers, not a body that stalls after them; extend it to body reads
// if that is ever seen. A caller's own signal replaces the deadline (long downloads).
const withTimeout = (f: typeof fetch): typeof fetch => (input, init) => {
  if (init?.signal) return f(input, init);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  return f(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
};
// Under TEST_PROFILE_ONLY, readRpc sends only methods that cannot change anything; the rest must use writeRpc.
// groups.context updates the room; connectors.tools/list can create an identity or mark apps seen.
const READ_ONLY =
  /^(?!(?:groups\.context|connectors\.(?:tools|list))$).+\.(list|describe|info|get|get_asset|status|search|transcript|since|stats|catalog|receipt|options|capabilities|pending|show|accounts|tools|sources|state|log|context|replica_state|thumbnail|download)$/;
/** The push pairing route (hermes-mobile-app-connector). Its target profile is only in `?profile=`. */
export const PUSH_PAIR_PATH = '/api/plugins/hermes-mobile-app-connector/pair';
/** Phase 2B chat file staging & voice dictation transcription routes (profile-scoped via `?profile=`). */
export const CHAT_UPLOAD_PATH = '/api/chat/file-upload';
export const AUDIO_TRANSCRIBE_PATH = '/api/audio/transcribe';
/** A profile's config.yaml (setProfileReasoning). */
export const CONFIG_PATH = '/api/config';
// Hermes prefers a body's `profile` over the query's (config_env.py `body.profile or profile`)
const bodyNamesNoProfile = (body: unknown) => {
  try {
    const v: unknown = typeof body === 'string' ? JSON.parse(body) : null;
    return !!v && typeof v === 'object' && !Array.isArray(v) && !('profile' in v);
  } catch { return false; }
};
// A cron job's edit (PUT) or its run-now / stop (POST); Hermes job ids are hex, so the id is one plain segment
const CRON_JOB_WRITE = /^\/api\/cron\/jobs\/([A-Za-z0-9_-]+)(\/trigger|\/cancel)?$/;
const isUpdatesBody = (body: unknown) => {
  try {
    const v: unknown = typeof body === 'string' ? JSON.parse(body) : null;
    const u = (v as { updates?: unknown } | null)?.updates;
    return !!v && typeof v === 'object' && Object.keys(v).length === 1 && !!u && typeof u === 'object' && !Array.isArray(u);
  } catch { return false; }
};
/** The job id of a cron job write (isTestHttpWrite's PUT / trigger / cancel), else null. */
export function cronJobOfWrite(path: string): string | null {
  return CRON_JOB_WRITE.exec(path.split('?')[0])?.[1] ?? null;
}
/**
 * The HTTP writes TEST_PROFILE_ONLY lets through:
 * - POST / DELETE of `PUSH_PAIR_PATH?profile=<TEST_PROFILE>`
 * - POST of `CHAT_UPLOAD_PATH?profile=<TEST_PROFILE>` and `AUDIO_TRANSCRIBE_PATH?profile=<TEST_PROFILE>`
 * - PUT of `CONFIG_PATH?profile=<TEST_PROFILE>` with a JSON object body that names no `profile`
 * - PUT of `/api/cron/jobs/<id>?profile=<TEST_PROFILE>` with a `{"updates":{…}}` body, and bodyless POST of its
 *   `/trigger` and `/cancel` (requestHttp also proves the test store holds `<id>`: Hermes takes `?profile=` as a hint)
 * The raw path is compared as sent (no normalization), so `..`, `%2e`, `//` or a second query key cannot slip past.
 */
export function isTestHttpWrite(path: string, method: string, body?: unknown): boolean {
  const m = method.toUpperCase();
  const [route, query, ...rest] = path.split('?');
  if (rest.length || path.includes('#') || query !== 'profile=' + TEST_PROFILE) return false;
  if (route === PUSH_PAIR_PATH) return m === 'POST' || m === 'DELETE';
  if (route === CHAT_UPLOAD_PATH || route === AUDIO_TRANSCRIBE_PATH) return m === 'POST';
  if (route === CONFIG_PATH) return m === 'PUT' && bodyNamesNoProfile(body);
  const cron = CRON_JOB_WRITE.exec(route);
  if (cron) return cron[2] ? m === 'POST' && body == null : m === 'PUT' && isUpdatesBody(body);
  return false;
}
const openSocket: NonNullable<HermesClientOptions['createSocket']> = (url, protocols, nativeAttach) => {
  if (typeof __DEV__ !== 'undefined' && __DEV__ && nativeAttach) {
    const NativeSocket = WebSocket as new (url: string, protocols: string[], options: { headers: { origin: string } }) => WebSocket;
    return new NativeSocket(url, protocols, { headers: { origin: '' } });
  }
  return new WebSocket(url, protocols);
};

export class HermesClient {
  private snap = initial();
  private demo?: { backend: DemoBackend; previous: HermesSnapshot; restore: () => void };
  private probes = new Set<AbortController>();
  private listeners = new Set<() => void>();
  private hub = new GatewayEventHub();
  private rpc?: JsonRpcGatewayClient;
  private session?: GatewaySession;
  private endpoint?: SocketTicket;
  private generation = 0;
  private identity = 0;
  // Retained after exhaustion for foreground recovery, cleared on success or explicit cancellation.
  private retry?: { next: number; timer?: ReturnType<typeof setTimeout> };
  private storageTail?: Promise<void>;
  private readonly fetchImpl: typeof fetch;
  constructor(private options: HermesClientOptions) {
    this.fetchImpl = withTimeout(options.fetchImpl ?? ((input, init) => fetch(input, init)));
  }

  getSnapshot(): HermesSnapshot { return this.snap; }
  // Only the sign-in gate can enter. Restore its exact identity (including expired auth), not a new sign-out.
  async startDemo(backend: DemoBackend) {
    if (this.demo || !['signed_out', 'auth_expired'].includes(this.snap.state)) return;
    const cleanup = pendingAccountCleanup(), g = this.generation;
    if (cleanup || this.storageTail) await Promise.all([cleanup, this.storageTail]);
    if (g !== this.generation) return;
    this.reset();
    for (const probe of this.probes) probe.abort();
    this.demo = { backend, previous: this.snap, restore: enterDemoAccount() };
    backend.dispatch = e => this.hub.dispatch(e);
    this.update({ ...initial(), state: 'connected', demo: true, writable: true, lastConnectedAt: Date.now(),
      origin: 'https://demo.hermate.invalid', username: 'demo', profiles: backend.profiles, runtime: backend.runtime,
      server: { version: 'demo', authRequired: false, authProviders: [], authFlows: [], latencyMs: 0 } });
  }
  stopDemo() {
    if (!this.demo) return;
    const { backend, previous, restore } = this.demo;
    backend.dispose();
    this.reset();
    restore();
    this.demo = undefined;
    this.update(previous);
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private update(patch: Partial<HermesSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const listener of this.listeners) listener();
  }
  // Serialize rotations, expiry and deletion even when secure storage is slow.
  private store(action: () => Promise<void>) {
    const result = (this.storageTail ?? Promise.resolve()).then(action);
    const tail = result.catch(() => {});
    this.storageTail = tail;
    void tail.then(() => { if (this.storageTail === tail) this.storageTail = undefined; });
    return result;
  }
  // A redial invalidates attempts but retains the identity, cookie callback and replay cursors.
  private stop() {
    this.generation++;
    clearTimeout(this.retry?.timer);
    this.retry = undefined;
    this.endpoint = undefined;
    this.rpc?.close();
  }
  private reset() {
    this.identity++;
    const rpc = this.rpc;
    this.rpc = undefined;
    this.session = undefined;
    this.stop();
    rpc?.close();
    return this.generation;
  }
  private check(g: number) {
    if (g !== this.generation) throw Error('Cancelled');
  }
  private sessionOptions(origin: string, username: string) {
    const identity = this.identity;
    return { fetchImpl: this.fetchImpl, onCookiesChanged: (cookies: Record<string, string>) => {
      if (identity === this.identity && this.session) {
        void this.store(() => this.options.storage.save({ origin, username, cookies })).catch(() => {
          if (identity === this.identity) this.update({ error: 'Cookie storage failed' });
        });
      }
    } };
  }
  async probeServer(origin: string): Promise<ServerStatus> {
    if (this.demo) return this.snap.server!;
    origin = normalizeOrigin(origin);
    const identity = this.identity;
    const controller = new AbortController();
    this.probes.add(controller);
    const timer = setTimeout(() => controller.abort(), 8000);
    const start = Date.now();
    try {
      const response = await this.fetchImpl(origin + '/api/status', {
        credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
      if (!response.ok) throw Error(`Gateway HTTP ${response.status}`);
      const data = await response.json();
      const server = { version: data.version, authRequired: !!data.auth_required,
        authProviders: data.auth_providers ?? [], authFlows: data.auth_flows ?? [], latencyMs: Date.now() - start };
      if (identity === this.identity && origin === this.snap.origin) this.update({ server });
      return server;
    } finally { clearTimeout(timer); this.probes.delete(controller); }
  }
  private createRpc() {
    const rpc = new JsonRpcGatewayClient({ socketFactory: (url) => {
      const endpoint = this.endpoint;
      this.endpoint = undefined;
      if (!endpoint?.ticket) throw Error('Fresh ticket required');
      return (this.options.createSocket ?? openSocket)(url, ['hermes-gateway-v1', 'hermes-gateway-ticket.' + endpoint.ticket], !!endpoint.nativeAttach);
    } });
    this.rpc = rpc;
    rpc.onAny(e => { if (this.rpc === rpc) this.hub.dispatch(e); });
    rpc.onState(state => {
      if (this.rpc === rpc && this.snap.state === 'connected' && (state === 'error' || state === 'closed')) {
        this.retryLater(this.generation);
      }
    });
  }
  private async establish(g: number, ticket?: SocketTicket) {
    this.check(g);
    const rpc = this.rpc!;
    const endpoint = ticket ?? await this.session!.mintWsTicket(this.guard ? { profile: TEST_PROFILE } : undefined);
    this.check(g);
    this.endpoint = endpoint;
    try {
      await rpc.connect(endpoint.url);
    } catch (e) {
      // A socket factory that threw leaves the vendor client 'connecting' with no socket; it would never dial again.
      if (g === this.generation && rpc.connectionState === 'connecting' && this.rpc === rpc) this.createRpc();
      throw e;
    }
    this.check(g);
    const runtime = await rpc.request<RuntimeDescribeResult>('runtime.describe');
    this.check(g);
    const { profiles } = await rpc.request<{ profiles: ProfileRow[] }>('profiles.list', {});
    this.check(g);
    if (rpc.connectionState !== 'open') throw Error('Disconnected');
    this.retry = undefined;
    this.update({ state: 'connected', lastConnectedAt: Date.now(), runtime, profiles, error: null,
      writable: !this.guard || runtime.profile_id.endsWith('/profiles/' + TEST_PROFILE) });
  }
  async signIn(origin: string, username: string, password: string): Promise<void> {
    if (this.demo) return;
    origin = normalizeOrigin(origin);
    const g = this.reset();
    const lastConnectedAt = this.snap.origin === origin && this.snap.username === username ? this.snap.lastConnectedAt : null;
    this.update({ ...initial(), state: 'connecting', origin, username, lastConnectedAt });
    let session: GatewaySession | undefined;
    try {
      session = await loginSession(origin, username, password, this.sessionOptions(origin, username));
      this.check(g);
      this.session = session;
      const cookies = session.jar.snapshot();
      await this.store(() => this.options.storage.save({ origin, username, cookies }));
      this.check(g);
      await this.probeServer(origin).catch(() => {});
      this.check(g);
      this.createRpc();
      await this.establish(g);
    } catch (e) {
      if (g !== this.generation) {
        // A newer sign-in / sign-out took over: revoke what this call obtained unless a redial adopted it.
        if (session !== this.session) void session?.logout().catch(() => {});
        throw e;
      }
      const status = statusOf(e);
      const error =
        status === 401 || (!session && (status === 403 || (e as Error)?.message === 'No session cookie')) ? 'auth' : 'unreachable';
      const cleanup = this.reset();
      try {
        await this.store(async () => {
          await session?.logout().catch(() => {});
          await this.options.storage.clear();
        });
      } finally {
        if (cleanup === this.generation) this.update({ ...initial(), origin, username, error });
      }
      throw Error(error);
    }
  }
  async restoreSession(): Promise<boolean> {
    if (this.demo) return false;
    const previous = this.snap;
    const g = this.reset();
    this.update(initial());
    await this.storageTail;
    this.check(g);
    const auth = await this.options.storage.load();
    this.check(g);
    if (!auth) return false;
    const { origin, username, cookies } = auth;
    const lastConnectedAt = previous.origin === origin && previous.username === username ? previous.lastConnectedAt : null;
    if (!Object.keys(cookies).length) {
      this.update({ origin, username, lastConnectedAt, state: 'auth_expired' });
      return true;
    }
    this.update({ origin, username, lastConnectedAt, state: 'connecting' });
    this.session = new GatewaySession(origin, { ...this.sessionOptions(origin, username), cookies });
    this.createRpc();
    void this.probeServer(origin).catch(() => {});
    await this.attempt(g);
    return true;
  }
  private async expire() {
    const { origin, username } = this.snap;
    this.reset();
    const saved = this.store(() => this.options.storage.save({ origin: origin!, username: username!, cookies: {} }));
    this.update({ ...initial(), origin, username, lastConnectedAt: this.snap.lastConnectedAt, state: 'auth_expired', error: 'Session expired' });
    await saved;
  }
  private async attempt(g: number) {
    try { await this.establish(g); }
    catch (e) {
      if (g !== this.generation) return;
      if (statusOf(e) === 401) await this.expire();
      else this.retryLater(g);
    }
  }
  private retryLater(g: number) {
    const retry = this.retry ??= { next: 0 };
    const delay = (this.options.reconnectDelaysMs ?? [1000, 2000, 5000, 10000])[retry.next++];
    const scheduled = !!this.session && delay !== undefined;
    if (scheduled) retry.timer = setTimeout(() => {
      retry.timer = undefined;
      void this.attempt(g).catch(() => {});
    }, delay);
    this.update({ state: scheduled ? 'reconnecting' : 'offline', writable: false,
      error: this.snap.devAttach ? 'Re-run dev-attach' : 'Connection lost' });
    if (g === this.generation) this.rpc?.close();
  }
  async connectDevAttach(ticket: SocketTicket): Promise<void> {
    if (this.demo) return;
    if (typeof __DEV__ === 'undefined' || !__DEV__) throw Error('Dev attach unavailable');
    const g = this.reset();
    this.update({ ...initial(), state: 'connecting', devAttach: true });
    this.createRpc();
    try { await this.establish(g, { ...ticket, nativeAttach: true }); }
    catch {
      this.check(g);
      this.retryLater(g);
      throw Error('Re-run dev-attach');
    }
  }
  async reconnectOnForeground(): Promise<void> {
    if (!this.session || !this.retry) return;
    if (this.snap.state === 'offline' || this.snap.state === 'reconnecting') await this.reconnect();
  }
  async reconnect(): Promise<void> {
    if (this.snap.state === 'connecting' || (!this.session && !this.snap.devAttach)) return;
    // A timed redial stays 'reconnecting' through the ticket request and WS handshake. Reuse it.
    if (this.snap.state === 'reconnecting' && this.retry && this.retry.timer === undefined) {
      this.retry.next = 0;
      return;
    }
    this.update({ state: 'connecting', writable: false, error: null });
    this.stop();
    if (this.snap.devAttach) this.retryLater(this.generation);
    else await this.attempt(this.generation);
  }
  cancelReconnect(): void {
    if (this.demo) return;
    this.update({ state: 'offline', writable: false });
    this.stop();
  }
  async signOut(): Promise<void> {
    if (this.demo) return this.stopDemo();
    const session = this.session;
    this.reset();
    this.update(initial());
    // Invalidate local work immediately, even when logout is offline or a new sign-in follows.
    const cleanup = this.options.onSignOut?.().catch(() => {});
    await Promise.all([cleanup, session?.logout().catch(() => {}), this.store(() => this.options.storage.clear())]);
  }
  async ping(): Promise<ServerStatus> {
    if (!this.snap.origin) throw Error('No gateway');
    return this.probeServer(this.snap.origin);
  }
  async requestHttp(path: string, init?: RequestInit): Promise<Response> {
    if (this.demo) return this.demo.backend.http(path, init);
    const session = this.session;
    if (!session) throw Error('No HTTP session');
    // HTTP writes are not covered by the WS ticket's profile lock and a query string cannot prove their target
    // (e.g. /api/profiles/<name>), so only routes whose whole target is checked here are sent (isTestHttpWrite).
    const method = init?.method ?? 'GET';
    if (this.guard && !['GET', 'HEAD'].includes(method.toUpperCase())) {
      if (!isTestHttpWrite(path, method, init?.body)) throw Error('Test authority required');
      // Hermes acts on whichever store holds the id when the named one does not, so the test store must hold it
      const job = cronJobOfWrite(path);
      const held = job && await this.requestJson<unknown>(`/api/cron/jobs?profile=${TEST_PROFILE}`);
      if (job && !(Array.isArray(held) && held.some((j) => (j as { id?: unknown } | null)?.id === job)))
        throw Error('Test authority required');
    }
    try {
      const response = await session.request(path, init);
      if (session !== this.session) throw Error('Cancelled');
      return response;
    } catch (e) {
      if (statusOf(e) === 401 && session === this.session) await this.expire();
      throw e;
    }
  }
  async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    return (await this.requestHttp(path, init)).json();
  }
  async readRpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    if (this.guard && !READ_ONLY.test(method)) throw Error('Use writeRpc for ' + method);
    return this.send<T>(method, params);
  }
  /** `timeoutMs`: a call the server may legitimately hold longer than the default (session.compress). */
  async writeRpc<T>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    if (this.guard) {
      // profiles.* name their target in `name`; routed methods in `profile`. Either must be the test profile.
      // Without either, the method runs on the connected authority, which the ticket locked to the test profile.
      const named = method.startsWith('profiles.');
      const target = 'profile' in params ? params.profile : named ? params.name : TEST_PROFILE;
      if (!this.snap.writable || target !== TEST_PROFILE || (named && params.name !== TEST_PROFILE))
        throw Error('Test authority required');
    }
    return this.send<T>(method, params, timeoutMs);
  }
  private get guard(): boolean {
    return !this.demo && (this.options.testProfileOnly ?? TEST_PROFILE_ONLY);
  }
  private send<T>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    if (this.demo) return Promise.resolve(this.demo.backend.rpc(method, params) as T);
    if (!this.rpc) return Promise.reject(Error('Not connected'));
    return this.rpc.request<T>(method, params, timeoutMs);
  }
  async refreshProfiles(): Promise<ProfileRow[]> {
    const g = this.generation;
    const { profiles } = await this.readRpc<{ profiles: ProfileRow[] }>('profiles.list', {});
    this.check(g);
    this.update({ profiles });
    return profiles;
  }
  onEvent(handler: (event: GatewayEvent) => void): () => void { return this.hub.onAny(handler); }
  on<K extends GatewayEventName>(type: K, handler: (event: GatewayEvent<K>) => void): () => void {
    return this.hub.on(type, handler);
  }
  dispose(): void {
    this.stopDemo();
    this.reset();
    this.update(initial());
  }
}
