// bun poc/test-bot-live-status.ts — #130, no clock, network or device required.
import assert from 'node:assert/strict';
import { frameTail, liveItem, completeTail, type Tail } from '../src/features/bots/chat-tail';
import { liveStatusText, steadyStatus, toolStatusText } from '../src/features/bots/live-status';
import { liveFrame, newLive, type Loose } from '../src/features/bots/live-turn';
import { buildChatItems, readChatPage } from '../src/hermes/bots/canonical-chat';

const workspace = 'ワークスペースを確認中', testing = 'テストを実行中', delegated = '別のエージェントで調査中';
const secret = { path: '/home/private/file', query: '給与明細', command: 'echo sk-secret', token: 'sk-secret' };
for (const [name, phrase] of Object.entries({
  search_files: workspace, read_file: 'ファイルを確認中', write_file: 'ファイルを更新中', patch: 'ファイルを更新中',
  web_search: 'Webを検索中', web_extract: 'ページを確認中', delegate_task: delegated, terminal: 'コマンドを実行中',
  execute_code: 'コマンドを実行中', 'unknown-sk-secret': '作業を進めています',
})) assert.equal(toolStatusText(name, secret), phrase);
for (const command of ['ls -al', 'pwd', 'find .', 'tree', 'git status', 'git log', 'git diff', 'git show', 'git branch',
  'rg sk-secret', 'grep x', 'wc -l', 'du', 'cd /home/private && sudo git status']) {
  assert.equal(toolStatusText('terminal', { command }), workspace, command);
}
for (const command of ['npm test', 'pnpm test', 'yarn test', 'bun test', 'npm run test', 'npm run typecheck', 'pytest',
  'npx vitest', 'jest', 'tsc --noEmit', 'go test ./...', 'cargo test', 'cd /private && sudo env KEY=sk-secret python3 -m pytest']) {
  assert.equal(toolStatusText('terminal', JSON.stringify({ command })), testing, command);
}
for (const args of [undefined, '{invalid', { command: 'echo npm test' }, { command: secret }]) {
  assert.equal(toolStatusText('terminal', args), 'コマンドを実行中');
}

let l = newLive('ad', 10);
function frame(type: string, payload: Loose, phrase?: string) {
  l = liveFrame(l, type, payload);
  if (phrase) assert.equal(liveStatusText(l), phrase, type);
}
frame('message.delta', { text: 'half' });
assert.equal(l.text, '');
frame('message.start', { turn_id: 'a' }, '対応中');
frame('reasoning.delta', { text: 'private' }, '対応中');
frame('thinking.delta', { text: 'private' }, '対応中');
frame('tool.generating', { name: 'terminal' }, 'コマンドを実行中');
frame('tool.start', { tool_id: '1', name: 'terminal', args: { command: 'ls' } }, workspace);
frame('tool.progress', { tool_id: '1' }, workspace);
frame('tool.start', { tool_id: '2', name: 'web_search', args: secret }, 'Webを検索中');
frame('tool.complete', { tool_id: '2', status: 'error' }, workspace);
frame('tool.progress', { tool_id: '2' }, workspace);
frame('tool.complete', { tool_id: '1' }, '対応中');
frame('status.update', { kind: 'compacting', text: 'private' }, '会話を整理中');
frame('status.update', { kind: 'heartbeat' }, '会話を整理中');
frame('status.update', { kind: 'compacted' }, '対応中');
for (const event of ['spawn_requested', 'start', 'thinking', 'tool', 'progress']) {
  frame('subagent.' + event, { subagent_id: 'a' }, delegated);
}
frame('subagent.start', { subagent_id: 'b' }, delegated);
frame('subagent.complete', { subagent_id: 'a' }, delegated);
frame('tool.start', { tool_id: '3', name: 'read_file' }, 'ファイルを確認中');
frame('status.update', { kind: 'compacting' }, '会話を整理中');
frame('tool.complete', { tool_id: '3' }, delegated);
frame('subagent.complete', { subagent_id: 'b' }, '対応中');
assert.equal(l.text, '');

const interim = { text: '調べます', turn_id: 'a', segment: 0, already_streamed: false };
frame('message.interim', interim, '対応中');
frame('message.interim', interim);
assert.equal(liveItem(l)?.status, '対応中');
assert.equal(l.text, '調べます');
const delta = { turn_id: 'a', segment: 1, offset: 0, text: '🔍確認' };
frame('message.delta', delta);
frame('message.start', { turn_id: 'a' });
frame('message.delta', delta);
frame('message.delta', { ...delta, offset: 2, text: '確認中' });
frame('message.interim', { turn_id: 'a', segment: 1, already_streamed: true, text: '🔍確認中' });
frame('message.delta', delta);
frame('message.interim', interim);
frame('message.delta', { ...delta, turn_id: 'other', segment: 2 });
frame('message.delta', { turn_id: 'a', segment: 2, offset: 0, text: '回答' }, '対応中');
frame('message.delta', { text: null });
frame('message.delta', { turn_id: 'a', segment: 2, offset: 2, text: '補足' });
assert.equal(l.text, '調べます\n\n🔍確認中\n\n回答\n\n補足');
frame('message.complete', {});
assert(l.done && !liveItem(l)?.live && !liveItem(l)?.status);
assert.equal(liveItem(l)?.text, l.text);
assert.equal(liveFrame(l, 'tool.start', { tool_id: 'late' }), l);

// A partial prefix is replaced by the full resend, not kept as a separate paragraph.
l = newLive('partial', 1);
frame('message.start', { turn_id: 'a' });
frame('message.interim', interim);
frame('message.delta', delta);
frame('message.delta', { text: null });
frame('message.interim', { turn_id: 'a', segment: 1, already_streamed: false, text: '🔍確認しました' });
frame('message.delta', delta);
frame('message.delta', { turn_id: 'a', segment: 2, offset: 0, text: '回答' });
assert.equal(l.text, '調べます\n\n🔍確認しました\n\n回答');

// A late join discarded the delta but can display the complete interim.
l = newLive('late', 1);
frame('message.delta', delta);
assert.equal(l.text, '');
frame('message.interim', { ...delta, already_streamed: true });
frame('message.interim', { ...delta, already_streamed: true });
frame('message.interim', { turn_id: 'a', segment: 2, already_streamed: true, text: '続き' });
assert.equal(l.text, '🔍確認\n\n続き');
// a replay of that turn's start and earlier segments must not rewind the sealed ones
frame('message.start', { turn_id: 'a' });
frame('message.delta', { turn_id: 'a', segment: 0, offset: 0, text: '調べます' });
frame('message.interim', { turn_id: 'a', segment: 0, already_streamed: false, text: '調べます' });
frame('message.delta', { turn_id: 'a', segment: 3, offset: 0, text: '結果' });
assert.equal(l.text, '🔍確認\n\n続き\n\n結果');

// Unstamped commentary still separates paragraphs, without deduping by text alone.
l = newLive('b', 1);
frame('message.start', {});
frame('message.delta', { text: 'one\n\n' });
frame('message.interim', { text: 'one', already_streamed: true });
frame('message.interim', { text: 'two', already_streamed: false });
frame('message.delta', { text: 'three' });
assert.equal(l.text, 'one\n\ntwo\n\nthree');

const shown = { text: workspace, since: 100 };
assert.equal(steadyStatus(shown, testing, 200).wakeAt, 1100);
assert.deepEqual(steadyStatus(shown, 'Webを検索中', 1100), { text: 'Webを検索中', since: 1100 });
assert.equal(steadyStatus(shown, '対応中', 200).wakeAt, 1100);
assert.equal(steadyStatus(shown, '対応中', 1300).wakeAt, 2000);
assert.deepEqual(steadyStatus(shown, testing, 1400), { text: testing, since: 1400 });
assert.deepEqual(steadyStatus(shown, workspace, 1400), shown);

let tail: Tail[] = [];
assert.equal(frameTail(tail, 'first', 'status.update', { kind: 'compacted' }, 0), tail);
assert.equal(frameTail(tail, undefined, 'subagent.start', {}, 0), tail);
for (const id of ['first', 'second', 'third']) tail = frameTail(tail, id, 'message.start', {}, 1);
tail = completeTail(tail, 'third');
assert.equal(frameTail(tail, undefined, 'subagent.start', {}, 2), tail);
tail = frameTail(tail, 'second', 'subagent.start', {}, 2);
assert.deepEqual(tail.map((x) => x.t === 'live' && liveItem(x)?.status), ['対応中', delegated, undefined]);
assert(tail[2].t === 'live' && liveItem(tail[2]) === null);
assert.deepEqual(completeTail(tail, 'second').map((x) => x.t === 'live' && x.done), [false, true, true]);
const now = new Date(2026, 5, 2), timestamp = now.getTime() / 1000;
const hidden = [{ role: 'assistant', reasoning: 'private', text: ' ', timestamp: timestamp - 1 },
  { role: 'assistant', tool_calls: [{ id: '1' }], timestamp: timestamp - 1 }, { role: 'tool', text: 'private', timestamp: timestamp - 1 }];
assert.deepEqual(buildChatItems(hidden, now), []);
assert.deepEqual(buildChatItems([...hidden, { role: 'assistant', row_id: 4, text: '回答', timestamp }], now), [
  { kind: 'day', key: 'day:4', label: '今日' }, { kind: 'bot', key: '4', ts: timestamp, text: '回答' },
]);
const cursors: (string | undefined)[] = [];
const earlier = [{ role: 'user', text: '質問' }];
const page = await readChatPage(async (cursor) => {
  cursors.push(cursor);
  if (!cursor) return { rows: hidden, next_cursor: 'older' };
  if (cursor === 'older') return { rows: [hidden[0]], next_cursor: 'question' };
  return { rows: earlier, next_cursor: 'more' };
});
assert.deepEqual(cursors, [undefined, 'older', 'question']);
assert.deepEqual(page, { rows: [...earlier, hidden[0], ...hidden], cursor: 'more' });
assert.deepEqual(await readChatPage(async () => ({ rows: hidden, next_cursor: null })), { rows: hidden, cursor: null });
await assert.rejects(readChatPage(async () => ({ rows: hidden, next_cursor: 'loop' })), /Repeated transcript cursor/);
console.log('bot live status tests passed');
