// HermesClient: the one connection owner the app shares (sign-in, cookies, WS tickets, reconnects, RPC).
// Pure TS: no React Native / Expo imports, so `bun poc/test-client-lifecycle.ts` runs it against a fake gateway.
// Storage, fetch and the WebSocket constructor come in through HermesClientOptions.
import { enterDemoAccount, pendingAccountCleanup } from '../../storage/account-data';
import { APP_VERSION } from '../../features/settings/app-info';
import type { ServerRequestHandler } from '../vendor/json-rpc-channel';
import type { DemoBackend } from '../demo/backend';
import type { GatewayEvent, GatewayEventName } from '../vendor/json-rpc-gateway';
import type { CanonicalProfileRow, RuntimeDescribeResult } from '../vendor/gateway-contract.generated';
import {
  authScope, createLegacyConnectionStorage, isNanoHermesCapability,
  type ActiveConnection, type AuthStorage, type BackendKind, type ConnectionPatch, type ConnectionStorage,
  type SavedConnection, type ServerConnection, type StoredAuth, type UpsertResult,
} from '../../storage/auth-record';
export type {
  AuthStorage, BackendKind, ConnectionPatch, ConnectionStorage, SavedConnection, ServerConnection, StoredAuth,
} from '../../storage/auth-record';
import { authorize, nativeTokens, type NativeAuthPlatform } from './native-auth';
import { type Bearer, GatewaySession, loginSession, validateGatewayOrigin, type SocketTicket } from './session';
import { GatewayEventHub, JsonRpcGatewayClient } from '../vendor/json-rpc-gateway';
import { unsafeProfileAlias, UnsafeProfileTargetError } from './profile-guard';
export { UnsafeProfileTargetError } from './profile-guard';

/**
 * Test-profile safety guard — the single switch. Set to false to unlock production profiles (`default` and all Bots).
 * While true, the WS ticket is minted for TEST_PROFILE only (the server locks the authority to it) and every write is
 * refused unless it targets TEST_PROFILE.
 */
export const TEST_PROFILE_ONLY = false;
export const TEST_PROFILE = 'hermate-test';

export type ConnectionState = 'signed_out' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'auth_expired';

/** `GET /api/status` (unauthenticated). */
export interface ServerStatus {
  version: string;
  authRequired: boolean;
  authProviders: string[];
  authFlows: string[];
  latencyMs: number;
  /** Present when the gateway identifies itself as nanoHermes. */
  backend?: BackendKind;
}

interface LoginProvider { name: string; displayName: string; }
export interface LoginOptions {
  origin: string;
  server: ServerStatus;
  nativePkce: boolean;
  passwordProviders: LoginProvider[];
  externalProviders: LoginProvider[];
}

export type ProfileRow = CanonicalProfileRow;

export interface HermesSnapshot {
  state: ConnectionState;
  /** Saved connection id for the trusted active account, if any. */
  connectionId: string | null;
  /** Backend kind for the active/restored connection ('hermes' until nanoHermes is identified). */
  kind: BackendKind;
  /** Capabilities reported by runtime.describe for the current connection (empty when unknown/offline). */
  capabilities: string[];
  lastConnectedAt: number | null;
  /** Kept through 'offline' and 'auth_expired' so Offline / SignIn can show and prefill them. */
  origin: string | null;
  username: string | null;
  authMode: StoredAuth['mode'] | null;
  provider: string | null;
  issuer: string | null;
  subject: string | null;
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
  nativeAuth?: NativeAuthPlatform;
  now?: () => number;
  /** Legacy active sign-out hook (receives the removed connection's scope when available). */
  onSignOut?: (scope: string | null) => Promise<void> | void;
  /** Explicit saved-connection removal (active sign-out or inactive delete); receives only that connection's scope. */
  onConnectionRemoved?: (scope: string | null) => Promise<void> | void;
  /** Trusted active local account changed (secure restore incl offline/expired, switch, detach, sign-out, active delete). */
  onAccountScopeChange?: (scope: string | null) => void | Promise<void>;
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

/** Pure backend identification shared by status and runtime.describe (OR; null means no nanoHermes signal). */
export function backendKindFrom(input: { backend?: unknown; capabilities?: readonly unknown[] | null }): BackendKind | null {
  if (input.backend === 'nanohermes') return 'nanohermes';
  if (Array.isArray(input.capabilities) && input.capabilities.some(isNanoHermesCapability)) return 'nanohermes';
  return null;
}

/** UI capability check: is this connection nanoHermes (known even while offline/auth_expired)? */
export function isNanoHermes(snap: Pick<HermesSnapshot, 'kind'>): boolean {
  return snap.kind === 'nanohermes';
}

/** UI capability check against runtime.describe capabilities. */
export function hasCapability(snap: Pick<HermesSnapshot, 'capabilities'>, capability: string): boolean {
  return snap.capabilities.includes(capability);
}

function isConnectionStorage(storage: AuthStorage): storage is ConnectionStorage {
  const candidate = storage as Partial<ConnectionStorage>;
  return typeof candidate.loadConnections === 'function' && typeof candidate.loadActiveConnection === 'function' &&
    typeof candidate.loadAuth === 'function' && typeof candidate.saveAuth === 'function' &&
    typeof candidate.clearAuth === 'function' && typeof candidate.upsertConnection === 'function' &&
    typeof candidate.updateConnection === 'function' && typeof candidate.activateConnection === 'function' &&
    typeof candidate.removeConnection === 'function' && typeof candidate.removeActiveConnection === 'function';
}

const initial = (): HermesSnapshot => ({
  state: 'signed_out', connectionId: null, kind: 'hermes', capabilities: [],
  lastConnectedAt: null, origin: null, username: null, server: null, runtime: null,
  authMode: null, provider: null, issuer: null, subject: null,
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
/** A profile's SOUL.md (`GET` reads, `PUT` saves); no query string. */
const SOUL_WRITE_PATH = `/api/profiles/${TEST_PROFILE}/soul`;
/** A skill's SKILL.md (`GET` reads, `PUT` saves); the profile travels in `?profile=` (or `body.profile`), and a
 *  same-named skill's directory path from `GET /api/skills` travels in GET's `?path=` / PUT's body `path`. */
const SKILL_CONTENT_WRITE_PATH = '/api/skills/content';
/** A memory entry (`GET` reads, `PUT` saves); the profile travels in `?profile=` and the body. */
const LEARNING_NODE_PATH = '/api/learning/node';
// Hermes prefers a body's `profile` over the query's (config_env.py `body.profile or profile`)
const bodyNamesNoProfile = (body: unknown) => {
  try {
    const v: unknown = typeof body === 'string' ? JSON.parse(body) : null;
    return !!v && typeof v === 'object' && !Array.isArray(v) && !('profile' in v);
  } catch { return false; }
};
// The selected profiles.list row, not a client-supplied path suffix, anchors a catalog directory.
const isTestProfileSkillDirectory = (path: unknown, root?: string): boolean => {
  if (typeof path !== 'string' || !root || path.includes('\0')) return false;
  const win = /^[A-Za-z]:[\\/]/.test(root);
  if (!win && (!root.startsWith('/') || path.includes('\\'))) return false;
  const normalize = (p: string) => win ? p.replace(/\\/g, '/').toLowerCase() : p;
  const dir = normalize(path);
  if (!dir.startsWith(`${normalize(root)}/skills/`)) return false;
  const parts = dir.slice(win ? 3 : 1).split('/');
  return parts.every(part => !!part && part !== '.' && part !== '..' && !(win && /[:]|[. ]$/.test(part)));
};
// A SKILL.md save: `{name, content}` strings, optionally `profile: <TEST_PROFILE>` and `path` naming a directory
// under TEST_PROFILE's skills tree; no other keys. Returns the body profile (only when TEST_PROFILE) or null on invalid input.
const skillContentBody = (body: unknown, profileRoot?: string): { profile?: string } | null => {
  try {
    const v: unknown = typeof body === 'string' ? JSON.parse(body) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const rec = v as Record<string, unknown>;
    if (typeof rec.name !== 'string' || typeof rec.content !== 'string') return null;
    if (!Object.keys(rec).every((k) => k === 'name' || k === 'content' || k === 'profile' || k === 'path')) return null;
    if ('profile' in rec && rec.profile !== TEST_PROFILE) return null;
    if ('path' in rec && !isTestProfileSkillDirectory(rec.path, profileRoot)) return null;
    return { profile: rec.profile as string | undefined };
  } catch { return null; }
};
// A memory entry save: `{id, content}` strings, optionally `profile: <TEST_PROFILE>`; no other keys.
const learningNodeBody = (body: unknown): { profile?: string } | null => {
  try {
    const v: unknown = typeof body === 'string' ? JSON.parse(body) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const rec = v as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id.trim() || typeof rec.content !== 'string') return null;
    if (!Object.keys(rec).every((k) => k === 'id' || k === 'content' || k === 'profile')) return null;
    if ('profile' in rec && rec.profile !== TEST_PROFILE) return null;
    return { profile: rec.profile === TEST_PROFILE ? TEST_PROFILE : undefined };
  } catch { return null; }
};
// A memory entry delete/archive: `{id}` string, optionally `profile: <TEST_PROFILE>`; no other keys.
const learningNodeDeleteBody = (body: unknown): { profile?: string } | null => {
  try {
    const v: unknown = typeof body === 'string' ? JSON.parse(body) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const rec = v as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) return null;
    if (!Object.keys(rec).every((k) => k === 'id' || k === 'profile')) return null;
    if ('profile' in rec && rec.profile !== TEST_PROFILE) return null;
    return { profile: rec.profile === TEST_PROFILE ? TEST_PROFILE : undefined };
  } catch { return null; }
};
// A SOUL.md save: exactly one `content` key, a string.
const isSoulBody = (body: unknown) => {
  try {
    const v: unknown = typeof body === 'string' ? JSON.parse(body) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const keys = Object.keys(v);
    return keys.length === 1 && keys[0] === 'content' && typeof (v as { content?: unknown }).content === 'string';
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
 * - PUT of `/api/profiles/<TEST_PROFILE>/soul` with no query and a `{"content": "<string>"}` JSON object body only
 * - PUT of `/api/skills/content` with a `{"name": "<string>", "content": "<string>"}` JSON body (optionally
 *   `profile: <TEST_PROFILE>` and/or `path` naming a directory under `profiles/<TEST_PROFILE>/skills`) and either
 *   `?profile=<TEST_PROFILE>` or that body profile naming `<TEST_PROFILE>`; any other query key, body key, profile,
 *   or path outside the selected profile (arbitrary, other profile, traversal, relative) is refused
 *   (Hermes prefers `body.profile` over `?profile=`).
 *   shortcut: the gateway resolves the name (incl. `skills.external_dirs` and symlinks) and the client cannot see the
 *   real file; keep the test profile free of external dirs/linked skills (create-test-profile uses `no_skills`).
 * - PUT of `/api/learning/node` with a `{"id": "<string>", "content": "<string>"}` JSON body (optionally
 *   `profile: <TEST_PROFILE>`, which Hermes prefers over the query) and either `?profile=<TEST_PROFILE>` or that
 *   body profile naming `<TEST_PROFILE>`; any other query key, body key or profile is refused.
 * - DELETE of `/api/learning/node` with a `{"id": "<string>"}` JSON body (optionally `profile: <TEST_PROFILE>`)
 *   and either `?profile=<TEST_PROFILE>` or that body profile naming `<TEST_PROFILE>`; any other query key, body
 *   key or profile is refused (Hermes prefers `body.profile` over `?profile=`).
 * - PUT of `/api/cron/jobs/<id>?profile=<TEST_PROFILE>` with a `{"updates":{…}}` body, and bodyless POST of its
 *   `/trigger` and `/cancel` (requestHttp also proves the test store holds `<id>`: Hermes takes `?profile=` as a hint)
 * The raw path is compared as sent (no normalization), so `..`, `%2e`, `//` or a second query key cannot slip past.
 */
export function isTestHttpWrite(path: string, method: string, body?: unknown, profileRoot?: string): boolean {
  const m = method.toUpperCase();
  if (path.includes('#')) return false;
  const [route, query, ...rest] = path.split('?');
  if (route === SOUL_WRITE_PATH) return m === 'PUT' && query === undefined && isSoulBody(body);
  if (route === SKILL_CONTENT_WRITE_PATH) {
    if (m !== 'PUT' || rest.length) return false;
    const q = query === undefined ? undefined : query === 'profile=' + TEST_PROFILE ? TEST_PROFILE : null;
    if (q === null) return false;
    const bodyProfile = skillContentBody(body, profileRoot);
    if (!bodyProfile) return false;
    return bodyProfile.profile === TEST_PROFILE || q === TEST_PROFILE;
  }
  if (route === LEARNING_NODE_PATH) {
    if ((m !== 'PUT' && m !== 'DELETE') || rest.length) return false;
    const q = query === undefined ? undefined : query === 'profile=' + TEST_PROFILE ? TEST_PROFILE : null;
    if (q === null) return false;
    const bodyProfile = m === 'PUT' ? learningNodeBody(body) : learningNodeDeleteBody(body);
    if (!bodyProfile) return false;
    return bodyProfile.profile === TEST_PROFILE || q === TEST_PROFILE;
  }
  if (rest.length || query !== 'profile=' + TEST_PROFILE) return false;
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

class MobileGatewayClient extends JsonRpcGatewayClient {
  protected override clientIdentity() {
    return { name: 'hermate', kind: 'mobile', version: APP_VERSION } as const;
  }
}

export class HermesClient {
  private requestHandlers = new Set<ServerRequestHandler>();
  private snap = initial();
  private demo?: { backend: DemoBackend; previous: HermesSnapshot; restore: () => void };
  private probes = new Set<AbortController>();
  private listeners = new Set<() => void>();
  private hub = new GatewayEventHub();
  private rpc?: JsonRpcGatewayClient;
  private session?: GatewaySession;
  private endpoint?: SocketTicket;
  private providerLogin?: AbortController;
  private generation = 0;
  private profileRead?: Promise<ProfileRow[]>;
  private profileIssued = 0;
  private profileApplied = 0;
  private identity = 0;
  // Retained after exhaustion for foreground recovery, cleared on success or explicit cancellation.
  private retry?: { next: number; timer?: ReturnType<typeof setTimeout> };
  private storageTail?: Promise<unknown>;
  private readonly fetchImpl: typeof fetch;
  private readonly connections: ConnectionStorage;
  /** Trusted saved connection represented by the current snapshot/session. */
  private connection?: ServerConnection;
  /** Backend signals for the current identity; both signals are needed before downgrading a saved kind. */
  private signals?: { origin: string; status?: 'nano' | 'legacy'; runtime?: 'nano' | 'legacy' };
  constructor(private options: HermesClientOptions) {
    this.fetchImpl = withTimeout(options.fetchImpl ?? ((input, init) => fetch(input, init)));
    this.connections = isConnectionStorage(options.storage) ? options.storage : createLegacyConnectionStorage(options.storage);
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
  private store<T>(action: () => Promise<T>): Promise<T> {
    const result = (this.storageTail ?? Promise.resolve()).then(action);
    const tail = result.catch(() => {});
    this.storageTail = tail;
    void tail.then(() => { if (this.storageTail === tail) this.storageTail = undefined; });
    return result;
  }
  // A redial invalidates attempts but retains the identity, cookie callback and replay cursors.
  private stop() {
    this.generation++;
    this.profileRead = undefined;
    clearTimeout(this.retry?.timer);
    this.retry = undefined;
    this.endpoint = undefined;
    this.rpc?.close();
  }
  private reset() {
    this.cancelProviderSignIn();
    this.providerLogin = undefined;
    this.identity++;
    const rpc = this.rpc;
    this.rpc = undefined;
    this.session = undefined;
    this.stop();
    rpc?.close();
    return this.generation;
  }
  private check(g: number) {
    if (g !== this.generation || this.providerLogin?.signal.aborted) throw Error('Cancelled');
  }
  private cookieRecord(cookies: Record<string, string>): StoredAuth {
    const { origin, username, provider, issuer } = this.snap;
    return { mode: 'cookie', origin: origin!, username: username!, cookies, ...(provider && issuer && { provider, issuer }) };
  }
  private notifyScope(scope: string | null) {
    const notify = this.options.onAccountScopeChange;
    if (!notify) return;
    try { void Promise.resolve(notify(scope)).catch(() => {}); } catch { /* Listener errors cannot break transport. */ }
  }
  private notifyRemoved(scope: string | null): Promise<void> | void {
    return this.options.onConnectionRemoved?.(scope);
  }
  private sessionOptions(state: { defer: boolean; connectionId?: string }) {
    const identity = this.identity;
    return { fetchImpl: this.fetchImpl, onCookiesChanged: (cookies: Record<string, string>) => {
      if (state.defer || !state.connectionId) return;
      if (identity !== this.identity || !this.session) return;
      const id = state.connectionId;
      const auth = this.cookieRecord(cookies);
      void this.store(async () => {
        if (identity !== this.identity || state.connectionId !== id) return;
        const saved = await this.connections.saveAuth(id, auth);
        if (!saved && identity === this.identity && this.connection?.id === id) throw Error('Connection removed');
      }).catch(() => {
        if (identity === this.identity) this.update({ error: 'Cookie storage failed' });
      });
    } };
  }
  private noteBackendSignal(origin: string, source: 'status' | 'runtime', signal: 'nano' | 'legacy', capabilities?: string[]) {
    if (!this.signals || this.signals.origin !== origin) this.signals = { origin };
    this.signals[source] = signal;
    if (this.snap.origin !== origin) return;
    const kind: BackendKind = this.signals.status === 'nano' || this.signals.runtime === 'nano' ? 'nanohermes'
      : this.signals.status === 'legacy' && this.signals.runtime === 'legacy' ? 'hermes' : this.snap.kind;
    const patch: Partial<HermesSnapshot> = {};
    if (kind !== this.snap.kind) patch.kind = kind;
    if (capabilities && JSON.stringify(capabilities) !== JSON.stringify(this.snap.capabilities)) patch.capabilities = capabilities;
    if (Object.keys(patch).length) this.update(patch);
    if (patch.kind && this.connection && this.connection.kind !== kind) {
      this.connection = { ...this.connection, kind };
      this.persistMeta({ kind });
    }
  }
  private persistMeta(patch: ConnectionPatch) {
    const connection = this.connection;
    if (!connection) return;
    const identity = this.identity;
    void this.store(async () => {
      if (identity !== this.identity || this.connection?.id !== connection.id) return;
      const updated = await this.connections.updateConnection(connection.id, patch);
      if (updated && identity === this.identity && this.connection?.id === updated.id) this.connection = updated;
    }).catch(() => { /* Metadata is best-effort; the session and other saved servers stay intact. */ });
  }
  private async probe(origin: string, path: '/api/status' | '/api/auth/providers') {
    const controller = new AbortController();
    this.probes.add(controller);
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await this.fetchImpl(origin + path, {
        credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
      if (path === '/api/auth/providers' && response.status === 503) return { providers: [] };
      if (!response.ok) throw Error(`Gateway HTTP ${response.status}`);
      return await response.json();
    } finally { clearTimeout(timer); this.probes.delete(controller); }
  }
  async probeServer(origin: string): Promise<ServerStatus> {
    if (this.demo) return this.snap.server!;
    origin = normalizeOrigin(origin);
    const identity = this.identity, start = Date.now();
    const data = await this.probe(origin, '/api/status');
    const statusBackend = backendKindFrom({ backend: data?.backend });
    const server: ServerStatus = { version: typeof data.version === 'string' ? data.version : '', authRequired: !!data.auth_required,
      authProviders: Array.isArray(data.auth_providers) ? data.auth_providers : [],
      authFlows: Array.isArray(data.auth_flows) ? data.auth_flows : [], latencyMs: Date.now() - start,
      ...(statusBackend ? { backend: statusBackend } : {}) };
    if (identity === this.identity && origin === this.snap.origin) {
      this.update({ server });
      this.noteBackendSignal(origin, 'status', statusBackend === 'nanohermes' ? 'nano' : 'legacy');
    }
    return server;
  }
  async getLoginOptions(origin: string): Promise<LoginOptions> {
    try {
      origin = normalizeOrigin(origin);
      const identity = this.identity;
      const server = await this.probeServer(origin);
      const options: LoginOptions = { origin, server, nativePkce: server.authFlows.includes('native_pkce'),
        passwordProviders: [], externalProviders: [] };
      if (this.demo || identity !== this.identity) return options;
      const { providers } = await this.probe(origin, '/api/auth/providers');
      for (const p of Array.isArray(providers) ? providers : []) {
        if (typeof p?.name !== 'string' || !p.name) continue;
        (p.supports_password === true ? options.passwordProviders : options.externalProviders).push({
          name: p.name, displayName: typeof p.display_name === 'string' && p.display_name || p.name,
        });
      }
      return options;
    } catch { throw Error('unreachable'); }
  }
  onServerRequest(handler: ServerRequestHandler): () => void {
    this.requestHandlers.add(handler);
    return () => this.requestHandlers.delete(handler);
  }
  private createRpc() {
    const rpc = new MobileGatewayClient({ socketFactory: (url) => {
      const endpoint = this.endpoint;
      this.endpoint = undefined;
      if (!endpoint?.ticket) throw Error('Fresh ticket required');
      return (this.options.createSocket ?? openSocket)(url, ['hermes-gateway-v1', 'hermes-gateway-ticket.' + endpoint.ticket], !!endpoint.nativeAttach);
    } });
    this.rpc = rpc;
    rpc.onRequest(request => {
      if (this.rpc !== rpc) return true;
      for (const handle of this.requestHandlers) if (handle(request) !== false) return true;
      // Supported servers count 4404 as one abstention; on older ones decline is silent until their deadline.
      request.decline?.(`Hermate does not handle ${request.method} for this session`);
      return true;
    });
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
    await rpc.connect(endpoint.url);
    this.check(g);
    const runtime = await rpc.request<RuntimeDescribeResult>('runtime.describe');
    this.check(g);
    const capabilities = Array.isArray(runtime.capabilities) ? runtime.capabilities.filter((c): c is string => typeof c === 'string') : [];
    if (this.snap.origin) this.noteBackendSignal(this.snap.origin, 'runtime',
      backendKindFrom({ capabilities }) === 'nanohermes' ? 'nano' : 'legacy', capabilities);
    const { profiles } = await rpc.request<{ profiles: ProfileRow[] }>('profiles.list', {});
    this.check(g);
    if (rpc.connectionState !== 'open') throw Error('Disconnected');
    this.retry = undefined;
    const lastConnectedAt = Date.now();
    this.update({ state: 'connected', lastConnectedAt, runtime, profiles, error: null,
      writable: !this.guard || runtime.profile_id.endsWith('/profiles/' + TEST_PROFILE) });
    if (this.connection) {
      this.connection = { ...this.connection, lastConnectedAt };
      this.persistMeta({ lastConnectedAt });
    }
  }
  signIn(origin: string, username: string, password: string, provider?: string): Promise<void> {
    return this.login(origin, { mode: 'cookie', username, password, provider });
  }
  signInWithProvider(origin: string, provider: string): Promise<void> {
    return this.login(origin, { mode: 'native-bearer', provider });
  }
  cancelProviderSignIn(): void {
    this.providerLogin?.abort();
  }
  signInWithSessionToken(origin: string, token: string): Promise<void> {
    return this.login(origin, { mode: 'session-token', sessionToken: token });
  }
  private bearerSession(origin: string, bearer: Bearer, state?: { defer: boolean; connectionId?: string }) {
    const identity = this.identity;
    return new GatewaySession(origin, { now: this.options.now, bearer, nativeLogoutFetch: this.fetchImpl,
      fetchImpl: (url, init) => identity === this.identity ? this.fetchImpl(url, init) : Promise.reject(Error('Cancelled')),
      onRotation: async (tokens, usedRefreshToken) => {
        // /me can itself refresh; persist only after we know the owner.
        if (identity === this.identity && !this.session) { Object.assign(bearer, tokens); return; }
        if (identity === this.identity && state?.defer) { Object.assign(bearer, tokens); return; }
        const id = state?.connectionId;
        await this.store(async () => {
          if (!id) return;
          try {
            // Always persist to the connection this session belongs to, never whichever is active now.
            const stored = await this.connections.loadAuth(id);
            if (stored?.mode !== 'native-bearer' || stored.origin !== origin || stored.refreshToken !== usedRefreshToken ||
                stored.provider !== tokens.provider || stored.subject !== tokens.subject) return;
            const saved = await this.connections.saveAuth(id, { ...stored, ...tokens });
            if (!saved && identity === this.identity && this.connection?.id === id) throw Error('Connection removed');
          } catch {
            // Never replay a spent refresh token after restart: clear only this connection, never other saved servers.
            await this.connections.clearAuth(id).catch(() => {});
            if (identity === this.identity && this.connection?.id === id) this.update({ error: 'Token storage failed' });
          }
        });
        if (identity !== this.identity) throw Error('cancelled');
      } });
  }
  private bearerRecord(bearer: Bearer): StoredAuth {
    const { origin, username, issuer, subject, provider } = this.snap;
    return { ...bearer, origin: origin!, username: username!, issuer: issuer!, subject: subject!, provider: provider! };
  }
  private async persistLogin(g: number, auth: StoredAuth): Promise<UpsertResult> {
    const signals = this.signals && this.signals.origin === auth.origin ? this.signals : undefined;
    const kind: BackendKind | undefined = signals
      ? signals.status === 'nano' || signals.runtime === 'nano' ? 'nanohermes'
        : signals.status === 'legacy' && signals.runtime === 'legacy' ? 'hermes' : undefined
      : undefined;
    const scope = authScope(auth);
    const lastConnectedAt = this.snap.lastConnectedAt;
    return this.store(async () => {
      if (g !== this.generation) throw Error('Cancelled');
      return this.connections.upsertConnection({
        origin: auth.origin, username: auth.username, scope,
        ...(kind ? { kind } : {}),
        ...(lastConnectedAt !== null ? { lastConnectedAt } : {}),
      }, { auth, active: true });
    });
  }
  private applyLoginResult(result: UpsertResult): void {
    this.connection = result.connection;
    this.update({ connectionId: result.connection.id, kind: result.connection.kind });
    this.notifyScope(result.connection.scope);
  }
  private async login(origin: string, input:
    | { mode: 'cookie'; username: string; password: string; provider?: string }
    | { mode: 'native-bearer'; provider: string }
    | { mode: 'session-token'; sessionToken: string }): Promise<void> {
    if (this.demo) return;
    try { origin = normalizeOrigin(origin); } catch { throw Error('unreachable'); }
    if (input.mode === 'native-bearer' && !this.options.nativeAuth) throw Error('unsupported');
    const g = this.reset();
    this.connection = undefined;
    this.signals = { origin };
    const controller = input.mode === 'native-bearer' ? new AbortController() : undefined;
    this.providerLogin = controller;
    const check = () => this.check(g);
    const username = input.mode === 'cookie' ? input.username : null;
    const lastConnectedAt = this.snap.origin === origin && this.snap.username === username ? this.snap.lastConnectedAt : null;
    this.update({ ...initial(), state: 'connecting', origin, username, lastConnectedAt, authMode: input.mode,
      provider: input.mode === 'native-bearer' ? input.provider : null });
    let session: GatewaySession | undefined;
    let authorizeError: string | undefined;
    const cookieState: { defer: boolean; connectionId?: string } = { defer: true };
    let bearerState: { defer: boolean; connectionId?: string } | undefined;
    let validatedAuth: StoredAuth | undefined;
    let persisted: ServerConnection | undefined;
    let persistAttempted = false;
    try {
      let auth: StoredAuth;
      if (input.mode === 'cookie') {
        const login = await loginSession(origin, input.username, input.password, this.sessionOptions(cookieState), input.provider);
        session = login;
        check();
        if (!login.defaultProvider) this.update({ provider: login.provider, issuer: `provider:${login.provider}` });
        auth = this.cookieRecord(session.jar.snapshot());
      } else {
        let bearer: Bearer;
        if (input.mode === 'native-bearer') {
          if (!input.provider) throw Error('auth');
          const exchange = await authorize(origin, input.provider, this.options.nativeAuth!, controller!.signal)
            .catch(e => { authorizeError = e?.message; throw e; });
          check();
          bearer = { ...input, ...await nativeTokens(this.fetchImpl, origin, 'token', exchange) };
          check();
        } else {
          if (!input.sessionToken.trim()) throw Error('auth');
          bearer = input;
        }
        session = this.bearerSession(origin, bearer);
        const me = await (await session.request('/api/auth/me')).json();
        check();
        const provider = me?.provider || (input.mode === 'native-bearer' ? input.provider : 'session-token');
        if (typeof me?.user_id !== 'string' || !me.user_id || typeof provider !== 'string') throw Error('auth');
        const display = [me.display_name, me.email, me.user_id].find(v => typeof v === 'string' && v);
        // /api/auth/me exposes no real issuer; namespace the stable user_id by Gateway provider.
        this.update({ username: display, subject: me.user_id, provider, issuer: `provider:${provider}` });
        auth = this.bearerRecord(bearer);
        // Subsequent refreshes must match /me even if the exchange omitted user_id.
        bearerState = { defer: true };
        session = this.bearerSession(origin, auth as Bearer, bearerState);
      }
      validatedAuth = auth;
      check();
      this.session = session;
      await this.probeServer(origin).catch(() => {});
      check();
      this.createRpc();
      await this.establish(g);
      check();
      // Persist only after validation: a failed or superseded login must never delete a saved server.
      if (input.mode === 'cookie') auth = this.cookieRecord(session.jar.snapshot());
      persistAttempted = true;
      const result = await this.persistLogin(g, auth);
      persisted = result.connection;
      if (g !== this.generation) throw Error('Cancelled');
      if (input.mode === 'cookie') { cookieState.connectionId = result.connection.id; cookieState.defer = false; }
      if (bearerState) { bearerState.connectionId = result.connection.id; bearerState.defer = false; }
      this.applyLoginResult(result);
    } catch (e) {
      if (g !== this.generation) {
        // Superseded by switch/detach/reset: never delete or log out a connection this attempt already saved.
        if (input.mode === 'cookie' && !persisted && session !== this.session) void session?.logout().catch(() => {});
        throw Error('cancelled');
      }
      const status = statusOf(e), message = (e as Error)?.message;
      const error = controller?.signal.aborted || message === 'cancelled' ? 'cancelled'
        // Only the browser step may report these; an RPC error can also say "timeout".
        : authorizeError === 'browser' || authorizeError === 'timeout' ? authorizeError
        : status === 401 || status === 400 || status === 403 || message === 'auth' || message === 'No session cookie' ? 'auth' : 'unreachable';
      const persistFailed = persistAttempted && !persisted;
      if (!persistAttempted && this.rpc && input.mode !== 'cookie' && error !== 'cancelled' && validatedAuth) {
        // A validated bearer session survives a transient ticket / WS failure.
        try {
          const result = await this.persistLogin(g, validatedAuth);
          persisted = result.connection;
          if (g !== this.generation) throw Error('cancelled');
          if (bearerState) { bearerState.connectionId = result.connection.id; bearerState.defer = false; }
          if (status !== 401) this.applyLoginResult(result);
          else {
            this.connection = result.connection;
            this.update({ connectionId: result.connection.id, kind: result.connection.kind });
            this.notifyScope(result.connection.scope);
          }
        } catch { /* storage failure: fall through without touching existing saved servers */ }
        if (g !== this.generation) throw Error('cancelled');
      }
      if (!persistFailed && this.rpc && input.mode !== 'cookie' && error !== 'cancelled') {
        // A validated bearer session survives a transient ticket / WS failure.
        if (status === 401) await this.expire().catch(() => {});
        else this.retryLater(g);
      } else {
        // Failed/cancelled login: preserve every saved server. Clean up only this unpersisted attempt.
        if (input.mode === 'cookie' && !persisted) {
          await this.store(async () => { await session?.logout().catch(() => {}); }).catch(() => {});
        }
        const cleanup = this.reset();
        this.connection = undefined;
        if (cleanup === this.generation) this.update({ ...initial(), origin, username, error });
      }
      throw Error(error);
    } finally {
      if (this.providerLogin === controller) this.providerLogin = undefined;
    }
  }
  private async applyRestore(g: number, loaded: ActiveConnection, previous: HermesSnapshot): Promise<boolean> {
    const { connection, auth } = loaded;
    const { origin, username } = connection;
    const same = previous.connectionId === connection.id ||
      (previous.connectionId === null && previous.origin === origin && previous.username === username);
    const lastConnectedAt = same && previous.lastConnectedAt !== null ? previous.lastConnectedAt : connection.lastConnectedAt;
    this.connection = connection;
    this.signals = { origin };
    const expired = !auth || (auth.mode === 'cookie' ? !Object.keys(auth.cookies).length
      : auth.mode === 'native-bearer' ? !auth.accessToken : !auth.sessionToken);
    this.update({
      connectionId: connection.id, kind: connection.kind, capabilities: [],
      origin, username, lastConnectedAt,
      authMode: auth?.mode ?? null, provider: auth?.provider ?? null, issuer: auth?.issuer ?? null,
      subject: auth && auth.mode !== 'cookie' ? auth.subject : null,
      state: expired ? 'auth_expired' : 'connecting',
    });
    this.notifyScope(connection.scope);
    if (expired || !auth) return true;
    const state: { defer: boolean; connectionId?: string } = { defer: false, connectionId: connection.id };
    this.session = auth.mode === 'cookie'
      ? new GatewaySession(origin, { ...this.sessionOptions(state), cookies: auth.cookies })
      : this.bearerSession(origin, { ...auth }, state);
    this.createRpc();
    void this.probeServer(origin).catch(() => {});
    await this.attempt(g);
    return true;
  }
  async restoreSession(): Promise<boolean> {
    if (this.demo) return false;
    const previous = this.snap;
    const g = this.reset();
    this.connection = undefined;
    this.signals = undefined;
    this.update(initial());
    await this.storageTail;
    this.check(g);
    const loaded = await this.connections.loadActiveConnection();
    this.check(g);
    if (!loaded) return false;
    return this.applyRestore(g, loaded, previous);
  }
  /** Switch to a saved connection via the normal restore lifecycle (no logout/purge of any server). */
  async switchConnection(id: string): Promise<boolean> {
    if (this.demo) return false;
    const previous = this.snap;
    const g = this.reset();
    this.connection = undefined;
    this.signals = undefined;
    this.update(initial());
    const loaded = await this.store(async () => {
      if (g !== this.generation) throw Error('Cancelled');
      return this.connections.activateConnection(id);
    });
    if (g !== this.generation || !loaded) return false;
    return this.applyRestore(g, loaded, previous);
  }
  /**
   * Non-destructive detachment for "add another server": keeps every saved connection and its auth,
   * clears only the persisted active selection, and returns the client to the signed_out gate.
   */
  async detachConnection(): Promise<void> {
    if (this.demo) return;
    const g = this.reset();
    this.connection = undefined;
    this.signals = undefined;
    this.update(initial());
    this.notifyScope(null);
    await this.store(async () => {
      if (g !== this.generation) return;
      await this.connections.activateConnection(null);
    });
  }
  async beginAddConnection(): Promise<void> {
    return this.detachConnection();
  }
  async listConnections(): Promise<SavedConnection[]> {
    if (this.demo) return [];
    await this.storageTail;
    const index = await this.connections.loadConnections();
    return index.connections.map(connection => ({ ...connection, active: connection.id === index.activeConnectionId }));
  }
  async deleteConnection(id: string): Promise<boolean> {
    if (this.demo) return false;
    const outcome = await this.store(async () => {
      const index = await this.connections.loadConnections();
      const connection = index.connections.find(c => c.id === id);
      if (!connection) return null;
      if (index.activeConnectionId === id) return { active: connection };
      const removed = await this.connections.removeConnection(id);
      return removed ? { removed } : null;
    });
    if (!outcome) return false;
    if ('active' in outcome) {
      await this.signOut();
      return true;
    }
    await this.notifyRemoved(outcome.removed.scope);
    return true;
  }
  private async expire() {
    const { origin, username, authMode, provider, issuer, subject, lastConnectedAt, connectionId, kind, capabilities } = this.snap;
    const connection = this.connection;
    const auth: StoredAuth = authMode === 'native-bearer'
      ? this.bearerRecord({ mode: authMode, provider: provider!, accessToken: '', refreshToken: '', expiresAt: 0 })
      : authMode === 'session-token' ? this.bearerRecord({ mode: authMode, sessionToken: '' })
      : this.cookieRecord({});
    this.reset();
    this.update({ ...initial(), connectionId: connectionId ?? connection?.id ?? null, kind: connection?.kind ?? kind,
      capabilities, origin, username, authMode, provider, issuer, subject, lastConnectedAt,
      state: 'auth_expired', error: 'Session expired' });
    const id = connection?.id ?? connectionId;
    if (!id) return;
    await this.store(async () => {
      try {
        const saved = await this.connections.saveAuth(id, auth);
        if (!saved) await this.connections.clearAuth(id).catch(() => {});
      } catch {
        await this.connections.clearAuth(id).catch(() => {});
      }
    });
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
    this.connection = undefined;
    this.signals = undefined;
    this.update({ ...initial(), state: 'connecting', devAttach: true });
    this.notifyScope(null);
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
    if (this.demo || (this.snap.state !== 'connecting' && this.snap.state !== 'reconnecting')) return;
    this.update({ state: 'offline', writable: false });
    this.stop();
  }
  async signOut(): Promise<void> {
    if (this.demo) return this.stopDemo();
    const target = this.connection;
    // Serialize the outgoing credentials before reset. Only cookie logout needs to finish clearing its jar.
    const logout = this.session?.logout().catch(() => {});
    const cookieLogout = this.snap.authMode === 'cookie' ? logout : undefined;
    this.reset();
    this.connection = undefined;
    this.signals = undefined;
    this.update(initial());
    this.notifyScope(null);
    // Invalidate local work immediately, even when logout is offline or a new sign-in follows.
    let legacyCleanup: Promise<void> | void;
    try { legacyCleanup = this.options.onSignOut?.(target?.scope ?? null); } catch (error) { legacyCleanup = Promise.reject(error); }
    const removal = this.store(() => this.connections.removeActiveConnection());
    const results = await Promise.allSettled([Promise.resolve(legacyCleanup), cookieLogout, removal]);
    const removed = results[2].status === 'fulfilled' ? results[2].value : null;
    let hookError: unknown;
    if (removed || target) {
      try { await this.notifyRemoved(removed ? removed.scope : target?.scope ?? null); } catch (error) { hookError = error; }
    }
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (hookError) throw hookError;
  }
  async ping(): Promise<ServerStatus> {
    if (!this.snap.origin) throw Error('No gateway');
    return this.probeServer(this.snap.origin);
  }
  async requestHttp(path: string, init?: RequestInit): Promise<Response> {
    // Hermes' `_is_current_profile` reads `?profile=current` (or a body `profile`) as the serving profile.
    // Refuse it before demo / test guards / session use so no transport (including demo) can send it.
    const unsafe = unsafeProfileAlias(path, init);
    if (unsafe !== null) throw new UnsafeProfileTargetError(unsafe);
    if (this.demo) return this.demo.backend.http(path, init);
    const session = this.session;
    if (!session) throw Error('No HTTP session');
    // HTTP writes are not covered by the WS ticket's profile lock and a query string cannot prove their target
    // (e.g. /api/profiles/<name>), so only routes whose whole target is checked here are sent (isTestHttpWrite).
    const method = init?.method ?? 'GET';
    if (this.guard && !['GET', 'HEAD'].includes(method.toUpperCase())) {
      if (!isTestHttpWrite(path, method, init?.body, this.snap.profiles.find(row => row.name === TEST_PROFILE)?.path))
        throw Error('Test authority required');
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
  /** Only passive readers may join an in-flight request. Post-write and recovery reads must be fresh. */
  refreshProfiles(joinPending = false): Promise<ProfileRow[]> {
    if (joinPending && this.profileRead) return this.profileRead;
    const g = this.generation;
    const request = ++this.profileIssued;
    const read = this.readRpc<{ profiles: ProfileRow[] }>('profiles.list', {}).then(({ profiles }) => {
      this.check(g);
      // Only a newer success supersedes this response. A later request can still fail.
      if (request < this.profileApplied) return this.snap.profiles;
      this.profileApplied = request;
      if (JSON.stringify(profiles) === JSON.stringify(this.snap.profiles)) return this.snap.profiles;
      this.update({ profiles });
      return profiles;
    }).finally(() => {
      if (this.profileRead === read) this.profileRead = undefined;
    });
    this.profileRead = read;
    return read;
  }
  onEvent(handler: (event: GatewayEvent) => void): () => void { return this.hub.onAny(handler); }
  on<K extends GatewayEventName>(type: K, handler: (event: GatewayEvent<K>) => void): () => void {
    return this.hub.on(type, handler);
  }
  dispose(): void {
    this.stopDemo();
    this.reset();
    this.connection = undefined;
    this.signals = undefined;
    this.update(initial());
  }
}
