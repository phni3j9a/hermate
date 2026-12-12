// bun poc/test-connectors-mcp.ts — Connectors & MCP (Phase 2C-1) logic against a fake gateway behind the real
// HermesClient guards (readRpc's read-only list, writeRpc's profile check); no network.
import assert from 'node:assert/strict';
import {
  addMcpServer, connectorAccounts, connectorCatalog, connectorPolicy, connectorProfile, connectorTools, describeError,
  disabledTools, FlowCancelled, FlowTimeout, giveUpOperation, listConnectors, listMcpServers, mcpCatalog, mcpStatus,
  memberRevision, operationStatus, parseOauthRedirect, pollUntil, redact, relayMcpRedirect, removeAccount, removeMcpServer,
  renameAccount, runConnectFlow, runMcpOauth, setConnectorEnabled, setDisabledTools, setMcpApiKey, splitCommand,
  testMcpServer, wakeOperation,
} from '../src/hermes/connectors/connectors-api';
import {
  accountName, aliasProblem, ALIAS_HINT, appAction, appBadge, appPhase, catalogCategories, catalogSections, categoryLabel, facetLabel, filterCatalog, filterMcpCatalog,
  joinApps, linkedApps, liveAccounts, lockedTools, managerSummary, matchesQuery, orgLocked, mcpAuthLabel, mcpBadge, mcpPhase, parseTransport, policyModeLabel, tileStrip, toolCountLabel,
  validServerName, validServerUrl,
} from '../src/hermes/connectors/connectors-format';
import { HermesClient, TEST_PROFILE, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';

assert.equal(TEST_PROFILE_ONLY, false, 'production profiles are unlocked by default');
const DEFAULT_PROFILE = 'default';

const external = { external: true, name: 'bitwarden', displayName: 'Bitwarden' };
const locked = { ...external, state: 'locked' as const };
assert.deepEqual(managerSummary([{ ...external, state: 'missing' }, { ...external, state: 'ready' }, locked]), { source: locked, lockedCount: 1 });
assert.deepEqual(managerSummary([{ ...locked, external: false }]), { source: undefined, lockedCount: 0 });

// ---------------------------------------------------------------- a real HermesClient over a fake RPC
type Call = { method: string; params: Record<string, unknown> };
const calls: Call[] = [];
let handler: (method: string, params: Record<string, unknown>) => unknown = () => ({});
const fakeRpc = { request: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return handler(method, params); } };
const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
Object.assign(client as unknown as Record<string, unknown>, { rpc: fakeRpc, snap: { ...client.getSnapshot(), state: 'connected', writable: true } });
const guarded = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true });
Object.assign(guarded as unknown as Record<string, unknown>, { rpc: fakeRpc, snap: { ...guarded.getSnapshot(), state: 'connected', writable: true } });
const reset = (h: typeof handler = () => ({})) => { calls.length = 0; handler = h; };
const last = () => calls[calls.length - 1];
const fastPoll = { intervalMs: 1, sleep: async () => {} };
const acct = (connection_id: string, connector: string, alias: string | null = null) =>
  ({ connection_id, connector, status: 'active' as const, label: `${connection_id}@example.com`, alias, active: true, created_at: '', updated_at: '' });

// ---------------------------------------------------------------- profile targeting & the guard
assert.equal(connectorProfile(), DEFAULT_PROFILE);
assert.equal(connectorProfile(''), DEFAULT_PROFILE);
assert.equal(connectorProfile('haru'), 'haru');

reset(() => ({ available: true, connectors: [] }));
await listConnectors(client);
assert.deepEqual(last(), { method: 'connectors.list', params: { owner: { type: 'account' }, profile: DEFAULT_PROFILE } });
// every read names the profile (connectors.list / tools write server-side, so they take writeRpc's guard)
const reads: [string, () => Promise<unknown>][] = [
  ['connectors.catalog', () => connectorCatalog(client)],
  ['connectors.accounts', () => connectorAccounts(client, undefined, 'gmail')],
  ['connectors.tools', () => connectorTools(client, 'gmail')],
  ['connectors.policy.get', () => connectorPolicy(client)],
  ['connectors.operation.status', () => operationStatus(client, 'op1')],
  ['mcp.servers.list', () => listMcpServers(client)],
  ['mcp.servers.status', () => mcpStatus(client)],
  ['mcp.catalog', () => mcpCatalog(client)],
];
for (const [method, run] of reads) {
  reset();
  await run();
  assert.equal(last().method, method);
  assert.equal(last().params.profile, DEFAULT_PROFILE, method);
}
assert.deepEqual(calls.length, 1);
reset();
await connectorAccounts(client, undefined, 'gmail');
assert.deepEqual(last().params, { connector: 'gmail', profile: DEFAULT_PROFILE });
await connectorTools(client, 'gmail', undefined, true);
assert.deepEqual(last().params, { slug: 'gmail', refresh: true, profile: DEFAULT_PROFILE });
// under testProfileOnly: true, a write method cannot be sent as a read and non-test writes are refused
await assert.rejects(guarded.readRpc('mcp.servers.add', { profile: TEST_PROFILE }), /Use writeRpc/);
await assert.rejects(guarded.readRpc('connectors.connect', { profile: TEST_PROFILE }), /Use writeRpc/);
await assert.rejects(guarded.readRpc('mcp.servers.oauth.poll', { profile: TEST_PROFILE }), /Use writeRpc/);

// writes to anything but the test profile are refused before they reach the gateway when guarded
reset(() => ({ ok: true }));
const refused: [string, () => Promise<unknown>][] = [
  ['list (marks apps seen)', () => listConnectors(guarded, 'default')],
  ['tools (may create the guest identity)', () => connectorTools(guarded, 'gmail', 'default')],
  ['connect', () => runConnectFlow(guarded, 'gmail', { profile: 'default', openUrl: async () => {} })],
  ['wake', () => wakeOperation(guarded, 'op', 'default')],
  ['rename', () => renameAccount(guarded, 'c1', 'x', 'default')],
  ['remove', () => removeAccount(guarded, 'c1', 'default')],
  ['policy', () => setDisabledTools(guarded, 'gmail', [], 'r', 'default')],
  ['add', () => addMcpServer(guarded, { name: 'x', url: 'https://x' }, 'default')],
  ['mcp remove', () => removeMcpServer(guarded, 'x', 'default')],
  ['test', () => testMcpServer(guarded, 'x', 'default')],
  ['key', () => setMcpApiKey(guarded, 'x', 'sk-secret-123', 'default')],
  ['oauth', () => runMcpOauth(guarded, 'x', { profile: 'default', openUrl: async () => {} })],
];
for (const [what, run] of refused) await assert.rejects(run(), /Test authority required/, what);
// a refused connect only read the accounts it reads beside the start (reads are never guarded)
assert.deepEqual(calls.map((c) => c.method), ['connectors.accounts'], 'no write reached the gateway');
// and without the test authority (connected to another profile) even the test profile is refused
(guarded as unknown as { snap: { writable: boolean } }).snap.writable = false;
await assert.rejects(removeMcpServer(guarded, 'x', TEST_PROFILE), /Test authority required/);
(guarded as unknown as { snap: { writable: boolean } }).snap.writable = true;
assert.equal(describeError(Error('Test authority required')), 'テスト中は hermate-test 以外を変更できません');

// ---------------------------------------------------------------- writes: shapes
reset(() => ({}));
await renameAccount(client, 'c1', '  仕事  ');
assert.deepEqual(last(), { method: 'connectors.accounts.rename', params: { connection_id: 'c1', alias: '仕事', profile: DEFAULT_PROFILE } });
await removeAccount(client, 'c1');
assert.deepEqual(last(), { method: 'connectors.accounts.remove', params: { connection_id: 'c1', profile: DEFAULT_PROFILE } });
await wakeOperation(client, 'op9');
assert.deepEqual(last().params, { owner: { type: 'account' }, op_id: 'op9', profile: DEFAULT_PROFILE });
await giveUpOperation(client, 'op9');
assert.deepEqual(last(), { method: 'connection.respond', params: { owner: { type: 'account' }, op_id: 'op9', result: { settled_by: 'continue' }, profile: DEFAULT_PROFILE } });

// policy: member revision, disabled tools, tools / connector changes
const policy = {
  layers: [
    { kind: 'org' as const, revision: 'r-org', body: { mode: 'unrestricted' as const } },
    { kind: 'member' as const, revision: 'r-mem', body: { mode: 'deny' as const, disabled_connectors: [], tools: { gmail: ['GMAIL_SEND'] } } },
  ],
  effective: { version: 1 as const, revision: 'r-eff', issued_at_ms: 0, mode: 'unrestricted' as const },
};
assert.equal(memberRevision(policy), 'r-mem');
assert.equal(memberRevision({ ...policy, layers: [policy.layers[0]] }), null, 'no member layer = read-only');
assert.equal(memberRevision(null), null);
assert.deepEqual(disabledTools(policy, 'gmail'), ['GMAIL_SEND']);
assert.deepEqual(disabledTools(policy, 'slack'), []);
assert.deepEqual(disabledTools({ ...policy, layers: [{ kind: 'member', revision: 'r', body: { mode: 'unrestricted' } }] }, 'gmail'), []);
await setDisabledTools(client, 'gmail', ['A', 'B', 'A'], 'r-mem');
assert.deepEqual(last(), {
  method: 'connectors.policy.set',
  params: { change: { type: 'tools', connector: 'gmail', disabled_tools: ['A', 'B'] }, expected_revision: 'r-mem', profile: DEFAULT_PROFILE },
});
await setConnectorEnabled(client, 'gmail', false, 'r-mem');
assert.deepEqual(last().params.change, { type: 'connector', connector: 'gmail', enabled: false });
assert.equal(policyModeLabel('unrestricted'), '制限なし');
assert.equal(policyModeLabel('deny-all'), 'すべて禁止');
assert.equal(policyModeLabel('allow'), '許可したものだけ');
assert.equal(policyModeLabel('deny'), '一部を禁止');
const conflict = new JsonRpcGatewayError('Connector policy changed. Refresh and try again.', { code: 4090, data: { reason: 'POLICY_CONFLICT' } });
assert.match(describeError(conflict), /ほかの場所で設定が変わりました/);
assert.equal(describeError(Error('boom')), 'うまくいきませんでした');

// MCP add: preset / URL / command / API key
await addMcpServer(client, { name: ' context7 ', preset: 'context7' });
assert.deepEqual(last(), { method: 'mcp.servers.add', params: { name: 'context7', preset: 'context7', profile: DEFAULT_PROFILE } });
await addMcpServer(client, { name: 'mine', url: ' https://mcp.example.com/mcp ', auth: 'oauth' });
assert.deepEqual(last().params, { name: 'mine', config: { url: 'https://mcp.example.com/mcp', auth: 'oauth' }, profile: DEFAULT_PROFILE });
await addMcpServer(client, { name: 'keyed', url: 'https://k.example.com', apiKey: '  sk-live-abcdef  ' });
assert.deepEqual(last().params, { name: 'keyed', config: { url: 'https://k.example.com' }, bearer_token: 'sk-live-abcdef', profile: DEFAULT_PROFILE });
const cmd = splitCommand('npx -y "@scope/my server" --flag=\'a b\'');
assert.deepEqual(cmd, { command: 'npx', args: ['-y', '@scope/my server', '--flag=a b'] });
assert.deepEqual(splitCommand('  uvx  tool '), { command: 'uvx', args: ['tool'] });
await addMcpServer(client, { name: 'local', ...splitCommand('uvx tool'), env: { A: '1' } });
assert.deepEqual(last().params, { name: 'local', config: { command: 'uvx', args: ['tool'], env: { A: '1' } }, profile: DEFAULT_PROFILE });
await setMcpApiKey(client, 'keyed', 'sk-live-abcdef');
assert.deepEqual(last(), { method: 'mcp.servers.set_api_key', params: { name: 'keyed', value: 'sk-live-abcdef', profile: DEFAULT_PROFILE } });
await setMcpApiKey(client, 'local', 'tok', undefined, ' SERVICE_TOKEN ');
assert.deepEqual(last().params, { name: 'local', value: 'tok', env_var: 'SERVICE_TOKEN', profile: DEFAULT_PROFILE });
await testMcpServer(client, 'keyed');
assert.deepEqual(last(), { method: 'mcp.servers.test', params: { name: 'keyed', profile: DEFAULT_PROFILE } });
await removeMcpServer(client, 'keyed');
assert.deepEqual(last(), { method: 'mcp.servers.remove', params: { name: 'keyed', profile: DEFAULT_PROFILE } });

// API keys never leave in an error message
const SECRET = 'sk-live-SECRET-9876';
reset(() => { throw new JsonRpcGatewayError(`value ${SECRET} is not a valid credential (${SECRET})`, { code: 4063, data: { reason: 'X' } }); });
for (const run of [() => setMcpApiKey(client, 'keyed', SECRET), () => addMcpServer(client, { name: 'n', url: 'https://x.dev', apiKey: SECRET })]) {
  const err = await run().then(() => null, (e: Error) => e);
  assert.ok(err, 'rejects');
  assert.ok(!err.message.includes(SECRET), err.message);
  assert.ok(!JSON.stringify(err).includes(SECRET));
  assert.ok(!String((err as { cause?: unknown }).cause ?? '').includes(SECRET));
  assert.equal((err as { code?: number }).code, 4063);
  assert.match(err.message, /value •••• is not a valid credential \(••••\)/);
}
assert.equal(redact('a abc b', ['abc']), 'a •••• b', 'short keys are masked too');
assert.equal(redact('x', [null, undefined, '']), 'x');

// ---------------------------------------------------------------- polling primitives
{
  let n = 0;
  assert.equal(await pollUntil(async () => (++n === 3 ? 'done' : null), fastPoll), 'done');
  assert.equal(n, 3);
  // transient errors are tolerated, persistent ones surface
  n = 0;
  assert.equal(await pollUntil(async () => { if (++n < 3) throw Error('blip'); return n; }, fastPoll), 3);
  await assert.rejects(pollUntil(async () => { throw Error('gone'); }, { ...fastPoll, maxErrors: 2 }), /gone/);
  // the abort listener is released when the poll ends
  const keep = new AbortController();
  let added = 0, removed = 0;
  const add = keep.signal.addEventListener.bind(keep.signal), rem = keep.signal.removeEventListener.bind(keep.signal);
  Object.assign(keep.signal, {
    addEventListener: (...a: Parameters<typeof add>) => { added++; add(...a); },
    removeEventListener: (...a: Parameters<typeof rem>) => { removed++; rem(...a); },
  });
  for (let i = 0; i < 3; i++) await pollUntil(async () => 1, { ...fastPoll, signal: keep.signal });
  assert.equal(added, 3);
  assert.equal(removed, 3);
  // timeout
  let t = 0;
  await assert.rejects(pollUntil(async () => null, { ...fastPoll, timeoutMs: 10, now: () => (t += 4) }), FlowTimeout);
  // cancellation (already aborted, and during the wait with the real timer)
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(pollUntil(async () => 'x', { signal: pre.signal }), FlowCancelled);
  const mid = new AbortController();
  const started = Date.now();
  const p = pollUntil(async () => null, { signal: mid.signal, intervalMs: 60_000 });
  setTimeout(() => mid.abort(), 20);
  await assert.rejects(p, FlowCancelled);
  assert.ok(Date.now() - started < 5_000, 'the abort ends the wait at once');
}

// ---------------------------------------------------------------- connect an app: browser + operation polling
const op = (state: string, extra: Record<string, unknown> = {}) => ({
  op_id: 'op1', seq: 1, deadline_at: 0, settled: false,
  targets: [{ name: 'gmail', kind: 'connector', action: 'connect', state, connect_url: 'https://portal.example/auth?x=1', connection_id: 'cN', ...extra }],
});
{
  const opened: string[] = [];
  let polls = 0;
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated');
    if (m === 'connectors.operation.status') return ++polls < 3 ? op('initiated') : { ...op('connected'), settled: true };
    return { status: 'ok' };
  });
  let started = '';
  const result = await runConnectFlow(client, 'gmail', { openUrl: async (u) => { opened.push(u); }, onStarted: (id) => { started = id; }, ...fastPoll });
  assert.equal(result.ok, true);
  assert.equal(result.target?.state, 'connected');
  assert.equal(started, 'op1');
  assert.deepEqual(opened, ['https://portal.example/auth?x=1']);
  assert.deepEqual(calls[0], { method: 'connectors.connect', params: { owner: { type: 'account' }, connectors: ['gmail'], reconnect: false, profile: DEFAULT_PROFILE } });
  assert.ok(calls.some((c) => c.method === 'connectors.operation.wake'), 'the browser return wakes the operation');
  assert.equal(calls.filter((c) => c.method === 'connectors.operation.status').length, 3);
  assert.ok(!calls.some((c) => c.method === 'connection.respond'));
}
{
  // reconnect names the account to repair; a failed target ends the flow as not ok
  reset((m) => (m === 'connectors.connect' ? op('initiated') : m === 'connectors.operation.status' ? op('failed') : { status: 'ok' }));
  const result = await runConnectFlow(client, 'gmail', { reconnect: true, address: { connectionId: 'c7' }, openUrl: async () => {}, ...fastPoll });
  assert.equal(result.ok, false);
  assert.equal(result.target?.state, 'failed');
  assert.deepEqual(calls[0].params, { owner: { type: 'account' }, connectors: ['gmail'], reconnect: true, connection_id: 'c7', profile: DEFAULT_PROFILE });
  reset(() => ({ ...op('connected'), settled: true }));
  assert.equal((await runConnectFlow(client, 'gmail', { address: { alias: '仕事' }, openUrl: async () => assert.fail('no browser when already settled') })).ok, true);
  assert.equal(calls[0].params.alias, '仕事');
  assert.deepEqual(calls.map((c) => c.method), ['connectors.connect', 'connectors.accounts']);
}
{
  // cancel: stops polling and gives the operation up; accounts are never removed behind the user's back
  {
    const ac = new AbortController();
    reset((m) => (m === 'connectors.connect' || m === 'connectors.operation.status' ? op('initiated') : { status: 'ok' }));
    const run = runConnectFlow(client, 'gmail', { signal: ac.signal, openUrl: async () => {}, intervalMs: 60_000 });
    setTimeout(() => ac.abort(), 20);
    await assert.rejects(run, FlowCancelled);
    const after = calls.map((c) => c.method);
    assert.ok(after.includes('connection.respond'));
    assert.ok(!after.includes('connectors.accounts.remove'));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(calls.length, after.length, 'no polling after the cancel');
  }
  assert.equal(describeError(new FlowCancelled()), 'キャンセルしました');
}
{
  // cancelled while connectors.connect was in flight: the browser never opens, the operation is given up
  const ac = new AbortController();
  reset((m) => { if (m === 'connectors.connect') { ac.abort(); return op('initiated'); } return { status: 'ok' }; });
  await assert.rejects(runConnectFlow(client, 'gmail', { signal: ac.signal, openUrl: async () => assert.fail('opened after cancel'), ...fastPoll }), FlowCancelled);
  assert.ok(calls.some((c) => c.method === 'connection.respond'));
  // a status poll stuck in flight loses to the abort at once
  const stuck = new AbortController();
  reset((m) => (m === 'connectors.connect' ? op('initiated') : m === 'connectors.operation.status' ? new Promise(() => {}) : { status: 'ok' }));
  const t0 = Date.now();
  const run = runConnectFlow(client, 'gmail', { signal: stuck.signal, openUrl: async () => {}, ...fastPoll });
  setTimeout(() => stuck.abort(), 20);
  await assert.rejects(run, FlowCancelled);
  assert.ok(Date.now() - t0 < 5_000);
}
{
  // the start answered before the link was minted: the link from a later status opens (once)
  const opened: string[] = [];
  let polls = 0;
  reset((m) => {
    if (m === 'connectors.connect') return op('pending', { connect_url: null });
    if (m === 'connectors.operation.status') return ++polls < 4 ? op('initiated', { connect_url: 'https://portal.example/late' }) : { ...op('connected'), settled: true };
    return { status: 'ok' };
  });
  assert.equal((await runConnectFlow(client, 'gmail', { openUrl: async (u) => { opened.push(u); }, ...fastPoll })).ok, true);
  assert.deepEqual(opened, ['https://portal.example/late']);
}
{
  // timeout gives up too; a reconnect keeps the user's account
  let t = 0;
  reset((m) => (m === 'connectors.connect' || m === 'connectors.operation.status' ? op('initiated') : { status: 'ok' }));
  await assert.rejects(
    runConnectFlow(client, 'gmail', { reconnect: true, openUrl: async () => {}, ...fastPoll, timeoutMs: 10, now: () => (t += 4) }),
    FlowTimeout,
  );
  assert.ok(calls.some((c) => c.method === 'connection.respond'));
  assert.ok(!calls.some((c) => c.method === 'connectors.accounts.remove'), 'a reconnect never removes the account');
}
{
  // the browser cannot open: the flow fails with that error and stops polling
  reset((m) => (m === 'connectors.connect' || m === 'connectors.operation.status' ? op('initiated') : { status: 'ok' }));
  await assert.rejects(runConnectFlow(client, 'gmail', { openUrl: async () => { throw Error('no browser'); }, intervalMs: 60_000 }), /no browser/);
  const n = calls.length;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.length, n);
}

// ---------------------------------------------------------------- MCP OAuth: start / poll / cancel / relay
{
  const opened: string[] = [];
  let polls = 0;
  reset((m) => {
    if (m === 'mcp.servers.oauth.start') return { ok: true, session_id: 's1', auth_url: 'https://auth.example/authorize', flow: 'pkce' };
    if (m === 'mcp.servers.oauth.poll') return ++polls < 2 ? { ok: true, status: 'pending' } : { ok: true, status: 'approved', tools: [{ name: 'search', description: 'd' }] };
    return { ok: true };
  });
  let sid = '';
  const tools = await runMcpOauth(client, 'linear', { openUrl: async (u) => { opened.push(u); }, onStarted: (s) => { sid = s; }, ...fastPoll });
  assert.deepEqual(tools, [{ name: 'search', description: 'd' }]);
  assert.equal(sid, 's1');
  assert.deepEqual(opened, ['https://auth.example/authorize']);
  assert.deepEqual(calls[0], { method: 'mcp.servers.oauth.start', params: { name: 'linear', profile: DEFAULT_PROFILE } });
  assert.deepEqual(calls[1].params, { name: 'linear', session_id: 's1', profile: DEFAULT_PROFILE });
  assert.ok(!calls.some((c) => c.method === 'mcp.servers.oauth.cancel'));
}
{
  const start = { ok: true, session_id: 's2', auth_url: 'https://a', flow: 'pkce' };
  const options = { openUrl: async () => ({ type: 'opened' }), ...fastPoll };
  const failures = [
    Error('gateway not connected'), Error('WebSocket closed'), Error('Not connected'),
    new JsonRpcGatewayError('busy', { code: 5032 }), Error('request timed out'),
  ];
  reset((m) => {
    if (m === 'mcp.servers.oauth.start') return start;
    const error = failures.shift();
    if (error) throw error;
    return { ok: true, status: 'approved', tools: [{ name: 'search' }] };
  });
  assert.deepEqual(await runMcpOauth(client, 'linear', options), [{ name: 'search' }]);
  assert.equal(calls.filter((c) => c.method === 'mcp.servers.oauth.poll').length, 6);
  assert.ok(!calls.some((c) => c.method === 'mcp.servers.oauth.cancel'));

  // A coded refusal is still bounded by maxErrors, unlike losing the socket while authorizing.
  reset((m) => {
    if (m === 'mcp.servers.oauth.start') return start;
    if (m === 'mcp.servers.oauth.poll') throw new JsonRpcGatewayError('forbidden', { code: 4003 });
    return { ok: true };
  });
  await assert.rejects(runMcpOauth(client, 'linear', options), /forbidden/);
  assert.equal(calls.filter((c) => c.method === 'mcp.servers.oauth.poll').length, 4);
  assert.equal(last().method, 'mcp.servers.oauth.cancel');

  for (const [message, expected] of [
    ['OAuth session not found or expired', /有効期限が切れ/],
    ['Timed out waiting for MCP OAuth callback', /時間内/],
    ['OAuth cancelled by user', /キャンセル/],
    ['OAuth authorization failed: invalid_grant', /認可コードが無効/],
    ['access_denied', /拒否/],
    ['internal error: 非公開', /^サインインできませんでした$/],
  ] as const) {
    reset((m) => m === 'mcp.servers.oauth.start' ? start : { ok: true, status: 'error', error_message: message });
    const error = await runMcpOauth(client, 'linear', options).catch((e) => e);
    assert.match(describeError(error, '失敗'), expected, message);
    assert.equal(last().method, 'mcp.servers.oauth.poll', 'a terminal status is not cancelled');
  }
  for (const [message, expected] of [
    ["MCP OAuth for 'linear' is already in progress", /手続き中.*しばらく待って/],
    ['Timed out waiting for MCP authorization URL', /時間内/],
  ] as const) {
    reset(() => { throw new JsonRpcGatewayError(message, { code: 5024 }); });
    const error = await runMcpOauth(client, 'linear', options).catch((e) => e);
    assert.match(describeError(error), expected);
    assert.deepEqual(calls.map((c) => c.method), ['mcp.servers.oauth.start'], 'never cancel an existing sign-in');
  }
}
{
  const ac = new AbortController();
  reset((m) => (m === 'mcp.servers.oauth.start' ? { ok: true, session_id: 's3', auth_url: 'https://a', flow: 'pkce' } : m === 'mcp.servers.oauth.poll' ? { ok: true, status: 'pending' } : { ok: true }));
  const run = runMcpOauth(client, 'linear', { signal: ac.signal, openUrl: async () => {}, intervalMs: 60_000 });
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(run, FlowCancelled);
  assert.deepEqual(last(), { method: 'mcp.servers.oauth.cancel', params: { name: 'linear', session_id: 's3', profile: DEFAULT_PROFILE } });
  // cancelled while oauth.start was in flight: the page never opens and the flow is cancelled
  let openedLate = 0;
  const quick = new AbortController();
  reset((m) => {
    if (m === 'mcp.servers.oauth.start') { quick.abort(); return { ok: true, session_id: 's5', auth_url: 'https://a', flow: 'pkce' }; }
    return m === 'mcp.servers.oauth.poll' ? { ok: true, status: 'pending' } : { ok: true };
  });
  await assert.rejects(runMcpOauth(client, 'linear', { signal: quick.signal, openUrl: async () => { openedLate++; }, ...fastPoll }), FlowCancelled);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(openedLate, 0);
  assert.deepEqual(last(), { method: 'mcp.servers.oauth.cancel', params: { name: 'linear', session_id: 's5', profile: DEFAULT_PROFILE } });
  let t = 0;
  reset((m) => (m === 'mcp.servers.oauth.start' ? { ok: true, session_id: 's4', auth_url: 'https://a', flow: 'pkce' } : m === 'mcp.servers.oauth.poll' ? { ok: true, status: 'pending' } : { ok: true }));
  await assert.rejects(runMcpOauth(client, 'linear', { openUrl: async () => {}, ...fastPoll, timeoutMs: 10, now: () => (t += 4) }), FlowTimeout);
  assert.equal(last().method, 'mcp.servers.oauth.cancel');
}
{
  // pasting the loopback address the phone's browser ended on relays the code
  assert.deepEqual(parseOauthRedirect('http://127.0.0.1:41234/callback?code=abc&state=xyz&iss=https%3A%2F%2Fi.example'), { code: 'abc', state: 'xyz', error: undefined, iss: 'https://i.example' });
  assert.deepEqual(parseOauthRedirect(' http://localhost:1/callback?error=access_denied&state=s '), { code: undefined, state: 's', error: 'access_denied', iss: undefined });
  assert.equal(parseOauthRedirect('http://127.0.0.1:1/callback'), null);
  assert.equal(parseOauthRedirect('hello'), null);
  reset(() => ({ ok: true, session_id: 's1' }));
  await relayMcpRedirect(client, 'linear', 's1', 'http://127.0.0.1:9/callback?code=c&state=st');
  assert.deepEqual(last(), { method: 'mcp.servers.oauth.callback', params: { name: 'linear', session_id: 's1', code: 'c', state: 'st', error: undefined, iss: undefined, profile: DEFAULT_PROFILE } });
  await assert.rejects(relayMcpRedirect(client, 'linear', 's1', 'nope'), /認可コード/);
  reset(() => ({ ok: false, error_message: 'state mismatch' }));
  await assert.rejects(relayMcpRedirect(client, 'linear', 's1', 'http://127.0.0.1:9/cb?code=c&state=bad'), /対応するアドレス/);
  reset(() => ({ ok: false, error_message: 'OAuth session not found or expired' }));
  await assert.rejects(relayMcpRedirect(client, 'linear', 's1', 'http://127.0.0.1:9/cb?code=c&state=st'), /有効期限が切れ/);
}

// ---------------------------------------------------------------- catalog: categories, search, join
const catalog = [
  { slug: 'gmail', name: 'Gmail', description: 'Read and send email', category: 'Communication', logo_url: 'https://logos/gmail' },
  { slug: 'notion', name: 'Notion', description: 'Pages and databases', category: 'Files and docs' },
  { slug: 'slack', name: 'Slack', description: 'Messages', category: 'Communication' },
  { slug: 'sentry_mcp', name: 'Sentry', description: 'Errors', category: 'Developer' },
];
assert.deepEqual(catalogCategories(catalog).map((c) => c.label), ['すべて', 'コミュニケーション', '開発', 'ファイルと文書']);
assert.equal(categoryLabel('Unknown'), 'Unknown');
assert.deepEqual(filterCatalog(catalog, '').map((r) => r.slug), ['gmail', 'notion', 'slack', 'sentry_mcp']);
assert.deepEqual(filterCatalog(catalog, '', 'Communication').map((r) => r.slug), ['gmail', 'slack']);
assert.deepEqual(filterCatalog(catalog, 'ＧＭＡＩＬ').map((r) => r.slug), ['gmail'], 'full-width and case insensitive');
assert.deepEqual(filterCatalog(catalog, 'email').map((r) => r.slug), ['gmail'], 'description');
assert.deepEqual(filterCatalog(catalog, '開発').map((r) => r.slug), ['sentry_mcp'], 'Japanese category label');
assert.deepEqual(filterCatalog(catalog, 'mess', 'Files and docs'), []);
assert.ok(matchesQuery('  ', 'x'));
assert.ok(!matchesQuery('z', null, undefined, 'abc'));

assert.equal(appPhase(undefined), 'available');
assert.equal(appPhase({ connected: false, enabled: true, connection_status: null }), 'available');
assert.equal(appPhase({ connected: true, enabled: true, connection_status: null }), 'connected');
assert.equal(appPhase({ connected: true, enabled: true, connection_status: 'pending' }), 'pending');
assert.equal(appPhase({ connected: true, enabled: true, connection_status: 'failed' }), 'failed');
for (const s of ['expired', 'revoked', 'inactive'] as const) assert.equal(appPhase({ connected: true, enabled: true, connection_status: s }), 'expired');
assert.equal(appPhase({ connected: true, enabled: false, connection_status: 'active' }), 'off');
assert.deepEqual(appBadge('connected', 2), { tone: 'ok', label: '接続済み · 2 アカウント', attention: false });
assert.equal(appBadge('connected', 1).label, '接続済み');
assert.equal(appBadge('expired').attention, true);
assert.equal(appBadge('expired').label, 'アクセスの期限切れ');
assert.equal(appBadge('pending').tone, 'busy');
assert.deepEqual(appAction('available'), { kind: 'connect', label: 'つなぐ' });
assert.deepEqual(appAction('failed'), { kind: 'reconnect', label: '再接続' });
assert.equal(appAction('connected'), null);

const row = (connector: string, connected: boolean, connection_status: 'active' | 'expired' | null = null) =>
  ({ connector, enabled: true, connected, connection_status, status_reason: null, gateway_disabled_tools: [] });
const items = joinApps(catalog, [row('gmail', true, 'active'), row('notion', true, 'expired'), row('slack', false), row('orphan', true)], [acct('a1', 'gmail', '仕事'), acct('a2', 'gmail')]);
assert.deepEqual(items.map((i) => [i.slug, i.phase, i.accounts.length]), [
  ['gmail', 'connected', 2], ['notion', 'expired', 0], ['slack', 'available', 0], ['sentry_mcp', 'available', 0], ['orphan', 'connected', 0],
]);
assert.equal(items[0].logoUrl, 'https://logos/gmail');
assert.equal(items[4].name, 'orphan', 'a listed app the catalog lacks keeps its slug as name');
assert.deepEqual(linkedApps(items).map((i) => i.slug), ['gmail', 'notion', 'orphan']);
// the tab's catalog: unlinked apps by category, most apps first (ties by name), capped per section
const more = joinApps([...catalog,
  { slug: 'discord', name: 'Discord', description: 'Chat', category: 'Communication' },
  { slug: 'teams', name: 'Teams', description: 'Chat', category: 'Communication' },
  { slug: 'drive', name: 'Drive', description: 'Files', category: 'Files and docs' },
], [row('gmail', true, 'active'), row('notion', true, 'expired'), row('stray', false)], []);
assert.deepEqual(catalogSections(more).map((s) => [s.category, s.label, s.items.map((i) => i.slug), s.total]), [
  ['Communication', 'コミュニケーション', ['slack', 'discord', 'teams'], 3],
  ['Developer', '開発', ['sentry_mcp'], 1],
  ['Files and docs', 'ファイルと文書', ['drive'], 1],
], 'linked apps and apps without a category are left out');
assert.deepEqual(catalogSections(more, 2)[0].items.map((i) => i.slug), ['slack', 'discord']);
assert.equal(catalogSections(more, 2)[0].total, 3);
assert.deepEqual(catalogSections([]), []);
assert.deepEqual(filterCatalog(more, 'chat', 'Communication').map((i) => i.phase), ['available', 'available'], 'filterCatalog keeps the item type');
// the connected tiles: up to max, else max - 1 and +N
assert.deepEqual(tileStrip([1, 2, 3]), { shown: [1, 2, 3], more: 0 });
assert.deepEqual(tileStrip([1, 2, 3, 4, 5, 6]), { shown: [1, 2, 3, 4, 5, 6], more: 0 });
assert.deepEqual(tileStrip([1, 2, 3, 4, 5, 6, 7]), { shown: [1, 2, 3, 4, 5], more: 2 });
assert.deepEqual(tileStrip([1, 2, 3, 4, 5, 6, 7, 8, 9], 4), { shown: [1, 2, 3], more: 6 });
assert.deepEqual(tileStrip([]), { shown: [], more: 0 });
assert.equal(accountName(acct('a1', 'gmail', ' 仕事 ')), '仕事');
assert.equal(accountName(acct('a2', 'gmail')), 'a2@example.com');
assert.equal(facetLabel('destructive'), '取り消せない操作');
assert.equal(toolCountLabel(5, 2), '3 / 5 許可');

// ---------------------------------------------------------------- MCP: transport, phases, labels, validation
assert.deepEqual(parseTransport("TransportSpec(type='http', command=None, args=[], url='https://mcp.airtable.com/mcp', version=None, env={})"),
  { type: 'http', url: 'https://mcp.airtable.com/mcp', command: null });
assert.deepEqual(parseTransport('stdio'), { type: 'stdio', url: null, command: null });
const summary = (patch: Record<string, unknown> = {}) => ({ name: 's', transport: 'http', args: [], env: [], enabled: true, source: 'config' as const, ...patch });
const runtime = (status: string, patch: Record<string, unknown> = {}) =>
  ({ name: 's', transport: 'http', tools: 4, connected: status === 'connected', disabled: false, status: status as 'connected', source: 'config' as const, ...patch });
assert.equal(mcpPhase(summary(), runtime('connected')), 'connected');
assert.equal(mcpPhase(summary({ enabled: false }), runtime('connected')), 'off');
assert.equal(mcpPhase(summary(), runtime('disabled', { disabled: true })), 'off');
assert.equal(mcpPhase(summary({ auth: 'oauth', oauth_tokens_present: false }), runtime('lazy')), 'auth');
assert.equal(mcpPhase(summary(), runtime('failed', { needs_auth: true })), 'auth');
assert.equal(mcpPhase(summary(), runtime('failed')), 'failed');
assert.equal(mcpPhase(summary(), runtime('connecting')), 'connecting');
assert.equal(mcpPhase(summary(), runtime('lazy')), 'idle');
assert.equal(mcpPhase(summary(), null), 'idle');
assert.equal(mcpBadge('connected', 2).label, '接続済み · ツール 2');
assert.deepEqual(mcpBadge('auth'), { tone: 'attention', label: '認証が必要', attention: true });
assert.equal(mcpBadge('failed').tone, 'error');
assert.equal(mcpAuthLabel(summary({ auth: 'oauth', oauth_tokens_present: true })), 'サインイン済み');
assert.equal(mcpAuthLabel(summary({ auth: 'oauth', oauth_tokens_present: false })), 'サインイン（OAuth）');
assert.equal(mcpAuthLabel(summary({ auth: 'header' })), 'API キー');
assert.equal(mcpAuthLabel(summary()), 'なし');
assert.deepEqual(filterMcpCatalog([{ name: 'linear', description: 'Issues', installed: false, enabled: false, requires: [], transport: '' },
  { name: 'sentry', description: 'Errors', installed: true, enabled: true, requires: [], transport: '' }], 'issue').map((r) => r.name), ['linear']);
assert.ok(validServerName('my-tools_2'));
assert.ok(!validServerName('-bad'));
assert.ok(!validServerName('has space'));
assert.ok(validServerUrl('https://mcp.example.com/mcp'));
assert.ok(validServerUrl('http://10.0.0.2:8080'));
assert.ok(!validServerUrl('ftp://x'));
assert.ok(!validServerUrl('https://'));

// account aliases: the gateway's ConnectorAlias format, unique per connector
const accts = [acct('a1', 'gmail', 'work'), acct('a2', 'gmail')];
assert.equal(aliasProblem('home', accts), null);
assert.equal(aliasProblem('work', accts, 'a1'), null, 'renaming to its own alias');
assert.match(aliasProblem('work', accts)!, /ほかのアカウント/);
for (const bad of ['仕事', 'Work', '-x', '', 'a'.repeat(33), 'a b']) assert.equal(aliasProblem(bad, accts), ALIAS_HINT, bad);
// the flows' own Japanese refusals pass through describeError; gateway English does not
assert.equal(describeError(Error('アドレスに認可コードが見つかりません')), 'アドレスに認可コードが見つかりません');
assert.equal(describeError(Error('server said no'), 'x'), 'x');

// replaced (disabled) accounts are history: not counted, not listed
const history = { ...acct('old', 'gmail', 'work'), disabled: true };
assert.deepEqual(liveAccounts([acct('a1', 'gmail'), history]).map((a) => a.connection_id), ['a1']);
assert.equal(joinApps(catalog, [row('gmail', true, 'active')], [acct('a1', 'gmail'), history])[0].accounts.length, 1);

// org / role layers: whole-app and per-tool locks the member cannot override
type Layer = (typeof policy.layers)[number] | { kind: 'org' | 'role'; revision: string; body: Record<string, unknown> };
const withOrg = (body: Record<string, unknown>) => ({ ...policy, layers: [{ kind: 'org', revision: 'o', body } as Layer, policy.layers[1]] }) as typeof policy;
assert.equal(orgLocked(policy, 'gmail'), false);
assert.equal(orgLocked(withOrg({ mode: 'deny-all' }), 'gmail'), true);
assert.equal(orgLocked(withOrg({ mode: 'allow', connectors: ['slack'], tools: {} }), 'gmail'), true);
assert.equal(orgLocked(withOrg({ mode: 'allow', connectors: ['gmail'], tools: {} }), 'gmail'), false);
assert.equal(orgLocked(withOrg({ mode: 'deny', disabled_connectors: ['gmail'], tools: {} }), 'gmail'), true);
assert.equal(orgLocked(null, 'gmail'), false);
const toolList = [{ slug: 'READ', hints: ['readOnlyHint'] }, { slug: 'SEND', hints: ['openWorldHint'] }, { slug: 'DEL', hints: ['destructiveHint'] }];
assert.deepEqual([...lockedTools(policy, 'gmail', toolList)], [], 'the member layer locks nothing');
assert.deepEqual([...lockedTools(withOrg({ mode: 'deny', disabled_connectors: [], tools: { gmail: ['SEND'] } }), 'gmail', toolList)], ['SEND']);
assert.deepEqual([...lockedTools(withOrg({ mode: 'deny', disabled_connectors: [], tools: {}, tags: { disable: ['destructiveHint'] } }), 'gmail', toolList)], ['DEL']);
assert.deepEqual([...lockedTools(withOrg({ mode: 'allow', connectors: ['gmail'], tools: {}, tags: { enable: ['readOnlyHint'] } }), 'gmail', toolList)].sort(), ['DEL', 'SEND']);

console.log('test-connectors-mcp: ok');
process.exit(0);
