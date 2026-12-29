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
  getPrefs: () => ({}), usePrefs: () => ({ hiddenModels: [], hiddenProviders: [] }),
}));
mock.module('../src/features/chat/parts', () => ({ ChatIcon: noop, joinName: noop, useSettled: noop }));
mock.module('../src/features/chat/thread/ChatBanner', () => ({ InlineNotice: noop }));
mock.module('../src/features/chat/thread/format', () => ({ friendlyError: String }));
mock.module('../src/features/chat/default-model', () => ({ saveDefaultModel: assert.fail }));
mock.module('../src/features/groups/group-parts', () => ({ SheetRow: noop }));
mock.module('../src/features/connectors/parts', () => ({ SearchField: noop }));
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
    /** The checked model rows as { model, provider }, then the checked reset row. */
    checked: () => render().flatMap(p => p.accessibilityRole === 'radiogroup' && providers.some(x => x.name === p.accessibilityLabel)
      ? propsOf(p.children).filter(c => c.checked).map(() => ({ model, provider: p.accessibilityLabel }))
      : p.checked && /既定に戻す$/.test(p.title) ? [p.title] : []),
    select: (provider: string) => propsOf(render().find(p => p.accessibilityRole === 'radiogroup' && p.accessibilityLabel === provider)!.children)
      .find(p => typeof p.checked === 'boolean').onPress(),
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
assert.deepEqual(picker.checked(), ['アプリの既定に戻す']);
picker.close(); edit.close(); detail.close();

// 使う範囲 and 高速化 belong to a chat's /model only; app scope and plain bot pickers do not have them.
const nav: string[] = [];
const navigation = { goBack: () => nav.push('back'), isFocused: () => true, navigate: noop };
function open(params: any) {
  const chatPicker = mount((p: any) => ModelPickerScreen({ ...p, navigation }), params);
  const tree = () => chatPicker.render();
  return {
    ...chatPicker,
    fast: () => tree().some(p => typeof p.chat === 'object' && p.chat !== null && 'modelKey' in p),
    scopes: () => propsOf(tree().find(p => p.accessibilityLabel === '使う範囲')?.children).filter(p => 'checked' in p),
  };
}
for (const params of [{ scope: 'app' }, { scope: 'bot', profile }, { scope: 'session', profile }]) {
  const p = open(params);
  assert.deepEqual([p.scopes().length, p.fast()], [0, false], JSON.stringify(params));
  p.close();
}
saved = original;
const main = open({ scope: 'bot', profile, chat: { profile } });
assert.equal(main.fast(), true); // draft: the row is there, disabled
assert.deepEqual(main.scopes().map(p => [p.title, p.checked, p.disabled]), [['この会話だけ', false, true], ['test2の既定を変える', true, false]]);
assert.match(main.scopes()[0].hint, /メインチャットは、いつも/);
main.close();

// A side chat: この会話だけ switches that conversation and returns to it; the default moves both.
const { setSessionModelSwitch } = await import('../src/features/chat/session-model-handoff');
const switches: string[] = [];
let switchOk = true;
const sideParams = { scope: 'session', profile, chat: { profile, sessionId: 'side-1' }, currentModel: model, currentProvider: 'other' };
setSessionModelSwitch(async (m, p) => { switches.push(`${p}/${m}`); return switchOk; });
let side = open(sideParams);
side.render();
await Bun.sleep(0);
assert.equal(side.fast(), true);
assert.deepEqual(side.scopes().map(p => [p.title, p.checked, p.disabled]), [['この会話だけ', true, false], ['test2の既定を変える', false, false]]);
assert.deepEqual(side.checked(), [switched], "the conversation's own model");
writes.length = 0;
await side.select('anthropic');
assert.deepEqual([switches.splice(0), writes, nav.splice(0)], [[`anthropic/${model}`], [], ['back']]);
side.close();
setSessionModelSwitch(async (m, p) => { switches.push(`${p}/${m}`); return switchOk; });
side = open(sideParams);
side.render();
await Bun.sleep(0);
side.scopes()[1].onPress();
assert.deepEqual(side.scopes().map(p => p.checked), [false, true]);
await Bun.sleep(0);
assert.equal(side.fast(), false, '高速化 is a conversation setting');
assert.deepEqual(side.checked(), [original], "the Agent's default");
await side.select('other');
assert.deepEqual(writes, [{ name: profile, ...switched }]);
assert.deepEqual(switches.splice(0), [`other/${model}`], 'the open conversation moves with it');
assert.deepEqual(nav, []);
switchOk = false;
await side.select('anthropic');
assert.equal(writes.length, 2);
assert(side.render().some(p => p.message === 'test2の既定は変更しました。この会話のモデルは変更できませんでした'));
side.close();

// コマンドの承認 on the Agent's page: 確認しない requires confirmation and the existing device authorization.
const { ApprovalRow } = await import('../src/features/bots/ApprovalRow');
const said: string[] = [];
const controls = mount(() => ApprovalRow({ profile, agentName: 'ルナ', connected: true, notify: (t: string) => said.push(t) }));
const rowNow = () => controls.render().find(p => p.label === 'コマンドの承認');
assert.equal(rowNow().onPress, undefined, 'nothing to change before the read');
await Bun.sleep(0);
assert.equal(rowNow().value, '必要なときだけ');
rowNow().onPress();
const chooseOff = () => controls.render().find(p => p.accessibilityLabel?.startsWith('確認しない、')).onPress();
const dialog = () => controls.render().find(p => p.confirmLabel === '確認しない');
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
assert.equal(rowNow().value, '確認しない');
assert.deepEqual(said, ['「確認しない」に変更しました']);
controls.close();
console.log('Bot model selection, scope, confirmation, reload, fallback and command approval passed');
