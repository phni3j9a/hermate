// Pure corpus logic shared by Hub search and Agent search: which Agents are searchable (hidden ones are not),
// matching Agent / group names, and merging per-profile session search rows into deduped main / side chat hits.
// No React Native imports so bun tests can import it.
import type { ProfileRow } from '../../hermes/transport/client';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import { canonicalIds } from '../../hermes/bots/roster';
import { botTag, displayName, readBotMeta, type BotMeta } from '../../hermes/bots/bot-meta';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import type { SessionSummary } from '../chat/logic/history';

export interface SearchAgent {
  row: ProfileRow;
  meta: BotMeta;
  name: string;
  tag: string;
  canonical: readonly string[];
}

/** Every non-hidden Agent is searchable; the default profile is an Agent like any other. */
export function searchAgents(profiles: readonly ProfileRow[]): SearchAgent[] {
  return profiles.flatMap((row) => {
    const meta = readBotMeta(row);
    if (meta.hidden) return [];
    return [{ row, meta, name: displayName(row, meta), tag: botTag(row, meta), canonical: canonicalIds(row) }];
  });
}

export function matchAgents(agents: readonly SearchAgent[], query: string): SearchAgent[] {
  if (!query.trim()) return [];
  return agents.filter((agent) => matchesQuery(query, agent.name, agent.tag, agent.row.name));
}

export function matchGroups(rooms: readonly Room[], query: string): Room[] {
  if (!query.trim()) return [];
  return rooms.filter((room) => matchesQuery(query, room.name, ...room.members.flatMap((m) => [m.display_name, m.profile])));
}

export interface ChatHit {
  key: string;
  agent: SearchAgent;
  kind: 'main' | 'side';
  /** The stored session id for side chats; absent for the Agent's main chat. */
  sessionId?: string;
  row: SessionSummary;
  archived: boolean;
}

/** Display title for a chat search hit: main chats never leak the internal "Bot Chat" title. */
export function chatHitTitle(hit: Pick<ChatHit, 'kind' | 'row'>): string {
  return hit.kind === 'main' ? 'メインチャット' : hit.row.title.replace(/>>>|<<</g, '').trim();
}

/** Routine runs never surface as chats (the sidebar drops `source: cron` rows the same way). */
export const isCronSession = (row: Pick<SessionSummary, 'source'>) =>
  String(row.source ?? '').trim().toLowerCase() === 'cron';

/**
 * Merge per-profile search rows into deduped, newest-first chat hits. Hidden Agents' rows are ignored, cron
 * sessions dropped, canonical ids collapsed into one main-chat hit, and every other session kept as a side chat
 * (archived ones flagged; BotChat opens them read-only).
 */
export function classifyChatHits(
  agents: readonly SearchAgent[],
  rowsByProfile: Readonly<Record<string, readonly SessionSummary[]>>,
): ChatHit[] {
  const hits: ChatHit[] = [];
  const seen = new Set<string>();
  for (const agent of agents) {
    if (agent.meta.hidden) continue;
    const profile = agent.row.name;
    for (const row of rowsByProfile[profile] ?? []) {
      if (!row.id || isCronSession(row)) continue;
      // a chat compressed elsewhere answers with its new id; its lineage root is still the canonical id
      const main = [row.id, row.lineageRoot].some((id) => !!id && agent.canonical.includes(id));
      const key = main ? `${profile}:main` : `${profile}:side:${row.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({
        key, agent, row, kind: main ? 'main' : 'side',
        ...(main ? {} : { sessionId: row.id }),
        archived: row.archived === true,
      });
    }
  }
  return hits.sort((a, b) =>
    b.row.lastActive - a.row.lastActive ||
    a.agent.name.localeCompare(b.agent.name, 'ja') ||
    a.key.localeCompare(b.key));
}

/** Share the request slots across successive searches: already-sent requests still count. */
export function limitedSearch(limit: number) {
  const waiting: (() => void)[] = [];
  let free = limit;
  return async function run<T, R>(items: readonly T[], task: (item: T) => Promise<R>, current: () => boolean) {
    return Promise.allSettled(items.map(async item => {
      if (free > 0) free--;
      else await new Promise<void>(resolve => waiting.push(resolve));
      try {
        if (!current()) return;
        return await task(item);
      } finally {
        const next = waiting.shift();
        if (next) next();
        else free++;
      }
    }));
  };
}
