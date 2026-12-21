// bun poc/test-context-window.ts — the context window (#57): usage from every source (session.usage with its legacy
// top-level counters, message.complete, session.info, the resume snapshot) into ThreadState, the header's tiers and
// labels, and the session.context_breakdown sheet's parsing. Pure: a fake transport, never a real gateway.
import assert from 'node:assert/strict';
import * as C from '../src/features/chat/logic/context';
import { contextRequest, displayContext, type ContextReading } from '../src/features/chat/logic/contextRestore';
import * as A from '../src/features/chat/logic/api';
import * as T from '../src/features/chat/logic/thread';
import type { GatewayEvent } from '../src/hermes/vendor/gateway-events';

// --- a Usage object (tui_gateway/server.py::_get_usage) ---
const full = {
  model: 'm', input: 1200, output: 340, context_used: 84_000, context_max: 200_000, context_percent: 42,
  context_source: 'provider_usage', context_estimated: false, cache_hit_pct: 73.6, cost_usd: 0.0123,
};
assert.deepEqual(C.usageOf(full), {
  used: 84_000, max: 200_000, percent: 42, estimated: false, source: 'provider_usage',
  input: 1200, output: 340, cacheHitPct: 74, costUsd: 0.0123,
});
// no percent: computed and clamped as context_usage_fields does; the used figure never exceeds the window
assert.equal(C.usageOf({ context_used: 1, context_max: 3 })!.percent, 33);
assert.deepEqual(
  (({ used, percent }) => ({ used, percent }))(C.usageOf({ context_used: 250, context_max: 200 })!),
  { used: 200, percent: 100 },
);
assert.equal(C.usageOf({ context_used: 10, context_max: 100, context_percent: 140 })!.percent, 100);
// estimated: the flag, else any source but the provider's count
assert.equal(C.usageOf({ ...full, context_estimated: true })!.estimated, true);
assert.equal(C.usageOf({ context_used: 5, context_max: 10, context_source: 'rough_estimate' })!.estimated, true);
assert.equal(C.usageOf({ context_used: 5, context_max: 10 })!.estimated, false);
// nothing about the window (or a zero / negative / non-numeric figure) is no usage, never 0 %
for (const bad of [null, undefined, 'x', [], {}, { input: 5 }, { context_used: 0, context_max: 100 }, { context_used: 10, context_max: 0 },
  { context_used: 10 }, { context_used: -1, context_max: 10 }, { context_used: '10', context_max: 100 }, { context_used: NaN, context_max: 9 }])
  assert.equal(C.usageOf(bad), null, JSON.stringify(bad));
// absent counters stay absent
assert.deepEqual(
  (({ input, output, cacheHitPct, costUsd }) => ({ input, output, cacheHitPct, costUsd }))(C.usageOf({ context_used: 5, context_max: 10 })!),
  { input: null, output: null, cacheHitPct: null, costUsd: null },
);

// --- a session.usage frame: `usage` first, else the deprecated top-level counters ---
const legacy = { context_tokens: 50_000, context_length: 100_000, context_source: 'provider_usage', input_tokens: 900, output_tokens: 80,
  prompt_tokens: 1000, cache_read_tokens: 250 };
assert.deepEqual(C.usageFromFrame({ usage: full, ...legacy }), C.usageOf(full));
assert.deepEqual(C.usageFromFrame(legacy), {
  used: 50_000, max: 100_000, percent: 50, estimated: false, source: 'provider_usage', input: 900, output: 80, cacheHitPct: 25, costUsd: null,
});
// a nested view without the window still lends its counters to the legacy figures
assert.deepEqual(
  (({ used, input, costUsd }) => ({ used, input, costUsd }))(C.usageFromFrame({ usage: { input: 7, cost_usd: 1.5 }, ...legacy })!),
  { used: 50_000, input: 7, costUsd: 1.5 },
);
assert.equal(C.usageFromFrame({ ...legacy, context_source: 'estimate' })!.estimated, true);
// last_prompt_tokens (what tui_usage reads) first, else the anchored context_tokens; counters: first non-zero
assert.equal(C.usageFromFrame({ last_prompt_tokens: 4200, context_length: 10_000 })!.percent, 42);
assert.equal(C.usageFromFrame({ ...legacy, last_prompt_tokens: 60_000 })!.used, 60_000);
assert.equal(C.usageFromFrame({ ...legacy, last_prompt_tokens: 0 })!.used, 50_000);
assert.deepEqual(
  (({ input, output }) => ({ input, output }))(C.usageFromFrame({ ...legacy, input_tokens: 0, output_tokens: 0, completion_tokens: 0 })!),
  { input: 1000, output: 0 },
);
assert.equal(C.usageFromFrame({ context_tokens: 0, context_length: 100 }), null);
assert.equal(C.usageFromFrame({ usage: { input: 3 } }), null);
assert.equal(C.usageFromFrame(null), null);

// --- which events say something ---
assert.equal(C.eventUsage('message.delta', { usage: full }), undefined);
assert.equal(C.eventUsage('message.complete', { text: 'x' }), undefined);
assert.equal(C.eventUsage('message.complete', { usage: null }), undefined);
assert.equal(C.eventUsage('message.complete', { usage: {} }), undefined); // an empty usage says nothing
assert.equal(C.eventUsage('message.complete', { usage: { model: 'm', input: 3 } }), null); // a reading without the window
assert.deepEqual(C.eventUsage('session.info', { usage: full }), C.usageOf(full));
assert.equal(C.eventUsage('session.usage', {}), null); // a frame always answers

// --- tiers / labels / numbers ---
assert.deepEqual([0, 69, 70, 89, 90, 100].map(C.contextTier), ['normal', 'normal', 'warning', 'warning', 'critical', 'critical']);
assert.equal(C.percentLabel({ percent: 42, estimated: false }), '42%');
assert.equal(C.percentLabel({ percent: 42, estimated: true }), '~42%');
assert.deepEqual([0, 950, 1000, 1234, 9_995, 45_000, 128_000, 999_499, 999_500, 1_000_000, 1_048_576, 12_500_000].map(C.formatTokens),
  ['0', '950', '1K', '1.23K', '9.99K', '45K', '128K', '999K', '1M', '1M', '1.05M', '12.5M']);
assert.deepEqual([0, 0.004, 0.0123, 1.5].map(C.formatUsd), ['$0.00', '<$0.01', '$0.01', '$1.50']);

// --- ThreadState ---
const ev = (type: string, payload: unknown, seq?: number, session_id = 's1') =>
  ({ type: 'event', event: { type, session_id, payload, seq, execution_generation: 3 } as unknown as GatewayEvent, at: 1 }) as const;
let s = T.threadReducer(T.initialThread, { type: 'snapshot', snapshot: { session_id: 's1', last_sequence: 1, info: { usage: full } } });
assert.equal(s.usage?.percent, 42);
// a resume of the same session without usage keeps the reading; with a usage lacking the window it clears it
s = T.threadReducer(s, { type: 'snapshot', snapshot: { session_id: 's1', last_sequence: 1, info: { title: 't' } } });
assert.equal(s.usage?.percent, 42);
assert.equal(T.threadReducer(s, { type: 'snapshot', snapshot: { session_id: 's1', info: { usage: { model: 'm' } } } }).usage, null);
// another session's snapshot never carries the old reading
assert.equal(T.threadReducer(s, { type: 'snapshot', snapshot: { session_id: 's2' } }).usage, null);
assert.equal(T.threadReducer(s, { type: 'reset' }).usage, null);
// session.usage, then legacy-only, then a frame without the window (after a compaction): cleared
s = T.threadReducer(s, ev('session.usage', { usage: { ...full, context_used: 150_000, context_percent: 75 } }, 2));
assert.deepEqual([s.usage?.percent, s.lastSeq], [75, 2]);
s = T.threadReducer(s, ev('session.usage', legacy, 3));
assert.deepEqual([s.usage?.used, s.usage?.max], [50_000, 100_000]);
assert.equal(T.threadReducer(s, ev('session.usage', { usage: { model: 'm' }, context_tokens: 0 }, 4)).usage, null);
// Remote compaction invalidates a restored reading even when there is no live reading to clear.
const cold = { ...s, usage: null };
const clear = ev('session.usage', { prompt_cache_warm_until: 0 }, 4);
const cleared = T.threadReducer(cold, clear);
assert.equal(cleared.usage, null);
assert.equal(cleared.contextEpoch, cold.contextEpoch + 1);
assert.equal(T.threadReducer(cleared, clear), cleared);
assert.equal(T.threadReducer(cleared, ev('session.updated', { revision: 2 }, 5)).contextEpoch, cleared.contextEpoch);
// an old or another session's frame changes nothing
assert.equal(T.threadReducer(s, ev('session.usage', { usage: full }, 3)), s);
assert.equal(T.threadReducer(s, ev('session.usage', { usage: full }, 9, 'other')), s);
// session.info carries usage (and keeps it when it has none)
s = T.threadReducer(s, ev('session.info', { usage: { ...full, context_used: 190_000, context_percent: 95 } }, 5));
assert.equal(s.usage?.percent, 95);
s = T.threadReducer(s, ev('session.info', { title: 'x' }, 6));
assert.equal(s.usage?.percent, 95);
// message.complete: the turn settles and the usage updates
s = T.threadReducer(s, ev('message.delta', { text: 'hi' }, 7));
assert.equal(s.usage?.percent, 95);
s = T.threadReducer(s, ev('message.complete', { text: 'hi', status: 'complete', usage: { ...full, context_estimated: true } }, 8));
assert.deepEqual([s.running, s.usage?.percent, s.usage?.estimated], [false, 42, true]);
// a late (replayed) complete of a settled turn changes neither the turn nor a newer reading
s = T.threadReducer(s, ev('session.usage', { usage: { context_used: 10, context_max: 100 } }, 9));
const turns = s.items;
s = T.threadReducer(s, ev('message.complete', { text: 'late', usage: full }, 10));
assert.deepEqual([s.usage?.percent, s.items, s.lastSeq], [10, turns, 10]);
// the next turn's complete does update it; an empty usage keeps the reading
const turn = (g: number, payload: unknown, seq: number) =>
  ({ type: 'event', event: { type: 'message.complete', session_id: 's1', payload, seq, execution_generation: g } as unknown as GatewayEvent }) as const;
s = T.threadReducer(s, turn(4, { text: 'b', usage: { context_used: 30, context_max: 100 } }, 11));
assert.equal(s.usage?.percent, 30);
const failed = T.threadReducer(s, turn(5, { status: 'error', usage: {} }, 12));
assert.deepEqual([failed.usage?.percent, failed.items.at(-1)?.type === 'assistant' && failed.items.at(-1)?.status], [30, 'error']);

// --- session.context_breakdown ---
const raw = {
  categories: [
    { id: 'system_prompt', label: 'System prompt', color: 'var(--x)', tokens: 4000 },
    { id: 'tool_definitions', label: 'Tools', color: 'var(--x)', tokens: 12_000 },
    { id: 'conversation', label: 'Conversation', color: 'var(--x)', tokens: 20_000 },
    { id: 'memory', label: 'Memory', color: 'var(--x)', tokens: 0 },
    { id: 'custom_thing', label: 'Custom', color: 'var(--x)', tokens: 1000 },
    { id: '', tokens: 5 }, { id: 'bad', tokens: 'x' }, 'junk',
  ],
  context_max: 200_000, context_percent: 18, context_used: 36_000, estimated_total: 37_000, context_estimated: true,
  context_source: 'x', model: 'm',
  context_files: [{ label: 'AGENTS.md', path: '/a', chars: 400, est_tokens: 100, loaded: true, status: 'ok' },
    { label: 'b', path: '/b', chars: 0, est_tokens: 50, loaded: false, status: 'missing' }],
  prompt_cache: { guaranteed_until: null, estimated_until: 1_700_000_000, tier: null, confidence: 'assumed', reason: '' },
};
const b = C.parseBreakdown(raw)!;
assert.deepEqual(b.categories.map((c) => [c.id, c.label, c.tokens, c.percent]), [
  ['system_prompt', 'システムプロンプト', 4000, 2],
  ['tool_definitions', 'ツール定義', 12_000, 6],
  ['conversation', '会話', 20_000, 10],
  ['memory', 'メモリー', 0, 0],
  ['custom_thing', 'Custom', 1000, 0.5],
]);
assert.deepEqual([b.scale, b.estimatedTotal, b.files, b.cacheUntil], [200_000, 37_000, { count: 2, loaded: 1, tokens: 100 }, 1_700_000_000]);
// categories past the window scale the bar to their total; no window: the caller's
assert.equal(C.parseBreakdown({ categories: [{ id: 'conversation', tokens: 300 }], context_max: 200 })!.scale, 300);
assert.equal(C.parseBreakdown({ categories: [{ id: 'conversation', tokens: 50 }] }, 1000)!.categories[0].percent, 5);
assert.equal(C.parseBreakdown({ categories: [{ id: 'conversation', tokens: 50 }] })!.categories[0].percent, 100);
// nothing to show: no agent yet (empty / all zero), an odd answer
for (const bad of [null, {}, { categories: [] }, { categories: [{ id: 'conversation', tokens: 0 }] }, { categories: 'x' }])
  assert.equal(C.parseBreakdown(bad), null, JSON.stringify(bad));
assert.equal(C.parseBreakdown({ categories: [{ id: 'conversation', tokens: 9 }], prompt_cache: { guaranteed_until: 0 } })!.cacheUntil, null);

// --- the RPC: routed to the chat profile, through writeRpc (the test guard has no read suffix for it) ---
const calls: { via: string; m: string; p: T.Wire }[] = [];
const t = {
  async writeRpc(m: string, p: T.Wire) { calls.push({ via: 'write', m, p }); return raw; },
  async readRpc(m: string, p: T.Wire) { calls.push({ via: 'read', m, p }); return raw; },
} as unknown as A.ChatTransport;
assert.equal(await A.contextBreakdown(t, 's1'), raw);
assert.deepEqual(calls, [{ via: 'write', m: 'session.context_breakdown', p: { session_id: 's1', profile: A.chatProfile() } }]);
const old = { writeRpc: async () => { throw Object.assign(Error('Method not found'), { code: -32601 }); } } as unknown as A.ChatTransport;
await assert.rejects(A.contextBreakdown(old, 's1'), /Method not found/);

// --- idle restore: use the raw gauge even when no categories are available ---
const idle = { sessionId: 's1', profile: 'bot', connected: true, running: false, compacting: false };
for (const blocked of [{ sessionId: null }, { connected: false }, { running: true }, { compacting: true }, { liveMax: 100 }]) {
  assert.equal(contextRequest(t, { ...idle, ...blocked }), null);
}
const measured = { ...raw, categories: [], context_source: 'provider_usage', context_estimated: false, input_tokens: 900_000 };
const estimated = { ...raw, context_source: 'local_estimate' };
const transport = (response: unknown) => ({ async writeRpc(m: string, p: T.Wire) {
  calls.push({ via: 'write', m, p });
  return response;
} }) as unknown as A.ChatTransport;
const receive = (request: NonNullable<ReturnType<typeof contextRequest>>) => new Promise<ContextReading>(resolve => request(resolve));
calls.length = 0;
const restore = contextRequest(transport(measured), idle)!;
const stored = await receive(restore);
assert.equal(stored.breakdown, null);
assert.equal(stored.usage?.used, 36_000);
assert.equal(stored.usage?.estimated, false);
assert.equal(displayContext(null, stored), stored.usage);
const live = C.usageOf(full)!;
assert.equal(displayContext(live, stored), live);
assert.equal(await receive(restore), stored);
assert.deepEqual(calls, [{ via: 'write', m: 'session.context_breakdown', p: { session_id: 's1', profile: 'bot' } }]);
const estimate = await receive(contextRequest(transport(estimated), idle)!);
assert.equal(C.percentLabel(estimate.usage!), '~18%');
assert.deepEqual(estimate.breakdown, b);
for (const client of [old, transport({ ...measured, context_max: 0 }), transport({ context_max: 100, input_tokens: 99 })]) {
  const read = contextRequest(client, idle)!;
  const missing = await receive(read);
  assert.equal(displayContext(null, missing), null);
  assert.equal(await receive(read), missing); // No retry loop for unsupported/unknown results.
}
// Effect cleanup on a switch, disconnect, turn or compaction invalidates the pending response.
let finish!: (value: unknown) => void;
const delayed = new Promise(resolve => { finish = resolve; });
const published: ContextReading[] = [];
const cancel = contextRequest(transport(delayed), idle)!(value => published.push(value));
cancel();
published.push(await receive(contextRequest(transport(estimated), { ...idle, sessionId: 's2' })!));
finish(measured);
await new Promise(resolve => setTimeout(resolve, 0));
assert.deepEqual(published, [estimate]);

console.log('context window tests passed');
