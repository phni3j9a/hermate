import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import { filterCatalog, matchesQuery } from '../../hermes/connectors/connectors-format';
import { apiKeyGroups, keyUse } from '../../hermes/vault/providers-api';
import { currentAccount } from '../../storage/account-data';
import { matchAgents, matchGroups, searchAgents } from '../bots/search-logic';
import { searchAgentChats } from '../bots/search-messages';
import { supportsFeature } from '../backend-features';
import { useApps, useMcpServers } from '../connectors/use-connectors';
import { useGroups } from '../groups/group-parts';
import { useEnvKeys, useVault, useVaultSources } from '../vault/use-vault';
import { chatResult, searchGeneration, shouldLoadConnectors, type Category, type Result, type Results } from './search-logic';

function useSearchTask<T>(enabled: boolean, load: (current: () => boolean) => Promise<{ data: T[]; failed?: boolean }>, delay = 250) {
  const owner = currentAccount();
  const [generation] = useState(searchGeneration);
  const [result, setResult] = useState<{ load: typeof load; owner: typeof owner; data: T[]; failed?: boolean }>();
  useEffect(() => {
    setResult(undefined);
    if (!enabled) return;
    const valid = generation.start();
    const current = () => valid() && owner === currentAccount();
    const timer = setTimeout(async () => {
      if (!current()) return;
      const value = await load(current).catch(() => ({ data: [], failed: true }));
      if (current()) setResult({ ...value, load, owner });
    }, delay);
    return () => { generation.cancel(); clearTimeout(timer); };
  }, [enabled, load, owner, delay, generation]);
  const shown = enabled && result?.load === load && result.owner === owner ? result : null;
  return { data: shown?.data ?? [], loading: enabled && !shown, failed: shown?.failed };
}

const offline = 'サーバーにつながっていません';

export function useHubSearch(active: boolean, query: string, category: Category) {
  const client = useHermesClient(), auth = useAuthState();
  const connected = auth.state === 'connected';
  const groupsSupported = supportsFeature(auth, 'groups');
  const groups = useGroups(), profiles = useProfiles();
  const enabled = active && connected && !!query;
  const includeAgents = enabled && (category === 'all' || category === 'agents');
  const agentsList = useMemo(() => searchAgents(profiles), [profiles]);
  const chats = useSearchTask(includeAgents, useCallback(async (current: () => boolean) => {
    const { hits, failed } = await searchAgentChats(client, agentsList, query, current);
    return { data: hits, failed };
  }, [client, agentsList, query]));

  const rooms = useSearchTask(includeAgents && groupsSupported, useCallback(async () => ({ data: await groups.list() }), [groups]), 0);
  const agents: Results = {
    data: !query || category === 'connectors' ? [] : [
      ...matchAgents(agentsList, query).map(({ row, name, tag }): Result =>
        ({ key: `bot:${row.name}`, bot: row, title: name, subtitle: tag, target: { profile: row.name } })),
      ...matchGroups(rooms.data, query)
        .map((r): Result => ({ key: `group:${r.room_id}`, icon: 'bot', title: r.name, subtitle: 'グループ',
          snippet: r.members.map(m => m.display_name || m.profile).filter(Boolean).join('、'), target: { groupId: r.room_id } })),
      ...chats.data.map(hit => chatResult(hit, query)),
    ],
    loading: rooms.loading || chats.loading,
    warning: !connected ? offline : [
      chats.failed && '一部の会話を検索できませんでした',
      rooms.failed && 'グループの一部を検索できませんでした',
    ].filter(Boolean).join('\n') || undefined,
  };
  return { agents, includeConnectors: shouldLoadConnectors(active, query, category) };
}

// Mounted only behind shouldLoadConnectors: useApps loads on focus and marks linked apps as seen.
export function useConnectorResults(query: string): Results {
  const apps = useApps(), mcp = useMcpServers(), vault = useVault(), sources = useVaultSources(), keys = useEnvKeys();
  const remotes = [apps, mcp, vault, sources, keys];
  // ApiKeys lists only keys that are set, so unset suggestions would open an empty screen.
  const { set } = apiKeyGroups(keys.data ?? []);
  return {
    loading: remotes.some(r => r.connected && !r.data && !r.error),
    warning: !apps.connected ? offline : remotes.some(r => r.error) ? '一部の連携を読み込めませんでした' : undefined,
    data: [
      ...filterCatalog(apps.data?.items ?? [], query).map((app): Result => ({ key: `app:${app.slug}`, title: app.name,
        logoUrl: app.logoUrl, subtitle: 'アプリ', snippet: app.description, target: { slug: app.slug } })),
      ...(mcp.data?.servers ?? []).filter(s => matchesQuery(query, s.name) || query.normalize('NFKC').toLowerCase() === 'mcp').map(({ name }): Result =>
        ({ key: `mcp:${name}`, title: name, subtitle: 'MCP', target: { name } })),
      ...(vault.data ?? []).filter(e => matchesQuery(query, e.label, e.host, e.identifier)).map((e): Result =>
        ({ key: `vault:${e.backend}:${e.id}`, title: e.label, icon: 'lock', subtitle: '保管庫', snippet: e.host, target: { id: e.id } })),
      ...(sources.data ?? []).filter(s => s.external && matchesQuery(query, s.displayName, s.name)).map((s): Result =>
        ({ key: `source:${s.name}`, title: s.displayName, icon: 'lock', subtitle: 'パスワード管理', target: 'Managers' })),
      ...set.filter(k => matchesQuery(query, k.name, keyUse(k), k.description)).map((k): Result =>
        ({ key: `env:${k.name}`, title: k.name, icon: 'key-round', subtitle: 'API キー', snippet: keyUse(k), target: 'ApiKeys' })),
    ],
  };
}
