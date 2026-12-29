// bun poc/test-config-logs.ts — #293 config/logs data layer: pure key/patch/mask rules,
// profile-guard/error/nano/stale handling over a fake signed-in client, the DemoBackend
// profile-scoped config/schema/issues/raw-YAML/logs endpoints (including js-yaml errors),
// plus bun-mocked Config/Logs/ApprovalRow screen behaviour for masks, confirmations and stale responses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { HermesClient, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import { switchAccount } from '../src/storage/account-data';
import { UnsafeProfileTargetError } from '../src/hermes/transport/profile-guard';
import {
  buildConfigPatch, configEffectivePath, configExplicitPath, configIssuesPath, configLogsErrorMessage,
  configLogsSupport, configPathSegments, configRawPath, configSchemaPath,
  configValueAt, createConfigLogsApi, isMaskedText, isSafeConfigPath,
  isSecretConfigKey, logsPath, maskLogLines, maskSensitiveText, SECRET_MASK,
  toConfigLogsError, ConfigLogsApiError,
  type ConfigLogsClient, type ConfigSchema, type ConfigValues, type RawConfig,
} from '../src/hermes/config/config-logs-api';
import {
  configDraftChanges, configFieldKind, configFieldRawOnly, configInputText, configNeedsApprovalOffConfirmation,
  configRawOnlyText, configSelectOptions, configValueSource, configValueText, createLatestGate, filterConfigGroups,
  formatConfigIssue, groupConfigFields, isBlankModelValue, joinLogLines, logsAutoRefreshActive, normalizeLogSearch,
  RAW_SAVE_APPROVAL_RISK, LOG_AUTO_REFRESH_MS, LOG_LEVEL_OPTIONS, type ConfigDrafts,
} from '../src/features/bots/config-logs-ui';

const eq = assert.equal, deep = assert.deepEqual, match = assert.match, rejects = assert.rejects;
const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); await Bun.sleep(0); };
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
deep(buildConfigPatch([], {}), {});
assert.throws(() => buildConfigPatch(null as never, {}), (error: unknown) => error instanceof ConfigLogsApiError && error.kind === 'invalid');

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
  'key', 'bearer', 'jwt', 'api_key', 'model.api_key', 'providers.openai.api_key', 'gateway.token', 'access_token', 'client_secret',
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
deep(buildConfigPatch([{ path: 'display.language', value: 'en' }, { path: 'memory.memory_char_limit', value: 3000 }], {}),
  { display: { language: 'en' }, memory: { memory_char_limit: 3000 } });
assert.throws(() => buildConfigPatch(baseline as never, {}), 'a config snapshot cannot be passed as edits');
deep(buildConfigPatch([{ path: 'agent.reasoning_effort', value: 'high' }, { path: 'agent.service_tier', value: 'fast' }], {}),
  { agent: { reasoning_effort: 'high', service_tier: 'fast' } });
for (const changes of [
  [{ path: 'model', value: '  ' }], [{ path: 'agent', value: 'x' }, { path: 'agent.nested', value: 'y' }],
  [{ path: 'approvals', value: { mode: 'off' } }],
  [{ path: '__proto__.x', value: 1 }], [{ path: 'agent.__proto__.x', value: 1 }], [{ path: 'agent..x', value: 1 }],
  [{ path: 'a b', value: 1 }], [{ path: 'model', value: undefined as never }],
  [{ path: 'model', value: Number.NaN as never }], [{ path: 'model', value: Infinity as never }],
  [{ path: 'display', value: new Date() as never }], [{ path: 'model', value: '••••' }],
  [{ path: 'model', value: '***' }], [{ path: 'agent', value: { text: maskSensitiveText('sk-abcdefghijklmnop') } }],
  [{ path: 'model', value: 'a' }, { path: 'model', value: 'b' }],
]) assert.throws(() => buildConfigPatch(changes, {}), (error: unknown) => error instanceof ConfigLogsApiError && error.kind === 'invalid', JSON.stringify(changes));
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
  'after pem: normal line',
  'standalone sk-abcdefghijklmnopqrstuvwxyz token',
].join('\n');
const masked = maskSensitiveText(rawText);
for (const secret of [
  'abc.def.ghi', 'zyxwvut', 'user:pass', 'dbuser:dbpass', 'sk-abcdefghijklmnopqrstuvwxyz',
  'my secret pass', 'secret123', 'xyz12345', 'secretkeybody',
]) assert(!masked.includes(secret), `leaked ${secret}\n${masked}`);
assert(masked.includes('request ok'));
assert(masked.includes('after pem: normal line'));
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
for (const line of [
  'ValueError: demo failure password=hidden123', 'profile=foo token=hidden123',
  'INFO message: --flag --api-key hidden123', 'INFO: {"type":"config", "api_key":"hidden123"}',
  'GET https://example.org/?page=1&api_key=hidden123', 'password="hidden123" cookie=hidden123',
]) assert(!maskSensitiveText(line).includes('hidden123'), `credential leaked: ${line}`);
const pemLines = ['ok\n', '-----BEGIN OPENSSH PRIVATE KEY-----\n', 'body-secret\n', 'body-secret2\n', '-----END OPENSSH PRIVATE KEY-----\n', 'done\n'];
const scrubbed = maskLogLines(pemLines);
eq(scrubbed.length, pemLines.length);
eq(scrubbed[0], 'ok\n'); eq(scrubbed.at(-1), 'done\n');
assert(!scrubbed.join('').includes('body-secret'));
assert(!maskLogLines(pemLines.slice(2)).join('').includes('body-secret'), 'tail may begin mid-key');
assert(!maskLogLines(pemLines.slice(0, 4)).join('').includes('body-secret'), 'key may not have ended yet');

deep(maskLogLines(['ok', 'password=hunter2']), ['ok', 'password=••••']);
eq(isMaskedText('••••'), true);
eq(isMaskedText('«redacted:sk-a»'), true);
eq(isMaskedText('***'), true);
eq(isMaskedText('normal'), false);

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
      () => api.saveConfigPatch(bad, [{ path: 'model', value: 'x' }], { baseline: {} }),
      () => api.saveRaw(bad, { expected: { yaml: '', path: '' }, yamlText: 'a: 1\n', stepUp: true, confirmed: true }),
    ]) await rejectsWithKind(call(), 'request');
  }
  eq(calls.length, 0);

  const nanoClient = fakeClient(() => { throw Error('should not request'); }, { server: { version: 'nanohermes-v1' } });
  const nanoApi = createConfigLogsApi(nanoClient.client);
  await rejectsWithKind(nanoApi.fetchSchema('default'), 'unsupported');
  deep(await nanoApi.fetchSupport(), { nano: true, supported: false });
  eq(nanoClient.calls.length, 0);
  const runtime = { kind: 'hermes', server: { version: 'v1.1.2' } };
  const lateNano = fakeClient(() => { throw Error('should not request'); }, runtime);
  const lateApi = createConfigLogsApi(lateNano.client);
  eq((await lateApi.fetchSupport()).supported, true);
  runtime.kind = 'nanohermes';
  await rejectsWithKind(lateApi.fetchLogs('default'), 'unsupported');
  await rejectsWithKind(lateApi.saveConfigPatch('default', [{ path: 'model', value: 'x' }], { baseline: {} }), 'unsupported');
  eq(lateNano.calls.length, 0);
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
  await rejectsWithKind(liveApi.saveConfigPatch('default', [{ path: 'model', value: 'Mine' }], { baseline: { model: 'Luna Mini' } }), 'stale');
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
  for (const reply of [null, {}, [], { lines: 'x' }, { file: 'agent', lines: [1] }, { file: 'gateway', lines: [] }]) {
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

// Server search returns matching lines only, without BEGIN/END context.
{
  const body = ['MIIexamplePrivateKeyBody987654\n', '  ' + 'AbC+/123'.repeat(8) + '\n', 'AA==\n'];
  const { client } = fakeClient(() => ({ file: 'agent', lines: body }));
  const api = createConfigLogsApi(client);
  for (const search of ['MII', 'AbC+', 'AA==']) {
    const result = await api.fetchLogs('default', { search });
    deep(result.lines, body.map(() => SECRET_MASK + '\n'));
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
  for (const badYaml of [': [', '- one\n- two\n', 'just a scalar\n', '', 'a: &a\n  self: *a\n', 'a: &a [1]\nb: [*a, *a]\n']) {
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
  assert(!(await api.fetchLogs('default')).lines.join('').includes('demo-error-secret-999'));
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

// ---------------------------------------------------------------- config UI raw-only / approval / model guards
{
  const schema: ConfigSchema = {
    category_order: ['general', 'agent'],
    fields: {
      model: { type: 'string', description: 'モデル', category: 'general' },
      'approvals.mode': { type: 'select', options: ['manual', 'smart', 'off'], description: '承認', category: 'agent' },
      api_key: { type: 'string', description: 'API キー', category: 'general' },
      secret_count: { type: 'number', description: '秘密の数', category: 'general' },
      secret_mode: { type: 'select', options: ['alpha', 'beta'], description: '秘密の選択', category: 'general' },
      'agent.note': { type: 'string', description: 'メモ', category: 'agent' },
      'agent.tmpl': { type: 'string', description: 'テンプレート', category: 'agent' },
      'agent.plain': { type: 'string', description: '平文', category: 'agent' },
      'extra.items': { type: 'list', description: '項目', category: 'general' },
      'mixed.items': { type: 'object', options: ['x'], description: '複合', category: 'general' },
    },
  };
  const groups = groupConfigFields(schema);
  const entries = Object.fromEntries(groups.flatMap((group) => group.fields.map((entry) => [entry.path, entry])));
  eq(entries.secret_count?.kind, 'number');
  eq(entries.secret_mode?.kind, 'select');
  eq(entries['mixed.items']?.kind, 'complex', 'compound types stay Raw even when options are present');
  const effective: ConfigValues = {
    model: 'Luna Mini',
    api_key: 'sk-live-secret-123456',
    secret_count: 123456789,
    secret_mode: 'alpha',
    approvals: { mode: 'smart' },
    agent: { note: 'Authorization: Bearer abc.def.ghi', tmpl: 'resolved-secret', plain: 'hello' },
    extra: { items: [1, 2] },
    mixed: { items: 'x' },
  };
  const explicit: ConfigValues = {
    model: 'Luna Mini',
    approvals: { mode: 'smart' },
    agent: { tmpl: '${MY_VAR}', plain: 'hello' },
  };
  eq(configFieldRawOnly(entries['extra.items']!, effective, explicit), true);
  eq(configFieldRawOnly(entries['mixed.items']!, effective, explicit), true);
  eq(configFieldRawOnly(entries.secret_count!, effective, explicit), true);
  eq(configFieldRawOnly(entries.secret_mode!, effective, explicit), true);
  eq(configFieldRawOnly(entries.api_key!, effective, explicit), false);
  eq(configFieldRawOnly(entries['agent.note']!, effective, explicit), true);
  eq(configFieldRawOnly(entries['agent.tmpl']!, effective, explicit), true);
  eq(configFieldRawOnly(entries['agent.plain']!, effective, explicit), false);
  eq(configFieldRawOnly(entries['approvals.mode']!, effective, explicit), false);
  eq(configInputText(entries.secret_count!, 123456789, false), '');
  eq(configInputText(entries.secret_count!, 123456789, true), '');
  eq(configInputText(entries.api_key!, 'sk-live-secret-123456', false), '');
  eq(configInputText(entries.api_key!, 'sk-live-secret-123456', true), 'sk-live-secret-123456');
  const secretOptionLabels = configSelectOptions(entries.secret_mode!.field, true).map((option) => option.label);
  deep(secretOptionLabels, [SECRET_MASK, SECRET_MASK]);
  assert(!secretOptionLabels.join('').includes('alpha'));
  eq(configRawOnlyText(entries.secret_count!, 123456789), SECRET_MASK);
  eq(configRawOnlyText(entries['agent.note']!, effective.agent && (effective.agent as ConfigValues).note), SECRET_MASK);
  eq(configRawOnlyText(entries['agent.tmpl']!, 'resolved-secret'), SECRET_MASK);
  eq(configRawOnlyText(entries['agent.plain']!, undefined), '未設定');
  eq(configRawOnlyText(entries['extra.items']!, [1, 2]), 'リスト（2件）');

  const guarded = configDraftChanges(groups, effective, {
    secret_count: { kind: 'text', text: '42' },
    secret_mode: { kind: 'select', value: 'beta' },
    'agent.note': { kind: 'text', text: 'changed' },
    'agent.tmpl': { kind: 'text', text: 'changed' },
    model: { kind: 'text', text: '   ' },
  }, explicit);
  deep(guarded.changes, []);
  for (const path of ['secret_count', 'secret_mode', 'agent.note', 'agent.tmpl']) {
    match(guarded.errors[path] ?? '', /Raw YAML/);
  }
  match(guarded.errors.model ?? '', /モデル名/);
  const modelSelect = configDraftChanges(groupConfigFields({
    ...schema, fields: { ...schema.fields, model: { type: 'select', options: ['Luna Mini', ''], category: 'general' } },
  }), effective, { model: { kind: 'select', value: '  ' } });
  deep(modelSelect.changes, []);
  match(modelSelect.errors.model ?? '', /モデル名/);
  const plain = configDraftChanges(groups, effective, {
    'agent.plain': { kind: 'text', text: 'goodbye' },
    'approvals.mode': { kind: 'select', value: 'off' },
  }, explicit);
  deep(Object.fromEntries(plain.changes.map((change) => [change.path, change.value])), {
    'agent.plain': 'goodbye', 'approvals.mode': 'off',
  });
  assert(!JSON.stringify(plain.views).includes('sk-live-secret-123456'));

  for (const value of ['off', ' OFF ', false]) {
    eq(configNeedsApprovalOffConfirmation(effective, [{ path: 'approvals.mode', value }]), true, String(value));
  }
  eq(configNeedsApprovalOffConfirmation({ ...effective, approvals: { mode: 'off' } }, [{ path: 'approvals.mode', value: 'off' }]), false);
  eq(configNeedsApprovalOffConfirmation({ ...effective, approvals: { mode: false } }, [{ path: 'approvals.mode', value: 'off' }]), false);
  eq(configNeedsApprovalOffConfirmation(effective, [{ path: 'approvals.mode', value: 'smart' }]), false);
  eq(configNeedsApprovalOffConfirmation(effective, [{ path: 'approvals.mode', value: 'maybe' }]), false);
  eq(configNeedsApprovalOffConfirmation(effective, [{ path: 'model', value: 'off' }]), false);
  assert.match(RAW_SAVE_APPROVAL_RISK, /承認設定/);
  assert.match(RAW_SAVE_APPROVAL_RISK, /確認なし/);
  assert.match(RAW_SAVE_APPROVAL_RISK, /危険なコマンド/);
  eq(isBlankModelValue('model', '   '), true);
  eq(isBlankModelValue('model', ' Luna '), false);
  eq(isBlankModelValue('agent.model', ''), false);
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
  const detailSrc = read('../src/features/bots/BotDetailScreen.tsx');
  assert.match(detailSrc, /<PaperHeading>詳細設定<\/PaperHeading>/);
  assert.match(detailSrc, /label="Config" hint="[^"]*承認[^"]*"/);
  assert.match(detailSrc, /label="ログ" hint="[^"]*Agent[^"]*Gateway[^"]*"/);
  assert.match(detailSrc, /navigation\.navigate\('BotConfig', \{ profile, botName: bot\.name \}\)/);
  assert.match(detailSrc, /navigation\.navigate\('BotLogs', \{ profile, botName: bot\.name \}\)/);
  const typesSrc = read('../src/navigation/types.ts');
  assert.match(typesSrc, /BotConfig: \{ profile: string; botName\?: string \};/);
  assert.match(typesSrc, /BotLogs: \{ profile: string; botName\?: string \};/);
  const navSrc = read('../src/navigation/AppNavigator.tsx');
  assert.match(navSrc, /<Stack\.Screen name="BotConfig" component=\{BotConfigScreen\} \/>/);
  assert.match(navSrc, /<Stack\.Screen name="BotLogs" component=\{BotLogsScreen\} \/>/);
  for (const rel of ['../src/features/bots/BotConfigScreen.tsx', '../src/features/bots/BotLogsScreen.tsx']) {
    assert.doesNotMatch(read(rel), /AsyncStorage|SecureStore|localStorage|expo-file-system|expo-clipboard/,
      'config/log screens keep no persistent secret storage');
  }
}

// ---------------------------------------------------------------- UI behaviour via bun mocks (no native renderer)
{
  const noop = () => {};
  const clone = (value: any): any => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  const mergeInto = (target: any, patch: any) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
        mergeInto(target[key], value);
      } else target[key] = clone(value);
    }
  };

  // ------------------------------------------------------------ React hook harness
  let activeHooks: any = null;
  const changedDeps = (a: unknown[] | undefined, b: unknown[] | undefined) =>
    !a || !b || a.length !== b.length || a.some((item, index) => !Object.is(item, b[index]));
  function makeHooks() {
    const slots: any[] = [];
    let cursor = 0;
    let pending: any[] = [];
    const slot = (index: number, make: () => any) => (slots[index] ??= make());
    const api: any = {
      useState(initial: any) {
        const index = cursor++;
        const state = slot(index, () => ({ value: typeof initial === 'function' ? initial() : initial }));
        return [state.value, (next: any) => { state.value = typeof next === 'function' ? next(state.value) : next; }];
      },
      useRef(initial: any) {
        const index = cursor++;
        return slot(index, () => ({ current: initial }));
      },
      useMemo(fn: () => any, deps?: unknown[]) {
        const index = cursor++;
        const state = slot(index, () => ({ deps: undefined as unknown[] | undefined, value: undefined as any }));
        if (changedDeps(state.deps, deps)) { state.deps = deps; state.value = fn(); }
        return state.value;
      },
      useCallback(fn: any, deps?: unknown[]) {
        const index = cursor++;
        const state = slot(index, () => ({ deps: undefined as unknown[] | undefined, value: fn }));
        if (changedDeps(state.deps, deps)) { state.deps = deps; state.value = fn; }
        return state.value;
      },
      effect(fn: () => any, deps?: unknown[]) {
        const index = cursor++;
        const state = slot(index, () => ({ deps: undefined as unknown[] | undefined, ran: false, cleanup: undefined as any }));
        if (!state.ran || !deps || changedDeps(state.deps, deps)) pending.push({ state, fn, deps });
      },
      render(fn: () => any) {
        const prev = activeHooks;
        activeHooks = api;
        cursor = 0;
        pending = [];
        let tree: any;
        try { tree = fn(); } finally { activeHooks = prev; }
        const run = pending;
        pending = [];
        activeHooks = api;
        try {
          for (const item of run) {
            if (typeof item.state.cleanup === 'function') {
              const cleanup = item.state.cleanup;
              item.state.cleanup = undefined;
              cleanup();
            }
            item.state.ran = true;
            item.state.deps = item.deps;
            const cleanup = item.fn();
            if (typeof cleanup === 'function') item.state.cleanup = cleanup;
          }
        } finally { activeHooks = prev; }
        return tree;
      },
      unmount() {
        const prev = activeHooks;
        activeHooks = api;
        for (const state of slots) {
          if (state && typeof state.cleanup === 'function') {
            const cleanup = state.cleanup;
            state.cleanup = undefined;
            cleanup();
          }
        }
        slots.length = 0;
        activeHooks = prev;
      },
    };
    return api;
  }

  // ------------------------------------------------------------ controlled modules
  const react = await import('react');
  mock.module('react', () => ({
    ...react,
    useState: (...args: any[]) => activeHooks.useState(...args),
    useRef: (...args: any[]) => activeHooks.useRef(...args),
    useMemo: (...args: any[]) => activeHooks.useMemo(...args),
    useCallback: (...args: any[]) => activeHooks.useCallback(...args),
    useEffect: (...args: any[]) => activeHooks.effect(...args),
    useLayoutEffect: (...args: any[]) => activeHooks.effect(...args),
    useSyncExternalStore: (_subscribe: any, get: any) => get(),
  }));

  const appState = { currentState: 'active', listeners: new Set<(state: string) => void>() };
  const emitAppState = (state: string) => {
    appState.currentState = state;
    for (const listener of [...appState.listeners]) listener(state);
  };
  mock.module('react-native', () => ({
    View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView',
    AppState: {
      get currentState() { return appState.currentState; },
      addEventListener: (_type: string, fn: (state: string) => void) => {
        appState.listeners.add(fn);
        return { remove: () => appState.listeners.delete(fn) };
      },
    },
    Keyboard: { dismiss: noop },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
  }));

  let screenFocused = true;
  let activeNavigation: any = { goBack: noop, dispatch: noop, navigate: noop, isFocused: () => true };
  mock.module('@react-navigation/native', () => ({
    useIsFocused: () => screenFocused,
    useFocusEffect: (effect: any) => {
      const focused = screenFocused;
      activeHooks.effect(() => (focused ? effect() : undefined), [effect, focused]);
    },
    usePreventRemove: noop,
    CommonActions: { goBack: () => ({ type: 'GO_BACK' }) },
  }));

  const authCalls: { target: unknown[]; message: string }[] = [];
  let authHandler: (message: string, target: unknown[]) => boolean | Promise<boolean> = () => true;
  mock.module('../src/features/lock/use-step-up', () => ({
    useStepUp: (...target: unknown[]) => async (message: string, valid?: () => boolean) => {
      authCalls.push({ target, message });
      if (valid && valid() === false) return false;
      const ok = await authHandler(message, target);
      if (!ok) return false;
      if (valid && valid() === false) return false;
      return true;
    },
  }));

  const theme = {
    bg: '#fff', surface: '#fff', fill: '#eee', fill2: '#ddd', line: '#ccc', fg: '#111', fg2: '#555',
    inv: '#000', invfg: '#fff', codebg: '#f4f4f4', warn: '#b00', red: '#b00', green: '#080', blue: '#06c',
    badge: '#ccf', elevSoft: {}, elev: {}, elev2: {}, scrim: '#000', bg0: 'transparent', warnbg: '#fee',
    warnfg: '#b00', dockActive: '#222',
  };
  mock.module('../src/theme', () => ({
    useTheme: () => ({ theme }), fontStyle: () => ({}), TABULAR_NUMS: {},
  }));
  mock.module('../src/components', () => ({
    AppIcon: 'AppIcon', AppSwitch: 'AppSwitch', BottomSheet: 'BottomSheet', ConfirmDialog: 'ConfirmDialog',
    EmptyState: 'EmptyState', FieldNote: 'FieldNote', MockPage: 'MockPage', PillButton: 'PillButton',
    PillRow: 'PillRow', PrimaryButton: 'PrimaryButton', PressableRow: 'PressableRow',
    SegmentedControl: 'SegmentedControl', Spinner: 'Spinner', SwitchRow: 'SwitchRow', Tap: 'Tap',
    TextField: 'TextField',
  }));
  mock.module('../src/features/bots/bot-icons', () => ({ BotIcon: 'BotIcon' }));
  mock.module('../src/features/bots/bot-parts', () => ({ NoticeBar: 'NoticeBar', CardRow: 'CardRow' }));
  mock.module('../src/features/groups/group-parts', () => ({ SheetRow: 'SheetRow' }));
  const toasts: string[] = [];
  mock.module('../src/features/bots/Toast', () => ({
    useToast: () => ({ show: (message: string) => { toasts.push(message); }, node: null }),
  }));
  mock.module('../src/features/bots/use-bot', () => ({
    useBot: (profile: string) => ({
      row: { name: profile, path: '' }, meta: {}, name: 'ルナ', tag: '', face: '',
    }),
  }));
  let activeClient: any = null;
  mock.module('../src/hermes/client-context', () => ({ useHermesClient: () => activeClient }));

  // ------------------------------------------------------------ fake clients
  const DEFAULT_SCHEMA: ConfigSchema = {
    category_order: ['general', 'agent'],
    fields: {
      model: { type: 'string', description: '使用するモデル', category: 'general' },
      'approvals.mode': { type: 'select', options: ['manual', 'smart', 'off'], description: '危険なコマンドの承認モード', category: 'agent' },
      api_key: { type: 'string', description: 'API キー', category: 'general' },
      secret_count: { type: 'number', description: '秘密の数', category: 'general' },
      secret_mode: { type: 'select', options: ['alpha', 'beta'], description: '秘密の選択', category: 'general' },
      'agent.note': { type: 'string', description: 'メモ', category: 'agent' },
      'agent.tmpl': { type: 'string', description: 'テンプレート', category: 'agent' },
      'agent.plain': { type: 'string', description: '平文', category: 'agent' },
      'extra.items': { type: 'list', description: '項目', category: 'general' },
    },
  };
  const DEFAULT_EFFECTIVE: ConfigValues = {
    model: 'Luna Mini',
    api_key: 'sk-secret-abcdefghijklmnop',
    secret_count: 123456789,
    secret_mode: 'alpha',
    approvals: { mode: 'smart' },
    agent: { note: 'Authorization: Bearer abc.def.ghi', tmpl: 'resolved-secret', plain: 'hello' },
    extra: { items: [1, 2] },
  };
  const DEFAULT_EXPLICIT: ConfigValues = {
    model: 'Luna Mini',
    approvals: { mode: 'smart' },
    agent: { tmpl: '${MY_VAR}', plain: 'hello' },
  };

  function makeConfigBackend(over: any = {}) {
    const backend: any = {
      calls: [] as { method: string; path: string; body: any }[],
      effective: clone(over.effective ?? DEFAULT_EFFECTIVE),
      explicit: clone(over.explicit ?? DEFAULT_EXPLICIT),
      raw: clone(over.raw ?? { yaml: 'model: Luna Mini\nagent:\n  plain: hello\n', path: 'profiles/default/config.yaml' }),
      failSchema: false,
      deferSchema: null as Promise<void> | null,
      deferNextRawGet: null as Promise<void> | null,
    };
    backend.client = {
      getSnapshot: () => ({ server: { version: 'v1.1.2' } }),
      requestJson: async (path: string, init?: RequestInit) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        backend.calls.push({ method, path, body });
        if (method === 'GET' && path.startsWith('/api/config/raw?')) {
          if (backend.deferNextRawGet) {
            const wait = backend.deferNextRawGet;
            backend.deferNextRawGet = null;
            await wait;
          }
          return clone(backend.raw);
        }
        if (method === 'GET' && path.startsWith('/api/config/schema?')) {
          if (backend.failSchema) throw networkError();
          if (backend.deferSchema) {
            const wait = backend.deferSchema;
            backend.deferSchema = null;
            await wait;
          }
          return clone(DEFAULT_SCHEMA);
        }
        if (method === 'GET' && path.startsWith('/api/config/issues?')) return { issues: [] };
        if (method === 'GET' && path.includes('/api/config?')) {
          return clone(path.includes('include_defaults=false') ? backend.explicit : backend.effective);
        }
        if (method === 'PUT' && path.startsWith('/api/config/raw?')) {
          backend.raw.yaml = body.yaml_text;
          return { ok: true };
        }
        if (method === 'PUT' && path.includes('/api/config?')) {
          mergeInto(backend.effective, body.config);
          mergeInto(backend.explicit, body.config);
          return { ok: true };
        }
        throw httpError(404);
      },
    };
    return backend;
  }

  // ------------------------------------------------------------ tree + mount helpers
  function rawFind(node: any, pred: (el: any) => boolean): any {
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = rawFind(item, pred);
        if (found) return found;
      }
      return undefined;
    }
    if (!node || typeof node !== 'object' || !node.props) return undefined;
    if (pred(node)) return node;
    return rawFind(node.props.children, pred);
  }
  const LOCAL_COMPONENTS = new Set(['ConfigTextField', 'BooleanConfigRow', 'SelectConfigRow']);
  function createRenderer() {
    const hooks = makeHooks();
    return { render: (fn: () => any) => hooks.render(fn), unmount: () => hooks.unmount() };
  }
  function collect(node: any, ctx: any, out: any[] = [], path = 'root'): any[] {
    if (Array.isArray(node)) {
      node.forEach((item, index) => collect(item, ctx, out, `${path}.${index}`));
      return out;
    }
    if (!node || typeof node !== 'object' || !node.props) return out;
    out.push(node);
    if (typeof node.type === 'function' && LOCAL_COMPONENTS.has(node.type.name)) {
      const key = `${node.type.name}:${node.props.entry?.path ?? path}`;
      ctx.visited.add(key);
      let child = ctx.children.get(key);
      if (!child) {
        child = createRenderer();
        ctx.children.set(key, child);
      }
      collect(child.render(() => node.type(node.props)), ctx, out, key);
      return out;
    }
    if (node.props.children !== undefined) collect(node.props.children, ctx, out, `${path}.children`);
    return out;
  }
  function mountScreen(Component: any, bodyName: string, params: any) {
    let localFocused = true;
    const outer = createRenderer();
    let body: any = null;
    let bodyKey: string | undefined;
    let children: any = { children: new Map(), visited: new Set<string>() };
    activeNavigation = { goBack: noop, dispatch: noop, navigate: noop, isFocused: () => true };
    const cleanupChildren = () => {
      for (const renderer of children.children.values()) renderer.unmount();
      children = { children: new Map(), visited: new Set<string>() };
    };
    const draw = () => {
      screenFocused = localFocused;
      const screen = outer.render(() => Component({ navigation: activeNavigation, route: { params } }));
      const bodyEl = rawFind(screen, (el: any) => typeof el.type === 'function' && el.type.name === bodyName);
      if (bodyEl) {
        if (body && bodyKey !== bodyEl.key) { body.unmount(); body = null; cleanupChildren(); }
        bodyKey = bodyEl.key;
        if (!body) {
          body = createRenderer();
          children = { children: new Map(), visited: new Set<string>() };
        }
        const tree = body.render(() => bodyEl.type(bodyEl.props));
        children.visited = new Set();
        const out = collect(tree, children, [], bodyName);
        for (const [key, renderer] of [...children.children]) {
          if (!children.visited.has(key)) {
            renderer.unmount();
            children.children.delete(key);
          }
        }
        return out;
      }
      if (body) { body.unmount(); body = null; }
      cleanupChildren();
      return collect(screen, { children: new Map(), visited: new Set<string>() }, [], 'screen');
    };
    return {
      draw,
      setFocused(next: boolean) { localFocused = next; return draw(); },
      unmount() { if (body) { body.unmount(); body = null; } cleanupChildren(); outer.unmount(); },
    };
  }
  const renderedStrings = (els: any[]) => {
    const parts: string[] = [];
    const add = (value: any) => {
      if (value == null || typeof value === 'boolean') return;
      if (typeof value === 'string' || typeof value === 'number') parts.push(String(value));
      else if (Array.isArray(value)) value.forEach(add);
      else if (typeof value === 'object' && value.props) add(value.props.children);
    };
    for (const el of els) {
      if (typeof el.type !== 'string') continue;
      add(el.props.children);
      for (const key of ['value', 'label', 'title', 'body', 'text', 'placeholder', 'accessibilityLabel', 'accessibilityHint']) {
        add(el.props[key]);
      }
    }
    return parts.join('\n');
  };
  const findType = (els: any[], type: string, pred: (el: any) => boolean = () => true) =>
    els.find((el: any) => el.type === type && pred(el));
  const findField = (els: any[], label: string) =>
    findType(els, 'TextField', (el) => el.props.label === label);
  const findRow = (els: any[], path: string) =>
    findType(els, 'PressableRow', (el) => String(el.props.accessibilityLabel ?? '').includes(`、${path}、`));
  const findDialog = (els: any[], title: string) =>
    findType(els, 'ConfirmDialog', (el) => el.props.visible && el.props.title === title);
  const findPage = (els: any[]) => findType(els, 'MockPage');
  const findRawInput = (els: any[]) =>
    findType(els, 'TextInput', (el) => String(el.props.accessibilityLabel ?? '').includes('Raw YAML'));
  const waitFor = async (pred: () => boolean) => {
    for (let i = 0; i < 300; i += 1) {
      if (pred()) return;
      await Bun.sleep(1);
    }
    throw Error('waitFor timeout');
  };
  const openAllGroups = (screen: ReturnType<typeof mountScreen>) => {
    for (let i = 0; i < 5; i += 1) {
      const els = screen.draw();
      const collapsed = els.find((el: any) => el.type === 'Tap' && el.props.accessibilityRole === 'button'
        && el.props.accessibilityState?.expanded === false);
      if (!collapsed) return els;
      collapsed.props.onPress();
    }
    return screen.draw();
  };
  const mountConfigLoaded = async (backend: any) => {
    activeClient = backend.client;
    authHandler = () => true;
    const screen = mountScreen(BotConfigScreen, 'ConfigBody', { profile: 'default', botName: 'ルナ' });
    screen.draw();
    await waitFor(() => findField(screen.draw(), '使用するモデル') !== undefined);
    return screen;
  };
  const openRaw = async (screen: ReturnType<typeof mountScreen>) => {
    let els = screen.draw();
    if (findType(els, 'SegmentedControl')?.props.value !== 'raw') {
      findType(els, 'SegmentedControl').props.onChange('raw');
      els = screen.draw();
    }
    findType(els, 'PrimaryButton', (el) => String(el.props.label).includes('Raw YAML を読み込む')).props.onPress();
    await waitFor(() => findRawInput(screen.draw()) !== undefined);
    return screen.draw();
  };

  const { BotConfigScreen } = await import('../src/features/bots/BotConfigScreen');
  const { BotLogsScreen } = await import('../src/features/bots/BotLogsScreen');
  const { ApprovalRow } = await import('../src/features/bots/ApprovalRow');

  // ------------------------------------------------------------ Config: load, masking, Raw-only rows, model error, focus leave
  {
    const backend = makeConfigBackend();
    authCalls.length = 0;
    const screen = await mountConfigLoaded(backend);
    let els = openAllGroups(screen);
    const page = findPage(els);
    eq(page.props.title, 'Config');
    match(page.props.subtitle, /プロファイル default/);
    const visible = renderedStrings(els);
    for (const secret of ['123456789', 'alpha', 'resolved-secret', '${MY_VAR}', 'abc.def.ghi', 'sk-secret-abcdefghijklmnop']) {
      assert(!visible.includes(secret), `leaked ${secret}`);
    }
    for (const path of ['secret_count', 'secret_mode', 'agent.note', 'agent.tmpl', 'extra.items']) {
      const row = findRow(els, path);
      assert(row, `${path} is a Raw-only row`);
      match(row.props.accessibilityHint, /Raw YAML/);
      if (path !== 'extra.items') {
        assert(row.props.accessibilityLabel.includes(SECRET_MASK), `${path} value is masked`);
      }
      if (path === 'secret_count') assert(!row.props.accessibilityLabel.includes('123456789'));
    }
    const apiField = findField(els, 'API キー');
    assert(apiField);
    eq(apiField.props.value, '');
    eq(apiField.props.secureTextEntry, true);
    const modelInput = findField(els, '使用するモデル');
    eq(modelInput.props.value, 'Luna Mini');
    modelInput.props.onChangeText('   ');
    els = screen.draw();
    eq(findField(els, '使用するモデル').props.value, '   ');
    eq(findPage(els).props.act.disabled, true);
    match(renderedStrings(els), /モデル名を入力してください/);
    findField(els, '使用するモデル').props.onChangeText('Luna Plus');
    els = screen.draw();
    eq(findPage(els).props.act.disabled, false);
    // Blur unmounts the body: the draft and any loaded values are discarded; returning reloads fresh.
    screen.setFocused(false);
    screen.setFocused(true);
    await waitFor(() => findField(screen.draw(), '使用するモデル')?.props.value === 'Luna Mini');
    els = screen.draw();
    eq(findField(els, '使用するモデル').props.value, 'Luna Mini');
    assert(!renderedStrings(els).includes('未保存の変更'));
    screen.unmount();
  }

  // ------------------------------------------------------------ Config: approvals off uses warning + step-up, failure keeps draft
  {
    const backend = makeConfigBackend();
    authCalls.length = 0;
    const screen = await mountConfigLoaded(backend);
    let els = openAllGroups(screen);
    findRow(els, 'approvals.mode').props.onPress();
    els = screen.draw();
    eq(findType(els, 'BottomSheet').props.visible, true);
    findType(els, 'SheetRow', (el) => el.props.title === 'off').props.onPress();
    els = screen.draw();
    eq(findType(els, 'BottomSheet').props.visible, false);
    assert(renderedStrings(els).includes('未保存の変更 1件'));
    eq(findPage(els).props.act.disabled, false);
    authCalls.length = 0;
    authHandler = async () => false;
    const putsBefore = backend.calls.filter((call) => call.method === 'PUT' && call.path.includes('/api/config?')).length;
    findPage(els).props.act.onPress();
    els = screen.draw();
    let dialog = findDialog(els, '確認なしで実行しますか？');
    assert(dialog, 'approval-off warning is shown before step-up');
    match(dialog.props.body, /確認なしでコマンドが実行されます/);
    eq(authCalls.length, 0, 'confirmation comes before step-up');
    dialog.props.onCancel();
    els = screen.draw();
    eq(findDialog(els, '確認なしで実行しますか？'), undefined);
    assert(renderedStrings(els).includes('未保存の変更 1件'));
    findPage(els).props.act.onPress();
    dialog = findDialog(screen.draw(), '確認なしで実行しますか？');
    dialog.props.onConfirm();
    await settle();
    els = screen.draw();
    eq(authCalls.at(-1)?.message, 'ルナのコマンドの承認をオフにする');
    deep(authCalls.at(-1)?.target, ['default', 'form']);
    eq(backend.calls.filter((call) => call.method === 'PUT' && call.path.includes('/api/config?')).length, putsBefore,
      'failed step-up blocks saving approvals off');
    assert(renderedStrings(els).includes('未保存の変更 1件'));
    eq(findPage(els).props.act.disabled, false);
    authHandler = async () => true;
    findPage(els).props.act.onPress();
    dialog = findDialog(screen.draw(), '確認なしで実行しますか？');
    dialog.props.onConfirm();
    await waitFor(() => backend.calls.filter((call) => call.method === 'PUT' && call.path.includes('/api/config?')).length === putsBefore + 1);
    await waitFor(() => findPage(screen.draw()).props.act.disabled === true);
    els = screen.draw();
    const puts = backend.calls.filter((call) => call.method === 'PUT' && call.path.includes('/api/config?'));
    eq(puts.length, putsBefore + 1);
    deep(puts.at(-1)?.body, { config: { approvals: { mode: 'off' } } });
    eq(backend.effective.approvals.mode, 'off');
    eq(findRow(els, 'approvals.mode').props.accessibilityLabel.includes('off'), true);
    screen.unmount();
  }

  // ------------------------------------------------------------ Config: post-save reload locks editing and never wipes new input
  {
    const backend = makeConfigBackend();
    const screen = await mountConfigLoaded(backend);
    let els = screen.draw();
    findField(els, '使用するモデル').props.onChangeText('Luna Plus');
    els = screen.draw();
    eq(findPage(els).props.act.disabled, false);
    const hold = deferred<void>();
    backend.deferSchema = hold.promise;
    findPage(els).props.act.onPress();
    await waitFor(() => findPage(screen.draw()).props.act.busy === true);
    els = screen.draw();
    const locked = findField(els, '使用するモデル');
    eq(locked.props.editable, false, 'form stays locked while reload after save is in flight');
    locked.props.onChangeText('誤入力');
    hold.resolve(undefined);
    await waitFor(() => findField(screen.draw(), '使用するモデル')?.props.editable === true);
    els = screen.draw();
    eq(findField(els, '使用するモデル').props.value, 'Luna Plus');
    assert(!renderedStrings(els).includes('誤入力'));
    assert(!renderedStrings(els).includes('未保存の変更'));
    screen.unmount();
  }

  // ------------------------------------------------------------ Config: form-to-Raw discard, Raw step-up, autofill, dialog risk, background
  {
    const backend = makeConfigBackend();
    authCalls.length = 0;
    const screen = await mountConfigLoaded(backend);
    let els = screen.draw();
    findField(els, '使用するモデル').props.onChangeText('Draft Name');
    els = screen.draw();
    findType(els, 'SegmentedControl').props.onChange('raw');
    els = screen.draw();
    let dialog = findDialog(els, '変更を破棄しますか？');
    assert(dialog);
    match(dialog.props.body, /設定の変更/);
    dialog.props.onCancel();
    els = screen.draw();
    eq(findType(els, 'SegmentedControl').props.value, 'form');
    eq(findField(els, '使用するモデル').props.value, 'Draft Name');
    findType(els, 'SegmentedControl').props.onChange('raw');
    findDialog(screen.draw(), '変更を破棄しますか？').props.onConfirm();
    els = screen.draw();
    eq(findType(els, 'SegmentedControl').props.value, 'raw');
    const rawGets = () => backend.calls.filter((call) => call.method === 'GET' && call.path.startsWith('/api/config/raw')).length;
    const getsBefore = rawGets();
    authHandler = async () => false;
    findType(els, 'PrimaryButton', (el) => String(el.props.label).includes('Raw YAML を読み込む')).props.onPress();
    await settle();
    els = screen.draw();
    eq(authCalls.at(-1)?.message, '生の設定（Raw YAML）を表示する');
    eq(authCalls.at(-1)?.target[1], 'raw');
    eq(rawGets(), getsBefore, 'Raw is never fetched without step-up');
    eq(findRawInput(els), undefined);
    authHandler = async () => true;
    findType(els, 'PrimaryButton', (el) => String(el.props.label).includes('Raw YAML を読み込む')).props.onPress();
    await waitFor(() => findRawInput(screen.draw()) !== undefined);
    els = screen.draw();
    let rawInput = findRawInput(els);
    eq(rawInput.props.value, backend.raw.yaml);
    eq(rawInput.props.autoComplete, 'off');
    eq(rawInput.props.importantForAutofill, 'no');
    eq(rawInput.props.textContentType, 'none');
    rawInput.props.onChangeText('model: Edited\n');
    els = screen.draw();
    emitAppState('inactive');
    els = screen.draw();
    assert(findRawInput(els), 'inactive (OS auth) does not hide Raw');
    emitAppState('active');
    els = screen.draw();
    findPage(els).props.act.onPress();
    await waitFor(() => findDialog(screen.draw(), 'Raw YAML を保存しますか？') !== undefined);
    els = screen.draw();
    eq(authCalls.at(-1)?.message, '生の設定（Raw YAML）を保存する');
    let rawDialog = findDialog(els, 'Raw YAML を保存しますか？');
    assert(rawDialog.props.body.includes(RAW_SAVE_APPROVAL_RISK));
    match(rawDialog.props.body, /ファイル全体/);
    emitAppState('background');
    els = screen.draw();
    eq(findDialog(els, 'Raw YAML を保存しますか？'), undefined);
    eq(findRawInput(els), undefined);
    assert(findType(els, 'PrimaryButton', (el) => el.props.label === 'Raw YAML を再表示'));
    emitAppState('active');
    els = screen.draw();
    assert(findType(els, 'PrimaryButton', (el) => el.props.label === 'Raw YAML を再表示'),
      'Raw stays hidden after returning to foreground');
    findType(els, 'PrimaryButton', (el) => el.props.label === 'Raw YAML を再表示').props.onPress();
    await waitFor(() => findRawInput(screen.draw()) !== undefined);
    eq(findRawInput(screen.draw()).props.value, 'model: Edited\n');
    screen.unmount();
  }

  // ------------------------------------------------------------ Config: background cancels in-flight Raw auth/read/confirm and stale reveal
  {
    const backend = makeConfigBackend();
    const screen = await mountConfigLoaded(backend);
    let els = screen.draw();
    const authDeferred = deferred<boolean>();
    authHandler = () => authDeferred.promise;
    const rawGets = () => backend.calls.filter((call) => call.method === 'GET' && call.path.startsWith('/api/config/raw')).length;
    findType(els, 'SegmentedControl').props.onChange('raw');
    els = screen.draw();
    findType(els, 'PrimaryButton', (el) => String(el.props.label).includes('Raw YAML を読み込む')).props.onPress();
    await settle();
    emitAppState('background');
    els = screen.draw();
    emitAppState('active');
    els = screen.draw();
    authDeferred.resolve(true);
    await settle();
    els = screen.draw();
    eq(rawGets(), 0, 'background cancels the pending Raw auth before any fetch');
    eq(findRawInput(els), undefined);

    // Pending Raw read: its late response must not reveal after returning to the foreground.
    authHandler = () => true;
    const readHold = deferred<void>();
    backend.deferNextRawGet = readHold.promise;
    findType(els, 'PrimaryButton', (el) => String(el.props.label).includes('Raw YAML を読み込む')).props.onPress();
    await waitFor(() => backend.deferNextRawGet === null);
    emitAppState('background');
    els = screen.draw();
    emitAppState('active');
    readHold.resolve(undefined);
    await settle();
    els = screen.draw();
    eq(findRawInput(els), undefined, 'stale Raw response is ignored');
    assert(!renderedStrings(els).includes('model: Luna Mini'));

    // Pending Raw save: background during the pre-save re-GET stops before PUT and keeps the edit.
    findType(els, 'PrimaryButton', (el) => String(el.props.label).includes('Raw YAML を読み込む')).props.onPress();
    await waitFor(() => findRawInput(screen.draw()) !== undefined);
    els = screen.draw();
    findRawInput(els).props.onChangeText('model: Kept\n');
    els = screen.draw();
    findPage(els).props.act.onPress();
    await waitFor(() => findDialog(screen.draw(), 'Raw YAML を保存しますか？') !== undefined);
    const saveHold = deferred<void>();
    backend.deferNextRawGet = saveHold.promise;
    findDialog(screen.draw(), 'Raw YAML を保存しますか？').props.onConfirm();
    await waitFor(() => backend.deferNextRawGet === null);
    emitAppState('background');
    emitAppState('active');
    saveHold.resolve(undefined);
    await settle();
    els = screen.draw();
    eq(backend.calls.filter((call) => call.method === 'PUT' && call.path.startsWith('/api/config/raw')).length, 0,
      'background during pre-save re-GET stops the Raw PUT');
    emitAppState('active');
    els = screen.draw();
    assert(findType(els, 'PrimaryButton', (el) => el.props.label === 'Raw YAML を再表示'));
    findType(els, 'PrimaryButton', (el) => el.props.label === 'Raw YAML を再表示').props.onPress();
    await waitFor(() => findRawInput(screen.draw()) !== undefined);
    eq(findRawInput(screen.draw()).props.value, 'model: Kept\n');
    screen.unmount();

    // A secret field's stale reveal authorization must not unmask after background/resume.
    const b2 = makeConfigBackend();
    const s2 = await mountConfigLoaded(b2);
    const revealDeferred = deferred<boolean>();
    authHandler = () => revealDeferred.promise;
    let e2 = s2.draw();
    const keyField = findField(e2, 'API キー');
    eq(keyField.props.value, '');
    keyField.props.right.props.onPress();
    await settle();
    emitAppState('background');
    s2.draw();
    emitAppState('active');
    revealDeferred.resolve(true);
    await settle();
    e2 = s2.draw();
    eq(findField(e2, 'API キー').props.value, '', 'stale reveal authorization keeps the secret masked');
    eq(findField(e2, 'API キー').props.secureTextEntry, true);
    s2.unmount();
  }

  // ------------------------------------------------------------ Config: Raw conflict preserves edits and allows reload via form
  {
    const backend = makeConfigBackend();
    const screen = await mountConfigLoaded(backend);
    let els = await openRaw(screen);
    findRawInput(els).props.onChangeText('model: Edited\n');
    els = screen.draw();
    findPage(els).props.act.onPress();
    await waitFor(() => findDialog(screen.draw(), 'Raw YAML を保存しますか？') !== undefined);
    backend.raw.yaml += '# remote\n';
    findDialog(screen.draw(), 'Raw YAML を保存しますか？').props.onConfirm();
    await waitFor(() => findType(screen.draw(), 'NoticeBar', (el) => el.props.action === 'フォームへ') !== undefined);
    els = screen.draw();
    eq(backend.calls.filter((call) => call.method === 'PUT' && call.path.startsWith('/api/config/raw')).length, 0);
    eq(findRawInput(els).props.value, 'model: Edited\n', 'conflict keeps the edited Raw text');
    eq(findPage(els).props.act.disabled, true);
    findRawInput(els).props.onChangeText('model: Edited again\n');
    els = screen.draw();
    eq(findRawInput(els).props.value, 'model: Edited again\n');
    eq(findPage(els).props.act.disabled, true, 'conflict keeps Raw save disabled until reload');
    const conflictNotice = findType(els, 'NoticeBar', (el) => el.props.action === 'フォームへ');
    assert(conflictNotice, 'conflict notice stays visible while editing');
    match(conflictNotice.props.text, /別の場所で設定が変更されました/);
    conflictNotice.props.onAction();
    els = screen.draw();
    const discard = findDialog(els, '変更を破棄しますか？');
    assert(discard);
    match(discard.props.body, /Raw YAML/);
    discard.props.onConfirm();
    els = screen.draw();
    eq(findType(els, 'SegmentedControl').props.value, 'form');
    findType(els, 'SegmentedControl').props.onChange('raw');
    els = screen.draw();
    findType(els, 'PrimaryButton', (el) => String(el.props.label).includes('Raw YAML を読み込む')).props.onPress();
    await waitFor(() => findRawInput(screen.draw())?.props.value.includes('# remote') === true);
    screen.unmount();
  }

  // ------------------------------------------------------------ Config: Raw save reload failure locks old form values until reload succeeds
  {
    const backend = makeConfigBackend();
    const screen = await mountConfigLoaded(backend);
    let els = await openRaw(screen);
    findRawInput(els).props.onChangeText('model: Saved\n');
    els = screen.draw();
    findPage(els).props.act.onPress();
    await waitFor(() => findDialog(screen.draw(), 'Raw YAML を保存しますか？') !== undefined);
    backend.failSchema = true;
    findDialog(screen.draw(), 'Raw YAML を保存しますか？').props.onConfirm();
    await waitFor(() => findType(screen.draw(), 'NoticeBar', (el) => el.props.action === '再読み込み') !== undefined);
    els = screen.draw();
    eq(backend.calls.filter((call) => call.method === 'PUT' && call.path.startsWith('/api/config/raw')).length, 1);
    eq(findType(els, 'SegmentedControl').props.value, 'form');
    eq(findPage(els).props.act.disabled, true);
    eq(findField(els, '使用するモデル').props.editable, false, 'old form values stay locked after failed reload');
    const retry = findType(els, 'NoticeBar', (el) => el.props.action === '再読み込み');
    assert(retry);
    match(retry.props.text, /編集できません/);
    backend.failSchema = false;
    retry.props.onAction();
    await waitFor(() => findField(screen.draw(), '使用するモデル')?.props.editable === true);
    els = screen.draw();
    eq(findType(els, 'NoticeBar', (el) => el.props.action === '再読み込み'), undefined);
    eq(findField(els, '使用するモデル').props.value, 'Luna Mini');
    screen.unmount();
  }

  // ------------------------------------------------------------ ApprovalRow reloads on returning to the detail screen
  {
    let mode = 'smart';
    let reads = 0;
    activeClient = {
      readRpc: async (method: string) => {
        if (method !== 'config.get') throw Error('unexpected');
        reads += 1;
        return { value: mode };
      },
      writeRpc: async () => ({}),
      requestJson: async () => ({ approvals: { mode } }),
      requestHttp: async () => {},
      getSnapshot: () => ({}),
    };
    const renderer = createRenderer();
    screenFocused = true;
    const row = () => {
      const tree = renderer.render(() => ApprovalRow({
        profile: 'default', agentName: 'ルナ', connected: true, notify: noop,
      }));
      return findType(collect(tree, { children: new Map(), visited: new Set() }, [], 'approval'), 'CardRow');
    };
    await waitFor(() => row()?.props.value === '必要なときだけ');
    eq(reads, 1);
    mode = 'off';
    screenFocused = false;
    row();
    screenFocused = true;
    row();
    await waitFor(() => row()?.props.value === '確認しない');
    eq(reads, 2, 'returning to the detail screen reads approvals.mode again');
    renderer.unmount();
  }

  // ------------------------------------------------------------ Logs: step-up gate, background/focus remask, stale unmasked response
  {
    const logLines = [
      '2026-01-01 ERROR gateway: Authorization: Bearer hidden-token-123\n',
      '2026-01-01 INFO gateway: ok\n',
    ];
    const logCalls: string[] = [];
    let holdLogs: Promise<void> | null = null;
    activeClient = {
      getSnapshot: () => ({ server: { version: 'v1.1.2' } }),
      requestJson: async (path: string) => {
        logCalls.push(path);
        if (!path.startsWith('/api/logs?')) throw httpError(404);
        if (holdLogs) {
          const wait = holdLogs;
          holdLogs = null;
          await wait;
        }
        return { file: path.includes('file=gateway') ? 'gateway' : 'agent', lines: logLines };
      },
    };
    authCalls.length = 0;
    authHandler = () => true;
    const screen = mountScreen(BotLogsScreen, 'LogsBody', { profile: 'default', botName: 'ルナ' });
    screen.draw();
    const logText = () => {
      const el = findType(screen.draw(), 'Text', (item) => item.props.accessibilityLabel === 'ログの内容');
      return String(el?.props.children ?? '');
    };
    await waitFor(() => logText().includes('ok'));
    assert(logText().includes(SECRET_MASK) && !logText().includes('hidden-token-123'), 'logs start masked');

    const revealButton = () => findType(screen.draw(), 'PillButton', (el) => el.props.label === '秘密情報を表示する');
    const callsBefore = logCalls.length;
    authHandler = async () => false;
    revealButton().props.onPress();
    await settle();
    eq(logCalls.length, callsBefore, 'no unmasked fetch without step-up');
    eq(authCalls.at(-1)?.message, 'ログの秘密情報を表示する');
    assert(!logText().includes('hidden-token-123'));

    authHandler = async () => true;
    revealButton().props.onPress();
    await waitFor(() => logText().includes('hidden-token-123'));
    emitAppState('inactive');
    screen.draw();
    assert(logText().includes('hidden-token-123'), 'inactive (OS auth) does not remask logs');
    emitAppState('active');
    screen.draw();
    assert(logText().includes('hidden-token-123'));
    emitAppState('background');
    screen.draw();
    emitAppState('active');
    screen.draw();
    assert(!logText().includes('hidden-token-123') && logText().includes(SECRET_MASK), 'background remasks logs');

    const pendingAuth = deferred<boolean>();
    authHandler = () => pendingAuth.promise;
    const countBeforeAuth = logCalls.length;
    revealButton().props.onPress();
    emitAppState('background');
    emitAppState('active');
    pendingAuth.resolve(true);
    await settle();
    eq(logCalls.length, countBeforeAuth, 'background invalidates even a pending prompt');
    authHandler = () => true;

    // An in-flight unmasked response arriving after background must not restore the reveal.
    const hold = deferred<void>();
    holdLogs = hold.promise;
    revealButton().props.onPress();
    await waitFor(() => holdLogs === null);
    emitAppState('background');
    screen.draw();
    emitAppState('active');
    hold.resolve(undefined);
    await settle();
    screen.draw();
    assert(!logText().includes('hidden-token-123') && logText().includes(SECRET_MASK));

    // Leaving focus unmounts the body; returning starts masked again.
    authHandler = async () => true;
    revealButton().props.onPress();
    await waitFor(() => logText().includes('hidden-token-123'));
    screen.setFocused(false);
    screen.setFocused(true);
    await waitFor(() => logText().includes(SECRET_MASK));
    assert(!logText().includes('hidden-token-123'));
    revealButton().props.onPress();
    await waitFor(() => logText().includes('hidden-token-123'));
    await switchAccount('different-account', cleanup);
    assert(!logText().includes('hidden-token-123'), 'account change remounts the screen without log data');
    await waitFor(() => logText().includes(SECRET_MASK));
    screen.unmount();
    eq(appState.listeners.size, 0, 'background listeners are removed on unmount');
  }
}

console.log('config logs: URLs/profile guard, key/patch/mask rules, errors, fake client, demo config/raw/logs, UI protection OK');
