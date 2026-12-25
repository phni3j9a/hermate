// bun poc/test-gate-scenes.ts — pure Skia gate scenes on the shared AgentWorld (Welcome, SignIn, SetupGuide,
// AppLock, Offline) without React Native or Skia.
import assert from 'node:assert/strict';
import {
  AgentWorld, GATE_CAST, GUIDE_FACE_ID, GUIDE_FACE_LIGHT, GuideScene, LEAD_FACE_ID, LEAD_FACE_LIGHT, LockGateScene,
  OfflineScene, ReadyScene, SignInScene, WelcomeScene, gateLead, hexOf, sleepNow, type Mate, type Region,
} from '../src/features/agent-world';
import { AGENT_PALETTE } from '../src/theme/tokens';

const W = 390, H = 780;
const REGION: Region = { x0: 7, y0: 30, x1: W - 7, y1: 430 };
const near = (a: number, b: number, eps = 1e-3, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≈ ${b}`);

// Gate cast: 6 palette faces + one group, real palette light/dark, unique ids.
assert.equal(GATE_CAST.length, 7);
assert.equal(new Set(GATE_CAST.map((m) => m.id)).size, 7);
const CAST_PALETTE = [0, 1, 2, 4, 3, 5];
for (let i = 0; i < 6; i++) {
  const cast = GATE_CAST[i], palette = AGENT_PALETTE[CAST_PALETTE[i]];
  assert.equal(cast.id, `gate-${i}`);
  assert.equal(cast.color, palette.light); assert.equal(cast.darkColor, palette.dark);
  assert.equal(cast.name, ''); assert.equal(cast.role, '');
}
assert.deepEqual(GATE_CAST[6].members, ['gate-0', 'gate-2', 'gate-3']);
assert.equal(LEAD_FACE_ID, 'gate-0'); assert.equal(GUIDE_FACE_ID, 'gate-3');
assert.equal(LEAD_FACE_LIGHT, AGENT_PALETTE[0].light); assert.equal(GUIDE_FACE_LIGHT, '#8CD0C5');
assert.equal(hexOf([122, 186, 220]), '#7ABADC'); assert.equal(hexOf([999, -5, 0]), '#FF0000');

function makeWorld(reducedMotion = true): AgentWorld {
  const world = new AgentWorld({ width: W, height: H, reducedMotion });
  for (const m of GATE_CAST) world.addMate(m);
  return world;
}
function snapshot(mates: readonly Mate[]): string {
  return JSON.stringify(mates.map((m) => [m.x, m.y, m.R.x, m.R.t, m.sleep.x, m.happy.x, m.worry.x]));
}

// ---- Welcome: falling, jostling, tap/drag smile; reduced motion is static ----
{
  const world = makeWorld(false);
  const scene = new WelcomeScene({ region: REGION });
  world.setScene(scene); scene.enter(world);
  for (const m of world.mates) {
    assert.equal(m.away, false); assert.equal(m.dozing, false); assert.ok(m.y < 0, 'starts above the stage');
    assert.equal(m.R.x, 46);
  }
  for (let f = 0; f < 30; f++) world.frame(1 / 60);
  for (const m of world.mates) {
    assert.ok(m.x >= REGION.x0 && m.x <= REGION.x1 && m.y >= REGION.y0 && m.y <= REGION.y1, `${m.id} in region`);
    assert.ok(Number.isFinite(m.x) && Number.isFinite(m.y));
  }
  // weightOf drives the custom Welcome sizes (group 1.05, wait 1.3 etc.)
  assert.equal(world.mates[0].w, 1.3); assert.equal(world.mates[1].w, 1.1); assert.equal(world.mates[6].w, 1.05);
  const target = world.mates[0];
  const held = scene.dragStart(world, target.x, target.y);
  assert.ok(held && held.m === target);
  assert.ok(target.happyUntil > world.t);
  assert.ok(target.rv.some((v) => Math.abs(v) > 10));
  for (let f = 0; f < 20; f++) world.frame(1 / 60);
  scene.dragMove(target.x + 40, target.y - 20);
  assert.equal(held.moved, true);
  for (let f = 0; f < 20; f++) world.frame(1 / 60);
  assert.ok(Math.hypot(target.x - (held.x), target.y - held.y) < 90);
  const end = scene.dragEnd();
  assert.equal(end?.m, target); assert.equal(end?.tapped, false); assert.equal(scene.drag, null);
  const tap = world.mates[3]; const sx = tap.x, sy = tap.y;
  const tapped = scene.dragStart(world, sx, sy);
  assert.ok(tapped); scene.dragMove(sx + 2, sy + 2);
  assert.deepEqual(scene.dragEnd(), { m: tap, tapped: true });
  assert.ok(tap.happyUntil > world.t);
}
{
  const world = makeWorld(true); world.press.set(1);
  const scene = new WelcomeScene({ region: REGION });
  world.setScene(scene); scene.enter(world);
  world.frame(1 / 60);
  const still = snapshot(world.mates);
  for (let f = 0; f < 10; f++) world.frame(1 / 60);
  assert.equal(snapshot(world.mates), still, 'reduced motion Welcome is static');
  for (const m of world.mates) assert.ok(m.x >= REGION.x0 + 10 && m.x <= REGION.x1 - 10 && m.y >= REGION.y0 + 10 && m.y <= REGION.y1 - 10);
  const m = world.mates[0]; const px = m.x, py = m.y;
  assert.equal(scene.dragStart(world, m.x, m.y), null, 'no drag under reduced motion');
  assert.ok(m.happyUntil > world.t, 'tap still gives a static smile');
  world.frame(1 / 60);
  assert.equal(m.happy.x, 1);
  assert.equal(m.x, px); assert.equal(m.y, py);
  scene.leave(world); assert.equal(scene.drag, null);
}

// The first visit picks up the practice geometry, but returning from sign-in is a fresh drop.
{
  const world = makeWorld(false);
  const pose = { x: 170, y: 304, radius: 68, expansion: 1, ring: Array.from(world.mates[0].r) };
  const scene = new WelcomeScene({ region: REGION, poses: [pose] });
  scene.enter(world);
  const first = world.mates[0];
  assert.deepEqual([first.x, first.y, first.R.x, first.e.x, first.e.t], [170, 304, 68, 1, 0]);
  assert.ok(world.mates[1].y < 0);
  scene.leave(world); scene.enter(world);
  assert.ok(first.y < 0);
}

// ---- Welcome PC frame drop offset ----
{
  const world = makeWorld(false);
  const scene = new WelcomeScene({ region: REGION });
  world.setScene(scene); scene.enter(world);
  assert.equal(scene.dropOffset(world, false), 0, 'revisit never drops the frame');
  assert.ok(scene.dropOffset(world, true) > 200, 'first-time drops from below');
  world.t += 0.3;
  const mid = scene.dropOffset(world, true);
  assert.ok(mid > 0 && mid < 80, 'drop eases toward rest');
  world.t += 1;
  assert.equal(scene.dropOffset(world, true), 0);
  world.setReducedMotion(true);
  assert.equal(scene.dropOffset(world, true), 0, 'reduced motion skips the frame drop');
}

// ---- Ready: real agents drop in order, settle in the heap region, reduced motion is static ----
{
  const READY_REGION: Region = { x0: 20, y0: 40, x1: W - 20, y1: H - 200 };
  const world = new AgentWorld({ width: W, height: H, reducedMotion: false });
  for (const [id, name] of [['a', 'アルファ'], ['b', 'ベータ'], ['c', 'ガンマ']] as const) {
    world.addMate({ id, name, color: AGENT_PALETTE[0].light, darkColor: AGENT_PALETTE[0].dark, face: 'sora' });
  }
  const scene = new ReadyScene({ region: READY_REGION });
  world.setScene(scene); scene.enter(world);
  for (const m of world.mates) { assert.ok(m.y < 0, `${m.id} starts above`); assert.equal(m.R.x, 46); assert.equal(m.away, false); }
  near(scene.dropStartOf('a'), 0, 1e-9); near(scene.dropStartOf('b'), 0.13, 1e-9); near(scene.dropStartOf('c'), 0.26, 1e-9);
  assert.equal(scene.dropStartOf('missing'), 0);
  assert.equal(scene.activity(world), 'active');
  for (let f = 0; f < 120; f++) world.frame(1 / 60);
  for (const m of world.mates) {
    assert.ok(m.x >= READY_REGION.x0 && m.x <= READY_REGION.x1 && m.y >= READY_REGION.y0 && m.y <= READY_REGION.y1, `${m.id} settled in region`);
    assert.equal(m.awake, true); assert.equal(m.dozing, false); assert.equal(m.eyeUp.t, 0.6); assert.equal(m.crewUp, 0.22);
    assert.ok(Number.isFinite(m.x) && Number.isFinite(m.y));
  }
  assert.equal(scene.activity(world), undefined, 'activity stops after the last name appears');
  scene.leave(world);
  assert.equal(scene.activity(world), undefined);
}
{
  const READY_REGION: Region = { x0: 20, y0: 40, x1: W - 20, y1: H - 200 };
  const world = new AgentWorld({ width: W, height: H, reducedMotion: true });
  for (const [id, name] of [['a', 'アルファ'], ['b', 'ベータ']] as const) {
    world.addMate({ id, name, color: AGENT_PALETTE[2].light, darkColor: AGENT_PALETTE[2].dark, face: 'ren' });
  }
  const scene = new ReadyScene({ region: READY_REGION });
  world.setScene(scene); scene.enter(world);
  world.frame(1 / 60);
  const first = world.mates.map((m) => [m.x, m.y, m.R.x]);
  for (const m of world.mates) {
    assert.ok(m.x >= READY_REGION.x0 + 10 && m.x <= READY_REGION.x1 - 10 && m.y >= READY_REGION.y0 + 10 && m.y <= READY_REGION.y1 - 10, `${m.id} in reduced region`);
    assert.ok(m.R.x > 24, `${m.id} visible radius`);
  }
  for (let f = 0; f < 20; f++) world.frame(1 / 60);
  assert.deepEqual(world.mates.map((m) => [m.x, m.y, m.R.x]), first, 'reduced motion Ready stays still');
  scene.leave(world);
}

// ---- SignIn: peeking face, gaze/scan, worry, dozing, smile ----
{
  const world = makeWorld(true); world.press.set(0);
  const scene = new SignInScene().setSlabTop(210);
  world.setScene(scene);
  scene.setCue({ lookMode: 'scan' });
  world.frame(1 / 60);
  const lead = world.mates.find((m) => m.id === LEAD_FACE_ID)!;
  near(lead.x, W / 2); near(lead.y, 210 - 62); near(lead.R.x, 82); assert.equal(lead.z, 9); assert.equal(lead.e.t, 0);
  assert.ok(lead.look && lead.look.y === 290, 'scan looks below toward the slab');
  for (const m of world.mates) if (m !== lead) {
    assert.ok(m.x < 0 || m.x > W, `${m.id} moved off screen`);
    assert.equal(m.z, 0); assert.equal(m.dozing, false);
  }
  // Input gaze and worry.
  scene.setCue({ lookMode: 'input', worry: true }).setLookPoint({ x: 80, y: 300 });
  world.frame(1 / 60);
  assert.deepEqual(lead.look, { x: 80, y: 300 });
  assert.equal(lead.stuck, true); assert.equal(lead.worry.x, 1);
  // Dozing (hidden password / token focused) closes the eyes and drops the gaze.
  scene.setCue({ dozing: true, lookMode: 'input', worry: false });
  world.frame(1 / 60);
  assert.equal(lead.dozing, true); assert.equal(lead.awake, false); assert.equal(lead.sleep.x, 1);
  assert.equal(lead.look, null);
  // One-shot smile on URL/auth success (even reduced motion draws happy eyes).
  scene.setCue({ dozing: false, lookMode: null });
  scene.smile(1.2);
  world.frame(1 / 60);
  assert.equal(lead.dozing, false); assert.equal(lead.happy.x, 1); assert.ok(lead.happyUntil > world.t);
  scene.setCue({ dozing: true, lookMode: 'input' });
  world.frame(1 / 60);
  assert.equal(lead.sleep.x, 1, 'secret focus interrupts the probe smile immediately');
  assert.equal(lead.happy.x, 0);
  scene.setCue({ dozing: false });
  world.frame(1 / 60);
  assert.equal(lead.sleep.x, 0);
  assert.equal(lead.happy.x, 0);
  // After smile expires (normal motion) happy drops.
  const animated = makeWorld(false);
  const animatedScene = new SignInScene().setSlabTop(222);
  animated.setScene(animatedScene);
  animatedScene.smile(0.1);
  for (let f = 0; f < 20; f++) animated.frame(1 / 60);
  const al = animated.mates.find((m) => m.id === LEAD_FACE_ID)!;
  assert.ok(al.happyUntil <= animated.t);
  assert.ok(al.happy.x < 0.2);
}

// ---- SetupGuide: 青磁 helper face sits at the header's top-right ----
{
  const world = makeWorld(true); world.press.set(0);
  const guide = new GuideScene().setSlabTop(190).setLookPoint({ x: 40, y: 340 });
  world.setScene(guide);
  world.frame(1 / 60);
  const face = world.mates.find((m) => m.id === GUIDE_FACE_ID)!;
  near(face.x, W - 52); near(face.y, 190 - 13); near(face.R.x, 42);
  assert.equal(face.eyeUp.t, 1); assert.equal(face.eyeK.t, 1); assert.deepEqual(face.look, { x: 40, y: 340 });
  assert.equal(face.dozing, false); assert.equal(face.z, 9);
  for (const m of world.mates) if (m !== face) assert.ok(m.x < 0 || m.x > W, `${m.id} off screen`);
  guide.setWorry(true); world.frame(1 / 60); assert.equal(face.stuck, true);
}

// ---- AppLock: large sleeping face, happy celebration, immediate re-lock ----
{
  const world = makeWorld(true); world.press.set(0);
  const scene = new LockGateScene();
  world.setScene(scene); scene.enter(world);
  world.frame(1 / 60);
  const lead = gateLead(world.mates, LEAD_FACE_ID)!;
  near(lead.x, W / 2); near(lead.y, H * 0.42); near(lead.R.x, 120);
  assert.equal(lead.dozing, true); assert.equal(lead.awake, false);
  assert.equal(lead.sleep.x, 1); assert.equal(lead.happy.x, 0); assert.equal(lead.stuck, false); assert.equal(lead.look, null);
  assert.equal(lead.z, 9); assert.equal(lead.e.t, 0);
  for (const m of world.mates) if (m !== lead) { assert.equal(m.dozing, true); assert.equal(m.R.t, 0); }
  // Unlock: wakes and smiles.
  scene.setUnlocked(true);
  world.frame(1 / 60);
  assert.equal(lead.dozing, false); assert.equal(lead.awake, true); assert.equal(lead.happy.x, 1);
  assert.ok(lead.happyUntil > world.t); assert.equal(lead.wide.t, 1);
  // Re-lock during the smile: sleeping returns in one frame (no timer or happy overlap can show through).
  scene.setUnlocked(false);
  world.frame(1 / 60);
  assert.equal(lead.dozing, true); assert.equal(lead.awake, false);
  assert.equal(lead.sleep.x, 1); assert.equal(lead.happy.x, 0); assert.equal(lead.happyUntil, 0);
  assert.equal(lead.wide.t, 0); assert.equal(lead.stuck, false); assert.equal(lead.look, null);
  // Re-enter unlocked (celebration overlay mount) smiles on the next tick.
  const world2 = makeWorld(true); world2.press.set(0); world2.setScene(scene);
  scene.enter(world2, true); world2.frame(1 / 60);
  const lead2 = gateLead(world2.mates, LEAD_FACE_ID)!;
  assert.equal(lead2.dozing, false); assert.equal(lead2.happy.x, 1);
  scene.leave(world2);
  assert.equal(lead2.dozing, false); assert.equal(lead2.happy.x, 0); assert.equal(lead2.happyUntil, 0);
  assert.equal(sleepNow(lead2), undefined);
  assert.equal(lead2.dozing, true); assert.equal(lead2.sleep.x, 1);
}
{
  // Normal-motion lock still snaps to sleeping immediately when re-locked.
  const world = makeWorld(false); world.press.set(0);
  const scene = new LockGateScene(); world.setScene(scene); scene.enter(world, true); world.frame(1 / 60);
  const lead = gateLead(world.mates, LEAD_FACE_ID)!;
  assert.ok(lead.happy.x > 0); assert.equal(lead.dozing, false);
  scene.setUnlocked(false); world.frame(1 / 60);
  assert.equal(lead.dozing, true); assert.equal(lead.happy.x, 0); assert.equal(lead.sleep.x, 1);
}

// ---- Offline: faces along the bottom, 4 phases ----
{
  const world = makeWorld(true); world.press.set(0);
  const scene = new OfflineScene(); world.setScene(scene);
  world.frame(1 / 60);
  const L = world.mates;
  const n = L.length;
  for (let i = 0; i < n; i++) {
    const m = L[i], R = 40 + (i % 3) * 6;
    const x = 34 + (W - 68) * (i / (n - 1));
    near(m.x, x, 1e-4); near(m.y, H - 8 - R * 0.55 - (i % 2) * 12, 1e-4, m.id);
    assert.equal(m.dozing, true); assert.equal(m.awake, false); assert.equal(m.sleep.x, 1);
    assert.equal(m.look, null); assert.equal(m.wide.t, 0);
  }
  scene.setPhase('trying'); world.frame(1 / 60);
  for (const m of L) {
    assert.equal(m.dozing, false); assert.equal(m.awake, true); assert.ok(m.look && m.look.y === 60);
    assert.equal(m.wide.t, 0.4);
  }
  // Trying look scans left/right with time.
  const lookX = L[0].look!.x;
  for (let f = 0; f < 10; f++) world.frame(1 / 60);
  assert.notEqual(L[0].look!.x, lookX);
  scene.setPhase('back'); world.frame(1 / 60);
  for (const m of L) {
    assert.equal(m.dozing, false); assert.equal(m.wide.t, 0); assert.equal(m.look, null);
    assert.ok(m.happyUntil > world.t); assert.equal(m.happy.x, 1);
  }
  // Repeating back ticks does not extend the smile forever.
  const happyUntil = L[0].happyUntil;
  for (let f = 0; f < 5; f++) world.frame(1 / 60);
  assert.equal(L[0].happyUntil, happyUntil);
  scene.setPhase('auth'); world.frame(1 / 60);
  for (const m of L) {
    assert.equal(m.dozing, true); assert.equal(m.sleep.x, 1); assert.equal(m.happy.x, 0); assert.equal(m.wide.t, 0); assert.equal(m.stuck, false);
  }
}

console.log('gate scenes: Welcome, Ready, SignIn, SetupGuide, AppLock and Offline passed');
