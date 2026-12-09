// The routine list of one scope for the routine screens: loads on focus (back from RoutineNew too), on connect and on
// `cron.changed`, keeps the last good list per scope (so RoutineRuns and a revisit start filled), and shows a
// switch's new value until the gateway confirms it.
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { fetchRoutines, removeRoutine, setRoutineEnabled, type Routine } from '../../hermes/routines/routines-api';

const cache = new Map<string, Routine[]>();

export function useRoutines(scope?: string) {
  const client = useHermesClient();
  const { state, origin, username } = useAuthState();
  const connected = state === 'connected';
  // per server and account too: the scope is `hermate-test` on every gateway
  const key = [origin ?? '', username ?? '', scope ?? ''].join('\n');
  const [jobs, setJobs] = useState<Routine[] | null>(() => cache.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [switching, setSwitching] = useState<Record<string, boolean>>({});
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setJobs(cache.get(key) ?? null);
  }
  const seq = useRef(0);

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const list = await fetchRoutines(client, scope);
      if (n !== seq.current) return;
      cache.set(key, list);
      setJobs(list);
      setError(null);
    } catch {
      if (n === seq.current) setError('ルーティンを読み込めませんでした');
    }
  }, [client, scope, key]);

  useFocusEffect(
    useCallback(() => {
      if (connected) void load();
    }, [connected, load]),
  );
  useEffect(() => (connected ? client.on('cron.changed', () => void load()) : undefined), [client, connected, load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const toggle = useCallback(
    async (job: Routine, on: boolean) => {
      setSwitching((s) => ({ ...s, [job.id]: on }));
      try {
        await setRoutineEnabled(client, job, on);
        await load();
      } catch {
        setError(on ? '再開できませんでした' : '一時停止できませんでした');
      } finally {
        setSwitching(({ [job.id]: _, ...rest }) => rest);
      }
    },
    [client, load],
  );

  /** Throws when the gateway refuses, so the caller can keep its dialog open. */
  const remove = useCallback(
    async (job: Routine) => {
      await removeRoutine(client, job);
      setJobs((list) => list?.filter((j) => j.id !== job.id) ?? list);
      void load();
    },
    [client, load],
  );

  const shown = jobs?.map((j) => (j.id in switching ? { ...j, enabled: switching[j.id] } : j)) ?? null;
  return { jobs: shown, error, refreshing, refresh, reload: load, toggle, remove, connected };
}
