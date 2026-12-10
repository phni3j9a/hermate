// Light, non-secret preferences in AsyncStorage. Never put credentials here (see auth-store.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import type { ThemeMode } from '../theme/tokens';

/** The four coarse levels; Settings labels this one (`defaultReasoningLevel` holds the exact choice). */
export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high';
/** Every thinking depth Hermes takes (logic/api.ts effortLabels; 'off' is Hermes' 'none'), shallowest first. */
export const REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type ReasoningLevel = (typeof REASONING_LEVELS)[number];

/** The coarse level a fine one falls under. */
export const coarseEffort = (l: ReasoningLevel): ReasoningEffort =>
  l === 'minimal' ? 'low' : l === 'xhigh' || l === 'max' || l === 'ultra' ? 'high' : l;

export interface Prefs {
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
}

export const DEFAULT_PREFS: Prefs = {
  themeMode: 'system',
  defaultModel: null,
  defaultReasoningEffort: 'medium',
  defaultReasoningLevel: null,
  notifications: { reply: true, ask: true, routine: true },
  pushPreviewEnabled: true,
  pushRelayUrl: null,
};

const KEY = 'hermate.prefs.v1';
let current: Prefs = DEFAULT_PREFS;
let loaded: Promise<Prefs> | null = null;
const listeners = new Set<() => void>();

function set(next: Prefs) {
  current = next;
  for (const l of listeners) l();
}

/** Reads the stored prefs once; later calls return the latest preferences. */
export function loadPrefs(): Promise<Prefs> {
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
        notifications: { ...DEFAULT_PREFS.notifications, ...saved.notifications },
      });
      return current;
    })
    .catch((e) => {
      loaded = null; // a failed read is retried; updatePrefs never writes over a copy it could not read
      throw e;
    });
  return loaded.then(() => current);
}

export async function updatePrefs(
  patch: Partial<Omit<Prefs, 'notifications'>> & { notifications?: Partial<Prefs['notifications']> },
): Promise<void> {
  await loadPrefs(); // never overwrite the stored copy with defaults
  set({ ...current, ...patch, notifications: { ...current.notifications, ...patch.notifications } });
  await AsyncStorage.setItem(KEY, JSON.stringify(current));
}

export function getPrefs(): Prefs {
  return current;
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
