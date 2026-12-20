// Ported from hermes-agent/apps/desktop/src/app/starmap/timeline.tsx
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// RN adaptation: the DOM/CSS constellation becomes RN Views with a clipped
// bright layer (width = reveal × track), scrubbing uses gesture-handler raw
// touches, and the CSS twinkle loop is omitted so an idle map stays still.
// Labels are Japanese. The play/pause control is the Space-bar playback
// toggle's mobile counterpart.
import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'

import { AppIcon, Tap } from '../../../components'
import { useTheme } from '../../../theme'
import type { RevealSignal } from './reveal-signal'
import type { TimeAxis } from './time-axis'
import { buildTimelineStars, type TimelineStar } from './timeline-stars'

interface TimelineProps {
  axis: TimeAxis
  // Colour for memory stars — matches the map's memory glyph.
  memoryColor?: string
  skillColor?: string
  onScrub: (reveal: number) => void
  onTogglePlay: () => void
  playing: boolean
  revealSignal: RevealSignal
  // Reveal positions (0–1) where rings spawn — drawn as anchor ticks.
  ringStops?: number[]
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

export const Timeline = memo(function Timeline({
  axis,
  memoryColor = '#8A661B',
  skillColor = '#0184BC',
  onScrub,
  onTogglePlay,
  playing,
  revealSignal,
  ringStops = [],
}: TimelineProps) {
  const { theme } = useTheme()
  const stars = useMemo(() => buildTimelineStars(axis), [axis])
  const [reveal, setReveal] = useState(() => revealSignal.get())
  const [trackW, setTrackW] = useState(0)
  const trackWRef = useRef(0)

  useEffect(() => revealSignal.subscribe(setReveal), [revealSignal])

  const scrubAt = (x: number | undefined) => {
    const w = trackWRef.current
    if (x == null || w <= 0) return
    onScrub(clamp01(x / w))
  }

  const scrub = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    shouldCancelWhenOutside: false,
    onTouchesDown: (e) => scrubAt(e.allTouches[0]?.x),
    onTouchesMove: (e) => scrubAt(e.allTouches[0]?.x),
  })

  const colorFor = (kind: TimelineStar['kind']) => (kind === 'skill' ? skillColor : memoryColor)
  const starStyle = (star: TimelineStar, opacity: number) => ({
    position: 'absolute' as const,
    left: `${star.leftPct}%` as const,
    top: `${star.topPct}%` as const,
    width: star.size,
    height: star.size,
    marginLeft: -star.size / 2,
    marginTop: -star.size / 2,
    borderRadius: star.size / 2,
    backgroundColor: colorFor(star.kind),
    opacity,
  })

  const shown = clamp01(reveal)

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Tap
        accessibilityRole="button"
        accessibilityLabel={playing ? 'タイムラインの再生を一時停止' : 'タイムラインを再生'}
        onPress={onTogglePlay}
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
      >
        <View style={{
          width: 34, height: 34, borderRadius: 17, backgroundColor: theme.fill,
          alignItems: 'center', justifyContent: 'center',
        }}>
          <AppIcon name={playing ? 'pause' : 'play'} size={16} strokeWidth={2.2} color={theme.fg} />
        </View>
      </Tap>

      <GestureDetector gesture={scrub}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="タイムライン"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(shown * 100) }}
          onLayout={(e) => {
            const next = e.nativeEvent.layout.width
            trackWRef.current = next
            setTrackW((prev) => (Math.abs(prev - next) < 0.5 ? prev : next))
          }}
          style={{ flex: 1, height: 44, justifyContent: 'center' }}
        >
          <View style={{ height: 34 }} pointerEvents="none">
            {/* Dashed midline — a faint horizontal axis the stars ride over. */}
            <View style={{
              position: 'absolute', left: 0, right: 0, top: 17, height: 1,
              backgroundColor: theme.line, opacity: 0.6,
            }} />

            {/* Dim constellation — the unrevealed future. */}
            {stars.map((star, i) => <View key={`d${i}`} style={starStyle(star, 0.22)} />)}

            {/* Ignited constellation — bright, clipped to the reveal. */}
            <View style={{
              position: 'absolute', left: 0, top: 0, bottom: 0,
              width: shown * trackW, overflow: 'hidden',
            }}>
              <View style={{ width: trackW, height: 34 }}>
                {stars.map((star, i) => <View key={`b${i}`} style={starStyle(star, star.opacity)} />)}
              </View>
            </View>

            {/* Ring-spawn anchor ticks — small bright stars that light up on pass. */}
            {ringStops.map((stop, i) => (
              <View key={`s${i}`} style={{
                position: 'absolute', left: `${stop * 100}%`, top: 17,
                width: 4, height: 4, marginLeft: -2, marginTop: -2, borderRadius: 2,
                backgroundColor: skillColor, opacity: stop <= shown ? 1 : 0.3,
              }} />
            ))}

            {/* Playhead — a thin sweep line. */}
            <View style={{
              position: 'absolute', top: 0, bottom: 0, left: shown * trackW - 1,
              width: 2, backgroundColor: theme.fg, opacity: 0.9,
            }} />
          </View>
        </View>
      </GestureDetector>
    </View>
  )
})
