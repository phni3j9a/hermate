// Skia overlay for the Intro (#262): the cover logo face and the translucent finger guide.
// Drawn from the dedicated world's `over` hook, after every body of that world.
import {
  PaintStyle, Skia,
  type SkCanvas, type SkPaint, type SkPathBuilder,
} from '@shopify/react-native-skia';
import { clamp, lerp, type AgentWorld } from '../agent-world';
import type { RGB } from '../agent-world';
import { drawMateEyes } from '../agent-world/renderer';
import {
  INTRO_COVER_PALETTE, INTRO_GHOST_DELAY, coverGeometry, introGhostFrame, type IntroBox,
} from './intro-logic';
import type { IntroScene } from './intro-scene';

const WHITE: RGB = [250, 250, 250];
const NIGHT: RGB = [40, 44, 52];
const INK: RGB = [56, 58, 66];
const INKN: RGB = [33, 37, 43];
const TILT7 = Math.tan((7 * Math.PI) / 180);

function rgb(hex: string): RGB {
  const s = hex.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
const mix = (a: RGB, b: RGB, t: number): RGB => [
  lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t),
];

function safeDispose(obj: { dispose?: () => void } | null | undefined): void {
  if (typeof obj?.dispose === 'function') obj.dispose();
}

let sharedBuilder: SkPathBuilder | null = null;
function builderOf(): SkPathBuilder {
  if (!sharedBuilder) sharedBuilder = Skia.PathBuilder.Make();
  return sharedBuilder;
}
let sharedPaint: SkPaint | null = null;
function paintOf(): SkPaint {
  if (!sharedPaint) {
    sharedPaint = Skia.Paint();
    sharedPaint.setAntiAlias(true);
  }
  return sharedPaint;
}
const COLOR = new Float32Array(4);
function setColor(paint: SkPaint, c: RGB, a = 1): void {
  COLOR[0] = clamp(c[0], 0, 255) / 255;
  COLOR[1] = clamp(c[1], 0, 255) / 255;
  COLOR[2] = clamp(c[2], 0, 255) / 255;
  COLOR[3] = clamp(a, 0, 1);
  paint.setColor(COLOR);
}

export function drawIntroOver(canvas: SkCanvas, world: AgentWorld, scene: IntroScene): void {
  if (scene.phase === 'cover') drawCover(canvas, world, scene);
  else if (scene.phase === 'touch') drawGhost(canvas, world, scene, 0, 0.34, 0.46);
  else if (scene.phase === 'big' && (world.reducedMotion || world.t - scene.t0 > 1.4)) drawGhost(canvas, world, scene, 5, 0.64, 0);
}

/** Mock rounded(): a polygon whose corners carry their own radius, joined by cubic curves. */
function roundedPath(P: readonly (readonly [number, number, number])[], k = 0.6) {
  const b = builderOf();
  for (let i = 0; i < P.length; i++) {
    const [x, y, r] = P[i]!;
    const p = P[(i + P.length - 1) % P.length]!, q = P[(i + 1) % P.length]!;
    const lp = Math.hypot(p[0] - x, p[1] - y) || 1;
    const lq = Math.hypot(q[0] - x, q[1] - y) || 1;
    const a = Math.min(r, (lp * r) / (r + p[2]));
    const c = Math.min(r, (lq * r) / (r + q[2]));
    const sx = x + ((p[0] - x) / lp) * a, sy = y + ((p[1] - y) / lp) * a;
    const ex = x + ((q[0] - x) / lq) * c, ey = y + ((q[1] - y) / lq) * c;
    if (i) b.lineTo(sx, sy); else b.moveTo(sx, sy);
    b.cubicTo(sx + (x - sx) * k, sy + (y - sy) * k, ex + (x - ex) * k, ey + (y - ey) * k, ex, ey);
  }
  b.close();
  return b.detach();
}

function drawPolygon(canvas: SkCanvas, P: readonly (readonly [number, number, number])[], color: RGB, alpha = 1): void {
  const path = roundedPath(P);
  const paint = paintOf();
  paint.setStyle(PaintStyle.Fill);
  paint.setAlphaf(alpha);
  setColor(paint, color, alpha);
  canvas.drawPath(path, paint);
  safeDispose(path);
}

function drawCover(canvas: SkCanvas, world: AgentWorld, scene: IntroScene): void {
  const { W, H, face } = world;
  const b: IntroBox = scene.box();
  const luna = world.mates[0];
  const n = world.dark.x;
  const age = world.t - scene.t0;
  const k = clamp(scene.out, 0, 1);
  const g = coverGeometry(W, H, b, face, scene.tip.x, scene.edge.x, scene.up.x, scene.dn.x, world.reducedMotion, world.t, age);
  const { s, cx, cy } = g;
  const pale = mix(mix(luna.tint, WHITE, 0.7), mix(luna.tint, NIGHT, 0.9), world.dark.x);
  const cover = (pair: { light: string; dark: string }) => mix(rgb(pair.light), rgb(pair.dark), n);
  const sky = cover(INTRO_COVER_PALETTE.sky);
  const low = cover(INTRO_COVER_PALETTE.low);
  const white = cover(INTRO_COVER_PALETTE.white);
  const ink = cover(INTRO_COVER_PALETTE.ink);
  const lit = world.reducedMotion ? 1 : scene.press ? clamp((world.t - scene.press) / 0.12, 0, 1) : 0;
  const night = mix(white, NIGHT, n * (1 - lit));
  const skinC = mix(night, pale, k);
  const eye = mix(mix(ink, rgb('#DCDFE4'), n * (1 - lit)), mix(INK, mix(luna.tint, WHITE, 0.12), n), k);

  const paint = paintOf();
  paint.setAlphaf(1);
  paint.setStyle(PaintStyle.Fill);
  setColor(paint, sky, 1);
  canvas.drawRect(Skia.XYWHRect(0, 0, W, H), paint);

  const d = (TILT7 * W) / 2;
  const lowPath = builderOf()
    .moveTo(0, cy + d).lineTo(W, cy - d).lineTo(W, H).lineTo(0, H).close().detach();
  setColor(paint, low, 1);
  canvas.drawPath(lowPath, paint);
  safeDispose(lowPath);

  const cut = (dir: 1 | -1, push: number): (readonly [number, number, number])[] => {
    const from = dir * g.hh;
    const to = dir * Math.max(98 * s, g.bt - push * 42 * s + g.br);
    if (Math.abs(from) - Math.abs(to) < 2) return [];
    const X = (dx: number, y: number) => cx + dx - y * TILT7;
    const a = 75 * s;
    const P: (readonly [number, number, number])[] = [
      [X(-a - 6 * s, from), cy + from, 136 * s],
      [X(-a, to), cy + to, 74 * s],
      [X(a, to), cy + to, 74 * s],
      [X(a + 6 * s, from), cy + from, 136 * s],
    ];
    return dir < 0 ? P : P.reverse();
  };
  const facePoly: (readonly [number, number, number])[] = [
    [cx - g.hw, cy - g.hh, g.R],
    ...cut(-1, scene.up.x),
    [cx + g.hw, cy - g.hh, g.R],
    [cx + g.hw, cy + g.hh, g.R],
    ...cut(1, scene.dn.x),
    [cx - g.hw, cy + g.hh, g.R],
  ];
  drawPolygon(canvas, facePoly, skinC, 1);
  drawMateEyes(canvas, luna, world, eye);
}

function drawGhost(canvas: SkCanvas, world: AgentWorld, scene: IntroScene, index: number, dx: number, dy: number): void {
  const reduced = world.reducedMotion;
  const u = world.t - scene.t0 - INTRO_GHOST_DELAY;
  if (!reduced && u < 0) return;
  const m = world.mates[index];
  if (!m) return;
  const f = reduced
    ? { q: 0, cycle: 0, alpha: 1, scale: 1, ripple: null, pokeDue: false, dark: world.dark.x > 0.5 }
    : introGhostFrame(u, world.dark.x > 0.5);
  const R = m.R.x;
  const x = m.x + m.ox + R * dx, y = m.y + m.oy + R * dy;
  const base: RGB = f.dark ? INKN : [255, 255, 255];
  const paint = paintOf();
  if (f.ripple) {
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeWidth(3 * (1 - ((f.q - 0.5) / 1)));
    setColor(paint, base, f.ripple.alpha);
    canvas.drawCircle(x, y, f.ripple.radius, paint);
  }
  if (f.alpha > 0) {
    paint.setStyle(PaintStyle.Fill);
    setColor(paint, base, 0.62 * f.alpha);
    canvas.drawCircle(x, y, 20 * f.scale, paint);
  }
  paint.setStyle(PaintStyle.Fill);
  paint.setAlphaf(1);
}
