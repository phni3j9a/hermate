// The routine list of one scope for the routine screens: loads on focus (back from RoutineNew too), on connect and on
// `cron.changed`, keeps the last good list per scope (so RoutineRuns and a revisit start filled), shows a
// switch's new value until the gateway confirms it, and runs a job now / stops its live run (one request per job at
// a time, never retried: a lost answer does not say whether the run started).
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { routineKey } from '../../hermes/routines/routine-format';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  accountKey, cancelRoutineRun, fetchRoutines, removeRoutine, runFailureNotice, runNowNotice, setRoutineEnabled, singleFlight,
  stopNotice, triggerRoutine, type Routine, type RunNotice,
} from '../../hermes/routines/routines-api';

import { currentAccount, onAccountChange } from '../../storage/account-data';

const cache = new Map<string, Routine[]>();
// Today and the detail page can be mounted together, even with different list scopes.
const flight = singleFlight();
type Result = RunNotice & { jobKey: string; jobId: string; profile?: string };
let requests = { pending: new Set<string>(), notices: new Map<string, Result>() };
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish(next: typeof requests) {
  requests = next;
  for (const listener of listeners) listener();
}
onAccountChange(() => {
  cache.clear();
  publish({ pending: new Set(), notices: new Map() });
});
// Hermes answers a run-now when the run ends. shortcut: a run longer than this reads as a lost answer; raise it if
// routines that long are common.
const RUN_WAIT_MS = 15 * 60_000;

export function useRoutines(scope?: string) {
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const account = accountKey(snap);
  const key = `${account}\n${scope ?? ''}`;
  const requestScope = `${currentAccount().epoch}\n${account}`;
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
  const { pending, notices } = useSyncExternalStore(subscribe, () => requests);
  const notice = notices.get(key);
  const clearNotice = useCallback(() => {
    if (!notice) return;
    const next = new Map(requests.notices);
    for (const [scope, result] of next) if (result === notice) next.delete(scope);
    publish({ ...requests, notices: next });
  }, [notice]);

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

  // A manual run can finish after its originating screen has been popped.
  useFocusEffect(useCallback(() => {
    if (!connected) return;
    void load();
    return client.on('cron.changed', () => void load());
  }, [client, connected, load, notice]));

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

  const once = useCallback((job: Routine, kind: 'run' | 'stop', act: () => Promise<RunNotice>) => {
    const owner = currentAccount();
    const key = `${requestScope}\n${kind}\n${routineKey(job)}`;
    return flight(key, async () => {
      const scopes = [`${account}\n`, `${account}\n${job.profile ?? ''}`];
      const notices = new Map(requests.notices);
      for (const scope of scopes) notices.delete(scope);
      publish({ pending: new Set(requests.pending).add(key), notices });
      let result: RunNotice;
      try {
        result = await act();
      } catch (e) {
        result = runFailureNotice(e, job, kind);
      }
      if (owner !== currentAccount()) return;
      const pending = new Set(requests.pending);
      pending.delete(key);
      const next = new Map(requests.notices);
      const notice = { ...result, jobKey: routineKey(job), jobId: job.id, profile: job.profile ?? undefined };
      for (const scope of scopes) next.set(scope, notice);
      publish({ pending, notices: next });
    });
  }, [requestScope, account]);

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
    isRunning: (job: Routine) => pending.has(`${requestScope}\nrun\n${routineKey(job)}`),
    isStopping: (job: Routine) => pending.has(`${requestScope}\nstop\n${routineKey(job)}`),
    clearNotice,
  };
}
