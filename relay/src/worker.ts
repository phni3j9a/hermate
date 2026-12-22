// Hermate Push Relay on Cloudflare Workers: HTTP API, per-IP limit, FCM fan-out.
// Install state lives in one SQLite-backed Durable Object per install_id; FCM never runs inside the DO.
import { FcmClient, parseServiceAccount, type FcmSender } from './fcm.ts';
import type { DeviceRecord, NotifyOutcome, RegisterOutcome, TestOutcome } from './install.ts';
import {
  DEVICE_ID_RE,
  KNOWN_KINDS,
  MAX_BODY_BYTES,
  buildFcmData,
  effectiveKind,
  extractInstallKey,
  installIdFor,
  isObject,
  notifyData,
  parseNotifyPayload,
  parseRegisterBody,
  parseSealed,
} from './protocol.ts';

export { InstallStore } from './install.ts';

export interface Env {
  INSTALLS: DurableObjectNamespace;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  RATE_LIMITER?: RateLimit;
}

class HttpError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(String(body.error ?? status));
    this.status = status;
    this.body = body;
  }
}

const INVALID_BODY = () => new HttpError(400, { error: 'invalid_body' });

const reply = (status: number, body: unknown, headers?: Record<string, string>): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

const log = (line: string) => console.log(`[hermate-relay] ${line}`);
const short = (installId: string) => installId.slice(0, 8);
const errMessage = (err: unknown) => (err instanceof Error ? err.message : 'unknown');

/** Parsed JSON body, or undefined when empty. Enforces MAX_BODY_BYTES on the stream, not content-length alone. */
async function readJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
    throw new HttpError(413, { error: 'payload_too_large' });
  }
  if (!request.body) return undefined;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new HttpError(413, { error: 'payload_too_large' });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, { error: 'invalid_json' });
  }
}

// OAuth tokens live in this module-level client; it is rebuilt only when the secret string changes.
let cachedFcm: { secret: string; client: Promise<FcmClient> } | undefined;

function fcmFor(env: Env): Promise<FcmClient> {
  const secret = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!secret) return Promise.reject(new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not configured'));
  if (cachedFcm?.secret !== secret) {
    let client: FcmClient;
    try {
      client = new FcmClient({ serviceAccount: parseServiceAccount(secret) });
    } catch (err) {
      return Promise.reject(err);
    }
    const promise = client.ready().then(() => client);
    cachedFcm = { secret, client: promise };
    promise.catch(() => {
      if (cachedFcm?.client === promise) cachedFcm = undefined;
    });
  }
  return cachedFcm.client;
}

/** Resolves the FCM client, or the configuration error to report if a send would be needed. */
async function resolveFcm(env: Env): Promise<{ fcm?: FcmClient; error?: unknown }> {
  try {
    return { fcm: await fcmFor(env) };
  } catch (err) {
    return { error: err };
  }
}

type InstallStub = {
  fetch(input: string, init?: RequestInit): Promise<Response>;
};

async function callInstall<T>(stub: InstallStub, op: string, body: unknown): Promise<T> {
  const res = await stub.fetch(`https://install${op}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`install store ${op} failed: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Sends to each device, then asks the DO to prune dead tokens only where the stored token is unchanged. */
async function fanOut(
  fcm: FcmSender, stub: InstallStub, installId: string, devices: DeviceRecord[], data: Record<string, string>,
): Promise<{ sent: number; failed: number }> {
  const results = await Promise.all(devices.map((d) => fcm.send(d.fcm_token, data)));
  const dead = devices.filter((_d, i) => {
    const result = results[i];
    return !result.ok && result.invalidToken;
  });
  if (dead.length) {
    const pruned = await callInstall<{ removed: number }>(stub, '/prune', {
      targets: dead.map((d) => ({ device_id: d.device_id, fcm_token: d.fcm_token })),
    });
    if (pruned.removed > 0) log(`pruned ${pruned.removed} device(s) with invalid FCM tokens install=${short(installId)}`);
  }
  results.forEach((r) => {
    if (!r.ok) log(`fcm send failed status=${r.status} code=${r.errorCode ?? '-'} install=${short(installId)}`);
  });
  const sent = results.filter((r) => r.ok).length;
  return { sent, failed: results.length - sent };
}

async function handle(request: Request, env: Env): Promise<Response> {
  const method = request.method;
  const path = new URL(request.url).pathname;

  if (method === 'GET' && path === '/health') {
    return reply(200, { ok: true, service: 'hermate-push-relay', version: 1 });
  }

  if (env.RATE_LIMITER) {
    const key = request.headers.get('cf-connecting-ip') ?? 'unknown';
    const { success } = await env.RATE_LIMITER.limit({ key });
    if (!success) return reply(429, { error: 'rate_limited' }, { 'retry-after': '60' });
  }

  const installKey = extractInstallKey(request.headers.get('authorization') ?? undefined);
  if (!installKey) return reply(401, { error: 'unauthorized' });
  const installId = await installIdFor(installKey);
  const stub = env.INSTALLS.get(env.INSTALLS.idFromName(installId)) as unknown as InstallStub;

  if (method === 'POST' && path === '/notify') {
    const payload = parseNotifyPayload(await readJson(request));
    if (!payload) throw INVALID_BODY();
    const kind = effectiveKind(payload);
    const eventId = payload.hermes?.event_id;
    const { fcm, error } = await resolveFcm(env);
    const outcome = await callInstall<NotifyOutcome>(stub, '/notify', {
      kind,
      ...(eventId ? { eventId } : {}),
      canSend: !!fcm,
    });
    if (outcome.status === 'suppressed') return reply(200, { status: 'suppressed', reason: outcome.reason });
    if (outcome.status === 'rate_limited') {
      return reply(429, { error: 'rate_limited' }, { 'retry-after': String(outcome.retryAfter) });
    }
    if (outcome.status === 'config_error' || !fcm) {
      log(`internal error: ${error ? errMessage(error) : 'FCM client unavailable'}`);
      return reply(500, { error: 'internal' });
    }
    const { sent, failed } = await fanOut(fcm, stub, installId, outcome.devices, notifyData(payload, installId));
    // kind is caller text: only known kinds are named in logs.
    log(`notify kind=${KNOWN_KINDS.has(kind) ? kind : 'other'} sent=${sent} failed=${failed} install=${short(installId)}`);
    return reply(200, { status: sent > 0 ? 'ok' : 'failed', sent, failed });
  }

  if (method === 'POST' && path === '/activity') return reply(404, { error: 'not_implemented' });

  if (method === 'POST' && path === '/devices/register') {
    const input = parseRegisterBody(await readJson(request));
    if (!input) throw INVALID_BODY();
    const outcome = await callInstall<RegisterOutcome>(stub, '/register', input);
    if (!outcome.ok) return reply(429, { error: outcome.error });
    log(`registered device install=${short(installId)}`);
    return reply(200, {
      ok: true,
      install_id: installId,
      device_id: outcome.record.device_id,
      registered_at: outcome.record.registered_at,
    });
  }

  const deviceRoute = /^\/devices\/([^/]+)(\/test|\/wake)?$/.exec(path);
  if (deviceRoute) {
    const [, deviceId, action] = deviceRoute;
    if (method === 'POST' && action === '/wake') return reply(404, { error: 'not_implemented' });
    const isDelete = method === 'DELETE' && !action;
    const isTest = method === 'POST' && action === '/test';
    if (isDelete || isTest) {
      if (!DEVICE_ID_RE.test(deviceId)) throw new HttpError(400, { error: 'invalid_device_id' });
      if (isDelete) {
        const outcome = await callInstall<{ removed: boolean }>(stub, '/delete', { device_id: deviceId });
        log(`delete device removed=${outcome.removed} install=${short(installId)}`);
        return reply(200, { ok: true, removed: outcome.removed });
      }
      const body = await readJson(request);
      if (body !== undefined && !isObject(body)) throw INVALID_BODY();
      const sealed = parseSealed(isObject(body) ? body.sealed : undefined);
      if (sealed === null) throw INVALID_BODY();
      const { fcm, error } = await resolveFcm(env);
      const outcome = await callInstall<TestOutcome>(stub, '/test', { device_id: deviceId, canSend: !!fcm });
      if (outcome.status === 'not_found') return reply(404, { error: 'device_not_found' });
      if (outcome.status === 'rate_limited') {
        return reply(429, { error: 'rate_limited' }, { 'retry-after': String(outcome.retryAfter) });
      }
      if (outcome.status === 'config_error' || !fcm) {
        log(`internal error: ${error ? errMessage(error) : 'FCM client unavailable'}`);
        return reply(502, { status: 'failed', error: 'fcm_error' });
      }
      const data = buildFcmData({ kind: 'test', title: 'Hermate', body: 'テスト通知が届きました', installId, sealed });
      const { sent } = await fanOut(fcm, stub, installId, [outcome.device], data);
      const ok = sent === 1;
      log(`test notification ok=${ok} install=${short(installId)}`);
      return ok ? reply(200, { status: 'ok', sent: 1 }) : reply(502, { status: 'failed', error: 'fcm_error' });
    }
  }

  return reply(404, { error: 'not_found' });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (err) {
      if (err instanceof HttpError) return reply(err.status, err.body);
      log(`internal error: ${errMessage(err)}`);
      return reply(500, { error: 'internal' });
    }
  },
};
