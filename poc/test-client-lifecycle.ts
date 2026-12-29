// bun poc/test-client-lifecycle.ts — network access confined to the ephemeral fake below.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { HermesClient, isTestHttpWrite, normalizeOrigin, TEST_PROFILE_ONLY, type StoredAuth } from '../src/hermes/transport/client';

assert.equal(TEST_PROFILE_ONLY, false, 'production profiles are unlocked by default');

Object.assign(globalThis, { __DEV__: true });
const origin = 'https://gw.example.test:8444';
const auth = { origin, username: 'tester' };
const password = 'fake-password-do-not-persist';
const scoped = '/api/webapp/socket-ticket?socket=gateway&profile=hermate-test';
const unscoped = '/api/auth/ws-ticket';
const http: string[] = [], rpc: string[] = [], minted: string[] = [], redeemed: string[] = [];
const fresh = new Set<string>();
let authority = '/x/profiles/hermate-test', ticketStatus = 200, logoutCookie: string | null = null;
let closePeer = () => {}, sendEvent = () => {};
let stallDescribe = false;
let serverVersion: unknown = '1.2';
let socketThrows = 0;
const gateway = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(req, server) {
    const url = new URL(req.url), path = url.pathname + url.search;
    http.push(req.method + ' ' + path);
    if (path === '/api/status') return Response.json({ version: serverVersion, auth_required: true, auth_providers: ['basic'], auth_flows: ['password'] });
    if (path === '/api/auth/providers') return Response.json({ providers: [{ name: 'basic', supports_password: true }] });
    if (path === '/auth/password-login') {
      const body = await req.json();
      assert.deepEqual(body, { provider: 'basic', username: auth.username, password });
      return Response.json({}, { headers: { 'set-cookie': 'sid=a; HttpOnly' } });
    }
    if (path === scoped || path === unscoped) {
      assert.equal(req.method, 'POST');
      assert.match(req.headers.get('Cookie') ?? '', /^sid=[ab]$/);
      if (ticketStatus !== 200) return new Response(null, { status: ticketStatus });
      const ticket = 'fake-' + minted.length;
      fresh.add(ticket); minted.push(ticket);
      return Response.json({ ticket });
    }
    if (path === '/api/ws') {
      const protocols = req.headers.get('sec-websocket-protocol')?.split(/,\s*/);
      const prefix = 'hermes-gateway-ticket.';
      const ticket = protocols?.[1]?.slice(prefix.length);
      if (protocols?.[0] === 'hermes-gateway-v1' && protocols[1]?.startsWith(prefix) && ticket && fresh.delete(ticket)) {
        redeemed.push(ticket);
        if (server.upgrade(req, { headers: { 'Sec-WebSocket-Protocol': 'hermes-gateway-v1' } })) return;
      }
      return new Response(null, { status: 403 });
    }
    if (path === '/auth/logout') {
      logoutCookie = req.headers.get('Cookie');
      return new Response(null, { status: 303, headers: { location: '/login' } });
    }
    if (path === '/api/sessions?profile=hermate-test') return Response.json([], { headers: { 'set-cookie': 'sid=b' } });
    if (path === '/api/write' && req.method === 'POST') return Response.json({ ok: true });
    if (path === '/api/config?profile=hermate-test' && req.method === 'PUT') return Response.json({ ok: true });
    return new Response(null, { status: 404 });
  },
  websocket: {
    open(ws) {
      closePeer = () => ws.close();
      sendEvent = () => ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'message.delta', payload: { text: 'ok' } } }));
    },
    message(ws, frame) {
      const { id, method, params } = JSON.parse(String(frame));
      rpc.push(method);
      if (stallDescribe && method === 'runtime.describe') return;
      if (method === 'profiles.list') assert.deepEqual(params, {});
      const result = method === 'runtime.describe' ? { profile_id: authority } : { profiles: [{ name: 'hermate-test' }] };
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
    },
  },
});
let stored: StoredAuth | null = null, clears = 0;
const saves: StoredAuth[] = [];
const local = 'http://127.0.0.1:' + gateway.port;
const secure = new Map<string, string>();
mock.module('expo-secure-store', () => ({
  getItemAsync: async (key: string) => secure.get(key) ?? null,
  setItemAsync: async (key: string, json: string) => {
    secure.set(key, json);
    if (key.startsWith('hermate.auth.v2.')) { stored = JSON.parse(json); saves.push(stored!); }
  },
  deleteItemAsync: async (key: string) => {
    secure.delete(key);
    if (key.startsWith('hermate.auth.v2.')) { stored = null; clears++; }
  },
}));
const { authStore } = await import('../src/storage/auth-store');
const options = {
  storage: authStore,
  fetchImpl: (async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.redirect, url.pathname === '/auth/logout' ? 'manual' : 'error');
    return fetch(local + url.pathname + url.search, { ...init, keepalive: false });
  }) as typeof fetch,
  createSocket: (url: string, protocols: string[]) => {
    assert.equal(url, origin.replace('https:', 'wss:') + '/api/ws');
    if (socketThrows > 0) { socketThrows--; throw Error('socket constructor failed'); }
    return new WebSocket(local.replace('http:', 'ws:') + '/api/ws', protocols);
  },
  reconnectDelaysMs: [20, 20],
};
// Run the full lifecycle & guard assertions with testProfileOnly: true, then verify production default (false).
const client = new HermesClient({ ...options, testProfileOnly: true });
const restored = new HermesClient({ ...options, testProfileOnly: true });
const prod = new HermesClient(options);
const snap = () => client.getSnapshot();
async function until(test: () => boolean) {
  const end = Date.now() + 1500;
  while (!test()) {
    assert(Date.now() < end, 'timed out waiting for client');
    await new Promise(resolve => setTimeout(resolve, 4));
  }
}
try {
  assert.equal(snap().lastConnectedAt, null);
  assert.equal(normalizeOrigin(' gw.example.test:8444 '), origin);
  const { latencyMs, ...status } = await client.probeServer(origin);
  assert(latencyMs >= 0);
  assert.deepEqual(status, { version: '1.2', authRequired: true, authProviders: ['basic'], authFlows: ['password'] });
  let events = 0;
  client.on('message.delta', () => events++);
  await client.signIn(origin, auth.username, password);
  assert.deepEqual(http.slice(1), ['GET /api/auth/providers', 'POST /auth/password-login', 'GET /api/status', 'POST ' + scoped, 'GET /api/ws']);
  assert.deepEqual(rpc, ['runtime.describe', 'profiles.list']);
  assert.equal(snap().state, 'connected'); assert.equal(snap().writable, true);
  const firstConnection = snap().lastConnectedAt;
  assert(firstConnection !== null && firstConnection > 0 && firstConnection <= Date.now());
  assert.deepEqual(snap().profiles, [{ name: 'hermate-test' }]);
  assert.deepEqual(saves.at(-1), { ...auth, mode: 'cookie', cookies: { sid: 'a' } });
  await assert.rejects(client.writeRpc('session.create', { profile: 'default' }), /Test authority/);
  await client.requestJson('/api/sessions?profile=hermate-test');
  assert.deepEqual(saves.at(-1), { ...auth, mode: 'cookie', cookies: { sid: 'b' } });
  await assert.rejects(client.requestHttp('/api/not-found?profile=hermate-test'), (e: unknown) => (e as { status?: number }).status === 404 && /Gateway HTTP 404/.test(String(e)));
  const count = http.length;
  await assert.rejects(client.requestHttp('/api/write', { method: 'POST' }), /Test authority/);
  await assert.rejects(client.requestHttp('/api/profiles/default?profile=hermate-test', { method: 'PATCH' }), /Test authority/);
  await assert.rejects(client.requestHttp('/api/chat/file-upload?profile=default', { method: 'POST' }), /Test authority/);
  await assert.rejects(client.requestHttp('/api/audio/transcribe?profile=default', { method: 'POST' }), /Test authority/);
  assert.equal(isTestHttpWrite('/api/chat/file-upload?profile=hermate-test', 'POST'), true);
  assert.equal(isTestHttpWrite('/api/chat/file-upload?profile=hermate-test', 'DELETE'), false);
  assert.equal(isTestHttpWrite('/api/audio/transcribe?profile=hermate-test', 'POST'), true);
  assert.equal(isTestHttpWrite('/api/audio/transcribe?profile=hermate-test&x=1', 'POST'), false);
  // config.yaml writes: the query names the target only while the body names none (Hermes prefers body.profile)
  const cfg = JSON.stringify({ config: { agent: { reasoning_effort: 'high' } } });
  assert.equal(isTestHttpWrite('/api/config?profile=hermate-test', 'PUT', cfg), true);
  const autoCfg = JSON.stringify({ config: { bot_desktop: { auto_start: true } } });
  assert.equal(isTestHttpWrite('/api/config?profile=hermate-test', 'PUT', autoCfg), true);
  for (const [path, method, body] of [
    ['/api/config?profile=hermate-test', 'PUT', JSON.stringify({ profile: 'default', config: {} })],
    ['/api/config?profile=hermate-test', 'PUT', JSON.stringify({ profile: 'hermate-test', config: {} })],
    ['/api/config?profile=hermate-test', 'PUT', 'not json'], ['/api/config?profile=hermate-test', 'PUT', undefined],
    ['/api/config?profile=hermate-test', 'PUT', '[]'], ['/api/config?profile=hermate-test', 'POST', cfg],
    ['/api/config?profile=default', 'PUT', cfg], ['/api/config?profile=hermate-test&profile=default', 'PUT', cfg],
    ['/api/config/raw?profile=hermate-test', 'PUT', cfg],
  ] as const) assert.equal(isTestHttpWrite(path, method, body), false, `${method} ${path} ${body}`);
  await assert.rejects(client.requestHttp('/api/config?profile=default', { method: 'PUT', body: autoCfg }), /Test authority/);
  await assert.rejects(client.requestHttp('/api/config?profile=default', { method: 'PUT', body: cfg }), /Test authority/);
  await assert.rejects(client.requestHttp('/api/config?profile=hermate-test', { method: 'PUT', body: JSON.stringify({ profile: 'default', config: {} }) }), /Test authority/);
  assert.equal(http.length, count);
  assert.deepEqual(await client.requestJson('/api/config?profile=hermate-test', { method: 'PUT', body: cfg }), { ok: true });
  assert.equal(http.pop(), 'PUT /api/config?profile=hermate-test');
  // profiles.* name their target in `name`; readRpc refuses anything that is not a read.
  await assert.rejects(client.writeRpc('profiles.configure', { name: 'default' }), /Test authority/);
  await assert.rejects(client.writeRpc('profiles.configure', { profile: 'hermate-test', name: 'default' }), /Test authority/);
  for (const method of ['session.create', 'groups.context', 'connectors.tools', 'connectors.list']) {
    await assert.rejects(client.readRpc(method, { profile: 'hermate-test' }), /writeRpc/);
    assert(!rpc.includes(method));
  }
  assert(!rpc.includes('profiles.configure'));
  await client.readRpc('groups.list');
  authority = '/x/profiles/default';
  closePeer();
  await until(() => snap().state === 'reconnecting');
  assert.equal(snap().lastConnectedAt, firstConnection);
  await until(() => snap().state === 'connected');
  const secondConnection = snap().lastConnectedAt;
  assert(secondConnection !== null && secondConnection > firstConnection);
  assert.deepEqual(redeemed, minted); assert.equal(new Set(redeemed).size, 2);
  sendEvent(); await until(() => events === 1);
  assert.equal(snap().writable, false);
  await assert.rejects(client.writeRpc('session.create'), /Test authority/);
  assert(!rpc.includes('session.create'));
  ticketStatus = 503; closePeer();
  await until(() => snap().state === 'offline');
  assert.equal(http.filter(x => x === 'POST ' + scoped).length, 4);
  assert.equal(snap().lastConnectedAt, secondConnection);
  ticketStatus = 200;
  // Foreground after exhaustion starts one dial, even with another active event in flight or once connected.
  const reconnect = client.reconnectOnForeground();
  assert.equal(snap().state, 'connecting');
  assert.equal(snap().lastConnectedAt, secondConnection);
  await Promise.all([reconnect, client.reconnectOnForeground()]);
  await client.reconnectOnForeground();
  assert.equal(snap().state, 'connected');
  assert.equal(minted.length, 3);

  // Foreground during backoff skips the wait. During a timed dial it reuses the socket and renews the budget.
  options.reconnectDelaysMs[0] = 5000;
  closePeer();
  await until(() => snap().state === 'reconnecting');
  await client.reconnectOnForeground();
  assert.equal(snap().state, 'connected');
  assert.equal(minted.length, 4);
  options.reconnectDelaysMs[0] = 20;
  stallDescribe = true;
  closePeer();
  await until(() => rpc.at(-1) === 'runtime.describe');
  stallDescribe = false;
  assert.equal(snap().state, 'reconnecting');
  await client.reconnectOnForeground();
  assert.equal(minted.length, 5);
  assert.deepEqual(redeemed, minted);
  const requests = () => http.filter(x => x === 'POST ' + scoped).length;
  const beforeFailure = requests();
  ticketStatus = 503;
  closePeer();
  await until(() => snap().state === 'offline');
  assert.equal(requests() - beforeFailure, 2, 'both retries remain after foreground');

  // An explicit stop stays offline until a manual retry; sign-out also rules out a foreground retry.
  ticketStatus = 200;
  await client.reconnect();
  options.reconnectDelaysMs[0] = 5000;
  closePeer();
  await until(() => snap().state === 'reconnecting');
  client.cancelReconnect();
  options.reconnectDelaysMs[0] = 20;
  await client.reconnectOnForeground();
  assert.equal(snap().state, 'offline');
  assert.equal(minted.length, 6);
  await client.reconnect();
  assert.equal(snap().state, 'connected');
  const signingOut = client.signOut();
  assert.equal(snap().origin, null);
  assert.equal(snap().username, null);
  await signingOut;
  await client.reconnectOnForeground();
  assert.equal(minted.length, 7);
  assert(http.includes('POST /auth/logout')); assert.equal(logoutCookie, 'sid=b');
  assert.equal(clears, 1); assert.equal(stored, null); assert.equal(snap().state, 'signed_out');
  assert.equal(snap().lastConnectedAt, null);
  await client.signIn(origin, auth.username, password);
  client.dispose();
  assert(await client.restoreSession()); assert.equal(snap().state, 'connected');
  const restoredConnection = snap().lastConnectedAt;
  ticketStatus = 401; closePeer();
  await until(() => snap().state === 'auth_expired');
  client.cancelReconnect(); // A stale press after the reconnect received 401 must not reopen the app gate.
  assert.equal(snap().state, 'auth_expired');
  assert.equal(snap().lastConnectedAt, restoredConnection);
  assert.equal(snap().origin, origin); assert.equal(snap().username, auth.username);
  assert.deepEqual(saves.at(-1), { ...auth, mode: 'cookie', cookies: {} });
  const before = http.length;
  await client.reconnectOnForeground();
  assert(await restored.restoreSession()); assert.equal(restored.getSnapshot().state, 'auth_expired');
  assert.equal(http.length, before);
  assert(!JSON.stringify(saves).includes(password));
  // Production mode (default TEST_PROFILE_ONLY === false): unscoped ticket, default authority writable, writes allowed.
  ticketStatus = 200;
  authority = '/x/profiles/default';
  await prod.signIn(origin, auth.username, password);
  assert(http.includes('POST ' + unscoped));
  assert.equal(prod.getSnapshot().state, 'connected');
  assert.equal(prod.getSnapshot().writable, true);
  await prod.writeRpc('session.create', { profile: 'default' });
  await prod.requestJson('/api/write', { method: 'POST' });
  await prod.signOut();
  // No URL rewriting or mocked network: the normal release path probes, signs in and restores over HTTP + WS.
  Object.assign(globalThis, { __DEV__: false });
  const usb = new HermesClient({ storage: options.storage });
  try {
    assert.equal(normalizeOrigin('http://localhost:9120/'), 'http://localhost:9120');
    await assert.rejects(usb.probeServer('http://gw.example.test'), /Invalid gateway origin/);
    serverVersion = 42;
    const login = await usb.getLoginOptions(local);
    assert.equal(login.server.version, '', 'malformed versions cannot break sign-in');
    assert.equal(login.passwordProviders[0].name, 'basic');
    serverVersion = '1.2';
    await usb.signIn(local, auth.username, password);
    assert.equal(usb.getSnapshot().state, 'connected');
    usb.dispose();
    assert(await usb.restoreSession());
    assert.equal(usb.getSnapshot().origin, local);
    assert.equal(usb.getSnapshot().state, 'connected');
    await usb.signOut();
  } finally {
    usb.dispose();
  }
  // Version guidance must not affect login, session restore or automatic reconnect.
  for (const version of ['1.1.1', 'unknown', '']) {
    serverVersion = version;
    await prod.signIn(origin, auth.username, password);
    assert.equal(prod.getSnapshot().state, 'connected');
    assert.equal(prod.getSnapshot().server?.version, version);
    prod.dispose();
    assert(await prod.restoreSession());
    await until(() => prod.getSnapshot().state === 'connected' && prod.getSnapshot().server?.version === version);

    // A socket constructor throw must not wedge the client or reuse the failed dial's ticket.
    const beforeRetry = minted.length;
    socketThrows = 1;
    closePeer();
    await until(() => minted.length >= beforeRetry + 2 && prod.getSnapshot().state === 'connected');
    assert.equal(minted.length, beforeRetry + 2);
    assert(!redeemed.includes(minted[beforeRetry]));
    assert.equal(redeemed.at(-1), minted.at(-1));
    assert.deepEqual(await prod.readRpc('profiles.list'), { profiles: [{ name: 'hermate-test' }] });
    await prod.signOut();
  }
  // The socket may close after profiles.list but while the verified credentials are still being saved.
  const closed = Promise.withResolvers<void>();
  const slow = new HermesClient({ ...options, reconnectDelaysMs: [],
    createSocket: (...args) => {
      const socket = options.createSocket(...args);
      socket.addEventListener('close', () => closed.resolve());
      return socket;
    },
    storage: { ...authStore, async upsertConnection(input, opts) {
      closePeer();
      await closed.promise;
      return authStore.upsertConnection(input, opts);
    } },
  });
  await assert.rejects(slow.signIn(origin, auth.username, password), /unreachable/);
  assert.equal(slow.getSnapshot().state, 'offline');
  assert.equal((await slow.listConnections()).filter(c => c.active).length, 1);
  await slow.signOut();
  console.log('test-client-lifecycle: all assertions passed');
} finally {
  client.dispose(); restored.dispose(); prod.dispose(); gateway.stop(true);
}
