// Pure star scatter for the timeline scrubber, ported from
// hermes-agent/apps/desktop/src/app/starmap/timeline.tsx (buildStars / rng).
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
import type { TimeAxis } from './time-axis'

export interface TimelineStar {
  delay: number
  duration: number
  kind: 'memory' | 'skill'
  leftPct: number
  opacity: number
  size: number
  topPct: number
}

// Busiest bucket gets this many stars; quieter ones scale down proportionally.
export const MAX_STARS_PER_BUCKET = 7

// Deterministic PRNG (mulberry32) so a bucket's stars stay put across renders.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0

  return () => {
    a += 0x6d2b79f5
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Scatter each time bucket's activity into stars: count ∝ events, split between
// skill- and memory-coloured stars, jittered within the bucket's horizontal slot
// and across the track height. Vertical placement is biased toward the midline
// (a triangular distribution) so stars cluster near the centre more often than
// the edges.
export function buildTimelineStars(axis: TimeAxis, maxStars = MAX_STARS_PER_BUCKET): TimelineStar[] {
  const n = Math.max(1, axis.buckets.length)
  const stars: TimelineStar[] = []

  axis.buckets.forEach((b, i) => {
    if (b.total === 0) {
      return
    }

    const intensity = axis.maxTotal > 0 ? b.total / axis.maxTotal : 0
    // sqrt curve so a single co-timed burst (a packed core ring) doesn't crush
    // every quieter bucket down to the 1-star floor and read as blank.
    const count = Math.max(1, Math.round(Math.sqrt(intensity) * maxStars))
    const skillCount = Math.round((b.skill / b.total) * count)
    const r = mulberry32(i * 9973 + 7)
    const slot = 1 / n
    const center = (i + 0.5) / n

    for (let s = 0; s < count; s++) {
      const jitter = (r() - 0.5) * slot * 0.9
      // Average of two uniforms → triangular peak at 0.5, pulling stars toward
      // the midline more often while still reaching the edges occasionally.
      const vertical = (r() + r()) / 2

      stars.push({
        delay: r() * 3,
        duration: 2.4 + r() * 2.6,
        kind: s < skillCount ? 'skill' : 'memory',
        leftPct: Math.max(0, Math.min(1, center + jitter)) * 100,
        // Brighter, slightly larger stars are rarer.
        opacity: 0.5 + r() * 0.5,
        // Floor at 2px so a lone star in a quiet bucket still reads on black.
        size: 2 + Math.round(r() * r() * 2.2),
        topPct: 12 + vertical * 76
      })
    }
  })

  return stars
}
