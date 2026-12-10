import assert from 'node:assert/strict';
import { capabilitiesForModel, clampEffortToModel as clamp, supportedEffortsForModel as levels } from '../src/features/chat/logic/effort';

const three = 'low medium high', four = `${three} xhigh`, five = `${four} max`;
for (const [expected, models] of [
  [five, 'claude-fable claude-mythos claude-opus-5-5 claude-opus-5.5 gpt-6-astra gpt-6-astra-900k gpt-6.2-astra gpt-6.2-sol gpt-6.1-sol-pro'],
  [`off ${four}`, 'claude-3-7-sonnet claude-opus-4.0 claude-opus-4-1 claude-sonnet-4.0 claude-opus-4-20250522 claude-sonnet-4-2025 claude-opus-4.5 claude-sonnet-4-5 gpt-5.5 gpt-daybreak-blue-latest-preview'],
  ['', 'claude-haiku-4.5 claude-3-5-haiku'],
  [`off ${three} max`, 'anthropic/claude-opus-4.6 claude-sonnet-4-6'],
  [`off ${five}`, 'claude-sonnet-5-5 claude-haiku-5-5 claude-haiku-10 claude-opus-4.7 openrouter/openai/gpt-5.6 gpt-6-sol-pro GPT-6-LUNA gpt-daybreak-blue-latest gpt-daybreak-blue-latest-900k'],
  [three, 'o1-pro o3-mini o4 gemini-4-argon kimi-k2.6 kimi-k30 grok-4-6 grok-4.7 grok-5'],
  [four, 'gemini-4-neon gemini-4-hydrogen-x grok-4.6-latest'],
  [`off ${three}`, 'gemini-2.5-flash gemini-3-flash'],
  ['low high max', 'kimi-k3-cot k3-256k K3'],
  ['high max', 'glm-5-2 glm-5.2-snapshot'],
  [`${three} max`, 'glm-5.3 glm-5-3 deepseek-v4-pro deepseek-r1'],
  [`minimal ${four}`, 'muse-large'],
  [`off minimal ${five}`, 'unknown'],
]) {
  for (const model of models.split(' ')) assert.equal(levels(model).join(' '), expected, model);
}
assert.equal(levels('alias', 'OPENAI-CODEX').join(' '), `off ${four}`);
assert.equal(levels('alias', 'meta').join(' '), `minimal ${four}`);
const caps = { fast: false, reasoning: true, can_disable_reasoning: false };
assert.equal(levels('gpt-5.6', undefined, caps).join(' '), five);
assert.deepEqual(levels('gpt-5.6', undefined, { ...caps, reasoning: false }), []);
const opts = { model: 'a', provider: 'two', providers: [
  { slug: 'one', name: 'one', models: ['a', 'b'], capabilities: { a: { ...caps, reasoning: false }, b: caps } },
  { slug: 'two', name: 'two', models: ['a'], capabilities: { a: caps } },
] };
assert.equal(capabilitiesForModel(opts), caps);
assert.equal(capabilitiesForModel(opts, 'b'), caps);
assert.equal(capabilitiesForModel(opts, 'a', 'one')?.reasoning, false);
assert.equal(capabilitiesForModel(opts, 'b', 'two'), null);
assert.equal(capabilitiesForModel(opts, 'missing'), null);
assert.equal(clamp('xhigh', ['off', 'high', 'low', 'max']), 'high');
assert.equal(clamp('off', ['max', 'low']), 'low');
assert.equal(clamp('minimal', ['off', 'low']), 'low');
assert.equal(clamp('ultra', ['max', 'low']), 'max');
assert.equal(clamp('high', ['off']), 'high');
assert.equal(clamp('max', []), 'max');
assert.equal(clamp('medium', ['medium', 'high']), 'medium');
assert.equal(clamp('medium', levels('moonshot/kimi-k3'), 'moonshot/kimi-k3'), 'high');
assert.equal(clamp('xhigh', levels('kimi-k3'), 'kimi-k3'), 'max');
assert.equal(clamp('minimal', levels('kimi-k3'), 'kimi-k3'), 'low');
assert.equal(clamp('medium', levels('kimi-k3')), 'low'); // without the model: the plain nearest-weaker rule
for (const m of ['zai/glm-5.2', 'glm-5-3', 'deepseek-v4-pro']) assert.equal(clamp('xhigh', levels(m), m), 'max', m);
assert.equal(clamp('medium', levels('glm-5.2'), 'glm-5.2'), 'high'); // below the floor: the weakest it takes
assert.equal(clamp('xhigh', levels('claude-opus-4.6'), 'claude-opus-4.6'), 'high'); // no declared rounding there
console.log('Model effort families, capabilities and clamping passed');
