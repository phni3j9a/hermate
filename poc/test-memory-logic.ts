// bun poc/test-memory-logic.ts — pure memory rules: entry ordering/numbering, node matching,
// server-compatible totals, Japanese formatting, id-after-save resolution and graph layout
// (including the design-spec H values and no-overlap checks for representative sizes).
import assert from 'node:assert/strict';
import {
  DEFAULT_MEMORY_LIMITS, MEMORY_BODY_PREVIEW_LIMIT, buildMemoryEntries, formatMemoryEditFooter,
  formatMemoryFileCount, formatMemoryLimitMessage, formatNumberJa, layoutMemoryGraph, memoryEntryForNodeId,
  memoryEntryTitle, memoryFileEntries, memoryFileTotalChars, memoryFileTotalCharsWithDraft, memoryFileTotals,
  memoryCharCount, memoryNodeClass, memoryNodeIdForCard, normalizeMemoryLabel, parseMemoryNodeId,
  resolveMemoryNodeIdAfterSave, sliceMemoryChars, truncateMemoryLabel, type MemoryCard, type MemoryEdge, type MemoryGraph, type MemoryNode,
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
    nodes: [], edges: [], hasMemoryCards: true,
    cards: [
      { index: 2, source: 'memory', title: 't', body: 'updated', bodyComplete: true, fingerprint: 'newfp' },
      { index: 3, source: 'memory', title: 'old', body: 'x'.repeat(1200), bodyComplete: false, fingerprint: null },
    ],
  };
  assert.equal(memoryNodeIdForCard({ source: 'memory', index: 2, fingerprint: 'newfp' }), 'memory:memory:2:newfp');
  assert.equal(memoryNodeIdForCard({ source: 'profile', index: 3, fingerprint: null }), 'memory:profile:3');
  assert.equal(resolveMemoryNodeIdAfterSave({ responseId: 'memory:profile:9:resp', graph, source: 'memory', index: 2 }), 'memory:profile:9:resp');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', index: 2 }), 'memory:memory:2:newfp');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', index: 2, savedContent: ' updated\n' }), 'memory:memory:2:newfp');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', index: 2, savedContent: 'other' }), null);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'profile', index: 2 }), null);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', index: 3 }), 'memory:memory:3');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', index: 3, savedContent: 'x'.repeat(1400) }), 'memory:memory:3');
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', index: 3, savedContent: 'y'.repeat(1200) }), null);
  // 1,200 code points (emoji) is compared code-point-wise, like the server's chunk[:1200]
  const emojiGraph: MemoryGraph = {
    nodes: [], edges: [], hasMemoryCards: true,
    cards: [{ index: 0, source: 'memory', title: 'e', body: '😀'.repeat(1200), bodyComplete: false, fingerprint: 'em' }],
  };
  assert.equal(resolveMemoryNodeIdAfterSave({ graph: emojiGraph, source: 'memory', index: 0, savedContent: '😀'.repeat(1300) }), 'memory:memory:0:em');
  assert.equal(resolveMemoryNodeIdAfterSave({ responseId: '', source: 'memory', index: 2 }), null);
  assert.equal(resolveMemoryNodeIdAfterSave({ graph, source: 'memory', index: 2, savedContent: '   ' }), null);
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
      assert(Array.from(node.labelText!).length <= node.labelMaxChars!, `${node.id} label length`);
      assert(node.labelBox!.x >= -1e-9 && node.labelBox!.x + node.labelBox!.width <= w + 1e-9, `${node.id} label x bounds`);
      assert(node.labelBox!.y >= -1e-9 && node.labelBox!.y + node.labelBox!.height <= height + 1e-9, `${node.id} label y bounds`);
      // label lives inside its own hit target
      assert(node.labelBox!.x >= node.hitBox.x - 1e-9 && node.labelBox!.x + node.labelBox!.width <= node.hitBox.x + node.hitBox.width + 1e-9);
      assert.equal(node.showNumber, false);
    } else {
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

// labels: newlines → spaces, 7 chars both groups / 12 single group including …, fallback 無題
assert.equal(normalizeMemoryLabel('一行目\n二行目'), '一行目 二行目');
assert.equal(truncateMemoryLabel('あいうえおかき', 7), 'あいうえおかき');
assert.equal(truncateMemoryLabel('あいうえおかきく', 7), 'あいうえおか…');
assert.equal(truncateMemoryLabel('あいうえおかきくけこさし', 12), 'あいうえおかきくけこさし');
assert.equal(truncateMemoryLabel('あいうえおかきくけこさしす', 12), 'あいうえおかきくけこさ…');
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
  assert.equal(layout.nodes[0].labelSide, 'left');
  assert.equal(layout.nodes[0].labelMaxChars, 7);
  assert.equal(layout.nodes[1].labelText, '短い');
  assert.equal(layout.nodes[1].labelSide, 'right');
  assert.deepEqual(layout.nodes[0].labelBox, { x: 0, y: layout.nodes[0].y - 22, width: layout.nodes[0].x - 16, height: 44 });
  assert.deepEqual(layout.nodes[1].labelBox, { x: layout.nodes[1].x + 16, y: layout.nodes[1].y - 22, width: 320 - layout.nodes[1].x - 16, height: 44 });
  // single group: all names on the right, max 12 chars
  const single = layoutMemoryGraph({ nodes: [n('skill-a', 'あいうえおかきくけこさしす', 'skill', null)], edges: [], cards: [], hasMemoryCards: false }, 320);
  assert.equal(single.nodes[0].labelSide, 'right');
  assert.equal(single.nodes[0].labelMaxChars, 12);
  assert.equal(single.nodes[0].labelText, 'あいうえおかきくけこさ…');
  // no label, no entry → 無題
  const untitled = layoutMemoryGraph({ nodes: [n('skill-a', '  ', 'skill', null)], edges: [], cards: [], hasMemoryCards: false }, 320);
  assert.equal(untitled.nodes[0].label, '無題');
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

console.log('memory logic: entries, numbering, matching, totals, formatting, id resolution and layout OK');
