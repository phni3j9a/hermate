// Push credentials in the OS secure store (Android Keystore-backed expo-secure-store; never AsyncStorage), one
// scope-keyed record per account, mirrored into HermatePushNative: the single Keystore-encrypted config the
// killed-state HermateFirebaseMessagingService decrypts with (plugins/withHermatePush.js). Non-secret push prefs
// (preview on/off) live in prefs-store.
import { currentAccount } from '../../storage/account-data';
import * as SecureStore from 'expo-secure-store';
import { NativeModules } from 'react-native';
import { toBase64, utf8Encode } from './crypto';
import { unregisterRelayDevice } from './api';
import type { MutedProfilesNative, PushCredentials, PushDeps } from './service';
import { scopeOf } from '../../storage/account-scope';

const LEGACY_KEY = 'hermate.push.v1';
const KEY_PREFIX = 'hermate.push.v2.';
const FIELDS = ['installKey', 'installId', 'previewKey', 'relayUrl', 'deviceId', 'registeredAt', 'profile', 'origin', 'username'] as const;
const STORED_FIELDS = [...FIELDS, 'issuer', 'subject'] as const;

/** SecureStore accepts only [A-Za-z0-9._-]; base64url keeps the scope key lossless and collision-free. */
export function pushKeyFor(scope: string): string {
  const encoded = toBase64(utf8Encode(scope)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${KEY_PREFIX}${encoded}`;
}

function parse(raw: string | null): PushCredentials | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (v.issuer != null || v.subject != null) {
      if (typeof v.issuer !== 'string' || !v.issuer || typeof v.subject !== 'string' || !v.subject) return null;
    }
    if (!FIELDS.every((k) => typeof v[k] === 'string' && v[k])) return null;
    const creds = v as unknown as PushCredentials;
    return scopeOf(creds) ? creds : null;
  } catch {
    return null;
  }
}

function serialize(creds: PushCredentials): string {
  return JSON.stringify(Object.fromEntries(STORED_FIELDS.map((k) => [k, creds[k]])));
}

interface LegacyOrphan {
  relayUrl: string;
  installKey: string;
  deviceId: string;
}

/** Pre-username push records cannot be attributed to an account; they are only useful for unregistering. */
function legacyOrphan(raw: string): LegacyOrphan | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== 'object' || Array.isArray(v) || v.username != null) return null;
    const { relayUrl, installKey, deviceId } = v;
    return [relayUrl, installKey, deviceId].every((x) => typeof x === 'string' && x)
      ? { relayUrl: relayUrl as string, installKey: installKey as string, deviceId: deviceId as string } : null;
  } catch {
    return null;
  }
}

let storeTail = Promise.resolve();
function storeTask<T>(task: () => Promise<T>): Promise<T> {
  const result = storeTail.then(task);
  storeTail = result.then(() => {}, () => {});
  return result;
}

async function migrateLegacyUnlocked(): Promise<void> {
  if (currentAccount().demo) return;
  const raw = await SecureStore.getItemAsync(LEGACY_KEY);
  if (!raw || currentAccount().demo) return;
  const creds = parse(raw);
  if (creds) {
    const scope = scopeOf(creds);
    if (scope) {
      try {
        const target = pushKeyFor(scope);
        const existing = parse(await SecureStore.getItemAsync(target));
        if (currentAccount().demo) return;
        if (!existing) await SecureStore.setItemAsync(target, serialize(creds));
        if (currentAccount().demo) return;
        await SecureStore.deleteItemAsync(LEGACY_KEY);
      } catch { /* leave the legacy record for the next retry */ }
      return;
    }
  }
  // Unowned/corrupt legacy record: remove the local secret and undo its relay registration best-effort.
  const orphan = legacyOrphan(raw);
  await SecureStore.deleteItemAsync(LEGACY_KEY).catch(() => {});
  if (orphan && !currentAccount().demo) {
    void unregisterRelayDevice(orphan.relayUrl, orphan.installKey, orphan.deviceId).catch(() => {});
  }
}

export const pushStore: PushDeps['store'] = {
  load: (scope?: string | null) => {
    if (currentAccount().demo) return Promise.resolve(null);
    return storeTask(async () => {
      if (currentAccount().demo) return null;
      await migrateLegacyUnlocked();
      const target = scope === undefined ? currentAccount().scope : scope;
      if (!target) return null;
      const parsed = parse(await SecureStore.getItemAsync(pushKeyFor(target)));
      return parsed && scopeOf(parsed) === target ? parsed : null;
    });
  },
  save: (creds) => {
    if (currentAccount().demo) return Promise.resolve();
    const scope = scopeOf(creds);
    if (!scope) return Promise.resolve();
    return storeTask(async () => {
      if (currentAccount().demo) return;
      await SecureStore.setItemAsync(pushKeyFor(scope), serialize(creds));
    });
  },
  clear: (scope?: string | null) => {
    if (currentAccount().demo) return Promise.resolve();
    return storeTask(async () => {
      if (currentAccount().demo) return;
      const target = scope === undefined ? currentAccount().scope : scope;
      if (!target) return;
      await SecureStore.deleteItemAsync(pushKeyFor(target));
    });
  },
};

/** Explicit delete / sign-out: unregisters and deletes only that account's push record. */
export function removePushScope(scope: string | null): Promise<void> {
  if (!scope || currentAccount().demo) return Promise.resolve();
  const local = storeTask(async (): Promise<PushCredentials | null> => {
    if (currentAccount().demo) return null;
    await migrateLegacyUnlocked();
    const key = pushKeyFor(scope);
    const parsed = parse(await SecureStore.getItemAsync(key));
    if (!currentAccount().demo) await SecureStore.deleteItemAsync(key).catch(() => {});
    return parsed && scopeOf(parsed) === scope ? parsed : null;
  });
  return local.then((creds) => {
    if (creds && scopeOf(creds) === scope && !currentAccount().demo) {
      void unregisterRelayDevice(creds.relayUrl, creds.installKey, creds.deviceId).catch(() => {});
    }
  });
}

type HermatePushNativeModule = PushDeps['native'] & MutedProfilesNative & {
  setPreviewEnabled(enabled: boolean, scope?: string | null): Promise<void>;
};

// Absent without the config plugin's native code (e.g. a build from before it): push still pairs, but a killed app
// shows only the generic text.
const native = NativeModules.HermatePushNative as HermatePushNativeModule | undefined;

// Native config is one device-wide slot. Serialize every mutation and drop any queued write that belongs to an
// account which is no longer current, so a stale logout/enable cannot clear or overwrite the new owner.
let nativeTail = Promise.resolve();
function nativeTask<T>(task: () => Promise<T> | T): Promise<T> {
  const result = nativeTail.then(task);
  nativeTail = result.then(() => {}, () => {});
  return result;
}
function nativeAllowed(scope?: string | null) {
  const account = currentAccount();
  if (account.demo) return false;
  return scope === undefined || account.scope === scope;
}

export const pushNative: HermatePushNativeModule & { available: boolean } = {
  available: !!native,
  setConfig: (previewKey, installId, previewEnabled, scope) => nativeTask(async () => {
    if (!nativeAllowed(scope)) return;
    await native?.setConfig?.(previewKey, installId, previewEnabled);
  }),
  setPreviewEnabled: (enabled, scope) => nativeTask(async () => {
    if (!nativeAllowed(scope)) return;
    await native?.setPreviewEnabled?.(enabled);
  }),
  setMutedProfiles: (installId, profiles, scope) => nativeTask(async () => {
    if (!nativeAllowed(scope)) return;
    await native?.setMutedProfiles?.(installId, profiles);
  }),
  clearMutedProfiles: (scope) => nativeTask(async () => {
    if (!nativeAllowed(scope)) return;
    await native?.clearMutedProfiles?.();
  }),
  clearConfig: (scope) => nativeTask(async () => {
    if (!nativeAllowed(scope)) return;
    await native?.clearConfig?.();
  }),
};

export interface PushNativeContext {
  previewEnabled: boolean;
  mutedProfiles: string[];
}

/**
 * Re-applies the single active native config after an account change: clears the previous config, then loads the
 * active scope's secure credentials and applies them with the current preview pref and per-account Bot mutes.
 * No relay call is made. Runs serialized with service-driven native mutations.
 */
export function reconcilePushNative(
  scope: string | null,
  context: (scope: string | null) => Promise<PushNativeContext> | PushNativeContext,
): Promise<void> {
  return nativeTask(async () => {
    if (!nativeAllowed(scope)) return;
    let creds: PushCredentials | null = null;
    try {
      creds = scope ? await pushStore.load(scope) : null;
    } catch { creds = null; }
    let state: PushNativeContext = { previewEnabled: true, mutedProfiles: [] };
    try { state = await context(scope); } catch { /* use safe defaults / clear below */ }
    if (!nativeAllowed(scope)) return;
    if (!creds) {
      await Promise.allSettled([native?.clearConfig?.(), native?.clearMutedProfiles?.()]);
      return;
    }
    await Promise.allSettled([native?.clearConfig?.(), native?.clearMutedProfiles?.()]);
    if (!nativeAllowed(scope)) return;
    await native?.setConfig?.(creds.previewKey, creds.installId, state.previewEnabled);
    if (!nativeAllowed(scope)) return;
    if (native?.setMutedProfiles) await native.setMutedProfiles(creds.installId, state.mutedProfiles);
    else if (!state.mutedProfiles.length) await native?.clearMutedProfiles?.();
  }).catch(() => {});
}
