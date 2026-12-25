// The shell owns the only frame loop and Skia surface. A native lock Modal is
// a different Android window; move the output there, never punch through it.
import React, { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { SkiaPictureView, type SkPicture } from '@shopify/react-native-skia';
import { useAgentWorld, useAgentWorldBridge, useWorldVisibility } from './AgentWorldProvider';
import { frameLoop, needsNextFrame } from './director';
import { renderWorldPicture } from './renderer';

export function AgentWorldHost({ lockWindow }: {
  lockWindow?: (surface: React.ReactNode) => React.ReactNode;
}) {
  const { world } = useAgentWorld();
  const bridge = useAgentWorldBridge();
  const { width, height } = useWindowDimensions();
  const { active, covered, browser } = useWorldVisibility();
  const entry = useSyncExternalStore(bridge.subscribe, () => bridge.layers.current(active, covered, browser));
  const [frame, setFrame] = useState<{ picture: SkPicture; lock: boolean; ground?: string } | null>(null);
  const picture = frame?.picture;
  useEffect(() => () => { if (typeof picture?.dispose === 'function') picture.dispose(); }, [picture]);

  useLayoutEffect(() => {
    world.resize(width, height);
    world.setScene(entry?.scene ?? null);
    if (!entry || width <= 0 || height <= 0) {
      setFrame(null);
      return;
    }
    const loop = frameLoop(dt => {
      const { scene, drawing } = entry;
      bridge.applyDirector(dt);
      world.frame(dt);
      if (scene.resting?.(world) || scene.covers) {
        setFrame(null);
        drawing.onRest?.(true);
        return false;
      }
      drawing.onFrame?.();
      const next = renderWorldPicture(world, drawing.photos ?? null, width, height, drawing.under, drawing.clip);
      setFrame({ picture: next, lock: !!entry.lock, ground: drawing.ground });
      return needsNextFrame(world);
    });
    const unsubscribe = bridge.subscribe(loop.wake);
    loop.wake();
    return () => { unsubscribe(); loop.stop(); };
  }, [world, bridge, entry, width, height]);

  // Do not show even the previous frame while a lock (or the app) takes over.
  const visible = entry && frame?.lock === covered && covered === !!lockWindow ? frame : null;
  const surface = (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { backgroundColor: visible?.ground, opacity: visible ? 1 : 0 }]}>
      <SkiaPictureView pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill} picture={visible?.picture} />
    </View>
  );
  return lockWindow ? lockWindow(surface) : surface;
}
