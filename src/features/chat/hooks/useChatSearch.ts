import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import { chatProfile, searchSessions } from '../logic/api';
import { pushRecent, type SessionSummary } from '../logic/history';
import { accountTask, currentAccount, SEARCH_KEY } from '../../../storage/account-data';
import { scopedKey } from '../../../storage/account-scope';

export function recentTask(
  owner: ReturnType<typeof currentAccount>, transform?: (old: string[]) => string[], profile = chatProfile(),
) {
  return accountTask(async () => {
    if (!owner.scope || owner !== currentAccount()) return [];
    // The default profile keeps the legacy key so existing recent searches survive; side chats are per profile.
    const base = profile === 'default' ? SEARCH_KEY : `${SEARCH_KEY}:${encodeURIComponent(profile)}`;
    const key = scopedKey(base, owner.scope);
    const raw = await AsyncStorage.getItem(key);
    if (owner !== currentAccount()) return [];
    let list: unknown;
    try {
      list = JSON.parse(raw || '[]');
    } catch {
      list = [];
    }
    const old = Array.isArray(list) ? list.filter((q): q is string => typeof q === 'string') : [];
    if (!transform) return old;
    const next = transform(old);
    await AsyncStorage.setItem(key, JSON.stringify(next));
    return next;
  });
}
export function useChatSearch(profile = chatProfile()) {
  const client = useHermesClient(),
    auth = useAuthState();
  const connected = auth.state === 'connected';
  const owner = currentAccount();
  const [attempt, setAttempt] = useState(0);
  const [query, update] = useState(''),
    [results, setResults] = useState<SessionSummary[]>([]),
    [recent, setRecent] = useState<string[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState<string | null>(null);
  const seq = useRef(0),
    mounted = useRef(false);
  const rec = (fn?: (old: string[]) => string[]) =>
    recentTask(owner, fn, profile).then(
      (v) => {
        if (mounted.current && owner === currentAccount()) setRecent(v);
      },
      (e) => {
        if (mounted.current && owner === currentAccount()) setError(String(e));
      },
    );
  useEffect(() => {
    mounted.current = true;
    setRecent([]);
    update('');
    void rec();
    return () => {
      mounted.current = false;
    };
  }, [owner, profile]);
  useEffect(() => {
    const n = ++seq.current;
    setResults([]);
    setError(null);
    setLoading(connected && !!query.trim());
    if (!connected || !query.trim()) return;
    const timer = setTimeout(() => {
      if (owner !== currentAccount()) return;
      void searchSessions(client, query, profile)
        .then(
          (v) => {
            if (owner === currentAccount() && n === seq.current) setResults(v);
          },
          (e) => {
            if (owner === currentAccount() && n === seq.current) setError(String(e));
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
  }, [client, profile, query, auth.origin, auth.username, connected, attempt]);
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
