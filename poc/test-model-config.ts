import assert from 'node:assert/strict';
import { chatProfile, getProfileReasoning, setProfileReasoning, setDefaultModel, setBotModel, type ChatTransport } from '../src/features/chat/logic/api';
let reply: unknown;
const calls: unknown[][] = [];
const rpc = (kind: string) => async (...args: unknown[]) => { calls.push([kind, ...args]); return reply; };
const client = { readRpc: rpc('read'), writeRpc: rpc('write') } as ChatTransport;
for (const [value, expected] of [['none', 'off'], ['off', 'off'], [' xHIGH ', 'xhigh'], ['ultra', 'ultra'], ['medium', 'medium'], ['constructor', null], [false, null], ['invalid', null], [null, null]]) {
  reply = { value };
  assert.equal(await getProfileReasoning(client, 'bot', 'session'), expected);
  assert.deepEqual(calls.pop(), ['read', 'config.get', { key: 'reasoning', profile: 'bot', session_id: 'session' }]);
}
await getProfileReasoning(client, 'bot');
assert.deepEqual(calls.pop(), ['read', 'config.get', { key: 'reasoning', profile: 'bot' }]);
for (const session of ['session', undefined]) {
  await setProfileReasoning(client, 'bot', 'off', session);
  assert.deepEqual(calls.pop(), ['write', 'config.set', { key: 'reasoning', profile: 'bot', scope: 'global', value: 'none', ...(session && { session_id: session }) }]);
}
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
