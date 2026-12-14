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
import { defaultRelayUrl, normalizeRelayUrl } from '../../hermes/push/api';
import { inboxOpenOf, parsePushOpenUrl, resolvePushTarget, type PushOpenParams } from '../../hermes/push/deep-link';
import {
  checkPush, disablePush, enablePush, mutedBotsOf, sendTestPush, syncMutedBots, syncRelayDevice,
  type Permission, type PushDeps, type PushStatus,
} from '../../hermes/push/service';
import { pushNative, pushStore } from '../../hermes/push/store';
import {
  TEST_PROFILE, TEST_PROFILE_ONLY, type ConnectionState, type HermesClient, type ProfileRow,
} from '../../hermes/transport/client';
import type { RootStackParamList } from '../../navigation/types';
import { getPrefs, updatePrefs, usePrefs } from '../../storage/prefs-store';
import { loadBotsLocal } from '../bots/bots-store';

export const PUSH_PROFILE = TEST_PROFILE_ONLY ? TEST_PROFILE : 'default';
export const deviceLabel = () => Device.modelName ?? Device.deviceName ?? 'Android';

function notifications(): typeof import('expo-notifications') {
  if (!pushEnabled) throw new Error('Push is disabled in this build');
  return require('expo-notifications');
}

const permissionOf = (p: NotificationPermissionsStatus): Permission =>
  p.granted ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined';

export function pushDeps(client: HermesClient): PushDeps {
  const Notifications = notifications();
  return {
    client,
    profile: PUSH_PROFILE,
    origin: () => client.getSnapshot().origin,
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
  void pushStore.load().then((c) => setPaired(!!c), () => {});
}
export function usePushPaired(): boolean | null {
  useEffect(() => {
    if (pushEnabled && paired === null) refreshPushSummary();
  }, []);
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => paired);
}

let lastToken: string | null = null;
/**
 * Sends the current prefs and FCM token to the relay (no-op when not paired): after a notification toggle in
 * Settings, at launch, and when FCM reports a token. `token` comes from that report and is used as is: fetching it
 * again would make expo-notifications report it again (a register loop).
 */
export function syncPushPrefs(client: HermesClient, token?: string): void {
  if (!pushEnabled || (token && token === lastToken)) return;
  void syncRelayDevice(pushDeps(client), token).then((t) => { lastToken = t; }, () => {}); // the next sync retries
}

// Keep sign-out clears behind any in-flight sync, and ahead of the next sign-in.
let muteSync = Promise.resolve();
export function syncBotMutes(client: HermesClient): void {
  if (!pushEnabled) return;
  const { origin, devAttach } = client.getSnapshot();
  if (!origin && !devAttach) return;
  muteSync = muteSync.then(async () => {
    const state = await loadBotsLocal();
    await syncMutedBots({ origin: () => origin, profile: PUSH_PROFILE, store: pushStore, native: pushNative }, mutedBotsOf(state.notify));
  }).catch(() => {});
}

// ---- D-Push ----

export function usePush() {
  const client = useHermesClient();
  const snap = useAuthState();
  const prefs = usePrefs();
  const deps = useMemo(() => pushDeps(client), [client]);
  const [status, setStatus] = useState<PushStatus>({ phase: 'busy', creds: null });
  const mounted = useRef(true);
  const relayUrl = prefs.pushRelayUrl ?? defaultRelayUrl(snap.origin);

  const run = useCallback((task: () => Promise<PushStatus>) => {
    setStatus((s) => ({ ...s, phase: 'busy', error: undefined }));
    void task()
      .catch((): PushStatus => ({ phase: 'off', creds: null, error: 'gateway' }))
      .then((next) => {
        // Settings' summary from the store itself: also after leaving mid-request, and never from a stale answer.
        refreshPushSummary();
        if (next.phase === 'ok') syncBotMutes(client);
        if (mounted.current) setStatus(next);
      });
  }, [client]);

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
    relayUrl,
    devAttach: snap.devAttach,
    previewEnabled: prefs.pushPreviewEnabled,
    deviceName: deviceLabel(),
    recheck,
    start: () => run(() => enablePush(deps, relayUrl)),
    /** 通知を許可: ask again, or open the app's system settings once Android stops asking. */
    allow: async () => {
      const p = await notifications().requestPermissionsAsync();
      if (p.granted) return run(() => (status.creds ? checkPush(deps) : enablePush(deps, relayUrl)));
      if (!p.canAskAgain) await Linking.openSettings().catch(() => {});
    },
    stop: () => run(() => disablePush(deps)),
    /** Rejects on failure (the row shows it). */
    sendTest: () => (status.creds ? sendTestPush(deps, status.creds) : Promise.reject(Error('Not paired'))),
    /** Hiding writes the native (killed-state) flag first, showing writes it last: a failure in between leaves
     *  notifications more hidden than the switch says, never less. */
    setPreview: async (on: boolean) => {
      if (on) await updatePrefs({ pushPreviewEnabled: true });
      await pushNative.setPreviewEnabled(on);
      if (!on) await updatePrefs({ pushPreviewEnabled: false });
    },
    /** null = back to the derived default. Re-pairs when already receiving so the Gateway and relay follow. */
    setRelayUrl: async (url: string | null) => {
      const next = url === null ? null : normalizeRelayUrl(url);
      await updatePrefs({ pushRelayUrl: next });
      if (status.creds && status.phase === 'ok') run(() => enablePush(deps, next ?? defaultRelayUrl(snap.origin)));
    },
  };
}

// ---- app-wide: hermate://push-open routing and relay re-sync ----

type Nav = NavigationContainerRefWithCurrent<RootStackParamList>;

// A Bot's session id only tells its Bot Chat from a plain chat once profiles.list is in: it is with any rows or once
// connected (even if empty); offline, go anyway.
const canGo = (p: PushOpenParams, rows: ProfileRow[], state: ConnectionState) =>
  !(p.profile && p.profile !== 'default' && p.session_id) || rows.length > 0 || state === 'connected' || state === 'offline';

function go(nav: Nav, params: PushOpenParams, profiles: ProfileRow[]) {
  const target = resolvePushTarget(params, profiles);
  switch (target.screen) {
    case 'Inbox': {
      const open = inboxOpenOf(params);
      return nav.navigate('Inbox', open ? { ...target.params, open } : target.params);
    }
    case 'BotChat': return nav.navigate('BotChat', target.params);
    case 'ChatThread': return nav.navigate('ChatThread', target.params);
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

  const open = useCallback((params: PushOpenParams | null) => {
    if (!params) return;
    const { ready: up, profiles: rows, state: s } = live.current;
    pending.current = params; // the latest tap wins over an older one still waiting
    if (!up || !nav.isReady() || !canGo(params, rows, s)) return;
    pending.current = null;
    go(nav, params, rows);
  }, [nav]);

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

  useEffect(() => {
    if (!ready || !pending.current || !nav.isReady() || !canGo(pending.current, profiles, state)) return;
    const params = pending.current;
    pending.current = null;
    go(nav, params, profiles);
  }, [ready, nav, profiles, state]);

  // Once per launch, and when FCM rotates the token: re-register so the relay has the current token and prefs.
  useEffect(() => {
    syncPushPrefs(client);
    syncBotMutes(client);
    let previous = client.getSnapshot().state;
    const unsubscribe = client.subscribe(() => {
      const next = client.getSnapshot().state;
      if (next === previous) return;
      previous = next;
      if (next === 'connected') syncBotMutes(client);
      if (next === 'signed_out') muteSync = muteSync.then(() => pushNative.clearMutedProfiles()).catch(() => {});
    });
    const sub = notifications().addPushTokenListener((t) => {
      if (typeof t.data === 'string' && t.data) syncPushPrefs(client, t.data);
    });
    return () => { unsubscribe(); sub.remove(); };
  }, [client]);
}
