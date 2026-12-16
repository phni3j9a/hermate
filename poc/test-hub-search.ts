// bun poc/test-hub-search.ts — 横断検索の対象・順序・強調と非同期処理
import assert from 'node:assert/strict';
import { matchesQuery } from '../src/hermes/connectors/connectors-format';
import { snippetParts } from '../src/features/chat/logic/history';
import { limitedSearch, searchGeneration, searchSections, shouldLoadConnectors, type Result } from '../src/features/hub/search-logic';

assert(matchesQuery('　ｂＯｔ  ', 'My Bot'));
assert(matchesQuery('ボット', 'ﾎﾞｯﾄ'));
for (const query of ['', ' \t　']) assert(!shouldLoadConnectors(true, query, 'all'));
for (const category of ['chat', 'bots'] as const) assert(!shouldLoadConnectors(true, 'a', category));
assert(!shouldLoadConnectors(false, 'a', 'all'));
for (const category of ['all', 'connectors'] as const) assert(shouldLoadConnectors(true, 'a', category));

const data: Result[] = Array.from({ length: 8 }, (_, i) => ({ key: String(i), title: 'Bot', icon: 'face', target: { profile: String(i) } }));
const results = { bots: { data, warning: '一部失敗' }, chat: { data: [], loading: true }, connectors: { data: [] } };
assert.deepEqual(searchSections('all', '　', results), []);
const all = searchSections('all', 'BOT', results);
assert.deepEqual(all.map(s => s.title), ['チャット', 'ボットとグループ', 'コネクタ', '機能と設定']);
assert(all[0].loading);
assert.deepEqual(all[1].data, data.slice(0, 5));
assert.equal(all[1].warning, '一部失敗');
assert.deepEqual(searchSections('bots', 'Bot', results)[0].data, data);
assert.equal(searchSections('chat', 'Bot', results).length, 1);
assert.equal(searchSections('connectors', 'APIキー', results)[1].data[0].target, 'ApiKeys');
for (const [q, target] of [['使用状況', 'rateLimits'], [' Rate Limits ', 'rateLimits'], ['ＡＰＩキー', 'ApiKeys'], ['inbox', 'Inbox'], ['アーカイブ', 'Archive']]) {
  assert(searchSections('all', q, results).at(-1)?.data.some(r => r.target === target));
}
assert.deepEqual(snippetParts('...a\n>>>答え<<<...', '別'), [
  { text: '…a ', hit: false }, { text: '答え', hit: true }, { text: '…', hit: false },
]);
assert.deepEqual(snippetParts('A+B', 'a+b'), [{ text: 'A+B', hit: true }]);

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
