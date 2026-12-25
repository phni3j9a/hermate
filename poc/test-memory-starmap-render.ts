// bun poc/test-memory-starmap-render.ts — StarMap Skia renderer reuse (#252)
// with a tiny fake Skia: one shared SkPaint / PathBuilder, cached tree-ring
// paths and label placement while the camera is still, cached ellipsized skill
// labels, unchanged ring geometry and live hit testing, and guarded disposal.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import {
  TREE_MEMORY_DIAMOND_RADIUS, TREE_RINGS, cutoffAgeDaysForReveal,
  defaultTreeCamera, fitTreeMapProjection, isNodeVisibleAtReveal, layoutTreeMap,
  projectTreeNode, projectTreePoint, skillSphereRadius, treeRingRadius,
} from '../src/features/memory/starmap/treering';

const NOW = 1_800_000_000;
const DAY = 86_400;
const WIDTH = 390;
const HEIGHT = 844;
const RING_STEPS = 72;

// ---------------------------------------------------------------- fake Skia
interface FakeStep { type: 'move' | 'line' | 'quad' | 'close'; x?: number; y?: number; cx?: number; cy?: number }
interface FakePath {
  kind: 'svg' | 'circle' | 'builder';
  steps: FakeStep[];
  closed: boolean;
  disposed: number;
  dispose?: () => void;
  contains: (x: number, y: number) => boolean;
}
interface FakePaint {
  style: number;
  disposed: number;
  dispose?: () => void;
  setAntiAlias(v: boolean): void;
  setShader(s: unknown): void;
  setStyle(s: number): void;
  setStrokeWidth(v: number): void;
  setStrokeCap(c: number): void;
  setStrokeJoin(j: number): void;
  setColor(c: unknown): void;
}

const state = {
  omitDispose: false,
  paintCreates: 0,
  paintDisposes: 0,
  builderCreates: 0,
  builderDisposes: 0,
  detachCalls: 0,
  shaderCreates: 0,
  shaderDisposes: 0,
  recorderDisposes: 0,
  drawPaths: [] as { path: FakePath; paint: FakePaint }[],
  drawnTexts: [] as { text: string; x: number; y: number }[],
  measureTexts: [] as string[],
  pictures: [] as { disposed: number; dispose?: () => void }[],
};

function makePath(
  kind: FakePath['kind'], steps: FakeStep[], closed: boolean, contains: (x: number, y: number) => boolean,
): FakePath {
  const path: FakePath = { kind, steps, closed, disposed: 0, contains };
  if (!state.omitDispose) {
    path.dispose = () => {
      path.disposed++;
    };
  }
  return path;
}

function makePaint(): FakePaint {
  const paint: FakePaint = {
    style: 0,
    disposed: 0,
    setAntiAlias(v) { void v; },
    setShader(s) { void s; },
    setStyle(s) { paint.style = s; },
    setStrokeWidth(v) { void v; },
    setStrokeCap(c) { void c; },
    setStrokeJoin(j) { void j; },
    setColor(c) { void c; },
  };
  if (!state.omitDispose) {
    paint.dispose = () => {
      paint.disposed++;
      state.paintDisposes++;
    };
  }
  return paint;
}

function makeBuilder() {
  let steps: FakeStep[] = [];
  let closed = false;
  const builder: any = {
    moveTo(x: number, y: number) { steps.push({ type: 'move', x, y }); return builder; },
    lineTo(x: number, y: number) { steps.push({ type: 'line', x, y }); return builder; },
    quadTo(cx: number, cy: number, x: number, y: number) { steps.push({ type: 'quad', cx, cy, x, y }); return builder; },
    close() { closed = true; steps.push({ type: 'close' }); return builder; },
    detach() {
      state.detachCalls++;
      const path = makePath('builder', steps, closed, () => false);
      steps = [];
      closed = false;
      return path;
    },
  };
  if (!state.omitDispose) {
    builder.dispose = () => {
      state.builderDisposes++;
    };
  }
  return builder;
}

function makeCanvas() {
  return {
    drawRect() {},
    drawCircle() {},
    drawRRect() {},
    drawPath(path: FakePath, paint: FakePaint) {
      state.drawPaths.push({ path, paint });
    },
    save() {},
    restore() {},
    translate() {},
    scale() {},
    rotate() {},
    clipPath() {},
  };
}

function makeRecorder() {
  const recorder: any = {
    beginRecording() { return makeCanvas(); },
    finishRecordingAsPicture() {
      const picture: { disposed: number; dispose?: () => void } = { disposed: 0 };
      if (!state.omitDispose) picture.dispose = () => { picture.disposed++; };
      state.pictures.push(picture);
      return picture;
    },
  };
  if (!state.omitDispose) {
    recorder.dispose = () => {
      state.recorderDisposes++;
    };
  }
  return recorder;
}

mock.module('@shopify/react-native-skia', () => ({
  ClipOp: { Intersect: 0 },
  PaintStyle: { Fill: 0, Stroke: 1 },
  StrokeCap: { Butt: 0, Round: 1 },
  StrokeJoin: { Miter: 0, Round: 1 },
  TileMode: { Clamp: 0 },
  Skia: {
    Paint: () => {
      state.paintCreates++;
      return makePaint();
    },
    PathBuilder: {
      Make: () => {
        state.builderCreates++;
        return makeBuilder();
      },
    },
    PictureRecorder: () => makeRecorder(),
    Path: {
      MakeFromSVGString: (d: string) => makePath('svg', [], false, () => false),
      Circle: (x: number, y: number, r: number) => makePath(
        'circle', [], false, (px, py) => Math.hypot(px - x, py - y) <= r,
      ),
    },
    Shader: {
      MakeRadialGradient: () => {
        state.shaderCreates++;
        const shader: { dispose?: () => void } = {};
        if (!state.omitDispose) shader.dispose = () => { state.shaderDisposes++; };
        return shader;
      },
    },
    RRectXY: (rect: unknown, rx: number, ry: number) => ({ rect, rx, ry }),
    XYWHRect: (x: number, y: number, width: number, height: number) => ({ x, y, width, height }),
    Point: (x: number, y: number) => ({ x, y }),
  },
}));

mock.module('../src/features/memory/starmap/skia-text', () => ({
  measureText(text: string) {
    state.measureTexts.push(text);
    return Array.from(text).length * 7;
  },
  drawText(_canvas: unknown, text: string, x: number, y: number) {
    state.drawnTexts.push({ text, x, y });
  },
}));

const { renderTreeMapPicture, disposeTreeMapRenderResources } = await import(
  '../src/features/memory/starmap/render'
);

// ---------------------------------------------------------------- fixtures
const nodes = [
  {
    id: 'skill-long', kind: 'skill', label: 'とても長い名前のスキルでラベルを省略する必要があります',
    category: 'general', useCount: 8, state: 'active', createdBy: null, pinned: false,
    timestamp: NOW - 3 * DAY,
  },
  {
    id: 'skill-rare', kind: 'skill', label: 'まれなスキル', category: 'general', useCount: 0,
    state: 'active', createdBy: null, pinned: false, timestamp: NOW - 12 * DAY,
  },
  {
    id: 'memory-a', kind: 'memory', memorySource: 'memory', label: '新しい記憶', category: 'memory',
    useCount: 0, state: 'active', createdBy: null, pinned: false, timestamp: NOW - 1 * DAY,
  },
  {
    id: 'memory-b', kind: 'memory', memorySource: 'profile', label: '古いユーザー情報', category: 'memory',
    useCount: 0, state: 'active', createdBy: null, pinned: false, timestamp: NOW - 45 * DAY,
  },
] as any[];

const layout = layoutTreeMap({ nodes }, NOW);
const links = [
  { source: layout.byId.get('skill-long')!, target: layout.byId.get('memory-a')! },
  { source: layout.byId.get('skill-rare')!, target: layout.byId.get('memory-b')! },
];
const relatedIds = new Set<string>();
const frame = fitTreeMapProjection(WIDTH, HEIGHT, { top: 120, bottom: 170, side: 16 });
const camera = defaultTreeCamera();

const scene = (over: Record<string, unknown> = {}) => ({
  width: WIDTH,
  height: HEIGHT,
  layout,
  links,
  selectedId: null,
  relatedIds,
  camera,
  frame,
  reveal: 1,
  face: { face: 'sora', accent: { r: 200, g: 80, b: 90 } },
  reduceMotion: false,
  timeMs: 1000,
  gaze: { x: 0, y: 0 },
  introProgress: 1,
  ...over,
}) as any;

function isRingPath(path: FakePath): boolean {
  return path.kind === 'builder' && path.closed && path.steps.length === RING_STEPS + 2;
}
function isLinkPath(path: FakePath): boolean {
  return path.kind === 'builder' && !path.closed && path.steps.length === 2;
}

function resetRenderer() {
  state.omitDispose = false;
  disposeTreeMapRenderResources();
  state.paintCreates = 0;
  state.paintDisposes = 0;
  state.builderCreates = 0;
  state.builderDisposes = 0;
  state.detachCalls = 0;
  state.shaderCreates = 0;
  state.shaderDisposes = 0;
  state.recorderDisposes = 0;
  state.drawPaths = [];
  state.drawnTexts = [];
  state.measureTexts = [];
  state.pictures = [];
}

// ---------------------------------------------------------------- 1. shared paint / builder / ring cache / label cache
resetRenderer();
const r1 = renderTreeMapPicture(scene({ timeMs: 1000 }));
const frame1Paths = state.drawPaths.slice();
const frame1Rings = frame1Paths.filter((d) => isRingPath(d.path)).map((d) => d.path);
const frame1SharedPaint = frame1Paths[0]!.paint;
const frame1Labels = state.drawnTexts.slice();
assert.equal(frame1Rings.length, TREE_RINGS.length, 'one ring path per ring');
assert.equal(frame1Paths.filter((d) => isLinkPath(d.path)).length, links.length);
assert.equal(state.paintCreates, 1, 'one shared SkPaint allocated');
assert.equal(state.builderCreates, 1, 'one shared PathBuilder allocated');
assert.equal(state.detachCalls, TREE_RINGS.length + links.length);
assert(frame1Paths.every((d) => d.paint === frame1SharedPaint), 'all draw commands reuse the same SkPaint');
assert(state.pictures.length === 1 && state.pictures[0]!.disposed === 0, 'picture is handed off, not disposed by renderer');
assert(frame1Labels.length > 0, 'labels drawn on frame 1');
assert(frame1Labels.some((t) => t.text.includes('とても長い') && t.text.endsWith('…')), 'long skill label ellipsized');

// Second frame: camera still (same camera/frame), only timeMs changes (dust/bob).
const drawStart2 = state.drawPaths.length;
const textStart2 = state.drawnTexts.length;
const measureStart2 = state.measureTexts.length;
const r2 = renderTreeMapPicture(scene({ timeMs: 2000 }));
const frame2Paths = state.drawPaths.slice(drawStart2);
const frame2Rings = frame2Paths.filter((d) => isRingPath(d.path)).map((d) => d.path);
const frame2Labels = state.drawnTexts.slice(textStart2);
assert.equal(state.paintCreates, 1, 'SkPaint reused across frames');
assert.equal(state.builderCreates, 1, 'PathBuilder reused across frames');
assert.equal(state.detachCalls, TREE_RINGS.length + links.length * 2, 'still camera reuses ring paths, only links rebuild');
assert.deepEqual(frame2Rings, frame1Rings, 'still camera reuses the exact cached ring path objects');
assert(frame1Rings.every((p) => p.disposed === 0), 'cached ring paths stay alive while reused');
assert(frame2Paths.every((d) => d.paint === frame1SharedPaint), 'frame 2 draws with the same SkPaint');
assert.equal(state.measureTexts.length, measureStart2, 'still camera + settled shows reuses label placement & ellipsis');
assert.deepEqual(
  frame2Labels.map((t) => [t.text, t.x, t.y]),
  frame1Labels.map((t) => [t.text, t.x, t.y]),
  'cached labels keep the same text and placement',
);
assert.notEqual(r1.picture, r2.picture, 'each frame records its own picture');
assert.equal(r2.picture.disposed, 0);

// Hit testing stays live (uses the current frame's bob, not the cached label frame).
const cutoff = cutoffAgeDaysForReveal(1);
const expectedHits = new Map<string, { x: number; y: number; radius: number; depth: number }>();
for (const n of layout.nodes) {
  if (!isNodeVisibleAtReveal(n.ageDays, 1)) continue;
  const p = projectTreeNode(n, camera, frame, 2000);
  const worldRadius = n.kind === 'skill' ? skillSphereRadius(n.useCount) : TREE_MEMORY_DIAMOND_RADIUS;
  const radius = worldRadius * p.scale;
  const bound = n.kind === 'skill' ? radius : radius * 0.8 * Math.SQRT2;
  const offscreen = p.x + bound < 0 || p.x - bound > WIDTH || p.y + bound < 0 || p.y - bound > HEIGHT;
  assert(n.ageDays >= cutoff - 1e-6);
  if (!offscreen) expectedHits.set(n.id, { x: p.x, y: p.y, radius: bound, depth: p.depth });
}
assert.equal(r2.hits.length, expectedHits.size, 'hit list includes every on-screen visible node');
for (const hit of r2.hits) {
  const expected = expectedHits.get(hit.id);
  assert(expected, `unexpected hit ${hit.id}`);
  assert(Math.abs(hit.x - expected.x) < 1e-9, `${hit.id} live x`);
  assert(Math.abs(hit.y - expected.y) < 1e-9, `${hit.id} live y`);
  assert(Math.abs(hit.radius - expected.radius) < 1e-9, `${hit.id} live radius`);
  assert(Math.abs((hit.depth ?? 0) - expected.depth) < 1e-9, `${hit.id} live depth`);
}

// ---------------------------------------------------------------- 2. selection & reveal invalidate label placement, not rings
const drawStart3 = state.drawPaths.length;
const textStart3 = state.drawnTexts.length;
const measureStart3 = state.measureTexts.length;
const selectedRelated = new Set(['skill-rare']);
renderTreeMapPicture(scene({ timeMs: 2000, selectedId: 'skill-rare', relatedIds: selectedRelated }));
const selectedTexts = state.drawnTexts.slice(textStart3).map((t) => t.text);
assert(selectedTexts.includes('まれなスキル'), 'selected low-use skill shows its label');
assert(state.measureTexts.length > measureStart3, 'selection recomputes label placement');
assert.deepEqual(
  state.drawPaths.slice(drawStart3).filter((d) => isRingPath(d.path)).map((d) => d.path),
  frame1Rings,
  'selection keeps the still-camera ring cache',
);

const longEllipsized = frame1Labels.find((t) => t.text.includes('とても長い'))!.text;
const drawStart4 = state.drawPaths.length;
const textStart4 = state.drawnTexts.length;
const measureStart4 = state.measureTexts.length;
renderTreeMapPicture(scene({ timeMs: 2000, reveal: 0.5 }));
const revealTexts = state.drawnTexts.slice(textStart4).map((t) => t.text);
assert(state.measureTexts.length > measureStart4, 'reveal change recomputes label placement');
assert(!revealTexts.includes(longEllipsized), 'hidden recent skill label is dropped at earlier reveal');
assert.deepEqual(
  state.drawPaths.slice(drawStart4).filter((d) => isRingPath(d.path)).map((d) => d.path),
  frame1Rings,
  'reveal change keeps the still-camera ring cache',
);

// ---------------------------------------------------------------- 3. camera move rebuilds ring paths with unchanged geometry
const movedCamera = { ...camera, yaw: camera.yaw + 0.05 };
const drawStart5 = state.drawPaths.length;
const detachStart5 = state.detachCalls;
renderTreeMapPicture(scene({ timeMs: 2500, camera: movedCamera }));
assert.equal(state.builderCreates, 1, 'camera move still reuses the PathBuilder');
assert.equal(state.detachCalls, detachStart5 + TREE_RINGS.length + links.length);
assert(frame1Rings.every((p) => p.disposed === 1), 'old cached ring paths disposed on camera move');
const movedRings = state.drawPaths.slice(drawStart5).filter((d) => isRingPath(d.path)).map((d) => d.path);
assert.equal(movedRings.length, TREE_RINGS.length);
assert(movedRings.every((p) => !frame1Rings.includes(p) && p.disposed === 0));
for (let ri = 0; ri < TREE_RINGS.length; ri++) {
  const ring = TREE_RINGS[ri]!;
  const radius = treeRingRadius(ring.ageDays);
  const path = movedRings[ri]!;
  assert.equal(path.steps[0]!.type, 'move');
  for (let i = 0; i <= RING_STEPS; i++) {
    const a = (i / RING_STEPS) * Math.PI * 2;
    const expected = projectTreePoint(
      Math.cos(a) * radius, 0, Math.sin(a) * radius, movedCamera, frame,
    );
    const step = path.steps[i]!;
    assert(step.type === 'move' || step.type === 'line');
    assert(Math.abs(step.x! - expected.x) < 1e-9 && Math.abs(step.y! - expected.y) < 1e-9,
      `ring ${ring.key} point ${i} matches direct trig projection`);
  }
  assert.equal(path.steps[RING_STEPS + 1]!.type, 'close');
}

// ---------------------------------------------------------------- 4. ellipsized label string reused while camera moves
const yawA = camera.yaw + 0.1;
const yawB = camera.yaw + 0.2;
const textStartA = state.drawnTexts.length;
renderTreeMapPicture(scene({ timeMs: 2600, camera: { ...camera, yaw: yawA } }));
const labelsA = state.drawnTexts.slice(textStartA).map((t) => t.text);
assert(labelsA.includes(longEllipsized), 'moving camera still shows the ellipsized label');
const measureAfterA = state.measureTexts.length;
const textStartB = state.drawnTexts.length;
const drawStartB = state.drawPaths.length;
renderTreeMapPicture(scene({ timeMs: 2700, camera: { ...camera, yaw: yawB } }));
const measureDeltaB = state.measureTexts.length - measureAfterA;
assert.equal(measureDeltaB, TREE_RINGS.length,
  'moving camera only re-measures ring labels; ellipsized skill text/width is cached');
const labelsB = state.drawnTexts.slice(textStartB).map((t) => t.text);
assert(labelsB.includes(longEllipsized), 'cached ellipsized label is reused in later frames');

// Sub-pixel camera drift (still camera settle) stays on the same caches.
const ringsBeforeDrift = state.drawPaths.slice(drawStartB).filter((d) => isRingPath(d.path)).map((d) => d.path);
assert.equal(ringsBeforeDrift.length, TREE_RINGS.length);
const drawStartC = state.drawPaths.length;
const measureStartC = state.measureTexts.length;
renderTreeMapPicture(scene({ timeMs: 2800, camera: { ...camera, yaw: yawB + 5e-5 } }));
assert.equal(state.measureTexts.length, measureStartC, 'sub-pixel camera drift reuses label placement');
assert.deepEqual(
  state.drawPaths.slice(drawStartC).filter((d) => isRingPath(d.path)).map((d) => d.path),
  ringsBeforeDrift,
  'sub-pixel camera drift reuses ring paths',
);

// ---------------------------------------------------------------- 5. disposal: cached resources released, pictures untouched, guard safe
assert(state.pictures.every((p) => p.disposed === 0), 'renderer never disposes pictures (hook owns them)');
const liveRings = state.drawPaths.slice(drawStartC).filter((d) => isRingPath(d.path)).map((d) => d.path);
disposeTreeMapRenderResources();
assert(liveRings.every((p) => p.disposed === 1), 'cached ring paths disposed on unmount');
assert.equal(state.paintDisposes, 1, 'shared SkPaint disposed on unmount');
assert.equal(state.builderDisposes, 1, 'shared PathBuilder disposed on unmount');
assert(state.pictures.every((p) => p.disposed === 0), 'unmount resource cleanup leaves pictures to the hook');

// At maximum zoom the same camera can see >8dp of movement between bob extrema.
const front = layoutTreeMap({ nodes: [{ ...nodes[1], timestamp: NOW }] }, NOW);
const star = front.nodes[0]!;
const zoomed = scene({
  width: 430, frame: fitTreeMapProjection(430, HEIGHT, { top: 120, bottom: 170, side: 16 }),
  layout: front, links: [], selectedId: star.id,
  camera: { yaw: Math.PI / 2 - star.angle, pitch: 0.18, zoom: 2.6 },
});
let lastBottom = -Infinity;
for (const phase of [Math.PI / 2, 3 * Math.PI / 2]) {
  const start = state.drawnTexts.length;
  const result = renderTreeMapPicture({ ...zoomed, timeMs: (phase - star.angle) / 0.0009 });
  const hit = result.hits[0]!;
  const label = state.drawnTexts.slice(start).find(t => t.text === star.label)!;
  const bottom = hit.y + hit.radius;
  assert(bottom - lastBottom > 8, 'bob moves the front edge beyond the original gap');
  assert(label.y - 10 >= bottom + 7, 'label stays outside the selected outline');
  lastBottom = bottom;
}
disposeTreeMapRenderResources();

// Missing dispose methods (odd native/JSI builds) must not throw anywhere.
state.omitDispose = true;
const textureGuard = renderTreeMapPicture(scene({ timeMs: 3000 }));
assert(textureGuard.picture);
disposeTreeMapRenderResources();
assert.doesNotThrow(() => disposeTreeMapRenderResources(), 'double dispose is a no-op');
state.omitDispose = false;

console.log('memory starmap render: shared paint/builder, cached rings/labels/ellipsis, live hits and guarded disposal OK');
