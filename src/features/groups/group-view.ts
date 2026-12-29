// Pure view helpers for the group screens (#229 Phase 5a): recipient targets, routing choices, leader picking,
// member selection and the paper action-card wording. No React Native imports so Bun tests can drive them.
import type { GroupsCapabilitiesResult, Room, RoomContext, RoomDriverStatus, RoomMember } from '../../hermes/vendor/gateway-contract.generated';

export type RoutingMode = NonNullable<RoomContext['routing']>;

export const GROUP_MIN_MEMBERS = 2;
export const GROUP_MAX_MEMBERS = 6;
export const MENTION_ALL = 'all';

export interface RouteCopy {
  label: string;
  hint: string;
}

export const ROUTE_COPY: Record<RoutingMode, RouteCopy> = {
  everyone: { label: '全員が回答', hint: '全メンバーが順に回答します。' },
  lead: { label: 'リーダーが選択', hint: 'リーダーが担当者を選びます。' },
  auto: { label: '自動で選択', hint: '内容に応じて回答者を選びます。' },
};

export interface RoutingOption extends RouteCopy {
  value: RoutingMode;
}

/** 全員 / リーダー always; 自動 only when the gateway lists it (or the room is already on it, so it is not lost). */
export function routingOptions(routingModes?: readonly string[] | null, current?: RoutingMode | null): RoutingOption[] {
  const modes: RoutingMode[] = ['everyone', 'lead'];
  if (routingModes?.includes('auto') || current === 'auto') modes.push('auto');
  return modes.map((value) => ({ value, ...ROUTE_COPY[value] }));
}

/** Members a gateway can name as leader (a member row needs a member_id). */
export function leaderCandidates(members: readonly RoomMember[]): RoomMember[] {
  return members.filter((m) => typeof m.member_id === 'string' && m.member_id !== '');
}

export function resolveLeaderId(members: readonly RoomMember[], preferred?: string | null): string {
  const candidates = leaderCandidates(members);
  if (preferred && candidates.some((m) => m.member_id === preferred)) return preferred;
  return candidates[0]?.member_id ?? '';
}

/** Apply a routing pick to a draft; leader mode keeps a valid chosen member (defaulting to the first one). */
export function applyRouting(
  draft: RoomContext,
  routing: RoutingMode,
  members: readonly RoomMember[],
  leadMemberId?: string | null,
): RoomContext {
  if (routing === 'lead') {
    return { ...draft, routing, lead_member_id: resolveLeaderId(members, leadMemberId ?? draft.lead_member_id) };
  }
  return { ...draft, routing, lead_member_id: '' };
}

/** Only routing/lead changed since the saved context (used to decide whether the save sends them). */
export function routingDiffers(saved: RoomContext | null | undefined, draft: RoomContext): boolean {
  return (saved?.routing || 'everyone') !== (draft.routing || 'everyone')
    || (saved?.lead_member_id || '') !== (draft.lead_member_id || '');
}

function memberLabel(m: RoomMember): string {
  return m.display_name || m.handle || m.profile || m.member_id || 'エージェント';
}

/** The hint under 指名しない (the room's current default) in the recipient popover. */
export function routingSummary(
  routing: RoutingMode | null | undefined,
  members: readonly RoomMember[],
  leadMemberId?: string | null,
): string {
  const mode = routing || 'everyone';
  if (mode !== 'lead') return ROUTE_COPY[mode].hint;
  const lead = leaderCandidates(members).find((m) => m.member_id === leadMemberId);
  return lead ? `リーダーの${memberLabel(lead)}が担当者を選びます。` : ROUTE_COPY.lead.hint;
}

export type RecipientKind = 'none' | 'all' | 'member';

export interface RecipientTarget {
  kind: RecipientKind;
  handle: string;
  /** Shown on the pill and in the list for 指名しない / 全員; a member shows @handle. */
  label: string;
  member?: RoomMember;
}

/** 指名しない, 全員, then each member that has a mention handle. */
export function recipientTargets(members: readonly RoomMember[]): RecipientTarget[] {
  return [
    { kind: 'none', handle: '', label: '指名しない' },
    { kind: 'all', handle: MENTION_ALL, label: '全員' },
    ...members.flatMap((member): RecipientTarget[] => {
      const handle = typeof member.handle === 'string' ? member.handle : '';
      if (!handle) return [];
      return [{ kind: 'member', handle, label: `@${handle}`, member }];
    }),
  ];
}

/** The words sent in front of the message to direct it: `@all ` / `@handle `, nothing for 指名しない. */
export function mentionPrefix(handle: string): string {
  return handle ? `@${handle} ` : '';
}

/** Toggle one member in the 2–6 grid; over the limit the selection stays unchanged and an error names the cap. */
export function toggleGroupMember(
  selected: readonly string[],
  profile: string,
  max = GROUP_MAX_MEMBERS,
): { selected: string[]; error: string | null } {
  if (selected.includes(profile)) return { selected: selected.filter((p) => p !== profile), error: null };
  if (selected.length >= max) return { selected: [...selected], error: `${max}人まで選べます` };
  return { selected: [...selected, profile], error: null };
}

export function canCreateGroup(name: string, count: number): boolean {
  return !!name.trim() && count >= GROUP_MIN_MEMBERS && count <= GROUP_MAX_MEMBERS;
}

/** The fixed bottom action label of グループを作成 (mock roomnew act): あとN人選んでください / N人で作成. */
export function createActionLabel(count: number): string {
  const n = Math.max(0, Math.floor(count));
  return n < GROUP_MIN_MEMBERS ? `あと${GROUP_MIN_MEMBERS - n}人選んでください` : `${n}人で作成`;
}

/** The mention handle proposed for a local profile (all / everyone would collide with the 全員 target). */
export function memberHandle(profile: string): string {
  return /^(all|everyone)$/i.test(profile) ? `bot-${profile}` : profile;
}

export function groupSubtitle(count: number): string {
  return `グループチャット · ${count}人`;
}

export type GroupActionKind = 'approval' | 'continue' | 'retry' | 'discard';

/** The paper card's title and explanation for each pending group action (design/mock roomCard). */
export function actionCardCopy(kind: GroupActionKind): { title: string; body: string } {
  switch (kind) {
    case 'approval':
      return { title: '承認が必要です', body: '' };
    case 'continue':
      return { title: '会話を続けますか？', body: '設定した回数に達しました。続けると、もう一巡します。' };
    case 'retry':
    case 'discard':
      return { title: '応答を生成できませんでした', body: '時間内に終わりませんでした。' };
  }
}

// ---------------------------------------------------------------- group member editing (#290)

/** Why a room's roster cannot be edited here: no driver, no method, no usable revision or another authority. */
export function groupSupportsMemberEdit(
  capabilities?: Pick<GroupsCapabilitiesResult, 'driver' | 'methods'> | null,
): boolean {
  return capabilities?.driver === true
    && Array.isArray(capabilities.methods)
    && capabilities.methods.includes('groups.members.update');
}

/** The gateway must advertise the edit AND own this exact room revision; a blocked roster never edits. */
export function canEditGroupMembers(
  room?: Pick<Room, 'revision' | 'authority_gateway_id'> | null,
  capabilities?: Pick<GroupsCapabilitiesResult, 'driver' | 'methods' | 'authority_gateway_id'> | null,
  rosterBlocked = false,
): boolean {
  if (rosterBlocked || !room || !groupSupportsMemberEdit(capabilities)) return false;
  if (typeof room.revision !== 'number' || !Number.isInteger(room.revision) || room.revision < 0) return false;
  const gateway = typeof room.authority_gateway_id === 'string' ? room.authority_gateway_id : '';
  return !!gateway && capabilities?.authority_gateway_id === gateway;
}

/** Profiles a caller may add; `null` means the gateway did not tell us, so never fall back to every Bot. */
export function groupSeatableProfiles(
  capabilities?: Pick<GroupsCapabilitiesResult, 'seatable_profiles'> | null,
): string[] | null {
  const profiles = capabilities?.seatable_profiles;
  if (!Array.isArray(profiles) || !profiles.every((profile): profile is string => typeof profile === 'string')) {
    return null;
  }
  return profiles;
}

/** Background or pending room work makes the server refuse a roster edit; mirror the client-side signal. */
export function groupRoomBusy(driver?: Pick<RoomDriverStatus, 'working' | 'pending_actions' | 'member_activity' | 'counts'> | null): boolean {
  if (!driver) return false;
  if (driver.working === true) return true;
  if ((driver.pending_actions?.length ?? 0) > 0) return true;
  if ((driver.member_activity?.length ?? 0) > 0) return true;
  return Object.entries(driver.counts ?? {}).some(
    ([status, count]) => typeof count === 'number' && count > 0 && !['settled', 'cancelled', 'failed'].includes(status),
  );
}

/**
 * Merge a re-read context with local unsaved edits: only fields changed from the previous saved context
 * survive, so unchanged fields pick up remote updates. A locally picked leader removed from the fresh roster
 * falls back to the freshly saved routing pair.
 */
export function mergeReloadedContext(
  previousSaved: RoomContext | null | undefined,
  draft: RoomContext,
  freshSaved: RoomContext | null | undefined,
  freshMembers: readonly RoomMember[],
): { draft: RoomContext; leaderReset: boolean } {
  const previous = previousSaved ?? { purpose: '', notes: '' };
  const fresh = freshSaved ?? { purpose: '', notes: '' };
  const next: RoomContext = {
    ...fresh,
    purpose: draft.purpose !== (previous.purpose ?? '') ? draft.purpose : (fresh.purpose ?? ''),
    notes: draft.notes !== (previous.notes ?? '') ? draft.notes : (fresh.notes ?? ''),
  };
  if (routingDiffers(previous, draft)) {
    const leaderReset = draft.routing === 'lead' && !!draft.lead_member_id
      && !freshMembers.some((member) => member.member_id === draft.lead_member_id);
    if (!leaderReset) {
      if (draft.routing === undefined) delete next.routing;
      else next.routing = draft.routing;
      if (draft.lead_member_id === undefined) delete next.lead_member_id;
      else next.lead_member_id = draft.lead_member_id;
    }
    return { draft: next, leaderReset };
  }
  return { draft: next, leaderReset: false };
}

/** A new member row from a local Bot, using only the exact wire descriptor fields. */
export function memberDescriptor(profile: string, displayName: string): RoomMember {
  return {
    member_id: profile,
    profile,
    handle: memberHandle(profile),
    display_name: displayName.trim() || profile,
    target: { kind: 'local', profile },
  };
}

/** The fields the server keeps for a seat; drop client-only/profile extras before sending or comparing. */
export function payloadMember(member: RoomMember): RoomMember {
  const out: RoomMember = {};
  if (typeof member.member_id === 'string') out.member_id = member.member_id;
  if (typeof member.profile === 'string') out.profile = member.profile;
  if (typeof member.handle === 'string') out.handle = member.handle;
  if (typeof member.display_name === 'string' && member.display_name !== '') out.display_name = member.display_name;
  if (member.target && typeof member.target === 'object' && !Array.isArray(member.target)) {
    out.target = { ...(member.target as Record<string, unknown>) };
  }
  return out;
}

export interface MemberBotOption {
  profile: string;
  label: string;
}

export interface MemberChoice {
  member: RoomMember;
  label: string;
  existing: boolean;
  locked: boolean;
  lockReason: 'peer' | 'lead' | null;
  conflict: boolean;
  unavailable: boolean;
}

export interface BuildMemberChoicesInput {
  members: readonly RoomMember[];
  bots: readonly MemberBotOption[];
  /** Names the gateway says this caller may add; null means unknown and adds nobody. */
  seatable: readonly string[] | null;
  routing?: RoomContext['routing'] | null;
  leadMemberId?: string | null;
  picked?: ReadonlyMap<string, { member: RoomMember; label: string }>;
  selected: ReadonlySet<string>;
}

const memberIdOf = (member: RoomMember) => (typeof member.member_id === 'string' ? member.member_id : '');
const memberHandleOf = (member: RoomMember) => (typeof member.handle === 'string' ? member.handle.toLowerCase() : '');
const memberIsLocal = (member: RoomMember) => {
  const target = member.target as Record<string, unknown> | null | undefined;
  return target == null || target.kind === 'local';
};
const fallbackMemberLabel = (member: RoomMember) =>
  (typeof member.display_name === 'string' && member.display_name)
  || (typeof member.handle === 'string' && member.handle)
  || (typeof member.profile === 'string' && member.profile)
  || memberIdOf(member)
  || 'エージェント';

/**
 * Saved seats stay first, in their saved order and with their saved wire descriptors; live Bots join
 * as additions in roster order, never failing open to all when `seatable` is missing. A picked Bot
 * that left the roster stays checked as unavailable so Save blocks until it returns or is unchecked.
 */
export function buildMemberChoices({
  members, bots, seatable, routing, leadMemberId, picked, selected,
}: BuildMemberChoicesInput): MemberChoice[] {
  const choices: MemberChoice[] = [];
  const botByProfile = new Map(bots.map((bot) => [bot.profile, bot]));
  const occupiedIds = new Set<string>();
  const occupiedHandles = new Set<string>();
  const seatedProfiles = new Set<string>();
  const valid = new Set<string>();

  for (const raw of members) {
    const member = payloadMember(raw);
    const id = memberIdOf(member);
    const key = id.toLowerCase();
    const local = memberIsLocal(member);
    if (local && typeof member.profile === 'string') seatedProfiles.add(member.profile);
    const peer = !local;
    const lead = routing === 'lead' && !!leadMemberId && leadMemberId === member.member_id;
    const botLabel = local && typeof member.profile === 'string' ? botByProfile.get(member.profile)?.label : undefined;
    choices.push({
      member,
      label: botLabel || fallbackMemberLabel(member),
      existing: true,
      locked: peer || lead,
      lockReason: peer ? 'peer' : lead ? 'lead' : null,
      conflict: false,
      unavailable: false,
    });
    occupiedIds.add(key);
    occupiedHandles.add(memberHandleOf(member));
    valid.add(id);
  }

  const allowed = seatable === null ? null : new Set(seatable);
  for (const bot of bots) {
    if (seatedProfiles.has(bot.profile)) continue;
    if (!allowed?.has(bot.profile)) continue;
    const member = memberDescriptor(bot.profile, bot.label);
    const id = memberIdOf(member);
    const conflict = occupiedIds.has(id.toLowerCase()) || occupiedHandles.has(memberHandleOf(member));
    if (!conflict) {
      occupiedIds.add(id.toLowerCase());
      occupiedHandles.add(memberHandleOf(member));
      valid.add(id);
    }
    choices.push({
      member,
      label: bot.label,
      existing: false,
      locked: false,
      lockReason: null,
      conflict,
      unavailable: false,
    });
  }

  if (picked) {
    for (const [id, pick] of picked) {
      if (!selected.has(id) || valid.has(id)) continue;
      if (choices.some((choice) => memberIdOf(choice.member) === id && (choice.existing || choice.conflict))) continue;
      choices.push({
        member: payloadMember(pick.member),
        label: pick.label,
        existing: false,
        locked: false,
        lockReason: null,
        conflict: false,
        unavailable: true,
      });
    }
  }
  return choices;
}

/** Selected IDs that are no longer a valid, selectable seat (a picked Bot gone from the roster). */
export function unavailableSelectedMembers(choices: readonly MemberChoice[], selected: ReadonlySet<string>): string[] {
  return [...selected].filter((id) => {
    const choice = choices.find((entry) => memberIdOf(entry.member) === id);
    return !choice || choice.conflict || choice.unavailable;
  });
}

/** Keep selected old seats in their original order (descriptor untouched); append new seats in choice order. */
export function buildUpdatedMembers(
  roomMembers: readonly RoomMember[],
  choices: readonly MemberChoice[],
  selected: ReadonlySet<string>,
): RoomMember[] {
  const locked = new Set(choices.filter((choice) => choice.existing && choice.locked).map((choice) => memberIdOf(choice.member)));
  const result = roomMembers.map(payloadMember)
    .filter((member) => selected.has(memberIdOf(member)) || locked.has(memberIdOf(member)));
  const seen = new Set(result.map((member) => memberIdOf(member).toLowerCase()));
  for (const choice of choices) {
    if (choice.existing || choice.conflict || choice.unavailable) continue;
    const id = memberIdOf(choice.member);
    if (!selected.has(id) || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    result.push(payloadMember(choice.member));
  }
  return result;
}
