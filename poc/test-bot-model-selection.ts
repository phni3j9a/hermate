// bun poc/test-bot-model-selection.ts — drive the real picker, options cache and Bot screens without native views.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { resolveBotModel } from '../src/features/chat/logic/bot-model';

const profile = 'test2', model = 'claude-opus-5-5';
const row = { name: profile, model: '', provider: '' };
const providers = ['other', 'anthropic'].map(slug => ({ name: slug, slug, models: [model] }));
const original = { model, provider: 'anthropic' };
const switched = { model, provider: 'other' };
const empty = { providers, model: '  ', provider: '', ready: true, error: null };
const pin = { default: ' ' + model, provider: 'anthropic ' };
assert.deepEqual(resolveBotModel(empty, switched, pin).choice, original);
assert.deepEqual(resolveBotModel({ ...empty, ...switched }, row, pin).choice, switched);
assert.deepEqual(resolveBotModel(empty, original).choice, original);
assert.equal(resolveBotModel({ ...empty, model }, { model: 'different', provider: 'other' }).choice?.provider, '');
assert.equal(resolveBotModel(empty, { model: ' ', provider: ' ' }).state, 'unset');

let saved = original, failOptions = false, failList = false, guarded = false;
const writes: any[] = [];
let approval = 'smart', authorized = false, authRequests = 0;
const approvalWrites: any[] = [];
const client = {
  async readRpc(method: string, params: any) {
    if (method === 'config.get') return { value: params.key === 'approvals.mode' ? approval : 'medium' };
    if (method === 'profiles.describe') {
      assert.deepEqual(params, { name: profile });
      return { name: profile, model: { default: saved.model, provider: saved.provider } };
    }
    assert.equal(method, 'model.options');
    assert.deepEqual(params, { profile });
    if (failOptions) throw Error('offline');
    return { providers, ...saved };
  },
  async writeRpc(method: string, params: any) {
    if (method === 'config.set') {
      approvalWrites.push(params);
      approval = params.value;
      return {};
    }
    assert.equal(method, 'profiles.configure');
    writes.push(params);
    if (guarded && !params.confirm_expensive_model) return { confirm_required: true };
    saved = { model: params.model, provider: params.provider };
    return { applied: { model: true } };
  },
  async refreshProfiles() {
    if (failList) throw Error('unavailable');
    return [row];
  },
  onEvent: () => noop,
  getSnapshot: () => ({ devAttach: false }),
  async requestJson() { throw Error('No HTTP session'); },
};

const noop = () => {};
const react = await import('react');
// Independent hook slots per mount. Props and client stay constant for the lifetime of each mount.
let slots: any[], cursor: number;
function useState(initial: any) {
  const state = slots, i = cursor++;
  if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
  return [state[i], (v: any) => { state[i] = typeof v === 'function' ? v(state[i]) : v; }];
}
let cleanups: Function[];
mock.module('react', () => ({
  ...react, useState, useRef: (current: any) => useState({ current })[0], useCallback: (fn: Function) => fn,
  useMemo: (fn: Function) => fn(),
  useSyncExternalStore: (_: any, read: Function) => read(),
  useEffect: (fn: Function) => {
    const i = cursor++;
    if (!(i in slots)) { slots[i] = true; cleanups.push(fn() || noop); }
  },
}));
mock.module('../src/features/lock/use-step-up', () => ({
  useStepUp: () => async () => { authRequests++; return authorized; },
}));
mock.module('react-native', () => ({
  View: noop, ScrollView: noop, Text: noop, FlatList: noop, KeyboardAvoidingView: noop, useWindowDimensions: () => ({ width: 390 }),
}));
mock.module('@react-navigation/native', () => ({ useFocusEffect: noop }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), fontStyle: noop, agentSurface: () => 'transparent' }));
mock.module('../src/components', () => ({
  Card: noop, ConfirmDialog: noop, HeaderBack: noop, PillButton: noop, PressableRow: noop, ScreenHeader: noop,
  Separator: noop, Spinner: noop, Tap: noop, useHeaderPad: noop, AppIcon: noop, AppSwitch: noop, FloatingPopover: noop, BotFace: noop, BottomSheet: noop,
  BrandMark: noop, hapticSelection: noop, FieldNote: noop, HeaderCircleButton: noop, TextField: noop, faceOf: noop, EmptyState: noop,
  useKeyboardHeight: () => 0, SegmentedControl: noop, PrimaryButton: noop, SwitchRow: noop,
}));
mock.module('../src/hermes/client-context', () => ({
  useAuthState: () => ({ state: 'connected' }), useHermesClient: () => client, useProfiles: () => [row],
}));
mock.module('../src/storage/prefs-store', () => ({
  getPrefs: () => ({ pinnedTabs: ['home', 'today', 'board'] }),
  usePrefs: () => ({ hiddenModels: [], hiddenProviders: [] }), isFavoriteModel: noop,
}));
mock.module('../src/features/chat/parts', () => ({ ChatIcon: noop, joinName: noop, StarToggle: noop, useSettled: noop }));
mock.module('../src/features/chat/thread/ChatBanner', () => ({ InlineNotice: noop }));
mock.module('../src/features/chat/thread/format', () => ({ friendlyError: String }));
mock.module('../src/features/chat/default-model', () => ({ saveDefaultModel: assert.fail }));
mock.module('../src/features/groups/group-parts', () => ({ SheetRow: noop }));
mock.module('expo-constants', () => ({ default: { expoConfig: { extra: { pushEnabled: true } } } }));
mock.module('../src/features/notifications/use-push', () => ({ syncBotMutes: noop }));
mock.module('../src/features/bots/BotAvatar', () => ({ BotAvatar: noop }));
mock.module('../src/features/agent-world/react', () => ({
  WorldSceneLayer: noop, useAgentWorldFocus: () => true, useAgentWorld: () => ({ world: { mates: [] }, invalidate: noop }),
}));
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: noop }));
mock.module('../src/features/bots/bot-parts', () => ({
  AreaField: noop, CardRow: noop, EffortRow: noop, EffortSlider: noop, HeaderAction: noop, QuietAction: noop,
  PaperHeading: noop, NoticeBar: noop, randomFace: noop,
}));
mock.module('../src/features/bots/bot-actions', () => ({ guardMessage: noop, useBotActions: () => ({}) }));
mock.module('../src/features/bots/BotMenuSheet', () => ({ DeleteBotDialog: noop, ProfileDeletePendingDialog: noop, FolderSheet: noop, BotDetailMenu: noop }));
mock.module('../src/features/bots/Toast', () => ({ useToast: () => ({}) }));
mock.module('../src/features/bots/bots-store', () => ({
  updateBotsLocal: noop, useBotsLocal: () => ({ notify: {}, seen: {}, sessionSeen: {}, folders: [] }), useRosterStatus: () => ({}),
}));

const { ModelPickerScreen } = await import('../src/features/chat/ModelPickerScreen');
const { BotDetailScreen } = await import('../src/features/bots/BotDetailScreen');
const { BotEditScreen } = await import('../src/features/bots/BotEditScreen');
function propsOf(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(propsOf);
  return node?.props ? [node.props, ...propsOf(node.props.children)] : [];
}
function mount(screen: Function, params: any = { scope: 'bot', profile }) {
  const state: any[] = [], effects: Function[] = [];
  function render() {
    slots = state; cleanups = effects; cursor = 0;
    const root = screen({ route: { params } });
    return propsOf(screen === BotEditScreen ? root.type(root.props) : root);
  }
  return {
    render, close: () => effects.forEach(f => f()),
    current: () => {
      const card = render().find(p => p.label === 'モデル');
      return { model: card.value, provider: card.note };
    },
    checked: () => render().filter(p => p.checked).map(p => p.star?.props.model ?? p.title),
    select: (provider: string) => render().find(p => p.star?.props.model.provider === provider).onPress(),
  };
}

failOptions = true;
const edit = mount(BotEditScreen);
edit.render();
let picker = mount(ModelPickerScreen);
assert.deepEqual(picker.checked(), []); // first render before the read
assert.deepEqual(picker.checked(), []); // still loading
await Bun.sleep(0);
assert.deepEqual(edit.current(), original); // profiles.describe despite model.options failure
assert.deepEqual(picker.checked(), []); // error is not "unset"
failOptions = false;
await picker.render().find(p => p.label === '再読み込み').onPress();
assert.deepEqual(picker.checked(), [original]);
const detail = mount(BotDetailScreen);
detail.render();
await Bun.sleep(0);
assert.deepEqual(detail.current(), original);

guarded = true;
await picker.select('other');
assert.deepEqual(picker.checked(), [original]);
picker.render().find(p => p.confirmLabel === '変更').onConfirm();
assert.deepEqual(picker.checked(), [switched]);
await Bun.sleep(0);
assert.deepEqual(writes, [{ name: profile, ...switched }, { name: profile, ...switched, confirm_expensive_model: true }]);
assert.deepEqual(picker.checked(), [switched]);
assert.deepEqual(edit.current(), switched); // the old describe snapshot cannot win
assert.deepEqual(detail.current(), switched);
picker.close();
picker = mount(ModelPickerScreen);
picker.render();
await Bun.sleep(0);
assert.deepEqual(picker.checked(), [switched]);

guarded = false;
failOptions = failList = true;
await picker.select('anthropic');
assert.deepEqual(picker.checked(), [original]);
assert(picker.render().some(p => p.message?.includes('保存しました')));
assert.deepEqual(detail.current(), original);
assert.deepEqual(edit.current(), original);
picker.close();
picker = mount(ModelPickerScreen);
picker.render();
await Bun.sleep(0);
assert.deepEqual(picker.checked(), [original]); // cached successful write, not the former selection
failOptions = false;
saved = { model: '', provider: '' };
await picker.render().find(p => p.label === '再読み込み').onPress();
assert.deepEqual(picker.checked(), ['アプリの既定に合わせる']);
picker.close(); edit.close(); detail.close();

// Fast/Approve card: only a chat's /model carries chat context; app scope and plain bot pickers do not.
function showsControls(params: any) {
  const controlPicker = mount(ModelPickerScreen, params);
  const tree = controlPicker.render();
  const shown = tree.some(p => p && typeof p.chat === 'object' && p.chat !== null && 'agentName' in p && 'connected' in p);
  controlPicker.close();
  return shown;
}
assert.equal(showsControls({ scope: 'app' }), false);
assert.equal(showsControls({ scope: 'bot', profile }), false);
assert.equal(showsControls({ scope: 'session', profile }), false);
assert.equal(showsControls({ scope: 'bot', profile, chat: { profile } }), true); // draft: card shown, Fast disabled
assert.equal(showsControls({ scope: 'session', profile, chat: { profile, sessionId: 'side-1' } }), true);
assert.equal(showsControls({ scope: 'bot', profile, chat: { profile, draft: true } }), true);
// Off requires confirmation and the existing device authorization, even for a draft.
const { ModelControlsCard } = await import('../src/features/chat/ModelControlsCard');
const controls = mount(() => ModelControlsCard({ chat: { profile, draft: true }, agentName: 'ルナ', connected: true }));
controls.render();
await Bun.sleep(0);
const chooseOff = () => controls.render().find(p => p.accessibilityLabel?.startsWith('Off、')).onPress();
const dialog = () => controls.render().find(p => p.confirmLabel === 'オフにする');
chooseOff();
assert.equal(dialog().visible, true);
dialog().onCancel();
assert.equal(authRequests, 0);
chooseOff();
dialog().onConfirm();
await Bun.sleep(0);
assert.equal(authRequests, 1);
assert.deepEqual(approvalWrites, []);
authorized = true;
chooseOff();
dialog().onConfirm();
await Bun.sleep(0);
assert.deepEqual(approvalWrites, [{ key: 'approvals.mode', value: 'off', profile }]);
assert(controls.render().some(p => p.accessibilityLabel?.endsWith('、Off')));
controls.close();
console.log('Bot model selection, confirmation, reload and fallback passed');
