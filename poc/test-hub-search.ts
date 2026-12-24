// bun poc/test-hub-search.ts — 横断検索の対象・順序・強調と非同期処理
import assert from 'node:assert/strict';
import { matchesQuery } from '../src/hermes/connectors/connectors-format';
import { highlight, normalizeHttpSession, snippetParts } from '../src/features/chat/logic/history';
import { chatResult, FILTERS, searchGeneration, searchSections, shouldLoadConnectors, type Result } from '../src/features/hub/search-logic';
import { limitedSearch, searchAgents, type ChatHit } from '../src/features/bots/search-logic';
import type { ProfileRow } from '../src/hermes/transport/client';
import type { SessionSummary } from '../src/features/chat/logic/history';

assert.deepEqual(FILTERS, { all: 'すべて', agents: 'Agents', connectors: 'Connectors' });
assert.deepEqual(Object.keys(FILTERS), ['all', 'agents', 'connectors']);

assert(matchesQuery('　ｂＯｔ  ', 'My Bot'));
assert(matchesQuery('ボット', 'ﾎﾞｯﾄ'));
for (const query of ['', ' \t　']) assert(!shouldLoadConnectors(true, query, 'all'));
assert(!shouldLoadConnectors(true, 'a', 'agents'));
assert(!shouldLoadConnectors(false, 'a', 'all'));
for (const category of ['all', 'connectors'] as const) assert(shouldLoadConnectors(true, 'a', category));

const data: Result[] = Array.from({ length: 8 }, (_, i) => ({ key: String(i), title: 'Agent', icon: 'face', target: { profile: String(i) } }));
const results = { agents: { data, warning: '一部失敗' }, connectors: { data: [] } };
assert.deepEqual(searchSections('all', '　', results), { status: 'idle', sections: [], warning: '' });
const all = searchSections('all', 'Agent', results);
assert.equal(all.status, 'results');
assert.deepEqual(all.sections.map(s => s.title), ['Agents とグループ', '機能と設定']);
assert.deepEqual(all.sections[0].data, data.slice(0, 5));
assert.equal(all.warning, '一部失敗');
assert.deepEqual(searchSections('agents', 'Agent', results).sections[0].data, data);
assert.deepEqual(searchSections('agents', 'zzz', { agents: { data: [], loading: true }, connectors: { data: [] } }), { status: 'loading', sections: [], warning: '' });
assert.equal(searchSections('connectors', 'APIキー', results).sections[0].data[0].target, 'ApiKeys');
assert.equal(searchSections('agents', 'Agents', results).sections.some(s => s.title === '機能と設定' && s.data.some(r => r.target === 'home')), true);
const offline = { data: [], warning: 'オフライン' };
const disconnected = { agents: offline, connectors: offline };
assert.deepEqual(searchSections('all', 'xyz', disconnected), { status: 'empty', sections: [], warning: 'オフライン' });
const local = searchSections('all', '設定', disconnected);
assert.equal(local.status, 'results');
assert.equal(local.warning, offline.warning);
assert.deepEqual(local.sections.map(s => s.title), ['機能と設定']);
assert.equal(searchSections('all', 'xyz', { ...disconnected, agents: { data: [], loading: true } }).status, 'loading');
for (const [q, target] of [
  ['使用状況', 'limits'], [' Rate Limits ', 'limits'], ['ＡＰＩキー', 'ApiKeys'],
  ['inbox', 'inbox'], ['受信トレイ', 'inbox'], ['Agents', 'home'], ['ボット', 'home'], ['チーム', 'home'],
  ['Kanban', 'board'], ['カンバン', 'board'], ['タスク', 'board'], ['今日', 'today'], ['ルーティン', 'today'],
  ['連携', 'connect'], ['設定', 'setup'], ['利用枠', 'limits'],
]) {
  assert(searchSections('all', q, results).sections.at(-1)?.data.some(r => r.target === target), `${q} -> ${target}`);
}
// Every feature remains reachable from HubSearch even when it is not pinned.
for (const [q, target] of [['チーム', 'home'], ['今日', 'today'], ['タスク', 'board'], ['受信トレイ', 'inbox'], ['連携', 'connect'], ['利用枠', 'limits'], ['設定', 'setup']]) {
  const empty = { agents: { data: [] }, connectors: { data: [] } };
  assert(searchSections('all', q, empty).sections.some(s => s.data.some(r => r.target === target)), `reachable ${q}`);
}
const kanbanShortcut = searchSections('all', 'Kanban', disconnected).sections.at(-1)?.data.find(r => r.target === 'board');
assert.deepEqual(kanbanShortcut, { key: 'shortcut:board', target: 'board', title: 'タスク', icon: 'clipboard-list' });
assert.equal(searchSections('connectors', 'Kanban', results).sections.some(s => s.data.some(r => r.target === 'board')), false);
assert.equal(searchSections('agents', 'Kanban', results).sections.some(s => s.data.some(r => r.target === 'board')), false);
assert.deepEqual(snippetParts('...a\n>>>答え<<<...', '別'), [
  { text: '…a ', hit: false }, { text: '答え', hit: true }, { text: '…', hit: false },
]);
assert.deepEqual(snippetParts('A+B', 'a+b'), [{ text: 'A+B', hit: true }]);

for (const [text, query] of [['ＡＢＣ', 'abc'], ['abc', 'ＡＢＣ'], ['ﾎﾞｯﾄ', 'ボット'], ['㍿', '株式会社'], ['ΟΣ', 'ΟΣ'], ['ㄱㅏ', '가']]) {
  assert(matchesQuery(query, text));
  assert.deepEqual(highlight(`🎵${text}!`, query).filter(p => p.hit), [{ text, hit: true }]);
  assert.deepEqual(snippetParts(text, query), [{ text, hit: true }]);
}
const clean = snippetParts('# 見出し\n- **本文**\\n1. [説明](url)\\r\\n| `コード` |\\tC:\\new\\test', '本文');
assert.equal(clean.map(p => p.text).join(''), '見出し 本文 説明 コード C:\\new\\test');
const family = '👨‍👩‍👧‍👦', accent = 'e\u0301';
assert.deepEqual(snippetParts(`答え${family.repeat(20)}**>>>答え<<<**${accent.repeat(45)}`, '答え'), [
  { text: `…${family.repeat(12)}`, hit: false }, { text: '答え', hit: true }, { text: `${accent.repeat(32)}…`, hit: false },
]);
assert.deepEqual(snippetParts('>>>e<<<\u0301', 'e'), [{ text: accent, hit: true }]);
assert.deepEqual(snippetParts('長い文章ＡＢＣ', 'abc', 0), [{ text: '…', hit: false }, { text: 'ＡＢＣ', hit: true }]);
const agentRow = { name: 'default', path: 'default', is_default: true,
  canonical_session: { id: 'main', resolved_id: 'main-tip', message_count: 1 } } as ProfileRow;
const agent = searchAgents([agentRow])[0];
assert(agent);
const hit = (row: SessionSummary, extra: Partial<ChatHit> = {}): ChatHit =>
  ({ key: `${agent.row.name}:main`, agent, kind: 'main', row, archived: false, ...extra });
const session = normalizeHttpSession({ id: 'a', title: ' ', snippet: '**>>>答え<<<**' });
const untitled = chatResult(hit(session, { kind: 'side', sessionId: 'a' }), '答え');
assert.equal(untitled.title, '答え');
assert.equal(untitled.snippet, undefined);
assert.deepEqual(untitled.target, { profile: 'default', sessionId: 'a', searchQuery: '答え' });
const mainInternal = chatResult(hit({ ...session, title: 'Bot Chat' }), '答え');
assert.equal(mainInternal.title, 'メインチャット');
assert.equal(mainInternal.snippet, session.preview);
assert.deepEqual(mainInternal.target, { profile: 'default', searchQuery: '答え' });
const pinned = chatResult(hit({ ...session, pinned: true, preview: '前'.repeat(30) + '答え' }, { kind: 'side', sessionId: 'a', archived: true }), '答え');
assert.deepEqual(pinned.titleParts, [{ text: '…前前前前前前', hit: false }, { text: '答え', hit: true }]);
assert.equal(pinned.snippet, undefined);
assert.equal(pinned.subtitle, 'default・アーカイブ・ピン留め');
assert.deepEqual(pinned.target, { profile: 'default', sessionId: 'a', searchQuery: '答え' });
assert.equal(chatResult(hit({ ...session, title: '会話' }), '答え').snippet, session.preview);
const mainHit = chatResult(hit({ ...session, id: 'main-tip', title: 'メイン' }), '  ');
assert.deepEqual(mainHit.target, { profile: 'default' });
assert.equal('sessionId' in (mainHit.target as object), false);

const run = limitedSearch(3), generation = searchGeneration();
let peak = 0, active = 0;
const calls: number[] = [];
async function load(i: number) {
  calls.push(i);
  peak = Math.max(peak, ++active);
  await Bun.sleep(8 - i);
  active--;
  if (i === 4) throw Error('失敗');
  return i * 2;
}
const old = generation.start();
const stale = run([0, 1, 2, 3], load, old).then(rows => old() ? rows : null);
const current = generation.start();
const settled = await run([4, 5, 6, 7], load, current);
assert.equal(await stale, null);
assert(!calls.includes(3));
assert.equal(peak, 3);
assert.deepEqual(settled.map(r => r.status === 'fulfilled' ? r.value : 'error'), ['error', 10, 12, 14]);
assert(current());
generation.cancel();
assert(!current());
console.log('OK: ハブの横断検索');
