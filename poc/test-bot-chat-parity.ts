// #75 S-6 / S-7: Bot Chat parity with the normal chat, against a fake gateway. A lost prompt.submit answer stays
// uncertain and is never resent by itself; a reconnect matches it by pending[].input_id or asks prompt.receipt by
// admission; a manual retry replays the same submission id, text and staged attachment refs. Reasoning is folded
// only as delivered (reasoning.delta) or stored; usage / breakdown / compaction are routed to the Bot's profile and
// present the session's revision and generation.
import assert from 'node:assert/strict';
import * as A from '../src/features/chat/logic/api';
import * as C from '../src/features/chat/logic/context';
import * as S from '../src/features/chat/logic/submission';
import * as T from '../src/features/chat/logic/thread';
import { liveFrame, newLive, type Live } from '../src/features/bots/live-turn';
import { summarizeBotTools, toggleToolKeys } from '../src/features/bots/tool-summary';
import { buildChatItems } from '../src/hermes/bots/canonical-chat';
import type { TranscriptMessage } from '../src/hermes/vendor/gateway-contract.generated';

type Params = Record<string, unknown>;
const BOT = 'bot-a';

/** A gateway that admits each submission id once (an exact replay answers the same admission) and can lose answers. */
function fakeGateway() {
  const calls: { m: string; p: Params; timeoutMs?: number }[] = [];
  const http: string[] = [];
  const admissions = new Map<string, { admission_id: string; status: string; outcome: string | null; execution_generation: number; payload: Params }>();
  const g = {
    calls, http, admissions,
    /** the next prompt.submit is admitted, but its answer never arrives */
    loseNextAnswer: false,
    receiptFails: false,
    mutateError: null as null | Error,
    counters: { runtime_revision: 7, runtime_generation: 3 },
    runs: 0,
    t: null as unknown as A.ChatTransport,
  };
  const answer = async (m: string, p: Params = {}, timeoutMs?: number): Promise<unknown> => {
    calls.push({ m, p, timeoutMs });
    if (m === 'prompt.submit') {
      const id = String(p.submission_id);
      let row = admissions.get(id);
      if (!row) {
        row = { admission_id: 'ad-' + (admissions.size + 1), status: 'queued', outcome: null, execution_generation: 4, payload: p };
        admissions.set(id, row);
        g.runs++;
      } else assert.deepEqual({ ...p }, { ...row.payload }, 'a replay is byte-identical');
      if (g.loseNextAnswer) {
        g.loseNextAnswer = false;
        throw Error('WebSocket closed');
      }
      return { admission_id: row.admission_id, status: row.status, outcome: row.outcome, execution_generation: row.execution_generation };
    }
    if (m === 'prompt.receipt') {
      if (g.receiptFails) throw Error('not connected');
      const row = [...admissions.values()].find((r) => r.admission_id === p.admission_id);
      if (!row) throw Object.assign(Error('not_found'), { code: 4004 });
      return { admission_id: row.admission_id, status: row.status, outcome: row.outcome, execution_generation: row.execution_generation };
    }
    if (m === 'session.mutate') {
      if (g.mutateError) throw g.mutateError;
      return { status: 'ok', message_count: 4, summary: { headline: '12 件を要約しました', token_line: '48K → 9K' }, target_session_id: 's2' };
    }
    if (m === 'session.context_breakdown') return { categories: [{ id: 'conversation', tokens: 1200 }], context_max: 10000 };
    return {};
  };
  g.t = {
    readRpc: answer,
    writeRpc: answer,
    getSnapshot: () => ({ state: 'connected' }),
    async requestJson(path: string) {
      http.push(path);
      if (path.includes('mutation-snapshot')) return g.counters;
      throw Error('No HTTP session');
    },
    requestHttp: async () => { throw Error('No HTTP session'); },
  } as unknown as A.ChatTransport;
  return g;
}
const submits = (g: ReturnType<typeof fakeGateway>) => g.calls.filter((c) => c.m === 'prompt.submit').length;
const receipts = (g: ReturnType<typeof fakeGateway>) => g.calls.filter((c) => c.m === 'prompt.receipt');

// --- S-6: a lost first answer, then the reconnect's pending[] match ---
{
  const g = fakeGateway(), ledger: S.Ledger = new Map();
  let staged = 0;
  const stage = async (): Promise<S.SentPayload> => {
    staged++;
    return { text: 'ファイルを見て\n\n[file: /tmp/a.pdf]', attachments: [{ path: '/srv/uploads/a.pdf', mime: 'application/pdf' }] };
  };
  const payload = await S.payloadFor(ledger, 'sub-1', stage);
  g.loseNextAnswer = true;
  const first = await S.submitPayload(g.t, 's1', 'sub-1', payload, ledger, BOT);
  assert.equal(first.outcome, 'uncertain', 'a lost answer is uncertain');
  assert.equal(first.admission, undefined, 'and names no admission');
  assert.equal(g.calls[0].p.profile, BOT, 'routed to the Bot profile');
  assert.equal(g.calls[0].p.submission_id, 'sub-1');
  assert.equal(g.runs, 1, 'the server did admit it');
  // the reconnect's session.resume lists it as pending under its input_id
  const pending = [{ admission_id: 'ad-1', input_id: 'sub-1', status: 'started', outcome: null, execution_generation: 4, text: 'ファイルを見て' }];
  const c = await S.confirmSubmission(g.t, 's1', 'sub-1', ledger.get('sub-1')?.admission, pending, BOT);
  assert.equal(c.outcome, 'sent');
  assert.equal(c.admission, 'ad-1');
  assert.equal(c.generation, 4);
  assert.equal(submits(g), 1, 'confirming never submits again');
  assert.equal(receipts(g).length, 0, 'a pending row needs no receipt');
  assert.deepEqual(S.pendingFor(pending, 'other'), null);
  assert.equal(S.pendingFor([{ input_id: 'x', status: 'terminal', outcome: 'rejected' }], 'x')?.outcome, 'failed');
  // an admission whose run is unknown (its FIFO waits on it) stays uncertain, as its receipt would
  const held = S.pendingFor([{ input_id: 'x', admission_id: 'ad-x', status: 'unknown' }], 'x');
  assert.deepEqual([held?.outcome, held?.admission], ['uncertain', 'ad-x']);
  // not pending and no admission: unknown (a finished input leaves pending too), so it stays uncertain
  const unknown = await S.confirmSubmission(g.t, 's1', 'sub-1', undefined, [], BOT);
  assert.equal(unknown.outcome, 'uncertain');
  assert.equal(receipts(g).length, 0, 'no admission: nothing to ask prompt.receipt with');
  // --- the manual retry: the same id, text and staged attachment refs; nothing staged or uploaded again ---
  const again = await S.payloadFor(ledger, 'sub-1', stage);
  assert.equal(again, payload, 'the remembered payload is replayed');
  assert.equal(staged, 1, 'attachments are not staged again');
  const replay = await S.submitPayload(g.t, 's1', 'sub-1', again, ledger, BOT);
  assert.equal(replay.outcome, 'sent');
  assert.equal(replay.admission, 'ad-1', 'the server dedupes it to the first admission');
  assert.equal(g.runs, 1, 'no second run');
  const [a, b] = g.calls.filter((x) => x.m === 'prompt.submit').map((x) => x.p);
  assert.deepEqual(a, b, 'both submits carry the same id, text, attachments and profile');
  assert.equal(ledger.get('sub-1')?.admission, 'ad-1', 'the admission is remembered for prompt.receipt');
  // the server dedupes per session: a replay into another session (the canonical chat was recreated) is refused
  assert.equal(ledger.get('sub-1')?.session, 's1');
  assert(S.replayable(ledger, 'sub-1', 's1') && !S.replayable(ledger, 'sub-1', 's2') && S.replayable(ledger, 'new', 's2'));
  await assert.rejects(S.submitPayload(g.t, 's2', 'sub-1', again, ledger, BOT), /同じ送信としてはやり直せません/);
  assert.equal(submits(g), 2, 'nothing reached the other session');
}

// --- S-6: an admission known, asked with prompt.receipt(session_id, admission_id) ---
{
  const g = fakeGateway(), ledger: S.Ledger = new Map();
  const r = await S.submitPayload(g.t, 's1', 'sub-9', { text: 'hi', attachments: [] }, ledger, BOT);
  assert.equal(r.outcome, 'sent');
  assert.equal(r.admission, 'ad-1');
  assert.equal(r.generation, 4);
  const row = g.admissions.get('sub-9')!;
  const ask = () => S.confirmSubmission(g.t, 's1', 'sub-9', 'ad-1', [], BOT);
  row.status = 'terminal'; row.outcome = 'completed';
  assert.equal((await ask()).outcome, 'sent', 'a completed admission was delivered');
  const q = receipts(g).at(-1)!.p;
  assert.deepEqual({ session_id: q.session_id, admission_id: q.admission_id, profile: q.profile }, { session_id: 's1', admission_id: 'ad-1', profile: BOT });
  row.outcome = 'cancelled';
  assert.equal((await ask()).outcome, 'failed');
  row.status = 'started'; row.outcome = null;
  assert.equal((await ask()).outcome, 'sent');
  row.status = 'unknown';
  assert.equal((await ask()).outcome, 'uncertain', 'an admission whose run is unknown stays uncertain');
  g.receiptFails = true;
  const lost = await ask();
  assert.equal(lost.outcome, 'uncertain', 'an unreadable receipt is not a failure');
  assert.equal(lost.admission, 'ad-1');
  assert.equal(submits(g), 1, 'receipts never resubmit');
  // the normal chat's reducer takes a receipt for its uncertain row (useChatThread asks before the snapshot)
  let st = T.threadReducer(T.initialThread, { type: 'submitLocal', id: 'sub-9', text: 'hi' });
  st = T.threadReducer(st, { type: 'submitResult', id: 'sub-9', result: { status: 'unknown', admission_id: 'ad-1' } });
  assert.equal(st.items[0].type === 'user' && st.items[0].status, 'uncertain');
  st = T.threadReducer(st, { type: 'receipt', id: 'sub-9', result: { status: 'terminal', outcome: 'completed', admission_id: 'ad-1' } });
  assert.equal(st.items[0].type === 'user' && st.items[0].status, 'sent');
  assert(!st.running, 'a terminal receipt starts no wait');
  st = T.threadReducer(st, { type: 'snapshot', snapshot: { session_id: 's1', running: false } });
  assert.equal(st.items.length, 0, 'the resume drops the confirmed row: the transcript holds it');
}

// --- S-7: reasoning folded only as delivered, and as stored ---
{
  let l: Live = newLive('ad-1', 1);
  l = liveFrame(l, 'reasoning.delta', { text: 'half' }, 0);
  assert.equal(l.thinking, '', 'a turn joined midway shows no half reasoning');
  l = liveFrame(l, 'message.start', {}, 0);
  l = liveFrame(l, 'thinking.delta', { text: '(•‿•) pondering...' }, 0);
  assert.equal(l.thinking, '', 'the spinner line is not reasoning');
  l = liveFrame(l, 'reasoning.delta', { text: 'まず' }, 0);
  l = liveFrame(l, 'reasoning.delta', { text: '調べる' }, 0);
  assert.deepEqual([l.thinking, l.thinkingDone], ['まず調べる', false]);
  l = liveFrame(l, 'tool.start', { tool_id: 't1', name: 'terminal', args_text: 'ls' }, 5);
  assert(l.thinkingDone, 'a tool closes the fold');
  assert.equal(l.tools[0].startedAt, 5);
  l = liveFrame(l, 'reasoning.delta', { text: '次に' }, 0);
  assert.deepEqual([l.thinking, l.thinkingDone], ['まず調べる\n\n次に', false]);
  l = liveFrame(l, 'message.delta', { text: '答え' }, 0);
  assert.deepEqual([l.text, l.thinkingDone], ['答え', true]);
  l = liveFrame(l, 'tool.complete', { tool_id: 't1', result_text: 'ok' }, 9);
  assert(l.tools[0].done && l.tools[0].output === 'ok' && l.tools[0].endedAt === 9);
  assert.equal(liveFrame(l, 'tool.progress', {}, 0), l, 'a tool frame without its id changes nothing');
  l = liveFrame(l, 'message.complete', {}, 0);
  assert(l.done);
  // stored reasoning (session.transcript's assistant sidecar) folds under the stored turn
  const rows = [
    { row_id: 1, role: 'user', text: 'やって', timestamp: 100 },
    { row_id: 2, role: 'assistant', text: '', reasoning: '計画', tool_calls: [{ id: 'c', function: { name: 'terminal' } }], timestamp: 101 },
    { row_id: 3, role: 'tool', name: 'terminal', text: 'out', timestamp: 102 },
    { row_id: 4, role: 'assistant', text: 'できた', reasoning_content: '確認', timestamp: 103 },
    { row_id: 5, role: 'assistant', text: 'ok', timestamp: 104 },
  ] as unknown as TranscriptMessage[];
  const bot = buildChatItems(rows, new Date(104_000)).find((x) => x.kind === 'bot');
  assert(bot?.kind === 'bot');
  assert.equal(bot.thinking, '計画\n\n確認');
  assert.equal(bot.text, 'できた\n\nok');
  // a row of reasoning alone (the projection keeps no tool_calls) is not dropped
  const alone = buildChatItems([{ row_id: 1, role: 'assistant', text: '', reasoning: '考え中', timestamp: 100 }] as unknown as TranscriptMessage[], new Date(100_000));
  assert.deepEqual(alone.flatMap((x) => (x.kind === 'bot' ? [x.thinking] : [])), ['考え中']);
  // the normal chat's reducer agrees: the spinner line is not folded
  let st = T.threadReducer(T.initialThread, { type: 'snapshot', snapshot: { session_id: 's', running: true } });
  const ev = (type: string, payload: Params) => (st = T.threadReducer(st, { type: 'event', event: { type, session_id: 's', payload } as never }));
  ev('message.start', {}); ev('thinking.delta', { text: '(•‿•) pondering...' }); ev('message.delta', { text: 'x' });
  const turn = st.items.find((i) => i.type === 'assistant');
  assert(turn?.type === 'assistant' && turn.parts.every((p) => p.type !== 'thinking'));
}

// #115: single tools open directly, multiple tools fold even during execution.
{
  const a = { key: 'a', name: 'search', label: '検索', done: false };
  const b = { ...a, key: 'b', label: 'メールを確認' }, done = { ...a, done: true }, bad = { ...done, failed: true };
  assert.equal(summarizeBotTools([]), null);
  assert.equal(summarizeBotTools([a]), null);
  assert.deepEqual(summarizeBotTools([a, b]), { label: b.label, progress: '0/2 件完了', running: 2, failed: 0, total: 2 });
  assert.equal(summarizeBotTools([b, done])?.progress, '1/2 件完了');
  assert.deepEqual(summarizeBotTools([done, { ...b, done: true }]), { label: '2 件の操作', progress: '', running: 0, failed: 0, total: 2 });
  assert.equal(summarizeBotTools([bad, { ...b, done: true }])?.progress, '1 件失敗');
  assert.deepEqual(summarizeBotTools([bad, b]), { label: b.label, progress: '1/2 件完了 · 1 件失敗', running: 1, failed: 1, total: 2 });

  const page: TranscriptMessage[] = [
    { row_id: 1, role: 'assistant', tool_calls: [{ id: 'a', function: { name: 'terminal', arguments: '{"command":"ls"}' } },
      { id: 'b', function: { arguments: 'ignored' } }] },
    { row_id: 2, role: 'tool', tool_call_id: 'b', args: { query: 'x' }, content: 'ok', exit_code: 0 },
    { row_id: 3, role: 'tool', tool_call_id: 'a', text: '{"exit_code":3,"output":"empty"}' },
    { row_id: 4, role: 'tool', is_error: true }, { row_id: 5, role: 'tool', error: 'offline' },
    { row_id: 6, role: 'tool', status: 'timeout' }, { row_id: 7, role: 'tool', exit_code: 2 },
  ];
  const bot = buildChatItems(page, new Date()).find((x) => x.kind === 'bot');
  assert(bot?.kind === 'bot');
  assert.deepEqual(bot.tools.map((t) => t.failed), [false, true, true, true, true, true]);
  assert.deepEqual(bot.tools[0].args, { query: 'x' }); assert.equal(bot.tools[0].output, 'ok');
  assert.equal(bot.tools[1].args, '{"command":"ls"}'); assert.equal(bot.tools[1].name, 'terminal');
  assert.equal(bot.tools[1].output, page[2].text); assert.equal(bot.tools[1].exitCode, 3);
  assert.equal(bot.tools[3].output, 'offline');
  const live = liveFrame(newLive('l', 1), 'tool.complete', { tool_id: 't', name: 'terminal', result: { exit_code: 3 } }, 2);
  assert(live.tools[0].failed && live.tools[0].exitCode === 3);

  const closed = new Set(['old']);
  const open = toggleToolKeys(closed, [a.key, b.key]);
  assert.deepEqual(open, new Set(['old', 'a', 'b']));
  assert(bot.tools.some((tool) => open.has(tool.key)));
  assert.deepEqual(toggleToolKeys(open, bot.tools.map((tool) => tool.key)), closed);
  assert.deepEqual(closed, new Set(['old']));
}

// Projected tool rows have no row_id. Only the assistant anchors the turn, even across midnight.
{
  const now = new Date(2026, 5, 2), midnight = now.getTime() / 1000;
  const tool: TranscriptMessage = { role: 'tool', tool_call_id: 't', timestamp: midnight - 1 };
  const reply: TranscriptMessage = { role: 'assistant', row_id: 42, text: 'ok', timestamp: midnight };
  for (const timestamp of [midnight - 1, midnight]) {
    const turns = buildChatItems([{ ...tool, timestamp }, reply], now).filter((item) => item.kind === 'bot');
    assert.equal(turns.length, 1);
    assert.equal(turns[0].key, '42'); assert.equal(turns[0].ts, midnight);
    assert.equal(turns[0].text, 'ok'); assert.equal(turns[0].tools[0].key, 't');
  }
  const next = buildChatItems([tool, { role: 'user', text: 'next' }, reply], now);
  assert.deepEqual(next.filter((item) => item.kind === 'bot').map((item) => item.tools), [[]]);
}

// --- S-7: usage (ring, estimate, warning colour tier) and the breakdown, on the Bot's profile ---
{
  const u = C.eventUsage('session.usage', { usage: { context_used: 7600, context_max: 10000, context_source: 'estimate' } });
  assert(u);
  assert.equal(C.percentLabel(u), '~76%', 'an estimate is marked');
  assert.equal(C.contextTier(u.percent), 'warning');
  assert.equal(C.contextTier(95), 'critical');
  assert.equal(C.eventUsage('message.delta', {}), undefined, 'other frames leave the ring as it is');
  assert.equal(C.carriedUsage({}), undefined, 'an empty snapshot usage keeps the last reading');
  const g = fakeGateway();
  const bd = C.parseBreakdown(await A.contextBreakdown(g.t, 's1', BOT), u.max);
  assert.equal(bd?.categories[0].label, '会話');
  assert.equal(g.calls.at(-1)!.p.profile, BOT);
  await A.contextBreakdown(g.t, 's1');
  assert.equal(g.calls.at(-1)!.p.profile, A.chatProfile(), 'the normal chat keeps its own profile');
}

// --- S-7: compaction presents the session's revision and generation, never retried ---
{
  const g = fakeGateway();
  const r = await A.compressSession(g.t, 's1', '', { revision: 9, generation: 5 }, BOT);
  const m = g.calls.at(-1)!;
  assert.equal(m.m, 'session.mutate');
  assert.deepEqual([m.p.operation, m.p.expected_revision, m.p.expected_generation, m.p.profile, m.p.session_id], ['compress', 9, 5, BOT, 's1']);
  assert.deepEqual(m.p.payload, {});
  assert.equal(m.timeoutMs, 660_000, 'the summary may take minutes');
  assert.equal(g.http.length, 0, 'known fences need no read');
  assert.deepEqual(C.compactNote(r), { ok: true, text: '12 件を要約しました\n48K → 9K' });
  assert.deepEqual(C.compactNote({ status: 'noop' }), { ok: true, text: '圧縮するものはありませんでした' });
  assert.deepEqual(C.compactNote({ status: 'noop', summary: { aborted: true } }), { ok: false, text: '会話を圧縮できませんでした' });
  assert.deepEqual(C.compactNote({ status: 'ok', message_count: 3 }), { ok: true, text: '会話を圧縮しました（3 件のメッセージを保持）' });
  // unknown fences are read from the Bot's own mutation snapshot
  await A.compressSession(g.t, 's1', '', { revision: null, generation: null }, BOT);
  assert.equal(g.http.at(-1), '/api/sessions/s1/mutation-snapshot?profile=bot-a');
  assert.deepEqual([g.calls.at(-1)!.p.expected_revision, g.calls.at(-1)!.p.expected_generation], [7, 3]);
  // a newer generation than the one the screen saw: refused before anything is sent
  const before = g.calls.length;
  await assert.rejects(A.compressSession(g.t, 's1', '', { revision: null, generation: 2 }, BOT), /セッションが更新されました/);
  assert.equal(g.calls.length, before, 'no mutate for a stale generation');
  // a revision conflict is not retried: the paid summary already ran
  g.mutateError = Object.assign(Error('revision_conflict'), { data: { reason: 'revision_conflict' } });
  const mutates = () => g.calls.filter((c) => c.m === 'session.mutate').length;
  const n = mutates();
  await assert.rejects(A.compressSession(g.t, 's1', '', { revision: 9, generation: 5 }, BOT), /revision_conflict/);
  assert.equal(mutates(), n + 1);
}

console.log('bot chat parity (S-6 / S-7) tests passed');
