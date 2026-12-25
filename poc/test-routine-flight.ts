// Today and a stacked detail page must see the same in-flight request, but never another owner's.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { toRoutine } from '../src/hermes/routines/routines-api';
import { enterDemoAccount } from '../src/storage/account-data';

const noop = () => {};
const react = await import('react');
mock.module('react', () => ({
  ...react, useCallback: (fn: Function) => fn, useMemo: (fn: Function) => fn(),
  useRef: (current: unknown) => ({ current }), useSyncExternalStore: (_: unknown, read: Function) => read(),
  useState: (v: unknown) => [typeof v === 'function' ? v() : v, noop],
}));
mock.module('@react-navigation/native', () => ({ useFocusEffect: noop }));
const auth = { origin: 'https://example.test', username: 'one', state: 'connected', devAttach: false };
const job = { id: 'same-id', name: '朝の予定', profile: 'luna', enabled: true };
const target = toRoutine(job)!;
let fired = 0;
let finish!: () => void;
const waiting = new Promise<void>((resolve) => { finish = resolve; });
const client = {
  getSnapshot: () => auth,
  async requestJson(path: string) {
    if (path.includes('/trigger')) { fired++; await waiting; return job; }
    return [job];
  },
};
mock.module('../src/hermes/client-context', () => ({ useAuthState: () => auth, useHermesClient: () => client }));
const { useRoutines } = await import('../src/features/routines/use-routines');
const today = useRoutines();
const oldDetail = useRoutines('luna');
const run = oldDetail.runNow(target);
assert.ok(useRoutines('luna').isRunning(target));
assert.ok(!useRoutines().isRunning({ ...target, profile: 'other' }));
assert.ok(!useRoutines().isStopping(target));
await today.runNow(target); // even an already-rendered action cannot issue a second trigger
await Bun.sleep(0);
assert.equal(fired, 1);
auth.username = 'two';
assert.ok(!useRoutines('luna').isRunning(target));
auth.username = 'one';
finish();
await run;
assert.ok(!useRoutines('luna').isRunning(target));
const result = useRoutines().notice!;
assert.equal(result.jobId, job.id);
assert.equal(result.profile, 'luna');
assert.equal(useRoutines('luna').notice, result);
assert.ok(!useRoutines('other').notice);
auth.username = 'two';
assert.ok(!useRoutines().notice);
auth.username = 'one';
useRoutines().clearNotice();
assert.ok(!useRoutines('luna').notice);
const second = useRoutines().runNow(target);
const exitDemo = enterDemoAccount();
assert.ok(!useRoutines('luna').isRunning(target));
exitDemo();
await second;
assert.ok(!useRoutines().notice, 'old response cannot reappear in another account epoch');
console.log('routine cross-screen single flight and account isolation passed');
