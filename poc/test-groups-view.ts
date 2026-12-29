// bun poc/test-groups-view.ts — pure helpers for the Phase 5a group screens: recipient targets, routing/leader
// selection (auto only when the gateway supports it), member-grid limits and paper action-card wording.
import assert from 'node:assert/strict';
import type { GroupsCapabilitiesResult, Room, RoomContext, RoomMember } from '../src/hermes/vendor/gateway-contract.generated';
import {
  GROUP_MAX_MEMBERS, GROUP_MIN_MEMBERS, MENTION_ALL, ROUTE_COPY,
  actionCardCopy, applyRouting, buildMemberChoices, buildUpdatedMembers, canCreateGroup, canEditGroupMembers,
  groupRoomBusy, groupSeatableProfiles, groupSubtitle, groupSupportsMemberEdit, leaderCandidates, memberDescriptor,
  memberHandle, mentionPrefix, mergeReloadedContext, payloadMember, recipientTargets, resolveLeaderId, routingDiffers,
  routingOptions, routingSummary, toggleGroupMember, unavailableSelectedMembers,
} from '../src/features/groups/group-view';
import { groupErrorReason, groupMemberEditError, membersChangedText } from '../src/hermes/groups/group-format';

const members: RoomMember[] = [
  { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ' },
  { member_id: 'm2', profile: 'letter', display_name: '広報' },
  { member_id: '', profile: 'mech', handle: 'mech', display_name: '整備' },
  { profile: 'peer', handle: '', display_name: '外部' },
];

// Routing copy: the three mock labels and hints.
assert.equal(ROUTE_COPY.everyone.label, '全員が回答');
assert.equal(ROUTE_COPY.lead.label, 'リーダーが選択');
assert.equal(ROUTE_COPY.auto.label, '自動で選択');
assert.equal(ROUTE_COPY.everyone.hint, '全メンバーが順に回答します。');
assert.equal(ROUTE_COPY.lead.hint, 'リーダーが担当者を選びます。');
assert.equal(ROUTE_COPY.auto.hint, '内容に応じて回答者を選びます。');

// Auto is hidden without server support, and never dropped when the room already uses it.
assert.deepEqual(routingOptions(null).map((o) => o.value), ['everyone', 'lead']);
assert.deepEqual(routingOptions(['everyone', 'lead']).map((o) => o.value), ['everyone', 'lead']);
assert.deepEqual(routingOptions(['everyone', 'lead', 'auto']).map((o) => o.value), ['everyone', 'lead', 'auto']);
assert.deepEqual(routingOptions(['auto']).map((o) => o.value), ['everyone', 'lead', 'auto']);
assert.deepEqual(routingOptions(undefined, 'auto').map((o) => o.value), ['everyone', 'lead', 'auto']);
assert.deepEqual(routingOptions(undefined, 'lead').map((o) => o.value), ['everyone', 'lead']);
assert.equal(routingOptions(['everyone', 'lead', 'auto'])[2].label, '自動で選択');

// Leader candidates need a member_id; a preferred leader survives only while still seated.
assert.deepEqual(leaderCandidates(members).map((m) => m.member_id), ['m1', 'm2']);
assert.equal(resolveLeaderId(members, 'm2'), 'm2');
assert.equal(resolveLeaderId(members, 'missing'), 'm1');
assert.equal(resolveLeaderId(members), 'm1');
assert.equal(resolveLeaderId([members[3]]), '');

const base: RoomContext = { purpose: '観測会の準備', notes: '会場は展望デッキ' };
assert.deepEqual(applyRouting(base, 'everyone', members), { ...base, routing: 'everyone', lead_member_id: '' });
assert.deepEqual(applyRouting(base, 'auto', members), { ...base, routing: 'auto', lead_member_id: '' });
assert.deepEqual(applyRouting(base, 'lead', members), { ...base, routing: 'lead', lead_member_id: 'm1' });
assert.deepEqual(applyRouting(base, 'lead', members, 'm2'), { ...base, routing: 'lead', lead_member_id: 'm2' });
assert.deepEqual(applyRouting({ ...base, routing: 'lead', lead_member_id: 'm2' }, 'lead', members), {
  ...base, routing: 'lead', lead_member_id: 'm2',
});
assert.deepEqual(applyRouting(base, 'lead', members, 'missing'), { ...base, routing: 'lead', lead_member_id: 'm1' });
// switching away from lead clears the leader so 全員/自動 never keeps a stale one
assert.deepEqual(applyRouting({ ...base, routing: 'lead', lead_member_id: 'm2' }, 'everyone', members), {
  ...base, routing: 'everyone', lead_member_id: '',
});

// Only routing/lead differences trigger sending them with the rest of the context.
assert.equal(routingDiffers(undefined, base), false);
assert.equal(routingDiffers(base, { ...base, routing: 'everyone', lead_member_id: '' }), false);
assert.equal(routingDiffers({ ...base, routing: 'everyone', lead_member_id: '' }, { ...base, routing: 'lead', lead_member_id: 'm1' }), true);
assert.equal(routingDiffers({ ...base, routing: 'lead', lead_member_id: 'm1' }, { ...base, routing: 'lead', lead_member_id: 'm2' }), true);
assert.equal(routingDiffers({ ...base, routing: 'lead', lead_member_id: 'm1' }, { ...base, routing: 'lead', lead_member_id: '' }), true);
assert.equal(routingDiffers({ ...base, routing: 'lead', lead_member_id: 'm1' }, { ...base, routing: 'everyone', lead_member_id: '' }), true);

assert.equal(routingSummary(undefined, members), ROUTE_COPY.everyone.hint);
assert.equal(routingSummary('everyone', members), ROUTE_COPY.everyone.hint);
assert.equal(routingSummary('auto', members), ROUTE_COPY.auto.hint);
assert.equal(routingSummary('lead', members, 'm1'), 'リーダーのルナが担当者を選びます。');
assert.equal(routingSummary('lead', members, 'm2'), 'リーダーの広報が担当者を選びます。');
assert.equal(routingSummary('lead', members, 'missing'), ROUTE_COPY.lead.hint);

// Recipient targets: 指名しない / 全員 / each member handle, shown as @handle on the pill.
const targets = recipientTargets(members);
assert.deepEqual(targets.map((t) => [t.kind, t.handle, t.label]), [
  ['none', '', '指名しない'],
  ['all', MENTION_ALL, '全員'],
  ['member', 'luna', '@luna'],
  ['member', 'mech', '@mech'],
]);
assert.equal(mentionPrefix(''), '');
assert.equal(mentionPrefix('all'), '@all ');
assert.equal(mentionPrefix('luna'), '@luna ');

// 2–6 member grid: toggle on/off, cap at 6 with a message, selected order stays tap order.
assert.deepEqual(toggleGroupMember([], 'luna'), { selected: ['luna'], error: null });
assert.deepEqual(toggleGroupMember(['luna', 'mech'], 'luna'), { selected: ['mech'], error: null });
assert.deepEqual(toggleGroupMember(['luna'], 'mech'), { selected: ['luna', 'mech'], error: null });
const full = ['a', 'b', 'c', 'd', 'e', 'f'];
assert.deepEqual(full.length, GROUP_MAX_MEMBERS);
assert.deepEqual(toggleGroupMember(full, 'g'), { selected: full, error: '6人まで選べます' });
assert.deepEqual(toggleGroupMember(full, 'c'), { selected: ['a', 'b', 'd', 'e', 'f'], error: null });
assert.deepEqual(toggleGroupMember(['a', 'b'], 'c', 2), { selected: ['a', 'b'], error: '2人まで選べます' });
assert.equal(canCreateGroup('観測会準備室', GROUP_MIN_MEMBERS), true);
assert.equal(canCreateGroup('観測会準備室', GROUP_MAX_MEMBERS), true);
assert.equal(canCreateGroup('   ', GROUP_MIN_MEMBERS), false);
assert.equal(canCreateGroup('観測会準備室', 1), false);
assert.equal(canCreateGroup('観測会準備室', 7), false);
assert.equal(memberHandle('luna'), 'luna');
assert.equal(memberHandle('all'), 'bot-all');
assert.equal(memberHandle('Everyone'), 'bot-Everyone');
assert.equal(memberHandle('alliance'), 'alliance');
assert.equal(groupSubtitle(3), 'グループチャット · 3人');

// Paper action-card wording (mock roomCard).
assert.deepEqual(actionCardCopy('approval'), { title: '承認が必要です', body: '' });
assert.deepEqual(actionCardCopy('continue'), {
  title: '会話を続けますか？', body: '設定した回数に達しました。続けると、もう一巡します。',
});
assert.deepEqual(actionCardCopy('retry'), { title: '応答を生成できませんでした', body: '時間内に終わりませんでした。' });
assert.deepEqual(actionCardCopy('discard'), { title: '応答を生成できませんでした', body: '時間内に終わりませんでした。' });


// ---------------------------------------------------------------- member editing (#290)
const editableRoom: Room = {
  room_id: 'r1', name: '観測会準備室', members,
  authority_gateway_id: 'gw', authority_epoch: 1, revision: 1, created_at: 1, updated_at: 1,
};
const caps = (over: Partial<GroupsCapabilitiesResult> = {}): GroupsCapabilitiesResult => ({
  protocol_version: 1, driver: true, persistent_process: true, authority_gateway_id: 'gw',
  room_link: { enabled: false }, features: [], methods: ['groups.members.update'], max_log_limit: 100,
  seatable_profiles: ['luna', 'letter', 'mech'], ...over,
});
assert.equal(groupSupportsMemberEdit(caps()), true);
assert.equal(groupSupportsMemberEdit(caps({ driver: false })), false);
assert.equal(groupSupportsMemberEdit(caps({ methods: ['groups.rename'] })), false);
assert.equal(groupSupportsMemberEdit(null), false);
assert.equal(canEditGroupMembers(editableRoom, caps()), true);
assert.equal(canEditGroupMembers({ ...editableRoom, revision: 1.5 }, caps()), false);
assert.equal(canEditGroupMembers({ ...editableRoom, revision: NaN }, caps()), false);
assert.equal(canEditGroupMembers({ ...editableRoom, revision: undefined as unknown as number }, caps()), false);
assert.equal(canEditGroupMembers({ ...editableRoom, revision: -1 }, caps()), false);
assert.equal(canEditGroupMembers({ ...editableRoom, authority_gateway_id: 'other' }, caps()), false);
assert.equal(canEditGroupMembers(editableRoom, caps({ authority_gateway_id: '' })), false);
assert.equal(canEditGroupMembers({ ...editableRoom, authority_gateway_id: '' }, caps({ authority_gateway_id: '' })), false);
assert.equal(canEditGroupMembers(editableRoom, caps({ driver: false })), false);
assert.equal(canEditGroupMembers(editableRoom, caps({ methods: ['groups.rename'] })), false);
assert.equal(canEditGroupMembers(editableRoom, null), false);
assert.equal(canEditGroupMembers(editableRoom, caps(), true), false, 'blocked roster never allows editing');

// Reload merge keeps only fields edited locally; untouched routing/notes pick up remote changes.
assert.deepEqual(mergeReloadedContext(
  { purpose: '旧目的', notes: '旧メモ', routing: 'everyone', lead_member_id: '' },
  { purpose: 'ローカル目的', notes: '旧メモ', routing: 'everyone', lead_member_id: '' },
  { purpose: 'リモート目的', notes: 'リモートメモ', routing: 'lead', lead_member_id: 'm2' },
  members,
), {
  draft: { purpose: 'ローカル目的', notes: 'リモートメモ', routing: 'lead', lead_member_id: 'm2' }, leaderReset: false,
});
assert.deepEqual(mergeReloadedContext(
  { purpose: '旧目的', notes: '旧メモ', routing: 'everyone', lead_member_id: '' },
  { purpose: '旧目的', notes: 'ローカルメモ', routing: 'lead', lead_member_id: 'm1' },
  { purpose: 'リモート目的', notes: 'リモートメモ', routing: 'everyone', lead_member_id: '' },
  members,
), {
  draft: { purpose: 'リモート目的', notes: 'ローカルメモ', routing: 'lead', lead_member_id: 'm1' }, leaderReset: false,
});
// A locally picked leader removed from the fresh roster restores the latest saved routing and flags reselect.
assert.deepEqual(mergeReloadedContext(
  { purpose: '旧目的', notes: '', routing: 'everyone', lead_member_id: '' },
  { purpose: 'ローカル目的', notes: '', routing: 'lead', lead_member_id: 'm1' },
  { purpose: 'リモート目的', notes: '', routing: 'lead', lead_member_id: 'm2' },
  members.filter((member) => member.member_id !== 'm1'),
), {
  draft: { purpose: 'ローカル目的', notes: '', routing: 'lead', lead_member_id: 'm2' }, leaderReset: true,
});

// Missing/invalid seatable_profiles never fail open to every Bot.
assert.deepEqual(groupSeatableProfiles(caps()), ['luna', 'letter', 'mech']);
assert.equal(groupSeatableProfiles(caps({ seatable_profiles: null })), null);
assert.equal(groupSeatableProfiles(caps({ seatable_profiles: undefined })), null);
assert.equal(groupSeatableProfiles(caps({ seatable_profiles: ['luna', 3] as unknown as string[] })), null);
assert.equal(groupSeatableProfiles(null), null);

// Busy includes work in flight, live activity/tasks and pending actions (retry/approval/continue).
const driver = (over: Record<string, unknown> = {}) => ({
  running: true, working: false, blocked: false, counts: {}, pending_actions: [], peer_routes: [], ...over,
}) as Parameters<typeof groupRoomBusy>[0];
assert.equal(groupRoomBusy(undefined), false);
assert.equal(groupRoomBusy(driver()), false);
assert.equal(groupRoomBusy(driver({ counts: { settled: 4, failed: 1, cancelled: 2 } })), false);
assert.equal(groupRoomBusy(driver({ working: true })), true);
assert.equal(groupRoomBusy(driver({ pending_actions: [{ kind: 'continue' }] })), true);
assert.equal(groupRoomBusy(driver({ member_activity: [{ member_id: 'm1', status: 'running' }] })), true);
assert.equal(groupRoomBusy(driver({ counts: { running: 1 } })), true);
assert.equal(groupRoomBusy(driver({ counts: { stopping: 1 } })), true);

// Descriptors use only the wire fields and keep old seats verbatim (including a missing target).
assert.deepEqual(memberDescriptor('mech', '整備'), {
  member_id: 'mech', profile: 'mech', handle: 'mech', display_name: '整備', target: { kind: 'local', profile: 'mech' },
});
assert.equal(memberDescriptor('all', '全員').handle, 'bot-all');
const legacySeat: RoomMember = {
  member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', extra: 'drop-me',
};
assert.deepEqual(payloadMember(legacySeat), { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ' });
assert.deepEqual(payloadMember({ ...legacySeat, display_name: '', target: { kind: 'local', profile: 'luna' } }), {
  member_id: 'm1', profile: 'luna', handle: 'luna', target: { kind: 'local', profile: 'luna' },
});

const savedSeats: RoomMember[] = [
  { member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ', target: { kind: 'local', profile: 'luna' } },
  { member_id: 'm2', profile: 'remote', handle: 'remote', display_name: '外部', target: {
    kind: 'peer', peer_id: 'peer', installation_id: 'install', profile: 'remote', capability_digest: 'a'.repeat(64),
  } },
  { member_id: 'm3', profile: 'letter', handle: 'letter', display_name: '広報', target: { kind: 'local', profile: 'letter' } },
];
const liveBots = [
  { profile: 'luna', label: 'ルナ（新）' },
  { profile: 'mech', label: '整備' },
  { profile: 'ghost', label: 'ゴースト' },
];
const allSelected = new Set(['m1', 'm2', 'm3']);
const leadChoices = buildMemberChoices({
  members: savedSeats, bots: liveBots, seatable: ['luna', 'mech'], routing: 'lead', leadMemberId: 'm1', selected: allSelected,
});
assert.deepEqual(leadChoices.map((choice) => [choice.member.member_id, choice.label, choice.existing, choice.locked, choice.lockReason, choice.conflict]),
  [
    ['m1', 'ルナ（新）', true, true, 'lead', false],
    ['m2', '外部', true, true, 'peer', false],
    ['m3', '広報', true, false, null, false],
    ['mech', '整備', false, false, null, false],
  ]);
assert.deepEqual(leadChoices[0].member, savedSeats[0], 'saved seat keeps its original descriptor despite the live label');
// Not lead routing: the previous lead can be removed. Missing seatable_profiles adds nobody.
const everyoneChoices = buildMemberChoices({
  members: savedSeats, bots: liveBots, seatable: null, routing: 'everyone', leadMemberId: 'm1', selected: allSelected,
});
assert.equal(everyoneChoices.length, 3);
assert.equal(everyoneChoices.find((choice) => choice.member.member_id === 'm1')?.locked, false);
assert.equal(everyoneChoices.some((choice) => !choice.existing), false, 'missing seatable profiles never fail open');
const listedChoices = buildMemberChoices({
  members: savedSeats, bots: liveBots, seatable: ['luna', 'mech'], routing: 'everyone', selected: allSelected,
});
assert.deepEqual(listedChoices.filter((choice) => !choice.existing).map((choice) => choice.label), ['整備']);
assert.equal(listedChoices.some((choice) => choice.label === 'ゴースト'), false, 'seatable ∩ live Bots');

// A new Bot colliding with an existing identity or handle is offered as a conflict and never selectable.
const collisionSeats: RoomMember[] = [{
  member_id: 'm9', profile: 'other', handle: 'mech', display_name: '旧', target: { kind: 'local', profile: 'other' },
}];
const collision = buildMemberChoices({
  members: collisionSeats, bots: [{ profile: 'mech', label: '整備' }], seatable: ['mech'], selected: new Set(['m9']),
});
assert.equal(collision[1].conflict, true);
assert.equal(collision.filter((choice) => !choice.existing && !choice.conflict).length, 0);

// A checked Bot that leaves the roster stays visible as unavailable and blocks Save until unchecked.
const picked = new Map([['mech', { member: memberDescriptor('mech', '整備'), label: '整備' }]]);
const goneChoices = buildMemberChoices({
  members: savedSeats.slice(0, 2), bots: liveBots.filter((bot) => bot.profile !== 'mech'), seatable: ['mech'],
  selected: new Set(['m1', 'm2', 'mech']), picked,
});
assert.equal(goneChoices.find((choice) => choice.member.member_id === 'mech')?.unavailable, true);
assert.deepEqual(unavailableSelectedMembers(goneChoices, new Set(['m1', 'm2', 'mech'])), ['mech']);
const backChoices = buildMemberChoices({
  members: savedSeats.slice(0, 2), bots: liveBots, seatable: ['mech'], selected: new Set(['m1', 'm2', 'mech']), picked,
});
assert.deepEqual(unavailableSelectedMembers(backChoices, new Set(['m1', 'm2', 'mech'])), []);

// Kept seats keep their order and exact descriptors; additions append at the end.
const updated = buildUpdatedMembers(savedSeats, leadChoices, new Set(['m1', 'm2', 'mech']));
assert.deepEqual(updated, [savedSeats[0], savedSeats[1], memberDescriptor('mech', '整備')]);
const withoutPeer = [savedSeats[0], savedSeats[2]];
const localChoices = buildMemberChoices({
  members: withoutPeer, bots: liveBots, seatable: ['luna', 'mech'], routing: 'everyone',
  selected: new Set(['m1', 'm3']),
});
const withKeptLast = buildUpdatedMembers(withoutPeer, localChoices, new Set(['m1', 'm3', 'mech']));
assert.deepEqual(withKeptLast.map((member) => member.member_id), ['m1', 'm3', 'mech']);
assert.deepEqual(withKeptLast[1], savedSeats[2], 'legacy/local seat descriptor is untouched');
// Locked peer/lead seats stay even if a caller passes a stale selected set without them.
assert.deepEqual(buildUpdatedMembers(savedSeats, leadChoices, new Set(['m3'])).map((member) => member.member_id),
  ['m1', 'm2', 'm3']);
const legacyUpdated = buildUpdatedMembers([legacySeat], [{
  member: legacySeat, label: 'ルナ', existing: true, locked: false, lockReason: null, conflict: false, unavailable: false,
}], new Set(['m1']));
assert.deepEqual(legacyUpdated, [{ member_id: 'm1', profile: 'luna', handle: 'luna', display_name: 'ルナ' }]);

// Server reasons map to Japanese user copy; conflicts ask for refresh/reselect and never leak protocol text.
const reasonError = (reason: string) => Object.assign(Error(reason), { data: { reason } });
for (const reason of [
  'room_membership_busy', 'room_membership_conflict', 'room_membership_identity', 'room_membership_lead',
  'room_membership_peer', 'runtime_coordination_required', 'permission_denied', 'profile_mismatch', 'invalid_params',
]) {
  assert.equal(groupErrorReason(reasonError(reason)), reason);
  const text = groupMemberEditError(reasonError(reason));
  assert.match(text, /[\u3040-\u30ff\u3400-\u9fff]/, `${reason} maps to Japanese`);
  assert.equal(text.includes(reason), false, `${reason} code is not shown raw`);
}
assert.match(groupMemberEditError(reasonError('room_membership_conflict')), /読み込んで.*選び直/);
assert.match(groupMemberEditError(reasonError('room_membership_lead')), /リーダーを変更/);
assert.match(groupMemberEditError(reasonError('room_membership_peer')), /別のゲートウェイ/);
assert.equal(groupErrorReason(Error('boom')), '');
assert.match(groupMemberEditError(Error('boom')), /保存できませんでした/);

// room.members_changed is formatted from old/new rosters.
assert.equal(membersChangedText({
  previous_members: savedSeats.slice(0, 2), members: [savedSeats[0], savedSeats[2]],
}), 'メンバーを変更しました（追加: 広報 / 削除: 外部）');
assert.equal(membersChangedText({ previous_members: savedSeats.slice(0, 2), members: [savedSeats[0], savedSeats[1], savedSeats[2]] }),
  'メンバーに 広報 を追加しました');
assert.equal(membersChangedText({ previous_members: savedSeats.slice(0, 2), members: [savedSeats[0]] }),
  'メンバーから 外部 を外しました');
assert.equal(membersChangedText({ previous_members: savedSeats, members: savedSeats }), 'メンバーを変更しました');

console.log('test-groups-view: recipients, routing, leader, 2–6 grid, member edit safety and action cards passed');
