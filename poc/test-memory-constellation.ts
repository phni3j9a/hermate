// bun poc/test-memory-constellation.ts — deterministic, bounded, tappable star maps.
import assert from 'node:assert/strict';
import { normalizeMemoryGraph } from '../src/features/memory/api';
import { constellationLayout } from '../src/features/memory/constellation-layout';

for (const count of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 500]) {
  const nodes = Array.from({ length: count }, (_, i) => ({ id: `s${i}` }));
  const edges = nodes.slice(1).map(({ id }) => ({ source: 's0', target: id }));
  const graph = normalizeMemoryGraph({ nodes: [...nodes, { id: 'isolated' }], edges });
  for (const width of [200, 240, 288, 368, 440]) {
    const map = constellationLayout(graph, width);
    assert.deepEqual(map, constellationLayout(graph, width));
    assert.equal(map.total, count);
    assert.equal(map.nodes.length, Math.min(count, width < 240 ? 7 : 10));
    assert.equal(map.nodes[0].degree, count - 1);
    for (const [i, node] of map.nodes.entries()) {
      assert.ok(map.links.some(link => link.a === node || link.b === node));
      assert.ok(node.x >= 22 && node.x <= width - 22 && node.y >= 22 && node.y <= map.height - 22);
      for (const other of map.nodes.slice(i + 1)) {
        assert.ok(Math.abs(node.x - other.x) >= 44 || Math.abs(node.y - other.y) >= 44);
      }
    }
  }
}

// A cap must not cut a pair in half even if the server puts all the sources first.
const pairs = Array.from({ length: 20 }, (_, i) => ({ source: `a${i}`, target: `b${i}` }));
const graph = normalizeMemoryGraph({
  nodes: [...pairs.map(({ source }) => ({ id: source })), ...pairs.map(({ target }) => ({ id: target }))], edges: pairs,
});
const map = constellationLayout(graph, 220);
assert.equal(map.nodes.length, 6);
assert.equal(map.links.length, 3);
console.log('Memory constellation layout tests passed');
