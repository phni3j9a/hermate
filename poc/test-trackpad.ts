// bun poc/test-trackpad.ts
import assert from 'node:assert/strict';
import { createTrackpad } from '../src/features/computer/trackpad-logic';

const events: number[][] = [];
const pad = createTrackpad((...event) => events.push(event));
const p = (absoluteX: number, absoluteY: number) => ({ absoluteX, absoluteY });
const start = [p(20, 10)];
const expect = (...expected: number[][]) => assert.deepEqual(events.splice(0), expected);
const up = [0, 0, 0], left = [0, 0, 1];

pad.down(start);
pad.move([p(19, 12)]);
pad.end();
pad.end(true);
pad.click(4);
expect(left, up, [0, 0, 4], up);

pad.down(start);
pad.move([p(23, 10)]);
pad.move([p(24.25, 10)]);
pad.move([p(23.75, 12)]);
assert.equal(pad.hold(), false);
pad.end();
expect([0.25, 0, 0], [-0.5, 2, 0]);

pad.down(start);
pad.move([p(20, 6)]);
pad.move([p(20, 5.5)]);
pad.end();
expect([0, -0.5, 0]);

pad.down(start);
pad.move([p(26, 2)]);
pad.end();
const [[dx, dy, mask]] = events.splice(0);
assert.ok(Math.abs(dx - 3.6) < 1e-8 && Math.abs(dy + 4.8) < 1e-8);
assert.equal(mask, 0);

pad.down(start);
assert.equal(pad.hold(), true);
pad.move([p(80, 13)]);
pad.click(4);
pad.end(true);
pad.end();
expect(left, [60, 3, 1], up);

pad.down(start);
pad.down([p(20, 10), p(40, 50)]);
assert.equal(pad.hold(), false);
pad.move([p(20, 0), p(42, 40)]);
expect();
pad.move([p(20, -19), p(42, 19)]);
pad.move([p(20, 35), p(42, 73)]);
pad.end();
pad.move(start);
pad.end();
expect([0, 0, 16], up, [0, 0, 8], up, [0, 0, 8], up);

pad.down(start);
pad.end(true);
assert.equal(pad.hold(), false);
pad.down(start);
pad.hold();
pad.down([p(20, 10), p(40, 50)]);
pad.end();
expect(left, up);
console.log('trackpad: ok');
