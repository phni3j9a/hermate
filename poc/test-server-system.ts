// bun poc/test-server-system.ts — Issue #291 Server System API + pure decisions + DemoBackend.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { HermesClient, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { DemoBackend, type DemoSystemScenario } from '../src/hermes/demo/backend';
import { switchAccount } from '../src/storage/account-data';
import { UnsafeProfileTargetError } from '../src/hermes/transport/profile-guard';
import {
  canApplyUpdate, createSystemApi, evaluateGatewayRestart, GATEWAY_RECOVERY_TIMEOUT_MS, gatewayRecovered, gatewayRestartConfirmation,
  gatewayTrackingView, isNanoHermesStatus, receiptSummaryOf, resolveUpdateTerminal, runningReceiptFor, serverSystemSupport,
  systemErrorMessage, terminalReceiptOutcome, toSystemError, updateCheckState, updateConfirmation,
  updateTrackingView, SystemApiError,
  type ActiveWork, type GatewaySnapshot, type ServerSystemStatus, type SystemClient, type UpdateCheck,
  type UpdateReceiptSummary, type UpdateSnapshot, type UpdateStatus,
} from '../src/hermes/system/system-api';

const eq = assert.equal, deep = assert.deepEqual, match = assert.match, rejects = assert.rejects;
const ID = 'a'.repeat(32), OTHER = 'b'.repeat(32), BASE = '2026-01-01T00:00:00Z';
const httpError = (status: number, detail?: string) => Object.assign(Error(`Gateway HTTP ${status}`), detail === undefined ? { status } : { status, detail });
const networkError = () => Object.assign(Error('fetch failed'), { name: 'TypeError' });
const statusOf = (over: Record<string, unknown> = {}) => ({
  version: 'v1.1.2', release_date: '2026-09-24', can_update_hermes: true, gateway_running: true, gateway_state: 'running',
  gateway_updated_at: BASE, gateway_heartbeat_stale_s: null, gateway_shared_with: ['default', 'research-bot'],
  active_agents: 1, active_sessions: 2, gateway_mode: 'multiplex', overall: 'ok',
  components: { gateway: { status: 'ok', state: 'running' }, dashboard: { status: 'ok' } },
  memory: { pressure: 'ok' }, disk: { pressure: 'ok' }, profiles: ['default', 'research-bot'], ...over,
}) as ServerSystemStatus;
const checkOf = (over: Record<string, unknown> = {}) => ({
  install_method: 'git', current_version: 'v1.1.2', behind: 2, update_available: true, can_apply: true,
  channel_selectable: true, update_command: 'hermes update', message: null, channel: 'stable', branch: 'main',
  source_version: 'v1.1.3', ahead_of_release: false,
  commits: [{ sha: 'a1b2c3d', summary: 'fix demo', author: 'Luna', at: 1_760_000_000 }], ...over,
}) as UpdateCheck;
const summaryOf = (id: string, over: Record<string, unknown> = {}) => ({
  outcome: 'success', started_at: BASE, finished_at: '2026-01-01T00:01:00Z', action_id: id,
  pre_sha: '1111111', post_sha: '2222222', post_version: 'v1.1.3', fleet_states: [], followups: [], user_action: null, ...over,
}) as UpdateReceiptSummary;
const envelopeOf = (id: string, over: Record<string, unknown> = {}) => ({
  receipt: { ...summaryOf(id, over), schema: 1, kind: 'update', steps: [] }, summary: summaryOf(id, over),
});
const finished = (over: Record<string, unknown> = {}) => ({
  name: 'hermes-update', running: false, exit_code: 0, pid: 123, lines: [], action_id: ID,
  waiting_for_idle: false, can_cancel: false, cancelling: false, cancelled: false, wait_remaining_s: null, ...over,
}) as UpdateStatus;
const waiting = (over: Record<string, unknown> = {}) => ({
  name: 'hermes-update', running: true, exit_code: null, pid: 123, lines: ['waiting'], action_id: ID,
  waiting_for_idle: true, can_cancel: true, cancelling: false, cancelled: false, wait_remaining_s: 20, ...over,
}) as UpdateStatus;
const gwAction = (over: Record<string, unknown> = {}) => ({ name: 'gateway-restart', running: true, exit_code: null, pid: 77, lines: [], ...over });
const snapOf = (phase: UpdateSnapshot['phase'], over: Partial<UpdateSnapshot> = {}) => ({
  phase, actionId: ID, status: null, receipt: null, refusal: null, error: null, active: true, canStart: false, canCancel: false, ...over,
}) as UpdateSnapshot;
const gwSnapOf = (phase: GatewaySnapshot['phase'], over: Partial<GatewaySnapshot> = {}) => ({
  phase, baselineUpdatedAt: BASE, pid: 77, status: null, systemStatus: null, recovered: false, error: null, active: true, canRestart: false, ...over,
}) as GatewaySnapshot;

type Answer = unknown | ((path: string, init?: RequestInit) => unknown | Promise<unknown>);
function fake(answers: Record<string, Answer> = {}) {
  const calls: { method: string; path: string; body: unknown; init?: RequestInit }[] = [];
  const client: SystemClient = {
    getSnapshot: () => ({ kind: 'hermes' }),
    requestJson: async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const method = (init?.method ?? 'GET').toUpperCase();
      let body: unknown;
      if (typeof init?.body === 'string') { try { body = JSON.parse(init.body); } catch { body = init.body; } }
      calls.push({ method, path, body, init });
      const key = `${method} ${path}`;
      if (!(key in answers)) throw httpError(404, 'Not Found');
      const answer = answers[key];
      return (typeof answer === 'function' ? await (answer as (p: string, i?: RequestInit) => unknown)(path, init) : await answer) as T;
    },
  };
  return { client, calls };
}
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((res) => { resolve = res; }); return { promise, resolve }; };
async function rejectsWithKind(promise: Promise<unknown>, kind: string, status?: number) {
  await rejects(promise, (error: unknown) => {
    const err = error as { kind?: string; status?: number };
    eq(err.kind, kind, String(error));
    if (status !== undefined) eq(err.status, status);
    return true;
  });
}
const cleanup = { storage: { getAllKeys: async () => [], multiRemove: async () => {} }, drafts: { retain: async () => {} }, sweepCache() {} };

// ---------------------------------------------------------------- errors, support, eligibility
eq(TEST_PROFILE_ONLY, false);
for (const [error, kind] of [
  [httpError(404), 'unsupported'], [httpError(405), 'unsupported'], [httpError(401), 'auth'], [httpError(403), 'auth'],
  [httpError(409, 'already committed'), 'conflict'], [httpError(500, 'boom'), 'request'], [httpError(503), 'temporary'],
  [networkError(), 'temporary'], [Object.assign(Error('Aborted'), { name: 'AbortError' }), 'temporary'],
  [Error('Test authority required'), 'read-only'], [Error('No HTTP session'), 'auth'],
  [Error('デモモードでは利用できません'), 'unsupported'], [new UnsafeProfileTargetError('current'), 'request'], [Error('Cancelled'), 'stale'],
] as const) eq(toSystemError(error).kind, kind, String(error));
const classified = toSystemError(httpError(403));
eq(toSystemError(classified), classified);
match(systemErrorMessage(httpError(404)), /対応していません/); match(systemErrorMessage(Error('Test authority required')), /テストモード/);
match(systemErrorMessage(Error('Cancelled')), /接続先/); match(systemErrorMessage(httpError(409, 'already begun')), /already begun/);
const status = statusOf(), old = statusOf({ gateway_running: undefined, can_update_hermes: undefined, overall: undefined, components: undefined });
eq(isNanoHermesStatus(status), false);
deep(serverSystemSupport(status), { nano: false, old: false, writable: true, updateWritable: true });
deep(serverSystemSupport(old), { nano: false, old: true, writable: false, updateWritable: false });
eq(isNanoHermesStatus(statusOf({ version: 'NanoHermes-V1' })), true); eq(isNanoHermesStatus(statusOf({ capabilities: ['chat'] })), true);
eq(serverSystemSupport(statusOf({ version: 'nanohermes-v1' })).writable, false);
eq(serverSystemSupport(statusOf({ backend: 'nanohermes' })).writable, false);
eq(serverSystemSupport(status, 'nanohermes').updateWritable, false);
eq(serverSystemSupport(statusOf({ can_update_hermes: false })).updateWritable, false);
const check = checkOf();
for (const [s, c, expected] of [
  [status, check, true], [status, checkOf({ behind: undefined }), true], [status, checkOf({ behind: 0 }), false], [statusOf({ can_update_hermes: false }), check, false], [old, check, false],
  [status, checkOf({ update_available: false }), false], [status, checkOf({ can_apply: false }), false], [status, checkOf({ behind: null }), false],
] as const) eq(canApplyUpdate(s, c), expected);
for (const [c, state] of [
  [check, 'available'], [checkOf({ rollback_to: 'v1.1.1', ahead_of_release: true }), 'rollback'],
  [checkOf({ behind: 0, update_available: false }), 'up-to-date'], [checkOf({ behind: 0, update_available: false, held: { reason: 'runtime' } }), 'held'],
  [checkOf({ behind: null, update_available: false }), 'unreachable'], [checkOf({ behind: null, can_apply: false }), 'not-applicable'],
  [checkOf({ update_available: true, can_apply: false }), 'not-applicable'], [checkOf({ update_available: false, can_apply: true }), 'unknown'],
] as const) eq(updateCheckState(c), state);

// ---------------------------------------------------------------- receipts, gateway recovery, copy, views
const summary = summaryOf(ID);
eq(terminalReceiptOutcome(summary, ID), 'success'); eq(terminalReceiptOutcome(summary, OTHER), null);
eq(terminalReceiptOutcome(summaryOf(ID, { finished_at: null }), ID), null); eq(terminalReceiptOutcome(summaryOf(ID, { outcome: 'running' }), ID), null);
eq(runningReceiptFor(summaryOf(ID, { outcome: 'running', finished_at: null }), ID), true);
eq(runningReceiptFor(summaryOf(OTHER, { outcome: 'running' }), ID), false); eq(runningReceiptFor(summary, ID), false);
eq(resolveUpdateTerminal(finished(), summary, ID).phase, 'succeeded');
eq(resolveUpdateTerminal(finished({ receipt: summary }), null, ID).phase, 'succeeded');
eq(resolveUpdateTerminal(finished({ receipt: summaryOf(OTHER) }), summaryOf(OTHER), ID).phase, 'unconfirmed');
eq(resolveUpdateTerminal(finished({ receipt: null }), summaryOf(ID, { finished_at: null }), ID).phase, 'unconfirmed');
eq(resolveUpdateTerminal(finished({ exit_code: 2, receipt: null }), null, ID).phase, 'failed');
eq(resolveUpdateTerminal(finished({ cancelled: true, receipt: summaryOf(ID, { outcome: 'failed' }) }), null, ID).phase, 'cancelled');
for (const [outcome, phase] of [['partial', 'partial'], ['failed', 'failed'], ['refused', 'refused'], ['interrupted', 'interrupted']] as const) {
  eq(resolveUpdateTerminal(finished({ receipt: summaryOf(ID, { outcome }) }), null, ID).phase, phase);
}
eq(receiptSummaryOf(envelopeOf(ID))?.action_id, ID); eq(receiptSummaryOf({ receipt: envelopeOf(ID).receipt })?.action_id, ID); eq(receiptSummaryOf(null), null);
const recovered = (over: Record<string, unknown> = {}) => statusOf({ gateway_updated_at: '2026-01-01T00:00:05Z', ...over });
eq(gatewayRecovered(recovered(), BASE), true);
for (const over of [
  { gateway_updated_at: BASE }, { gateway_running: false }, { gateway_state: 'starting' }, { gateway_state: 'stopped' },
  { gateway_heartbeat_stale_s: 12 }, { gateway_updated_at: null },
]) eq(gatewayRecovered(recovered(over), BASE), false, JSON.stringify(over));
eq(gatewayRecovered(recovered(), null), true);
eq(evaluateGatewayRestart(gwAction(), recovered(), BASE, 77), 'running');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0 }), recovered({ gateway_state: 'starting' }), BASE, 77), 'recovering');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0 }), recovered({ gateway_updated_at: BASE }), BASE, 77), 'recovering');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0 }), recovered(), BASE, 77), 'succeeded');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 1 }), recovered(), BASE, 77), 'failed');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: null }), recovered(), BASE, 77), 'unconfirmed');
// Same-pid requirement: a different pid is never attributed to this attempt; missing pid is unconfirmed.
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0 }), recovered(), BASE, 77), 'succeeded');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0, pid: 99 }), recovered(), BASE, 77), 'recovering');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 1, pid: 99 }), recovered(), BASE, 77), 'recovering');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0, pid: undefined }), recovered(), BASE, 77), 'unconfirmed');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 1, pid: undefined }), recovered(), BASE, 77), 'unconfirmed');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0, pid: 77 }), recovered(), BASE, null), 'unconfirmed');
const work: ActiveWork = { count: 2 };
const updateCopy = updateConfirmation(checkOf({ behind: 1, rollback_to: 'v1.1.1', source_version: 'v1.1.1', ahead_of_release: true }), status, work);
match(updateCopy.title, /更新/);
for (const text of [/2 件/, /共有プロファイル: default、research-bot/, /v1\.1\.1 に戻ります/, /強制オプションは使いません/, /receipt/]) match(updateCopy.body, text);
const gatewayCopy = gatewayRestartConfirmation(status, work);
for (const text of [/Gateway/, /セッション: 2 件/, /エージェント: 1 件/, /実行中の作業: 2 件/, /--interrupt/]) match(gatewayCopy.body, text);
assert.doesNotMatch(updateConfirmation(null, null, null).body, /強制オプション: 使う/);
eq(updateTrackingView(snapOf('accepted')).title, '更新を受け付けました');
eq(updateTrackingView(snapOf('waiting', { status: waiting({ wait_remaining_s: 20, active_work: [{}, {}] }) })).detail, '残り約 20 秒・実行中の作業 2 件');
eq(updateTrackingView(snapOf('confirming')).tone, 'busy');
eq(updateTrackingView(snapOf('succeeded', { receipt: summary, active: false })).detail, 'バージョン v1.1.3');
match(updateTrackingView(snapOf('partial', { receipt: summaryOf(ID, { followups: [{ step: 'sync fleet' }] }), active: false })).title, /追加の対応/);
eq(updateTrackingView(snapOf('unconfirmed', { active: false, error: new SystemApiError('理由', 'request') })).detail, '理由');
eq(gatewayTrackingView(gwSnapOf('succeeded', { active: false })).title, 'Gateway が復帰しました');
match(gatewayTrackingView(gwSnapOf('recovering', { status: gwAction({ running: false, exit_code: 0 }) })).detail ?? '', /復帰を待っています/);
match(gatewayTrackingView(gwSnapOf('unconfirmed', { recovered: true, active: false })).detail ?? '', /稼働中ですが/);
match(gatewayTrackingView(gwSnapOf('unconfirmed', {
  active: false, recovered: false, error: new SystemApiError('Gateway の復帰を 60 秒待ちましたが確認できませんでした（Gateway は停止しています）。', 'request'),
})).detail ?? '', /60 秒.*停止/);
eq(gatewayTrackingView(gwSnapOf('unconfirmed', { active: false })).title, 'Gateway の再起動結果を確認できません');

// ---------------------------------------------------------------- read endpoints
{
  const f = fake({
    'GET /api/status': statusOf(), 'GET /api/system/stats': { os: 'Linux', psutil: false },
    'GET /api/profiles/active': { active: 'default', current: 'work' }, 'GET /api/hermes/update/check?force=true': checkOf(),
    'GET /api/hermes/update/active-work': { active_work: [{ kind: 'chat' }], count: 1 },
    [`GET /api/actions/hermes-update/status?action_id=${encodeURIComponent('a/b')}`]: finished({ action_id: 'a/b' }),
    'GET /api/hermes/update/receipt': envelopeOf(ID), 'GET /api/actions/gateway-restart/status': gwAction({ running: false, exit_code: 0 }),
  });
  const api = createSystemApi(f.client);
  eq(api.writesAllowed, true); eq((await api.fetchStatus()).version, 'v1.1.2'); eq((await api.fetchStats()).psutil, false);
  eq((await api.fetchActiveProfiles()).current, 'work'); eq(updateCheckState(await api.fetchUpdateCheck()), 'available');
  eq((await api.fetchActiveWork()).count, 1); eq((await api.fetchUpdateStatus('a/b')).action_id, 'a/b');
  eq((await api.fetchUpdateReceipt())?.summary?.action_id, ID); eq((await api.fetchGatewayRestartStatus()).exit_code, 0);
  deep(f.calls.map((c) => c.path), [
    '/api/status', '/api/system/stats', '/api/profiles/active', '/api/hermes/update/check?force=true',
    '/api/hermes/update/active-work', `/api/actions/hermes-update/status?action_id=${encodeURIComponent('a/b')}`,
    '/api/hermes/update/receipt', '/api/actions/gateway-restart/status',
  ]);
  assert(f.calls.every((c) => c.method === 'GET'));
}
{
  const f = fake({
    'GET /api/system/stats': () => { throw httpError(404); }, 'GET /api/status': () => { throw httpError(401, 'expired'); },
    'GET /api/hermes/update/receipt': () => { throw httpError(404, 'No receipt'); },
    'GET /api/hermes/update/check?force=true': () => { throw httpError(403, 'forbidden'); },
    'GET /api/profiles/active': () => { throw networkError(); },
  });
  const api = createSystemApi(f.client);
  await rejectsWithKind(api.fetchStats(), 'unsupported'); await rejectsWithKind(api.fetchStatus(), 'auth', 401);
  eq(await api.fetchUpdateReceipt(), null); await rejectsWithKind(api.fetchUpdateCheck(), 'auth', 403);
  await rejectsWithKind(api.fetchActiveProfiles(), 'temporary');
  const g = fake({ 'GET /api/actions/hermes-update/status': () => { throw httpError(405); } });
  await rejectsWithKind(createSystemApi(g.client).fetchUpdateStatus(), 'unsupported', 405);
}

// ---------------------------------------------------------------- update gates, POST {}, ok:false
{
  const f = fake({}); const api = createSystemApi(f.client);
  for (const c of [checkOf({ update_available: false }), checkOf({ can_apply: false }), checkOf({ behind: null })]) {
    const res = await api.startUpdate(c);
    eq(res.kind, 'refused'); if (res.kind === 'refused') eq(res.source, 'client');
  }
  eq(f.calls.length, 0);
  const denied = fake({ 'GET /api/status': statusOf({ can_update_hermes: false }) });
  eq((await createSystemApi(denied.client).startUpdate(check)).kind, 'refused');
  deep(denied.calls.map((c) => c.path), ['/api/status']);
  const nano = fake({ 'GET /api/status': statusOf({ version: 'nanohermes-v1' }) });
  await rejectsWithKind(createSystemApi(nano.client).startUpdate(check), 'unsupported');
  // The runtime can report nanoHermes after mounting, even with a Hermes-like /api/status.
  const runtime = fake({ 'GET /api/status': statusOf() });
  const runtimeApi = createSystemApi(runtime.client);
  runtime.client.getSnapshot = () => ({ kind: 'nanohermes' });
  await rejectsWithKind(runtimeApi.startUpdate(check), 'unsupported');
  await rejectsWithKind(runtimeApi.restartGateway(), 'unsupported');
  await rejectsWithKind(runtimeApi.fetchUpdateCheck(), 'unsupported');
  assert.ok(runtime.calls.every(c => c.method === 'GET' && c.path === '/api/status'));
  const managed = fake({
    'GET /api/status': statusOf(),
    'POST /api/hermes/update': { ok: false, pid: null, name: 'hermes-update', error: 'dashboard_update_managed_externally', message: 'managed', update_command: '' },
  });
  const res = await createSystemApi(managed.client).startUpdate(check);
  eq(res.kind, 'refused');
  if (res.kind === 'refused') {
    eq(res.source, 'server'); eq(res.snapshot.refusal?.error, 'dashboard_update_managed_externally'); eq(res.snapshot.active, false);
    eq(updateTrackingView(res.snapshot).title, '更新できませんでした');
  }
  const post = managed.calls.find((c) => c.method === 'POST');
  eq(post?.init?.body, '{}'); deep(post?.body, {});
}

// ---------------------------------------------------------------- update flow: disconnect, delayed receipt, other action
{
  let running = true, temporary = false;
  let receipt: ReturnType<typeof envelopeOf> | null = null;
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 123, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: () => { if (temporary) throw networkError(); return running ? waiting() : finished(); },
    'GET /api/hermes/update/receipt': () => {
      if (temporary) throw networkError();
      if (!receipt) throw httpError(404, 'No receipt');
      return receipt;
    },
  });
  const api = createSystemApi(f.client);
  const started = await api.startUpdate(check);
  eq(started.kind, 'accepted'); if (started.kind === 'accepted') eq(started.actionId, ID);
  eq((await api.startUpdate(check)).kind, 'blocked'); eq((await createSystemApi(f.client).startUpdate(check)).kind, 'blocked');
  eq(f.calls.filter((c) => c.method === 'POST').length, 1); match(updateTrackingView(api.getUpdateTracking()).title, /受け付け/);
  let snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'waiting'); eq(snap.canCancel, true);
  temporary = true; snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'disconnected'); eq(snap.active, true); eq(snap.actionId, ID);
  temporary = false; running = false; snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'confirming');
  receipt = envelopeOf(OTHER); snap = await api.refreshUpdateTracking(); eq(snap.phase, 'confirming');
  receipt = envelopeOf(ID); snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'succeeded'); eq(snap.receipt?.post_version, 'v1.1.3'); eq(snap.active, false); eq(updateTrackingView(snap).detail, 'バージョン v1.1.3');
}
{
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID, already_running: true },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: finished(),
    'GET /api/hermes/update/receipt': () => { throw httpError(404, 'No receipt'); },
  });
  const api = createSystemApi(f.client);
  const res = await api.startUpdate(check); eq(res.kind, 'accepted');
  if (res.kind === 'accepted') eq(res.alreadyRunning, true);
  eq((await api.refreshUpdateTracking()).phase, 'confirming'); eq((await api.refreshUpdateTracking()).phase, 'confirming');
  const snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'unconfirmed'); eq(snap.active, false);
  const partial = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: finished(),
    'GET /api/hermes/update/receipt': envelopeOf(ID, { outcome: 'partial', followups: [{ step: 'sync fleet' }] }),
  });
  const pApi = createSystemApi(partial.client);
  await pApi.startUpdate(check);
  const pSnap = await pApi.refreshUpdateTracking();
  eq(pSnap.phase, 'partial'); match(updateTrackingView(pSnap).title, /追加の対応/);
}
{
  // ok:true with an explicit id (including already_running) is still tracked by that id.
  let running = true;
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 5, name: 'hermes-update', action_id: ID, already_running: true },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: () => running ? waiting() : finished(),
    'GET /api/hermes/update/receipt': envelopeOf(ID),
  });
  const api = createSystemApi(f.client);
  const res = await api.startUpdate(check); eq(res.kind, 'accepted');
  if (res.kind === 'accepted') { eq(res.actionId, ID); eq(res.alreadyRunning, true); }
  let snap = await api.refreshUpdateTracking();
  eq(snap.actionId, ID); eq(snap.phase, 'waiting');
  running = false; snap = await api.refreshUpdateTracking();
  eq(snap.actionId, ID); eq(snap.phase, 'succeeded'); eq(snap.receipt?.action_id, ID);
}
{
  // Dashboard restart briefly reports running=false / exit_code=null while the matching receipt is still running.
  let receipt: ReturnType<typeof envelopeOf> | null = envelopeOf(ID, { outcome: 'running', finished_at: null });
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: () => finished({ exit_code: null, receipt: summaryOf(ID, { outcome: 'running', finished_at: null }) }),
    'GET /api/hermes/update/receipt': () => {
      if (!receipt) throw httpError(404, 'No receipt');
      return receipt;
    },
  });
  const api = createSystemApi(f.client);
  await api.startUpdate(check);
  for (let i = 0; i < 6; i++) {
    const snap = await api.refreshUpdateTracking();
    eq(snap.phase, 'confirming'); eq(snap.active, true); eq(snap.canStart, false);
  }
  eq((await api.startUpdate(check)).kind, 'blocked');
  eq((await api.restartGateway()).kind, 'blocked');
  eq(api.getUpdateTracking().actionId, ID);
  receipt = envelopeOf(ID);
  const done = await api.refreshUpdateTracking();
  eq(done.phase, 'succeeded'); eq(done.active, false); eq(done.receipt?.post_version, 'v1.1.3');
}
{
  // A finalized result in either receipt source takes priority over a stale running receipt.
  const statusOnly = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: () => finished({ exit_code: null, receipt: summaryOf(ID, { outcome: 'running', finished_at: null }) }),
    'GET /api/hermes/update/receipt': () => { throw httpError(404, 'No receipt'); },
  });
  const sApi = createSystemApi(statusOnly.client);
  await sApi.startUpdate(check);
  for (let i = 0; i < 5; i++) eq((await sApi.refreshUpdateTracking()).phase, 'confirming');
  const apiReceiptWins = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: finished({ exit_code: null, receipt: summaryOf(ID, { outcome: 'running', finished_at: null }) }),
    'GET /api/hermes/update/receipt': envelopeOf(ID),
  });
  const rApi = createSystemApi(apiReceiptWins.client);
  await rApi.startUpdate(check);
  const settled = await rApi.refreshUpdateTracking();
  eq(settled.phase, 'succeeded'); eq(settled.receipt?.post_version, 'v1.1.3');
  const statusReceiptWins = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: finished({ exit_code: null, receipt: summaryOf(ID) }),
    'GET /api/hermes/update/receipt': envelopeOf(ID, { outcome: 'running', finished_at: null }),
  });
  const tApi = createSystemApi(statusReceiptWins.client);
  await tApi.startUpdate(check);
  const settled2 = await tApi.refreshUpdateTracking();
  eq(settled2.phase, 'succeeded'); eq(settled2.receipt?.action_id, ID);
}
{
  // Lost POST response: never adopt a running id from another device's work; monitor only, no cancel/success.
  let running = true;
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': () => { throw networkError(); },
    'GET /api/actions/hermes-update/status': () => running ? waiting({ waiting_for_idle: false, can_cancel: false }) : finished(),
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: finished(), 'GET /api/hermes/update/receipt': envelopeOf(ID),
  });
  const api = createSystemApi(f.client);
  const res = await api.startUpdate(check);
  eq(res.kind, 'uncertain'); if (res.kind === 'uncertain') eq(res.snapshot.phase, 'unknown');
  let snap = await api.refreshUpdateTracking();
  eq(snap.actionId, null); eq(snap.phase, 'unknown'); eq(snap.active, true); eq(snap.canCancel, false);
  eq(updateTrackingView(snap).tone, 'warn');
  eq((await api.cancelUpdate()).kind, 'refused');
  eq(f.calls.filter((c) => c.path === '/api/hermes/update/cancel').length, 0);
  running = true; snap = await api.refreshUpdateTracking();
  eq(snap.actionId, null); eq(snap.phase, 'unknown'); eq(snap.active, true);
  running = false; snap = await api.refreshUpdateTracking();
  eq(snap.actionId, null); eq(snap.phase, 'unconfirmed'); eq(snap.active, false);
  eq(snap.receipt, null); match(updateTrackingView(snap).title, /確認できません/);
  eq(f.calls.filter((c) => c.path === '/api/hermes/update/receipt').length, 0);
  eq(f.calls.filter((c) => c.path.includes('action_id=')).length, 0);
}
{
  // ok:true but no action_id: same unknown-id monitoring rules, never confirms success from a receipt.
  let running = true;
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 5, name: 'hermes-update' },
    'GET /api/actions/hermes-update/status': () => running ? waiting({ waiting_for_idle: false, can_cancel: false }) : finished(),
    'GET /api/hermes/update/receipt': envelopeOf(ID),
  });
  const api = createSystemApi(f.client);
  const res = await api.startUpdate(check); eq(res.kind, 'accepted');
  if (res.kind === 'accepted') eq(res.actionId, null);
  let snap = await api.refreshUpdateTracking();
  eq(snap.actionId, null); eq(snap.phase, 'unknown'); eq(snap.active, true); eq(snap.canCancel, false);
  eq((await api.cancelUpdate()).kind, 'refused');
  running = false; snap = await api.refreshUpdateTracking();
  eq(snap.actionId, null); eq(snap.phase, 'unconfirmed'); eq(snap.active, false);
  eq(f.calls.filter((c) => c.path === '/api/hermes/update/receipt').length, 0);
}
{
  const gone = fake({ 'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID } });
  const gApi = createSystemApi(gone.client);
  await gApi.startUpdate(check);
  const snap = await gApi.refreshUpdateTracking();
  eq(snap.phase, 'unconfirmed'); eq(snap.active, false); eq(snap.error?.kind, 'unsupported');
}

// ---------------------------------------------------------------- rapid taps, exclusion, cancel
{
  const gate = deferred<unknown>(); let posts = 0;
  const f = fake({ 'GET /api/status': statusOf(), 'POST /api/hermes/update': () => { posts += 1; return gate.promise; } });
  const api = createSystemApi(f.client);
  const first = api.startUpdate(check);
  eq((await api.startUpdate(check)).kind, 'blocked');
  gate.resolve({ ok: true, pid: 11, name: 'hermes-update', action_id: ID });
  eq((await first).kind, 'accepted'); eq(posts, 1); eq((await api.restartGateway()).kind, 'blocked');
  eq(f.calls.filter((c) => c.method === 'POST').length, 1);
}
{
  let running = true;
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: () => running ? waiting() : finished({ cancelled: true }),
    'GET /api/hermes/update/receipt': () => { throw httpError(404, 'No receipt'); },
    'POST /api/hermes/update/cancel': { ok: true, cancelled: true, pending_exit: true },
  });
  const api = createSystemApi(f.client);
  eq((await api.cancelUpdate()).kind, 'refused'); eq(f.calls.length, 0);
  await api.startUpdate(check);
  eq((await api.cancelUpdate()).kind, 'refused');
  await api.refreshUpdateTracking();
  const res = await api.cancelUpdate();
  eq(res.kind, 'accepted');
  if (res.kind === 'accepted') { eq(res.pendingExit, true); eq(res.snapshot.phase, 'cancelling'); eq(res.snapshot.canCancel, false); }
  deep(f.calls.find((c) => c.path === '/api/hermes/update/cancel')?.body, { action_id: ID });
  eq((await api.cancelUpdate()).kind, 'refused'); eq(f.calls.filter((c) => c.path === '/api/hermes/update/cancel').length, 1);
  running = false;
  const snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'cancelled'); eq(updateTrackingView(snap).title, '更新はキャンセルされました');
}
{
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: waiting({ can_cancel: false }),
  });
  const api = createSystemApi(f.client);
  await api.startUpdate(check); await api.refreshUpdateTracking();
  eq(api.getUpdateTracking().canCancel, false); eq((await api.cancelUpdate()).kind, 'refused');
  eq(f.calls.filter((c) => c.path === '/api/hermes/update/cancel').length, 0);
  const conflict = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: waiting(),
    'POST /api/hermes/update/cancel': () => { throw httpError(409, 'already begun modifying files'); },
  });
  const cApi = createSystemApi(conflict.client);
  await cApi.startUpdate(check); await cApi.refreshUpdateTracking();
  const refused = await cApi.cancelUpdate();
  eq(refused.kind, 'refused');
  if (refused.kind === 'refused') match(refused.message, /already begun modifying files/);
  eq(cApi.getUpdateTracking().phase, 'waiting');
}
{
  let fail = true;
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    'POST /api/hermes/update/cancel': () => { if (fail) throw Object.assign(Error('Aborted'), { name: 'AbortError' }); return { ok: true, cancelled: true, pending_exit: false }; },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: waiting(),
    'GET /api/hermes/update/receipt': () => { throw httpError(404, 'No receipt'); },
  });
  const api = createSystemApi(f.client);
  await api.startUpdate(check); await api.refreshUpdateTracking();
  const res = await api.cancelUpdate();
  eq(res.kind, 'uncertain'); if (res.kind === 'uncertain') eq(res.snapshot.phase, 'cancelling');
  const snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'waiting'); eq(snap.canCancel, true);
  fail = false; eq((await api.cancelUpdate()).kind, 'accepted');
}

// ---------------------------------------------------------------- concurrent tracking polls (generation guard)
{
  // An older terminal response must not settle over a newer in-flight poll.
  let statusCalls = 0;
  const slow = deferred<unknown>(), fast = deferred<unknown>();
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: () => (++statusCalls === 1 ? slow.promise : fast.promise),
    'GET /api/hermes/update/receipt': envelopeOf(ID),
  });
  const api = createSystemApi(f.client);
  await api.startUpdate(check);
  const stalePoll = api.refreshUpdateTracking();
  const latestPoll = api.refreshUpdateTracking();
  fast.resolve(waiting());
  let snap = await latestPoll;
  eq(snap.phase, 'waiting'); eq(snap.actionId, ID);
  slow.resolve(finished());
  snap = await stalePoll;
  eq(snap.phase, 'waiting'); eq(api.getUpdateTracking().phase, 'waiting');
  eq(api.getUpdateTracking().receipt, null);
}
{
  // A delayed older running response must not overwrite the latest finalized result.
  let statusCalls = 0;
  const slow = deferred<unknown>(), fast = deferred<unknown>();
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: () => (++statusCalls === 1 ? slow.promise : fast.promise),
    'GET /api/hermes/update/receipt': envelopeOf(ID),
  });
  const api = createSystemApi(f.client);
  await api.startUpdate(check);
  const stalePoll = api.refreshUpdateTracking();
  const latestPoll = api.refreshUpdateTracking();
  fast.resolve(finished());
  let snap = await latestPoll;
  eq(snap.phase, 'succeeded'); eq(snap.receipt?.post_version, 'v1.1.3');
  slow.resolve(waiting());
  snap = await stalePoll;
  eq(snap.phase, 'succeeded'); eq(api.getUpdateTracking().phase, 'succeeded');
  eq(api.getUpdateTracking().receipt?.post_version, 'v1.1.3');
}
{
  // Entering cancel invalidates an in-flight poll so its late success cannot overwrite cancelling.
  let mode: 'waiting' | 'slow' = 'waiting';
  const slow = deferred<unknown>();
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID },
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: () => mode === 'waiting' ? waiting() : slow.promise,
    'GET /api/hermes/update/receipt': envelopeOf(ID),
    'POST /api/hermes/update/cancel': { ok: true, cancelled: true, pending_exit: true },
  });
  const api = createSystemApi(f.client);
  await api.startUpdate(check);
  await api.refreshUpdateTracking();
  eq(api.getUpdateTracking().canCancel, true);
  mode = 'slow';
  const stalePoll = api.refreshUpdateTracking();
  await Promise.resolve();
  const cancelled = await api.cancelUpdate();
  eq(cancelled.kind, 'accepted'); eq(api.getUpdateTracking().phase, 'cancelling');
  slow.resolve(finished());
  const snap = await stalePoll;
  eq(snap.phase, 'cancelling'); eq(api.getUpdateTracking().phase, 'cancelling');
  eq(api.getUpdateTracking().receipt, null);
  eq(f.calls.filter((c) => c.path === '/api/hermes/update/receipt').length, 0);
}

// ---------------------------------------------------------------- account separation + in-flight switch
{
  const f = fake({ 'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID } });
  const apiA = createSystemApi(f.client);
  await apiA.startUpdate(check);
  const calls = f.calls.length;
  await switchAccount('account-b', cleanup);
  eq(apiA.getUpdateTracking().actionId, null);
  await rejectsWithKind(apiA.refreshUpdateTracking(), 'stale');
  await rejectsWithKind(apiA.cancelUpdate(), 'stale');
  await rejectsWithKind(apiA.restartGateway(), 'stale');
  eq(f.calls.length, calls);
  const apiB = createSystemApi(f.client);
  eq(apiB.getUpdateTracking().phase, 'idle'); eq(apiB.getUpdateTracking().canStart, true);
}
{
  const gate = deferred<unknown>();
  const f = fake({ 'GET /api/status': () => gate.promise, 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID } });
  const api = createSystemApi(f.client);
  const pending = api.startUpdate(check);
  await Promise.resolve();
  await switchAccount('account-c', cleanup);
  gate.resolve(statusOf());
  await rejectsWithKind(pending, 'stale');
  eq(f.calls.filter((c) => c.method === 'POST').length, 0);
}

// ---------------------------------------------------------------- gateway restart
{
  let fail = false, action: Record<string, unknown> = gwAction(), system = statusOf({ gateway_updated_at: BASE });
  const f = fake({
    'GET /api/status': () => { if (fail) throw networkError(); return system; },
    'POST /api/gateway/restart': { ok: true, pid: 77, name: 'gateway-restart' },
    'GET /api/actions/gateway-restart/status': () => { if (fail) throw networkError(); return action; },
  });
  const api = createSystemApi(f.client);
  const started = await api.restartGateway();
  eq(started.kind, 'accepted');
  if (started.kind === 'accepted') { eq(started.pid, 77); eq(started.snapshot.phase, 'running'); eq(started.snapshot.pid, 77); }
  eq(api.getGatewayTracking().pid, 77);
  deep(f.calls.slice(0, 2).map((c) => `${c.method} ${c.path}`), ['GET /api/status', 'POST /api/gateway/restart']);
  eq((await api.restartGateway()).kind, 'blocked'); eq((await createSystemApi(f.client).restartGateway()).kind, 'blocked');
  eq((await api.startUpdate(check)).kind, 'blocked'); eq(f.calls.filter((c) => c.method === 'POST').length, 1);
  fail = true; let snap = await api.refreshGatewayTracking();
  eq(snap.phase, 'disconnected'); eq(snap.active, true);
  fail = false; action = gwAction({ running: false, exit_code: 0 });
  system = statusOf({ gateway_updated_at: '2026-01-01T00:00:05Z', gateway_state: 'starting' });
  snap = await api.refreshGatewayTracking();
  eq(snap.phase, 'recovering', 'starting is not recovery');
  system = statusOf({ gateway_updated_at: '2026-01-01T00:00:05Z', gateway_heartbeat_stale_s: 12 });
  eq((await api.refreshGatewayTracking()).phase, 'recovering');
  system = statusOf({ gateway_updated_at: '2026-01-01T00:00:05Z' });
  snap = await api.refreshGatewayTracking();
  eq(snap.phase, 'succeeded'); eq(snap.recovered, true); eq(snap.active, false);
  eq((await api.restartGateway()).kind, 'accepted');
}
{
  const failed = fake({
    'GET /api/status': statusOf(), 'POST /api/gateway/restart': { ok: true, pid: 9, name: 'gateway-restart' },
    'GET /api/actions/gateway-restart/status': gwAction({ running: false, exit_code: 1, pid: 9 }),
  });
  const fApi = createSystemApi(failed.client);
  await fApi.restartGateway();
  const snap = await fApi.refreshGatewayTracking();
  eq(snap.phase, 'failed'); match(gatewayTrackingView(snap).title, /失敗/);
  const gone = fake({ 'GET /api/status': statusOf(), 'POST /api/gateway/restart': { ok: true, pid: 9, name: 'gateway-restart' } });
  const gApi = createSystemApi(gone.client);
  await gApi.restartGateway();
  const gSnap = await gApi.refreshGatewayTracking();
  eq(gSnap.phase, 'unconfirmed'); eq(gSnap.active, false); eq(gSnap.error?.kind, 'unsupported');
}
{
  // A different pid (old success/failure) is never this attempt's result.
  for (const exitCode of [0, 1]) {
    const other = fake({
      'GET /api/status': recovered(), 'POST /api/gateway/restart': { ok: true, pid: 77, name: 'gateway-restart' },
      'GET /api/actions/gateway-restart/status': gwAction({ running: false, exit_code: exitCode, pid: 99 }),
    });
    const api = createSystemApi(other.client);
    eq((await api.restartGateway()).kind, 'accepted');
    const snap = await api.refreshGatewayTracking();
    eq(snap.phase, 'recovering'); eq(snap.active, true);
    assert.notEqual(snap.phase, 'succeeded'); assert.notEqual(snap.phase, 'failed');
  }
  // Older servers missing the action pid: never certify success/failure, show unconfirmed.
  for (const exitCode of [0, 1]) {
    const missing = fake({
      'GET /api/status': recovered(), 'POST /api/gateway/restart': { ok: true, pid: 77, name: 'gateway-restart' },
      'GET /api/actions/gateway-restart/status': gwAction({ running: false, exit_code: exitCode, pid: undefined }),
    });
    const api = createSystemApi(missing.client);
    await api.restartGateway();
    const snap = await api.refreshGatewayTracking();
    eq(snap.phase, 'unconfirmed'); eq(snap.active, false);
    match(snap.error?.message ?? '', /PID/);
  }
  // Lost POST response: an old completed action is not adopted even after /api/status recovers.
  const lost = fake({
    'GET /api/status': recovered(), 'POST /api/gateway/restart': () => { throw networkError(); },
    'GET /api/actions/gateway-restart/status': gwAction({ running: false, exit_code: 0, pid: 77 }),
  });
  const lostApi = createSystemApi(lost.client);
  const lostRes = await lostApi.restartGateway();
  eq(lostRes.kind, 'uncertain'); eq(lostApi.getGatewayTracking().phase, 'disconnected');
  const lostSnap = await lostApi.refreshGatewayTracking();
  eq(lostSnap.phase, 'unconfirmed'); eq(lostSnap.active, false); eq(lostSnap.pid, null);
  assert.notEqual(lostSnap.phase, 'succeeded');
  match(lostSnap.error?.message ?? '', /PID/);
}
{
  // Recovery deadline: stopped / missing timestamp stays recovering only until 60s, then unconfirmed with reason.
  const realNow = Date.now;
  let now = 1_700_000_000_000;
  Date.now = () => now;
  try {
    for (const [systemOver, reason] of [
      [{ gateway_running: false, gateway_state: 'stopped' }, /停止/],
      [{ gateway_updated_at: undefined }, /状態更新時刻/],
      [{ gateway_updated_at: BASE }, /更新されていません/],
    ] as const) {
      now = 1_700_000_000_000;
      const f = fake({
        'GET /api/status': statusOf({ gateway_updated_at: '2026-01-01T00:00:05Z', ...systemOver }),
        'POST /api/gateway/restart': { ok: true, pid: 77, name: 'gateway-restart' },
        'GET /api/actions/gateway-restart/status': gwAction({ running: false, exit_code: 0, pid: 77 }),
      });
      const api = createSystemApi(f.client);
      eq((await api.restartGateway()).kind, 'accepted');
      let snap = await api.refreshGatewayTracking();
      eq(snap.phase, 'recovering'); eq(snap.active, true);
      now += GATEWAY_RECOVERY_TIMEOUT_MS - 1_000;
      snap = await api.refreshGatewayTracking();
      eq(snap.phase, 'recovering');
      now += 2_000;
      snap = await api.refreshGatewayTracking();
      eq(snap.phase, 'unconfirmed'); eq(snap.active, false);
      match(snap.error?.message ?? '', /60 秒/);
      match(snap.error?.message ?? '', reason);
      match(gatewayTrackingView(snap).title, /確認できません/);
      const posts = f.calls.filter((c) => c.method === 'POST').length;
      snap = await api.recheckGatewayTracking();
      eq(snap.phase, 'unconfirmed'); eq(f.calls.filter((c) => c.method === 'POST').length, posts);
    }
    // After the deadline a manual recheck succeeds once /api/status recovers, without another POST.
    now = 1_700_000_000_000;
    let system = statusOf({ gateway_updated_at: BASE });
    const f = fake({
      'GET /api/status': () => system, 'POST /api/gateway/restart': { ok: true, pid: 77, name: 'gateway-restart' },
      'GET /api/actions/gateway-restart/status': gwAction({ running: false, exit_code: 0, pid: 77 }),
    });
    const api = createSystemApi(f.client);
    await api.restartGateway();
    eq((await api.refreshGatewayTracking()).phase, 'recovering');
    now += GATEWAY_RECOVERY_TIMEOUT_MS + 1_000;
    eq((await api.refreshGatewayTracking()).phase, 'unconfirmed');
    const posts = f.calls.filter((c) => c.method === 'POST').length;
    system = statusOf({ gateway_updated_at: '2026-01-01T00:00:05Z' });
    const pendingCheck = api.recheckGatewayTracking();
    const reopened = createSystemApi(f.client);
    eq(reopened.getGatewayTracking().active, true);
    eq((await reopened.startUpdate(check)).kind, 'blocked');
    const rechecked = await pendingCheck;
    eq(rechecked.phase, 'succeeded'); eq(rechecked.active, false);
    eq(f.calls.filter((c) => c.method === 'POST').length, posts);

    // Running actions are not timed out; temporary disconnects stay disconnected until a later check.
    now = 1_700_000_000_000;
    let action: Record<string, unknown> = gwAction({ running: true, pid: 77 });
    let fail = false;
    system = statusOf({ gateway_updated_at: BASE });
    const slow = fake({
      'GET /api/status': () => { if (fail) throw networkError(); return system; },
      'POST /api/gateway/restart': { ok: true, pid: 77, name: 'gateway-restart' },
      'GET /api/actions/gateway-restart/status': () => { if (fail) throw networkError(); return action; },
    });
    const slowApi = createSystemApi(slow.client);
    await slowApi.restartGateway();
    eq((await slowApi.refreshGatewayTracking()).phase, 'running');
    now += GATEWAY_RECOVERY_TIMEOUT_MS * 2;
    let snap = await slowApi.refreshGatewayTracking();
    eq(snap.phase, 'running'); eq(snap.active, true);
    fail = true;
    snap = await slowApi.refreshGatewayTracking();
    eq(snap.phase, 'disconnected'); eq(snap.active, true);
    fail = false;
    action = gwAction({ running: false, exit_code: 0, pid: 77 });
    system = statusOf({ gateway_updated_at: '2026-01-01T00:00:05Z' });
    snap = await slowApi.refreshGatewayTracking();
    eq(snap.phase, 'succeeded'); eq(snap.active, false);

    // Another process starting must not reset the first restart's recovery deadline.
    await slowApi.restartGateway();
    eq((await slowApi.refreshGatewayTracking()).phase, 'recovering');
    now += GATEWAY_RECOVERY_TIMEOUT_MS;
    action = gwAction({ running: true, pid: 99 });
    eq((await slowApi.refreshGatewayTracking()).phase, 'unconfirmed');
  } finally {
    Date.now = realNow;
  }
}
{
  // Delayed older gateway poll must not overwrite the latest result.
  let statusCalls = 0;
  const slow = deferred<unknown>(), fast = deferred<unknown>();
  let system = statusOf({ gateway_updated_at: BASE });
  const f = fake({
    'GET /api/status': () => system, 'POST /api/gateway/restart': { ok: true, pid: 77, name: 'gateway-restart' },
    'GET /api/actions/gateway-restart/status': () => (++statusCalls === 1 ? slow.promise : fast.promise),
  });
  const api = createSystemApi(f.client);
  await api.restartGateway();
  system = recovered();
  const stalePoll = api.refreshGatewayTracking();
  const latestPoll = api.refreshGatewayTracking();
  fast.resolve(gwAction({ running: false, exit_code: 0, pid: 77 }));
  let snap = await latestPoll;
  eq(snap.phase, 'succeeded');
  slow.resolve(gwAction({ running: true, pid: 77 }));
  snap = await stalePoll;
  eq(snap.phase, 'succeeded'); eq(api.getGatewayTracking().phase, 'succeeded');
}
{
  const f = fake({});
  const api = createSystemApi(f.client);
  await rejectsWithKind(api.restartGateway('current'), 'request');
  await rejectsWithKind(api.restartGateway('   '), 'request');
  eq(f.calls.length, 0);
  for (const [profile, path] of [
    ['research-bot', '/api/gateway/restart?profile=research-bot'], ['月 基地', `/api/gateway/restart?profile=${encodeURIComponent('月 基地')}`],
  ] as const) {
    const g = fake({ 'GET /api/status': statusOf(), [`POST ${path}`]: { ok: true, pid: 2, name: 'gateway-restart' } });
    eq((await createSystemApi(g.client).restartGateway(profile)).kind, 'accepted'); eq(g.calls[1]?.path, path);
  }
  for (const raw of [
    statusOf({ version: 'nanohermes-v1' }),
    statusOf({ backend: 'nanohermes' }),
    statusOf({ gateway_running: undefined, can_update_hermes: undefined, overall: undefined, components: undefined }),
  ]) {
    const g = fake({ 'GET /api/status': raw, 'POST /api/gateway/restart': { ok: true, pid: 1, name: 'gateway-restart' } });
    await rejectsWithKind(createSystemApi(g.client).restartGateway(), 'unsupported');
    eq(g.calls.filter((c) => c.method === 'POST').length, 0);
  }
  const denied = fake({ 'GET /api/status': statusOf(), 'POST /api/gateway/restart': () => { throw httpError(403); } });
  await rejectsWithKind(createSystemApi(denied.client).restartGateway(), 'auth');
  const offline = fake({ 'GET /api/status': statusOf(), 'POST /api/gateway/restart': () => { throw networkError(); } });
  const oApi = createSystemApi(offline.client);
  eq((await oApi.restartGateway()).kind, 'uncertain'); eq(oApi.getGatewayTracking().phase, 'disconnected');
  const boom = fake({ 'GET /api/status': statusOf(), 'POST /api/gateway/restart': () => { throw httpError(500, 'boom'); } });
  const bApi = createSystemApi(boom.client);
  await rejectsWithKind(bApi.restartGateway(), 'request'); eq(bApi.getGatewayTracking().phase, 'idle');
}

// ---------------------------------------------------------------- DemoBackend end-to-end
const demoStorage = { load: async () => null, save: async () => {}, clear: async () => {} };
async function demoApi(scenario?: DemoSystemScenario) {
  const backend = new DemoBackend();
  if (scenario) backend.setDemoSystemScenario(scenario);
  const client = new HermesClient({ storage: demoStorage });
  const beforeDemo = createSystemApi(client);
  await client.startDemo(backend);
  return { backend, client, api: createSystemApi(client), beforeDemo };
}
{
  const { backend, client, api, beforeDemo } = await demoApi();
  const status = await api.fetchStatus();
  eq(status.version, 'v1.1.2'); eq(status.gateway_state, 'running'); eq(status.gateway_shared_with?.length, 3);
  eq(serverSystemSupport(status).writable, true); eq((await api.fetchStats()).memory?.percent, 37.5);
  deep(await api.fetchActiveProfiles(), { active: 'default', current: 'default' });
  const active = await api.fetchActiveWork();
  eq(active.count, 1); eq(active.active_work?.[0]?.title, '月面図書館の案内');
  const check = await api.fetchUpdateCheck();
  eq(updateCheckState(check), 'available'); eq(canApplyUpdate(status, check), true);
  match(updateConfirmation(check, status, active).body, /共有プロファイル/);
  eq(beforeDemo.getUpdateTracking().phase, 'idle');
  await rejectsWithKind(beforeDemo.startUpdate(check), 'stale');
  eq((await api.startUpdate(check)).kind, 'accepted'); eq((await api.startUpdate(check)).kind, 'blocked');
  backend.advanceDemoSystem(1_000);
  let snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'waiting'); eq(snap.canCancel, true);
  const cancel = await api.cancelUpdate();
  eq(cancel.kind, 'accepted'); if (cancel.kind === 'accepted') eq(cancel.pendingExit, false);
  snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'cancelled'); eq(snap.receipt?.outcome, 'interrupted'); eq((await api.fetchStatus()).version, 'v1.1.2');
  eq((await api.startUpdate(await api.fetchUpdateCheck())).kind, 'accepted');
  backend.advanceDemoSystem(1_000); eq((await api.refreshUpdateTracking()).phase, 'waiting');
  backend.advanceDemoSystem(7_500);
  snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'running'); eq(snap.canCancel, false);
  backend.advanceDemoSystem(3_000);
  snap = await api.refreshUpdateTracking();
  eq(snap.phase, 'succeeded'); eq(snap.receipt?.action_id, snap.actionId); eq((await api.fetchStatus()).version, 'v1.1.3');
  eq(updateCheckState(await api.fetchUpdateCheck()), 'up-to-date');
  const before = await api.fetchStatus();
  match(gatewayRestartConfirmation(before, active).body, /--interrupt/);
  const restart = await api.restartGateway();
  eq(restart.kind, 'accepted');
  if (restart.kind === 'accepted') { eq(restart.pid, 6101); eq(restart.snapshot.baselineUpdatedAt, before.gateway_updated_at); }
  eq((await api.restartGateway()).kind, 'blocked');
  backend.advanceDemoSystem(1_000);
  let gwSnap = await api.refreshGatewayTracking();
  eq(gwSnap.phase, 'recovering'); eq(gwSnap.status?.exit_code, 0); eq(gwSnap.recovered, false);
  backend.advanceDemoSystem(2_000);
  gwSnap = await api.refreshGatewayTracking();
  eq(gwSnap.phase, 'succeeded'); eq(gwSnap.recovered, true);
  assert.notEqual(gwSnap.systemStatus?.gateway_updated_at, before.gateway_updated_at);
  client.stopDemo();
}
{
  const managed = await demoApi('managed');
  const external = await managed.api.fetchUpdateCheck();
  eq(updateCheckState(external), 'not-applicable');
  eq(canApplyUpdate(await managed.api.fetchStatus(), external), false);
  match(external.update_command ?? '', /docker/);
  managed.client.stopDemo();
  const refused = await demoApi('refused');
  const result = await refused.api.startUpdate(await refused.api.fetchUpdateCheck());
  eq(result.kind, 'refused');
  if (result.kind === 'refused') { eq(result.source, 'server'); eq(result.snapshot.refusal?.error, 'update_not_in_place'); }
  refused.client.stopDemo();
  const failed = await demoApi('failed');
  eq((await failed.api.startUpdate(await failed.api.fetchUpdateCheck())).kind, 'accepted');
  failed.backend.advanceDemoSystem(12_000);
  let snap = await failed.api.refreshUpdateTracking();
  eq(snap.phase, 'failed'); eq(snap.status?.exit_code, 1); eq((await failed.api.fetchStatus()).version, 'v1.1.2');
  failed.client.stopDemo();
  const rollback = await demoApi('rollback');
  const rbCheck = await rollback.api.fetchUpdateCheck();
  eq(updateCheckState(rbCheck), 'rollback'); eq((await rollback.api.startUpdate(rbCheck)).kind, 'accepted');
  rollback.backend.advanceDemoSystem(12_000);
  snap = await rollback.api.refreshUpdateTracking();
  eq(snap.phase, 'succeeded'); eq(snap.receipt?.post_version, 'v1.1.1'); eq((await rollback.api.fetchStatus()).version, 'v1.1.1');
  rollback.client.stopDemo();
}

// ---------------------------------------------------------------- UI wiring: navigation + auth guard + source contracts
{
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const types = read('../src/navigation/types.ts');
  const navigator = read('../src/navigation/AppNavigator.tsx');
  const server = read('../src/features/settings/ServerScreen.tsx');
  const systemScreen = read('../src/features/settings/ServerSystemScreen.tsx');
  const hub = read('../src/features/hub/HubHomeScreen.tsx');
  match(hub, /label="システム管理".*navigate\('ServerSystem'\)/);
  match(types, /ServerSystem: undefined/);
  match(navigator, /import \{ ServerSystemScreen \} from '\.\.\/features\/settings\/ServerSystemScreen'/);
  match(navigator, /<Stack\.Screen name="ServerSystem" component=\{ServerSystemScreen\} \/>/);
  const authGroup = navigator.slice(navigator.indexOf('<Stack.Group navigationKey={`auth-${authEpoch.current}`}>'), navigator.indexOf(") : entry === 'ready' ?"));
  match(authGroup, /name="Server"/);
  assert.doesNotMatch(authGroup, /name="ServerSystem"/, 'ServerSystem must not be registered on the auth-expired stack');
  const appGroup = navigator.slice(navigator.indexOf('<Stack.Group navigationKey={`app-${currentAccount().epoch}`}>'));
  match(appGroup, /name="ServerSystem"/);
  match(server, /snap\.state !== 'auth_expired' && snap\.state !== 'signed_out'/);
  match(server, /navigation\.navigate\('ServerSystem'\)/);
  match(server, /accessibilityLabel="システム管理"/);
  // Gateway timeout result offers a recheck that never re-POSTs the restart.
  match(systemScreen, /Gateway の状態を再確認/);
  match(systemScreen, /recheckGatewayTracking/);
}

// ---------------------------------------------------------------- ServerSystemScreen behaviour (real DemoBackend, mocked UI shell)
{
  const { THEMES: UI_THEMES } = await import('../src/theme/tokens');
  const react = await import('react');
  const uiSlots: any[] = [];
  let uiCursor = 0;
  let uiFocused = true;
  let uiNext: any = null;
  let uiAuth: any = null;
  let uiClient: any = null;
  const uiAppListeners = new Set<(state: string) => void>();
  const uiAppState: { currentState: string | null } = { currentState: 'active' };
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
  mock.module('react-native', () => ({
    View: 'View', Text: 'Text', ScrollView: 'ScrollView',
    AppState: {
      get currentState() { return uiAppState.currentState; },
      addEventListener: (_type: string, fn: (state: string) => void) => {
        uiAppListeners.add(fn);
        return { remove: () => { uiAppListeners.delete(fn); } };
      },
    },
  }));
  mock.module('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
  }));
  mock.module('@react-navigation/native', () => ({ useIsFocused: () => uiFocused }));
  mock.module('../src/theme', () => ({
    useTheme: () => ({ theme: UI_THEMES.light }), fontStyle: () => ({}), TABULAR_NUMS: {},
  }));
  mock.module('../src/components', () => ({
    AppIcon: 'AppIcon', AppSwitch: 'AppSwitch', ConfirmDialog: 'ConfirmDialog', HeaderBack: 'HeaderBack',
    ScreenHeader: 'ScreenHeader', Spinner: 'Spinner', StatusDot: 'StatusDot', Tap: 'Tap',
    useHeaderPad: () => 60,
  }));
  mock.module('../src/features/connectors/parts', () => ({
    Loading: 'Loading', MainButton: 'MainButton', Note: 'Note', Notice: 'Notice', PageHead: 'PageHead', PageSlab: 'PageSlab',
  }));
  mock.module('../src/features/connection', () => ({ authMethod: () => 'パスワード' }));
  mock.module('../src/hermes/client-context', () => ({
    useHermesClient: () => uiClient,
    useAuthState: () => uiAuth,
  }));
  const { ServerSystemScreen } = await import('../src/features/settings/ServerSystemScreen');

  function expand(node: any, depth = 0): any {
    if (depth > 40 || node == null || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((x) => expand(x, depth + 1));
    if (!('type' in node)) return node;
    const { type, props } = node;
    if (typeof type === 'function') return expand(type(props), depth + 1);
    const next: Record<string, any> = {};
    for (const [key, value] of Object.entries(props ?? {})) {
      next[key] = value && typeof value === 'object' ? expand(value, depth + 1) : value;
    }
    return { ...node, props: next };
  }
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
  function textOf(node: any, out: string[] = []): string[] {
    if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
    if (Array.isArray(node)) { for (const item of node) textOf(item, out); return out; }
    if (!node || typeof node !== 'object' || !('props' in node)) return out;
    const p = node.props ?? {};
    textOf(p.children, out);
    for (const key of ['title', 'label', 'text', 'body', 'confirmLabel', 'action']) {
      if (typeof p[key] === 'string') out.push(p[key]);
    }
    return out;
  }
  const renderRaw = () => {
    uiCursor = 0;
    return ServerSystemScreen({ navigation: { goBack: () => {} } } as any);
  };
  const micro = async (n = 8) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  const settle = async (rounds = 5) => {
    let raw: any = null;
    for (let i = 0; i < rounds; i++) {
      await micro(8);
      raw = renderRaw();
    }
    await micro(8);
    return expand(raw);
  };
  const byType = (tree: any, type: string) => elementsOf(tree).filter((e) => e.type === type);
  const button = (tree: any, label: string) => byType(tree, 'MainButton').find((e) => e.props.label === label);
  const dialogOf = (tree: any) => byType(tree, 'ConfirmDialog').find((e) => e.props.visible === true);
  const notices = (tree: any) => byType(tree, 'Notice').map((e) => ({ tone: e.props.tone, text: e.props.text }));
  const cleanupUi = () => {
    for (const slot of uiSlots) if (typeof slot?.cleanup === 'function') slot.cleanup();
    uiSlots.length = 0;
    uiCursor = 0;
  };
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  (globalThis as any).setTimeout = (fn: any, ms?: number) => {
    const timer = { fn, ms: ms ?? 0, cleared: false };
    timers.push(timer);
    return timer;
  };
  (globalThis as any).clearTimeout = (handle: any) => { if (handle && typeof handle === 'object') handle.cleared = true; };

  const { backend, client: demoClient } = await demoApi();
  try {
    const calls: { method: string; path: string; body?: string }[] = [];
    let reconnects = 0;
    uiClient = {
      getSnapshot: () => demoClient.getSnapshot(),
      requestJson: async (path: string, init?: RequestInit) => {
        calls.push({ method: (init?.method ?? 'GET').toUpperCase(), path, body: typeof init?.body === 'string' ? init.body : undefined });
        return demoClient.requestJson(path, init);
      },
      reconnect: async () => { reconnects += 1; },
    };
    uiAuth = { ...demoClient.getSnapshot() };
    uiFocused = true;
    uiAppState.currentState = 'active';
    cleanupUi();

    // Initial load: overview, Host + stats, Gateway, Runtime, Maintenance and forced update check.
    let tree = await settle(6);
    let text = textOf(tree);
    assert.ok(text.includes('システム管理'));
    assert.ok(text.includes('Hermes は利用可能'));
    assert.ok(text.includes('OK'));
    assert.ok(text.includes('v1.1.2'));
    assert.ok(text.includes('https://demo.hermate.invalid'));
    assert.ok(text.includes('更新あり'));
    assert.ok(text.includes('Linux 6.8.0-demo / x86_64'));
    assert.ok(text.some((s) => s.includes('6 コア') && s.includes('12.5%')), 'CPU stats shown');
    assert.ok(text.includes('37.5%（12.0 GB / 32.0 GB）'), 'memory stats shown');
    assert.ok(text.includes('35.2%（90.0 GB / 256.0 GB）'), 'disk stats shown');
    assert.ok(text.some((s) => s.startsWith('3日 ')), 'uptime shown');
    assert.ok(text.includes('実行中'));
    assert.ok(text.includes('multiplex'));
    assert.ok(text.some((s) => s.includes('default、research-bot、daily-helper')), 'shared profiles shown');
    assert.ok(text.includes('CLI の既定'));
    assert.ok(text.includes('Dashboard の現在'));
    assert.ok(text.includes('デモモード'));
    assert.ok(text.some((s) => s.includes('v1.1.2 → v1.1.3')), 'update summary');
    assert.ok(text.some((s) => s.includes('取り込まれる変更: 2 件')));
    assert.ok(calls.some((c) => c.method === 'GET' && c.path === '/api/status'));
    assert.ok(calls.some((c) => c.method === 'GET' && c.path === '/api/system/stats'));
    assert.ok(calls.some((c) => c.method === 'GET' && c.path === '/api/profiles/active'));
    assert.ok(calls.some((c) => c.method === 'GET' && c.path === '/api/hermes/update/check?force=true'));
    assert.ok(byType(tree, 'PageHead').length > 0 && byType(tree, 'PageSlab').length > 0);
    assert.ok(button(tree, '再起動後に接続を確認'));
    assert.ok(button(tree, 'Gateway を再起動'));
    assert.ok(button(tree, '更新を確認'));
    const updateButton = button(tree, 'Hermes を更新');
    assert.ok(updateButton); eq(updateButton.props.disabled, false); eq(updateButton.props.tone, 'primary');
    assert.equal(dialogOf(tree), undefined);

    // Dashboard check: connected → no reconnect, only GET /api/status, exact success wording.
    calls.length = 0; reconnects = 0;
    await button(tree, '再起動後に接続を確認')!.props.onPress();
    tree = await settle(5);
    text = textOf(tree);
    assert.ok(text.includes('接続を確認しました'));
    eq(reconnects, 0);
    deep(calls.map((c) => `${c.method} ${c.path}`), ['GET /api/status']);

    // Offline: reconnect once before status (still no extended endpoints).
    uiAuth = { ...uiAuth, state: 'offline' };
    calls.length = 0; reconnects = 0;
    tree = await settle(2);
    await button(tree, '再起動後に接続を確認')!.props.onPress();
    tree = await settle(5);
    eq(reconnects, 1);
    deep(calls.map((c) => `${c.method} ${c.path}`), ['GET /api/status']);
    uiAuth = { ...uiAuth, state: 'connected' };
    tree = await settle(2);

    // Gateway: fresh status + active work before the dialog; no profile argument; double-confirm only once.
    calls.length = 0;
    await button(tree, 'Gateway を再起動')!.props.onPress();
    tree = await settle(5);
    let dialog = dialogOf(tree);
    assert.ok(dialog, 'gateway confirmation dialog shown');
    eq(dialog.props.title, 'Gateway を再起動しますか？');
    match(dialog.props.body, /実行中のセッション: 1 件 \/ アクティブなエージェント: 1 件/);
    match(dialog.props.body, /実行中の作業: 1 件/);
    match(dialog.props.body, /共有プロファイル: default、research-bot、daily-helper/);
    match(dialog.props.body, /--interrupt/);
    assert.ok(calls.some((c) => c.method === 'GET' && c.path === '/api/status'));
    assert.ok(calls.some((c) => c.method === 'GET' && c.path === '/api/hermes/update/active-work'));
    eq(calls.filter((c) => c.method === 'POST').length, 0);
    calls.length = 0;
    await dialog.props.onConfirm();
    await dialog.props.onConfirm(); // second tap while starting must not send another POST
    tree = await settle(6);
    const restartCalls = calls.filter((c) => c.method === 'POST' && c.path.startsWith('/api/gateway/restart'));
    eq(restartCalls.length, 1);
    eq(restartCalls[0].path, '/api/gateway/restart');
    eq(restartCalls[0].body, undefined);
    text = textOf(tree);
    assert.ok(text.includes('Gateway を再起動しています…'));
    assert.ok(text.includes('Gateway を再起動'), 'button label still present');

    // Focus-out stops polling; re-entry refreshes immediately and shows recovery.
    uiFocused = false;
    tree = await settle(2);
    assert.ok(timers.every((t) => t.cleared), 'poll timer cleared when blurred');
    calls.length = 0;
    backend.advanceDemoSystem(1_000);
    tree = await settle(2);
    eq(calls.length, 0, 'no tracking poll while blurred');
    uiFocused = true;
    tree = await settle(6);
    assert.ok(calls.some((c) => c.path === '/api/actions/gateway-restart/status'));
    text = textOf(tree);
    assert.ok(text.includes('Gateway の復帰を確認しています'));
    backend.advanceDemoSystem(2_000);
    uiFocused = false; tree = await settle(2); uiFocused = true; tree = await settle(6);
    text = textOf(tree);
    assert.ok(text.includes('Gateway が復帰しました'));

    // Update: fresh status + active work, rollback warning in dialog body, single POST {}, immediate progress + cancel.
    calls.length = 0;
    tree = await settle(2);
    const updateBtn = button(tree, 'Hermes を更新');
    assert.ok(updateBtn && updateBtn.props.disabled === false && updateBtn.props.tone === 'primary');
    await updateBtn.props.onPress();
    tree = await settle(5);
    dialog = dialogOf(tree);
    assert.ok(dialog, 'update confirmation dialog shown');
    eq(dialog.props.title, 'Hermes を更新しますか？');
    match(dialog.props.body, /現在のバージョン: v1\.1\.2 \/ 更新後: v1\.1\.3/);
    match(dialog.props.body, /実行中の作業: 1 件/);
    match(dialog.props.body, /共有プロファイル: default、research-bot、daily-helper/);
    match(dialog.props.body, /強制オプションは使いません/);
    match(dialog.props.body, /receipt/);
    assert.ok(calls.some((c) => c.method === 'GET' && c.path === '/api/status'));
    assert.ok(calls.some((c) => c.method === 'GET' && c.path === '/api/hermes/update/active-work'));
    eq(calls.filter((c) => c.method === 'POST').length, 0);
    calls.length = 0;
    await dialog.props.onConfirm();
    await dialog.props.onConfirm();
    tree = await settle(6);
    const updatePosts = calls.filter((c) => c.method === 'POST' && c.path === '/api/hermes/update');
    eq(updatePosts.length, 1);
    eq(updatePosts[0].body, '{}');
    text = textOf(tree);
    assert.ok(text.includes('実行中の作業の完了を待っています'));
    assert.ok(button(tree, '更新をキャンセル'), 'cancel is available during the demo wait window');

    // Background stops polling; foreground resumes immediately.
    uiAppState.currentState = 'background';
    for (const fn of uiAppListeners) fn('background');
    tree = await settle(2);
    calls.length = 0;
    backend.advanceDemoSystem(800);
    tree = await settle(2);
    eq(calls.length, 0, 'no tracking poll in the background');
    uiAppState.currentState = 'active';
    for (const fn of uiAppListeners) fn('active');
    tree = await settle(6);
    assert.ok(calls.some((c) => c.method === 'GET' && c.path.startsWith('/api/actions/hermes-update/status')));
    text = textOf(tree);
    assert.ok(text.includes('実行中の作業の完了を待っています'));

    // Cancel while allowed: POST action_id, then cancelled view and no cancel button.
    calls.length = 0;
    const cancelBtn = button(tree, '更新をキャンセル');
    assert.ok(cancelBtn);
    await cancelBtn.props.onPress();
    tree = await settle(6);
    const cancelCall = calls.find((c) => c.method === 'POST' && c.path === '/api/hermes/update/cancel');
    assert.ok(cancelCall);
    match(String(cancelCall.body), /"action_id":/);
    text = textOf(tree);
    assert.ok(text.includes('更新はキャンセルされました'));
    assert.equal(button(tree, '更新をキャンセル'), undefined);
    assert.ok(text.includes('v1.1.2'), 'version unchanged after cancel');

    // Start again and finish: receipt + status/check refresh; update button no longer primary/enabled.
    tree = await settle(2);
    const again = button(tree, 'Hermes を更新');
    assert.ok(again && again.props.disabled === false);
    await again.props.onPress();
    tree = await settle(5);
    dialog = dialogOf(tree);
    assert.ok(dialog);
    await dialog.props.onConfirm();
    tree = await settle(4);
    backend.advanceDemoSystem(12_000);
    uiFocused = false; tree = await settle(2); uiFocused = true; tree = await settle(8);
    text = textOf(tree);
    assert.ok(text.includes('更新が完了しました'));
    assert.ok(text.includes('バージョン v1.1.3'));
    assert.ok(text.includes('最新のバージョンです（v1.1.3）。'));
    assert.equal(button(tree, '更新をキャンセル'), undefined);
    const doneButton = button(tree, 'Hermes を更新');
    assert.ok(doneButton); eq(doneButton.props.disabled, true);
    assert.equal(doneButton.props.tone, 'secondary');
    assert.ok(!text.includes('更新あり'), 'update badge follows the refreshed check');

    // ------------------------------------------------------------ extra scenarios (new mount / backend each)
    const mount = async (client: any, auth: any) => {
      cleanupUi();
      uiClient = client;
      uiAuth = auth;
      uiFocused = true;
      uiAppState.currentState = 'active';
      calls.length = 0;
      reconnects = 0;
      return settle(6);
    };
    const baseAuth = () => ({
      state: 'connected', kind: 'hermes', origin: 'https://example.test', profiles: [{ name: 'default' }],
      server: { version: 'v1.1.2' }, demo: false, authMode: 'cookie', devAttach: false,
    });
    const fakeUi = (answer: (method: string, path: string) => unknown) => ({
      getSnapshot: () => uiAuth,
      requestJson: async (path: string, init?: RequestInit) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        calls.push({ method, path, body: typeof init?.body === 'string' ? init.body : undefined });
        return answer(method, path);
      },
      reconnect: async () => { reconnects += 1; },
    });

    // managed (Docker): no in-app update, external command guidance, update button not primary/enabled.
    cleanupUi();
    demoClient.stopDemo();
    const managedBackend = new DemoBackend();
    managedBackend.setDemoSystemScenario('managed');
    await demoClient.startDemo(managedBackend);
    tree = await mount(uiClient, { ...demoClient.getSnapshot() });
    text = textOf(tree);
    assert.ok(text.some((s) => s.includes('この環境ではアプリから更新できません。')));
    assert.ok(text.some((s) => s.includes('コンテナの管理元で更新してください。')));
    assert.ok(text.includes('サーバー上での更新コマンド'));
    assert.ok(text.includes('docker compose pull'));
    assert.ok(!text.includes('更新あり'));
    let managedBtn = button(tree, 'Hermes を更新');
    assert.ok(managedBtn); eq(managedBtn.props.disabled, true); eq(managedBtn.props.tone, 'secondary');
    assert.ok(button(tree, '更新を確認')!.props.disabled === false);

    // rollback: warning in Maintenance and in the confirmation dialog.
    cleanupUi();
    demoClient.stopDemo();
    const rollbackBackend = new DemoBackend();
    rollbackBackend.setDemoSystemScenario('rollback');
    await demoClient.startDemo(rollbackBackend);
    tree = await mount(uiClient, { ...demoClient.getSnapshot() });
    text = textOf(tree);
    assert.ok(text.some((s) => s.includes('更新すると v1.1.1 に戻ります')));
    assert.ok(text.includes('更新あり'));
    const rbBtn = button(tree, 'Hermes を更新');
    assert.ok(rbBtn && rbBtn.props.disabled === false && rbBtn.props.tone === 'primary');
    await rbBtn.props.onPress();
    tree = await settle(5);
    dialog = dialogOf(tree);
    assert.ok(dialog);
    match(dialog.props.body, /更新すると v1\.1\.1 に戻ります/);
    assert.equal(dialog.props.confirmLabel, '更新');
    dialog.props.onCancel();
    tree = await settle(2);
    assert.equal(dialogOf(tree), undefined);
    cleanupUi();
    demoClient.stopDemo();

    // nanoHermes / old server: only /api/status is requested; no write buttons; distinct notice.
    for (const [raw, kind] of [
      [statusOf({ version: 'nanohermes-v1' }), 'hermes'],
      [statusOf({ backend: 'nanohermes' }), 'hermes'],
      [statusOf(), 'nanohermes'],
    ] as const) {
      tree = await mount(fakeUi(() => raw), { ...baseAuth(), kind });
      text = textOf(tree);
      assert.ok(text.includes('nanoHermes ではシステム管理を利用できません。基本情報のみ表示しています。'));
      deep(calls.map((c) => `${c.method} ${c.path}`), ['GET /api/status']);
      assert.equal(button(tree, 'Hermes を更新'), undefined);
      assert.equal(button(tree, '更新を確認'), undefined);
      assert.equal(button(tree, 'Gateway を再起動'), undefined);
      assert.equal(button(tree, '再起動後に接続を確認'), undefined);
      assert.ok(!text.includes('更新あり'));
    }

    const oldClient = fakeUi(() => statusOf({ version: 'v1.0.0', gateway_running: undefined, can_update_hermes: undefined, overall: undefined, components: undefined }));
    tree = await mount(oldClient, baseAuth());
    text = textOf(tree);
    assert.ok(text.some((s) => s.includes('このサーバーはシステム管理に対応していない旧版の Hermes です。')));
    deep(calls.map((c) => `${c.method} ${c.path}`), ['GET /api/status']);
    assert.ok(!text.includes('更新あり'));
    assert.equal(button(tree, 'Hermes を更新'), undefined);

    // psutil missing + active/current profile differ + update check unsupported: safe values and distinct error.
    const partialClient = fakeUi((_method, path) => {
      if (path === '/api/status') return statusOf();
      if (path === '/api/system/stats') return { os: 'Linux', platform: 'Linux', psutil: false };
      if (path === '/api/profiles/active') return { active: 'default', current: 'other' };
      throw httpError(404, 'Not Found');
    });
    tree = await mount(partialClient, baseAuth());
    text = textOf(tree);
    assert.ok(text.includes('psutil が利用できないため、CPU 使用率やメモリなど一部の値を取得できません。'));
    assert.ok(text.includes('default') && text.includes('other'));
    assert.ok(notices(tree).some((n) => n.tone === 'warn' && /対応していません/.test(String(n.text))));
    const partialUpdate = button(tree, 'Hermes を更新');
    assert.ok(partialUpdate); eq(partialUpdate.props.disabled, true); eq(partialUpdate.props.tone, 'secondary');
    assert.ok(button(tree, '更新を確認')!.props.disabled === false);

    // auth vs temporary errors are told apart; Dashboard remains usable for reconnect/check.
    const authClient = fakeUi(() => { throw httpError(401, 'expired'); });
    tree = await mount(authClient, baseAuth());
    assert.ok(notices(tree).some((n) => n.tone === 'error' && /サインインが必要です/.test(String(n.text))));
    assert.ok(button(tree, '再起動後に接続を確認'));

    const tempClient = fakeUi(() => { throw networkError(); });
    tree = await mount(tempClient, baseAuth());
    assert.ok(notices(tree).some((n) => n.tone === 'offline' && /通信できませんでした/.test(String(n.text))));
    assert.ok(button(tree, '再起動後に接続を確認'));
  } finally {
    cleanupUi();
    demoClient.stopDemo();
    (globalThis as any).setTimeout = realSetTimeout;
    (globalThis as any).clearTimeout = realClearTimeout;
  }
}

// Exercise the actual build flag: no write (even a demo write) reaches the transport.
mock.module('../src/hermes/transport/client', () => ({ TEST_PROFILE_ONLY: true }));
{
  const f = fake({});
  const api = createSystemApi(f.client);
  eq(api.writesAllowed, false);
  eq(serverSystemSupport(status).writable, false);
  eq(canApplyUpdate(status, check), false);
  await rejectsWithKind(api.startUpdate(check), 'read-only');
  await rejectsWithKind(api.cancelUpdate(), 'read-only');
  await rejectsWithKind(api.restartGateway(), 'read-only');
  eq(f.calls.length, 0);
}

console.log('test-server-system: ok');
