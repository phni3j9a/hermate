// bun poc/test-kanban-motion.ts — pure Kanban motion logic for Issue #247:
// the running card's 1.3 s current-bead pulse (static under reduced motion),
// successful drag-drop shrink/fall/fade timing (immediate under reduced motion)
// and the shared haptic kind used at lift / column boundary / drop.
import assert from 'node:assert/strict';
import {
  KANBAN_DRAG_BUZZ, KANBAN_DROP_DURATION_MS, KANBAN_DROP_SCALE, KANBAN_DROP_TRANSLATE_Y,
  KANBAN_PULSE_CURRENT_FILL, KANBAN_PULSE_MIN_OPACITY, KANBAN_PULSE_PERIOD_MS, KANBAN_PULSE_STEP_MS,
  kanbanDropMotion, kanbanProgressBeadLayout, kanbanPulseMotion,
} from '../src/features/kanban/kanban-motion-logic';

// ---------------------------------------------------------------- progress-bead layout

assert.deepEqual(kanbanProgressBeadLayout(null, true), { count: 0, filled: 0, current: -1 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 0, total: 0 }, true), { count: 0, filled: 0, current: -1 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 2, total: Number.NaN }, true), { count: 0, filled: 0, current: -1 });

// Only a running task has a current bead; idle / completed cards keep plain filled beads.
assert.deepEqual(kanbanProgressBeadLayout({ done: 0, total: 4 }, true), { count: 4, filled: 0, current: 0 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 0, total: 4 }, false), { count: 4, filled: 0, current: -1 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 2, total: 4 }, true), { count: 4, filled: 2, current: 2 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 2, total: 4 }, false), { count: 4, filled: 2, current: -1 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 3, total: 4 }, true), { count: 4, filled: 3, current: 3 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 4, total: 4 }, true), { count: 4, filled: 4, current: -1 },
  'a completed running task has no current bead');

// More than 12 children keeps the last bead empty until every child is done.
assert.deepEqual(kanbanProgressBeadLayout({ done: 0, total: 20 }, true), { count: 12, filled: 0, current: 0 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 10, total: 20 }, true), { count: 12, filled: 6, current: 6 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 19, total: 20 }, true), { count: 12, filled: 11, current: 11 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 20, total: 20 }, true), { count: 12, filled: 12, current: -1 });

// Out-of-range / malformed values degrade safely.
assert.deepEqual(kanbanProgressBeadLayout({ done: -3, total: 5 }, true), { count: 5, filled: 0, current: 0 });
assert.deepEqual(kanbanProgressBeadLayout({ done: 99, total: 5 }, true), { count: 5, filled: 5, current: -1 });
assert.deepEqual(kanbanProgressBeadLayout({ done: Number.NaN, total: 5 }, true), { count: 5, filled: 0, current: 0 });

// ---------------------------------------------------------------- bead pulse timing

assert.equal(KANBAN_PULSE_PERIOD_MS, 1300);
assert.equal(KANBAN_PULSE_STEP_MS * 2, KANBAN_PULSE_PERIOD_MS, 'one full cycle is two 650 ms legs');
assert.equal(KANBAN_PULSE_MIN_OPACITY, 0.55);
assert.equal(KANBAN_PULSE_CURRENT_FILL, 0.5);
assert.deepEqual(kanbanPulseMotion(false), {
  stepMs: 650, minOpacity: 0.55, fill: 0.5, repeat: -1, reverse: true,
});
assert.deepEqual(kanbanPulseMotion(true), {
  stepMs: 0, minOpacity: 1, fill: 0.5, repeat: 0, reverse: false,
}, 'reduced motion keeps the current bead static at full opacity');

// ---------------------------------------------------------------- successful drop motion

assert.equal(KANBAN_DROP_DURATION_MS, 240);
assert.equal(KANBAN_DROP_SCALE, 0.3);
assert.equal(KANBAN_DROP_TRANSLATE_Y, 60);
assert.deepEqual(kanbanDropMotion(false), {
  durationMs: 240, scale: 0.3, translateY: 60, opacity: 0,
});
assert.deepEqual(kanbanDropMotion(true), {
  durationMs: 0, scale: 0.3, translateY: 60, opacity: 0,
}, 'reduced motion removes the drop animation duration');

// ---------------------------------------------------------------- shared drag haptics

assert.equal(KANBAN_DRAG_BUZZ.lift, 'light');
assert.equal(KANBAN_DRAG_BUZZ.boundary, 'selection');
assert.equal(KANBAN_DRAG_BUZZ.drop, 'double');
assert.deepEqual(Object.keys(KANBAN_DRAG_BUZZ).sort(), ['boundary', 'drop', 'lift']);

console.log('OK: kanban motion pulse / drop / haptic logic');
