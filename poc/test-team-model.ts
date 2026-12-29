// bun poc/test-team-model.ts — pure Team screen view model (#224 Phase 3): filters, sections, mate fields, side-chat dots.
import assert from 'node:assert/strict';
import type { ProfileRow } from '../src/hermes/transport/client';
import type { Room } from '../src/hermes/vendor/gateway-contract.generated';
import { FACES } from '../src/components/faces';
import { AGENT_PALETTE } from '../src/theme/tokens';
import { EMPTY_LOCAL, type SeenMark } from '../src/hermes/bots/local-state';
import { buildRoster, type BotStatus } from '../src/hermes/bots/roster';
import {
  GROUP_LOOK, agentLook, botMatchesFilter, botPreview, buildListSections, dateLabel, faceLine, filterOptions,
  mateStateForBot, mateStateForRoom, normalizeFilter, roomIdOfMate, roomLine, roomMateId, roomMemberIds,
  roomMatchesFilter, sceneProfiles, sideChatActive, sortListBots,
} from '../src/features/bots/team-model';

const metaKey = 'hermes-bots';
const profile = (name: string, meta: Record<string, unknown> = {}, extra: Partial<ProfileRow> = {}): ProfileRow => ({
  name, path: name, display_name: meta.title as string | undefined, description: meta.description as string | undefined,
  ui_meta: { [metaKey]: meta }, ...extra,
});
const rows: ProfileRow[] = [
  profile('fav', { pinned: true, sectionId: 'known', sectionName: '既知', title: 'お気に入り', description: '案内役', color: '#E5C98B', outline: Array(48).fill(1) }, {
    canonical_session: { id: 'c-fav', resolved_id: 'c-fav', message_count: 4, last_active: 300 } as never,
  }),
  profile('old', { sectionId: 'known', sectionName: '既知' }, {
    canonical_session: { id: 'c-old', resolved_id: 'c-old', message_count: 1, last_active: 500 } as never,
  }),
  profile('new', { sectionId: 'known', sectionName: '既知' }, {
    canonical_session: { id: 'c-new', resolved_id: 'c-new', message_count: 9, last_active: 400, preview: '最新の返信' } as never,
  }),
  profile('none', {}, { canonical_session: { id: 'c-none', resolved_id: 'c-none', message_count: 0, last_active: 100 } as never }),
  profile('hidden', { hidden: true, pinned: true, sectionId: 'known', sectionName: '既知' }),
  profile('remote', { sectionId: 'far', sectionName: '別フォルダ' }),
];
const secret = profile('secret', { hidden: true }, { has_avatar: true });
assert.deepEqual(sceneProfiles([rows[0], secret]), [rows[0]], 'Offline must not revive hidden faces or load their photos');
assert.deepEqual(sceneProfiles([secret]), []);
assert.deepEqual(sceneProfiles([secret], ['secret', 'unknown', 'unknown']), [secret, { name: 'unknown', path: '' }]);
const status: Record<string, BotStatus> = {
  fav: { attention: true, attentionText: '観測会を登録してよいですか？' },
  old: { running: true, lastReply: '**計測中**' },
  new: { lastActive: 400 },
  none: { lastReply: 'メモ' },
};
const seen: Record<string, SeenMark> = { new: { count: 5, at: 1 } };
const roster = buildRoster(rows, { folders: [{ id: 'known', name: '既知' }], status, seen, filter: 'all' });
const room: Room = {
  room_id: 'r1', name: '観測会係', members: [
    { member_id: 'fav', profile: 'fav', display_name: 'お気に入り', target: { kind: 'local' } },
    { member_id: 'none', profile: 'none', display_name: 'なし' },
    { member_id: 'old', profile: 'old', target: { kind: 'peer' } },
    { member_id: 'ghost', profile: 'ghost' },
    { member_id: 'fav', profile: 'fav' },
  ],
  authority_gateway_id: 'gw', authority_epoch: 1, revision: 1, created_at: 1, updated_at: 1,
};

assert.equal(dateLabel(new Date(2026, 11, 24)), '12月24日 木曜日');
assert.equal(roomMateId('r1'), 'group:r1');
assert.equal(roomIdOfMate('group:r1'), 'r1');
assert.equal(roomIdOfMate('fav'), null);

// Filters: all / favorites / local and remote folders / groups.
assert.deepEqual(filterOptions({ folders: [{ id: 'known', name: '既知' }] }, rows).map((o) => [o.value, o.label]), [
  ['all', 'すべて'], ['fav', 'お気に入り'], ['folder:known', '既知'], ['folder:far', '別フォルダ'], ['group', 'グループ'],
]);
assert.equal(normalizeFilter('folder:known', [{ id: 'known', name: '既知' }], rows), 'folder:known');
assert.equal(normalizeFilter('folder:gone', [{ id: 'known', name: '既知' }], rows), 'all');
assert.equal(normalizeFilter('fav', [], rows), 'fav');
assert.equal(botMatchesFilter({ pinned: true }, 'fav'), true);
assert.equal(botMatchesFilter({ hidden: true, pinned: true }, 'fav'), false);
assert.equal(botMatchesFilter({ hidden: true }, 'all'), false);
assert.equal(botMatchesFilter({ sectionId: 'known' }, 'folder:known'), true);
assert.equal(botMatchesFilter({ sectionId: 'known' }, 'folder:other'), false);
assert.equal(botMatchesFilter({ pinned: true, sectionId: 'known' }, 'folder:known'), true);
assert.equal(botMatchesFilter({}, 'group'), false);
assert.equal(roomMatchesFilter('all'), true);
assert.equal(roomMatchesFilter('group'), true);
assert.equal(roomMatchesFilter('fav'), false);
assert.equal(roomMatchesFilter('folder:known'), false);

// Bot state / preview.
assert.equal(mateStateForBot({ attention: true, running: true, unread: 3 }), 'wait');
assert.equal(mateStateForBot({ attention: false, running: true, unread: 3 }), 'work');
assert.equal(mateStateForBot({ attention: false, running: false, unread: 3 }), 'news');
assert.equal(mateStateForBot({ attention: false, running: false, unread: 0 }), 'idle');
assert.equal(mateStateForBot({ attention: true, running: false, unread: 0, meta: { hidden: true } }), 'sleep');
assert.equal(botPreview({ attention: true, attentionText: '承認待ちの内容', preview: '前の返信' }), '承認待ちの内容');
assert.equal(botPreview({ attention: true, attentionText: '承認待ちの内容', preview: '' }), '承認待ちの内容');
assert.equal(botPreview({ attention: false, attentionText: '古い待ち', preview: '最新' }), '最新');
assert.equal(mateStateForRoom({ attention: true, running: true }), 'wait');
assert.equal(mateStateForRoom({ attention: false, running: true }), 'work');
assert.equal(mateStateForRoom({}), 'idle');

// Face-card text is state-based and separate from the list botPreview/roomLine.
assert.equal(faceLine('idle', '前の返信'), '');
assert.equal(faceLine('sleep', '前の返信'), '');
assert.equal(faceLine('work', '前の返信'), '作業中');
assert.equal(faceLine('news', '前の返信'), '新しい返信');
assert.equal(faceLine('wait', '観測会を予定表に登録してよいですか？'), '観測会を予定表に登録してよいですか？');
assert.equal(faceLine('wait'), '返信待ち');
assert.equal(faceLine('wait', '  \n '), '返信待ち');
assert.equal(faceLine('wait', '**確認してください**。詳細はこちら'), '確認してください。');
assert.equal(faceLine('wait', '一行目です\n二行目です'), '一行目です');
assert.equal(faceLine('wait', '一行目です。二行目です。'), '一行目です。');
assert.equal(faceLine('wait', 'Are you sure? Next line'), 'Are you sure?');
assert.equal(faceLine('wait', '送信先：東京でよいですか？'), '送信先：東京でよいですか？');
assert.equal(faceLine('wait', '12:30 に集合してください'), '12:30 に集合してください');
assert.equal(faceLine('wait', 'https://example.com/a?b=1'), 'https://example.com/a?b=1');
assert.equal(faceLine('wait', '間隔   を\n詰めて   ください'), '間隔 を');
assert.equal(faceLine('wait', '## 確認してください\n詳細'), '確認してください');
assert.equal(faceLine('wait', '```\ncode\n```\n本当の質問？'), '本当の質問？');
assert.equal(faceLine('wait', '[承認](https://example.com) しますか？ 続き'), '承認 しますか？');
assert.equal(faceLine('wait', '📝'.repeat(30) + '。次'), '📝'.repeat(27) + '…');

// Colours: explicit palette colour + dark pair + saved outline, or face default.
const favRow = rows[0], favMeta = roster.sections.find((s) => s.key === 'fav')!.bots[0].meta;
const look = agentLook(favRow, favMeta);
assert.equal(look.color, '#E5C98B');
assert.equal(look.darkColor, '#D9BC82');
assert.equal(look.outline?.length, 48);
assert.equal(look.face, FACES[look.face] ? look.face : '');
assert.equal(GROUP_LOOK.face, 'minato');
assert.equal(GROUP_LOOK.color, '#E2E4E9');
assert.equal(GROUP_LOOK.darkColor, '#9AA1AF');
const fallback = agentLook(rows[3], {});
const expectedFallback = AGENT_PALETTE.find((c) => c.name === FACES[fallback.face].color)!;
assert.equal(fallback.color, expectedFallback.light);
assert.equal(fallback.darkColor, expectedFallback.dark);
assert.equal(agentLook(profile('x', { shape: 'hana', custom: true }), { shape: 'hana', custom: true }).face, 'hana');
assert.equal(agentLook(profile('koharu', {})).face, 'yui');
assert.equal(agentLook(profile('ren-thinking', {})).face, 'ren');
const badColor = agentLook(profile('x', { color: 'not-a-colour' }), { color: 'not-a-colour' });
assert.equal(badColor.color, AGENT_PALETTE.find((c) => c.name === FACES[badColor.face].color)!.light);

// Group members: only local ids that exist, member_id fallback, deduplicated.
assert.deepEqual(roomMemberIds(room, rows), ['fav', 'none']);
assert.deepEqual(roomMemberIds({ members: [] }, rows), []);
assert.equal(roomLine(room, { text: 'まとめました', who: 'お気に入り' }), 'お気に入り: まとめました');
assert.equal(roomLine(room, { text: 'まとめました' }), 'まとめました');
assert.equal(roomLine(room, {}), 'お気に入り、なし、old、ghost、fav');
assert.equal(roomLine({ members: [] }, {}), 'まだ会話はありません');

// List sections: favorites, folders (without pinned), unclassified, groups, hidden.
const all = buildListSections({ rows, folders: [{ id: 'known', name: '既知' }], roster, rooms: [room], filter: 'all' });
assert.deepEqual(all.map((s) => [s.key, s.title, s.kind]), [
  ['fav', 'お気に入り', 'agents'], ['sec:known', '既知', 'agents'], ['sec:far', '別フォルダ', 'agents'],
  ['none', 'フォルダなし', 'agents'], ['group', 'グループ', 'groups'], ['hid', '非表示', 'hidden'],
]);
const favSection = all[0], known = all[1], far = all[2], none = all[3], groups = all[4], hidden = all[5];
assert.ok(favSection.kind === 'agents' && known.kind === 'agents' && far.kind === 'agents' && none.kind === 'agents');
assert.ok(groups.kind === 'groups' && hidden.kind === 'hidden');
assert.deepEqual(favSection.bots.map((b) => b.name), ['お気に入り']);
assert.deepEqual(known.bots.map((b) => b.name), ['new', 'old']);
assert.deepEqual(far.bots.map((b) => b.name), ['remote']);
assert.deepEqual(none.bots.map((b) => b.name), ['none']);
assert.deepEqual(groups.rooms.map((r) => r.room_id), ['r1']);
assert.deepEqual(hidden.bots.map((b) => b.name), ['hidden']);
// Rank order: wait > news > work > idle.
assert.deepEqual(sortListBots([...roster.sections.flatMap((s) => s.bots)]).map((b) => b.name), ['お気に入り', 'new', 'old', 'none', 'remote']);
// Filtered lists keep pinned items in a folder and hide groups; group filter shows only groups.
const fav = buildListSections({ rows, folders: [{ id: 'known', name: '既知' }], roster, rooms: [room], filter: 'fav' });
assert.deepEqual(fav.map((s) => [s.key, s.bots.map((b) => b.name)]), [['fav', ['お気に入り']]]);
const knownOnly = buildListSections({ rows, folders: [{ id: 'known', name: '既知' }], roster, rooms: [room], filter: 'folder:known' });
assert.deepEqual(knownOnly.map((s) => [s.title, s.kind === 'agents' ? s.bots.map((b) => b.name) : []]), [['既知', ['お気に入り', 'new', 'old']]]);
const groupOnly = buildListSections({ rows, folders: [{ id: 'known', name: '既知' }], roster, rooms: [room], filter: 'group' });
assert.deepEqual(groupOnly.map((s) => [s.key, s.kind === 'groups' ? s.rooms.length : 0]), [['group', 1]]);
assert.deepEqual(buildListSections({ rows, folders: [], roster, rooms: [], filter: 'group' }), []);

// Side chat dot: canonical and cron ignored; running or unread (from local marks) counts.
const canonical = ['c-main'];
const bare = { ...EMPTY_LOCAL };
const sessions = [
  { id: 'c-main', session_id: 'c-main', running: true, message_count: 2 },
  { id: 'cron-1', source: 'cron', running: true, message_count: 2 },
  { id: 'side-idle', session_id: 'side-idle', source: 'gui', running: false, message_count: 1 },
];
assert.equal(sideChatActive(bare.sessionSeen, 'fav', sessions, canonical), false);
assert.equal(sideChatActive(bare.sessionSeen, 'fav', [...sessions, { id: 'side-run', running: true, message_count: 1 }], canonical), true);
const marked = { fav: { 'side-idle': { count: 1, at: 1 } } };
assert.equal(sideChatActive(marked, 'fav', sessions, canonical), false);
assert.equal(sideChatActive(marked, 'fav', [...sessions.slice(0, 2), { id: 'side-idle', message_count: 3 }], canonical), true);
assert.equal(sideChatActive(marked, 'other', [...sessions.slice(0, 2), { id: 'side-idle', message_count: 3 }], canonical), false);
assert.equal(sideChatActive(marked, 'fav', sessions, ['c-main', 'side-idle']), false);

console.log('test-team-model: filters, sections, mate fields, group members, side-chat dots passed');
