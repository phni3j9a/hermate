import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import { botTag, displayName, readBotMeta } from '../../hermes/bots/bot-meta';
import { canonicalIds } from '../../hermes/bots/roster';
import { filterCatalog, matchesQuery } from '../../hermes/connectors/connectors-format';
import { apiKeyGroups, keyUse } from '../../hermes/vault/providers-api';
import { currentAccount } from '../../storage/account-data';
import { searchBotMessages } from '../bots/search-messages';
import { searchSessions } from '../chat/logic/api';
import { sessionTitle } from '../chat/logic/history';
import { useApps, useMcpServers } from '../connectors/use-connectors';
import { useGroups } from '../groups/group-parts';
import { useEnvKeys, useVault, useVaultSources } from '../vault/use-vault';
import { limitedSearch, searchGeneration, shouldLoadConnectors, type Category, type Result, type Results } from './search-logic';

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

const searchMessages = limitedSearch(3);
const offline = 'サーバーにつながっていません';

export function useHubSearch(active: boolean, query: string, category: Category) {
  const client = useHermesClient(), auth = useAuthState();
  const connected = auth.state === 'connected';
  const groups = useGroups(), profiles = useProfiles();
  const enabled = active && connected && !!query;
  const includeBots = enabled && (category === 'all' || category === 'bots');
  const sessions = useSearchTask(enabled && (category === 'all' || category === 'chat'), useCallback(async () => ({
    data: await searchSessions(client, query),
  }), [client, query]));
  const chat: Results = {
    data: sessions.data.map(row => ({ key: row.id, title: sessionTitle(row).replace(/>>>|<<</g, ''), icon: 'message-circle',
      snippet: row.preview, target: { storedSessionId: row.id } })),
    loading: sessions.loading,
    warning: !connected ? offline : sessions.failed ? 'チャットを検索できませんでした' : undefined,
  };

  const rooms = useSearchTask(includeBots, useCallback(async () => ({ data: await groups.list() }), [groups]), 0);
  const people = useMemo(() => profiles.map(row => {
    const meta = readBotMeta(row);
    return { row, name: displayName(row, meta), tag: botTag(row, meta), searchable: !meta.hidden && canonicalIds(row).length > 0 };
  }), [profiles]);
  const messages = useSearchTask(includeBots, useCallback(async (current: () => boolean) => {
    const settled = await searchMessages(people.filter(p => p.searchable), ({ row }) => searchBotMessages(client, row, query), current);
    return {
      data: settled.flatMap(s => s.status === 'fulfilled' && s.value ? s.value : []).sort((a, b) => b.at - a.at),
      failed: settled.some(s => s.status === 'rejected'),
    };
  }, [client, people, query]));
  const bots: Results = {
    data: !query || category === 'chat' || category === 'connectors' ? [] : [
      ...people.filter(p => matchesQuery(query, p.name, p.tag, p.row.name)).map(({ row, name, tag }): Result =>
        ({ key: `bot:${row.name}`, icon: 'face', title: name, subtitle: tag, target: { profile: row.name } })),
      ...rooms.data.filter(r => matchesQuery(query, r.name, ...r.members.flatMap(m => [m.display_name, m.profile])))
        .map((r): Result => ({ key: `group:${r.room_id}`, icon: 'bot', title: r.name, subtitle: 'グループ',
          snippet: r.members.map(m => m.display_name || m.profile).join('、'), target: { groupId: r.room_id } })),
      ...messages.data.map(({ row, key, snippet }): Result => ({ key: `message:${key}`, icon: 'message-circle', title: displayName(row),
        snippet, target: { profile: row.name } })),
    ],
    loading: rooms.loading || messages.loading,
    warning: !connected ? offline : rooms.failed || messages.failed ? 'グループや本文の一部を検索できませんでした' : undefined,
  };
  return { chat, bots, includeConnectors: shouldLoadConnectors(active, query, category) };
}

// Mounted only behind shouldLoadConnectors: useApps loads on focus and marks linked apps as seen.
export function useConnectorResults(query: string): Results {
  const apps = useApps(), mcp = useMcpServers(), vault = useVault(), sources = useVaultSources(), keys = useEnvKeys();
  const remotes = [apps, mcp, vault, sources, keys];
  // ApiKeys lists only keys that are set, so unset suggestions would open an empty screen.
  const { set } = apiKeyGroups(keys.data ?? []);
  return {
    loading: remotes.some(r => r.connected && !r.data && !r.error),
    warning: !apps.connected ? offline : remotes.some(r => r.error) ? '一部のコネクタを読み込めませんでした' : undefined,
    data: [
      ...filterCatalog(apps.data?.items ?? [], query).map((app): Result => ({ key: `app:${app.slug}`, title: app.name,
        icon: 'plug', subtitle: 'アプリ', snippet: app.description, target: { slug: app.slug } })),
      ...(mcp.data?.servers ?? []).filter(s => matchesQuery(query, s.name) || query.normalize('NFKC').toLowerCase() === 'mcp').map(({ name }): Result =>
        ({ key: `mcp:${name}`, title: name, icon: 'server', subtitle: 'MCP', target: { name } })),
      ...(vault.data ?? []).filter(e => matchesQuery(query, e.label, e.host, e.identifier)).map((e): Result =>
        ({ key: `vault:${e.backend}:${e.id}`, title: e.label, icon: 'lock', subtitle: '保管庫', snippet: e.host, target: { id: e.id } })),
      ...(sources.data ?? []).filter(s => s.external && matchesQuery(query, s.displayName, s.name)).map((s): Result =>
        ({ key: `source:${s.name}`, title: s.displayName, icon: 'lock', subtitle: 'パスワード管理', target: 'Managers' })),
      ...set.filter(k => matchesQuery(query, k.name, keyUse(k), k.description)).map((k): Result =>
        ({ key: `env:${k.name}`, title: k.name, icon: 'key-round', subtitle: 'API キー', snippet: keyUse(k), target: 'ApiKeys' })),
    ],
  };
}
