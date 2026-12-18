// bun poc/test-push-bot-inbox.ts — S-3: device-local Bot notification mutes; S-4: notification taps to the matching approval / question.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mutedBotsOf, syncMutedBots, type PushCredentials } from '../src/hermes/push/service';
import * as s4api from '../src/features/notifications/inbox-api';
import { toEntries } from '../src/features/notifications/inbox-model';
import * as s4link from '../src/hermes/push/deep-link';
import * as s4chat from '../src/features/chat/logic/api';
import { TEST_PROFILE as s4profile } from '../src/hermes/transport/client';

const max = 'a'.repeat(64);
assert.deepEqual(mutedBotsOf({ z: false, '0-b_ot': false, [max]: false, on: true,
  '': false, 'Bad': false, '-bad': false, '../bad': false, [max + 'a']: false }), ['0-b_ot', max, 'z']);

const origin = 'https://gw.example.test';
const creds: PushCredentials = {
  origin, username: 'alice', profile: 'default', installId: 'a'.repeat(64), deviceId: 'device', registeredAt: '',
  installKey: '', previewKey: '', relayUrl: 'https://relay.example.test',
};
const calls: unknown[] = [];
let saved: PushCredentials | null = creds;
const deps = {
  origin: () => origin, username: () => creds.username, profile: creds.profile,
  store: { load: async () => saved, save: async () => {}, clear: async () => {} },
  native: {
    setMutedProfiles: async (id: string, profiles: string[]) => { calls.push([id, profiles]); },
    clearMutedProfiles: async () => { calls.push('clear'); },
  },
};
await syncMutedBots(deps, ['bot']);
await syncMutedBots({ ...deps, origin: () => 'https://other.example.test' }, ['bot']);
await syncMutedBots({ ...deps, profile: 'other' }, ['bot']);
await syncMutedBots({ ...deps, username: () => 'bob' }, ['bot']);
saved = null;
await syncMutedBots(deps, ['bot']);
assert.deepEqual(calls, [[creds.installId, ['bot']], 'clear', 'clear', 'clear', 'clear']);

// Killed-state Android path: source contracts, not an Android runtime test.
const dir = new URL('../plugins/hermate-push/kotlin/', import.meta.url);
const kotlin = (name: string) => readFileSync(new URL(name, dir), 'utf8');
for (const name of readdirSync(dir).filter((n) => n.endsWith('.kt'))) {
  assert.doesNotMatch(kotlin(name), /\bLog\.|\bprintln\b|\baddAction\b/);
}
const service = kotlin('HermateFirebaseMessagingService.kt');
assert.match(service, /store\.config\(\).*data\["install_id"\] == it\.installId/);
assert.match(service, /val message = config\?\.let \{ decrypt\(data, it\) \}/);
assert.doesNotMatch(service.split('val preview =')[0], /previewEnabled/);
assert.match(service, /val preview = message\?\.takeIf \{ profile != null && store\.previewEnabled\(\) \}/);
assert.match(service, /val title = preview\.text\("title"\) \?: "Hermate"/);
assert.match(service, /val body = preview\.text\("body"\).*テスト通知が届きました.*新しい動きがあります/);
assert.match(service, /setSubText\(preview\.text\("subtitle"\)\)/);
assert.match(service, /val profile = hermes\.text\("profile"\).*profilePattern::matches/);
assert.match(service, /val urgent = kind in urgentKinds/);
assert.match(service, /if \(!urgent && .*profile in store\.muted\(config\.installId\)\) return/);
const urgent = service.match(/urgentKinds = setOf\(([^)]*)\)/)?.[1];
for (const kind of ['approval', 'clarify', 'input', 'sudo', 'secret', 'test']) assert(urgent?.includes(`"${kind}"`));

const store = kotlin('HermatePushStore.kt');
assert.match(store, /fun config\(\): Config\? = decrypt\("config"\)/);
assert.match(store, /fun previewEnabled\(\) = prefs\.getBoolean\("previewEnabled", false\)/, "absent (cleared) never shows a preview");
assert.match(store, /fun setMuted\(installId: String,[\s\S]*putString\("muted", encrypt\(JSONArray\(\)\.put\(installId\)/);
assert.match(store, /fun muted\(installId: String\).*decrypt\("muted"\)[\s\S]*getString\(0\) != installId\) emptySet/);
assert.match(store, /fun clearMuted\(\).*remove\("muted"\)/);
assert.doesNotMatch(kotlin('HermatePushNativeModule.kt'), /protectRecents/);
const bridge = readFileSync(new URL('../src/hermes/push/store.ts', import.meta.url), 'utf8');
for (const method of ['setMutedProfiles', 'clearMutedProfiles']) {
  assert.match(kotlin('HermatePushNativeModule.kt'), new RegExp(`@ReactMethod\\s+fun ${method}\\(`));
  assert(bridge.includes(`native?.${method}`));
}
console.log('push Bot mutes: ok');

// ---- S-4 ----
{
  for (const kind of s4link.ASK_KINDS) {
    const params = s4link.parsePushOpenUrl(`hermate://push-open?kind=${kind}&session_id=s.1&request_id=r:2&profile=haru`)!;
    assert.deepEqual(s4link.inboxOpenOf(params), { kind, session_id: 's.1', request_id: 'r:2' });
  }
  for (const kind of ['test', 'reply', 'delivery', 'bogus']) assert.equal(s4link.inboxOpenOf({ kind }), undefined);
  assert.deepEqual(s4link.inboxOpenOf(s4link.parsePushOpenUrl('hermate://push-open?kind=approval&session_id=%2F&request_id=x+y')!), { kind: 'approval' });
  assert.deepEqual(s4link.inboxOpenOf({ kind: 'clarify', request_id: '../bad' }), { kind: 'clarify' });

  const profile = s4profile;
  const sessions = [
    { id: 'idle', status: 'working' }, { id: 'a', status: 'waiting', title: 'Bot Chat' },
    { id: 'b', status: 'waiting', title: '[bot:haru] 定期', source: 'cron' },
  ];
  const approval = { kind: 'approval', prompt_id: 'p', execution_generation: 4, choices: ['once', 'deny'], command: 'ls' };
  const question = { kind: 'clarify', prompt_id: 'q', execution_generation: 5, choices: ['A', 'B'], question: 'どれ？', multi_select: true };
  const calls: [string, Record<string, unknown>][] = [];
  let fail = '';
  const rpc = async (method: string, p: Record<string, unknown>) => {
    calls.push([method, p]);
    if (p.profile !== profile) throw Error('Test authority required');
    if (method === fail) throw Error('down');
    if (method === 'session.active_list') return { sessions };
    if (method === 'approval.pending') return { approvals: p.session_id === 'a' ? [{ request_id: 'p', command: 'ls' }] : [] };
    if (method === 'session.resume') {
      assert.equal(p.omit_messages, true);
      const id = p.session_id === 'stored' ? 'b' : p.session_id;
      return {
        session_id: id, subscription_id: `sub-${id}`,
        prompts: id === 'a' ? [approval] : [question, { ...question, prompt_id: 'q2' }],
        open_requests: id === 'a' ? [{ id: 'srq-1', method: 'clarify' }] : [],
      };
    }
    if (method.endsWith('.respond')) return { status: 'resolved' };
    if (method !== 'session.detach') throw Error(method);
  };
  const client = { readRpc: rpc, writeRpc: rpc } as unknown as s4api.InboxClient;
  const methods = () => calls.map(([m]) => m);
  const locate = async (open: Parameters<typeof s4api.locatePrompt>[1]) => {
    calls.length = 0;
    const result = await s4api.locatePrompt(client, open, [profile]);
    assert.ok(!methods().some(m => m.endsWith('.respond')));
    const resumed = calls.filter(([m, p]) => m === 'session.resume' && p.profile === profile && fail !== m);
    assert.deepEqual(calls.filter(([m]) => m === 'session.detach').map(([, p]) => p), resumed.map(([, p]) => {
      const session_id = p.session_id === 'stored' ? 'b' : p.session_id;
      return { profile, session_id, subscription_id: `sub-${session_id}` };
    }));
    return result;
  };
  // a question is only resumed when the notification names its session
  assert.equal((await locate({ kind: 'clarify', request_id: 'q' })).status, 'unknown');
  assert.deepEqual(methods(), []);
  const found = await locate({ kind: 'clarify', session_id: 'b', request_id: 'q' });
  assert.equal(found.status, 'found');
  assert.deepEqual(methods(), ['session.active_list', 'session.resume', 'session.detach']);
  const card = found.card;
  assert.deepEqual(card, { profile, sessionId: 'b', kind: 'clarify', requestId: 'q', generation: 5, choices: ['A', 'B'],
    question: 'どれ？', multiSelect: true, command: '', description: '', routine: true, bot: 'haru', title: '定期', since: card.since });
  // approvals come from approval.pending: nothing is resumed to find them
  const approved = await locate({ kind: 'approval', session_id: 'a', request_id: 'p' });
  assert.equal(approved.status, 'found');
  assert.equal(approved.card.command, 'ls');
  assert.ok(!methods().includes('session.resume'));
  assert.equal((await locate({ kind: 'approval', session_id: 'a' })).status, 'found');
  assert.equal((await locate({ kind: 'approval', request_id: 'p' })).status, 'found');
  assert.equal((await locate({ kind: 'approval', request_id: 'gone' })).status, 'gone');
  assert.equal((await locate({ kind: 'approval', session_id: 'gone' })).status, 'unknown', 'a stored id the live list names differently');
  assert.equal((await locate({ kind: 'clarify', session_id: 'a', request_id: 'p' })).status, 'unknown', 'kind mismatch');
  // a stored id the live list does not show: resume resolves it
  assert.equal((await locate({ kind: 'clarify', profile, session_id: 'stored', request_id: 'q' })).status, 'found');
  assert.deepEqual(methods(), ['session.active_list', 'session.resume', 'session.detach']);
  // a notification without a request id may be a batch of questions (a server request): never resumed
  assert.equal((await locate({ kind: 'clarify', session_id: 'b' })).status, 'unknown');
  assert.ok(!methods().includes('session.resume'));
  // the roster saw a clarify.request (a prompt) for the session: resumed, but two questions stay ambiguous
  assert.equal((await locate({ kind: 'clarify', session_id: 'b', prompted: true })).status, 'unknown', 'two questions');
  assert.ok(methods().includes('session.resume'));
  assert.equal((await locate({ kind: 'clarify', session_id: 'b', request_id: 'gone' })).status, 'gone');
  assert.equal((await locate({ kind: 'clarify', session_id: 'idle', request_id: 'q' })).status, 'gone');
  assert.ok(!methods().includes('session.resume'), 'a session no longer waiting is not resumed');
  // server requests (srq ids, sudo / secret / input) are never resumed: a resume would decline them
  assert.deepEqual(await locate({ kind: 'clarify', session_id: 'a', request_id: 'srq-1' }), { status: 'other', sessionId: 'a', profile });
  assert.ok(!methods().includes('session.resume'));
  for (const kind of ['input', 'sudo', 'secret'] as const) {
    assert.equal((await locate({ kind, session_id: 'a' })).status, 'other');
    assert.ok(!methods().includes('session.resume'));
  }
  assert.equal((await locate({ kind: 'sudo', session_id: 'idle', request_id: 'srq-x' })).status, 'gone');
  assert.equal((await locate({ kind: 'secret', profile, session_id: 'nowhere' })).status, 'unknown');
  assert.equal((await locate({ kind: 'sudo' })).status, 'unknown');
  assert.equal((await locate({ kind: 'clarify', profile: 'blocked', session_id: 'a' })).status, 'unknown');
  fail = 'session.resume';
  assert.equal((await locate({ kind: 'clarify', session_id: 'b', request_id: 'q' })).status, 'unknown');
  fail = 'approval.pending';
  assert.equal((await locate({ kind: 'approval', request_id: 'zz' })).status, 'unknown', 'a failed pending list may hold it');
  fail = '';
  // an open Bot Chat keeps the (shared) subscription
  calls.length = 0;
  assert.equal((await s4api.locatePrompt(client, { kind: 'clarify', session_id: 'b', request_id: 'q' }, [profile], (p, id) => p === profile && id === 'b')).status, 'found');
  assert.deepEqual(methods(), ['session.active_list', 'session.resume']);
  calls.length = 0;
  assert.equal(await s4api.answerClarify(client, card, 'A', () => true), 'resolved');
  assert.deepEqual(methods(), ['session.resume', 'clarify.respond']);
  // session ids are unique per profile only: the same id in two profiles is ambiguous without the profile
  {
    const dupCalls: string[] = [];
    const dup = { writeRpc: async (m: string, p: Record<string, unknown>) => {
      dupCalls.push(m);
      if (m === 'session.active_list') return { sessions: [{ id: 'dup', status: p.profile === 'p1' ? 'idle' : 'waiting' }] };
      throw Error(m);
    } } as unknown as s4api.InboxClient;
    for (const profiles of [['p1', 'p2'], ['p2', 'p1']]) {
      dupCalls.length = 0;
      assert.equal((await s4api.locatePrompt(dup, { kind: 'clarify', session_id: 'dup', request_id: 'q' }, profiles)).status, 'unknown');
      assert.deepEqual(dupCalls, ['session.active_list', 'session.active_list']);
    }
  }
  // the chat profile's sessions share the chat module's lease: an open ChatThread keeps its subscription
  {
    const chatCalls: string[] = [];
    const chatClient = { writeRpc: async (m: string, p: Record<string, unknown>) => {
      chatCalls.push(m);
      if (m === 'session.resume') return { session_id: 'x', subscription_id: 'sub-x', prompts: [question] };
      return m.endsWith('.respond') ? { status: 'resolved' } : {};
    } } as unknown as s4api.InboxClient & s4chat.ChatTransport;
    assert.equal(s4chat.chatProfile(), 'default');
    await s4chat.resumeChat(chatClient, 'x'); // the open ChatThread
    const chatCard = { ...card, profile: 'default', sessionId: 'x' };
    assert.equal(await s4api.answerClarify(chatClient, chatCard, 'A'), 'resolved');
    assert.deepEqual(chatCalls, ['session.resume', 'session.resume', 'clarify.respond']);
    await s4chat.detachChat(chatClient, 'x', 'sub-x'); // the ChatThread closes
    assert.equal(chatCalls.at(-1), 'session.detach');
    chatCalls.length = 0;
    assert.equal(await s4api.answerClarify(chatClient, chatCard, 'A'), 'resolved');
    assert.deepEqual(chatCalls, ['session.resume', 'clarify.respond', 'session.detach']);
    // held by an open Bot Chat: no lease is taken, nothing detached
    chatCalls.length = 0;
    assert.equal(await s4api.answerClarify(chatClient, chatCard, 'A', (p, id) => p === 'default' && id === 'x'), 'resolved');
    assert.deepEqual(chatCalls, ['session.resume', 'clarify.respond']);
    chatCalls.length = 0;
    await s4chat.detachChat(chatClient, 'x', 'sub-x'); // no count was left behind: this detaches at once
    assert.deepEqual(chatCalls, ['session.detach']);
  }
  const original = sessions.splice(0, 2);

  calls.length = 0;
  assert.equal(await s4api.answerClarify(client, { ...card, sessionId: 'stored' }, 'A'), 'resolved');
  assert.deepEqual(calls, [
    ['session.resume', { profile, session_id: 'stored', omit_messages: true }],
    ['clarify.respond', { profile, session_id: 'b', prompt_id: 'q', execution_generation: 5, answer: 'A' }],
    ['session.detach', { profile, session_id: 'b', subscription_id: 'sub-b' }],
  ]);
  calls.length = 0;
  assert.equal(await s4api.answerClarify(client, { ...card, requestId: 'gone' }, 'A'), 'already_resolved');
  assert.equal(await s4api.answerClarify(client, { ...card, generation: 4 }, 'A'), 'already_resolved');
  assert.equal(await s4api.answerApproval(client, { ...approved.card, generation: 0 }, 'once'), 'already_resolved');
  assert.deepEqual(methods(), Array(3).fill(['session.resume', 'session.detach']).flat());
  calls.length = 0;
  fail = 'clarify.respond';
  await assert.rejects(s4api.answerClarify(client, card, 'A'), /down/);
  assert.deepEqual(methods(), ['session.resume', 'clarify.respond', 'session.detach']);

  calls.length = 0;
  fail = '';
  sessions.push(...original);
  const live = await s4api.fetchWaiting(client, [profile], [], 42);
  assert.deepEqual(live.waiting, [{ profile, id: 'b' }, { profile, id: 'a' }]);
  assert.deepEqual(live.approvals, await s4api.fetchApprovals(client, [profile], [], 42));
  assert.equal(live.approvals[0].kind, 'approval');
  fail = 'approval.pending';
  const partial = await s4api.fetchWaiting(client, [profile, 'blocked']);
  assert.deepEqual(partial.checked, [profile]);
  assert.deepEqual(partial.failed, live.waiting);
  assert.ok(!methods().includes('session.resume'));

  const refreshed = { ...live, refreshedAt: 2 };
  const empty = { ...refreshed, approvals: [], waiting: [] };
  for (const prompt of [card, approved.card]) {
    assert.equal(s4api.resolvedElsewhere(prompt, 1, refreshed), false);
    assert.equal(s4api.resolvedElsewhere(prompt, 2, empty), false);
    assert.equal(s4api.resolvedElsewhere(prompt, 3, empty), false);
    assert.equal(s4api.resolvedElsewhere(prompt, 1, { ...empty, checked: [] }), false);
    assert.equal(s4api.resolvedElsewhere(prompt, 1, empty), true);
  }
  assert.equal(s4api.resolvedElsewhere(approved.card, 1, { ...partial, refreshedAt: 2 }), false);
  assert.equal(s4api.resolvedElsewhere(approved.card, 1, { ...refreshed, approvals: [] }), true);
}
// #156: an Inbox entry keeps both its profile and session id through to BotChat navigation.
{
  const entry = toEntries('haru', [{ session_id: 'side-1', job_id: 'j', job_name: '[bot:haru] 朝', delivered_at: 1, preview: 'p', unread: false, running: false }])[0];
  assert.equal(entry.profile, 'haru');
  assert.equal(entry.session_id, 'side-1');
  assert.equal(entry.bot, 'haru');
  assert.equal(entry.title, '朝');
}
console.log('push bot inbox S-4: ok');
