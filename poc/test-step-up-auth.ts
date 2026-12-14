// bun poc/test-step-up-auth.ts — drive both device-wide settings without a native Activity.
import assert from 'node:assert/strict';
import { mock, spyOn } from 'bun:test';

const key = 'hermate.stepUpAuth.v1', lock = 'hermate.lock.v1';
const settings = JSON.stringify({ enabled: true, grace: '0' });
const stored = new Map([[lock, settings]]);
let unreadable = false, enrolled = true, confirm = false;
let error: string | null = null;
let account = { scope: 'one', epoch: 1 };
let during = () => {};
const appState = { currentState: 'active' };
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
    during();
    if (appState.currentState === 'active') onLockAppState('active');
    return error ? { success: false, error } : { success: true };
  },
}));
mock.module('react-native', () => ({
  AppState: appState, Platform: { OS: 'android' },
  KeyboardAvoidingView: 'KeyboardAvoidingView', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View',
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
during = () => onLockAppState('background');
await execute(true);
assert.deepEqual(prompts, [message]);
assert.equal(getLock().locked, false, 'PIN Activity does not re-lock');
during = () => {};
error = 'authentication_failed';
await execute(false);
error = 'user_cancel';
await execute(false);
assert.equal(await setStepUp(false), false);
assert.equal(await readStepUp(), true);
during = () => onLockAppState('background');
await execute(false);
assert.equal(getLock().locked, true, 'Home and resume before cancel must lock');
error = null;
await changeLock();
error = 'user_cancel';
const home = () => { appState.currentState = 'background'; onLockAppState('background'); };
during = home;
await execute(false);
assert.notEqual(getLock().since, null);
appState.currentState = 'active';
onLockAppState('active');
assert.equal(getLock().locked, true, 'Home and cancel during step-up must lock on resume');
error = null;
await changeLock();
appState.currentState = 'active';
onLockAppState('active');
assert.equal(getLock().locked, false, 'unlock result before active must not re-lock');
await execute(true);
appState.currentState = 'active';
onLockAppState('active');
assert.equal(getLock().locked, false, 'step-up result before active must not re-lock');
await changeLock({ enabled: true, grace: '1' });
const clock = spyOn(Date, 'now').mockReturnValue(1000);
during = () => { home(); clock.mockReturnValue(31_000); home(); };
error = 'user_cancel';
await execute(false);
assert.equal(getLock().since, 1000, 'grace starts at the first Home event');
clock.mockReturnValue(60_999);
appState.currentState = 'active';
onLockAppState('active');
assert.equal(getLock().locked, false, 'resume within one minute');
clock.mockRestore();
await changeLock({ enabled: true, grace: '0' });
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

// Two queued Bot switches must not share an authorization through the whole-list payload.
await changeLock();
await setStepUp(true);
const noop = () => {};
const rows = ['one', 'two'].map(name => ({ name, label: name, enabled: false, on: false }));
const writes: string[][] = [];
const react = await import('react');
const refs: unknown[] = [], tools = [{ name: 'web', on: true }];
let slot = 0, tab = 'mcp', shown = { mcp: rows, tools }, leave: () => void;
mock.module('react', () => ({ ...react, useRef: (current: unknown) => refs[slot++] ??= { current }, useCallback: (fn: Function) => fn,
  useState: (v: unknown) => v === null ? [shown, (next: typeof shown) => { shown = next; }] : [v === 'skills' ? tab : v, noop] }));
mock.module('@react-navigation/native', () => ({ useFocusEffect: (fn: Function) => { leave ??= fn(); } }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('../src/components', () => ({ useHeaderPad: noop, HeaderBack: noop, ScreenHeader: noop, Card: noop,
  EmptyState: noop, PrimaryButton: noop, SegmentedControl: noop, Separator: noop, Spinner: noop }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), fontStyle: noop, TABULAR_NUMS: {} }));
mock.module('../src/hermes/client-context', () => ({ useHermesClient: () => ({ readRpc: async () => ({ mcp_servers: rows, toolsets: tools }) }) }));
mock.module('../src/features/lock/use-step-up', () => ({ useStepUp: () => (msg: string, valid: () => boolean) => stepUp(msg, () => valid() || null) }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: noop }));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: noop }));
mock.module('../src/features/bots/bot-parts', () => ({ CardRow: noop, QuietAction: noop }));
mock.module('../src/features/bots/Toast', () => ({ useToast: () => ({ show: noop }) }));
mock.module('../src/features/bots/use-bot', () => ({ useBot: () => ({ name: 'bot' }) }));
mock.module('../src/features/bots/bot-actions', () => ({ guardMessage: noop, useBotActions: () => ({
  configure: async (_: string, params: Record<string, string[]>) => { writes.push(params.enabled_mcp_servers ?? params.enabled_toolsets); },
}) }));
const { SkillsScreen } = await import('../src/features/bots/SkillsScreen');
const flips: ((on: boolean) => void)[] = [];
function visit(node: any) {
  if (Array.isArray(node)) node.forEach(visit);
  else if (node?.props?.toggle) flips.push(node.props.toggle.onChange);
  else if (node?.props) visit(node.props.children);
}
visit(SkillsScreen({ route: { params: { profile: 'bot' } } } as never));
await Bun.sleep(0);
let count = 0;
during = () => { if (++count === 2) error = 'user_cancel'; };
flips.forEach(flip => flip(true));
await Bun.sleep(0);
assert.equal(count, 2);
assert.deepEqual(writes, [['one']]);
error = null;
flips[1](true);
account.epoch++;
await Bun.sleep(0);
assert.deepEqual(writes, [['one']]);
slot = 0;
tab = 'tools';
visit(SkillsScreen({ route: { params: { profile: 'bot' } } } as never));
const tool = flips[2];
tool(false);
flips[1](true);
await Bun.sleep(0);
assert.ok(shown.mcp[1].on, 'tool defaults must not overwrite a queued MCP toggle');
tool(true);
flips[0](false);
leave!();
await Bun.sleep(0);
assert.deepEqual(writes, [['one'], [], ['one', 'two'], ['web']], 'only gated writes are dropped on blur');
console.log('step-up authentication OK');
