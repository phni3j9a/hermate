// bun poc/test-agent-search.ts — Agent / Hub search corpus: hidden filtering, main vs side classification,
// cron exclusion, default profile, per-profile failure tolerance and dedupe.
import assert from 'node:assert/strict';
import type { ChatTransport } from '../src/features/chat/logic/api';
import { normalizeHttpSession, type SessionSummary } from '../src/features/chat/logic/history';
import { classifyChatHits, isCronSession, matchAgents, matchGroups, searchAgents } from '../src/features/bots/search-logic';
import { searchAgentChats } from '../src/features/bots/search-messages';
import type { ProfileRow } from '../src/hermes/transport/client';
import type { Room } from '../src/hermes/vendor/gateway-contract.generated';

const profile = (name: string, extra: Partial<ProfileRow> = {}): ProfileRow => ({
  name, path: name, display_name: name, description: `${name} tag`, is_default: name === 'default',
  canonical_session: { id: `${name}-main`, resolved_id: `${name}-main-tip`, message_count: 2 },
  ...extra,
});
const hidden = profile('secret', { ui_meta: { 'hermes-bots': { hidden: true } } });
const profiles = [profile('default'), hidden, profile('haru', { ui_meta: { 'hermes-bots': { title: 'ハル' } } })];
const agents = searchAgents(profiles);
assert.deepEqual(agents.map((a) => a.row.name), ['default', 'haru']); // default included, hidden excluded
assert.equal(agents[0].canonical.includes('default-main-tip'), true);
assert.equal(agents[1].name, 'ハル');

// Agent / group name matching uses the same visible Agents.
assert.deepEqual(matchAgents(agents, 'ハル').map((a) => a.row.name), ['haru']);
assert.deepEqual(matchAgents(agents, 'secret'), []); // hidden filtered
assert.deepEqual(matchAgents(agents, '  '), []);
const rooms = [
  { room_id: 'r1', name: '月面会議', members: [{ display_name: 'ハル', profile: 'haru' }, { profile: 'default' }] },
  { room_id: 'r2', name: '別件', members: [{ profile: 'other' }] },
] as unknown as Room[];
assert.deepEqual(matchGroups(rooms, '月面').map((r) => r.room_id), ['r1']);
assert.deepEqual(matchGroups(rooms, 'default').map((r) => r.room_id), ['r1']);
assert.deepEqual(matchGroups(rooms, 'zzz'), []);

const row = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, title: '', preview: '', startedAt: 0, lastActive: 0, messageCount: 0, pinned: false, archived: null,
  running: false, model: '', source: 'gui', cwd: '', gitRepoRoot: '', gitBranch: '', ...extra,
});

// canonical → main, other sessions → side with sessionId, archived flagged, cron excluded, hidden ignored, dedupe.
const classified = classifyChatHits(agents, {
  default: [
    row('default-main', { title: 'メイン', lastActive: 500 }),
    row('default-main-tip', { title: 'メイン（重複）', lastActive: 900 }), // same canonical id via resolved_id
    row('default-side', { title: 'サイド', lastActive: 800 }),
    row('default-side', { title: 'サイド重複', lastActive: 100 }),
    row('default-archived', { title: 'アーカイブ', archived: true, lastActive: 600 }),
    row('default-cron', { title: 'ルーティン', source: 'CRON', lastActive: 999 }),
  ],
  haru: [
    row('haru-main', { title: 'ハルメイン', lastActive: 300 }),
    row('haru-side', { title: 'ハルサイド', lastActive: 700 }),
  ],
  secret: [row('secret-side', { title: '非表示', lastActive: 999 })],
});
assert.deepEqual(classified.map((h) => [h.key, h.kind, h.sessionId, h.row.id, h.archived]), [
  ['default:side:default-side', 'side', 'default-side', 'default-side', false],
  ['haru:side:haru-side', 'side', 'haru-side', 'haru-side', false],
  ['default:side:default-archived', 'side', 'default-archived', 'default-archived', true],
  ['default:main', 'main', undefined, 'default-main', false],
  ['haru:main', 'main', undefined, 'haru-main', false],
]);
// A main chat compressed elsewhere (stale profiles) answers with a new id whose lineage root is canonical.
const compressed = classifyChatHits(agents, { default: [normalizeHttpSession({ id: 'default-main-v3', lineage_root: 'default-main', title: '圧縮後' })] });
assert.deepEqual(compressed.map((h) => [h.key, h.kind, h.sessionId]), [['default:main', 'main', undefined]]);
// A profile named like an Object.prototype member whose search failed is just missing.
assert.deepEqual(classifyChatHits(searchAgents([profile('constructor')]), Object.create(null)), []);
assert.equal(isCronSession(row('x', { source: ' cron ' })), true);
assert.equal(isCronSession(row('x', { source: 'gui' })), false);

// Per-profile fan-out: default and every non-hidden Agent are queried, one failed profile does not hide others.
const calls: string[] = [];
const t = {
  async requestJson(path: string) {
    const url = new URL(path, 'https://gw.test');
    calls.push(url.pathname + '?' + url.searchParams.toString());
    assert.equal(url.pathname, '/api/sessions/search');
    const p = url.searchParams.get('profile');
    if (p === 'haru') throw Error('boom');
    if (p === 'default') return { results: [
      { id: 'default-main', title: '月のメイン', last_active: 100 },
      { id: 'default-side', title: '月のサイド', last_active: 200 },
      { id: 'default-cron', title: '月のルーティン', source: 'cron', last_active: 300 },
    ] };
    return { results: [] };
  },
  async readRpc() { return { sessions: [] }; },
} as unknown as ChatTransport;
const out = await searchAgentChats(t, agents, ' 月 ', () => true);
assert.equal(out.failed, true);
assert.deepEqual(out.hits.map((h) => [h.agent.row.name, h.kind, h.sessionId, h.row.title]), [
  ['default', 'side', 'default-side', '月のサイド'],
  ['default', 'main', undefined, '月のメイン'],
]);
assert(!calls.some((c) => c.includes('profile=secret')), 'hidden Agent was not queried');
assert(calls.some((c) => c.includes('profile=default')));
assert(calls.some((c) => c.includes('profile=haru')));
assert(calls.every((c) => c.includes('q=%E6%9C%88')));
assert(calls.every((c) => c.includes('exclude_sources=cron')), 'cron runs excluded before the limit');

// Archived side chats from the server are kept and flagged for read-only opening.
const archived = normalizeHttpSession({ id: 'old-side', title: '古いサイド', archived: true, source: 'gui', last_active: 50 });
const archivedOut = await searchAgentChats({
  async requestJson() { return { results: [{ id: 'old-side', title: '古いサイド', archived: true, source: 'gui', last_active: 50 }] }; },
  async readRpc() { return { sessions: [] }; },
} as unknown as ChatTransport, agents, '古い', () => true);
const archivedHit = archivedOut.hits.find((h) => h.agent.row.name === 'default' && h.row.id === archived.id);
assert(archivedHit);
assert.equal(archivedHit.kind, 'side');
assert.equal(archivedHit.archived, true);

// Blank queries and cancelled searches do nothing.
assert.deepEqual(await searchAgentChats(t, agents, '   '), { hits: [], failed: false });
assert.deepEqual(await searchAgentChats(t, agents, '月', () => false), { hits: [], failed: false });

console.log('OK: Agent 検索の対象・分類・失敗耐性');
