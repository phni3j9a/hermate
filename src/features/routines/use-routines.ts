// The routine list of one scope for the routine screens: loads on focus (back from RoutineNew too), on connect and on
// `cron.changed`, keeps the last good list per scope (so RoutineRuns and a revisit start filled), shows a
// switch's new value until the gateway confirms it, and runs a job now / stops its live run (one request per job at
// a time, never retried: a lost answer does not say whether the run started).
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { routineKey } from '../../hermes/routines/routine-format';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  accountKey, cancelRoutineRun, fetchRoutines, removeRoutine, runFailureNotice, runNowNotice, setRoutineEnabled, singleFlight,
  stopNotice, triggerRoutine, type Routine, type RunNotice,
} from '../../hermes/routines/routines-api';

import { currentAccount, onAccountChange } from '../../storage/account-data';

const cache = new Map<string, Routine[]>();
onAccountChange(() => cache.clear());
// Hermes answers a run-now when the run ends. shortcut: a run longer than this reads as a lost answer; raise it if
// routines that long are common.
const RUN_WAIT_MS = 15 * 60_000;

export function useRoutines(scope?: string) {
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const key = `${accountKey(snap)}\n${scope ?? ''}`;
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
  // `run\n<id>` / `stop\n<id>` while that request is out
  const [pending, setPending] = useState<Record<string, true>>({});
  // the last run-now / stop result, with the job it is about
  const [notice, setNotice] = useState<(RunNotice & { jobKey: string }) | null>(null);

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const owner = currentAccount();
      const list = await fetchRoutines(client, scope);
      if (n !== seq.current || owner !== currentAccount()) return;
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
      const id = routineKey(job);
      setSwitching((s) => ({ ...s, [id]: on }));
      try {
        await setRoutineEnabled(client, job, on);
        await load();
      } catch {
        setError(on ? '再開できませんでした' : '一時停止できませんでした');
      } finally {
        setSwitching(({ [id]: _, ...rest }) => rest);
      }
    },
    [client, load],
  );

  /** Throws when the gateway refuses, so the caller can keep its dialog open. */
  const remove = useCallback(
    async (job: Routine) => {
      await removeRoutine(client, job);
      setJobs((list) => list?.filter((j) => routineKey(j) !== routineKey(job)) ?? list);
      void load();
    },
    [client, load],
  );

  const flight = useRef(singleFlight()).current;
  const once = useCallback((job: Routine, kind: 'run' | 'stop', act: () => Promise<RunNotice>) => {
    const key = `${kind}\n${routineKey(job)}`;
    return flight(key, async () => {
      setPending((p) => ({ ...p, [key]: true }));
      setNotice(null);
      try {
        setNotice({ ...(await act()), jobKey: routineKey(job) });
      } catch (e) {
        setNotice({ ...runFailureNotice(e, job, kind), jobKey: routineKey(job) });
      } finally {
        setPending(({ [key]: _, ...rest }) => rest);
        void load();
      }
    });
  }, [flight, load]);

  /** Runs the job now (a paused one is resumed too: confirm that first). Resolves when the run ends. */
  const runNow = useCallback((job: Routine) => once(job, 'run', async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RUN_WAIT_MS);
    try {
      return runNowNotice(job, await triggerRoutine(client, job, controller.signal));
    } finally {
      clearTimeout(timer);
    }
  }), [client, once]);

  /** Stops only the run in flight; the schedule stays. */
  const stopRun = useCallback((job: Routine) => once(job, 'stop', async () => stopNotice(job, await cancelRoutineRun(client, job))),
    [client, once]);

  const shown = useMemo(() => jobs?.map((j) => {
    const enabled = switching[routineKey(j)];
    return enabled === undefined ? j : { ...j, enabled };
  }) ?? null, [jobs, switching]);
  return {
    jobs: shown, error, refreshing, refresh, reload: load, toggle, remove, connected, runNow, stopRun, notice,
    isRunning: (job: Routine) => !!pending[`run\n${routineKey(job)}`],
    isStopping: (job: Routine) => !!pending[`stop\n${routineKey(job)}`],
    clearNotice: useCallback(() => setNotice(null), []),
  };
}
