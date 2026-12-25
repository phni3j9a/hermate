// bun poc/test-stream-batch.ts — Bot chat streaming delta batching (#252): 33–50 ms coalescing,
// immediate terminal/approval/tool frames, and ordered flush before completion/switch.
import assert from 'node:assert/strict';
import {
  STREAM_BATCH_MS, DeltaBatcher, applyStreamFrames,
  isStreamDelta, type StreamFrame,
} from '../src/features/bots/stream-batch';
import { completeTail, frameTail, type Tail } from '../src/features/bots/chat-tail';

assert.ok(STREAM_BATCH_MS >= 33 && STREAM_BATCH_MS <= 50, 'batch window is 33–50 ms');

for (const type of ['message.delta', 'reasoning.delta', 'thinking.delta']) assert.equal(isStreamDelta(type), true, type);
for (const type of ['message.start', 'message.interim', 'message.complete', 'status.update',
  'tool.generating', 'tool.start', 'tool.progress', 'tool.complete',
  'approval.request', 'clarify.request', 'approval.settled', 'clarify.settled', 'session.info']) {
  assert.equal(isStreamDelta(type), false, type);
}

// Fake timer harness: verifies one scheduled window, coalesced apply and clear/no apply.
interface FakeTimer { id: number; fn: () => void; ms: number }
let timers: FakeTimer[] = [];
let nextId = 1;
const fire = (id?: number) => {
  const timer = id === undefined ? timers.shift() : timers.find((t) => t.id === id);
  if (!timer) throw Error('no timer');
  timers = timers.filter((t) => t !== timer);
  timer.fn();
};
const schedule = (fn: () => void, ms: number) => { const id = nextId++; timers.push({ id, fn, ms }); return id; };
const cancel = (id: unknown) => { timers = timers.filter((t) => t.id !== id); };

const math = (text: string, offset = 0): StreamFrame => ({
  id: 'a1', type: 'message.delta', payload: { text, offset }, ts: 1,
});
const applied: StreamFrame[][] = [];
const batcher = new DeltaBatcher<StreamFrame>((items) => applied.push(items), STREAM_BATCH_MS, schedule, cancel);
batcher.push(math('Hel'));
batcher.push(math('lo ', 3));
batcher.push(math('world', 6));
assert.equal(timers.length, 1);
assert.equal(timers[0]!.ms, STREAM_BATCH_MS);
assert.equal(batcher.pendingCount, 3);
assert.equal(applied.length, 0);
fire();
assert.equal(timers.length, 0);
assert.equal(batcher.pendingCount, 0);
assert.equal(applied.length, 1);
assert.deepEqual(applied[0], [math('Hel'), math('lo ', 3), math('world', 6)]);

// flush() cancels the pending timer and applies immediately.
batcher.push(math('tail', 11));
assert.equal(timers.length, 1);
batcher.flush();
assert.equal(timers.length, 0);
assert.equal(applied.length, 2);
assert.deepEqual(applied[1], [math('tail', 11)]);
// empty flush is a no-op
batcher.flush();
assert.equal(applied.length, 2);

// clear() drops pending frames without applying (conversation switch / unmount).
batcher.push(math('stale', 15));
assert.equal(timers.length, 1);
batcher.clear();
assert.equal(timers.length, 0);
assert.equal(batcher.pendingCount, 0);
batcher.push(math('fresh', 0));
batcher.flush();
assert.deepEqual(applied.at(-1), [math('fresh', 0)]);

// Integration: queued deltas + immediate completion flush in order, keeping the full tail text.
{
  const start: StreamFrame = { id: 'a1', type: 'message.start', payload: { turn_id: 't1' }, ts: 1 };
  let tail: Tail[] = frameTail([], start.id, start.type, start.payload, start.ts);
  const queueApplied: StreamFrame[][] = [];
  const q = new DeltaBatcher<StreamFrame>((items) => queueApplied.push(items), STREAM_BATCH_MS, schedule, cancel);
  q.push(math('Hel'));
  q.push(math('lo ', 3));
  q.push(math('world', 6));
  // message.complete is immediate: flush pending deltas before completeTail.
  q.flush();
  tail = applyStreamFrames(tail, queueApplied.flat());
  const live = tail[0];
  assert.equal(live?.t, 'live');
  assert.equal(live.t === 'live' ? live.text : '', 'Hello world');
  tail = completeTail(tail, 'a1', {});
  const done = tail[0];
  assert.equal(done?.t === 'live' ? done.done : false, true);
  assert.equal(done?.t === 'live' ? done.text : '', 'Hello world', 'no tail text is dropped at completion');
}

// An error/approval/tool frame arriving after queued text flushes the pending text first.
{
  const queueApplied: StreamFrame[][] = [];
  const q = new DeltaBatcher<StreamFrame>((items) => queueApplied.push(items), STREAM_BATCH_MS, schedule, cancel);
  let tail: Tail[] = frameTail([], 'a1', 'message.start', { turn_id: 't1' }, 1);
  q.push(math('partial'));
  assert.equal(isStreamDelta('approval.request'), false);
  q.flush();
  tail = applyStreamFrames(tail, queueApplied.flat());
  tail = frameTail(tail, 'a1', 'tool.start', { tool_id: 'tool-1', name: 'terminal' }, 2);
  assert.equal(queueApplied.length, 1);
  const live = tail[0];
  assert.equal(live?.t === 'live' ? live.text : '', 'partial');
  assert.equal(live?.t === 'live' ? live.tools.length : 0, 1);

  // A switch clears pending frames of the old admission; the new admission starts clean.
  q.push({ ...math('old'), id: 'old' });
  q.clear();
  q.push({ ...math('new'), id: 'new' });
  q.flush();
  const freshStart = frameTail([], 'new', 'message.start', { turn_id: 't2' }, 1);
  const switched = applyStreamFrames(freshStart, queueApplied.at(-1)!);
  assert.equal(switched.length, 1);
  assert.equal(switched[0]?.t === 'live' ? switched[0].id : '', 'new');
  assert.equal(switched[0]?.t === 'live' ? switched[0].text : '', 'new');
}

console.log('test-stream-batch: coalescing window, immediate flush ordering and switch isolation passed');
