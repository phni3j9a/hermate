// bun poc/test-look-birth.ts — pure birth-flight geometry and tap hit area (#247).
import assert from 'node:assert/strict';
import { shapeFromStroke } from '../src/components/face-shapes';
import {
  lookBirthPath, lookBirthPose, lookCenterFaceHit,
} from '../src/features/bots/look-birth';
import { lookStageMetrics } from '../src/features/bots/look-logic';

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

// ---- actual stroke bounding box (not the guide or canvas) ----
// A circle stroke: bbox centre, 100dp radius, R matches both bbox half-size and shapeFromStroke().
const circlePts = Array.from({ length: 48 }, (_, i) => {
  const a = (i / 48) * Math.PI * 2;
  return [200 + Math.cos(a) * 100, 150 + Math.sin(a) * 100] as const;
});
const circle = shapeFromStroke(circlePts);
const stage = { x: 12, y: 120, width: 360, height: 400 };
const origin = lookBirthPath(circle, stage, 82).from;
close(origin.x, 188);
close(origin.y, 30);
close(origin.radius, 100);
const metrics = lookStageMetrics(stage.width, stage.height);
const path = lookBirthPath({ cx: 80, cy: 600, R: 90 }, stage, metrics.radius * 0.8);
assert.deepEqual(path, {
  from: { x: 68, y: 480, radius: 90 },
  to: { x: 180, y: 200, radius: 82.08 },
});

// Progress 0 = stroke bbox, 1 = centre carousel face; the spring is allowed to overshoot past 1.
assert.deepEqual(lookBirthPose(path, 0), path.from);
assert.deepEqual(lookBirthPose(path, 1), path.to);
const half = lookBirthPose(path, 0.5);
close(half.x, 124);
close(half.y, 340);
close(half.radius, 86.04);
const overshoot = lookBirthPose(path, 1.04);
assert.ok(overshoot.x > path.to.x && overshoot.radius < path.to.radius);
// Reduced motion / stopped flight settles immediately at the destination.
assert.deepEqual(lookBirthPose(path, NaN), path.to);
assert.deepEqual(lookBirthPose(path, Infinity), path.to);

// A trailing trajectory stays monotonic between the bbox and the centred face.
let previous = lookBirthPose(path, 0);
for (const t of [0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
  const next = lookBirthPose(path, t);
  assert.ok(next.x >= previous.x && next.y <= previous.y && next.radius <= previous.radius);
  previous = next;
}

// ---- centre-face tap hit area ----
assert.equal(lookCenterFaceHit(180, 200, 360, 400, 100), true);
assert.equal(lookCenterFaceHit(279, 200, 360, 400, 100), true); // on the outline
assert.equal(lookCenterFaceHit(281, 200, 360, 400, 100), false);
assert.equal(lookCenterFaceHit(180 + 70, 200, 360, 400, 100, 0.5), false); // broad shrinks tall shapes
assert.equal(lookCenterFaceHit(180 + 60, 200, 360, 400, 100, 0.5), false);
assert.equal(lookCenterFaceHit(180 + 50, 200, 360, 400, 100, 0.5), true);
assert.equal(lookCenterFaceHit(10, 10, 360, 400, 12), false);
assert.equal(lookCenterFaceHit(180 + 21, 200, 360, 400, 12), true); // 22dp touch floor
assert.equal(lookCenterFaceHit(180 + 23, 200, 360, 400, 12), false);
assert.equal(lookCenterFaceHit(180, 200, 0, 400, 100), false);
assert.equal(lookCenterFaceHit(NaN, 200, 360, 400, 100), false);

console.log('test-look-birth: stroke bounds, spring trajectory and centre tap passed');
