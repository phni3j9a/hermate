import assert from 'node:assert/strict';
import type { ModelOptionProvider } from '../src/hermes/vendor/gateway-contract.generated';
import {
  buildPopoverModels, modelVersion, partitionProviderModels, sortModelsNewestFirst, sortProviders,
} from '../src/features/chat/logic/model-list';
import { sanitizeRefs, toggleRef } from '../src/storage/model-ref';

// versions from ids, whatever the separators
for (const [id, v] of [
  ['claude-opus-4-5-20251101', [4, 5]], ['claude-opus-5-5', [5, 5]], ['claude-fable-5.2', [5, 2]], ['gpt-6.2-sol', [6, 2]],
  ['gpt-5.6-luna-900k', [5, 6]], ['claude-opus-4-8', [4, 8]], ['claude-sonnet-4-20250514', [4]], ['llama-3.1-70b', [3, 1]],
  ['kimi-k2.6', [2, 6]], ['gpt-4o-2024-08-06', [4]], ['gpt-oss-120b', []], ['anthropic/claude-opus-4.6', [4, 6]],
  ['qwen2.5-1.5b', [2, 5]], ['qwen2.5-7b-instruct', [2, 5]], ['qwen3-235b-a22b', [3]],
] as const) assert.deepEqual(modelVersion(id), v, id);

// Anthropic's live /v1/models cache comes oldest first
const anthropicAsc = ['claude-opus-4-5-20251101', 'claude-opus-4-6', 'claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-opus-5-5',
  'claude-sonnet-4-6', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5', 'claude-fable-5',
  'claude-fable-5-1', 'claude-fable-5-2'];
const anthropic = sortModelsNewestFirst(anthropicAsc);
assert.deepEqual(anthropic.slice(0, 4), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']);
assert.deepEqual(anthropic.slice(4, 8), ['claude-fable-5-1', 'claude-fable-5', 'claude-opus-5', 'claude-sonnet-5']);
assert.deepEqual(anthropic.slice(-2), ['claude-opus-4-5-20251101', 'claude-haiku-4-5-20251001']);
// the same list whatever order it arrives in
assert.deepEqual(sortModelsNewestFirst([...anthropicAsc].reverse()), anthropic);
assert.deepEqual(sortModelsNewestFirst([...anthropicAsc].sort()), anthropic);
assert.deepEqual(anthropicAsc[0], 'claude-opus-4-5-20251101', 'input is not mutated');

const codex = ['gpt-5.6-luna-900k', 'gpt-5.6-luna', 'gpt-6.1-sol-pro', 'gpt-6-astra', 'gpt-6.2-mini', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6-astra-900k'];
const codexSorted = sortModelsNewestFirst(codex);
assert.deepEqual(codexSorted.slice(0, 3), ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.2-mini']);
assert.deepEqual(codexSorted.slice(-2), ['gpt-5.6-luna', 'gpt-5.6-luna-900k']);
assert.deepEqual(sortModelsNewestFirst([...codex].reverse()), codexSorted);

assert.deepEqual(sortModelsNewestFirst(['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-flash', 'gemini-4-neon', 'gemini-2.5-flash-lite']),
  ['gemini-4-neon', 'gemini-3-flash', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']);

// providers: the one in use, then usable ones, then those with nothing usable (Nous Portal: 43 of 43 unavailable)
const nousModels = Array.from({ length: 43 }, (_, i) => `nous/model-${i + 1}`);
const P = (slug: string, models: string[], extra: Partial<ModelOptionProvider> = {}): ModelOptionProvider => ({ slug, name: slug.toUpperCase(), models, ...extra });
const providers = [
  P('nous', nousModels, { unavailable_models: nousModels }),
  P('openrouter', ['x/a-1', 'x/b-2'], { authenticated: false }),
  P('openai-codex', codex),
  P('anthropic', anthropicAsc, { unavailable_models: ['claude-fable-5-2'] }),
];
assert.deepEqual(sortProviders(providers, 'anthropic').map((p) => p.slug), ['anthropic', 'openai-codex', 'nous', 'openrouter']);
assert.deepEqual(sortProviders(providers, null).map((p) => p.slug), ['openai-codex', 'anthropic', 'nous', 'openrouter']);
assert.deepEqual(sortProviders(providers.map((p) => p.slug === 'anthropic' ? { ...p, is_current: true } : p)).map((p) => p.slug),
  ['anthropic', 'openai-codex', 'nous', 'openrouter']);
// a current provider with nothing usable does not jump ahead
assert.deepEqual(sortProviders(providers, 'nous').map((p) => p.slug), ['openai-codex', 'anthropic', 'nous', 'openrouter']);

const none = { favoriteModels: [], hiddenModels: [], hiddenProviders: [] };
const o = { providers, model: 'claude-opus-5-5', provider: 'anthropic' };

// no ★: the newest usable models of the provider in use, a fixed list that a pick never reshuffles
const fixed = buildPopoverModels(o, { model: 'claude-opus-5-5', provider: 'anthropic' }, none);
assert.equal(fixed.isFavorites, false);
assert.equal(fixed.headerLabel, 'ANTHROPIC');
assert.deepEqual(fixed.items.map((i) => i.model), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1']);
assert.equal(fixed.activeOutsideFavorites, null);
for (const m of fixed.items.map((i) => i.model)) {
  const after = buildPopoverModels(o, { model: m, provider: 'anthropic' }, none);
  assert.deepEqual(after.items, fixed.items, `picking ${m} keeps the list`);
  assert.equal(after.activeOutsideFavorites, null);
}
// a model outside the four comes back on its own; the four stay
const outside = buildPopoverModels(o, { model: 'claude-opus-4-6', provider: 'anthropic' }, none);
assert.deepEqual(outside.items, fixed.items);
assert.deepEqual(outside.activeOutsideFavorites, { model: 'claude-opus-4-6', provider: 'anthropic', providerName: 'ANTHROPIC' });
// the provider comes from the payload when not given
assert.deepEqual(buildPopoverModels(o, { model: 'claude-opus-5-5' }, none).items, fixed.items);
// hidden models are skipped
assert.deepEqual(buildPopoverModels(o, { model: 'claude-opus-5-5', provider: 'anthropic' },
  { ...none, hiddenModels: [{ provider: 'anthropic', model: 'claude-sonnet-5-5' }] }).items.map((i) => i.model),
['claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-1', 'claude-fable-5']);
// nothing in use: the first usable provider
assert.equal(buildPopoverModels({ providers }, { model: null }, none).headerLabel, 'OPENAI-CODEX');

// ★: their saved order, across providers, whatever is selected
const favs = {
  ...none,
  favoriteModels: [
    { provider: 'openai-codex', model: 'gpt-6.2-sol' },
    { provider: 'anthropic', model: 'claude-opus-4-6' },
    { provider: 'nous', model: 'nous/model-1' }, // unavailable: left out
    { provider: 'gone', model: 'x' }, // no such provider: left out
    { provider: 'anthropic', model: 'claude-sonnet-5-5' },
  ],
};
const starred = buildPopoverModels(o, { model: 'claude-sonnet-5-5', provider: 'anthropic' }, favs);
assert.equal(starred.isFavorites, true);
assert.equal(starred.headerLabel, 'お気に入り');
assert.deepEqual(starred.items, [
  { model: 'gpt-6.2-sol', provider: 'openai-codex', providerName: 'OPENAI-CODEX' },
  { model: 'claude-opus-4-6', provider: 'anthropic', providerName: 'ANTHROPIC' },
  { model: 'claude-sonnet-5-5', provider: 'anthropic', providerName: 'ANTHROPIC' },
]);
assert.equal(starred.activeOutsideFavorites, null);
for (const i of starred.items) assert.deepEqual(buildPopoverModels(o, i, favs).items, starred.items);
const notStarred = buildPopoverModels(o, { model: 'claude-opus-5-5', provider: 'anthropic' }, favs);
assert.deepEqual(notStarred.items, starred.items);
assert.equal(notStarred.activeOutsideFavorites?.model, 'claude-opus-5-5');
// a ★ on a provider that is not signed in is left out, and the usual newest four come back
const signedOut = { providers: providers.map((p) => p.slug === 'openai-codex' ? { ...p, authenticated: false } : p) };
const onlyCodex = { ...none, favoriteModels: [{ provider: 'openai-codex', model: 'gpt-6.2-sol' }] };
assert.equal(buildPopoverModels(signedOut, { model: 'claude-opus-5-5', provider: 'anthropic' }, onlyCodex).isFavorites, false);
// the same id under another provider is another model
const sameId = { providers: [...providers, P('bedrock', ['claude-sonnet-5-5'])] };
assert.equal(buildPopoverModels(sameId, { model: 'claude-sonnet-5-5', provider: 'bedrock' }, favs).activeOutsideFavorites?.provider, 'bedrock');

// picker partition: hidden and unavailable models behind 「ほかの N 件を表示」, hidden providers entirely
const anthropicP = providers[3];
const plain = partitionProviderModels(anthropicP, none);
assert.equal(plain.providerHidden, false);
// 13 usable and nothing hidden by hand: the newest 8 until opened
assert.deepEqual(plain.visible, anthropic.filter((m) => m !== 'claude-fable-5-2').slice(0, 8));
assert.deepEqual(plain.hidden, ['claude-fable-5-2', ...anthropic.filter((m) => m !== 'claude-fable-5-2').slice(8)]);
assert.equal(partitionProviderModels({ ...anthropicP, models: anthropicP.models!.slice(0, 10) }, none).visible.length, 10);
const curated = partitionProviderModels(anthropicP, { ...none, hiddenModels: [{ provider: 'anthropic', model: 'claude-opus-4-6' }, { provider: 'openai-codex', model: 'claude-opus-4-7' }] });
assert.deepEqual(curated.hidden, ['claude-fable-5-2', 'claude-opus-4-6']);
assert.equal(curated.visible.length, 12);
assert.ok(curated.visible.includes('claude-opus-4-7'), "another provider's hidden id does not hide this one");
assert.deepEqual(partitionProviderModels(anthropicP, { ...none, hiddenProviders: ['anthropic'] }), { providerHidden: true, visible: [], hidden: anthropic });
const nous = partitionProviderModels(providers[0], none);
assert.equal(nous.providerHidden, true);
assert.equal(nous.hidden.length, 43);
// a long list nobody curated: featured (else the first 8) until opened; once curated, every model not hidden
const big = P('agg', Array.from({ length: 20 }, (_, i) => `m-${i + 1}`));
assert.deepEqual(partitionProviderModels(big, none).visible, ['m-20', 'm-19', 'm-18', 'm-17', 'm-16', 'm-15', 'm-14', 'm-13']);
assert.equal(partitionProviderModels(big, none).hidden.length, 12);
assert.deepEqual(partitionProviderModels({ ...big, featured_models: ['m-2', 'm-5'] }, none).visible, ['m-5', 'm-2']);
// every model hidden one by one: the provider goes with them
const allOff = partitionProviderModels(P('two', ['a-1', 'a-2']), { ...none, hiddenModels: [{ provider: 'two', model: 'a-1' }, { provider: 'two', model: 'a-2' }] });
assert.deepEqual(allOff, { providerHidden: true, visible: [], hidden: ['a-2', 'a-1'] });
const bigCurated = partitionProviderModels(big, { ...none, hiddenModels: [{ provider: 'agg', model: 'm-1' }] });
assert.equal(bigCurated.visible.length, 19);
assert.deepEqual(bigCurated.hidden, ['m-1']);

// stored refs
assert.deepEqual(sanitizeRefs([{ provider: 'a', model: 'b' }, { provider: 'a', model: 'b' }, { provider: 'a' }, null, 'x', { provider: 'c', model: 'd', extra: 1 }]),
  [{ provider: 'a', model: 'b' }, { provider: 'c', model: 'd' }]);
assert.deepEqual(sanitizeRefs('nope'), []);
assert.deepEqual(toggleRef([{ provider: 'a', model: 'b' }], { provider: 'c', model: 'b' }), [{ provider: 'a', model: 'b' }, { provider: 'c', model: 'b' }]);
assert.deepEqual(toggleRef([{ provider: 'a', model: 'b' }, { provider: 'c', model: 'b' }], { provider: 'a', model: 'b' }), [{ provider: 'c', model: 'b' }]);

console.log('Model list ordering, popover, picker partition and stored refs passed');
