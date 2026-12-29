// bun poc/test-chat-shell.ts — #229 Phase 5a conversation shell logic: header geometry, swipe-to-back curve,
// composer action states, find count, sidebar row markers, and the ChatScene world hand-off.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AgentWorld, ChatScene } from '../src/features/agent-world';
import {
  CHAT_HEADER_HEIGHT, CHAT_NAME_HEIGHT, CHAT_SUB_ROW, CHAT_SUB_TARGET, CHAT_SWIPE_CLOSE, CHAT_TITLE_HEIGHT, CHAT_TITLE_WIDTH, COMPOSER_ACTION_LABEL, chatHeaderLayout, chatSwipeExpansion, chatSwipeFade,
  composerActionDisabled, composerActionState, findCountLabel, shouldCloseChatSwipe, sideRowMeta, withAlpha,
} from '../src/features/chat/logic/chat-shell';

// Header geometry below the safe area (face anchor = safe top + 38, header body = 136).
const layout = chatHeaderLayout(24);
assert.equal(CHAT_HEADER_HEIGHT, 136);
assert.deepEqual(layout, { headerHeight: 160, faceY: 62, faceTop: 26, nameTop: 97, subTop: 123 });
assert.deepEqual(chatHeaderLayout(-5), { headerHeight: 136, faceY: 38, faceTop: 2, nameTop: 73, subTop: 99 });
// The face and the name are one target; the context row starts exactly where it ends. Both are at least 48 dp, and the
// context row's words stay inside the header while only its target reaches past the bottom edge.
assert.deepEqual([CHAT_TITLE_WIDTH, CHAT_TITLE_HEIGHT, CHAT_SUB_TARGET], [144, 97, 48]);
assert.equal(layout.nameTop + CHAT_NAME_HEIGHT, layout.faceTop + CHAT_TITLE_HEIGHT);
assert.equal(layout.subTop, layout.faceTop + CHAT_TITLE_HEIGHT);
assert.ok(layout.subTop + CHAT_SUB_ROW <= layout.headerHeight);
const chatScreen = readFileSync(new URL('../src/features/bots/BotChatScreen.tsx', import.meta.url), 'utf8');
assert.doesNotMatch(chatScreen, /navigate\('Memory'/, 'the face no longer opens Memory; the profile does');
assert.equal(chatScreen.match(/navigate\('BotDetail'/g)?.length, 1, 'one title button opens the profile');

// Both inverted lists use the measured dock and the shared reading hook, not the live panel's focus flag.
const groupScreen = readFileSync(new URL('../src/features/groups/GroupScreen.tsx', import.meta.url), 'utf8');
for (const screen of [chatScreen, groupScreen]) {
  assert.match(screen, /showJump && <JumpToLatest above=\{dockBottom \+ dockH\} .*onPress=\{reading\.jumpToLatest\}/);
  assert.match(screen, /const showJump = reading\.awayFromLatest/);
}
const botJump = chatScreen.match(/const showJump = [^;]+/)![0];
assert.match(chatScreen, /const suppressed = search \|\|/);
assert.match(botJump, /!suppressed && !edit/);
assert.doesNotMatch(botJump, /panelShown/, 'focused chats count as panelShown even with no live panel');
assert.match(chatScreen, /const jumpTop = dockVisible \? panelTop \+ liveDockHeight/);

// Swipe-down curve: body shrinks to 0.3, text/log fades out over 110 dp, release past 105 closes.
assert.equal(chatSwipeExpansion(0), 1);
assert.equal(chatSwipeExpansion(-20), 1);
assert.equal(chatSwipeExpansion(430), 0.3);
assert.equal(chatSwipeExpansion(9999), 0.3);
assert.ok(Math.abs(chatSwipeExpansion(215) - 0.5) < 1e-9);
assert.equal(chatSwipeFade(0), 1);
assert.equal(chatSwipeFade(55), 0.5);
assert.equal(chatSwipeFade(110), 0);
assert.equal(chatSwipeFade(300), 0);
assert.equal(shouldCloseChatSwipe(CHAT_SWIPE_CLOSE), false);
assert.equal(shouldCloseChatSwipe(CHAT_SWIPE_CLOSE + 0.1), true);
assert.equal(shouldCloseChatSwipe(Number.NaN), false);

// Composer single agent-coloured action: send / busy clock / stop / mic.
assert.equal(composerActionState({ running: false, hasDraft: false }), 'mic');
assert.equal(composerActionState({ running: false, hasDraft: true }), 'send');
assert.equal(composerActionState({ running: true, hasDraft: false, busySend: true }), 'stop');
assert.equal(composerActionState({ running: true, hasDraft: true, busySend: false }), 'stop');
assert.equal(composerActionState({ running: true, hasDraft: true, busySend: true }), 'clock');
assert.equal(composerActionDisabled('mic', { canSend: false, canStop: false }), false);
assert.equal(composerActionDisabled('send', { canSend: false, canStop: true }), true);
assert.equal(composerActionDisabled('clock', { canSend: true, canStop: false }), false);
assert.equal(composerActionDisabled('stop', { canSend: true, canStop: false }), true);
assert.equal(COMPOSER_ACTION_LABEL.clock, '送信方法を選択');
assert.equal(COMPOSER_ACTION_LABEL.stop, '応答を停止');

// Find count label.
assert.equal(findCountLabel('', 1, 0), '');
assert.equal(findCountLabel('  ', 1, 0), '');
assert.equal(findCountLabel('説明', 1, 0), '一致なし');
assert.equal(findCountLabel('説明', 2, 5), '2 / 5');
assert.equal(findCountLabel('説明', 9, 5), '5 / 5');

// Sidebar markers: draft marker, reserved count replaces preview, current time reads 表示中.
const draftMeta = sideRowMeta({ preview: '本文', draft: true, current: true });
assert.deepEqual(draftMeta, { draft: true, queued: 0, preview: '本文', running: false, unread: false, time: '表示中' });
const queued = sideRowMeta({ preview: '本文', queued: 2, time: '2分前' });
assert.equal(queued.preview, '予約 2件');
assert.equal(queued.time, '2分前');
assert.equal(sideRowMeta({ queued: -3 }).queued, 0);
assert.equal(sideRowMeta({ running: true, unread: true }).running, true);

// rgba helper for the header/dock gradients over the pale agent surface.
assert.equal(withAlpha('#7ABADC', 0.5), 'rgba(122, 186, 220, 0.5)');
assert.equal(withAlpha('#FAFAFA', 0), 'rgba(250, 250, 250, 0)');
assert.equal(withAlpha('not-a-color', 0.5), 'not-a-color');

// ChatScene: selected Mate expands and hides the others, restores the Team state on leave.
const world = new AgentWorld({ width: 390, height: 780 });
const a = world.addMate({ id: 'a', name: 'A', color: '#7ABADC', state: 'idle' });
const b = world.addMate({ id: 'b', name: 'B', color: '#E5C98B', state: 'idle' });
const c = world.addMate({ id: 'c', name: 'C', color: '#B3D6A9', state: 'sleep' });
b.away = false;
b.z = 0;
c.away = true;
c.z = 0;
a.R.set(24);
b.R.set(24);
const scene = new ChatScene();
scene.enter(world, 'a');
assert.equal(a.e.t, 1);
assert.equal(a.z, 9);
assert.equal(b.e.t, 0);
assert.equal(c.e.t, 0);
scene.setCue({ focused: true, caret: 3 });
scene.tick(1 / 60, world);
assert.equal(a.away, false);
assert.equal(b.away, false);
assert.equal(c.away, true);
assert.equal(b.R.t, 0);
assert.equal(c.R.t, 0);
assert.equal(a.z, 9);
assert.equal(a.e.t, 1);
assert.deepEqual(a.look, { x: 80 + 3 * 15, y: 780 - 44 });
assert.equal(a.wide.t, 0.5);

scene.setExpansion(0.5);
scene.tick(1 / 60, world);
assert.equal(a.e.t, 0.5);
scene.setCue({ dictating: true });
world.t = 0;
scene.tick(1 / 60, world);
assert.equal(a.wide.t, 0.9);
assert.ok(a.look && Math.abs(a.look.x - 195) < 1e-9 && a.look.y === 740);
scene.setCue({ focused: false, dictating: false });
scene.tick(1 / 60, world);
assert.equal(a.look, null);
assert.equal(a.wide.t, 0);

scene.leave(world);
assert.equal(a.away, false);
assert.equal(b.away, false);
assert.equal(c.away, true);
assert.equal(a.e.t, 0);
assert.equal(b.e.t, 0);
assert.equal(c.e.t, 0);
assert.equal(a.z, 0);
assert.equal(b.R.t, 24);
assert.equal(a.wide.t, 0);
assert.equal(a.look, null);
assert.equal(scene.target, null);
assert.equal(scene.expansion, 1);

console.log('test-chat-shell: header, swipe, composer, find count, sidebar meta and ChatScene passed');
