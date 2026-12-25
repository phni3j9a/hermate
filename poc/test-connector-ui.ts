// bun poc/test-connector-ui.ts — pure UI logic for the Connectors screens: filter counts, linked / attention
// partitions, password-row visibility, catalog search / split, account aliases (optional on first connect, required
// when adding another account), member + MCP tool toggles and their authority/target/profile boundaries, env names.
import assert from 'node:assert/strict';
import type { AppItem } from '../src/hermes/connectors/connectors-format';
import type { ConnectorAccountRow, McpServerSummary } from '../src/hermes/vendor/gateway-contract.generated';
import {
  accountNeedsReconnect, appConnectStartOptions, applyMcpToolToggle, catalogSearchResults, checkToolsConfigureResponse,
  connectorCounts, CONNECT_FILTERS, filterConnectorRows, isLinkedAppRow, isLinkedMcpRow, isSafeMcpServerName,
  isSafeMcpToolName, mcpDeleteConfirmText, mcpToolEnabled, mcpToolErrorText, mcpToolOffText, mcpToolTarget,
  mcpToolsAuthorityProblem, mcpToolsPolicy, optionalAliasProblem, parseMcpToolsFilter, passwordVisibility,
  reconnectAccounts, requiredAliasProblem, showAddSection, showConnectAction, splitCatalog, toggleDisabledTool,
  validEnvVarName, type ConnectorAppRow, type ConnectorMcpRow, type McpAuthoritySnapshot, type McpToolToggleInput,
  type McpToolsPolicyInput,
} from '../src/features/connectors/connector-logic';

const app = (slug: string, name: string, phase: AppItem['phase'], extra: Partial<AppItem> = {}): AppItem => ({
  slug, name, description: `${name} の説明`, category: 'Communication', logoUrl: null, phase, accounts: [], ...extra,
});
const appRow = (item: AppItem): ConnectorAppRow => ({
  item,
  badge: { tone: item.phase === 'expired' || item.phase === 'failed' ? 'attention' : item.phase === 'available' ? 'idle' : 'ok',
    label: item.phase === 'expired' ? 'アクセスの期限切れ' : item.phase === 'failed' ? '接続できませんでした'
      : item.phase === 'pending' ? 'ブラウザでの許可を待っています' : item.phase === 'available' ? '未接続' : '接続済み',
    attention: item.phase === 'expired' || item.phase === 'failed' },
});
const mcpServer = (name: string, extra: Partial<McpServerSummary> = {}): McpServerSummary =>
  ({ name, transport: 'http', args: [], env: [], enabled: true, source: 'config', ...extra });
const mcpRow = (name: string, phase: ConnectorMcpRow['phase']): ConnectorMcpRow => ({
  server: mcpServer(name), phase,
  badge: phase === 'auth' ? { tone: 'attention', label: '認証が必要', attention: true }
    : phase === 'failed' ? { tone: 'error', label: '接続できません', attention: true }
      : phase === 'connected' ? { tone: 'ok', label: '接続済み', attention: false }
        : { tone: 'idle', label: phase === 'off' ? '停止中' : '使うときに接続します', attention: false },
});

assert.deepEqual(CONNECT_FILTERS, [
  { value: 'all', label: 'すべて' },
  { value: 'linked', label: '接続済み' },
  { value: 'warn', label: '要対応' },
]);

const apps = [
  appRow(app('gmail', 'Gmail', 'connected')),
  appRow(app('notion', 'Notion', 'expired')),
  appRow(app('slack', 'Slack', 'pending')),
  appRow(app('off', 'Off App', 'off')),
  appRow(app('new', 'New App', 'available')),
];
const mcp = [
  mcpRow('calendar', 'connected'),
  mcpRow('linear', 'auth'),
  mcpRow('broken', 'failed'),
  mcpRow('lazy', 'idle'),
  mcpRow('disabled', 'off'),
];
// Only confirmed connections belong under 接続済み.
assert.deepEqual(apps.map(isLinkedAppRow), [true, false, false, false, false]);
assert.deepEqual(mcp.map(isLinkedMcpRow), [true, false, false, false, false]);
assert.deepEqual(connectorCounts(apps, mcp, 2), { linked: 2, attention: 1 + 2 + 2 });
assert.deepEqual(connectorCounts([], [], -1), { linked: 0, attention: 0 });

// filterConnectorRows: every row in すべて, healthy in 接続済み, attention only in 要対応; query matches name / slug
const names = (rows: { item?: AppItem; server?: McpServerSummary }[]) => rows.map((r) => r.item?.slug ?? r.server?.name);
assert.deepEqual(names(filterConnectorRows(apps, mcp, '', 'all').apps), ['gmail', 'notion', 'slack', 'off', 'new']);
assert.deepEqual(names(filterConnectorRows(apps, mcp, '', 'all').mcp), ['calendar', 'linear', 'broken', 'lazy', 'disabled']);
assert.deepEqual(names(filterConnectorRows(apps, mcp, '', 'linked').apps), ['gmail']);
assert.deepEqual(names(filterConnectorRows(apps, mcp, '', 'linked').mcp), ['calendar']);
assert.deepEqual(names(filterConnectorRows(apps, mcp, '', 'warn').apps), ['notion']);
assert.deepEqual(names(filterConnectorRows(apps, mcp, '', 'warn').mcp), ['linear', 'broken']);
assert.deepEqual(names(filterConnectorRows(apps, mcp, '  ｎｏｔｉｏｎ ', 'all').apps), ['notion'], 'width / case insensitive');
assert.deepEqual(names(filterConnectorRows(apps, mcp, 'notion', 'linked').apps), [], 'filter + query combine');
assert.deepEqual(names(filterConnectorRows(apps, mcp, 'm', 'all').apps), ['gmail'], 'slug search');
assert.deepEqual(names(filterConnectorRows(apps, mcp, 'lin', 'all').mcp), ['linear']);

// password rows: all three in すべて, matching searches, only a locked manager under 要対応; none under 接続済み
const pwd = { managerTitle: '1Password', locked: true };
assert.deepEqual(passwordVisibility('all', '', pwd), { vault: true, manager: true, keys: true });
assert.deepEqual(passwordVisibility('all', '保管庫', pwd), { vault: true, manager: false, keys: false });
assert.deepEqual(passwordVisibility('all', 'API', pwd), { vault: false, manager: false, keys: true });
assert.deepEqual(passwordVisibility('all', '1password', pwd), { vault: false, manager: true, keys: false });
assert.deepEqual(passwordVisibility('linked', '', pwd), { vault: false, manager: false, keys: false });
assert.deepEqual(passwordVisibility('warn', '', pwd), { vault: false, manager: true, keys: false });
assert.deepEqual(passwordVisibility('warn', '', { managerTitle: '1Password', locked: false }), { vault: false, manager: false, keys: false });
assert.deepEqual(passwordVisibility('warn', '保管庫', pwd), { vault: false, manager: false, keys: false }, 'query still filters');

assert.equal(showAddSection('all', ''), true);
assert.equal(showAddSection('all', '  '), true);
assert.equal(showAddSection('all', 'gmail'), false);
assert.equal(showAddSection('linked', ''), false);
assert.equal(showAddSection('warn', ''), false);

// The bottom アプリを連携 action belongs to the Hub (non-root) screen only, and never shows in test mode.
assert.equal(showConnectAction('HubConnect', false), true);
assert.equal(showConnectAction('ConnectTab', false), false);
assert.equal(showConnectAction('HubConnect', true), false);
assert.equal(showConnectAction('ConnectTab', true), false);

// catalog search only offers unlinked, available apps; 要対応 never searches the catalog
assert.deepEqual(catalogSearchResults(apps.map((r) => r.item), 'new', 'all').map((i) => i.slug), ['new']);
assert.deepEqual(catalogSearchResults(apps.map((r) => r.item), 'gmail', 'linked').map((i) => i.slug), []);
assert.deepEqual(catalogSearchResults(apps.map((r) => r.item), 'new', 'linked'), []);
assert.deepEqual(catalogSearchResults(apps.map((r) => r.item), 'new', 'warn'), []);
assert.deepEqual(catalogSearchResults(apps.map((r) => r.item), '  ', 'all'), []);

// splitCatalog keeps linked vs still-connectable apps in catalog order and filters by query + category
const catalog = [
  app('gmail', 'Gmail', 'connected', { description: 'Mail' }),
  app('notion', 'Notion', 'available', { description: 'Docs', category: 'Files and docs' }),
  app('slack', 'Slack', 'available', { description: 'Chat' }),
  app('drive', 'Drive', 'expired', { description: 'Files', category: 'Files and docs' }),
];
const all = splitCatalog(catalog, '');
assert.deepEqual(all.linked.map((i) => i.slug), ['gmail', 'drive']);
assert.deepEqual(all.connectable.map((i) => i.slug), ['notion', 'slack']);
assert.equal(all.empty, false);
const docs = splitCatalog(catalog, '', 'Files and docs');
assert.deepEqual(docs.linked.map((i) => i.slug), ['drive']);
assert.deepEqual(docs.connectable.map((i) => i.slug), ['notion']);
assert.deepEqual(splitCatalog(catalog, 'drive').connectable.map((i) => i.slug), []);
assert.equal(splitCatalog(catalog, 'zzz').empty, true);
assert.deepEqual(splitCatalog([], ''), { linked: [], connectable: [], empty: true });

// optional account alias: blank is allowed, non-empty must be a unique lower-case alias
const accounts: Pick<ConnectorAccountRow, 'alias' | 'connection_id'>[] = [
  { alias: 'work', connection_id: 'a1' }, { alias: null, connection_id: 'a2' },
];
assert.equal(optionalAliasProblem('', accounts), null);
assert.equal(optionalAliasProblem('   ', accounts), null);
assert.equal(optionalAliasProblem('home', accounts), null);
assert.equal(optionalAliasProblem('work', accounts, 'a1'), null, 'keeps its own alias');
assert.match(optionalAliasProblem('work', accounts)!, /ほかのアカウント/);
assert.match(optionalAliasProblem('Work', accounts)!, /半角の英小文字/);

// adding another account to an existing app requires an alias (first connect stays optional above)
assert.match(requiredAliasProblem('', accounts)!, /呼び名/);
assert.match(requiredAliasProblem('   ', accounts)!, /呼び名/);
assert.equal(requiredAliasProblem('home', accounts), null);
assert.equal(requiredAliasProblem('work', accounts, 'a1'), null, 'keeps its own alias');
assert.match(requiredAliasProblem('work', accounts)!, /ほかのアカウント/);
assert.match(requiredAliasProblem('Work', accounts)!, /半角の英小文字/);

// member tool toggle: turning off dedupes, turning on removes; original list is not mutated
const initial = ['SEND', 'DELETE'];
const off = toggleDisabledTool(initial, 'SEND', false);
assert.deepEqual(off, ['SEND', 'DELETE']);
assert.deepEqual(initial, ['SEND', 'DELETE']);
assert.deepEqual(toggleDisabledTool(['SEND', 'SEND', 'DELETE'], 'SEND', false), ['SEND', 'DELETE']);
assert.deepEqual(toggleDisabledTool(off, 'SEND', true), ['DELETE']);
assert.deepEqual(toggleDisabledTool(off, 'NEW', true), ['SEND', 'DELETE']);

// API key env var: empty uses the gateway default; otherwise shell-style identifier
assert.equal(validEnvVarName(''), true);
assert.equal(validEnvVarName('  '), true);
assert.equal(validEnvVarName(' SERVICE_TOKEN '), true);
assert.equal(validEnvVarName('_KEY2'), true);
for (const bad of ['1KEY', 'MY-KEY', 'MY KEY', '日本']) assert.equal(validEnvVarName(bad), false, bad);

// ---------------------------------------------------------------------------------------------------------------
// MCP per-tool switches: only a proven profile authority + config server + literal exclude filter can be edited.

const PROFILE_PATH = '/home/server/.hermes/profiles/default';
const snap = (over: Partial<McpAuthoritySnapshot> = {}): McpAuthoritySnapshot => ({
  state: 'connected', demo: false,
  runtime: { profile_id: PROFILE_PATH },
  profiles: [{ name: 'default', path: PROFILE_PATH }],
  ...over,
});
const goodSnap = snap();
const researchSnap = snap({
  runtime: { profile_id: '/p/research' },
  profiles: [{ name: 'default', path: PROFILE_PATH }, { name: 'research', path: '/p/research' }],
});

assert.equal(mcpToolsAuthorityProblem(goodSnap, 'default'), null);
assert.equal(mcpToolsAuthorityProblem(goodSnap, 'default', true)?.reason, 'test');
assert.match(mcpToolsAuthorityProblem(goodSnap, 'default', true)!.message, /テスト/);
assert.equal(mcpToolsAuthorityProblem(snap({ demo: true }), 'default')?.reason, 'demo');
assert.match(mcpToolsAuthorityProblem(snap({ demo: true }), 'default')!.message, /デモ/);
assert.equal(mcpToolsAuthorityProblem(snap({ state: 'offline' }), 'default')?.reason, 'offline');
assert.equal(mcpToolsAuthorityProblem(snap({ state: 'reconnecting' }), 'default')?.reason, 'offline');
assert.equal(mcpToolsAuthorityProblem(null, 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(snap({ runtime: null }), 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(snap({ runtime: { profile_id: '' } }), 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(snap({ runtime: { profile_id: '   ' } }), 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(snap({ profiles: [{ name: 'default', path: '' }] }), 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(snap({ profiles: [{ name: 'default', path: '   ' }] }), 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(snap({ profiles: [{ name: 'default', path: `${PROFILE_PATH}/` }] }), 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(snap({ profiles: [{ name: 'other', path: PROFILE_PATH }] }), 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(snap({ profiles: [{ name: 'default', path: PROFILE_PATH }, { name: 'default', path: PROFILE_PATH }] }), 'default')?.reason, 'authority');
assert.equal(mcpToolsAuthorityProblem(researchSnap, 'research'), null);
assert.equal(mcpToolsAuthorityProblem(researchSnap, 'default')?.reason, 'authority');
assert.match(mcpToolsAuthorityProblem(researchSnap, 'default')!.message, /プロファイルと接続先/);

// filter parsing: unspecified / literal exclude editable; include, glob and malformed configs fail closed
assert.deepEqual(parseMcpToolsFilter(null), { kind: 'exclude', excluded: [] });
assert.deepEqual(parseMcpToolsFilter(undefined), { kind: 'exclude', excluded: [] });
assert.deepEqual(parseMcpToolsFilter({}), { kind: 'exclude', excluded: [] });
assert.deepEqual(parseMcpToolsFilter({ resources: true, prompts: false }), { kind: 'exclude', excluded: [] });
assert.deepEqual(parseMcpToolsFilter({ exclude: null }), { kind: 'exclude', excluded: [] });
assert.deepEqual(parseMcpToolsFilter({ include: null, exclude: ['search'] }), { kind: 'exclude', excluded: ['search'] });
assert.deepEqual(parseMcpToolsFilter({ exclude: ['search', 'create'] }), { kind: 'exclude', excluded: ['search', 'create'] });
assert.equal(parseMcpToolsFilter({ include: [] }).kind, 'include');
assert.equal(parseMcpToolsFilter({ include: ['search'] }).kind, 'include');
assert.equal(parseMcpToolsFilter({ include: 'search' }).kind, 'include');
for (const glob of ['team_*', 'a?b', '[ab]']) {
  assert.deepEqual(parseMcpToolsFilter({ exclude: ['search', glob] }), { kind: 'glob', globs: [glob] }, glob);
}
for (const bad of ['x', [], 3, true, { include: [1] }, { include: 3 }, { exclude: 'search' }, { exclude: [1] }, { exclude: { a: 1 } }]) {
  assert.equal(parseMcpToolsFilter(bad).kind, 'malformed', JSON.stringify(bad));
}

// trusted server:tool names cannot be trimmed or re-split by the gateway
assert.equal(isSafeMcpServerName('calendar'), true);
assert.equal(isSafeMcpServerName('calendar.v2'), true);
assert.equal(isSafeMcpServerName('bad:name'), false);
assert.equal(isSafeMcpServerName('bad name'), false);
assert.equal(isSafeMcpServerName(''), false);
assert.equal(isSafeMcpToolName('search'), true);
assert.equal(isSafeMcpToolName('search_2'), true);
assert.equal(isSafeMcpToolName('bad:tool'), false);
assert.equal(isSafeMcpToolName(' bad'), false);
assert.equal(isSafeMcpToolName('bad\n'), false);
assert.equal(mcpToolTarget('calendar', 'search'), 'calendar:search');
assert.equal(mcpToolTarget('bad:name', 'search'), null);
assert.equal(mcpToolTarget('calendar', 'bad:tool'), null);

const policyInput = (over: Partial<McpToolsPolicyInput> = {}): McpToolsPolicyInput => ({
  snapshot: goodSnap, profile: 'default', server: mcpServer('calendar'), tools: [{ name: 'search' }], ...over,
});
const editablePolicy = mcpToolsPolicy(policyInput());
assert.equal(editablePolicy.editable, true);
if (editablePolicy.editable) {
  assert.equal(editablePolicy.serverName, 'calendar');
  assert.deepEqual(editablePolicy.excluded, []);
  assert.equal(mcpToolEnabled(editablePolicy, 'search'), true);
}
const offPolicy = mcpToolsPolicy(policyInput({ server: mcpServer('calendar', { tools: { exclude: ['search'] } }) }));
assert.equal(offPolicy.editable, true);
if (offPolicy.editable) assert.equal(mcpToolEnabled(offPolicy, 'search'), false);
const lockedPolicy = (over: Partial<McpToolsPolicyInput>, reason: string) => {
  const p = mcpToolsPolicy(policyInput(over));
  assert.equal(p.editable, false, reason);
  if (!p.editable) {
    assert.equal(p.reason, reason);
    assert.match(p.message, /変更できません/);
  }
};
lockedPolicy({ snapshot: snap({ demo: true }) }, 'demo');
lockedPolicy({ snapshot: snap({ state: 'offline' }) }, 'offline');
lockedPolicy({ testMode: true }, 'test');
lockedPolicy({ profile: 'research' }, 'authority');
lockedPolicy({ server: null }, 'server');
lockedPolicy({ server: undefined }, 'server');
lockedPolicy({ server: mcpServer('calendar', { source: 'plugin', plugin: 'p' }) }, 'plugin');
lockedPolicy({ server: mcpServer('calendar', { source: 'config', plugin: 'p' }) }, 'plugin');
lockedPolicy({ server: mcpServer('calendar', { source: 'remote' as McpServerSummary['source'] }) }, 'source');
lockedPolicy({ server: mcpServer('calendar', { tools: { include: [] } }) }, 'include');
lockedPolicy({ server: mcpServer('calendar', { tools: { include: ['search'] } }) }, 'include');
lockedPolicy({ server: mcpServer('calendar', { tools: { exclude: ['team_*'] } }) }, 'glob');
lockedPolicy({ server: mcpServer('calendar', { tools: 'search' }) }, 'malformed');
lockedPolicy({ server: mcpServer('calendar', { tools: { exclude: 'search' } }) }, 'malformed');
lockedPolicy({ server: mcpServer('calendar', { tools: { include: [1] } }) }, 'malformed');
lockedPolicy({ server: mcpServer('bad:name') }, 'name');
lockedPolicy({ server: mcpServer('bad name') }, 'name');
lockedPolicy({ tools: [{ name: 'bad:tool' }] }, 'name');
lockedPolicy({ tools: [{ name: 'search' }, { name: 'search' }] }, 'name');
lockedPolicy({ tools: null }, 'tools');

const defaultResponse = (target: string) => ({
  changed: [target], enabled_toolsets: ['file'], info: null, missing_servers: [], reset: false, unknown: [],
});
assert.equal(checkToolsConfigureResponse(defaultResponse('calendar:search'), 'calendar:search', 'calendar').ok, true);
assert.equal(checkToolsConfigureResponse({ ...defaultResponse('calendar:search'), reset: true }, 'calendar:search', 'calendar').ok, false);
assert.equal(checkToolsConfigureResponse({ ...defaultResponse('calendar:search'), missing_servers: ['calendar'] }, 'calendar:search', 'calendar').ok, false);
assert.equal(checkToolsConfigureResponse({ ...defaultResponse('calendar:search'), unknown: ['x'] }, 'calendar:search', 'calendar').ok, false);
assert.equal(checkToolsConfigureResponse({ ...defaultResponse('calendar:search'), changed: ['calendar:other'] }, 'calendar:search', 'calendar').ok, false);
assert.equal(checkToolsConfigureResponse(null, 'calendar:search', 'calendar').ok, false);
assert.match(mcpToolErrorText(Object.assign(new Error('x'), { reason: 'FORBIDDEN_SCOPE' })), /変更できません/);
assert.equal(mcpToolErrorText(new Error('boom')), 'ツールの設定を変更できませんでした。');

async function runToggle(o: {
  input?: Partial<McpToolToggleInput>;
  snapshot?: () => McpAuthoritySnapshot | null;
  servers?: McpServerSummary[];
  after?: McpServerSummary[];
  response?: unknown;
  rpcError?: unknown;
  loadError?: boolean;
  failAfter?: boolean;
} = {}) {
  const input: McpToolToggleInput = {
    profile: 'default', serverName: 'calendar', toolName: 'search', enabled: false,
    probeTools: [{ name: 'search' }, { name: 'create' }], ...o.input,
  };
  const initial = o.servers ?? [mcpServer('calendar')];
  const writes: { method: string; params: Record<string, unknown> }[] = [];
  let loads = 0;
  const result = await applyMcpToolToggle({
    getSnapshot: o.snapshot ?? (() => goodSnap),
    loadServers: async () => {
      loads++;
      if (o.loadError) return null;
      if (loads > 1 && o.failAfter) return null;
      return loads === 1 ? initial : (o.after ?? initial);
    },
    writeRpc: async (method, params) => {
      writes.push({ method, params });
      if (o.rpcError !== undefined) throw o.rpcError;
      return o.response !== undefined ? o.response : defaultResponse(`${input.serverName}:${input.toolName}`);
    },
  }, input);
  return { result, writes, loads };
}

// permission / authority boundaries: never reload or write when the screen cannot act
{
  const r = await runToggle({ snapshot: () => snap({ demo: true }) });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /デモ/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 0);
}
{
  const r = await runToggle({ input: { testMode: true } });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /テスト/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 0);
}
{
  const r = await runToggle({ snapshot: () => snap({ state: 'offline' }) });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /つながっていない/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 0);
}
{
  const r = await runToggle({ snapshot: () => researchSnap, input: { profile: 'default' } });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /プロファイルと接続先/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 0);
}

// freshness is re-checked after the caller's confirmation: right after the preflight reload and right before writing
{
  let call = 0;
  const seq = [goodSnap, snap({ profiles: [{ name: 'default', path: '/p/other' }] })];
  const r = await runToggle({ snapshot: () => seq[Math.min(call++, seq.length - 1)] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /プロファイルと接続先/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}
{
  let call = 0;
  const seq = [goodSnap, goodSnap, snap({ profiles: [{ name: 'default', path: '/p/other' }] })];
  const r = await runToggle({ snapshot: () => seq[Math.min(call++, seq.length - 1)] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /プロファイルと接続先/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}

// target boundaries: server config / source / filter / probe list are reloaded before a write
{
  const r = await runToggle({ servers: [mcpServer('calendar', { source: 'plugin', plugin: 'p' })] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /プラグイン/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}
{
  const r = await runToggle({ servers: [mcpServer('calendar', { tools: { include: [] } })] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /include/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}
{
  const r = await runToggle({ servers: [mcpServer('calendar', { tools: { exclude: ['*'] } })] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /ワイルドカード/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}
{
  const r = await runToggle({ servers: [mcpServer('calendar', { tools: { exclude: 'search' } })] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /読み取れない/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}
{
  const r = await runToggle({ servers: [] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /サーバーが見つからない/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}
{
  const r = await runToggle({ input: { toolName: 'delete' } });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /一覧/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}

// safe one-at-a-time changes, with no session_id and exactly one target
{
  const r = await runToggle({
    after: [mcpServer('calendar', { tools: { exclude: ['search'] } })],
  });
  assert.equal(r.result.ok, true);
  assert.equal(r.result.verified, true);
  assert.equal(r.result.action, 'disable');
  assert.equal(r.result.target, 'calendar:search');
  assert.equal(r.writes.length, 1);
  assert.deepEqual(r.writes[0], {
    method: 'tools.configure', params: { action: 'disable', names: ['calendar:search'], profile: 'default' },
  });
  assert.equal('session_id' in r.writes[0].params, false);
  assert.equal(r.loads, 2);
}
{
  const r = await runToggle({
    servers: [mcpServer('calendar', { tools: { exclude: ['search', 'create'] } })],
    after: [mcpServer('calendar', { tools: { exclude: ['create'] } })],
    input: { enabled: true },
  });
  assert.equal(r.result.ok, true);
  assert.equal(r.result.action, 'enable');
  assert.deepEqual(r.writes[0].params, { action: 'enable', names: ['calendar:search'], profile: 'default' });
  assert.equal(r.loads, 2);
}
{
  const r = await runToggle({
    snapshot: () => researchSnap,
    input: { profile: 'research' },
    after: [mcpServer('calendar', { tools: { exclude: ['search'] } })],
  });
  assert.equal(r.result.ok, true);
  assert.equal(r.writes[0].params.profile, 'research');
}
{
  const r = await runToggle({
    servers: [mcpServer('calendar', { tools: { exclude: ['search'] } })],
    input: { enabled: false },
  });
  assert.equal(r.result.ok, true);
  assert.match(r.result.message, /すでに/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}

// gateway errors: no fake success; a saved change is accepted only when the reload proves it
for (const [code, pattern] of [
  [4001, /プロファイル/], [4009, /実行中/], [4017, /種類/], [4018, /指定/], [4090, /プラグイン/], [5035, /確認できません/],
] as const) {
  const r = await runToggle({ rpcError: Object.assign(new Error('gateway'), { code }) });
  assert.equal(r.result.ok, false, String(code));
  assert.match(r.result.message, pattern, String(code));
  assert.equal(r.writes.length, 1);
  assert.equal(r.loads, 2);
}
{
  const r = await runToggle({ rpcError: new Error('Test authority required') });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /テスト中/);
}
{
  const r = await runToggle({ rpcError: new Error('Not connected') });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /つながっていません/);
}
{
  const r = await runToggle({
    rpcError: Object.assign(new Error('save reset failed'), { code: 5035 }),
    after: [mcpServer('calendar', { tools: { exclude: ['search'] } })],
  });
  assert.equal(r.result.ok, true);
  assert.match(r.result.message, /再読み込みで変更を確認/);
}

// malformed / unexpected responses and reload failures
{
  const r = await runToggle({ response: {} });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /想定外の応答/);
  assert.equal(r.loads, 2);
}
{
  const r = await runToggle({ response: { changed: ['calendar:other'], missing_servers: [], unknown: [], reset: false, enabled_toolsets: [] } });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /応答で確認できません/);
}
{
  const r = await runToggle({
    response: { changed: ['calendar:search'], missing_servers: [], unknown: [], reset: true, enabled_toolsets: [] },
    after: [mcpServer('calendar', { tools: { exclude: ['search'] } })],
  });
  assert.equal(r.result.ok, true);
  assert.match(r.result.message, /再読み込みで変更を確認/);
}
{
  const r = await runToggle({ response: { ok: true }, after: [mcpServer('calendar', { tools: { exclude: ['search'] } })] });
  assert.equal(r.result.ok, true);
  assert.match(r.result.message, /再読み込みで変更を確認/);
}
{
  const r = await runToggle({ loadError: true });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /読み込めない/);
  assert.equal(r.writes.length, 0);
  assert.equal(r.loads, 1);
}
{
  const r = await runToggle({ failAfter: true });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /確認できない/);
  assert.equal(r.writes.length, 1);
  assert.equal(r.loads, 2);
}
{
  const r = await runToggle({ after: [] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /変更後のサーバー/);
}
{
  const r = await runToggle({ after: [mcpServer('calendar', { tools: { include: ['search'] } })] });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /include/);
}
{
  const r = await runToggle({
    servers: [mcpServer('calendar', { tools: { exclude: ['create'] } })],
    after: [mcpServer('calendar', { tools: { exclude: ['search', 'other'] } })],
  });
  assert.equal(r.result.ok, false);
  assert.match(r.result.message, /ほかのツール/);
}

// app reconnect target selection: only failed/expired/revoked/inactive; pending is in progress, not a warning target
const accountRow = (id: string, status: ConnectorAccountRow['status'], extra: Partial<ConnectorAccountRow> = {}): ConnectorAccountRow => ({
  connection_id: id, connector: 'notion', status, label: id, active: status === 'active',
  created_at: '2026-12-09T00:00:00Z', updated_at: '2026-12-09T00:00:00Z', ...extra,
});
for (const status of ['failed', 'expired', 'revoked', 'inactive'] as const) {
  assert.equal(accountNeedsReconnect(status), true, status);
}
for (const status of ['active', 'pending', null, undefined] as const) {
  assert.equal(accountNeedsReconnect(status), false, String(status));
}
const reconnectable = [
  accountRow('active-1', 'active'), accountRow('pending-1', 'pending'), accountRow('failed-1', 'failed'),
  accountRow('expired-1', 'expired'), accountRow('revoked-1', 'revoked'), accountRow('inactive-1', 'inactive'),
];
assert.deepEqual(reconnectAccounts(reconnectable).map((a) => a.connection_id), ['failed-1', 'expired-1', 'revoked-1', 'inactive-1']);
assert.deepEqual(reconnectAccounts([accountRow('pending-1', 'pending'), accountRow('active-1', 'active')]), []);

// connect start options: first/add vs connect vs reconnect; an accountless reconnect still sends reconnect:true, no id
assert.deepEqual(appConnectStartOptions({ kind: 'add', alias: 'work' }), { address: { alias: 'work' } });
assert.deepEqual(appConnectStartOptions({ kind: 'connect' }), {});
assert.deepEqual(appConnectStartOptions({ kind: 'reconnect', account: accountRow('failed-1', 'failed', { alias: 'work' }) }), {
  reconnect: true, address: { connectionId: 'failed-1' },
});
assert.deepEqual(appConnectStartOptions({ kind: 'reconnect', account: null }), { reconnect: true });
assert.equal('address' in appConnectStartOptions({ kind: 'reconnect', account: null }), false);
assert.equal('reconnect' in appConnectStartOptions({ kind: 'connect' }), false);

// MCP tool-off / delete copy names the connected launch profile, not every agent everywhere
const mcpOff = mcpToolOffText('default');
assert.ok(mcpOff.includes('接続先の起動プロファイル「default」'));
assert.ok(!mcpOff.includes('どのエージェントも'));
assert.ok(mcpOff.includes('次の会話から反映'));
const mcpDel = mcpDeleteConfirmText('research');
assert.ok(mcpDel.includes('プロファイル「research」'));
assert.ok(!mcpDel.includes('どのエージェントも'));

console.log('test-connector-ui: ok');
