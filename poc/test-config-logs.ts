// bun poc/test-config-logs.ts — #293 config/logs data layer: pure key/patch/mask rules,
// profile-guard/error/nano/stale handling over a fake signed-in client, and the DemoBackend
// profile-scoped config/schema/issues/raw-YAML/logs endpoints (including js-yaml errors).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HermesClient, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import { switchAccount } from '../src/storage/account-data';
import { UnsafeProfileTargetError } from '../src/hermes/transport/profile-guard';
import {
  buildConfigPatch, configEffectivePath, configExplicitPath, configIssuesPath, configLogsErrorMessage,
  configLogsSupport, configPatchMismatches, configPathSegments, configRawPath, configSchemaPath,
  configValueAt, containsMaskedText, createConfigLogsApi, isMaskedText, isSafeConfigPath,
  isSecretConfigKey, logsPath, maskConfigForDisplay, maskLogLines, maskSensitiveText, SECRET_MASK,
  toConfigLogsError, ConfigLogsApiError,
  type ConfigLogsClient, type ConfigSchema, type ConfigValues, type RawConfig,
} from '../src/hermes/config/config-logs-api';
import {
  configDraftChanges, configFieldKind, configInputText, configSelectOptions, configValueSource, configValueText,
  createLatestGate, filterConfigGroups, formatConfigIssue, groupConfigFields, joinLogLines, logsAutoRefreshActive,
  normalizeLogSearch, LOG_AUTO_REFRESH_MS, LOG_LEVEL_OPTIONS, type ConfigDrafts,
} from '../src/features/bots/config-logs-ui';

const eq = assert.equal, deep = assert.deepEqual, match = assert.match, rejects = assert.rejects;
const httpError = (status: number, detail?: string) =>
  Object.assign(Error(`Gateway HTTP ${status}`), detail === undefined ? { status } : { status, detail });
const networkError = () => Object.assign(Error('fetch failed'), { name: 'TypeError' });
const cleanup = {
  storage: { getAllKeys: async () => [], multiRemove: async () => {} },
  drafts: { retain: async () => {} }, sweepCache() {},
};

async function rejectsWithKind(promise: Promise<unknown>, kind: string, status?: number) {
  await rejects(promise, (error: unknown) => {
    assert(error instanceof ConfigLogsApiError, String(error));
    eq(error.kind, kind, String(error));
    if (status !== undefined) eq(error.status, status);
    return true;
  });
}

// ---------------------------------------------------------------- URLs + profile guard
eq(TEST_PROFILE_ONLY, false);
eq(configSchemaPath('a b/星?'), `/api/config/schema?profile=${encodeURIComponent('a b/星?')}`);
eq(configIssuesPath('a b'), '/api/config/issues?profile=a%20b');
eq(configEffectivePath('default'), '/api/config?profile=default');
eq(configExplicitPath('default'), '/api/config?profile=default&include_defaults=false');
eq(configRawPath('a/b'), `/api/config/raw?profile=${encodeURIComponent('a/b')}`);
eq(logsPath('default'), '/api/logs?profile=default&file=agent&lines=100&level=ALL');
eq(logsPath('a b', { file: 'gateway', lines: 200, level: 'warning', search: '月 面' }),
  `/api/logs?profile=a%20b&file=gateway&lines=200&level=WARNING&search=${encodeURIComponent('月 面')}`);
for (const bad of ['', '   ', 'current', ' Current ']) {
  for (const build of [
    () => configSchemaPath(bad), () => configEffectivePath(bad), () => configExplicitPath(bad),
    () => configIssuesPath(bad), () => configRawPath(bad), () => logsPath(bad),
  ]) assert.throws(build, (error: unknown) => error instanceof ConfigLogsApiError && error.kind === 'request');
}
for (const query of [
  { file: 'errors' as never }, { lines: 50 as never }, { level: 'TRACE' as never }, { search: 5 as never },
]) assert.throws(() => logsPath('default', query), (error: unknown) => error instanceof ConfigLogsApiError && error.kind === 'invalid');
deep(buildConfigPatch({}), {});
assert.throws(() => buildConfigPatch(null as never), (error: unknown) => error instanceof ConfigLogsApiError && error.kind === 'invalid');

// ---------------------------------------------------------------- error classification (no server detail leaks)
const secretDetail = 'Invalid YAML: api_key=sk-super-secret-value Bearer topsecret';
for (const [error, kind, status] of [
  [httpError(404, secretDetail), 'unsupported', 404], [httpError(405), 'unsupported', 405],
  [httpError(401, secretDetail), 'auth', 401], [httpError(403), 'auth', 403],
  [httpError(409, secretDetail), 'conflict', 409], [httpError(400, secretDetail), 'invalid', 400],
  [httpError(500, secretDetail), 'request', 500], [httpError(503), 'temporary', 503], [httpError(502), 'temporary', 502],
  [networkError(), 'temporary', undefined],
  [Error('Test authority required'), 'read-only', undefined], [Error('No HTTP session'), 'auth', undefined],
  [Error('デモモードでは利用できません'), 'unsupported', undefined], [Error('Cancelled'), 'stale', undefined],
  [new UnsafeProfileTargetError('current'), 'request', undefined],
  [new SyntaxError('Unexpected token < in JSON'), 'request', undefined],
] as const) {
  const mapped = toConfigLogsError(error);
  eq(mapped.kind, kind, String(error));
  if (status !== undefined) eq(mapped.status, status);
  assert(!mapped.message.includes('super-secret') && !mapped.message.includes('topsecret'), mapped.message);
}
eq(toConfigLogsError(toConfigLogsError(httpError(403))).kind, 'auth');
match(configLogsErrorMessage(httpError(404)), /対応していません/);
match(configLogsErrorMessage(Error('Test authority required')), /テストモード/);
match(configLogsErrorMessage(Error('Cancelled')), /接続先/);
match(configLogsErrorMessage(httpError(400, secretDetail)), /入力内容/);
assert(!configLogsErrorMessage(httpError(400, secretDetail)).includes('super-secret'));
deep(configLogsSupport({ version: 'v1.1.2' } as never), { nano: false, supported: true });
deep(configLogsSupport({ version: 'NanoHermes-V1' } as never), { nano: true, supported: false });
deep(configLogsSupport({ capabilities: ['chat'] } as never), { nano: true, supported: false });

// ---------------------------------------------------------------- config key / path / patch decisions
for (const key of [
  'api_key', 'model.api_key', 'providers.openai.api_key', 'gateway.token', 'access_token', 'client_secret',
  'auth.password', 'private_key', 'encryptionKey', 'x-api-key', 'credentials', 'cookie', 'authorization',
]) eq(isSecretConfigKey(key), true, key);
for (const key of [
  'agent.reasoning_effort', 'memory.memory_char_limit', 'max_tokens', 'total_tokens', 'token_limit',
  'model', 'display.show_reasoning', 'key_env', 'provider', 'gateway.auth_enabled',
]) eq(isSecretConfigKey(key), false, key);

deep(configPathSegments('agent.reasoning_effort'), ['agent', 'reasoning_effort']);
eq(isSafeConfigPath('agent.reasoning_effort'), true);
eq(isSafeConfigPath('model'), true);
for (const bad of [
  '', ' model', 'model ', 'agent..reasoning_effort', '.model', 'model.', '__proto__.x', 'agent.__proto__.x',
  'constructor.prototype.x', 'a.prototype', '_config_version', 'agent._internal', 'agent[0]', 'a b.c', 'agent\n.x',
]) eq(isSafeConfigPath(bad), false, JSON.stringify(bad));
eq(configPathSegments(''), null);
eq(configValueAt({ agent: { reasoning_effort: 'high' } }, 'agent.reasoning_effort'), 'high');
eq(configValueAt({ agent: { reasoning_effort: 'high' } }, 'agent.missing'), undefined);
eq(configValueAt({}, 'agent.reasoning_effort'), undefined);

const baseline = { agent: { reasoning_effort: 'medium' }, model: 'Luna Mini' };
deep(buildConfigPatch([{ path: 'agent.reasoning_effort', value: 'high' }], baseline),
  { agent: { reasoning_effort: 'high' } });
deep(buildConfigPatch([{ path: 'agent.reasoning_effort', value: 'medium' }, { path: 'model', value: 'Luna Mini' }], baseline), {});
deep(buildConfigPatch({ 'display.language': 'en', 'memory.memory_char_limit': 3000 }),
  { display: { language: 'en' }, memory: { memory_char_limit: 3000 } });
deep(buildConfigPatch({ model: 'Luna Mini', agent: { reasoning_effort: 'high', service_tier: 'normal' } },
  { model: 'Luna Mini', agent: { reasoning_effort: 'medium', service_tier: 'normal' } }),
{ agent: { reasoning_effort: 'high' } });
deep(buildConfigPatch({ model: 'Luna Mini', agent: { reasoning_effort: 'medium' } },
  { model: 'Luna Mini', agent: { reasoning_effort: 'medium' } }), {});
deep(buildConfigPatch([{ path: 'agent.reasoning_effort', value: 'high' }, { path: 'agent.service_tier', value: 'fast' }]),
  { agent: { reasoning_effort: 'high', service_tier: 'fast' } });
for (const changes of [
  [{ path: '__proto__.x', value: 1 }], [{ path: 'agent.__proto__.x', value: 1 }], [{ path: 'agent..x', value: 1 }],
  [{ path: 'a b', value: 1 }], [{ path: 'model', value: undefined as never }],
  [{ path: 'model', value: Number.NaN as never }], [{ path: 'model', value: Infinity as never }],
  [{ path: 'display', value: new Date() as never }], [{ path: 'model', value: '••••' }],
  [{ path: 'model', value: '***' }], [{ path: 'agent', value: { text: maskSensitiveText('sk-abcdefghijklmnop') } }],
  [{ path: 'model', value: 'a' }, { path: 'model', value: 'b' }],
]) assert.throws(() => buildConfigPatch(changes), (error: unknown) => error instanceof ConfigLogsApiError && error.kind === 'invalid', JSON.stringify(changes));
const circular: Record<string, unknown> = {};
circular.self = circular;
assert.throws(() => buildConfigPatch([{ path: 'x', value: circular }]), (error: unknown) => error instanceof ConfigLogsApiError && error.kind === 'invalid');
deep(configPatchMismatches({ agent: { reasoning_effort: 'medium' } }, { agent: { reasoning_effort: 'high' } }), ['agent.reasoning_effort']);
deep(configPatchMismatches({ agent: { reasoning_effort: 'high' }, memory: { memory_char_limit: 3000 } },
  { agent: { reasoning_effort: 'high' }, memory: { memory_char_limit: 3000 } }), []);
deep(configPatchMismatches({ agent: 'broken' }, { agent: { reasoning_effort: 'high' } }), ['agent.reasoning_effort']);
assert(!('polluted' in Object.prototype));

// ---------------------------------------------------------------- display masking (pure, never mutates)
const rawText = [
  '2026-01-01 INFO request ok',
  'Authorization: Bearer abc.def.ghi',
  'standalone Bearer zyxwvut',
  'url=https://user:pass@example.com/a?x=1',
  'postgres://dbuser:dbpass@db.example:5432/prod',
  'api_key = sk-abcdefghijklmnopqrstuvwxyz',
  'password: "my secret pass"',
  '{"api_key":"secret123","model":"Luna Mini"}',
  'x-api-key: xyz12345',
  '-----BEGIN RSA PRIVATE KEY-----',
  'MIIEowIBAAKCAQEAsecretkeybody',
  '-----END RSA PRIVATE KEY-----',
  'after key: normal line',
  'standalone sk-abcdefghijklmnopqrstuvwxyz token',
].join('\n');
const masked = maskSensitiveText(rawText);
for (const secret of [
  'abc.def.ghi', 'zyxwvut', 'user:pass', 'dbuser:dbpass', 'sk-abcdefghijklmnopqrstuvwxyz',
  'my secret pass', 'secret123', 'xyz12345', 'secretkeybody',
]) assert(!masked.includes(secret), `leaked ${secret}\n${masked}`);
assert(masked.includes('request ok'));
assert(masked.includes('after key: normal line'));
assert(masked.includes('model":"Luna Mini"'));
assert(masked.includes('https://••••@example.com/a?x=1'));
assert(masked.includes(SECRET_MASK));
assert(masked.includes('-----BEGIN RSA PRIVATE KEY-----'));
assert(masked.includes('-----END RSA PRIVATE KEY-----'));
eq(maskSensitiveText(masked), masked, 'masking is idempotent');
eq(maskSensitiveText('plain text without secrets'), 'plain text without secrets');
assert(maskSensitiveText('api_key=abc123').includes(SECRET_MASK));
assert(!maskSensitiveText('api_key=abc123').includes('abc123'));
deep(maskLogLines([]), []);
deep(maskLogLines(['ok', 'password=hunter2']), ['ok', 'password=••••']);
eq(isMaskedText('••••'), true);
eq(isMaskedText('«redacted:sk-a»'), true);
eq(isMaskedText('***'), true);
eq(isMaskedText('normal'), false);
eq(containsMaskedText({ a: ['x', 'api_key=••••'] }), true);
eq(containsMaskedText({ a: ['x', 'normal'] }), false);

const displaySource: ConfigValues = {
  model: 'Luna Mini',
  api_key: 'sk-abcdefghijklmnopqrstuvwxyz',
  agent: { reasoning_effort: 'medium', note: 'Authorization: Bearer abcdef' },
  nested: [{ password: 'hunter2', keep: 'ok' }],
  empty_secret: '',
};
const display = maskConfigForDisplay(displaySource);
eq(display.model, 'Luna Mini');
eq(display.api_key, SECRET_MASK);
eq((display.agent as ConfigValues).reasoning_effort, 'medium');
assert(!String((display.agent as ConfigValues).note).includes('abcdef'));
eq(((display.nested as unknown[])[0] as ConfigValues).password, SECRET_MASK);
eq(((display.nested as unknown[])[0] as ConfigValues).keep, 'ok');
eq(display.empty_secret, '');
eq(displaySource.api_key, 'sk-abcdefghijklmnopqrstuvwxyz', 'display masking does not mutate the source');

// ---------------------------------------------------------------- fake client + API contract
type Call = { method: string; path: string; body: unknown; init?: RequestInit };
function fakeClient(
  handler: (method: string, path: string, body: unknown, init?: RequestInit) => unknown | Promise<unknown>,
  snapshot?: unknown,
) {
  const calls: Call[] = [];
  const client = {
    requestJson: async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const method = (init?.method ?? 'GET').toUpperCase();
      let body: unknown;
      if (typeof init?.body === 'string') {
        try { body = JSON.parse(init.body); } catch { body = init.body; }
      }
      calls.push({ method, path, body, init });
      return await handler(method, path, body, init) as T;
    },
    ...(snapshot !== undefined ? { getSnapshot: () => snapshot } : {}),
  } as unknown as ConfigLogsClient;
  return { client, calls };
}
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((res) => { resolve = res; }); return { promise, resolve }; };

{
  const schemaReply = {
    fields: { model: { type: 'string', category: 'general' }, 'agent.reasoning_effort': { type: 'select', options: ['low', 'high'] } },
    category_order: ['general', 'agent'],
  };
  const effectiveReply = { model: 'Luna Mini', agent: { reasoning_effort: 'medium' } };
  const explicitReply = { agent: { reasoning_effort: 'high' } };
  const { client, calls } = fakeClient((method, path) => {
    if (method === 'GET' && path === configSchemaPath('b a/星')) return schemaReply;
    if (method === 'GET' && path === configEffectivePath('b a/星')) return effectiveReply;
    if (method === 'GET' && path === configExplicitPath('b a/星')) return explicitReply;
    if (method === 'GET' && path === configIssuesPath('b a/星')) return { issues: [{ severity: 'warning', message: 'm', hint: 'h' }] };
    if (method === 'GET' && path === logsPath('b a/星')) return { file: 'agent', lines: [] };
    if (method === 'GET' && path === logsPath('b a/星', { file: 'gateway', lines: 200, level: 'error', search: 'x y' })) {
      return { file: 'gateway', lines: ['2026-01-01 ERROR gateway: Authorization: Bearer hidden-token\n'] };
    }
    throw httpError(404);
  });
  const api = createConfigLogsApi(client);
  deep(await api.fetchSchema('b a/星'), schemaReply);
  deep(await api.fetchConfig('b a/星'), { effective: effectiveReply, explicit: explicitReply });
  deep(await api.fetchIssues('b a/星'), [{ severity: 'warning', message: 'm', hint: 'h' }]);
  deep(await api.fetchLogs('b a/星'), { file: 'agent', lines: [] });
  const maskedLogs = await api.fetchLogs('b a/星', { file: 'gateway', lines: 200, level: 'error', search: 'x y' });
  eq(maskedLogs.file, 'gateway');
  eq(maskedLogs.lines.length, 1);
  assert(!maskedLogs.lines[0].includes('hidden-token'));
  assert(maskedLogs.lines[0].includes(SECRET_MASK));
  deep(calls.map((call) => `${call.method} ${call.path}`), [
    `GET ${configSchemaPath('b a/星')}`,
    `GET ${configEffectivePath('b a/星')}`,
    `GET ${configExplicitPath('b a/星')}`,
    `GET ${configIssuesPath('b a/星')}`,
    `GET ${logsPath('b a/星')}`,
    `GET ${logsPath('b a/星', { file: 'gateway', lines: 200, level: 'error', search: 'x y' })}`,
  ]);
  assert(calls.every((call) => call.path.includes('profile=') && !call.path.includes('profile=current')));
  assert(calls.every((call) => call.method === 'GET' && call.body === undefined));
}
{
  // Profile aliases / nano / stale liveness never reach the server.
  const { client, calls } = fakeClient(() => { throw Error('should not request'); });
  const api = createConfigLogsApi(client);
  for (const bad of ['', 'current', 'Current']) {
    for (const call of [
      () => api.fetchSchema(bad), () => api.fetchConfig(bad), () => api.fetchIssues(bad),
      () => api.fetchRaw(bad, true), () => api.fetchRaw(bad, false), () => api.fetchLogs(bad),
      () => api.saveConfigPatch(bad, { model: 'x' }),
      () => api.saveRaw(bad, { expected: { yaml: '', path: '' }, yamlText: 'a: 1\n', stepUp: true, confirmed: true }),
    ]) await rejectsWithKind(call(), 'request');
  }
  eq(calls.length, 0);

  const nanoClient = fakeClient(() => { throw Error('should not request'); }, { server: { version: 'nanohermes-v1' } });
  const nanoApi = createConfigLogsApi(nanoClient.client);
  await rejectsWithKind(nanoApi.fetchSchema('default'), 'unsupported');
  deep(await nanoApi.fetchSupport(), { nano: true, supported: false });
  eq(nanoClient.calls.length, 0);
  const nanoByStatus = createConfigLogsApi(fakeClient(() => { throw Error('nope'); }).client,
    { serverStatus: { version: 'nanohermes-v1' } as never });
  await rejectsWithKind(nanoByStatus.fetchConfig('default'), 'unsupported');

  // A response that arrives after isAlive turns false is discarded as stale.
  let alive = true;
  const pending = deferred<unknown>();
  const liveClient = fakeClient((_method, path) => {
    if (path === '/api/status') return { version: 'v1.1.2' };
    return pending.promise;
  });
  const liveApi = createConfigLogsApi(liveClient.client, { isAlive: () => alive });
  const read = liveApi.fetchSchema('default');
  alive = false;
  pending.resolve({ fields: {}, category_order: [] });
  await rejectsWithKind(read, 'stale');
  // Writes are refused before being sent once the screen is gone.
  const beforeCalls = liveClient.calls.length;
  await rejectsWithKind(liveApi.saveConfigPatch('default', { model: 'Mine' }, { baseline: { model: 'Luna Mini' } }), 'stale');
  eq(liveClient.calls.length, beforeCalls);

  // A nano check via /api/status caches support and then blocks data calls.
  const statusClient = fakeClient((_method, path) => {
    if (path === '/api/status') return { version: 'nanohermes-v1' };
    throw Error('should not request');
  });
  const statusApi = createConfigLogsApi(statusClient.client);
  deep(await statusApi.fetchSupport(), { nano: true, supported: false });
  await rejectsWithKind(statusApi.fetchIssues('default'), 'unsupported');
  eq(statusClient.calls.length, 1);
}
{
  // Malformed payloads are request errors, not crashes or unsupported.
  for (const reply of [null, {}, [], { fields: [] }, { fields: {}, category_order: 'x' }]) {
    const { client } = fakeClient(() => reply);
    await rejectsWithKind(createConfigLogsApi(client).fetchSchema('default'), 'request');
  }
  for (const reply of [null, {}, [], { lines: 'x' }, { lines: [1] }]) {
    const { client } = fakeClient(() => reply);
    await rejectsWithKind(createConfigLogsApi(client).fetchLogs('default'), 'request');
  }
  for (const reply of [null, {}, { issues: {} }, { issues: [{ message: 'm' }] }]) {
    const { client } = fakeClient(() => reply);
    await rejectsWithKind(createConfigLogsApi(client).fetchIssues('default'), 'request');
  }
  for (const reply of [null, {}, { yaml: 1, path: 'p' }, { yaml: '', path: 2 }]) {
    const { client } = fakeClient(() => reply);
    await rejectsWithKind(createConfigLogsApi(client).fetchRaw('default', true), 'request');
  }
}

// ---------------------------------------------------------------- PUT /api/config partial patch + read-back
{
  let effective: ConfigValues = { model: 'Luna Mini', agent: { reasoning_effort: 'medium', service_tier: 'normal' } };
  let dropManaged = false;
  const puts: { path: string; body: unknown }[] = [];
  const { client, calls } = fakeClient((method, path, body) => {
    if (method === 'PUT' && path === configEffectivePath('default')) {
      puts.push({ path, body });
      if (!dropManaged) {
        const patch = (body as { config: ConfigValues }).config;
        effective = {
          ...effective,
          agent: { ...(effective.agent as ConfigValues), ...(patch.agent as ConfigValues) },
        };
      }
      return { ok: true };
    }
    if (method === 'GET' && path === configEffectivePath('default')) return effective;
    throw httpError(404);
  });
  const api = createConfigLogsApi(client);
  const result = await api.saveConfigPatch('default',
    [
      { path: 'agent.reasoning_effort', value: 'high' },
      { path: 'model', value: 'Luna Mini' }, // unchanged against baseline: not sent
    ],
    { baseline: { model: 'Luna Mini', agent: { reasoning_effort: 'medium' } } });
  eq(puts.length, 1);
  deep(puts[0].body, { config: { agent: { reasoning_effort: 'high' } } });
  assert(!JSON.stringify(puts[0].body).includes('model'), 'the full GET object is never resent');
  eq((result.effective.agent as ConfigValues).reasoning_effort, 'high');
  deep(calls.map((call) => `${call.method} ${call.path}`), [
    `PUT ${configEffectivePath('default')}`,
    `GET ${configEffectivePath('default')}`,
  ]);

  // A managed key silently dropped by the server still answers ok: the read-back detects it.
  dropManaged = true;
  const callsBefore = calls.length;
  await rejects(api.saveConfigPatch('default', [{ path: 'agent.reasoning_effort', value: 'low' }],
    { baseline: { model: 'Luna Mini', agent: { reasoning_effort: 'high' } } }), (error: unknown) => {
    assert(error instanceof ConfigLogsApiError);
    eq(error.kind, 'not-applied');
    match(error.message, /反映されませんでした/);
    assert(!JSON.stringify(error).includes('medium'));
    return true;
  });
  eq(calls.length, callsBefore + 2);
  deep(calls[callsBefore].body, { config: { agent: { reasoning_effort: 'low' } } });

  // No change -> no PUT; dangerous path -> no PUT; server 400 detail/secret is not copied.
  const before = calls.length;
  await rejectsWithKind(api.saveConfigPatch('default', [{ path: 'model', value: 'Luna Mini' }], { baseline: { model: 'Luna Mini' } }), 'invalid');
  await rejectsWithKind(api.saveConfigPatch('default', [{ path: '__proto__.x', value: 1 }], { baseline: {} }), 'invalid');
  await rejectsWithKind(api.saveConfigPatch('default', [{ path: 'model', value: '••••' }], { baseline: {} }), 'invalid');
  await rejectsWithKind(api.saveConfigPatch('default', [{ path: 'model', value: 'Other' }]), 'invalid');
  eq(calls.length, before);
}
{
  const { client, calls } = fakeClient(() => { throw httpError(400, 'secret server detail sk-1234567890'); });
  await rejects(createConfigLogsApi(client).saveConfigPatch('default', [{ path: 'model', value: 'X' }], { baseline: { model: 'Luna Mini' } }), (error: unknown) => {
    assert(error instanceof ConfigLogsApiError);
    eq(error.kind, 'invalid'); eq(error.status, 400);
    match(error.message, /受け付けられませんでした/);
    assert(!error.message.includes('secret') && !JSON.stringify(error).includes('sk-1234567890'));
    return true;
  });
  eq(calls.length, 1);
  for (const [error, kind] of [
    [httpError(409), 'conflict'], [httpError(403), 'auth'], [httpError(404), 'unsupported'], [networkError(), 'temporary'],
    [Error('Test authority required'), 'read-only'],
  ] as const) {
    const f = fakeClient(() => { throw error; });
    await rejectsWithKind(createConfigLogsApi(f.client).saveConfigPatch('default', [{ path: 'model', value: 'X' }], { baseline: { model: 'Luna Mini' } }), kind);
  }
  const notOk = fakeClient(() => ({ ok: false }));
  await rejectsWithKind(createConfigLogsApi(notOk.client).saveConfigPatch('default', [{ path: 'model', value: 'X' }], { baseline: { model: 'Luna Mini' } }), 'request');
  const malformed = fakeClient((method, path) => {
    if (method === 'PUT') return { ok: true };
    if (path === configEffectivePath('default')) return null;
    throw httpError(404);
  });
  await rejectsWithKind(createConfigLogsApi(malformed.client).saveConfigPatch('default', [{ path: 'model', value: 'X' }], { baseline: { model: 'Luna Mini' } }), 'request');
}

// ---------------------------------------------------------------- raw YAML: step-up, confirmation, re-GET conflict
{
  let remote: RawConfig = { yaml: 'model: Luna Mini\nagent:\n  reasoning_effort: medium\n', path: 'demo/profiles/default/config.yaml' };
  const writes: unknown[] = [];
  const { client, calls } = fakeClient((method, path, body) => {
    if (method === 'GET' && path === configRawPath('default')) return remote;
    if (method === 'PUT' && path === configRawPath('default')) {
      writes.push(body);
      return { ok: true };
    }
    throw httpError(404);
  });
  const api = createConfigLogsApi(client);
  await rejectsWithKind(api.fetchRaw('default', false), 'confirmation');
  eq(calls.length, 0);
  const shown = await api.fetchRaw('default', true);
  deep(shown, remote);

  const expected = { ...shown };
  await rejectsWithKind(api.saveRaw('default', { expected, yamlText: 'model: X\n', stepUp: false, confirmed: true }), 'confirmation');
  await rejectsWithKind(api.saveRaw('default', { expected, yamlText: 'model: X\n', stepUp: true, confirmed: false }), 'confirmation');
  await rejectsWithKind(api.saveRaw('default', {
    expected, yamlText: maskSensitiveText('model: X\napi_key: sk-abcdefghijklmnop\n'), stepUp: true, confirmed: true,
  }), 'invalid');
  eq(writes.length, 0, 'no PUT before step-up/confirmation/mask checks');
  eq(calls.filter((call) => call.method === 'PUT').length, 0);

  const nextYaml = 'model: Luna Plus\nagent:\n  reasoning_effort: high\n';
  const putStart = calls.length;
  deep(await api.saveRaw('default', { expected, yamlText: nextYaml, stepUp: true, confirmed: true }), { ok: true });
  const rawCalls = calls.slice(putStart);
  deep(rawCalls.map((call) => `${call.method} ${call.path}`), [
    `GET ${configRawPath('default')}`,
    `PUT ${configRawPath('default')}`,
  ]);
  deep(rawCalls[1].body, { yaml_text: nextYaml }, 'raw PUT body is {yaml_text} only');
  assert(!('profile' in (rawCalls[1].body as Record<string, unknown>)));

  // A conflict (changed yaml or path) aborts before PUT.
  const conflictBaseline = { ...shown };
  remote = { ...remote, yaml: remote.yaml + '# changed elsewhere\n' };
  const beforeConflict = calls.length;
  await rejects(api.saveRaw('default', { expected: conflictBaseline, yamlText: nextYaml, stepUp: true, confirmed: true }), (error: unknown) => {
    assert(error instanceof ConfigLogsApiError);
    eq(error.kind, 'conflict');
    match(error.message, /変更されました/);
    return true;
  });
  eq(calls.length, beforeConflict + 1);
  eq(calls.at(-1)?.method, 'GET');
  remote = { ...remote, yaml: conflictBaseline.yaml, path: 'other/config.yaml' };
  await rejectsWithKind(api.saveRaw('default', { expected: conflictBaseline, yamlText: nextYaml, stepUp: true, confirmed: true }), 'conflict');
  eq(calls.filter((call) => call.method === 'PUT').length, 1);
}
{
  // Raw server 400 and 409 mapping, malformed raw body, PUT ok false.
  for (const [status, kind, message] of [[400, 'invalid', /YAML の形式/], [409, 'conflict', /管理/]] as const) {
    const raw = { yaml: 'model: X\n', path: 'p' };
    const { client } = fakeClient((method) => {
      if (method === 'GET') return raw;
      throw httpError(status, 'Invalid YAML: api_key=sk-secret-value');
    });
    await rejects(createConfigLogsApi(client).saveRaw('default', { expected: raw, yamlText: 'a: [\n', stepUp: true, confirmed: true }), (error: unknown) => {
      assert(error instanceof ConfigLogsApiError);
      eq(error.kind, kind); eq(error.status, status); match(error.message, message);
      assert(!error.message.includes('sk-secret-value') && !JSON.stringify(error).includes('sk-secret-value'));
      return true;
    });
  }
  const raw = { yaml: 'model: X\n', path: 'p' };
  const notOk = fakeClient((method) => (method === 'GET' ? raw : { ok: false }));
  await rejectsWithKind(createConfigLogsApi(notOk.client).saveRaw('default', { expected: raw, yamlText: 'a: 1\n', stepUp: true, confirmed: true }), 'request');
  const badExpected = fakeClient(() => raw);
  await rejectsWithKind(createConfigLogsApi(badExpected.client).saveRaw('default',
    { expected: { yaml: 'x', path: 1 } as never, yamlText: 'a: 1\n', stepUp: true, confirmed: true }), 'invalid');
  eq(badExpected.calls.length, 0);
}
{
  // A screen that goes away during the re-GET must not send the PUT; an account change invalidates reads.
  let alive = true;
  const raw = { yaml: 'model: X\n', path: 'p' };
  const { client, calls } = fakeClient((method) => {
    if (method === 'GET') { alive = false; return raw; }
    return { ok: true };
  });
  const api = createConfigLogsApi(client, { isAlive: () => alive });
  await rejectsWithKind(api.saveRaw('default', { expected: raw, yamlText: 'a: 1\n', stepUp: true, confirmed: true }), 'stale');
  eq(calls.filter((call) => call.method === 'PUT').length, 0);

  const pending = deferred<unknown>();
  const switchClient = fakeClient(() => pending.promise);
  const switchApi = createConfigLogsApi(switchClient.client);
  const inFlight = switchApi.fetchSchema('default');
  await switchAccount('account-config-logs', cleanup);
  pending.resolve({ fields: {}, category_order: [] });
  await rejectsWithKind(inFlight, 'stale');
  await rejectsWithKind(switchApi.fetchSchema('default'), 'stale');
  eq(switchClient.calls.length, 1);
}

// ---------------------------------------------------------------- DemoBackend endpoints
{
  const demo = new DemoBackend();
  const getJson = async (path: string) => (await demo.http(path)).json() as Promise<any>;
  const putJson = (path: string, body: unknown) => demo.http(path, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const schemaDefault = await getJson('/api/config/schema?profile=default');
  assert(schemaDefault.fields['agent.reasoning_effort']);
  assert(schemaDefault.category_order.includes('agent'));
  deep(schemaDefault.fields.model.options, ['Luna Mini', 'Luna Plus']);
  // Schema is profile-scoped: the profile's configured provider/model changes options.
  demo.rpc('profiles.configure', { name: 'research-bot', model: 'Sonnet', provider: 'anthropic-demo' });
  const schemaResearch = await getJson('/api/config/schema?profile=research-bot');
  deep(schemaResearch.fields.model.options, ['Sonnet']);
  deep((await getJson('/api/config/schema?profile=default')).fields.model.options, ['Luna Mini', 'Luna Plus']);

  const effective = await getJson('/api/config?profile=default');
  deep(effective.agent, { reasoning_effort: 'medium' });
  deep(effective.approvals, { mode: 'smart' });
  eq(effective.model, 'Luna Mini');
  deep(effective.memory, {
    memory_enabled: true, user_profile_enabled: true, memory_char_limit: 2200, user_char_limit: 1375,
  });
  eq(effective.display.language, 'ja');
  eq(effective.logging.level, 'INFO');
  const explicit = await getJson('/api/config?profile=default&include_defaults=false');
  eq(explicit.model, 'Luna Mini');
  deep(explicit.agent, { reasoning_effort: 'medium' });
  eq('memory' in explicit, false, 'unset keys are absent from explicit config');
  const explicitResearch = await getJson('/api/config?profile=research-bot&include_defaults=false');
  deep(explicitResearch.display, { language: 'ja', show_reasoning: true });

  // Issues start clean, then reflect raw mappings the server would warn about.
  deep((await getJson('/api/config/issues?profile=default')).issues, []);
  await putJson('/api/config/raw?profile=default', { yaml_text: 'model: ""\nagent: broken\napprovals:\n  mode: auto\n' });
  const issueResult = (await getJson('/api/config/issues?profile=default')).issues as { severity: string; message: string; hint?: string }[];
  assert(issueResult.some((issue) => /agent/.test(issue.message)));
  assert(issueResult.some((issue) => /model/.test(issue.message)));
  assert(issueResult.some((issue) => /approvals\.mode/.test(issue.message)));
  assert(issueResult.every((issue) => typeof issue.severity === 'string' && typeof issue.message === 'string'));
  deep((await getJson('/api/config/issues?profile=research-bot')).issues, []);
  await putJson('/api/config/raw?profile=default', { yaml_text: 'model: Luna Mini\nagent:\n  reasoning_effort: medium\n' });

  // Partial PUT updates only sent keys and keeps the legacy tolerant behavior for wrong types.
  await putJson('/api/config?profile=default', {
    config: { agent: { reasoning_effort: 'high' }, display: { language: 'en' }, memory: { memory_char_limit: 3000 } },
  });
  const patched = await getJson('/api/config?profile=default');
  deep(patched.agent, { reasoning_effort: 'high' });
  eq(patched.approvals.mode, 'smart');
  eq(patched.bot_desktop.auto_start, false);
  eq(patched.display.language, 'en');
  eq(patched.memory.memory_char_limit, 3000);
  eq(patched.memory.user_char_limit, 1375);
  await putJson('/api/config?profile=default', { config: { bot_desktop: { auto_start: true } } });
  await putJson('/api/config?profile=default', { config: { approvals: { mode: 'off' }, bot_desktop: { auto_start: 'false' } } });
  const tolerant = await getJson('/api/config?profile=default');
  eq(tolerant.approvals.mode, 'off');
  eq(tolerant.bot_desktop.auto_start, true, 'wrong-typed legacy value is ignored');
  const explicitPatched = await getJson('/api/config?profile=default&include_defaults=false');
  deep(explicitPatched.agent, { reasoning_effort: 'high' });
  deep(explicitPatched.display, { language: 'en' });
  deep(explicitPatched.memory, { memory_char_limit: 3000 });
  eq(explicitPatched.bot_desktop.auto_start, true);

  // Raw YAML GET/PUT (full replacement, profile path, model sync to the profile row).
  const rawDefault = await getJson('/api/config/raw?profile=default');
  eq(rawDefault.path, 'demo/profiles/default/config.yaml');
  assert.match(rawDefault.yaml, /reasoning_effort: high/);
  const nextRaw = 'model: Luna Plus\nagent:\n  reasoning_effort: low\nmemory:\n  memory_char_limit: 2500\n';
  deep(await (await putJson('/api/config/raw?profile=default', { yaml_text: nextRaw })).json(), { ok: true });
  const afterRaw = await getJson('/api/config?profile=default');
  eq(afterRaw.model, 'Luna Plus');
  eq(afterRaw.agent.reasoning_effort, 'low');
  eq(afterRaw.memory.memory_char_limit, 2500);
  eq(afterRaw.approvals.mode, 'smart', 'omitted sections fall back to defaults');
  assert(demo.profiles.find((row) => row.name === 'default')?.model === 'Luna Plus');
  const explicitAfterRaw = await getJson('/api/config?profile=default&include_defaults=false');
  assert(!('approvals' in explicitAfterRaw));

  // Invalid raw bodies/YAML are 400; the previous config is untouched.
  const rawBeforeInvalid = (await getJson('/api/config/raw?profile=default')).yaml;
  for (const badYaml of [': [', '- one\n- two\n', 'just a scalar\n', '', 'a: &a\n  self: *a\n']) {
    assert.throws(() => putJson('/api/config/raw?profile=default', { yaml_text: badYaml }), (error: unknown) => {
      const err = error as { status?: number; detail?: string };
      eq(err.status, 400, JSON.stringify(badYaml));
      return true;
    });
  }
  assert.throws(() => putJson('/api/config/raw?profile=default', {}), (error: unknown) => (error as { status?: number }).status === 400);
  assert.throws(() => putJson('/api/config/raw?profile=default', { yaml_text: 1 }), (error: unknown) => (error as { status?: number }).status === 400);
  eq((await getJson('/api/config/raw?profile=default')).yaml, rawBeforeInvalid);
  assert.throws(() => putJson('/api/config?profile=default', {}), (error: unknown) => (error as { status?: number }).status === 400);
  assert.throws(() => putJson('/api/config?profile=default', { config: [] }), (error: unknown) => (error as { status?: number }).status === 400);
  assert.throws(() => demo.http('/api/config?profile=default', { method: 'PUT', body: 'not json' }), (error: unknown) => (error as { status?: number }).status === 400);
  assert.throws(() => demo.http('/api/config/raw?profile=default', { method: 'POST', body: '{}' }), (error: unknown) => (error as { status?: number }).status === 405);
  assert.throws(() => demo.http('/api/config/raw?profile=ghost'), (error: unknown) => (error as { status?: number }).status === 404);
  // js-yaml parsed without Date/cycle leakage and CORE_SCHEMA booleans work.
  await putJson('/api/config/raw?profile=default', { yaml_text: 'model: Luna Mini\nagent:\n  reasoning_effort: medium\ndisplay:\n  show_reasoning: false\n' });
  eq((await getJson('/api/config?profile=default')).display.show_reasoning, false);

  // Pseudo logs: level threshold (with continuation carry), search, line limits, profile scoping, 400s.
  const logsDefault = await getJson('/api/logs?profile=default&file=agent&lines=100&level=ALL');
  eq(logsDefault.file, 'agent'); eq(logsDefault.lines.length, 100);
  const logs200 = await getJson('/api/logs?profile=default&file=agent&lines=200&level=ALL');
  eq(logs200.lines.length, 200);
  const logs500 = await getJson('/api/logs?profile=default&file=gateway&lines=500&level=ALL');
  eq(logs500.lines.length, 500);
  assert(logsDefault.lines.some((line: string) => line.includes('Authorization: Bearer demo-bearer-token-12345')));
  const errorsOnly = await getJson('/api/logs?profile=default&file=agent&lines=500&level=ERROR');
  assert(errorsOnly.lines.length > 0 && errorsOnly.lines.length < 500);
  assert(errorsOnly.lines.some((line: string) => line.includes(' ERROR ')));
  assert(errorsOnly.lines.some((line: string) => line.includes('Traceback')));
  assert(errorsOnly.lines.every((line: string) => !/ (DEBUG|INFO|WARNING) /.test(line)));
  const criticalOnly = await getJson('/api/logs?profile=default&file=agent&lines=500&level=CRITICAL');
  eq(criticalOnly.lines.length, 1);
  assert(criticalOnly.lines[0].includes(' CRITICAL '));
  assert(!criticalOnly.lines[0].includes('Traceback'), 'continuation inherits the prior ERROR record and is excluded');
  const searched = await getJson(`/api/logs?profile=default&file=agent&lines=500&level=ALL&search=${encodeURIComponent('lunabeam')}`);
  assert(searched.lines.length > 0 && searched.lines.length < 500);
  assert(searched.lines.every((line: string) => line.toLowerCase().includes('lunabeam')));
  const searchedAndLevel = await getJson(`/api/logs?profile=research-bot&file=gateway&lines=500&level=CRITICAL&search=lunabeam`);
  eq(searchedAndLevel.lines.length, 0, 'level and search both apply (and logs are per profile)');
  const defaultTail = (await getJson('/api/logs?profile=default&file=agent&lines=100&level=ALL')).lines as string[];
  const researchTail = (await getJson('/api/logs?profile=research-bot&file=agent&lines=100&level=ALL')).lines as string[];
  assert(defaultTail.some((line) => line.includes('profile=default')) && !defaultTail.some((line) => line.includes('profile=research-bot')));
  assert(researchTail.some((line) => line.includes('profile=research-bot')) && !researchTail.some((line) => line.includes('profile=default')));
  for (const badPath of [
    '/api/logs?profile=default&file=errors&lines=100',
    '/api/logs?profile=default&file=agent&lines=abc',
    '/api/logs?profile=default&file=agent&lines=100&component=unknown',
    '/api/logs?profile=ghost&file=agent&lines=100',
  ]) assert.throws(() => demo.http(badPath), (error: unknown) => (error as { status?: number }).status === 400 || (error as { status?: number }).status === 404);
}

// ---------------------------------------------------------------- DemoBackend through HermesClient + API
{
  const storage = { load: async () => null, save: async () => {}, clear: async () => {} };
  const client = new HermesClient({ storage });
  const backend = new DemoBackend();
  await client.startDemo(backend);
  const api = createConfigLogsApi(client);
  deep(await api.fetchSupport(), { nano: false, supported: true });
  const schema = await api.fetchSchema('default');
  assert(schema.fields.model);
  const snapshot = await api.fetchConfig('default');
  deep(snapshot.effective.agent, { reasoning_effort: 'medium' });
  eq('memory' in snapshot.explicit, false);
  deep(await api.fetchIssues('default'), []);

  const saved = await api.saveConfigPatch('default',
    [{ path: 'agent.reasoning_effort', value: 'high' }],
    { baseline: snapshot.effective });
  deep((saved.effective.agent as ConfigValues), { reasoning_effort: 'high' });
  const afterSave = await api.fetchConfig('default');
  deep(afterSave.explicit.agent, { reasoning_effort: 'high' });

  const raw = await api.fetchRaw('default', true);
  eq(raw.path, 'demo/profiles/default/config.yaml');
  await rejectsWithKind(api.saveRaw('default', { expected: raw, yamlText: raw.yaml, stepUp: false, confirmed: true }), 'confirmation');
  // Change the file behind the editor's back -> re-GET conflict before PUT.
  const remoteYaml = raw.yaml + 'display:\n  language: en\n';
  await backend.http('/api/config/raw?profile=default', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ yaml_text: remoteYaml }),
  });
  await rejectsWithKind(api.saveRaw('default', { expected: raw, yamlText: raw.yaml + '# stale\n', stepUp: true, confirmed: true }), 'conflict');
  const fresh = await api.fetchRaw('default', true);
  await rejects(api.saveRaw('default', {
    expected: fresh, yamlText: 'model: X\napi_key: sk-abcdefghijklmnop\n  broken: [\n', stepUp: true, confirmed: true,
  }), (error: unknown) => {
    assert(error instanceof ConfigLogsApiError);
    eq(error.kind, 'invalid'); eq(error.status, 400); match(error.message, /YAML の形式/);
    assert(!error.message.includes('api_key') && !JSON.stringify(error).includes('sk-abcdefghijklmnop'));
    return true;
  });
  deep(await api.fetchRaw('default', true), fresh, 'invalid raw YAML leaves the config untouched');
  deep(await api.saveRaw('default', { expected: fresh, yamlText: fresh.yaml, stepUp: true, confirmed: true }), { ok: true });

  const logs = await api.fetchLogs('default', { file: 'agent', lines: 100, level: 'ALL', search: 'Authorization' });
  assert(logs.lines.length >= 1);
  assert(logs.lines.every((line) => !line.includes('demo-bearer-token-12345') && !line.includes('demo-api-key-abcdef123456')));
  assert(logs.lines.some((line) => line.includes(SECRET_MASK)));
  const emptySearch = await api.fetchLogs('default', { file: 'gateway', lines: 100, level: 'CRITICAL', search: 'no-such-term' });
  deep(emptySearch, { file: 'gateway', lines: [] });
  const viaClientRawLogs = await client.requestJson<{ lines: string[] }>('/api/logs?profile=default&file=agent&lines=100&level=ALL&search=' + encodeURIComponent('Authorization'));
  assert(viaClientRawLogs.lines.some((line) => line.includes('demo-bearer-token-12345')), 'masking happens in the API layer, not the demo server');
  client.stopDemo();
}

// ---------------------------------------------------------------- logs: step-up-only unmasking
{
  const secretLine = '2026-01-01 ERROR gateway: Authorization: Bearer hidden-token-123\n';
  const query = { file: 'gateway' as const, lines: 200 as const, level: 'error' as const, search: 'x y' };
  const { client, calls } = fakeClient(() => ({ file: 'gateway', lines: [secretLine] }));
  const api = createConfigLogsApi(client);
  const maskedDefault = await api.fetchLogs('default', query);
  const maskedFalse = await api.fetchLogs('default', query, false);
  const raw = await api.fetchLogs('default', query, true);
  for (const result of [maskedDefault, maskedFalse]) {
    eq(result.lines.length, 1);
    assert(!result.lines[0].includes('hidden-token-123'));
    assert(result.lines[0].includes(SECRET_MASK));
  }
  eq(raw.lines[0], secretLine, 'stepUp=true returns the unmasked lines for the temporary reveal');
  deep(calls.map((call) => `${call.method} ${call.path}`), [
    `GET ${logsPath('default', query)}`,
    `GET ${logsPath('default', query)}`,
    `GET ${logsPath('default', query)}`,
  ], 'unmasking never changes the profile-scoped URL nor adds query parameters');
  await rejectsWithKind(api.fetchLogs('default', query, 'yes' as never), 'invalid');
  eq(calls.length, 3, 'a non-boolean third argument is refused before any request');
}

// ---------------------------------------------------------------- config UI pure draft/diff/search rules
{
  const schema: ConfigSchema = {
    category_order: ['logging', 'general', 'agent', 'memory', 'extra'],
    fields: {
      'logging.level': { type: 'select', options: ['INFO', 'ERROR'], category: 'logging', description: 'ログレベル' },
      model: { type: 'string', category: 'general', description: '使用するモデル' },
      'general.name': { type: 'string', category: 'general', description: '名前' },
      api_key: { type: 'string', category: 'general', description: 'API キー' },
      'agent.reasoning_effort': { type: 'select', options: ['low', 'medium', 'high'], category: 'agent', description: '思考の深さ' },
      'memory.memory_enabled': { type: 'boolean', category: 'memory', description: 'メモリを有効にする' },
      'memory.memory_char_limit': { type: 'number', category: 'memory', description: '文字数上限' },
      'memory.memory_integer': { type: 'integer', category: 'memory', description: '整数設定' },
      'extra.items': { type: 'list', category: 'extra', description: '項目一覧' },
      'no_category.note': { type: 'string', description: 'メモ' },
    },
  };
  const groups = groupConfigFields(schema);
  deep(groups.map((group) => group.id), ['logging', 'general', 'agent', 'memory', 'extra', 'other']);
  eq(groups[0]?.label, 'ログ');
  eq(groups[5]?.label, 'その他');
  const entries = Object.fromEntries(groups.flatMap((group) => group.fields.map((entry) => [entry.path, entry])));
  eq(entries['logging.level']?.kind, 'select');
  eq(entries.model?.kind, 'string');
  eq(entries.api_key?.secret, true);
  eq(entries.model?.secret, false);
  eq(entries['memory.memory_enabled']?.kind, 'boolean');
  eq(entries['memory.memory_char_limit']?.kind, 'number');
  eq(entries['extra.items']?.kind, 'complex');
  eq(configFieldKind({ type: 'dict' }), 'complex');
  eq(configFieldKind({ type: 'maybe' }), 'complex');
  deep(filterConfigGroups(groups, '思考').map((group) => group.id), ['agent']);
  deep(filterConfigGroups(groups, 'api_key').map((group) => group.fields.map((entry) => entry.path)), [['api_key']]);
  deep(filterConfigGroups(groups, '   ').map((group) => group.id), groups.map((group) => group.id));
  deep(filterConfigGroups(groups, 'zzz-no-match'), []);

  const effective: ConfigValues = {
    model: 'Luna Mini',
    general: { name: 'Luna' },
    api_key: 'sk-old-secret-000000',
    agent: { reasoning_effort: 'medium' },
    memory: { memory_enabled: false, memory_char_limit: 2200, memory_integer: 5 },
    logging: { level: 'INFO' },
  };
  const explicit: ConfigValues = {
    agent: { reasoning_effort: 'medium' },
    memory: { memory_char_limit: 2200 },
  };
  deep(configValueSource(effective, explicit, 'agent.reasoning_effort'), { explicit: true, text: '明示値' });
  deep(configValueSource(effective, explicit, 'model'), { explicit: false, text: '既定値' });
  deep(configValueSource(effective, explicit, 'missing.path'), { explicit: false, text: '未設定' });
  eq(configValueText('sk-abcdefghijklmnop', true), SECRET_MASK);
  assert(!configValueText('Authorization: Bearer abc.def.ghi').includes('abc.def.ghi'));
  eq(configValueText(true), 'オン');
  eq(configValueText(2200), '2200');
  eq(configValueText(['a', 'b']), 'リスト（2件）');
  eq(configValueText({ a: 1 }), '複合値');
  eq(configValueText(undefined), '未設定');
  eq(configInputText(entries.api_key!, 'sk-old-secret-000000', false), '');
  eq(configInputText(entries.api_key!, 'sk-old-secret-000000', true), 'sk-old-secret-000000');
  assert(!configInputText(entries.model!, 'Bearer abc.def.ghi', false).includes('abc.def.ghi'));
  const optionLabels = configSelectOptions({ options: ['INFO', 'ERROR', 'sk-secret-1234567890', true, 3] }).map((option) => option.label);
  deep(optionLabels, ['INFO', 'ERROR', SECRET_MASK, 'オン', '3']);

  const drafts: ConfigDrafts = {
    'memory.memory_char_limit': { kind: 'text', text: '3000' },
    'memory.memory_enabled': { kind: 'boolean', value: true },
    'memory.memory_integer': { kind: 'text', text: '4.5' },
    'agent.reasoning_effort': { kind: 'select', value: 'high' },
    'general.name': { kind: 'text', text: '••••' },
    'extra.items': { kind: 'text', text: 'x' },
    api_key: { kind: 'text', text: 'sk-new-secret-111111' },
    model: { kind: 'text', text: 'Luna Mini' },
    'no_category.note': { kind: 'text', text: 'Authorization: Bearer abc.def.ghi' },
  };
  const result = configDraftChanges(groups, effective, drafts);
  deep(result.changes, [
    { path: 'api_key', value: 'sk-new-secret-111111' },
    { path: 'agent.reasoning_effort', value: 'high' },
    { path: 'memory.memory_enabled', value: true },
    { path: 'memory.memory_char_limit', value: 3000 },
    { path: 'no_category.note', value: 'Authorization: Bearer abc.def.ghi' },
  ]);
  deep(Object.keys(result.errors), ['general.name', 'memory.memory_integer', 'extra.items']);
  match(result.errors['general.name'] ?? '', /伏せ字/);
  match(result.errors['memory.memory_integer'] ?? '', /整数/);
  match(result.errors['extra.items'] ?? '', /Raw YAML/);
  deep(result.views.find((view) => view.path === 'api_key'), {
    path: 'api_key', title: 'API キー', before: '••••', after: '••••', secret: true,
  });
  const noteView = result.views.find((view) => view.path === 'no_category.note');
  assert(noteView && !noteView.after.includes('abc.def.ghi') && noteView.after.includes(SECRET_MASK));
  eq(result.views.some((view) => view.path === 'model'), false, 'unchanged values stay out of the diff');
  assert(!JSON.stringify(result.views).includes('sk-new-secret-111111'), 'draft diffs never expose a new secret');
  assert(!JSON.stringify(result.views).includes('abc.def.ghi'), 'embedded credentials are masked in the diff');
  // invalid numbers stay out of the changes and nothing is sent for empty drafts
  deep(configDraftChanges(groups, effective, {
    'memory.memory_char_limit': { kind: 'text', text: 'abc' },
  }).changes, []);
  match(configDraftChanges(groups, effective, {
    'memory.memory_char_limit': { kind: 'text', text: 'abc' },
  }).errors['memory.memory_char_limit'] ?? '', /数値/);

  const issue = formatConfigIssue({ severity: 'warning', message: 'api_key=sk-secret-1234567890', hint: 'Bearer abc.def.ghi' });
  eq(issue.label, '警告');
  eq(issue.tone, 'warning');
  assert(!issue.message.includes('sk-secret-1234567890') && issue.message.includes(SECRET_MASK));
  assert(!String(issue.hint).includes('abc.def.ghi') && String(issue.hint).includes(SECRET_MASK));
  eq(formatConfigIssue({ severity: 'error', message: 'x' }).label, 'エラー');
  eq(formatConfigIssue({ severity: 'info', message: 'x' }).label, '情報');
}

// ---------------------------------------------------------------- logs UI helpers + stale response gate
{
  deep(LOG_LEVEL_OPTIONS.map((option) => option.value), ['ALL', 'ERROR', 'WARNING', 'INFO', 'DEBUG', 'CRITICAL']);
  assert(LOG_AUTO_REFRESH_MS > 0);
  eq(normalizeLogSearch('  foo  '), 'foo');
  eq(normalizeLogSearch('   '), undefined);
  eq(joinLogLines(['a\n', 'b\n']), 'a\nb');
  eq(joinLogLines(['a', 'b']), 'a\nb');
  eq(joinLogLines([]), '');
  eq(logsAutoRefreshActive({ autoRefresh: true, appActive: true, focused: true }), true);
  for (const state of [
    { autoRefresh: false, appActive: true, focused: true },
    { autoRefresh: true, appActive: false, focused: true },
    { autoRefresh: true, appActive: true, focused: false },
  ]) eq(logsAutoRefreshActive(state), false);
  const gate = createLatestGate();
  let shown = 'masked';
  const oldReveal = gate.next();
  const newerMasked = gate.next();
  // An older unmasked response arriving after a newer request must not restore the reveal.
  if (gate.isCurrent(oldReveal)) shown = 'unmasked';
  if (gate.isCurrent(newerMasked)) shown = 'masked';
  eq(shown, 'masked');
  gate.invalidate();
  if (gate.isCurrent(newerMasked)) shown = 'stale';
  eq(shown, 'masked');
}

// ---------------------------------------------------------------- UI navigation + protection invariants
{
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const configSrc = read('../src/features/bots/BotConfigScreen.tsx');
  const logsSrc = read('../src/features/bots/BotLogsScreen.tsx');
  const detailSrc = read('../src/features/bots/BotDetailScreen.tsx');
  const typesSrc = read('../src/navigation/types.ts');
  const navSrc = read('../src/navigation/AppNavigator.tsx');

  assert.match(typesSrc, /BotConfig: \{ profile: string; botName\?: string \};/);
  assert.match(typesSrc, /BotLogs: \{ profile: string; botName\?: string \};/);
  assert.match(navSrc, /<Stack\.Screen name="BotConfig" component=\{BotConfigScreen\} \/>/);
  assert.match(navSrc, /<Stack\.Screen name="BotLogs" component=\{BotLogsScreen\} \/>/);
  assert.match(detailSrc, /<PaperHeading>詳細設定<\/PaperHeading>/);
  assert.match(detailSrc, /navigation\.navigate\('BotConfig', \{ profile, botName: bot\.name \}\)/);
  assert.match(detailSrc, /navigation\.navigate\('BotLogs', \{ profile, botName: bot\.name \}\)/);

  for (const src of [configSrc, logsSrc]) {
    assert.doesNotMatch(src, /AsyncStorage|SecureStore|localStorage|expo-file-system|expo-clipboard/,
      'config/log screens keep no persistent secret storage');
    assert.doesNotMatch(src, /\bconsole\.(?:log|warn|error)\(/);
    assert.match(src, /useSyncExternalStore\(onAccountChange, currentAccount\)/);
    assert.match(src, /useIsFocused\(\)/);
    assert.match(src, /\{focused \? \(/);
    assert.match(src, /key=\{`\$\{profile\}:\$\{account\.scope \?\? ''\}:\$\{account\.epoch\}`\}/);
  }

  assert.match(configSrc, /useStepUp\(profile, 'raw'\)/);
  assert.match(configSrc, /api\.fetchRaw\(profile, true\)/);
  eq((configSrc.match(/fetchRaw\(/g) ?? []).length, 1, 'raw data is only fetched after step-up');
  assert.match(configSrc, /saveRaw\(profile, \{ expected, yamlText: text, stepUp: true, confirmed: true \}\)/);
  assert.match(configSrc, /title="Raw YAML を保存しますか？"/);
  assert.match(configSrc, /usePreventRemove/);
  assert.match(configSrc, /ファイル全体を置き換えます。コメントと書式は保持されません/);
  assert.match(configSrc, /Raw YAML で編集/);
  assert.match(configSrc, /saveConfigPatch\(profile, draftResult\.changes, \{ baseline: effective \}\)/);
  assert.match(configSrc, /canWriteProfile\(profile\)/);
  assert.match(configSrc, /TEST_MODE_NOTICE/);
  assert.match(configSrc, /formatConfigIssue/);
  assert.match(configSrc, /AppState\.addEventListener\('change'/);
  assert.match(configSrc, /next !== 'background'/);
  assert.match(configSrc, /setMaskEpoch/);
  assert.match(configSrc, /setRawHidden\(true\)/);
  assert.match(configSrc, /setRaw\(null\)/);
  assert.match(configSrc, /setDrafts\(\{\}\)/);
  assert.match(configSrc, /configLogsErrorMessage/);
  assert.doesNotMatch(configSrc, /\b(?:error|err|failure|e)\.message\b/, 'server details are never rendered directly');
  assert.match(configSrc, /未保存の変更/);
  assert.match(configSrc, /openCats/);
  assert.match(configSrc, /discardAsk/);

  assert.match(logsSrc, /useStepUp\(profile, 'logs'\)/);
  const revealFn = logsSrc.slice(logsSrc.indexOf('const revealLogs'), logsSrc.indexOf('const hideReveal'));
  assert.match(revealFn, /await authorize\('ログの秘密情報を表示する', stillHere\)/);
  assert.ok(revealFn.indexOf('await authorize') < revealFn.indexOf('runFetch(true, true, token)'),
    'logs are only fetched unmasked after step-up succeeds');
  assert.match(logsSrc, /api\.fetchLogs\(profile, queryRef\.current, unmasked\)/);
  assert.match(logsSrc, /maskLogLines\(raw\)/);
  assert.match(logsSrc, /maskLogLines\(result\.lines\)/);
  assert.match(logsSrc, /AppState\.addEventListener\('change'/);
  assert.match(logsSrc, /next === 'background'/);
  assert.match(logsSrc, /remaskRef\.current\(\)/);
  assert.match(logsSrc, /createLatestGate/);
  assert.match(logsSrc, /gate\.isCurrent\(token\)/);
  assert.match(logsSrc, /logsAutoRefreshActive/);
  assert.match(logsSrc, /setInterval/);
  assert.match(logsSrc, /clearInterval/);
  assert.match(logsSrc, /LOG_SEARCH_DEBOUNCE_MS/);
  assert.match(logsSrc, /onSubmitEditing=\{submitSearch\}/);
  assert.match(logsSrc, /LOG_FILE_OPTIONS/);
  assert.match(logsSrc, /LOG_LINE_OPTIONS/);
  assert.match(logsSrc, /LOG_LEVEL_OPTIONS/);
  assert.match(logsSrc, /行を折り返す/);
  assert.match(logsSrc, /joinLogLines/);
  assert.match(logsSrc, /fontStyle\('400', true\)/);
  assert.match(logsSrc, /title="ログがありません"/);
  assert.match(logsSrc, /setLogLines\(next\)/);
  assert.match(logsSrc, /revealedRef\.current/);
}

console.log('config logs: URLs/profile guard, key/patch/mask rules, errors, fake client, demo config/raw/logs, UI protection OK');
