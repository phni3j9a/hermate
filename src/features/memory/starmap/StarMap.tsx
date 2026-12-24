// Ported from hermes-agent/apps/desktop/src/app/starmap/star-map.tsx
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// Night-sky tree map (#235): full-bleed #1b1e24 sky, concentric real-age
// rings (newer outward), the Agent's actual face at the centre, shaded skill
// spheres, white filled MEMORY.md / hollow USER.md diamonds and curved
// accent-selected relations. RN / Skia adaptation:
// - one recorded SkPicture per frame, disposed on replacement/unmount; the
//   paint loop only runs while focused, app-active and the map mode is shown;
// - gestures: tap select (tap selected memory opens it, double-tap empty
//   resets), long-press node menu, pan, pinch; playback + scrub are bottom
//   controls sharing the tree-ring age mapping;
// - reduced motion freezes dust twinkle/playback easing and snaps the reveal.
import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { Canvas, Picture, type SkPicture } from '@shopify/react-native-skia';
import { useFocusEffect } from '@react-navigation/native';
import {
  GestureDetector, useExclusiveGestures, useLongPressGesture, usePanGesture, usePinchGesture,
  useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FACES } from '../../../components/faces';
import { normalizeOutline } from '../../../components/face-shapes';
import { useReducedMotion } from '../../../components/motion';
import { AGENT_PALETTE, agentColor, fontStyle, normalizeAgentColor } from '../../../theme';
import { resolveRgb } from './color';
import { clamp } from './geometry';
import { pickNodeHitAt, zoomViewportAt } from './interaction';
import { renderTreeMapPicture, type TreeMapFace, type TreeMapLink } from './render';
import { createRevealSignal } from './reveal-signal';
import { Timeline } from './Timeline';
import {
  fitTreeMapViewport, layoutTreeMap, type TreeMapLayout,
} from './treering';
import type { NodeHit, Rgb, StarmapGraph, Viewport } from './types';

const NODE_HIT_EXTRA = 14;
const DOUBLE_TAP_MS = 300;
const PLAYBACK_MS = 4200;

interface PictureHandle {
  setPicture: (picture: SkPicture | null) => void;
}

const PictureView = React.forwardRef<PictureHandle, { width: number; height: number }>(function PictureView(
  { width, height }, ref,
) {
  const [picture, setPicture] = useState<SkPicture | null>(null);
  useImperativeHandle(ref, () => ({ setPicture }), []);
  // Release the recorded native picture when a new frame replaces it or the
  // view unmounts (only the current frame stays alive).
  useEffect(() => {
    if (!picture) return;
    return () => picture.dispose();
  }, [picture]);
  return (
    <Canvas style={{ width, height }}>
      {picture ? <Picture picture={picture} /> : null}
    </Canvas>
  );
});

export interface StarMapNodeTarget {
  id: string;
  kind: 'memory' | 'skill';
  label: string;
}

export interface StarMapFaceInput {
  face: string;
  color?: string;
  outline?: readonly number[];
}

export interface StarMapProps {
  graph: StarmapGraph;
  width: number;
  height: number;
  selectedId: string | null;
  imported?: boolean;
  /** The Agent's actual face (useBot: face key, BotMeta colour and custom outline). */
  face: StarMapFaceInput;
  /** Shared wall clock used with the list so both agree on ages. */
  nowSec: number;
  /** Whether the map surface is currently shown (keeps state while list mode covers it). */
  active?: boolean;
  showFooter?: boolean;
  /** Selected paper card rendered above the legend/scrubber. */
  footerTop?: React.ReactNode;
  resetSignal?: number;
  playSignal?: number;
  onSelect: (id: string | null) => void;
  onOpenMemory: (id: string) => void;
  onLongPressNode: (node: StarMapNodeTarget) => void;
}

function accentFor(face: string, color?: string): { face: string; accent: Rgb } {
  const faceKey = Object.prototype.hasOwnProperty.call(FACES, face) ? face : 'sora';
  const paletteName = FACES[faceKey as keyof typeof FACES].color;
  const light = normalizeAgentColor(color)
    ?? AGENT_PALETTE.find((entry) => entry.name === paletteName)?.light
    ?? AGENT_PALETTE[0]!.light;
  return { face: faceKey, accent: resolveRgb(agentColor(light, true)) };
}

const rgbCss = (c: Rgb) => `rgb(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)})`;

export function StarMap({
  graph,
  width,
  height,
  selectedId,
  imported = false,
  face,
  nowSec,
  active = true,
  showFooter = true,
  footerTop,
  resetSignal = 0,
  playSignal = 0,
  onSelect,
  onOpenMemory,
  onLongPressNode,
}: StarMapProps) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();

  const layout: TreeMapLayout = useMemo(() => layoutTreeMap(graph, nowSec), [graph, nowSec]);
  const links: TreeMapLink[] = useMemo(() => {
    const out: TreeMapLink[] = [];
    for (const edge of graph.edges) {
      const source = layout.byId.get(edge.source);
      const target = layout.byId.get(edge.target);
      if (source && target && source !== target) out.push({ source, target });
    }
    return out;
  }, [graph.edges, layout]);
  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const link of links) {
      const a = map.get(link.source.id) ?? new Set<string>();
      a.add(link.target.id);
      map.set(link.source.id, a);
      const b = map.get(link.target.id) ?? new Set<string>();
      b.add(link.source.id);
      map.set(link.target.id, b);
    }
    return map;
  }, [links]);
  const relatedIds = useMemo(
    () => new Set<string>(selectedId ? (adjacency.get(selectedId) ?? []) : []),
    [adjacency, selectedId],
  );
  const outlineKey = face.outline ? face.outline.join(',') : '';
  const faceSpec: TreeMapFace = useMemo(() => {
    const { face: key, accent } = accentFor(face.face, face.color);
    const outline = face.outline && normalizeOutline(face.outline) ? face.outline : undefined;
    return { face: key, outline, accent };
    // outlineKey captures the outline's content; face.outline is only read for that content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [face.face, face.color, outlineKey]);

  const pictureRef = useRef<PictureHandle | null>(null);
  const sizeRef = useRef({ w: width, h: height });
  sizeRef.current = { w: width, h: height };
  const viewportRef = useRef<Viewport>({
    k: 1, x: width / 2, y: height / 2,
  });
  const hitsRef = useRef<NodeHit[]>([]);
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const importedRef = useRef(imported);
  importedRef.current = imported;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const linksRef = useRef(links);
  linksRef.current = links;
  const relatedRef = useRef(relatedIds);
  relatedRef.current = relatedIds;
  const faceRef = useRef(faceSpec);
  faceRef.current = faceSpec;
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  const onSelectRef = useRef(onSelect);
  const onOpenMemoryRef = useRef(onOpenMemory);
  const onLongPressRef = useRef(onLongPressNode);
  onSelectRef.current = onSelect;
  onOpenMemoryRef.current = onOpenMemory;
  onLongPressRef.current = onLongPressNode;

  const revealSignal = useMemo(() => createRevealSignal(1), []);
  const revealRef = useRef(1);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  playingRef.current = playing;

  const fitViewport = useCallback(() => {
    const { w, h } = sizeRef.current;
    return fitTreeMapViewport(w, h, {
      top: insets.top + 78,
      bottom: insets.bottom + (showFooter ? 138 : 36),
      side: 16,
    });
  }, [insets.top, insets.bottom, showFooter]);
  const fitRef = useRef(fitViewport);
  fitRef.current = fitViewport;

  // ── Paint scheduler (idle at rest; ~30 fps while playback/gesture invalidates) ──
  const dirtyRef = useRef(true);
  const invalidateRef = useRef<() => void>(() => {});
  const focusedRef = useRef(true);
  const appActiveRef = useRef(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  const visibleRef = useRef(true);
  const [visible, setVisible] = useState(true);

  const setRevealValue = useCallback((value: number) => {
    const next = clamp(value, 0, 1);
    revealRef.current = next;
    revealSignal.set(next);
    dirtyRef.current = true;
    invalidateRef.current();
  }, [revealSignal]);

  useEffect(() => {
    let raf = 0;
    let lastPaint = 0;
    let disposed = false;

    const paint = (ts: number) => {
      const { w, h } = sizeRef.current;
      if (w <= 0 || h <= 0) return;
      const result = renderTreeMapPicture({
        width: w,
        height: h,
        layout: layoutRef.current,
        links: linksRef.current,
        selectedId: selectedIdRef.current,
        relatedIds: relatedRef.current,
        viewport: viewportRef.current,
        reveal: revealRef.current,
        face: faceRef.current,
        reduceMotion: reducedRef.current,
        timeMs: playingRef.current ? ts : 0,
      });
      hitsRef.current = result.hits;
      pictureRef.current?.setPicture(result.picture);
    };

    const schedule = () => {
      if (disposed || raf || !visibleRef.current) return;
      raf = requestAnimationFrame(frame);
    };

    const frame = (ts: number) => {
      raf = 0;
      if (disposed || !visibleRef.current) return;
      if (ts - lastPaint < 1000 / 30) {
        schedule();
        return;
      }
      lastPaint = ts;
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      paint(ts);
      if (dirtyRef.current) schedule();
    };

    const invalidate = () => {
      dirtyRef.current = true;
      schedule();
    };
    invalidateRef.current = invalidate;
    schedule();
    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      invalidateRef.current = () => {};
    };
  }, []);

  const syncPause = useCallback(() => {
    const next = focusedRef.current && appActiveRef.current && activeRef.current;
    if (visibleRef.current !== next) {
      visibleRef.current = next;
      setVisible(next);
    }
    if (next) {
      dirtyRef.current = true;
      invalidateRef.current();
    }
  }, []);

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    syncPause();
    return () => {
      focusedRef.current = false;
      syncPause();
    };
  }, [syncPause]));

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      appActiveRef.current = state === 'active';
      syncPause();
    });
    return () => sub.remove();
  }, [syncPause]);

  useEffect(() => {
    activeRef.current = active;
    syncPause();
  }, [active, syncPause]);

  // Reset the camera when the canvas size changes.
  useEffect(() => {
    sizeRef.current = { w: width, h: height };
    viewportRef.current = fitRef.current();
    dirtyRef.current = true;
    invalidateRef.current();
  }, [width, height, insets.top, insets.bottom]);

  // A fresh graph returns to today's fully revealed view.
  useEffect(() => {
    setPlaying(false);
    revealRef.current = 1;
    revealSignal.set(1);
    viewportRef.current = fitRef.current();
    dirtyRef.current = true;
    invalidateRef.current();
  }, [graph, revealSignal]);

  // Repaint on layout/selection/theme-face/dust-motion changes.
  useEffect(() => {
    dirtyRef.current = true;
    invalidateRef.current();
  }, [layout, links, selectedId, relatedIds, faceSpec, reduced]);

  // ── Playback (reduced motion jumps straight to 今日) ─────────────────────────
  useEffect(() => {
    if (!playing || !visible) return;
    if (reduced) {
      setRevealValue(1);
      setPlaying(false);
      return;
    }
    let raf = 0;
    let start: number | null = null;
    const from = revealRef.current;
    const step = (now: number) => {
      if (start === null) start = now;
      const progress = Math.min(1, (now - start) / PLAYBACK_MS);
      setRevealValue(from + (1 - from) * progress);
      if (progress < 1) {
        raf = requestAnimationFrame(step);
      } else {
        setRevealValue(1);
        setPlaying(false);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, visible, reduced, setRevealValue]);

  const onTogglePlay = useCallback(() => {
    if (playingRef.current) {
      setPlaying(false);
      return;
    }
    if (reducedRef.current) {
      selectedIdRef.current = null;
      onSelectRef.current(null);
      setRevealValue(1);
      return;
    }
    if (revealRef.current >= 1 - 1e-4) setRevealValue(0);
    selectedIdRef.current = null;
    onSelectRef.current(null);
    setPlaying(true);
  }, [setRevealValue]);
  const onTogglePlayRef = useRef(onTogglePlay);
  onTogglePlayRef.current = onTogglePlay;

  const onScrub = useCallback((value: number) => {
    setPlaying(false);
    setRevealValue(value);
  }, [setRevealValue]);

  const resetView = useCallback(() => {
    setPlaying(false);
    viewportRef.current = fitRef.current();
    selectedIdRef.current = null;
    onSelectRef.current(null);
    dirtyRef.current = true;
    invalidateRef.current();
  }, []);

  // Parent menu actions: 向きを元に戻す / 記憶の推移を再生.
  const lastResetRef = useRef(resetSignal);
  useEffect(() => {
    if (resetSignal === lastResetRef.current) return;
    lastResetRef.current = resetSignal;
    resetView();
  }, [resetSignal, resetView]);
  const lastPlayRef = useRef(playSignal);
  useEffect(() => {
    if (playSignal === lastPlayRef.current) return;
    lastPlayRef.current = playSignal;
    onTogglePlayRef.current();
  }, [playSignal]);

  // ── Gestures ────────────────────────────────────────────────────────────────
  const lastTapRef = useRef({ hit: false, t: 0 });
  const pinchActiveRef = useRef(false);
  const panStartRef = useRef<Viewport | null>(null);

  const handleTap = useCallback((x: number, y: number) => {
    if (pinchActiveRef.current) return;
    const { w, h } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const node = pickNodeHitAt(hitsRef.current, x, y, NODE_HIT_EXTRA);
    const now = Date.now();
    const last = lastTapRef.current;
    // Double-tap empty sky resets the view (desktop double-click reset).
    if (now - last.t < DOUBLE_TAP_MS && !last.hit && !node) {
      lastTapRef.current = { hit: false, t: 0 };
      resetView();
      return;
    }
    lastTapRef.current = { hit: !!node, t: now };
    if (node) {
      if (selectedIdRef.current === node.id) {
        if (node.kind === 'memory' && !importedRef.current) {
          onOpenMemoryRef.current(node.id);
        } else {
          selectedIdRef.current = null;
          onSelectRef.current(null);
        }
      } else {
        selectedIdRef.current = node.id;
        onSelectRef.current(node.id);
      }
      dirtyRef.current = true;
      invalidateRef.current();
      return;
    }
    selectedIdRef.current = null;
    onSelectRef.current(null);
    dirtyRef.current = true;
    invalidateRef.current();
  }, [resetView]);

  const handleLongPress = useCallback((x: number, y: number) => {
    if (pinchActiveRef.current || importedRef.current) return;
    const { w, h } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const node = pickNodeHitAt(hitsRef.current, x, y, NODE_HIT_EXTRA);
    if (!node) return;
    selectedIdRef.current = node.id;
    onSelectRef.current(node.id);
    dirtyRef.current = true;
    invalidateRef.current();
    onLongPressRef.current({ id: node.id, kind: node.kind, label: node.label });
  }, []);

  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 8,
    maxPointers: 1,
    onActivate: () => {
      panStartRef.current = { ...viewportRef.current };
      if (playingRef.current) setPlaying(false);
    },
    onUpdate: (e) => {
      const start = panStartRef.current;
      if (!start) return;
      viewportRef.current = { k: start.k, x: start.x + e.translationX, y: start.y + e.translationY };
      dirtyRef.current = true;
      invalidateRef.current();
    },
    onDeactivate: () => { panStartRef.current = null; },
    onFinalize: () => { panStartRef.current = null; },
  });

  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: () => {
      pinchActiveRef.current = true;
      if (playingRef.current) setPlaying(false);
    },
    onUpdate: (e) => {
      const factor = e.scaleChange && Number.isFinite(e.scaleChange) ? e.scaleChange : 1;
      if (factor <= 0 || factor === 1) return;
      viewportRef.current = zoomViewportAt(viewportRef.current, e.focalX, e.focalY, factor);
      dirtyRef.current = true;
      invalidateRef.current();
    },
    onDeactivate: () => { pinchActiveRef.current = false; },
    onFinalize: () => { pinchActiveRef.current = false; },
  });

  const tap = useTapGesture({
    runOnJS: true,
    maxDuration: 450,
    maxDistance: 8,
    onActivate: (e) => {
      if (e.numberOfPointers !== 1) return;
      handleTap(e.x, e.y);
    },
  });

  const longPress = useLongPressGesture({
    runOnJS: true,
    minDuration: 500,
    maxDistance: 8,
    onActivate: (e) => {
      if (e.numberOfPointers !== 1) return;
      handleLongPress(e.x, e.y);
    },
  });

  const exclusive = useExclusiveGestures(tap, longPress, pan);
  const gesture = useSimultaneousGestures(exclusive, pinch);

  const skillCount = layout.nodes.filter((n) => n.kind === 'skill').length;
  const memoryCount = layout.nodes.filter((n) => n.kind === 'memory').length;
  const a11yLabel = `星図、スキル ${skillCount} 件、メモリー ${memoryCount} 件${imported ? '、共有コードのマップ（読み取り専用）' : ''}`;
  const accentCss = rgbCss(faceSpec.accent);

  return (
    <View style={{ width, height }} pointerEvents={active ? 'auto' : 'none'}>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={a11yLabel}
          accessibilityHint={imported ? 'タップで選択、ドラッグで移動、ピンチで拡大縮小' : 'タップで選択、長押しで操作メニュー、ドラッグで移動、ピンチで拡大縮小'}
          style={{ width, height }}
        >
          <PictureView ref={pictureRef} width={width} height={height} />
        </View>
      </GestureDetector>

      {showFooter ? (
        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', left: 14, right: 14, bottom: insets.bottom + 14 }}
        >
          {footerTop ? <View pointerEvents="box-none" style={{ marginBottom: 10 }}>{footerTop}</View> : null}
          <View
            pointerEvents="none"
            style={{
              flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center',
              alignItems: 'center', columnGap: 16, rowGap: 3, marginBottom: 7,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 11, height: 11, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: accentCss }} />
              </View>
              <Text style={{ ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: '#BFC5D0' }}>習得したスキル</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 11, height: 11, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{
                  width: 8.5, height: 8.5, borderRadius: 2, backgroundColor: '#FFFFFF',
                  transform: [{ rotate: '45deg' }],
                }} />
              </View>
              <Text style={{ ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: '#BFC5D0' }}>仕事の記憶</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 11, height: 11, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{
                  width: 8.5, height: 8.5, borderRadius: 2, borderWidth: 2, borderColor: '#FFFFFF',
                  transform: [{ rotate: '45deg' }],
                }} />
              </View>
              <Text style={{ ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: '#BFC5D0' }}>ユーザー情報</Text>
            </View>
          </View>
          <Timeline
            revealSignal={revealSignal}
            onScrub={onScrub}
            onTogglePlay={onTogglePlay}
            playing={playing}
          />
        </View>
      ) : null}
    </View>
  );
}
