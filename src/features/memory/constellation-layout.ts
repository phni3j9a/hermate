import { degreesOf } from './logic';
import type { MemoryGraph } from './types';

// Sample whole relationships, not just high-degree nodes: every visible item has a visible link.
// One hub and up to nine satellites leave room for a 44 dp target around each point.
export function constellationLayout(graph: Pick<MemoryGraph, 'items' | 'edges'>, width: number) {
  const degrees = degreesOf(graph.edges);
  const limit = width < 240 ? 7 : 10;
  const ids = new Set<string>();
  const score = (a: string, b: string) => degrees[a] + degrees[b];
  for (const edge of [...graph.edges].sort((a, b) => score(b.source, b.target) - score(a.source, a.target))) {
    if (ids.size === limit) break;
    if (ids.size === limit - 1 && !ids.has(edge.source) && !ids.has(edge.target)) continue;
    ids.add(edge.source).add(edge.target);
  }
  const items = graph.items.filter(item => ids.has(item.id)).sort((a, b) => degrees[b.id] - degrees[a.id]);
  const count = items.length;
  const height = count === 2 ? 148 : Math.max(180, 18 * count + 56);
  const cx = width / 2, cy = height / 2;
  const rx = Math.min(cx - 28, 156), ry = cy - 26;
  function position(index: number) {
    if (count === 2) return { x: cx + (index ? 1 : -1) * rx * 0.55, y: cy + (index ? 18 : -36) };
    if (!index) return { x: cx, y: count === 3 ? cy - 36 : cy };
    if (count === 3) return { x: cx + (index === 1 ? -1 : 1) * rx * 0.8, y: cy + 30 };
    const angle = (index - 1) * 2 * Math.PI / (count - 1) - 1.9;
    const distance = index % 2 ? 1 : 0.92;
    return { x: cx + rx * distance * Math.cos(angle), y: cy + ry * distance * Math.sin(angle) };
  }
  const nodes = items.map((item, i) => ({ ...position(i), item, degree: degrees[item.id] }));
  const byId = new Map(nodes.map(node => [node.item.id, node]));
  const links = graph.edges.flatMap(({ source, target }) => {
    const a = byId.get(source), b = byId.get(target);
    return a && b ? [{ a, b }] : [];
  });
  return { nodes, links, height, total: Object.keys(degrees).length };
}
