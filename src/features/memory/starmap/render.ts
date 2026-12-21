// Ported from hermes-agent/apps/desktop/src/app/starmap/render.ts
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// RN / Skia adaptation: the canvas-2D drawing is translated to the imperative
// SkCanvas API (PictureRecorder + <Picture>). Coordinates are logical dp (Skia
// scales to device pixels itself), so the desktop's DPR transforms are gone.
// The sphere sprite cache is replaced by an equivalent two-point conical
// gradient per orb (the scene is only repainted when it changes). The centre
// scramble takes an explicit `timeMs` so the idle map can freeze it instead of
// running a continuous render loop; labels are drawn through the Paragraph API
// for Japanese font fallback.
import {
  FillType, PaintStyle, Skia, TileMode,
  type SkCanvas, type SkColor, type SkPath, type SkPicture,
} from '@shopify/react-native-skia'

import { darken, luminance, mixRgb } from './color'
import {
  LIT_BAND_ALPHA, NODE_SHAPE, ORB_DARKEN, RING_INNER, RING_PARAMS, TILT, WHITE, WHITEISH_SHEEN,
} from './constants'
import {
  clamp, clampTooltipPosition, fitScale, nodeRadius, recencyInk, RING_LABEL_BOX, scrambleGeometry, shapePoints,
  tooltipTitleMaxWidth, TOOLTIP_MARGIN_Y,
} from './geometry'
import { rectsOverlap } from './interaction'
import { drawText, ensureScrambleTypeface, getScrambleFont, measureText, renderableChars, scrambleTypefaceEpoch } from './skia-text'
import { countLabel, ellipsize, metaBadges, nodeFooter, wrapText } from './text'
import type {
  FadeBuckets, MemoryCard, NodeHit, Palette, Rect, Rgb, Ring, RingLabelRect, Shape, SimLink, SimNode, Viewport,
} from './types'

export interface Scene {
  adjacency: Map<string, Set<string>>
  byId: Map<string, SimNode>
  canvas: SkCanvas
  fades: FadeBuckets
  focusId: null | string
  hoverId: null | string
  hoverLink: null | string
  hoverRing: null | number
  links: SimLink[]
  memById: Map<string, MemoryCard>
  nodes: SimNode[]
  palette: Palette
  // Time scrubber: only paint nodes/links whose recency has been reached. 1 =
  // everything (the default, idle state); lower values "build up" the map.
  reveal: number
  rings: Ring[]
  selectedRing: null | number
  size: { h: number; w: number }
  // Scrub jumps: snap every ease to its target this frame (no birth/fade replay).
  snapMotion?: boolean
  // Mobile adaptation: a minimum billboard scale so stars stay visible/tappable
  // on a phone-width canvas (the rested fit on desktop is ~1; phone width is 0.3).
  nodeScaleFloor?: number
  vp: Viewport
}

export interface DrawResult {
  animating: boolean
  /** Painted nodes with their DRAWN screen positions/radii (shared with hit-testing). */
  nodeHits: NodeHit[]
  ringLabelRects: RingLabelRect[]
}

// Smoothstep — eases the birth animations (position grow-out) in and out.
const ease = (t: number): number => {
  const u = t < 0 ? 0 : t > 1 ? 1 : t

  return u * u * (3 - 2 * u)
}

// EVE-style warp arrival for node births: the star streaks outward fast, then
// decelerates hard (exponential ease-out) and drops onto its ring — like a ship
// dropping out of warp. WARP_FROM is how deep toward the core it launches from.
const WARP_FROM = 0.32

const warpIn = (t: number): number => {
  const u = t < 0 ? 0 : t > 1 ? 1 : t

  return u >= 1 ? 1 : 1 - 2 ** (-9 * u)
}

// Layered birth speeds for the scrubber's parallax: rings expand slowly and
// grandly in the background, stars pop in quicker up front — both well below the
// default hover/focus speeds so the build-up reads as a cinematic settle.
const RING_BIRTH = { down: 0.055, up: 0.032 }
const NODE_BIRTH = { down: 0.11, up: 0.075 }

// Glyph pool for the empty-core scramble: Matrix-style half-width katakana plus
// a few digits/symbols for the "digital rain / decoding" look.
const SCRAMBLE_CHARS = 'ﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾜﾝｦｱｳｴｵｶｷｹｺｻｼｽｾﾀﾁﾂﾃﾅﾆﾇﾈ0123456789:.=*+<>Ξ╳'

const skColor = (c: Rgb, a = 1): SkColor => Float32Array.of(c.r / 255, c.g / 255, c.b / 255, clamp(a, 0, 1))
const TRANSPARENT: SkColor = Float32Array.of(0, 0, 0, 0)
const BLACK_RGB: Rgb = { b: 0, g: 0, r: 0 }
const WHITE_RGB: Rgb = { b: 255, g: 255, r: 255 }

const polygonPath = (shape: Shape, x: number, y: number, r: number): SkPath =>
  Skia.Path.Polygon(shapePoints(shape, x, y, r).map((p) => Skia.Point(p.x, p.y)), true)

const annulusPath = (inner: number, outer: number): SkPath => {
  const builder = Skia.PathBuilder.Make()
  builder.addCircle(0, 0, Math.max(0, outer))
  if (inner > 0) builder.addCircle(0, 0, inner)
  builder.setFillType(FillType.EvenOdd)
  return builder.detach()
}

const glyphWidthCache = new Map<string, number>()

// Paint a full frame of the star map. Pure given its inputs (draws to the
// canvas + advances the fade buckets); returns whether it's still animating and
// the ring-label hit rects for pointer picking.
export function drawScene(scene: Scene): DrawResult {
  const {
    adjacency,
    byId,
    canvas,
    fades,
    focusId,
    hoverId,
    hoverLink,
    hoverRing,
    links,
    memById,
    nodes,
    palette,
    reveal,
    rings,
    selectedRing,
    size,
    snapMotion = false,
    vp,
  } = scene

  const { h, w } = size
  const { bandInk, base, bg, c, darkTheme, memoryInk, skillInk } = palette
  const { bandAlpha, lightSize, ringAlpha, sheen } = RING_PARAMS[darkTheme ? 'dark' : 'light']
  const baseSk = skColor(base, 1)
  const inkInvSk: SkColor = darkTheme ? skColor(BLACK_RGB, 1) : skColor(WHITE_RGB, 1)
  const chipSk: SkColor = darkTheme ? skColor(BLACK_RGB, 0.72) : skColor(WHITE_RGB, 0.85)

  // Small epsilon so a node exactly at the playhead counts as revealed.
  const seen = (rec: number) => rec <= reveal + 1e-3
  // Recency for styling is RELATIVE to the newest revealed node — the current
  // "present" — not the bare playhead.
  let frontier = 0

  for (const fn of nodes) {
    if (fn.rec <= reveal + 1e-3 && fn.rec > frontier) {
      frontier = fn.rec
    }
  }

  const erec = (rec: number) => (frontier > 0 ? clamp(rec / frontier, 0, 1) : 1)

  let animating = false
  const ringLabelRects: RingLabelRect[] = []
  const nodeHits: NodeHit[] = []

  // Eased opacity per element: snaps up when newly highlighted, eases otherwise.
  const fadeAlpha = (
    bucket: Map<string, number>,
    key: string,
    target: number,
    snapUp = false,
    rates?: { down: number; up: number }
  ) => {
    const targetAlpha = clamp(target, 0, 1)
    const prev = bucket.get(key)

    // Scrub: jump straight to the target so a fast drag doesn't replay easing.
    if (snapMotion) {
      bucket.set(key, targetAlpha)

      return targetAlpha
    }

    if (prev == null || (snapUp && targetAlpha > prev)) {
      bucket.set(key, targetAlpha)

      return targetAlpha
    }

    const up = rates?.up ?? 0.22
    const down = rates?.down ?? 0.32
    const rate = targetAlpha > prev ? up : down
    const next = prev + (targetAlpha - prev) * rate

    if (Math.abs(next - targetAlpha) < 0.01) {
      bucket.set(key, targetAlpha)

      return targetAlpha
    }

    animating = true
    bucket.set(key, next)

    return next
  }

  const projX = (wx: number) => wx * vp.k + vp.x
  const projY = (wy: number) => wy * vp.k * TILT + vp.y
  // Baseline node scale: the rested fit, held stable while the playback camera
  // dives into the core — so t≈0 nodes don't balloon (see fitScale).
  const nodeK = Math.max(fitScale(w, h, rings), scene.nodeScaleFloor ?? 0)

  // One reusable paint: Skia copies its state into the recorded picture at each
  // draw call, so mutating it between draws is safe and avoids JSI churn.
  const paint = Skia.Paint()
  paint.setAntiAlias(true)
  const resetPaint = () => {
    paint.setAlphaf(1)
    paint.setShader(null)
    paint.setPathEffect(null)
    paint.setStyle(PaintStyle.Fill)
    paint.setStrokeWidth(1)
    paint.setColor(baseSk)
  }
  resetPaint()

  // Two composable layers: node highlight (selected ?? hovered) in full ink, and
  // a selection-only ring/date filter that only shifts alpha.
  const focusSet = focusId ? (adjacency.get(focusId) ?? new Set<string>()) : null
  const ringIdx = selectedRing
  const ring = ringIdx != null ? (rings[ringIdx] ?? null) : null
  // A selected ring owns the band it caps: previous ring → this ring. Ring 0 is
  // visual-only/unlabeled, so the first selectable date naturally owns shell 0→1.
  const ringLo = ring && ringIdx != null ? (rings[ringIdx - 1]?.ratio ?? 0) - 1e-3 : 0
  const ringHi = ring ? ring.ratio + 1e-3 : 1

  // Tilted world transform for the disk structure.
  canvas.save()
  canvas.translate(vp.x, vp.y)
  canvas.scale(vp.k, vp.k * TILT)

  // The "lit" date = hovered (preview) or selected (locked) — drives the band
  // flatten only; the ring outline reacts to selection.
  const litRingIdx = hoverRing ?? ringIdx

  // A ring is "laid" one band AHEAD of the playhead — it appears the moment the
  // scrubber enters the band beneath it (its inner neighbor's date).
  const ringSeen = (i: number) => {
    const threshold = rings[i - 1]?.ratio ?? 0

    return i === 0 || (threshold <= 0 ? reveal > 1e-3 : reveal + 1e-3 >= threshold)
  }

  // Per-ring "grow out" progress (advanced once per frame, reused by bands /
  // outlines / labels).
  const ringAppear = rings.map((rg, i) =>
    ease(fadeAlpha(fades.appear, `ring:${i}`, ringSeen(i) ? 1 : 0, false, RING_BIRTH))
  )

  // Direction-based origin (the sign of the reveal): a ring growing IN expands
  // outward from its inner neighbour — never from the dead centre — while a ring
  // fading OUT collapses all the way to the core.
  const ringDrawR = rings.map((rg, i) => {
    const startR = ringSeen(i) ? (rings[i - 1]?.r ?? rg.r) : RING_INNER

    return startR + (rg.r - startR) * (ringAppear[i] ?? 1)
  })

  // Opacity envelope that stays near-full through most of the grow/shrink and
  // only fades in the final stretch.
  const ringVis = ringAppear.map(a => clamp(a / 0.55, 0, 1))

  // Inter-ring bands: a theme-tinted wash sliver at the outer edge; the lit
  // date's band flattens to an even wash.
  if (bandAlpha > 0 || litRingIdx != null) {
    for (let i = 0; i < rings.length - 1; i += 1) {
      const lit = litRingIdx != null && i + 1 === litRingIdx

      if (!lit && bandAlpha <= 0) {
        continue
      }

      // The band tracks its outer ring's grow-in.
      if ((ringAppear[i + 1] ?? 1) <= 0.01) {
        continue
      }

      const inner = ringDrawR[i] ?? 0
      const outer = ringDrawR[i + 1] ?? 0

      if (outer <= inner) {
        continue
      }

      const bandPath = annulusPath(inner, outer)
      resetPaint()

      if (lit) {
        paint.setColor(skColor(bandInk, LIT_BAND_ALPHA))
      } else {
        const colors = darkTheme
          ? [skColor(bandInk, 0), skColor(bandInk, 0), skColor(bandInk, bandAlpha)]
          : [skColor(bandInk, bandAlpha), skColor(bandInk, 0), skColor(bandInk, 0)]
        const pos = darkTheme
          ? [0, clamp(1 - lightSize, 0.01, 0.99), 1]
          : [0, clamp(lightSize, 0.01, 0.99), 1]
        paint.setColor(baseSk)
        paint.setShader(Skia.Shader.MakeRadialGradient(Skia.Point(0, 0), outer, colors, pos, TileMode.Clamp))
      }

      canvas.drawPath(bandPath, paint)
    }
  }

  // Ring outline: brightens only on selection — the selected ring + its inner
  // neighbor (the two bounding the lit band).
  const ringWidth = c.ringWidth / vp.k
  rings.forEach((rg, i) => {
    const emphasized = ringIdx != null && (i === ringIdx || i === ringIdx - 1)
    // Reveal in/out rides the smooth (slow) ringAppear envelope; the alpha bucket
    // only carries the snappy selection emphasis.
    const emphasisAlpha = emphasized ? clamp(LIT_BAND_ALPHA * 2, 0, 1) : ringAlpha
    // The core ring (i 0) fades in from reveal 0 so the scramble orb starts
    // un-enclosed (no outline boxing it in) and the shell appears as it plays.
    const coreFade = i === 0 ? clamp(reveal / 0.08, 0, 1) : 1
    const ringAlphaNow = fadeAlpha(fades.rings, String(i), emphasisAlpha, emphasized) * (ringVis[i] ?? 1) * coreFade

    if (ringAlphaNow < 0.004) {
      return
    }

    resetPaint()
    paint.setStyle(PaintStyle.Stroke)
    paint.setStrokeWidth(ringWidth)
    paint.setColor(skColor(base, ringAlphaNow))
    if (c.ringDashed) {
      paint.setPathEffect(Skia.PathEffect.MakeDash([c.ringDash / vp.k, c.ringDash / vp.k], 0))
    }

    canvas.drawPath(Skia.Path.Circle(0, 0, ringDrawR[i] ?? rg.r), paint)
  })

  canvas.restore()
  resetPaint()

  // Track which rings have at least one revealed node so a ring's date only
  // shows once it has content.
  const revealedRings = new Set<number>()
  for (const n of nodes) {
    const landLaid = (ringAppear[n.outerRingIndex] ?? 1) >= 0.5
    if (seen(n.rec) && landLaid) revealedRings.add(n.outerRingIndex)
  }

  // Screen space for the jump routes and glyphs (crisp, easy to trim).
  // Jump routes — a focused node's links stop at its selection ring.
  const focusNode = focusId ? (byId.get(focusId) ?? null) : null
  const focusRingR = focusNode ? nodeRadius(focusNode) * nodeK + 4 : 0

  for (const link of links) {
    const s = typeof link.source === 'object' ? link.source : byId.get(String(link.source))
    const t = typeof link.target === 'object' ? link.target : byId.get(String(link.target))

    if (!s || !t) {
      continue
    }

    // A jump route only exists once both of its endpoints have ignited.
    const revealed = seen(s.rec) && seen(t.rec)

    const lit =
      revealed &&
      !!focusId &&
      (s.id === focusId || t.id === focusId || (!!focusSet && focusSet.has(s.id) && focusSet.has(t.id)))

    let x1 = projX(s.x)
    let y1 = projY(s.y)
    let x2 = projX(t.x)
    let y2 = projY(t.y)

    if (s.id === focusId) {
      const d = Math.hypot(x2 - x1, y2 - y1) || 1
      x1 += ((x2 - x1) / d) * focusRingR
      y1 += ((y2 - y1) / d) * focusRingR
    }

    if (t.id === focusId) {
      const d = Math.hypot(x1 - x2, y1 - y2) || 1
      x2 += ((x1 - x2) / d) * focusRingR
      y2 += ((y1 - y2) / d) * focusRingR
    }

    const key = `${s.id}->${t.id}`
    const ambient = recencyInk(erec((s.rec + t.rec) / 2)) * c.lineAlpha

    // Hovering a line fades it in a bit (×2, capped — never full white).
    const targetAlpha = !revealed
      ? 0
      : lit
        ? 1
        : key === hoverLink
          ? clamp(ambient * 2, 0, 0.7)
          : focusId || ring
            ? 0.025
            : ambient

    const linkAlpha = fadeAlpha(fades.links, key, targetAlpha, lit)

    if (linkAlpha < 0.004) {
      continue
    }

    resetPaint()
    paint.setStyle(PaintStyle.Stroke)
    paint.setColor(skColor(base, linkAlpha))
    paint.setStrokeWidth(lit ? 1.5 : c.lineWidth)
    if (lit || !c.lineDashed) {
      // solid
    } else {
      paint.setPathEffect(Skia.PathEffect.MakeDash([c.lineDash, c.lineDash], 0))
    }
    canvas.drawLine(x1, y1, x2, y2, paint)
  }

  // Ring date labels (top of each ellipse) — hoverable to focus the ring. Many
  // adaptive rings can crowd the top, so labels thin out: skip any that would
  // land within LABEL_GAP of the last one drawn (the gridline still shows).
  const LABEL_GAP = 15
  let lastLabelY = Number.POSITIVE_INFINITY
  // A ring's date only shows once it actually has a revealed node — no floating
  // date over a blank disk (t=0) or a lone empty ring.
  rings.forEach((rg, i) => {
    if (!rg.label || !revealedRings.has(i)) {
      return
    }

    const sx = projX(0)
    // Track the growing radius so the date rides the ring as it expands out.
    const sy = projY(-(ringDrawR[i] ?? rg.r))

    if (sy < 8 || sy > h - 8 || lastLabelY - sy < LABEL_GAP) {
      return
    }

    lastLabelY = sy
    const tw = measureText(rg.label, { size: 10 })
    const boxW = tw + 6
    const isThis = ringIdx === i || hoverRing === i
    const faded = (focusId != null || ringIdx != null) && !isThis
    // The date rides the same smooth ringAppear envelope, so it recedes as
    // gently as it appears; the bucket carries only the snappy focus/selection dim.
    const emphasisAlpha = faded ? 0.33 : 1
    const labelAlpha = fadeAlpha(fades.labels, String(i), emphasisAlpha, isThis) * (ringVis[i] ?? 1)

    if (labelAlpha < 0.01) {
      return
    }

    resetPaint()
    paint.setColor(skColor(bg, labelAlpha))
    canvas.drawRect(
      Skia.XYWHRect(sx - boxW / 2, sy - RING_LABEL_BOX.above, boxW, RING_LABEL_BOX.above + RING_LABEL_BOX.below),
      paint
    )
    drawText(canvas, rg.label, sx, sy + 3, {
      size: 10,
      color: skColor(base, (isThis ? 1 : 0.2) * labelAlpha),
      align: 'center',
    })
    // Hidden labels (mid fade-out / not yet reached) drop out of hit-testing.
    ringLabelRects.push({ h: 18, i, w: boxW + 6, x: sx - boxW / 2 - 3, y: sy - 10 })
  })

  // Nodes: the node layer paints pure ink (focused node + neighbors); the date
  // filter is alpha-only, so the two states compose. Track which rings have at
  // least one revealed node so a ring's date only shows once it has content.
  for (const n of nodes) {
    // The land comes first: a node waits for the ring that CAPS its region (its
    // outer date gridline) to grow in before it ignites.
    const landLaid = (ringAppear[n.outerRingIndex] ?? 1) >= 0.5
    const revealed = seen(n.rec) && landLaid

    const isFocus = revealed && n.id === focusId
    const isNeighbor = revealed && !!focusSet && focusSet.has(n.id)
    const inRing = !!ring && n.rec >= ringLo && n.rec < ringHi
    const nodeHigh = isFocus || isNeighbor
    const er = erec(n.rec)
    const ageScale = nodeHigh || inRing ? 1 : 0.34 + Math.min(1, er / 0.4) * 0.66
    // Stable screen-space radius: use the graph's resting fit zoom, not the
    // current playback camera zoom.
    const r = nodeRadius(n) * nodeK * ageScale

    const baseAlpha = nodeHigh ? 1 : ring ? (inRing ? (focusId ? 0.55 : 1) : 0.16) : focusId ? 0.16 : recencyInk(er)
    const alpha = fadeAlpha(fades.nodes, n.id, revealed ? baseAlpha : 0, nodeHigh || inRing)

    // Birth fade + warp rise are coupled (slow rates) so a star grows in instead
    // of flashing. Focus snaps (no drift).
    const rawBorn = fadeAlpha(fades.appear, n.id, revealed ? 1 : 0, nodeHigh || inRing, NODE_BIRTH)
    const born = ease(rawBorn)
    const vis = alpha * born

    if (vis < 0.004) {
      continue
    }

    // Warp-in: streak outward from WARP_FROM·radius and decelerate hard onto the
    // ring (origin = disk core).
    const posScale = WARP_FROM + (1 - WARP_FROM) * warpIn(rawBorn)
    const sx = projX(n.x * posScale)
    const sy = projY(n.y * posScale)

    const nodeInk = nodeHigh ? base : n.kind === 'memory' ? memoryInk : skillInk
    const shape = NODE_SHAPE[n.kind]

    resetPaint()
    if (shape === 'circle') {
      // Highlighted orbs pop full bright; others darken so the sheen reads.
      const bodyDarken = nodeHigh ? 0 : ORB_DARKEN
      const mx = Math.max(nodeInk.r, nodeInk.g, nodeInk.b)
      const mn = Math.min(nodeInk.r, nodeInk.g, nodeInk.b)
      const sat = mx ? (mx - mn) / mx : 0
      const whiteness = clamp((luminance(nodeInk.r, nodeInk.g, nodeInk.b) - 0.7) / 0.3, 0, 1) * (1 - sat)
      const eff = sheen + (WHITEISH_SHEEN - sheen) * whiteness
      const hi = mixRgb(nodeInk, WHITE, 0.7 * eff)
      const body = darken(nodeInk, bodyDarken * (1 - whiteness))
      const shader = Skia.Shader.MakeTwoPointConicalGradient(
        Skia.Point(sx - r * 0.35, sy - r * 0.4), r * 0.05,
        Skia.Point(sx, sy), r * 1.15,
        [skColor(hi, 1), skColor(body, 1), skColor(body, 0.85)],
        [0, 0.5, 1], TileMode.Clamp
      )
      paint.setColor(baseSk)
      paint.setShader(shader)
      paint.setAlphaf(vis)
      canvas.drawCircle(sx, sy, r, paint)
    } else {
      paint.setColor(skColor(nodeInk, 1))
      paint.setAlphaf(vis)
      canvas.drawPath(polygonPath(shape, sx, sy, r), paint)
    }

    if (isFocus) {
      resetPaint()
      paint.setStyle(PaintStyle.Stroke)
      paint.setStrokeWidth(1.4)
      paint.setColor(skColor(nodeInk, 1))
      canvas.drawPath(polygonPath(shape, sx, sy, r + 4), paint)
    }

    // Record the exact drawn position/radius only while the node is visible, so
    // tap/long-press cannot pick reveal-hidden or not-yet-born nodes.
    nodeHits.push({ id: n.id, kind: n.kind, label: n.label, radius: r, x: sx, y: sy })
  }

  resetPaint()

  // Tooltip on focus — measured first so its rect joins the avoidance set and
  // neighbor labels route around it.
  const tipNode = focusId ? byId.get(focusId) : null
  const tip = tipNode && seen(tipNode.rec) ? tipNode : null
  let tipRect: null | Rect = null

  if (tip) {
    const PADX = 6
    const PADY = 4
    const BADGE_H = 14
    const ROW_GAP = 3
    const LINE_H = 16
    const ITEM_GAP = 8
    const FOOTER_H = 13
    // The date (index 0) stays sans; the rest of the tags are monospace.
    const badgeW = metaBadges(tip).map((b, i) => measureText(b, { size: 9, mono: i !== 0 }))
    const badges = metaBadges(tip)
    const use = countLabel(tip)
    const titleText = tip.kind === 'memory' ? memById.get(tip.id)?.body.split('\n')[0]?.trim() || tip.label : tip.label

    const rowW = badgeW.reduce((a, b) => a + b, 0) + ITEM_GAP * Math.max(0, badges.length - 1)
    const useW = use ? measureText(use, { size: 9, mono: true }) : 0
    const metaW = rowW + (use ? ITEM_GAP + useW : 0)

    const footerText = nodeFooter(tip)
    const footerW = footerText ? measureText(footerText, { size: 9 }) : 0

    const measureTitle = (text: string) => measureText(text, { size: 11, weight: '600' })
    const maxTitleW = tooltipTitleMaxWidth(w, PADX)
    let titleLines = wrapText(measureTitle, titleText, maxTitleW)
    // Cap the box to the canvas height (minus margins): an extreme title wraps
    // no further than fits and gets an ellipsis on its last line.
    const titleSpaceH = h - TOOLTIP_MARGIN_Y * 2 - BADGE_H - ROW_GAP - PADY * 2 - (footerText ? ROW_GAP + FOOTER_H : 0)
    const maxLines = Math.max(1, Math.floor(titleSpaceH / LINE_H))
    if (titleLines.length > maxLines) {
      const last = titleLines[maxLines - 1] ?? ''
      titleLines = [
        ...titleLines.slice(0, maxLines - 1),
        ellipsize(measureTitle, `${last}…`, maxTitleW),
      ]
    }
    const titleW = Math.min(maxTitleW, Math.max(0, ...titleLines.map((l) => measureTitle(l))))
    const titleBgW = titleW + PADX * 2
    const titleBgH = titleLines.length * LINE_H + PADY * 2

    const totalW = Math.max(metaW, footerW, titleBgW)
    const totalH = BADGE_H + ROW_GAP + titleBgH + (footerText ? ROW_GAP + FOOTER_H : 0)
    const { x: bx, y: by } = clampTooltipPosition(
      projX(tip.x), projY(tip.y) - (nodeRadius(tip) * nodeK + 8), totalW, totalH, w, h
    )
    tipRect = { h: totalH, w: totalW, x: bx, y: by }

    const badgeMidY = by + BADGE_H / 2

    // Metadata row, flush at the left edge.
    let cx = bx
    badges.forEach((label, i) => {
      drawText(canvas, label, cx, badgeMidY, {
        size: 9,
        mono: i !== 0,
        color: skColor(base, 0.7),
        baseline: 'middle',
      })
      cx += badgeW[i]! + ITEM_GAP
    })

    if (use) {
      drawText(canvas, use, cx, badgeMidY, {
        size: 9,
        mono: true,
        color: skColor(base, 0.5),
        baseline: 'middle',
      })
    }

    // Title: inverted (fg/bg flipped) so the focused tooltip pops.
    const ty = by + BADGE_H + ROW_GAP
    resetPaint()
    paint.setColor(skColor(base, 1))
    canvas.drawRect(Skia.XYWHRect(bx, ty, titleBgW, titleBgH), paint)
    titleLines.forEach((line, i) => {
      drawText(canvas, line, bx + PADX, ty + PADY + LINE_H * i + LINE_H / 2, {
        size: 11,
        weight: '600',
        color: inkInvSk,
        baseline: 'middle',
      })
    })

    if (footerText) {
      drawText(canvas, footerText, bx, ty + titleBgH + ROW_GAP + FOOTER_H / 2, {
        size: 9,
        color: skColor(base, 0.45),
        baseline: 'middle',
      })
    }
  }

  // Neighbor constellation labels — greedy placement that clamps to the overlay
  // and dodges placed labels (date labels + tooltip) so nothing overlaps/clips.
  const LBL_M = 6
  const LBL_H = 15
  const placed: Rect[] = ringLabelRects.map(r => ({ h: r.h, w: r.w, x: r.x, y: r.y }))

  if (tipRect) {
    placed.push(tipRect)
  }

  for (const id of focusSet ?? []) {
    if (id === hoverId) {
      continue
    }

    const n = byId.get(id)

    if (!n || !seen(n.rec)) {
      continue
    }

    const measureLabel = (text: string) => measureText(text, { size: 11 })
    const label = ellipsize(measureLabel, n.label, Math.min(180, w * 0.32))
    const bw = measureLabel(label) + 8
    const x = clamp(projX(n.x) - bw / 2, LBL_M, Math.max(LBL_M, w - bw - LBL_M))
    const top = projY(n.y) - (nodeRadius(n) * nodeK + 7) - LBL_H + 4
    const clampY = (v: number) => clamp(v, LBL_M, Math.max(LBL_M, h - LBL_H - LBL_M))
    const step = LBL_H + 3
    let y: null | number = null

    // Prefer above the node, then fan outward; skip if nothing stays clear (a
    // label on the tooltip reads worse than no label).
    for (let k = 0; k <= 7 && y == null; k += 1) {
      for (const dy of k === 0 ? [0] : [-k * step, k * step]) {
        const cand = { h: LBL_H, w: bw, x, y: clampY(top + dy) }

        if (!placed.some(p => rectsOverlap(cand, p))) {
          y = cand.y

          break
        }
      }
    }

    if (y == null) {
      continue
    }

    placed.push({ h: LBL_H, w: bw, x, y })
    resetPaint()
    paint.setColor(chipSk)
    canvas.drawRect(Skia.XYWHRect(x, y, bw, LBL_H), paint)
    drawText(canvas, label, x + bw / 2, y + 11, {
      size: 11,
      color: skColor(base, 0.85),
      align: 'center',
    })
  }

  resetPaint()

  return { animating, nodeHits, ringLabelRects }
}

const scrambleCharCache = new Map<string, string[]>()

// The empty-core scramble: a tilted, Matrix-style decoding-glyph field laid on
// the disk plane (rows squashed by TILT, clipped to the core ellipse) so the
// empty center reads as "computing", not missing. PURELY decorative — the glyphs
// are a seeded PRNG field, never derived from nodes/memories. `timeMs` drives
// the drift/glow (pass a fixed value when idle so the map doesn't animate).
export function drawScramble({
  canvas,
  palette,
  rings,
  timeMs,
  vp,
}: {
  canvas: SkCanvas
  palette: Palette
  rings: Ring[]
  timeMs: number
  vp: Viewport
}): void {
  const { bg, darkTheme, primary } = palette
  const projX = (wx: number) => wx * vp.k + vp.x
  const projY = (wy: number) => wy * vp.k * TILT + vp.y

  const coreX = projX(0)
  const coreY = projY(0)
  // Scale with the world (like the rings), capped so the field + its wash stay
  // clear of the innermost date label on every viewport (see scrambleGeometry).
  const { cell, rx: coreRx, washR } = scrambleGeometry(rings, vp)

  if (coreRx <= 0) {
    return
  }

  const paint = Skia.Paint()
  paint.setAntiAlias(true)

  // Backdrop wash: a background-colour radial dimming the core ellipse, so on a
  // busy map the nodes/links crowding through the centre recede behind the orb.
  canvas.save()
  canvas.translate(coreX, coreY)
  canvas.scale(1, TILT)
  const washColors = [
    skColor(bg, darkTheme ? 0.9 : 0.93),
    skColor(bg, darkTheme ? 0.84 : 0.88),
    skColor(bg, 0),
  ]
  paint.setColor(skColor(bg, 1))
  paint.setShader(Skia.Shader.MakeRadialGradient(Skia.Point(0, 0), washR, washColors, [0, 0.62, 1], TileMode.Clamp))
  canvas.drawCircle(0, 0, washR, paint)
  canvas.restore()

  // Target ~SCRAMBLE.radius cells to the rim (camera-scaled glyphs), but clamp
  // the glyph SIZE so a big/zoomed-in core scales the font DOWN — packing in
  // more, smaller glyphs rather than a few giant ones — and stays legible.
  const coreRy = coreRx * TILT
  const half = Math.max(3, Math.round(coreRx / cell))
  const now = timeMs
  const t = now / 1000 // seconds, for the travelling-glow highlight

  ensureScrambleTypeface()
  const font = getScrambleFont(cell)
  const metrics = font.getMetrics()
  const baselineOffset = -(metrics.ascent + metrics.descent) / 2
  const cellKey = Math.round(cell * 10)
  const cacheKey = `${cellKey}|${scrambleTypefaceEpoch()}`
  let chars = scrambleCharCache.get(cacheKey)
  if (!chars) {
    chars = renderableChars(font, SCRAMBLE_CHARS)
    scrambleCharCache.set(cacheKey, chars)
  }
  if (!chars.length) {
    return
  }

  paint.setShader(null)
  paint.setStyle(PaintStyle.Fill)

  for (let r = -half; r <= half; r += 1) {
    // Per-row flow: half the rows drift left, half right, each at its own speed.
    const rowSeed = (r * 19349663) >>> 0 || 1
    const dir = rowSeed & 1 ? 1 : -1
    const speed = 8 + (rowSeed % 16) // px/sec
    const scroll = (now / 1000) * speed * dir
    const ny = (r * cell) / coreRy
    // Latitude dimming: rows away from the equator fade, selling the sphere read.
    const rowDim = 1 - 0.5 * Math.min(1, Math.abs(ny))
    const kMin = Math.floor((-coreRx - scroll) / cell) - 1
    const kMax = Math.ceil((coreRx - scroll) / cell) + 1

    for (let k = kMin; k <= kMax; k += 1) {
      const sx = k * cell + scroll // screen-space x relative to the core center
      const nx = sx / coreRx
      const d2 = nx * nx + ny * ny

      if (d2 > 1) {
        continue
      }

      const seed = (rowSeed ^ ((k >>> 0) * 73856093)) >>> 0
      const ch = chars[seed % chars.length] ?? '0'
      // Mostly flat brightness, fading only near the rim (reduced gradient).
      const edge = clamp((1 - Math.sqrt(d2)) / 0.4, 0, 1)
      const flick = 0.7 + 0.3 * (((seed >>> 5) % 100) / 100)
      // Travelling glow: two crossing sine waves (drifting in time) light a
      // lattice of bright spots that ripple ACROSS the orb.
      const phase = (seed & 7) * 0.35
      const glow = Math.sin(nx * 4.5 + t * 1.3 + phase) * Math.sin(ny * 4.5 - t * 0.9 + phase)
      const pop = 1 + clamp((glow - 0.25) / 0.75, 0, 1) * 2.6
      const a = clamp((darkTheme ? 0.22 : 0.3) * edge * flick * rowDim * pop, 0, 0.9)

      if (a < 0.02) {
        continue
      }

      const wKey = `${cacheKey}|${ch}`
      let gw = glyphWidthCache.get(wKey)
      if (gw === undefined) {
        try {
          gw = font.measureText(ch).width
        } catch {
          gw = cell
        }
        if (glyphWidthCache.size > 2000) glyphWidthCache.clear()
        glyphWidthCache.set(wKey, gw)
      }

      paint.setColor(skColor(primary, a))
      canvas.drawText(ch, coreX + sx - gw / 2, coreY + r * cell + baselineOffset, paint, font)
    }
  }
}

/** Record one full frame (scene + scramble, composited in the desktop order) into a picture. */
export function renderStarMapPicture(params: {
  scene: Omit<Scene, 'canvas'>
  scrambleTimeMs: number
  focused: boolean
}): { picture: SkPicture; animating: boolean; nodeHits: NodeHit[]; ringLabelRects: RingLabelRect[] } {
  const { scene, scrambleTimeMs, focused } = params
  const { w, h } = scene.size
  const recorder = Skia.PictureRecorder()
  const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, w, h))

  // Clear once before both layers so the scramble drawn first in the focused
  // branch stays visible in the background (desktop compositing order).
  canvas.clear(TRANSPARENT)

  let result: DrawResult
  if (focused) {
    // Focused: sphere first, scene on top — so the active node's tooltip + lit
    // lines lift ABOVE the sphere instead of being covered by it.
    drawScramble({ canvas, palette: scene.palette, rings: scene.rings, timeMs: scrambleTimeMs, vp: scene.vp })
    result = drawScene({ ...scene, canvas })
  } else {
    // Idle: scene first, sphere on top — its backdrop wash dims the busy centre.
    result = drawScene({ ...scene, canvas })
    drawScramble({ canvas, palette: scene.palette, rings: scene.rings, timeMs: scrambleTimeMs, vp: scene.vp })
  }

  const picture = recorder.finishRecordingAsPicture()
  return {
    animating: result.animating,
    nodeHits: result.nodeHits,
    picture,
    ringLabelRects: result.ringLabelRects,
  }
}
