// bun poc/test-model-thinking-sheet.ts — #170 Model & Thinking sheet pure logic and RPC wrappers:
// scope derivation, thinking toggle/restore, clamp-on-model-change, favorites filtering/order/selection,
// Fast/Approve availability (capabilities, draft) and the exact config/session.mutate wire shapes.
import assert from 'node:assert/strict';
import {
  approveChip, buildModelSheetView, canTurnThinkingOff, clampedThinking, confirmApproveWrite, deferredMutation,
  fastChip, fastOn, favoriteRows, modelHandoffMode, resetApproveProbe, restoredThinking, sessionModelPayload,
  settleApproveProbe, sheetAvailable, sheetInfoOf, sheetScope, startApproveProbe, thinkingLabel, thinkingOn,
  toggledThinking, UNKNOWN_APPROVE,
} from '../src/features/bots/model-sheet';
import { saveAgentModel } from '../src/features/chat/logic/agent-model';
import {
  getSessionFast, getSessionYolo, parseReasoningLevel, setSessionReasoning, setSessionServiceTier, setSessionYolo,
  type ChatTransport,
} from '../src/features/chat/logic/api';
import type { ModelOptionsResult } from '../src/hermes/vendor/gateway-contract.generated';

// --- scope derivation ---
assert.equal(sheetScope('main'), 'agent');
assert.equal(sheetScope('session'), 'session');
assert.equal(sheetScope('draft'), 'draft');

// --- thinking toggle / restore / labels ---
assert.equal(thinkingLabel('off'), 'オフ');
assert.equal(thinkingLabel('minimal'), '最小');
assert.equal(thinkingLabel('medium'), '中');
assert.equal(thinkingLabel('xhigh'), '特高');
assert.equal(thinkingOn('off'), false);
assert.equal(thinkingOn(null), false);
assert.equal(thinkingOn('low'), true);
assert.equal(canTurnThinkingOff(['off', 'low']), true);
assert.equal(canTurnThinkingOff(['low', 'high']), false);

const full = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
const lowHigh = ['low', 'medium', 'high'] as const;
assert.equal(restoredThinking('high', full, 'm'), 'high');
assert.equal(restoredThinking('ultra', lowHigh, 'm'), 'high'); // clamped to the strongest allowed
assert.equal(restoredThinking(null, full, 'm'), 'medium'); // default when nothing was used yet
assert.equal(restoredThinking('off', full, 'm'), 'medium'); // 'off' is not restorable
assert.equal(restoredThinking('medium', ['low', 'minimal'], 'm'), 'low'); // medium not allowed -> weaker
assert.equal(restoredThinking('medium', ['low', 'high', 'max'], 'kimi-k3'), 'high'); // K3's declared medium→high
assert.equal(restoredThinking('high', [], 'm'), null);

assert.equal(toggledThinking('high', 'low', ['off', 'low', 'high'], 'm'), 'off'); // ON→OFF when 'off' is allowed
assert.equal(toggledThinking('high', 'low', ['low', 'high'], 'm'), null); // ON→OFF unavailable without 'off'
assert.equal(toggledThinking('off', 'xhigh', ['off', 'low', 'medium', 'high'], 'm'), 'high'); // OFF→ON restores clamped last
assert.equal(toggledThinking('off', null, ['off', 'low', 'medium', 'high'], 'm'), 'medium'); // else default clamp
assert.equal(toggledThinking(undefined, 'high', ['off', 'low', 'high'], 'm'), 'high');
assert.equal(toggledThinking('high', null, [], 'm'), null); // unsupported model

// --- clamp-on-model-change ---
assert.equal(clampedThinking('xhigh', ['off', 'low', 'medium', 'high'], 'claude-opus-4.6'), 'high');
assert.equal(clampedThinking('off', lowHigh, 'm'), 'low'); // 'off' not allowed on the new model
assert.equal(clampedThinking('medium', full, 'm'), null); // already allowed: no write
assert.equal(clampedThinking(null, full, 'm'), null); // unknown current: no write
assert.equal(clampedThinking('high', [], 'm'), null); // no levels: no write
assert.equal(clampedThinking('medium', ['low', 'high', 'max'], 'kimi-k3'), 'high');
assert.equal(clampedThinking('xhigh', ['high', 'max'], 'glm-5.2'), 'max');
assert.equal(clampedThinking('high', ['low', 'high'], 'kimi-k3'), null);

// --- favorites filter, stored order and selection ---
const options: ModelOptionsResult = {
  model: 'opus',
  provider: 'anthropic',
  providers: [
    { slug: 'anthropic', name: 'Anthropic', authenticated: true, models: ['opus', 'sonnet', 'gone'],
      unavailable_models: ['gone'] },
    { slug: 'moon', name: 'Moon Demo', authenticated: true, models: ['luna', 'moon'] },
    { slug: 'locked', name: 'Locked', authenticated: false, models: ['secret'] },
  ],
};
const favorites = [
  { provider: 'moon', model: 'luna' },
  { provider: 'anthropic', model: 'opus' },
  { provider: 'missing', model: 'luna' },
  { provider: 'anthropic', model: 'nope' },
  { provider: 'anthropic', model: 'gone' },
  { provider: 'locked', model: 'secret' },
  { provider: 'moon', model: 'luna' },
];
const favRows = favoriteRows(options, favorites, { model: 'opus', provider: 'anthropic' });
assert.deepEqual(favRows.map((r) => [r.ref.provider, r.ref.model, r.label, r.providerName]), [
  ['moon', 'luna', 'luna', 'Moon Demo'],
  ['anthropic', 'opus', 'opus', 'Anthropic'],
]);
assert.deepEqual(favRows.map((r) => r.selected), [false, true]);
assert.equal(favoriteRows(options, favorites, { model: 'luna', provider: 'anthropic' })[0].selected, false); // same id, other provider
assert.equal(favoriteRows(options, favorites, { model: 'luna', provider: 'moon' })[0].selected, true);
assert.deepEqual(favoriteRows(options, [], { model: 'luna', provider: 'moon' }), []); // no fallback to recent models
assert.deepEqual(favoriteRows(null, favorites, { model: 'luna', provider: 'moon' }), []);

// --- Fast / Approve availability ---
const fastCaps = { fast: true, reasoning: true };
const slowCaps = { fast: false, reasoning: true };
assert.deepEqual(fastChip(fastCaps, 'session', false, 'normal'), { on: false, available: true });
assert.deepEqual(fastChip(fastCaps, 'agent', true, 'fast'), { on: true, available: true });
assert.deepEqual(fastChip(fastCaps, 'session', undefined, 'fast'), { on: true, available: true });
assert.deepEqual(fastChip(fastCaps, 'session', undefined, 'ultrafast'), { on: true, available: true });
assert.deepEqual(fastChip(fastCaps, 'session', false, 'fast'), { on: false, available: true }); // live fast boolean wins
assert.deepEqual(fastChip(fastCaps, 'draft', true, 'fast'), { on: false, available: false, reason: 'draft' });
assert.equal(fastChip(slowCaps, 'session', true, 'fast'), undefined); // model without fast: hidden
assert.equal(fastChip(null, 'session', false, 'normal'), undefined); // unknown capabilities: hidden
assert.equal(fastOn(true, 'normal'), true);
assert.equal(fastOn(undefined, 'fast'), true);
assert.equal(fastOn(undefined, 'normal'), false);

assert.deepEqual(approveChip('session', false, 'manual'), { yolo: false, known: true, mode: 'manual', available: true });
assert.deepEqual(approveChip('agent', true, 'smart'), { yolo: true, known: true, mode: 'smart', available: true });
assert.deepEqual(approveChip('session', undefined, undefined), { yolo: false, known: true, available: true });
assert.deepEqual(approveChip('draft', true, 'manual'), { yolo: true, known: false, mode: 'manual', available: false, reason: 'draft' });
// Unconfirmed Approve (after opening / gateway restart) is unknown and disabled, never asserted off.
assert.deepEqual(approveChip('session', false, 'manual', false),
  { yolo: false, known: false, mode: 'manual', available: false, reason: 'unknown' });
assert.deepEqual(approveChip('agent', true, 'manual', false),
  { yolo: true, known: false, mode: 'manual', available: false, reason: 'unknown' });

// --- Approve probe sequencing: each open starts a new unknown probe; stale answers never overwrite a newer write.
{
  let probe = resetApproveProbe(UNKNOWN_APPROVE);
  assert.equal(probe.known, false);
  const started = startApproveProbe(probe, 'sid');
  probe = started.state;
  assert.equal(probe.known, false);
  assert.equal(probe.sessionId, 'sid');
  assert.deepEqual(settleApproveProbe(probe, started.token, 'sid', true), { ...probe, known: true });
  assert.equal(settleApproveProbe(probe, started.token, 'sid', null).known, false); // failed/unknown query stays unknown
  assert.equal(settleApproveProbe(probe, started.token, 'other', true).known, false); // another session's answer ignored
  const newer = startApproveProbe(probe, 'sid'); // a newer open/query invalidates the old token
  assert.equal(settleApproveProbe(newer.state, started.token, 'sid', true).known, false);
  const written = confirmApproveWrite(newer.state, 'sid'); // local write confirms and invalidates the in-flight probe
  assert.equal(written.known, true);
  assert.equal(settleApproveProbe(written, newer.token, 'sid', false).known, true);
  assert.equal(settleApproveProbe(written, newer.token, 'sid', false).token, written.token);
}

// --- live info parsing (snapshot info / session.info payload) ---
assert.deepEqual(sheetInfoOf({
  model: 'x', reasoning_effort: 'xhigh', service_tier: 'fast', fast: true, yolo: true, approval_mode: 'smart',
}), { reasoning: 'xhigh', serviceTier: 'fast', fast: true, yolo: true, approvalMode: 'smart' });
assert.deepEqual(sheetInfoOf({ reasoning_effort: 'none' }), { reasoning: 'off' });
assert.deepEqual(sheetInfoOf({ reasoning_effort: null, reasoning_effort_wire: 'high' }), { reasoning: 'high' });
assert.deepEqual(sheetInfoOf({ reasoning_effort: 'bogus', fast: false }), { fast: false });
assert.deepEqual(sheetInfoOf({ service_tier: '  ' }), {});
assert.deepEqual(sheetInfoOf(null), {});
assert.equal(parseReasoningLevel('none'), 'off');
assert.equal(parseReasoningLevel('off'), 'off');
assert.equal(parseReasoningLevel(' High '), 'high');

// --- view-model building ---
const sheetOptions: ModelOptionsResult = {
  model: 'claude-opus-4.6',
  provider: 'anthropic',
  providers: [
    { slug: 'anthropic', name: 'Anthropic', authenticated: true, models: ['claude-opus-4.6', 'kimi-k3', 'muted'],
      capabilities: {
        'claude-opus-4.6': { fast: true, reasoning: true },
        'kimi-k3': { fast: false, reasoning: true },
        muted: { fast: false, reasoning: false },
      } },
    { slug: 'other', name: 'Other', authenticated: true, models: ['kimi-k3'] },
  ],
};
const agentDefault = { model: 'claude-opus-4.6', provider: 'anthropic' };
const draftView = buildModelSheetView({
  scope: 'draft', options: sheetOptions, current: agentDefault, agentDefault, reasoning: 'high',
  fast: false, serviceTier: 'normal', yolo: false, approvalMode: 'manual',
  favorites: [{ provider: 'anthropic', model: 'claude-opus-4.6' }], hasDraftOverride: false,
});
assert.equal(draftView.scopeLabel, 'この会話だけ');
assert.deepEqual(draftView.current, {
  model: 'claude-opus-4.6', provider: 'anthropic', label: 'claude-opus-4.6', providerName: 'Anthropic', isAgentDefault: true,
});
assert.equal(draftView.thinking.supported, true);
assert.deepEqual(draftView.thinking.levels, ['off', 'low', 'medium', 'high', 'max']);
assert.equal(draftView.thinking.value, 'high');
assert.equal(draftView.thinking.on, true);
assert.equal(draftView.thinking.canToggle, true); // 'off' is allowed
assert.equal(draftView.thinking.labelOf('medium'), '中');
assert.deepEqual(draftView.fast, { on: false, available: false, reason: 'draft' });
assert.deepEqual(draftView.approve, { yolo: false, known: false, mode: 'manual', available: false, reason: 'draft' });
assert.equal(draftView.favorites[0].selected, true);
assert.equal(draftView.canResetToAgentDefault, false);
assert.equal(draftView.resetPinsAgentDefault, false);
assert.deepEqual(draftView.triggerLabel, { model: 'claude-opus-4.6', thinking: '高' });

// Draft with an override can be reset (clears model + reasoning and follows the default again).
const draftOverrideView = buildModelSheetView({
  scope: 'draft', options: sheetOptions, current: { model: 'kimi-k3', provider: 'other' }, agentDefault,
  reasoning: 'off', hasDraftOverride: true, favorites: [],
});
assert.equal(draftOverrideView.current.isAgentDefault, false);
assert.equal(draftOverrideView.canResetToAgentDefault, true);
assert.equal(draftOverrideView.resetPinsAgentDefault, false);
assert.equal(draftOverrideView.thinking.on, false);
assert.equal(draftOverrideView.thinking.canToggle, true); // OFF→ON available even without 'off' in levels
assert.deepEqual(draftOverrideView.triggerLabel, { model: 'kimi-k3' });
assert.equal(draftOverrideView.fast, undefined); // kimi-k3 has fast: false
assert.deepEqual(draftOverrideView.approve, { yolo: false, known: false, available: false, reason: 'draft' }); // unknown mode omitted

// Side session equal to the Agent default: nothing to reset, reset still pins (UI wording flag).
const sessionSame = buildModelSheetView({
  scope: 'session', options: sheetOptions, current: agentDefault, agentDefault, reasoning: 'medium',
  fast: true, serviceTier: 'fast', yolo: true, approvalMode: 'manual', favorites: [],
});
assert.equal(sessionSame.current.isAgentDefault, true);
assert.equal(sessionSame.canResetToAgentDefault, false);
assert.equal(sessionSame.resetPinsAgentDefault, true);
assert.deepEqual(sessionSame.fast, { on: true, available: true });
assert.deepEqual(sessionSame.approve, { yolo: true, known: true, mode: 'manual', available: true });

// Side session on another model can reset; a reasoning-disabled model has unsupported thinking + no Fast.
const sessionOther = buildModelSheetView({
  scope: 'session', options: sheetOptions, current: { model: 'muted', provider: 'anthropic' }, agentDefault,
  reasoning: 'high', favorites: [],
});
assert.equal(sessionOther.current.isAgentDefault, false);
assert.equal(sessionOther.canResetToAgentDefault, true);
assert.equal(sessionOther.thinking.supported, false);
assert.equal(sessionOther.thinking.canToggle, false);
assert.equal(sessionOther.thinking.on, false);
assert.deepEqual(sessionOther.thinking.levels, []);
assert.equal(sessionOther.fast, undefined);

// ON→OFF unavailable when the model cannot disable reasoning (can_disable_reasoning: false).
const noOffOptions: ModelOptionsResult = {
  providers: [{ slug: 'p', name: 'P', authenticated: true, models: ['safe'],
    capabilities: { safe: { fast: true, reasoning: true, can_disable_reasoning: false } } }],
};
const noOffView = buildModelSheetView({
  scope: 'agent', options: noOffOptions, current: { model: 'safe', provider: 'p' }, reasoning: 'medium', favorites: [],
});
assert.deepEqual(noOffView.thinking.levels, ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
assert.equal(noOffView.thinking.on, true);
assert.equal(noOffView.thinking.canToggle, false);
assert.equal(noOffView.current.isAgentDefault, true);
assert.equal(noOffView.scopeLabel, 'Agent 既定');
assert.equal(noOffView.canResetToAgentDefault, false);
assert.equal(noOffView.resetPinsAgentDefault, false);

// Unknown live Approve state (before `config.get yolo` answers) is exposed as known:false and disabled.
const unknownApproveView = buildModelSheetView({
  scope: 'session', options: sheetOptions, current: agentDefault, agentDefault, reasoning: 'medium',
  yolo: false, yoloKnown: false, approvalMode: 'manual', favorites: [],
});
assert.deepEqual(unknownApproveView.approve,
  { yolo: false, known: false, mode: 'manual', available: false, reason: 'unknown' });
const knownOffApproveView = buildModelSheetView({
  scope: 'session', options: sheetOptions, current: agentDefault, agentDefault, reasoning: 'medium',
  yolo: false, yoloKnown: true, approvalMode: 'manual', favorites: [],
});
assert.deepEqual(knownOffApproveView.approve,
  { yolo: false, known: true, mode: 'manual', available: true });

// --- draft write window + /model handoff re-check (#170 finding 4) ---
assert.equal(sheetAvailable({ writable: true, editing: false, ready: true, draftCreating: false }), true);
assert.equal(sheetAvailable({ writable: true, editing: false, ready: true, draftCreating: true }), false);
assert.equal(sheetAvailable({ writable: false, editing: false, ready: true, draftCreating: false }), false);
assert.equal(modelHandoffMode({ startedAsDraft: true, promoted: false, hasSession: false, isMain: false, sending: false }), 'draft');
assert.equal(modelHandoffMode({ startedAsDraft: true, promoted: false, hasSession: false, isMain: false, sending: true }), 'refuse');
assert.equal(modelHandoffMode({ startedAsDraft: true, promoted: true, hasSession: true, isMain: false, sending: true }), 'session');
assert.equal(modelHandoffMode({ startedAsDraft: false, promoted: false, hasSession: true, isMain: false, sending: false }), 'session');
assert.equal(modelHandoffMode({ startedAsDraft: false, promoted: false, hasSession: true, isMain: true, sending: false }), 'refuse');

// --- side-session model mutation carries the clamped thinking in one payload; deferred answers are not applied yet ---
assert.deepEqual(sessionModelPayload('kimi-k3', 'other', 'high'), { model: 'kimi-k3', provider: 'other', reasoning: 'high' });
assert.deepEqual(sessionModelPayload('kimi-k3', 'other', 'off'), { model: 'kimi-k3', provider: 'other', reasoning: 'none' });
assert.deepEqual(sessionModelPayload('claude-opus-4.6', 'anthropic', null), { model: 'claude-opus-4.6', provider: 'anthropic' });
assert.equal(deferredMutation({ status: 'deferred' }), true);
assert.equal(deferredMutation({ status: 'applied' }), false);
assert.equal(deferredMutation(null), false);

// --- shared Agent model save (sheet + bot-scope ModelPicker): clamp, lookup, rollback, confirm flow ---
{
  const agentCalls: unknown[][] = [];
  let reasoning = 'xhigh';
  let confirmNext = false;
  let failReasoningWrite = false;
  const agentClient = {
    async readRpc(...args: unknown[]) {
      agentCalls.push(['read', ...args]);
      const params = args[1] as { key?: string };
      if (params?.key === 'reasoning') return { value: reasoning };
      throw Error('unexpected read');
    },
    async writeRpc(...args: unknown[]) {
      agentCalls.push(['write', ...args]);
      const [method, params] = args as [string, Record<string, unknown>];
      if (method === 'profiles.configure') {
        if (confirmNext) return { confirm_required: true, confirm_message: 'expensive model' };
        return { applied: { model: true } };
      }
      if (method === 'config.set') {
        if (failReasoningWrite) throw Error('write failed');
        reasoning = String(params.value);
        return { key: 'reasoning', value: reasoning, scope: 'global' };
      }
      throw Error(`unexpected write ${method}`);
    },
  } as unknown as ChatTransport;
  const options = sheetOptions;
  // Confirm-required: nothing else is read or written.
  confirmNext = true;
  const confirmResult = await saveAgentModel(agentClient, 'bot', { model: 'claude-opus-4.6', provider: 'anthropic' }, options, { sessionId: 's1' });
  assert.deepEqual(confirmResult, { ok: false, confirmRequired: true, confirmMessage: 'expensive model' });
  assert.deepEqual(agentCalls.map((c) => c[1]), ['profiles.configure']);
  agentCalls.length = 0;
  confirmNext = false;
  // The picker path looks the current level up with the live session id, clamps xhigh -> high and writes it once.
  const saved = await saveAgentModel(agentClient, 'bot', { model: 'claude-opus-4.6', provider: 'anthropic' }, options, { sessionId: 's1' });
  assert.deepEqual(saved, { ok: true, clamped: 'high', effortFailed: false });
  assert.deepEqual(agentCalls, [
    ['write', 'profiles.configure', { name: 'bot', model: 'claude-opus-4.6', provider: 'anthropic' }],
    ['read', 'config.get', { key: 'reasoning', profile: 'bot', session_id: 's1' }],
    ['write', 'config.set', { key: 'reasoning', value: 'high', scope: 'global', profile: 'bot', session_id: 's1' }],
  ]);
  agentCalls.length = 0;
  // Sheet path passes the known live level; a failed reasoning write rolls back via the callback.
  reasoning = 'xhigh';
  const writes: string[] = [];
  failReasoningWrite = true;
  const failed = await saveAgentModel(agentClient, 'bot', { model: 'claude-opus-4.6', provider: 'anthropic' }, options, {
    sessionId: 's1', currentReasoning: 'xhigh',
    onReasoningWrite: (l) => writes.push(`write:${l}`),
    onReasoningRollback: (p) => writes.push(`rollback:${p}`),
  });
  assert.deepEqual(failed, { ok: true, clamped: 'high', effortFailed: true });
  assert.deepEqual(writes, ['write:high', 'rollback:xhigh']);
  assert.equal(agentCalls.some((c) => c[1] === 'config.get'), false); // known current level skips the lookup
  failReasoningWrite = false;
  // Already-allowed level: no reasoning write, no rollback.
  agentCalls.length = 0;
  const already = await saveAgentModel(agentClient, 'bot', { model: 'claude-opus-4.6', provider: 'anthropic' }, options, {
    sessionId: 's1', currentReasoning: 'high',
  });
  assert.deepEqual(already, { ok: true, clamped: null, effortFailed: false });
  assert.deepEqual(agentCalls.map((c) => c[1]), ['profiles.configure']);
}

// --- API wrappers: exact session.mutate / config.get / config.set shapes ---
let reply: unknown = {};
const calls: unknown[][] = [];
const client = {
  async readRpc(...args: unknown[]) { calls.push(['read', ...args]); return reply; },
  async writeRpc(...args: unknown[]) { calls.push(['write', ...args]); return reply; },
} as unknown as ChatTransport;

reply = { revision: 4, execution_generation: 2 };
await setSessionReasoning(client, 'sid', 'high', { revision: 3, generation: 2 }, 'bot');
assert.equal(calls.length, 1);
{
  const [kind, method, params] = calls.pop() as [string, string, Record<string, unknown>];
  assert.equal(kind, 'write');
  assert.equal(method, 'session.mutate');
  assert.deepEqual(Object.keys(params).sort(), [
    'expected_generation', 'expected_revision', 'operation', 'payload', 'profile', 'request_id', 'session_id',
  ]);
  assert.equal(typeof params.request_id, 'string');
  assert.deepEqual({ ...params, request_id: 'req' }, {
    session_id: 'sid', request_id: 'req', expected_revision: 3, expected_generation: 2,
    operation: 'reasoning', payload: { effort: 'high' }, profile: 'bot',
  });
}
await setSessionReasoning(client, 'sid', 'off', { revision: 4, generation: 2 }, 'bot');
{
  const [, method, params] = calls.pop() as [string, string, Record<string, unknown>];
  assert.equal(method, 'session.mutate');
  assert.deepEqual(params.payload, { effort: 'none' }); // Hermes' word for off
  assert.equal(params.operation, 'reasoning');
  assert.equal(params.expected_revision, 4);
  assert.equal(params.expected_generation, 2);
}

reply = { value: 'fast' };
assert.equal(await getSessionFast(client, 'sid', 'bot'), 'fast');
assert.deepEqual(calls.pop(), ['read', 'config.get', { key: 'fast', session_id: 'sid', profile: 'bot' }]);
reply = { value: 'ultrafast' };
assert.equal(await getSessionFast(client, 'sid'), 'ultrafast');
assert.deepEqual(calls.pop(), ['read', 'config.get', { key: 'fast', session_id: 'sid' }]);
reply = { value: 'bogus' };
assert.equal(await getSessionFast(client, 'sid', 'bot'), null);

reply = { key: 'service_tier', value: 'fast', scope: 'session' };
await setSessionServiceTier(client, 'sid', true, 'bot');
{
  const [kind, method, params] = calls.pop() as [string, string, Record<string, unknown>];
  assert.equal(kind, 'write');
  assert.equal(method, 'config.set');
  assert.deepEqual(params, { key: 'service_tier', value: 'fast', session_id: 'sid', profile: 'bot' });
  assert.equal('scope' in params, false); // scope is refused as invalid_params on this setter
}
await setSessionServiceTier(client, 'sid', false);
assert.deepEqual(calls.pop(), ['write', 'config.set', { key: 'service_tier', value: 'normal', session_id: 'sid' }]);

reply = { value: '1' };
assert.equal(await getSessionYolo(client, 'sid', 'bot'), true);
assert.deepEqual(calls.pop(), ['read', 'config.get', { key: 'yolo', session_id: 'sid', profile: 'bot' }]);
reply = { value: '0' };
assert.equal(await getSessionYolo(client, 'sid'), false);
assert.deepEqual(calls.pop(), ['read', 'config.get', { key: 'yolo', session_id: 'sid' }]);
reply = { value: 'maybe' };
assert.equal(await getSessionYolo(client, 'sid', 'bot'), null);

reply = { key: 'yolo', value: '1', scope: 'session' };
await setSessionYolo(client, 'sid', true, 'bot');
{
  const [kind, method, params] = calls.pop() as [string, string, Record<string, unknown>];
  assert.equal(kind, 'write');
  assert.equal(method, 'config.set');
  assert.deepEqual(params, { key: 'yolo', value: 'on', session_id: 'sid', profile: 'bot' });
  assert.equal('scope' in params, false);
}
await setSessionYolo(client, 'sid', false);
assert.deepEqual(calls.pop(), ['write', 'config.set', { key: 'yolo', value: 'off', session_id: 'sid' }]);

console.log('Model & Thinking sheet logic and API wrappers passed');
