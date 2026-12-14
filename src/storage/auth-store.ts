// Sign-in state in the OS secure store (Android Keystore-backed). Holds the gateway origin, the user name
// and the session credentials — never the password (docs/architecture.md §3).
import { currentAccount } from './account-data';
import * as SecureStore from 'expo-secure-store';
import { parseStoredAuth } from './auth-record';
import type { AuthStorage } from '../hermes/transport/client';

const KEY = 'hermate.auth.v1';

export const authStore: AuthStorage = {
  load: async () => currentAccount().demo ? null : parseStoredAuth(await SecureStore.getItemAsync(KEY)),
  save: (auth) => currentAccount().demo ? Promise.resolve() : SecureStore.setItemAsync(KEY, JSON.stringify(auth)),
  clear: () => currentAccount().demo ? Promise.resolve() : SecureStore.deleteItemAsync(KEY),
};
