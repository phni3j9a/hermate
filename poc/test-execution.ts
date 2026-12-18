// bun poc/test-execution.ts — Execution sheet logic, RPC normalization, error/section guards and demo backend.
import assert from 'node:assert/strict';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';
import {
  MAX_RETAINED_ENDED_SUBAGENTS, EXECUTION_UNAVAILABLE_MESSAGE, anyExecutionRunning, applySectionOutcome,
  automationKindLabel, automationStatusLabel, beginSection, canInterruptSubagent, canSteerSubagent, captureSection,
  createRequestGate, delegationPauseResultMessage, executionConnectionKey, executionErrorKind, executionErrorMessage,
  formatElapsed, idleSection, interruptResultMessage, isExecutionUnavailable, isMethodNotFound, isProcessRunning,
  isSubagentRunning, killResultMessage, mergeSubagentList, processStatusLabel, shouldPollExecution,
  shouldStartExecutionPollTick, sortProcesses, sortSubagents, steerResultMessage, stopResultMessage,
  subagentStatusLabel, toEpochSeconds,
} from '../src/features/execution/logic';
import {
  fetchAutomation, fetchDelegationStatus, fetchProcessList, fetchSubagentList, fetchSubagentTail, interruptSubagent,
  killProcess, normalizeAutomation, normalizeDelegationPauseResult, normalizeDelegationStatus, normalizeInterruptResult,
  normalizeKillResult, normalizeProcessList, normalizeSteerResult, normalizeStopResult, normalizeSubagentList,
  normalizeSubagentTail, pauseDelegation, steerSubagent, stopProcesses, type ExecutionClient,
} from '../src/features/execution/api';
import type {
  AutomationRow, DelegationView, ProcessView, SectionState, SubagentView,
} from '../src/features/execution/types';
import { DemoBackend } from '../src/hermes/demo/backend';

// ---------------------------------------------------------------- labels / elapsed / epoch parsing
assert.equal(subagentStatusLabel('running'), '実行中');
assert.equal(subagentStatusLabel('QUEUED'), '待機中');
assert.equal(subagentStatusLabel('completed'), '完了');
assert.equal(subagentStatusLabel('failed'), '失敗');
assert.equal(subagentStatusLabel('error'), 'エラー');
assert.equal(subagentStatusLabel('timeout'), 'タイムアウト');
assert.equal(subagentStatusLabel('interrupted'), '中断');
assert.equal(subagentStatusLabel('ended'), '終了');
assert.equal(subagentStatusLabel('weird'), '不明');
assert.equal(subagentStatusLabel(null), '不明');
assert.equal(processStatusLabel('running'), '実行中');
assert.equal(processStatusLabel('exited'), '終了');
assert.equal(processStatusLabel('weird'), '不明');
assert.equal(automationStatusLabel('active'), '実行中');
assert.equal(automationStatusLabel('paused'), '一時停止');
assert.equal(automationStatusLabel('waiting'), '待機中');
assert.equal(automationStatusLabel('completed'), '完了');
assert.equal(automationStatusLabel('what'), '不明');
assert.equal(automationKindLabel('goal'), 'ゴール');
assert.equal(automationKindLabel('loop'), 'ループ');
assert.equal(automationKindLabel('heartbeat'), 'ハートビート');

assert.equal(toEpochSeconds(1_700_000_000), 1_700_000_000);
assert.equal(toEpochSeconds(1_700_000_000_000), 1_700_000_000);
assert.equal(toEpochSeconds('2023-11-14T22:13:20.000Z'), 1_700_000_000);
assert.equal(toEpochSeconds('1700000000'), 1_700_000_000);
assert.equal(toEpochSeconds(0), null);
assert.equal(toEpochSeconds(-5), null);
assert.equal(toEpochSeconds('nope'), null);
assert.equal(toEpochSeconds({}), null);

assert.equal(formatElapsed(null, 1_700_000_000_000), '');
assert.equal(formatElapsed(0, 1_700_000_000_000), '');
assert.equal(formatElapsed(1_700_000_000, 1_700_000_045_000), '45秒');
assert.equal(formatElapsed(1_700_000_000, 1_700_000_125_000), '2分');
assert.equal(formatElapsed(1_700_000_000, 1_700_000_000_000 + 3_700_000), '1時間1分');
assert.equal(formatElapsed(1_700_000_000, 1_700_000_000_000 + 2 * 86400_000), '2日');
assert.equal(formatElapsed(1_700_000_000, 1_700_000_999_000, 1_700_000_030), '30秒');
assert.equal(formatElapsed(1_700_000_500, 1_700_000_000_000), '0秒');

// ---------------------------------------------------------------- running detection / sorting
const sub = (patch: Partial<SubagentView> = {}): SubagentView => {
  const status = patch.status ?? 'running';
  return {
    id: 's1', origin: 'subagent', goal: '調査', status, statusLabel: subagentStatusLabel(status),
    startedAt: 100, endedAt: null, model: null, depth: 1, toolCount: 0, lastTool: null,
    acceptingSteer: true, childSessionId: null, delegationId: null, error: null, retained: false, ...patch,
  };
};
const proc = (patch: Partial<ProcessView> = {}): ProcessView => {
  const status = patch.status ?? 'running';
  return {
    id: 'p1', command: 'cmd', status, statusLabel: processStatusLabel(status), running: status === 'running',
    exitCode: null, startedAt: 100, exitedAt: null, completionReason: null, outputTail: '', ...patch,
  };
};

assert.equal(isSubagentRunning('running'), true);
assert.equal(isSubagentRunning('queued'), true);
assert.equal(isSubagentRunning('ended'), false);
assert.equal(isSubagentRunning('completed'), false);
assert.equal(isProcessRunning(proc({ status: 'running' })), true);
assert.equal(isProcessRunning(proc({ status: 'exited' })), false);
assert.equal(isProcessRunning(null), false);

assert.equal(anyExecutionRunning([sub({ status: 'running' })], []), true);
assert.equal(anyExecutionRunning([sub({ status: 'queued', acceptingSteer: false })], []), true);
assert.equal(anyExecutionRunning([sub({ status: 'ended' })], [proc({ status: 'exited' })]), false);
assert.equal(anyExecutionRunning([sub({ origin: 'delegation', status: 'failed' })], []), false);
assert.equal(anyExecutionRunning(null, [proc({ status: 'running' })]), true);
assert.equal(anyExecutionRunning([], null), false);

// Auto-refresh timer condition: visible + busy/running, and ticks skip while a refresh is in flight.
const pollBase = { active: true, connected: true, sessionId: 'sess', running: false, busy: false };
assert.equal(shouldPollExecution({ ...pollBase, running: true }), true);
assert.equal(shouldPollExecution({ ...pollBase, busy: true }), true);
assert.equal(shouldPollExecution({ ...pollBase, running: true, busy: true }), true);
assert.equal(shouldPollExecution(pollBase), false);
assert.equal(shouldPollExecution({ ...pollBase, running: true, active: false }), false);
assert.equal(shouldPollExecution({ ...pollBase, busy: true, active: false }), false);
assert.equal(shouldPollExecution({ ...pollBase, running: true, connected: false }), false);
assert.equal(shouldPollExecution({ ...pollBase, busy: true, sessionId: null }), false);
assert.equal(shouldStartExecutionPollTick({ ...pollBase, running: true, refreshing: false }), true);
assert.equal(shouldStartExecutionPollTick({ ...pollBase, busy: true, refreshing: false }), true);
assert.equal(shouldStartExecutionPollTick({ ...pollBase, running: true, refreshing: true }), false);
assert.equal(shouldStartExecutionPollTick({ ...pollBase, busy: true, refreshing: true }), false);
assert.equal(shouldStartExecutionPollTick({ ...pollBase, active: false, running: true, refreshing: false }), false);

assert.equal(canSteerSubagent(sub({ status: 'running', acceptingSteer: true })), true);
assert.equal(canSteerSubagent(sub({ status: 'running', acceptingSteer: false })), false);
assert.equal(canSteerSubagent(sub({ status: 'ended' })), false);
assert.equal(canSteerSubagent(sub({ origin: 'delegation', status: 'running' })), false);
assert.equal(canInterruptSubagent(sub({ status: 'running' })), true);
assert.equal(canInterruptSubagent(sub({ status: 'queued', acceptingSteer: false })), true);
assert.equal(canInterruptSubagent(sub({ origin: 'delegation', status: 'running' })), false);
assert.equal(canInterruptSubagent(sub({ status: 'ended' })), false);

assert.deepEqual(sortSubagents([
  sub({ id: 'ended', status: 'ended', startedAt: 50, endedAt: 90 }),
  sub({ id: 'failed', status: 'failed', startedAt: 80 }),
  sub({ id: 'queued', status: 'queued', startedAt: 70, acceptingSteer: false }),
  sub({ id: 'running', status: 'running', startedAt: 60 }),
  sub({ id: 'running2', status: 'running', startedAt: 75 }),
]).map((s) => s.id), ['running2', 'running', 'queued', 'failed', 'ended']);
assert.deepEqual(sortProcesses([
  proc({ id: 'exited', status: 'exited', startedAt: 500 }),
  proc({ id: 'old', status: 'running', startedAt: 100 }),
  proc({ id: 'new', status: 'running', startedAt: 200 }),
]).map((p) => p.id), ['new', 'old', 'exited']);

// ---------------------------------------------------------------- errors / unavailable / connection key / gate
const methodNotFound = new JsonRpcGatewayError('Method not found', { code: -32601 });
const refusal = (reason: string) => new JsonRpcGatewayError('refused', { code: 4004, data: { reason } });
assert.equal(isMethodNotFound(methodNotFound), true);
assert.equal(isMethodNotFound({ code: -32601 }), true);
assert.equal(isMethodNotFound({ code: -32600 }), false);
assert.equal(isMethodNotFound(null), false);
assert.equal(isExecutionUnavailable(methodNotFound), true);
assert.equal(isExecutionUnavailable(Object.assign(new Error('Method not found'), { code: -32601 })), true);
assert.equal(isExecutionUnavailable(new Error('デモモードでは利用できません')), true);
assert.equal(isExecutionUnavailable(new Error('boom')), false);

assert.equal(executionErrorKind(methodNotFound), 'unavailable');
assert.equal(executionErrorMessage(methodNotFound), EXECUTION_UNAVAILABLE_MESSAGE);
assert.equal(executionErrorMessage(new Error('デモモードでは利用できません')), EXECUTION_UNAVAILABLE_MESSAGE);
assert.equal(executionErrorKind(refusal('not_found')), 'not_found');
assert.equal(executionErrorMessage(refusal('not_found')), '会話が見つかりませんでした（開き直してください）');
assert.equal(executionErrorKind(refusal('process_not_found')), 'process_not_found');
assert.equal(executionErrorMessage(refusal('process_not_found')), 'プロセスが見つかりませんでした（すでに終了した可能性があります）');
assert.equal(executionErrorKind(refusal('permission_denied')), 'permission');
assert.equal(executionErrorMessage(refusal('permission_denied')), 'この操作を行う権限がありません');
assert.equal(executionErrorKind(refusal('invalid_params')), 'invalid_params');
assert.equal(executionErrorMessage(refusal('invalid_params')), '入力内容を確認してください');
assert.equal(executionErrorKind(refusal('stale_generation')), 'stale');
assert.equal(executionErrorMessage(new Error('boom')), '操作に失敗しました');
assert.equal(executionErrorKind(Object.assign(new Error('x'), { code: 4044 })), 'process_not_found');
assert.equal(executionErrorKind(Object.assign(new Error('x'), { code: 4001 })), 'not_found');
assert.equal(executionErrorKind(new Error('not_found')), 'not_found');

const auth = { demo: false, origin: 'https://a.example', username: 'alice', subject: 'alice', issuer: null };
const owner = { demo: false, scope: 'acct1|https%3A%2F%2Fa.example|alice' };
const connectionKey = executionConnectionKey(auth, owner, 'default', 'bot-default');
assert.equal(executionConnectionKey({ ...auth, state: 'reconnecting' }, owner, 'default', 'bot-default'), connectionKey);
assert.notEqual(executionConnectionKey(auth, owner, 'research-bot', 'bot-default'), connectionKey);
assert.notEqual(executionConnectionKey(auth, owner, 'default', 'demo-books'), connectionKey);
assert.notEqual(executionConnectionKey({ ...auth, origin: 'https://b.example' }, owner, 'default', 'bot-default'), connectionKey);
assert.notEqual(executionConnectionKey(auth, { demo: false, scope: 'other' }, 'default', 'bot-default'), connectionKey);
assert.notEqual(executionConnectionKey({ ...auth, demo: true }, { demo: true, scope: null }, 'default', 'bot-default'), connectionKey);

{
  const gate = createRequestGate();
  const first = gate.begin(), second = gate.begin();
  assert.equal(gate.isCurrent(first), false);
  assert.equal(gate.isCurrent(second), true);
  gate.invalidate();
  assert.equal(gate.isCurrent(second), false);
  assert.equal(gate.isCurrent(gate.begin()), true);
}
{
  const raceGate = createRequestGate();
  const applied: string[] = [];
  const request = async (name: string, delay: number) => {
    const token = raceGate.begin();
    await Bun.sleep(delay);
    if (raceGate.isCurrent(token)) applied.push(name);
  };
  await Promise.all([request('slow', 20), request('fast', 1)]);
  assert.deepEqual(applied, ['fast']);
}

// ---------------------------------------------------------------- normalizers: good / partial / garbage
{
  const rawSubs = {
    subagents: [
      { subagent_id: 's-run', parent_id: 'p', depth: 1, goal: '案内文を書く', delegation_id: 'd1', model: 'luna',
        started_at: 1700000000, status: 'running', tool_count: 4, last_tool: 'read_file',
        accepting_steer: true, child_session_id: 'child-1' },
      { subagent_id: 's-queued', goal: '  ', status: 'queued', accepting_steer: false, started_at: 'garbage', extra: 1 },
      { subagent_id: '', goal: 'no id' },
      null, 'garbage', 7, { subagent_id: 's-unknown', status: 'weird' },
      { subagent_id: 's-default-accept', status: 'running' },
    ],
    delegations: [
      { delegation_id: 'del-1', task_index: 2, status: 'failed', goal: '失敗した委任', error: 'boom',
        dispatched_at: 1700000001, completed_at: 1700000010 },
      { task_index: 0, status: 'failed' },
      null,
      { delegation_id: 'del-nostatus' },
    ],
  };
  const subs = normalizeSubagentList(rawSubs);
  assert.equal(subs.filter((s) => !s.id).length, 0);
  assert.equal(subs.filter((s) => s.id === 's-run').length, 1);
  assert.ok(subs.some((s) => s.id === 'delegation:del-1:2'));
  const run = subs.find((s) => s.id === 's-run')!;
  assert.equal(run.origin, 'subagent');
  assert.equal(run.status, 'running');
  assert.equal(run.statusLabel, '実行中');
  assert.equal(run.goal, '案内文を書く');
  assert.equal(run.startedAt, 1700000000);
  assert.equal(run.endedAt, null);
  assert.equal(run.model, 'luna');
  assert.equal(run.depth, 1);
  assert.equal(run.toolCount, 4);
  assert.equal(run.lastTool, 'read_file');
  assert.equal(run.acceptingSteer, true);
  assert.equal(run.childSessionId, 'child-1');
  assert.equal(run.retained, false);
  const queued = subs.find((s) => s.id === 's-queued')!;
  assert.equal(queued.goal, null);
  assert.equal(queued.startedAt, null);
  assert.equal(queued.acceptingSteer, false);
  assert.equal(queued.statusLabel, '待機中');
  const unknown = subs.find((s) => s.id === 's-unknown')!;
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.statusLabel, '不明');
  assert.equal(unknown.acceptingSteer, false);
  assert.equal(subs.find((s) => s.id === 's-default-accept')!.acceptingSteer, true);
  const delegation = subs.find((s) => s.id === 'delegation:del-1:2')!;
  assert.equal(delegation.origin, 'delegation');
  assert.equal(delegation.delegationId, 'del-1');
  assert.equal(delegation.error, 'boom');
  assert.equal(delegation.startedAt, 1700000001);
  assert.equal(delegation.endedAt, 1700000010);
  assert.equal(delegation.acceptingSteer, false);
  assert.equal(delegation.retained, false);
  assert.equal(delegation.statusLabel, '失敗');
  assert.equal(subs.find((s) => s.id === 'delegation:del-nostatus:0')!.status, 'failed');
  assert.deepEqual(normalizeSubagentList(null), []);
  assert.deepEqual(normalizeSubagentList('garbage'), []);
  assert.deepEqual(normalizeSubagentList([]), []);
  assert.deepEqual(normalizeSubagentList({ subagents: 'nope', delegations: {} }), []);
}
{
  const rawProcs = {
    processes: [
      { session_id: 'proc-run', command: 'python -m http.server', status: 'running', exit_code: null,
        started_epoch: 1700000001, exited_at: null, completion_reason: null, output_tail: 'Serving...' },
      { session_id: 'proc-exit', command: 'ls', status: 'exited', exit_code: 2, started_epoch: 1700000000,
        exited_at: 1700000005, completion_reason: 'exit_code', output_tail: 'error!' },
      { session_id: 'proc-legacy', command: 'echo', status: 'running',
        started_at: '2023-11-14T22:13:20.000Z', output_preview: 'hi', cwd: '/tmp', pid: 12 },
      { session_id: '', command: 'ignored' },
      null, 42, 'x', { command: 'no id' },
      { session_id: 'proc-garbage', status: 5, started_epoch: 'bad', exit_code: 'no' },
    ],
  };
  const procs = normalizeProcessList(rawProcs);
  assert.deepEqual(procs.map((p) => p.id), ['proc-run', 'proc-legacy', 'proc-exit', 'proc-garbage']);
  const run = procs.find((p) => p.id === 'proc-run')!;
  assert.equal(run.status, 'running');
  assert.equal(run.statusLabel, '実行中');
  assert.equal(run.running, true);
  assert.equal(run.command, 'python -m http.server');
  assert.equal(run.startedAt, 1700000001);
  assert.equal(run.exitCode, null);
  assert.equal(run.outputTail, 'Serving...');
  const exited = procs.find((p) => p.id === 'proc-exit')!;
  assert.equal(exited.status, 'exited');
  assert.equal(exited.running, false);
  assert.equal(exited.exitCode, 2);
  assert.equal(exited.exitedAt, 1700000005);
  assert.equal(exited.completionReason, 'exit_code');
  const legacy = procs.find((p) => p.id === 'proc-legacy')!;
  assert.equal(legacy.startedAt, 1700000000);
  assert.equal(legacy.outputTail, 'hi');
  const garbage = procs.find((p) => p.id === 'proc-garbage')!;
  assert.equal(garbage.status, 'unknown');
  assert.equal(garbage.statusLabel, '不明');
  assert.equal(garbage.running, false);
  assert.equal(garbage.command, 'コマンド不明');
  assert.equal(garbage.exitCode, null);
  assert.equal(garbage.startedAt, null);
  assert.equal(garbage.outputTail, '');
  assert.deepEqual(normalizeProcessList(null), []);
  assert.deepEqual(normalizeProcessList({ processes: 'bad' }), []);
}
{
  const rawAuto = {
    control: {
      goal: { title: '案内を仕上げる', status: 'active', turns_used: 2, max_turns: 8,
        contract: { outcome: '案内文', verification: '掲示' }, subgoals: ['a', 'b', 'c'], gates: [] },
      loop: { prompt: '予約を確認', status: 'paused', interval_seconds: 300, ticks_fired: 4, max_ticks: 0 },
      heartbeat: { prompt: '様子を見る', status: 'waiting', interval_seconds: 90, fire_count: 3 },
      revision: 'r', updated_at: 1,
    },
  };
  const rows = normalizeAutomation(rawAuto);
  assert.deepEqual(rows.map((r) => r.kind), ['goal', 'loop', 'heartbeat']);
  assert.equal(rows[0].kindLabel, 'ゴール');
  assert.equal(rows[0].title, '案内を仕上げる');
  assert.equal(rows[0].text, '案内文');
  assert.equal(rows[0].statusLabel, '実行中');
  assert.equal(rows[0].detail, 'サブゴール 3件 ・ ターン 2/8');
  assert.equal(rows[1].kindLabel, 'ループ');
  assert.equal(rows[1].title, 'ループ');
  assert.equal(rows[1].text, '予約を確認');
  assert.equal(rows[1].statusLabel, '一時停止');
  assert.equal(rows[1].detail, '間隔 5分 ・ 実行 4回');
  assert.equal(rows[2].kindLabel, 'ハートビート');
  assert.equal(rows[2].title, 'ハートビート');
  assert.equal(rows[2].text, '様子を見る');
  assert.equal(rows[2].statusLabel, '待機中');
  assert.equal(rows[2].detail, '間隔 1分30秒 ・ 実行 3回');
  assert.deepEqual(normalizeAutomation({ control: { goal: null, loop: null, heartbeat: null } }), []);
  assert.deepEqual(normalizeAutomation(null), []);
  assert.deepEqual(normalizeAutomation('garbage'), []);
  assert.deepEqual(normalizeAutomation([]), []);
  assert.deepEqual(normalizeAutomation({ control: { goal: {}, loop: [], heartbeat: 'x' } }), []);
  assert.deepEqual(normalizeAutomation({ control: 'nope' }), []);
  const bare = normalizeAutomation({
    goal: { title: '直接', status: 'weird', subgoals: 'x', turns_used: 'bad', max_turns: null },
    loop: { prompt: '', status: 'active' },
  });
  assert.equal(bare.length, 2);
  assert.equal(bare[0].title, '直接');
  assert.equal(bare[0].statusLabel, '不明');
  assert.equal(bare[0].detail, null);
  assert.equal(bare[1].text, null);
  const fallbackGoal = normalizeAutomation({ control: { goal: { status: 'active' } } });
  assert.equal(fallbackGoal[0].title, 'ゴール');
}
{
  assert.deepEqual(normalizeDelegationStatus({ active: [], paused: true, max_spawn_depth: 2, max_concurrent_children: 4 }), { paused: true });
  assert.deepEqual(normalizeDelegationStatus({ paused: false }), { paused: false });
  assert.deepEqual(normalizeDelegationStatus(null), { paused: false });
  assert.deepEqual(normalizeDelegationStatus({ paused: 'yes' }), { paused: false });

  assert.deepEqual(normalizeSubagentTail({ subagent_id: 's', available: true, text: 'hello', truncated: true }),
    { available: true, text: 'hello', truncated: true });
  assert.deepEqual(normalizeSubagentTail({ subagent_id: 's', available: false }), { available: false, text: '', truncated: false });
  assert.deepEqual(normalizeSubagentTail({ text: 'legacy text' }), { available: true, text: 'legacy text', truncated: false });
  assert.deepEqual(normalizeSubagentTail(null), { available: false, text: '', truncated: false });
  assert.deepEqual(normalizeSubagentTail('bad'), { available: false, text: '', truncated: false });

  assert.deepEqual(normalizeSteerResult({ status: 'queued', subagent_id: 's', text: 'go' }, 'fallback', 'fallback'),
    { status: 'queued', subagentId: 's', text: 'go' });
  assert.deepEqual(normalizeSteerResult({ status: 'rejected', subagent_id: 's', text: 'go' }, 'fallback', 'fallback'),
    { status: 'rejected', subagentId: 's', text: 'go' });
  assert.deepEqual(normalizeSteerResult({ status: 'weird' }, 'fallback', 'txt'),
    { status: 'rejected', subagentId: 'fallback', text: 'txt' });
  assert.equal(normalizeSteerResult(null, 'fallback', 'txt').status, 'rejected');

  assert.deepEqual(normalizeInterruptResult({ found: true, subagent_id: 's' }, 'fallback'), { found: true, subagentId: 's' });
  assert.deepEqual(normalizeInterruptResult({ found: false, subagent_id: 's' }, 'fallback'), { found: false, subagentId: 's' });
  assert.deepEqual(normalizeInterruptResult(null, 'fallback'), { found: false, subagentId: 'fallback' });

  assert.deepEqual(normalizeKillResult({ status: 'killed', session_id: 'proc', command: 'x' }, 'fallback'),
    { status: 'killed', processId: 'proc', error: null });
  assert.equal(normalizeKillResult({ status: 'already_exited' }, 'p').status, 'already_exited');
  assert.equal(normalizeKillResult({ status: 'not_found' }, 'p').status, 'not_found');
  assert.deepEqual(normalizeKillResult({ status: 'error', error: 'nope' }, 'p'),
    { status: 'error', processId: 'p', error: 'nope' });
  assert.equal(normalizeKillResult({ status: 'garbage' }, 'p').status, 'error');
  assert.equal(normalizeKillResult(null, 'p').status, 'error');

  assert.deepEqual(normalizeStopResult({ killed: 2, delegations: 1 }), { killed: 2, delegations: 1 });
  assert.deepEqual(normalizeStopResult({ killed: 'bad', delegations: -3 }), { killed: 0, delegations: 0 });
  assert.deepEqual(normalizeStopResult(null), { killed: 0, delegations: 0 });

  assert.deepEqual(normalizeDelegationPauseResult({ paused: true }, false), { paused: true });
  assert.deepEqual(normalizeDelegationPauseResult({}, true), { paused: true });
  assert.deepEqual(normalizeDelegationPauseResult(null, false), { paused: false });
}

// ---------------------------------------------------------------- ended-subagent retention
{
  const t = 1_700_000_100;
  const running = sub({ id: 's-run', status: 'running', startedAt: 1_700_000_000, acceptingSteer: true });
  const queued = sub({ id: 's-queued', status: 'queued', startedAt: 1_700_000_010, acceptingSteer: false });
  const first = mergeSubagentList(null, [queued, running], { nowSeconds: t });
  assert.deepEqual(first.map((s) => s.id), ['s-run', 's-queued']);
  const delegation = sub({
    id: 'delegation:d:0', origin: 'delegation', status: 'failed', statusLabel: '失敗',
    startedAt: 1_700_000_001, endedAt: 1_700_000_050,
  });
  const withDelegation = mergeSubagentList(first, [queued, delegation], { nowSeconds: t });
  assert.deepEqual(withDelegation.map((s) => s.id), ['s-queued', 'delegation:d:0', 's-run']);
  const endedRun = withDelegation.find((s) => s.id === 's-run')!;
  assert.equal(endedRun.status, 'ended');
  assert.equal(endedRun.statusLabel, '終了');
  assert.equal(endedRun.endedAt, t);
  assert.equal(endedRun.acceptingSteer, false);
  assert.equal(endedRun.retained, true);
  assert.equal(endedRun.startedAt, 1_700_000_000);

  const next = mergeSubagentList(withDelegation, [queued], { nowSeconds: t + 100 });
  assert.deepEqual(next.map((s) => s.id), ['s-queued', 's-run']);
  const retainedRun = next.find((s) => s.id === 's-run')!;
  assert.equal(retainedRun.endedAt, t);
  assert.equal(retainedRun.retained, true);

  const back = mergeSubagentList(next, [running, queued], { nowSeconds: t + 200 });
  assert.equal(back.length, 2);
  const revived = back.find((s) => s.id === 's-run')!;
  assert.equal(revived.status, 'running');
  assert.equal(revived.retained, false);
  assert.equal(back.some((s) => s.status === 'ended'), false);

  const many: SubagentView[] = Array.from({ length: 25 }, (_, i) => sub({
    id: `old-${i}`, status: 'ended', startedAt: 1000 + i, endedAt: 2000 + i, retained: true, statusLabel: '終了',
  }));
  const capped = mergeSubagentList(many, [], { nowSeconds: t, cap: 20 });
  assert.equal(capped.length, 20);
  assert.ok(capped.every((s) => s.status === 'ended' && s.retained));
  assert.equal(capped[0].id, 'old-24');
  assert.equal(capped[19].id, 'old-5');
  assert.ok(!capped.some((s) => s.id === 'old-0'));
  assert.equal(mergeSubagentList(many, [], { nowSeconds: t }).length, MAX_RETAINED_ENDED_SUBAGENTS);
  assert.deepEqual(mergeSubagentList(null, null), []);
  assert.equal(mergeSubagentList([sub({ id: 'x' })], null, { nowSeconds: t })[0].status, 'ended');
}

// ---------------------------------------------------------------- section outcomes: independent failures / -32601
{
  const demoUnavailable = new Error('デモモードでは利用できません');
  const permission = new JsonRpcGatewayError('denied', { code: 4003, data: { reason: 'permission_denied' } });
  assert.deepEqual(await captureSection(async () => ['a']), { ok: true, data: ['a'] });
  assert.deepEqual(await captureSection(async () => { throw methodNotFound; }),
    { ok: false, unavailable: true, message: EXECUTION_UNAVAILABLE_MESSAGE });
  assert.deepEqual(await captureSection(async () => { throw demoUnavailable; }),
    { ok: false, unavailable: true, message: EXECUTION_UNAVAILABLE_MESSAGE });
  const denied = await captureSection(async () => { throw permission; });
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.unavailable, false);
    assert.equal(denied.message, 'この操作を行う権限がありません');
  }
  const idle = idleSection<SubagentView[]>();
  assert.equal(beginSection(idle).status, 'loading');
  const readySection: SectionState<ProcessView[]> = { status: 'ready', data: [proc({ id: 'p1' })], error: null };
  assert.equal(beginSection(readySection), readySection);
  const failed = applySectionOutcome(readySection, { ok: false, unavailable: false, message: '操作に失敗しました' });
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, '操作に失敗しました');
  assert.equal(failed.data, readySection.data);
  const readyDelegation: SectionState<DelegationView> = { status: 'ready', data: { paused: false }, error: null };
  const unavailableDelegation = applySectionOutcome(readyDelegation,
    { ok: false, unavailable: true, message: EXECUTION_UNAVAILABLE_MESSAGE });
  assert.equal(unavailableDelegation.status, 'unavailable');
  assert.equal(unavailableDelegation.error, null);
  assert.equal(unavailableDelegation.data, readyDelegation.data);

  const subOutcome = await captureSection(async () => [sub({ id: 'fresh' })]);
  const procOutcome = await captureSection(async () => [proc({ id: 'p2' })]);
  const autoOutcome = await captureSection(async (): Promise<AutomationRow[]> => []);
  const mergedSubs = applySectionOutcome(
    { status: 'ready', data: [sub({ id: 'gone' })], error: null },
    subOutcome,
    (old, fresh) => mergeSubagentList(old, fresh, { nowSeconds: 900 }),
  );
  assert.equal(mergedSubs.status, 'ready');
  assert.equal(mergedSubs.data?.find((s) => s.id === 'gone')?.status, 'ended');
  assert.equal(mergedSubs.data?.find((s) => s.id === 'gone')?.endedAt, 900);
  assert.equal(applySectionOutcome(idleSection<ProcessView[]>(), procOutcome).data?.[0].id, 'p2');
  assert.deepEqual(applySectionOutcome(idleSection<AutomationRow[]>(), autoOutcome).data, []);
}

// ---------------------------------------------------------------- action result messages
assert.deepEqual(steerResultMessage('queued'), { ok: true, message: 'ステアリングを送信しました' });
assert.deepEqual(steerResultMessage('rejected'), { ok: false, message: 'ステアリングを受け付けられませんでした' });
assert.deepEqual(interruptResultMessage(true), { ok: true, message: 'サブエージェントを中断しました' });
assert.deepEqual(interruptResultMessage(false), { ok: false, message: 'サブエージェントはすでに終了しています' });
assert.deepEqual(killResultMessage('killed'), { ok: true, message: 'プロセスを停止しました' });
assert.equal(killResultMessage('already_exited').ok, false);
assert.equal(killResultMessage('not_found').ok, false);
assert.equal(killResultMessage('error', 'denied').message, 'プロセスを停止できませんでした（denied）');
assert.deepEqual(stopResultMessage(2, 1), { ok: true, message: 'バックグラウンドプロセスを2件停止しました（委任を1件中断）' });
assert.deepEqual(stopResultMessage(0, 0), { ok: false, message: '停止するプロセスはありませんでした' });
assert.deepEqual(stopResultMessage(0, 2), { ok: true, message: '実行中の委任を2件中断しました' });
assert.deepEqual(delegationPauseResultMessage(true), { ok: true, message: '新しい委任を一時停止しました' });
assert.deepEqual(delegationPauseResultMessage(false), { ok: true, message: '新しい委任の一時停止を解除しました' });

// ---------------------------------------------------------------- API: read/write routing, params, outcomes
type Call = { kind: 'read' | 'write'; method: string; params?: Record<string, unknown> };
function fakeClient(handler: (method: string, params?: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  const client: ExecutionClient = {
    readRpc: async <T,>(method: string, params?: Record<string, unknown>): Promise<T> => {
      calls.push({ kind: 'read', method, params });
      return await handler(method, params) as T;
    },
    writeRpc: async <T,>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      calls.push({ kind: 'write', method, params });
      return await handler(method, params) as T;
    },
  };
  return { client, calls };
}

{
  const payloads: Record<string, unknown> = {
    'subagent.list': { subagents: [{ subagent_id: 's1', status: 'running', accepting_steer: true }], delegations: [] },
    'process.list': { processes: [{ session_id: 'p1', command: 'sleep 10', status: 'running' }] },
    'session.control.read': { control: { goal: { title: 'g', status: 'active' }, loop: null, heartbeat: null } },
    'delegation.status': { active: [], paused: true, max_spawn_depth: 2, max_concurrent_children: 4 },
    'subagent.tail': { subagent_id: 's1', available: true, text: 'tail' },
    'subagent.steer': { status: 'rejected', subagent_id: 's1', text: 'hello' },
    'subagent.interrupt': { found: false, subagent_id: 's1' },
    'process.kill': { status: 'already_exited', session_id: 'p1', exit_code: 0 },
    'process.stop': { killed: 3, delegations: 1 },
    'delegation.pause': { paused: true },
  };
  const { client, calls } = fakeClient((method) => payloads[method]);
  const subs = await fetchSubagentList(client, 'default', 'sess-1');
  assert.equal(subs.length, 1);
  assert.equal(subs[0].statusLabel, '実行中');
  const procs = await fetchProcessList(client, 'default', 'sess-1');
  assert.equal(procs[0].id, 'p1');
  assert.equal(procs[0].running, true);
  const auto = await fetchAutomation(client, 'default', 'sess-1');
  assert.equal(auto[0].kind, 'goal');
  assert.deepEqual(await fetchDelegationStatus(client, 'default'), { paused: true });
  assert.deepEqual(await fetchSubagentTail(client, 'default', 'sess-1', 's1'),
    { available: true, text: 'tail', truncated: false });
  assert.equal((await steerSubagent(client, 'default', 'sess-1', 's1', 'hello')).status, 'rejected');
  assert.equal((await interruptSubagent(client, 'default', 'sess-1', 's1')).found, false);
  assert.equal((await killProcess(client, 'default', 'sess-1', 'p1')).status, 'already_exited');
  assert.deepEqual(await stopProcesses(client, 'default', 'sess-1'), { killed: 3, delegations: 1 });
  assert.deepEqual(await pauseDelegation(client, 'default', true), { paused: true });

  assert.deepEqual(calls.map((c) => [c.kind, c.method]), [
    ['read', 'subagent.list'],
    ['read', 'process.list'],
    ['write', 'session.control.read'],
    ['read', 'delegation.status'],
    ['write', 'subagent.tail'],
    ['write', 'subagent.steer'],
    ['write', 'subagent.interrupt'],
    ['write', 'process.kill'],
    ['write', 'process.stop'],
    ['write', 'delegation.pause'],
  ]);
  assert.deepEqual(calls[0].params, { session_id: 'sess-1', profile: 'default' });
  assert.deepEqual(calls[1].params, { session_id: 'sess-1', profile: 'default' });
  assert.deepEqual(calls[2].params, { session_id: 'sess-1', profile: 'default' });
  assert.deepEqual(calls[3].params, { profile: 'default' });
  assert.deepEqual(calls[4].params, { session_id: 'sess-1', profile: 'default', subagent_id: 's1' });
  assert.deepEqual(calls[5].params, { session_id: 'sess-1', profile: 'default', subagent_id: 's1', text: 'hello' });
  assert.deepEqual(calls[6].params, { session_id: 'sess-1', profile: 'default', subagent_id: 's1' });
  assert.deepEqual(calls[7].params, { session_id: 'sess-1', process_id: 'p1', profile: 'default' });
  assert.deepEqual(calls[8].params, { session_id: 'sess-1', profile: 'default' });
  assert.deepEqual(calls[9].params, { paused: true, profile: 'default' });
}
{
  const { client } = fakeClient((method) => method === 'subagent.steer'
    ? { status: 'queued', subagent_id: 's', text: 'x' } : {});
  assert.equal((await steerSubagent(client, 'default', 'sess', 's', 'x')).status, 'queued');
}
{
  // One section (-32601 on delegation.status) does not break the other three.
  const { client } = fakeClient((method) => {
    if (method === 'delegation.status') throw new JsonRpcGatewayError('Method not found', { code: -32601 });
    if (method === 'process.list') return { processes: [{ session_id: 'p', command: 'x', status: 'running' }] };
    if (method === 'subagent.list') return { subagents: [{ subagent_id: 's', status: 'running' }] };
    if (method === 'session.control.read') return { control: { goal: null, loop: null, heartbeat: null } };
    return {};
  });
  const [s, p, a, d] = await Promise.all([
    captureSection(() => fetchSubagentList(client, 'default', 'sess')),
    captureSection(() => fetchProcessList(client, 'default', 'sess')),
    captureSection(() => fetchAutomation(client, 'default', 'sess')),
    captureSection(() => fetchDelegationStatus(client, 'default')),
  ]);
  const subagents = applySectionOutcome(idleSection<SubagentView[]>(), s);
  const processes = applySectionOutcome(idleSection<ProcessView[]>(), p);
  const automation = applySectionOutcome(idleSection<AutomationRow[]>(), a);
  const delegation = applySectionOutcome(idleSection<DelegationView>(), d);
  assert.equal(subagents.status, 'ready');
  assert.equal(subagents.data?.length, 1);
  assert.equal(processes.status, 'ready');
  assert.equal(processes.data?.[0].running, true);
  assert.equal(automation.status, 'ready');
  assert.deepEqual(automation.data, []);
  assert.equal(delegation.status, 'unavailable');
  assert.equal(delegation.error, null);
}

// ---------------------------------------------------------------- DemoBackend end-to-end
{
  const backend = new DemoBackend();
  const client: ExecutionClient = {
    readRpc: async <T,>(method: string, params?: Record<string, unknown>) => await backend.rpc(method, params) as T,
    writeRpc: async <T,>(method: string, params: Record<string, unknown> = {}) => await backend.rpc(method, params) as T,
  };
  const profile = 'default';
  const sessionId = 'bot-default';

  // Seeded subagents: one running + accepting steer, one queued; other conversations stay empty.
  const live = await fetchSubagentList(client, profile, sessionId);
  assert.equal(live.length, 2);
  const running = live.find((s) => s.status === 'running')!;
  const queued = live.find((s) => s.status === 'queued')!;
  assert.ok(running && queued);
  assert.equal(running.acceptingSteer, true);
  assert.equal(running.statusLabel, '実行中');
  assert.equal(queued.acceptingSteer, false);
  assert.equal(queued.statusLabel, '待機中');
  assert.deepEqual(await fetchSubagentList(client, profile, 'demo-books'), []);
  assert.deepEqual(await fetchProcessList(client, profile, 'demo-books'), []);
  assert.deepEqual(await fetchAutomation(client, profile, 'demo-books'), []);
  await assert.rejects(fetchSubagentList(client, profile, 'missing-session'),
    (error: unknown) => executionErrorKind(error) === 'not_found');

  // Tail grows on each read for the running child; the queued child has no transcript yet.
  const tail1 = await fetchSubagentTail(client, profile, sessionId, running.id);
  assert.equal(tail1.available, true);
  const tail2 = await fetchSubagentTail(client, profile, sessionId, running.id);
  assert.ok(tail2.text.length > tail1.text.length);
  assert.deepEqual(await fetchSubagentTail(client, profile, sessionId, queued.id),
    { available: false, text: '', truncated: false });

  // Steer queues for the running child (and appends to tail), rejects for the queued child without throwing.
  assert.equal((await steerSubagent(client, profile, sessionId, running.id, '時刻を先に確認して')).status, 'queued');
  const tail3 = await fetchSubagentTail(client, profile, sessionId, running.id);
  assert.ok(tail3.text.includes('[steer] 時刻を先に確認して'));
  assert.equal((await steerSubagent(client, profile, sessionId, queued.id, '止まって')).status, 'rejected');
  await assert.rejects(steerSubagent(client, profile, sessionId, running.id, '   '), /invalid_params/);

  // Interrupt removes the child; repeating reports found:false.
  assert.equal((await interruptSubagent(client, profile, sessionId, running.id)).found, true);
  assert.equal((await interruptSubagent(client, profile, sessionId, running.id)).found, false);
  const afterInterrupt = await fetchSubagentList(client, profile, sessionId);
  assert.deepEqual(afterInterrupt.map((s) => s.id), [queued.id]);
  assert.equal((await fetchSubagentTail(client, profile, sessionId, running.id)).available, false);

  // Processes: one running with output tail, one exited.
  const procs = await fetchProcessList(client, profile, sessionId);
  assert.equal(procs.length, 2);
  const runningProc = procs.find((p) => p.running)!;
  const exitedProc = procs.find((p) => !p.running)!;
  assert.ok(runningProc && exitedProc);
  assert.ok(runningProc.outputTail.length > 0);
  assert.equal(exitedProc.exitCode, 2);
  assert.equal((await killProcess(client, profile, sessionId, exitedProc.id)).status, 'already_exited');
  assert.equal((await killProcess(client, profile, sessionId, 'demo-proc-missing')).status, 'not_found');
  assert.equal((await killProcess(client, profile, sessionId, runningProc.id)).status, 'killed');
  assert.equal((await killProcess(client, profile, sessionId, runningProc.id)).status, 'already_exited');
  const afterKill = await fetchProcessList(client, profile, sessionId);
  assert.ok(afterKill.every((p) => !p.running));
  assert.equal(afterKill.find((p) => p.id === runningProc.id)?.completionReason, 'killed');

  // Session-scoped stop-all: interrupts the remaining child; fresh demo kills its running process too.
  assert.deepEqual(await stopProcesses(client, profile, sessionId), { killed: 0, delegations: 1 });
  assert.deepEqual(await fetchSubagentList(client, profile, sessionId), []);
  const fresh = new DemoBackend();
  const freshClient: ExecutionClient = {
    readRpc: async <T,>(method: string, params?: Record<string, unknown>) => await fresh.rpc(method, params) as T,
    writeRpc: async <T,>(method: string, params: Record<string, unknown> = {}) => await fresh.rpc(method, params) as T,
  };
  assert.deepEqual(await stopProcesses(freshClient, profile, sessionId), { killed: 1, delegations: 2 });
  assert.deepEqual((await fetchProcessList(freshClient, profile, sessionId)).filter((p) => p.running), []);

  // Automation is read-only: active goal with subgoals + paused loop.
  const automation = await fetchAutomation(client, profile, sessionId);
  assert.deepEqual(automation.map((r) => r.kind), ['goal', 'loop']);
  assert.equal(automation[0].kindLabel, 'ゴール');
  assert.equal(automation[0].statusLabel, '実行中');
  assert.ok(automation[0].detail?.includes('サブゴール 3件'));
  assert.ok(automation[0].detail?.includes('ターン 2/8'));
  assert.equal(automation[1].statusLabel, '一時停止');

  // Global delegation pause flag is reported by delegation.status.
  assert.deepEqual(await fetchDelegationStatus(client, profile), { paused: false });
  assert.deepEqual(await pauseDelegation(client, profile, true), { paused: true });
  assert.deepEqual(await fetchDelegationStatus(client, profile), { paused: true });
  assert.deepEqual(await pauseDelegation(client, profile, false), { paused: false });
  assert.deepEqual(await fetchDelegationStatus(client, profile), { paused: false });

  // The interrupted child is retained as a neutral ended row by the hook's merge helper.
  const retained = mergeSubagentList(live, afterInterrupt, { nowSeconds: 1_800_000_000 });
  const ended = retained.find((s) => s.id === running.id)!;
  assert.equal(ended.status, 'ended');
  assert.equal(ended.statusLabel, '終了');
  assert.equal(ended.retained, true);
  assert.equal(ended.endedAt, 1_800_000_000);

  backend.dispose();
  fresh.dispose();
}

console.log('OK: Execution logic / API / demo');
