// What the Connectors screens say about apps and MCP servers: Japanese labels, status badges, catalog filters and the
// join of connectors.list / catalog / accounts. Pure TS (bun poc/test-connectors-mcp.ts).
import type {
  ConnectorAccountRow, ConnectorAccountStatus, ConnectorCatalogRow, ConnectorPolicyEffectiveAllow, ConnectorPolicyGetResult,
  ConnectorRow, ConnectorToolFacet, ConnectorToolRow, McpCatalogEntry, McpServerRuntimeRow, McpServerSummary,
} from '../vendor/gateway-contract.generated';
import type { VaultSourceRow } from '../vault/vault-api';

/** StatusDot's tones (src/components/StatusDot.tsx). */
export type Tone = 'ok' | 'busy' | 'idle' | 'attention' | 'error';

export interface Badge {
  tone: Tone;
  label: string;
  /** Needs the person (shown in the header's 要対応 count). */
  attention: boolean;
}

// ---------------------------------------------------------------- search
const fold = (s: string) => s.normalize('NFKC').toLowerCase();
/** True when the query is empty or any of the texts contains it (width / case insensitive). */
export function matchesQuery(q: string, ...texts: (string | null | undefined)[]): boolean {
  const needle = fold(q.trim());
  return !needle || texts.some((t) => !!t && fold(t).includes(needle));
}

/** The single manager row surfaces a locked source before one that needs no action. */
export function managerSummary(sources: readonly VaultSourceRow[]) {
  const configured = sources.filter(s => s.external && s.state !== 'missing' && s.state !== 'off');
  const locked = configured.filter(s => s.state === 'locked');
  return { source: locked.at(0) ?? configured.at(0), lockedCount: locked.length };
}

// ---------------------------------------------------------------- catalog categories
const CATEGORY_JA: Record<string, string> = {
  Communication: 'コミュニケーション',
  'Files and docs': 'ファイルと文書',
  'Work management': '仕事の管理',
  'Sales and support': '営業とサポート',
  'Data and monitoring': 'データと監視',
  'Design and media': 'デザインとメディア',
  Developer: '開発',
  Commerce: 'コマース',
};
export const ALL_CATEGORIES = 'all';
export const categoryLabel = (category: string) => CATEGORY_JA[category] ?? category;

/** The chips: すべて, then the catalog's categories (most apps first, ties by name). */
export function catalogCategories(rows: readonly ConnectorCatalogRow[]): { value: string; label: string }[] {
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.category, (count.get(r.category) ?? 0) + 1);
  const cats = [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)! || a.localeCompare(b));
  return [{ value: ALL_CATEGORIES, label: 'すべて' }, ...cats.map((c) => ({ value: c, label: categoryLabel(c) }))];
}

export function filterCatalog<R extends Pick<ConnectorCatalogRow, 'slug' | 'name' | 'description' | 'category'>>(
  rows: readonly R[], q: string, category = ALL_CATEGORIES,
): R[] {
  return rows.filter(
    (r) => (category === ALL_CATEGORIES || r.category === category) &&
      matchesQuery(q, r.name, r.slug, r.description, categoryLabel(r.category)),
  );
}

// ---------------------------------------------------------------- hosted apps
export type AppPhase = 'available' | 'connected' | 'pending' | 'expired' | 'failed' | 'off';

/** desktop derive.ts hostedWay: a row's phase; `connected: false` = not linked yet. */
export function appPhase(row: Pick<ConnectorRow, 'connected' | 'enabled' | 'connection_status'> | null | undefined): AppPhase {
  if (!row) return 'available';
  if (!row.enabled) return 'off';
  if (!row.connected) return 'available';
  switch (row.connection_status ?? 'active') {
    case 'active': return 'connected';
    case 'pending': return 'pending';
    case 'failed': return 'failed';
    default: return 'expired'; // expired / revoked / inactive
  }
}

const APP_BADGES: Record<AppPhase, Badge> = {
  available: { tone: 'idle', label: '未接続', attention: false },
  connected: { tone: 'ok', label: '接続済み', attention: false },
  pending: { tone: 'busy', label: 'ブラウザでの許可を待っています', attention: false },
  expired: { tone: 'attention', label: 'アクセスの期限切れ', attention: true },
  failed: { tone: 'error', label: '接続できませんでした', attention: true },
  off: { tone: 'idle', label: 'オフ', attention: false },
};
export function appBadge(phase: AppPhase, accounts = 0): Badge {
  const b = APP_BADGES[phase];
  return phase === 'connected' && accounts > 1 ? { ...b, label: `接続済み · ${accounts} アカウント` } : b;
}
/** The row's action pill, if any. */
export function appAction(phase: AppPhase): { kind: 'connect' | 'reconnect'; label: string } | null {
  if (phase === 'available') return { kind: 'connect', label: 'つなぐ' };
  if (phase === 'expired' || phase === 'failed') return { kind: 'reconnect', label: '再接続' };
  return null;
}

export interface AppItem {
  slug: string;
  name: string;
  description: string;
  category: string;
  logoUrl: string | null;
  phase: AppPhase;
  accounts: ConnectorAccountRow[];
}

/** One item per catalog app (+ listed apps the catalog lacks), with its phase and accounts. */
export function joinApps(
  catalog: readonly ConnectorCatalogRow[], list: readonly ConnectorRow[], accounts: readonly ConnectorAccountRow[],
): AppItem[] {
  const rows = new Map(list.map((r) => [r.connector, r]));
  const bySlug = new Map<string, ConnectorAccountRow[]>();
  for (const a of liveAccounts(accounts)) bySlug.set(a.connector, [...(bySlug.get(a.connector) ?? []), a]);
  const known = new Set(catalog.map((c) => c.slug));
  const extra = list.filter((r) => !known.has(r.connector))
    .map((r): ConnectorCatalogRow => ({ slug: r.connector, name: r.connector, description: '', category: '' }));
  return [...catalog, ...extra].map((c) => ({
    slug: c.slug, name: c.name, description: c.description, category: c.category, logoUrl: c.logo_url ?? null,
    phase: appPhase(rows.get(c.slug)), accounts: bySlug.get(c.slug) ?? [],
  }));
}
/** The tab's catalog sections: apps not linked yet by category (catalogCategories' order), `perSection` each. Apps
 * without a category stay in the full catalog. */
export function catalogSections(items: readonly AppItem[], perSection = 4): { category: string; label: string; items: AppItem[]; total: number }[] {
  const open = items.filter((i) => i.phase === 'available' && i.category);
  return catalogCategories(open).slice(1).map(({ value, label }) => {
    const all = open.filter((i) => i.category === value);
    return { category: value, label, items: all.slice(0, perSection), total: all.length };
  });
}
/** A row of at most `max` tiles: all of them, or the first `max - 1` and a +N for the rest. */
export function tileStrip<T>(items: readonly T[], max = 6): { shown: T[]; more: number } {
  if (items.length <= max) return { shown: [...items], more: 0 };
  const keep = Math.max(0, max - 1);
  return { shown: items.slice(0, keep), more: items.length - keep };
}

/** Accounts in use: `disabled` rows are the history a reconnect replaced. */
export const liveAccounts = <A extends Pick<ConnectorAccountRow, 'disabled'>>(accounts: readonly A[]) => accounts.filter((a) => !a.disabled);
/** The apps the Connectors tab lists: linked ones (any phase but available / off-and-unlinked). */
export const linkedApps = (items: readonly AppItem[]) => items.filter((i) => i.phase !== 'available' && (i.phase !== 'off' || i.accounts.length > 0));

const ACCOUNT_STATUS: Record<ConnectorAccountStatus, string> = {
  active: '接続済み', pending: '許可を待っています', failed: '接続できませんでした',
  expired: '期限切れ', revoked: '取り消されました', inactive: '使われていません',
};
export const accountStatusLabel = (s: ConnectorAccountStatus) => ACCOUNT_STATUS[s] ?? s;
/** The gateway's account alias format (`ConnectorAlias`): lower-case ASCII, digits and `-`, up to 32. */
const ALIAS = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const ALIAS_HINT = '半角の英小文字・数字・ハイフンで、32 文字まで（例: work）';
/** Why `alias` cannot name an account among `accounts` (`self` = the one being renamed), or null. */
export function aliasProblem(alias: string, accounts: readonly Pick<ConnectorAccountRow, 'alias' | 'connection_id'>[], self?: string): string | null {
  if (!ALIAS.test(alias)) return ALIAS_HINT;
  return accounts.some((a) => a.alias === alias && a.connection_id !== self) ? 'その呼び名はほかのアカウントで使われています' : null;
}
/** The name shown for an account: its alias, else the provider's label. */
export const accountName = (a: Pick<ConnectorAccountRow, 'alias' | 'label'>) => a.alias?.trim() || a.label;

// ---------------------------------------------------------------- tools & policy
const FACETS: Record<ConnectorToolFacet, string> = { read: '読む', write: '書く', destructive: '取り消せない操作', unclassified: 'その他' };
export const facetLabel = (f: ConnectorToolFacet) => FACETS[f] ?? f;
export const riskyFacet = (f: ConnectorToolFacet) => f === 'destructive';

const MODES: Record<ConnectorPolicyEffectiveAllow['mode'] | 'unrestricted' | 'deny-all' | 'deny', string> = {
  unrestricted: '制限なし', 'deny-all': 'すべて禁止', allow: '許可したものだけ', deny: '一部を禁止',
};
export const policyModeLabel = (mode: string) => MODES[mode as keyof typeof MODES] ?? mode;

/** True when a layer above the member's (org / role) turns the whole app off; the member cannot switch it back. */
export function orgLocked(policy: ConnectorPolicyGetResult | null | undefined, slug: string): boolean {
  return !!policy?.layers.some(({ kind, body }) => kind !== 'member' &&
    (body.mode === 'deny-all' || (body.mode === 'allow' && !body.connectors.includes(slug)) ||
      (body.mode === 'deny' && body.disabled_connectors.includes(slug))));
}
/** Tools an org / role layer turns off (by name or by hint tags), which the member's switches cannot turn on (desktop join.ts). */
export function lockedTools(policy: ConnectorPolicyGetResult | null | undefined, slug: string, tools: readonly Pick<ConnectorToolRow, 'slug' | 'hints'>[]): Set<string> {
  const locked = new Set<string>();
  for (const { kind, body } of policy?.layers ?? []) {
    if (kind === 'member' || (body.mode !== 'allow' && body.mode !== 'deny')) continue;
    for (const t of body.tools[slug] ?? []) locked.add(t);
    const off = body.tags?.disable ?? [];
    const on = body.tags?.enable ?? [];
    for (const t of tools) {
      if (off.some((tag) => t.hints.includes(tag)) || (on.length > 0 && !on.some((tag) => t.hints.includes(tag)))) locked.add(t.slug);
    }
  }
  return locked;
}

/** "3 / 5 許可" for a tool list and its disabled slugs. */
export function toolCountLabel(total: number, disabled: number): string {
  return `${Math.max(0, total - disabled)} / ${total} 許可`;
}

// ---------------------------------------------------------------- MCP servers
/** mcp.catalog's `transport` is a Python repr: `TransportSpec(type='http', command=None, args=[], url='…', …)`. */
export function parseTransport(raw: string): { type: string; url: string | null; command: string | null } {
  const field = (k: string) => raw.match(new RegExp(`${k}='([^']*)'`))?.[1] ?? null;
  return { type: field('type') ?? raw, url: field('url'), command: field('command') };
}

export type McpPhase = 'connected' | 'auth' | 'failed' | 'connecting' | 'off' | 'idle';

export function mcpPhase(server: Pick<McpServerSummary, 'enabled' | 'auth' | 'oauth_tokens_present'> | null | undefined, runtime?: McpServerRuntimeRow | null): McpPhase {
  if (server && !server.enabled) return 'off';
  if (runtime?.disabled || runtime?.status === 'disabled') return 'off';
  if (runtime?.needs_auth || (server?.auth === 'oauth' && server.oauth_tokens_present === false)) return 'auth';
  switch (runtime?.status) {
    case 'connected': return 'connected';
    case 'failed': return 'failed';
    case 'connecting': return 'connecting';
    default: return 'idle'; // lazy / configured / not in the runtime yet
  }
}

export function mcpBadge(phase: McpPhase, tools = 0): Badge {
  switch (phase) {
    case 'connected': return { tone: 'ok', label: tools ? `接続済み · ツール ${tools}` : '接続済み', attention: false };
    case 'auth': return { tone: 'attention', label: '認証が必要', attention: true };
    case 'failed': return { tone: 'error', label: '接続できません', attention: true };
    case 'connecting': return { tone: 'busy', label: '接続しています…', attention: false };
    case 'off': return { tone: 'idle', label: '停止中', attention: false };
    default: return { tone: 'idle', label: '使うときに接続します', attention: false };
  }
}

export const mcpTransportLabel = (s: Pick<McpServerSummary, 'command'>) => (s.command ? 'コマンド（stdio）' : 'URL（HTTP）');
export function mcpAuthLabel(s: Pick<McpServerSummary, 'auth' | 'oauth_tokens_present' | 'env'>): string {
  if (s.auth === 'oauth') return s.oauth_tokens_present ? 'サインイン済み' : 'サインイン（OAuth）';
  if (s.auth === 'header') return 'API キー';
  return s.env.length ? `環境変数 ${s.env.length}` : 'なし';
}
/** Catalog entries that match the query (name / description). */
export const filterMcpCatalog = (rows: readonly McpCatalogEntry[], q: string) => rows.filter((r) => matchesQuery(q, r.name, r.description));

/** A server name the gateway's config can take: letters, digits, `-` / `_`, starting with a letter or digit. */
export const validServerName = (name: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name.trim());
export const validServerUrl = (url: string) => /^https?:\/\/[^\s/]+\S*$/.test(url.trim());
