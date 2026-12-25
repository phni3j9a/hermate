// bun poc/test-mock-page.ts — behaviour of the shared mock-page parts without a native renderer:
// MockPage (safe area, keyboard, UI-thread scroll title, paper slab, bottom action bar), PageHead / PageSlab,
// PillRow (children + options), CrewPicker (fixed / selectable, real face, selected ring), SwitchRow and exports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { FONT, THEMES, fontStyle, TABULAR_NUMS } from '../src/theme/tokens';

const noop = () => {};
let insets = { top: 24, bottom: 16, left: 0, right: 0 };
let currentTheme = THEMES.light;

// Reanimated: shared values, worklet handlers and styles stay plain JS so the scroll worklets can be exercised.
const animatedHandlers: any[] = [];
const animatedStyles: (() => any)[] = [];
const sharedValues: { value: number }[] = [];
const interpolate = (v: number, input: readonly number[], output: readonly number[], extrapolate?: unknown) => {
  const i = input.findIndex((x, n) => n < input.length - 1 && v >= x && v <= input[n + 1]);
  const at = i >= 0 ? i : v <= input[0] ? 0 : input.length - 2;
  const x0 = input[at], x1 = input[at + 1], y0 = output[at], y1 = output[at + 1];
  const raw = x1 === x0 ? (v >= x1 ? y1 : y0) : y0 + ((v - x0) / (x1 - x0)) * (y1 - y0);
  if (extrapolate === 'clamp') return Math.min(Math.max(raw, Math.min(y0, y1)), Math.max(y0, y1));
  return raw;
};
const Animated = { View: 'AnimatedView', Text: 'AnimatedText', ScrollView: 'AnimatedScrollView' };

mock.module('react-native', () => ({
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', RefreshControl: 'RefreshControl', KeyboardAvoidingView: 'KeyboardAvoidingView',
  StyleSheet: { absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } },
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => insets }));
mock.module('react-native-reanimated', () => ({
  default: Animated,
  useSharedValue: (initial: number) => { const v = { value: initial }; sharedValues.push(v); return v; },
  useAnimatedScrollHandler: (handlers: any) => {
    const handler = (event: any) => handlers.onScroll(event);
    animatedHandlers.push(handler);
    return handler;
  },
  useAnimatedStyle: (factory: () => any) => { animatedStyles.push(factory); return factory(); },
  interpolate,
  Extrapolation: { CLAMP: 'clamp' },
  withSpring: (v: any) => v, withTiming: (v: any) => v, withDelay: (_: any, v: any) => v,
  useAnimatedRef: () => ({ current: null }), cancelAnimation: noop, Easing: { linear: () => 0, out: (x: any) => x },
  ReduceMotion: { System: 'system' }, useReducedMotion: () => false,
}));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: currentTheme }), fontStyle, TABULAR_NUMS }));
mock.module('../src/components/AppIcon', () => ({ AppIcon: 'AppIcon' }));
mock.module('../src/components/Tap', () => ({ Tap: 'Tap' }));
mock.module('../src/components/Spinner', () => ({ Spinner: 'Spinner' }));
mock.module('../src/components/AppSwitch', () => ({ AppSwitch: 'AppSwitch' }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: 'BotAvatar' }));

const { MockPage, PageHead, PageSlab } = await import('../src/components/MockPage');
const { PillRow } = await import('../src/components/PillRow');
const { CrewPicker } = await import('../src/components/CrewPicker');
const { SwitchRow } = await import('../src/components/SwitchRow');
const { readBotMeta, displayName } = await import('../src/hermes/bots/bot-meta');

type El = { type: any; props: any };
function collect(node: any, out: El[] = []): El[] {
  if (Array.isArray(node)) { for (const n of node) collect(n, out); return out; }
  if (!node || typeof node !== 'object' || !('props' in node)) return out;
  out.push(node);
  // Expand small function components (PageSlab, BottomActionBar, ActionPill); native mocks are strings.
  if (typeof node.type === 'function') { collect(node.type(node.props), out); return out; }
  if (node.props) for (const key of ['children', 'refreshControl']) if (node.props[key] != null) collect(node.props[key], out);
  return out;
}
const ofType = (tree: any, type: string) => collect(tree).filter((e) => e.type === type);
const styleOf = (el: El) => Object.assign({}, ...[el.props.style].flat(Infinity).filter(Boolean));
const textOf = (tree: any, text: string) => collect(tree).find((e) => e.type === 'Text' && e.props.children === text);

// ---------------------------------------------------------------- MockPage: geometry, safe area and keyboard
const who = { name: 'luna', path: '/profiles/luna', display_name: 'ルナ' };
const child = { type: 'Child', props: { mark: 'paper child' } };
const right = { type: 'RightAux', props: {} };
const refresh = { type: 'RefreshControl', props: {} };
const scrollRef = { current: null };
let backCalls = 0, saveCalls = 0, laterCalls = 0;

function renderPage(props: Partial<Parameters<typeof MockPage>[0]> = {}) {
  animatedHandlers.length = 0;
  animatedStyles.length = 0;
  sharedValues.length = 0;
  const tree = (MockPage as any)({
    title: 'MCP サーバーを編集', subtitle: '接続先と許可する操作', who, onBack: () => { backCalls++; }, backLabel: '連携に戻る',
    right, act: { label: '変更を保存', onPress: () => { saveCalls++; } }, alt: { label: 'やめる', onPress: () => { laterCalls++; } },
    children: child, refreshControl: refresh, scrollRef, ...props,
  });
  return {
    tree, scrollY: sharedValues.at(-1)!, handler: animatedHandlers.at(-1)!,
    titleStyle: animatedStyles.at(-2)!, barStyle: animatedStyles.at(-1)!,
  };
}

let page = renderPage();
const root = page.tree;
assert.equal(root.type, 'KeyboardAvoidingView');
assert.equal(root.props.behavior, 'padding', 'keyboard avoidance');
assert.equal(styleOf(root).backgroundColor, THEMES.light.bg);
const scroll = ofType(root, 'AnimatedScrollView')[0];
assert.equal(scroll.props.ref, scrollRef, 'scrollRef forwarded');
assert.equal(scroll.props.refreshControl, refresh, 'refreshControl forwarded');
assert.equal(scroll.props.keyboardShouldPersistTaps, 'handled');
assert.equal(scroll.props.keyboardDismissMode, 'on-drag');
assert.equal(scroll.props.showsVerticalScrollIndicator, false);
assert.equal(scroll.props.scrollEventThrottle, 16);
assert.equal(typeof scroll.props.onScroll, 'function');
assert.equal(styleOf({ type: 'ScrollView', props: { style: scroll.props.contentContainerStyle } }).flexGrow, 1);

// 29 px heading, subtitle and the real face of who (44 dp).
const heading = textOf(root, 'MCP サーバーを編集');
assert.equal(heading?.props.accessibilityRole, 'header');
const hs = styleOf(heading!);
assert.equal(hs.fontSize, 29);
assert.equal(hs.lineHeight, 37);
assert.equal(hs.letterSpacing, -0.4);
assert.equal(hs.fontFamily, FONT.bold);
assert.equal(hs.fontWeight, '700');
assert.equal(hs.color, THEMES.light.fg);
const sub = styleOf(textOf(root, '接続先と許可する操作')!);
assert.deepEqual([sub.fontSize, sub.lineHeight, sub.marginTop, sub.color], [14, 21, 5, THEMES.light.fg2]);
const faces = ofType(root, 'BotAvatar');
assert.equal(faces.length, 1, 'who draws one face');
assert.equal(faces[0].props.row, who);
assert.equal(faces[0].props.size, 44);

// Safe-area geometry: bar top+56, heading top+60, slab 20 side / 26 top and generous bottom room.
const headingBox = collect(root).find((e) => e.type === 'View' && styleOf(e).paddingTop === insets.top + 60);
assert.ok(headingBox, 'heading container');
assert.deepEqual(
  [styleOf(headingBox!).paddingHorizontal, styleOf(headingBox!).paddingBottom, styleOf(headingBox!).minHeight],
  [22, 26, insets.top + 146],
);
const slab = collect(root).find((e) => e.type === PageSlab);
assert.equal(slab?.props.children, child, 'children sit in the paper slab');
const slabStyle = styleOf(PageSlab(slab!.props));
assert.deepEqual([slabStyle.paddingTop, slabStyle.paddingHorizontal, slabStyle.paddingBottom], [26, 20, 44]);
const bar = collect(root).find((e) => e.type === 'View' && styleOf(e).height === insets.top + 56);
assert.ok(bar, 'header bar');
assert.deepEqual([styleOf(bar!).paddingTop, styleOf(bar!).paddingHorizontal], [insets.top + 4, 8]);
assert.ok(collect(root).includes(right), 'auxiliary right slot');

// Back control: arrow-left, 48 dp circle, accessibility label; close swaps to ×; absent onBack hides it.
const back = ofType(root, 'Tap').find((e) => e.props.accessibilityLabel === '連携に戻る');
assert.ok(back);
assert.deepEqual([styleOf(back!).width, styleOf(back!).height, styleOf(back!).borderRadius], [48, 48, 24]);
const backIcon = ofType(back, 'AppIcon')[0];
assert.deepEqual([backIcon.props.name, backIcon.props.size, backIcon.props.color], ['arrow-left', 26, THEMES.light.fg]);
back!.props.onPress();
assert.equal(backCalls, 1);
let closed = renderPage({ close: true, backLabel: undefined });
const closeTap = ofType(closed.tree, 'Tap').find((e) => e.props.accessibilityRole === 'button' && e.props.accessibilityLabel === '閉じる');
assert.ok(closeTap, 'close defaults to 閉じる');
assert.equal(ofType(closeTap!, 'AppIcon')[0].props.name, 'x');
assert.equal(ofType(renderPage({ onBack: undefined, close: true }).tree, 'AppIcon').length, 0, 'no onBack hides the back control');
page = renderPage();

// Bottom action bar: alt left, ink act right, 56 dp pills, long labels wrap, busy / disabled states.
const bars = collect(root).filter((e) => typeof e.type === 'function' && e.type.name === 'BottomActionBar');
assert.equal(bars.length, 1, 'one fixed bottom action bar');
const actionTaps = ofType(bars[0], 'Tap');
assert.deepEqual(actionTaps.map((e) => e.props.accessibilityLabel), ['やめる', '変更を保存'], 'alt left, act right');
const altStyle = styleOf(actionTaps[0]), actStyle = styleOf(actionTaps[1]);
assert.deepEqual([altStyle.backgroundColor, altStyle.borderRadius, altStyle.minHeight], [THEMES.light.dockActive, 28, 56]);
assert.deepEqual([actStyle.backgroundColor, actStyle.borderRadius, actStyle.minHeight], [THEMES.light.inv, 28, 56]);
assert.equal(actStyle.flexGrow, 1, 'the main action takes the rest');
actionTaps[0].props.onPress();
actionTaps[1].props.onPress();
assert.deepEqual([laterCalls, saveCalls], [1, 1]);
const actText = textOf(actionTaps[1], '変更を保存')!;
const actTextStyle = styleOf(actText);
assert.deepEqual([actTextStyle.fontSize, actTextStyle.lineHeight, actTextStyle.fontFamily, actTextStyle.color], [16, 22, FONT.extraBold, THEMES.light.invfg]);
assert.equal(actText.props.numberOfLines, undefined, 'long labels wrap instead of clipping');
assert.equal(actTextStyle.flexShrink, 1);
const altText = textOf(actionTaps[0], 'やめる')!;
assert.equal(styleOf(altText).color, THEMES.light.invfg);

const busyIcon = { type: 'CustomIcon', props: {} };
let busy = renderPage({ act: { label: '保存しています', onPress: noop, busy: true, icon: busyIcon }, alt: { label: 'やめる', onPress: noop, disabled: true } });
let busyBar = collect(busy.tree).find((e) => typeof e.type === 'function' && e.type.name === 'BottomActionBar')!;
const busyTaps = ofType(busyBar, 'Tap');
const busyAct = busyTaps.find((e) => e.props.accessibilityLabel === '保存しています')!;
const busyAlt = busyTaps.find((e) => e.props.accessibilityLabel === 'やめる')!;
assert.equal(busyAct.props.disabled, true, 'busy blocks presses');
assert.equal(busyAct.props.accessibilityState.busy, true);
assert.equal(ofType(busyAct, 'Spinner').length, 1, 'busy shows a spinner');
assert.ok(!collect(busyAct).includes(busyIcon), 'busy replaces the icon');
assert.equal(ofType(busyAct, 'Spinner')[0].props.color, THEMES.light.invfg);
assert.equal(busyAlt.props.disabled, true);
assert.equal(busyAlt.props.accessibilityState.disabled, true);
assert.equal(styleOf(busyAlt).opacity, 0.5);
let altOnly = renderPage({ act: null });
let altOnlyBar = collect(altOnly.tree).find((e) => typeof e.type === 'function' && e.type.name === 'BottomActionBar')!;
assert.equal(styleOf(ofType(altOnlyBar, 'Tap')[0]).flexGrow, 1, 'alt alone still fills the bar');
let noBar = renderPage({ act: null, alt: null });
assert.equal(collect(noBar.tree).some((e) => typeof e.type === 'function' && e.type.name === 'BottomActionBar'), false);
assert.equal(styleOf(collect(noBar.tree).find((e) => e.type === PageSlab)!).paddingBottom, 32 + insets.bottom);

// Scroll title on the UI thread: worklets move 20 → 34 without re-rendering.
assert.equal(animatedStyles.length, 2, 'title and bar background styles');
let titlePose = page.titleStyle();
let barPose = page.barStyle();
assert.equal(titlePose.opacity, 0);
assert.equal(titlePose.transform[0].translateY, 8);
assert.equal(barPose.opacity, 0);
page.handler({ contentOffset: { y: 27 } });
titlePose = page.titleStyle();
assert.ok(Math.abs(titlePose.opacity - 0.5) < 1e-9, `halfway opacity ${titlePose.opacity}`);
assert.ok(Math.abs(titlePose.transform[0].translateY - 4) < 1e-9);
page.handler({ contentOffset: { y: 40 } });
titlePose = page.titleStyle();
assert.equal(titlePose.opacity, 1);
assert.equal(titlePose.transform[0].translateY, 0);
assert.equal(page.barStyle().opacity, 1);
page.handler({ contentOffset: { y: -10 } });
assert.equal(page.titleStyle().opacity, 0, 'clamped at the top');
page.handler({ contentOffset: { y: 400 } });
assert.equal(page.titleStyle().opacity, 1, 'clamped past the threshold');
const compact = collect(page.tree).find((e) => e.type === 'AnimatedText')!;
assert.equal(compact.props.numberOfLines, 1);
assert.equal(compact.props.accessible, false, 'decorative compact title is not read twice');
assert.deepEqual([styleOf(compact).fontSize, styleOf(compact).lineHeight], [17, 24]);

// Safe area values feed every measurement.
insets = { top: 40, bottom: 28, left: 0, right: 0 };
const tall = renderPage();
const tallHeading = collect(tall.tree).find((e) => e.type === 'View' && styleOf(e).paddingTop === 100)!;
assert.equal(styleOf(tallHeading).minHeight, 40 + 146);
assert.equal(styleOf(collect(tall.tree).find((e) => e.type === 'View' && styleOf(e).height === 96)!).paddingTop, 44);
assert.equal(styleOf(collect(tall.tree).find((e) => e.type === PageSlab)!).paddingBottom, 44);
insets = { top: 24, bottom: 16, left: 0, right: 0 };

// No who: calm heading height (top+122) and no face.
const calm = renderPage({ who: undefined });
assert.equal(ofType(calm.tree, 'BotAvatar').length, 0);
const calmHeading = collect(calm.tree).find((e) => e.type === 'View' && styleOf(e).paddingTop === insets.top + 60)!;
assert.deepEqual([styleOf(calmHeading).minHeight, styleOf(calmHeading).paddingBottom], [insets.top + 122, 20]);

// ---------------------------------------------------------------- PageHead / PageSlab (moved, compatible)
const slabEl = (PageSlab as any)({ children: child, style: { paddingBottom: 12 } });
assert.equal(slabEl.type, 'View');
const slabOwn = styleOf(slabEl);
assert.deepEqual(
  [slabOwn.flexGrow, slabOwn.backgroundColor, slabOwn.borderTopLeftRadius, slabOwn.borderTopRightRadius, slabOwn.paddingTop, slabOwn.paddingHorizontal, slabOwn.paddingBottom, slabEl.props.children],
  [1, THEMES.light.surface, 34, 34, 22, 20, 12, child],
);
const lead = { type: 'Lead', props: {} };
const headEl = (PageHead as any)({ title: '連携', subtitle: 'ケーブルをつなぐ', leading: lead, children: right, style: { paddingBottom: 8 } });
const headTitle = textOf(headEl, '連携')!;
assert.equal(headTitle.props.accessibilityRole, 'header');
assert.deepEqual([styleOf(headTitle).fontSize, styleOf(headTitle).lineHeight], [29, 37]);
assert.equal(styleOf(textOf(headEl, 'ケーブルをつなぐ')!).fontSize, 14);
assert.equal(styleOf(headEl).paddingBottom, 8);
assert.ok(collect(headEl).includes(lead) && collect(headEl).includes(right));
currentTheme = THEMES.dark;
assert.equal(styleOf((PageSlab as any)({ children: child })).backgroundColor, THEMES.dark.surface);
currentTheme = THEMES.light;

// ---------------------------------------------------------------- PillRow: children form and options radio pills
const pillChild = { type: 'Chip', props: { label: 'すべて' } };
const legacy = (PillRow as any)({ children: [pillChild], accessibilityLabel: '絞り込み', style: { marginTop: 8 } });
assert.equal(legacy.type, 'ScrollView');
assert.equal(legacy.props.horizontal, true);
assert.equal(legacy.props.showsHorizontalScrollIndicator, false);
assert.equal(legacy.props.accessibilityRole, 'radiogroup');
assert.equal(legacy.props.accessibilityLabel, '絞り込み');
const legacyStyle = styleOf(legacy), legacyContent = legacy.props.contentContainerStyle;
assert.deepEqual([legacyStyle.flexGrow, legacyStyle.marginHorizontal, legacyStyle.marginTop], [0, -20, 8]);
assert.deepEqual([legacyContent.paddingHorizontal, legacyContent.paddingVertical, legacyContent.gap, legacyContent.flexDirection], [20, 2, 6, 'row']);
assert.ok(collect(legacy).includes(pillChild), 'legacy children kept');

let picked: string[] = [];
const options = Object.freeze([
  Object.freeze({ value: 'all', label: 'すべて' }),
  Object.freeze({ value: 'linked', label: '接続済み', disabled: true }),
  Object.freeze({ value: 'warn', label: '要対応' }),
]);
const pillsTree = (PillRow as any)({ options, value: 'all', onChange: (v: string) => picked.push(v), label: '種類', style: { marginTop: 8 } });
assert.equal(pillsTree.props.horizontal, true);
assert.equal(pillsTree.props.accessibilityRole, 'radiogroup');
assert.equal(pillsTree.props.accessibilityLabel, '種類');
assert.equal(pillsTree.props.contentContainerStyle.paddingVertical, 6);
assert.equal(pillsTree.props.contentContainerStyle.flexDirection, 'row');
const radioTaps = ofType(pillsTree, 'Tap');
assert.equal(radioTaps.length, 3);
assert.deepEqual(radioTaps.map((e) => e.props.accessibilityLabel), ['すべて', '接続済み', '要対応']);
assert.deepEqual(radioTaps.map((e) => e.props.accessibilityRole), ['radio', 'radio', 'radio']);
assert.deepEqual(radioTaps.map((e) => e.props.accessibilityState.checked), [true, false, false]);
assert.deepEqual(radioTaps.map((e) => !!e.props.accessibilityState.disabled), [false, true, false]);
assert.equal(radioTaps[1].props.disabled, true);
assert.equal(!!radioTaps[2].props.disabled, false);
radioTaps[0].props.onPress();
radioTaps[1].props.onPress(); // disabled: ignored even if the handler is invoked directly
radioTaps[2].props.onPress();
assert.deepEqual(picked, ['all', 'warn']);
// Selected pill: ink layer mounted over the wash pill (Android Fabric safe) and invfg words.
const selectedInk = ofType(radioTaps[0], 'View').filter((e) => styleOf(e).backgroundColor === THEMES.light.inv);
assert.equal(selectedInk.length, 1);
assert.equal(styleOf(selectedInk[0]).borderRadius, 22);
assert.equal(ofType(radioTaps[1], 'View').filter((e) => styleOf(e).backgroundColor === THEMES.light.inv).length, 0);
assert.equal(styleOf(textOf(radioTaps[0], 'すべて')!).color, THEMES.light.invfg);
assert.equal(styleOf(textOf(radioTaps[2], '要対応')!).color, THEMES.light.fg);
assert.deepEqual([styleOf(textOf(radioTaps[2], '要対応')!).fontSize, styleOf(textOf(radioTaps[2], '要対応')!).lineHeight], [14, 20]);

// Whole row disabled, and dark theme colours.
picked = [];
const allOff = (PillRow as any)({ options, value: 'warn', onChange: (v: string) => picked.push(v), label: '種類', disabled: true });
const offTaps = ofType(allOff, 'Tap');
assert.equal(offTaps.every((e) => e.props.disabled === true && e.props.accessibilityState.disabled === true), true);
for (const t of offTaps) t.props.onPress();
assert.deepEqual(picked, []);
assert.equal(styleOf(offTaps[0]).opacity, 0.5);
currentTheme = THEMES.dark;
const darkPills = (PillRow as any)({ options, value: 'warn', onChange: noop, label: '種類' });
const darkWarn = ofType(darkPills, 'Tap')[2];
assert.equal(styleOf(textOf(darkWarn, '要対応')!).color, THEMES.dark.invfg);
assert.equal(ofType(darkWarn, 'View').filter((e) => styleOf(e).backgroundColor === THEMES.dark.inv).length, 1);
currentTheme = THEMES.light;

// ---------------------------------------------------------------- CrewPicker: selectable and fixed rows with real faces
const meta = (v: Record<string, unknown>) => ({ 'hermes-bots': v });
const profile = (name: string, extra: Record<string, unknown> = {}) => ({ name, path: `/profiles/${name}`, ...extra });
const alpha = profile('alpha', { display_name: 'アルファ', ui_meta: meta({ title: 'アルファ先生', color: '#E5C98B', outline: Array(48).fill(1.2), shape: 'hana', custom: true }) });
const beta = profile('beta', { display_name: 'ベータ' });
const gamma = profile('gamma');
const profiles = Object.freeze([alpha, beta, gamma]);
const crewPicked: string[] = [];
const crew = (CrewPicker as any)({ profiles, value: 'beta', onChange: (name: string) => crewPicked.push(name), label: '担当者' });
assert.equal(crew.type, 'ScrollView');
assert.equal(crew.props.horizontal, true);
assert.equal(crew.props.showsHorizontalScrollIndicator, false);
assert.equal(crew.props.accessibilityRole, 'radiogroup');
assert.equal(crew.props.accessibilityLabel, '担当者');
assert.deepEqual([crew.props.contentContainerStyle.paddingHorizontal, crew.props.contentContainerStyle.paddingVertical, crew.props.contentContainerStyle.gap], [14, 3, 2]);
assert.equal(styleOf(crew).marginHorizontal, -20);

// displayName picks the saved title first; names stay visible under the 44 dp faces.
assert.equal(displayName(alpha, readBotMeta(alpha)), 'アルファ先生');
const crewTaps = ofType(crew, 'Tap');
assert.equal(crewTaps.length, 3);
assert.deepEqual(crewTaps.map((e) => e.props.accessibilityLabel), ['アルファ先生', 'ベータ', 'gamma']);
assert.deepEqual(crewTaps.map((e) => e.props.accessibilityState.checked), [false, true, false]);
assert.deepEqual(crewTaps.map((e) => !!e.props.accessibilityState.disabled), [false, false, false]);
assert.equal(styleOf(crewTaps[0]).minWidth, 72);
assert.equal(styleOf(crewTaps[0]).borderRadius, 20);
assert.deepEqual([styleOf(textOf(crewTaps[0], 'アルファ先生')!).fontSize, styleOf(textOf(crewTaps[0], 'アルファ先生')!).lineHeight], [13, 18]);
const crewFaces = ofType(crew, 'BotAvatar');
assert.equal(crewFaces.length, 3);
assert.equal(crewFaces[0].props.row, alpha);
assert.deepEqual(crewFaces[0].props.meta, readBotMeta(alpha));
assert.equal(crewFaces[0].props.size, 44);
assert.equal(crewFaces[1].props.size, 44);
// Selected: wash layer + 2.5 dp ink inner frame; others have no frame.
const ring = (tap: El) => ofType(tap, 'View').find((e) => styleOf(e).borderWidth === 2.5);
assert.ok(ring(crewTaps[1]), 'selected profile has the 2.5 dp frame');
assert.deepEqual([styleOf(ring(crewTaps[1])!).borderColor, styleOf(ring(crewTaps[1])!).borderRadius], [THEMES.light.inv, 20]);
assert.equal(ring(crewTaps[0]), undefined);
assert.equal(ring(crewTaps[2]), undefined);
assert.equal(ofType(crewTaps[1], 'View').filter((e) => styleOf(e).backgroundColor === THEMES.light.fill).length >= 1, true);
crewTaps[0].props.onPress();
crewTaps[1].props.onPress();
assert.deepEqual(crewPicked, ['alpha', 'beta']);

// disabled keeps the radio group but blocks every press.
const crewOffPicked: string[] = [];
const crewOff = (CrewPicker as any)({ profiles, value: 'alpha', onChange: (n: string) => crewOffPicked.push(n), disabled: true });
const crewOffTaps = ofType(crewOff, 'Tap');
assert.equal(crewOff.props.accessibilityRole, 'radiogroup');
assert.equal(crewOff.props.accessibilityLabel, '担当', 'default group label');
assert.equal(crewOffTaps.every((e) => e.props.disabled === true && e.props.accessibilityState.disabled === true), true);
for (const t of crewOffTaps) t.props.onPress();
assert.deepEqual(crewOffPicked, []);
assert.equal(styleOf(crewOffTaps[0]).opacity, 0.5);

// No onChange: fixed row (no buttons, selected still visible, real faces still drawn).
const fixed = (CrewPicker as any)({ profiles, value: 'beta' });
assert.equal(fixed.type, 'ScrollView');
assert.equal(fixed.props.accessibilityRole, undefined);
assert.equal(fixed.props.accessibilityLabel, undefined);
assert.equal(ofType(fixed, 'Tap').length, 0, 'fixed row has no pressable items');
assert.equal(ofType(fixed, 'BotAvatar').length, 3);
assert.deepEqual(ofType(fixed, 'Text').map((e) => e.props.children), ['アルファ先生', 'ベータ', 'gamma']);
const fixedBeta = collect(fixed).find((e) => e.type === 'View' && e.props.accessibilityLabel === 'ベータ');
assert.ok(fixedBeta, 'fixed profile is readable');
assert.ok(ring(fixedBeta!), 'fixed row still shows the selected frame');
assert.equal(ring(collect(fixed).find((e) => e.type === 'View' && e.props.accessibilityLabel === 'アルファ先生')!), undefined);

// Multi-select uses W3C role="group" (Android ScrollView throws on legacy accessibilityRole="group").
const crewMultiToggled: string[] = [];
const crewMulti = (CrewPicker as any)({ profiles, values: ['alpha', 'gamma'], onToggle: (n: string) => crewMultiToggled.push(n), label: '保存先' });
assert.equal(crewMulti.props.accessibilityRole, undefined, 'multi-select must not pass invalid Android accessibilityRole="group"');
assert.equal(crewMulti.props.role, 'group');
assert.equal(crewMulti.props.accessibilityLabel, '保存先');
const crewMultiTaps = ofType(crewMulti, 'Tap');
assert.deepEqual(crewMultiTaps.map((e) => [e.props.accessibilityRole, e.props.accessibilityState.checked]), [
  ['checkbox', true],
  ['checkbox', false],
  ['checkbox', true],
]);
crewMultiTaps[1].props.onPress();
assert.deepEqual(crewMultiToggled, ['beta']);

// ---------------------------------------------------------------- SwitchRow: label, description, AppSwitch
const switchCalls: boolean[] = [];
const sw = (SwitchRow as any)({ value: true, onValueChange: (v: boolean) => switchCalls.push(v), label: '通知に内容を表示', description: 'ロック画面にも表示します' });
assert.equal(sw.type, 'View');
const swStyle = styleOf(sw);
assert.deepEqual([swStyle.minHeight, swStyle.paddingVertical, swStyle.flexDirection, swStyle.alignItems, swStyle.gap], [58, 9, 'row', 'center', 12]);
const swLabel = textOf(sw, '通知に内容を表示')!;
assert.deepEqual([styleOf(swLabel).fontSize, styleOf(swLabel).lineHeight, styleOf(swLabel).fontFamily, styleOf(swLabel).color], [16, 22, FONT.regular, THEMES.light.fg]);
const swDesc = textOf(sw, 'ロック画面にも表示します')!;
assert.deepEqual([styleOf(swDesc).fontSize, styleOf(swDesc).lineHeight, styleOf(swDesc).color], [14, 20, THEMES.light.fg2]);
const swControl = ofType(sw, 'AppSwitch')[0];
assert.deepEqual([swControl.props.label, swControl.props.value, swControl.props.disabled], ['通知に内容を表示', true, undefined]);
swControl.props.onValueChange(false);
assert.deepEqual(switchCalls, [false]);
const swOff = (SwitchRow as any)({ value: false, onValueChange: noop, label: '自動で開く', disabled: true });
const swOffControl = ofType(swOff, 'AppSwitch')[0];
assert.deepEqual([swOffControl.props.value, swOffControl.props.disabled, swOffControl.props.label], [false, true, '自動で開く']);
assert.equal(ofType(swOff, 'Text').length, 1, 'no description line when omitted');

// ---------------------------------------------------------------- exports, old parts compatibility, UI-thread guards
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const index = read('../src/components/index.ts');
for (const [names, from] of [
  [['MockPage', 'PageHead', 'PageSlab', 'PageAction', 'MockPageProps'], './MockPage'],
  [['PillRow', 'PillOption', 'PillRowProps'], './PillRow'],
  [['CrewPicker', 'CrewPickerProps'], './CrewPicker'],
  [['SwitchRow', 'SwitchRowProps'], './SwitchRow'],
] as const) {
  const line = index.split('\n').find((l) => l.includes(`from '${from}'`));
  assert.ok(line, `index exports from ${from}`);
  for (const name of names) assert.match(line!, new RegExp(`\\b${name}\\b`), `index exports ${name}`);
}
const parts = read('../src/features/connectors/parts.tsx');
assert.match(parts, /export \{ PageHead, PageSlab, PillRow \} from '\.\.\/\.\.\/components';/);
assert.doesNotMatch(parts, /export function (PageHead|PageSlab|PillRow)\b/, 'old definitions moved to components');
assert.match(parts, /export function Blank\b/, 'other old parts stay');

const pageSource = read('../src/components/MockPage.tsx');
for (const part of ['useAnimatedScrollHandler', 'useAnimatedStyle', 'interpolate', 'KeyboardAvoidingView', 'BottomActionBar', 'useSafeAreaInsets', 'BotAvatar', 'ScrollViewProps', 'refreshControl', 'scrollRef']) {
  assert.ok(pageSource.includes(part), `MockPage has ${part}`);
}
assert.doesNotMatch(pageSource, /\buseState\b|\buseEffect\b|setNativeProps/, 'scroll title runs on the UI thread without JS state');
assert.doesNotMatch(pageSource, /from '\.\.\/components'/, 'no barrel import inside components');
assert.doesNotMatch(read('../src/components/CrewPicker.tsx'), /from '\.\.\/components'/, 'no barrel import inside components');
assert.doesNotMatch(read('../src/components/PillRow.tsx'), /from '\.\.\/components'/, 'no barrel import inside components');
assert.doesNotMatch(read('../src/components/SwitchRow.tsx'), /from '\.\.\/components'/, 'no barrel import inside components');
assert.match(read('../src/components/CrewPicker.tsx'), /from '\.\.\/features\/bots\/BotAvatar'/);
assert.match(read('../src/components/SwitchRow.tsx'), /AppSwitch/);

// Exercise the actual VaultScreen -> CrewPicker path, not a second representation of the owner's face.
const defaultAgent = { ...alpha, name: 'default', is_default: true };
const agents = [defaultAgent, beta];
const react = await import('react');
let tab = 'login';
mock.module('react', () => ({ ...react, useState: (initial: string) =>
  initial === 'login' ? [tab, (next: string) => { tab = next; }] : [initial, noop] }));
mock.module('../src/components', () => ({
  MockPage, CrewPicker, EmptyState: 'EmptyState', PressableRow: 'PressableRow', SegmentedControl: 'SegmentedControl',
}));
mock.module('../src/hermes/client-context', () => ({ useProfiles: () => agents }));
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE_ONLY: false, TEST_PROFILE: 'test' }));
mock.module('../src/features/vault/use-vault', () => ({
  useAllVaults: (names: string[]) => ({
    states: names.map((profile) => ({ profile, data: [], fresh: true, error: null })), connected: true,
  }),
  useVaultSources: () => ({ data: [] }),
}));
mock.module('../src/features/vault/parts', () => ({ VaultIcon: 'VaultIcon' }));
mock.module('../src/features/connectors/icons', () => ({ Icon: 'Icon' }));
mock.module('../src/features/connectors/parts', () => ({
  Blank: 'Blank', Loading: 'Loading', MainButton: 'MainButton', Note: 'Note', Notice: 'Notice',
  SearchField: 'Search', TwoLine: 'TwoLine', spaced: (s: string) => s,
}));
const { VaultScreen } = await import('../src/features/vault/VaultScreen');
let added: unknown, owner: string | undefined;
const renderVault = () => VaultScreen({
  route: { params: { profile: owner } },
  navigation: {
    navigate: (route: string, params: object) => { added = [route, params]; },
    setParams: (p: { profile: string }) => { owner = p.profile; },
  },
} as never);
const all = renderVault();
assert.equal(all.props.who, undefined);
assert.equal(all.props.subtitle, 'すべての保管庫');
const allPicker = collect(all).find(el => el.type === CrewPicker)!;
const ownerOptions = ofType(allPicker, 'Tap');
assert.deepEqual(ownerOptions.map(el => el.props.accessibilityLabel), ['すべて', 'アルファ先生', 'ベータ']);
assert.deepEqual(ownerOptions.map(el => el.props.accessibilityState.checked), [true, false, false]);
all.props.act.onPress();
assert.deepEqual(added, ['VaultItem', { all: true, initialKind: 'login' }]);
ownerOptions[1].props.onPress();
const vault = renderVault();
assert.equal(vault.props.who, defaultAgent);
assert.equal(vault.props.subtitle, 'アルファ先生の保管庫');
const crewOnPaper = collect(vault).find(el => el.type === CrewPicker)!;
assert.deepEqual(crewOnPaper.props.profiles, agents);
const [defaultFace] = ofType(crewOnPaper, 'BotAvatar');
assert.equal(defaultFace.props.row, defaultAgent);
assert.equal(defaultFace.props.size, 44);
assert.deepEqual(defaultFace.props.meta, readBotMeta(defaultAgent));
assert.ok(ring(ofType(crewOnPaper, 'Tap')[1]));
for (const [kind, label] of [['login', 'ログインを追加'], ['payment', 'カードを追加'], ['address', '住所を追加']]) {
  ofType(vault, 'SegmentedControl')[0].props.onChange(kind);
  const page = renderVault();
  assert.equal(page.props.act.label, label);
  page.props.act.onPress();
  assert.deepEqual(added, ['VaultItem', { profile: 'default', initialKind: kind }]);
}
ofType(crewOnPaper, 'Tap')[2].props.onPress();
assert.equal(renderVault().props.who, beta);
ofType(crewOnPaper, 'Tap')[0].props.onPress();
assert.equal(renderVault().props.subtitle, 'すべての保管庫');

const toggled: string[] = [];
const multiple = CrewPicker({ profiles: agents, values: ['beta'], onToggle: (name) => toggled.push(name) });
const choices = ofType(multiple, 'Tap');
assert.deepEqual(choices.map(el => el.props.accessibilityRole), ['checkbox', 'checkbox']);
assert.deepEqual(choices.map(el => el.props.accessibilityState.checked), [false, true]);
assert.ok(ring(choices[1]) && textOf(choices[1], '✓'));
choices[0].props.onPress();
assert.deepEqual(toggled, ['default']);

console.log('OK: MockPage / PageHead / PageSlab / PillRow / CrewPicker / SwitchRow behaviour and compatibility');
