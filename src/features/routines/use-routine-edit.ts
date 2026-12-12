// RoutineNew in edit mode: loads the job from its own profile's store (HTTP only) with the delivery targets, then
// watches `cron.changed` and reconnects for the job changing or going away while the form is open. Only a load the
// person asks for (the first one, 再読込) refills the form, so a reconnect never drops their edits.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  fetchDeliveryTargets, fetchRoutine, HttpRequired, RoutineGone, sameSettings, type DeliveryTarget, type Routine,
} from '../../hermes/routines/routines-api';

export type EditLoad = 'loading' | 'ready' | 'gone' | 'nohttp' | 'error';

export function useRoutineEdit(jobId: string | undefined, profile: string | undefined, fill: (job: Routine) => void) {
  const client = useHermesClient();
  const connected = useAuthState().state === 'connected';
  const [base, setBase] = useState<Routine | null>(null);
  // a job with no owning profile cannot be edited (Hermes would pick a store for it)
  const [load, setLoad] = useState<EditLoad>(!jobId ? 'ready' : profile ? 'loading' : 'gone');
  /** The server's copy moved on after the form loaded it (`partial`: by this form's own half-finished save). */
  const [stale, setStale] = useState<'changed' | 'partial' | 'gone' | null>(null);
  const [targets, setTargets] = useState<DeliveryTarget[] | null>(null);
  const seq = useRef(0);
  const fillRef = useRef(fill);
  fillRef.current = fill;
  const baseRef = useRef(base);
  baseRef.current = base;

  const reload = useCallback(async () => {
    if (!jobId || !profile) return;
    const n = ++seq.current;
    setLoad('loading');
    try {
      const job = await fetchRoutine(client, jobId, profile);
      if (n !== seq.current) return;
      setBase(job);
      setStale(null);
      fillRef.current(job);
      setLoad('ready');
      fetchDeliveryTargets(client, profile).then((t) => n === seq.current && setTargets(t), () => n === seq.current && setTargets([]));
    } catch (e) {
      if (n === seq.current) setLoad(e instanceof HttpRequired ? 'nohttp' : e instanceof RoutineGone ? 'gone' : 'error');
    }
  }, [client, jobId, profile]);

  const check = useCallback(async () => {
    const was = baseRef.current;
    if (!jobId || !profile || !was) return;
    const n = seq.current;
    try {
      const now = await fetchRoutine(client, jobId, profile);
      if (n === seq.current) setStale((s) => (s === 'partial' ? s : sameSettings(now, was) ? null : 'changed'));
    } catch (e) {
      if (n === seq.current && e instanceof RoutineGone) setStale('gone');
    }
  }, [client, jobId, profile]);

  useEffect(() => {
    if (!connected || !jobId) return;
    if (baseRef.current) void check();
    else void reload();
    return client.on('cron.changed', () => void check());
  }, [client, connected, jobId, reload, check]);

  return { base, load, stale, setStale, targets, reload };
}
