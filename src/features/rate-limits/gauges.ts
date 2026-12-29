// Which gauges 管理 shows (design/mock V.gauges): the ones pinned on 利用枠, at most two, from any provider. Until the
// person touches a pin, the two lowest windows of the provider behind the default model are the pinned ones.
// No React Native here (bun poc/test-gauges.ts).
import {
  focusWindows, windowGroups, type DetailTarget, type RateAccount, type RateProvider, type RateWindow,
} from './logic';

export const GAUGE_MAX = 2;
/** One window of one provider (and one of its accounts), as the device remembers it. */
export type GaugeRef = DetailTarget;
export interface Gauge { ref: GaugeRef; provider: RateProvider; account: RateAccount | null; window: RateWindow }

export const gaugeKey = (r: GaugeRef) => JSON.stringify([r.slug, r.accountId, r.scope, r.label]);

const gauge = (provider: RateProvider, account: RateAccount | null, window: RateWindow): Gauge => ({
  ref: { slug: provider.slug, accountId: account?.id ?? null, label: window.label, scope: window.scope }, provider, account, window,
});

/** Every gauge, in the order 利用枠 lists them. */
export function allGauges(providers: readonly RateProvider[]): Gauge[] {
  return providers.flatMap((p) => windowGroups(p).flatMap((g) => g.entries.map(({ account, window }) => gauge(p, account, window))));
}

/** The windows that count for a provider right now: its own and those of the account in use. */
function focused(p: RateProvider): Gauge[] {
  const { account } = focusWindows(p);
  return [...p.windows.map((w) => gauge(p, null, w)), ...(account?.windows ?? []).map((w) => gauge(p, account, w))];
}

const lowestFirst = (list: Gauge[]) => list.map((g, i) => ({ g, i }))
  .sort((a, b) => a.g.window.remainingPercent - b.g.window.remainingPercent || a.i - b.i).map(({ g }) => g);

/** The gauges 管理 shows, in the order of 利用枠. A saved one its provider no longer reports is left out. */
export function pinnedGauges(providers: readonly RateProvider[], saved: readonly GaugeRef[] | null): Gauge[] {
  const all = allGauges(providers);
  let picked: readonly GaugeRef[];
  if (saved) picked = saved;
  else {
    const current = providers.find((p) => p.isCurrent);
    const own = current ? focused(current) : [];
    picked = lowestFirst(own.length ? own : providers.flatMap(focused)).map((g) => g.ref);
  }
  const listed = new Set(all.map((g) => gaugeKey(g.ref)));
  const keys = new Set(picked.map(gaugeKey).filter((k) => listed.has(k)).slice(0, GAUGE_MAX));
  const seen = new Set<string>();
  return all.filter((g) => {
    const k = gaugeKey(g.ref);
    return keys.has(k) && !seen.has(k) && !!seen.add(k);
  });
}

/** The pins after a tap on one of them; null when a third would be pinned. */
export function toggleGauge(providers: readonly RateProvider[], saved: readonly GaugeRef[] | null, ref: GaugeRef): GaugeRef[] | null {
  const pins = pinnedGauges(providers, saved).map((g) => g.ref), k = gaugeKey(ref);
  if (pins.some((r) => gaugeKey(r) === k)) return pins.filter((r) => gaugeKey(r) !== k);
  return pins.length >= GAUGE_MAX ? null : [...pins, ref];
}

/** Stored pins as they can be trusted; anything but a list means the person never chose. */
export function sanitizeGauges(raw: unknown): GaugeRef[] | null {
  if (!Array.isArray(raw)) return null;
  const out: GaugeRef[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const { slug, accountId, label, scope } = r as Record<string, unknown>;
    if (typeof slug !== 'string' || !slug || typeof label !== 'string' || !label) continue;
    if (scope !== 'account' && scope !== 'model') continue;
    if (accountId !== null && typeof accountId !== 'string') continue;
    const ref: GaugeRef = { slug, accountId, label, scope };
    if (!out.some((x) => gaugeKey(x) === gaugeKey(ref))) out.push(ref);
  }
  return out.slice(0, GAUGE_MAX);
}
