// bun poc/test-plugins.ts — #184 Plugins: normalization, filters/summary, writeRpc params,
// unsupported/malformed/error mapping, the optimistic toggle reducer (lock/rollback/sticky restart/
// stale profile responses) and the demo backend round trip.
import assert from 'node:assert/strict';
import {
  PLUGINS_GENERIC_MESSAGE, PLUGINS_MALFORMED_MESSAGE, PLUGINS_OFFLINE_MESSAGE, PLUGINS_TEST_PROFILE_MESSAGE,
  PLUGINS_UNAVAILABLE_MESSAGE, PLUGINS_UNKNOWN_PROFILE_MESSAGE,
  filterPlugins, initialPluginsState, pluginPendingKeys, pluginSummary, pluginsConnectionKey,
  pluginsErrorMessage, pluginsReducer, sanitizeServerMessage, serverTextOf,
} from '../src/features/plugins/logic';
import {
  PluginsMalformedError, PluginsRequestError, PluginsUnavailableError, fetchPlugins, isPluginsUnavailable,
  normalizePluginRow, normalizePlugins, normalizePluginToggleResult, pluginsProfile, setPluginEnabled,
  type PluginsClient,
} from '../src/features/plugins/api';
import type { PluginItem } from '../src/features/plugins/types';
import { HermesClient, TEST_PROFILE, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';

// ---------------------------------------------------------------- normalization
const rawEnabled = {
  name: 'moon-library-kit', key: 'moon-library-kit', version: '1.2.0', description: '月面図書館の案内',
  source: 'bundled', status: 'enabled', tools: ['library_search', 'library_hours'], update_available: false,
};
const rawDisabled = {
  name: 'notion-sync', key: 'notion-sync', version: '1.4.2', description: 'Notion のメモ',
  source: 'user', status: 'disabled', tools_count: 2, update_available: true,
};
const rawNotEnabled = {
  name: 'kitchen-timer', version: '1.0.1', description: '月面基地の調理タイマー',
  source: 'BUNDLED', status: 'not enabled', tools: 3,
};
const rawEnvelope = {
  plugins: [rawEnabled, rawDisabled, rawNotEnabled, {}, null, 42],
  user_count: 1,
  bundled_count: 2,
};

const normalized = normalizePlugins(rawEnvelope);
assert.deepEqual(normalized.map((item) => item.name), ['kitchen-timer', 'moon-library-kit', 'notion-sync']);
const kitchen = normalized.find((item) => item.name === 'kitchen-timer')!;
assert.deepEqual(kitchen, {
  key: 'kitchen-timer', name: 'kitchen-timer', version: '1.0.1', description: '月面基地の調理タイマー',
  source: 'bundled', status: 'not enabled', enabled: false, toolsCount: 3,
});
const moon = normalized.find((item) => item.name === 'moon-library-kit')!;
assert.deepEqual(moon, {
  key: 'moon-library-kit', name: 'moon-library-kit', version: '1.2.0', description: '月面図書館の案内',
  source: 'bundled', status: 'enabled', enabled: true, toolsCount: 2, updateAvailable: false,
});
const notion = normalized.find((item) => item.name === 'notion-sync')!;
assert.deepEqual(notion, {
  key: 'notion-sync', name: 'notion-sync', version: '1.4.2', description: 'Notion のメモ',
  source: 'user', status: 'disabled', enabled: false, toolsCount: 2, updateAvailable: true,
});

assert.deepEqual(normalizePluginRow({ name: 'only-name', status: 'enabled' }), {
  key: 'only-name', name: 'only-name', version: '', description: '', source: 'unknown',
  status: 'enabled', enabled: true,
});
assert.deepEqual(normalizePluginRow({ key: 'only-key' }), {
  key: 'only-key', name: 'only-key', version: '', description: '', source: 'unknown',
  status: 'unknown', enabled: false,
});
assert.equal(normalizePluginRow({ name: 'x', status: 'Enabled' })?.enabled, true);
assert.equal(normalizePluginRow({ name: 'x', status: 'not enabled' })?.enabled, false);
assert.equal(normalizePluginRow({ name: 'x', enabled: true })?.enabled, true);
assert.equal(normalizePluginRow({ name: 'x', enabled: false })?.status, 'disabled');
assert.equal(normalizePluginRow(null), null);
assert.equal(normalizePluginRow('moon'), null);
assert.equal(normalizePluginRow({}), null);
assert.deepEqual(normalizePlugins({ plugins: [], user_count: 0, bundled_count: 0 }), []);
for (const bad of [null, undefined, 'x', [], {}, { plugins: 'nope' }, { plugins: {} }, { plugins: [{}] }]) {
  assert.throws(() => normalizePlugins(bad), PluginsMalformedError, `malformed ${JSON.stringify(bad)}`);
}
assert.equal(isPluginsUnavailable(new PluginsMalformedError()), true);
assert.equal(isPluginsUnavailable(new PluginsUnavailableError()), true);
assert.equal(isPluginsUnavailable(new PluginsRequestError('x')), false);
assert.equal(new PluginsMalformedError().message, PLUGINS_MALFORMED_MESSAGE);

// Sanitizing server text.
assert.equal(sanitizeServerMessage('\x1b[31mboom\x1b[0m\n\tdetails\u0000'), 'boom details');
assert.equal(sanitizeServerMessage('   '), '');
assert.equal(sanitizeServerMessage(null), '');
const longText = `Plugin failed: ${'あ'.repeat(500)}`;
const capped = sanitizeServerMessage(longText);
assert.ok(capped.length <= 200, `length ${capped.length}`);
assert.ok(capped.endsWith('…'));
assert.equal(serverTextOf({ data: { detail: 'from data' }, message: 'fallback' }), 'from data');
assert.equal(serverTextOf('plain'), 'plain');

// ---------------------------------------------------------------- toggle result normalization
{
  const ok = normalizePluginToggleResult({
    ok: true, unchanged: false, restart_required: true, gateway_reloaded: false,
    name: 'notion-sync', plugin: rawDisabled,
  }, 'fallback');
  assert.deepEqual(ok, {
    ok: true, unchanged: false, restartRequired: true, gatewayReloaded: false,
    name: 'notion-sync', plugin: notion,
  });
  const minimal = normalizePluginToggleResult({ ok: true, unchanged: true }, 'my-key');
  assert.deepEqual(minimal, {
    ok: true, unchanged: true, restartRequired: false, gatewayReloaded: false, name: 'my-key',
  });
  assert.throws(() => normalizePluginToggleResult({ ok: false, error: "Plugin 'x' is not installed or bundled." }, 'x'),
    (error: unknown) => error instanceof PluginsRequestError && error.message === "Plugin 'x' is not installed or bundled.");
  assert.throws(() => normalizePluginToggleResult({ ok: false }, 'x'),
    (error: unknown) => error instanceof PluginsRequestError && error.message === PLUGINS_GENERIC_MESSAGE);
  assert.throws(() => normalizePluginToggleResult({}, 'x'), PluginsMalformedError);
  assert.throws(() => normalizePluginToggleResult(null, 'x'), PluginsMalformedError);
  assert.throws(() => normalizePluginToggleResult({ ok: true, plugin: {} }, 'x'), PluginsMalformedError);
}

// Error message mapping.
assert.equal(pluginsErrorMessage(Object.assign(Error('Method not found'), { code: -32601 })), PLUGINS_UNAVAILABLE_MESSAGE);
assert.equal(pluginsErrorMessage(Error('method not found: plugins.manage')), PLUGINS_UNAVAILABLE_MESSAGE);
assert.equal(pluginsErrorMessage(Object.assign(Error('Unknown profile'), { code: 4064 })), PLUGINS_UNKNOWN_PROFILE_MESSAGE);
assert.equal(pluginsErrorMessage(Error('Test authority required')), PLUGINS_TEST_PROFILE_MESSAGE);
assert.equal(pluginsErrorMessage(Error('Not connected')), PLUGINS_OFFLINE_MESSAGE);
assert.equal(pluginsErrorMessage(Error('something odd')), PLUGINS_GENERIC_MESSAGE);
assert.equal(pluginsErrorMessage(new PluginsRequestError('特別な失敗')), '特別な失敗');
assert.equal(pluginsErrorMessage(new PluginsUnavailableError()), PLUGINS_UNAVAILABLE_MESSAGE);
assert.equal(pluginsErrorMessage(new PluginsMalformedError()), PLUGINS_MALFORMED_MESSAGE);
assert.ok(pluginsErrorMessage(Object.assign(Error(longText), { code: 5026 })).length <= 200);
assert.equal(pluginsErrorMessage(Object.assign(Error('Plugin \'x\' is not installed or bundled.'), { code: 5026 })),
  "Plugin 'x' is not installed or bundled.");
assert.equal(pluginsErrorMessage({ message: 'unknown profile: nope' }), PLUGINS_UNKNOWN_PROFILE_MESSAGE);

// ---------------------------------------------------------------- filter / summary
assert.deepEqual(filterPlugins(normalized).map((item) => item.name), ['kitchen-timer', 'moon-library-kit', 'notion-sync']);
assert.deepEqual(filterPlugins(normalized, '', 'enabled').map((item) => item.name), ['moon-library-kit']);
assert.deepEqual(filterPlugins(normalized, '', 'disabled').map((item) => item.name), ['kitchen-timer', 'notion-sync']);
assert.deepEqual(filterPlugins(normalized, 'LIBRARY').map((item) => item.name), ['moon-library-kit']);
assert.deepEqual(filterPlugins(normalized, 'user').map((item) => item.name), ['notion-sync']);
assert.deepEqual(filterPlugins(normalized, 'notion-sync', 'enabled'), []);
assert.deepEqual(filterPlugins(normalized, '  ').length, 3);
assert.deepEqual(pluginSummary(normalized), { total: 3, enabled: 1 });
assert.deepEqual(pluginSummary([]), { total: 0, enabled: 0 });

// ---------------------------------------------------------------- connection key
{
  const baseAuth = { demo: false, origin: 'https://hermes.example', username: 'owner', subject: 'sub-1', issuer: 'local' };
  const owner = { demo: false, scope: 'acct-1' };
  const key = pluginsConnectionKey(baseAuth, owner, 'default');
  assert.equal(pluginsConnectionKey({ ...baseAuth, state: 'reconnecting' }, owner, 'default'), key);
  assert.notEqual(pluginsConnectionKey(baseAuth, owner, 'research-bot'), key);
  assert.notEqual(pluginsConnectionKey({ ...baseAuth, origin: 'https://other.example' }, owner, 'default'), key);
  assert.notEqual(pluginsConnectionKey(baseAuth, { demo: false, scope: 'acct-2' }, 'default'), key);
}

// ---------------------------------------------------------------- API: writeRpc params & errors
interface Call { method: string; params: Record<string, unknown> }
function fakeWriteClient(handler: (method: string, params: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  const client = {
    async writeRpc(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      return await handler(method, params);
    },
  } as unknown as PluginsClient;
  return { client, calls };
}

assert.equal(pluginsProfile('research-bot'), 'research-bot');
assert.equal(pluginsProfile('  spaced  '), 'spaced');
assert.equal(pluginsProfile(undefined), TEST_PROFILE_ONLY ? TEST_PROFILE : 'default');
assert.equal(pluginsProfile(''), TEST_PROFILE_ONLY ? TEST_PROFILE : 'default');

{
  const { client, calls } = fakeWriteClient(() => ({ plugins: rawEnvelope.plugins, user_count: 1, bundled_count: 2 }));
  const listed = await fetchPlugins(client, 'research-bot');
  assert.equal(listed.length, 3);
  assert.deepEqual(calls, [{ method: 'plugins.manage', params: { profile: 'research-bot', action: 'list' } }]);
}
{
  const { client, calls } = fakeWriteClient(() => ({ ok: true, unchanged: false, restart_required: true, gateway_reloaded: false,
    name: 'notion-sync', plugin: rawDisabled }));
  const result = await setPluginEnabled(client, 'default', ' notion-sync ', false);
  assert.deepEqual(calls, [{
    method: 'plugins.manage',
    params: { profile: 'default', action: 'toggle', key: 'notion-sync', enable: false },
  }]);
  assert.equal(result.name, 'notion-sync');
  assert.equal(result.restartRequired, true);
  assert.equal(result.gatewayReloaded, false);
  assert.equal(result.unchanged, false);
  assert.equal(result.plugin?.enabled, false);
  assert.equal(result.plugin?.status, 'disabled');
}
{
  const { client, calls } = fakeWriteClient(() => ({ ok: true }));
  await assert.rejects(setPluginEnabled(client, 'default', '   ', true), PluginsRequestError);
  assert.equal(calls.length, 0, 'blank key rejected before RPC');
}
{
  const { client, calls } = fakeWriteClient(() => { throw Object.assign(Error('Method not found'), { code: -32601 }); });
  await assert.rejects(fetchPlugins(client, 'default'), PluginsUnavailableError);
  assert.equal(calls.length, 1, 'no legacy plugins.list fallback');
  assert.equal(calls[0].method, 'plugins.manage');
  await assert.rejects(setPluginEnabled(client, 'default', 'moon-library-kit', true), PluginsUnavailableError);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, 'plugins.manage');
}
{
  const { client } = fakeWriteClient(() => ({ plugins: 'bad shape' }));
  await assert.rejects(fetchPlugins(client, 'default'), PluginsMalformedError);
}
{
  const { client } = fakeWriteClient(() => { throw Object.assign(Error('Unknown profile'), { code: 4064 }); });
  await assert.rejects(fetchPlugins(client, 'ghost'), (error: unknown) =>
    error instanceof PluginsRequestError && error.message === PLUGINS_UNKNOWN_PROFILE_MESSAGE);
}
{
  const { client } = fakeWriteClient(() => {
    throw Object.assign(Error("Plugin 'missing' is not installed or bundled."), { code: 5026 });
  });
  await assert.rejects(fetchPlugins(client, 'default'), (error: unknown) =>
    error instanceof PluginsRequestError && error.code === 5026 && /not installed or bundled/.test(error.message));
}
{
  const { client } = fakeWriteClient(() => { throw Error('Test authority required'); });
  await assert.rejects(setPluginEnabled(client, 'default', 'x', true), (error: unknown) =>
    error instanceof PluginsRequestError && error.message === PLUGINS_TEST_PROFILE_MESSAGE);
}
{
  const { client } = fakeWriteClient(() => { throw Error('Not connected'); });
  await assert.rejects(fetchPlugins(client, 'default'), (error: unknown) =>
    error instanceof PluginsRequestError && error.message === PLUGINS_OFFLINE_MESSAGE);
}
{
  const { client } = fakeWriteClient(() => ({ ok: false, error: "Plugin 'x' is not installed or bundled." }));
  await assert.rejects(setPluginEnabled(client, 'default', 'x', true), (error: unknown) =>
    error instanceof PluginsRequestError && /not installed or bundled/.test(error.message));
}

// ---------------------------------------------------------------- toggle reducer
const plugin = (patch: Partial<PluginItem> & Pick<PluginItem, 'key' | 'name' | 'status'>): PluginItem => ({
  version: '1.0.0', description: '', source: 'bundled', enabled: patch.status === 'enabled', ...patch,
});
const initialItems: PluginItem[] = [
  plugin({ key: 'kitchen-timer', name: 'kitchen-timer', status: 'not enabled' }),
  plugin({ key: 'moon-library-kit', name: 'moon-library-kit', status: 'enabled' }),
  plugin({ key: 'notion-sync', name: 'notion-sync', status: 'disabled', source: 'user' }),
];
{
  let state = initialPluginsState('key-A');
  assert.equal(state.loaded, false);
  assert.equal(state.refreshing, false);
  state = pluginsReducer(state, { type: 'loadStart', connectionKey: 'key-A' });
  assert.equal(state.refreshing, true);
  state = pluginsReducer(state, { type: 'loadSuccess', connectionKey: 'key-A', items: initialItems });
  assert.equal(state.loaded, true);
  assert.equal(state.refreshing, false);
  assert.equal(state.items.length, 3);

  // Optimistic flip.
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'key-A', key: 'notion-sync', enable: true });
  const optimistic = state.items.find((item) => item.key === 'notion-sync')!;
  assert.equal(optimistic.enabled, true);
  assert.equal(optimistic.status, 'enabled');
  assert.equal(state.pending.length, 1);
  assert.deepEqual([...pluginPendingKeys(state.pending)], ['notion-sync']);
  assert.equal(state.pending[0].previous.enabled, false);
  assert.equal(state.pending[0].next.enabled, true);

  // Per-key lock: second start ignored while pending.
  const locked = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'key-A', key: 'notion-sync', enable: false });
  assert.equal(locked, state);
  assert.equal(locked.pending.length, 1);
  assert.equal(locked.items.find((item) => item.key === 'notion-sync')?.enabled, true);

  // A different key can toggle concurrently.
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'key-A', key: 'kitchen-timer', enable: true });
  assert.equal(state.pending.length, 2);
  assert.equal(state.items.find((item) => item.key === 'kitchen-timer')?.enabled, true);

  // Success with server row replaces the optimistic row and clears its pending lock.
  state = pluginsReducer(state, {
    type: 'toggleSuccess', connectionKey: 'key-A', key: 'notion-sync',
    result: {
      ok: true, unchanged: false, restartRequired: false, gatewayReloaded: true, name: 'notion-sync',
      plugin: { ...notion, enabled: true, status: 'enabled' },
    },
  });
  assert.deepEqual(state.pending.map((entry) => entry.key), ['kitchen-timer']);
  assert.equal(state.items.find((item) => item.key === 'notion-sync')?.enabled, true);
  assert.equal(state.restartPending, false);

  // Success with restart_required sets the sticky flag.
  state = pluginsReducer(state, {
    type: 'toggleSuccess', connectionKey: 'key-A', key: 'kitchen-timer',
    result: { ok: true, unchanged: false, restartRequired: true, gatewayReloaded: false, name: 'kitchen-timer' },
  });
  assert.equal(state.pending.length, 0);
  assert.equal(state.restartPending, true);
  assert.equal(state.items.find((item) => item.key === 'kitchen-timer')?.enabled, true, 'optimistic row kept when no plugin row returned');
  // Sticky across another successful toggle with restartRequired false.
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'key-A', key: 'moon-library-kit', enable: false });
  state = pluginsReducer(state, {
    type: 'toggleSuccess', connectionKey: 'key-A', key: 'moon-library-kit',
    result: { ok: true, unchanged: false, restartRequired: false, gatewayReloaded: false, name: 'moon-library-kit' },
  });
  assert.equal(state.restartPending, true);
  // Refresh clears the sticky restart flag and adopts the server list.
  state = pluginsReducer(state, { type: 'loadSuccess', connectionKey: 'key-A', items: initialItems });
  assert.equal(state.restartPending, false);

  // Failure rolls back only that key and exposes toggleError.
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'key-A', key: 'notion-sync', enable: true });
  assert.equal(state.items.find((item) => item.key === 'notion-sync')?.enabled, true);
  state = pluginsReducer(state, { type: 'toggleFailure', connectionKey: 'key-A', key: 'notion-sync', message: '保存に失敗しました' });
  assert.deepEqual(state.pending, []);
  assert.equal(state.items.find((item) => item.key === 'notion-sync')?.enabled, false);
  assert.equal(state.items.find((item) => item.key === 'notion-sync')?.status, 'disabled');
  assert.deepEqual(state.toggleError, { key: 'notion-sync', message: '保存に失敗しました' });
  // Starting another toggle clears the prior error; clearToggleError also clears it.
  state = pluginsReducer(state, { type: 'clearToggleError', connectionKey: 'key-A' });
  assert.equal(state.toggleError, null);
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'key-A', key: 'notion-sync', enable: true });
  state = pluginsReducer(state, { type: 'toggleFailure', connectionKey: 'key-A', key: 'notion-sync', message: '再失敗' });
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'key-A', key: 'kitchen-timer', enable: true });
  assert.equal(state.toggleError, null);
  state = pluginsReducer(state, { type: 'toggleFailure', connectionKey: 'key-A', key: 'kitchen-timer', message: '失敗' });
  assert.deepEqual(state.toggleError, { key: 'kitchen-timer', message: '失敗' });
}
// Same-name plugins in different categories are matched by canonical key, never by bare name.
{
  const cat1 = plugin({ key: 'cat1/foo', name: 'foo', status: 'enabled' });
  const cat2 = plugin({ key: 'cat2/foo', name: 'foo', status: 'disabled' });
  let state = pluginsReducer(initialPluginsState('k'), {
    type: 'loadSuccess', connectionKey: 'k', items: [cat1, cat2],
  });
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'k', key: 'cat2/foo', enable: true });
  state = pluginsReducer(state, {
    type: 'toggleSuccess', connectionKey: 'k', key: 'cat2/foo',
    result: { ok: true, unchanged: false, restartRequired: false, gatewayReloaded: true, name: 'cat2/foo',
      plugin: { ...cat2, enabled: true, status: 'enabled' } },
  });
  assert.deepEqual(state.items.map((item) => [item.key, item.name, item.enabled]), [
    ['cat1/foo', 'foo', true],
    ['cat2/foo', 'foo', true],
  ]);
  assert.equal(new Set(state.items.map((item) => item.key)).size, 2);

  // If action.key is absent, fall back to the server-returned canonical key (still never name).
  const diverged = pluginsReducer(
    pluginsReducer(initialPluginsState('k'), { type: 'loadSuccess', connectionKey: 'k', items: [cat1, cat2] }),
    { type: 'toggleSuccess', connectionKey: 'k', key: 'alias/foo',
      result: { ok: true, unchanged: false, restartRequired: false, gatewayReloaded: true, name: 'cat2/foo',
        plugin: { ...cat2, enabled: true, status: 'enabled' } } },
  );
  assert.deepEqual(diverged.items.map((item) => [item.key, item.enabled]), [
    ['cat1/foo', true],
    ['cat2/foo', true],
  ]);
}
// A list result resolving while a toggle is pending re-applies pending overrides and keeps restartPending.
{
  let state = pluginsReducer(initialPluginsState('k'), {
    type: 'loadSuccess', connectionKey: 'k', items: initialItems,
  });
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'k', key: 'moon-library-kit', enable: false });
  state = pluginsReducer(state, {
    type: 'toggleSuccess', connectionKey: 'k', key: 'moon-library-kit',
    result: { ok: true, unchanged: false, restartRequired: true, gatewayReloaded: false, name: 'moon-library-kit' },
  });
  assert.equal(state.restartPending, true);
  const serverSnapshot = state.items.map((item) => ({ ...item }));
  state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'k', key: 'notion-sync', enable: true });
  assert.equal(state.items.find((item) => item.key === 'notion-sync')?.enabled, true);

  state = pluginsReducer(state, { type: 'loadStart', connectionKey: 'k' });
  assert.equal(state.refreshing, true);
  state = pluginsReducer(state, { type: 'loadSuccess', connectionKey: 'k', items: serverSnapshot });
  assert.equal(state.refreshing, false);
  assert.equal(state.loaded, true);
  assert.equal(state.restartPending, true, 'pending load keeps the sticky restart flag');
  assert.equal(state.items.find((item) => item.key === 'notion-sync')?.enabled, true, 'optimistic row survives load');
  assert.equal(state.items.find((item) => item.key === 'notion-sync')?.status, 'enabled');
  assert.equal(state.items.find((item) => item.key === 'moon-library-kit')?.enabled, false);
  assert.deepEqual(state.pending.map((entry) => entry.key), ['notion-sync']);

  // Even an unavailable list failure while pending must keep optimistic rows and restartPending.
  const unavailableDuringPending = pluginsReducer(state, {
    type: 'loadFailure', connectionKey: 'k', message: PLUGINS_UNAVAILABLE_MESSAGE, unavailable: true,
  });
  assert.equal(unavailableDuringPending.unavailable, false);
  assert.equal(unavailableDuringPending.error, PLUGINS_UNAVAILABLE_MESSAGE);
  assert.equal(unavailableDuringPending.restartPending, true);
  assert.deepEqual(unavailableDuringPending.pending.map((entry) => entry.key), ['notion-sync']);
  assert.equal(unavailableDuringPending.items.find((item) => item.key === 'notion-sync')?.enabled, true);

  // A stale list result (toggle started/settled during the fetch) only clears refreshing.
  state = pluginsReducer(state, { type: 'loadStart', connectionKey: 'k' });
  const beforeIgnored = state;
  state = pluginsReducer(state, { type: 'loadIgnored', connectionKey: 'k' });
  assert.equal(state.refreshing, false);
  assert.deepEqual(state.items, beforeIgnored.items);
  assert.deepEqual(state.pending, beforeIgnored.pending);
  assert.equal(state.restartPending, true);
  assert.equal(pluginsReducer(beforeIgnored, { type: 'loadIgnored', connectionKey: 'other' }), beforeIgnored);
}
// Stale profile/connection responses are ignored; reset starts a clean state for the new key.
{
  let state = initialPluginsState('key-A');
  state = pluginsReducer(state, { type: 'loadSuccess', connectionKey: 'key-A', items: initialItems });
  assert.equal(pluginsReducer(state, { type: 'toggleStart', connectionKey: 'key-B', key: 'notion-sync', enable: true }), state);
  assert.equal(pluginsReducer(state, { type: 'loadStart', connectionKey: 'key-B' }), state);
  assert.equal(pluginsReducer(state, { type: 'loadSuccess', connectionKey: 'key-B', items: [] }), state);
  assert.equal(pluginsReducer(state, { type: 'loadFailure', connectionKey: 'key-B', message: 'x', unavailable: true }), state);
  assert.equal(pluginsReducer(state, { type: 'toggleFailure', connectionKey: 'key-B', key: 'notion-sync', message: 'x' }), state);

  const switched = pluginsReducer(state, { type: 'reset', connectionKey: 'key-B' });
  assert.equal(switched.connectionKey, 'key-B');
  assert.deepEqual(switched.items, []);
  // Late success from key-A must not apply to key-B.
  const late = pluginsReducer(switched, {
    type: 'toggleSuccess', connectionKey: 'key-A', key: 'notion-sync',
    result: { ok: true, unchanged: false, restartRequired: true, gatewayReloaded: false, name: 'notion-sync',
      plugin: { ...notion, enabled: true, status: 'enabled' } },
  });
  assert.equal(late, switched);
  assert.equal(late.restartPending, false);
  assert.deepEqual(late.items, []);

  let b = pluginsReducer(switched, { type: 'loadSuccess', connectionKey: 'key-B', items: initialItems });
  b = pluginsReducer(b, { type: 'loadFailure', connectionKey: 'key-B', message: PLUGINS_UNAVAILABLE_MESSAGE, unavailable: true });
  assert.equal(b.unavailable, true);
  assert.equal(b.loaded, false);
  assert.equal(b.error, PLUGINS_UNAVAILABLE_MESSAGE);
  assert.deepEqual(b.items, []);
  assert.equal(b.restartPending, false);
  assert.deepEqual(b.pending, []);
}
// Normal load failure keeps items and loaded state (ready with error).
{
  let state = initialPluginsState('k');
  state = pluginsReducer(state, { type: 'loadSuccess', connectionKey: 'k', items: initialItems });
  state = pluginsReducer(state, { type: 'loadStart', connectionKey: 'k' });
  state = pluginsReducer(state, { type: 'loadFailure', connectionKey: 'k', message: PLUGINS_OFFLINE_MESSAGE });
  assert.equal(state.loaded, true);
  assert.equal(state.unavailable, false);
  assert.equal(state.error, PLUGINS_OFFLINE_MESSAGE);
  assert.equal(state.items.length, 3);
  state = pluginsReducer(state, { type: 'offline', connectionKey: 'k', message: 'x' });
  assert.equal(state.error, PLUGINS_OFFLINE_MESSAGE, 'offline keeps existing data');
  // Offline before any load sets an offline error.
  const fresh = pluginsReducer(initialPluginsState('m'), { type: 'offline', connectionKey: 'm', message: PLUGINS_OFFLINE_MESSAGE });
  assert.equal(fresh.error, PLUGINS_OFFLINE_MESSAGE);
  assert.equal(fresh.loaded, false);
}
// Disconnect during a refresh keeps loaded data but clears the spinner.
{
  let state = pluginsReducer(initialPluginsState('k'), { type: 'loadSuccess', connectionKey: 'k', items: initialItems });
  state = pluginsReducer(state, { type: 'loadStart', connectionKey: 'k' });
  assert.equal(state.refreshing, true);
  state = pluginsReducer(state, { type: 'offline', connectionKey: 'k', message: PLUGINS_OFFLINE_MESSAGE });
  assert.equal(state.refreshing, false);
  assert.equal(state.loaded, true);
  assert.deepEqual(state.items, initialItems);
  assert.equal(state.error, null);
  assert.equal(state.restartPending, false);
}

// ---------------------------------------------------------------- demo round trip
{
  const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
  await client.startDemo(new DemoBackend());
  try {
    const listed = await fetchPlugins(client, 'default');
    assert.equal(listed.length, 6);
    assert.ok(listed.some((item) => item.source === 'bundled' && item.enabled));
    assert.ok(listed.some((item) => item.source === 'user' && !item.enabled));
    assert.ok(listed.some((item) => item.source === 'bundled' && item.description.length > 0));
    assert.equal(listed.find((item) => item.name === 'moon-library-kit')?.toolsCount, 1);

    // Enable a disabled plugin: gateway reloads immediately, no restart required.
    const enabled = await setPluginEnabled(client, 'default', 'notion-sync', true);
    assert.deepEqual(
      { ok: enabled.ok, unchanged: enabled.unchanged, restartRequired: enabled.restartRequired, gatewayReloaded: enabled.gatewayReloaded, name: enabled.name },
      { ok: true, unchanged: false, restartRequired: false, gatewayReloaded: true, name: 'notion-sync' },
    );
    assert.equal(enabled.plugin?.enabled, true);
    assert.equal(enabled.plugin?.status, 'enabled');
    assert.equal((await fetchPlugins(client, 'default')).find((item) => item.name === 'notion-sync')?.enabled, true);

    // Enabling again is unchanged with no restart.
    const unchanged = await setPluginEnabled(client, 'default', 'notion-sync', true);
    assert.equal(unchanged.ok, true);
    assert.equal(unchanged.unchanged, true);
    assert.equal(unchanged.restartRequired, false);
    assert.equal(unchanged.gatewayReloaded, false);

    // Disable an enabled plugin: config writes now, requires a gateway restart.
    const disabled = await setPluginEnabled(client, 'default', 'slack-bridge', false);
    assert.deepEqual(
      { ok: disabled.ok, unchanged: disabled.unchanged, restartRequired: disabled.restartRequired, gatewayReloaded: disabled.gatewayReloaded, name: disabled.name },
      { ok: true, unchanged: false, restartRequired: true, gatewayReloaded: false, name: 'slack-bridge' },
    );
    assert.equal(disabled.plugin?.enabled, false);
    assert.equal(disabled.plugin?.status, 'disabled');
    assert.equal((await fetchPlugins(client, 'default')).find((item) => item.name === 'slack-bridge')?.enabled, false);

    // Feed the disable result through the reducer: restartPending sticks until refresh.
    let state = pluginsReducer(initialPluginsState('demo'),
      { type: 'loadSuccess', connectionKey: 'demo', items: listed });
    state = pluginsReducer(state, { type: 'toggleStart', connectionKey: 'demo', key: 'slack-bridge', enable: false });
    state = pluginsReducer(state, { type: 'toggleSuccess', connectionKey: 'demo', key: 'slack-bridge', result: disabled });
    assert.equal(state.restartPending, true);
    assert.equal(state.pending.length, 0);

    // Per-profile isolation: research-bot keeps its own enable states.
    const research = await fetchPlugins(client, 'research-bot');
    assert.equal(research.find((item) => item.name === 'notion-sync')?.enabled, false);
    assert.equal(research.find((item) => item.name === 'slack-bridge')?.enabled, true);

    // Unknown plugin key surfaces the server error text.
    await assert.rejects(setPluginEnabled(client, 'default', 'does-not-exist', true), (error: unknown) =>
      error instanceof PluginsRequestError && /Plugin 'does-not-exist' is not installed or bundled\./.test(error.message));

    // Unknown profile maps to the Japanese profile error.
    await assert.rejects(fetchPlugins(client, 'ghost-profile'), (error: unknown) =>
      error instanceof PluginsRequestError && error.message === PLUGINS_UNKNOWN_PROFILE_MESSAGE);
  } finally {
    client.stopDemo();
  }
}

console.log('plugins: normalization, API, toggle reducer and demo OK');
