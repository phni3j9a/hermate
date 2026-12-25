// bun poc/test-vault-managers.ts — drive the real ManagersScreen with a mocked React renderer: profile owner
// picker (CrewPicker, single real profile, route profile/default) and stale writes/unlock sheets across switches.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const react = await import('react');
const slots: any[] = [];
let cursor = 0;
const noop = () => {};
const resolve = (value: any, prev?: any) => typeof value === 'function' ? value(prev) : value;
function memo(fn: () => any, deps: unknown[]) {
  const i = cursor++;
  if (!slots[i] || deps.some((x, j) => x !== slots[i].deps[j])) slots[i] = { value: fn(), deps };
  return slots[i].value;
}
mock.module('react', () => ({
  ...react, useEffect: noop, useLayoutEffect: memo, useMemo: memo,
  useCallback: (fn: Function, deps: unknown[]) => memo(() => fn, deps),
  useRef: (current: unknown) => memo(() => ({ current }), []),
  useState(initial: any) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = resolve(initial);
    return [slots[i], (value: any) => { slots[i] = resolve(value, slots[i]); }];
  },
}));
const stubs = (names: string) => Object.fromEntries(names.split(' ').map((name) => [name, name]));
mock.module('react-native', () => ({ ...stubs('RefreshControl ScrollView Text View') }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), fontStyle: noop, TABULAR_NUMS: {} }));
mock.module('../src/components', () => ({
  ...stubs('AppSwitch BrandMark BrandTile CrewPicker EmptyState HeaderBack ScreenHeader SecondaryButton'),
  useHeaderPad: () => 60,
}));
mock.module('../src/features/bots/BotAvatar', () => stubs('BotAvatar'));
mock.module('../src/features/connectors/parts', () => ({
  ...stubs('Loading MainButton Note Notice PageHead PageSection PageSlab'), spaced: String,
}));
mock.module('../src/features/vault/parts', () => stubs('SecretField VaultIcon'));
mock.module('../src/features/vault/UnlockSheet', () => ({ UnlockSheet: 'UnlockSheet' }));
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE_ONLY: false, TEST_PROFILE: 'hermate-test' }));

const profiles = [
  { name: 'a', path: '', display_name: 'アルファ' },
  { name: 'b', path: '', display_name: 'ベータ' },
];
const auth = { demo: false, lastConnectedAt: 1, state: 'connected', profiles };
const client = { getSnapshot: () => auth, writeRpc: async () => ({}) };
const sourceCalls: string[] = [];
const reloadCalls: string[] = [];
const rowsFor = (profile: string) => [{
  name: 'onepassword', displayName: `${profile} の 1Password`, state: 'unlocked', external: true,
}, {
  name: 'bitwarden', displayName: `${profile} の Bitwarden`, state: 'off', external: true,
}, {
  name: 'keeper', displayName: `${profile} の Keeper`, state: 'locked', external: true,
}];
mock.module('../src/features/vault/use-vault', () => ({
  useVaultSources: (profile?: string) => {
    sourceCalls.push(profile!);
    return {
      data: rowsFor(profile!), error: null, refreshing: false, connected: true,
      refresh: async () => {}, reload: async () => { reloadCalls.push(profile!); },
    };
  },
}));
const lockCalls: { name: string; profile?: string }[] = [];
const toggleCalls: { name: string; enabled: boolean; profile?: string }[] = [];
let lockImpl: (name: string, profile?: string) => Promise<unknown> = async () => ({ locked: true });
let toggleImpl: (name: string, enabled: boolean, profile?: string) => Promise<unknown> = async () => ({ ok: true });
mock.module('../src/hermes/vault/vault-api', () => ({
  VAULT_KINDS: ['login', 'payment', 'address'],
  lockSource: (_: unknown, name: string, profile?: string) => {
    lockCalls.push({ name, profile });
    return lockImpl(name, profile);
  },
  setSourceEnabled: (_: unknown, name: string, enabled: boolean, profile?: string) => {
    toggleCalls.push({ name, enabled, profile });
    return toggleImpl(name, enabled, profile);
  },
}));
let authorizeImpl: (message: string) => Promise<boolean> = async () => true;
const authorizeCalls: string[] = [];
mock.module('../src/features/lock/use-step-up', () => ({
  useStepUp: () => (message: string) => {
    authorizeCalls.push(message);
    return authorizeImpl(message);
  },
}));
mock.module('../src/hermes/client-context', () => ({
  useHermesClient: () => client, useProfiles: () => profiles, useAuthState: () => auth,
}));

const { ManagersScreen } = await import('../src/features/vault/ManagersScreen');

let routeParams: { profile?: string } = {};
const navigated: unknown[] = [];
const navigation = {
  setParams: (params: { profile?: string }) => { navigated.push(params); routeParams = { ...routeParams, ...params }; },
  goBack: noop, isFocused: () => true,
};
function render() {
  cursor = 0;
  return ManagersScreen({ navigation, route: { params: routeParams } } as never);
}
function findAll(node: any, type: string, out: any[] = []): any[] {
  if (!node) return out;
  if (Array.isArray(node)) { for (const child of node) findAll(child, type, out); return out; }
  if (node.type === type) out.push(node);
  const children = node.props?.children;
  if (Array.isArray(children)) for (const child of children) findAll(child, type, out);
  else if (children !== undefined) findAll(children, type, out);
  return out;
}
const one = (tree: any, type: string) => {
  const all = findAll(tree, type);
  assert.equal(all.length, 1, `expected one ${type}, got ${all.length}`);
  return all[0].props;
};
const all = (tree: any, type: string) => findAll(tree, type).map((n) => n.props);
const tick = () => new Promise((r) => setImmediate(r));

// ---------------------------------------------------------------- owner picker / route profile / default
{
  slots.length = cursor = 0;
  sourceCalls.length = navigated.length = reloadCalls.length = lockCalls.length = toggleCalls.length = 0;
  routeParams = { profile: 'b' };
  let tree = render();
  let picker = all(tree, 'CrewPicker')[0];
  assert.equal(picker.value, 'b', 'a real route profile is the initial owner');
  assert.deepEqual(picker.profiles.map((p: any) => p.name), ['a', 'b'], 'real profiles, never すべて');
  assert.equal(picker.leading, undefined);
  assert.equal(typeof picker.onChange, 'function');
  assert.match(one(tree, 'PageHead').subtitle, /ベータ/, 'target profile is shown');
  assert.ok(tree && JSON.stringify(all(tree, 'Text').map((p: any) => p.children)).includes('b の 1Password'), 'sources belong to b');
  assert.equal(sourceCalls.at(-1), 'b');

  // switch via the same CrewPicker pattern as VaultScreen → route params update → content follows
  picker.onChange('a');
  assert.deepEqual(navigated.at(-1), { profile: 'a' });
  render();
  tree = render();
  picker = all(tree, 'CrewPicker')[0];
  assert.equal(picker.value, 'a');
  assert.match(one(tree, 'PageHead').subtitle, /アルファ/);
  assert.equal(sourceCalls.at(-1), 'a');
  assert.ok(JSON.stringify(all(tree, 'Text').map((p: any) => p.children)).includes('a の 1Password'));
  const before = navigated.length;
  picker.onChange('a'); // selecting the current owner is a no-op
  assert.equal(navigated.length, before);

  // invalid / absent route profile falls back to the first real profile (never a synthetic owner)
  routeParams = { profile: 'ghost' };
  render(); render();
  assert.equal(all(render(), 'CrewPicker')[0].value, 'a');
  routeParams = {};
  render(); render();
  assert.equal(all(render(), 'CrewPicker')[0].value, 'a');
}

// ---------------------------------------------------------------- stale lock / disable across a profile switch
{
  slots.length = cursor = 0;
  sourceCalls.length = navigated.length = reloadCalls.length = lockCalls.length = toggleCalls.length = 0;
  routeParams = { profile: 'b' };
  let deferred = Promise.withResolvers<{ locked: boolean }>();
  lockImpl = () => deferred.promise;
  let tree = render();
  const lockButton = () => all(tree, 'SecondaryButton').find((p: any) => p.label === 'ロック');
  assert.ok(lockButton(), 'b has an unlocked manager with a lock action');
  lockButton().onPress();
  assert.deepEqual(lockCalls, [{ name: 'onepassword', profile: 'b' }]);
  tree = render();
  assert.equal(all(tree, 'AppSwitch').find((p: any) => p.label.includes('1Password')).disabled, true, 'busy while b locks');
  // switch to a before the old write settles
  all(tree, 'CrewPicker')[0].onChange('a');
  render();
  tree = render();
  const switchA = all(tree, 'AppSwitch').find((p: any) => p.label.includes('1Password'));
  assert.equal(switchA.disabled, false, 'a is not left busy by b');
  const reloadsBefore = reloadCalls.length;
  deferred.resolve({ locked: true });
  await tick();
  tree = render();
  assert.equal(reloadCalls.length, reloadsBefore, 'old profile success does not reload the new profile');
  assert.equal(all(tree, 'Notice').filter((p: any) => p.tone === 'error').length, 0);
  assert.equal(all(tree, 'AppSwitch').find((p: any) => p.label.includes('1Password')).disabled, false);

  // an old-profile failure after switching must not surface on the new profile
  routeParams = { profile: 'b' };
  render(); render();
  tree = render();
  deferred = Promise.withResolvers();
  lockImpl = () => deferred.promise;
  all(tree, 'SecondaryButton').find((p: any) => p.label === 'ロック').onPress();
  all(render(), 'CrewPicker')[0].onChange('a');
  render(); render();
  tree = render();
  deferred.reject(Error('1Password is locked'));
  await tick();
  tree = render();
  assert.equal(all(tree, 'Notice').filter((p: any) => p.tone === 'error').length, 0, 'old failure is discarded');
  assert.equal(reloadCalls.filter((p) => p === 'a').length, 0, 'old failure never reloads a');
  // switching back to b must not resurrect the discarded failure either
  all(tree, 'CrewPicker')[0].onChange('b');
  render(); render();
  assert.equal(all(render(), 'Notice').filter((p: any) => p.tone === 'error').length, 0);

  // enable/disable write on b, switch to a before it settles
  slots.length = cursor = 0;
  routeParams = { profile: 'b' };
  navigated.length = reloadCalls.length = toggleCalls.length = lockCalls.length = 0;
  tree = render();
  const otherSwitch = () => all(tree, 'AppSwitch').find((p: any) => p.label.includes('Bitwarden'));
  deferred = Promise.withResolvers();
  toggleImpl = () => deferred.promise;
  otherSwitch().onValueChange(true);
  await tick();
  assert.deepEqual(toggleCalls, [{ name: 'bitwarden', enabled: true, profile: 'b' }]);
  all(tree, 'CrewPicker')[0].onChange('a');
  render(); render();
  tree = render();
  deferred.reject(Error('1Password is locked'));
  await tick();
  tree = render();
  assert.equal(all(tree, 'Notice').filter((p: any) => p.tone === 'error').length, 0);
  assert.equal(reloadCalls.filter((p) => p === 'a').length, 0);
  assert.equal(all(tree, 'AppSwitch').find((p: any) => p.label.includes('Bitwarden')).disabled, false);

  // step-up pending while switching: the old toggle must not write after the switch
  slots.length = cursor = 0;
  routeParams = { profile: 'b' };
  toggleCalls.length = 0; lockCalls.length = 0; reloadCalls.length = 0;
  tree = render();
  const gate = Promise.withResolvers<boolean>();
  authorizeImpl = () => gate.promise;
  all(tree, 'AppSwitch').find((p: any) => p.label.includes('Bitwarden')).onValueChange(true);
  assert.equal(toggleCalls.length, 0, 'waits for step-up');
  all(render(), 'CrewPicker')[0].onChange('a');
  render(); render();
  gate.resolve(true);
  await tick();
  assert.equal(toggleCalls.length, 0, 'old-profile toggle does not run after the switch');
  // the new profile writes with its own target
  authorizeImpl = async () => true;
  tree = render();
  toggleImpl = async () => ({ ok: true });
  all(tree, 'AppSwitch').find((p: any) => p.label.includes('Bitwarden')).onValueChange(true);
  await tick();
  assert.deepEqual(toggleCalls, [{ name: 'bitwarden', enabled: true, profile: 'a' }]);
  // lock on the new profile targets a and reloads only a
  deferred = Promise.withResolvers();
  lockImpl = () => deferred.promise;
  all(render(), 'SecondaryButton').find((p: any) => p.label === 'ロック').onPress();
  assert.deepEqual(lockCalls, [{ name: 'onepassword', profile: 'a' }]);
  deferred.resolve({ locked: true });
  await tick();
  assert.ok(reloadCalls.includes('a'));
}

// ---------------------------------------------------------------- unlock sheet closes on switch; old callbacks are inert
{
  slots.length = cursor = 0;
  routeParams = { profile: 'b' };
  reloadCalls.length = lockCalls.length = 0;
  let tree = render();
  all(tree, 'MainButton').find((p: any) => p.label === 'ロックを解除').onPress();
  tree = render();
  let sheet = one(tree, 'UnlockSheet');
  assert.equal(sheet.profile, 'b');
  assert.equal(sheet.source?.name, 'keeper');
  const oldOnDone = sheet.onDone, oldOnClose = sheet.onClose;
  // switch profile while the sheet is open
  all(tree, 'CrewPicker')[0].onChange('a');
  render();
  tree = render();
  sheet = one(tree, 'UnlockSheet');
  assert.equal(sheet.source, null, 'the old manager sheet closes on profile switch');
  assert.equal(sheet.profile, 'a');
  oldOnDone(); // a late callback from the old sheet
  oldOnClose();
  await tick();
  assert.equal(reloadCalls.length, 0, 'old unlock completion never reloads the new profile');
  // error on the current profile is still shown (fixed Japanese lock diagnosis)
  lockImpl = async () => { throw Object.assign(Error('1Password is locked'), { code: 5095 }); };
  all(render(), 'SecondaryButton').find((p: any) => p.label === 'ロック').onPress();
  await tick();
  tree = render();
  const notices = all(tree, 'Notice').filter((p: any) => p.tone === 'error');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].text, 'パスワード管理アプリがロックされています。「外部パスワード管理」でロックを解除してください');
}

console.log('OK: Managers profile picker, target profile display and stale-write/unlock cleanup across switches');
