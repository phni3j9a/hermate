// bun poc/test-kanban-events.ts — framework-agnostic Kanban sync controller:
// initial cursor from GET /board, cursor advance (heartbeats included), debounced
// coalesced refresh with no overlap + stale-generation protection, exponential
// reconnect from the last cursor, target-scoped cursors, focus/AppState
// activation, polling fallbacks and timer cleanup. No React / network.
import assert from 'node:assert/strict';
import type { KanbanTimer } from '../src/hermes/kanban/kanban-api';
import {
  createKanbanEvents, kanbanEventTargetKey, parseKanbanEventFrame, type KanbanEventSocket,
  type KanbanEventsOptions, type KanbanEventTarget, type KanbanRefreshContext,
} from '../src/hermes/kanban/kanban-events';
import type { KanbanEvent } from '../src/hermes/kanban/types';

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const settle = () => Bun.sleep(0);

function manualClock() {
  let now = 1000;
  let seq = 0;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const timer: KanbanTimer = {
    set(fn, ms) { const id = ++seq; pending.set(id, { fn, ms }); return id; },
    clear(handle) { pending.delete(handle as number); },
  };
  const runWhere = (predicate: (ms: number, id: number) => boolean) => {
    for (const [id, entry] of pending) {
      if (!predicate(entry.ms, id)) continue;
      pending.delete(id);
      now += entry.ms;
      entry.fn();
      return true;
    }
    return false;
  };
  return {
    timer,
    pending,
    now: () => now,
    msList: () => [...pending.values()].map((entry) => entry.ms).sort((a, b) => a - b),
    count: (ms: number) => [...pending.values()].filter((entry) => entry.ms === ms).length,
    runMs: (ms: number) => runWhere((value) => value === ms),
    runFirst: () => {
      const first = pending.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      pending.delete(id);
      now += entry.ms;
      entry.fn();
      return true;
    },
  };
}

class FakeSocket implements KanbanEventSocket {
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data?: unknown }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: ((event?: unknown) => void) | null = null;
  closed = false;
  private isOpen = false;
  constructor(
    readonly url: string,
    readonly protocols: string[],
    /** Android: close() before onopen is a no-op. */
    private closeBeforeOpenNoop = false,
  ) {}
  open() { this.isOpen = true; this.onopen?.({}); }
  frame(frame: unknown) {
    this.onmessage?.({ data: typeof frame === 'string' ? frame : JSON.stringify(frame) });
  }
  fail() { this.onerror?.({}); this.onclose?.({}); }
  drop(code = 1006) { this.onclose?.({ code }); }
  close() {
    if (!this.isOpen && this.closeBeforeOpenNoop) return;
    this.closed = true;
  }
}

const errorWith = (status: number, message = `Gateway HTTP ${status}`) =>
  Object.assign(Error(message), { status });

let eventSeq = 0;
const evt = (id: number, kind: string): KanbanEvent => ({
  id, task_id: 't_1', kind, payload: null, created_at: eventSeq++, run_id: null,
});

interface HarnessOptions {
  target?: () => KanbanEventTarget;
  fetchLatestEventId?: KanbanEventsOptions['fetchLatestEventId'];
  mintTicket?: KanbanEventsOptions['mintTicket'];
  onChange?: KanbanEventsOptions['onChange'];
  createSocket?: KanbanEventsOptions['createSocket'];
  canUseSocket?: KanbanEventsOptions['canUseSocket'];
  clock?: ReturnType<typeof manualClock>;
  active?: boolean;
  extra?: Partial<KanbanEventsOptions>;
}

const defaultTarget = (over: Partial<KanbanEventTarget> = {}): KanbanEventTarget => ({
  origin: 'https://gw.example', account: 'https://gw.example\nuser', profile: 'default', board: 'library', ...over,
});

function harness(options: HarnessOptions = {}) {
  const clock = options.clock ?? manualClock();
  const sockets: FakeSocket[] = [];
  const calls: KanbanRefreshContext[] = [];
  const state = { fetchCalls: 0, mintCalls: 0, ticket: 0 };
  const target = options.target ?? (() => defaultTarget());
  const controller = createKanbanEvents({
    target,
    fetchLatestEventId: options.fetchLatestEventId ?? (async () => { state.fetchCalls++; return 10; }),
    mintTicket: options.mintTicket ?? (async () => { state.mintCalls++; state.ticket++; return `tk-${state.ticket}`; }),
    createSocket: Object.prototype.hasOwnProperty.call(options, 'createSocket')
      ? options.createSocket
      : (url, protocols) => {
        const socket = new FakeSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    canUseSocket: options.canUseSocket,
    onChange: options.onChange ?? ((context) => { calls.push(context); }),
    timer: clock.timer,
    now: clock.now,
    connectTimeoutMs: 0,
    ...options.extra,
  });
  return { controller, clock, sockets, calls, state };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------- cursor advance, heartbeat, debounce

{
  const clock = manualClock();
  const { controller, sockets, calls, state } = harness({
    clock,
    extra: { connectTimeoutMs: 15_000, refreshDebounceMs: 150 },
  });
  controller.setActive(true);
  assert.equal(controller.status(), 'connecting');
  await settle();
  assert.equal(calls.length, 1, 'activation triggers an immediate refresh after the initial cursor');
  assert.equal(calls[0]!.reason, 'activate');
  assert.deepEqual(calls[0]!.events, []);
  assert.equal(calls[0]!.isCurrent(), true);
  assert.equal(state.fetchCalls, 1, 'first connect reads GET /board latest_event_id');
  assert.equal(state.mintCalls, 1);
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0]!.url, 'wss://gw.example/api/plugins/kanban/events?board=library&since=10');
  assert.deepEqual(sockets[0]!.protocols, ['hermes-plugin-v1', 'hermes-plugin-ticket.tk-1']);
  assert.equal(clock.count(15_000), 1, 'connect timeout armed while dialing');
  sockets[0]!.open();
  assert.equal(controller.status(), 'live');
  assert.equal(clock.pending.size, 0, 'open clears the connect timeout');

  // Heartbeat-only frames advance the cursor without scheduling a refresh.
  sockets[0]!.frame({ events: [evt(11, 'heartbeat')], cursor: 11 });
  assert.equal(controller.cursor(), 11);
  assert.equal(clock.count(150), 0);
  assert.equal(calls.length, 1);

  // Malformed frames are ignored; the cursor does not regress.
  sockets[0]!.frame('not json');
  sockets[0]!.frame({ events: [], cursor: 9 });
  assert.equal(controller.cursor(), 11);

  // Non-heartbeat events debounce; several frames inside the window coalesce.
  sockets[0]!.frame({ events: [evt(12, 'commented')], cursor: 12 });
  assert.equal(controller.cursor(), 12);
  assert.equal(clock.count(150), 1);
  assert.equal(calls.length, 1);
  sockets[0]!.frame(JSON.stringify({ events: [evt(13, 'status')], cursor: 13 }));
  assert.equal(clock.count(150), 1, 'debounce timer is reset, not duplicated');
  clock.runMs(150);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.reason, 'events');
  assert.deepEqual(calls[1]!.events.map((event) => event.id), [12, 13]);
  assert.equal(calls[1]!.target.board, 'library');
  assert.equal(controller.status(), 'live');

  // Mixed heartbeat + real event: only the meaningful event reaches onChange.
  sockets[0]!.frame({ events: [evt(14, 'heartbeat'), evt(15, 'status')], cursor: 15 });
  clock.runMs(150);
  assert.deepEqual(calls[2]!.events.map((event) => event.id), [15]);

  // Empty batch with a higher cursor still advances (never replays).
  sockets[0]!.frame({ events: [], cursor: 20 });
  assert.equal(controller.cursor(), 20);
  assert.equal(clock.count(150), 0);
  assert.equal(calls.length, 3);

  // Frame without cursor falls back to the max event id; cursor 0 is a real cursor.
  sockets[0]!.frame({ events: [evt(21, 'heartbeat'), evt(22, 'edited')] });
  assert.equal(controller.cursor(), 22);
  clock.runMs(150);
  assert.equal(calls.length, 4);
  const snap = controller.snapshot();
  assert.equal(snap.status, 'live');
  assert.equal(snap.active, true);
  assert.equal(snap.cursor, 22);
  assert.notEqual(snap.lastFrameAt, null);
  assert.notEqual(snap.lastRefreshAt, null);

  controller.dispose();
  assert.equal(sockets[0]!.closed, true);
  assert.equal(clock.pending.size, 0, 'dispose clears all timers');
  assert.equal(controller.status(), 'idle');
}

// ---------------------------------------------------------------- initial cursor edge cases

{
  // A failed GET /board still opens the stream without `since` (Desktop parity).
  const { controller, sockets, calls } = harness({
    fetchLatestEventId: async () => { throw Error('offline'); },
    extra: { connectTimeoutMs: 0 },
  });
  controller.setActive(true);
  await settle();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0]!.url, 'wss://gw.example/api/plugins/kanban/events?board=library');
  const beforeOpen = calls.length;
  sockets[0]!.open();
  await settle();
  assert.equal(calls.length, beforeOpen + 1, 'cursor-less open refreshes to cover the gap before the tail');
  sockets[0]!.frame({ events: [evt(1, 'heartbeat')], cursor: 1 });
  assert.equal(controller.cursor(), 1);
  controller.dispose();

  // No selected board slug → no board query parameter.
  const noBoard = harness({
    target: () => defaultTarget({ board: '' }),
    fetchLatestEventId: async () => 0,
  });
  noBoard.controller.setActive(true);
  await settle();
  assert.equal(noBoard.sockets[0]!.url, 'wss://gw.example/api/plugins/kanban/events?since=0');
  noBoard.controller.dispose();
}

// ---------------------------------------------------------------- initial cursor precedes the activation refresh

{
  const clock = manualClock();
  const order: string[] = [];
  let releaseCursor!: (value: number) => void;
  const cursor = new Promise<number>((resolve) => { releaseCursor = resolve; });
  const { controller, sockets } = harness({
    clock,
    fetchLatestEventId: () => { order.push('cursor'); return cursor; },
    onChange: (ctx) => { order.push(`refresh:${ctx.reason}`); },
    extra: { connectTimeoutMs: 0 },
  });
  controller.setActive(true);
  await flush();
  assert.deepEqual(order, ['cursor'], 'activate refresh waits for the initial cursor');
  assert.equal(sockets.length, 0, 'socket dial waits for the initial cursor');
  releaseCursor(10);
  await settle();
  assert.deepEqual(order, ['cursor', 'refresh:activate']);
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0]!.url, 'wss://gw.example/api/plugins/kanban/events?board=library&since=10');
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

// ---------------------------------------------------------------- coalesced refresh, no overlap

{
  const clock = manualClock();
  const gates: { gate: ReturnType<typeof deferred>; ctx: KanbanRefreshContext }[] = [];
  let gateMode = false;
  const calls: KanbanRefreshContext[] = [];
  const { controller, sockets } = harness({
    clock,
    onChange: (ctx) => {
      calls.push(ctx);
      if (!gateMode) return;
      const gate = deferred();
      gates.push({ gate, ctx });
      return gate.promise;
    },
  });
  controller.setActive(true);
  await settle();
  sockets[0]!.open();
  gateMode = true;

  sockets[0]!.frame({ events: [evt(2, 'status')], cursor: 2 });
  clock.runMs(150);
  assert.equal(calls.length, 2);
  assert.equal(gates.length, 1);

  // Events arrive while the refresh is in flight: the timer fires, but no
  // overlapping refresh starts. Further events still coalesce.
  sockets[0]!.frame({ events: [evt(3, 'status')], cursor: 3 });
  clock.runMs(150);
  assert.equal(calls.length, 2, 'never overlaps an in-flight refresh');
  sockets[0]!.frame({ events: [evt(4, 'edited')], cursor: 4 });
  clock.runMs(150);
  assert.equal(calls.length, 2);
  assert.equal(clock.count(150), 0);

  // Completing the refresh starts ONE follow-up containing both coalesced events.
  gates[0]!.gate.resolve();
  await flush();
  assert.equal(calls.length, 3);
  assert.equal(calls[2]!.reason, 'events');
  assert.deepEqual(calls[2]!.events.map((event) => event.id), [3, 4]);
  assert.equal(gates.length, 2);

  // A rejected refresh is swallowed and future events still refresh.
  gates[1]!.gate.reject(Error('refresh failed'));
  await flush();
  assert.equal(controller.status(), 'live');
  sockets[0]!.frame({ events: [evt(5, 'status')], cursor: 5 });
  clock.runMs(150);
  assert.equal(calls.length, 4);
  gates[2]!.gate.resolve();
  await flush();
  assert.equal(clock.pending.size, 0);
  controller.dispose();
}

// ---------------------------------------------------------------- stale generation ignores old refresh results

{
  const clock = manualClock();
  const sockets: FakeSocket[] = [];
  const gates: { gate: ReturnType<typeof deferred>; ctx: KanbanRefreshContext }[] = [];
  let target = defaultTarget({ board: 'a' });
  const controller = createKanbanEvents({
    target: () => target,
    fetchLatestEventId: async () => 1,
    mintTicket: async () => 'tk',
    createSocket: (url, protocols) => { const socket = new FakeSocket(url, protocols); sockets.push(socket); return socket; },
    onChange: (ctx) => {
      const gate = deferred();
      gates.push({ gate, ctx });
      return gate.promise;
    },
    timer: clock.timer,
    now: clock.now,
    connectTimeoutMs: 0,
  });
  controller.setActive(true);
  await settle();
  assert.equal(gates.length, 1);
  assert.equal(gates[0]!.ctx.target.board, 'a');
  assert.equal(gates[0]!.ctx.isCurrent(), true);
  assert.equal(sockets.length, 1);
  sockets[0]!.open();

  // Target switch while A's activate refresh is still pending.
  target = defaultTarget({ board: 'b' });
  controller.syncTarget();
  assert.equal(sockets[0]!.closed, true, 'old socket closed on target switch');
  assert.equal(gates[0]!.ctx.isCurrent(), false, 'old generation context is stale');
  await settle();
  assert.equal(gates.length, 2, 'new target refreshes immediately after its cursor');
  assert.equal(gates[1]!.ctx.isCurrent(), true);
  assert.equal(gates[1]!.ctx.target.board, 'b');
  assert.equal(sockets.length, 2);
  sockets[1]!.open();

  // B event arrives while B's activate refresh is in flight: queued, not overlapped.
  sockets[1]!.frame({ events: [evt(2, 'status')], cursor: 2 });
  clock.runMs(150);
  assert.equal(gates.length, 2);

  // Resolving A's stale refresh must not finish B's in-flight refresh or start B's queue.
  gates[0]!.gate.resolve();
  await flush();
  assert.equal(gates.length, 2, 'stale refresh completion is ignored');
  // Resolving B's refresh starts the coalesced events refresh.
  gates[1]!.gate.resolve();
  await flush();
  assert.equal(gates.length, 3);
  assert.equal(gates[2]!.ctx.reason, 'events');
  assert.equal(gates[2]!.ctx.target.board, 'b');
  assert.deepEqual(gates[2]!.ctx.events.map((event) => event.id), [2]);
  gates[2]!.gate.resolve();
  await flush();
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

// ---------------------------------------------------------------- exponential backoff reconnect with last cursor

{
  const clock = manualClock();
  let fetchCalls = 0;
  const { controller, sockets, state } = harness({
    clock,
    fetchLatestEventId: async () => { fetchCalls++; return 10; },
    extra: { reconnectDelaysMs: [100, 200, 400], connectFailureThreshold: 5, connectTimeoutMs: 50 },
  });
  controller.setActive(true);
  await settle();
  assert.equal(sockets.length, 1);
  sockets[0]!.open();
  sockets[0]!.frame({ events: [evt(42, 'heartbeat')], cursor: 42 });
  assert.equal(controller.cursor(), 42);

  // Drop after a live connection: first backoff is 100 ms, reconnect uses cursor 42.
  sockets[0]!.drop();
  assert.equal(controller.status(), 'connecting');
  assert.deepEqual(clock.msList(), [100]);
  clock.runMs(100);
  await settle();
  assert.equal(sockets.length, 2);
  assert.equal(state.mintCalls, 2, 'a fresh single-use ticket is minted per dial');
  assert.equal(sockets[1]!.url, 'wss://gw.example/api/plugins/kanban/events?board=library&since=42');
  assert.deepEqual(sockets[1]!.protocols, ['hermes-plugin-v1', 'hermes-plugin-ticket.tk-2']);
  assert.deepEqual(clock.msList(), [50], 'only the dial connect timeout is armed');

  // Failure before open increments the deterministic backoff: 200 → 400 → 400 (cap).
  sockets[1]!.fail();
  assert.deepEqual(clock.msList(), [200]);
  clock.runMs(200);
  await settle();
  assert.equal(sockets.length, 3);
  assert.equal(sockets[2]!.url.endsWith('since=42'), true);
  sockets[2]!.fail();
  assert.deepEqual(clock.msList(), [400]);
  clock.runMs(400);
  await settle();
  assert.equal(sockets.length, 4);
  sockets[3]!.fail();
  assert.deepEqual(clock.msList(), [400], 'backoff is capped at the last delay');
  clock.runMs(400);
  await settle();
  assert.equal(sockets.length, 5);

  // A stable connection (first frame received) resets both the backoff index
  // and the failure counter.
  sockets[4]!.open();
  assert.equal(controller.status(), 'live');
  assert.equal(fetchCalls, 1, 'cursor fetch is only needed once');
  sockets[4]!.frame({ events: [], cursor: 42 });
  sockets[4]!.drop();
  assert.deepEqual(clock.msList(), [100], 'backoff resets after a stable connection');
  clock.runMs(100);
  await settle();
  assert.equal(sockets.length, 6);
  assert.equal(sockets[5]!.url.endsWith('since=42'), true);
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

{
  // Repeated connect failures (including connect timeout) fall back to polling.
  const clock = manualClock();
  const { controller, sockets } = harness({
    clock,
    extra: { reconnectDelaysMs: [100], connectFailureThreshold: 2, connectTimeoutMs: 50 },
  });
  controller.setActive(true);
  await settle();
  assert.equal(sockets.length, 1);
  // Timeout before open counts as failed connect #1 → retry after 100 ms.
  clock.runMs(50);
  assert.equal(sockets[0]!.closed, true);
  assert.deepEqual(clock.msList(), [100]);
  clock.runMs(100);
  await settle();
  assert.equal(sockets.length, 2);
  // Failed connect #2 reaches the threshold → polling; no reconnect timer.
  sockets[1]!.fail();
  assert.equal(controller.status(), 'polling');
  assert.deepEqual(clock.msList(), [30_000]);
  sockets[1]!.open();
  assert.equal(controller.status(), 'polling', 'late socket events after fallback are ignored');
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

// ---------------------------------------------------------------- discarded connecting sockets (Android late open)

{
  // Focus loss discards a still-connecting socket; Android ignores close() before
  // onopen, so the late open must close it and frames from it must be ignored.
  const clock = manualClock();
  let sock: FakeSocket | null = null;
  const { controller } = harness({
    clock,
    createSocket: (url, protocols) => { sock = new FakeSocket(url, protocols, true); return sock; },
    extra: { connectTimeoutMs: 0 },
  });
  controller.setActive(true);
  await settle();
  assert(sock);
  controller.setActive(false);
  assert.equal(sock!.closed, false, 'Android close() before open is a no-op');
  sock!.open();
  assert.equal(sock!.closed, true, 'late open of a discarded socket closes immediately');
  assert.equal(controller.status(), 'idle');
  sock!.frame({ events: [evt(31, 'status')], cursor: 31 });
  assert.equal(controller.cursor(), 10, 'frames from a discarded socket are ignored');
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

{
  // Connect timeout discards the connecting socket the same way.
  const clock = manualClock();
  const socks: FakeSocket[] = [];
  const { controller } = harness({
    clock,
    createSocket: (url, protocols) => { const s = new FakeSocket(url, protocols, true); socks.push(s); return s; },
    extra: { connectTimeoutMs: 50, reconnectDelaysMs: [100], connectFailureThreshold: 5 },
  });
  controller.setActive(true);
  await settle();
  assert.equal(socks.length, 1);
  clock.runMs(50);
  assert.equal(socks[0]!.closed, false, 'Android close() before open is a no-op');
  assert.deepEqual(clock.msList(), [100]);
  socks[0]!.open();
  assert.equal(socks[0]!.closed, true, 'late open after a connect timeout closes immediately');
  assert.equal(controller.status(), 'connecting');
  socks[0]!.frame({ events: [evt(32, 'status')], cursor: 32 });
  assert.equal(controller.cursor(), 10, 'frames from a timed-out socket are ignored');
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

{
  // Target switch also discards the old connecting socket and closes it on late open.
  const clock = manualClock();
  const socks: FakeSocket[] = [];
  let target = defaultTarget({ board: 'a' });
  const { controller } = harness({
    clock,
    target: () => target,
    createSocket: (url, protocols) => { const s = new FakeSocket(url, protocols, true); socks.push(s); return s; },
    extra: { connectTimeoutMs: 0 },
  });
  controller.setActive(true);
  await settle();
  assert.equal(socks.length, 1);
  target = defaultTarget({ board: 'b' });
  controller.syncTarget();
  assert.equal(socks[0]!.closed, false, 'Android close() before open is a no-op');
  socks[0]!.open();
  assert.equal(socks[0]!.closed, true, 'late open of old target socket closes immediately');
  await settle();
  assert.equal(socks.length, 2, 'new target still dials');
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

// ---------------------------------------------------------------- policy close & unstable connections fall back

{
  // 1008 (deleted/archived board or refused upgrade) after open falls back to polling.
  const clock = manualClock();
  const { controller, sockets } = harness({
    clock,
    extra: { reconnectDelaysMs: [100], connectFailureThreshold: 3, connectTimeoutMs: 0 },
  });
  controller.setActive(true);
  await settle();
  assert.equal(sockets.length, 1);
  sockets[0]!.open();
  assert.equal(controller.status(), 'live');
  sockets[0]!.drop(1008);
  assert.equal(controller.status(), 'polling', 'close 1008 falls back to polling');
  assert.deepEqual(clock.msList(), [30_000]);
  await settle();
  assert.equal(sockets.length, 1, '1008 does not start a reconnect loop');
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

{
  // Immediate open→close without a frame must not reset backoff/failure count.
  const clock = manualClock();
  const { controller, sockets } = harness({
    clock,
    extra: { reconnectDelaysMs: [100, 200], connectFailureThreshold: 2, connectTimeoutMs: 0 },
  });
  controller.setActive(true);
  await settle();
  sockets[0]!.open();
  sockets[0]!.drop();
  assert.equal(controller.status(), 'connecting');
  assert.deepEqual(clock.msList(), [100]);
  clock.runMs(100);
  await settle();
  assert.equal(sockets.length, 2);
  sockets[1]!.open();
  sockets[1]!.drop();
  assert.equal(controller.status(), 'polling', 'repeated unstable opens fall back to polling');
  assert.deepEqual(clock.msList(), [30_000]);
  await settle();
  assert.equal(sockets.length, 2);
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

// ---------------------------------------------------------------- target switch & per-target cursors

{
  const clock = manualClock();
  const sockets: FakeSocket[] = [];
  const fetched: string[] = [];
  const calls: KanbanRefreshContext[] = [];
  let tickets = 0;
  let target = defaultTarget();
  const controller = createKanbanEvents({
    target: () => target,
    fetchLatestEventId: async (t) => {
      fetched.push(`${t.origin}|${t.account}|${t.profile ?? ''}|${t.board}`);
      return t.board === 'library' ? 20 : 5;
    },
    mintTicket: async () => `tk-${++tickets}`,
    createSocket: (url, protocols) => { const socket = new FakeSocket(url, protocols); sockets.push(socket); return socket; },
    onChange: (ctx) => { calls.push(ctx); },
    timer: clock.timer,
    now: clock.now,
    connectTimeoutMs: 0,
  });
  controller.setActive(true);
  await settle();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0]!.url, 'wss://gw.example/api/plugins/kanban/events?board=library&since=20');
  sockets[0]!.open();
  sockets[0]!.frame({ events: [evt(21, 'heartbeat')], cursor: 21 });
  assert.equal(controller.cursor(), 21);
  assert.equal(controller.cursor(defaultTarget({ board: 'other' })), undefined);

  // Board switch: old socket closes, new target refreshes and opens with its own cursor.
  const libraryTarget = defaultTarget();
  target = defaultTarget({ board: 'other' });
  controller.syncTarget();
  assert.equal(sockets[0]!.closed, true);
  await settle();
  assert.equal(sockets.length, 2);
  assert.equal(calls.at(-1)!.reason, 'activate');
  assert.equal(calls.at(-1)!.target.board, 'other');
  assert.equal(sockets[1]!.url, 'wss://gw.example/api/plugins/kanban/events?board=other&since=5');
  assert.equal(controller.cursor(), 5);
  assert.equal(controller.cursor(libraryTarget), 21, 'old board cursor is preserved');
  sockets[1]!.open();

  // Switching back resumes from the stored cursor without another GET /board.
  target = libraryTarget;
  controller.syncTarget();
  assert.equal(sockets[1]!.closed, true);
  await settle();
  assert.equal(sockets.length, 3);
  assert.equal(sockets[2]!.url, 'wss://gw.example/api/plugins/kanban/events?board=library&since=21');
  assert.equal(fetched.length, 2);

  // Profile change has its own cursor bucket even on the same board/account/origin.
  target = defaultTarget({ profile: 'research-bot' });
  controller.syncTarget();
  assert.equal(sockets[2]!.closed, true);
  await settle();
  assert.equal(sockets.length, 4);
  assert.equal(fetched.length, 3);
  assert.equal(sockets[3]!.url, 'wss://gw.example/api/plugins/kanban/events?board=library&since=20');
  assert.equal(controller.cursor(defaultTarget()), 21);
  assert.equal(controller.cursor(defaultTarget({ profile: 'research-bot' })), 20);

  // Origin and account also scope cursors.
  const otherAccount = defaultTarget({ profile: 'research-bot', account: 'https://gw.example\nother' });
  target = otherAccount;
  controller.syncTarget();
  await settle();
  assert.equal(fetched.length, 4);
  assert.notEqual(kanbanEventTargetKey(defaultTarget()), kanbanEventTargetKey(otherAccount));
  assert.notEqual(
    kanbanEventTargetKey(defaultTarget({ origin: 'https://other.example' })),
    kanbanEventTargetKey(defaultTarget()),
  );
  controller.dispose();
  assert.equal(sockets.every((socket) => socket.closed), true);
  assert.equal(clock.pending.size, 0);
}

// ---------------------------------------------------------------- inactive / active (focus && AppState)

{
  const clock = manualClock();
  const { controller, sockets, calls, state } = harness({
    clock,
    extra: { connectTimeoutMs: 0 },
  });
  controller.setActive(true);
  await settle();
  assert.equal(calls.length, 1);
  sockets[0]!.open();
  sockets[0]!.frame({ events: [evt(17, 'heartbeat')], cursor: 17 });
  assert.equal(controller.cursor(), 17);

  // A pending debounce or reconnect must be cleared when the screen loses focus / app backgrounds.
  sockets[0]!.drop();
  assert.equal(clock.pending.size, 1);
  controller.setActive(false);
  assert.equal(controller.status(), 'idle');
  assert.equal(controller.isActive(), false);
  assert.equal(clock.pending.size, 0, 'inactive stops reconnect timers');
  assert.equal(sockets[0]!.closed, true);
  controller.refreshNow('manual');
  assert.equal(calls.length, 1, 'refreshNow is a no-op while inactive');

  // Becoming active: immediate refresh, then resubscribe with the stored cursor.
  controller.setActive(true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.reason, 'activate');
  await settle();
  assert.equal(sockets.length, 2);
  assert.equal(state.fetchCalls, 1, 'resumes from the stored cursor, no refetch');
  assert.equal(sockets[1]!.url, 'wss://gw.example/api/plugins/kanban/events?board=library&since=17');
  sockets[1]!.open();
  assert.equal(controller.status(), 'live');

  // Going inactive mid-refresh invalidates the result and clears the debounce timer.
  const gate = deferred();
  let release: (() => void) | null = null;
  const gatedHarness = harness({
    clock: manualClock(),
    onChange: (ctx) => {
      if (ctx.reason === 'events') { release = () => gate.resolve(); return gate.promise; }
    },
    extra: { connectTimeoutMs: 0 },
  });
  gatedHarness.controller.setActive(true);
  await settle();
  gatedHarness.sockets[0]!.open();
  gatedHarness.sockets[0]!.frame({ events: [evt(9, 'status')], cursor: 9 });
  assert.equal(gatedHarness.clock.count(150), 1);
  gatedHarness.controller.setActive(false);
  assert.equal(gatedHarness.clock.pending.size, 0, 'inactive clears the debounce timer');
  gatedHarness.controller.setActive(true);
  gatedHarness.clock.runMs(150); // old debounce was cleared; any queued event is gone
  assert.equal(release, null);
  gatedHarness.controller.dispose();
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

// ---------------------------------------------------------------- polling fallbacks

{
  // Demo mode / forced polling: no cursor fetch, no ticket, no socket; polls at Desktop's task-detail cadence.
  const clock = manualClock();
  const { controller, calls, state } = harness({
    clock,
    canUseSocket: () => false,
  });
  controller.setActive(true);
  assert.equal(controller.status(), 'polling');
  await settle();
  assert.equal(state.fetchCalls, 0);
  assert.equal(state.mintCalls, 0);
  assert.equal(calls.length, 1);
  assert.deepEqual(clock.msList(), [30_000]);
  assert(clock.runMs(30_000));
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.reason, 'poll');
  assert.equal(calls[1]!.target.board, 'library');
  assert.deepEqual(clock.msList(), [30_000], 'poll timer reschedules');
  assert.equal(controller.status(), 'polling');
  controller.setActive(false);
  assert.equal(controller.status(), 'idle');
  assert.equal(clock.pending.size, 0);
  controller.dispose();
}

{
  // Missing WebSocket (default factory unavailable) → polling without touching fetch/mint.
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  const clock = manualClock();
  try {
    Object.defineProperty(globalThis, 'WebSocket', { value: undefined, configurable: true, writable: true });
    const { controller, calls, state } = harness({
      clock,
      createSocket: undefined,
      extra: { connectTimeoutMs: 0 },
    });
    controller.setActive(true);
    assert.equal(controller.status(), 'polling');
    await settle();
    assert.equal(state.fetchCalls, 0);
    assert.equal(state.mintCalls, 0);
    assert.equal(calls.length, 1);
    assert.deepEqual(clock.msList(), [30_000]);
    controller.dispose();
    assert.equal(clock.pending.size, 0);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'WebSocket', saved);
    else delete (globalThis as { WebSocket?: unknown }).WebSocket;
  }
}

{
  // createSocket: null explicitly forces polling.
  const clock = manualClock();
  const { controller, state } = harness({ clock, createSocket: null });
  controller.setActive(true);
  assert.equal(controller.status(), 'polling');
  await settle();
  assert.equal(state.fetchCalls, 0);
  assert.equal(state.mintCalls, 0);
  controller.dispose();
}

{
  // Ticket refusals: 400/403/404/null all fall back to polling without reconnect churn.
  for (const [label, mint] of [
    ['404', async () => { throw errorWith(404, 'Not Found'); }],
    ['403', async () => { throw errorWith(403, 'Forbidden'); }],
    ['400', async () => { throw errorWith(400, 'Invalid plugin id'); }],
    ['guard', async () => { throw Error('Test authority required'); }],
    ['null', async () => null],
  ] as const) {
    const clock = manualClock();
    const { controller, sockets, calls } = harness({
      clock,
      mintTicket: mint,
    });
    controller.setActive(true);
    await settle();
    assert.equal(calls.length, 1);
    assert.equal(controller.status(), 'polling', label);
    assert.equal(sockets.length, 0, label);
    assert.deepEqual(clock.msList(), [30_000], label);
    assert.equal(clock.count(150), 0, label);
    controller.dispose();
    assert.equal(clock.pending.size, 0, label);
  }
}

{
  // Transient ticket errors (500/network) retry with backoff and count toward the failure threshold.
  const clock = manualClock();
  let attempts = 0;
  const { controller } = harness({
    clock,
    mintTicket: async () => { attempts++; throw errorWith(500, 'boom'); },
    extra: { reconnectDelaysMs: [100], connectFailureThreshold: 2, connectTimeoutMs: 0 },
  });
  controller.setActive(true);
  await settle();
  assert.equal(attempts, 1);
  assert.equal(controller.status(), 'connecting');
  assert.deepEqual(clock.msList(), [100]);
  clock.runMs(100);
  await settle();
  assert.equal(attempts, 2);
  assert.equal(controller.status(), 'polling');
  assert.deepEqual(clock.msList(), [30_000]);
  controller.dispose();
  assert.equal(clock.pending.size, 0);
}

// ---------------------------------------------------------------- timer cleanup & stop/dispose

{
  const clock = manualClock();
  const statusHistory: string[] = [];
  const { controller, sockets } = harness({
    clock,
    extra: {
      connectTimeoutMs: 50,
      onStatus: (status) => { statusHistory.push(status); },
      reconnectDelaysMs: [100],
    },
  });
  const unsubscribe = controller.subscribe((status) => statusHistory.push(`sub:${status}`));
  controller.setActive(true);
  await settle();
  assert.equal(sockets.length, 1);
  // Connect timeout + no other timers; stop clears it and closes the socket.
  assert.deepEqual(clock.msList(), [50]);
  controller.stop();
  assert.equal(controller.status(), 'idle');
  assert.equal(controller.isActive(), false);
  assert.equal(clock.pending.size, 0);
  assert.equal(sockets[0]!.closed, true);
  assert(statusHistory.includes('live') === false);
  assert(statusHistory.includes('sub:connecting'));
  assert(statusHistory.at(-1) === 'sub:idle' || statusHistory.at(-1) === 'idle');

  // Reusable after stop(); dispose() is permanent and clears listeners/cursors.
  controller.setActive(true);
  await settle();
  assert.equal(sockets.length, 2);
  sockets[1]!.open();
  sockets[1]!.frame({ events: [evt(3, 'heartbeat')], cursor: 3 });
  sockets[1]!.drop();
  assert.deepEqual(clock.msList(), [100]);
  controller.dispose();
  assert.equal(clock.pending.size, 0, 'dispose clears reconnect timers');
  assert.equal(sockets[1]!.closed, true);
  assert.equal(controller.cursor(), undefined);
  const before = statusHistory.length;
  controller.setActive(true);
  assert.equal(controller.status(), 'idle');
  assert.equal(sockets.length, 2, 'disposed controller never dials again');
  assert.equal(statusHistory.length, before, 'disposed controller emits no status/listener updates');
  unsubscribe();
}

// ---------------------------------------------------------------- frame parser

{
  assert.deepEqual(parseKanbanEventFrame('{"events":[],"cursor":4}'), { events: [], cursor: 4 });
  assert.deepEqual(parseKanbanEventFrame({ cursor: 0 }), { events: [], cursor: 0 });
  assert.equal(parseKanbanEventFrame('bad'), null);
  assert.equal(parseKanbanEventFrame(null), null);
  assert.equal(parseKanbanEventFrame([]), null);
  const frame = parseKanbanEventFrame({ events: [evt(1, 'status'), null, 'x'] });
  assert.equal(frame?.cursor, undefined);
  assert.equal(frame?.events.length, 1);
}

console.log('kanban events: cursor, debounce/overlap, stale generation, backoff, target scopes, activation, polling and cleanup OK');
