import * as Auth from 'expo-local-authentication';
import { currentAccount } from '../../storage/account-data';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { Alert, AppState, NativeModules, Platform } from 'react-native';
import { covered, lockOnResume, parseLock, type LockSettings } from './lock-logic';

// Device-wide, independent of hermate.auth.v1 and its sign-out lifecycle.
const KEY = 'hermate.lock.v1';
type State = {
  settings: LockSettings | null;
  locked: boolean;
  since: number | null;
  busy: boolean;
  error: string;
  /** Short visual smile after a real unlock; also pauses screens/hosts behind the lock overlay. */
  celebrating: boolean;
};
let state: State = { settings: null, locked: false, since: null, busy: false, error: '', celebrating: false };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));
export const getLock = () => state;
export const useLock = () => useSyncExternalStore(subscribe, getLock);
export const useLockCovered = () => {
  const lock = useLock();
  return covered(lock) || lock.celebrating;
};

export function finishUnlockSmile() {
  if (state.celebrating) update({ celebrating: false });
}

function update(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

async function protect(enabled: boolean) {
  if (Platform.OS === 'android') await NativeModules.HermateRecents.protectRecents(enabled);
}

export async function loadLock() {
  if (currentAccount().demo || state.busy || state.settings) return;
  update({ busy: true, error: '' });
  try {
    const settings = parseLock(await SecureStore.getItemAsync(KEY));
    if (settings.enabled) void protect(true).catch(() => {});
    update({ settings, locked: settings.enabled });
  } catch {
    // An unreadable setting is not the same as a first install.
    update({ error: 'ロック設定を読み込めませんでした。' });
  } finally {
    update({ busy: false });
  }
}

export function mountLock() {
  const sub = AppState.addEventListener('change', onLockAppState);
  onLockAppState(AppState.currentState, true);
  void loadLock();
  return () => sub.remove();
}

let authenticating = false;
let promptSince: number | null = null;
export function onLockAppState(status: typeof AppState.currentState, mounting = false) {
  if (!state.settings?.enabled) return;
  // A recreated Activity has a new Window even when the JS store survives.
  if (mounting || status === 'active') void protect(true).catch(() => {});
  // Android device credentials run in a separate Activity, including when enabling the lock.
  if (authenticating) {
    if (status === 'background') promptSince ??= Date.now();
    return;
  }
  if (status === 'background' && state.since === null) update({ since: Date.now(), celebrating: false });
  if (status === 'active') resume(state.settings, state.since);
}

function resume(settings: LockSettings, since: number | null) {
  const locked = state.locked || lockOnResume(settings, since, Date.now());
  update({ since: null, locked, error: locked && !state.locked ? '' : state.error });
}

function finishPrompt(success: boolean) {
  authenticating = false;
  // Android can deliver a successful credential result before the active event.
  const since = promptSince;
  promptSince = null;
  if (success || since === null || !state.settings?.enabled) return;
  if (AppState.currentState === 'active') resume(state.settings, since);
  else update({ since });
}

// Share the PIN Activity exemption only while the native prompt is on screen.
export async function authenticateStepUp(promptMessage: string) {
  if (authenticating || state.busy || state.locked || AppState.currentState !== 'active') return false;
  authenticating = true;
  let success = false;
  try {
    const result = await Auth.authenticateAsync({ promptMessage, cancelLabel: 'キャンセル', disableDeviceFallback: false });
    success = result.success;
    return success;
  } finally {
    finishPrompt(success);
  }
}

// A settings change or, with no argument, an unlock. Serialize both through the same prompt guard.
export async function changeLock(next?: LockSettings) {
  if (next && currentAccount().demo) return;
  if (authenticating || state.busy || AppState.currentState !== 'active') return;
  if (state.since !== null) onLockAppState('active');
  const { settings, locked } = state;
  if (!settings) return;
  if (next ? locked : !locked) return;
  const enabling = !settings.enabled && !!next?.enabled;
  authenticating = locked || enabling;
  update({ busy: true, error: '' });
  let removed = false, success = false;
  try {
    if (authenticating) {
      const level = await Auth.getEnrolledLevelAsync();
      // Android may drop a prompt if the Activity stops between this check and native dispatch.
      if (AppState.currentState !== 'active') return;
      if (level === Auth.SecurityLevel.NONE) {
        if (enabling) return update({ error: '先に端末の設定で画面ロック（PIN・パターンなど）を設定してください。' });
        removed = true;
        next = { ...settings, enabled: false };
      } else {
        const result = await Auth.authenticateAsync({
          promptMessage: enabling ? 'アプリロックを有効にする' : 'Hermate のロックを解除',
          cancelLabel: 'キャンセル', disableDeviceFallback: false,
        });
        if (!result.success) return update({ error: result.error === 'user_cancel' ? '認証をキャンセルしました。' : '認証できませんでした。' });
        success = true;
      }
    }
    if (next) {
      if (enabling) await protect(true);
      await SecureStore.setItemAsync(KEY, JSON.stringify(next));
      update({ settings: next });
    }
    // Release the real lock and hold sheets, links and hosts for the smile in the same snapshot.
    if (authenticating || next?.enabled === false) update({ locked: false, since: null, celebrating: locked && success });
    if (next?.enabled === false) await protect(false).catch(() => update({ error: '画面の保護を解除するにはアプリを再起動してください。' }));
    if (removed) Alert.alert('アプリロックをオフにしました', '端末の画面ロックが解除されています。');
  } catch {
    if (enabling) await protect(false).catch(() => {});
    update({ error: '操作を完了できませんでした。もう一度お試しください。' });
  } finally {
    finishPrompt(success);
    update({ busy: false });
  }
}
