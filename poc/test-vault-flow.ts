// bun poc/test-vault-flow.ts — drive the real add form, step-up token and batch with a suspended first RPC.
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
const stubs = (names: string) => Object.fromEntries(names.split(' ').map(name => [name, name]));
mock.module('@react-navigation/native', () => ({ useIsFocused: () => true, usePreventRemove: noop }));
mock.module('react-native', () => ({ ...stubs('BackHandler RefreshControl ScrollView Text View'), Platform: { OS: 'android' }, ToastAndroid: { show: noop } }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), fontStyle: noop, TABULAR_NUMS: {} }));
mock.module('../src/components', () => stubs('BottomSheet ConfirmDialog CrewPicker DangerButton EmptyState FieldNote MockPage PressableRow SecondaryButton SegmentedControl Tap'));
mock.module('../src/features/bots/BotAvatar', () => stubs('BotAvatar'));
mock.module('../src/features/connectors/parts', () => ({ ...stubs('Blank DangerLink Field Loading MainButton Note Notice'), spaced: String }));
mock.module('../src/features/vault/parts', () => stubs('SecretField VaultIcon'));
let account = { demo: false, epoch: 1 };
let lock = { settings: { enabled: true }, locked: false, since: null, celebrating: false };
let blur = noop, back = 0, checks = 0;
const profiles = ['a', 'b'].map(name => ({ name, path: '' }));
const auth = { demo: false, lastConnectedAt: 1, state: 'connected', profiles };
const sent: string[] = [], invalidated: string[][] = [];
let first = Promise.withResolvers<{ id: string }>();
let secondFails = false;
const removed: string[] = [];
const entry = (id: string) => ({
  id, label: 'Example', backend: 'local', local: true, kind: 'login', origin: 'https://test.example',
  host: 'test.example', identifier: 'me', hasOtp: false, createdAt: null,
});
const client = {
  async readRpc(method: string, params: any) {
    assert.equal(method, 'vault.list');
    assert.equal(params.profile, 'b');
    return { items: [entry('old-b'), entry('b1')] };
  },
  getSnapshot: () => auth,
  async writeRpc(method: string, params: any) {
    if (method === 'vault.remove') {
      removed.push(params.profile + ':' + params.id);
      return { removed: true };
    }
    assert.equal(method, 'vault.add');
    sent.push(params.profile);
    if (params.profile === 'a') return first.promise;
    if (secondFails) throw Object.assign(Error('refused'), { code: 5095 });
    return { id: 'b1' };
  },
};
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE_ONLY: false, TEST_PROFILE: 'hermate-test' }));
mock.module('../src/storage/account-data', () => ({ currentAccount: () => account, onAccountChange: noop }));
mock.module('../src/hermes/client-context', () => ({ useHermesClient: () => client, useAuthState: () => auth, useProfiles: () => profiles }));
mock.module('../src/features/lock/lock-store', () => ({ getLock: () => lock }));
mock.module('../src/features/lock/step-up-auth', () => ({ stepUp: async (_: string, target: () => unknown) => {
  checks++;
  const token = target();
  await Promise.resolve();
  return token && token === target();
} }));
mock.module('../src/features/vault/use-vault', () => ({
  useAllVaults: () => ({
    connected: true, states: profiles.map(({ name }) => ({ profile: name, fresh: true, data: [entry('old-' + name)] })),
  }),
  useVaultSources: () => ({ data: [] }), invalidateVaultCache: (names: string[]) => invalidated.push(names),
}));
const { VaultItemScreen } = await import('../src/features/vault/VaultItemScreen');
const navigation = {
  addListener: (_: string, listener: () => void) => { blur = listener; return noop; },
  isFocused: () => true, goBack: () => { back++; },
};
function render() {
  cursor = 0;
  const form: any = VaultItemScreen({ navigation, route: { params: { all: true } } } as never);
  return form.type(form.props);
}
function find(node: any, type: string, label?: string): any {
  if (!node) return;
  if (node.type === type && (!label || [node.props.label, node.props.accessibilityLabel, node.props.title, node.props.confirmLabel].includes(label))) return node.props;
  for (const child of Array.isArray(node) ? node : [node.props?.children]) {
    const found = find(child, type, label);
    if (found) return found;
  }
}
const tick = () => new Promise(resolve => setImmediate(resolve));
for (const scenario of ['demo', 'selection', 'edit', 'lock', 'blur', 'reconnect', 'account', 'partial', 'success']) {
  slots.length = sent.length = invalidated.length = back = checks = 0;
  auth.demo = scenario === 'demo';
  secondFails = scenario === 'partial';
  first = Promise.withResolvers();
  render();
  const page = render();
  for (const [label, text] of [['名前', 'サイト'], ['使うサイト', 'test.example'], ['ユーザー名', 'me']]) {
    find(page, 'Field', label).onChangeText(text);
  }
  find(page, 'SecretField').onChangeText('typed-only');
  const action = render().props.act;
  assert.equal(action.label, '2人の保管庫に保存');
  assert.equal(action.disabled, auth.demo);
  action.onPress(); action.onPress();
  if (scenario === 'selection') find(page, 'CrewPicker').onToggle('b');
  if (scenario === 'edit') find(page, 'SecretField').onChangeText('changed');
  render();
  await tick();
  assert.equal(checks, auth.demo ? 0 : 1, scenario);
  if (['demo', 'selection', 'edit'].includes(scenario)) {
    assert.deepEqual(sent, [], scenario);
    continue;
  }
  assert.equal(find(render(), 'SecretField').value, '', 'secret cleared before the first request completes');
  assert.deepEqual(sent, ['a']);
  if (scenario === 'lock') { lock = { ...lock, locked: true }; lock = { ...lock, locked: false }; }
  if (scenario === 'blur') blur(); // already back in focus when the first request completes
  if (scenario === 'reconnect') auth.lastConnectedAt++;
  if (scenario === 'account') account = { ...account, epoch: account.epoch + 1 };
  first.resolve({ id: 'a1' });
  await tick();
  assert.equal(checks, 1);
  assert.deepEqual(sent, ['partial', 'success'].includes(scenario) ? ['a', 'b'] : ['a'], scenario);
  assert.deepEqual(invalidated, scenario === 'account' ? [] : [scenario === 'success' ? ['a', 'b'] : ['a']], scenario);
  assert.equal(back, scenario === 'success' ? 1 : 0);
  if (scenario === 'partial') {
    assert.deepEqual(find(render(), 'CrewPicker').values, ['b']);
    assert.equal(render().props.act.disabled, true, 'retry requires re-entry');
  }
}
// From A's detail, acting on B must name B and never send A's ID.
function detail() {
  cursor = 0;
  const view: any = VaultItemScreen({ navigation, route: { params: { profile: 'a', id: 'old-a' } } } as never);
  return view.type(view.props);
}
for (const scenario of ['remove', 'replace', 'cancel-replace']) {
  slots.length = sent.length = removed.length = checks = 0;
  if (scenario === 'remove') {
    find(detail(), 'DangerLink').onPress();
    const sheet = find(detail(), 'BottomSheet', '削除する保管先を選ぶ');
    assert.ok(sheet.visible && find(sheet.children, 'ScrollView'));
    find(sheet.children, 'PressableRow', 'a、保管庫').onPress();
    find(sheet.children, 'PressableRow', 'b、保管庫').onPress();
    find(detail(), 'DangerButton').onPress();
    const dialog = find(detail(), 'ConfirmDialog', '削除する');
    assert.ok(dialog.visible && dialog.body.startsWith('b の保管庫'));
    assert.deepEqual(removed, []);
    dialog.onConfirm();
  } else {
    find(detail(), 'PressableRow', 'パスワードを入れ替える').onPress();
    const sheet = find(detail(), 'BottomSheet', '入れ替える保管先を選ぶ');
    assert.ok(sheet.visible && find(sheet.children, 'ScrollView'));
    find(sheet.children, 'PressableRow', 'b、保管庫').onPress();
    const form = () => { const node = detail(); return node.type(node.props); };
    form();
    find(form(), 'SecretField').onChangeText('replacement');
    form().props.act.onPress();
    await tick();
    assert.deepEqual(sent, ['b']);
    assert.deepEqual(removed, [], 'new ID alone cannot authorize removal');
    const dialog = find(detail(), 'ConfirmDialog', '元の項目を削除');
    assert.ok(dialog.visible && dialog.body.startsWith('b の保管庫'));
    if (scenario === 'cancel-replace') dialog.onCancel(); else dialog.onConfirm();
  }
  await tick();
  assert.deepEqual(removed, scenario === 'cancel-replace' ? [] : ['b:old-b'], scenario);
  assert.equal(checks, scenario === 'replace' ? 2 : 1);
}
console.log('OK: vault authorization, secret lifetime, interruption, retry, target confirmation and cache invalidation');
