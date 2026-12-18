// bun poc/test-demo-agents.ts — the offline demo's Agents flow: main/side/archived chats, mutations,
// branch, compress, models/reasoning, side-chat creation, per-profile search, routines, inbox and unread marks.
import assert from 'node:assert/strict';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import * as chat from '../src/features/chat/logic/api';
import { canonicalIds } from '../src/hermes/bots/roster';
import { classifyRow, buildChatItems } from '../src/hermes/bots/canonical-chat';
import { liveFrame, newLive } from '../src/features/bots/live-turn';
import { sideChatRows } from '../src/features/bots/conversation';
import { branchItems } from '../src/features/bots/branch-logic';
import { branchTarget } from '../src/features/chat/logic/branch';
import { compactNote } from '../src/features/chat/logic/context';
import {
  baselineSeen, baselineSessionSeen, EMPTY_LOCAL, markSeen, sessionUnread, unreadCount,
} from '../src/hermes/bots/local-state';
import { sideRowUnread } from '../src/features/bots/sidebar-logic';
import { searchAgents } from '../src/features/bots/search-logic';
import { searchAgentChats } from '../src/features/bots/search-messages';
import {
  fetchDeliveryTargets, fetchRoutine, fetchRoutines, fetchRunOutput, fetchRuns, setRoutineEnabled, triggerRoutine,
} from '../src/hermes/routines/routines-api';
import { normalizeRuns } from '../src/hermes/routines/routine-format';
import { answerApproval, fetchApprovals, fetchInbox, setInboxRead } from '../src/features/notifications/inbox-api';
import { unreadCount as inboxUnreadCount } from '../src/features/notifications/inbox-model';

const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
await client.startDemo(new DemoBackend());

const profileRows = await client.refreshProfiles();
const profiles = profileRows.map((p) => p.name);
assert.deepEqual(profiles, ['default', 'research-bot', 'daily-helper']);
const byName = (name: string) => {
  const row = profileRows.find((p) => p.name === name);
  assert(row, `missing profile ${name}`);
  return row;
};

// #168: the default Agent's canonical history has reasoning and one succeeded and one failed tool call.
{
  const mainId = canonicalIds(byName('default'))[0];
  const mainRows = (await chat.readChatSnapshot(client, mainId, 'default')).messages ?? [];
  assert(mainRows.some((r) => r.role === 'assistant' && Array.isArray(r.tool_calls) && typeof r.reasoning === 'string'));
  const onItems = buildChatItems(mainRows, new Date(), { showToolCalls: true, showThinking: true });
  const onBot = onItems.filter((i) => i.kind === 'bot').at(-1);
  assert(onBot?.kind === 'bot');
  assert.equal(onBot.thinking, '月面図書館の案内板と蔵書目録を確認して、金曜の催しをまとめます。');
  assert.equal(onBot.tools?.length, 2);
  const okTool = onBot.tools.find((t) => t.key === 'demo-guide-read');
  const failTool = onBot.tools.find((t) => t.key === 'demo-guide-missing');
  assert(okTool && okTool.done && !okTool.failed && okTool.output?.includes('読み聞かせ会'));
  assert(failTool && failTool.done && failTool.failed && failTool.exitCode === 2);
  const offBot = buildChatItems(mainRows, new Date()).filter((i) => i.kind === 'bot').at(-1);
  assert(offBot?.kind === 'bot');
  assert(!('tools' in offBot) && !('thinking' in offBot));
  assert.equal(onBot.key, offBot.key, 'the answer row anchors the turn with either toggle');
}

// --- every Agent has a hidden main chat, ≥2 active side chats and ≥1 archived side chat; cron runs are not listed.
for (const name of profiles) {
  const row = byName(name);
  const canonical = canonicalIds(row);
  assert.equal(canonical.length, 1);
  assert.equal(canonical[0], `bot-${name}`);
  const active = (await chat.listSessions(client, {}, name)).rows;
  const sides = sideChatRows(active, canonical);
  assert(sides.length >= 2, `${name} needs ≥2 active side chats`);
  assert(active.every((r) => !canonical.includes(r.id)));
  assert(active.every((r) => r.source !== 'cron'));
  const archived = (await chat.listSessions(client, { archived: true }, name)).rows;
  const archivedSides = sideChatRows(archived, canonical);
  assert(archivedSides.length >= 1, `${name} needs an archived side chat`);
  assert(archived.every((r) => r.archived === true));
  assert(archived.every((r) => r.source !== 'cron'));
}
const defaultActive = (await chat.listSessions(client, {}, 'default')).rows;
assert(defaultActive.some((r) => r.id === 'demo-books'));
assert(defaultActive.some((r) => r.id === 'demo-approval' && r.running));
assert(!defaultActive.some((r) => r.id === 'bot-default'));
assert(!defaultActive.some((r) => r.id === 'demo-run'));

// --- search hits titles and bodies across main, side and archived rows in the requested profile; cron rows are marked.
const searchMainBody = await chat.searchSessions(client, '月面図書館', 'default');
assert(searchMainBody.some((r) => r.id === 'bot-default')); // hidden main chat body
assert(searchMainBody.some((r) => r.id === 'demo-books')); // side title + body
assert(!searchMainBody.some((r) => r.id === 'demo-run'));
const searchMainTitle = await chat.searchSessions(client, '観測日誌', 'research-bot');
assert.equal(searchMainTitle[0].id, 'bot-research-bot');
const searchMainResearch = await chat.searchSessions(client, 'わたあめ星', 'research-bot');
assert(searchMainResearch.some((r) => r.id === 'bot-research-bot'));
const searchSide = await chat.searchSessions(client, 'ほうき星', 'research-bot');
const sideHit = searchSide.find((r) => r.id === 'demo-research-comet');
assert(sideHit);
assert.equal(sideHit.source, 'gui');
const cronHit = searchSide.find((r) => r.id === 'demo-research-run');
assert(cronHit);
assert.equal(cronHit.source, 'cron');
assert(!(await chat.searchSessions(client, 'ほうき星', 'research-bot', 'cron')).some((r) => r.id === 'demo-research-run'));
const searchArchived = await chat.searchSessions(client, '流星群', 'research-bot');
const archivedHit = searchArchived.find((r) => r.id === 'demo-research-archive');
assert(archivedHit);
assert.equal(archivedHit.archived, true);
const searchArchivedDefault = await chat.searchSessions(client, '月のうさぎ', 'default');
assert(searchArchivedDefault.some((r) => r.id === 'demo-archive-shelf' && r.archived === true));
assert.deepEqual(await chat.searchSessions(client, '流星群', 'default'), []);
assert.deepEqual(await chat.searchSessions(client, '月のうさぎ', 'research-bot'), []);
assert.deepEqual(await chat.searchSessions(client, '   ', 'default'), []);

// The app's fan-out classifies canonical rows as main, other rows as side chats, archives, and drops cron rows.
const agents = searchAgents(profileRows);
const fanout = await searchAgentChats(client, agents, '月面図書館');
assert.equal(fanout.failed, false);
const mainHit = fanout.hits.find((h) => h.agent.row.name === 'default' && h.kind === 'main');
assert(mainHit);
assert.equal(mainHit.sessionId, undefined);
assert.equal(mainHit.row.id, 'bot-default');
const fanSide = fanout.hits.find((h) => h.row.id === 'demo-books');
assert(fanSide);
assert.equal(fanSide.kind, 'side');
assert.equal(fanSide.sessionId, 'demo-books');
const fanArchived = await searchAgentChats(client, agents, '流星群');
assert.equal(fanArchived.failed, false);
assert(fanArchived.hits.some((h) => h.row.id === 'demo-research-archive' && h.kind === 'side' && h.archived));
const fanCron = await searchAgentChats(client, agents, '朝の基地だより');
assert.equal(fanCron.failed, false);
assert.deepEqual(fanCron.hits, []);

// --- branch: copies the prefix up to the chosen boundary into a new writable side chat with the requested title.
const cometSrc = 'demo-research-comet';
const cometSnap = await chat.readChatSnapshot(client, cometSrc, 'research-bot');
assert.equal(cometSnap.messages.length, 4);
const target = branchTarget(branchItems(buildChatItems(cometSnap.messages, new Date())), 'row:1', cometSnap).target;
assert(target);
assert.equal(target.branchThrough, cometSnap.messages[1].row_id);
const boundary = target.branchThrough;
const childId = await chat.branchSession(client, cometSrc, boundary, { revision: cometSnap.revision, generation: cometSnap.execution_generation }, 'research-bot', 'ほうき星の分岐');
assert.notEqual(childId, cometSrc);
const child = await chat.readChatSnapshot(client, childId, 'research-bot');
assert.equal(child.info?.title, 'ほうき星の分岐');
assert.deepEqual(child.messages.map((m) => [m.role, m.text]), cometSnap.messages.slice(0, 2).map((m) => [m.role, m.text]));
assert.equal(child.hidden ?? false, false);
assert.equal((await chat.readChatSnapshot(client, cometSrc, 'research-bot')).messages.length, 4);
const cometRows = (await chat.listSessions(client, {}, 'research-bot')).rows;
assert(cometRows.some((r) => r.id === childId && r.title === 'ほうき星の分岐' && r.archived === false));
const untitledChild = await chat.branchSession(client, cometSrc, boundary, undefined, 'research-bot');
const untitled = await chat.readChatSnapshot(client, untitledChild, 'research-bot');
assert(String(untitled.info?.title).includes('の分岐'));
assert.equal(untitled.messages.length, 2);
await assert.rejects(chat.branchSession(client, cometSrc, 9999, undefined, 'research-bot'), /invalid_params/);

// --- compress: preview is read-only; compress folds older messages into a skipped compaction row and keeps the tail.
const compressId = 'demo-books';
const beforeCompress = await chat.readChatSnapshot(client, compressId, 'default');
const preview = await chat.compressSession(client, compressId, '--preview', { revision: beforeCompress.revision, generation: beforeCompress.execution_generation }, 'default');
assert.equal(preview.status, 'preview');
assert((preview.lines as string[]).length > 0);
assert.equal((await chat.readChatSnapshot(client, compressId, 'default')).messages.length, 4);
const compressed = await chat.compressSession(client, compressId, '', { revision: beforeCompress.revision, generation: beforeCompress.execution_generation }, 'default');
assert.equal(compressed.status, 'compressed');
assert.equal(compactNote(compressed).ok, true);
assert.match(compactNote(compressed).text, /圧縮/);
const rowsAfter = (await chat.loadTranscript(client, compressId, undefined, 'default')).rows;
assert.equal(rowsAfter.length, 3);
assert.equal(classifyRow(rowsAfter[0]), 'skip');
const visibleAfter = buildChatItems(rowsAfter, new Date()).filter((i) => i.kind === 'user' || i.kind === 'bot');
assert.equal(visibleAfter.length, 2);
assert.equal(visibleAfter[0].text, '夜の読み聞かせ会はありますか？');
const noop = await chat.compressSession(client, compressId, '', undefined, 'default');
assert.equal(noop.status, 'noop');
// A turn after compaction continues the row ids without colliding with the kept tail.
await chat.submitPrompt(client, compressId, '圧縮後の質問です', 'after-compress', [], 'default');
for (let i = 0; i < 100; i++) {
  const rows = (await chat.loadTranscript(client, compressId, undefined, 'default')).rows;
  if (rows.length >= 5 && rows.at(-1)?.role === 'assistant') break;
  await Bun.sleep(40);
}
const postRows = (await chat.loadTranscript(client, compressId, undefined, 'default')).rows;
assert.equal(postRows.length, 8); // compaction + 2 kept + user + reasoning/tool row + 2 tool rows + answer
assert.equal(new Set(postRows.map((r) => r.row_id)).size, postRows.length);

// --- rename / archive / restore / delete on a side chat, and hidden main chats cannot be deleted.
const picnic = 'demo-picnic';
await chat.renameSession(client, picnic, '星空ピクニックの思い出', undefined, 'default');
await chat.mutateSession(client, picnic, 'sidebar', { pinned: true }, undefined, undefined, 'default');
assert.equal((await chat.listSessions(client, {}, 'default')).rows.find((r) => r.id === picnic)?.pinned, true);
assert.equal((await chat.listSessions(client, {}, 'default')).rows.find((r) => r.id === picnic)?.title, '星空ピクニックの思い出');
await chat.setArchived(client, picnic, true, undefined, 'default');
assert.equal(await chat.sessionArchived(client, picnic, 'default'), true);
assert(!(await chat.listSessions(client, {}, 'default')).rows.some((r) => r.id === picnic));
assert((await chat.listSessions(client, { archived: true }, 'default')).rows.some((r) => r.id === picnic));
await chat.setArchived(client, picnic, false, undefined, 'default');
assert.equal(await chat.sessionArchived(client, picnic, 'default'), false);
assert((await chat.listSessions(client, {}, 'default')).rows.some((r) => r.id === picnic));
await chat.deleteSession(client, picnic, undefined, 'default');
assert(!(await chat.listSessions(client, {}, 'default')).rows.some((r) => r.id === picnic));
await assert.rejects(chat.deleteSession(client, 'bot-default', undefined, 'default'), /デモモードでは利用できません/);

// --- session model/reasoning + Agent default model/reasoning (profiles.configure and /api/config).
const modelId = 'demo-research-aurora';
const modelSnap = await chat.readChatSnapshot(client, modelId, 'research-bot');
const modelRes = await chat.mutateSession(client, modelId, 'model', { model: 'Luna Plus', provider: 'moon-demo' },
  { revision: modelSnap.revision, generation: modelSnap.execution_generation }, undefined, 'research-bot');
assert.equal(typeof modelRes.revision, 'number');
const modelSnap2 = await chat.readChatSnapshot(client, modelId, 'research-bot');
assert.equal(modelSnap2.info?.model, 'Luna Plus');
assert.equal(modelSnap2.info?.provider, 'moon-demo');
const modelOpts = await chat.modelOptions(client, modelId, 'research-bot');
assert.equal(modelOpts.model, 'Luna Plus');
assert.equal(modelOpts.provider, 'moon-demo');
assert.equal((await chat.listSessions(client, {}, 'research-bot')).rows.find((r) => r.id === modelId)?.model, 'Luna Plus');
assert.deepEqual(await chat.setBotModel(client, 'research-bot', 'Luna Plus', 'moon-demo'), { ok: true });
const researchRow = (await client.refreshProfiles()).find((p) => p.name === 'research-bot')!;
assert.equal(researchRow.model, 'Luna Plus');
assert.equal(researchRow.provider, 'moon-demo');
const profileOpts = await chat.modelOptions(client, undefined, 'research-bot');
assert.equal(profileOpts.model, 'Luna Plus');
assert.equal(profileOpts.provider, 'moon-demo');
const createdDefaultModel = await chat.createChat(client, { profile: 'research-bot' });
assert.equal(createdDefaultModel.info?.model, 'Luna Plus');
await chat.mutateSession(client, createdDefaultModel.session_id, 'delete', {}, undefined, undefined, 'research-bot').catch(() => {});

assert.equal(await chat.getProfileReasoning(client, 'research-bot'), 'medium');
await chat.setProfileReasoning(client, 'research-bot', 'high');
assert.equal(await chat.getProfileReasoning(client, 'research-bot'), 'high');
await chat.setProfileReasoning(client, 'research-bot', 'low', modelId);
assert.equal(await chat.getProfileReasoning(client, 'research-bot', modelId), 'low');
assert.equal((await chat.readChatSnapshot(client, modelId, 'research-bot')).info?.reasoning_effort, 'low');
const currentModelSnap = await chat.readChatSnapshot(client, modelId, 'research-bot');
const reasonRes = await chat.mutateSession(client, modelId, 'reasoning', { effort: 'xhigh' },
  { revision: currentModelSnap.revision, generation: currentModelSnap.execution_generation }, undefined, 'research-bot');
assert.equal(typeof reasonRes.revision, 'number');
assert.equal(await chat.getProfileReasoning(client, 'research-bot', modelId), 'xhigh');
assert.equal(await chat.getProfileReasoning(client, 'research-bot'), 'low');
assert.equal((await chat.readChatSnapshot(client, modelId, 'research-bot')).info?.reasoning_effort, 'xhigh');

// #170: session-only thinking wrapper, Fast (service_tier) and Approve (yolo) session config, model capabilities.
const sessionReasonSnap = await chat.readChatSnapshot(client, modelId, 'research-bot');
await chat.setSessionReasoning(client, modelId, 'medium',
  { revision: sessionReasonSnap.revision, generation: sessionReasonSnap.execution_generation }, 'research-bot');
assert.equal((await chat.readChatSnapshot(client, modelId, 'research-bot')).info?.reasoning_effort, 'medium');
assert.equal(await chat.getProfileReasoning(client, 'research-bot'), 'low'); // the Agent default is untouched
const baseSnap = await chat.readChatSnapshot(client, modelId, 'research-bot');
assert.equal(baseSnap.info?.service_tier, 'normal');
assert.equal(baseSnap.info?.fast, false);
assert.equal(baseSnap.info?.approval_mode, 'manual');
assert.equal(await chat.getSessionFast(client, modelId, 'research-bot'), 'normal');
await chat.setSessionServiceTier(client, modelId, true, 'research-bot');
assert.equal(await chat.getSessionFast(client, modelId, 'research-bot'), 'fast');
const fastSnap = await chat.readChatSnapshot(client, modelId, 'research-bot');
assert.equal(fastSnap.info?.service_tier, 'fast');
assert.equal(fastSnap.info?.fast, true);
await chat.setSessionServiceTier(client, modelId, false, 'research-bot');
assert.equal(await chat.getSessionFast(client, modelId, 'research-bot'), 'normal');
assert.equal((await chat.readChatSnapshot(client, modelId, 'research-bot')).info?.fast, false);
assert.equal(await chat.getSessionYolo(client, modelId, 'research-bot'), false);
await chat.setSessionYolo(client, modelId, true, 'research-bot');
assert.equal(await chat.getSessionYolo(client, modelId, 'research-bot'), true);
const yoloSnap = await chat.readChatSnapshot(client, modelId, 'research-bot');
assert.equal(yoloSnap.info?.yolo, true);
assert.equal(yoloSnap.info?.approval_mode, 'manual');
// #170: a side-session model pick carries its clamped thinking in the same mutation (gateway ModelPick.reasoning).
const mergeModel = await chat.mutateSession(client, modelId, 'model',
  { model: 'Luna Plus', provider: 'moon-demo', reasoning: 'high' },
  { revision: yoloSnap.revision, generation: yoloSnap.execution_generation }, undefined, 'research-bot');
assert.equal(typeof mergeModel.revision, 'number');
const mergedSnap = await chat.readChatSnapshot(client, modelId, 'research-bot');
assert.equal(mergedSnap.info?.reasoning_effort, 'high');
// #170: branching copies the route (model/provider/thinking) but not session-only Fast or YOLO.
await chat.setSessionServiceTier(client, modelId, true, 'research-bot');
const branchSrc = await chat.readChatSnapshot(client, modelId, 'research-bot');
const branchSrcRow = branchSrc.messages[0].row_id!;
const fastYoloChildId = await chat.branchSession(client, modelId, branchSrcRow,
  { revision: branchSrc.revision, generation: branchSrc.execution_generation }, 'research-bot');
const fastYoloChild = await chat.readChatSnapshot(client, fastYoloChildId, 'research-bot');
assert.equal(fastYoloChild.info?.service_tier, 'normal');
assert.equal(fastYoloChild.info?.fast, false);
assert.equal(fastYoloChild.info?.yolo, false);
assert.equal(await chat.getSessionFast(client, fastYoloChildId, 'research-bot'), 'normal');
assert.equal(await chat.getSessionYolo(client, fastYoloChildId, 'research-bot'), false);
const branchParent = await chat.readChatSnapshot(client, modelId, 'research-bot');
assert.equal(branchParent.info?.fast, true);
assert.equal(branchParent.info?.yolo, true);
await chat.mutateSession(client, fastYoloChildId, 'delete', {}, undefined, undefined, 'research-bot');
await chat.setSessionServiceTier(client, modelId, false, 'research-bot');
await chat.setSessionYolo(client, modelId, false, 'research-bot');
assert.equal(await chat.getSessionYolo(client, modelId, 'research-bot'), false);
const demoModelOpts = await chat.modelOptions(client, undefined, 'default');
const moonDemo = demoModelOpts.providers.find((p) => p.slug === 'moon-demo');
assert.equal(moonDemo?.capabilities?.['Luna Mini']?.fast, true);
assert.equal(moonDemo?.capabilities?.['Luna Mini']?.reasoning, true);
assert.equal(moonDemo?.capabilities?.['Luna Plus']?.fast, false);
const anthropicDemo = demoModelOpts.providers.find((p) => p.slug === 'anthropic-demo');
assert.equal(anthropicDemo?.capabilities?.['Opus']?.fast, true);
assert.equal(anthropicDemo?.capabilities?.['Sonnet']?.can_disable_reasoning, false);

// --- side-chat creation: titled session.create and a draft that names itself from its first sent message.
const titled = await chat.createChat(client, { profile: 'daily-helper', title: '夜の見回りメモ' });
assert.equal(titled.info?.title, '夜の見回りメモ');
const titledRow = (await chat.listSessions(client, {}, 'daily-helper')).rows.find((r) => r.id === titled.session_id);
assert(titledRow);
assert.equal(titledRow.title, '夜の見回りメモ');
assert.equal(titledRow.archived, false);
assert.equal(titledRow.source, 'gui');
const draft = await chat.createChat(client, { profile: 'daily-helper' });
const draftId = draft.session_id;
assert.equal(draft.info?.title, '');
const sent = await chat.submitPrompt(client, draftId, '月面基地の見回りは？', 'draft-submit', [], 'daily-helper');
assert.equal(sent.outcome, 'sent');
for (let i = 0; i < 100; i++) {
  const rows = (await chat.loadTranscript(client, draftId, undefined, 'daily-helper')).rows;
  if (rows.length >= 2 && rows.at(-1)?.role === 'assistant') break;
  await Bun.sleep(40);
}
const draftRows = (await chat.loadTranscript(client, draftId, undefined, 'daily-helper')).rows;
assert.equal(draftRows.length, 5); // user + reasoning/tool row + 2 tool rows + answer
assert.match(String(draftRows.at(-1)?.text), /オフライン/);
const draftListed = (await chat.listSessions(client, {}, 'daily-helper')).rows.find((r) => r.id === draftId);
assert(draftListed);
assert.equal(draftListed.title, '月面基地の見回りは？');
assert.equal((await chat.searchSessions(client, '月面基地の見回り', 'daily-helper')).some((r) => r.id === draftId), true);

// --- routines and inbox for every Agent; job detail/runs/output; read state is per profile.
const jobs = await fetchRoutines(client);
assert.equal(jobs.length, 3);
assert.deepEqual(new Set(jobs.map((j) => j.profile)), new Set(profiles));
assert.deepEqual((await fetchRoutines(client, 'research-bot')).map((j) => j.id), ['demo-research-weekly']);
for (const job of jobs) {
  assert(job.profile);
  const detail = await fetchRoutine(client, job.id, job.profile);
  assert.equal(detail.title, job.title);
  assert.equal(detail.bot, job.profile);
  const runs = normalizeRuns(await fetchRuns(client, job.id, job.profile));
  assert(runs.length >= 1, `${job.id} needs a run`);
  assert.equal(runs[0].status, 'ok');
  const output = await fetchRunOutput(client, runs[0].sessionId!, job.profile);
  assert(output && output.length > 0);
}
assert.deepEqual(await fetchDeliveryTargets(client, 'default'), []);

const inbox = await fetchInbox(client, profiles);
assert.equal(inbox.length, 3);
assert.deepEqual(new Set(inbox.map((i) => i.profile)), new Set(profiles));
assert.equal(inboxUnreadCount(inbox), 2);
assert.equal(inbox[0].profile, 'daily-helper');
assert.equal(inbox[0].unread, true);
const defaultInbox = await fetchInbox(client, ['default']);
assert.equal(defaultInbox.length, 1);
assert.equal(defaultInbox[0].unread, false);
const readResult = await client.writeRpc<{ session_id: string; unread: boolean }>('inbox.read', { session_id: inbox[0].session_id, read: true, profile: 'daily-helper' });
assert.deepEqual(readResult, { session_id: inbox[0].session_id, unread: false });
assert.equal((await fetchInbox(client, ['daily-helper'])).find((i) => i.session_id === inbox[0].session_id)?.unread, false);
const unreadAgain = await client.writeRpc<{ session_id: string; unread: boolean }>('inbox.read', { session_id: inbox[0].session_id, read: false, profile: 'daily-helper' });
assert.equal(unreadAgain.unread, true);
await setInboxRead(client, inbox[0], true);
assert.equal((await fetchInbox(client, ['daily-helper'])).find((i) => i.session_id === inbox[0].session_id)?.unread, false);

// The approval demo still resolves through the Inbox API for the default Agent.
const cards = await fetchApprovals(client, profiles);
assert.equal(cards.length, 1);
assert.equal(cards[0].profile, 'default');
assert.equal(cards[0].sessionId, 'demo-approval');
assert.equal(await answerApproval(client, cards[0], 'deny'), 'resolved');
assert.deepEqual(await fetchApprovals(client, profiles), []);

// --- unread: main/side chats compare local seen counts against message_count after the first baseline.
const freshProfiles = await client.refreshProfiles();
const dailyRow = freshProfiles.find((p) => p.name === 'daily-helper')!;
let local = baselineSeen(EMPTY_LOCAL, freshProfiles, 1000);
assert.equal(unreadCount(local, dailyRow), 0);
const morning = (await fetchRoutines(client, 'daily-helper'))[0];
const beforeCount = dailyRow.canonical_session?.message_count ?? 0;
const afterJob = await triggerRoutine(client, morning);
assert.equal(afterJob.lastStatus, 'ok');
const updatedRow = (await client.refreshProfiles()).find((p) => p.name === 'daily-helper')!;
assert((updatedRow.canonical_session?.message_count ?? 0) > beforeCount);
assert(unreadCount(local, updatedRow) > 0);
local = markSeen(local, 'daily-helper', updatedRow.canonical_session?.message_count ?? 0, 2000);
assert.equal(unreadCount(local, updatedRow), 0);
const canonicalSnap = await chat.readChatSnapshot(client, canonicalIds(updatedRow)[0], 'daily-helper');
assert(buildChatItems(canonicalSnap.messages, new Date()).some((i) => i.kind === 'bot' && i.routine?.jobName === morning.name));
assert((await fetchInbox(client, ['daily-helper'])).some((i) => i.unread));
assert(normalizeRuns(await fetchRuns(client, morning.id, 'daily-helper')).length >= 2);
// a forced run of a paused routine resumes it (Hermes' forced fire)
await setRoutineEnabled(client, morning, false);
const paused = await fetchRoutine(client, morning.id, 'daily-helper');
assert.equal(paused.enabled, false);
assert.equal((await triggerRoutine(client, paused)).enabled, true);

const liveSides = (await chat.listSessions(client, {}, 'daily-helper')).rows;
const bento = liveSides.find((r) => r.id === 'demo-helper-bento')!;
const sideLocal = baselineSessionSeen(EMPTY_LOCAL, 'daily-helper', liveSides, 100);
assert.equal(sideRowUnread(sideLocal, 'daily-helper', bento), false);
await chat.submitPrompt(client, bento.id, '追加の質問です', 'bento-extra', [], 'daily-helper');
for (let i = 0; i < 100; i++) {
  const rows = (await chat.loadTranscript(client, bento.id, undefined, 'daily-helper')).rows;
  if (rows.length >= 4) break;
  await Bun.sleep(40);
}
const grown = (await chat.listSessions(client, {}, 'daily-helper')).rows.find((r) => r.id === bento.id)!;
assert(grown.messageCount > bento.messageCount);
assert(sideRowUnread(sideLocal, 'daily-helper', grown));
assert(sessionUnread(sideLocal, 'daily-helper', grown) > 0);
assert(!sideRowUnread(sideLocal, 'daily-helper', grown, grown.id));

// #168: a live demo turn streams reasoning + thinking.delta noise + tool success/failure; after completion the
// stored transcript reproduces the same tools and thinking, and history anchors on the answer row.
{
  const mainId = canonicalIds(byName('default'))[0];
  const beforeRows = (await chat.loadTranscript(client, mainId, undefined, 'default')).rows;
  const ON = { showToolCalls: true, showThinking: true };
  const seen: string[] = [];
  let live = newLive('demo-live', Date.now() / 1000);
  const offEvents = client.onEvent((event) => {
    if (event.session_id !== mainId) return;
    seen.push(event.type);
    live = liveFrame(live, event.type, (event.payload ?? {}) as never, Date.now(), ON);
  });
  try {
    const sent = await chat.submitPrompt(client, mainId, '金曜の催しをデモで確認', 'demo-live-submit', [], 'default');
    assert.equal(sent.outcome, 'sent');
    for (let i = 0; i < 150 && !live.done; i++) await Bun.sleep(40);
    assert(live.done, 'live demo turn completes');
    for (let i = 0; i < 100; i++) {
      const rows = (await chat.loadTranscript(client, mainId, undefined, 'default')).rows;
      if (rows.length > beforeRows.length + 4 && rows.at(-1)?.role === 'assistant') break;
      await Bun.sleep(40);
    }
    assert(seen.includes('reasoning.delta'));
    assert(seen.includes('thinking.delta'));
    assert(seen.includes('tool.start'));
    assert(seen.includes('tool.progress'));
    assert(seen.includes('tool.complete'));
    assert.equal(live.thinking, '月面図書館の案内板と蔵書目録を確認して、返事をまとめます。');
    assert.doesNotMatch(live.thinking ?? '', /pondering|•‿•/);
    const liveOk = live.detailTools?.find((t) => t.name === 'read_file');
    const liveFail = live.detailTools?.find((t) => t.name === 'terminal');
    assert(liveOk?.done && !liveOk.failed);
    assert(liveFail?.done && liveFail.failed && liveFail.exitCode === 2);
    assert.equal(live.detailTools?.length, 2);
    const afterRows = (await chat.loadTranscript(client, mainId, undefined, 'default')).rows;
    assert.equal(afterRows.length, beforeRows.length + 5);
    const afterOn = buildChatItems(afterRows, new Date(), ON);
    const afterBot = afterOn.filter((i) => i.kind === 'bot').at(-1);
    assert(afterBot?.kind === 'bot');
    assert.equal(afterBot.thinking, live.thinking);
    assert.deepEqual(
      afterBot.tools?.map((t) => [t.key, t.name, t.label, t.done, !!t.failed, t.exitCode ?? null]),
      live.detailTools?.map((t) => [t.key, t.name, t.label, t.done, !!t.failed, t.exitCode ?? null]),
    );
    const afterOff = buildChatItems(afterRows, new Date()).filter((i) => i.kind === 'bot').at(-1);
    assert(afterOff?.kind === 'bot');
    assert(!('tools' in afterOff) && !('thinking' in afterOff));
    assert.equal(afterBot.key, afterOff.key);
  } finally { offEvents(); }
}

// #168: demo compress keeps the whole newest turn (prompt -> reasoning/tools -> answer), not just the last 2 rows.
{
  const turnChat = await chat.createChat(client, { profile: 'default' });
  const turnId = turnChat.session_id;
  const waitDone = async (min: number) => {
    for (let i = 0; i < 200; i++) {
      const rows = (await chat.loadTranscript(client, turnId, undefined, 'default')).rows;
      if (rows.length >= min && rows.at(-1)?.role === 'assistant') return rows;
      await Bun.sleep(30);
    }
    throw Error('demo turn did not finish');
  };
  await chat.submitPrompt(client, turnId, '最初の質問です', 'demo-turn-1', [], 'default');
  const one = await waitDone(5);
  assert.equal(one.length, 5);
  const snapOne = await chat.readChatSnapshot(client, turnId, 'default');
  const previewOne = await chat.compressSession(client, turnId, '--preview', { revision: snapOne.revision, generation: snapOne.execution_generation }, 'default');
  assert.equal(previewOne.status, 'preview');
  assert.deepEqual(previewOne.lines, ['0 件の古いメッセージを要約して短くします。', '直近 5 件はそのまま残ります。']);
  const noopOne = await chat.compressSession(client, turnId, '', { revision: snapOne.revision, generation: snapOne.execution_generation }, 'default');
  assert.equal(noopOne.status, 'noop');
  assert.equal((await chat.loadTranscript(client, turnId, undefined, 'default')).rows.length, 5);
  await chat.submitPrompt(client, turnId, '二番目の質問です', 'demo-turn-2', [], 'default');
  const two = await waitDone(10);
  assert.equal(two.length, 10);
  const snapTwo = await chat.readChatSnapshot(client, turnId, 'default');
  const previewTwo = await chat.compressSession(client, turnId, '--preview', { revision: snapTwo.revision, generation: snapTwo.execution_generation }, 'default');
  assert.deepEqual(previewTwo.lines, ['5 件の古いメッセージを要約して短くします。', '直近 5 件はそのまま残ります。']);
  const compressedTwo = await chat.compressSession(client, turnId, '', { revision: snapTwo.revision, generation: snapTwo.execution_generation }, 'default');
  assert.equal(compressedTwo.status, 'compressed');
  const keptTwo = (await chat.loadTranscript(client, turnId, undefined, 'default')).rows;
  assert.equal(keptTwo.length, 6); // compaction + the entire newest 5-row turn
  assert.equal(classifyRow(keptTwo[0]), 'skip');
  assert.deepEqual(keptTwo.slice(1), two.slice(5));
  const keptBot = buildChatItems(keptTwo, new Date(), { showToolCalls: true, showThinking: true })
    .filter((i) => i.kind === 'bot').at(-1);
  assert(keptBot?.kind === 'bot');
  assert.equal(keptBot.thinking, '月面図書館の案内板と蔵書目録を確認して、返事をまとめます。');
  assert.equal(keptBot.tools?.length, 2);
  assert(keptBot.tools.every((t) => t.done));
  assert.match(keptBot.text, /オフラインのデモ返信/);
}

// #168: interrupting a demo turn stores only the reasoning/tool events actually emitted before the stop.
{
  const stopNowChat = await chat.createChat(client, { profile: 'default' });
  const stopNowId = stopNowChat.session_id;
  const stopNowSent = await chat.submitPrompt(client, stopNowId, 'すぐ止める', 'demo-stop-now', [], 'default');
  const stopNowGen = Number((stopNowSent.result as { execution_generation?: number }).execution_generation);
  await chat.interrupt(client, stopNowId, stopNowGen, 'default');
  const stopNowRows = (await chat.loadTranscript(client, stopNowId, undefined, 'default')).rows;
  assert.deepEqual(stopNowRows.map((r) => r.role), ['user', 'assistant']);
  assert.equal(stopNowRows[1].text, '返信を停止しました。');
  assert(!('reasoning' in stopNowRows[1]) && !('tool_calls' in stopNowRows[1]));

  const stopReasonChat = await chat.createChat(client, { profile: 'default' });
  const stopReasonId = stopReasonChat.session_id;
  let stopReasonGen = 0, reasonInterrupt: Promise<unknown> | undefined;
  const offReason = client.onEvent((event) => {
    if (event.session_id !== stopReasonId || event.type !== 'reasoning.delta' || reasonInterrupt) return;
    reasonInterrupt = Promise.resolve().then(() => chat.interrupt(client, stopReasonId, stopReasonGen, 'default'));
  });
  try {
    const sent = await chat.submitPrompt(client, stopReasonId, '途中で止める', 'demo-stop-reason', [], 'default');
    stopReasonGen = Number((sent.result as { execution_generation?: number }).execution_generation);
    for (let i = 0; i < 100 && !reasonInterrupt; i++) await Bun.sleep(10);
    assert(reasonInterrupt, 'first reasoning delta arrives');
    await reasonInterrupt;
  } finally { offReason(); }
  const stopReasonRows = (await chat.loadTranscript(client, stopReasonId, undefined, 'default')).rows;
  assert.deepEqual(stopReasonRows.map((r) => r.role), ['user', 'assistant', 'assistant']);
  const reasoning = '月面図書館の案内板と蔵書目録を確認して、返事をまとめます。';
  assert.equal(stopReasonRows[1].reasoning, reasoning.slice(0, Math.ceil(reasoning.length / 2)));
  assert.equal('tool_calls' in stopReasonRows[1], false);
  assert.equal(stopReasonRows[2].text, '返信を停止しました。');

  const stopToolChat = await chat.createChat(client, { profile: 'default' });
  const stopToolId = stopToolChat.session_id;
  let stopToolGen = 0, toolInterrupt: Promise<unknown> | undefined;
  const offTool = client.onEvent((event) => {
    if (event.session_id !== stopToolId || event.type !== 'tool.start' || toolInterrupt) return;
    toolInterrupt = Promise.resolve().then(() => chat.interrupt(client, stopToolId, stopToolGen, 'default'));
  });
  try {
    const sent = await chat.submitPrompt(client, stopToolId, 'ツール中に止める', 'demo-stop-tool', [], 'default');
    stopToolGen = Number((sent.result as { execution_generation?: number }).execution_generation);
    for (let i = 0; i < 100 && !toolInterrupt; i++) await Bun.sleep(10);
    assert(toolInterrupt, 'first tool.start arrives');
    await toolInterrupt;
  } finally { offTool(); }
  const stopToolRows = (await chat.loadTranscript(client, stopToolId, undefined, 'default')).rows;
  assert.deepEqual(stopToolRows.map((r) => r.role), ['user', 'assistant', 'assistant']);
  assert.equal(stopToolRows[1].reasoning, reasoning);
  const stopToolCalls = stopToolRows[1].tool_calls as { id?: string }[];
  assert.equal(stopToolCalls.length, 1);
  assert.match(String(stopToolCalls[0].id), /-read$/);
  assert.equal(stopToolRows.some((r) => r.role === 'tool'), false);
  assert.equal(stopToolRows[2].text, '返信を停止しました。');
  const stopToolBot = buildChatItems(stopToolRows, new Date(), { showToolCalls: true, showThinking: true })
    .filter((i) => i.kind === 'bot').at(-1);
  assert(stopToolBot?.kind === 'bot');
  assert.equal(stopToolBot.tools?.[0].done, true);
  assert.equal(stopToolBot.tools?.[0].output, undefined);
}

client.stopDemo();
console.log('demo agents: fixtures, search, branch, compress, mutations, models, routines, inbox and unread OK');
