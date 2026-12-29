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
import { parseLocal } from './bots/local-state';
import { BOTS_KEY, currentAccount, removeAccountData, switchAccount } from '../storage/account-data';
import { scopedKey } from '../storage/account-scope';
import { drafts } from '../storage/drafts-store';
import { authStore } from '../storage/auth-store';
import { getPrefs, loadPrefs } from '../storage/prefs-store';
import { HermesClient, type HermesSnapshot, type ProfileRow } from './transport/client';
import { devTicket } from './transport/ticket';
import { nativeAuth } from './native-auth-platform';

const browserOwnerKey = 'hermate.browser.owner.v1';
const Ctx = createContext<HermesClient | null>(null);

/** `booting` is true until the stored session (if any) has been looked up. */
const Boot = createContext(true);

function reconcilePushNative() {
  if (!pushEnabled) return;
  const account = currentAccount();
  if (account.demo) return;
  const scope = account.scope;
  const { reconcilePushNative: reconcile } = require('./push/store') as typeof import('./push/store');
  const { mutedBotsOf } = require('./push/service') as typeof import('./push/service');
  void reconcile(scope, async (target) => {
    if (currentAccount().demo) return { previewEnabled: false, mutedProfiles: [] };
    const prefs = await loadPrefs().catch(() => getPrefs());
    const raw = target ? await AsyncStorage.getItem(scopedKey(BOTS_KEY, target)).catch(() => null) : null;
    return { previewEnabled: prefs.pushPreviewEnabled, mutedProfiles: mutedBotsOf(parseLocal(raw).notify) };
  });
}

export function HermesClientProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new HermesClient({
    storage: authStore, nativeAuth,
    // Trusted active account changed: update the local account synchronously; never purge any saved account here.
    onAccountScopeChange: (scope) => {
      void switchAccount(scope, { storage: AsyncStorage, sweepCache });
      reconcilePushNative();
    },
    // Explicit delete / sign-out: remove only that connection's local records and push registration.
    onConnectionRemoved: (scope) => {
      const push = pushEnabled ? require('./push/store') as typeof import('./push/store') : undefined;
      return removeAccountData(scope, {
        storage: AsyncStorage, drafts,
        ...(push ? { removePush: (target: string | null) => push.removePushScope(target) } : {}),
      }).then(() => {
        // A direct removal of the active scope (without a separate scope change) must also clear its native config.
        if (push && currentAccount().scope === scope) reconcilePushNative();
      });
    },
  }));
  const [booting, setBooting] = useState(true);
  useEffect(() => {
    let mounted = true;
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
        await client.restoreSession();
      })
      .catch(() => {}) // Unknown owner: leave data intact until the next confirmed sign-in.
      .finally(() => { if (mounted) setBooting(false); });
    return () => {
      mounted = false;
      detachVaultPrompts();
      detachBrowser();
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
