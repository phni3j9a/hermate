// bun poc/test-gaze-probe.ts — streaming reply measureInWindow throttling (#252):
// probe on height/line-count changes or at a fixed interval, otherwise reuse the bottom.
import assert from 'node:assert/strict';
import {
  GAZE_HEIGHT_EPS, GAZE_PROBE_INTERVAL_MS, emptyGazeProbe, gazeLineCount, gazeProbeNeeded,
  type GazeProbe,
} from '../src/features/chat/logic/stream-gaze';
import { replyGazePoint } from '../src/features/chat/logic/chat-motion';

assert.ok(GAZE_PROBE_INTERVAL_MS > 0 && Number.isFinite(GAZE_PROBE_INTERVAL_MS));
assert.ok(GAZE_HEIGHT_EPS > 0);
assert.equal(gazeLineCount(''), 0);
assert.equal(gazeLineCount('一行'), 1);
assert.equal(gazeLineCount('一行\n二行\n三行'), 3);
assert.equal(gazeLineCount('a\n'), 2);

const empty = emptyGazeProbe();
assert.equal(gazeProbeNeeded(empty, { height: 24, lines: 1, now: 0 }), true, 'first probe');

const measured: GazeProbe = { measured: true, height: 55, lines: 2, at: 1000, bottom: 480 };
// Same height/lines, under the interval: reuse the cached bottom.
assert.equal(gazeProbeNeeded(measured, { height: 55, lines: 2, now: 1100 }), false);
assert.equal(gazeProbeNeeded(measured, { height: 55.2, lines: 2, now: 1250 }), false);
// Height change probes immediately.
assert.equal(gazeProbeNeeded(measured, { height: 55 + GAZE_HEIGHT_EPS, lines: 2, now: 1001 }), true);
assert.equal(gazeProbeNeeded(measured, { height: 70, lines: 2, now: 1001 }), true);
// Line-count change probes immediately even with the same measured height.
assert.equal(gazeProbeNeeded(measured, { height: 55, lines: 3, now: 1001 }), true);
// Fixed interval elapsed probes even when metrics are unchanged.
assert.equal(gazeProbeNeeded(measured, { height: 55, lines: 2, now: 1000 + GAZE_PROBE_INTERVAL_MS - 1 }), false);
assert.equal(gazeProbeNeeded(measured, { height: 55, lines: 2, now: 1000 + GAZE_PROBE_INTERVAL_MS }), true);
// An unmeasured/NaN bottom always probes; non-finite height probes.
assert.equal(gazeProbeNeeded({ ...measured, bottom: NaN }, { height: 55, lines: 2, now: 1001 }), true);
assert.equal(gazeProbeNeeded({ ...measured, measured: false }, { height: 55, lines: 2, now: 1001 }), true);
assert.equal(gazeProbeNeeded(measured, { height: NaN, lines: 2, now: 1001 }), true);

// Reusing the last bottom still moves the gaze x with the text length without remeasuring.
const a = replyGazePoint(10, measured.bottom, 390);
const b = replyGazePoint(20, measured.bottom, 390);
assert.equal(a.y, measured.bottom);
assert.equal(b.y, measured.bottom);
assert.notEqual(a.x, b.x);

console.log('test-gaze-probe: height/line/interval gaze probing and cached bottom reuse passed');
