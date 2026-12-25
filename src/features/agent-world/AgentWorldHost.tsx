// The shell owns the only frame loop and Skia surface. A native lock Modal is
// a different Android window; move the output there, never punch through it.
import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { useSharedPicture } from '../../components/useSharedPicture';
import { useAgentWorld, useAgentWorldBridge, useWorldVisibility } from './AgentWorldProvider';
import { frameLoop, nextFrame } from './director';
import { renderWorldPicture } from './renderer';

interface Surface { lock: boolean; ground?: string; }

export function AgentWorldHost({ lockWindow }: {
  lockWindow?: (surface: React.ReactNode) => React.ReactNode;
}) {
  const { world } = useAgentWorld();
  const bridge = useAgentWorldBridge();
  const { width, height } = useWindowDimensions();
  const { active, covered, browser } = useWorldVisibility();
  const entry = useSyncExternalStore(bridge.subscribe, () => bridge.layers.current(active, covered, browser));
  const { pictureSV, publish } = useSharedPicture();
  const [surface, setSurface] = useState<Surface | null>(null);
  const last = useRef<Surface | null>(null);
  const inLockWindow = !!lockWindow;

  useLayoutEffect(() => {
    function hide() {
      if (!last.current) return;
      last.current = null;
      setSurface(null);
    }
    // A scene may own a dedicated world (Intro) so the shared roster is never touched.
    const target = entry?.world ?? world;
    target.resize(width, height);
    target.setScene(entry?.scene ?? null);
    if (!entry || !!entry.lock !== inLockWindow || width <= 0 || height <= 0) {
      hide();
      return;
    }
    const loop = frameLoop((dt, elapsed) => {
      const { drawing } = entry;
      const movingAnchor = entry.world ? false : bridge.applyDirector(dt);
      target.frame(dt, elapsed);
      const pace = nextFrame(target, movingAnchor);
      if (pace === 'clear') {
        hide();
        drawing.onRest?.(true);
        return false;
      }
      drawing.onFrame?.();
      publish(renderWorldPicture(target, drawing.photos ?? null, width, height, drawing.under, drawing.clip, drawing.over));
      if (last.current?.lock !== inLockWindow || last.current.ground !== drawing.ground) {
        last.current = { lock: inLockWindow, ground: drawing.ground };
        setSurface(last.current);
      }
      if (typeof pace === 'number') target.parkClock();
      return pace;
    });
    const unsubscribe = bridge.subscribe(loop.wake);
    loop.wake();
    return () => { unsubscribe(); loop.stop(); target.pauseClock(); };
  }, [world, bridge, entry, width, height, publish, inLockWindow]);

  // AppLock keys the host by window so neither a queued write nor a retained
  // picture can travel between an app surface and the opaque native Modal.
  const visible = entry && surface?.lock === covered && covered === inLockWindow ? surface : null;
  const output = (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { backgroundColor: visible?.ground, opacity: visible ? 1 : 0 }]}>
      {visible ? <Canvas style={StyleSheet.absoluteFill}><Picture picture={pictureSV} /></Canvas> : null}
    </View>
  );
  return lockWindow ? lockWindow(output) : output;
}
