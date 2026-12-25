// One HermesClient for the app, wired to the secure auth store. Screens read it through these hooks.
import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pushEnabled } from '../config/release';
import { sweepCache } from '../features/artifacts/files';
import { attachInAppBrowser } from '../features/browser/bridge';
import { attachVaultPrompts } from '../features/chat/logic/vault-prompts';
import { nativeBrowser } from '../features/browser/native';
import { browserStore } from '../features/browser/store';
import { currentAccount, switchAccount } from '../storage/account-data';
import { scopeOf } from '../storage/account-scope';
import { drafts } from '../storage/drafts-store';
import { authStore } from '../storage/auth-store';
import { HermesClient, type HermesSnapshot, type ProfileRow } from './transport/client';
import { devTicket } from './transport/ticket';
import { nativeAuth } from './native-auth-platform';

const browserOwnerKey = 'hermate.browser.owner.v1';
const Ctx = createContext<HermesClient | null>(null);

/** `booting` is true until the stored session (if any) has been looked up. */
const Boot = createContext(true);

async function changeAccount(scope: string | null) {
  return switchAccount(scope, {
    storage: AsyncStorage, drafts, sweepCache,
    clearPush: pushEnabled ? async keep => {
      const { clearPushExcept } = require('./push/store') as typeof import('./push/store');
      await clearPushExcept(keep);
    } : undefined,
  });
}

export function HermesClientProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new HermesClient({ storage: authStore, nativeAuth, onSignOut: () => changeAccount(null) }));
  const [booting, setBooting] = useState(true);
  useEffect(() => {
    let mounted = true, restoring = false;
    const detachBrowser = attachInAppBrowser(client, browserStore, {
      clearData: nativeBrowser?.clearData.bind(nativeBrowser),
      owner: {
        async read() {
          const value = await AsyncStorage.getItem(browserOwnerKey);
          // Missing means unknown; an empty record means explicitly signed out.
          return value === '' ? null : value ?? undefined;
        },
        write: scope => AsyncStorage.setItem(browserOwnerKey, scope ?? ''),
      },
      token: () => (require('expo-crypto') as typeof import('expo-crypto')).randomUUID(),
    });
    const detachVaultPrompts = attachVaultPrompts(client);
    // A connecting username is trusted only when it came from secure storage.
    const unsubscribe = client.subscribe(() => {
      const snap = client.getSnapshot();
      if (snap.demo) return;
      const scope = scopeOf(snap);
      const stored = restoring && scope;
      if (stored) restoring = false;
      // A validated bearer can enter the app before the first WS connection succeeds.
      const verifiedBearer = snap.subject && (snap.state === 'reconnecting' || snap.state === 'offline');
      if ((snap.state === 'connected' || verifiedBearer || snap.devAttach || stored) && scope !== currentAccount().scope) void changeAccount(scope);
    });
    // __DEV__ only: `hermate://dev-attach` connects with the ticket scripts/dev-attach.sh left in the app cache.
    const attach = (url: string | null | undefined) => {
      if (!mounted || client.getSnapshot().demo || !__DEV__ || url !== 'hermate://dev-attach') return false;
      void devTicket()
        .then((t) => (mounted ? client.connectDevAttach(t) : undefined))
        .catch(() => {});
      return true;
    };
    const sub = Linking.addEventListener('url', (e) => attach(e.url));
    let wasActive = AppState.currentState === 'active';
    const appState = AppState.addEventListener('change', (state) => {
      if (client.getSnapshot().demo) return;
      if (!wasActive && state === 'active') void client.reconnectOnForeground().catch(() => {});
      if (state !== 'active') void drafts.flush();
      wasActive = state === 'active';
    });
    void Promise.all([Linking.getInitialURL().catch(() => null), drafts.load()])
      .then(async ([url]) => {
        if (!mounted || attach(url)) return;
        restoring = true;
        await client.restoreSession();
      })
      .catch(() => {}) // Unknown owner: leave data intact until the next confirmed sign-in.
      .finally(() => {
        restoring = false;
        if (mounted) setBooting(false);
      });
    return () => {
      mounted = false;
      detachVaultPrompts();
      detachBrowser();
      unsubscribe();
      sub.remove();
      appState.remove();
      client.dispose();
    };
  }, [client]);
  return (
    <Ctx.Provider value={client}>
      <Boot.Provider value={booting}>{children}</Boot.Provider>
    </Ctx.Provider>
  );
}

export function useHermesClient(): HermesClient {
  const c = useContext(Ctx);
  if (!c) throw Error('useHermesClient outside HermesClientProvider');
  return c;
}

/** The whole client snapshot (connection state, origin, user, server status, profiles). */
export function useAuthState(): HermesSnapshot & { booting: boolean } {
  const c = useHermesClient();
  const snap = useSyncExternalStore(
    (l) => c.subscribe(l),
    () => c.getSnapshot(),
  );
  return { ...snap, booting: useContext(Boot) };
}

export function useProfiles(): ProfileRow[] {
  return useAuthState().profiles;
}
