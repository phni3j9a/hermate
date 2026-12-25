// bun poc/test-world-lock-window.ts — exercise the actual shell tree without opening an Android window.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { AgentWorld } from '../src/features/agent-world';
import { SceneStack } from '../src/features/agent-world/director';
import { THEMES } from '../src/theme/tokens';

const noop = () => {};
const world = new AgentWorld();
const layers = new SceneStack<{ lock?: boolean }>();
let locked = false;
let lastFrame = { picture: {}, lock: false };
let paints = 0;
const updates: unknown[] = [];
let layout: () => () => void;
let invalidate: () => void;
const react = await import('react');
mock.module('react', () => ({
  ...react, useEffect: noop, useLayoutEffect: (fn: typeof layout) => { layout = fn; }, useRef: (current: unknown) => ({ current }),
  useState: (init: unknown) => [init === null ? lastFrame : true, (value: unknown) => updates.push(value)],
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));
mock.module('react-native', () => ({
  AppState: { currentState: 'active' }, StyleSheet: { absoluteFill: {} },
  View: 'view', Text: 'text', ScrollView: 'scroll', Modal: 'modal',
  useWindowDimensions: () => ({ width: 390, height: 780 }),
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('@shopify/react-native-skia', () => ({ Canvas: 'canvas', Picture: 'picture' }));
mock.module('../src/components/useSharedPicture', () => ({
  useSharedPicture: () => ({ pictureSV: lastFrame.picture, publish: () => paints++, canPublish: () => true, discardPending: noop }),
}));
mock.module('../src/components', () => ({ AppIcon: noop, useReducedMotion: () => false }));
mock.module('../src/theme', () => ({ fontStyle: noop, useTheme: () => ({ theme: THEMES.light }) }));
mock.module('../src/features/auth/gate-parts', () => ({ GateButton: noop }));
mock.module('../src/features/lock/lock-store', () => ({
  useLock: () => ({ settings: { enabled: true }, locked, since: null, busy: false, error: '', celebrating: false }),
  changeLock: noop, finishUnlockSmile: noop, loadLock: noop, mountLock: noop,
}));
mock.module('../src/features/agent-world/react', () => ({ useAgentWorld: () => ({ world }), WorldSceneLayer: noop }));
mock.module('../src/features/agent-world/renderer', () => ({ renderWorldPicture: noop }));
mock.module('../src/features/agent-world/AgentWorldProvider', () => ({
  useAgentWorld: () => ({ world }), useAgentWorldBridge: () => ({
    layers, applyDirector: () => false, subscribe: (fn: () => void) => { invalidate = fn; return noop; },
  }),
  useWorldVisibility: () => ({ active: true, browser: false, covered: locked }),
}));
const { AppLock } = await import('../src/features/lock/AppLock');
const { AgentWorldHost } = await import('../src/features/agent-world/AgentWorldHost');

function render() {
  const tree = AppLock({ children: 'private' });
  const children = tree.props.children;
  const hosts = children.filter((child: any) => child?.type === AgentWorldHost);
  assert.equal(hosts.length, 1);
  return { key: hosts[0].key, app: children[0].props, output: AgentWorldHost(hosts[0].props) };
}
layers.register({});
const open = render();
assert.equal(open.app.pointerEvents, 'auto');
assert.equal(open.output.props.pointerEvents, 'none');
assert.equal(open.output.props.children.type, 'canvas');
assert.equal(open.output.props.children.props.children.props.picture, lastFrame.picture);
locked = true;
layers.register({ lock: true });
const protectedTree = render();
assert.equal(protectedTree.app.pointerEvents, 'none');
assert.equal(protectedTree.app.style.opacity, 0);
assert.equal(protectedTree.app.importantForAccessibility, 'no-hide-descendants');
assert.equal(protectedTree.output.type, 'modal');
assert.ok(!protectedTree.output.props.transparent);
assert.equal(protectedTree.output.props.onRequestClose(), undefined);
const overlay = protectedTree.output.props.children;
assert.ok(overlay.props.style.backgroundColor);
const [surface, controls] = overlay.props.children;
assert.ok(controls);
assert.notEqual(open.key, protectedTree.key, 'remount with a separate shared picture before entering the lock window');
assert.equal(surface.props.children, null, 'discard the previous app frame before mounting the lock surface');
lastFrame = { lock: true, picture: {} };
const lockedSurface = render().output.props.children.props.children[0];
assert.equal(lockedSurface.props.pointerEvents, 'none');
assert.equal(lockedSurface.props.children.props.children.props.picture, lastFrame.picture);
locked = false;
assert.equal(render().output.props.children, null, 'never reuse a lock frame in the app');
let raf: FrameRequestCallback | null = null, clear = false;
globalThis.requestAnimationFrame = cb => { raf = cb; return 1; };
globalThis.cancelAnimationFrame = () => { raf = null; };
function step(ts: number) {
  assert.ok(raf);
  const fn = raf;
  raf = null;
  fn(ts);
}
layers.register({ lock: false, scene: { resting: () => clear, activity: () => 'active' }, drawing: {} });
render();
const cleanup = layout!();
for (let i = 0; i < 120; i++) step(i * 1000 / 120);
assert.equal(paints, 120);
assert.equal(updates.length, 1, 'only initial visibility enters React state');
world.setReducedMotion(true);
step(1000);
assert.equal(raf, null);
assert.equal(updates.length, 1, 'keep the last picture visible at rest');
clear = true;
invalidate!();
step(1010);
assert.equal(updates.length, 2);
assert.equal(updates[1], null, 'explicit scene handoff alone clears the picture');
cleanup();
console.log('world lock window: opaque Modal, frame isolation and retained React-free frames passed');
