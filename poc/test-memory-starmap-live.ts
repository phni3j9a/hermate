// bun poc/test-memory-starmap-live.ts — StarMap (#252) with the repo's tiny
// React hook harness + fake rAF: pictures are published to the shared
// useSharedPicture value rendered by Canvas/Picture (no per-frame setState),
// interaction/animations follow the device rAF while idle auto-spin/dust keeps
// ~30fps, reduced motion paints once per invalidation, and unfocusing stops rAF.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const NOW = 1_800_000_000;
const DAY = 86_400;
const noop = () => {};

// ---------------------------------------------------------------- hook harness
const hookSlots: any[] = [];
let hookCursor = 0;
let pendingEffects: any[] = [];
let dirty = false;
let renderCount = 0;
let baseProps: any;

function depsEqual(a: any, b: any): boolean {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length
    && a.every((value, i) => Object.is(value, b[i]));
}

const react = await import('react');
mock.module('react', () => ({
  ...react,
  useState(initial: any) {
    const i = hookCursor++;
    if (!(i in hookSlots)) hookSlots[i] = typeof initial === 'function' ? initial() : initial;
    return [hookSlots[i], (next: any) => {
      const value = typeof next === 'function' ? next(hookSlots[i]) : next;
      if (Object.is(value, hookSlots[i])) return;
      hookSlots[i] = value;
      dirty = true;
    }];
  },
  useRef(initial: any) {
    const i = hookCursor++;
    if (!(i in hookSlots)) hookSlots[i] = { current: initial };
    return hookSlots[i];
  },
  useMemo(fn: () => any, deps: any) {
    const i = hookCursor++;
    const slot = hookSlots[i] ?? (hookSlots[i] = {});
    if (!slot.has || !depsEqual(slot.deps, deps)) {
      slot.has = true;
      slot.value = fn();
      slot.deps = deps;
    }
    return slot.value;
  },
  useCallback(fn: any, deps: any) {
    const i = hookCursor++;
    const slot = hookSlots[i] ?? (hookSlots[i] = {});
    if (!slot.has || !depsEqual(slot.deps, deps)) {
      slot.has = true;
      slot.value = fn;
      slot.deps = deps;
    }
    return slot.value;
  },
  useEffect(fn: () => any, deps: any) {
    const i = hookCursor++;
    const slot = hookSlots[i] ?? (hookSlots[i] = {});
    if (!slot.has || !depsEqual(slot.deps, deps)) {
      slot.has = true;
      slot.deps = deps;
      slot.fn = fn;
      pendingEffects.push(slot);
    }
  },
  useLayoutEffect() {},
  useSyncExternalStore(_subscribe: unknown, read: () => any) { return read(); },
}));

// ---------------------------------------------------------------- fake rAF
const rafQueue = new Map<number, (ts: number) => void>();
let rafSeq = 0;
let cancelCount = 0;
globalThis.requestAnimationFrame = ((cb: (ts: number) => void) => {
  const id = ++rafSeq;
  rafQueue.set(id, cb);
  return id;
}) as any;
globalThis.cancelAnimationFrame = ((id: number) => {
  if (rafQueue.delete(id)) cancelCount++;
}) as any;

// ---------------------------------------------------------------- controlled modules
let reduced = false;
let focused = true;
let focusCb: (() => (() => void) | void) | undefined;
const gestures: Record<string, any> = {};
const pictureSV: { value: any } = { value: null };
const published: any[] = [];
const publish = (next: any, onPublish?: () => void) => {
  pictureSV.value = next;
  published.push(next);
  onPublish?.();
};
let pictureSeq = 0;
let renderCalls = 0;
let disposeResourcesCalls = 0;
const onSelectCalls: (string | null)[] = [];
const onOpenCalls: string[] = [];
const onLongPressCalls: any[] = [];

mock.module('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: noop }),
  },
  Text: 'Text',
  View: 'View',
}));
mock.module('@react-navigation/native', () => ({
  useFocusEffect: (cb: () => (() => void) | void) => { focusCb = cb; },
}));
mock.module('react-native-reanimated', () => ({ useReducedMotion: () => reduced }));
mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }),
}));
mock.module('react-native-gesture-handler', () => ({
  GestureDetector: 'GestureDetector',
  useExclusiveGestures: (...items: any[]) => items,
  useSimultaneousGestures: (...items: any[]) => items,
  usePanGesture: (config: any) => { gestures.pan = config; return { kind: 'pan' }; },
  usePinchGesture: (config: any) => { gestures.pinch = config; return { kind: 'pinch' }; },
  useTapGesture: (config: any) => { gestures.tap = config; return { kind: 'tap' }; },
  useLongPressGesture: (config: any) => { gestures.longPress = config; return { kind: 'longPress' }; },
}));
mock.module('@shopify/react-native-skia', () => ({ Canvas: 'Canvas', Picture: 'Picture' }));
mock.module('../src/components/motion', () => ({ useReducedMotion: () => reduced }));
mock.module('../src/components/useSharedPicture', () => ({
  useSharedPicture: () => ({ pictureSV, publish }),
}));
mock.module('../src/theme', () => ({
  agentColor: (color: string) => color,
  fontStyle: () => ({}),
  THEMES: { dark: { fg2: '#ccc' }, light: { surface: '#fff' } },
}));
mock.module('../src/features/bots/avatar-draft', () => ({ agentFaceColor: () => '#E5C98B' }));
mock.module('../src/features/memory/starmap/render', () => ({
  renderTreeMapPicture: () => {
    renderCalls++;
    const picture = {
      id: ++pictureSeq,
      disposed: 0,
      dispose() { this.disposed++; },
    };
    return {
      picture,
      hits: [{ id: 'node-a', kind: 'memory', label: '記憶A', radius: 20, x: 100, y: 120, depth: 0 }],
      faceContains: () => false,
    };
  },
  disposeTreeMapRenderResources: () => { disposeResourcesCalls++; },
}));
mock.module('../src/features/memory/starmap/Timeline', () => ({ Timeline: 'Timeline' }));

const { StarMap } = await import('../src/features/memory/starmap/StarMap');

const graph = {
  clusters: [],
  edges: [],
  memory: [],
  stats: {},
  nodes: [{
    id: 'node-a', kind: 'memory', memorySource: 'memory', label: '記憶A', category: 'memory',
    useCount: 0, state: 'active', createdBy: null, pinned: false, timestamp: NOW - 2 * DAY,
  }],
};

// ---------------------------------------------------------------- tree helpers
function collect(node: any, out: any[] = []): any[] {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collect(item, out);
    return out;
  }
  out.push(node);
  if (node.props) collect(node.props.children, out);
  return out;
}

function runEffects(): void {
  const effects = pendingEffects;
  pendingEffects = [];
  for (const slot of effects) {
    if (slot.cleanup) {
      const cleanup = slot.cleanup;
      slot.cleanup = undefined;
      cleanup();
    }
    const cleanup = slot.fn();
    slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
  }
}

function renderTree(): any {
  hookCursor = 0;
  pendingEffects = [];
  renderCount++;
  const tree = (StarMap as any)(baseProps);
  runEffects();
  return tree;
}

function flushRender(): any {
  let guard = 0;
  while (dirty && guard++ < 20) {
    dirty = false;
    return renderTree();
  }
  return undefined;
}

let currentTree: any;
let focusCleanup: (() => void) | undefined;

function mount(reducedMotion: boolean) {
  // Clean up a previous mount first.
  if (focusCleanup) { focusCleanup(); focusCleanup = undefined; }
  for (const slot of hookSlots) {
    if (slot?.cleanup) { const cleanup = slot.cleanup; slot.cleanup = undefined; cleanup(); }
  }
  hookSlots.length = 0;
  rafQueue.clear();
  rafSeq = 0;
  cancelCount = 0;
  dirty = false;
  renderCount = 0;
  reduced = reducedMotion;
  focused = true;
  focusCb = undefined;
  pictureSV.value = null;
  published.length = 0;
  renderCalls = 0;
  pictureSeq = 0;
  disposeResourcesCalls = 0;
  onSelectCalls.length = 0;
  onOpenCalls.length = 0;
  onLongPressCalls.length = 0;
  baseProps = {
    graph,
    width: 390,
    height: 844,
    selectedId: null,
    face: { face: 'sora', color: '#E5C98B' },
    nowSec: NOW,
    active: true,
    onSelect: (id: string | null) => { onSelectCalls.push(id); },
    onOpenMemory: (id: string) => { onOpenCalls.push(id); },
    onLongPressNode: (node: any) => { onLongPressCalls.push(node); },
  };
  currentTree = renderTree();
  assert(focusCb, 'useFocusEffect registered');
  focusCleanup = focusCb() ?? undefined;
  const next = flushRender();
  if (next) currentTree = next;
  // One more pass in case state changes ran another effect.
  let guard = 0;
  while (dirty && guard++ < 10) {
    dirty = false;
    currentTree = renderTree();
  }
}

function step(ts: number): number {
  const entries = [...rafQueue.values()];
  rafQueue.clear();
  for (const cb of entries) cb(ts);
  if (dirty) {
    const next = flushRender();
    if (next) currentTree = next;
  }
  return entries.length;
}

function pictureElement() {
  return collect(currentTree).find((el) => el.type === 'Picture');
}
function canvasElement() {
  return collect(currentTree).find((el) => el.type === 'Canvas');
}
function timelineProps() {
  return collect(currentTree).find((el) => el.type === 'Timeline')?.props;
}

// ---------------------------------------------------------------- 1. normal motion: shared picture, rAF full-rate, idle 30fps
mount(false);
assert(focused);
const canvas = canvasElement();
const picture = pictureElement();
assert(canvas && picture, 'Canvas > Picture rendered');
assert.equal(picture.props.picture, pictureSV, 'Picture reads the shared picture value, not React state');
assert.equal(published.length, 0, 'nothing published before the first frame');
assert.equal(rafQueue.size, 1, 'focus/wake schedules one rAF');
assert.equal(renderCount, 2, 'mount + visible flip rendered once (focus + state update)');

// Intro clip expansion / group delay run at every 60Hz rAF callback.
const t0 = 1000;
let t = t0;
step(t);
assert.equal(published.length, 1);
assert.equal(pictureSV.value, published[0], 'publish writes the shared value synchronously');
const introPublishTimes = [t0];
for (let i = 0; i < 20; i++) {
  t += 1000 / 60;
  step(t);
  introPublishTimes.push(t);
}
assert.equal(published.length, 21, 'every rAF callback paints during the intro');
assert.equal(renderCount, 2, 'per-frame paints never re-render React');
assert.equal(pictureElement().props.picture, pictureSV, 'Picture keeps the same shared value');

// Advance 6s at 60Hz so clip + appear springs settle, then idle stays ~30fps.
const loopPublishTimes: number[] = [];
for (let i = 0; i < 360; i++) {
  t += 1000 / 60;
  const before = published.length;
  step(t);
  if (published.length > before) loopPublishTimes.push(t);
}
// Appear springs after the 380ms group delay still paint every 60Hz rAF.
const springTimes = loopPublishTimes.filter((ts) => ts >= t0 + 500 && ts <= t0 + 900);
assert(springTimes.length >= 20, 'appear-spring frames publish');
for (let i = 1; i < springTimes.length; i++) {
  const gap = springTimes[i]! - springTimes[i - 1]!;
  assert(gap <= 17.2, `appear-spring frame gap ~16.7ms, got ${gap}`);
}
const tail = loopPublishTimes.slice(-12);
assert(tail.length >= 2, 'paints continue while idle (auto-spin / dust)');
for (let i = 1; i < tail.length; i++) {
  const gap = tail[i]! - tail[i - 1]!;
  assert(gap >= 32.3 && gap <= 34.5, `idle frame gap ~33.3ms, got ${gap}`);
}
assert.equal(renderCount, 2, 'idle auto-spin never re-renders React');

// Drag (pan): full-rate at 16.7ms while held, even on an idle-capped loop.
gestures.pan.onBegin();
const dragStart = published.length;
for (let i = 0; i < 6; i++) {
  gestures.pan.onUpdate({ translationX: (i + 1) * 4, translationY: 0, numberOfPointers: 1 });
  t += 1000 / 60;
  const before = published.length;
  step(t);
  assert(published.length > before, `drag frame ${i} paints`);
}
assert.equal(published.length - dragStart, 6, 'drag follows every rAF callback');
gestures.pan.onDeactivate({ velocityX: 800, canceled: false });
gestures.pan.onFinalize();
// Released inertia keeps the full-rate loop until it decays near auto-spin.
const inertiaStart = published.length;
for (let i = 0; i < 5; i++) {
  t += 1000 / 60;
  const before = published.length;
  step(t);
  assert(published.length > before, `inertia frame ${i} paints`);
}
assert.equal(published.length - inertiaStart, 5, 'inertia follows every rAF callback');

// Pinch zoom: full-rate at 16.7ms.
gestures.pinch.onActivate();
const pinchStart = published.length;
for (let i = 0; i < 5; i++) {
  gestures.pinch.onUpdate({ scaleChange: 1.04 });
  t += 1000 / 60;
  const before = published.length;
  step(t);
  assert(published.length > before, `pinch frame ${i} paints`);
}
assert.equal(published.length - pinchStart, 5, 'pinch follows every rAF callback');
gestures.pinch.onDeactivate();
gestures.pinch.onFinalize();

// Timeline playback: every 16.7ms rAF paints; frames don't re-render StarMap.
const timeline = timelineProps();
assert(timeline && typeof timeline.onTogglePlay === 'function');
timeline.onTogglePlay();
const afterToggle = flushRender();
if (afterToggle) currentTree = afterToggle;
assert.equal(renderCount, 3, 'play toggle re-rendered once');
const playStart = published.length;
const renderBeforePlay = renderCount;
for (let i = 0; i < 8; i++) {
  t += 1000 / 60;
  const before = published.length;
  step(t);
  assert(published.length > before, `playback frame ${i} paints`);
}
assert.equal(published.length - playStart, 8, 'playback follows every rAF callback');
assert.equal(renderCount, renderBeforePlay, 'playback paints never re-render StarMap');
assert(onSelectCalls.includes(null), 'playback clears selection');

// Visibility off stops the rAF loop.
assert(focusCleanup);
focusCleanup();
focusCleanup = undefined;
const afterUnfocus = flushRender();
if (afterUnfocus) currentTree = afterUnfocus;
let guard = 0;
while (dirty && guard++ < 10) { dirty = false; currentTree = renderTree(); }
assert.equal(rafQueue.size, 0, 'unfocus stops scheduling rAF');
assert(cancelCount >= 1, 'unfocus cancels the pending rAF');
// Unmount cleanups release render resources and leave pictures to the hook.
for (const slot of hookSlots) {
  if (slot?.cleanup) { const cleanup = slot.cleanup; slot.cleanup = undefined; cleanup(); }
}
assert.equal(disposeResourcesCalls, 1, 'unmount releases renderer resources once');
assert(published.every((pic) => pic.disposed === 0), 'StarMap never disposes published pictures (hook owns them)');

// ---------------------------------------------------------------- 2. selection animation is full-rate
mount(false);
step(1000);
let st = 1000;
for (let i = 0; i < 360; i++) { st += 1000 / 60; step(st); } // settle idle
assert.equal(gestures.tap.onActivate({ x: 100, y: 120, numberOfPointers: 1 }), undefined);
assert.deepEqual(onSelectCalls, ['node-a'], 'tap selects the hit node');
const selectStart = published.length;
const renderBeforeSelect = renderCount;
for (let i = 0; i < 5; i++) {
  st += 1000 / 60;
  const before = published.length;
  step(st);
  assert(published.length > before, `selection settle frame ${i} paints at full rate`);
}
assert.equal(published.length - selectStart, 5);
assert.equal(renderCount, renderBeforeSelect, 'selection animation paints do not re-render StarMap');

// ---------------------------------------------------------------- 3. reduced motion paints once per invalidation, then stops
mount(true);
assert.equal(rafQueue.size, 1, 'reduced motion still paints the initial state once');
step(5000);
assert.equal(published.length, 1, 'reduced motion painted once');
assert.equal(rafQueue.size, 0, 'reduced motion does not schedule a continuous loop');
assert.equal(renderCount, 2);

gestures.tap.onActivate({ x: 100, y: 120, numberOfPointers: 1 });
assert.equal(rafQueue.size, 1, 'selection invalidation wakes one reduced-motion frame');
step(5016);
assert.equal(published.length, 2);
assert.equal(rafQueue.size, 0, 'reduced motion loop stops again after the invalidation');

gestures.pan.onBegin();
gestures.pan.onUpdate({ translationX: 10, translationY: 4, numberOfPointers: 1 });
assert.equal(rafQueue.size, 1, 'drag update wakes one reduced-motion frame');
step(5032);
assert.equal(published.length, 3);
assert.equal(rafQueue.size, 0, 'reduced motion stops after the drag paint');
gestures.pan.onDeactivate({ velocityX: 800, canceled: false });
gestures.pan.onFinalize();
assert.equal(rafQueue.size, 1, 'invalidation wakes one reduced-motion frame');
step(5048);
assert.equal(published.length, 4);
assert.equal(rafQueue.size, 0, 'reduced motion keeps inertia disabled and stops');
assert(published.every((pic) => pic.disposed === 0));

console.log('memory starmap live: shared picture publishing, rAF pacing, playback/drag/pinch/selection, reduced motion and visibility stop OK');
