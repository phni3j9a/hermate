import * as Auth from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { Alert, AppState, NativeModules, Platform, type AppStateStatus } from 'react-native';
import { lockOnResume, parseLock, type LockSettings } from './lock-logic';

// Device-wide, independent of hermate.auth.v1 and its sign-out lifecycle.
const KEY = 'hermate.lock.v1';
type State = {
  settings: LockSettings | null;
  locked: boolean;
  since: number | null;
  busy: boolean;
  error: string;
};
let state: State = { settings: null, locked: false, since: null, busy: false, error: '' };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));
export const getLock = () => state;
export const useLock = () => useSyncExternalStore(subscribe, getLock);
function update(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

async function protect(enabled: boolean) {
  if (Platform.OS === 'android') await NativeModules.HermatePushNative.protectRecents(enabled);
}

export async function loadLock() {
  if (state.busy || state.settings) return;
  update({ busy: true, error: '' });
  try {
    const settings = parseLock(await SecureStore.getItemAsync(KEY));
    if (settings.enabled) await protect(true);
    update({ settings, locked: settings.enabled });
  } catch {
    // An unreadable setting is not the same as a first install.
    update({ error: 'ロック設定を読み込めませんでした。' });
  } finally {
    update({ busy: false });
  }
}

let authenticating = false;
export function onLockAppState(status: AppStateStatus) {
  // Android device credentials run in a separate Activity, including when enabling the lock.
  if (authenticating || !state.settings?.enabled) return;
  if (status === 'background' && state.since === null) update({ since: Date.now() });
  if (status === 'active') {
    const locked = state.locked || lockOnResume(state.settings, state.since, Date.now());
    update({ since: null, locked, error: locked && !state.locked ? '' : state.error });
  }
}

// A settings change or, with no argument, an unlock. Serialize both through the same prompt guard.
export async function changeLock(next?: LockSettings) {
  const { settings, locked, busy } = state;
  if (!settings || busy || AppState.currentState !== 'active') return;
  if (next ? locked : !locked) return;
  const enabling = !settings.enabled && !!next?.enabled;
  authenticating = locked || enabling;
  update({ busy: true, error: '' });
  let removed = false;
  try {
    if (authenticating) {
      if (await Auth.getEnrolledLevelAsync() === Auth.SecurityLevel.NONE) {
        if (enabling) return update({ error: '先に端末の設定で画面ロック（PIN・パターンなど）を設定してください。' });
        removed = true;
        next = { ...settings, enabled: false };
      } else {
        const result = await Auth.authenticateAsync({
          promptMessage: enabling ? 'アプリロックを有効にする' : 'Hermate のロックを解除',
          cancelLabel: 'キャンセル', disableDeviceFallback: false,
        });
        if (!result.success) return update({ error: result.error === 'user_cancel' ? '認証をキャンセルしました。' : '認証できませんでした。' });
      }
    }
    if (next) {
      if (enabling) await protect(true);
      await SecureStore.setItemAsync(KEY, JSON.stringify(next));
      update({ settings: next });
    }
    if (authenticating || next?.enabled === false) update({ locked: false, since: null });
    if (next?.enabled === false) await protect(false).catch(() => update({ error: '画面の保護を解除するにはアプリを再起動してください。' }));
    if (removed) Alert.alert('アプリロックをオフにしました', '端末の画面ロックが解除されています。');
  } catch {
    if (enabling) await protect(false).catch(() => {});
    update({ error: '操作を完了できませんでした。もう一度お試しください。' });
  } finally {
    authenticating = false;
    update({ busy: false });
  }
}
