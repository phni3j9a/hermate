// HTTP for push: the Gateway's pairing and setup routes (hermes-mobile-app-connector dashboard/) and the relay's
// device API (relay/, Issue #17). Pure TS so bun tests run it against fake transports.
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
  | 'invalid_response'
  | 'operator_config';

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
  let body: Record<string, unknown> | null = null;
  try {
    const response = await pairWrite(client, profile, { method: 'DELETE' });
    body = await response.json().catch(() => null);
  } catch (e) {
    throw gatewayError(e);
  }
  if (body?.paired === true) throw new PushApiError('operator_config');
}

// ---- setup ----

const PUSH_SETUP_PATH = '/api/plugins/hermes-mobile-app-connector/setup';
export interface PluginSetup {
  pluginVersion: string | null;
  profiles: string[] | null;
}

/** `GET …/setup`: the installed plugin's version and the profiles it serves; null when the route is absent or unreadable. */
export async function getPluginSetup(client: HttpClient): Promise<PluginSetup | null> {
  try {
    const body = await (await client.requestHttp(PUSH_SETUP_PATH)).json();
    if (!body || typeof body !== 'object') return null;
    return {
      pluginVersion: typeof body.plugin_version === 'string' && body.plugin_version ? body.plugin_version : null,
      profiles: Array.isArray(body.profiles) ? body.profiles.filter((p: unknown): p is string => typeof p === 'string') : null,
    };
  } catch {
    return null;
  }
}

// ---- relay ----

export const normalizeRelayUrl = (input: string) => input.trim().replace(/\/+$/, '');

// Expo's Babel preset inlines a direct process.env.EXPO_PUBLIC_* reference at build time.
export const RELAY_URL = normalizeRelayUrl(
  process.env.EXPO_PUBLIC_HERMATE_RELAY_URL || 'https://hermate-push.quarterlambda.com',
);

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
