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
const react = await import('react');
mock.module('react', () => ({
  ...react, useEffect: noop, useLayoutEffect: noop,
  useState: (init: unknown) => [init === null ? lastFrame : true, noop],
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));
mock.module('react-native', () => ({
  AppState: { currentState: 'active' }, StyleSheet: { absoluteFill: {} },
  View: 'view', Text: 'text', ScrollView: 'scroll', Modal: 'modal',
  useWindowDimensions: () => ({ width: 390, height: 780 }),
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('@shopify/react-native-skia', () => ({ SkiaPictureView: 'surface' }));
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
  useAgentWorld: () => ({ world }), useAgentWorldBridge: () => ({ layers, subscribe: noop }),
  useWorldVisibility: () => ({ active: true, browser: false, covered: locked }),
}));
const { AppLock } = await import('../src/features/lock/AppLock');
const { AgentWorldHost } = await import('../src/features/agent-world/AgentWorldHost');

function render() {
  const tree = AppLock({ children: 'private' });
  const children = tree.props.children;
  const hosts = children.filter((child: any) => child?.type === AgentWorldHost);
  assert.equal(hosts.length, 1);
  return { app: children[0].props, output: AgentWorldHost(hosts[0].props) };
}
layers.register({});
const open = render();
assert.equal(open.app.pointerEvents, 'auto');
assert.equal(open.output.props.pointerEvents, 'none');
assert.equal(open.output.props.children.props.picture, lastFrame.picture);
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
assert.equal(surface.props.children.props.picture, undefined, 'discard the previous app frame before mounting the lock surface');
lastFrame = { lock: true, picture: {} };
const lockedSurface = render().output.props.children.props.children[0];
assert.equal(lockedSurface.props.pointerEvents, 'none');
assert.equal(lockedSurface.props.children.props.picture, lastFrame.picture);
locked = false;
assert.equal(render().output.props.children.props.picture, undefined, 'never reuse a lock frame in the app');
console.log('world lock window: opaque Modal, protected app, single touch-through surface and frame isolation passed');
