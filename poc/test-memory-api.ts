// bun poc/test-memory-api.ts — memory graph/node/limits API, error mapping, unsupported/404
// disambiguation, document load/save contract, id-after-save, the test-profile HTTP write
// guard and the demo backend round-trip (including over-limit saves); no network.
import assert from 'node:assert/strict';
import { DemoBackend, buildSkillEdges, memorySkillEdges, tokenizeLikeServer } from '../src/hermes/demo/backend';
import { memoryFixtures } from '../src/hermes/demo/data';
import { DocumentSaveError, MAX_SAVE_FAILURE_CHARS, saveFailureText } from '../src/features/documents/document-logic';
import {
  DEFAULT_MEMORY_LIMITS, MEMORY_BODY_PREVIEW_LIMIT, buildMemoryEntries, layoutMemoryGraph,
  memoryEntryForNodeId, memoryFileTotalChars, resolveMemoryNodeIdAfterSave,
} from '../src/features/memory/memory-logic';
import {
  MEMORY_SAVE_UNRESOLVED_TEXT, MemoryUnavailable, fetchMemoryEntry, fetchMemoryGraph,
  fetchMemoryLimits, formatMemorySaveError, loadMemoryDocument, loadMemoryGraph, memoryConfigPath,
  memoryGraphPath, memoryNodePath, memoryNodeWritePath, normalizeMemoryGraph, parseMemoryLimits,
  reconcileMemorySave, resolveMemorySaveOrThrow, saveMemoryDocument, saveMemoryEntry, type MemoryClient,
} from '../src/hermes/bots/memory-api';
import { GatewaySession } from '../src/hermes/transport/session';
import { HermesClient, isTestHttpWrite, TEST_PROFILE } from '../src/hermes/transport/client';

// ---------------------------------------------------------------- paths
assert.equal(memoryGraphPath('default'), '/api/learning/graph?profile=default');
assert.equal(memoryGraphPath('a b/星?'), `/api/learning/graph?profile=${encodeURIComponent('a b/星?')}`);
assert.equal(memoryNodePath('default', 'memory:memory:0:abc123'),
  `/api/learning/node?id=${encodeURIComponent('memory:memory:0:abc123')}&profile=default`);
assert.equal(memoryNodePath('a b', 'id/x?'), `/api/learning/node?id=${encodeURIComponent('id/x?')}&profile=${encodeURIComponent('a b')}`);
assert.equal(memoryNodeWritePath('default'), '/api/learning/node?profile=default');
assert.equal(memoryNodeWritePath('研究/係 1'), `/api/learning/node?profile=${encodeURIComponent('研究/係 1')}`);
assert.equal(memoryConfigPath('default'), '/api/config?profile=default');
assert.equal(memoryConfigPath('a?b'), `/api/config?profile=${encodeURIComponent('a?b')}`);

// ---------------------------------------------------------------- fake client helper
type Call = { path: string; init?: RequestInit };
function fake(handler: (path: string, init?: RequestInit) => unknown, opts: { devAttach?: boolean } = {}) {
  const calls: Call[] = [];
  const client: MemoryClient = {
    getSnapshot: () => ({ devAttach: !!opts.devAttach }),
    requestJson: async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return await handler(path, init) as T;
    },
  };
  return { client, calls };
}
const httpError = (status: number, detail?: string) =>
  Object.assign(Error(`Gateway HTTP ${status}`), { status, ...(detail !== undefined ? { detail } : {}) });

// ---------------------------------------------------------------- graph fetch + defensive normalization
const rawGraph = {
  nodes: [
    { id: 'skill-b', label: 'Skill B', kind: 'skill', category: 'research', useCount: 3 },
    { id: 'skill-a', label: 'Skill A', kind: 'skill' },
    { id: 'memory:memory:0:aaa', label: 'M0', kind: 'memory', memorySource: 'memory' },
    { id: 'memory:profile:1:bbb', label: 'U0', kind: 'memory', memorySource: 'profile' },
    { id: 'memory:memory:2:ccc', label: 'M2', kind: 'memory', memorySource: 'memory' },
    { id: 'mystery', label: '?', kind: 'weird' },
    { id: 'memory:profile:2', label: 'fallback src', kind: 'memory' },
    { id: 'no-label', label: 5, kind: 'skill', category: 7, useCount: 'x' },
    { id: 'skill-a', label: 'dup', kind: 'skill' },
    { id: 1 },
    null,
  ],
  edges: [
    { source: 'skill-a', target: 'skill-b' },
    { source: 'skill-b', target: 'skill-a' },
    { source: 'skill-a', target: 'skill-a' },
    { source: 'skill-a', target: 'ghost' },
    { source: 'memory:memory:0:aaa', target: 'skill-b' },
    { source: 'memory:memory:0:aaa', target: 'skill-b' },
    { source: 1, target: 'skill-a' },
    null,
  ],
  memory: [
    { source: 'memory', title: 'M0', body: 'body 0', fingerprint: 'aaa' },
    { source: 'profile', title: 'U0', body: 'body 1', fingerprint: 'bbb' },
    { source: 'bogus', title: 'x', body: 'x' },
    { source: 'memory', title: 'M2', body: 'body 2', fingerprint: '' },
    null,
    { source: 'profile', title: 'no body', body: 42, fingerprint: 'ccc' },
  ],
};
{
  const { client, calls } = fake(() => rawGraph);
  const graph = await fetchMemoryGraph(client, 'default');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/learning/graph?profile=default');
  assert.equal(calls[0].init?.method ?? 'GET', 'GET');
  assert.deepEqual(graph.nodes.map((node) => [node.id, node.kind, node.memorySource]), [
    ['skill-b', 'skill', null],
    ['skill-a', 'skill', null],
    ['memory:memory:0:aaa', 'memory', 'memory'],
    ['memory:profile:1:bbb', 'memory', 'profile'],
    ['memory:memory:2:ccc', 'memory', 'memory'],
    ['mystery', 'other', null],
    ['memory:profile:2', 'memory', 'profile'],
    ['no-label', 'skill', null],
  ]);
  assert.deepEqual(graph.nodes[7], {
    id: 'no-label', label: '', kind: 'skill', memorySource: null, category: null, useCount: 0,
    timestamp: null, state: 'active', createdBy: null, pinned: false,
  });
  assert.deepEqual(graph.edges, [
    { source: 'skill-a', target: 'skill-b' },
    { source: 'memory:memory:0:aaa', target: 'skill-b' },
  ]);
  assert.equal(graph.hasMemoryCards, true);
  assert.deepEqual(graph.cards.map((card) => [card.index, card.source, card.title, card.body, card.bodyComplete, card.fingerprint]), [
    [0, 'memory', 'M0', 'body 0', true, 'aaa'],
    [1, 'profile', 'U0', 'body 1', true, 'bbb'],
    [3, 'memory', 'M2', 'body 2', true, null],
    [5, 'profile', 'no body', '', false, 'ccc'],
  ]);
  // the normalized payload feeds entry matching / totals / layout directly
  const entries = buildMemoryEntries(graph);
  assert.deepEqual(entries.map((e) => [e.number, e.source, e.globalIndex, e.nodeId]), [
    [1, 'memory', 0, 'memory:memory:0:aaa'],
    [2, 'memory', 3, null], // no matching node (fingerprint mismatch is not label-matched)
    [3, 'profile', 1, 'memory:profile:1:bbb'],
    [4, 'profile', 5, null],
  ]);
  // memory cards exist at indices 0 and 3 but a node points at card index 2 → incomplete cards, total unknown
  assert.equal(memoryFileTotalChars(graph, 'memory'), null);
  assert.equal(layoutMemoryGraph(graph, 320).visible, true);
}
// invalid graph payloads are ordinary errors (not MemoryUnavailable); missing memory array means unknown totals
for (const raw of [null, undefined, [], {}, { nodes: {} }, 'text', 42]) {
  assert.throws(() => normalizeMemoryGraph(raw), (e: unknown) => e instanceof Error && !(e instanceof MemoryUnavailable), JSON.stringify(raw));
}
{
  const graph = normalizeMemoryGraph({ nodes: [{ id: 'skill-a', kind: 'skill' }] });
  assert.equal(graph.hasMemoryCards, false);
  assert.deepEqual(graph.cards, []);
  assert.deepEqual(graph.edges, []);
}
// preview completeness is measured in code points (emoji: 600 chars = 1,200 UTF-16 units, still complete)
{
  const complete = normalizeMemoryGraph({ nodes: [], edges: [], memory: [{ source: 'memory', title: 'e', body: '😀'.repeat(600), fingerprint: 'e' }] });
  assert.equal(complete.cards[0].bodyComplete, true);
  const truncated = normalizeMemoryGraph({ nodes: [], edges: [], memory: [{ source: 'memory', title: 'e', body: '😀'.repeat(1200), fingerprint: 'e' }] });
  assert.equal(truncated.cards[0].bodyComplete, false);
}
{
  const { client } = fake(() => ({ nodes: [], edges: [], memory: [] }));
  const graph = await fetchMemoryGraph(client, 'default');
  assert.equal(graph.hasMemoryCards, true);
  assert.deepEqual(graph.cards, []);
}

// ---------------------------------------------------------------- unsupported gateways vs route-level 404s
for (const act of [
  (c: MemoryClient) => fetchMemoryGraph(c, 'default'),
  (c: MemoryClient) => fetchMemoryEntry(c, 'default', 'memory:memory:0:abc'),
  (c: MemoryClient) => saveMemoryEntry(c, 'default', 'memory:memory:0:abc', 'text'),
]) {
  const { client, calls } = fake(() => { throw Error('should not request'); }, { devAttach: true });
  await assert.rejects(act(client), MemoryUnavailable);
  assert.equal(calls.length, 0, 'dev-attach sends no HTTP request');
}
const unsupportedErrors = [
  Error('No HTTP session'),
  httpError(404),
  httpError(404, 'Not Found'),
  httpError(405),
  httpError(501),
  new SyntaxError('Unexpected token \'<\', "<!doctype "... is not valid JSON'),
  Error('JSON Parse error: Unexpected identifier "<"'),
];
for (const error of unsupportedErrors) {
  const { client: g } = fake(() => { throw error; });
  await assert.rejects(fetchMemoryGraph(g, 'default'), MemoryUnavailable, `graph ${String(error)}`);
  const { client: n } = fake(() => { throw error; });
  await assert.rejects(fetchMemoryEntry(n, 'default', 'memory:memory:0:abc'), MemoryUnavailable, `node ${String(error)}`);
  const { client: s } = fake(() => { throw error; });
  await assert.rejects(saveMemoryEntry(s, 'default', 'memory:memory:0:abc', 'x'), MemoryUnavailable, `save ${String(error)}`);
  const { client: l } = fake(() => { throw error; });
  assert.deepEqual(await loadMemoryDocument(l, 'default', 'memory:memory:0:abc'), { unsupported: true });
  const { client: sd } = fake(() => { throw error; });
  await assert.rejects(saveMemoryDocument(sd, 'default', 'memory:memory:0:abc', 'x'),
    (e: unknown) => e instanceof DocumentSaveError && /メモリーの保存に対応していません/.test(e.message));
}
// Hermes adds a specific detail to every 404 it owns: unknown profile / stale memory / missing skill / file
const detailed404s: [string, RegExp][] = [
  ["Profile 'gone' does not exist.", /保存できませんでした/],
  ['memory node id is stale — refresh the graph', /項目が古くなっています/],
  ["skill 'demo-notes' not found", /スキルが見つかりません/],
  ['MEMORY.md not found', /メモリーファイルが見つかりません/],
];
for (const [detail, saveSummary] of detailed404s) {
  const error = httpError(404, detail);
  const { client: g } = fake(() => { throw error; });
  await assert.rejects(fetchMemoryGraph(g, 'default'), (e: unknown) => e === error, detail);
  const { client: n } = fake(() => { throw error; });
  await assert.rejects(fetchMemoryEntry(n, 'default', 'memory:memory:0:abc'), (e: unknown) => e === error, detail);
  const { client: s } = fake(() => { throw error; });
  await assert.rejects(saveMemoryEntry(s, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) => e === error, detail);
  const { client: l } = fake(() => { throw error; });
  await assert.rejects(loadMemoryDocument(l, 'default', 'memory:memory:0:abc'), (e: unknown) => e === error, detail);
  const { client: sd } = fake(() => { throw error; });
  await assert.rejects(saveMemoryDocument(sd, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.match(e.message, saveSummary);
    assert(e.message.includes(`\n${detail}`));
    return true;
  }, detail);
}
// other failures pass through untouched
for (const error of [
  httpError(500), httpError(400), Error('Network request failed'), Error('Test authority required'),
]) {
  const { client: g } = fake(() => { throw error; });
  await assert.rejects(fetchMemoryGraph(g, 'default'), (e: unknown) => e === error);
  const { client: n } = fake(() => { throw error; });
  await assert.rejects(fetchMemoryEntry(n, 'default', 'memory:memory:0:abc'), (e: unknown) => e === error);
  const { client: s } = fake(() => { throw error; });
  await assert.rejects(saveMemoryEntry(s, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) => e === error);
  const { client: sd } = fake(() => { throw error; });
  await assert.rejects(saveMemoryDocument(sd, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) => e === error);
}

// ---------------------------------------------------------------- config limits
assert.deepEqual(parseMemoryLimits({ memory: { memory_char_limit: 3000, user_char_limit: 900 } }), { memory: 3000, profile: 900 });
assert.deepEqual(parseMemoryLimits({ memory: { memory_char_limit: 2500 } }), { memory: 2500, profile: DEFAULT_MEMORY_LIMITS.profile });
assert.deepEqual(parseMemoryLimits({ memory: { user_char_limit: 999 } }), { memory: DEFAULT_MEMORY_LIMITS.memory, profile: 999 });
for (const raw of [
  null, undefined, {}, { memory: null }, { memory: [] }, { memory: {} },
  { memory: { memory_char_limit: 0, user_char_limit: -5 } },
  { memory: { memory_char_limit: '3000', user_char_limit: 900.5 } },
  { memory: { memory_char_limit: Number.NaN, user_char_limit: Infinity } },
  { memory: { memory_char_limit: true, user_char_limit: null } },
]) {
  assert.deepEqual(parseMemoryLimits(raw), DEFAULT_MEMORY_LIMITS, JSON.stringify(raw));
}
{
  const { client, calls } = fake(() => ({ memory: { memory_char_limit: 2600, user_char_limit: 1200 } }));
  assert.deepEqual(await fetchMemoryLimits(client, 'default'), { memory: 2600, profile: 1200 });
  assert.equal(calls[0].path, '/api/config?profile=default');
  assert.equal(calls[0].init?.method ?? 'GET', 'GET');
}
// config failures never break the screen
for (const error of [
  httpError(500), httpError(404, 'Not Found'), Error('Network request failed'), new SyntaxError('Unexpected token <'),
  Error('No HTTP session'),
]) {
  const { client } = fake(() => { throw error; });
  assert.deepEqual(await fetchMemoryLimits(client, 'default'), DEFAULT_MEMORY_LIMITS, String(error));
}
{
  const { client, calls } = fake(() => { throw Error('should not request'); }, { devAttach: true });
  assert.deepEqual(await fetchMemoryLimits(client, 'default'), DEFAULT_MEMORY_LIMITS);
  assert.equal(calls.length, 0);
}

// ---------------------------------------------------------------- graph load contract
{
  const { client, calls } = fake((path) => (path.startsWith('/api/config')
    ? { memory: { memory_char_limit: 3000, user_char_limit: 1000 } }
    : rawGraph));
  const loaded = await loadMemoryGraph(client, 'default');
  assert(!('unsupported' in loaded));
  if (!('unsupported' in loaded)) {
    assert.equal(loaded.graph.nodes.length, 8);
    assert.deepEqual(loaded.limits, { memory: 3000, profile: 1000 });
  }
  assert.equal(calls.length, 2);
}
for (const error of [httpError(404), httpError(405), httpError(501), new SyntaxError('Unexpected token <')]) {
  const { client } = fake(() => { throw error; });
  assert.deepEqual(await loadMemoryGraph(client, 'default'), { unsupported: true });
}
{
  const { client, calls } = fake(() => { throw new Error('should not request'); }, { devAttach: true });
  assert.deepEqual(await loadMemoryGraph(client, 'default'), { unsupported: true });
  assert.equal(calls.length, 0);
}
{
  const { client } = fake(() => ({ nodes: {} }));
  await assert.rejects(loadMemoryGraph(client, 'default'), (e: unknown) => e instanceof Error && !(e instanceof MemoryUnavailable));
}

// ---------------------------------------------------------------- node detail / save API
{
  const { client, calls } = fake(() => ({ ok: true, kind: 'memory', id: 'memory:memory:0:abc', label: '見出し', content: '全文' }));
  assert.deepEqual(await fetchMemoryEntry(client, 'default', 'memory:memory:0:abc'),
    { id: 'memory:memory:0:abc', kind: 'memory', label: '見出し', content: '全文' });
  assert.equal(calls[0].path, memoryNodePath('default', 'memory:memory:0:abc'));
  assert.equal(calls[0].init?.method ?? 'GET', 'GET');
}
for (const raw of [null, [], {}, { ok: true, content: 1 }, { ok: true, content: null }, { content: 'x' }, 'text']) {
  const { client } = fake(() => raw);
  await assert.rejects(fetchMemoryEntry(client, 'default', 'memory:memory:0:abc'),
    (e: unknown) => e instanceof Error && !(e instanceof MemoryUnavailable), JSON.stringify(raw));
}
{
  const { client } = fake(() => ({ ok: false, message: 'memory node id is stale — refresh the graph' }));
  await assert.rejects(fetchMemoryEntry(client, 'default', 'memory:memory:0:abc'), /stale/);
}
{
  const { client } = fake(() => ({ ok: true, content: '本文', id: 5, label: 7, kind: 'weird' }));
  assert.deepEqual(await fetchMemoryEntry(client, 'default', 'requested-id'),
    { id: 'requested-id', kind: 'other', label: '', content: '本文' });
}
{
  const { client } = fake(() => ({ ok: true }));
  await assert.rejects(fetchMemoryEntry(client, 'default', '   '), /Memory node id is required/);
  await assert.rejects(saveMemoryEntry(client, 'default', '', 'x'), /Memory node id is required/);
}

{
  const { client, calls } = fake(() => ({ ok: true, message: 'updated memory in MEMORY.md' }));
  const text = '一行目\n二行目';
  assert.deepEqual(await saveMemoryEntry(client, 'default', 'memory:memory:0:abc', text),
    { ok: true, id: null, message: 'updated memory in MEMORY.md' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/learning/node?profile=default');
  assert.equal(calls[0].init?.method, 'PUT');
  assert.equal(new Headers(calls[0].init?.headers).get('content-type'), 'application/json');
  const body = JSON.parse(String(calls[0].init?.body));
  assert.deepEqual(body, { id: 'memory:memory:0:abc', content: text, profile: 'default' });
  assert.deepEqual(Object.keys(body).sort(), ['content', 'id', 'profile']);
}
{
  const { client } = fake(() => ({ ok: true, id: 'memory:memory:0:newfp', message: 'updated' }));
  assert.deepEqual(await saveMemoryEntry(client, '研究/係 1', 'memory:memory:0:abc', 'x'),
    { ok: true, id: 'memory:memory:0:newfp', message: 'updated' });
}
for (const raw of [{ ok: false }, {}, { ok: 'true' }, { ok: 1 }, { success: true }, null, undefined, [], 'ok']) {
  const { client } = fake(() => raw);
  await assert.rejects(saveMemoryEntry(client, 'default', 'memory:memory:0:abc', 'x'),
    (e: unknown) => e instanceof Error && !(e instanceof MemoryUnavailable), JSON.stringify(raw));
}

// ---------------------------------------------------------------- save error mapping (plain Japanese + server text)
assert.equal(formatMemorySaveError(''), '');
assert.equal(formatMemorySaveError('   '), '');
{
  const detail = 'Replacement would put memory at 2,500/2,200 chars. Shorten the new content.';
  assert.equal(formatMemorySaveError(detail, { fileName: 'MEMORY.md', limit: 2200 }),
    `MEMORY.md の上限は 2,200 文字です。本文を短くしてください。\n${detail}`);
  // the server's own limit in the detail wins over a stale context limit
  assert.equal(formatMemorySaveError(detail, { fileName: 'MEMORY.md', limit: 9999 }),
    `MEMORY.md の上限は 2,200 文字です。本文を短くしてください。\n${detail}`);
  const userDetail = 'Replacement would put memory at 1,500/1,375 chars. Shorten the new content.';
  assert.equal(formatMemorySaveError(userDetail, { fileName: 'USER.md', limit: 1375 }),
    `USER.md の上限は 1,375 文字です。本文を短くしてください。\n${userDetail}`);
  assert.equal(formatMemorySaveError('over_budget', { fileName: 'USER.md', limit: 1375 }),
    'USER.md の上限は 1,375 文字です。本文を短くしてください。\nover_budget');
  assert.equal(formatMemorySaveError('over_budget'),
    '文字数の上限を超えています。本文を短くしてください。\nover_budget');
  assert.equal(formatMemorySaveError('Memory at 3,000/2,500 chars; too long', { fileName: 'MEMORY.md' }),
    'MEMORY.md の上限は 2,500 文字です。本文を短くしてください。\nMemory at 3,000/2,500 chars; too long');
}
for (const [detail, summary] of [
  ['empty memory — use delete to remove it', '本文が空です。内容を入力してください。'],
  ['memory node id is stale — refresh the graph', '項目が古くなっています。一覧を更新してからもう一度お試しください。'],
  ["bad memory node id: 'memory:x'", '項目を特定できませんでした。一覧を更新してからもう一度お試しください。'],
  ['MEMORY.md not found', 'メモリーファイルが見つかりません。'],
  ['USER.md not found', 'メモリーファイルが見つかりません。'],
  ["skill 'demo-notes' not found", 'スキルが見つかりません。'],
  ["SKILL.md missing for 'demo-notes'", 'スキルが見つかりません。'],
  ['Item not found', '項目が見つかりません。一覧を更新してからもう一度お試しください。'],
  ['Permission denied', 'この操作を行う権限がありません。'],
] as const) {
  assert.equal(formatMemorySaveError(detail), `${summary}\n${detail}`, detail);
}
{
  const detail = 'Security scan blocked this memory (dangerous): maybe a secret';
  assert.equal(formatMemorySaveError(`  ${detail}  `), `保存できませんでした。\n${detail}`);
}

// ---------------------------------------------------------------- load/save document contract + new id
{
  const { client } = fake(() => ({ ok: true, kind: 'memory', id: 'memory:memory:0:abc', label: 'x', content: '本文\n' }));
  assert.deepEqual(await loadMemoryDocument(client, 'default', 'memory:memory:0:abc'), { exists: true, text: '本文\n' });
}
{
  const { client } = fake(() => ({ ok: true, content: 3 }));
  await assert.rejects(loadMemoryDocument(client, 'default', 'memory:memory:0:abc'),
    (e: unknown) => e instanceof Error && !(e instanceof MemoryUnavailable));
}
{
  const { client, calls } = fake(() => ({ ok: true, message: 'updated memory in MEMORY.md' }));
  const text = '  新しい本文\n\n';
  assert.deepEqual(await saveMemoryDocument(client, 'default', 'memory:memory:0:abc', text),
    { exists: true, text: '新しい本文', id: null });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { id: 'memory:memory:0:abc', content: text, profile: 'default' });
}
{
  const { client } = fake(() => ({ ok: true, id: 'memory:memory:0:newid', message: 'updated' }));
  assert.deepEqual(await saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'x'),
    { exists: true, text: 'x', id: 'memory:memory:0:newid' });
}
{
  const detail = 'Replacement would put memory at 2,500/2,200 chars. Shorten the new content.';
  const { client } = fake(() => { throw httpError(400, detail); });
  await assert.rejects(saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.equal(e.message, `MEMORY.md の上限は 2,200 文字です。本文を短くしてください。\n${detail}`);
    return true;
  });
}
{
  const detail = 'Replacement would put memory at 1,500/1,375 chars. Shorten the new content.';
  const { client } = fake(() => { throw httpError(400, detail); });
  await assert.rejects(saveMemoryDocument(client, 'default', 'memory:profile:3:abc', 'x'), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.equal(e.message, `USER.md の上限は 1,375 文字です。本文を短くしてください。\n${detail}`);
    return true;
  });
}
{
  // no numbers in the detail: falls back to the caller's config limits, and keeps the id's file name
  const { client } = fake(() => { throw httpError(400, 'over_budget'); });
  await assert.rejects(saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'x',
    { limits: { memory: 2500, profile: 1375 } }), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.equal(e.message, 'MEMORY.md の上限は 2,500 文字です。本文を短くしてください。\nover_budget');
    return true;
  });
}
{
  // options.source names the file when the id is not a memory id
  const { client } = fake(() => { throw httpError(400, 'over_budget'); });
  await assert.rejects(saveMemoryDocument(client, 'default', 'odd-id', 'x', { source: 'profile' }), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert(e.message.startsWith('USER.md の上限は 1,375 文字です。本文を短くしてください。\n'));
    return true;
  });
}
{
  const detail = 'some unexpected validation failure';
  const { client } = fake(() => { throw httpError(400, detail); });
  await assert.rejects(saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) =>
    e instanceof DocumentSaveError && e.message === `保存できませんでした。\n${detail}`);
}
{
  // empty detail / 500 / network failures are not wrapped
  for (const error of [httpError(400, ''), httpError(500), Error('Network request failed')]) {
    const { client } = fake(() => { throw error; });
    await assert.rejects(saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) => e === error);
  }
  const { client } = fake(() => ({ ok: false }));
  await assert.rejects(saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'x'), /Memory entry was not saved/);
}
{
  // long server detail still formats and the document screen clips it
  const detail = `Unknown validation: ${'x'.repeat(2000)}`;
  const { client } = fake(() => { throw httpError(400, detail); });
  await assert.rejects(saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.equal(saveFailureText(e).length, MAX_SAVE_FAILURE_CHARS);
    assert(saveFailureText(e).endsWith('…'));
    return true;
  });
}

// real GatewaySession keeps FastAPI's detail on HTTP errors (end-to-end save mapping)
{
  const session = new GatewaySession('https://gw.invalid', {
    fetchImpl: (async () => new Response(JSON.stringify({
      detail: 'Replacement would put memory at 2,500/2,200 chars. Shorten the new content.',
    }), { status: 400, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch,
  });
  const client: MemoryClient = {
    getSnapshot: () => ({ devAttach: false }),
    requestJson: async <T>(path: string, init?: RequestInit): Promise<T> =>
      (await session.request(path, init)).json() as Promise<T>,
  };
  await assert.rejects(saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'x'), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.match(e.message, /^MEMORY\.md の上限は 2,200 文字です。本文を短くしてください。\nReplacement would put memory at/);
    return true;
  });
}

// ---------------------------------------------------------------- delimiter guard before PUT
{
  for (const bad of ['a\n§\nb', 'a\r\n§\r\nb', '§', 'x\n§', '§\nfoo']) {
    const { client, calls } = fake(() => { throw Error('must not send'); });
    await assert.rejects(saveMemoryDocument(client, 'default', 'memory:memory:0:abc', bad), (e: unknown) => {
      assert(e instanceof DocumentSaveError);
      assert.equal(e.message, '「§」だけの行は項目の区切りになるため使えません。');
      return true;
    }, JSON.stringify(bad));
    assert.equal(calls.length, 0, 'delimiter content never reaches PUT');
  }
  // inline section signs are not delimiter lines and are sent normally
  const { client, calls } = fake(() => ({ ok: true, message: 'updated memory in MEMORY.md' }));
  await saveMemoryDocument(client, 'default', 'memory:memory:0:abc', 'a § b\n§§');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init?.method, 'PUT');
}

// ---------------------------------------------------------------- reconcile after save: retry, same-preview GET, unresolved error
{
  const updatedRaw = {
    nodes: [{ id: 'memory:memory:0:n1', label: 'new', kind: 'memory', memorySource: 'memory' }],
    edges: [],
    memory: [{ source: 'memory', title: 'new', body: 'fresh', fingerprint: 'n1' }],
  };
  const { client } = fake((path) => {
    if (path.startsWith('/api/learning/graph')) return updatedRaw;
    if (path.startsWith('/api/config')) return { memory: { memory_char_limit: 2200, user_char_limit: 1375 } };
    throw Error(`unexpected ${path}`);
  });
  const reconciled = await resolveMemorySaveOrThrow(client, 'default', { source: 'memory', savedContent: ' fresh\n' });
  assert.equal(reconciled.id, 'memory:memory:0:n1');
  assert.equal(reconciled.entry?.displayTitle, 'new');
  assert.equal(reconciled.graph?.cards.length, 1);
  assert.deepEqual(reconciled.limits, DEFAULT_MEMORY_LIMITS);
  assert.deepEqual(await reconcileMemorySave(client, 'default', { source: 'memory', savedContent: 'fresh' }), reconciled);
}
{
  // save succeeds, graph refetch fails -> unresolved DocumentSaveError; a later retry resolves
  let failGraph = true;
  let puts = 0;
  const updatedRaw = {
    nodes: [{ id: 'memory:memory:0:n1', label: 'new', kind: 'memory', memorySource: 'memory' }],
    edges: [],
    memory: [{ source: 'memory', title: 'new', body: 'fresh', fingerprint: 'n1' }],
  };
  const { client } = fake((path, init) => {
    if (path.startsWith('/api/learning/node') && init?.method === 'PUT') {
      puts++;
      return { ok: true, message: 'updated memory in MEMORY.md' };
    }
    if (path.startsWith('/api/learning/graph')) {
      if (failGraph) throw Error('Network request failed');
      return updatedRaw;
    }
    if (path.startsWith('/api/config')) return { memory: { memory_char_limit: 2200, user_char_limit: 1375 } };
    throw Error(`unexpected ${path}`);
  });
  const saved = await saveMemoryDocument(client, 'default', 'memory:memory:0:old', ' fresh\n');
  assert.equal(saved.id, null);
  assert.equal(saved.text, 'fresh');
  await assert.rejects(resolveMemorySaveOrThrow(client, 'default', { source: 'memory', savedContent: saved.text }), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.equal(e.message, '保存後の項目を確認できませんでした。メモリー一覧から開き直してください。');
    assert.equal(e.message, MEMORY_SAVE_UNRESOLVED_TEXT);
    return true;
  });
  assert.equal(puts, 1, 'failed reconciliation sends no second PUT');
  assert.equal(await reconcileMemorySave(client, 'default', { source: 'memory', savedContent: saved.text }), null);
  failGraph = false;
  const retried = await resolveMemorySaveOrThrow(client, 'default', { source: 'memory', savedContent: saved.text });
  assert.equal(retried.id, 'memory:memory:0:n1');
  assert.equal(puts, 1);
}
{
  // explicit response id resolves even when the graph refetch fails
  const { client } = fake((path) => {
    if (path.startsWith('/api/learning/graph')) throw Error('Network request failed');
    throw Error(`unexpected ${path}`);
  });
  const resolved = await resolveMemorySaveOrThrow(client, 'default', {
    responseId: 'memory:memory:0:direct', source: 'memory', savedContent: 'fresh',
  });
  assert.equal(resolved.id, 'memory:memory:0:direct');
  assert.equal(resolved.graph, null);
  assert.equal(resolved.entry, null);
}
{
  // same-preview cards: fetch /api/learning/node for each and pick the full-content match
  const prefix = 'x'.repeat(MEMORY_BODY_PREVIEW_LIMIT);
  const cardsRaw = {
    nodes: [
      { id: 'memory:memory:0:f0', label: 'long1', kind: 'memory', memorySource: 'memory' },
      { id: 'memory:memory:1:f1', label: 'long2', kind: 'memory', memorySource: 'memory' },
    ],
    edges: [],
    memory: [
      { source: 'memory', title: 'long1', body: prefix, fingerprint: 'f0' },
      { source: 'memory', title: 'long2', body: prefix, fingerprint: 'f1' },
    ],
  };
  const nodeGets: string[] = [];
  let failNode = false;
  const { client } = fake((path, init) => {
    if (path.startsWith('/api/learning/graph')) return cardsRaw;
    if (path.startsWith('/api/config')) return { memory: { memory_char_limit: 2200, user_char_limit: 1375 } };
    if (path.startsWith('/api/learning/node') && (init?.method ?? 'GET') === 'GET') {
      const id = new URL(path, 'https://x').searchParams.get('id') ?? '';
      nodeGets.push(id);
      if (failNode) throw Error('Network request failed');
      return {
        ok: true, kind: 'memory', id, label: id,
        content: id.endsWith(':f0') ? `${prefix}TAIL-0` : `${prefix}TAIL-1`,
      };
    }
    throw Error(`unexpected ${path}`);
  });
  const resolved = await resolveMemorySaveOrThrow(client, 'default', {
    source: 'memory', savedContent: `${prefix}TAIL-1`,
  });
  assert.equal(resolved.id, 'memory:memory:1:f1');
  assert.equal(resolved.entry?.globalIndex, 1);
  assert.deepEqual(nodeGets, ['memory:memory:0:f0', 'memory:memory:1:f1']);
  nodeGets.length = 0;
  failNode = true;
  assert.equal(await reconcileMemorySave(client, 'default', { source: 'memory', savedContent: `${prefix}TAIL-1` }), null);
  assert.deepEqual(nodeGets, ['memory:memory:0:f0', 'memory:memory:1:f1']);
}

// ---------------------------------------------------------------- isTestHttpWrite guard for PUT /api/learning/node
const nodeRoute = '/api/learning/node';
const nodeBody = (id: string, content: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id, content, ...extra });
for (const [path, body] of [
  [`${nodeRoute}?profile=${TEST_PROFILE}`, nodeBody('memory:memory:0:abc', '本文', { profile: TEST_PROFILE })],
  [`${nodeRoute}?profile=${TEST_PROFILE}`, nodeBody('memory:memory:0:abc', '', { profile: TEST_PROFILE })],
  [`${nodeRoute}?profile=${TEST_PROFILE}`, nodeBody('skill-x', 'x')],
  [nodeRoute, nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
] as const) {
  assert.equal(isTestHttpWrite(path, 'PUT', body), true, `${path} ${body}`);
  assert.equal(isTestHttpWrite(path, 'put', body), true, `${path} ${body}`);
}
{
  const rejected: [string, string, unknown?][] = [
    // target profile / query shape
    [`${nodeRoute}?profile=default`, 'PUT', nodeBody('skill-x', 'x')],
    [`${nodeRoute}?profile=hermate-test2`, 'PUT', nodeBody('skill-x', 'x')],
    [nodeRoute, 'PUT', nodeBody('skill-x', 'x')],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', nodeBody('skill-x', 'x', { profile: 'default' })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', nodeBody('skill-x', 'x', { profile: '' })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', nodeBody('skill-x', 'x', { profile: null })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', nodeBody('skill-x', 'x', { profile: 1 })],
    // Hermes prefers body.profile over the query, so a conflicting query is refused too
    [`${nodeRoute}?profile=default`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}&x=1`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?x=1`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}#x`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}#x`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    // raw path shape, no normalization
    [`${nodeRoute}/`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}s`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}/extra`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`/${nodeRoute}`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`//api/learning/node?profile=${TEST_PROFILE}`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    ['/api/learning/../learning/node?profile=' + TEST_PROFILE, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`/api/learning/%6eode?profile=${TEST_PROFILE}`, 'PUT', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    // methods
    [nodeRoute, 'GET', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'POST', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'DELETE', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PATCH', nodeBody('skill-x', 'x', { profile: TEST_PROFILE })],
    // body shape: {id, content} strings + optional TEST_PROFILE profile only
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ content: 'x', profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ id: '', content: 'x', profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ id: '   ', content: 'x', profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ id: 1, content: 'x', profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ id: 'x', profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ id: 'x', content: null, profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ id: 'x', content: 1, profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ id: 'x', content: 'x', extra: true, profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify({ name: 'x', content: 'x', profile: TEST_PROFILE })],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify([])],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify('x')],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', JSON.stringify(null)],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', 'not json'],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', ''],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', undefined],
    [`${nodeRoute}?profile=${TEST_PROFILE}`, 'PUT', { id: 'x', content: 'x', profile: TEST_PROFILE }],
  ];
  for (const [path, method, body] of rejected) {
    assert.equal(isTestHttpWrite(path, method, body), false, `${method} ${path} ${String(body)}`);
  }
}
// guarded HermesClient: reads any profile, PUT only targets TEST_PROFILE
{
  const httpCalls: { path: string; init?: RequestInit }[] = [];
  const session = {
    request: async (path: string, init?: RequestInit) => {
      httpCalls.push({ path, init });
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PUT') return new Response(JSON.stringify({ ok: true, message: 'updated memory in MEMORY.md' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
      if (path.startsWith('/api/learning/graph')) return new Response(JSON.stringify(rawGraph), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
      if (path.startsWith('/api/learning/node')) return new Response(JSON.stringify({
        ok: true, kind: 'memory', id: 'memory:memory:0:aaa', label: 'M0', content: 'body 0',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ memory: { memory_char_limit: 2200, user_char_limit: 1375 } }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    },
  };
  const guarded = new HermesClient({
    storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true,
  });
  Object.assign(guarded as unknown as Record<string, unknown>, {
    rpc: {}, session, snap: { ...guarded.getSnapshot(), state: 'connected', writable: true },
  });
  const graph = await fetchMemoryGraph(guarded, 'default');
  assert.equal(graph.nodes.length, 8);
  assert.equal(httpCalls[0].path, '/api/learning/graph?profile=default');
  const detail = await fetchMemoryEntry(guarded, 'default', 'memory:memory:0:aaa');
  assert.equal(detail.content, 'body 0');
  assert.deepEqual(await fetchMemoryLimits(guarded, 'default'), { memory: 2200, profile: 1375 });
  assert.equal(httpCalls.length, 3);
  httpCalls.length = 0;
  const saved = await saveMemoryDocument(guarded, TEST_PROFILE, 'memory:memory:0:aaa', '更新');
  assert.deepEqual(saved, { exists: true, text: '更新', id: null });
  assert.equal(httpCalls.length, 1);
  assert.equal(httpCalls[0].path, `/api/learning/node?profile=${TEST_PROFILE}`);
  assert.equal(httpCalls[0].init?.method, 'PUT');
  assert.deepEqual(JSON.parse(String(httpCalls[0].init?.body)),
    { id: 'memory:memory:0:aaa', content: '更新', profile: TEST_PROFILE });
  await assert.rejects(saveMemoryDocument(guarded, 'default', 'memory:memory:0:aaa', '更新'), /Test authority required/);
  assert.equal(httpCalls.length, 1, 'a non-test profile write is refused before the request');
}

// ---------------------------------------------------------------- demo graph edges match agent/learning_graph.py
{
  // _tokenize: lowercase ASCII alphanumerics split on non [a-z0-9], tokens < 3 chars dropped
  assert.deepEqual([...tokenizeLikeServer('Comet-Tracker v2 x_y 12 ab 1234')].sort(),
    ['1234', 'comet', 'tracker']);
  assert.deepEqual([...tokenizeLikeServer('go-ai')], []);
  // Japanese-only cards have no ASCII tokens and no skill name substring -> no edges
  assert.deepEqual(memorySkillEdges(
    [{ id: 'memory:memory:0:aaa', title: '観測メモ', body: '月夜のほうき星を観測した。' }],
    [{ name: 'comet-tracker' }, { name: 'demo-notes' }, { name: 'observation-log' }],
  ), []);
  // name substring bonus 6 + both name tokens = 8, beating a 7-token overlap that sorts earlier
  const overlap7 = { name: 'alpha-beta-gamma-delta-epsilon-zeta-eta' };
  assert.deepEqual(memorySkillEdges(
    [{ id: 'memory:memory:0:aaa', title: '観測メモ',
      body: '`comet-tracker` alpha beta gamma delta epsilon zeta eta' }],
    [overlap7, { name: 'comet-tracker' }],
  ).map((edge) => edge.target), ['comet-tracker', overlap7.name]);
  // without the full name only overlapping name tokens count: "comet" alone still links (score 1)
  assert.deepEqual(memorySkillEdges(
    [{ id: 'memory:profile:0:bbb', title: '観測メモ', body: 'comet の尾を追う。' }],
    [{ name: 'comet-tracker' }, { name: 'demo-notes' }],
  ), [{ source: 'memory:profile:0:bbb', target: 'comet-tracker' }]);
  // tokens shorter than 3 are ignored in skill names and text
  assert.deepEqual(memorySkillEdges(
    [{ id: 'memory:memory:0:aaa', title: 'ab', body: 'go ai' }],
    [{ name: 'go-ai' }, { name: 'ab-skill' }],
  ), []);
  // tie-break at equal score is ascending plain code-unit name order (not localeCompare)
  assert.deepEqual(memorySkillEdges(
    [{ id: 'memory:memory:0:aaa', title: 'メモ', body: 'skill' }],
    [{ name: 'a-skill' }, { name: 'Zoo-skill' }, { name: 'B-skill' }],
  ).map((edge) => edge.target), ['B-skill', 'Zoo-skill', 'a-skill']);
  assert.deepEqual(memorySkillEdges(
    [{ id: 'memory:memory:0:aaa', title: 'メモ', body: 'skill' }],
    [{ name: 'zeta-skill' }, { name: 'alpha-skill' }, { name: 'mid-skill' }],
  ).map((edge) => edge.target), ['alpha-skill', 'mid-skill', 'zeta-skill']);
  // at most 4 skill edges per memory card, each card scored independently
  const capSkills = ['a-common', 'b-common', 'c-common', 'd-common', 'e-common'].map((name) => ({ name }));
  const capped = memorySkillEdges([
    { id: 'memory:memory:0:aaa', title: 'メモ', body: 'common' },
    { id: 'memory:profile:0:bbb', title: 'メモ', body: 'common' },
  ], capSkills);
  assert.deepEqual(capped.map((edge) => `${edge.source}->${edge.target}`), [
    'memory:memory:0:aaa->a-common', 'memory:memory:0:aaa->b-common',
    'memory:memory:0:aaa->c-common', 'memory:memory:0:aaa->d-common',
    'memory:profile:0:bbb->a-common', 'memory:profile:0:bbb->b-common',
    'memory:profile:0:bbb->c-common', 'memory:profile:0:bbb->d-common',
  ]);
  // related_skills edges: both endpoints present, no self edge, sorted pair, deduped first-seen
  assert.deepEqual(buildSkillEdges([
    { name: 'b-skill', related: ['a-skill', 'missing', 'b-skill', 'a-skill'] },
    { name: 'a-skill', related: ['b-skill'] },
  ]), [{ source: 'a-skill', target: 'b-skill' }]);

  // scoring uses the card's exposed body cut at 1,200 code points (chunk[:1200])
  const backend = new DemoBackend();
  const load = async () => normalizeMemoryGraph(await (await backend.http('/api/learning/graph?profile=default')).json());
  const firstMemory = async () => buildMemoryEntries(await load())
    .find((entry) => entry.source === 'memory' && entry.globalIndex === 0)!;
  const saveFirst = async (content: string) => {
    const target = await firstMemory();
    const res = await (await backend.http('/api/learning/node?profile=default', {
      method: 'PUT', body: JSON.stringify({ id: target.nodeId, content, profile: 'default' }),
    })).json() as { ok: boolean };
    assert.equal(res.ok, true);
  };
  await saveFirst(`${'あ'.repeat(1200)} demo-notes`);
  let graph = await load();
  let first = buildMemoryEntries(graph).find((entry) => entry.source === 'memory' && entry.globalIndex === 0)!;
  assert.equal(graph.cards.find((card) => card.index === 0)?.body, 'あ'.repeat(1200));
  assert(!graph.edges.some((edge) => edge.source === first.nodeId && edge.target === 'demo-notes'),
    'a mention past the 1,200-char body preview is not scored');
  await saveFirst(`${'あ'.repeat(120)} demo-notes ${'い'.repeat(1000)}`);
  graph = await load();
  first = buildMemoryEntries(graph).find((entry) => entry.source === 'memory' && entry.globalIndex === 0)!;
  assert(graph.edges.some((edge) => edge.source === first.nodeId && edge.target === 'demo-notes'),
    'a mention inside the 1,200-char body preview scores');
}

// ---------------------------------------------------------------- demo backend: fixtures, routes, id re-hash, over-limit
{
  const backend = new DemoBackend();
  // every Agent has realistic entries in both files, plus skill nodes with edges
  for (const [profile, fixture] of Object.entries(memoryFixtures)) {
    assert(fixture.memory.length >= 2, `${profile} MEMORY.md entries`);
    assert(fixture.profile.length >= 2, `${profile} USER.md entries`);
    assert(fixture.skills.length >= 2, `${profile} skills`);
    for (const text of [...fixture.memory, ...fixture.profile]) {
      assert(!text.includes('`'), `${profile} memory texts are plain (no backticks): ${text}`);
    }
    const raw = await backend.http(`/api/learning/graph?profile=${profile}`).json() as {
      nodes: { id: string; kind: string; memorySource?: string }[];
      edges: { source: string; target: string }[];
      memory: { source: string; title: string; body: string; fingerprint: string }[];
    };
    assert.equal(raw.memory.length, fixture.memory.length + fixture.profile.length, `${profile} cards`);
    assert.equal(raw.nodes.filter((node) => node.kind === 'memory').length, raw.memory.length, `${profile} memory nodes`);
    assert.equal(raw.nodes.filter((node) => node.kind === 'skill').length, fixture.skills.length, `${profile} skill nodes`);
    const ids = new Set(raw.nodes.map((node) => node.id));
    assert(raw.edges.length > 0, `${profile} needs edges`);
    const seen = new Set<string>();
    for (const edge of raw.edges) {
      assert(ids.has(edge.source) && ids.has(edge.target), `${profile} edge endpoints exist`);
      assert.notEqual(edge.source, edge.target, `${profile} no self edge`);
      const key = edge.source < edge.target ? `${edge.source}\0${edge.target}` : `${edge.target}\0${edge.source}`;
      assert(!seen.has(key), `${profile} duplicate edge ${edge.source}->${edge.target}`);
      seen.add(key);
    }
    assert(raw.edges.some((edge) => !edge.source.startsWith('memory:') && !edge.target.startsWith('memory:')), `${profile} skill-skill edge`);
    for (const card of raw.memory) {
      assert(card.title.length > 0 && card.body.length > 0 && /^[0-9a-f]{12}$/.test(card.fingerprint), `${profile} card shape`);
    }
    const normalized = normalizeMemoryGraph(raw);
    const entries = buildMemoryEntries(normalized);
    assert.equal(entries.length, raw.memory.length);
    assert(entries.every((entry) => entry.nodeId !== null), `${profile} every entry maps to a node`);
    assert.equal(memoryFileTotalChars(normalized, 'memory'), fixture.memory.join('\n§\n').length, `${profile} MEMORY total`);
    assert.equal(memoryFileTotalChars(normalized, 'profile'), fixture.profile.join('\n§\n').length, `${profile} USER total`);
  }
  // config limits
  const config = await backend.http('/api/config?profile=default').json() as { memory?: { memory_char_limit?: number; user_char_limit?: number } };
  assert.equal(config.memory?.memory_char_limit, 2200);
  assert.equal(config.memory?.user_char_limit, 1375);
  // name mode and number mode both exist among demo Agents at W=320
  const modes = new Map<string, string>();
  for (const profile of Object.keys(memoryFixtures)) {
    const raw = await backend.http(`/api/learning/graph?profile=${profile}`).json();
    modes.set(profile, layoutMemoryGraph(normalizeMemoryGraph(raw), 320).mode);
  }
  assert(modes.get('default') === 'name', 'default demo Agent uses name mode');
  assert(modes.get('research-bot') === 'number', 'research-bot demo Agent uses number mode');
  assert(modes.get('daily-helper') === 'number', 'daily-helper demo Agent uses number mode');

  // unknown profiles are route-level 404s with a detail (not bare "Not Found")
  for (const run of [
    () => backend.http('/api/learning/graph?profile=ghost'),
    () => backend.http('/api/learning/node?id=skill-x&profile=ghost'),
    () => backend.http('/api/learning/node?profile=ghost', { method: 'PUT', body: JSON.stringify({ id: 'skill-x', content: 'x', profile: 'ghost' }) }),
  ]) {
    assert.throws(run, (e: unknown) => {
      const err = e as { status?: number; detail?: string };
      assert.equal(err.status, 404);
      assert.match(err.detail ?? '', /Profile 'ghost' does not exist\./);
      return true;
    });
  }
  // method / body validation
  assert.throws(() => backend.http('/api/learning/graph?profile=default', { method: 'PUT', body: '{}' }),
    (e: unknown) => (e as { status?: number }).status === 405);
  assert.throws(() => backend.http('/api/learning/node?profile=default', { method: 'DELETE' }),
    (e: unknown) => (e as { status?: number }).status === 400 && (e as { detail?: string }).detail === 'id is required');
  assert.throws(() => backend.http('/api/learning/node?profile=default', { method: 'POST', body: '{}' }),
    (e: unknown) => (e as { status?: number }).status === 405);
  assert.throws(() => backend.http('/api/learning/node?profile=default', { method: 'PUT', body: 'not json' }),
    (e: unknown) => (e as { status?: number }).status === 400 && (e as { detail?: string }).detail === 'Invalid JSON body');

  // node GET: full memory content, legacy id, stale id, missing skill
  const defaultRaw = await backend.http('/api/learning/graph?profile=default').json() as {
    nodes: { id: string; kind: string; memorySource?: string }[];
    memory: { source: string; title: string; body: string; fingerprint: string }[];
  };
  const firstMemoryNode = defaultRaw.nodes.find((node) => node.kind === 'memory' && node.memorySource === 'memory')!;
  const firstMemoryContent = memoryFixtures.default.memory[0];
  const detail = await backend.http(`/api/learning/node?id=${encodeURIComponent(firstMemoryNode.id)}&profile=default`).json() as {
    ok: boolean; kind: string; id: string; label: string; content: string;
  };
  assert.equal(detail.ok, true);
  assert.equal(detail.kind, 'memory');
  assert.equal(detail.content, firstMemoryContent);
  assert.equal(detail.label, firstMemoryContent);
  const legacy = await backend.http(`/api/learning/node?id=${encodeURIComponent('memory:memory:0')}&profile=default`).json() as { ok: boolean; content: string };
  assert.equal(legacy.content, firstMemoryContent);
  const skillDetail = await backend.http('/api/learning/node?id=demo-notes&profile=default').json() as { ok: boolean; kind: string; content: string };
  assert.equal(skillDetail.kind, 'skill');
  assert.match(skillDetail.content, /^---\nname: demo-notes/);
  assert.throws(() => backend.http(`/api/learning/node?id=${encodeURIComponent('memory:memory:0:000000000000')}&profile=default`),
    (e: unknown) => (e as { status?: number }).status === 404
      && (e as { detail?: string }).detail === 'memory node id is stale — refresh the graph');
  assert.throws(() => backend.http('/api/learning/node?id=missing-skill&profile=default'),
    (e: unknown) => (e as { status?: number }).status === 404
      && (e as { detail?: string }).detail === "skill 'missing-skill' not found");

  // node PUT re-hashes the id on the next graph fetch; body.profile wins over the query (like Hermes)
  const originalResearch = memoryFixtures['research-bot'].profile[0];
  const researchRaw = await backend.http('/api/learning/graph?profile=research-bot').json() as {
    nodes: { id: string; kind: string; memorySource?: string }[];
    memory: { source: string; body: string }[];
  };
  const profileNode = researchRaw.nodes.find((node) => node.kind === 'memory' && node.memorySource === 'profile')!;
  const beforeDefault = await (await backend.http('/api/learning/graph?profile=default')).json() as { nodes: { id: string }[] };
  const saved = await backend.http('/api/learning/node?profile=default', {
    method: 'PUT',
    body: JSON.stringify({ id: profileNode.id, content: ' 更新した観測方針 \n', profile: 'research-bot' }),
  }).json() as { ok: boolean; message: string; id?: string };
  assert.deepEqual(saved, { ok: true, message: 'updated memory in USER.md' });
  assert.equal(saved.id, undefined, 'server PUT returns no new id');
  const afterResearch = normalizeMemoryGraph(await (await backend.http('/api/learning/graph?profile=research-bot')).json());
  const afterDefault = await (await backend.http('/api/learning/graph?profile=default')).json() as { nodes: { id: string }[] };
  assert.deepEqual(afterDefault.nodes.map((n) => n.id), beforeDefault.nodes.map((n) => n.id), 'query profile was overridden by body.profile');
  const updatedEntries = buildMemoryEntries(afterResearch);
  const updated = updatedEntries.find((entry) => entry.source === 'profile')!;
  assert.notEqual(updated.nodeId, profileNode.id, 'memory id changes with the content hash');
  assert.equal(updated.displayTitle, '更新した観測方針');
  assert.equal(resolveMemoryNodeIdAfterSave({
    graph: afterResearch, source: updated.source, index: updated.globalIndex, savedContent: ' 更新した観測方針 \n',
  }), updated.nodeId);
  assert.equal(resolveMemoryNodeIdAfterSave({
    graph: afterResearch, source: updated.source, index: updated.globalIndex, savedContent: '別の内容',
  }), null);
  assert.throws(() => backend.http(`/api/learning/node?id=${encodeURIComponent(profileNode.id)}&profile=research-bot`),
    (e: unknown) => (e as { status?: number }).status === 404
      && (e as { detail?: string }).detail === 'memory node id is stale — refresh the graph');
  const newDetail = await (await backend.http(`/api/learning/node?id=${encodeURIComponent(updated.nodeId!)}&profile=research-bot`)).json() as { content: string };
  assert.equal(newDetail.content, '更新した観測方針');
  assert.throws(() => backend.http('/api/learning/node?profile=research-bot', {
    method: 'PUT', body: JSON.stringify({ id: profileNode.id, content: 'x', profile: 'research-bot' }),
  }), (e: unknown) => (e as { status?: number }).status === 400
    && (e as { detail?: string }).detail === 'memory node id is stale — refresh the graph');
  // empty memory and over-limit return the server's messages and leave the entry unchanged
  assert.throws(() => backend.http('/api/learning/node?profile=research-bot', {
    method: 'PUT', body: JSON.stringify({ id: updated.nodeId, content: '  \n', profile: 'research-bot' }),
  }), (e: unknown) => (e as { status?: number }).status === 400
    && (e as { detail?: string }).detail === 'empty memory — use delete to remove it');
  const over = 'あ'.repeat(1400);
  assert.throws(() => backend.http('/api/learning/node?profile=research-bot', {
    method: 'PUT', body: JSON.stringify({ id: updated.nodeId, content: over, profile: 'research-bot' }),
  }), (e: unknown) => {
    const err = e as { status?: number; detail?: string };
    assert.equal(err.status, 400);
    assert.match(err.detail ?? '', /^Replacement would put memory at [\d,]+\/1,375 chars\. Shorten the new content\.$/);
    assert(err.detail?.includes('/1,375 chars'));
    return true;
  });
  const stillThere = await (await backend.http(`/api/learning/node?id=${encodeURIComponent(updated.nodeId!)}&profile=research-bot`)).json() as { content: string };
  assert.equal(stillThere.content, '更新した観測方針');
  // skill node edits
  const skillSaved = await backend.http('/api/learning/node?profile=default', {
    method: 'PUT', body: JSON.stringify({ id: 'library-guide', content: '# 更新\n手順', profile: 'default' }),
  }).json() as { ok: boolean; message: string };
  assert.deepEqual(skillSaved, { ok: true, message: "updated 'library-guide'" });
  assert.equal((await (await backend.http('/api/learning/node?id=library-guide&profile=default')).json() as { content: string }).content, '# 更新\n手順');
  const originalResearchAgain = await (await backend.http(`/api/learning/node?id=${encodeURIComponent(updated.nodeId!)}&profile=research-bot`)).json() as { content: string };
  assert.equal(originalResearchAgain.content, '更新した観測方針');
}

// ---------------------------------------------------------------- demo [A,A,B,C] dedupe shift + code-point counts/slices
{
  const backend = new DemoBackend();
  const loadEntries = async () => buildMemoryEntries(normalizeMemoryGraph(
    await (await backend.http('/api/learning/graph?profile=research-bot')).json()));
  const initial = await loadEntries();
  const [first, second, third, fourth] = initial.filter((entry) => entry.source === 'memory');
  assert.equal(initial.filter((entry) => entry.source === 'memory').length, 8);
  // Save entry 2 to entry 1's content: creates [A, A, C, D, ...] (duplicate kept until next mutation)
  const dupRes = await (await backend.http('/api/learning/node?profile=research-bot', {
    method: 'PUT', body: JSON.stringify({ id: second.nodeId, content: first.body, profile: 'research-bot' }),
  })).json() as { ok: boolean };
  assert.equal(dupRes.ok, true);
  const duplicated = (await loadEntries()).filter((entry) => entry.source === 'memory');
  assert.equal(duplicated.length, 8);
  assert.equal(duplicated[0].displayTitle, first.displayTitle);
  assert.equal(duplicated[1].displayTitle, first.displayTitle);
  const thirdAfterDup = duplicated[2];
  assert.equal(thirdAfterDup.displayTitle, third.displayTitle);
  assert.equal(duplicated[3].displayTitle, fourth.displayTitle);
  // Save C (old index 2) -> server dedupes [A,A,C,D,...] to [A,C,D,...], replaces C at index 1 ->
  // X moves to index 1 and old index 2 becomes D; resolution must follow the content, not index 2.
  const savedX = '更新した第三項目';
  const putRes = await (await backend.http('/api/learning/node?profile=research-bot', {
    method: 'PUT', body: JSON.stringify({ id: thirdAfterDup.nodeId, content: savedX, profile: 'research-bot' }),
  })).json() as { ok: boolean };
  assert.equal(putRes.ok, true);
  const graphAfter = normalizeMemoryGraph(await (await backend.http('/api/learning/graph?profile=research-bot')).json());
  const afterEntries = buildMemoryEntries(graphAfter);
  const memoryAfter = afterEntries.filter((entry) => entry.source === 'memory');
  assert.equal(memoryAfter.length, 7);
  assert.equal(memoryAfter[0].displayTitle, first.displayTitle);
  assert.equal(memoryAfter[1].displayTitle, savedX);
  assert.equal(memoryAfter[2].displayTitle, fourth.displayTitle);
  assert.notEqual(memoryAfter[2].nodeId, thirdAfterDup.nodeId);
  const resolved = resolveMemoryNodeIdAfterSave({ graph: graphAfter, source: 'memory', savedContent: savedX });
  assert.equal(resolved, memoryAfter[1].nodeId);
  assert.notEqual(resolved, memoryAfter[2].nodeId);
  assert.equal(await reconcileMemorySave(
    { getSnapshot: () => ({ devAttach: false }), requestJson: async <T>(path: string, init?: RequestInit) =>
      backend.http(path, init).json() as Promise<T> },
    'research-bot', { source: 'memory', savedContent: savedX },
  ).then((r) => r?.id), memoryAfter[1].nodeId);
}
{
  // Demo backend counts/slices by code points: 1,201 emoji (2,402 UTF-16 units) fits, preview is 1,200
  const backend = new DemoBackend();
  const initial = buildMemoryEntries(normalizeMemoryGraph(
    await (await backend.http('/api/learning/graph?profile=default')).json()));
  const target = initial.find((entry) => entry.source === 'memory' && entry.globalIndex === 0)!;
  const emojiText = '😀'.repeat(1201);
  const saved = await (await backend.http('/api/learning/node?profile=default', {
    method: 'PUT', body: JSON.stringify({ id: target.nodeId, content: emojiText, profile: 'default' }),
  })).json() as { ok: boolean };
  assert.equal(saved.ok, true);
  const raw = await (await backend.http('/api/learning/graph?profile=default')).json() as {
    memory: { source: string; title: string; body: string }[];
  };
  const card = raw.memory.find((entry) => entry.source === 'memory')!;
  assert.equal(Array.from(card.body).length, MEMORY_BODY_PREVIEW_LIMIT);
  assert.equal(card.body, '😀'.repeat(MEMORY_BODY_PREVIEW_LIMIT));
  assert.equal(Array.from(card.title).length, 81);
  assert.equal(card.title, `${'😀'.repeat(80)}…`);
  const normalized = normalizeMemoryGraph(raw);
  assert.equal(normalized.cards[0].bodyComplete, false);
  // over-limit total is also in code points (2,3xx, not doubled to 4,xxx by UTF-16 length)
  await assert.rejects(async () => backend.http('/api/learning/node?profile=default', {
    method: 'PUT', body: JSON.stringify({ id: normalized.nodes.find((node) => node.kind === 'memory')!.id, content: '😀'.repeat(2200), profile: 'default' }),
  }), (e: unknown) => {
    const detail = (e as { detail?: string }).detail ?? '';
    assert.match(detail, /^Replacement would put memory at 2,\d{3}\/2,200 chars\. Shorten the new content\.$/);
    return true;
  });
}

// ---------------------------------------------------------------- demo via HermesClient: load, save, resolve new id, over-limit DocumentSaveError
{
  const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
  await client.startDemo(new DemoBackend());
  for (const profile of Object.keys(memoryFixtures)) {
    const loaded = await loadMemoryGraph(client, profile);
    assert(!('unsupported' in loaded), `${profile} demo graph loads`);
    if ('unsupported' in loaded) continue;
    assert.deepEqual(loaded.limits, DEFAULT_MEMORY_LIMITS);
    const fixture = memoryFixtures[profile];
    const entries = buildMemoryEntries(loaded.graph);
    assert.equal(entries.length, fixture.memory.length + fixture.profile.length);
    assert(entries.every((entry) => entry.nodeId));
    assert.deepEqual(entries.map((entry) => entry.number), entries.map((_, i) => i + 1));
    assert.equal(memoryFileTotalChars(loaded.graph, 'memory'), fixture.memory.join('\n§\n').length);
    assert.equal(memoryFileTotalChars(loaded.graph, 'profile'), fixture.profile.join('\n§\n').length);
    const layout = layoutMemoryGraph(loaded.graph, 320);
    assert.equal(layout.mode, profile === 'default' ? 'name' : 'number');
  }

  const loaded = await loadMemoryGraph(client, 'default');
  assert(!('unsupported' in loaded));
  if ('unsupported' in loaded) throw Error('unreachable');
  const graph = loaded.graph;
  const entries = buildMemoryEntries(graph);
  const target = entries[1];
  assert(target.nodeId);
  // full content comes from node GET, never from the truncated graph preview
  const full = await fetchMemoryEntry(client, 'default', target.nodeId);
  assert.equal(full.content, memoryFixtures.default.memory[1]);
  assert.deepEqual(await loadMemoryDocument(client, 'default', target.nodeId), { exists: true, text: full.content });
  const updatedText = '星空ピクニックの持ち物は、星図・月の石のランタン・温かいココア・星座早見盤。';
  const saved = await saveMemoryDocument(client, 'default', target.nodeId, `  ${updatedText}\n`, { limits: loaded.limits });
  assert.equal(saved.exists, true);
  assert.equal(saved.text, updatedText);
  assert.equal(saved.id, null);
  const refreshed = await loadMemoryGraph(client, 'default');
  assert(!('unsupported' in refreshed));
  if ('unsupported' in refreshed) throw Error('unreachable');
  const newId = resolveMemoryNodeIdAfterSave({
    responseId: saved.id, graph: refreshed.graph, source: target.source, index: target.globalIndex, savedContent: saved.text,
  });
  assert(newId);
  assert.notEqual(newId, target.nodeId);
  const refreshedEntries = buildMemoryEntries(refreshed.graph);
  const refreshedTarget = memoryEntryForNodeId(refreshedEntries, newId!);
  assert(refreshedTarget);
  assert.equal(refreshedTarget.number, target.number);
  assert.equal(refreshedTarget.displayTitle, updatedText);
  const newFull = await fetchMemoryEntry(client, 'default', newId!);
  assert.equal(newFull.content, updatedText);
  assert.equal(memoryFileTotalChars(refreshed.graph, 'memory'),
    [...memoryFixtures.default.memory.slice(0, 1), updatedText, ...memoryFixtures.default.memory.slice(2)].join('\n§\n').length);

  // over-limit MEMORY.md save gives the spec copy + the server's original line and keeps the old entry
  await assert.rejects(saveMemoryDocument(client, 'default', newId!, 'あ'.repeat(2300), { limits: refreshed.limits }), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.match(e.message, /^MEMORY\.md の上限は 2,200 文字です。本文を短くしてください。\nReplacement would put memory at/);
    assert.match(e.message, /\/2,200 chars\. Shorten the new content\./);
    assert(saveFailureText(e).length <= MAX_SAVE_FAILURE_CHARS);
    return true;
  });
  assert.equal((await fetchMemoryEntry(client, 'default', newId!)).content, updatedText);
  // over-limit USER.md save names USER.md and the 1,375 limit
  const userTarget = refreshedEntries.find((entry) => entry.source === 'profile')!;
  assert(userTarget.nodeId);
  await assert.rejects(saveMemoryDocument(client, 'default', userTarget.nodeId!, 'い'.repeat(1400), { limits: refreshed.limits }), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.match(e.message, /^USER\.md の上限は 1,375 文字です。本文を短くしてください。\n/);
    return true;
  });
  assert.equal((await fetchMemoryEntry(client, 'default', userTarget.nodeId!)).content, memoryFixtures.default.profile[0]);
  // empty save maps the server's message too
  await assert.rejects(saveMemoryDocument(client, 'default', newId!, ' \n'), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.match(e.message, /^本文が空です。内容を入力してください。\nempty memory — use delete to remove it$/);
    return true;
  });
  // stale id surfaces as a DocumentSaveError with the stale copy (not "unsupported")
  await assert.rejects(saveMemoryDocument(client, 'default', target.nodeId!, 'x'), (e: unknown) => {
    assert(e instanceof DocumentSaveError);
    assert.match(e.message, /^項目が古くなっています。/);
    assert.match(e.message, /memory node id is stale — refresh the graph/);
    return true;
  });
  await assert.rejects(loadMemoryDocument(client, 'default', target.nodeId!), (e: unknown) =>
    e instanceof Error && !(e instanceof MemoryUnavailable) && /stale/.test((e as { detail?: string }).detail ?? ''));
  // unknown profile from the screen loader is an ordinary failure (detailed 404), not unsupported
  await assert.rejects(loadMemoryGraph(client, 'ghost-bot'), (e: unknown) =>
    !(e instanceof MemoryUnavailable) && (e as { status?: number }).status === 404
      && /Profile 'ghost-bot' does not exist\./.test((e as { detail?: string }).detail ?? ''));
  client.stopDemo();
}

console.log('memory api: paths, graph parse, limits fallback, unsupported/404, save errors, id resolution, guard and demo OK');
