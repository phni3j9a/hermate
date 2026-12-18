// Wire and normalized shapes for Hermes `GET /api/analytics/usage` (hermes_cli/web_routers/analytics.py).
// Cost fields are intentionally separate: `estimatedCost` and `actualCost` are never added together.

/** One `daily` row of the server response. All numeric sums can be null over an empty store/window. */
export interface UsageAnalyticsDailyRow {
  day: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  reasoning_tokens: number | null;
  estimated_cost: number | null;
  actual_cost: number | null;
  sessions: number | null;
  api_calls: number | null;
}

/** One `by_model` row. The server merges auxiliary usage (vision/compression/...) into it. */
export interface UsageAnalyticsModelRow {
  model: string;
  input_tokens: number | null;
  output_tokens: number | null;
  estimated_cost: number | null;
  sessions: number | null;
  api_calls: number | null;
}

export interface UsageAnalyticsTotals {
  total_input: number | null;
  total_output: number | null;
  total_cache_read: number | null;
  total_reasoning: number | null;
  total_estimated_cost: number | null;
  total_actual_cost: number | null;
  total_sessions: number | null;
  total_api_calls: number | null;
}

export interface UsageAnalyticsResponse {
  daily: UsageAnalyticsDailyRow[];
  by_model: UsageAnalyticsModelRow[];
  totals: UsageAnalyticsTotals;
  period_days: number;
}

export type UsageMetricKey = 'cost' | 'tokens' | 'sessions' | 'apiCalls';

/** One filled calendar day. `day` is a pure calendar date (`YYYY-MM-DD`), never a UTC instant. */
export interface UsageDay {
  day: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  reasoningTokens: number;
  /** Headline tokens: input + output. Cache reads and reasoning stay separate breakdowns. */
  tokens: number;
  estimatedCost: number;
  actualCost: number;
  sessions: number;
  apiCalls: number;
}

export interface UsageModel {
  model: string;
  inputTokens: number;
  outputTokens: number;
  tokens: number;
  estimatedCost: number;
  sessions: number;
  apiCalls: number;
  /** Fraction (0..1) of the `by_model` estimated-cost sum, not of `totals`. */
  costShare: number;
  /** Fraction (0..1) of the `by_model` token sum, not of `totals`. */
  tokenShare: number;
}

/** Overall totals always come from the response's `totals` (never from `by_model`). */
export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  reasoningTokens: number;
  /** Headline tokens: input + output. */
  tokens: number;
  estimatedCost: number;
  actualCost: number;
  sessions: number;
  apiCalls: number;
}

export interface UsageAnalyticsData {
  periodDays: number;
  /** Ascending filled calendar days for the window (missing days have zero values). */
  days: UsageDay[];
  /** Sorted by estimated cost desc, then tokens desc. */
  models: UsageModel[];
  totals: UsageTotals;
}

export interface UsageMetricSeries {
  metric: UsageMetricKey;
  values: number[];
  total: number;
  /** Total divided by `values.length` (the filled window). */
  average: number;
  /** Highest-value day; ties keep the earliest day. */
  peak: { day: string; value: number };
}

export type UsagePeriod = 7 | 30 | 90;

export interface UsagePeriodOption {
  value: UsagePeriod;
  label: '7D' | '30D' | '90D';
}
