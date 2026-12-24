// The Today screen's moon ring: one day on a large moon arc at the bottom of the screen. A horizontal drag turns
// the day (sky, stars, flags, current badge, clock and the selected card follow). Release coasts with a projected
// target and settles on the nearest occurrence with a spring; reduced motion snaps at once and stops twinkle;
// the loop stops while the screen/app is not active. Drawn with Skia PictureRecorder, faces are real BotAvatars.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import {
  Canvas, ClipOp, PaintStyle, Picture, Skia, StrokeCap,
  type SkCanvas, type SkColor, type SkPaint, type SkPicture,
} from '@shopify/react-native-skia';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { faceColors, faceOf, useReducedMotion } from '../../components';
import { faceKeyOf, readBotMeta } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import { hourGap, nearestEventIndex, skyColor, type TodayEvent } from '../../hermes/routines/today-timeline';
import { luminance, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { drawText } from '../memory/starmap/skia-text';

type RGB = readonly [number, number, number];

interface Look { row: ProfileRow; head: string }

interface MoonScene {
  w: number; h: number; cx: number; cy: number; R: number;
  rot: number; time: number; events: readonly TodayEvent[]; selectedIndex: number;
  nowMs: number; nowHour: number; looks: ReadonlyMap<string, Look>;
}

interface RingState {
  /** Unwrapped hours (can go past 0/24 while spinning); display uses mod 24. */
  rot: number;
  /** Hours per second. */
  v: number;
  /** Unwrapped target hour while animating, or null. */
  goal: number | null;
  dragging: boolean;
  /** True while a prev/next / list tap animates: suppress nearest-event selection reports. */
  programmatic: boolean;
  time: number;
  lastFrame: number;
  focus: number;
  bucket: number;
}

export interface MoonRingProps {
  events: readonly TodayEvent[];
  initialHour: number;
  nowHour: number;
  nowMs: number;
  selectedIndex: number;
  moonTop: number;
  resetKey: string;
  active: boolean;
  profiles: readonly ProfileRow[];
  focusRequest: { hour: number; seq: number } | null;
  onSelect: (index: number) => void;
  onHourChange: (hour: number) => void;
}

const TAU = Math.PI * 2;
const INK: RGB = [56, 58, 66];
const WHITE: RGB = [255, 255, 255];
const PAUSED = '#A9ADB8';
const SPRING_K = 52;
const SPRING_C = 14;
const TWINKLE_MS = 70;

const STARS = Array.from({ length: 70 }, (_, i) => {
  const rnd = (k: number) => {
    const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  return { a: rnd(1) * TAU, r: 1.02 + rnd(2) * 1.6, size: 0.5 + rnd(3) * 0.85 };
});
const CRATERS = Array.from({ length: 26 }, (_, i) => ({
  a: i * 2.4,
  r: (96 + (i * 67) % 128) / 292,
  size: (7 + (i * 13) % 22) / 292,
}));

const mod24 = (h: number) => ((h % 24) + 24) % 24;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ringRadius = (w: number) => Math.min(Math.max(w * 0.72, 240), 460);
const profileOf = (ev: TodayEvent) => ev.profile ?? ev.routine.profile ?? ev.routine.bot ?? '';

function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return INK;
  return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
}
function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function sk(rgb: RGB, alpha = 1): SkColor {
  return Float32Array.of(clamp(rgb[0], 0, 255) / 255, clamp(rgb[1], 0, 255) / 255, clamp(rgb[2], 0, 255) / 255, clamp(alpha, 0, 1));
}
function skHex(hex: string, alpha = 1): SkColor {
  return sk(hexToRgb(hex), alpha);
}

function label(canvas: SkCanvas, text: string, x: number, y: number, size: number, color: SkColor, baseline: 'middle' | 'alphabetic' = 'middle') {
  drawText(canvas, text, x, y, { size, weight: '700', color, align: 'center', baseline });
}

function recordPicture(scene: MoonScene): SkPicture {
  const { w, h, cx, cy, R, rot, time, events, selectedIndex, nowMs, nowHour, looks } = scene;
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, w, h));
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setStyle(PaintStyle.Fill);
  paint.setAlphaf(1);

  const skyHex = skyColor(rot);
  const sky = hexToRgb(skyHex);
  paint.setColor(sk(sky));
  canvas.drawRect(Skia.XYWHRect(0, 0, w, h), paint);

  // Night stars twinkle slowly; they rotate with the ring a little slower than the moon.
  const night = clamp((0.52 - luminance(skyHex)) / 0.25, 0, 1);
  if (night > 0.01) {
    const base = (-rot / 24) * TAU;
    paint.setColor(sk(WHITE));
    for (const st of STARS) {
      const q = st.a + base * 0.6;
      const x = cx + Math.cos(q) * R * st.r;
      const y = cy + Math.sin(q) * R * st.r;
      if (x < -4 || x > w + 4 || y < -4 || y > h + 4) continue;
      paint.setAlphaf(night * (0.45 + 0.35 * Math.sin(time + st.a * 9)));
      canvas.drawCircle(x, y, st.size, paint);
    }
    paint.setAlphaf(1);
  }

  // Moon disc (clipped) with limb highlight and rotating craters.
  const moon = mixRgb([200, 203, 210], sky, 0.28);
  const moonLight = mixRgb([246, 246, 248], sky, 0.1);
  const crater = mixRgb([224, 226, 231], sky, 0.1);
  const craterLight = mixRgb([233, 235, 239], sky, 0.1);
  canvas.save();
  const disc = Skia.Path.Circle(cx, cy, R);
  paint.setColor(sk(moon));
  canvas.drawCircle(cx, cy, R, paint);
  canvas.clipPath(disc, ClipOp.Intersect, true);
  paint.setColor(sk(moonLight));
  canvas.drawCircle(cx - R * 0.055, cy - R * 0.01, R, paint);
  const base = (-rot / 24) * TAU;
  for (const c of CRATERS) {
    const q = c.a + base;
    const x = cx + Math.sin(q) * c.r * R;
    const y = cy - Math.cos(q) * c.r * R;
    const s = c.size * R;
    paint.setColor(sk(crater));
    canvas.drawCircle(x, y, s, paint);
    paint.setColor(sk(craterLight));
    canvas.drawCircle(x + s * 0.14, y + s * 0.18, s * 0.8, paint);
  }
  canvas.restore();

  // 24 ticks and the 3-hour numbers, only on the visible arc around the top.
  const ink = sk(INK, 0.78);
  const inkSolid = sk(INK, 1);
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setColor(ink);
  for (let hr = 0; hr < 24; hr++) {
    const a = (hourGap(hr, rot) / 24) * TAU;
    if (Math.abs(a) > 1.55) continue;
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((a * 180) / Math.PI, 0, 0);
    paint.setStrokeWidth(hr % 3 === 0 ? 3 : 2);
    canvas.drawLine(0, -R + 9, 0, -R + (hr % 3 === 0 ? 19 : 14), paint);
    if (hr % 3 === 0) label(canvas, String(hr), 0, -R + 38, 13, sk(INK, 0.86));
    canvas.restore();
  }

  // Flags: past (or paused) filled, future outlined in the agent's colour; the selected one a little larger.
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const a = (hourGap(ev.hour, rot) / 24) * TAU;
    if (Math.abs(a) > 1.6) continue;
    const job = ev.routine;
    const paused = !job.enabled && job.state !== 'completed';
    const hue = paused ? PAUSED : looks.get(profileOf(ev))?.head ?? PAUSED;
    const past = ev.at <= nowMs;
    const selected = i === selectedIndex;
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((a * 180) / Math.PI + 0.7, 0, 0);
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeCap(StrokeCap.Round);
    paint.setStrokeWidth(selected ? 3.2 : 2.6);
    paint.setColor(sk(INK, 0.85));
    canvas.drawLine(0, -R + 3, 0, -R - 24, paint);
    const tip = selected ? 19 : 15;
    const flag = Skia.PathBuilder.Make().moveTo(1, -R - 24).lineTo(tip, -R - 19).lineTo(1, -R - 13).close().detach();
    paint.setAlphaf(1);
    if (past || paused) {
      paint.setStyle(PaintStyle.Fill);
      paint.setColor(skHex(hue));
      canvas.drawPath(flag, paint);
    } else {
      paint.setStyle(PaintStyle.Fill);
      paint.setColor(sk(WHITE));
      canvas.drawPath(flag, paint);
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(2);
      paint.setColor(skHex(hue));
      canvas.drawPath(flag, paint);
    }
    canvas.restore();
  }

  // Current-time badge inside the rim.
  const nowA = (hourGap(nowHour, rot) / 24) * TAU;
  if (Math.abs(nowA) < 1.5) {
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((nowA * 180) / Math.PI, 0, 0);
    const y = -R + Math.min(52, R * 0.18);
    paint.setStyle(PaintStyle.Fill);
    paint.setAlphaf(1);
    paint.setColor(inkSolid);
    const pointer = Skia.PathBuilder.Make().moveTo(-6, y).lineTo(0, y - 9).lineTo(6, y).close().detach();
    canvas.drawPath(pointer, paint);
    canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(-23, y - 1, 46, 25), 12.5, 12.5), paint);
    label(canvas, '現在', 0, y + 12, 13, sk(WHITE));
    canvas.restore();
  }

  const picture = recorder.finishRecordingAsPicture();
  recorder.dispose();
  return picture;
}

const Avatar = React.memo(BotAvatar);

export function MoonRing({
  events, initialHour, nowHour, nowMs, selectedIndex, moonTop, resetKey, active, profiles, focusRequest,
  onSelect, onHourChange,
}: MoonRingProps) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [picture, setPicture] = useState<SkPicture | null>(null);
  useEffect(() => () => picture?.dispose(), [picture]);

  const state = useRef<RingState>({
    rot: initialHour, v: 0, goal: null, dragging: false, programmatic: false,
    time: 0, lastFrame: 0, focus: -1, bucket: -1,
  });
  const activeRef = useRef(active);
  const reducedRef = useRef(reduced);
  const dragStart = useRef<{ rot: number } | null>(null);
  const invalidateRef = useRef<() => void>(() => {});

  const looks = useMemo(() => {
    const map = new Map<string, Look>();
    const used = new Set<string>(events.map(profileOf));
    if (selectedIndex >= 0 && events[selectedIndex]) used.add(profileOf(events[selectedIndex]));
    for (const profile of used) {
      const row: ProfileRow = profiles.find((p) => p.name === profile) ?? { name: profile, path: '' };
      const meta = readBotMeta(row);
      const face = faceOf(faceKeyOf(row, meta));
      const { head } = faceColors(face, theme, meta.color);
      map.set(profile, { row, head });
    }
    return map;
  }, [events, profiles, selectedIndex, theme]);

  const propsRef = useRef({
    events, nowHour, nowMs, selectedIndex, moonTop, looks, w: size.w, h: size.h,
    onSelect, onHourChange,
  });
  propsRef.current = { events, nowHour, nowMs, selectedIndex, moonTop, looks, w: size.w, h: size.h, onSelect, onHourChange };
  activeRef.current = active;
  reducedRef.current = reduced;

  const report = useCallback(() => {
    const s = state.current;
    const p = propsRef.current;
    if (!p.events.length) {
      s.focus = -1;
      return;
    }
    const modRot = mod24(s.rot);
    const bucket = Math.round(modRot * 12);
    if (bucket !== s.bucket) {
      s.bucket = bucket;
      p.onHourChange(modRot);
    }
    const idx = nearestEventIndex(p.events, modRot);
    if (s.programmatic) {
      s.focus = idx;
      return;
    }
    if (idx !== s.focus) {
      s.focus = idx;
      if (idx >= 0) p.onSelect(idx);
    }
  }, []);

  // One rAF loop for the lifetime of the component; it runs only while active and either moving or at night.
  useEffect(() => {
    let raf = 0;
    let pending = true;
    let lastDraw = 0;
    let disposed = false;

    function draw() {
      const p = propsRef.current;
      if (!(p.w > 0 && p.h > 0)) return;
      const R = ringRadius(p.w);
      const cx = p.w / 2;
      const cy = p.moonTop + R;
      const next = recordPicture({
        w: p.w, h: p.h, cx, cy, R,
        rot: mod24(state.current.rot), time: state.current.time,
        events: p.events, selectedIndex: p.selectedIndex, nowMs: p.nowMs, nowHour: p.nowHour, looks: p.looks,
      });
      if (!disposed) setPicture(next);
    }

    function frame(ts: number) {
      raf = 0;
      if (disposed || !activeRef.current) return;
      const s = state.current;
      const interacting = s.dragging || s.goal !== null;
      if (!interacting && !pending && ts - lastDraw < TWINKLE_MS) {
        raf = requestAnimationFrame(frame);
        return;
      }
      pending = false;
      const dt = s.lastFrame ? Math.min(0.034, Math.max(0.001, (ts - s.lastFrame) / 1000)) : 1 / 60;
      s.lastFrame = ts;
      if (!s.dragging && s.goal !== null) {
        if (reducedRef.current) {
          s.rot = s.goal;
          s.v = 0;
          s.goal = null;
          s.programmatic = false;
        } else {
          const gap = s.goal - s.rot;
          s.v += (gap * SPRING_K - s.v * SPRING_C) * dt;
          s.rot += s.v * dt;
          if (Math.abs(s.goal - s.rot) < 0.0025 && Math.abs(s.v) < 0.02) {
            s.rot = s.goal;
            s.v = 0;
            s.goal = null;
            s.programmatic = false;
          }
        }
      }
      if (!reducedRef.current) s.time += dt;
      report();
      draw();
      lastDraw = ts;
      const night = clamp((0.52 - luminance(skyColor(mod24(s.rot)))) / 0.25, 0, 1);
      const twinkle = activeRef.current && !reducedRef.current && night > 0.02;
      if (s.dragging || s.goal !== null || twinkle) raf = requestAnimationFrame(frame);
      else s.lastFrame = 0;
    }

    function schedule(force = false) {
      if (force) pending = true;
      if (!activeRef.current || raf) return;
      raf = requestAnimationFrame(frame);
    }

    invalidateRef.current = () => schedule(true);
    report();
    if (activeRef.current) schedule(true);
    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      invalidateRef.current = () => {};
    };
  }, [report]);

  // Resume / stop with focus/app visibility.
  useEffect(() => {
    if (active) {
      invalidateRef.current();
    } else {
      const s = state.current;
      if (s.dragging) {
        s.dragging = false;
        s.v = 0;
      }
    }
  }, [active]);

  // Reduced motion: finish any animation at once and stop the twinkle loop on the next frame.
  useEffect(() => {
    const s = state.current;
    if (reduced && s.goal !== null) {
      s.rot = s.goal;
      s.goal = null;
      s.programmatic = false;
      s.v = 0;
    }
    invalidateRef.current();
  }, [reduced]);

  // Another day: go back to now.
  const resetRef = useRef(resetKey);
  useEffect(() => {
    if (resetRef.current === resetKey) return;
    resetRef.current = resetKey;
    const s = state.current;
    const p = propsRef.current;
    s.rot = p.nowHour;
    s.v = 0;
    s.goal = null;
    s.programmatic = false;
    s.focus = -1;
    s.bucket = -1;
    s.lastFrame = 0;
    s.time = 0;
    invalidateRef.current();
  }, [resetKey]);

  // A prev/next, "now" or day-list pick: turn to that event's hour.
  const focusSeq = useRef(0);
  useEffect(() => {
    if (!focusRequest || focusRequest.seq === focusSeq.current) return;
    focusSeq.current = focusRequest.seq;
    const s = state.current;
    const p = propsRef.current;
    if (!p.events.length) return;
    const delta = hourGap(focusRequest.hour, mod24(s.rot));
    const target = s.rot + delta;
    const targetIdx = nearestEventIndex(p.events, focusRequest.hour);
    if (Math.abs(delta) < 0.0005) {
      s.v = 0;
      s.goal = null;
      s.programmatic = false;
      s.focus = targetIdx;
      invalidateRef.current();
      return;
    }
    if (reducedRef.current) {
      s.rot = target;
      s.v = 0;
      s.goal = null;
      s.programmatic = false;
      s.focus = targetIdx;
      s.bucket = -1;
      s.lastFrame = 0;
      invalidateRef.current();
      return;
    }
    s.programmatic = true;
    s.goal = target;
    s.v = 0;
    s.lastFrame = 0;
    invalidateRef.current();
  }, [focusRequest]);

  // Redraw on prop/size changes.
  useEffect(() => {
    invalidateRef.current();
  }, [events, selectedIndex, nowMs, nowHour, moonTop, size.w, size.h, profiles, theme]);

  const finishDrag = useCallback((velocityX: number, cancelled: boolean) => {
    const s = state.current;
    if (!s.dragging) return;
    s.dragging = false;
    dragStart.current = null;
    const eventsNow = propsRef.current.events;
    if (!eventsNow.length) {
      s.v = 0;
      s.goal = null;
      s.programmatic = false;
      invalidateRef.current();
      return;
    }
    const arc = (ringRadius(propsRef.current.w) * TAU) / 24;
    const v = cancelled || !Number.isFinite(velocityX) ? 0 : -(velocityX / arc);
    if (reducedRef.current) {
      const idx = nearestEventIndex(eventsNow, mod24(s.rot));
      s.rot = s.rot + hourGap(eventsNow[idx].hour, mod24(s.rot));
      s.v = 0;
      s.goal = null;
      s.programmatic = false;
      s.lastFrame = 0;
      invalidateRef.current();
      return;
    }
    s.v = clamp(v, -30, 30);
    const projection = s.rot + s.v / 3.2;
    const projMod = mod24(projection);
    const idx = nearestEventIndex(eventsNow, projMod);
    s.goal = projection + hourGap(eventsNow[idx].hour, projMod);
    s.programmatic = false;
    invalidateRef.current();
  }, []);

  const pan = usePanGesture({
    runOnJS: true,
    enabled: active,
    activeOffsetX: [-6, 6],
    failOffsetY: [-24, 24],
    maxPointers: 1,
    onActivate: () => {
      const s = state.current;
      s.dragging = true;
      s.v = 0;
      s.goal = null;
      s.programmatic = false;
      dragStart.current = { rot: s.rot };
      invalidateRef.current();
    },
    onUpdate: (e) => {
      const s = state.current;
      const start = dragStart.current;
      if (!start) return;
      const arc = (ringRadius(propsRef.current.w) * TAU) / 24;
      const dx = Number.isFinite(e.translationX) ? e.translationX : 0;
      s.rot = start.rot - dx / arc;
      s.v = Number.isFinite(e.velocityX) ? -(e.velocityX / arc) : 0;
      invalidateRef.current();
    },
    onDeactivate: (e) => finishDrag(Number.isFinite(e.velocityX) ? e.velocityX : 0, false),
    onFinalize: () => {
      if (state.current.dragging) finishDrag(0, true);
    },
  });

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!(width > 0) || !(height > 0)) return;
    setSize((prev) => (Math.abs(prev.w - width) < 0.5 && Math.abs(prev.h - height) < 0.5 ? prev : { w: width, h: height }));
  }, []);

  // Real faces sit on the rim, just left of each flag so the flag stays visible; the selected agent's face is larger.
  const faces: React.ReactNode[] = [];
  if (size.w > 0 && size.h > 0 && events.length) {
    const rot = mod24(state.current.rot);
    const R = ringRadius(size.w);
    const cx = size.w / 2;
    const cy = moonTop + R;
    const selectedProfile = selectedIndex >= 0 && events[selectedIndex] ? profileOf(events[selectedIndex]) : null;
    const nearestByAgent = new Map<string, number>();
    events.forEach((ev, i) => {
      const profile = profileOf(ev);
      const prev = nearestByAgent.get(profile);
      if (prev === undefined || Math.abs(hourGap(ev.hour, rot)) < Math.abs(hourGap(events[prev].hour, rot))) {
        nearestByAgent.set(profile, i);
      }
    });
    const groups = new Map<number, string[]>();
    for (const [profile, idx] of nearestByAgent) {
      const list = groups.get(idx) ?? [];
      list.push(profile);
      groups.set(idx, list);
    }
    const placed: { profile: string; x: number; y: number; faceSize: number; selected: boolean }[] = [];
    for (const [idx, list] of groups) {
      const angle = (hourGap(events[idx].hour, rot) / 24) * TAU;
      if (Math.abs(angle) > 1.55) continue;
      list.sort((a, b) => Number(a === selectedProfile) - Number(b === selectedProfile));
      let cursor = 6;
      for (const profile of list) {
        const selected = profile === selectedProfile;
        const faceSize = selected ? 52 : 30;
        const localX = -(cursor + faceSize / 2);
        cursor += faceSize + 4;
        const x = cx + Math.sin(angle) * R + Math.cos(angle) * localX;
        const y = cy - Math.cos(angle) * R + Math.sin(angle) * localX;
        placed.push({ profile, x, y, faceSize, selected });
      }
    }
    placed.sort((a, b) => Number(a.selected) - Number(b.selected));
    for (const face of placed) {
      const look = looks.get(face.profile);
      if (!look) continue;
      faces.push(
        <View key={face.profile} pointerEvents="none"
          style={{ position: 'absolute', left: face.x - face.faceSize / 2, top: face.y - face.faceSize / 2, width: face.faceSize, height: face.faceSize }}>
          <Avatar row={look.row} size={face.faceSize} />
        </View>,
      );
    }
  }

  return (
    <View style={StyleSheet.absoluteFill} onLayout={onLayout} pointerEvents="box-none">
      {size.w > 0 && size.h > 0 ? (
        <GestureDetector gesture={pan}>
          <View collapsable={false} accessible={false} style={StyleSheet.absoluteFill}>
            <Canvas pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={{ width: size.w, height: size.h }}>
              {picture ? <Picture picture={picture} /> : null}
            </Canvas>
            {faces}
          </View>
        </GestureDetector>
      ) : null}
    </View>
  );
}
