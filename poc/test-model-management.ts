// bun poc/test-model-management.ts — pure provider / model management rules and the Phase 4a screen structure.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { modelRefKey, sanitizeRefs, toggleRef } from '../src/storage/model-ref';
import {
  connectsHere, providerActions, providerBadge, providerCliCommand, providerSub, type ProviderEntry,
} from '../src/hermes/vault/providers-api';
import { partitionProviderModels, sortModelsNewestFirst } from '../src/features/chat/logic/model-list';

// ---------------------------------------------------------------- provider row / sheet actions
const entry = (patch: Partial<ProviderEntry>): ProviderEntry => ({
  slug: 'p', name: 'P', kind: 'api_key', connected: false, current: false, models: 2,
  keyEnv: 'P_API_KEY', keySet: false, keyPreview: null, oauth: null, ...patch,
});
const apiKey = entry({});
assert.equal(providerSub(apiKey), 'API キー');
assert.equal(providerBadge(apiKey), '未設定');
assert.deepEqual(providerActions(apiKey, true), { saveKey: true, disconnect: false, signIn: false, signOut: false, note: null });
assert.equal(connectsHere(apiKey, false), true);
const connectedKey = entry({ connected: true, keySet: true, keyPreview: '••••1234' });
assert.equal(providerSub(connectedKey), 'API キー · 設定済み');
assert.equal(providerBadge(connectedKey), 'API キー');
assert.deepEqual(providerActions(connectedKey, false), { saveKey: true, disconnect: true, signIn: false, signOut: false, note: null });
assert.equal(connectsHere(connectedKey, true), false);
const oauth = entry({
  kind: 'oauth', connected: true, models: 3,
  oauth: { flow: 'device_code', loggedIn: true, source: null, sourceLabel: null, account: 'a@example.com', disconnectable: true, inherited: false, cliCommand: null },
});
assert.equal(providerSub(oauth), 'サインイン済み');
assert.equal(providerActions(oauth, true).signOut, true);
assert.equal(providerActions(oauth, false).note?.includes('サインイン'), true);
const cli = entry({ kind: 'api_key', oauth: { flow: 'external', loggedIn: false, source: null, sourceLabel: null, account: null, disconnectable: true, inherited: false, cliCommand: 'hermes model' } });
assert.equal(providerCliCommand(cli), 'hermes model');
assert.equal(providerSub(cli), 'API キー / サーバー側の CLI');
assert.equal(connectsHere(cli, true), true);

// ---------------------------------------------------------------- model favourites / visibility prefs
const ref = { provider: 'p', model: 'm-1' };
assert.equal(modelRefKey(ref), 'p\0m-1');
assert.deepEqual(sanitizeRefs([ref, ref, { provider: 'p' }, null]), [ref]);
assert.deepEqual(toggleRef([], ref), [ref]);
assert.deepEqual(toggleRef([ref], ref), []);
assert.deepEqual(sortModelsNewestFirst(['m-2', 'm-10', 'm-1']), ['m-10', 'm-2', 'm-1']);
const provider = { slug: 'p', name: 'P', models: ['m-1', 'm-2', 'm-3'], unavailable_models: ['m-2'] };
assert.deepEqual(partitionProviderModels(provider, { hiddenModels: [{ provider: 'p', model: 'm-1' }], hiddenProviders: [] }),
  { providerHidden: false, visible: ['m-3'], hidden: ['m-2', 'm-1'] });
assert.deepEqual(partitionProviderModels(provider, { hiddenModels: [], hiddenProviders: ['p'] }),
  { providerHidden: true, visible: [], hidden: ['m-3', 'm-2', 'm-1'] });

// ---------------------------------------------------------------- Phase 4a screen structure
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const providers = read('../src/features/settings/ProvidersScreen.tsx');
const detail = read('../src/features/settings/ProviderDetailScreen.tsx');
const manage = read('../src/features/settings/ModelManageScreen.tsx');
const limits = read('../src/features/settings/RateLimitsScreen.tsx');
const bars = read('../src/features/rate-limits/bars.tsx');
const colors = read('../src/features/rate-limits/colors.ts');
const shared = read('../src/features/rate-limits/UsageLimitsSection.tsx');
const rateLogic = read('../src/features/rate-limits/logic.ts');
for (const [name, source] of Object.entries({ providers, detail, manage, limits, bars, colors, shared })) {
  assert.doesNotMatch(source, /BotFace|faceOf|face-fill/, `${name}: no decorative faces`);
  assert.doesNotMatch(source, /theme\.yellow|theme\.red/, `${name}: warning colour is theme.warn only`);
}
for (const part of ['MockPage', 'PageSection', 'SearchField flat', '接続済み', '追加できる', 'ProviderDetail', 'providerSub']) {
  assert.ok(providers.includes(part), `providers: ${part}`);
}
assert.match(providers, /export type Outcome/);
assert.match(providers, /export function OutcomeLine/);
assert.doesNotMatch(providers, /useStepUp|saveProviderKey|disconnectProvider|signOutProvider|openInBrowser|SecretField|SheetConfirm/);
for (const part of ['PageHead', 'PageSlab', 'PageSection', 'SearchField flat']) assert.ok(manage.includes(part), `model manage: ${part}`);
for (const part of ['PageHead', 'PageSlab', 'PageSection', 'PillRow', 'Chip', 'BottomSheet', 'プロバイダーを追加', '使用状況はまだありません']) {
  assert.ok(limits.includes(part), `limits: ${part}`);
}
assert.match(limits, /windowGroups/);
assert.match(limits, /windowDetails/);
assert.match(limits, /resolveDetail/);
for (const label of ["'残り'", "'使用済み'", "'次にリセット'", "'現在のペース'"]) assert.ok(rateLogic.includes(label), `limits detail: ${label}`);
assert.match(rateLogic, /paceLabel/);
assert.doesNotMatch(limits, /日で上限|上限に達します/, 'limits: no invented forecast');
assert.match(bars, /fontStyle\('800'\)/);
assert.match(bars, /height: 58/);
assert.match(colors, /remaining < 20 \? theme\.warn/);
assert.match(shared, /navigation\.navigate\('RateLimits'/);
assert.match(shared, /CompactBar/);

for (const part of ['MockPage', 'PageSection', '状態', '接続方法', '使えるモデル', 'API キー', 'ブラウザでサインイン',
  'コマンドをコピー', '保存して確認', 'キーを入れ替える', '接続を解除', 'サインアウト']) {
  assert.ok(detail.includes(part), `provider detail: ${part}`);
}
assert.match(detail, /useStepUp/);
assert.match(detail, /useProviderOauth/);
assert.match(detail, /saveProviderKey/);
assert.match(detail, /disconnectProvider/);
assert.match(detail, /signOutProvider/);
assert.match(detail, /openInBrowser/);
assert.match(detail, /TEST_PROFILE_ONLY/);
assert.match(detail, /SecretField/);
assert.match(detail, /SheetConfirm/);
assert.match(detail, /setDraft\(''\)/);
assert.match(detail, /setCode\(''\)/);
assert.match(detail, /checkKey/);
assert.match(detail, /secretValueProblem/);
assert.match(detail, /deviceCodeForClipboard/);
assert.match(detail, /providerCliCommand/);
assert.match(detail, /currentAccount/);
assert.match(detail, /useFocusEffect/);
assert.match(detail, /cancelOauth/);
assert.match(detail, /OutcomeLine/);
assert.doesNotMatch(detail, /fontStyle\('800'\)/);
assert.doesNotMatch(providers, /fontStyle\('800'\)/);

assert.match(manage, /StarToggle/);
assert.match(manage, /AppSwitch/);
assert.match(manage, /isFavoriteModel/);
assert.match(manage, /toggleHiddenProvider/);
assert.match(manage, /showOnlyModel/);
assert.match(manage, /toggleHiddenModel/);
assert.match(manage, /星を付けたモデルは、モデル選択の上部に表示されます。/);
assert.match(manage, /表示 \$\{count\} \/ \$\{all\.length\}/);
assert.doesNotMatch(manage, /fontStyle\('800'\)/);

console.log('OK: providers / model management logic and Phase 4a screen structure');
