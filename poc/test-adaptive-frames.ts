// bun poc/test-adaptive-frames.ts — drive the world without a React renderer or real timers.
import assert from 'node:assert/strict';
import { AgentWorld, ChatScene } from '../src/features/agent-world';
import { frameLoop, nextFrame } from '../src/features/agent-world/director';
import { MoonScene, moonGeometry } from '../src/features/routines/moon-scene';
import { THEMES } from '../src/theme/tokens';

let raf: FrameRequestCallback | null = null;
let timer: { fire(): void; ms: number } | null = null;
globalThis.requestAnimationFrame = cb => { assert.equal(raf, null); raf = cb; return 1; };
globalThis.cancelAnimationFrame = () => { raf = null; };
globalThis.setTimeout = ((fire: () => void, ms: number) => {
  assert.equal(timer, null);
  timer = { fire, ms };
  return 1;
}) as typeof setTimeout;
globalThis.clearTimeout = () => { timer = null; };
function tick(ts: number) {
  assert.ok(raf);
  const cb = raf;
  raf = null;
  cb(ts);
}

let active = true;
let paints = 0;
const loop = frameLoop(() => { paints++; return active ? 'active' : 'idle'; });
loop.wake();
for (let i = 0; i < 120; i++) tick(i * 1000 / 120);
assert.equal(paints, 120);
active = false;
for (let i = 120; i < 240; i++) tick(i * 1000 / 120);
assert.equal(paints, 150);
loop.wake(); tick(1995);
assert.equal(paints, 151, 'input bypasses the idle limiter');
loop.stop();

const chat = new ChatScene();
const world = new AgentWorld();
const mate = world.addMate({ id: 'a', x: 100, y: 200 });
world.setScene(chat);
chat.enter(world, 'a');
mate.nextBlink = 4;
mate.glance.t = 8;
for (let i = 0; i < 120; i++) world.frame(1 / 60);
assert.ok(Math.abs((nextFrame(world) as number) - 2) < 1e-6);
let physicsDt = 0, picture = 0;
const conversation = frameLoop((dt, elapsed) => {
  physicsDt = dt;
  world.frame(dt, elapsed);
  picture++;
  const pace = nextFrame(world);
  assert.notEqual(pace, 'clear', 'sleep retains the expanded face');
  return pace === 'clear' ? false : pace;
});
conversation.wake(); tick(100);
assert.equal(raf, null, 'retained picture needs no rAF');
assert.ok(timer && timer.ms > 1980 && timer.ms < 1990);
assert.equal(picture, 1);
timer.fire();
tick(2100);
assert.equal(physicsDt, 0.034);
assert.ok(world.t > 4, 'timer advances wall time without a huge physics step');
assert.equal(mate.blink, world.t);
assert.equal(picture, 2);
for (let i = 1; i <= 60 && raf; i++) tick(2100 + i * 1000 / 60);
assert.ok(!raf && timer, 'blink returns to sleep');
chat.setCue({ eat: { x: 1, y: 2 } });
conversation.wake(); conversation.wake();
assert.equal(timer, null);
tick(3300);
assert.equal(nextFrame(world), 'active');
conversation.stop();
const stopped = frameLoop(() => 1);
stopped.wake(); tick(4000);
const late = timer!.fire;
stopped.stop(); late();
assert.ok(!raf && !timer, 'a late timer after blur never restarts the loop');

const today = new AgentWorld();
const moon = new MoonScene({
  events: [], selectedIndex: -1, initialHour: 12,
  geometry: moonGeometry(today.W, today.H - 72, 300), theme: THEMES.light,
});
today.setScene(moon);
const extra = today.addMate({ id: 'extra', x: 100, y: 100 });
for (let i = 0; i < 240; i++) today.frame(1 / 60);
assert.ok(extra.offstage);
assert.equal(nextFrame(today), false, 'no daytime spin or idle loop for an exited Mate');
const contour = extra.px.slice();
today.frame(1 / 30);
assert.deepEqual(extra.px, contour);
moon.beginDrag(); today.frame(1 / 120);
assert.equal(nextFrame(today), 'active');
today.setScene({});
extra.x = 210; extra.y = 300;
today.frame(1 / 120);
assert.ok(!extra.offstage && extra.px.every(x => x > 100 && x < 320), 'restore before first visible frame');
assert.equal(today.hitTest(210, 300), extra);
assert.equal(nextFrame(today), 'idle');
today.setReducedMotion(true);
assert.equal(nextFrame(today), false);
console.log('Adaptive world: 120/30Hz, sleep, wake, unbounded time, offstage and restoration passed');
