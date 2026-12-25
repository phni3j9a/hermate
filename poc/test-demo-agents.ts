// bun poc/test-demo-agents.ts — the offline demo's Agents flow: main/side/archived chats, mutations,
// branch, compress, models/reasoning, side-chat creation, per-profile search, routines, inbox and unread marks.
import assert from 'node:assert/strict';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import * as chat from '../src/features/chat/logic/api';
import { canonicalIds } from '../src/hermes/bots/roster';
import { classifyRow, buildChatItems } from '../src/hermes/bots/canonical-chat';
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
assert.equal(postRows.length, 5);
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

// bot_desktop.auto_start through the real client's demo transport (default off, per-profile writes).
assert.equal(await chat.getBotDesktopAutoStart(client, 'research-bot'), false);
await chat.setBotDesktopAutoStart(client, 'research-bot', true);
assert.equal(await chat.getBotDesktopAutoStart(client, 'research-bot'), true);
assert.equal(await chat.getBotDesktopAutoStart(client, 'default'), false);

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
assert.equal(draftRows.length, 2);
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

// --- SKILL.md: each Agent's listed skills have frontmatter content; edits stay in memory per profile; validation errors.
const {
  fetchSkill, loadSkillDocument, saveSkillDocument, SkillUnavailable,
} = await import('../src/hermes/bots/skill-content-api');
const { DocumentSaveError } = await import('../src/features/documents/document-logic');
const skillTexts = new Map<string, string>();
for (const profile of profiles) {
  const described = await client.readRpc<{ skills?: { name: string; enabled?: boolean }[] }>('profiles.describe', { name: profile });
  assert(described.skills?.length, `${profile} needs demo skills`);
  assert(described.skills!.some((skill) => skill.name === 'demo-notes'), `${profile} lists demo-notes`);
  for (const skill of described.skills!) {
    assert.equal(skill.enabled, true);
    const skillDoc = await fetchSkill(client, profile, skill.name);
    skillTexts.set(`${profile}/${skill.name}`, skillDoc.content);
    assert(skillDoc.content.startsWith(`---\nname: ${skill.name}\ndescription: `),
      `${profile}/${skill.name} frontmatter names the skill`);
    const lines = skillDoc.content.split('\n').length;
    assert(lines >= 8 && lines <= 40, `${profile}/${skill.name} has ${lines} lines`);
    assert.match(skillDoc.content, /^# /m);
    assert(skillDoc.content.length <= 100_000);
    const desc = /^description: (.*)$/m.exec(skillDoc.content)?.[1] ?? '';
    assert(desc.length > 0 && desc.length <= 60, `${profile}/${skill.name} description fits the index`);
    if (skill.name === 'demo-notes') assert.match(skillDoc.content, /\*\*.+\*\*/);
  }
}
const originalSkill = skillTexts.get('default/demo-notes')!;
const updatedSkill = originalSkill.replace('# 蔵書メモの残し方', '# 更新した蔵書メモ');
assert.deepEqual(await saveSkillDocument(client, 'default', 'demo-notes', updatedSkill), { exists: true, text: updatedSkill });
assert.equal((await fetchSkill(client, 'default', 'demo-notes')).content, updatedSkill);
assert.equal((await fetchSkill(client, 'research-bot', 'demo-notes')).content, skillTexts.get('research-bot/demo-notes'));
assert.equal((await fetchSkill(client, 'daily-helper', 'demo-notes')).content, skillTexts.get('daily-helper/demo-notes'));
assert.deepEqual(await loadSkillDocument(client, 'default', 'demo-notes'), { exists: true, text: updatedSkill });

// the Skills screen's switch writes disabled_skills and reads the enabled flag back, per profile
const describeSkill = (name: string) =>
  client.readRpc<{ skills?: { name: string; enabled?: boolean }[] }>('profiles.describe', { name });
const off = await client.writeRpc<{ ok: boolean; applied: { skills?: boolean } }>('profiles.configure',
  { name: 'default', disabled_skills: ['demo-notes'] });
assert.deepEqual(off, { ok: true, applied: { skills: true } });
assert.equal((await describeSkill('default')).skills?.[0]?.enabled, false);
assert.equal((await describeSkill('research-bot')).skills?.[0]?.enabled, true);
const on = await client.writeRpc<{ ok: boolean; applied: { skills?: boolean } }>('profiles.configure',
  { name: 'default', disabled_skills: [] });
assert.deepEqual(on, { ok: true, applied: { skills: true } });
assert.equal((await describeSkill('default')).skills?.[0]?.enabled, true);

// validation errors come back as user-facing DocumentSaveErrors that keep the server's detail; nothing is overwritten
for (const [content, detailPattern, summaryPattern] of [
  ['frontmatter のない本文', /SKILL\.md must start with YAML frontmatter/, /YAML frontmatter（---）/],
  ['', /Content cannot be empty\./, /内容が空です/],
  ['---\nname: demo-notes\ndescription: x\n---\n\n', /SKILL\.md must have content after the frontmatter/, /本文がありません/],
  ['---\ndescription: x\n---\n\n本文', /Frontmatter must include 'name' field/, /name がありません/],
  ['---\nname: demo-notes\n---\n\n本文', /Frontmatter must include 'description' field/, /description がありません/],
  [`---\nname: demo-notes\ndescription: ${'あ'.repeat(61)}\n---\n\n本文`, /Description is 61 chars; a skill description must fit the 60-char/, /スキル一覧に表示できる長さ/],
  [`---\nname: demo-notes\ndescription: 更新\n---\n\n${'x'.repeat(100_001)}`, /SKILL\.md content is 100,\d{3} characters \(limit: 100,000\)/, /10 万字を超えています/],
] as const) {
  await assert.rejects(saveSkillDocument(client, 'default', 'demo-notes', content), (e: unknown) => {
    assert(e instanceof DocumentSaveError, content.slice(0, 30));
    assert.match(e.message, summaryPattern);
    assert.match(e.message, detailPattern);
    return true;
  });
}
assert.equal((await fetchSkill(client, 'default', 'demo-notes')).content, updatedSkill, 'failed saves leave the skill alone');
// a missing skill is a 404 with the skill's detail: load/save report a failure rather than "unsupported"
await assert.rejects(fetchSkill(client, 'default', 'missing-skill'), (e: unknown) => {
  const err = e as { status?: number; detail?: string };
  return !(e instanceof SkillUnavailable) && err.status === 404 && /Skill 'missing-skill' not found\./.test(err.detail ?? '');
});
await assert.rejects(saveSkillDocument(client, 'default', 'missing-skill', originalSkill), (e: unknown) =>
  e instanceof DocumentSaveError && /スキルが見つかりません/.test(e.message) && /not found in active profile/.test(e.message));

// raw demo backend: GET/PUT, 400 validation, 404 missing skill and 405 method
{
  const backend = new DemoBackend();
  const rawGet = backend.http('/api/skills/content?name=demo-notes&profile=default');
  assert.equal(rawGet.status, 200);
  const rawDoc = await rawGet.json() as { name: string; content: string; path: string };
  assert.equal(rawDoc.name, 'demo-notes');
  assert.equal(rawDoc.content, originalSkill);
  assert.match(rawDoc.path, /demo\/profiles\/default\/skills\/demo-notes\/SKILL\.md$/);
  const rawPut = (body: string, path = '/api/skills/content?profile=default') =>
    backend.http(path, { method: 'PUT', body });
  assert.throws(() => rawPut(JSON.stringify({ name: 'demo-notes', content: 'no frontmatter' })),
    (e: unknown) => (e as { status?: number }).status === 400 && /frontmatter/.test((e as { detail?: string }).detail ?? ''));
  assert.throws(() => rawPut(JSON.stringify({ content: 'x' })),
    (e: unknown) => (e as { status?: number }).status === 400);
  assert.throws(() => rawPut(JSON.stringify({ name: 'missing', content: originalSkill })),
    (e: unknown) => (e as { status?: number }).status === 404
      && /Skill 'missing' not found in active profile 'default'\./.test((e as { detail?: string }).detail ?? ''));
  assert.throws(() => backend.http('/api/skills/content?name=missing&profile=default'),
    (e: unknown) => (e as { status?: number }).status === 404
      && (e as { detail?: string }).detail === "Skill 'missing' not found.");
  assert.throws(() => backend.http('/api/skills/content?name=demo-notes&profile=default', { method: 'POST' }),
    (e: unknown) => (e as { status?: number }).status === 405);
  const changed = originalSkill + '\n追記\n';
  assert.deepEqual(await rawPut(JSON.stringify({ name: 'demo-notes', content: changed })).json(),
    { success: true, message: "Skill 'demo-notes' updated (full rewrite).",
      path: 'demo/profiles/default/skills/demo-notes/SKILL.md' });
  assert.equal(await (await backend.http('/api/skills/content?name=demo-notes&profile=default')).json().then((d: { content: string }) => d.content), changed);
  // body.profile wins over the query, like Hermes' `body.profile or profile`
  await rawPut(JSON.stringify({ name: 'demo-notes', content: changed + '研究', profile: 'research-bot' }),
    '/api/skills/content?profile=default');
  assert.equal((await (await backend.http('/api/skills/content?name=demo-notes&profile=research-bot')).json() as { content: string }).content, changed + '研究');
  assert.equal((await (await backend.http('/api/skills/content?name=demo-notes&profile=default')).json() as { content: string }).content, changed);
}

client.stopDemo();
console.log('demo agents: fixtures, search, branch, compress, mutations, models, routines, inbox and unread OK');
