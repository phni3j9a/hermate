// bun poc/test-team-smoothness.ts — deterministic 120 Hz clock, grab response and label sizing.
import assert from 'node:assert/strict';
import { AgentWorld, TeamScene, labelLayout, spanAt } from '../src/features/agent-world';
import { frameLoop, nextFrame, type FramePace } from '../src/features/agent-world/director';

const region = { x0: 0, y0: 100, x1: 390, y1: 680 };
const scene = new TeamScene({ region });
const world = new AgentWorld({ scene });
const mate = world.addMate({ id: 'a', x: 195, y: 390, outline: Array(48).fill(1) });
mate.ph = 0;
mate.nextBlink = mate.glance.t = Infinity;
for (let i = 0; i < 360; i++) world.frame(1 / 120);
assert.equal(nextFrame(world), 'idle');
for (const spring of [mate.gx, mate.gy]) {
  spring.t = 0.4;
  assert.equal(nextFrame(world), 'active');
  spring.set(0);
}
mate.blink = world.t;
assert.equal(nextFrame(world), 'active');
world.t += 0.159;
assert.equal(nextFrame(world), 'active');
world.t += 0.002;
assert.equal(nextFrame(world), 'idle');
world.setScene({ heap: true });
mate.gx.t = 0.4;
assert.equal(nextFrame(world), 'idle', 'other heaps do not opt in to full-rate gaze');
world.setScene(scene);
world.setReducedMotion(true);
assert.equal(nextFrame(world), false);

let raf: FrameRequestCallback | null = null;
globalThis.requestAnimationFrame = cb => { assert.equal(raf, null); raf = cb; return 1; };
globalThis.cancelAnimationFrame = () => { raf = null; };
function step(ts: number) {
  const cb = raf;
  assert.ok(cb);
  raf = null;
  cb(ts);
}
for (const fps of [scene.idleFps, 30] as const) {
  const painted: number[] = [];
  let i = 0;
  const loop = frameLoop(() => { painted.push(i); return 'idle'; }, fps);
  loop.wake();
  for (; i < 120; i++) step(i * 1000 / 120 + 0.8 * Math.sin(i * 0.83));
  assert.deepEqual(painted, Array.from({ length: fps }, (_, i) => i * 120 / fps), 'no deadline drift');
  loop.stop();
}
{
  let pace: FramePace = 'active', paints = 0;
  const clock = new AgentWorld();
  const loop = frameLoop((dt, elapsed) => {
    const t = clock.t;
    clock.frame(dt, elapsed);
    assert.ok(Math.abs(clock.t - t - dt) < 1e-9 && dt <= 0.034, 'no phase jump on a long rAF');
    paints++;
    return pace;
  }, scene.idleFps);
  loop.wake();
  step(0);
  pace = 'idle';
  for (let i = 1; i <= 24; i++) step(i * 1000 / 120);
  assert.equal(paints, 25, 'keep following the display for 200 ms');
  step(209);
  assert.equal(paints, 25);
  loop.wake(); step(211);
  assert.equal(paints, 26, 'touch bypasses the limiter');
  step(1200);
  loop.stop();
  const t = clock.t;
  clock.frame(1);
  assert.ok(Math.abs(clock.t - t - 0.034) < 1e-9);
}

// A tiny deformation can move an intersection across a concavity, even if
// every sixth vertex barely moves. Always compare against this frame's span.
{
  const heap = new TeamScene({ region: { x0: 7, y0: 150, x1: 383, y1: 672 } });
  const w = new AgentWorld({ scene: heap });
  const outline = Array.from({ length: 48 }, (_, j) => 1 + 0.38 * Math.cos(j * Math.PI / 24 * 5 + 17));
  for (let i = 0; i < 6; i++) {
    const m = w.addMate({ id: String(i), outline, state: i % 3 ? 'idle' : 'wait', line: 'あ'.repeat(15) });
    m.ph = i;
  }
  let maxError = 0;
  for (let i = 0; i < 240; i++) {
    w.frame(1 / 120);
    for (const m of w.mates) {
      const box = heap.labelFor(m)!;
      const cy = m.y + m.oy + m.vis * 0.47 / 2;
      const [left, right] = spanAt(m, cy + box.height * 0.34);
      maxError = Math.max(maxError, Math.abs(box.x + box.width / 2 - (left + right) / 2));
    }
  }
  assert.ok(maxError < 0.5, `concave contour error: ${maxError} dp`);
}

// Use real contours of different sizes, not just a threshold helper.
function circle(radius: number) {
  world.press.set(0);
  mate.R.set(radius);
  mate.contacts.length = 0;
  mate.update(0, world.t, world, true);
}
circle(66);
let label = labelLayout(mate);
for (const [radius, tier] of [[69, 'small'], [72, 'mid'], [67, 'mid'], [64, 'small'],
  [95, 'mid'], [98, 'mid'], [100, 'big'], [95, 'big'], [92, 'mid']] as const) {
  circle(radius);
  label = labelLayout(mate, { previous: label });
  assert.equal(label.tier, tier, String(radius));
}
circle(93);
assert.notEqual(labelLayout(mate).width, label.width);
assert.equal(labelLayout(mate, { previous: label }).width, label.width);
circle(110);
const fixed = labelLayout(mate, { previous: label, dragging: true });
assert.deepEqual([fixed.tier, fixed.width], [label.tier, label.width]);
assert.notEqual(labelLayout(mate, { previous: fixed }).width, fixed.width);

for (const hz of [60, 120]) {
  const heap = new TeamScene({ region });
  const w = new AgentWorld({ scene: heap });
  const m = w.addMate({ id: 'a' });
  w.frame(1 / hz);
  const { x, y } = m;
  const grab = heap.dragStart(w, x + 34, y - 23)!;
  assert.deepEqual(grab.offset, { dx: 34, dy: -23 });
  heap.dragMove(x + 34 + 60, y - 23 + 30);
  for (let i = 0; i < hz / 10; i++) w.frame(1 / hz);
  assert.ok(Math.abs(m.x - x - 60 * (1 - Math.exp(-3.4))) < 1e-6);
  assert.ok(Math.abs(m.y - y - 30 * (1 - Math.exp(-3.4))) < 1e-6);
  heap.dragEnd();
  assert.ok(m.vx > 0 && m.vy > 0 && m.happyUntil > w.t, 'release retains momentum and smile');
  w.setReducedMotion(true);
  heap.dragStart(w, m.x + 17, m.y - 11, m);
  heap.dragMove(200, 330);
  w.frame(1 / hz);
  assert.deepEqual([m.x, m.y], [183, 341]);
}
console.log('Team smoothness: 120/60/30 Hz, gaze, blink, grace, clock, label hysteresis and grab offsets passed');
