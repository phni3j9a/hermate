// bun poc/test-hub-home.ts — Hub summary logic: section destinations, usage meters, connection warnings and
// manager wording, driven by the real connectors / rate-limit normalizers.
import assert from 'node:assert/strict';
import { joinApps } from '../src/hermes/connectors/connectors-format';
import type { ConnectorAccountRow, ConnectorCatalogRow, ConnectorRow, McpServerRuntimeRow, McpServerSummary } from '../src/hermes/vendor/gateway-contract.generated';
import { HUB_SECTION_IDS } from '../src/navigation/hub-layout';
import { normalizeProviders } from '../src/features/rate-limits/logic';
import { meterColorIndex, richBarColors } from '../src/features/rate-limits/colors';
import { THEMES } from '../src/theme/tokens';
import {
  HUB_SECTION_LINK, hubConnectionSummary, hubLimitMeters, hubManagerLabel, hubResetLabel,
} from '../src/features/hub/home-model';

// ---------------------------------------------------------------- section destinations
assert.deepEqual(Object.keys(HUB_SECTION_LINK).sort(), [...HUB_SECTION_IDS].sort());
assert.deepEqual(HUB_SECTION_LINK, {
  limits: { kind: 'feature', feature: 'limits' },
  connect: { kind: 'feature', feature: 'connect' },
  vault: { kind: 'root', route: 'Vault' },
  brains: { kind: 'root', route: 'Providers' },
  app: { kind: 'feature', feature: 'setup' },
});

// ---------------------------------------------------------------- usage meters: first two focus windows of the current provider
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
    { name: 'Other', slug: 'other', usage: { windows: [{ label: 'Session', used_percent: 10, resets_at: iso(60) }] } },
  ],
}, now);
const meters = hubLimitMeters(providers, now);
assert.equal(meters.length, 2);
const sessionIndex = meterColorIndex('moon-demo', { scope: 'account', label: 'Session' });
const weeklyIndex = meterColorIndex('moon-demo', { scope: 'account', label: 'Weekly' });
assert.notEqual(sessionIndex, weeklyIndex);
assert.deepEqual(meters.map((m) => [m.provider, m.label, m.percent, m.low, m.colorIndex]), [
  ['Moon Demo', 'Session', 39, false, sessionIndex],
  ['Moon Demo', 'Weekly', 57, false, weeklyIndex],
]);
assert.equal(meters[0].reset, '2時間10分後にリセット');
assert.equal(meters[1].reset, '3日7時間後にリセット');
assert.equal(meters[0].key.startsWith('moon-demo:'), true);
assert.notEqual(meters[0].key, meters[1].key);
// Colours follow the provider/window identity, not the list position: sorting or filtering providers keeps them.
const reordered = hubLimitMeters([...providers].reverse(), now);
const moonSession = reordered.find((m) => m.provider === 'Moon Demo' && m.label === 'Session');
assert.equal(moonSession?.colorIndex, sessionIndex);
const otherSession = reordered.find((m) => m.provider === 'Other' && m.label === 'Session');
assert.equal(otherSession?.colorIndex, meterColorIndex('other', { scope: 'account', label: 'Session' }));
assert.deepEqual(hubLimitMeters([providers[0]], now).map((m) => [m.label, m.colorIndex]), [['Session', sessionIndex], ['Weekly', weeklyIndex]]);
// Window label case / whitespace does not change the shared colour.
assert.equal(meterColorIndex('moon-demo', { scope: 'account', label: ' session ' }), sessionIndex);
// no resets_at and a low window
const low = normalizeProviders({ provider: 'low', providers: [
  { name: 'Low', slug: 'low', usage: { windows: [{ label: 'Today', used_percent: 85, resets_at: null }] } },
] }, now);
const [lowMeter] = hubLimitMeters(low, now);
assert.equal(lowMeter.percent, 15);
assert.equal(lowMeter.low, true);
assert.equal(lowMeter.reset, 'リセット時刻は不明');
// Under 20% uses the warning fill in both themes (not an agent palette colour).
for (const theme of Object.values(THEMES)) {
  assert.equal(richBarColors(theme, lowMeter.percent, lowMeter.colorIndex).fill, theme.warn);
  assert.notEqual(richBarColors(theme, meters[0].percent, meters[0].colorIndex).fill, theme.warn);
}
// the first provider with windows is used when earlier entries have none
const firstEmpty = [{ ...providers[1], slug: 'empty', windows: [], accounts: [] }, providers[1]];
assert.deepEqual(hubLimitMeters(firstEmpty, now).map((m) => m.provider), ['Other']);
assert.deepEqual(hubLimitMeters([], now), []);
assert.deepEqual(hubLimitMeters([...low, ...providers], now).map(m => m.provider), ['Low', 'Moon Demo']);
// reset wording
assert.equal(hubResetLabel(now + 30_000, now), 'まもなく更新');
assert.equal(hubResetLabel(now - 1_000, now), '更新待ち');
assert.equal(hubResetLabel(now + 30 * 60_000, now), '30分後にリセット');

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
const summary = hubConnectionSummary({ available: true, items }, mcp);
assert.deepEqual(summary.apps.map((a) => [a.slug, a.attention, a.status, a.caption]), [
  ['gmail', false, '接続済み · 2 アカウント', null],
  ['notion', true, 'アクセスの期限切れ', 'アクセスの期限切れ'],
  ['slack', false, 'ブラウザでの許可を待っています', null],
]);
// notion (expired) + shop (auth) + broken (failed); connected apps and pending do not count
assert.equal(summary.attention, 3);
// A disabled app can still have accounts on file but is not an active connection.
assert.deepEqual(hubConnectionSummary({ available: true, items: [{ ...items[0], phase: 'off' }] }, null).apps, []);
// hosted connectors unavailable: no app tiles, MCP attention still counted
assert.deepEqual(hubConnectionSummary({ available: false, items }, mcp), { apps: [], attention: 2 });
assert.deepEqual(hubConnectionSummary({ available: true, items: [] }, null), { apps: [], attention: 0 });
assert.deepEqual(hubConnectionSummary(null, null), { apps: [], attention: 0 });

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

console.log('OK: 管理画面のサマリー（利用枠・連携・保管庫・行き先）');
