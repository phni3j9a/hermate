// Pure normalization, calendar filling, metric series and formatting for the Usage screen (bun testable).
import type {
  UsageAnalyticsDailyRow, UsageAnalyticsData, UsageAnalyticsModelRow, UsageAnalyticsResponse, UsageAnalyticsTotals,
  UsageDay, UsageMetricKey, UsageMetricSeries, UsageModel, UsagePeriodOption, UsageTotals,
} from './types';

export const USAGE_PERIODS = [7, 30, 90] as const;
export const USAGE_PERIOD_OPTIONS = [
  { value: 7, label: '7D' },
  { value: 30, label: '30D' },
  { value: 90, label: '90D' },
] as const satisfies readonly UsagePeriodOption[];
export const USAGE_METRICS = ['cost', 'tokens', 'sessions', 'apiCalls'] as const satisfies readonly UsageMetricKey[];

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Clamp a period to Hermes' accepted `days` range (1..365). Defaults to 30 for non-finite input. */
export function clampUsageDays(days: number): number {
  if (!Number.isFinite(days)) return 30;
  return Math.max(1, Math.min(365, Math.round(days)));
}

/** UTC midnight for a `YYYY-MM-DD` calendar date, or null when invalid. Never parses a local date. */
export function calendarDayMs(day: string): number | null {
  const m = DATE_RE.exec(day);
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), date = Number(m[3]);
  const ms = Date.UTC(year, month - 1, date);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== date) return null;
  return ms;
}

/** Format a UTC-midnight timestamp (from `calendarDayMs`) back to `YYYY-MM-DD`. */
export function calendarDayString(ms: number): string {
  const d = new Date(ms);
  const year = String(d.getUTCFullYear()).padStart(4, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const date = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${date}`;
}

function localCalendarDay(now: number): string {
  const d = new Date(now);
  const year = String(d.getFullYear()).padStart(4, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const date = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${date}`;
}

function emptyDay(day: string): UsageDay {
  return { day, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, reasoningTokens: 0, tokens: 0,
    estimatedCost: 0, actualCost: 0, sessions: 0, apiCalls: 0 };
}

function normalizeDailyRow(row: UsageAnalyticsDailyRow, day: string): UsageDay {
  const input = num(row.input_tokens), output = num(row.output_tokens);
  return {
    day,
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: num(row.cache_read_tokens),
    reasoningTokens: num(row.reasoning_tokens),
    tokens: input + output,
    estimatedCost: num(row.estimated_cost),
    actualCost: num(row.actual_cost),
    sessions: num(row.sessions),
    apiCalls: num(row.api_calls),
  };
}

function addDay(target: UsageDay, row: UsageDay) {
  target.inputTokens += row.inputTokens;
  target.outputTokens += row.outputTokens;
  target.cacheReadTokens += row.cacheReadTokens;
  target.reasoningTokens += row.reasoningTokens;
  target.tokens = target.inputTokens + target.outputTokens;
  target.estimatedCost += row.estimatedCost;
  target.actualCost += row.actualCost;
  target.sessions += row.sessions;
  target.apiCalls += row.apiCalls;
}

export interface NormalizeUsageOptions {
  /** Device clock in ms; used for the device's local calendar "today" unless `today` is given. */
  now?: number;
  /** Explicit `YYYY-MM-DD` "today" for deterministic runs/tests. */
  today?: string;
}

/**
 * Normalize the wire response and fill missing calendar days with zeros.
 * Window = the union of the device's N-day calendar window ending today and every day the server returned:
 * the server cutoff can span N+1 local dates and the server/device time zones can differ.
 */
export function normalizeUsageAnalytics(raw: UsageAnalyticsResponse, options: NormalizeUsageOptions = {}): UsageAnalyticsData {
  const periodDays = clampUsageDays(num(raw?.period_days) || 30);
  const today = options.today && calendarDayMs(options.today) !== null
    ? options.today
    : localCalendarDay(options.now ?? Date.now());

  const byDay = new Map<string, UsageDay>();
  for (const row of Array.isArray(raw?.daily) ? raw.daily : []) {
    if (!row || typeof row !== 'object') continue;
    const day = typeof row.day === 'string' ? row.day.trim() : '';
    if (calendarDayMs(day) === null) continue;
    const normalized = normalizeDailyRow(row, day);
    const existing = byDay.get(day);
    if (existing) addDay(existing, normalized);
    else byDay.set(day, normalized);
  }

  const todayMs = calendarDayMs(today)!;
  let startMs = todayMs - (periodDays - 1) * DAY_MS;
  let endMs = todayMs;
  if (byDay.size) {
    const serverDays = [...byDay.keys()].sort();
    const first = calendarDayMs(serverDays[0])!;
    const last = calendarDayMs(serverDays[serverDays.length - 1])!;
    if (first < startMs) startMs = first;
    if (last > endMs) endMs = last;
  }
  // Pure calendar steps via UTC midnight: no local-time getters and no DST shifts.
  const days: UsageDay[] = [];
  for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
    days.push(byDay.get(calendarDayString(ms)) ?? emptyDay(calendarDayString(ms)));
  }

  const rawTotals: Partial<UsageAnalyticsTotals> = raw?.totals && typeof raw.totals === 'object' ? raw.totals : {};
  const input = num(rawTotals.total_input), output = num(rawTotals.total_output);
  const totals: UsageTotals = {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: num(rawTotals.total_cache_read),
    reasoningTokens: num(rawTotals.total_reasoning),
    tokens: input + output,
    estimatedCost: num(rawTotals.total_estimated_cost),
    actualCost: num(rawTotals.total_actual_cost),
    sessions: num(rawTotals.total_sessions),
    apiCalls: num(rawTotals.total_api_calls),
  };

  const rawModels: Omit<UsageModel, 'costShare' | 'tokenShare'>[] = [];
  for (const row of Array.isArray(raw?.by_model) ? raw.by_model : []) {
    if (!row || typeof row !== 'object') continue;
    const model = typeof row.model === 'string' && row.model.trim() ? row.model.trim() : 'unknown';
    const mInput = num(row.input_tokens), mOutput = num(row.output_tokens);
    rawModels.push({
      model,
      inputTokens: mInput,
      outputTokens: mOutput,
      tokens: mInput + mOutput,
      estimatedCost: num(row.estimated_cost),
      sessions: num(row.sessions),
      apiCalls: num(row.api_calls),
    });
  }
  rawModels.sort((a, b) => b.estimatedCost - a.estimatedCost || b.tokens - a.tokens);
  const costSum = rawModels.reduce((sum, m) => sum + m.estimatedCost, 0);
  const tokenSum = rawModels.reduce((sum, m) => sum + m.tokens, 0);
  const models: UsageModel[] = rawModels.map((m) => ({
    ...m,
    costShare: costSum > 0 ? m.estimatedCost / costSum : 0,
    tokenShare: tokenSum > 0 ? m.tokens / tokenSum : 0,
  }));

  return { periodDays, days, models, totals };
}

export function usageMetricValue(day: UsageDay, metric: UsageMetricKey): number {
  switch (metric) {
    case 'cost': return day.estimatedCost;
    case 'tokens': return day.tokens;
    case 'sessions': return day.sessions;
    case 'apiCalls': return day.apiCalls;
  }
}

/**
 * Series for a metric over the zero-filled window. The daily average divides the period total by the server's
 * `periodDays`, not the window length: the window is the union with server days, so its length varies with the
 * device time zone while the server period is always N days.
 */
export function usageMetricSeries(days: readonly UsageDay[], metric: UsageMetricKey, periodDays: number): UsageMetricSeries {
  const values = days.map((day) => usageMetricValue(day, metric));
  const total = values.reduce((sum, value) => sum + value, 0);
  let peakIndex = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[peakIndex]) peakIndex = i;
  return {
    metric,
    values,
    total,
    average: values.length && Number.isFinite(periodDays) && periodDays > 0 ? total / periodDays : 0,
    peak: values.length ? { day: days[peakIndex].day, value: values[peakIndex] } : { day: '', value: 0 },
  };
}

/** Compact token count: `950`, `34.5K`, `1.2M`. */
export function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const sign = value < 0 ? '-' : '';
  const n = Math.abs(value);
  if (n < 1000) return sign + String(Math.round(n));
  const k = Math.round((n / 1e3) * 10) / 10;
  if (k < 1000) return `${sign}${k.toFixed(1).replace(/\.0$/, '')}K`;
  const m = Math.round((n / 1e6) * 10) / 10;
  if (m < 1000) return `${sign}${m.toFixed(1).replace(/\.0$/, '')}M`;
  return `${sign}${(Math.round((n / 1e9) * 10) / 10).toFixed(1).replace(/\.0$/, '')}B`;
}

/** USD cost: `$12.34`, `<$0.01` for tiny nonzero values, `$0.00` for zero. */
export function formatCost(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '$0.00';
  const abs = Math.abs(value);
  if (abs < 0.005) return '<$0.01';
  return `${value < 0 ? '-$' : '$'}${abs.toFixed(2)}`;
}

/** Short calendar label from `YYYY-MM-DD` without timezone conversion: `5/3`. */
export function shortDayLabel(day: string): string {
  const ms = calendarDayMs(day);
  if (ms === null) return '';
  const d = new Date(ms);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** Japanese single-character weekday from `YYYY-MM-DD` without timezone conversion. */
export function weekdayLabel(day: string): string {
  const ms = calendarDayMs(day);
  if (ms === null) return '';
  return WEEKDAYS[new Date(ms).getUTCDay()];
}
