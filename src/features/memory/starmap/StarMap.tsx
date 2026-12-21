// Ported from hermes-agent/apps/desktop/src/app/starmap/star-map.tsx
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// RN / Skia adaptation:
// - canvas 2D + requestAnimationFrame loop → Skia PictureRecorder recorded into
//   a <Picture>; the static scene (rings, bands, links, nodes, labels, tooltip,
//   scramble) is rebuilt only when something changes and the loop stops at rest.
// - mouse hover/click → tap selection; right-click menu → long-press (parent
//   opens the BottomSheet); wheel/trackpad zoom → pinch (focal-point zoom with
//   the same ZOOM_MIN/MAX); drag → pan; double-click reset → double-tap empty
//   space; Space playback toggle → the Timeline play/pause button.
// - The centre scramble freezes at time 0 while idle and animates during
//   playback (the desktop runs it continuously; mobile idles to save battery).
// - Japanese labels use the Paragraph API (see skia-text.ts). A minimum
//   billboard node scale keeps stars visible/tappable on a phone-width canvas.
import type { Simulation } from 'd3-force'
import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { AppState, Text, View } from 'react-native'
import { Canvas, Picture, type SkPicture } from '@shopify/react-native-skia'
import { useFocusEffect } from '@react-navigation/native'
import {
  GestureDetector, useExclusiveGestures, useLongPressGesture, usePanGesture, usePinchGesture,
  useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler'

import { fontStyle, TABULAR_NUMS, useTheme } from '../../../theme'
import { computePalette, rgba } from './color'
import { PAGE_PADDING, RING_OUTER } from './constants'
import { clamp, fitPhoneViewport } from './geometry'
import { buildAdjacency, memoryCardsById } from './graph'
import {
  cineEase, invCineEase, pickNodeHitAt, pickRingLabelAt, revealLabel, SWEEP_MS, targetRevealRadius,
  zoomViewportAt,
} from './interaction'
import { renderStarMapPicture } from './render'
import { ensureScrambleTypeface } from './skia-text'
import { createRevealSignal, type RevealSignal } from './reveal-signal'
import { encodeShareCode } from './share-code'
import { ShareControls } from './ShareControls'
import { buildSimulation } from './simulation'
import { buildTimeAxis, type TimeAxis } from './time-axis'
import { Timeline } from './Timeline'
import type {
  FadeBuckets, MemoryCard, NodeHit, Palette, Ring, RingLabelRect, SimLink, SimNode, StarmapGraph, Viewport,
} from './types'

// Mobile minimum billboard scale: fitScale at phone width is ~0.3, which would
// draw memory diamonds ~1px wide. 0.7 matches the desktop's typical 0.8–1.0.
const NODE_SCALE_FLOOR = 0.7
const NODE_HIT_EXTRA = 14
const DOUBLE_TAP_MS = 300

interface PictureHandle {
  setPicture: (picture: SkPicture | null) => void
}

const PictureView = React.forwardRef<PictureHandle, { width: number; height: number }>(function PictureView(
  { width, height },
  ref,
) {
  const [picture, setPicture] = useState<SkPicture | null>(null)
  useImperativeHandle(ref, () => ({ setPicture }), [])
  // Release the recorded native picture when a new frame replaces it or the
  // view unmounts (keeps only the current frame alive).
  useEffect(() => {
    if (!picture) return
    return () => picture.dispose()
  }, [picture])
  return (
    <Canvas style={{ width, height }}>
      {picture ? <Picture picture={picture} /> : null}
    </Canvas>
  )
})

function RevealText({ axis, revealSignal }: { axis: TimeAxis; revealSignal: RevealSignal }) {
  const { theme } = useTheme()
  const [reveal, setReveal] = useState(() => revealSignal.get())
  useEffect(() => revealSignal.subscribe(setReveal), [revealSignal])
  return (
    <Text style={{
      ...fontStyle('400'), ...TABULAR_NUMS, fontSize: 10, lineHeight: 14, color: theme.fg2, opacity: 0.85,
    }}>{revealLabel(axis, reveal)}</Text>
  )
}

export interface StarMapNodeTarget {
  id: string
  kind: 'memory' | 'skill'
  label: string
}

export interface StarMapProps {
  graph: StarmapGraph
  width: number
  height: number
  selectedId: string | null
  imported?: boolean
  // Horizontal inset for the overlay controls so they line up with the page list.
  overlayInset?: number
  onSelect: (id: string | null) => void
  onOpenMemory: (id: string) => void
  onLongPressNode: (node: StarMapNodeTarget) => void
  onImport: (graph: StarmapGraph) => void
}

export function StarMap({
  graph,
  width,
  height,
  selectedId,
  imported = false,
  overlayInset = PAGE_PADDING,
  onSelect,
  onOpenMemory,
  onLongPressNode,
  onImport,
}: StarMapProps) {
  const { theme } = useTheme()

  const simRef = useRef<null | Simulation<SimNode, SimLink>>(null)
  const nodesRef = useRef<SimNode[]>([])
  const linksRef = useRef<SimLink[]>([])
  const byIdRef = useRef(new Map<string, SimNode>())
  const adjacencyRef = useRef(new Map<string, Set<string>>())
  const memByIdRef = useRef(new Map<string, MemoryCard>())
  const ringsRef = useRef<Ring[]>([])
  const ringLabelRectsRef = useRef<RingLabelRect[]>([])
  const nodeHitsRef = useRef<NodeHit[]>([])
  const fadeRef = useRef<FadeBuckets>({
    appear: new Map(),
    labels: new Map(),
    links: new Map(),
    nodes: new Map(),
    rings: new Map(),
  })
  const paletteRef = useRef<Palette | null>(null)
  const viewportRef = useRef<Viewport>({ k: 1, x: 0, y: 0 })
  const selectedRingRef = useRef<null | number>(null)
  const selectedIdRef = useRef<null | string>(selectedId)
  const importedRef = useRef(imported)
  const playingRef = useRef(false)
  const sizeRef = useRef({ h: height, w: width })
  const dirtyRef = useRef(true)
  const snapMotionRef = useRef(false)
  const revealRef = useRef(1)
  const camRadiusRef = useRef(RING_OUTER)
  const pictureRef = useRef<PictureHandle | null>(null)
  const invalidateRef = useRef<() => void>(() => {})
  const pauseRef = useRef<(paused: boolean) => void>(() => {})
  const simResumeRef = useRef(false)
  const visibleRef = useRef(true)
  const lastTapRef = useRef({ hit: false, t: 0 })
  const pinchActiveRef = useRef(false)
  const panStartRef = useRef<Viewport | null>(null)

  const onSelectRef = useRef(onSelect)
  const onOpenMemoryRef = useRef(onOpenMemory)
  const onLongPressRef = useRef(onLongPressNode)
  onSelectRef.current = onSelect
  onOpenMemoryRef.current = onOpenMemory
  onLongPressRef.current = onLongPressNode
  selectedIdRef.current = selectedId
  importedRef.current = imported
  sizeRef.current = { h: height, w: width }

  const palette = useMemo(
    () => computePalette({ background: theme.bg, foreground: theme.fg, primary: theme.blue }, theme.dark),
    [theme.bg, theme.fg, theme.blue, theme.dark],
  )
  paletteRef.current = palette
  const memoryColor = rgba(palette.memoryInk, 0.9)
  const skillColor = rgba(palette.skillInk, 1)

  const revealSignal = useMemo(() => createRevealSignal(1), [])
  const timeAxis = useMemo(() => buildTimeAxis(graph, 72), [graph])
  const shareCode = useMemo(() => encodeShareCode(graph), [graph])
  const [playing, setPlaying] = useState(false)
  playingRef.current = playing
  const [visible, setVisible] = useState(true)
  const [ringStops, setRingStops] = useState<number[]>([])

  const resetFades = useCallback(() => {
    for (const bucket of Object.values(fadeRef.current)) {
      bucket.clear()
    }
  }, [])

  const setRevealValue = useCallback((value: number) => {
    const next = clamp(value, 0, 1)
    revealRef.current = next
    revealSignal.set(next)
    dirtyRef.current = true
    invalidateRef.current()
  }, [revealSignal])

  const fitForReveal = useCallback((rev: number) => {
    const radius = targetRevealRadius(ringsRef.current, rev, RING_OUTER)
    camRadiusRef.current = radius
    const { h, w } = sizeRef.current
    if (w > 0 && h > 0) viewportRef.current = fitPhoneViewport(w, h, radius)
  }, [])

  const applyFit = useCallback((radius: number) => {
    const { h, w } = sizeRef.current
    if (w > 0 && h > 0) viewportRef.current = fitPhoneViewport(w, h, radius)
  }, [])

  // ── Render loop: idle at rest, repaints only when dirty/animating ──────────
  useEffect(() => {
    let raf = 0
    const ANIM_MS = 1000 / 30
    let lastPaintTs = 0
    let force = true
    let paused = false

    const schedule = () => {
      if (paused || raf) return
      raf = requestAnimationFrame(frame)
    }

    const paint = (ts: number) => {
      const { w, h } = sizeRef.current
      const activePalette = paletteRef.current
      if (w <= 0 || h <= 0 || !activePalette) return
      const focused = !!selectedIdRef.current
      const result = renderStarMapPicture({
        scene: {
          adjacency: adjacencyRef.current,
          byId: byIdRef.current,
          fades: fadeRef.current,
          focusId: selectedIdRef.current,
          hoverId: null,
          hoverLink: null,
          hoverRing: null,
          links: linksRef.current,
          memById: memByIdRef.current,
          nodeScaleFloor: NODE_SCALE_FLOOR,
          nodes: nodesRef.current,
          palette: activePalette,
          reveal: revealRef.current,
          rings: ringsRef.current,
          selectedRing: selectedRingRef.current,
          size: { h, w },
          snapMotion: snapMotionRef.current,
          vp: viewportRef.current,
        },
        scrambleTimeMs: playingRef.current ? ts : 0,
        focused,
      })
      // One-shot: a scrub snaps this frame; hover/focus afterward eases as usual.
      snapMotionRef.current = false
      ringLabelRectsRef.current = result.ringLabelRects
      nodeHitsRef.current = result.nodeHits
      pictureRef.current?.setPicture(result.picture)
      // Keep painting while fades are still easing.
      dirtyRef.current = result.animating
    }

    const frame = (ts: number) => {
      raf = 0
      if (!force && ts - lastPaintTs < ANIM_MS) {
        schedule()
        return
      }
      force = false
      lastPaintTs = ts
      dirtyRef.current = false
      paint(ts)
      if (dirtyRef.current) schedule()
    }

    const invalidate = () => {
      dirtyRef.current = true
      force = true
      schedule()
    }
    invalidateRef.current = invalidate

    const setPaused = (next: boolean) => {
      if (next === paused) return
      paused = next
      if (paused) {
        if (raf) {
          cancelAnimationFrame(raf)
          raf = 0
        }
      } else {
        dirtyRef.current = true
        force = true
        schedule()
      }
    }
    pauseRef.current = setPaused

    schedule()
    return () => {
      if (raf) cancelAnimationFrame(raf)
      invalidateRef.current = () => {}
      pauseRef.current = () => {}
    }
  }, [])

  // Pause the loop while the screen/app is out of view (desktop renderer-loop-pause).
  const focusedRef = useRef(true)
  const appActiveRef = useRef(true)
  const syncPause = useCallback(() => {
    const next = focusedRef.current && appActiveRef.current
    visibleRef.current = next
    pauseRef.current(!next)
    setVisible((prev) => (prev === next ? prev : next))
  }, [])
  useFocusEffect(useCallback(() => {
    focusedRef.current = true
    syncPause()
    return () => {
      focusedRef.current = false
      syncPause()
    }
  }, [syncPause]))
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      appActiveRef.current = state === 'active'
      syncPause()
    })
    return () => sub.remove()
  }, [syncPause])

  // Repaint when the palette changes (theme switch).
  useEffect(() => {
    dirtyRef.current = true
    invalidateRef.current()
  }, [palette])

  // Load a kana-capable system face for the scramble field, then repaint once.
  useEffect(() => {
    ensureScrambleTypeface(() => {
      dirtyRef.current = true
      invalidateRef.current()
    })
  }, [])

  // Adjacency + memory-card lookup for the renderer.
  useEffect(() => {
    adjacencyRef.current = buildAdjacency(graph)
    memByIdRef.current = memoryCardsById(graph)
    dirtyRef.current = true
    invalidateRef.current()
  }, [graph])

  // (Re)build the radial simulation whenever the graph or size changes.
  useEffect(() => {
    sizeRef.current = { h: height, w: width }
    if (width <= 0 || height <= 0) return
    const { byId, links, nodes, rings, sim } = buildSimulation(graph, () => {
      dirtyRef.current = true
      invalidateRef.current()
    })
    simRef.current = sim
    nodesRef.current = nodes
    linksRef.current = links
    byIdRef.current = byId
    ringsRef.current = rings
    // Markers fire when a ring spawns: ringSeen(i) flips at rings[i-1].ratio.
    setRingStops(rings.map((rg, i) => (rg.label != null ? (rings[i - 1]?.ratio ?? 0) : -1)).filter((v) => v >= 0))
    resetFades()
    // Fit the actual disk (outermost ring), so a 3-ring map frames like a 12-ring one.
    viewportRef.current = fitPhoneViewport(width, height, rings[rings.length - 1]?.r ?? RING_OUTER)
    dirtyRef.current = true
    invalidateRef.current()

    // Don't let d3-force run while the screen/app is hidden; remember whether
    // it still had cooling work so focus can resume it.
    simResumeRef.current = false
    if (!visibleRef.current) {
      sim.stop()
      simResumeRef.current = sim.alpha() > sim.alphaMin()
    }

    if (selectedIdRef.current && !byId.has(selectedIdRef.current)) {
      selectedIdRef.current = null
      onSelectRef.current(null)
    }

    return () => {
      sim.stop()
      if (simRef.current === sim) {
        simRef.current = null
        simResumeRef.current = false
      }
    }
  }, [graph, height, resetFades, width])

  // Pause/resume d3-force with visibility (it keeps its own d3-timer running
  // until alpha cools, independently of the draw rAF).
  useEffect(() => {
    const sim = simRef.current
    if (!sim) return
    if (!visible) {
      sim.stop()
      simResumeRef.current = sim.alpha() > sim.alphaMin()
    } else if (simResumeRef.current) {
      simResumeRef.current = false
      if (sim.alpha() > sim.alphaMin()) sim.restart()
    }
  }, [visible])

  // A fresh graph resets the scrubber to "fully built" (the idle default).
  useEffect(() => {
    camRadiusRef.current = RING_OUTER
    snapMotionRef.current = false
    revealRef.current = 1
    revealSignal.set(1)
    setPlaying(false)
    selectedRingRef.current = null
    dirtyRef.current = true
    invalidateRef.current()
  }, [graph, revealSignal])

  // Selection changes repaint the highlight.
  useEffect(() => {
    selectedIdRef.current = selectedId
    dirtyRef.current = true
    invalidateRef.current()
  }, [selectedId])

  // Playback: sweep reveal 0 → 1 over SWEEP_MS, then stop (play once). The
  // effect re-runs on visibility so blur cancels its rAF and focus resumes from
  // the current reveal (anchored by invCineEase).
  useEffect(() => {
    if (!playing || !visible) return
    let raf = 0
    let start = 0
    let lastUpdate = 0
    const step = (now: number) => {
      if (!start) {
        // Anchor (in clock-space) so a resume continues from the current reveal.
        start = now - invCineEase(revealRef.current) * SWEEP_MS
      }
      const progress = Math.min(1, (now - start) / SWEEP_MS)
      const done = progress >= 1
      // Cap the picture rebuilds to ~30 fps (the desktop's animation cap).
      if (!done && now - lastUpdate < 1000 / 30) {
        raf = requestAnimationFrame(step)
        return
      }
      lastUpdate = now
      const next = cineEase(progress)

      // Ease the camera toward the leading ring's radius (a step target): it
      // holds while a band fills, then pushes out when the next shell is reached.
      const target = targetRevealRadius(ringsRef.current, next, RING_OUTER)
      camRadiusRef.current += (target - camRadiusRef.current) * 0.1
      applyFit(camRadiusRef.current)
      setRevealValue(next)

      // End once the reveal is complete AND the camera has settled on the final
      // shell, so the last push-out finishes instead of cutting off.
      if (done && Math.abs(target - camRadiusRef.current) < 0.5) {
        camRadiusRef.current = target
        applyFit(target)
        setPlaying(false)
        return
      }

      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [applyFit, playing, setRevealValue, visible])

  const onTogglePlay = useCallback(() => {
    if (playingRef.current) {
      setPlaying(false)
      return
    }
    // Leaving scrub: play eases (cinematic) rather than holding the snapped view.
    snapMotionRef.current = false
    // Replay from the start when parked at the end.
    if (revealRef.current >= 1) {
      resetFades()
      fitForReveal(0)
      setRevealValue(0)
    }
    setPlaying(true)
  }, [fitForReveal, resetFades, setRevealValue])

  const onScrub = useCallback((value: number) => {
    const next = clamp(value, 0, 1)
    setPlaying(false)
    // Scrub is direct manipulation: snap fades + camera to the pointer.
    snapMotionRef.current = true
    fitForReveal(next)
    setRevealValue(next)
  }, [fitForReveal, setRevealValue])

  const resetView = useCallback(() => {
    setPlaying(false)
    const { h, w } = sizeRef.current
    if (w > 0 && h > 0) {
      viewportRef.current = fitPhoneViewport(w, h, ringsRef.current[ringsRef.current.length - 1]?.r ?? RING_OUTER)
    }
    camRadiusRef.current = RING_OUTER
    selectedRingRef.current = null
    onSelectRef.current(null)
    dirtyRef.current = true
    invalidateRef.current()
  }, [])

  // ── Pointer interactions (invert the tilted projection for hit-testing) ─────
  const handleTap = useCallback((x: number, y: number) => {
    if (pinchActiveRef.current) return
    const { h, w } = sizeRef.current
    if (w <= 0 || h <= 0) return
    // Nodes are drawn above the ring date labels, so pick a node first — only
    // among nodes actually painted in the last frame (shared drawn positions).
    const node = pickNodeHitAt(nodeHitsRef.current, x, y, NODE_HIT_EXTRA)
    const ringHit = node == null ? pickRingLabelAt(ringLabelRectsRef.current, x, y) : null
    const now = Date.now()
    const last = lastTapRef.current
    // Double-tap empty space resets the view (desktop double-click reset).
    if (now - last.t < DOUBLE_TAP_MS && !last.hit && !node && ringHit == null) {
      lastTapRef.current = { hit: false, t: 0 }
      resetView()
      return
    }
    lastTapRef.current = { hit: !!node, t: now }

    if (node) {
      if (selectedIdRef.current === node.id) {
        if (node.kind === 'memory' && !importedRef.current) {
          onOpenMemoryRef.current(node.id)
        } else {
          selectedIdRef.current = null
          onSelectRef.current(null)
        }
      } else {
        selectedIdRef.current = node.id
        onSelectRef.current(node.id)
      }
      dirtyRef.current = true
      invalidateRef.current()
    } else if (ringHit != null) {
      selectedRingRef.current = selectedRingRef.current === ringHit ? null : ringHit
      dirtyRef.current = true
      invalidateRef.current()
    } else {
      selectedRingRef.current = null
      selectedIdRef.current = null
      onSelectRef.current(null)
      dirtyRef.current = true
      invalidateRef.current()
    }
  }, [resetView])

  const handleLongPress = useCallback((x: number, y: number) => {
    if (pinchActiveRef.current || importedRef.current) return
    const { h, w } = sizeRef.current
    if (w <= 0 || h <= 0) return
    const node = pickNodeHitAt(nodeHitsRef.current, x, y, NODE_HIT_EXTRA)
    if (!node) return
    selectedIdRef.current = node.id
    onSelectRef.current(node.id)
    dirtyRef.current = true
    invalidateRef.current()
    onLongPressRef.current({ id: node.id, kind: node.kind, label: node.label })
  }, [])

  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 8,
    maxPointers: 1,
    onActivate: () => {
      panStartRef.current = { ...viewportRef.current }
      if (playingRef.current) setPlaying(false)
    },
    onUpdate: (e) => {
      const start = panStartRef.current
      if (!start) return
      viewportRef.current = { k: start.k, x: start.x + e.translationX, y: start.y + e.translationY }
      dirtyRef.current = true
      invalidateRef.current()
    },
    onDeactivate: () => {
      panStartRef.current = null
    },
    onFinalize: () => {
      panStartRef.current = null
    },
  })

  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: () => {
      pinchActiveRef.current = true
      if (playingRef.current) setPlaying(false)
    },
    onUpdate: (e) => {
      const factor = e.scaleChange && Number.isFinite(e.scaleChange) ? e.scaleChange : 1
      if (factor <= 0 || factor === 1) return
      viewportRef.current = zoomViewportAt(viewportRef.current, e.focalX, e.focalY, factor)
      dirtyRef.current = true
      invalidateRef.current()
    },
    onDeactivate: () => {
      pinchActiveRef.current = false
    },
    onFinalize: () => {
      pinchActiveRef.current = false
    },
  })

  const tap = useTapGesture({
    runOnJS: true,
    maxDuration: 450,
    maxDistance: 8,
    onActivate: (e) => {
      if (e.numberOfPointers !== 1) return
      handleTap(e.x, e.y)
    },
  })

  const longPress = useLongPressGesture({
    runOnJS: true,
    minDuration: 500,
    maxDistance: 8,
    onActivate: (e) => {
      if (e.numberOfPointers !== 1) return
      handleLongPress(e.x, e.y)
    },
  })

  const exclusive = useExclusiveGestures(tap, longPress, pan)
  const gesture = useSimultaneousGestures(exclusive, pinch)

  const skillCount = graph.nodes.filter((n) => n.kind === 'skill').length
  const memoryCount = graph.nodes.filter((n) => n.kind === 'memory').length
  const a11yLabel = `星図、スキル ${skillCount} 件、メモリー ${memoryCount} 件${imported ? '、共有コードのマップ（読み取り専用）' : ''}`

  return (
    <View style={{ width, height }}>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={a11yLabel}
          accessibilityHint={imported ? undefined : 'タップで選択、長押しで操作メニュー、ドラッグで移動、ピンチで拡大縮小'}
          style={{ width, height }}
        >
          <PictureView ref={pictureRef} width={width} height={height} />
        </View>
      </GestureDetector>

      {/* Timeline scrubber — centered along the top. The row shifts left by half
          the play button's touch slop so the 34dp disc (not the 44dp hit area)
          sits on the page gutter while the track ends on the right gutter too. */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: 4, paddingHorizontal: overlayInset }}>
        <View style={{ marginLeft: -5 }}>
          <Timeline
            axis={timeAxis}
            memoryColor={memoryColor}
            skillColor={skillColor}
            onScrub={onScrub}
            onTogglePlay={onTogglePlay}
            playing={playing}
            revealSignal={revealSignal}
            ringStops={ringStops}
          />
        </View>
      </View>

      {/* Legend — bottom-left, one entry per line like a conventional key. */}
      <View
        pointerEvents="none"
        style={{ position: 'absolute', left: overlayInset, bottom: 8, gap: 2 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: skillColor }} />
          <Text style={{ ...fontStyle('400'), fontSize: 10, lineHeight: 14, color: theme.fg2 }}>スキル</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 8, height: 8, backgroundColor: memoryColor, transform: [{ rotate: '45deg' }] }} />
          <Text style={{ ...fontStyle('400'), fontSize: 10, lineHeight: 14, color: theme.fg2 }}>メモリー</Text>
        </View>
        <Text style={{ ...fontStyle('400'), fontSize: 9, lineHeight: 13, color: theme.fg2, opacity: 0.65 }}>
          中心 = 古い · 外側 = 新しい
        </Text>
        <RevealText axis={timeAxis} revealSignal={revealSignal} />
      </View>

      {/* Share / import (WoW-talent-style code) — bottom-right. */}
      <View style={{ position: 'absolute', right: overlayInset, bottom: 6 }}>
        <ShareControls shareCode={shareCode} onImport={onImport} />
      </View>
    </View>
  )
}
