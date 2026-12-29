import { validateGatewayOrigin, type Bearer } from '../hermes/transport/session';
import { scopeOf } from './account-scope';

export type StoredAuth = { origin: string; username: string } & (
  | { mode: 'cookie'; cookies: Record<string, string>; provider?: string; issuer?: string }
  | (Bearer & { provider: string; issuer: string; subject: string })
);

export type BackendKind = 'hermes' | 'nanohermes';

/** Saved server metadata. Never contains credentials or session cookies. */
export interface ServerConnection {
  id: string;
  name: string;
  kind: BackendKind;
  origin: string;
  username: string;
  /** The local-data scope (`scopeOf`): origin + issuer/gateway + subject. */
  scope: string | null;
  lastConnectedAt: number | null;
}

export interface ConnectionIndex {
  version: 1;
  activeConnectionId: string | null;
  connections: ServerConnection[];
}

export interface SavedConnection extends ServerConnection {
  active: boolean;
}

export interface ConnectionPatch {
  name?: string;
  kind?: BackendKind;
  lastConnectedAt?: number | null;
}

export interface ConnectionInput {
  origin: string;
  username: string;
  scope: string | null;
  kind?: BackendKind;
  name?: string;
  lastConnectedAt?: number | null;
}

export interface ActiveConnection {
  connection: ServerConnection;
  auth: StoredAuth | null;
}

export interface UpsertResult {
  connection: ServerConnection;
  created: boolean;
}

/** Backwards-compatible single-auth surface used by existing injected test fakes. */
export interface AuthStorage {
  load(): Promise<StoredAuth | null>;
  save(auth: StoredAuth): Promise<void>;
  clear(): Promise<void>;
}

/** Multi-connection secure storage. Implemented by authStore; optional on legacy fakes. */
export interface ConnectionStorage extends AuthStorage {
  loadConnections(): Promise<ConnectionIndex>;
  loadActiveConnection(): Promise<ActiveConnection | null>;
  loadAuth(connectionId: string): Promise<StoredAuth | null>;
  /** Returns false when the target connection no longer exists or the auth belongs to another scope. */
  saveAuth(connectionId: string, auth: StoredAuth): Promise<boolean>;
  clearAuth(connectionId: string): Promise<void>;
  upsertConnection(input: ConnectionInput, options?: { auth?: StoredAuth; active?: boolean }): Promise<UpsertResult>;
  updateConnection(connectionId: string, patch: ConnectionPatch): Promise<ServerConnection | null>;
  activateConnection(connectionId: string | null): Promise<ActiveConnection | null>;
  removeConnection(connectionId: string): Promise<ServerConnection | null>;
  removeActiveConnection(): Promise<ServerConnection | null>;
}

export interface SecureStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export const LEGACY_AUTH_KEY = 'hermate.auth.v1';
export const CONNECTIONS_KEY = 'hermate.connections.v1';
const AUTH_KEY_PREFIX = 'hermate.auth.v2.';
const CONNECTION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const EMPTY_INDEX: ConnectionIndex = { version: 1, activeConnectionId: null, connections: [] };

export const authKeyFor = (id: string) => `${AUTH_KEY_PREFIX}${id}`;
export const isValidConnectionId = (id: unknown): id is string => typeof id === 'string' && CONNECTION_ID.test(id);

/** "my-pc.tailnet.ts.net:8444" from a validated gateway origin. */
export function connectionName(origin: string): string {
  try { return new URL(origin).host || origin; } catch { return origin; }
}

export function isNanoHermesCapability(value: unknown): boolean {
  return typeof value === 'string' && (value === 'nanohermes-v1' || value.startsWith('nanohermes.'));
}

export function parseStoredAuth(raw: string | null): StoredAuth | null {
  if (!raw) return null;
  try {
    const { origin, username, mode = 'cookie', cookies, provider, issuer, subject,
      sessionToken, accessToken, refreshToken, expiresAt, loginId } = JSON.parse(raw);
    if (typeof origin !== 'string' || validateGatewayOrigin(origin).origin !== origin || typeof username !== 'string') return null;
    if (mode === 'cookie') {
      if (!cookies || typeof cookies !== 'object' || Array.isArray(cookies) ||
          !Object.values(cookies).every(value => typeof value === 'string')) return null;
      if (provider === undefined && issuer === undefined) return { origin, username, mode, cookies };
      if (typeof provider !== 'string' || !provider || issuer !== `provider:${provider}`) return null;
      return { origin, username, mode, cookies, provider, issuer };
    }
    if (![provider, issuer, subject, username].every(value => typeof value === 'string' && value)) return null;
    const identity = { origin, username, provider, issuer, subject };
    // Empty credentials preserve the owner for auth_expired, not a usable session.
    if (mode === 'session-token' && typeof sessionToken === 'string') return { ...identity, mode, sessionToken };
    if (mode === 'native-bearer' && typeof accessToken === 'string' && typeof refreshToken === 'string' &&
        Number.isFinite(expiresAt) && (accessToken || (!refreshToken && expiresAt === 0))) {
      if (loginId !== undefined && (typeof loginId !== 'string' || !loginId.trim())) return null;
      return { ...identity, mode, accessToken, refreshToken, expiresAt, ...(loginId && { loginId }) };
    }
  } catch { /* Invalid JSON or gateway origin. */ }
  return null;
}

/** The local-data scope of a stored credential record. */
export function authScope(auth: StoredAuth): string | null {
  return scopeOf({
    origin: auth.origin,
    username: auth.username,
    issuer: auth.issuer ?? null,
    subject: auth.mode === 'cookie' ? null : auth.subject,
  });
}

function validScope(scope: unknown, origin: string): scope is string | null {
  if (scope === null) return true;
  if (typeof scope !== 'string' || !scope.startsWith('acct1|')) return false;
  const parts = scope.split('|');
  return parts.length === 4 && parts[1] === encodeURIComponent(origin) && !!parts[2] && !!parts[3];
}

export function authMatchesConnection(auth: StoredAuth, connection: Pick<ServerConnection, 'origin' | 'username' | 'scope'>): boolean {
  if (auth.origin !== connection.origin || auth.username !== connection.username) return false;
  const scope = authScope(auth);
  return scope === connection.scope || (scope === null && connection.scope === null);
}

/** Parses and validates saved server metadata, dropping tampered entries and duplicate IDs/scopes. */
export function parseConnection(raw: unknown): ServerConnection | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (!isValidConnectionId(value.id)) return null;
  if (typeof value.origin !== 'string') return null;
  try { if (validateGatewayOrigin(value.origin).origin !== value.origin) return null; } catch { return null; }
  if (value.kind !== 'hermes' && value.kind !== 'nanohermes') return null;
  if (typeof value.username !== 'string') return null;
  if (!validScope(value.scope, value.origin)) return null;
  const lastConnectedAt = typeof value.lastConnectedAt === 'number' && Number.isFinite(value.lastConnectedAt) && value.lastConnectedAt >= 0
    ? value.lastConnectedAt : null;
  const name = typeof value.name === 'string' && value.name.trim() ? value.name.trim() : connectionName(value.origin);
  return { id: value.id, name, kind: value.kind, origin: value.origin, username: value.username, scope: value.scope, lastConnectedAt };
}

export function parseConnectionIndex(raw: string | null): ConnectionIndex | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.version !== 1 || !Array.isArray(data.connections)) return null;
    const connections: ServerConnection[] = [];
    const ids = new Set<string>(), scopes = new Set<string>();
    for (const entry of data.connections) {
      const connection = parseConnection(entry);
      if (!connection || ids.has(connection.id)) continue;
      if (connection.scope !== null && scopes.has(connection.scope)) continue;
      ids.add(connection.id);
      if (connection.scope !== null) scopes.add(connection.scope);
      connections.push(connection);
    }
    const active = isValidConnectionId(data.activeConnectionId) && ids.has(data.activeConnectionId) ? data.activeConnectionId : null;
    return { version: 1, activeConnectionId: active, connections };
  } catch { return null; }
}

export function emptyConnectionIndex(): ConnectionIndex {
  return { ...EMPTY_INDEX, connections: [] };
}

export function serializeConnectionIndex(index: ConnectionIndex): string {
  return JSON.stringify({
    version: 1,
    activeConnectionId: index.activeConnectionId,
    connections: index.connections.map(({ id, name, kind, origin, username, scope, lastConnectedAt }) => ({
      id, name, kind, origin, username, scope, lastConnectedAt,
    })),
  });
}

/** Deterministic, SecureStore-safe ID for the one-time legacy `hermate.auth.v1` migration. */
export function legacyConnectionId(identity: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < identity.length; i++) {
    const code = identity.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b ^ code, 2246822519);
  }
  return `srv-legacy-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

export function newConnectionId(existing: Iterable<string> = []): string {
  const taken = new Set(existing);
  for (;;) {
    const random = globalThis.crypto?.randomUUID?.().replace(/[^A-Za-z0-9]/g, '');
    const id = 'srv-' + (random ? random.slice(0, 24) : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);
    if (isValidConnectionId(id) && !taken.has(id)) return id;
  }
}

/**
 * Adapter for existing injected test fakes that only implement load/save/clear.
 * Keeps multi-connection metadata in memory for that client; the single legacy slot always holds
 * the active connection's auth. Real apps use authStore (per-ID SecureStore records).
 */
export function createLegacyConnectionStorage(storage: AuthStorage): ConnectionStorage {
  const connections: ServerConnection[] = [];
  const auths = new Map<string, StoredAuth>();
  let activeId: string | null = null;
  let ready: Promise<void> | null = null;

  const ensure = () => {
    if (!ready) {
      ready = (async () => {
        const auth = await storage.load();
        if (!auth) return;
        const scope = authScope(auth);
        const id = legacyConnectionId(scope ?? `${auth.origin}|${auth.username}`);
        if (!connections.some(c => c.id === id)) {
          connections.push({ id, name: connectionName(auth.origin), kind: 'hermes', origin: auth.origin,
            username: auth.username, scope, lastConnectedAt: null });
        }
        auths.set(id, auth);
        activeId = id;
      })().catch(error => { ready = null; throw error; });
    }
    return ready;
  };

  const find = (id: string) => connections.find(c => c.id === id);

  const api: ConnectionStorage = {
    async loadConnections() {
      await ensure();
      return { version: 1, activeConnectionId: activeId, connections: connections.map(c => ({ ...c })) };
    },
    async loadActiveConnection() {
      await ensure();
      if (!activeId) return null;
      const connection = find(activeId);
      if (!connection) return null;
      const auth = auths.get(activeId) ?? null;
      return { connection: { ...connection }, auth };
    },
    async loadAuth(connectionId) {
      await ensure();
      return find(connectionId) ? auths.get(connectionId) ?? null : null;
    },
    async saveAuth(connectionId, auth) {
      await ensure();
      const connection = find(connectionId);
      if (!connection || !authMatchesConnection(auth, connection)) return false;
      auths.set(connectionId, auth);
      if (connectionId === activeId) await storage.save(auth);
      return true;
    },
    async clearAuth(connectionId) {
      await ensure();
      if (!find(connectionId)) return;
      auths.delete(connectionId);
      if (connectionId === activeId) await storage.clear();
    },
    async upsertConnection(input, options = {}) {
      await ensure();
      const origin = input.origin;
      if (validateGatewayOrigin(origin).origin !== origin) throw Error('Invalid gateway origin');
      if (options.auth && (options.auth.origin !== input.origin || options.auth.username !== input.username ||
          authScope(options.auth) !== input.scope)) throw Error('Auth does not match connection');
      const existing = connections.find(c => input.scope !== null
        ? c.scope === input.scope
        : c.scope === null && c.origin === input.origin && c.username === input.username);
      const created = !existing;
      const connection: ServerConnection = existing ? {
        ...existing, origin, username: input.username, scope: input.scope,
        kind: input.kind ?? existing.kind,
        name: input.name?.trim() || existing.name,
        lastConnectedAt: input.lastConnectedAt !== undefined ? input.lastConnectedAt : existing.lastConnectedAt,
      } : {
        id: newConnectionId(connections.map(c => c.id)),
        name: input.name?.trim() || connectionName(origin),
        kind: input.kind ?? 'hermes', origin, username: input.username, scope: input.scope,
        lastConnectedAt: input.lastConnectedAt ?? null,
      };
      if (existing) connections[connections.indexOf(existing)] = connection;
      else connections.push(connection);
      if (options.auth) auths.set(connection.id, options.auth);
      if (options.active) activeId = connection.id;
      if (options.auth && connection.id === activeId) await storage.save(options.auth);
      return { connection: { ...connection }, created };
    },
    async updateConnection(connectionId, patch) {
      await ensure();
      const index = connections.findIndex(c => c.id === connectionId);
      if (index < 0) return null;
      const existing = connections[index];
      const updated: ServerConnection = {
        ...existing,
        ...(patch.name !== undefined ? { name: patch.name.trim() || existing.name } : {}),
        ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
        ...(patch.lastConnectedAt !== undefined ? { lastConnectedAt: patch.lastConnectedAt } : {}),
      };
      connections[index] = updated;
      return { ...updated };
    },
    async activateConnection(connectionId) {
      await ensure();
      if (connectionId === null) { activeId = null; return null; }
      const connection = find(connectionId);
      if (!connection) return null;
      activeId = connectionId;
      const auth = auths.get(connectionId) ?? null;
      if (auth) await storage.save(auth);
      else await storage.clear();
      return { connection: { ...connection }, auth };
    },
    async removeConnection(connectionId) {
      await ensure();
      const index = connections.findIndex(c => c.id === connectionId);
      if (index < 0) return null;
      const [removed] = connections.splice(index, 1);
      auths.delete(connectionId);
      if (activeId === connectionId) {
        activeId = null;
        await storage.clear();
      }
      return removed;
    },
    async removeActiveConnection() {
      await ensure();
      return activeId ? api.removeConnection(activeId) : null;
    },
    async load() {
      await ensure();
      return activeId ? auths.get(activeId) ?? null : null;
    },
    async save(auth) {
      const scope = authScope(auth);
      await api.upsertConnection({ origin: auth.origin, username: auth.username, scope }, { auth, active: true });
    },
    async clear() {
      await ensure();
      if (activeId) await api.removeConnection(activeId);
      else await storage.clear();
    },
  };
  return api;
}
