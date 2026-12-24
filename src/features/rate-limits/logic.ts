import type { ModelOptionsResult, ProviderUsageAccount } from '../../hermes/vendor/gateway-contract.generated';

export type Pace = { expectedRemainingPercent: number; elapsedPercent: number; state: 'ahead' | 'on_pace' | 'under' };
export type RateWindow = {
  label: string; kind: 'session' | 'weekly' | 'monthly' | 'other'; scope: 'account' | 'model';
  remainingPercent: number; usedPercent: number; resetsAtMs: number | null; pace: Pace | null;
};
export type RateAccount = {
  id: string; label: string; state: ProviderUsageAccount['state']; windows: RateWindow[];
};
export type RateProvider = {
  slug: string; name: string; isCurrent: boolean; windows: RateWindow[]; accounts: RateAccount[]; plan: string | null;
};

const obj = (x: unknown): Record<string, unknown> => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {};
const rows = (x: unknown) => Array.isArray(x) ? x.map(obj) : [];
const text = (x: unknown) => typeof x === 'string' && x.trim() || null;
const numeric = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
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
    return [{ id, state, label: text(a.label) ?? `アカウント ${i + 1}`,
      windows: state === 'unknown' || state === 'unavailable' ? [] : windows(a.windows, now) }];
  });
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

export function normalizeProviders(data: unknown, now = Date.now(), provider?: string | null): RateProvider[] {
  const result = obj(data), providers = rows(result.providers);
  const current = currentSlug(result, providers, provider);
  return providers.flatMap((p): RateProvider[] => {
    const slug = text(p.slug);
    if (!slug) return [];
    const usage = obj(p.usage);
    const plan = obj(p.plan_usage).kind === 'usage_window' ? obj(p.plan_usage) : {};
    const accounts = accountRows(usage.accounts, now);
    const gauges = windows(plan.gauges, now, true);
    // Pool windows are per-login; plan gauges are independent of that pool.
    const legacy = accounts.length ? [] : windows(usage.windows, now);
    const ws = [...gauges, ...legacy.filter(w => !gauges.some(g => overlaps(g, w)))]
      .sort((a, b) => order[a.kind] - order[b.kind]);
    if (!ws.length && !accounts.some(a => a.windows.length)) return [];
    return [{ slug, name: text(p.name) ?? slug, isCurrent: slug === current, accounts, windows: ws, plan: text(plan.plan) }];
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

export const severity = (remaining: number) => remaining < 20 ? (remaining <= 10 ? 'danger' : 'warning') : 'normal';
export const paceLabel = (state: Pace['state']) => ({ ahead: 'ペース速め', on_pace: '標準ペース', under: '余裕あり' })[state];
export const paceShort = (state: Pace['state']) => ({ ahead: '早め', on_pace: '標準', under: '余裕' })[state];
export function formatShortReset(ms: number, now: number) {
  if (ms <= now) return '更新待ち';
  const minutes = Math.floor((ms - now) / 60000), hours = Math.floor(minutes / 60);
  if (!minutes) return 'まもなく';
  if (hours >= 24) return `${Math.floor(hours / 24)}日${hours % 24 ? `${hours % 24}時間` : ''}`;
  return `${hours ? `${hours}時間` : ''}${minutes % 60 ? `${minutes % 60}分` : ''}`;
}
export function resetCountdown(ms: number, now: number) {
  return formatShortReset(ms, now) + (ms - now >= 60000 ? '後' : '');
}
/** The line under a meter: 3時間12分後にリセット / まもなく更新 / 更新待ち. */
export function resetSummary(resetsAtMs: number | null, now: number) {
  if (resetsAtMs === null) return 'リセット時刻は不明';
  const reset = resetCountdown(resetsAtMs, now);
  return reset === '更新待ち' ? reset : reset === 'まもなく' ? 'まもなく更新' : `${reset}にリセット`;
}
export function formatAbsoluteReset(ms: number) {
  const d = new Date(ms), pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日(${'日月火水木金土'[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function resetTime(ms: number, now: number) {
  const absolute = formatAbsoluteReset(ms);
  return Math.abs(ms - now) < 24 * hour ? absolute.slice(-5) : absolute;
}

function lowest(windows: RateWindow[]) {
  return windows.reduce<RateWindow | null>((min, w) => !min || w.remainingPercent < min.remainingPercent ? w : min, null);
}

// Rotation can bypass a drained login, but not a provider-wide gauge.
export function focusWindows(p: RateProvider) {
  let account: RateAccount | null = null, best = -1;
  for (const a of p.accounts) {
    if (a.state !== 'ready') continue;
    const w = lowest(a.windows);
    if (w && w.remainingPercent > best) { best = w.remainingPercent; account = a; }
  }
  account ??= p.accounts.find(a => a.state === 'limited' && a.windows.length) ?? null;
  const all = [...p.windows, ...account?.windows ?? []].sort((a, b) => order[a.kind] - order[b.kind]);
  const windows = all.slice(0, 3), min = lowest(all);
  if (min && !windows.includes(min)) windows[2] = min;
  return { account, windows };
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

export type DetailTarget = { slug: string; accountId: string | null; label: string; scope: RateWindow['scope'] };
export function resolveDetail(target: DetailTarget, providers: RateProvider[]) {
  const provider = providers.find(p => p.slug === target.slug);
  if (!provider) return null;
  const account = target.accountId === null ? null : provider.accounts.find(a => a.id === target.accountId);
  if (account === undefined) return null;
  const window = (account ?? provider).windows.find(w => w.label === target.label && w.scope === target.scope);
  return window ? { provider, account, window } : null;
}

export function windowDetails(p: RateProvider, w: RateWindow, now: number) {
  const details: [string, string][] = [];
  if (p.plan) details.push(['プラン', p.plan]);
  details.push(['時間枠・対象', `${w.label} · ${w.scope === 'model' ? 'モデル別' : 'アカウント全体'}`],
    ['残り', `${w.remainingPercent}%`], ['使用済み', `${100 - w.remainingPercent}%`],
    ['次にリセット', w.resetsAtMs === null ? '不明' : `${resetTime(w.resetsAtMs, now)}（${resetCountdown(w.resetsAtMs, now)}）`]);
  if (w.pace) details.push(['現在のペース', paceLabel(w.pace.state)]);
  return details;
}

export function isQuotaError(error: unknown) {
  const e = obj(error), surface = obj(e.error_surface);
  if (e.failure_reason === 'billing' || surface.code === 'usage_window' || surface.usage_limit != null) return true;
  return [error, surface.code, e.message, e.reason, e.code, e.status, e.error, e.text, e.failure_reason, obj(e.data).reason].some(v =>
    v === 429 || typeof v === 'string' && /\b429\b|quota|rate[ _-]?limit|too many requests|利用上限|レート制限/i.test(v));
}
