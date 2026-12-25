// bun poc/test-team-feed.ts — pure Ask feed flight (#247): trajectory, eligibility, coordinates,
// one-shot send gate and TeamScene gaze integration.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { AgentWorld, TeamScene, type Region } from '../src/features/agent-world';
import {
  FEED_ARC_LIFT, FEED_DURATION_MS, FEED_END_ROTATION, FEED_END_SCALE, FEED_IMPACT_BOING, FEED_IMPACT_SMILE,
  FEED_MID_ROTATION, FEED_TEXT_MAX, canFeed, createFeedGate, feedFrame, feedText, isFinitePoint,
  pointInView,
} from '../src/features/agent-world/team-feed';

const near = (a: number, b: number, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≈ ${b}`);

// Mock constants stay aligned with design/mock/js/home.js feed().
assert.equal(FEED_DURATION_MS, 620);
assert.equal(FEED_IMPACT_BOING, 420);
assert.equal(FEED_IMPACT_SMILE, 1.2);
assert.equal(FEED_ARC_LIFT, 40);
assert.equal(FEED_END_SCALE, 0.08);
assert.equal(FEED_TEXT_MAX, 22);

// Pill text truncation matches the mock (22 chars kept, longer → 21 + ellipsis).
assert.equal(feedText('短い依頼'), '短い依頼');
assert.equal(feedText('あ'.repeat(22)), 'あ'.repeat(22));
assert.equal(feedText('あ'.repeat(23)), `${'あ'.repeat(21)}…`);
assert.equal(feedText('a'.repeat(21) + 'bc'), 'a'.repeat(21) + '…');

// Eligibility: reduced motion, list view, missing/away target or missing origin → immediate.
assert.equal(canFeed({ reducedMotion: false, listing: false, targetVisible: true, origin: { x: 10, y: 20 } }), true);
assert.equal(canFeed({ reducedMotion: true, listing: false, targetVisible: true, origin: { x: 10, y: 20 } }), false);
assert.equal(canFeed({ reducedMotion: false, listing: true, targetVisible: true, origin: { x: 10, y: 20 } }), false);
assert.equal(canFeed({ reducedMotion: false, listing: false, targetVisible: false, origin: { x: 10, y: 20 } }), false);
assert.equal(canFeed({ reducedMotion: false, listing: false, targetVisible: true, origin: null }), false);
assert.equal(canFeed({ reducedMotion: false, listing: false, targetVisible: true, origin: { x: NaN, y: 20 } }), false);
assert.equal(isFinitePoint({ x: 0, y: -1 }), true);
assert.equal(isFinitePoint({ x: Infinity, y: 0 }), false);
assert.equal(isFinitePoint(null), false);

// Coordinate conversion between window and view-local spaces (keyboard / AskResults shifts).
const rootOrigin = { x: 0, y: 24 };
const bodyOrigin = { x: 12, y: 100 };
const inputWindow = { x: 200, y: 700 };
assert.deepEqual(pointInView(inputWindow, rootOrigin), { x: 200, y: 676 });
const mouthLocal = { x: 100, y: 200 };
const mouthRoot = { x: mouthLocal.x + bodyOrigin.x - rootOrigin.x, y: mouthLocal.y + bodyOrigin.y - rootOrigin.y };
assert.deepEqual(mouthRoot, { x: 112, y: 276 });

// Trajectory: start → arced midpoint 40dp above the higher endpoint → shrunk/rotated landing.
{
  const from = { x: 100, y: 600 };
  const to = { x: 300, y: 200 };
  const at0 = feedFrame(0, from, to);
  assert.deepEqual(at0, { x: 100, y: 600, scale: 1, rotation: 0 });
  const atHalf = feedFrame(0.5, from, to);
  near(atHalf.x, 200, 1e-6, 'mid x');
  near(atHalf.y, Math.min(from.y, to.y) - FEED_ARC_LIFT, 1e-6, 'mid arc');
  near(atHalf.scale, 1);
  near(atHalf.rotation, FEED_MID_ROTATION);
  const at1 = feedFrame(1, from, to);
  near(at1.x, to.x, 1e-6, 'end x');
  near(at1.y, to.y, 1e-6, 'end y');
  near(at1.scale, FEED_END_SCALE);
  near(at1.rotation, FEED_END_ROTATION);

  // Quarter points travel above the straight line and shrink only after the midpoint.
  const q1 = feedFrame(0.25, from, to);
  assert.ok(q1.x > from.x && q1.x < 200);
  assert.ok(q1.y < 600 && q1.y > atHalf.y);
  assert.ok(q1.y < from.y + (to.y - from.y) * 0.25, 'quarter point arced above straight line');
  near(q1.scale, 1);
  assert.ok(q1.rotation < 0 && q1.rotation > FEED_MID_ROTATION);
  const q3 = feedFrame(0.75, from, to);
  assert.ok(q3.x > 200 && q3.x < to.x);
  assert.ok(q3.scale < 1 && q3.scale > FEED_END_SCALE);
  assert.ok(q3.rotation > FEED_MID_ROTATION && q3.rotation < FEED_END_ROTATION);

  // Clamped outside 0..1 and identical when the two endpoints share a height.
  assert.deepEqual(feedFrame(-1, from, to), at0);
  assert.deepEqual(feedFrame(2, from, to), at1);
  const flat = feedFrame(0.5, { x: 0, y: 300 }, { x: 200, y: 300 });
  near(flat.y, 260, 1e-6, 'flat arc rises 40');
  near(flat.x, 100, 1e-6);
}

// One-shot gate: animation end + cleanup race sends once; abort drops without sending.
{
  let sends = 0;
  const gate = createFeedGate(() => { sends += 1; });
  assert.equal(gate.settled, false);
  assert.equal(gate.complete(), true);
  assert.equal(gate.settled, true);
  assert.equal(gate.complete(), false);
  assert.equal(gate.abort(), false);
  assert.equal(sends, 1, 'double completion sends once');
}
{
  let sends = 0;
  const gate = createFeedGate(() => { sends += 1; });
  assert.equal(gate.abort(), true);
  assert.equal(gate.complete(), false);
  assert.equal(gate.abort(), false);
  assert.equal(sends, 0, 'aborted flight never sends');
}
{
  let sends = 0;
  const gate = createFeedGate(() => { sends += 1; });
  // Cleanup (finish) before animation end completes the same send once.
  gate.complete();
  gate.complete();
  assert.equal(sends, 1);
}

// TeamScene: the feeding Mate watches the flying pill instead of the Ask dock; clearing resumes.
{
  const W = 390, H = 780, region: Region = { x0: 7, y0: 150, x1: 383, y1: 672 };
  const world = new AgentWorld({ width: W, height: H, reducedMotion: true });
  const scene = new TeamScene({ region });
  const mate = world.addMate({ id: 'luna', name: 'ルナ', face: 'sora', color: '#7ABADC', state: 'idle', outline: Array(48).fill(1) });
  world.setScene(scene);
  world.frame(1 / 60);
  scene.asking = true;
  scene.picked = mate;
  const look = { current: { id: 'luna', x: 120, y: 260 } };
  scene.feedLook = look;
  world.frame(1 / 60);
  assert.deepEqual(mate.look, { x: 120, y: 260 });
  assert.equal(scene.labelFor(mate)?.opacity, 0);
  // Another Mate keeps the normal Ask gaze at the dock.
  const other = world.addMate({ id: 'tomo', name: 'トモ', face: 'tomo', color: '#E5C98B', state: 'idle', outline: Array(48).fill(1) });
  world.frame(1 / 60);
  assert.deepEqual(other.look, { x: W * 0.4, y: H - 40 });
  assert.deepEqual(mate.look, { x: 120, y: 260 });
  look.current = null;
  world.frame(1 / 60);
  assert.deepEqual(mate.look, { x: W * 0.4, y: H - 40 });
}

// A suspended rAF must not be the only path to send. Drive the actual hook against a paused frame clock.
let onState: (state: string) => void, cleanup: () => void;
let queuedFrame: () => void, removed = false, sends = 0;
const noop = () => {};
mock.module('react', () => ({
  default: {}, useCallback: (f: Function) => f, useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [initial, noop], useEffect: (f: () => () => void) => { cleanup = f(); },
}));
mock.module('react-native', () => ({
  StyleSheet: {}, View: noop, Text: noop,
  AppState: { currentState: 'active', addEventListener: (_: string, fn: typeof onState) => {
    onState = fn;
    return { remove: () => { removed = true; } };
  } },
}));
mock.module('react-native-reanimated', () => ({
  default: {}, useSharedValue: (value: unknown) => ({ value }), useAnimatedStyle: noop,
}));
mock.module('../src/components/motion', () => ({ buzz: noop }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), fontStyle: noop }));
globalThis.requestAnimationFrame = (fn: () => void) => { queuedFrame = fn; return 1; };
globalThis.cancelAnimationFrame = noop;
const { useTeamFeed } = await import('../src/features/agent-world/use-team-feed');
const world = new AgentWorld();
const mate = world.addMate({ id: 'agent', name: 'Agent', color: '#7ABADC', state: 'idle' });
const feed = useTeamFeed(world, noop);
const start = () => feed.start('agent', '本文', inputWindow, false, () => sends++);
assert.equal(start(), true);
assert.deepEqual(feed.lookRef.current, { id: 'agent', ...inputWindow }, 'the dock and the mouth use window coordinates');
assert.equal(mate.mouth.t, 1);
onState!('inactive');
onState!('background');
queuedFrame!();
assert.equal(mate.mouth.t, 0);
assert.equal(sends, 1);
assert.equal(start(), true);
assert.deepEqual(feed.lookRef.current, { id: 'agent', ...inputWindow }, 'the dock and the mouth use window coordinates');
cleanup!();
queuedFrame!();
assert.equal(removed, true);
assert.equal(sends, 1, 'unmount must not send under a different owner');
assert.equal(mate.mouth.t, 0);

console.log('test-team-feed: trajectory, gaze, one-shot handoff, app suspension and cleanup passed');
