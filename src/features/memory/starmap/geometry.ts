// Ported from hermes-agent/apps/desktop/src/app/starmap/geometry.ts
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// RN adaptation: the canvas-only `shapePath` is replaced by the pure
// `shapePoints` (same vertex math) so step 2 can draw the same glyphs with
// Skia; `zoomAt` is the desktop wheel-zoom formula lifted out of star-map.tsx.
import type { StarmapNode } from './types'

import { AGE_GRADIENT, FIT_PADDING, RING_INNER, RING_OUTER, TILT, ZOOM_MAX, ZOOM_MIN } from './constants'
import type { Ring, Shape, Viewport } from './types'

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

// FNV-1a — stable per-id seed for layout angle / starfield.
export function hash(input: string): number {
  let h = 2166136261

  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }

  return h >>> 0
}

export function nodeRadius(n: StarmapNode): number {
  if (n.kind === 'memory') {
    return 4.4
  }

  const base = n.state === 'archived' || n.state === 'stale' ? 2.4 : 3

  return base + Math.sqrt(Math.max(0, n.useCount)) * 0.55 + (n.pinned ? 0.8 : 0)
}

// Smoothstep recency → ink alpha along the age gradient.
export function recencyInk(rec: number): number {
  const reach = Math.max(0.01, AGE_GRADIENT.reach)
  const mid = clamp(AGE_GRADIENT.mid, 0.01, 0.99)
  const t = clamp(rec / reach, 0, 1)

  if (t <= mid) {
    const p = t / mid

    return AGE_GRADIENT.oldInk + (AGE_GRADIENT.midInk - AGE_GRADIENT.oldInk) * (p * p * (3 - 2 * p))
  }

  const p = (t - mid) / (1 - mid)

  return AGE_GRADIENT.midInk + (AGE_GRADIENT.newInk - AGE_GRADIENT.midInk) * (p * p * (3 - 2 * p))
}

// Vertices of a centred geometric shape of radius r (desktop `shapePath` math).
export function shapePoints(shape: Shape, x: number, y: number, r: number): { x: number; y: number }[] {
  if (shape === 'square') {
    return [
      { x: x - r, y: y - r },
      { x: x + r, y: y - r },
      { x: x + r, y: y + r },
      { x: x - r, y: y + r }
    ]
  }

  if (shape === 'circle') {
    // Sample the circle finely so callers can trace it as a path without a DOM.
    const steps = 48
    const pts: { x: number; y: number }[] = []

    for (let i = 0; i < steps; i += 1) {
      const a = (i / steps) * Math.PI * 2
      pts.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r })
    }

    return pts
  }

  const pts = shape === 'diamond' ? 4 : shape === 'triangle' ? 3 : 6
  // Diamond/triangle point up; hexagon is flat-topped.
  const rot = shape === 'hexagon' ? Math.PI / 6 : -Math.PI / 2
  const out: { x: number; y: number }[] = []

  for (let i = 0; i < pts; i += 1) {
    const a = rot + (i / pts) * Math.PI * 2
    out.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r })
  }

  return out
}

// Center the tilted disk in the viewport at a fit zoom. `outer` is the radius to
// fit (defaults to the full disk); the scrubber passes the revealed extent so the
// camera tightens at the core and zooms out as the rings grow.
export function fitViewport(w: number, h: number, outer: number = RING_OUTER): Viewport {
  if (w <= 0 || h <= 0) {
    return { k: 1, x: w / 2, y: h / 2 }
  }

  // Fit zoom for a disk of radius r into this viewport (capped at 2.2× zoom-in).
  const kFor = (r: number): number => {
    const spanX = (r + 30) * 2

    return Math.min((w - FIT_PADDING * 2) / spanX, (h - FIT_PADDING * 2) / (spanX * TILT), 2.2)
  }

  // Never zoom out past the reference (RING_OUTER / 5-ring) extent: a bigger map
  // renders at that constant scale and overflows — you pan it — instead of
  // shrinking every node to fit. Smaller extents (few rings, or the playback
  // core) still fit tightly / zoom in.
  const k = clamp(Math.max(kFor(outer), kFor(RING_OUTER)), ZOOM_MIN, ZOOM_MAX)

  // Bias the center down a touch — the timeline along the top adds visual weight
  // up there, so true-center reads as sitting high.
  return { k, x: w / 2, y: h / 2 + h * 0.05 }
}

// Mobile "fit to the phone width" adaptation. The desktop fit reserves
// FIT_PADDING (80px) on every side, which on a 360dp phone leaves the disk at
// ~50% of the width. On mobile the ring should span ~85-92% of the phone width
// at rest while the timeline (top) and legend/share controls (bottom) keep
// their own bands. `phoneMapHeight` adds exactly those bands to the canvas and
// `fitPhoneViewport` keeps the desktop fit math but with these insets instead.
export const PHONE_FIT = {
  /** Top band for the timeline row. */
  top: 58,
  /** Bottom band for the legend + share pill. */
  bottom: 74,
  /** Minimum side breathing room (labels/tooltip stay clamped inside). */
  side: 14,
  /** Keep the outermost ring inside a sensible fraction on tablets too. */
  maxFraction: 0.92
} as const

// Vertical overhead beyond the canvas width: keeps the target extent at
// ~85-92% of a phone width even after playback's 0.35-band reveal padding.
export const PHONE_MAP_EXTRA_HEIGHT = 102

export function phoneMapHeight(w: number): number {
  return w > 0 ? Math.round(w + PHONE_MAP_EXTRA_HEIGHT) : 0
}

export function fitPhoneViewport(w: number, h: number, outer: number = RING_OUTER): Viewport {
  if (w <= 0 || h <= 0) {
    return { k: 1, x: w / 2, y: h / 2 }
  }

  const availW = Math.max(1, w - PHONE_FIT.side * 2)
  const availH = Math.max(1, h - PHONE_FIT.top - PHONE_FIT.bottom)
  const kFor = (r: number): number => {
    const diameter = Math.max(1e-6, 2 * r)

    return Math.min(
      availW / diameter,
      availH / (diameter * TILT),
      (w * PHONE_FIT.maxFraction) / diameter,
      2.2
    )
  }

  // Same floor as the desktop fit: never zoom out past the full 5-ring extent.
  const k = clamp(Math.max(kFor(outer), kFor(RING_OUTER)), ZOOM_MIN, ZOOM_MAX)

  return { k, x: w / 2, y: PHONE_FIT.top + availH / 2 }
}

// Target radius for a node at recency `rec` (oldest at the core), scaled to a
// disk of the given outer radius.
export function radiusForRecency(rec: number, outer: number = RING_OUTER): number {
  return RING_INNER + rec * (outer - RING_INNER)
}

// Screen-space scale at the graph's fully-rested fit. Nodes size against THIS,
// not the live (playback) camera — so a spore-zoom moves WHERE they sit, not how
// big they read (billboarded), while a full-map view keeps its honest density.
export const fitScale = (w: number, h: number, rings: Ring[]): number =>
  fitViewport(w, h, rings.at(-1)?.r ?? RING_OUTER).k

// Squared distance from point (px,py) to segment a→b — for cheap link hit-tests.
export function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len = dx * dx + dy * dy
  const t = len ? clamp(((px - ax) * dx + (py - ay) * dy) / len, 0, 1) : 0
  const cx = ax + dx * t
  const cy = ay + dy * t

  return (px - cx) ** 2 + (py - cy) ** 2
}

// Wheel/trackpad zoom around a screen point, clamped to the zoom range
// (desktop star-map.tsx `onWheel`).
export function zoomAt(vp: Viewport, px: number, py: number, factor: number): Viewport {
  const k = clamp(vp.k * factor, ZOOM_MIN, ZOOM_MAX)

  return { k, x: px - ((px - vp.x) / vp.k) * k, y: py - ((py - vp.y) / vp.k) * k }
}
