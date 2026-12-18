// Profile fan-out for Hub / Agent search: one `/api/sessions/search` per non-hidden Agent (the default profile
// included), at most 3 in flight, single-profile failures ignored; hits are classified by search-logic.
import { searchSessions, type ChatTransport } from '../chat/logic/api';
import type { SessionSummary } from '../chat/logic/history';
import { classifyChatHits, limitedSearch, type ChatHit, type SearchAgent } from './search-logic';

const profileSearch = limitedSearch(3);

export async function searchAgentChats(
  client: ChatTransport,
  agents: readonly SearchAgent[],
  query: string,
  current: () => boolean = () => true,
): Promise<{ hits: ChatHit[]; failed: boolean }> {
  const q = query.trim();
  const visible = agents.filter((agent) => !agent.meta.hidden);
  if (!q || !visible.length) return { hits: [], failed: false };
  const settled = await profileSearch<SearchAgent, { profile: string; rows: SessionSummary[] }>(
    visible, async (agent) => ({
      profile: agent.row.name,
      // cron runs must not use up the result limit before the chats
      rows: await searchSessions(client, q, agent.row.name, 'cron'),
    }), current);
  const rowsByProfile: Record<string, SessionSummary[]> = Object.create(null); // a profile may be named `constructor`
  let failed = false;
  for (const result of settled) {
    if (result.status === 'rejected') failed = true;
    else if (result.value) rowsByProfile[result.value.profile] = result.value.rows;
  }
  return { hits: classifyChatHits(visible, rowsByProfile), failed };
}
