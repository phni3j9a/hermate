// bun poc/test-shared-picture.ts — exercise the actual hook with a stalled UI runtime.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const drops: number[] = [];
const picture = (id: number) => ({ id, dispose() { drops.push(id); } });
const frames: (() => void)[] = [];
const runUIFrame = () => frames.splice(0).forEach(fn => fn());
let mount: () => () => void;
mock.module('react', () => ({
  useState: (init: () => unknown) => [init()], useEffect: (effect: typeof mount) => { mount = effect; },
}));
mock.module('@shopify/react-native-skia', () => ({
  Skia: { PictureRecorder: () => ({ beginRecording() {}, finishRecordingAsPicture: () => picture(0) }) },
}));
mock.module('react-native-reanimated', () => ({
  useSharedValue: (value: unknown) => ({ value, set(next: unknown) { this.value = next; } }),
}));
mock.module('react-native-worklets', () => ({
  scheduleOnUI: (fn: Function, done: Function) => fn(done), scheduleOnRN: (fn: Function) => fn(),
}));
globalThis.requestAnimationFrame = fn => frames.push(fn);
const { useSharedPicture } = await import('../src/components/useSharedPicture');
const { pictureSV, publish } = useSharedPicture();
let unmount = mount!();
assert.equal(pictureSV.value.id, 0);
publish(picture(1));
runUIFrame();
assert.deepEqual(drops, [], 'not after the first UI frame');
runUIFrame();
assert.deepEqual(drops, [0]);
unmount(); // Strict Mode replays effects without discarding state.
unmount = mount!();
runUIFrame(); runUIFrame();
assert.deepEqual(drops, [0]);
const picked: number[] = [];
for (let i = 2; i <= 100; i++) publish(picture(i), () => picked.push(i));
assert.equal(picked.at(-1), pictureSV.value.id, 'hit map stays on the published picture during a UI stall');
assert.ok(!picked.includes(100));
assert.ok(drops.length > 90, 'bounded unpublished backlog');
assert.ok(!drops.includes(1) && !drops.includes(pictureSV.value.id), 'UI may still hold a submitted frame');
runUIFrame(); runUIFrame();
assert.equal(pictureSV.value.id, 100, 'present the final frame even without another publish');
assert.equal(picked.at(-1), 100);
assert.ok(!picked.includes(99), 'a superseded picture never publishes its hit map');
publish(picture(101));
for (let i = 0; i < 6; i++) runUIFrame();
assert.equal(pictureSV.value.id, 101, 'a delayed write never reverts a newer frame');
assert.deepEqual(drops.sort((a, b) => a - b), Array.from({ length: 101 }, (_, i) => i));
publish({}); // Android objects may omit dispose().
unmount();
runUIFrame();
assert.ok(!drops.includes(101));
runUIFrame();
assert.equal(drops.at(-1), 101);
assert.equal(frames.length, 0);
console.log('Shared picture: two UI frames, bounded queue, final presentation, cleanup and Strict Mode passed');
