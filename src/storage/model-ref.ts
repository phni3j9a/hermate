// A model as the app remembers it (favourites, hidden models): the same id under two providers is two models.
// No React Native here, so the model-list logic and its bun tests can use it.

export type ModelRef = { provider: string; model: string };

export const modelRefKey = (r: ModelRef) => `${r.provider}\0${r.model}`;

const has = (list: readonly ModelRef[], r: ModelRef) => list.some((x) => x.provider === r.provider && x.model === r.model);

export const isFavoriteModel = (p: { favoriteModels: readonly ModelRef[] }, r: ModelRef) => has(p.favoriteModels, r);
export const isHiddenModel = (p: { hiddenModels: readonly ModelRef[] }, r: ModelRef) => has(p.hiddenModels, r);

/** `list` without `r`, or with `r` at its end. */
export const toggleRef = (list: readonly ModelRef[], r: ModelRef): ModelRef[] =>
  has(list, r) ? list.filter((x) => x.provider !== r.provider || x.model !== r.model) : [...list, { provider: r.provider, model: r.model }];

/** Stored refs as they can be trusted: well-formed, each once, in their order. */
export function sanitizeRefs(v: unknown): ModelRef[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: ModelRef[] = [];
  for (const r of v) {
    if (!r || typeof r.provider !== 'string' || typeof r.model !== 'string' || !r.provider || !r.model) continue;
    const ref = { provider: r.provider, model: r.model };
    if (seen.has(modelRefKey(ref))) continue;
    seen.add(modelRefKey(ref));
    out.push(ref);
  }
  return out;
}
