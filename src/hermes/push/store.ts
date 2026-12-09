// Push credentials in the OS secure store (Android Keystore-backed expo-secure-store; never AsyncStorage), mirrored
// into HermatePushNative: the Keystore-encrypted copy the killed-state HermateFirebaseMessagingService decrypts with
// (plugins/withHermatePush.js). Non-secret push prefs (preview on/off, relay URL) live in prefs-store.
import * as SecureStore from 'expo-secure-store';
import { NativeModules } from 'react-native';
import type { PushCredentials, PushDeps } from './service';

const KEY = 'hermate.push.v1';
const FIELDS = ['installKey', 'installId', 'previewKey', 'relayUrl', 'deviceId', 'registeredAt', 'profile', 'origin'] as const;

function parse(raw: string | null): PushCredentials | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    return FIELDS.every((k) => typeof v[k] === 'string' && v[k]) ? (v as unknown as PushCredentials) : null;
  } catch {
    return null;
  }
}

export const pushStore: PushDeps['store'] = {
  load: async () => parse(await SecureStore.getItemAsync(KEY)),
  save: (creds) => SecureStore.setItemAsync(KEY, JSON.stringify(Object.fromEntries(FIELDS.map((k) => [k, creds[k]])))),
  clear: () => SecureStore.deleteItemAsync(KEY),
};

interface HermatePushNativeModule {
  setConfig(previewKeyB64: string, installId: string, previewEnabled: boolean): Promise<void>;
  setPreviewEnabled(enabled: boolean): Promise<void>;
  clearConfig(): Promise<void>;
}

// Absent without the config plugin's native code (e.g. a build from before it): push still pairs, but a killed app
// shows only the generic text.
const native = NativeModules.HermatePushNative as HermatePushNativeModule | undefined;

export const pushNative: PushDeps['native'] & { available: boolean; setPreviewEnabled(enabled: boolean): Promise<void> } = {
  available: !!native,
  setConfig: async (previewKey, installId, previewEnabled) => { await native?.setConfig(previewKey, installId, previewEnabled); },
  setPreviewEnabled: async (enabled) => { await native?.setPreviewEnabled(enabled); },
  clearConfig: async () => { await native?.clearConfig(); },
};
