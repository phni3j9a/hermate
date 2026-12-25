// The shell owns the only frame loop and Skia surface. A native lock Modal is
// a different Android window; move the output there, never punch through it.
import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { useSharedPicture } from '../../components/useSharedPicture';
import { useAgentWorld, useAgentWorldBridge, useWorldVisibility } from './AgentWorldProvider';
import { frameLoop, nextFrame } from './director';
import { renderWorldPicture } from './renderer';
import { TeamScene } from './scene';
import type { SceneEntry } from './WorldSceneLayer';

interface Surface { lock: boolean; ground?: string; }

export function AgentWorldHost({ lockWindow }: {
  lockWindow?: (surface: React.ReactNode) => React.ReactNode;
}) {
  const { world } = useAgentWorld();
  const bridge = useAgentWorldBridge();
  const { width, height } = useWindowDimensions();
  const { active, covered, browser } = useWorldVisibility();
  const entry = useSyncExternalStore(bridge.subscribe, () => bridge.layers.current(active, covered, browser));
  const { pictureSV, publish, canPublish, discardPending } = useSharedPicture();
  const [surface, setSurface] = useState<Surface | null>(null);
  const last = useRef<Surface | null>(null);
  const inLockWindow = !!lockWindow;
  const clock = useRef<{ last: number | null }>({ last: null });
  const wash = useRef<SceneEntry['drawing']['chatGround']>(undefined);

  useLayoutEffect(() => {
    function hide() {
      discardPending();
      if (!last.current) return;
      last.current = null;
      setSurface(null);
    }
    // A scene may own a dedicated world (Intro) so the shared roster is never touched.
    const target = entry?.world ?? world;
    target.resize(width, height);
    target.setScene(entry?.scene ?? null);
    if (!entry || !!entry.lock !== inLockWindow || width <= 0 || height <= 0) {
      // Focus cleanup and registration can straddle commits. Only a window boundary resets the handoff.
      if (!active || covered || browser || inLockWindow) {
        clock.current = { last: null };
        wash.current = undefined;
      } else clock.current.last = null;
      hide();
      return;
    }
    if (!(entry.scene instanceof TeamScene)) wash.current = undefined;
    const loop = frameLoop((dt, elapsed) => {
      const { drawing } = entry;
      const movingAnchor = entry.world ? false : bridge.applyDirector(dt);
      target.frame(dt, elapsed);
      const pace = nextFrame(target, movingAnchor);
      if (pace === 'clear') {
        wash.current = undefined;
        hide();
        drawing.onRest?.(true);
        return false;
      }
      // Continuous Team and Chat frames have a guaranteed successor. A sleeping scene
      // must submit its last picture even when the UI queue is full.
      if (drawing.captureFrame && (pace === 'active' || pace === 'idle') && !canPublish()) return pace;
      drawing.onFrame?.();
      const onPublish = drawing.captureFrame?.();
      if (drawing.chatGround) wash.current = drawing.chatGround;
      else if (wash.current && (target.matesById.get(wash.current.id)?.e.x ?? 0) <= 0.001) wash.current = undefined;
      publish(renderWorldPicture(target, drawing.photos ?? null, width, height, drawing.under, drawing.clip, drawing.over, wash.current), onPublish);
      if (last.current?.lock !== inLockWindow || last.current.ground !== drawing.ground) {
        last.current = { lock: inLockWindow, ground: drawing.ground };
        setSurface(last.current);
      }
      if (typeof pace === 'number') target.parkClock();
      return pace;
    }, entry.scene.idleFps, clock.current);
    const unsubscribe = bridge.subscribe(loop.wake);
    loop.wake();
    return () => { unsubscribe(); loop.stop(); discardPending(); target.pauseClock(); };
  }, [world, bridge, entry, width, height, publish, canPublish, discardPending, active, covered, browser, inLockWindow]);

  // AppLock keys the host by window so neither a queued write nor a retained
  // picture can travel between an app surface and the opaque native Modal.
  const visible = entry && surface?.lock === covered && covered === inLockWindow ? surface : null;
  // A settled native list keeps the app Canvas warm, never a visible picture or a running clock.
  const warm = !covered && !inLockWindow && !surface && !!entry && !entry.lock;
  const output = (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { backgroundColor: visible?.ground, opacity: visible ? 1 : 0 }]}>
      {visible || warm ? <Canvas style={StyleSheet.absoluteFill}><Picture picture={pictureSV} /></Canvas> : null}
    </View>
  );
  return lockWindow ? lockWindow(output) : output;
}
