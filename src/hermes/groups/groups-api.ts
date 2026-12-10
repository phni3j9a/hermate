import { uuid } from '../../features/chat/logic/api';
import { TEST_PROFILE, TEST_PROFILE_ONLY, type HermesClient } from '../transport/client';
import type { RpcMethods, RoomMember, Room, RoomContext, CanonicalRoomAttemptParams } from '../vendor/gateway-contract.generated';

export type Attempt = Omit<CanonicalRoomAttemptParams, 'profile' | 'room_id'>;
export const rosterWarning = 'テスト中は hermate-test 以外の Bot を含むグループには書き込めません';
export class GroupRosterError extends Error {
  constructor() {
    super(rosterWarning);
  }
}
export function rosterBlocked(members: RoomMember[]) {
  return (
    TEST_PROFILE_ONLY &&
    (!members?.length ||
      members.some(
        (m) => m?.profile !== TEST_PROFILE || (m.target != null && (m.target.kind !== 'local' || m.target.profile !== TEST_PROFILE)),
      ))
  );
}
function checkRoster(members: RoomMember[]) {
  if (rosterBlocked(members)) throw new GroupRosterError();
}

type Method = Extract<keyof RpcMethods, `groups.${string}`>;
export function groupsApi(client: Pick<HermesClient, 'readRpc' | 'writeRpc'>, profile = TEST_PROFILE_ONLY ? TEST_PROFILE : 'default') {
  const read = <M extends Method>(method: M, params: RpcMethods[M]['params']) =>
    client.readRpc<RpcMethods[M]['result']>(method, { ...params, profile });
  const write = <M extends Method>(method: M, params: RpcMethods[M]['params']) =>
    client.writeRpc<RpcMethods[M]['result']>(method, { ...params, profile });
  return {
    capabilities: () => read('groups.capabilities', {}),
    async list() {
      const rooms: Room[] = [];
      for (let offset = 0; ;) {
        const page = await read('groups.list', { offset, include_disbanded: false });
        rooms.push(...page.rooms.filter((r) => r.disbanded_at == null));
        if (!page.next_offset || page.next_offset <= offset) return rooms;
        offset = page.next_offset;
      }
    },
    state: (room_id: string) => read('groups.state', { room_id }),
    log: (room_id: string, since_seq: number, maxLimit: number) =>
      read('groups.log', { room_id, since_seq, limit: Math.min(100, maxLimit) }),
    async create(name: string, members: RoomMember[], room_id = uuid()) {
      checkRoster(members);
      return write('groups.create', { room_id, name: name.trim(), members });
    },
    async send(room: Room, text: string, event_id = uuid()) {
      checkRoster(room.members);
      const receipt = await write('groups.send', {
        room_id: room.room_id,
        event_id,
        payload: { text, attachments: [], thread_id: event_id },
      });
      if (receipt?.client_event_id !== event_id || ('accepted' in receipt && receipt.accepted !== true)) {
        throw new Error('送信を確認できませんでした。同じメッセージで再試行できます。');
      }
      return receipt;
    },
    // stop / discard / disband cancel the members' runs in their own profiles, so they take the roster guard too.
    async stop(room: Room) {
      checkRoster(room.members);
      return write('groups.stop', { room_id: room.room_id, cancel_id: uuid() });
    },
    async approve(room: Room, attempt: Attempt, request_id: string, choice: 'once' | 'deny') {
      checkRoster(room.members);
      return write('groups.approve', { ...attempt, room_id: room.room_id, request_id, choice });
    },
    async continue(room: Room, discussion_event_id: string) {
      checkRoster(room.members);
      return write('groups.continue', { room_id: room.room_id, discussion_event_id });
    },
    async retry(room: Room, attempt: Attempt) {
      checkRoster(room.members);
      return write('groups.retry', { ...attempt, room_id: room.room_id });
    },
    async discard(room: Room, attempt: Attempt) {
      checkRoster(room.members);
      return write('groups.discard', { ...attempt, room_id: room.room_id });
    },
    rename: (room_id: string, name: string) => write('groups.rename', { room_id, event_id: uuid(), name: name.trim() }),
    // Omit routing / lead_member_id to keep the server's current values (a concurrent routing change is not overwritten).
    context: (room_id: string, ctx: Pick<RoomContext, 'purpose' | 'notes'> & Partial<RoomContext>) =>
      write('groups.context', { ...ctx, room_id, event_id: uuid() }),
    promote: (room_id: string, reason: string) => write('groups.promote', { room_id, confirm: true, reason }),
    demote: (room_id: string, observed_gateway_id: string, observed_epoch: number) =>
      write('groups.demote', { room_id, observed_gateway_id, observed_epoch }),
    async disband(room: Room) {
      checkRoster(room.members);
      return write('groups.disband', { room_id: room.room_id, cancel_id: uuid() });
    },
  };
}
