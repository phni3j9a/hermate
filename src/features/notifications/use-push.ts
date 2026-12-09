// Push wiring for the screens: the real PushDeps (expo-notifications, expo-device, expo-crypto, secure store, the
// native bridge), D-Push's state hook, the Settings summary, relay re-sync, and hermate://push-open routing.
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { defaultRelayUrl, normalizeRelayUrl } from '../../hermes/push/api';
import { parsePushOpenUrl, resolvePushTarget, type PushOpenParams } from '../../hermes/push/deep-link';
import {
  checkPush, disablePush, enablePush, sendTestPush, syncRelayDevice, type Permission, type PushDeps, type PushStatus,
} from '../../hermes/push/service';
import { pushNative, pushStore } from '../../hermes/push/store';
import { TEST_PROFILE, TEST_PROFILE_ONLY, type HermesClient, type ProfileRow } from '../../hermes/transport/client';
import type { RootStackParamList } from '../../navigation/types';
import { getPrefs, updatePrefs, usePrefs } from '../../storage/prefs-store';

export const PUSH_PROFILE = TEST_PROFILE_ONLY ? TEST_PROFILE : 'default';
export const deviceLabel = () => Device.modelName ?? Device.deviceName ?? 'Android';

const permissionOf = (p: Notifications.NotificationPermissionsStatus): Permission =>
  p.granted ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined';

export function pushDeps(client: HermesClient): PushDeps {
  return {
    client,
    profile: PUSH_PROFILE,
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
    if (paired === null) refreshPushSummary();
  }, []);
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => paired);
}

/** After a notification toggle in Settings: send the new prefs to the relay (no-op when not paired). */
export function syncPushPrefs(client: HermesClient): void {
  void syncRelayDevice(pushDeps(client)).catch(() => {}); // the next sync (app start, D-Push) retries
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
        if (!mounted.current) return;
        setStatus(next);
        setPaired(!!next.creds);
      });
  }, []);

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
      const p = await Notifications.requestPermissionsAsync();
      if (p.granted) return run(() => (status.creds ? checkPush(deps) : enablePush(deps, relayUrl)));
      if (!p.canAskAgain) await Linking.openSettings().catch(() => {});
    },
    stop: () => run(() => disablePush(deps)),
    /** Rejects on failure (the row shows it). */
    sendTest: () => (status.creds ? sendTestPush(deps, status.creds) : Promise.reject(Error('Not paired'))),
    setPreview: async (on: boolean) => {
      await updatePrefs({ pushPreviewEnabled: on });
      await pushNative.setPreviewEnabled(on);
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

function go(nav: Nav, params: PushOpenParams, profiles: ProfileRow[]) {
  const target = resolvePushTarget(params, profiles);
  switch (target.screen) {
    case 'Inbox': return nav.navigate('Inbox', target.params);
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
export function usePushLinks(nav: Nav, ready: boolean) {
  const client = useHermesClient();
  const { profiles } = useAuthState();
  const pending = useRef<PushOpenParams | null>(null);
  const live = useRef({ ready, profiles });
  live.current = { ready, profiles };

  const open = useCallback((params: PushOpenParams | null) => {
    if (!params) return;
    if (live.current.ready && nav.isReady()) go(nav, params, live.current.profiles);
    else pending.current = params;
  }, [nav]);

  useEffect(() => {
    void Linking.getInitialURL().then((url) => open(parsePushOpenUrl(url)), () => {});
    const link = Linking.addEventListener('url', (e) => open(parsePushOpenUrl(e.url)));
    const tap = Notifications.addNotificationResponseReceivedListener((r) => {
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
    if (!ready || !pending.current || !nav.isReady()) return;
    const params = pending.current;
    pending.current = null;
    go(nav, params, profiles);
  }, [ready, nav, profiles]);

  // Once per launch, and when FCM rotates the token: re-register so the relay has the current token and prefs.
  useEffect(() => {
    syncPushPrefs(client);
    const sub = Notifications.addPushTokenListener(() => syncPushPrefs(client));
    return () => sub.remove();
  }, [client]);
}
