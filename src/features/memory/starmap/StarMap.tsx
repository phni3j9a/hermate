// Ported from hermes-agent/apps/desktop/src/app/starmap/star-map.tsx
// Copyright (c) 2025 Nous Research
// MIT License — see ./LICENSE for the full permission notice.
//
// Night-sky tree map (#235 / polish #244): full-bleed #1b1e24 sky, concentric
// real-age rings (newer outward), the Agent's actual face at the centre, shaded
// skill spheres, white filled MEMORY.md / hollow USER.md diamonds and curved
// accent-selected relations. RN / Skia adaptation:
// - one recorded SkPicture per frame published to the shared useSharedPicture
//   value (initial picture / delayed disposal / unmount release live there) and
//   only painted while focused, app-active and the map mode is shown;
// - orbit camera (yaw / clamped pitch / clamped pinch zoom) with perspective
//   depth scale, far dimming and one-finger inertia + gentle auto-spin;
// - gestures: tap select (tap selected memory opens it, double-tap empty
//   resets), long-press node menu, drag rotate, pinch;
// - timeline playback/scrub springs each node across its reveal boundary,
//   the face gazes at the newest born / selected node and blinks;
// - first mount opens through a 720ms circular clip around the eyes and lets
//   the memory group spring in after 380ms; reduced motion makes every effect
//   immediate and stops inertia, auto-spin and blinking.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { useFocusEffect } from '@react-navigation/native';
import { useReducedMotion as useInitialMotion } from 'react-native-reanimated';
import {
  GestureDetector, useExclusiveGestures, useLongPressGesture, usePanGesture, usePinchGesture,
  useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { faceOf } from '../../../components/face-colors';
import { useReducedMotion } from '../../../components/motion';
import { useSharedPicture } from '../../../components/useSharedPicture';
import { agentColor, fontStyle, THEMES } from '../../../theme';
import { agentFaceColor } from '../../bots/avatar-draft';
import { buildAdjacency } from './graph';
import { resolveRgb } from './color';
import { clamp } from './geometry';
import { pickNodeHitAt } from './interaction';
import { disposeTreeMapRenderResources, renderTreeMapPicture, type TreeMapFace, type TreeMapLink } from './render';
import { createRevealSignal } from './reveal-signal';
import { Timeline } from './Timeline';
import {
  createTreeSpring, defaultTreeCamera, fitTreeMapProjection, isNodeVisibleAtReveal,
  projectTreeNode, releaseYawVelocity, rotateTreeCamera, shouldPaintTreeFrame, smoothTreeValue,
  stepTreeCameraMotion, stepTreeGaze, stepTreeSpring, treeFrameWantsFullRate, treeGazeTarget,
  treeGroupAppearTarget, treeIntroProgress, layoutTreeMap, TREE_INTRO_MS, zoomTreeCamera,
  type TreeCamera, type TreeGaze, type TreeMapLayout, type TreeMapNode, type TreeProjectionFrame, type TreeSpring,
} from './treering';
import type { NodeHit, Rgb, StarmapGraph } from './types';

const NODE_HIT_EXTRA = 14;
const DOUBLE_TAP_MS = 300;
const PLAYBACK_MS = 4200;
const CENTER_RATE = 6;
const SELECTED_LIFT = 0.07;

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
  const reduced = useReducedMotion(useInitialMotion());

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
  const adjacency = useMemo(() => buildAdjacency(graph), [graph]);
  const relatedIds = useMemo(
    () => (selectedId && adjacency.get(selectedId)) || new Set<string>(),
    [adjacency, selectedId],
  );
  const faceSpec: TreeMapFace = useMemo(() => ({
    face: faceOf(face.face),
    outline: face.outline,
    accent: resolveRgb(agentColor(agentFaceColor(face.color, face.face), true)),
  }), [face.face, face.color, face.outline]);

  const { pictureSV, publish } = useSharedPicture();
  const publishRef = useRef(publish);
  publishRef.current = publish;
  const sizeRef = useRef({ w: width, h: height });
  sizeRef.current = { w: width, h: height };
  const pickRef = useRef<(x: number, y: number) => NodeHit | null>(() => null);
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

  // ── Camera / animation state (all frame-updated in refs; no re-renders) ──────
  const cameraRef = useRef<TreeCamera>(defaultTreeCamera());
  const yawVelocityRef = useRef(0);
  const heldRef = useRef(false);
  const pinchActiveRef = useRef(false);
  const lastPanRef = useRef({ x: 0, y: 0 });
  const centerYRef = useRef<number | null>(null);
  const gazeRef = useRef<TreeGaze>({ x: 0, y: 0 });
  const bornIdRef = useRef<string | null>(null);
  const nodeShowsRef = useRef<Map<string, TreeSpring>>(new Map());
  const clockRef = useRef(0);
  const previousRevealRef = useRef<number | null>(null);

  const revealSignal = useMemo(() => createRevealSignal(1), []);
  const revealRef = useRef(1);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  playingRef.current = playing;

  const [cardHeight, setCardHeight] = useState(0);
  const shift = footerTop ? Math.min(cardHeight / 2, height * 0.14) : 0;
  const shiftRef = useRef(shift);
  shiftRef.current = shift;
  const fitViewport = useCallback((): TreeProjectionFrame => {
    const { w, h } = sizeRef.current;
    return fitTreeMapProjection(w, h, {
      top: insets.top + 78,
      bottom: insets.bottom + (showFooter ? 138 : 112),
      side: 16,
    });
  }, [insets.top, insets.bottom, showFooter]);
  const fitRef = useRef(fitViewport);
  fitRef.current = fitViewport;

  // ── Paint / animation scheduler (rAF stops while hidden, blurred, backgrounded or unmounted) ──
  const invalidateRef = useRef<() => void>(() => {});
  const forceFullRef = useRef(true);
  const settlingRef = useRef(true);
  const focusedRef = useRef(false);
  const appActiveRef = useRef(AppState.currentState == null || AppState.currentState === 'active');
  const activeRef = useRef(active);
  activeRef.current = active;
  const visibleRef = useRef(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let raf: number | null = null;
    let disposed = false;
    let lastPaint: number | null = null;

    const schedule = () => {
      if (disposed || raf !== null || !visibleRef.current) return;
      raf = requestAnimationFrame(frame);
    };

    const frame = (ts: number) => {
      raf = null;
      if (disposed || !visibleRef.current) return;
      const reduce = reducedRef.current;
      const selected = selectedIdRef.current;
      // Drag, pinch, inertia, playback, intro/selection/appear animations follow
      // the device rAF; only the gentle auto-spin / idle dust uses the ~30fps cap.
      const fullRate = reduce || forceFullRef.current || treeFrameWantsFullRate({
        held: heldRef.current,
        pinch: pinchActiveRef.current,
        playing: playingRef.current,
        timeMs: clockRef.current,
        settling: settlingRef.current,
        born: bornIdRef.current !== null,
        selected: !!selected,
        yawVelocity: yawVelocityRef.current,
      });
      if (!shouldPaintTreeFrame(ts, lastPaint, fullRate)) {
        schedule();
        return;
      }
      forceFullRef.current = false;
      const { w, h } = sizeRef.current;
      if (w <= 0 || h <= 0) return;
      const elapsedMs = lastPaint === null ? 0 : Math.max(0, ts - lastPaint);
      lastPaint = ts;
      const dt = Math.min(0.05, elapsedMs / 1000);
      // Only visible time counts. Reduced motion finishes the entry permanently.
      clockRef.current = reduce ? Math.max(clockRef.current, TREE_INTRO_MS) : clockRef.current + elapsedMs;
      const timeMs = clockRef.current;
      const groupReady = treeGroupAppearTarget(timeMs, reduce) === 1;

      // Camera frame: fit to the visible bands, lift the map while a node/card is selected.
      const base = fitRef.current();
      const selectedLift = selected ? Math.max(shiftRef.current, h * SELECTED_LIFT) : 0;
      const targetCenterY = base.centerY - selectedLift;
      const prevCenterY = centerYRef.current;
      const centerY = reduce || prevCenterY === null
        ? targetCenterY
        : smoothTreeValue(prevCenterY, targetCenterY, CENTER_RATE, dt);
      centerYRef.current = centerY;
      const centerSettled = Math.abs(centerY - targetCenterY) <= 0.05;
      const projectionFrame: TreeProjectionFrame = { fit: base.fit, centerX: base.centerX, centerY };

      // Orbit camera: drag rotation is applied in the gesture; inertia / auto-spin here.
      const motion = stepTreeCameraMotion(cameraRef.current, yawVelocityRef.current, dt, {
        held: heldRef.current || pinchActiveRef.current,
        selected: !!selected,
        reduceMotion: reduce,
      });
      cameraRef.current = motion.camera;
      yawVelocityRef.current = motion.yawVelocity;

      // Advance playback on the same clock as the stars. No second rAF to pause.
      const playingNow = playingRef.current;
      if (playingNow && groupReady) {
        revealRef.current = reduce ? 1 : Math.min(1, revealRef.current + elapsedMs / PLAYBACK_MS);
        revealSignal.set(revealRef.current);
        if (revealRef.current === 1) setPlaying(false);
      }

      const reveal = revealRef.current;
      const nodeShows = nodeShowsRef.current;
      let born: TreeMapNode | null = null;
      let springsMoving = false;
      for (const node of layoutRef.current.nodes) {
        const shown = groupReady && isNodeVisibleAtReveal(node.ageDays, reveal);
        const target = shown ? 1 : 0;
        const spring = nodeShows.get(node.id) ?? createTreeSpring();
        const nextSpring = reduce ? createTreeSpring(target) : stepTreeSpring(spring, target, dt);
        nodeShows.set(node.id, nextSpring);
        if (nextSpring.value !== target || nextSpring.velocity !== 0) springsMoving = true;
        const previous = previousRevealRef.current;
        if (playingNow && shown && (previous === null || !isNodeVisibleAtReveal(node.ageDays, previous))
          && (!born || node.ageDays < born.ageDays)) born = node;
      }
      previousRevealRef.current = groupReady ? reveal : null;
      if (born) bornIdRef.current = born.id;

      // Use exactly the same world height and bob as the renderer.
      // Let a star born on the final frame finish its glance as it grows.
      if (!playingNow && bornIdRef.current &&
        (reveal < 1 || (nodeShows.get(bornIdRef.current)?.value ?? 1) >= 1)) {
        bornIdRef.current = null;
      }
      const targetId = selected ?? (reduce ? null : bornIdRef.current);
      const target = targetId && layoutRef.current.byId.get(targetId);
      const glance = target ? projectTreeNode(target, motion.camera, projectionFrame, reduce ? undefined : timeMs) : null;
      const targetGaze = treeGazeTarget(glance, { x: base.centerX, y: centerY });
      gazeRef.current = stepTreeGaze(gazeRef.current, targetGaze, dt, reduce);
      const gazeSettled = Math.abs(gazeRef.current.x - targetGaze.x) <= 0.002
        && Math.abs(gazeRef.current.y - targetGaze.y) <= 0.002;
      settlingRef.current = !centerSettled || !gazeSettled || springsMoving;

      const frameLayout = layoutRef.current;
      const result = renderTreeMapPicture({
        width: w,
        height: h,
        layout: frameLayout,
        links: linksRef.current,
        selectedId: selected,
        relatedIds: relatedRef.current,
        camera: motion.camera,
        frame: projectionFrame,
        reveal,
        face: faceRef.current,
        reduceMotion: reduce,
        timeMs,
        nodeShows,
        gaze: gazeRef.current,
        introProgress: treeIntroProgress(timeMs, reduce),
      });
      const { hits, faceContains } = result;
      // A backlogged UI may skip this picture. Only publish its hit map with it.
      publishRef.current(result.picture, () => {
        if (layoutRef.current === frameLayout) {
          pickRef.current = (x, y) => pickNodeHitAt(hits, x, y, NODE_HIT_EXTRA, faceContains);
        }
      });

      // Dust and blinking keep animating even when a selection stops rotation.
      if (!reduce) schedule();
    };

    invalidateRef.current = () => {
      forceFullRef.current = true;
      schedule();
    };
    schedule();
    return () => {
      disposed = true;
      if (raf !== null) cancelAnimationFrame(raf);
      invalidateRef.current = () => {};
    };
  }, [visible, revealSignal]);

  const syncPause = useCallback(() => {
    const next = focusedRef.current && appActiveRef.current && activeRef.current;
    if (visibleRef.current !== next) {
      visibleRef.current = next;
      setVisible(next);
    }
    if (next) invalidateRef.current();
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

  // Release cached native face paths on unmount (pictures are disposed by useSharedPicture).
  useEffect(() => () => {
    disposeTreeMapRenderResources();
  }, []);

  // Refit the base frame when the canvas / safe-area bands change; keep orientation.
  useEffect(() => {
    sizeRef.current = { w: width, h: height };
    centerYRef.current = null;
    invalidateRef.current();
  }, [width, height, insets.top, insets.bottom, showFooter]);

  // A fresh graph returns to today's fully revealed view and the default camera.
  useEffect(() => {
    setPlaying(false);
    revealRef.current = 1;
    revealSignal.set(1);
    cameraRef.current = defaultTreeCamera();
    yawVelocityRef.current = 0;
    centerYRef.current = null;
    gazeRef.current = { x: 0, y: 0 };
    bornIdRef.current = null;
    nodeShowsRef.current.clear();
    previousRevealRef.current = null;
    pickRef.current = () => null;
    invalidateRef.current();
  }, [graph, revealSignal]);

  // Repaint on layout/selection/theme-face/dust-motion changes; selecting stops inertia.
  useEffect(() => {
    invalidateRef.current();
  }, [layout, links, selectedId, relatedIds, faceSpec, reduced, shift]);

  useEffect(() => {
    if (selectedId || reduced) yawVelocityRef.current = 0;
  }, [selectedId, reduced]);

  const setRevealValue = useCallback((value: number) => {
    const next = clamp(value, 0, 1);
    revealRef.current = next;
    revealSignal.set(next);
    invalidateRef.current();
  }, [revealSignal]);

  const restartPlayback = useCallback(() => {
    nodeShowsRef.current.clear();
    previousRevealRef.current = null;
    setRevealValue(reducedRef.current ? 1 : 0);
  }, [setRevealValue]);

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
    if (revealRef.current >= 1 - 1e-4) restartPlayback();
    selectedIdRef.current = null;
    onSelectRef.current(null);
    bornIdRef.current = null;
    setPlaying(true);
  }, [setRevealValue, restartPlayback]);

  const onScrub = useCallback((value: number) => {
    setPlaying(false);
    bornIdRef.current = null;
    if (selectedIdRef.current) {
      selectedIdRef.current = null;
      onSelectRef.current(null);
    }
    setRevealValue(value);
  }, [setRevealValue]);

  const resetView = useCallback(() => {
    setPlaying(false);
    cameraRef.current = defaultTreeCamera();
    yawVelocityRef.current = 0;
    centerYRef.current = null;
    gazeRef.current = { x: 0, y: 0 };
    bornIdRef.current = null;
    selectedIdRef.current = null;
    onSelectRef.current(null);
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
    selectedIdRef.current = null;
    onSelectRef.current(null);
    bornIdRef.current = null;
    restartPlayback();
    setPlaying(!reducedRef.current);
  }, [playSignal, restartPlayback]);

  // ── Gestures ────────────────────────────────────────────────────────────────
  const lastTapRef = useRef({ hit: false, t: 0 });

  const handleTap = useCallback((x: number, y: number) => {
    if (pinchActiveRef.current) return;
    const { w, h } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const node = pickRef.current(x, y);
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
      setPlaying(false);
      bornIdRef.current = null;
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
      yawVelocityRef.current = 0;
      invalidateRef.current();
      return;
    }
    selectedIdRef.current = null;
    onSelectRef.current(null);
    invalidateRef.current();
  }, [resetView]);

  const handleLongPress = useCallback((x: number, y: number) => {
    if (pinchActiveRef.current || importedRef.current) return;
    const { w, h } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const node = pickRef.current(x, y);
    if (!node) return;
    setPlaying(false);
    bornIdRef.current = null;
    selectedIdRef.current = node.id;
    onSelectRef.current(node.id);
    yawVelocityRef.current = 0;
    invalidateRef.current();
    onLongPressRef.current({ id: node.id, kind: node.kind, label: node.label });
  }, []);

  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 8,
    maxPointers: 1,
    // BEGAN is touch-down, before tap/long-press/pan recognition. Stop the
    // orbit now so the same star stays under the finger for a long press.
    onBegin: () => {
      heldRef.current = true;
      yawVelocityRef.current = 0;
    },
    onActivate: () => {
      lastPanRef.current = { x: 0, y: 0 };
      if (playingRef.current) setPlaying(false);
    },
    onUpdate: (e) => {
      const dx = e.translationX - lastPanRef.current.x;
      const dy = e.translationY - lastPanRef.current.y;
      lastPanRef.current = { x: e.translationX, y: e.translationY };
      if (pinchActiveRef.current || e.numberOfPointers !== 1) return;
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return;
      cameraRef.current = rotateTreeCamera(cameraRef.current, dx, dy);
      invalidateRef.current();
    },
    onDeactivate: (e) => {
      const velocity = e.canceled || pinchActiveRef.current ? 0 : e.velocityX;
      yawVelocityRef.current = releaseYawVelocity(velocity, reducedRef.current);
      invalidateRef.current();
    },
    onFinalize: () => {
      heldRef.current = false;
    },
  });

  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: () => {
      pinchActiveRef.current = true;
      yawVelocityRef.current = 0;
      if (playingRef.current) setPlaying(false);
    },
    onUpdate: (e) => {
      const factor = e.scaleChange && Number.isFinite(e.scaleChange) ? e.scaleChange : 1;
      if (factor <= 0 || factor === 1) return;
      cameraRef.current = zoomTreeCamera(cameraRef.current, factor);
      invalidateRef.current();
    },
    onDeactivate: () => {
      pinchActiveRef.current = false;
      invalidateRef.current();
    },
    onFinalize: () => {
      pinchActiveRef.current = false;
    },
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
          accessibilityHint={imported ? 'タップで選択、ドラッグで回転、ピンチで拡大縮小' : 'タップで選択、長押しで操作メニュー、ドラッグで回転、ピンチで拡大縮小'}
          style={{ width, height }}
        >
          <Canvas style={{ width, height }}>
            <Picture picture={pictureSV} />
          </Canvas>
        </View>
      </GestureDetector>

      {showFooter ? (
        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', left: 14, right: 14, bottom: insets.bottom + 14 }}
        >
          {footerTop ? <View pointerEvents="box-none" onLayout={(e) => setCardHeight(e.nativeEvent.layout.height)} style={{ marginBottom: 10 }}>{footerTop}</View> : null}
          {!footerTop ? <View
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
              <Text style={{ ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: THEMES.dark.fg2 }}>習得したスキル</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 11, height: 11, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{
                  width: 8.5, height: 8.5, borderRadius: 2, backgroundColor: THEMES.light.surface,
                  transform: [{ rotate: '45deg' }],
                }} />
              </View>
              <Text style={{ ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: THEMES.dark.fg2 }}>仕事の記憶</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 11, height: 11, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{
                  width: 8.5, height: 8.5, borderRadius: 2, borderWidth: 2, borderColor: THEMES.light.surface,
                  transform: [{ rotate: '45deg' }],
                }} />
              </View>
              <Text style={{ ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: THEMES.dark.fg2 }}>ユーザー情報</Text>
            </View>
          </View> : null}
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
