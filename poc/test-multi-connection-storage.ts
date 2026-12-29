// bun poc/test-multi-connection-storage.ts — SaveStore migration, isolation and failure handling; no network.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { scopeOf } from '../src/storage/account-scope';
import {
  authKeyFor, CONNECTIONS_KEY, LEGACY_AUTH_KEY, authScope, parseConnectionIndex, parseStoredAuth,
  serializeConnectionIndex, type ConnectionStorage, type SecureStoreLike, type StoredAuth, type ServerConnection,
} from '../src/storage/auth-record';

// auth-store imports expo-secure-store at module load; individual tests pass their own SecureStoreLike.
mock.module('expo-secure-store', () => ({
  async getItemAsync() { return null; },
  async setItemAsync() {},
  async deleteItemAsync() {},
}));
const { createAuthStore } = await import('../src/storage/auth-store');

function memoryStore() {
  const data = new Map<string, string>();
  const fail = { get: new Set<string>(), set: new Set<string>(), del: new Set<string>(), setPrefix: '', delPrefix: '' };
  const secure: SecureStoreLike = {
    async getItemAsync(key) {
      if (fail.get.has(key)) throw Error(`get failed: ${key}`);
      return data.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      if (fail.set.has(key) || (fail.setPrefix && key.startsWith(fail.setPrefix))) throw Error(`set failed: ${key}`);
      data.set(key, value);
    },
    async deleteItemAsync(key) {
      if (fail.del.has(key) || (fail.delPrefix && key.startsWith(fail.delPrefix))) throw Error(`delete failed: ${key}`);
      data.delete(key);
    },
  };
  return { data, fail, secure, store: createAuthStore(secure) };
}

const origin = 'https://gw.example.test:8444';
const otherOrigin = 'https://other.example.test';
const cookieAuth: StoredAuth = { origin, username: 'alice', mode: 'cookie', cookies: { sid: 'secret-cookie' } };
const scopedAuth: StoredAuth = { origin, username: 'alice', mode: 'cookie', cookies: { sid: 'secret-dir' }, provider: 'directory', issuer: 'provider:directory' };
const bearerAuth: StoredAuth = {
  origin, username: 'Alice', mode: 'native-bearer', provider: 'nous', issuer: 'provider:nous', subject: 'u1',
  accessToken: 'access-secret', refreshToken: 'refresh-secret', expiresAt: 1_800_000_000, loginId: 'native:login',
};
const indexOf = (data: Map<string, string>) => JSON.parse(data.get(CONNECTIONS_KEY)!);

// ---------------------------------------------------------------- legacy migration (cookie, expired, bearer)
{
  const { data, secure, store } = memoryStore();
  data.set(LEGACY_AUTH_KEY, JSON.stringify(cookieAuth));
  const active = await store.loadActiveConnection();
  assert(active);
  assert.deepEqual(active.auth, cookieAuth);
  assert.equal(active.connection.kind, 'hermes');
  assert.equal(active.connection.origin, origin);
  assert.equal(active.connection.username, 'alice');
  assert.equal(active.connection.scope, scopeOf(cookieAuth));
  assert.equal(active.connection.name, 'gw.example.test:8444');
  assert.equal(active.connection.lastConnectedAt, null);
  assert.match(active.connection.id, /^srv-legacy-[a-z0-9]+$/);
  assert(!data.has(LEGACY_AUTH_KEY), 'legacy record is removed only after index + per-ID auth are written');
  assert.deepEqual(JSON.parse(data.get(authKeyFor(active.connection.id))!), cookieAuth);
  const index = indexOf(data);
  assert.equal(index.activeConnectionId, active.connection.id);
  assert.equal(index.connections.length, 1);
  assert(!data.get(CONNECTIONS_KEY)!.includes('secret-cookie'), 'metadata index never contains secrets');
  assert(!data.get(CONNECTIONS_KEY)!.includes('cookies'));

  // Idempotent: repeated reads do not duplicate the connection or write another auth key.
  const again = await store.loadActiveConnection();
  assert.equal(again?.connection.id, active.connection.id);
  assert.equal((await store.loadConnections()).connections.length, 1);
  assert.equal([...data.keys()].filter(k => k.startsWith('hermate.auth.v2.')).length, 1);

  // Expired credentials still migrate their owner/scope (here: cookie with empty jar).
  const expired = memoryStore();
  const expiredAuth: StoredAuth = { ...cookieAuth, cookies: {} };
  expired.data.set(LEGACY_AUTH_KEY, JSON.stringify(expiredAuth));
  const expiredActive = await expired.store.loadActiveConnection();
  assert.equal(expiredActive?.auth?.mode, 'cookie');
  assert.deepEqual(expiredActive?.auth?.mode === 'cookie' ? expiredActive.auth.cookies : null, {});
  assert.equal(expiredActive?.connection.scope, scopeOf(expiredAuth));

  // Native bearer migration keeps issuer/subject scope and expired (empty-token) owner.
  const bearer = memoryStore();
  bearer.data.set(LEGACY_AUTH_KEY, JSON.stringify(bearerAuth));
  const bearerActive = await bearer.store.loadActiveConnection();
  assert.deepEqual(bearerActive?.auth, bearerAuth);
  assert.equal(bearerActive?.connection.scope, authScope(bearerAuth));
  const expiredBearer = memoryStore();
  const emptyBearer: StoredAuth = { ...bearerAuth, accessToken: '', refreshToken: '', expiresAt: 0 };
  expiredBearer.data.set(LEGACY_AUTH_KEY, JSON.stringify(emptyBearer));
  assert.deepEqual((await expiredBearer.store.loadActiveConnection())?.auth, emptyBearer);
}

// ---------------------------------------------------------------- migration failures: auth write / index write / delete legacy
{
  // Per-ID auth write fails: nothing partial, legacy remains; retry reuses the same ID.
  const a = memoryStore();
  a.data.set(LEGACY_AUTH_KEY, JSON.stringify(cookieAuth));
  a.fail.setPrefix = 'hermate.auth.v2.';
  await assert.rejects(a.store.loadConnections(), /set failed/);
  assert(a.data.has(LEGACY_AUTH_KEY));
  assert(!a.data.has(CONNECTIONS_KEY));
  assert.equal([...a.data.keys()].filter(k => k.startsWith('hermate.auth.v2.')).length, 0);
  a.fail.setPrefix = '';
  const migrated = await a.store.loadActiveConnection();
  assert(migrated);
  assert(!a.data.has(LEGACY_AUTH_KEY));
  assert.equal((await a.store.loadConnections()).connections.length, 1);
  assert.equal([...a.data.keys()].filter(k => k.startsWith('hermate.auth.v2.')).length, 1);

  // Index write fails after the auth write: legacy remains authoritative; retry succeeds idempotently.
  const b = memoryStore();
  b.data.set(LEGACY_AUTH_KEY, JSON.stringify(bearerAuth));
  b.fail.set.add(CONNECTIONS_KEY);
  await assert.rejects(b.store.loadConnections(), /set failed/);
  assert(b.data.has(LEGACY_AUTH_KEY));
  assert(!b.data.has(CONNECTIONS_KEY));
  assert.equal([...b.data.keys()].filter(k => k.startsWith('hermate.auth.v2.')).length, 1);
  b.fail.set.clear();
  const retried = await b.store.loadActiveConnection();
  assert.equal(retried?.connection.kind, 'hermes');
  assert.deepEqual(retried?.auth, bearerAuth);
  assert.equal([...b.data.keys()].filter(k => k.startsWith('hermate.auth.v2.')).length, 1);
  assert(!b.data.has(LEGACY_AUTH_KEY));

  // Legacy delete fails: migration still succeeds. Deleting the connection must not let the stale legacy key resurrect it.
  const c = memoryStore();
  c.data.set(LEGACY_AUTH_KEY, JSON.stringify(cookieAuth));
  c.fail.del.add(LEGACY_AUTH_KEY);
  const first = await c.store.loadActiveConnection();
  assert(first);
  assert(c.data.has(LEGACY_AUTH_KEY));
  const removed = await c.store.removeConnection(first.connection.id);
  assert.equal(removed?.id, first.connection.id);
  assert.deepEqual(indexOf(c.data).connections, []);
  // A fresh store instance ignores (and cleans) the stale legacy key once the index exists; no resurrection.
  c.fail.del.clear();
  const fresh = createAuthStore(c.secure);
  assert.equal(await fresh.loadActiveConnection(), null);
  assert.deepEqual((await fresh.loadConnections()).connections, []);
  assert(!c.data.has(LEGACY_AUTH_KEY));
  assert.deepEqual(indexOf(c.data).connections, []);
}

// ---------------------------------------------------------------- multi-server upsert, dedup via scope, isolation, update/remove
{
  const { data, fail, store } = memoryStore();
  const a = await store.upsertConnection({ origin, username: 'alice', scope: authScope(cookieAuth) }, { auth: cookieAuth, active: true });
  const b = await store.upsertConnection({ origin, username: 'alice', scope: authScope(scopedAuth) }, { auth: scopedAuth });
  assert(a.created && b.created);
  assert.notEqual(a.connection.id, b.connection.id, 'different password providers get different scopes');
  assert.equal((await store.loadConnections()).connections.length, 2);
  assert.deepEqual((await store.loadConnections()).connections.map(c => c.scope).sort(), [authScope(cookieAuth), authScope(scopedAuth)].sort());

  // Dedup by scope: re-login updates the same connection ID and keeps its name/lastConnectedAt unless changed.
  await store.updateConnection(a.connection.id, { name: 'My Hermes', lastConnectedAt: 1234, kind: 'hermes' });
  const updatedAuth: StoredAuth = { ...cookieAuth, cookies: { sid: 'rotated-cookie' } };
  const again = await store.upsertConnection({ origin, username: 'alice', scope: authScope(cookieAuth), lastConnectedAt: 5678 },
    { auth: updatedAuth, active: true });
  assert.equal(again.created, false);
  assert.equal(again.connection.id, a.connection.id);
  assert.equal(again.connection.name, 'My Hermes');
  assert.equal(again.connection.lastConnectedAt, 5678);
  assert.equal((await store.loadConnections()).connections.length, 2);
  assert.deepEqual(await store.loadAuth(a.connection.id), updatedAuth);
  assert.deepEqual(await store.loadAuth(b.connection.id), scopedAuth);
  assert.equal(indexOf(data).activeConnectionId, a.connection.id);

  // Mismatched auth/scope must never be written under another connection.
  await assert.rejects(store.upsertConnection({ origin, username: 'alice', scope: authScope(cookieAuth) },
    { auth: scopedAuth, active: true }), /Auth does not match/);
  assert.equal(await store.saveAuth(b.connection.id, updatedAuth), false);
  assert.deepEqual(await store.loadAuth(b.connection.id), scopedAuth);

  // Tampered/mismatched auth record is not loaded for the connection.
  data.set(authKeyFor(b.connection.id), JSON.stringify(cookieAuth));
  assert.equal(await store.loadAuth(b.connection.id), null);
  data.set(authKeyFor(b.connection.id), JSON.stringify(scopedAuth));
  assert.deepEqual(await store.loadAuth(b.connection.id), scopedAuth);

  // Metadata update failure preserves every existing record.
  fail.set.add(CONNECTIONS_KEY);
  await assert.rejects(store.updateConnection(b.connection.id, { kind: 'nanohermes' }), /set failed/);
  fail.set.clear();
  assert.equal((await store.loadConnections()).connections.find(c => c.id === b.connection.id)?.kind, 'hermes');
  assert.deepEqual(await store.loadAuth(a.connection.id), updatedAuth);
  assert.deepEqual(await store.loadAuth(b.connection.id), scopedAuth);

  // Remove inactive: index first then auth; other connections remain.
  const removedB = await store.removeConnection(b.connection.id);
  assert.equal(removedB?.id, b.connection.id);
  assert.equal(data.has(authKeyFor(b.connection.id)), false);
  assert.equal((await store.loadConnections()).connections.length, 1);
  assert.equal(indexOf(data).activeConnectionId, a.connection.id);
  assert.deepEqual(await store.loadAuth(a.connection.id), updatedAuth);

  // Index write failure on removal leaves both connection metadata and auth intact.
  const c = await store.upsertConnection({ origin: otherOrigin, username: 'bob', scope: scopeOf({ origin: otherOrigin, username: 'bob' }) },
    { auth: { ...cookieAuth, origin: otherOrigin, username: 'bob' }, active: false });
  fail.set.add(CONNECTIONS_KEY);
  await assert.rejects(store.removeConnection(c.connection.id), /set failed/);
  fail.set.clear();
  assert((await store.loadConnections()).connections.some(x => x.id === c.connection.id));
  assert.notEqual(await store.loadAuth(c.connection.id), null);

  // Auth cleanup failure after authoritative removal must not resurrect the server.
  fail.del.add(authKeyFor(c.connection.id));
  assert.equal((await store.removeConnection(c.connection.id))?.id, c.connection.id);
  fail.del.clear();
  const fresh = createAuthStore({ ...data, getItemAsync: async k => data.get(k) ?? null, setItemAsync: async (k, v) => { data.set(k, v); }, deleteItemAsync: async k => { data.delete(k); } } as SecureStoreLike);
  assert(!(await fresh.loadConnections()).connections.some(x => x.id === c.connection.id));
  assert.deepEqual(await fresh.loadAuth(a.connection.id), updatedAuth);
  assert.equal((await fresh.loadConnections()).activeConnectionId, a.connection.id);

  // Active selection: null detach preserves records/auth; activate restores.
  assert.equal(await store.activateConnection(null), null);
  assert.equal(indexOf(data).activeConnectionId, null);
  assert.equal((await store.loadConnections()).connections.length, 1);
  assert.deepEqual(await store.loadAuth(a.connection.id), updatedAuth);
  const activated = await store.activateConnection(a.connection.id);
  assert.equal(activated?.connection.id, a.connection.id);
  assert.deepEqual(activated?.auth, updatedAuth);
  assert.equal((await store.loadActiveConnection())?.connection.id, a.connection.id);
  assert.equal(await store.activateConnection('missing-id'), null);
  assert.equal(indexOf(data).activeConnectionId, a.connection.id);
}

// ---------------------------------------------------------------- validation / tampering / corruption
{
  const { data, store } = memoryStore();
  const good = await store.upsertConnection({ origin, username: 'alice', scope: authScope(cookieAuth) }, { auth: cookieAuth, active: true });
  const raw = indexOf(data);
  raw.connections.push(
    { ...raw.connections[0], id: 'bad-origin', origin: 'https://gw.example.test/path' },
    { ...raw.connections[0], id: 'bad-kind', kind: 'other' },
    { ...raw.connections[0], id: 'other-scope', scope: scopeOf({ origin: otherOrigin, username: 'alice' }) },
    { ...raw.connections[0], id: 'missing-name', name: '' },
    { ...raw.connections[0], id: raw.connections[0].id }, // duplicate ID
    { ...raw.connections[0], id: 'dup-scope' }, // duplicate scope
    { ...raw.connections[0], id: 'good-extra', scope: scopeOf({ origin: otherOrigin, username: 'x' }), origin: otherOrigin,
      username: 'x', name: 'Other', kind: 'nanohermes', lastConnectedAt: 'nope', cookies: { sid: 'tampered-secret' } },
  );
  data.set(CONNECTIONS_KEY, JSON.stringify(raw));
  const parsed = parseConnectionIndex(data.get(CONNECTIONS_KEY));
  assert(parsed);
  assert.deepEqual(parsed.connections.map(c => c.id), [good.connection.id, 'good-extra']);
  assert.equal(parsed.activeConnectionId, good.connection.id);
  assert.equal(parsed.connections[1].lastConnectedAt, null);
  assert(!JSON.stringify(parsed).includes('tampered-secret'));
  const serialized = serializeConnectionIndex(parsed);
  assert(!serialized.includes('cookies') && !serialized.includes('tampered-secret'));

  // Corrupt index must not fall back to a leftover legacy record (no resurrection) or crash reads.
  data.set(CONNECTIONS_KEY, '{not json');
  data.set(LEGACY_AUTH_KEY, JSON.stringify(cookieAuth));
  assert.deepEqual((await store.loadConnections()).connections, []);
  assert.equal(await store.loadActiveConnection(), null);
  assert.equal(await store.loadAuth(good.connection.id), null);
  assert(!data.has(LEGACY_AUTH_KEY), 'corrupt authoritative index never re-imports legacy auth and cleans the stale key');
  assert.deepEqual((await store.loadConnections()).connections, []);
}

assert.equal(parseStoredAuth(JSON.stringify(cookieAuth))?.username, 'alice');
console.log('multi-connection storage: migration, dedup, isolation, tamper and failure tests passed');
