// bun poc/test-reconnect-events.ts — drive the real provider and focus effects without a native renderer.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mock, spyOn } from 'bun:test';
import { HermesClient } from '../src/hermes/transport/client';

const events = new EventEmitter();
function listen(name: string, fn: (...args: any[]) => void) {
  events.on(name, fn);
  return () => { events.off(name, fn); };
}
let connected = true;
const paths: string[] = [];
const client = {
  getSnapshot: () => ({ state: connected ? 'connected' : 'reconnecting' }),
  subscribe: (fn: () => void) => listen('state', fn),
  onEvent: (fn: () => void) => listen('event', fn),
  on: listen,
  requestJson: async (path: string) => { paths.push(path); return []; },
};
const noop = () => {};
type Effect = () => void | (() => void);
let unmount: () => void, focus: Effect;
// Preserve callback identities across a connected-state rerender, as useFocusEffect relies on them.
const callbacks: { fn: Function; deps: unknown[] }[] = [];
let slot = 0;
function useCallback(fn: Function, deps: unknown[]) {
  const i = slot++;
  const previous = callbacks[i];
  if (!previous || deps.some((d, j) => !Object.is(d, previous.deps[j]))) callbacks[i] = { fn, deps };
  return callbacks[i].fn;
}
const react = await import('react');
mock.module('react', () => ({
  ...react, useContext: () => client, useEffect: (fn: Effect) => { unmount = fn() || noop; },
  useState: (v: unknown) => [typeof v === 'function' ? v() : v, noop], useRef: (current: unknown) => ({ current }),
  useCallback, useMemo: (fn: Function) => fn(),
}));
mock.module('@react-navigation/native', () => ({ useFocusEffect: (fn: Effect) => { focus = fn; } }));
mock.module('react-native', () => ({
  NativeModules: {},
  AppState: { currentState: 'active', addEventListener: (name: string, fn: () => void) => ({ remove: listen(name, fn) }) },
  Linking: { addEventListener: () => ({ remove: noop }), getInitialURL: async () => null },
  RefreshControl: noop, ScrollView: noop, Text: noop, View: noop,
}));
const removed: (string | null)[] = [];
let sweeps = 0;
mock.module('../src/config/release', () => ({ pushEnabled: false }));
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  getAllKeys: async () => [], multiRemove: async () => {},
  getItem: async () => null, setItem: async () => {}, removeItem: async () => {},
} }));
mock.module('../src/features/artifacts/files', () => ({ sweepCache: () => { sweeps++; } }));
mock.module('../src/storage/drafts-store', () => ({ drafts: {
  load: noop, flush: noop,
  removeScope: async (scope: string | null) => { removed.push(scope); },
} }));
const auth = { origin: 'https://gateway', username: 'alice', mode: 'cookie' as const, cookies: {} };
const { scopeOf } = await import('../src/storage/account-scope');
const scopeA = scopeOf(auth);
const connection = { id: 'a', origin: auth.origin, username: auth.username, scope: scopeA, kind: 'hermes' };
const authStore = {
  loadActiveConnection: async (): Promise<unknown> => ({ auth, connection }),
  removeConnection: async () => connection,
};
mock.module('../src/storage/auth-store', () => ({ authStore }));
mock.module('../src/hermes/transport/ticket', () => ({ devTicket: noop }));
mock.module('../src/hermes/native-auth-platform', () => ({ nativeAuth: undefined }));
const { HermesClientProvider } = await import('../src/hermes/client-context');
const reconnect = spyOn(HermesClient.prototype, 'reconnectOnForeground').mockResolvedValue(undefined);
(globalThis as any).__DEV__ = false;
const fetch = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 401 }));
const restore = HermesClient.prototype.restoreSession;
const pending = Promise.withResolvers<void>();
const restoring = spyOn(HermesClient.prototype, 'restoreSession').mockImplementation(async function (this: HermesClient) {
  const result = await restore.call(this);
  await pending.promise;
  return result;
});
const provider = HermesClientProvider({ children: null });
const { currentAccount } = await import('../src/storage/account-data');
await Bun.sleep(0);
// The trusted restore updates the synchronous account scope (no purge); a failed second sign-in cannot adopt another.
assert.equal(currentAccount().scope, scopeA);
const restoredEpoch = currentAccount().epoch;
assert(sweeps >= 1);
await assert.rejects(provider.props.value.signIn(auth.origin, 'bob', 'wrong'));
assert.equal(currentAccount().scope, scopeA, 'pending restore must not adopt a second, unconfirmed username');
assert.equal(currentAccount().epoch, restoredEpoch);
pending.resolve();
restoring.mockRestore();
fetch.mockRestore();
await provider.props.value.signOut();
assert.equal(currentAccount().scope, null);
assert.deepEqual(removed, [scopeA]);
for (const s of ['active', 'inactive', 'background', 'active', 'active']) events.emit('change', s);
assert.equal(reconnect.mock.calls.length, 1);
unmount!();
assert.equal(events.listenerCount('change'), 0);
reconnect.mockRestore();
authStore.loadActiveConnection = async () => { throw Error('SecureStore unavailable'); };
HermesClientProvider({ children: null });
await Bun.sleep(0);
unmount!();
assert.equal(currentAccount().scope, null);
assert.deepEqual(removed, [scopeA], 'unknown owner must not trigger cleanup');
authStore.loadActiveConnection = async () => null;
HermesClientProvider({ children: null });
await Bun.sleep(0);
unmount!();
assert.equal(currentAccount().scope, null);
assert.deepEqual(removed, [scopeA], 'missing auth after a failed sign-in must not trigger cleanup');

// A missed groups.changed is caught up immediately from the previous cursor, not on the 30 s poll.
const cursors: number[] = [];
mock.module('../src/features/groups/group-parts', () => ({ useGroups: () => ({
  capabilities: async () => ({ max_log_limit: 100 }), state: async () => ({ change_events: true }),
  log: async (_: string, cursor: number) => ({ events: [], cursor: cursors.push(cursor) }),
}) }));
const { useRoom } = await import('../src/features/groups/use-room');
useRoom('room');
const leave = focus!() || noop;
await Bun.sleep(0);
assert.deepEqual(cursors, [0]);
connected = false; events.emit('state');
connected = true; events.emit('state'); events.emit('state');
await Bun.sleep(0);
assert.deepEqual(cursors, [0, 1]);
leave();
assert.equal(events.listenerCount('state') + events.listenerCount('event'), 0);

mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('../src/components', () => ({
  AppIcon: noop, BottomSheet: noop, Card: noop, EmptyState: noop, HeaderBack: noop, MockPage: noop, PressableRow: noop,
  PrimaryButton: noop, ScreenHeader: noop, SectionLabel: noop, Spinner: noop, SwitchRow: noop, useHeaderPad: () => 0,
}));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), fontStyle: noop, TABULAR_NUMS: {} }));
mock.module('../src/features/routines/parts', () => ({
  AlertLine: noop, Line: noop, Loading: noop, nextText: noop, NoticeLine: noop, PageNote: noop, PageSection: noop, PaperRow: noop,
  ResultMark: noop, RunDot: noop, ScheduleChip: noop, TextBox: noop, useBotName: () => noop, useProfileRow: () => () => undefined,
  WideButton: noop,
}));
mock.module('../src/features/routines/use-routines', () => ({ useRoutines: () => ({ connected }) }));
const { RoutineRunsScreen } = await import('../src/features/routines/RoutineRunsScreen');
callbacks.length = 0;
let blur = noop;
function renderRuns(online: boolean) {
  connected = online;
  slot = 0;
  const before = focus;
  RoutineRunsScreen({ route: { params: { jobId: 'job' } } } as never);
  if (focus !== before) {
    blur();
    blur = focus() || noop;
  }
}
renderRuns(false);
assert.deepEqual(paths, []);
renderRuns(true);
renderRuns(true); // no change
events.emit('cron.changed');
blur();
events.emit('cron.changed');
assert.equal(paths.length, 2);
blur = focus!() || noop; // refocus
renderRuns(false);
assert.equal(events.listenerCount('cron.changed'), 0);
renderRuns(true); // reconnect while focused
assert.deepEqual(paths, Array(4).fill('/api/cron/jobs/job/runs?limit=30'));
blur();
assert.equal(events.listenerCount('cron.changed'), 0);
console.log('AppState, group and routine reconnect events passed');
