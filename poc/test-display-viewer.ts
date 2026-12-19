// bun poc/test-display-viewer.ts — pure Bot Screen viewer logic shared by ComputerScreen and the chat panel.
import assert from 'node:assert/strict';
import { closeDecision, displayMountKey, displayTexts, mergeStatus, parseRfbEvent, selectDisplayOrigin, splitLabel, streamPlan, takeOverOutcome } from '../src/features/computer/display-logic';
import { RFB_PAUSE_CLOSE, rfbHtml } from '../src/hermes/computer/rfb-html';
import type { DisplayStatus } from '../src/hermes/vendor/gateway-contract.generated';

const base = (over: Partial<DisplayStatus> = {}): DisplayStatus => ({
  profile: 'default', supported: true, installed: true, missing: [], running: false, geometry: '1280x800',
  lease: { holder: 'agent', epoch: 1, since: 1 }, profile_key: '/home/default',
  ...over,
});

// ---- derived Japanese texts (must stay identical to the standalone ComputerScreen wording)
assert.deepEqual(displayTexts({ botName: 'Bot', status: base({ supported: false }), mode: 'unavailable', live: false, lost: '', restricted: false }),
  { label: '画面を利用できません', title: 'コンピューターを利用できません', detail: 'この環境には対応していません。' });
assert.deepEqual(displayTexts({ botName: 'Bot', status: base({ installed: false, missing: ['x', 'y'] }), mode: 'unavailable', live: false, lost: '', restricted: false }),
  { label: '画面を利用できません', title: 'コンピューターを利用できません', detail: '必要なソフトウェアがありません：x、y' });
assert.equal(displayTexts({ botName: 'Bot', status: base({ image_switch: { current_image: 'a', target_image: 'b', containers: 2 } }), mode: 'unavailable', live: false, lost: '', restricted: false }).detail,
  'デスクトップ対応のイメージ（b）への切り替えが必要です。');
assert.equal(displayTexts({ botName: 'Bot', status: base({ blocker: 'Not enough free memory: 10 MB' , memory_available_mb: 12 }), mode: 'unavailable', live: false, lost: '', restricted: false }).detail,
  '空きメモリが足りません（利用可能：12 MB）。');
assert.equal(displayTexts({ botName: 'Bot', status: base({ blocker: 'raw blocker' }), mode: 'unavailable', live: false, lost: '', restricted: false }).detail, 'raw blocker');
assert.equal(displayTexts({ botName: 'Bot', status: base(), mode: 'unavailable', live: false, lost: '', restricted: false }).detail, 'デスクトップのセットアップが必要です。');
assert.deepEqual(displayTexts({ botName: 'Bot', status: base(), mode: 'off', live: false, lost: '', restricted: false }),
  { label: '停止中', title: 'Botのデスクトップ', detail: '起動すると、Botの動きを見守り、必要なときに操作を引き継げます。' });
assert.deepEqual(displayTexts({ botName: 'Bot', status: base({ running: true }), mode: 'bot', live: false, lost: '', restricted: true }),
  { label: '画面は起動中です', title: 'Botのデスクトップ', detail: '操作を引き継ぐと、画面に入力できます。' });
assert.deepEqual(displayTexts({ botName: 'Bot', status: base({ running: true }), mode: 'bot', live: false, lost: '中継に接続できませんでした。', restricted: false }),
  { label: '画面に接続できません', title: '画面の中継が切れました', detail: '中継に接続できませんでした。' });
assert.deepEqual(displayTexts({ botName: 'Bot', status: base({ running: true }), mode: 'bot', live: false, lost: '', restricted: false }),
  { label: '画面に接続中…', title: 'Botのデスクトップ', detail: '操作を引き継ぐと、画面に入力できます。' });
assert.deepEqual(displayTexts({ botName: 'Bot', status: base({ running: true }), mode: 'bot', live: true, lost: '', restricted: false }),
  { label: 'ライブ · Botが操作中', title: 'Botのデスクトップ', detail: '操作を引き継ぐと、画面に入力できます。' });
assert.equal(displayTexts({ botName: 'Bot', status: base({ running: true }), mode: 'other-human', live: true, lost: '', restricted: false }).label, 'ライブ · ほかの人が操作中');
assert.deepEqual(displayTexts({ botName: 'Bot', status: base({ running: true }), mode: 'you', live: true, lost: '', restricted: false }),
  { label: 'ライブ · あなたが操作中', title: 'あなたが操作しています', detail: '画面をタップするとクリックできます。その間、Botは画面を使えません。' });
assert.deepEqual(splitLabel('ライブ · Foo · Barが操作中'), { head: 'ライブ', tail: 'Foo · Barが操作中' });
assert.deepEqual(splitLabel('停止中'), { head: '停止中' });

// ---- status merge never regresses the lease epoch
{
  const prior = base({ lease: { holder: 'human', epoch: 5, since: 10, viewer_hash: 'abc' } });
  const older = base({ running: true, lease: { holder: 'agent', epoch: 4, since: 1 } });
  const merged = mergeStatus(prior, older);
  assert.equal(merged.running, true);
  assert.equal(merged.lease.epoch, 5);
  assert.equal(merged.lease.holder, 'human');
  assert.equal(mergeStatus(prior, base({ lease: { holder: 'agent', epoch: 6, since: 1 } })).lease.epoch, 6);
  assert.equal(mergeStatus(undefined, older).lease.epoch, 4);
}

// ---- RFB messages and close / retry decisions
assert.equal(parseRfbEvent('not json'), null);
assert.equal(parseRfbEvent('null'), null);
assert.equal(parseRfbEvent('[]'), null);
assert.equal(parseRfbEvent('{"type":"other"}'), null);
assert.deepEqual(parseRfbEvent('{"type":"zoom","scale":2.5}'), { kind: 'zoom', scale: 2.5 });
assert.equal(parseRfbEvent('{"type":"zoom","scale":0}'), null);
assert.equal(parseRfbEvent('{"type":"zoom","scale":6}'), null);
assert.equal(parseRfbEvent('{"type":"zoom","scale":"2"}'), null);
assert.deepEqual(parseRfbEvent('{"type":"modifiers","ctrl":1,"alt":0}'), { kind: 'modifiers', ctrl: true, alt: false });
assert.deepEqual(parseRfbEvent('{"type":"keyboard"}'), { kind: 'keyboard' });
assert.deepEqual(parseRfbEvent('{"type":"connected"}'), { kind: 'connected' });
assert.deepEqual(parseRfbEvent('{"type":"closed","code":4401}'), { kind: 'closed', code: 4401 });
assert.deepEqual(parseRfbEvent('{"type":"closed"}'), { kind: 'closed' });
assert.deepEqual(parseRfbEvent('{"type":"error","reason":"boom"}'), { kind: 'error', reason: 'boom' });

const lostGeneric = { kind: 'lost', text: 'もう一度つなぐと続きを見られます。' };
assert.deepEqual(closeDecision({ kind: 'closed', code: 4401 }, 0, true), { kind: 'retry', retries: 1 });
assert.deepEqual(closeDecision({ kind: 'closed', code: 4401 }, 1, true), { kind: 'retry', retries: 2 });
assert.deepEqual(closeDecision({ kind: 'closed', code: 4401 }, 2, true), { ...lostGeneric, retries: 3 });
assert.deepEqual(closeDecision({ kind: 'closed', code: 4000 }, 0, true), { kind: 'retry', retries: 1 });
assert.deepEqual(closeDecision({ kind: 'closed', code: 4001 }, 0, true), { kind: 'stopped' });
assert.deepEqual(closeDecision({ kind: 'closed', code: 4001 }, 0, false), lostGeneric);
assert.deepEqual(closeDecision({ kind: 'closed', code: 4403 }, 0, true), { kind: 'lost', text: 'この画面への接続は許可されていません。' });
assert.deepEqual(closeDecision({ kind: 'closed', code: 1000 }, 0, true), lostGeneric);
assert.deepEqual(closeDecision({ kind: 'closed' }, 0, true), lostGeneric);
assert.deepEqual(closeDecision({ kind: 'error', reason: '画面を読み込めませんでした。' }, 0, true), { kind: 'lost', text: '画面を読み込めませんでした。' });

// ---- stream / lease plan: hidden while holding pauses RFB without releasing; blur stops
{
  const p = (engaged: boolean, visible: boolean, running: boolean, restricted: boolean, holding: boolean) => streamPlan({ engaged, visible, running, restricted, holding });
  assert.equal(p(true, true, true, false, false), 'observe');
  assert.equal(p(true, true, true, false, true), 'observe');
  assert.equal(p(true, false, true, false, true), 'pause');
  assert.equal(p(true, false, true, false, false), 'stop');
  assert.equal(p(false, true, true, false, true), 'stop');
  assert.equal(p(true, true, false, false, true), 'stop');
  assert.equal(p(true, true, true, true, true), 'stop');
}

// ---- late take-over result: keep while engaged with the same viewer id (minimize/switch pauses the stream),
// release when the viewer disengaged/unmounted or the viewer id changed
{
  const o = (alive: boolean, engaged: boolean, viewerId: string, acquiredViewerId = 'v1') =>
    takeOverOutcome({ alive, engaged, viewerId, acquiredViewerId });
  assert.equal(o(true, true, 'v1'), 'keep');
  assert.equal(o(true, true, 'v2'), 'release');
  assert.equal(o(false, true, 'v1'), 'release');
  assert.equal(o(true, false, 'v1'), 'release');
  assert.equal(o(true, true, ''), 'release');
}

// ---- origin selection and remount key
assert.equal(selectDisplayOrigin('https://gw', true, true), 'https://gw');
assert.equal(selectDisplayOrigin(null, true, true), 'http://127.0.0.1:9120');
assert.equal(selectDisplayOrigin(null, true, false), null);
assert.equal(selectDisplayOrigin(null, false, true), null);
assert.equal(selectDisplayOrigin(undefined, undefined, true), null);
assert.equal(displayMountKey('bot', 'https://gw', 'user', 'connected'), JSON.stringify(['bot', 'https://gw', 'user', 'connected']));
assert.equal(displayMountKey('bot', null, null, null), JSON.stringify(['bot', null, null, null]));

// ---- RFB page keeps a pause hook that closes non-cleanly so the gateway keeps a human lease
assert.equal(RFB_PAUSE_CLOSE, 4002);
assert.ok(![1000, 1001].includes(RFB_PAUSE_CLOSE));
const html = rfbHtml('wss://gw/api/display/ws?display_ticket=t', '#fff');
assert.match(html, /window\.screenPause = \(\) => \{/);
assert.ok(html.includes(`ws.close(${RFB_PAUSE_CLOSE})`));
assert.match(html, /if \(paused\) return;\s*\n\s*try \{/);
console.log('display-viewer OK');
