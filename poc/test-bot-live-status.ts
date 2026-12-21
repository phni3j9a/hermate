// bun poc/test-bot-live-status.ts — #130, #148, no clock, network or device required.
import assert from 'node:assert/strict';
import { frameTail, liveItem, completeTail, type Tail } from '../src/features/bots/chat-tail';
import { liveStatusText, steadyStatus, toolStatusText } from '../src/features/bots/live-status';
import { liveFrame, newLive, type Loose } from '../src/features/bots/live-turn';
import { buildChatItems, readChatPage } from '../src/hermes/bots/canonical-chat';

const workspace = 'ワークスペースを確認しています。', testing = 'テストを実行しています。', delegated = '別のエージェントが調査しています。';
const read = 'ファイルを確認しています。', write = 'ファイルを更新しています。', pageCheck = 'ページの内容を確認しています。';
const browser = 'ブラウザを操作しています。', opening = 'ページを開いています。', viewing = 'ページを確認しています。';
const external = '外部サービスを利用しています。', commandText = 'コマンドを実行しています。';
const secret = { path: '/home/private/sk-secret', query: '給与明細', command: 'echo sk-secret', token: 'sk-secret', content: 'sk-secret' };
function safe(text: string) {
  assert(text.endsWith('。'), text);
  assert.doesNotMatch(text, /sk-secret|private|給与明細|account-alias|[\r\n]/i);
}
function check(name: string, args: unknown, phrase: string, labels?: Loose['labels']) {
  const text = toolStatusText(name, args, labels);
  safe(text);
  assert.equal(text, phrase, name);
}
for (const [name, phrase] of Object.entries({
  search_files: workspace, read_file: read, write_file: write, patch: write,
  web_search: 'Web で情報を探しています。', web_extract: pageCheck, delegate_task: delegated, terminal: commandText,
  execute_code: 'コードを実行しています。', 'unknown-sk-secret': '作業を進めています。',
  browser_exec: browser, browser_cdp: browser, browser_dialog: browser, browser_vault: browser, browser_click: browser,
  browser_type: browser, browser_snapshot: viewing, browser_screenshot: viewing, browser_navigate: opening, browser_open: opening,
  desktop_preview: viewing, open_preview: opening, read_preview: viewing, drive_preview: browser, annotate_preview: browser, close_preview: 'ページを閉じています。',
  skills_list: 'スキル一覧を確認しています。', skill_view: 'スキルの手順を確認しています。', skill_manage: 'スキルを更新しています。',
  session_search: '過去の会話を探しています。', vision_analyze: '画像を確認しています。', image_generate: '画像を生成しています。',
  text_to_speech: '音声を作成しています。', video_analyze: '動画を確認しています。', video_generate: '動画を生成しています。',
  computer_use: '画面を操作しています。', manage_connections: '連携設定を確認しています。', tool_search: '利用できるツールを探しています。',
  tool_describe: '利用できるツールを探しています。', send_message: 'メッセージを送信しています。', message_agent: 'メッセージを送信しています。',
  mixture_of_agents: '複数の視点で検討しています。', clarify: '質問を準備しています。', react_to_message: 'リアクションを送信しています。',
  kanban_list: 'ボードを確認しています。', kanban_show: 'ボードを確認しています。', kanban_attachments: 'ボードを確認しています。',
  kanban_create: 'タスクを更新しています。', kanban_comment: 'タスクを更新しています。', kanban_complete: 'タスクを更新しています。',
  read_terminal: '実行ログを確認しています。', close_terminal: 'ターミナルを閉じています。', desktop_project: 'プロジェクトを確認しています。',
})) check(name, secret, phrase);

check('desktop_preview', { action: 'open' }, opening);
check('desktop_preview', { action: 'close' }, 'ページを閉じています。');
check('read_file', { path: '/home/private/README.md' }, 'README.md を読んでいます。');
check('write_file', { ...secret, path: 'C:\\private\\App.tsx' }, 'App.tsx を更新しています。');
check('patch', JSON.stringify({ file_path: 'private/記事.md' }), '記事.md を更新しています。');
check('search_files', { path: 'README.md', pattern: '給与明細' }, workspace);
for (const file of ['', '.', '..', 'private/', 'private\\', 'x'.repeat(41), 'name\r.txt', 'name\n', 'name\u202e.txt', 'x\u2066',
  '.env', '.env.production', 'SECRET.txt', 'access_token', 'api_key', 'keys.json', 'x.pem', 'x.key', 'x.p12', 'x.pfx', 'x.keystore',
  'credentials.json', 'password', 'passwd.bak', 'id_rsa.pub', 'id_ed25519', '.npmrc', '.netrc', '.pgpass', 'auth.json', 'cookies.txt',
  'finance.ppk', 'Payroll.kdbx', 'x.p8', 'x.gpg', 'vpn.ovpn', 'service-account.json']) {
  check('read_file', { path: `/private/${file}` }, read);
  check('patch', { path: file }, write);
}
check('web_extract', { url: 'https://www.GitHub.com:8443/private?query=給与明細#sk-secret' }, 'github.com の内容を確認しています。');
check('web_extract', { urls: ['http://localhost', 'http://docs.example.org/sk-secret', 'https://github.com'] }, 'docs.example.org の内容を確認しています。');
for (const url of ['http://127.0.0.1', 'http://[::1]:1234', 'https://0x7f.0.0.1', 'http://localhost', 'http://x.local', 'http://x.internal',
  'http://private', 'http://private:sk-secret@github.com', 'https://@github.com', 'file:///private', 'javascript:sk-secret', 'https://xn--abc.com',
  'https://sk-secret.example.com', 'https://日本.com', 'https://exa_mple.com', 'https://a..com', 'https://a.com:99999', 'https://a.com\\@private', 'https://a.com\n',
  'https://payroll.corp/q?a=b', 'http://nas.localdomain', 'https://x.example', 'https://x.alt', 'http://router.home.arpa']) {
  check('web_extract', { urls: [null, url] }, pageCheck);
}

const commands = new Map([
  [workspace, ['ls -al', 'pwd', 'find .', 'tree', 'git status', 'git log', 'git branch', 'rg sk-secret', 'grep x', 'wc -l', 'du', 'cd /home/private && sudo git status']],
  ['変更内容を確認しています。', ['git diff', 'git show HEAD']],
  ['Git を操作しています。', ['commit', 'push', 'pull', 'merge', 'rebase', 'checkout', 'switch', 'fetch'].map((verb) => `git ${verb} private`)],
  [testing, ['npm test', 'pnpm test', 'yarn test', 'bun test', 'npm run test', 'npm run typecheck', 'pnpm check', 'bun run lint', 'pytest',
    'npx vitest', 'jest', 'tsc --noEmit', 'go test ./...', 'cargo test', 'cd /private && sudo env KEY=sk-secret python3 -m pytest',
    'bun poc/test-bot-live-status.ts', 'uv run pytest', 'npx eslint .']],
  ['ビルドしています。', ['npm run build', 'bun bundle', 'npx expo export', 'cargo build', 'go build', 'make', 'tsc -b']],
  ['依存関係を準備しています。', ['npm ci', 'pnpm add', 'yarn install', 'bun install', 'pip install', 'uv pip install', 'uv sync', 'uv add']],
]);
for (const [phrase, inputs] of commands) for (const command of inputs) {
  check('terminal', { command }, phrase);
  check('terminal', JSON.stringify({ command }), phrase);
}
for (const args of [undefined, '{invalid', { command: 'echo npm test' }, { command: secret }]) check('terminal', args, commandText);
for (const name of ['process', 'process_manage']) {
  for (const action of ['wait', 'poll']) check(name, { action }, '処理の完了を待っています。');
  check(name, { action: 'log' }, '実行ログを確認しています。');
  check(name, { action: 'kill' }, 'プロセスを管理しています。');
}
for (const action of ['read', 'search']) check('memory', { action }, 'メモリーを確認しています。');
for (const action of ['add', 'update', 'patch', 'replace', 'remove', 'delete']) {
  check('memory', { action }, 'メモリーを更新しています。');
  check('memory', { operations: [{ action: 'search' }, { action, content: 'sk-secret' }] }, 'メモリーを更新しています。');
}
for (const name of ['todo', 'todo_list']) {
  check(name, {}, '作業計画を確認しています。');
  check(name, { todos: [] }, '作業計画を更新しています。');
  check(name, { action: 'update' }, '作業計画を更新しています。');
}
for (const name of ['cronjob', 'cronjob_manage']) {
  for (const action of ['list', 'get']) check(name, { action }, 'ルーティンを確認しています。');
  for (const action of ['create', 'update', 'pause', 'resume', 'remove', 'cancel']) check(name, { action }, 'ルーティンを設定しています。');
  check(name, { action: 'run' }, 'ルーティンを実行しています。');
}
const label = { kind: 'connector' as const, app: 'Notion', action: 'list pages (account-alias)', text: '給与明細', preview: 'sk-secret', emoji: '', name: 'connectors__notion__LIST_PAGES' };
check('tool_call', secret, 'Notion を確認しています。', [label]);
check('tool_call', secret, 'GitHub を更新しています。', [{ ...label, kind: 'mcp', app: 'GitHub', action: 'create issue (account-alias)' }]);
check('tool_call', secret, external, [{ ...label, app: 'account-alias' }]);
check('tool_call', secret, 'ファイルを確認しています。', [{ ...label, name: 'read_file', kind: 'tool' }]);
check('tool_call', { calls: [{ name: 'mcp__github__merge_pull_request' }] }, 'GitHub を更新しています。');
check('tool_call', { name: 'connectors__notion__GET_PAGE' }, 'Notion を確認しています。');
check('tool_call', { name: 'tool_call' }, external);
check('mcp__github__do_something', secret, 'GitHub を操作しています。');
check('connectors__unknown-sk-secret__list', secret, external);
check('mcp__account-alias__read', secret, external);
for (const [slug, app] of Object.entries({ slack: 'Slack', discord: 'Discord', linear: 'Linear', googlecalendar: 'Google Calendar', gmail: 'Gmail',
  googledrive: 'Google Drive', jira: 'Jira', figma: 'Figma', outlook: 'Outlook', stripe_mcp: 'Stripe' })) {
  check(`connectors__${slug}__LIST_ITEMS`, secret, `${app} を確認しています。`);
}
for (const verb of ['get', 'list', 'search', 'read', 'fetch', 'query', 'view', 'retrieve']) check(`mcp__notion__${verb}_pages`, secret, 'Notion を確認しています。');
for (const verb of ['create', 'update', 'delete', 'add', 'post', 'send', 'edit', 'write', 'comment', 'merge']) check(`mcp__notion__${verb}_pages`, secret, 'Notion を更新しています。');

let l = newLive('ad', 10);
function frame(type: string, payload: Loose, phrase?: string) {
  l = liveFrame(l, type, payload);
  safe(liveStatusText(l));
  if (phrase) assert.equal(liveStatusText(l), phrase, type);
}
frame('message.delta', { text: 'half' });
assert.equal(l.text, '');
frame('message.start', { turn_id: 'a' }, '対応しています。');
frame('reasoning.delta', { text: 'private' }, '対応しています。');
frame('thinking.delta', { text: 'private' }, '対応しています。');
frame('tool.generating', { name: 'terminal' }, 'コマンドを実行しています。');
frame('tool.start', { tool_id: '1', name: 'terminal', args: { command: 'ls' } }, workspace);
frame('tool.progress', { tool_id: '1' }, workspace);
frame('tool.start', { tool_id: '2', name: 'web_search', args: secret }, 'Web で情報を探しています。');
frame('tool.complete', { tool_id: '2', status: 'error' }, workspace);
frame('tool.progress', { tool_id: '2' }, workspace);
frame('tool.complete', { tool_id: '1' }, '対応しています。');
frame('status.update', { kind: 'compacting', text: 'private' }, '会話を整理しています。');
frame('status.update', { kind: 'heartbeat' }, '会話を整理しています。');
frame('status.update', { kind: 'compacted' }, '対応しています。');
for (const event of ['spawn_requested', 'start', 'thinking', 'tool', 'progress']) {
  frame('subagent.' + event, { subagent_id: 'a' }, delegated);
}
frame('subagent.start', { subagent_id: 'b' }, delegated);
frame('subagent.complete', { subagent_id: 'a' }, delegated);
frame('tool.start', { tool_id: '3', name: 'read_file' }, 'ファイルを確認しています。');
frame('status.update', { kind: 'compacting' }, '会話を整理しています。');
frame('tool.complete', { tool_id: '3' }, delegated);
frame('subagent.complete', { subagent_id: 'b' }, '対応しています。');
assert.equal(l.text, '');

const progress = { tool_id: '4', name: 'write_file', message: 'sk-secret', progress: 77 };
frame('tool.start', { tool_id: '4', name: 'write_file', args: secret }, write);
for (const percent of [0, 64.6, 100]) frame('tool.progress', { ...progress, percent }, `ファイルを更新しています（${Math.round(percent)}%）。`);
for (const percent of [NaN, Infinity, -1, 101, '65', null, undefined]) frame('tool.progress', { ...progress, percent }, write);
frame('tool.complete', { tool_id: '4' });
frame('tool.start', { tool_id: '5', name: 'tool_call', labels: [label], args: secret }, 'Notion を確認しています。');
frame('tool.progress', { ...progress, tool_id: '5', name: 'tool_call', percent: 65 }, 'Notion を確認しています（65%）。');
frame('tool.complete', { tool_id: '5' });
frame('tool.start', { tool_id: '6', name: 'patch', args_text: JSON.stringify({ ...secret, path: 'private/App.tsx' }) }, 'App.tsx を更新しています。');
frame('tool.progress', { tool_id: '6', percent: 0 }, 'App.tsx を更新しています（0%）。');
assert.doesNotMatch(JSON.stringify(l), /sk-secret|private|給与明細|account-alias/);
frame('tool.complete', { tool_id: '6' });
const child = { subagent_id: 'child', goal: '給与明細', tool_preview: 'sk-secret', text: 'private' };
frame('tool.start', { tool_id: '7', name: 'delegate_task' }, delegated);
frame('subagent.tool', { ...child, tool_name: 'unknown-sk-secret' }, delegated);
frame('subagent.tool', { ...child, tool_name: 'delegate_task' }, delegated);
frame('subagent.tool', { ...child, tool_name: 'web_search' }, '別のエージェントが Web で情報を探しています。');
frame('subagent.progress', child, '別のエージェントが Web で情報を探しています。');
frame('subagent.tool', { delegation_id: 'other', task_index: 1, tool_name: 'read_file' }, '別のエージェントがファイルを確認しています。');
frame('subagent.complete', { delegation_id: 'other', task_index: 1 }, '別のエージェントが Web で情報を探しています。');
assert.doesNotMatch(JSON.stringify(l), /sk-secret|private|給与明細|account-alias/);
frame('subagent.complete', child, delegated);
frame('tool.complete', { tool_id: '7' }, '対応しています。');

const interim = { text: '調べます', turn_id: 'a', segment: 0, already_streamed: false };
frame('message.interim', interim, '対応しています。');
frame('message.interim', interim);
assert.equal(liveItem(l)?.status, '対応しています。');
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
frame('message.delta', { turn_id: 'a', segment: 2, offset: 0, text: '回答' }, '対応しています。');
frame('message.delta', { text: null });
frame('message.delta', { turn_id: 'a', segment: 2, offset: 2, text: '補足' });
assert.equal(l.text, '調べます\n\n🔍確認中\n\n回答\n\n補足');
assert.equal(liveItem(l)?.progress, undefined, 'the running turn stays expanded');
frame('tool.start', { name: 'tool_call', tool_id: '8', labels: [label] });
frame('subagent.tool', { ...child, tool_name: 'web_search' });
frame('message.complete', {});
assert.deepEqual(l.tools, []);
assert.deepEqual(l.subagents, []);
assert(l.done && !liveItem(l)?.live && !liveItem(l)?.status);
assert.equal(liveItem(l)?.text, l.text);
assert.deepEqual(liveItem(l)?.progress, { count: 2, answerStart: '調べます\n\n🔍確認中\n\n'.length });
assert.equal(l.text.slice(liveItem(l)?.progress?.answerStart), '回答\n\n補足');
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
frame('message.complete', {});
assert.deepEqual(liveItem(l)?.progress, { count: 2, answerStart: 'one\n\ntwo\n\n'.length });

// Joining after message.start may leave us with only an interim until the stored transcript loads.
const joined = frameTail([], 'joined', 'message.interim', interim, 10);
for (const text of [undefined, interim.text, '回答', '調べます\n\n回答']) {
  const end = completeTail(joined, 'joined', { text })[0];
  assert(end.t === 'live');
  const item = liveItem(end);
  assert(item);
  if (!text || text === interim.text) {
    assert.equal(item.progress, undefined);
    assert.equal(item.text, interim.text);
  } else {
    assert.deepEqual(item.progress, { count: 1, answerStart: '調べます\n\n'.length });
    assert.equal(item.text, '調べます\n\n回答');
  }
}
const stopped = completeTail(joined, 'joined', { status: 'interrupted', text: '停止' })[0];
assert(stopped.t === 'live' && !liveItem(stopped)?.progress);

const shown = { text: workspace, since: 100 };
assert.equal(steadyStatus(shown, testing, 200).wakeAt, 1100);
assert.deepEqual(steadyStatus(shown, 'Web で情報を探しています。', 1100), { text: 'Web で情報を探しています。', since: 1100 });
assert.equal(steadyStatus(shown, '対応しています。', 200).wakeAt, 1100);
assert.equal(steadyStatus(shown, '対応しています。', 1300).wakeAt, 2000);
assert.deepEqual(steadyStatus(shown, testing, 1400), { text: testing, since: 1400 });
assert.deepEqual(steadyStatus(shown, workspace, 1400), shown);

let tail: Tail[] = [];
assert.equal(frameTail(tail, 'first', 'status.update', { kind: 'compacted' }, 0), tail);
assert.equal(frameTail(tail, undefined, 'subagent.start', {}, 0), tail);
for (const id of ['first', 'second', 'third']) tail = frameTail(tail, id, 'message.start', {}, 1);
tail = completeTail(tail, 'third');
assert.equal(frameTail(tail, undefined, 'subagent.start', {}, 2), tail);
tail = frameTail(tail, 'second', 'subagent.start', {}, 2);
assert.deepEqual(tail.map((x) => x.t === 'live' && liveItem(x)?.status), ['対応しています。', delegated, undefined]);
assert(tail[2].t === 'live' && liveItem(tail[2]) === null);
assert.deepEqual(completeTail(tail, 'second').map((x) => x.t === 'live' && x.done), [false, true, true]);
const now = new Date(2026, 5, 2), timestamp = now.getTime() / 1000;
const hidden = [{ role: 'assistant', reasoning: 'private', text: ' ', timestamp: timestamp - 1 },
  { role: 'assistant', tool_calls: [{ id: '1' }], timestamp: timestamp - 1 }, { role: 'tool', text: 'private', timestamp: timestamp - 1 }];
assert.deepEqual(buildChatItems(hidden, now), []);
assert.deepEqual(buildChatItems([...hidden, { role: 'assistant', row_id: 4, text: '回答', timestamp }], now), [
  { kind: 'day', key: 'day:4', label: '今日' }, { kind: 'bot', key: '4', ts: timestamp, text: '回答' },
]);

// Stored rows, including a reply crossing midnight. Only visible assistant messages count, never paragraphs.
const answer = '回答\n\n| 日 |\n| -- |\n| 1 |';
const turn = [
  { role: 'user', text: '質問', timestamp: timestamp - 180 },
  { role: 'assistant', text: '調べます', timestamp: timestamp - 120 },
  ...hidden,
  { role: 'assistant', content: [{ type: 'text', text: '🔍確認中' }], timestamp: timestamp - 1 },
  { role: 'assistant', text: answer, timestamp: timestamp + 3 },
];
const stored = buildChatItems([...turn, { role: 'user', text: '次' }, { role: 'assistant', text: answer }], now)
  .filter(item => item.kind === 'bot');
assert.equal(stored.length, 2);
assert.deepEqual(stored[0].progress, { count: 2, answerStart: '調べます\n\n🔍確認中\n\n'.length, seconds: 183 });
assert.equal(stored[0].text, '調べます\n\n🔍確認中\n\n' + answer);
assert.equal(stored[1].progress, undefined);
const paged = buildChatItems(turn.slice(1), now).find(item => item.kind === 'bot');
assert.deepEqual(paged?.progress, { count: 2, answerStart: '調べます\n\n🔍確認中\n\n'.length });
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
