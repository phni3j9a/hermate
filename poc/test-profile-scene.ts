// bun poc/test-profile-scene.ts — pure profile scene for BotDetail (#249): target above the sheet,
// others off screen left/right, thinking depth → eyeK, prompt gaze and tap/open reactions.
import assert from 'node:assert/strict';
import { mateAppearance } from '../src/features/agent-world/mate';
import { AgentWorld, LockGateScene } from '../src/features/agent-world';
import {
  PROFILE_CREW_UP, PROFILE_EYE_K_MAX, PROFILE_EYE_K_MIN, PROFILE_EYE_UP, PROFILE_FACE_GAP, PROFILE_FACE_RADIUS,
  PROFILE_OTHER_OFFSET, PROFILE_OTHER_RADIUS, ProfileScene, profileEyeK, profilePromptLook, profileThinkDepth,
} from '../src/features/bots/profile-scene';

const W = 390, H = 780, SHEET_TOP = 228;
const near = (a: number, b: number, eps = 1e-3, msg = '') =>
  assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≈ ${b}`);

assert.equal(PROFILE_FACE_GAP, 98);
assert.equal(PROFILE_FACE_RADIUS, 88);
assert.equal(PROFILE_OTHER_RADIUS, 40);
assert.equal(PROFILE_OTHER_OFFSET, 100);
assert.equal(PROFILE_EYE_UP, 0.22);
assert.equal(PROFILE_CREW_UP, 0.1);
assert.equal(PROFILE_EYE_K_MAX, 1.05);
assert.equal(PROFILE_EYE_K_MIN, 0.86);

// eyeK follows the mock's lerp(1.05, .86, think / 4).
near(profileEyeK(0), 1.05);
near(profileEyeK(1), 1.0025);
near(profileEyeK(2), 0.955);
near(profileEyeK(3), 0.9075);
near(profileEyeK(4), 0.86);
near(profileEyeK(-2), 1.05);
near(profileEyeK(9), 0.86);
near(profileEyeK(Number.NaN), 1.05);

// Slider levels → 0…4. The mock's five levels map one-to-one; other ranges span the full 1.05→.86 sweep.
const MOCK_LEVELS = ['off', 'low', 'medium', 'high', 'max'];
assert.deepEqual(MOCK_LEVELS.map((level) => profileThinkDepth(level, MOCK_LEVELS)), [0, 1, 2, 3, 4]);
assert.deepEqual(['low', 'medium', 'high'].map((level) => profileThinkDepth(level, ['low', 'medium', 'high'])), [0, 2, 4]);
assert.equal(profileThinkDepth('max', ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']), (6 / 7) * 4);
assert.equal(profileThinkDepth(null, MOCK_LEVELS), 2);
assert.equal(profileThinkDepth('missing', MOCK_LEVELS), 2);
assert.equal(profileThinkDepth('only', ['only']), 2);
assert.equal(profileThinkDepth(null, []), 2);

// The mock prompt gaze: 60 + (len * 9 % 260), y = sheetTop + 160.
assert.deepEqual(profilePromptLook(228, 0), { x: 60, y: 388 });
assert.deepEqual(profilePromptLook(228, 10), { x: 150, y: 388 });
assert.deepEqual(profilePromptLook(228, 30), { x: 70, y: 388 });
assert.deepEqual(profilePromptLook(228, -5), { x: 60, y: 388 });

function makeWorld(reducedMotion: boolean) {
  const world = new AgentWorld({ width: W, height: H, reducedMotion });
  world.press.set(0);
  const target = world.addMate({ id: 'luna', name: 'ルナ', face: 'sora', color: '#7ABADC', state: 'idle' });
  const left = world.addMate({ id: 'left', name: '左', face: 'tomo', color: '#E5C98B', state: 'idle' });
  const right = world.addMate({ id: 'right', name: '右', face: 'ren', color: '#B3D6A9', state: 'idle' });
  target.x = 100; target.y = 500;
  left.x = 120; left.y = 300;
  right.x = 270; right.y = 420;
  const scene = new ProfileScene('luna', SHEET_TOP);
  world.setScene(scene);
  return { world, scene, target, left, right };
}

// enter clears the previous scene's poses and puts the opened Agent at the front.
{
  const { world, scene, target, left, right } = makeWorld(true);
  target.wide.t = 1; target.mouth.t = 1; target.stuck = true; target.rot.t = 0.4; target.eyeUp.t = 0.7; target.eyeK.t = 0.5;
  target.look = { x: 1, y: 2 }; target.eyeK.set(0.5);
  left.e.t = 1; left.z = 7; right.e.t = 1; right.z = 6;
  scene.enter(world);
  for (const m of world.mates) {
    assert.equal(m.look, null); assert.equal(m.awake, false); assert.equal(m.e.t, 0);
    assert.equal(m.wide.t, 0); assert.equal(m.mouth.t, 0); assert.equal(m.rot.t, 0); assert.equal(m.stuck, false);
    assert.equal(m.eyeUp.t, 1); assert.equal(m.eyeK.t, 1);
  }
  assert.equal(target.z, 9); assert.equal(left.z, 0); assert.equal(right.z, 0);
  assert.equal(target.away, false);
}

// Reduced motion: the opened Agent snaps above the sheet; the others leave left/right.
{
  const { world, scene, target, left, right } = makeWorld(true);
  scene.enter(world);
  world.frame(1 / 60);
  near(target.x, W / 2); near(target.y, SHEET_TOP - PROFILE_FACE_GAP); near(target.R.x, PROFILE_FACE_RADIUS);
  assert.equal(target.z, 9); assert.equal(target.e.t, 0);
  assert.equal(target.eyeUp.t, PROFILE_EYE_UP); assert.equal(target.crewUp, PROFILE_CREW_UP);
  assert.equal(target.awake, true); assert.equal(target.dozing, false); assert.equal(target.stuck, false);
  near(target.eyeK.t, profileEyeK(2)); near(target.eyeK.x, profileEyeK(2));
  assert.equal(target.look, null);

  assert.equal(left.x, -PROFILE_OTHER_OFFSET); near(left.y, 300); near(left.R.x, PROFILE_OTHER_RADIUS);
  assert.equal(right.x, W + PROFILE_OTHER_OFFSET); near(right.y, 420); near(right.R.x, PROFILE_OTHER_RADIUS);
  for (const m of [left, right]) { assert.equal(m.z, 0); assert.equal(m.e.t, 0); }

  // Moving/resizing the sheet re-aims the face and keeps the rest retreating.
  scene.setSheetTop(300);
  world.frame(1 / 60);
  near(target.y, 300 - PROFILE_FACE_GAP, 1e-3, 'sheet top');
  scene.setSheetTop(0);
  world.frame(1 / 60);
  near(target.y, -PROFILE_FACE_GAP);
  assert.ok(Number.isFinite(target.x) && Number.isFinite(target.y));
}

// Thinking depth drives eyeK in real time (springs animate in normal motion, snap in reduced motion).
{
  const { world, scene, target } = makeWorld(false);
  scene.enter(world);
  for (let i = 0; i < 90; i++) world.frame(1 / 60);
  near(target.x, W / 2, 0.5); near(target.y, SHEET_TOP - PROFILE_FACE_GAP, 0.5);
  assert.ok(target.eyeK.x > PROFILE_EYE_K_MIN && target.eyeK.x < PROFILE_EYE_K_MAX);

  scene.setDepth(4);
  world.frame(1 / 60);
  near(target.eyeK.t, PROFILE_EYE_K_MIN);
  assert.ok(target.eyeK.x > PROFILE_EYE_K_MIN, 'eyeK springs toward the new depth');
  const afterOne = target.eyeK.x;
  for (let i = 0; i < 60; i++) world.frame(1 / 60);
  near(target.eyeK.x, PROFILE_EYE_K_MIN, 1e-3);
  assert.ok(target.eyeK.x < afterOne);

  scene.setDepth(0);
  world.frame(1 / 60);
  near(target.eyeK.t, PROFILE_EYE_K_MAX);
  assert.ok(target.eyeK.x > PROFILE_EYE_K_MIN && target.eyeK.x < PROFILE_EYE_K_MAX);
  for (let i = 0; i < 90; i++) world.frame(1 / 60);
  near(target.eyeK.x, PROFILE_EYE_K_MAX, 1e-3);

  // Normal motion: the target walks to the face spot and the others drift off screen.
  const { world: w2, scene: s2, target: t2, left, right } = makeWorld(false);
  s2.enter(w2);
  for (let i = 0; i < 150; i++) w2.frame(1 / 60);
  near(t2.x, W / 2, 1); near(t2.y, SHEET_TOP - PROFILE_FACE_GAP, 1); near(t2.R.x, PROFILE_FACE_RADIUS, 0.5);
  assert.ok(left.x < -PROFILE_OTHER_OFFSET + 5 && left.x < 120);
  assert.ok(right.x > W + PROFILE_OTHER_OFFSET - 5 && right.x > 270);
  near(left.R.x, PROFILE_OTHER_RADIUS, 0.5); near(right.R.x, PROFILE_OTHER_RADIUS, 0.5);
}

// Prompt gaze point overrides the look direction.
{
  const { world, scene, target } = makeWorld(true);
  scene.enter(world);
  const point = profilePromptLook(SHEET_TOP, 12);
  scene.preview = { x0: 56, x1: 92, y0: 34, y1: 70 };
  scene.setLookPoint(point);
  world.frame(1 / 60);
  near(target.x, 74); near(target.y, 52); near(target.R.x, 14.4);
  scene.preview = { x0: 133, x1: 257, y0: 84, y1: 208 };
  world.frame(1 / 60);
  near(target.x, 195); near(target.y, 146); near(target.R.x, 49.6);
  assert.deepEqual(target.look, point);
  scene.setLookPoint(null);
  world.frame(1 / 60);
  assert.equal(target.look, null);
}

// Even a lock in the middle of editing uses only the saved colour and contour, including frame one.
for (const dark of [false, true]) {
  const { world, scene, target } = makeWorld(false);
  world.setDark(dark);
  const saved = { day: target.day, night: target.night, goal: target.goal };
  scene.draft = { id: target.id, look: mateAppearance({ color: '#ff0022', darkColor: '#001122', outline: Array(48).fill(1.4) }) };
  for (let i = 0; i < 70; i++) world.frame(1 / 60);
  assert.notDeepEqual(target.tint, target.rgb);
  assert.notDeepEqual(target.s, saved.goal);
  assert.deepEqual({ day: target.day, night: target.night, goal: target.goal }, saved);
  const lock = new LockGateScene();
  world.setScene(lock);
  lock.enter(world);
  assert.deepEqual(target.tint, dark ? saved.night : saved.day);
  assert.deepEqual(target.s, saved.goal);
  assert.ok(target.rv.every(v => v === 0));
  world.frame(1 / 60);
  assert.deepEqual(target.tint, target.rgb);
  assert.deepEqual(target.s, saved.goal);
}

// Tap and open/return reactions: poke/smile; reduced motion leaves no time-limited expression on a sleeping clock.
{
  const { world, scene, target } = makeWorld(false);
  scene.enter(world);
  world.frame(1 / 60);
  target.rv.fill(0);
  target.happyUntil = 0;
  assert.equal(scene.tap(world, target.x + 60, target.y), true);
  assert.ok(target.happyUntil > world.t);
  assert.ok(target.rv.some((v) => Math.abs(v) > 10), 'tap pokes the body');
  target.rv.fill(0);
  assert.equal(scene.react(world, 1.2), true);
  assert.ok(target.happyUntil >= world.t + 1.2);
  assert.ok(target.rv.some((v) => Math.abs(v) > 10), 'open/return reaction pops the body');

  const still = makeWorld(true);
  still.scene.enter(still.world);
  still.world.frame(1 / 60);
  still.target.rv.fill(0);
  still.target.happyUntil = 0;
  assert.equal(still.scene.tap(still.world, still.target.x + 60, still.target.y), true);
  assert.equal(still.target.happyUntil, 0);
  assert.ok(still.target.rv.every((v) => v === 0), 'reduced motion does not deform on tap');
  still.target.rv.fill(0);
  assert.equal(still.scene.react(still.world, 1.2), true);
  assert.equal(still.target.happyUntil, 0);
  still.target.smile(1); // switching to reduced motion mid-smile
  still.world.frame(1 / 60);
  assert.equal(still.target.happy.x, 0);
  assert.ok(still.target.rv.every((v) => v === 0), 'reduced motion does not pop on return');

  // A missing target is a no-op for reactions but still clears the others off screen.
  const missing = makeWorld(true);
  missing.scene.setTargetId('other');
  assert.equal(missing.scene.tap(missing.world, 1, 2), false);
  assert.equal(missing.scene.react(missing.world), false);
  missing.scene.enter(missing.world);
  missing.world.frame(1 / 60);
  assert.ok(missing.target.x < 0 || missing.target.x > W);
  assert.ok(missing.left.x < 0);
}

// setTargetId switches the opened Agent for a reused route and drops stale prompt gaze.
{
  const { world, scene, target, left } = makeWorld(true);
  scene.setLookPoint({ x: 10, y: 20 });
  scene.setTargetId('left');
  assert.equal(scene.targetId, 'left');
  assert.equal(scene.lookPoint, null);
  scene.enter(world);
  world.frame(1 / 60);
  near(left.x, W / 2); near(left.y, SHEET_TOP - PROFILE_FACE_GAP);
  assert.ok(target.x < 0 || target.x > W);
  near(left.eyeK.x, profileEyeK(2));
}

console.log('profile scene: ok');
