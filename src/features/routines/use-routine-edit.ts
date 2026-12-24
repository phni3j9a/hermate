// RoutineNew's server-backed form: an edit loads the job from its own profile's store (HTTP only) with the delivery
// targets and watches `cron.changed` for the job changing or going away; a duplicate loads its source the same way
// (HTTP only) without a stale watcher, so the copy stays a new routine; a new routine loads the profile's delivery
// targets. Only a load the person asks for (the first one, 再読込) refills the form, so a reconnect never drops edits.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  fetchDeliveryTargets, fetchRoutine, HttpRequired, RoutineGone, sameSettings, type DeliveryTarget, type Routine,
} from '../../hermes/routines/routines-api';

export type EditLoad = 'loading' | 'ready' | 'gone' | 'nohttp' | 'error';

export interface RoutineEditArgs {
  jobId?: string;
  duplicateId?: string;
  profile?: string;
  fill: (job: Routine) => void;
}

export function useRoutineEdit({ jobId, duplicateId, profile, fill }: RoutineEditArgs) {
  const client = useHermesClient();
  const connected = useAuthState().state === 'connected';
  const sourceId = jobId ?? duplicateId;
  const editing = !!jobId;
  const [base, setBase] = useState<Routine | null>(null);
  const [source, setSource] = useState<Routine | null>(null);
  // a job with no owning profile cannot be edited or copied (Hermes would pick a store for it)
  const [load, setLoad] = useState<EditLoad>(!sourceId ? 'ready' : profile ? 'loading' : 'gone');
  /** The server's copy moved on after the form loaded it (`partial`: by this form's own half-finished save). */
  const [stale, setStale] = useState<'changed' | 'partial' | 'gone' | null>(null);
  const [targets, setTargets] = useState<DeliveryTarget[] | null>(null);
  const seq = useRef(0);
  const fillRef = useRef(fill);
  fillRef.current = fill;
  const baseRef = useRef(base);
  baseRef.current = base;
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const reload = useCallback(async () => {
    if (!sourceId || !profile) return;
    const n = ++seq.current;
    setLoad('loading');
    try {
      const job = await fetchRoutine(client, sourceId, profile);
      if (n !== seq.current) return;
      if (editing) {
        setBase(job);
        setStale(null);
      } else {
        setSource(job);
      }
      fillRef.current(job);
      setLoad('ready');
      fetchDeliveryTargets(client, profile).then((t) => n === seq.current && setTargets(t), () => n === seq.current && setTargets([]));
    } catch (e) {
      if (n === seq.current) setLoad(e instanceof HttpRequired ? 'nohttp' : e instanceof RoutineGone ? 'gone' : 'error');
    }
  }, [client, sourceId, editing, profile]);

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

  useEffect(() => {
    if (!connected || !duplicateId) return;
    if (!sourceRef.current) void reload();
  }, [client, connected, duplicateId, reload]);

  // a new routine's delivery list follows the chosen profile (edit / duplicate load theirs with the job)
  useEffect(() => {
    if (sourceId || !connected || !profile) {
      if (!sourceId && !profile) setTargets(null);
      return;
    }
    let alive = true;
    setTargets(null);
    fetchDeliveryTargets(client, profile).then(
      (t) => { if (alive) setTargets(t); },
      () => { if (alive) setTargets([]); },
    );
    return () => { alive = false; };
  }, [client, connected, profile, sourceId]);

  return { base, source, load, stale, setStale, targets, reload };
}
