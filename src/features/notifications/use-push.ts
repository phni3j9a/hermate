// Push wiring for the screens: the real PushDeps (expo-notifications, expo-device, expo-crypto, secure store, the
// native bridge), D-Push's state hook, the Settings summary, relay re-sync, and hermate://push-open routing.
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import type { NotificationPermissionsStatus } from 'expo-notifications';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';
import { pushEnabled } from '../../config/release';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { normalizeRelayUrl, RELAY_URL } from '../../hermes/push/api';
import { parsePushOpenUrl, resolvePushTarget, type PushOpenParams } from '../../hermes/push/deep-link';
import type { Permission, PushDeps, PushStatus } from '../../hermes/push/service';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { scopeOf } from '../../storage/account-scope';
import {
  TEST_PROFILE, TEST_PROFILE_ONLY, type ConnectionState, type HermesClient, type ProfileRow,
} from '../../hermes/transport/client';
import { homeLink } from '../../navigation/tabs';
import { openInboxTray } from './tray-store';
import type { RootStackParamList } from '../../navigation/types';
import { getPrefs, updatePrefs, usePrefs } from '../../storage/prefs-store';
import { loadBotsLocal } from '../bots/bots-store';

export const PUSH_PROFILE = TEST_PROFILE_ONLY ? TEST_PROFILE : 'default';
export const deviceLabel = () => Device.modelName ?? Device.deviceName ?? 'Android';

function notifications(): typeof import('expo-notifications') {
  if (!pushEnabled) throw new Error('Push is disabled in this build');
  return require('expo-notifications');
}

function pushService(): typeof import('../../hermes/push/service') {
  if (!pushEnabled) throw new Error('Push is disabled in this build');
  return require('../../hermes/push/service');
}

function pushBridge(): typeof import('../../hermes/push/store') {
  if (!pushEnabled) throw new Error('Push is disabled in this build');
  return require('../../hermes/push/store');
}

const permissionOf = (p: NotificationPermissionsStatus): Permission =>
  p.granted ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined';

export function pushDeps(client: HermesClient): PushDeps {
  const Notifications = notifications();
  const { pushStore, pushNative } = pushBridge();
  return {
    client,
    profile: PUSH_PROFILE,
    origin: () => client.getSnapshot().origin,
    username: () => client.getSnapshot().username,
    store: pushStore,
    native: pushNative,
    device: {
      permission: async () => permissionOf(await Notifications.getPermissionsAsync()),
      requestPermission: async () => permissionOf(await Notifications.requestPermissionsAsync()),
      fcmToken: async () => {
        const token = await Notifications.getDevicePushTokenAsync();
        if (token.type !== 'android' || typeof token.data !== 'string' || !token.data) throw Error('No FCM token');
        return token.data;
      },
      label: deviceLabel,
      randomBytes: (n) => Crypto.getRandomBytes(n),
    },
    prefs: getPrefs,
  };
}

// ---- Settings summary (有効 / 未設定), shared so D-Push's changes show when going back ----

let paired: boolean | null = null;
const listeners = new Set<() => void>();
function setPaired(next: boolean) {
  paired = next;
  for (const l of listeners) l();
}
export function refreshPushSummary(): void {
  if (!pushEnabled || currentAccount().demo) return;
  const owner = currentAccount();
  if (!owner.scope) { setPaired(false); return; }
  void pushBridge().pushStore.load(owner.scope).then(c => {
    if (owner === currentAccount()) {
      setPaired(!!c && scopeOf(c) === owner.scope && c.profile === PUSH_PROFILE &&
        normalizeRelayUrl(c.relayUrl) === RELAY_URL);
    }
  }, () => {});
}
export function usePushPaired(): boolean | null {
  useEffect(() => {
    if (pushEnabled && paired === null) refreshPushSummary();
  }, []);
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => paired);
}

let lastToken: string | null = null;
if (pushEnabled) onAccountChange(() => { paired = lastToken = null; });
/**
 * Sends the current prefs and FCM token to the relay (no-op when not paired): after a notification toggle in
 * Settings, at launch, and when FCM reports a token. `token` comes from that report and is used as is: fetching it
 * again would make expo-notifications report it again (a register loop).
 */
export function syncPushPrefs(client: HermesClient, token?: string): void {
  const owner = currentAccount();
  if (!pushEnabled || !owner.scope || (token && token === lastToken)) return;
  void pushService().syncRelayDevice(pushDeps(client), token).then(t => { if (owner === currentAccount()) lastToken = t; }, () => {}); // the next sync retries
}

export function syncBotMutes(client: HermesClient): void {
  const owner = currentAccount();
  if (!pushEnabled || !owner.scope) return;
  void loadBotsLocal().then(state => {
    if (owner !== currentAccount()) return;
    const { origin, username } = client.getSnapshot();
    const { syncMutedBots, mutedBotsOf } = pushService();
    const { pushStore, pushNative } = pushBridge();
    return syncMutedBots({ origin: () => origin, username: () => username, profile: PUSH_PROFILE,
      store: pushStore, native: pushNative }, mutedBotsOf(state.notify));
  }).catch(() => {});
}

// ---- D-Push ----

export function usePush() {
  const client = useHermesClient();
  const snap = useAuthState();
  const prefs = usePrefs();
  const deps = useMemo(() => pushDeps(client), [client]);
  const { checkPush, enablePush, stopPushDevice, unpairPushGateway, repairPush, sendTestPush } = pushService();
  const owner = currentAccount();
  const [status, setStatus] = useState<PushStatus>({ phase: 'busy', creds: null });
  const mounted = useRef(true);

  const run = useCallback((task: () => Promise<PushStatus>) => {
    if (owner !== currentAccount()) return;
    setStatus((s) => ({ ...s, phase: 'busy', error: undefined }));
    void task()
      .catch((): PushStatus => ({ phase: 'off', creds: null, error: 'gateway' }))
      .then((next) => {
        if (owner !== currentAccount()) return;
        // Settings' summary from the store itself: also after leaving mid-request, and never from a stale answer.
        refreshPushSummary();
        if (next.phase === 'ok') syncBotMutes(client);
        if (mounted.current) setStatus(next);
      });
  }, [client, owner]);

  const recheck = useCallback(() => run(() => checkPush(deps)), [deps, run]);
  const phase = useRef(status.phase);
  phase.current = status.phase;
  useEffect(() => {
    mounted.current = true;
    recheck();
    // Back from the system notification settings: check again.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && phase.current === 'perm') recheck();
    });
    return () => {
      mounted.current = false;
      sub.remove();
    };
  }, [deps, recheck]);

  return {
    status,
    devAttach: snap.devAttach,
    previewEnabled: prefs.pushPreviewEnabled,
    deviceName: deviceLabel(),
    recheck,
    start: () => run(() => enablePush(deps)),
    /** 通知を許可: ask again, or open the app's system settings once Android stops asking. */
    allow: async () => {
      const p = await notifications().requestPermissionsAsync();
      if (p.granted) return run(() => (status.creds ? checkPush(deps) : enablePush(deps)));
      if (!p.canAskAgain) await Linking.openSettings().catch(() => {});
    },
    repair: () => run(() => repairPush(deps)),
    stop: () => run(() => stopPushDevice(deps)),
    unpair: () => run(() => unpairPushGateway(deps)),
    /** Rejects on failure (the row shows it). */
    sendTest: () => (status.creds ? sendTestPush(deps, status.creds) : Promise.reject(Error('Not paired'))),
    /** Hiding writes the native (killed-state) flag first, showing writes it last: a failure in between leaves
     *  notifications more hidden than the switch says, never less. */
    setPreview: async (on: boolean) => {
      if (on) await updatePrefs({ pushPreviewEnabled: true });
      if (owner !== currentAccount()) return;
      await pushBridge().pushNative.setPreviewEnabled(on, owner.scope);
      if (!on) await updatePrefs({ pushPreviewEnabled: false });
    },
  };
}

// ---- one-shot first-send offer: check without prompting, enable only after the explicit 許可 ----

/** Read-only eligibility check: never ask for permission here. */
export async function checkPushNow(client: HermesClient): Promise<PushStatus | null> {
  if (!pushEnabled || currentAccount().demo) return null;
  const owner = currentAccount();
  try {
    const status = await pushService().checkPush(pushDeps(client));
    if (owner !== currentAccount()) return null;
    refreshPushSummary();
    return status;
  } catch {
    return null;
  }
}

/** The existing real enable flow (OS permission → FCM token → pair → relay → storage), after an explicit press. */
export async function enablePushNow(client: HermesClient): Promise<PushStatus | null> {
  if (!pushEnabled || currentAccount().demo) return null;
  const owner = currentAccount();
  try {
    const status = await pushService().enablePush(pushDeps(client));
    if (owner !== currentAccount()) return null;
    refreshPushSummary();
    if (status.phase === 'ok') syncBotMutes(client);
    return status;
  } catch {
    return null;
  }
}

// ---- app-wide: hermate://push-open routing and relay re-sync ----

type Nav = NavigationContainerRefWithCurrent<RootStackParamList>;

// A session id only tells an Agent's canonical Agent Chat from a side chat once profiles.list is in: it is with any
// rows or once connected (even if empty); offline, go anyway.
const canGo = (p: PushOpenParams, rows: ProfileRow[], state: ConnectionState) =>
  !p.session_id || rows.length > 0 || state === 'connected' || state === 'offline';

function go(nav: Nav, params: PushOpenParams, profiles: ProfileRow[]) {
  const target = resolvePushTarget(params, profiles);
  switch (target.screen) {
    case 'Inbox': return openInboxTray(target.params);
    case 'BotChat': return nav.navigate('Main', homeLink(
      { screen: 'BotChat', params: target.params }), { pop: true });
    case 'Push': return nav.navigate('Push');
  }
}

/**
 * Opens the screen a tapped notification points at. Native notifications open `hermate://push-open?…` (cold start:
 * the initial URL; running: a 'url' event); expo-notifications' tap response is a fallback for ones it posted.
 * A link that arrives before sign-in waits until `ready` (navigator mounted, app gate).
 */
export const usePushLinks = pushEnabled ? useEnabledPushLinks : () => {};

function useEnabledPushLinks(nav: Nav, ready: boolean) {
  const client = useHermesClient();
  const { profiles, state } = useAuthState();
  const pending = useRef<PushOpenParams | null>(null);
  const live = useRef({ ready, profiles, state });
  live.current = { ready, profiles, state };

  // A tap may outlive its server, including a tap that launches a cold or locked app. Never route
  // another account's session/request id through the active gateway. Old unscoped links open no detail.
  const drain = useCallback(async () => {
    const params = pending.current, owner = currentAccount();
    if (!params || owner.demo || !live.current.ready || !nav.isReady()) return;
    if (params.install_id) {
      if (!owner.scope) return;
      const creds = await pushBridge().pushStore.load(owner.scope).catch(() => null);
      if (owner !== currentAccount() || pending.current !== params) return;
      if (!creds || creds.installId !== params.install_id) { pending.current = null; return; }
    }
    const { ready: up, profiles: rows, state: s } = live.current;
    if (!up || !nav.isReady() || !canGo(params, rows, s)) return;
    pending.current = null;
    go(nav, params.install_id || params.kind === 'test' ? params : {}, rows);
  }, [nav]);
  const open = useCallback((params: PushOpenParams | null) => {
    if (!params || currentAccount().demo) return;
    pending.current = params;
    void drain();
  }, [drain]);

  useEffect(() => {
    void Linking.getInitialURL().then((url) => open(parsePushOpenUrl(url)), () => {});
    const link = Linking.addEventListener('url', (e) => open(parsePushOpenUrl(e.url)));
    const tap = notifications().addNotificationResponseReceivedListener((r) => {
      const data = r.notification.request.content.data as Record<string, unknown> | undefined;
      const url = typeof data?.url === 'string' ? data.url : null;
      open(parsePushOpenUrl(url) ?? (data && typeof data.kind === 'string' ? (data as PushOpenParams) : null));
    });
    return () => {
      link.remove();
      tap.remove();
    };
  }, [open]);

  useEffect(() => { void drain(); }, [drain, ready, profiles, state]);

  // Once per launch, and when FCM rotates the token: re-register so the relay has the current token and prefs.
  useEffect(() => {
    syncPushPrefs(client);
    syncBotMutes(client);
    let owner = currentAccount();
    const off = onAccountChange(() => {
      const previous = owner;
      owner = currentAccount();
      if (previous.demo || owner.demo) return;
      if (previous.scope) pending.current = null;
      syncPushPrefs(client);
      syncBotMutes(client);
    });
    let previous = client.getSnapshot().state;
    const unsubscribe = client.subscribe(() => {
      const next = client.getSnapshot().state;
      if (next === previous) return;
      previous = next;
      if (next === 'connected') syncBotMutes(client);
    });
    const sub = notifications().addPushTokenListener((t) => {
      if (typeof t.data === 'string' && t.data) syncPushPrefs(client, t.data);
    });
    return () => { off(); unsubscribe(); sub.remove(); };
  }, [client]);
}
