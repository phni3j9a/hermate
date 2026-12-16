import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useHermesClient } from '../../../hermes/client-context';
import { currentAccount, onAccountChange } from '../../../storage/account-data';
import type { ContextUsage } from '../logic/context';
import { contextRequest, displayContext, type ContextReading } from '../logic/contextRestore';

export function useRestoredContext({ sessionId, profile, connected, running, compacting, contextEpoch, liveUsage, visible }: {
  sessionId: string | null; profile: string; connected: boolean; running: boolean; compacting: boolean;
  contextEpoch: number; liveUsage: ContextUsage | null; visible: boolean;
}) {
  const client = useHermesClient();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  // With live usage, only opening the sheet needs a category read. Otherwise reuse the resume read.
  const liveMax = liveUsage?.max, sheetRead = visible && liveUsage !== null;
  const request = useMemo(() => contextRequest(client, { sessionId, profile, connected, running, compacting, liveMax, sheetRead }),
    [client, owner, sessionId, profile, connected, running, compacting, contextEpoch, liveMax, sheetRead]);
  const [result, setResult] = useState<{ request: typeof request; reading: ContextReading } | null>(null);
  useEffect(() => request?.(reading => setResult({ request, reading })), [request]);
  // Reject the previous session's state during render, before effect cleanup runs.
  const reading = result?.request === request ? result.reading : null;
  return { displayUsage: displayContext(liveUsage, reading), breakdown: reading?.breakdown ?? null, loading: !!request && !reading };
}
