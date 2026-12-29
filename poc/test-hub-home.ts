// bun poc/test-hub-home.ts — 管理's summary logic: the pinned usage gauges, the connected apps and MCP servers, and
// manager wording, driven by the real connectors / rate-limit normalizers.
import assert from 'node:assert/strict';
import { joinApps } from '../src/hermes/connectors/connectors-format';
import type { ConnectorAccountRow, ConnectorCatalogRow, ConnectorRow, McpServerRuntimeRow, McpServerSummary } from '../src/hermes/vendor/gateway-contract.generated';
import { normalizeProviders } from '../src/features/rate-limits/logic';
import { meterColorIndex, richBarColors } from '../src/features/rate-limits/colors';
import { THEMES } from '../src/theme/tokens';
import { hubLimitGroups, hubLinks, hubManagerLabel } from '../src/features/hub/home-model';

// ---------------------------------------------------------------- usage: the pinned gauges under their provider
const now = Date.UTC(2026, 4, 1, 9, 0, 0);
const iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const providers = normalizeProviders({
  provider: 'moon-demo',
  providers: [
    { name: 'Moon Demo', slug: 'moon-demo', is_current: true, usage: { windows: [
      { label: 'Session', used_percent: 61, resets_at: iso(130) },
      { label: 'Weekly', used_percent: 43, resets_at: iso(4740) },
      { label: 'Opus week', scope: 'model', used_percent: 90, resets_at: iso(960) },
    ] } },
    { name: 'Other', slug: 'other', usage: { accounts: [
      { id: 'a', label: '仕事', state: 'ready', windows: [{ label: 'Session', used_percent: 10, resets_at: iso(60) }] },
      { id: 'b', label: '家', state: 'ready', windows: [{ label: 'Session', used_percent: 30, resets_at: null }] },
    ] } },
  ],
}, now);
const index = (slug: string, label: string, scope: 'account' | 'model' = 'account') => meterColorIndex(slug, { scope, label });
const usual = hubLimitGroups(providers, null, now);
assert.deepEqual(usual.map((g) => [g.slug, g.name, g.inUse]), [['moon-demo', 'Moon Demo', true]]);
assert.deepEqual(usual[0].meters.map((m) => [m.label, m.percent, m.reset, m.colorIndex]), [
  ['Session', 39, '2時間10分後にリセット', index('moon-demo', 'Session')],
  ['Opus week', 10, '16時間後にリセット', index('moon-demo', 'Opus week', 'model')],
]);
// two providers: one group each, and a pool's gauge names its account
const pins = [
  { slug: 'other', accountId: 'b', label: 'Session', scope: 'account' as const },
  { slug: 'moon-demo', accountId: null, label: 'Weekly', scope: 'account' as const },
];
const mixed = hubLimitGroups(providers, pins, now);
assert.deepEqual(mixed.map((g) => [g.name, g.inUse, g.meters.map((m) => [m.label, m.reset])]), [
  ['Moon Demo', true, [['Weekly', '3日7時間後にリセット']]],
  ['Other', false, [['Session · 家', 'リセット時刻は不明']]],
]);
assert.notEqual(mixed[0].meters[0].key, mixed[1].meters[0].key);
assert.deepEqual(hubLimitGroups(providers, [], now), [], 'no pins, no gauges');
assert.deepEqual(hubLimitGroups([], null, now), []);
// Colours follow the provider/window identity, not the list position.
assert.equal(hubLimitGroups([...providers].reverse(), pins, now).find((g) => g.slug === 'moon-demo')!.meters[0].colorIndex, index('moon-demo', 'Weekly'));
assert.equal(index('moon-demo', ' session '), index('moon-demo', 'Session'));
// Under 20% uses the warning fill in both themes (not an agent palette colour).
for (const theme of Object.values(THEMES)) {
  const [high, low] = usual[0].meters;
  assert.equal(richBarColors(theme, low.percent, low.colorIndex).fill, theme.warn);
  assert.notEqual(richBarColors(theme, high.percent, high.colorIndex).fill, theme.warn);
}

// ---------------------------------------------------------------- connected apps + attention count (apps and MCP)
const catalog: ConnectorCatalogRow[] = [
  { slug: 'gmail', name: 'Gmail', description: 'Mail', category: 'Communication' },
  { slug: 'notion', name: 'Notion', description: 'Docs', category: 'Files and docs' },
  { slug: 'slack', name: 'Slack', description: 'Chat', category: 'Communication' },
  { slug: 'demo-mail', name: '月面メール', description: '架空の連絡先', category: '連絡' },
];
const connector = (name: string, connected: boolean, status: ConnectorRow['connection_status']): ConnectorRow =>
  ({ connector: name, enabled: true, connected, connection_status: status, status_reason: null, gateway_disabled_tools: [] });
const account = (id: string, name: string, status: ConnectorAccountRow['status']): ConnectorAccountRow =>
  ({ connection_id: id, connector: name, status, label: id, alias: id, active: true, created_at: '', updated_at: '' });
const items = joinApps(catalog, [
  connector('gmail', true, 'active'), connector('notion', true, 'expired'), connector('slack', true, 'pending'),
], [account('work', 'gmail', 'active'), account('home', 'gmail', 'active'), account('notes', 'notion', 'expired')]);
const mcpServer = (name: string, patch: Partial<McpServerSummary> = {}): McpServerSummary =>
  ({ name, transport: 'http', args: [], env: [], enabled: true, source: 'config', ...patch });
const mcpRuntime = (name: string, status: McpServerRuntimeRow['status'], patch: Partial<McpServerRuntimeRow> = {}): McpServerRuntimeRow =>
  ({ name, transport: 'http', tools: 0, connected: status === 'connected', disabled: false, status, source: 'config', ...patch });
const mcp = {
  servers: [mcpServer('telescope'), mcpServer('shop', { auth: 'oauth', oauth_tokens_present: false }), mcpServer('broken')],
  runtime: {
    telescope: mcpRuntime('telescope', 'connected', { tools: 4 }),
    shop: mcpRuntime('shop', 'configured', { needs_auth: true }),
    broken: mcpRuntime('broken', 'failed'),
  },
};
const links = hubLinks({ available: true, items }, mcp);
assert.deepEqual(links.map((l) => [l.kind, l.id, l.name, l.attention]), [
  ['app', 'gmail', 'Gmail', false], ['app', 'notion', 'Notion', true], ['app', 'slack', 'Slack', false],
  ['mcp', 'telescope', 'telescope', false], ['mcp', 'shop', 'shop', true], ['mcp', 'broken', 'broken', true],
]);
assert.deepEqual(links.slice(0, 3).map((l) => l.status), ['接続済み · 2 アカウント', 'アクセスの期限切れ', 'ブラウザでの許可を待っています']);
assert.ok(links.every((l) => l.status), 'every tile says how it is');
// A disabled app can still have accounts on file but is not an active connection.
assert.deepEqual(hubLinks({ available: true, items: [{ ...items[0], phase: 'off' }] }, null), []);
// hosted connectors unavailable: no app tiles, the MCP servers still show
assert.deepEqual(hubLinks({ available: false, items }, mcp).map((l) => l.kind), ['mcp', 'mcp', 'mcp']);
assert.deepEqual(hubLinks(null, null), []);

// ---------------------------------------------------------------- password manager wording
const source = (name: string, state: 'ready' | 'locked' | 'unlocked' | 'off' | 'missing', external: boolean) =>
  ({ name, displayName: name, state, external });
const local = source('local', 'ready', false);
assert.equal(hubManagerLabel(null), null);
assert.equal(hubManagerLabel([local]), '未設定');
assert.equal(hubManagerLabel([local, source('onepassword', 'locked', true)]), 'ロック中');
assert.equal(hubManagerLabel([local, source('onepassword', 'locked', true), source('bitwarden', 'unlocked', true)]), '1つ解除中');
assert.equal(hubManagerLabel([source('onepassword', 'unlocked', true), source('bitwarden', 'unlocked', true)]), '2つ解除中');
assert.equal(hubManagerLabel([source('browser', 'ready', true)]), '使えます');
assert.equal(hubManagerLabel([source('bitwarden', 'missing', true)]), '未設定');
assert.equal(hubManagerLabel([source('bitwarden', 'off', true)]), '使いません');

console.log('OK: 管理画面のサマリー（利用枠・連携・保管庫）');
