// bun poc/test-moon-scene.ts — Today moon ring (#249): rim coordinates, inertia, switching, same-time, reduced motion.
import assert from 'node:assert/strict';
import { AgentWorld, TAU } from '../src/features/agent-world';
import {
  COAST_PROJECTION, EXIT_DROP, EXIT_RADIUS, FLAG, FOCUS_BOING, FREE_FRICTION, MAX_SPIN, OTHER_RADIUS, SELECTED_RADIUS,
  SELECTED_MIN_SCALE, SKY_EASE, SPOT, STOP_SPEED, TAP_BOING, TAP_SMILE, MoonScene, dragRotation, exitTarget,
  hitMoonEvent, hourAt, layDay, moonGeometry, moonRadius, nearestEventAtPosition, posOf, releaseSpin, rimA,
  rimAngle, rimPlacement, rimTarget, sameTimeInfo, skyTarget,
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

// Mates: selected R57, others R37 with rimA, upward gaze, no-schedule exit, recent pointer
{
  const events = [ev(6, 'a6', 'a'), ev(12, 'b12', 'b'), ev(18, 'a18', 'a')];
  const world = worldOf(true), mates = matesOf(world, 'a', 'b', 'd'), selected: number[] = [], hours: number[] = [];
  const scene = new MoonScene({
    events, selectedIndex: 2, initialHour: 18, geometry: GEO, theme: THEMES.light,
    onSelect: i => selected.push(i), onHourChange: h => hours.push(h),
  });
  world.setScene(scene); world.frame(DT);
  const a = mates.get('a')!, b = mates.get('b')!, d = mates.get('d')!;
  const at0 = rimPlacement(GEO, scene.layout, scene.rot, 2, SELECTED_RADIUS);
  const bt = rimPlacement(GEO, scene.layout, scene.rot, 1, OTHER_RADIUS);
  near(a.x, at0.x); near(a.y, at0.y); near(a.R.x, SELECTED_RADIUS); near(a.rot.x, at0.angle);
  near(a.eyeUp.x, 0.15); near(a.eyeK.x, 1.12); assert.equal(a.awake, true); assert.equal(a.look, null);
  // b is ±6 h away: rimA's full 17/(R+31) outward correction applies.
  assert.ok(Math.abs(bt.angle - rimAngle(12, 18)) > 0.05);
  near(b.x, bt.x); near(b.y, bt.y); near(b.R.x, OTHER_RADIUS); near(b.eyeUp.x, 0.15); near(b.eyeK.x, 1.12);
  assert.equal(b.awake, false); assert.deepEqual(b.look, { x: GEO.cx, y: GEO.top - 60 });
  near(d.x, GEO.cx); near(d.y, H + EXIT_DROP); near(d.R.x, EXIT_RADIUS);
  assert.deepEqual(selected, []); assert.deepEqual(hours, [18]);
}

// same time: each occurrence gets its own slot; only the selected profile grows; selection advances one by one
{
  const events = [ev(12, 'a1', 'a'), ev(12, 'b1', 'b'), ev(12, 'a2', 'a'), ev(12, 'c1', 'c')];
  const layout = layDay(events, GEO.R);
  assert.equal(layout.f, 1);
  assert.equal(layout.groups.length, 1);
  assert.equal(layout.groups[0].n, 4);
  assert.ok(layout.p[1] > layout.p[0] && layout.p[2] > layout.p[1] && layout.p[3] > layout.p[2]);
  const world = worldOf(true), mates = matesOf(world, 'a', 'b', 'c');
  const scene = new MoonScene({ events, selectedIndex: 2, initialHour: 12, geometry: GEO, theme: THEMES.light });
  world.setScene(scene); world.frame(DT);
  const a = mates.get('a')!, b = mates.get('b')!;
  near(scene.rot, layout.p[2], 1e-9);
  near(a.x, GEO.cx); near(a.y, GEO.cy - (GEO.R + SELECTED_RADIUS * 0.84)); near(a.R.x, SELECTED_RADIUS);
  const c = mates.get('c')!;
  const bp = rimPlacement(GEO, layout, scene.rot, 1, OTHER_RADIUS);
  const cp = rimPlacement(GEO, layout, scene.rot, 3, OTHER_RADIUS);
  near(b.x, bp.x); near(b.y, bp.y); near(c.x, cp.x); near(c.y, cp.y);
  for (const other of [b, c]) {
    near(other.R.x, OTHER_RADIUS);
    near(Math.hypot(other.x - GEO.cx, other.y - GEO.cy), GEO.R + OTHER_RADIUS * 0.84);
    assert.ok(Math.hypot(other.x - a.x, other.y - a.y) >= SELECTED_RADIUS + OTHER_RADIUS - 1);
    assert.ok(a.z > other.z);
  }
  assert.ok(b.x < a.x && c.x > a.x);
  assert.equal(scene.selectedIndex, 2); assert.equal(a.awake, true); assert.equal(b.awake, false);
  const tie = sameTimeInfo(events, layout, 2)!;
  assert.deepEqual([tie.count, tie.position], [4, 3]);
  assert.deepEqual(tie.indices, [0, 1, 2, 3]);
  scene.setSelection(1); world.frame(DT);
  near(scene.rot, layout.p[1], 1e-9);
  near(b.x, GEO.cx); near(b.y, GEO.cy - (GEO.R + SELECTED_RADIUS * 0.84));
  near(b.R.x, SELECTED_RADIUS);
  assert.ok(b.z > a.z && b.z > c.z);
  assert.equal(sameTimeInfo(events, layout, 1)!.position, 2);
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

// prev/next wrap, programmatic focus, same-time tie preservation (in rim-position space)
{
  const events = [ev(0, 'a0', 'a'), ev(0, 'a0b', 'a'), ev(6, 'a6', 'a'), ev(18, 'b18', 'b')];
  const layout = layDay(events, GEO.R);
  const world = worldOf(), mates = matesOf(world, 'a', 'b'), selected: number[] = [];
  const scene = new MoonScene({
    events, selectedIndex: 1, initialHour: 18, geometry: GEO, theme: THEMES.light, onSelect: i => selected.push(i),
  });
  scene.rot = 23; scene.focus(0);
  assert.equal(scene.programmatic, true); assert.equal(scene.v, 0);
  assert.ok(hourGap(posOf(layout, 0), scene.rot) > 0);
  for (let f = 0; f < 600; f++) scene.tick(DT, world);
  near(hourGap(scene.rot, posOf(layout, 0)), 0, 1e-3);
  near(hourAt(layout, scene.rot), 0, 1e-9);
  assert.equal(scene.selectedIndex, 1); assert.deepEqual(selected, []);
  world.frame(DT); assert.equal(mates.get('a')!.R.t, SELECTED_RADIUS);
  scene.focus(18); const early = scene.rot; scene.tick(DT, world);
  assert.ok(Math.abs(hourGap(posOf(layout, 18), scene.rot)) < Math.abs(hourGap(posOf(layout, 18), early)));
  for (let f = 0; f < 600; f++) scene.tick(DT, world);
  near(hourGap(scene.rot, posOf(layout, 18)), 0, 1e-3); assert.equal(scene.selectedIndex, 1);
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

const modHour = (h: number) => ((h % 24) + 24) % 24;
const noneLayout = (g: MoonGeometry) => layDay([], g.R);

// ---------------------------------------------------------------- nonlinear rim: layout, inverse, wrap, single, crowded
{
  // Sparse days keep positions equal to clock hours.
  const sparse = [ev(6, 's6', 'a'), ev(12, 's12', 'a'), ev(18, 's18', 'a')];
  const sl = layDay(sparse, GEO.R);
  assert.equal(sl.f, 1);
  assert.deepEqual(sl.order, [0, 1, 2]);
  for (const i of [0, 1, 2]) near(sl.p[i], sparse[i].hour, 1e-12);
  for (const h of [0, 6, 9.5, 12, 23]) near(modHour(posOf(sl, h)), modHour(h), 1e-12);
  near(hourAt(sl, 12), 12, 1e-12);

  // Crowded same-time occurrences share the rim like the mock (SPOT/FLAG, f, lack/room).
  const crowded = [ev(8, 'a1', 'a'), ev(8, 'a2', 'a'), ev(8, 'b1', 'b'), ev(8, 'a3', 'a'), ev(8, 'a4', 'a'), ev(12, 'c12', 'c')];
  const cl = layDay(crowded, GEO.R);
  const u = 24 / TAU / (GEO.R + 31);
  assert.equal(cl.f, 1);
  assert.equal(cl.groups.length, 2);
  assert.deepEqual(cl.groups[0], {
    h: 8, a: cl.p[0], b: cl.p[4], n: 5, indices: [0, 1, 2, 3, 4],
  });
  near(cl.p[1] - cl.p[0], FLAG * u, 1e-12, 'same profile needs a flag spacing');
  near(cl.p[2] - cl.p[1], SPOT * u, 1e-12, 'different profile needs a body spacing');
  near(cl.p[3] - cl.p[2], SPOT * u, 1e-12);
  near(cl.p[4] - cl.p[3], FLAG * u, 1e-12, 'same profile needs only a flag slot');
  near(cl.L.reduce((a, b) => a + b, 0), 24, 1e-9, 'layout spans exactly one day');
  assert.ok(cl.L[5] < cl.gaps[5], 'the spare slot gives room to the crowded time');
  assert.ok(cl.L[5] > cl.L[4], 'empty time keeps most of its span');
  for (const h of [0.25, 7, 8, 8.5, 10, 12, 23.5]) near(hourAt(cl, posOf(cl, h)), h, 1e-9, `inverse ${h}`);
  for (const i of [0, 1, 2, 3, 4, 5]) near(hourAt(cl, cl.p[i]), crowded[i].hour, 1e-9, `event ${i} hour`);

  // Single occurrence spans the whole day and still wraps at midnight.
  const one = layDay([ev(12, 'only', 'a')], GEO.R);
  assert.equal(one.f, 1);
  assert.deepEqual([one.len[0], one.L[0], one.p[0]], [24, 24, 12]);
  assert.equal(one.groups[0].n, 1);
  near(posOf(one, 12), 12, 1e-12);
  near(posOf(one, 0), 24, 1e-12);
  near(hourAt(one, 24), 0, 1e-12);
  near(hourAt(one, posOf(one, 6.25)), 6.25, 1e-9);

  // Unsorted input around midnight sorts stably and round-trips across the wrap.
  const wrapped = [ev(23.5, 'late', 'a'), ev(0.25, 'early', 'b')];
  const wl = layDay(wrapped, GEO.R);
  assert.deepEqual(wl.order, [1, 0]);
  assert.ok(wl.L[0] + wl.L[1] > 0);
  near(hourAt(wl, posOf(wl, 23.75)), 23.75, 1e-9);
  near(hourAt(wl, posOf(wl, 0.1)), 0.1, 1e-9);
  near(hourAt(wl, posOf(wl, 0.25)), 0.25, 1e-9);
  assert.equal(nearestEventAtPosition(wl, posOf(wl, 23.75)), 0, 'late occurrence is nearest before midnight');
  assert.equal(nearestEventAtPosition(wl, posOf(wl, 0.1)), 1, 'early occurrence is nearest after midnight');

  // Overfull days scale every need by f = min(1, 23 / sum(need)).
  const many: TodayEvent[] = [];
  for (let i = 0; i < 30; i++) many.push(ev(8, `m${i}`, i % 2 ? 'b' : 'a'));
  const ml = layDay(many, GEO.R);
  const raw = 30 * SPOT * u;
  near(ml.f, 23 / raw, 1e-12);
  assert.ok(ml.f < SELECTED_MIN_SCALE);
  near(ml.L.reduce((a, b) => a + b, 0), 24, 1e-9);
  near(ml.p[2] - ml.p[0], 2 * SPOT * u * ml.f, 1e-12);
  assert.deepEqual(ml.groups.map((g) => [g.h, g.n]), [[8, 30]]);

  // Empty schedule has identity hour/position mapping and empty groups.
  const none = layDay([], GEO.R);
  assert.deepEqual([none.f, none.order.length, none.groups.length], [1, 0, 0]);
  near(posOf(none, 7.5), 7.5, 1e-12);
  near(hourAt(none, 7.5), 7.5, 1e-12);
  near(posOf(none, 27), 3, 1e-12);
}

// ---------------------------------------------------------------- body scaling and tap hit testing
{
  // Overfull day: selected body keeps at least 80% while other bodies shrink with f.
  const many: TodayEvent[] = [];
  for (let i = 0; i < 30; i++) many.push(ev(8, `m${i}`, i % 2 ? 'b' : 'a'));
  const world = worldOf(true), mates = matesOf(world, 'a', 'b');
  const scene = new MoonScene({
    events: many, selectedIndex: 0, initialHour: 8, geometry: GEO, theme: THEMES.light,
  });
  world.setScene(scene); world.frame(DT);
  const f = scene.layout.f;
  assert.ok(f < SELECTED_MIN_SCALE);
  near(mates.get('a')!.R.x, SELECTED_RADIUS * SELECTED_MIN_SCALE, 1e-2);
  near(mates.get('b')!.R.x, OTHER_RADIUS * f, 1e-2);
  near(mates.get('a')!.x, GEO.cx, 0.01);
  near(mates.get('a')!.y, GEO.cy - (GEO.R + SELECTED_RADIUS * SELECTED_MIN_SCALE * 0.84), 0.01);

  // Same-time bodies sit at their own rim positions; tapping a face returns that occurrence.
  const events = [ev(8, 'a8', 'a'), ev(8, 'b8', 'b'), ev(8, 'c8', 'c'), ev(20, 'd20', 'a')];
  const layout = layDay(events, GEO.R);
  const w2 = worldOf(true), m2 = matesOf(w2, 'a', 'b', 'c');
  const s2 = new MoonScene({ events, selectedIndex: 0, initialHour: 8, geometry: GEO, theme: THEMES.light });
  w2.setScene(s2); w2.frame(DT);
  near(s2.rot, layout.p[0], 1e-9);
  const ma = m2.get('a')!, mb = m2.get('b')!, mc = m2.get('c')!;
  near(hitMoonEvent(events, layout, GEO, s2.rot, ma.x, ma.y, w2.mates), 0, 0, 'tap selected face');
  near(hitMoonEvent(events, layout, GEO, s2.rot, mb.x, mb.y, w2.mates), 1, 0, 'tap other same-time face');
  near(hitMoonEvent(events, layout, GEO, s2.rot, mc.x, mc.y, w2.mates), 2, 0, 'tap right same-time face');
  assert.ok(mb.x > ma.x && mc.x > mb.x, 'same-time bodies sit in their allocated clockwise slots');
  // Face radius uses R.x * 1.08; a point just outside is not a face hit.
  const away = hitMoonEvent(events, layout, GEO, s2.rot, ma.x + ma.R.x * 1.09, ma.y, w2.mates);
  assert.notEqual(away, 0);
  // Away/unknown Mates are ignored for face hits.
  ma.away = true;
  const stillFlag = hitMoonEvent(events, layout, GEO, s2.rot, ma.x, ma.y, w2.mates);
  assert.equal(typeof stillFlag, 'number');
  ma.away = false;

  // Flag/rim band: inside R-24 or outside R+46 is ignored; within the 26 dp angle it picks that event.
  const top = { x: GEO.cx, y: GEO.cy - (GEO.R + 8) };
  near(hitMoonEvent(events, layout, GEO, s2.rot, top.x, top.y, []), 0, 0, 'flag at selected angle');
  for (const idx of [1, 2, 3]) {
    const a = rimA(layout.p[idx], s2.rot, GEO.R);
    const r = GEO.R + 12;
    const px = GEO.cx + Math.sin(a) * r, py = GEO.cy - Math.cos(a) * r;
    near(hitMoonEvent(events, layout, GEO, s2.rot, px, py, []), idx, 0, `flag ${idx}`);
  }
  assert.equal(hitMoonEvent(events, layout, GEO, s2.rot, GEO.cx, GEO.cy - (GEO.R - 30), []), -1, 'inside the moon is not a flag');
  assert.equal(hitMoonEvent(events, layout, GEO, s2.rot, GEO.cx, GEO.cy - (GEO.R + 50), []), -1, 'beyond the flag band');
  const farA = Math.PI * 0.6;
  assert.equal(hitMoonEvent(events, layout, GEO, s2.rot, GEO.cx + Math.sin(farA) * (GEO.R + 8), GEO.cy - Math.cos(farA) * (GEO.R + 8), []), -1, 'far from any flag angle');
  assert.equal(hitMoonEvent([], noneLayout(GEO), GEO, 8, top.x, top.y, []), -1, 'empty day has no hit target');
  assert.equal(TAP_BOING, 260);
  assert.equal(TAP_SMILE, 1.2);
}

// ---------------------------------------------------------------- same-time swipe, focus and data updates
{
  const events = [ev(12, 'a1', 'a'), ev(12, 'b1', 'b'), ev(12, 'a2', 'a'), ev(12, 'c1', 'c')];
  const layout = layDay(events, GEO.R);
  const world = worldOf(true), selected: number[] = [];
  const scene = new MoonScene({
    events, selectedIndex: 0, initialHour: 12, geometry: GEO, theme: THEMES.light,
    onSelect: i => selected.push(i),
  });
  world.setScene(scene); world.frame(DT);
  near(scene.rot, layout.p[0], 1e-9);
  // List/next focus targets the exact occurrence position, not the shared hour.
  for (const i of [1, 2, 3, 0]) {
    scene.setSelection(i); scene.focusIndex(i, true);
    near(scene.goal, layout.p[i], 1e-12);
    near(scene.rot, layout.p[i], 1e-12);
    world.frame(DT);
    assert.equal(scene.selectedIndex, i);
  }
  // Dragging across the same-time slots selects each occurrence one at a time.
  scene.setSelection(0); scene.beginDrag(); selected.length = 0;
  const seen = [scene.selectedIndex];
  for (const i of [0, 1, 2, 3, 2, 1, 0]) {
    scene.rot = layout.p[i];
    scene.tick(DT, world);
    seen.push(scene.selectedIndex);
  }
  assert.deepEqual(seen, [0, 0, 1, 2, 3, 2, 1, 0]);
  assert.deepEqual(selected, [1, 2, 3, 2, 1, 0]);
  scene.endDrag(0, true);

  // Data update: a fresh array with the same schedule keeps the exact same-time position.
  const sameCopy = events.map((e) => ({ ...e }));
  scene.rot = layout.p[2];
  scene.setEvents(sameCopy);
  near(scene.rot, layout.p[2], 1e-12, 'unchanged schedule keeps its position');
  assert.equal(scene.selectedIndex, 0);
  // Changed schedule rebuilds positions and preserves the current wall-clock hour.
  scene.focusIndex(0, true);
  const added = [...sameCopy, ev(12.5, 'x125', 'd'), ev(13, 'y13', 'e'), ev(13, 'z13', 'f')];
  scene.setEvents(added);
  const next = layDay(added, GEO.R);
  near(scene.layout.f, next.f, 1e-12);
  near(hourAt(scene.layout, scene.rot), 12, 1e-9, 'current hour survives relayout');
  near(scene.rot, posOf(scene.layout, 12), 1e-9);
  assert.equal(scene.selectedIndex, 0);
  near(scene.goal, scene.layout.p[0], 1e-12, 'selected goal follows the relayout');
  // Empty then repopulated: empty clears selection/goal and keeps the hour; repopulating lays out again.
  scene.setEvents([]);
  assert.equal(scene.events.length, 0);
  assert.equal(scene.selectedIndex, -1);
  assert.equal(scene.goal, null);
  assert.equal(scene.v, 0);
  near(hourAt(scene.layout, scene.rot), 12, 1e-9);
  const later = [ev(6, 'z6', 'a'), ev(12, 'z12', 'b')];
  scene.setEvents(later);
  near(scene.rot, posOf(scene.layout, 12), 1e-9);
  scene.tick(DT, world);
  assert.equal(scene.selectedIndex, 1, 'repopulated day selects the nearest occurrence');
  assert.equal(scene.layout.order.length, 2);
}

// ---------------------------------------------------------------- nonlinear sky / clock emission and same-time layout at another radius
{
  const events = [ev(8, 'a1', 'a'), ev(8, 'b1', 'b'), ev(8, 'c1', 'c'), ev(20, 'd20', 'd')];
  const layout = layDay(events, GEO.R);
  const world = worldOf(true), hours: number[] = [];
  const scene = new MoonScene({
    events, selectedIndex: 0, initialHour: 8, geometry: GEO, theme: THEMES.light,
    onHourChange: h => hours.push(h),
  });
  world.setScene(scene); world.frame(DT);
  near(scene.ground[0], skyTarget(8, THEMES.light)[0], 5, 'sky follows hourAt at the settled position');
  near(scene.ground[1], skyTarget(8, THEMES.light)[1], 5);
  near(scene.ground[2], skyTarget(8, THEMES.light)[2], 5);
  near(hours[hours.length - 1], 8, 1e-9);
  // Rotating to an intermediate rim position maps through the nonlinear layout.
  scene.beginDrag();
  scene.rot = layout.p[0] + (layout.p[3] - layout.p[0]) * 0.5;
  scene.tick(DT, world);
  const expectedHour = hourAt(layout, scene.rot);
  assert.ok(expectedHour > 8 && expectedHour < 20);
  near(hours[hours.length - 1], expectedHour, 1e-9);
  // Geometry radius changes rescale the layout (and f on overfull days) while keeping the hour.
  const overfull: TodayEvent[] = [];
  for (let i = 0; i < 30; i++) overfull.push(ev(8, `r${i}`, i % 2 ? 'b' : 'a'));
  const s3 = new MoonScene({
    events: overfull, selectedIndex: 0, initialHour: 8, geometry: GEO, theme: THEMES.light,
  });
  const changed = { ...GEO, R: GEO.R + 60 };
  s3.setGeometry(changed);
  const l3 = layDay(overfull, changed.R);
  near(s3.layout.f, l3.f, 1e-12);
  assert.ok(s3.layout.f > layDay(overfull, GEO.R).f);
  near(hourAt(s3.layout, s3.rot), 8, 1e-9);
}

console.log('moon-scene: coordinates, inertia, switching, same-time, sky and reduced-motion checks passed');
