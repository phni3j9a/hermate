// Sign-in state in the OS secure store (Android Keystore-backed): one authoritative metadata index
// (no secrets) plus one credential record per saved connection. Never uses AsyncStorage or logs.
import * as SecureStore from 'expo-secure-store';
import { currentAccount } from './account-data';
import {
  authKeyFor, authMatchesConnection, authScope, CONNECTIONS_KEY, connectionName, emptyConnectionIndex,
  isValidConnectionId, LEGACY_AUTH_KEY, legacyConnectionId, newConnectionId, parseConnectionIndex, parseStoredAuth,
  serializeConnectionIndex, type ActiveConnection, type ConnectionIndex, type ConnectionInput, type ConnectionPatch,
  type ConnectionStorage, type SecureStoreLike, type ServerConnection, type StoredAuth, type UpsertResult,
} from './auth-record';
import { validateGatewayOrigin } from '../hermes/transport/session';

const isDemo = () => currentAccount().demo;

export function createAuthStore(secure: SecureStoreLike): ConnectionStorage {
  // Reads the authoritative index and migrates the legacy single record exactly once.
  async function readIndex(): Promise<ConnectionIndex> {
    const [rawIndex, rawLegacy] = await Promise.all([
      secure.getItemAsync(CONNECTIONS_KEY),
      secure.getItemAsync(LEGACY_AUTH_KEY),
    ]);
    if (rawIndex !== null) {
      // A leftover legacy key after a partial migration is stale; removing it cannot resurrect a deleted server.
      if (rawLegacy !== null) await secure.deleteItemAsync(LEGACY_AUTH_KEY).catch(() => {});
      return parseConnectionIndex(rawIndex) ?? emptyConnectionIndex();
    }
    if (rawLegacy === null) return emptyConnectionIndex();
    const auth = parseStoredAuth(rawLegacy);
    if (!auth) return emptyConnectionIndex();
    const scope = authScope(auth);
    const id = legacyConnectionId(scope ?? `${auth.origin}|${auth.username}`);
    const connection: ServerConnection = {
      id, name: connectionName(auth.origin), kind: 'hermes', origin: auth.origin, username: auth.username,
      scope, lastConnectedAt: null,
    };
    const index: ConnectionIndex = { version: 1, activeConnectionId: id, connections: [connection] };
    // Auth first, index second: if either write fails, the legacy record remains the source of truth
    // and retrying the migration reuses the same deterministic ID (no duplicates, no loss).
    await secure.setItemAsync(authKeyFor(id), JSON.stringify(auth));
    await secure.setItemAsync(CONNECTIONS_KEY, serializeConnectionIndex(index));
    await secure.deleteItemAsync(LEGACY_AUTH_KEY).catch(() => {});
    return index;
  }

  async function writeIndex(index: ConnectionIndex): Promise<void> {
    await secure.setItemAsync(CONNECTIONS_KEY, serializeConnectionIndex(index));
  }

  async function readAuth(connection: ServerConnection): Promise<StoredAuth | null> {
    const parsed = parseStoredAuth(await secure.getItemAsync(authKeyFor(connection.id)));
    return parsed && authMatchesConnection(parsed, connection) ? parsed : null;
  }

  function checkScope(scope: string | null, origin: string): void {
    if (scope === null) return;
    const parts = scope.split('|');
    if (parts.length !== 4 || parts[0] !== 'acct1' || parts[1] !== encodeURIComponent(origin) || !parts[2] || !parts[3])
      throw Error('Invalid connection scope');
  }

  const api: ConnectionStorage = {
    async loadConnections() {
      if (isDemo()) return emptyConnectionIndex();
      return readIndex();
    },
    async loadActiveConnection() {
      if (isDemo()) return null;
      const index = await readIndex();
      const connection = index.connections.find(c => c.id === index.activeConnectionId);
      if (!connection) return null;
      return { connection, auth: await readAuth(connection) };
    },
    async loadAuth(connectionId) {
      if (isDemo() || !isValidConnectionId(connectionId)) return null;
      const index = await readIndex();
      const connection = index.connections.find(c => c.id === connectionId);
      return connection ? readAuth(connection) : null;
    },
    async saveAuth(connectionId, auth) {
      if (isDemo() || !isValidConnectionId(connectionId)) return false;
      const index = await readIndex();
      const connection = index.connections.find(c => c.id === connectionId);
      if (!connection || !authMatchesConnection(auth, connection)) return false;
      await secure.setItemAsync(authKeyFor(connectionId), JSON.stringify(auth));
      return true;
    },
    async clearAuth(connectionId) {
      if (isDemo() || !isValidConnectionId(connectionId)) return;
      await secure.deleteItemAsync(authKeyFor(connectionId));
    },
    async upsertConnection(input: ConnectionInput, options: { auth?: StoredAuth; active?: boolean } = {}): Promise<UpsertResult> {
      if (isDemo()) throw Error('Demo mode');
      const origin = input.origin;
      if (validateGatewayOrigin(origin).origin !== origin) throw Error('Invalid gateway origin');
      checkScope(input.scope, origin);
      if (input.kind !== undefined && input.kind !== 'hermes' && input.kind !== 'nanohermes') throw Error('Invalid backend kind');
      if (input.lastConnectedAt !== undefined && input.lastConnectedAt !== null &&
          (typeof input.lastConnectedAt !== 'number' || !Number.isFinite(input.lastConnectedAt) || input.lastConnectedAt < 0))
        throw Error('Invalid lastConnectedAt');
      if (options.auth) {
        if (options.auth.origin !== input.origin || options.auth.username !== input.username || authScope(options.auth) !== input.scope)
          throw Error('Auth does not match connection');
      }
      const index = await readIndex();
      const existing = index.connections.find(c => input.scope !== null
        ? c.scope === input.scope
        : c.scope === null && c.origin === input.origin && c.username === input.username);
      const created = !existing;
      const connection: ServerConnection = existing ? {
        ...existing,
        origin, username: input.username, scope: input.scope,
        kind: input.kind ?? existing.kind,
        name: input.name?.trim() || existing.name,
        lastConnectedAt: input.lastConnectedAt !== undefined ? input.lastConnectedAt : existing.lastConnectedAt,
      } : {
        id: newConnectionId(index.connections.map(c => c.id)),
        name: input.name?.trim() || connectionName(origin),
        kind: input.kind ?? 'hermes',
        origin, username: input.username, scope: input.scope,
        lastConnectedAt: input.lastConnectedAt ?? null,
      };
      const connections = existing
        ? index.connections.map(c => c.id === existing.id ? connection : c)
        : [...index.connections, connection];
      const next: ConnectionIndex = {
        version: 1,
        activeConnectionId: options.active ? connection.id : index.activeConnectionId,
        connections,
      };
      if (options.auth) {
        try {
          await secure.setItemAsync(authKeyFor(connection.id), JSON.stringify(options.auth));
        } catch (error) {
          throw error;
        }
      }
      try {
        await writeIndex(next);
      } catch (error) {
        // Do not leave an unreferenced secret behind when creating a brand-new connection failed midway.
        if (created && options.auth) await secure.deleteItemAsync(authKeyFor(connection.id)).catch(() => {});
        throw error;
      }
      return { connection, created };
    },
    async updateConnection(connectionId, patch: ConnectionPatch) {
      if (isDemo() || !isValidConnectionId(connectionId)) return null;
      const index = await readIndex();
      const existing = index.connections.find(c => c.id === connectionId);
      if (!existing) return null;
      if (patch.kind !== undefined && patch.kind !== 'hermes' && patch.kind !== 'nanohermes') throw Error('Invalid backend kind');
      if (patch.lastConnectedAt !== undefined && patch.lastConnectedAt !== null &&
          (typeof patch.lastConnectedAt !== 'number' || !Number.isFinite(patch.lastConnectedAt) || patch.lastConnectedAt < 0))
        throw Error('Invalid lastConnectedAt');
      const updated: ServerConnection = {
        ...existing,
        ...(patch.name !== undefined ? { name: patch.name.trim() || existing.name } : {}),
        ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
        ...(patch.lastConnectedAt !== undefined ? { lastConnectedAt: patch.lastConnectedAt } : {}),
      };
      await writeIndex({ ...index, connections: index.connections.map(c => c.id === connectionId ? updated : c) });
      return updated;
    },
    async activateConnection(connectionId): Promise<ActiveConnection | null> {
      if (isDemo()) return null;
      const index = await readIndex();
      if (connectionId === null) {
        if (index.activeConnectionId !== null) await writeIndex({ ...index, activeConnectionId: null });
        return null;
      }
      if (!isValidConnectionId(connectionId)) return null;
      const connection = index.connections.find(c => c.id === connectionId);
      if (!connection) return null;
      const auth = await readAuth(connection);
      if (index.activeConnectionId !== connectionId) await writeIndex({ ...index, activeConnectionId: connectionId });
      return { connection, auth };
    },
    async removeConnection(connectionId) {
      if (isDemo() || !isValidConnectionId(connectionId)) return null;
      const index = await readIndex();
      const connection = index.connections.find(c => c.id === connectionId);
      if (!connection) return null;
      // Authoritative metadata goes first: if auth cleanup fails, the deleted server still cannot come back.
      await writeIndex({
        version: 1,
        activeConnectionId: index.activeConnectionId === connectionId ? null : index.activeConnectionId,
        connections: index.connections.filter(c => c.id !== connectionId),
      });
      await secure.deleteItemAsync(authKeyFor(connectionId)).catch(() => {});
      return connection;
    },
    async removeActiveConnection() {
      if (isDemo()) return null;
      const index = await readIndex();
      if (!index.activeConnectionId) return null;
      return api.removeConnection(index.activeConnectionId);
    },
    // Legacy single-record compatibility for existing callers/tests.
    async load() {
      if (isDemo()) return null;
      return (await api.loadActiveConnection())?.auth ?? null;
    },
    async save(auth) {
      if (isDemo()) return;
      const scope = authScope(auth);
      await api.upsertConnection({ origin: auth.origin, username: auth.username, scope }, { auth, active: true });
    },
    async clear() {
      if (isDemo()) return;
      const index = await readIndex();
      if (index.activeConnectionId) await api.removeConnection(index.activeConnectionId);
      else await secure.deleteItemAsync(LEGACY_AUTH_KEY).catch(() => {});
    },
  };
  return api;
}

export const authStore: ConnectionStorage = createAuthStore(SecureStore);
