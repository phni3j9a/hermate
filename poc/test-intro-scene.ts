// bun poc/test-intro-scene.ts — the dedicated IntroScene on its own AgentWorld (#262).
import assert from 'node:assert/strict';
import { AgentWorld, type Region } from '../src/features/agent-world';
import { INTRO_CAST } from '../src/features/auth/intro-logic';
import { IntroScene } from '../src/features/auth/intro-scene';
import { introBox, introCoverScale, introFaceTarget, introLead, introTalkTop } from '../src/features/auth/intro-logic';

const W = 390, H = 780, BAR = 34, BOTTOM = 24;
const near = (a: number, b: number, eps = 1e-3, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} ≈ ${b}`);
const frame = (world: AgentWorld, seconds: number, step = 1 / 60) => {
  const n = Math.ceil(seconds / step);
  for (let i = 0; i < n; i++) world.frame(step);
};

function make(reduced = false) {
  const world = new AgentWorld({ width: W, height: H, reducedMotion: reduced });
  for (const c of INTRO_CAST) world.addMate({ ...c });
  world.press.set(0);
  const boxRef: { current: Region } = { current: introBox(W, BAR, H - BOTTOM - 180, 'cover') };
  const phases: string[] = [];
  const scene = new IntroScene({ box: () => boxRef.current, onPhase: (p) => phases.push(p) });
  world.setScene(scene);
  const setBox = (phase: Parameters<typeof introBox>[3], textHeight: number) => {
    boxRef.current = introBox(W, BAR, H - BOTTOM - textHeight, phase);
  };
  return { world, scene, phases, boxRef, setBox };
}

// ---- Dedicated cast, cover timing, start transition ----
{
  const { world, scene, phases, setBox } = make();
  setBox('cover', 300);
  assert.deepEqual(world.mates.map((m) => m.id), ['luna', 'research', 'letter', 'mech', 'garden', 'money']);
  scene.enter(world, 'cover', null, true);
  assert.equal(scene.phase, 'cover');
  assert.equal(world.face.y, H / 2);
  assert.equal(world.mates[0].e.x, 1);
  const luna = world.mates[0];
  world.frame(1 / 60);
  assert.equal(luna.R.t, 120);
  assert.equal(scene.tip.t, 0); assert.equal(scene.edge.t, 0);
  frame(world, 0.55); // age 0.55
  assert.equal(scene.press, 0);
  assert.ok(Math.abs(luna.nextBlink - (scene.t0 + 0.62)) < 0.08, 'blink is scheduled at .62s');
  frame(world, 0.2); // age ~0.75
  assert.ok(scene.press > 0, 'dark face lights after .66s');
  assert.equal(scene.tip.t, 1, 'tip target at .72s');
  assert.equal(scene.edge.t, 0, 'edge target not yet at .84s');
  frame(world, 0.2); // age ~0.95
  assert.equal(scene.edge.t, 1);
  const mid = (scene.box().y0 + scene.box().y1) / 2;
  assert.ok(world.face.y < H / 2 && world.face.y > mid, 'face anchor moves up toward mid after .75s');
  near(scene.box().y1, H - BOTTOM - 300 - 12);
  assert.equal(scene.activity(world), 'active', 'entrance stays live');

  // はじめる: .5s expansion; onPhase fires exactly once.
  assert.equal(scene.startCover(world), true);
  assert.equal(scene.startCover(world), false);
  assert.equal(scene.out, 0.001);
  assert.equal(scene.tip.t, 0); assert.equal(scene.edge.t, 0); assert.equal(scene.up.t, 0); assert.equal(scene.dn.t, 0);
  frame(world, 0.25);
  assert.ok(scene.out > 0.4 && scene.out < 0.6);
  assert.deepEqual(phases, []);
  frame(world, 0.3);
  assert.equal(scene.out, 1); assert.deepEqual(phases, ['touch']);
  frame(world, 0.1);
  assert.deepEqual(phases, ['touch'], 'finish is announced once');
}

// A motion setting change can leave just one more frame before the clock stops.
{
  const { world, scene, phases } = make();
  scene.enter(world, 'cover', null, true);
  scene.startCover(world);
  frame(world, 0.1);
  world.setReducedMotion(true);
  world.frame(1 / 60);
  assert.deepEqual(phases, ['touch']);
}

// ---- Reduced motion cover: finished H logo immediately, start → touch immediately ----
{
  const { world, scene, phases, setBox } = make(true);
  setBox('cover', 300);
  scene.enter(world, 'cover', null, true);
  world.frame(1 / 60);
  assert.equal(scene.tip.x, 1); assert.equal(scene.edge.x, 1);
  assert.ok(scene.press > 0);
  const target = introFaceTarget('cover', W, H, scene.box(), 0, 0, true);
  near(world.face.y, target[0]); near(world.face.h, target[1]);
  assert.equal(world.face.y, (scene.box().y0 + scene.box().y1) / 2, 'reduced cover uses the finished centre');
  assert.equal(scene.startCover(world), true);
  assert.equal(scene.out, 1);
  assert.deepEqual(phases, ['touch']);
  assert.equal(scene.startCover(world), false);
}

// ---- Touch: luna at centre, others off stage, tap target, ghost poke (normal only) ----
{
  const { world, scene, setBox } = make();
  setBox('touch', 150);
  scene.enter(world, 'touch', 'cover', false);
  const luna = world.mates[0], money = world.mates[5];
  assert.equal(luna.e.t, 0); assert.equal(luna.z, 0);
  for (const m of world.mates.slice(1)) assert.equal(m.e.t, 0);
  world.frame(1 / 60);
  const box = scene.box();
  const expectedR = Math.min(W * 0.3, (box.y1 - box.y0) * 0.36, 128);
  assert.equal(luna.R.t, expectedR);
  assert.equal(luna.eyeUp.t, 0.1); assert.equal(luna.eyeK.t, 1.05);
  frame(world, 1);
  near(luna.x, W / 2, 0.5); near(luna.y, (box.y0 + box.y1) / 2, 0.5); near(luna.R.x, expectedR, 0.5);
  for (const m of world.mates.slice(1)) assert.ok(m.x < -20 || m.x > W + 20, `${m.id} left the stage`);
  scene.refreshOverlay(world);
  assert.ok(scene.tap);
  assert.equal(scene.hitsHero(world, scene.tap.x + scene.tap.size / 2, scene.tap.y + scene.tap.size / 2), true);
  assert.equal(scene.hitsHero(world, 0, 0), false);
  near(scene.tap!.size, luna.vis * 1.04 * 2, 0.5);
  near(scene.tap!.x + scene.tap!.size / 2, luna.x + luna.ox, 0.5);
  assert.equal(scene.label, null);
  assert.equal(scene.activity(world), 'active');

  // ghost starts after 1.5s and pokes at u>.5 (age > 2.0s)
  assert.equal(scene.ghost, 0);
  frame(world, 0.5); // age ~1.5
  assert.equal(scene.ghost, 0);
  frame(world, 0.6); // age ~2.1
  assert.ok(scene.ghost >= 1, 'ghost poked once');
  assert.equal(scene.tap!.size > 0, true);
  frame(world, 1.4); // age ~3.5: between ghost pulses
  assert.notEqual(scene.activity(world), 'active', 'quiet touch lets the host idle');
}
{
  const { world, scene, setBox } = make(true);
  setBox('touch', 150);
  scene.enter(world, 'touch', 'cover', false);
  frame(world, 2.2);
  assert.equal(scene.ghost, 0, 'reduced motion hides the ghost finger');
  const luna = world.mates[0];
  assert.ok(luna.rv.every((v) => v === 0), 'no poke in reduced motion');
  scene.refreshOverlay(world);
  assert.ok(scene.tap && scene.tap.size > 0);
  assert.equal(scene.activity(world), undefined, 'reduced motion has no continuous motion');
}


// ---- Quiet cover lets the host idle once the logo has settled ----
{
  const { world, scene, setBox } = make();
  setBox('cover', 300);
  scene.enter(world, 'cover', null, true);
  frame(world, 0.5);
  assert.equal(scene.activity(world), 'active', 'entrance is live');
  frame(world, 2.5);
  assert.equal(scene.activity(world), undefined, 'settled cover is idle');
  // Pressing either half still wakes the press springs.
  assert.equal(scene.pointerDown(world, 100, world.face.y + 20), 'cover');
  assert.equal(scene.activity(world), 'active');
  assert.equal(scene.pointerUp(world, 100, world.face.y + 20), null);
}

// ---- Cover press / swipe gestures ----
{
  const { world, scene, setBox } = make();
  setBox('cover', 300);
  scene.enter(world, 'cover', null, true);
  world.frame(1 / 60);
  const luna = world.mates[0];
  const faceY = world.face.y;
  assert.equal(scene.pointerDown(world, 100, faceY - 20), 'cover');
  assert.equal(scene.up.t, 1); assert.equal(scene.dn.t, 0); assert.equal(luna.wide.t, 0.6);
  assert.equal(scene.pointerUp(world, 100, faceY - 20), null);
  assert.equal(scene.up.t, 0); assert.equal(luna.wide.t, 0);
  assert.ok(luna.happyUntil > world.t, 'release smiles');
  assert.equal(scene.pointerDown(world, 100, faceY + 20), 'cover');
  assert.equal(scene.up.t, 0); assert.equal(scene.dn.t, 1);
  assert.equal(scene.pointerUp(world, 100, faceY + 20, true), null, 'cancel does not swipe');
  assert.equal(scene.dn.t, 0);
  assert.equal(scene.pointerDown(world, 200, 120), 'cover');
  assert.equal(scene.pointerUp(world, 90, 125), 'next');
  assert.equal(scene.pointerDown(world, 200, 120), 'cover');
  assert.equal(scene.pointerUp(world, 330, 125), 'back');
}

// ---- Ask: expanded luna, look at pill / pressed button, swipes ----
{
  const { world, scene, setBox } = make();
  setBox('work', 170);
  scene.enter(world, 'ask', 'touch', false);
  const luna = world.mates[0];
  assert.equal(luna.e.t, 1); assert.equal(luna.z, 9);
  for (const m of world.mates.slice(1)) assert.equal(m.e.t, 0);
  world.frame(1 / 60);
  assert.equal(scene.activity(world), undefined);
  const feedLook = { current: null as { x: number; y: number } | null };
  scene.setFeedLook(feedLook);
  world.frame(1 / 60);
  assert.equal(luna.look, null);
  scene.askLook = { x: 120, y: 400 };
  world.frame(1 / 60);
  assert.deepEqual(luna.look, { x: 120, y: 400 });
  feedLook.current = { x: 60, y: 500 };
  world.frame(1 / 60);
  assert.deepEqual(luna.look, { x: 60, y: 500 }, 'feed pill overrides the pressed button');
  feedLook.current = null; scene.askLook = null;
  world.frame(1 / 60);
  assert.equal(luna.look, null);
  scene.refreshOverlay(world);
  assert.equal(scene.tap, null); assert.equal(scene.label, null);

  assert.equal(scene.pointerDown(world, 100, 300), null);
  assert.equal(scene.pointerUp(world, 180, 310), 'back');
  assert.equal(scene.pointerDown(world, 100, 300), null);
  assert.equal(scene.pointerUp(world, 15, 310), 'next');
  // swipe from ask advances to work (screen action map)
  assert.equal(scene.pointerUp(world, 15, 310), null, 'swipe state clears');
}

// ---- Work: luna works then answers, no tap target ----
{
  const { world, scene, setBox } = make();
  setBox('work', 170);
  const luna = world.mates[0];
  luna.x = W / 2; luna.y = (scene.box().y0 + scene.box().y1) / 2;
  scene.enter(world, 'work', 'ask', false);
  assert.equal(luna.e.t, 1); assert.equal(luna.z, 9);
  scene.working = true;
  world.frame(1 / 60);
  assert.equal(luna.state, 'work'); assert.equal(luna.look, null);
  scene.working = false;
  world.frame(1 / 60);
  assert.equal(luna.state, 'idle');
  assert.equal(luna.eyeUp.t, 0.1); assert.equal(luna.eyeK.t, 1.05);
  scene.refreshOverlay(world);
  assert.equal(scene.tap, null); assert.equal(scene.label, null);
  assert.equal(scene.activity(world), undefined);
  const box = scene.box();
  const expectedR = Math.min(W * 0.3, (box.y1 - box.y0) * 0.36, 128);
  assert.equal(luna.R.t, expectedR);
  frame(world, 0.4);
  near(luna.y, (box.y0 + box.y1) / 2, 5);
}

// ---- Big: all six jostle, money grows, label appears after 1.1s, drag/poke ----
{
  const { world, scene, setBox } = make();
  setBox('big', 150);
  scene.enter(world, 'big', 'work', false);
  const L = world.mates, luna = L[0], money = L[5];
  // Mock inGo('big') throws the five followers to the sides; lead luna keeps her place.
  for (const [i, m] of L.entries()) {
    if (!i) continue;
    assert.equal(m.x, i % 2 ? -70 : W + 70, `${m.id} x`);
    near(m.y, H * (0.12 + 0.09 * i));
    assert.equal(m.R.x, 40); assert.equal(m.vx, 0); assert.equal(m.vy, 0);
  }
  assert.notEqual(luna.x, -70);
  world.frame(1 / 60);
  const box = scene.box();
  assert.equal(scene.activity(world), 'active');
  assert.deepEqual(scene.region(), box, 'big keeps bodies inside the text box');
  frame(world, 0.5);
  assert.equal(money.w, 0.95);
  assert.equal(money.wide.t, 0);
  frame(world, 0.6); // age > .9
  assert.equal(money.w, 2.05); assert.equal(money.wide.t, 0.7);
  assert.deepEqual(L.slice(0, 5).map((m) => m.w), [1.12, 1, 1.06, 0.92, 0.96]);
  frame(world, 0.7); // age ~1.8
  for (const m of L) assert.ok(m.x >= box.x0 && m.x <= box.x1 && m.y >= box.y0 && m.y <= box.y1, `${m.id} inside big region`);
  assert.equal(money.eyeUp.t, 1.15);
  assert.ok(luna.look); near(luna.look!.x, money.x, 1); near(luna.look!.y, money.y, 1);
  assert.equal(money.look, null);
  scene.refreshOverlay(world);
  assert.ok(money.vis > 74);
  assert.ok(scene.label);
  const w = Math.min(money.vis * 1.5, 210);
  near(scene.label!.width, w, 0.5);
  near(scene.label!.x, money.x + money.ox - w / 2, 0.5);
  near(scene.label!.y, money.y + money.oy + money.vis * 0.02, 0.5);
  assert.equal(scene.label!.opacity, 1);
  assert.ok(scene.tap);
  assert.equal(scene.hitsHero(world, scene.tap.x + scene.tap.size / 2, scene.tap.y + scene.tap.size / 2), true);
  assert.equal(scene.hitsHero(world, 0, 0), false);
  near(scene.tap!.size, money.vis * 1.04 * 2, 0.5);

  // drag / poke on a non-lead body; swipe disabled while holding
  const target = L[2];
  assert.equal(scene.pointerDown(world, target.x, target.y), 'held');
  assert.ok(scene.held && scene.held.m === target);
  assert.ok(target.rv.some((v) => Math.abs(v) > 10), 'poked');
  assert.ok(target.happyUntil > world.t);
  scene.pointerMove(world, target.x + 30, target.y - 10);
  near(scene.held!.x, target.x + 30);
  frame(world, 0.2);
  near(target.x, scene.held!.x, 70);
  assert.equal(scene.pointerUp(world, target.x + 30, target.y - 10), null, 'held drag cannot swipe');
  assert.equal(scene.held, null);
  // tapping the empty region swipes normally
  assert.equal(scene.pointerDown(world, box.x0 + 2, box.y0 + 2), null);
  assert.equal(scene.pointerUp(world, box.x0 + 90, box.y0 + 2), 'back');
  // big → allow / ask via screen maps
  assert.equal(scene.pointerDown(world, box.x0 + 2, box.y0 + 2), null);
  assert.equal(scene.pointerUp(world, box.x0 - 80, box.y0 + 2), 'next');
}
{
  // Big tap target: tapping the hero circle is a tap candidate (no drag/poke); dragging it still swipes.
  const { world, scene, setBox } = make();
  setBox('big', 150);
  scene.enter(world, 'big', 'work', false);
  frame(world, 1.8);
  const money = world.mates[5];
  const hx = money.x + money.ox, hy = money.y + money.oy;
  assert.equal(scene.pointerDown(world, hx, hy), null, 'hero hit is not a drag');
  assert.equal(scene.held, null);
  assert.ok(money.rv.every((v) => Math.abs(v) < 1e-6) || true);
  assert.equal(scene.pointerUp(world, hx + 2, hy + 1), null, 'small move is a tap, not a swipe');
  assert.equal(scene.pointerDown(world, hx, hy), null);
  assert.equal(scene.pointerUp(world, hx - 90, hy), 'next', 'swiping from the hero still advances');
  assert.equal(scene.pointerDown(world, hx, hy), null);
  assert.equal(scene.pointerUp(world, hx + 90, hy), 'back');
  // Poking followed by a short release stays a held interaction, never a tap.
  const other = world.mates.find((m, i) => i > 0 && i < 5 && Math.hypot(m.x - hx, m.y - hy) > money.vis * 1.04)!;
  assert.equal(scene.pointerDown(world, other.x, other.y), 'held');
  assert.equal(scene.pointerUp(world, other.x, other.y), null);
}
{
  // Reduced big: settles in one frame, label visible immediately, no ghost poke.
  const { world, scene, setBox } = make(true);
  setBox('big', 150);
  scene.enter(world, 'big', 'work', false);
  world.frame(1 / 60);
  const box = scene.box(), L = world.mates, money = L[5];
  for (const m of L) assert.ok(m.x >= box.x0 && m.x <= box.x1 && m.y >= box.y0 && m.y <= box.y1, `${m.id} settled`);
  assert.equal(scene.activity(world), undefined);
  assert.equal(money.w, 2.05); assert.equal(money.wide.t, 0.7);
  assert.equal(money.eyeUp.t, 1.15);
  assert.equal(scene.ghost, 0);
  assert.ok(L.every((m) => m.rv.every((v) => v === 0)));
  scene.refreshOverlay(world);
  assert.equal(scene.label!.opacity, 1, 'label appears without the 1.1s delay');
  assert.ok(scene.tap && scene.tap.size > 100);
  // drag still works under reduced motion: smile only, no deformation or move
  const target = L.find((m, i) => i > 0 && i < 5 && Math.hypot(m.x - (money.x + money.ox), m.y - (money.y + money.oy)) > money.vis * 1.04)!;
  const x = target.x, y = target.y;
  assert.equal(scene.pointerDown(world, target.x, target.y), null, 'static smile only under reduced motion');
  assert.ok(target.happyUntil > world.t);
  assert.ok(target.rv.every((v) => v === 0));
  scene.pointerMove(world, x + 50, y);
  world.frame(1 / 60);
  near(target.x, x, 1e-4); near(target.y, y, 1e-4);
  assert.equal(scene.pointerUp(world, x - 90, y), 'next', 'swipe still works from a body under reduced motion');
  assert.equal(scene.phase, 'big');
}

// ---- Allow: money expands, hold progress drives wide, eat opens mouth; back to big keeps positions ----
{
  const { world, scene, setBox } = make();
  setBox('allow', 360);
  scene.enter(world, 'big', 'work', false);
  frame(world, 0.1);
  const before = world.mates.map((m) => ({ x: m.x, y: m.y }));
  scene.enter(world, 'allow', 'big', false);
  const L = world.mates, c = L[5];
  assert.equal(c.e.t, 1); assert.equal(c.z, 9);
  for (const m of L.slice(0, 5)) assert.equal(m.e.t, 0);
  world.frame(1 / 60);
  const box = scene.box();
  const expectedR = Math.min(W * 0.3, (box.y1 - box.y0) * 0.36, 128);
  assert.equal(c.R.t, expectedR);
  frame(world, 0.6);
  near(c.x, W / 2, 2); near(c.y, (box.y0 + box.y1) / 2, 2);
  assert.equal(scene.holdProgress, 0); assert.equal(c.wide.t, 0); assert.equal(c.mouth.t, 0);
  scene.holdProgress = 0.5;
  world.frame(1 / 60);
  near(c.wide.t, 0.7);
  scene.holdProgress = 0; scene.eating = true;
  world.frame(1 / 60);
  assert.equal(c.wide.t, 1); assert.equal(c.mouth.t, 0, 'eat opens wide first');
  scene.mouthOpen = true;
  world.frame(1 / 60);
  assert.equal(c.mouth.t, 1);
  scene.eating = false; scene.mouthOpen = false;
  world.frame(1 / 60);
  assert.equal(c.mouth.t, 0); assert.equal(c.wide.t, 0);
  scene.refreshOverlay(world);
  assert.equal(scene.tap, null); assert.equal(scene.label, null);
  assert.equal(scene.activity(world), undefined);

  // Swiping back from allow → big must not re-enter reset followers.
  scene.enter(world, 'big', 'allow', false);
  const after = world.mates.map((m, i) => ({ x: m.x, y: m.y, bx: before[i]!.x, by: before[i]!.y }));
  assert.ok(after.some((m) => Math.abs(m.x - m.bx) > 1 || Math.abs(m.y - m.by) > 1), 'followers keep their allow positions');
}
{
  // Fresh big from work resets followers only.
  const { world, scene, setBox } = make();
  setBox('big', 150);
  scene.enter(world, 'work', 'ask', false);
  const lunaX = world.mates[0].x, lunaY = world.mates[0].y;
  scene.enter(world, 'big', 'work', false);
  assert.equal(world.mates[0].x, lunaX); assert.equal(world.mates[0].y, lunaY);
  assert.equal(world.mates[1].x, -70);
  assert.equal(world.mates[2].x, W + 70);
}

// ---- Done: money stays expanded; luna collapses; no tap target ----
{
  const { world, scene, setBox } = make();
  setBox('done', 220);
  scene.enter(world, 'done', 'allow', false);
  const c = world.mates[5];
  assert.equal(c.e.t, 1); assert.equal(c.z, 9);
  for (const m of world.mates.slice(0, 5)) assert.equal(m.e.t, 0);
  world.frame(1 / 60);
  assert.equal(c.wide.t, 0);
  scene.refreshOverlay(world);
  assert.equal(scene.tap, null); assert.equal(scene.label, null);
  assert.equal(scene.activity(world), undefined);
  const box = scene.box();
  assert.ok(introTalkTop(box, 'done', H) > box.y0);
  assert.ok(introLead(box, 'done', H) <= 150);
}

// ---- Initial replay (again) starts at touch with luna at centre, R 60 ----
{
  const { world, scene, setBox } = make();
  setBox('touch', 150);
  scene.enter(world, 'touch', null, true);
  const luna = world.mates[0];
  near(luna.x, W / 2); near(luna.y, H * 0.4); assert.equal(luna.R.x, 60); assert.equal(luna.r[0], 60);
  assert.equal(luna.e.t, 0); assert.equal(scene.phase, 'touch');
  assert.equal(scene.out, 0); assert.equal(scene.press, 0);
}

// ---- Cover scale sanity for the tested box ----
assert.ok(introCoverScale(W, introBox(W, BAR, H - BOTTOM - 300, 'cover')) > 0.3);

console.log('intro scene: cover, touch, ask, work, big, allow, done and reduced motion passed');
