// bun poc/test-home-side-chats.ts — #176 home L-tree selection, read marks, fetch/fallback, openSidebar param,
// displayed-profile helper and demo backend end-to-end; no device or gateway.
import assert from 'node:assert/strict';
import { HermesClient } from '../src/hermes/transport/client';
import { DemoBackend } from '../src/hermes/demo/backend';
import type { ChatTransport } from '../src/features/chat/logic/api';
import type { SessionSummary } from '../src/features/chat/logic/history';
import type { ProfileRow } from '../src/hermes/transport/client';
import { canonicalIds } from '../src/hermes/bots/roster';
import {
  baselineSessionSeen, EMPTY_LOCAL, markSessionSeen, sessionUnread, unreadCount,
} from '../src/hermes/bots/local-state';
import {
  HOME_SIDE_CHAT_LIMIT, homeSideChatCandidates, homeSideChatProfiles, openSidebarRequest, selectHomeSideChats,
  sideRowUnread,
} from '../src/features/bots/sidebar-logic';
import {
  fetchHomeSideChats, HOME_SIDE_CHAT_CONCURRENCY, HOME_SIDE_CHAT_FETCH, runPool, toHomeSideChats,
} from '../src/features/bots/home-side-chats';

const row = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, title: '', preview: '', startedAt: 0, lastActive: 0, messageCount: 0, pinned: false, archived: false,
  running: false, model: '', source: 'gui', cwd: '', gitRepoRoot: '', gitBranch: '', ...extra,
});
const profile = (name: string, extra: Partial<ProfileRow> = {}): ProfileRow => ({ name, path: name, ...extra });

// --- pure selection: main (id/resolved_id/session_id) / cron / archived excluded, deduped, lastActive desc, max 2.
{
  const canonical = ['main-id', 'main-resolved', 'main-session'];
  const rows: SessionSummary[] = [
    row('main-id', { lastActive: 9999 }),
    { ...row('alias-resolved', { lastActive: 9998 }), resolved_id: 'main-resolved' },
    { ...row('alias-session', { lastActive: 9997 }), session_id: 'main-session' },
    row('cron-1', { lastActive: 9996, source: 'CRON' }),
    row('archived-1', { lastActive: 9995, archived: true }),
    row('pinned-old', { lastActive: 100, pinned: true }),
    row('newest', { lastActive: 500, title: '最新' }),
    row('second', { lastActive: 400, title: '古い重複' }),
    row('second', { lastActive: 450, title: '新しい重複' }),
    row('third', { lastActive: 300 }),
  ];
  const selected = selectHomeSideChats(rows, canonical);
  assert.equal(HOME_SIDE_CHAT_LIMIT, 2);
  assert.deepEqual(selected.rows.map((r) => r.id), ['newest', 'second']);
  assert.equal(selected.rows[1].title, '新しい重複');
  assert.equal(selected.hasMore, true);
  assert.deepEqual(homeSideChatCandidates(rows, canonical).map((r) => r.id), ['newest', 'second', 'third', 'pinned-old']);
  // pinned never reorders the tree; archived null (unknown) stays eligible, archived true never does.
  const unknown = selectHomeSideChats([
    row('a', { lastActive: 10, archived: true }),
    row('b', { lastActive: 5, archived: null }),
    row('c', { lastActive: 4 }),
  ], ['main']);
  assert.deepEqual(unknown.rows.map((r) => r.id), ['b', 'c']);
  assert.equal(unknown.hasMore, false);
  // running map overrides the row's flag for the picked rows only.
  const live = selectHomeSideChats([row('a', { lastActive: 2 }), row('b', { lastActive: 1 })], [], {
    running: new Map([['a', true]]),
  });
  assert.equal(live.rows[0].running, true);
  assert.equal(live.rows[1].running, false);
  // hasMore: more than 2 remain, or exactly 2 remain while the server reports another page.
  const two = [row('a', { lastActive: 2 }), row('b', { lastActive: 1 })];
  assert.equal(selectHomeSideChats(two, []).hasMore, false);
  assert.equal(selectHomeSideChats(two, [], { hasMore: true }).hasMore, true);
  assert.equal(selectHomeSideChats([...two, row('c')], [], { hasMore: false }).hasMore, true);
}

// --- title fallback + unread via sideRowUnread/baseline (and no effect on the Agent's canonical unread).
{
  const rows = [
    row('s1', { lastActive: 3, title: '  ', preview: 'プレビュー', messageCount: 4 }),
    row('s2', { lastActive: 2, title: '', preview: '', messageCount: 2 }),
    row('s3', { lastActive: 1, title: '非表示の3件目', messageCount: 1 }),
  ];
  let local = baselineSessionSeen(EMPTY_LOCAL, 'p', rows, 100);
  assert.equal(unreadCount(local, profile('p', { canonical_session: { message_count: 99 } as never })), 0);
  const selected = selectHomeSideChats(rows, ['main']);
  const view = toHomeSideChats(selected, local, 'p');
  assert.deepEqual(view, {
    rows: [
      { id: 's1', title: 'プレビュー', running: false, unread: false },
      { id: 's2', title: '新しいサイドチャット', running: false, unread: false },
    ],
    hasMore: true,
  });
  const grown = rows.map((r) => (r.id === 's1' ? { ...r, messageCount: 6 } : r));
  const grownView = toHomeSideChats(selectHomeSideChats(grown, ['main']), local, 'p');
  assert.equal(grownView.rows[0].unread, true);
  assert.equal(sideRowUnread(local, 'p', grown[0]), true);
  local = markSessionSeen(local, 'p', 's1', 6, 200);
  assert.equal(toHomeSideChats(selectHomeSideChats(grown, ['main']), local, 'p').rows[0].unread, false);
  // The baseline covers every observed side chat (s3 too), so old messages never turn unread when it enters top 2.
  assert.equal(sessionUnread(local, 'p', { id: 's3', messageCount: 1 }), 0);
  assert.equal(local.seen.p, undefined);
}

// --- openSidebar param is one-shot (open + consume), then clears.
assert.deepEqual(openSidebarRequest({}), { open: false, consume: false });
assert.deepEqual(openSidebarRequest({ openSidebar: true }), { open: true, consume: true });
assert.deepEqual(openSidebarRequest({ openSidebar: false }), { open: false, consume: true });

// --- displayed profiles: expanded visible sections only, lone 未分類 always open, hidden excluded.
{
  const roster = {
    sections: [
      { key: 'fav', bots: [{ row: profile('fav') }] },
      { key: 'sec:work', bots: [{ row: profile('work-a') }, { row: profile('work-b') }] },
      { key: 'none', bots: [{ row: profile('none-a') }, { row: profile('sneaky-hidden') }] },
    ],
    hidden: [{ row: profile('hidden') }, { row: profile('sneaky-hidden') }],
  };
  assert.deepEqual(homeSideChatProfiles(roster, { 'sec:work': true }).map((r) => r.name), ['fav', 'none-a']);
  assert.deepEqual(homeSideChatProfiles(roster, {}).map((r) => r.name), ['fav', 'work-a', 'work-b', 'none-a']);
  const lone = { sections: [{ key: 'none', bots: [{ row: profile('only') }] }], hidden: [] };
  assert.deepEqual(homeSideChatProfiles(lone, { none: true }).map((r) => r.name), ['only']);
  assert.deepEqual(homeSideChatProfiles({ sections: [], hidden: [] }, {}), []);
}

// --- HTTP fetch path: /api/sessions query, live-running merge, client-side main/archived/cron filtering.
type TransportOptions = {
  http?: (path: string) => unknown;
  rpc?: (method: string, params: Record<string, unknown>) => unknown;
};
function transport(opts: TransportOptions = {}) {
  const http: string[] = [];
  const rpc: [string, Record<string, unknown>][] = [];
  const t = {
    async requestJson(path: string) {
      http.push(path);
      if (opts.http) return opts.http(path);
      return { sessions: [], total: 0 };
    },
    async readRpc(method: string, params: Record<string, unknown>) {
      rpc.push([method, params]);
      if (opts.rpc) return opts.rpc(method, params);
      return { sessions: [] };
    },
    async writeRpc() { return {}; },
    async getSnapshot() { return {}; },
    async requestHttp() { return {}; },
  } as unknown as ChatTransport;
  return { t, http, rpc };
}
{
  const httpRows = [
    { stored_session_id: 'pinned-old', title: 'Pinned old', last_active: 50, pinned: true, archived: false, source: 'gui', message_count: 1 },
    { stored_session_id: 'new', title: '新しい', last_active: 300, archived: false, source: 'gui', message_count: 2 },
    { stored_session_id: 'main', title: 'メイン', last_active: 400, archived: false, source: 'gui', message_count: 5 },
    { stored_session_id: 'archived', title: '旧', last_active: 350, archived: true, source: 'gui', message_count: 1 },
    { stored_session_id: 'mid', title: '中間', last_active: 200, archived: false, source: 'gui', message_count: 3 },
    { stored_session_id: 'cron', title: 'cron', last_active: 500, archived: false, source: 'cron', message_count: 1 },
  ];
  const fake = transport({
    http: () => ({ sessions: httpRows, total: httpRows.length }),
    rpc: (method) => method === 'session.list'
      ? { sessions: [{ session_id: 'new', id: 'new', running: true }, { id: 'mid', running: false }] } : {},
  });
  const fetched = await fetchHomeSideChats(fake.t, 'p', ['main']);
  assert.equal(fake.http.length, 1);
  const url = new URL(fake.http[0], 'https://gw.test');
  assert.equal(url.pathname, '/api/sessions');
  assert.equal(url.searchParams.get('limit'), String(HOME_SIDE_CHAT_FETCH));
  assert.equal(url.searchParams.get('offset'), '0');
  assert.equal(url.searchParams.get('archived'), 'exclude');
  assert.equal(url.searchParams.get('order'), 'recent');
  assert.equal(url.searchParams.get('exclude_sources'), 'cron');
  assert.equal(url.searchParams.get('profile'), 'p');
  assert.deepEqual(fake.rpc, [['session.list', { profile: 'p', scope: 'live', limit: 200, include_hidden: true }]]);
  assert.deepEqual(fetched.rows.map((r) => r.id), ['new', 'mid']);
  assert.equal(fetched.rows[0].running, true);
  assert.equal(fetched.hasMore, true);
  assert.deepEqual(fetched.observed.map((r) => r.id), ['new', 'mid', 'pinned-old']);
  assert.equal(fake.http.some((p) => p.includes('profile=p')), true);
}

// --- HTTP unsupported: listSessions' session.list fallback still excludes main/cron/archived; failure rejects.
{
  const fallback = transport({
    http: () => { throw Error('No HTTP session'); },
    rpc: (method) => method === 'session.list' ? {
      sessions: [
        { id: 'main', session_id: 'main', title: 'Main', archived: false, last_active_at: 900, source: 'gui', message_count: 4 },
        { id: 'live-new', session_id: 'live-new', title: '新しい', archived: false, last_active_at: 300, source: 'gui', message_count: 2 },
        { id: 'live-old', session_id: 'live-old', title: '古い', archived: false, last_active_at: 100, source: 'gui', message_count: 1 },
        { id: 'live-arch', session_id: 'live-arch', title: '旧', archived: true, last_active_at: 800, source: 'gui', message_count: 1 },
        { id: 'live-cron', session_id: 'live-cron', title: 'cron', archived: false, last_active_at: 700, source: 'cron', message_count: 1 },
      ],
    } : {},
  });
  const fetched = await fetchHomeSideChats(fallback.t, 'p', ['main']);
  assert.deepEqual(fallback.rpc, [['session.list', { profile: 'p', scope: 'live', limit: 50, picker: true }]]);
  assert.deepEqual(fetched.rows.map((r) => r.id), ['live-new', 'live-old']);
  assert.equal(fetched.hasMore, false);
  assert.deepEqual(fetched.observed.map((r) => r.id), ['live-new', 'live-old']);

  const broken = transport({
    http: () => { throw Error('No HTTP session'); },
    rpc: () => { throw Error('live unavailable'); },
  });
  await assert.rejects(fetchHomeSideChats(broken.t, 'p', ['main']), /live unavailable/);
  const httpError = transport({ http: () => { throw Error('HTTP 500'); } });
  await assert.rejects(fetchHomeSideChats(httpError.t, 'p', ['main']), /HTTP 500/);
}

// --- concurrency pool keeps at most 3 in flight and preserves settled results in order.
{
  let inFlight = 0, peak = 0;
  const results = await runPool(Array.from({ length: 7 }, (_, i) => async () => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await Bun.sleep(5);
    inFlight -= 1;
    if (i === 3) throw Error('failed');
    return i;
  }), HOME_SIDE_CHAT_CONCURRENCY);
  assert.equal(HOME_SIDE_CHAT_CONCURRENCY, 3);
  assert.equal(peak, 3);
  assert.deepEqual(results.map((r) => (r.status === 'fulfilled' ? r.value : 'err')), [0, 1, 2, 'err', 4, 5, 6]);
}

// --- demo backend end-to-end: default has 3 active sides (hasMore + running), others exactly 2.
{
  const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
  await client.startDemo(new DemoBackend());
  try {
    const profiles = await client.refreshProfiles();
    const byName = (name: string) => {
      const found = profiles.find((p) => p.name === name);
      assert(found, `missing profile ${name}`);
      return found;
    };
    const expected = [
      ['default', ['demo-approval', 'demo-books'], true],
      ['research-bot', ['demo-research-comet', 'demo-research-aurora'], false],
      ['daily-helper', ['demo-helper-bento', 'demo-helper-shifts'], false],
    ] as const;
    for (const [name, ids, hasMore] of expected) {
      const canonical = canonicalIds(byName(name));
      assert(canonical.length > 0);
      const fetched = await fetchHomeSideChats(client, name, canonical);
      assert.deepEqual(fetched.rows.map((r) => r.id), ids, name);
      assert.equal(fetched.hasMore, hasMore, name);
      assert.ok(fetched.observed.every((r) => !canonical.includes(r.id)), `${name} main excluded`);
      assert.ok(fetched.observed.every((r) => r.source !== 'cron'), `${name} cron excluded`);
      assert.ok(fetched.observed.every((r) => r.archived !== true), `${name} archived excluded`);
      assert.ok(!fetched.observed.some((r) => /archive$/.test(r.id)), `${name} archived fixture excluded`);
      const local = baselineSessionSeen(EMPTY_LOCAL, name, fetched.observed, 100);
      const view = toHomeSideChats(fetched, local, name);
      assert.equal(view.rows.length, 2, name);
      assert.equal(view.rows.every((r) => r.title.length > 0), true, name);
      if (name === 'default') {
        assert.equal(view.rows[0].running, true);
        assert.equal(view.rows[0].title, '星見会の予定を登録');
        assert.equal(view.rows[1].unread, false);
      }
    }
  } finally {
    client.stopDemo();
  }
}

console.log('home side chats: selection, unread baseline, fallback, sidebar param and demo OK');
