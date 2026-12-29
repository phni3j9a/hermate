// bun poc/test-plugins.ts — Issue #292 Plugins management: profile-explicit API/guard, canonical-key rows,
// inspect/consent/update/scan rules, non-secret settings, restart guidance, error classification and DemoBackend.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { HermesClient, TEST_PROFILE } from '../src/hermes/transport/client';
import { UnsafeProfileTargetError } from '../src/hermes/transport/profile-guard';
import {
  checkPlugins, getPluginAutoUpdate, inspectPlugin, installPlugin, listPlugins, lookupCatalogPlugin,
  pluginFailureOf, pluginProfile, removePlugin, savePluginSettings, setPluginAutoUpdate, togglePlugin,
  updateAllPlugins, updatePlugin, PluginInputError, PLUGIN_LONG_TIMEOUT_MS,
  type PluginInstallRequest, type PluginsClient,
} from '../src/hermes/plugins/plugins-api';
import { GatewayTransportError } from '../src/hermes/vendor/gateway-failure';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';
import type {
  AgentPluginRow, PluginCheckRow, PluginsManageResult, PluginSettingField,
} from '../src/hermes/vendor/gateway-contract.generated';
import {
  capabilityConsentFromInspection, catalogLookupProblem, checkSummary, deltaLinesOf, describePluginInspection,
  duplicatePluginNames, editableSettingFields, filterPluginRows, initialSettingsDraft, installRequestFromInspection,
  installUncertainNote, interpretPluginUpdateResult, isRegularPluginKey, isRemovablePlugin, normalizePluginRows,
  patchRawPluginEnabled, pluginInstallDirMatchesKey, pluginInstallLocationProblem, pluginInstallProblem,
  pluginMetaLabel, pluginRowAccessibilityLabel, pluginSourceLabel, pluginSummary, pluginUpdateInspectionProblem,
  pluginUpdatePlan, removeRawPlugin, replaceRawPlugin, restartNoticeFor, samePluginSha, scanFindingLines,
  secretSettingCount, updatePluginRestart, validatePluginSourceInput, validateSettingsDraft,
  PLUGIN_FILTERS, type PluginRowView,
} from '../src/features/plugins/plugins-logic';
import { DemoBackend } from '../src/hermes/demo/backend';

const eq = assert.equal, deep = assert.deepEqual, match = assert.match, rejects = assert.rejects;
const sha = (ch: string) => ch.repeat(40);
const storage = { load: async () => null, save: async () => {}, clear: async () => {} };

// ---------------------------------------------------------------- API profile targeting & writeRpc guard
assert.throws(() => pluginProfile(undefined as never), UnsafeProfileTargetError);
assert.throws(() => pluginProfile(null as never), UnsafeProfileTargetError);
eq(pluginProfile('  research-bot  '), 'research-bot');
for (const alias of ['', '   ', 'current', ' CURRENT ']) {
  assert.throws(() => pluginProfile(alias), (error: unknown) => error instanceof UnsafeProfileTargetError, alias);
}

type Call = { method: string; params: Record<string, unknown>; timeout?: number };
const calls: Call[] = [];
let answer: (method: string, params: Record<string, unknown>) => unknown = () => ({ plugins: [] });
const spy: PluginsClient = {
  getSnapshot: () => ({ kind: 'hermes' }),
  writeRpc: async <T,>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number) => {
    calls.push({ method, params, timeout: timeoutMs });
    return answer(method, params) as T;
  },
};
const reset = (next: typeof answer = () => ({ plugins: [] })) => { calls.length = 0; answer = next; };
const last = () => calls[calls.length - 1]!;
const ALLOWED_KEYS: Record<string, string[]> = {
  list: ['action', 'profile'],
  toggle: ['action', 'key', 'enable', 'profile'],
  inspect: ['action', 'identifier', 'catalog_name', 'profile'],
  install: ['action', 'identifier', 'catalog_name', 'inspected_sha', 'capability_consent', 'enable', 'profile'],
  update: ['action', 'name', 'accept_capabilities', 'profile'],
  remove: ['action', 'name', 'profile'],
  settings: ['action', 'key', 'values', 'profile'],
  check: ['action', 'profile'],
  update_all: ['action', 'profile'],
  auto_update: ['action', 'enable', 'profile'],
};
function assertSafeCall(call: Call) {
  const action = call.method === 'plugins.manage' ? String(call.params.action) : 'lookup';
  const allowed = action === 'lookup' ? ['name', 'profile'] : ALLOWED_KEYS[action]!;
  for (const key of Object.keys(call.params)) {
    assert.ok(allowed.includes(key), `${action}: unexpected param ${key}`);
  }
  assert.equal('force' in call.params, false, `${action} never sends force`);
  assert.equal('ref' in call.params, false, `${action} never sends ref`);
  assert.ok(typeof call.params.profile === 'string' && call.params.profile.length > 0, `${action} names its profile explicitly`);
}

reset(() => ({ plugins: [] }));
await listPlugins(spy, 'research');
eq(last().method, 'plugins.manage');
deep(last().params, { action: 'list', profile: 'research' });
assertSafeCall(last());

reset(() => ({ ok: true }));
await togglePlugin(spy, 'research', 'image_gen/fal', true);
deep(last().params, { action: 'toggle', key: 'image_gen/fal', enable: true, profile: 'research' });
assertSafeCall(last());

reset(() => ({ ok: true }));
await inspectPlugin(spy, 'research', { kind: 'catalog', catalogName: ' moon-notes ' });
deep(last().params, { action: 'inspect', catalog_name: 'moon-notes', profile: 'research' });
eq(last().timeout, PLUGIN_LONG_TIMEOUT_MS);
assertSafeCall(last());
await inspectPlugin(spy, 'research', { kind: 'identifier', identifier: ' https://example.invalid/toolbox ' });
deep(last().params, { action: 'inspect', identifier: 'https://example.invalid/toolbox', profile: 'research' });
assertSafeCall(last());

reset(() => ({ ok: true }));
const reviewedSha = sha('b');
const consent = { sha: reviewedSha, hash: sha('h') };
await installPlugin(spy, 'research', {
  source: { kind: 'catalog', catalogName: 'moon-notes' }, inspectedSha: reviewedSha, capabilityConsent: consent,
});
deep(last().params, {
  action: 'install', catalog_name: 'moon-notes', inspected_sha: reviewedSha, capability_consent: consent,
  enable: true, profile: 'research',
});
eq(last().timeout, PLUGIN_LONG_TIMEOUT_MS);
assertSafeCall(last());
await installPlugin(spy, 'research', {
  source: { kind: 'identifier', identifier: 'https://example.invalid/toolbox' }, inspectedSha: reviewedSha,
});
deep(last().params, {
  action: 'install', identifier: 'https://example.invalid/toolbox', inspected_sha: reviewedSha,
  enable: true, profile: 'research',
});
assert.equal('capability_consent' in last().params, false);
assertSafeCall(last());

reset(() => ({ ok: true }));
await removePlugin(spy, 'research', 'orbit-notes');
deep(last().params, { action: 'remove', name: 'orbit-notes', profile: 'research' });
assertSafeCall(last());

reset(() => ({ ok: true }));
await updatePlugin(spy, 'research', 'orbit-notes');
deep(last().params, { action: 'update', name: 'orbit-notes', profile: 'research' });
eq(last().timeout, PLUGIN_LONG_TIMEOUT_MS);
assertSafeCall(last());
await updatePlugin(spy, 'research', 'orbit-notes', { acceptCapabilities: true });
deep(last().params, { action: 'update', name: 'orbit-notes', accept_capabilities: true, profile: 'research' });
assertSafeCall(last());

reset(() => ({ ok: true }));
await savePluginSettings(spy, 'research', 'moon-notes', { retries: 5 });
deep(last().params, { action: 'settings', key: 'moon-notes', values: { retries: 5 }, profile: 'research' });
assertSafeCall(last());

reset(() => ({ check_results: [], plugins: [] }));
await checkPlugins(spy, 'research');
deep(last().params, { action: 'check', profile: 'research' });
eq(last().timeout, PLUGIN_LONG_TIMEOUT_MS);
assertSafeCall(last());

reset(() => ({ results: [] }));
await updateAllPlugins(spy, 'research');
deep(last().params, { action: 'update_all', profile: 'research' });
eq(last().timeout, PLUGIN_LONG_TIMEOUT_MS);
assertSafeCall(last());

reset(() => ({ auto_apply: false, check_hours: 6 }));
deep(await getPluginAutoUpdate(spy, 'research'), { auto_apply: false, check_hours: 6 });
deep(last().params, { action: 'auto_update', profile: 'research' });
assertSafeCall(last());
await setPluginAutoUpdate(spy, 'research', false);
deep(last().params, { action: 'auto_update', enable: false, profile: 'research' });
assertSafeCall(last());

reset(() => ({ status: 'found', entry: { name: 'moon-notes', repo: 'https://example.invalid/moon-notes', sha: reviewedSha, subdir: '', tier: 'community' } }));
deep(await lookupCatalogPlugin(spy, 'research', ' moon-notes '), {
  status: 'found', entry: { name: 'moon-notes', repo: 'https://example.invalid/moon-notes', sha: reviewedSha, subdir: '', tier: 'community' },
});
eq(last().method, 'plugins.catalog.lookup');
deep(last().params, { name: 'moon-notes', profile: 'research' });
eq(last().timeout, PLUGIN_LONG_TIMEOUT_MS);
assertSafeCall(last());

// Invalid inputs stop before any request.
const noCalls = async (run: () => unknown, pattern: RegExp) => {
  const before = calls.length;
  await rejects((async () => run())(), (error: unknown) => {
    assert.ok(error instanceof PluginInputError, String(error));
    match((error as Error).message, pattern);
    return true;
  });
  eq(calls.length, before, 'invalid input must not reach the gateway');
};
await noCalls(() => togglePlugin(spy, 'research', '   ', true), /特定/);
await noCalls(() => inspectPlugin(spy, 'research', { kind: 'catalog', catalogName: '  ' }), /カタログ名/);
await noCalls(() => inspectPlugin(spy, 'research', { kind: 'identifier', identifier: ' ' }), /識別子/);
await noCalls(() => installPlugin(spy, 'research', { source: { kind: 'catalog', catalogName: 'x' }, inspectedSha: 'abc' }), /SHA/);
await noCalls(() => installPlugin(spy, 'research', { source: { kind: 'catalog', catalogName: 'x' }, inspectedSha: reviewedSha, capabilityConsent: { sha: sha('c'), hash: sha('h') } }), /同意内容/);
await noCalls(() => installPlugin(spy, 'research', { source: { kind: 'catalog', catalogName: 'x' }, inspectedSha: reviewedSha, capabilityConsent: { sha: reviewedSha, hash: ' ' } }), /同意内容/);
await noCalls(() => removePlugin(spy, 'research', ''), /特定/);
await noCalls(() => updatePlugin(spy, 'research', '  '), /特定/);
await noCalls(() => savePluginSettings(spy, 'research', 'x', [] as unknown as Record<string, unknown>), /設定/);
await noCalls(() => lookupCatalogPlugin(spy, 'research', '  '), /カタログ名/);
eq(pluginProfile('x'), 'x');

// Real HermesClient guards: plugins.manage is writeRpc-only and TEST_PROFILE_ONLY blocks other profiles.
{
  const rpcCalls: Call[] = [];
  const rpc = { request: async (method: string, params: Record<string, unknown>) => { rpcCalls.push({ method, params }); return { plugins: [] }; } };
  const client = new HermesClient({ storage });
  Object.assign(client as unknown as Record<string, unknown>, {
    rpc, snap: { ...client.getSnapshot(), state: 'connected', writable: true },
  });
  const guarded = new HermesClient({ storage, testProfileOnly: true });
  Object.assign(guarded as unknown as Record<string, unknown>, {
    rpc, snap: { ...guarded.getSnapshot(), state: 'connected', writable: true },
  });
  await listPlugins(client, 'research');
  deep(rpcCalls.at(-1), { method: 'plugins.manage', params: { action: 'list', profile: 'research' } });
  await rejects(listPlugins(guarded, 'research'), /Test authority required/);
  eq(rpcCalls.length, 1, 'guarded call never reached the gateway');
  await listPlugins(guarded, TEST_PROFILE);
  deep(rpcCalls.at(-1), { method: 'plugins.manage', params: { action: 'list', profile: TEST_PROFILE } });
  // All other calls are guarded the same way (writeRpc), never readRpc.
  await rejects(togglePlugin(guarded, 'research', 'k', true), /Test authority required/);
  await rejects(checkPlugins(guarded, 'research'), /Test authority required/);
  await rejects(lookupCatalogPlugin(guarded, 'research', 'moon-notes'), /Test authority required/);
  eq(rpcCalls.length, 2, 'no guarded write reached the gateway');
  Object.assign(client, { snap: { ...client.getSnapshot(), kind: 'nanohermes' } });
  const unsupported = (error: unknown) => pluginFailureOf(error).kind === 'unsupported';
  assert.throws(() => updatePlugin(client, 'research', 'plugin'), unsupported);
  assert.throws(() => lookupCatalogPlugin(client, 'research', 'moon-notes'), unsupported);
  eq(rpcCalls.length, 2, 'a late runtime nanoHermes signal stops plugin calls');
  assert.throws(() => listPlugins(client, 'current'), (error: unknown) => error instanceof UnsafeProfileTargetError);
}

// ---------------------------------------------------------------- error classification
const fail = (error: unknown) => pluginFailureOf(error);
eq(fail(new JsonRpcGatewayError('missing', { code: -32601 })).kind, 'unsupported');
eq(fail(new JsonRpcGatewayError('unknown action', { code: 4017 })).kind, 'unsupported');
eq(fail(new JsonRpcGatewayError('bad params', { code: 4000 })).kind, 'unsupported');
eq(fail(new JsonRpcGatewayError('bad input', { code: 4019 })).kind, 'invalid');
eq(fail(new JsonRpcGatewayError('ghost', { code: 4064 })).kind, 'not_found');
eq(fail(new JsonRpcGatewayError('missing', { code: 4020 })).kind, 'not_found');
match(fail(new JsonRpcGatewayError('Bundled plugins cannot be removed from the dashboard.', { code: 5026 })).message, /同梱/);
match(fail(new JsonRpcGatewayError('Plugin is pinned', { code: 4021 })).message, /固定版/);
eq(fail(new JsonRpcGatewayError('moved', { code: 5026, data: { reason: 'source_moved' } })).kind, 'source_moved');
eq(fail(new JsonRpcGatewayError('exists', { code: 5026, data: { reason: 'exists' } })).kind, 'exists');
eq(fail(new JsonRpcGatewayError('source moved', { code: 5026 })).kind, 'refused', 'untrusted server text must not trigger a new request');
eq(fail(new JsonRpcGatewayError('403', { code: 403 })).kind, 'auth');
eq(fail(Error('Not connected')).kind, 'temporary');
eq(fail(Error('Test authority required')).kind, 'auth');
eq(fail(Error('No HTTP session')).kind, 'auth');
eq(fail(Object.assign(Error('http'), { status: 401 })).kind, 'auth');
eq(fail(Object.assign(Error('http'), { status: 403 })).kind, 'auth');
const timedOut = fail(new GatewayTransportError('no_reply', 'request timed out after 120s: plugins.manage'));
eq(timedOut.kind, 'temporary');
match(timedOut.message, /時間内に応答/);
eq(fail(new GatewayTransportError('disconnected', 'WebSocket closed')).kind, 'temporary');
eq(fail(Object.assign(Error('busy'), { status: 503 })).kind, 'temporary');
eq(fail(new UnsafeProfileTargetError('current')).kind, 'profile');
eq(fail(new PluginInputError('入力')).kind, 'invalid');
eq(fail(Error('デモモードでは利用できません')).kind, 'unsupported');
eq(fail(Error('何かが起きました')).kind, 'other');
eq(fail(Error('boom')).kind, 'other');

// ---------------------------------------------------------------- rows: key priority, enabled aggregation, filters
const schema: PluginSettingField[] = [
  { key: 'retries', type: 'number', label: '再試行', description: '', required: false, value: 2, default: 3 },
  { key: 'mode', type: 'enum', label: 'モード', description: '', required: true, choices: ['fast', 'careful'], value: 'careful' },
  { key: 'api_key', type: 'secret', label: 'キー', description: '', required: false, env: 'TEST_KEY', has_value: true },
  { key: 'verbose', type: 'boolean', label: 'ログ', description: '', required: false, value: false },
  { key: 'tags', type: 'json', label: 'タグ', description: '', required: false, value: ['moon', 'note'] },
  { key: 'api_url', type: 'string', label: 'URL', description: '', required: false, value: 'https://example.invalid', default: 'https://default.invalid' },
];
const wireRow = (over: Partial<AgentPluginRow> & { name: string }): AgentPluginRow => {
  const key = typeof over.key === 'string' && over.key.trim() ? over.key.trim() : over.name;
  return {
    key: '', version: '1.0.0', description: '説明', source: 'bundled', status: 'enabled', portable: false,
    install_dir: `/home/server/.hermes/plugins/${key}`, has_desktop_half: false, servers: [], ...over,
  };
};
const sample: PluginsManageResult = {
  user_count: 4, bundled_count: 2,
  plugins: [
    wireRow({ name: 'image_gen/fal', key: 'image_gen/fal', status: 'enabled' }),
    wireRow({ name: 'image_gen/fal', key: 'video_gen/fal', status: 'disabled', version: '0.9.0', source: 'user', update_available: true }),
    wireRow({ name: 'moon-notes', key: 'moon-notes', status: 'enabled', source: 'user', description: 'ノート', settings_schema: schema, installed_source: 'https://example.invalid/moon-notes', catalog_name: 'moon-notes', update_available: true, update_target: sha('b') }),
    wireRow({ name: 'legacy', key: undefined as unknown as string, status: 'not enabled', source: 'bundled' }),
    wireRow({ name: 'field-journal', key: 'field-journal', status: 'disabled', source: 'git', pinned_sha: sha('1') }),
    wireRow({ name: 'pkg', key: 'pkg', status: 'enabled', source: 'entrypoint' }),
  ],
};
const rows = normalizePluginRows(sample);
eq(rows.length, 6);
eq(rows[0]!.key, 'image_gen/fal');
eq(rows[1]!.key, 'video_gen/fal');
eq(rows[1]!.enabled, false, 'disabled is off');
eq(rows[0]!.enabled, true);
eq(rows[3]!.key, null);
eq(rows[3]!.enabled, false, '"not enabled" is not counted as enabled');
eq(rows[3]!.id, 'legacy:3');
eq(rows[4]!.pinnedSha, sha('1'));
eq(rows[2]!.settingsSchema.length, 6);
deep(pluginSummary(rows), { total: 6, enabled: 3, user: 3, updates: 2 });
// only status === 'enabled' counts
const mixed = normalizePluginRows({ plugins: [
  wireRow({ name: 'a', key: 'a', status: 'enabled' }),
  wireRow({ name: 'b', key: 'b', status: 'disabled' }),
  wireRow({ name: 'c', key: 'c', status: 'not enabled' }),
] });
deep(pluginSummary(mixed), { total: 3, enabled: 1, user: 0, updates: 0 });
deep([...duplicatePluginNames(rows)], ['image_gen/fal']);
for (const [raw, expected] of [['bundled', '同梱'], ['user', 'ユーザー追加'], ['git', 'Git 追加'], ['entrypoint', 'パッケージ'], ['other', 'other']] as const) {
  eq(pluginSourceLabel(raw), expected);
}
eq(pluginMetaLabel({ version: '1.2.0', source: 'bundled' }), '1.2.0 · 同梱');
eq(pluginMetaLabel({ version: '', source: 'user' }), 'ユーザー追加');
eq(isRemovablePlugin(rows[1]!), true);
eq(isRemovablePlugin(rows[0]!), false);
eq(isRemovablePlugin(rows[3]!), false);
eq(isRemovablePlugin(rows[4]!), true);
eq(isRemovablePlugin(rows[5]!), false);
match(pluginRowAccessibilityLabel(rows[1]!), /video_gen\/fal/);
match(pluginRowAccessibilityLabel(rows[1]!), /更新あり/);
// filters & search
deep(PLUGIN_FILTERS.map((f) => f.label), ['すべて', '有効', 'ユーザー追加', '更新あり']);
eq(filterPluginRows(rows, '', 'all').length, 6);
deep(filterPluginRows(rows, '', 'enabled').map((r) => r.key), ['image_gen/fal', 'moon-notes', 'pkg']);
deep(filterPluginRows(rows, '', 'user').map((r) => r.key), ['video_gen/fal', 'moon-notes', 'field-journal']);
deep(filterPluginRows(rows, '', 'updates').map((r) => r.key), ['video_gen/fal', 'moon-notes']);
deep(filterPluginRows(rows, '  FAL ', 'all').map((r) => r.key), ['image_gen/fal', 'video_gen/fal']);
deep(filterPluginRows(rows, 'ノート', 'all').map((r) => r.key), ['moon-notes']);
deep(filterPluginRows(rows, 'moon-notes', 'user').map((r) => r.key), ['moon-notes']);
eq(filterPluginRows(rows, 'legacy', 'enabled').length, 0);
const filteredCopy = filterPluginRows(rows, '', 'all');
filteredCopy.pop();
eq(rows.length, 6, 'filter returns a new list');

// update source selection & guidance
deep(pluginUpdatePlan(rows[2]!), { kind: 'source', source: { kind: 'catalog', catalogName: 'moon-notes' } });
const gitRow = normalizePluginRows({ plugins: [wireRow({ name: 'g', key: 'g', source: 'git', installed_source: 'https://example.invalid/g' })] })[0]!;
deep(pluginUpdatePlan(gitRow), { kind: 'source', source: { kind: 'identifier', identifier: 'https://example.invalid/g' } });
eq(pluginUpdatePlan(rows[4]!).kind, 'blocked');
eq(pluginUpdatePlan(rows[4]!).kind === 'blocked' && pluginUpdatePlan(rows[4]!).reason, 'pinned');
eq(pluginUpdatePlan(rows[0]!).kind === 'blocked' && pluginUpdatePlan(rows[0]!).reason, 'not_user');
eq(pluginUpdatePlan(rows[3]!).kind === 'blocked' && pluginUpdatePlan(rows[3]!).reason, 'legacy');
const noSource = normalizePluginRows({ plugins: [wireRow({ name: 'u', key: 'u', source: 'user' })] })[0]!;
eq(pluginUpdatePlan(noSource).kind === 'blocked' && pluginUpdatePlan(noSource).reason, 'no_source');
const catalogAndGit = normalizePluginRows({ plugins: [wireRow({ name: 'cg', key: 'cg', source: 'git', catalog_name: 'cat', installed_source: 'https://example.invalid/cg' })] })[0]!;
deep(pluginUpdatePlan(catalogAndGit), { kind: 'source', source: { kind: 'catalog', catalogName: 'cat' } });
match(pluginUpdatePlan(rows[4]!).kind === 'blocked' ? pluginUpdatePlan(rows[4]!).message : '', /固定版/);
// A catalog install can also carry --ref pin data: catalog inspect still wins, non-catalog pins stay refused.
for (const source of ['user', 'git'] as const) {
  const catalogPinned = normalizePluginRows({ plugins: [wireRow({
    name: 'cg', key: 'cg', source, catalog_name: 'cat', pinned_sha: sha('1'),
    installed_source: 'https://example.invalid/cg',
  })] })[0]!;
  deep(pluginUpdatePlan(catalogPinned), { kind: 'source', source: { kind: 'catalog', catalogName: 'cat' } }, source);
}
const pinnedUser = normalizePluginRows({ plugins: [wireRow({
  name: 'up', key: 'up', source: 'user', pinned_sha: sha('2'), installed_source: 'https://example.invalid/up',
})] })[0]!;
eq(pluginUpdatePlan(pinnedUser).kind === 'blocked' && pluginUpdatePlan(pinnedUser).reason, 'pinned');

// update/remove only address the same directory when the canonical key exactly matches install_dir's plugins/ suffix.
const located = (over: Partial<AgentPluginRow> & { name: string }) => normalizePluginRows({ plugins: [wireRow(over)] })[0]!;
eq(isRegularPluginKey('moon-notes'), true);
eq(isRegularPluginKey('image_gen/fal'), true);
for (const bad of ['', ' ', 'a/b/c', '/a', 'a/', 'a//b', '../x', 'a/../b', 'a\\b', 'a:b']) {
  eq(isRegularPluginKey(bad), false, JSON.stringify(bad));
}
eq(pluginInstallDirMatchesKey('moon-notes', '/home/server/.hermes/plugins/moon-notes'), true);
eq(pluginInstallDirMatchesKey('image_gen/fal', '/home/server/.hermes/plugins/image_gen/fal'), true);
eq(pluginInstallDirMatchesKey('moon-notes', 'demo/profiles/default/plugins/moon-notes'), true);
eq(pluginInstallDirMatchesKey('image_gen/fal', 'C:\\Users\\server\\.hermes\\plugins\\image_gen\\fal'), true);
eq(pluginInstallDirMatchesKey('moon-notes', '/home/server/.hermes/plugins'), false);
eq(pluginInstallDirMatchesKey('moon-notes', '/home/server/.hermes/other/moon-notes'), false);
eq(pluginInstallDirMatchesKey('moon-notes', ''), false);
eq(pluginInstallDirMatchesKey('moon-notes', '/home/server/.hermes/plugins/moon-notes '), false);
eq(pluginInstallDirMatchesKey('bar', '/home/server/.hermes/plugins/bar\\'), false, 'POSIX directory names must not alias another install');
eq(pluginInstallDirMatchesKey('bar', '\\\\host\\home\\plugins\\bar'), true, 'Windows UNC paths use backslashes');
eq(pluginInstallDirMatchesKey('fal', '/home/server/.hermes/plugins/image_gen/fal'), false);
eq(pluginInstallDirMatchesKey('image_gen/fal', '/home/server/.hermes/plugins/fal'), false);
eq(pluginInstallDirMatchesKey('image_gen/fal', '/home/server/.hermes/plugins/video_gen/fal'), false, 'same-name sibling category must not match');
eq(pluginInstallDirMatchesKey('video_gen/fal', '/home/server/.hermes/plugins/image_gen/fal'), false);
const winFlat = located({
  name: 'moon-notes', key: 'moon-notes', source: 'user', installed_source: 'https://example.invalid/moon-notes',
  install_dir: 'C:\\Users\\server\\.hermes\\plugins\\moon-notes',
});
deep(pluginUpdatePlan(winFlat), { kind: 'source', source: { kind: 'identifier', identifier: 'https://example.invalid/moon-notes' } });
eq(isRemovablePlugin(winFlat), true);
const winNested = located({
  name: 'fal', key: 'image_gen/fal', source: 'user', installed_source: 'https://example.invalid/fal',
  install_dir: 'C:\\Users\\server\\.hermes\\plugins\\image_gen\\fal',
});
deep(pluginUpdatePlan(winNested), { kind: 'source', source: { kind: 'identifier', identifier: 'https://example.invalid/fal' } });
eq(isRemovablePlugin(winNested), true);
for (const over of [
  { name: 'moon-notes', key: 'moon-notes', source: 'user', install_dir: '/home/server/.hermes/plugins/other', installed_source: 'https://example.invalid/moon-notes' },
  { name: 'moon-notes', key: 'moon-notes', source: 'user', install_dir: '', installed_source: 'https://example.invalid/moon-notes' },
  { name: 'moon-notes', key: 'moon-notes', source: 'user', install_dir: '   ', installed_source: 'https://example.invalid/moon-notes' },
  { name: 'fal', key: 'image_gen/fal', source: 'user', install_dir: '/home/server/.hermes/plugins/video_gen/fal', installed_source: 'https://example.invalid/fal' },
  { name: 'deep', key: 'a/b/c', source: 'user', install_dir: '/home/server/.hermes/plugins/a/b/c', installed_source: 'https://example.invalid/deep' },
] as const) {
  const row = located(over);
  const plan = pluginUpdatePlan(row);
  eq(plan.kind, 'blocked', over.key);
  assert.ok(plan.kind === 'blocked' && plan.reason === 'location', over.key);
  if (plan.kind === 'blocked' && plan.reason === 'location') {
    match(plan.message, /インストール場所/);
    match(plan.message, /更新・削除/);
  }
  match(pluginInstallLocationProblem(row) ?? '', /インストール場所/);
  eq(isRemovablePlugin(row), false, over.key);
}

// ---------------------------------------------------------------- input validation & catalog lookup
deep(validatePluginSourceInput('catalog', ' moon-notes '), { source: { kind: 'catalog', catalogName: 'moon-notes' } });
match(validatePluginSourceInput('catalog', '').error ?? '', /カタログ名/);
match(validatePluginSourceInput('catalog', 'Moon/Notes').error ?? '', /半角小文字/);
deep(validatePluginSourceInput('identifier', ' https://example.invalid/toolbox '), { source: { kind: 'identifier', identifier: 'https://example.invalid/toolbox' } });
match(validatePluginSourceInput('identifier', ' ').error ?? '', /識別子/);
match(validatePluginSourceInput('identifier', 'bad id').error ?? '', /空白/);
eq(catalogLookupProblem('invalid_name').kind, 'invalid_name');
eq(catalogLookupProblem('unknown').kind, 'unknown');
eq(catalogLookupProblem('unavailable').kind, 'unavailable');
match(catalogLookupProblem('unavailable').message, /識別子/);

// ---------------------------------------------------------------- inspection, consent & update outcomes
const disclosure = {
  declared: ['tools.override', 'conversation.cards'],
  hash: sha('c'),
  descriptions: { 'tools.override': 'English description' },
};
const inspectResult: PluginsManageResult = {
  ok: true, agent: true, desktop: true, agent_name: 'Moon Notes', desktop_name: 'moon-notes-desktop',
  sha: sha('A'), warnings: ['警告1'], insecure: true, capabilities: disclosure,
};
const review = describePluginInspection(inspectResult, { catalogName: 'moon-notes' });
eq(review.ok, true);
eq(review.targetName, 'Moon Notes');
eq(review.sha, sha('a'), 'full SHA normalized lowercase');
eq(review.rawSha, sha('A'));
eq(review.agent, true);
eq(review.desktop, true);
deep(review.warnings, ['警告1']);
eq(review.insecure, true);
deep(review.capabilities?.map((c) => c.id), ['tools.override', 'conversation.cards']);
match(review.capabilities![0]!.description, /組み込みツール/);
match(review.capabilities![1]!.description, /カード/);
eq(review.capabilityHash, sha('c'));
eq(pluginInstallProblem(review), null);
deep(capabilityConsentFromInspection(review), { sha: sha('a'), hash: sha('c') });
const installReq = installRequestFromInspection(review, { kind: 'catalog', catalogName: 'moon-notes' });
deep(installReq, {
  source: { kind: 'catalog', catalogName: 'moon-notes' },
  inspectedSha: sha('a'),
  capabilityConsent: { sha: sha('a'), hash: sha('c') },
  enable: true,
});
const noCaps = describePluginInspection({ ok: true, agent: true, desktop: false, agent_name: 'Simple', sha: sha('d') }, { identifier: 'repo' });
eq(noCaps.targetName, 'Simple');
eq(noCaps.capabilities, null);
eq(capabilityConsentFromInspection(noCaps), null);
eq('capabilityConsent' in installRequestFromInspection(noCaps, { kind: 'identifier', identifier: 'repo' }), false);
const desktopOnly = describePluginInspection({ ok: true, agent: false, desktop: true, desktop_name: 'Desk', sha: sha('d') });
eq(desktopOnly.targetName, 'Desk');
match(pluginInstallProblem(desktopOnly) ?? '', /エージェント用/);
const failedInspect = describePluginInspection({ ok: false, agent: false, desktop: false, error: 'カタログにありません' });
eq(failedInspect.ok, false);
eq(failedInspect.error, 'カタログにありません');
match(pluginInstallProblem(failedInspect) ?? '', /カタログにありません/);
const shortSha = describePluginInspection({ ok: true, agent: true, sha: 'abc123' });
eq(shortSha.sha, null);
eq(shortSha.rawSha, 'abc123');
match(pluginInstallProblem(shortSha) ?? '', /40桁/);
const missingHash = describePluginInspection({ ok: true, agent: true, sha: sha('d'), capabilities: { declared: ['tools.override'], hash: '', descriptions: {} } });
match(pluginInstallProblem(missingHash) ?? '', /権限情報/);
eq(capabilityConsentFromInspection(missingHash), null);
// Install rejection guidance is honest about a placed tree whose activation failed; structured cases stay distinct.
match(installUncertainNote({ kind: 'refused' }) ?? '', /有効化だけが失敗した可能性/);
match(installUncertainNote({ kind: 'refused' }) ?? '', /一覧/);
match(installUncertainNote({ kind: 'other' }) ?? '', /有効化だけが失敗した可能性/);
eq(installUncertainNote({ kind: 'source_moved' }), null);
eq(installUncertainNote({ kind: 'exists' }), null);
eq(installUncertainNote({ kind: 'temporary' }), null);
eq(installUncertainNote({ kind: 'invalid' }), null);
replace: {
  const updateReview = describePluginInspection({ ok: true, agent: true, agent_name: 'Moon Notes', sha: sha('b') }, { catalogName: 'moon-notes' });
  eq(pluginUpdateInspectionProblem(updateReview), null);
  match(pluginUpdateInspectionProblem(shortSha) ?? '', /40桁/);
  match(pluginUpdateInspectionProblem(desktopOnly) ?? '', /エージェント用/);
}

// update outcomes: consent only for the same confirmed SHA, never auto-accepted; scan never force
const consentResult: PluginsManageResult = {
  ok: false, name: 'moon-notes', sha: sha('b'), consent_required: true,
  delta: { capabilities: ['conversation.cards'] }, delta_lines: ['権限: conversation.cards'],
};
const consentOutcome = interpretPluginUpdateResult(consentResult, sha('b'), false);
eq(consentOutcome.kind, 'consent');
eq(consentOutcome.kind === 'consent' && consentOutcome.canAccept, true);
eq(consentOutcome.kind === 'consent' && consentOutcome.sha, sha('b'));
deep(consentOutcome.kind === 'consent' ? consentOutcome.deltaLines : [], ['権限: conversation.cards']);
eq(interpretPluginUpdateResult(consentResult, sha('B'), false).kind === 'consent' && (interpretPluginUpdateResult(consentResult, sha('B'), false) as { canAccept: boolean }).canAccept, true);
eq((interpretPluginUpdateResult(consentResult, sha('a'), false) as { canAccept: boolean }).canAccept, false, 'different confirmed SHA is never accepted');
eq((interpretPluginUpdateResult(consentResult, sha('b'), true) as { canAccept: boolean }).canAccept, false, 'only one explicit consent retry');
eq((interpretPluginUpdateResult(consentResult, null, false) as { canAccept: boolean }).canAccept, false);
const unknownDelta = interpretPluginUpdateResult({ consent_required: true, sha: sha('b') }, sha('b'));
assert.ok(unknownDelta.kind === 'consent' && !unknownDelta.canAccept, 'cannot accept an undisclosed change');
deep(deltaLinesOf({ delta: { hooks: ['a', 'b'], desktop: ['plugin.js'] } }), ['フック: a, b', 'デスクトップ UI: plugin.js']);
deep(deltaLinesOf({ delta: { tools: ['x'] }, delta_lines: ['  custom  '] }), ['custom']);
eq(samePluginSha(sha('B'), sha('b')), true);
eq(samePluginSha(sha('b').slice(0, 8), sha('b')), false);
const scanResult: PluginsManageResult = {
  ok: false, scan_blocked: true, scan_verdict: 'caution',
  scan_findings: [
    { pattern_id: 'p1', severity: 'low', category: 'c', file: 'a.py', line: 2, description: 'low one' },
    { pattern_id: 'p2', severity: 'critical', category: 'c', file: 'b.py', line: 9, description: '' },
  ],
};
const scanOutcome = interpretPluginUpdateResult(scanResult, sha('b'), false);
eq(scanOutcome.kind, 'scan');
eq(scanOutcome.kind === 'scan' && scanOutcome.canForce, false, 'never offers force');
eq(scanOutcome.kind === 'scan' && scanOutcome.verdict, 'caution');
eq(scanOutcome.kind === 'scan' && scanOutcome.findings.length, 2);
deep(scanFindingLines(scanResult.scan_findings!).lines, ['CRITICAL  b.py:9  c', 'LOW  a.py:2  low one']);
eq(scanFindingLines([...scanResult.scan_findings!, { pattern_id: 'p3', severity: 'high', category: 'c', file: 'c.py', line: 1, description: 'x' }], 2).hidden, 1);
const applied = interpretPluginUpdateResult({
  ok: true, unchanged: false, sha: sha('B'), restart_required: true, warnings: ['w'], activation: { name: 'n', key: 'k', missing_dependencies: ['dep'], missing_in: ['gateway'] },
}, sha('b'));
eq(applied.kind, 'applied');
eq(applied.kind === 'applied' && applied.sha, sha('b'));
eq(applied.kind === 'applied' && applied.restartRequired, true);
eq(applied.kind === 'applied' && applied.unchanged, false);
deep(applied.kind === 'applied' ? applied.missingDependencies : [], ['dep']);
eq(interpretPluginUpdateResult({ ok: true, unchanged: true }, sha('b')).kind, 'applied');
eq(interpretPluginUpdateResult({ ok: false, error: 'pinned' }, sha('b')).kind, 'failed');
eq(interpretPluginUpdateResult(null, sha('b')).kind, 'failed');

// explicit accept sequence (no automatic resend)
{
  reset((_m, params) => {
    if (params.accept_capabilities === true) return { ok: true, unchanged: false, sha: sha('b'), restart_required: true };
    return consentResult;
  });
  const first = await updatePlugin(spy, 'research', 'moon-notes');
  const outcome = interpretPluginUpdateResult(first, sha('b'), false);
  eq(outcome.kind, 'consent');
  eq(outcome.kind === 'consent' && outcome.canAccept, true);
  eq(calls.length, 1, 'no automatic accept request');
  assert.equal('accept_capabilities' in calls[0]!.params, false);
  assert.equal('force' in calls[0]!.params, false);
  // Only after the user additionally agrees is accept_capabilities sent; update cannot pin the SHA.
  const second = await updatePlugin(spy, 'research', 'moon-notes', { acceptCapabilities: true });
  eq(calls.length, 2);
  deep(calls[1]!.params, { action: 'update', name: 'moon-notes', accept_capabilities: true, profile: 'research' });
  assert.equal('force' in calls[1]!.params, false);
  eq(second.ok, true);
  eq(interpretPluginUpdateResult(second, sha('b'), true).kind, 'applied');
}

// ---------------------------------------------------------------- settings: non-secret, typed, changed only
deep(editableSettingFields(schema).map((f) => f.key), ['retries', 'mode', 'verbose', 'tags', 'api_url']);
eq(secretSettingCount(schema), 1);
const draft = initialSettingsDraft(schema);
assert.equal('api_key' in draft, false, 'secret is never part of the editable draft');
eq(draft.retries, '2');
eq(draft.mode, 'careful');
eq(draft.verbose, false);
eq(draft.tags, JSON.stringify(['moon', 'note'], null, 2));
eq(draft.api_url, 'https://example.invalid');
const untouched = validateSettingsDraft(schema, draft);
eq(untouched.ok, true); eq(untouched.changed, false); deep(untouched.values, {}); deep(untouched.changedKeys, []);
// semantic no-ops do not send
eq(validateSettingsDraft(schema, { ...draft, retries: '2.0' }).changed, false);
eq(validateSettingsDraft(schema, { ...draft, tags: ' ["moon","note"] ' }).changed, false);
// changed fields are coerced to wire types and only changed ones sent
const changed = validateSettingsDraft(schema, { ...draft, retries: '5', mode: 'fast', verbose: true, tags: '["moon","star"]' });
eq(changed.ok, true); eq(changed.changed, true);
deep(changed.values, { retries: 5, mode: 'fast', verbose: true, tags: ['moon', 'star'] });
deep(changed.changedKeys.sort(), ['mode', 'retries', 'tags', 'verbose']);
// invalid types / enum / JSON stop the whole save
for (const [patch, key] of [
  [{ retries: 'two' }, 'retries'], [{ retries: '' }, 'retries'], [{ mode: 'reckless' }, 'mode'],
  [{ tags: '{bad' }, 'tags'], [{ tags: 'null' }, 'tags'], [{ tags: '42' }, 'tags'], [{ api_url: ' x ' }, null],
] as const) {
  const result = validateSettingsDraft(schema, { ...draft, ...patch });
  if (key) {
    eq(result.ok, false, JSON.stringify(patch));
    assert.ok(result.errors[key], `expected error on ${key}`);
  } else {
    eq(result.ok, true);
    deep(result.values, { api_url: ' x ' }, 'string values keep whitespace');
  }
}
// required empty string/enum is refused
const requiredEmpty = validateSettingsDraft(schema, { ...draft, mode: '' });
eq(requiredEmpty.ok, false);
assert.ok(requiredEmpty.errors.mode);
// secret-like keys passed in draft are ignored and never included
const withSecret = validateSettingsDraft(schema, { ...draft, api_key: 'leak', retries: '7' });
deep(withSecret.values, { retries: 7 });
assert.equal('api_key' in withSecret.values, false);
// number/boolean/json accepted values
eq(validateSettingsDraft(schema, { ...draft, tags: '[1,2]' }).ok, true);
deep(validateSettingsDraft(schema, { ...draft, tags: '{"a": 1}' }).values, { tags: { a: 1 } });
deep(validateSettingsDraft(schema, { ...draft, tags: '[1,2]' }).values, { tags: [1, 2] });

// raw list patches keyed by canonical key (duplicate manifest names stay independent)
const rawSample: PluginsManageResult = sample;
const patched = patchRawPluginEnabled(rawSample, 'video_gen/fal', true);
const patchedRows = normalizePluginRows(patched);
eq(patchedRows.find((r) => r.key === 'video_gen/fal')!.enabled, true);
eq(patchedRows.find((r) => r.key === 'image_gen/fal')!.enabled, true);
eq(normalizePluginRows(patchRawPluginEnabled(rawSample, 'missing', false)).find((r) => r.key === 'video_gen/fal')!.enabled, false);
const replacement: AgentPluginRow = { ...(patched.plugins![1]!), status: 'disabled', version: '2.0.0' };
const replaced = replaceRawPlugin(rawSample, 'video_gen/fal', replacement);
eq(normalizePluginRows(replaced).find((r) => r.key === 'video_gen/fal')!.version, '2.0.0');
const replacedImage = replaceRawPlugin(rawSample, 'image_gen/fal', { ...replacement, key: 'image_gen/fal', name: 'image_gen/fal', version: '3.0.0' });
eq(normalizePluginRows(replacedImage).find((r) => r.key === 'image_gen/fal')!.version, '3.0.0');
eq(normalizePluginRows(replacedImage).find((r) => r.key === 'video_gen/fal')!.version, '0.9.0', 'other duplicate-name row untouched');
const removed = removeRawPlugin(rawSample, 'video_gen/fal');
eq(normalizePluginRows(removed).some((r) => r.key === 'video_gen/fal'), false);
eq(removed.user_count, 3);
eq(removed.bundled_count, 2);

// ---------------------------------------------------------------- restart guidance (separate from switch state)
let restartMap = updatePluginRestart({}, { key: 'moon-notes', name: 'moon-notes', restartRequired: true });
deep(restartMap, { 'moon-notes': 'moon-notes' });
eq(restartNoticeFor(restartMap)?.target, 'ServerSystem');
eq(restartNoticeFor(restartMap)?.actionLabel, 'システム管理');
match(restartNoticeFor(restartMap)?.text ?? '', /再起動/);
match(restartNoticeFor(restartMap)?.text ?? '', /moon-notes/);
eq(restartNoticeFor({}), null);
restartMap = updatePluginRestart(restartMap, { key: 'orbit-notes', name: 'orbit-notes', restartRequired: false });
deep(restartMap, { 'moon-notes': 'moon-notes' }, 'no-restart answer does not add a banner');
restartMap = updatePluginRestart(restartMap, { key: 'moon-notes', name: 'moon-notes', restartRequired: false, clearWhenNotRequired: false });
deep(restartMap, { 'moon-notes': 'moon-notes' }, 'install/update keep an earlier pending restart');
restartMap = updatePluginRestart(restartMap, { key: 'moon-notes', name: 'moon-notes', restartRequired: false, clearWhenNotRequired: true });
deep(restartMap, {}, 'a hot-reloading toggle clears the same key');
restartMap = updatePluginRestart({ 'moon-notes': 'moon-notes' }, { key: 'moon-notes', name: 'moon-notes', restartRequired: false, removed: true });
deep(restartMap, {});
// switch value remains the server's enabled status, not restartRequired
const switchRow = normalizePluginRows({ plugins: [wireRow({ name: 'm', key: 'm', status: 'enabled' })] })[0]!;
eq(switchRow.enabled, true);
eq(updatePluginRestart({}, { key: 'm', name: 'm', restartRequired: true }).m, 'm');

// check summary
const checkRows: PluginCheckRow[] = [
  { name: 'a', class: 'catalog', update_available: true },
  { name: 'b', class: 'git', update_available: false },
  { name: 'c', class: 'git', update_available: null, reason: 'offline' },
];
const summaryCheck = checkSummary([{ updateAvailable: true }, { updateAvailable: false }] as PluginRowView[], checkRows);
eq(summaryCheck.available, 1); eq(summaryCheck.unknown, 1); match(summaryCheck.text, /更新あり 1 件/);
match(checkSummary([{ updateAvailable: false }] as PluginRowView[], [checkRows[2]!]).text, /確認できない項目が 1 件/);
match(checkSummary([{ updateAvailable: false }] as PluginRowView[], [checkRows[1]!]).text, /更新は見つかりませんでした/);

// ---------------------------------------------------------------- DemoBackend end-to-end
async function demoClient() {
  const backend = new DemoBackend();
  const client = new HermesClient({ storage });
  await client.startDemo(backend);
  return { backend, client };
}

{
  const { backend, client } = await demoClient();
  try {
    const all = await listPlugins(client, 'default');
    const defaultRows = normalizePluginRows(all);
    eq(defaultRows.length, 7);
    deep(pluginSummary(defaultRows), { total: 7, enabled: 5, user: 4, updates: 4 });
    deep([...duplicatePluginNames(defaultRows)], ['moon-art']);
    const image = defaultRows.find((r) => r.key === 'image_gen/moon-art')!;
    const video = defaultRows.find((r) => r.key === 'video_gen/moon-art')!;
    eq(image.name, 'moon-art'); eq(video.name, 'moon-art');
    eq(image.enabled, true); eq(video.enabled, false);
    const moonNotes = defaultRows.find((r) => r.key === 'moon-notes')!;
    eq(moonNotes.catalogName, 'moon-notes');
    eq(moonNotes.updateAvailable, true);
    eq(moonNotes.settingsSchema.find((f) => f.key === 'api_key')!.type, 'secret');
    assert.equal('value' in moonNotes.settingsSchema.find((f) => f.key === 'api_key')!, false, 'secret carries no value');
    eq(moonNotes.settingsSchema.find((f) => f.key === 'api_key')!.has_value, true);
    eq(moonNotes.settingsSchema.find((f) => f.key === 'retries')!.value, 2);
    eq(moonNotes.settingsSchema.find((f) => f.key === 'mode')!.value, 'careful');

    // Profile isolation
    const researchRows = normalizePluginRows(await listPlugins(client, 'research-bot'));
    eq(researchRows.length, 5);
    deep(pluginSummary(researchRows), { total: 5, enabled: 4, user: 2, updates: 0 });
    assert.ok(researchRows.some((r) => r.key === 'star-atlas'));
    assert.ok(!researchRows.some((r) => r.key === 'moon-notes'));
    eq(researchRows.find((r) => r.key === 'field-journal')!.enabled, true);
    eq(researchRows.find((r) => r.key === 'field-journal')!.updateAvailable, false);
    eq(normalizePluginRows(await listPlugins(client, 'daily-helper')).length, 3);

    // Toggle: canonical key only; duplicate names stay independent; restart_required separate
    const hot = await togglePlugin(client, 'default', 'image_gen/moon-art', false);
    eq(hot.ok, true); eq(hot.unchanged, false); eq(hot.restart_required, false);
    eq(hot.gateway_reloaded, true); eq(hot.plugin?.key, 'image_gen/moon-art'); eq(hot.plugin?.status, 'disabled');
    let nowRows = normalizePluginRows(await listPlugins(client, 'default'));
    eq(nowRows.find((r) => r.key === 'image_gen/moon-art')!.enabled, false);
    eq(nowRows.find((r) => r.key === 'video_gen/moon-art')!.enabled, false, 'duplicate-name row untouched');
    const vOn = await togglePlugin(client, 'default', 'video_gen/moon-art', true);
    eq(vOn.restart_required, false);
    nowRows = normalizePluginRows(await listPlugins(client, 'default'));
    eq(nowRows.find((r) => r.key === 'video_gen/moon-art')!.enabled, true);
    eq(nowRows.find((r) => r.key === 'image_gen/moon-art')!.enabled, false);
    const restarting = await togglePlugin(client, 'default', 'moon-notes', false);
    eq(restarting.ok, true);
    eq(restarting.restart_required, true);
    eq(restarting.gateway_reloaded, false);
    eq(restarting.plugin?.status, 'disabled');
    eq(restarting.plugin?.key, 'moon-notes');
    const back = await togglePlugin(client, 'default', 'moon-notes', true);
    eq(back.restart_required, true);
    expectReject: {
      await assert.rejects(async () => { backend.rpc('plugins.manage', { action: 'toggle', name: 'moon-art', enable: true, profile: 'default' }); },
        (error: unknown) => error instanceof JsonRpcGatewayError && error.code === 5026);
    }

    // Catalog lookup / inspect
    eq((await lookupCatalogPlugin(client, 'default', 'moon-notes')).status, 'found');
    eq((await lookupCatalogPlugin(client, 'default', 'no-such-plugin')).status, 'unknown');
    eq((await lookupCatalogPlugin(client, 'default', 'Bad/Name')).status, 'invalid_name');
    await rejects(listPlugins(client, 'ghost'), (error: unknown) => pluginFailureOf(error).kind === 'not_found');
    const catalogInspect = await inspectPlugin(client, 'default', { kind: 'catalog', catalogName: 'moon-notes' });
    const catalogReview = describePluginInspection(catalogInspect, { catalogName: 'moon-notes' });
    eq(catalogReview.ok, true);
    eq(catalogReview.targetName, 'moon-notes');
    eq(catalogReview.sha, sha('b'));
    deep(catalogReview.capabilities?.map((c) => c.id), ['tools.override', 'conversation.cards']);
    eq(catalogReview.capabilityHash?.length, 64);
    const customInspect = await inspectPlugin(client, 'default', { kind: 'identifier', identifier: 'https://example.invalid/toolbox' });
    const customReview = describePluginInspection(customInspect, { identifier: 'https://example.invalid/toolbox' });
    eq(customReview.ok, true);
    eq(customReview.targetName, 'toolbox');
    eq(customReview.sha, sha('9'));
    match(customReview.warnings.join(' '), /カスタム/);
    deep(customReview.capabilities?.map((c) => c.id), ['tools.override', 'gateway.platform_actions']);
    const insecureInspect = await inspectPlugin(client, 'default', { kind: 'identifier', identifier: 'http://example.invalid/moon-cam' });
    const insecureReview = describePluginInspection(insecureInspect, { identifier: 'http://example.invalid/moon-cam' });
    eq(insecureReview.insecure, true);
    match(insecureReview.warnings.join(' '), /安全でない/);
    const badInspect = await inspectPlugin(client, 'default', { kind: 'identifier', identifier: 'not a valid identifier' });
    eq(badInspect.ok, false);
    eq(describePluginInspection(badInspect).ok, false);

    // Install (catalog) in a profile that has not installed it: inspect → consent → install.
    eq((await lookupCatalogPlugin(client, 'daily-helper', 'star-atlas')).status, 'found');
    const starInspect = await inspectPlugin(client, 'daily-helper', { kind: 'catalog', catalogName: 'star-atlas' });
    const starReview = describePluginInspection(starInspect, { catalogName: 'star-atlas' });
    eq(starReview.ok, true);
    eq(starReview.sha, sha('e'));
    eq(pluginInstallProblem(starReview), null);
    const starRequest = installRequestFromInspection(starReview, { kind: 'catalog', catalogName: 'star-atlas' });
    deep(starRequest.capabilityConsent, { sha: sha('e'), hash: starReview.capabilityHash });
    eq(starRequest.inspectedSha, sha('e'));
    const installed = await installPlugin(client, 'daily-helper', starRequest);
    eq(installed.ok, true);
    eq(installed.plugin_name, 'star-atlas');
    eq(installed.enabled, true);
    let daily = normalizePluginRows(await listPlugins(client, 'daily-helper'));
    eq(daily.length, 4);
    const starRow = daily.find((r) => r.key === 'star-atlas')!;
    eq(starRow.source, 'user');
    eq(starRow.catalogName, 'star-atlas');
    eq(starRow.installedSha, sha('e'));
    eq(starRow.enabled, true);
    eq(starRow.settingsSchema.find((f) => f.key === 'show_constellations')!.value, true);
    const starSecret = starRow.settingsSchema.find((f) => f.key === 'catalog_key')!;
    eq(starSecret.type, 'secret');
    assert.equal('value' in starSecret, false);
    eq(starSecret.env, 'STAR_ATLAS_KEY');
    eq(starSecret.has_value, false);

    // Wrong consent / wrong SHA are refused with source_moved (nothing installed).
    const badConsent: PluginInstallRequest = { ...starRequest, capabilityConsent: { sha: sha('e'), hash: sha('0') } };
    await rejects(installPlugin(client, 'daily-helper', badConsent), (error: unknown) => pluginFailureOf(error).kind === 'source_moved');
    const movedSha: PluginInstallRequest = { ...starRequest, inspectedSha: sha('0'), capabilityConsent: { sha: sha('0'), hash: starReview.capabilityHash! } };
    await rejects(installPlugin(client, 'daily-helper', movedSha), (error: unknown) => pluginFailureOf(error).kind === 'source_moved');
    // Existing name: refused as exists, no overwrite, no force.
    await rejects(installPlugin(client, 'daily-helper', starRequest), (error: unknown) => pluginFailureOf(error).kind === 'exists');
    daily = normalizePluginRows(await listPlugins(client, 'daily-helper'));
    eq(daily.length, 4);

    // Custom identifier install + remove + bundled remove refused
    const toolboxRequest = installRequestFromInspection(customReview, { kind: 'identifier', identifier: 'https://example.invalid/toolbox' });
    const toolboxInstalled = await installPlugin(client, 'daily-helper', toolboxRequest);
    eq(toolboxInstalled.ok, true);
    eq(toolboxInstalled.plugin_name, 'toolbox');
    daily = normalizePluginRows(await listPlugins(client, 'daily-helper'));
    eq(daily.length, 5);
    const toolboxRow = daily.find((r) => r.key === 'toolbox')!;
    eq(toolboxRow.source, 'git');
    eq(toolboxRow.installedSource, 'https://example.invalid/toolbox');
    eq(toolboxRow.installedSha, sha('9'));
    const removed = await removePlugin(client, 'daily-helper', 'toolbox');
    eq(removed.ok, true);
    eq(removed.name, 'toolbox');
    daily = normalizePluginRows(await listPlugins(client, 'daily-helper'));
    eq(daily.length, 4);
    await rejects(removePlugin(client, 'daily-helper', 'image_gen/moon-art'),
      (error: unknown) => pluginFailureOf(error).kind === 'refused' && /同梱/.test(pluginFailureOf(error).message));
    eq(normalizePluginRows(await listPlugins(client, 'daily-helper')).length, 4);
  } finally {
    client.stopDemo();
  }
}

// Demo updates: consent required → explicit accept; git update no restart; scan blocked stops without force; pinned guidance.
{
  const { client } = await demoClient();
  try {
    const before = normalizePluginRows(await listPlugins(client, 'default'));
    const moon = before.find((r) => r.key === 'moon-notes')!;
    const plan = pluginUpdatePlan(moon);
    eq(plan.kind, 'source');
    const inspected = describePluginInspection(
      await inspectPlugin(client, 'default', plan.kind === 'source' ? plan.source : { kind: 'catalog', catalogName: 'moon-notes' }),
      { catalogName: 'moon-notes' },
    );
    eq(inspected.sha, sha('b'));
    const first = await updatePlugin(client, 'default', 'moon-notes');
    const firstOutcome = interpretPluginUpdateResult(first, inspected.sha, false);
    eq(firstOutcome.kind, 'consent');
    eq(firstOutcome.kind === 'consent' && firstOutcome.canAccept, true);
    assert.ok(firstOutcome.kind === 'consent' && firstOutcome.deltaLines.some((line) => /conversation\.cards/.test(line)));
    // Nothing changed before the user's extra consent.
    let mid = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'moon-notes')!;
    eq(mid.updateAvailable, true);
    eq(mid.installedSha, sha('a'));
    const second = await updatePlugin(client, 'default', 'moon-notes', { acceptCapabilities: true });
    const secondOutcome = interpretPluginUpdateResult(second, inspected.sha, true);
    eq(secondOutcome.kind, 'applied');
    eq(secondOutcome.kind === 'applied' && secondOutcome.restartRequired, true);
    eq(secondOutcome.kind === 'applied' && secondOutcome.sha, sha('b'));
    const afterMoon = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'moon-notes')!;
    eq(afterMoon.updateAvailable, false);
    eq(afterMoon.installedSha, sha('b'));
    eq(afterMoon.version, '1.1.0');
    eq(afterMoon.settingsSchema.find((f) => f.key === 'retries')!.value, 2, 'settings preserved across update');

    // Git update: inspect installed_source, update succeeds and does not require a restart here.
    const field = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'field-journal')!;
    const fieldPlan = pluginUpdatePlan(field);
    eq(fieldPlan.kind, 'source');
    const fieldInspect = describePluginInspection(
      await inspectPlugin(client, 'default', fieldPlan.kind === 'source' ? fieldPlan.source : { kind: 'identifier', identifier: field.installedSource! }),
      { identifier: field.installedSource! },
    );
    eq(fieldInspect.sha, sha('d'));
    const fieldResult = await updatePlugin(client, 'default', 'field-journal');
    const fieldOutcome = interpretPluginUpdateResult(fieldResult, fieldInspect.sha, false);
    eq(fieldOutcome.kind, 'applied');
    eq(fieldOutcome.kind === 'applied' && fieldOutcome.restartRequired, false);
    const afterField = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'field-journal')!;
    eq(afterField.updateAvailable, false);
    eq(afterField.version, '1.1.0');
    eq(afterField.installedSha, sha('d'));

    // Security scan: caution findings stop the update; nothing applies and force is never offered/sent.
    const orbit = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'orbit-notes')!;
    const orbitPlan = pluginUpdatePlan(orbit);
    const orbitInspect = describePluginInspection(
      await inspectPlugin(client, 'default', orbitPlan.kind === 'source' ? orbitPlan.source : { kind: 'identifier', identifier: orbit.installedSource! }),
      { identifier: orbit.installedSource! },
    );
    eq(orbitInspect.sha, sha('f'));
    const orbitResult = await updatePlugin(client, 'default', 'orbit-notes');
    const orbitOutcome = interpretPluginUpdateResult(orbitResult, orbitInspect.sha, false);
    eq(orbitOutcome.kind, 'scan');
    eq(orbitOutcome.kind === 'scan' && orbitOutcome.canForce, false);
    assert.ok(orbitOutcome.kind === 'scan' && orbitOutcome.findings.length > 0);
    const afterOrbit = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'orbit-notes')!;
    eq(afterOrbit.updateAvailable, true);
    eq(afterOrbit.installedSha, sha('5'));

    // Pinned: guidance blocks before inspect; a direct update is refused with pinned words.
    const pin = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'lunar-pin')!;
    const pinPlan = pluginUpdatePlan(pin);
    eq(pinPlan.kind === 'blocked' && pinPlan.reason, 'pinned');
    match(pinPlan.kind === 'blocked' ? pinPlan.message : '', /固定版/);
    await rejects(updatePlugin(client, 'default', 'lunar-pin'), (error: unknown) => {
      const failure = pluginFailureOf(error);
      return failure.kind === 'refused' && /固定版/.test(failure.message);
    });
  } finally {
    client.stopDemo();
  }
}

// Demo settings & validation (all validate first → no partial write; secrets refused).
{
  const { client } = await demoClient();
  try {
    const moon = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'moon-notes')!;
    const draft = initialSettingsDraft(moon.settingsSchema);
    eq(draft.retries, '2'); eq(draft.mode, 'careful'); eq(draft.verbose, false); eq(draft.api_url, 'https://lunar.example.invalid/api');
    assert.equal('api_key' in draft, false);
    eq(secretSettingCount(moon.settingsSchema), 1);
    const validation = validateSettingsDraft(moon.settingsSchema, {
      ...draft, retries: '5', mode: 'fast', verbose: true, tags: '["moon","star"]',
    });
    eq(validation.ok, true);
    deep(validation.values, { retries: 5, mode: 'fast', verbose: true, tags: ['moon', 'star'] });
    const saved = await savePluginSettings(client, 'default', 'moon-notes', validation.values);
    eq(saved.ok, true);
    deep([...(saved.written ?? [])].sort(), ['mode', 'retries', 'tags', 'verbose']);
    const refreshed = normalizePluginRows({ plugins: saved.plugin ? [saved.plugin] : [] })[0]!;
    eq(refreshed.settingsSchema.find((f) => f.key === 'retries')!.value, 5);
    eq(refreshed.settingsSchema.find((f) => f.key === 'mode')!.value, 'fast');
    eq(refreshed.settingsSchema.find((f) => f.key === 'verbose')!.value, true);
    eq(refreshed.settingsSchema.find((f) => f.key === 'api_key')!.has_value, true);
    const listed = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'moon-notes')!;
    eq(listed.settingsSchema.find((f) => f.key === 'retries')!.value, 5);
    // secret write refused (secret is never accepted by settings)
    await rejects(savePluginSettings(client, 'default', 'moon-notes', { api_key: 'leak' }), (error: unknown) => pluginFailureOf(error).kind === 'refused');
    // invalid batch performs no partial write
    await rejects(savePluginSettings(client, 'default', 'moon-notes', { retries: 9, mode: 'reckless' }), (error: unknown) => pluginFailureOf(error).kind === 'refused');
    const afterBad = normalizePluginRows(await listPlugins(client, 'default')).find((r) => r.key === 'moon-notes')!;
    eq(afterBad.settingsSchema.find((f) => f.key === 'retries')!.value, 5);
    await rejects(savePluginSettings(client, 'default', 'moon-notes', { unknown_key: 1 }), (error: unknown) => pluginFailureOf(error).kind === 'refused');
    await rejects(savePluginSettings(client, 'default', 'missing-plugin', { retries: 1 }), (error: unknown) => pluginFailureOf(error).kind === 'not_found');
  } finally {
    client.stopDemo();
  }
}

// Demo check / update_all / auto_update (API-only last two)
{
  const { client } = await demoClient();
  try {
    const readAuto = await getPluginAutoUpdate(client, 'default');
    eq(readAuto.auto_apply, false); eq(readAuto.check_hours, 6);
    eq((await setPluginAutoUpdate(client, 'default', true)).auto_apply, true);
    eq((await getPluginAutoUpdate(client, 'default')).auto_apply, true);
    eq((await setPluginAutoUpdate(client, 'default', false)).auto_apply, false);
    eq((await getPluginAutoUpdate(client, 'default')).auto_apply, false);
    // other profile unaffected
    eq((await getPluginAutoUpdate(client, 'research-bot')).auto_apply, false);

    const check = await checkPlugins(client, 'default');
    eq(check.check_results?.length, 7);
    eq(check.plugins?.length, 7);
    const checkRows = normalizePluginRows(check);
    const summary = checkSummary(checkRows, check.check_results);
    eq(summary.available, 4);
    match(summary.text, /更新あり 4 件/);

    const batch = await updateAllPlugins(client, 'default');
    const status = Object.fromEntries((batch.results ?? []).map((row) => [row.name, row.status]));
    eq(status['moon-notes'], 'needs_review');
    eq(status['orbit-notes'], 'needs_review');
    eq(status['field-journal'], 'updated');
    assert.ok((batch.skipped ?? []).some((row) => row.name === 'lunar-pin'));
    eq(batch.current, 3);
    const afterBatch = normalizePluginRows(await listPlugins(client, 'default'));
    eq(afterBatch.find((r) => r.key === 'moon-notes')!.updateAvailable, true, 'needs_review left unchanged');
    eq(afterBatch.find((r) => r.key === 'orbit-notes')!.updateAvailable, true);
    eq(afterBatch.find((r) => r.key === 'field-journal')!.updateAvailable, false);
  } finally {
    client.stopDemo();
  }
}

// Demo old action / missing parameters → structured errors classified as unsupported/input
{
  const { backend, client } = await demoClient();
  try {
    assert.throws(() => backend.rpc('plugins.manage', { action: 'future_action', profile: 'default' }),
      (error: unknown) => error instanceof JsonRpcGatewayError && error.code === 4017);
    assert.throws(() => backend.rpc('plugins.manage', { action: 'inspect', profile: 'default' }),
      (error: unknown) => error instanceof JsonRpcGatewayError && error.code === 4019);
    await rejects(togglePlugin(client, 'default', 'no-such-key', true),
      (error: unknown) => pluginFailureOf(error).kind === 'refused');
  } finally {
    client.stopDemo();
  }
}


// ---------------------------------------------------------------- PluginsScreen: restart_required stays separate from switch, action opens ServerSystem
{
  const { THEMES } = await import('../src/theme/tokens');
  const react = await import('react');
  const uiSlots: any[] = [];
  let uiCursor = 0;
  const canReuse = (slot: any, deps?: unknown[]) => !!slot && (!deps || (slot.deps.length === deps.length && deps.every((d, i) => Object.is(d, slot.deps[i]))));
  mock.module('react', () => ({
    ...react,
    useState(initial: any) {
      const i = uiCursor++;
      if (!(i in uiSlots)) uiSlots[i] = { value: typeof initial === 'function' ? initial() : initial };
      return [uiSlots[i].value, (next: any) => { uiSlots[i].value = typeof next === 'function' ? next(uiSlots[i].value) : next; }];
    },
    useRef(initial: any) {
      const i = uiCursor++;
      if (!(i in uiSlots)) uiSlots[i] = { current: initial };
      return uiSlots[i];
    },
    useMemo(fn: () => any, deps?: unknown[]) {
      const i = uiCursor++;
      if (!canReuse(uiSlots[i], deps)) uiSlots[i] = { deps, value: fn() };
      return uiSlots[i].value;
    },
    useCallback(fn: any, deps?: unknown[]) {
      const i = uiCursor++;
      if (!canReuse(uiSlots[i], deps)) uiSlots[i] = { deps, value: fn };
      return uiSlots[i].value;
    },
    useEffect(fn: () => any, deps?: unknown[]) {
      const i = uiCursor++;
      if (!canReuse(uiSlots[i], deps)) {
        uiSlots[i]?.cleanup?.();
        const cleanup = fn();
        uiSlots[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
      }
    },
  }));
  let focusCb: (() => (() => void) | void) | undefined;
  mock.module('@react-navigation/native', () => ({
    useFocusEffect: (fn: () => (() => void) | void) => { focusCb = fn; },
  }));
  mock.module('react-native', () => ({
    View: 'View', Text: 'Text', ScrollView: 'ScrollView', TextInput: 'TextInput', RefreshControl: 'RefreshControl',
    StyleSheet: { absoluteFill: {} }, Modal: 'Modal', Pressable: 'Pressable',
  }));
  mock.module('../src/theme', () => ({
    useTheme: () => ({ theme: THEMES.light, mode: 'light', setMode: () => {} }),
    fontStyle: () => ({}), TABULAR_NUMS: {},
  }));
  const emptyComponent = (name: string) => name;
  mock.module('../src/components', () => ({
    AppSwitch: emptyComponent('AppSwitch'), CrewPicker: emptyComponent('CrewPicker'),
    EmptyState: emptyComponent('EmptyState'), HeaderCircleButton: emptyComponent('HeaderCircleButton'),
    MockPage: emptyComponent('MockPage'), PillButton: emptyComponent('PillButton'), PillRow: emptyComponent('PillRow'),
    PressableRow: emptyComponent('PressableRow'), Spinner: emptyComponent('Spinner'),
  }));
  mock.module('../src/features/connectors/parts', () => ({
    Blank: emptyComponent('Blank'), Chip: emptyComponent('Chip'), Loading: emptyComponent('Loading'),
    MainButton: emptyComponent('MainButton'), Note: emptyComponent('Note'), Notice: emptyComponent('Notice'),
    SearchField: emptyComponent('SearchField'),
  }));
  mock.module('../src/features/plugins/PluginAddSheet', () => ({ PluginAddSheet: emptyComponent('AddSheet') }));
  mock.module('../src/features/plugins/PluginDetailSheet', () => ({ PluginDetailSheet: emptyComponent('DetailSheet') }));

  const { backend, client } = await demoClient();
  const snapshot = { ...client.getSnapshot(), state: 'connected', booting: false };
  mock.module('../src/hermes/client-context', () => ({
    useHermesClient: () => client,
    useAuthState: () => snapshot,
  }));
  const { PluginsScreen } = await import('../src/features/plugins/PluginsScreen');
  const navs: { name: string; params?: unknown }[] = [];
  const renderRaw = () => {
    uiCursor = 0;
    return PluginsScreen({
      navigation: {
        navigate: (name: string, params?: unknown) => navs.push({ name, params }),
        goBack: () => {},
      },
      route: { params: {} },
    } as never);
  };
  const micro = async (n = 8) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  function elementsOf(node: any, out: any[] = []): any[] {
    if (node == null || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const item of node) elementsOf(item, out); return out; }
    if ('props' in node) {
      out.push(node);
      for (const value of Object.values(node.props ?? {})) {
        if (value && typeof value === 'object') elementsOf(value, out);
      }
    }
    return out;
  }
  const settle = async (rounds = 10) => {
    let raw: any = null;
    for (let i = 0; i < rounds; i++) {
      await micro(10);
      raw = renderRaw();
    }
    await micro(10);
    return elementsOf(renderRaw());
  };
  const cleanupUi = () => {
    for (const slot of uiSlots) if (typeof slot?.cleanup === 'function') slot.cleanup();
    uiSlots.length = 0;
    uiCursor = 0;
  };
  try {
    renderRaw();
    const stopFocus = focusCb?.();
    let els = await settle();
    const moonSwitch = () => els.find((e) => e.type === 'AppSwitch' && e.props.label === 'moon-notesを有効にする');
    assert.ok(moonSwitch(), 'moon-notes switch is rendered');
    eq(moonSwitch().props.value, true);
    assert.ok(els.some((e) => e.type === 'Text' && e.props.numberOfLines === 2 && /観測メモ/.test(e.props.children)),
      'the list includes truncated descriptions');
    // Turning it off keeps the switch reflecting the enabled status and raises a persistent restart notice.
    moonSwitch().props.onValueChange(false);
    els = await settle();
    assert.ok(moonSwitch(), 'switch still rendered after toggle');
    eq(moonSwitch().props.value, false, 'switch shows the disabled state');
    const restartNotice = els.find((e) => e.type === 'Notice' && typeof e.props.text === 'string'
      && /再起動が必要なプラグインがあります/.test(e.props.text) && e.props.action === 'システム管理');
    assert.ok(restartNotice, 'persistent restart notice is shown separately from the switch');
    match(restartNotice.props.text, /moon-notes/);
    eq(backend.rpc('plugins.manage', { action: 'list', profile: 'default' }).plugins.find((r: any) => r.key === 'moon-notes').status, 'disabled');
    // The notice's action navigates to ServerSystem.
    restartNotice.props.onAction();
    deep(navs.at(-1), { name: 'ServerSystem', params: undefined });
    // Toggling back on hot-reload? moon-notes needs restart, so the notice stays; a hot-reload plugin's toggle
    // never raised one. The switch for the duplicate-name row is independent and uses its own key.
    const imageSwitch = els.find((e) => e.type === 'AppSwitch' && e.props.label === 'moon-art（image_gen/moon-art）を有効にする');
    assert.ok(imageSwitch, 'duplicate-name row switch includes its canonical key');
    eq(imageSwitch.props.value, true);
    imageSwitch.props.onValueChange(false);
    els = await settle();
    const imageAfter = els.find((e) => e.type === 'AppSwitch' && e.props.label === 'moon-art（image_gen/moon-art）を有効にする');
    eq(imageAfter.props.value, false);
    const videoSwitch = els.find((e) => e.type === 'AppSwitch' && e.props.label === 'moon-art（video_gen/moon-art）を有効にする');
    eq(videoSwitch.props.value, false, 'duplicate name sibling keeps its own state');
    const restartStill = els.find((e) => e.type === 'Notice' && typeof e.props.text === 'string'
      && /再起動が必要なプラグインがあります/.test(e.props.text));
    match(restartStill?.props.text ?? '', /moon-notes/, 'persistent notice stays after another hot toggle');
    assert.doesNotMatch(restartStill?.props.text ?? '', /image_gen\/moon-art/, 'no-restart toggle does not add a banner');
    // A stale list must not allow actions when a new support check fails.
    let pluginCalls = 0;
    client.writeRpc = async () => { pluginCalls++; throw new JsonRpcGatewayError('missing', { code: -32601 }); };
    client.requestJson = async <T,>() => ({ version: 'nanohermes-v1' }) as T;
    focusCb?.();
    els = await settle();
    assert.ok(els.some((e) => e.type === 'EmptyState' && /nanoHermes/.test(e.props.body)));
    eq(pluginCalls, 0, 'no plugin RPC on nanoHermes');
    client.requestJson = async <T,>() => ({ version: '1.2.3' }) as T;
    focusCb?.();
    els = await settle();
    assert.ok(els.some((e) => e.type === 'EmptyState' && /未対応/.test(e.props.title)));
    eq(pluginCalls, 1);
    assert.ok(!moonSwitch());
    if (typeof stopFocus === 'function') stopFocus();
    cleanupUi();
  } finally {
    cleanupUi();
    client.stopDemo();
  }
}

console.log('plugins api, logic, consent/update/restart, screen and demo OK');
