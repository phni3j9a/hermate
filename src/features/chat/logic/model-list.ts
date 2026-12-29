// Which models the model popover and picker show, and in what order. Hermes hands lists over in whatever order its
// source has (Anthropic's live /v1/models cache is oldest first, static catalogs newest first), so the order here
// comes from the ids alone and never from which model is selected: rows stay where they are when one is picked.
// No React Native here (bun poc/test-model-list.ts).
import type { ModelOptionProvider, ModelOptionsResult } from '../../../hermes/vendor/gateway-contract.generated';
import { modelRefKey, type ModelRef } from '../../../storage/model-ref';

export type ModelCuration = { hiddenModels: readonly ModelRef[]; hiddenProviders: readonly string[] };

/** A provider with more models than this, and no hidden ones chosen, shows its featured (or first) ones until opened. */
export const SHORT_LIST = 8;
/** The fixed number of newest models a short list offers. */
export const POPOVER_COUNT = 4;

const bare = (m: string) => (m.split('/').pop() || m).toLowerCase();

/** The version in an id: `claude-opus-4-5-20251101` → [4, 5], `gpt-6.2-sol` → [6, 2], `kimi-k2.6` → [2, 6].
 *  Sizes (`70b`, `900k`) and date stamps are not versions. */
export function modelVersion(model: string): number[] {
  // a size, decimal ones too (qwen2.5-1.5b), is no part of the version
  const tokens = bare(model).replace(/(?:^|[-_.:])\d+(?:\.\d+)?[bkm](?=$|[-_.:])/g, '').split(/[-_.:]/);
  const start = tokens.findIndex((t) => /^[a-z]*\d{1,3}[a-z]*$/.test(t) && !/^\d+[bkm]$/.test(t));
  if (start < 0) return [];
  const head = /^[a-z]*(\d{1,3})([a-z]*)$/.exec(tokens[start])!;
  const v = [+head[1]];
  if (head[2]) return v; // gpt-4o: what follows is not more version
  for (const t of tokens.slice(start + 1)) {
    if (!/^\d{1,3}$/.test(t)) break;
    v.push(+t);
  }
  return v;
}

const dateOf = (model: string) => +(/(?:^|[-_.])(\d{8})(?=$|[-_.])/.exec(bare(model))?.[1] ?? 0);

/** Within one version: the larger tiers first (Claude fable/mythos > opus > sonnet > haiku; mini/lite/nano last). */
function tierOf(model: string): number {
  const m = bare(model);
  if (/(?:^|[-_.])nano(?:$|[-_.])/.test(m)) return 6;
  if (/(?:^|[-_.])(?:mini|lite|small)(?:$|[-_.])/.test(m)) return 5;
  if (/haiku|(?:^|[-_.])flash(?:$|[-_.])/.test(m)) return 4;
  if (/sonnet/.test(m)) return 3;
  if (/opus/.test(m)) return 1;
  if (/fable|mythos/.test(m)) return 0;
  return 2;
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Newest version first, then tier, then newest date stamp, then the id: the same list whatever order it came in. */
export function sortModelsNewestFirst(models: readonly string[]): string[] {
  const keyed = [...new Set(models)].map((m) => ({ m, v: modelVersion(m), t: tierOf(m), d: dateOf(m) }));
  keyed.sort((a, b) => compareVersions(a.v, b.v) || a.t - b.t || b.d - a.d || (a.m < b.m ? -1 : a.m > b.m ? 1 : 0));
  return keyed.map((k) => k.m);
}

/** The models of `p` that can be used now (listed and not unavailable). */
export function usableModels(p: ModelOptionProvider): string[] {
  const out = new Set(p.unavailable_models ?? []);
  return (p.models ?? []).filter((m) => !out.has(m));
}

const usable = (p: ModelOptionProvider) => p.authenticated !== false && usableModels(p).length > 0;

/** The provider in use (if it has usable models), then those with usable models, then the rest; each keeps its order. */
export function sortProviders<P extends ModelOptionProvider>(providers: readonly P[], currentProviderSlug?: string | null): P[] {
  const tier = (p: P) => (!usable(p) ? 2 : (currentProviderSlug ? p.slug === currentProviderSlug : !!p.is_current) ? 0 : 1);
  return providers.map((p, i) => ({ p, i, t: tier(p) })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.p);
}

/** Every model of `provider` is hidden: the user hid the provider, or none of its models can be used now. */
export const isProviderHidden = (provider: ModelOptionProvider, prefs: Pick<ModelCuration, 'hiddenProviders'>) =>
  prefs.hiddenProviders.includes(provider.slug) || !usableModels(provider).length;

/** How many models the switches of 「表示するモデル」 leave on, over the providers that can be used. */
export function modelCounts(providers: readonly ModelOptionProvider[], prefs: Pick<ModelCuration, 'hiddenModels' | 'hiddenProviders'>) {
  let visible = 0, total = 0;
  const off = new Set(prefs.hiddenModels.map(modelRefKey));
  for (const p of providers) {
    if (p.authenticated === false) continue;
    const models = p.models ?? [];
    total += models.length;
    if (!prefs.hiddenProviders.includes(p.slug)) visible += models.filter((m) => !off.has(modelRefKey({ provider: p.slug, model: m }))).length;
  }
  return { visible, total };
}

/** The rows `provider` shows in the picker and the ones behind 「他のモデルを表示」, each newest first. Hidden and
 *  unavailable models are always behind it; a long list nobody curated shows its featured (or first) models. */
export function partitionProviderModels(provider: ModelOptionProvider, prefs: Pick<ModelCuration, 'hiddenModels' | 'hiddenProviders'>) {
  const sorted = sortModelsNewestFirst(provider.models ?? []);
  if (isProviderHidden(provider, prefs)) return { providerHidden: true, visible: [] as string[], hidden: sorted };
  const mine = prefs.hiddenModels.filter((r) => r.provider === provider.slug);
  const off = new Set([...mine.map((r) => r.model), ...(provider.unavailable_models ?? [])]);
  let visible = sorted.filter((m) => !off.has(m));
  if (!mine.length && visible.length > SHORT_LIST + 2) {
    const featured = visible.filter((m) => provider.featured_models?.includes(m));
    visible = featured.length ? featured : visible.slice(0, SHORT_LIST);
  }
  const shown = new Set(visible);
  // every model hidden one by one hides the provider too
  return { providerHidden: !visible.length, visible, hidden: sorted.filter((m) => !shown.has(m)) };
}

export type PopoverItem = { model: string; provider: string; providerName: string };

type Current = { model?: string | null; provider?: string | null };

/** The provider `current` runs on: the one named, the payload's own when it is the payload's model, else the first
 *  that lists it. */
export function resolveProvider(o: Pick<ModelOptionsResult, 'providers' | 'model' | 'provider'>, current: Current): string | null {
  if (!current.model) return current.provider || null;
  if (current.provider) return current.provider;
  if (current.model === o.model && o.provider) return o.provider;
  return o.providers.find((p) => p.models?.includes(current.model!))?.slug ?? null;
}

/** A short list: the newest usable models of the provider in use, hidden ones left out. The selected model never
 *  moves a row; when it is not among them it comes back on its own (`active`). */
export function buildPopoverModels(o: Pick<ModelOptionsResult, 'providers' | 'model' | 'provider'>, current: Current, prefs: ModelCuration) {
  const byslug = new Map(o.providers.map((p) => [p.slug, p]));
  const item = (model: string, provider: string): PopoverItem => ({ model, provider, providerName: byslug.get(provider)?.name ?? provider });
  const providerSlug = resolveProvider(o, current);
  const hidden = new Set(prefs.hiddenModels.map(modelRefKey));
  const rows = (p: ModelOptionProvider) =>
    sortModelsNewestFirst(usableModels(p).filter((m) => !hidden.has(modelRefKey({ provider: p.slug, model: m })))).slice(0, POPOVER_COUNT);
  const own = providerSlug ? byslug.get(providerSlug) : undefined;
  const group = [own, ...sortProviders(o.providers, providerSlug).filter((p) => !isProviderHidden(p, prefs))]
    .find((p) => p && p.authenticated !== false && rows(p).length);
  const items = group ? rows(group).map((m) => item(m, group.slug)) : [];
  const active = current.model ? item(current.model, providerSlug ?? '') : null;
  const listed = !!active && items.some((i) => i.model === active.model && (!active.provider || i.provider === active.provider));
  return { active: listed ? null : active, items, headerLabel: group?.name ?? 'モデル' };
}
