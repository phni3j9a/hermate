// Hermate Push Relay: hermes-mobile-app-connector POST /notify -> FCM HTTP v1 data-only messages.
// Run: bun run relay/src/server.ts   (see docs/push-relay.md)
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FcmClient, loadServiceAccount, type FcmSendResult, type FcmSender } from './fcm.ts';
import { DeviceStore, type DeviceRecord } from './store.ts';
import {
  DEVICE_ID_RE,
  EventDeduper,
  buildFcmData,
  effectiveKind,
  extractInstallKey,
  installIdFor,
  isObject,
  notifyData,
  parseNotifyPayload,
  parseRegisterBody,
  parseSealed,
  prefsAllow,
} from './protocol.ts';

export const MAX_BODY_BYTES = 64 * 1024;

export interface RelayOptions {
  statePath: string;
  fcm: FcmSender;
  /** One line per event. Never receives install keys, FCM tokens or credentials. */
  log?: (line: string) => void;
  now?: () => number;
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

function reply(res: ServerResponse, status: number, body: unknown, close = false): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(json),
    'cache-control': 'no-store',
    ...(close ? { connection: 'close' } : {}),
  });
  res.end(json);
}

/** Parsed JSON body, or undefined when empty. Rejects bodies over MAX_BODY_BYTES with 413. */
function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    const tooLarge = () => new HttpError(413, { error: 'payload_too_large' });
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) return reject(tooLarge());
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.off('data', onData);
        reject(tooLarge());
      } else chunks.push(chunk);
    };
    req.on('data', onData);
    req.on('error', reject);
    req.on('end', () => {
      if (size > MAX_BODY_BYTES) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolveBody(undefined);
      try {
        resolveBody(JSON.parse(text));
      } catch {
        reject(new HttpError(400, { error: 'invalid_json' }));
      }
    });
  });
}

export function createRelayServer(opts: RelayOptions): Server {
  const store = new DeviceStore(opts.statePath);
  const deduper = new EventDeduper(undefined, opts.now);
  const log = opts.log ?? ((line: string) => console.log(`[hermate-relay] ${line}`));
  const short = (installId: string) => installId.slice(0, 8);

  /** Sends to each device and prunes those whose token FCM declared dead. */
  async function fanOut(installId: string, devices: DeviceRecord[], data: Record<string, string>): Promise<FcmSendResult[]> {
    const results = await Promise.all(devices.map((d) => opts.fcm.send(d.fcm_token, data)));
    // Only prune if the token is still the one we sent to (the app may have re-registered meanwhile).
    const dead = devices.filter(
      (d, i) => !results[i].ok && results[i].invalidToken && store.get(installId, d.device_id)?.fcm_token === d.fcm_token,
    );
    if (dead.length) {
      store.remove(installId, dead.map((d) => d.device_id));
      log(`pruned ${dead.length} device(s) with invalid FCM tokens install=${short(installId)}`);
    }
    results.forEach((r) => {
      if (!r.ok) log(`fcm send failed status=${r.status} code=${r.errorCode ?? '-'} install=${short(installId)}`);
    });
    return results;
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const path = new URL(req.url ?? '/', 'http://relay').pathname;

    if (method === 'GET' && path === '/health') {
      return reply(res, 200, { ok: true, service: 'hermate-push-relay', version: 1 });
    }

    const installKey = extractInstallKey(req.headers.authorization);
    if (!installKey) return reply(res, 401, { error: 'unauthorized' });
    const installId = installIdFor(installKey);

    if (method === 'POST' && path === '/notify') {
      const payload = parseNotifyPayload(await readJson(req));
      if (!payload) throw INVALID_BODY();
      const eventId = payload.hermes?.event_id;
      if (eventId && deduper.isDuplicate(installId, eventId)) {
        return reply(res, 200, { status: 'suppressed', reason: 'duplicate' });
      }
      const devices = store.list(installId);
      if (!devices.length) return reply(res, 200, { status: 'suppressed', reason: 'no_devices' });
      const kind = effectiveKind(payload);
      const targets = devices.filter((d) => prefsAllow(kind, d.prefs));
      if (!targets.length) return reply(res, 200, { status: 'suppressed', reason: 'filtered' });
      const results = await fanOut(installId, targets, notifyData(payload, installId));
      const sent = results.filter((r) => r.ok).length;
      const failed = results.length - sent;
      // kind is caller text: log it only when it looks like a plain label.
      log(`notify kind=${/^[a-z_]{1,32}$/.test(kind) ? kind : 'other'} sent=${sent} failed=${failed} install=${short(installId)}`);
      return reply(res, 200, { status: sent > 0 ? 'ok' : 'failed', sent, failed });
    }

    if (method === 'POST' && path === '/activity') return reply(res, 404, { error: 'not_implemented' });

    if (method === 'POST' && path === '/devices/register') {
      const input = parseRegisterBody(await readJson(req));
      if (!input) throw INVALID_BODY();
      const record = store.upsert(installId, input);
      log(`registered device install=${short(installId)}`);
      return reply(res, 200, {
        ok: true,
        install_id: installId,
        device_id: record.device_id,
        registered_at: record.registered_at,
      });
    }

    const deviceRoute = /^\/devices\/([^/]+)(\/test|\/wake)?$/.exec(path);
    if (deviceRoute) {
      const [, deviceId, action] = deviceRoute;
      if (method === 'POST' && action === '/wake') return reply(res, 404, { error: 'not_implemented' });
      const isDelete = method === 'DELETE' && !action;
      const isTest = method === 'POST' && action === '/test';
      if (isDelete || isTest) {
        if (!DEVICE_ID_RE.test(deviceId)) throw new HttpError(400, { error: 'invalid_device_id' });
        if (isDelete) {
          const removed = store.remove(installId, [deviceId]);
          log(`delete device removed=${removed} install=${short(installId)}`);
          return reply(res, 200, { ok: true, removed });
        }
        const body = await readJson(req);
        if (body !== undefined && !isObject(body)) throw INVALID_BODY();
        const sealed = parseSealed(isObject(body) ? body.sealed : undefined);
        if (sealed === null) throw INVALID_BODY();
        const device = store.get(installId, deviceId);
        if (!device) return reply(res, 404, { error: 'device_not_found' });
        const data = buildFcmData({ kind: 'test', title: 'HerMate', body: 'テスト通知が届きました', installId, sealed });
        const [result] = await fanOut(installId, [device], data);
        log(`test notification ok=${result.ok} install=${short(installId)}`);
        return result.ok
          ? reply(res, 200, { status: 'ok', sent: 1 })
          : reply(res, 502, { status: 'failed', error: 'fcm_error' });
      }
    }

    return reply(res, 404, { error: 'not_found' });
  }

  return createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      if (err instanceof HttpError) return reply(res, err.status, err.body, err.status === 413);
      log(`internal error: ${err instanceof Error ? err.message : 'unknown'}`);
      if (!res.headersSent) reply(res, 500, { error: 'internal' });
      else res.destroy();
    });
  });
}

function main(): void {
  const env = process.env;
  const home = homedir();
  const host = env.HERMATE_RELAY_HOST || '127.0.0.1';
  const port = Number(env.HERMATE_RELAY_PORT || 9125);
  const saPath = env.HERMATE_FIREBASE_SA_PATH || join(home, '.config/hermate/firebase-service-account.json');
  const statePath = env.HERMATE_RELAY_STATE_PATH || join(home, '.config/hermate/relay-state.json');
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('[hermate-relay] HERMATE_RELAY_PORT must be an integer 0-65535');
    process.exit(1);
  }
  let server: Server;
  try {
    const fcm = new FcmClient({ serviceAccount: loadServiceAccount(saPath) });
    server = createRelayServer({ statePath, fcm });
  } catch (err) {
    console.error(`[hermate-relay] startup failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    process.exit(1);
  }
  server.on('error', (err) => {
    console.error(`[hermate-relay] server error: ${err.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`[hermate-relay] listening on http://${host}:${actualPort} state=${statePath}`);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
