// bun poc/test-step-up-auth.ts — drive both device-wide settings without a native Activity.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const key = 'hermate.stepUpAuth.v1', lock = 'hermate.lock.v1';
const settings = JSON.stringify({ enabled: true, grace: '0' });
const stored = new Map([[lock, settings]]);
let unreadable = false, enrolled = true, confirm = false;
let error: string | null = null;
let account = { scope: 'one', epoch: 1 };
let during = () => {};
const prompts: string[] = [], dialogs: string[] = [];
mock.module('../src/storage/account-data', () => ({ currentAccount: () => account }));
mock.module('expo-secure-store', () => ({
  getItemAsync: async (k: string) => {
    if (unreadable) throw Error('read failed');
    return stored.get(k) ?? null;
  },
  setItemAsync: async (k: string, value: string) => { stored.set(k, value); },
}));
mock.module('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0 }, getEnrolledLevelAsync: async () => enrolled ? 1 : 0,
  authenticateAsync: async (options: { promptMessage: string; disableDeviceFallback: boolean }) => {
    assert.equal(options.disableDeviceFallback, false);
    prompts.push(options.promptMessage);
    onLockAppState('background');
    during();
    onLockAppState('active');
    return error ? { success: false, error } : { success: true };
  },
}));
mock.module('react-native', () => ({
  AppState: { currentState: 'active' }, Platform: { OS: 'android' },
  NativeModules: { HermateRecents: { protectRecents: async () => {} } },
  Alert: { alert: (title: string, _: string, buttons: { text: string; onPress(): void }[]) => {
    dialogs.push(title);
    during();
    buttons.find(b => b.text === (confirm ? '実行' : 'キャンセル'))!.onPress();
  } },
}));
const { loadLock, getLock, changeLock, onLockAppState } = await import('../src/features/lock/lock-store');
const { readStepUp, setStepUp, stepUp } = await import('../src/features/lock/step-up-auth');
const message = '保管庫に項目を保存する';
let target: string | null = 'request', runs = 0;
async function execute(expected: boolean) {
  const before = runs;
  if (await stepUp(message, () => target)) runs++;
  assert.equal(runs - before, Number(expected));
}
await loadLock();
await changeLock();
assert.equal(getLock().locked, false);
prompts.length = 0;
assert.equal(await readStepUp(), false);
await execute(true);
for (const invalid of ['bad', 'null', '{}', '{"enabled":"true"}']) {
  stored.set(key, invalid);
  await execute(true);
}
assert.ok(await setStepUp(true));
assert.deepEqual(JSON.parse(stored.get(key)!), { enabled: true });
assert.equal(stored.get(lock), settings);
assert.deepEqual(prompts, []);
await execute(true);
assert.deepEqual(prompts, [message]);
assert.equal(getLock().locked, false, 'PIN Activity does not re-lock');
error = 'authentication_failed';
await execute(false);
error = 'user_cancel';
await execute(false);
assert.equal(await setStepUp(false), false);
assert.equal(await readStepUp(), true);
error = null;
during = () => { account.epoch++; };
await execute(false);
during = () => { account.scope = 'two'; };
await execute(false);
during = () => { target = 'another'; };
await execute(false);
during = () => { target = null; };
await execute(false);
target = 'request';
during = () => {};
const before = prompts.length;
assert.deepEqual(await Promise.all([stepUp(message), stepUp(message)]), [true, false]);
assert.equal(prompts.length, before + 1);
unreadable = true;
await execute(false);
unreadable = false;
enrolled = false;
await execute(false);
confirm = true;
await execute(true);
during = () => { account.epoch++; };
await execute(false);
assert.deepEqual(dialogs, [message, message, message]);
assert.equal(prompts.length, before + 1);
enrolled = true;
during = () => {};
assert.ok(await setStepUp(false));
assert.match(prompts.at(-1)!, /オフ/);
assert.equal(await readStepUp(), false);
assert.equal(stored.get(lock), settings);
onLockAppState('background');
onLockAppState('active');
assert.equal(getLock().locked, true, 'ordinary background still locks');
console.log('step-up authentication OK');
