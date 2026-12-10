import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import type { ModelOptionsResult } from '../../../hermes/vendor/gateway-contract.generated';
import { modelOptions } from '../logic/api';
let cache = new WeakMap<object, Map<string, ModelOptionsResult>>();
const listeners = new Set<() => void>();
/** Drops every cached list and reloads the mounted ones (after the default model changed); settles when they have. */
export function invalidateModelOptions() {
  cache = new WeakMap();
  return Promise.all([...listeners].map((refresh) => refresh()));
}
export function useModelOptions(sessionId?: string, profile?: string) {
  const client = useHermesClient(),
    auth = useAuthState(),
    key = JSON.stringify([auth.origin, auth.username, sessionId, profile]);
  const [options, set] = useState<ModelOptionsResult>({ providers: [] }),
    [loading, setLoading] = useState(false),
    [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const v = await modelOptions(client, sessionId, profile);
      if (n !== seq.current) return;
      const map = cache.get(client) ?? new Map<string, ModelOptionsResult>();
      if (map.size >= 32) map.delete(map.keys().next().value!);
      map.set(key, v);
      cache.set(client, map);
      set(v);
    } catch (e) {
      if (n === seq.current) setError(String(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [client, key, sessionId, profile]);
  useEffect(() => {
    set(cache.get(client)?.get(key) ?? { providers: [] });
    setLoading(false);
    if (auth.state === 'connected') { listeners.add(refresh); void refresh(); }
    return () => {
      listeners.delete(refresh);
      ++seq.current;
    };
  }, [auth.state, key, client, refresh]);
  return { ...options, loading, error, refresh };
}
