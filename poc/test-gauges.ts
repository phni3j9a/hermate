// bun poc/test-gauges.ts — the usage gauges 管理 shows: at most two pins from any provider, and what shows before
// anyone has pinned one.
import assert from 'node:assert/strict';
import { allGauges, GAUGE_MAX, gaugeKey, pinnedGauges, sanitizeGauges, toggleGauge } from '../src/features/rate-limits/gauges';
import { normalizeProviders } from '../src/features/rate-limits/logic';

const now = Date.UTC(2026, 4, 1, 9);
const iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const w = (label: string, used: number, extra = {}) => ({ label, used_percent: used, resets_at: iso(60), ...extra });
const providers = normalizeProviders({ provider: 'moon', providers: [
  { name: 'Other', slug: 'other', usage: { windows: [w('Session', 99)] } },
  { name: 'Moon', slug: 'moon', usage: { windows: [w('Session', 20), w('Weekly', 43), w('Opus week', 90, { scope: 'model' })] } },
  { name: 'Pool', slug: 'pool', usage: { accounts: [
    { id: 'a', label: '仕事', state: 'ready', windows: [w('Session', 70)] },
    { id: 'b', label: '家', state: 'ready', windows: [w('Session', 10)] },
  ] } },
] }, now);
const names = (list: ReturnType<typeof allGauges>) => list.map((g) => [g.ref.slug, g.ref.accountId, g.ref.label].filter(Boolean).join(' '));
assert.deepEqual(names(allGauges(providers)),
  ['moon Session', 'moon Weekly', 'moon Opus week', 'other Session', 'pool a Session', 'pool b Session']);

// never chosen: the two lowest of the provider behind the default model, in page order (not the lowest anywhere)
assert.deepEqual(names(pinnedGauges(providers, null)), ['moon Weekly', 'moon Opus week']);
// that provider reports nothing: the two lowest of the others, and the account in use speaks for a pool
const noCurrent = providers.filter((p) => p.slug !== 'moon');
assert.deepEqual(names(pinnedGauges(noCurrent, null)), ['other Session', 'pool b Session']);
assert.deepEqual(pinnedGauges([], null), []);

// the first tap starts from what is shown
const at = (name: string) => allGauges(providers)[names(allGauges(providers)).indexOf(name)].ref;
const one = toggleGauge(providers, null, at('moon Weekly'))!;
assert.deepEqual(names(pinnedGauges(providers, one)), ['moon Opus week']);
const two = toggleGauge(providers, one, at('pool a Session'))!;
assert.deepEqual(names(pinnedGauges(providers, two)), ['moon Opus week', 'pool a Session'], 'from any provider, in page order');
assert.equal(two.length, GAUGE_MAX);
assert.equal(toggleGauge(providers, two, at('other Session')), null, 'a third is refused');
const none = toggleGauge(providers, toggleGauge(providers, two, two[0]), two[1])!;
assert.deepEqual(none, []);
assert.deepEqual(pinnedGauges(providers, none), [], 'nothing pinned stays nothing: no defaults come back');
// a gauge the provider stopped reporting leaves a free place
const stale = [{ ...at('other Session'), label: 'Gone' }, at('moon Session')];
assert.deepEqual(names(pinnedGauges(providers, stale)), ['moon Session']);
assert.equal(toggleGauge(providers, stale, at('other Session'))?.length, 2);
// an old three-pin copy never shows three
assert.equal(pinnedGauges(providers, allGauges(providers).map((g) => g.ref)).length, GAUGE_MAX);

for (const raw of [undefined, null, 'x', {}, 3]) assert.equal(sanitizeGauges(raw), null);
assert.deepEqual(sanitizeGauges([]), []);
const ref = at('pool a Session');
assert.deepEqual(sanitizeGauges([ref, { ...ref }, null, 7, { slug: 's' }, { ...ref, scope: 'x' }, { ...ref, accountId: 3 }]), [ref]);
assert.notEqual(gaugeKey(ref), gaugeKey({ ...ref, accountId: null }));
console.log('OK: 管理に出す利用枠のゲージ（ピン2本まで）');
