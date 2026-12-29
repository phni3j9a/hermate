// bun poc/test-groups-demo.ts — offline demo groups: visible seeded room, capabilities/list/state/log/create,
// members.update with revision bump, idempotent replay, conflict, busy, identity/peer/lead and preserved history.
import assert from 'node:assert/strict';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import { groupsApi } from '../src/hermes/groups/groups-api';
import type { RoomMember } from '../src/hermes/vendor/gateway-contract.generated';

const store = {
  data: new Map<string, string>(),
  async getItem(k: string) { return this.data.get(k) ?? null; },
  async setItem(k: string, v: string) { this.data.set(k, v); },
  async removeItem(k: string) { this.data.delete(k); },
  async getAllKeys() { return [...this.data.keys()]; },
  async multiRemove(keys: string[]) { keys.forEach((k) => this.data.delete(k)); },
};
const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
await client.startDemo(new DemoBackend());
const api = groupsApi(client, 'default');
const reasonOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    assert.fail('expected refusal');
  } catch (error) {
    return (error as { data?: { reason?: string } } | null)?.data?.reason;
  }
};
const changes: Array<{ room_ids?: string[] }> = [];
const off = client.onEvent((event) => {
  if (event.type === 'groups.changed') changes.push(event.payload as { room_ids?: string[] });
});

try {
  // Capabilities advertise the edit, the same authority id the seeded room carries, and the seatable roster.
  const caps = await api.capabilities();
  assert.equal(caps.driver, true);
  assert.ok(caps.methods?.includes('groups.members.update'));
  assert.deepEqual(caps.seatable_profiles, ['default', 'research-bot', 'daily-helper']);
  assert.equal(caps.authority_gateway_id, 'demo-gateway');

  const rooms = await api.list();
  assert.equal(rooms.length, 1);
  const seeded = rooms[0];
  assert.equal(seeded.name, '観測会準備室');
  assert.equal(seeded.authority_gateway_id, caps.authority_gateway_id);
  assert.deepEqual(seeded.members.map((member) => [member.member_id, member.display_name]), [
    ['default', 'ルナ'], ['research-bot', 'リサーチ係'], ['daily-helper', 'おたより係'],
  ]);
  const state = await api.state(seeded.room_id);
  assert.equal(state.change_events, true);
  assert.equal(state.driver_status?.working, false);
  assert.equal(state.context?.routing, 'lead');
  assert.equal(state.context?.lead_member_id, 'default');
  const initialLog = await api.log(seeded.room_id, 0, 100);
  assert.equal(initialLog.cursor, state.room.latest_seq);
  assert.ok(initialLog.events.some((event) => event.kind === 'message.user'));
  assert.ok(initialLog.events.some((event) => event.kind === 'message.member'));

  // Remove the third seat: history stays, revision bumps by one, and the same event id replays.
  const beforeUpdate = initialLog.events;
  const proposed: RoomMember[] = state.room.members.slice(0, 2);
  const updated = await api.updateMembers(state.room, proposed, 'edit-once');
  assert.equal(updated.room.room_id, seeded.room_id);
  assert.equal(updated.room.name, seeded.name);
  assert.equal(updated.room.revision, state.room.revision + 1);
  assert.deepEqual(updated.room.members, proposed);
  assert.equal(updated.room.latest_seq, state.room.latest_seq + 1);
  const replayed = await api.updateMembers(state.room, proposed, 'edit-once');
  assert.equal(replayed.room.idempotent, true);
  assert.equal(replayed.room.revision, updated.room.revision);
  assert.equal(replayed.room.room_id, seeded.room_id);
  const afterLog = await api.log(seeded.room_id, 0, 100);
  assert.deepEqual(afterLog.events.slice(0, -1), beforeUpdate, 'earlier history is preserved');
  const changedEvent = afterLog.events.at(-1)!;
  assert.equal(changedEvent.kind, 'room.members_changed');
  assert.deepEqual(changedEvent.payload.members, proposed);
  assert.equal(changedEvent.payload.expected_revision, state.room.revision);
  assert.ok(changes.some((payload) => payload.room_ids?.includes(seeded.room_id)));

  // Stale revision conflicts; a kept identity cannot change; a peer cannot be added; the lead cannot be removed.
  assert.equal(await reasonOf(api.updateMembers(state.room, proposed, 'edit-stale')), 'room_membership_conflict');
  const currentState = await api.state(seeded.room_id);
  const changedIdentity = [{ ...currentState.room.members[0], handle: 'renamed' }, currentState.room.members[1]];
  assert.equal(await reasonOf(api.updateMembers(currentState.room, changedIdentity, 'edit-identity')), 'room_membership_identity');
  const withPeer = [...currentState.room.members, {
    member_id: 'peer-seat', profile: 'remote', handle: 'remote',
    target: { kind: 'peer', peer_id: 'peer', installation_id: 'peer', profile: 'remote', capability_digest: 'a'.repeat(64) },
  }];
  assert.equal(await reasonOf(api.updateMembers(currentState.room, withPeer, 'edit-peer')), 'room_membership_peer');
  const unknown = [currentState.room.members[0], { member_id: 'unknown', profile: 'unknown', handle: 'unknown' }];
  assert.equal(await reasonOf(api.updateMembers(currentState.room, unknown, 'edit-unknown')), 'invalid_params');
  const withoutLead = [currentState.room.members[1], state.room.members[2]];
  assert.equal(await reasonOf(api.updateMembers(currentState.room, withoutLead, 'edit-lead')), 'room_membership_lead');

  // Create a second visible room; sending marks it busy, and a roster edit is refused until Stop.
  const created = await api.create('デモ確認室', [
    { member_id: 'default', profile: 'default', handle: 'default', display_name: 'ルナ', target: { kind: 'local', profile: 'default' } },
    { member_id: 'research-bot', profile: 'research-bot', handle: 'research-bot', display_name: 'リサーチ係', target: { kind: 'local', profile: 'research-bot' } },
  ], 'demo-created');
  assert.equal(created.room.room_id, 'demo-created');
  assert.equal(created.room.revision, 1);
  assert.equal((await api.list()).length, 2);
  const createdState = await api.state('demo-created');
  assert.equal(createdState.room.latest_seq, 0);
  assert.equal((await api.log('demo-created', 0, 100)).events.length, 0);
  const sent = await api.send(created.room, 'こんにちは');
  assert.equal(sent.client_event_id, sent.event.event_id);
  const working = await api.state('demo-created');
  assert.equal(working.driver_status?.working, true);
  const toDaily = [
    created.room.members[0],
    { member_id: 'daily-helper', profile: 'daily-helper', handle: 'daily-helper', display_name: 'おたより係', target: { kind: 'local', profile: 'daily-helper' } },
  ];
  assert.equal(await reasonOf(api.updateMembers(working.room, toDaily, 'edit-busy')), 'room_membership_busy');
  assert.equal((await api.state('demo-created')).room.revision, 1);
  await api.stop(working.room);
  const idle = await api.state('demo-created');
  assert.equal(idle.driver_status?.working, false);
  const edited = await api.updateMembers(idle.room, toDaily, 'edit-busy');
  assert.equal(edited.room.revision, 2);
  assert.deepEqual(edited.room.members, toDaily);
  const history = await api.log('demo-created', 0, 100);
  assert.deepEqual(history.events.map((event) => event.kind),
    ['message.user', 'room.stop_requested', 'room.members_changed']);
  assert.equal(edited.room.room_id, created.room.room_id);
  assert.equal(edited.room.name, 'デモ確認室');
} finally {
  off();
  client.stopDemo();
}

console.log('test-groups-demo: seeded room, create, update revision/history, replay/conflict/busy and guards passed');
