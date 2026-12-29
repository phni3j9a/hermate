// Offline demo group chats: one visible 観測会準備室 room plus in-memory groups.create / state / log /
// members.update / context / rename / disband / send / stop. Shapes mirror the gateway contract so the real
// groupsApi and screens run unchanged (no network, resets with each DemoBackend).
import type { GatewayEvent } from '../vendor/json-rpc-gateway';
import type {
  GroupsCapabilitiesResult, Room, RoomContext, RoomDriverStatus, RoomEvent, RoomMember,
} from '../vendor/gateway-contract.generated';
import { now } from './data';

const DEMO_GATEWAY_ID = 'demo-gateway';
const DEMO_ROOM_ID = 'demo-room';
const MIN_MEMBERS = 2;
const MAX_MEMBERS = 6;
const MEMBER_FIELDS = new Set(['member_id', 'profile', 'handle', 'display_name', 'target']);
const LOCAL_TARGET_FIELDS = new Set(['kind', 'profile']);
const PEER_TARGET_FIELDS = new Set(['kind', 'peer_id', 'installation_id', 'profile', 'capability_digest']);
const METHODS = [
  'groups.capabilities', 'groups.list', 'groups.state', 'groups.log', 'groups.create', 'groups.rename',
  'groups.members.update', 'groups.context', 'groups.disband', 'groups.send', 'groups.stop',
];

interface DemoGroupProfile {
  name: string;
  display_name: string;
}

interface DemoGroupRecord {
  room: Room;
  context: RoomContext;
  events: RoomEvent[];
  working: boolean;
  workStartedAt: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

const refusal = (reason: string, detail?: string): never => {
  throw Object.assign(new Error(detail ?? reason), { data: { reason, ...(detail ? { detail } : {}) } });
};

const cleanMember = (member: RoomMember): RoomMember => ({
  member_id: member.member_id,
  profile: member.profile,
  handle: member.handle,
  ...(member.display_name ? { display_name: member.display_name } : {}),
  ...(member.target ? { target: { ...(member.target as Record<string, unknown>) } } : {}),
});

const json = (value: unknown) => JSON.stringify(value);
const utf8Bytes = (text: string) => {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
  }
  return bytes;
};

export class DemoGroups {
  private readonly rooms = new Map<string, DemoGroupRecord>();
  private serial = 0;
  private eventSerial = 0;

  constructor(private readonly options: {
    profiles: () => readonly DemoGroupProfile[];
    emit: (event: GatewayEvent) => void;
  }) {
    this.seed();
  }

  dispose() {
    for (const record of this.rooms.values()) {
      if (record.timer) clearTimeout(record.timer);
      record.timer = null;
    }
    this.rooms.clear();
  }

  rpc(method: string, params: Record<string, unknown> = {}): unknown {
    switch (method) {
      case 'groups.capabilities': return this.capabilities();
      case 'groups.list': return this.list(params);
      case 'groups.state': return this.state(params);
      case 'groups.log': return this.log(params);
      case 'groups.create': return this.create(params);
      case 'groups.members.update': return this.updateMembers(params);
      case 'groups.context': return this.context(params);
      case 'groups.rename': return this.rename(params);
      case 'groups.disband': return this.disband(params);
      case 'groups.send': return this.send(params);
      case 'groups.stop': return this.stop(params);
      default: return refusal('invalid_params');
    }
  }

  private seed() {
    const profiles = this.options.profiles();
    const display = (name: string) => profiles.find((profile) => profile.name === name)?.display_name || name;
    const created = now() - 3 * 3600;
    const members: RoomMember[] = ['default', 'research-bot', 'daily-helper'].map((profile) => ({
      member_id: profile,
      profile,
      handle: profile,
      display_name: display(profile),
      target: { kind: 'local', profile },
    }));
    const room: Room = {
      room_id: DEMO_ROOM_ID,
      name: '観測会準備室',
      members,
      authority_gateway_id: DEMO_GATEWAY_ID,
      authority_epoch: 1,
      revision: 1,
      created_at: created,
      updated_at: created + 1800,
      latest_seq: 0,
    };
    const record: DemoGroupRecord = {
      room,
      context: {
        purpose: '金曜の観測会を滞りなく開催する',
        notes: '会場は展望デッキ。椅子は24脚。雨天時は図書館の1階に変更。',
        routing: 'lead',
        lead_member_id: 'default',
      },
      events: [],
      working: false,
      workStartedAt: null,
      timer: null,
    };
    this.rooms.set(DEMO_ROOM_ID, record);
    const thread = 'demo-thread';
    this.appendEvent(record, 'demo-room-message-1', 'message.user', {
      kind: 'user', id: 'demo-user', display_name: 'あなた',
    }, {
      text: '観測会が近づいています。残りの準備を分担してください。',
      thread_id: thread,
    }, created + 60);
    this.appendEvent(record, 'demo-room-message-2', 'message.member', {
      kind: 'member', id: 'research-bot', profile: 'research-bot', display_name: display('research-bot'),
    }, {
      text: '観測記録と持ち物の一覧をまとめました。防寒具も必要です。',
      member_id: 'research-bot',
    }, created + 120);
    this.appendEvent(record, 'demo-room-message-3', 'message.member', {
      kind: 'member', id: 'daily-helper', profile: 'daily-helper', display_name: display('daily-helper'),
    }, {
      text: '朝のたよりに観測会の案内を追加しました。',
      member_id: 'daily-helper',
    }, created + 180);
  }

  private capabilities(): GroupsCapabilitiesResult {
    return {
      protocol_version: 1,
      driver: true,
      persistent_process: true,
      authority_gateway_id: DEMO_GATEWAY_ID,
      room_link: { enabled: false, reason: 'デモでは別のゲートウェイと接続しません' },
      features: ['room_identity', 'monotonic_log', 'replayable_disband'],
      methods: [...METHODS],
      max_log_limit: 100,
      seatable_profiles: this.options.profiles().map((profile) => profile.name),
    };
  }

  private view(record: DemoGroupRecord, idempotent = false): Room {
    return {
      ...record.room,
      members: record.room.members.map(cleanMember),
      latest_seq: record.events.length ? record.events[record.events.length - 1].seq : 0,
      ...(idempotent ? { idempotent: true } : {}),
    };
  }

  private requireRoom(params: Record<string, unknown>): DemoGroupRecord {
    const roomId = typeof params.room_id === 'string' ? params.room_id : '';
    const record = this.rooms.get(roomId);
    if (!record || record.room.disbanded_at != null) return refusal('not_found');
    return record;
  }

  private emitChanged(roomId: string) {
    this.options.emit({
      type: 'groups.changed',
      payload: { room_ids: [roomId], broadcast_id: `demo-groups-${++this.serial}` },
    });
  }

  private appendEvent(
    record: DemoGroupRecord,
    eventId: string,
    kind: string,
    actor: RoomEvent['actor'],
    payload: Record<string, unknown>,
    createdAt = now(),
  ): RoomEvent {
    const seq = (record.events[record.events.length - 1]?.seq ?? 0) + 1;
    const event: RoomEvent = {
      room_id: record.room.room_id,
      seq,
      event_id: eventId,
      kind,
      actor,
      authority_epoch: record.room.authority_epoch,
      payload,
      created_at: createdAt,
    };
    record.events.push(event);
    record.room.latest_seq = seq;
    record.room.updated_at = Math.max(record.room.updated_at, createdAt);
    return event;
  }

  private list(params: Record<string, unknown>) {
    const includeDisbanded = params.include_disbanded === true;
    const rooms = [...this.rooms.values()]
      .filter((record) => includeDisbanded || record.room.disbanded_at == null)
      .sort((a, b) => b.room.updated_at - a.room.updated_at || a.room.room_id.localeCompare(b.room.room_id))
      .map((record) => this.view(record));
    const offset = Number.isInteger(params.offset) ? Number(params.offset) : 0;
    const limit = Number.isInteger(params.limit) ? Number(params.limit) : 100;
    const page = rooms.slice(Math.max(0, offset), Math.max(0, offset) + Math.max(1, limit));
    const next = Math.max(0, offset) + page.length;
    return { rooms: page, next_offset: next < rooms.length ? next : null };
  }

  private state(params: Record<string, unknown>) {
    const record = this.requireRoom(params);
    return {
      room: this.view(record),
      driver_status: this.driverStatus(record),
      context: { ...record.context },
      change_events: true,
    };
  }

  private log(params: Record<string, unknown>) {
    const record = this.requireRoom(params);
    const since = Number.isInteger(params.since_seq) ? Number(params.since_seq) : 0;
    const limit = Number.isInteger(params.limit) ? Math.max(1, Number(params.limit)) : 100;
    const all = record.events.filter((event) => event.seq > since);
    const events = all.slice(0, limit);
    const latestSeq = record.events.length ? record.events[record.events.length - 1].seq : 0;
    return {
      events,
      cursor: events.length ? events[events.length - 1].seq : Math.max(since, 0),
      latest_seq: latestSeq,
      has_more: all.length > events.length,
      authority: { gateway_id: record.room.authority_gateway_id, epoch: record.room.authority_epoch },
    };
  }

  private driverStatus(record: DemoGroupRecord): RoomDriverStatus {
    const working = record.working;
    return {
      running: true,
      working,
      blocked: false,
      counts: working ? { running: 1 } : {},
      pending_actions: [],
      member_activity: working ? [{
        member_id: record.room.members[0]?.member_id ?? 'default',
        status: 'running',
        thread_id: 'demo-thread',
        round_index: 0,
        started_at: record.workStartedAt ?? now(),
        tool: null,
      }] : [],
      last_error: null,
      max_rounds: 3,
      max_continues: 1,
      routing_modes: ['everyone', 'lead'],
      peer_routes: [],
    };
  }

  private identifier(value: unknown): string {
    if (typeof value !== 'string') return refusal('invalid_params');
    const text = value.trim();
    if (!text || text.length > 128 || /\s/.test(text)) return refusal('invalid_params');
    return text;
  }

  private normalizeTarget(raw: unknown, profile: string, known: ReadonlySet<string>): Record<string, unknown> {
    if (raw == null) {
      if (!known.has(profile)) return refusal('invalid_params');
      return { kind: 'local', profile };
    }
    if (typeof raw !== 'object' || Array.isArray(raw)) return refusal('invalid_params');
    const target = raw as Record<string, unknown>;
    if (target.kind === 'local') {
      const extra = Object.keys(target).filter((key) => !LOCAL_TARGET_FIELDS.has(key));
      if (extra.length || target.profile !== profile || !known.has(profile)) return refusal('invalid_params');
      return { kind: 'local', profile };
    }
    if (target.kind === 'peer') {
      const extra = Object.keys(target).filter((key) => !PEER_TARGET_FIELDS.has(key));
      if (extra.length || target.profile !== profile) return refusal('invalid_params');
      const peerId = this.identifier(target.peer_id);
      const installationId = this.identifier(target.installation_id);
      const digest = target.capability_digest;
      if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) return refusal('invalid_params');
      return {
        kind: 'peer', peer_id: peerId, installation_id: installationId, profile, capability_digest: digest,
      };
    }
    return refusal('invalid_params');
  }

  private normalizeMember(raw: unknown, known: ReadonlySet<string>): RoomMember {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return refusal('invalid_params');
    const input = raw as Record<string, unknown>;
    if (Object.keys(input).some((key) => !MEMBER_FIELDS.has(key))) return refusal('invalid_params');
    const memberId = this.identifier(input.member_id);
    const profile = this.identifier(input.profile);
    const handle = this.identifier(input.handle);
    if (typeof input.display_name !== 'undefined' && typeof input.display_name !== 'string') return refusal('invalid_params');
    const displayName = typeof input.display_name === 'string' ? input.display_name.trim() : '';
    if (displayName.length > 80) return refusal('invalid_params');
    const target = this.normalizeTarget(input.target, profile, known);
    return {
      member_id: memberId,
      profile,
      handle,
      ...(displayName ? { display_name: displayName } : {}),
      target,
    };
  }

  private normalizeRoster(raw: unknown, known: ReadonlySet<string>): RoomMember[] {
    if (!Array.isArray(raw) || raw.length < MIN_MEMBERS || raw.length > MAX_MEMBERS) return refusal('invalid_params');
    const members = raw.map((member) => this.normalizeMember(member, known));
    const ids = new Set<string>();
    const handles = new Set<string>(['all', 'everyone']);
    const targets = new Set<string>();
    for (const member of members) {
      const id = String(member.member_id).toLowerCase();
      const handle = String(member.handle).toLowerCase();
      if (ids.has(id) || handles.has(handle)) return refusal('invalid_params');
      const targetKey = json(member.target).toLowerCase();
      if (targets.has(targetKey)) return refusal('invalid_params');
      ids.add(id);
      handles.add(handle);
      targets.add(targetKey);
    }
    return members;
  }

  private create(params: Record<string, unknown>) {
    const roomId = this.identifier(params.room_id);
    const name = typeof params.name === 'string' ? params.name.trim() : '';
    if (!name) return refusal('invalid_params');
    const profiles = this.options.profiles();
    const seatable = new Set(profiles.map((profile) => profile.name));
    const known = new Set(seatable);
    const roster = this.normalizeRoster(params.members, known);
    for (const member of roster) {
      const target = member.target as Record<string, unknown>;
      if (target?.kind === 'local' && !seatable.has(String(member.profile))) return refusal('invalid_params');
    }
    const existing = this.rooms.get(roomId);
    if (existing) {
      if (existing.room.disbanded_at == null && existing.room.name === name
        && json(existing.room.members.map(cleanMember)) === json(roster)) {
        return { room: this.view(existing, true) };
      }
      return refusal('room_conflict');
    }
    const created = now();
    const record: DemoGroupRecord = {
      room: {
        room_id: roomId,
        name,
        members: roster,
        authority_gateway_id: DEMO_GATEWAY_ID,
        authority_epoch: 1,
        revision: 1,
        created_at: created,
        updated_at: created,
        latest_seq: 0,
      },
      context: { purpose: '', notes: '', routing: 'everyone', lead_member_id: '' },
      events: [],
      working: false,
      workStartedAt: null,
      timer: null,
    };
    this.rooms.set(roomId, record);
    this.emitChanged(roomId);
    return { room: this.view(record) };
  }

  private formerRosters(record: DemoGroupRecord): RoomMember[][] {
    return record.events
      .filter((event) => event.kind === 'room.members_changed' && Array.isArray(event.payload.previous_members))
      .map((event) => event.payload.previous_members as RoomMember[]);
  }

  private sameKeptSeat(oldMember: RoomMember, member: RoomMember): boolean {
    if (json(cleanMember(oldMember)) === json(cleanMember(member))) return true;
    const oldTarget = oldMember.target as Record<string, unknown> | undefined;
    if (oldTarget && Object.keys(oldTarget).length) return false;
    return oldMember.member_id === member.member_id
      && oldMember.profile === member.profile
      && oldMember.handle === member.handle
      && (oldMember.display_name ?? '') === (member.display_name ?? '')
      && json(member.target) === json({ kind: 'local', profile: oldMember.profile });
  }

  private checkMemberEdit(record: DemoGroupRecord, proposed: RoomMember[], previous: RoomMember[]) {
    const proposedById = new Map(proposed.map((member) => [String(member.member_id).toLowerCase(), member]));
    const retainedById = new Map(previous.map((member) => [String(member.member_id).toLowerCase(), member]));
    for (const [id, member] of proposedById) {
      const old = retainedById.get(id);
      if (old && this.sameKeptSeat(old, member)) continue;
      const target = member.target as Record<string, unknown>;
      if (target?.kind === 'peer' && (!old || (old.target as Record<string, unknown>)?.kind !== 'peer')) {
        return refusal('room_membership_peer');
      }
      if (old) return refusal('room_membership_identity');
    }
    for (const [id, old] of retainedById) {
      if ((old.target as Record<string, unknown>)?.kind === 'peer' && !proposedById.has(id)) {
        return refusal('room_membership_peer');
      }
    }
    const added = new Map([...proposedById].filter(([id]) => !retainedById.has(id)));
    if (added.size) {
      const addedHandles = new Map([...added.values()].map((member) => [String(member.handle).toLowerCase(), member]));
      for (const old of [...previous, ...this.formerRosters(record).flat()]) {
        const oldHandle = String(old.handle ?? '').toLowerCase();
        const sameHandle = addedHandles.get(oldHandle);
        if (sameHandle && sameHandle.member_id !== old.member_id) return refusal('room_membership_identity');
        const reuse = added.get(String(old.member_id ?? '').toLowerCase());
        if (!reuse) continue;
        const oldTarget = old.target as Record<string, unknown> | undefined;
        if (old.member_id !== reuse.member_id || old.profile !== reuse.profile
          || old.handle !== reuse.handle || (oldTarget && json(oldTarget) !== json(reuse.target))) {
          return refusal('room_membership_identity');
        }
      }
    }
    if (record.context.routing === 'lead'
      && !proposed.some((member) => member.member_id === record.context.lead_member_id)) {
      return refusal('room_membership_lead');
    }
  }

  private updateMembers(params: Record<string, unknown>) {
    const record = this.requireRoom(params);
    const eventRaw = this.identifier(params.event_id);
    const expected = params.expected_revision;
    if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) return refusal('invalid_params');
    const profiles = this.options.profiles();
    const rosterNames = new Set(profiles.map((profile) => profile.name));
    const previous = record.room.members.map(cleanMember);
    const known = new Set(rosterNames);
    for (const member of [...previous, ...this.formerRosters(record).flat()]) {
      const target = member.target as Record<string, unknown> | undefined;
      if ((target?.kind ?? 'local') === 'local' && typeof member.profile === 'string') known.add(member.profile);
    }
    const proposed = this.normalizeRoster(params.members, known);
    const eventId = `members:${eventRaw}`;
    const stored = record.events.find((event) => event.event_id === eventId);
    if (stored) {
      if (stored.kind !== 'room.members_changed'
        || stored.payload.expected_revision !== expected
        || json(stored.payload.members) !== json(proposed)) {
        return refusal('room_membership_conflict');
      }
      return { room: this.view(record, true) };
    }
    if (record.room.revision !== expected) return refusal('room_membership_conflict');
    if (json(previous) === json(proposed)) return { room: this.view(record) };
    if (record.working) return refusal('room_membership_busy');
    const oldIds = new Set(previous.map((member) => String(member.member_id).toLowerCase()));
    for (const member of proposed) {
      if (oldIds.has(String(member.member_id).toLowerCase())) continue;
      const target = member.target as Record<string, unknown>;
      if (target?.kind === 'local' && !rosterNames.has(String(member.profile))) return refusal('invalid_params');
    }
    this.checkMemberEdit(record, proposed, previous);
    const updated = now();
    record.room.members = proposed;
    record.room.revision += 1;
    record.room.updated_at = updated;
    this.appendEvent(record, eventId, 'room.members_changed', { kind: 'system', id: 'room-control' }, {
      previous_members: previous, members: proposed, expected_revision: expected,
    }, updated);
    this.emitChanged(record.room.room_id);
    return { room: this.view(record) };
  }

  private context(params: Record<string, unknown>) {
    const record = this.requireRoom(params);
    const eventId = this.identifier(params.event_id);
    if (typeof params.purpose !== 'string' || typeof params.notes !== 'string') return refusal('invalid_params');
    let routing: NonNullable<RoomContext['routing']> = record.context.routing ?? 'everyone';
    if (typeof params.routing === 'string') routing = params.routing as NonNullable<RoomContext['routing']>;
    else if (params.routing != null) return refusal('invalid_params');
    if (routing !== 'everyone' && routing !== 'lead' && routing !== 'auto') return refusal('invalid_params');
    let lead = record.context.lead_member_id ?? '';
    if (typeof params.lead_member_id === 'string') lead = params.lead_member_id;
    else if (params.lead_member_id !== undefined && params.lead_member_id !== null) return refusal('invalid_params');
    if (routing === 'lead') {
      if (!lead || !record.room.members.some((member) => member.member_id === lead)) return refusal('invalid_params');
    } else {
      lead = '';
    }
    const next: RoomContext = {
      purpose: params.purpose.replace(/\s+/g, ' ').trim(),
      notes: params.notes.trim(),
      routing,
      lead_member_id: lead,
    };
    if (next.purpose.length > 500 || utf8Bytes(next.notes) > 16_000) {
      return refusal('invalid_params');
    }
    const existing = record.events.find((event) => event.event_id === eventId);
    if (existing) {
      if (existing.kind !== 'room.context_set' || json(existing.payload) !== json(next)) {
        return refusal('room_membership_conflict');
      }
      return { context: { ...record.context }, event: existing };
    }
    record.context = next;
    const event = this.appendEvent(record, eventId, 'room.context_set', { kind: 'system', id: 'room-control' }, { ...next });
    this.emitChanged(record.room.room_id);
    return { context: { ...next }, event };
  }

  private rename(params: Record<string, unknown>) {
    const record = this.requireRoom(params);
    const eventId = this.identifier(params.event_id);
    const name = typeof params.name === 'string' ? params.name.trim() : '';
    if (!name) return refusal('invalid_params');
    const existing = record.events.find((event) => event.event_id === eventId);
    if (existing) {
      if (existing.kind !== 'room.renamed' || existing.payload.name !== name) return refusal('room_membership_conflict');
      return { room: this.view(record, true) };
    }
    record.room.name = name;
    record.room.revision += 1;
    record.room.updated_at = now();
    this.appendEvent(record, eventId, 'room.renamed', { kind: 'system', id: 'room-control' }, { name });
    this.emitChanged(record.room.room_id);
    return { room: this.view(record) };
  }

  private disband(params: Record<string, unknown>) {
    const roomId = typeof params.room_id === 'string' ? params.room_id : '';
    const record = this.rooms.get(roomId);
    if (!record) return refusal('not_found');
    if (record.room.disbanded_at != null) {
      return { tombstone: { room_id: roomId, disbanded_at: record.room.disbanded_at, idempotent: true } };
    }
    if (record.timer) clearTimeout(record.timer);
    record.timer = null;
    record.working = false;
    record.workStartedAt = null;
    const at = now();
    record.room.disbanded_at = at;
    record.room.revision += 1;
    record.room.updated_at = at;
    this.appendEvent(record, 'system:room-disbanded', 'room.disbanded', { kind: 'system', id: 'room-control' }, { room_id: roomId });
    this.emitChanged(roomId);
    return { tombstone: { room_id: roomId, disbanded_at: at, idempotent: false } };
  }

  private send(params: Record<string, unknown>) {
    const record = this.requireRoom(params);
    const payload = params.payload && typeof params.payload === 'object' && !Array.isArray(params.payload)
      ? params.payload as Record<string, unknown> : refusal('invalid_params');
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
    if (!text && !attachments.length) return refusal('invalid_params');
    const eventId = typeof params.event_id === 'string' && params.event_id ? params.event_id : `demo-send-${++this.eventSerial}`;
    const existing = record.events.find((event) => event.event_id === eventId);
    if (existing) {
      return { event: existing, client_event_id: eventId, accepted: true, driver_started: false };
    }
    const event = this.appendEvent(record, eventId, 'message.user', {
      kind: 'user', id: 'demo-user', display_name: 'あなた',
    }, {
      text,
      thread_id: typeof payload.thread_id === 'string' && payload.thread_id ? payload.thread_id : eventId,
      ...(attachments.length ? { attachments } : {}),
    });
    if (!record.working) this.startWork(record);
    this.emitChanged(record.room.room_id);
    return { event, client_event_id: eventId, accepted: true, driver_started: true };
  }

  private startWork(record: DemoGroupRecord) {
    record.working = true;
    record.workStartedAt = now();
    record.timer = setTimeout(() => {
      record.timer = null;
      if (!this.rooms.has(record.room.room_id) || record.room.disbanded_at != null) return;
      record.working = false;
      record.workStartedAt = null;
      const speaker = record.room.members.find((member) => (member.target as Record<string, unknown>)?.kind === 'local')
        ?? record.room.members[0];
      if (speaker) {
        this.appendEvent(record, `demo-group-reply-${++this.eventSerial}`, 'message.member', {
          kind: 'member', id: speaker.member_id!, profile: speaker.profile!,
          ...(speaker.display_name ? { display_name: speaker.display_name } : {}),
        }, {
          text: '了解しました。デモのグループ返信です。',
          member_id: speaker.member_id,
        });
      }
      this.emitChanged(record.room.room_id);
    }, 1800);
  }

  private stop(params: Record<string, unknown>) {
    const record = this.requireRoom(params);
    const wasWorking = record.working;
    if (record.timer) clearTimeout(record.timer);
    record.timer = null;
    record.working = false;
    record.workStartedAt = null;
    if (wasWorking) {
      this.appendEvent(record, `demo-stop-${++this.eventSerial}`, 'room.stop_requested', {
        kind: 'system', id: 'room-control',
      }, {});
      this.emitChanged(record.room.room_id);
    }
    return { cancelled: wasWorking ? 1 : 0 };
  }
}
