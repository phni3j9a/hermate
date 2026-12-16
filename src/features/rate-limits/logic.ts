import type { ModelOptionsResult, ProviderUsage, ProviderUsageAccount } from '../../hermes/vendor/gateway-contract.generated';

// Additive picker fields since v1.0.3; the vendor mirror is v0.23.6.
type PickerUsage = ProviderUsage & {
  on_demand?: boolean; unavailable?: boolean; model_shares?: { model_id: string; percent: number }[];
  warn_used_percent?: number; danger_used_percent?: number; summary_label?: string;
};
export type Pace = { expectedRemainingPercent: number; elapsedPercent: number; state: 'ahead' | 'on_pace' | 'under' };
export type RateWindow = {
  label: string; kind: 'session' | 'weekly' | 'monthly' | 'other'; scope: 'account' | 'model';
  remainingPercent: number; usedPercent: number; resetsAtMs: number | null; pace: Pace | null;
};
export type RateAccount = {
  id: string; label: string; state: ProviderUsageAccount['state']; windows: RateWindow[]; resetsAtMs: number | null;
};
export type RateProvider = {
  slug: string; name: string; isCurrent: boolean; windows: RateWindow[]; accounts: RateAccount[];
  limit: { scope: 'account' | 'models'; resetsAtMs: number | null; models: Record<string, number | null> } | null;
  accountLimited: boolean; accountLimitedUntilMs: number | null;
  limitedModel: string | null; isLimited: boolean; limitedUntilMs: number | null;
  plan: string | null; pausedReason: string | null; creditsPay: boolean | null;
  onDemand: boolean; unavailable: boolean; needsReauth: boolean; modelShares: { modelId: string; percent: number }[];
  warnUsedPercent: number | null; dangerUsedPercent: number | null; summaryLabel: string | null;
};
export type SessionBucket = {
  label: 'RPM' | 'RPH' | 'TPM' | 'TPH'; limit: number; remaining: number; resetsAtMs: number | null; expired: boolean;
};
export type SessionLimits = {
  provider: string | null; capturedAtMs: number; buckets: SessionBucket[]; planGauge: RateWindow | null;
};

const obj = (x: unknown): Record<string, unknown> => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {};
const rows = (x: unknown) => Array.isArray(x) ? x.map(obj) : [];
const text = (x: unknown) => typeof x === 'string' && x.trim() || null;
const numeric = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const percent = (x: unknown) => numeric(x) && x >= 0 && x <= 100 ? x : null;
const clamp = (n: number) => Math.max(0, Math.min(100, n));
const ms = (x: unknown) => numeric(x) && x > 0 && x <= 8.64e15 ? x : null;
const timestamp = (x: unknown) => numeric(x) ? ms(x < 1e11 ? x * 1000 : x) : text(x) ? ms(Date.parse(String(x))) : null;
const hour = 3600000;
const order = { session: 0, weekly: 1, monthly: 2, other: 3 };
function duration(label: string): [RateWindow['kind'], number] {
  switch (label.trim().toLowerCase()) {
    case 'session': case 'current session': return ['session', 5 * hour];
    case 'weekly': case 'this week': case 'current week': case 'opus week': case 'sonnet week': case 'week': return ['weekly', 168 * hour];
    case 'monthly': case 'this month': case 'month': return ['monthly', 720 * hour];
    case 'today': case 'this day': case 'day': return ['other', 24 * hour];
    default: return ['other', 0];
  }
}
function windowOf(label: string, used: number, resetsAtMs: number | null, scope: unknown, now: number): RateWindow {
  const [kind, length] = duration(label);
  const usedPercent = clamp(used);
  let pace: Pace | null = null;
  if (length && resetsAtMs !== null) {
    const expectedRemainingPercent = clamp((resetsAtMs - now) * 100 / length);
    const elapsedPercent = 100 - expectedRemainingPercent;
    const diff = usedPercent - elapsedPercent;
    pace = { expectedRemainingPercent, elapsedPercent, state: diff > 5 ? 'ahead' : diff < -5 ? 'under' : 'on_pace' };
  }
  return { label, kind, scope: scope === 'model' || scope === 'top_tier' ? 'model' : 'account',
    usedPercent, remainingPercent: Math.round(100 - usedPercent), resetsAtMs, pace };
}
function windows(raw: unknown, now: number, gauges = false) {
  return rows(raw).flatMap(w => {
    const label = text(w.label);
    const used = gauges ? numeric(w.left_fraction) ? 100 - w.left_fraction * 100 : null : w.used_percent;
    if (!label || !numeric(used)) return [];
    const window = windowOf(label, used, gauges ? ms(w.resets_at_ms) : timestamp(w.resets_at), w.scope, now);
    if (gauges && !duration(label)[1]) window.label = text(w.title) ?? label;
    return [window];
  }).sort((a, b) => order[a.kind] - order[b.kind]);
}
function overlaps(a: RateWindow, b: RateWindow) {
  if (a.scope !== b.scope) return false;
  if (a.label.toLowerCase() === b.label.toLowerCase()) return true;
  // Day/Today, Week/Weekly, etc. Model-specific weeks can cover different families.
  const length = duration(a.label)[1];
  return a.scope === 'account' && length > 0 && length === duration(b.label)[1];
}
function accountRows(raw: unknown, now: number): RateAccount[] {
  return rows(raw).flatMap((a, i): RateAccount[] => {
    const id = text(a.id), state = a.state;
    if (!id || (state !== 'ready' && state !== 'limited' && state !== 'unavailable' && state !== 'unknown')) return [];
    return [{ id, state, label: text(a.label) ?? `アカウント ${i + 1}`, resetsAtMs: timestamp(a.resets_at),
      windows: state === 'unknown' || state === 'unavailable' ? [] : windows(a.windows, now) }];
  });
}
function limitOf(raw: unknown): RateProvider['limit'] {
  const l = obj(raw), scope = l.scope;
  if (scope !== 'models' && scope !== 'account') return null;
  const models = Object.fromEntries(Object.entries(obj(l.models)).filter(([id, v]) => id && (typeof v === 'string' || v === null))
    .map(([id, v]) => [id, timestamp(v)]));
  return { scope, resetsAtMs: timestamp(l.resets_at), models };
}

function currentSlug(result: Record<string, unknown>, providers: Record<string, unknown>[], provider?: string | null) {
  return text(provider) ?? text(result.provider) ?? text(providers.find(p => p.is_current === true)?.slug);
}

export function hasUsageData(data: unknown, provider?: string | null) {
  const result = obj(data), providers = rows(result.providers);
  const current = currentSlug(result, providers, provider);
  // A pool can still be warming up even when another provider already has windows.
  if (providers.some(p => rows(obj(p.usage).accounts).some(a => a.state === 'unknown' && !rows(a.windows).length))) return false;
  const available = normalizeProviders(data, Date.now(), current);
  return current ? available.some(p => p.isCurrent) : available.length > 0;
}

function latestRelease(stops: (number | null)[]) {
  return stops.length && stops.every(n => n !== null) ? Math.max(...stops) : null;
}

export function normalizeProviders(data: unknown, now = Date.now(), provider?: string | null, model?: string | null): RateProvider[] {
  const result = obj(data), providers = rows(result.providers);
  const current = currentSlug(result, providers, provider);
  const modelId = text(model) ?? text(result.model);
  return providers.flatMap((p): RateProvider[] => {
    const slug = text(p.slug);
    if (!slug) return [];
    const usage: PickerUsage = obj(p.usage);
    const plan = obj(p.plan_usage).kind === 'usage_window' ? obj(p.plan_usage) : {};
    const accounts = accountRows(usage.accounts, now);
    const needsReauth = accounts.length > 0 && accounts.every(a => a.state === 'unavailable');
    const limit = needsReauth ? null : limitOf(p.limit);
    const gauges = windows(plan.gauges, now, true);
    // Pool windows are per-login; plan gauges are independent of that pool.
    const legacy = accounts.length ? [] : windows(usage.windows, now);
    const ws = [...gauges, ...legacy.filter(w => !gauges.some(g => overlaps(g, w)))]
      .sort((a, b) => order[a.kind] - order[b.kind]);
    const unavailable = needsReauth || usage.unavailable === true, onDemand = usage.on_demand === true;
    const modelShares = rows(usage.model_shares).flatMap(s => {
      const modelId = text(s.model_id), share = percent(s.percent);
      return modelId && share ? [{ modelId, percent: share }] : [];
    });
    if (!ws.length && !accounts.length && !limit && !unavailable && !onDemand && !modelShares.length && !text(plan.paused_reason) && typeof plan.credits_pay !== 'boolean') return [];
    const isCurrent = slug === current;
    const stops: (number | null)[] = [];
    if (!accounts.length) {
      for (const w of ws) if (w.scope === 'account' && w.remainingPercent === 0) stops.push(w.resetsAtMs);
    } else if (!needsReauth && accounts.every(a => a.state === 'limited' || a.state === 'unavailable')) {
      const releases = accounts.flatMap(a => a.state === 'limited' && a.resetsAtMs !== null ? [a.resetsAtMs] : []);
      stops.push(releases.length ? Math.min(...releases) : null);
    }
    if (limit?.scope === 'account') stops.push(limit.resetsAtMs);
    const accountLimited = stops.length > 0, accountLimitedUntilMs = latestRelease(stops);
    const limitedModel = isCurrent && modelId && limit?.scope === 'models' && Object.hasOwn(limit.models, modelId) ? modelId : null;
    if (limitedModel && limit) stops.push(limit.models[limitedModel]);
    return [{ slug, name: text(p.name) ?? slug, isCurrent, accounts, windows: ws, limit,
      accountLimited, accountLimitedUntilMs, limitedModel, isLimited: stops.length > 0, limitedUntilMs: latestRelease(stops),
      plan: text(plan.plan), pausedReason: text(plan.paused_reason), creditsPay: typeof plan.credits_pay === 'boolean' ? plan.credits_pay : null,
      onDemand, unavailable, needsReauth, modelShares, warnUsedPercent: percent(usage.warn_used_percent), dangerUsedPercent: percent(usage.danger_used_percent),
      summaryLabel: text(usage.summary_label) }];
  }).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
}

export function onDemandSlugs(data: unknown) {
  return rows(obj(data).providers).flatMap(p => {
    const slug = text(p.slug);
    return slug && obj(p.usage).on_demand === true ? [slug] : [];
  });
}
export function mergePickerUsage(base: ModelOptionsResult, extra: unknown): ModelOptionsResult {
  const wanted = new Set(onDemandSlugs(base));
  const updates = new Map(rows(obj(extra).providers).map(p => [p.slug, obj(p.usage)]));
  return { ...base, providers: base.providers.map(p => {
    const usage = updates.get(p?.slug);
    return wanted.has(p?.slug) && usage && Object.keys(usage).length ? { ...p, usage: { ...p.usage, ...usage } } : p;
  }) };
}

const bucketLabels = { requests_min: 'RPM', requests_hour: 'RPH', tokens_min: 'TPM', tokens_hour: 'TPH' } as const;
export function normalizeSession(payload: unknown, now = Date.now(), receivedAt = now): SessionLimits | null {
  const p = obj(payload), rate = obj(p.rate_limit), gauge = obj(p.plan_gauge);
  // agent/rate_limit_tracker.py writes time.time() both on RateLimitState and on each bucket.
  const capturedAtMs = timestamp(rate.captured_at) ?? timestamp(p.captured_at) ?? receivedAt;
  const buckets = Object.entries(bucketLabels).flatMap(([key, label]) => {
    const { limit, remaining, reset_seconds, captured_at } = obj(rate[key]);
    if (!numeric(limit) || limit <= 0 || !numeric(remaining)) return [];
    const at = timestamp(captured_at) ?? capturedAtMs;
    const resetsAtMs = numeric(reset_seconds) ? ms(at + Math.max(0, reset_seconds) * 1000) : null;
    return [{ label, limit, remaining: Math.max(0, Math.min(limit, remaining)), resetsAtMs, expired: resetsAtMs !== null && resetsAtMs <= now }];
  });
  const label = text(gauge.label) ?? text(gauge.id);
  const planGauge = label && numeric(gauge.used_bp) ? windowOf(label, gauge.used_bp / 100, ms(gauge.resets_at_ms), 'account', now) : null;
  return buckets.length || planGauge ? { provider: text(rate.provider) ?? text(p.provider), capturedAtMs, buckets, planGauge } : null;
}

export const severity = (remaining: number) => remaining <= 10 ? 'danger' : remaining <= 20 ? 'warning' : 'normal';
export const paceLabel = (state: Pace['state']) => ({ ahead: 'ペース速め', on_pace: '標準ペース', under: '余裕あり' })[state];
export function formatRelativeReset(ms: number, now = Date.now()) {
  if (ms <= now) return 'リセット済み';
  const minutes = Math.floor((ms - now) / 60000), hours = Math.floor(minutes / 60);
  if (!minutes) return 'まもなくリセット';
  if (hours >= 24) return `${Math.floor(hours / 24)}日${hours % 24 ? `${hours % 24}時間` : ''}後`;
  return `${hours ? `${hours}時間` : ''}${minutes % 60 ? `${minutes % 60}分` : ''}後`;
}
export function formatAbsoluteReset(ms: number) {
  const d = new Date(ms), pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日(${'日月火水木金土'[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function isQuotaError(error: unknown) {
  const e = obj(error), surface = obj(e.error_surface);
  if (e.failure_reason === 'billing' || surface.code === 'usage_window' || surface.usage_limit != null) return true;
  return [error, surface.code, e.message, e.reason, e.code, e.status, e.error, e.text, e.failure_reason, obj(e.data).reason].some(v =>
    v === 429 || typeof v === 'string' && /\b429\b|quota|rate[ _-]?limit|too many requests|利用上限|レート制限/i.test(v));
}
