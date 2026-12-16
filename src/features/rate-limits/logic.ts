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
export const paceShort = (state: Pace['state']) => ({ ahead: '早め', on_pace: '標準', under: '余裕' })[state];
export function formatShortReset(ms: number, now: number) {
  if (ms <= now) return '更新待ち';
  const minutes = Math.floor((ms - now) / 60000), hours = Math.floor(minutes / 60);
  if (!minutes) return 'まもなく';
  if (hours >= 24) return `${Math.floor(hours / 24)}日${hours % 24 ? `${hours % 24}時間` : ''}`;
  return `${hours ? `${hours}時間` : ''}${minutes % 60 ? `${minutes % 60}分` : ''}`;
}
export function formatRelativeReset(ms: number, now = Date.now()) {
  if (ms <= now) return 'リセット済み';
  return ms - now < 60000 ? 'まもなくリセット' : resetCountdown(ms, now);
}
export function resetCountdown(ms: number, now: number) {
  return formatShortReset(ms, now) + (ms - now >= 60000 ? '後' : '');
}
export function formatAbsoluteReset(ms: number) {
  const d = new Date(ms), pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日(${'日月火水木金土'[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function resetTime(ms: number, now: number) {
  const absolute = formatAbsoluteReset(ms);
  return Math.abs(ms - now) < 24 * hour ? absolute.slice(-5) : absolute;
}
export function release(ms: number | null, now: number, short = false) {
  if (ms === null) return '解除時刻は不明';
  return ms <= now ? '更新待ち' : `${short ? resetTime(ms, now) : formatAbsoluteReset(ms)}に解除予定`;
}

function lowest(windows: RateWindow[]) {
  return windows.reduce<RateWindow | null>((min, w) => !min || w.remainingPercent < min.remainingPercent ? w : min, null);
}
export function poolSummary(p: RateProvider) {
  return { total: p.accounts.length, limited: p.accounts.filter(a => a.state === 'limited').length };
}

// Rotation can bypass a drained login, but not a provider-wide gauge.
export function focusWindows(p: RateProvider) {
  let account: RateAccount | null = null, best = -1;
  for (const a of p.accounts) {
    if (a.state !== 'ready') continue;
    const w = lowest(a.windows);
    if (w && w.remainingPercent > best) { best = w.remainingPercent; account = a; }
  }
  const all = [...p.windows, ...account?.windows ?? []].sort((a, b) => order[a.kind] - order[b.kind]);
  const windows = all.slice(0, 3), min = lowest(all);
  if (min && !windows.includes(min)) windows[2] = min;
  return { account, windows };
}

type ChatAlert = { tone: 'warning' | 'danger'; kind: 'reauth' | 'limited' | 'low'; message: string };
export function chatAlert(p: RateProvider | null, now: number): ChatAlert | null {
  if (!p) return null;
  if (p.needsReauth) return { tone: 'danger', kind: 'reauth', message: '再認証が必要です' };
  if (p.isLimited) {
    const target = p.accountLimited ? 'アカウント全体' : '現在のモデル';
    const until = p.accountLimited ? p.accountLimitedUntilMs : p.limitedUntilMs;
    return { tone: 'danger', kind: 'limited', message: `${target}が制限中 · ${release(until, now, true)}` };
  }
  const w = lowest(focusWindows(p).windows);
  if (!w) return null;
  const tone = severity(w.remainingPercent);
  if (tone === 'normal') return null;
  let message = `${w.label} 残り ${w.remainingPercent}%`;
  if (w.resetsAtMs !== null) {
    const countdown = resetCountdown(w.resetsAtMs, now);
    message += ` · ${countdown}` + (w.resetsAtMs <= now ? '' : countdown.endsWith('後') ? 'にリセット' : 'リセット');
  }
  return { tone, kind: 'low', message };
}

export type WindowGroup = Pick<RateWindow, 'label' | 'scope' | 'kind'> & {
  entries: { account: RateAccount | null; window: RateWindow }[];
};
export function windowGroups(p: RateProvider) {
  const groups = new Map<string, WindowGroup>();
  for (const account of [null, ...p.accounts]) {
    for (const window of account?.windows ?? p.windows) {
      const { label, kind, scope } = window, key = `${scope}:${label.toLowerCase()}`;
      const group = groups.get(key) ?? { label, kind, scope, entries: [] };
      group.entries.push({ account, window });
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort((a, b) => order[a.kind] - order[b.kind]);
}
export const idleAccounts = (p: RateProvider) => p.accounts.filter(a => !a.windows.length);
export const accountStates = { ready: '利用可能', limited: '制限中', unknown: '不明', unavailable: '利用不可' };
const credits = (pay: boolean) => pay ? '利用可能' : '利用不可';
export function providerNotices(p: RateProvider, now: number) {
  const notes: { tone: 'danger' | 'warning' | 'info'; text: string }[] = [];
  if (p.accountLimited) notes.push({ tone: 'danger', text: `アカウント全体を制限中 · ${release(p.accountLimitedUntilMs, now)}` });
  if (p.limit?.scope === 'models') {
    const models = Object.entries(p.limit.models).map(([id, ms]) => id === p.limitedModel
      ? `${id}（現在のモデル） · ${release(p.limitedUntilMs, now)}` : `${id} · ${release(ms, now)}`);
    if (models.length) notes.push({ tone: p.limitedModel ? 'danger' : 'warning', text: ['モデル別の制限', ...models].join('\n') });
  }
  if (p.pausedReason) notes.push({ tone: 'warning', text: `一時停止中: ${p.pausedReason}` });
  if (p.needsReauth) notes.push({ tone: 'danger', text: '利用可能なアカウントがありません（再認証が必要）' });
  else if (p.unavailable) notes.push({ tone: 'info', text: 'このプロバイダーの使用状況は取得できません' });
  if (p.creditsPay !== null) notes.push({ tone: 'info', text: `クレジット払い: ${credits(p.creditsPay)}` });
  return notes;
}
// A session gauge is matched by provider + label: a live tick can swap the week gauge for the month one.
export type DetailTarget = { gauge: string; provider: string | null } | { slug: string; accountId: string | null; label: string; scope: RateWindow['scope'] };
export function resolveDetail(target: DetailTarget, providers: RateProvider[], session: SessionLimits | null) {
  if ('gauge' in target) return session?.planGauge?.label === target.gauge && session.provider === target.provider
    ? { provider: null, account: null, window: session.planGauge } : null;
  const provider = providers.find(p => p.slug === target.slug);
  if (!provider) return null;
  const account = target.accountId === null ? null : provider.accounts.find(a => a.id === target.accountId);
  if (account === undefined) return null;
  const window = (account ?? provider).windows.find(w => w.label === target.label && w.scope === target.scope);
  return window ? { provider, account, window } : null;
}

export function windowDetails(p: RateProvider | null, account: RateAccount | null, w: RateWindow, now: number) {
  const details: [string, string][] = [];
  if (p?.plan) details.push(['プラン', p.plan]);
  details.push(['時間枠・対象', `${w.label} · ${w.scope === 'model' ? 'モデル別' : 'アカウント全体'}`],
    ['残量', `残り ${w.remainingPercent}%（使用済み ${100 - w.remainingPercent}%）`],
    ['リセット', w.resetsAtMs === null ? '不明' : `${resetTime(w.resetsAtMs, now)} · ${resetCountdown(w.resetsAtMs, now)}`]);
  if (w.pace) details.push(['均等ペース', `現時点の目安 ${Math.round(w.pace.expectedRemainingPercent)}% · ${paceLabel(w.pace.state)}`]);
  if (p && p.creditsPay !== null) details.push(['クレジット払い', credits(p.creditsPay)]);
  if (account) details.push(['アカウント状態', accountStates[account.state] + (account.state === 'limited' ? ` · ${release(account.resetsAtMs, now)}` : '')]);
  return details;
}

export function isQuotaError(error: unknown) {
  const e = obj(error), surface = obj(e.error_surface);
  if (e.failure_reason === 'billing' || surface.code === 'usage_window' || surface.usage_limit != null) return true;
  return [error, surface.code, e.message, e.reason, e.code, e.status, e.error, e.text, e.failure_reason, obj(e.data).reason].some(v =>
    v === 429 || typeof v === 'string' && /\b429\b|quota|rate[ _-]?limit|too many requests|利用上限|レート制限/i.test(v));
}
