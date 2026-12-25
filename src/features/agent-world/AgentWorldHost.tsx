// Skia drawing host for the shared AgentWorld (#224 Phase 3).
// Canvas + Picture + PictureRecorder lifecycle follows src/features/memory/starmap/StarMap.tsx:
// only one recorded picture is alive at a time and the previous one is disposed on replace/unmount.
// The host runs its rAF only while focused & app-active & visible, and stops when a scene rests,
// the screen is empty, or reduced motion settles; invalidations wake it for exactly one frame.
import React, { useEffect, useId, useLayoutEffect, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Canvas, Picture, type SkPicture } from '@shopify/react-native-skia';
import { useAgentWorld, useAgentWorldBridge } from './AgentWorldProvider';
import { renderWorldPicture, type WorldPhotos } from './renderer';
import type { WorldScene } from './world';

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

export function AgentWorldHost({
  active, scene = null, width, height, hidden = false, photosRef, onFrame, onRest, style,
}: AgentWorldHostProps) {
  const { world } = useAgentWorld();
  const bridge = useAgentWorldBridge();
  const hostId = useId();
  const [measured, setMeasured] = useState({ width: 0, height: 0 });
  const w = width ?? measured.width;
  const h = height ?? measured.height;
  const [picture, setPicture] = useState<SkPicture | null>(null);
  useEffect(() => () => { if (typeof picture?.dispose === 'function') picture.dispose(); }, [picture]);

  // Each activation owns a single pending frame. A stopped scene only wakes on invalidation.
  useLayoutEffect(() => {
    if (!active || hidden || w <= 0 || h <= 0) {
      setPicture(null);
      return;
    }
    world.resize(w, h);
    bridge.activateScene(hostId, scene);
    let raf: number | null = null;
    let last = 0;
    function wake() {
      if (raf === null) raf = requestAnimationFrame(frame);
    }
    function frame(ts: number) {
      raf = null;
      const dt = last ? Math.min(0.034, Math.max(0.001, (ts - last) / 1000)) : 1 / 60;
      last = ts;
      bridge.applyDirector(dt);
      world.frame(dt);
      if (scene?.resting?.(world)) {
        onRest?.(true);
        last = 0;
        return;
      }
      onFrame?.();
      setPicture(renderWorldPicture(world, photosRef?.current ?? null, w, h));
      if (!world.reducedMotion && !scene?.covers && world.mates.some(m => !m.away || m.R.x >= 3 || m.e.x > 0.01)) {
        wake();
      } else last = 0;
    }
    const unsubscribe = bridge.subscribe(wake);
    wake();
    return () => {
      unsubscribe();
      if (raf !== null) cancelAnimationFrame(raf);
      bridge.deactivateScene(hostId);
    };
  }, [world, bridge, hostId, active, hidden, w, h, scene, photosRef, onFrame, onRest]);

  return (
    <View pointerEvents="none" style={[styles.root, style]}
      onLayout={width && height ? undefined : e => setMeasured(e.nativeEvent.layout)}>
      {active && !hidden && w > 0 && h > 0 ? (
        <Canvas pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={{ width: w, height: h }}>
          {picture ? <Picture picture={picture} /> : null}
        </Canvas>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
