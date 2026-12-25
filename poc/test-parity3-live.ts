/// <reference types="node" />
// bun poc/test-parity3-live.ts — mock parity checks for the work screen, in-app browser chrome/tabs and
// the safe in-app text preview of generated files. No native renderer, network or device required.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { ARTIFACT_PREVIEW_MAX_BYTES, TEXT_PREVIEW_HINT, previewableMime, textPreview } from '../src/features/artifacts/preview';
import { TABULAR_NUMS, THEMES, fontStyle } from '../src/theme/tokens';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const noop = () => {};

// ---------------------------------------------------------------- safe in-app text preview rules
for (const mime of ['text/plain', 'text/plain; charset=utf-8', 'text/markdown', 'text/x-markdown', 'text/csv',
  'text/tab-separated-values', 'text/xml', 'application/xml', 'application/json', 'application/yaml',
  'application/x-yaml', 'application/geo+json', 'application/gpx+xml', 'application/kml+xml']) {
  assert.equal(previewableMime(mime), true, mime);
}
for (const mime of ['', 'image/png', 'image/svg+xml', 'text/html', 'application/xhtml+xml', 'application/pdf',
  'application/octet-stream', 'application/zip', 'application/javascript', 'application/vnd.android.package-archive',
  'video/mp4', 'audio/mpeg']) {
  assert.equal(previewableMime(mime), false, mime);
}
assert.deepEqual(textPreview(new TextEncoder().encode('見出し\r\n本文\ttab'), 'text/markdown'), { ok: true, text: '見出し\n本文\ttab' });
assert.deepEqual(textPreview(new TextEncoder().encode('a\u202Eb\u2066c\u200Ed'), 'text/plain'), { ok: true, text: 'abcd' });
assert.deepEqual(textPreview(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]), 'text/plain'), { ok: true, text: 'a' });
assert.deepEqual(textPreview(new Uint8Array(0), 'text/plain'), { ok: true, text: '' });
{
  const max = new Uint8Array(ARTIFACT_PREVIEW_MAX_BYTES).fill(0x41);
  const ok = textPreview(max, 'text/plain');
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.text.length, ARTIFACT_PREVIEW_MAX_BYTES);
  const tooLarge = textPreview(new Uint8Array(ARTIFACT_PREVIEW_MAX_BYTES + 1).fill(0x41), 'text/plain');
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) assert.equal(tooLarge.code, 'size');
}
for (const bytes of [new Uint8Array([0x61, 0x00, 0x62]), new Uint8Array([0x61, 0x01, 0x62]), new Uint8Array([0x61, 0x7f]),
  new Uint8Array([0xff, 0xfe, 0x61, 0x00]), new Uint8Array([0xfe, 0xff, 0x00, 0x61])]) {
  const binary = textPreview(bytes, 'text/plain');
  assert.equal(binary.ok, false);
  if (!binary.ok) assert.equal(binary.code, 'binary');
}
{
  const invalid = textPreview(new Uint8Array([0xe3, 0x81]), 'text/plain');
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, 'decode');
  const wrongMime = textPreview(new Uint8Array([0x41]), 'image/svg+xml');
  assert.equal(wrongMime.ok, false);
  if (!wrongMime.ok) assert.equal(wrongMime.code, 'mime');
}
assert.match(TEXT_PREVIEW_HINT, /保存/);

// The preview is plain selectable Text only: never Markdown/WebView/external execution, and the sheet heading is
// the file's own name rather than a generic title.
{
  const source = read('../src/features/artifacts/Artifacts.tsx');
  assert.ok(source.includes('textPreview(raw, file.mime)'));
  assert.ok(source.includes('title={name}'));
  assert.ok(source.includes('{preview.name}'));
  assert.ok(source.includes('selectable'));
  assert.doesNotMatch(source, /title="ファイル"/);
  assert.match(source, /const covered = useLockCovered\(\)/);
  assert.match(source, /!covered && preview && <TextPreview/);
  const previewFn = source.slice(source.indexOf('function TextPreview'));
  assert.ok(previewFn.length > 0);
  assert.doesNotMatch(previewFn, /\bWebView\b|\bMarkdown\b|\bLinking\b|WebBrowser|openURL|dangerouslySetInnerHTML/);
  const openAction = source.indexOf("else if (action === '開く') {");
  const external = source.indexOf('await openExternal(file, signal)');
  assert.ok(openAction > 0 && external > openAction, 'text opening stays in-app before the explicit external action');
}

// The work screen unifies the mock's order: state, description, previous operations, 会話を見る, 引き継ぐ.
{
  const source = read('../src/features/computer/ComputerLive.tsx');
  assert.match(source, /これまでの操作/);
  assert.doesNotMatch(source, /最近の操作/);
}

// ---------------------------------------------------------------- render helpers with mocked native modules
let slots: any[] = [];
let cursor = 0;
function useState(initial: any) {
  const i = cursor++;
  if (!(i in slots)) slots[i] = initial;
  return [slots[i], (value: any) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
}
const react = await import('react');
mock.module('react', () => ({ ...react, default: (react as any).default ?? react, useState, useEffect: noop,
  useRef: (initial: any) => ({ current: initial }) }));
mock.module('react-native', () => ({
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', Modal: 'Modal', Keyboard: { dismiss: noop },
  useWindowDimensions: () => ({ width: 412, height: 892, fontScale: 1 }),
  AccessibilityInfo: { announceForAccessibility: noop },
  StyleSheet: { absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }, hairlineWidth: 1 },
  Easing: { inOut: (value: any) => value },
  Animated: {
    Value: class { constructor(public v = 0) {} setValue(value: number) { this.v = value; } interpolate() { return 0; } },
    View: 'AnimatedView', timing: () => ({ start: noop, stop: noop }), sequence: () => ({}), loop: () => ({ start: noop, stop: noop }),
  },
}));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: THEMES.light }), fontStyle, TABULAR_NUMS, agentSurface: () => '#FAFAFA' }));
for (const [name, icon] of Object.entries({
  check: 'CheckIcon', 'chevron-left': 'ChevronLeftIcon', 'chevron-right': 'ChevronRightIcon', 'circle-alert': 'CircleAlertIcon',
  download: 'DownloadIcon', globe: 'GlobeIcon', info: 'InfoIcon', lock: 'LockIcon', 'rotate-cw': 'RotateCwIcon', square: 'SquareIcon',
  x: 'XIcon', ellipsis: 'EllipsisIcon', hand: 'HandIcon', keyboard: 'KeyboardIcon', 'maximize-2': 'Maximize2Icon',
  'message-circle': 'MessageCircleIcon', minus: 'MinusIcon', power: 'PowerIcon', touchpad: 'TouchpadIcon', 'touchpad-off': 'TouchpadOffIcon',
  'wifi-off': 'WifiOffIcon', 'zoom-in': 'ZoomInIcon', 'zoom-out': 'ZoomOutIcon',
})) mock.module(`lucide-react-native/icons/${name}`, () => ({ default: icon }));
mock.module('lucide-react-native', () => ({
  Check: 'CheckIcon', ChevronLeft: 'ChevronLeftIcon', ChevronRight: 'ChevronRightIcon', CircleAlert: 'CircleAlertIcon',
  Download: 'DownloadIcon', Globe: 'GlobeIcon', Info: 'InfoIcon', Lock: 'LockIcon', RotateCw: 'RotateCwIcon',
  Square: 'SquareIcon', X: 'XIcon',
}));

const Tap = ({ children, ...rest }: any) => ({ type: 'Tap', props: { ...rest, children } });
mock.module('../src/components', () => ({
  AppIcon: 'AppIcon', Spinner: 'Spinner', StatusDot: 'StatusDot', HEADER_GAP: 62, useReducedMotion: () => false,
  Tap,
  HeaderCircleButton: ({ label, onPress }: any) => ({ type: 'HeaderCircleButton', props: { label, onPress } }),
  BottomSheet: ({ visible, title, children }: any) => visible === false ? null : ({ type: 'BottomSheet', props: { title, visible, children } }),
  EmptyState: ({ title, body, children }: any) => ({ type: 'EmptyState', props: { title, body, children } }),
  FieldNote: ({ children }: any) => ({ type: 'FieldNote', props: { children } }),
  PressableRow: ({ children, ...rest }: any) => ({ type: 'PressableRow', props: { ...rest, children } }),
  PrimaryButton: ({ label, ...rest }: any) => ({ type: 'PrimaryButton', props: { label, ...rest } }),
  TextField: ({ label, ...rest }: any) => ({ type: 'TextField', props: { label, ...rest } }),
  ConfirmDialog: ({ visible, children }: any) => visible ? ({ type: 'ConfirmDialog', props: { children } }) : null,
  FloatingPopover: ({ visible, children }: any) => visible ? ({ type: 'FloatingPopover', props: { children } }) : null,
}));
mock.module('../src/features/chat/parts', () => ({
  PopRow: ({ label, onPress }: any) => ({ type: 'PopRow', props: { label, onPress } }),
  RoundRow: ({ children, ...rest }: any) => ({ type: 'RoundRow', props: { ...rest, children } }),
}));
mock.module('../src/features/browser/bridge', () => ({ openPreviewCard: () => null }));
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE: 'test', TEST_PROFILE_ONLY: false }));
mock.module('../src/features/computer/display-logic', () => ({
  displayStatusLine: ({ botName, mode }: any) => mode === 'bot' ? `${botName}が操作中` : mode === 'you' ? '手動で操作中' : '画面はオフです',
}));
mock.module('../src/features/computer/display-ui', () => ({
  DisplayKeys: 'DisplayKeys', Pulse: 'Pulse', Tool: ({ label }: any) => ({ type: 'Tool', props: { label } }),
}));
mock.module('../src/features/computer/DisplaySurface', () => ({ DisplaySurface: 'DisplaySurface' }));
mock.module('../src/features/computer/Trackpad', () => ({ Trackpad: 'Trackpad' }));
mock.module('../src/features/bots/avatar-draft', () => ({ agentFaceColor: () => '#7ABADC' }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: 'BotAvatar' }));
mock.module('../src/features/bots/use-bot', () => ({ useBot: () => ({ row: {}, meta: { color: '#7ABADC' }, name: 'レン', tag: '', face: 'round' }) }));
mock.module('../src/features/live/live-panel', () => ({ PIP_HEIGHT: 104 }));

type El = { type: any; props: any };
function collect(node: any, out: El[] = []): El[] {
  if (Array.isArray(node)) { for (const n of node) collect(n, out); return out; }
  if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return out;
  if (typeof node !== 'object' || !('props' in node)) return out;
  out.push(node);
  if (typeof node.type === 'function') { collect(node.type(node.props), out); return out; }
  if (node.props) for (const key of ['children']) if (node.props[key] != null) collect(node.props[key], out);
  return out;
}
const textValues = (tree: any) => collect(tree).filter(e => e.type === 'Text')
  .flatMap(e => Array.isArray(e.props.children) ? e.props.children : [e.props.children])
  .filter((v: any) => typeof v === 'string');
const findElement = (node: any, name: string): any => {
  if (Array.isArray(node)) { for (const n of node) { const hit = findElement(n, name); if (hit) return hit; } return null; }
  if (!node || typeof node !== 'object') return null;
  if (typeof node.type === 'function' && node.type.name === name) return node;
  if (node.props) for (const key of ['children']) { const hit = findElement(node.props[key], name); if (hit) return hit; }
  return null;
};

const { BrowserBar, BrowserHeader, TabSheet } = await import('../src/features/browser/BrowserChrome');
const { ComputerLive } = await import('../src/features/computer/ComputerLive');

// ---------------------------------------------------------------- browser header: title / acting state / stop-resume
const tab = { id: 't1', sessionId: 's', requestedUrl: 'https://shop.moon.example/', url: 'https://shop.moon.example/path',
  label: 'shop', title: '月面便の通販', loading: false, canGoBack: true, canGoForward: false, error: null,
  createdAt: 1, lastUsedAt: 2 };
const renderHeader = (patch: Record<string, unknown> = {}) => {
  cursor = 0; slots = [];
  return BrowserHeader({ tab, visible: true, paused: false, onMinimize: noop, onToggleAct: noop, ...patch } as any);
};
{
  const acting = renderHeader({ acting: 'クリック中' });
  const texts = textValues(acting);
  assert.ok(texts.includes('操作中 · クリック中'));
  assert.ok(texts.includes('月面便の通販'));
  const stop = collect(acting).find(e => e.type === 'Tap' && e.props.accessibilityLabel === 'エージェントの操作を停止');
  assert.ok(stop, 'stop button while acting');
  assert.ok(textValues(stop).includes('停止'));
  const icon = collect(stop).find(e => e.type === 'AppIcon');
  assert.equal(icon?.props.name, 'pause');

  const paused = renderHeader({ paused: true });
  assert.ok(textValues(paused).includes('自動操作を停止中'));
  const resume = collect(paused).find(e => e.type === 'Tap' && e.props.accessibilityLabel === 'エージェントの操作を再開');
  assert.ok(resume, 'resume button while paused');
  assert.ok(textValues(resume).includes('再開'));
  assert.equal(collect(resume).find(e => e.type === 'AppIcon')?.props.name, 'play');

  const idle = renderHeader();
  assert.ok(textValues(idle).includes('月面便の通販'));
  assert.equal(collect(idle).some(e => e.type === 'Tap' && /^エージェントの操作を/.test(e.props.accessibilityLabel ?? '')), false);
}

// ---------------------------------------------------------------- browser bar: URL, navigation, tabs, menu placement
const barProps = { tab, visible: true, expanded: false, count: 2, progress: 0.4, started: true, back: noop, forward: noop,
  stop: noop, reload: noop, copy: noop, openExternal: noop, confirmClear: noop, clearDisabled: false, showTabs: noop };
{
  cursor = 0; slots = [];
  const bar = BrowserBar(barProps as any);
  const labels = collect(bar).filter(e => e.type === 'Tap').map(e => e.props.accessibilityLabel);
  assert.deepEqual(labels.slice(0, 6), ['前のページ', '次のページ', 'URL をコピー、shop.moon.example', '再読み込み', 'タブ一覧、2枚', 'ブラウザメニュー']);
  const back = collect(bar).find(e => e.type === 'Tap' && e.props.accessibilityLabel === '前のページ');
  assert.equal(back?.props.disabled, false);

  const forwardDisabled = renderBarWith({ tab: { ...tab, canGoForward: false } });
  assert.equal(collect(forwardDisabled).find(e => e.type === 'Tap' && e.props.accessibilityLabel === '次のページ')?.props.disabled, true);

  // Loading swaps reload for stop and shows progress in the bar.
  const loading = renderBarWith({ tab: { ...tab, loading: true }, progress: 0.5 });
  assert.ok(collect(loading).some(e => e.type === 'Tap' && e.props.accessibilityLabel === '停止'));
  assert.ok(collect(loading).some(e => e.type === 'View' && e.props.style?.width === '50%'));

  // Menu lists only real actions (no fake download item) and is reachable from the bar.
  const menuButton = collect(bar).find(e => e.type === 'Tap' && e.props.accessibilityLabel === 'ブラウザメニュー');
  assert.ok(menuButton);
  menuButton.props.onPress();
  cursor = 0;
  const opened = BrowserBar(barProps as any);
  const sheet = collect(opened).find(e => e.type === 'BottomSheet');
  assert.ok(sheet, 'menu sheet opens');
  assert.equal(sheet.props.title, 'ブラウザメニュー');
  assert.deepEqual(collect(sheet).filter(e => e.type === 'PopRow').map(e => e.props.label),
    ['URL をコピー', '外部ブラウザで開く', 'このタブを閉じる']);
  assert.ok(textValues(sheet).includes('ブラウザデータを消去'));
  assert.equal(JSON.stringify(opened).includes('ファイルのダウンロードを試す'), false);
}
function renderBarWith(patch: Record<string, unknown>) {
  cursor = 0; slots = [];
  return BrowserBar({ ...barProps, ...patch } as any);
}
// Undo the menu state from the previous block so the later renders start closed.
slots = [];

// ---------------------------------------------------------------- tab sheet: existing tabs first, new URL input secondary
{
  const weather = { ...tab, id: 't2', requestedUrl: 'https://weather.moon.example/', url: 'https://weather.moon.example/',
    label: 'weather', title: '金曜の月面の天気', canGoBack: false };
  const sheetProps = { sessionId: 's', tabs: [tab, weather], active: 't1', visible: true, onClose: noop };
  cursor = 0; slots = [];
  let sheet = TabSheet(sheetProps as any);
  let flat = collect(sheet);
  assert.equal(flat.find(e => e.type === 'BottomSheet')?.props.title, '2枚のタブ');
  const rows = flat.filter(e => e.type === 'PressableRow');
  assert.deepEqual(rows.map(e => e.props.accessibilityLabel), ['月面便の通販、shop.moon.example', '金曜の月面の天気、weather.moon.example']);
  assert.equal(rows[0].props.accessibilityState.selected, true);
  const scroll = flat.find(e => e.type === 'ScrollView');
  const children = [scroll.props.children].flat(Infinity).filter(Boolean);
  assert.equal(children[0].type, 'View', 'existing tab list comes first');
  const add = flat.find(e => e.type === 'Tap' && e.props.accessibilityLabel === '新しいタブを開く');
  assert.ok(add, 'new tab control stays as secondary action');
  assert.ok(flat.indexOf(add!) > flat.indexOf(rows[rows.length - 1]), 'new tab control sits after the existing tabs');

  add!.props.onPress();
  cursor = 0;
  sheet = TabSheet(sheetProps as any);
  flat = collect(sheet);
  const input = flat.find(e => e.type === 'TextField');
  const rowsAfter = flat.filter(e => e.type === 'PressableRow');
  assert.equal(rowsAfter.length, 2);
  assert.ok(input, 'new URL input opens below the list');
  assert.equal(input!.props.label, '新しいタブの URL');
  assert.ok(flat.indexOf(input!) > flat.indexOf(rowsAfter[rowsAfter.length - 1]), 'URL input is after the existing tabs');
  assert.equal(flat.some(e => e.type === 'Tap' && e.props.accessibilityLabel === '新しいタブを開く'), false);

  // Empty state keeps the list area first and the new-tab control below it.
  cursor = 0; slots = [];
  const empty = TabSheet({ ...sheetProps, tabs: [] } as any);
  const emptyFlat = collect(empty);
  const emptyState = emptyFlat.find(e => e.type === 'EmptyState');
  const emptyAdd = emptyFlat.find(e => e.type === 'Tap' && e.props.accessibilityLabel === '新しいタブを開く');
  assert.ok(emptyState && emptyAdd);
  assert.ok(emptyFlat.indexOf(emptyAdd!) > emptyFlat.indexOf(emptyState!), 'new tab control is secondary in the empty state');
}

// ---------------------------------------------------------------- work screen: state, description, history, chat, take over
function makeViewer(overrides: Record<string, unknown> = {}) {
  return { profile: 'p', botName: 'レン', client: {}, status: undefined, statusKnown: true, statusFailed: false,
    mode: 'bot', running: true, human: false, holding: false, restricted: false, unavailable: false, off: false,
    live: true, lost: '', busy: false, notice: '', confirm: false, setConfirm: noop, thumb: undefined, zoom: 1,
    mods: { ctrl: false, alt: false }, recent: [], label: '', title: 'レンのデスクトップ',
    detail: '操作を引き継ぐと、画面に入力できます。', url: '', source: null, web: { current: null }, onMessage: noop,
    takeOver: noop, handBack: noop, start: noop, stop: noop, reconnect: noop, openKeyboard: noop, control: noop,
    inject: noop, sendKey: noop, toggleModifier: noop, toggleZoom: noop, ...overrides };
}
{
  cursor = 0; slots = [];
  const tree = ComputerLive({ viewer: makeViewer({ mode: 'bot', live: true, recent: [
    { key: 'computer-use-start', text: '画面を操作しています。', at: 10 },
    { key: 'display-start', text: '画面を起動しました', at: 9 },
  ] }) as any, profile: 'p', botName: 'レン', mode: 'full', onOpenChat: noop, keyboard: 0, bottomInset: 0 } as any);
  const panelEl = findElement(tree, 'StatePanel');
  assert.ok(panelEl, 'StatePanel rendered');
  const panelTexts = textValues(panelEl.type(panelEl.props));
  const order = ['レンが操作中', 'いつでも操作を引き継げます。引き継ぎ中、レンは待機します。', 'これまでの操作',
    '画面を操作しています。', '会話を見る', '引き継ぐ'];
  let last = -1;
  for (const item of order) {
    const at = panelTexts.indexOf(item);
    assert.ok(at > last, `${item} in mock order`);
    last = at;
  }
}
{
  cursor = 0; slots = [];
  const tree = ComputerLive({ viewer: makeViewer({ mode: 'you', live: true, zoom: 2 }) as any, profile: 'p', botName: 'レン',
    mode: 'full', onOpenChat: noop, canFinish: true, onFinish: noop, keyboard: 0, bottomInset: 0 } as any);
  const panelEl = findElement(tree, 'ManualPanel');
  assert.ok(panelEl, 'ManualPanel rendered');
  cursor = 0;
  const panelTexts = textValues(panelEl.type(panelEl.props));
  const order = ['パッド', 'キーボード', 'ズームを戻す', 'レンに戻す', '完了して続きを依頼'];
  let last = -1;
  for (const item of order) {
    const at = panelTexts.indexOf(item);
    assert.ok(at > last, `${item} in manual order`);
    last = at;
  }
}

console.log('parity3 live/browser/artifact tests passed');
