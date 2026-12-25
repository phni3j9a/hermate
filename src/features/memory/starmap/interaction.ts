// Pure interaction/camera helpers lifted from
// hermes-agent/apps/desktop/src/app/starmap/star-map.tsx and render.ts
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// RN adaptation: no DOM/canvas — projections, hit-tests, ring-label thinning,
// stepped reveal camera and playback easing are pure functions so step 2's
// Skia view can share them and Bun tests can cover them.
import { RING_OUTER, TILT, ZOOM_MAX, ZOOM_MIN } from './constants'
import { clamp, distToSegmentSq, nodeRadius } from './geometry'
import { formatDate } from './text'
import { dateAtReveal, type TimeAxis } from './time-axis'
import type { NodeHit, Rect, Ring, RingLabelRect, SimLink, SimNode, Viewport } from './types'

// How long a full play-through sweep takes (ms), reveal 0 → 1 (desktop star-map).
export const SWEEP_MS = 15000

// How far to relax the ease toward a flat linear march (desktop GENTLE).
export const GENTLE = 0.45

// Cinematic timing: cubic smoothstep relaxed toward linear by GENTLE, so the
// middle never rushes. Monotonic on [0,1], so the numeric inverse stays valid.
export function cineEase(t: number): number {
  const u = t < 0 ? 0 : t > 1 ? 1 : t
  const smooth = u * u * (3 - 2 * u)

  return GENTLE * u + (1 - GENTLE) * smooth
}

// Numeric inverse (monotonic) so a resume maps the current reveal back to clock
// progress without a closed-form solution.
export function invCineEase(y: number): number {
  let lo = 0
  let hi = 1

  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2

    if (cineEase(mid) < y) {
      lo = mid
    } else {
      hi = mid
    }
  }

  return (lo + hi) / 2
}

// The stepped fit radius for a reveal: fit ONE ring BEYOND the leading shell
// (the first not-yet-passed ring) so the ring currently igniting its nodes sits
// comfortably inside the frame with a bit of headroom.
export function targetRevealRadius(rings: readonly Ring[], reveal: number, fallback: number = RING_OUTER): number {
  if (!rings.length) {
    return fallback
  }

  const lead = rings.findIndex(rg => rg.ratio > reveal + 1e-3)
  const i = lead === -1 ? rings.length - 1 : lead
  const band = (rings[1]?.r ?? fallback) - (rings[0]?.r ?? 0)

  return rings[i]!.r + band * 0.35
}

export function revealLabel(axis: TimeAxis, reveal: number): string {
  const date = dateAtReveal(axis, reveal)

  return date !== null ? formatDate(date) : `${Math.round(reveal * axis.size)} / ${axis.size}`
}

export function projectPoint(x: number, y: number, vp: Viewport): { x: number; y: number } {
  return { x: x * vp.k + vp.x, y: y * vp.k * TILT + vp.y }
}

// Desktop wheel zoom: keep the point under the cursor fixed, clamp zoom.
export function zoomViewportAt(vp: Viewport, px: number, py: number, factor: number): Viewport {
  const k = clamp(vp.k * factor, ZOOM_MIN, ZOOM_MAX)

  return { k, x: px - ((px - vp.x) / vp.k) * k, y: py - ((py - vp.y) / vp.k) * k }
}

// Node hit-test in screen space (desktop `pickNode`): billboarded radius uses
// the rested fit scale, plus a 6px touch allowance.
export function pickNodeAt(
  nodes: readonly SimNode[],
  vp: Viewport,
  cssX: number,
  cssY: number,
  nodeK: number,
  extra = 6
): null | SimNode {
  let best: null | SimNode = null
  let bestD = Infinity

  for (const n of nodes) {
    const r = nodeRadius(n) * nodeK + extra
    const sx = n.x * vp.k + vp.x
    const sy = n.y * vp.k * TILT + vp.y
    const d = (sx - cssX) ** 2 + (sy - cssY) ** 2

    if (d < r * r && d < bestD) {
      bestD = d
      best = n
    }
  }

  return best
}

/** Z order resolves overlapping markers. Touch padding must never steal a
 *  direct hit; padding-only and legacy hits use the nearest centre. */
export function pickNodeHitAt(
  hits: readonly NodeHit[],
  cssX: number,
  cssY: number,
  extra = 14,
  faceContains?: (x: number, y: number) => boolean
): null | NodeHit {
  let best: null | NodeHit = null
  let bestD = Infinity
  let bestDepth = -Infinity
  const onFace = faceContains?.(cssX, cssY)

  for (const hit of hits) {
    const r = hit.radius + extra
    const dx = cssX - hit.x
    const dy = cssY - hit.y
    const d = dx * dx + dy * dy
    if (!(d < r * r)) continue
    let direct = d <= hit.radius ** 2
    if (direct && hit.kind === 'memory') {
      // Undo the 45° rotation in diagonal units. Corner radius = 40% of half-side.
      const core = hit.radius * 0.6
      const u = Math.max(0, Math.abs(dx + dy) - core)
      const v = Math.max(0, Math.abs(dx - dy) - core)
      direct = u * u + v * v <= (hit.radius * 0.4) ** 2
    }
    const z = hit.depth ?? 0
    if (onFace && (z < 0 || !direct)) continue
    if (!direct && z < 0 && faceContains?.(hit.x, hit.y)) continue
    const depth = direct && Number.isFinite(hit.depth) ? z : -Infinity
    const closer = d < bestD || (d === bestD && (hit.depth ?? 0) > (best?.depth ?? 0))
    if (depth > bestDepth || (depth === bestDepth && closer)) {
      bestDepth = depth
      bestD = d
      best = hit
    }
  }

  return best
}

// Nearest link within ~5px of the cursor (screen space), or null (desktop
// `pickLink` uses a squared threshold of 25).
export function pickLinkAt(
  links: readonly SimLink[],
  byId: ReadonlyMap<string, SimNode>,
  vp: Viewport,
  cssX: number,
  cssY: number,
  thresholdSq = 25
): null | string {
  let best: null | string = null
  let bestD = thresholdSq

  for (const link of links) {
    const s = typeof link.source === 'object' ? link.source : byId.get(String(link.source))
    const t = typeof link.target === 'object' ? link.target : byId.get(String(link.target))

    if (!s || !t) {
      continue
    }

    const d = distToSegmentSq(
      cssX,
      cssY,
      s.x * vp.k + vp.x,
      s.y * vp.k * TILT + vp.y,
      t.x * vp.k + vp.x,
      t.y * vp.k * TILT + vp.y
    )

    if (d < bestD) {
      bestD = d
      best = `${s.id}->${t.id}`
    }
  }

  return best
}

export function pickRingLabelAt(rects: readonly RingLabelRect[], cssX: number, cssY: number): null | number {
  for (const r of rects) {
    if (cssX >= r.x && cssX <= r.x + r.w && cssY >= r.y && cssY <= r.y + r.h) {
      return r.i
    }
  }

  return null
}

export interface RingLabelPlacement {
  i: number
  label: string
  y: number
}

// Ring date labels thin out from inner to outer: skip any that would land within
// `gap` of the last drawn one (desktop render.ts, LABEL_GAP = 15).
export function visibleRingLabels(
  rings: readonly Ring[],
  revealedRings: ReadonlySet<number>,
  projectY: (worldY: number) => number,
  height: number,
  gap = 15,
  margin = 8
): RingLabelPlacement[] {
  const out: RingLabelPlacement[] = []
  let lastLabelY = Number.POSITIVE_INFINITY

  rings.forEach((rg, i) => {
    if (!rg.label || !revealedRings.has(i)) {
      return
    }

    const sy = projectY(-rg.r)

    if (sy < margin || sy > height - margin || lastLabelY - sy < gap) {
      return
    }

    lastLabelY = sy
    out.push({ i, label: rg.label, y: sy })
  })

  return out
}

export const rectsOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
