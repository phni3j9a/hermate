import * as Auth from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { Alert, AppState } from 'react-native';
import { currentAccount } from '../../storage/account-data';
import { authenticateStepUp, getLock } from './lock-store';

const KEY = 'hermate.stepUpAuth.v1';
let pending = false;

export async function readStepUp() {
  if (currentAccount().demo) return false;
  // A storage error must not silently turn authentication off.
  const raw = await SecureStore.getItemAsync(KEY);
  try { return JSON.parse(raw ?? 'null')?.enabled === true; }
  catch { return false; }
}

async function confirmOperation(message: string) {
  const level = await Auth.getEnrolledLevelAsync();
  if (level !== Auth.SecurityLevel.NONE) return authenticateStepUp(message);
  if (AppState.currentState !== 'active' || getLock().locked) return false;
  return new Promise<boolean>(resolve => {
    Alert.alert(message, '端末の画面ロックが設定されていません。実行しますか？', [
      { text: 'キャンセル', style: 'cancel', onPress: () => resolve(false) },
      { text: '実行', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

export async function stepUp(message: string, target: () => unknown = () => true, confirm = confirmOperation) {
  if (pending) return false;
  pending = true;
  try {
    const { epoch, scope } = currentAccount();
    const key = target();
    const valid = () => {
      const now = currentAccount();
      const { locked, since } = getLock();
      return epoch === now.epoch && scope === now.scope && key === target() && !locked && since === null;
    };
    if (key == null) return false;
    if (await readStepUp() && (!valid() || !await confirm(message))) return false;
    return valid();
  } catch {
    return false;
  } finally {
    pending = false;
  }
}

export async function setStepUp(enabled: boolean) {
  if (currentAccount().demo || pending || (!enabled && !await stepUp('重要操作の生体認証をオフにする'))) return false;
  pending = true;
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify({ enabled }));
    return true;
  } finally {
    pending = false;
  }
}
