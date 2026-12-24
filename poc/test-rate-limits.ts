// bun poc/test-rate-limits.ts — gateway payloads only, no React Native or network.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import * as R from '../src/features/rate-limits/logic';
import { compactBarColors, richBarColors, stateText } from '../src/features/rate-limits/colors';
import { BRANDS } from '../src/theme/brand-icons';
import { contrast, THEMES } from '../src/theme/tokens';

const now = new Date(2025, 4, 3, 14, 30).getTime(), min = 60000;
const iso = (minutes: number) => new Date(now + minutes * min).toISOString();
const window = (label: string, used_percent: number, minutes = 150) => ({ label, used_percent, resets_at: iso(minutes) });
const provider = (fields: object) => R.normalizeProviders({ providers: [{ slug: 'p', name: 'P', is_current: true, ...fields }] }, now)[0];
const windows = (...windows: unknown[]) => provider({ usage: { windows } }).windows;
const session = window('Session', 62.5), weekly = window('Weekly', 35, 5040);
const codex = windows(weekly, session);
assert.deepEqual(codex.map(w => [w.kind, w.remainingPercent]), [['session', 38], ['weekly', 65]]);
assert.equal(windows(weekly)[0].label, 'Weekly');
assert.deepEqual(windows(window('x', -1), window('Monthly', 130), weekly, session).map(w => w.remainingPercent), [38, 65, 0, 100]);
assert.deepEqual(codex[0].pace, { expectedRemainingPercent: 50, elapsedPercent: 50, state: 'ahead' });
assert.equal(codex[1].pace?.state, 'under');
for (const [label, minutes] of Object.entries({ 'Current session': 150, 'Current week': 5040, 'Opus week': 5040, 'Sonnet week': 5040,
  week: 5040, Today: 720, day: 720, Monthly: 21600, month: 21600, 'This week': 5040, 'This month': 21600, 'This day': 720 })) {
  for (const used of [45, 55]) assert.equal(windows(window(label, used, minutes))[0].pace?.state, 'on_pace');
}
assert.equal(windows(window('unknown', 10))[0].pace, null);
assert.equal(windows({ label: 'Session', used_percent: 10 })[0].pace, null);
assert.deepEqual(windows(window('Session', 10, -1), window('week', 20, 12000)).map(w => w.pace?.expectedRemainingPercent), [0, 100]);
assert.deepEqual([0, 10, 11, 19, 20, 21].map(R.severity), ['danger', 'danger', 'warning', 'warning', 'normal', 'normal']);
assert.deepEqual([R.paceLabel('ahead'), R.paceLabel('on_pace'), R.paceLabel('under')], ['ペース速め', '標準ペース', '余裕あり']);

const opus = { ...window('Opus week', 100), scope: 'model' };
const pool = provider({ usage: { windows: [weekly], accounts: [
  { id: 'a', state: 'ready', label: 'Work', windows: [session, opus] },
  { id: 'b', state: 'limited', label: ' ', resets_at: iso(10), windows: [window('Session', 100)] },
  { id: 'c', state: 'unknown' }, { id: 'd', state: 'unavailable' },
] } });
assert.deepEqual(pool.accounts.map(a => a.state), ['ready', 'limited', 'unknown', 'unavailable']);
assert.deepEqual(pool.accounts.map(a => a.label), ['Work', 'アカウント 2', 'アカウント 3', 'アカウント 4']);
assert.equal(pool.accounts[0].windows[0].remainingPercent, 38);
assert.deepEqual(pool.windows, []);
const limited = { id: 'a', state: 'limited' };
const pooled = (...accounts: object[]) => provider({ usage: { accounts } });

const nous = provider({ usage: { windows: [weekly] }, plan_usage: { kind: 'usage_window', credits_pay: false, paused_reason: 'paused',
  gauges: [{ label: 'week', left_fraction: 0.13, resets_at_ms: now + 80 * min }, { label: 'top_tier', scope: 'top_tier', left_fraction: 0 }] } });
assert.deepEqual(nous.windows.map(w => w.remainingPercent), [13, 0]);
assert.equal(nous.windows[0].resetsAtMs, now + 80 * min);
const plan_usage = { kind: 'usage_window', gauges: [{ label: 'week', left_fraction: 0.75 }] };
const legacyNous = provider({ plan_usage: { kind: 'usage_window', gauges: [
  { label: 'week', left_fraction: 0.75, resets_at_ms: now + 5040 * min },
  { label: 'month', left_fraction: 0.25, resets_at_ms: now + 21600 * min },
] }, usage: { windows: [window('This week', 25, 5040), window('This month', 75, 21600)] } });
assert.deepEqual(legacyNous.windows.map(w => [w.label, w.remainingPercent]), [['week', 75], ['month', 25]]);
const planPool = provider({ plan_usage, usage: { windows: [weekly], accounts: [limited, { id: 'b', state: 'unknown' }] } });
assert.deepEqual(planPool.windows.map(w => w.remainingPercent), [75]);
assert.deepEqual(planPool.accounts.map(a => a.state), ['limited', 'unknown']);
assert.deepEqual(provider({ plan_usage, usage: { windows: [weekly, session] } }).windows.map(w => w.remainingPercent), [38, 75]);
assert.equal(R.formatAbsoluteReset(now), '5月3日(土) 14:30');

assert.deepEqual([130, 4740, 42, 60, 1440, 0.9, 0, -1].map(n => R.formatShortReset(now + n * min, now)),
  ['2時間10分', '3日7時間', '42分', '1時間', '1日', 'まもなく', '更新待ち', '更新待ち']);
assert.equal(R.resetSummary(null, now), 'リセット時刻は不明');
assert.deepEqual([130, 42, 0.9, 0].map(n => R.resetSummary(now + n * min, now)),
  ['2時間10分後にリセット', '42分後にリセット', 'まもなく更新', '更新待ち']);
assert.deepEqual([R.paceShort('ahead'), R.paceShort('on_pace'), R.paceShort('under')], ['早め', '標準', '余裕']);
const drained = { id: 'x', state: 'ready', windows: [session, window('Weekly', 95)] };
const usable = { id: 'y', state: 'ready', windows: [window('Session', 82, 130), weekly] };
const rotating = pooled(drained, usable, { ...limited, windows: [weekly] });
assert.equal(R.focusWindows(rotating).account, rotating.accounts[1]);
const exhausted = pooled(limited, { id: 'b', state: 'limited', windows: [window('Session', 100, 10)] });
assert.equal(R.focusWindows(exhausted).account, exhausted.accounts[1]);
assert.deepEqual(R.focusWindows(exhausted).windows.map(w => [w.remainingPercent, w.resetsAtMs]), [[0, now + 10 * min]]);
assert.equal(R.focusWindows(rotating).windows[0], rotating.accounts[1].windows[0]);
const monthly = provider({ plan_usage: { kind: 'usage_window', gauges: [{ label: 'Monthly', left_fraction: 0.1 }] }, usage: { accounts: [
  { ...drained, windows: [window('Session', 30)] },
  { ...usable, windows: [window('Session', 10), window('Weekly', 20), window('Opus week', 15)] },
] } });
assert.equal(R.focusWindows(monthly).account, monthly.accounts[1]);
assert.deepEqual(R.focusWindows(monthly).windows.map(w => w.label), ['Session', 'Weekly', 'Monthly']);
const grouped = { ...pool, windows: windows(window('Monthly', 20), window('Custom', 20), window('SESSION', 10), { ...session, scope: 'model' }) };
const groups = R.windowGroups(grouped);
assert.deepEqual(groups.map(g => [g.label, g.scope]), [['SESSION', 'account'], ['Session', 'model'], ['Opus week', 'model'], ['Monthly', 'account'], ['Custom', 'account']]);
assert.deepEqual(groups[0].entries.map(e => e.account?.id ?? null), [null, 'a', 'b']);
assert.equal(groups[0].entries[0].window, grouped.windows[0]);
const target = { slug: 'p', accountId: 'y', label: 'Session', scope: 'account' } as const;
for (const p of [rotating, monthly]) assert.equal(R.resolveDetail(target, [p])?.window, p.accounts[1].windows[0]);
assert.equal(R.resolveDetail(target, []), null);
assert.equal(R.resolveDetail(target, [provider({ usage: { windows: [session] } })]), null);
assert.equal(R.resolveDetail({ ...target, scope: 'model' }, [monthly]), null);
assert.equal(R.resolveDetail({ ...target, accountId: null, label: 'Monthly' }, [monthly])?.window, monthly.windows[0]);
assert.deepEqual(R.windowDetails({ ...nous, plan: 'Pro' }, windows(window('Session', 28, 130))[0], now), [
  ['プラン', 'Pro'], ['時間枠・対象', 'Session · アカウント全体'], ['残り', '72%'], ['使用済み', '28%'],
  ['次にリセット', '16:40（2時間10分後）'], ['現在のペース', '余裕あり'],
]);
assert.deepEqual(R.windowDetails(nous, nous.windows[1], now), [
  ['時間枠・対象', 'top_tier · モデル別'], ['残り', '0%'], ['使用済み', '100%'], ['次にリセット', '不明'],
]);

for (const t of Object.values(THEMES)) {
  let fillMin = Infinity, stateMin = Infinity;
  assert(contrast(t.fg, t.fill2) >= 4.5 && contrast(t.fg2, t.fill2) >= 4.5);
  for (const remaining of [72, 20, 19, 10]) {
    const compact = compactBarColors(t, remaining);
    if (remaining >= 20) assert.notEqual(compact.fill, t.blue);
    else assert.equal(compact.fill, t.warn);
    for (const slug of [...Object.keys(BRANDS), 'unknown']) {
      const { fill, edge, track } = richBarColors(t, remaining, slug, '');
      assert(contrast(t.fg, track) >= 4.5, `${t.scheme} reset chip`);
      fillMin = Math.min(fillMin, contrast(t.fg, fill));
      assert(fillMin >= 4.5, `${t.scheme} ${slug} ${remaining}: ${fillMin}`);
      if (remaining >= 20) assert.notEqual(fill, t.blue);
      else assert.equal(edge, t.warn);
      const pct = stateText(t, R.severity(remaining), fill, track);
      assert(contrast(pct, fill) >= 4.5 && contrast(pct, track) >= 4.5, `${t.scheme} ${slug} ${remaining} percent`);
    }
    for (const [first, ...rest] of [[t.fill2], [t.surface, t.fill], [t.warnbg], [t.red_t]]) {
      const fg = stateText(t, R.severity(remaining), first, ...rest);
      for (const bg of [first, ...rest]) {
        stateMin = Math.min(stateMin, contrast(fg, bg));
        assert(stateMin >= 4.5, `${t.scheme} ${bg} ${remaining}: ${stateMin}`);
      }
    }
  }
  console.log(`${t.scheme}: minimum contrast fill ${fillMin.toFixed(3)}, track ${contrast(t.fg, t.fill2).toFixed(3)}, state ${stateMin.toFixed(3)}`);
}

const a = { slug: 'a', name: 'A', usage: { windows: [session] } };
const b = { slug: 'b', name: 'B', usage: { windows: [], on_demand: true, summary_label: 'Monthly' } };
assert.deepEqual(R.onDemandSlugs({ providers: [a, { slug: 'c', usage: { on_demand: 'true' } }] }), []);
assert.deepEqual(R.onDemandSlugs({ providers: [a, b] }), ['b']);
const merged = R.mergePickerUsage({ providers: [a, b] }, { providers: [
  { slug: 'a', usage: { unavailable: true } }, { slug: 'b', name: 'X', usage: { windows: [weekly], warn_used_percent: 75,
    danger_used_percent: 95, model_shares: [{ model_id: 'opus', percent: 75 }, null, { model_id: 'wrong', percent: 200 }] } },
  { slug: 'other', usage: { unavailable: true } }] });
assert.equal(merged.providers.length, 2);
assert.equal(merged.providers[0], a);
assert.deepEqual(R.normalizeProviders(merged, now, 'b').map(p => [p.name, p.isCurrent, p.windows[0].kind]),
  [['B', true, 'weekly'], ['A', false, 'session']]);
assert.deepEqual(R.normalizeProviders({ providers: [{ slug: 'p', limit: { scope: 'account' }, usage: { unavailable: true } }] }), []);
for (const raw of [undefined, null, 42, [], 'x', { providers: [null, { slug: 'x', usage: { windows: [null, {}, { used_percent: NaN }],
  model_shares: 0, accounts: [false], on_demand: 1, unavailable: 'true' } }] }]) {
  assert.deepEqual(R.normalizeProviders(raw), []);
  assert.deepEqual(R.onDemandSlugs(raw), []);
}
assert(!R.hasUsageData({ providers: [] }));
assert(!R.hasUsageData({ providers: [{ slug: 'p', usage: null, limit: null }] }));
for (const p of [a, { slug: 'd', plan_usage }]) assert(R.hasUsageData({ providers: [null, { slug: 'q' }, p] }));
const coldPool = { slug: 'cold', usage: { accounts: [{ id: '1', state: 'unknown', windows: [] }] } };
assert(!R.hasUsageData({ providers: [coldPool] }));
assert(!R.hasUsageData({ provider: 'a', providers: [a, coldPool] }));
const partial = { provider: 'empty', providers: [a, { slug: 'empty', usage: { windows: [] } }] };
assert(!R.hasUsageData(partial));
assert(R.hasUsageData(partial, 'a'));
assert(!R.hasUsageData(partial, 'missing'));
assert(!R.hasUsageData({ providers: [a, { slug: 'empty', is_current: true }] }));
for (const code of ['rate_limit', 'usage_window', 'insufficient_quota']) {
  assert(R.isQuotaError({ status: 'error', error_surface: { layer: 'provider', code, retryable: true } }));
}
assert(R.isQuotaError({ status: 'error', failure_reason: 'billing' }));
assert(R.isQuotaError({ status: 'error', error_surface: { usage_limit: { gauge_id: 'week', scope: 'all', limit_name: 'Weekly', message: 'paused' } } }));
assert(!R.isQuotaError({ status: 'error', error_surface: { code: 'auth', usage_limit: null } }));
assert(R.isQuotaError({ status: 429 }));
assert(R.isQuotaError(Error('insufficient_quota')));
assert(!R.isQuotaError('timeout'));
// Mount one subscriber without RN. Hold model.options open while quota/auth events arrive.
const owner = {}, cleanup: Function[] = [];
const requests: { profile: string; refresh?: boolean; resolve: (value: unknown) => void }[] = [];
let emit: Function;
const client = {
  getSnapshot: () => ({ state: 'connected' }),
  onEvent: (fn: Function) => { emit = fn; return () => {}; },
  readRpc: (method: string, params: { profile: string }) => {
    assert.equal(method, 'model.options');
    assert(!('session_id' in params));
    return new Promise(resolve => requests.push({ ...params, resolve }));
  },
};
mock.module('react', () => ({
  useSyncExternalStore: (subscribe: Function, read: Function) => { cleanup.push(subscribe(() => {})); return read(); },
  useEffect: (effect: Function) => { const dispose = effect(); if (dispose) cleanup.push(dispose); },
  useState: () => [0, () => {}],
}));
mock.module('../src/hermes/client-context', () => ({ useHermesClient: () => client, useAuthState: client.getSnapshot }));
mock.module('../src/storage/account-data', () => ({ currentAccount: () => owner, onAccountChange: () => () => {} }));
mock.module('../src/storage/account-scope', () => ({ scopeOf: () => 'owner' }));
mock.module('../src/features/chat/logic/api', () => ({ chatProfile: () => 'default' }));
const { useRateLimits, invalidateRateLimits: invalidate } = await import('../src/features/rate-limits/useRateLimits');
const invalidateRateLimits = (profile?: string) => invalidate(client as unknown as Parameters<typeof invalidate>[0], profile);
const chat = useRateLimits({ profile: 'bot', provider: 'a' });
assert.deepEqual(chat.routeParams, { profile: 'bot', provider: 'a' });
useRateLimits(chat.routeParams); // The shared screen reuses the profile's pending request.
const quota = () => emit({ type: 'message.complete', session_id: 's', payload: { status: 'error', error_surface: { code: 'rate_limit' } } });
quota(); quota();
assert.equal(requests.length, 1);
requests[0].resolve({ providers: [a] });
await Promise.resolve();
assert.equal(requests.length, 2);
assert.equal(requests[1].refresh, true);
quota();
requests[1].resolve({ providers: [a] });
await Promise.resolve();
assert.equal(requests.length, 2);
invalidateRateLimits('other');
assert.equal(requests.length, 2);
invalidateRateLimits('default');
assert.equal(requests[2].profile, 'bot');
quota();
invalidateRateLimits();
requests[2].resolve({ providers: [a] });
await Promise.resolve();
assert.equal(requests.length, 4);
quota();
cleanup.forEach(fn => fn());
requests[3].resolve({ providers: [a] });
await Promise.resolve();
assert.equal(requests.length, 4);
cleanup.length = 0;
const timers: Function[] = [];
const originalTimeout = globalThis.setTimeout;
try {
  globalThis.setTimeout = ((fn: Function, delay: number) => { if (delay === 3000) timers.push(fn); }) as typeof setTimeout;
  const mount = () => useRateLimits({ profile: 'other', provider: 'empty' });
  mount();
  requests[4].resolve({ ...partial, provider: 'a' });
  await Promise.resolve();
  assert.equal(mount().providers[0].slug, 'a'); // Healthy provider stays visible while waiting.
  assert.equal(timers.length, 1);
  timers[0](); timers[0]();
  requests[5].resolve(partial);
  await Promise.resolve();
  mount();
  assert.equal(timers.length, 1);
  assert.equal(requests.length, 6);
} finally {
  globalThis.setTimeout = originalTimeout;
  cleanup.forEach(fn => fn());
}
console.log('rate limits: providers, windows, pace, formatting, picker, retry, quota refresh and auth invalidation OK');
