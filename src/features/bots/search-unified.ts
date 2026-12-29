// Pure unified-search aggregation for the Ask inline results and BotSearchScreen:
// categories (すべて / エージェント / 連携 / 設定 / アーカイブ), section order, inline clipping and
// 「ほかN件」 counting. No React Native imports so bun tests can drive it.
import type { IconName } from '../../components/AppIcon';
import type { TabRoute } from '../../navigation/tabs';
import type { ProfileRow } from '../../hermes/transport/client';
import type { BotMeta } from '../../hermes/bots/bot-meta';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import { matchesQuery } from '../../hermes/connectors/connectors-format';
import { sessionTitle } from '../chat/logic/history';
import { chatHitTitle, type ChatHit } from './search-logic';

export type SearchCategory = 'all' | 'agents' | 'connectors' | 'settings' | 'archive';
export const SEARCH_CATEGORIES: readonly { value: SearchCategory; label: string }[] = [
  { value: 'all', label: 'すべて' },
  { value: 'agents', label: 'エージェント' },
  { value: 'connectors', label: '連携' },
  { value: 'settings', label: '設定' },
  { value: 'archive', label: 'アーカイブ' },
];

export type UnifiedRoute =
  | 'Vault' | 'Managers' | 'ApiKeys' | 'Providers' | 'ModelPicker' | 'ModelManage' | 'Server' | 'Push' | 'About'
  | 'Connectors' | 'RateLimits' | 'LockSettings' | 'Routines';

export type SearchTarget =
  | { kind: 'agent'; profile: string }
  | { kind: 'group'; groupId: string }
  | { kind: 'chat'; profile: string; sessionId?: string }
  | { kind: 'app'; slug: string }
  | { kind: 'mcp'; name: string }
  | { kind: 'tab'; tab: TabRoute }
  | { kind: 'inbox' }
  | { kind: 'route'; route: UnifiedRoute };

export type UnifiedKind = 'agent' | 'group' | 'conversation' | 'connector' | 'setting';

export interface UnifiedItem {
  key: string;
  kind: UnifiedKind;
  title: string;
  subtitle?: string;
  snippet?: string;
  /** Additional searchable words (aliases, hidden profile name, keywords) never shown in the row. */
  searchText?: string;
  icon?: IconName;
  logoSlug?: string;
  bot?: { row: ProfileRow; meta: BotMeta; name: string };
  room?: Room;
  archived?: boolean;
  lastActive?: number;
  target: SearchTarget;
}

export interface UnifiedSource {
  agents: readonly UnifiedItem[];
  conversations: readonly UnifiedItem[];
  archive: readonly UnifiedItem[];
  connectors: readonly UnifiedItem[];
  settings: readonly UnifiedItem[];
}

export interface UnifiedResults {
  agents: UnifiedItem[];
  conversations: UnifiedItem[];
  archive: UnifiedItem[];
  connectors: UnifiedItem[];
  settings: UnifiedItem[];
}

export const EMPTY_RESULTS: UnifiedResults = { agents: [], conversations: [], archive: [], connectors: [], settings: [] };

export function totalCount(results: UnifiedResults): number {
  return results.agents.length + results.conversations.length + results.archive.length
    + results.connectors.length + results.settings.length;
}

/** Filter each locally matched bucket by `query`; conversations/archive are already FTS-matched by the server. */
export function buildUnifiedResults(query: string, source: UnifiedSource): UnifiedResults {
  const q = query.trim();
  if (!q) return { ...EMPTY_RESULTS };
  return {
    agents: source.agents.filter((item) => matchesQuery(q, item.title, item.subtitle, item.searchText)),
    conversations: [...source.conversations],
    archive: [...source.archive],
    connectors: source.connectors.filter((item) => matchesQuery(q, item.title, item.subtitle, item.snippet, item.searchText)),
    settings: source.settings.filter((item) => matchesQuery(q, item.title, item.searchText)),
  };
}

export interface SearchSection { key: 'agents' | 'conversations' | 'connectors' | 'settings' | 'archive'; title: string; items: UnifiedItem[]; }

/** Sections shown for one category, in the mock's order: agents, conversations, connectors, settings, archive. */
export function sectionsFor(results: UnifiedResults, category: SearchCategory): SearchSection[] {
  const out: SearchSection[] = [];
  const add = (key: SearchSection['key'], title: string, items: UnifiedItem[]) => {
    if (items.length) out.push({ key, title, items });
  };
  if (category === 'all' || category === 'agents') {
    add('agents', 'エージェントとグループ', results.agents);
    add('conversations', '会話', results.conversations);
  }
  if (category === 'all' || category === 'connectors') add('connectors', '連携', results.connectors);
  if (category === 'all' || category === 'settings') add('settings', '設定と機能', results.settings);
  if (category === 'all' || category === 'archive') add('archive', 'アーカイブ', results.archive);
  return out;
}

export interface InlineResults {
  conversations: UnifiedItem[];
  links: UnifiedItem[];
  shown: number;
  total: number;
  remaining: number;
}

/** Ask panel: at most two conversations; one link when there are two conversations, else two. */
export function inlineResults(results: UnifiedResults, limits: { conversations?: number; links?: number } = {}): InlineResults {
  const maxTalk = limits.conversations ?? 2;
  const conversations = results.conversations.slice(0, Math.max(0, maxTalk));
  const maxLinks = limits.links ?? (conversations.length > 1 ? 1 : 2);
  const links = [...results.connectors, ...results.settings].slice(0, Math.max(0, maxLinks));
  const total = totalCount(results);
  const shown = conversations.length + links.length;
  return { conversations, links, shown, total, remaining: Math.max(0, total - shown) };
}

/** One conversation search hit as a unified row. Title falls back to the preview like the chat list. */
export function conversationItem(hit: ChatHit): UnifiedItem {
  const title = sessionTitle({ title: chatHitTitle(hit), preview: hit.row.preview });
  return {
    key: `chat:${hit.key}`,
    kind: 'conversation',
    title,
    subtitle: hit.agent.name,
    snippet: hit.row.preview,
    bot: { row: hit.agent.row, meta: hit.agent.meta, name: hit.agent.name },
    archived: hit.archived,
    lastActive: hit.row.lastActive,
    searchText: [hit.agent.name, title, hit.row.preview].join(' '),
    target: {
      kind: 'chat',
      profile: hit.agent.row.name,
      ...(hit.kind === 'side' && hit.sessionId ? { sessionId: hit.sessionId } : {}),
    },
  };
}

function setting(
  key: string, title: string, aliases: string, target: SearchTarget, icon: IconName,
): UnifiedItem {
  return { key: `setting:${key}`, kind: 'setting', title, subtitle: '設定と機能', searchText: `${title} ${aliases}`, icon, target };
}

/** Mock PLACES / existing settings screens. `push` mirrors the root route's availability. */
export function settingsShortcuts({ push = true }: { push?: boolean } = {}): UnifiedItem[] {
  return [
    setting('inbox', '受信トレイ', '通知 承認 対応待ち 届いた 新着 inbox', { kind: 'inbox' }, 'inbox'),
    setting('routines', 'すべてのルーティン', '定期実行 予定 毎朝 ルーティン routines', { kind: 'route', route: 'Routines' }, 'calendar'),
    setting('limits', '利用枠', 'レート制限 使用状況 残り usage rate limits', { kind: 'route', route: 'RateLimits' }, 'gauge'),
    setting('connect', '連携', 'コネクタ アプリ MCP connectors connect', { kind: 'route', route: 'Connectors' }, 'plug'),
    setting('vault', '保管庫', 'パスワード ログイン カード 住所 vault', { kind: 'route', route: 'Vault' }, 'lock'),
    setting('managers', '外部パスワード管理', '1Password Bitwarden managers', { kind: 'route', route: 'Managers' }, 'key-round'),
    setting('keys', 'API キー', '環境変数 keys env api', { kind: 'route', route: 'ApiKeys' }, 'terminal'),
    setting('model', '既定のモデル', 'モデル変更 default model', { kind: 'route', route: 'ModelPicker' }, 'brain'),
    setting('models', '表示するモデル', 'モデル管理 モデルの表示 非表示 models model manage', { kind: 'route', route: 'ModelManage' }, 'eye'),
    setting('providers', 'AI プロバイダー', 'モデル サインイン providers', { kind: 'route', route: 'Providers' }, 'server'),
    ...(push ? [setting('push', 'プッシュ通知', '通知 お知らせ push', { kind: 'route', route: 'Push' }, 'bell-ring')] : []),
    setting('lock', 'ロックと本人確認', 'アプリロック 指紋 顔認証 lock', { kind: 'route', route: 'LockSettings' }, 'shield'),
    setting('setup', '管理', '設定 テーマ 夜 ダーク 表示 一覧 settings setup', { kind: 'tab', tab: 'Hub' }, 'layout-grid-circles'),
    setting('server', '接続先', 'サーバー サインアウト server', { kind: 'route', route: 'Server' }, 'server'),
    setting('about', 'このアプリについて', 'バージョン ライセンス プライバシー about', { kind: 'route', route: 'About' }, 'info'),
  ];
}
