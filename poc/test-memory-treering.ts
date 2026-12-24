// bun poc/test-memory-treering.ts — pure tree-ring mapping/timeline and memory
// list filters/capacities (#235). Uses only the pure modules so it runs under bun.
import assert from 'node:assert/strict';
import {
  DAY_SECONDS, TREE_FACE_RADIUS, TREE_GOLDEN_ANGLE, TREE_INNER_RADIUS, TREE_MEMORY_DIAMOND_RADIUS,
  TREE_OUTER_RADIUS, TREE_RINGS, ageDaysForTimestamp, approximateAgeDays, clampTreeAgeDays,
  cutoffAgeDaysForReveal, cutoffDaysForReveal, cutoffLabelForReveal, fitTreeMapViewport,
  formatTreeAgeLabel, isNodeVisibleAtReveal, layoutTreeMap, revealForAgeDays,
  shouldShowSkillLabel, skillSphereRadius, treeRingRadius,
} from '../src/features/memory/starmap/treering';
import {
  MEMORY_LIST_FILTERS, MEMORY_LIST_KIND_LABELS, buildImportedMemoryList, buildLiveMemoryList,
  buildMemoryTalkDraft, captureMemoryActionProof, filterMemoryListEntries, memoryCapacities,
  memoryCapacity, verifyMemoryActionProof,
  type MemoryListEntry,
} from '../src/features/memory/memory-list';
import { buildMemoryEntries, type MemoryCard, type MemoryGraph, type MemoryNode } from '../src/features/memory/memory-logic';
import { toStarmapGraph } from '../src/features/memory/starmap/graph';
import type { StarmapGraph, StarmapNode } from '../src/features/memory/starmap/types';

const NOW = 1_800_000_000;
const DAY = DAY_SECONDS;

const rawNode = (id: string, over: Partial<MemoryNode> = {}): MemoryNode => ({
  id, label: id, kind: 'skill', memorySource: null, category: null, useCount: 0,
  timestamp: null, state: 'active', createdBy: null, pinned: false, ...over,
});

const starNode = (id: string, over: Partial<StarmapNode> = {}): StarmapNode => ({
  id, label: id, kind: 'skill', category: '', useCount: 0, state: 'active', createdBy: null,
  pinned: false, timestamp: null, ...over,
});

// ---------------------------------------------------------------- tree rings
assert.deepEqual(TREE_RINGS.map((r) => r.label), ['3か月前', '1か月前', '1週間前', '今日']);
assert.deepEqual(TREE_RINGS.map((r) => r.ageDays), [90, 30, 7, 0]);
assert.equal(TREE_INNER_RADIUS, 70);
assert.equal(TREE_OUTER_RADIUS, 340);
assert.equal(TREE_MEMORY_DIAMOND_RADIUS, 18);
assert.equal(TREE_FACE_RADIUS, 42);

// newer outward; real day thresholds map to ring radii
assert.equal(treeRingRadius(0), TREE_OUTER_RADIUS);
assert.equal(treeRingRadius(90), TREE_INNER_RADIUS);
assert.equal(treeRingRadius(-10), TREE_OUTER_RADIUS);
assert.equal(treeRingRadius(1000), TREE_INNER_RADIUS);
for (const ring of TREE_RINGS) {
  assert.equal(treeRingRadius(ring.ageDays), TREE_INNER_RADIUS + revealForAgeDays(ring.ageDays) * (TREE_OUTER_RADIUS - TREE_INNER_RADIUS));
}
assert(treeRingRadius(0) > treeRingRadius(7));
assert(treeRingRadius(7) > treeRingRadius(30));
assert(treeRingRadius(30) > treeRingRadius(90));
assert.equal(treeRingRadius(0.5), 340 - Math.sqrt(0.5 / 90) * (340 - 70));

assert.equal(ageDaysForTimestamp(NOW - 30 * DAY, NOW), 30);
assert.equal(ageDaysForTimestamp(NOW - 7 * DAY, NOW), 7);
assert.equal(ageDaysForTimestamp(NOW + 500, NOW), 0);
assert.equal(ageDaysForTimestamp(NOW, NOW), 0);
for (const bad of [null, undefined, Number.NaN, Infinity, '1700000000']) {
  assert.equal(ageDaysForTimestamp(bad, NOW), null, String(bad));
}
assert.equal(ageDaysForTimestamp(NOW, Number.NaN), null);
assert.equal(clampTreeAgeDays(-1), 0);
assert.equal(clampTreeAgeDays(100), 90);
assert.equal(clampTreeAgeDays(Number.NaN), 90);

// deterministic unknown age, within ring range
const approx = approximateAgeDays('missing-node');
assert(approx >= 0 && approx < 90);
assert.equal(approximateAgeDays('missing-node'), approx);
assert.notEqual(approximateAgeDays('other-node'), approx);
assert.equal(formatTreeAgeLabel(30, true), '30日前');
assert.equal(formatTreeAgeLabel(0.2, true), '今日');
assert.equal(formatTreeAgeLabel(120, true), '120日前');
assert.equal(formatTreeAgeLabel(null, false), '時期不明');
assert.equal(formatTreeAgeLabel(30, false), '時期不明');

// layout: real timestamps map to radii; identical timestamps fan out deterministically;
// missing timestamps use a stable approximation; order of input graph does not matter.
const graphNodes: StarmapNode[] = [
  starNode('old-skill', { timestamp: NOW - 120 * DAY, useCount: 2 }),
  starNode('memory-new', {
    kind: 'memory', memorySource: 'memory', label: '新しい記憶', timestamp: NOW - 2 * DAY,
  }),
  starNode('no-ts', { timestamp: null, useCount: 4 }),
  starNode('memory-month', {
    kind: 'memory', memorySource: 'profile', label: '1か月前', timestamp: NOW - 30 * DAY,
  }),
  starNode('memory-month-same', {
    kind: 'memory', memorySource: 'memory', label: '同じ時刻', timestamp: NOW - 30 * DAY,
  }),
  starNode('week-skill', { timestamp: NOW - 7 * DAY, useCount: 1 }),
  starNode('today-skill', { timestamp: NOW, useCount: 5 }),
  starNode('other', { kind: 'other' as StarmapNode['kind'] }),
];
const layout = layoutTreeMap({ nodes: graphNodes }, NOW);
assert.equal(layout.nodes.length, 7, 'other kinds are not laid out');
assert.equal(layout.byId.size, 7);
assert.equal(layout.nodes.some((n) => n.id === 'other'), false);

const byId = layout.byId;
const today = byId.get('today-skill')!;
const week = byId.get('week-skill')!;
const month = byId.get('memory-month')!;
const monthSame = byId.get('memory-month-same')!;
const old = byId.get('old-skill')!;
const noTs = byId.get('no-ts')!;

assert.equal(today.timestampKnown, true);
assert.equal(today.ageDays, 0);
assert.equal(today.radius, TREE_OUTER_RADIUS);
assert.equal(week.ageDays, 7);
assert.equal(week.radius, treeRingRadius(7));
assert.equal(month.timestampKnown, true);
assert.equal(month.ageDays, 30);
assert.equal(month.rawAgeDays, 30);
assert.equal(month.radius, treeRingRadius(30));
assert.equal(month.kind, 'memory');
assert.equal(month.memorySource, 'profile');
// old > 90 days clamps to the inner ring but keeps its real raw age for display
assert.equal(old.ageDays, 90);
assert.equal(old.rawAgeDays, 120);
assert.equal(old.radius, TREE_INNER_RADIUS);
// identical file mtimes/timestamps share a radius but not a point
assert.equal(monthSame.radius, month.radius);
assert.notEqual(monthSame.angle, month.angle);
assert(Math.hypot(month.x, month.y) - month.radius < 1e-9);
assert(Math.hypot(monthSame.x, monthSame.y) - monthSame.radius < 1e-9);
// unknown timestamp: deterministic approximation and labelled 時期不明
assert.equal(noTs.timestampKnown, false);
assert.equal(noTs.approximate, true);
assert.equal(noTs.rawAgeDays, approximateAgeDays('no-ts'));
assert.equal(noTs.ageDays, clampTreeAgeDays(approximateAgeDays('no-ts')));
assert.equal(formatTreeAgeLabel(noTs.rawAgeDays, noTs.timestampKnown), '時期不明');
for (const n of layout.nodes) {
  assert(Number.isFinite(n.angle) && Number.isFinite(n.x) && Number.isFinite(n.y));
  assert(n.radius >= TREE_INNER_RADIUS - 1e-9 && n.radius <= TREE_OUTER_RADIUS + 1e-9);
  assert(Math.abs(Math.hypot(n.x, n.y) - n.radius) < 1e-9);
}
// golden-angle spread: unique angles
assert.equal(new Set(layout.nodes.map((n) => n.angle.toFixed(9))).size, layout.nodes.length);
assert(Math.abs(TREE_GOLDEN_ANGLE - (Math.PI * (3 - Math.sqrt(5)))) < 1e-12);

const reversed = layoutTreeMap({ nodes: [...graphNodes].reverse() }, NOW);
for (const id of byId.keys()) {
  const a = byId.get(id)!, b = reversed.byId.get(id)!;
  assert.equal(b.angle, a.angle, `${id} angle deterministic`);
  assert.equal(b.radius, a.radius, `${id} radius deterministic`);
  assert.equal(b.x, a.x);
  assert.equal(b.y, a.y);
  assert.equal(b.ageDays, a.ageDays);
}

// A whole file timestamped at mtime + chunk offset has no real per-entry
// dates. Its deterministic estimates drive both the list and playback.
for (const offset of [0, 1]) {
  const sameFile = [0, 1, 2].map(i => starNode(`memory:memory:${i}`, {
    kind: 'memory', memorySource: 'memory', timestamp: NOW - DAY + i * offset,
  }));
  const ages = layoutTreeMap({ nodes: [...sameFile].reverse() }, NOW).byId;
  const before = ages.get(sameFile[0].id)!;
  const latest = ages.get(sameFile[2].id)!;
  assert.ok(before.approximate && before.radius < latest.radius);
  assert.ok(isNodeVisibleAtReveal(before.ageDays, 0.5));
  assert.ok(!isNodeVisibleAtReveal(latest.ageDays, 0.5));
  const list = buildImportedMemoryList({ nodes: sameFile, edges: [], clusters: [], stats: {}, memory: [] }, NOW);
  assert.equal(list[0].nodeId, latest.id);
  assert.equal(list[0].rawAgeDays, latest.ageDays);
  assert.match(list[0].ageLabel, /推定/);
}

// ---------------------------------------------------------------- timeline
assert.equal(cutoffAgeDaysForReveal(1), 0);
assert.equal(cutoffAgeDaysForReveal(0), 90);
assert.equal(cutoffDaysForReveal(0), 90);
assert.equal(cutoffDaysForReveal(1), 0);
assert.equal(cutoffLabelForReveal(1), '今日');
assert.equal(cutoffLabelForReveal(0), '90日前');
assert.equal(cutoffAgeDaysForReveal(0.5), 22.5);
assert.equal(cutoffDaysForReveal(0.5), 23);
assert.equal(cutoffLabelForReveal(0.5), '23日前');
assert.equal(cutoffAgeDaysForReveal(-1), 90);
assert.equal(cutoffAgeDaysForReveal(2), 0);
assert.equal(revealForAgeDays(0), 1);
assert.equal(revealForAgeDays(90), 0);
for (const age of [0, 7, 30, 90]) {
  const rev = revealForAgeDays(age);
  assert(isNodeVisibleAtReveal(age, rev), `age ${age} visible at its reveal`);
  assert(isNodeVisibleAtReveal(age, 1), `age ${age} visible today`);
  if (age > 0) {
    assert.equal(isNodeVisibleAtReveal(age - 0.01, rev), false, `age ${age} edge`);
  }
}
assert.equal(isNodeVisibleAtReveal(30, revealForAgeDays(7)), true);
assert.equal(isNodeVisibleAtReveal(7, revealForAgeDays(30)), false);
assert.equal(isNodeVisibleAtReveal(30, revealForAgeDays(30)), true);
assert.equal(isNodeVisibleAtReveal(7, revealForAgeDays(7)), true);
assert.equal(isNodeVisibleAtReveal(90, 0), true);
assert.equal(isNodeVisibleAtReveal(89.9, 0), false);
assert.equal(isNodeVisibleAtReveal(0, 0), false);
assert.equal(isNodeVisibleAtReveal(0, 1), true);
for (let i = 0; i <= 10; i++) {
  const r = i / 10;
  assert(cutoffAgeDaysForReveal(r) >= cutoffAgeDaysForReveal(Math.min(1, r + 0.01)));
}
// ring labels and visibility share the timeline threshold
for (const ring of TREE_RINGS) {
  assert(isNodeVisibleAtReveal(ring.ageDays, revealForAgeDays(ring.ageDays)), ring.label);
}

// label rules and sphere scale
assert.equal(shouldShowSkillLabel(2, false, false), false);
assert.equal(shouldShowSkillLabel(3, false, false), true);
assert.equal(shouldShowSkillLabel(0, true, false), true);
assert.equal(shouldShowSkillLabel(0, false, true), true);
assert(skillSphereRadius(8) > skillSphereRadius(0));
assert(skillSphereRadius(64) > skillSphereRadius(8));
assert.equal(skillSphereRadius(0), 14);
assert(Math.abs(skillSphereRadius(1e9) - 55.6) < 1e-9);
assert.equal(skillSphereRadius(-5), 14);

// viewport fit keeps the outer ring in the reserved area
{
  const vp = fitTreeMapViewport(390, 844, { top: 100, bottom: 150 });
  assert.equal(vp.x, 195);
  assert(vp.k > 0.5 && vp.k < 0.55);
  assert(vp.y - TREE_OUTER_RADIUS * vp.k >= 100 - 1e-6);
  assert(vp.y + TREE_OUTER_RADIUS * vp.k <= 844 - 150 + 1e-6);
  const narrow = fitTreeMapViewport(360, 640, { top: 96, bottom: 140 });
  assert(narrow.k > 0 && narrow.k <= 2.4);
  assert(2 * TREE_OUTER_RADIUS * narrow.k <= 360 - 2 * 16 + 1e-6);
  const zero = fitTreeMapViewport(0, 0);
  assert.deepEqual(zero, { k: 1, x: 0, y: 0 });
}

// ---------------------------------------------------------------- live memory list
const cards: MemoryCard[] = [
  { index: 0, source: 'memory', title: '彗星の尾', body: '彗星の尾は夜に長い', bodyComplete: true, fingerprint: 'fp1', timestamp: NOW - 2 * DAY },
  { index: 1, source: 'memory', title: '', body: '月夜のオーロラ\n長秒露光', bodyComplete: true, fingerprint: 'fp2', timestamp: NOW - 20 * DAY },
  { index: 2, source: 'profile', title: '利用者の好み', body: '簡潔な案内を好む', bodyComplete: true, fingerprint: 'fp3', timestamp: NOW - 8 * DAY },
];
const nodes: MemoryNode[] = [
  rawNode('memory:memory:0:fp1', { kind: 'memory', memorySource: 'memory', label: '彗星の尾', timestamp: NOW - 2 * DAY }),
  rawNode('memory:memory:1:fp2', { kind: 'memory', memorySource: 'memory', label: '月夜のオーロラ', timestamp: NOW - 20 * DAY }),
  rawNode('memory:profile:2:fp3', { kind: 'memory', memorySource: 'profile', label: '利用者の好み', timestamp: NOW - 8 * DAY }),
  rawNode('comet-tracker', { label: 'Comet Tracker', useCount: 3, timestamp: NOW - 5 * DAY }),
  rawNode('observation-log', { label: '観測記録の整理', useCount: 8, timestamp: null }),
  rawNode('weird', { kind: 'other' }),
];
const liveGraph: MemoryGraph = {
  nodes, edges: [], cards, hasMemoryCards: true, clusters: [], stats: {},
};
const live = buildLiveMemoryList(liveGraph, NOW);
assert.equal(live.length, 5);
assert.deepEqual(live.map((e) => e.kind), ['memory', 'skill', 'profile', 'memory', 'skill']);
assert.deepEqual(live.map((e) => e.title), [
  '彗星の尾', 'Comet Tracker', '利用者の好み', '月夜のオーロラ', '観測記録の整理',
]);
assert.deepEqual(live.map((e) => e.ageLabel), ['2日前', '5日前', '8日前', '20日前', '時期不明']);
assert.deepEqual(live.map((e) => e.key), [
  'memory:0', 'skill:comet-tracker', 'profile:2', 'memory:1', 'skill:observation-log',
]);
assert.equal(live[0]!.body, '彗星の尾は夜に長い');
assert.equal(live[0]!.nodeId, 'memory:memory:0:fp1');
assert.equal(live[0]!.timestampKnown, true);
assert.equal(live[1]!.useCount, 3);
assert.equal(live[1]!.nodeId, 'comet-tracker');
assert.equal(live[3]!.title, '月夜のオーロラ');
assert.equal(live[3]!.bodyComplete, true);
assert.equal(live[4]!.timestampKnown, false);
assert.equal(live[4]!.rawAgeDays, null);
assert(live.every((e) => e.readOnly === false));
assert(live.every((e) => e.memoryEntry || e.node));
// filters and search
assert.deepEqual(filterMemoryListEntries(live, 'all', '').map((e) => e.key), live.map((e) => e.key));
assert.deepEqual(filterMemoryListEntries(live, 'memory', '').map((e) => e.title), ['彗星の尾', '月夜のオーロラ']);
assert.deepEqual(filterMemoryListEntries(live, 'profile', '').map((e) => e.title), ['利用者の好み']);
assert.deepEqual(filterMemoryListEntries(live, 'skill', '').map((e) => e.title), ['Comet Tracker', '観測記録の整理']);
assert.deepEqual(filterMemoryListEntries(live, 'all', '  彗星 ').map((e) => e.title), ['彗星の尾']);
assert.deepEqual(filterMemoryListEntries(live, 'all', '月夜').map((e) => e.title), ['月夜のオーロラ']);
assert.deepEqual(filterMemoryListEntries(live, 'all', ' comet ').map((e) => e.title), ['Comet Tracker']);
assert.deepEqual(filterMemoryListEntries(live, 'skill', '観測').map((e) => e.title), ['観測記録の整理']);
assert.deepEqual(filterMemoryListEntries(live, 'memory', '観測'), []);
assert.deepEqual(filterMemoryListEntries(live, 'profile', '彗星'), []);
assert.deepEqual(filterMemoryListEntries(live, 'all', '存在しない語'), []);
// filter labels / kinds for the UI pills
assert.deepEqual(MEMORY_LIST_FILTERS.map((f) => [f.value, f.label]), [
  ['all', 'すべて'], ['memory', '仕事の記憶'], ['profile', 'ユーザー情報'], ['skill', 'スキル'],
]);
assert.deepEqual(MEMORY_LIST_KIND_LABELS, {
  memory: '仕事の記憶', profile: 'ユーザー情報', skill: '習得したスキル',
});
// read-only imported list from the share graph
const starGraph: StarmapGraph = {
  nodes: [
    starNode('s0', { kind: 'memory', label: '輸入された記憶', memorySource: 'memory', timestamp: NOW - 3 * DAY }),
    starNode('s1', { kind: 'memory', label: '輸入された好み', memorySource: 'profile', timestamp: NOW - 40 * DAY }),
    starNode('s2', { kind: 'skill', label: '輸入スキル', useCount: 7, timestamp: null }),
    starNode('s3', { kind: 'other' as StarmapNode['kind'], label: '不明' }),
  ],
  edges: [{ source: 's0', target: 's2' }],
  clusters: [],
  memory: [],
  stats: { imported: true },
};
const imported = buildImportedMemoryList(starGraph, NOW);
assert.equal(imported.length, 3);
assert.deepEqual(imported.map((e) => e.kind), ['memory', 'profile', 'skill']);
assert.deepEqual(imported.map((e) => e.title), ['輸入された記憶', '輸入された好み', '輸入スキル']);
assert.deepEqual(imported.map((e) => e.ageLabel), ['3日前', '40日前', '時期不明']);
assert(imported.every((e) => e.readOnly && e.body === '' && e.bodyComplete === false));
assert(imported.every((e) => e.memoryEntry === undefined && e.node !== undefined));
assert.equal(imported[2]!.useCount, 7);
assert.deepEqual(filterMemoryListEntries(imported, 'skill', '').map((e) => e.title), ['輸入スキル']);
assert.deepEqual(filterMemoryListEntries(imported, 'memory', '記憶').map((e) => e.title), ['輸入された記憶']);
// imported list is deterministic and never dedupes by label
assert.deepEqual(buildImportedMemoryList(starGraph, NOW), imported);
// live graph → normalized star graph conversion also feeds the imported list
const converted = toStarmapGraph(liveGraph);
const fromConverted = buildImportedMemoryList(converted, NOW);
assert.equal(fromConverted.length, 5);
assert(fromConverted.every((e) => e.readOnly));
// unmatched memory nodes without cards stay in the live list (dedup by node id, not label);
// a card is never paired with a node by position alone, and node-only rows open by node id
{
  const cards: MemoryCard[] = [
    { index: 0, source: 'memory', title: 'カードA', body: 'A本文', bodyComplete: true, fingerprint: 'fpA', timestamp: NOW - 1 * DAY },
    { index: 1, source: 'memory', title: '同じ位置の別カード', body: '別本文', bodyComplete: true, fingerprint: 'fpOther', timestamp: NOW - 2 * DAY },
  ];
  const nodes: MemoryNode[] = [
    rawNode('memory:memory:0:fpA', { kind: 'memory', memorySource: 'memory', label: 'カードAノード', timestamp: NOW - 1 * DAY }),
    rawNode('memory:memory:1:fpB', { kind: 'memory', memorySource: 'memory', label: 'カードなし仕事', timestamp: NOW - 3 * DAY }),
    rawNode('memory:memory:1:fpB', { kind: 'memory', memorySource: 'memory', label: '重複ノード別ラベル', timestamp: NOW - 9 * DAY }),
    rawNode('memory:profile:2:fpP', { kind: 'memory', memorySource: 'profile', label: '同じ名前', timestamp: NOW - 4 * DAY }),
    rawNode('memory:memory:3:fpS', { kind: 'memory', memorySource: 'memory', label: '同じ名前', timestamp: NOW - 5 * DAY }),
    rawNode('skill-same', { label: '同じ名前', timestamp: NOW - 6 * DAY }),
    rawNode('weird', { kind: 'other', label: '無視' }),
  ];
  const graph: MemoryGraph = { nodes, edges: [], cards, hasMemoryCards: true, clusters: [], stats: {} };
  const list = buildLiveMemoryList(graph, NOW);
  assert.equal(list.length, 6);
  assert.deepEqual(list.map((e) => e.key).sort(), [
    'memory-node:memory:memory:1:fpB',
    'memory-node:memory:memory:3:fpS',
    'memory-node:memory:profile:2:fpP',
    'memory:0',
    'memory:1',
    'skill:skill-same',
  ]);
  // the card at index 1 was not verified against the fpB node at the same index
  assert.equal(list.find((e) => e.key === 'memory:1')!.nodeId, null);
  assert.equal(list.find((e) => e.key === 'memory:1')!.title, '同じ位置の別カード');
  const nodeOnly = list.find((e) => e.key === 'memory-node:memory:memory:1:fpB')!;
  assert.equal(nodeOnly.kind, 'memory');
  assert.equal(nodeOnly.title, 'カードなし仕事');
  assert.equal(nodeOnly.nodeId, 'memory:memory:1:fpB');
  assert.equal(nodeOnly.memoryEntry, undefined);
  assert.equal(nodeOnly.node?.id, 'memory:memory:1:fpB');
  assert.equal(nodeOnly.body, '');
  assert.equal(nodeOnly.readOnly, false);
  // duplicate node ids collapse to the first node (its label never becomes a second row)
  assert.equal(list.filter((e) => e.nodeId === 'memory:memory:1:fpB').length, 1);
  assert.equal(list.some((e) => e.title === '重複ノード別ラベル'), false);
  // profile source is kept for a node-only profile memory
  const profileOnly = list.find((e) => e.key === 'memory-node:memory:profile:2:fpP')!;
  assert.equal(profileOnly.kind, 'profile');
  assert.deepEqual(filterMemoryListEntries(list, 'profile', '').map((e) => e.nodeId), ['memory:profile:2:fpP']);
  // identical labels are distinct rows; dedup is by node id only
  assert.equal(list.filter((e) => e.title === '同じ名前').length, 3);
  // map count reflects rendered memory/skill nodes (dedup by id, other excluded), not list rows
  const star = toStarmapGraph(graph);
  assert.equal(star.nodes.length, 5);
}
// legacy un-fingerprinted memory ids are positional: a shifted index or changed card is stale
{
  const cards: MemoryCard[] = [
    { index: 0, source: 'memory', title: 'A', body: 'A本文', bodyComplete: true, fingerprint: 'fp-a', timestamp: NOW - 10 },
    { index: 1, source: 'memory', title: 'B', body: 'B本文', bodyComplete: true, fingerprint: 'fp-b', timestamp: NOW - 20 },
  ];
  const nodes: MemoryNode[] = [
    rawNode('memory:memory:0', { kind: 'memory', memorySource: 'memory', label: 'A', timestamp: NOW - 10 }),
    rawNode('memory:memory:1', { kind: 'memory', memorySource: 'memory', label: 'B', timestamp: NOW - 20 }),
  ];
  const g1: MemoryGraph = { nodes, edges: [], cards, hasMemoryCards: true, clusters: [], stats: {} };
  const target = { id: 'memory:memory:1', kind: 'memory' as const, label: 'B' };
  const proof = captureMemoryActionProof({ action: 'delete', target, graph: g1, graphVersion: 7 });
  assert.ok(proof);
  assert.equal(verifyMemoryActionProof(proof!, { graph: g1, graphVersion: 7, imported: false }), 'ok');
  // earlier delete shifted C into index 1 while the legacy id stayed `memory:memory:1`
  const g2: MemoryGraph = {
    nodes: [
      rawNode('memory:memory:0', { kind: 'memory', memorySource: 'memory', label: 'A', timestamp: NOW - 10 }),
      rawNode('memory:memory:1', { kind: 'memory', memorySource: 'memory', label: 'C', timestamp: NOW - 30 }),
    ],
    edges: [], hasMemoryCards: true, clusters: [], stats: {},
    cards: [
      { index: 0, source: 'memory', title: 'A', body: 'A本文', bodyComplete: true, fingerprint: 'fp-a', timestamp: NOW - 10 },
      { index: 1, source: 'memory', title: 'C', body: 'C本文', bodyComplete: true, fingerprint: 'fp-c', timestamp: NOW - 30 },
    ],
  };
  assert.equal(verifyMemoryActionProof(proof!, { graph: g2, graphVersion: 7, imported: false }), 'stale');
  assert.equal(verifyMemoryActionProof(proof!, { graph: g2, graphVersion: 8, imported: false }), 'stale');
  assert.equal(verifyMemoryActionProof(proof!, { graph: g1, graphVersion: 7, imported: true }), 'stale');
  assert.equal(verifyMemoryActionProof(proof!, { graph: null, graphVersion: 7, imported: false }), 'stale');
  // same id/label/timestamp but a changed card body is still stale
  const g3: MemoryGraph = {
    nodes: [
      rawNode('memory:memory:0', { kind: 'memory', memorySource: 'memory', label: 'A', timestamp: NOW - 10 }),
      rawNode('memory:memory:1', { kind: 'memory', memorySource: 'memory', label: 'B', timestamp: NOW - 20 }),
    ],
    edges: [], hasMemoryCards: true, clusters: [], stats: {},
    cards: [
      { index: 0, source: 'memory', title: 'A', body: 'A本文', bodyComplete: true, fingerprint: 'fp-a', timestamp: NOW - 10 },
      { index: 1, source: 'memory', title: 'B', body: 'B別本文', bodyComplete: true, fingerprint: 'fp-b', timestamp: NOW - 20 },
    ],
  };
  assert.equal(verifyMemoryActionProof(proof!, { graph: g3, graphVersion: 7, imported: false }), 'stale');
  // id-class matching guards remain: archive cannot target a memory id; delete requires a memory id
  assert.equal(captureMemoryActionProof({ action: 'archive', target, graph: g1, graphVersion: 7 }), null);
  assert.equal(captureMemoryActionProof({ action: 'delete', target: { id: 'skill-a', kind: 'skill', label: 'x' }, graph: g1, graphVersion: 7 }), null);
  const gSkill: MemoryGraph = {
    nodes: [rawNode('skill-a', { kind: 'skill', label: 'スキルA' })],
    edges: [], cards: [], hasMemoryCards: true, clusters: [], stats: {},
  };
  const skillProof = captureMemoryActionProof({
    action: 'archive', target: { id: 'skill-a', kind: 'skill', label: 'スキルA' }, graph: gSkill, graphVersion: 3,
  });
  assert.ok(skillProof);
  assert.equal(verifyMemoryActionProof(skillProof!, { graph: gSkill, graphVersion: 3, imported: false }), 'ok');
  assert.equal(verifyMemoryActionProof(skillProof!, { graph: gSkill, graphVersion: 4, imported: false }), 'stale');
}

// unknown timestamp cards stay listed as 時期不明
{
  const noStampGraph: MemoryGraph = {
    nodes: [], edges: [], hasMemoryCards: true,
    cards: [{ index: 0, source: 'memory', title: '古いメモ', body: '本文', bodyComplete: true, fingerprint: null, timestamp: null }],
    clusters: [], stats: {},
  };
  const list = buildLiveMemoryList(noStampGraph, NOW);
  assert.equal(list.length, 1);
  assert.equal(list[0]!.timestamp, null);
  assert.equal(list[0]!.timestampKnown, false);
  assert.equal(list[0]!.ageLabel, '時期不明');
  assert.equal(list[0]!.nodeId, null);
}

// ---------------------------------------------------------------- capacities
{
  const c = memoryCapacity('memory', 880, 2200);
  assert.equal(c.fileName, 'MEMORY.md');
  assert.equal(c.percent, 40);
  assert.equal(c.percentLabel, '40%');
  assert.equal(c.ratio, 0.4);
  assert.equal(c.countLabel, '880 / 2,200');
  assert.equal(c.over, false);
  assert.equal(memoryCapacity('profile', 1000, 1375).percent, 73);
  assert.equal(memoryCapacity('memory', 1099, 2200).percent, 50); // rounds 49.954…
  const exact = memoryCapacity('profile', 1375, 1375);
  assert.equal(exact.percent, 100);
  assert.equal(exact.ratio, 1);
  assert.equal(exact.over, false);
  const over = memoryCapacity('memory', 2500, 2200);
  assert.equal(over.percent, 114);
  assert.equal(over.percentLabel, '114%');
  assert.equal(over.ratio, 1);
  assert.equal(over.over, true);
  assert.equal(over.countLabel, '2,500 / 2,200');
  const unknown = memoryCapacity('memory', null, 2200);
  assert.equal(unknown.total, null);
  assert.equal(unknown.percent, null);
  assert.equal(unknown.percentLabel, '—');
  assert.equal(unknown.ratio, 0);
  assert.equal(unknown.countLabel, '— / 2,200');
  assert.equal(unknown.over, false);
  assert.equal(unknown.fileName, 'MEMORY.md');
  // invalid limits never divide by zero or claim a percentage
  const zeroLimit = memoryCapacity('profile', 10, 0);
  assert.equal(zeroLimit.limit, 0);
  assert.equal(zeroLimit.percent, null);
  assert.equal(zeroLimit.percentLabel, '—');
  assert.equal(zeroLimit.countLabel, '—');
  assert.equal(memoryCapacity('profile', 10, Number.NaN).percentLabel, '—');
  const caps = memoryCapacities(
    { memory: 1320, profile: null },
    { memory: 2200, profile: 1375 },
  );
  assert.equal(caps.memory.fileName, 'MEMORY.md');
  assert.equal(caps.memory.percent, 60);
  assert.equal(caps.memory.countLabel, '1,320 / 2,200');
  assert.equal(caps.profile.fileName, 'USER.md');
  assert.equal(caps.profile.percentLabel, '—');
  assert.equal(caps.profile.limit, 1375);
}

// ---------------------------------------------------------------- talk draft
{
  const draft = buildMemoryTalkDraft({
    kind: 'skill', title: '観測記録の整理', useCount: 8, text: '日時と機材を先に書く。',
  });
  assert(draft.includes('「観測記録の整理」について話したいです。'));
  assert(draft.includes('習得したスキル・8回使用'));
  assert(draft.includes('日時と機材を先に書く。'));
  assert(draft.endsWith('\n\n'));
  const memDraft = buildMemoryTalkDraft({ kind: 'profile', title: '利用者の好み', text: '簡潔な案内' });
  assert(memDraft.includes('（ユーザー情報）'));
  assert(!memDraft.includes('回使用'));
  const long = buildMemoryTalkDraft({ kind: 'memory', title: '長い記憶', text: 'あ'.repeat(500) });
  const lines = long.split('\n');
  const snippet = lines[2]!;
  assert(Array.from(snippet).length <= 241);
  assert(snippet.endsWith('…'));
  const empty = buildMemoryTalkDraft({ kind: 'memory', title: '  ', text: '' });
  assert(empty.includes('この記憶について話したいです。'));
}

// keep buildMemoryEntries sanity alongside the new list (matching guard remains)
assert.equal(buildMemoryEntries(liveGraph).length, 3);

// sample list type check for readonly helpers
const sample: MemoryListEntry | undefined = live[0];
assert(sample && sample.kind === 'memory');

console.log('memory treering: rings, deterministic layout, timeline, filters, capacities and imported list OK');
