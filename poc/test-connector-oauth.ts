// bun poc/test-connector-oauth.ts — the app sign-in (runConnectFlow) when the phone leaves for the browser: the socket
// drops (polls fail without a code), the operation settles meanwhile and status answers 4004 UNKNOWN_OPERATION, or
// connection.update tells the end. A real HermesClient over a fake RPC; no network.
import assert from 'node:assert/strict';
import {
  CONNECT_UNSURE, describeError, FlowCancelled, isTransient, runConnectFlow, type ConnectorClient,
} from '../src/hermes/connectors/connectors-api';
import { HermesClient } from '../src/hermes/transport/client';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';
import type { GatewayEvent } from '../src/hermes/vendor/json-rpc-gateway';

type Call = { method: string; params: Record<string, unknown> };
const calls: Call[] = [];
let handler: (method: string, params: Record<string, unknown>) => unknown = () => ({});
const fakeRpc = { request: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return handler(method, params); } };
const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
Object.assign(client as unknown as Record<string, unknown>, { rpc: fakeRpc, snap: { ...client.getSnapshot(), state: 'connected', writable: true } });
const emit = (payload: Record<string, unknown>) =>
  (client as unknown as { hub: { dispatch: (e: GatewayEvent) => void } }).hub.dispatch({ type: 'connection.update', payload } as GatewayEvent);
// counts the connection.update listeners the flow holds
let listening = 0;
const watched: ConnectorClient = {
  readRpc: client.readRpc.bind(client),
  writeRpc: client.writeRpc.bind(client),
  on: ((type, h) => {
    listening++;
    const off = client.on(type, h);
    return () => { listening--; off(); };
  }) as HermesClient['on'],
};
const reset = (h: typeof handler) => { calls.length = 0; handler = h; };
const fastPoll = { intervalMs: 1, sleep: async () => {} };
const count = (m: string) => calls.filter((c) => c.method === m).length;
const gaveUp = () => calls.some((c) => c.method === 'connection.respond');

const op = (state: string, extra: Record<string, unknown> = {}) => ({
  op_id: 'op1', seq: 1, deadline_at: 0, settled: false,
  targets: [{ name: 'gmail', kind: 'connector', action: 'connect', state, connect_url: 'https://portal.example/auth', connection_id: 'cN', ...extra }],
});
const acct = (connection_id: string, status: string, alias: string | null = null, connector = 'gmail') =>
  ({ connection_id, connector, status, label: `${connection_id}@example.com`, alias, active: status === 'active', created_at: '', updated_at: '' });
const unknownOp = () => new JsonRpcGatewayError('No open operation with that op_id.', { code: 4004, data: { reason: 'UNKNOWN_OPERATION' } });
const wsDown = () => Error('gateway not connected');

/**
 * A gateway whose operation runs `polls` (each a status answer or an error to throw), then answers 4004. Accounts:
 * `before` until the operation leaves the status list, `after` from then on (what the portal shows once settled).
 */
function gateway(polls: (object | Error)[], before: object[], after: object[], start: object = op('initiated')) {
  let n = 0;
  let settled = false;
  return (m: string) => {
    if (m === 'connectors.connect') return start;
    if (m === 'connectors.operation.status') {
      const next = polls[n++];
      if (next === undefined) { settled = true; throw unknownOp(); }
      if (next instanceof Error) throw next;
      return next;
    }
    if (m === 'connectors.accounts') return { accounts: settled ? after : before };
    return { status: 'ok' };
  };
}

// ---------------------------------------------------------------- the transient / refusal split (upstream TUI's rule)
assert.equal(isTransient(wsDown()), true);
assert.equal(isTransient(Error('Not connected')), true);
assert.equal(isTransient(Error('request timed out after 30s: connectors.operation.status')), true);
assert.equal(isTransient(new JsonRpcGatewayError('busy', { code: 5032 })), true);
assert.equal(isTransient(new JsonRpcGatewayError('no', { code: 4003, data: { reason: 'NOT_OWNER' } })), false);
assert.equal(isTransient(unknownOp()), false);
assert.equal(describeError(unknownOp()), 'この接続の手続きはもう終わっています。一覧で状態を確認してください');
for (const message of ['gateway not connected', 'WebSocket closed', 'Disconnected', 'NOT CONNECTED', 'Cancelled']) {
  assert.equal(describeError(Error(message)), 'サーバーにつながっていません');
}

// Android reports 'opened' at launch. Only a foreground transition during the poll wakes the operation.
{
  const wake = 'connectors.operation.wake';
  const listeners = new Set<(state: string) => void>();
  const appState = {
    addEventListener(event: string, fn: (state: string) => void) {
      assert.equal(event, 'change');
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
  };
  const change = (state: string) => listeners.forEach((fn) => fn(state));
  const openUrl = async () => {
    assert.equal(listeners.size, 0);
    return { type: 'opened' };
  };
  for (const cancel of [false, true]) {
    const ac = new AbortController();
    reset(gateway([op('connected')], [], []));
    const run = runConnectFlow(watched, 'gmail', {
      openUrl, appState, signal: ac.signal,
      sleep: async () => {
        assert.equal(listeners.size, 1);
        change('background');
        assert.equal(count(wake), 0, 'opening a Custom Tab does not wake the operation');
        change('active');
        assert.equal(count(wake), 1);
        if (cancel) ac.abort();
      },
    });
    if (cancel) await assert.rejects(run, FlowCancelled);
    else assert.equal((await run).ok, true);
    assert.equal(listeners.size, 0);
    change('active');
    assert.equal(count(wake), 1);
  }

  reset(gateway([op('connected')], [], []));
  assert.equal((await runConnectFlow(watched, 'gmail', { openUrl, ...fastPoll })).ok, true);
  assert.equal(count(wake), 0, 'without AppState the poll alone is enough');

  // A delayed native result must not register a listener after the operation ends.
  reset(gateway([op('connected')], [], []));
  const opening = Promise.withResolvers<{ type: string }>();
  await runConnectFlow(watched, 'gmail', { openUrl: () => opening.promise, appState, ...fastPoll });
  opening.resolve({ type: 'opened' });
  await opening.promise;
  assert.equal(listeners.size, 0);
  assert.equal(count(wake), 0);
}

// ---------------------------------------------------------------- the socket drops while the browser is in front
{
  // more failed polls than maxErrors (3): still waiting, then the returned socket sees the account connect
  reset(gateway([op('initiated'), wsDown(), wsDown(), wsDown(), wsDown(), wsDown(), Error('Not connected'), { ...op('connected'), settled: true }], [], []));
  const r = await runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll });
  assert.equal(r.ok, true);
  assert.equal(r.target?.connection_id, 'cN');
  assert.equal(count('connectors.operation.status'), 8);
  assert.equal(gaveUp(), false, 'a blip never gives the operation up');
  assert.equal(listening, 0);
}
{
  // the outage outlasts the 600s wait: the flow times out (and gives up) rather than spin
  let t = 0;
  reset((m) => { if (m === 'connectors.operation.status') throw wsDown(); return m === 'connectors.connect' ? op('initiated') : { status: 'ok' }; });
  await assert.rejects(runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll, now: () => (t += 60_000) }), /Timed out/);
  assert.equal(gaveUp(), true);
  assert.equal(listening, 0);
}

// ---------------------------------------------------------------- settled out of sight (4004): the accounts tell
{
  // (a) first connect: the account the status named is active now → done, no give-up, no false error
  reset(gateway([op('initiated'), wsDown(), wsDown(), wsDown(), wsDown()], [], [acct('cN', 'active')]));
  const r = await runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll });
  assert.equal(r.ok, true);
  assert.equal(r.target?.state, 'connected');
  assert.equal(r.target?.connection_id, 'cN');
  assert.equal(r.status.settled, true);
  assert.equal(gaveUp(), false, 'a settled operation is not given up');
  assert.ok(!calls.some((c) => c.method === 'connectors.accounts.remove'));
  assert.equal(listening, 0);
}
{
  // (b) a second account by alias: only that account counts (the first stays active and is ignored)
  reset(gateway([op('initiated', { connection_id: 'c2', alias: '仕事' })], [acct('c1', 'active')], [acct('c1', 'active'), acct('c2', 'active', '仕事')]));
  const r = await runConnectFlow(watched, 'gmail', { address: { alias: '仕事' }, openUrl: async () => {}, ...fastPoll });
  assert.equal(r.ok, true);
  assert.equal(r.target?.connection_id, 'c2');
  // no status named the account: the alias finds it
  reset(gateway([], [acct('c1', 'active')], [acct('c1', 'active'), acct('c2', 'active', '仕事')], op('initiated', { connection_id: undefined })));
  const byAlias = await runConnectFlow(watched, 'gmail', { address: { alias: '仕事' }, openUrl: async () => {}, ...fastPoll });
  assert.equal(byAlias.ok, true);
  assert.equal(byAlias.target?.connection_id, 'c2');
  // …and an alias whose account is still pending did not connect, whatever else is active
  reset(gateway([], [acct('c1', 'active')], [acct('c1', 'active'), acct('c2', 'pending', '仕事')], op('initiated', { connection_id: undefined })));
  assert.equal((await runConnectFlow(watched, 'gmail', { address: { alias: '仕事' }, openUrl: async () => {}, ...fastPoll })).ok, false);
}
{
  // (c) reconnect of an expired account: active again → done
  reset(gateway([op('initiated', { connection_id: 'c7', action: 'reconnect' }), wsDown()], [acct('c7', 'expired')], [acct('c7', 'active')]));
  const r = await runConnectFlow(watched, 'gmail', { reconnect: true, address: { connectionId: 'c7' }, openUrl: async () => {}, ...fastPoll });
  assert.equal(r.ok, true);
  assert.equal(r.target?.connection_id, 'c7');
  assert.equal(gaveUp(), false);
  // without a status naming it, the address does
  reset(gateway([], [acct('c7', 'expired')], [acct('c7', 'active')], op('initiated', { connection_id: undefined })));
  assert.equal((await runConnectFlow(watched, 'gmail', { reconnect: true, address: { connectionId: 'c7' }, openUrl: async () => {}, ...fastPoll })).ok, true);
  // the repaired account was retired and replaced by a new one: that one counts
  reset(gateway([op('initiated', { connection_id: 'c7' })], [acct('c7', 'expired'), acct('c1', 'active', '仕事')],
    [{ ...acct('c7', 'expired'), disabled: true }, acct('c1', 'active', '仕事'), acct('c8', 'active')]));
  const replaced = await runConnectFlow(watched, 'gmail', { reconnect: true, address: { connectionId: 'c7' }, openUrl: async () => {}, ...fastPoll });
  assert.equal(replaced.ok, true);
  assert.equal(replaced.target?.connection_id, 'c8');
  // …retired with no before-picture: cannot tell
  let reads = 0;
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated', { connection_id: 'c7' });
    if (m === 'connectors.operation.status') throw unknownOp();
    if (m === 'connectors.accounts' && reads++ === 0) throw wsDown();
    return { accounts: [{ ...acct('c7', 'expired'), disabled: true }, acct('c8', 'active')] };
  });
  await assert.rejects(runConnectFlow(watched, 'gmail', { reconnect: true, address: { connectionId: 'c7' }, openUrl: async () => {}, ...fastPoll }),
    (e: Error) => e.message === CONNECT_UNSURE);
  // …retired with no replacement under its name: cannot tell (not "failed")
  reset(gateway([op('initiated', { connection_id: 'c7' })], [acct('c7', 'expired')], [{ ...acct('c7', 'expired'), disabled: true }, acct('w1', 'active', 'work')]));
  await assert.rejects(runConnectFlow(watched, 'gmail', { reconnect: true, address: { connectionId: 'c7' }, openUrl: async () => {}, ...fastPoll }),
    (e: Error) => e.message === CONNECT_UNSURE);
  // reconnect from the list (no address) and no status naming the account: the account that was there and is active again
  reset(gateway([], [acct('c7', 'expired'), acct('c1', 'active')], [acct('c7', 'active'), acct('c1', 'active')], op('initiated', { connection_id: undefined })));
  const fromList = await runConnectFlow(watched, 'gmail', { reconnect: true, openUrl: async () => {}, ...fastPoll });
  assert.equal(fromList.ok, true);
  assert.equal(fromList.target?.connection_id, 'c7');
  // …while another device adds `work` and c7 stays expired: not taken for the repair
  reset(gateway([], [acct('c7', 'expired')], [acct('c7', 'expired'), acct('w1', 'active', 'work')], op('initiated', { connection_id: undefined })));
  await assert.rejects(runConnectFlow(watched, 'gmail', { reconnect: true, openUrl: async () => {}, ...fastPoll }), (e: Error) => e.message === CONNECT_UNSURE);
  // still expired (the user closed the page): not connected, said plainly
  reset(gateway([], [acct('c7', 'expired')], [acct('c7', 'expired')], op('initiated', { connection_id: 'c7' })));
  const still = await runConnectFlow(watched, 'gmail', { reconnect: true, address: { connectionId: 'c7' }, openUrl: async () => {}, ...fastPoll });
  assert.equal(still.ok, false);
  assert.equal(still.target?.state, 'not_connected');
}
{
  // a plain connect no status named: whichever account became active since before the sign-in
  reset(gateway([], [acct('c1', 'active'), acct('cX', 'pending', null, 'gmail')], [acct('c1', 'active'), acct('cX', 'active'), acct('o1', 'active', null, 'slack')],
    op('initiated', { connection_id: undefined })));
  const r = await runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll });
  assert.equal(r.ok, true);
  assert.equal(r.target?.connection_id, 'cX');
  // a named account another device connected meanwhile is not this sign-in's
  reset(gateway([], [], [acct('w1', 'active', 'work')], op('initiated', { connection_id: undefined })));
  assert.equal((await runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll })).ok, false);
  // two unnamed accounts became active: cannot tell which
  reset(gateway([], [], [acct('cA', 'active'), acct('cB', 'active')], op('initiated', { connection_id: undefined })));
  await assert.rejects(runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll }), (e: Error) => e.message === CONNECT_UNSURE);
  // nothing new is active → not connected
  reset(gateway([], [acct('c1', 'active')], [acct('c1', 'active')], op('initiated', { connection_id: undefined })));
  assert.equal((await runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll })).ok, false);
  // no before-picture and nothing names the account: says it cannot tell (Japanese, shown as is), never "failed"
  let n = 0;
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated', { connection_id: undefined });
    if (m === 'connectors.operation.status') throw unknownOp();
    if (m === 'connectors.accounts' && n++ === 0) throw wsDown();
    return { accounts: [acct('cX', 'active')] };
  });
  await assert.rejects(runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll }), (e: Error) => e.message === CONNECT_UNSURE);
  assert.equal(describeError(Error(CONNECT_UNSURE), '接続できませんでした'), CONNECT_UNSURE);
  assert.equal(gaveUp(), false);
}
{
  // (d) cancelled in the browser: the pending account stays pending → not connected (a plain notice, not 4004 text)
  reset(gateway([op('initiated'), wsDown()], [], [acct('cN', 'pending')]));
  const r = await runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll });
  assert.equal(r.ok, false);
  assert.equal(r.target?.state, 'not_connected');
  assert.equal(gaveUp(), false);
  assert.equal(listening, 0);
}
{
  // the accounts read right after the reconnect blips once more: retried, then answered
  let reads = 0;
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated');
    if (m === 'connectors.operation.status') throw unknownOp();
    if (m === 'connectors.accounts') { reads++; if (reads === 2 || reads === 3) throw wsDown(); return { accounts: [acct('cN', reads > 1 ? 'active' : 'pending')] }; }
    return { status: 'ok' };
  });
  assert.equal((await runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll })).ok, true);
  assert.equal(reads, 4);
  // the accounts cannot be read at all (a refusal): it cannot tell, and says so
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated');
    if (m === 'connectors.operation.status') throw unknownOp();
    if (m === 'connectors.accounts') throw new JsonRpcGatewayError('nope', { code: 4010, data: { reason: 'ACCOUNTS_UNAVAILABLE' } });
    return { status: 'ok' };
  });
  await assert.rejects(runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll }), (e: Error) => e.message === CONNECT_UNSURE);
  assert.equal(gaveUp(), false);
  assert.equal(listening, 0);
}

// ---------------------------------------------------------------- connection.update ends the wait at once
{
  // status already answers 4004 but the settlement is still being broadcast: it decides while the accounts cannot
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated', { connection_id: undefined });
    if (m === 'connectors.operation.status') throw unknownOp();
    if (m === 'connectors.accounts') { if (calls.filter((c) => c.method === m).length > 1) setTimeout(() => emit({ ...op('connected'), settled: true }), 5); throw wsDown(); }
    return { status: 'ok' };
  });
  const r = await runConnectFlow(watched, 'gmail', { openUrl: async () => {}, intervalMs: 50 });
  assert.equal(r.ok, true);
  assert.equal(listening, 0);
  const reads = count('connectors.accounts');
  await new Promise((res) => setTimeout(res, 120));
  assert.equal(count('connectors.accounts'), reads, 'the accounts are no longer read');
}
{
  reset((m) => (m === 'connectors.connect' || m === 'connectors.operation.status' ? op('initiated') : { status: 'ok' }));
  const t0 = Date.now();
  const run = runConnectFlow(watched, 'gmail', { openUrl: async () => {}, intervalMs: 60_000 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(listening, 1);
  // another operation's update and a non-final transition are ignored
  emit({ ...op('connected'), op_id: 'other', settled: true });
  emit({ ...op('initiated'), target: 'gmail', from: 'pending', to: 'initiated', targets: [{ name: 'gmail', kind: 'connector', action: 'connect', state: 'initiated' }] });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(listening, 1, 'still waiting');
  // the settlement (account broadcasts carry no connection_id; the status's one is kept)
  emit({ op_id: 'op1', seq: 3, deadline_at: 0, settled: true, settled_by: 'all_resolved', owner: { type: 'account' },
    targets: [{ name: 'gmail', kind: 'connector', action: 'connect', state: 'connected' }] });
  const r = await run;
  assert.ok(Date.now() - t0 < 5_000, 'no wait for the next poll');
  assert.equal(r.ok, true);
  assert.equal(r.status.settled_by, 'all_resolved');
  assert.equal(r.target?.connection_id, 'cN');
  assert.equal(listening, 0, 'the listener is released');
  const polled = count('connectors.operation.status');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(count('connectors.operation.status'), polled, 'polling stopped');
  assert.equal(gaveUp(), false);
  // a late update older than the last status (the operation was retried under the same op_id) does not end it
  reset((m) => (m === 'connectors.connect' ? { ...op('initiated'), seq: 8 } : m === 'connectors.operation.status' ? { ...op('initiated'), seq: 8 } : { status: 'ok' }));
  const retried = runConnectFlow(watched, 'gmail', { openUrl: async () => {}, intervalMs: 60_000 });
  await new Promise((r) => setTimeout(r, 10));
  emit({ ...op('expired'), seq: 7, target: 'gmail', from: 'initiated', to: 'expired' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(listening, 1, 'the stale expiry is ignored');
  emit({ ...op('connected'), seq: 9, settled: true });
  assert.equal((await retried).ok, true);
  // a failed target in the update ends it as not ok
  reset((m) => (m === 'connectors.connect' || m === 'connectors.operation.status' ? op('initiated') : { status: 'ok' }));
  const failing = runConnectFlow(watched, 'gmail', { openUrl: async () => {}, intervalMs: 60_000 });
  await new Promise((r) => setTimeout(r, 10));
  emit({ ...op('failed'), target: 'gmail', from: 'initiated', to: 'failed' });
  assert.equal((await failing).ok, false);
  assert.equal(listening, 0);
}
{
  // a client without events (no `on`) still works by polling
  reset((m) => (m === 'connectors.connect' ? op('initiated') : m === 'connectors.operation.status' ? { ...op('connected'), settled: true } : { status: 'ok' }));
  const plain: ConnectorClient = { readRpc: client.readRpc.bind(client), writeRpc: client.writeRpc.bind(client) };
  assert.equal((await runConnectFlow(plain, 'gmail', { openUrl: async () => {}, ...fastPoll })).ok, true);
  // already settled at the start: no listener, no polling
  reset(() => ({ ...op('connected'), settled: true }));
  assert.equal((await runConnectFlow(watched, 'gmail', { openUrl: async () => assert.fail('no browser') })).ok, true);
  assert.deepEqual(calls.map((c) => c.method), ['connectors.connect', 'connectors.accounts']);
  assert.equal(listening, 0);
}

// ---------------------------------------------------------------- the before-picture is read before the browser opens
{
  // the browser waits for it; cancel while it is still out ends the flow at once and gives the operation up
  const ac = new AbortController();
  let release = () => {};
  reset((m) => {
    if (m === 'connectors.connect' || m === 'connectors.operation.status') return op('initiated');
    if (m === 'connectors.accounts') return new Promise((res) => { release = () => res({ accounts: [] }); });
    return { status: 'ok' };
  });
  const run = runConnectFlow(watched, 'gmail', { signal: ac.signal, openUrl: async () => assert.fail('opened before the accounts were in'), ...fastPoll });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(count('connectors.operation.status'), 0, 'no poll before the accounts are in');
  ac.abort();
  await assert.rejects(run, FlowCancelled);
  assert.equal(gaveUp(), true, 'given up without waiting for the accounts');
  assert.equal(listening, 0);
  release();
  // a settlement heard meanwhile (an operation reused from another device) ends it without the browser
  reset((m) => {
    if (m === 'connectors.connect' || m === 'connectors.operation.status') return op('initiated');
    if (m === 'connectors.accounts') return new Promise(() => {});
    return { status: 'ok' };
  });
  const reused = runConnectFlow(watched, 'gmail', { openUrl: async () => assert.fail('no browser for a settled operation'), ...fastPoll });
  await new Promise((r) => setTimeout(r, 10));
  emit({ ...op('connected'), settled: true });
  assert.equal((await reused).ok, true);
  assert.equal(listening, 0);
  // once they are in, the known link opens at once, even while the first status is stuck
  {
    const stuck = new AbortController();
    const links: string[] = [];
    reset((m) => {
      if (m === 'connectors.connect') return op('initiated');
      if (m === 'connectors.operation.status') return new Promise(() => {});
      if (m === 'connectors.accounts') return { accounts: [] };
      return { status: 'ok' };
    });
    const waiting = runConnectFlow(watched, 'gmail', { signal: stuck.signal, openUrl: async (u) => { links.push(u); }, intervalMs: 1 });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(links, ['https://portal.example/auth']);
    stuck.abort();
    await assert.rejects(waiting, FlowCancelled);
  }
  // once they are in, the browser opens
  const opened: string[] = [];
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated');
    if (m === 'connectors.operation.status') return opened.length ? { ...op('connected'), settled: true } : op('initiated');
    if (m === 'connectors.accounts') return new Promise((res) => setTimeout(() => res({ accounts: [] }), 20));
    return { status: 'ok' };
  });
  assert.equal((await runConnectFlow(watched, 'gmail', { openUrl: async (u) => { opened.push(u); }, ...fastPoll })).ok, true);
  assert.deepEqual(opened, ['https://portal.example/auth']);
}

// ---------------------------------------------------------------- refusals and cancel still end the flow
{
  // a coded refusal (not 4004) is not a blip: after maxErrors it surfaces and the operation is given up
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated');
    if (m === 'connectors.operation.status') throw new JsonRpcGatewayError('not yours', { code: 4003, data: { reason: 'NOT_OWNER' } });
    return { status: 'ok' };
  });
  await assert.rejects(runConnectFlow(watched, 'gmail', { openUrl: async () => {}, ...fastPoll }), /not yours/);
  assert.equal(count('connectors.operation.status'), 4);
  assert.equal(gaveUp(), true);
  assert.equal(listening, 0);
}
{
  // cancel during the outage: FlowCancelled at once, the operation given up, the listener released
  const ac = new AbortController();
  reset((m) => { if (m === 'connectors.operation.status') throw wsDown(); return m === 'connectors.connect' ? op('initiated') : { status: 'ok' }; });
  const run = runConnectFlow(watched, 'gmail', { signal: ac.signal, openUrl: async () => {}, intervalMs: 5 });
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(run, FlowCancelled);
  assert.equal(gaveUp(), true);
  assert.equal(listening, 0);
  // cancel while the accounts are read after a 4004: cancelled, nothing to give up
  const ac2 = new AbortController();
  reset((m) => {
    if (m === 'connectors.connect') return op('initiated');
    if (m === 'connectors.operation.status') throw unknownOp();
    if (m === 'connectors.accounts') { if (calls.filter((c) => c.method === m).length > 1) ac2.abort(); throw wsDown(); }
    return { status: 'ok' };
  });
  await assert.rejects(runConnectFlow(watched, 'gmail', { signal: ac2.signal, openUrl: async () => {}, intervalMs: 5 }), FlowCancelled);
  assert.equal(gaveUp(), false);
  assert.equal(listening, 0);
}

// No focus reload on a profile switch: both a previous error and a late rejection must stay on the old key.
{
  const { mock } = await import('bun:test');
  // Retain state and refs across direct calls to the hook without loading the native renderer.
  const slots: unknown[] = [];
  let cursor = 0;
  const useState = (initial: unknown) => {
    const i = cursor++;
    if (i === slots.length) slots.push(typeof initial === 'function' ? initial() : initial);
    return [slots[i], (value: unknown) => { slots[i] = value; }];
  };
  mock.module('react', () => ({
    useState, useRef: (current: unknown) => useState({ current })[0], useCallback: (fn: unknown) => fn, useEffect: () => {},
  }));
  mock.module('@react-navigation/native', () => ({ useFocusEffect: () => {} }));
  mock.module('react-native', () => ({ AppState: undefined }));
  mock.module('expo-web-browser', () => ({}));
  mock.module('../src/hermes/client-context', () => ({ useAuthState: () => client.getSnapshot(), useHermesClient: () => client }));
  const { useRemote } = await import('../src/features/connectors/use-connectors');
  const render = (profile: string, load = async () => { throw wsDown(); }) => {
    cursor = 0;
    return useRemote('apps', profile, load, '失敗');
  };
  await render('a').reload();
  assert.equal(render('a').error, 'サーバーにつながっていません');
  const late = Promise.withResolvers<never>();
  const loading = render('a', () => late.promise).reload();
  render('b'); // schedules the key change; the next render sees it
  assert.equal(render('b').error, null);
  late.reject(wsDown());
  await loading;
  assert.equal(render('b').error, null);
}

console.log('test-connector-oauth: ok');
process.exit(0);
