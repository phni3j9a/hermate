// Push credentials in the OS secure store (Android Keystore-backed expo-secure-store; never AsyncStorage), mirrored
// into HermatePushNative: the Keystore-encrypted copy the killed-state HermateFirebaseMessagingService decrypts with
// (plugins/withHermatePush.js). Non-secret push prefs (preview on/off, relay URL) live in prefs-store.
import { currentAccount } from '../../storage/account-data';
import * as SecureStore from 'expo-secure-store';
import { NativeModules } from 'react-native';
import { stopPushDevice, type MutedProfilesNative, type PushCredentials, type PushDeps } from './service';

const KEY = 'hermate.push.v1';
const FIELDS = ['installKey', 'installId', 'previewKey', 'relayUrl', 'deviceId', 'registeredAt', 'profile', 'origin', 'username'] as const;

const STORED_FIELDS = [...FIELDS, 'issuer', 'subject'] as const;

function parse(raw: string | null): PushCredentials | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (v.issuer != null || v.subject != null) {
      if (typeof v.issuer !== 'string' || !v.issuer || typeof v.subject !== 'string' || !v.subject) return null;
    }
    return FIELDS.every((k) => typeof v[k] === 'string' && v[k]) ? (v as unknown as PushCredentials) : null;
  } catch {
    return null;
  }
}

export const pushStore: PushDeps['store'] = {
  load: async () => currentAccount().demo ? null : parse(await SecureStore.getItemAsync(KEY)),
  save: (creds) => currentAccount().demo ? Promise.resolve() : SecureStore.setItemAsync(KEY, JSON.stringify(Object.fromEntries(STORED_FIELDS.map((k) => [k, creds[k]])))),
  clear: () => currentAccount().demo ? Promise.resolve() : SecureStore.deleteItemAsync(KEY),
};

export async function clearPushExcept(keep: string | null) {
  if (currentAccount().demo) return;
  // Only cleanup can use pre-username registrations, and they never match a kept scope.
  const load = async () => {
    const raw = await SecureStore.getItemAsync(KEY);
    const creds = parse(raw);
    if (creds || !raw) return creds;
    const { relayUrl, installKey, deviceId, username } = JSON.parse(raw);
    if (username != null || ![relayUrl, installKey, deviceId].every(v => typeof v === 'string' && v)) return null;
    return { relayUrl, installKey, deviceId, origin: '', username: '' };
  };
  await stopPushDevice({ store: { load, clear: pushStore.clear }, native: pushNative }, { keep });
}

type HermatePushNativeModule = PushDeps['native'] & MutedProfilesNative & {
  setPreviewEnabled(enabled: boolean): Promise<void>;
};

// Absent without the config plugin's native code (e.g. a build from before it): push still pairs, but a killed app
// shows only the generic text.
const native = NativeModules.HermatePushNative as HermatePushNativeModule | undefined;

export const pushNative: HermatePushNativeModule & { available: boolean } = {
  available: !!native,
  setConfig: async (previewKey, installId, previewEnabled) => { if (!currentAccount().demo) await native?.setConfig(previewKey, installId, previewEnabled); },
  setPreviewEnabled: async (enabled) => { if (!currentAccount().demo) await native?.setPreviewEnabled(enabled); },
  setMutedProfiles: async (installId, profiles) => { if (!currentAccount().demo) await native?.setMutedProfiles?.(installId, profiles); },
  clearMutedProfiles: async () => { if (!currentAccount().demo) await native?.clearMutedProfiles?.(); },
  clearConfig: async () => { if (!currentAccount().demo) await native?.clearConfig(); },
};
