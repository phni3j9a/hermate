import type { IconName } from '../../components/AppIcon';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import type { ProfileRow } from '../../hermes/transport/client';
import type { TabRoute } from '../../navigation/tabs';
import { dayLabel, sessionTitle, snippetParts } from '../chat/logic/history';
import { chatHitTitle, type ChatHit } from '../bots/search-logic';

export const FILTERS = { all: 'すべて', agents: 'エージェント', connectors: '連携' } as const;
export type Category = keyof typeof FILTERS;
type Source = Exclude<Category, 'all'>;
type Shortcut = TabRoute | 'inbox' | 'Connectors' | 'RateLimits' | 'Server' | 'ApiKeys' | 'Vault' | 'Managers' | 'Providers'
  | 'ModelPicker' | 'ModelManage' | 'LockSettings' | 'About';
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
  ['HomeTab', 'チーム', 'face', 'agents エージェント ボット bot チャット chat 会話 グループ groups チーム team', 'agents'],
  ['TodayTab', '今日', 'calendar', 'today 今日 ルーティン routines 定期実行', 'agents'],
  ['BoardTab', 'タスク', 'clipboard-list', 'kanban カンバン タスク ボード board task'],
  ['inbox', '受信トレイ', 'inbox', 'inbox 受信トレイ 通知 承認 対応待ち', 'agents'],
  ['Connectors', '連携', 'plug', 'connectors コネクタ アプリ apps MCP 連携', 'connectors'],
  ['RateLimits', '利用枠', 'gauge', '使用状況 レート制限 rate limits usage 利用枠'],
  ['Hub', '管理', 'layout-grid-circles', '設定 テーマ ダーク 表示 settings setup'],
  ['Server', '接続先', 'server', 'server サーバー サインアウト'],
  ['ApiKeys', 'API キー', 'terminal', 'APIキー api keys apikey 環境変数 env', 'connectors'],
  ['Vault', '保管庫', 'lock', 'vault パスワード ログイン passwords', 'connectors'],
  ['Managers', '外部パスワード管理', 'key-round', 'password managers', 'connectors'],
  ['Providers', 'AI プロバイダー', 'server', 'AIプロバイダー AI providers'],
  ['ModelPicker', '既定のモデル', 'brain', 'default model モデル変更'],
  ['ModelManage', '表示するモデル', 'eye', 'モデル管理 manage models model management'],
  ['LockSettings', 'ロックと本人確認', 'shield', 'アプリロック 指紋 lock'],
  ['About', 'このアプリについて', 'info', 'バージョン ライセンス プライバシー about'],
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
    sections.push({ ...group, title: source === 'agents' ? 'エージェントとグループ' : FILTERS[source],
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
