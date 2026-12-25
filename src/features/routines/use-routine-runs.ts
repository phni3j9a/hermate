import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useHermesClient } from '../../hermes/client-context';
import { normalizeRuns } from '../../hermes/routines/routine-format';
import { fetchRuns, RunsUnavailable } from '../../hermes/routines/routines-api';

// A live run can appear only in history (scheduler_owned) or only on the job (script).
export function useRoutineRuns(jobId: string, profile: string | undefined, connected: boolean, lastStatus?: string | null) {
  const client = useHermesClient();
  const [raw, setRaw] = useState<{ data: unknown } | null>(null);
  const [failure, setFailure] = useState<'unavailable' | 'error' | null>(null);
  const seq = useRef(0);
  const focused = useRef(false);

  const load = useCallback(async () => {
    if (!connected || !focused.current) return;
    const n = ++seq.current;
    try {
      const data = await fetchRuns(client, jobId, profile);
      if (n !== seq.current) return;
      setRaw({ data });
      setFailure(null);
    } catch (e) {
      if (n === seq.current) setFailure(e instanceof RunsUnavailable ? 'unavailable' : 'error');
    }
  }, [client, connected, jobId, profile]);

  useFocusEffect(useCallback(() => {
    if (!connected) return;
    focused.current = true;
    void load();
    const off = client.on('cron.changed', () => void load());
    return () => {
      focused.current = false;
      seq.current++;
      off();
    };
  }, [client, connected, load]));

  const rows = useMemo(() => (raw ? normalizeRuns(raw.data, { lastStatus }) : null), [raw, lastStatus]);

  return { rows, failure, load };
}
