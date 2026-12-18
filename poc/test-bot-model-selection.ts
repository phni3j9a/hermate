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
const writes: any[] = [], configWrites: any[] = [];
let currentReasoning = 'medium';
const client = {
  async readRpc(method: string, params: any) {
    if (method === 'config.get') {
      assert.equal(params.key, 'reasoning');
      return { value: currentReasoning };
    }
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
      configWrites.push(params);
      currentReasoning = params.value;
      return { key: 'reasoning', value: params.value, scope: params.scope };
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
  useSyncExternalStore: (_: any, read: Function) => read(),
  useEffect: (fn: Function) => {
    const i = cursor++;
    if (!(i in slots)) { slots[i] = true; cleanups.push(fn() || noop); }
  },
}));
mock.module('react-native', () => ({
  View: noop, ScrollView: noop, Text: noop, FlatList: noop, KeyboardAvoidingView: noop, useWindowDimensions: noop,
}));
mock.module('@react-navigation/native', () => ({ useFocusEffect: noop }));
mock.module('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
mock.module('../src/theme', () => ({ useTheme: () => ({ theme: {} }), fontStyle: noop }));
mock.module('../src/components', () => ({
  Card: noop, ConfirmDialog: noop, HeaderBack: noop, PillButton: noop, PressableRow: noop, ScreenHeader: noop,
  Separator: noop, Spinner: noop, Tap: noop, useHeaderPad: noop, AppIcon: noop, BotFace: noop, BottomSheet: noop,
  BrandMark: noop, hapticSelection: noop, FieldNote: noop, HeaderCircleButton: noop, TextField: noop, faceOf: noop, EmptyState: noop,
}));
mock.module('../src/hermes/client-context', () => ({
  useAuthState: () => ({ state: 'connected' }), useHermesClient: () => client, useProfiles: () => [row],
}));
mock.module('../src/storage/prefs-store', () => ({
  getPrefs: () => ({ pinnedTabs: ['agents', 'connectors'] }),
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
mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: noop }));
mock.module('../src/features/bots/bot-parts', () => ({
  AreaField: noop, CardRow: noop, EffortRow: noop, HeaderAction: noop, QuietAction: noop, randomFace: noop,
}));
mock.module('../src/features/bots/bot-actions', () => ({ guardMessage: noop, useBotActions: () => ({}) }));
mock.module('../src/features/bots/BotMenuSheet', () => ({ DeleteBotDialog: noop, FolderSheet: noop }));
mock.module('../src/features/bots/Toast', () => ({ useToast: () => ({}) }));
mock.module('../src/features/bots/bots-store', () => ({ updateBotsLocal: noop, useBotsLocal: () => ({ notify: {} }) }));

const { ModelPickerScreen } = await import('../src/features/chat/ModelPickerScreen');
const { BotDetailScreen } = await import('../src/features/bots/BotDetailScreen');
const { BotEditScreen } = await import('../src/features/bots/BotEditScreen');
const { liveBotSession } = await import('../src/features/bots/use-bot');
function propsOf(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(propsOf);
  return node?.props ? [node.props, ...propsOf(node.props.children)] : [];
}
function mount(screen: Function) {
  const state: any[] = [], effects: Function[] = [];
  function render() {
    slots = state; cleanups = effects; cursor = 0;
    return propsOf(screen({ route: { params: { scope: 'bot', profile } } }));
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
// #170 finding 3: the bot-scope picker clamps the Agent's thinking with the open live session id.
// 'off' is not a level claude-opus-5-5 accepts, so it clamps to the weakest allowed level.
liveBotSession.set(profile, 'live-main-session');
currentReasoning = 'off';
await picker.select('other');
assert.deepEqual(picker.checked(), [original]);
assert.deepEqual(configWrites, []); // confirmation required: no thinking write yet
picker.render().find(p => p.confirmLabel === '変更').onConfirm();
assert.deepEqual(picker.checked(), [switched]);
await Bun.sleep(0);
assert.deepEqual(writes, [{ name: profile, ...switched }, { name: profile, ...switched, confirm_expensive_model: true }]);
assert.deepEqual(configWrites, [{ key: 'reasoning', value: 'low', scope: 'global', profile, session_id: 'live-main-session' }]);
assert.equal(currentReasoning, 'low');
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
console.log('Bot model selection, confirmation, reload and fallback passed');
