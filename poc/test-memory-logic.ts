// bun poc/test-memory-logic.ts — pure memory rules: entry ordering/numbering, node matching,
// server-compatible totals, Japanese formatting, id-after-save resolution and graph layout
// (including the design-spec H values and no-overlap checks for representative sizes).
import assert from 'node:assert/strict';
import {
  DEFAULT_MEMORY_LIMITS, MEMORY_BODY_PREVIEW_LIMIT, MEMORY_DELIMITER_LINE_ERROR_TEXT,
  buildMemoryEntries, estimateMemoryLabelWidth, formatMemoryEditFooter, formatMemoryFileCount,
  formatMemoryLimitMessage, formatNumberJa, layoutMemoryGraph, memoryCardCandidatesAfterSave,
  memoryCharCount, memoryContentHasDelimiterLine, memoryEntryForNodeId, memoryEntryTitle,
  memoryFileEntries, memoryFileTotalChars, memoryFileTotalCharsWithDraft, memoryFileTotals,
  memoryNodeClass, memoryNodeIdForCard, normalizeMemoryLabel, parseMemoryNodeId, pythonStrip,
  resolveMemoryNodeIdAfterSave, resolveMemoryNodeIdAfterSaveWithFetch, sliceMemoryChars,
  truncateMemoryLabelToWidth, type MemoryCard, type MemoryEdge, type MemoryGraph, type MemoryNode,
} from '../src/features/memory/memory-logic';

// ---------------------------------------------------------------- ids / classes / titles
assert.deepEqual(parseMemoryNodeId('memory:memory:0:abcdef123456'), { source: 'memory', index: 0, fingerprint: 'abcdef123456' });
assert.deepEqual(parseMemoryNodeId('memory:profile:12'), { source: 'profile', index: 12, fingerprint: null });
assert.deepEqual(parseMemoryNodeId('memory:memory:07:'), { source: 'memory', index: 7, fingerprint: null });
for (const bad of [
  'memory:other:0:abc', 'memory:memory:-1:abc', 'memory:memory:1.5:abc', 'memory:memory:abc', 'memory:memory',
  'memory:memory:1:abc:def', 'skill-name', '', null, undefined, 42,
]) {
  assert.equal(parseMemoryNodeId(bad), null, JSON.stringify(bad));
}
const n = (id: string, label = '', kind: MemoryNode['kind'] = 'memory', memorySource: MemoryNode['memorySource'] = null): MemoryNode =>
  ({ id, label, kind, memorySource, category: null, useCount: 0 });
assert.equal(memoryNodeClass(n('memory:memory:0:a', '', 'memory', 'memory')), 'memory');
assert.equal(memoryNodeClass(n('memory:profile:0:a', '', 'memory', 'profile')), 'profile');
assert.equal(memoryNodeClass(n('memory:memory:0:a', '', 'memory', null)), 'other');
assert.equal(memoryNodeClass(n('skill-a', '', 'skill', null)), 'skill');
assert.equal(memoryNodeClass(n('weird', '', 'other', null)), 'other');

assert.equal(memoryEntryTitle('タイトル', 'ノード名', '本文一行目\n二行目'), 'タイトル');
assert.equal(memoryEntryTitle('  ', 'ノード名', '本文一行目\n二行目'), 'ノード名');
assert.equal(memoryEntryTitle('', '', '\n  \n本文一行目\n二行目'), '本文一行目');
assert.equal(memoryEntryTitle('', null, ' \n \n'), '無題');
// server char counts are Unicode code points (Python len), not UTF-16 units
assert.equal(memoryCharCount('あい😀う'), 4);
assert.equal(memoryCharCount('😀😀'), 2);
assert.equal(sliceMemoryChars('あい😀う', 3), 'あい😀');
assert.equal(sliceMemoryChars('😀😀😀', 2), '😀😀');
assert.equal(sliceMemoryChars('abc', 0), '');

// delimiter lines split MemoryStore entries (`raw.split("\n§\n")` after newline normalization)
assert.equal(MEMORY_DELIMITER_LINE_ERROR_TEXT, '「§」だけの行は項目の区切りになるため使えません。');
for (const text of ['a\n§\nb', 'a\r\n§\r\nb', '§', '§\nfoo', 'foo\n§', 'a\r§\rb', 'foo\n§ ', ' §\nfoo', 'foo\n§\u3000']) {
  assert.equal(memoryContentHasDelimiterLine(text), true, JSON.stringify(text));
}
for (const text of ['', 'a § b', '§§', 'a\n § \nb', 'foo\n§ bar', 'a\n§§\nb']) {
  assert.equal(memoryContentHasDelimiterLine(text), false, JSON.stringify(text));
}

// ---------------------------------------------------------------- entries: order, numbering, source+index+fingerprint matching
{
  const cards: MemoryCard[] = [
    // deliberately out of array order to prove grouping is MEMORY.md → USER.md by card index
    { index: 2, source: 'profile', title: '利用者1', body: '利用者1', bodyComplete: true, fingerprint: 'fp-p1' },
    { index: 0, source: 'memory', title: '', body: '最初の行\n続き', bodyComplete: true, fingerprint: 'fp-m1' },
    { index: 3, source: 'profile', title: '利用者2', body: '利用者2', bodyComplete: true, fingerprint: 'fp-p2' },
    { index: 1, source: 'memory', title: '二つ目', body: '二つ目', bodyComplete: true, fingerprint: 'fp-m2' },
  ];
  const nodes: MemoryNode[] = [
    n('memory:profile:2:fp-p1', '利用者1', 'memory', 'profile'),
    n('memory:memory:1:fp-m2', '二つ目', 'memory', 'memory'),
    n('memory:memory:0:fp-m1', '', 'memory', 'memory'),
    n('memory:profile:3:fp-p2', '利用者2', 'memory', 'profile'),
    n('memory:memory:9:fp-ghost', '迷子', 'memory', 'memory'),
    n('memory:memory:0:WRONG', '別物', 'memory', 'memory'),
  ];
  const graph: MemoryGraph = { nodes, edges: [], cards, hasMemoryCards: true };
  const entries = buildMemoryEntries(graph);
  assert.deepEqual(entries.map((e) => [e.number, e.source, e.globalIndex, e.localIndex, e.key]), [
    [1, 'memory', 0, 0, 'memory:0'], [2, 'memory', 1, 1, 'memory:1'],
    [3, 'profile', 2, 0, 'profile:2'], [4, 'profile', 3, 1, 'profile:3'],
  ]);
  assert.deepEqual(entries.map((e) => e.nodeId), [
    'memory:memory:0:fp-m1', 'memory:memory:1:fp-m2', 'memory:profile:2:fp-p1', 'memory:profile:3:fp-p2',
  ]);
  assert.equal(entries[0].displayTitle, '最初の行');
  assert.equal(entries[0].title, '');
  assert.equal(entries[1].displayTitle, '二つ目');
  assert.equal(entries[2].fileName, 'USER.md');
  assert.equal(entries[0].fileName, 'MEMORY.md');
  assert.equal(memoryFileEntries(entries, 'memory').length, 2);
  assert.equal(memoryFileEntries(entries, 'profile').length, 2);
  assert.equal(memoryEntryForNodeId(entries, 'memory:memory:1:fp-m2')?.number, 2);
  assert.equal(memoryEntryForNodeId(entries, 'memory:memory:9:fp-ghost'), null);
  assert.equal(memoryEntryForNodeId(entries, 'memory:memory:0:WRONG'), null);
}
// entries without nodes stay listed; legacy ids match by source+index; shifted nodes match by fingerprint only
{
  const cards: MemoryCard[] = [
    { index: 0, source: 'memory', title: 'A', body: 'A', bodyComplete: true, fingerprint: 'fp-a' },
    { index: 1, source: 'memory', title: 'B', body: 'B', bodyComplete: true, fingerprint: 'fp-b' },
    { index: 2, source: 'profile', title: 'C', body: 'C', bodyComplete: true, fingerprint: 'fp-c' },
  ];
  const graph: MemoryGraph = {
    nodes: [
      n('memory:memory:0', '', 'memory', 'memory'), // legacy id (no fingerprint) matches card 0
      n('memory:memory:0:fp-b', '', 'memory', 'memory'), // shifted index: matches card 1 by fingerprint
    ],
    edges: [],
    cards,
    hasMemoryCards: true,
  };
  const entries = buildMemoryEntries(graph);
  assert.deepEqual(entries.map((e) => [e.number, e.nodeId]), [
    [1, 'memory:memory:0'], [2, 'memory:memory:0:fp-b'], [3, null],
  ]);
  assert.equal(entries[2].displayTitle, 'C');
  // A card never matches by label alone: same label, wrong fingerprint/index is not enough.
  const labelOnly: MemoryGraph = {
    nodes: [n('memory:memory:0:WRONG', 'A', 'memory', 'memory')],
    edges: [],
    cards: [cards[0]],
    hasMemoryCards: true,
  };
  assert.equal(buildMemoryEntries(labelOnly)[0].nodeId, null);
}

// ---------------------------------------------------------------- server-compatible char totals
function bodyGraph(memory: { body: string; title?: string; complete?: boolean }[], profile: { body: string; title?: string; complete?: boolean }[] = []): MemoryGraph {
  const cards: MemoryCard[] = [];
  const nodes: MemoryNode[] = [];
  let index = 0;
  for (const [source, list] of [['memory', memory], ['profile', profile]] as const) {
    for (const item of list) {
      const fp = `${source[0]}${index}`;
      cards.push({
        index, source, title: item.title ?? '', body: item.body,
        bodyComplete: item.complete ?? item.body.length < MEMORY_BODY_PREVIEW_LIMIT, fingerprint: fp,
      });
      nodes.push(n(`memory:${source}:${index}:${fp}`, item.title ?? '', 'memory', source));
      index++;
    }
  }
  return { nodes, edges: [], cards, hasMemoryCards: true };
}
{
  const graph = bodyGraph([{ body: 'abc' }, { body: 'de' }], [{ body: 'xy' }]);
  assert.equal(memoryFileTotalChars(graph, 'memory'), 'abc\n§\nde'.length);
  assert.equal(memoryFileTotalChars(graph, 'profile'), 'xy'.length);
  assert.deepEqual(memoryFileTotals(graph), { memory: 8, profile: 2 });
  // draft replaces only that entry and is saved stripped, like the server
  assert.equal(memoryFileTotalCharsWithDraft(graph, 'memory', 'memory:0', 'abcdef'), 'abcdef\n§\nde'.length);
  assert.equal(memoryFileTotalCharsWithDraft(graph, 'memory', 'memory:0', '  abcdef \n'), 'abcdef\n§\nde'.length);
  assert.equal(memoryFileTotalCharsWithDraft(graph, 'profile', 'profile:2', 'longer'), 6);
  // multi-byte characters count as Python code points (Japanese 1, emoji 1)
  const jp = bodyGraph([{ body: 'あいう' }, { body: 'えお' }]);
  assert.equal(memoryFileTotalChars(jp, 'memory'), 3 + 3 + 2);
  assert.equal(memoryFileTotalCharsWithDraft(jp, 'memory', 'memory:0', 'あいうえ'), 4 + 3 + 2);
  const emoji = bodyGraph([{ body: '😀😀' }, { body: 'あ' }]);
  assert.equal(memoryFileTotalChars(emoji, 'memory'), 2 + 3 + 1);
  assert.equal(memoryFileTotalCharsWithDraft(emoji, 'memory', 'memory:1', '😀あ'), 2 + 3 + 2);
  // unknown key
  assert.equal(memoryFileTotalCharsWithDraft(graph, 'memory', 'memory:99', 'x'), null);
}
// preview truncation (1200) and non-string bodies make totals unknown unless that entry is the draft
{
  const trunc = bodyGraph([{ body: 'abc' }, { body: 'x'.repeat(MEMORY_BODY_PREVIEW_LIMIT), complete: false }]);
  assert.equal(memoryFileTotalChars(trunc, 'memory'), null);
  assert.equal(memoryFileTotalCharsWithDraft(trunc, 'memory', 'memory:1', 'short'), 'abc\n§\nshort'.length);
  assert.equal(memoryFileTotalCharsWithDraft(trunc, 'memory', 'memory:0', 'new'), null);
  // exactly 1200 chars is treated as possibly cut
  const exact = bodyGraph([{ body: 'x'.repeat(MEMORY_BODY_PREVIEW_LIMIT), complete: false }]);
  assert.equal(memoryFileTotalChars(exact, 'memory'), null);
}
// duplicates collapse like MemoryStore's dict.fromkeys before a mutation; empty cards add nothing
{
  const dup = bodyGraph([{ body: 'dup' }, { body: 'dup' }, { body: 'tail' }]);
  assert.equal(memoryFileTotalChars(dup, 'memory'), 'dup\n§\ntail'.length);
  assert.equal(memoryFileTotalCharsWithDraft(dup, 'memory', 'memory:0', 'new'), 'tail\n§\nnew'.length);
  assert.equal(memoryFileTotalCharsWithDraft(dup, 'memory', 'memory:2', 'tail2'), 'dup\n§\ntail2'.length);
  const empty = bodyGraph([]);
  assert.equal(memoryFileTotalChars(empty, 'memory'), 0);
  assert.equal(memoryFileTotalChars(empty, 'profile'), 0);
}
// missing memory cards or a node whose card index is absent means totals cannot be trusted
{
  const noCards: MemoryGraph = { nodes: [], edges: [], cards: [], hasMemoryCards: false };
  assert.equal(memoryFileTotalChars(noCards, 'memory'), null);
  assert.equal(memoryFileTotalChars(noCards, 'profile'), null);
  const gap = bodyGraph([{ body: 'abc' }]);
  gap.nodes.push(n('memory:memory:1:missing', '', 'memory', 'memory'));
  assert.equal(memoryFileTotalChars(gap, 'memory'), null);
  assert.equal(memoryFileTotalChars(gap, 'profile'), 0);
}

// ---------------------------------------------------------------- Japanese formatting & footer copy
assert.equal(formatNumberJa(0), '0');
assert.equal(formatNumberJa(999), '999');
assert.equal(formatNumberJa(1000), '1,000');
assert.equal(formatNumberJa(1234), '1,234');
assert.equal(formatNumberJa(1234567), '1,234,567');
assert.equal(formatNumberJa(-1234), '-1,234');
assert.equal(formatNumberJa(Number.NaN), '0');
assert.equal(formatNumberJa(12.9), '12');
assert.equal(formatMemoryFileCount(1234, 2200), '1,234 / 2,200');
assert.equal(formatMemoryFileCount(null, 1375), '— / 1,375');
assert.equal(formatMemoryFileCount(0, 2200), '0 / 2,200');
assert.equal(formatMemoryEditFooter(1234, 2200), 'このファイル 1,234 / 2,200 文字');
assert.equal(formatMemoryEditFooter(null, 1375), 'このファイルは 1,375 文字まで');
assert.equal(formatMemoryEditFooter(2200, 2200), 'このファイル 2,200 / 2,200 文字');
assert.equal(formatMemoryEditFooter(2500, 2200), 'このファイル 2,500 / 2,200 文字（300 文字超過）');
assert.equal(formatMemoryLimitMessage('MEMORY.md', 2200), 'MEMORY.md の上限は 2,200 文字です。本文を短くしてください。');
assert.equal(formatMemoryLimitMessage('USER.md', 1375), 'USER.md の上限は 1,375 文字です。本文を短くしてください。');
assert.deepEqual(DEFAULT_MEMORY_LIMITS, { memory: 2200, profile: 1375 });

// ---------------------------------------------------------------- id after save
{
  const graph: MemoryGraph = {
    nodes: [
      n('memory:memory:0:f0', '', 'memory', 'memory'),
      n('memory:memory:1:f1', '', 'memory', 'memory'),
      n('memory:memory:2:f2', '', 'memory', 'memory'),
      n('memory:profile:3:p3', '', 'memory', 'profile'),
      n('memory:profile:4', 'legacy', 'memory', 'profile'),
    ],
    edges: [], hasMemoryCards: true,
    cards: [
      { index: 0, source: 'memory', title: 't', body: 'updated', bodyComplete: true, fingerprint: 'f0' },
      { index: 1, source: 'memory', title: 'other', body: 'other', bodyComplete: true, fingerprint: 'f1' },
      { index: 2, source: 'memory', title: 'old', body: 'x'.repeat(1200), bodyComplete: false, fingerprint: 'f2' },
      { index: 3, source: 'profile', title: 'u', body: 'user', bodyComplete: true, fingerprint: 'p3' },
      { index: 4, source: 'profile', title: 'legacy', body: 'legacy body', bodyComplete: true, fingerprint: null },
    ],
  };
  assert.equal(memoryNodeIdForCard({ source: 'memory', index: 2, fingerprint: 'newfp' }), 'memory:memory:2:newfp');
  assert.equal(memoryNodeIdForCard({ source: 'profile', index: 3, fingerprint: null }), 'memory:profile:3');
  // response id wins, even without a graph or saved content
  assert.equal(resolveMemoryNodeIdAfterSave({ responseId: 'memory:profile:9:resp' }), 'memory:profile:9:resp');
  assert.equal(resolveMemoryNodeIdAfterSave({ responseId: ' memory:profile:9:resp ', graph, source: 'memory', savedContent: 'updated' }), 'memory:profile:9:resp');
  // never fall back to the same index without a verified saved full content
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', index: 0 }), null);
  assert.equal(resolveMemoryNodeIdAfterSave({ responseId: '', source: 'memory', index: 2 }), null);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: '   ' }), null);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: 'updated' }), 'memory:memory:0:f0');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: ' updated\n' }), 'memory:memory:0:f0');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: 'updated\r\n' }), 'memory:memory:0:f0');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: 'other' }), 'memory:memory:1:f1');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'profile', savedContent: 'updated' }), null);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: 'unknown' }), null);
  // 1,200 code points (emoji) compare code-point-wise, like the server's chunk[:1200]
  // a unique but cut preview proves only 1,200 chars: the sync form stays unresolved
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: 'x'.repeat(1400) }), null);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: 'y'.repeat(1200) }), null);
  const emojiGraph: MemoryGraph = {
    nodes: [n('memory:memory:0:em', '', 'memory', 'memory')],
    edges: [], hasMemoryCards: true,
    cards: [{ index: 0, source: 'memory', title: 'e', body: '😀'.repeat(1200), bodyComplete: false, fingerprint: 'em' }],
  };
  assert.deepEqual(memoryCardCandidatesAfterSave(emojiGraph, 'memory', '😀'.repeat(1300)).map((c) => c.fingerprint), ['em']);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph: emojiGraph, source: 'memory', savedContent: '😀'.repeat(1300) }), null);
  // unique preview with a legacy node resolves via the card's source+index node match
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'profile', savedContent: 'legacy body' }), 'memory:profile:4');
  // a card whose node is missing cannot be resolved
  const noNode: MemoryGraph = {
    nodes: [], edges: [], hasMemoryCards: true,
    cards: [{ index: 0, source: 'memory', title: 't', body: 'only card', bodyComplete: true, fingerprint: 'f' }],
  };
  assert.equal(resolveMemoryNodeIdAfterSave({ graph: noNode, source: 'memory', savedContent: 'only card' }), null);
}
// [A, A, B, C] dedupe: the server's dict.fromkeys collapses the duplicate before replacing B,
// so B moves from old index 2 to index 1 and old index 2 is now C — never trust index 2.
{
  const after: MemoryGraph = {
    nodes: [
      n('memory:memory:0:fa', 'A', 'memory', 'memory'),
      n('memory:memory:1:fx', 'B2', 'memory', 'memory'),
      n('memory:memory:2:fc', 'C', 'memory', 'memory'),
    ],
    edges: [], hasMemoryCards: true,
    cards: [
      { index: 0, source: 'memory', title: 'A', body: 'A', bodyComplete: true, fingerprint: 'fa' },
      { index: 1, source: 'memory', title: 'B2', body: 'B2', bodyComplete: true, fingerprint: 'fx' },
      { index: 2, source: 'memory', title: 'C', body: 'C', bodyComplete: true, fingerprint: 'fc' },
    ],
  };
  assert.equal(resolveMemoryNodeIdAfterSave({ graph: after, source: 'memory', savedContent: 'B2' }), 'memory:memory:1:fx');
  assert.notEqual(resolveMemoryNodeIdAfterSave({ graph: after, source: 'memory', savedContent: 'B2' }), 'memory:memory:2:fc');
  // old index 2 now names C; asking for B2 must not match C even when the saved preview is crafted
  assert.equal(resolveMemoryNodeIdAfterSave({ graph: after, source: 'memory', savedContent: 'C' }), 'memory:memory:2:fc');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph: after, source: 'memory', savedContent: 'B' }), null);
}
// same-preview candidates: only a full node GET picks the entry with the saved full content
{
  const prefix = 'P'.repeat(MEMORY_BODY_PREVIEW_LIMIT);
  const graph: MemoryGraph = {
    nodes: [
      n('memory:memory:0:a0', 'long1', 'memory', 'memory'),
      n('memory:memory:1:a1', 'long2', 'memory', 'memory'),
    ],
    edges: [], hasMemoryCards: true,
    cards: [
      { index: 0, source: 'memory', title: 'long1', body: prefix, bodyComplete: false, fingerprint: 'a0' },
      { index: 1, source: 'memory', title: 'long2', body: prefix, bodyComplete: false, fingerprint: 'a1' },
    ],
  };
  const saved = `${prefix}TAIL-1`;
  assert.equal(memoryCardCandidatesAfterSave(graph, 'memory', saved).length, 2);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', savedContent: saved }), null);
  const fetched: string[] = [];
  const id = await resolveMemoryNodeIdAfterSaveWithFetch({
    graph, source: 'memory', savedContent: saved,
    fetchContent: async (nodeId) => {
      fetched.push(nodeId);
      return nodeId === 'memory:memory:0:a0' ? `${prefix}TAIL-2` : `${prefix}TAIL-1`;
    },
  });
  assert.equal(id, 'memory:memory:1:a1');
  assert.deepEqual(fetched, ['memory:memory:0:a0', 'memory:memory:1:a1']);
  // first matching candidate stops without fetching the rest
  const firstFetched: string[] = [];
  assert.equal(await resolveMemoryNodeIdAfterSaveWithFetch({
    graph, source: 'memory', savedContent: `${prefix}TAIL-2`,
    fetchContent: async (nodeId) => {
      firstFetched.push(nodeId);
      return `${prefix}TAIL-2`;
    },
  }), 'memory:memory:0:a0');
  assert.deepEqual(firstFetched, ['memory:memory:0:a0']);
  // CRLF saved content compares after universal-newline normalization
  assert.equal(await resolveMemoryNodeIdAfterSaveWithFetch({
    graph, source: 'memory', savedContent: `${prefix}\r\nTAIL-1`,
    fetchContent: async (nodeId) => (nodeId === 'memory:memory:0:a0' ? `${prefix}\nTAIL-2` : `${prefix}\nTAIL-1`),
  }), 'memory:memory:1:a1');
  // failing / non-matching candidate GETs stay unresolved
  assert.equal(await resolveMemoryNodeIdAfterSaveWithFetch({
    graph, source: 'memory', savedContent: saved,
    fetchContent: async () => { throw Error('network'); },
  }), null);
  assert.equal(await resolveMemoryNodeIdAfterSaveWithFetch({
    graph, source: 'memory', savedContent: saved,
    fetchContent: async () => `${prefix}OTHER`,
  }), null);
  // unique candidate never issues a node GET; response id skips resolution entirely
  let fetches = 0;
  const uniqueGraph: MemoryGraph = {
    nodes: [n('memory:memory:0:u0', 'lonely', 'memory', 'memory')],
    edges: [], hasMemoryCards: true,
    cards: [{ index: 0, source: 'memory', title: 'lonely', body: 'lonely body', bodyComplete: true, fingerprint: 'u0' }],
  };
  assert.equal(await resolveMemoryNodeIdAfterSaveWithFetch({
    graph: uniqueGraph, source: 'memory', savedContent: 'lonely body',
    fetchContent: async () => { fetches++; return 'nope'; },
  }), 'memory:memory:0:u0');
  assert.equal(fetches, 0);
  assert.equal(await resolveMemoryNodeIdAfterSaveWithFetch({
    responseId: 'memory:memory:7:direct', graph, source: 'memory', savedContent: saved,
    fetchContent: async () => { fetches++; return 'nope'; },
  }), 'memory:memory:7:direct');
  assert.equal(fetches, 0);
}

// ---------------------------------------------------------------- graph layout
type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width - 1e-9 && b.x < a.x + a.width - 1e-9
  && a.y < b.y + b.height - 1e-9 && b.y < a.y + a.height - 1e-9;

function layoutGraph(a: number, b: number, edges: MemoryEdge[] = []): MemoryGraph {
  const cards: MemoryCard[] = [];
  const nodes: MemoryNode[] = [];
  for (let i = 0; i < a; i++) {
    const fp = `m${i}`;
    const title = `メモリー${i + 1}の見出し`;
    cards.push({ index: i, source: 'memory', title, body: `${title}\n本文${i + 1}`, bodyComplete: true, fingerprint: fp });
    nodes.push(n(`memory:memory:${i}:${fp}`, title, 'memory', 'memory'));
  }
  for (let i = 0; i < b; i++) {
    const id = `${i % 2 === 0 ? 'skill' : 'other'}-${String(i).padStart(2, '0')}`;
    nodes.push(n(id, `スキル名${i + 1}`, i % 2 === 0 ? 'skill' : 'other', null));
  }
  return { nodes, edges, cards, hasMemoryCards: true };
}

// design-spec §3 H values for the representative sizes at W=320 and 372
for (const [a, b, w, mode, height] of [
  [3, 0, 320, 'name', 144],
  [3, 0, 372, 'name', 144],
  [5, 5, 320, 'name', 240],
  [5, 5, 372, 'name', 240],
  [10, 15, 320, 'number', 224],
  [10, 15, 372, 'number', 224],
  [25, 30, 320, 'number', 396],
  [25, 30, 372, 'number', 352],
] as const) {
  const graph = layoutGraph(a, b);
  const layout = layoutMemoryGraph(graph, w);
  assert.equal(layout.visible, true, `${a}+${b} W=${w}`);
  assert.equal(layout.mode, mode, `${a}+${b} W=${w}`);
  assert.equal(layout.height, height, `${a}+${b} W=${w}`);
  assert.equal(layout.width, w);
  assert.equal(layout.both, a > 0 && b > 0);
  assert.equal(layout.nodes.length, a + b);
  assert.equal(layout.edges.length, 0);
  assert.equal(layout.edgeOpacity, 0.3);

  for (const node of layout.nodes) {
    assert(node.hitBox.width >= 44 - 1e-9 && node.hitBox.height >= 44 - 1e-9, `${node.id} hit target`);
    assert(node.hitBox.x >= -1e-9 && node.hitBox.x + node.hitBox.width <= w + 1e-9, `${node.id} hit x bounds`);
    assert(node.hitBox.y >= -1e-9 && node.hitBox.y + node.hitBox.height <= height + 1e-9, `${node.id} hit y bounds`);
    if (mode === 'name') {
      assert(node.labelText !== null && node.labelBox !== null && node.labelSide !== null, `${node.id} label`);
      assert(estimateMemoryLabelWidth(node.labelText!) <= node.labelBox!.width + 1e-9, `${node.id} label width`);
      assert.equal(node.labelText, truncateMemoryLabelToWidth(node.label, node.labelBox!.width), `${node.id} truncation`);
      assert(node.labelBox!.x >= -1e-9 && node.labelBox!.x + node.labelBox!.width <= w + 1e-9, `${node.id} label x bounds`);
      assert(node.labelBox!.y >= -1e-9 && node.labelBox!.y + node.labelBox!.height <= height + 1e-9, `${node.id} label y bounds`);
      // label lives inside its own hit target
      assert(node.labelBox!.x >= node.hitBox.x - 1e-9 && node.labelBox!.x + node.labelBox!.width <= node.hitBox.x + node.hitBox.width + 1e-9);
      assert.equal(node.showNumber, false);
    } else {
      // these representative sizes keep B multi-column, so the plain grid stays unlabeled
      assert.equal(node.labelText, null);
      assert.equal(node.labelBox, null);
      assert.equal(node.labelSide, null);
      assert.equal(node.showNumber, true);
    }
    assert.deepEqual(node.symbol.size, node.nodeClass === 'memory' || node.nodeClass === 'profile'
      ? (mode === 'number' ? 26 : 14) : node.nodeClass === 'skill' ? 14 : 12);
  }
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      const x = layout.nodes[i], y = layout.nodes[j];
      assert(!overlaps(x.hitBox, y.hitBox), `${a}+${b} W=${w}: hit boxes overlap: ${x.id} / ${y.id}`);
      if (x.labelBox && y.labelBox) assert(!overlaps(x.labelBox, y.labelBox), `${a}+${b} W=${w}: labels overlap: ${x.id} / ${y.id}`);
      if (x.labelBox) assert(!overlaps(x.labelBox, y.hitBox), `${a}+${b} W=${w}: label hits other target: ${x.id} / ${y.id}`);
      if (y.labelBox) assert(!overlaps(y.labelBox, x.hitBox), `${a}+${b} W=${w}: label hits other target: ${y.id} / ${x.id}`);
    }
  }
  // numbers on matched memory nodes follow list numbering; skills/others never get one
  layout.nodes.forEach((layoutNode, i) => {
    if (i < a) assert.equal(layoutNode.number, i + 1, `${a}+${b} W=${w}: number of ${layoutNode.id}`);
    else assert.equal(layoutNode.number, null, `${a}+${b} W=${w}: no number on ${layoutNode.id}`);
    assert.equal(layoutNode.showNumber, mode === 'number');
  });
}

// layout is deterministic and does not mutate its input
{
  const graph = layoutGraph(10, 15, [
    { source: 'memory:memory:0:m0', target: 'skill-00' },
    { source: 'memory:memory:1:m1', target: 'other-01' },
  ]);
  const snapshot = JSON.stringify(graph);
  const first = layoutMemoryGraph(graph, 320);
  const second = layoutMemoryGraph(JSON.parse(snapshot) as MemoryGraph, 320);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(graph), snapshot);
  assert.deepEqual(layoutMemoryGraph(graph, Number.NaN), { visible: false, mode: 'none', width: 0, height: 0, both: true, nodes: [], edges: [], edgeOpacity: 0, denseEdges: false });
}

// no graph: unmeasured / too narrow / empty
for (const width of [undefined, null, Number.NaN, 0, -10, 43]) {
  const layout = layoutMemoryGraph(layoutGraph(3, 0), width);
  assert.equal(layout.visible, false);
  assert.equal(layout.mode, 'none');
  assert.equal(layout.height, 0);
  assert.deepEqual(layout.nodes, []);
}
assert.equal(layoutMemoryGraph(layoutGraph(0, 0), 320).visible, false);

// mode boundary and single-column number fallback (W < 100)
{
  const name = layoutMemoryGraph(layoutGraph(3, 0), 280);
  assert.equal(name.mode, 'name');
  assert.equal(name.height, 144);
  const numbered = layoutMemoryGraph(layoutGraph(3, 0), 279);
  assert.equal(numbered.mode, 'number');
  assert.equal(layoutMemoryGraph(layoutGraph(6, 0), 280).mode, 'number');
  const narrow = layoutMemoryGraph(layoutGraph(2, 1), 60);
  assert.equal(narrow.visible, true);
  assert.equal(narrow.mode, 'number');
  assert.equal(narrow.height, 44 * 3);
  assert.deepEqual(narrow.nodes.map((node) => [node.x, node.y]), [[30, 22], [30, 66], [30, 110]]);
  for (const node of narrow.nodes) {
    assert(node.hitBox.x >= 0 && node.hitBox.x + node.hitBox.width <= 60);
    assert(node.hitBox.y >= 0 && node.hitBox.y + node.hitBox.height <= 132);
  }
}

// A/B ordering, unknown kinds/sources, and numbers only for verified nodes
{
  const cards: MemoryCard[] = [
    { index: 0, source: 'memory', title: '', body: '本文の最初の行\n二行目', bodyComplete: true, fingerprint: 'fp0' },
    { index: 1, source: 'memory', title: '二つ目', body: '二つ目', bodyComplete: true, fingerprint: 'fp1' },
    { index: 3, source: 'profile', title: '利用者', body: '利用者', bodyComplete: true, fingerprint: 'fpP' },
  ];
  const nodes: MemoryNode[] = [
    n('memory:profile:3:fpP', 'プロフィール', 'memory', 'profile'),
    n('zeta', 'Zeta', 'skill', null),
    n('alpha', 'Alpha', 'skill', null),
    n('omega', 'Omega', 'other', null),
    n('memory:memory:1:fp1', 'ノード名', 'memory', 'memory'),
    n('memory:memory:0:fp0', '', 'memory', 'memory'),
    n('memory:oops', '解析不能', 'memory', 'memory'),
    n('weird', '出典不明', 'memory', null),
    n('beta', 'Beta', 'other', null),
  ];
  const graph: MemoryGraph = { nodes, edges: [], cards, hasMemoryCards: true };
  const layout = layoutMemoryGraph(graph, 320);
  assert.equal(layout.mode, 'name'); // a=4, b=5
  assert.equal(layout.both, true);
  assert.deepEqual(layout.nodes.map((node) => node.id), [
    'memory:memory:0:fp0', 'memory:memory:1:fp1', 'memory:oops', 'memory:profile:3:fpP',
    'alpha', 'zeta', 'beta', 'omega', 'weird',
  ]);
  assert.deepEqual(layout.nodes.map((node) => node.nodeClass), [
    'memory', 'memory', 'memory', 'profile', 'skill', 'skill', 'other', 'other', 'other',
  ]);
  assert.deepEqual(layout.nodes.map((node) => node.number), [1, 2, null, 3, null, null, null, null, null]);
  assert.equal(layout.nodes[0].label, '本文の最初の行');
  assert.equal(layout.nodes[1].label, 'ノード名'); // node.label wins over the card title
  assert.equal(layout.nodes[2].label, '解析不能');
  assert.equal(layout.nodes[4].labelSide, 'right');
  assert.equal(layout.nodes[0].labelSide, 'left');
  assert.equal(layout.nodes[8].nodeClass, 'other');
}

// labels: newlines → spaces, width-based truncation (ASCII ≈ 0.6em / CJK ≈ 1em), ellipsis only when cut
assert.equal(normalizeMemoryLabel('一行目\n二行目'), '一行目 二行目');
assert.ok(Math.abs(estimateMemoryLabelWidth('ab', 13) - 15.6) < 1e-9);
assert.equal(estimateMemoryLabelWidth('あ', 13), 13);
assert.equal(truncateMemoryLabelToWidth('短い', 26), '短い');
assert.equal(truncateMemoryLabelToWidth('library-guide', 102), 'library-guide');
assert.equal(truncateMemoryLabelToWidth('library-guide', 100), 'library-gui…');
assert.equal(truncateMemoryLabelToWidth('あいうえおかき', 86), 'あいうえお…');
assert.equal(truncateMemoryLabelToWidth('あいうえおかき', 91), 'あいうえおかき');
assert(estimateMemoryLabelWidth('library-gui…') <= 100 + 1e-9);
assert(estimateMemoryLabelWidth('あいうえお…') <= 86 + 1e-9);
{
  const graph: MemoryGraph = {
    nodes: [
      n('memory:memory:0:m0', '一行目\n二行目です長い名前', 'memory', 'memory'),
      n('skill-a', '短い', 'skill', null),
    ],
    edges: [], hasMemoryCards: false, cards: [],
  };
  const layout = layoutMemoryGraph(graph, 320);
  assert.equal(layout.nodes[0].label, '一行目 二行目です長い名前');
  assert.equal(layout.nodes[0].labelText, '一行目 二行…');
  assert.equal(layout.nodes[0].labelText, truncateMemoryLabelToWidth(layout.nodes[0].label, 86));
  assert.equal(layout.nodes[0].labelSide, 'left');
  assert.equal(layout.nodes[1].labelText, '短い');
  assert.equal(layout.nodes[1].labelSide, 'right');
  assert.deepEqual(layout.nodes[0].labelBox, { x: 0, y: layout.nodes[0].y - 22, width: layout.nodes[0].x - 16, height: 44 });
  assert.deepEqual(layout.nodes[1].labelBox, { x: layout.nodes[1].x + 16, y: layout.nodes[1].y - 22, width: 320 - layout.nodes[1].x - 16, height: 44 });
  // ASCII names use the wider budget instead of the old fixed 7-character cut
  const ascii = layoutMemoryGraph({
    nodes: [
      n('memory:memory:0:m0', 'library-guide', 'memory', 'memory'),
      n('skill-a', 'demo-notes', 'skill', null),
    ],
    edges: [], cards: [], hasMemoryCards: false,
  }, 320);
  assert.equal(ascii.nodes[0].labelText, 'library-g…');
  assert.notEqual(ascii.nodes[0].labelText, 'librar…');
  assert.equal(ascii.nodes[1].labelText, 'demo-notes');
  // single group: all names on the right; a full ASCII name is no longer cut at 12 chars
  const single = layoutMemoryGraph({ nodes: [n('skill-a', 'あ'.repeat(30), 'skill', null)], edges: [], cards: [], hasMemoryCards: false }, 320);
  assert.equal(single.nodes[0].labelSide, 'right');
  assert.equal(single.nodes[0].labelBox!.width, 202);
  assert.equal(single.nodes[0].labelText, `${'あ'.repeat(14)}…`);
  assert(estimateMemoryLabelWidth(single.nodes[0].labelText) <= 202);
  const singleAscii = layoutMemoryGraph({ nodes: [n('skill-a', 'library-guide', 'skill', null)], edges: [], cards: [], hasMemoryCards: false }, 320);
  assert.equal(singleAscii.nodes[0].labelText, 'library-guide');
  const singleFits = layoutMemoryGraph({ nodes: [n('skill-a', 'あ'.repeat(15), 'skill', null)], edges: [], cards: [], hasMemoryCards: false }, 320);
  assert.equal(singleFits.nodes[0].labelText, 'あ'.repeat(15));
  // no label, no entry → 無題
  const untitled = layoutMemoryGraph({ nodes: [n('skill-a', '  ', 'skill', null)], edges: [], cards: [], hasMemoryCards: false }, 320);
  assert.equal(untitled.nodes[0].label, '無題');
}

// number mode, single-column B: reserve a right label column (96–120dp), no label/hit overlaps
for (const [a, b, w] of [
  [15, 4, 320], [15, 4, 372],
  [6, 2, 320], [6, 2, 372],
  [10, 2, 320], [10, 2, 372],
  [0, 4, 200],
] as const) {
  const layout = layoutMemoryGraph(layoutGraph(a, b), w);
  assert.equal(layout.visible, true);
  assert.equal(layout.mode, 'number', `${a}+${b} W=${w}`);
  const bNodes = layout.nodes.slice(a);
  assert.equal(bNodes.length, b);
  const bx = bNodes[0].x;
  for (const node of layout.nodes.slice(0, a)) {
    assert.equal(node.labelText, null, `${a}+${b} W=${w}: A ${node.id} keeps numbers only`);
    assert.equal(node.labelBox, null);
    assert.equal(node.labelSide, null);
  }
  for (const node of bNodes) {
    assert.equal(node.x, bx, `${a}+${b} W=${w}: B single column`);
    assert.equal(node.labelSide, 'right');
    assert(node.labelBox !== null && node.labelText !== null && node.labelText.length > 0, `${a}+${b} W=${w}: B label ${node.id}`);
    assert(node.labelBox!.width >= 96 - 1e-9 && node.labelBox!.width <= 120 + 1e-9, `${a}+${b} W=${w}: label column ${node.labelBox!.width}`);
    assert.equal(node.labelBox!.x, node.x + 16);
    assert.equal(node.labelBox!.width, w - (node.x + 16));
    assert.equal(node.labelText, truncateMemoryLabelToWidth(node.label, node.labelBox!.width));
    assert(estimateMemoryLabelWidth(node.labelText!) <= node.labelBox!.width + 1e-9);
    assert(node.hitBox.x >= -1e-9 && node.hitBox.x + node.hitBox.width <= w + 1e-9);
    assert(node.hitBox.y >= -1e-9 && node.hitBox.y + node.hitBox.height <= layout.height + 1e-9);
    assert(node.labelBox!.x >= -1e-9 && node.labelBox!.x + node.labelBox!.width <= w + 1e-9);
    assert(node.labelBox!.y >= -1e-9 && node.labelBox!.y + node.labelBox!.height <= layout.height + 1e-9);
  }
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      const x = layout.nodes[i], y = layout.nodes[j];
      assert(!overlaps(x.hitBox, y.hitBox), `${a}+${b} W=${w}: hit overlap ${x.id}/${y.id}`);
      if (x.labelBox && y.labelBox) assert(!overlaps(x.labelBox, y.labelBox), `${a}+${b} W=${w}: label overlap ${x.id}/${y.id}`);
      if (x.labelBox) assert(!overlaps(x.labelBox, y.hitBox), `${a}+${b} W=${w}: label-hit ${x.id}/${y.id}`);
      if (y.labelBox) assert(!overlaps(y.labelBox, x.hitBox), `${a}+${b} W=${w}: label-hit ${y.id}/${x.id}`);
    }
  }
  // deterministic
  assert.deepEqual(layoutMemoryGraph(layoutGraph(a, b), w), layout);
}
// fallback to the unlabeled grid when B does not fit one column or labels cannot fit with 44dp spacing
{
  const multiColumn = layoutMemoryGraph(layoutGraph(15, 8), 320);
  assert.equal(multiColumn.mode, 'number');
  assert(multiColumn.nodes.every((node) => node.labelBox === null && node.labelText === null));
  const noRoom = layoutMemoryGraph(layoutGraph(15, 4), 279);
  assert.equal(noRoom.mode, 'number');
  assert(noRoom.nodes.every((node) => node.labelBox === null && node.labelText === null));
}

// edges: deduped, no self/dangling, cubic across groups / quadratic same group with shifts and number-mode y bow
{
  const cards: MemoryCard[] = [
    { index: 0, source: 'memory', title: 'm0', body: 'm0', bodyComplete: true, fingerprint: 'm0' },
    { index: 1, source: 'memory', title: 'm1', body: 'm1', bodyComplete: true, fingerprint: 'm1' },
  ];
  const graph: MemoryGraph = {
    nodes: [
      n('memory:memory:0:m0', 'm0', 'memory', 'memory'),
      n('memory:memory:1:m1', 'm1', 'memory', 'memory'),
      n('skill-a', 'A', 'skill', null),
      n('skill-b', 'B', 'skill', null),
    ],
    edges: [
      { source: 'memory:memory:0:m0', target: 'skill-a' },
      { source: 'skill-a', target: 'memory:memory:0:m0' }, // reverse duplicate
      { source: 'memory:memory:0:m0', target: 'memory:memory:0:m0' }, // self
      { source: 'memory:memory:0:m0', target: 'ghost' }, // dangling
      { source: 'memory:memory:0:m0', target: 'memory:memory:1:m1' }, // A same group
      { source: 'skill-a', target: 'skill-b' }, // B same group
    ],
    cards,
    hasMemoryCards: true,
  };
  const W = 320;
  const layout = layoutMemoryGraph(graph, W);
  assert.equal(layout.mode, 'name');
  assert.equal(layout.edges.length, 3);
  const [cross, sameA, sameB] = layout.edges;
  assert.equal(cross.curve, 'cubic');
  assert.deepEqual(cross.from, { x: layout.nodes[0].x, y: layout.nodes[0].y });
  assert.deepEqual(cross.to, { x: layout.nodes[2].x, y: layout.nodes[2].y });
  assert.deepEqual(cross.control1, { x: (cross.from.x + cross.to.x) / 2, y: cross.from.y });
  assert.deepEqual(cross.control2, { x: (cross.from.x + cross.to.x) / 2, y: cross.to.y });
  assert.match(cross.d, /^M .* C .*$/);
  assert.equal(sameA.curve, 'quadratic');
  assert.equal(sameA.control!.x, (sameA.from.x + sameA.to.x) / 2 + 36);
  assert.equal(sameA.control!.y, (sameA.from.y + sameA.to.y) / 2);
  assert.equal(sameB.curve, 'quadratic');
  assert.equal(sameB.control!.x, (sameB.from.x + sameB.to.x) / 2 - 36);
  assert.match(sameA.d, /^M .* Q .*$/);
  // single group shifts left (-36), not right
  const single = layoutMemoryGraph({
    nodes: graph.nodes.slice(0, 2), edges: [{ source: 'memory:memory:0:m0', target: 'memory:memory:1:m1' }],
    cards, hasMemoryCards: true,
  }, W);
  assert.equal(single.edges[0].control!.x, (single.edges[0].from.x + single.edges[0].to.x) / 2 - 36);
}
// number mode horizontal same-row edges bow vertically toward the roomier side (ties down)
{
  const graph = layoutGraph(10, 0, [
    { source: 'memory:memory:0:m0', target: 'memory:memory:2:m2' }, // row 0, 136dp apart → down
    { source: 'memory:memory:0:m0', target: 'memory:memory:1:m1' }, // 68dp apart → no bow
    { source: 'memory:memory:6:m6', target: 'memory:memory:8:m8' }, // row 2, closer to bottom → up
  ]);
  const layout = layoutMemoryGraph(graph, 320);
  assert.equal(layout.mode, 'number');
  assert.equal(layout.edges.length, 3);
  const [down, close, up] = layout.edges;
  assert.equal(down.control!.y, down.from.y + 24);
  assert.equal(close.control!.y, close.from.y);
  assert.equal(up.control!.y, up.from.y - 24);
  // clamp to [4, W-4]
  const clamp = layoutMemoryGraph({
    nodes: [
      n('memory:memory:0:m0', 'm0', 'memory', 'memory'),
      n('memory:memory:1:m1', 'm1', 'memory', 'memory'),
    ],
    edges: [{ source: 'memory:memory:0:m0', target: 'memory:memory:1:m1' }],
    cards: layoutGraph(2, 0).cards, hasMemoryCards: true,
  }, 60);
  const edge = clamp.edges[0];
  assert.equal(edge.curve, 'quadratic');
  assert.equal(edge.control!.x, 4);
}
// number mode long horizontal cross-group edges bow too; short ones stay straight
{
  const cross = layoutMemoryGraph(layoutGraph(10, 15, [
    { source: 'memory:memory:0:m0', target: 'skill-00' }, // 144dp apart, same row → +24
    { source: 'memory:memory:2:m2', target: 'skill-00' }, // 56dp apart → straight
  ]), 320);
  assert.equal(cross.mode, 'number');
  assert.equal(cross.edges.length, 2);
  const [long, short] = cross.edges;
  assert.equal(long.curve, 'cubic');
  assert.equal(long.control1!.y, long.from.y + 24);
  assert.equal(long.control2!.y, long.from.y + 24);
  assert.equal(short.curve, 'cubic');
  assert.equal(short.control1!.y, short.from.y);
  assert.equal(short.control2!.y, short.from.y);
}
// 25+ edges lower the whole-layer opacity
{
  const skills = Array.from({ length: 10 }, (_, i) => n(`skill-${String(i).padStart(2, '0')}`, `S${i}`, 'skill', null));
  const edges: MemoryEdge[] = [];
  outer: for (let i = 0; i < 10; i++) {
    for (let j = i + 1; j < 10; j++) {
      edges.push({ source: skills[i].id, target: skills[j].id });
      if (edges.length === 25) break outer;
    }
  }
  const graph: MemoryGraph = { nodes: skills, edges, cards: [], hasMemoryCards: false };
  const layout = layoutMemoryGraph(graph, 400);
  assert.equal(layout.edges.length, 25);
  assert.equal(layout.edgeOpacity, 0.17);
  assert.equal(layout.denseEdges, true);
  const less = layoutMemoryGraph({ ...graph, edges: edges.slice(0, 24) }, 400);
  assert.equal(less.edges.length, 24);
  assert.equal(less.edgeOpacity, 0.3);
  assert.equal(less.denseEdges, false);
}

// Python str.strip() whitespace set (server side), not JS trim()
assert.equal(pythonStrip(' \u3000A\x1c\n'), 'A');
assert.equal(pythonStrip('A\uFEFF'), 'A\uFEFF');

// a single cut-preview candidate is verified against the full text before it is trusted
{
  const graph: MemoryGraph = {
    nodes: [n('memory:memory:0:lg', '', 'memory', 'memory')],
    edges: [], hasMemoryCards: true,
    cards: [{ index: 0, source: 'memory', title: 'l', body: 'z'.repeat(1200), bodyComplete: false, fingerprint: 'lg' }],
  };
  const saved = 'z'.repeat(1300);
  assert.equal(await resolveMemoryNodeIdAfterSaveWithFetch({
    graph, source: 'memory', savedContent: saved, fetchContent: async () => saved,
  }), 'memory:memory:0:lg');
  assert.equal(await resolveMemoryNodeIdAfterSaveWithFetch({
    graph, source: 'memory', savedContent: saved, fetchContent: async () => 'z'.repeat(1250),
  }), null);
  // a stored `A` is not the saved `A\uFEFF` (Python keeps U+FEFF)
  const feff: MemoryGraph = {
    nodes: [n('memory:memory:0:a', '', 'memory', 'memory')],
    edges: [], hasMemoryCards: true,
    cards: [{ index: 0, source: 'memory', title: 'A', body: 'A', bodyComplete: true, fingerprint: 'a' }],
  };
  assert.equal(resolveMemoryNodeIdAfterSave({ graph: feff, source: 'memory', savedContent: 'A\uFEFF' }), null);
}

console.log('memory logic: entries, numbering, matching, totals, formatting, id resolution and layout OK');
