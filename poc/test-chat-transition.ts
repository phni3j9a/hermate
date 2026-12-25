// bun poc/test-chat-transition.ts — drive the real window, picture fence and renderer at 120 Hz.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { AgentWorld, ChatScene, TeamScene } from '../src/features/agent-world';
import { returningClip } from '../src/features/agent-world/chat-scene';

const clip = { x0: 8, x1: 784, y0: 162, y1: 826 };
const world = new AgentWorld({ width: 792, height: 920 });
const team = new TeamScene({ region: clip });
const face = world.addMate({ id: 'chat', x: 240, y: 400 });
const other = world.addMate({ id: 'other', x: 200, y: 550 });
const rows = new Map([['chat', { x: 36, y: 1110 - 880, radius: 24 }], ['other', { x: 36, y: 302, radius: 24 }]]);
const origin = { x: clip.x0, y: clip.y0 };
team.syncRows(world, rows, origin);
assert.deepEqual([face.x, face.y, face.R.x, face.vx, face.vy], [44, 392, 24, 0, 0]);
const targets = new Map([...rows].map(([id, r]) => [id, { ...r, x: r.x + origin.x, y: r.y + origin.y }]));
team.setRows(targets);
const chat = new ChatScene();
const paper = { id: face.id, color: '#D0E0F0' };
let stage = 0;
const stages: number[] = [];
function captureFrame() {
  return chat.captureStage(world, stage, next => { stages.push(next); stage = next; });
}
const teamEntry = { scene: team, drawing: { clip, ground: '#FAFAFA' } };
const chatEntry = { scene: chat, drawing: { chatGround: paper, ground: '#FAFAFA', captureFrame } };
let entry: typeof teamEntry | typeof chatEntry | null = teamEntry;
let active = true, browser = false;
const noop = () => {};
const bridge = { layers: { current: () => active && !browser ? entry : null }, subscribe: () => noop, applyDirector: () => false };
mock.module('../src/features/agent-world/AgentWorldProvider', () => ({
  useAgentWorld: () => ({ world }), useAgentWorldBridge: () => bridge,
  useWorldVisibility: () => ({ covered: false, active, browser }),
}));
const slots: any[] = [];
let index = 0, layout: Function, cleanup: Function | undefined;
function useState(initial: any) {
  const i = index++;
  if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
  return [slots[i], (v: unknown) => { slots[i] = v; }];
}
const react = await import('react');
mock.module('react', () => ({
  ...react, useState, useRef: (current: unknown) => useState({ current })[0], useEffect: noop,
  useSyncExternalStore: (_: unknown, read: Function) => read(), useLayoutEffect: (fn: Function) => { layout = fn; },
}));
mock.module('react-native', () => ({ View: 'view', StyleSheet: { absoluteFill: {} }, useWindowDimensions: () => ({ width: world.W, height: world.H }) }));
const ui: Function[] = [];
mock.module('react-native-worklets', () => ({ scheduleOnUI: (_: unknown, done: Function) => ui.push(done), scheduleOnRN: noop }));
mock.module('react-native-reanimated', () => ({ useSharedValue: (value: unknown) => useState({ value, set(v: unknown) { this.value = v; } })[0] }));
let recorded = 0, alpha = 0;
const draws: boolean[] = [];
const clips: boolean[] = [];
const canvas = {
  clear(color: number[]) { alpha = color[3]; clips.length = draws.length = 0; },
  save() { clips.push(clips.at(-1) ?? false); }, restore() { clips.pop(); },
  clipRect() { clips[clips.length - 1] = true; }, drawPath() { draws.push(!!clips.at(-1)); },
  drawLine: noop, translate: noop, rotate: noop, scale: noop, clipPath: noop,
};
const path = { moveTo: () => path, quadTo: () => path, close: noop, detach: () => ({ dispose: 1 }) };
mock.module('@shopify/react-native-skia', () => ({
  Canvas: 'canvas', Picture: 'picture', ClipOp: {}, PaintStyle: {}, StrokeCap: {}, StrokeJoin: {},
  Skia: {
    Color: (color: string) => { assert.equal(color, paper.color); return Float32Array.of(0, 0, 0, 1); },
    XYWHRect: noop, PathBuilder: { Make: () => path }, Paint: () => new Proxy({}, { get: () => noop }),
    PictureRecorder: () => ({ beginRecording: () => canvas, finishRecordingAsPicture: () => ({ id: ++recorded, dispose: true }) }),
  },
}));
let frame: FrameRequestCallback | null = null, ts = 0;
globalThis.requestAnimationFrame = fn => { assert.equal(frame, null); frame = fn; return 1; };
globalThis.cancelAnimationFrame = () => { frame = null; };
function step(flush = true) {
  const cb = frame;
  assert.ok(cb);
  frame = null;
  cb(ts += 1000 / 120);
  if (flush) ui.shift()?.();
}
const { AgentWorldHost } = await import('../src/features/agent-world/AgentWorldHost');
function render(changeScene = false) {
  index = 0;
  const tree = AgentWorldHost({});
  if (changeScene) { cleanup?.(); cleanup = layout!(); }
  return tree.props;
}
render(true);
step();
assert.equal(frame, null, 'list sleeps');
assert.equal(render().children.type, 'canvas');
assert.equal(render().style[1].opacity, 0);
chat.enter(world, face.id);
const dropped = captureFrame();
chat.leave(world);
dropped?.();
assert.equal(stage, 0, 'a delayed publication cannot mount a popped conversation');
chat.enter(world, face.id);
entry = chatEntry;
render(true);
assert.equal(stage, 0);
step();
assert.equal(stage, 1);
assert.ok(alpha > 0 && alpha < 0.05);
assert.equal(other.contacts.length, 0);
for (let i = 0; i < 55; i++) step();
assert.deepEqual(stages, [1, 2, 3, 4]);
assert.ok(alpha > 0.95);
const start = recorded;
for (let i = 0; i < 10; i++) step(false);
assert.equal(recorded - start, 4, 'full UI queue skips continuous recordings');
world.setReducedMotion(true);
step(false);
assert.equal(frame, null);
assert.equal(recorded - start, 5, 'final stopped frame is recorded');
ui.shift()!();
assert.equal(render().children.props.children.props.picture.value.id, recorded);
world.setReducedMotion(false);
chat.leave(world);
entry = teamEntry;
targets.get('chat')!.y -= 72;
team.setRows(targets);
render(true);
const before = world.t;
step();
assert.ok(Math.abs(world.t - before - 1 / 120) < 1e-7, 'new loop inherits the previous display cadence');
assert.equal(draws.at(-1), false, 'expanded face is not cut by the body clip');
assert.ok(alpha > 0.9);
assert.deepEqual(returningClip(clip, 0, world.W, world.H), clip);
assert.equal(returningClip(clip, 0.04, world.W, world.H)?.y0, clip.y0 / 2);
for (let i = 0; i < 160 && frame; i++) step();
assert.equal(frame, null);
assert.ok(face.e.x < 0.004 && Math.abs(face.y - 320) < 0.5 && Math.abs(face.R.x - 24) < 0.4);
assert.equal(render().style[1].opacity, 0);
browser = true;
assert.equal(render(true).children, null);
browser = false; active = false;
assert.equal(render(true).children, null);

chat.enter(world, face.id);
world.setScene(chat).setReducedMotion(true);
world.frame(1 / 120);
stage = 0;
captureFrame()?.();
assert.equal(stage, 4, 'a single reduced-motion picture unlocks every stage');

// Wiring invariants not covered by the pure spring tests.
const screen = readFileSync(new URL('../src/features/bots/BotChatScreen.tsx', import.meta.url), 'utf8');
assert.equal(screen.match(/new ChatScene\(/g)?.length, 1);
assert.ok(screen.indexOf('<ChatBackdrop ') < screen.indexOf('checking || !stage'));
assert.match(screen, /<BotConversation key=\{mountKey\} scene=\{scene\}/);
assert.match(screen, /swipe\.value \*/);
assert.match(screen, /showHistory && phase === 'ready'/);
const nav = readFileSync(new URL('../src/navigation/AppNavigator.tsx', import.meta.url), 'utf8');
const tabs = nav.slice(nav.indexOf('function KeyboardAwareTabs'), nav.indexOf('function MainTabs'));
assert.doesNotMatch(tabs, /return null/);
assert.match(tabs, /useKeyboardHeight\(\) > 0 \|\| asking \|\| !root \|\| replaced/);
assert.match(tabs, /translateY: withSpring\(hidden \? travel : 0, SPRING_PILL\)/);
assert.match(tabs, /pointerEvents=\{hidden \? 'none'/);
assert.match(tabs, /accessibilityElementsHidden=\{hidden\}/);
assert.match(tabs, /importantForAccessibility=\{hidden \? 'no-hide-descendants'/);
console.log('Chat: staggered single scene, 120 Hz publication/backpressure, ground, row return, clip and tab interlocks passed');
