// bun poc/test-renderer-cache.ts — reused Skia objects and expression/outline geometry in renderer.ts.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { AgentWorld } from '../src/features/agent-world';

const StrokeCap = { Butt: 0, Round: 1, Square: 2 };
const PaintStyle = { Fill: 0, Stroke: 1 };
let builderMakes = 0;
const colorRefs = new Set<Float32Array>();
const detached: MockPath[] = [];
const canvases: MockCanvas[] = [];

class MockPath {
  cmds: any[];
  disposed = false;
  disposeCalls = 0;
  constructor(cmds: any[]) { this.cmds = cmds; }
  dispose() { this.disposeCalls++; this.disposed = true; }
}

class MockPathBuilder {
  cmds: any[] = [];
  reset() { this.cmds = []; return this; }
  moveTo(x: number, y: number) { this.cmds.push({ op: 'moveTo', x, y }); return this; }
  lineTo(x: number, y: number) { this.cmds.push({ op: 'lineTo', x, y }); return this; }
  quadTo(x1: number, y1: number, x2: number, y2: number) {
    this.cmds.push({ op: 'quadTo', x1, y1, x2, y2 }); return this;
  }
  close() { this.cmds.push({ op: 'close' }); return this; }
  detach() {
    const path = new MockPath(this.cmds);
    this.cmds = [];
    detached.push(path);
    return path;
  }
  dispose() {}
}

class MockPaint {
  style = PaintStyle.Fill;
  color = Float32Array.of(0, 0, 0, 1);
  alpha = 1;
  cap = StrokeCap.Butt;
  join = 0;
  width = 1;
  setAntiAlias(_v: boolean) { return this; }
  setColor(c: Float32Array) {
    colorRefs.add(c);
    this.color = Float32Array.from(c);
    this.alpha = c[3];
    return this;
  }
  setAlphaf(a: number) { this.alpha = a; return this; }
  setStyle(s: number) { this.style = s; return this; }
  setStrokeJoin(j: number) { this.join = j; return this; }
  setStrokeCap(c: number) { this.cap = c; return this; }
  setStrokeWidth(w: number) { this.width = w; return this; }
  snapshot() {
    return { style: this.style, cap: this.cap, join: this.join, width: this.width, color: Array.from(this.color), alpha: this.alpha };
  }
}

class MockCanvas {
  ops: any[] = [];
  clear(color: Float32Array) { this.ops.push({ op: 'clear', color: Array.from(color) }); }
  save() { this.ops.push({ op: 'save' }); }
  restore() { this.ops.push({ op: 'restore' }); }
  translate(x: number, y: number) { this.ops.push({ op: 'translate', x, y }); }
  rotate(deg: number) { this.ops.push({ op: 'rotate', deg }); }
  scale(x: number, y: number) { this.ops.push({ op: 'scale', x, y }); }
  clipRect(..._args: any[]) { this.ops.push({ op: 'clipRect' }); }
  clipPath(path: MockPath) {
    assert.equal(path.disposed, false, 'clipPath must not receive a disposed path');
    this.ops.push({ op: 'clipPath' });
  }
  drawPath(path: MockPath, paint: MockPaint) {
    assert.equal(path.disposed, false, 'drawPath must not receive a disposed path');
    this.ops.push({ op: 'drawPath', path, paint: paint.snapshot() });
  }
  drawLine(x1: number, y1: number, x2: number, y2: number, paint: MockPaint) {
    this.ops.push({ op: 'drawLine', x1, y1, x2, y2, paint: paint.snapshot() });
  }
  drawOval(..._args: any[]) { this.ops.push({ op: 'drawOval' }); }
  drawCircle(..._args: any[]) { this.ops.push({ op: 'drawCircle' }); }
  drawRect(..._args: any[]) { this.ops.push({ op: 'drawRect' }); }
  drawRRect(..._args: any[]) { this.ops.push({ op: 'drawRRect' }); }
  drawImageRect(..._args: any[]) { this.ops.push({ op: 'drawImageRect' }); }
}

class MockRecorder {
  beginRecording(_rect: any) {
    const canvas = new MockCanvas();
    canvases.push(canvas);
    return canvas;
  }
  finishRecordingAsPicture() { return { picture: true }; } // no dispose(), like real JSI Pictures
  // deliberately no dispose() on the recorder either: safeDispose must guard it
}

mock.module('@shopify/react-native-skia', () => ({
  ClipOp: { Intersect: 0 },
  PaintStyle,
  StrokeCap,
  StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
  Skia: {
    Paint: () => new MockPaint(),
    PictureRecorder: () => new MockRecorder(),
    PathBuilder: {
      Make: () => { builderMakes++; return new MockPathBuilder(); },
    },
    Path: {
      Circle: (_x: number, _y: number, _r: number) => new MockPath([{ op: 'circle' }]),
    },
    XYWHRect: (x: number, y: number, width: number, height: number) => ({ x, y, width, height }),
  },
}));

const { renderWorldPicture } = await import('../src/features/agent-world/renderer');

const W = 390, H = 780;
function makeWorld(reduced = true) {
  const world = new AgentWorld({ width: W, height: H, reducedMotion: reduced });
  world.press.set(0);
  return world;
}
function addMate(world: AgentWorld, R: number, extra: Record<string, unknown> = {}) {
  const m = world.addMate({
    id: 'm', name: 'm', state: 'idle', face: 'sora', color: '#7ABADC', darkColor: '#6AA8DA',
    outline: Array(48).fill(1), ...extra,
  });
  m.x = 160; m.y = 340; m.R.set(R);
  m.snap();
  m.update(0, 0, world, true);
  return m;
}
const lastFrame = () => canvases[canvases.length - 1];
const quads = (path: MockPath) => path.cmds.filter((c) => c.op === 'quadTo').length;

// Small Mate (R < 42): smooth 48-point outline, 96-point physics untouched, straight eyes as round drawLine.
{
  const world = makeWorld();
  const m = addMate(world, 30);
  assert.equal(m.px.length, 96);
  assert.equal(m.py.length, 96);
  assert.equal(m.r.length, 96);
  const start = detached.length;
  renderWorldPicture(world, null, W, H);
  assert.equal(builderMakes, 1, 'PathBuilder.Make once, then reused via detach()');
  assert.equal(colorRefs.size, 1, 'one reusable Float32Array for synchronous Paint.setColor copies');
  const framePaths = detached.slice(start);
  assert.equal(framePaths.length, 1, 'straight eyes/no mouth use no eye paths');
  assert.equal(quads(framePaths[0]), 48, 'R<42 uses a smooth 48-point subset');
  assert.equal(framePaths[0].disposed, true);
  assert.equal(framePaths[0].disposeCalls, 1);
  const lines = lastFrame().ops.filter((o) => o.op === 'drawLine');
  assert.equal(lines.length, 2, 'normal eyes use drawLine');
  for (const line of lines) {
    assert.equal(line.paint.cap, StrokeCap.Round);
    assert.equal(line.paint.style, PaintStyle.Stroke);
    assert.ok(line.x1 === line.x2, 'normal eye is a straight vertical line');
  }
}

// Second frame reuses the same builder and colour buffer; a large Mate keeps all 96 outline points.
{
  const world = makeWorld();
  const m = addMate(world, 60);
  const start = detached.length;
  renderWorldPicture(world, null, W, H);
  renderWorldPicture(world, null, W, H);
  assert.equal(builderMakes, 1, 'builder is never re-created across frames');
  assert.equal(colorRefs.size, 1, 'colour scratch buffer is never re-allocated');
  assert.equal(quads(detached[start]), 96, 'R>=42 keeps the 96-point outline');
  for (const path of detached.slice(start)) {
    assert.equal(path.disposed, true, 'every detached path is disposed after recording');
  }
  assert.equal(m.r.length, 96);
}

// Happy/sleep expressions still take the quadratic eye path (not flattened by the straight-eye fast path).
{
  const world = makeWorld();
  const m = addMate(world, 60);
  m.happy.set(1);
  let start = detached.length;
  renderWorldPicture(world, null, W, H);
  let framePaths = detached.slice(start);
  assert.deepEqual(framePaths.map(quads).sort((a, b) => a - b), [1, 1, 96], 'happy eyes stay curved');
  assert.equal(lastFrame().ops.filter((o) => o.op === 'drawLine').length, 0);

  m.happy.set(0);
  m.sleep.set(1);
  start = detached.length;
  renderWorldPicture(world, null, W, H);
  framePaths = detached.slice(start);
  assert.deepEqual(framePaths.map(quads).sort((a, b) => a - b), [1, 1, 96], 'sleeping eyes stay curved');
  for (const path of framePaths) assert.equal(path.disposed, true);
}

// Group crews: member eyes also use drawLine for normal/open eyes and dispose their outline paths.
{
  const world = makeWorld();
  const member = addMate(world, 20, { id: 'member' });
  const group = addMate(world, 60, { id: 'group', members: ['member'] });
  group.x = 200; group.y = 360; group.snap(); group.update(0, 0, world, true);
  const start = detached.length;
  renderWorldPicture(world, null, W, H);
  const framePaths = detached.slice(start);
  assert.ok(framePaths.length >= 2);
  assert.ok(framePaths.every((p) => p.disposed && p.disposeCalls === 1));
  // The group's crew draws two open eyes with rounded line caps; outer group + member bodies are paths.
  const lines = lastFrame().ops.filter((o) => o.op === 'drawLine');
  assert.equal(lines.length, 4, 'two eyes for the standalone Mate and two in the crew');
  world.removeMate(member);
  renderWorldPicture(world, null, W, H);
  assert.equal(lastFrame().ops.filter((o) => o.op === 'drawLine').length, 0, 'roster removal invalidates the crew lookup');
  assert.ok(lines.every((l) => l.paint.cap === StrokeCap.Round));
}

console.log('renderer: builder/colour reuse, 48-point small outlines, straight drawLine eyes and expression paths passed');
