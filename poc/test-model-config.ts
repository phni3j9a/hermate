import assert from 'node:assert/strict';
import { chatProfile, configEffort, getProfileReasoning, setProfileReasoning, setDefaultModel, setBotModel, type ChatTransport } from '../src/features/chat/logic/api';
import { JsonRpcGatewayError } from '../src/hermes/vendor/json-rpc-channel';
let reply: unknown, rpcError: unknown = null, httpError: unknown = null, config: unknown = {};
const calls: unknown[][] = [];
const rpc = (kind: string) => async (...args: unknown[]) => {
  calls.push([kind, ...args]);
  if (rpcError) throw rpcError;
  return reply;
};
let pinned = false; // an administrator's key: the PUT answers ok but keeps the old value
const http = (kind: string) => async (path: string, init?: RequestInit) => {
  calls.push([kind, path, ...(init ? [init.method, JSON.parse(String(init.body))] : [])]);
  if (httpError) throw httpError;
  if (init?.method === 'PUT' && !pinned) config = JSON.parse(String(init.body)).config;
  return kind === 'json' ? config : new Response('{"ok":true}');
};
const client = { readRpc: rpc('read'), writeRpc: rpc('write'), requestJson: http('json'), requestHttp: http('http') } as unknown as ChatTransport;
const refusal = (reason: string, code = 4001) => new JsonRpcGatewayError(reason, { code, data: { reason } });
for (const [value, expected] of [['none', 'off'], ['off', 'off'], [' xHIGH ', 'xhigh'], ['ultra', 'ultra'], ['medium', 'medium'], ['constructor', null], [false, null], ['invalid', null], [null, null]]) {
  reply = { value };
  assert.equal(await getProfileReasoning(client, 'bot', 'session'), expected);
  assert.deepEqual(calls.pop(), ['read', 'config.get', { key: 'reasoning', profile: 'bot', session_id: 'session' }]);
}
await getProfileReasoning(client, 'bot');
assert.deepEqual(calls.pop(), ['read', 'config.get', { key: 'reasoning', profile: 'bot' }]);

// config.get refuses a profile this socket does not serve: config.yaml over HTTP, read as Hermes parses it
// as parse_reasoning_effort: an unknown word ('off' included) runs at the default, a dict's effort passes verbatim
for (const [raw, expected] of [['none', 'off'], ['false', 'off'], [false, 'off'], ['disabled', 'off'], [' High ', 'high'], ['off', 'medium'],
  [{ enabled: false, effort: 'high' }, 'off'], [{ enabled: true, effort: 'low' }, 'low'], [{ effort: 'xhigh' }, 'xhigh'], [{ enabled: true }, 'medium'],
  [undefined, 'medium'], ['', 'medium'], [true, 'medium'], ['bogus', 'medium'], [{ effort: 'bogus' }, null], [{ enabled: true, effort: 'off' }, null], [{ effort: 'none' }, null], [{ effort: ' High ' }, 'high']] as const) {
  assert.equal(configEffort(raw), expected, JSON.stringify(raw));
}
rpcError = refusal('profile_mismatch');
for (const [cfg, expected] of [[{ agent: { reasoning_effort: 'high' } }, 'high'], [{ agent: { reasoning_effort: 'none' } }, 'off'], [{}, 'medium']] as const) {
  config = cfg;
  assert.equal(await getProfileReasoning(client, 'new bot'), expected);
  assert.deepEqual(calls.splice(0), [['read', 'config.get', { key: 'reasoning', profile: 'new bot' }], ['json', '/api/config?profile=new%20bot']]);
}
rpcError = refusal('runtime_draining');
config = { agent: { reasoning_effort: 'low' } };
assert.equal(await getProfileReasoning(client, 'bot'), 'low');
assert.deepEqual(calls.splice(0), [['read', 'config.get', { key: 'reasoning', profile: 'bot' }], ['json', '/api/config?profile=bot']]);
httpError = Error('No HTTP session'); // dev attach: the RPC's own error
await assert.rejects(getProfileReasoning(client, 'bot'), e => e === rpcError);
httpError = Object.assign(Error('Gateway HTTP 404'), { status: 404 });
await assert.rejects(getProfileReasoning(client, 'bot'), e => e === httpError);
httpError = null;
await assert.rejects(getProfileReasoning(client, 'current'), /current/); // HTTP's name for the dashboard's own profile
calls.length = 0;
for (const e of [refusal('permission_denied'), Error('Not connected')]) { // not a routing refusal: no HTTP read around it
  rpcError = e;
  await assert.rejects(getProfileReasoning(client, 'bot'), x => x === e);
  assert.deepEqual(calls.splice(0).map(c => c[0]), ['read']);
}
rpcError = null;

// no session: config.set would refuse (invalid_params), so the profile's config.yaml is written directly
const put = (profile: string, value: string) => [['http', '/api/config?profile=' + encodeURIComponent(profile), 'PUT', { config: { agent: { reasoning_effort: value } } }],
  ['json', '/api/config?profile=' + encodeURIComponent(profile)]]; // then read back
await setProfileReasoning(client, 'bot', 'off');
assert.deepEqual(calls.splice(0), put('bot', 'none'));
pinned = true;
await assert.rejects(setProfileReasoning(client, 'bot', 'max'), /反映されませんでした/);
assert.deepEqual(calls.splice(0), put('bot', 'max'));
pinned = false;
await assert.rejects(setProfileReasoning(client, 'current', 'low'), /current/);
assert.deepEqual(calls.splice(0), []);
await setProfileReasoning(client, 'bot', 'high', 'session');
assert.deepEqual(calls.splice(0), [['write', 'config.set', { key: 'reasoning', profile: 'bot', scope: 'global', value: 'high', session_id: 'session' }]]);
for (const e of [refusal('invalid_params'), refusal('profile_mismatch'), refusal('not_found'), refusal('runtime_draining'), refusal('session_not_owned', 4090), new JsonRpcGatewayError('profile unavailable', { code: 4064 })]) {
  rpcError = e;
  await setProfileReasoning(client, 'bot', 'low', 'stale');
  assert.deepEqual(calls.splice(0), [['write', 'config.set', { key: 'reasoning', profile: 'bot', scope: 'global', value: 'low', session_id: 'stale' }], ...put('bot', 'low')]);
}
for (const e of [refusal('permission_denied'), Error('Test authority required'), Error('Not connected')]) {
  rpcError = e;
  await assert.rejects(setProfileReasoning(client, 'bot', 'low', 'session'), x => x === e);
  assert.deepEqual(calls.splice(0).map(c => c[0]), ['write']);
}
rpcError = null; httpError = Error('No HTTP session');
await assert.rejects(setProfileReasoning(client, 'bot', 'low'), /No HTTP session/);
calls.length = 0; httpError = null;

for (const profile of [null, 'bot']) {
  const save = (confirmExpensive?: boolean) => profile ? setBotModel(client, profile, 'm', 'p', { confirmExpensive }) : setDefaultModel(client, 'm', 'p', { confirmExpensive });
  const params = { name: profile ?? chatProfile(), model: 'm', provider: 'p' };
  for (const msg of [undefined, 'expensive']) {
    reply = { confirm_required: true, confirm_message: msg };
    assert.deepEqual(await save(), { ok: false, confirmRequired: true, confirmMessage: msg ?? 'このモデルの選択には確認が必要です' });
    assert.deepEqual(calls.pop(), ['write', 'profiles.configure', params]);
  }
  reply = { applied: { model: true } };
  assert.deepEqual(await save(true), { ok: true });
  assert.deepEqual(calls.pop(), ['write', 'profiles.configure', { ...params, confirm_expensive_model: true }]);
  reply = { applied: {} };
  await assert.rejects(save(), /モデルを設定できませんでした/);
}
console.log('Profile reasoning and model configuration RPCs passed');
