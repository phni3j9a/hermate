import type { IconName } from '../../components/AppIcon';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import type { FeatureId } from '../../navigation/hub-layout';

export const FILTERS = { all: 'すべて', chat: 'チャット', bots: 'ボット', connectors: 'コネクタ' } as const;
export type Category = keyof typeof FILTERS;
type Source = Exclude<Category, 'all'>;
type Shortcut = FeatureId | 'Server' | 'ApiKeys' | 'Archive' | 'Inbox' | 'Routines' | 'Vault' | 'Managers' | 'Providers' | 'ModelManage';
export interface Result {
  key: string;
  title: string;
  icon: IconName;
  subtitle?: string;
  snippet?: string;
  target: Shortcut | { storedSessionId: string } | { profile: string } | { groupId: string } | { slug: string } | { name: string } | { id: string };
}
export interface Results { data: Result[]; loading?: boolean; warning?: string }

export function shouldLoadConnectors(active: boolean, query: string, category: Category) {
  return active && !!query.trim() && (category === 'all' || category === 'connectors');
}

const shortcuts: [Shortcut, string, IconName, string, Source?][] = [
  ['chat', 'チャット', 'message-circle', 'chat 会話', 'chat'],
  ['bots', 'ボット', 'face', 'bots グループ groups', 'bots'],
  ['connectors', 'コネクタ', 'plug', 'connectors アプリ apps MCP', 'connectors'],
  ['rateLimits', 'レート制限', 'activity', '使用状況 rate limits usage'],
  ['settings', '設定', 'settings', 'settings'],
  ['Server', 'サーバー', 'server', 'server 接続先'],
  ['ApiKeys', 'API キー', 'key-round', 'APIキー api keys apikey 環境変数 env', 'connectors'],
  ['Archive', 'アーカイブ', 'archive', 'archive', 'chat'],
  ['Inbox', '受信トレイ', 'mail', 'inbox 通知', 'bots'],
  ['Routines', 'ルーティン', 'calendar', 'routines 定期実行', 'bots'],
  ['Vault', '保管庫', 'lock', 'vault パスワード ログイン passwords', 'connectors'],
  ['Managers', '外部パスワード管理', 'lock', 'password managers', 'connectors'],
  ['Providers', 'AI プロバイダー', 'plug', 'AIプロバイダー AI providers'],
  ['ModelManage', 'モデル管理', 'settings', 'manage models model management'],
];

export function searchSections(category: Category, query: string, results: Record<Source, Results>) {
  if (!query.trim()) return [];
  const sections: (Results & { title: string })[] = [];
  for (const source of ['chat', 'bots', 'connectors'] as const) {
    if (category !== 'all' && category !== source) continue;
    const group = results[source];
    sections.push({ ...group, title: source === 'bots' ? 'ボットとグループ' : FILTERS[source],
      data: category === 'all' ? group.data.slice(0, 5) : group.data });
  }
  const data = shortcuts.filter(([, title, , aliases, source]) => (category === 'all' || category === source) && matchesQuery(query, title, aliases))
    .map(([target, title, icon]) => ({ key: `shortcut:${target}`, target, title, icon }));
  if (data.length) sections.push({ title: '機能と設定', data: category === 'all' ? data.slice(0, 5) : data });
  return sections;
}

/** Invalidate queued work as well as responses, even when the text goes A → B → A. */
export function searchGeneration() {
  let generation = 0;
  return {
    start() { const id = ++generation; return () => id === generation; },
    cancel() { generation++; },
  };
}

/** Share the slots across successive queries: already-sent requests still count. */
export function limitedSearch(limit: number) {
  const waiting: (() => void)[] = [];
  let free = limit;
  return async function run<T, R>(items: T[], task: (item: T) => Promise<R>, current: () => boolean) {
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
