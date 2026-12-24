// Pure UI logic for the Connectors screens (no React Native imports): list filters and counts, which sections to show,
// catalog search / split, account aliases (optional on first connect, required when adding another account), member
// tool-policy toggles, env names, and the safe MCP per-tool switches over tools.configure.
import {
  aliasProblem, filterCatalog, linkedApps, matchesQuery,
  type AppItem, type Badge, type McpPhase,
} from '../../hermes/connectors/connectors-format';
import type {
  ConnectorAccountRow, ConnectorAccountStatus, McpProbeTool, McpServerSummary,
} from '../../hermes/vendor/gateway-contract.generated';

export type ConnectFilter = 'all' | 'linked' | 'warn';
export const CONNECT_FILTERS: readonly { value: ConnectFilter; label: string }[] = [
  { value: 'all', label: 'すべて' },
  { value: 'linked', label: '接続済み' },
  { value: 'warn', label: '要対応' },
];

export interface ConnectorAppRow {
  item: AppItem;
  badge: Badge;
}

export interface ConnectorMcpRow {
  server: McpServerSummary;
  phase: McpPhase;
  badge: Badge;
}

/** Linked and healthy / in progress (pending apps and connecting servers are not in 要対応). */
export const isLinkedAppRow = (row: ConnectorAppRow) =>
  row.item.phase !== 'off' && row.item.phase !== 'available' && !row.badge.attention;
export const isLinkedMcpRow = (row: ConnectorMcpRow) => row.phase !== 'off' && !row.badge.attention;

/** Counts under the filter pills: linked rows (non-attention) and everything needing the person, incl. locked managers. */
export function connectorCounts(
  apps: readonly ConnectorAppRow[], mcp: readonly ConnectorMcpRow[], lockedManagers = 0,
): { linked: number; attention: number } {
  return {
    linked: apps.filter(isLinkedAppRow).length + mcp.filter(isLinkedMcpRow).length,
    attention: apps.filter((r) => r.badge.attention).length + mcp.filter((r) => r.badge.attention).length
      + Math.max(0, lockedManagers),
  };
}

/** Filter the connected apps / MCP servers by view and search text (name or slug, width / case insensitive). */
export function filterConnectorRows<TApp extends ConnectorAppRow, TMcp extends ConnectorMcpRow>(
  apps: readonly TApp[], mcp: readonly TMcp[], query: string, mode: ConnectFilter,
): { apps: TApp[]; mcp: TMcp[] } {
  const appMatch = apps.filter((r) => matchesQuery(query, r.item.name, r.item.slug));
  const mcpMatch = mcp.filter((r) => matchesQuery(query, r.server.name));
  if (mode === 'linked') {
    return { apps: appMatch.filter(isLinkedAppRow), mcp: mcpMatch.filter(isLinkedMcpRow) };
  }
  if (mode === 'warn') {
    return { apps: appMatch.filter((r) => r.badge.attention), mcp: mcpMatch.filter((r) => r.badge.attention) };
  }
  return { apps: appMatch, mcp: mcpMatch };
}

export interface PasswordVisibility {
  vault: boolean;
  manager: boolean;
  keys: boolean;
}

/** The password / login rows: all three in すべて (or matching a search), only a locked manager under 要対応. */
export function passwordVisibility(
  mode: ConnectFilter, query: string, o: { managerTitle: string; locked: boolean },
): PasswordVisibility {
  if (mode === 'linked') return { vault: false, manager: false, keys: false };
  if (mode === 'warn') {
    return {
      vault: false,
      manager: o.locked && matchesQuery(query, o.managerTitle, '外部パスワード管理', 'パスワード管理', 'ロック中'),
      keys: false,
    };
  }
  if (!query.trim()) return { vault: true, manager: true, keys: true };
  return {
    vault: matchesQuery(query, 'Hermes の保管庫', 'ログイン', 'パスワード'),
    manager: matchesQuery(query, o.managerTitle, '外部パスワード管理', 'パスワード管理'),
    keys: matchesQuery(query, 'API キー'),
  };
}

/** 追加 (catalog / MCP add) belongs to the unfiltered すべて view only. */
export const showAddSection = (mode: ConnectFilter, query: string) => mode === 'all' && !query.trim();

/** Unlinked catalog apps matching a search in the すべて view (never under 接続済み / 要対応). */
export function catalogSearchResults(items: readonly AppItem[], query: string, mode: ConnectFilter): AppItem[] {
  if (mode !== 'all' || !query.trim()) return [];
  return filterCatalog(items, query).filter((i) => i.phase === 'available');
}

/** Split a catalog view into linked rows and still-connectable apps (catalog order is kept). */
export function splitCatalog(items: readonly AppItem[], query: string, category = 'all'): {
  linked: AppItem[];
  connectable: AppItem[];
  empty: boolean;
} {
  const shown = filterCatalog(items, query, category);
  const linked = linkedApps(shown);
  const linkedSlugs = new Set(linked.map((i) => i.slug));
  return {
    linked,
    connectable: shown.filter((i) => !linkedSlugs.has(i.slug)),
    empty: shown.length === 0,
  };
}

/** An optional alias may be left blank; only a non-empty alias has to satisfy the gateway format / be unique. */
export function optionalAliasProblem(
  alias: string, accounts: readonly Pick<ConnectorAccountRow, 'alias' | 'connection_id'>[], self?: string,
): string | null {
  const value = alias.trim();
  return value ? aliasProblem(value, accounts, self) : null;
}

/** Adding another account to an already linked app must name it (the server needs a distinct alias). */
export function requiredAliasProblem(
  alias: string, accounts: readonly Pick<ConnectorAccountRow, 'alias' | 'connection_id'>[], self?: string,
): string | null {
  const value = alias.trim();
  return value ? aliasProblem(value, accounts, self) : '呼び名を入力してください';
}

/** The member layer's disabled tool list after toggling one tool on (allow) or off. */
export function toggleDisabledTool(current: readonly string[], slug: string, allow: boolean): string[] {
  return allow ? current.filter((t) => t !== slug) : [...new Set([...current, slug])];
}

// ---------------------------------------------------------------- app reconnect (account selection & start options)
/** Account statuses that need a fresh sign-in; pending is still in progress, active is healthy. */
const RECONNECT_ACCOUNT_STATUSES: readonly ConnectorAccountStatus[] = ['failed', 'expired', 'revoked', 'inactive'];
export const accountNeedsReconnect = (status: ConnectorAccountStatus | null | undefined): boolean =>
  !!status && RECONNECT_ACCOUNT_STATUSES.includes(status);

/** Accounts whose sign-in must be redone, in list order (active / pending are never selected). */
export function reconnectAccounts<A extends Pick<ConnectorAccountRow, 'status'>>(accounts: readonly A[]): A[] {
  return accounts.filter((a) => accountNeedsReconnect(a.status));
}

export type AppConnectMode =
  | { kind: 'add'; alias: string }
  | { kind: 'connect' }
  | { kind: 'reconnect'; account: Pick<ConnectorAccountRow, 'connection_id'> | null | undefined };

/** connectors.connect options for each app mode; an accountless reconnect still sends reconnect: true, without an id. */
export function appConnectStartOptions(mode: AppConnectMode): {
  reconnect?: boolean;
  address?: { alias?: string; connectionId?: string };
} {
  if (mode.kind === 'add') return { address: { alias: mode.alias } };
  if (mode.kind !== 'reconnect') return {};
  const id = mode.account?.connection_id;
  return id ? { reconnect: true, address: { connectionId: id } } : { reconnect: true };
}

// ---------------------------------------------------------------- MCP per-tool switches
// The gateway's tools.configure handler is sessionless here and writes to the connected authority's launch profile
// (it ignores the profile parameter). A switch is only offered when the screen's profile is provably that authority,
// the server is a plain config-managed one, and its tools filter is a literal exclude filter (or unspecified).

export interface McpAuthoritySnapshot {
  state: string;
  demo: boolean;
  runtime: { profile_id?: string | null } | null;
  profiles: readonly { name: string; path?: string | null }[];
}

export type McpAuthorityIssue = 'demo' | 'test' | 'offline' | 'authority';

const AUTHORITY_TEXT: Record<McpAuthorityIssue, string> = {
  demo: 'デモモードでは、ツールごとの ON/OFF は変更できません。',
  test: 'テスト中は、ツールごとの ON/OFF は変更できません。',
  offline: 'サーバーにつながっていないため、ツールごとの ON/OFF は変更できません。',
  authority: 'この画面のプロファイルと接続先が一致しないため、ツールごとの ON/OFF は変更できません。',
};

/**
 * Null only when `profile` is the connected authority: a live connected snapshot (not demo/test) whose runtime
 * profile_id and the one profile row with that exact name carry the same non-empty path.
 */
export function mcpToolsAuthorityProblem(
  snapshot: McpAuthoritySnapshot | null | undefined, profile: string, testMode = false,
): { reason: McpAuthorityIssue; message: string } | null {
  const block = (reason: McpAuthorityIssue) => ({ reason, message: AUTHORITY_TEXT[reason] });
  if (!snapshot) return block('authority');
  if (snapshot.demo) return block('demo');
  if (testMode) return block('test');
  if (snapshot.state !== 'connected') return block('offline');
  const runtimeId = snapshot.runtime?.profile_id;
  if (typeof runtimeId !== 'string' || !runtimeId.trim()) return block('authority');
  if (typeof profile !== 'string' || !profile) return block('authority');
  const rows = Array.isArray(snapshot.profiles)
    ? snapshot.profiles.filter((row) => !!row && typeof row.name === 'string' && row.name === profile) : [];
  if (rows.length !== 1) return block('authority');
  const path = rows[0].path;
  if (typeof path !== 'string' || !path.trim() || path !== runtimeId) return block('authority');
  return null;
}

export type McpToolsFilter =
  | { kind: 'exclude'; excluded: string[] }
  | { kind: 'include' }
  | { kind: 'glob'; globs: string[] }
  | { kind: 'malformed' };

const GLOB_CHARS = /[*?\[]/;

/** Parse `McpServerSummary.tools` defensively: only an unspecified filter or a literal string `exclude` is editable. */
export function parseMcpToolsFilter(raw: unknown): McpToolsFilter {
  if (raw === null || raw === undefined) return { kind: 'exclude', excluded: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { kind: 'malformed' };
  const obj = raw as Record<string, unknown>;
  const own = (key: string) => Object.prototype.hasOwnProperty.call(obj, key);
  const include = own('include') ? obj.include : undefined;
  if (include !== undefined && include !== null) {
    // Python's filter treats a string include as a whitelist too; [] is a whitelist matching nothing.
    if (typeof include === 'string' || Array.isArray(include)) {
      if (Array.isArray(include) && !include.every((item) => typeof item === 'string')) return { kind: 'malformed' };
      return { kind: 'include' };
    }
    return { kind: 'malformed' };
  }
  const excludedRaw = own('exclude') ? obj.exclude : undefined;
  if (excludedRaw === undefined || excludedRaw === null) return { kind: 'exclude', excluded: [] };
  // A string exclude would be iterated character-by-character by tools.configure; do not guess it.
  if (!Array.isArray(excludedRaw) || !excludedRaw.every((item) => typeof item === 'string')) return { kind: 'malformed' };
  const excluded = excludedRaw as string[];
  const globs = excluded.filter((item) => GLOB_CHARS.test(item));
  if (globs.length) return { kind: 'glob', globs };
  return { kind: 'exclude', excluded };
}

const SAFE_MCP_SERVER = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const SAFE_MCP_TOOL = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

export const isSafeMcpServerName = (name: unknown): name is string =>
  typeof name === 'string' && SAFE_MCP_SERVER.test(name);
export const isSafeMcpToolName = (name: unknown): name is string =>
  typeof name === 'string' && SAFE_MCP_TOOL.test(name);

/** A trusted `server:tool` target, or null when either name could be trimmed/parsed differently by the gateway. */
export function mcpToolTarget(serverName: string, toolName: string): string | null {
  if (!isSafeMcpServerName(serverName) || !isSafeMcpToolName(toolName)) return null;
  return `${serverName}:${toolName}`;
}

export type McpToolsLockReason =
  | McpAuthorityIssue | 'server' | 'plugin' | 'source' | 'include' | 'glob' | 'malformed' | 'name' | 'tools';

export type McpToolsPolicy =
  | { editable: true; serverName: string; excluded: readonly string[] }
  | { editable: false; reason: McpToolsLockReason; message: string };

const POLICY_LOCK_TEXT: Record<Exclude<McpToolsLockReason, McpAuthorityIssue>, string> = {
  server: 'サーバーが見つからないため、ツールごとの ON/OFF は変更できません。',
  plugin: 'プラグインが追加したサーバーでは、ツールごとの ON/OFF は変更できません。',
  source: 'この接続先では、ツールごとの ON/OFF は変更できません。',
  include: 'このサーバーは include でツールを指定しているため、ここでは変更できません。',
  glob: 'ツールの除外にワイルドカードが含まれているため、ここでは変更できません。',
  malformed: 'このサーバーのツール設定を読み取れないため、ここでは変更できません。',
  name: 'このサーバーまたはツールの名前を安全に指定できないため、ここでは変更できません。',
  tools: 'ツールの一覧を確認できないため、ここでは変更できません。',
};

export interface McpToolsPolicyInput {
  snapshot: McpAuthoritySnapshot | null | undefined;
  profile: string;
  testMode?: boolean;
  server: (Pick<McpServerSummary, 'name' | 'source' | 'tools'> & { plugin?: string | null }) | null | undefined;
  tools: readonly Pick<McpProbeTool, 'name'>[] | null | undefined;
}

/** Fail-closed decision for a server's tool list: editable only for a trusted config server with a literal exclude. */
export function mcpToolsPolicy(input: McpToolsPolicyInput): McpToolsPolicy {
  const lock = (reason: Exclude<McpToolsLockReason, McpAuthorityIssue>): McpToolsPolicy =>
    ({ editable: false, reason, message: POLICY_LOCK_TEXT[reason] });
  const authority = mcpToolsAuthorityProblem(input.snapshot, input.profile, input.testMode ?? false);
  if (authority) return { editable: false, ...authority };
  const server = input.server;
  if (!server || typeof server.name !== 'string') return lock('server');
  if (server.source === 'plugin' || (typeof server.plugin === 'string' && server.plugin.length > 0)) return lock('plugin');
  if (server.source !== 'config') return lock('source');
  const filter = parseMcpToolsFilter(server.tools);
  if (filter.kind !== 'exclude') return lock(filter.kind);
  if (!isSafeMcpServerName(server.name)) return lock('name');
  const tools = input.tools;
  if (!Array.isArray(tools)) return lock('tools');
  const seen = new Set<string>();
  for (const tool of tools) {
    if (!tool || !isSafeMcpToolName(tool.name) || seen.has(tool.name)) return lock('name');
    seen.add(tool.name);
  }
  return { editable: true, serverName: server.name, excluded: filter.excluded };
}

export const mcpToolEnabled = (policy: { excluded: readonly string[] }, toolName: string) =>
  !policy.excluded.includes(toolName);

export type ToolsConfigureCheck = { ok: true } | { ok: false; message: string };

const RESPONSE_ABNORMAL = 'サーバーから想定外の応答が返りました。再読み込みして状態を確認してください。';

/** Check the tools.configure result shape and success for exactly the one trusted target we sent. */
export function checkToolsConfigureResponse(raw: unknown, target: string, serverName: string): ToolsConfigureCheck {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: RESPONSE_ABNORMAL };
  const r = raw as Record<string, unknown>;
  const strings = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');
  const changed = r.changed;
  const unknown = r.unknown;
  const missingServers = r.missing_servers;
  const enabledToolsets = r.enabled_toolsets;
  const reset = r.reset;
  if (!strings(changed) || !strings(unknown) || !strings(missingServers)
    || !strings(enabledToolsets) || typeof reset !== 'boolean') {
    return { ok: false, message: RESPONSE_ABNORMAL };
  }
  if (missingServers.includes(serverName)) {
    return { ok: false, message: 'サーバーが見つからないため、変更できませんでした。' };
  }
  if (unknown.length) return { ok: false, message: 'ツールの指定が受け付けられませんでした。' };
  if (reset) return { ok: false, message: RESPONSE_ABNORMAL }; // no session was sent, so reset must stay false
  if (changed.length !== 1 || changed[0] !== target) {
    return { ok: false, message: '変更したツールをサーバーの応答で確認できませんでした。再読み込みして状態を確認してください。' };
  }
  return { ok: true };
}

/** MCP tool-off note: tools.configure writes the connected launch profile, so limit the effect to that profile. */
export const mcpToolOffText = (profile: string) =>
  `オフにしたツールは、接続先の起動プロファイル「${profile}」のエージェントからは使えません。\n変更は次の会話から反映されます。`;

export const mcpDeleteConfirmText = (profile: string) =>
  `設定とサインイン情報を消します。\nプロファイル「${profile}」でこのサーバーのツールが使えなくなります。`;

/** Short Japanese text for a failed tools.configure call (gateway codes, local guard, transport). */
export function mcpToolErrorText(e: unknown, fallback = 'ツールの設定を変更できませんでした。'): string {
  const code = typeof (e as { code?: unknown } | null)?.code === 'number' ? (e as { code: number }).code : null;
  if (code !== null) {
    switch (code) {
      case 4001: return '対象のプロファイルを確認できませんでした。再読み込みしてください。';
      case 4009: return 'ほかの処理が実行中です。しばらく待ってからもう一度お試しください。';
      case 4017: return '変更の種類が正しくありませんでした。';
      case 4018: return '変更するツールが指定されていませんでした。';
      case 4090: return 'プラグインのサーバーは変更できません。';
      case 5035: return '変更を保存できたか確認できませんでした。再読み込みして状態を確認してください。';
    }
  }
  const reason = (e as { reason?: unknown } | null)?.reason;
  if (reason === 'FORBIDDEN_SCOPE') return 'この設定は変更できません。';
  const message = typeof (e as Error | null)?.message === 'string' ? (e as Error).message : '';
  if (message === 'Test authority required') return 'テスト中はツールの設定を変更できません。';
  if (/^Cancelled/i.test(message)) return 'キャンセルしました。';
  if (/not connected|websocket closed|disconnected/i.test(message)) return 'サーバーにつながっていません。';
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(message)) return message;
  return fallback;
}

export interface McpToolToggleDeps {
  getSnapshot: () => McpAuthoritySnapshot | null | undefined;
  writeRpc: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Reloads mcp.servers.list for the screen's profile; null when it could not be loaded. */
  loadServers: () => Promise<readonly McpServerSummary[] | null>;
}

export interface McpToolToggleInput {
  profile: string;
  testMode?: boolean;
  serverName: string;
  toolName: string;
  enabled: boolean;
  probeTools: readonly Pick<McpProbeTool, 'name'>[];
}

export interface McpToolToggleResult {
  ok: boolean;
  verified: boolean;
  message: string;
  /** The change is verified by reload, but the RPC answer itself was an error or malformed. */
  warning?: boolean;
  action?: 'enable' | 'disable';
  target?: string;
}

const uniqueServer = (servers: readonly McpServerSummary[], name: string): McpServerSummary | null => {
  const matches = servers.filter((server) => !!server && server.name === name);
  return matches.length === 1 ? matches[0] : null;
};

const failToggle = (message: string, extra: Partial<McpToolToggleResult> = {}): McpToolToggleResult =>
  ({ ok: false, verified: false, message, ...extra });

/**
 * Change one MCP tool through tools.configure (no session), after re-checking the profile authority and reloading the
 * server config. Every attempt reloads the list again and reports only the state the server now has; a response error
 * or malformed answer never stands in for a verified state.
 */
export async function applyMcpToolToggle(
  deps: McpToolToggleDeps, input: McpToolToggleInput,
): Promise<McpToolToggleResult> {
  const testMode = input.testMode ?? false;
  const blocked = mcpToolsAuthorityProblem(deps.getSnapshot(), input.profile, testMode);
  if (blocked) return failToggle(blocked.message);

  let servers: readonly McpServerSummary[] | null;
  try { servers = await deps.loadServers(); } catch { servers = null; }
  if (!servers) return failToggle('サーバーの状態を読み込めないため、変更しませんでした。');
  const server = uniqueServer(servers, input.serverName);
  if (!server) return failToggle(POLICY_LOCK_TEXT.server);

  const policy = mcpToolsPolicy({
    snapshot: deps.getSnapshot(), profile: input.profile, testMode, server, tools: input.probeTools,
  });
  if (!policy.editable) return failToggle(policy.message);
  if (!input.probeTools.some((tool) => tool.name === input.toolName)) {
    return failToggle('変更するツールを一覧で確認できないため、変更しませんでした。');
  }
  const target = mcpToolTarget(server.name, input.toolName);
  if (!target) return failToggle(POLICY_LOCK_TEXT.name);

  const beforeExcluded = [...policy.excluded];
  const currentEnabled = !beforeExcluded.includes(input.toolName);
  if (currentEnabled === input.enabled) {
    return { ok: true, verified: true, message: 'すでに同じ状態になっていました。' };
  }

  const action: 'enable' | 'disable' = input.enabled ? 'enable' : 'disable';
  // Freshness check after the caller's step-up and just before sending.
  const latestAuthority = mcpToolsAuthorityProblem(deps.getSnapshot(), input.profile, testMode);
  if (latestAuthority) return failToggle(latestAuthority.message);

  let rpcError: unknown = null;
  let response: unknown = null;
  // No session_id: the gateway uses the connected launch profile (profile only names the verified authority).
  const params: Record<string, unknown> = { action, names: [target], profile: input.profile };
  try { response = await deps.writeRpc('tools.configure', params); }
  catch (e) { rpcError = e; }

  let afterServers: readonly McpServerSummary[] | null;
  try { afterServers = await deps.loadServers(); } catch { afterServers = null; }
  if (!afterServers) {
    return failToggle(rpcError ? mcpToolErrorText(rpcError) : '変更したか確認できないため、再読み込みしてください。',
      { action, target });
  }
  const afterAuthority = mcpToolsAuthorityProblem(deps.getSnapshot(), input.profile, testMode);
  if (afterAuthority) return failToggle('接続先が変わったため、変更結果を確認できませんでした。', { action, target });

  const afterServer = uniqueServer(afterServers, input.serverName);
  if (!afterServer) return failToggle('変更後のサーバーを確認できませんでした。再読み込みしてください。', { action, target });
  const afterPolicy = mcpToolsPolicy({
    snapshot: deps.getSnapshot(), profile: input.profile, testMode, server: afterServer, tools: input.probeTools,
  });
  if (!afterPolicy.editable) return failToggle(afterPolicy.message, { action, target });

  const others = (list: readonly string[]) => [...new Set(list.filter((item) => item !== input.toolName))].sort();
  if (others(beforeExcluded).join('\u0000') !== others(afterPolicy.excluded).join('\u0000')) {
    return failToggle('ほかのツールの設定も変わったため、変更を確認できませんでした。再読み込みして状態を確認してください。',
      { action, target });
  }
  const afterEnabled = !afterPolicy.excluded.includes(input.toolName);
  if (afterEnabled !== input.enabled) {
    if (rpcError) return failToggle(mcpToolErrorText(rpcError), { action, target });
    const check = checkToolsConfigureResponse(response, target, input.serverName);
    return failToggle(check.ok ? '変更が反映されませんでした。再読み込みして状態を確認してください。' : check.message,
      { action, target });
  }

  if (rpcError) {
    return { ok: true, verified: true, warning: true, action, target,
      message: 'サーバーの応答ではエラーでしたが、再読み込みで変更を確認しました。' };
  }
  const check = checkToolsConfigureResponse(response, target, input.serverName);
  if (!check.ok) {
    return { ok: true, verified: true, warning: true, action, target,
      message: 'サーバーの応答を確認できませんでしたが、再読み込みで変更を確認しました。' };
  }
  return { ok: true, verified: true, action, target,
    message: input.enabled ? 'ツールをオンにしました。' : 'ツールをオフにしました。' };
}

/** A stdio server's env variable may be blank (gateway default MCP_<NAME>_API_KEY) or a shell-style identifier. */
export function validEnvVarName(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || /^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed);
}
