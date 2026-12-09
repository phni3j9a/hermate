// bun poc/test-push-relay.ts — integration test for relay/ against a local fake OAuth2 + FCM HTTP v1 server.
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FCM_SCOPE, FcmClient, isInvalidTokenError, loadServiceAccount } from '../relay/src/fcm.ts';
import { EventDeduper, extractInstallKey, installIdFor } from '../relay/src/protocol.ts';
import { MAX_BODY_BYTES, createRelayServer } from '../relay/src/server.ts';

const dir = mkdtempSync(join(tmpdir(), 'hermate-relay-test-'));
const saPath = join(dir, 'sa.json');
const statePath = join(dir, 'state', 'relay-state.json');

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

// ---- fake Google OAuth2 + FCM HTTP v1 -------------------------------------------------
type FcmMessage = { token: string; android?: { priority?: string }; data: Record<string, string>; notification?: unknown };
const fake = {
  tokenCalls: 0,
  sends: [] as FcmMessage[],
  errors: [] as string[],
  reject401: 0,
  holdLast401: false,
  lastOkBearer: '',
  issued: new Set<string>(),
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fakeUrl = '';

const fcmError = (code: number, status: string, message: string, details: unknown[] = []) => ({
  error: { code, message, status, details },
});

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
  });
}

const fakeServer = createServer(async (req, res) => {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const body = await readBody(req);
  try {
    if (req.method === 'POST' && req.url === '/token') {
      assert.equal(req.headers['content-type'], 'application/x-www-form-urlencoded');
      const form = new URLSearchParams(body);
      assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      const [h, c, s] = (form.get('assertion') ?? '').split('.');
      assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, 'base64url')), 'JWT RS256 signature');
      assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' });
      const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
      assert.equal(claims.iss, 'relay@demo-project.iam.gserviceaccount.com');
      assert.equal(claims.scope, FCM_SCOPE);
      assert.equal(claims.aud, `${fakeUrl}/token`);
      assert.equal(claims.exp - claims.iat, 3600);
      fake.tokenCalls++;
      fake.issued.add(`fake-access-${fake.tokenCalls}`);
      return json(200, { access_token: `fake-access-${fake.tokenCalls}`, expires_in: 3600, token_type: 'Bearer' });
    }
    if (req.method === 'POST' && req.url === '/v1/projects/demo-project/messages:send') {
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
      assert.ok(fake.issued.has(bearer), 'FCM call uses an access token the fake OAuth2 server issued');
      if (fake.reject401 > 0) {
        fake.reject401--;
        // Hold the last stale-token 401 until another send has succeeded with a refreshed token.
        if (fake.reject401 === 0 && fake.holdLast401) {
          for (let i = 0; i < 300 && fake.lastOkBearer === bearer; i++) await sleep(10);
        }
        return json(401, fcmError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.'));
      }
      const message = (JSON.parse(body) as { message: FcmMessage }).message;
      fake.sends.push(message);
      const token = message.token;
      if (token.startsWith('tok-unregistered')) {
        return json(404, fcmError(404, 'NOT_FOUND', 'Requested entity was not found.', [
          { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' },
        ]));
      }
      if (token.startsWith('tok-badtoken')) {
        return json(400, fcmError(400, 'INVALID_ARGUMENT', 'The registration token is not a valid FCM registration token', [
          { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'INVALID_ARGUMENT' },
          { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.token' }] },
        ]));
      }
      if (token.startsWith('tok-toobig')) {
        return json(400, fcmError(400, 'INVALID_ARGUMENT', 'Android message is too big', [
          { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'INVALID_ARGUMENT' },
        ]));
      }
      if (token.startsWith('tok-notfound')) return json(404, fcmError(404, 'NOT_FOUND', 'Requested entity was not found.'));
      if (token.startsWith('tok-500')) return json(500, fcmError(500, 'INTERNAL', 'Internal error'));
      fake.lastOkBearer = bearer;
      return json(200, { name: `projects/demo-project/messages/${fake.sends.length}` });
    }
    json(404, { error: 'unexpected fake route' });
  } catch (err) {
    fake.errors.push(err instanceof Error ? err.message : String(err));
    json(500, { error: 'fake assertion failed' });
  }
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((ok) => server.close(() => ok()));
}

fakeUrl = await listen(fakeServer);
writeFileSync(
  saPath,
  JSON.stringify({
    type: 'service_account',
    project_id: 'demo-project',
    client_email: 'relay@demo-project.iam.gserviceaccount.com',
    private_key: privateKey,
    token_uri: `${fakeUrl}/token`,
  }),
);

// ---- relay under test ----------------------------------------------------------------
const logs: string[] = [];
const responses: string[] = [];
const newFcm = (now?: () => number) =>
  new FcmClient({ serviceAccount: loadServiceAccount(saPath), fcmBaseUrl: fakeUrl, ...(now ? { now } : {}) });
let relay = createRelayServer({ statePath, fcm: newFcm(), log: (l) => logs.push(l) });
let relayUrl = await listen(relay);

const KEY_A = randomBytes(32).toString('base64url');
const KEY_B = randomBytes(32).toString('base64url');
const KEY_C = randomBytes(48).toString('base64url');
const ID_A = createHash('sha256').update(KEY_A).digest('hex');

type Res = { status: number; json: Record<string, unknown> };
async function call(method: string, path: string, opts: { key?: string; auth?: string; body?: unknown; raw?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.key) headers.authorization = `Bearer ${opts.key}`;
  if (opts.auth !== undefined) headers.authorization = opts.auth;
  const res = await fetch(relayUrl + path, {
    method,
    headers,
    body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
  });
  const text = await res.text();
  responses.push(text);
  return { status: res.status, json: JSON.parse(text) };
}
const register = (key: string, body: Record<string, unknown>) =>
  call('POST', '/devices/register', { key, body: { platform: 'android', ...body } });
const notify = (key: string, body: unknown) => call('POST', '/notify', { key, body });
const readState = () => JSON.parse(readFileSync(statePath, 'utf8')) as {
  installs: Record<string, { devices: Record<string, { fcm_token: string; prefs: Record<string, boolean> }> }>;
};
const lastSend = () => fake.sends[fake.sends.length - 1];

// 1. /health is unauthenticated
assert.deepEqual(await call('GET', '/health'), { status: 200, json: { ok: true, service: 'hermate-push-relay', version: 1 } });

// 2. Auth: missing / malformed bearer is rejected everywhere else
{
  const unauthorized = { status: 401, json: { error: 'unauthorized' } };
  for (const [method, path] of [['POST', '/notify'], ['POST', '/devices/register'], ['POST', '/activity'], ['DELETE', '/devices/abcd'], ['GET', '/nope']]) {
    assert.deepEqual(await call(method, path, method === 'GET' ? {} : { body: {} }), unauthorized, `${method} ${path}`);
  }
  for (const auth of [`Basic ${KEY_A}`, 'Bearer short', `Bearer ${KEY_A}!`, `Bearer ${'a'.repeat(257)}`, `Bearer  ${KEY_A}`, 'Bearer']) {
    assert.deepEqual(await call('POST', '/notify', { auth, body: {} }), unauthorized, auth);
  }
  assert.equal(extractInstallKey(`Bearer ${'a'.repeat(32)}`), 'a'.repeat(32));
  assert.equal(extractInstallKey(`Bearer ${'a'.repeat(31)}`), null);
  assert.equal(extractInstallKey(undefined), null);
  assert.equal(installIdFor(KEY_A), ID_A);
}

// 3. Register validation and body limits
{
  const invalid = { status: 400, json: { error: 'invalid_body' } };
  assert.deepEqual(await call('POST', '/devices/register', { key: KEY_A, raw: '{not json' }), { status: 400, json: { error: 'invalid_json' } });
  assert.deepEqual(await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-x', platform: 'ios' }), invalid);
  assert.deepEqual(await register(KEY_A, { device_id: 'ab', fcm_token: 'tok-x' }), invalid);
  assert.deepEqual(await register(KEY_A, { device_id: 'bad/slash', fcm_token: 'tok-x' }), invalid);
  assert.deepEqual(await register(KEY_A, { device_id: 'phone-1' }), invalid);
  assert.deepEqual(await register(KEY_A, { device_id: 'phone-1', fcm_token: 'x'.repeat(4097) }), invalid);
  assert.deepEqual(await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-x', prefs: { reply: 'no' } }), invalid);
  assert.deepEqual(await call('POST', '/devices/register', { key: KEY_A, body: [] }), invalid);
  const big = await call('POST', '/devices/register', { key: KEY_A, raw: JSON.stringify({ pad: 'x'.repeat(MAX_BODY_BYTES) }) });
  assert.deepEqual(big, { status: 413, json: { error: 'payload_too_large' } });
  assert.deepEqual(await call('POST', '/notify', { key: KEY_A, raw: JSON.stringify({ body: 'x'.repeat(MAX_BODY_BYTES) }) }), {
    status: 413,
    json: { error: 'payload_too_large' },
  });
  assert.throws(() => readFileSync(statePath), 'nothing persisted by rejected requests');
}

// 4. Register + update (registered_at preserved, prefs merged) with atomic 0600 persistence
let phoneRegisteredAt = '';
{
  const first = await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1', label: 'Pixel', prefs: { routine: false } });
  assert.equal(first.status, 200);
  assert.equal(first.json.ok, true);
  assert.equal(first.json.install_id, ID_A);
  assert.equal(first.json.device_id, 'phone-1');
  phoneRegisteredAt = String(first.json.registered_at);
  assert.ok(!Number.isNaN(Date.parse(phoneRegisteredAt)));
  await new Promise((r) => setTimeout(r, 5));
  const update = await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1b', prefs: { approval: true } });
  assert.equal(update.json.registered_at, phoneRegisteredAt);
  assert.equal((await register(KEY_A, { device_id: 'tablet-2', fcm_token: 'tok-good-2', prefs: { reply: false } })).status, 200);

  const state = readState();
  const phone = state.installs[ID_A].devices['phone-1'];
  assert.equal(phone.fcm_token, 'tok-good-1b');
  assert.deepEqual(phone.prefs, { reply: true, approval: true, routine: false });
  assert.equal((phone as { label?: string }).label, 'Pixel');
  assert.deepEqual(state.installs[ID_A].devices['tablet-2'].prefs, { reply: false, approval: true, routine: true });
  assert.equal(statSync(statePath).mode & 0o777, 0o600);
  assert.ok(!readFileSync(statePath, 'utf8').includes(KEY_A), 'raw install_key never persisted');
  assert.deepEqual(readdirSync(join(dir, 'state')), ['relay-state.json'], 'no temp files left behind');
}

// 5. /notify: no devices, full data-only mapping, dedupe, prefs filtering
const sealed = { v: 1, data: Buffer.from('opaque-ciphertext').toString('base64') };
{
  assert.deepEqual(await notify(KEY_B, { kind: 'reply' }), { status: 200, json: { status: 'suppressed', reason: 'no_devices' } });

  const before = fake.sends.length;
  const reply = await notify(KEY_A, {
    title: 'Hermes Agent',
    body: 'New activity. Open Hermes Agent to view.',
    kind: 'reply',
    thread_id: 'thread-hmac',
    subtitle: 'ignored extra key',
    hermes: { session_id: 'sess-1', source: 'desktop', desktop_active: false, sealed, event_id: 'evt-1' },
  });
  assert.deepEqual(reply, { status: 200, json: { status: 'ok', sent: 1, failed: 0 } });
  assert.equal(fake.sends.length, before + 1, 'tablet (reply:false) filtered out');
  const msg = lastSend();
  assert.equal(msg.token, 'tok-good-1b');
  assert.deepEqual(msg.android, { priority: 'HIGH' });
  assert.equal('notification' in msg, false, 'data-only message');
  assert.deepEqual(msg.data, {
    hermate_v: '1',
    kind: 'reply',
    title: 'Hermes Agent',
    body: 'New activity. Open Hermes Agent to view.',
    install_id: ID_A,
    sealed_v: '1',
    sealed_data: sealed.data,
    session_id: 'sess-1',
    event_id: 'evt-1',
    thread_id: 'thread-hmac',
  });

  // Duplicate event within 10 minutes; other installs keep their own dedupe space.
  assert.deepEqual(await notify(KEY_A, { kind: 'reply', hermes: { event_id: 'evt-1' } }), {
    status: 200,
    json: { status: 'suppressed', reason: 'duplicate' },
  });
  assert.equal(fake.sends.length, before + 1);
  assert.deepEqual((await notify(KEY_B, { hermes: { event_id: 'evt-1' } })).json, { status: 'suppressed', reason: 'no_devices' });

  // Defaults: kind delivery -> prefs.routine (phone off), generic title/body, empty optional keys omitted.
  assert.deepEqual((await notify(KEY_A, {})).json, { status: 'ok', sent: 1, failed: 0 });
  assert.equal(lastSend().token, 'tok-good-2');
  assert.deepEqual(lastSend().data, {
    hermate_v: '1',
    kind: 'delivery',
    title: 'Hermes Agent',
    body: 'New activity. Open Hermes Agent to view.',
    install_id: ID_A,
  });

  for (const kind of ['approval', 'clarify', 'input', 'sudo', 'secret', 'turn_error', 'credits', 'system']) {
    assert.deepEqual((await notify(KEY_A, { kind })).json, { status: 'ok', sent: 2, failed: 0 }, kind);
  }
  for (const v of Object.values(lastSend().data)) assert.equal(typeof v, 'string');

  // All devices filtered out
  await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1b', prefs: { reply: false } });
  assert.deepEqual((await notify(KEY_A, { kind: 'reply' })).json, { status: 'suppressed', reason: 'filtered' });
  await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1b', prefs: { reply: true, routine: true } });

  // Malformed payloads
  const invalid = { status: 400, json: { error: 'invalid_body' } };
  assert.deepEqual(await notify(KEY_A, { title: 1 }), invalid);
  assert.deepEqual(await notify(KEY_A, { hermes: { sealed: { v: '1', data: 'x' } } }), invalid);
  assert.deepEqual(await notify(KEY_A, { hermes: { sealed: { v: 1 } } }), invalid);
  assert.deepEqual(await notify(KEY_A, { hermes: 'x' }), invalid);
  assert.deepEqual(await notify(KEY_A, ['x']), invalid);
  assert.deepEqual(await call('POST', '/notify', { key: KEY_A, raw: 'nope' }), { status: 400, json: { error: 'invalid_json' } });

  assert.equal(fake.tokenCalls, 1, 'access token cached across sends');
}

// 6. Invalid-token pruning (UNREGISTERED, INVALID_ARGUMENT on message.token) vs. transient failures
{
  await register(KEY_A, { device_id: 'dead-3', fcm_token: 'tok-unregistered-3' });
  assert.deepEqual((await notify(KEY_A, { kind: 'system' })).json, { status: 'ok', sent: 2, failed: 1 });
  assert.equal(readState().installs[ID_A].devices['dead-3'], undefined, 'UNREGISTERED token pruned');

  await register(KEY_C, { device_id: 'flaky-1', fcm_token: 'tok-500' });
  await register(KEY_C, { device_id: 'big-1', fcm_token: 'tok-toobig' });
  await register(KEY_C, { device_id: 'nf-1', fcm_token: 'tok-notfound' });
  await register(KEY_C, { device_id: 'bad-1', fcm_token: 'tok-badtoken' });
  assert.deepEqual(await notify(KEY_C, { kind: 'system' }), { status: 200, json: { status: 'failed', sent: 0, failed: 4 } });
  assert.deepEqual(
    Object.keys(readState().installs[installIdFor(KEY_C)].devices).sort(),
    ['big-1', 'flaky-1', 'nf-1'],
    'only the invalid registration token is pruned',
  );
}

// 7. /devices/:id/test, delete, not-implemented routes
{
  assert.deepEqual(await call('POST', '/devices/phone-1/test', { key: KEY_A }), { status: 200, json: { status: 'ok', sent: 1 } });
  assert.deepEqual(lastSend().data, {
    hermate_v: '1',
    kind: 'test',
    title: 'HerMate',
    body: 'テスト通知が届きました',
    install_id: ID_A,
  });
  assert.equal('notification' in lastSend(), false);
  assert.deepEqual(await call('POST', '/devices/phone-1/test', { key: KEY_A, body: { sealed } }), { status: 200, json: { status: 'ok', sent: 1 } });
  assert.equal(lastSend().data.sealed_v, '1');
  assert.equal(lastSend().data.sealed_data, sealed.data);
  assert.deepEqual(await call('POST', '/devices/phone-1/test', { key: KEY_A, body: { sealed: { v: 1 } } }), {
    status: 400,
    json: { error: 'invalid_body' },
  });
  assert.deepEqual(await call('POST', '/devices/phone-1/test', { key: KEY_B }), { status: 404, json: { error: 'device_not_found' } });
  assert.deepEqual(await call('POST', '/devices/missing-9/test', { key: KEY_A }), { status: 404, json: { error: 'device_not_found' } });

  await register(KEY_A, { device_id: 'dead-4', fcm_token: 'tok-unregistered-4' });
  assert.deepEqual(await call('POST', '/devices/dead-4/test', { key: KEY_A }), { status: 502, json: { status: 'failed', error: 'fcm_error' } });
  assert.equal(readState().installs[ID_A].devices['dead-4'], undefined);

  assert.deepEqual(await call('POST', '/activity', { key: KEY_A, body: {} }), { status: 404, json: { error: 'not_implemented' } });
  assert.deepEqual(await call('POST', '/devices/phone-1/wake', { key: KEY_A, body: {} }), { status: 404, json: { error: 'not_implemented' } });
  assert.deepEqual(await call('GET', '/devices/phone-1', { key: KEY_A }), { status: 404, json: { error: 'not_found' } });

  assert.deepEqual(await call('DELETE', '/devices/tablet-2', { key: KEY_B }), { status: 200, json: { ok: true, removed: false } });
  assert.deepEqual(await call('DELETE', '/devices/tablet-2', { key: KEY_A }), { status: 200, json: { ok: true, removed: true } });
  assert.deepEqual(await call('DELETE', '/devices/tablet-2', { key: KEY_A }), { status: 200, json: { ok: true, removed: false } });
  assert.deepEqual(Object.keys(readState().installs[ID_A].devices), ['phone-1']);
}

// 8. 401 from FCM drops the cached access token and retries once; parallel 401s refresh only once
{
  let calls = fake.tokenCalls;
  fake.reject401 = 1;
  assert.deepEqual((await notify(KEY_A, { kind: 'system' })).json, { status: 'ok', sent: 1, failed: 0 });
  assert.equal(fake.tokenCalls, calls + 1);

  await register(KEY_A, { device_id: 'tablet-5', fcm_token: 'tok-good-5' });
  calls = fake.tokenCalls;
  fake.reject401 = 2;
  fake.holdLast401 = true;
  assert.deepEqual((await notify(KEY_A, { kind: 'system' })).json, { status: 'ok', sent: 2, failed: 0 });
  fake.holdLast401 = false;
  assert.equal(fake.tokenCalls, calls + 1, 'a late 401 keeps the freshly refreshed token');
  await call('DELETE', '/devices/tablet-5', { key: KEY_A });
}

// 9. State survives a restart; a corrupt state file refuses to start without echoing its content
{
  await close(relay);
  relay = createRelayServer({ statePath, fcm: newFcm(), log: (l) => logs.push(l) });
  relayUrl = await listen(relay);
  const reg = await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1b' });
  assert.equal(reg.json.registered_at, phoneRegisteredAt, 'registered_at survives restart');
  assert.deepEqual((await notify(KEY_A, { kind: 'reply', hermes: { event_id: 'evt-after-restart' } })).json, {
    status: 'ok',
    sent: 1,
    failed: 0,
  });
  assert.equal(statSync(statePath).mode & 0o777, 0o600);

  const corrupt = join(dir, 'corrupt.json');
  writeFileSync(corrupt, '{"version":1,"installs":{"x":{"devices":{"d":{"fcm_token":"tok-secret-in-file"');
  assert.throws(
    () => createRelayServer({ statePath: corrupt, fcm: newFcm() }),
    (err: Error) => !err.message.includes('tok-secret-in-file'),
  );
  for (const shape of ['{"version":1,"installs":[]}', '{"version":1,"installs":{"x":{"devices":[]}}}', '{"version":2,"installs":{}}',
    '{"version":1,"installs":{"x":{"devices":{"d":{"device_id":"d"}}}}}',
    '{"version":1,"installs":{"x":{"devices":{"dddd":{"device_id":"dddd","fcm_token":"t","registered_at":"x","prefs":{"reply":"false","approval":true,"routine":true}}}}}}']) {
    writeFileSync(corrupt, shape);
    assert.throws(() => createRelayServer({ statePath: corrupt, fcm: newFcm() }), /Unrecognized relay state file format/, shape);
  }
}

// 9b. Device ids such as "__proto__" / "constructor" are plain keys
const KEY_D = randomBytes(32).toString('base64url');
{
  assert.equal((await register(KEY_D, { device_id: '__proto__', fcm_token: 'tok-good-proto' })).status, 200);
  assert.equal(readState().installs[installIdFor(KEY_D)].devices['__proto__'].fcm_token, 'tok-good-proto');
  assert.deepEqual((await notify(KEY_D, { kind: 'system' })).json, { status: 'ok', sent: 1, failed: 0 });
  assert.deepEqual((await call('DELETE', '/devices/constructor', { key: KEY_D })).json, { ok: true, removed: false });
  assert.deepEqual(await call('POST', '/devices/constructor/test', { key: KEY_D }), { status: 404, json: { error: 'device_not_found' } });
}

// 9c. A failed state write changes nothing in memory, so a retry still applies (rename onto a directory fails)
{
  const backup = join(dir, 'state-backup.json');
  renameSync(statePath, backup);
  mkdirSync(join(statePath, 'blocker'), { recursive: true });
  try {
    assert.deepEqual(await call('DELETE', '/devices/__proto__', { key: KEY_D }), { status: 500, json: { error: 'internal' } });
    assert.equal((await register(KEY_D, { device_id: 'ghost-1', fcm_token: 'tok-good-ghost' })).status, 500);
    assert.deepEqual(readdirSync(join(dir, 'state')), ['relay-state.json'], 'failed temp files are cleaned up');
  } finally {
    rmSync(statePath, { recursive: true });
    renameSync(backup, statePath);
  }
  assert.deepEqual(await call('POST', '/devices/ghost-1/test', { key: KEY_D }), { status: 404, json: { error: 'device_not_found' } });
  assert.deepEqual((await call('DELETE', '/devices/__proto__', { key: KEY_D })).json, { ok: true, removed: true });
  assert.equal(readState().installs[installIdFor(KEY_D)], undefined);
  assert.deepEqual(readdirSync(join(dir, 'state')), ['relay-state.json'], 'no temp files left behind');
}

// 10. Access token caching with a 5-minute refresh buffer; concurrent callers share one fetch
{
  let t = Date.now();
  const client = newFcm(() => t);
  const calls = fake.tokenCalls;
  const [a, b] = await Promise.all([client.getAccessToken(), client.getAccessToken()]);
  assert.equal(a, b);
  assert.equal(fake.tokenCalls, calls + 1);
  t += 54 * 60 * 1000;
  assert.equal(await client.getAccessToken(), a, 'still cached 6 minutes before expiry');
  t += 2 * 60 * 1000;
  assert.notEqual(await client.getAccessToken(), a, 'refreshed inside the 5-minute buffer');
  assert.equal(fake.tokenCalls, calls + 2);
}

// 11. Error classification and dedupe TTL (pure units)
{
  assert.equal(isInvalidTokenError({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }).invalid, true);
  assert.equal(isInvalidTokenError({ error: { status: 'NOT_FOUND' } }).invalid, false);
  assert.equal(isInvalidTokenError({ error: { status: 'INVALID_ARGUMENT', message: 'Android message is too big' } }).invalid, false);
  assert.equal(isInvalidTokenError({ error: { status: 'INVALID_ARGUMENT', message: 'The registration token is not a valid FCM registration token' } }).invalid, true);
  assert.equal(isInvalidTokenError(undefined).invalid, false);

  let t = 0;
  const dedupe = new EventDeduper(10 * 60 * 1000, () => t);
  assert.equal(dedupe.isDuplicate('i', 'e'), false);
  t += 9 * 60 * 1000;
  assert.equal(dedupe.isDuplicate('i', 'e'), true);
  t += 2 * 60 * 1000;
  assert.equal(dedupe.isDuplicate('i', 'e'), false, 'expired after 10 minutes');
}

// 12. No secrets in logs or responses
{
  const secrets = [KEY_A, KEY_B, KEY_C, KEY_D, 'tok-good', 'tok-unregistered', 'tok-badtoken', 'fake-access-', 'PRIVATE KEY', privateKey.split('\n')[1]];
  const haystack = [...logs, ...responses].join('\n');
  for (const secret of secrets) assert.ok(!haystack.includes(secret), `leaked: ${secret.slice(0, 12)}…`);
  assert.ok(logs.some((l) => l.startsWith('notify kind=')), 'relay logs notify outcomes');
  assert.ok(logs.some((l) => l.startsWith('pruned ')), 'relay logs pruning');
  await notify(KEY_A, { kind: 'x\nforged log line' });
  assert.ok(logs.at(-1)?.startsWith('notify kind=other '), 'caller-supplied kind is not echoed into logs');
}

assert.deepEqual(fake.errors, [], 'fake OAuth2/FCM server assertions');
await close(relay);
await close(fakeServer);
rmSync(dir, { recursive: true, force: true });
console.log('test-push-relay: all assertions passed');
