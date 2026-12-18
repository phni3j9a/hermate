// HTTP access to Hermes `GET /api/analytics/usage` (hermes_cli/web_routers/analytics.py).
// Missing routes (404/405), dev-attach without HTTP, non-JSON responses and malformed shapes are "unsupported";
// everything else (401/5xx/network) stays a transient error.
import type { HermesClient } from '../../hermes/transport/client';
import { clampUsageDays } from './logic';
import type { UsageAnalyticsResponse } from './types';

export type UsageClient = Pick<HermesClient, 'requestJson'>;

/** The Hermes server does not provide the usage analytics route (or answered with a non-JSON / wrong shape). */
export class UsageUnsupportedError extends Error {
  constructor(message = 'Usage analytics is not supported by this server') {
    super(message);
    this.name = 'UsageUnsupportedError';
  }
}

export function isUsageUnsupported(error: unknown): boolean {
  return error instanceof UsageUnsupportedError;
}

const statusOf = (error: unknown): number | undefined => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
};
const isJsonParseError = (error: unknown) =>
  error instanceof SyntaxError || (error as { name?: unknown } | null)?.name === 'SyntaxError';

function isUnsupported(error: unknown): boolean {
  if (error instanceof UsageUnsupportedError) return true;
  const status = statusOf(error);
  if (status === 404 || status === 405 || status === 501) return true;
  if (isJsonParseError(error)) return true;
  return (error as Error | null)?.message === 'No HTTP session';
}

export function usageAnalyticsPath(profile: string | null | undefined, days: number): string {
  const name = typeof profile === 'string' ? profile.trim() : '';
  const query = `days=${clampUsageDays(days)}${name ? `&profile=${encodeURIComponent(name)}` : ''}`;
  return `/api/analytics/usage?${query}`;
}

export function isUsageAnalyticsResponse(value: unknown): value is UsageAnalyticsResponse {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  return Array.isArray(raw.daily)
    && Array.isArray(raw.by_model)
    && !!raw.totals && typeof raw.totals === 'object' && !Array.isArray(raw.totals)
    && typeof raw.period_days === 'number' && Number.isFinite(raw.period_days);
}

export async function fetchUsageAnalytics(
  client: UsageClient,
  params: { profile?: string | null; days: number },
): Promise<UsageAnalyticsResponse> {
  let raw: unknown;
  try {
    raw = await client.requestJson<unknown>(usageAnalyticsPath(params.profile, params.days));
  } catch (error) {
    if (isUnsupported(error)) throw error instanceof UsageUnsupportedError ? error : new UsageUnsupportedError();
    throw error;
  }
  if (!isUsageAnalyticsResponse(raw)) throw new UsageUnsupportedError('Invalid usage analytics response');
  return raw;
}
