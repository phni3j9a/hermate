// bun poc/test-bot-tool-thinking.ts — #168: showToolCalls / showThinking for individual Agent chats.
import assert from 'node:assert/strict';
import {
  buildChatItems, classifyRow, DISPLAY_OFF, mergeTranscriptPage, rowReasoning, toolResult,
  type ChatDisplayOptions, type ChatItem, type ToolItem,
} from '../src/hermes/bots/canonical-chat';
import type { ToolLabel } from '../src/hermes/vendor/gateway-contract.generated';
import type { TranscriptMessage } from '../src/hermes/vendor/gateway-contract.generated';
import { completeTail, frameTail, liveItem, stripTailDetails, type Tail } from '../src/features/bots/chat-tail';
import { liveFrame, newLive, stripLiveDetails, upsertTool, type DetailTool, type Loose } from '../src/features/bots/live-turn';
import { findOpenTool, summarizeBotTools, toggleToolKeys, toToolPart } from '../src/features/bots/tool-summary';
import { branchItems } from '../src/features/bots/branch-logic';

const ON: ChatDisplayOptions = { showToolCalls: true, showThinking: true };
const TOOLS: ChatDisplayOptions = { showToolCalls: true, showThinking: false };
const THINK: ChatDisplayOptions = { showToolCalls: false, showThinking: true };
const label = (text: string): ToolLabel => ({ kind: 'tool', app: '', action: '', emoji: '', text, name: 'read_file' });

// --- row helpers, classifyRow defaults and stored tool results ---
assert.equal(rowReasoning({ role: 'assistant', reasoning: 'a' }), 'a');
assert.equal(rowReasoning({ role: 'assistant', reasoning_content: 'b' }), 'b');
assert.equal(rowReasoning({ role: 'assistant', reasoning: 42, reasoning_content: 'c' }), 'c');
assert.equal(rowReasoning({ role: 'assistant', reasoning: 42 }), '');

assert.deepEqual(toolResult('terminal', '{"exit_code":3,"output":"bad"}', { status: 'ok' }),
  { output: '{"exit_code":3,"output":"bad"}', exitCode: 3, failed: true });
assert.deepEqual(toolResult('terminal', 'tail', { result: { exit_code: 0, output: 'tail' } }),
  { output: 'tail', exitCode: 0, failed: false });
assert.deepEqual(toolResult('read_file', '', { is_error: true }), { output: '', exitCode: null, failed: true });
assert.deepEqual(toolResult('read_file', '', { status: 'timeout' }), { output: '', exitCode: null, failed: true });
assert.deepEqual(toolResult('read_file', 'ok', {}), { output: 'ok', exitCode: null, failed: false });

const classifyRows: TranscriptMessage[] = [
  { row_id: 1, role: 'assistant', text: ' ', reasoning: '計画', tool_calls: [{ id: 'a', function: { name: 'terminal' } }] },
  { row_id: 2, role: 'tool', tool_call_id: 'a', name: 'terminal', text: 'out' },
  { row_id: 3, role: 'assistant', reasoning: 'only' },
  { row_id: 4, role: 'assistant', tool_calls: [{ id: 'b' }] },
];
assert.deepEqual(classifyRows.map((r) => classifyRow(r)), ['skip', 'skip', 'skip', 'skip']);
assert.deepEqual(classifyRows.map((r) => classifyRow(r, ON)), ['assistant', 'tool', 'assistant', 'assistant']);
assert.deepEqual(classifyRows.map((r) => classifyRow(r, TOOLS)), ['assistant', 'tool', 'skip', 'assistant']);
assert.deepEqual(classifyRows.map((r) => classifyRow(r, THINK)), ['assistant', 'skip', 'assistant', 'skip']);

// --- ON history: tool_call_id matching, labels/args precedence, anchor key, thinking, unmatched call ---
const rows: TranscriptMessage[] = [
  { row_id: 1, role: 'user', text: 'やって' },
  { row_id: 2, role: 'assistant', text: ' ', reasoning: '計画', tool_calls: [
    { id: 'call-ok', function: { name: 'terminal', arguments: '{"command":"ls"}' } },
    { id: 'call-fail', function: { name: 'read_file', arguments: '{"path":"x.md"}' } },
    { id: 'call-missing', function: { name: 'web_search', arguments: '{"query":"q"}' } },
  ] },
  { row_id: 3, role: 'tool', tool_call_id: 'call-ok', name: 'terminal', context: 'コマンド確認', args: { command: 'ls' }, text: 'file.txt' },
  { row_id: 4, role: 'tool', tool_call_id: 'call-fail', name: 'read_file', labels: [label('ファイル読取')], text: 'not found', is_error: true, status: 'error' },
  { row_id: 5, role: 'assistant', text: 'できた', reasoning_content: '確認' },
  { row_id: 6, role: 'assistant', text: '続き' },
];
const snapshotRows = JSON.stringify(rows);
const onItems = buildChatItems(rows, new Date(), ON);
const onBots = onItems.filter((x): x is Extract<ChatItem, { kind: 'bot' }> => x.kind === 'bot');
assert.equal(onBots.length, 1);
const onBot = onBots[0];
assert.equal(onBot.key, '5', 'anchor is the first assistant row with non-empty text');
assert.equal(onBot.text, 'できた\n\n続き');
assert.equal(onBot.thinking, '計画\n\n確認');
assert.equal(onBot.metaOnly, undefined);
assert.deepEqual(onBot.tools, [
  { key: 'call-ok', name: 'terminal', label: 'コマンド確認', args: { command: 'ls' }, done: true, output: 'file.txt', exitCode: null, failed: false },
  { key: 'call-fail', name: 'read_file', label: 'ファイル読取', args: '{"path":"x.md"}', done: true, output: 'not found', exitCode: null, failed: true },
  { key: 'call-missing', name: 'web_search', label: 'web_search', args: '{"query":"q"}', done: true },
]);
// OFF and single-toggle shapes; rows are never mutated, so toggling on the same rows re-derives cleanly.
const offBot = buildChatItems(rows, new Date()).filter((x) => x.kind === 'bot')[0];
assert(offBot?.kind === 'bot');
assert.equal(offBot.key, '5');
assert.equal(offBot.text, 'できた\n\n続き');
assert(!('tools' in offBot) && !('thinking' in offBot) && !('metaOnly' in offBot));
const offExplicit = buildChatItems(rows, new Date(), DISPLAY_OFF);
assert.deepEqual(offExplicit, buildChatItems(rows, new Date()));
const toolsOnlyBot = buildChatItems(rows, new Date(), TOOLS).filter((x) => x.kind === 'bot')[0];
assert(toolsOnlyBot?.kind === 'bot');
assert.equal(toolsOnlyBot.tools?.length, 3);
assert(!('thinking' in toolsOnlyBot));
const thinkOnlyBot = buildChatItems(rows, new Date(), THINK).filter((x) => x.kind === 'bot')[0];
assert(thinkOnlyBot?.kind === 'bot');
assert.equal(thinkOnlyBot.thinking, '計画\n\n確認');
assert(!('tools' in thinkOnlyBot));
assert.deepEqual(buildChatItems(rows, new Date(), ON), onItems);
assert.equal(JSON.stringify(rows), snapshotRows);
// numerics/escape pipes for a parsed JSON tool output are handled by toolResult as well
const jsonOutputRows: TranscriptMessage[] = [
  { row_id: 1, role: 'assistant', text: 'ok', tool_calls: [{ id: 'j', function: { name: 'terminal', arguments: '{"command":"false"}' } }] },
  { row_id: 2, role: 'tool', tool_call_id: 'j', name: 'terminal', text: '{"exit_code":4,"output":"err"}' },
];
const jsonBot = buildChatItems(jsonOutputRows, new Date(), TOOLS).filter((x) => x.kind === 'bot')[0];
assert(jsonBot?.kind === 'bot');
assert.deepEqual(jsonBot.tools, [{
  key: 'j', name: 'terminal', label: 'terminal', args: '{"command":"false"}',
  done: true, output: '{"exit_code":4,"output":"err"}', exitCode: 4, failed: true,
}]);

// --- boundaries: unmatched calls stay running at page end, finish done-without-output after a boundary, calls clear ---
const endRows: TranscriptMessage[] = [
  { row_id: 1, role: 'assistant', text: 'ans', tool_calls: [{ id: 'run', function: { name: 'terminal', arguments: '{"command":"sleep"}' } }] },
];
const endBot = buildChatItems(endRows, new Date(), ON).filter((x) => x.kind === 'bot')[0];
assert(endBot?.kind === 'bot');
assert.deepEqual(endBot.tools, [{ key: 'run', name: 'terminal', label: 'terminal', done: false, args: '{"command":"sleep"}' }]);
const boundaryBot = buildChatItems([...endRows, { row_id: 2, role: 'user', text: 'next' }], new Date(), ON).filter((x) => x.kind === 'bot')[0];
assert(boundaryBot?.kind === 'bot');
assert.deepEqual(boundaryBot.tools, [{ key: 'run', name: 'terminal', label: 'terminal', done: true, args: '{"command":"sleep"}' }]);
// A later row in the same turn also closes an unmatched call (done without output).
const laterRows: TranscriptMessage[] = [
  { row_id: 1, role: 'assistant', tool_calls: [{ id: 'ran', function: { name: 'terminal', arguments: '{"command":"sleep"}' } }] },
  { row_id: 2, role: 'assistant', text: '終わり' },
];
const laterBot = buildChatItems(laterRows, new Date(), ON).filter((x) => x.kind === 'bot')[0];
assert(laterBot?.kind === 'bot');
assert.equal(laterBot.key, '2');
assert.equal(laterBot.text, '終わり');
assert.deepEqual(laterBot.tools, [{ key: 'ran', name: 'terminal', label: 'terminal', done: true, args: '{"command":"sleep"}' }]);
// Even a row hidden by the display toggle counts as a later row.
const skippedLater = buildChatItems([
  { row_id: 1, role: 'assistant', tool_calls: [{ id: 'ran', function: { name: 'terminal', arguments: '{"command":"sleep"}' } }] },
  { row_id: 2, role: 'assistant', reasoning: 'hidden' },
], new Date(), TOOLS).filter((x) => x.kind === 'bot')[0];
assert(skippedLater?.kind === 'bot');
assert.equal(skippedLater.tools?.[0].done, true);

// --- multiple id-less calls get distinct fallback keys; malformed tool_calls entries are skipped ---
const noIdRows: TranscriptMessage[] = [
  { row_id: 10, role: 'assistant', tool_calls: [
    { function: { name: 'read_file', arguments: '{"path":"a"}' } },
    { function: { name: 'terminal', arguments: '{"command":"ls"}' } },
    null,
    'bad',
    {},
    { id: '', function: { name: '' } },
    { id: 'with-id' },
  ] },
  { row_id: 11, role: 'assistant', text: '終わり' },
];
const noIdBot = buildChatItems(noIdRows, new Date(), ON).filter((x) => x.kind === 'bot')[0];
assert(noIdBot?.kind === 'bot');
assert.deepEqual(noIdBot.tools?.map((t) => [t.key, t.name, t.done]), [
  ['10:0', 'read_file', true],
  ['10:1', 'terminal', true],
  ['with-id', 'tool', true],
]);
assert.equal(noIdBot.text, '終わり');
assert.deepEqual(buildChatItems([{ row_id: 20, role: 'assistant', tool_calls: [null, 'bad', {}, { id: '', function: { name: '' } }] }], new Date(), ON), []);

// --- a refetched newest page keeps older history including projected rows without row_id ---
const olderRows: TranscriptMessage[] = [
  { row_id: 10, role: 'user', text: '古い質問' },
  { row_id: 11, role: 'assistant', text: '', reasoning: '古い思考', tool_calls: [{ id: 'old-tool', function: { name: 'read_file', arguments: '{"path":"old"}' } }] },
  { role: 'tool', tool_call_id: 'old-tool', name: 'read_file', text: '古い出力' },
  { row_id: 13, role: 'assistant', text: '古い回答' },
];
const newerPage: TranscriptMessage[] = [
  { row_id: 13, role: 'assistant', text: '古い回答' },
  { row_id: 14, role: 'user', text: '新しい質問' },
  { row_id: 16, role: 'assistant', text: '新しい回答' },
];
const mergedPage = mergeTranscriptPage(olderRows, newerPage);
assert(mergedPage);
assert.equal(mergedPage.keptOlder, true);
assert.deepEqual(mergedPage.rows, [...olderRows.slice(0, 3), ...newerPage]);
const mergedOn = buildChatItems(mergedPage.rows, new Date(), ON);
const mergedBots = mergedOn.filter((x) => x.kind === 'bot');
assert.equal(mergedBots.length, 2);
assert.equal(mergedBots[0].tools?.find((t) => t.key === 'old-tool')?.output, '古い出力');
const mergedOff = buildChatItems(mergedPage.rows, new Date()).filter((x) => x.kind === 'bot');
assert.deepEqual(mergedOff.map((x) => x.text), ['古い回答', '新しい回答']);
assert.deepEqual(mergedOff.map((x) => x.key), mergedBots.map((x) => x.key));
assert.equal(mergeTranscriptPage([{ row_id: 1, role: 'user', text: 'x' }], newerPage), null);
assert.deepEqual(mergeTranscriptPage([{ row_id: 13, role: 'assistant', text: '古い回答' }], newerPage),
  { rows: newerPage, keptOlder: false });
const leadingProjected = mergeTranscriptPage([
  { role: 'tool', tool_call_id: 'x', text: 'out' }, { row_id: 13, role: 'assistant', text: '古い回答' },
], newerPage);
assert(leadingProjected);
assert.equal(leadingProjected.keptOlder, true);
assert.deepEqual(leadingProjected.rows[0], { role: 'tool', tool_call_id: 'x', text: 'out' });

const clearRows: TranscriptMessage[] = [
  { row_id: 1, role: 'assistant', tool_calls: [{ id: 'leak', function: { name: 'terminal', arguments: '{"command":"secret"}' } }] },
  { row_id: 2, role: 'user', text: 'next' },
  { row_id: 3, role: 'assistant', text: 'answer' },
  { row_id: 4, role: 'tool', tool_call_id: 'leak', name: 'read_file', text: 'out' },
];
const clearItems = buildChatItems(clearRows, new Date(), ON);
assert.deepEqual(clearItems.map((x) => x.kind), ['bot', 'user', 'bot']);
const metaOnlyBot = clearItems[0];
assert(metaOnlyBot.kind === 'bot');
assert.equal(metaOnlyBot.key, 'meta:1');
assert.equal(metaOnlyBot.text, '');
assert.equal(metaOnlyBot.metaOnly, true);
assert.deepEqual(metaOnlyBot.tools, [{ key: 'leak', name: 'terminal', label: 'terminal', done: true, args: '{"command":"secret"}' }]);
const clearedAnswer = clearItems[2];
assert(clearedAnswer.kind === 'bot');
assert.equal(clearedAnswer.key, '3');
assert.deepEqual(clearedAnswer.tools, [{ key: 'leak', name: 'read_file', label: 'read_file', done: true, output: 'out', exitCode: null, failed: false }]);
assert.deepEqual(clearItems.map((x) => x.kind), ['bot', 'user', 'bot']);
// metaOnly items never become branch anchors, even if a key were numeric
assert.deepEqual(branchItems([{ kind: 'bot', key: '1', text: '', metaOnly: true }]), []);
assert.deepEqual(branchItems(clearItems).flatMap((x) => x.type === 'assistant' ? [x.id] : []), ['row:3']);

// --- tools/thinking-only turns: OFF produces nothing; ON flushes a metaOnly bot with a non-anchor key ---
const metaRows: TranscriptMessage[] = [
  { row_id: 1, role: 'assistant', reasoning: '考え中', tool_calls: [{ id: 't1', function: { name: 'read_file', arguments: '{"path":"a"}' } }] },
  { row_id: 2, role: 'tool', tool_call_id: 't1', name: 'read_file', text: 'out' },
];
assert.deepEqual(buildChatItems(metaRows, new Date()), []);
const metaItems = buildChatItems(metaRows, new Date(), ON);
assert.equal(metaItems.length, 1);
const meta = metaItems[0];
assert(meta.kind === 'bot');
assert.equal(meta.key, 'meta:1');
assert.equal(meta.text, '');
assert.equal(meta.metaOnly, true);
assert.equal(meta.thinking, '考え中');
assert.deepEqual(meta.tools, [{ key: 't1', name: 'read_file', label: 'read_file', args: '{"path":"a"}', done: true, output: 'out', exitCode: null, failed: false }]);
const reasonOnly = buildChatItems([{ row_id: 7, role: 'assistant', reasoning: 'only thinking' }], new Date(), THINK);
assert.equal(reasonOnly.length, 1);
assert.deepEqual(reasonOnly[0], { kind: 'bot', key: 'meta:7', ts: undefined, text: '', metaOnly: true, thinking: 'only thinking' });

// --- day boundary clears the previous turn's meta buffer and calls map ---
const now = new Date(2026, 5, 2, 12);
const day1 = new Date(2026, 5, 1, 12).getTime() / 1000, day2 = new Date(2026, 5, 2, 12).getTime() / 1000;
const dayRows: TranscriptMessage[] = [
  { row_id: 1, role: 'assistant', reasoning: '昨日の思考', tool_calls: [{ id: 'old', function: { name: 'terminal', arguments: '{"command":"x"}' } }], timestamp: day1 },
  { row_id: 2, role: 'assistant', text: '今日の回答', timestamp: day2 },
];
const dayItems = buildChatItems(dayRows, now, ON);
assert.deepEqual(dayItems.map((x) => x.kind), ['day', 'bot', 'day', 'bot']);
assert(dayItems[0].kind === 'day' && dayItems[0].label === '昨日');
assert(dayItems[2].kind === 'day' && dayItems[2].label === '今日');
const dayMeta = dayItems[1];
assert(dayMeta.kind === 'bot');
assert.equal(dayMeta.key, 'meta:1');
assert.equal(dayMeta.ts, day1);
assert.equal(dayMeta.metaOnly, true);
assert.equal(dayMeta.text, '');
assert.equal(dayMeta.thinking, '昨日の思考');
assert.deepEqual(dayMeta.tools, [{ key: 'old', name: 'terminal', label: 'terminal', done: true, args: '{"command":"x"}' }]);
const dayAnswer = dayItems[3];
assert(dayAnswer.kind === 'bot');
assert.equal(dayAnswer.key, '2');
assert.equal(dayAnswer.text, '今日の回答');
assert(!('thinking' in dayAnswer) && !('tools' in dayAnswer));

// --- committed tool/thinking rows stay OFF-safe in the existing parity fixtures ---
const hidden: TranscriptMessage[] = [
  { role: 'assistant', reasoning: 'private', text: ' ' },
  { role: 'assistant', tool_calls: [{ id: '1' }] },
  { role: 'tool', text: 'private' },
];
assert.deepEqual(buildChatItems(hidden, new Date()), []);

// --- live-turn OFF: raw reasoning/args/output never enter memory ---
let offLive = newLive('off', 10);
offLive = liveFrame(offLive, 'message.start', { turn_id: 'a' });
offLive = liveFrame(offLive, 'reasoning.delta', { text: 'sk-secret-think' });
offLive = liveFrame(offLive, 'thinking.delta', { text: 'sk-secret-spinner' });
offLive = liveFrame(offLive, 'tool.start', { tool_id: 't1', name: 'terminal', args: { command: 'echo sk-secret' } });
offLive = liveFrame(offLive, 'tool.complete', { tool_id: 't1', name: 'terminal', result_text: 'sk-secret-out' });
offLive = liveFrame(offLive, 'message.delta', { turn_id: 'a', text: 'ok' });
assert.doesNotMatch(JSON.stringify(offLive), /sk-secret/);
assert(!('detailTools' in offLive) && !('thinking' in offLive) && !('thinkingDone' in offLive));
const offItem = liveItem(offLive);
assert(offItem);
assert.equal(offItem.text, 'ok');
assert(!('tools' in offItem) && !('thinking' in offItem) && !('thinkingDone' in offItem));

// --- live-turn ON: reasoning.delta chunks, thinking.delta ignored, tool details, thinkingDone transitions ---
let onLive = newLive('on', 100);
const frame = (type: string, payload: Loose, at?: number) => { onLive = liveFrame(onLive, type, payload, at, ON); };
frame('reasoning.delta', { text: 'before start' });
assert(!('thinking' in onLive));
frame('message.start', { turn_id: 'a' });
frame('reasoning.delta', { text: 'まず' });
assert.equal(onLive.thinking, 'まず');
assert.equal(onLive.thinkingDone, false);
frame('reasoning.delta', { text: '確認します' });
frame('thinking.delta', { text: '(•‿•) pondering...' });
assert.equal(onLive.thinking, 'まず確認します');
assert.doesNotMatch(onLive.thinking ?? '', /pondering|•‿•/);
frame('tool.start', { tool_id: 'ok', name: 'read_file', args: { path: 'a.md' }, labels: [label('案内板を確認')], context: 'ignored' }, 1000);
assert.equal(onLive.thinkingDone, true);
assert.deepEqual(onLive.detailTools, [{ key: 'ok', name: 'read_file', label: '案内板を確認', args: { path: 'a.md' }, done: false, startedAt: 1000 }]);
frame('tool.progress', { tool_id: 'ok', name: 'read_file', progress: 3, total: 10 }, 1050);
assert.equal(onLive.detailTools?.[0].progress, '3/10');
frame('tool.progress', { tool_id: 'ok', name: 'read_file', progress: 4, total: 10, percent: 39.6 }, 1100);
assert.equal(onLive.detailTools?.[0].progress, '40%');
frame('tool.complete', { tool_id: 'ok', name: 'read_file', result_text: '中身' }, 2000);
assert.deepEqual(onLive.detailTools?.[0], { key: 'ok', name: 'read_file', label: '案内板を確認', args: { path: 'a.md' }, done: true, progress: '40%', startedAt: 1000, endedAt: 2000, output: '中身', exitCode: null, failed: false });
frame('tool.start', { tool_id: 'bad', name: 'terminal', args: { command: 'cat missing' }, labels: [label('閉架目録を確認')] }, 2100);
frame('tool.progress', { tool_id: 'bad', name: 'terminal', message: '確認中', percent: 10 }, 2200);
assert.equal(onLive.detailTools?.[1].progress, '確認中');
frame('tool.complete', { tool_id: 'bad', name: 'terminal', result_text: '見つかりません', result: { exit_code: 2, output: '見つかりません' } }, 2300);
assert.deepEqual(onLive.detailTools?.find((t) => t.key === 'bad'), { key: 'bad', name: 'terminal', label: '閉架目録を確認', args: { command: 'cat missing' }, done: true, progress: '確認中', startedAt: 2100, endedAt: 2300, output: '見つかりません', exitCode: 2, failed: true });
frame('reasoning.delta', { text: '追加の確認' });
assert.equal(onLive.thinking, 'まず確認します\n\n追加の確認');
assert.equal(onLive.thinkingDone, false);
frame('message.delta', { turn_id: 'a', text: '回答' });
assert.equal(onLive.text, '回答');
assert.equal(onLive.thinkingDone, true);
frame('tool.start', { tool_id: 'running', name: 'web_search', args: { query: 'x' } }, 2400);
frame('reasoning.delta', { text: '続きの思考' });
assert.equal(onLive.thinkingDone, false);
frame('message.interim', { turn_id: 'a', segment: 1, already_streamed: true, text: '最終' });
assert.equal(onLive.thinkingDone, true);
frame('message.complete', {});
assert.equal(onLive.done, true);
assert.deepEqual(onLive.tools, []);
assert.equal(onLive.generating, undefined);
assert.deepEqual(onLive.subagents, []);
assert.equal(onLive.thinkingDone, true);
assert.equal(onLive.thinking, 'まず確認します\n\n追加の確認\n\n続きの思考');
assert.equal(onLive.detailTools?.length, 3);
assert(onLive.detailTools?.every((t) => t.done));
const onItem = liveItem(onLive);
assert(onItem);
assert.deepEqual(onItem.tools, onLive.detailTools);
assert.equal(onItem.thinking, onLive.thinking);
assert.equal(onItem.thinkingDone, true);
assert.equal(onItem.text, onLive.text);
assert.equal(liveFrame(onLive, 'tool.complete', { tool_id: 'late' }, 3000, ON), onLive);

// one toggle at a time: tools only never creates thinking fields; thinking only never creates detailTools
let toolsOnly = liveFrame(newLive('to', 1), 'message.start', {}, undefined, TOOLS);
toolsOnly = liveFrame(toolsOnly, 'reasoning.delta', { text: 'ignored' }, undefined, TOOLS);
assert(!('thinking' in toolsOnly) && !('thinkingDone' in toolsOnly));
toolsOnly = liveFrame(toolsOnly, 'tool.start', { tool_id: 'x', name: 'terminal', args: { command: 'ls' } }, 10, TOOLS);
assert.equal(toolsOnly.detailTools?.[0].key, 'x');
assert(!('thinking' in toolsOnly) && !('thinkingDone' in toolsOnly));
let thinkOnly = liveFrame(newLive('th', 1), 'message.start', {}, undefined, THINK);
thinkOnly = liveFrame(thinkOnly, 'reasoning.delta', { text: '思考' }, undefined, THINK);
thinkOnly = liveFrame(thinkOnly, 'tool.start', { tool_id: 'x', name: 'terminal', args: { command: 'ls' } }, 10, THINK);
assert.equal(thinkOnly.thinking, '思考');
assert.equal(thinkOnly.thinkingDone, true);
assert(!('detailTools' in thinkOnly));

// upsertTool label/args/progress fallbacks
let upserted: DetailTool[] = [];
upserted = upsertTool(upserted, { tool_id: 'k', name: 'terminal', args_text: '{"command":"ls"}', preview: 'プレビュー' }, 'tool.start', 5);
assert.equal(upserted[0].label, 'プレビュー');
assert.equal(upserted[0].args, '{"command":"ls"}');
upserted = upsertTool(upserted, { tool_id: 'k', input: { command: 'pwd' }, message: '実行中' }, 'tool.progress', 6);
assert.equal(upserted[0].label, 'プレビュー');
assert.deepEqual(upserted[0].args, { command: 'pwd' });
assert.equal(upserted[0].progress, '実行中');
upserted = upsertTool(upserted, { tool_id: 'k', error: 'boom' }, 'tool.complete', 7);
assert.deepEqual(upserted[0], { key: 'k', name: 'terminal', label: 'プレビュー', args: { command: 'pwd' }, done: true, startedAt: 5, progress: '実行中', endedAt: 7, output: 'boom', exitCode: null, failed: true });

// --- frameTail opts passthrough / completeTail keeps detail fields ---
let tail: Tail[] = [];
const ts = 2;
tail = frameTail(tail, 'live-1', 'message.start', {}, ts, ON);
tail = frameTail(tail, 'live-1', 'reasoning.delta', { text: '思考' }, ts, ON);
tail = frameTail(tail, 'live-1', 'tool.start', { tool_id: 't', name: 'read_file', args: { path: 'a' } }, ts + 1, ON);
tail = frameTail(tail, 'live-1', 'tool.progress', { tool_id: 't', percent: 30 }, ts + 2, ON);
tail = frameTail(tail, 'live-1', 'tool.complete', { tool_id: 't', result_text: 'ok' }, ts + 3, ON);
tail = frameTail(tail, 'live-1', 'message.delta', { text: '回答' }, ts + 4, ON);
const liveTail = tail[0];
assert(liveTail.t === 'live');
const tailItem = liveItem(liveTail);
assert(tailItem);
assert.equal(tailItem.key, 'live:live-1');
assert.equal(tailItem.text, '回答');
assert.equal(tailItem.thinking, '思考');
assert.equal(tailItem.thinkingDone, true);
assert.equal(tailItem.tools?.[0].startedAt, (ts + 1) * 1000);
assert.equal(tailItem.tools?.[0].endedAt, (ts + 3) * 1000);
assert.equal(tailItem.tools?.[0].progress, '30%');
assert.equal(tailItem.tools?.[0].output, 'ok');
tail = completeTail(tail, 'live-1');
const doneTail = tail[0];
assert(doneTail.t === 'live' && doneTail.done);
assert.deepEqual(doneTail.detailTools, liveTail.detailTools);
assert.equal(doneTail.thinking, '思考');
assert.equal(doneTail.thinkingDone, true);
assert.equal(doneTail.live, undefined);
// done + empty text is still dropped as now (the transcript will hold the tools/thinking)
assert.equal(liveItem({ ...onLive, done: true, text: '' }), null);

// --- OFF toggles drop raw live detail; re-enabling does not resurrect stale running tools ---
let stripLive = liveFrame(newLive('strip', 10), 'message.start', {}, undefined, ON);
stripLive = liveFrame(stripLive, 'reasoning.delta', { text: '考える' }, undefined, ON);
stripLive = liveFrame(stripLive, 'tool.start', { tool_id: 'run', name: 'terminal', args: { command: 'sleep' } }, 1000, ON);
assert.equal(stripLive.detailTools?.[0].done, false);
assert.equal(stripLiveDetails(stripLive, ON), stripLive);
const noThinking = stripLiveDetails(stripLive, TOOLS);
assert.notEqual(noThinking, stripLive);
assert(!('thinking' in noThinking) && !('thinkingDone' in noThinking));
assert.deepEqual(noThinking.detailTools, stripLive.detailTools);
const noTools = stripLiveDetails(stripLive, THINK);
assert(!('detailTools' in noTools));
assert.equal(noTools.thinking, '考える');
assert.equal(noTools.thinkingDone, true);
const stripped = stripLiveDetails(stripLive, DISPLAY_OFF);
assert(!('detailTools' in stripped) && !('thinking' in stripped) && !('thinkingDone' in stripped));
const strippedTail: Tail[] = [{ ...stripLive, t: 'live' }, { t: 'sent', key: '1', text: 'x' }];
const strippedResult = stripTailDetails(strippedTail, DISPLAY_OFF);
assert.notEqual(strippedResult, strippedTail);
const strippedLive = strippedResult[0];
assert(strippedLive.t === 'live' && !('detailTools' in strippedLive) && !('thinking' in strippedLive) && !('thinkingDone' in strippedLive));
assert.equal(strippedResult[1], strippedTail[1]);
assert.equal(stripTailDetails(strippedResult, DISPLAY_OFF), strippedResult);
const offTurn = liveFrame(strippedLive, 'tool.complete', { tool_id: 'run', name: 'terminal', result_text: 'done' }, 2000, DISPLAY_OFF);
assert(!('detailTools' in offTurn));
const backOn = liveFrame(offTurn, 'message.complete', {}, 3000, ON);
assert(!('detailTools' in backOn));

// --- tool-summary helpers and ToolDetailSheet conversion ---
const mk = (key: string, text: string, done: boolean, failed = false): ToolItem => ({ key, name: text, label: text, done, ...(failed && { failed: true }) });
const many: ToolItem[] = [mk('a', 'ファイルを読む', true), mk('b', 'コマンド実行', true, true), mk('c', 'Web 検索', false)];
const summary = summarizeBotTools(many);
assert(summary);
assert.deepEqual([summary.total, summary.done, summary.failed, summary.running], [3, 2, 1, 1]);
assert.equal(summary.latest?.key, 'c');
assert.equal(summary.label, 'Web 検索');
assert.equal(summary.progress, '2/3 件完了 · 1 件失敗');
assert.equal(summary.summary, 'ツールを 3 件使用');
assert.equal(summarizeBotTools([]), null);
assert.equal(summarizeBotTools([many[0]]), null);
const allDone = summarizeBotTools([many[0], many[1]]);
assert(allDone);
assert.deepEqual([allDone.total, allDone.done, allDone.failed, allDone.running], [2, 2, 1, 0]);
assert.equal(allDone.latest?.key, 'b');
assert.equal(allDone.progress, '1 件失敗');
assert.equal(allDone.summary, 'ツールを 2 件使用');

assert.deepEqual([...toggleToolKeys(new Set(), ['a', 'b'])], ['a', 'b']);
assert.deepEqual([...toggleToolKeys(new Set(['a', 'b']), ['a'])], ['b']);
assert.deepEqual([...toggleToolKeys(new Set(['a']), ['b', 'c'])], ['a', 'b', 'c']);
assert.deepEqual([...toggleToolKeys(new Set(['a', 'b']), ['a', 'b'])], []);

// --- detail sheet lookup scans newest-first and keeps the selected row while present ---
const liveTool = { key: 'dup', name: 'terminal', label: 'live', done: true, output: 'live' };
const newTool = { key: 'dup', name: 'terminal', label: 'new', done: true, output: 'new' };
const oldTool = { key: 'dup', name: 'terminal', label: 'old', done: true, output: 'old' };
const liveRow = { key: 'live:z', kind: 'bot', tools: [liveTool] };
const newRow = { key: '20', kind: 'bot', tools: [{ key: 'other', name: 'x', label: 'x', done: true }, newTool] };
const oldRow = { key: '10', kind: 'bot', tools: [oldTool] };
assert.equal(findOpenTool([liveRow, newRow, oldRow], { itemKey: 'missing', id: 'dup' }), liveTool);
assert.equal(findOpenTool([newRow, oldRow], { itemKey: 'missing', id: 'dup' }), newTool);
assert.equal(findOpenTool([newRow, oldRow], { itemKey: '10', id: 'dup' }), oldTool);
assert.equal(findOpenTool([liveRow, newRow, oldRow], { itemKey: 'missing', id: 'nope' }), null);

const runningPart = toToolPart({ key: 'k1', name: 'terminal', label: 'コマンド', done: false, args: { command: 'ls' }, progress: '50%', startedAt: 1000 });
assert.deepEqual(runningPart, { type: 'tool', toolId: 'k1', name: 'terminal', args: { command: 'ls' }, preview: 'コマンド', progress: '50%', output: '', exitCode: undefined, startedAt: 1000, endedAt: null, status: 'running' });
const errorPart = toToolPart({ key: 'k2', name: 'terminal', label: '閉架', done: true, failed: true, args: { command: 'cat' }, output: 'なし', exitCode: 2, startedAt: 1000, endedAt: 2500 });
assert.equal(errorPart.status, 'error');
assert.equal(errorPart.exitCode, 2);
assert.equal(errorPart.progress, '');
assert.equal(errorPart.endedAt, 2500);
const donePart = toToolPart({ key: 'k3', name: 'read_file', label: '読む', done: true });
assert.equal(donePart.status, 'done');
assert.equal(donePart.output, '');
assert.equal(donePart.startedAt, null);
assert.equal(donePart.endedAt, null);
const convertedBot = onBot.tools?.map(toToolPart);
assert.equal(convertedBot?.length, 3);
assert.equal(convertedBot?.[0].status, 'done');
assert.equal(convertedBot?.[1].status, 'error');
assert.equal(convertedBot?.[2].status, 'done');

console.log('bot tool/thinking toggles tests passed');
