import assert from 'node:assert/strict';
import { completeTail, markFrame, pendingTail, resumeState, resumeTail, settleTail, tailKey, type Mine, type Tail } from '../src/features/bots/chat-tail';
import { newLive } from '../src/features/bots/live-turn';
import { cancelPrompt, chatProfile, replaceQueued, steerQueued, steerSession } from '../src/features/chat/logic/api';
import { busyControl, queueRows, type BusyAction } from '../src/features/chat/logic/queue';
import { confirmSubmission, submitPayload, type Ledger } from '../src/features/chat/logic/submission';
import { canStop, claimPending, initialThread, queueCompletion, threadReducer, visibleItems, type ThreadAction, type Wire } from '../src/features/chat/logic/thread';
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
reply = { voice_stopped: true };
const voice = await control(steer);
assert.ok(!voice.ok && !voice.stale && voice.reason === 'voice_stopped' && voice.message.includes('補足は送信されていません'));
assert.equal(calls.pop()?.[0], 'session.steer');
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
const [row] = queueRows([null, {}, { ...pending, display_kind: 'hidden' }, pending], 7).rows;
assert.ok(row.canEdit && row.canPromote && row.canCancel);
assert.equal(row.inputId, 'input');
assert.equal(row.text, payload.text);
const replace = { kind: 'replace', row, submissionId: 'new', text: '修正' } as const;
const promote = { kind: 'promote', row, generation: 7 } as const;
const target = { ...session, admission_id: 'a' };
reply = { ...queued, admission_id: 'b' };
assert.deepEqual(await busyControl(client, 's', replace, profile, ledger), { ok: true, result: reply });
assert.equal(ledger.has('input'), false);
assert.deepEqual(ledger.get('new'), { session: 's', admission: 'b', payload: { text: '修正', attachments: [] } });
assert.deepEqual(calls.pop(), ['prompt.replace_queued', { ...target, submission_id: 'new', text: '修正' }]);
const retryLedger: Ledger = new Map([['input', { session: 's', admission: 'a', payload }]]);
reply = new JsonRpcGatewayError('refused', { data: { reason: 'admission_started' } });
assert.ok(!(await busyControl(client, 's', replace, profile, retryLedger)).ok);
assert.deepEqual([...retryLedger.keys()], ['input']);
reply = Error('timeout');
await assert.rejects(busyControl(client, 's', replace, profile, retryLedger), /timeout/);
assert.equal(retryLedger.get('new')?.payload.text, '修正');
assert.deepEqual(calls.splice(0).map(([m]) => m), ['prompt.replace_queued', 'prompt.replace_queued']);
// The old admission's retirement can fail after the edit commits, before or after pending confirms it.
for (const early of [false, true]) {
  const entries: Ledger = new Map();
  reply = new JsonRpcGatewayError('storage', { data: { reason: 'storage_unavailable' } });
  const result = busyControl(client, 's', replace, profile, entries);
  if (early) entries.get('new')!.admission = 'b'; // Bot publishPending while replace is in flight
  const error = await result;
  assert.ok(!error.ok && error.stale);
  assert.equal(entries.get('new')?.payload.text, replace.text);
  assert.equal(entries.get('new')?.admission, early ? 'b' : undefined);
  const c = await confirmSubmission(client, 's', 'new', entries.get('new')?.admission,
    [{ ...pending, admission_id: 'b', input_id: 'new', status: 'started', text: replace.text }], profile);
  assert.equal(c.admission, 'b');
  assert.deepEqual(calls.splice(0).map(([m]) => m), ['prompt.replace_queued']);
}
// Bot: an uncertain reservation confirmed via pending is not another user turn until it starts.
const botPending = { input_id: 'input', admission_id: 'a', status: 'queued', text: payload.text } as const;
const local: Mine = { t: 'mine', key: 'input', text: payload.text, after: 1, done: false, problem: 'uncertain',
  attachments: [{ id: 'img', kind: 'image', uri: 'file:///a.png', name: 'a.png', mime: 'image/png', size: 42 }] };
const parked = pendingTail([local], [botPending], []);
assert.ok(parked[0].t === 'mine' && parked[0].reserved && !parked[0].problem);
assert.deepEqual(pendingTail(parked, [], []), []); // cancelled
const botStarted = { ...botPending, status: 'started', execution_generation: 8 } as const;
const live: Tail = { ...newLive('a', 10), t: 'live' };
const claimed = pendingTail([live, ...parked], [botStarted], []);
assert.ok(claimed[0].t === 'mine' && !claimed[0].reserved && claimed[1] === live);
assert.deepEqual(claimed[0].attachments, local.attachments);
assert.deepEqual(pendingTail(claimed, [botStarted], []), claimed); // repeated session.info
assert.deepEqual(pendingTail([live], [{ ...botStarted, steering: true }], []), [live]);
const replacement = { ...botStarted, input_id: 'new', admission_id: 'b', text: ledger.get('new')!.payload.text };
assert.deepEqual(pendingTail(parked, [replacement], []).map((x) => x.t === 'mine' && [x.key, x.text]), [['new', '修正']]);
// A streamed before disconnect. B already owns the session on resume, even if its start beat the snapshot.
const other: Tail = { ...newLive('b', 11), t: 'live' };
const seen = new Set(claimed.map(tailKey));
assert.deepEqual(resumeTail(claimed, seen, false, 'a'), claimed);
const resumed = pendingTail(resumeTail([...claimed, other], seen, false, 'b'), [replacement], []);
assert.deepEqual(resumed.map(tailKey), ['mine:new', 'l:b']);
assert.deepEqual(settleTail(resumed, [{ role: 'assistant', text: 'stored A' }], new Set(), true), resumed);
// B finishes between the resume snapshot and its answer. Its complete cannot directly settle A's live.
const resumeSnap = { replay_epoch: 'r', last_sequence: 20, running: true, execution_generation: 8, revision: 2,
  pending: [{ ...replacement, ref: { session_id: 's', profile_id: profile }, sequence: 1, authority_epoch: 1, outcome: null }] };
const frame = { replay_epoch: 'r', session_id: 's', admission_id: 'b', execution_generation: 8 };
const completed = markFrame(undefined, { ...frame, seq: 21, type: 'message.complete' });
const idleMark = markFrame(completed, { ...frame, seq: 22, type: 'session.info', payload: { running: false, pending: [] } } as never);
for (const mark of [completed, idleMark]) {
  const { idle, list, started } = resumeState(resumeSnap, mark);
  assert.ok(idle && !started && !list.length);
  const afterFrames = pendingTail(completeTail(claimed, 'b'), [], []);
  const afterResume = pendingTail(resumeTail(afterFrames, seen, idle, started), list, []);
  const reloaded = settleTail(afterResume, [{ role: 'assistant', text: 'stored B' }], new Set(), true);
  assert.ok(!reloaded.some((x) => x.t === 'live' && !x.done));
}
// A cancel dialog opened before message.start must not interrupt the claim, even before session.info.
async function assertClaim(list: unknown, generation: number) {
  const { rows, latest } = queueRows(list, generation, row.admissionId);
  assert.ok(!rows.some((r) => r.admissionId === row.admissionId));
  assert.ok(latest?.status === 'started' && !latest.canEdit && !latest.canPromote && !latest.canCancel);
  const refused = await control({ kind: 'cancel', row: latest });
  assert.ok(!refused.ok && refused.reason === 'admission_started');
  assert.equal(calls.length, 0);
}
const reservation = { ...resumeSnap.pending[0], ...botPending, execution_generation: null };
const withQueue = { ...resumeSnap, pending: [...resumeSnap.pending, reservation] };
const claim = { ...frame, seq: 22, type: 'message.start', admission_id: 'a', execution_generation: 9 } as const;
await assertClaim(claimPending(withQueue.pending, claim.admission_id, claim.execution_generation), 9);
const duringResume = resumeState(withQueue, markFrame(completed, claim));
await assertClaim(duringResume.list, 9);
assert.equal(duringResume.list[0].execution_generation, 9);
// The old run ends before resume answers. A queued attachment and a send still staging survive a fresh page.
const staging: Mine = { ...local, key: 'staging', held: true, reserved: true, problem: undefined };
const beforeEnd = [...resumed, ...parked, staging];
const idleResume = resumeState(withQueue, completed);
assert.ok(idleResume.idle);
const reconciled = resumeTail(completeTail(beforeEnd, 'b'), new Set(beforeEnd.map(tailKey)), idleResume.idle,
  idleResume.started, idleResume.list, new Map());
const kept = settleTail(pendingTail(reconciled, idleResume.list, []), [{ role: 'assistant', text: 'stored B' }], new Set(), true);
assert.deepEqual(kept, [...parked, staging]);
const restoredClaim = pendingTail(kept, duringResume.list, []);
assert.ok(restoredClaim.some((x) => x.t === 'mine' && x.key === local.key && !x.reserved && x.attachments === local.attachments));
const nextStart = markFrame(idleMark, { ...frame, seq: 23, type: 'message.start', admission_id: 'c', execution_generation: 9 });
const nextRun = resumeState(resumeSnap, markFrame(nextStart, { ...frame, seq: 24, type: 'session.info',
  execution_generation: 9, payload: { running: true } } as never));
assert.ok(!nextRun.idle && nextRun.started === 'c' && nextRun.generation === 9);
// A later unrelated frame cannot promote an old idle reading past a newer snapshot.
const delta = markFrame(idleMark, { ...frame, seq: 24, type: 'message.delta' });
assert.equal(resumeState({ ...resumeSnap, last_sequence: 23 }, delta).started, 'b');
assert.equal(resumeState({ ...resumeSnap, replay_epoch: 'new' }, idleMark).started, 'b');
// B was submitted elsewhere (no ledger/own). The user row is already outside the latest page.
const done = completeTail(resumed, 'b');
assert.ok(done.every((x) => 'done' in x && x.done));
const latest = Array.from({ length: 50 }, (_, i) => ({ role: 'assistant' as const, row_id: i + 10, text: 'B' }));
assert.deepEqual(settleTail(done, latest, new Set(done.map(tailKey)), false), []);
const automation = { ...botStarted, automation: true, text: '[Cronjob "daily" output — scheduled job, not the user.]' };
assert.deepEqual(queueRows([{ ...automation, status: 'queued', controls: [] }, automation], 8).rows, []);
assert.deepEqual(pendingTail([live], [automation], []), [live]);
const botStored = { role: 'user', row_id: 2, text: local.text, display_metadata: { submission_id: 'input' } } as const;
assert.deepEqual(settleTail(parked, [{ ...botStored, display_metadata: null }], new Set(), false), parked);
assert.deepEqual(settleTail(claimed, [{ ...botStored, display_metadata: { submission_id: 'other' } }], new Set(), false), claimed);
for (const display_metadata of [botStored.display_metadata, JSON.stringify(botStored.display_metadata)]) {
  const page = [{ ...botStored, display_metadata }];
  const restored = settleTail([local], page, new Set(), true);
  assert.equal(restored[0].t, 'sent'); // a lost reply, now proven by submission id
  assert.deepEqual(pendingTail(restored, [botStarted], page), restored);
  assert.deepEqual(pendingTail([], [botStarted], page), []);
}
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

// Another device's normal turn is not a reservation. A dialog opened on a queued row sees its claim, not a stop action.
assert.deepEqual(queueRows([started], 7).rows, []);
assert.deepEqual(queueRows([started, { ...pending, admission_id: 'b' }, { ...pending, status: 'unknown' }], 7).rows.map((r) => r.admissionId), ['b']);
assert.deepEqual(queueRows([pending], 7, row.admissionId).latest, row);
const { rows, latest: running } = queueRows([started], 7, row.admissionId);
assert.deepEqual(rows, []);
assert.ok(running && !running.canCancel && !running.canEdit && !running.canPromote);
const transfer = queueRows([{ ...started, steering: true }], 7, row.admissionId).latest;
assert.ok(transfer && !transfer.canCancel);
assert.ok(!queueRows([pending], null).rows[0].canPromote);
for (const controls of [null, undefined, [], ['replace'], ['steer'], 'steer']) {
  const [limited] = queueRows([{ ...pending, controls }], 7).rows;
  assert.ok(limited.canCancel);
  if (!Array.isArray(controls) || !controls.includes('replace')) assert.ok(!(await control({ ...replace, row: limited })).ok);
  if (!Array.isArray(controls) || !controls.includes('steer')) assert.ok(!(await control({ ...promote, row: limited })).ok);
}
for (const action of [{ ...replace, row: running }, { ...promote, generation: 6 }, { kind: 'cancel', row: running },
  { ...promote, row: running }, { kind: 'cancel', row: transfer }] as const) {
  const r = await control(action);
  assert.ok(!r.ok && r.stale);
}
assert.equal(calls.length, 0);
// A claim after dispatch can still be interrupted by the server; this is what the queued confirmation warns about.
reply = { ...started, status: 'terminal', outcome: 'interrupted' };
assert.ok((await control({ kind: 'cancel', row })).ok);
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
// A claim emits message.start, then session.info.pending. Neither a late ack nor a replay may move the prompt.
let state = initialThread;
const act = (a: ThreadAction) => { state = threadReducer(state, a); };
const info = (payload: Wire) => act({ type: 'event', event: {
  type: 'session.info', session_id: 's', seq: state.lastSeq + 1, payload,
} as never });
const visible = () => visibleItems(state.items).map((i) => i.type === 'user' ? i.text : i.type);
const snap = { session_id: 's', running: true, execution_generation: 6 };
act({ type: 'snapshot', snapshot: snap });
act({ type: 'submitLocal', id: 'input', text: '次の依頼' });
assert.deepEqual(visible(), []);
info({ pending: [pending] });
const before = state.pending;
info({ revision: 12 });
assert.equal(state.pending, before);
assert.deepEqual(visible(), []);
act({ type: 'submitUnknown', id: 'input' });
assert.deepEqual(visible(), []);
act({ type: 'snapshot', snapshot: { ...snap, pending: [pending] } });
assert.deepEqual(visible(), []);
act({ type: 'event', event: { type: 'message.start', session_id: 's', seq: 1, admission_id: 'a', execution_generation: 7 } });
await assertClaim(state.pending, 7);
info({ pending: [started], running: true, execution_generation: 7 });
info({ pending: [started] });
act({ type: 'submitResult', id: 'input', result: queued });
act({ type: 'refreshPending', previous: before, snapshot: { ...snap, pending: [] } });
assert.equal(state.generation, 7);
assert.equal(state.pending[0].status, 'started');
assert.deepEqual(visible(), ['次の依頼', 'assistant']);
// Cancel/replace B: the pending list changes before B's generation-less completion. A still runs.
for (const outcome of ['cancelled', 'steered']) {
  info({ pending: [started, { ...pending, admission_id: 'b', input_id: 'new' }] });
  info({ pending: [started], running: true, execution_generation: 7 });
  const event = { type: 'message.complete', session_id: 's', seq: state.lastSeq + 1, admission_id: 'b', payload: { text: '', outcome } } as const;
  assert.ok(queueCompletion(event)); // same gate for Bot resume marks and busy state
  act({ type: 'event', event });
  assert.equal(state.lastSeq, event.seq);
  assert.ok(canStop(state) && state.running && state.generation === 7);
  assert.deepEqual(visible(), ['次の依頼', 'assistant']);
  assert.ok(!queueCompletion({ ...event, admission_id: 'a', execution_generation: 7 }));
}
act({ type: 'event', event: { type: 'message.complete', session_id: 's', seq: state.lastSeq + 1,
  admission_id: 'a', execution_generation: 7, payload: { status: 'complete' } } });
assert.ok(!state.running && !canStop(state));
act({ type: 'snapshot', snapshot: { ...snap, pending: [automation] } });
info({ pending: [automation] });
assert.deepEqual(visible(), []);
const stored = { role: 'user', text: '次の依頼', row_id: 31, display_metadata: { submission_id: 'input' } };
act({ type: 'snapshot', snapshot: { ...snap, display_messages: [stored], pending: [started] } });
assert.deepEqual(visible(), ['次の依頼']);
act({ type: 'transcriptPage', replace: true, page: { session_id: 's', reset: false, next_cursor: null,
  rows: [{ ...stored, row_kind: 'message', display_metadata: JSON.stringify(stored.display_metadata) }] } });
info({ pending: [started] });
assert.deepEqual(visible(), ['次の依頼']);
// A lost answer can be resolved by a stored row, or by a pending one replaced/cancelled before it started.
act({ type: 'snapshot', snapshot: snap });
act({ type: 'submitLocal', id: 'input', text: '次の依頼' });
act({ type: 'submitUnknown', id: 'input' });
assert.deepEqual(visible(), ['次の依頼']);
act({ type: 'snapshot', snapshot: { ...snap, pending: [pending] } });
assert.deepEqual(visible(), []);
info({ pending: [{ ...started, steering: true }] });
assert.deepEqual(visible(), []);
info({ pending: [{ ...pending, admission_id: 'b', input_id: 'new', text: '修正' }] });
assert.equal(state.items.length, 0);
info({ pending: [{ ...started, admission_id: 'b', input_id: 'new', text: '修正' }] });
assert.deepEqual(visible(), ['修正']);
info({ pending: [] });
assert.equal(state.pending.length, 0);
act({ type: 'snapshot', snapshot: snap });
act({ type: 'submitLocal', id: 'input', text: '次の依頼' });
act({ type: 'submitUnknown', id: 'input' });
act({ type: 'snapshot', snapshot: { ...snap, messages: [stored] } });
assert.deepEqual(visible(), ['次の依頼']);
assert.equal(state.items[0].id, 'row:31');
// Normal Chat replays the old turn's completion after snapshot + transcript reload.
act({ type: 'snapshot', snapshot: snap });
act({ type: 'submitLocal', id: 'input', text: payload.text, attachments: local.attachments });
info({ pending: [pending] });
act({ type: 'submitLocal', id: staging.key, text: staging.text, attachments: staging.attachments });
act({ type: 'snapshot', snapshot: { ...snap, pending: [pending] } });
act({ type: 'transcriptPage', replace: true, page: { session_id: 's', reset: false, next_cursor: null, rows: [] } });
act({ type: 'event', event: { ...frame, type: 'message.complete', seq: 21 } });
act({ type: 'submitUnknown', id: staging.key });
act({ type: 'event', event: claim });
info({ pending: [{ ...started, execution_generation: claim.execution_generation }] });
for (const [id, status] of [['input', 'sent'], [staging.key, 'uncertain']]) {
  assert.ok(visibleItems(state.items).some((i) => i.type === 'user' && i.submissionId === id && i.status === status && i.attachments === local.attachments));
}
console.log('busy queue: controls, ledger, transcript, generation, refusals, reconnect and profile guard passed');
