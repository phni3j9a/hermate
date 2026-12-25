// bun poc/test-chat-motion.ts — #247 conversation motion pure logic: approval hold remainder / safety,
// answer gate, card eat / toss choreography and ChatScene gaze / pull-close boing.
import assert from 'node:assert/strict';
import { AgentWorld, ChatScene } from '../src/features/agent-world';
import { CHAT_CLOSE_BOING } from '../src/features/agent-world/chat-scene';
import {
  AnswerGate, ApprovalHold, CARD_SHRINK_MS, EAT_MS, EAT_MOUTH_OPEN_MS, HOLD_MAX_FRAME_MS, HOLD_RELEASE_MS,
  TOSS_MS, eatMotionAt, holdCompletionAllowed, replyGazePoint, tossMotionAt,
} from '../src/features/chat/logic/chat-motion';
import { APPROVAL_HOLD_MS } from '../src/features/chat/logic/conversation-content';
import { CHAT_SWIPE_CLOSE, shouldCloseChatSwipe } from '../src/features/chat/logic/chat-shell';

const near = (a: number, b: number, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} ≈ ${b}`);
const steps = (hold: ApprovalHold, count: number, dt: number) => {
  let result = hold.step(dt);
  for (let i = 1; i < count; i++) result = hold.step(dt);
  return result;
};

// ---- Approval hold: 720 ms press, 260 ms release decay, resume from what remains ----
assert.equal(APPROVAL_HOLD_MS, 720);
assert.equal(HOLD_RELEASE_MS, 260);
assert.equal(HOLD_MAX_FRAME_MS, 40);
{
  const hold = new ApprovalHold();
  assert.equal(hold.step(16), 'idle', 'no press → no progress');
  assert.equal(hold.press(), true);
  assert.equal(hold.step(0), 'active');
  near(hold.value, 0);
  assert.equal(steps(hold, 17, 40), 'active', '17 × 40 ms is still short of 720 ms');
  assert.ok(hold.value > 0.93 && hold.value < 0.96);
  assert.equal(hold.step(40), 'complete');
  assert.equal(hold.value, 1);
  assert.equal(hold.done, true);
  assert.equal(hold.pressed, false);
  // completion fires once only
  assert.equal(hold.step(40), 'idle');
  assert.equal(hold.press(), false, 'a completed hold cannot be re-pressed before reset');
  hold.reset();
  assert.equal(hold.value, 0);
  assert.equal(hold.done, false);
  assert.equal(hold.press(), true);
}

{
  // A stalled JS frame credits at most 40 ms; a 5 second gap cannot finish the hold.
  const hold = new ApprovalHold();
  hold.press();
  assert.equal(hold.step(5000), 'active');
  near(hold.value, 40 / 720);
  assert.ok(hold.value < 0.1);
  // A stalled frame must not preserve stale credit after release.
  hold.release();
  assert.equal(hold.step(5000), 'idle');
  assert.equal(hold.value, 0);
}

{
  // Partial release decays at 1/260 ms; re-press resumes from the remainder instead of restarting.
  const hold = new ApprovalHold();
  hold.press();
  steps(hold, 9, 40); // 360 ms → 0.5
  near(hold.value, 0.5);
  hold.release();
  hold.step(40);
  hold.step(25); // 65 ms decay → 0.25
  near(hold.value, 0.25);
  assert.equal(hold.press(), true);
  const before = hold.value;
  near(before, 0.25);
  // 0.75 remaining × 720 ms = 540 ms; 13 × 40 = 520 ms is not enough, 14 × 40 = 560 ms completes.
  assert.equal(steps(hold, 13, 40), 'active');
  assert.ok(hold.value > 0.95 && hold.value < 1);
  assert.equal(hold.step(40), 'complete');
}

{
  // Full release decays all the way to zero and stops (no completion).
  const hold = new ApprovalHold();
  hold.press();
  steps(hold, 6, 40); // 240 ms → 0.333…
  hold.release();
  for (let i = 0; i < 8; i++) hold.step(40); // 320 ms > 260 ms equivalent
  assert.equal(hold.value, 0);
  assert.equal(hold.running, false);
  assert.equal(hold.step(40), 'idle');
}

// completion must use the scope the press started with, still offered and unchanged
assert.equal(holdCompletionAllowed('once', 'once', ['once', 'session', 'always', 'deny']), true);
assert.equal(holdCompletionAllowed('always', 'always', ['always']), true);
assert.equal(holdCompletionAllowed('once', 'session', ['once', 'session']), false, 'scope change cancels completion');
assert.equal(holdCompletionAllowed('once', undefined, ['once']), false);
assert.equal(holdCompletionAllowed(undefined, 'once', ['once']), false);
assert.equal(holdCompletionAllowed('always', 'always', ['once']), false, 'not offered by server');
assert.equal(holdCompletionAllowed('always', 'always', null), false);

// ---- Answer gate: double-submit, replacement (even same id), always step-up ----
{
  const gate = new AnswerGate();
  const first = gate.begin();
  assert.ok(first != null);
  assert.equal(gate.begin(), null, 'second submit while locked is ignored');
  assert.equal(gate.current(first!), true);
  assert.equal(gate.settle(first!, true), 'kept');
  assert.equal(gate.isLocked, true, 'a sent answer stays locked until the card is gone');
  assert.equal(gate.begin(), null);
  gate.reset(); // same-id replacement / unmount
  assert.equal(gate.isLocked, false);
  assert.equal(gate.current(first!), false);
  const second = gate.begin();
  assert.ok(second != null && second !== first);
  assert.equal(gate.settle(first!, true), 'stale', 'old response cannot unlock or animate the replacement');
  assert.equal(gate.isLocked, true);
  assert.equal(gate.current(second!), true);
  assert.equal(gate.settle(second!, false), 'unlocked');
  assert.equal(gate.isLocked, false);
  const third = gate.begin();
  assert.ok(third != null);
  assert.equal(gate.settle(third!, false), 'unlocked');
}
// The visual is independent of the row once the server confirms the answer.
const rect = { x: 20, y: 460, width: 300, height: 180 };
const mouth = { x: 200, y: 130 };
assert.equal(EAT_MS, 760);
assert.equal(EAT_MOUTH_OPEN_MS, 160);
assert.equal(CARD_SHRINK_MS, 260);
assert.equal(TOSS_MS, 520);
assert.deepEqual(eatMotionAt(0, rect, mouth), { x: 0, y: 0, scale: 1, rotate: 0, opacity: 1 });
near(eatMotionAt(0.22, rect, mouth).y, 16);
near(eatMotionAt(0.72, rect, mouth).scale, 0.42);
const end = eatMotionAt(1, rect, mouth);
near(end.x, 30); near(end.y, -420); near(end.scale, 0.05); near(end.rotate, 3);
assert.equal(tossMotionAt(0.25, rect).rotate, 4);
const toss = tossMotionAt(1, rect);
assert.ok(toss.x < -rect.width - rect.x);
near(toss.rotate, -24); near(toss.opacity, 0.2);

// ---- Gaze: streaming reply, approval card, touch pointer, hold linkage ----
{
  const p = replyGazePoint(0, 420, 390);
  assert.deepEqual(p, { x: 40, y: 420 });
  const q = replyGazePoint(10, 512, 390);
  assert.equal(q.y, 512);
  assert.equal(q.x, 40 + (170 % 310));
  for (let len = 0; len < 120; len += 7) {
    const g = replyGazePoint(len, 300, 390);
    assert.ok(g.x >= 40 && g.x <= 350, 'gaze stays within the world width');
  }
  // narrow/invalid width falls back to the default phone width
  assert.ok(replyGazePoint(5, 100, 0).x >= 40 && replyGazePoint(5, 100, 0).x <= 350);
}

{
  const world = new AgentWorld({ width: 390, height: 780 });
  const a = world.addMate({ id: 'a', name: 'A', color: '#7ABADC', state: 'idle' });
  const b = world.addMate({ id: 'b', name: 'B', color: '#E5C98B', state: 'idle' });
  a.R.set(24); b.R.set(24);
  const scene = new ChatScene();
  scene.enter(world, 'a');

  // hold progress 0..1 → wide.t = progress × 1.4 in real time, 0 releases wide
  for (const [hold, expected] of [[0, 0], [0.25, 0.35], [0.5, 0.7], [1, 1.4]] as const) {
    scene.setCue({ approvalHold: hold });
    scene.tick(1 / 60, world);
    near(a.wide.t, expected);
  }
  scene.setCue({ approvalHold: 0.5 });
  scene.tick(1 / 60, world);
  near(a.wide.t, 0.7);

  // reply stream gaze > approval card gaze; eating > reply; wide during eat = 1
  scene.setCue({ reply: { x: 120, y: 300 }, approval: { x: 200, y: 500 } });
  scene.tick(1 / 60, world);
  assert.deepEqual(a.look, { x: 120, y: 300 });
  scene.setCue({ reply: null });
  scene.tick(1 / 60, world);
  assert.deepEqual(a.look, { x: 200, y: 500 });
  scene.setCue({ eat: { x: 60, y: 580 } });
  scene.tick(1 / 60, world);
  assert.deepEqual(a.look, { x: 60, y: 580 });
  assert.equal(a.wide.t, 1);
  scene.setCue({ eat: null, approval: null });

  // touch world.ptr gaze for 1.4 s; focus typing line waits until the pointer is quiet for .5 s
  world.t = 10;
  world.ptr = { x: 150, y: 600, t: 9.8 };
  scene.tick(1 / 60, world);
  assert.deepEqual(a.look, { x: 150, y: 600 });
  scene.setCue({ focused: true, caret: 2 });
  world.t = 10;
  world.ptr.t = 9.7;
  scene.tick(1 / 60, world);
  assert.deepEqual(a.look, { x: 150, y: 600 }, 'recent touch beats composer text');
  world.t = 10.3;
  world.ptr.t = 9.7; // .6 s quiet
  scene.tick(1 / 60, world);
  assert.deepEqual(a.look, { x: 80 + 2 * 15, y: 780 - 44 });
  world.t = 13;
  world.ptr.t = 9.7;
  scene.setCue({ focused: false, caret: 0 });
  scene.tick(1 / 60, world);
  assert.equal(a.look, null, 'stale pointer is ignored');

  // reduced motion still links hold / gaze (the springs snap, the clock does not shorten)
  // The provider switches via setReducedMotion, which must retire any 2.2s post-eat smile before rAF stops.
  a.smile(2.2);
  world.frame(1 / 60);
  assert.ok(a.happyUntil > world.t);
  world.setReducedMotion(true);
  assert.equal(a.happyUntil, 0);
  assert.equal(a.happy.x, 0);
  world.t = 20;
  world.ptr = { x: 222, y: 333, t: 20 };
  scene.setCue({ approvalHold: 1 });
  scene.tick(1 / 60, world);
  assert.deepEqual(a.look, { x: 222, y: 333 });
  near(a.wide.t, 1.4);

  // leaving clears every cue, wide, look and the mouth
  a.mouth.t = 1;
  scene.leave(world);
  assert.equal(a.mouth.t, 0);
  assert.equal(a.wide.t, 0);
  assert.equal(a.look, null);
  assert.equal(a.e.t, 0);
  assert.equal(scene.target, null);
  assert.deepEqual(scene.cue, {});
}

// ---- Pull-down 105 dp close: boing(200), quiet under reduced motion ----
assert.equal(CHAT_SWIPE_CLOSE, 105);
assert.equal(CHAT_CLOSE_BOING, 200);
assert.equal(shouldCloseChatSwipe(105), false);
assert.equal(shouldCloseChatSwipe(105.1), true);
{
  const world = new AgentWorld({ width: 390, height: 780 });
  const a = world.addMate({ id: 'a', name: 'A', color: '#7ABADC', state: 'idle' });
  a.R.set(24);
  const scene = new ChatScene();
  scene.enter(world, 'a');
  a.rv.fill(0);
  scene.close(world);
  near(a.rv[24], 200, 1e-5);
  assert.equal(a.e.t, 0);
  // reduced motion: boing is disabled, still collapses
  const calmWorld = new AgentWorld({ width: 390, height: 780, reducedMotion: true });
  const c = calmWorld.addMate({ id: 'a', name: 'A', color: '#7ABADC', state: 'idle' });
  c.R.set(24);
  const calm = new ChatScene();
  calm.enter(calmWorld, 'a');
  c.rv.fill(0);
  calm.close(calmWorld);
  assert.ok(c.rv.every((v) => v === 0));
  assert.equal(c.e.t, 0);
}

console.log('test-chat-motion: hold remainder / safety, eat / toss and gaze passed');
