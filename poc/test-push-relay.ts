// bun poc/test-push-relay.ts — integration test for relay/ against a local fake OAuth2 + FCM HTTP v1 server.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Database } from 'bun:sqlite';
import { FCM_SCOPE, FcmClient, isInvalidTokenError, parseServiceAccount } from '../relay/src/fcm.ts';
import { InstallStore } from '../relay/src/install.ts';
import { MAX_BODY_BYTES, extractInstallKey, installIdFor } from '../relay/src/protocol.ts';
import worker, { type Env } from '../relay/src/worker.ts';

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
  onSwap: undefined as ((token: string) => Promise<void> | void) | undefined,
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
      if (token.startsWith('tok-sender')) {
        return json(403, fcmError(403, 'PERMISSION_DENIED', 'SenderId mismatch', [
          { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'SENDER_ID_MISMATCH' },
        ]));
      }
      if (token.startsWith('tok-swap-')) {
        await fake.onSwap?.(token);
        return json(404, fcmError(404, 'NOT_FOUND', 'Requested entity was not found.', [
          { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' },
        ]));
      }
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
// The Worker uses Google's real FCM base URL; point only that host at the local fake server.
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith('https://fcm.googleapis.com/')) {
    return realFetch(fakeUrl + url.slice('https://fcm.googleapis.com'.length), init);
  }
  return realFetch(input, init);
}) as typeof fetch;
const saJson = JSON.stringify({
  type: 'service_account',
  project_id: 'demo-project',
  client_email: 'relay@demo-project.iam.gserviceaccount.com',
  private_key: privateKey,
  token_uri: `${fakeUrl}/token`,
});

// ---- fake Durable Object namespace backed by one in-memory bun:sqlite DB per install id ----
type SqlValue = string | number | null | Uint8Array;

class FakeCursor {
  private readonly rows: Record<string, SqlValue>[];
  constructor(rows: Record<string, SqlValue>[]) {
    this.rows = rows;
  }
  toArray() {
    return this.rows;
  }
  one() {
    if (this.rows.length !== 1) throw new Error(`expected 1 row, got ${this.rows.length}`);
    return this.rows[0];
  }
  [Symbol.iterator]() {
    return this.rows[Symbol.iterator]();
  }
}

class FakeSql {
  readonly db: Database;
  writes = 0;
  constructor(db: Database) {
    this.db = db;
  }
  exec(query: string, ...bindings: unknown[]): FakeCursor {
    const read = /^\s*SELECT\b/i.test(query);
    if (!read) this.writes++;
    const stmt = this.db.query(query);
    if (read) return new FakeCursor(stmt.all(...(bindings as never[])) as Record<string, SqlValue>[]);
    stmt.run(...(bindings as never[]));
    return new FakeCursor([]);
  }
}

type FakeState = { sql: FakeSql; alarm: number | null };

function fakeCtx(st: FakeState): DurableObjectState {
  const storage = {
    sql: st.sql,
    async getAlarm() {
      return st.alarm;
    },
    async setAlarm(time: number | Date) {
      st.alarm = typeof time === 'number' ? time : time.getTime();
      st.sql.writes++;
    },
    async deleteAlarm() {
      st.alarm = null;
      st.sql.writes++;
    },
    async deleteAll() {
      const tables = st.sql.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
      for (const { name } of tables) st.sql.db.exec(`DROP TABLE "${name.replace(/"/g, '""')}"`);
      st.alarm = null;
      st.sql.writes++;
    },
    transactionSync<T>(fn: () => T): T {
      return st.sql.db.transaction(fn)();
    },
  };
  return { storage } as unknown as DurableObjectState;
}

class FakeNamespace {
  readonly states = new Map<string, FakeState>();
  idFromName(name: string) {
    return name;
  }
  get(id: string) {
    return {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const instance = new InstallStore(fakeCtx(this.state(id)));
        return instance.fetch(new Request(input, init));
      },
    };
  }
  state(name: string): FakeState {
    let st = this.states.get(name);
    if (!st) {
      st = { sql: new FakeSql(new Database(':memory:')), alarm: null };
      this.states.set(name, st);
    }
    return st;
  }
  peek(name: string): FakeState | undefined {
    return this.states.get(name);
  }
  alarm(name: string): Promise<void> {
    return new InstallStore(fakeCtx(this.state(name))).alarm();
  }
  tables(name: string): string[] {
    const st = this.peek(name);
    if (!st) return [];
    return (st.sql.db.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map(
      (r) => r.name,
    );
  }
  rows(name: string, table: string): Record<string, SqlValue>[] {
    return this.state(name).sql.exec(`SELECT * FROM "${table}"`).toArray();
  }
}

const namespace = new FakeNamespace();

function makeEnv(opts: { secret?: string | null; limiter?: { limit(o: { key: string }): Promise<{ success: boolean }> } } = {}): Env {
  const env: Record<string, unknown> = { INSTALLS: namespace };
  if (opts.secret !== null) env.FIREBASE_SERVICE_ACCOUNT_JSON = opts.secret ?? saJson;
  if (opts.limiter) env.RATE_LIMITER = opts.limiter;
  return env as unknown as Env;
}
const env = makeEnv();

// ---- worker + fake helpers -----------------------------------------------------------
const origConsoleLog = console.log;
const logs: string[] = [];
console.log = (...args: unknown[]) => {
  logs.push(args.map(String).join(' '));
};
const responses: string[] = [];

type Res = { status: number; json: Record<string, unknown>; headers: Headers; text: string };
type CallOpts = {
  key?: string;
  auth?: string;
  body?: unknown;
  raw?: string;
  headers?: Record<string, string>;
  stream?: ReadableStream<Uint8Array>;
  env?: Env;
};

async function call(method: string, path: string, opts: CallOpts = {}): Promise<Res> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...opts.headers };
  if (opts.key) headers.authorization = `Bearer ${opts.key}`;
  if (opts.auth !== undefined) headers.authorization = opts.auth;
  const init: RequestInit & { duplex?: string } = { method, headers };
  if (opts.stream) {
    init.body = opts.stream;
    init.duplex = 'half';
  } else if (opts.raw !== undefined) init.body = opts.raw;
  else if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  const res = await worker.fetch(new Request(`https://relay.test${path}`, init), opts.env ?? env);
  const text = await res.text();
  responses.push(text);
  return { status: res.status, json: JSON.parse(text), headers: res.headers, text };
}

const assertRes = (res: Res, status: number, json: Record<string, unknown>, message = '') =>
  assert.deepEqual({ status: res.status, json: res.json }, { status, json }, message);
const register = (key: string, body: Record<string, unknown>, opts: { env?: Env } = {}) =>
  call('POST', '/devices/register', { key, body: { platform: 'android', ...body }, ...opts });
const notify = (key: string, body: unknown, opts: { env?: Env } = {}) => call('POST', '/notify', { key, body, ...opts });
const lastSend = () => fake.sends[fake.sends.length - 1];

const KEY_A = randomBytes(32).toString('base64url');
const KEY_B = randomBytes(32).toString('base64url');
const KEY_C = randomBytes(48).toString('base64url');
const KEY_D = randomBytes(32).toString('base64url');
const ID_A = await installIdFor(KEY_A);
const allKeys = [KEY_A, KEY_B, KEY_C, KEY_D];

// 1. /health is unauthenticated
assertRes(await call('GET', '/health'), 200, { ok: true, service: 'hermate-push-relay', version: 1 });

// 2. Auth: missing / malformed bearer is rejected everywhere else
{
  const unauthorized = { error: 'unauthorized' };
  for (const [method, path] of [['POST', '/notify'], ['POST', '/devices/register'], ['POST', '/activity'], ['DELETE', '/devices/abcd'], ['GET', '/nope']]) {
    assertRes(await call(method, path, method === 'GET' ? {} : { body: {} }), 401, unauthorized, `${method} ${path}`);
  }
  for (const auth of [`Basic ${KEY_A}`, 'Bearer short', `Bearer ${KEY_A}!`, `Bearer ${'a'.repeat(257)}`, `Bearer  ${KEY_A}`, 'Bearer']) {
    assertRes(await call('POST', '/notify', { auth, body: {} }), 401, unauthorized, auth);
  }
  assert.equal(extractInstallKey(`Bearer ${'a'.repeat(32)}`), 'a'.repeat(32));
  assert.equal(extractInstallKey(`Bearer ${'a'.repeat(31)}`), null);
  assert.equal(extractInstallKey(undefined), null);
  assert.equal(ID_A, createHash('sha256').update(KEY_A).digest('hex'));
}

// 3. Register validation and body limits (nothing persisted by rejected requests)
{
  const invalid = { error: 'invalid_body' };
  assertRes(await call('POST', '/devices/register', { key: KEY_A, raw: '{not json' }), 400, { error: 'invalid_json' });
  assertRes(await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-x', platform: 'ios' }), 400, invalid);
  assertRes(await register(KEY_A, { device_id: 'ab', fcm_token: 'tok-x' }), 400, invalid);
  assertRes(await register(KEY_A, { device_id: 'bad/slash', fcm_token: 'tok-x' }), 400, invalid);
  assertRes(await register(KEY_A, { device_id: 'phone-1' }), 400, invalid);
  assertRes(await register(KEY_A, { device_id: 'phone-1', fcm_token: 'x'.repeat(4097) }), 400, invalid);
  assertRes(await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-x', prefs: { reply: 'no' } }), 400, invalid);
  assertRes(await call('POST', '/devices/register', { key: KEY_A, body: [] }), 400, invalid);
  const big = await call('POST', '/devices/register', { key: KEY_A, raw: JSON.stringify({ pad: 'x'.repeat(MAX_BODY_BYTES) }) });
  assertRes(big, 413, { error: 'payload_too_large' });
  assertRes(await call('POST', '/notify', { key: KEY_A, raw: JSON.stringify({ body: 'x'.repeat(MAX_BODY_BYTES) }) }), 413, { error: 'payload_too_large' });
  // Streamed body over the limit without a usable content-length must still be rejected.
  const tooLarge = JSON.stringify({ body: 'x'.repeat(MAX_BODY_BYTES) });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(tooLarge));
      controller.close();
    },
  });
  assertRes(await call('POST', '/notify', { key: KEY_A, stream }), 413, { error: 'payload_too_large' });
  assertRes(
    await call('POST', '/notify', { key: KEY_A, raw: '{}', headers: { 'content-length': String(MAX_BODY_BYTES + 1) } }),
    413,
    { error: 'payload_too_large' },
  );
  assert.equal(namespace.peek(ID_A), undefined, 'rejected requests never touch install storage');
}

// 4. Register + update (registered_at preserved, prefs merged, label preserved)
let phoneRegisteredAt = '';
{
  const first = await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1', label: 'Pixel', prefs: { routine: false } });
  assert.equal(first.status, 200);
  assert.equal(first.json.ok, true);
  assert.equal(first.json.install_id, ID_A);
  assert.equal(first.json.device_id, 'phone-1');
  phoneRegisteredAt = String(first.json.registered_at);
  assert.ok(!Number.isNaN(Date.parse(phoneRegisteredAt)));
  await sleep(5);
  const update = await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1b', prefs: { approval: true } });
  assert.equal(update.json.registered_at, phoneRegisteredAt);
  assert.equal((await register(KEY_A, { device_id: 'tablet-2', fcm_token: 'tok-good-2', prefs: { reply: false } })).status, 200);

  const devices = namespace.rows(ID_A, 'devices');
  const phone = devices.find((d) => d.device_id === 'phone-1')!;
  assert.equal(phone.fcm_token, 'tok-good-1b');
  assert.equal(phone.label, 'Pixel');
  assert.equal(phone.prefs_reply, 1);
  assert.equal(phone.prefs_approval, 1);
  assert.equal(phone.prefs_routine, 0);
  const tablet = devices.find((d) => d.device_id === 'tablet-2')!;
  assert.equal(tablet.prefs_reply, 0);
  assert.equal(tablet.prefs_approval, 1);
  assert.equal(tablet.prefs_routine, 1);
  assert.ok(!JSON.stringify(devices).includes(KEY_A), 'raw install_key never stored');
}

// 5. /notify: no devices, full data-only mapping, dedupe, prefs filtering
const sealed = { v: 1, data: Buffer.from('opaque-ciphertext').toString('base64') };
{
  assertRes(await notify(KEY_B, { kind: 'reply' }), 200, { status: 'suppressed', reason: 'no_devices' });

  const before = fake.sends.length;
  const reply = await notify(KEY_A, {
    title: 'Hermes Agent',
    body: 'New activity. Open Hermes Agent to view.',
    kind: 'reply',
    thread_id: 'thread-hmac',
    subtitle: 'ignored extra key',
    hermes: { session_id: 'sess-1', source: 'desktop', desktop_active: false, sealed, event_id: 'evt-1' },
  });
  assertRes(reply, 200, { status: 'ok', sent: 1, failed: 0 });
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
  assertRes(await notify(KEY_A, { kind: 'reply', hermes: { event_id: 'evt-1' } }), 200, { status: 'suppressed', reason: 'duplicate' });
  assert.equal(fake.sends.length, before + 1);
  assertRes(await notify(KEY_B, { hermes: { event_id: 'evt-1' } }), 200, { status: 'suppressed', reason: 'no_devices' });

  // Defaults: kind delivery -> prefs.routine (phone off), generic title/body, empty optional keys omitted.
  assertRes(await notify(KEY_A, {}), 200, { status: 'ok', sent: 1, failed: 0 });
  assert.equal(lastSend().token, 'tok-good-2');
  assert.deepEqual(lastSend().data, {
    hermate_v: '1',
    kind: 'delivery',
    title: 'Hermes Agent',
    body: 'New activity. Open Hermes Agent to view.',
    install_id: ID_A,
  });

  for (const kind of ['approval', 'clarify', 'input', 'sudo', 'secret', 'turn_error', 'credits', 'system']) {
    assertRes(await notify(KEY_A, { kind }), 200, { status: 'ok', sent: 2, failed: 0 }, kind);
  }
  for (const v of Object.values(lastSend().data)) assert.equal(typeof v, 'string');

  // All devices filtered out
  await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1b', prefs: { reply: false } });
  assertRes(await notify(KEY_A, { kind: 'reply' }), 200, { status: 'suppressed', reason: 'filtered' });
  await register(KEY_A, { device_id: 'phone-1', fcm_token: 'tok-good-1b', prefs: { reply: true, routine: true } });

  // Malformed payloads
  const invalid = { error: 'invalid_body' };
  assertRes(await notify(KEY_A, { title: 1 }), 400, invalid);
  assertRes(await notify(KEY_A, { hermes: { sealed: { v: '1', data: 'x' } } }), 400, invalid);
  assertRes(await notify(KEY_A, { hermes: { sealed: { v: 1 } } }), 400, invalid);
  assertRes(await notify(KEY_A, { hermes: 'x' }), 400, invalid);
  assertRes(await notify(KEY_A, ['x']), 400, invalid);
  assertRes(await call('POST', '/notify', { key: KEY_A, raw: 'nope' }), 400, { error: 'invalid_json' });

  assert.equal(fake.tokenCalls, 1, 'access token cached across sends');
}

// 6. Invalid-token pruning (UNREGISTERED, INVALID_ARGUMENT on message.token) vs. transient failures
{
  await register(KEY_A, { device_id: 'dead-3', fcm_token: 'tok-unregistered-3' });
  assertRes(await notify(KEY_A, { kind: 'system' }), 200, { status: 'ok', sent: 2, failed: 1 });
  assert.equal(namespace.rows(ID_A, 'devices').find((d) => d.device_id === 'dead-3'), undefined, 'UNREGISTERED token pruned');

  await register(KEY_C, { device_id: 'flaky-1', fcm_token: 'tok-500' });
  await register(KEY_C, { device_id: 'big-1', fcm_token: 'tok-toobig' });
  await register(KEY_C, { device_id: 'nf-1', fcm_token: 'tok-notfound' });
  await register(KEY_C, { device_id: 'bad-1', fcm_token: 'tok-badtoken' });
  await register(KEY_C, { device_id: 'sender-1', fcm_token: 'tok-sender' });
  assertRes(await notify(KEY_C, { kind: 'system' }), 200, { status: 'failed', sent: 0, failed: 5 });
  assert.deepEqual(
    namespace.rows(await installIdFor(KEY_C), 'devices').map((d) => d.device_id).sort(),
    ['big-1', 'flaky-1', 'nf-1', 'sender-1'],
    'only the invalid registration token is pruned',
  );
}

// 7. /devices/:id/test, delete, not-implemented routes
{
  assertRes(await call('POST', '/devices/phone-1/test', { key: KEY_A }), 200, { status: 'ok', sent: 1 });
  assert.deepEqual(lastSend().data, {
    hermate_v: '1',
    kind: 'test',
    title: 'Hermate',
    body: 'テスト通知が届きました',
    install_id: ID_A,
  });
  assert.equal('notification' in lastSend(), false);
  assertRes(await call('POST', '/devices/phone-1/test', { key: KEY_A, body: { sealed } }), 200, { status: 'ok', sent: 1 });
  assert.equal(lastSend().data.sealed_v, '1');
  assert.equal(lastSend().data.sealed_data, sealed.data);
  assertRes(await call('POST', '/devices/phone-1/test', { key: KEY_A, body: { sealed: { v: 1 } } }), 400, { error: 'invalid_body' });
  assertRes(await call('POST', '/devices/phone-1/test', { key: KEY_B }), 404, { error: 'device_not_found' });
  assertRes(await call('POST', '/devices/missing-9/test', { key: KEY_A }), 404, { error: 'device_not_found' });

  await register(KEY_A, { device_id: 'dead-4', fcm_token: 'tok-unregistered-4' });
  assertRes(await call('POST', '/devices/dead-4/test', { key: KEY_A }), 502, { status: 'failed', error: 'fcm_error' });
  assert.equal(namespace.rows(ID_A, 'devices').find((d) => d.device_id === 'dead-4'), undefined);

  assertRes(await call('POST', '/activity', { key: KEY_A, body: {} }), 404, { error: 'not_implemented' });
  assertRes(await call('POST', '/devices/phone-1/wake', { key: KEY_A, body: {} }), 404, { error: 'not_implemented' });
  assertRes(await call('GET', '/devices/phone-1', { key: KEY_A }), 404, { error: 'not_found' });

  assertRes(await call('DELETE', '/devices/tablet-2', { key: KEY_B }), 200, { ok: true, removed: false });
  assertRes(await call('DELETE', '/devices/tablet-2', { key: KEY_A }), 200, { ok: true, removed: true });
  assertRes(await call('DELETE', '/devices/tablet-2', { key: KEY_A }), 200, { ok: true, removed: false });
  assert.deepEqual(namespace.rows(ID_A, 'devices').map((d) => d.device_id), ['phone-1']);
  const stB = namespace.peek(await installIdFor(KEY_B));
  assert.ok(stB);
  assert.equal(stB.sql.writes, 0, 'DELETE on an unknown install writes nothing');
  assert.deepEqual(namespace.tables(await installIdFor(KEY_B)), []);
}

// 8. 401 from FCM drops the cached access token and retries once; parallel 401s refresh only once
{
  let calls = fake.tokenCalls;
  fake.reject401 = 1;
  assertRes(await notify(KEY_A, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 });
  assert.equal(fake.tokenCalls, calls + 1);

  await register(KEY_A, { device_id: 'tablet-5', fcm_token: 'tok-good-5' });
  calls = fake.tokenCalls;
  fake.reject401 = 2;
  fake.holdLast401 = true;
  assertRes(await notify(KEY_A, { kind: 'system' }), 200, { status: 'ok', sent: 2, failed: 0 });
  fake.holdLast401 = false;
  assert.equal(fake.tokenCalls, calls + 1, 'a late 401 keeps the freshly refreshed token');
  await call('DELETE', '/devices/tablet-5', { key: KEY_A });
}

// 9. Device ids such as "__proto__" / "constructor" are plain keys
{
  assert.equal((await register(KEY_D, { device_id: '__proto__', fcm_token: 'tok-good-proto' })).status, 200);
  assert.equal(namespace.rows(await installIdFor(KEY_D), 'devices')[0].fcm_token, 'tok-good-proto');
  assertRes(await notify(KEY_D, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 });
  assertRes(await call('DELETE', '/devices/constructor', { key: KEY_D }), 200, { ok: true, removed: false });
  assertRes(await call('POST', '/devices/constructor/test', { key: KEY_D }), 404, { error: 'device_not_found' });
}

// 10. Access token caching with a 5-minute refresh buffer; concurrent callers share one fetch
{
  let t = Date.now();
  const client = new FcmClient({ serviceAccount: parseServiceAccount(saJson), fcmBaseUrl: fakeUrl, now: () => t });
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

// 11. Error classification and service-account parsing (pure units)
{
  assert.equal(isInvalidTokenError({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }).invalid, true);
  assert.equal(isInvalidTokenError({ error: { status: 'NOT_FOUND' } }).invalid, false);
  assert.equal(isInvalidTokenError({ error: { status: 'INVALID_ARGUMENT', message: 'Android message is too big' } }).invalid, false);
  assert.equal(isInvalidTokenError({ error: { status: 'INVALID_ARGUMENT', message: 'The registration token is not a valid FCM registration token' } }).invalid, true);
  assert.equal(isInvalidTokenError({ error: { status: 'PERMISSION_DENIED', details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } }).invalid, false);
  assert.equal(isInvalidTokenError(undefined).invalid, false);

  const marker = 'SA_MARKER_DO_NOT_ECHO';
  assert.throws(() => parseServiceAccount(`{"private_key":"${marker}`), (err: Error) => !err.message.includes(marker));
  assert.throws(() => parseServiceAccount('[]'), /not a JSON object/);
  assert.throws(() => parseServiceAccount(JSON.stringify({ project_id: 'p', client_email: 'e@x' })), /missing "private_key"/);
  const badKey = new FcmClient({
    serviceAccount: { project_id: 'p', client_email: 'e@x', private_key: `-----BEGIN PRIVATE KEY-----\n${marker}\n-----END PRIVATE KEY-----\n` },
  });
  await assert.rejects(() => badKey.ready(), (err: Error) => !err.message.includes(marker));
}

// 12. Missing / invalid Firebase secret: health + registration work; sends fail safely
{
  const marker = 'SECRET_MARKER_XYZ';
  const noSecret = makeEnv({ secret: null });
  const badJson = makeEnv({ secret: `{"project_id":"p","private_key":"${marker}` });
  const badKey = makeEnv({
    secret: JSON.stringify({
      project_id: 'p',
      client_email: 'e@x',
      private_key: `-----BEGIN PRIVATE KEY-----\n${marker}\n-----END PRIVATE KEY-----\n`,
    }),
  });
  const key = randomBytes(32).toString('base64url');
  allKeys.push(key);
  assertRes(await call('GET', '/health', { env: noSecret }), 200, { ok: true, service: 'hermate-push-relay', version: 1 });
  const reg = await register(key, { device_id: 'nosecret-1', fcm_token: 'tok-good-ns' }, { env: noSecret });
  assert.equal(reg.status, 200);
  assert.equal(reg.json.ok, true);
  assert.equal(reg.json.install_id, await installIdFor(key));
  assert.equal(reg.json.device_id, 'nosecret-1');
  assertRes(await notify(key, { kind: 'system' }, { env: noSecret }), 500, { error: 'internal' });
  assertRes(await call('POST', '/devices/nosecret-1/test', { key, env: noSecret }), 502, { status: 'failed', error: 'fcm_error' });
  for (const bad of [badJson, badKey]) {
    assertRes(await call('GET', '/health', { env: bad }), 200, { ok: true, service: 'hermate-push-relay', version: 1 });
    assertRes(await notify(key, { kind: 'system' }, { env: bad }), 500, { error: 'internal' });
    assertRes(await call('POST', '/devices/nosecret-1/test', { key, env: bad }), 502, { status: 'failed', error: 'fcm_error' });
  }
  assert.equal(namespace.rows(await installIdFor(key), 'devices').length, 1, 'registration still works without a valid secret');
  // A missing secret fails before the rate counter or event dedupe are touched.
  assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-bad-secret' } }, { env: noSecret }), 500, { error: 'internal' });
  assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-bad-secret' } }), 200, { status: 'ok', sent: 1, failed: 0 });
  assert.equal(namespace.rows(await installIdFor(key), 'rate')[0].day_count, 1);
  assert.ok(logs.some((l) => l.startsWith('[hermate-relay] internal error:')), 'secret errors are logged');
  const secretLogs = logs.join('\n');
  assert.ok(!secretLogs.includes(marker), 'invalid secret content is never logged');
  assert.ok(!secretLogs.includes(saJson.slice(0, 40)), 'valid secret content is never logged');
}

// 13. Device limit (10) and same-token replacement
{
  const key = randomBytes(32).toString('base64url');
  const id = await installIdFor(key);
  allKeys.push(key);
  for (let i = 1; i <= 10; i++) {
    assert.equal((await register(key, { device_id: `dev-${String(i).padStart(2, '0')}`, fcm_token: `tok-good-many-${i}` })).status, 200);
  }
  const blocked = await register(key, { device_id: 'dev-11', fcm_token: 'tok-good-many-11' });
  assertRes(blocked, 429, { error: 'too_many_devices' });
  assert.equal(blocked.headers.get('retry-after'), null);
  assert.equal(namespace.rows(id, 'devices').length, 10);
  const upsert = await register(key, { device_id: 'dev-10', fcm_token: 'tok-good-many-10b', label: 'Tenth', prefs: { routine: false } });
  assert.equal(upsert.status, 200);
  assert.equal(upsert.json.device_id, 'dev-10');
  assert.equal(namespace.rows(id, 'devices').length, 10);
  assert.equal(namespace.rows(id, 'devices').find((d) => d.device_id === 'dev-10')!.fcm_token, 'tok-good-many-10b');

  // A reinstalled device with the same FCM token replaces its old row instead of counting twice.
  const key2 = randomBytes(32).toString('base64url');
  const id2 = await installIdFor(key2);
  allKeys.push(key2);
  assert.equal((await register(key2, { device_id: 'old-1', fcm_token: 'tok-good-same' })).status, 200);
  assert.equal((await register(key2, { device_id: 'new-2', fcm_token: 'tok-good-same' })).status, 200);
  assert.deepEqual(namespace.rows(id2, 'devices').map((d) => d.device_id), ['new-2']);
  assertRes(await notify(key2, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 });
  assert.equal(lastSend().token, 'tok-good-same');
  assert.equal((await register(key2, { device_id: 'new-3', fcm_token: 'tok-good-same' })).status, 200);
  assert.deepEqual(namespace.rows(id2, 'devices').map((d) => d.device_id), ['new-3']);
}

// 14. Unknown installs never write to storage (and do not record events)
{
  const key = randomBytes(32).toString('base64url');
  const id = await installIdFor(key);
  allKeys.push(key);
  assertRes(await notify(key, { kind: 'reply', hermes: { event_id: 'evt-unknown' } }), 200, { status: 'suppressed', reason: 'no_devices' });
  assertRes(await call('POST', '/devices/none-1/test', { key }), 404, { error: 'device_not_found' });
  assertRes(await call('DELETE', '/devices/none-1', { key }), 200, { ok: true, removed: false });
  const st = namespace.peek(id);
  assert.ok(st, 'stub was addressed');
  assert.equal(st.sql.writes, 0, 'unknown install performs no writes');
  assert.deepEqual(namespace.tables(id), []);
  assert.equal(st.alarm, null);
  await register(key, { device_id: 'fresh-1', fcm_token: 'tok-good-fresh' });
  assertRes(await notify(key, { kind: 'reply', hermes: { event_id: 'evt-unknown' } }), 200, { status: 'ok', sent: 1, failed: 0 });
}

// 15. Per-IP rate limit binding: all routes except /health; absent binding is skipped
{
  const ipCalls: string[] = [];
  let ipOk = true;
  const limiter = {
    async limit({ key }: { key: string }) {
      ipCalls.push(key);
      return { success: ipOk };
    },
  };
  const envIp = makeEnv({ limiter });
  assertRes(await call('GET', '/health', { env: envIp }), 200, { ok: true, service: 'hermate-push-relay', version: 1 });
  assert.equal(ipCalls.length, 0, '/health bypasses the per-IP limiter');
  assertRes(await notify(KEY_D, { kind: 'system' }, { env: envIp, headers: { 'cf-connecting-ip': '203.0.113.7' } }), 200, {
    status: 'ok',
    sent: 1,
    failed: 0,
  });
  assert.deepEqual(ipCalls, ['203.0.113.7']);
  ipOk = false;
  const limited = await call('POST', '/notify', { env: envIp, headers: { 'cf-connecting-ip': '203.0.113.7' }, body: {} });
  assertRes(limited, 429, { error: 'rate_limited' });
  assert.equal(limited.headers.get('retry-after'), '60');
  assertRes(await call('GET', '/nope', { env: envIp }), 429, { error: 'rate_limited' });
  assertRes(await call('GET', '/health', { env: envIp }), 200, { ok: true, service: 'hermate-push-relay', version: 1 });
  assertRes(await notify(KEY_D, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 }, 'without the binding requests are not IP-limited');
}

// 16. A re-registered token is not pruned by an in-flight send's UNREGISTERED result
{
  const key = randomBytes(32).toString('base64url');
  const id = await installIdFor(key);
  allKeys.push(key);
  await register(key, { device_id: 'swap-1', fcm_token: 'tok-swap-1' });
  let swapped = false;
  fake.onSwap = async () => {
    swapped = true;
    const res = await register(key, { device_id: 'swap-1', fcm_token: 'tok-good-swapped' });
    assert.equal(res.status, 200);
  };
  try {
    assertRes(await notify(key, { kind: 'system' }), 200, { status: 'failed', sent: 0, failed: 1 });
  } finally {
    fake.onSwap = undefined;
  }
  assert.equal(swapped, true);
  assert.equal(namespace.rows(id, 'devices')[0].fcm_token, 'tok-good-swapped', 'old token prune does not delete the re-registered row');
  assertRes(await notify(key, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 });
  assert.equal(lastSend().token, 'tok-good-swapped');
}

// 17. Per-install limits: 30/min, 500/day, shared with /test, reset, 429 keeps event_id, delete keeps counters
{
  const realNow = Date.now;
  let fakeNow = Date.UTC(2026, 0, 5, 12, 0, 10);
  Date.now = () => fakeNow;
  try {
    const key = randomBytes(32).toString('base64url');
    const id = await installIdFor(key);
    allKeys.push(key);
    await register(key, { device_id: 'rate-1', fcm_token: 'tok-good-rate' });

    for (let i = 0; i < 30; i++) {
      assertRes(await notify(key, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 }, `minute send ${i + 1}`);
    }
    const sendsAtLimit = fake.sends.length;
    assertRes(await notify(key, { kind: 'system' }), 429, { error: 'rate_limited' });
    assert.equal((await notify(key, { kind: 'system' })).headers.get('retry-after'), '50');
    assert.equal(fake.sends.length, sendsAtLimit, 'rate-limited notify does not reach FCM');

    // Removing and re-registering a device must not reset the counters.
    assertRes(await call('DELETE', '/devices/rate-1', { key }), 200, { ok: true, removed: true });
    assert.equal(namespace.tables(id).includes('rate'), true, 'counters survive device deletion');
    await register(key, { device_id: 'rate-1', fcm_token: 'tok-good-rate' });
    assertRes(await notify(key, { kind: 'system' }), 429, { error: 'rate_limited' });

    // A 429 does not burn the event_id: the same event is accepted once the minute window resets.
    assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-after-429' } }), 429, { error: 'rate_limited' });
    fakeNow += 50_000; // 12:01:00
    assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-after-429' } }), 200, { status: 'ok', sent: 1, failed: 0 });
    assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-after-429' } }), 200, { status: 'suppressed', reason: 'duplicate' });

    // /notify and /test share the same per-install counter.
    const shareKey = randomBytes(32).toString('base64url');
    allKeys.push(shareKey);
    await register(shareKey, { device_id: 'share-1', fcm_token: 'tok-good-share' });
    for (let i = 0; i < 29; i++) assertRes(await notify(shareKey, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 });
    assertRes(await call('POST', '/devices/share-1/test', { key: shareKey }), 200, { status: 'ok', sent: 1 });
    const sendsBeforeDeniedTest = fake.sends.length;
    const deniedTest = await call('POST', '/devices/share-1/test', { key: shareKey });
    assertRes(deniedTest, 429, { error: 'rate_limited' });
    assert.equal(deniedTest.headers.get('retry-after'), '60');
    assertRes(await notify(shareKey, { kind: 'system' }), 429, { error: 'rate_limited' });
    assert.equal(fake.sends.length, sendsBeforeDeniedTest, 'rate-limited /test does not reach FCM');

    // Filtered and duplicate requests do not consume the rate limit.
    const skipKey = randomBytes(32).toString('base64url');
    allKeys.push(skipKey);
    await register(skipKey, { device_id: 'skip-1', fcm_token: 'tok-good-skip', prefs: { routine: false } });
    for (let i = 0; i < 35; i++) assertRes(await notify(skipKey, { kind: 'delivery' }), 200, { status: 'suppressed', reason: 'filtered' });
    await register(skipKey, { device_id: 'skip-1', fcm_token: 'tok-good-skip', prefs: { routine: true } });
    assertRes(await notify(skipKey, { kind: 'delivery', hermes: { event_id: 'evt-skip' } }), 200, { status: 'ok', sent: 1, failed: 0 });
    for (let i = 0; i < 35; i++) {
      assertRes(await notify(skipKey, { kind: 'delivery', hermes: { event_id: 'evt-skip' } }), 200, { status: 'suppressed', reason: 'duplicate' });
    }
    for (let i = 0; i < 29; i++) assertRes(await notify(skipKey, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 });
    assertRes(await notify(skipKey, { kind: 'system' }), 429, { error: 'rate_limited' }, 'only 30 requests that reached FCM counted');

    // Daily limit: fill the rest of the 500 for the first install (31 accepted so far today).
    let dayCount = 31;
    let minuteCount = 1;
    const sendsBeforeFill = fake.sends.length;
    while (dayCount < 500) {
      if (minuteCount === 30) {
        fakeNow += 60_000;
        minuteCount = 0;
        continue;
      }
      assertRes(await notify(key, { kind: 'system' }), 200, { status: 'ok', sent: 1, failed: 0 });
      dayCount++;
      minuteCount++;
    }
    assert.equal(fake.sends.length, sendsBeforeFill + 469);
    const dayStart = Math.floor(fakeNow / 86_400_000) * 86_400_000;
    const blocked = await notify(key, { kind: 'system', hermes: { event_id: 'evt-daily-blocked' } });
    assertRes(blocked, 429, { error: 'rate_limited' });
    assert.equal(blocked.headers.get('retry-after'), String(Math.ceil((dayStart + 86_400_000 - fakeNow) / 1000)));
    fakeNow = dayStart + 86_400_000;
    assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-daily-blocked' } }), 200, { status: 'ok', sent: 1, failed: 0 });
  } finally {
    Date.now = realNow;
  }
}

// 18. DO alarm cleanup: expired events/counters, dedupe TTL, deleteAll for abandoned installs
{
  const realNow = Date.now;
  const base = Date.UTC(2026, 1, 10, 12, 0, 20);
  const minuteStart = Math.floor(base / 60_000) * 60_000;
  const dayStart = Math.floor(base / 86_400_000) * 86_400_000;
  let fakeNow = base;
  Date.now = () => fakeNow;
  try {
    const key = randomBytes(32).toString('base64url');
    const id = await installIdFor(key);
    allKeys.push(key);
    await register(key, { device_id: 'alarm-1', fcm_token: 'tok-good-alarm' });
    assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-alarm' } }), 200, { status: 'ok', sent: 1, failed: 0 });
    const st = namespace.state(id);
    assert.equal(st.alarm, minuteStart + 60_000, 'alarm set for the next counter/event expiry');

    // One minute later: minute counter resets, the 10-minute event and daily counter stay.
    fakeNow = minuteStart + 60_000 + 1;
    await namespace.alarm(id);
    assert.equal(namespace.tables(id).includes('devices'), true);
    assert.equal(namespace.rows(id, 'devices').length, 1, 'device stays while alive');
    assert.equal(namespace.rows(id, 'events').length, 1, 'unexpired event stays');
    assert.equal(namespace.rows(id, 'rate')[0].minute_count, 0);
    assert.equal(namespace.rows(id, 'rate')[0].day_count, 1);
    assert.equal(st.alarm, base + 10 * 60 * 1000, 'alarm rescheduled for the event expiry');

    // Duplicate inside 10 minutes; after the alarm purges the expired event, the id is accepted again.
    fakeNow = base + 5 * 60 * 1000;
    assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-alarm' } }), 200, { status: 'suppressed', reason: 'duplicate' });
    fakeNow = base + 10 * 60 * 1000 + 1;
    await namespace.alarm(id);
    assert.equal(namespace.rows(id, 'events').length, 0);
    assert.equal(st.alarm, dayStart + 86_400_000, 'alarm moves to the daily counter expiry');
    assertRes(await notify(key, { kind: 'system', hermes: { event_id: 'evt-alarm' } }), 200, { status: 'ok', sent: 1, failed: 0 });

    // Abandoned install: delete the last device while counters are live, then let the alarm wipe everything.
    const wipeKey = randomBytes(32).toString('base64url');
    const wipeId = await installIdFor(wipeKey);
    allKeys.push(wipeKey);
    await register(wipeKey, { device_id: 'wipe-1', fcm_token: 'tok-good-wipe' });
    assertRes(await notify(wipeKey, { kind: 'system', hermes: { event_id: 'evt-wipe' } }), 200, { status: 'ok', sent: 1, failed: 0 });
    assertRes(await call('DELETE', '/devices/wipe-1', { key: wipeKey }), 200, { ok: true, removed: true });
    const wipeState = namespace.state(wipeId);
    assert.equal(namespace.tables(wipeId).includes('rate'), true, 'counters stay after the last device is removed');
    assert.equal(wipeState.alarm, Math.floor(fakeNow / 60_000) * 60_000 + 60_000);
    fakeNow = dayStart + 86_400_000 + 1000;
    await namespace.alarm(wipeId);
    assert.deepEqual(namespace.tables(wipeId), [], 'deleteAll clears the abandoned install');
    assert.equal(wipeState.alarm, null);
  } finally {
    Date.now = realNow;
  }
}

// 22. Device registrations expire 270 days after updated_at; register ensures the alarm and cleanup re-arms it.
{
  const realNow = Date.now;
  const base = Date.UTC(2026, 5, 1, 12, 0, 0);
  const ttl = 270 * 86_400_000;
  let fakeNow = base;
  Date.now = () => fakeNow;
  try {
    const key = randomBytes(32).toString('base64url');
    const id = await installIdFor(key);
    allKeys.push(key);
    await register(key, { device_id: 'expire-1', fcm_token: 'tok-good-expire-1' });
    const st = namespace.state(id);
    assert.equal(st.alarm, base + ttl, 'register ensures an alarm for the device expiry');
    fakeNow = base + 1000;
    await register(key, { device_id: 'expire-2', fcm_token: 'tok-good-expire-2' });
    assert.equal(st.alarm, base + ttl, 'earlier device expiry stays the next alarm');
    fakeNow = base + ttl + 1;
    await namespace.alarm(id);
    assert.deepEqual(namespace.rows(id, 'devices').map((d) => d.device_id), ['expire-2']);
    assert.equal(st.alarm, base + 1000 + ttl, 'alarm re-armed for the next device expiry');
    fakeNow = base + 1000 + ttl + 1;
    await namespace.alarm(id);
    assert.deepEqual(namespace.tables(id), [], 'empty install is wiped after its last device expires');
    assert.equal(st.alarm, null);
  } finally {
    Date.now = realNow;
  }
}

// Old relay state files stay ignored, and the docs mention the registration expiry.
{
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const ignored = read('../.gitignore');
  assert.ok(ignored.includes('relay/state*.json*') && ignored.includes('relay-state*.json*'));
  assert.match(read('../relay/README.md'), /270 日/);
}

// 19. Install isolation (devices, dedupe, limits)
{
  const keyX = randomBytes(32).toString('base64url');
  const keyY = randomBytes(32).toString('base64url');
  allKeys.push(keyX, keyY);
  await register(keyX, { device_id: 'iso-x', fcm_token: 'tok-good-isox' });
  await register(keyY, { device_id: 'iso-y', fcm_token: 'tok-good-isoy' });
  assertRes(await notify(keyX, { kind: 'system', hermes: { event_id: 'evt-iso' } }), 200, { status: 'ok', sent: 1, failed: 0 });
  assertRes(await notify(keyY, { kind: 'system', hermes: { event_id: 'evt-iso' } }), 200, { status: 'ok', sent: 1, failed: 0 });
  assertRes(await notify(keyX, { kind: 'system', hermes: { event_id: 'evt-iso' } }), 200, { status: 'suppressed', reason: 'duplicate' });
  assertRes(await call('POST', '/devices/iso-x/test', { key: keyY }), 404, { error: 'device_not_found' });
}

// 20. Stored rows hold neither install keys nor payload text
{
  const key = randomBytes(32).toString('base64url');
  const id = await installIdFor(key);
  allKeys.push(key);
  const markers = ['TITLE_MARKER_XYZ', 'BODY_MARKER_XYZ', 'SEALED_MARKER_XYZ', 'SESSION_MARKER_XYZ'];
  await register(key, { device_id: 'marker-1', fcm_token: 'tok-good-marker' });
  assertRes(
    await notify(key, {
      title: markers[0],
      body: markers[1],
      kind: 'reply',
      hermes: { event_id: 'evt-marker', session_id: markers[3], sealed: { v: 1, data: markers[2] } },
    }),
    200,
    { status: 'ok', sent: 1, failed: 0 },
  );
  const stored = JSON.stringify(namespace.rows(id, 'events')) + JSON.stringify(namespace.rows(id, 'devices')) + JSON.stringify(namespace.rows(id, 'rate'));
  for (const marker of markers) assert.ok(!stored.includes(marker), `payload text stored: ${marker}`);
  assert.deepEqual(namespace.rows(id, 'events').map((e) => e.event_id), ['evt-marker'], 'event_id itself is stored for dedupe');
  for (const keyValue of allKeys) {
    for (const [installId, st] of namespace.states) {
      assert.ok(!installId.includes(keyValue), 'install key is never the DO name');
      const tables = (st.sql.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
      for (const table of tables) {
        assert.ok(!JSON.stringify(st.sql.exec(`SELECT * FROM "${table}"`).toArray()).includes(keyValue), 'install key never stored');
      }
    }
  }
}

// 21. No secrets in logs or responses; only known kinds named
{
  const forged = await notify(KEY_A, { kind: 'x\nforged log line' });
  assertRes(forged, 200, { status: 'ok', sent: 1, failed: 0 });
  const secrets = [
    ...allKeys,
    'tok-good', 'tok-unregistered', 'tok-badtoken', 'tok-swap', 'tok-sender', 'tok-500', 'tok-toobig',
    'fake-access-', 'PRIVATE KEY', privateKey.split('\n')[1],
    'SA_MARKER_DO_NOT_ECHO', 'SECRET_MARKER_XYZ', 'TITLE_MARKER_XYZ', 'BODY_MARKER_XYZ', 'SEALED_MARKER_XYZ', 'SESSION_MARKER_XYZ',
  ];
  const haystack = [...logs, ...responses].join('\n');
  for (const secret of secrets) assert.ok(!haystack.includes(secret), `leaked: ${secret.slice(0, 12)}…`);
  assert.ok(logs.some((l) => l.startsWith('[hermate-relay] notify kind=')), 'relay logs notify outcomes');
  assert.ok(logs.some((l) => l.startsWith('[hermate-relay] pruned ')), 'relay logs pruning');
  assert.ok(logs.some((l) => l.startsWith('[hermate-relay] registered device install=')), 'relay logs registration');
  assert.ok(logs.some((l) => l.startsWith('[hermate-relay] delete device removed=')), 'relay logs deletion');
  assert.ok(logs.some((l) => l.startsWith('[hermate-relay] test notification ok=')), 'relay logs test notifications');
  assert.ok(
    logs.some((l) => l.startsWith('[hermate-relay] notify kind=other ')),
    'caller-supplied kind is not echoed into logs',
  );
  assert.ok(!logs.some((l) => l.includes('forged log line')), 'newlines in kind do not forge log lines');
}

assert.deepEqual(fake.errors, [], 'fake OAuth2/FCM server assertions');
console.log = origConsoleLog;
globalThis.fetch = realFetch;
await close(fakeServer);
console.log('test-push-relay: all assertions passed');
