import assert from 'node:assert/strict';
import * as A from '../src/features/chat/logic/api';
import { highlight, mergeSessions, normalizeHttpSession, snippetParts } from '../src/features/chat/logic/history';
import { moveHit, threadHits } from '../src/features/chat/logic/thread-search';
import { buildRows } from '../src/features/chat/thread/rows';

assert.deepEqual(highlight('㍿ＡＢＣ例', 'abc'), [
  { text: '㍿', hit: false }, { text: 'ＡＢＣ', hit: true }, { text: '例', hit: false },
]);
assert.deepEqual(snippetParts('>>>[**検索**](https://example.org)<<<', '別'), [{ text: '検索', hit: true }]);

const markedTexts = (raw: string, query: string) => snippetParts(raw, query).filter(p => p.hit).map(p => p.text);
assert.deepEqual(markedTexts('Use `*.ts` here', '*.ts'), ['*.ts']);
assert.deepEqual(markedTexts('[公式](https://example.org)', 'example.org'), ['example.org']);
assert.deepEqual(markedTexts('[>>>公式](https://example.org<<<) and >>>別<<<', '別'), ['公式 https://example.org', '別']);
assert.equal(snippetParts('Error:\\n# Details', 'Details').map(p => p.text).join(''), 'Error: Details');
const path = 'C:\\Program Files\\nodejs\\tools';
assert.equal(snippetParts(path, 'nodejs', 24).map(p => p.text).join(''), path);
assert.deepEqual(markedTexts(path, 'nodejs'), ['nodejs']);
const start = performance.now();
assert.deepEqual(markedTexts('start' + '\\n'.repeat(20_000) + 'target', 'target'), ['target']);
assert(performance.now() - start < 100, 'Markdown cleanup should not rescan blank lines');
const links = performance.now();
assert.deepEqual(markedTexts('[x](\\n'.repeat(12_500) + 'target', 'target'), ['target']);
assert.deepEqual(markedTexts('[x]('.repeat(12_500) + 'target', 'target'), ['target']);
assert(performance.now() - links < 100, 'Unclosed links should not rescan the rest of the text');
assert.deepEqual(markedTexts('C:\\Program Files (x86)\\resources\\README', 'resources'), ['resources']);
assert.deepEqual(markedTexts('src\\router.ts', 'router'), ['router']);
assert.deepEqual(markedTexts('[2025. Release](url)', '2025'), ['2025']);

const { Segmenter } = Intl;
try {
  Object.assign(Intl, { Segmenter: undefined });
  const fallback = await import('../src/features/chat/logic/history.ts?fallback');
  const england = '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}';
  const tail = 'a'.repeat(31) + england;
  assert.equal(fallback.snippetParts(`hit${tail}x`, 'hit').at(-1)?.text, `${tail}…`);
} finally {
  Object.assign(Intl, { Segmenter });
}

const session = (id: string, title = id) => normalizeHttpSession({ id, title });
const head = [session('a'), session('b')];
const merged = mergeSessions(head, [session('b', 'old'), session('c'), session('c')], true);
assert.deepEqual(merged, [...head, session('c')]);
assert.deepEqual(mergeSessions(merged, [session('b', 'updated'), session('a')], false), [session('b', 'updated'), session('a')]);

const paths: URL[] = [];
function fake(reply: (url: URL) => unknown, live = [{ id: '0', running: true }]) {
  return {
    async requestJson(path: string) {
      const url = new URL(path, 'https://example.org');
      paths.push(url);
      assert.equal(url.searchParams.get('profile'), A.chatProfile());
      return reply(url);
    },
    async readRpc() { return { sessions: live }; },
  } as unknown as A.ChatTransport;
}
const rows = Array.from({ length: 50 }, (_, i) => ({ id: String(i), running: false }));
const page = async (sessions: unknown[], total?: number) => A.listSessions(fake(() => ({ sessions, total })), { offset: 50, archived: true });
const full = await page(rows);
assert.equal(paths[0].pathname, '/api/sessions');
assert.equal(paths[0].searchParams.get('offset'), '50');
assert.equal(paths[0].searchParams.get('archived'), 'only');
assert.equal(paths[0].searchParams.get('limit'), '50');
assert.equal(full.hasMore, true);
assert.equal(full.rows[0].running, true);
assert.equal((await page(rows.slice(1), 200)).hasMore, false);
assert.equal((await page(rows, 100)).hasMore, false);
assert.equal((await page(rows, 101)).hasMore, true);
const pins = [...rows, { id: 'pin', pinned: true }];
const extra = await page(pins);
assert.equal(extra.hasMore, true);
assert.equal(extra.count, 50);
assert.equal(extra.rows.at(-1)?.pinned, true);
assert.equal((await page(pins, 100)).hasMore, false);
assert.equal((await page(pins, 150)).hasMore, true);
const dirty = await page([...rows.slice(1), {}]);
assert.equal(dirty.rows.length, 49);
assert.equal(dirty.count, 50);
assert.equal(dirty.hasMore, true);

// Refresh the full raw window after a deletion on another device, including a duplicate across pages.
const history = Array.from({ length: 150 }, (_, i) => session(String(i)));
const remaining = history.filter((r) => r.id !== '120');
remaining[100] = remaining[99];
const calls: number[][] = [];
const server = fake((url) => {
  const start = Number(url.searchParams.get('offset')), limit = Number(url.searchParams.get('limit'));
  calls.push([start, limit]);
  return { sessions: remaining.slice(start, start + limit), total: remaining.length };
});
const refreshed = await A.listSessions(server, { size: history.length });
assert.deepEqual(calls, [[0, 100], [100, 50]]);
const replaced = mergeSessions(history, refreshed.rows, false);
assert.equal(replaced.some((r) => r.id === '120'), false);
assert.equal(replaced.length, 148);
assert.equal(refreshed.count, 149);
assert.equal(refreshed.hasMore, false);
remaining.push(session('150'));
const grown = await A.listSessions(server, { size: refreshed.count });
assert.deepEqual(calls.slice(-2), [[0, 100], [100, 49]]);
assert.equal(grown.hasMore, true);
assert.deepEqual((await A.listSessions(server, { offset: grown.count })).rows.map((r) => r.id), ['150']);

await A.searchSessions(fake(() => ({ results: [] })), ' A&B ');
const search = paths.at(-1)!;
assert.equal(search.pathname, '/api/sessions/search');
assert.equal(search.searchParams.get('limit'), '100');
assert.equal(search.searchParams.get('q'), 'A&B');
assert.equal(search.searchParams.has('offset'), false);
const attach = fake(() => { throw Error('No HTTP session'); }, rows.map((r) => ({ ...r, title: `Title ${r.id}` })));
assert.equal((await A.listSessions(attach)).hasMore, false);
assert.deepEqual((await A.searchSessions(attach, 'TITLE 42')).map((r) => r.id), ['42']);

const entry = { row_id: 17, preview: 'ＡＢＣ', timestamp: 123 };
const cursors: number[] = [];
const timeline = await A.searchTimeline(fake((url) => {
  assert.equal(url.pathname, '/api/sessions/a%2Fb/timeline');
  const cursor = Number(url.searchParams.get('after_row_id'));
  cursors.push(cursor);
  return {
    entries: cursor ? [] : [entry, { ...entry, row_id: 0 }, { ...entry, preview: 'other' }],
    pagination: { has_more: true, next_cursor: cursor + 10 },
  };
}), 'a/b', 'abc');
assert.deepEqual(cursors, [0, 10, 20, 30, 40]);
assert.deepEqual(timeline, { entries: [entry], truncated: true });
const final = await A.searchTimeline(fake(() => ({ entries: [entry], pagination: { has_more: false } })), 's', ' ');
assert.deepEqual(final, { entries: [], truncated: false });
const around = await A.messagesAround(fake((url) => {
  assert.equal(url.pathname, '/api/sessions/s/messages/around');
  assert.equal(url.searchParams.get('row_id'), '17');
  return { messages: [
    { role: 'user', id: 17, content: 'hidden model frame', display_content: entry.preview },
    { role: 'assistant', id: 18, content: [{ text: 'Abc abc' }], reasoning: 'hidden' },
    { role: 'tool', id: 19, content: 'hidden' },
    { role: 'system', id: 20, content: 'hidden' },
    { role: 'user', id: 21, display_kind: 'hidden', content: 'hidden scaffold' },
    { role: 'assistant', id: 22, display_kind: 'hidden', content: 'hidden summary' },
  ] };
}), 's', entry);
const data = buildRows(around, new Map()).reverse();
const hits = threadHits(data, ' ａBC ');
assert.deepEqual(hits, ['turn:row:18', 'row:17']);
assert.deepEqual(threadHits(data, 'hidden'), []);
assert.deepEqual(threadHits(data, '　 '), []);
assert.equal(moveHit(hits, hits[1], 1), hits[0]);
assert.equal(moveHit(hits, hits[0], -1), hits[1]);
assert.equal(moveHit([], undefined, 1), undefined);
await assert.rejects(A.messagesAround(fake(() => { throw Error('Gateway HTTP 404'); }), 's', entry), /圧縮/);
await assert.rejects(A.messagesAround(attach, 's', entry), /この接続/);
await assert.rejects(A.searchTimeline(attach, 's', 'q'), /この接続/);
await assert.rejects(A.messagesAround(attach, 's', { ...entry, row_id: -1 }), /位置/);
console.log('history search: paging, pins, live fallback, thread hits, timeline and around passed');
