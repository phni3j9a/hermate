// bun poc/test-tray.ts — the inbox tray over any screen: opening, the open card, and coming back to it from what it opened.
import assert from 'node:assert/strict';
import {
  closeInboxTray, endTrayRequest, getTray, leaveTray, openInboxTray, setTrayCard, settleLeave, subscribeTray, trayRouteChanged,
} from '../src/features/notifications/tray-store';
import { enterDemoAccount } from '../src/storage/account-data';

let calls = 0;
subscribeTray(() => { calls++; });
assert.deepEqual(getTray(), { visible: false });
closeInboxTray();
assert.equal(calls, 0, 'closing a closed tray draws nothing');

// a tapped notification carries what it is about
openInboxTray({ profile: 'luna', open: { kind: 'approval', session_id: 's', request_id: 'r' } });
assert.deepEqual(getTray(), { visible: true, request: { kind: 'approval', session_id: 's', request_id: 'r', profile: 'luna' } });
setTrayCard('a:1');
endTrayRequest();
assert.deepEqual([getTray().request, getTray().open, getTray().visible], [undefined, 'a:1', true]);
openInboxTray();
assert.deepEqual(getTray(), { visible: true }, 'opened again by hand: afresh');

// a conversation opened from the tray, and back: the tray as it was
const board = { key: 'Main-1', root: true, tab: 'BoardTab' as const };
const chat = { key: 'BotChat-2', root: false, tab: 'HomeTab' as const };
const teamRoot = { key: 'Main-1', root: true, tab: 'HomeTab' as const };
setTrayCard('q:1');
leaveTray({ route: board.key, tab: board.tab });
assert.deepEqual([getTray().visible, getTray().open], [false, 'q:1']);
assert.equal(trayRouteChanged(teamRoot), undefined, "Team's root on the way in is not a return");
assert.equal(getTray().visible, false);
assert.equal(trayRouteChanged(chat), undefined);
settleLeave();
assert.ok(getTray().left, 'something did open');
const before = calls;
assert.equal(trayRouteChanged(teamRoot), undefined, 'the same route: nothing to move');
assert.equal(calls, before + 1);
assert.deepEqual([getTray().visible, getTray().open, getTray().left], [true, 'q:1', undefined]);

// back through Team's root to where the tray was opened from: the tab returns with it
leaveTray({ route: 'other', tab: 'BoardTab' });
trayRouteChanged(chat);
assert.equal(trayRouteChanged({ key: 'BotsHome-3', root: true, tab: 'HomeTab' }), 'BoardTab');
assert.equal(getTray().visible, true);

// opened from inside a conversation: any deeper screen is away, that conversation is the way back
closeInboxTray();
openInboxTray();
leaveTray({ route: 'BotChat-9' });
assert.equal(trayRouteChanged({ key: 'TaskDetail-10', root: false }), undefined);
assert.equal(trayRouteChanged({ key: 'BotChat-9', root: false }), undefined);
assert.equal(getTray().visible, true);

// what it was to open was already on screen: it is simply closed
leaveTray({ route: 'BotChat-9' });
settleLeave();
assert.deepEqual(getTray(), { visible: false });
trayRouteChanged(chat);
trayRouteChanged(teamRoot);
assert.equal(getTray().visible, false, 'moving around later never opens it');
leaveTray({ route: 'x' });
assert.equal(getTray().left, undefined, 'only an open tray can be left');

openInboxTray();
const exit = enterDemoAccount();
assert.deepEqual(getTray(), { visible: false }, 'another account starts closed');
exit();
console.log('OK: 受信トレイの開閉・開いているカード・会話から戻ったときの復元');
