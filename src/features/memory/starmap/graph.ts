// Projection from hermate's single normalized memory graph (`memory-api.ts` /
// `memory-logic.ts`) into the desktop star-map graph shape, plus pure lookup
// helpers used by the star-map UI.
//
// The desktop types live in hermes-agent/apps/desktop/src/types/hermes.ts
// (Copyright (c) 2025 Nous Research, MIT License — see ./LICENSE).
import type { MemoryGraph } from '../memory-logic'

import type { MemoryCard, StarmapEdge, StarmapGraph, StarmapNode } from './types'

/**
 * Convert the normalized `/api/learning/graph` model into the desktop-compatible
 * star-map graph. Nodes with an unknown kind (`other`) stay in the list/entry
 * UI but are not drawn, and edges touching them are dropped. Nothing is parsed
 * here — all fields come from the one normalization pass in `memory-api.ts`.
 */
export function toStarmapGraph(graph: MemoryGraph): StarmapGraph {
  const nodes: StarmapNode[] = []
  const ids = new Set<string>()

  for (const n of graph.nodes) {
    if (n.kind !== 'memory' && n.kind !== 'skill') {
      continue
    }

    if (ids.has(n.id)) {
      continue
    }

    ids.add(n.id)
    nodes.push({
      category: n.category ?? '',
      createdBy: n.createdBy,
      id: n.id,
      kind: n.kind,
      label: n.label,
      ...(n.kind === 'memory' && n.memorySource ? { memorySource: n.memorySource } : {}),
      pinned: n.pinned,
      state: n.state,
      timestamp: n.timestamp,
      useCount: n.useCount
    })
  }

  const edges: StarmapEdge[] = []

  for (const edge of graph.edges) {
    if (edge.source === edge.target || !ids.has(edge.source) || !ids.has(edge.target)) {
      continue
    }

    edges.push({ source: edge.source, target: edge.target })
  }

  const memory: MemoryCard[] = (graph.cards ?? []).map((card) => ({
    body: card.body,
    ...(card.fingerprint ? { fingerprint: card.fingerprint } : {}),
    source: card.source,
    timestamp: card.timestamp,
    title: card.title
  }))

  return {
    clusters: (graph.clusters ?? []).map((cluster) => ({ category: cluster.category, count: cluster.count })),
    edges,
    memory,
    nodes,
    stats: { ...(graph.stats ?? {}) }
  }
}

/** Node id → card lookup (desktop star-map `memById`): both legacy and fingerprinted ids. */
export function memoryCardsById(graph: StarmapGraph): Map<string, MemoryCard> {
  const map = new Map<string, MemoryCard>()

  graph.memory.forEach((card, i) => {
    map.set(`memory:${card.source}:${i}`, card)

    if (card.fingerprint) {
      map.set(`memory:${card.source}:${i}:${card.fingerprint}`, card)
    }
  })

  return map
}

/** Undirected adjacency sets for every node id. */
export function buildAdjacency(graph: StarmapGraph): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()

  for (const node of graph.nodes) {
    map.set(node.id, new Set())
  }

  for (const edge of graph.edges) {
    map.get(edge.source)?.add(edge.target)
    map.get(edge.target)?.add(edge.source)
  }

  return map
}
