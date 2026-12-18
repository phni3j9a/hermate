// bun poc/test-bot-slash.ts — canonical Bot routing, guard and transcript settlement; no gateway.
import assert from 'node:assert/strict';
import * as A from '../src/features/chat/logic/api';
import { botBlocked, botCompletions, botSlashNeed, chatOnly, directiveStep, routeSlash } from '../src/features/chat/logic/slash';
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
// Bot chats allow /new (a new side chat) but keep /clear and /reset blocked.
assert(!botBlocked(routeSlash('/new')));
for (const line of ['/clear', '/CLEAR', '/reset', '/reset all']) assert(botBlocked(routeSlash(line)));
for (const line of ['/new', '/stop', '/model', '/compress', '/status', '/newer', 'hello']) assert(!botBlocked(routeSlash(line)));
assert(!botBlocked(null));
// Bot Chat's slash routing: /new starts a side-chat draft, /clear and /reset stay blocked, /model and /stop
// work without a session, while /compact and server commands need one.
assert.equal(botSlashNeed(null), null);
assert.equal(botSlashNeed(routeSlash('hello')), null);
assert.equal(botSlashNeed(routeSlash('/new')), 'new');
assert.equal(botSlashNeed(routeSlash('/NEW')), 'new');
for (const line of ['/clear', '/reset', '/reset all']) assert.equal(botSlashNeed(routeSlash(line)), 'blocked');
assert.equal(botSlashNeed(routeSlash('/model')), 'model');
assert.equal(botSlashNeed(routeSlash('/model --runtime codex')), 'session');
assert.equal(botSlashNeed(routeSlash('/stop')), 'stop');
assert.equal(botSlashNeed(routeSlash('/compact')), 'session');
assert.equal(botSlashNeed(routeSlash('/status')), 'session');
const items = ['/new', 'new', '/reset ', 'CLEAR', '/newer', '/work'].map((text) => ({ text }));
const allowed = items.filter((i) => i.text !== '/reset ' && i.text !== 'CLEAR');
assert.deepEqual(botCompletions(items, 1), allowed);
assert.deepEqual(botCompletions(items), allowed);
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
const plain = (x: Mine): Mine => ({ ...x, wire: undefined, text: 'BODY' });
assert.deepEqual(settleTail([command, { ...plain(mine), done: true }], page, new Set(), true), [anchored[0], { t: 'sent', key: '6', text: 'BODY' }]);
// Two matching invocations before a refresh must not share the same stored row.
const repeated = settleTail([mine, command, { ...mine, key: 's2' }], [...page, { ...page[0], row_id: 8 }], new Set(), false);
assert.deepEqual(repeated, [anchored[1], { ...command, before: '8' }, { ...anchored[1], key: '8' }]);
assert.deepEqual(settleTail(repeated, page, new Set(), true), repeated);
// A row settled in one read stays taken in the next (plain prompts too): a later identical prompt waits for its own.
const later = [...page, { ...page[0], row_id: 8 }];
const admitted = (list: Tail[]) => list.map((x) => (x.t === 'mine' ? { ...x, held: false, problem: undefined } : x));
for (const m of [mine, plain(mine)]) {
  const second: Mine = { ...m, key: 's2', held: true };
  const first = settleTail([m, command, second], page, new Set(), false);
  const sent = (key: string) => ({ t: 'sent', key, text: m.text, ...(m.wire != null && { wire: m.wire }) });
  assert.deepEqual(first, [sent('6'), command, second]);
  assert.deepEqual(settleTail(admitted(first), later, new Set(), false), [sent('6'), { ...command, before: '8' }, sent('8')]);
}
// Uncertain replays may be stored out of order: B (row 6) is confirmed after A, replayed later, took row 8.
const a: Mine = { ...plain(mine), key: 'a', text: 'a', problem: 'uncertain' }, b: Mine = { ...mine, key: 'b', problem: 'uncertain' };
const replayed = settleTail(admitted([a, command]).concat(b), [...page, { role: 'user', text: 'a', row_id: 8 }], new Set(), false);
assert.deepEqual(replayed, [{ t: 'sent', key: '8', text: 'a' }, command, b]);
assert.deepEqual(settleTail(admitted(replayed), [...page, { role: 'user', text: 'a', row_id: 8 }], new Set(), false),
  [{ t: 'sent', key: '8', text: 'a' }, { ...command, before: '6' }, { t: 'sent', key: '6', text: mine.text, wire: mine.wire }]);
// A stored skill turn shown as its invocation is marked, so regenerate runs the command instead of sending it as is.
const stored = buildChatItems([{ role: 'user', text: '/work x', row_id: 9, display_kind: 'skill_invocation' }, { role: 'user', text: 'hi', row_id: 10 }] as never, new Date());
assert.deepEqual(stored.filter((r) => r.kind === 'user').map((r) => r.kind === 'user' && r.skill), [true, undefined]);
console.log('bot slash command tests passed');
