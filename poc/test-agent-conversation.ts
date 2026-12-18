// bun poc/test-agent-conversation.ts — #156 foundation: conversation identity, side-chat rows, branch titles,
// API profile forwarding and push deep-link resolution; no gateway or React Native.
import assert from 'node:assert/strict';
import * as A from '../src/features/chat/logic/api';
import {
  branchTitle, conversationDraftKey, conversationFromParams, conversationKey, conversationParams,
  conversationSubtitle, isCanonical, newDraftId, sameConversation, sideChatRows, snapshotTitle,
  type AgentConversation,
} from '../src/features/bots/conversation';
import {
  baselineSessionSeen, EMPTY_LOCAL, markSessionSeen, otherSideChatActivity,
} from '../src/hermes/bots/local-state';
import { resolvePushTarget } from '../src/hermes/push/deep-link';
import {
  clearSessionModelSwitch, setSessionModelSwitch, takeSessionModelSwitch,
} from '../src/features/chat/session-model-handoff';
import { mergeSideSearch, sideChatPreview, sideChatTitle, sideRowUnread } from '../src/features/bots/sidebar-logic';
import type { SessionSummary } from '../src/features/chat/logic/history';
import type { ProfileRow } from '../src/hermes/transport/client';

// --- conversation identity / params / draft keys ---
const main: AgentConversation = { kind: 'main', profile: 'haru' };
const session: AgentConversation = { kind: 'session', profile: 'haru', storedSessionId: 'sess-1' };
const draft: AgentConversation = { kind: 'draft', profile: 'haru', draftId: 'draft-1' };
for (const c of [main, session, draft] as const) {
  assert.deepEqual(conversationFromParams(conversationParams(c)), c);
  assert(sameConversation(c, conversationFromParams(conversationParams(c))));
}
assert.deepEqual(conversationParams(main), { profile: 'haru', sessionId: undefined, draftId: undefined });
assert.deepEqual(conversationParams(session), { profile: 'haru', sessionId: 'sess-1', draftId: undefined });
assert.deepEqual(conversationParams(draft), { profile: 'haru', sessionId: undefined, draftId: 'draft-1' });
assert.deepEqual(conversationFromParams({ profile: 'haru' }), main);
assert.deepEqual(conversationFromParams({ profile: 'haru', sessionId: 'sess-1', draftId: 'draft-1' }), session);
assert.equal(conversationFromParams({ profile: 'haru', sessionId: '', draftId: '' }).kind, 'main');
assert.equal(new Set([conversationKey(main), conversationKey(session), conversationKey(draft)]).size, 3);
assert(!sameConversation(session, { ...session, storedSessionId: 'sess-2' }));
assert(!sameConversation(draft, { ...draft, draftId: 'draft-2' }));
assert(!sameConversation(main, { kind: 'main', profile: 'yui' }));
assert(!sameConversation(session, draft));
assert.equal(conversationDraftKey(main), 'bot:haru');
assert.equal(conversationDraftKey(session), 'bot:haru:session:sess-1');
assert.equal(conversationDraftKey(draft), 'bot:haru:draft:draft-1');
const draftA = newDraftId(), draftB = newDraftId();
assert(typeof draftA === 'string' && draftA.length > 0);
assert.notEqual(draftA, draftB);
assert.notEqual(conversationDraftKey({ kind: 'draft', profile: 'haru', draftId: draftA }),
  conversationDraftKey({ kind: 'draft', profile: 'haru', draftId: draftB }));
// runtime session ids never participate in identity
assert.equal(conversationKey(session), conversationKey({ ...session }));

// --- sideChatRows ---
type Row = { id: string; title: string; source?: string; resolved_id?: string; session_id?: string };
const rows: Row[] = [
  { id: 'canon', title: 'main', source: 'gui' },
  { id: 'tip', title: 'main tip', source: 'gui' },
  { id: 'side', title: 'side', source: 'gui' },
  { id: 'cron', title: 'routine', source: 'cron' },
  { id: 'alias', title: 'side alias', source: 'gui', resolved_id: 'canon' },
  { id: 'rt', title: 'runtime alias', source: 'cli', session_id: 'canon' },
];
assert.deepEqual(sideChatRows(rows, ['canon', 'tip']).map((r) => r.id), ['side']);
assert.deepEqual(sideChatRows(rows, []).map((r) => r.id), ['canon', 'tip', 'side', 'alias', 'rt']);
const normalized = rows.map((r) => ({ id: r.id === 'alias' || r.id === 'rt' ? 'canon' : r.id, source: r.source ?? 'gui' }));
assert.deepEqual(sideChatRows(normalized, ['canon', 'tip']).map((r) => r.id), ['side']);

// --- branchTitle ---
assert.equal(branchTitle('  最初の案  \n二行目'), '最初の案');
assert.equal(branchTitle('\n\n  二行目だけ \n'), '二行目だけ');
assert.equal(branchTitle(''), '');
assert.equal(branchTitle('   \n  '), '');
assert.equal(branchTitle('あ'.repeat(40)), 'あ'.repeat(40));
assert.equal(branchTitle('あ'.repeat(41)), 'あ'.repeat(40) + '…');
assert.equal(branchTitle('x'.repeat(100)), 'x'.repeat(40) + '…');

// --- canonical helper ---
const botRow = {
  name: 'haru', path: 'haru',
  canonical_session: { id: 'c-id', resolved_id: 'c-tip', message_count: 3 },
} as ProfileRow;
assert.equal(isCanonical(botRow, 'c-id'), true);
assert.equal(isCanonical(botRow, 'c-tip'), true);
assert.equal(isCanonical(botRow, 'side'), false);
assert.equal(isCanonical(undefined, 'c-id'), false);

// --- header subtitle / snapshot title ---
assert.equal(conversationSubtitle(main, 'main title'), null);
assert.equal(conversationSubtitle(draft), '新しいサイドチャット');
assert.equal(conversationSubtitle(session, '  改善案  '), '改善案');
assert.equal(conversationSubtitle(session, ''), 'サイドチャット');
assert.equal(conversationSubtitle(session), 'サイドチャット');
assert.equal(snapshotTitle({ title: ' 上 ' }), '上');
assert.equal(snapshotTitle({ info: { title: '情報の題' } }), '情報の題');
assert.equal(snapshotTitle({ info: { title: ' ' } }), undefined);
assert.equal(snapshotTitle(null), undefined);

// --- side-chat badge (other chat unread or running) ---
const sideSession = { id: 's1', messageCount: 4 };
let badgeState = baselineSessionSeen(EMPTY_LOCAL, 'haru', [
  { id: 's1', messageCount: 4 },
  { id: 's2', messageCount: 2, running: false },
], 100);
assert.equal(otherSideChatActivity(badgeState, 'haru', [sideSession, { id: 's2', messageCount: 2 }]), false);
assert.equal(otherSideChatActivity(badgeState, 'haru', [sideSession, { id: 's2', messageCount: 2, running: true }]), true);
assert.equal(otherSideChatActivity(badgeState, 'haru', [sideSession, { id: 's2', messageCount: 2, running: true }], 's2'), false);
assert.equal(otherSideChatActivity(badgeState, 'haru', [{ id: 's1', messageCount: 5 }, { id: 's2', messageCount: 2 }], undefined), true);
assert.equal(otherSideChatActivity(badgeState, 'haru', [{ id: 's1', messageCount: 5 }, { id: 's2', messageCount: 2 }], 's1'), false);
badgeState = markSessionSeen(badgeState, 'haru', 's1', 5, 200);
assert.equal(otherSideChatActivity(badgeState, 'haru', [{ id: 's1', messageCount: 5 }, { id: 's2', messageCount: 2 }]), false);
assert.equal(otherSideChatActivity(badgeState, 'other', [{ id: 's1', messageCount: 5 }, { id: 's2', messageCount: 2 }]), false);

// --- push deep links ---
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'haru', session_id: 'c-id' }, [botRow]),
  { screen: 'BotChat', params: { profile: 'haru' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'haru', session_id: 'side-1' }, [botRow]),
  { screen: 'BotChat', params: { profile: 'haru', sessionId: 'side-1' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'haru', session_id: 'side-1' }),
  { screen: 'BotChat', params: { profile: 'haru', sessionId: 'side-1' } });
assert.deepEqual(resolvePushTarget({ kind: 'reply', profile: 'default', session_id: 'side-1' }, [botRow]),
  { screen: 'BotChat', params: { profile: 'default', sessionId: 'side-1' } });

// --- sidebar rows / search merge ---
const summary = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, title: '', preview: '', startedAt: 0, lastActive: 0, messageCount: 0, pinned: false, archived: null,
  running: false, model: '', source: 'gui', cwd: '', gitRepoRoot: '', gitBranch: '', ...extra,
});
assert.equal(sideChatTitle(summary('t', { title: ' 題 ' })), '題');
assert.equal(sideChatTitle(summary('t', { preview: ' プレビュー ' })), 'プレビュー');
assert.equal(sideChatTitle(summary('t')), '新しいサイドチャット');
assert.equal(sideChatPreview(summary('t', { title: '題', preview: '題' })), '');
assert.equal(sideChatPreview(summary('t', { title: '題', preview: '中身' })), '中身');
assert.equal(sideChatPreview(summary('t')), '');
{
  let seen = baselineSessionSeen(EMPTY_LOCAL, 'haru', [{ id: 's1', messageCount: 4 }, { id: 's2', messageCount: 2 }], 100);
  assert.equal(sideRowUnread(seen, 'haru', { id: 's1', messageCount: 4 }), false);
  assert.equal(sideRowUnread(seen, 'haru', { id: 's1', messageCount: 5 }), true);
  assert.equal(sideRowUnread(seen, 'haru', { id: 's1', messageCount: 5 }, 's1'), false);
  assert.equal(sideRowUnread(seen, 'haru', { id: 's1', messageCount: 5 }, 's2'), true);
  assert.equal(sideRowUnread(seen, 'other', { id: 's1', messageCount: 5 }), false);
  seen = markSessionSeen(seen, 'haru', 's1', 5, 200);
  assert.equal(sideRowUnread(seen, 'haru', { id: 's1', messageCount: 5 }), false);
}
{
  const activeRows = [
    summary('local-hit', { title: 'Alpha', preview: 'first' }),
    summary('by-preview', { title: 'Other', preview: 'contains alpha inside' }),
    summary('miss', { title: 'Beta', preview: 'gamma' }),
    summary('canon', { title: 'Alpha canon' }),
    summary('cron', { title: 'Alpha cron', source: 'cron' }),
  ];
  const serverRows = [
    summary('canon', { title: 'Alpha canon' }),
    summary('tip', { title: 'Alpha tip' }),
    summary('local-hit', { title: 'Alpha', preview: 'dup' }),
    summary('server-hit', { title: 'Remote', preview: 'alpha match', archived: true }),
    summary('server-active', { title: 'Alpha live', archived: false }),
    summary('cron', { title: 'Alpha cron', source: 'cron' }),
  ];
  const canonical = ['canon', 'tip'];
  assert.deepEqual(mergeSideSearch(activeRows, serverRows, canonical, '  '), []);
  assert.deepEqual(mergeSideSearch(activeRows, serverRows, canonical, 'ALPHA')
    .map((h) => [h.row.id, h.archived, !!h.main]), [
    ['canon', false, true], // canonical ids collapse into one main hit, listed first
    ['local-hit', false, false],
    ['by-preview', false, false],
    ['server-hit', true, false],
    ['server-active', false, false],
  ]);
  // main is also recognised via lineageRoot (a compressed main chat); without canonical ids it is a side hit
  assert.deepEqual(mergeSideSearch([], [summary('canon-v3', { lineageRoot: 'canon' })], canonical, 'x')
    .map((h) => [h.row.id, !!h.main]), [['canon-v3', true]]);
  // ...and its local title match (stale canonical list) is not duplicated as a side chat
  assert.deepEqual(mergeSideSearch([summary('canon-v3', { title: 'x' })], [summary('canon-v3', { lineageRoot: 'canon' })], canonical, 'x')
    .map((h) => [h.row.id, !!h.main]), [['canon-v3', true]]);
  assert.deepEqual(mergeSideSearch([], [summary('canon')], [], 'x').map((h) => [h.row.id, !!h.main]), [['canon', false]]);
  // cron runs stay excluded even when their id matches a canonical id
  assert.deepEqual(mergeSideSearch([], [summary('canon', { source: 'cron' })], canonical, 'x'), []);
  // local/server duplicate keeps the active local row, not the archived server one
  assert.deepEqual(mergeSideSearch([summary('side', { title: 'x' })], [summary('side', { title: 'x', archived: true })], canonical, 'x')
    .map((h) => [h.row.id, h.archived]), [['side', false]]);
  assert.deepEqual(mergeSideSearch(activeRows, [], canonical, 'not found'), []);
  assert.deepEqual(mergeSideSearch([], [], canonical, 'x'), []);
}

// --- API profile forwarding ---
type Rec =
  | { kind: 'http'; path: string }
  | { kind: 'rpc'; method: string; params: Record<string, unknown> };
function transport(opts: {
  http?: (path: string) => unknown;
  rpc?: (method: string, params: Record<string, unknown>) => unknown;
} = {}) {
  const calls: Rec[] = [];
  const t = {
    async requestJson(path: string) {
      calls.push({ kind: 'http', path });
      if (opts.http) return opts.http(path);
      if (path.includes('/api/sessions/search')) return { results: [] };
      if (path.includes('/mutation-snapshot')) return { runtime_revision: 5, runtime_generation: 2 };
      if (path.includes('/timeline')) return { entries: [], pagination: { has_more: false, next_cursor: null } };
      if (path.includes('/messages/around')) return { messages: [] };
      if (path.includes('/api/sessions')) return { sessions: [], total: 0 };
      return {};
    },
    async readRpc(method: string, params: Record<string, unknown>) {
      calls.push({ kind: 'rpc', method, params });
      if (opts.rpc) return opts.rpc(method, params);
      if (method === 'session.list') return { sessions: [] };
      if (method === 'session.transcript') return { rows: [], next_cursor: null };
      return {};
    },
    async writeRpc(method: string, params: Record<string, unknown>) {
      calls.push({ kind: 'rpc', method, params });
      if (opts.rpc) return opts.rpc(method, params);
      if (method === 'session.create') return { session_id: 'runtime', stored_session_id: 'stored', revision: 1 };
      if (method === 'session.mutate') return { branched_session_id: 'child', revision: 5 };
      return { status: 'resolved' };
    },
  } as unknown as A.ChatTransport;
  return { t, calls };
}
const P = 'work-bot';
const rpcParams = (calls: Rec[], method: string) => {
  const hit = calls.find((c): c is Extract<Rec, { kind: 'rpc' }> => c.kind === 'rpc' && c.method === method);
  assert(hit, `missing RPC ${method}`);
  return hit.params;
};
const httpUrl = (calls: Rec[], part: string) => {
  const hit = calls.find((c): c is Extract<Rec, { kind: 'http' }> => c.kind === 'http' && c.path.includes(part));
  assert(hit, `missing HTTP ${part}`);
  return new URL(hit.path, 'https://gw.test');
};
const mutation = (calls: Rec[], index: number) => {
  const hits = calls.filter((c): c is Extract<Rec, { kind: 'rpc' }> => c.kind === 'rpc' && c.method === 'session.mutate');
  const hit = hits[index];
  assert(hit, `missing mutation ${index}`);
  const { request_id, ...rest } = hit.params;
  assert(typeof request_id === 'string' && request_id.length > 0);
  return rest;
};

{
  const { t, calls } = transport({ http: () => ({ sessions: [{ id: 's1', title: 'A' }], total: 1 }) });
  const res = await A.listSessions(t, { size: 10 }, P);
  assert.equal(res.rows[0].id, 's1');
  assert.equal(res.rows[0].running, false);
  const url = httpUrl(calls, '/api/sessions?');
  assert.equal(url.pathname, '/api/sessions');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    limit: '10', offset: '0', archived: 'exclude', order: 'recent', exclude_sources: 'cron', profile: P,
  });
  assert.deepEqual(rpcParams(calls, 'session.list'), { profile: P, scope: 'live', limit: 200, include_hidden: true });

  const path = new URL(A.sessionsPath(true, 1, 0, P), 'https://gw.test');
  assert.equal(path.searchParams.get('profile'), P);

  const def = transport();
  await A.listSessions(def.t);
  assert.equal(httpUrl(def.calls, '/api/sessions?').searchParams.get('profile'), 'default');
  assert.equal(rpcParams(def.calls, 'session.list').profile, 'default');

  const live = transport();
  await A.liveRunning(live.t, P);
  assert.deepEqual(rpcParams(live.calls, 'session.list'), { profile: P, scope: 'live', limit: 200, include_hidden: true });
}
{
  const { t, calls } = transport({
    http: () => { throw Error('No HTTP session'); },
    rpc: (method) => method === 'session.list' ? { sessions: [{ id: 'live', session_id: 'live', archived: false, title: 'L' }] } : {},
  });
  const res = await A.listSessions(t, {}, P);
  assert.equal(res.rows[0].id, 'live');
  assert.deepEqual(rpcParams(calls, 'session.list'), { profile: P, scope: 'live', limit: 50, picker: true });
}
{
  const { t, calls } = transport({ http: () => ({ results: [{ id: 'hit', title: 'h' }] }) });
  const hits = await A.searchSessions(t, ' A&B ', P);
  assert.equal(hits[0].id, 'hit');
  const url = httpUrl(calls, '/api/sessions/search');
  assert.equal(url.searchParams.get('q'), 'A&B');
  assert.equal(url.searchParams.get('limit'), '100');
  assert.equal(url.searchParams.get('profile'), P);

  const def = transport({ http: () => ({ results: [] }) });
  await A.searchSessions(def.t, 'x');
  assert.equal(httpUrl(def.calls, '/api/sessions/search').searchParams.get('profile'), 'default');

  const fb = transport({
    http: () => { throw Error('No HTTP session'); },
    rpc: (method) => method === 'session.list'
      ? { sessions: [{ id: 'x', session_id: 'x', title: 'TITLE 42', preview: '' }] } : {},
  });
  assert.deepEqual((await A.searchSessions(fb.t, 'TITLE', P)).map((r) => r.id), ['x']);
  assert.deepEqual(rpcParams(fb.calls, 'session.list'), { profile: P, scope: 'live', limit: 50, picker: true });
}
{
  const { t, calls } = transport();
  await A.searchTimeline(t, 's1', 'hello', P);
  let url = httpUrl(calls, '/api/sessions/s1/timeline');
  assert.equal(url.searchParams.get('profile'), P);
  assert.equal(url.searchParams.get('limit'), '500');
  await A.messagesAround(t, 's1', { row_id: 17, preview: 'p', timestamp: 1 }, P);
  url = httpUrl(calls, '/api/sessions/s1/messages/around');
  assert.equal(url.searchParams.get('profile'), P);
  assert.equal(url.searchParams.get('row_id'), '17');

  const def = transport();
  await A.searchTimeline(def.t, 's1', 'x');
  assert.equal(httpUrl(def.calls, '/api/sessions/s1/timeline').searchParams.get('profile'), 'default');
}
{
  const { t, calls } = transport();
  await A.createChat(t, { profile: P, model: 'm', provider: 'pr', reasoning: 'high', title: '題' });
  assert.deepEqual(rpcParams(calls, 'session.create'), {
    profile: P, source: 'gui', model: 'm', provider: 'pr', reasoning: 'high', title: '題',
  });
  const noTitle = transport();
  await A.createChat(noTitle.t, { profile: P });
  assert.deepEqual(rpcParams(noTitle.calls, 'session.create'), { profile: P, source: 'gui' });
  assert(!('title' in rpcParams(noTitle.calls, 'session.create')));
  const def = transport();
  await A.createChat(def.t, { model: 'm' });
  assert.deepEqual(rpcParams(def.calls, 'session.create'), { profile: 'default', source: 'gui', model: 'm' });
}
{
  const { t, calls } = transport();
  await A.loadTranscript(t, 's1', 'cur', P);
  assert.deepEqual(rpcParams(calls, 'session.transcript'), {
    profile: P, session_id: 's1', cursor: 'cur', limit: 50, order: 'latest',
  });
  const def = transport();
  await A.loadTranscript(def.t, 's1');
  assert.equal(rpcParams(def.calls, 'session.transcript').profile, 'default');
}
{
  const { t, calls } = transport();
  assert.equal(await A.branchSession(t, 's1', 12, { revision: 3, generation: 4 }, P, ' 改善案 '), 'child');
  assert.deepEqual(mutation(calls, 0), {
    session_id: 's1', profile: P, operation: 'branch',
    payload: { through_message_id: 12, title: '改善案' }, expected_revision: 3, expected_generation: 4,
  });
  const noTitle = transport();
  await A.branchSession(noTitle.t, 's1', 12, { revision: 3, generation: 4 }, P);
  assert.deepEqual(mutation(noTitle.calls, 0).payload, { through_message_id: 12 });
  const def = transport();
  await A.branchSession(def.t, 's1', 12, { revision: 3, generation: 4 });
  assert.equal(mutation(def.calls, 0).profile, 'default');
}
{
  const { t, calls } = transport();
  await A.renameSession(t, 's1', '新題', { revision: 3 }, P);
  assert.deepEqual(mutation(calls, 0), {
    session_id: 's1', profile: P, operation: 'rename', payload: { title: '新題' }, expected_revision: 3,
  });
  await A.setPinned(t, 's1', true, { revision: 4 }, P);
  assert.deepEqual(mutation(calls, 1), {
    session_id: 's1', profile: P, operation: 'sidebar', payload: { pinned: true }, expected_revision: 4,
  });
  await A.setArchived(t, 's1', true, { revision: 5 }, P);
  assert.deepEqual(mutation(calls, 2), {
    session_id: 's1', profile: P, operation: 'archive', payload: { archived: true }, expected_revision: 5,
  });
  await A.deleteSession(t, 's1', { revision: 6, generation: 2 }, P);
  assert.deepEqual(mutation(calls, 3), {
    session_id: 's1', profile: P, operation: 'delete', payload: {}, expected_revision: 6, expected_generation: 2,
  });
  const def = transport();
  await A.renameSession(def.t, 's1', 't', { revision: 1 });
  assert.equal(mutation(def.calls, 0).profile, 'default');
}
{
  const { t, calls } = transport();
  await A.interrupt(t, 's1', 4, P);
  assert.deepEqual(rpcParams(calls, 'session.interrupt'), { profile: P, session_id: 's1', execution_generation: 4 });
  await A.respondApproval(t, 's1', 4, 'p1', 'once', P);
  assert.deepEqual(rpcParams(calls, 'approval.respond'), {
    profile: P, session_id: 's1', execution_generation: 4, prompt_id: 'p1', choice: 'once',
  });
  await A.respondClarify(t, 's1', 4, 'p1', '回答', P);
  assert.deepEqual(rpcParams(calls, 'clarify.respond'), {
    profile: P, session_id: 's1', execution_generation: 4, prompt_id: 'p1', answer: '回答',
  });
  const def = transport();
  await A.interrupt(def.t, 's1', 1);
  await A.respondApproval(def.t, 's1', 1, 'p', 'deny');
  await A.respondClarify(def.t, 's1', 1, 'p', 'a');
  assert.equal(rpcParams(def.calls, 'session.interrupt').profile, 'default');
  assert.equal(rpcParams(def.calls, 'approval.respond').profile, 'default');
  assert.equal(rpcParams(def.calls, 'clarify.respond').profile, 'default');
}
// --- session model handoff: consumed once, clearable so a switch cannot leak to another conversation ---
{
  let picked = '';
  const switchModel = async (model: string, provider: string) => { picked = `${model}/${provider}`; return true; };
  setSessionModelSwitch(switchModel);
  assert.equal(takeSessionModelSwitch(), switchModel);
  assert.equal(takeSessionModelSwitch(), null);
  setSessionModelSwitch(switchModel);
  const taken = takeSessionModelSwitch();
  assert(taken);
  assert.equal(await taken('m1', 'p1'), true);
  assert.equal(picked, 'm1/p1');
  assert.equal(takeSessionModelSwitch(), null);
  setSessionModelSwitch(switchModel);
  clearSessionModelSwitch();
  assert.equal(takeSessionModelSwitch(), null);
}
console.log('agent conversation foundation: all assertions passed');

// --- subscription leases (#156 review): main/side/draft acquisitions share one registry ---
{
  const calls: { m: string; p: Record<string, unknown> }[] = [];
  const t = {
    async writeRpc(method: string, params: Record<string, unknown>) {
      calls.push({ m: method, p: params });
      if (method === 'session.resume' || method === 'session.create')
        return { session_id: 'rt', stored_session_id: 'st', subscription_id: 'sub-1', revision: 1, execution_generation: 0 };
      if (method === 'session.detach') return {};
      throw Error('unexpected ' + method);
    },
    async readRpc() { throw Error('unused'); },
    async requestJson() { throw Error('unused'); },
    async requestHttp() { throw Error('unused'); },
    async getSnapshot() { return {}; },
  } as unknown as A.ChatTransport;
  // BotConversation's canonical main chat: openCanonicalChat talks to the socket directly, then registers its lease.
  const snap = await t.writeRpc<{ session_id: string; subscription_id?: string }>('session.resume', { session_id: 'canon', profile: P });
  A.retainChatLease(t, snap.subscription_id);
  // Long-press snapshot: resumeChat (+1) then detachChat (-1) must leave the canonical holder subscribed.
  const fresh = await A.readChatSnapshot(t, 'canon', P);
  assert.equal(fresh.subscription_id, 'sub-1');
  assert.equal(calls.filter((c) => c.m === 'session.detach').length, 0, 'readChatSnapshot must not kill the main lease');
  // A second holder on the same default-profile session reuses the same subscription id.
  await A.resumeChat(t, 'canon', P); // count 2
  await A.detachChat(t, 'rt', 'sub-1', P); // 2 → 1: still held
  assert.equal(calls.filter((c) => c.m === 'session.detach').length, 0);
  await A.detachChat(t, 'rt', 'sub-1', P); // 1 → 0: last release detaches once
  assert.equal(calls.filter((c) => c.m === 'session.detach').length, 1);
  assert.deepEqual(calls.filter((c) => c.m === 'session.detach')[0].p, { session_id: 'rt', subscription_id: 'sub-1', profile: P });
}
{
  // Draft first send: createChat's lease + the in-flight extra lease survive the screen's release until submit ends.
  const calls: { m: string; p: Record<string, unknown> }[] = [];
  const t = {
    async writeRpc(method: string, params: Record<string, unknown>) {
      calls.push({ m: method, p: params });
      if (method === 'session.create') return { session_id: 'rt-draft', stored_session_id: 'st-draft', subscription_id: 'sub-draft', revision: 1 };
      if (method === 'session.detach') return {};
      throw Error('unexpected ' + method);
    },
    async readRpc() { throw Error('unused'); },
    async requestJson() { throw Error('unused'); },
    async requestHttp() { throw Error('unused'); },
    async getSnapshot() { return {}; },
  } as unknown as A.ChatTransport;
  const snap = await A.createChat(t, { profile: P });
  A.retainChatLease(t, snap.subscription_id); // in-flight submission's extra lease
  // The screen switched away during session.create: its cleanup releases the adopted acquisition (count 2 → 1).
  await A.detachChat(t, 'rt-draft', 'sub-draft', P);
  assert.equal(calls.filter((c) => c.m === 'session.detach').length, 0);
  // The submission completes and releases its own lease (1 → 0): one detach.
  await A.detachChat(t, 'rt-draft', 'sub-draft', P);
  assert.equal(calls.filter((c) => c.m === 'session.detach').length, 1);
}

// --- single-session archived lookup (external opens) ---
{
  const requests: string[] = [];
  const transport = (handler: (path: string) => unknown) => ({
    async requestJson(path: string) { requests.push(path); return handler(path); },
  } as unknown as A.ChatTransport);
  assert.equal(await A.sessionArchived(transport(() => ({ archived: true })), 's 1', P), true);
  assert.equal(new URL(requests.at(-1)!, 'https://gw.test').pathname, '/api/sessions/s%201');
  assert.equal(new URL(requests.at(-1)!, 'https://gw.test').searchParams.get('profile'), P);
  assert.equal(await A.sessionArchived(transport(() => ({ archived: 1 })), 's1', P), true);
  assert.equal(await A.sessionArchived(transport(() => ({ archived: 0 })), 's1', P), false);
  assert.equal(await A.sessionArchived(transport(() => ({ archived: false })), 's1', P), false);
  assert.equal(await A.sessionArchived(transport(() => ({})), 's1', P), null);
  assert.equal(await A.sessionArchived(transport(() => { throw Error('No HTTP session'); }), 's1', P), null);
  assert.equal(await A.sessionArchived(transport(() => { throw Object.assign(Error('HTTP 404'), { status: 404 }); }), 's1', P), null);
  await assert.rejects(A.sessionArchived(transport(() => { throw Error('HTTP 500'); }), 's1', P), /HTTP 500/);
  await A.sessionArchived(transport(() => ({ archived: false })), 's1');
  assert.equal(new URL(requests.at(-1)!, 'https://gw.test').searchParams.get('profile'), 'default');
}
console.log('agent conversation foundation: lease, archive-lookup and profile assertions passed');
