// Light, non-secret preferences in AsyncStorage. Never put credentials here (see auth-store.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { currentAccount, onAccountChange } from './account-data';
import type { ThemeMode } from '../theme/tokens';
import { sanitizeRefs, toggleRef, type ModelRef } from './model-ref';

export { isFavoriteModel, isHiddenModel, modelRefKey, type ModelRef } from './model-ref';

/** The four coarse levels; Settings labels this one (`defaultReasoningLevel` holds the exact choice). */
export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high';
/** Every thinking depth Hermes takes (logic/api.ts effortLabels; 'off' is Hermes' 'none'), shallowest first. */
export const REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type ReasoningLevel = (typeof REASONING_LEVELS)[number];

/** The coarse level a fine one falls under. */
export const coarseEffort = (l: ReasoningLevel): ReasoningEffort =>
  l === 'minimal' ? 'low' : l === 'xhigh' || l === 'max' || l === 'ultra' ? 'high' : l;

export interface Prefs {
  onboardingSeen: boolean;
  themeMode: ThemeMode;
  /** Hermes model id; null = the server's default. */
  defaultModel: string | null;
  defaultReasoningEffort: ReasoningEffort;
  /** The exact default depth; null = `defaultReasoningEffort`. Write both with setDefaultReasoning. */
  defaultReasoningLevel: ReasoningLevel | null;
  notifications: { reply: boolean; ask: boolean; routine: boolean };
  /** Push: decrypt and show the preview text (else a generic line). The keys themselves live in secure storage. */
  pushPreviewEnabled: boolean;
  /** Push: the relay URL this device registers with; null = derived from the Gateway (push/api.ts defaultRelayUrl). */
  pushRelayUrl: string | null;
  /** ★ models, in the order the model popover shows them. */
  favoriteModels: ModelRef[];
  /** Models kept under 「ほかの N 件を表示」 in the model picker. */
  hiddenModels: ModelRef[];
  /** Provider slugs whose models are all kept there. */
  hiddenProviders: string[];
}

export const DEFAULT_PREFS: Prefs = {
  onboardingSeen: false,
  themeMode: 'system',
  defaultModel: null,
  defaultReasoningEffort: 'medium',
  defaultReasoningLevel: null,
  notifications: { reply: true, ask: true, routine: true },
  pushPreviewEnabled: true,
  pushRelayUrl: null,
  favoriteModels: [],
  hiddenModels: [],
  hiddenProviders: [],
};

const KEY = 'hermate.prefs.v1';
let current: Prefs = DEFAULT_PREFS;
let loaded: Promise<Prefs> | null = null;
const listeners = new Set<() => void>();

let demoPrefs = DEFAULT_PREFS;
onAccountChange(() => {
  demoPrefs = { ...DEFAULT_PREFS, themeMode: current.themeMode };
  for (const l of listeners) l();
});

function set(next: Prefs) {
  current = next;
  for (const l of listeners) l();
}

/** Reads the stored prefs once; later calls return the latest preferences. */
export function loadPrefs(): Promise<Prefs> {
  if (currentAccount().demo) return Promise.resolve(demoPrefs);
  loaded ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      let saved: Partial<Prefs> = {};
      try {
        const v = raw ? JSON.parse(raw) : null;
        if (v && typeof v === 'object') saved = v;
      } catch {} // a corrupt copy is replaced by the next update
      set({
        ...DEFAULT_PREFS,
        ...saved,
        onboardingSeen: saved.onboardingSeen === true,
        notifications: { ...DEFAULT_PREFS.notifications, ...saved.notifications },
        favoriteModels: sanitizeRefs(saved.favoriteModels),
        hiddenModels: sanitizeRefs(saved.hiddenModels),
        hiddenProviders: Array.isArray(saved.hiddenProviders)
          ? [...new Set(saved.hiddenProviders.filter((s): s is string => typeof s === 'string' && !!s))] : [],
      });
      return current;
    })
    .catch((e) => {
      loaded = null; // a failed read is retried; updatePrefs never writes over a copy it could not read
      throw e;
    });
  return loaded.then(() => current);
}

type PrefsPatch = Partial<Omit<Prefs, 'notifications'>> & { notifications?: Partial<Prefs['notifications']> };

/** A function patch reads the prefs as they are once loaded, so quick toggles never undo each other. */
export async function updatePrefs(patch: PrefsPatch | ((p: Prefs) => PrefsPatch)): Promise<void> {
  if (currentAccount().demo) {
    const changes = typeof patch === 'function' ? patch(demoPrefs) : patch;
    demoPrefs = { ...demoPrefs, ...changes, notifications: { ...demoPrefs.notifications, ...changes.notifications } };
    for (const l of listeners) l();
    return;
  }
  await loadPrefs(); // never overwrite the stored copy with defaults
  if (currentAccount().demo) return;
  if (typeof patch === 'function') patch = patch(current);
  set({ ...current, ...patch, notifications: { ...current.notifications, ...patch.notifications } });
  await AsyncStorage.setItem(KEY, JSON.stringify(current));
}

export function getPrefs(): Prefs {
  return currentAccount().demo ? demoPrefs : current;
}

export function subscribePrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribePrefs, getPrefs);
}

/** The default thinking depth: the exact level, unless something wrote only the coarse field since. */
export function reasoningLevelOf(p: Pick<Prefs, 'defaultReasoningEffort' | 'defaultReasoningLevel'>): ReasoningLevel {
  const l = p.defaultReasoningLevel;
  return l && coarseEffort(l) === p.defaultReasoningEffort ? l : p.defaultReasoningEffort;
}

export function setDefaultReasoning(level: ReasoningLevel): Promise<void> {
  return updatePrefs({ defaultReasoningLevel: level, defaultReasoningEffort: coarseEffort(level) });
}

export const toggleFavoriteModel = (r: ModelRef) => updatePrefs((p) => ({ favoriteModels: toggleRef(p.favoriteModels, r) }));

export const toggleHiddenModel = (r: ModelRef) => updatePrefs((p) => ({ hiddenModels: toggleRef(p.hiddenModels, r) }));

/** すべて隠す, or すべて表示 (which also clears that provider's hidden models). */
export const toggleHiddenProvider = (slug: string) =>
  updatePrefs((p) => p.hiddenProviders.includes(slug)
    ? { hiddenProviders: p.hiddenProviders.filter((s) => s !== slug), hiddenModels: p.hiddenModels.filter((r) => r.provider !== slug) }
    : { hiddenProviders: [...p.hiddenProviders, slug] });

/** Turning one model on in a hidden provider: the provider shows again with only that model of its `models`. */
export const showOnlyModel = (r: ModelRef, models: readonly string[]) =>
  updatePrefs((p) => ({
    hiddenProviders: p.hiddenProviders.filter((s) => s !== r.provider),
    hiddenModels: [
      ...p.hiddenModels.filter((x) => x.provider !== r.provider),
      ...models.filter((m) => m !== r.model).map((model) => ({ provider: r.provider, model })),
    ],
  }));
