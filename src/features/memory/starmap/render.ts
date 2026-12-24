// Skia renderer for the night-sky memory tree map (#235): full-bleed #1b1e24
// sky with subtle dust, concentric real-age tree rings (newer outward),
// curved quadratic relations (accent when one endpoint is selected), the
// Agent's actual face at the centre, shaded skill spheres scaled by use count,
// white filled MEMORY.md diamonds and hollow USER.md diamonds. One recorded
// picture per frame; no continuous work at rest.
import {
  PaintStyle, Skia, StrokeCap, StrokeJoin, TileMode,
  type SkCanvas, type SkColor, type SkPath, type SkPaint, type SkPicture,
} from '@shopify/react-native-skia';
import { FACES } from '../../../components/faces';
import { normalizeOutline, outlineToSvgPath } from '../../../components/face-shapes';
import { mixRgb } from './color';
import { drawText, measureText } from './skia-text';
import { ellipsize } from './text';
import { mulberry32 } from './timeline-stars';
import {
  TREE_FACE_RADIUS, TREE_MEMORY_DIAMOND_RADIUS, TREE_RINGS,
  cutoffAgeDaysForReveal, isNodeVisibleAtReveal, shouldShowSkillLabel, skillSphereRadius,
  treeRingRadius, type TreeMapLayout, type TreeMapNode,
} from './treering';
import type { NodeHit, Rgb, Viewport } from './types';

const TAU = Math.PI * 2;
const NIGHT: Rgb = { r: 27, g: 30, b: 36 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const LIGHT_FG: Rgb = { r: 220, g: 223, b: 228 };
const TRANSPARENT: SkColor = Float32Array.of(0, 0, 0, 0);
const skColor = (c: Rgb, a = 1): SkColor => Float32Array.of(
  Math.max(0, Math.min(255, c.r)) / 255,
  Math.max(0, Math.min(255, c.g)) / 255,
  Math.max(0, Math.min(255, c.b)) / 255,
  Math.max(0, Math.min(1, a)),
);

export interface TreeMapFace {
  face: string;
  outline?: readonly number[];
  accent: Rgb;
}

export interface TreeMapLink {
  source: TreeMapNode;
  target: TreeMapNode;
}

export interface TreeMapScene {
  width: number;
  height: number;
  layout: TreeMapLayout;
  links: readonly TreeMapLink[];
  selectedId: string | null;
  relatedIds: ReadonlySet<string>;
  viewport: Viewport;
  /** 0 = 90日前, 1 = 今日 (forwarded to the revealed-node cutoff). */
  reveal: number;
  face: TreeMapFace;
  reduceMotion?: boolean;
  /** Paint-clock milliseconds; used only for a slight dust twinkle while playing. */
  timeMs?: number;
  /** Skip the legend/footer area when placing labels (not needed for canvas itself). */
}

export interface TreeMapRenderResult {
  picture: SkPicture;
  hits: NodeHit[];
}

interface Dust {
  x: number;
  y: number;
  r: number;
  a: number;
  ph: number;
  sp: number;
}

const DUST: readonly Dust[] = (() => {
  const rnd = mulberry32(0x1b1e24);
  return Array.from({ length: 150 }, () => ({
    x: rnd(), y: rnd(), r: 0.35 + rnd() * 0.85,
    a: 0.12 + rnd() * 0.3, ph: rnd() * Math.PI * 2, sp: 0.5 + rnd() * 1.3,
  }));
})();

interface FacePaths {
  heads: SkPath[];
  eyes: SkPath[];
}

const faceCache = new Map<string, FacePaths>();

function facePaths(faceKey: string, outline?: readonly number[]): FacePaths {
  const custom = outline ? normalizeOutline(outline) : undefined;
  const key = `${faceKey}|${custom ? custom.join(',') : ''}`;
  const cached = faceCache.get(key);
  if (cached) return cached;
  const data = FACES[faceKey as keyof typeof FACES] ?? FACES.sora;
  const heads: SkPath[] = [];
  if (custom) {
    const svg = outlineToSvgPath(custom, 42);
    const path = svg ? Skia.Path.MakeFromSVGString(svg) : null;
    if (path) heads.push(path);
  }
  if (!heads.length) {
    for (const d of data.head) {
      const path = Skia.Path.MakeFromSVGString(d);
      if (path) heads.push(path);
    }
  }
  if (!heads.length) heads.push(Skia.Path.Circle(50, 50, 38));
  const eyes: SkPath[] = [];
  for (const d of data.eyes) {
    const path = Skia.Path.MakeFromSVGString(d);
    if (path) eyes.push(path);
  }
  const result = { heads, eyes };
  if (faceCache.size > 48) faceCache.clear();
  faceCache.set(key, result);
  return result;
}

function resetPaint(paint: SkPaint): void {
  paint.setAlphaf(1);
  paint.setShader(null);
  paint.setPathEffect(null);
  paint.setStyle(PaintStyle.Fill);
  paint.setStrokeWidth(1);
  paint.setStrokeCap(StrokeCap.Butt);
  paint.setStrokeJoin(StrokeJoin.Miter);
  paint.setColor(skColor(WHITE, 1));
}

function roundedRectPath(x: number, y: number, w: number, h: number, radius: number): SkPath {
  const b = Skia.PathBuilder.Make();
  b.addRRect(Skia.RRectXY(Skia.XYWHRect(x, y, w, h), radius, radius));
  return b.detach();
}

function drawChip(
  canvas: SkCanvas,
  paint: SkPaint,
  text: string,
  cx: number,
  cy: number,
  opts: { color: Rgb; bg: Rgb; bgAlpha: number; size: number; weight: '400' | '500' | '600' | '700'; paddingX?: number; height?: number },
): void {
  if (!text) return;
  const textW = measureText(text, { size: opts.size, weight: opts.weight });
  const h = opts.height ?? 20;
  const w = textW + (opts.paddingX ?? 7) * 2;
  const x = cx - w / 2;
  const y = cy - h / 2;
  resetPaint(paint);
  paint.setStyle(PaintStyle.Fill);
  paint.setColor(skColor(opts.bg, opts.bgAlpha));
  canvas.drawPath(roundedRectPath(x, y, w, h, h / 2), paint);
  drawText(canvas, text, cx, cy, { size: opts.size, weight: opts.weight, color: skColor(opts.color, 1), align: 'center', baseline: 'middle' });
  resetPaint(paint);
}

function drawRings(canvas: SkCanvas, paint: SkPaint, scene: TreeMapScene, accent: Rgb): void {
  const { width, height, viewport: vp, reveal } = scene;
  const cutoff = cutoffAgeDaysForReveal(reveal);
  const ringInk = mixRgb(accent, WHITE, 0.58);
  TREE_RINGS.forEach((ring, idx) => {
    const radius = treeRingRadius(ring.ageDays) * vp.k;
    if (!(radius > 1)) return;
    const lit = ring.ageDays + 1e-6 >= cutoff;
    const seed = idx * 1.73 + 0.6;
    const builder = Skia.PathBuilder.Make();
    const steps = 96;
    for (let i = 0; i <= steps; i += 1) {
      const a = (i / steps) * TAU;
      const wobble = 1 + 0.012 * Math.sin(3 * a + seed * 1.7) + 0.006 * Math.sin(5 * a + seed * 2.3);
      const x = vp.x + Math.cos(a) * radius * wobble;
      const y = vp.y + Math.sin(a) * radius * wobble;
      if (i === 0) builder.moveTo(x, y);
      else builder.lineTo(x, y);
    }
    builder.close();
    resetPaint(paint);
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeWidth(ring.ageDays === 0 ? 2 : 1.2);
    paint.setColor(skColor(ringInk, lit ? 0.46 : 0.13));
    canvas.drawPath(builder.detach(), paint);

    // Label at the top of the ring, on a small night pill so it stays readable.
    const label = ring.label;
    const tw = measureText(label, { size: 11.5, weight: '700' });
    const bw = tw + 14;
    const bh = 20;
    const bx = Math.max(4, Math.min(width - bw - 4, vp.x - bw / 2));
    const by = Math.max(4, Math.min(height - bh - 4, vp.y - radius - bh / 2));
    resetPaint(paint);
    paint.setColor(skColor(NIGHT, 0.84));
    canvas.drawPath(roundedRectPath(bx, by, bw, bh, 10), paint);
    drawText(canvas, label, bx + bw / 2, by + bh / 2, {
      size: 11.5, weight: '700', align: 'center', baseline: 'middle',
      color: skColor(LIGHT_FG, lit ? 0.92 : 0.38),
    });
  });
}

function drawLinks(canvas: SkCanvas, paint: SkPaint, scene: TreeMapScene, accent: Rgb): void {
  const { links, viewport: vp, selectedId, reveal } = scene;
  for (const link of links) {
    const a = link.source;
    const b = link.target;
    if (!isNodeVisibleAtReveal(a.ageDays, reveal) || !isNodeVisibleAtReveal(b.ageDays, reveal)) continue;
    const x1 = a.x * vp.k + vp.x;
    const y1 = a.y * vp.k + vp.y;
    const x2 = b.x * vp.k + vp.x;
    const y2 = b.y * vp.k + vp.y;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(26, Math.max(10, len * 0.16));
    const sign = a.id < b.id ? 1 : -1;
    const cx = (x1 + x2) / 2 + (-dy / len) * bend * sign;
    const cy = (y1 + y2) / 2 + (dx / len) * bend * sign;
    const lit = !!selectedId && (a.id === selectedId || b.id === selectedId);
    const builder = Skia.PathBuilder.Make();
    builder.moveTo(x1, y1);
    builder.quadTo(cx, cy, x2, y2);
    resetPaint(paint);
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeCap(StrokeCap.Round);
    paint.setStrokeWidth(lit ? 2.2 : 1.1);
    paint.setColor(lit ? skColor(accent, 0.95) : skColor(LIGHT_FG, selectedId ? 0.06 : 0.16));
    canvas.drawPath(builder.detach(), paint);
  }
}

function drawFace(canvas: SkCanvas, paint: SkPaint, scene: TreeMapScene, accent: Rgb): void {
  const { viewport: vp } = scene;
  const cx = vp.x;
  const cy = vp.y;
  const r = Math.max(8, TREE_FACE_RADIUS * vp.k);
  // Soft night wash behind the face so dust/rings stay quiet under it.
  resetPaint(paint);
  paint.setShader(Skia.Shader.MakeRadialGradient(
    Skia.Point(cx, cy), r * 1.65,
    [skColor(NIGHT, 0.92), skColor(NIGHT, 0.62), skColor(NIGHT, 0)],
    [0, 0.58, 1], TileMode.Clamp,
  ));
  paint.setColor(skColor(WHITE, 1));
  canvas.drawCircle(cx, cy, r * 1.65, paint);
  resetPaint(paint);

  const paths = facePaths(scene.face.face, scene.face.outline);
  const scale = r / 50;
  canvas.save();
  canvas.translate(cx, cy);
  canvas.scale(scale, scale);
  canvas.translate(-50, -50);
  // Subtle drop shadow, then the actual head path(s) in the Agent colour, then dark eyes.
  resetPaint(paint);
  paint.setColor(skColor(NIGHT, 0.55));
  canvas.save();
  canvas.translate(0, 2.2);
  for (const head of paths.heads) canvas.drawPath(head, paint);
  canvas.restore();
  resetPaint(paint);
  paint.setColor(skColor(accent, 1));
  for (const head of paths.heads) canvas.drawPath(head, paint);
  resetPaint(paint);
  paint.setColor(skColor(NIGHT, 1));
  for (const eye of paths.eyes) canvas.drawPath(eye, paint);
  canvas.restore();
  resetPaint(paint);
}

function drawNodes(canvas: SkCanvas, paint: SkPaint, scene: TreeMapScene, accent: Rgb): NodeHit[] {
  const { layout, viewport: vp, selectedId, relatedIds, reveal } = scene;
  const hits: NodeHit[] = [];
  const visible: Array<{
    n: TreeMapNode; sx: number; sy: number; r: number; bound: number; alpha: number; related: boolean; selected: boolean;
  }> = [];

  for (const n of layout.nodes) {
    if (!isNodeVisibleAtReveal(n.ageDays, reveal)) continue;
    const sx = n.x * vp.k + vp.x;
    const sy = n.y * vp.k + vp.y;
    const selected = n.id === selectedId;
    const related = !!selectedId && relatedIds.has(n.id);
    const alpha = selectedId ? (selected || related ? 1 : 0.34) : 1;
    const r = n.kind === 'skill'
      ? skillSphereRadius(n.useCount) * vp.k
      : TREE_MEMORY_DIAMOND_RADIUS * vp.k;
    const bound = n.kind === 'skill' ? r : r * 1.14;
    visible.push({ n, sx, sy, r, bound, alpha, related, selected });
  }

  const drawShape = (item: (typeof visible)[number]) => {
    const { n, sx, sy, r, alpha, selected } = item;
    resetPaint(paint);
    if (n.kind === 'skill') {
      const highlight = mixRgb(accent, WHITE, 0.62);
      const body = mixRgb(accent, NIGHT, 0.34);
      paint.setShader(Skia.Shader.MakeRadialGradient(
        Skia.Point(sx - r * 0.35, sy - r * 0.38), r * 1.4,
        [skColor(highlight, 1), skColor(accent, 1), skColor(body, 1)],
        [0, 0.48, 1], TileMode.Clamp,
      ));
      paint.setAlphaf(alpha);
      paint.setColor(skColor(WHITE, 1));
      canvas.drawCircle(sx, sy, r, paint);
      paint.setShader(null);
      paint.setAlphaf(1);
      if (selected) {
        resetPaint(paint);
        paint.setStyle(PaintStyle.Stroke);
        paint.setStrokeWidth(5);
        paint.setColor(skColor(accent, 0.28));
        canvas.drawCircle(sx, sy, r + 4.5, paint);
        paint.setStrokeWidth(1.8);
        paint.setColor(skColor(WHITE, 0.95));
        canvas.drawCircle(sx, sy, r + 4.5, paint);
      }
      return;
    }

    // Memory diamond: rotated rounded square; MEMORY.md is white/filled, USER.md is hollow.
    const hollow = n.memorySource === 'profile';
    const half = r * 0.8;
    canvas.save();
    canvas.translate(sx, sy);
    canvas.rotate(45, 0, 0);
    const rr = Skia.RRectXY(Skia.XYWHRect(-half, -half, half * 2, half * 2), r * 0.32, r * 0.32);
    resetPaint(paint);
    paint.setAlphaf(alpha);
    paint.setColor(skColor(NIGHT, 1));
    canvas.drawRRect(rr, paint);
    if (hollow) {
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(2);
      paint.setColor(skColor(WHITE, alpha));
      canvas.drawRRect(rr, paint);
    } else {
      paint.setColor(skColor(WHITE, alpha));
      canvas.drawRRect(rr, paint);
    }
    canvas.restore();
    if (selected) {
      resetPaint(paint);
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(4.5);
      paint.setColor(skColor(accent, 0.28));
      canvas.drawCircle(sx, sy, item.bound + 5, paint);
      paint.setStrokeWidth(1.7);
      paint.setColor(skColor(WHITE, 0.95));
      canvas.drawCircle(sx, sy, item.bound + 5, paint);
    }
  };

  // Non-selected shapes first, selected on top.
  for (const item of visible) if (!item.selected) drawShape(item);
  for (const item of visible) if (item.selected) drawShape(item);

  // Labels: high-use skills, neighbours of the selection, and the selection itself.
  for (const item of visible) {
    const { n, sx, sy, bound, related, selected } = item;
    if (n.kind === 'skill' && !shouldShowSkillLabel(n.useCount, related, selected)) continue;
    if (n.kind === 'memory' && !selected && !related) continue;
    const raw = n.label || (n.kind === 'memory' ? '無題' : n.id);
    const maxW = 132;
    const label = ellipsize((text) => measureText(text, { size: 11.5, weight: '600' }), raw, maxW);
    const tw = measureText(label, { size: 11.5, weight: '600' });
    const cx = Math.max(8 + tw / 2 + 7, Math.min(scene.width - 8 - tw / 2 - 7, sx));
    const cy = sy + bound + 17;
    if (cy > scene.height - 6) continue;
    drawChip(canvas, paint, label, cx, cy, {
      color: selected ? WHITE : LIGHT_FG, bg: NIGHT, bgAlpha: selected ? 0.78 : 0.64,
      size: 11.5, weight: selected ? '700' : '600',
    });
  }

  for (const item of visible) {
    hits.push({
      id: item.n.id, kind: item.n.kind, label: item.n.label || item.n.id,
      radius: item.bound, x: item.sx, y: item.sy,
    });
  }
  return hits;
}

export function renderTreeMapPicture(scene: TreeMapScene): TreeMapRenderResult {
  const { width, height, face, reduceMotion, timeMs = 0 } = scene;
  const accent = face.accent;
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));
  canvas.clear(TRANSPARENT);
  const paint = Skia.Paint();
  paint.setAntiAlias(true);

  // 1) Full night sky.
  resetPaint(paint);
  paint.setColor(skColor(NIGHT, 1));
  canvas.drawRect(Skia.XYWHRect(0, 0, width, height), paint);

  // 2) Subtle deterministic dust field (twinkles only while the map repaints).
  const t = timeMs / 1000;
  for (const d of DUST) {
    const twinkle = reduceMotion ? 1 : 0.75 + 0.25 * Math.sin(t * d.sp + d.ph);
    resetPaint(paint);
    paint.setColor(skColor(WHITE, d.a * twinkle));
    canvas.drawCircle(d.x * width, d.y * height, d.r, paint);
  }

  // 3) Tree rings + labels, 4) relations, 5) centre face, 6) nodes + labels.
  drawRings(canvas, paint, scene, accent);
  drawLinks(canvas, paint, scene, accent);
  drawFace(canvas, paint, scene, accent);
  const hits = drawNodes(canvas, paint, scene, accent);

  const picture = recorder.finishRecordingAsPicture();
  return { picture, hits };
}
