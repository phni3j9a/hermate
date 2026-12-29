// Pure view helpers for the group screens (#229 Phase 5a): recipient targets, routing choices, leader picking,
// member selection and the paper action-card wording. No React Native imports so Bun tests can drive them.
import type { RoomContext, RoomMember } from '../../hermes/vendor/gateway-contract.generated';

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
