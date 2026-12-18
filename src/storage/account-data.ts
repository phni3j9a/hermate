import { scopedKey } from './account-scope';

export const SEARCH_KEY = 'hermate.chat.recentSearches.v2';
export const BOTS_KEY = 'hermate.bots.v2';
export const SESSION_DISPLAY_KEY = 'hermate.sessionDisplay.v1';
const legacy = ['hermate.chat.recentSearches.v1', 'hermate.bots.v1'];

interface Cleanup {
  storage: { getAllKeys(): Promise<readonly string[]>; multiRemove(keys: string[]): Promise<void> };
  drafts: { retain(scope: string | null, previous: string | null): Promise<void> };
  sweepCache(): void;
  clearPush?(keep: string | null): Promise<void>;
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

// Native writes already dispatched cannot be cancelled. Purge behind them, before the next account reads.
let tail = Promise.resolve();
export function accountTask<T>(task: () => Promise<T>) {
  const result = tail.then(task);
  tail = result.then(() => {}, () => {});
  return result;
}

// Sign-out shows the form immediately, before the previous account's native cleanup has drained.
let cleaning: Promise<void> | undefined;
export const pendingAccountCleanup = () => cleaning;

export function switchAccount(scope: string | null, cleanup: Cleanup) {
  if (account.demo) return Promise.resolve();
  const prev = account.scope;
  account = { scope, epoch: account.epoch + 1, demo: false };
  const purge = accountTask(async () => {
    const keys = await cleanup.storage.getAllKeys().catch(() => []);
    const stale = new Set(legacy);
    for (const base of [SEARCH_KEY, BOTS_KEY, SESSION_DISPLAY_KEY]) {
      if (prev && prev !== scope) stale.add(scopedKey(base, prev));
      for (const key of keys) if (key.startsWith(`${base}:`) && (!scope || key !== scopedKey(base, scope))) stale.add(key);
    }
    await cleanup.storage.multiRemove([...stale]);
  });
  const drafts = cleanup.drafts.retain(scope, prev);
  try { cleanup.sweepCache(); } catch { /* retry at the next download */ }
  const push = cleanup.clearPush?.(scope);
  const done = Promise.allSettled([purge, drafts, push]).then(() => { if (cleaning === done) cleaning = undefined; });
  cleaning = done;
  for (const listener of listeners) listener();
  return done;
}
