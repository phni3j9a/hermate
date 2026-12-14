// HTTP for push: the Gateway's pairing route (hermes-mobile-app-connector dashboard/pair_api.py) and the
// self-hosted relay's device API (relay/, Issue #17). Pure TS so bun tests run it against fake transports.
// Never log or put in an error message: install_key, preview_key or the FCM token.
import { currentAccount } from '../../storage/account-data';
import { PUSH_PAIR_PATH, type HermesClient } from '../transport/client';
import type { Prefs } from '../../storage/prefs-store';

export type PushErrorCode =
  | 'no_http_session' // dev-attach: no cookie session for HTTP (Path C sign-in required)
  | 'test_mode' // TEST_PROFILE_ONLY refused the write
  | 'auth' // the Gateway or relay answered 401
  | 'conflict' // the Gateway is paired with another install key
  | 'gateway' // any other Gateway failure
  | 'relay_unreachable'
  | 'relay_rejected'
  | 'invalid_response';

export class PushApiError extends Error {
  constructor(readonly code: PushErrorCode, readonly status?: number) {
    super(`Push ${code}${status ? ` (HTTP ${status})` : ''}`);
  }
}

type HttpClient = Pick<HermesClient, 'requestHttp'>;

export type PairStatus =
  | { pluginInstalled: false }
  | {
      pluginInstalled: true;
      paired: boolean;
      installId: string | null;
      relayUrl: string | null;
      source: 'plugin' | 'environment' | 'config' | null;
      notificationsReady: boolean;
    };

export interface PairResult {
  installKey: string;
  installId: string;
  previewKey: string;
  relayUrl: string;
  source: 'plugin' | 'environment' | 'config';
  notificationsReady: boolean;
}

const pairPath = (profile: string) => `${PUSH_PAIR_PATH}?profile=${encodeURIComponent(profile)}`;
// POST / DELETE /pair wait up to 15 s for the running gateway to reconcile before answering (pair_api.py), past
// HermesClient's 10 s default: give them their own deadline.
export const PAIR_WRITE_TIMEOUT_MS = 30_000;
async function pairWrite(client: HttpClient, profile: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAIR_WRITE_TIMEOUT_MS);
  try {
    return await client.requestHttp(pairPath(profile), { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

function gatewayError(e: unknown): PushApiError {
  if (e instanceof PushApiError) return e;
  const message = (e as Error | null)?.message;
  if (message === 'No HTTP session') return new PushApiError('no_http_session');
  if (message === 'Test authority required') return new PushApiError('test_mode');
  const status = (e as { status?: number } | null)?.status;
  if (status === 401) return new PushApiError('auth', 401);
  if (status === 409) return new PushApiError('conflict', 409);
  return new PushApiError('gateway', status);
}

/** `GET …/pair?profile=`. A 404 means the plugin (its dashboard routes) is not installed. */
export async function getPairStatus(client: HttpClient, profile: string): Promise<PairStatus> {
  let body: Record<string, unknown>;
  try {
    body = await (await client.requestHttp(pairPath(profile))).json();
  } catch (e) {
    if ((e as { status?: number } | null)?.status === 404) return { pluginInstalled: false };
    throw gatewayError(e);
  }
  if (!body || typeof body !== 'object' || typeof body.paired !== 'boolean') throw new PushApiError('invalid_response');
  return {
    pluginInstalled: true,
    paired: body.paired,
    installId: isHex64(body.install_id) ? body.install_id : null,
    relayUrl: typeof body.relay_url === 'string' ? body.relay_url : null,
    source: body.source === 'plugin' || body.source === 'environment' || body.source === 'config' ? body.source : null,
    notificationsReady: body.notifications_ready === true,
  };
}

/** `POST …/pair?profile=` with `{relay_url, install_key?}`: mints or adopts the install key; returns both keys. */
export async function pairGateway(client: HttpClient, profile: string, relayUrl: string, installKey?: string): Promise<PairResult> {
  let body: Record<string, unknown>;
  try {
    const response = await pairWrite(client, profile, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relay_url: relayUrl, ...(installKey ? { install_key: installKey } : {}) }),
    });
    body = await response.json();
  } catch (e) {
    throw gatewayError(e);
  }
  const key = typeof body?.preview_key === 'string' ? body.preview_key : '';
  if (
    typeof body?.install_key !== 'string' || !/^[A-Za-z0-9_-]{32,256}$/.test(body.install_key) ||
    !isHex64(body.install_id) || !/^[A-Za-z0-9+/]{43}=$/.test(key) || typeof body.relay_url !== 'string'
  ) throw new PushApiError('invalid_response');
  const source = body.source === 'environment' || body.source === 'config' ? body.source : 'plugin';
  return {
    installKey: body.install_key, installId: body.install_id, previewKey: key, relayUrl: body.relay_url,
    source, notificationsReady: body.notifications_ready === true,
  };
}

/** `DELETE …/pair?profile=`: removes the plugin's stored pairing (the preview key is never rotated). */
export async function unpairGateway(client: HttpClient, profile: string): Promise<void> {
  try {
    await pairWrite(client, profile, { method: 'DELETE' });
  } catch (e) {
    throw gatewayError(e);
  }
}

// ---- relay ----

export const LOCAL_RELAY_URL = 'http://127.0.0.1:9125';
export const RELAY_PORT = 8445;

/**
 * The relay URL to suggest for a Gateway origin: the USB relay (adb reverse) for a loopback / dev-attach Gateway,
 * else the same host on the relay's tailnet port (e.g. https://<host>:8444 → https://<host>:8445).
 */
export function defaultRelayUrl(origin: string | null | undefined): string {
  if (!origin) return LOCAL_RELAY_URL;
  try {
    const url = new URL(origin);
    if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.protocol !== 'https:') return LOCAL_RELAY_URL;
    return `https://${url.hostname}:${RELAY_PORT}`;
  } catch {
    return LOCAL_RELAY_URL;
  }
}

/** The pairing route's rules (push/pairing.py relay_url_problem): https, or http on loopback; no user, query or fragment. */
export function relayUrlProblem(input: string): string | null {
  const value = input.trim().replace(/\/+$/, '');
  if (!value) return 'URL を入力してください';
  if (/[\s\u0000-\u001f\u007f-\uffff]/.test(value)) return '使えない文字が含まれています';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'URL の形式が正しくありません';
  }
  if (url.username || url.password || value.includes('@')) return 'ユーザー名やパスワードは含められません';
  if (url.search || url.hash || value.includes('?') || value.includes('#')) return '? や # は含められません';
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return 'https:// で始まる URL にしてください（http は 127.0.0.1 だけ）';
  return null;
}

export const normalizeRelayUrl = (input: string) => input.trim().replace(/\/+$/, '');

/** What the relay filters on (Issue #17): reply / approval (any waiting kind) / routine (delivery). */
export interface RelayPrefs { reply: boolean; approval: boolean; routine: boolean }
export const relayPrefsOf = (n: Prefs['notifications']): RelayPrefs => ({ reply: n.reply, approval: n.ask, routine: n.routine });

export interface RelayDevice {
  device_id: string;
  fcm_token: string;
  platform: 'android';
  label?: string;
  prefs?: RelayPrefs;
}

export interface RelayOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

async function relayRequest(
  relayUrl: string, installKey: string, path: string, init: { method: string; body?: unknown }, options: RelayOptions = {},
): Promise<Record<string, unknown>> {
  if (currentAccount().demo) throw Error('デモモードでは利用できません');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(normalizeRelayUrl(relayUrl) + path, {
      method: init.method,
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      headers: { Authorization: `Bearer ${installKey}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new PushApiError('relay_unreachable');
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401) throw new PushApiError('auth', 401);
  if (!response.ok) throw new PushApiError('relay_rejected', response.status);
  try {
    const body = await response.json();
    if (body && typeof body === 'object') return body;
  } catch {}
  throw new PushApiError('invalid_response', response.status);
}

const devicePath = (deviceId: string) => {
  if (!/^[A-Za-z0-9._-]{4,128}$/.test(deviceId)) throw new PushApiError('invalid_response');
  return `/devices/${deviceId}`;
};

/** `POST /devices/register` (upsert: also how prefs and a rotated FCM token reach the relay). */
export async function registerRelayDevice(
  relayUrl: string, installKey: string, device: RelayDevice, options?: RelayOptions,
): Promise<{ registeredAt: string }> {
  devicePath(device.device_id);
  const body = await relayRequest(relayUrl, installKey, '/devices/register', { method: 'POST', body: device }, options);
  if (body.ok !== true) throw new PushApiError('invalid_response');
  return { registeredAt: typeof body.registered_at === 'string' ? body.registered_at : new Date().toISOString() };
}

/** `DELETE /devices/:id`. */
export async function unregisterRelayDevice(relayUrl: string, installKey: string, deviceId: string, options?: RelayOptions): Promise<void> {
  await relayRequest(relayUrl, installKey, devicePath(deviceId), { method: 'DELETE' }, options);
}

/** `POST /devices/:id/test`, with a preview sealed by the app (crypto.ts) or none (the relay's generic text). */
export async function sendRelayTestPush(
  relayUrl: string, installKey: string, deviceId: string, sealed?: string, options?: RelayOptions,
): Promise<void> {
  const body = await relayRequest(relayUrl, installKey, `${devicePath(deviceId)}/test`,
    { method: 'POST', body: sealed ? { sealed: { v: 1, data: sealed } } : {} }, options);
  if (body.status !== 'ok') throw new PushApiError('relay_rejected');
}
