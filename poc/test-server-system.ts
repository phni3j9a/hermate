// bun poc/test-server-system.ts — Issue #291 Server System API + pure decisions + DemoBackend.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { HermesClient, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { DemoBackend, type DemoSystemScenario } from '../src/hermes/demo/backend';
import { switchAccount } from '../src/storage/account-data';
import { UnsafeProfileTargetError } from '../src/hermes/transport/profile-guard';
import {
  canApplyUpdate, createSystemApi, evaluateGatewayRestart, gatewayRecovered, gatewayRestartConfirmation,
  gatewayTrackingView, isNanoHermesStatus, receiptSummaryOf, resolveUpdateTerminal, serverSystemSupport,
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
  phase, baselineUpdatedAt: BASE, status: null, systemStatus: null, recovered: false, error: null, active: true, canRestart: false, ...over,
}) as GatewaySnapshot;

type Answer = unknown | ((path: string, init?: RequestInit) => unknown | Promise<unknown>);
function fake(answers: Record<string, Answer> = {}) {
  const calls: { method: string; path: string; body: unknown; init?: RequestInit }[] = [];
  const client = {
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
  } as unknown as SystemClient;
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
eq(serverSystemSupport(statusOf({ can_update_hermes: false })).updateWritable, false);
const check = checkOf();
for (const [s, c, expected] of [
  [status, check, true], [statusOf({ can_update_hermes: false }), check, false], [old, check, false],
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
eq(evaluateGatewayRestart(gwAction(), recovered(), BASE), 'running');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0 }), recovered({ gateway_state: 'starting' }), BASE), 'recovering');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0 }), recovered({ gateway_updated_at: BASE }), BASE), 'recovering');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 0 }), recovered(), BASE), 'succeeded');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: 1 }), recovered(), BASE), 'failed');
eq(evaluateGatewayRestart(gwAction({ running: false, exit_code: null }), recovered(), BASE), 'unconfirmed');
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
match(gatewayTrackingView(gwSnapOf('unconfirmed', { recovered: true, active: false })).detail ?? '', /復帰しましたが/);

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
  const f = fake({
    'GET /api/status': statusOf(), 'POST /api/hermes/update': () => { throw networkError(); },
    'GET /api/actions/hermes-update/status': waiting({ waiting_for_idle: false, can_cancel: false }),
    [`GET /api/actions/hermes-update/status?action_id=${ID}`]: finished(), 'GET /api/hermes/update/receipt': envelopeOf(ID),
  });
  const api = createSystemApi(f.client);
  const res = await api.startUpdate(check);
  eq(res.kind, 'uncertain'); if (res.kind === 'uncertain') eq(res.snapshot.phase, 'unknown');
  let snap = await api.refreshUpdateTracking();
  eq(snap.actionId, ID); eq(snap.phase, 'running'); eq((await api.refreshUpdateTracking()).phase, 'succeeded');
  const gone = fake({ 'GET /api/status': statusOf(), 'POST /api/hermes/update': { ok: true, pid: 1, name: 'hermes-update', action_id: ID } });
  const gApi = createSystemApi(gone.client);
  await gApi.startUpdate(check);
  snap = await gApi.refreshUpdateTracking();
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
  if (started.kind === 'accepted') { eq(started.pid, 77); eq(started.snapshot.phase, 'running'); }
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
    'GET /api/actions/gateway-restart/status': gwAction({ running: false, exit_code: 1 }),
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
  backend.advanceDemoSystem(1_000);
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
  failed.backend.advanceDemoSystem(5_000);
  let snap = await failed.api.refreshUpdateTracking();
  eq(snap.phase, 'failed'); eq(snap.status?.exit_code, 1); eq((await failed.api.fetchStatus()).version, 'v1.1.2');
  failed.client.stopDemo();
  const rollback = await demoApi('rollback');
  const rbCheck = await rollback.api.fetchUpdateCheck();
  eq(updateCheckState(rbCheck), 'rollback'); eq((await rollback.api.startUpdate(rbCheck)).kind, 'accepted');
  rollback.backend.advanceDemoSystem(5_000);
  snap = await rollback.api.refreshUpdateTracking();
  eq(snap.phase, 'succeeded'); eq(snap.receipt?.post_version, 'v1.1.1'); eq((await rollback.api.fetchStatus()).version, 'v1.1.1');
  rollback.client.stopDemo();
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
