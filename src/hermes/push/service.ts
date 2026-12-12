// The D-Push flows (check / start / stop / test / re-sync) over injected dependencies, so bun tests drive them with
// fakes. src/features/notifications/use-push.ts wires the real ones (expo-notifications, secure store, native bridge).
import type { HermesClient } from '../transport/client';
import type { Prefs } from '../../storage/prefs-store';
import {
  getPairStatus, normalizeRelayUrl, pairGateway, PushApiError, registerRelayDevice, relayPrefsOf, sendRelayTestPush, unpairGateway,
  unregisterRelayDevice, type PushErrorCode,
} from './api';
import { encryptSealedPreview } from './crypto';

/** What secure storage keeps for a paired device. Never logged; never in AsyncStorage. */
export interface PushCredentials {
  installKey: string;
  installId: string;
  previewKey: string;
  relayUrl: string;
  deviceId: string;
  registeredAt: string;
  profile: string;
  /** The Gateway origin it was paired through: an install key is never offered to another Gateway. */
  origin: string;
}

/** D-Push's states (the mock's five, plus `signin`: dev-attach has no HTTP session to pair with). */
export type PushPhase = 'ok' | 'perm' | 'plugin' | 'off' | 'busy' | 'signin';
export type PushError = PushErrorCode | 'fcm_unavailable' | 'relay_mismatch';

export interface PushStatus {
  phase: PushPhase;
  creds: PushCredentials | null;
  /** The last failure, shown under the status card. */
  error?: PushError;
}

export type Permission = 'granted' | 'denied' | 'undetermined';

export interface PushDeps {
  client: Pick<HermesClient, 'requestHttp'>;
  /** The Hermes profile to pair (TEST_PROFILE while TEST_PROFILE_ONLY). */
  profile: string;
  /** The signed-in Gateway origin; null under dev-attach (no HTTP session, so nothing can be paired). */
  origin(): string | null;
  store: {
    load(): Promise<PushCredentials | null>;
    save(creds: PushCredentials): Promise<void>;
    clear(): Promise<void>;
  };
  /** The Android Keystore copy the killed-state FirebaseMessagingService decrypts with. */
  native: {
    setConfig(previewKey: string, installId: string, previewEnabled: boolean): Promise<void>;
    clearConfig(): Promise<void>;
  };
  device: {
    permission(): Promise<Permission>;
    requestPermission(): Promise<Permission>;
    fcmToken(): Promise<string>;
    label(): string;
    randomBytes(n: number): Uint8Array;
  };
  prefs(): Pick<Prefs, 'notifications' | 'pushPreviewEnabled'>;
  fetchImpl?: typeof fetch;
}

const codeOf = (e: unknown): PushError => (e instanceof PushApiError ? e.code : 'gateway');
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
/** Stored credentials that belong to this Gateway and profile (dev-attach cannot tell, so it trusts them). */
function ownOf(deps: Pick<PushDeps, 'origin' | 'profile'>, creds: PushCredentials | null, origin = deps.origin()): PushCredentials | null {
  return creds && creds.profile === deps.profile && (origin === null || creds.origin === origin) ? creds : null;
}

export interface MutedProfilesNative {
  setMutedProfiles(installId: string, profiles: string[]): Promise<void>;
  clearMutedProfiles(): Promise<void>;
}

export function mutedBotsOf(notify: Record<string, boolean>): string[] {
  return Object.keys(notify).filter((p) => notify[p] === false && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(p)).sort();
}

export async function syncMutedBots(
  deps: Pick<PushDeps, 'store' | 'origin' | 'profile'> & { native: MutedProfilesNative }, muted: string[],
): Promise<void> {
  const creds = ownOf(deps, await deps.store.load());
  if (creds) await deps.native.setMutedProfiles(creds.installId, muted);
  else await deps.native.clearMutedProfiles();
}

/** The state D-Push opens in. Local credentials win when the Gateway cannot be asked (offline, dev-attach). */
export async function checkPush(deps: PushDeps): Promise<PushStatus> {
  const creds = ownOf(deps, await deps.store.load());
  const permission = await deps.device.permission();
  if (creds && permission !== 'granted') return { phase: 'perm', creds };
  try {
    const pair = await getPairStatus(deps.client, deps.profile);
    if (!pair.pluginInstalled) return { phase: 'plugin', creds };
    if (!creds) return { phase: permission === 'denied' ? 'perm' : 'off', creds };
    if (!pair.paired || pair.installId !== creds.installId) return { phase: 'off', creds };
    // Paired with our key, but the Gateway now sends elsewhere (operator config): this device would get nothing.
    if (!pair.notificationsReady || normalizeRelayUrl(pair.relayUrl ?? '') !== creds.relayUrl) {
      return { phase: 'off', creds, error: 'relay_mismatch' };
    }
    return { phase: 'ok', creds };
  } catch (e) {
    if (creds) return { phase: 'ok', creds };
    const error = codeOf(e);
    return { phase: error === 'no_http_session' ? 'signin' : 'off', creds, error };
  }
}

/** 受け取りを始める: permission → FCM token → Gateway /pair → relay registration → secure + native storage. */
export async function enablePush(deps: PushDeps, relayUrlInput: string): Promise<PushStatus> {
  const relayUrl = normalizeRelayUrl(relayUrlInput);
  const origin = deps.origin(); // fixed for this attempt: the key below is only ever offered to this Gateway
  const stored = await deps.store.load();
  const own = ownOf(deps, stored, origin);
  let permission = await deps.device.permission();
  if (permission !== 'granted') permission = await deps.device.requestPermission();
  if (permission !== 'granted') return { phase: 'perm', creds: own };
  let token: string;
  try {
    token = await deps.device.fcmToken();
  } catch {
    return { phase: 'off', creds: own, error: 'fcm_unavailable' };
  }
  if (!origin) return { phase: 'signin', creds: own, error: 'no_http_session' };
  // Signed in elsewhere while asking for permission / the token: send nothing.
  if (deps.origin() !== origin) return { phase: 'off', creds: null, error: 'gateway' };
  try {
    let pair;
    try {
      pair = await pairGateway(deps.client, deps.profile, relayUrl, own?.installKey);
    } catch (e) {
      // Our stored key lost to another pairing on the Gateway: adopt the Gateway's key (never rotate it).
      if (!(e instanceof PushApiError && e.code === 'conflict' && own)) throw e;
      pair = await pairGateway(deps.client, deps.profile, relayUrl);
    }
    // An operator-configured relay (config.yaml / env) wins on the Gateway: registering this device with another
    // relay would look fine here and never deliver, so stop before the token goes anywhere.
    if (!pair.notificationsReady || normalizeRelayUrl(pair.relayUrl) !== relayUrl) {
      return { phase: 'off', creds: own, error: 'relay_mismatch' };
    }
    const deviceId = stored?.deviceId ?? `hm-${hex(deps.device.randomBytes(16))}`;
    const { registeredAt } = await registerRelayDevice(relayUrl, pair.installKey, {
      device_id: deviceId, fcm_token: token, platform: 'android', label: deps.device.label(),
      prefs: relayPrefsOf(deps.prefs().notifications),
    }, { fetchImpl: deps.fetchImpl });
    if (stored && (stored.relayUrl !== relayUrl || stored.installKey !== pair.installKey)) {
      await unregisterRelayDevice(stored.relayUrl, stored.installKey, stored.deviceId, { fetchImpl: deps.fetchImpl }).catch(() => {});
    }
    const creds: PushCredentials = {
      installKey: pair.installKey, installId: pair.installId, previewKey: pair.previewKey,
      relayUrl, deviceId, registeredAt, profile: deps.profile, origin,
    };
    await deps.store.save(creds);
    await deps.native.setConfig(creds.previewKey, creds.installId, deps.prefs().pushPreviewEnabled);
    return { phase: 'ok', creds };
  } catch (e) {
    const error = codeOf(e);
    if (e instanceof PushApiError && e.code === 'gateway' && e.status === 404) return { phase: 'plugin', creds: own };
    return { phase: error === 'no_http_session' ? 'signin' : 'off', creds: own, error };
  }
}

/**
 * この端末への通知を止める: relay unregister, Gateway unpair, then always forget the keys locally.
 * The first remote failure is returned so the screen can say the server side may still be paired.
 */
export async function disablePush(deps: PushDeps): Promise<PushStatus> {
  const creds = await deps.store.load();
  let error: PushError | undefined;
  if (creds) {
    await unregisterRelayDevice(creds.relayUrl, creds.installKey, creds.deviceId, { fetchImpl: deps.fetchImpl })
      .catch((e) => { error ??= codeOf(e); });
  }
  await unpairGateway(deps.client, creds?.profile ?? deps.profile).catch((e) => { error ??= codeOf(e); });
  await deps.store.clear();
  await deps.native.clearConfig();
  return { phase: 'off', creds: null, error };
}

export const TEST_PREVIEW = { title: 'Hermate', body: 'テスト通知です。内容はこの端末で開いています。' } as const;

/** テスト通知を送る: sealed with the preview key when previews are on, so the native decrypt path is exercised. */
export async function sendTestPush(deps: PushDeps, creds: PushCredentials): Promise<void> {
  const sealed = deps.prefs().pushPreviewEnabled
    ? encryptSealedPreview({
        title: TEST_PREVIEW.title, subtitle: '', body: TEST_PREVIEW.body, thread_id: '',
        hermes: { kind: 'test', profile: creds.profile }, issued_at: Math.floor(Date.now() / 1000),
      }, creds.previewKey, creds.installId, deps.device.randomBytes(12))
    : undefined;
  await sendRelayTestPush(creds.relayUrl, creds.installKey, creds.deviceId, sealed, { fetchImpl: deps.fetchImpl });
}

/**
 * Re-registers (upsert) with the FCM token (`token`, else fetched) and the current notification prefs.
 * Returns the token sent, or null when not paired.
 */
export async function syncRelayDevice(deps: PushDeps, token?: string): Promise<string | null> {
  const creds = await deps.store.load();
  if (!creds) return null;
  const fcmToken = token ?? await deps.device.fcmToken();
  await registerRelayDevice(creds.relayUrl, creds.installKey, {
    device_id: creds.deviceId, fcm_token: fcmToken, platform: 'android', label: deps.device.label(),
    prefs: relayPrefsOf(deps.prefs().notifications),
  }, { fetchImpl: deps.fetchImpl });
  return fcmToken;
}
