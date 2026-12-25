// bun poc/test-memory-treering.ts — pure tree-ring mapping/timeline and memory
// list filters/capacities (#235). Uses only the pure modules so it runs under bun.
import assert from 'node:assert/strict';
import {
  DAY_SECONDS, TREE_AUTO_SPIN, TREE_BLINK_PERIOD_MS, TREE_FACE_RADIUS, TREE_GOLDEN_ANGLE,
  TREE_GROUP_DELAY_MS, TREE_INNER_RADIUS, TREE_INTRO_MS, TREE_MEMORY_DIAMOND_RADIUS,
  TREE_OUTER_RADIUS, TREE_PITCH_MAX, TREE_PITCH_MIN, TREE_RINGS, TREE_SHOW_DAMPING,
  TREE_SHOW_STIFFNESS, TREE_YAW_PER_PX, TREE_ZOOM_MAX, TREE_ZOOM_MIN, ageDaysForTimestamp,
  approximateAgeDays, clampTreeAgeDays, clampTreePitch, clampTreeZoom, createTreeSpring,
  cutoffAgeDaysForReveal, cutoffDaysForReveal, cutoffLabelForReveal, defaultTreeCamera,
  fitTreeMapProjection, fitTreeMapViewport, formatTreeAgeLabel, isNodeVisibleAtReveal,
  layoutTreeLabels, layoutTreeMap, normalizeTreeCamera, projectTreeNode, projectTreePoint,
  releaseYawVelocity, revealForAgeDays, rotateTreeCamera, shouldShowSkillLabel, skillSphereRadius,
  smoothTreeValue, sortTreeDepthItems, stepTreeCameraMotion, stepTreeGaze, stepTreeSpring,
  treeBlinkAmount, treeDepthDim, treeGazeTarget,
  treeGroupAppearTarget, treeIntroClipRadius, treeIntroProgress, treeLabelPriority, treeRingRadius,
  zoomTreeCamera,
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
assert.equal(TREE_INNER_RADIUS, 94);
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
assert.equal(treeRingRadius(0.5), 340 - Math.sqrt(0.5 / 90) * (340 - TREE_INNER_RADIUS));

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

// ---------------------------------------------------------------- 3D camera / perspective
{
  const camera = defaultTreeCamera();
  assert.deepEqual(camera, { yaw: 0.4, pitch: 0.92, zoom: 1 });
  const frame = { fit: 0.5, centerX: 200, centerY: 400 };
  const origin = projectTreePoint(0, 0, 0, camera, frame);
  assert.equal(origin.x, 200);
  assert.equal(origin.y, 400);
  assert.equal(origin.depth, 0);
  assert(Math.abs(origin.scale - 0.5) < 1e-12);

  // Front (positive depth) gets a larger scale, lower screen y and brighter dim;
  // back nodes shrink, rise and dim.
  const front = projectTreePoint(0, 0, 340, camera, frame);
  const back = projectTreePoint(0, 0, -340, camera, frame);
  assert(front.depth > 0 && back.depth < 0);
  assert(front.scale > origin.scale && origin.scale > back.scale);
  assert(Math.abs(front.scale - (620 / (620 - front.depth)) * camera.zoom * frame.fit) < 1e-12);
  assert(front.y > origin.y && back.y < origin.y);
  assert(treeDepthDim(front.depth) > treeDepthDim(0));
  assert(treeDepthDim(0) === 0.62);
  assert(treeDepthDim(back.depth) < treeDepthDim(0));
  assert(treeDepthDim(-9999) === 0.45);
  assert(treeDepthDim(9999) === 1);

  // Layout y is the ground-plane z; world height becomes screen vertical bob.
  const ground = { x: 125, y: -70, elevation: 0, angle: Math.PI / 2 };
  assert.deepEqual(
    projectTreeNode(ground, camera, frame),
    projectTreePoint(125, 0, -70, camera, frame),
  );
  assert.deepEqual(projectTreeNode(ground, camera, frame, 0),
    projectTreeNode({ ...ground, elevation: 2 }, camera, frame));
  assert(projectTreeNode(ground, camera, frame, 0).y
    < projectTreePoint(125, 0, -70, camera, frame).y);

  // Pitch/zoom clamps and normalization.
  assert.equal(clampTreePitch(-10), TREE_PITCH_MIN);
  assert.equal(clampTreePitch(10), TREE_PITCH_MAX);
  assert.equal(clampTreePitch(Number.NaN), 0.92);
  assert.equal(clampTreeZoom(0.01), TREE_ZOOM_MIN);
  assert.equal(clampTreeZoom(99), TREE_ZOOM_MAX);
  assert.equal(clampTreeZoom(Number.NaN), 1);
  assert.deepEqual(normalizeTreeCamera({ yaw: Number.NaN, pitch: 99, zoom: 0 }), {
    yaw: 0.4, pitch: TREE_PITCH_MAX, zoom: TREE_ZOOM_MIN,
  });

  // One-finger drag: horizontal yaw, vertical pitch (clamped).
  const dragged = rotateTreeCamera(camera, 40, -30);
  assert(Math.abs(dragged.yaw - (0.4 + 40 * TREE_YAW_PER_PX)) < 1e-12);
  assert(Math.abs(dragged.pitch - (0.92 - 30 * 0.006)) < 1e-12);
  assert.equal(dragged.zoom, 1);
  assert.equal(rotateTreeCamera(camera, 0, -10000).pitch, TREE_PITCH_MIN);
  assert.equal(rotateTreeCamera(camera, 0, 10000).pitch, TREE_PITCH_MAX);

  // Pinch zoom clamps, invalid factors are ignored.
  assert.equal(zoomTreeCamera(camera, 10).zoom, TREE_ZOOM_MAX);
  assert.equal(zoomTreeCamera(camera, 0.001).zoom, TREE_ZOOM_MIN);
  assert.equal(zoomTreeCamera(camera, Number.NaN).zoom, 1);
  assert.equal(zoomTreeCamera(camera, 0).zoom, 1);

  // The projection frame shares the tree-map fit.
  const fit = fitTreeMapProjection(390, 844, { top: 100, bottom: 150 });
  const vp = fitTreeMapViewport(390, 844, { top: 100, bottom: 150 });
  assert(fit.fit < vp.k);
  for (let i = 0; i < 360; i++) {
    const p = projectTreePoint(TREE_OUTER_RADIUS * Math.cos(i), 0, TREE_OUTER_RADIUS * Math.sin(i), camera, fit);
    assert(p.x >= 16 && p.x <= 390 - 16, 'perspective keeps the initial ring inside both margins');
  }
  assert.equal(fit.centerX, vp.x);
  assert.equal(fit.centerY, vp.y);
  const safe = projectTreePoint(Number.NaN, Infinity, undefined as unknown as number, camera, fit);
  assert(Number.isFinite(safe.x) && Number.isFinite(safe.y) && Number.isFinite(safe.scale));
}

// ---------------------------------------------------------------- inertia / auto-spin
{
  const camera = defaultTreeCamera();
  assert.equal(releaseYawVelocity(400), 3);
  assert.equal(releaseYawVelocity(2000), 8);
  assert.equal(releaseYawVelocity(-2000), -8);
  assert.equal(releaseYawVelocity(400, true), 0);
  assert.equal(releaseYawVelocity(Number.NaN), 0);

  const held = stepTreeCameraMotion(camera, 3, 0.1, { held: true });
  assert.equal(held.camera.yaw, camera.yaw);
  assert.equal(held.yawVelocity, 3);
  const stopped = stepTreeCameraMotion(camera, 4, 0.1, { reduceMotion: true });
  assert.equal(stopped.camera.yaw, camera.yaw);
  assert.equal(stopped.yawVelocity, 0);

  // Unselected: released velocity decays toward the gentle auto-spin and yaw keeps turning.
  let freeCamera = defaultTreeCamera();
  let freeVelocity = 0;
  for (let i = 0; i < 180; i++) {
    const next = stepTreeCameraMotion(freeCamera, freeVelocity, 1 / 60, {});
    freeCamera = next.camera;
    freeVelocity = next.yawVelocity;
  }
  assert(Math.abs(freeVelocity - TREE_AUTO_SPIN) < 0.005);
  assert(freeCamera.yaw > 0.4 + 0.15);

  // Selected: inertia decays to zero and the camera settles.
  let selectedCamera = defaultTreeCamera();
  let selectedVelocity = 4;
  const selectedStart = selectedCamera.yaw;
  for (let i = 0; i < 300; i++) {
    const next = stepTreeCameraMotion(selectedCamera, selectedVelocity, 1 / 60, { selected: true });
    selectedCamera = next.camera;
    selectedVelocity = next.yawVelocity;
  }
  assert(Math.abs(selectedVelocity) < 0.01);
  assert(selectedCamera.yaw > selectedStart && selectedCamera.yaw - selectedStart < 4);
  assert(Number.isFinite(selectedCamera.yaw));

  assert.equal(smoothTreeValue(0, 10, 6, 0), 0);
  assert(smoothTreeValue(0, 10, 6, 1 / 60) > 0);
  let smoothed = 0;
  for (let i = 0; i < 120; i++) smoothed = smoothTreeValue(smoothed, 10, 6, 1 / 60);
  assert(Math.abs(smoothed - 10) < 0.01);
}

// ---------------------------------------------------------------- appear spring + intro/blink helpers
{
  assert.equal(createTreeSpring(0).value, 0);
  assert.deepEqual(stepTreeSpring(createTreeSpring(0), 1, 0), { value: 0, velocity: 0 });
  let spring = createTreeSpring(0);
  let max = 0;
  for (let i = 0; i < 120; i++) {
    spring = stepTreeSpring(spring, 1, 1 / 60);
    max = Math.max(max, spring.value);
  }
  assert(max > 1.01 && max < 1.3, `light overshoot ${max}`);
  assert(Math.abs(spring.value - 1) < 0.02);
  let shrink = createTreeSpring(1);
  for (let i = 0; i < 120; i++) shrink = stepTreeSpring(shrink, 0, 1 / 60);
  assert(Math.abs(shrink.value) < 0.02 && Math.abs(shrink.velocity) < 0.1);
  assert(TREE_SHOW_STIFFNESS === 140 && TREE_SHOW_DAMPING === 14);
  let big = createTreeSpring(0);
  big = stepTreeSpring(big, 1, 1);
  assert(Number.isFinite(big.value) && Number.isFinite(big.velocity));

  assert.equal(treeIntroProgress(0), 0);
  assert.equal(treeIntroProgress(TREE_INTRO_MS / 2), 0.5);
  assert.equal(treeIntroProgress(TREE_INTRO_MS), 1);
  assert.equal(treeIntroProgress(TREE_INTRO_MS * 2), 1);
  assert.equal(treeIntroProgress(0, true), 1);
  assert.equal(treeIntroClipRadius(0, 10, 220), 10);
  assert.equal(treeIntroClipRadius(1, 10, 220), 220);
  const midRadius = treeIntroClipRadius(0.5, 10, 220);
  assert(midRadius > 10 && midRadius < 220);

  assert.equal(treeGroupAppearTarget(0), 0);
  assert.equal(treeGroupAppearTarget(TREE_GROUP_DELAY_MS - 1), 0);
  assert.equal(treeGroupAppearTarget(TREE_GROUP_DELAY_MS), 1);
  assert.equal(treeGroupAppearTarget(0, true), 1);

  const blinkPeak = treeBlinkAmount(TREE_BLINK_PERIOD_MS / 2);
  assert(Math.abs(blinkPeak - 1) < 1e-9);
  assert.equal(treeBlinkAmount(0), 0);
  assert.equal(treeBlinkAmount(TREE_BLINK_PERIOD_MS / 2, true), 0);
  for (let t = 0; t < TREE_BLINK_PERIOD_MS; t += 60) {
    const b = treeBlinkAmount(t);
    assert(b >= 0 && b <= 1, `blink ${b} at ${t}`);
  }
}

// ---------------------------------------------------------------- gaze + Z order
{
  assert.deepEqual(treeGazeTarget(null, { x: 100, y: 100 }), { x: 0, y: 0 });
  assert.deepEqual(treeGazeTarget({ x: 100, y: 100 }, { x: 100, y: 100 }), { x: 0, y: 0 });
  const right = treeGazeTarget({ x: 200, y: 100 }, { x: 100, y: 100 });
  assert(Math.abs(right.x - 100 / 120) < 1e-12 && right.y === 0);
  const up = treeGazeTarget({ x: 100, y: 0 }, { x: 100, y: 100 });
  assert(Math.abs(up.y + 100 / 120) < 1e-12 && up.x === 0);
  const far = treeGazeTarget({ x: 1000, y: 100 }, { x: 100, y: 100 });
  assert(Math.abs(far.x - 1) < 1e-12);
  const small = treeGazeTarget({ x: 110, y: 110 }, { x: 100, y: 100 });
  assert(Math.hypot(small.x, small.y) <= 1 && small.x > 0 && small.y > 0);

  const zeroStep = stepTreeGaze({ x: 0, y: 0 }, { x: 1, y: 0 }, 0);
  assert.deepEqual(zeroStep, { x: 0, y: 0 });
  let gaze = { x: 0, y: 0 };
  const oneStep = stepTreeGaze(gaze, { x: 1, y: 0 }, 1 / 60);
  assert(oneStep.x > 0 && oneStep.x < 1 && oneStep.y === 0);
  for (let i = 0; i < 120; i++) gaze = stepTreeGaze(gaze, { x: 1, y: 0 }, 1 / 60);
  assert(Math.abs(gaze.x - 1) < 0.01);
  assert.deepEqual(stepTreeGaze({ x: 0, y: 0 }, { x: 1, y: 0 }, 1 / 60, true), { x: 1, y: 0 });

  const items = [
    { id: 'near', kind: 'node' as const, depth: 120 },
    { id: 'face', kind: 'face' as const, depth: 0 },
    { id: 'level', kind: 'node' as const, depth: 0 },
    { id: 'far-node', kind: 'node' as const, depth: -80 },
  ];
  const ordered = sortTreeDepthItems(items);
  assert.deepEqual(ordered.map((item) => item.id), ['far-node', 'face', 'level', 'near']);
  assert.notEqual(ordered, items);
  assert(ordered.findIndex((i) => i.id === 'near') > ordered.findIndex((i) => i.id === 'face'),
    'front node paints over the centre face');
  assert(ordered.findIndex((i) => i.id === 'far-node') < ordered.findIndex((i) => i.id === 'face'),
    'far node paints behind the centre face');
}

// ---------------------------------------------------------------- label collision avoidance
{
  assert(treeLabelPriority({ selected: true }) > treeLabelPriority({ related: true }));
  assert(treeLabelPriority({ related: true, depth: -300 }) > treeLabelPriority({ useCount: 1000, depth: 300 }));
  assert(treeLabelPriority({ useCount: 5, depth: 100 }) > treeLabelPriority({ useCount: 5, depth: -100 }));
  assert(treeLabelPriority({ useCount: 5, depth: -300 }) > treeLabelPriority({ kind: 'ring' }));

  const occupied = [{ x: 130, y: 190, w: 40, h: 40 }];
  const bounds = { width: 300, height: 400, margin: 4 };
  const specs = [
    {
      id: 'ring', text: '今日', width: 40, height: 20,
      points: [{ x: 150, y: 210 }, { x: 60, y: 350 }],
      priority: treeLabelPriority({ kind: 'ring' }), alpha: 0.9,
    },
    {
      id: 'selected', text: '選択', width: 50, height: 20,
      points: [{ x: 150, y: 210 }, { x: 60, y: 100 }],
      priority: treeLabelPriority({ selected: true, depth: -100 }), alpha: 1,
    },
    {
      id: 'related', text: '関係', width: 50, height: 20,
      points: [{ x: 60, y: 100 }, { x: 250, y: 100 }],
      priority: treeLabelPriority({ related: true, depth: -50 }), alpha: 1,
    },
    {
      id: 'low', text: '低', width: 50, height: 20,
      points: [{ x: 60, y: 100 }],
      priority: treeLabelPriority({ useCount: 3, depth: -300 }), alpha: 1,
    },
    {
      id: 'front', text: '手前', width: 50, height: 20,
      points: [{ x: 60, y: 100 }, { x: 150, y: 350 }],
      priority: treeLabelPriority({ useCount: 3, depth: 200 }), alpha: 1,
    },
  ];
  const placed = layoutTreeLabels(specs, occupied, bounds);
  assert.deepEqual(placed.map((label) => label.id), ['selected', 'related', 'front', 'ring']);
  assert.equal(placed.some((label) => label.id === 'low'), false, 'colliding low-priority label is dropped');
  const rects = [...occupied, ...placed.map(({ x, y, w, h }) => ({ x, y, w, h }))];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]!;
      const b = rects[j]!;
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      assert.equal(overlap, false, `labels/occupied ${i}/${j} must not overlap`);
    }
  }
  for (const label of placed) {
    assert(label.x >= 4 && label.y >= 4);
    assert(label.x + label.w <= 300 - 4 + 1e-9);
    assert(label.y + label.h <= 400 - 4 + 1e-9);
  }
  // No candidate free → dropped rather than overlapping text.
  const blocked = layoutTreeLabels([
    { id: 'only', text: '重', width: 50, height: 20, points: [{ x: 150, y: 210 }], priority: 1, alpha: 1 },
  ], occupied, bounds);
  assert.equal(blocked.length, 0);
  const cluster = [{ ...specs[1]!, selected: true }, specs[3]!];
  const fallback = layoutTreeLabels(cluster, occupied, bounds, [{ x: 50, y: 90, w: 20, h: 20 }]);
  assert.deepEqual(fallback.map(label => label.id), ['selected']);
  assert.equal(fallback[0]!.y, 90, 'only a dimmed marker may yield to the selection');
  // Too wide for the bounds is skipped safely.
  assert.equal(layoutTreeLabels([
    { id: 'wide', text: '長い', width: 1000, height: 20, points: [{ x: 150, y: 100 }], priority: 1, alpha: 1 },
  ], [], bounds).length, 0);
}

console.log('memory treering: rings, layout, timeline, filters, 3D camera, inertia, springs, gaze, labels and imported list OK');
