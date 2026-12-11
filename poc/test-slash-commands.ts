// bun poc/test-slash-commands.ts — slash command parsing, routing, answers, completion, the RPCs and their test guard,
// and the thread's command rows. Pure: a fake transport, never a real gateway.
import assert from 'node:assert/strict';
import * as S from '../src/features/chat/logic/slash';
import * as A from '../src/features/chat/logic/api';
import * as T from '../src/features/chat/logic/thread';
import { buildRows } from '../src/features/chat/thread/rows';
import { HermesClient } from '../src/hermes/transport/client';

// --- parsing / routing ---
assert(S.looksLikeSlashCommand('/help'));
assert(S.looksLikeSlashCommand('/title 新しい名前'));
assert(!S.looksLikeSlashCommand('/usr/local は？'));
assert(!S.looksLikeSlashCommand('run /clean'));
assert(!S.looksLikeSlashCommand(' /help'));
assert.deepEqual(S.parseSlashCommand('/Goal  line one\n  line two \n'), { name: 'goal', arg: 'line one\n  line two' });
assert.deepEqual(S.parseSlashCommand('/'), { name: '', arg: '' });
assert.equal(S.routeSlash('/'), null);
assert.equal(S.routeSlash('hello /x'), null);
assert.deepEqual(S.routeSlash('/clear'), { kind: 'native', action: 'new', name: 'clear', arg: '' });
assert.deepEqual(S.routeSlash('/RESET'), { kind: 'native', action: 'new', name: 'reset', arg: '' });
assert.deepEqual(S.routeSlash('/stop'), { kind: 'native', action: 'stop', name: 'stop', arg: '' });
assert.deepEqual(S.routeSlash('/compress 設計の話'), { kind: 'native', action: 'compact', name: 'compress', arg: '設計の話' });
assert.deepEqual(S.routeSlash('/model sonnet'), { kind: 'native', action: 'model', name: 'model', arg: 'sonnet' });
assert.deepEqual(S.routeSlash('/model --runtime codex'), { kind: 'server', name: 'model', arg: '--runtime codex' });
assert.deepEqual(S.routeSlash('/status'), { kind: 'server', name: 'status', arg: '' });

// --- answers ---
assert.deepEqual(S.parseDirective({ output: 'ok', warning: 'careful' }), { type: 'exec', output: 'careful\nok' });
assert.deepEqual(S.parseDirective({ type: 'plugin' }), { type: 'plugin', output: '' });
assert.deepEqual(S.parseDirective({ type: 'alias', target: 'status' }), { type: 'alias', target: 'status' });
assert.equal(S.parseDirective({ type: 'alias' }), null);
assert.equal(S.parseDirective({ type: 'send' }), null);
assert.equal(S.parseDirective({ type: 'nope' }), null);
assert.equal(S.parseDirective([]), null);
const line = '/work fix the leak';
assert.deepEqual(S.directiveStep({ type: 'exec', output: '  \n' }, line, ''), { kind: 'show', text: '（出力はありません）', tone: 'ok' });
assert.deepEqual(S.directiveStep({ type: 'alias', target: '/status' }, '/st x', 'x'), { kind: 'alias', line: '/status x' });
assert.deepEqual(S.directiveStep(S.parseDirective({ type: 'prefill', message: 'draft', notice: 'n' })!, line, ''),
  { kind: 'prefill', text: 'draft', notice: 'n' });
// a skill sends its body and shows the invocation; a send shows its notice
assert.deepEqual(S.directiveStep(S.parseDirective({ type: 'skill', name: 'work', message: 'BODY' })!, line, 'fix the leak'),
  { kind: 'send', display: line, message: 'BODY', notice: undefined });
assert.deepEqual(S.directiveStep(S.parseDirective({ type: 'send', message: 'PLAN', display: '/plan x', notice: 'n' })!, '/plan x', 'x'),
  { kind: 'send', display: '/plan x', message: 'PLAN', notice: 'n' });
assert.equal(S.directiveStep(S.parseDirective({ type: 'skill', name: 'work' })!, line, '').kind, 'show');
const refusal = Object.assign(Error('unsupported_command'), { code: 4001, data: { reason: 'unsupported_command', detail: 'Run it in a terminal.' } });
assert.equal(S.slashErrorText(refusal), 'このコマンドはアプリからは実行できません\nRun it in a terminal.');
assert.equal(S.slashErrorText(Error('Test authority required')), 'テスト用のプロファイル以外には書き込めません');
assert.equal(S.slashErrorText(Error('unknown command: foo')), 'unknown command: foo');

// --- completion ---
assert.equal(S.completionQuery('/mo'), '/mo');
assert.equal(S.completionQuery('/model so'), '/model so');
assert.equal(S.completionQuery('hi'), null);
assert.equal(S.completionQuery('/a\nb'), null);
assert.equal(S.completionQuery('//x'), null);
assert.equal(S.applyCompletion('/mo', { text: '/model' }, 1), '/model ');
assert.equal(S.applyCompletion('/mo', { text: 'model' }), '/model ');
assert.equal(S.applyCompletion('/personality alic', { text: 'alice' }, 13), '/personality alice');
assert.deepEqual(
  S.catalogCompletions({ pairs: [['/help', 'ヘルプ'], ['/history', '履歴'], ['status', '状態'], ['/help', 'dup']] }, '/h').map((i) => i.text),
  ['/help', '/history'],
);
assert.deepEqual(S.catalogCompletions({ pairs: [['/help', 'x']] }, '/help me'), []);

// --- /model <name> ---
const options = {
  provider: 'anthropic',
  providers: [
    { slug: 'openrouter', name: 'OpenRouter', models: ['anthropic/claude-sonnet-4.5', 'openai/gpt-5'] },
    { slug: 'anthropic', name: 'Anthropic', models: ['claude-sonnet-4.5', 'claude-opus-4.1'], unavailable_models: ['claude-opus-4.1'] },
    { slug: 'locked', name: 'Locked', models: ['gpt-6'], authenticated: false },
  ],
};
assert.deepEqual(S.findModel(options, 'Claude-Sonnet-4.5'), { model: 'claude-sonnet-4.5', provider: 'anthropic' });
assert.deepEqual(S.findModel(options, 'claude-sonnet-4.5', 'openrouter'), { model: 'anthropic/claude-sonnet-4.5', provider: 'openrouter' });
assert.deepEqual(S.findModel(options, 'gpt-5'), { model: 'openai/gpt-5', provider: 'openrouter' });
assert.equal(S.findModel(options, 'claude-opus-4.1'), null);
assert.equal(S.findModel(options, 'gpt-6'), null);
assert.equal(S.findModel(options, ' '), null);

// --- RPCs: every one routed to the chat profile; the writes through writeRpc ---
const calls: { via: string; m: string; p: T.Wire; timeout?: number }[] = [];
let execError: unknown = null,
  dispatchError: unknown = null;
const t = {
  async writeRpc(m: string, p: T.Wire, timeout?: number) {
    calls.push({ via: 'write', m, p, timeout });
    if (m === 'slash.exec' && execError) throw execError;
    if (m === 'command.dispatch') {
      if (dispatchError) throw dispatchError;
      return { type: 'skill', name: 'work', message: 'BODY' };
    }
    return m === 'slash.exec' ? { output: 'ok' } : { items: [] };
  },
  async readRpc(m: string, p: T.Wire) {
    calls.push({ via: 'read', m, p });
    return { pairs: [] };
  },
} as unknown as A.ChatTransport;
await A.completeSlash(t, '/mo', 's1');
await A.completeSlash(t, '/mo');
await A.commandsCatalog(t);
// /compact is a fenced session.mutate (the shared gateway has no session.compress), given minutes to answer
await A.compressSession(t, 's1', '', { revision: 3, generation: 7 });
await A.compressSession(t, 's1', 'API', { revision: 3, generation: 7 });
assert.deepEqual(calls.map(({ via, m, p, timeout }) => [via, m, { ...p, ...(p.request_id ? { request_id: 'r' } : {}) }, timeout]), [
  ['write', 'complete.slash', { text: '/mo', session_id: 's1', profile: 'default' }, undefined],
  ['write', 'complete.slash', { text: '/mo', profile: 'default' }, undefined],
  ['read', 'commands.catalog', { profile: 'default' }, undefined],
  ['write', 'session.mutate', { session_id: 's1', request_id: 'r', expected_revision: 3, expected_generation: 7, operation: 'compress', payload: {}, profile: 'default' }, 660_000],
  ['write', 'session.mutate', { session_id: 's1', request_id: 'r', expected_revision: 3, expected_generation: 7, operation: 'compress', payload: { focus: 'API' }, profile: 'default' }, 660_000],
]);
calls.length = 0;
assert.deepEqual(await A.runCommand(t, 's1', 'status', ''), { type: 'exec', output: 'ok' });
assert.deepEqual(await A.runCommand(t, 's1', 'title', 'new name'), { type: 'exec', output: 'ok' });
assert.deepEqual(calls.map((c) => c.p), [
  { session_id: 's1', command: 'status', profile: 'default' },
  { session_id: 's1', command: 'title new name', profile: 'default' },
]);
// slash.exec refused (an older worker's skill): command.dispatch answers
calls.length = 0;
execError = Object.assign(Error('skill command: use command.dispatch for /work'), { code: 4018 });
assert.deepEqual(await A.runCommand(t, 's1', 'work', 'fix'), { type: 'skill', name: 'work', message: 'BODY', display: undefined });
assert.deepEqual(calls.map((c) => c.m), ['slash.exec', 'command.dispatch']);
assert.deepEqual(calls[1].p, { session_id: 's1', name: 'work', arg: 'fix', profile: 'default' });
// both fail: dispatch's "not a … command" keeps the first error; any other dispatch error is its own
dispatchError = Error('not a quick/plugin/skill command: nope');
await assert.rejects(A.runCommand(t, 's1', 'nope', ''), /skill/);
dispatchError = Error('dispatch broke');
await assert.rejects(A.runCommand(t, 's1', 'nope', ''), /dispatch broke/);
// a timeout (or any refusal) is never sent again through command.dispatch: the first may still be running
calls.length = 0;
execError = Error('Request timed out after 120s');
await assert.rejects(A.runCommand(t, 's1', 'review', ''), /timed out/);
execError = Object.assign(Error('unsupported_command'), { code: 4001, data: { reason: 'unsupported_command' } });
await assert.rejects(A.runCommand(t, 's1', 'undo', ''), /unsupported_command/);
execError = Object.assign(Error('quick command failed with exit code 1'), { code: 4018 }); // it ran
await assert.rejects(A.runCommand(t, 's1', 'deploy', ''), /exit code 1/);
assert.deepEqual(calls.map((c) => c.m), ['slash.exec', 'slash.exec', 'slash.exec']);
dispatchError = null;
execError = Object.assign(Error('Method not found'), { code: -32601 });
assert.equal((await A.runCommand(t, 's1', 'work', '')).type, 'skill');
execError = dispatchError = null;
const bad = { ...t, writeRpc: async () => ({ type: 'weird' }) } as unknown as A.ChatTransport;
await assert.rejects(A.runCommand(bad, 's1', 'x', ''), /読み取れません/);

// a compress that lost the revision race is not run (and paid for) again
let mutates = 0;
const racing = { writeRpc: async () => { mutates++; throw Error('revision_conflict'); } } as unknown as A.ChatTransport;
await assert.rejects(A.compressSession(racing, 's1', '', { revision: 1, generation: 1 }), /revision_conflict/);
assert.equal(mutates, 1);
assert.equal(S.slashErrorText(Error('revision_conflict')), 'ほかの端末で会話が更新されました。もう一度試してください');

// the test guard: these methods have no read-only suffix, so only writeRpc (to the test profile) may send them
const guarded = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true });
for (const m of ['complete.slash', 'slash.exec', 'command.dispatch', 'session.compress'])
  await assert.rejects(guarded.readRpc(m, { profile: 'hermate-test' }), /Use writeRpc/);
await assert.rejects(guarded.readRpc('commands.catalog', { profile: 'default' }), /Not connected/); // passes the guard
await assert.rejects(guarded.writeRpc('slash.exec', { profile: 'default', session_id: 's', command: 'title x' }), /Test authority/);

// --- thread: command rows ---
let s = T.threadReducer(T.initialThread, { type: 'command', id: 'c1', command: '/status', text: '実行しています…', tone: 'pending' });
s = T.threadReducer(s, { type: 'command', id: 'c1', command: '/status', text: 'all good', tone: 'ok' });
assert.deepEqual(s.items, [{ type: 'command', id: 'c1', command: '/status', text: 'all good', tone: 'ok' }]);
assert.deepEqual(buildRows(s.items, new Map()).map((r) => r.kind), ['command']);
assert.deepEqual(T.threadReducer(s, { type: 'discard', id: 'c1' }).items, []);
// a fresh chat's command row stays when its session is created (it is still last)
s = T.threadReducer(s, { type: 'snapshot', snapshot: { session_id: 's1', messages: [] } });
assert.deepEqual(s.items.map((i) => i.id), ['c1']);
// a resync keeps only command rows no server row came after
s = {
  ...s,
  items: [
    { type: 'command', id: 'old', command: '/help', text: 'x', tone: 'ok' },
    { type: 'user', id: 'row:1', text: 'hi', status: 'sent' },
    { type: 'command', id: 'new', command: '/usage', text: 'y', tone: 'ok' },
    { type: 'user', id: 'u2', submissionId: 'u2', text: 'next', status: 'sending' },
  ],
};
const snap = T.threadReducer(s, {
  type: 'snapshot',
  snapshot: { session_id: 's1', messages: [{ role: 'user', text: 'hi', row_id: 1 } as never] },
});
assert.deepEqual(snap.items.map((i) => i.id), ['row:1', 'new', 'u2']);
const page = T.threadReducer(snap, {
  type: 'transcriptPage',
  replace: true,
  page: { rows: [{ role: 'user', text: 'hi', row_id: 1 }, { role: 'assistant', text: 'hello', row_id: 2 }] as never, next_cursor: null } as never,
});
assert.deepEqual(page.items.map((i) => i.id), ['row:1', 'row:2', 'new', 'u2']);
// a stored skill turn is marked (regenerate runs it again instead of sending `/work …`)
const skillRow = T.threadReducer(T.initialThread, {
  type: 'snapshot',
  snapshot: { session_id: 's9', messages: [{ role: 'user', text: '/work fix', display_kind: 'skill_invocation', row_id: 5 }, { role: 'user', text: '/x', row_id: 6 }] as never },
}).items;
assert.deepEqual(skillRow.map((i) => i.type === 'user' && !!i.skill), [true, false]);
// another session's snapshot keeps none
assert.deepEqual(T.threadReducer(snap, { type: 'snapshot', snapshot: { session_id: 'other', messages: [] } }).items, []);

console.log('slash command tests passed');
