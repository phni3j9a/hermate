// One HermesClient for the app, wired to the secure auth store. Screens read it through these hooks.
import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';
import { drafts } from '../storage/drafts-store';
import { authStore } from '../storage/auth-store';
import { HermesClient, type HermesSnapshot, type ProfileRow } from './transport/client';
import { devTicket } from './transport/ticket';

const Ctx = createContext<HermesClient | null>(null);

/** `booting` is true until the stored session (if any) has been looked up. */
const Boot = createContext(true);

export function HermesClientProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new HermesClient({ storage: authStore, onSignOut: drafts.clear }));
  const [booting, setBooting] = useState(true);
  useEffect(() => {
    let mounted = true;
    // __DEV__ only: `hermate://dev-attach` connects with the ticket scripts/dev-attach.sh left in the app cache.
    const attach = (url: string | null | undefined) => {
      if (!mounted || !__DEV__ || url !== 'hermate://dev-attach') return false;
      void devTicket()
        .then((t) => (mounted ? client.connectDevAttach(t) : undefined))
        .catch(() => {});
      return true;
    };
    const sub = Linking.addEventListener('url', (e) => attach(e.url));
    let wasActive = AppState.currentState === 'active';
    const appState = AppState.addEventListener('change', (state) => {
      if (!wasActive && state === 'active') void client.reconnectOnForeground().catch(() => {});
      if (state !== 'active') void drafts.flush();
      wasActive = state === 'active';
    });
    void Promise.all([Linking.getInitialURL().catch(() => null), drafts.load()])
      .then(([url]) => mounted && (attach(url) || client.restoreSession()))
      .catch(() => false)
      .finally(() => mounted && setBooting(false));
    return () => {
      mounted = false;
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
