// bun poc/test-intro-render.ts — Skia overlay checks for the #262 Intro with a tiny fake Skia.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const StrokeCap = { Butt: 0, Round: 1, Square: 2 };
const PaintStyle = { Fill: 0, Stroke: 1 };
const canvases: MockCanvas[] = [];

class MockPath {
  cmds: any[]; disposed = false;
  constructor(cmds: any[]) { this.cmds = cmds; }
  dispose() { this.disposed = true; }
}
class MockPathBuilder {
  cmds: any[] = [];
  moveTo(x: number, y: number) { this.cmds.push({ op: 'moveTo', x, y }); return this; }
  lineTo(x: number, y: number) { this.cmds.push({ op: 'lineTo', x, y }); return this; }
  quadTo(x1: number, y1: number, x2: number, y2: number) { this.cmds.push({ op: 'quadTo', x1, y1, x2, y2 }); return this; }
  cubicTo(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) { this.cmds.push({ op: 'cubicTo', x1, y1, x2, y2, x3, y3 }); return this; }
  close() { this.cmds.push({ op: 'close' }); return this; }
  detach() { return new MockPath(this.cmds); }
  dispose() {}
}
class MockPaint {
  style = PaintStyle.Fill; color = Float32Array.of(0, 0, 0, 1); alpha = 1; width = 1; cap = 0; join = 0;
  setAntiAlias(_v: boolean) { return this; }
  setColor(c: Float32Array) { this.color = Float32Array.from(c); this.alpha = c[3]!; return this; }
  setAlphaf(a: number) { this.alpha = a; return this; }
  setStyle(s: number) { this.style = s; return this; }
  setStrokeCap(c: number) { this.cap = c; return this; }
  setStrokeJoin(j: number) { this.join = j; return this; }
  setStrokeWidth(w: number) { this.width = w; return this; }
  snapshot() { return { style: this.style, color: Array.from(this.color), alpha: this.alpha, width: this.width, cap: this.cap }; }
}
class MockCanvas {
  ops: any[] = [];
  clear(color: Float32Array) { this.ops.push({ op: 'clear', color: Array.from(color) }); }
  save() { this.ops.push({ op: 'save' }); }
  restore() { this.ops.push({ op: 'restore' }); }
  translate(x: number, y: number) { this.ops.push({ op: 'translate', x, y }); }
  rotate(deg: number) { this.ops.push({ op: 'rotate', deg }); }
  scale(x: number, y: number) { this.ops.push({ op: 'scale', x, y }); }
  clipRect() { this.ops.push({ op: 'clipRect' }); }
  clipPath() { this.ops.push({ op: 'clipPath' }); }
  drawPath(path: MockPath, paint: MockPaint) {
    assert.equal(path.disposed, false, 'path must not be disposed before drawing');
    this.ops.push({ op: 'drawPath', paint: paint.snapshot(), cmds: path.cmds.length });
  }
  drawLine(x1: number, y1: number, x2: number, y2: number, paint: MockPaint) { this.ops.push({ op: 'drawLine', paint: paint.snapshot() }); }
  drawOval() { this.ops.push({ op: 'drawOval' }); }
  drawCircle(x: number, y: number, r: number, paint: MockPaint) { this.ops.push({ op: 'drawCircle', x, y, r, paint: paint.snapshot() }); }
  drawRect() { this.ops.push({ op: 'drawRect' }); }
  drawRRect() { this.ops.push({ op: 'drawRRect' }); }
  drawImageRect() { this.ops.push({ op: 'drawImageRect' }); }
}
class MockRecorder {
  beginRecording() { const c = new MockCanvas(); canvases.push(c); return c; }
  finishRecordingAsPicture() { return { picture: true }; }
}

mock.module('@shopify/react-native-skia', () => ({
  ClipOp: { Intersect: 1 },
  PaintStyle, StrokeCap, StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
  Skia: {
    Paint: () => new MockPaint(),
    PictureRecorder: () => new MockRecorder(),
    PathBuilder: { Make: () => new MockPathBuilder() },
    Path: { Circle: () => new MockPath([{ op: 'circle' }]) },
    XYWHRect: (x: number, y: number, width: number, height: number) => ({ x, y, width, height }),
  },
}));

const { AgentWorld } = await import('../src/features/agent-world');
const { renderWorldPicture } = await import('../src/features/agent-world/renderer');
const { INTRO_CAST, introBox } = await import('../src/features/auth/intro-logic');
const { IntroScene } = await import('../src/features/auth/intro-scene');
const { drawIntroOver } = await import('../src/features/auth/intro-render');

const W = 390, H = 780, BAR = 34, BOTTOM = 24;
const nearColor = (actual: number[], expected: number[], eps = 1.5, msg = '') => {
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(actual[i]! - expected[i]! / 255) <= eps / 255, `${msg} ch${i}: ${actual[i]} ≈ ${expected[i]}`);
};
function make(dark: boolean, reduced: boolean) {
  const world = new AgentWorld({ width: W, height: H, dark, reducedMotion: reduced });
  for (const c of INTRO_CAST) world.addMate({ ...c });
  world.press.set(0);
  let box = introBox(W, BAR, H - BOTTOM - 300, 'cover');
  const scene = new IntroScene({ box: () => box });
  world.setScene(scene);
  return { world, scene, setBox: (b: typeof box) => { box = b; } };
}
const frame = (world: any, seconds: number) => {
  const n = Math.ceil(seconds / (1 / 60));
  for (let i = 0; i < n; i++) world.frame(1 / 60);
};
const freshCanvas = () => { const c = new MockCanvas(); return c; };

// ---- renderer `over` runs after every mate is drawn ----
{
  const world = new AgentWorld({ width: W, height: H, reducedMotion: true });
  world.press.set(0);
  const m = world.addMate({ ...INTRO_CAST[0] });
  m.x = 100; m.y = 200; m.R.set(40); m.snap(); m.update(0, 0, world, true);
  let called = false;
  renderWorldPicture(world, null, W, H, undefined, undefined, (canvas) => { called = true; canvas.drawCircle(1, 2, 3, new MockPaint()); });
  assert.equal(called, true);
  const ops = canvases[canvases.length - 1]!.ops;
  assert.equal(ops[ops.length - 1].op, 'drawCircle', 'over is recorded after the body');
  assert.ok(ops.some((o) => o.op === 'drawPath'), 'body was drawn first');
}

// ---- Dark cover: lit=0 is the night face; after the .66s light-up it becomes the white face ----
{
  const { world, scene } = make(true, false);
  scene.enter(world, 'cover', null, true);
  world.frame(1 / 60);
  let c = freshCanvas();
  drawIntroOver(c, world, scene);
  const sky = c.ops.find((o) => o.op === 'drawRect');
  assert.ok(sky);
  // sky paint is not captured on drawRect mock, so inspect via paths/fills below.
  const fills = c.ops.filter((o) => o.op === 'drawPath' && o.paint.style === PaintStyle.Fill);
  nearColor(fills[1].paint.color, [40, 44, 52], 2, 'dark cover face before light-up is NIGHT');
  frame(world, 0.9);
  c = freshCanvas();
  drawIntroOver(c, world, scene);
  const fills2 = c.ops.filter((o) => o.op === 'drawPath' && o.paint.style === PaintStyle.Fill);
  nearColor(fills2[1].paint.color, [220, 223, 228], 2, 'dark cover face after light-up is #DCDFE4');
}

// ---- Reduced cover: finished white face immediately (lit=1) ----
{
  const { world, scene } = make(true, true);
  scene.enter(world, 'cover', null, true);
  world.frame(1 / 60);
  const c = freshCanvas();
  drawIntroOver(c, world, scene);
  const fills = c.ops.filter((o) => o.op === 'drawPath' && o.paint.style === PaintStyle.Fill);
  nearColor(fills[1].paint.color, [220, 223, 228], 2, 'reduced dark cover is the finished white face');
  assert.ok(c.ops.filter((o) => o.op === 'drawPath').every((o) => o.cmds > 0));
}

// ---- Ghost guide: delayed normally, static dot under reduced motion, immediate on reduced big ----
{
  const { world, scene, setBox } = make(false, true);
  setBox(introBox(W, BAR, H - BOTTOM - 150, 'touch'));
  scene.enter(world, 'touch', 'cover', false);
  world.frame(1 / 60);
  let c = freshCanvas();
  drawIntroOver(c, world, scene);
  const dot = c.ops.find((o) => o.op === 'drawCircle' && o.paint.style === PaintStyle.Fill);
  assert.ok(dot, 'reduced touch shows the static finger guide');
  assert.ok(dot.r > 15 && dot.r < 25);
  nearColor(dot.paint.color, [255, 255, 255], 1);
  assert.ok(!c.ops.some((o) => o.op === 'drawCircle' && o.paint.style === PaintStyle.Stroke), 'no ripple animation in reduced motion');
  assert.equal(dot.x, world.mates[0].x + world.mates[0].ox + world.mates[0].R.x * 0.34);
}
{
  const { world, scene, setBox } = make(false, false);
  setBox(introBox(W, BAR, H - BOTTOM - 150, 'touch'));
  scene.enter(world, 'touch', 'cover', false);
  world.frame(1 / 60);
  let c = freshCanvas();
  drawIntroOver(c, world, scene);
  assert.ok(!c.ops.some((o) => o.op === 'drawCircle'), 'normal touch hides the ghost before 1.5s');
  frame(world, 2.1);
  c = freshCanvas();
  drawIntroOver(c, world, scene);
  assert.ok(c.ops.some((o) => o.op === 'drawCircle' && o.paint.style === PaintStyle.Fill), 'finger dot appears');
  assert.ok(c.ops.some((o) => o.op === 'drawCircle' && o.paint.style === PaintStyle.Stroke), 'ripple appears');
}
{
  const { world, scene, setBox } = make(false, true);
  setBox(introBox(W, BAR, H - BOTTOM - 150, 'big'));
  scene.enter(world, 'big', 'work', false);
  world.frame(1 / 60);
  const c = freshCanvas();
  drawIntroOver(c, world, scene);
  assert.ok(c.ops.some((o) => o.op === 'drawCircle' && o.paint.style === PaintStyle.Fill), 'reduced big shows the static guide immediately');
}

console.log('intro render: over order, dark/reduced cover face, ghost guide passed');
