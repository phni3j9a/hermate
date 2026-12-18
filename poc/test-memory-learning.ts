// bun poc/test-memory-learning.ts — #182 Memory & Learning: REST normalization/errors,
// filters/sort/graph helpers, request gate + connection key, test-profile write allowlist,
// showMemoryUpdates prefs, inline note detection (history + live + dedupe) and demo backend.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import {
  MEMORY_EMPTY_EDIT_MESSAGE, MEMORY_OFFLINE_MESSAGE, MEMORY_OVER_BUDGET_MESSAGE,
  MEMORY_PINNED_DELETE_MESSAGE, MEMORY_STALE_MESSAGE, MEMORY_UNAVAILABLE_MESSAGE, adjacentEdges,
  clustersForItems, createRequestGate, degreesOf, filterMemoryItems, isMemoryNotFoundError,
  isMemoryStaleError, isMemoryUnavailable, matchesMemoryFilter, matchesMemoryQuery, memoryConnectionKey,
  memoryErrorMessage, memoryFilterCounts, memoryNodeKind, memoryPreview, parseMemoryNodeId,
  shouldRefreshAfterMemoryError, sortMemoryItems,
} from '../src/features/memory/logic';
import {
  MemoryRequestError, MemoryUnavailableError, deleteMemoryNode, editMemoryNode, fetchMemoryGraph,
  fetchMemoryNode, isMemoryNotFound, isMemoryStale, memoryGraphPath, memoryNodePath,
  normalizeMemoryDetail, normalizeMemoryGraph,
} from '../src/features/memory/api';
import {
  addMemoryNote, memoryNoteFor, memoryNoteFromTool, memoryNoteKey, memoryNoteLabel, memoryToolKind,
} from '../src/features/memory/memory-note';
import type { MemoryNote } from '../src/features/memory/memory-note';
import type { MemoryGraph } from '../src/features/memory/types';
import {
  buildChatItems, classifyRow, DISPLAY_OFF, type ChatDisplayOptions, type ChatItem,
} from '../src/hermes/bots/canonical-chat';
import { liveFrame, newLive, stripLiveDetails } from '../src/features/bots/live-turn';
import {
  dedupeMemoryNotes, frameTail, liveItem, stripTailDetails, type Tail,
} from '../src/features/bots/chat-tail';
import { branchItems } from '../src/features/bots/branch-logic';
import { isTestHttpWrite, TEST_PROFILE } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import { enterDemoAccount } from '../src/storage/account-data';
import type { TranscriptMessage } from '../src/hermes/vendor/gateway-contract.generated';

const ON: ChatDisplayOptions = { showToolCalls: true, showThinking: true };
const MEM: ChatDisplayOptions = { showToolCalls: false, showThinking: false, showMemoryUpdates: true };
const MEM_TOOLS_ON: ChatDisplayOptions = { showToolCalls: true, showThinking: false, showMemoryUpdates: true };

// ---------------------------------------------------------------- AsyncStorage mock for prefs
const disk = new Map<string, string>();
const setItemCalls: string[] = [];
mock.module('@react-native-async-storage/async-storage', () => ({ default: {
  async getItem(k: string) { return disk.get(k) ?? null; },
  async setItem(k: string, v: string) { setItemCalls.push(k); disk.set(k, v); },
  async removeItem(k: string) { disk.delete(k); },
  async getAllKeys() { return [...disk.keys()]; },
  async multiRemove(keys: string[]) { for (const k of keys) disk.delete(k); },
} }));

// ---------------------------------------------------------------- graph normalization
const rawGraph = {
  nodes: [
    { id: 'moon-library-guide', label: 'moon-library-guide', kind: 'skill', timestamp: 1_700_000_000,
      category: 'library', useCount: 5, state: 'active', createdBy: 'agent', pinned: true },
    { id: 'star-storytelling', label: 'star-storytelling', kind: 'skill', timestamp: '1700000060',
      category: 'library', useCount: 2, state: 'active', createdBy: 'learn', pinned: false },
    { id: 'memory:memory:0:abc123def456', label: '開館時間は 10:00〜18:00。', kind: 'memory',
      memorySource: 'memory', timestamp: 1_699_999_999, category: 'memory', useCount: 0,
      state: 'active', createdBy: 'memory', pinned: false },
    { id: 'memory:profile:1:fff000fff000', label: '利用者は日本語を好む。', kind: 'memory',
      memorySource: 'profile', timestamp: 1_699_999_999, category: 'memory', useCount: 0,
      state: 'active', createdBy: 'memory', pinned: false },
  ],
  edges: [
    { source: 'moon-library-guide', target: 'star-storytelling' },
    { source: 'star-storytelling', target: 'moon-library-guide' }, // duplicate undirected
    { source: 'moon-library-guide', target: 'moon-library-guide' }, // self loop
    { source: 'memory:memory:0:abc123def456', target: 'moon-library-guide', weight: 3 },
    { source: 'ghost-node', target: 'moon-library-guide' }, // endpoint missing
    { source: 'memory:profile:1:fff000fff000', target: 'memory:memory:0:abc123def456' },
  ],
  clusters: [{ category: 'library', count: 2 }, { category: 'memory', count: 2 }, { category: '', count: 1 }],
  memory: [
    { source: 'memory', timestamp: 1_699_999_999, title: '開館時間は 10:00〜18:00。',
      body: '開館時間は 10:00〜18:00。\n金曜の夜は 19:00 から読み聞かせ会。', fingerprint: 'abc123def456' },
    { source: 'profile', timestamp: 1_699_999_999, title: '利用者は日本語を好む。',
      body: '利用者は日本語を好む。', fingerprint: 'fff000fff000' },
  ],
  stats: {
    nodes: 2, learned_skills: 2, memory_nodes: 2, related_edges: 1, memory_skill_edges: 1,
    linked_nodes: 4, categories: 2, isolated_pct: 0, agent_created: 1, used: 2,
    top_categories: [['library', 2], ['memory', 2]],
  },
};
const graph = normalizeMemoryGraph(rawGraph);
assert.equal(graph.items.length, 4);
const skillA = graph.items.find((i) => i.id === 'moon-library-guide')!;
assert.deepEqual(
  { kind: skillA.kind, source: skillA.source, title: skillA.title, category: skillA.category,
    timestamp: skillA.timestamp, useCount: skillA.useCount, pinned: skillA.pinned, createdBy: skillA.createdBy,
    state: skillA.state, order: skillA.order, preview: skillA.preview },
  { kind: 'skill', source: null, title: 'moon-library-guide', category: 'library',
    timestamp: 1_700_000_000_000, useCount: 5, pinned: true, createdBy: 'agent', state: 'active',
    order: 0, preview: '' },
);
assert.equal(graph.items.find((i) => i.id === 'star-storytelling')?.timestamp, 1_700_000_060_000);
const memItem = graph.items.find((i) => i.id === 'memory:memory:0:abc123def456')!;
assert.equal(memItem.kind, 'memory');
assert.equal(memItem.source, 'memory');
assert.equal(memItem.timestamp, null, 'memory file-mtime timestamp is intentionally discarded');
assert.equal(memItem.useCount, null);
assert.equal(memItem.pinned, false);
assert.equal(memItem.category, 'memory');
assert.equal(memItem.preview, '金曜の夜は 19:00 から読み聞かせ会。');
assert.equal(graph.items.find((i) => i.id === 'memory:profile:1:fff000fff000')?.source, 'profile');
assert.equal(graph.items.find((i) => i.id === 'memory:profile:1:fff000fff000')?.preview, '');
assert.deepEqual(graph.edges, [
  { source: 'moon-library-guide', target: 'star-storytelling' },
  { source: 'memory:memory:0:abc123def456', target: 'moon-library-guide', weight: 3 },
  { source: 'memory:profile:1:fff000fff000', target: 'memory:memory:0:abc123def456' },
]);
assert.deepEqual(graph.clusters, [{ category: 'library', count: 2 }, { category: 'memory', count: 2 }]);
assert.deepEqual(graph.stats, {
  skills: 2, memories: 2, totalNodes: 4, relatedEdges: 1, memorySkillEdges: 1, totalEdges: 3,
  categories: 2, linkedNodes: 4, isolatedPct: 0, agentCreated: 1, used: 2,
  topCategories: [{ category: 'library', count: 2 }, { category: 'memory', count: 2 }],
});
assert.equal(graph.stats.totalNodes, graph.items.length);
assert.equal(graph.stats.totalEdges, graph.edges.length);

// Minimal payload: missing stats/clusters/memory/edges are tolerated and derived.
const sparse = normalizeMemoryGraph({
  nodes: [
    { id: 's1', kind: 'skill', category: 'ops', useCount: 0, timestamp: 1_700_000_000 },
    { id: 'memory:memory:0:fp', kind: 'memory', memorySource: 'memory' },
  ],
});
assert.equal(sparse.items[0].title, 's1');
assert.equal(sparse.edges.length, 0);
assert.deepEqual(sparse.clusters, [{ category: 'memory', count: 1 }, { category: 'ops', count: 1 }]);
assert.deepEqual(sparse.stats.topCategories, sparse.clusters);
assert.equal(sparse.stats.skills, 1);
assert.equal(sparse.stats.memories, 1);
assert.equal(sparse.stats.isolatedPct, 100);
assert.throws(() => normalizeMemoryGraph({}), MemoryUnavailableError);
assert.throws(() => normalizeMemoryGraph([]), MemoryUnavailableError);
assert.throws(() => normalizeMemoryGraph(null), MemoryUnavailableError);

// preview / id helpers
assert.equal(memoryPreview('  A   B\n C  '), 'A B C');
assert.equal(memoryPreview('見出し\n本文です。', '見出し'), '本文です。');
assert.equal(memoryPreview(''), '');
assert.equal(memoryPreview('x'.repeat(150)).length, 100);
assert(memoryPreview('x'.repeat(150)).endsWith('…'));
assert.deepEqual(parseMemoryNodeId('memory:profile:3:abcdef123456'), { source: 'profile', index: 3, fingerprint: 'abcdef123456' });
assert.deepEqual(parseMemoryNodeId('memory:memory:0'), { source: 'memory', index: 0, fingerprint: null });
assert.equal(parseMemoryNodeId('memory:other:0:abc'), null);
assert.equal(parseMemoryNodeId('memory:memory:-1:abc'), null);
assert.equal(parseMemoryNodeId('skill-name'), null);
assert.equal(memoryNodeKind('memory:memory:0:abc'), 'memory');
assert.equal(memoryNodeKind('star-storytelling'), 'skill');

// ---------------------------------------------------------------- filters / counts / sort / graph data
const counts = memoryFilterCounts(graph.items);
assert.deepEqual(counts, { all: 4, memory: 1, user: 1, skill: 2 });
assert.deepEqual(graph.items.filter((i) => matchesMemoryFilter(i, 'memory')).map((i) => i.id), ['memory:memory:0:abc123def456']);
assert.deepEqual(graph.items.filter((i) => matchesMemoryFilter(i, 'user')).map((i) => i.id), ['memory:profile:1:fff000fff000']);
assert.deepEqual(graph.items.filter((i) => matchesMemoryFilter(i, 'skill')).map((i) => i.id), ['moon-library-guide', 'star-storytelling']);
assert.equal(matchesMemoryQuery(graph.items[0], 'LIBRARY'), true);
assert.equal(matchesMemoryQuery(graph.items[1], 'star'), true); // title
assert.equal(matchesMemoryQuery(graph.items[2], '読み聞かせ'), true); // preview
assert.equal(matchesMemoryQuery(graph.items[2], 'library'), false);
assert.equal(matchesMemoryQuery(graph.items[0], '   '), true);
assert.deepEqual(filterMemoryItems(graph.items, '', 'skill').map((i) => i.id), ['moon-library-guide', 'star-storytelling']);
assert.deepEqual(filterMemoryItems(graph.items, '読み聞かせ', 'all').map((i) => i.id), ['memory:memory:0:abc123def456']);
assert.deepEqual(filterMemoryItems(graph.items, 'STAR', 'all').map((i) => i.id), ['star-storytelling']);
assert.deepEqual(filterMemoryItems(graph.items, 'star', 'memory'), []);
assert.deepEqual(filterMemoryItems(graph.items, '', 'all').map((i) => i.id), [
  'moon-library-guide', // pinned
  'star-storytelling', // useCount 2 > 0
  'memory:memory:0:abc123def456', // memory: useCount null -> 0, timestamp null, order 2
  'memory:profile:1:fff000fff000', // order 3
]);
const unsorted = [...graph.items].reverse();
const sortedCopy = sortMemoryItems(unsorted);
assert.deepEqual(sortedCopy.map((i) => i.id), filterMemoryItems(graph.items, '', 'all').map((i) => i.id));
assert.deepEqual(unsorted.map((i) => i.id), [...graph.items].reverse().map((i) => i.id), 'sort never mutates input');
assert.deepEqual(degreesOf(graph.edges), {
  'moon-library-guide': 2, 'star-storytelling': 1,
  'memory:memory:0:abc123def456': 2, 'memory:profile:1:fff000fff000': 1,
});
// Ids that collide with Object.prototype keys are ordinary graph node ids.
const protoDegrees = degreesOf([
  { source: 'constructor', target: 'toString' },
  { source: 'constructor', target: '__proto__' },
  { source: '__proto__', target: 'normal' },
]);
assert.equal(protoDegrees.constructor, 2);
assert.equal(protoDegrees.toString, 1);
assert.equal(protoDegrees['__proto__'], 2);
assert.equal(protoDegrees.normal, 1);
assert.equal(protoDegrees.hasOwnProperty, undefined);
assert.equal(Object.hasOwn(protoDegrees, '__proto__'), true);
assert.deepEqual(degreesOf([]), {});
assert.equal(adjacentEdges(graph.edges, 'moon-library-guide').length, 2);
assert.equal(adjacentEdges(graph.edges, 'nope').length, 0);
assert.deepEqual(clustersForItems(graph.items), [{ category: 'library', count: 2 }, { category: 'memory', count: 2 }]);

// ---------------------------------------------------------------- detail normalization + API paths + error mapping
assert.deepEqual(
  normalizeMemoryDetail({ ok: true, kind: 'memory', id: 'm1', label: '見出し', content: '全文' }, 'req'),
  { id: 'm1', kind: 'memory', title: '見出し', content: '全文' },
);
assert.equal(normalizeMemoryDetail({ ok: true, content: '全文' }, 'memory:memory:0:fp').kind, 'memory');
assert.throws(() => normalizeMemoryDetail({ ok: true }, 'x'), MemoryUnavailableError);
assert.throws(() => normalizeMemoryDetail(null, 'x'), MemoryUnavailableError);
const staleDetailErr = (() => { try { normalizeMemoryDetail({ ok: false, message: 'memory node id is stale — refresh the graph' }, 'x'); } catch (e) { return e; } })();
assert(staleDetailErr instanceof MemoryRequestError);
assert.equal(staleDetailErr.kind, 'stale');
assert.equal(staleDetailErr.message, MEMORY_STALE_MESSAGE);
assert.equal(isMemoryStale(staleDetailErr), true);
assert.equal(shouldRefreshAfterMemoryError(staleDetailErr), true);

assert.equal(memoryGraphPath('default profile'), '/api/learning/graph?profile=default%20profile');
assert.equal(memoryNodePath('default', 'a/b c'), '/api/learning/node?id=a%2Fb%20c&profile=default');

interface RecordedCall { path: string; method: string; body?: unknown; headers?: Record<string, string> }
function stubClient(handler: (path: string, init?: RequestInit) => unknown) {
  const calls: RecordedCall[] = [];
  const client = {
    async requestJson(path: string, init?: RequestInit) {
      let body: unknown;
      if (typeof init?.body === 'string') {
        try { body = JSON.parse(init.body); } catch { body = init.body; }
      }
      const headers = init?.headers === undefined ? undefined
        : Object.fromEntries(new Headers(init.headers).entries());
      calls.push({ path, method: (init?.method ?? 'GET').toUpperCase(), body, ...(headers && { headers }) });
      return handler(path, init);
    },
  };
  return { client, calls };
}

{
  const { client, calls } = stubClient((path) => {
    if (path.startsWith('/api/learning/graph')) return rawGraph;
    if (path.startsWith('/api/learning/node?id=')) {
      return { ok: true, kind: 'skill', id: 'moon-library-guide', label: 'moon-library-guide', content: '# guide' };
    }
    return { ok: true, message: 'done' };
  });
  const fetched = await fetchMemoryGraph(client as never, 'default');
  assert.equal(fetched.items.length, 4);
  assert.deepEqual(calls.at(-1), {
    path: '/api/learning/graph?profile=default', method: 'GET', body: undefined,
    headers: { 'cache-control': 'no-store', pragma: 'no-cache' },
  });
  const detail = await fetchMemoryNode(client as never, 'default', 'moon-library-guide');
  assert.equal(detail.content, '# guide');
  assert.deepEqual(calls.at(-1), {
    path: '/api/learning/node?id=moon-library-guide&profile=default', method: 'GET', body: undefined,
    headers: { 'cache-control': 'no-store', pragma: 'no-cache' },
  });
  const edited = await editMemoryNode(client as never, 'default', 'moon-library-guide', 'new content');
  assert.deepEqual(edited, { ok: true, message: 'done' });
  assert.deepEqual(calls.at(-1), {
    path: '/api/learning/node?profile=default', method: 'PUT',
    body: { id: 'moon-library-guide', content: 'new content', profile: 'default' },
    headers: { 'content-type': 'application/json' },
  });
  const deleted = await deleteMemoryNode(client as never, 'default', 'moon-library-guide');
  assert.deepEqual(deleted, { ok: true, message: 'done' });
  assert.deepEqual(calls.at(-1), {
    path: '/api/learning/node?profile=default', method: 'DELETE',
    body: { id: 'moon-library-guide', profile: 'default' },
    headers: { 'content-type': 'application/json' },
  });
}

// Empty memory edit is refused before hitting the network (use delete instead).
{
  const { client, calls } = stubClient(() => ({ ok: true }));
  await assert.rejects(
    editMemoryNode(client as never, 'default', 'memory:memory:0:abc', '   \n '),
    (e: unknown) => e instanceof MemoryRequestError && e.kind === 'empty_content' && e.message === MEMORY_EMPTY_EDIT_MESSAGE,
  );
  assert.match(MEMORY_EMPTY_EDIT_MESSAGE, /削除/);
  await assert.rejects(
    editMemoryNode(client as never, 'default', 'some-skill', '  '),
    (e: unknown) => e instanceof MemoryRequestError && e.kind === 'validation',
  );
  assert.equal(calls.length, 0);
  await assert.rejects(fetchMemoryNode(client as never, 'default', '  '), MemoryRequestError);
}

// ok:false responses map known Hermes messages to distinct Japanese errors.
{
  const rejectWith = async (response: unknown, op: 'edit' | 'delete') => {
    const { client } = stubClient(() => response);
    try {
      if (op === 'edit') await editMemoryNode(client as never, 'default', 'memory:memory:0:abc', 'new');
      else await deleteMemoryNode(client as never, 'default', 'memory:memory:0:abc');
    } catch (e) { return e; }
    return null;
  };
  const stale = await rejectWith({ ok: false, message: 'memory node id is stale — refresh the graph' }, 'edit') as MemoryRequestError;
  assert.equal(stale.kind, 'stale');
  assert.equal(stale.message, MEMORY_STALE_MESSAGE);
  assert.equal(isMemoryStale(stale), true);
  assert.equal(shouldRefreshAfterMemoryError(stale), true);
  const pinned = await rejectWith({ ok: false, message: "'guide' is pinned — unpin it first (hermes curator unpin guide)" }, 'delete') as MemoryRequestError;
  assert.equal(pinned.kind, 'pinned');
  assert.equal(pinned.message, MEMORY_PINNED_DELETE_MESSAGE);
  assert.match(pinned.message, /ピン留め/);
  assert.equal(shouldRefreshAfterMemoryError(pinned), false);
  const empty = await rejectWith({ ok: false, message: 'empty memory — use delete to remove it' }, 'edit') as MemoryRequestError;
  assert.equal(empty.kind, 'empty_content');
  assert.equal(empty.message, MEMORY_EMPTY_EDIT_MESSAGE);
  const budget = await rejectWith({ ok: false, message: 'Replacement would put memory at 2300/2200 chars. Shorten the new content.' }, 'edit') as MemoryRequestError;
  assert.equal(budget.kind, 'over_budget');
  assert.equal(budget.message, MEMORY_OVER_BUDGET_MESSAGE);
  const missing = await rejectWith({ ok: false, message: "skill 'nope' not found" }, 'edit') as MemoryRequestError;
  assert.equal(missing.kind, 'not_found');
  assert.equal(isMemoryNotFound(missing), true);
  assert.equal(shouldRefreshAfterMemoryError(missing), true);
  const validation = await rejectWith({ ok: false, message: 'Skill content cannot be empty.' }, 'edit') as MemoryRequestError;
  assert.equal(validation.kind, 'validation');
  assert.equal(shouldRefreshAfterMemoryError(validation), false);
  const unknown = await rejectWith({ ok: false, message: 'something strange happened' }, 'edit') as MemoryRequestError;
  assert.equal(unknown.kind, 'edit_failed');
  assert.match(unknown.message, /文字数上限|一覧が古く/);
  assert.equal(shouldRefreshAfterMemoryError(unknown), true);
}

// HTTP/transport failures: unsupported server vs domain errors.
{
  const statusError = (status: number, extra: Record<string, unknown> = {}) =>
    Object.assign(Error(`HTTP ${status}`), { status, ...extra });
  for (const failure of [
    statusError(404), statusError(405), statusError(501), new SyntaxError('bad json'), Error('No HTTP session'),
  ]) {
    const { client } = stubClient(() => { throw failure; });
    await assert.rejects(fetchMemoryGraph(client as never, 'default'), MemoryUnavailableError);
    assert.equal(isMemoryUnavailable(failure), true);
    assert.equal(memoryErrorMessage(failure), MEMORY_UNAVAILABLE_MESSAGE);
  }
  {
    const { client } = stubClient(() => { throw statusError(405); });
    await assert.rejects(editMemoryNode(client as never, 'default', 'memory:memory:0:abc', 'x'), MemoryUnavailableError);
    await assert.rejects(deleteMemoryNode(client as never, 'default', 'memory:memory:0:abc'), MemoryUnavailableError);
    await assert.rejects(fetchMemoryNode(client as never, 'default', 'x'), MemoryUnavailableError);
  }
  {
    // Detail 404 is a domain "not found" (the route exists; the node is gone/stale).
    const { client } = stubClient(() => { throw statusError(404); });
    await assert.rejects(fetchMemoryNode(client as never, 'default', 'gone'), (e: unknown) =>
      e instanceof MemoryRequestError && e.kind === 'not_found' && /見つかりません/.test(e.message));
  }
  {
    const { client } = stubClient(() => { throw statusError(400); });
    await assert.rejects(editMemoryNode(client as never, 'default', 'skill-x', 'new'), (e: unknown) =>
      e instanceof MemoryRequestError && e.kind === 'edit_failed' && /文字数上限|一覧が古く/.test(e.message));
    await assert.rejects(deleteMemoryNode(client as never, 'default', 'skill-x'), (e: unknown) =>
      e instanceof MemoryRequestError && e.kind === 'delete_failed' && /ピン留め|一覧が古い/.test(e.message));
  }
  {
    const { client } = stubClient(() => {
      throw statusError(400, { detail: 'memory node id is stale — refresh the graph' });
    });
    await assert.rejects(editMemoryNode(client as never, 'default', 'm', 'x'), (e: unknown) =>
      e instanceof MemoryRequestError && e.kind === 'stale');
  }
  {
    const { client } = stubClient(() => { throw statusError(400, { detail: "'guide' is pinned — unpin it first" }); });
    await assert.rejects(deleteMemoryNode(client as never, 'default', 'guide'), (e: unknown) =>
      e instanceof MemoryRequestError && e.kind === 'pinned' && /ピン留め/.test(e.message));
  }
  {
    const { client } = stubClient(() => { throw statusError(404, { detail: "skill 'x' not found" }); });
    await assert.rejects(deleteMemoryNode(client as never, 'default', 'x'), (e: unknown) =>
      e instanceof MemoryRequestError && e.kind === 'not_found');
  }
  {
    const { client } = stubClient(() => { throw statusError(404); });
    await assert.rejects(deleteMemoryNode(client as never, 'default', 'memory:memory:0:abc'), MemoryUnavailableError);
  }
  {
    const { client } = stubClient(() => { throw statusError(403); });
    await assert.rejects(editMemoryNode(client as never, 'default', 'skill', 'x'), (e: unknown) =>
      e instanceof MemoryRequestError && e.kind === 'forbidden');
  }
  {
    const { client } = stubClient(() => { throw statusError(401); });
    await assert.rejects(editMemoryNode(client as never, 'default', 'skill', 'x'), (e: unknown) =>
      e instanceof MemoryRequestError && e.kind === 'auth');
  }
  {
    const { client } = stubClient(() => { throw statusError(500); });
    await assert.rejects(editMemoryNode(client as never, 'default', 'skill', 'x'), (e: unknown) =>
      e instanceof MemoryRequestError && /サーバー/.test(e.message));
  }
  {
    const { client } = stubClient(() => { throw Error('network down'); });
    await assert.rejects(editMemoryNode(client as never, 'default', 'skill', 'x'), /network down/);
    assert.equal(memoryErrorMessage(Error('network down')), MEMORY_OFFLINE_MESSAGE);
  }
  {
    const { client } = stubClient(() => ({}));
    await assert.rejects(editMemoryNode(client as never, 'default', 'skill', 'x'), MemoryUnavailableError);
    await assert.rejects(deleteMemoryNode(client as never, 'default', 'skill'), MemoryUnavailableError);
  }
  {
    const { client } = stubClient(() => { throw new SyntaxError('bad json'); });
    await assert.rejects(fetchMemoryNode(client as never, 'default', 'x'), MemoryUnavailableError);
  }
}

// memoryErrorMessage / classification sanity.
assert.equal(memoryErrorMessage(new MemoryUnavailableError()), MEMORY_UNAVAILABLE_MESSAGE);
assert.equal(memoryErrorMessage(new MemoryRequestError('pinned', '固定です')), '固定です');
assert.equal(isMemoryNotFoundError({ status: 404 }) && isMemoryNotFoundError({ kind: 'not_found' }), true);
assert.equal(isMemoryStaleError(new Error('memory node id is stale — refresh the graph')), true);
assert.equal(isMemoryUnavailable(new MemoryUnavailableError()), true);
assert.equal(isMemoryUnavailable(new MemoryRequestError('validation', 'x')), false);
assert.equal(shouldRefreshAfterMemoryError({ status: 404 }), true);
assert.equal(shouldRefreshAfterMemoryError({ status: 400 }), false);

// ---------------------------------------------------------------- connection key + request gate
{
  const baseAuth = { demo: false, origin: 'https://hermes.example', username: 'owner', subject: 'sub-1', issuer: 'local' };
  const owner = { demo: false, scope: 'acct-1' };
  const key = memoryConnectionKey(baseAuth, owner, 'default');
  assert.equal(memoryConnectionKey({ ...baseAuth, state: 'reconnecting' }, owner, 'default'), key);
  assert.notEqual(memoryConnectionKey(baseAuth, owner, 'research-bot'), key);
  assert.notEqual(memoryConnectionKey({ ...baseAuth, origin: 'https://other.example' }, owner, 'default'), key);
  assert.notEqual(memoryConnectionKey({ ...baseAuth, username: 'other' }, owner, 'default'), key);
  assert.notEqual(memoryConnectionKey({ ...baseAuth, subject: 'sub-2' }, owner, 'default'), key);
  assert.notEqual(memoryConnectionKey(baseAuth, { demo: true, scope: null }, 'default'), key);
  assert.notEqual(memoryConnectionKey(baseAuth, { demo: false, scope: 'acct-2' }, 'default'), key);

  const gate = createRequestGate();
  const first = gate.begin();
  assert.equal(gate.isCurrent(first), true);
  const second = gate.begin();
  assert.equal(gate.isCurrent(first), false, 'a newer request supersedes the older token');
  assert.equal(gate.isCurrent(second), true);
  gate.invalidate();
  assert.equal(gate.isCurrent(second), false, 'profile/account switch invalidates in-flight requests');
  const afterSwitch = gate.begin();
  assert.equal(gate.isCurrent(second), false);
  assert.equal(gate.isCurrent(afterSwitch), true);

  // Simulated stale response: only the request whose key is still current may apply.
  let currentKey = key;
  let applied: MemoryGraph | null = null;
  const token = gate.begin();
  const requestKey = currentKey;
  const settle = (fresh: MemoryGraph) => {
    if (!gate.isCurrent(token) || currentKey !== requestKey) return;
    applied = fresh;
  };
  currentKey = memoryConnectionKey(baseAuth, owner, 'research-bot');
  gate.invalidate();
  gate.begin();
  settle(normalizeMemoryGraph(rawGraph));
  assert.equal(applied, null, 'stale-profile graph result is discarded');
}

// ---------------------------------------------------------------- test-profile write allowlist
{
  const node = '/api/learning/node';
  const T = TEST_PROFILE;
  const putOk = JSON.stringify({ id: 'memory:memory:0:abc', content: 'new', profile: T });
  const delOk = JSON.stringify({ id: 'memory:memory:0:abc', profile: T });
  assert.equal(isTestHttpWrite(`${node}?profile=${T}`, 'PUT', putOk), true);
  assert.equal(isTestHttpWrite(`${node}?profile=${T}`, 'DELETE', delOk), true);
  assert.equal(isTestHttpWrite(`${node}?profile=${T}`, 'PUT', JSON.stringify({ id: 'x', content: 'c' })), true);
  assert.equal(isTestHttpWrite(node, 'PUT', putOk), true);
  assert.equal(isTestHttpWrite(node, 'DELETE', delOk), true);
  assert.equal(isTestHttpWrite(`${node}?profile=default`, 'PUT', putOk), true); // body.profile wins over query
  assert.equal(isTestHttpWrite(`${node}?profile=${T}`, 'DELETE'), true);
  for (const [path, method, body] of [
    [`${node}?profile=default`, 'PUT', JSON.stringify({ id: 'x', content: 'c' })],
    [`${node}?profile=default`, 'DELETE', JSON.stringify({ id: 'x' })],
    [`${node}?profile=${T}`, 'PUT', JSON.stringify({ id: 'x', content: 'c', profile: 'default' })],
    [`${node}?profile=${T}`, 'DELETE', JSON.stringify({ id: 'x', profile: 'default' })],
    [node, 'PUT', JSON.stringify({ id: 'x', content: 'c' })],
    [node, 'DELETE', JSON.stringify({ id: 'x' })],
    [node, 'PUT', JSON.stringify({ id: 'x', content: 'c', profile: 'default' })],
    [`${node}?profile=${T}`, 'PUT', 'not json'],
    [`${node}?profile=${T}`, 'PUT', '[]'],
    // Non-string bodies (objects / binary / form data) are never valid JSON write bodies.
    [`${node}?profile=${T}`, 'PUT', { id: 'x', content: 'c', profile: T }],
    [`${node}?profile=${T}`, 'DELETE', { id: 'x', profile: T }],
    [node, 'PUT', { id: 'x', content: 'c', profile: T }],
    [`${node}?profile=${T}`, 'PUT', new Blob([putOk])],
    [`${node}?profile=${T}`, 'PUT', new ArrayBuffer(8)],
    [`${node}?profile=${T}`, 'PUT', new Uint8Array(8)],
    [`${node}?profile=${T}`, 'PUT', new FormData()],
    [`${node}?profile=${T}`, 'DELETE', new URLSearchParams({ profile: T })],
    [`${node}?profile=${T}`, 'PUT', 42],
    [`${node}?profile=${T}`, 'POST', putOk],
    [`${node}?profile=${T}`, 'GET', undefined],
    [`${node}?profile=${T}&x=1`, 'PUT', putOk],
    [`${node}?profile=${T}#frag`, 'PUT', putOk],
    [`/api/learning/graph?profile=${T}`, 'PUT', putOk],
  ] as const) {
    assert.equal(isTestHttpWrite(path, method, body), false, `${method} ${path} ${String(body)}`);
  }
  // Existing allowlist entries keep working.
  assert.equal(isTestHttpWrite('/api/config?profile=hermate-test', 'PUT', JSON.stringify({ config: {} })), true);
  // Exact test query pins the target even without a body; no query and no body is denied.
  assert.equal(isTestHttpWrite(`/api/learning/node?profile=${T}`, 'PUT', undefined), true);
  assert.equal(isTestHttpWrite('/api/learning/node', 'PUT', undefined), false);
}

// ---------------------------------------------------------------- prefs: showMemoryUpdates
{
  const { DEFAULT_PREFS, getPrefs, loadPrefs, updatePrefs } = await import('../src/storage/prefs-store.ts?memory-prefs');
  disk.clear();
  setItemCalls.length = 0;
  disk.set('hermate.prefs.v1', JSON.stringify({ onboardingSeen: true }));
  assert.equal(DEFAULT_PREFS.showMemoryUpdates, false);
  const loaded = await loadPrefs();
  assert.equal(loaded.showMemoryUpdates, false);
  assert.equal(loaded.showToolCalls, false);
  assert.equal(loaded.showThinking, false);
  assert.equal(setItemCalls.length, 0, 'loading legacy prefs never writes');
  await updatePrefs({ showMemoryUpdates: true });
  assert.equal(getPrefs().showMemoryUpdates, true);
  assert.equal(getPrefs().showToolCalls, false);
  assert.equal(JSON.parse(disk.get('hermate.prefs.v1')!).showMemoryUpdates, true);
  assert.equal(JSON.parse(disk.get('hermate.prefs.v1')!).showToolCalls, false);
  await updatePrefs({ showToolCalls: true, showMemoryUpdates: false });
  assert.deepEqual([getPrefs().showMemoryUpdates, getPrefs().showToolCalls], [false, true]);
  assert.deepEqual(
    [JSON.parse(disk.get('hermate.prefs.v1')!).showMemoryUpdates, JSON.parse(disk.get('hermate.prefs.v1')!).showToolCalls],
    [false, true],
  );

  // Non-boolean stored values sanitize to false on a fresh load.
  disk.set('hermate.prefs.v1', JSON.stringify({ showMemoryUpdates: 'true', showToolCalls: 1 }));
  const fresh = await import('../src/storage/prefs-store.ts?memory-prefs-raw');
  const sanitized = await fresh.loadPrefs();
  assert.equal(sanitized.showMemoryUpdates, false);
  assert.equal(sanitized.showToolCalls, false);

  // Demo mode keeps the toggle in memory only and never touches AsyncStorage.
  const writes = setItemCalls.length;
  const exitDemo = enterDemoAccount();
  assert.equal(getPrefs().showMemoryUpdates, false);
  await updatePrefs({ showMemoryUpdates: true });
  assert.equal(getPrefs().showMemoryUpdates, true);
  assert.equal(setItemCalls.length, writes);
  exitDemo();
  assert.equal(getPrefs().showMemoryUpdates, false);
}

// ---------------------------------------------------------------- note detection
const memorySuccess = JSON.stringify({
  success: true, done: true, target: 'memory', message: 'Entry added.', entry_count: 3,
  usage: { memory: 42 }, note: 'Write saved.',
});
const skillSuccess = JSON.stringify({ success: true, message: "Skill 'star-storytelling' updated (full rewrite)." });
const memoryStaged = JSON.stringify({
  success: true, staged: true, pending_id: 'pending-1', message: 'Waiting for approval',
});
const memoryProposalStaged = JSON.stringify({
  success: true, staged: true, proposal_staged: true, pending_id: 7, message: 'Background review staged',
});
const skillStaged = JSON.stringify({
  success: true, staged: true, pending_id: 2, gist: 'update skill', message: 'Staged for approval',
});
const memoryFailure = JSON.stringify({ success: false, error: 'Content is required for add' });
const toolError = JSON.stringify({ error: 'Refused', success: false });
const args = { target: 'memory', operations: [{ action: 'add', content: 'x' }] };

assert.equal(memoryToolKind('memory'), 'memory');
assert.equal(memoryToolKind('skill_manage'), 'skill');
assert.equal(memoryToolKind('read_file'), null);
assert.equal(memoryNoteLabel('memory'), '記憶を更新しました');
assert.equal(memoryNoteLabel('skill'), 'スキルを更新しました');
assert.equal(memoryNoteKey('call-1'), 'mem:call-1');
assert.equal(memoryNoteKey(' '), null);
assert.deepEqual(memoryNoteFor('call-1', 'memory', args, { result_text: memorySuccess }), { key: 'mem:call-1', kind: 'memory' });
assert.equal(memoryNoteFor('', 'memory', args, { result_text: memorySuccess }), null);

assert.equal(memoryNoteFromTool('memory', args, memorySuccess), 'memory');
assert.equal(memoryNoteFromTool('memory', args, { result_text: memorySuccess }), 'memory');
assert.equal(memoryNoteFromTool('memory', args, { output: memorySuccess }), 'memory');
assert.equal(memoryNoteFromTool('memory', args, { text: memorySuccess }), 'memory');
assert.equal(memoryNoteFromTool('memory', args, { result: { success: true, done: true } }), 'memory');
assert.equal(memoryNoteFromTool('memory', args, { result: { ok: true } }), 'memory');
assert.equal(memoryNoteFromTool('memory', args, { result: memorySuccess }), 'memory');
assert.equal(memoryNoteFromTool('skill_manage', {}, { result_text: skillSuccess }), 'skill');
assert.equal(memoryNoteFromTool('skill_manage', {}, { result: { success: true, message: 'ok' } }), 'skill');
// Real transcript projection includes `content` for skill_manage rows (memory rows omit it).
assert.equal(memoryNoteFromTool('skill_manage', {}, {
  role: 'tool', name: 'skill_manage', content: JSON.stringify({ success: true }),
}), 'skill');
assert.equal(memoryNoteFromTool('read_file', args, { result_text: memorySuccess }), null);
assert.equal(memoryNoteFromTool('', args, { result_text: memorySuccess }), null);

// Missing/empty tool results (e.g. Hermes' compact session.transcript omits memory results)
// must not count as success: only an explicit success in the result produces a note.
for (const omitted of [
  undefined,
  null,
  {},
  { role: 'tool', name: 'memory', tool_call_id: 'call-mem' },
  { role: 'tool', name: 'memory', tool_call_id: 'call-mem', text: '' },
  { role: 'tool', name: 'memory', tool_call_id: 'call-mem', text: 'Entry added.' },
  { output: 'Entry added.' },
  { result: {} },
  { result: { message: 'Entry added.' } },
]) {
  assert.equal(memoryNoteFromTool('memory', args, omitted), null, `omitted ${String(omitted && JSON.stringify(omitted))}`);
  assert.equal(memoryNoteFromTool('skill_manage', {}, omitted), null, `omitted skill ${String(omitted && JSON.stringify(omitted))}`);
}

// Failures: existing toolResult flags + success:false / ok:false / error.
for (const failed of [
  { is_error: true, text: memorySuccess },
  { error: 'boom', text: memorySuccess },
  { failed: true, output: memorySuccess },
  { status: 'error', text: memorySuccess },
  { status: 'timeout', text: memorySuccess },
  { exit_code: 2, text: memorySuccess },
  { exitCode: 1, output: memorySuccess },
  { text: memoryFailure },
  { result_text: memoryFailure },
  { result_text: toolError },
  { result: { success: false, error: 'no' } },
  { result_text: JSON.stringify({ ok: false, message: 'nope' }) },
  { result_text: JSON.stringify({ error: 'plain error' }) },
]) {
  assert.equal(memoryNoteFromTool('memory', args, failed), null, `failure ${JSON.stringify(failed)}`);
  assert.equal(memoryNoteFromTool('skill_manage', {}, failed), null, `skill failure ${JSON.stringify(failed)}`);
}
// Staged / pending-approval writes must NOT say "updated" (staged shape: success:true, staged:true, pending_id).
for (const staged of [
  { result_text: memoryStaged },
  { result: memoryStaged },
  { result_text: memoryProposalStaged },
  { result_text: skillStaged },
  { result: { success: true, pending_id: 'p' } },
  { result_text: JSON.stringify({ success: true, status: 'staged' }) },
  { result_text: JSON.stringify({ success: true, status: 'awaiting_approval' }) },
]) {
  assert.equal(memoryNoteFromTool('memory', args, staged), null, `staged ${JSON.stringify(staged)}`);
  assert.equal(memoryNoteFromTool('skill_manage', {}, staged), null, `skill staged ${JSON.stringify(staged)}`);
}
assert.deepEqual(addMemoryNote(undefined, { key: 'a', kind: 'memory' }), [{ key: 'a', kind: 'memory' }]);
assert.deepEqual(addMemoryNote([{ key: 'a', kind: 'memory' }], { key: 'a', kind: 'memory' }), [{ key: 'a', kind: 'memory' }]);
assert.deepEqual(addMemoryNote([{ key: 'a', kind: 'memory' }], { key: 'b', kind: 'skill' }), [
  { key: 'a', kind: 'memory' }, { key: 'b', kind: 'skill' },
]);

// ---------------------------------------------------------------- history: buildChatItems
const ts = 1_700_000_000;
const now = new Date(ts * 1000);
const historyRows: TranscriptMessage[] = [
  { row_id: 1, role: 'user', text: '金曜の催しをメモして', timestamp: ts },
  { row_id: 2, role: 'assistant', text: '', timestamp: ts, tool_calls: [
    { id: 'call-mem', function: { name: 'memory', arguments: JSON.stringify(args) } },
    { id: 'call-skill', function: { name: 'skill_manage', arguments: '{}' } },
  ] },
  { row_id: 3, role: 'tool', tool_call_id: 'call-mem', name: 'memory', context: 'メモリを更新',
    args, text: memorySuccess, timestamp: ts },
  { row_id: 4, role: 'tool', tool_call_id: 'call-skill', name: 'skill_manage', context: 'スキルを更新',
    args: {}, text: skillSuccess, timestamp: ts },
  { row_id: 5, role: 'assistant', text: 'メモしました。', timestamp: ts },
];
const beforeBehavior = buildChatItems(historyRows, now, { showToolCalls: false, showThinking: false });
const explicitOff = buildChatItems(historyRows, now, { showToolCalls: false, showThinking: false, showMemoryUpdates: false });
const expectedOff: ChatItem[] = [
  { kind: 'day', key: 'day:1', label: '今日' },
  { kind: 'user', key: '1', ts, text: '金曜の催しをメモして' },
  { kind: 'bot', key: '5', ts, text: 'メモしました。' },
];
assert.deepEqual(beforeBehavior, expectedOff, 'OFF output matches pre-#182 shape');
assert.deepEqual(explicitOff, expectedOff);
assert.deepEqual(beforeBehavior, buildChatItems(historyRows, now));
assert.doesNotMatch(JSON.stringify(beforeBehavior), /memoryNotes|mem:/);

const memoryOn = buildChatItems(historyRows, now, MEM);
assert.deepEqual(memoryOn.map((i) => i.kind), ['day', 'user', 'bot']);
assert.deepEqual(memoryOn.filter((i) => i.kind !== 'day').map((i) => i.key), ['1', '5']);
const historyBot = memoryOn.filter((i) => i.kind === 'bot')[0];
assert(historyBot.kind === 'bot');
assert.equal(historyBot.key, '5');
assert.equal(historyBot.text, 'メモしました。');
assert.equal(historyBot.metaOnly, undefined);
assert.deepEqual(historyBot.memoryNotes, [
  { key: 'mem:call-mem', kind: 'memory' },
  { key: 'mem:call-skill', kind: 'skill' },
]);
assert(!('tools' in historyBot) && !('thinking' in historyBot));

// With tool calls ON too, tools and notes coexist on the same turn.
const bothOn = buildChatItems(historyRows, now, MEM_TOOLS_ON);
const bothBot = bothOn.filter((i) => i.kind === 'bot')[0];
assert(bothBot.kind === 'bot');
assert.equal(bothBot.tools?.length, 2);
assert.deepEqual(bothBot.memoryNotes, historyBot.memoryNotes);
assert.equal(bothBot.key, historyBot.key);
assert.deepEqual(buildChatItems(historyRows, now, ON).filter((i) => i.kind === 'bot')[0], {
  kind: 'bot', key: '5', ts, text: 'メモしました。', tools: bothBot.tools,
});

// Failed/staged memory tool rows produce no note and don't alter the OFF item keys.
const failedRows: TranscriptMessage[] = [
  { row_id: 20, role: 'user', text: '失敗する更新', timestamp: ts },
  { row_id: 21, role: 'assistant', text: '', timestamp: ts, tool_calls: [
    { id: 'call-fail', function: { name: 'memory', arguments: JSON.stringify(args) } },
    { id: 'call-staged', function: { name: 'skill_manage', arguments: '{}' } },
  ] },
  { row_id: 22, role: 'tool', tool_call_id: 'call-fail', name: 'memory',
    text: memoryFailure, is_error: true, timestamp: ts },
  { row_id: 23, role: 'tool', tool_call_id: 'call-staged', name: 'skill_manage',
    text: skillStaged, timestamp: ts },
  { row_id: 24, role: 'assistant', text: '更新できませんでした。', timestamp: ts },
];
const failedOn = buildChatItems(failedRows, now, MEM);
assert.deepEqual(failedOn.map((i) => i.kind), ['day', 'user', 'bot']);
const failedBot = failedOn.filter((i) => i.kind === 'bot')[0];
assert(failedBot.kind === 'bot');
assert(!('memoryNotes' in failedBot));
assert.deepEqual(failedOn.filter((i) => i.kind !== 'day').map((i) => i.key), ['20', '24']);

// Real transcript projection omits memory tool results: that row yields no note, while a
// skill_manage row whose content carries {"success":true} still notes.
const omittedRows: TranscriptMessage[] = [
  { row_id: 25, role: 'user', text: 'メモして', timestamp: ts },
  { row_id: 26, role: 'assistant', text: '', timestamp: ts, tool_calls: [
    { id: 'call-mem-omitted', function: { name: 'memory', arguments: JSON.stringify(args) } },
    { id: 'call-skill-content', function: { name: 'skill_manage', arguments: '{}' } },
  ] },
  { row_id: 27, role: 'tool', tool_call_id: 'call-mem-omitted', name: 'memory', args, timestamp: ts },
  { row_id: 28, role: 'tool', tool_call_id: 'call-skill-content', name: 'skill_manage',
    args: {}, content: JSON.stringify({ success: true }), timestamp: ts },
  { row_id: 29, role: 'assistant', text: 'メモしました。', timestamp: ts },
];
const omittedOn = buildChatItems(omittedRows, now, MEM);
const omittedBot = omittedOn.filter((i) => i.kind === 'bot')[0];
assert(omittedBot.kind === 'bot');
assert.deepEqual(omittedBot.memoryNotes, [{ key: 'mem:call-skill-content', kind: 'skill' }]);

// A tool activity-only turn (no answer text) becomes a metaOnly bot only when notes exist.
const noteOnlyRows: TranscriptMessage[] = [
  { row_id: 30, role: 'assistant', text: '', tool_calls: [
    { id: 'only-note', function: { name: 'memory', arguments: JSON.stringify(args) } },
  ] },
  { row_id: 31, role: 'tool', tool_call_id: 'only-note', name: 'memory', text: memorySuccess },
];
assert.deepEqual(buildChatItems(noteOnlyRows, now), []);
assert.deepEqual(buildChatItems(noteOnlyRows, now, { showToolCalls: false, showThinking: false, showMemoryUpdates: false }), []);
const noteOnly = buildChatItems(noteOnlyRows, now, MEM);
assert.equal(noteOnly.length, 1);
assert.deepEqual(noteOnly[0], {
  kind: 'bot', key: 'meta:31', ts: undefined, text: '', metaOnly: true,
  memoryNotes: [{ key: 'mem:only-note', kind: 'memory' }],
});
assert.deepEqual(branchItems(noteOnly), [], 'metaOnly note turns are never branch anchors');
assert.deepEqual(buildChatItems(failedRows.filter((r) => r.row_id != null && r.row_id <= 23 && r.row_id >= 21), now, MEM), []);

// Repeated tool_call_id in one turn keeps one note; an assistant answer row anchors the regular bot.
const dupRows: TranscriptMessage[] = [
  { row_id: 40, role: 'tool', tool_call_id: 'dup', name: 'memory', text: memorySuccess },
  { row_id: 41, role: 'tool', tool_call_id: 'dup', name: 'memory', text: memorySuccess },
  { row_id: 42, role: 'assistant', text: '完了' },
];
const dupBot = buildChatItems(dupRows, now, MEM).filter((i) => i.kind === 'bot')[0];
assert(dupBot.kind === 'bot');
assert.deepEqual(dupBot.memoryNotes, [{ key: 'mem:dup', kind: 'memory' }]);

// classifyRow only exposes successful memory rows when memory notes are ON.
assert.equal(classifyRow(historyRows[2]), 'skip');
assert.equal(classifyRow(historyRows[2], MEM), 'tool');
assert.equal(classifyRow(historyRows[2], MEM_TOOLS_ON), 'tool');
assert.equal(classifyRow(failedRows[3], MEM), 'skip');
assert.equal(classifyRow(failedRows[3], MEM_TOOLS_ON), 'tool');
assert.equal(classifyRow(historyRows[0], MEM), 'user');

// ---------------------------------------------------------------- live: liveFrame / liveItem / strip / dedupe
const liveOffA = newLive('off-mem', 100);
const liveOffB = newLive('off-mem', 100);
const seq: [string, Record<string, unknown>][] = [
  ['message.start', { turn_id: 't' }],
  ['tool.start', { tool_id: 'lt-off', name: 'memory', args }],
  ['tool.complete', { tool_id: 'lt-off', name: 'memory', result_text: memorySuccess }],
  ['message.delta', { turn_id: 't', text: '完了' }],
  ['message.complete', {}],
];
let a = liveOffA, b = liveOffB;
for (const [type, payload] of seq) {
  a = liveFrame(a, type, payload, 1, { showToolCalls: false, showThinking: false, showMemoryUpdates: false });
  b = liveFrame(b, type, payload, 1, DISPLAY_OFF);
}
assert.deepEqual(a, b, 'OFF live frames are identical to DISPLAY_OFF');
assert.doesNotMatch(JSON.stringify(a), /memoryNotes|mem:/);
const offItem = liveItem(a);
assert(offItem);
assert(!('memoryNotes' in offItem));

let live = newLive('live-mem', 100);
for (const [type, payload] of [
  ['message.start', { turn_id: 't' }],
  ['tool.start', { tool_id: 'lt1', name: 'memory', args }],
  ['tool.complete', { tool_id: 'lt1', name: 'memory', result_text: memorySuccess }],
  ['tool.complete', { tool_id: 'lt2', name: 'skill_manage', result_text: skillSuccess }],
  ['tool.complete', { tool_id: 'lt3', name: 'memory', result_text: memoryFailure }],
  ['tool.complete', { tool_id: 'lt4', name: 'skill_manage', result_text: skillStaged }],
  ['tool.complete', { tool_id: 'lt5', name: 'read_file', result_text: 'contents' }],
  ['message.delta', { turn_id: 't', text: '完了' }],
  ['message.complete', {}],
] as [string, Record<string, unknown>][]) {
  live = liveFrame(live, type, payload, 2, MEM);
}
assert.deepEqual(live.memoryNotes, [
  { key: 'mem:lt1', kind: 'memory' },
  { key: 'mem:lt2', kind: 'skill' },
]);
assert(!('detailTools' in live), 'memory notes do not enable tool details');
const liveMemItem = liveItem(live);
assert(liveMemItem);
assert.equal(liveMemItem.key, 'live:live-mem');
assert.deepEqual(liveMemItem.memoryNotes, live.memoryNotes);
assert(!('tools' in liveMemItem));
// Same tool id completing twice keeps one note.
let liveDup = newLive('dup-live', 100);
liveDup = liveFrame(liveDup, 'tool.complete', { tool_id: 'same', name: 'memory', result_text: memorySuccess }, 1, MEM);
liveDup = liveFrame(liveDup, 'tool.complete', { tool_id: 'same', name: 'memory', result_text: memorySuccess }, 2, MEM);
assert.deepEqual(liveDup.memoryNotes, [{ key: 'mem:same', kind: 'memory' }]);

// Tools ON + memory notes ON both survive on the live item.
let liveBoth = newLive('both', 100);
liveBoth = liveFrame(liveBoth, 'tool.complete', { tool_id: 'both1', name: 'skill_manage', result_text: skillSuccess }, 1, MEM_TOOLS_ON);
liveBoth = liveFrame(liveBoth, 'message.delta', { turn_id: 't', text: 'ok' }, 2, MEM_TOOLS_ON);
const liveBothItem = liveItem(liveBoth);
assert(liveBothItem);
assert.equal(liveBothItem.tools?.length, 1);
assert.deepEqual(liveBothItem.memoryNotes, [{ key: 'mem:both1', kind: 'skill' }]);

// stripLiveDetails / stripTailDetails drop notes once the option turns OFF.
assert.equal(stripLiveDetails(live, MEM), live);
const noNotes = stripLiveDetails(live, DISPLAY_OFF);
assert(!('memoryNotes' in noNotes));
assert.deepEqual(noNotes.tools, live.tools);
const strippedOff = stripLiveDetails(live, { showToolCalls: true, showThinking: true, showMemoryUpdates: false });
assert(!('memoryNotes' in strippedOff));
let tail: Tail[] = [];
tail = frameTail(tail, 'tl', 'message.start', {}, 1, MEM);
tail = frameTail(tail, 'tl', 'tool.complete', { tool_id: 'tm', name: 'memory', result_text: memorySuccess }, 2, MEM);
tail = frameTail(tail, 'tl', 'message.delta', { text: '完了' }, 3, MEM);
const tailLive = tail[0];
assert(tailLive.t === 'live');
assert.deepEqual(liveItem(tailLive)?.memoryNotes, [{ key: 'mem:tm', kind: 'memory' }]);
const tailStripped = stripTailDetails(tail, DISPLAY_OFF);
assert(!('memoryNotes' in (tailStripped[0] as Extract<Tail, { t: 'live' }>)));
assert.equal(tailStripped[0].t, 'live');

// Live/history dedupe: only a finished live item drops notes already present in earlier history.
const histItem = { kind: 'bot' as const, key: '5', text: '回答', memoryNotes: [{ key: 'mem:tm', kind: 'memory' as const }] };
const doneTail = frameTail(tail, 'tl', 'message.complete', {}, 4, MEM);
const doneLiveTail = doneTail[0];
assert(doneLiveTail.t === 'live');
const doneLiveItem = liveItem(doneLiveTail);
assert(doneLiveItem && doneLiveItem.live === false);
assert.deepEqual(doneLiveItem.memoryNotes, [{ key: 'mem:tm', kind: 'memory' }]);
const deduped = dedupeMemoryNotes([histItem, doneLiveItem]);
assert.deepEqual(deduped[0], histItem, 'history note is kept');
assert(!('memoryNotes' in deduped[1]), 'the duplicate live note is dropped');

// An active live turn is never deduped against older history (tool ids may be reused across turns).
const activeLiveItem = liveItem(tailLive);
assert(activeLiveItem && activeLiveItem.live === true);
const activeInput = [histItem, activeLiveItem];
const activeComposed = dedupeMemoryNotes(activeInput);
assert.equal(activeComposed, activeInput, 'active live item is not modified');
assert.deepEqual(activeComposed[1].memoryNotes, [{ key: 'mem:tm', kind: 'memory' }]);

// Only duplicated keys are removed from a finished live item; unique notes stay.
const liveWithExtra = { ...doneLiveItem, memoryNotes: [
  { key: 'mem:tm', kind: 'memory' as const },
  { key: 'mem:extra', kind: 'skill' as const },
] };
const dedupedExtra = dedupeMemoryNotes([histItem, liveWithExtra]);
assert.deepEqual(dedupedExtra[1].memoryNotes, [{ key: 'mem:extra', kind: 'skill' }]);

// History items keep duplicate ids across separate turns; no history-history collapsing.
const histSame = { kind: 'bot' as const, key: '9', text: '回答2', memoryNotes: [{ key: 'mem:tm', kind: 'memory' as const }] };
const histUntouched = [histItem, histSame];
assert.equal(dedupeMemoryNotes(histUntouched), histUntouched);
const untouched = [{ kind: 'bot' as const, key: '1', text: 'x' }];
assert.equal(dedupeMemoryNotes(untouched), untouched, 'no notes returns the same array');

// ---------------------------------------------------------------- demo backend: REST graph/detail/edit/delete
function demoMemoryClient(backend: DemoBackend) {
  return {
    async requestJson(path: string, init?: RequestInit) {
      const response = backend.http(path, init);
      return response.json();
    },
  };
}

{
  const backend = new DemoBackend();
  const client = demoMemoryClient(backend);
  const demoGraph = await fetchMemoryGraph(client as never, 'default');
  assert(demoGraph.items.length >= 8);
  const demoPinned = demoGraph.items.find((i) => i.kind === 'skill' && i.pinned);
  assert(demoPinned, 'demo has a pinned skill');
  assert(demoGraph.items.filter((i) => i.kind === 'memory' && i.source === 'memory').length >= 3);
  assert(demoGraph.items.some((i) => i.kind === 'memory' && i.source === 'profile'));
  assert(demoGraph.edges.some((e) => !e.source.startsWith('memory:') && !e.target.startsWith('memory:')));
  assert(demoGraph.edges.some((e) => e.source.startsWith('memory:') && !e.target.startsWith('memory:')));
  assert(demoGraph.clusters.some((c) => c.category === 'memory'));
  assert.equal(demoGraph.stats.totalNodes, demoGraph.items.length);
  assert.equal(demoGraph.stats.totalEdges, demoGraph.edges.length);
  assert(demoGraph.items.every((i) => i.kind !== 'memory' || i.timestamp === null));
  assert(demoGraph.items.every((i) => i.kind !== 'memory' || i.useCount === null));

  // Profile isolation: edits under default never leak into research-bot.
  const researchBefore = await fetchMemoryGraph(client as never, 'research-bot');
  assert.deepEqual(researchBefore.items.map((i) => i.id), demoGraph.items.map((i) => i.id));

  // Detail + full-content edit of a memory entry (fingerprint/id changes; old id becomes stale).
  const targetMem = demoGraph.items.find((i) => i.kind === 'memory' && i.source === 'memory')!;
  const detail = await fetchMemoryNode(client as never, 'default', targetMem.id);
  assert.equal(detail.kind, 'memory');
  assert.equal(detail.id, targetMem.id);
  assert(detail.content.length > 0);
  const updatedContent = '更新したメモリの見出し\n新しい本文です。';
  await editMemoryNode(client as never, 'default', targetMem.id, updatedContent);
  const afterEdit = await fetchMemoryGraph(client as never, 'default');
  assert(!afterEdit.items.some((i) => i.id === targetMem.id), 'memory id changed with its text');
  const editedMem = afterEdit.items.find((i) => i.kind === 'memory' && i.title === '更新したメモリの見出し');
  assert(editedMem);
  assert.equal(editedMem.preview, '新しい本文です。');
  const editedDetail = await fetchMemoryNode(client as never, 'default', editedMem.id);
  assert.equal(editedDetail.content, updatedContent);
  await assert.rejects(editMemoryNode(client as never, 'default', targetMem.id, 'x'), (e: unknown) =>
    e instanceof MemoryRequestError && e.kind === 'stale' && /古く/.test(e.message) && isMemoryStale(e));
  const researchAfter = await fetchMemoryGraph(client as never, 'research-bot');
  assert.deepEqual(researchAfter.items.map((i) => i.id), researchBefore.items.map((i) => i.id));

  // Empty memory content is rejected by the demo server with the Hermes message too.
  assert.throws(
    () => backend.http('/api/learning/node?profile=default', {
      method: 'PUT', body: JSON.stringify({ id: editedMem.id, content: '   ', profile: 'default' }),
    }),
    (e: unknown) => (e as { status?: number }).status === 400 && /empty memory/.test(String((e as { detail?: string }).detail)),
  );
  await assert.rejects(editMemoryNode(client as never, 'default', editedMem.id, '  '), (e: unknown) =>
    e instanceof MemoryRequestError && e.kind === 'empty_content' && /削除/.test(e.message));

  // Over-budget edit maps to a clear "too long" Japanese error.
  const tooLong = '長'.repeat(2300);
  await assert.rejects(editMemoryNode(client as never, 'default', editedMem.id, tooLong), (e: unknown) =>
    e instanceof MemoryRequestError && e.kind === 'over_budget' && /文字数上限/.test(e.message));

  // Delete memory; stale detail afterwards is mapped to stale/refresh guidance.
  await deleteMemoryNode(client as never, 'default', editedMem.id);
  const afterDelete = await fetchMemoryGraph(client as never, 'default');
  assert(!afterDelete.items.some((i) => i.title === '更新したメモリの見出し'));
  await assert.rejects(fetchMemoryNode(client as never, 'default', editedMem.id), (e: unknown) =>
    e instanceof MemoryRequestError && (e as MemoryRequestError).kind === 'stale' && /古く/.test(e.message));

  // Pinned skill delete refused with unpin guidance; unpinned skill edit + delete (archive) works.
  await assert.rejects(deleteMemoryNode(client as never, 'default', demoPinned.id), (e: unknown) =>
    e instanceof MemoryRequestError && e.kind === 'pinned' && /ピン留め/.test(e.message));
  const pinnedAfter = await fetchMemoryGraph(client as never, 'default');
  assert(pinnedAfter.items.some((i) => i.id === demoPinned.id));
  const editableSkill = demoGraph.items.find((i) => i.kind === 'skill' && !i.pinned)!;
  const skillDetail = await fetchMemoryNode(client as never, 'default', editableSkill.id);
  assert.equal(skillDetail.kind, 'skill');
  assert.match(skillDetail.content, /---/);
  const skillContent = `---\nname: ${editableSkill.id}\ndescription: 更新後\n---\n\n# 更新後の手順\n新しい本文`;
  await editMemoryNode(client as never, 'default', editableSkill.id, skillContent);
  const skillDetail2 = await fetchMemoryNode(client as never, 'default', editableSkill.id);
  assert.equal(skillDetail2.content, skillContent);
  const deletableSkill = demoGraph.items.find((i) => i.kind === 'skill' && !i.pinned && i.id !== editableSkill.id)!;
  await deleteMemoryNode(client as never, 'default', deletableSkill.id);
  const afterSkillDelete = await fetchMemoryGraph(client as never, 'default');
  assert(!afterSkillDelete.items.some((i) => i.id === deletableSkill.id));
  assert(!afterSkillDelete.edges.some((e) => e.source === deletableSkill.id || e.target === deletableSkill.id));
  await assert.rejects(fetchMemoryNode(client as never, 'default', 'no-such-skill'), (e: unknown) =>
    e instanceof MemoryRequestError && e.kind === 'not_found');
  await assert.rejects(deleteMemoryNode(client as never, 'default', 'no-such-skill'), (e: unknown) =>
    e instanceof MemoryRequestError && e.kind === 'not_found');

  // Unknown profile: 404 => unavailable state (same classification as a missing route).
  await assert.rejects(fetchMemoryGraph(client as never, 'missing-profile'), MemoryUnavailableError);
  await assert.rejects(fetchMemoryNode(client as never, 'missing-profile', 'x'), MemoryUnavailableError);

  // Demo history sample: memory tool success note appears only with the pref ON.
  const picnicSnap = backend.rpc('session.resume', { session_id: 'demo-picnic', profile: 'default' }) as {
    messages: TranscriptMessage[];
  };
  // The last row is a normal assistant reply so the sidebar/list preview shows text, not tool JSON.
  const lastPicnicRow = picnicSnap.messages.at(-1);
  assert.equal(lastPicnicRow?.role, 'assistant');
  assert.match(String(lastPicnicRow?.text ?? ''), /メモに保存/);
  const sessionsBody = await backend.http('/api/sessions?profile=default').json() as {
    sessions: { id: string; preview?: string }[];
  };
  const picnicSummary = sessionsBody.sessions.find((row) => row.id === 'demo-picnic');
  assert.equal(picnicSummary?.preview, lastPicnicRow?.text);
  assert.doesNotMatch(picnicSummary?.preview ?? '', /\{"success"/);
  const picnicOn = buildChatItems(picnicSnap.messages, new Date(), MEM);
  const picnicBot = picnicOn.filter((i) => i.kind === 'bot').at(-1);
  assert(picnicBot?.kind === 'bot');
  assert(picnicBot.memoryNotes?.some((n) => n.kind === 'memory' && n.key === 'mem:demo-picnic-memory'));
  assert.equal(picnicBot.memoryNotes?.length, 1);
  const picnicOff = buildChatItems(picnicSnap.messages, new Date());
  assert.doesNotMatch(JSON.stringify(picnicOff), /memoryNotes/);
}

// ---------------------------------------------------------------- demo backend: live memory tool trigger
{
  const backend = new DemoBackend();
  const events: { type: string; payload?: Record<string, unknown>; session_id?: string }[] = [];
  let resolveDone: () => void = () => {};
  const done = new Promise<void>((resolve) => { resolveDone = resolve; });
  backend.dispatch = (event) => {
    events.push(event as typeof events[number]);
    if (event.type === 'message.complete' && event.session_id === 'demo-books') resolveDone();
  };
  const sent = backend.rpc('prompt.submit', {
    session_id: 'demo-books', profile: 'default', text: '金曜の催しを覚えておいて', submission_id: 'memo-live-1',
  }) as { status: string; admission_id: string };
  assert.equal(sent.status, 'started');
  await Promise.race([
    done,
    Bun.sleep(7000).then(() => { throw Error('demo live memory turn timed out'); }),
  ]);
  const memoryComplete = events.find((e) => e.type === 'tool.complete' && e.payload?.name === 'memory');
  assert(memoryComplete, 'demo live reply emits a memory tool.complete for a remember request');
  const memoryToolId = String(memoryComplete.payload?.tool_id ?? '');
  assert(memoryToolId, 'memory tool.complete carries a tool_id');
  let live = newLive('demo-memory-live', ts);
  for (const event of events) {
    if (event.session_id !== 'demo-books') continue;
    live = liveFrame(live, event.type, (event.payload ?? {}) as never, ts, MEM);
  }
  assert.deepEqual(live.memoryNotes, [{ key: `mem:${memoryToolId}`, kind: 'memory' }]);
  const liveItemResult = liveItem(live);
  assert(liveItemResult);
  assert.deepEqual(liveItemResult.memoryNotes, [{ key: `mem:${memoryToolId}`, kind: 'memory' }]);
  const transcript = backend.rpc('session.transcript', { session_id: 'demo-books', profile: 'default' }) as {
    rows: TranscriptMessage[];
  };
  const storedBot = buildChatItems(transcript.rows, new Date(), MEM).filter((i) => i.kind === 'bot').at(-1);
  assert(storedBot?.kind === 'bot');
  assert.deepEqual(storedBot.memoryNotes, [{ key: `mem:${memoryToolId}`, kind: 'memory' }]);
}

console.log('memory learning tests passed');
