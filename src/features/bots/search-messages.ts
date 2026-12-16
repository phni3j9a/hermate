import { canonicalIds } from '../../hermes/bots/roster';
import type { HermesClient, ProfileRow } from '../../hermes/transport/client';

interface SearchRow { session_id?: string; lineage_root?: string; id?: string | number; snippet?: string; session_started?: unknown; last_active?: unknown }
export interface Hit { key: string; row: ProfileRow; snippet: string; at: number }

/** Epoch seconds from a number (seconds or ms) or a date string; 0 when unknown. */
function seconds(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? (Number(v) || Date.parse(v) / 1000) : NaN;
  return Number.isFinite(n) && n > 0 ? (n > 1e12 ? n / 1000 : n) : 0;
}

export async function searchBotMessages(client: Pick<HermesClient, 'requestJson'>, row: ProfileRow, query: string) {
  const res = await client.requestJson<{ results?: SearchRow[] }>(
    `/api/sessions/search?q=${encodeURIComponent(query)}&profile=${encodeURIComponent(row.name)}&limit=5`);
  const ids = canonicalIds(row);
  return (Array.isArray(res?.results) ? res.results : [])
    .filter((r) => [r.session_id, r.lineage_root, r.id].some((id) => id != null && ids.includes(String(id))))
    .map((r, i): Hit => ({ key: `${row.name}:${r.id ?? i}`, row, snippet: String(r.snippet ?? ''), at: seconds(r.last_active) || seconds(r.session_started) }));
}
