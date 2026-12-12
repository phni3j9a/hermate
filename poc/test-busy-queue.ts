import assert from 'node:assert/strict';
import { cancelPrompt, chatProfile, replaceQueued, steerQueued, steerSession } from '../src/features/chat/logic/api';
import { busyControl, queueRows, type BusyAction } from '../src/features/chat/logic/queue';
import { confirmSubmission, submitPayload, type Ledger } from '../src/features/chat/logic/submission';
import type { Wire } from '../src/features/chat/logic/thread';
import { HermesClient, TEST_PROFILE } from '../src/hermes/transport/client';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';

const calls: [string, Wire][] = [];
let reply: Wire | Error;
function fake(testProfileOnly = false) {
  const client = new HermesClient({ testProfileOnly, storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
  Object.assign(client, { snap: { ...client.getSnapshot(), writable: true }, rpc: {
    async request(method: string, params: Wire) {
      calls.push([method, params]);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  } });
  return client;
}
const client = fake(), profile = 'bot', session = { session_id: 's', profile };
const control = (action: BusyAction) => busyControl(client, 's', action, profile);
const steer = { kind: 'steer', generation: 7, text: '追記' } as const;
reply = { status: 'queued', text: steer.text, execution_generation: 7, authority_epoch: 1 };
assert.deepEqual(await control(steer), { ok: true, result: reply });
assert.deepEqual(calls.pop(), ['session.steer', { ...session, execution_generation: 7, text: steer.text }]);
for (const reason of ['stale_generation', 'unsupported_control', 'execution_not_ready', 'permission_denied']) {
  reply = new JsonRpcGatewayError('refused', { data: { reason } });
  const r = await control(steer);
  assert.ok(!r.ok && r.reason === reason && r.message);
  assert.equal(r.undelivered, reason !== 'permission_denied');
  if (reason === 'stale_generation') assert.equal(r.stale, true);
}
for (const delivered of [false, undefined]) {
  reply = { status: 'rejected', delivered };
  const r = await control(steer);
  assert.ok(!r.ok && r.undelivered === (delivered === false));
}
reply = Error('timeout');
await assert.rejects(control(steer), /timeout/);
assert.deepEqual(calls.splice(0).map(([m]) => m), Array(7).fill('session.steer')); // no automatic re-admission

const ledger: Ledger = new Map(), payload = { text: '次の依頼', attachments: [] };
const queued = { admission_id: 'a', status: 'queued', execution_generation: null };
reply = queued;
const sent = await submitPayload(client, 's', 'input', payload, ledger, profile);
assert.equal(sent.outcome, 'sent');
assert.equal(ledger.get('input')?.admission, 'a');
assert.deepEqual(calls.pop(), ['prompt.submit', { ...session, submission_id: 'input', text: payload.text }]);
const pending = { ...queued, input_id: 'input', text: payload.text, controls: ['replace', 'steer'] };
const confirmation = await confirmSubmission(client, 's', 'input', undefined, [pending], profile);
assert.equal(confirmation.admission, 'a');
assert.equal(confirmation.outcome, 'sent');
assert.equal(calls.length, 0);
const [row] = queueRows([null, {}, { ...pending, display_kind: 'hidden' }, pending], 7);
assert.ok(row.canEdit && row.canPromote && row.canCancel && !row.cancelInterrupts);
assert.equal(row.inputId, 'input');
assert.equal(row.text, payload.text);
const replace = { kind: 'replace', row, submissionId: 'new', text: '修正' } as const;
const promote = { kind: 'promote', row, generation: 7 } as const;
const target = { ...session, admission_id: 'a' };
reply = { ...queued, admission_id: 'b' };
assert.deepEqual(await control(replace), { ok: true, result: reply });
assert.deepEqual(calls.pop(), ['prompt.replace_queued', { ...target, submission_id: 'new', text: '修正' }]);
const started = { ...pending, status: 'started', execution_generation: 7 };
reply = started;
assert.ok((await control(promote)).ok);
assert.deepEqual(calls.pop(), ['prompt.steer_queued', target]);
reply = { ...queued, status: 'terminal', outcome: 'cancelled' };
assert.ok((await control({ kind: 'cancel', row })).ok);
assert.deepEqual(calls.pop(), ['prompt.cancel', target]);
reply = { ...started, status: 'terminal', outcome: 'completed' };
const finished = await control({ kind: 'cancel', row });
assert.ok(!finished.ok && finished.stale);
assert.deepEqual(calls.pop(), ['prompt.cancel', target]);

const [running, transfer, lost] = queueRows([started, { ...started, steering: true }, { ...pending, status: 'unknown' }], 7);
assert.ok(running.canCancel && running.cancelInterrupts && !running.canEdit && !running.canPromote);
assert.ok(!transfer.canCancel && !transfer.cancelInterrupts && !lost.canCancel);
assert.ok(!queueRows([started], 8)[0].canCancel);
assert.ok(!queueRows([pending], null)[0].canPromote);
for (const controls of [null, undefined, [], ['replace'], ['steer'], 'steer']) {
  const [limited] = queueRows([{ ...pending, controls }], 7);
  assert.ok(limited.canCancel);
  if (!Array.isArray(controls) || !controls.includes('replace')) assert.ok(!(await control({ ...replace, row: limited })).ok);
  if (!Array.isArray(controls) || !controls.includes('steer')) assert.ok(!(await control({ ...promote, row: limited })).ok);
}
for (const action of [{ ...replace, row: running }, { ...promote, generation: 6 }, { kind: 'cancel', row: running },
  { kind: 'cancel', row: running, interruptGeneration: 6 }, { kind: 'cancel', row: transfer }] as const) {
  const r = await control(action);
  assert.ok(!r.ok && r.stale);
}
assert.equal(calls.length, 0);
reply = { ...started, status: 'terminal', outcome: 'interrupted' };
assert.ok((await control({ kind: 'cancel', row: running, interruptGeneration: 7 })).ok);
assert.deepEqual(calls.pop(), ['prompt.cancel', target]);
for (const reason of ['admission_started', 'admission_conflict', 'not_found', 'queue_full', 'session_idle', 'steer_unavailable', 'unsupported_control']) {
  reply = new JsonRpcGatewayError('refused', { data: { reason } });
  const action = ['session_idle', 'steer_unavailable', 'unsupported_control'].includes(reason) ? promote : replace;
  const r = await control(action);
  assert.ok(!r.ok && r.reason === reason && r.message && !r.undelivered);
  assert.equal(r.stale, reason !== 'queue_full');
  assert.equal(calls.splice(0).length, 1);
}

reply = queued;
const guarded = fake(true);
for (const call of [
  (p: string) => steerSession(guarded, 's', 7, '追記', p),
  (p: string) => replaceQueued(guarded, 's', 'a', 'new', '修正', p),
  (p: string) => steerQueued(guarded, 's', 'a', p),
  (p: string) => cancelPrompt(guarded, 's', 'a', p),
]) {
  await assert.rejects(call(profile), /Test authority/);
  assert.equal(calls.length, 0);
  await call(TEST_PROFILE);
  assert.equal(calls.pop()?.[1].profile, TEST_PROFILE);
}
await cancelPrompt(client, 's', 'a');
assert.equal(calls.pop()?.[1].profile, chatProfile());
console.log('busy queue: controls, generation, refusals, reconnect and profile guard passed');
