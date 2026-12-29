// #282: Hermes v1.1.2 chat contract — message.complete warning/unsaved retention, peer prompt fields on
// message.start, and the owner's Stop queue hold (`queue_held` / prompt.resume_queue).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  advancesQueueHold, completeTail, frameTail, liveItem, markFrame, pendingTail, resumeState, resumeTail, settleTail,
  switchSessionTail, tailKey, type Mine, type Tail,
} from '../src/features/bots/chat-tail';
import { liveFrame, newLive } from '../src/features/bots/live-turn';
import { botWarningText, turnText } from '../src/features/bots/turn-text';
import { chatProfile, resumeQueue, type ChatTransport } from '../src/features/chat/logic/api';
import { initialThread, storedSubmissions, threadReducer } from '../src/features/chat/logic/thread';
import { buildChatItems } from '../src/hermes/bots/canonical-chat';
import type { TranscriptMessage } from '../src/hermes/vendor/gateway-contract.generated';

// --- message.complete: unsaved + warning are kept on the live item, with the committed row address ---
let live = newLive('a1', 10);
live = liveFrame(live, 'message.start', { turn_id: 't1' });
live = liveFrame(live, 'message.delta', { turn_id: 't1', segment: 0, offset: 0, text: '回答です。' });
live = liveFrame(live, 'message.complete', {
  text: '回答です。', warning: 'ディスクがいっぱいで保存できませんでした。', unsaved: 'disk',
  persisted_turn: { final_assistant_row_id: 42, row_ids: [41, 42], complete: true },
});
assert.equal(live.warning, 'ディスクがいっぱいで保存できませんでした。');
assert.equal(live.unsaved, 'disk');
assert.equal(live.finalRowId, 42);
let item = liveItem(live);
assert.ok(item);
assert.equal(item.text, '回答です。');
assert.equal(item.warning, live.warning);
assert.equal(item.unsaved, 'disk');
assert.equal(botWarningText(item), live.warning);
// warning alone is kept too, and unsaved without warning still gives a Japanese fallback line.
const warningOnly = liveItem(liveFrame(newLive('a2', 1), 'message.complete', { text: 'ok', warning: '再起動により中断しました。' }));
assert.equal(warningOnly?.warning, '再起動により中断しました。');
assert.equal(warningOnly?.unsaved, undefined);
assert.equal(botWarningText(warningOnly ?? {}), '再起動により中断しました。');
const unsavedOnly = liveItem(liveFrame(newLive('a3', 1), 'message.complete', { text: '回答', unsaved: 'disk' }));
assert.match(botWarningText(unsavedOnly ?? {}) ?? '', /未保存/);
// The gateway's full-disk completion also carries failure_reason disk_full + warning (no unsaved key).
const diskFull = liveItem(liveFrame(newLive('a4', 1), 'message.complete', {
  text: '回答', warning: '空き容量を空けてください。', failure_reason: 'disk_full',
}));
assert.equal(diskFull?.warning, '空き容量を空けてください。');
assert.equal(diskFull?.unsaved, 'disk_full');
// A completion text for a turn whose start was missed still retains the answer and its warning.
const lateComplete = completeTail([], 'a5', { text: '遅れて届いた回答', warning: '保存できませんでした', unsaved: 'disk' }, 20);
const lateItem = liveItem(lateComplete[0] as Extract<Tail, { t: 'live' }>);
assert.equal(lateItem?.text, '遅れて届いた回答');
assert.equal(lateItem?.unsaved, 'disk');

// --- unsaved assistant reply survives the immediate history reload, including late answers ---
let unsavedTail: Tail[] = frameTail([], 'u1', 'message.start', {
  turn_id: 'tu1', user_submission_id: 'sub-u1', user_text: '質問です',
}, 30, 2);
unsavedTail = frameTail(unsavedTail, 'u1', 'message.delta', { turn_id: 'tu1', segment: 0, offset: 0, text: '未保存の回答' }, 31);
unsavedTail = completeTail(unsavedTail, 'u1', {
  text: '未保存の回答', warning: '保存できませんでした', unsaved: 'disk',
  persisted_turn: { final_assistant_row_id: 42, row_ids: [], complete: false },
});
assert.ok(unsavedTail.some((x) => x.t === 'mine' && x.admission === 'u1' && x.done));
assert.ok(unsavedTail.some((x) => x.t === 'live' && x.id === 'u1' && x.done && x.unsaved === 'disk'));
const pageBefore: TranscriptMessage[] = [
  { row_id: 1, role: 'user', text: '前の質問' },
  { row_id: 2, role: 'assistant', text: '前の回答' },
];
const settledNow = new Set(unsavedTail.map(tailKey));
for (const [fresh, settled] of [[false, settledNow], [true, new Set<string>()], [true, settledNow]] as const) {
  const kept = settleTail(unsavedTail, pageBefore, settled, fresh);
  assert.ok(kept.some((x) => x.t === 'live' && x.id === 'u1'), 'unsaved reply must not disappear');
  assert.ok(kept.some((x) => x.t === 'mine' && x.key === 'sub-u1'), 'its prompt stays while history lacks the turn');
  const keptItem = liveItem(kept.find((x) => x.t === 'live') as Extract<Tail, { t: 'live' }>);
  assert.equal(keptItem?.text, '未保存の回答');
  assert.equal(keptItem?.warning, '保存できませんでした');
}
// Once the stored user row appears, the prompt settles but the unsaved answer stays.
const pageUser: TranscriptMessage[] = [...pageBefore, { row_id: 5, role: 'user', text: '質問です', display_metadata: { submission_id: 'sub-u1' } }];
const afterUser = settleTail(unsavedTail, pageUser, settledNow, false);
assert.ok(afterUser.some((x) => x.t === 'live' && x.id === 'u1'));
assert.ok(afterUser.some((x) => x.t === 'sent' && x.key === '5' && x.submission === 'sub-u1'));
assert.ok(!afterUser.some((x) => x.t === 'mine'));
// When persisted_turn's final row finally appears, the live answer retires (no duplicate and no stale warning).
const pageFinal: TranscriptMessage[] = [...pageUser, { row_id: 42, role: 'assistant', text: '未保存の回答' }];
const afterFinal = settleTail(unsavedTail, pageFinal, settledNow, false);
assert.ok(!afterFinal.some((x) => x.t === 'live' && x.id === 'u1'));
assert.ok(!afterFinal.some((x) => x.t === 'notice'));
// A reconnect/resume also keeps an unsaved answer and its prompt even when another turn now runs.
const seen = new Set(unsavedTail.map(tailKey));
const resumed = resumeTail(unsavedTail, seen, true, 'other-admission', [], new Map());
assert.ok(resumed.some((x) => x.t === 'live' && x.id === 'u1'));
assert.ok(resumed.some((x) => x.t === 'mine' && x.key === 'sub-u1'));
// A message.complete warning without unsaved survives the turn being replaced by stored history as a notice.
const warned = completeTail([], 'w1', { text: '保存済みの回答', warning: '履歴の同期に失敗しました' }, 40);
const warnedPage: TranscriptMessage[] = [{ row_id: 9, role: 'assistant', text: '保存済みの回答' }];
const afterWarn = settleTail(warned, warnedPage, new Set(warned.map(tailKey)), true);
assert.ok(!afterWarn.some((x) => x.t === 'live'));
const warningNotice = afterWarn.find((x) => x.t === 'notice');
assert.ok(warningNotice?.t === 'notice' && warningNotice.text === '履歴の同期に失敗しました' && warningNotice.tone === 'warn');
assert.deepEqual(settleTail(afterWarn, warnedPage, new Set(), true), afterWarn, 'the kept warning is not dropped again');
// A different session never inherits the old unsaved answer, its prompt or its kept warning.
const stagedPeer: Mine = { t: 'mine', key: 'peer-x', admission: 'px', text: 'other device', done: false, after: 0, peer: true };
const switched = switchSessionTail([...unsavedTail, ...afterWarn, stagedPeer]);
assert.ok(!switched.some((x) => x.t === 'live' || x.t === 'notice' || x.t === 'sent' || (x.t === 'mine' && x.peer)));

// --- message.start user fields: peer prompt live, deduped by submission id, deferred/batch stays hydrateable ---
const startPayload = {
  turn_id: 't-peer', user_submission_id: 'mob-1', user_text: 'Why is this failing?',
  user_attachment_refs: ['@image:`/tmp/hermes/err 1.png`', '@file:/tmp/hermes/trace.log'],
};
let peerTail = frameTail([], 'adm-peer', 'message.start', startPayload, 100, 10);
assert.equal(peerTail.length, 2);
const peerPrompt = peerTail[0] as Mine;
const peerLive = peerTail[1] as Extract<Tail, { t: 'live' }>;
assert.equal(peerPrompt.t, 'mine');
assert.equal(peerPrompt.key, 'mob-1');
assert.equal(peerPrompt.admission, 'adm-peer');
assert.equal(peerPrompt.text, 'Why is this failing?');
assert.equal(peerPrompt.peer, true);
assert.equal(peerPrompt.done, false);
assert.equal(peerPrompt.after, 10);
assert.deepEqual(peerPrompt.attachments?.map((a) => [a.kind, a.name]), [['image', 'err 1.png'], ['file', 'trace.log']]);
assert.equal(peerLive.t, 'live');
assert.equal(peerLive.started, true);
assert.equal(liveItem(peerLive)?.live, true);
// duplicate delivery of the same start (same turn / submission) adds nothing
const duplicateStart = frameTail(peerTail, 'adm-peer', 'message.start', startPayload, 101, 10);
assert.equal(duplicateStart.filter((x) => x.t === 'mine').length, 1);
assert.equal(duplicateStart.filter((x) => x.t === 'live').length, 1);
// a ref already present in user_text is not duplicated
const inlineRef = frameTail([], 'adm-inline', 'message.start', {
  turn_id: 't-inline', user_submission_id: 'sub-inline', user_text: '見て\n@image:/tmp/a.png',
  user_attachment_refs: ['@image:/tmp/a.png'],
}, 102, 5);
const inlinePrompt = inlineRef.find((x) => x.t === 'mine') as Mine;
assert.equal(inlinePrompt.text, '見て');
assert.equal(inlinePrompt.attachments?.length, 1);
// own optimistic/uncertain bubble with the same user_submission_id is not duplicated and keeps its receipt state
const own: Mine = { t: 'mine', key: 'mob-1', text: 'Why is this failing?', done: false, after: 10, held: true, problem: 'uncertain' };
const ownTail = frameTail([own], 'adm-peer', 'message.start', startPayload, 103, 10);
assert.equal(ownTail.filter((x) => x.t === 'mine').length, 1);
assert.deepEqual(ownTail.find((x) => x.t === 'mine'), own, 'prompt.receipt ownership/uncertain state is untouched');
assert.ok(ownTail.some((x) => x.t === 'live' && x.id === 'adm-peer'));
// pending started confirms the same peer bubble without duplicating it; a queued snapshot never hides it
const pendingStarted = pendingTail(peerTail, [{ input_id: 'mob-1', admission_id: 'adm-peer', status: 'started', execution_generation: 4 }], []);
assert.equal(pendingStarted.filter((x) => x.t === 'mine').length, 1);
const pendingQueued = pendingTail(peerTail, [{ input_id: 'mob-1', admission_id: 'adm-peer', status: 'queued', execution_generation: null }], []);
const queuedPrompt = pendingQueued.find((x) => x.t === 'mine') as Mine;
assert.ok(!queuedPrompt.reserved, 'a peer prompt already shown by message.start stays visible');
// A pending row for the same admission but another key does not create a second bubble.
const pendingSameAdmission = pendingTail(peerTail, [{ input_id: 'srv-other', admission_id: 'adm-peer', status: 'started', execution_generation: 4 }], []);
assert.equal(pendingSameAdmission.filter((x) => x.t === 'mine').length, 1);
// Completion settles the peer prompt onto its stored row once history has it.
const peerDone = completeTail(peerTail, 'adm-peer', { text: 'It expired.' });
const storedPeerUser: TranscriptMessage = {
  row_id: 21, role: 'user', text: 'Why is this failing?\n\n@image:`/tmp/hermes/err 1.png`\n@file:/tmp/hermes/trace.log`',
  display_metadata: { submission_id: 'mob-1' },
};
const storedPeerPage: TranscriptMessage[] = [storedPeerUser, { row_id: 22, role: 'assistant', text: 'It expired.' }];
const settledPeer = settleTail(peerDone, storedPeerPage, new Set(peerDone.map(tailKey)), true);
assert.ok(!settledPeer.some((x) => x.t === 'live'));
assert.ok(settledPeer.some((x) => x.t === 'sent' && x.key === '21' && x.submission === 'mob-1'));
assert.equal(buildChatItems(storedPeerPage, new Date(22_000)).filter((x) => x.kind === 'user').length, 1);

// deferred/batch: show the public text live, keep the flags, and hydrate the joined stored row at settle.
const batchPayload = {
  turn_id: 't-batch', user_submission_id: 'desk-batch', user_text: 'first send\n\nsecond send',
  user_prompt_deferred: true, user_prompt_batch: true,
};
const peerBatchTail = frameTail([], 'adm-batch', 'message.start', batchPayload, 104, 10);
const batchPrompt = peerBatchTail.find((x) => x.t === 'mine') as Mine;
const batchLive = peerBatchTail.find((x) => x.t === 'live') as Extract<Tail, { t: 'live' }>;
assert.equal(batchPrompt.text, 'first send\n\nsecond send');
assert.equal(batchPrompt.promptDeferred, true);
assert.equal(batchPrompt.promptBatch, true);
assert.equal(batchLive.promptDeferred, true);
assert.equal(batchLive.promptBatch, true);
// An optimistic first member becomes the joined prompt rather than hiding the other sends.
const ownBatch: Mine = { t: 'mine', key: 'desk-batch', text: 'first send', done: false, after: 10 };
const ownBatchTail = frameTail([ownBatch], 'adm-batch', 'message.start', batchPayload, 105, 10);
assert.equal(ownBatchTail.filter((x) => x.t === 'mine').length, 1);
assert.equal((ownBatchTail.find((x) => x.t === 'mine') as Mine).text, batchPayload.user_text);
const ownBatchDone = completeTail(ownBatchTail, 'adm-batch', { text: 'Answered both.' });
const storedBatchUser: TranscriptMessage = {
  row_id: 31, role: 'user', text: '> quoted line\n\nfirst send\n\nsecond send',
  display_metadata: { submission_id: 'desk-batch' },
};
const storedBatchPage: TranscriptMessage[] = [storedBatchUser, { row_id: 32, role: 'assistant', text: 'Answered both.' }];
const settledBatch = settleTail(ownBatchDone, storedBatchPage, new Set(ownBatchDone.map(tailKey)), true);
assert.ok(!settledBatch.some((x) => x.t === 'mine' || x.t === 'live'));
assert.ok(settledBatch.some((x) => x.t === 'sent' && x.key === '31' && x.submission === 'desk-batch'));
const hydrated = buildChatItems(storedBatchPage, new Date(32_000));
assert.equal(hydrated.find((x) => x.kind === 'user')?.text, '> quoted line\n\nfirst send\n\nsecond send');
// A peer batch's joined live text is replaced by the stored joined row (with its quote header) at settle.
const peerBatchDone = completeTail(peerBatchTail, 'adm-batch', { text: 'Answered both.' });
const settledPeerBatch = settleTail(peerBatchDone, storedBatchPage, new Set(peerBatchDone.map(tailKey)), true);
assert.ok(!settledPeerBatch.some((x) => x.t === 'mine' || x.t === 'live'));
assert.ok(settledPeerBatch.some((x) => x.t === 'sent' && x.key === '31' && x.submission === 'desk-batch'));
// oversized/deferred prompt without public text adds no bubble but still marks the turn for settle hydration
const deferredOnly = frameTail([], 'adm-big', 'message.start', {
  turn_id: 't-big', user_submission_id: 'sub-big', user_prompt_deferred: true,
}, 106, 10);
assert.ok(!deferredOnly.some((x) => x.t === 'mine'));
const bigLive = deferredOnly.find((x) => x.t === 'live') as Extract<Tail, { t: 'live' }>;
assert.equal(bigLive.promptDeferred, true);
// hidden/automation starts never create a user prompt
const hiddenStart = frameTail([], 'adm-auto', 'message.start', {
  display_kind: 'process_complete', display_text: 'done', user_text: 'internal', user_submission_id: 'sub-auto',
}, 107, 10);
assert.ok(!hiddenStart.some((x) => x.t === 'mine'));

// --- unsaved completion after a reconnect restored only part of the answer ---
let partialLive = newLive('u-part', 50);
partialLive = liveFrame(partialLive, 'message.start', { turn_id: 't-part' });
partialLive = liveFrame(partialLive, 'message.interim', {
  turn_id: 't-part', segment: 0, already_streamed: false, text: '調べます',
});
partialLive = liveFrame(partialLive, 'message.delta', {
  turn_id: 't-part', segment: 1, offset: 0, text: '途中まで',
});
partialLive = liveFrame(partialLive, 'message.complete', {
  text: '完全な回答です。', unsaved: 'disk', warning: '保存できませんでした。',
  persisted_turn: { final_assistant_row_id: 55, row_ids: [54, 55], complete: true },
});
assert.equal(partialLive.text, '調べます\n\n完全な回答です。', 'the unsaved body replaces the partial answer');
assert.equal(partialLive.warning, '保存できませんでした。');
assert.equal(partialLive.unsaved, 'disk');
assert.equal(partialLive.finalRowId, 55);
const partialItem = liveItem(partialLive);
assert.ok(partialItem);
assert.equal(partialItem.text, '調べます\n\n完全な回答です。');
assert.deepEqual(partialItem.progress, { count: 1, answerStart: '調べます\n\n'.length });
assert.equal(turnText(partialItem).answer, '完全な回答です。');
assert.equal(turnText(partialItem).progress?.text, '調べます');
// The completion may already carry the full reply including the interim: keep it once.
let fullReply = newLive('u-full', 51);
fullReply = liveFrame(fullReply, 'message.start', { turn_id: 't-full' });
fullReply = liveFrame(fullReply, 'message.interim', {
  turn_id: 't-full', segment: 0, already_streamed: false, text: '調べます',
});
fullReply = liveFrame(fullReply, 'message.delta', {
  turn_id: 't-full', segment: 1, offset: 0, text: '途中',
});
fullReply = liveFrame(fullReply, 'message.complete', {
  text: '調べます\n\n完全な回答です。', unsaved: 'disk', warning: '保存できませんでした。',
});
assert.equal(fullReply.text, '調べます\n\n完全な回答です。', 'interim and answer are not duplicated');
// Without a sealed interim the complete body replaces whatever fragment arrived.
let fragmentOnly = newLive('u-frag', 52);
fragmentOnly = liveFrame(fragmentOnly, 'message.start', { turn_id: 't-frag' });
fragmentOnly = liveFrame(fragmentOnly, 'message.delta', {
  turn_id: 't-frag', segment: 0, offset: 0, text: '途中',
});
fragmentOnly = liveFrame(fragmentOnly, 'message.complete', { text: '完全な回答です。', unsaved: 'disk' });
assert.equal(fragmentOnly.text, '完全な回答です。');
// A saved completion keeps the streamed display; history replaces it.
let savedPartial = newLive('u-saved', 53);
savedPartial = liveFrame(savedPartial, 'message.start', { turn_id: 't-saved' });
savedPartial = liveFrame(savedPartial, 'message.delta', {
  turn_id: 't-saved', segment: 0, offset: 0, text: '途中まで',
});
savedPartial = liveFrame(savedPartial, 'message.complete', { text: '完全な回答です。' });
assert.equal(savedPartial.text, '途中まで', 'saved completion display is unchanged');

// --- compiled queue batch: one generation, separate admissions, joined stored row ---
const batchStart = {
  turn_id: 't-q-batch', user_submission_id: 'batch-A', user_text: 'A\n\nB',
  user_prompt_deferred: true, user_prompt_batch: true,
};
const batchPending = [
  { input_id: 'batch-A', admission_id: 'adm-batch-A', status: 'started', execution_generation: 7, text: 'A' },
  { input_id: 'batch-B', admission_id: 'adm-batch-B', status: 'started', execution_generation: 7, text: 'B' },
] as const;
const batchStoredPage: TranscriptMessage[] = [
  { row_id: 61, role: 'user', text: 'A\n\nB', display_metadata: { submission_id: 'batch-A', submission_ids: ['batch-A', 'batch-B'] } },
  { row_id: 62, role: 'assistant', text: 'Answered both.' },
];
// start first, then pending
let batchTail: Tail[] = frameTail([], 'adm-batch-A', 'message.start', batchStart, 200, 10, 7);
batchTail = pendingTail(batchTail, batchPending as never, []);
assert.equal(batchTail.filter((x) => x.t === 'mine').length, 1, 'the follower pending row adds no duplicate');
const batchHead = batchTail.find((x) => x.t === 'mine') as Mine;
assert.equal(batchHead.key, 'batch-A');
assert.equal(batchHead.text, 'A\n\nB');
assert.equal(batchHead.gen, 7);
let batchDone = completeTail(batchTail, 'adm-batch-A', { text: 'Answered both.' });
assert.equal(batchDone.filter((x) => x.t === 'mine' && x.admission !== 'adm-batch-A' && !x.done).length, 0,
  'only the head admission delivers completion');
let batchSettled = settleTail(batchDone, batchStoredPage, new Set(batchDone.map(tailKey)), true);
assert.ok(!batchSettled.some((x) => x.t === 'mine' || x.t === 'live'));
assert.ok(batchSettled.some((x) => x.t === 'sent' && x.key === '61' && x.submission === 'batch-A'));
assert.deepEqual(settleTail(batchSettled, batchStoredPage, new Set(), true), batchSettled, 'a refetched page leaves no stale member');
// pending first, then start
let pendingFirst: Tail[] = pendingTail([], batchPending as never, []);
assert.equal(pendingFirst.filter((x) => x.t === 'mine').length, 1, 'pending-first batch paints only its head');
assert.equal((pendingFirst.find((x) => x.t === 'mine') as Mine).key, 'batch-A');
assert.equal((pendingFirst.find((x) => x.t === 'mine') as Mine).text, 'A\n\nB');
pendingFirst = frameTail(pendingFirst, 'adm-batch-A', 'message.start', batchStart, 201, 10, 7);
assert.equal(pendingFirst.filter((x) => x.t === 'mine').length, 1);
assert.equal(pendingFirst.filter((x) => x.t === 'live').length, 1);
assert.equal((pendingFirst.find((x) => x.t === 'mine') as Mine).text, batchStart.user_text);
// Reconnect with only individual pending rows: retain every text and attachment even without a stored reply.
const attached = pendingTail([], [batchPending[0], { ...batchPending[1], text: 'B\n@file:/tmp/b.txt' }] as never, []);
const noHistory = settleTail(completeTail(attached, 'adm-batch-A', { unsaved: 'disk', text: 'reply' }), [], new Set(), true);
const combined = noHistory.find((x): x is Mine => x.t === 'mine');
assert.equal(combined?.text, 'A\n\nB');
assert.equal(combined?.attachments?.[0].name, 'b.txt');
const localHead: Mine = { t: 'mine', key: 'batch-A', text: 'A', done: false, after: 10, reserved: true };
for (const pendingFirst of [true, false]) {
  let state: Tail[] = [localHead];
  if (pendingFirst) state = pendingTail(state, batchPending as never, []);
  state = frameTail(state, 'adm-batch-A', 'message.start', { ...batchStart, user_text: 'A\n\nB (public)' }, 201, 10, 7);
  if (!pendingFirst) state = pendingTail(state, batchPending as never, []);
  assert.deepEqual(state.flatMap(x => x.t === 'mine' && !x.reserved ? [x.text] : []), ['A\n\nB (public)']);
}
// A late pending snapshot after the stored row exists adds no member bubble.
assert.ok(!pendingTail([], batchPending as never, batchStoredPage).some((x) => x.t === 'mine'));
// local subset: this device holds a member bubble; the joined head absorbs it once pending names it.
const localMember: Mine = {
  t: 'mine', key: 'batch-B', text: 'B', done: false, after: 10,
};
let localBatch: Tail[] = frameTail([localMember], 'adm-batch-A', 'message.start', batchStart, 202, 10, 7);
localBatch = pendingTail(localBatch, batchPending as never, []);
assert.deepEqual(localBatch.filter((x) => x.t === 'mine').map((x) => x.key), ['batch-A']);
// An ambiguous local send with the same text but another submission id is never swallowed by text.
const ambiguous: Mine = { t: 'mine', key: 'local-other', text: 'B', done: false, after: 10, problem: 'uncertain' };
let ambiguousTail: Tail[] = frameTail([ambiguous], 'adm-batch-A', 'message.start', batchStart, 203, 10, 7);
ambiguousTail = pendingTail(ambiguousTail, batchPending as never, []);
assert.ok(ambiguousTail.some((x) => x.t === 'mine' && x.key === 'local-other' && x.problem === 'uncertain'));
// The ambiguous bubble is only confirmed by its exact submission id in the stored batch row.
const oldRow: TranscriptMessage = { row_id: 60, role: 'user', text: 'B', display_metadata: { submission_id: 'batch-A' } };
assert.ok(settleTail([ambiguous], [oldRow], new Set(), false).some((x) => x.t === 'mine' && x.key === 'local-other'));
assert.ok(settleTail([ambiguous], batchStoredPage, new Set(), true)
  .some((x) => x.t === 'mine' && x.key === 'local-other' && x.problem === 'uncertain'),
  'a stored row for another submission id never settles the ambiguous bubble');
const exactMember: Mine = { ...ambiguous, key: 'batch-B' };
assert.ok(settleTail([exactMember], batchStoredPage, new Set(), true)
  .some((x) => x.t === 'sent' && x.key === '61' && x.submission === 'batch-B'),
  'membership in submission_ids confirms the exact send');
// A partial snapshot with the local member's key in pending confirms it instead of leaving it uncertain.
const ambiguousMember: Mine = { ...ambiguous, key: 'batch-B' };
assert.deepEqual(pendingTail([ambiguousMember], batchPending as never, []).filter((x) => x.t === 'mine').map((x) => x.key), ['batch-A']);
// Pending rows of another generation stay their own inputs and are not dropped by a batch completion.
const otherGen = { input_id: 'batch-C', admission_id: 'adm-batch-C', status: 'started', execution_generation: 8, text: 'C' };
let mixedTail: Tail[] = pendingTail([], [...batchPending, otherGen] as never, []);
assert.deepEqual(mixedTail.filter((x) => x.t === 'mine').map((x) => x.key), ['batch-A', 'batch-C']);
mixedTail = completeTail(mixedTail, 'adm-batch-A', { text: 'Answered.' });
assert.ok(mixedTail.some((x) => x.t === 'mine' && x.key === 'batch-C'), 'a different generation is preserved');
// A newer start keeps its same-generation batch members in resumeState, while an older started generation is stale.
const resumeSnap = {
  replay_epoch: 'r-batch', last_sequence: 30, running: true, execution_generation: 7, revision: 1,
  pending: [
    { input_id: 'batch-A', admission_id: 'adm-batch-A', status: 'started', execution_generation: 7, text: 'A',
      ref: { session_id: 's', profile_id: 'bot' }, sequence: 1, authority_epoch: 1, outcome: null },
    { input_id: 'batch-B', admission_id: 'adm-batch-B', status: 'started', execution_generation: 7, text: 'B',
      ref: { session_id: 's', profile_id: 'bot' }, sequence: 2, authority_epoch: 1, outcome: null },
    { input_id: 'old-D', admission_id: 'adm-old-D', status: 'started', execution_generation: 6, text: 'D',
      ref: { session_id: 's', profile_id: 'bot' }, sequence: 0, authority_epoch: 1, outcome: null },
  ],
};
const batchMark = {
  epoch: 'r-batch', seq: 31,
  start: { seq: 31, value: 'adm-batch-A' }, run: { seq: 31, value: true }, generation: { seq: 31, value: 7 },
};
const batchResume = resumeState(resumeSnap as never, batchMark as never);
assert.deepEqual(batchResume.list.map((p) => p.input_id), ['batch-A', 'batch-B']);
assert.equal(batchResume.started, 'adm-batch-A');
const resumedBatch = pendingTail(resumeTail(batchTail, new Set(batchTail.map(tailKey)), batchResume.idle,
  batchResume.started, batchResume.list, new Map()), batchResume.list, []);
assert.equal(resumedBatch.filter((x) => x.t === 'mine').length, 1);
// thread.ts (normal Chat) dedupes batch members against both pending and the stored submission_ids.
assert.deepEqual(storedSubmissions(batchStoredPage[0]), ['batch-A', 'batch-B']);
assert.deepEqual(storedSubmissions({ ...batchStoredPage[0], display_metadata: JSON.stringify(batchStoredPage[0].display_metadata) }),
  ['batch-A', 'batch-B']);
let chatState = threadReducer(initialThread, { type: 'snapshot', snapshot: { session_id: 's-chat' } });
chatState = threadReducer(chatState, {
  type: 'event',
  event: { type: 'session.info', session_id: 's-chat', seq: 1, execution_generation: 7,
    payload: { running: true, pending: batchPending } } as never,
});
assert.deepEqual(chatState.items.filter((i) => i.type === 'user').map((i) => i.type === 'user' && i.text), ['A\n\nB']);
chatState = threadReducer(initialThread, { type: 'snapshot', snapshot: { session_id: 's-chat' } });
chatState = threadReducer(chatState, { type: 'submitLocal', id: 'batch-B', text: 'B', submissionId: 'batch-B' });
chatState = threadReducer(chatState, { type: 'submitUnknown', id: 'batch-B' });
chatState = threadReducer(chatState, { type: 'snapshot', snapshot: { session_id: 's-chat', messages: batchStoredPage } });
assert.deepEqual(chatState.items.filter((i) => i.type === 'user').map((i) => i.type === 'user' && i.id), ['row:61']);

// --- queue_held: snapshot / event ordering and prompt.resume_queue through chat/logic/api ---
const snap = {
  replay_epoch: 'r1', last_sequence: 20, running: false, execution_generation: 4, revision: 2, pending: [], queue_held: true,
};
assert.equal(resumeState(snap).queueHeld, true);
assert.equal(resumeState({ ...snap, queue_held: undefined }).queueHeld, false, 'an older owner without the field is not paused');
const release = markFrame(undefined, {
  session_id: 's1', seq: 21, replay_epoch: 'r1', type: 'session.info', payload: { queue_held: false, running: false } as never,
});
assert.equal(resumeState(snap, release).queueHeld, false, 'a newer event lifts the snapshot hold');
const reheld = markFrame(release, {
  session_id: 's1', seq: 22, replay_epoch: 'r1', type: 'session.info', payload: { queue_held: true } as never,
});
assert.equal(resumeState({ ...snap, queue_held: false }, reheld).queueHeld, true, 'a newer hold beats an older snapshot');
assert.equal(resumeState({ ...snap, replay_epoch: 'r2', queue_held: false }, reheld).queueHeld, false, 'marks from another replay epoch do not leak');
assert.equal(resumeState(snap, markFrame(reheld, {
  session_id: 's1', seq: 19, replay_epoch: 'r1', type: 'session.info', payload: { queue_held: false } as never,
})).queueHeld, true, 'a stale sequence cannot clear the newer hold');
assert.equal(markFrame(undefined, {
  session_id: 's1', type: 'session.info', payload: { queue_held: false } as never,
}), undefined, 'unsequenced info does not enter the resume fence');
const holdFrame = { seq: 25, replay_epoch: 'r1' };
const beforeHold = markFrame(undefined, { session_id: 's1', seq: 24, replay_epoch: 'r1', type: 'session.info', payload: { queue_held: true } as never });
const afterHold = markFrame(beforeHold, { session_id: 's1', ...holdFrame, type: 'session.info', payload: { queue_held: false } as never });
assert.equal(advancesQueueHold(holdFrame, beforeHold, afterHold, { epoch: 'r1', seq: 20 }), true);
assert.equal(advancesQueueHold(holdFrame, beforeHold, afterHold, { epoch: 'r1', seq: 25 }), false, 'not newer than the snapshot');
assert.equal(advancesQueueHold(holdFrame, beforeHold, afterHold, { epoch: 'r2', seq: 99 }), true, 'a new replay epoch counts from zero');
assert.equal(advancesQueueHold({ seq: 24, replay_epoch: 'r1' }, beforeHold, beforeHold, null), false, 'replayed seq behind the mark is stale');
assert.equal(advancesQueueHold({ seq: undefined, replay_epoch: 'r1' }, beforeHold, beforeHold, { epoch: 'r1', seq: 99 }), true, 'unsequenced info still applies');

const writes: { m: string; p: Record<string, unknown> }[] = [];
const transport = {
  async writeRpc(m: string, p: Record<string, unknown>) { writes.push({ m, p }); return { execution_state: 'running' }; },
  async readRpc() { throw Error('unused'); },
  getSnapshot() { return {}; },
  async requestJson() { throw Error('unused'); },
  async requestHttp() { throw Error('unused'); },
} as unknown as ChatTransport;
await resumeQueue(transport, 's1', 'bot-a');
assert.deepEqual(writes.shift(), { m: 'prompt.resume_queue', p: { session_id: 's1', profile: 'bot-a' } });
await resumeQueue(transport, 's2');
assert.deepEqual(writes.shift(), { m: 'prompt.resume_queue', p: { session_id: 's2', profile: chatProfile() } });

// --- UI wiring invariants (real screens, no React Native runtime) ---
const screen = readFileSync(new URL('../src/features/bots/BotChatScreen.tsx', import.meta.url), 'utf8');
assert.match(screen, /import \{[^}]*\bresumeQueue\b[^}]*\} from '\.\.\/chat\/logic\/api'/);
assert.match(screen, /await resumeQueue\(client, id, profile\)/);
assert.match(screen, /typeof p\.queue_held === 'boolean'/);
assert.match(screen, /advancesQueueHold\(e, beforeMark, mark,/);
assert.match(screen, /setQueueHeld\(heldQueue\)/);
assert.match(screen, /予約したメッセージは保留中です/);
assert.match(screen, /accessibilityLabel=\{resumingQueue \? '予約を再開しています' : '予約を再開'\}/);
assert.match(screen, /disabled=\{!canResumeQueue\}/);
assert.match(screen, /const canResumeQueue = writable && online && phase === 'ready' && !!runtimeSessionId && !resumingQueue/);
assert.match(screen, /switchSessionTail\(t\)/);
assert.match(screen, /pendingBatch\(list\)/);
assert.match(screen, /frameTail\(t, id, type, p, ts, after,/);
assert.match(screen, /session\.interrupt', \{ session_id: id, profile, execution_generation: o\.gen \}/);
assert.doesNotMatch(/session\.interrupt', \{([^}]*)\}/.exec(screen)?.[1] ?? '', /hold_queue/, 'Stop keeps its existing interrupt request');
const messages = readFileSync(new URL('../src/features/chat/thread/ConversationMessages.tsx', import.meta.url), 'utf8');
assert.match(messages, /botWarningText\(item\)/);
assert.match(messages, /accessibilityRole="alert"/);
assert.match(messages, /\{warning\}/);
const notice = readFileSync(new URL('../src/features/bots/chat-parts.tsx', import.meta.url), 'utf8');
assert.match(notice, /warn\?: boolean/);
assert.match(notice, /warn \? 'circle-alert' : 'info'/);

console.log('bot chat contract (#282): unsaved completion, batch prompts, peer prompts, deferred hydration and queue hold passed');
