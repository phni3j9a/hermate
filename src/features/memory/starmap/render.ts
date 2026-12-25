// Skia renderer for the night-sky memory tree map (#235, polish #244):
// full-bleed #1b1e24 sky with subtle dust, concentric real-age tree rings
// (newer outward), curved quadratic relations (accent when one endpoint is
// selected), the Agent's actual face at the centre, shaded skill spheres scaled
// by use count, white filled MEMORY.md diamonds and hollow USER.md diamonds.
// The layout is projected through the mock's yaw/pitch perspective camera and
// drawn back-to-front (including the centre face) so near shapes occlude far
// stars and lines. One recorded picture per frame while the map is visible.
import {
  ClipOp, PaintStyle, Skia, StrokeCap, StrokeJoin, TileMode,
  type SkCanvas, type SkColor, type SkPath, type SkPathBuilder, type SkPaint, type SkPicture,
} from '@shopify/react-native-skia';
import { EYE_Y } from '../../../components/face-motion';
import { FACES } from '../../../components/faces';
import { normalizeOutline, outlineToSvgPath } from '../../../components/face-shapes';
import { mixRgb } from './color';
import { clamp } from './geometry';
import { drawText, measureText } from './skia-text';
import { ellipsize } from './text';
import { mulberry32 } from './timeline-stars';
import {
  TREE_FACE_RADIUS, TREE_MEMORY_DIAMOND_RADIUS, TREE_RINGS,
  cutoffAgeDaysForReveal, isNodeVisibleAtReveal, layoutTreeLabels, projectTreePoint,
  projectTreeNode, shouldShowSkillLabel, skillSphereRadius, sortTreeDepthItems, treeBlinkAmount,
  treeDepthDim, treeIntroClipRadius, treeLabelPriority, treeRingRadius,
  type PlacedTreeLabel, type ProjectedPoint, type TreeCamera, type TreeGaze, type TreeLabelSpec,
  type TreeMapLayout, type TreeMapNode, type TreeProjectionFrame, type TreeSpring,
} from './treering';
import type { NodeHit, Rect, Rgb } from './types';

const NIGHT: Rgb = { r: 27, g: 30, b: 36 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const LIGHT_FG: Rgb = { r: 220, g: 223, b: 228 };
const TAU = Math.PI * 2;
const LABEL_FONT = { size: 12, weight: '700' } as const;
const RING_STEPS = 72;
// Cos/sin of the ring samples are constant; only the radius changes per ring.
const RING_UNIT_POINTS: readonly { x: number; y: number }[] = Array.from(
  { length: RING_STEPS + 1 },
  (_, i) => {
    const a = (i / RING_STEPS) * TAU;
    return { x: Math.cos(a), y: Math.sin(a) };
  },
);
// Sub-pixel camera stillness tolerance: reuse ring paths / label placement only
// while the camera drift is invisible (< ~0.1 screen px).
const CAMERA_EPS = 2e-4;
const CENTER_EPS = 0.1;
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
  /** Orbit camera (mock: yaw .4 / pitch .92 / zoom 1). */
  camera: TreeCamera;
  /** Base fit scale and screen centre. */
  frame: TreeProjectionFrame;
  /** 0 = 90日前, 1 = 今日 (forwarded to the revealed-node cutoff). */
  reveal: number;
  face: TreeMapFace;
  reduceMotion?: boolean;
  /** Paint-clock milliseconds; drives dust, bob, blink and the gaze. */
  timeMs?: number;
  /** Per-node appear spring values (0 → 1 with a light overshoot). */
  nodeShows?: ReadonlyMap<string, TreeSpring>;
  /** Smoothed gaze vector (-1..1) toward the selected / newly born node. */
  gaze?: TreeGaze;
  /** Mount circular clip expansion, 0 (eye area) → 1 (full canvas). */
  introProgress?: number;
}

export interface TreeMapRenderResult {
  picture: SkPicture;
  hits: NodeHit[];
  faceContains: (x: number, y: number) => boolean;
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
const skillLabelCache = new WeakMap<TreeMapNode, { source: string; text: string; width: number }>();

function safeDispose(obj: { dispose?: () => void } | null | undefined): void {
  if (typeof obj?.dispose === 'function') obj.dispose();
}

function disposeFacePaths(paths: FacePaths): void {
  for (const path of paths.heads) safeDispose(path);
  for (const path of paths.eyes) safeDispose(path);
}

// One paint / path builder and the last still-camera ring paths are reused across
// frames; they are disposed with the face path cache on unmount.
let sharedPaint: SkPaint | null = null;
let sharedBuilder: SkPathBuilder | null = null;

interface StillCamera {
  yaw: number;
  pitch: number;
  zoom: number;
}

interface StillFrame {
  fit: number;
  centerX: number;
  centerY: number;
}

interface RingCacheEntry {
  ageDays: number;
  path: SkPath;
}

interface RingCache {
  camera: StillCamera;
  frame: StillFrame;
  rings: RingCacheEntry[];
}

let ringCache: RingCache | null = null;

interface LabelCache {
  layout: TreeMapLayout;
  width: number;
  height: number;
  camera: StillCamera;
  frame: StillFrame;
  selectedId: string | null;
  relatedIds: ReadonlySet<string>;
  reveal: number;
  reduceMotion: boolean;
  projected: readonly ProjectedNode[];
  placed: PlacedTreeLabel[];
}

let labelCache: LabelCache | null = null;

function getSharedPaint(): SkPaint {
  if (!sharedPaint) {
    sharedPaint = Skia.Paint();
    sharedPaint.setAntiAlias(true);
  }
  return sharedPaint;
}

function getSharedBuilder(): SkPathBuilder {
  if (!sharedBuilder) sharedBuilder = Skia.PathBuilder.Make();
  return sharedBuilder;
}

function disposeRingCache(): void {
  if (!ringCache) return;
  for (const ring of ringCache.rings) safeDispose(ring.path);
  ringCache = null;
}

function sameStillCamera(camera: StillCamera, frame: StillFrame, nextCamera: TreeCamera, nextFrame: TreeProjectionFrame): boolean {
  return Math.abs(camera.yaw - nextCamera.yaw) <= CAMERA_EPS
    && Math.abs(camera.pitch - nextCamera.pitch) <= CAMERA_EPS
    && Math.abs(camera.zoom - nextCamera.zoom) <= CAMERA_EPS
    && Math.abs(frame.fit - nextFrame.fit) <= CAMERA_EPS
    && Math.abs(frame.centerX - nextFrame.centerX) <= CENTER_EPS
    && Math.abs(frame.centerY - nextFrame.centerY) <= CENTER_EPS;
}

function stillCamera(camera: TreeCamera): StillCamera {
  return { yaw: camera.yaw, pitch: camera.pitch, zoom: camera.zoom };
}

function stillFrame(frame: TreeProjectionFrame): StillFrame {
  return { fit: frame.fit, centerX: frame.centerX, centerY: frame.centerY };
}

/** Release cached native paths/paint/builder on StarMap unmount (pictures are owned by useSharedPicture). */
export function disposeTreeMapRenderResources(): void {
  for (const paths of faceCache.values()) disposeFacePaths(paths);
  faceCache.clear();
  disposeRingCache();
  labelCache = null;
  safeDispose(sharedPaint);
  sharedPaint = null;
  safeDispose(sharedBuilder);
  sharedBuilder = null;
}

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
  if (faceCache.size > 48) {
    for (const old of faceCache.values()) disposeFacePaths(old);
    faceCache.clear();
  }
  faceCache.set(key, result);
  return result;
}

function resetPaint(paint: SkPaint): void {
  paint.setShader(null);
  paint.setStyle(PaintStyle.Fill);
  paint.setStrokeWidth(1);
  paint.setStrokeCap(StrokeCap.Butt);
  paint.setStrokeJoin(StrokeJoin.Miter);
}

interface ProjectedNode {
  n: TreeMapNode;
  p: ProjectedPoint;
  selected: boolean;
  related: boolean;
  show: number;
  /** World radius × perspective scale × show spring. */
  radius: number;
  bound: number;
  /** Selection/relation/depth dimming × appear fade. */
  alpha: number;
  offscreen: boolean;
}

type RenderItem =
  | { kind: 'face'; depth: number }
  | { kind: 'node'; depth: number; node: ProjectedNode };

function drawDust(canvas: SkCanvas, paint: SkPaint, scene: TreeMapScene): void {
  const { width, height } = scene;
  const t = (scene.timeMs ?? 0) / 1000;
  const yaw = scene.camera.yaw;
  resetPaint(paint);
  for (const d of DUST) {
    // A small horizontal parallax as the camera turns keeps the dust field alive.
    const depth = 0.4 + d.r;
    const nx = ((d.x + yaw * 0.05 * depth) % 1 + 1) % 1;
    const twinkle = scene.reduceMotion ? 1 : 0.75 + 0.25 * Math.sin(t * d.sp + d.ph);
    paint.setColor(skColor(WHITE, d.a * twinkle));
    canvas.drawCircle(nx * width, d.y * height, d.r, paint);
  }
}

function ringEntries(scene: TreeMapScene): readonly RingCacheEntry[] {
  const { camera, frame } = scene;
  if (ringCache && sameStillCamera(ringCache.camera, ringCache.frame, camera, frame)) {
    return ringCache.rings;
  }
  disposeRingCache();
  const builder = getSharedBuilder();
  const rings: RingCacheEntry[] = [];
  for (const ring of TREE_RINGS) {
    const radius = treeRingRadius(ring.ageDays);
    for (let i = 0; i <= RING_STEPS; i++) {
      const unit = RING_UNIT_POINTS[i]!;
      const p = projectTreePoint(unit.x * radius, 0, unit.y * radius, camera, frame);
      if (i === 0) builder.moveTo(p.x, p.y);
      else builder.lineTo(p.x, p.y);
    }
    builder.close();
    rings.push({ ageDays: ring.ageDays, path: builder.detach() });
  }
  ringCache = { camera: stillCamera(camera), frame: stillFrame(frame), rings };
  return rings;
}

function drawRings(canvas: SkCanvas, paint: SkPaint, scene: TreeMapScene, accent: Rgb): void {
  const cutoff = cutoffAgeDaysForReveal(scene.reveal);
  const ringInk = mixRgb(accent, WHITE, 0.5);
  resetPaint(paint);
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setStrokeJoin(StrokeJoin.Round);
  for (const ring of ringEntries(scene)) {
    paint.setStrokeWidth(ring.ageDays === 0 ? 2 : 1.2);
    paint.setColor(skColor(ringInk, ring.ageDays + 1e-6 >= cutoff ? 0.5 : 0.14));
    canvas.drawPath(ring.path, paint);
  }
}

function drawLink(
  canvas: SkCanvas,
  paint: SkPaint,
  scene: TreeMapScene,
  accent: Rgb,
  source: ProjectedNode,
  target: ProjectedNode,
  lit: boolean,
  alpha: number,
): void {
  const x1 = source.p.x;
  const y1 = source.p.y;
  const x2 = target.p.x;
  const y2 = target.p.y;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(28, Math.max(10, len * 0.16));
  const sign = source.n.id < target.n.id ? 1 : -1;
  const cx = (x1 + x2) / 2 + (-dy / len) * bend * sign;
  const cy = (y1 + y2) / 2 + (dx / len) * bend * sign;
  const depth = (source.p.depth + target.p.depth) / 2;
  const depthFade = clamp(0.7 + depth / 800, 0.55, 1);
  resetPaint(paint);
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setStrokeWidth(lit ? 2.2 : 1.1);
  paint.setColor(lit
    ? skColor(accent, 0.95 * alpha)
    : skColor(LIGHT_FG, (scene.selectedId ? 0.08 : 0.18) * alpha * depthFade));
  const builder = getSharedBuilder();
  builder.moveTo(x1, y1);
  builder.quadTo(cx, cy, x2, y2);
  const path = builder.detach();
  try {
    canvas.drawPath(path, paint);
  } finally {
    safeDispose(path);
  }
}

function drawFace(
  canvas: SkCanvas,
  paint: SkPaint,
  scene: TreeMapScene,
  accent: Rgb,
  center: { x: number; y: number },
  scale: number,
  gaze: TreeGaze,
  blink: number,
): void {
  const cx = center.x;
  const cy = center.y;
  const r = Math.max(8, TREE_FACE_RADIUS * scale);
  // Soft night wash behind the face so dust/rings stay quiet under it.
  resetPaint(paint);
  const wash = Skia.Shader.MakeRadialGradient(
    Skia.Point(cx, cy), r * 1.65,
    [skColor(NIGHT, 0.92), skColor(NIGHT, 0.62), skColor(NIGHT, 0)],
    [0, 0.58, 1], TileMode.Clamp,
  );
  paint.setShader(wash);
  paint.setColor(skColor(WHITE, 1));
  canvas.drawCircle(cx, cy, r * 1.65, paint);
  resetPaint(paint);
  safeDispose(wash);

  const paths = facePaths(scene.face.face, scene.face.outline);
  const faceScale = r / 50;
  canvas.save();
  canvas.translate(cx, cy);
  canvas.scale(faceScale, faceScale);
  canvas.translate(-50, -50);
  // Subtle drop shadow, then the actual head path(s) in the Agent colour.
  resetPaint(paint);
  paint.setColor(skColor(NIGHT, 0.55));
  canvas.save();
  canvas.translate(0, 2.2);
  for (const head of paths.heads) canvas.drawPath(head, paint);
  canvas.restore();
  resetPaint(paint);
  paint.setColor(skColor(accent, 1));
  for (const head of paths.heads) canvas.drawPath(head, paint);

  // Eyes turn toward the projected target and blink by squashing around their midline.
  const eyeY = (EYE_Y as Record<string, number>)[scene.face.face] ?? 50;
  const gx = clamp(gaze.x, -1, 1) * 3.1;
  const gy = clamp(gaze.y, -1, 1) * 2.2;
  const closed = clamp(blink, 0, 1);
  const blinkScale = 1 - closed * 0.92;
  resetPaint(paint);
  paint.setColor(skColor(NIGHT, 1));
  canvas.save();
  canvas.translate(50 + gx, eyeY + gy);
  canvas.scale(1, blinkScale);
  canvas.translate(-50, -eyeY);
  for (const eye of paths.eyes) canvas.drawPath(eye, paint);
  canvas.restore();
  canvas.restore();
  resetPaint(paint);
}

function drawNodeShape(canvas: SkCanvas, paint: SkPaint, scene: TreeMapScene, item: ProjectedNode): void {
  const { n, p, radius: r, bound, alpha, selected } = item;
  if (item.offscreen || r < 0.05) return;
  const sx = p.x;
  const sy = p.y;
  resetPaint(paint);
  if (n.kind === 'skill') {
    const accent = scene.face.accent;
    const highlight = mixRgb(accent, WHITE, 0.62);
    const body = mixRgb(accent, NIGHT, 0.34);
    // Shade against the sky rather than lowering opacity: a dim sphere still
    // occludes every line and star behind it.
    const gradient = Skia.Shader.MakeRadialGradient(
      Skia.Point(sx - r * 0.35, sy - r * 0.38), r * 1.4,
      [highlight, accent, body].map(color => skColor(mixRgb(NIGHT, color, alpha))),
      [0, 0.48, 1], TileMode.Clamp,
    );
    paint.setShader(gradient);
    paint.setColor(skColor(WHITE));
    canvas.drawCircle(sx, sy, r, paint);
    paint.setShader(null);
    safeDispose(gradient);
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
  paint.setColor(skColor(NIGHT));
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
    paint.setColor(skColor(scene.face.accent, 0.28));
    canvas.drawCircle(sx, sy, bound + 5, paint);
    paint.setStrokeWidth(1.7);
    paint.setColor(skColor(WHITE, 0.95));
    canvas.drawCircle(sx, sy, bound + 5, paint);
  }
}

function skillLabel(node: TreeMapNode): { text: string; width: number } {
  const source = node.label || node.id;
  const cached = skillLabelCache.get(node);
  if (cached && cached.source === source) return cached;
  const text = ellipsize((t) => measureText(t, LABEL_FONT), source, 132);
  const width = measureText(text, LABEL_FONT) + 10;
  const next = { source, text, width };
  skillLabelCache.set(node, next);
  return next;
}

function drawLabels(
  canvas: SkCanvas,
  paint: SkPaint,
  scene: TreeMapScene,
  projected: readonly ProjectedNode[],
  facePoint: ProjectedPoint,
): void {
  const { width, height, frame, camera, reveal, layout } = scene;
  const reduceMotion = !!scene.reduceMotion;
  const cached = labelCache;
  const hit = !!cached
    && cached.layout === layout
    && cached.width === width
    && cached.height === height
    && cached.selectedId === scene.selectedId
    && cached.relatedIds === scene.relatedIds
    && cached.reveal === reveal
    && cached.reduceMotion === reduceMotion
    && sameStillCamera(cached.camera, cached.frame, camera, frame)
    && projected.length === cached.projected.length
    && projected.every((item, i) => {
      const prev = cached.projected[i];
      if (item.show !== prev.show || item.offscreen !== prev.offscreen) return false;
      if (item.offscreen || item.show < 0.5) return true;
      // Perspective can magnify a star's bob beyond the label gap at high zoom.
      // Measure cumulative drift from the last layout, not the preceding frame.
      const drift = Math.max(Math.abs(item.p.x - prev.p.x), Math.abs(item.p.y - prev.p.y));
      return drift + Math.abs(item.bound - prev.bound) < 1;
    });

  let placed: PlacedTreeLabel[];
  if (hit && cached) {
    placed = cached.placed;
  } else {
    const occupied: Rect[] = [];
    const dimmed: Rect[] = [];
    const reserve = (x: number, y: number, r: number, target = occupied) => {
      target.push({ x: x - r, y: y - r, w: 2 * r, h: 2 * r });
    };
    reserve(facePoint.x, facePoint.y, Math.max(8, TREE_FACE_RADIUS * facePoint.scale));
    for (const item of projected) {
      if (item.show < 0.5 || item.offscreen) continue;
      const muted = scene.selectedId && !item.selected && !item.related;
      reserve(item.p.x, item.p.y, item.bound + (item.selected ? 6 : 1), muted ? dimmed : occupied);
    }

    const specs: TreeLabelSpec[] = [];
    for (const ring of TREE_RINGS) {
      const r = treeRingRadius(ring.ageDays);
      const offsets = [0, 0.22, -0.22, 0.42, -0.42, 0.62, -0.62, 0.95, -0.95, 1.3, -1.3, Math.PI];
      const points = offsets
        .map((o) => projectTreePoint(
          Math.sin(camera.yaw + o) * r, 0, Math.cos(camera.yaw + o) * r, camera, frame,
        ))
        .filter((p) => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height);
      specs.push({
        id: `ring:${ring.key}`,
        text: ring.label,
        width: measureText(ring.label, LABEL_FONT) + 10,
        height: 20,
        points,
        priority: treeLabelPriority({ kind: 'ring' }),
        alpha: isNodeVisibleAtReveal(ring.ageDays, reveal) ? 0.9 : 0.45,
      });
    }

    for (const item of projected) {
      if (item.n.kind !== 'skill' || item.show < 0.5 || item.offscreen
        || !shouldShowSkillLabel(item.n.useCount, item.related, item.selected)) continue;
      const label = skillLabel(item.n);
      const w = label.width;
      const h = 20;
      const offset = item.bound + 18;
      const dx = item.bound + 10 + w / 2;
      const sx = item.p.x;
      const sy = item.p.y;
      const points = [
        [sx, sy + offset],
        [sx, sy - offset],
        [sx + dx, sy],
        [sx - dx, sy],
        [sx + dx * 0.8, sy + offset * 0.7],
        [sx - dx * 0.8, sy + offset * 0.7],
        [sx + dx * 0.8, sy - offset * 0.7],
        [sx - dx * 0.8, sy - offset * 0.7],
      ].map(([x, y]) => ({ x, y }));
      specs.push({
        id: `skill:${item.n.id}`,
        selected: item.selected,
        text: label.text,
        width: w,
        height: h,
        points,
        priority: treeLabelPriority({
          selected: item.selected,
          related: item.related,
          useCount: item.n.useCount,
          depth: item.p.depth,
        }),
        alpha: item.selected || item.related ? 1 : clamp(item.alpha + 0.1, 0, 1),
      });
    }

    placed = layoutTreeLabels(specs, occupied, { width, height }, dimmed);
    labelCache = {
      layout,
      width,
      height,
      camera: stillCamera(camera),
      frame: stillFrame(frame),
      selectedId: scene.selectedId,
      relatedIds: scene.relatedIds,
      reveal,
      reduceMotion,
      projected,
      placed,
    };
  }

  for (const label of placed) {
    resetPaint(paint);
    paint.setColor(skColor(NIGHT, 0.92));
    canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(label.x, label.y, label.w, label.h), 10, 10), paint);
    drawText(canvas, label.text, label.x + label.w / 2, label.y + label.h / 2, {
      ...LABEL_FONT, color: skColor(LIGHT_FG, label.alpha), dynamicAlpha: true, align: 'center', baseline: 'middle',
    });
  }
}

export function renderTreeMapPicture(scene: TreeMapScene): TreeMapRenderResult {
  const { width, height, face, reduceMotion, timeMs = 0, layout, links, selectedId, relatedIds, reveal } = scene;
  const accent = face.accent;
  const camera = scene.camera;
  const frame = scene.frame;
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));
  const paint = getSharedPaint();

  // 1) Full night sky.
  resetPaint(paint);
  paint.setColor(skColor(NIGHT, 1));
  canvas.drawRect(Skia.XYWHRect(0, 0, width, height), paint);

  const facePoint = projectTreePoint(0, 0, 0, camera, frame);
  const intro = clamp(scene.introProgress ?? 1, 0, 1);
  const clipActive = intro < 1 - 1e-4;
  let clipRadius = Infinity;
  if (clipActive) {
    const startRadius = Math.max(3, TREE_FACE_RADIUS * facePoint.scale * 0.35);
    const coverRadius = Math.hypot(
      Math.max(facePoint.x, width - facePoint.x),
      Math.max(facePoint.y, height - facePoint.y),
    ) + 24;
    clipRadius = treeIntroClipRadius(intro, startRadius, coverRadius);
    const clipPath = Skia.Path.Circle(facePoint.x, facePoint.y, clipRadius);
    canvas.save();
    canvas.clipPath(clipPath, ClipOp.Intersect, true);
    safeDispose(clipPath);
  }

  // 2) Dust, 3) rings.
  drawDust(canvas, paint, scene);
  drawRings(canvas, paint, scene, accent);

  // Project every node once; links and labels share the same projection.
  const projected: ProjectedNode[] = [];
  const projectNode = (n: TreeMapNode): ProjectedNode => {
    const visible = isNodeVisibleAtReveal(n.ageDays, reveal);
    const show = clamp(scene.nodeShows?.get(n.id)?.value ?? (visible ? 1 : 0), 0, 1.3);
    const p = projectTreeNode(n, camera, frame, reduceMotion ? undefined : timeMs);
    const selected = n.id === selectedId;
    const related = !!selectedId && relatedIds.has(n.id);
    const worldRadius = n.kind === 'skill'
      ? skillSphereRadius(n.useCount)
      : TREE_MEMORY_DIAMOND_RADIUS;
    const radius = worldRadius * p.scale * show;
    const bound = n.kind === 'skill' ? radius : radius * 0.8 * Math.SQRT2;
    const depthDim = treeDepthDim(p.depth);
    const baseAlpha = selectedId
      ? (selected ? Math.max(depthDim, 0.8) : related ? depthDim : 0.32)
      : depthDim;
    const alpha = baseAlpha * clamp(show, 0, 1);
    const margin = bound + (selected ? 8 : 0);
    const offscreen = p.x + margin < 0 || p.x - margin > width || p.y + margin < 0 || p.y - margin > height;
    return { n, p, selected, related, show, radius, bound, alpha, offscreen };
  };
  for (const n of layout.nodes) projected.push(projectNode(n));
  const byId = new Map(projected.map((item) => [item.n.id, item]));

  // As in the mock, relations sit behind both their endpoints, including the
  // farther one. A curve can cross the screen even if neither endpoint is on it.
  for (const link of links) {
    const source = byId.get(link.source.id);
    const target = byId.get(link.target.id);
    if (!source || !target) continue;
    const show = Math.min(source.show, target.show);
    if (show < 0.05) continue;
    const lit = source.n.id === selectedId || target.n.id === selectedId;
    drawLink(canvas, paint, scene, accent, source, target, lit, Math.min(show, 1));
  }

  const items: RenderItem[] = [{ kind: 'face', depth: 0 }];
  for (const node of projected) {
    if (node.show >= 0.03 && !node.offscreen) {
      items.push({ kind: 'node', depth: node.p.depth, node });
    }
  }
  const hits: NodeHit[] = [];
  for (const item of sortTreeDepthItems(items)) {
    if (item.kind === 'face') {
      drawFace(canvas, paint, scene, accent, facePoint, facePoint.scale,
        scene.gaze ?? { x: 0, y: 0 }, treeBlinkAmount(timeMs, reduceMotion));
      continue;
    }
    drawNodeShape(canvas, paint, scene, item.node);
    const { n, p, show, bound } = item.node;
    if (show < 0.5 || !isNodeVisibleAtReveal(n.ageDays, reveal)) continue;
    if (clipActive && Math.hypot(p.x - facePoint.x, p.y - facePoint.y) > clipRadius) continue;
    hits.push({ id: n.id, kind: n.kind, label: n.label || n.id, radius: bound,
      x: p.x, y: p.y, depth: p.depth });
  }

  drawLabels(canvas, paint, scene, projected, facePoint);
  if (clipActive) canvas.restore();

  const picture = recorder.finishRecordingAsPicture();
  safeDispose(recorder);
  // Invert drawFace's transform on demand; custom outlines occlude touches
  // just like built-in faces, without testing every star against a path per frame.
  const scale = Math.max(8, TREE_FACE_RADIUS * facePoint.scale) / 50;
  const faceContains = (x: number, y: number) => {
    const u = 50 + (x - facePoint.x) / scale;
    const v = 50 + (y - facePoint.y) / scale;
    if (u < 0 || u > 100 || v < 0 || v > 100) return false;
    return facePaths(face.face, face.outline).heads.some(path => path.contains(u, v));
  };
  return { picture, hits, faceContains };
}
