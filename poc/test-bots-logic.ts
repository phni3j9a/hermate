// bun poc/test-bots-logic.ts — deterministic profiles, RPCs and storage; no network.
import assert from 'node:assert/strict';
import type { ProfileRow } from '../src/hermes/transport/client';
import type { ProfilesConfigureResult, TranscriptMessage } from '../src/hermes/vendor/gateway-contract.generated';
import { BOT_META_KEY as key, BotMetaError, botProfileIdentity, saveBotMeta, slugifyProfileName } from '../src/hermes/bots/bot-meta';
import { EMPTY_LOCAL, addFolder, baselineSeen, createLocalStore, markSeen, notifyOn, parseLocal, pushRecent, setNotify, unreadCount } from '../src/hermes/bots/local-state';
import { buildRoster, timeLabel } from '../src/hermes/bots/roster';
import { buildChatItems, classifyRow, isOwnTurnEvent, openCanonicalChat, parseRoutineDelivery, type ChatDeps } from '../src/hermes/bots/canonical-chat';

const profile = (name: string, m = {}): ProfileRow => ({ name, path: name, ui_meta: { [key]: m } });
assert.equal(slugifyProfileName('コハル'), 'u30b3-u30cf-u30eb');
assert.deepEqual(botProfileIdentity('My Bot!'), { slug: 'my-bot', title: '' });
assert.equal(botProfileIdentity('Résumé').title, 'Résumé');
assert.equal(slugifyProfileName('Résumé'), 'resume');
assert.ok(/^u30b3(-u30b3)*$/.test(slugifyProfileName('コ'.repeat(20))));

const applied = { ui_meta: true }, conflict = { ui_meta: false, ui_meta_conflicts: {} };
function metaDeps(outcomes: ProfilesConfigureResult['applied'][]) {
  const writes: Record<string, unknown>[] = [];
  let reads = 0;
  return { writes, async listProfiles() {
    const row = profile('a', { extra: reads, sectionId: 'old', image: 'data:image/png;base64,abc', chat: {} });
    row.ui_meta_revisions = { [key]: reads++ }; return [row];
  }, async configure(p: Record<string, unknown>) { writes.push(p); return { ok: true, applied: outcomes.shift()! }; } };
}
for (const [deps, retry] of [[metaDeps([applied]), 0], [metaDeps([conflict, applied]), 1]] as const) {
  const next = await saveBotMeta(deps, 'a', { pinned: true, sectionId: undefined, image: 'data:image/png;base64,fake' });
  assert.deepEqual(next, { extra: retry, pinned: true });
  assert.equal(deps.writes.length, retry+1);
  deps.writes.forEach((p,i) => assert.deepEqual(p, { name: 'a', ui_meta: { [key]: { extra: i, pinned: true } }, ui_meta_expected_revisions: { [key]: i } }));
}
const twice = metaDeps([conflict, conflict]);
await assert.rejects(saveBotMeta(twice, 'a', {}), e => e instanceof BotMetaError && e.reason === 'conflict');
assert.equal(twice.writes.length, 2);
for (const [name, reason] of [['a','not_applied'], ['missing','missing']]) {
  await assert.rejects(saveBotMeta(metaDeps([{ ui_meta: false }]), name, {}), e => e instanceof BotMetaError && e.reason === reason);
}

const rows = [profile('fav', { pinned: true, sectionId: 'known' }), profile('old', { sectionId: 'known' }),
  profile('new', { sectionId: 'known' }), profile('none'), profile('hidden', { hidden: true, pinned: true }),
  profile('unknown', { sectionId: 'remote', sectionName: '別' })];
const active = rows[2]; active.canonical_session = { id: 'root', resolved_id: 'tip', last_active: 3, message_count: 10, preview: '**hello**' };
assert.equal(unreadCount(EMPTY_LOCAL, active), 0);
const baseline = baselineSeen(EMPTY_LOCAL, rows, 100);
assert.deepEqual(baseline.seen.new, { count: 10, at: 100 });
active.canonical_session.message_count = 12;
assert.equal(baselineSeen(baseline, rows, 200), baseline);
assert.equal(unreadCount(baseline, active), 2);
assert.equal(unreadCount(markSeen(baseline, 'new', 12, 200), active), 0);
const folder = addFolder(baseline, ' 自分 ', () => 'known');
assert.deepEqual(folder.folder, { name: '自分', id: 'known' });
assert.equal(addFolder(folder.state, ' 自分', () => 'dup').state, folder.state);
assert.equal(addFolder(folder.state, ' ', () => 'dup').folder, null);
const options = { ...folder.state, status: { new: { running: true }, hidden: { running: true }, unknown: { attention: true } } };
const roster = buildRoster(rows, { ...options, filter: 'all' });
assert.deepEqual(roster.sections.map(s => [s.key, s.title, s.bots.map(b => b.name)]), [
  ['fav','お気に入り',['fav']], ['sec:known','自分',['new','old']], ['sec:remote','別',['unknown']], ['none','未分類',['none']]]);
assert.equal(roster.sections[1].bots[0].preview, 'hello');
assert.deepEqual(roster.hidden.map(b => b.name), ['hidden']);
assert.deepEqual(roster.counts, { unread: 2, running: 2, attention: 1 });
for (const [filter, names] of [['running',['new']], ['attention',['unknown']]] as const) {
  const r = buildRoster(rows, { ...options, filter });
  assert.deepEqual(r.sections.flatMap(s => s.bots.map(b => b.name)), names);
  assert.equal(r.hidden.length, filter === 'running' ? 1 : 0); assert.deepEqual(r.counts, roster.counts);
}
let local = EMPTY_LOCAL;
for (let i=0;i<10;i++) local = pushRecent(local, 'Q'+i);
assert.deepEqual(pushRecent(local, ' q6 ').recent, ['q6','Q9','Q8','Q7','Q5','Q4','Q3','Q2']);
assert.equal(parseLocal('{'), EMPTY_LOCAL);
let stored = JSON.stringify(local), failRead = true, writes = 0;
const store = createLocalStore({ async getItem() { if (failRead) throw Error('unavailable'); return stored; },
  async setItem(_k,v) { writes++; stored = v; } });
await assert.rejects(store.update(s => setNotify(s,'a',false)), /unavailable/); assert.equal(writes,0);
failRead = false;
await Promise.all([store.update(s => setNotify(s,'a',false)), store.update(s => pushRecent(s,'latest'))]);
assert.equal(notifyOn(store.get(),'a'),false); assert.deepEqual(parseLocal(stored),store.get()); assert.equal(store.get().recent[0],'latest');
const now = new Date(2026,5,17,17), yesterday = new Date(2026,5,16,9);
assert.equal(timeLabel(+now/1000, now),'17:00'); assert.equal(timeLabel(+yesterday/1000,now),'昨日');

const fresh = profile('new');
function chatDeps(error?: Error) {
  const calls: [string,Record<string,unknown>][] = [];
  let lists = 0;
  const deps: ChatDeps = { async listProfiles() { lists++; return [active]; }, async write<T>(method: string, p: Record<string,unknown>) {
    calls.push([method,p]); if (error && method === 'session.create') throw error;
    return { session_id: 'opened' } as T;
  } };
  return { deps, calls, lists: () => lists };
}
const resume = ['session.resume',{ profile: 'new', session_id: 'tip', omit_messages: true }];
const create = ['session.create',{ profile: 'new', title: 'Bot Chat', hidden: true, follow_profile_config: true }];
for (const [row,error,expected,lists] of [[active,undefined,[resume],0], [fresh,undefined,[create],0],
  [fresh,Error('Already in use'),[create,resume],1]] as const) {
  const c = chatDeps(error); assert.equal((await openCanonicalChat(c.deps, 'new',[row])).session_id,'opened');
  assert.deepEqual(c.calls,expected); assert.equal(c.lists(),lists);
}
const error = Error('Disconnected'), c = chatDeps(error);
await assert.rejects(openCanonicalChat(c.deps, 'new',[fresh]), e => e === error); assert.equal(c.lists(),0);
const cron = '[Cronjob "[bot:koharu] 朝のブリーフィング" output — scheduled job, not the user. Review it, act on anything that needs action, and summarize for the chat.]\n\nprivate output';
const routine = parseRoutineDelivery(cron);
assert.deepEqual(routine,{ jobName: '[bot:koharu] 朝のブリーフィング', title: '朝のブリーフィング', body: 'private output' });
assert.equal(parseRoutineDelivery('[bot-mode:routine:v2] You are running the scheduled routine "test" for agent xyz.\n\nbody')?.title,'test');
const transcript: TranscriptMessage[] = [
  { role: 'user', text: 'hello', timestamp: +yesterday/1000 },
  { role: 'user', text: 'maintenance', display_kind: 'internal_notification' },
  { role: 'user', text: cron, row_id: 77, timestamp: +now/1000, display_kind: 'internal_notification' },
  { role: 'tool', name: 'search', context: '調査' },
  { role: 'assistant', content: [{ type:'text', text:'summary' }] },
  { role: 'assistant', text: 'details' },
];
assert.deepEqual(transcript.map(classifyRow), ['user','notice','routine','tool','assistant','assistant']);
assert.equal(classifyRow({ role: 'user', text: 'body', display_metadata: { source: 'cron' } }), 'routine');
const items = buildChatItems(transcript,now);
assert.deepEqual(items.map(i => i.kind), ['day','user','notice','day','bot']);
assert.deepEqual(items.filter(i => i.kind === 'day').map(i => i.label), ['昨日','今日']);
const bot = items[4]; assert.ok(bot.kind === 'bot');
assert.equal(bot.key,'77'); assert.deepEqual(bot.routine,routine); assert.equal(bot.text,'summary\n\ndetails'); assert.equal(bot.tools[0].label,'調査');
assert.equal(isOwnTurnEvent({session_id:'a'},'a'),false);
assert.equal(isOwnTurnEvent({session_id:'a',admission_id:'b'},'a','b'),true);
assert.equal(isOwnTurnEvent({session_id:'a',admission_id:'b'},'a','c'),false);
console.log('test-bots-logic: all assertions passed');
