// bun poc/test-moon-scene.ts — Today moon ring (#249): rim coordinates, inertia, switching, same-time, reduced motion.
import assert from 'node:assert/strict';
import { AgentWorld, TAU } from '../src/features/agent-world';
import {
  COAST_PROJECTION, EXIT_DROP, EXIT_RADIUS, FOCUS_BOING, FREE_FRICTION, MAX_SPIN, OTHER_RADIUS, SELECTED_RADIUS,
  SKY_EASE, STOP_SPEED, MoonScene, dragRotation, exitTarget, moonGeometry, moonRadius, releaseSpin, rimAngle,
  rimTarget, skyTarget,
} from '../src/features/routines/moon-scene';
import { hourGap, nearestEventIndex, type TodayEvent } from '../src/hermes/routines/today-timeline';
import { toRoutine } from '../src/hermes/routines/routines-api';
import { THEMES } from '../src/theme/tokens';

const W = 390, H = 780, TOP = 360, DT = 1 / 60, GEO = moonGeometry(W, H, TOP);
const near = (a: number, b: number, eps = 1e-3, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} ≈ ${b}`);
const ev = (hour: number, id: string, profile: string): TodayEvent => ({
  hour, at: new Date(2026, 11, 9, Math.floor(hour), Math.round((hour % 1) * 60)).getTime(), profile, source: 'cron',
  routine: { ...toRoutine({ id, name: `[bot:${profile}] ${id}`, schedule: '0 6 * * *' })!, bot: profile, profile },
});
const worldOf = (reducedMotion = false) => {
  const world = new AgentWorld({ width: W, height: H, reducedMotion });
  world.press.set(0);
  return world;
};
const matesOf = (world: AgentWorld, ...ids: string[]) => new Map(ids.map(id => [id, world.addMate({
  id, name: id, state: 'idle', face: 'sora', color: '#7ABADC', darkColor: '#6AA8DA', outline: Array(48).fill(1),
})]));

// ring clamp, rim angle/radius, midnight wrap, measured origin, exit coordinate
{
  assert.equal(moonRadius(300), 240); near(moonRadius(390), 280.8); assert.equal(moonRadius(900), 460);
  const off = moonGeometry(W, H, TOP, 12, 34);
  assert.equal(GEO.cx, W / 2); assert.equal(GEO.R, 280.8); assert.equal(GEO.top, TOP); assert.equal(GEO.cy, TOP + GEO.R);
  near(off.cx, 12 + W / 2); near(off.cy, 34 + TOP + off.R);
  near(rimAngle(18, 12), Math.PI / 2); near(rimAngle(6, 12), -Math.PI / 2);
  near(rimAngle(0, 23), TAU / 24); near(rimAngle(23, 1), -TAU * 2 / 24);
  const sel = rimTarget(GEO, 12, 12, SELECTED_RADIUS), other = rimTarget(GEO, 12, 12, OTHER_RADIUS);
  near(sel.x, W / 2); near(sel.y, GEO.cy - (GEO.R + SELECTED_RADIUS * 0.84));
  near(other.y, GEO.cy - (GEO.R + OTHER_RADIUS * 0.84));
  const wrap = rimTarget(GEO, 0, 23, OTHER_RADIUS);
  assert.ok(wrap.x > GEO.cx && wrap.y < GEO.cy);
  assert.deepEqual(exitTarget(GEO), { x: GEO.cx, y: H + EXIT_DROP, radius: EXIT_RADIUS });
  assert.equal(exitTarget(off).y, 34 + H + EXIT_DROP);
}

// Mates: selected R57, others R37, upward gaze, no-schedule exit, recent pointer
{
  const events = [ev(6, 'a6', 'a'), ev(12, 'b12', 'b'), ev(18, 'a18', 'a')];
  const world = worldOf(true), mates = matesOf(world, 'a', 'b', 'd'), selected: number[] = [], hours: number[] = [];
  const scene = new MoonScene({
    events, selectedIndex: 2, initialHour: 18, geometry: GEO, theme: THEMES.light,
    onSelect: i => selected.push(i), onHourChange: h => hours.push(h),
  });
  world.setScene(scene); world.frame(DT);
  const a = mates.get('a')!, b = mates.get('b')!, d = mates.get('d')!;
  const at0 = rimTarget(GEO, 18, 18, SELECTED_RADIUS), bt = rimTarget(GEO, 12, 18, OTHER_RADIUS);
  near(a.x, at0.x); near(a.y, at0.y); near(a.R.x, SELECTED_RADIUS); near(a.rot.x, at0.angle);
  near(a.eyeUp.x, 0.15); near(a.eyeK.x, 1.12); assert.equal(a.awake, true); assert.equal(a.look, null);
  near(b.x, bt.x); near(b.y, bt.y); near(b.R.x, OTHER_RADIUS); near(b.eyeUp.x, 0.15); near(b.eyeK.x, 1.12);
  assert.equal(b.awake, false); assert.deepEqual(b.look, { x: GEO.cx, y: GEO.top - 60 });
  near(d.x, GEO.cx); near(d.y, H + EXIT_DROP); near(d.R.x, EXIT_RADIUS);
  assert.deepEqual(selected, []); assert.deepEqual(hours, [18]);
}

// same time: only the selected profile grows; an agent's later same-time selection stays highlighted
{
  const events = [ev(12, 'a1', 'a'), ev(12, 'b1', 'b'), ev(12, 'a2', 'a'), ev(12, 'c1', 'c')];
  const world = worldOf(true), mates = matesOf(world, 'a', 'b', 'c');
  const scene = new MoonScene({ events, selectedIndex: 2, initialHour: 12, geometry: GEO, theme: THEMES.light });
  world.setScene(scene); world.frame(DT);
  const a = mates.get('a')!, b = mates.get('b')!;
  near(a.x, GEO.cx); near(a.y, GEO.cy - (GEO.R + SELECTED_RADIUS * 0.84)); near(a.R.x, SELECTED_RADIUS);
  const c = mates.get('c')!;
  for (const other of [b, c]) {
    near(other.R.x, OTHER_RADIUS);
    near(Math.hypot(other.x - GEO.cx, other.y - GEO.cy), GEO.R + OTHER_RADIUS * 0.84);
    assert.ok(Math.hypot(other.x - a.x, other.y - a.y) >= SELECTED_RADIUS + OTHER_RADIUS - 1);
    assert.ok(a.z > other.z);
  }
  assert.ok(b.x < a.x && c.x > a.x);
  assert.equal(scene.selectedIndex, 2); assert.equal(a.awake, true); assert.equal(b.awake, false);
  scene.setSelection(1); world.frame(DT);
  near(b.x, GEO.cx); assert.ok(b.z > a.z && b.z > c.z);
}

// focus change: boing(190) once, onSelect once per crossing, only the new schedule's Mate boings
{
  const events = [ev(6, 'a6', 'a'), ev(9, 'b9', 'b'), ev(12, 'a12', 'a')];
  const world = worldOf(), mates = matesOf(world, 'a', 'b'), a = mates.get('a')!, b = mates.get('b')!;
  const scene = new MoonScene({ events, selectedIndex: 0, initialHour: 6, geometry: GEO, theme: THEMES.light });
  scene.setSelection(1); scene.tick(DT, world);
  near(b.rv[24], FOCUS_BOING); near(b.rv[0], -FOCUS_BOING * 0.7); assert.ok(a.rv.every(v => v === 0));
  scene.tick(DT, world); near(b.rv[24], FOCUS_BOING);
  const selected: number[] = [];
  const free = new MoonScene({
    events, selectedIndex: 0, initialHour: 6, geometry: GEO, theme: THEMES.light, onSelect: i => selected.push(i),
  });
  free.beginDrag(); free.rot = 7.9; free.tick(DT, world); free.tick(DT, world);
  assert.deepEqual(selected, [1]); near(b.rv[24], FOCUS_BOING * 2);
  free.rot = 6.2; free.tick(DT, world);
  assert.deepEqual(selected, [1, 0]); near(a.rv[24], FOCUS_BOING);
}

// drag helpers + friction → threshold → projected-nearest spring
{
  const arc = (r: number) => (r * TAU) / 24;
  near(dragRotation(10, -arc(300), 300), 11, 1e-9); near(dragRotation(10, arc(300), 300), 9, 1e-9);
  near(releaseSpin(-arc(300) * 5, 300), 5, 1e-9); assert.equal(releaseSpin(-1e9, 300), MAX_SPIN);
  assert.equal(releaseSpin(1e9, 300), -MAX_SPIN); assert.equal(releaseSpin(NaN, 300), 0);
  const events = [ev(0, 'a0', 'a'), ev(6, 'a6', 'a'), ev(12, 'a12', 'a'), ev(18, 'a18', 'a')];
  const world = worldOf(), mates = matesOf(world, 'a'), selected: number[] = [];
  const scene = new MoonScene({
    events, selectedIndex: 1, initialHour: 8, geometry: GEO, theme: THEMES.light, onSelect: i => selected.push(i),
  });
  scene.beginDrag(); scene.dragMove(0); scene.endDrag(-arc(GEO.R) * 10, false);
  near(scene.v, 10, 1e-9); assert.equal(scene.goal, null);
  let expectedRot = 8, expectedV = 10, goalFrame = -1, expectedGoal = -1;
  for (let f = 0; f < 240; f++) {
    const prevV = expectedV, coastRot = expectedRot + prevV * DT, coastV = prevV * Math.exp(-FREE_FRICTION * DT);
    scene.tick(DT, world);
    if (scene.goal !== null) {
      expectedGoal = events[nearestEventIndex(events, coastRot + coastV * COAST_PROJECTION)].hour;
      assert.equal(scene.goal, expectedGoal); goalFrame = f; break;
    }
    expectedRot = ((coastRot % 24) + 24) % 24; expectedV = coastV;
    near(scene.rot, expectedRot, 1e-9, `rot ${f}`); near(scene.v, expectedV, 1e-9, `friction ${f}`);
    assert.ok(Math.abs(scene.v) >= STOP_SPEED);
  }
  assert.ok(goalFrame > 10 && goalFrame < 90); assert.equal(expectedGoal, 12);
  const before = scene.rot; scene.tick(DT, world);
  assert.ok(Math.abs(hourGap(12, scene.rot)) < Math.abs(hourGap(12, before)));
  for (let f = 0; f < 600; f++) scene.tick(DT, world);
  near(hourGap(scene.rot, 12), 0, 1e-3); near(scene.v, 0, 5e-3);
  assert.equal(scene.goal, 12); assert.equal(scene.selectedIndex, 2); assert.ok(selected.includes(2));
  const m = mates.get('a')!;
  near(m.R.t, SELECTED_RADIUS); near(m.x, rimTarget(GEO, 12, scene.rot, SELECTED_RADIUS).x, 0.05);
  near(m.y, rimTarget(GEO, 12, scene.rot, SELECTED_RADIUS).y, 0.05);
}

// reduced motion snaps release + placement
{
  const events = [ev(6, 'a6', 'a'), ev(12, 'a12', 'a')];
  const world = worldOf(true), mates = matesOf(world, 'a');
  const scene = new MoonScene({ events, selectedIndex: 0, initialHour: 6, geometry: GEO, theme: THEMES.light });
  scene.beginDrag(); scene.dragMove(-(GEO.R * TAU / 24) * 4.2); scene.endDrag(-5000, true);
  assert.equal(scene.v, 0);
  world.setScene(scene); world.frame(DT);
  assert.equal(scene.goal, 12); assert.equal(scene.rot, 12); assert.equal(scene.selectedIndex, 1);
  near(mates.get('a')!.x, rimTarget(GEO, 12, 12, SELECTED_RADIUS).x);
}

// prev/next wrap, programmatic focus, same-time tie preservation
{
  const events = [ev(0, 'a0', 'a'), ev(0, 'a0b', 'a'), ev(6, 'a6', 'a'), ev(18, 'b18', 'b')];
  const world = worldOf(), mates = matesOf(world, 'a', 'b'), selected: number[] = [];
  const scene = new MoonScene({
    events, selectedIndex: 1, initialHour: 18, geometry: GEO, theme: THEMES.light, onSelect: i => selected.push(i),
  });
  scene.rot = 23; scene.focus(0);
  assert.equal(scene.programmatic, true); assert.equal(scene.v, 0); assert.ok(hourGap(0, scene.rot) > 0);
  for (let f = 0; f < 600; f++) scene.tick(DT, world);
  near(hourGap(scene.rot, 0), 0, 1e-3); assert.equal(scene.selectedIndex, 1); assert.deepEqual(selected, []);
  world.frame(DT); assert.equal(mates.get('a')!.R.t, SELECTED_RADIUS);
  scene.focus(18); const early = scene.rot; scene.tick(DT, world);
  assert.ok(Math.abs(hourGap(18, scene.rot)) < Math.abs(hourGap(18, early)));
  for (let f = 0; f < 600; f++) scene.tick(DT, world);
  near(hourGap(scene.rot, 18), 0, 1e-3); assert.equal(scene.selectedIndex, 1);
}

// sky ease/dark harmony/reduced snap + sparse clock buckets (throttled spin, settled bucket)
{
  const world = worldOf();
  const scene = new MoonScene({ events: [], selectedIndex: -1, initialHour: 0, geometry: GEO, theme: THEMES.light });
  assert.deepEqual(scene.ground, skyTarget(0, THEMES.light));
  scene.beginDrag(); scene.rot = 12;
  const target = skyTarget(12, THEMES.light), before = scene.ground, k = 1 - Math.exp(-SKY_EASE * DT);
  scene.tick(DT, world);
  for (let i = 0; i < 3; i++) near(scene.ground[i], before[i] + (target[i] - before[i]) * k, 1e-6);
  for (let f = 0; f < 600; f++) scene.tick(DT, world);
  for (let i = 0; i < 3; i++) near(scene.ground[i], target[i], 0.01);
  scene.setTheme(THEMES.dark);
  const dark = skyTarget(12, THEMES.dark);
  assert.deepEqual(scene.ground, dark); assert.notDeepEqual(dark, target);
  const calm = new MoonScene({ events: [], selectedIndex: -1, initialHour: 0, geometry: GEO, theme: THEMES.light });
  calm.beginDrag(); calm.rot = 12; calm.tick(DT, worldOf(true));
  assert.deepEqual(calm.ground, target);
  const hours: number[] = [];
  const clock = new MoonScene({
    events: [], selectedIndex: -1, initialHour: 5, geometry: GEO, theme: THEMES.light, onHourChange: h => hours.push(h),
  });
  const calmWorld = worldOf(true);
  clock.beginDrag();
  clock.rot = 5.01; clock.tick(DT, calmWorld); clock.rot = 5.02; clock.tick(DT, calmWorld);
  assert.equal(hours.length, 1); clock.rot = 5.1; clock.tick(DT, calmWorld);
  assert.equal(hours.length, 2); near(hours[1], 5.1);
  const fast = new MoonScene({
    events: [ev(0, 'a0', 'a'), ev(6, 'a6', 'a')], selectedIndex: 0, initialHour: 0, geometry: GEO, theme: THEMES.light,
    onHourChange: h => hours.push(h),
  });
  fast.rot = 0; fast.v = 20; fast.goal = null; fast.programmatic = false; fast.bucket = 0;
  const spin = worldOf(); let emitted = 0;
  for (let f = 0; f < 12; f++) { const n = hours.length; fast.tick(DT, spin); if (hours.length > n) emitted++; }
  assert.ok(emitted <= 3, `throttled clock reports: ${emitted}`);
  for (let f = 0; f < 600; f++) fast.tick(DT, spin);
  assert.ok(fast.goal !== null); assert.equal(fast.bucket, Math.round(fast.rot * 12));
  near(hours[hours.length - 1], fast.rot, 1e-9, 'settled hour reports exactly');
}

// empty/error/no-events: every Mate exits below at R30
{
  for (const mode of ['empty', 'error', 'no-events'] as const) {
    const world = worldOf(true), mates = matesOf(world, 'a', 'b');
    const events = mode === 'no-events' ? [] : [ev(6, 'a6', 'a'), ev(12, 'b12', 'b')];
    const scene = new MoonScene({
      events, selectedIndex: events.length ? 0 : -1, initialHour: 6, geometry: GEO, theme: THEMES.light,
      view: mode === 'ok' ? 'ok' : mode,
    });
    world.setScene(scene); world.frame(DT);
    for (const m of mates.values()) { near(m.x, GEO.cx); near(m.y, H + EXIT_DROP); near(m.R.x, EXIT_RADIUS); }
  }
}

console.log('moon-scene: coordinates, inertia, switching, same-time, sky and reduced-motion checks passed');
