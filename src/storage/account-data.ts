import { scopedKey } from './account-scope';

export const SEARCH_KEY = 'hermate.chat.recentSearches.v2';
export const BOTS_KEY = 'hermate.bots.v2';
const LEGACY_KEYS = ['hermate.chat.recentSearches.v1', 'hermate.bots.v1'] as const;
// Literals keep this storage module free of a cycle through hermes/kanban -> transport/client.
const KANBAN_BASES = ['hermate.kanban.board.v1', 'hermate.kanban.filters.v1', 'hermate.kanban.board-prefs.v1'] as const;

export interface ScopedStorage {
  getAllKeys(): Promise<readonly string[]>;
  multiRemove(keys: string[]): Promise<void>;
  getItem?(key: string): Promise<string | null>;
  setItem?(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export interface AccountCleanup {
  storage: ScopedStorage;
  drafts?: { removeScope(scope: string | null): Promise<void> | void };
  sweepCache?(): void;
  /** Unregisters and removes only this account's push registration. */
  removePush?(scope: string | null): Promise<void> | void;
}

let account = { scope: null as string | null, epoch: 0, demo: false };
export const currentAccount = () => account;
const listeners = new Set<() => void>();
export function onAccountChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// A demo is not an account switch. Invalidate screen work in both directions without scheduling cleanup.
export function enterDemoAccount() {
  const previous = account.scope;
  const change = (demo: boolean) => {
    account = { demo, scope: demo ? null : previous, epoch: account.epoch + 1 };
    for (const listener of listeners) listener();
  };
  change(true);
  return () => change(false);
}

/** Resolves once no demo is running, i.e. the real account (or nobody) is current again. */
export const outsideDemo = () => new Promise<void>(resolve => {
  if (!account.demo) return resolve();
  const off = onAccountChange(() => { if (!account.demo) { off(); resolve(); } });
});

// Native writes already dispatched cannot be cancelled. Cleanup runs behind them, before the next account reads.
let tail = Promise.resolve();
export function accountTask<T>(task: () => Promise<T>) {
  const result = tail.then(task);
  tail = result.then(() => {}, () => {});
  return result;
}

// Sign-out shows the form immediately, before the previous account's native cleanup has drained.
let cleaning: Promise<void> | undefined;
export const pendingAccountCleanup = () => cleaning;

function trackCleaning(task: Promise<unknown>): Promise<void> {
  const settled = task.then(() => {}, () => {});
  cleaning = settled;
  void settled.then(() => { if (cleaning === settled) cleaning = undefined; });
  return settled;
}

// The unscoped v1 records predate account scopes. Give them to the first trusted account and never overwrite
// newer scoped data; a write failure leaves the legacy record in place so the next activation can retry.
function migrateLegacyLocal(scope: string, storage: ScopedStorage): Promise<void> {
  return accountTask(async () => {
    if (account.demo) return;
    const { getItem, setItem, removeItem } = storage;
    if (!getItem || !setItem || !removeItem) {
      await storage.multiRemove([...LEGACY_KEYS]).catch(() => {});
      return;
    }
    for (const [legacyKey, base] of [[LEGACY_KEYS[0], SEARCH_KEY], [LEGACY_KEYS[1], BOTS_KEY]] as const) {
      const raw = await getItem(legacyKey).catch(() => null);
      if (raw == null || account.demo) continue;
      try {
        const target = scopedKey(base, scope);
        const existing = await getItem(target);
        if (existing == null || existing === '') await setItem(target, raw);
        await removeItem(legacyKey);
      } catch { /* keep the legacy record for a later retry */ }
    }
  }).then(() => {}, () => {});
}

/**
 * Trusted active local account changed (secure restore incl. offline/expired, login, switch, detach, sign-out).
 * Synchronously updates `currentAccount()` + epoch and clears the transient cache; no account's saved data is removed.
 * Returns once the one-time legacy-local migration queued for this scope has settled.
 */
export function switchAccount(scope: string | null, cleanup?: Partial<AccountCleanup>): Promise<void> {
  if (account.demo) return Promise.resolve();
  account = { scope, epoch: account.epoch + 1, demo: false };
  const migration = scope && cleanup?.storage ? migrateLegacyLocal(scope, cleanup.storage) : Promise.resolve();
  const done = trackCleaning(migration);
  try { cleanup?.sweepCache?.(); } catch { /* retry at the next download */ }
  for (const listener of listeners) listener();
  return done;
}

function kanbanConnectionKeyOfScope(scope: string): string | null {
  const parts = scope.split('|');
  if (parts.length !== 4 || parts[0] !== 'acct1' || !parts[1] || !parts[2] || !parts[3]) return null;
  try {
    const origin = decodeURIComponent(parts[1]);
    const issuer = decodeURIComponent(parts[2]);
    const subject = decodeURIComponent(parts[3]);
    // Same derivation as kanban/scope.ts: external accounts key by scope, Gateway cookies by origin + user name.
    return issuer === 'gateway' ? `${origin}\n${subject}` : scope;
  } catch { return null; }
}

function keysOfScope(scope: string, keys: readonly string[]): string[] {
  const stale = new Set([scopedKey(SEARCH_KEY, scope), scopedKey(BOTS_KEY, scope)]);
  for (const key of keys) {
    if ((key.startsWith(`${SEARCH_KEY}:`) || key.startsWith(`${BOTS_KEY}:`)) && key.endsWith(`:${scope}`)) stale.add(key);
  }
  const connectionKey = kanbanConnectionKeyOfScope(scope);
  if (connectionKey) {
    const prefix = `${encodeURIComponent(connectionKey)}|`;
    for (const base of KANBAN_BASES) {
      const start = `${base}:`;
      for (const key of keys) if (key.startsWith(start) && key.slice(start.length).startsWith(prefix)) stale.add(key);
    }
  }
  return [...stale];
}

/**
 * Explicit delete / sign-out: wipes only `scope`'s local records (recent searches, Bot state, Kanban preferences,
 * drafts, and its push registration). Other accounts' saved data and active draft handles stay intact.
 */
export function removeAccountData(scope: string | null, cleanup: AccountCleanup): Promise<void> {
  if (account.demo || !scope) return Promise.resolve();
  const { storage, drafts, removePush } = cleanup;
  const run = accountTask(async () => {
    if (account.demo) return;
    const keys = await storage.getAllKeys().catch(() => []);
    const stale = new Set<string>([...LEGACY_KEYS, ...keysOfScope(scope, keys)]);
    await Promise.allSettled([
      storage.multiRemove([...stale]),
      Promise.resolve().then(() => drafts?.removeScope?.(scope)),
      Promise.resolve().then(() => removePush?.(scope)),
    ]);
  }).then(() => {}, () => {});
  return trackCleaning(run);
}
