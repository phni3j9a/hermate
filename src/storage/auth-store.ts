// Sign-in state in the OS secure store (Android Keystore-backed). Holds the gateway origin, the user name
// and the session cookies only — never the password (docs/architecture.md §3).
import { currentAccount } from './account-data';
import * as SecureStore from 'expo-secure-store';
import type { AuthStorage, StoredAuth } from '../hermes/transport/client';

const KEY = 'hermate.auth.v1';

function parse(raw: string | null): StoredAuth | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<StoredAuth>;
    if (typeof v.origin !== 'string' || typeof v.username !== 'string' || typeof v.cookies !== 'object' || !v.cookies)
      return null;
    const cookies: Record<string, string> = {};
    for (const [k, c] of Object.entries(v.cookies)) if (typeof c === 'string') cookies[k] = c;
    return { origin: v.origin, username: v.username, cookies };
  } catch {
    return null;
  }
}

export const authStore: AuthStorage = {
  load: async () => currentAccount().demo ? null : parse(await SecureStore.getItemAsync(KEY)),
  save: (auth) => currentAccount().demo ? Promise.resolve() : SecureStore.setItemAsync(KEY, JSON.stringify(auth)),
  clear: () => currentAccount().demo ? Promise.resolve() : SecureStore.deleteItemAsync(KEY),
};
