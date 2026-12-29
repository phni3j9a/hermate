// Light, non-secret preferences in AsyncStorage. Never put credentials here (see auth-store.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { currentAccount, onAccountChange } from './account-data';
import { sanitizeGauges, type GaugeRef } from '../features/rate-limits/gauges';
import type { ThemeMode } from '../theme/tokens';
import { sanitizeRefs, toggleRef, type ModelRef } from './model-ref';

export { isHiddenModel, modelRefKey, type ModelRef } from './model-ref';

/** The four coarse levels; Settings labels this one (`defaultReasoningLevel` holds the exact choice). */
export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high';
/** Every thinking depth Hermes takes (logic/api.ts effortLabels; 'off' is Hermes' 'none'), shallowest first. */
export const REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type ReasoningLevel = (typeof REASONING_LEVELS)[number];

/** The coarse level a fine one falls under. */
export const coarseEffort = (l: ReasoningLevel): ReasoningEffort =>
  l === 'minimal' ? 'low' : l === 'xhigh' || l === 'max' || l === 'ultra' ? 'high' : l;

/** How Team is drawn: the moving bodies, or the light list. */
export type TeamView = 'body' | 'list';

export interface Prefs {
  onboardingSeen: boolean;
  /** First-run team hint / first-ask push offer, each consumed once by the app screens. */
  firstAskTipPending: boolean;
  firstPushOfferPending: boolean;
  themeMode: ThemeMode;
  teamView: TeamView;
  /** The usage gauges 管理 shows; null = never chosen (the two lowest of the provider in use). */
  hubGauges: GaugeRef[] | null;
  /** Hermes model id; null = the server's default. */
  defaultModel: string | null;
  defaultReasoningEffort: ReasoningEffort;
  /** The exact default depth; null = `defaultReasoningEffort`. Write both with setDefaultReasoning. */
  defaultReasoningLevel: ReasoningLevel | null;
  notifications: { reply: boolean; ask: boolean; routine: boolean };
  /** Push: decrypt and show the preview text (else a generic line). The keys themselves live in secure storage. */
  pushPreviewEnabled: boolean;
  /** Open the chat's live panel automatically when the agent starts Computer Use or the built-in browser. */
  liveAutoOpen: boolean;
  /** Models kept under 「他のモデルを表示」 in the model picker. */
  hiddenModels: ModelRef[];
  /** Provider slugs whose models are all kept there. */
  hiddenProviders: string[];
}

export const DEFAULT_PREFS: Prefs = {
  onboardingSeen: false,
  firstAskTipPending: false,
  firstPushOfferPending: false,
  themeMode: 'system',
  teamView: 'body',
  hubGauges: null,
  defaultModel: null,
  defaultReasoningEffort: 'medium',
  defaultReasoningLevel: null,
  notifications: { reply: true, ask: true, routine: true },
  pushPreviewEnabled: true,
  liveAutoOpen: true,
  hiddenModels: [],
  hiddenProviders: [],
};

const KEY = 'hermate.prefs.v1';
/** Settings older versions saved: the relay address, the tab / 管理 layout and the ★ models. */
const RETIRED = ['pushRelayUrl', 'pinnedTabs', 'hubCardOrder', 'favoriteModels'];
const freshPrefs = (): Prefs => ({ ...DEFAULT_PREFS });
let current = freshPrefs();
let loaded: Promise<Prefs> | null = null;
const listeners = new Set<() => void>();

let demoPrefs = freshPrefs();
onAccountChange(() => {
  demoPrefs = { ...freshPrefs(), themeMode: current.themeMode, teamView: current.teamView };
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
        if (v && typeof v === 'object') {
          saved = { ...v };
          for (const key of RETIRED) delete (saved as Record<string, unknown>)[key];
        }
      } catch {} // a corrupt copy is replaced by the next update
      set({
        ...DEFAULT_PREFS,
        ...saved,
        teamView: saved.teamView === 'list' ? 'list' : 'body',
        hubGauges: sanitizeGauges(saved.hubGauges),
        onboardingSeen: saved.onboardingSeen === true,
        firstAskTipPending: saved.firstAskTipPending === true,
        firstPushOfferPending: saved.firstPushOfferPending === true,
        liveAutoOpen: saved.liveAutoOpen !== false,
        notifications: { ...DEFAULT_PREFS.notifications, ...saved.notifications },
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

type PrefsPatch = Partial<Omit<Prefs, 'notifications'>> & {
  notifications?: Partial<Prefs['notifications']>;
};

function mergePrefs(prefs: Prefs, patch: PrefsPatch): Prefs {
  return {
    ...prefs,
    ...patch,
    notifications: { ...prefs.notifications, ...patch.notifications },
  };
}

/** A function patch reads the prefs as they are once loaded, so quick toggles never undo each other. */
export async function updatePrefs(patch: PrefsPatch | ((p: Prefs) => PrefsPatch)): Promise<void> {
  if (currentAccount().demo) {
    const changes = typeof patch === 'function' ? patch(demoPrefs) : patch;
    demoPrefs = mergePrefs(demoPrefs, changes);
    for (const l of listeners) l();
    return;
  }
  await loadPrefs(); // never overwrite the stored copy with defaults
  if (currentAccount().demo) return;
  if (typeof patch === 'function') patch = patch(current);
  set(mergePrefs(current, patch));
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

/** Mark the intro as seen without touching the first-run offers (existing sessions and demo entry). */
export async function markOnboardingSeen(): Promise<void> {
  if (currentAccount().demo || getPrefs().onboardingSeen) return;
  await updatePrefs({ onboardingSeen: true });
}

/**
 * First-time experience completed on a real connection: enable both first-run offers exactly once.
 * Existing users (onboardingSeen already true) never get them, and a demo or replay never calls this.
 */
export async function completeFirstRun(): Promise<void> {
  if (currentAccount().demo) return;
  const prefs = await loadPrefs();
  if (currentAccount().demo || prefs.onboardingSeen) return;
  await updatePrefs((p) => (p.onboardingSeen ? {} : {
    onboardingSeen: true, firstAskTipPending: true, firstPushOfferPending: true,
  }));
}

/** The first-time demo shows only the team hint, and only in its own demoPrefs copy. */
export async function enableDemoFirstRunTip(): Promise<void> {
  if (!currentAccount().demo) return;
  await updatePrefs((p) => (p.firstAskTipPending ? {} : { firstAskTipPending: true }));
}

export const setTeamView = (teamView: TeamView) => updatePrefs({ teamView });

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
