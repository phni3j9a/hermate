// Skia renderer for the shared AgentWorld (#224 Phase 3).
// Ports Mate.draw()/drawEyes()/drawCrew()/drawPhoto() from design/mock/js/engine.js
// to imperative Skia (PictureRecorder + Picture). Bodies are logical dp coordinates;
// labels stay as React Native views (see TeamView).
import {
  ClipOp, PaintStyle, Skia, StrokeCap, StrokeJoin,
  type SkCanvas, type SkColor, type SkImage, type SkPaint, type SkPath, type SkPathBuilder, type SkPicture,
} from '@shopify/react-native-skia';
import { returningClip } from './chat-scene';
import { clamp, lerp, TAU } from './constants';
import { COS, RING_POINTS, SIN } from './outline';
import type { AgentWorld } from './world';
import type { Mate } from './mate';
import type { Region, RGB } from './types';

const N = RING_POINTS;
// engine.js constants (WHITE is #fafafa, NIGHT is the dark ground, INK/INKN the eye ink).
const WHITE: RGB = [250, 250, 250];
const NIGHT: RGB = [40, 44, 52];
const INK: RGB = [56, 58, 66];
const INKN: RGB = [33, 37, 43];
const TRANSPARENT: SkColor = Float32Array.of(0, 0, 0, 0);

export type WorldPhotos = ReadonlyMap<string, SkImage>;

const mix = (a: RGB, b: RGB, t: number): RGB => [
  lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t),
];

// One PathBuilder and one dynamic colour buffer for the whole renderer. Both are only
// handed to APIs that copy synchronously (detach() consumes the builder; Paint.setColor
// copies the colour), so later reuse cannot change an already-recorded draw.
let sharedBuilder: SkPathBuilder | null = null;
function builderOf(): SkPathBuilder {
  if (!sharedBuilder) sharedBuilder = Skia.PathBuilder.Make();
  return sharedBuilder;
}

const COLOR = new Float32Array(4);
function setColor(paint: SkPaint, c: RGB, a = 1): void {
  COLOR[0] = clamp(c[0], 0, 255) / 255;
  COLOR[1] = clamp(c[1], 0, 255) / 255;
  COLOR[2] = clamp(c[2], 0, 255) / 255;
  COLOR[3] = clamp(a, 0, 1);
  paint.setColor(COLOR);
}

function safeDispose(obj: { dispose?: () => void } | null | undefined): void {
  if (typeof obj?.dispose === 'function') obj.dispose();
}

/** The 96-point quadratic outline (mock Mate.path()); tiny Mates keep a smooth 48-point subset. */
function outlinePath(m: Mate): SkPath {
  const X = m.px, Y = m.py;
  const step = (m.R.x < 42 || m.R.t === 0) && m.e.x < 0.01 ? 2 : 1;
  const b = builderOf();
  const last = N - step;
  b.moveTo((X[last] + X[0]) / 2, (Y[last] + Y[0]) / 2);
  for (let i = 0; i < N; i += step) {
    const j = i === last ? 0 : i + step;
    b.quadTo(X[i], Y[i], (X[i] + X[j]) / 2, (Y[i] + Y[j]) / 2);
  }
  b.close();
  return b.detach();
}

function drawImageFit(canvas: SkCanvas, image: SkImage, left: number, top: number, size: number, alpha: number, paint: SkPaint): void {
  paint.setAlphaf(clamp(alpha, 0, 1));
  canvas.drawImageRect(
    image,
    Skia.XYWHRect(0, 0, Math.max(1, image.width()), Math.max(1, image.height())),
    Skia.XYWHRect(left, top, size, size),
    paint,
  );
  paint.setAlphaf(1);
}

/** Photo clipped to the 96-point body (e < .98) or round in the expanded face (e >= .02). */
function drawPhotoFace(canvas: SkCanvas, m: Mate, world: AgentWorld, image: SkImage, paint: SkPaint): void {
  const e = clamp(m.e.x, 0, 1);
  if (e < 0.02) return;
  const q = 32 * e, { x, y } = world.face;
  const clip = Skia.Path.Circle(x, y, q);
  canvas.save();
  canvas.clipPath(clip, ClipOp.Intersect, true);
  paint.setStyle(PaintStyle.Fill);
  drawImageFit(canvas, image, x - q, y - q, q * 2, e, paint);
  canvas.restore();
  safeDispose(clip);
}

/** Group body: real members' mini outlines + eyes inside (mock Mate.drawCrew()). */
function drawCrew(canvas: SkCanvas, m: Mate, world: AgentWorld, paint: SkPaint): void {
  if (!m.members) return;
  let n = 0;
  for (const id of m.members) if (world.matesById.has(id)) n++;
  if (!n) return;
  const e = clamp(m.e.x, 0, 1), V = m.vis;
  const cx = m.x + m.ox, cy = m.y + m.oy - (m.crewUp ?? 0.16) * V;
  const t = world.t;
  const turn = -Math.PI / 2 + (world.reducedMotion ? 0 : Math.sin(t * 0.5 + m.ph) * 0.08);
  const k = n < 3 ? 0.3 : 0.36;
  const r0 = V * (n > 4 ? 0.21 : n > 3 ? 0.25 : 0.29);
  const r = lerp(r0, n > 4 ? 19 : 23, e);
  const ink = mix(INK, INKN, world.dark.x);
  let i = 0;
  for (const id of m.members) {
    const member = world.matesById.get(id);
    if (!member) continue;
    const a = (i / n) * TAU + turn;
    const wob = world.reducedMotion ? 0 : Math.sin(t * 1.6 + i * 2) * V * 0.012;
    const x = lerp(cx + Math.cos(a) * V * k, world.face.x + (i - (n - 1) / 2) * (n > 4 ? 38 : 50), e);
    const y = lerp(cy + Math.sin(a) * V * k + wob, world.face.y, e);
    i++;

    const b = builderOf();
    for (let j = 0; j < 32; j++) {
      const q = j * 3, p = member.goal[q] * r;
      const px = x + COS[q] * p, py = y + SIN[q] * p;
      if (j) b.lineTo(px, py); else b.moveTo(px, py);
    }
    b.close();
    const path = b.detach();
    paint.setAlphaf(1);
    paint.setStrokeJoin(StrokeJoin.Round);
    paint.setStrokeCap(StrokeCap.Round);
    paint.setStyle(PaintStyle.Fill);
    setColor(paint, member.rgb);
    canvas.drawPath(path, paint);
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeWidth(r * 0.1);
    canvas.drawPath(path, paint);
    safeDispose(path);

    const shut = member.state === 'sleep' || m.dozing;
    const bl = !world.reducedMotion && t - member.blink < 0.14 ? 0.2 : 1;
    const gx = m.gx.x * r * 0.1, gy = m.gy.x * r * 0.08;
    paint.setStyle(PaintStyle.Stroke);
    setColor(paint, ink);
    paint.setStrokeWidth(r * (shut ? 0.12 : 0.2));
    paint.setStrokeCap(StrokeCap.Round);
    for (let s = -1; s <= 1; s += 2) {
      const ex = x + s * r * 0.3;
      if (shut) {
        const eye = builderOf()
          .moveTo(ex - r * 0.14, y)
          .quadTo(ex, y + r * 0.14, ex + r * 0.14, y)
          .detach();
        canvas.drawPath(eye, paint);
        safeDispose(eye);
      } else {
        canvas.drawLine(
          x + s * r * 0.28 + gx, y - r * 0.15 * bl + gy,
          x + s * r * 0.28 + gx, y + r * 0.15 * bl + gy,
          paint,
        );
      }
    }
  }
}

/** Eyes and mouth (mock Mate.drawEyes()) — normal, blink, work, sleep, happy, worry, wide, mouth. */
function drawEyes(canvas: SkCanvas, m: Mate, world: AgentWorld, paint: SkPaint): void {
  const e = clamp(m.e.x, 0, 1), R = m.R.x;
  const [cx, cy] = m.eyeAt(world);
  const k = m.eyeK.x;
  const h = lerp(R * 0.36 * k, world.face.h, e) * (1 + 0.16 * m.wide.x);
  const w = lerp(R * 0.135 * k, world.face.h * 0.36, e) * (1 + 0.1 * m.wide.x) * m.eyeB;
  const gap = lerp(R * 0.27 * k, world.face.gap, e);
  const reach = lerp(R * 0.13, 13, e);
  const ox = m.gx.x * reach, oy = m.gy.x * reach * 0.8;
  const since = world.t - m.blink;
  const bl = !world.reducedMotion && since < 0.16 ? Math.max(0.1, Math.abs(since - 0.08) / 0.08) : 1;
  const hp = clamp(m.happy.x, 0, 1.1);
  const sl = clamp(m.sleep.x, 0, 1.1) * (1 - hp);
  const op = Math.max(0, 1 - hp - sl);
  const baseInk = world.dark.x === 0 ? INK : world.dark.x === 1 ? INKN : mix(INK, INKN, world.dark.x);
  const ink = m.eyeInk ?? (e && world.dark.x ? mix(baseInk, mix(m.tint, WHITE, 0.12), e * world.dark.x) : baseInk);

  canvas.save();
  canvas.translate(cx + ox, cy + oy);
  canvas.rotate((m.rot.x * (1 - e) * 180) / Math.PI, 0, 0);
  paint.setStyle(PaintStyle.Stroke);
  setColor(paint, ink);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setAlphaf(1);
  const straight = hp + sl < 0.01;
  for (let s = -1; s <= 1; s += 2) {
    const near = 1 + m.gx.x * s * 0.07;
    const tall = (h - w) / 2, a = h * 0.36;
    canvas.save();
    canvas.translate(s * gap, 0);
    canvas.rotate((0.12 * op - s * 0.34 * m.worry.x) * 180 / Math.PI, 0, 0);
    canvas.scale(near, (op > 0.5 ? lerp(1, bl, op) : 1) * near);
    paint.setStrokeWidth(Math.max(1.5, w * lerp(0.74, 1, op)));
    const p0x = -a * (hp + sl) * s, p0y = -tall * op + h * 0.12 * hp - h * 0.04 * sl;
    const p1x = 0, p1y = -h * 0.5 * hp + h * 0.3 * sl;
    const p2x = a * (hp + sl) * s, p2y = tall * op + h * 0.12 * hp - h * 0.04 * sl;
    if (straight) {
      canvas.drawLine(p0x, p0y, p2x, p2y, paint);
    } else {
      const path = builderOf()
        .moveTo(p0x, p0y)
        .quadTo(p1x, p1y, p2x, p2y)
        .detach();
      canvas.drawPath(path, paint);
      safeDispose(path);
    }
    canvas.restore();
  }
  canvas.restore();

  const mo = clamp(m.mouth.x, 0, 1.2);
  if (mo > 0.02) {
    const mw = lerp(R * 0.3, 34, e);
    const my = cy + lerp(R * 0.5, world.face.h * 1.5, e);
    const rx = mw * (0.35 + 0.65 * mo), ry = mw * 0.95 * mo;
    paint.setStyle(PaintStyle.Fill);
    setColor(paint, ink);
    paint.setAlphaf(1);
    canvas.drawOval(Skia.XYWHRect(cx - rx, my - ry, rx * 2, ry * 2), paint);
  }
}

/** One body: crescent shadow, photo clip, group crew, eyes/mouth (mock Mate.draw()). */
function drawMate(canvas: SkCanvas, m: Mate, world: AgentWorld, photos: WorldPhotos | null, paint: SkPaint): void {
  const e = clamp(m.e.x, 0, 1), R = m.R.x;
  if (R < 3 && e < 0.01) return;
  const body = e === 0 ? m.tint : mix(m.tint, mix(mix(m.tint, WHITE, 0.7), mix(m.tint, NIGHT, 0.9), world.dark.x), e);
  const shade = mix(body, INK, 0.16 * (1 - e));
  const photo = photos?.get(m.id) ?? null;

  const outer = outlinePath(m);
  canvas.save();
  paint.setAlphaf(1);
  paint.setStyle(PaintStyle.Fill);
  setColor(paint, shade);
  canvas.drawPath(outer, paint);
  if (e < 0.98) {
    canvas.clipPath(outer, ClipOp.Intersect, true);
    const o = R * 0.085 * (1 - e);
    setColor(paint, body);
    canvas.save();
    canvas.translate(-o, -o * 1.25);
    canvas.drawPath(outer, paint);
    canvas.restore();
    if (photo) {
      const q = m.vis * 1.18;
      paint.setStyle(PaintStyle.Fill);
      drawImageFit(canvas, photo, m.x + m.ox - q, m.y + m.oy - q, q * 2, 1 - e, paint);
    }
  }
  canvas.restore();
  safeDispose(outer);

  if (m.members) drawCrew(canvas, m, world, paint);
  else if (photo) drawPhotoFace(canvas, m, world, photo, paint);
  else drawEyes(canvas, m, world, paint);
}

/** One reusable paint: Skia copies its state into the recorded picture at each draw call. */
let sharedPaint: SkPaint | null = null;
function paintOf(): SkPaint {
  if (!sharedPaint) {
    sharedPaint = Skia.Paint();
    sharedPaint.setAntiAlias(true);
  }
  return sharedPaint;
}

/** Draw one body's eyes with an optional fixed ink (the intro cover paints its face with this). */
export function drawMateEyes(canvas: SkCanvas, m: Mate, world: AgentWorld, ink: RGB | null = null): void {
  const previous = m.eyeInk;
  m.eyeInk = ink;
  drawEyes(canvas, m, world, paintOf());
  m.eyeInk = previous;
}

function drawOrder(a: Mate, b: Mate) { return a.z - b.z || a.e.x - b.e.x; }

/** Record one transparent frame of every mate in z / expansion order. */
export function renderWorldPicture(
  world: AgentWorld,
  photos: WorldPhotos | null,
  width: number,
  height: number,
  under?: (canvas: SkCanvas) => void,
  clip?: Region,
  over?: (canvas: SkCanvas) => void,
  chatGround?: { id: string; color: string },
): SkPicture {
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));
  const face = chatGround && world.matesById.get(chatGround.id);
  if (chatGround && face) {
    const wash = Skia.Color(chatGround.color);
    wash[3] = clamp(face.e.x, 0, 1);
    canvas.clear(wash);
  } else canvas.clear(TRANSPARENT);
  if (under) {
    canvas.save();
    under(canvas);
    canvas.restore();
  }
  if (clip) {
    canvas.save();
    canvas.clipRect(Skia.XYWHRect(clip.x0, clip.y0, clip.x1 - clip.x0, clip.y1 - clip.y0), ClipOp.Intersect, false);
  }
  const paint = paintOf();
  let order = world.mates;
  for (let i = 1; i < order.length; i++) {
    if (drawOrder(order[i - 1], order[i]) > 0) {
      order = order.slice().sort(drawOrder);
      break;
    }
  }
  const viewport = clip ?? { x0: 0, y0: 0, x1: width, y1: height };
  for (const m of order) if (m !== face && !m.outside(viewport)) drawMate(canvas, m, world, photos, paint);
  if (clip) canvas.restore();
  if (face) {
    const edge = clip && returningClip(clip, face.e.x, width, height);
    if (edge) {
      canvas.save();
      canvas.clipRect(Skia.XYWHRect(edge.x0, edge.y0, edge.x1 - edge.x0, edge.y1 - edge.y0), ClipOp.Intersect, false);
    }
    drawMate(canvas, face, world, photos, paint);
    if (edge) canvas.restore();
  }
  if (over) over(canvas);
  const picture = recorder.finishRecordingAsPicture();
  safeDispose(recorder);
  return picture;
}
