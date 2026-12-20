// bun poc/test-memory-logic.ts — pure memory rules: entry ordering/numbering, node matching,
// server-compatible totals, Japanese formatting and id-after-save resolution.
import assert from 'node:assert/strict';
import {
  DEFAULT_MEMORY_LIMITS, MEMORY_BODY_PREVIEW_LIMIT, MEMORY_DELIMITER_LINE_ERROR_TEXT,
  buildMemoryEntries, formatMemoryEditFooter, formatMemoryFileCount,
  formatMemoryLimitMessage, formatNumberJa, memoryCardCandidatesAfterSave,
  memoryCharCount, memoryContentHasDelimiterLine, memoryEntryForNodeId, memoryEntryTitle,
  memoryFileEntries, memoryFileTotalChars, memoryFileTotalCharsWithDraft, memoryFileTotals,
  memoryNodeClass, memoryNodeIdForCard, parseMemoryNodeId, pythonStrip,
  resolveMemoryNodeIdAfterSave, resolveMemoryNodeIdAfterSaveWithFetch, sliceMemoryChars,
  type MemoryCard, type MemoryGraph, type MemoryNode,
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

console.log('memory logic: entries, numbering, matching, totals, formatting and id resolution OK');
