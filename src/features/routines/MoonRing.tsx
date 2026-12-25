// The Today screen's moon ring (#249 Polish 3b): the day turns on a large moon arc at the bottom of the screen.
// The shared agent world owns the single Canvas and frame loop; this component only supplies the scene, the full-
// window underlay (sky, moon, ticks, flags, now badge) drawn right before the real Mates, and the horizontal pan.
// MoonScene (pure TS) runs inertia, sky easing and rim placement; paper cards and clock stay in TodayScreen above.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet, View, useWindowDimensions, type LayoutChangeEvent,
} from 'react-native';
import {
  ClipOp, PaintStyle, Skia, StrokeCap,
  type SkCanvas, type SkColor, type SkPaint, type SkPathBuilder, type SkPicture,
} from '@shopify/react-native-skia';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import { faceColors, faceOf } from '../../components';
import { faceKeyOf, readBotMeta } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import { hourGap, type TodayEvent } from '../../hermes/routines/today-timeline';
import { useTheme } from '../../theme';
import { TAU } from '../agent-world';
import { WorldSceneLayer, useAgentWorld } from '../agent-world/react';
import { drawText } from '../memory/starmap/skia-text';
import {
  MoonScene, TAP_BOING, TAP_SMILE, hexRgb, hitMoonEvent, hourAt, moonGeometry, posOf, profileOf, rgbHex,
  rimA, skyTarget, starNight,
  type MoonDayLayout, type MoonRGB,
} from './moon-scene';
import {
  MOON_CRATERS, StablePictureCache, moonGroundKey, moonOverlayKey, moonPalette, safeDispose,
  type MoonPalette,
} from './moon-cache';

interface Look { head: string; rgb: MoonRGB }

export interface MoonRingProps {
  events: readonly TodayEvent[];
  initialHour: number;
  nowHour: number;
  nowMs: number;
  selectedIndex: number;
  moonTop: number;
  bottomPad: number;
  active: boolean;
  profiles: readonly ProfileRow[];
  focusRequest: { hour: number; index?: number } | null;
  nearestNowIndex: number;
  onAwayChange: (away: boolean) => void;
  onSelect: (index: number) => void;
  onHourChange: (hour: number) => void;
}

const INK: MoonRGB = [56, 58, 66];
const WHITE: MoonRGB = [255, 255, 255];
const PAUSED = '#A9ADB8';
const PAUSED_RGB = hexRgb(PAUSED);

const STARS = Array.from({ length: 135 }, (_, i) => {
  const rnd = (k: number) => {
    const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  return { a: rnd(1) * TAU, r: 1.02 + rnd(2) * 1.6, size: 0.65 + rnd(3) * 1.05 };
});
const HOUR_LABELS = Array.from({ length: 8 }, (_, i) => String(i * 3));

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
function sk(rgb: MoonRGB, alpha = 1): SkColor {
  return Float32Array.of(clamp(rgb[0], 0, 255) / 255, clamp(rgb[1], 0, 255) / 255, clamp(rgb[2], 0, 255) / 255, clamp(alpha, 0, 1));
}
const INK_FULL = sk(INK, 1);
const INK_86 = sk(INK, 0.86);
const INK_78 = sk(INK, 0.78);
const WHITE_FULL = sk(WHITE, 1);

// Dynamic colours are written into one buffer and handed to Paint.setColor, which copies
// synchronously; drawText/label callers use the immutable constants above.
const COLOR = new Float32Array(4);
function setPaintColor(paint: SkPaint, rgb: MoonRGB, alpha = 1): void {
  COLOR[0] = clamp(rgb[0], 0, 255) / 255;
  COLOR[1] = clamp(rgb[1], 0, 255) / 255;
  COLOR[2] = clamp(rgb[2], 0, 255) / 255;
  COLOR[3] = clamp(alpha, 0, 1);
  paint.setColor(COLOR);
}

function label(canvas: SkCanvas, text: string, x: number, y: number, size: number, color: SkColor) {
  drawText(canvas, text, x, y, { size, weight: '700', color, align: 'center', baseline: 'middle' });
}

let sharedPaint: SkPaint | null = null;
function paintOf(): SkPaint {
  if (!sharedPaint) {
    sharedPaint = Skia.Paint();
    sharedPaint.setAntiAlias(true);
  }
  return sharedPaint;
}

let sharedBuilder: SkPathBuilder | null = null;
function builderOf(): SkPathBuilder {
  if (!sharedBuilder) sharedBuilder = Skia.PathBuilder.Make();
  return sharedBuilder;
}

interface MoonOverlay {
  cx: number;
  cy: number;
  R: number;
  clearBottom: number;
  rot: number;
  selectedIndex: number;
  nowHour: number;
  nowMs: number;
  lineWhite: boolean;
  events: readonly TodayEvent[];
  layout: MoonDayLayout;
  looks: ReadonlyMap<string, Look>;
  palette: MoonPalette;
}

/** Mock hm(): hour + 5-minute-rounded minute, wrapped at midnight. */
function formatHourText(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const m = Math.round(h * 60) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** Moon disc, craters, ticks/numbers, same-time arcs, flags and the now badge, without the twinkling star field. */
function drawMoonOverlay(canvas: SkCanvas, paint: SkPaint, o: MoonOverlay): void {
  const { cx, cy, R, clearBottom, rot, selectedIndex, events: evs, looks: lks, palette, layout } = o;
  paint.setStyle(PaintStyle.Fill);
  paint.setAlphaf(1);

  // Moon disc (clipped) with limb highlight and rotating precomputed craters.
  canvas.save();
  const disc = Skia.Path.Circle(cx, cy, R);
  setPaintColor(paint, palette.moon);
  canvas.drawCircle(cx, cy, R, paint);
  canvas.clipPath(disc, ClipOp.Intersect, true);
  setPaintColor(paint, palette.moonLight);
  canvas.drawCircle(cx - R * 0.055, cy - R * 0.01, R, paint);
  const base = (-rot / 24) * TAU;
  const cosBase = Math.cos(base), sinBase = Math.sin(base);
  for (const c of MOON_CRATERS) {
    const x = cx + (c.ox * cosBase - c.oy * sinBase) * R;
    const y = cy + (c.ox * sinBase + c.oy * cosBase) * R;
    const s = c.size * R;
    setPaintColor(paint, palette.crater);
    canvas.drawCircle(x, y, s, paint);
    setPaintColor(paint, palette.craterLight);
    canvas.drawCircle(x + s * 0.14, y + s * 0.18, s * 0.8, paint);
  }
  canvas.restore();
  safeDispose(disc);

  // 24 ticks and the 8 three-hour numbers, only on the visible arc around the top.
  // Labels that would collide with the current-time badge are skipped.
  const nowA = (hourGap(posOf(layout, o.nowHour), rot) / 24) * TAU;
  const free = (a: number) => Math.abs(a - nowA) * (R - 38) > 34;
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setColor(INK_78);
  for (let hr = 0; hr < 24; hr++) {
    if (layout.groups.some((g) => g.n > 1 && g.h === hr)) continue;
    const a = (hourGap(posOf(layout, hr), rot) / 24) * TAU;
    if (Math.abs(a) > 1.5 || cy - (R - 38) * Math.cos(a) + 12 > clearBottom) continue;
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((a * 180) / Math.PI, 0, 0);
    paint.setStrokeWidth(hr % 3 === 0 ? 3 : 2);
    canvas.drawLine(0, -R + 9, 0, -R + (hr % 3 === 0 ? 19 : 14), paint);
    if (hr % 3 === 0 && free(a)) label(canvas, HOUR_LABELS[hr / 3], 0, -R + 38, 13, INK_86);
    canvas.restore();
  }

  // Same-time occurrences share one 5 dp arc across their allocated slots and one centred time.
  for (const g of layout.groups) {
    if (g.n < 2) continue;
    const w = ((g.b - g.a) / 24) * TAU;
    const a = (hourGap((g.a + g.b) / 2, rot) / 24) * TAU;
    if (Math.abs(a) - w / 2 > 1.5) continue;
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((a * 180) / Math.PI, 0, 0);
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeCap(StrokeCap.Round);
    paint.setStrokeWidth(5);
    paint.setColor(INK_78);
    const arcR = R - 17;
    if (arcR > 0) {
      const deg = (w * 180) / Math.PI;
      canvas.drawArc(Skia.XYWHRect(-arcR, -arcR, arcR * 2, arcR * 2), -90 - deg / 2, deg, false, paint);
    }
    if (free(a)) label(canvas, formatHourText(g.h), 0, -R + 43, 13, INK_86);
    canvas.restore();
  }

  // Flags sit at each occurrence's own laid-out position with the mock rimA correction.
  // Past (or paused) filled, future outlined in the agent's colour; always draw the selected flag last.
  const flagOrder: number[] = [];
  for (const idx of layout.order) if (idx !== selectedIndex) flagOrder.push(idx);
  if (selectedIndex >= 0 && selectedIndex < evs.length) flagOrder.push(selectedIndex);
  for (const i of flagOrder) {
    const ev = evs[i];
    if (!ev) continue;
    const a = rimA(layout.p[i], rot, R);
    if (Math.abs(a) > 1.6) continue;
    const job = ev.routine;
    const paused = !job.enabled && job.state !== 'completed';
    const hue = paused ? PAUSED_RGB : lks.get(profileOf(ev))?.rgb ?? PAUSED_RGB;
    const past = ev.at <= o.nowMs;
    const selected = i === selectedIndex;
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((a * 180) / Math.PI + 0.7, 0, 0);
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeCap(StrokeCap.Round);
    paint.setStrokeWidth(selected ? 3.2 : 2.6);
    setPaintColor(paint, o.lineWhite ? WHITE : INK, 0.85);
    const y = -R;
    canvas.drawLine(0, y + 3, 0, y - 28, paint);
    const tip = selected ? 19 : 17;
    const flag = builderOf()
      .moveTo(1, y - 28)
      .lineTo(tip, y - 22.5)
      .lineTo(1, y - 16)
      .close()
      .detach();
    if (past || paused) {
      paint.setStyle(PaintStyle.Fill);
      paint.setAlphaf(1);
      setPaintColor(paint, hue);
      canvas.drawPath(flag, paint);
    } else {
      paint.setStyle(PaintStyle.Fill);
      paint.setAlphaf(1);
      setPaintColor(paint, WHITE);
      canvas.drawPath(flag, paint);
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(2.2);
      setPaintColor(paint, hue);
      canvas.drawPath(flag, paint);
    }
    safeDispose(flag);
    canvas.restore();
  }

  // Current-time badge inside the rim.
  if (Math.abs(nowA) < 1.5 && cy - (R - 62) * Math.cos(nowA) + 26 <= clearBottom) {
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((nowA * 180) / Math.PI, 0, 0);
    const y = -R + 50;
    paint.setStyle(PaintStyle.Fill);
    paint.setAlphaf(1);
    paint.setColor(INK_FULL);
    const pointer = builderOf()
      .moveTo(-6, y)
      .lineTo(0, y - 9)
      .lineTo(6, y)
      .close()
      .detach();
    canvas.drawPath(pointer, paint);
    safeDispose(pointer);
    canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(-23, y - 1, 46, 25), 12.5, 12.5), paint);
    label(canvas, '現在', 0, y + 12, 13, WHITE_FULL);
    canvas.restore();
  }
  paint.setAlphaf(1);
  paint.setStyle(PaintStyle.Fill);
}

export function MoonRing({
  events, initialHour, nowHour, nowMs, selectedIndex, moonTop, bottomPad, active, profiles, focusRequest,
  onSelect, onHourChange, nearestNowIndex, onAwayChange,
}: MoonRingProps) {
  const { theme } = useTheme();
  const { world, invalidate } = useAgentWorld();
  const { width: winW, height: winH } = useWindowDimensions();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const rootRef = useRef<React.ComponentRef<typeof View>>(null);

  const onSelectRef = useRef(onSelect); onSelectRef.current = onSelect;
  const onHourChangeRef = useRef(onHourChange); onHourChangeRef.current = onHourChange;
  const nowHourRef = useRef(nowHour); nowHourRef.current = nowHour;
  const nowMsRef = useRef(nowMs); nowMsRef.current = nowMs;
  const bottomPadRef = useRef(bottomPad); bottomPadRef.current = bottomPad;
  const themeRef = useRef(theme); themeRef.current = theme;
  const dimsRef = useRef({ w: winW, h: winH }); dimsRef.current = { w: winW, h: winH };
  const worldRef = useRef(world); worldRef.current = world;

  const geo = useMemo(
    () => moonGeometry(size.w || winW, size.h || winH, moonTop, origin.x, origin.y),
    [size.w, size.h, winW, winH, moonTop, origin.x, origin.y],
  );

  const looks = useMemo(() => {
    const map = new Map<string, Look>();
    for (const ev of events) {
      const profile = profileOf(ev);
      if (!profile || map.has(profile)) continue;
      const row: ProfileRow = profiles.find((p) => p.name === profile) ?? { name: profile, path: '' };
      const meta = readBotMeta(row);
      const face = faceOf(faceKeyOf(row, meta));
      const head = faceColors(face, theme, meta.color).head;
      map.set(profile, { head, rgb: hexRgb(head) });
    }
    return map;
  }, [events, profiles, theme]);
  const looksRef = useRef(looks); looksRef.current = looks;

  const namesKey = [...new Set(events.map(profileOf).filter(Boolean))].join('\u0000');
  const names = useMemo(() => (namesKey ? namesKey.split('\u0000') : []), [namesKey]);

  const sceneRef = useRef<MoonScene | null>(null);
  if (!sceneRef.current) {
    sceneRef.current = new MoonScene({
      events, selectedIndex, initialHour, geometry: geo, theme,
      onSelect: (i) => onSelectRef.current(i),
      onHourChange: (h) => onHourChangeRef.current(h),
    });
  }
  const scene = sceneRef.current;

  // A whole arc can share the same wall-clock hour. Notify React only at threshold crossings.
  const lastAway = useRef<boolean | null>(null);
  const syncAway = useCallback(() => {
    const goal = scene.layout.p[nearestNowIndex];
    const away = goal !== undefined && Math.abs(hourGap(goal, scene.rot)) >= 0.3;
    if (away === lastAway.current) return;
    lastAway.current = away;
    onAwayChange(away);
  }, [scene, nearestNowIndex, onAwayChange]);

  const overlayCacheRef = useRef<StablePictureCache<SkPicture> | null>(null);
  const overlayCache = overlayCacheRef.current ?? (overlayCacheRef.current = new StablePictureCache<SkPicture>());
  const paletteRef = useRef<{ key: string; palette: MoonPalette } | null>(null);

  useLayoutEffect(() => {
    scene.setEvents(events);
    invalidate();
  }, [events, scene, invalidate]);

  useLayoutEffect(() => {
    scene.setSelection(selectedIndex);
    invalidate();
  }, [selectedIndex, scene, invalidate]);

  const lastFocus = useRef<{ hour: number; index?: number } | null>(null);
  useLayoutEffect(() => {
    if (!focusRequest || focusRequest === lastFocus.current) return;
    lastFocus.current = focusRequest;
    if (focusRequest.index != null && focusRequest.index >= 0 && focusRequest.index < scene.events.length) {
      scene.focusIndex(focusRequest.index, world.reducedMotion);
    } else {
      scene.focus(focusRequest.hour, world.reducedMotion);
    }
    invalidate();
  }, [focusRequest, scene, world, invalidate]);

  useLayoutEffect(() => {
    scene.setGeometry(geo);
    invalidate();
  }, [geo, scene, invalidate]);

  useLayoutEffect(() => {
    scene.setTheme(theme);
    invalidate();
  }, [theme, scene, invalidate]);

  useLayoutEffect(() => {
    if (active) invalidate();
  }, [active, looks, nowHour, nowMs, bottomPad, invalidate]);

  // The cached underlay Picture is owned entirely by this component's recorder; drop it on
  // unmount and while inactive so no native recording outlives the layer.
  useEffect(() => () => overlayCache.dispose(), [overlayCache]);
  useEffect(() => {
    if (!active) overlayCache.dispose();
  }, [active, overlayCache]);

  // Full-window underlay drawn right before the shared renderer draws the Mates. Reads refs so the
  // callback never needs to be re-registered per frame; coordinates are window-space (scene.geometry).
  const drawUnder = useCallback((canvas: SkCanvas) => {
    const sc = sceneRef.current;
    if (!sc) return;
    const th = themeRef.current;
    const evs = sc.events;
    const layout = sc.layout;
    const lks = looksRef.current;
    const dim = dimsRef.current;
    if (!(dim.w > 0) || !(dim.h > 0)) return;
    const { cx, cy, R } = sc.geometry;
    const rot = sc.rot;
    const ground = sc.ground;
    const clearBottom = sc.geometry.y + sc.geometry.height - bottomPadRef.current;
    const paint = paintOf();
    paint.setStyle(PaintStyle.Fill);
    paint.setAlphaf(1);

    // Sky: eased/dark-harmonized ground fills the whole window behind the UI.
    setPaintColor(paint, ground);
    canvas.drawRect(Skia.XYWHRect(0, 0, dim.w, dim.h), paint);

    // Night stars twinkle slowly; they rotate with the ring a little slower than the moon.
    const night = starNight(ground);
    if (night > 0.01) {
      const base = (-rot / 24) * TAU;
      const time = worldRef.current.reducedMotion ? 0 : worldRef.current.t;
      setPaintColor(paint, WHITE);
      for (const st of STARS) {
        const q = st.a + base * 0.6;
        const x = cx + Math.cos(q) * R * st.r;
        const y = cy + Math.sin(q) * R * st.r;
        if (x < -4 || x > dim.w + 4 || y < -4 || y > dim.h + 4) continue;
        paint.setAlphaf(night * (0.56 + 0.34 * Math.sin(time + st.a * 9)));
        canvas.drawCircle(x, y, st.size, paint);
      }
      paint.setAlphaf(1);
    }

    const groundKey = moonGroundKey(ground);
    let cachedPalette = paletteRef.current;
    if (!cachedPalette || cachedPalette.key !== groundKey) {
      cachedPalette = { key: groundKey, palette: moonPalette(ground) };
      paletteRef.current = cachedPalette;
    }
    const lineWhite = !!(th.dark || night > 0.65);
    const overlay: MoonOverlay = {
      cx, cy, R, clearBottom, rot,
      selectedIndex: sc.selectedIndex,
      nowHour: nowHourRef.current,
      nowMs: nowMsRef.current,
      lineWhite, events: evs, layout, looks: lks,
      palette: cachedPalette.palette,
    };
    const key = moonOverlayKey({
      width: dim.w, height: dim.h, cx, cy, R, clearBottom, rot, ground,
      lineWhite, selectedIndex: overlay.selectedIndex, nowHour: overlay.nowHour, nowMs: overlay.nowMs,
      events: evs, looks: lks,
    });
    const cached = overlayCache.lookup(key);
    if (cached) {
      canvas.drawPicture(cached);
    } else if (overlayCache.isStable(key)) {
      // Moon, ticks, flags and badge are unchanged since the previous frame: record them once.
      const recorder = Skia.PictureRecorder();
      const rc = recorder.beginRecording(Skia.XYWHRect(0, 0, dim.w, dim.h));
      drawMoonOverlay(rc, paint, overlay);
      const picture = recorder.finishRecordingAsPicture();
      safeDispose(recorder);
      overlayCache.store(key, picture);
      canvas.drawPicture(picture);
    } else {
      drawMoonOverlay(canvas, paint, overlay);
    }
    overlayCache.observe(key);
    paint.setAlphaf(1);
    paint.setStyle(PaintStyle.Fill);
  }, [overlayCache]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!(width > 0) || !(height > 0)) return;
    setSize((prev) => (Math.abs(prev.w - width) < 0.5 && Math.abs(prev.h - height) < 0.5 ? prev : { w: width, h: height }));
    rootRef.current?.measureInWindow((x, y, w, h) => {
      if (!(w > 0) || !(h > 0)) return;
      setOrigin((prev) => (Math.abs(prev.x - x) < 0.5 && Math.abs(prev.y - y) < 0.5 ? prev : { x, y }));
    });
  }, []);

  const pan = usePanGesture({
    runOnJS: true, enabled: active, activeOffsetX: [-6, 6], failOffsetY: [-24, 24], maxPointers: 1,
    onActivate: () => {
      scene.beginDrag();
      invalidate();
    },
    onUpdate: (e) => {
      if (!scene.dragging || !Number.isFinite(e.translationX)) return;
      scene.dragMove(e.translationX);
      invalidate();
    },
    onDeactivate: (e) => {
      if (!scene.dragging) return;
      scene.endDrag(e.canceled ? 0 : e.velocityX, world.reducedMotion);
      invalidate();
    },
    onFinalize: () => {
      if (!scene.dragging) return;
      scene.endDrag(0, world.reducedMotion);
      invalidate();
    },
  });

  // Tap either a rim Mate or its flag: target that occurrence; tapping the selected one boings
  // harder and smiles. Competing with pan keeps drags starting immediately while short taps pick.
  const tap = useTapGesture({
    runOnJS: true,
    enabled: active,
    maxDuration: 450,
    maxDistance: 8,
    onActivate: (e) => {
      const sc = sceneRef.current;
      if (!sc) return;
      const w = worldRef.current;
      const idx = hitMoonEvent(sc.events, sc.layout, sc.geometry, sc.rot, e.absoluteX, e.absoluteY, w.mates);
      if (idx < 0) return;
      const reduced = w.reducedMotion;
      if (idx === sc.selectedIndex) {
        const ev = sc.events[idx];
        const mate = ev ? w.mates.find((m) => m.id === profileOf(ev)) : undefined;
        mate?.boing(TAP_BOING, reduced);
        mate?.smile(TAP_SMILE);
        sc.focusIndex(idx, reduced);
      } else {
        sc.setSelection(idx, true);
        sc.focusIndex(idx, reduced);
        onSelectRef.current(idx);
      }
      invalidate();
    },
  });
  const gesture = useCompetingGestures(tap, pan);

  const ground = rgbHex(skyTarget(hourAt(scene.layout, scene.rot), theme));

  return (
    <View ref={rootRef} style={StyleSheet.absoluteFill} onLayout={onLayout} pointerEvents="box-none">
      {size.w > 0 && size.h > 0 ? (
        <GestureDetector gesture={gesture}>
          <View collapsable={false} accessible={false} style={StyleSheet.absoluteFill}>
            <WorldSceneLayer
              active={active}
              scene={scene}
              profiles={profiles}
              extraNames={names}
              ground={ground}
              under={drawUnder}
              onFrame={syncAway}
            />
          </View>
        </GestureDetector>
      ) : null}
    </View>
  );
}
