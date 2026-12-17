import assert from 'node:assert/strict';
import { FACES, type FaceName } from '../src/components/faces';
import { bodyMotion, EYE_Y, eyeMatrix, LOOP_MS } from '../src/components/face-motion';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
for (const key of Object.keys(FACES) as FaceName[]) {
  // Only the heads use relative arcs; all eyes are absolute cubic paths.
  const paths = FACES[key].eyes.join('');
  assert.match(paths, /^[MCZ\d. -]+$/);
  const ys = paths.match(/-?[\d.]+/g)!.map(Number).filter((_, i) => i % 2);
  const center = (Math.min(...ys) + Math.max(...ys)) / 2;
  near(EYE_Y[key], center);
  assert.ok(center >= 20 && center <= 80);
}

const center = EYE_Y['ren-thinking'];
const sample = (t: number) => [...Object.values(bodyMotion(t, 1, 60)), ...eyeMatrix(t, 1, center)];
sample(0).forEach((v, i) => near(v, sample(1)[i]));
let closed = false, blinks = 0, peak = 0;
for (let ms = 0; ms <= LOOP_MS; ms += 5) {
  const t = ms / LOOP_MS;
  const idle = bodyMotion(t, 0, 60);
  near(idle.scaleX, 1); near(idle.scaleY, 1); near(idle.float, 0); near(idle.tilt, 0);
  eyeMatrix(t, 0, center).forEach((v, i) => near(v, [1, 0, 0, 1, 0, 0][i]));
  const { scaleX, scaleY, tilt, float } = bodyMotion(t, 1, 60);
  assert.ok(Math.abs(scaleX - 1) <= 0.059 && Math.abs(scaleY - 1) <= 0.065);
  assert.ok(Math.abs(tilt) <= 4 && Math.abs(float) <= 2 && Math.abs(bodyMotion(t, 1, 32).float) <= 1.1);
  peak = Math.max(peak, Math.abs(scaleX - 1));
  const [, , , openness, x, y] = eyeMatrix(t, 1, center);
  assert.ok(openness >= 0.099 && openness <= 1 && Math.abs(x) <= 2.4);
  assert.ok(Math.abs(center * openness + y - center) <= 1.50001);
  if (!closed && openness < 0.11) { closed = true; blinks++; }
  if (openness === 1) closed = false;
}
assert.ok(peak > 0.05);
assert.equal(blinks, 4);
assert.equal(closed, false);
console.log('bot avatar motion: ok');
