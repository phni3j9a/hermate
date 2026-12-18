// bun poc/test-push-client.ts — push (Phase 2A-2) without a device or network: preview crypto against a vector made by
// Python `cryptography` exactly as hermes-mobile-app-connector push/privacy.py seals it, hermate://push-open links,
// the TEST_PROFILE_ONLY HTTP write guard, and the Gateway /pair + relay device API and D-Push flows on fakes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { HermesClient, isTestHttpWrite, TEST_PROFILE } from '../src/hermes/transport/client';
import { GatewaySession } from '../src/hermes/transport/session';
import { enterDemoAccount } from '../src/storage/account-data';
import {
  decryptSealedPreview, encryptSealedPreview, fromBase64, toBase64, utf8Decode, utf8Encode,
} from '../src/hermes/push/crypto';
import { buildPushOpenUrl, parsePushOpenUrl, resolvePushTarget } from '../src/hermes/push/deep-link';
import {
  defaultRelayUrl, getPairStatus, pairGateway, PushApiError, registerRelayDevice, relayPrefsOf, relayUrlProblem,
  sendRelayTestPush, unpairGateway, unregisterRelayDevice,
} from '../src/hermes/push/api';
import {
  checkPush, stopPushDevice, unpairPushGateway, enablePush, sendTestPush, syncRelayDevice, type PushCredentials, type PushDeps,
} from '../src/hermes/push/service';
import type { ProfileRow } from '../src/hermes/transport/client';

Object.assign(globalThis, { __DEV__: true });

// ---- crypto: privacy.py compatibility ----
// Generated with Python cryptography 41 (AESGCM), key = bytes(range(32)), nonce = bytes(range(100, 112)),
// install_id = sha256(install_key).hexdigest(), payload = json.dumps(private, ensure_ascii=False, separators=(",", ":")).
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';
const INSTALL_KEY = 'hermate-test-install-key-0123456789abcdef';
const INSTALL_ID = '18199e0a95a2b224a6abde232ff8f5490f2b510da652c30c90a823cb1a87efaf';
const SEALED = 'ZGVmZ2hpamtsbW5vMzmqDw2FM7wEQLxrXobpXaFAqCpJ29OULm5E4nZGG813aOHiYDDocZ+HEUuRJ+j1OXm0xUIlJVHYy44wYy5NNLRvWK81yJnmCf0Ew5BujkeH+YjXJmNuRF0StEyYksqyD9Zx//KuOfVcRkHnji/MgFBO4XueEN0WiFvnnOuWJOVa+urFDEFgEbJrJnfm5jXu8+XHZDgu9P9Q5RtglHTWjrIdBS/1r5KJBDb+nohWmeykwf+fBoFj/ydgcyvgrD2lo0FiyJI3FXEyDQQVJFbQJGI683PyPX/JrXFm9tbHY44/CpPZ36kJV2nfKbTMCuGlcuw2nMXx2fv3wCpbX8KHgQ3bMlnDDyV/ZyR7gCU=';
const PRIVATE = {
  title: 'ツムギ · 承認待ち', subtitle: '', body: '振込メモを送信してもよいですか？', thread_id: 't-1',
  hermes: { profile: 'hermate-test', session_id: '20261210_abc', kind: 'approval', request_id: 'req-1' }, issued_at: 1765400000,
};
assert.equal(createHash('sha256').update(INSTALL_KEY).digest('hex'), INSTALL_ID);
assert.deepEqual(decryptSealedPreview(SEALED, KEY, INSTALL_ID), PRIVATE);

const nonce = Uint8Array.from({ length: 12 }, (_, i) => 100 + i);
// Same key, nonce and AAD → byte-identical to Python (JSON.stringify matches json.dumps(..., separators=(",", ":"))).
assert.equal(encryptSealedPreview(PRIVATE, KEY, INSTALL_ID, nonce), SEALED);
const fresh = encryptSealedPreview({ title: 'HerMate', body: 'テスト 🎉' }, KEY, INSTALL_ID);
assert.notEqual(fresh.slice(0, 16), toBase64(nonce).slice(0, 16));
assert.deepEqual(decryptSealedPreview(fresh, KEY, INSTALL_ID), { title: 'HerMate', body: 'テスト 🎉' });

const otherId = createHash('sha256').update('another-install-key-0123456789abcdef').digest('hex');
assert.throws(() => decryptSealedPreview(SEALED, KEY, otherId)); // AAD (install id) mismatch
const wrongKey = toBase64(Uint8Array.from({ length: 32 }, (_, i) => 31 - i));
assert.throws(() => decryptSealedPreview(SEALED, wrongKey, INSTALL_ID));
const tampered = fromBase64(SEALED);
tampered[20] ^= 1;
assert.throws(() => decryptSealedPreview(toBase64(tampered), KEY, INSTALL_ID)); // ciphertext
const tag = fromBase64(SEALED);
tag[tag.length - 1] ^= 1;
assert.throws(() => decryptSealedPreview(toBase64(tag), KEY, INSTALL_ID)); // tag
assert.throws(() => decryptSealedPreview(SEALED.slice(0, 30) + '=', KEY, INSTALL_ID), /base64/);
assert.throws(() => decryptSealedPreview(toBase64(new Uint8Array(20)), KEY, INSTALL_ID), /Invalid sealed/);
assert.throws(() => decryptSealedPreview(SEALED, toBase64(new Uint8Array(16)), INSTALL_ID), /preview key/);
assert.throws(() => decryptSealedPreview(SEALED, KEY, 'not-hex'), /install id/);
assert.throws(() => encryptSealedPreview(PRIVATE, KEY, INSTALL_ID, new Uint8Array(8)), /nonce/);
// A sealed JSON value that is not a preview is refused.
assert.throws(() => decryptSealedPreview(encryptSealedPreview(['x'] as never, KEY, INSTALL_ID), KEY, INSTALL_ID), /Invalid preview/);
// Codecs agree with node's.
for (const s of ['', 'a', 'ab', 'abc', 'abcd', 'é漢字🎉', '\u0000\u007f\u0080\u07ff\u0800\uffff']) {
  const bytes = utf8Encode(s);
  assert.deepEqual(Buffer.from(bytes), Buffer.from(s, 'utf8'));
  assert.equal(utf8Decode(bytes), s);
  assert.equal(toBase64(bytes), Buffer.from(s, 'utf8').toString('base64'));
  assert.deepEqual(Buffer.from(fromBase64(toBase64(bytes))), Buffer.from(s, 'utf8'));
}
assert.throws(() => utf8Decode(Uint8Array.from([0xff, 0xfe])));
assert.throws(() => fromBase64('abc'));
assert.throws(() => fromBase64('ab=c'));

// ---- hermate://push-open ----
const reply = buildPushOpenUrl({ kind: 'reply', profile: 'hermate-test', session_id: '20261210_abc' });
assert.equal(reply, 'hermate://push-open?kind=reply&profile=hermate-test&session_id=20261210_abc');
assert.deepEqual(parsePushOpenUrl(reply), { kind: 'reply', profile: 'hermate-test', session_id: '20261210_abc' });
assert.equal(buildPushOpenUrl({}), 'hermate://push-open');
assert.equal(buildPushOpenUrl({ kind: 'reply', profile: '../etc', session_id: 'a b' }), 'hermate://push-open?kind=reply');
assert.equal(parsePushOpenUrl('hermate://auth-complete'), null);
assert.deepEqual(parsePushOpenUrl('hermate://push-open'), {});
assert.deepEqual(parsePushOpenUrl('hermate://push-open?kind=approval&request_id=r%3A1&x=1#frag'), { kind: 'approval', request_id: 'r:1' });
assert.deepEqual(parsePushOpenUrl('hermate://push-open?profile=Evil%2F..&session_id=%E0%A4%A&kind=reply&kind=test'), { kind: 'reply' });
for (const bad of [null, undefined, '', 'hermate://dev-attach', 'https://push-open?kind=reply', 'hermate://push-open/x?kind=reply',
  'hermate://push-open?kind=reply?x']) assert.equal(parsePushOpenUrl(bad), null);

const profiles = [
  { name: 'tsumugi', canonical_session: { id: 'bot-chat-1', resolved_id: 'bot-chat-2' } },
  { name: 'default', canonical_session: { id: 'default-chat-1', resolved_id: 'default-chat-2' } },
  { name: 'hermate-test' },
] as unknown as ProfileRow[];
assert.deepEqual(resolvePushTarget({ kind: 'approval', profile: 'tsumugi', session_id: 's1' }), { screen: 'Inbox', params: { profile: 'tsumugi' } });
assert.deepEqual(resolvePushTarget({ kind: 'clarify' }), { screen: 'Inbox', params: undefined });
assert.deepEqual(resolvePushTarget({ kind: 'test', profile: 'hermate-test' }), { screen: 'Push' });
assert.deepEqual(resolvePushTarget({ kind: 'delivery', profile: 'tsumugi', session_id: 'cron_1' }), { screen: 'BotChat', params: { profile: 'tsumugi' } });
assert.deepEqual(resolvePushTarget({ kind: 'delivery', profile: 'default' }), { screen: 'BotChat', params: { profile: 'default' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'tsumugi', session_id: 'bot-chat-2' }, profiles), { screen: 'BotChat', params: { profile: 'tsumugi' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'tsumugi', session_id: 'bot-chat-1' }, profiles), { screen: 'BotChat', params: { profile: 'tsumugi' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'tsumugi', session_id: 'other' }, profiles), { screen: 'BotChat', params: { profile: 'tsumugi', sessionId: 'other' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'tsumugi', session_id: 'side-chat' }), { screen: 'BotChat', params: { profile: 'tsumugi', sessionId: 'side-chat' } });
// The default profile is just another Agent: canonical → main, side chat → side chat, no profile + session → default.
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'default', session_id: 'default-chat-2' }, profiles), { screen: 'BotChat', params: { profile: 'default' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'default', session_id: 'side-9' }, profiles), { screen: 'BotChat', params: { profile: 'default', sessionId: 'side-9' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'default', session_id: 's9' }), { screen: 'BotChat', params: { profile: 'default', sessionId: 's9' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', session_id: 'default-chat-1' }, profiles), { screen: 'BotChat', params: { profile: 'default' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', session_id: 'orphan' }, profiles), { screen: 'BotChat', params: { profile: 'default', sessionId: 'orphan' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', session_id: 'orphan' }), { screen: 'BotChat', params: { profile: 'default', sessionId: 'orphan' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'tsumugi' }), { screen: 'BotChat', params: { profile: 'tsumugi' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'default' }), { screen: 'BotChat', params: { profile: 'default' } });
assert.deepEqual(resolvePushTarget({ kind: 'delivery' }), { screen: 'Inbox' });
assert.deepEqual(resolvePushTarget({ kind: 'system' }), { screen: 'Inbox' });
assert.deepEqual(resolvePushTarget(parsePushOpenUrl('hermate://push-open?profile=%2E%2E&session_id=..%2F..%2Fx')!), { screen: 'Inbox' });

// ---- TEST_PROFILE_ONLY HTTP write guard ----
const PAIR = '/api/plugins/hermes-mobile-app-connector/pair';
assert(isTestHttpWrite(`${PAIR}?profile=${TEST_PROFILE}`, 'POST'));
assert(isTestHttpWrite(`${PAIR}?profile=${TEST_PROFILE}`, 'delete'));
for (const [path, method] of [
  [`${PAIR}?profile=${TEST_PROFILE}`, 'PUT'], [`${PAIR}?profile=${TEST_PROFILE}`, 'PATCH'],
  [`${PAIR}?profile=default`, 'POST'], [`${PAIR}?profile=default`, 'DELETE'], [PAIR, 'POST'],
  [`${PAIR}?profile=${TEST_PROFILE}&profile=default`, 'POST'], [`${PAIR}?profile=${TEST_PROFILE}x`, 'POST'],
  [`${PAIR}?profile=hermate%2Dtest`, 'POST'], [`${PAIR}/?profile=${TEST_PROFILE}`, 'POST'],
  [`${PAIR}/../../../profiles/default?profile=${TEST_PROFILE}`, 'DELETE'], [`/api/plugins/x/../hermes-mobile-app-connector/pair?profile=${TEST_PROFILE}`, 'POST'],
  [`${PAIR}?profile=${TEST_PROFILE}#x`, 'POST'], [`${PAIR}?profile=${TEST_PROFILE}?x`, 'POST'],
  [`/api/profiles/default?profile=${TEST_PROFILE}`, 'DELETE'], [`/api/write?profile=${TEST_PROFILE}`, 'POST'],
] as const) assert(!isTestHttpWrite(path, method), `${method} ${path}`);

// A client with an HTTP session on a fake gateway (the plugin's /pair routes plus anything else).
const origin = 'https://gw.example.test:8444';
const sent: string[] = [];
let pluginInstalled = true;
let gatewayKey: string | null = null;
let pairStatus = 200;
let operatorRelay: string | null = null; // a relay URL set in the Gateway's config.yaml / env wins over the app's
let lastPairBody: Record<string, unknown> | null = null;
let pairedRelay = 'http://127.0.0.1:9125';
const gatewayFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const path = url.pathname + url.search;
  const method = init?.method ?? 'GET';
  sent.push(`${method} ${path}`);
  assert.equal(init?.credentials, 'omit');
  if (url.pathname !== PAIR || !pluginInstalled) return Response.json({ detail: 'Not Found' }, { status: 404 });
  if (pairStatus !== 200) return Response.json({ detail: 'nope' }, { status: pairStatus });
  const status = () => ({ paired: !!gatewayKey, install_id: gatewayKey && createHash('sha256').update(gatewayKey).digest('hex'),
    relay_url: gatewayKey ? operatorRelay ?? pairedRelay : null, source: gatewayKey ? operatorRelay ? 'config' : 'plugin' : null,
    notifications_ready: !!gatewayKey });
  if (method === 'GET') return Response.json(status());
  assert(init?.signal, 'pair writes carry their own deadline (the plugin may take 15 s to answer)');
  if (method === 'DELETE') { gatewayKey = null; return Response.json(status()); }
  assert.equal(new Headers(init?.headers).get('content-type'), 'application/json');
  const body = JSON.parse(String(init?.body));
  lastPairBody = body;
  pairedRelay = body.relay_url;
  if (body.install_key && gatewayKey && body.install_key !== gatewayKey) return Response.json({ detail: 'conflict' }, { status: 409 });
  gatewayKey = body.install_key ?? gatewayKey ?? 'minted-install-key-0123456789abcdefABCDEF';
  return Response.json({ install_key: gatewayKey, install_id: createHash('sha256').update(gatewayKey!).digest('hex'),
    preview_key: KEY, relay_url: operatorRelay ?? body.relay_url, source: operatorRelay ? 'config' : 'plugin', notifications_ready: true });
}) as typeof fetch;
const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, fetchImpl: gatewayFetch, testProfileOnly: true });
Object.assign(client as object, { session: new GatewaySession(origin, { fetchImpl: gatewayFetch }) });
const prodClient = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, fetchImpl: gatewayFetch });
Object.assign(prodClient as object, { session: new GatewaySession(origin, { fetchImpl: gatewayFetch }) });

const signal = AbortSignal.timeout(5000);
await client.requestHttp(`${PAIR}?profile=${TEST_PROFILE}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"relay_url":"http://127.0.0.1:9125"}', signal });
await client.requestHttp(`${PAIR}?profile=${TEST_PROFILE}`, { method: 'DELETE', signal });
const before = sent.length;
await assert.rejects(client.requestHttp(`${PAIR}?profile=default`, { method: 'POST' }), /Test authority/);
await assert.rejects(client.requestHttp(`${PAIR}?profile=default`, { method: 'DELETE' }), /Test authority/);
await assert.rejects(client.requestHttp(`${PAIR}?profile=${TEST_PROFILE}`, { method: 'PUT' }), /Test authority/);
await assert.rejects(client.requestHttp('/api/write', { method: 'POST' }), /Test authority/);
await assert.rejects(client.requestHttp(`/api/profiles/default?profile=${TEST_PROFILE}`, { method: 'DELETE' }), /Test authority/);
assert.equal(sent.length, before); // nothing refused reached the gateway
// production client (default TEST_PROFILE_ONLY === false) allows pairing default profile
await prodClient.requestHttp(`${PAIR}?profile=default`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"relay_url":"http://127.0.0.1:9125"}', signal });
await prodClient.requestHttp(`${PAIR}?profile=default`, { method: 'DELETE', signal });
sent.length = 0;

// ---- Gateway /pair ----
assert.deepEqual(await getPairStatus(client, TEST_PROFILE), { pluginInstalled: true, paired: false, installId: null, relayUrl: null, source: null, notificationsReady: false });
const minted = await pairGateway(client, TEST_PROFILE, 'http://127.0.0.1:9125');
assert.equal(minted.installKey, 'minted-install-key-0123456789abcdefABCDEF');
assert.equal(minted.installId, createHash('sha256').update(minted.installKey).digest('hex'));
assert.equal(minted.previewKey, KEY);
assert.deepEqual(sent, [`GET ${PAIR}?profile=hermate-test`, `POST ${PAIR}?profile=hermate-test`]);
assert.equal((await pairGateway(client, TEST_PROFILE, 'http://127.0.0.1:9125', minted.installKey)).installKey, minted.installKey);
await assert.rejects(pairGateway(client, TEST_PROFILE, 'http://127.0.0.1:9125', 'other-install-key-0123456789abcdefABCDEF'),
  (e: unknown) => e instanceof PushApiError && e.code === 'conflict');
await assert.rejects(pairGateway(client, 'default', 'http://127.0.0.1:9125'), (e: unknown) => e instanceof PushApiError && e.code === 'test_mode');
await unpairGateway(client, TEST_PROFILE);
assert.equal(gatewayKey, null);
pluginInstalled = false;
assert.deepEqual(await getPairStatus(client, TEST_PROFILE), { pluginInstalled: false });
pluginInstalled = true;
const noSession = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
await assert.rejects(getPairStatus(noSession, TEST_PROFILE), (e: unknown) => e instanceof PushApiError && e.code === 'no_http_session');

assert.equal(defaultRelayUrl(null), 'http://127.0.0.1:9125');
assert.equal(defaultRelayUrl('http://127.0.0.1:9120'), 'http://127.0.0.1:9125');
assert.equal(defaultRelayUrl('https://gw.example.test:8444'), 'https://gw.example.test:8445');
assert.equal(relayUrlProblem('https://gw.example.test:8445/'), null);
assert.equal(relayUrlProblem('http://127.0.0.1:9125'), null);
for (const bad of ['', 'http://gw.example.test:9125', 'https://u:p@gw.example.test', 'https://gw.example.test/?a=1', 'https://gw.example.test/#x', 'ftp://x', 'https://gw example', 'https://ゲート.test'])
  assert.notEqual(relayUrlProblem(bad), null, bad);

// ---- relay device API (the contract of Issue #17's relay/) ----
type Call = { method: string; url: string; auth: string | null; body: unknown; credentials?: RequestCredentials };
const calls: Call[] = [];
const devices = new Map<string, { token: string; prefs: unknown }>();
let relayDown = false;
const relayFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (relayDown) throw new TypeError('Network request failed');
  const url = new URL(String(input));
  const auth = new Headers(init?.headers).get('authorization');
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ method: init?.method ?? 'GET', url: url.pathname, auth, body, credentials: init?.credentials });
  if (!auth?.startsWith('Bearer ')) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const ns = createHash('sha256').update(auth.slice(7)).digest('hex') + ':';
  if (url.pathname === '/devices/register') {
    devices.set(ns + body.device_id, { token: body.fcm_token, prefs: body.prefs });
    return Response.json({ ok: true, install_id: ns.slice(0, -1), device_id: body.device_id, registered_at: '2026-12-10T01:02:03.000Z' });
  }
  const m = /^\/devices\/([^/]+)(\/test)?$/.exec(url.pathname);
  if (m && init?.method === 'DELETE') return Response.json({ ok: true, removed: devices.delete(ns + m[1]) });
  if (m?.[2]) return devices.has(ns + m[1]) ? Response.json({ status: 'ok', sent: 1 }) : Response.json({ error: 'device_not_found' }, { status: 404 });
  return Response.json({ error: 'not_found' }, { status: 404 });
}) as typeof fetch;
const relay = 'http://127.0.0.1:9125/';
const opts = { fetchImpl: relayFetch };
assert.deepEqual(await registerRelayDevice(relay, INSTALL_KEY, { device_id: 'hm-device-1', fcm_token: 'fcm-1', platform: 'android', label: 'Pixel 3',
  prefs: relayPrefsOf({ reply: true, ask: false, routine: true }) }, opts), { registeredAt: '2026-12-10T01:02:03.000Z' });
assert.deepEqual(calls.at(-1), { method: 'POST', url: '/devices/register', auth: `Bearer ${INSTALL_KEY}`, credentials: 'omit',
  body: { device_id: 'hm-device-1', fcm_token: 'fcm-1', platform: 'android', label: 'Pixel 3', prefs: { reply: true, approval: false, routine: true } } });
await sendRelayTestPush(relay, INSTALL_KEY, 'hm-device-1', SEALED, opts);
assert.deepEqual(calls.at(-1)?.body, { sealed: { v: 1, data: SEALED } });
await sendRelayTestPush(relay, INSTALL_KEY, 'hm-device-1', undefined, opts);
assert.deepEqual(calls.at(-1)?.body, {});
await unregisterRelayDevice(relay, INSTALL_KEY, 'hm-device-1', opts);
assert.equal(calls.at(-1)?.method, 'DELETE');
await assert.rejects(sendRelayTestPush(relay, INSTALL_KEY, 'hm-device-1', undefined, opts), (e: unknown) => e instanceof PushApiError && e.code === 'relay_rejected' && e.status === 404);
await assert.rejects(unregisterRelayDevice(relay, INSTALL_KEY, '../x', opts), PushApiError);
relayDown = true;
await assert.rejects(registerRelayDevice(relay, INSTALL_KEY, { device_id: 'hm-device-1', fcm_token: 'f', platform: 'android' }, opts),
  (e: unknown) => e instanceof PushApiError && e.code === 'relay_unreachable' && !String(e.message).includes(INSTALL_KEY));
relayDown = false;
const slow = (async (_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_r, reject) =>
  init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as typeof fetch;
await assert.rejects(unregisterRelayDevice(relay, INSTALL_KEY, 'hm-device-1', { fetchImpl: slow, timeoutMs: 20 }), (e: unknown) => e instanceof PushApiError && e.code === 'relay_unreachable');

// ---- D-Push flows over fakes ----
let saved: PushCredentials | null = null;
let nativeConfig: [string, string, boolean] | null = null;
let permission: 'granted' | 'denied' | 'undetermined' = 'undetermined';
let grant = true;
let fcmFails = false;
let fcmFetches = 0;
const prefs = { notifications: { reply: true, ask: true, routine: false }, pushPreviewEnabled: true };
const deps = (c: PushDeps['client'] = client, gw: string | null = c === noSession ? null : origin): PushDeps => ({
  client: c, profile: TEST_PROFILE, fetchImpl: relayFetch, origin: () => gw, username: () => gw ? 'alice' : null,
  store: { load: async () => saved, save: async (v) => { saved = v; }, clear: async () => { saved = null; } },
  native: { clearMutedProfiles: async () => {}, setConfig: async (k, id, on) => { nativeConfig = [k, id, on]; }, clearConfig: async () => { nativeConfig = null; } },
  device: {
    permission: async () => permission,
    requestPermission: async () => (permission = grant ? 'granted' : 'denied'),
    fcmToken: async () => { fcmFetches++; if (fcmFails) throw Error('Firebase not configured'); return 'fcm-token-1'; },
    label: () => 'Pixel 3',
    randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 255),
  },
  prefs: () => prefs,
});
gatewayKey = null;
assert.deepEqual(await checkPush(deps()), { phase: 'off', creds: null });
assert.deepEqual(await checkPush(deps(noSession)), { phase: 'signin', creds: null, error: 'no_http_session' });
pluginInstalled = false;
assert.deepEqual(await checkPush(deps()), { phase: 'plugin', creds: null });
assert.equal((await enablePush(deps(), relay)).phase, 'plugin');
pluginInstalled = true;
permission = 'undetermined';
grant = false;
assert.deepEqual(await enablePush(deps(), relay), { phase: 'perm', creds: null });
assert.equal((await checkPush(deps())).phase, 'perm'); // denied, not paired
grant = true;
fcmFails = true;
assert.deepEqual(await enablePush(deps(), relay), { phase: 'off', creds: null, error: 'fcm_unavailable' });
fcmFails = false;
assert.equal((await enablePush(deps(noSession), relay)).phase, 'signin');
relayDown = true;
assert.deepEqual(await enablePush(deps(), relay), { phase: 'off', creds: null, error: 'relay_unreachable' });
relayDown = false;
operatorRelay = 'https://relay.other.test';
assert.deepEqual(await enablePush(deps(), relay), { phase: 'off', creds: null, error: 'relay_mismatch' });
assert.equal(calls.filter((c) => c.url === '/devices/register' && (c.body as { fcm_token?: string }).fcm_token === 'fcm-token-1').length, 0);
operatorRelay = null;
const on = await enablePush(deps(), relay);
assert.equal(on.phase, 'ok');
assert.equal(on.creds?.installKey, gatewayKey);
assert.equal(on.creds?.installId, createHash('sha256').update(gatewayKey!).digest('hex'));
assert.equal(on.creds?.deviceId, 'hm-030a11181f262d343b424950575e656c');
assert.equal(on.creds?.registeredAt, '2026-12-10T01:02:03.000Z');
assert.equal(on.creds?.origin, origin);
assert.equal(on.creds?.relayUrl, 'http://127.0.0.1:9125');
assert.deepEqual(saved, on.creds);
assert.deepEqual(nativeConfig, [KEY, on.creds!.installId, true]);
assert.deepEqual(devices.get(`${on.creds!.installId}:${on.creds!.deviceId}`), { token: 'fcm-token-1', prefs: { reply: true, approval: true, routine: false } });
assert.deepEqual(await checkPush(deps()), { phase: 'ok', creds: on.creds });
assert.deepEqual(await checkPush(deps(noSession)), { phase: 'signin', creds: null, error: 'no_http_session' });
assert.equal(on.creds?.username, 'alice');
const bob = { ...deps(), username: () => 'bob' };
assert.equal((await checkPush(bob)).creds, null);
assert.equal(await syncRelayDevice(bob), null);
permission = 'denied';
assert.equal((await checkPush(deps())).phase, 'perm');
permission = 'granted';
operatorRelay = 'https://relay.other.test'; // the Gateway's config now sends elsewhere: this device gets nothing
assert.deepEqual(await checkPush(deps()), { phase: 'off', creds: on.creds, error: 'relay_mismatch' });
operatorRelay = null;
// Signed in to another Gateway while the token was being fetched: nothing is sent.
const posts = sent.filter((x) => x.startsWith('POST')).length;
let gw = origin;
const racing = { ...deps(), origin: () => gw, device: { ...deps().device, fcmToken: async () => { gw = 'https://other-gw.example.test:8444'; return 'fcm-token-1'; } } };
assert.deepEqual(await enablePush(racing, relay), { phase: 'off', creds: null, error: 'gateway' });
assert.equal(sent.filter((x) => x.startsWith('POST')).length, posts);

// Test notification: sealed with the preview key when previews are on, plain otherwise.
await sendTestPush(deps(), on.creds!);
const testBody = calls.at(-1)?.body as { sealed: { v: number; data: string } };
assert.equal(testBody.sealed.v, 1);
assert.deepEqual(decryptSealedPreview(testBody.sealed.data, KEY, on.creds!.installId).hermes, { kind: 'test', profile: TEST_PROFILE });
prefs.pushPreviewEnabled = false;
await sendTestPush(deps(), on.creds!);
assert.deepEqual(calls.at(-1)?.body, {});

// Prefs re-sync is an upsert of the same device; a token FCM reported is used as is (no re-fetch → no loop).
prefs.notifications.reply = false;
const fetched = fcmFetches;
assert.equal(await syncRelayDevice(deps(), 'fcm-token-2'), 'fcm-token-2');
assert.equal(fcmFetches, fetched);
assert.equal((calls.at(-1)?.body as { fcm_token: string }).fcm_token, 'fcm-token-2');
assert.equal(await syncRelayDevice(deps()), 'fcm-token-1');
assert.deepEqual(calls.at(-1)?.body, { device_id: on.creds!.deviceId, fcm_token: 'fcm-token-1', platform: 'android', label: 'Pixel 3',
  prefs: { reply: false, approval: true, routine: false } });

// A register that lands after sign-out, during a demo, is undone only once the demo is over (no relay call from it).
let started!: () => void, land!: () => void;
const fetching = new Promise<void>((r) => { started = r; }), gate = new Promise<void>((r) => { land = r; });
const late = syncRelayDevice({ ...deps(), fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
  started(); await gate; return relayFetch(input, init);
}) as typeof fetch });
await fetching;
const leaveDemo = enterDemoAccount();
land();
await new Promise((r) => setTimeout(r, 10));
assert.equal(calls.at(-1)?.method, 'POST');
leaveDemo();
assert.equal(await late, null);
assert.equal(calls.at(-1)?.method, 'DELETE');
assert(!devices.has(`${on.creds!.installId}:${on.creds!.deviceId}`));
assert.equal(await syncRelayDevice(deps()), 'fcm-token-1'); // registered again for the checks below

// The Gateway was re-paired elsewhere with another key: the stored key conflicts, so the Gateway's key is adopted.
gatewayKey = 'rotated-install-key-0123456789abcdefABCDEF';
assert.equal((await checkPush(deps())).phase, 'off');
const adopted = await enablePush(deps(), relay);
assert.equal(adopted.phase, 'ok');
assert.equal(adopted.creds?.installKey, gatewayKey);
assert.equal(adopted.creds?.deviceId, on.creds!.deviceId);
assert(!devices.has(`${on.creds!.installId}:${on.creds!.deviceId}`)); // the old install's registration was removed

// Credentials from another Gateway are never offered to this one (a fresh key is minted instead).
const elsewhere = 'https://other-gw.example.test:8444';
assert.deepEqual(await checkPush(deps(client, elsewhere)), { phase: 'off', creds: null });
gatewayKey = null;
const moved = await enablePush(deps(client, elsewhere), relay);
assert.equal(moved.phase, 'ok');
assert.equal(lastPairBody?.install_key, undefined);
assert.equal(moved.creds?.origin, elsewhere);
assert.notEqual(moved.creds?.installKey, adopted.creds?.installKey);
assert(!devices.has(`${adopted.creds!.installId}:${adopted.creds!.deviceId}`));

// Stop: local wipe even when the relay is down (reported); the Gateway remains paired.
relayDown = true;
assert.deepEqual(await stopPushDevice(deps(client, elsewhere)), { phase: 'off', creds: null, error: 'relay_unreachable' });
relayDown = false;
assert.equal(saved, null);
assert.equal(nativeConfig, null);
assert.equal(gatewayKey, moved.creds!.installKey);
await syncRelayDevice(deps()); // not paired: no-op
assert.deepEqual(await unpairPushGateway(deps(client, elsewhere)), { phase: 'off', creds: null, error: undefined });
assert.equal(gatewayKey, null);

// No secret ever shows up in an error message.
for (const e of [new PushApiError('auth', 401), new PushApiError('relay_rejected', 500)]) assert(!e.message.includes(INSTALL_KEY));

console.log('push client: ok');
