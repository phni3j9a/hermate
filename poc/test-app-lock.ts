// bun poc/test-app-lock.ts — drive the lock store and notification queue without Android.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { covered, lockOnResume, parseLock } from '../src/features/lock/lock-logic';

assert.deepEqual(parseLock(null), { enabled: false, grace: '0' });
assert.throws(() => parseLock('{}'));
for (const grace of ['0', '1', '5'] as const) {
  const settings = { enabled: true, grace };
  const end = 10 + Number(grace) * 60_000;
  assert.equal(lockOnResume(settings, 10, 9), true);
  assert.equal(lockOnResume(settings, null, end), false);
  if (grace !== '0') assert.equal(lockOnResume(settings, 10, end - 1), false);
  assert.equal(lockOnResume(settings, 10, end), true);
  assert.equal(lockOnResume({ ...settings, enabled: false }, 10, end), false);
}

let stored = JSON.stringify({ enabled: true, grace: '0' });
let enrolled = true, success = false, secure = false, prompts = 0, notices = 0;
const noop = () => {};
let activityReady = false;
const appState = { currentState: 'active', addEventListener: () => ({ remove: noop }) };
const react = { ...require('react'), useSyncExternalStore: (_subscribe: Function, snapshot: Function) => snapshot() };
mock.module('react', () => react);
mock.module('expo-secure-store', () => ({
  getItemAsync: async (key: string) => { assert.equal(key, 'hermate.lock.v1'); return stored; },
  setItemAsync: async (key: string, value: string) => { assert.equal(key, 'hermate.lock.v1'); stored = value; },
}));
mock.module('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0 }, getEnrolledLevelAsync: async () => enrolled ? 1 : 0,
  authenticateAsync: async ({ disableDeviceFallback }: { disableDeviceFallback: boolean }) => {
    assert.equal(disableDeviceFallback, false);
    prompts++;
    onLockAppState('background'); // PIN Activity
    assert.equal(getLock().since, null);
    onLockAppState('active');
    return success ? { success } : { success, error: 'user_cancel' };
  },
}));
let tapped: (event: { url: string }) => void;
mock.module('react-native', () => ({
  NativeModules: { HermateRecents: { protectRecents: async (enabled: boolean) => {
    if (!activityReady) throw Error('No Activity');
    secure = enabled;
  } } },
  Alert: { alert: () => notices++ }, Platform: { OS: 'android' }, AppState: appState,
  Linking: { getInitialURL: async () => 'hermate://push-open?kind=test', addEventListener: (_: string, fn: typeof tapped) => { tapped = fn; } },
}));
const { getLock, loadLock, mountLock, changeLock, onLockAppState, useLockCovered, finishUnlockSmile } = await import('../src/features/lock/lock-store');
const sheetVisible = () => !useLockCovered();
assert.ok(!sheetVisible());
await loadLock();
assert.ok(getLock().locked && !getLock().error && !secure);
activityReady = true;
onLockAppState('active');
assert.ok(secure && !sheetVisible());

async function backgroundDuringEnrollment(next?: typeof enable) {
  const before = prompts;
  const pending = changeLock(next);
  assert.ok(getLock().busy);
  appState.currentState = 'background';
  onLockAppState('background');
  await pending;
  assert.equal(prompts, before);
  assert.ok(!getLock().busy && !getLock().error);
  appState.currentState = 'active';
  onLockAppState('active');
}
await backgroundDuringEnrollment();
assert.ok(getLock().locked);

// Retain the real usePushLinks refs between renders. Run its launch and pending effects, not FCM sync.
const refs: unknown[] = [];
let slot = 0, effect = 0, mounted = false;
mock.module('react', () => ({
  ...react, useRef: (current: unknown) => refs[slot++] ??= { current }, useCallback: (fn: Function) => fn,
  useEffect: (fn: Function) => { if (++effect === 2 || (effect === 1 && !mounted)) fn(); },
}));
mock.module('expo-constants', () => ({ default: { expoConfig: { extra: { pushEnabled: true } } } }));
mock.module('expo-crypto', () => ({}));
mock.module('expo-device', () => ({}));
mock.module('expo-notifications', () => ({ addNotificationResponseReceivedListener: noop }));
mock.module('../src/hermes/client-context', () => ({ useAuthState: () => ({ profiles: [], state: 'connected' }), useHermesClient: noop }));
mock.module('../src/hermes/push/store', () => ({ pushNative: {}, pushStore: { load: async () => ({ installId: 'b'.repeat(64) }) } }));
mock.module('../src/storage/prefs-store', () => ({ getPrefs: noop, updatePrefs: noop, usePrefs: noop }));
mock.module('../src/features/bots/bots-store', () => ({ loadBotsLocal: noop }));
const { usePushLinks } = await import('../src/features/notifications/use-push');
const routes: string[] = [];
function render() {
  slot = effect = 0;
  usePushLinks({ isReady: () => true, navigate: (name: string) => routes.push(name) } as never, !useLockCovered());
  mounted = true;
}
render();
await Promise.all([changeLock(), changeLock()]);
assert.equal(prompts, 1);
assert.ok(getLock().locked && getLock().error);
render();
assert.deepEqual(routes, []);
success = true;
await changeLock();
onLockAppState('active');
assert.ok(!covered(getLock()) && getLock().celebrating && !sheetVisible());
render();
assert.deepEqual(routes, [], 'the unlock smile still covers pending push navigation');
finishUnlockSmile();
render();
render();
assert.deepEqual(routes, ['Push']);
const { switchAccount } = await import('../src/storage/account-data');
await switchAccount('B');
const incoming = (id: string) => tapped({ url: `hermate://push-open?install_id=${id.repeat(64)}&kind=reply&session_id=example` });
incoming('a');
await Bun.sleep(0);
assert.deepEqual(routes, ['Push'], 'never open another server’s session');
incoming('b');
await Bun.sleep(0);
assert.deepEqual(routes, ['Push', 'Main']);

assert.ok(sheetVisible());
onLockAppState('background');
assert.ok(!sheetVisible() && !getLock().locked);
secure = false; // New Window; active event missed before the new listener subscribed.
const unmount = mountLock();
assert.ok(secure && getLock().locked && !sheetVisible());
assert.equal(getLock().since, null);
await changeLock();
assert.ok(getLock().celebrating);
onLockAppState('background');
assert.ok(!getLock().celebrating && !sheetVisible());
finishUnlockSmile(); // even a late timer cannot reveal the protected app
onLockAppState('active');
assert.ok(getLock().locked && !sheetVisible());
unmount();
enrolled = false;
await changeLock();
assert.equal(notices, 1);
assert.ok(!covered(getLock()) && !secure && !parseLock(stored).enabled);
const enable = { enabled: true, grace: '5' } as const;
await changeLock(enable);
assert.ok(getLock().error && !parseLock(stored).enabled);
assert.equal(prompts, 3);
enrolled = true;
await backgroundDuringEnrollment(enable);
assert.ok(!parseLock(stored).enabled && !secure);
success = false;
await changeLock(enable);
assert.ok(!parseLock(stored).enabled);
success = true;
await changeLock(enable);
assert.deepEqual(parseLock(stored), enable);
assert.ok(!covered(getLock()) && secure);
onLockAppState('background');
assert.ok(!sheetVisible());
mountLock()(); // Within grace the sheet returns without a prompt.
assert.ok(sheetVisible());
onLockAppState('background');
await changeLock(); // Explicit retry can also reconcile a missed active event.
assert.ok(sheetVisible());
await changeLock({ enabled: false, grace: '5' });
assert.ok(!parseLock(stored).enabled && !secure);
assert.equal(prompts, 5);
console.log('App lock, PIN lifecycle, SecureStore and pending notification tests passed');
