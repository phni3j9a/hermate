import assert from 'node:assert/strict';
import { parseInline, parseMarkdown } from '../src/features/chat/logic/markdown';
import * as H from '../src/features/chat/logic/history';
import { argumentRows, choiceLabel, clarifyAnswer, errorDetail, friendlyError, terminalExitCode, toolOutputText } from '../src/features/chat/thread/format';
import * as T from '../src/features/chat/logic/thread';
import * as A from '../src/features/chat/logic/api';
import type { GatewayEvent } from '../src/hermes/vendor/gateway-events';

assert.deepEqual(choiceLabel('npm ci （推奨） '), { label: 'npm ci', recommended: true });
assert.deepEqual(choiceLabel('npm (Recommended)'), { label: 'npm', recommended: true });
assert.equal(choiceLabel('例 (Recommended) 以外').recommended, false);
assert.equal(clarifyAnswer(['A (Recommended)', 'B', 'C'], [2, 0], ' 他 '), 'A, C, 他');
assert.equal(clarifyAnswer([], [], ''), '');
assert.deepEqual(argumentRows('{"file_path":"README.md","limit":0,"options":["a"]}'), [
  { key: 'file_path', label: 'ファイル', value: 'README.md' },
  { key: 'limit', label: '件数', value: '0' },
  { key: 'options', label: 'options', value: '[\n  "a"\n]' },
]);
assert.equal(argumentRows({ content: 'x'.repeat(256) })[0].value, 'x'.repeat(200) + '…');
assert.equal(toolOutputText('terminal', JSON.stringify({ output: 'a\nb', exit_code: 1 })), 'a\nb');
assert.equal(toolOutputText('terminal', JSON.stringify({ output: '', exit_code: -1, error: 'Failed to execute command' })), 'Failed to execute command');
assert.equal(terminalExitCode('{"exit_code":2}'), 2);
assert.equal(terminalExitCode({ exit_code: 0 }), 0);
assert.equal(terminalExitCode('exit_code: 2'), null);
assert.equal(errorDetail('429 rate_limit_error provider: anthropic model: sonnet-5.5'),
  '429 rate_limit_error\nprovider: anthropic · model: sonnet-5.5');
assert.equal(errorDetail('problem\nmore information\nstack'), 'problem\nmore information');
assert.equal(errorDetail('Traceback...\nstack\nFinal error'), 'Final error');
for (const message of ['Error: WebSocket closed', 'WEBSOCKET CLOSED during handshake: code 1006', 'gateway not connected'])
  assert.equal(friendlyError(message), '接続していません');
for (const status of ['failed', 'uncertain', 'sent', 'sending'] as const) {
  for (const submissionId of ['local', undefined]) {
    const item: T.ThreadItem = { type: 'user', id: 'u', text: 'hello', status, submissionId };
    const next = T.threadReducer({ ...T.initialThread, items: [item] }, { type: 'discard', id: 'u' });
    assert.deepEqual(next.items, status === 'failed' && submissionId ? [] : [item]);
  }
}

const blocks = parseMarkdown(
  '# 見出し\n段落\n***\n> > 引用\n4. item\n   - 子\n5. next\n\n|a|b|c|\n|:---|:---:|---:|\n|*1*|2|3|\n```ts\nconst x=',
);
assert.deepEqual(
  blocks.map((b) => b.type),
  ['heading', 'paragraph', 'hr', 'blockquote', 'list', 'table', 'code'],
);
assert(blocks[4].type === 'list' && blocks[4].start === 4 && blocks[4].items[0][1].type === 'list');
assert(blocks[5].type === 'table' && blocks[5].rows[0][0][0].type === 'em');
assert.deepEqual(blocks[5].align, ['left', 'center', 'right']);
assert.deepEqual(blocks.at(-1), { type: 'code', lang: 'ts', open: true, text: 'const x=' });
assert.equal(parseMarkdown('```\nx\n```')[0].type, 'code');
for (const [text, type] of [
  ['**x**', 'strong'],
  ['__x__', 'strong'],
  ['*x*', 'em'],
  ['_x_', 'em'],
  ['a_b_c', 'text'],
  ['~~x~~', 'strike'],
  ['`*x*`', 'code'],
  ['[a](https://a.co)', 'link'],
  ['https://a.co', 'link'],
])
  assert.equal(parseInline(text)[0].type, type);
assert.deepEqual(parseInline('***x***'), [
  { type: 'strong', children: [{ type: 'em', children: [{ type: 'text', text: 'x' }] }] },
]);
assert.equal(parseInline('a  \nb')[1].type, 'break');
let seed = 1;
for (let i = 0; i < 500; i++) {
  let text = '';
  for (let j = 0; j < i % 150; j++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    text += ' \n#-[:/)>~`*_a　|0123'[seed % 20];
  }
  parseMarkdown(text);
}
parseMarkdown(' '.repeat(20000) + 'x');
parseInline('['.repeat(20000));
const now = new Date(2026, 5, 10, 12);
function row(id: string, days: number, pinned = false) {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return H.normalizeHttpSession({ id, title: id, last_active: +d, pinned });
}
const grouped = H.groupSessions(
  [
    row('y', 1),
    row('older', 10),
    row('p', 99, true),
    row('sun', 3),
    row('mon', 2),
    row('today', 0),
    row('newer', 0),
  ],
  now,
);
assert.deepEqual(
  grouped.map((s) => s.title),
  ['ピン留め', '今日', '昨日', '今週', '先週', 'それ以前'],
);
assert.deepEqual(
  grouped.map((s) => s.data[0].id),
  ['p', 'today', 'y', 'mon', 'sun', 'older'],
);
assert.deepEqual(H.highlight('xAaAA', 'aa'), [
  { text: 'x', hit: false },
  { text: 'Aa', hit: true },
  { text: 'AA', hit: true },
]);
assert.equal(H.snippetAround('1234567890', '56', 2), '…345678…');
assert.deepEqual(H.pushRecent(['x', 'Y'], ' y ', 2), ['y', 'x']);
assert.equal(H.normalizeLiveSession({ id: 'i', last_active: 1700000000, last_active_at: 1 }).lastActive, 1700000000000);
assert.equal(H.normalizeLiveSession({ started_at: 1, last_active_at: 1700000000 }).lastActive, 1700000000000);
let state = T.threadReducer(T.initialThread, { type: 'snapshot', snapshot: { session_id: 's' } });
let seq = 0;
function event(type: GatewayEvent['type'], payload: T.Wire = {}, extra: Partial<GatewayEvent> = {}) {
  state = T.threadReducer(state, {
    type: 'event',
    at: 123,
    event: { session_id: 's', seq: ++seq, type, payload, ...extra } as GatewayEvent,
  });
}
function turn() {
  const t = state.items.filter((i) => i.type === 'assistant').at(-1);
  assert(t);
  return t;
}
event('message.start');
assert(!T.canStop(state));
event('thinking.delta', { text: 'a' }, { execution_generation: 2 });
event('reasoning.delta', { text: 'b' });
assert(T.canStop(state));
event('message.delta', { text: 'hello' });
event('message.delta', { text: 'oops' }, { seq });
assert.equal(T.lastAssistantText(state), 'hello');
// S-7: only reasoning.delta is folded; thinking.delta is the spinner / wait line, not reasoning
assert.deepEqual(turn().parts[0], { type: 'thinking', text: 'b', done: true });
event('tool.start', { tool_id: 't', name: 'terminal', args: { cmd: 'x' } });
event('tool.progress', { tool_id: 't', message: 'progress' });
event('tool.complete', { tool_id: 't', result: { exit_code: 3 }, result_text: 'err' });
const tool = turn().parts.at(-1);
assert(tool?.type === 'tool' && tool.status === 'error' && tool.exitCode === 3 && tool.output === 'err' && tool.progress === 'progress');
event('message.complete', { status: 'complete', text: 'hello!' });
assert.equal(T.lastAssistantText(state), 'hello!');
assert(!T.canStop(state));
event('message.delta', { text: 'next' }, { execution_generation: 3 });
assert.equal(turn().generation, 3);
event('message.complete', { status: 'interrupted' });
assert.equal(turn().status, 'interrupted');
event('message.complete', { status: 'error', error: 'bad' }, { execution_generation: 4 });
assert.equal(turn().errorText, 'bad');
for (const type of ['approval', 'clarify'] as const) {
  for (const close of ['answered', 'closed', 'cancel', 'settled']) {
    event(`${type}.request`, { prompt_id: 'p', execution_generation: 2, choices: ['yes'], question: '?' });
    assert.equal(state.prompts.length, 1);
    if (close === 'answered' || close === 'closed')
      state = T.threadReducer(state, {
        type: close === 'answered' ? 'promptAnswered' : 'promptClosed',
        id: 'p',
        note: close === 'answered' ? '回答済み' : undefined,
      });
    else if (close === 'cancel')
      event(type === 'approval' ? 'approval.cancelled' : 'request.cancel', { request_ids: ['p'], id: 'p' });
    else event(`${type}.settled`, { prompt_id: 'p' });
    assert.equal(state.prompts.length, 0);
  }
}
state = T.threadReducer(state, {
  type: 'transcriptPage',
  page: {
    session_id: 's',
    next_cursor: 'c',
    reset: false,
    rows: [
      { row_kind: 'message', row_id: 1, role: 'user', text: 'first' },
      { row_kind: 'message', row_id: 2, role: 'tool', name: 'shell', args: { a: 1 }, context: 'foo' },
    ],
  },
});
assert.equal(state.items[0].id, 'row:1');
assert(state.items[1].type === 'assistant' && state.items[1].parts[0].type === 'tool');
assert(state.hasOlder);
for (const v of [{ truncated: true }, { snapshot_required: true }]) assert.equal(T.planCatchUp(v), 'resume');
assert.equal(T.planCatchUp({}), 'apply');
const writes: { m: string; p: T.Wire }[] = [],
  reads: string[] = [];
let conflicts = 1;
const t = {
  async writeRpc(m: string, p: T.Wire) {
    writes.push({ m, p });
    if (m === 'prompt.submit') throw Error('network timeout');
    if (m === 'session.mutate' && conflicts-- > 0) throw Error('revision_conflict');
    return { session_id: 's', revision: 2 };
  },
  async readRpc(m: string, p: T.Wire) {
    reads.push(m);
    assert.equal(p.profile, 'default');
    return {
      sessions: [
        { session_id: 's', title: 'Hello' },
        { session_id: 'a', archived: true },
      ],
    };
  },
  async requestJson(path: string) {
    if (path.includes('mutation-snapshot')) return { runtime_revision: 3, runtime_generation: 1 };
    throw Error('No HTTP session');
  },
} as unknown as A.ChatTransport;
await A.createChat(t, { model: 'm' });
assert(!('title' in writes[0].p));
assert.equal(writes[0].p.source, 'gui');
// a lost answer is 'uncertain' and is not resent automatically
const lost = await A.submitPrompt(t, 's', 'test', 'sub');
assert.equal(lost.outcome, 'uncertain');
assert.equal(writes.filter((x) => x.m === 'prompt.submit').length, 1);
assert.equal(writes.find((x) => x.m === 'prompt.submit')!.p.profile, 'default');
// an explicit retry of that row reuses its submission id (the server dedupes the exact replay)
{
  let st = T.threadReducer(T.initialThread, { type: 'submitLocal', id: 'sub', text: 'test' });
  st = T.threadReducer(st, { type: 'submitResult', id: 'sub', result: lost.result });
  assert.equal(st.items[0].type === 'user' && st.items[0].status, 'uncertain');
  st = T.threadReducer(st, { type: 'submitLocal', id: 'sub', text: 'test', submissionId: 'sub' });
  assert.equal(st.items.length, 1);
  assert.equal(st.items[0].type === 'user' && st.items[0].status, 'sending');
  // a failed row retried under a new id stays one row
  st = T.threadReducer(st, { type: 'submitResult', id: 'sub', result: { status: 'terminal', outcome: 'rejected' } });
  st = T.threadReducer(st, { type: 'submitLocal', id: 'sub', text: 'test', submissionId: 'sub2' });
  st = T.threadReducer(st, { type: 'submitResult', id: 'sub2', result: { status: 'queued', admission_id: 'ad' } });
  assert.equal(st.items.length, 1);
  assert.equal(st.items[0].type === 'user' && st.items[0].status, 'sent');
}
assert.equal(T.receiptOutcome({ status: 'unknown' }), 'uncertain');
assert.equal(T.receiptOutcome({ status: 'terminal', outcome: 'failed' }), 'failed');
await A.renameSession(t, 's', 'new', { revision: 2 });
assert.deepEqual(
  writes.filter((x) => x.m === 'session.mutate').map((x) => x.p.expected_revision),
  [2, 3],
);
conflicts = 2;
await assert.rejects(A.renameSession(t, 's', 'other', { revision: 2 }));
assert.equal(writes.filter((x) => x.m === 'session.mutate').length, 4);
// #70: dev attach has only the live picker, which may not report archive status at all.
assert.deepEqual((await A.listSessions(t, { archived: true })).rows.map(r => r.id), ['a']);
{
  const sessions: T.Wire[] = [{ id: 'missing' }, { id: 'unknown', archived: null }];
  const attach = { ...t, readRpc: async () => ({ sessions }) } as unknown as A.ChatTransport;
  assert.deepEqual((await A.listSessions(attach)).rows.map(r => r.id), ['missing', 'unknown']);
  await assert.rejects(A.listSessions(attach, { archived: true }), /アーカイブ/);
  sessions.push({ id: 'normal', archived: false });
  assert.deepEqual((await A.listSessions(attach)).rows.map(r => r.id), ['normal']);
  await assert.rejects(A.listSessions(attach, { archived: true }), /アーカイブ/);
  sessions.splice(0, 2);
  assert.deepEqual((await A.listSessions(attach, { archived: true })).rows, []);
}
// Ordinary history, archive and the settings count all exclude cron before pagination.
{
  const paths: string[] = [];
  const http = { ...t, async requestJson(path: string) {
    paths.push(path);
    return { sessions: [] };
  } } as unknown as A.ChatTransport;
  await A.listSessions(http);
  await A.listSessions(http, { archived: true });
  for (const [path, archived, limit] of [[paths[0], 'exclude', '50'], [paths[1], 'only', '50'], [A.sessionsPath(true, 1), 'only', '1']]) {
    const url = new URL(path, 'https://example.org');
    assert.equal(url.pathname, '/api/sessions');
    assert.deepEqual(Object.fromEntries(url.searchParams), { limit, offset: '0', archived, order: 'recent', exclude_sources: 'cron', profile: 'default' });
  }
}
assert.equal((await A.searchSessions(t, 'HEL'))[0].id, 's');
await A.deleteSession(t, 's');
assert.equal(writes.at(-1)?.p.expected_generation, 1);
await A.setPinned(t, 's', true, { revision: 1 });
await A.setArchived(t, 's', false, { revision: 1 });
await A.respondApproval(t, 's', 1, 'p', 'deny');
await A.respondClarify(t, 's', 1, 'p', '回答');
assert.deepEqual(writes.at(-1)?.p, {
  session_id: 's',
  execution_generation: 1,
  prompt_id: 'p',
  answer: '回答',
  profile: 'default',
});
await assert.rejects(A.setBotModel(t, 'default', null, null));
assert(writes.every((x) => x.p.profile === 'default'));
const before = state;
event('message.delta', { text: '別セッション' }, { session_id: 'other' });
assert.equal(state, before);
state = T.threadReducer(state, { type: 'submitLocal', id: 'local', text: '次' });
assert(T.isBusy(state));
state = T.threadReducer(state, {
  type: 'submitResult',
  id: 'local',
  result: { status: 'queued', admission_id: 'mine', execution_generation: null },
});
assert.equal(state.ownAdmission, 'mine');
assert(!T.canStop(state));
event('session.info', {
  pending: [{ input_id: 'other', text: '共有', admission_id: 'theirs' }],
  running: true,
  execution_generation: 9,
  revision: 10,
});
assert(state.items.some((i) => i.type === 'user' && i.text === '共有'));
assert(T.canStop(state));

// #55: a finished chat never shows running because of `is_active`; the live owner's `running` decides
assert.equal(H.normalizeHttpSession({ id: 'x', is_active: true }).running, false);
assert.equal(H.normalizeHttpSession({ id: 'x', execution_state: 'running' }).running, true);
{
  let liveFails = false;
  const http = {
    async requestJson() {
      return { sessions: [{ id: 'done', is_active: true }, { id: 'busy', is_active: true }, { id: 'old' }] };
    },
    async readRpc(m: string, p: T.Wire) {
      assert.equal(m, 'session.list');
      assert.equal(p.scope, 'live');
      if (liveFails) throw Error('unknown method');
      return { sessions: [{ session_id: 'busy', id: 'busy', running: true }, { session_id: 'done', id: 'done', running: false }] };
    },
  } as unknown as A.ChatTransport;
  const running = async () => Object.fromEntries((await A.listSessions(http)).rows.map((r) => [r.id, r.running]));
  assert.deepEqual(await running(), { done: false, busy: true, old: false });
  liveFails = true;
  assert.deepEqual(await running(), { done: false, busy: false, old: false });
}
// #55: frames, receipts and infos that arrive after message.complete cannot reopen the turn
{
  let st = T.threadReducer(T.initialThread, { type: 'snapshot', snapshot: { session_id: 's' } });
  let n = 0;
  const ev = (type: GatewayEvent['type'], payload: T.Wire = {}, extra: Partial<GatewayEvent> = {}) =>
    (st = T.threadReducer(st, { type: 'event', at: 1, event: { session_id: 's', seq: ++n, type, payload, ...extra } as GatewayEvent }));
  const turn1 = { admission_id: 'ad1', execution_generation: 5 };
  st = T.threadReducer(st, { type: 'submitLocal', id: 'u1', text: 'q' });
  ev('message.start', {}, turn1);
  ev('tool.start', { tool_id: 'tl', name: 'terminal' }, turn1);
  ev('message.delta', { text: 'a' }, turn1);
  assert(st.running);
  ev('message.complete', { status: 'complete', text: 'a' }, turn1);
  assert(!st.running);
  const done = st.items.filter((i) => i.type === 'assistant');
  assert.equal(done.length, 1);
  // the tool whose tool.complete never came stops spinning with its turn
  assert(done[0].type === 'assistant' && done[0].parts.every((x) => x.type !== 'tool' || x.status === 'done'));
  // late frames of that turn (higher seq) are dropped: no second bubble, no running
  ev('message.delta', { text: 'late' }, turn1);
  ev('tool.progress', { tool_id: 'tl', message: '99%' }, turn1);
  ev('reasoning.delta', { text: 'hmm' }, { execution_generation: 5 });
  ev('message.complete', { status: 'complete', text: 'a' }, turn1);
  assert(!st.running);
  assert.deepEqual(st.items.filter((i) => i.type === 'assistant'), done);
  // its prompt.submit receipt arriving after the complete does not start waiting again …
  st = T.threadReducer(st, { type: 'submitResult', id: 'u1', result: { status: 'started', ...turn1 } });
  assert(!st.running);
  assert.equal(st.items[0].type === 'user' && st.items[0].status, 'sent');
  // … not even after a resume rebuilt the items without admission ids
  st = T.threadReducer(st, { type: 'snapshot', snapshot: { session_id: 's', running: false, last_sequence: n } });
  st = T.threadReducer(st, { type: 'submitResult', id: 'u1', result: { status: 'started', ...turn1 } });
  assert(!st.running);
  // a stale session.info (no seq, or about the completed generation) cannot set running
  ev('session.info', { running: true }, { seq: undefined });
  assert(!st.running);
  ev('session.info', { running: true, execution_generation: 5 });
  assert(!st.running);
  // a new turn still runs: a sequenced info for a new generation, then its frames
  ev('session.info', { running: true, execution_generation: 6 });
  assert(st.running);
  ev('message.delta', { text: 'b' }, { admission_id: 'ad2', execution_generation: 6 });
  assert(st.running && T.lastAssistantText(st) === 'b');
  ev('message.complete', { status: 'interrupted' }, { admission_id: 'ad2', execution_generation: 6 });
  assert(!st.running);
  ev('session.info', { running: false });
  assert(!st.running);
  // a different session's snapshot starts with nothing settled
  st = T.threadReducer(st, { type: 'snapshot', snapshot: { session_id: 'other' } });
  assert.deepEqual(st.settled, []);
}
console.log('Chat logic: Markdown, history, thread, prompts, replay, RPC fences and guarded submission passed');
