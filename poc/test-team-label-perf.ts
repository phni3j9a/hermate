// bun poc/test-team-label-perf.ts — Team label width quantization, SharedValue write thresholds
// and the stationary labelLayout 96-point scan skip (#252).
import assert from 'node:assert/strict';
import { AgentWorld, TeamScene, type Region } from '../src/features/agent-world';
import {
  LABEL_OPACITY_EPS, LABEL_POSITION_EPS, LABEL_WIDTH_EPS, LABEL_WIDTH_QUANTUM,
  nextLabelPosition, quantizeLabelWidth, type LabelPosition,
} from '../src/features/agent-world/labels';

assert.equal(LABEL_WIDTH_QUANTUM, 2);
assert.ok(LABEL_POSITION_EPS > 0 && LABEL_WIDTH_EPS > 0 && LABEL_OPACITY_EPS > 0);

// 2 dp width quantization (finite/clamped).
assert.equal(quantizeLabelWidth(0), 0);
assert.equal(quantizeLabelWidth(-10), 0);
assert.equal(quantizeLabelWidth(NaN), 0);
assert.equal(quantizeLabelWidth(Infinity), 0);
assert.equal(quantizeLabelWidth(42.9), 42);
assert.equal(quantizeLabelWidth(43), 44);
assert.equal(quantizeLabelWidth(43.1), 44);
assert.equal(quantizeLabelWidth(59.8), 60);
assert.equal(quantizeLabelWidth(250), 250);

// SharedValue writes only when x/y/width/opacity differ beyond their thresholds.
{
  const zero: LabelPosition = { x: 0, y: 0, width: 0, opacity: 0 };
  assert.equal(nextLabelPosition(zero, { x: 0.05, y: 0.05, width: 0, opacity: 0 }), null);
  assert.deepEqual(nextLabelPosition(zero, { x: 0.25, y: 0.2, width: 59.5, opacity: 1 }),
    { x: 0, y: 0.2, width: 60, opacity: 1 });

  const prev: LabelPosition = { x: 10, y: 20, width: 60, opacity: 1 };
  assert.equal(nextLabelPosition(prev, { x: 10.05, y: 19.95, width: 60, opacity: 1 }), null);
  assert.deepEqual(nextLabelPosition(prev, { x: 10.2, y: 19.7, width: 60, opacity: 1 }),
    { x: 10.2, y: 19.7, width: 60, opacity: 1 });
  // Exactly at a threshold counts as a change.
  assert.deepEqual(nextLabelPosition(prev, { x: 10.5, y: 20, width: 60, opacity: 1 }), { x: 10.5, y: 20, width: 60, opacity: 1 });
  assert.deepEqual(nextLabelPosition(prev, { x: 10, y: 19.5, width: 60, opacity: 1 }), { x: 10, y: 20 - 0.5, width: 60, opacity: 1 });
  // Quantizing the width must not shift the centre relative to the outline.
  assert.equal(nextLabelPosition(prev, { x: 9.55, y: 20, width: 60.9, opacity: 1 }), null);
  assert.deepEqual(nextLabelPosition(prev, { x: 10, y: 20, width: 61.5, opacity: 1 }), { x: 9.75, y: 20, width: 62, opacity: 1 });
  assert.deepEqual(nextLabelPosition(prev, { x: 10, y: 20, width: 60, opacity: 0 }), { x: 10, y: 20, width: 60, opacity: 0 });
}

// Stationary reduced-motion frames reuse the exact LabelLayout object (no 96-point spanAt scan).
{
  const W = 390, H = 780, region: Region = { x0: 7, y0: 150, x1: 383, y1: 672 };
  const world = new AgentWorld({ width: W, height: H, reducedMotion: true });
  const scene = new TeamScene({ region });
  const luna = world.addMate({
    id: 'luna', name: 'ルナ', role: '月面図書館の案内役', color: '#7ABADC', face: 'sora',
    state: 'idle', line: '観測会を予定表に登録してよいですか？', outline: Array(48).fill(1),
  });
  const tomo = world.addMate({
    id: 'tomo', name: 'トモ', role: '観測記録', color: '#E5C98B', face: 'tomo',
    state: 'work', line: '彗星の尾を計測中', outline: Array(48).fill(1),
  });
  world.setScene(scene);
  world.frame(1 / 60);
  const lunaFirst = scene.labelFor(luna);
  const tomoFirst = scene.labelFor(tomo);
  assert.ok(lunaFirst && tomoFirst);
  for (let f = 0; f < 8; f++) world.frame(1 / 60);
  assert.equal(scene.labelFor(luna), lunaFirst, 'stationary luna layout is reused');
  assert.equal(scene.labelFor(tomo), tomoFirst, 'stationary tomo layout is reused');

  // A roster/state change recomputes immediately.
  luna.state = 'wait';
  luna.line = '短い行';
  world.frame(1 / 60);
  const lunaWait = scene.labelFor(luna);
  assert.notEqual(lunaWait, lunaFirst);
  assert.equal(lunaWait?.showReply, true);
  assert.equal(lunaWait?.line, '短い行');

  // Even sub-pixel geometry changes must recheck contour intersections. Only the SV write is gated.
  luna.x += 0.05;
  world.frame(1 / 60);
  assert.notEqual(scene.labelFor(luna), lunaWait, 'sub-pixel motion rechecks the outline');
  luna.x += 30;
  world.frame(1 / 60);
  const lunaMoved = scene.labelFor(luna);
  assert.notEqual(lunaMoved, lunaWait);
  assert.ok(Math.abs((lunaMoved?.x ?? 0) - (lunaWait?.x ?? 0)) > 1);

  // Ask mode switches the preview line to the role and recomputes.
  scene.asking = true;
  scene.picked = tomo;
  world.frame(1 / 60);
  const askingLayout = scene.labelFor(luna);
  assert.notEqual(askingLayout, lunaMoved);
  assert.equal(askingLayout?.line, luna.role);
  assert.equal(askingLayout?.tier, 'small');

  // Away hides the layout and returning recomputes a fresh one.
  luna.away = true;
  world.frame(1 / 60);
  assert.equal(scene.labelFor(luna), undefined);
  luna.away = false;
  world.frame(1 / 60);
  assert.ok(scene.labelFor(luna));
}

console.log('test-team-label-perf: width quantization, write thresholds and static label cache passed');
