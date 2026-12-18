import type { IconName } from '../../components/AppIcon';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import type { ProfileRow } from '../../hermes/transport/client';
import type { FeatureId } from '../../navigation/hub-layout';
import { dayLabel, sessionTitle, snippetParts } from '../chat/logic/history';
import { chatHitTitle, type ChatHit } from '../bots/search-logic';

export const FILTERS = { all: 'すべて', agents: 'Agents', connectors: 'Connectors' } as const;
export type Category = keyof typeof FILTERS;
type Source = Exclude<Category, 'all'>;
type Shortcut = FeatureId | 'Server' | 'ApiKeys' | 'Inbox' | 'Routines' | 'Vault' | 'Managers' | 'Providers' | 'ModelManage';
export interface Result {
  key: string;
  title: string;
  icon?: IconName;
  bot?: ProfileRow;
  logoUrl?: string | null;
  titleParts?: ReturnType<typeof snippetParts>;
  subtitle?: string;
  snippet?: string;
  target: Shortcut | { profile: string; sessionId?: string; searchQuery?: string } | { groupId: string } | { slug: string } | { name: string } | { id: string };
}
export interface Results { data: Result[]; loading?: boolean; warning?: string }

export function chatResult(hit: ChatHit, query: string): Result {
  const row = hit.row;
  const hitTitle = chatHitTitle(hit);
  const named = !!hitTitle;
  const titleParts = named ? [] : snippetParts(row.preview, query, 6);
  const title = sessionTitle({ title: hitTitle, preview: titleParts.map(p => p.text).join('') });
  const subtitle = [hit.agent.name, hit.archived ? 'アーカイブ' : '', row.pinned ? 'ピン留め' : '', dayLabel(row.lastActive)]
    .filter(Boolean).join('・');
  return {
    key: `chat:${hit.key}`, title, titleParts: titleParts.length ? titleParts : undefined,
    snippet: named ? row.preview : undefined, subtitle, bot: hit.agent.row,
    target: {
      profile: hit.agent.row.name,
      ...(hit.kind === 'side' && hit.sessionId ? { sessionId: hit.sessionId } : {}),
      ...(query.trim() ? { searchQuery: query.trim() } : {}),
    },
  };
}

export function shouldLoadConnectors(active: boolean, query: string, category: Category) {
  return active && !!query.trim() && (category === 'all' || category === 'connectors');
}

const shortcuts: [Shortcut, string, IconName, string, Source?][] = [
  ['agents', 'Agents', 'face', 'agents エージェント ボット bot チャット chat 会話 グループ groups', 'agents'],
  ['connectors', 'Connectors', 'plug', 'connectors コネクタ アプリ apps MCP', 'connectors'],
  ['kanban', 'Kanban', 'clipboard-list', 'kanban カンバン 看板 ボード board タスク tasks task 進捗 progress todo チケット'],
  ['usage', 'Usage', 'activity', 'usage 使用量 使用状況 レート制限 利用枠 利用状況 rate limits rate limit コスト cost 料金 トークン tokens token analytics セッション数 sessions api calls'],
  ['settings', 'Settings', 'settings', '設定 settings'],
  ['Server', 'サーバー', 'server', 'server 接続先'],
  ['ApiKeys', 'API キー', 'key-round', 'APIキー api keys apikey 環境変数 env', 'connectors'],
  ['Inbox', '受信トレイ', 'mail', 'inbox 通知', 'agents'],
  ['Routines', 'ルーティン', 'calendar', 'routines 定期実行', 'agents'],
  ['Vault', '保管庫', 'lock', 'vault パスワード ログイン passwords', 'connectors'],
  ['Managers', '外部パスワード管理', 'lock', 'password managers', 'connectors'],
  ['Providers', 'AI プロバイダー', 'plug', 'AIプロバイダー AI providers'],
  ['ModelManage', 'モデル管理', 'settings', 'manage models model management'],
];

export function searchSections(category: Category, query: string, results: Record<Source, Results>) {
  const sections: (Results & { title: string })[] = [];
  const warnings = new Set<string>();
  if (!query.trim()) return { status: 'idle', sections, warning: '' } as const;
  for (const source of ['agents', 'connectors'] as const) {
    if (category !== 'all' && category !== source) continue;
    const group = results[source];
    if (group.warning) warnings.add(group.warning);
    if (!group.data.length && !group.loading) continue;
    sections.push({ ...group, title: source === 'agents' ? 'Agents とグループ' : FILTERS[source],
      data: category === 'all' ? group.data.slice(0, 5) : group.data });
  }
  const data = shortcuts.filter(([, title, , aliases, source]) => (category === 'all' || category === source) && matchesQuery(query, title, aliases))
    .map(([target, title, icon]) => ({ key: `shortcut:${target}`, target, title, icon }));
  if (data.length) sections.push({ title: '機能と設定', data: category === 'all' ? data.slice(0, 5) : data });
  const status = sections.some(s => s.data.length) ? 'results' : sections.length ? 'loading' : 'empty';
  return { status, sections: status === 'results' ? sections : [], warning: [...warnings].join('\n') } as const;
}

/** Invalidate queued work as well as responses, even when the text goes A → B → A. */
export function searchGeneration() {
  let generation = 0;
  return {
    start() { const id = ++generation; return () => id === generation; },
    cancel() { generation++; },
  };
}
