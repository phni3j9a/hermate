import { contextBreakdown, type ChatTransport } from './api';
import { parseBreakdown, usageOf, type ContextBreakdown, type ContextUsage } from './context';

export type ContextReading = { usage: ContextUsage | null; breakdown: ContextBreakdown | null };

// One read per idle session generation. The sheet shares the result, even if it opens mid-request.
export function contextRequest(client: ChatTransport, { sessionId, profile, connected, running, compacting, liveMax, sheetRead }: {
  sessionId: string | null; profile: string; connected: boolean; running: boolean; compacting: boolean;
  liveMax?: number; sheetRead?: boolean;
}) {
  if (!connected || !sessionId || running || compacting || (liveMax !== undefined && !sheetRead)) return null;
  let generation = 0;
  let pending: Promise<ContextReading> | undefined;
  async function read(id: string): Promise<ContextReading> {
    try {
      const raw = await contextBreakdown(client, id, profile);
      // Categories can be empty even when the gateway has a stored usage anchor.
      return { usage: usageOf(raw), breakdown: parseBreakdown(raw, liveMax) };
    } catch {
      return { usage: null, breakdown: null };
    }
  }
  return (publish: (reading: ContextReading) => void) => {
    const mine = ++generation;
    pending ??= read(sessionId);
    void pending.then(reading => { if (mine === generation) publish(reading); });
    return () => { ++generation; };
  };
}

export function displayContext(live: ContextUsage | null, reading: ContextReading | null) {
  return live ?? reading?.usage ?? null;
}
