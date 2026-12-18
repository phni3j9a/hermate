// bun poc/test-usage-analytics.ts — Usage analytics normalization, formatting, store/hook and demo backend.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { FEATURE_IDS, normalizeHubCardOrder, normalizePinnedTabs, visibleTabRoutes } from '../src/navigation/hub-layout';
import { searchSections } from '../src/features/hub/search-logic';
import {
  fetchUsageAnalytics, isUsageAnalyticsResponse, isUsageUnsupported, usageAnalyticsPath, UsageUnsupportedError,
  type UsageClient,
} from '../src/features/usage/api';
import {
  USAGE_METRICS, USAGE_PERIOD_OPTIONS, USAGE_PERIODS, calendarDayMs, calendarDayString, clampUsageDays,
  formatCompactTokens, formatCost, normalizeUsageAnalytics, shortDayLabel, usageMetricSeries, usageMetricValue,
  weekdayLabel,
} from '../src/features/usage/logic';
import type { UsageAnalyticsResponse, UsageDay } from '../src/features/usage/types';
import { DemoBackend } from '../src/hermes/demo/backend';

const rawTotals = (patch: Partial<UsageAnalyticsResponse['totals']> = {}): UsageAnalyticsResponse['totals'] => ({
  total_input: 0, total_output: 0, total_cache_read: 0, total_reasoning: 0,
  total_estimated_cost: 0, total_actual_cost: 0, total_sessions: 0, total_api_calls: 0, ...patch,
});
const rawResponse = (patch: Partial<UsageAnalyticsResponse> = {}): UsageAnalyticsResponse => ({
  daily: [], by_model: [], totals: rawTotals(), period_days: 7, ...patch,
});
const rawDay = (day: string, patch: Partial<UsageAnalyticsResponse['daily'][number]> = {}) => ({
  day, input_tokens: 100, output_tokens: 40, cache_read_tokens: 25, reasoning_tokens: 6,
  estimated_cost: 0.5, actual_cost: 0.25, sessions: 1, api_calls: 2, ...patch,
});
const usageDay = (day: string, patch: Partial<UsageDay> = {}): UsageDay => ({
  day, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, reasoningTokens: 0, tokens: 0,
  estimatedCost: 0, actualCost: 0, sessions: 0, apiCalls: 0, ...patch,
});

// --- Part 1: Rate Limits → Usage migration and search aliases ---
assert.deepEqual(FEATURE_IDS, ['agents', 'connectors', 'kanban', 'usage', 'settings']);
assert.deepEqual(normalizePinnedTabs(['rateLimits']), ['usage']);
assert.deepEqual(normalizePinnedTabs(['rateLimits', 'usage']), ['usage']);
assert.deepEqual(normalizePinnedTabs(['settings', 'rateLimits', 'agents']), ['settings', 'usage', 'agents']);
assert.deepEqual(normalizeHubCardOrder(['rateLimits', 'usage']), ['usage', 'agents', 'connectors', 'kanban', 'settings']);
assert.deepEqual(normalizeHubCardOrder(['agents', 'connectors', 'rateLimits', 'settings']),
  ['agents', 'connectors', 'usage', 'settings', 'kanban']);
assert.deepEqual(visibleTabRoutes(FEATURE_IDS), ['Agents', 'Connectors', 'KanbanTab', 'UsageTab', 'SettingsTab', 'Hub']);

const emptyResults = { agents: { data: [] }, connectors: { data: [] } } as const;
for (const query of ['レート制限', '利用枠', 'rate limits', 'rate limit', '使用状況', 'usage', '使用量', 'コスト', 'cost',
  'トークン', 'tokens', 'analytics', '料金', 'セッション数']) {
  const hits = searchSections('all', query, emptyResults).sections.flatMap(s => s.data);
  const hit = hits.find(r => r.target === 'usage');
  assert(hit, `${query} finds Usage`);
  assert.equal(hit.title, 'Usage');
  assert.equal(hit.icon, 'activity');
}

// --- calendar and normalization ---
assert.equal(calendarDayMs('2025-02-29'), null);
assert.equal(calendarDayMs('2024-02-29'), Date.UTC(2024, 1, 29));
assert.equal(calendarDayString(Date.UTC(2025, 0, 1)), '2025-01-01');
assert.equal(shortDayLabel('2025-01-01'), '1/1');
assert.equal(shortDayLabel('2025-05-03'), '5/3');
assert.equal(shortDayLabel('bad'), '');
assert.equal(weekdayLabel('2025-01-01'), '水');
assert.equal(weekdayLabel('2024-12-31'), '火');
assert.equal(weekdayLabel('2024-02-29'), '木');
assert.deepEqual(USAGE_PERIODS, [7, 30, 90]);
assert.deepEqual(USAGE_PERIOD_OPTIONS, [
  { value: 7, label: '7D' }, { value: 30, label: '30D' }, { value: 90, label: '90D' },
]);
assert.deepEqual([...USAGE_METRICS], ['cost', 'tokens', 'sessions', 'apiCalls']);
assert.deepEqual([0, 999, 1000, 1200, 34500, 1_200_000, 1_200_000_000, 999_950, NaN].map(formatCompactTokens),
  ['0', '999', '1K', '1.2K', '34.5K', '1.2M', '1.2B', '1M', '0']);
assert.deepEqual([0, 0.004, 0.005, 0.1, 12.34, NaN].map(formatCost),
  ['$0.00', '<$0.01', '$0.01', '$0.10', '$12.34', '$0.00']);
assert.deepEqual([NaN, -5, 0, 0.5, 7, 999].map(clampUsageDays), [30, 1, 1, 1, 7, 365]);

// Missing days are filled with zeros across month/year boundaries, using pure calendar arithmetic.
const filled = normalizeUsageAnalytics(rawResponse({
  period_days: 7,
  daily: [
    rawDay('2025-01-01', { input_tokens: 10, output_tokens: 5, cache_read_tokens: 3, reasoning_tokens: 2,
      estimated_cost: 1, actual_cost: 0.5, sessions: 1, api_calls: 2 }),
    rawDay('2025-01-03', { input_tokens: 20, output_tokens: 7, cache_read_tokens: 1, reasoning_tokens: 1,
      estimated_cost: 2, actual_cost: 0, sessions: 2, api_calls: 4 }),
  ],
}), { today: '2025-01-04' });
assert.deepEqual(filled.days.map(d => d.day),
  ['2024-12-29', '2024-12-30', '2024-12-31', '2025-01-01', '2025-01-02', '2025-01-03', '2025-01-04']);
assert.deepEqual(filled.days[3], {
  day: '2025-01-01', inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, reasoningTokens: 2, tokens: 15,
  estimatedCost: 1, actualCost: 0.5, sessions: 1, apiCalls: 2,
});
assert.deepEqual(filled.days[6], usageDay('2025-01-04'));
assert.equal(normalizeUsageAnalytics(rawResponse({ period_days: 7 }), { today: '2025-03-10' }).days.length, 7);
assert.equal(normalizeUsageAnalytics(rawResponse({ period_days: 7 }), { today: '2025-03-10' }).days[0].day, '2025-03-04');

// The window never drops server days: union of the device N-day window and all returned days (e.g. N+1 boundary).
const union = normalizeUsageAnalytics(rawResponse({
  period_days: 7,
  daily: [rawDay('2024-12-24'), rawDay('2025-01-06')],
}), { today: '2025-01-01' });
assert.equal(union.days[0].day, '2024-12-24');
assert.equal(union.days.at(-1)?.day, '2025-01-06');
assert.equal(union.days.length, 14);
assert(union.days.some(d => d.day === '2024-12-26'));
const boundary = normalizeUsageAnalytics(rawResponse({
  period_days: 7,
  daily: Array.from({ length: 8 }, (_, i) => rawDay(calendarDayString(Date.UTC(2025, 1, 23 + i)))),
}), { today: '2025-03-02' });
assert.equal(boundary.days.length, 8);
assert.equal(boundary.days[0].day, '2025-02-23');
assert.equal(boundary.days.at(-1)?.day, '2025-03-02');

// Empty period with null sums → all zeros, no NaN.
const nullTotals = {
  total_input: null, total_output: null, total_cache_read: null, total_reasoning: null,
  total_estimated_cost: null, total_actual_cost: null, total_sessions: null, total_api_calls: null,
};
const empty = normalizeUsageAnalytics({
  daily: [], by_model: [], period_days: 30, totals: nullTotals,
} as unknown as UsageAnalyticsResponse, { today: '2025-05-03' });
assert.equal(empty.days.length, 30);
assert.equal(empty.days[0].day, '2025-04-04');
assert.equal(empty.days.at(-1)?.day, '2025-05-03');
assert.equal(empty.models.length, 0);
for (const day of empty.days) for (const value of Object.values(day)) if (typeof value === 'number') assert.equal(value, 0);
for (const value of Object.values(empty.totals)) assert.equal(value, 0);
assert(Number.isFinite(usageMetricSeries(empty.days, 'cost', empty.periodDays).average));

const nullRows = normalizeUsageAnalytics(rawResponse({
  period_days: 1,
  daily: [{ day: '2025-05-03', input_tokens: null, output_tokens: undefined as unknown as null,
    cache_read_tokens: null, reasoning_tokens: NaN as unknown as null, estimated_cost: null, actual_cost: null,
    sessions: null, api_calls: undefined as unknown as null }],
  by_model: [{ model: 'm', input_tokens: null, output_tokens: NaN as unknown as null, estimated_cost: null,
    sessions: null, api_calls: null }],
  totals: nullTotals,
}), { today: '2025-05-03' });
assert.deepEqual(nullRows.days[0], usageDay('2025-05-03'));
assert.deepEqual(nullRows.models[0], {
  model: 'm', inputTokens: 0, outputTokens: 0, tokens: 0, estimatedCost: 0, sessions: 0, apiCalls: 0,
  costShare: 0, tokenShare: 0,
});
for (const value of Object.values(nullRows.totals)) assert.equal(value, 0);

// Totals come from `totals` (not by_model/daily); cost fields are never added; shares are relative to by_model.
const sample = normalizeUsageAnalytics(rawResponse({
  period_days: 2,
  daily: [rawDay('2025-03-01', { input_tokens: 100, output_tokens: 50, cache_read_tokens: 40, reasoning_tokens: 20,
    estimated_cost: 2, actual_cost: 0.5, sessions: 1, api_calls: 3 })],
  by_model: [
    { model: 'B', input_tokens: 10, output_tokens: 90, estimated_cost: 1, sessions: 1, api_calls: 1 },
    { model: 'A', input_tokens: 100, output_tokens: 20, estimated_cost: 2, sessions: 2, api_calls: 2 },
    { model: 'C', input_tokens: 50, output_tokens: 0, estimated_cost: 2, sessions: 1, api_calls: 1 },
  ],
  totals: rawTotals({ total_input: 100, total_output: 50, total_cache_read: 40, total_reasoning: 20,
    total_estimated_cost: 3.25, total_actual_cost: 1.1, total_sessions: 4, total_api_calls: 9 }),
}), { today: '2025-03-02' });
assert.equal(sample.days.length, 2);
assert.equal(sample.days[1].day, '2025-03-02');
assert.deepEqual(sample.totals, {
  inputTokens: 100, outputTokens: 50, cacheReadTokens: 40, reasoningTokens: 20, tokens: 150,
  estimatedCost: 3.25, actualCost: 1.1, sessions: 4, apiCalls: 9,
});
assert.equal(sample.totals.estimatedCost + sample.totals.actualCost, 4.35);
assert.deepEqual(sample.models.map(m => m.model), ['A', 'C', 'B']);
assert.equal(sample.models[0].costShare, 2 / 5);
assert.equal(sample.models[0].tokenShare, 120 / 270);
assert.ok(Math.abs(sample.models.reduce((sum, m) => sum + m.costShare, 0) - 1) < 1e-12);
assert.ok(Math.abs(sample.models.reduce((sum, m) => sum + m.tokenShare, 0) - 1) < 1e-12);

// Metric series use estimated cost (never estimated + actual), input+output tokens, sessions and api calls.
const cost = usageMetricSeries(sample.days, 'cost', sample.periodDays);
assert.deepEqual(cost, { metric: 'cost', values: [2, 0], total: 2, average: 1, peak: { day: '2025-03-01', value: 2 } });
assert.deepEqual(usageMetricSeries(sample.days, 'tokens', sample.periodDays),
  { metric: 'tokens', values: [150, 0], total: 150, average: 75, peak: { day: '2025-03-01', value: 150 } });
assert.deepEqual(usageMetricSeries(sample.days, 'sessions', sample.periodDays),
  { metric: 'sessions', values: [1, 0], total: 1, average: 0.5, peak: { day: '2025-03-01', value: 1 } });
assert.deepEqual(usageMetricSeries(sample.days, 'apiCalls', sample.periodDays),
  { metric: 'apiCalls', values: [3, 0], total: 3, average: 1.5, peak: { day: '2025-03-01', value: 3 } });
assert.equal(usageMetricValue(usageDay('x', { inputTokens: 8, outputTokens: 2, tokens: 10, cacheReadTokens: 5, reasoningTokens: 3 }),
  'tokens'), 10);
const ties = usageMetricSeries([
  usageDay('2025-01-01', { estimatedCost: 4 }),
  usageDay('2025-01-02', { estimatedCost: 4 }),
  usageDay('2025-01-03', { estimatedCost: 1 }),
], 'cost', 3);
assert.deepEqual(ties.peak, { day: '2025-01-01', value: 4 });
assert.equal(ties.total, 9);
assert.equal(ties.average, 3);
assert.deepEqual(usageMetricSeries([], 'cost', 7), { metric: 'cost', values: [], total: 0, average: 0, peak: { day: '', value: 0 } });
// Daily average divides the period total by the server's periodDays, not the TZ-dependent zero-filled window.
const serverWeek = rawResponse({
  period_days: 7,
  daily: [rawDay('2025-06-23', { estimated_cost: 3 }), rawDay('2025-06-30', { estimated_cost: 4 })],
});
const sameDayTz = normalizeUsageAnalytics(serverWeek, { today: '2025-06-30' });
const nextDayTz = normalizeUsageAnalytics(serverWeek, { today: '2025-07-01' });
assert.equal(sameDayTz.days.length, 8);
assert.equal(nextDayTz.days.length, 9);
const sameDaySeries = usageMetricSeries(sameDayTz.days, 'cost', sameDayTz.periodDays);
const nextDaySeries = usageMetricSeries(nextDayTz.days, 'cost', nextDayTz.periodDays);
assert.equal(sameDaySeries.total, 7);
assert.equal(nextDaySeries.total, 7);
assert.equal(sameDaySeries.average, 1);
assert.equal(nextDaySeries.average, 1);
assert.equal(usageMetricSeries(sample.days, 'cost', 4).average, 0.5);
assert.equal(usageMetricSeries(sample.days, 'cost', 0).average, 0);
assert.equal(usageMetricSeries(sample.days, 'cost', -2).average, 0);

// --- API: unsupported vs transient ---
const clientOf = (impl: (path: string) => Promise<unknown>) =>
  ({ requestJson: impl }) as unknown as UsageClient;
assert.equal(usageAnalyticsPath('default', 7), '/api/analytics/usage?days=7&profile=default');
assert.equal(usageAnalyticsPath('', 30), '/api/analytics/usage?days=30');
assert.equal(usageAnalyticsPath('研究 bot', 400),
  '/api/analytics/usage?days=365&profile=%E7%A0%94%E7%A9%B6%20bot');
assert.equal(isUsageAnalyticsResponse(rawResponse()), true);
for (const bad of [null, undefined, 1, 'x', [], {}, { daily: [] }, { daily: [], by_model: [], totals: {}, period_days: '7' }]) {
  assert.equal(isUsageAnalyticsResponse(bad), false);
}
for (const error of [
  Object.assign(Error('Gateway HTTP 404'), { status: 404 }),
  Object.assign(Error('Gateway HTTP 405'), { status: 405 }),
  Object.assign(Error('Gateway HTTP 501'), { status: 501 }),
  new SyntaxError('Unexpected token <'),
  Error('No HTTP session'),
]) {
  await assert.rejects(
    fetchUsageAnalytics(clientOf(async () => { throw error; }), { days: 7, profile: 'p' }),
    (e: unknown) => e instanceof UsageUnsupportedError && isUsageUnsupported(e),
  );
}
await assert.rejects(
  fetchUsageAnalytics(clientOf(async () => ({ daily: [] })), { days: 7 }),
  (e: unknown) => isUsageUnsupported(e),
);
for (const error of [
  Object.assign(Error('Gateway HTTP 503'), { status: 503 }),
  Object.assign(Error('Gateway HTTP 401'), { status: 401 }),
  Error('Network request failed'),
]) {
  await assert.rejects(
    fetchUsageAnalytics(clientOf(async () => { throw error; }), { days: 7 }),
    (e: unknown) => !isUsageUnsupported(e),
  );
}
let seenPath = '';
const fetched = await fetchUsageAnalytics(
  clientOf(async (path) => { seenPath = path; return rawResponse({ period_days: 7 }); }),
  { days: 7, profile: 'bot' },
);
assert.equal(seenPath, '/api/analytics/usage?days=7&profile=bot');
assert.equal(fetched.period_days, 7);

// --- Demo backend: 7/30/90 across profiles ---
const demo = new DemoBackend();
const demoResponse = async (backend: DemoBackend, days: number, profile?: string): Promise<UsageAnalyticsResponse> => {
  const query = `days=${days}${profile === undefined ? '' : `&profile=${encodeURIComponent(profile)}`}`;
  const response = backend.http(`/api/analytics/usage?${query}`);
  assert.equal(response.status, 200);
  return await response.json() as UsageAnalyticsResponse;
};
const localDayOffset = (offset: number) => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const demoProfiles = ['default', 'research-bot', 'daily-helper'] as const;
const knownDemoModels = new Set(['Luna Mini', 'Luna Plus', 'Opus', 'Sonnet']);
const demoAuxModels: Record<(typeof demoProfiles)[number], Set<string>> = {
  default: new Set(['Opus']),
  'research-bot': new Set(['Opus', 'Luna Mini']),
  'daily-helper': new Set(['Sonnet']),
};
const demoCache = new Map<string, UsageAnalyticsResponse>();
for (const profile of demoProfiles) {
  for (const days of [7, 30, 90] as const) {
    const res = await demoResponse(demo, days, profile);
    demoCache.set(`${profile}:${days}`, res);
    assert.equal(res.period_days, days);
    assert(res.daily.length > 0 && res.daily.length < days, `${profile}/${days}: zero-usage days omitted`);
    const dayStrings = res.daily.map(r => r.day);
    assert.deepEqual(dayStrings, [...dayStrings].sort());
    assert.equal(new Set(dayStrings).size, dayStrings.length);
    for (const day of dayStrings) assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
    if (days === 7) {
      assert.equal(res.daily.length, 6, `${profile}/7 has exactly one omitted day`);
      assert.equal(dayStrings.at(-1), localDayOffset(0));
      const expected = new Set(Array.from({ length: 7 }, (_, i) => localDayOffset(i)));
      for (const day of dayStrings) assert(expected.has(day), `${day} is a local calendar day`);
    }
    const sum = {
      input: res.daily.reduce((s, r) => s + (r.input_tokens ?? 0), 0),
      output: res.daily.reduce((s, r) => s + (r.output_tokens ?? 0), 0),
      cache: res.daily.reduce((s, r) => s + (r.cache_read_tokens ?? 0), 0),
      reasoning: res.daily.reduce((s, r) => s + (r.reasoning_tokens ?? 0), 0),
      estimated: res.daily.reduce((s, r) => s + (r.estimated_cost ?? 0), 0),
      actual: res.daily.reduce((s, r) => s + (r.actual_cost ?? 0), 0),
      sessions: res.daily.reduce((s, r) => s + (r.sessions ?? 0), 0),
      apiCalls: res.daily.reduce((s, r) => s + (r.api_calls ?? 0), 0),
    };
    assert.equal(res.totals.total_input, sum.input);
    assert.equal(res.totals.total_output, sum.output);
    assert.equal(res.totals.total_cache_read, sum.cache);
    assert.equal(res.totals.total_reasoning, sum.reasoning);
    assert.ok(Math.abs((res.totals.total_estimated_cost ?? 0) - sum.estimated) < 1e-9);
    assert.ok(Math.abs((res.totals.total_actual_cost ?? 0) - sum.actual) < 1e-9);
    assert.equal(res.totals.total_sessions, sum.sessions);
    assert.equal(res.totals.total_api_calls, sum.apiCalls);
    assert.ok(sum.estimated > 0 && sum.actual > 0 && sum.actual < sum.estimated);
    assert.ok(res.daily.some(r => (r.cache_read_tokens ?? 0) > 0));
    assert.ok(res.daily.some(r => (r.reasoning_tokens ?? 0) > 0));
    assert(res.by_model.length >= 2 && res.by_model.length <= 4, `${profile}: 2-4 models`);
    for (const model of res.by_model) {
      assert(knownDemoModels.has(model.model), `known demo model ${model.model}`);
      assert.ok((model.input_tokens ?? 0) > 0 && (model.output_tokens ?? 0) > 0);
      assert.ok((model.estimated_cost ?? 0) > 0);
      if (demoAuxModels[profile].has(model.model)) {
        assert.equal(model.sessions, 0, `${profile}: aux-only ${model.model} has 0 sessions`);
      } else {
        assert.ok((model.sessions ?? 0) > 0);
      }
      assert.ok((model.api_calls ?? 0) > 0);
    }
    assert.equal(res.by_model.reduce((s, m) => s + (m.sessions ?? 0), 0), res.totals.total_sessions);
    const modelCost = res.by_model.reduce((s, m) => s + (m.estimated_cost ?? 0), 0);
    assert.ok(modelCost > (res.totals.total_estimated_cost ?? 0), 'aux usage is merged into by_model only');
    assert.deepEqual(await demoResponse(demo, days, profile), res, 'deterministic');
  }
}
for (const days of [7, 30, 90] as const) {
  const a = JSON.stringify(demoCache.get(`default:${days}`));
  const b = JSON.stringify(demoCache.get(`research-bot:${days}`));
  const c = JSON.stringify(demoCache.get(`daily-helper:${days}`));
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.notEqual(b, c);
}
assert((demoCache.get('default:30')!.totals.total_sessions ?? 0) > (demoCache.get('default:7')!.totals.total_sessions ?? 0));
assert.deepEqual(await demoResponse(demo, 7), demoCache.get('default:7'));
for (const days of [1, 14, 365]) {
  const res = await demoResponse(demo, days, 'default');
  assert.equal(res.period_days, days);
  assert(res.daily.length > 0 && res.daily.length <= days);
  assert(res.by_model.length >= 2 && res.by_model.length <= 4);
}
for (const query of ['days=0', 'days=366', 'days=abc', 'days=7.5']) {
  assert.throws(() => demo.http(`/api/analytics/usage?${query}`), /HTTP 422/);
}
demo.dispose();

// --- Store + hook (non-React harness, like poc/test-rate-limits.ts) ---
const ownerA = { scope: null as string | null, epoch: 1, demo: false };
const ownerB = { scope: null as string | null, epoch: 2, demo: false };
let currentOwner = ownerA;
let auth = {
  state: 'connected', origin: 'https://a.example', username: 'owner', subject: 'owner', issuer: null as string | null,
};
const profileRows = [{ name: 'default', path: 'default' }, { name: 'research-bot', path: 'research-bot' }];
type PendingRequest = { path: string; resolve: (value: unknown) => void; reject: (error: unknown) => void };
const requests: PendingRequest[] = [];
const makeClient = () => ({
  getSnapshot: () => ({ state: 'connected' }),
  requestJson: <T,>(path: string) => new Promise<T>((resolve, reject) => {
    requests.push({ path, resolve: resolve as (value: unknown) => void, reject });
  }),
});
let client = makeClient();
const cleanups: (() => void)[] = [];

let focusEffect: (() => void | (() => void)) | null = null;
mock.module('react', () => ({
  useSyncExternalStore: (subscribe: (listener: () => void) => () => void, read: () => unknown) => {
    const dispose = subscribe(() => {});
    if (typeof dispose === 'function') cleanups.push(dispose);
    return read();
  },
  useEffect: (effect: () => void | (() => void)) => {
    const dispose = effect();
    if (typeof dispose === 'function') cleanups.push(dispose);
  },
  useCallback: (fn: (...args: unknown[]) => unknown) => fn,
}));
mock.module('@react-navigation/native', () => ({
  // Run on mount like a focused screen; retain the callback so tests can simulate refocus.
  useFocusEffect: (effect: () => void | (() => void)) => {
    focusEffect = effect;
    const dispose = effect();
    if (typeof dispose === 'function') cleanups.push(dispose);
  },
}));
mock.module('../src/hermes/client-context', () => ({
  useHermesClient: () => client,
  useAuthState: () => auth,
  useProfiles: () => profileRows,
}));
mock.module('../src/storage/account-data', () => ({
  currentAccount: () => currentOwner,
  onAccountChange: () => () => {},
  enterDemoAccount: () => () => {},
  pendingAccountCleanup: () => undefined,
}));
mock.module('../src/storage/account-scope', () => ({
  scopeOf: (snap: { origin?: string | null; username?: string | null }) =>
    snap.origin && snap.username ? `scope:${snap.origin}` : null,
}));
mock.module('../src/features/chat/logic/api', () => ({ chatProfile: () => 'default' }));

const { useUsageAnalytics, createUsageStore } = await import('../src/features/usage/useUsageAnalytics');
const { HermesClient } = await import('../src/hermes/transport/client');
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

// Demo client.requestJson routes through DemoBackend.http().
const demoForClient = new DemoBackend();
const demoClient = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
await demoClient.startDemo(demoForClient);
const viaClient = await demoClient.requestJson<UsageAnalyticsResponse>('/api/analytics/usage?days=7&profile=default');
const directResponse = demoForClient.http('/api/analytics/usage?days=7&profile=default');
const direct = await directResponse.json() as UsageAnalyticsResponse;
assert.deepEqual(viaClient, direct);
demoClient.stopDemo();
demoForClient.dispose();

// Period switching, stale response isolation, cached switch-back, forced refresh and profiles.
requests.length = 0;
client = makeClient();
const initial = useUsageAnalytics({ days: 7, profile: 'default' });
assert.equal(initial.loading, true);
assert.equal(initial.profile, 'default');
assert.deepEqual(initial.profiles, profileRows);
assert.equal(requests.length, 1);
assert.equal(requests[0].path, '/api/analytics/usage?days=7&profile=default');
const switched = useUsageAnalytics({ days: 30, profile: 'default' });
assert.equal(requests.length, 2);
assert.equal(requests[1].path, '/api/analytics/usage?days=30&profile=default');
requests[1].resolve(rawResponse({ period_days: 30, totals: rawTotals({ total_input: 300, total_output: 30, total_sessions: 3 }) }));
await flush();
const month = useUsageAnalytics({ days: 30, profile: 'default' });
assert.equal(month.data?.totals.inputTokens, 300);
assert.equal(month.data?.periodDays, 30);
assert.equal(month.loading, false);
assert.equal(month.refreshing, false);
assert.equal(typeof month.checkedAt, 'number');
assert.equal(requests.length, 2);
// A late response for the previous period must never show in the current one.
requests[0].resolve(rawResponse({ period_days: 7, totals: rawTotals({ total_input: 700, total_output: 70, total_sessions: 7 }) }));
await flush();
const monthAgain = useUsageAnalytics({ days: 30, profile: 'default' });
assert.equal(monthAgain.data?.totals.inputTokens, 300);
assert.equal(requests.length, 2);
// Switching back within the TTL is instant; refresh forces a fetch.
const week = useUsageAnalytics({ days: 7, profile: 'default' });
assert.equal(week.data?.totals.inputTokens, 700);
assert.equal(week.loading, false);
assert.equal(requests.length, 2);
const refreshPromise = week.refresh();
assert.equal(requests.length, 3);
assert.equal(requests[2].path, '/api/analytics/usage?days=7&profile=default');
requests[2].resolve(rawResponse({ period_days: 7, totals: rawTotals({ total_input: 800 }) }));
await refreshPromise;
const refreshedWeek = useUsageAnalytics({ days: 7, profile: 'default' });
assert.equal(refreshedWeek.data?.totals.inputTokens, 800);
assert.equal(requests.length, 3);

// Profile switching fetches only usage analytics; a late response for another profile stays isolated.
const researchFirst = useUsageAnalytics({ days: 7, profile: 'research-bot' });
assert.equal(requests.length, 4);
assert.equal(requests[3].path, '/api/analytics/usage?days=7&profile=research-bot');
const defaultAgain = useUsageAnalytics({ days: 7, profile: 'default' });
assert.equal(requests.length, 4);
requests[3].resolve(rawResponse({ period_days: 7, totals: rawTotals({ total_input: 777 }) }));
await flush();
assert.equal(researchFirst.profile, 'research-bot');
assert.equal(useUsageAnalytics({ days: 7, profile: 'research-bot' }).data?.totals.inputTokens, 777);
assert.equal(useUsageAnalytics({ days: 7, profile: 'default' }).data?.totals.inputTokens, 800);
assert.equal(defaultAgain.profile, 'default');

// Auth origin/scope change gets a fresh store; the previous connection's late response is ignored.
const originAFirst = useUsageAnalytics({ days: 7, profile: 'origin-test' });
assert.equal(requests.length, 5);
auth = { ...auth, origin: 'https://b.example' };
const originBFirst = useUsageAnalytics({ days: 7, profile: 'origin-test' });
assert.equal(requests.length, 6);
requests[5].resolve(rawResponse({ period_days: 7, totals: rawTotals({ total_input: 222 }) }));
await flush();
requests[4].resolve(rawResponse({ period_days: 7, totals: rawTotals({ total_input: 111 }) }));
await flush();
assert.equal(originAFirst.profile, 'origin-test');
assert.equal(originBFirst.profile, 'origin-test');
assert.equal(useUsageAnalytics({ days: 7, profile: 'origin-test' }).data?.totals.inputTokens, 222);
auth = { ...auth, origin: 'https://a.example' };

// Offline: no fetch and offline is exposed.
auth = { ...auth, state: 'offline', origin: 'https://offline.example' };
const offlineCount = requests.length;
const offline = useUsageAnalytics({ days: 7, profile: 'default' });
assert.equal(offline.offline, true);
assert.equal(offline.loading, false);
assert.equal(offline.data, null);
assert.equal(requests.length, offlineCount);
auth = { ...auth, state: 'connected', origin: 'https://c.example' };

// Hook unsupported (404) vs transient error states.
const hookUnsupported = useUsageAnalytics({ days: 7, profile: 'default' });
requests.at(-1)!.reject(Object.assign(Error('Gateway HTTP 404'), { status: 404 }));
await flush();
const hookUnsupportedAgain = useUsageAnalytics({ days: 7, profile: 'default' });
assert.equal(hookUnsupported.loading, true);
assert.equal(hookUnsupportedAgain.unsupported, true);
assert.equal(hookUnsupportedAgain.loading, false);
assert.equal(hookUnsupportedAgain.error, null);
assert.equal(hookUnsupportedAgain.data, null);
const hookTransient = useUsageAnalytics({ days: 7, profile: 'transient-hook' });
requests.at(-1)!.reject(Error('Network request failed'));
await flush();
const hookTransientAgain = useUsageAnalytics({ days: 7, profile: 'transient-hook' });
assert.equal(hookTransientAgain.unsupported, false);
assert.equal(hookTransientAgain.loading, false);
assert.equal(hookTransientAgain.error, '使用量を取得できませんでした');
assert.equal(hookTransientAgain.data, null);

// Focus regains trigger a TTL-respecting auto load: no duplicate fetch on mount, refresh after >5 min.
const realNow = Date.now;
let fakeNow = realNow();
Date.now = () => fakeNow;
try {
  const beforeFocus = requests.length;
  const focused = useUsageAnalytics({ days: 7, profile: 'focus-profile' });
  assert.equal(requests.length, beforeFocus + 1, 'mount effects + focus effect fetch once');
  assert.equal(focused.loading, true);
  requests.at(-1)!.resolve(rawResponse({ period_days: 7, totals: rawTotals({ total_input: 100 }) }));
  await flush();
  focusEffect?.();
  assert.equal(requests.length, beforeFocus + 1, 'refocus within TTL does not refetch');
  fakeNow += 5 * 60_000 + 1;
  focusEffect?.();
  assert.equal(requests.length, beforeFocus + 2, 'refocus after TTL refetches');
  assert.equal(useUsageAnalytics({ days: 7, profile: 'focus-profile' }).refreshing, true);
  requests.at(-1)!.resolve(rawResponse({ period_days: 7, totals: rawTotals({ total_input: 200 }) }));
  await flush();
  const refocused = useUsageAnalytics({ days: 7, profile: 'focus-profile' });
  assert.equal(refocused.data?.totals.inputTokens, 200);
  assert.equal(refocused.refreshing, false);
  assert.equal(requests.length, beforeFocus + 2);
} finally {
  Date.now = realNow;
}

// Store-level stale refresh guard (request tokens) and owner guard.
currentOwner = ownerA;
const staleStore = createUsageStore(client, ownerA, 'stale-profile', 30);
const p1 = staleStore.refresh();
const req1 = requests.at(-1)!;
const p2 = staleStore.refresh();
const req2 = requests.at(-1)!;
assert.notEqual(req1, req2);
assert.equal(staleStore.getSnapshot().pending, true);
req2.resolve(rawResponse({ period_days: 30, totals: rawTotals({ total_input: 300 }) }));
await p2;
assert.equal(staleStore.getSnapshot().data?.totals.inputTokens, 300);
assert.equal(staleStore.getSnapshot().pending, false);
req1.resolve(rawResponse({ period_days: 30, totals: rawTotals({ total_input: 111 }) }));
await p1;
assert.equal(staleStore.getSnapshot().data?.totals.inputTokens, 300);
assert.equal(staleStore.getSnapshot().pending, false);

const accountStore = createUsageStore(client, ownerA, 'account-profile', 7);
const accountPromise = accountStore.refresh();
const accountRequest = requests.at(-1)!;
currentOwner = ownerB;
accountRequest.resolve(rawResponse({ period_days: 7, totals: rawTotals({ total_input: 555 }) }));
await accountPromise;
assert.equal(accountStore.getSnapshot().data, null);
currentOwner = ownerA;

const unsupportedStore = createUsageStore(client, ownerA, 'unsupported-profile', 7);
const unsupportedPromise = unsupportedStore.refresh();
const unsupportedRequest = requests.at(-1)!;
assert.equal(unsupportedRequest.path, '/api/analytics/usage?days=7&profile=unsupported-profile');
unsupportedRequest.reject(Object.assign(Error('Gateway HTTP 404'), { status: 404 }));
await unsupportedPromise;
assert.deepEqual(unsupportedStore.getSnapshot(), {
  data: null, checkedAt: null, pending: false, error: null, unsupported: true,
});

const transientStore = createUsageStore(client, ownerA, 'transient-profile', 7);
const transientPromise = transientStore.refresh();
requests.at(-1)!.reject(Error('Network request failed'));
await transientPromise;
assert.deepEqual(transientStore.getSnapshot(), {
  data: null, checkedAt: null, pending: false, error: '使用量を取得できませんでした', unsupported: false,
});
cleanups.forEach(fn => fn());

console.log('OK: 使用量分析の正規化・API・ストア・デモバックエンド');
