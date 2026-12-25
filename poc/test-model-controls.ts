// bun poc/test-model-controls.ts — ModelPicker Fast/Approve card logic, RPCs, HTTP fallback and demo contract.
import assert from 'node:assert/strict';
import {
  getBotDesktopAutoStart, getProfileApprovalMode, getSessionFast, setBotDesktopAutoStart, setProfileApprovalMode,
  setSessionFast, type ChatTransport,
} from '../src/features/chat/logic/api';
import {
  approvalErrorMessage, approvalModeLabel, approvalOffBody, approvalOffTitle, approvalRowSub, approvalScope,
  fastErrorMessage, fastIsOn, fastSupported, fastWriteValue, isManagedApprovalError, needsOffConfirmation,
  normalizeApprovalMode, normalizeFastTier, pickerChatContext, resolveApprovalState, resolveFastState,
} from '../src/features/chat/logic/model-controls';
import { changeApprovalMode, changeSessionFast } from '../src/features/chat/logic/model-controls-actions';
import { DemoBackend } from '../src/hermes/demo/backend';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';

// ---- pure normalisation, labels and confirmation rules ----
for (const [raw, expected] of [
  ['smart', 'smart'], [' SmArT ', 'smart'], ['manual', 'manual'], ['OFF', 'off'],
  [false, 'off'], [true, 'manual'], ['auto', null], ['', null], [null, null], [undefined, null], [0, null], [{}, null],
] as const) {
  assert.equal(normalizeApprovalMode(raw), expected, `approval ${JSON.stringify(raw)}`);
}
assert.equal(approvalModeLabel('smart'), 'Smart');
assert.equal(approvalModeLabel('manual'), 'Manual');
assert.equal(approvalModeLabel('off'), 'Off');
assert.equal(approvalScope('ルナ'), 'ルナのすべてのチャットに適用');
assert.equal(approvalRowSub('ルナ'), 'ルナの全チャットに適用');
assert.equal(approvalOffTitle(), '承認をオフにしますか？');
assert.equal(approvalOffBody('ルナ'), 'ルナのすべてのチャットで、確認なしでコマンドが実行されます。');
assert.equal(needsOffConfirmation('smart', 'off'), true);
assert.equal(needsOffConfirmation('manual', 'off'), true);
assert.equal(needsOffConfirmation(null, 'off'), true);
assert.equal(needsOffConfirmation('off', 'off'), false);
assert.equal(needsOffConfirmation('smart', 'manual'), false);
assert.equal(needsOffConfirmation('off', 'smart'), false);

for (const [raw, expected] of [
  ['normal', 'normal'], [' FAST ', 'fast'], ['fast', 'fast'], ['auto', 'auto'], ['cold', 'cold'],
  ['ultrafast', 'ultrafast'], ['priority', null], ['', null], [null, null], [1, null],
] as const) {
  assert.equal(normalizeFastTier(raw), expected, `tier ${JSON.stringify(raw)}`);
}
assert.equal(fastIsOn('fast'), true);
assert.equal(fastIsOn('ultrafast'), true);
for (const tier of ['normal', 'auto', 'cold'] as const) assert.equal(fastIsOn(tier), false, tier);
assert.equal(fastWriteValue(true), 'fast');
assert.equal(fastWriteValue(false), 'normal');
assert.equal(fastSupported(['normal', 'fast', 'auto', 'cold']), true);
assert.equal(fastSupported(['normal', 'auto']), false);
assert.equal(fastSupported([]), false);
assert.equal(fastSupported(undefined), false);

// ---- card state resolution (unsupported / no session / failure / on-off) ----
const opts = ['normal', 'fast', 'auto', 'cold'];
const baseFast = { connected: true, draft: false, sessionId: 's1', loading: false, error: null, result: { value: 'normal', options: opts } };
assert.deepEqual(resolveFastState({ ...baseFast, draft: true, sessionId: 's1' }), { kind: 'disabled', reason: 'no-session', on: false, sub: '最初のメッセージを送ると使えます' });
assert.equal(resolveFastState({ ...baseFast, sessionId: undefined }).kind, 'disabled');
assert.equal(resolveFastState({ ...baseFast, sessionId: '' }).kind, 'disabled');
assert.deepEqual(resolveFastState({ ...baseFast, connected: false }), { kind: 'disabled', reason: 'offline', on: false, sub: 'サーバーに接続すると使えます' });
assert.deepEqual(resolveFastState({ ...baseFast, loading: true, result: null }), { kind: 'loading', on: false, sub: '確認しています…' });
assert.deepEqual(resolveFastState({ ...baseFast, error: Error('offline') }), { kind: 'error', on: false, sub: '読み込みに失敗しました' });
assert.deepEqual(resolveFastState({ ...baseFast, result: { value: 'normal', options: [] } }), { kind: 'unsupported', on: false, sub: 'このモデルは非対応' });
assert.equal(resolveFastState({ ...baseFast, result: { value: 'fast', options: [] } }).kind, 'unsupported');
for (const [value, on] of [['normal', false], ['fast', true], [' FAST ', true], ['auto', false], ['cold', false], ['ultrafast', true]] as const) {
  const state = resolveFastState({ ...baseFast, result: { value, options: opts } });
  assert.equal(state.kind, 'ready');
  if (state.kind === 'ready') { assert.equal(state.on, on, value); assert.equal(state.sub, 'このチャットだけ高速化'); }
}
assert.equal(resolveFastState({ ...baseFast, result: { value: 'priority', options: opts } }).kind, 'error');
assert.equal(resolveFastState({ ...baseFast, result: null }).kind, 'loading');
assert.equal(resolveFastState({ ...baseFast, result: null, loading: false }).kind, 'loading');

const baseApproval = { connected: true, loading: false, error: null, mode: 'smart' as const };
assert.equal(resolveApprovalState({ ...baseApproval, connected: false }).kind, 'disabled');
assert.equal(resolveApprovalState({ ...baseApproval, loading: true }).kind, 'loading');
assert.equal(resolveApprovalState({ ...baseApproval, error: Error('bad') }).kind, 'error');
assert.deepEqual(resolveApprovalState(baseApproval), { kind: 'ready', mode: 'smart' });
assert.equal(resolveApprovalState({ ...baseApproval, mode: 'off' }).kind, 'ready');
assert.equal(resolveApprovalState({ ...baseApproval, mode: null }).kind, 'error');

// ---- display condition: only a chat's /model carries context ----
assert.equal(pickerChatContext({ scope: 'app' }), null);
assert.equal(pickerChatContext({ scope: 'app', chat: { profile: 'default', sessionId: 's1' } } as never), null);
assert.equal(pickerChatContext({ scope: 'bot', profile: 'default' }), null);
assert.equal(pickerChatContext({ scope: 'bot', profile: 'default', chat: null }), null);
assert.equal(pickerChatContext({ scope: 'session', profile: 'default' }), null);
assert.deepEqual(pickerChatContext({ scope: 'bot', profile: 'default', chat: { profile: 'default', sessionId: 's1' } }), { profile: 'default', sessionId: 's1', draft: false });
assert.deepEqual(pickerChatContext({ scope: 'session', profile: 'default', chat: { profile: 'default', sessionId: 's1' } }), { profile: 'default', sessionId: 's1', draft: false });
assert.deepEqual(pickerChatContext({ scope: 'session', chat: { profile: 'research-bot' } }), { profile: 'research-bot', draft: false });
assert.deepEqual(pickerChatContext({ scope: 'bot', profile: 'default', chat: { profile: 'default', sessionId: 's1', draft: true } }), { profile: 'default', draft: true });
assert.deepEqual(pickerChatContext({ scope: 'bot', profile: 'default', chat: { profile: 'default', draft: true } }), { profile: 'default', draft: true });
assert.equal(pickerChatContext({ scope: 'bot', profile: 'default', chat: { profile: 'other', sessionId: 's1' } }), null);
assert.equal(pickerChatContext({ scope: 'session', profile: 'default', chat: { profile: 'other', sessionId: 's1' } }), null);
assert.equal(pickerChatContext({ scope: 'bot', profile: 'default', chat: { profile: ' ', sessionId: 's1' } }), null);

// ---- error mapping ----
const managed = (reason = 'permission_denied') => new JsonRpcGatewayError(reason, {
  code: 4001, data: { reason, field: 'approvals.mode', detail: 'managed by your administrator' },
});
const refusal = (reason: string, code = 4001, data: Record<string, unknown> = {}) =>
  new JsonRpcGatewayError(reason, { code, data: { reason, ...data } });
assert.equal(isManagedApprovalError(managed()), true);
assert.equal(isManagedApprovalError(refusal('permission_denied')), false);
assert.equal(approvalErrorMessage(managed(), 'write'), '管理者が固定しているため、承認の設定は変更できません');
assert.match(approvalErrorMessage(refusal('permission_denied'), 'write'), /権限/);
assert.match(approvalErrorMessage(Error('Not connected'), 'write'), /接続していません/);
assert.match(approvalErrorMessage(Error('timed out'), 'load'), /時間内/);
assert.match(approvalErrorMessage(Error('承認の設定がサーバーに反映されませんでした（管理者が固定されている可能性があります）'), 'write'), /反映されませんでした/);
assert.equal(approvalErrorMessage(Error('boom'), 'write'), '承認の設定を変更できませんでした');
assert.equal(fastErrorMessage(refusal('fast_unavailable'), 'write'), 'このモデルでは Fast を使えません');
assert.match(fastErrorMessage(refusal('permission_denied'), 'write'), /権限/);
assert.match(fastErrorMessage(Error('Not connected'), 'write'), /接続していません/);
assert.match(fastErrorMessage(Error('boom'), 'load'), /読み込めませんでした/);

// ---- RPC / HTTP transport ----
let readReply: unknown, readError: unknown = null;
let writeReply: unknown = { key: 'x' }, writeError: unknown = null;
let jsonReply: unknown = {}, jsonError: unknown = null, jsonErrorOnce: unknown[] = [];
let httpReply: Response = new Response('{"ok":true}'), httpError: unknown = null;
const calls: unknown[][] = [];
const client = {
  async readRpc(method: string, params: Record<string, unknown>) {
    calls.push(['read', method, params]);
    if (readError) throw readError;
    return readReply;
  },
  async writeRpc(method: string, params: Record<string, unknown>) {
    calls.push(['write', method, params]);
    if (writeError) throw writeError;
    return writeReply;
  },
  async requestJson(path: string, init?: RequestInit) {
    calls.push(['json', path, ...(init ? [init.method, JSON.parse(String(init.body))] : [])]);
    if (jsonErrorOnce.length) throw jsonErrorOnce.shift();
    if (jsonError) throw jsonError;
    return jsonReply;
  },
  async requestHttp(path: string, init?: RequestInit) {
    calls.push(['http', path, init?.method, init?.body ? JSON.parse(String(init.body)) : undefined]);
    if (httpError) throw httpError;
    return httpReply;
  },
} as unknown as ChatTransport;
function reset() {
  readReply = undefined; readError = null;
  writeReply = { key: 'x' }; writeError = null;
  jsonReply = {}; jsonError = null; jsonErrorOnce.length = 0;
  httpReply = new Response('{"ok":true}'); httpError = null;
  calls.length = 0;
}

// Fast session reads/writes carry session_id and never touch HTTP.
reset();
readReply = { value: 'fast', options: ['normal', 'fast', 'auto', 'cold', 'ultrafast'] };
assert.deepEqual(await getSessionFast(client, 'bot', 's1'), { value: 'fast', options: ['normal', 'fast', 'auto', 'cold', 'ultrafast'] });
assert.deepEqual(calls.splice(0), [['read', 'config.get', { key: 'service_tier', profile: 'bot', session_id: 's1' }]]);
readReply = { value: 3, options: 'bad' };
assert.deepEqual(await getSessionFast(client, 'bot', 's1'), { value: null, options: [] });
calls.length = 0;
await setSessionFast(client, 'bot', 's1', 'fast');
assert.deepEqual(calls.splice(0), [['write', 'config.set', { key: 'fast', value: 'fast', profile: 'bot', session_id: 's1' }]]);
await setSessionFast(client, 'bot', 's1', 'normal');
assert.deepEqual(calls.splice(0), [['write', 'config.set', { key: 'fast', value: 'normal', profile: 'bot', session_id: 's1' }]]);

// Approve RPC read (profile only, no session), normalised; HTTP fallback only for unrouted refusals.
reset();
readReply = { value: ' Smart ' };
assert.equal(await getProfileApprovalMode(client, 'bot'), 'smart');
assert.deepEqual(calls.splice(0), [['read', 'config.get', { key: 'approvals.mode', profile: 'bot' }]]);
readReply = { value: 'auto' };
await assert.rejects(getProfileApprovalMode(client, 'bot'), /確認できませんでした/);
assert.deepEqual(calls.splice(0).map(c => c[0]), ['read']);
for (const [cfg, expected] of [[{ approvals: { mode: false } }, 'off'], [{}, 'smart'], [{ approvals: { mode: 'weird' } }, 'manual']] as const) {
  reset();
  readError = refusal('profile_mismatch');
  jsonReply = cfg;
  assert.equal(await getProfileApprovalMode(client, 'new bot'), expected);
  assert.deepEqual(calls.splice(0), [
    ['read', 'config.get', { key: 'approvals.mode', profile: 'new bot' }],
    ['json', '/api/config?profile=new%20bot'],
  ]);
}
reset();
readError = refusal('permission_denied', 4001, { field: 'approvals.mode', detail: 'managed by your administrator' });
await assert.rejects(getProfileApprovalMode(client, 'bot'), e => e === readError);
assert.deepEqual(calls.splice(0).map(c => c[0]), ['read']);
reset();
readError = refusal('profile_mismatch'); jsonError = Error('No HTTP session');
await assert.rejects(getProfileApprovalMode(client, 'bot'), e => e === readError);
assert.deepEqual(calls.splice(0).map(c => c[0]), ['read', 'json']);
reset();
readError = refusal('profile_mismatch');
await assert.rejects(getProfileApprovalMode(client, 'current'), /current/);
assert.deepEqual(calls.splice(0).map(c => c[0]), ['read']);

// Approve writes: RPC first; unrouted falls back to PUT /api/config and verifies the read-back (managed keys drop).
reset();
await setProfileApprovalMode(client, 'bot', 'manual');
assert.deepEqual(calls.splice(0), [['write', 'config.set', { key: 'approvals.mode', value: 'manual', profile: 'bot' }]]);
reset();
writeError = refusal('runtime_draining');
jsonReply = { approvals: { mode: 'off' } };
await setProfileApprovalMode(client, 'bot', 'off');
assert.deepEqual(calls.splice(0), [
  ['write', 'config.set', { key: 'approvals.mode', value: 'off', profile: 'bot' }],
  ['http', '/api/config?profile=bot', 'PUT', { config: { approvals: { mode: 'off' } } }],
  ['json', '/api/config?profile=bot'],
]);
reset();
writeError = refusal('profile_mismatch');
jsonReply = { approvals: { mode: 'smart' } }; // the save answered ok but kept the old value (managed key)
await assert.rejects(setProfileApprovalMode(client, 'bot', 'off'), /反映されませんでした/);
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'http', 'json']);
reset();
writeError = refusal('permission_denied', 4001, { field: 'approvals.mode', detail: 'managed by your administrator' });
await assert.rejects(setProfileApprovalMode(client, 'bot', 'off'), e => e === writeError);
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write']);

// ---- write-then-reread actions: no optimistic display ----
reset();
writeReply = { key: 'approvals.mode', value: 'manual' };
readReply = { value: 'manual' };
assert.deepEqual(await changeApprovalMode(client, 'bot', 'manual'), { ok: true, value: 'manual' });
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeError = managed();
readReply = { value: 'smart' }; // refused write still re-reads the actual server mode
let out = await changeApprovalMode(client, 'bot', 'off');
assert.equal(out.ok, false);
if (!out.ok) {
  assert.equal(out.reason, 'write'); assert.equal(out.value, 'smart');
  assert.equal(out.message, '管理者が固定しているため、承認の設定は変更できません');
}
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeError = Error('Not connected');
readError = Error('Not connected'); // re-read fails too: no value -> card shows the error row
out = await changeApprovalMode(client, 'bot', 'manual');
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'write'); assert.equal(out.value, undefined); assert.match(out.message, /接続していません/); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeReply = { key: 'approvals.mode', value: 'manual' };
readReply = { value: 'smart' }; // server kept the old value
out = await changeApprovalMode(client, 'bot', 'manual');
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'reload'); assert.deepEqual(out.value, 'smart'); assert.match(out.message, /反映できませんでした/); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeReply = { key: 'approvals.mode', value: 'manual' };
readError = Error('offline');
out = await changeApprovalMode(client, 'bot', 'manual');
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'reload'); assert.equal(out.value, undefined); assert.match(out.message, /確認できませんでした/); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeError = refusal('profile_mismatch');
readError = refusal('profile_mismatch');
jsonReply = { approvals: { mode: 'manual' } };
assert.deepEqual(await changeApprovalMode(client, 'bot', 'manual'), { ok: true, value: 'manual' });
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'http', 'json', 'read', 'json']);
reset();
// HTTP fallback PUT succeeds, its read-back verification GET fails, and the action still re-reads the actual value.
writeError = refusal('profile_mismatch');
readError = refusal('profile_mismatch');
jsonErrorOnce = [Error('Not connected')];
jsonReply = { approvals: { mode: 'off' } };
out = await changeApprovalMode(client, 'bot', 'off');
assert.equal(out.ok, false);
if (!out.ok) {
  assert.equal(out.reason, 'write'); assert.equal(out.value, 'off'); assert.match(out.message, /接続していません/);
}
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'http', 'json', 'read', 'json']);
reset();
// PUT succeeds and both confirmation GETs fail: no value -> card shows the error row, not the old mode.
writeError = refusal('profile_mismatch');
readError = refusal('profile_mismatch');
jsonError = Error('Not connected');
out = await changeApprovalMode(client, 'bot', 'off');
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'write'); assert.equal(out.value, undefined); assert.match(out.message, /接続していません/); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'http', 'json', 'read', 'json']);
reset();
// HTTP fallback PUT succeeds but the read-back keeps the old value (managed key): notify and show the actual mode.
writeError = refusal('profile_mismatch');
readError = refusal('profile_mismatch');
jsonReply = { approvals: { mode: 'smart' } };
out = await changeApprovalMode(client, 'bot', 'off');
assert.equal(out.ok, false);
if (!out.ok) {
  assert.equal(out.reason, 'write'); assert.equal(out.value, 'smart'); assert.match(out.message, /反映されませんでした/);
}
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'http', 'json', 'read', 'json']);

for (const value of ['auto', 'cold'] as const) {
  const shown = resolveFastState({ ...baseFast, result: { value, options: opts } });
  assert.equal(shown.kind, 'ready');
  if (shown.kind !== 'ready') continue;
  assert.equal(shown.on, false, `${value} is shown off`);
  reset();
  writeReply = { key: 'fast', value: 'fast' };
  readReply = { value: 'fast', options: opts };
  const toggled = await changeSessionFast(client, 'bot', 's1', !shown.on);
  assert.equal(toggled.ok, true);
  if (toggled.ok) {
    const next = resolveFastState({ ...baseFast, result: toggled.value });
    assert.equal(next.kind === 'ready' && next.on, true, value);
  }
  assert.deepEqual(calls.splice(0), [
    ['write', 'config.set', { key: 'fast', value: 'fast', profile: 'bot', session_id: 's1' }],
    ['read', 'config.get', { key: 'service_tier', profile: 'bot', session_id: 's1' }],
  ]);
}
reset();
writeReply = { key: 'fast', value: 'fast' };
readReply = { value: 'fast', options: opts };
out = await changeSessionFast(client, 'bot', 's1', true);
assert.equal(out.ok, true);
if (out.ok) assert.deepEqual(out.value, { value: 'fast', options: opts });
assert.deepEqual(calls.splice(0), [
  ['write', 'config.set', { key: 'fast', value: 'fast', profile: 'bot', session_id: 's1' }],
  ['read', 'config.get', { key: 'service_tier', profile: 'bot', session_id: 's1' }],
]);
reset();
writeReply = { key: 'fast', value: 'normal' };
readReply = { value: 'normal', options: opts };
out = await changeSessionFast(client, 'bot', 's1', false);
assert.equal(out.ok, true);
assert.deepEqual(calls.splice(0), [
  ['write', 'config.set', { key: 'fast', value: 'normal', profile: 'bot', session_id: 's1' }],
  ['read', 'config.get', { key: 'service_tier', profile: 'bot', session_id: 's1' }],
]);
reset();
writeError = refusal('fast_unavailable');
readReply = { value: 'fast', options: [] }; // the re-read moves the route to unsupported
out = await changeSessionFast(client, 'bot', 's1', true);
assert.equal(out.ok, false);
if (!out.ok) {
  assert.equal(out.reason, 'write'); assert.equal(out.message, 'このモデルでは Fast を使えません');
  assert.deepEqual(out.value, { value: 'fast', options: [] });
  const afterRefusal = resolveFastState({ ...baseFast, result: out.value });
  assert.deepEqual(afterRefusal, { kind: 'unsupported', on: false, sub: 'このモデルは非対応' });
}
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeError = Error('Not connected');
readError = Error('Not connected');
out = await changeSessionFast(client, 'bot', 's1', true);
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'write'); assert.equal(out.value, undefined); assert.match(out.message, /接続していません/); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeError = Error('timed out');
readError = Error('timed out');
out = await changeSessionFast(client, 'bot', 's1', true);
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'write'); assert.equal(out.value, undefined); assert.match(out.message, /時間内/); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeReply = { key: 'fast', value: 'fast' };
readReply = { value: 'normal', options: opts };
out = await changeSessionFast(client, 'bot', 's1', true);
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'reload'); assert.deepEqual(out.value, { value: 'normal', options: opts }); assert.match(out.message, /反映できませんでした/); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeReply = { key: 'fast', value: 'fast' };
readError = Error('offline');
out = await changeSessionFast(client, 'bot', 's1', true);
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'reload'); assert.equal(out.value, undefined); assert.match(out.message, /確認できませんでした/); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);
reset();
writeReply = { key: 'fast', value: 'fast' };
readReply = { value: 'priority', options: opts };
out = await changeSessionFast(client, 'bot', 's1', true);
assert.equal(out.ok, false);
if (!out.ok) { assert.equal(out.reason, 'reload'); assert.equal(out.value, undefined); }
assert.deepEqual(calls.splice(0).map(c => c[0]), ['write', 'read']);

// ---- Agent edit's 画面を自動起動 (bot_desktop.auto_start) ----
reset(); jsonReply = { bot_desktop: { auto_start: true } };
assert.equal(await getBotDesktopAutoStart(client, 'new bot'), true);
assert.deepEqual(calls.splice(0), [['json', '/api/config?profile=new%20bot']]);
for (const [cfg, expected] of [[{}, false], [{ bot_desktop: {} }, false], [{ bot_desktop: { auto_start: true } }, true], [{ bot_desktop: { auto_start: false } }, false]] as const) {
  reset(); jsonReply = cfg; assert.equal(await getBotDesktopAutoStart(client, 'bot'), expected, JSON.stringify(cfg));
}
for (const bad of [null, [], { bot_desktop: null }, { bot_desktop: [] }, { bot_desktop: { auto_start: 'true' } }, { bot_desktop: { auto_start: 1 } }, { bot_desktop: { auto_start: null } }] as const) {
  reset(); jsonReply = bad; await assert.rejects(getBotDesktopAutoStart(client, 'bot'), /取得できませんでした/);
}
for (const profile of ['', '   ', 'current', ' Current ']) {
  reset();
  await assert.rejects(getBotDesktopAutoStart(client, profile), /空|current/); await assert.rejects(setBotDesktopAutoStart(client, profile, true), /空|current/);
  assert.equal(calls.length, 0);
}
reset(); jsonReply = { bot_desktop: { auto_start: true } };
await setBotDesktopAutoStart(client, 'bot', true);
assert.deepEqual(calls.splice(0), [['http', '/api/config?profile=bot', 'PUT', { config: { bot_desktop: { auto_start: true } } }], ['json', '/api/config?profile=bot']]);
reset(); await assert.rejects(setBotDesktopAutoStart(client, 'bot', 'false' as unknown as boolean), /true か false/); assert.equal(calls.length, 0);
// Read-back must contain the boolean; missing/non-boolean never counts as a successful false.
for (const bad of [{}, { bot_desktop: {} }, { bot_desktop: { auto_start: 'false' } }, { bot_desktop: { auto_start: null } }, null]) {
  reset(); jsonReply = bad; await assert.rejects(setBotDesktopAutoStart(client, 'bot', false), /反映されませんでした/); assert.deepEqual(calls.map(c => c[0]), ['http', 'json']);
}
reset(); jsonReply = { bot_desktop: { auto_start: true } }; await assert.rejects(setBotDesktopAutoStart(client, 'bot', false), /反映されませんでした/);
for (const [err, setText, getText] of [
  [Error('No HTTP session'), /保存できません.*HTTP セッション/, /取得できません.*HTTP セッション/],
  [Object.assign(Error('Gateway HTTP 404'), { status: 404 }), /対応していません.*HTTP 404/, /対応していません.*HTTP 404/],
  [Object.assign(Error('Gateway HTTP 501'), { status: 501 }), /対応していません.*HTTP 501/, /対応していません.*HTTP 501/],
  [Error('Not connected'), /保存できませんでした.*Not connected/, /取得できませんでした.*Not connected/],
] as const) {
  reset(); httpError = err; await assert.rejects(setBotDesktopAutoStart(client, 'bot', true), setText); assert.deepEqual(calls.map(c => c[0]), ['http']);
  reset(); jsonError = err; await assert.rejects(getBotDesktopAutoStart(client, 'bot'), getText);
}
for (const [err, pattern] of [
  [Error('No HTTP session'), /保存しましたが、反映を確認できませんでした.*HTTP セッション/],
  [Object.assign(Error('Gateway HTTP 405'), { status: 405 }), /保存しましたが、このサーバーでは反映を確認できませんでした/],
  [Error('Not connected'), /保存しましたが、反映を確認できませんでした.*Not connected/],
] as const) {
  reset(); jsonError = err; await assert.rejects(setBotDesktopAutoStart(client, 'bot', true), pattern);
}

// ---- demo backend contract: Fast session-scoped, Approve profile-scoped, unsupported model, HTTP fallback ----
const demo = new DemoBackend();
try {
  assert.deepEqual(demo.rpc('config.get', { profile: 'default', key: 'service_tier', session_id: 'demo-books' }),
    { value: 'normal', options: ['normal', 'fast', 'auto', 'cold'] });
  assert.deepEqual(demo.rpc('config.set', { profile: 'default', key: 'fast', value: 'fast', session_id: 'demo-books' }),
    { key: 'fast', value: 'fast' });
  assert.equal((demo.rpc('config.get', { profile: 'default', key: 'service_tier', session_id: 'demo-books' }) as { value: string }).value, 'fast');
  assert.equal((demo.rpc('config.get', { profile: 'default', key: 'service_tier', session_id: 'demo-picnic' }) as { value: string }).value, 'normal');
  assert.throws(() => demo.rpc('config.get', { profile: 'default', key: 'service_tier' }), (e: { data?: { reason?: string } }) => e?.data?.reason === 'invalid_params');
  assert.throws(() => demo.rpc('config.set', { profile: 'default', key: 'fast', value: 'fast' }), (e: { data?: { reason?: string } }) => e?.data?.reason === 'invalid_params');
  // Approve is profile-wide (no session needed) and defaults to smart.
  assert.deepEqual(demo.rpc('config.get', { profile: 'default', key: 'approvals.mode' }), { value: 'smart' });
  assert.deepEqual(demo.rpc('config.set', { profile: 'default', key: 'approvals.mode', value: 'manual' }),
    { key: 'approvals.mode', value: 'manual' });
  assert.deepEqual(demo.rpc('config.get', { profile: 'default', key: 'approvals.mode' }), { value: 'manual' });
  assert.deepEqual(demo.rpc('config.get', { profile: 'research-bot', key: 'approvals.mode' }), { value: 'smart' });
  assert.throws(() => demo.rpc('config.set', { profile: 'default', key: 'approvals.mode', value: 'auto' }),
    (e: { data?: { reason?: string } }) => e?.data?.reason === 'invalid_params');
  // HTTP /api/config exposes the effective approval mode and writes it.
  const httpGet = async (profile: string) => (await demo.http(`/api/config?profile=${profile}`).json()) as { approvals?: { mode?: string } };
  assert.equal((await httpGet('research-bot')).approvals?.mode, 'smart');
  demo.http('/api/config?profile=daily-helper', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: { approvals: { mode: 'off' } } }),
  });
  assert.equal((await httpGet('daily-helper')).approvals?.mode, 'off');
  assert.equal((await httpGet('default')).approvals?.mode, 'manual');
  // bot_desktop.auto_start: profile-scoped, default off, other config preserved, non-booleans ignored.
  const autoOf = async (profile: string) => ((await (await demo.http(`/api/config?profile=${profile}`)).json()) as { bot_desktop?: { auto_start?: unknown } }).bot_desktop?.auto_start;
  const putConfig = (profile: string, config: unknown) => demo.http(`/api/config?profile=${profile}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config }) });
  assert.equal(await autoOf('default'), false); assert.equal(await autoOf('research-bot'), false);
  putConfig('default', { bot_desktop: { auto_start: true } }); assert.equal(await autoOf('default'), true); assert.equal(await autoOf('research-bot'), false);
  putConfig('default', { approvals: { mode: 'off' }, bot_desktop: { auto_start: 'false' } });
  assert.equal((await httpGet('default')).approvals?.mode, 'off'); assert.equal(await autoOf('default'), true);
  putConfig('default', { bot_desktop: { auto_start: false } }); assert.equal(await autoOf('default'), false);
  // A model without fast support advertises no options and refuses turning fast on.
  // The main chat follows the profile default, while existing side chats retain their own model.
  demo.rpc('profiles.configure', { name: 'default', model: 'Sonnet', provider: 'anthropic-demo' });
  assert.deepEqual(demo.rpc('config.get', { profile: 'default', key: 'service_tier', session_id: 'bot-default' }),
    { value: 'normal', options: [] });
  assert.throws(() => demo.rpc('config.set', { profile: 'default', key: 'fast', value: 'fast', session_id: 'bot-default' }),
    (e: { data?: { reason?: string } }) => e?.data?.reason === 'fast_unavailable');
  assert.ok((demo.rpc('config.get', { profile: 'default', key: 'service_tier', session_id: 'demo-books' }) as { options: string[] }).options.includes('fast'));
  demo.rpc('session.mutate', { profile: 'default', session_id: 'demo-books', operation: 'model', payload: { model: 'Sonnet', provider: 'anthropic-demo' } });
  assert.deepEqual(demo.rpc('config.get', { profile: 'default', key: 'service_tier', session_id: 'demo-books' }), { value: 'fast', options: [] });
  assert.throws(() => demo.rpc('config.set', { profile: 'default', key: 'fast', value: 'fast', session_id: 'demo-books' }),
    (e: { data?: { reason?: string } }) => e?.data?.reason === 'fast_unavailable');
} finally {
  demo.dispose();
}

console.log('Model controls: Fast/Approve state, RPCs, fallback, writes and demo passed');
