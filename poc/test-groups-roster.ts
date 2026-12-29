// bun poc/test-groups-roster.ts — the test-profile roster guard checks both the current and proposed rosters
// before groups.members.update, and the response roster after the write; the legacy create guard keeps refusing
// a non-test roster.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

mock.module('../src/hermes/transport/client', () => ({
  TEST_PROFILE: 'hermate-test',
  TEST_PROFILE_ONLY: true,
}));
mock.module('../src/features/chat/logic/api', () => ({ uuid: () => 'uuid-test' }));

const { groupsApi, GroupRosterError, rosterBlocked, rosterWarning } = await import('../src/hermes/groups/groups-api');
import type { Room, RoomMember } from '../src/hermes/vendor/gateway-contract.generated';

const testSeat: RoomMember = {
  member_id: 't1', profile: 'hermate-test', handle: 't1', target: { kind: 'local', profile: 'hermate-test' },
};
const otherSeat: RoomMember = {
  member_id: 'other', profile: 'default', handle: 'other', target: { kind: 'local', profile: 'default' },
};
const room = (members: RoomMember[]): Room => ({
  room_id: 'r1', name: 'Test', members,
  authority_gateway_id: 'gw', authority_epoch: 1, revision: 1, created_at: 1, updated_at: 1,
});
assert.equal(rosterBlocked([testSeat]), false);
assert.equal(rosterBlocked([testSeat, otherSeat]), true);
assert.equal(rosterBlocked([]), true);

let writes = 0;
let response: unknown = undefined;
const client = {
  readRpc: async () => { throw Error('unexpected read'); },
  writeRpc: async (method: string, params: Record<string, unknown>) => {
    writes++;
    assert.equal(method, 'groups.members.update');
    assert.equal(params.profile, 'hermate-test');
    return response;
  },
};
const api = groupsApi(client);

// Refuses an unsafe current roster even when the proposed roster is safe: zero RPC calls.
await assert.rejects(
  api.updateMembers(room([testSeat, otherSeat]), [testSeat], 'event-current-unsafe'),
  (error: unknown) => error instanceof GroupRosterError && error.message === rosterWarning,
);
assert.equal(writes, 0);

// Refuses an unsafe proposed roster even when the current roster is safe: zero RPC calls.
await assert.rejects(
  api.updateMembers(room([testSeat]), [testSeat, otherSeat], 'event-proposed-unsafe'),
  (error: unknown) => error instanceof GroupRosterError && error.message === rosterWarning,
);
assert.equal(writes, 0);

// Refuses a response whose resulting roster left the test profile, after the write.
response = { room: room([testSeat, otherSeat]) };
await assert.rejects(
  api.updateMembers(room([testSeat]), [testSeat], 'event-after'),
  (error: unknown) => error instanceof GroupRosterError && error.message === rosterWarning,
);
assert.equal(writes, 1);

// A safe-telemetry test-only update returns the response room.
response = { room: { ...room([testSeat]), revision: 2 } };
const updated = await api.updateMembers(room([testSeat]), [testSeat], 'event-ok');
assert.equal(writes, 2);
assert.equal(updated.room.revision, 2);
assert.deepEqual(updated.room.members, [testSeat]);

// Legacy create keeps its pre-write roster guard.
response = { room: room([testSeat]) };
await assert.rejects(
  api.create('テスト', [testSeat, otherSeat], 'room-1'),
  (error: unknown) => error instanceof GroupRosterError && error.message === rosterWarning,
);
assert.equal(writes, 2);

console.log('test-groups-roster: pre/post update roster guards and legacy create guard passed');
