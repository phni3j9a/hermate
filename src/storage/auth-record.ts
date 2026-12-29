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

/** Convenience accessors for the active credentials. */
export interface AuthStorage {
  load(): Promise<StoredAuth | null>;
  save(auth: StoredAuth): Promise<void>;
  clear(): Promise<void>;
}

/** Per-connection secure storage. */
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
  return scope === connection.scope;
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

export function newConnectionId(existing: Iterable<string> = []): string {
  const taken = new Set(existing);
  for (;;) {
    const random = globalThis.crypto?.randomUUID?.().replace(/[^A-Za-z0-9]/g, '');
    const id = 'srv-' + (random ? random.slice(0, 24) : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);
    if (isValidConnectionId(id) && !taken.has(id)) return id;
  }
}
