// bun poc/test-push-client.ts — push (Phase 2A-2) without a device or network: preview crypto against a vector made by
// Python `cryptography` exactly as hermes-mobile-app-connector push/privacy.py seals it, hermate://push-open links,
// the TEST_PROFILE_ONLY HTTP write guard, and the Gateway /pair + /setup + relay device API and D-Push flows on fakes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { HermesClient, isTestHttpWrite, TEST_PROFILE } from '../src/hermes/transport/client';
import { GatewaySession } from '../src/hermes/transport/session';
import { enterDemoAccount, switchAccount } from '../src/storage/account-data';
import {
  decryptSealedPreview, encryptSealedPreview, fromBase64, toBase64, utf8Decode, utf8Encode,
} from '../src/hermes/push/crypto';
import { buildPushOpenUrl, parsePushOpenUrl, resolvePushTarget } from '../src/hermes/push/deep-link';
import {
  getPairStatus, getPluginSetup, pairGateway, PushApiError, registerRelayDevice, relayPrefsOf, RELAY_URL,
  sendRelayTestPush, unpairGateway, unregisterRelayDevice,
} from '../src/hermes/push/api';
import {
  checkPush, enablePush, repairPush, stopPushDevice, unpairPushGateway, sendTestPush, syncRelayDevice,
  type PushCredentials, type PushDeps,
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
const approval = resolvePushTarget(parsePushOpenUrl('hermate://push-open?kind=approval&profile=tsumugi&session_id=s1&request_id=req1')!);
const inboxParams = { profile: 'tsumugi', open: { kind: 'approval', session_id: 's1', request_id: 'req1' } };
assert.equal(approval.screen, 'Inbox');
assert.deepEqual(approval.params, inboxParams);
assert.deepEqual(resolvePushTarget({ kind: 'clarify', request_id: '../bad' }), { screen: 'Inbox', params: { open: { kind: 'clarify' } } });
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

// Fixed relay default: override only at build time with EXPO_PUBLIC_HERMATE_RELAY_URL.
assert.equal(RELAY_URL, 'https://hermate-push.quarterlambda.com');

// ---- TEST_PROFILE_ONLY HTTP write guard ----
const PAIR = '/api/plugins/hermes-mobile-app-connector/pair';
const SETUP = '/api/plugins/hermes-mobile-app-connector/setup';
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

// A client with an HTTP session on a fake gateway (the plugin's /pair and /setup routes plus anything else).
const origin = 'https://gw.example.test:8444';
const sent: string[] = [];
let pluginInstalled = true;
let setupProfiles: string[] | null = ['default', 'tsumugi', 'hana', 'hermate-test'];
let setupVersion = '2.0.4';
let gatewayDown = false;
let writeDelayMs = 0;
let inFlightWrites = 0, maxInFlightWrites = 0;
let onWrite: ((profile: string, method: string) => void) | null = null;
let lastPairBody: Record<string, unknown> | null = null;
type FakeProfile = {
  key: string | null;
  relay: string | null;
  operatorKey: string | null;
  operatorRelay: string | null;
  environment?: boolean;
  failGet?: number | 'down';
  failDelete?: number;
};
const gateway = new Map<string, FakeProfile>();
const profileOf = (name: string): FakeProfile => {
  let p = gateway.get(name);
  if (!p) { p = { key: null, relay: null, operatorKey: null, operatorRelay: null }; gateway.set(name, p); }
  return p;
};
const resetGateway = () => {
  gateway.clear();
  pluginInstalled = true;
  setupProfiles = ['default', 'tsumugi', 'hana', 'hermate-test'];
  setupVersion = '2.0.4';
  gatewayDown = false;
  writeDelayMs = 0;
  inFlightWrites = maxInFlightWrites = 0;
  onWrite = null;
};
const effectiveKey = (p: FakeProfile) => p.operatorKey ?? p.key;
const effectiveRelay = (p: FakeProfile) => p.operatorRelay ?? p.relay;
const gatewayStatus = (name: string) => {
  const p = profileOf(name);
  const key = effectiveKey(p), relay = effectiveRelay(p);
  const paired = !!(key && relay);
  const operator = !!(p.operatorKey || p.operatorRelay);
  return {
    paired,
    install_id: key ? createHash('sha256').update(key).digest('hex') : null,
    relay_url: relay ?? null,
    source: operator ? (p.environment ? 'environment' : 'config') : paired ? 'plugin' : null,
    notifications_ready: paired,
  };
};
const gatewayPairResult = (name: string) => {
  const p = profileOf(name);
  const key = effectiveKey(p)!;
  return {
    install_key: key,
    install_id: createHash('sha256').update(key).digest('hex'),
    preview_key: KEY,
    relay_url: effectiveRelay(p)!,
    source: p.operatorKey || p.operatorRelay ? (p.environment ? 'environment' : 'config') : 'plugin',
    notifications_ready: true,
  };
};
const gatewayFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const path = url.pathname + url.search;
  const method = init?.method ?? 'GET';
  sent.push(`${method} ${path}`);
  assert.equal(init?.credentials, 'omit');
  if (gatewayDown) throw new TypeError('Network request failed');
  if (url.pathname === SETUP) {
    if (method !== 'GET' || !pluginInstalled || setupProfiles === null) return Response.json({ detail: 'Not Found' }, { status: 404 });
    return Response.json({ protocol_version: 2, plugin_version: setupVersion, state: 'ready', profiles: setupProfiles });
  }
  if (url.pathname !== PAIR || !pluginInstalled) return Response.json({ detail: 'Not Found' }, { status: 404 });
  const profile = url.searchParams.get('profile') ?? '';
  const p = profileOf(profile);
  if (method === 'GET') {
    if (p.failGet === 'down') throw new TypeError('Network request failed');
    if (typeof p.failGet === 'number') return Response.json({ detail: 'nope' }, { status: p.failGet });
    return Response.json(gatewayStatus(profile));
  }
  assert(init?.signal, 'pair writes carry their own deadline (the plugin may take 15 s to answer)');
  inFlightWrites++;
  maxInFlightWrites = Math.max(maxInFlightWrites, inFlightWrites);
  try {
    if (writeDelayMs) await new Promise((resolve) => setTimeout(resolve, writeDelayMs));
    onWrite?.(profile, method);
    if (method === 'DELETE') {
      if (p.failDelete) return Response.json({ detail: 'nope' }, { status: p.failDelete });
      p.key = null;
      p.relay = null;
      return Response.json(gatewayStatus(profile));
    }
    assert.equal(method, 'POST');
    assert.equal(new Headers(init?.headers).get('content-type'), 'application/json');
    const body = JSON.parse(String(init?.body));
    lastPairBody = body;
    const provided = typeof body.install_key === 'string' ? body.install_key : null;
    if (provided && p.operatorKey && provided !== p.operatorKey) return Response.json({ detail: 'conflict' }, { status: 409 });
    if (provided && p.key && provided !== p.key) return Response.json({ detail: 'conflict' }, { status: 409 });
    if (!p.operatorKey) p.key = provided ?? p.key ?? 'minted-install-key-0123456789abcdefABCDEF';
    if (!p.operatorRelay) p.relay = typeof body.relay_url === 'string' ? body.relay_url : p.relay;
    return Response.json(gatewayPairResult(profile));
  } finally {
    inFlightWrites--;
  }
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

// ---- Gateway /pair and /setup ----
resetGateway();
assert.deepEqual(await getPluginSetup(client), { pluginVersion: '2.0.4', profiles: ['default', 'tsumugi', 'hana', 'hermate-test'] });
setupProfiles = null;
assert.equal(await getPluginSetup(client), null);
resetGateway();
assert.deepEqual(await getPairStatus(client, TEST_PROFILE), { pluginInstalled: true, paired: false, installId: null, relayUrl: null, source: null, notificationsReady: false });
const minted = await pairGateway(client, TEST_PROFILE, RELAY_URL);
assert.equal(minted.installKey, 'minted-install-key-0123456789abcdefABCDEF');
assert.equal(minted.installId, createHash('sha256').update(minted.installKey).digest('hex'));
assert.equal(minted.previewKey, KEY);
sent.length = 0;
assert.equal((await pairGateway(client, TEST_PROFILE, RELAY_URL, minted.installKey)).installKey, minted.installKey);
assert.deepEqual(sent, [`POST ${PAIR}?profile=hermate-test`]);
sent.length = 0;
await assert.rejects(pairGateway(client, TEST_PROFILE, RELAY_URL, 'other-install-key-0123456789abcdefABCDEF'),
  (e: unknown) => e instanceof PushApiError && e.code === 'conflict');
await assert.rejects(pairGateway(client, 'default', RELAY_URL), (e: unknown) => e instanceof PushApiError && e.code === 'test_mode');
await unpairGateway(client, TEST_PROFILE);
assert.equal(profileOf(TEST_PROFILE).key, null);
pluginInstalled = false;
assert.deepEqual(await getPairStatus(client, TEST_PROFILE), { pluginInstalled: false });
pluginInstalled = true;
const noSession = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
await assert.rejects(getPairStatus(noSession, TEST_PROFILE), (e: unknown) => e instanceof PushApiError && e.code === 'no_http_session');

// ---- relay device API (the contract of Issue #17's relay/) ----
type Call = { method: string; origin: string; url: string; auth: string | null; body: unknown; credentials?: RequestCredentials };
const calls: Call[] = [];
const devices = new Map<string, { token: string; prefs: unknown }>();
let relayDown = false;
const relayOrigin = new URL(RELAY_URL).origin;
const relayKey = (relayUrl: string, installKey: string, deviceId: string) =>
  `${new URL(relayUrl).origin}|${createHash('sha256').update(installKey).digest('hex')}:${deviceId}`;
const relayFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (relayDown) throw new TypeError('Network request failed');
  const url = new URL(String(input));
  const auth = new Headers(init?.headers).get('authorization');
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ method: init?.method ?? 'GET', origin: url.origin, url: url.pathname, auth, body, credentials: init?.credentials });
  if (!auth?.startsWith('Bearer ')) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const ns = createHash('sha256').update(auth.slice(7)).digest('hex') + ':';
  const key = (id: string) => `${url.origin}|${ns}${id}`;
  if (url.pathname === '/devices/register') {
    devices.set(key(body.device_id), { token: body.fcm_token, prefs: body.prefs });
    return Response.json({ ok: true, install_id: ns.slice(0, -1), device_id: body.device_id, registered_at: '2026-12-10T01:02:03.000Z' });
  }
  const m = /^\/devices\/([^/]+)(\/test)?$/.exec(url.pathname);
  if (m && init?.method === 'DELETE') return Response.json({ ok: true, removed: devices.delete(key(m[1])) });
  if (m?.[2]) return devices.has(key(m[1])) ? Response.json({ status: 'ok', sent: 1 }) : Response.json({ error: 'device_not_found' }, { status: 404 });
  return Response.json({ error: 'not_found' }, { status: 404 });
}) as typeof fetch;
const relay = RELAY_URL + '/';
const opts = { fetchImpl: relayFetch };
assert.deepEqual(await registerRelayDevice(relay, INSTALL_KEY, { device_id: 'hm-device-1', fcm_token: 'fcm-1', platform: 'android', label: 'Pixel 3',
  prefs: relayPrefsOf({ reply: true, ask: false, routine: true }) }, opts), { registeredAt: '2026-12-10T01:02:03.000Z' });
assert.deepEqual(calls.at(-1), { method: 'POST', origin: relayOrigin, url: '/devices/register', auth: `Bearer ${INSTALL_KEY}`, credentials: 'omit',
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
calls.length = 0;
devices.clear();
let saved: PushCredentials | null = null;
let nativeConfig: [string, string, boolean] | null = null;
let permission: 'granted' | 'denied' | 'undetermined' = 'undetermined';
let grant = true;
let fcmFails = false;
let fcmFetches = 0;
let fcmToken = 'fcm-token-1';
const prefs = { notifications: { reply: true, ask: true, routine: false }, pushPreviewEnabled: true };
const makeDeps = (c: PushDeps['client'], profile: string, username: string | null, gw: string | null): PushDeps => ({
  client: c, profile, fetchImpl: relayFetch, origin: () => gw, username: () => username,
  store: { load: async () => saved, save: async (v) => { saved = v; }, clear: async () => { saved = null; } },
  native: { clearMutedProfiles: async () => {}, setConfig: async (k, id, on) => { nativeConfig = [k, id, on]; }, clearConfig: async () => { nativeConfig = null; } },
  device: {
    permission: async () => permission,
    requestPermission: async () => (permission = grant ? 'granted' : 'denied'),
    fcmToken: async () => { fcmFetches++; if (fcmFails) throw Error('Firebase not configured'); return fcmToken; },
    label: () => 'Pixel 3',
    randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 255),
  },
  prefs: () => prefs,
});
const deps = (c: PushDeps['client'] = client, gw: string | null = c === noSession ? null : origin): PushDeps =>
  makeDeps(c, TEST_PROFILE, gw ? 'alice' : null, gw);

resetGateway();
assert.deepEqual(await checkPush(deps()), { phase: 'off', creds: null });
assert.deepEqual(await checkPush(deps(noSession)), { phase: 'signin', creds: null, error: 'no_http_session' });
pluginInstalled = false;
assert.deepEqual(await checkPush(deps()), { phase: 'plugin', creds: null });
assert.deepEqual(await enablePush(deps()), { phase: 'plugin', creds: null });
pluginInstalled = true;
permission = 'undetermined';
grant = false;
assert.deepEqual(await enablePush(deps()), { phase: 'perm', creds: null });
assert.equal((await checkPush(deps())).phase, 'perm'); // denied, not paired
grant = true;
fcmFails = true;
assert.deepEqual(await enablePush(deps()), { phase: 'off', creds: null, error: 'fcm_unavailable' });
fcmFails = false;
assert.equal((await enablePush(deps(noSession))).phase, 'signin');
relayDown = true;
assert.deepEqual(await enablePush(deps()), { phase: 'off', creds: null, error: 'relay_unreachable' });
relayDown = false;
profileOf(TEST_PROFILE).operatorRelay = 'https://relay.other.test';
assert.deepEqual(await enablePush(deps()), { phase: 'off', creds: null, error: 'relay_mismatch' });
assert.equal(calls.filter((c) => c.url === '/devices/register' && (c.body as { fcm_token?: string }).fcm_token === 'fcm-token-1').length, 0);
profileOf(TEST_PROFILE).operatorRelay = null;
const on = await enablePush(deps());
assert.equal(on.phase, 'ok');
assert.deepEqual(on.server, { pluginVersion: '2.0.4', paired: 1, total: 1 });
assert.equal(on.creds?.installKey, profileOf(TEST_PROFILE).key);
assert.equal(on.creds?.installId, createHash('sha256').update(profileOf(TEST_PROFILE).key!).digest('hex'));
assert.equal(on.creds?.deviceId, 'hm-030a11181f262d343b424950575e656c');
assert.equal(on.creds?.registeredAt, '2026-12-10T01:02:03.000Z');
assert.equal(on.creds?.origin, origin);
assert.equal(on.creds?.relayUrl, RELAY_URL);
assert.equal(on.creds?.username, 'alice');
assert.deepEqual(saved, on.creds);
assert.deepEqual(nativeConfig, [KEY, on.creds!.installId, true]);
assert.deepEqual(devices.get(relayKey(on.creds!.relayUrl, on.creds!.installKey, on.creds!.deviceId)), { token: 'fcm-token-1', prefs: { reply: true, approval: true, routine: false } });
assert.deepEqual(await checkPush(deps()), { phase: 'ok', creds: on.creds, server: { pluginVersion: '2.0.4', paired: 1, total: 1 } });
assert.deepEqual(await checkPush(deps(noSession)), { phase: 'signin', creds: null, error: 'no_http_session' });
const bob = { ...deps(), username: () => 'bob' };
assert.equal((await checkPush(bob)).creds, null);
assert.equal(await syncRelayDevice(bob), null);
permission = 'denied';
assert.equal((await checkPush(deps())).phase, 'perm');
permission = 'granted';
profileOf(TEST_PROFILE).operatorRelay = 'https://relay.other.test'; // the Gateway's config now sends elsewhere: this device gets nothing
assert.deepEqual(await checkPush(deps()), { phase: 'off', creds: on.creds, error: 'relay_mismatch' });
profileOf(TEST_PROFILE).operatorRelay = null;
// Signed in to another Gateway while the token was being fetched: nothing is sent.
const posts = sent.filter((x) => x.startsWith('POST ' + PAIR)).length;
let gw = origin;
const racing = { ...deps(), origin: () => gw, device: { ...deps().device, fcmToken: async () => { gw = 'https://other-gw.example.test:8444'; return 'fcm-token-1'; } } };
assert.deepEqual(await enablePush(racing), { phase: 'off', creds: null, error: 'gateway' });
assert.equal(sent.filter((x) => x.startsWith('POST ' + PAIR)).length, posts);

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
const previousDevice = saved;
saved = null; // sign-out removed local credentials before the relay request completed
const leaveDemo = enterDemoAccount();
land();
await new Promise((r) => setTimeout(r, 10));
assert.equal(calls.at(-1)?.method, 'POST');
leaveDemo();
assert.equal(await late, null);
assert.equal(calls.at(-1)?.method, 'DELETE');
assert(!devices.has(relayKey(on.creds!.relayUrl, on.creds!.installKey, on.creds!.deviceId)));
saved = previousDevice;
assert.equal(await syncRelayDevice(deps()), 'fcm-token-1'); // registered again for the checks below

// A repair reuses the existing installation. A switch before its relay response is not a stop.
const repairBefore = calls.length;
const repairDuringSwitch = await repairPush({ ...deps(), fetchImpl: (async (input, init) => {
  const response = await relayFetch(input, init);
  if (init?.method === 'POST') await switchAccount(null);
  return response;
}) as typeof fetch });
assert.equal(repairDuringSwitch.phase, 'off');
assert.equal(calls.slice(repairBefore).some(c => c.method === 'DELETE'), false);
assert(devices.has(relayKey(saved!.relayUrl, saved!.installKey, saved!.deviceId)));

// The Gateway was re-paired elsewhere with another key: the stored key conflicts, so the Gateway's key is adopted.
profileOf(TEST_PROFILE).key = 'rotated-install-key-0123456789abcdefABCDEF';
assert.equal((await checkPush(deps())).phase, 'off');
const adopted = await enablePush(deps());
assert.equal(adopted.phase, 'ok');
assert.equal(adopted.creds?.installKey, profileOf(TEST_PROFILE).key);
assert.equal(adopted.creds?.deviceId, on.creds!.deviceId);
assert(!devices.has(relayKey(on.creds!.relayUrl, on.creds!.installKey, on.creds!.deviceId))); // the old install's registration was removed
assert(devices.has(relayKey(adopted.creds!.relayUrl, adopted.creds!.installKey, adopted.creds!.deviceId)));

// Credentials from another Gateway are never offered to this one (a fresh key is minted instead).
const elsewhere = 'https://other-gw.example.test:8444';
assert.deepEqual(await checkPush(deps(client, elsewhere)), { phase: 'off', creds: null });
profileOf(TEST_PROFILE).key = null;
profileOf(TEST_PROFILE).relay = null;
const moved = await enablePush(deps(client, elsewhere));
assert.equal(moved.phase, 'ok');
assert.equal(lastPairBody?.install_key, undefined);
assert.equal(moved.creds?.origin, elsewhere);
assert.notEqual(moved.creds?.installKey, adopted.creds?.installKey);
assert(!devices.has(relayKey(adopted.creds!.relayUrl, adopted.creds!.installKey, adopted.creds!.deviceId)));

// Stop: local wipe even when the relay is down (reported); the Gateway remains paired.
relayDown = true;
assert.deepEqual(await stopPushDevice(deps(client, elsewhere)), { phase: 'off', creds: null, error: 'relay_unreachable' });
relayDown = false;
assert.equal(saved, null);
assert.equal(nativeConfig, null);
assert.equal(profileOf(TEST_PROFILE).key, moved.creds!.installKey);
await syncRelayDevice(deps()); // not paired: no-op
assert.deepEqual(await unpairPushGateway(deps(client, elsewhere)), { phase: 'off', creds: null, error: undefined });
assert.equal(profileOf(TEST_PROFILE).key, null);

// No secret ever shows up in an error message.
for (const e of [new PushApiError('auth', 401), new PushApiError('relay_rejected', 500)]) assert(!e.message.includes(INSTALL_KEY));

// ---- multi-profile pairing ----
const resetAll = () => {
  resetGateway();
  saved = null;
  nativeConfig = null;
  permission = 'granted';
  grant = true;
  fcmFails = false;
  fcmFetches = 0;
  fcmToken = 'fcm-token-1';
  prefs.notifications = { reply: true, ask: true, routine: false };
  prefs.pushPreviewEnabled = true;
  calls.length = 0;
  devices.clear();
  relayDown = false;
  sent.length = 0;
};
const prodDeps = (opts: { snap?: string[]; refresh?: string[]; profile?: string; username?: string; noRefresh?: boolean; refreshFails?: boolean } = {}) => makeDeps({
  requestHttp: prodClient.requestHttp.bind(prodClient),
  getSnapshot: () => ({ profiles: (opts.snap ?? []).map((name) => ({ name })) }),
  ...(opts.noRefresh ? {} : {
    refreshProfiles: async () => {
      if (opts.refreshFails) throw Error('profiles unavailable');
      return (opts.refresh ?? []).map((name) => ({ name }));
    },
  }),
} as unknown as PushDeps['client'], opts.profile ?? 'default', opts.username ?? 'alice', origin);
const pairWriteProfile = (line: string) => /profile=([^&]+)/.exec(line)?.[1] ?? null;

// All target profiles get one key and relay; repair re-verifies permission, sends the current token and rewrites native config.
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana'];
const multi = prodDeps({ snap: ['default', 'tsumugi', 'hana'] });
const multiStart = await enablePush(multi);
assert.equal(multiStart.phase, 'ok');
assert.equal(multiStart.creds?.profile, 'default');
assert.deepEqual(multiStart.server, { pluginVersion: '2.0.4', paired: 3, total: 3 });
const sharedKey = profileOf('default').key!;
for (const name of ['default', 'tsumugi', 'hana']) {
  assert.equal(profileOf(name).key, sharedKey);
  assert.equal(profileOf(name).relay, RELAY_URL);
  assert.deepEqual(await getPairStatus(prodClient, name), {
    pluginInstalled: true, paired: true, installId: multiStart.creds!.installId, relayUrl: RELAY_URL, source: 'plugin', notificationsReady: true,
  });
}
assert.deepEqual(await checkPush(multi), { phase: 'ok', creds: multiStart.creds, server: { pluginVersion: '2.0.4', paired: 3, total: 3 } });
fcmToken = 'fcm-token-2';
permission = 'undetermined';
grant = true;
nativeConfig = null;
fcmFetches = 0;
prefs.pushPreviewEnabled = false;
prefs.notifications.routine = true;
const repaired = await repairPush(multi);
assert.equal(permission, 'granted');
assert.equal(fcmFetches, 1);
assert.deepEqual(repaired.server, { pluginVersion: '2.0.4', paired: 3, total: 3 });
assert.deepEqual(nativeConfig, [KEY, multiStart.creds!.installId, false]);
assert.equal((calls.at(-1)?.body as { fcm_token: string }).fcm_token, 'fcm-token-2');
assert.deepEqual((calls.at(-1)?.body as { prefs: unknown }).prefs, { reply: true, approval: true, routine: true });

// 409 on another profile: delete its stored pairing and retry with the unified key.
resetAll();
setupProfiles = ['default', 'tsumugi'];
profileOf('default').key = 'primary-install-key-0123456789abcdefABCDEF';
profileOf('default').relay = RELAY_URL;
profileOf('tsumugi').key = 'other-install-key-0123456789abcdefABCDEF';
profileOf('tsumugi').relay = 'https://other-relay.example.test';
const aligned = await enablePush(prodDeps({ snap: ['default', 'tsumugi'] }));
assert.deepEqual(aligned.server, { pluginVersion: '2.0.4', paired: 2, total: 2 });
assert.equal(profileOf('tsumugi').key, profileOf('default').key);
assert.equal(profileOf('tsumugi').relay, RELAY_URL);
assert.deepEqual(sent.filter((line) => line.includes('profile=tsumugi') && (line.startsWith('POST ') || line.startsWith('DELETE '))), [
  `POST ${PAIR}?profile=tsumugi`, `DELETE ${PAIR}?profile=tsumugi`, `POST ${PAIR}?profile=tsumugi`,
]);

// Profiles whose operator config pins another relay (config or environment) are never written to; enable is ok but incomplete.
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana', 'locked', 'envlocked'];
profileOf('hana').operatorKey = 'operator-install-key-0123456789abcdefABCDEF';
profileOf('hana').operatorRelay = 'https://operator.relay.example.test';
profileOf('locked').operatorRelay = 'https://operator.relay.example.test';
profileOf('envlocked').operatorKey = 'environment-install-key-0123456789abcdef';
profileOf('envlocked').operatorRelay = 'https://env.relay.example.test';
profileOf('envlocked').environment = true;
const partial = await enablePush(prodDeps({ snap: ['default', 'tsumugi', 'hana', 'locked', 'envlocked'] }));
assert.equal(partial.phase, 'ok');
assert.deepEqual(partial.server, { pluginVersion: '2.0.4', paired: 2, total: 5 });
assert.equal(profileOf('tsumugi').key, profileOf('default').key);
for (const name of ['hana', 'locked', 'envlocked']) {
  assert(!sent.some((line) => (line.startsWith('POST ') || line.startsWith('DELETE ')) && line.includes(`profile=${name}`)), `no writes to ${name}`);
}
assert.deepEqual(await checkPush(prodDeps({ snap: ['default', 'tsumugi', 'hana', 'locked', 'envlocked'] })), {
  phase: 'ok', creds: partial.creds, server: { pluginVersion: '2.0.4', paired: 2, total: 5 },
});

// An operator-pinned primary relay fails with relay_mismatch before any POST (and never registers this device).
resetAll();
setupProfiles = ['default', 'tsumugi'];
profileOf('default').operatorKey = 'operator-install-key-0123456789abcdefABCDEF';
profileOf('default').operatorRelay = 'https://operator.relay.example.test';
const lockedPrimary = await enablePush(prodDeps({ snap: ['default', 'tsumugi'] }));
assert.deepEqual(lockedPrimary, { phase: 'off', creds: null, error: 'relay_mismatch' });
assert(!sent.some((line) => line.startsWith('POST ') || line.startsWith('DELETE ')));
assert.equal(calls.length, 0);
assert.equal(devices.size, 0);

// No own key and an unpaired primary adopts an existing key from another non-skipped profile instead of minting one.
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana'];
const adoptedKey = 'existing-install-key-0123456789abcdefABCDEF';
profileOf('tsumugi').key = adoptedKey;
profileOf('tsumugi').relay = 'https://old-relay.example.test';
const adoptedMulti = await enablePush(prodDeps({ snap: ['default', 'tsumugi', 'hana'] }));
assert.equal(adoptedMulti.phase, 'ok');
assert.deepEqual(adoptedMulti.server, { pluginVersion: '2.0.4', paired: 3, total: 3 });
assert.equal(adoptedMulti.creds?.installKey, adoptedKey);
assert.equal(adoptedMulti.creds?.installId, createHash('sha256').update(adoptedKey).digest('hex'));
for (const name of ['default', 'tsumugi', 'hana']) {
  assert.equal(profileOf(name).key, adoptedKey);
  assert.equal(profileOf(name).relay, RELAY_URL);
}
const adoptWrites = sent.filter((line) => line.startsWith('POST ') || line.startsWith('DELETE '));
assert.equal(adoptWrites[0], `POST ${PAIR}?profile=tsumugi`, 'adopting POST comes before pairing the primary');
assert(adoptWrites.indexOf(`POST ${PAIR}?profile=tsumugi`) < adoptWrites.indexOf(`POST ${PAIR}?profile=default`));
assert(!adoptWrites.some((line) => line.startsWith('DELETE ')), 'existing key is never deleted');
const firstWrite = sent.findIndex((line) => line.startsWith('POST ') || line.startsWith('DELETE '));
for (const name of ['default', 'tsumugi', 'hana']) {
  assert(sent.findIndex((line) => line === `GET ${PAIR}?profile=${name}`) < firstWrite, `GET ${name} precedes POST`);
}

// A failed GET for another profile skips writes to it; a failed primary GET goes on as today.
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana'];
profileOf('hana').failGet = 'down';
const skippedRead = await enablePush(prodDeps({ snap: ['default', 'tsumugi', 'hana'] }));
assert.equal(skippedRead.phase, 'ok');
assert.deepEqual(skippedRead.server, { pluginVersion: '2.0.4', paired: 2, total: 3 });
assert(!sent.some((line) => (line.startsWith('POST ') || line.startsWith('DELETE ')) && line.includes('profile=hana')));
resetAll();
setupProfiles = ['default', 'tsumugi'];
profileOf('default').failGet = 500;
const primaryReadFailed = await enablePush(prodDeps({ snap: ['default', 'tsumugi'] }));
assert.equal(primaryReadFailed.phase, 'ok');
assert.deepEqual(primaryReadFailed.server, { pluginVersion: '2.0.4', paired: 2, total: 2 });
assert(sent.includes(`POST ${PAIR}?profile=default`));

// /setup 404 falls back to the client profile list (snapshot, then refreshProfiles), else default; invalid names are ignored.
resetAll();
setupProfiles = null;
const snapshotFallback = await enablePush(prodDeps({ snap: ['default', 'tsumugi'] }));
assert.deepEqual(snapshotFallback.server, { pluginVersion: null, paired: 2, total: 2 });
assert.equal(profileOf('tsumugi').key, profileOf('default').key);
resetAll();
setupProfiles = null;
const refreshFallback = await enablePush(prodDeps({ snap: [], refresh: ['default', 'hana'] }));
assert.deepEqual(refreshFallback.server, { pluginVersion: null, paired: 2, total: 2 });
assert.equal(profileOf('hana').key, profileOf('default').key);
resetAll();
setupProfiles = null;
const defaultFallback = await enablePush(prodDeps({ snap: [], refresh: [] }));
assert.deepEqual(defaultFallback.server, { pluginVersion: null, paired: 1, total: 1 });
// A profile list nobody could provide is unknown: only primary + default are tried and no server summary is claimed.
resetAll();
setupProfiles = null;
const unknownList = await enablePush(prodDeps({ snap: [], noRefresh: true }));
assert.equal(unknownList.phase, 'ok');
assert.equal('server' in unknownList, false);
assert.deepEqual(await checkPush(prodDeps({ snap: [], noRefresh: true })), { phase: 'ok', creds: unknownList.creds });
resetAll();
setupProfiles = null;
const failedList = await enablePush(prodDeps({ snap: [], refreshFails: true }));
assert.equal(failedList.phase, 'ok');
assert.equal('server' in failedList, false);
assert.equal('server' in (await checkPush(prodDeps({ snap: [], refreshFails: true }))), false);
resetAll();
setupProfiles = ['tsumugi', 'Bad Name', '../evil', 'hana', 'tsumugi'];
const validOnly = await enablePush(prodDeps({ snap: [] }));
assert.deepEqual(validOnly.server, { pluginVersion: '2.0.4', paired: 3, total: 3 });
assert.equal(profileOf('tsumugi').key, profileOf('default').key);
assert.equal(profileOf('hana').key, profileOf('default').key);
assert(!gateway.has('Bad Name') && !gateway.has('../evil'));
assert(!sent.some((line) => line.includes('Bad') || line.includes('evil')));

// TEST_PROFILE_ONLY only ever touches hermate-test, whatever the server lists.
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana', 'hermate-test'];
const testOnly = await enablePush(deps());
assert.deepEqual(testOnly.server, { pluginVersion: '2.0.4', paired: 1, total: 1 });
assert(sent.filter((line) => line.startsWith('POST ') || line.startsWith('DELETE ')).every((line) => line.endsWith(`profile=${TEST_PROFILE}`)));
assert(!gateway.has('default') && !gateway.has('tsumugi') && !gateway.has('hana'));
sent.length = 0;
assert.equal((await checkPush(deps())).phase, 'ok');
assert.deepEqual(sent.filter((line) => line.startsWith(`GET ${PAIR}`)), [`GET ${PAIR}?profile=${TEST_PROFILE}`]);

// A down relay leaves the other profiles untouched (registration happens before pairing the rest).
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana'];
profileOf('default').key = 'primary-install-key-0123456789abcdefABCDEF';
profileOf('default').relay = 'https://old-relay.example.test';
profileOf('tsumugi').key = 'existing-other-key-0123456789abcdefABCDEF';
profileOf('tsumugi').relay = RELAY_URL;
relayDown = true;
const down = await enablePush(prodDeps({ snap: ['default', 'tsumugi', 'hana'] }));
assert.deepEqual(down, { phase: 'off', creds: null, error: 'relay_unreachable' });
assert(sent.includes(`POST ${PAIR}?profile=default`));
assert(!sent.some((line) => (line.startsWith('POST ') || line.startsWith('DELETE ')) &&
  (line.includes('profile=tsumugi') || line.includes('profile=hana'))));
assert.equal(profileOf('tsumugi').key, 'existing-other-key-0123456789abcdefABCDEF');
assert.equal(profileOf('tsumugi').relay, RELAY_URL);
assert.equal(profileOf('default').key, 'primary-install-key-0123456789abcdefABCDEF');

// Credentials and native config are saved before aligning the other profiles: a killed app can stop or repair.
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana'];
const order: string[] = [];
onWrite = (profile, method) => { if (profile !== 'default') order.push(`${method}:${profile}`); };
const baseDeps = prodDeps({ snap: ['default', 'tsumugi', 'hana'] });
const trackedDeps: PushDeps = {
  ...baseDeps,
  store: {
    load: baseDeps.store.load,
    clear: baseDeps.store.clear,
    save: async (c) => { order.push('save'); await baseDeps.store.save(c); },
  },
  native: {
    ...baseDeps.native,
    setConfig: async (k, id, on) => { order.push('native'); await baseDeps.native.setConfig(k, id, on); },
  },
};
const savedEarly = await enablePush(trackedDeps);
onWrite = null;
assert.equal(savedEarly.phase, 'ok');
const firstOtherWrite = order.findIndex((entry) => entry.includes(':'));
assert(order.indexOf('save') >= 0 && order.indexOf('save') < firstOtherWrite, 'creds saved before other profiles');
assert(order.indexOf('native') >= 0 && order.indexOf('native') < firstOtherWrite, 'native config saved before other profiles');

// Stop mid-pairing stops further per-profile writes and undoes the new device registration.
resetAll();
setupProfiles = ['default', 't1', 't2', 't3', 't4', 't5', 't6', 't7'];
let stopTriggered = false;
let stopPromise: Promise<unknown> | undefined;
onWrite = (profile, method) => {
  if (!stopTriggered && profile === 't1' && method === 'POST') {
    stopTriggered = true;
    stopPromise = stopPushDevice(prodDeps({ snap: [] }));
  }
};
writeDelayMs = 15;
const stopped = await enablePush(prodDeps({ snap: [] }));
writeDelayMs = 0;
onWrite = null;
await stopPromise;
assert.deepEqual(stopped, { phase: 'off', creds: null, error: 'gateway' });
const stoppedProfiles = new Set(sent.filter((line) => line.startsWith('POST ') || line.startsWith('DELETE ')).map((line) => pairWriteProfile(line)));
for (const name of ['t4', 't5', 't6', 't7']) assert(!stoppedProfiles.has(name));
assert.equal(saved, null);
assert.equal(nativeConfig, null);
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(devices.size, 0); // stop found the saved creds and unregistered the device itself
assert.equal(calls.filter((c) => c.method === 'DELETE' && c.url.startsWith('/devices/')).length, 1, 'not double-handled');

// Switching account mid-pairing also stops further writes.
resetAll();
setupProfiles = ['default', 't1', 't2', 't3', 't4', 't5', 't6', 't7'];
let leaveAccount: (() => void) | undefined;
onWrite = (profile, method) => {
  if (!leaveAccount && profile === 't1' && method === 'POST') leaveAccount = enterDemoAccount();
};
writeDelayMs = 15;
const switched = await enablePush(prodDeps({ snap: [] }));
writeDelayMs = 0;
onWrite = null;
leaveAccount?.();
assert.deepEqual(switched, { phase: 'off', creds: null, error: 'gateway' });
const switchedProfiles = new Set(sent.filter((line) => line.startsWith('POST ') || line.startsWith('DELETE ')).map((line) => pairWriteProfile(line)));
for (const name of ['t4', 't5', 't6', 't7']) assert(!switchedProfiles.has(name));
assert.equal(saved?.profile, 'default'); // persisted before alignment so stop/repair can still find it
assert(nativeConfig);

// Old-relay credentials: checkPush is off, syncRelayDevice refuses to send to the old host, repair migrates and removes the old registration.
resetAll();
const oldRelay = 'https://old-relay.example.test';
const oldKey = 'old-install-key-0123456789abcdefABCDEF';
const oldId = createHash('sha256').update(oldKey).digest('hex');
const oldDevice = 'hm-old-device';
profileOf('default').key = oldKey;
profileOf('default').relay = oldRelay;
devices.set(relayKey(oldRelay, oldKey, oldDevice), { token: 'fcm-old', prefs: { reply: true, approval: true, routine: true } });
saved = { installKey: oldKey, installId: oldId, previewKey: KEY, relayUrl: oldRelay, deviceId: oldDevice,
  registeredAt: '2026-12-01T00:00:00.000Z', profile: 'default', origin, username: 'alice' };
setupProfiles = ['default', 'tsumugi'];
fcmToken = 'fcm-token-new';
const oldDeps = prodDeps({ snap: ['default', 'tsumugi'] });
assert.deepEqual(await checkPush(oldDeps), { phase: 'off', creds: saved });
assert.equal(calls.length, 0);
assert.equal(await syncRelayDevice(oldDeps), null);
assert.equal(calls.length, 0);
const migrated = await repairPush(oldDeps);
assert.equal(migrated.phase, 'ok');
assert.deepEqual(migrated.server, { pluginVersion: '2.0.4', paired: 2, total: 2 });
assert.equal(migrated.creds?.relayUrl, RELAY_URL);
assert.equal(migrated.creds?.deviceId, oldDevice);
assert.equal(profileOf('default').key, oldKey);
assert.equal(profileOf('default').relay, RELAY_URL);
assert.equal(profileOf('tsumugi').key, oldKey);
assert.equal(profileOf('tsumugi').relay, RELAY_URL);
assert(!devices.has(relayKey(oldRelay, oldKey, oldDevice)));
assert(devices.has(relayKey(RELAY_URL, oldKey, oldDevice)));
assert(calls.some((c) => c.origin === new URL(oldRelay).origin && c.method === 'DELETE' && c.url === `/devices/${oldDevice}`));
assert.equal((calls.find((c) => c.origin === relayOrigin && c.method === 'POST')?.body as { fcm_token: string }).fcm_token, 'fcm-token-new');
assert.deepEqual(nativeConfig, [KEY, oldId, true]);

// Degraded check (one profile lost, one read fails = unconfirmed) then repair; offline creds stay ok without a summary.
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana'];
const three = prodDeps({ snap: ['default', 'tsumugi', 'hana'] });
const healthy = await enablePush(three);
profileOf('tsumugi').key = null;
profileOf('tsumugi').relay = null;
profileOf('hana').failGet = 'down';
assert.deepEqual(await checkPush(three), {
  phase: 'ok', creds: healthy.creds, server: { pluginVersion: '2.0.4', paired: 1, total: 3 },
});
profileOf('hana').failGet = undefined;
const fixed = await repairPush(three);
assert.deepEqual(fixed.server, { pluginVersion: '2.0.4', paired: 3, total: 3 });
assert.deepEqual(await checkPush(three), {
  phase: 'ok', creds: fixed.creds, server: { pluginVersion: '2.0.4', paired: 3, total: 3 },
});
gatewayDown = true;
assert.deepEqual(await checkPush(three), { phase: 'ok', creds: fixed.creds });
saved = null;
assert.deepEqual(await checkPush(prodDeps({ snap: ['default', 'tsumugi'] })), { phase: 'off', creds: null, error: 'gateway' });
gatewayDown = false;

// Unpair all profiles, skip ones known unpaired, keep going after one DELETE fails and report the error.
resetAll();
setupProfiles = ['default', 'tsumugi', 'hana'];
const all = prodDeps({ snap: ['default', 'tsumugi', 'hana'] });
const allOn = await enablePush(all);
profileOf('hana').key = null;
profileOf('hana').relay = null;
profileOf('tsumugi').failDelete = 500;
sent.length = 0;
assert.deepEqual(await unpairPushGateway(all), { phase: 'off', creds: null, error: 'gateway' });
assert.equal(saved, null);
assert.equal(nativeConfig, null);
const deletes = sent.filter((line) => line.startsWith('DELETE ' + PAIR));
assert(deletes.some((line) => line.endsWith('profile=default')));
assert(deletes.some((line) => line.endsWith('profile=tsumugi')));
assert(!deletes.some((line) => line.endsWith('profile=hana')));
assert.equal(profileOf('default').key, null);
assert.equal(profileOf('tsumugi').key, allOn.creds!.installKey); // its failed DELETE left it paired
assert.equal(profileOf('hana').key, null);

// Operator config that keeps a profile paired is reported as operator_config; other profiles are still unpaired.
resetAll();
setupProfiles = ['default', 'tsumugi'];
const operatorKey = 'operator-install-key-0123456789abcdefABCDEF';
const defaultKey = 'default-install-key-0123456789abcdefABCDEF';
profileOf('default').key = defaultKey;
profileOf('default').relay = RELAY_URL;
profileOf('tsumugi').operatorKey = operatorKey;
profileOf('tsumugi').operatorRelay = 'https://operator.relay.example.test';
await assert.rejects(unpairGateway(prodClient, 'tsumugi'), (e: unknown) => e instanceof PushApiError && e.code === 'operator_config');
const operatorUnpair = await unpairPushGateway(prodDeps({ snap: ['default', 'tsumugi'] }));
assert.deepEqual(operatorUnpair, { phase: 'off', creds: null, error: 'operator_config' });
assert.equal(profileOf('default').key, null);
assert.equal(profileOf('tsumugi').operatorKey, operatorKey);

// The internal DELETE+POST re-key path still works for plugin keys, and treats operator-locked config as not paired.
resetAll();
setupProfiles = ['default', 'tsumugi'];
profileOf('default').key = 'primary-key-0123456789abcdefABCDEF';
profileOf('default').relay = RELAY_URL;
profileOf('tsumugi').operatorKey = 'locked-operator-key-0123456789abcdefABCDEF';
profileOf('tsumugi').operatorRelay = RELAY_URL;
const lockedRekey = await enablePush(prodDeps({ snap: ['default', 'tsumugi'] }));
assert.equal(lockedRekey.phase, 'ok');
assert.deepEqual(lockedRekey.server, { pluginVersion: '2.0.4', paired: 1, total: 2 });
assert.deepEqual(sent.filter((line) => line.includes('profile=tsumugi') && (line.startsWith('POST ') || line.startsWith('DELETE '))), [
  `POST ${PAIR}?profile=tsumugi`, `DELETE ${PAIR}?profile=tsumugi`,
]);

// Unpair stops issuing GET/DELETE once the signed-in Gateway identity changes.
resetAll();
setupProfiles = ['default'];
const guardKey = 'unpair-key-0123456789abcdefABCDEF';
profileOf('default').key = guardKey;
profileOf('default').relay = RELAY_URL;
let currentOrigin = origin, currentUsername = 'alice';
let setupChanged = false;
const setupClient = {
  requestHttp: async (path: string, init?: RequestInit) => {
    const response = await prodClient.requestHttp(path, init);
    if (!setupChanged && path === SETUP) {
      setupChanged = true;
      currentOrigin = 'https://new-gw.example.test:8444';
    }
    return response;
  },
} as unknown as PushDeps['client'];
const setupDeps = makeDeps(setupClient, 'default', 'alice', origin);
setupDeps.origin = () => currentOrigin;
setupDeps.username = () => currentUsername;
sent.length = 0;
const changedAtSetup = await unpairPushGateway(setupDeps);
assert.equal(setupChanged, true);
assert.equal(changedAtSetup.error, undefined);
assert.deepEqual(sent.filter((line) => line.includes(PAIR)), []);
assert.equal(profileOf('default').key, guardKey);

resetAll();
setupProfiles = ['default'];
profileOf('default').key = guardKey;
profileOf('default').relay = RELAY_URL;
currentOrigin = origin;
currentUsername = 'alice';
let failedPairGet = false;
const failingClient = {
  requestHttp: async (path: string, init?: RequestInit) => {
    if (path.startsWith(`${PAIR}?`) && (init?.method ?? 'GET') === 'GET') {
      failedPairGet = true;
      currentOrigin = 'https://new-gw.example.test:8444';
      throw new TypeError('Network request failed');
    }
    return prodClient.requestHttp(path, init);
  },
} as unknown as PushDeps['client'];
const failingDeps = makeDeps(failingClient, 'default', 'alice', origin);
failingDeps.origin = () => currentOrigin;
failingDeps.username = () => currentUsername;
sent.length = 0;
const changedOnGet = await unpairPushGateway(failingDeps);
assert.equal(failedPairGet, true);
assert.equal(changedOnGet.error, undefined);
assert.deepEqual(sent.filter((line) => line.startsWith('DELETE ')), []);
assert.equal(profileOf('default').key, guardKey);

// UI: the perm card shows the switch notice without creds, and operator_config has its own message.
const screenSource = readFileSync(new URL('../src/features/notifications/PushSettingsScreen.tsx', import.meta.url), 'utf8');
const permBlock = screenSource.slice(screenSource.indexOf("phase === 'perm' ?"), screenSource.indexOf("phase === 'plugin' ?"));
assert(permBlock.includes('!creds ? switchNotice'));
assert(screenSource.includes("operator_config: 'サーバー側の設定で固定されているプロファイルは、解除できませんでした。'"));

// Per-profile writes run at most 3 at a time (enable and unpair).
resetAll();
setupProfiles = ['default', 'p1', 'p2', 'p3', 'p4', 'p5'];
writeDelayMs = 20;
const many = await enablePush(prodDeps({ snap: ['default', 'p1', 'p2', 'p3', 'p4', 'p5'] }));
writeDelayMs = 0;
assert.deepEqual(many.server, { pluginVersion: '2.0.4', paired: 6, total: 6 });
assert.equal(maxInFlightWrites, 3);
resetAll();
setupProfiles = ['default', 'p1', 'p2', 'p3', 'p4', 'p5'];
await enablePush(prodDeps({ snap: ['default', 'p1', 'p2', 'p3', 'p4', 'p5'] }));
writeDelayMs = 20;
maxInFlightWrites = 0;
await unpairPushGateway(prodDeps({ snap: ['default', 'p1', 'p2', 'p3', 'p4', 'p5'] }));
writeDelayMs = 0;
assert.equal(maxInFlightWrites, 3);

console.log('push client: ok');
