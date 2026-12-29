// bun poc/test-vault-prompts.ts — agent-initiated vault prompts (unlock/save/code) in the chat that shows the
// asking session: viewer/session matching, live + open_requests replay, one answer per request, explicit cancel,
// blur/leave/interrupt/disconnect/timeout cleanup, and the real HermesClient/server-request wire. No real network
// except the ephemeral loopback gateway at the end; no secret is ever logged or persisted.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HermesClient } from '../src/hermes/transport/client';
import type { OpenRequestEntry } from '../src/hermes/vendor/gateway-contract.generated';
import type { ServerRequest } from '../src/hermes/vendor/json-rpc-channel';
import {
  attachVaultPrompts, VaultPromptStore, vaultPromptAnswer,
} from '../src/features/chat/logic/vault-prompts';

type Frame = { kind: 'result' | 'fail' | 'decline'; payload: unknown };
function makeRequest(id: string, method: string, params: Record<string, unknown>, options: { replayed?: boolean; reply?: boolean } = {}) {
  const sent: Frame[] = [];
  const request = {
    id, method, params, replayed: options.replayed,
    respond: (result: Record<string, unknown>) => { sent.push({ kind: 'result', payload: result }); return options.reply !== false; },
    fail: (code: number, message: string) => { sent.push({ kind: 'fail', payload: { code, message } }); return options.reply !== false; },
    decline: (message: string) => { sent.push({ kind: 'decline', payload: message }); },
  } as unknown as ServerRequest;
  return { request, sent };
}
const UNLOCK = (session_id = 's1', extra: Record<string, unknown> = {}) => ({
  session_id, backend: 'onepassword', display_name: '1Password', ...extra,
});
const SAVE = (session_id = 's1') => ({ session_id, origin: 'https://reserve.example.com', site: 'reserve.example.com' });
const CODE = (session_id = 's1', site: string | null = 'reserve.example.com', hint: string | null = 'SMS に届きます') => ({
  session_id, site, hint,
});
function watch(store: VaultPromptStore, profile = 'default') {
  const viewer = {};
  store.registerViewer(viewer, profile);
  store.updateViewer(viewer, { sessionId: 's1', focused: true, writable: true });
  return viewer;
}

// ---------------------------------------------------------------- pure copy/answer shaping
{
  assert.equal(vaultPromptAnswer('vault.unlock_prompt', { password: ' master pw ' }), ' master pw ', 'master password is sent as typed');
  assert.equal(vaultPromptAnswer('vault.unlock_prompt', { password: '' }), null);
  assert.equal(vaultPromptAnswer('vault.save_login', { identifier: '  hana@example.com ', password: ' pw secret ' }),
    JSON.stringify({ identifier: 'hana@example.com', password: ' pw secret ' }));
  assert.equal(vaultPromptAnswer('vault.save_login', { identifier: ' ', password: 'pw' }), null);
  assert.equal(vaultPromptAnswer('vault.save_login', { identifier: 'me', password: '' }), null);
  assert.equal(vaultPromptAnswer('vault.code', { code: ' 123-456 ' }), ' 123-456 ');
  assert.equal(vaultPromptAnswer('vault.code', { code: ' 12 34 ' }), ' 12 34 ');
  assert.equal(vaultPromptAnswer('vault.code', { code: ' - ' }), null);
}

// ---------------------------------------------------------------- matching viewers: one focused, writable, unambiguous viewer
{
  const store = new VaultPromptStore();
  assert.equal(store.handleRequest(makeRequest('srq-non', 'clarify', { session_id: 's1' }).request), false, 'non-vault methods are left alone');
  assert.equal(store.handleRequest(makeRequest('srq-bad', 'vault.unlock_prompt', { backend: 'onepassword', display_name: '1Password' }).request), false, 'missing session is declined');
  const unreceived = makeRequest('srq-none', 'vault.unlock_prompt', UNLOCK());
  assert.equal(store.handleRequest(unreceived.request), false, 'no viewer: decline so another surface can answer');
  assert.deepEqual(unreceived.sent, []);

  const a = watch(store), b = {};
  store.registerViewer(b, 'other'); // the same session id can repeat across profiles
  store.updateViewer(b, { sessionId: 's1', focused: false, writable: true });
  const ambiguous = makeRequest('srq-amb', 'vault.unlock_prompt', UNLOCK());
  assert.equal(store.handleRequest(ambiguous.request), false, 'two mounted viewers with the same runtime id are ambiguous');
  store.removeViewer(b);
  // b's removal declines nothing for a; clear its state and prove the unique viewer is accepted
  assert.equal(store.getSnapshot().prompts.length, 0);

  const live = makeRequest('srq-1', 'vault.unlock_prompt', UNLOCK('s1', { extra_secret: 'never-kept' }));
  assert.equal(store.handleRequest(live.request), true);
  const snap = store.getSnapshot();
  assert.equal(snap.prompts.length, 1);
  const info = snap.prompts[0];
  assert.deepEqual(
    { id: info.id, method: info.method, sessionId: info.sessionId, profile: info.profile, backend: info.backend, displayName: info.displayName, viewer: info.viewer },
    { id: 'srq-1', method: 'vault.unlock_prompt', sessionId: 's1', profile: 'default', backend: 'onepassword', displayName: '1Password', viewer: a },
  );
  assert.ok(!JSON.stringify(snap).includes('never-kept'), 'unexpected params never enter the store');

  // a replay while pending rebinds the fresh live request, without a second prompt
  const replay = makeRequest('srq-1', 'vault.unlock_prompt', UNLOCK());
  assert.equal(store.handleRequest(replay.request), true);
  assert.equal(store.getSnapshot().prompts.length, 1);
  assert.equal(store.getSnapshot().prompts[0], info);
  assert.equal(store.respond('srq-1', {}, 'wrong-viewer'), 'gone', 'a different chat viewer cannot answer');
  assert.deepEqual(live.sent, []);
  assert.equal(store.respond('srq-1', a, 'master-pass-1'), 'sent');
  assert.deepEqual(replay.sent, [{ kind: 'result', payload: { value: 'master-pass-1' } }], 'answers on the newest binding only');
  assert.deepEqual(live.sent, []);
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.equal(store.respond('srq-1', a, 'master-pass-1'), 'gone', 'responds only once');
  assert.equal(replay.sent.length, 1);
  // a late replay of an answered id is ignored (never revives or answers twice)
  const late = makeRequest('srq-1', 'vault.unlock_prompt', UNLOCK());
  assert.equal(store.handleRequest(late.request), true);
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.deepEqual(late.sent, []);

  // a live delivery after blur is declined, not shown or answered for the user
  assert.equal(store.updateViewer(a, { focused: false }), undefined);
  const blurred = makeRequest('srq-blur', 'vault.unlock_prompt', UNLOCK());
  assert.equal(store.handleRequest(blurred.request), false);
  store.updateViewer(a, { focused: true, writable: false });
  assert.equal(store.handleRequest(makeRequest('srq-ro', 'vault.unlock_prompt', UNLOCK()).request), false);
}

// If another profile starts viewing a colliding runtime id, even an existing form is unsafe to answer.
{
  const store = new VaultPromptStore(), viewer = watch(store);
  const req = makeRequest('srq-collision', 'vault.unlock_prompt', UNLOCK());
  store.handleRequest(req.request);
  watch(store, 'other');
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.equal(store.respond(req.request.id, viewer, 'stale'), 'gone');
  assert.deepEqual(req.sent.map(f => f.kind), ['decline']);
}

// Failed writes do not leak the value into the snapshot; a later explicit cancel still works.
{
  const store = new VaultPromptStore(), viewer = watch(store);
  const req = makeRequest('srq-retry', 'vault.code', CODE(), { reply: false });
  store.handleRequest(req.request);
  assert.equal(store.respond(req.request.id, viewer, 'not-retained'), 'unsent');
  assert.equal(JSON.stringify(store.getSnapshot()).includes('not-retained'), false);
  const retry = makeRequest(req.request.id, 'vault.code', CODE());
  store.handleRequest(retry.request);
  assert.equal(store.cancel(req.request.id, viewer), 'sent');
  assert.deepEqual(retry.sent, [{ kind: 'result', payload: { value: '' } }]);
}

// ---------------------------------------------------------------- all three answer shapes + explicit cancel (`{value:''}`)
{
  for (const [method, params, value] of [
    ['vault.unlock_prompt', UNLOCK(), 'master-pass-1'],
    ['vault.save_login', SAVE(), JSON.stringify({ identifier: 'hana@example.com', password: 'pw secret 9' })],
    ['vault.code', CODE(), '123456'],
  ] as const) {
    const store = new VaultPromptStore(), viewer = watch(store);
    const req = makeRequest('srq-answer', method, params);
    assert.equal(store.handleRequest(req.request), true);
    assert.equal(store.respond('srq-answer', viewer, value), 'sent');
    assert.deepEqual(req.sent, [{ kind: 'result', payload: { value } }]);

    const cancelReq = makeRequest('srq-cancel', method, params);
    assert.equal(store.handleRequest(cancelReq.request), true);
    assert.equal(store.cancel('srq-cancel', viewer), 'sent');
    assert.deepEqual(cancelReq.sent, [{ kind: 'result', payload: { value: '' } }], 'explicit cancel sends an empty string');
    assert.equal(store.getSnapshot().prompts.length, 0);
  }
}

// ---------------------------------------------------------------- request.cancel / timeout / blur / session switch / interrupt
{
  for (const reason of ['resolved', 'interrupted', 'timed_out']) {
    const store = new VaultPromptStore(), viewer = watch(store);
    const req = makeRequest(`srq-${reason}`, 'vault.code', CODE());
    assert.equal(store.handleRequest(req.request), true);
    store.onRequestCancel({ id: req.request.id, method: 'vault.code', reason });
    assert.equal(store.getSnapshot().prompts.length, 0);
    assert.deepEqual(req.sent, [], 'request.cancel closes locally without answering');
    const again = makeRequest(req.request.id, 'vault.code', CODE());
    assert.equal(store.handleRequest(again.request), true);
    assert.equal(store.getSnapshot().prompts.length, 0, 'a cancelled id is not resurrected');
    assert.deepEqual(again.sent, []);
  }

  {
    const store = new VaultPromptStore();
    watch(store);
    store.onRequestCancel({ id: 'already-done', method: 'vault.code', reason: 'resolved' });
    store.handleRequest(makeRequest('already-done', 'vault.code', CODE(), { replayed: true }).request);
    assert.equal(store.getSnapshot().prompts.length, 0, 'cancellation arriving ahead of replay wins');
  }

  // local timeout closes without answer or decline; a later replay is ignored
  {
    const store = new VaultPromptStore({ timeouts: { 'vault.unlock_prompt': 25, 'vault.save_login': 25, 'vault.code': 25 } });
    const viewer = watch(store);
    const req = makeRequest('srq-timeout', 'vault.unlock_prompt', UNLOCK());
    assert.equal(store.handleRequest(req.request), true);
    await Bun.sleep(70);
    assert.equal(store.getSnapshot().prompts.length, 0);
    assert.deepEqual(req.sent, []);
    const replay = makeRequest('srq-timeout', 'vault.unlock_prompt', UNLOCK());
    assert.equal(store.handleRequest(replay.request), true);
    assert.equal(store.getSnapshot().prompts.length, 0);
    // an unrelated request still works
    const next = makeRequest('srq-next', 'vault.unlock_prompt', UNLOCK());
    assert.equal(store.handleRequest(next.request), true);
    assert.equal(store.getSnapshot().prompts.length, 1);
  }

  // blur, session switch, writable loss and unmount all abstain (4404 decline), never `{value:''}`
  {
    const store = new VaultPromptStore(), viewer = watch(store);
    const blurReq = makeRequest('srq-blur', 'vault.unlock_prompt', UNLOCK());
    store.handleRequest(blurReq.request);
    store.updateViewer(viewer, { focused: false });
    assert.equal(store.getSnapshot().prompts.length, 0);
    assert.equal(blurReq.sent.length, 1);
    assert.equal(blurReq.sent[0].kind, 'decline');
    store.updateViewer(viewer, { focused: true });

    const switchReq = makeRequest('srq-switch', 'vault.code', CODE());
    store.handleRequest(switchReq.request);
    store.updateViewer(viewer, { sessionId: 's2' });
    assert.equal(store.getSnapshot().prompts.length, 0);
    assert.equal(switchReq.sent.length, 1);
    assert.equal(switchReq.sent[0].kind, 'decline');

    store.updateViewer(viewer, { sessionId: 's1' });
    const leaveReq = makeRequest('srq-leave', 'vault.save_login', SAVE());
    store.handleRequest(leaveReq.request);
    store.removeViewer(viewer);
    assert.equal(store.getSnapshot().prompts.length, 0);
    assert.equal(leaveReq.sent.length, 1);
    assert.equal(leaveReq.sent[0].kind, 'decline');

    const v2 = watch(store), interruptReq = makeRequest('srq-int', 'vault.unlock_prompt', UNLOCK());
    store.handleRequest(interruptReq.request);
    store.clearViewer(v2);
    assert.equal(store.getSnapshot().prompts.length, 0);
    assert.deepEqual(interruptReq.sent, [], 'interrupt closes locally; the server cancels the turn');
  }
}

// ---------------------------------------------------------------- open_requests replay during resume needs snapshot confirmation
{
  const store = new VaultPromptStore(), viewer = {};
  store.registerViewer(viewer, 'default');
  store.updateViewer(viewer, { sessionId: null, focused: true, writable: true });
  const attach = store.beginAttach(viewer);
  const replay = makeRequest('srq-replay', 'vault.save_login', SAVE('rt-1'), { replayed: true });
  assert.equal(store.handleRequest(replay.request), true);
  assert.equal(store.getSnapshot().prompts.length, 0, 'parked until the resume names the live runtime id');
  assert.deepEqual(replay.sent, []);
  attach.resolve('rt-1', [{ id: 'srq-replay', method: 'vault.save_login', params: SAVE('rt-1') }]);
  assert.equal(store.getSnapshot().prompts.length, 1);
  assert.equal(store.getSnapshot().prompts[0].sessionId, 'rt-1');
  assert.equal(store.respond('srq-replay', viewer, JSON.stringify({ identifier: 'me', password: 'pw' })), 'sent');
  assert.deepEqual(replay.sent, [{ kind: 'result', payload: { value: JSON.stringify({ identifier: 'me', password: 'pw' }) } }]);

  // resolving another session leaves an unconfirmed replay hidden and undeclined
  const other = new VaultPromptStore(), v2 = {};
  other.registerViewer(v2, 'default');
  other.updateViewer(v2, { sessionId: null, focused: true, writable: true });
  const wrongAttach = other.beginAttach(v2);
  const wrong = makeRequest('srq-wrong', 'vault.unlock_prompt', UNLOCK('rt-x'), { replayed: true });
  assert.equal(other.handleRequest(wrong.request), true);
  wrongAttach.resolve('rt-y');
  assert.equal(other.getSnapshot().prompts.length, 0);
  assert.deepEqual(wrong.sent, [], 'an unconfirmed replay is never declined for another session');

  // a canceled/failed attach leaves parked replays unreplied; unconfirmed replays also expire silently
  const failed = new VaultPromptStore(), v3 = {};
  failed.registerViewer(v3, 'default');
  failed.updateViewer(v3, { sessionId: null, focused: true, writable: true });
  const failedAttach = failed.beginAttach(v3);
  const stale = makeRequest('srq-failed', 'vault.code', CODE('rt-z'), { replayed: true });
  failed.handleRequest(stale.request);
  failedAttach.cancel();
  assert.deepEqual(stale.sent, []);
  assert.equal(failed.getSnapshot().prompts.length, 0);

  const short = new VaultPromptStore({ parkedTimeoutMs: 20 }), v4 = {};
  short.registerViewer(v4, 'default');
  short.updateViewer(v4, { focused: true, writable: true });
  const hanging = short.beginAttach(v4);
  const timed = makeRequest('srq-park-timeout', 'vault.code', CODE('rt-slow'), { replayed: true });
  short.handleRequest(timed.request);
  await Bun.sleep(60);
  assert.deepEqual(timed.sent, [], 'an unconfirmed replay expires without a decline');
  hanging.cancel();

  // blur while the resume is in flight: a confirmed replay abstains (decline) without showing
  const blurredStore = new VaultPromptStore(), v5 = {};
  blurredStore.registerViewer(v5, 'default');
  blurredStore.updateViewer(v5, { sessionId: null, focused: true, writable: true });
  const blurredAttach = blurredStore.beginAttach(v5);
  const hidden = makeRequest('srq-hidden', 'vault.code', CODE('rt-b'), { replayed: true });
  blurredStore.handleRequest(hidden.request);
  blurredStore.updateViewer(v5, { focused: false });
  blurredAttach.resolve('rt-b', [{ id: 'srq-hidden', method: 'vault.code', params: CODE('rt-b') }]);
  assert.equal(blurredStore.getSnapshot().prompts.length, 0);
  assert.deepEqual(hidden.sent.map((f) => f.kind), ['decline']);

  // blur before the resume confirms the request id must not decline it
  const blurredUnconfirmed = new VaultPromptStore(), v6 = {};
  blurredUnconfirmed.registerViewer(v6, 'default');
  blurredUnconfirmed.updateViewer(v6, { sessionId: null, focused: true, writable: true });
  const blurredUnconfirmedAttach = blurredUnconfirmed.beginAttach(v6);
  const unconfirmedHidden = makeRequest('srq-hidden-unconfirmed', 'vault.code', CODE('rt-c'), { replayed: true });
  blurredUnconfirmed.handleRequest(unconfirmedHidden.request);
  blurredUnconfirmed.updateViewer(v6, { focused: false });
  blurredUnconfirmedAttach.resolve('rt-c', [{ id: 'srq-other', method: 'vault.code', params: CODE('rt-c') }]);
  assert.equal(blurredUnconfirmed.getSnapshot().prompts.length, 0);
  assert.deepEqual(unconfirmedHidden.sent, []);
}

// ---------------------------------------------------------------- disconnect invalidates the old subscription; reconnect replays wait for resume confirmation
{
  const store = new VaultPromptStore(), viewer = watch(store);
  const first = makeRequest('srq-disc', 'vault.unlock_prompt', UNLOCK());
  assert.equal(store.handleRequest(first.request), true);
  assert.equal(store.getSnapshot().prompts.length, 1);
  store.onDisconnected();
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.deepEqual(first.sent, [], 'no answer while disconnected');

  // Actual reconnect order: session.events.since forwards open_requests (replayed) before any session.resume.
  const early = makeRequest('srq-disc', 'vault.unlock_prompt', UNLOCK(), { replayed: true });
  assert.equal(store.handleRequest(early.request), true);
  assert.equal(store.getSnapshot().prompts.length, 0, 'early replay is not displayed before resume confirms it');
  assert.equal(store.respond('srq-disc', viewer, 'master-pass-1'), 'gone');
  assert.equal(store.cancel('srq-disc', viewer), 'gone');
  assert.deepEqual(early.sent, [], 'no answer or decline is sent before confirmation');

  // A focus/rerender carrying the retained viewer session id must not rebind the invalidated subscription.
  store.updateViewer(viewer, { focused: false });
  store.updateViewer(viewer, { focused: true });
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.deepEqual(early.sent, []);

  // Wrong runtime session id (even listing the request id) is unconfirmed.
  const wrongSession = store.beginAttach(viewer);
  wrongSession.resolve('rt-other', [{ id: 'srq-disc', method: 'vault.unlock_prompt', params: UNLOCK('rt-other') }]);
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.equal(store.respond('srq-disc', viewer, 'master-pass-1'), 'gone');
  assert.deepEqual(early.sent, []);

  // Matching runtime session id but a different open_requests id is still unconfirmed.
  const wrongId = store.beginAttach(viewer);
  wrongId.resolve('s1', [{ id: 'srq-other', method: 'vault.unlock_prompt', params: UNLOCK('s1') }]);
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.equal(store.cancel('srq-disc', viewer), 'gone');
  assert.deepEqual(early.sent, []);

  // Resume's own open_requests delivery arrives before resolve; both session id and request id confirm it.
  const confirmed = store.beginAttach(viewer);
  const resumeReplay = makeRequest('srq-disc', 'vault.unlock_prompt', UNLOCK(), { replayed: true });
  assert.equal(store.handleRequest(resumeReplay.request), true, 'real open_requests delivered before resume resolves');
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.deepEqual(early.sent, []);
  confirmed.resolve('s1', [{ id: 'srq-disc', method: 'vault.unlock_prompt', params: UNLOCK('s1') }]);
  assert.equal(store.getSnapshot().prompts.length, 1, 'confirmed session id + open_requests id shows the prompt');
  assert.equal(store.respond('srq-disc', viewer, 'master-pass-1'), 'sent');
  assert.deepEqual(resumeReplay.sent, [{ kind: 'result', payload: { value: 'master-pass-1' } }]);
  assert.deepEqual(early.sent, [], 'only the live/confirmed request binding answers');

  // An already answered request stays resolved across a reconnect.
  store.onDisconnected();
  const resolvedReplay = makeRequest('srq-disc', 'vault.unlock_prompt', UNLOCK(), { replayed: true });
  assert.equal(store.handleRequest(resolvedReplay.request), true);
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.deepEqual(resolvedReplay.sent, []);

  // Replay delivered while resume is in flight waits; confirmed id then accepts an exact user cancel {value:''}.
  const during = new VaultPromptStore(), duringViewer = watch(during);
  during.onDisconnected();
  const inFlight = during.beginAttach(duringViewer);
  const duringReplay = makeRequest('srq-during', 'vault.code', CODE('s1'), { replayed: true });
  assert.equal(during.handleRequest(duringReplay.request), true);
  assert.equal(during.getSnapshot().prompts.length, 0);
  assert.deepEqual(duringReplay.sent, []);
  inFlight.resolve('s1', [{ id: 'srq-during', method: 'vault.code', params: CODE('s1') }]);
  assert.equal(during.getSnapshot().prompts.length, 1);
  assert.equal(during.cancel('srq-during', duringViewer), 'sent');
  assert.deepEqual(duringReplay.sent, [{ kind: 'result', payload: { value: '' } }], 'confirmed replay cancel sends empty string');
  assert.equal(during.getSnapshot().prompts.length, 0);
  const lateCancelReplay = makeRequest('srq-during', 'vault.code', CODE('s1'), { replayed: true });
  assert.equal(during.handleRequest(lateCancelReplay.request), true);
  assert.equal(during.getSnapshot().prompts.length, 0, 'a cancelled replay is not revived');
  assert.deepEqual(lateCancelReplay.sent, []);

  // A replay arriving after resume is shown only when that resume snapshot confirmed its id.
  const after = new VaultPromptStore(), afterViewer = watch(after);
  after.onDisconnected();
  const afterAttach = after.beginAttach(afterViewer);
  afterAttach.resolve('s1', [{ id: 'srq-after', method: 'vault.save_login', params: SAVE('s1') }]);
  const lateReplay = makeRequest('srq-after', 'vault.save_login', SAVE('s1'), { replayed: true });
  assert.equal(after.handleRequest(lateReplay.request), true);
  assert.equal(after.getSnapshot().prompts.length, 1, 'a replay after resume uses the confirmed id');
  assert.equal(after.cancel('srq-after', afterViewer), 'sent');
  assert.deepEqual(lateReplay.sent, [{ kind: 'result', payload: { value: '' } }]);

  const stray = new VaultPromptStore(), strayViewer = watch(stray);
  stray.onDisconnected();
  const strayAttach = stray.beginAttach(strayViewer);
  strayAttach.resolve('s1', [{ id: 'srq-confirmed-other', method: 'vault.code', params: CODE('s1') }]);
  const strayReplay = makeRequest('srq-stray', 'vault.code', CODE('s1'), { replayed: true });
  assert.equal(stray.handleRequest(strayReplay.request), true);
  assert.equal(stray.getSnapshot().prompts.length, 0);
  assert.equal(stray.cancel('srq-stray', strayViewer), 'gone');
  assert.deepEqual(strayReplay.sent, [], 'an unconfirmed replay after resume sends no answer or decline');
}

// ---------------------------------------------------------------- live prompts still show/follow resume racing before the snapshot
{
  const store = new VaultPromptStore(), viewer = watch(store);
  store.onDisconnected();
  const beforeAttach = makeRequest('srq-live-before-attach', 'vault.unlock_prompt', UNLOCK());
  assert.equal(store.handleRequest(beforeAttach.request), false, 'the previous socket cannot grant a new subscription');
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.equal(store.respond('srq-live-before-attach', viewer, 'stale'), 'gone');
  assert.deepEqual(beforeAttach.sent, []);
  const attach = store.beginAttach(viewer);
  const live = makeRequest('srq-live-race', 'vault.unlock_prompt', UNLOCK());
  assert.equal(store.handleRequest(live.request), true);
  assert.equal(store.getSnapshot().prompts.length, 0, 'a live race waits for the runtime session');
  attach.resolve('s1', []);
  assert.equal(store.getSnapshot().prompts.length, 1, 'live races need no replay id');
  assert.equal(store.respond('srq-live-race', viewer, 'master'), 'sent');
  assert.deepEqual(live.sent, [{ kind: 'result', payload: { value: 'master' } }]);
  attach.cancel();

  const fresh = new VaultPromptStore(), freshViewer = {};
  fresh.registerViewer(freshViewer, 'default');
  fresh.updateViewer(freshViewer, { sessionId: null, focused: true, writable: true });
  const freshAttach = fresh.beginAttach(freshViewer);
  const racing = makeRequest('srq-live-racing', 'vault.code', CODE('rt-new'));
  assert.equal(fresh.handleRequest(racing.request), true);
  assert.equal(fresh.getSnapshot().prompts.length, 0, 'a live prompt racing the first snapshot waits for its session id');
  freshAttach.resolve('rt-new', []);
  assert.equal(fresh.getSnapshot().prompts.length, 1);
  assert.equal(fresh.respond('srq-live-racing', freshViewer, '123456'), 'sent');
  assert.deepEqual(racing.sent, [{ kind: 'result', payload: { value: '123456' } }]);
}

// ---------------------------------------------------------------- wiring / privacy source invariants
{
  const sheet = readFileSync(new URL('../src/features/chat/thread/VaultPromptSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /BottomSheet/);
  assert.match(sheet, /useStepUp/);
  assert.match(sheet, /SecretField/);
  assert.match(sheet, /submit\(e\.nativeEvent\.text\)/, 'keyboard submit uses the final IME text, not a stale render');
  assert.match(sheet, /autoComplete="off"/);
  assert.match(sheet, /importantForAutofill="no"/);
  assert.match(sheet, /textContentType="none"/);
  assert.doesNotMatch(sheet, /console\.|AsyncStorage|drafts-store|useDraft/);
  const screen = readFileSync(new URL('../src/features/bots/BotChatScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useVaultPromptViewer/);
  assert.match(screen, /vaultPromptStore\.beginAttach/);
  assert.match(screen, /<VaultPromptSheet/);
  assert.match(screen, /vaultPromptStore\.clearViewer\(vaultViewer\)/);
  const context = readFileSync(new URL('../src/hermes/client-context.tsx', import.meta.url), 'utf8');
  assert.match(context, /attachVaultPrompts\(client\)/);
  assert.match(context, /detachVaultPrompts\(\)/);
  const storeSource = readFileSync(new URL('../src/features/chat/logic/vault-prompts.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(storeSource, /console\.|AsyncStorage|useDraft|drafts/);
}

// ---------------------------------------------------------------- real HermesClient over an ephemeral fake gateway
Object.assign(globalThis, { __DEV__: true });
let wsSend: ((frame: object) => void) | undefined;
const received: any[] = [];
const openRequests: object[] = [];
const gateway = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  fetch(req, server) {
    if (!server.upgrade(req, { headers: { 'Sec-WebSocket-Protocol': 'hermes-gateway-v1' } })) return new Response(null, { status: 400 });
  },
  websocket: {
    open(ws) {
      wsSend = (frame) => ws.send(JSON.stringify({ jsonrpc: '2.0', ...frame }));
      ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: {} } }));
    },
    message(ws, frame) {
      const msg = JSON.parse(String(frame));
      if (!msg.method) { received.push(msg); return; }
      let result: unknown = {};
      if (msg.method === 'client.capabilities') result = { declines_not_shown: true };
      else if (msg.method === 'runtime.describe') result = { profile_id: '/profiles/default' };
      else if (msg.method === 'profiles.list') result = { profiles: [] };
      else if (msg.method === 'session.resume') {
        result = { session_id: 'rt-2', stored_session_id: 'stored-2', subscription_id: 'sub-2', open_requests: openRequests.splice(0) };
      }
      ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    },
  },
});
const client = new HermesClient({
  storage: { load: async () => null, save: async () => {}, clear: async () => {} },
  createSocket: (url, protocols) => new WebSocket(url, protocols),
});
const store = new VaultPromptStore();
const detach = attachVaultPrompts(client, store);
async function until(test: () => boolean, what: string) {
  const end = Date.now() + 2000;
  while (!test()) {
    assert(Date.now() < end, `timed out: ${what}`);
    await Bun.sleep(5);
  }
}
try {
  await client.connectDevAttach({ url: `ws://127.0.0.1:${gateway.port}`, ticket: 'test' });
  const viewer = {};
  store.registerViewer(viewer, 'default');
  store.updateViewer(viewer, { sessionId: 'rt-1', focused: true, writable: true });

  // a non-vault server request still reaches the next handler untouched
  const otherHandled: string[] = [];
  const offOther = client.onServerRequest((request) => {
    if (request.method !== 'preview.read') return false;
    otherHandled.push(request.id);
    request.respond({ value: 'ok' });
    return true;
  });
  wsSend!({ id: 'srq-preview', method: 'preview.read', params: { session_id: 'rt-1' } });
  await until(() => received.some((r) => r.id === 'srq-preview'), 'preview response');
  assert.deepEqual(otherHandled, ['srq-preview']);
  assert.equal(received.find((r) => r.id === 'srq-preview').result.value, 'ok');
  offOther();

  // live vault request → store → one answer frame on the socket
  wsSend!({ id: 'srq-live', method: 'vault.unlock_prompt', params: UNLOCK('rt-1') });
  await until(() => store.getSnapshot().prompts.length === 1, 'live vault prompt');
  assert.equal(store.getSnapshot().prompts[0].id, 'srq-live');
  assert.equal(store.respond('srq-live', viewer, 'master-pass-wire'), 'sent');
  await until(() => received.some((r) => r.id === 'srq-live'), 'live vault answer frame');
  assert.deepEqual(received.filter((r) => r.id === 'srq-live'), [
    { jsonrpc: '2.0', id: 'srq-live', result: { value: 'master-pass-wire' } },
  ]);
  // reading the frame does not create a second answer; duplicate live replay is ignored
  wsSend!({ id: 'srq-live', method: 'vault.unlock_prompt', params: UNLOCK('rt-1') });
  await Bun.sleep(30);
  assert.equal(store.getSnapshot().prompts.length, 0);
  assert.equal(received.filter((r) => r.id === 'srq-live').length, 1);

  // request.cancel event closes the card without answering
  wsSend!({ id: 'srq-cancel', method: 'vault.code', params: CODE('rt-1') });
  await until(() => store.getSnapshot().prompts.length === 1, 'second vault prompt');
  wsSend!({ method: 'event', params: { type: 'request.cancel', session_id: 'rt-1', payload: { id: 'srq-cancel', method: 'vault.code', reason: 'resolved' } } });
  await until(() => store.getSnapshot().prompts.length === 0, 'request.cancel cleanup');
  await Bun.sleep(20);
  assert.equal(received.some((r) => r.id === 'srq-cancel'), false);

  // open_requests replay on session.resume is parked until the resume's runtime id is attached
  store.updateViewer(viewer, { sessionId: null });
  const attach = store.beginAttach(viewer);
  openRequests.push({ id: 'srq-replay-wire', method: 'vault.save_login', params: SAVE('rt-2') });
  const snap = await client.writeRpc<{ session_id: string; open_requests?: OpenRequestEntry[] }>('session.resume', { session_id: 'stored-2', profile: 'default' });
  assert.equal(snap.session_id, 'rt-2');
  assert.equal(store.getSnapshot().prompts.length, 0, 'replay waits for the snapshot/session attach');
  attach.resolve(snap.session_id, snap.open_requests);
  assert.equal(store.getSnapshot().prompts.length, 1);
  assert.equal(store.getSnapshot().prompts[0].method, 'vault.save_login');
  assert.equal(store.respond('srq-replay-wire', viewer, JSON.stringify({ identifier: 'me@example.com', password: 'pw-2' })), 'sent');
  await until(() => received.some((r) => r.id === 'srq-replay-wire'), 'replay answer frame');
  assert.deepEqual(received.filter((r) => r.id === 'srq-replay-wire').map((r) => r.result), [
    { value: JSON.stringify({ identifier: 'me@example.com', password: 'pw-2' }) },
  ]);
  // the server replays an already resolved id on another resume: no card, no second frame
  openRequests.push({ id: 'srq-replay-wire', method: 'vault.save_login', params: SAVE('rt-2') });
  const attach2 = store.beginAttach(viewer);
  const again = await client.writeRpc<{ session_id: string; open_requests?: OpenRequestEntry[] }>('session.resume', { session_id: 'stored-2', profile: 'default' });
  attach2.resolve(again.session_id, again.open_requests);
  assert.equal(store.getSnapshot().prompts.length, 0);
  await Bun.sleep(30);
  assert.equal(received.filter((r) => r.id === 'srq-replay-wire').length, 1);
} finally {
  detach();
  client.dispose();
  await gateway.stop(true);
}
assert.equal(store.getSnapshot().prompts.length, 0);
console.log('vault prompts: matching, replay, single answer, explicit cancel, cleanup, timeout and wire lifecycle passed');
