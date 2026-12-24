// React data layer for unified search (Ask inline results and BotSearchScreen). Local Agent/group/settings
// matches are instant; chats use the server's FTS (300 ms debounce across every non-hidden Agent) and connector
// metadata (apps / MCP) is fetched once per account, then all buckets are merged by the pure search-unified helpers.
import { useEffect, useMemo, useState } from 'react';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import type { HermesClient } from '../../hermes/transport/client';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import { pushEnabled } from '../../config/release';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { listConnectors, connectorCatalog, connectorAccounts, listMcpServers } from '../../hermes/connectors/connectors-api';
import { joinApps, type AppItem } from '../../hermes/connectors/connectors-format';
import { useGroups } from '../groups/group-parts';
import { searchAgents } from './search-logic';
import { searchAgentChats } from './search-messages';
import { conversationItem } from './search-unified';
import {
  buildUnifiedResults, settingsShortcuts, type UnifiedItem, type UnifiedResults,
} from './search-unified';

interface ConnectorSnapshot {
  apps: AppItem[];
  mcp: string[];
  failed: boolean;
}

let connectorCache: { owner: ReturnType<typeof currentAccount>; value: ConnectorSnapshot } | null = null;
let connectorPending: { owner: ReturnType<typeof currentAccount>; promise: Promise<ConnectorSnapshot> } | null = null;
onAccountChange(() => { connectorCache = null; connectorPending = null; });

async function loadConnectorSnapshot(client: HermesClient): Promise<ConnectorSnapshot> {
  const appsTask = (async () => {
    const list = await listConnectors(client);
    if (!list.available) return [] as AppItem[];
    const [catalog, accounts] = await Promise.all([connectorCatalog(client), connectorAccounts(client)]);
    return joinApps(catalog.connectors, list.connectors, accounts.accounts);
  })();
  const [apps, mcp] = await Promise.allSettled([
    appsTask,
    listMcpServers(client).then((r) => r.servers.map((s) => s.name)),
  ]);
  return {
    apps: apps.status === 'fulfilled' ? apps.value : [],
    mcp: mcp.status === 'fulfilled' ? mcp.value : [],
    failed: [apps, mcp].some((r) => r.status === 'rejected'),
  };
}

function connectorItems(snapshot: ConnectorSnapshot): UnifiedItem[] {
  const out: UnifiedItem[] = [];
  for (const app of snapshot.apps) {
    const connected = app.phase === 'connected';
    out.push({
      key: `app:${app.slug}`, kind: 'connector', title: app.name,
      subtitle: connected ? 'アプリ・接続済み' : 'アプリ',
      snippet: app.description || undefined,
      searchText: [app.name, app.slug, app.description, app.category, connected ? '接続済み' : '',
        ...app.accounts.flatMap((a) => [a.alias, a.label])].filter(Boolean).join(' '),
      logoSlug: app.slug, icon: 'plug', target: { kind: 'app', slug: app.slug },
    });
  }
  for (const name of snapshot.mcp) {
    out.push({
      key: `mcp:${name}`, kind: 'connector', title: name, subtitle: 'MCP サーバー',
      searchText: `${name} MCP サーバー`, icon: 'server', target: { kind: 'mcp', name },
    });
  }
  return out;
}

function agentItems(agents: ReturnType<typeof searchAgents>, rooms: readonly Room[]): UnifiedItem[] {
  const out: UnifiedItem[] = [];
  for (const agent of agents) {
    out.push({
      key: `agent:${agent.row.name}`, kind: 'agent', title: agent.name, subtitle: agent.tag || undefined,
      searchText: [agent.name, agent.tag, agent.row.name].filter(Boolean).join(' '),
      bot: { row: agent.row, meta: agent.meta, name: agent.name },
      target: { kind: 'agent', profile: agent.row.name },
    });
  }
  for (const room of rooms) {
    const members = room.members ?? [];
    out.push({
      key: `group:${room.room_id}`, kind: 'group', title: room.name || 'グループ',
      subtitle: `${members.length} Agent${members.length === 1 ? '' : 's'}`,
      searchText: [room.name, ...members.flatMap((m) => [m.display_name, m.profile, m.handle])].filter(Boolean).join(' '),
      room, target: { kind: 'group', groupId: room.room_id },
    });
  }
  return out;
}

export interface UnifiedSearchState {
  results: UnifiedResults;
  loading: boolean;
  warning?: string;
}

export function useUnifiedSearch(enabled: boolean, query: string): UnifiedSearchState {
  const client = useHermesClient();
  const auth = useAuthState();
  const profiles = useProfiles();
  const groups = useGroups();
  const trimmed = query.trim();
  const active = enabled && trimmed.length > 0;
  const accountKey = `${auth.origin ?? ''}\n${auth.username ?? ''}\n${auth.demo ? 'demo' : 'live'}`;

  const [rooms, setRooms] = useState<Room[]>([]);
  const [hits, setHits] = useState<{ q: string; items: Awaited<ReturnType<typeof searchAgentChats>>['hits']; failed: boolean } | null>(null);
  const [connectors, setConnectors] = useState<ConnectorSnapshot | null>(() => {
    const owner = currentAccount();
    return connectorCache?.owner === owner ? connectorCache.value : null;
  });
  const [connectorsLoading, setConnectorsLoading] = useState(false);

  const agents = useMemo(() => searchAgents(profiles), [profiles]);

  useEffect(() => {
    let live = true;
    groups.list().then(
      (list) => { if (live) setRooms(list); },
      () => { if (live) setRooms([]); },
    );
    return () => { live = false; };
  }, [groups, accountKey]);

  useEffect(() => {
    if (!active) { setHits(null); return; }
    let live = true;
    const timer = setTimeout(async () => {
      const result = await searchAgentChats(client, agents, trimmed, () => live)
        .catch(() => ({ hits: [], failed: true }));
      if (!live) return;
      setHits({ q: trimmed, items: result.hits, failed: result.failed });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [active, trimmed, agents, client]);

  useEffect(() => {
    if (!active || connectors) return;
    const owner = currentAccount();
    if (connectorCache?.owner === owner) { setConnectors(connectorCache.value); return; }
    let live = true;
    setConnectorsLoading(true);
    const promise = connectorPending?.owner === owner ? connectorPending.promise : (() => {
      const next = loadConnectorSnapshot(client).then((value) => {
        if (connectorCache?.owner !== owner) connectorCache = { owner, value };
        if (connectorPending?.owner === owner) connectorPending = null;
        return value;
      }, (error) => {
        if (connectorPending?.owner === owner) connectorPending = null;
        throw error;
      });
      connectorPending = { owner, promise: next };
      return next;
    })();
    promise.then((value) => {
      if (!live || owner !== currentAccount()) return;
      setConnectors(value);
    }, () => {
      if (!live || owner !== currentAccount()) return;
      setConnectors({ apps: [], mcp: [], failed: true });
    }).finally(() => { if (live) setConnectorsLoading(false); });
    return () => { live = false; };
  }, [active, connectors, client]);

  const people = useMemo(() => agentItems(agents, rooms), [agents, rooms]);
  const settings = useMemo(() => settingsShortcuts({ push: pushEnabled && !auth.demo }), [auth.demo]);
  const connectorsSource = useMemo(() => (connectors ? connectorItems(connectors) : []), [connectors]);
  const chatState = hits?.q === trimmed ? hits : null;
  const conversations = useMemo(
    () => (chatState?.items ?? []).filter((hit) => !hit.archived).map(conversationItem),
    [chatState],
  );
  const archive = useMemo(
    () => (chatState?.items ?? []).filter((hit) => hit.archived).map(conversationItem),
    [chatState],
  );
  const results = useMemo(
    () => buildUnifiedResults(trimmed, {
      agents: people, conversations, archive, connectors: connectorsSource, settings,
    }),
    [trimmed, people, conversations, archive, connectorsSource, settings],
  );

  const chatPending = active && !chatState;
  const loading = active && (chatPending || (!connectors && connectorsLoading));
  const warnings = !active ? [] : [
    auth.state !== 'connected' ? 'サーバーにつながっていません' : '',
    chatState?.failed ? '一部の Agent の会話を検索できませんでした' : '',
    connectors?.failed ? '一部の連携を読み込めませんでした' : '',
  ].filter(Boolean);
  return { results, loading, warning: warnings.length ? warnings.join('\n') : undefined };
}
