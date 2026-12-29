// bun poc/test-multi-backend-client.ts — multi-server switching, auth isolation, capabilities and races over fake gateways.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { scopeOf } from '../src/storage/account-scope';
import {
  authKeyFor, authScope, CONNECTIONS_KEY, LEGACY_AUTH_KEY, parseConnectionIndex, parseStoredAuth, type StoredAuth,
} from '../src/storage/auth-record';

const secureData = new Map<string, string>();
let failSecureSet: ((key: string, value: string) => boolean) | undefined;
let failSecureDelete: ((key: string) => boolean) | undefined;
mock.module('expo-secure-store', () => ({
  async getItemAsync(key: string) { return secureData.get(key) ?? null; },
  async setItemAsync(key: string, value: string) {
    if (failSecureSet?.(key, value)) throw Error('secure set failed');
    secureData.set(key, value);
  },
  async deleteItemAsync(key: string) {
    if (failSecureDelete?.(key)) throw Error('secure delete failed');
    secureData.delete(key);
  },
}));
const { authStore } = await import('../src/storage/auth-store');
const {
  HermesClient, backendKindFrom, hasCapability, isNanoHermes, normalizeOrigin,
} = await import('../src/hermes/transport/client');

const pause = () => {
  let started!: () => void, release!: () => void;
  const startedP = new Promise<void>(r => { started = r; });
  const wait = new Promise<void>(r => { release = r; });
  return { started: startedP, markStarted: started, wait, release };
};
type Hold = ReturnType<typeof pause>;

interface GatewayOptions {
  backend?: 'nanohermes';
  capabilities?: string[];
  password?: string;
  bearer?: { access: string; refresh: string };
}
function makeGateway(name: string, options: GatewayOptions = {}) {
  const state = {
    name,
    backend: options.backend,
    capabilities: options.capabilities ?? [],
    password: options.password ?? 'pw',
    logouts: 0,
    logoutCookies: [] as string[],
    tickets: 0,
    rotateSeq: 0,
    rotateHold: undefined as Hold | undefined,
    runtimeHold: undefined as { hold: Hold; used: boolean } | undefined,
    refreshHold: undefined as Hold | undefined,
    refreshCalls: 0,
    bearer: options.bearer ? {
      access: options.bearer.access, refresh: options.bearer.refresh,
      requireRefresh: false, rotateSeq: 0,
    } : undefined,
  };
  const gateway = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(req, server) {
      const url = new URL(req.url);
      const path = url.pathname + url.search;
      if (path === '/api/status') {
        return Response.json({
          version: '1.2', auth_required: true, auth_providers: ['basic'], auth_flows: ['password'],
          ...(state.backend ? { backend: state.backend } : {}),
        });
      }
      if (path === '/api/auth/providers') return Response.json({ providers: [{ name: 'basic', supports_password: true }] });
      if (path === '/auth/password-login') {
        const body = await req.json() as { username?: string; password?: string };
        if (!body.username || body.password !== state.password) return Response.json({ detail: 'bad credentials' }, { status: 401 });
        return Response.json({}, { headers: { 'set-cookie': `sid=${name}-${body.username}; HttpOnly` } });
      }
      if (path === '/auth/native/refresh') {
        const body = await req.json() as { refresh_token?: string; provider?: string };
        if (!state.bearer || body.refresh_token !== state.bearer.refresh) return Response.json({ error: 'invalid' }, { status: 401 });
        state.refreshCalls++;
        if (state.refreshHold) {
          const hold = state.refreshHold;
          state.refreshHold = undefined;
          hold.markStarted();
          await hold.wait;
        }
        state.bearer.rotateSeq++;
        state.bearer.access = `access-${name}-${state.bearer.rotateSeq}`;
        state.bearer.refresh = `refresh-${name}-${state.bearer.rotateSeq}`;
        state.bearer.requireRefresh = false;
        return Response.json({
          access_token: state.bearer.access, refresh_token: state.bearer.refresh,
          expires_at: Date.now() / 1000 + 3600, provider: 'nous', user_id: 'u1', token_type: 'Bearer',
        });
      }
      if (path === '/api/auth/ws-ticket') {
        assert.equal(req.method, 'POST');
        if (state.bearer) {
          if (req.headers.get('authorization') !== `Bearer ${state.bearer.access}`) return new Response(null, { status: 401 });
        } else if (!req.headers.get('cookie')) return new Response(null, { status: 401 });
        state.tickets++;
        return Response.json({ ticket: `${name}-ticket-${state.tickets}` });
      }
      if (path === '/api/ws') {
        const protocols = req.headers.get('sec-websocket-protocol')?.split(/,\s*/);
        if (protocols?.[0] === 'hermes-gateway-v1' && protocols?.[1]?.startsWith('hermes-gateway-ticket.')) {
          if (server.upgrade(req, { headers: { 'Sec-WebSocket-Protocol': 'hermes-gateway-v1' } })) return;
        }
        return new Response(null, { status: 403 });
      }
      if (path === '/api/data') {
        if (state.bearer) {
          const authorization = req.headers.get('authorization') ?? '';
          if (state.bearer.requireRefresh || authorization !== `Bearer ${state.bearer.access}`) {
            return new Response(null, { status: 401 });
          }
          return Response.json({ ok: true, server: name, authorization });
        }
        return Response.json({ ok: true, server: name, cookie: req.headers.get('cookie') });
      }
      if (path === '/api/rotate') {
        if (state.rotateHold) {
          const hold = state.rotateHold;
          state.rotateHold = undefined;
          hold.markStarted();
          await hold.wait;
        }
        state.rotateSeq++;
        return Response.json({ ok: true }, { headers: { 'set-cookie': `sid=late-${name}-${state.rotateSeq}` } });
      }
      if (path === '/auth/logout') {
        state.logouts++;
        state.logoutCookies.push(req.headers.get('cookie') ?? '');
        return new Response(null, { status: 303, headers: { location: '/login' } });
      }
      return new Response(null, { status: 404 });
    },
    websocket: {
      async message(ws, frame) {
        const { id, method } = JSON.parse(String(frame));
        if (method === 'runtime.describe') {
          if (state.runtimeHold && !state.runtimeHold.used) {
            state.runtimeHold.used = true;
            state.runtimeHold.hold.markStarted();
            await state.runtimeHold.hold.wait;
          }
          ws.send(JSON.stringify({ jsonrpc: '2.0', id, result: { profile_id: '/profiles/default', capabilities: state.capabilities } }));
          return;
        }
        if (method === 'profiles.list') {
          ws.send(JSON.stringify({ jsonrpc: '2.0', id, result: { profiles: [{ name: 'default' }] } }));
          return;
        }
        ws.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'unknown' } }));
      },
    },
  });
  return { state, origin: `http://127.0.0.1:${gateway.port}`, stop: () => gateway.stop(true) };
}

async function until(test: () => boolean, label = 'condition') {
  const end = Date.now() + 2000;
  while (!test()) {
    assert(Date.now() < end, `timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 4));
  }
}
const indexOf = () => parseConnectionIndex(secureData.get(CONNECTIONS_KEY) ?? null)!;
const authKeyOf = (id: string) => authKeyFor(id);
const storedAuth = (id: string) => parseStoredAuth(secureData.get(authKeyOf(id)) ?? null);

const gwA = makeGateway('a', { capabilities: ['hermes'] });
const gwB = makeGateway('b', { backend: 'nanohermes', capabilities: ['nanohermes-v1', 'nanohermes.kanban'] });
const gwC = makeGateway('c', { capabilities: ['nanohermes.notes'] });
const gwD = makeGateway('d', { backend: 'nanohermes', capabilities: [] });

try {
  // ---------------------------------------------------------------- list, detach, failed login, switch, dedup, delete/signOut
  const hooks = {
    scopes: [] as (string | null)[],
    removed: [] as (string | null)[],
    signouts: [] as (string | null)[],
  };
  const client = new HermesClient({
    storage: authStore, reconnectDelaysMs: [20, 20],
    onAccountScopeChange: scope => { hooks.scopes.push(scope); },
    onConnectionRemoved: scope => { hooks.removed.push(scope); },
    onSignOut: scope => { hooks.signouts.push(scope ?? null); },
  });
  const snap = () => client.getSnapshot();
  assert.equal(normalizeOrigin(' https://gw.example.test:8444 '), 'https://gw.example.test:8444');
  assert.equal(backendKindFrom({ backend: 'nanohermes' }), 'nanohermes');
  assert.equal(backendKindFrom({ capabilities: ['x', 'nanohermes.v1'] }), 'nanohermes');
  assert.equal(backendKindFrom({ capabilities: ['hermes'] }), null);

  await client.signIn(gwA.origin, 'alice', 'pw');
  assert.equal(snap().state, 'connected');
  assert.equal(snap().kind, 'hermes');
  assert.equal(isNanoHermes(snap()), false);
  assert.equal(hasCapability(snap(), 'nanohermes.kanban'), false);
  const scopeA = scopeOf(snap());
  assert(scopeA && scopeA === authScope(storedAuth(indexOf().activeConnectionId!)!));
  const aId = snap().connectionId!;
  const aAuthBefore = storedAuth(aId);
  let list = await client.listConnections();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, aId);
  assert.equal(list[0].active, true);
  assert.equal(list[0].name, `127.0.0.1:${new URL(gwA.origin).port}`);
  assert.equal(list[0].scope, scopeA);
  assert.equal(list[0].kind, 'hermes');
  assert(list[0].lastConnectedAt && list[0].lastConnectedAt > 0);
  assert.equal(hooks.scopes.at(-1), scopeA);
  assert(!secureData.get(CONNECTIONS_KEY)!.includes('sid='));
  assert(!secureData.get(CONNECTIONS_KEY)!.includes('pw'));
  assert(storedAuth(aId)?.mode === 'cookie' && storedAuth(aId)!.cookies.sid === 'a-alice');

  // Add another server: detach is non-destructive and does not log out or purge A.
  await client.beginAddConnection();
  assert.equal(snap().state, 'signed_out');
  assert.equal(snap().connectionId, null);
  assert.equal(hooks.scopes.at(-1), null);
  list = await client.listConnections();
  assert.equal(list.length, 1);
  assert.equal(list[0].active, false);
  assert.deepEqual(storedAuth(aId), aAuthBefore);
  assert.equal(gwA.state.logouts, 0);

  // Failed login to B leaves A saved and active selection null.
  await assert.rejects(client.signIn(gwB.origin, 'bob', 'wrong'), { message: 'auth' });
  assert.equal(snap().state, 'signed_out');
  assert.equal(snap().error, 'auth');
  list = await client.listConnections();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, aId);
  assert.equal(list[0].active, false);
  assert.deepEqual(storedAuth(aId), aAuthBefore);
  assert.equal(hooks.removed.length, 0);

  // Add B (nanoHermes identified from both status and runtime capabilities).
  await client.signIn(gwB.origin, 'bob', 'pw');
  assert.equal(snap().state, 'connected');
  assert.equal(snap().kind, 'nanohermes');
  assert.equal(isNanoHermes(snap()), true);
  assert.equal(hasCapability(snap(), 'nanohermes-v1'), true);
  assert.equal(hasCapability(snap(), 'nanohermes.kanban'), true);
  assert.equal(hasCapability(snap(), 'hermes.kanban'), false);
  const bId = snap().connectionId!;
  assert.notEqual(bId, aId);
  const scopeB = scopeOf(snap())!;
  assert.notEqual(scopeB, scopeA);
  list = await client.listConnections();
  assert.equal(list.length, 2);
  assert.equal(list.find(c => c.id === bId)?.active, true);
  assert.equal(list.find(c => c.id === aId)?.active, false);
  assert.equal(list.find(c => c.id === bId)?.kind, 'nanohermes');
  assert.deepEqual(storedAuth(aId), aAuthBefore);
  const bAuthBefore = storedAuth(bId);
  assert(bAuthBefore?.mode === 'cookie' && bAuthBefore.cookies.sid === 'b-bob');
  assert(indexOf().connections.find(c => c.id === bId)?.kind === 'nanohermes');
  assert.equal(gwA.state.logouts, 0);

  // Switch to A: no logout/purge, B auth intact, snapshot/kind restored from saved metadata.
  assert.equal(await client.switchConnection(aId), true);
  assert.equal(snap().state, 'connected');
  assert.equal(snap().origin, gwA.origin);
  assert.equal(snap().connectionId, aId);
  assert.equal(snap().kind, 'hermes');
  assert.equal(snap().capabilities.includes('hermes'), true);
  assert.equal(hooks.scopes.at(-1), scopeA);
  assert.deepEqual(storedAuth(bId), bAuthBefore);
  assert.equal(gwB.state.logouts, 0);
  assert.equal(indexOf().activeConnectionId, aId);

  // Re-login the same scope dedups instead of adding a third server.
  await client.beginAddConnection();
  await client.signIn(gwA.origin, 'alice', 'pw');
  list = await client.listConnections();
  assert.equal(list.length, 2);
  assert.equal(snap().connectionId, aId);
  assert.equal(list.find(c => c.id === aId)?.active, true);

  // A failed direct login while B is the active saved server still preserves both records.
  assert.equal(await client.switchConnection(bId), true);
  const aAuthBeforeFail = storedAuth(aId);
  await assert.rejects(client.signIn(gwA.origin, 'alice', 'wrong'), { message: 'auth' });
  assert.equal(snap().state, 'signed_out');
  list = await client.listConnections();
  assert.equal(list.length, 2);
  assert.equal(list.find(c => c.id === bId)?.active, true);
  assert.deepEqual(storedAuth(aId), aAuthBeforeFail);
  assert.deepEqual(storedAuth(bId), bAuthBefore);
  await client.switchConnection(bId);

  // Sign out active B: removes only B, keeps A and marks A inactive; B is logged out on its gateway.
  await client.signOut();
  assert.equal(snap().state, 'signed_out');
  assert.equal(snap().connectionId, null);
  assert.equal(gwB.state.logouts, 1);
  assert.equal(gwA.state.logouts, 0);
  assert.equal(storedAuth(bId), null);
  list = await client.listConnections();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, aId);
  assert.equal(list[0].active, false);
  assert.deepEqual(storedAuth(aId), aAuthBefore);
  assert.equal(hooks.removed.at(-1), scopeB);
  assert.equal(hooks.signouts.at(-1), scopeB);
  assert.equal(hooks.scopes.at(-1), null);

  // Switch back to the remaining saved A without re-authenticating.
  assert.equal(await client.switchConnection(aId), true);
  assert.equal(snap().state, 'connected');
  assert.equal(snap().origin, gwA.origin);
  assert.equal(gwA.state.logouts, 0);

  // Re-add B, then delete the inactive one by ID (no logout of active A, exact scope hook).
  await client.beginAddConnection();
  await client.signIn(gwB.origin, 'bob', 'pw');
  const bNewId = snap().connectionId!;
  assert.notEqual(bNewId, bId);
  assert.equal(await client.switchConnection(aId), true);
  assert.equal(await client.deleteConnection(bNewId), true);
  assert.equal(gwB.state.logouts, 1, 'deleting an inactive server does not call its logout endpoint');
  assert.equal(storedAuth(bNewId), null);
  assert.equal(hooks.removed.at(-1), scopeB);
  assert.equal(snap().state, 'connected');
  assert.equal(snap().connectionId, aId);
  list = await client.listConnections();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, aId);
  assert.equal(await client.deleteConnection('missing'), false);

  // Deleting the active connection runs the normal sign-out lifecycle.
  assert.equal(await client.deleteConnection(aId), true);
  assert.equal(snap().state, 'signed_out');
  assert.equal(gwA.state.logouts, 1);
  assert.equal(storedAuth(aId), null);
  assert.equal(hooks.removed.at(-1), scopeA);
  assert.deepEqual((await client.listConnections()), []);
  assert.deepEqual(indexOf().connections, []);
  client.dispose();
  secureData.clear();

  // ---------------------------------------------------------------- runtime/status detection, offline/expired restore, race
  const discovered = new HermesClient({ storage: authStore, reconnectDelaysMs: [] });
  const dSnap = () => discovered.getSnapshot();
  await discovered.signIn(gwC.origin, 'carol', 'pw');
  assert.equal(dSnap().kind, 'nanohermes', 'runtime capabilities alone identify nanoHermes');
  assert.deepEqual(dSnap().capabilities, ['nanohermes.notes']);
  assert.equal(hasCapability(dSnap(), 'nanohermes.notes'), true);
  const cId = dSnap().connectionId!;
  assert.equal(indexOf().connections.find(c => c.id === cId)?.kind, 'nanohermes');

  await discovered.beginAddConnection();
  await discovered.signIn(gwD.origin, 'dave', 'pw');
  assert.equal(dSnap().kind, 'nanohermes', 'status backend alone identifies nanoHermes');
  assert.deepEqual(dSnap().capabilities, []);
  assert.equal(indexOf().connections.find(c => c.id === dSnap().connectionId)?.kind, 'nanohermes');

  // Legacy Hermes behavior stays hermes.
  await discovered.beginAddConnection();
  await discovered.signIn(gwA.origin, 'alice', 'pw');
  assert.equal(dSnap().kind, 'hermes');

  // Saved nanoHermes kind survives a fresh restore even when offline; lastConnectedAt is restored too.
  const cLast = indexOf().connections.find(c => c.id === cId)!.lastConnectedAt;
  assert(cLast && cLast > 0);
  gwC.stop();
  await authStore.activateConnection(cId);
  const offlineScopes: (string | null)[] = [];
  const offlineHooks = new HermesClient({
    storage: authStore, reconnectDelaysMs: [],
    onAccountScopeChange: scope => offlineScopes.push(scope),
  });
  assert.equal(await offlineHooks.restoreSession(), true);
  await until(() => offlineHooks.getSnapshot().state === 'offline');
  assert.equal(offlineHooks.getSnapshot().kind, 'nanohermes');
  assert.equal(offlineHooks.getSnapshot().connectionId, cId);
  assert.equal(offlineHooks.getSnapshot().origin, gwC.origin);
  assert.equal(offlineHooks.getSnapshot().lastConnectedAt, cLast);
  assert.equal(offlineScopes.at(-1), scopeOf(offlineHooks.getSnapshot()));
  assert.deepEqual(offlineHooks.getSnapshot().capabilities, []);
  offlineHooks.dispose();

  // Expired saved record still exposes its owner/kind without any network call.
  const expiredAuth: StoredAuth = { origin: gwB.origin, username: 'erin', mode: 'cookie', cookies: {} };
  const expiredSaved = await authStore.upsertConnection({
    origin: expiredAuth.origin, username: expiredAuth.username, scope: authScope(expiredAuth), kind: 'nanohermes',
  }, { auth: expiredAuth, active: true });
  const expiredScopes: (string | null)[] = [];
  const expiredHooked = new HermesClient({
    storage: authStore, reconnectDelaysMs: [],
    onAccountScopeChange: scope => expiredScopes.push(scope),
  });
  assert.equal(await expiredHooked.restoreSession(), true);
  assert.equal(expiredHooked.getSnapshot().state, 'auth_expired');
  assert.equal(expiredHooked.getSnapshot().kind, 'nanohermes');
  assert.equal(expiredHooked.getSnapshot().origin, gwB.origin);
  assert.equal(expiredHooked.getSnapshot().username, 'erin');
  assert.equal(expiredHooked.getSnapshot().lastConnectedAt, null);
  assert.equal(expiredScopes.at(-1), expiredSaved.connection.scope);
  assert.equal(expiredHooked.getSnapshot().error, null);
  expiredHooked.dispose();

  // Race: a late runtime.describe from the old connection must not overwrite the newly switched one.
  secureData.clear();
  const raceClient = new HermesClient({ storage: authStore, reconnectDelaysMs: [20, 20] });
  await raceClient.signIn(gwA.origin, 'alice', 'pw');
  const aliceId = raceClient.getSnapshot().connectionId!;
  await raceClient.beginAddConnection();
  // Seed a second saved connection on the same origin without connecting it yet.
  const bobAuth: StoredAuth = { origin: gwA.origin, username: 'bob', mode: 'cookie', cookies: { sid: 'a-bob' } };
  const bobSaved = await authStore.upsertConnection({ origin: bobAuth.origin, username: bobAuth.username, scope: authScope(bobAuth) },
    { auth: bobAuth, active: true });
  const runtimeRace = pause();
  gwA.state.runtimeHold = { hold: runtimeRace, used: false };
  const slowSwitch = raceClient.switchConnection(bobSaved.connection.id);
  await runtimeRace.started;
  const fastSwitch = raceClient.switchConnection(aliceId);
  await fastSwitch;
  assert.equal(raceClient.getSnapshot().connectionId, aliceId);
  assert.equal(raceClient.getSnapshot().kind, 'hermes');
  runtimeRace.release();
  await slowSwitch;
  assert.equal(raceClient.getSnapshot().connectionId, aliceId, 'the late dial must not steal the active connection');
  assert.equal(raceClient.getSnapshot().kind, 'hermes');
  assert.deepEqual(raceClient.getSnapshot().capabilities, ['hermes']);
  assert.equal(indexOf().connections.find(c => c.id === bobSaved.connection.id)?.kind, 'hermes');
  raceClient.dispose();
  secureData.clear();

  // ---------------------------------------------------------------- late cookie rotation + storage errors during switch/rotation
  const aLogoutsBefore = gwA.state.logouts, bLogoutsBefore = gwB.state.logouts;
  const rotClient = new HermesClient({ storage: authStore, reconnectDelaysMs: [20, 20] });
  await rotClient.signIn(gwA.origin, 'alice', 'pw');
  const rotAId = rotClient.getSnapshot().connectionId!;
  await rotClient.beginAddConnection();
  await rotClient.signIn(gwB.origin, 'bob', 'pw');
  const rotBId = rotClient.getSnapshot().connectionId!;
  const rotBAuth = storedAuth(rotBId)!;
  assert.equal(await rotClient.switchConnection(rotAId), true);
  const rotAAuth = storedAuth(rotAId)!;
  const rotateHold = pause();
  gwA.state.rotateHold = rotateHold;
  const lateRotate = rotClient.requestJson('/api/rotate').catch(e => e as Error);
  await rotateHold.started;
  assert.equal(await rotClient.switchConnection(rotBId), true);
  rotateHold.release();
  const rotateResult = await lateRotate;
  assert(rotateResult instanceof Error, 'the superseded request is cancelled');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(rotClient.getSnapshot().connectionId, rotBId);
  assert.equal(rotClient.getSnapshot().origin, gwB.origin);
  assert.deepEqual(storedAuth(rotBId), rotBAuth, 'late cookie rotation from A must not touch B auth');
  assert.deepEqual(storedAuth(rotAId), rotAAuth, 'the old session cookie callback is ignored after switch');
  assert.equal(indexOf().activeConnectionId, rotBId);

  // Cookie storage failure during rotation preserves B and A metadata (never wipes another record).
  assert.equal(await rotClient.switchConnection(rotAId), true);
  failSecureSet = key => key === authKeyOf(rotAId);
  await rotClient.requestJson('/api/rotate');
  await until(() => rotClient.getSnapshot().error === 'Cookie storage failed');
  failSecureSet = undefined;
  assert.deepEqual(storedAuth(rotBId), rotBAuth);
  assert.deepEqual(storedAuth(rotAId), rotAAuth);
  assert.equal(indexOf().connections.length, 2);
  assert.equal(indexOf().activeConnectionId, rotAId);

  // Storage failure while activating another connection: no account mix, no logout/purge, records intact.
  failSecureSet = key => key === CONNECTIONS_KEY;
  await assert.rejects(rotClient.switchConnection(rotBId), /secure set failed/);
  failSecureSet = undefined;
  assert.equal(rotClient.getSnapshot().state, 'connected');
  assert.equal(rotClient.getSnapshot().connectionId, rotAId);
  assert.equal(indexOf().activeConnectionId, rotAId);
  assert.deepEqual(storedAuth(rotAId), rotAAuth);
  assert.deepEqual(storedAuth(rotBId), rotBAuth);
  assert.equal(gwA.state.logouts, aLogoutsBefore);
  assert.equal(gwB.state.logouts, bLogoutsBefore);
  assert.equal(await rotClient.restoreSession(), true);
  assert.equal(rotClient.getSnapshot().state, 'connected');
  assert.equal(rotClient.getSnapshot().connectionId, rotAId);
  rotClient.dispose();
  secureData.clear();

  // ---------------------------------------------------------------- late bearer rotation + storage failure
  const gwBearer = makeGateway('nbe', { capabilities: ['nanohermes-v1'], bearer: { access: 'access-old', refresh: 'refresh-old' } });
  const gwCookie = makeGateway('nck');
  try {
    const bearerAuth: StoredAuth = {
      origin: gwBearer.origin, username: 'Alice', mode: 'native-bearer', provider: 'nous', issuer: 'provider:nous',
      subject: 'u1', accessToken: 'access-old', refreshToken: 'refresh-old', expiresAt: Date.now() / 1000 + 3600,
    };
    const bearerConn = await authStore.upsertConnection({
      origin: bearerAuth.origin, username: bearerAuth.username, scope: authScope(bearerAuth), kind: 'nanohermes',
    }, { auth: bearerAuth, active: true });
    const cookieAuth: StoredAuth = { origin: gwCookie.origin, username: 'bob', mode: 'cookie', cookies: { sid: 'nck-bob' } };
    const cookieConn = await authStore.upsertConnection({
      origin: cookieAuth.origin, username: cookieAuth.username, scope: authScope(cookieAuth),
    }, { auth: cookieAuth });
    const bearerClient = new HermesClient({ storage: authStore, reconnectDelaysMs: [20, 20] });
    assert.equal(await bearerClient.restoreSession(), true);
    assert.equal(bearerClient.getSnapshot().state, 'connected');
    assert.equal(bearerClient.getSnapshot().authMode, 'native-bearer');
    assert.equal(bearerClient.getSnapshot().connectionId, bearerConn.connection.id);

    // Late refresh after switching to the cookie server writes only the old bearer connection, never B.
    gwBearer.state.bearer!.requireRefresh = true;
    const refreshHold = pause();
    gwBearer.state.refreshHold = refreshHold;
    const refreshRequest = bearerClient.requestJson('/api/data').catch(e => e as Error);
    await refreshHold.started;
    assert.equal(await bearerClient.switchConnection(cookieConn.connection.id), true);
    assert.equal(bearerClient.getSnapshot().connectionId, cookieConn.connection.id);
    // A→B→A must not reload A until its original rotation and SecureStore write have settled.
    const switchingBack = bearerClient.switchConnection(bearerConn.connection.id);
    await Bun.sleep(10);
    assert.equal(indexOf().activeConnectionId, cookieConn.connection.id);
    refreshHold.release();
    assert(await switchingBack);
    const refreshResult = await refreshRequest;
    assert(refreshResult instanceof Error, 'a request from the superseded session is cancelled');
    await until(() => storedAuth(bearerConn.connection.id)?.mode === 'native-bearer' &&
      (storedAuth(bearerConn.connection.id) as Extract<StoredAuth, { mode: 'native-bearer' }>).refreshToken === 'refresh-nbe-1');
    assert.deepEqual(storedAuth(cookieConn.connection.id), cookieAuth, 'bearer rotation must not touch the active cookie server');
    assert.equal(indexOf().activeConnectionId, bearerConn.connection.id);
    assert.equal(gwBearer.state.refreshCalls, 1);
    assert.equal(gwBearer.state.logouts, 0);
    assert.equal(gwCookie.state.logouts, 0);

    // Storage error during a bearer rotation clears only the target auth; another saved server stays intact.
    assert.equal(bearerClient.getSnapshot().state, 'connected');
    gwBearer.state.bearer!.requireRefresh = true;
    failSecureSet = key => key === authKeyOf(bearerConn.connection.id);
    const rotated = await bearerClient.requestJson<{ ok: boolean }>('/api/data');
    assert.equal(rotated.ok, true, 'the in-memory session continues with the rotated token');
    await until(() => bearerClient.getSnapshot().error === 'Token storage failed');
    failSecureSet = undefined;
    assert.deepEqual(storedAuth(cookieConn.connection.id), cookieAuth);
    assert.equal(indexOf().connections.length, 2);
    assert.equal(indexOf().activeConnectionId, bearerConn.connection.id);
    assert.equal(storedAuth(bearerConn.connection.id), null, 'the spent target auth was cleared, not another record');
    assert.equal(await bearerClient.switchConnection(cookieConn.connection.id), true);
    assert.equal(bearerClient.getSnapshot().state, 'connected');
    bearerClient.dispose();
  } finally {
    gwBearer.stop(); gwCookie.stop();
  }
  assert(!secureData.has(LEGACY_AUTH_KEY) && ![...secureData.keys()].some(k => k.startsWith('hermate.auth.v1')));
  console.log('multi-backend client: switching, auth isolation, capabilities, races and storage failures passed');
} finally {
  gwA.stop(); gwB.stop(); gwC.stop(); gwD.stop();
}
