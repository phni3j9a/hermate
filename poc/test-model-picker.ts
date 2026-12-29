// bun poc/test-model-picker.ts — pure helpers for the Phase 5a model picker: scope copy, search,
// provider partitions behind 「他のモデルを表示」, supported 思考の深さ pills and 「既定に戻す」 checks.
import assert from 'node:assert/strict';
import type { ModelOptionProvider } from '../src/hermes/vendor/gateway-contract.generated';
import {
  buildPickerView, checkResetTarget, locateModelChoice, pickerScopeCopy,
  resolveEffortState, sameModelChoice,
} from '../src/features/chat/logic/model-picker';
import {
  clearSessionModelSwitch, setSessionModelSwitch, setSessionReasoningSwitch, takeSessionModelSwitch, takeSessionReasoningSwitch,
} from '../src/features/chat/session-model-handoff';

// ---- scope copy: conversation / Agent default / app default never share wording ----
const app = pickerScopeCopy('app');
assert.equal(app.scope, 'app');
assert.equal(app.title, 'モデル');
assert.equal(app.subtitle, '個別に選んでいないエージェントに使います');
assert.equal(app.reset, null);
const botCopy = pickerScopeCopy('bot', { agentName: 'ルナ', hasChatContext: true });
assert.equal(botCopy.subtitle, 'ルナとの会話');
assert.equal(botCopy.reset?.label, 'アプリの既定に戻す');
assert.equal(botCopy.reset?.kind, 'app-default');
assert.match(botCopy.note, /メインチャット/);
assert.match(botCopy.note, /^ルナの既定を変えます。/);
const botPage = pickerScopeCopy('bot', { agentName: 'ルナ' });
assert.equal(botPage.subtitle, 'ルナの既定。メインチャットと、これから作る会話に使います');
assert.match(botPage.note, /すでにあるサイドチャット/);
const side = pickerScopeCopy('session', { agentName: 'ルナ' });
assert.equal(side.subtitle, 'ルナとの会話');
assert.equal(side.reset?.label, 'ルナの既定に戻す');
assert.equal(side.reset?.kind, 'session-default');
assert.equal(side.note, '次の返信から使います。ルナの既定は変わりません。');
assert.deepEqual(pickerScopeCopy('session').reset, { kind: 'session-default', label: 'エージェントの既定に戻す' });

// ---- current model location / comparison ----
const providers: ModelOptionProvider[] = [
  { slug: 'moon', name: '月面モデル', authenticated: true, is_current: true, models: ['luna-pro', 'luna-mini', 'luna-old'] },
  {
    slug: 'comet', name: 'Comet Labs', authenticated: true, models: ['comet-long', 'comet-code'],
    unavailable_models: ['comet-old'], featured_models: [],
  },
  { slug: 'local', name: '自宅のサーバー', authenticated: true, models: ['moss-8b'] },
  { slug: 'signedout', name: '未接続', authenticated: false, models: ['hidden-model'] },
];
assert.deepEqual(locateModelChoice(providers, 'comet-long'), { model: 'comet-long', provider: 'comet' });
assert.deepEqual(locateModelChoice(providers, '  luna-mini  ', 'moon'), { model: 'luna-mini', provider: 'moon' });
assert.deepEqual(locateModelChoice(providers, 'elsewhere', 'other'), { model: 'elsewhere', provider: 'other' });
assert.equal(locateModelChoice(providers, '  ', 'moon'), null);
const sharedProviders: ModelOptionProvider[] = [
  { slug: 'alpha', name: 'Alpha', models: ['shared-model'] },
  { slug: 'beta', name: 'Beta', models: ['shared-model'] },
];
assert.deepEqual(locateModelChoice(sharedProviders, 'shared-model'), { model: 'shared-model', provider: '' });
assert.deepEqual(locateModelChoice(sharedProviders, 'shared-model', 'beta'), { model: 'shared-model', provider: 'beta' });
assert.equal(sameModelChoice({ model: 'a', provider: 'p' }, { model: 'a', provider: 'p' }), true);
assert.equal(sameModelChoice({ model: 'a', provider: 'p' }, { model: 'a', provider: 'q' }), false);
assert.equal(sameModelChoice({ model: 'a', provider: 'p' }, { model: 'b', provider: 'p' }), false);
assert.equal(sameModelChoice({ model: 'a', provider: '' }, null), false);

// ---- provider radios, the hidden models behind 他のモデルを表示 ----
const prefs = { hiddenModels: [{ provider: 'moon', model: 'luna-pro' }], hiddenProviders: [] };
const view = buildPickerView({ providers, prefs, currentProvider: 'moon' });
// provider in use first; the hidden model waits behind 他のモデルを表示
assert.deepEqual(view.groups.map((g) => g.provider.slug), ['moon', 'comet', 'local', 'signedout']);
const moon = view.groups[0];
assert.deepEqual(moon.visible, ['luna-old', 'luna-mini']);
assert.deepEqual(moon.hidden, ['luna-pro']);
assert.equal(moon.rest, 1);
assert.equal(view.groups[2].rest, 0);
assert.equal(view.emptySearch, false);
// opened provider shows its hidden rows as well, rest disappears
const opened = buildPickerView({ providers, prefs, currentProvider: 'moon', expanded: ['moon'] });
assert.deepEqual(opened.groups[0].visible, ['luna-old', 'luna-mini', 'luna-pro']);
assert.equal(opened.groups[0].rest, 0);
// unavailable model is already behind 他のモデルを表示 (partitionProviderModels keeps it in hidden)
const comet = view.groups[1];
assert.deepEqual(comet.visible, ['comet-code', 'comet-long']);
// hidden provider: all its models wait there, provider sorts after usable ones
const hidden = buildPickerView({ providers, prefs: { ...prefs, hiddenProviders: ['local'] } });
const local = hidden.groups.find((g) => g.provider.slug === 'local')!;
assert.deepEqual(local.visible, []);
assert.equal(local.rest, 1);
assert.equal(hidden.groups.at(-1)?.provider.slug, 'local');
// a model in use stays listed though it (or its provider) is hidden, in its usual place
const kept = buildPickerView({ providers, prefs, currentProvider: 'moon', keep: [{ provider: 'moon', model: 'luna-pro' }, null] });
assert.deepEqual([kept.groups[0].visible, kept.groups[0].rest], [['luna-old', 'luna-pro', 'luna-mini'], 0]);
const keptLocal = buildPickerView({ providers, prefs: { ...prefs, hiddenProviders: ['local'] }, keep: [{ provider: 'local', model: 'moss-8b' }] })
  .groups.find((g) => g.provider.slug === 'local')!;
assert.deepEqual([keptLocal.visible, keptLocal.rest], [['moss-8b'], 0]);
assert.deepEqual(buildPickerView({ providers, prefs, keep: [{ provider: 'comet', model: 'luna-pro' }] }).groups.find((g) => g.provider.slug === 'moon')!.hidden,
  ['luna-pro'], "another provider's model of the same name is not this one");

// search looks through every provider's models (hidden rows too) and matches provider names
const searched = buildPickerView({ providers, prefs, query: 'LUNA' });
assert.deepEqual(searched.groups.map((g) => [g.provider.slug, g.visible, g.rest]), [['moon', ['luna-old', 'luna-pro', 'luna-mini'], 0]]);
const byProvider = buildPickerView({ providers, prefs, query: '月面' });
assert.deepEqual(byProvider.groups.map((g) => g.provider.slug), ['moon']);
assert.deepEqual(byProvider.groups[0].visible, ['luna-old', 'luna-pro', 'luna-mini']);
const noHit = buildPickerView({ providers, prefs, query: '存在しない' });
assert.deepEqual(noHit.groups, []);
assert.equal(noHit.emptySearch, true);
assert.equal(buildPickerView({ providers, prefs, query: '  ' }).emptySearch, false);

// ---- 思考の深さ: only the levels the effective model takes ----
const effortBase = {
  scope: 'bot' as const, connected: true, hasSession: true, loading: false, error: null as unknown,
  current: 'medium' as const, allowed: ['low', 'medium', 'high'] as const, model: 'gpt-6-astra',
};
assert.deepEqual(resolveEffortState({ ...effortBase, scope: 'app' }), { kind: 'hidden' });
assert.deepEqual(resolveEffortState({ ...effortBase, scope: 'session', hasSession: false }),
  { kind: 'disabled', reason: 'needs-session', message: '最初のメッセージを送ると使えます' });
assert.deepEqual(resolveEffortState({ ...effortBase, connected: false }),
  { kind: 'disabled', reason: 'offline', message: 'サーバーに接続すると使えます' });
assert.deepEqual(resolveEffortState({ ...effortBase, loading: true }),
  { kind: 'disabled', reason: 'loading', message: '確認しています…' });
assert.equal(resolveEffortState({ ...effortBase, error: true }).kind, 'disabled');
assert.equal(resolveEffortState({ ...effortBase, current: null }).kind, 'disabled');
assert.deepEqual(resolveEffortState({ ...effortBase, allowed: [] }),
  { kind: 'disabled', reason: 'unsupported', message: 'このモデルは思考の深さに対応していません' });
const ready = resolveEffortState({ ...effortBase, scope: 'session', current: 'xhigh', model: 'model-x', allowed: ['low', 'high', 'max'] });
assert.equal(ready.kind, 'ready');
if (ready.kind === 'ready') {
  assert.deepEqual(ready.options.map((p) => p.label), ['低', '高', '最大']);
  assert.equal(ready.selected, 'high');
}

// ---- 「既定に戻す」: unset / same / missing / ready ----
const current = { model: 'luna-pro', provider: 'moon' };
assert.deepEqual(checkResetTarget('session-default', null, current),
  { kind: 'blocked', reason: 'unset', message: 'エージェントの既定を使用中' });
assert.deepEqual(checkResetTarget('app-default', current, null),
  { kind: 'blocked', reason: 'missing', message: 'アプリの既定を確認できません' });
assert.deepEqual(checkResetTarget('session-default', current, current),
  { kind: 'blocked', reason: 'same', message: 'エージェントの既定と同じです' });
assert.deepEqual(checkResetTarget('app-default', current, current),
  { kind: 'blocked', reason: 'same', message: 'アプリの既定と同じです' });
assert.deepEqual(checkResetTarget('session-default', current, { model: 'luna-mini', provider: 'moon' }),
  { kind: 'ready', target: { model: 'luna-mini', provider: 'moon' } });
assert.deepEqual(checkResetTarget('session-default', current, { model: 'luna-mini', provider: '' }),
  { kind: 'blocked', reason: 'unknown-provider', message: 'エージェントの既定のプロバイダーを確認できません' });
assert.deepEqual(checkResetTarget('app-default', current, { model: 'luna-mini', provider: '  ' }),
  { kind: 'blocked', reason: 'unknown-provider', message: 'アプリの既定のプロバイダーを確認できません' });
assert.deepEqual(checkResetTarget('app-default', { model: 'a', provider: 'p' }, { model: 'a', provider: 'q' }),
  { kind: 'ready', target: { model: 'a', provider: 'q' } });

// ---- session handoffs are independent and clear together ----
const modelSwitch = async () => true;
const reasoningSwitch = async () => true;
setSessionModelSwitch(modelSwitch);
setSessionReasoningSwitch(reasoningSwitch);
assert.equal(takeSessionModelSwitch(), modelSwitch);
assert.equal(takeSessionModelSwitch(), null);
assert.equal(takeSessionReasoningSwitch(), reasoningSwitch);
assert.equal(takeSessionReasoningSwitch(), null);
setSessionModelSwitch(modelSwitch);
setSessionReasoningSwitch(reasoningSwitch);
clearSessionModelSwitch();
assert.equal(takeSessionModelSwitch(), null);
assert.equal(takeSessionReasoningSwitch(), null);

console.log('test-model-picker: scope copy, search, provider partitions, 思考の深さ and reset targets passed');
