// bun poc/test-team-publication.ts — the real TeamView → host → shared picture queue, with a stalled UI.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { AgentWorld, spanAt, type TeamScene } from '../src/features/agent-world';

const world = new AgentWorld();
const mate = world.addMate({ id: 'a', name: 'ルナ', line: '短い行' });
mate.ph = 0;
mate.nextBlink = mate.glance.t = Infinity;
const bounds = { x: 9, y: 100, width: 372, height: 580 };
const noop = () => {};
let entry: any, wake: () => void;
const ui: (() => void)[] = [], shared: any[] = [];
const react = await import('react');
mock.module('react', () => ({
  ...react, useCallback: (fn: Function) => fn, useMemo: (fn: Function) => fn(),
  useEffect: (fn: Function) => fn(), useLayoutEffect: (fn: Function) => fn(),
  useState: (init: any) => [typeof init === 'function' ? init() : init, noop],
  useRef: (current: any) => ({ current }), useSyncExternalStore: (_: unknown, read: Function) => read(),
}));
mock.module('react-native', () => ({
  View: 'view', Text: 'text', StyleSheet: { create: (s: any) => s, absoluteFill: {} },
  useWindowDimensions: () => ({ width: 390, height: 780 }),
}));
mock.module('react-native-gesture-handler', () => ({
  GestureDetector: 'gesture', useTapGesture: noop, usePanGesture: noop, useLongPressGesture: noop, useExclusiveGestures: noop,
}));
mock.module('react-native-reanimated', () => ({
  default: { View: 'animated' }, useAnimatedStyle: noop,
  useSharedValue(value: any) {
    const sv = { value, set(next: any) { this.value = next; } };
    shared.push(sv);
    return sv;
  },
}));
mock.module('react-native-worklets', () => ({ scheduleOnRN: noop, scheduleOnUI: (_: unknown, done: () => void) => ui.push(done) }));
mock.module('@shopify/react-native-skia', () => ({
  Canvas: 'canvas', Picture: 'picture',
  Skia: { PictureRecorder: () => ({ beginRecording: noop, finishRecordingAsPicture: () => ({}) }) },
}));
mock.module('../src/theme', () => ({ fontStyle: noop, useTheme: () => ({ theme: { dark: false } }) }));
mock.module('../src/components/motion', () => ({ buzz: noop }));
mock.module('../src/features/agent-world/WorldSceneLayer', () => ({ WorldSceneLayer: 'layer', hasPhoto: () => false }));
mock.module('../src/features/agent-world/AgentWorldProvider', () => ({
  useAgentWorldFocus: () => true, useAgentWorld: () => ({
    world, ask: { asking: false, pickedId: null }, syncMates: noop, invalidate: noop,
  }),
  useAgentWorldBridge: () => ({
    layers: { current: () => entry }, applyDirector: () => false,
    subscribe: (fn: () => void) => { wake = fn; return noop; },
  }),
  useWorldVisibility: () => ({ active: true, covered: false, browser: false }),
}));
let recorded = 0;
mock.module('../src/features/agent-world/renderer', () => ({
  renderWorldPicture() {
    // Project the drawn contour at the lower label baseline, independently of the cached label's x/y.
    const height = entry.scene.labelFor(mate).height;
    const cy = mate.y + mate.oy + 0.47 * mate.vis / 2;
    const [l, r] = spanAt(mate, cy + 0.34 * height);
    return { id: ++recorded, cx: (l + r) / 2, cy, height };
  },
}));
let raf: FrameRequestCallback | null = null, ts = 0;
globalThis.requestAnimationFrame = fn => { assert.equal(raf, null); raf = fn; return 1; };
function step() {
  const cb = raf;
  assert.ok(cb);
  raf = null;
  cb(ts += 1000 / 120);
}

const { TeamView } = await import('../src/features/agent-world/TeamView');
const { AgentWorldHost } = await import('../src/features/agent-world/AgentWorldHost');
const tree = TeamView({ items: [{ id: 'a', name: 'ルナ', line: mate.line }], bounds, onOpen: noop, onMenu: noop });
const [layer, overlay] = tree.props.children.props.children.props.children;
const label = overlay.props.children[0];
label.type.type(label.props); // mount the memoized TeamLabel and register its real SharedValue writer
const scene: TeamScene = layer.props.scene;
entry = { scene, drawing: layer.props };
AgentWorldHost({});
const [width, position, picture] = shared;
let maxError = 0;
function check() {
  const { cx, cy, height } = picture.value;
  assert.equal(position.value.opacity, 1);
  const dx = position.value.x + bounds.x + width.value / 2 - cx;
  const dy = position.value.y + bounds.y + height / 2 - cy;
  maxError = Math.max(maxError, Math.hypot(dx, dy));
  assert.ok(maxError < 0.5, `published label drift: ${maxError} dp`);
}
step(); check(); ui.shift()!();
const { x, y } = mate;
const initialWidth = width.value;
scene.dragStart(world, x + 18, y - 14);
for (let i = 1; i <= 240; i++) {
  const t = i / 120;
  scene.dragMove(x + 18 + 100 * Math.sin(t * 6.3), y - 14 + 65 * Math.sin(t * 4.2));
  step();
  check();
  assert.equal(width.value, initialWidth);
  ui.shift()?.();
}
assert.equal(recorded, 241);
for (let i = 0; i < 20; i++) {
  scene.dragMove(140 + i * 6, 320);
  step(); check();
}
assert.equal(recorded, 245, 'skip redundant recordings while the UI is stalled');
const before = picture.value;
world.setReducedMotion(true);
step();
assert.equal(raf, null);
assert.equal(picture.value, before);
check();
scene.dragMove(240, 390);
wake!(); step();
check();
const final = recorded;
scene.dragMove(170, 340);
world.frame(1 / 60); // advance the live world without submitting a new picture
ui.shift()!();
assert.equal(picture.value.id, final, 'publish the last stopped frame even without another rAF');
check();
assert.notEqual(position.value.x + bounds.x, scene.labelFor(mate)!.x, 'never read newer coordinates at flush time');
console.log(`Team publication: 240 drag frames at 120 Hz, max centre error ${maxError.toFixed(3)} dp; stall and final snapshot passed`);
