// Skia drawing host for the shared AgentWorld (#224 Phase 3).
// Canvas + Picture + PictureRecorder lifecycle follows src/features/memory/starmap/StarMap.tsx:
// only one recorded picture is alive at a time and the previous one is disposed on replace/unmount.
// The host runs its rAF only while focused & app-active & visible, and stops when a scene rests,
// the screen is empty, or reduced motion settles; invalidations wake it for exactly one frame.
import React, { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Canvas, Picture, type SkPicture } from '@shopify/react-native-skia';
import { useAgentWorld, useAgentWorldBridge, type AgentWorldApi } from './AgentWorldProvider';
import { renderWorldPicture, type WorldPhotos } from './renderer';
import type { WorldScene } from './world';

interface PictureHandle { setPicture: (picture: SkPicture | null) => void; }

const PictureView = React.forwardRef<PictureHandle, { width: number; height: number }>(function PictureView(
  { width, height }, ref,
) {
  const [picture, setPicture] = useState<SkPicture | null>(null);
  useImperativeHandle(ref, () => ({ setPicture }), []);
  // Release the recorded native picture when a new frame replaces it or the view unmounts.
  useEffect(() => {
    if (!picture) return;
    return () => {
      try { picture.dispose(); } catch { /* already released */ }
    };
  }, [picture]);
  return (
    <Canvas pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width, height }}>
      {picture ? <Picture picture={picture} /> : null}
    </Canvas>
  );
});

export interface AgentWorldHostProps {
  /** Screen is focused AND the app is active (see useAgentWorldFocus). */
  active: boolean;
  /** Active WorldScene for this host (Team passes its TeamScene). */
  scene?: WorldScene | null;
  /** Optional explicit size; otherwise the host measures its own bounds. */
  width?: number;
  height?: number;
  /** Hide the host (e.g. after the list-row handoff snapped) and stop its rAF. */
  hidden?: boolean;
  photosRef?: { current: WorldPhotos | null };
  /** Called after world.frame so overlays (labels) can read the latest Mate/layout values. */
  onFrame?: () => void;
  /** Called once when scene.resting(world) becomes true (row handoff settled). */
  onRest?: (resting: boolean) => void;
  style?: StyleProp<ViewStyle>;
}

let hostSeq = 0;

export function AgentWorldHost({
  active, scene = null, width, height, hidden = false, photosRef, onFrame, onRest, style,
}: AgentWorldHostProps) {
  const api: AgentWorldApi = useAgentWorld();
  const bridge = useAgentWorldBridge();
  const { world, invalidate } = api;
  const [measured, setMeasured] = useState({ width: 0, height: 0 });
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setMeasured((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
  }, []);
  const w = width ?? measured.width;
  const h = height ?? measured.height;

  const hostIdRef = useRef<string | null>(null);
  if (!hostIdRef.current) hostIdRef.current = `agent-world-host-${++hostSeq}`;
  const pictureRef = useRef<PictureHandle | null>(null);
  const onFrameRef = useRef(onFrame); onFrameRef.current = onFrame;
  const onRestRef = useRef(onRest); onRestRef.current = onRest;
  const photosRefRef = useRef(photosRef); photosRefRef.current = photosRef;
  const activeRef = useRef(active); activeRef.current = active;
  const hiddenRef = useRef(hidden); hiddenRef.current = hidden;
  const widthRef = useRef(w); widthRef.current = w;
  const heightRef = useRef(h); heightRef.current = h;
  const wakeRef = useRef<() => void>(() => {});
  const cancelRef = useRef<() => void>(() => {});

  // ── rAF loop: one picture per frame, continuous for live motion, single frames for reduced/rest ──
  useEffect(() => {
    let raf = 0;
    let lastTs = 0;
    let destroyed = false;
    let restReported = false;

    const canRun = () => !destroyed && activeRef.current && !hiddenRef.current &&
      widthRef.current > 0 && heightRef.current > 0;
    const ensure = () => {
      if (raf || !canRun()) return;
      raf = requestAnimationFrame(frame);
    };
    const frame = (ts: number) => {
      raf = 0;
      if (!canRun()) return;
      const dt = lastTs ? Math.min(0.034, Math.max(0.001, (ts - lastTs) / 1000)) : 1 / 60;
      lastTs = ts;
      bridge.applyDirector(dt);
      world.frame(dt);
      onFrameRef.current?.();
      const picture = renderWorldPicture(world, photosRefRef.current?.current ?? null, widthRef.current, heightRef.current);
      pictureRef.current?.setPicture(picture);

      const resting = world.scene?.resting?.(world) ?? false;
      if (resting) {
        lastTs = 0;
        if (!restReported) { restReported = true; onRestRef.current?.(true); }
        return;
      }
      restReported = false;
      // Reduced motion is settled after one snapped frame; interactions invalidate again.
      if (world.reducedMotion) { lastTs = 0; return; }
      // Nothing left to draw (all filtered away and shrunk): rest until an invalidation.
      const drawable = world.mates.some((m) => !m.away || m.R.x >= 3 || m.e.x > 0.01);
      if (!drawable) { lastTs = 0; return; }
      ensure();
    };
    const wake = () => {
      if (destroyed || !activeRef.current || hiddenRef.current) return;
      if (restReported && world.scene?.resting?.(world)) return;
      ensure();
    };
    const cancel = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastTs = 0;
    };
    wakeRef.current = wake;
    cancelRef.current = cancel;
    ensure();
    return () => {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      wakeRef.current = () => {};
      cancelRef.current = () => {};
    };
  }, [bridge, world]);

  // Provider invalidation wakes the focused host (static/reduced hosts paint one frame).
  useEffect(() => bridge.subscribe(() => wakeRef.current()), [bridge]);

  // The focused host keeps the shared world's size current (future Chat / Hub hosts too).
  useLayoutEffect(() => {
    if (!active || w <= 0 || h <= 0) return;
    if (world.W === w && world.H === h) return;
    world.resize(w, h);
    invalidate();
  }, [active, w, h, world, invalidate]);

  // Only the focused screen owns world.scene (other tabs/screens stay inert).
  useEffect(() => {
    if (!active) return;
    const id = hostIdRef.current!;
    bridge.activateScene(id, scene);
    return () => bridge.deactivateScene(id);
  }, [active, scene, bridge]);

  // Focus/app-state/size/hidden changes resume or cancel the loop; hidden/list-snapped hosts stop.
  useEffect(() => {
    if (active && !hidden && w > 0 && h > 0) wakeRef.current();
    else cancelRef.current();
  }, [active, hidden, w, h, scene]);

  return (
    <View pointerEvents="none" onLayout={onLayout} style={[styles.root, { opacity: hidden ? 0 : 1 }, style]}>
      {w > 0 && h > 0 ? <PictureView ref={pictureRef} width={w} height={h} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
