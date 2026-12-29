import { uuid } from '../../features/chat/logic/api';
import { TEST_PROFILE, TEST_PROFILE_ONLY, type HermesClient } from '../transport/client';
import type {
  CanonicalRoomAttemptParams, GroupsAttachmentUploadParams, GroupsMembersUpdateParams, GroupsRenameResult,
  RpcMethods, Room, RoomAttachment, RoomContext, RoomMember,
} from '../vendor/gateway-contract.generated';

// Capability/selection helpers stay pure in the feature layer; re-export the gates for API consumers.
export { canEditGroupMembers, groupRoomBusy, groupSeatableProfiles, groupSupportsMemberEdit } from '../../features/groups/group-view';
export type Attempt = Omit<CanonicalRoomAttemptParams, 'profile' | 'room_id'>;
export const rosterWarning = 'テスト中は hermate-test 以外のエージェントを含むグループには書き込めません';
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

export type ManifestEntry = Pick<RoomAttachment, 'attachment_id' | 'kind' | 'name' | 'size' | 'mime'>;
export function attachmentKind(mime: string) {
  return mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'pdf' : 'file';
}
// Hermes allows 15 MB per file, but each upload is one base64 JSON-RPC frame and Android's OkHttp WebSocket closes
// the shared socket past 16 MiB queued: 12 MB raw is 16 MB encoded plus the envelope.
// shortcut: one-frame upload caps files at 12 MB; upgrade to the HTTP upload route if Hermes adds one for rooms.
export const GROUP_FILE_MAX_BYTES = 12_000_000;
export function checkGroupAttachments(list: { name: string; size: number | null }[]): string | null {
  if (list.length > 8) return '添付は 8 件までです';
  const large = list.find((a) => (a.size ?? 0) > GROUP_FILE_MAX_BYTES);
  if (large) return `${large.name} は 12 MB を超えています`;
  return list.reduce((n, a) => n + (a.size ?? 0), 0) > 25_000_000 ? '添付の合計は 25 MB までです' : null;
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
    attachmentDownload: (room_id: string, event_id: string, attachment_id: string) =>
      read('groups.attachment.download', { room_id, event_id, attachment_id }),
    async create(name: string, members: RoomMember[], room_id = uuid()) {
      checkRoster(members);
      return write('groups.create', { room_id, name: name.trim(), members });
    },
    /** Full replacement roster; pass the same eventId when retrying the same edit. */
    async updateMembers(room: Room, members: RoomMember[], eventId = uuid()): Promise<GroupsRenameResult> {
      checkRoster(room.members);
      checkRoster(members);
      const params: Omit<GroupsMembersUpdateParams, 'profile'> = {
        room_id: room.room_id, event_id: eventId, expected_revision: room.revision, members,
      };
      const result = await write('groups.members.update', params);
      checkRoster(result.room.members);
      return result;
    },
    async upload(room: Room, file: Omit<GroupsAttachmentUploadParams, 'room_id' | 'profile'>) {
      checkRoster(room.members);
      return write('groups.attachment.upload', { ...file, room_id: room.room_id });
    },
    async send(room: Room, text: string, event_id = uuid(), attachments: ManifestEntry[] = []) {
      checkRoster(room.members);
      const receipt = await write('groups.send', {
        room_id: room.room_id,
        event_id,
        payload: { text, attachments, thread_id: event_id },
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
