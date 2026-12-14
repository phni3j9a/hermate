import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import type { ModelOptionsResult } from '../../../hermes/vendor/gateway-contract.generated';
import { currentAccount, onAccountChange } from '../../../storage/account-data';
import type { ModelRef } from '../../../storage/model-ref';
import { modelOptions } from '../logic/api';
let cache = new WeakMap<object, Map<string, ModelOptionsResult>>();
const listeners = new Set<() => Promise<void>>();
onAccountChange(() => { cache = new WeakMap(); });
/** Reload mounted lists. Keep a confirmed Bot selection even if the read back fails or the picker closes. */
export function invalidateModelOptions(saved?: { client: object; key: string; options: ModelOptionsResult }) {
  cache = new WeakMap();
  if (saved) cache.set(saved.client, new Map([[saved.key, saved.options]]));
  return Promise.all([...listeners].map((refresh) => refresh()));
}
export function useModelOptions(sessionId?: string, profile?: string) {
  const client = useHermesClient(),
    auth = useAuthState(),
    key = JSON.stringify([auth.origin, auth.username, sessionId, profile]);
  const [entry, set] = useState<{ key: string; options: ModelOptionsResult } | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const owner = currentAccount();
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const v = await modelOptions(client, sessionId, profile);
      if (n !== seq.current || owner !== currentAccount()) return;
      const map = cache.get(client) ?? new Map<string, ModelOptionsResult>();
      if (map.size >= 32) map.delete(map.keys().next().value!);
      map.set(key, v);
      cache.set(client, map);
      set({ key, options: v });
    } catch (e) {
      if (n === seq.current) setError(String(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [client, key, sessionId, profile]);
  useEffect(() => {
    const cached = cache.get(client)?.get(key);
    set(cached ? { key, options: cached } : null);
    setLoading(false);
    const reload = () => {
      const saved = cache.get(client)?.get(key);
      if (saved) set({ key, options: saved });
      return refresh();
    };
    if (auth.state === 'connected') { listeners.add(reload); void refresh(); }
    return () => {
      listeners.delete(reload);
      ++seq.current;
    };
  }, [auth.state, key, client, refresh]);
  const options = entry?.key === key ? entry.options : null;
  const ready = auth.state === 'connected' && !!options && !loading && !error;
  const refreshAfterBotSave = (choice: ModelRef) =>
    owner === currentAccount() ? invalidateModelOptions({ client, key, options: { providers: options?.providers ?? [], ...choice } }) : Promise.resolve([]);
  return { providers: [], ...options, ready, loading, error, refresh, refreshAfterBotSave };
}
