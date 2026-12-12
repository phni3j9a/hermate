import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import { searchSessions } from '../logic/api';
import { pushRecent, type SessionSummary } from '../logic/history';
const KEY = 'hermate.chat.recentSearches.v1';
let queue: Promise<unknown> = Promise.resolve();
function recentTask(transform?: (old: string[]) => string[]) {
  const task = queue.then(async () => {
    const raw = await AsyncStorage.getItem(KEY);
    let list: unknown;
    try {
      list = JSON.parse(raw || '[]');
    } catch {
      list = [];
    }
    const old = Array.isArray(list) ? list.filter((q): q is string => typeof q === 'string') : [];
    if (!transform) return old;
    const next = transform(old);
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    return next;
  });
  queue = task.catch(() => {});
  return task;
}
export function useChatSearch() {
  const client = useHermesClient(),
    auth = useAuthState();
  const connected = auth.state === 'connected';
  const [attempt, setAttempt] = useState(0);
  const [query, update] = useState(''),
    [results, setResults] = useState<SessionSummary[]>([]),
    [recent, setRecent] = useState<string[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState<string | null>(null);
  const seq = useRef(0),
    mounted = useRef(false);
  const rec = (fn?: (old: string[]) => string[]) =>
    recentTask(fn).then(
      (v) => {
        if (mounted.current) setRecent(v);
      },
      (e) => {
        if (mounted.current) setError(String(e));
      },
    );
  useEffect(() => {
    mounted.current = true;
    void rec();
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const n = ++seq.current;
    setResults([]);
    setError(null);
    setLoading(connected && !!query.trim());
    if (!connected || !query.trim()) return;
    const timer = setTimeout(() => {
      void searchSessions(client, query)
        .then(
          (v) => {
            if (n === seq.current) setResults(v);
          },
          (e) => {
            if (n === seq.current) setError(String(e));
          },
        )
        .finally(() => {
          if (n === seq.current) setLoading(false);
        });
    }, 250);
    return () => {
      ++seq.current;
      clearTimeout(timer);
    };
  }, [client, query, auth.origin, auth.username, connected, attempt]);
  return {
    connected,
    retry: () => {
      if (connected) setAttempt(n => n + 1);
      else void client.reconnect().catch(() => {});
    },
    query,
    setQuery: (q: string) => {
      if (q !== query) {
        seq.current++;
        update(q);
      }
    },
    results,
    loading,
    error,
    recent,
    addRecent: (q: string) => rec((old) => pushRecent(old, q)),
    removeRecent: (q: string) => rec((old) => old.filter((x) => x !== q)),
    clearRecent: () => rec(() => []),
  };
}
