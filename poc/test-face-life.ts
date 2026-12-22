// bun poc/test-face-life.ts — the big faces' poses stay in bounds and the colours an Agent lends stay readable.
import assert from 'node:assert/strict';
import { agentPalette } from '../src/components/agent-palette';
import { FEELINGS, lifePose, type Mood } from '../src/components/face-life';
import { LOOP_MS } from '../src/components/face-motion';
import { FACES, type FaceName } from '../src/components/faces';
import { THEMES, contrast } from '../src/theme/tokens';

const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
for (const mood of Object.keys(FEELINGS) as Mood[]) {
  const feeling = FEELINGS[mood];
  // the loop closes, for any seed
  for (const seed of [0, 0.37]) {
    const first = lifePose(0, feeling, seed), last = lifePose(1, feeling, seed);
    for (const key of Object.keys(first) as (keyof typeof first)[]) near(first[key], last[key]);
  }
  let blinks = 0, shut = false, before = lifePose(0, feeling), highest = 0;
  for (let ms = 0; ms <= LOOP_MS; ms += 8) {
    const pose = lifePose(ms / LOOP_MS, feeling);
    for (const v of Object.values(pose)) assert.ok(Number.isFinite(v));
    assert.ok(Math.abs(pose.scaleX - 1) <= 0.06 && Math.abs(pose.scaleY - 1) <= 0.06, `${mood} squash`);
    assert.ok(Math.abs(pose.eyeX) <= 1 && Math.abs(pose.eyeY) <= 1, `${mood} gaze`);
    assert.ok(pose.lift >= 0 && pose.lift <= 5 && Math.abs(pose.tilt) <= 4 && pose.open >= 0.08 && pose.open <= 1);
    // no jump a viewer would see as a cut: the body between two frames, and the eyes within a glance
    assert.ok(Math.abs(pose.lift - before.lift) < 0.7 && Math.abs(pose.tilt - before.tilt) < 0.2, `${mood} body jump at ${ms}`);
    assert.ok(Math.abs(pose.eyeX - before.eyeX) < 0.15 && Math.abs(pose.eyeY - before.eyeY) < 0.15, `${mood} eye jump at ${ms}`);
    if (!shut && pose.open < 0.2) { shut = true; blinks++; }
    if (pose.open > 0.9) shut = false;
    highest = Math.max(highest, pose.lift);
    before = pose;
  }
  assert.equal(blinks, mood === 'asleep' ? 1 : 5, `${mood} blinks`); // asleep: shut throughout
  assert.equal(highest > 4, mood === 'attention', `${mood} hops`);
}
// awake at the start of the loop, where reduced motion holds it
assert.equal(lifePose(0, FEELINGS.idle).open, 1);
assert.ok(lifePose(0, FEELINGS.asleep).open < 0.2);

for (const theme of Object.values(THEMES)) for (const face of Object.keys(FACES) as FaceName[]) {
  const { head, eyes, field, field0, bubble } = agentPalette(face, theme);
  const min = (a: string, b: string, ratio: number, what: string) =>
    assert.ok(contrast(a, b) >= ratio, `${theme.scheme} ${face} ${what}: ${contrast(a, b).toFixed(2)}`);
  min(theme.fg, field, 4.5, 'fg on field');
  min(theme.fg, bubble, 4.5, 'fg on bubble');
  min(eyes, head, 3, 'mark on the send button'); // a graphic, not text
  assert.match(field0, /^rgba\(\d+, \d+, \d+, 0\)$/);
}
console.log('face life: ok');
