// Ported from hermes-agent/apps/desktop/src/app/starmap/types.ts
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// RN adaptation: the desktop imports StarmapNode/StarmapEdge/StarmapGraph/
// StarmapMemoryCard from `@/types/hermes`; they are defined here with the same
// fields so the pure star-map modules stay self-contained. `toStarmapGraph()`
// in ./graph.ts projects hermate's single normalized memory graph into these.
import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force'

export interface StarmapNode {
  id: string
  label: string
  kind: 'memory' | 'skill'
  memorySource?: 'memory' | 'profile'
  timestamp?: null | number
  category: string
  useCount: number
  state: string
  createdBy: null | string
  pinned: boolean
}

/** A declared `related_skills` link; both endpoints are guaranteed to be nodes. */
export interface StarmapEdge {
  source: string
  target: string
}

export interface StarmapCluster {
  category: string
  count: number
}

/** Freeform memory rendered as a card — never a graph node. */
export interface StarmapMemoryCard {
  source: 'memory' | 'profile'
  timestamp?: null | number
  title: string
  body: string
  /** Digest of the card's text, carried in its node id so an edit names this card and not
   *  whatever now sits at its index. Absent on an imported or pre-fingerprint graph. */
  fingerprint?: string
}

export interface StarmapGraph {
  nodes: StarmapNode[]
  edges: StarmapEdge[]
  clusters: StarmapCluster[]
  memory: StarmapMemoryCard[]
  stats: Record<string, unknown>
}

export type MemoryCard = StarmapGraph['memory'][number]

export type Shape = 'circle' | 'diamond' | 'hexagon' | 'square' | 'triangle'

export interface Viewport {
  k: number
  x: number
  y: number
}

export interface Rgb {
  b: number
  g: number
  r: number
}

export interface Rect {
  h: number
  w: number
  x: number
  y: number
}

export interface SimNode extends StarmapNode, SimulationNodeDatum {
  outerRingIndex: number // first ring that caps this node's recency band
  rec: number // recency 0 (oldest) → 1 (newest)
  tr: number // time-anchored target radius
  x: number
  y: number
}

export interface SimLink extends SimulationLinkDatum<SimNode> {
  source: SimNode | string
  target: SimNode | string
}

// Per-mode line/ring style.
export interface GraphParams {
  lineAlpha: number
  lineDash: number
  lineDashed: boolean
  lineWidth: number
  ringAlpha: number
  ringDash: number
  ringDashed: boolean
  ringWidth: number
}

// Per-mode ring/orb params (band wash, light-sliver size, ring outline alpha, orb sheen).
export interface RingParams {
  bandAlpha: number
  lightSize: number
  ringAlpha: number
  sheen: number
}

export interface Palette {
  bandInk: Rgb
  base: Rgb
  bg: Rgb
  c: GraphParams
  chipBg: string
  darkTheme: boolean
  inkInv: string
  memoryInk: Rgb
  primary: Rgb
  skillInk: Rgb
}

export interface Ring {
  label: null | string
  r: number
  ratio: number
}

export interface RingLabelRect {
  h: number
  i: number
  w: number
  x: number
  y: number
}

/** One node actually painted in the last frame (drawn position + radius).
 *  Hit-testing uses this list so invisible/not-yet-revealed nodes are not pickable. */
export interface NodeHit {
  id: string
  kind: 'memory' | 'skill'
  label: string
  radius: number
  x: number
  y: number
  /** Camera-space depth from the perspective projection; larger = in front. */
  depth?: number
}

export interface FadeBuckets {
  // Per-element "birth" progress 0→1 used to ease position (nodes rise outward
  // into place, rings grow out) as the scrubber reveals them. Separate from the
  // alpha buckets so it stays monotonic and isn't perturbed by focus/selection.
  appear: Map<string, number>
  labels: Map<string, number>
  links: Map<string, number>
  nodes: Map<string, number>
  rings: Map<string, number>
}
