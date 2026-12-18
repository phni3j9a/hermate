// Per-conversation Tool calls / Thinking display overrides (#180): account-scoped local state, never synced,
// holding only booleans keyed by profile + stored session id. An unset conversation follows the global prefs.
// Demo / no-scope (dev-attach) sessions keep an in-memory map that clears on every account change.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { accountTask, currentAccount, onAccountChange, SESSION_DISPLAY_KEY } from '../../storage/account-data';
import { scopedKey } from '../../storage/account-scope';
import {
  parseSessionDisplay, putSessionDisplay, sanitizeSessionDisplay, sessionDisplayKey,
  type DisplayKey, type SessionDisplayMap,
} from './session-settings';

export { SESSION_DISPLAY_MAX, parseSessionDisplay, putSessionDisplay, sanitizeSessionDisplay, sessionDisplayKey } from './session-settings';
export type { DisplayKey, DisplayOverride, SessionDisplayMap } from './session-settings';

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export function createSessionDisplayStore(kv: KeyValueStore) {
  let state: SessionDisplayMap = {};
  let ephemeral: SessionDisplayMap = {};
  let loaded = false;
  let loadedScope: string | undefined;
  let loading: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const emit = () => { for (const listener of listeners) listener(); };
  const persistentScope = (): string | undefined => {
    const owner = currentAccount();
    return owner.demo || !owner.scope ? undefined : owner.scope;
  };
  const get = (): SessionDisplayMap => {
    const scope = persistentScope();
    return scope ? state : ephemeral;
  };

  function load(): Promise<void> {
    const owner = currentAccount();
    if (owner.demo || !owner.scope) return Promise.resolve();
    if (loaded && loadedScope === owner.scope) return Promise.resolve();
    if (loading) return loading;
    const scope = owner.scope;
    const request = accountTask(async () => {
      if (owner !== currentAccount()) return;
      let raw: string | null;
      try {
        raw = await kv.getItem(scopedKey(SESSION_DISPLAY_KEY, scope));
      } catch {
        // Stay unloaded so the next access retries, and never persist an empty map over saved overrides.
        return;
      }
      if (owner !== currentAccount()) return;
      state = parseSessionDisplay(raw);
      loaded = true;
      loadedScope = scope;
      emit();
    }).finally(() => { if (loading === request) loading = null; });
    loading = request;
    return request;
  }

  async function update(fn: (map: SessionDisplayMap) => SessionDisplayMap): Promise<void> {
    const owner = currentAccount();
    if (owner.demo || !owner.scope) {
      const next = fn(ephemeral);
      if (next === ephemeral) return;
      ephemeral = sanitizeSessionDisplay(next);
      emit();
      return;
    }
    await load();
    if (owner !== currentAccount()) return;
    const persisted = loaded && loadedScope === owner.scope;
    const raw = fn(state);
    if (raw === state) return;
    const next = sanitizeSessionDisplay(raw);
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    emit();
    // A failed read leaves the store unloaded: the override still applies in memory, but saved overrides
    // must not be overwritten until a successful load.
    if (!persisted) return;
    await accountTask(async () => {
      if (owner !== currentAccount()) return;
      try {
        await kv.setItem(scopedKey(SESSION_DISPLAY_KEY, owner.scope!), JSON.stringify(next));
      } catch { /* local display toggle: keep the in-memory value, retry on the next change */ }
    });
  }

  async function setDisplay(profile: string, sessionId: string, key: DisplayKey, value: boolean): Promise<void> {
    if (!profile || !sessionId) return;
    await update((map) => {
      const k = sessionDisplayKey(profile, sessionId);
      const prev = map[k];
      if (prev?.[key] === value) return map;
      return putSessionDisplay(map, k, { ...prev, [key]: value });
    });
  }

  async function resetDisplay(profile: string, sessionId: string): Promise<void> {
    if (!profile || !sessionId) return;
    await update((map) => {
      const k = sessionDisplayKey(profile, sessionId);
      if (!Object.prototype.hasOwnProperty.call(map, k)) return map;
      return putSessionDisplay(map, k, null);
    });
  }

  onAccountChange(() => {
    state = {};
    ephemeral = {};
    loaded = false;
    loadedScope = undefined;
    loading = null;
    emit();
    if (listeners.size) void load().catch(() => {});
  });

  return {
    get,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    load,
    setDisplay,
    resetDisplay,
  };
}

export type SessionDisplayStore = ReturnType<typeof createSessionDisplayStore>;

export const sessionDisplayStore = createSessionDisplayStore(AsyncStorage);
