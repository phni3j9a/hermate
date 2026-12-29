// bun poc/test-native-auth.ts — real HTTP redirects, loopback listener and WS; no external traffic.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { HermesClient, type StoredAuth } from '../src/hermes/transport/client';
import { authorize, createPkce, parseLoopbackCallback, type NativeAuthPlatform, type LoopbackCallback } from '../src/hermes/transport/native-auth';
import { parseStoredAuth } from '../src/storage/auth-record';
import { scopeOf } from '../src/storage/account-scope';
import { draftKey } from '../src/storage/drafts-logic';
import { authMethod, signOutBody } from '../src/features/connection';

const passwordAccount = { authMode: 'cookie', provider: null, devAttach: false } as const;
assert.equal(authMethod(passwordAccount), 'パスワード');
assert.equal(signOutBody(passwordAccount), 'この端末のサインイン情報を消します。\n会話やエージェントはサーバーに残ります。');

const sha256 = async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();
const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'; // RFC 7636 Appendix B
const vector = await createPkce({ randomBytes: n => n === 32 ? Buffer.from(verifier, 'base64url') : randomBytes(n), sha256 });
assert.equal(vector.verifier, verifier);
assert.equal(vector.challenge, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
assert.match(vector.state, /^[\w-]{32}$/);
for (const bad of [{ code: 'x' }, { code: 'x', state: 'another' }, { state: 'ok' },
  { error: 'access_denied', state: 'foreign' }, { error: 'invalid', state: 'ok', code: 'x' }]) {
  assert.throws(() => parseLoopbackCallback(bad, 'ok'), { message: 'auth' });
}
assert.throws(() => parseLoopbackCallback({ state: 'ok', error: 'access_denied' }, 'ok'), { message: 'cancelled' });
const cookie = { origin: 'https://gw.test', username: 'alice', cookies: { sid: 'a' } };
assert.deepEqual(parseStoredAuth(JSON.stringify(cookie)), { ...cookie, mode: 'cookie' });
assert.equal(scopeOf(cookie), 'acct1|https%3A%2F%2Fgw.test|gateway|alice');
const alice = { ...cookie, subject: '1', issuer: 'provider:nous' };
for (const other of [cookie, { ...alice, subject: '2' }, { ...alice, issuer: 'provider:another' }]) {
  assert.notEqual(scopeOf(alice), scopeOf(other));
  assert.notEqual(draftKey(alice, 'new'), draftKey(other, 'new'));
}
for (const bad of [{ ...cookie, mode: 'unknown' }, { ...cookie, cookies: { a: 1 } }, { ...alice, mode: 'native-bearer' }]) {
  assert.equal(parseStoredAuth(JSON.stringify(bad)), null);
}

let closed = 0;
const attempts = new Set<string>();
const platform: NativeAuthPlatform = {
  crypto: { randomBytes, sha256 },
  loopback: {
    async listen({ path, completeUrl, expectedState }) {
      assert.equal(path, '/callback');
      assert.match(completeUrl, /^hermate:\/\/auth-complete\?attempt=[\w-]{22}$/);
      assert(!attempts.has(completeUrl));
      attempts.add(completeUrl);
      const callback = Promise.withResolvers<LoopbackCallback>();
      const server = createServer((req, res) => {
        const url = new URL(req.url!, 'http://127.0.0.1');
        assert.equal(url.pathname, path);
        assert.equal(url.searchParams.get('state'), expectedState);
        res.writeHead(302, { Location: completeUrl, Connection: 'close' }).end();
        callback.resolve(Object.fromEntries(url.searchParams));
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      assert(address && typeof address !== 'string');
      return { redirectUri: `http://127.0.0.1:${address.port}${path}`, callback: callback.promise,
        async close() { closed++; server.close(); callback.reject(Error('cancelled')); } };
    },
  },
  browser: {
    async open(url, returnUrl) {
      const hop = await fetch(url, { redirect: 'manual' });
      assert.equal(hop.status, 302);
      const final = await fetch(hop.headers.get('location')!, { redirect: 'manual' });
      assert.equal(final.headers.get('location'), returnUrl);
      return 'returned';
    },
  },
};
for (const host of ['localhost:9000', '127.0.0.1:01', '127.0.0.1:65536', '127.0.0.1:9000@evil.test']) {
  let cleaned = false;
  await assert.rejects(authorize(cookie.origin, 'nous', { ...platform, loopback: { listen: async () => ({
    redirectUri: `http://${host}/callback`, callback: Promise.resolve({}), async close() { cleaned = true; },
  }) } }, new AbortController().signal), { message: 'auth' });
  assert(cleaned);
}

for (const result of ['returned', 'closed'] as const) {
  const controller = new AbortController();
  const callback = Promise.withResolvers<LoopbackCallback>();
  let state = '', complete = '', cleaned = 0, late = false;
  const mock: NativeAuthPlatform = {
    ...platform,
    loopback: { async listen({ expectedState, completeUrl }) {
      state = expectedState; complete = completeUrl;
      return { redirectUri: 'http://127.0.0.1:9000/callback', callback: callback.promise, async close() { cleaned++; } };
    } },
    browser: { async open(url, returnUrl) {
      assert.equal(new URL(url).searchParams.get('state'), state);
      assert.equal(returnUrl, complete);
      if (late) setTimeout(() => callback.resolve({ state, code: 'ok' }), 5);
      return result;
    } },
  };
  const run = (ms: number) => authorize(cookie.origin, 'nous', mock, controller.signal, { returnedGraceMs: ms, closedGraceMs: ms });
  await assert.rejects(run(10), { message: result === 'returned' ? 'timeout' : 'cancelled' });
  late = true;
  assert.equal((await run(200)).code, 'ok');
  assert.equal(cleaned, 2);
}

const basic = { name: 'basic', display_name: 'Basic', supports_password: true };
const nous = { name: 'nous', display_name: 'Nous', supports_password: false };
let providers = [basic], enabled = true, unavailable = false;
let now = 1_700_000_000_000, rotations = 0, refreshes = 0, refreshStatus = 200, rejected = 0;
let challenge = '', rejectCurrent = false, logouts = 0, exchanges = 0, ws = 0;
const fixed = 'operator-secret';
let loginId: string | undefined;
const access = () => `access-secret-${exchanges}-${rotations}`;
const refresh = () => `refresh-secret-${exchanges}-${rotations}`;
const tokens = () => Response.json({ access_token: access(), refresh_token: refresh(), expires_at: now / 1000 + 3600,
  provider: 'nous', user_id: 'u1', token_type: 'Bearer' },
  { headers: loginId === undefined ? {} : { 'x-hermes-login-id': loginId } });
const urls: string[] = [], tickets: string[] = [];
const pause = () => ({ started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() });
let delay: ReturnType<typeof pause> | undefined, delayedPath = '';
let badRefresh: Response | undefined;
let wsClosed: Promise<void>;
const gateway = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(req, server) {
    urls.push(req.url);
    const { pathname, searchParams: q } = new URL(req.url);
    if (pathname === delayedPath && delay) { delay.started.resolve(); await delay.release.promise; }
    if (pathname === '/api/status') return Response.json({ version: '1', auth_flows: enabled ? ['native_pkce'] : [] });
    if (pathname === '/api/auth/providers') return unavailable ? new Response(null, { status: 503 }) : Response.json({ providers });
    if (pathname === '/auth/native/authorize') {
      assert.deepEqual([...q.keys()], ['code_challenge', 'code_challenge_method', 'redirect_uri', 'state', 'provider']);
      assert.equal(q.get('provider'), 'nous');
      assert.equal(q.get('code_challenge_method'), 'S256');
      assert.match(q.get('state')!, /^[\w-]{32}$/);
      assert.match(q.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:[1-9]\d+\/callback$/);
      challenge = q.get('code_challenge')!;
      return Response.redirect(`${q.get('redirect_uri')}?code=single-use&state=${q.get('state')}`, 302);
    }
    if (pathname === '/auth/native/token') {
      exchanges++;
      const body = await req.json();
      assert.equal(req.method, 'POST');
      assert.deepEqual(body, { code: 'single-use', code_verifier: body.code_verifier });
      assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), challenge);
      return tokens();
    }
    if (pathname === '/auth/native/refresh') {
      refreshes++;
      assert.equal(req.method, 'POST');
      assert.deepEqual(await req.json(), { refresh_token: refresh(), provider: 'nous' });
      await Bun.sleep(15);
      if (refreshStatus !== 200) return Response.json({ error: 'session_expired' }, { status: refreshStatus });
      rotations++;
      rejectCurrent = false;
      return badRefresh ?? tokens();
    }
    if (pathname === '/auth/password-login') {
      const { provider } = await req.json();
      return Response.json({}, { headers: { 'set-cookie': `sid=${provider}` } });
    }
    if (pathname === '/auth/logout') { logouts++; return Response.json({}); }
    if (req.headers.has('cookie')) {
      if (rejectCurrent) return new Response(null, { status: 401 });
      if (pathname === '/api/auth/ws-ticket') return Response.json({ ticket: 'short' });
      return Response.json('ok', { headers: { 'set-cookie': 'sid=rotated' } });
    }
    if (pathname === '/api/ws') {
      assert.equal(q.size, 0);
      assert.match(req.headers.get('sec-websocket-protocol')!, /^hermes-gateway-v1,\s*hermes-gateway-ticket\.short$/);
      const closed = Promise.withResolvers<void>();
      wsClosed = closed.promise;
      if (server.upgrade(req, { data: closed, headers: { 'Sec-WebSocket-Protocol': 'hermes-gateway-v1' } })) { ws++; return; }
    }
    const auth = req.headers.get('authorization');
    assert.equal(req.headers.get('cookie'), null);
    const operator = auth === `Bearer ${fixed}`;
    if (rejectCurrent || (!operator && auth !== `Bearer ${access()}`)) {
      if (++rejected === 3) await Bun.sleep(50); // old 401 after the rotation finished
      return new Response(null, { status: 401 });
    }
    if (pathname === '/api/auth/me') return Response.json({ provider: operator ? 'session-token' : 'nous',
      user_id: operator ? 'deployment-token' : 'u1', display_name: operator ? '' : 'Alice', email: 'fallback@test' });
    if (pathname === '/api/auth/ws-ticket') {
      assert.equal(req.method, 'POST');
      tickets.push(auth!);
      return Response.json({ ticket: 'short' });
    }
    if (pathname === '/api/data') return Response.json('ok');
    return new Response(null, { status: 404 });
  },
  websocket: { close(socket) { socket.data.resolve(); }, message(socket, frame) {
    const { method, id } = JSON.parse(String(frame));
    const result = method === 'runtime.describe' ? { profile_id: 'default' } : { profiles: [] };
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
  } },
});
const origin = `http://127.0.0.1:${gateway.port}`;
let saved: StoredAuth | null = null;
let savedKey: string | null = null;
let onCommit: (() => void) | undefined;
const secure = new Map<string, string>();
const seedLegacy = (auth: StoredAuth) => {
  for (const key of [...secure.keys()]) if (key === 'hermate.connections.v1' || key.startsWith('hermate.auth.')) secure.delete(key);
  secure.set('hermate.auth.v1', JSON.stringify(auth));
  saved = parseStoredAuth(JSON.stringify(auth));
  savedKey = null;
};
mock.module('expo-secure-store', () => ({
  async setItemAsync(key: string, json: string) {
    if (key.startsWith('hermate.auth.')) {
      onCommit?.();
      assert.match(key, /^hermate\.auth\.v2\.[A-Za-z0-9._-]+$/);
      assert.deepEqual(parseStoredAuth(json), JSON.parse(json));
      saved = JSON.parse(json);
      savedKey = key;
    } else {
      assert.equal(key, 'hermate.connections.v1');
      assert(!json.includes('secret'));
    }
    secure.set(key, json);
  },
  async getItemAsync(key: string) { return secure.get(key) ?? null; },
  async deleteItemAsync(key: string) {
    secure.delete(key);
    if (key === savedKey) saved = null;
  },
}));
const { authStore: storage } = await import('../src/storage/auth-store');
const nativeLogouts: { url: string; init: RequestInit }[] = [];
let logoutReply = async () => Response.json({ revoked: true });
const client = new HermesClient({ storage, nativeAuth: platform, now: () => now, fetchImpl: (url, init) => {
  if (!String(url).includes('/auth/native/logout')) return fetch(url, init);
  nativeLogouts.push({ url: String(url), init: init! });
  return logoutReply();
} });
const snap = () => client.getSnapshot();
const read = () => client.requestJson('/api/data');
try {
  const noPlatform = new HermesClient({ storage });
  for (const list of [[basic], [nous], [basic, { ...nous, name: 'self-hosted' }], [{ ...nous, name: 'custom' }], []]) {
    providers = list;
    const options = await noPlatform.getLoginOptions(origin);
    assert.equal(options.nativePkce, true);
    const names = (password: boolean) => list.filter(p => p.supports_password === password).map(p => ({ name: p.name, displayName: p.display_name }));
    assert.deepEqual(options.passwordProviders, names(true));
    assert.deepEqual(options.externalProviders, names(false));
  }
  enabled = false; unavailable = true;
  const empty = await client.getLoginOptions(origin);
  assert(!empty.nativePkce && !empty.passwordProviders.length && !empty.externalProviders.length);
  enabled = true; unavailable = false;
  await assert.rejects(noPlatform.signInWithProvider(origin, 'nous'), { message: 'unsupported' });
  const opened = Promise.withResolvers<void>();
  const pending = new HermesClient({ storage, nativeAuth: { ...platform,
    browser: { async open() { opened.resolve(); return 'closed'; } } } });
  const flow = pending.signInWithProvider(origin, 'nous');
  await opened.promise;
  pending.cancelProviderSignIn();
  await assert.rejects(Promise.race([flow, Bun.sleep(500).then(() => { throw Error('slow abort'); })]), { message: 'cancelled' });
  assert.equal(closed, 1); assert.equal(exchanges, 0);
  for (const message of ['browser', 'timeout']) {
    const failed = new HermesClient({ storage, nativeAuth: { ...platform,
      browser: { async open() { throw Error(message); } } } });
    await assert.rejects(failed.signInWithProvider(origin, 'nous'), { message });
    assert.equal(failed.getSnapshot().error, message);
  }
  assert.equal(closed, 3); assert.equal(exchanges, 0);
  loginId = 'native:exchange';
  await client.signInWithProvider(origin, 'nous');
  assert.equal(saved?.loginId, loginId);
  assert.equal(closed, 4); assert.equal(exchanges, 1);
  assert.equal(snap().state, 'connected'); assert.equal(snap().authMode, 'native-bearer');
  assert.equal(authMethod(snap()), 'nous の外部ログイン');
  assert.match(signOutBody(snap()), /対応する Gateway.*終了も試みます/);
  assert.equal(snap().username, 'Alice'); assert.equal(snap().subject, 'u1'); assert.equal(snap().issuer, 'provider:nous');
  assert.equal(tickets.at(-1), `Bearer ${access()}`); assert.equal(ws, 1);
  assert.equal(await read(), 'ok');
  assert(!JSON.stringify(snap()).includes('secret'));
  assert(!JSON.stringify(snap()).includes(loginId));
  loginId = 'native:rotated';
  rejectCurrent = true;
  assert.deepEqual(await Promise.all([read(), read(), read()]), ['ok', 'ok', 'ok']);
  assert.equal(rejected, 3); assert.equal(refreshes, 1);
  assert.equal(saved?.accessToken, access()); assert.equal(saved?.refreshToken, refresh());
  assert.equal(saved?.loginId, loginId);
  loginId = undefined;
  now += 3540_000;
  await Promise.all([read(), read(), read()]);
  assert.equal(refreshes, 2); assert.equal(rejected, 3);
  assert.equal(saved?.loginId, 'native:rotated', 'missing refresh header preserves the login id');
  client.dispose();
  assert(await client.restoreSession()); assert.equal(snap().state, 'connected');
  assert.equal(tickets.at(-1), `Bearer ${access()}`);
  assert.equal(nativeLogouts.length, 0, 'dispose is not a sign-out');

  // Start another login immediately, while the old Gateway response is still outstanding.
  const old = { login_id: 'native:rotated', token: refresh(), access_token: access() };
  const pendingLogout = Promise.withResolvers<Response>();
  logoutReply = () => pendingLogout.promise;
  let signedOut = false;
  const signingOut = client.signOut().then(() => { signedOut = true; });
  assert.equal(snap().state, 'signed_out');
  loginId = 'native:next';
  await client.signInWithProvider(origin, 'nous');
  assert(signedOut, 'local sign-out must not wait for revocation');
  assert.equal(nativeLogouts.length, 1);
  const { url, init } = nativeLogouts.pop()!;
  assert.equal(url, origin + '/auth/native/logout');
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'error');
  assert(init.signal, 'revocation retains the HTTP deadline');
  assert.deepEqual(Object.fromEntries(new Headers(init.headers)), { 'content-type': 'application/json' });
  assert.deepEqual(JSON.parse(String(init.body)), old);
  pendingLogout.resolve(new Response(null, { status: 401 }));
  await signingOut;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(snap().state, 'connected');
  assert.equal(saved?.loginId, loginId);
  assert.equal(saved?.refreshToken, refresh());
  assert.equal(await read(), 'ok');
  loginId = undefined;
  refreshStatus = 503; rejectCurrent = true;
  await assert.rejects(read(), { status: 503 });
  assert.equal(snap().state, 'connected'); assert.equal(saved?.refreshToken, refresh());
  refreshStatus = 401;
  await assert.rejects(read(), { status: 401 });
  assert.equal(snap().state, 'auth_expired'); assert.equal(snap().provider, 'nous');
  assert(!JSON.stringify(saved).includes('secret'));
  assert(await client.restoreSession()); assert.equal(snap().state, 'auth_expired');
  await client.signOut();
  rejectCurrent = false;
  await client.signInWithProvider(origin, 'nous');
  client.dispose();
  const previous = await storage.load();
  assert(previous?.mode === 'native-bearer');
  assert(!('loginId' in previous));
  assert(await client.restoreSession());
  await client.signOut();
  assert.equal(nativeLogouts.length, 0, 'v1.1.2 cannot revoke a legacy login without its id');
  assert.equal(await storage.load(), null);
  for (const invalid of ['', '  ', 1, null]) {
    assert.equal(parseStoredAuth(JSON.stringify({ ...previous, loginId: invalid })), null);
  }

  // No refresh token: v1.1.2 accepts the access token, but still requires the token field.
  for (const outcome of ['offline', 'timeout', false, true, 401, 404, 405, 500, 503]) {
    await storage.save({ ...previous, loginId: 'native:stored', refreshToken: '' });
    assert(await client.restoreSession());
    assert.equal(snap().state, 'connected');
    logoutReply = async () => {
      if (outcome === 'offline') throw Error('offline');
      if (outcome === 'timeout') throw new DOMException('Aborted', 'AbortError');
      if (typeof outcome === 'number') return new Response(null, { status: outcome });
      return Response.json({ revoked: outcome });
    };
    await client.signOut();
    assert.equal(snap().state, 'signed_out');
    assert.equal(await storage.load(), null);
    await assert.rejects(read(), /No HTTP session/);
    await Promise.race([wsClosed, Bun.sleep(1000).then(() => { throw Error('socket still open after sign-out'); })]);
    assert.equal(nativeLogouts.length, 1);
    assert.deepEqual(JSON.parse(String(nativeLogouts.pop()!.init.body)),
      { login_id: 'native:stored', token: '', access_token: previous.accessToken });
  }
  await storage.save({ ...previous, refreshToken: '' });
  await client.restoreSession();
  const count = refreshes;
  rejectCurrent = true;
  await assert.rejects(read(), { status: 401 });
  assert.equal(refreshes, count); assert.equal(snap().state, 'auth_expired');
  rejectCurrent = false; refreshStatus = 200;
  loginId = 'native:refresh-race';
  delayedPath = '/auth/native/refresh';
  for (const signOut of [false, true]) {
    await client.signInWithProvider(origin, 'nous');
    rejectCurrent = true;
    delay = pause();
    const inFlight = assert.rejects(read());
    await delay.started.promise;
    if (signOut) {
      await client.signOut();
      assert.equal(nativeLogouts.length, 1);
      assert.deepEqual(JSON.parse(String(nativeLogouts.pop()!.init.body)),
        { login_id: loginId, token: refresh(), access_token: access() });
    } else client.dispose();
    delay.release.resolve();
    await inFlight;
    if (signOut) assert.equal(saved, null); else assert.equal(saved?.refreshToken, refresh());
    assert.equal(snap().state, 'signed_out');
  }
  assert.equal(refreshes, count + 2); assert.equal(logouts, 0);
  delayedPath = '/api/auth/ws-ticket';
  delay = pause();
  const states: string[] = [];
  const unsubscribe = client.subscribe(() => states.push(snap().state));
  const connecting = client.signInWithProvider(origin, 'nous');
  await delay.started.promise;
  client.cancelProviderSignIn();
  delay.release.resolve();
  await assert.rejects(connecting, { message: 'cancelled' });
  unsubscribe(); delay = undefined;
  assert(!states.includes('connected')); assert.equal(snap().state, 'signed_out'); assert.equal(saved, null);
  assert.equal(nativeLogouts.length, 0, 'cancelled login is not an explicit sign-out');
  onCommit = () => client.cancelProviderSignIn();
  await client.signInWithProvider(origin, 'nous');
  onCommit = undefined;
  assert.equal(snap().state, 'connected', 'once the non-cancellable secure write starts, finish activating that account');
  assert.equal((await storage.load())?.username, snap().username);
  loginId = undefined;
  for (badRefresh of [Response.json({ access_token: 'foreign', user_id: 'u2' }),
    Response.json({ access_token: 'foreign', provider: 'other' }), new Response('{'), Response.json({})]) {
    await client.signInWithProvider(origin, 'nous');
    rejectCurrent = true;
    const before = rejected;
    await assert.rejects(read(), { status: 401 });
    assert.equal(rejected, before + 1, 'must not retry with a foreign access token');
    assert.equal(snap().state, 'auth_expired'); assert.equal(snap().subject, 'u1');
    assert.equal(saved?.accessToken, ''); assert.equal(saved?.refreshToken, '');
  }
  // /me itself may need a refresh before a record exists.
  badRefresh = Response.json({ access_token: 'foreign', user_id: 'u2' });
  rejectCurrent = true;
  const beforeMe = rejected;
  await assert.rejects(client.signInWithProvider(origin, 'nous'), { message: 'auth' });
  assert.equal(rejected, beforeMe + 1); assert.equal(saved?.accessToken, '', 'a failed login preserves the saved (expired) server');
  badRefresh = undefined;
  rejectCurrent = true;
  await client.signInWithProvider(origin, 'nous');
  assert.equal(saved?.refreshToken, refresh());
  await client.signOut();
  await assert.rejects(client.signInWithSessionToken(origin, 'wrong-secret'), { message: 'auth' });
  assert(!JSON.stringify(snap()).includes('secret'));
  await client.signInWithSessionToken(origin, fixed);
  assert.equal(snap().authMode, 'session-token'); assert.equal(snap().username, 'fallback@test');
  assert.equal(authMethod(snap()), 'セッショントークン');
  assert.match(signOutBody(snap(), true), /この端末からのみ.*Gateway の管理者/);
  assert.equal(await read(), 'ok'); assert.equal(tickets.at(-1), `Bearer ${fixed}`);
  assert.equal(saved?.sessionToken, fixed); assert(!JSON.stringify(snap()).includes(fixed));
  client.dispose();
  assert(await client.restoreSession()); assert.equal(snap().state, 'connected');
  await client.signOut(); assert.equal(saved, null); assert.equal(logouts, 0);
  assert.equal(nativeLogouts.length, 0, 'manual session tokens must never reach native logout');
  await client.signInWithSessionToken(origin, fixed);
  const before = refreshes;
  rejectCurrent = true;
  await assert.rejects(read(), { status: 401 });
  assert.equal(snap().state, 'auth_expired'); assert.equal(refreshes, before);
  assert(!JSON.stringify(saved).includes(fixed)); assert(!JSON.stringify(snap()).includes(fixed));
  assert(urls.every(url => !url.includes('secret')));
  rejectCurrent = false;
  providers = [nous, basic, { ...basic, name: 'directory' }];
  const legacy = { ...cookie, origin };
  seedLegacy(parseStoredAuth(JSON.stringify(legacy))!);
  assert(await client.restoreSession()); assert.equal(scopeOf(snap()), scopeOf(legacy));
  for (const provider of [undefined, 'basic']) {
    await client.signIn(origin, 'alice', 'pw', provider);
    assert.equal(scopeOf(snap()), scopeOf(legacy)); assert.equal(draftKey(snap(), 'new'), draftKey(legacy, 'new'));
  }
  await client.signIn(origin, 'alice', 'pw', 'directory');
  assert.equal(snap().subject, null); assert.equal(snap().provider, 'directory');
  const directory = scopeOf(snap());
  assert.notEqual(directory, scopeOf(legacy)); assert.notEqual(draftKey(snap(), 'new'), draftKey(legacy, 'new'));
  // List order never hands the legacy key to another password provider.
  providers = [nous, { ...basic, name: 'directory' }, basic];
  await client.signIn(origin, 'alice', 'pw');
  assert.equal(snap().provider, 'directory'); assert.equal(scopeOf(snap()), directory);
  providers = [nous, basic, { ...basic, name: 'directory' }];
  await read();
  assert(await client.restoreSession()); assert.equal(scopeOf(snap()), directory);
  assert.equal(saved?.cookies.sid, 'rotated');
  rejectCurrent = true;
  await assert.rejects(read(), { status: 401 });
  assert(await client.restoreSession()); assert.equal(snap().state, 'auth_expired'); assert.equal(scopeOf(snap()), directory);
  assert.equal(nativeLogouts.length, 0);
  assert(!urls.some(url => url.includes('/auth/native/logout')), 'no fallback through a different fetch');
} finally { client.dispose(); gateway.stop(true); }
console.log('native auth: PKCE, callback, discovery, rotation, expiry, storage, logout, scope, REST and WS passed');
