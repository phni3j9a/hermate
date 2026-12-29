// bun poc/test-unified-search.ts — pure unified search aggregation: categories, sections, inline clipping,
// 「ほかN件」 counts, settings shortcuts and conversation hit mapping.
import assert from 'node:assert/strict';
import {
  buildUnifiedResults, conversationItem, EMPTY_RESULTS, inlineResults, sectionsFor, settingsShortcuts, totalCount,
  type UnifiedItem, type UnifiedSource,
} from '../src/features/bots/search-unified';
import { openSearchTarget } from '../src/features/bots/search-open';
import { homeLink, tabLink } from '../src/navigation/tabs';
import { getTray } from '../src/features/notifications/tray-store';
import type { ChatHit, SearchAgent } from '../src/features/bots/search-logic';
import type { ProfileRow } from '../src/hermes/transport/client';
import type { SessionSummary } from '../src/features/chat/logic/history';

const profile = (name: string): ProfileRow => ({ name, path: name, display_name: name });
const agent = (name: string): SearchAgent => ({
  row: profile(name), meta: {}, name, tag: `${name}の役割`, canonical: [],
});
const item = (over: Partial<UnifiedItem> & Pick<UnifiedItem, 'key' | 'kind' | 'title' | 'target'>): UnifiedItem => over;

const source: UnifiedSource = {
  agents: [
    item({ key: 'agent:luna', kind: 'agent', title: 'ルナ', subtitle: '図書館の案内役', searchText: 'luna ルナ 図書館', target: { kind: 'agent', profile: 'luna' } }),
    item({ key: 'group:r1', kind: 'group', title: '観測会準備室', subtitle: '2 Agents', searchText: '観測会準備室 ルナ luna', target: { kind: 'group', groupId: 'r1' } }),
  ],
  conversations: [
    item({ key: 'chat:1', kind: 'conversation', title: '観測の記録', subtitle: 'ルナ', snippet: '星を観測した', target: { kind: 'chat', profile: 'luna' } }),
    item({ key: 'chat:2', kind: 'conversation', title: '予定表', subtitle: 'リサーチ', snippet: '金曜の観測会', target: { kind: 'chat', profile: 'research', sessionId: 's2' } }),
    item({ key: 'chat:3', kind: 'conversation', title: '本の紹介', subtitle: 'ルナ', snippet: 'おすすめ', target: { kind: 'chat', profile: 'luna', sessionId: 's3' } }),
  ],
  archive: [
    item({ key: 'arc:1', kind: 'conversation', title: '去年の流星群', subtitle: 'リサーチ', archived: true, target: { kind: 'chat', profile: 'research', sessionId: 'old' } }),
  ],
  connectors: [
    item({ key: 'app:github', kind: 'connector', title: 'GitHub', subtitle: 'アプリ', snippet: 'コードを管理', searchText: 'GitHub github アプリ', target: { kind: 'app', slug: 'github' }, icon: 'plug' }),
    item({ key: 'mcp:search', kind: 'connector', title: '観測サーバー', subtitle: 'MCP サーバー', searchText: '観測サーバー mcp', target: { kind: 'mcp', name: 'search' }, icon: 'server' }),
  ],
  settings: settingsShortcuts(),
};

// Empty query returns empty buckets; whitespace-only too.
assert.deepEqual(buildUnifiedResults('', source), EMPTY_RESULTS);
assert.deepEqual(buildUnifiedResults('   ', source), EMPTY_RESULTS);
assert.equal(totalCount(EMPTY_RESULTS), 0);

// Aggregation keeps already server-matched conversations and archive, filters local agents/connectors/settings.
const observ = buildUnifiedResults('観測', source);
assert.deepEqual(observ.agents.map((i) => i.key), ['group:r1']);
assert.deepEqual(observ.conversations.map((i) => i.key), ['chat:1', 'chat:2', 'chat:3']);
assert.deepEqual(observ.archive.map((i) => i.key), ['arc:1']);
assert.deepEqual(observ.connectors.map((i) => i.key), ['mcp:search']);
assert.deepEqual(observ.settings.map((i) => i.key), []);
assert.equal(totalCount(observ), 6);

// Local agent search covers name + hidden profile words, and settings aliases.
const luna = buildUnifiedResults('luna', source);
assert.deepEqual(luna.agents.map((i) => i.key), ['agent:luna', 'group:r1']);
const github = buildUnifiedResults('GitHub', source);
assert.deepEqual(github.connectors.map((i) => i.key), ['app:github']);

// Connector prose/snippet is searchable.
const code = buildUnifiedResults('コードを管理', source);
assert.deepEqual(code.connectors.map((i) => i.key), ['app:github']);

// Settings shortcuts: aliases, Push gating, unique keys.
const shortcuts = settingsShortcuts();
assert.equal(new Set(shortcuts.map((s) => s.key)).size, shortcuts.length);
assert.ok(shortcuts.some((s) => s.title === '接続先' && s.target.kind === 'route' && s.target.route === 'Server'));
assert.ok(shortcuts.some((s) => s.title === '保管庫' && s.target.kind === 'route' && s.target.route === 'Vault'));
assert.ok(shortcuts.some((s) => s.title === '外部パスワード管理' && s.target.kind === 'route' && s.target.route === 'Managers'));
assert.ok(shortcuts.some((s) => s.title === 'API キー' && s.target.kind === 'route' && s.target.route === 'ApiKeys'));
assert.ok(shortcuts.some((s) => s.title === 'プッシュ通知' && s.target.kind === 'route' && s.target.route === 'Push'));
assert.ok(!settingsShortcuts({ push: false }).some((s) => s.key === 'setting:push'));
for (const [q, expected] of [
  ['1Password', 'setting:managers'], ['環境変数', 'setting:keys'], ['テーマ', 'setting:setup'],
  ['使用状況', 'setting:limits'], ['タスク', undefined], ['レート制限', 'setting:limits'],
] as const) {
  const found = buildUnifiedResults(q, { ...source, connectors: [] }).settings.map((s) => s.key);
  if (expected) assert.ok(found.includes(expected), `${q} -> ${expected} (${found.join(',')})`);
  else if (q === 'タスク') assert.deepEqual(found, []);
}

// Sections per category: all = agents, conversations, connectors, settings, archive; agents includes conversations.
assert.deepEqual(sectionsFor(observ, 'all').map((s) => [s.key, s.title]), [
  ['agents', 'エージェントとグループ'], ['conversations', '会話'], ['connectors', '連携'], ['archive', 'アーカイブ'],
]);
const wide = buildUnifiedResults('観測', { ...source, settings: [item({ key: 'setting:obs', kind: 'setting', title: '観測の設定', subtitle: '設定と機能', target: { kind: 'route', route: 'Server' } })] });
assert.deepEqual(sectionsFor(wide, 'all').map((s) => s.key), ['agents', 'conversations', 'connectors', 'settings', 'archive']);
assert.deepEqual(sectionsFor(wide, 'agents').map((s) => s.key), ['agents', 'conversations']);
assert.deepEqual(sectionsFor(wide, 'connectors').map((s) => s.key), ['connectors']);
assert.deepEqual(sectionsFor(wide, 'settings').map((s) => s.key), ['settings']);
assert.deepEqual(sectionsFor(wide, 'archive').map((s) => s.key), ['archive']);

// Inline: 2 conversations + 1 link when two chats match; total includes archive/agents; remaining counts the rest.
const inline = inlineResults(observ);
assert.deepEqual(inline.conversations.map((i) => i.key), ['chat:1', 'chat:2']);
assert.deepEqual(inline.links.map((i) => i.key), ['mcp:search']);
assert.equal(inline.total, 6);
assert.equal(inline.shown, 3);
assert.equal(inline.remaining, 3);

// One conversation → up to two links (connectors first, then settings).
const oneChat = buildUnifiedResults('観測', {
  ...source,
  conversations: source.conversations.slice(0, 1),
  settings: [item({ key: 'setting:obs', kind: 'setting', title: '観測の設定', subtitle: '設定と機能', target: { kind: 'route', route: 'Server' } })],
});
const inlineOne = inlineResults(oneChat);
assert.deepEqual(inlineOne.conversations.map((i) => i.key), ['chat:1']);
assert.deepEqual(inlineOne.links.map((i) => i.key), ['mcp:search', 'setting:obs']);
assert.equal(inlineOne.total, 5);
assert.equal(inlineOne.remaining, 2);

// No conversations → two links; zero results → remaining 0.
const noChat = inlineResults(buildUnifiedResults('GitHub', { ...source, conversations: [], archive: [], settings: [] }));
assert.deepEqual(noChat.conversations, []);
assert.deepEqual(noChat.links.map((i) => i.key), ['app:github']);
assert.equal(noChat.remaining, 0);
assert.equal(inlineResults(EMPTY_RESULTS).remaining, 0);

// Conversation hit mapping: main never leaks internal title, untitled side falls back to preview, archive flagged.
const row = (over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 'id', title: '', preview: '', startedAt: 0, lastActive: 0, messageCount: 0, pinned: false,
  archived: null, running: false, model: '', source: 'gui', cwd: '', gitRepoRoot: '', gitBranch: '', ...over,
});
const searchAgent = agent('default');
const hit = (over: Partial<ChatHit>): ChatHit => ({
  key: 'default:main', agent: searchAgent, kind: 'main', row: row(), archived: false, ...over,
});
const main = conversationItem(hit({ row: row({ title: 'Bot Chat', preview: 'こんにちは', lastActive: 500 }) }));
assert.equal(main.title, 'メインチャット');
assert.equal(main.snippet, 'こんにちは');
assert.equal(main.lastActive, 500);
assert.deepEqual(main.target, { kind: 'chat', profile: 'default' });
assert.equal(main.kind, 'conversation');
assert.equal(main.bot?.name, 'default');

const side = conversationItem(hit({ key: 'default:side:s1', kind: 'side', sessionId: 's1', row: row({ title: '>>>調査メモ<<<', preview: '結果' }) }));
assert.equal(side.title, '調査メモ');
assert.deepEqual(side.target, { kind: 'chat', profile: 'default', sessionId: 's1' });
const untitled = conversationItem(hit({ key: 'default:side:s2', kind: 'side', sessionId: 's2', row: row({ title: '  ', preview: '本文だけ' }) }));
assert.equal(untitled.title, '本文だけ');
const archived = conversationItem(hit({ key: 'default:side:old', kind: 'side', sessionId: 'old', archived: true, row: row({ title: '古い会話', preview: 'むかし' }) }));
assert.equal(archived.archived, true);
assert.equal(archived.title, '古い会話');
assert.deepEqual(archived.target, { kind: 'chat', profile: 'default', sessionId: 'old' });

// Shared result navigation: root search pops back to Main, the Bots stack opens its own chat/group stack,
// and settings shortcuts still navigate to their configuration screens.
const calls: unknown[][] = [];
const nav = {
  navigate: (...args: unknown[]) => { calls.push(['navigate', ...args]); },
  popTo: (...args: unknown[]) => { calls.push(['popTo', ...args]); },
};
const takeCall = () => calls.shift();
openSearchTarget(nav, { kind: 'agent', profile: 'luna' });
assert.deepEqual(takeCall(), ['popTo', 'Main', homeLink({ screen: 'BotChat', params: { profile: 'luna' } })]);
openSearchTarget(nav, { kind: 'group', groupId: 'r1' });
assert.deepEqual(takeCall(), ['popTo', 'Main', homeLink({ screen: 'Group', params: { groupId: 'r1' } })]);
openSearchTarget(nav, { kind: 'chat', profile: 'research', sessionId: 's2' }, { query: ' 観測 ' });
assert.deepEqual(takeCall(), ['popTo', 'Main', homeLink({
  screen: 'BotChat', params: { profile: 'research', sessionId: 's2', searchQuery: '観測' },
})]);
openSearchTarget(nav, { kind: 'tab', tab: 'BoardTab' });
assert.deepEqual(takeCall(), ['popTo', 'Main', tabLink('BoardTab')]);

openSearchTarget(nav, { kind: 'agent', profile: 'luna' }, { inBotsStack: true });
assert.deepEqual(takeCall(), ['navigate', 'BotChat', { profile: 'luna', sessionId: undefined, draftId: undefined }]);
openSearchTarget(nav, { kind: 'chat', profile: 'research' }, { query: '観測', inBotsStack: true });
assert.deepEqual(takeCall(), ['navigate', 'BotChat', { profile: 'research', sessionId: undefined, draftId: undefined, searchQuery: '観測' }]);
openSearchTarget(nav, { kind: 'group', groupId: 'r1' }, { inBotsStack: true });
assert.deepEqual(takeCall(), ['navigate', 'Group', { groupId: 'r1' }]);
openSearchTarget(nav, { kind: 'tab', tab: 'BoardTab' }, { inBotsStack: true });
assert.deepEqual(takeCall(), ['navigate', 'Main', tabLink('BoardTab')]);

openSearchTarget(nav, { kind: 'inbox' });
assert.equal(getTray().visible, true, 'the tray opens over the search');
assert.equal(takeCall(), undefined);
openSearchTarget(nav, { kind: 'app', slug: 'github' });
assert.deepEqual(takeCall(), ['navigate', 'AppDetail', { slug: 'github' }]);
openSearchTarget(nav, { kind: 'mcp', name: 'search' });
assert.deepEqual(takeCall(), ['navigate', 'McpDetail', { name: 'search' }]);
for (const route of ['Vault', 'Managers', 'ApiKeys', 'Providers', 'ModelManage', 'Server', 'Push', 'About', 'Connectors', 'RateLimits', 'LockSettings', 'Routines'] as const) {
  openSearchTarget(nav, { kind: 'route', route });
  assert.deepEqual(takeCall(), ['navigate', route]);
}
openSearchTarget(nav, { kind: 'route', route: 'ModelPicker' });
assert.deepEqual(takeCall(), ['navigate', 'ModelPicker', { scope: 'app' }], "the app's default, not an Agent's");

console.log('OK: 統合検索の集約・分類・インライン件数・設定ショートカット・会話結果・結果遷移');
