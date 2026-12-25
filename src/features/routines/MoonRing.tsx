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
import { hourGap, nearestEventIndex, skyColor, todaySky, type TodayEvent } from '../../hermes/routines/today-timeline';
import { luminance, useTheme, type Theme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { drawText } from '../memory/starmap/skia-text';

type RGB = readonly [number, number, number];

interface Look { row: ProfileRow; head: string }

interface MoonScene {
  theme: Theme; bottomPad: number;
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
  lastFrame: number;
  bucket: number;
}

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
  focusRequest: { hour: number } | null;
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

const STARS = Array.from({ length: 135 }, (_, i) => {
  const rnd = (k: number) => {
    const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  return { a: rnd(1) * TAU, r: 1.02 + rnd(2) * 1.6, size: 0.65 + rnd(3) * 1.05 };
});
const CRATERS = Array.from({ length: 26 }, (_, i) => ({
  a: i * 2.4,
  r: (96 + (i * 67) % 128) / 292,
  size: (7 + (i * 13) % 22) / 292,
}));

const mod24 = (h: number) => ((h % 24) + 24) % 24;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ringRadius = (w: number) => Math.min(Math.max(w * 0.72, 240), 460);
const profileOf = (ev: TodayEvent) => ev.routine.bot ?? ev.profile ?? '';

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
  const sky = hexToRgb(todaySky(skyHex, scene.theme));
  const clearBottom = h - scene.bottomPad;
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
      paint.setAlphaf(night * (0.56 + 0.34 * Math.sin(time + st.a * 9)));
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
    if (Math.abs(a) > 1.55 || cy - (R - 38) * Math.cos(a) + 12 > clearBottom) continue;
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((a * 180) / Math.PI, 0, 0);
    paint.setStrokeWidth(hr % 3 === 0 ? 3 : 2);
    canvas.drawLine(0, -R + 9, 0, -R + (hr % 3 === 0 ? 19 : 14), paint);
    if (hr % 3 === 0) label(canvas, String(hr), 0, -R + 38, 13, sk(INK, 0.86));
    canvas.restore();
  }

  // Flags: past (or paused) filled, future outlined in the agent's colour; the selected one a little larger.
  // Minute schedules can put hundreds of flags in the same pixels. Always draw the selected flag last.
  let previous = -Infinity;
  for (let n = 0; n <= events.length; n++) {
    if (n === selectedIndex) continue;
    const i = n === events.length ? selectedIndex : n;
    const ev = events[i];
    if (i !== selectedIndex && ev.hour - previous < 0.08) continue;
    previous = ev.hour;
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
    paint.setColor(sk(scene.theme.dark || night > 0.65 ? WHITE : INK, 0.85));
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
  if (Math.abs(nowA) < 1.5 && cy - (R - 62) * Math.cos(nowA) + 26 <= clearBottom) {
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate((nowA * 180) / Math.PI, 0, 0);
    // The mock's pin placement: raised slightly inside the rim so it keeps clear of the bottom controls.
    const y = -R + 50;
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
  if (typeof recorder?.dispose === 'function') recorder.dispose();
  return picture;
}

const Avatar = React.memo(BotAvatar);

export function MoonRing({
  events, initialHour, nowHour, nowMs, selectedIndex, moonTop, bottomPad, active, profiles, focusRequest,
  onSelect, onHourChange,
}: MoonRingProps) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [picture, setPicture] = useState<SkPicture | null>(null);
  useEffect(() => () => { if (typeof picture?.dispose === 'function') picture.dispose(); }, [picture]);

  const state = useRef<RingState>({
    rot: initialHour, v: 0, goal: null, dragging: false, programmatic: false,
    lastFrame: 0, bucket: -1,
  });
  const dragStart = useRef<{ rot: number } | null>(null);
  const invalidateRef = useRef<() => void>(() => {});

  const looks = useMemo(() => {
    const map = new Map<string, Look>();
    const used = new Set<string>(events.map(profileOf));
    for (const profile of used) {
      const row: ProfileRow = profiles.find((p) => p.name === profile) ?? { name: profile, path: '' };
      const meta = readBotMeta(row);
      const face = faceOf(faceKeyOf(row, meta));
      const { head } = faceColors(face, theme, meta.color);
      map.set(profile, { row, head });
    }
    return map;
  }, [events, profiles, theme]);

  const { w, h } = size;
  const R = ringRadius(w);
  const cx = w / 2;
  const cy = moonTop + R;
  const arc = R * TAU / 24;

  // Buttons and list picks retain their exact selection, including ties at the same time.
  useEffect(() => {
    if (!focusRequest) return;
    const s = state.current;
    s.goal = s.rot + hourGap(focusRequest.hour, s.rot);
    s.programmatic = true;
    s.dragging = false;
    s.v = 0;
    invalidateRef.current();
  }, [focusRequest]);

  // Draw only while moving. At rest the night sky alone wakes at a lower rate for twinkling.
  useEffect(() => {
    const s = state.current;
    if (!active || !w || !h) {
      s.dragging = false;
      dragStart.current = null;
      return;
    }
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      clearTimeout(timer);
      if (!raf) raf = requestAnimationFrame(frame);
    }
    function frame(ts: number) {
      raf = 0;
      const dt = s.lastFrame ? Math.min(0.034, (ts - s.lastFrame) / 1000) : 1 / 60;
      s.lastFrame = ts;
      const moving = s.dragging || s.goal !== null;
      if (s.goal !== null) {
        s.v += ((s.goal - s.rot) * SPRING_K - s.v * SPRING_C) * dt;
        s.rot += s.v * dt;
        if (reduced || (Math.abs(s.goal - s.rot) < 0.0025 && Math.abs(s.v) < 0.02)) {
          s.rot = s.goal;
          s.goal = null;
          s.v = 0;
        }
      }
      const rot = mod24(s.rot);
      const bucket = Math.round(rot * 12);
      if (bucket !== s.bucket || (moving && s.goal === null && !s.dragging)) {
        s.bucket = bucket;
        onHourChange(rot);
      }
      const index = moving && !s.programmatic ? nearestEventIndex(events, rot) : selectedIndex;
      if (index !== selectedIndex) onSelect(index);
      setPicture(recordPicture({
        theme, bottomPad, w, h, cx, cy, R, rot, time: reduced ? 0 : ts / 1000,
        events, selectedIndex: index, nowMs, nowHour, looks,
      }));
      if (s.goal !== null) schedule();
      else {
        s.lastFrame = 0;
        if (!reduced && luminance(skyColor(rot)) < 0.52) timer = setTimeout(schedule, TWINKLE_MS);
      }
    }
    invalidateRef.current = schedule;
    schedule();
    return () => {
      invalidateRef.current = () => {};
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [active, reduced, theme, bottomPad, w, h, cx, cy, R, events, looks, selectedIndex, nowMs, nowHour, onSelect, onHourChange]);

  const finishDrag = (velocityX: number) => {
    const s = state.current;
    if (!s.dragging) return;
    s.dragging = false;
    dragStart.current = null;
    s.v = reduced || !Number.isFinite(velocityX) ? 0 : clamp(-velocityX / arc, -30, 30);
    const projection = s.rot + s.v / 3.2;
    const idx = nearestEventIndex(events, projection);
    s.goal = projection + hourGap(events[idx].hour, projection);
    invalidateRef.current();
  };

  const pan = usePanGesture({
    runOnJS: true, enabled: active, activeOffsetX: [-6, 6], failOffsetY: [-24, 24], maxPointers: 1,
    onActivate: () => {
      const s = state.current;
      s.dragging = true;
      s.v = 0;
      s.goal = null;
      s.programmatic = false;
      dragStart.current = { rot: s.rot };
    },
    onUpdate: (e) => {
      if (!dragStart.current || !Number.isFinite(e.translationX)) return;
      state.current.rot = dragStart.current.rot - e.translationX / arc;
      invalidateRef.current();
    },
    onDeactivate: (e) => finishDrag(e.canceled ? 0 : e.velocityX),
    onFinalize: () => finishDrag(0),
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
    const selectedProfile = selectedIndex >= 0 && events[selectedIndex] ? profileOf(events[selectedIndex]) : null;
    const nearestByAgent = new Map<string, number>();
    events.forEach((ev, i) => {
      const profile = profileOf(ev);
      const prev = nearestByAgent.get(profile);
      if (prev === undefined || Math.abs(hourGap(ev.hour, rot)) < Math.abs(hourGap(events[prev].hour, rot))) {
        nearestByAgent.set(profile, i);
      }
    });
    const slots = [...nearestByAgent].sort(([a], [b]) => Number(b === selectedProfile) - Number(a === selectedProfile));
    const offsets = new Map<number, number>();
    for (const [profile, idx] of slots) {
      const hour = events[idx].hour;
      const angle = hourGap(hour, rot) / 24 * TAU;
      if (Math.abs(angle) > 1.55) continue;
      const look = looks.get(profile)!;
      const selected = profile === selectedProfile;
      const faceSize = selected ? 78 : 46;
      const offset = offsets.get(hour) ?? 0;
      offsets.set(hour, offset + faceSize);
      const a = angle - (faceSize * 0.38 + offset) / R;
      const d = R + faceSize * 0.37;
      const x = cx + Math.sin(a) * d;
      const y = cy - Math.cos(a) * d;
      faces.push(
        <View key={profile} pointerEvents="none" style={{ position: 'absolute', zIndex: selected ? 1 : 0, left: x - faceSize / 2,
          top: y - faceSize / 2, transform: [{ rotate: `${a}rad` }] }}>
          <Avatar row={look.row} size={faceSize} />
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
