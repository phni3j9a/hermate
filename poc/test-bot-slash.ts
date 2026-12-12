// bun poc/test-bot-slash.ts — canonical Bot routing, guard and transcript settlement; no gateway.
import assert from 'node:assert/strict';
import * as A from '../src/features/chat/logic/api';
import { botCompletions, chatOnly, directiveStep, routeSlash } from '../src/features/chat/logic/slash';
import { settleTail, tailKey, type Mine, type Tail } from '../src/features/bots/chat-tail';
import { buildChatItems } from '../src/hermes/bots/canonical-chat';
import { HermesClient, TEST_PROFILE } from '../src/hermes/transport/client';

const profile = 'work-bot', session_id = 'canonical-1';
const calls: [string, string, Record<string, unknown>][] = [];
let refusal: unknown;
const t = {
  async writeRpc(method: string, params: Record<string, unknown>) {
    calls.push(['write', method, params]);
    if (method === 'slash.exec' && refusal) throw refusal;
    if (method === 'command.dispatch') return { type: 'skill', name: 'work', message: 'BODY', display: '/work x' };
    return { output: 'ok' };
  },
  async readRpc(method: string, params: Record<string, unknown>) {
    calls.push(['read', method, params]);
    return { pairs: [] };
  },
} as unknown as A.ChatTransport;
for (const p of [profile, undefined]) {
  calls.length = 0;
  const target = { profile: p ?? 'default', session_id };
  await A.commandsCatalog(t, session_id, p);
  await A.completeSlash(t, '/wo', session_id, p);
  refusal = null;
  assert.deepEqual(await A.runCommand(t, session_id, 'status', '', p), { type: 'exec', output: 'ok' });
  refusal = Object.assign(Error('use command.dispatch'), { code: 4018 });
  const skill = await A.runCommand(t, session_id, 'work', 'x', p);
  assert.deepEqual(directiveStep(skill, '/work x', 'x'), { kind: 'send', message: 'BODY', display: '/work x', notice: undefined });
  assert.deepEqual(calls, [
    ['read', 'commands.catalog', target],
    ['write', 'complete.slash', { ...target, text: '/wo' }],
    ['write', 'slash.exec', { ...target, command: 'status' }],
    ['write', 'slash.exec', { ...target, command: 'work x' }],
    ['write', 'command.dispatch', { ...target, name: 'work', arg: 'x' }],
  ]);
}
calls.length = 0;
refusal = Error('Request timed out');
await assert.rejects(A.runCommand(t, session_id, 'work', 'x', profile), /timed out/);
assert.deepEqual(calls, [['write', 'slash.exec', { profile, session_id, command: 'work x' }]]);

for (const line of ['/new', '/CLEAR', '/reset all']) assert(chatOnly(routeSlash(line)));
for (const line of ['/stop', '/model', '/compress', '/status', '/newer', 'hello']) assert(!chatOnly(routeSlash(line)));
const items = ['/new', 'new', '/reset ', 'CLEAR', '/newer', '/work'].map((text) => ({ text }));
assert.deepEqual(botCompletions(items, 1), items.slice(4));
assert.deepEqual(botCompletions(items), items.slice(4));
assert.deepEqual(botCompletions(items, 8), items); // arguments, not command names

// Model a connected test authority so a refusal can only be due to the target profile.
const guarded = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true });
Object.assign(guarded, { snap: { ...guarded.getSnapshot(), writable: true }, rpc: { request: async () => 'ok' } });
for (const method of ['complete.slash', 'slash.exec', 'command.dispatch']) {
  await assert.rejects(guarded.writeRpc(method, { profile, session_id }), /Test authority required/);
  await assert.rejects(guarded.readRpc(method, { profile, session_id }), /Use writeRpc/);
  assert.equal(await guarded.writeRpc(method, { profile: TEST_PROFILE, session_id }), 'ok');
}
assert.equal(await guarded.readRpc('commands.catalog', { profile, session_id }), 'ok');

const command: Tail = { t: 'command', item: { type: 'command', id: 'cmd:1', command: '/status', tone: 'pending', text: '…' } };
const mine: Mine = { t: 'mine', key: 's1', after: 5, text: '/work x', wire: 'BODY', done: false };
const page = [{ role: 'user', text: 'BODY', row_id: 6 }];
const anchored = [{ ...command, before: '6' }, { t: 'sent', key: '6', text: mine.text, wire: mine.wire }];
assert.deepEqual(settleTail([command, mine], page, new Set(), false), anchored);
assert.deepEqual(settleTail([command, mine], [{ ...page[0], text: mine.text, display_kind: 'skill_invocation' }], new Set(), true), anchored);
assert.deepEqual(settleTail([mine, command], page, new Set([tailKey(mine)]), false), [anchored[1], command]);
for (const x of [{ ...mine, held: true }, { ...mine, problem: 'uncertain' as const }, { ...mine, problem: 'failed' as const }, { ...mine, after: 6 }])
  assert.deepEqual(settleTail([command, x], page, new Set(), false), [command, x]);
assert.deepEqual(settleTail([mine], [{ ...page[0], text: mine.text }], new Set(), false), [mine]);
assert.deepEqual(settleTail([command, { ...mine, wire: undefined, text: 'BODY', done: true }], page, new Set(), true), [anchored[0]]);
// Two matching invocations before a refresh must not share the same stored row.
const repeated = settleTail([mine, command, { ...mine, key: 's2' }], [...page, { ...page[0], row_id: 8 }], new Set(), false);
assert.deepEqual(repeated, [anchored[1], { ...command, before: '8' }, { ...anchored[1], key: '8' }]);
assert.deepEqual(settleTail(repeated, page, new Set(), true), repeated);
// Before the second of two identical prompts is stored, it does not take the first one's row.
const second: Mine = { ...mine, key: 's2' };
const first = settleTail([mine, command, { ...second, held: true }], page, new Set(), false);
assert.deepEqual(first, [anchored[1], command, { ...second, held: true, after: 6 }]);
// ...nor in the next read, once it is admitted and stored (plain prompts, which leave no `sent` entry, too)
const later = [...page, { ...page[0], row_id: 8 }];
assert.deepEqual(settleTail(first.map((x) => x.t === 'mine' ? { ...x, held: false } : x), later, new Set(), false),
  [anchored[1], { ...command, before: '8' }, { ...anchored[1], key: '8' }]);
const plain = (x: Mine): Mine => ({ ...x, wire: undefined, text: 'BODY' });
const next = settleTail([plain(mine), command, { ...plain(second), held: true }], page, new Set(), false);
assert.deepEqual(next, [command, { ...plain(second), held: true, after: 6 }]);
assert.deepEqual(settleTail(next.map((x) => x.t === 'mine' ? { ...x, held: false } : x), later, new Set(), false), [{ ...command, before: '8' }]);
// A stored skill turn shown as its invocation is marked, so regenerate runs the command instead of sending it as is.
const stored = buildChatItems([{ role: 'user', text: '/work x', row_id: 9, display_kind: 'skill_invocation' }, { role: 'user', text: 'hi', row_id: 10 }] as never, new Date());
assert.deepEqual(stored.filter((r) => r.kind === 'user').map((r) => r.kind === 'user' && r.skill), [true, undefined]);
console.log('bot slash command tests passed');
