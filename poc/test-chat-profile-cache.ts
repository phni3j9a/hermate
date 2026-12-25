// bun poc/test-chat-profile-cache.ts — no device, account or real network.
import assert from 'node:assert/strict';
import { HermesClient, type ProfileRow } from '../src/hermes/transport/client';
import { openCanonicalChat, type ChatDeps } from '../src/hermes/bots/canonical-chat';

const client = new HermesClient({ storage: { async load() { return null; }, async save() {}, async clear() {} } });
const row = (id: string): ProfileRow => ({ name: 'agent', path: '', canonical_session: { id, resolved_id: id, message_count: 5 } });
let remote = [row('tip')];
let calls = 0, notifications = 0;
client.readRpc = async <T>(method: string) => {
  assert.equal(method, 'profiles.list');
  calls++;
  return { profiles: structuredClone(remote) } as T;
};
client.subscribe(() => { notifications++; });
const [first, second] = await Promise.all([client.refreshProfiles(), client.refreshProfiles(true)]);
assert.equal(first, second);
assert.equal(calls, 1);
const snapshot = client.getSnapshot();
assert.equal(await client.refreshProfiles(), first);
assert.equal(client.getSnapshot(), snapshot);
assert.equal(notifications, 1);
const writes: string[] = [];
const deps: ChatDeps = {
  listProfiles: () => client.refreshProfiles(),
  async write<T>(method: string, params: Record<string, unknown>) {
    writes.push(String(params.session_id ?? method));
    if (params.session_id === 'gone') throw Error('Session not found');
    return { session_id: params.session_id ?? 'created' } as T;
  },
};
const before = calls;
assert.equal((await openCanonicalChat(deps, 'agent', snapshot.profiles)).session_id, 'tip');
assert.equal(calls, before, 'warm open skips profiles.list');
assert.equal((await openCanonicalChat(deps, 'agent', [row('gone')])).session_id, 'tip');
assert.equal(calls, before + 1);
assert.equal((await openCanonicalChat(deps, 'agent', [])).session_id, 'tip', 'missing profile revalidates before creation');
assert.deepEqual(writes, ['tip', 'gone', 'tip', 'tip']);
remote = [row('gone')];
await assert.rejects(openCanonicalChat(deps, 'agent', remote), /Session not found/);
assert.equal(notifications, 2, 'changed canonical tip notifies');
remote = [{ name: 'agent', path: '' }];
assert.equal((await openCanonicalChat(deps, 'agent', [row('gone')])).session_id, 'created');
assert.equal(notifications, 3);
// A later failed fetch must not suppress a successful save; an older response must not overwrite a newer success.
const requests: PromiseWithResolvers<{ profiles: ProfileRow[] }>[] = [];
client.readRpc = <T>() => {
  const request = Promise.withResolvers<{ profiles: ProfileRow[] }>();
  requests.push(request);
  return request.promise as Promise<T>;
};
const saved = client.refreshProfiles(), failed = client.refreshProfiles();
requests[0].resolve({ profiles: [row('saved')] });
await saved;
requests[1].reject(Error('offline'));
await assert.rejects(failed, /offline/);
assert.deepEqual(client.getSnapshot().profiles, [row('saved')]);
const late = client.refreshProfiles(), newer = client.refreshProfiles();
requests[3].resolve({ profiles: [row('newer')] });
await newer;
requests[2].resolve({ profiles: [row('late')] });
assert.deepEqual(await late, [row('newer')]);
assert.deepEqual(client.getSnapshot().profiles, [row('newer')]);
const cancelled = client.refreshProfiles(true);
requests[4].resolve({ profiles: [row('cancelled')] });
client.dispose();
await assert.rejects(cancelled, /Cancelled/);
assert.deepEqual(client.getSnapshot().profiles, []);
console.log('Chat: canonical cache, single-flight reads, invalidation, deletion, unchanged snapshot and account isolation passed');
