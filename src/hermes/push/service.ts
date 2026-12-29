// The D-Push flows (check / start / stop / test / re-sync / repair) over injected dependencies, so bun tests drive
// them with fakes. src/features/notifications/use-push.ts wires the real ones (expo-notifications, secure store,
// native bridge).
import { TEST_PROFILE, TEST_PROFILE_ONLY, type HermesClient } from '../transport/client';
import { currentAccount, outsideDemo } from '../../storage/account-data';
import { scopeOf } from '../../storage/account-scope';
import type { Prefs } from '../../storage/prefs-store';
import {
  getPairStatus, getPluginSetup, normalizeRelayUrl, pairGateway, PushApiError, registerRelayDevice, relayPrefsOf,
  RELAY_URL, sendRelayTestPush, unpairGateway, unregisterRelayDevice, type PairResult, type PairStatus, type PluginSetup,
  type PushErrorCode,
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
  username: string;
  issuer?: string;
  subject?: string;
}

/** D-Push's states (the mock's five, plus `signin`: dev-attach has no HTTP session to pair with). */
export type PushPhase = 'ok' | 'perm' | 'plugin' | 'off' | 'busy' | 'signin';
export type PushError = PushErrorCode | 'fcm_unavailable' | 'relay_mismatch';

export interface PushStatus {
  phase: PushPhase;
  creds: PushCredentials | null;
  /** The last failure, shown under the status card. */
  error?: PushError;
  /** The server's target profiles and how many are paired and ready; absent when offline or unknown. */
  server?: { pluginVersion: string | null; paired: number; total: number };
}

export type Permission = 'granted' | 'denied' | 'undetermined';

export interface PushDeps {
  client: Pick<HermesClient, 'requestHttp'> & Partial<Pick<HermesClient, 'getSnapshot' | 'refreshProfiles'>>;
  /** The Hermes profile to pair (TEST_PROFILE while TEST_PROFILE_ONLY). */
  profile: string;
  /** The signed-in Gateway origin; null under dev-attach (no HTTP session, so nothing can be paired). */
  origin(): string | null;
  username(): string | null;
  store: {
    load(scope?: string | null): Promise<PushCredentials | null>;
    save(creds: PushCredentials): Promise<void>;
    clear(scope?: string | null): Promise<void>;
  };
  /** The Android Keystore copy the killed-state FirebaseMessagingService decrypts with. */
  native: {
    setConfig(previewKey: string, installId: string, previewEnabled: boolean, scope?: string | null): Promise<void>;
    clearConfig(scope?: string | null): Promise<void>;
    clearMutedProfiles(scope?: string | null): Promise<void>;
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
const PROFILE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PROFILE_WRITES = 3;
type Owner = Pick<PushDeps, 'origin' | 'username' | 'profile'> & Partial<Pick<PushDeps, 'client'>>;
function externalIdentity(deps: Owner) {
  const snap = deps.client?.getSnapshot?.();
  const subject = snap?.subject ?? snap?.username;
  return snap?.issuer && subject ? { issuer: snap.issuer, subject } : {};
}
function scopeOfDeps(deps: Owner, account = currentAccount()): string | null {
  // Background mute sync has no HTTP client; its caller captures the active account.
  if (!deps.client && account.scope) return account.scope;
  const origin = typeof deps.origin === 'function' ? deps.origin() : null;
  const username = typeof deps.username === 'function' ? deps.username() : null;
  return scopeOf({ origin, username, ...externalIdentity(deps) });
}
function ownOf(deps: Owner, creds: PushCredentials | null, scope = scopeOfDeps(deps)): PushCredentials | null {
  return scope && creds && creds.profile === deps.profile && scopeOf(creds) === scope ? creds : null;
}

// Serialize only local mutations: a permission prompt or offline relay must never hold up sign-out.
let local = Promise.resolve(), stopGeneration = 0;
function localTask<T>(task: () => Promise<T>) {
  const result = local.then(task);
  local = result.then(() => {}, () => {});
  return result;
}

/** The server profiles to pair: /setup's list, else the client's profile list, always including default. */
async function targetProfiles(deps: PushDeps, setup: PluginSetup | null): Promise<{ profiles: string[]; known: boolean }> {
  if (TEST_PROFILE_ONLY || deps.profile === TEST_PROFILE) return { profiles: [TEST_PROFILE], known: true };
  let names: string[] | null = null;
  if (setup?.profiles?.length) names = setup.profiles;
  else {
    let rows = deps.client.getSnapshot?.().profiles ?? [];
    if (rows.length) names = rows.map((row) => row.name);
    else if (deps.client.refreshProfiles) {
      try { rows = await deps.client.refreshProfiles(); names = rows.map((row) => row.name); } catch {}
    }
  }
  return {
    profiles: [...new Set([deps.profile, 'default', ...(names ?? []).filter((name) => PROFILE_NAME_RE.test(name))])],
    known: names !== null,
  };
}

type PairRead = { pair: PairStatus } | { error: unknown };

async function readPairings(deps: Pick<PushDeps, 'client'>, profiles: string[]): Promise<PairRead[]> {
  return Promise.all(profiles.map(async (profile) => {
    try { return { pair: await getPairStatus(deps.client, profile) }; }
    catch (error) { return { error }; }
  }));
}

/** A profile whose operator config pins it to another relay: writing our key there would send it to that relay. */
function relayLocked(read: PairRead | undefined): boolean {
  if (!read || !('pair' in read) || !read.pair.pluginInstalled) return false;
  const { source, relayUrl } = read.pair;
  return (source === 'config' || source === 'environment') && !!relayUrl && normalizeRelayUrl(relayUrl) !== RELAY_URL;
}

async function eachLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await task(items[next++]);
  }));
}

export interface MutedProfilesNative {
  setMutedProfiles(installId: string, profiles: string[], scope?: string | null): Promise<void>;
  clearMutedProfiles(scope?: string | null): Promise<void>;
}

export function mutedBotsOf(notify: Record<string, boolean>): string[] {
  return Object.keys(notify).filter((p) => notify[p] === false && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(p)).sort();
}

export async function syncMutedBots(
  deps: Owner & Pick<PushDeps, 'store'> & { native: MutedProfilesNative }, muted: string[],
): Promise<void> {
  const account = currentAccount(), scope = scopeOfDeps(deps, account);
  await localTask(async () => {
    if (account !== currentAccount()) return;
    const creds = ownOf(deps, await deps.store.load(scope), scope);
    if (account !== currentAccount()) return;
    if (creds) await deps.native.setMutedProfiles(creds.installId, muted, scope);
    else await deps.native.clearMutedProfiles(scope);
  });
}

/** Local credentials win when the Gateway cannot be asked offline. */
export async function checkPush(deps: PushDeps): Promise<PushStatus> {
  const scope = scopeOfDeps(deps);
  const creds = ownOf(deps, await localTask(() => deps.store.load(scope)), scope);
  // Credentials for another relay are migrated by start/repair, never reported as receiving.
  if (creds && normalizeRelayUrl(creds.relayUrl) !== RELAY_URL) return { phase: 'off', creds };
  const permission = await deps.device.permission();
  if (creds && permission !== 'granted') return { phase: 'perm', creds };
  const setup = await getPluginSetup(deps.client);
  const { profiles, known } = await targetProfiles(deps, setup);
  let installed = 0, missing = 0, failed = 0, paired = 0, mismatch = false;
  let firstError: unknown;
  const reads = await readPairings(deps, profiles);
  for (const read of reads) {
    if ('error' in read) {
      failed++;
      firstError ??= read.error;
      continue;
    }
    const pair = read.pair;
    if (!pair.pluginInstalled) {
      missing++;
      continue;
    }
    installed++;
    if (!creds || !pair.paired || pair.installId !== creds.installId) continue;
    // Paired with our key, but the Gateway now sends elsewhere (operator config): this device would get nothing.
    if (!pair.notificationsReady || normalizeRelayUrl(pair.relayUrl ?? '') !== RELAY_URL) mismatch = true;
    else paired++;
  }
  if (creds) {
    if (paired > 0) {
      return { phase: 'ok', creds, ...(known ? { server: { pluginVersion: setup?.pluginVersion ?? null, paired, total: profiles.length } } : {}) };
    }
    if (failed === profiles.length) return { phase: 'ok', creds }; // offline: local creds are all we know
    if (missing > 0 && installed === 0) return { phase: 'plugin', creds };
    return mismatch ? { phase: 'off', creds, error: 'relay_mismatch' } : { phase: 'off', creds };
  }
  if (installed === 0) {
    if (missing > 0) return { phase: 'plugin', creds };
    const error = codeOf(firstError);
    return { phase: error === 'no_http_session' ? 'signin' : 'off', creds, error };
  }
  return { phase: permission === 'denied' ? 'perm' : 'off', creds };
}

/** `POST /pair` with the unified key, or DELETE + retry when the profile holds another key. */
async function alignProfile(deps: PushDeps, profile: string, relayUrl: string, base: PairResult, stale: () => boolean): Promise<boolean> {
  if (stale()) return false;
  let result: PairResult;
  try {
    result = await pairGateway(deps.client, profile, relayUrl, base.installKey);
  } catch (e) {
    if (!(e instanceof PushApiError && e.code === 'conflict') || stale()) return false;
    try {
      await unpairGateway(deps.client, profile);
    } catch {
      return false;
    }
    if (stale()) return false;
    try {
      result = await pairGateway(deps.client, profile, relayUrl, base.installKey);
    } catch {
      return false;
    }
  }
  return result.notificationsReady && result.installId === base.installId && normalizeRelayUrl(result.relayUrl) === relayUrl;
}

/**
 * 受け取りを始める: permission → FCM token → Gateway /pair (primary, then the other profiles) → relay registration →
 * secure + native storage. Also repairs a partial or old-relay setup.
 */
export async function enablePush(deps: PushDeps): Promise<PushStatus> {
  const relayUrl = RELAY_URL;
  const origin = deps.origin(); // fixed for this attempt: the key below is only ever offered to this Gateway
  const username = deps.username(), identity = externalIdentity(deps);
  const account = currentAccount(), generation = stopGeneration, scope = scopeOfDeps(deps, account);
  const stale = () => account !== currentAccount() || generation !== stopGeneration || origin !== deps.origin() ||
    username !== deps.username() || JSON.stringify(identity) !== JSON.stringify(externalIdentity(deps)) ||
    scope !== scopeOfDeps(deps);
  const stored = await localTask(() => deps.store.load(scope));
  if (stale()) return { phase: 'off', creds: null, error: 'gateway' };
  const own = ownOf(deps, stored, scope);
  let permission = await deps.device.permission();
  if (permission !== 'granted') permission = await deps.device.requestPermission();
  if (permission !== 'granted') return { phase: 'perm', creds: own };
  let token: string;
  try {
    token = await deps.device.fcmToken();
  } catch {
    return { phase: 'off', creds: own, error: 'fcm_unavailable' };
  }
  if (!origin || !username) return { phase: 'signin', creds: null, error: 'no_http_session' };
  // Signed in elsewhere while asking for permission / the token: send nothing.
  if (stale()) return { phase: 'off', creds: null, error: 'gateway' };
  try {
    // Read every target profile before any POST: operator-pinned relays must not receive our key, and an existing
    // key on another profile can be adopted instead of minting a new one.
    const setup = await getPluginSetup(deps.client);
    const { profiles, known } = await targetProfiles(deps, setup);
    if (stale()) return { phase: 'off', creds: null, error: 'gateway' };
    const reads = await readPairings(deps, profiles);
    if (stale()) return { phase: 'off', creds: null, error: 'gateway' };
    const readOf = new Map(profiles.map((profile, index) => [profile, reads[index]]));
    const primaryRead = readOf.get(deps.profile);
    if (relayLocked(primaryRead)) return { phase: 'off', creds: own, error: 'relay_mismatch' };
    // No own key and an unpaired primary: adopt a key another (non-skipped) profile already has.
    let key = own?.installKey;
    const primary = primaryRead && 'pair' in primaryRead && primaryRead.pair.pluginInstalled ? primaryRead.pair : null;
    if (!key && primary && !primary.installId) {
      const adoptFrom = profiles.find((profile) => {
        if (profile === deps.profile) return false;
        const read = readOf.get(profile);
        return !!read && 'pair' in read && read.pair.pluginInstalled && !relayLocked(read) && !!read.pair.installId;
      });
      if (adoptFrom) key = (await pairGateway(deps.client, adoptFrom, relayUrl)).installKey;
    }
    if (stale()) return { phase: 'off', creds: null, error: 'gateway' };
    let pair;
    try {
      pair = await pairGateway(deps.client, deps.profile, relayUrl, key);
    } catch (e) {
      // Our stored key lost to another pairing on the Gateway: adopt the Gateway's key (never rotate it).
      if (!(e instanceof PushApiError && e.code === 'conflict' && own && !stale())) throw e;
      pair = await pairGateway(deps.client, deps.profile, relayUrl);
    }
    // An operator-configured relay (config.yaml / env) wins on the Gateway: registering this device with another
    // relay would look fine here and never deliver, so stop before the token goes anywhere.
    if (!pair.notificationsReady || normalizeRelayUrl(pair.relayUrl) !== relayUrl) {
      return { phase: 'off', creds: own, error: 'relay_mismatch' };
    }
    if (stale()) return { phase: 'off', creds: null, error: 'gateway' };
    const deviceId = own?.deviceId ?? `hm-${hex(deps.device.randomBytes(16))}`;
    const { registeredAt } = await registerRelayDevice(relayUrl, pair.installKey, {
      device_id: deviceId, fcm_token: token, platform: 'android', label: deps.device.label(),
      prefs: relayPrefsOf(deps.prefs().notifications),
    }, { fetchImpl: deps.fetchImpl });
    // Save right after registering: an app killed while aligning the other profiles can still stop or repair.
    const creds: PushCredentials = {
      installKey: pair.installKey, installId: pair.installId, previewKey: pair.previewKey,
      relayUrl, deviceId, registeredAt, profile: deps.profile, origin, username, ...identity,
    };
    let persisted = false;
    await localTask(async () => {
      if (stale()) return;
      await deps.store.save(creds);
      persisted = true;
      if (!stale()) await deps.native.setConfig(creds.previewKey, creds.installId, deps.prefs().pushPreviewEnabled, scope);
    });
    if (stale()) {
      if (!persisted) void unregisterRelayDevice(relayUrl, pair.installKey, deviceId, { fetchImpl: deps.fetchImpl }).catch(() => {});
      return { phase: 'off', creds: null, error: 'gateway' };
    }
    if (stored && (stored.relayUrl !== relayUrl || stored.installKey !== pair.installKey)) {
      await unregisterRelayDevice(stored.relayUrl, stored.installKey, stored.deviceId, { fetchImpl: deps.fetchImpl }).catch(() => {});
    }
    let paired = profiles.includes(deps.profile) ? 1 : 0;
    await eachLimited(profiles.filter((profile) => profile !== deps.profile), PROFILE_WRITES, async (profile) => {
      const read = readOf.get(profile);
      if (!read || !('pair' in read) || !read.pair.pluginInstalled || relayLocked(read)) return;
      if (await alignProfile(deps, profile, relayUrl, pair, stale)) paired++;
    });
    if (stale()) return { phase: 'off', creds: null, error: 'gateway' };
    return { phase: 'ok', creds, ...(known ? { server: { pluginVersion: setup?.pluginVersion ?? null, paired, total: profiles.length } } : {}) };
  } catch (e) {
    const error = codeOf(e);
    if (e instanceof PushApiError && e.code === 'gateway' && e.status === 404) return { phase: 'plugin', creds: own };
    return { phase: error === 'no_http_session' ? 'signin' : 'off', creds: own, error };
  }
}

/** Re-verifies permission, token, every profile pairing, the relay registration and the native config. */
export function repairPush(deps: PushDeps): Promise<PushStatus> {
  return enablePush(deps);
}

type DeviceCleanup = Pick<PushDeps, 'native' | 'fetchImpl'> & Partial<Pick<PushDeps, 'client' | 'origin' | 'username' | 'profile'>> & {
  store: { load(scope?: string | null): Promise<PushCredentials | null>; clear(scope?: string | null): Promise<void> };
};

/** Manual stop clears only the account the operation started for and reports relay failures. */
export async function stopPushDevice(deps: DeviceCleanup): Promise<PushStatus> {
  stopGeneration++;
  let error: PushError | undefined;
  let relay: Promise<void> | undefined;
  const account = currentAccount(), scope = scopeOfDeps(deps as Owner, account);
  await localTask(async () => {
    const creds = await deps.store.load(scope).catch(() => null);
    if (creds) {
      relay = unregisterRelayDevice(creds.relayUrl, creds.installKey, creds.deviceId, { fetchImpl: deps.fetchImpl })
        .catch(e => { error ??= codeOf(e); });
    }
    const results = await Promise.allSettled([
      deps.store.clear(scope),
      deps.native.clearConfig(scope),
      deps.native.clearMutedProfiles(scope),
    ]);
    if (results.some(r => r.status === 'rejected')) error = 'gateway';
  });
  await relay;
  return { phase: 'off', creds: null, error };
}

async function unpairAllProfiles(deps: PushDeps, stale: () => boolean): Promise<PushError | undefined> {
  if (stale()) return;
  const setup = await getPluginSetup(deps.client);
  if (stale()) return;
  const { profiles } = await targetProfiles(deps, setup);
  if (stale()) return;
  const errors: (PushError | undefined)[] = profiles.map(() => undefined);
  await eachLimited(profiles.map((profile, index) => ({ profile, index })), PROFILE_WRITES, async ({ profile, index }) => {
    if (stale()) return;
    let status;
    try {
      status = await getPairStatus(deps.client, profile);
    } catch {}
    if (stale()) return;
    if (status && (!status.pluginInstalled || !status.paired)) return;
    if (stale()) return;
    try {
      await unpairGateway(deps.client, profile);
    } catch (e) {
      if (!stale()) errors[index] = codeOf(e);
    }
  });
  return errors.find(Boolean);
}

export async function unpairPushGateway(deps: PushDeps): Promise<PushStatus> {
  // stopPushDevice bumps stopGeneration itself, so guard the profile writes on the signed-in identity instead.
  const origin = deps.origin(), username = deps.username(), account = currentAccount();
  const stale = () => account !== currentAccount() || origin !== deps.origin() || username !== deps.username();
  const [status, error] = await Promise.all([stopPushDevice(deps), unpairAllProfiles(deps, stale)]);
  return { ...status, error: error ?? status.error };
}

export const TEST_PREVIEW = { title: 'Hermate', body: 'テスト通知です。内容はこの端末で開いています。' } as const;

/** テスト通知を送る: sealed with the preview key when previews are on, so the native decrypt path is exercised. */
export async function sendTestPush(deps: PushDeps, creds: PushCredentials): Promise<void> {
  if (!ownOf(deps, creds)) throw new PushApiError('auth');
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
 * Returns the token sent, or null when not paired (or when the stored credentials target another relay).
 */
export async function syncRelayDevice(deps: PushDeps, token?: string): Promise<string | null> {
  const account = currentAccount(), generation = stopGeneration, scope = scopeOfDeps(deps, account);
  const stale = () => account !== currentAccount() || generation !== stopGeneration || scope !== scopeOfDeps(deps);
  const creds = ownOf(deps, await localTask(() => deps.store.load(scope)), scope);
  if (!creds || normalizeRelayUrl(creds.relayUrl) !== RELAY_URL || stale()) return null;
  const fcmToken = token ?? await deps.device.fcmToken();
  if (stale() || !ownOf(deps, creds, scope)) return null;
  await registerRelayDevice(creds.relayUrl, creds.installKey, {
    device_id: creds.deviceId, fcm_token: fcmToken, platform: 'android', label: deps.device.label(),
    prefs: relayPrefsOf(deps.prefs().notifications),
  }, { fetchImpl: deps.fetchImpl });
  if (stale()) {
    // The relay is never contacted from a demo: decide once the real account (or nobody) is back.
    await outsideDemo();
    const now = currentAccount();
    if (now.demo) return null;
    const credScope = scopeOf(creds);
    if (generation === stopGeneration && now.scope && now.scope === credScope) return null;
    if (account.scope || now.scope) {
      // Switching accounts keeps the other account's saved registration; only a removed/signed-out target or a
      // registration whose local credentials are gone is unregistered.
      const still = await deps.store.load(credScope);
      if (still?.deviceId === creds.deviceId && still.installKey === creds.installKey) return null;
    }
    await unregisterRelayDevice(creds.relayUrl, creds.installKey, creds.deviceId, { fetchImpl: deps.fetchImpl }).catch(() => {});
    return null;
  }
  return fcmToken;
}
