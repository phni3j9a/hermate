// bun poc/test-moon-ring-cache.ts — MoonRing's static underlay Picture cache, invalidation and unmount disposal.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { AgentWorld } from '../src/features/agent-world';
import { THEMES } from '../src/theme/tokens';

const noop = () => {};

// ---------------------------------------------------------------- Skia/RN mocks
let pathBuilderMakes = 0;
let pictureRecorders = 0;
const recordedCanvases: MockCanvas[] = [];
const pictures: MockPicture[] = [];
const paths: MockPath[] = [];
const texts: string[] = [];

class MockPath {
  disposed = 0;
  dispose() { this.disposed++; }
}
class MockPathBuilder {
  moveTo(..._args: number[]) { return this; }
  lineTo(..._args: number[]) { return this; }
  close() { return this; }
  detach() { const path = new MockPath(); paths.push(path); return path; }
}
class MockPaint {
  setAntiAlias(_v: boolean) { return this; }
  setStyle(_s: number) { return this; }
  setAlphaf(_a: number) { return this; }
  setColor(_c: Float32Array) { return this; }
  setStrokeCap(_c: number) { return this; }
  setStrokeWidth(_w: number) { return this; }
}
class MockCanvas {
  ops: any[] = [];
  clear(color: Float32Array) { this.ops.push({ op: 'clear', color: Array.from(color) }); }
  save() { this.ops.push({ op: 'save' }); }
  restore() { this.ops.push({ op: 'restore' }); }
  translate(_x: number, _y: number) { return this; }
  rotate(_deg: number) { return this; }
  clipPath(_path: MockPath) { this.ops.push({ op: 'clipPath' }); }
  drawRect(..._args: any[]) { this.ops.push({ op: 'drawRect' }); }
  drawCircle(..._args: any[]) { this.ops.push({ op: 'drawCircle' }); }
  drawLine(..._args: any[]) { this.ops.push({ op: 'drawLine' }); }
  drawArc(..._args: any[]) { this.ops.push({ op: 'drawArc' }); }
  drawPath(_path: MockPath, _paint: MockPaint) { this.ops.push({ op: 'drawPath' }); }
  drawRRect(..._args: any[]) { this.ops.push({ op: 'drawRRect' }); }
  drawPicture(picture: MockPicture) { this.ops.push({ op: 'drawPicture', picture }); }
}
class MockPicture {
  disposed = 0;
  dispose() { this.disposed++; }
}
class MockRecorder {
  beginRecording(_rect: any) {
    const canvas = new MockCanvas();
    recordedCanvases.push(canvas);
    return canvas;
  }
  finishRecordingAsPicture() {
    const picture = new MockPicture();
    pictures.push(picture);
    return picture;
  }
  // no dispose(): safeDispose guard must tolerate Skia 2.14 JSI
}

mock.module('@shopify/react-native-skia', () => ({
  ClipOp: { Intersect: 0 },
  PaintStyle: { Fill: 0, Stroke: 1 },
  StrokeCap: { Butt: 0, Round: 1, Square: 2 },
  Skia: {
    Paint: () => new MockPaint(),
    PathBuilder: { Make: () => { pathBuilderMakes++; return new MockPathBuilder(); } },
    Path: { Circle: () => { const p = new MockPath(); paths.push(p); return p; } },
    PictureRecorder: () => { pictureRecorders++; return new MockRecorder(); },
    RRectXY: () => ({}),
    XYWHRect: (x: number, y: number, width: number, height: number) => ({ x, y, width, height }),
  },
}));
mock.module('react-native', () => ({
  StyleSheet: { absoluteFill: {} },
  View: 'View',
  useWindowDimensions: () => ({ width: 390, height: 780 }),
}));
mock.module('react-native-gesture-handler', () => ({
  GestureDetector: 'GestureDetector',
  usePanGesture: () => ({}),
  useTapGesture: () => ({}),
  useCompetingGestures: () => ({}),
}));
mock.module('../src/components', () => ({
  faceColors: () => ({ head: '#7ABADC' }),
  faceOf: (key: string) => key,
}));
mock.module('../src/hermes/bots/bot-meta', () => ({
  faceKeyOf: () => 'sora',
  readBotMeta: () => ({}),
}));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: THEMES.light }) }));
mock.module('../src/features/memory/starmap/skia-text', () => ({
  drawText: (_canvas: unknown, text: string) => { texts.push(text); },
}));
const world = new AgentWorld({ width: 390, height: 780, reducedMotion: true });
mock.module('../src/features/agent-world/react', () => ({
  WorldSceneLayer: 'WorldSceneLayer',
  useAgentWorld: () => ({ world, invalidate: noop }),
}));

// ---------------------------------------------------------------- tiny React hook harness
const slots: any[] = [];
const cleanups: (() => void)[] = [];
let cursor = 0;
const react = await import('react');
mock.module('react', () => ({
  ...react,
  useState(initial: any) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], (next: any) => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
  },
  useRef(initial: any) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = { current: initial };
    return slots[i];
  },
  useMemo(fn: () => any) { return fn(); },
  useCallback(fn: any) { return fn; },
  useLayoutEffect(fn: () => void) { fn(); },
  useEffect(fn: () => void | (() => void)) {
    const result = fn();
    if (typeof result === 'function') cleanups.push(result);
  },
}));

const { MoonRing } = await import('../src/features/routines/MoonRing');

function findElement(node: any, pred: (el: any) => boolean, out: any[] = []): any[] {
  if (Array.isArray(node)) {
    for (const item of node) findElement(item, pred, out);
    return out;
  }
  if (!node || typeof node !== 'object') return out;
  if (pred(node)) out.push(node);
  findElement(node.props?.children, pred, out);
  return out;
}

const event = {
  hour: 6, at: 1_000, profile: 'a', source: 'cron',
  routine: { id: 'r', name: '[bot:a] r', schedule: '0 6 * * *', bot: 'a', profile: 'a', enabled: true, state: 'idle' },
} as any;
const away: boolean[] = [];
let props: any = {
  events: [event], initialHour: 12, nowHour: 12, nowMs: 5_000, selectedIndex: 0,
  moonTop: 360, bottomPad: 0, active: true, profiles: [], focusRequest: null,
  onSelect: noop, onHourChange: noop, nearestNowIndex: 0, onAwayChange: (v: boolean) => away.push(v),
};
function render() {
  cursor = 0;
  return MoonRing(props);
}
function layerUnder(tree: any): (canvas: MockCanvas) => void {
  const layers = findElement(tree, (el) => typeof el.props?.under === 'function');
  assert.equal(layers.length, 1);
  return layers[0].props.under;
}

// Layout is needed once so the WorldSceneLayer (and its under callback) mounts.
let tree = render();
const root = findElement(tree, (el) => typeof el.props?.onLayout === 'function')[0];
assert.ok(root);
root.props.onLayout({ nativeEvent: { layout: { width: 390, height: 780 } } });
tree = render();
const under = layerUnder(tree);
const single = findElement(tree, (el) => typeof el.props?.onFrame === 'function')[0].props;
single.onFrame();
single.scene.rot = single.scene.layout.p[0];
single.onFrame(); single.onFrame();
assert.deepEqual(away, [true, false], 'hide now at the only event even when it is hours away, without frame churn');
single.scene.rot = 12;

// Frame 1: no cached Picture yet -> direct draw of moon/ticks/flags/badge.
const c1 = new MockCanvas();
under(c1);
assert.equal(pictureRecorders, 0, 'first frame draws directly');
assert.ok(c1.ops.some((o) => o.op === 'drawCircle'));
assert.ok(c1.ops.some((o) => o.op === 'drawRRect'), 'now badge is drawn');
assert.ok(texts.includes('現在'));

// Frame 2: same key -> record a transparent overlay Picture (no clear op) and draw it.
const c2 = new MockCanvas();
under(c2);
assert.equal(pictureRecorders, 1);
assert.equal(recordedCanvases.length, 1);
assert.equal(recordedCanvases[0].ops.some((o) => o.op === 'clear'), false, 'overlay Picture must not clear the sky/stars');
assert.ok(recordedCanvases[0].ops.some((o) => o.op === 'drawCircle'));
assert.ok(recordedCanvases[0].ops.some((o) => o.op === 'drawPath'), 'flags are inside the cached overlay');
assert.ok(recordedCanvases[0].ops.some((o) => o.op === 'drawRRect'), 'badge is inside the cached overlay');
assert.ok(c2.ops.some((o) => o.op === 'drawPicture'));
assert.equal(pictures[0].disposed, 0);

// Frame 3: cache hit -> no new recorder and no direct overlay drawing.
const c3 = new MockCanvas();
under(c3);
assert.equal(pictureRecorders, 1);
assert.equal(c3.ops.some((o) => o.op === 'drawRRect'), false, 'badge comes from the cached Picture');
assert.equal(c3.ops.filter((o) => o.op === 'drawPicture').length, 1);
assert.equal(pictures[0].disposed, 0);

// Invalidation: input key change disposes old picture immediately, then direct-draws until stable again.
props = { ...props, nowMs: 9_000, nowHour: 12.5 };
tree = render();
const under2 = layerUnder(tree);
const c4 = new MockCanvas();
under2(c4);
assert.equal(pictures[0].disposed, 1, 'invalidated Picture disposed once');
assert.equal(pictureRecorders, 1, 'key transition frame draws directly instead of thrashing Pictures');
assert.ok(c4.ops.some((o) => o.op === 'drawRRect'));

const c5 = new MockCanvas();
under2(c5);
assert.equal(pictureRecorders, 2);
assert.equal(recordedCanvases[1].ops.some((o) => o.op === 'clear'), false);
assert.ok(c5.ops.some((o) => o.op === 'drawPicture'));
assert.equal(pictures[1].disposed, 0);

// Same-time group: one 5 dp arc and a centred "12:00" replace the regular 12 hour tick/label.
const groupEvents = Array.from({ length: 4 }, (_, i) => ({
  ...event,
  hour: 12, at: 70_000 + i, profile: `p${i}`,
  routine: { ...event.routine, id: `g${i}`, bot: `p${i}`, profile: `p${i}` },
}));
props = { ...props, events: groupEvents, selectedIndex: 0, nearestNowIndex: 3, initialHour: 12, nowHour: 12, nowMs: 12_000 };
tree = render();
const under3 = layerUnder(tree);
const tied = findElement(tree, (el) => typeof el.props?.onFrame === 'function')[0].props;
tied.scene.rot = tied.scene.layout.p[0]; tied.onFrame();
tied.scene.rot = tied.scene.layout.p[3]; tied.onFrame();
assert.deepEqual(away.slice(-2), [true, false], 'other positions at the same time are still away');
texts.length = 0;
const c6 = new MockCanvas();
under3(c6);
assert.equal(pictures[1].disposed, 1, 'schedule change disposes the previous overlay Picture');
assert.ok(c6.ops.some((o) => o.op === 'drawArc'), 'same-time group draws its rim arc');
assert.ok(texts.includes('12:00'), 'group time is drawn at the arc centre');
assert.ok(!texts.includes('12'), 'regular hour label is skipped for a same-time group');
const c7 = new MockCanvas();
under3(c7);
assert.equal(pictureRecorders, 3);
assert.equal(recordedCanvases[2].ops.some((o) => o.op === 'clear'), false);
assert.ok(c7.ops.some((o) => o.op === 'drawPicture'));
assert.ok(recordedCanvases[2].ops.some((o) => o.op === 'drawArc'));

// Unmount cleanup releases the cached Picture (and repeated cleanups are safe).
for (const cleanup of cleanups) cleanup();
assert.equal(pictures[1].disposed, 1);
assert.equal(pictures[2].disposed, 1);
assert.equal(paths.every((p) => p.disposed >= 1), true, 'every path created by the underlay was disposed');
assert.ok(pathBuilderMakes >= 1);

console.log('moon-ring cache: static Picture reuse, transparent recording, invalidation and unmount disposal passed');
