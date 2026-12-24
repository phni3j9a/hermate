/// <reference types="node" />
// bun src/features/computer/live-operations.test.ts — pure Computer Use UI policy and bounded operation log.
import assert from 'node:assert/strict';
import { displayStatusLine, displayZoomScript } from './display-logic';
import { RECENT_OPERATION_LIMIT, displayOperation, pushRecentOperation, toolOperation, type RecentOperation } from './live-operations';
import type { DisplayStatus } from '../../hermes/vendor/gateway-contract.generated';

const status = (running: boolean, holder: 'agent' | 'human'): DisplayStatus => ({
  profile: 'default', supported: true, installed: true, missing: [], running, geometry: '1280x800',
  lease: { holder, epoch: 1, since: 1 }, profile_key: '/home/default',
});

// ---- headline copy for PIP and the full-screen header ----
assert.equal(displayStatusLine({ botName: 'レン', status: status(true, 'agent'), mode: 'bot', live: true, lost: '', restricted: false }), 'レンが操作中');
assert.equal(displayStatusLine({ botName: 'レン', status: status(true, 'human'), mode: 'you', live: true, lost: '', restricted: false }), '手動で操作中');
assert.equal(displayStatusLine({ botName: 'レン', status: status(true, 'human'), mode: 'other-human', live: true, lost: '', restricted: false }), 'ほかの人が操作中');
assert.equal(displayStatusLine({ botName: 'レン', status: status(false, 'agent'), mode: 'off', live: false, lost: '', restricted: false }), '画面はオフです');
assert.equal(displayStatusLine({ botName: 'レン', status: status(true, 'agent'), mode: 'bot', live: true, lost: '切れた', restricted: false }), '接続が切れています');
assert.equal(displayStatusLine({ botName: 'レン', status: status(true, 'agent'), mode: 'unavailable', live: false, lost: '', restricted: false }), '画面を利用できません');
assert.equal(displayStatusLine({ botName: 'レン', status: status(true, 'agent'), mode: 'bot', live: false, lost: '', restricted: false }), '接続しています…');
assert.equal(displayStatusLine({ botName: 'レン', status: status(true, 'agent'), mode: 'bot', live: false, lost: '', restricted: true }), '画面は起動中です');

// ---- 1×/2× zoom injection uses the existing rfb-html globals at the viewport centre ----
assert.equal(displayZoomScript(false), 'screenZoomReset?.()');
const zoom = displayZoomScript(true);
assert.match(zoom, /^zoom\?\.\(2,/);
assert.match(zoom, /window\.innerWidth\/2/);
assert.match(zoom, /window\.innerHeight\/2/);
assert.equal((zoom.match(/window\.innerWidth\/2/g) ?? []).length, 2); // final and focal point are both the centre

// ---- real display transitions only; the first observed status is never presented as history ----
const agentOn = { running: true, holder: 'agent' as const, ours: false };
const humanOn = { running: true, holder: 'human' as const, ours: true };
const otherHumanOn = { running: true, holder: 'human' as const, ours: false };
assert.equal(displayOperation(null, agentOn, 'レン'), null);
assert.deepEqual(displayOperation({ running: false, holder: 'agent', ours: false }, agentOn, 'レン'), { key: 'display-start', text: '画面を起動しました' });
assert.deepEqual(displayOperation(agentOn, { running: false, holder: 'agent', ours: false }, 'レン'), { key: 'display-stop', text: '画面を停止しました' });
assert.deepEqual(displayOperation(agentOn, humanOn, 'レン'), { key: 'lease-take', text: '操作を引き継ぎました' });
assert.deepEqual(displayOperation(agentOn, otherHumanOn, 'レン'), { key: 'lease-other', text: 'ほかの人が操作を引き継ぎました' });
assert.deepEqual(displayOperation(humanOn, agentOn, 'レン'), { key: 'lease-back', text: '操作をレンに戻しました' });
assert.equal(displayOperation(agentOn, agentOn, 'レン'), null);
assert.equal(displayOperation(humanOn, { ...humanOn, ours: false }, 'レン'), null);

// ---- bounded, newest first, duplicate consecutive events collapse ----
let list: RecentOperation[] = [];
for (let i = 0; i < RECENT_OPERATION_LIMIT + 3; i++) list = pushRecentOperation(list, `操作${i}`, `k${i}`, 1000 + i);
assert.equal(list.length, RECENT_OPERATION_LIMIT);
assert.equal(list[0].text, `操作${RECENT_OPERATION_LIMIT + 2}`);
assert.equal(list.at(-1)!.text, '操作3');
list = pushRecentOperation(list, '同じ操作', 'same', 2000);
const once = pushRecentOperation(list, '同じ操作', 'same', 2500);
assert.equal(once.length, list.length);
assert.equal(once[0].at, 2500);
assert.equal(pushRecentOperation(list, '', 'empty', 3000), list);
assert.equal(pushRecentOperation([], 'a', 'k', 1, 1).length, 1);
assert.deepEqual(pushRecentOperation([], 'a', 'k', 1, 2), [{ key: 'k', text: 'a', at: 1 }]);

// ---- computer_use tool frames: only fixed sanitised copy; replay/args/other tools excluded ----
assert.deepEqual(toolOperation({ type: 'tool.start', name: 'computer_use' }), { key: 'computer-use-start', text: '画面を操作しています。' });
assert.deepEqual(toolOperation({ type: 'tool.generating', name: 'computer_use' }), { key: 'computer-use-start', text: '画面を操作しています。' });
assert.deepEqual(toolOperation({ type: 'tool.complete', name: 'computer_use' }), { key: 'computer-use-complete', text: '画面の操作が終わりました。' });
assert.equal(toolOperation({ type: 'tool.progress', name: 'computer_use' }), null);
assert.equal(toolOperation({ type: 'tool.start', name: 'computer_use', replayed: true }), null);
assert.equal(toolOperation({ type: 'tool.start', name: 'terminal' }), null);
assert.equal(toolOperation({ type: 'tool.start', name: 'browser_click' }), null);
assert.equal(toolOperation({ type: 'message.delta', name: 'computer_use' }), null);
// The reducer never receives/echoes event args: even a malicious name string is just rejected.
assert.equal(toolOperation({ type: 'tool.start', name: 'computer_use token=secret' }), null);

console.log('computer live-operations tests passed');
