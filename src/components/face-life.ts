// How a big face lives: it breathes, glances about, blinks, and shows what its Agent is doing. A pose is a pure
// function of the loop's time, so it runs on the UI thread and can be checked with bun (poc/test-face-life.ts).
// (face-motion.ts stays the small avatars' working motion.)
import { LOOP_MS } from './face-motion';

/** idle: awake · thinking: working on something · attention: waits for the person · asleep: no connection. */
export type Mood = 'idle' | 'thinking' | 'attention' | 'asleep';
/** How much of each mood shows, 0–1. They are eased separately, so a face never snaps from one to another. */
export interface Feeling { think: number; alert: number; sleep: number }

export const FEELINGS: Record<Mood, Feeling> = {
  idle: { think: 0, alert: 0, sleep: 0 },
  thinking: { think: 1, alert: 0, sleep: 0 },
  attention: { think: 0, alert: 1, sleep: 0 },
  asleep: { think: 0, alert: 0, sleep: 1 },
};

/** The furthest the eyes travel from the middle of the face, in hundredths of its size. */
export const EYE_TRAVEL = 5;
/** From the eyes down to the edge a face stands behind, in hundredths of its size: every face peeks by the same amount. */
export const PEEK = 17;

// Eyes hold still, then jump: [from ms, x, y], each −1…1. The last rests where the first does, so the loop closes.
const GLANCES = [
  [0, 0, 0], [1900, 0.6, -0.15], [3300, 0, 0], [5400, -0.65, 0.1], [6300, -0.4, -0.35], [7700, 0, 0], [9900, 0.35, 0.3], [10900, 0, 0],
];
const JUMP_MS = 130;
const BLINKS = [1500, 4700, 4960, 8300, 11300];
const BLINK_MS = 85;

export interface Pose {
  scaleX: number; scaleY: number;
  /** Upwards, in hundredths of the size. */
  lift: number;
  tilt: number;
  /** Where the eyes look, −1…1. */
  eyeX: number; eyeY: number;
  /** 1 open, 0.13 shut (a line). */
  open: number;
  /** Eyes a little larger while it waits for the person. */
  wide: number;
}

/** The pose at `t` (0–1 through the 12 s loop). `seed` (0–1) shifts the loop so faces side by side do not move as one. */
export function lifePose(t: number, { think, alert, sleep }: Feeling, seed = 0): Pose {
  'worklet';
  const u = (((t + seed) % 1) + 1) % 1;
  const p = u * 2 * Math.PI, ms = u * LOOP_MS;
  const awake = 1 - sleep;

  let i = GLANCES.length - 1;
  while (i > 0 && ms < GLANCES[i][0]) i--;
  const to = GLANCES[i], from = GLANCES[i > 0 ? i - 1 : GLANCES.length - 1];
  const k = Math.min(1, (ms - to[0]) / JUMP_MS), ease = k * k * (3 - 2 * k);
  const glance = awake * (1 - think) * (1 - 0.6 * alert);
  // thinking: the eyes wander up and from side to side; asleep: they sink
  const eyeX = glance * (from[1] + (to[1] - from[1]) * ease) + think * awake * 0.75 * Math.sin(3 * p);
  const eyeY = glance * (from[2] + (to[2] - from[2]) * ease) - think * awake * (0.5 + 0.2 * Math.sin(4 * p)) + sleep * 0.7;

  let near = 1e9;
  for (const at of BLINKS) near = Math.min(near, Math.abs(ms - at));
  const blink = near < BLINK_MS ? 0.46 * (1 + Math.cos((Math.PI * near) / BLINK_MS)) : 0;
  const open = Math.max(0.13, awake * (1 - blink));

  // waiting: two small hops every four seconds, stretched on the way up and squashed on landing
  const beat = (u * 3) % 1;
  const hop = beat < 0.13 ? Math.sin((Math.PI * beat) / 0.13) : beat < 0.22 ? 0.45 * Math.sin((Math.PI * (beat - 0.13)) / 0.09) : 0;
  const land = beat > 0.22 && beat < 0.36 ? Math.sin((Math.PI * (beat - 0.22)) / 0.14) : 0;

  const breath = awake * 0.01 * Math.sin(3 * p) + sleep * 0.02 * Math.sin(2 * p);
  const work = think * (0.022 * Math.sin(9 * p) + 0.008 * Math.sin(14 * p + 1));
  const bounce = alert * (0.035 * hop - 0.03 * land);
  return {
    scaleX: 1 - 0.6 * breath + work - 0.7 * bounce,
    scaleY: 1 + breath - work + bounce,
    lift: alert * 5 * hop,
    tilt: awake * 1.1 * Math.sin(2 * p) + think * 2.2 * Math.sin(5 * p),
    eyeX, eyeY, open,
    wide: 1 + 0.08 * alert * awake,
  };
}
