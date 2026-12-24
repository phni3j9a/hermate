// bun poc/test-groups-view.ts — pure helpers for the Phase 5a group screens: recipient targets, routing/leader
// selection (auto only when the gateway supports it), member-grid limits and paper action-card wording.
import assert from 'node:assert/strict';
import type { RoomContext, RoomMember } from '../src/hermes/vendor/gateway-contract.generated';
import {
  GROUP_MAX_MEMBERS, GROUP_MIN_MEMBERS, MENTION_ALL, ROUTE_COPY,
  actionCardCopy, applyRouting, canCreateGroup, groupSubtitle, leaderCandidates, memberHandle, mentionPrefix,
  recipientTargets, resolveLeaderId, routingDiffers, routingOptions, routingSummary, toggleGroupMember,
} from '../src/features/groups/group-view';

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

console.log('test-groups-view: recipients, routing, leader, 2–6 grid and action cards passed');
