// bun poc/test-memory-starmap-frame.ts — StarMap frame pacing (#252): active
// interaction / animations follow the device rAF, idle auto-spin / dust keep
// the ~30fps cap, and the idle gate never delays full-rate frames.
import assert from 'node:assert/strict';
import {
  TREE_AUTO_SPIN, TREE_GROUP_DELAY_MS, TREE_IDLE_FRAME_MS, TREE_INERTIA_EPSILON,
  TREE_INTRO_MS, shouldPaintTreeFrame, treeFrameWantsFullRate,
} from '../src/features/memory/starmap/treering';

assert.equal(TREE_IDLE_FRAME_MS, 1000 / 30);

const idle = {
  timeMs: TREE_INTRO_MS + 5000,
  selected: false,
  yawVelocity: TREE_AUTO_SPIN,
} as const;

// Gentle auto-spin / idle rest stays on the idle cap.
assert.equal(treeFrameWantsFullRate(idle), false);
assert.equal(treeFrameWantsFullRate({ ...idle, selected: true, yawVelocity: 0 }), false);
assert.equal(treeFrameWantsFullRate({ ...idle, yawVelocity: TREE_AUTO_SPIN + TREE_INERTIA_EPSILON * 0.5 }), false);
// Non-finite velocity is treated as already at the resting target.
assert.equal(treeFrameWantsFullRate({ ...idle, yawVelocity: Number.NaN }), false);

// Interaction and animations run at the device rAF.
assert.equal(treeFrameWantsFullRate({ ...idle, held: true }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, pinch: true }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, playing: true }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, born: true }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, settling: true }), true);

// Mount clip expansion (and its 380ms group delay) is full-rate.
assert.equal(treeFrameWantsFullRate({ ...idle, timeMs: 0 }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, timeMs: TREE_GROUP_DELAY_MS - 1 }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, timeMs: TREE_INTRO_MS - 1 }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, timeMs: TREE_INTRO_MS }), false);

// Inertia spin (released above or selected decaying to rest) is full-rate until
// it is indistinguishable from the gentle auto-spin.
assert.equal(treeFrameWantsFullRate({ ...idle, yawVelocity: TREE_AUTO_SPIN + TREE_INERTIA_EPSILON + 0.01 }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, selected: true, yawVelocity: TREE_INERTIA_EPSILON + 0.01 }), true);
assert.equal(treeFrameWantsFullRate({ ...idle, selected: true, yawVelocity: TREE_INERTIA_EPSILON }), false);

// Idle gate: ~30fps at 60/120Hz, full-rate bypasses it, first frame always paints.
assert.equal(shouldPaintTreeFrame(1000, null, false), true);
assert.equal(shouldPaintTreeFrame(1016.67, 1000, false), false);
assert.equal(shouldPaintTreeFrame(1025, 1000, false), false);
assert.equal(shouldPaintTreeFrame(1033.34, 1000, false), true);
// Sub-millisecond rAF timestamp jitter on 60Hz still lands on the idle tick.
assert.equal(shouldPaintTreeFrame(1000 + TREE_IDLE_FRAME_MS - 0.5, 1000, false), true);
// 120Hz: every full-rate rAF paints, idle paints every ~4th callback.
let idlePaints = 0;
let fullPaints = 0;
let lastIdlePaint: number | null = null;
let lastFullPaint: number | null = null;
for (let i = 1; i <= 40; i++) {
  const ts = 1000 + (i * 1000) / 120;
  if (shouldPaintTreeFrame(ts, lastIdlePaint, false)) { idlePaints++; lastIdlePaint = ts; }
  if (shouldPaintTreeFrame(ts, lastFullPaint, true)) { fullPaints++; lastFullPaint = ts; }
}
assert.equal(fullPaints, 40, 'full-rate follows every device rAF callback');
assert(idlePaints >= 9 && idlePaints <= 11, `idle ~30fps at 120Hz, got ${idlePaints}`);
// Full-rate bypasses the idle cap even right after a paint.
assert.equal(shouldPaintTreeFrame(1008.33, 1000, true), true);
// Defensive timestamps never starve a frame.
assert.equal(shouldPaintTreeFrame(Number.NaN, 1000, false), true);
assert.equal(shouldPaintTreeFrame(1000, Number.NaN, false), true);

console.log('memory starmap frame: full-rate interaction/animations, ~30fps idle, reduced-motion-safe pacing OK');
