// bun poc/test-preview-cards.ts — pure inline preview-card extraction, titles and tap routing.
import assert from 'node:assert/strict';
import { BrowserStore } from '../src/features/browser/store';
import {
  normalizePreviewUrl, previewCards, previewRefFromCall, previewRefsFromCall, previewRefsFromHistoryRow,
  previewRefsFromToolCalls, previewTitle, tapPreviewCard, type PreviewCardTap, type PreviewRef,
} from '../src/features/browser/preview-cards';
import { buildChatItems } from '../src/hermes/bots/canonical-chat';
import { liveFrame, newLive } from '../src/features/bots/live-turn';
import { liveItem } from '../src/features/bots/chat-tail';
import type { TranscriptMessage } from '../src/hermes/vendor/gateway-contract.generated';

// --- a single tool call: desktop_preview only when action is open, plus legacy open_preview ---
assert.deepEqual(previewRefFromCall('desktop_preview', { action: 'open', url: 'example.com/a', label: ' 例 ' }),
  { url: 'example.com/a', label: '例' });
assert.deepEqual(previewRefFromCall('desktop_preview', JSON.stringify({ action: ' OPEN ', url: 'https://example.com/b' })),
  { url: 'https://example.com/b' });
assert.equal(previewRefFromCall('desktop_preview', { action: 'close', url: 'https://example.com/a' }), null);
assert.equal(previewRefFromCall('desktop_preview', { url: 'https://example.com/a' }), null);
assert.equal(previewRefFromCall('desktop_preview', { action: 'status', url: 'https://example.com/a' }), null);
assert.deepEqual(previewRefFromCall('open_preview', { url: 'https://example.com/legacy', label: 'Legacy' }),
  { url: 'https://example.com/legacy', label: 'Legacy' });
assert.deepEqual(previewRefFromCall('open_preview', { url: ' https://example.com/legacy ', label: 7 }),
  { url: 'https://example.com/legacy' });
assert.equal(previewRefFromCall('open_preview', { url: '' }), null);
assert.equal(previewRefFromCall('browser_open', { url: 'https://example.com' }), null);
for (const bad of [undefined, null, 1, true, 'not json', '{bad', '[]', [], { url: 42 }, {}]) {
  assert.equal(previewRefFromCall('open_preview', bad), null, JSON.stringify(bad));
}

// --- malformed / stringified tool_calls never crash and keep call order ---
assert.deepEqual(previewRefsFromToolCalls('{bad'), []);
assert.deepEqual(previewRefsFromToolCalls(null), []);
assert.deepEqual(previewRefsFromToolCalls(JSON.stringify([
  { id: 'a', function: { name: 'open_preview', arguments: JSON.stringify({ url: 'https://a.example' }) } },
  null, 3, { id: 'empty' },
  { id: 'double', function: { name: 'open_preview', arguments: JSON.stringify(JSON.stringify({ url: 'https://double.example' })) } },
  { id: 'b', function: { name: 'desktop_preview', arguments: { action: 'open', url: 'https://b.example', label: 'B' } } },
  { id: 'c', function: { name: 'desktop_preview', arguments: '{"action":"close","url":"https://closed.example"}' } },
  { id: 'd', function: { name: 'open_preview', arguments: '{broken' } },
])), [
  { url: 'https://a.example' },
  { url: 'https://double.example' },
  { url: 'https://b.example', label: 'B' },
]);
assert.deepEqual(previewRefsFromToolCalls([{ name: 'open_preview', args: { url: 'https://direct.example' } }]),
  [{ url: 'https://direct.example' }]);

// --- Gateway deferred-tools bridge: `tool_call` wrapper expands inner preview calls in order ---
assert.deepEqual(previewRefsFromCall('desktop_preview', { action: 'open', url: 'https://direct.example' }),
  [{ url: 'https://direct.example' }]);
assert.deepEqual(previewRefsFromCall('desktop_preview', { action: 'close', url: 'https://closed.example' }), []);
assert.deepEqual(previewRefsFromCall('read', { url: 'https://ignored.example' }), []);
assert.deepEqual(previewRefsFromCall('tool_call', { calls: [
  { name: 'desktop_preview', arguments: { action: 'open', url: 'https://one.example', label: 'One' } },
  { name: 'read', arguments: { path: 'a' } },
  { name: 'skill_view', args: { name: 'x' } },
  { name: 'desktop_preview', arguments: { action: 'close', url: 'https://closed.example' } },
  { name: 'open_preview', arguments: '{"url":"https://two.example"}' },
] }), [{ url: 'https://one.example', label: 'One' }, { url: 'https://two.example' }]);
assert.deepEqual(previewRefsFromCall(' tool_call ', JSON.stringify({ calls: [
  { name: 'open_preview', args: { url: 'https://json.example' } },
] })), [{ url: 'https://json.example' }]);
assert.deepEqual(previewRefsFromCall('tool_call', { calls: JSON.stringify([
  { name: 'desktop_preview', arguments: JSON.stringify({ action: 'open', url: 'https://calls-json.example' }) },
]) }), [{ url: 'https://calls-json.example' }]);
assert.deepEqual(previewRefsFromCall('tool_call', { name: 'desktop_preview', arguments: { action: 'open', url: 'https://single.example' } }),
  [{ url: 'https://single.example' }]);
assert.deepEqual(previewRefsFromCall('tool_call', { calls: [null, 3, 'x', { name: 42 }, { name: 'tool_call', arguments: '{bad' }] }), []);
assert.deepEqual(previewRefsFromCall('tool_call', '{bad'), []);
assert.deepEqual(previewRefsFromCall('tool_call', null), []);
// depth guard: deeply nested tool_call stops without throwing; nesting within the limit expands.
let deep: unknown = { calls: [{ name: 'desktop_preview', arguments: { action: 'open', url: 'https://deep.example' } }] };
for (let i = 0; i < 5; i++) deep = { calls: [{ name: 'tool_call', arguments: deep }] };
assert.deepEqual(previewRefsFromCall('tool_call', deep), []);
assert.deepEqual(previewRefsFromCall('tool_call', { calls: [
  { name: 'open_preview', arguments: { url: 'https://kept.example' } },
  { name: 'tool_call', arguments: deep },
] }), [{ url: 'https://kept.example' }]);
let shallow: unknown = { calls: [{ name: 'desktop_preview', arguments: { action: 'open', url: 'https://shallow.example' } }] };
shallow = { calls: [{ name: 'tool_call', arguments: shallow }] };
assert.deepEqual(previewRefsFromCall('tool_call', shallow), [{ url: 'https://shallow.example' }]);
assert.deepEqual(previewRefsFromToolCalls([{ function: { name: 'tool_call', arguments: JSON.stringify({ calls: [
  { name: 'desktop_preview', arguments: { action: 'open', url: 'https://assistant-bridge.example' } },
] }) } }]), [{ url: 'https://assistant-bridge.example' }]);
assert.deepEqual(previewRefsFromHistoryRow({
  role: 'tool', name: 'tool_call',
  args: { calls: [{ name: 'desktop_preview', arguments: { action: 'open', url: 'https://gateway-row.example', label: 'GW' } }] },
}), [{ url: 'https://gateway-row.example', label: 'GW' }]);
assert.deepEqual(previewRefsFromHistoryRow({
  role: 'tool', name: 'tool_call', args: JSON.stringify({ calls: [
    { name: 'skill_view', arguments: {} },
    { name: 'desktop_preview', arguments: JSON.stringify({ action: 'open', url: 'https://args-json.example' }) },
    { name: 'desktop_preview', args: { action: 'open', url: 'https://inner-args.example' } },
    { name: 'desktop_preview', arguments: { action: 'close', url: 'https://closed.example' } },
  ] }),
}), [{ url: 'https://args-json.example' }, { url: 'https://inner-args.example' }]);
assert.deepEqual(previewRefsFromHistoryRow({
  role: 'tool', name: 'tool_call', args: { name: 'open_preview', arguments: { url: 'https://single-row.example' } },
}), [{ url: 'https://single-row.example' }]);
assert.deepEqual(previewRefsFromHistoryRow({
  role: 'tool', name: 'tool_call',
  args_text: JSON.stringify({ calls: [{ name: 'desktop_preview', arguments: { action: 'open', url: 'https://args-text.example' } }] }),
}), [{ url: 'https://args-text.example' }]);
assert.deepEqual(previewRefsFromHistoryRow({
  role: 'assistant',
  tool_calls: [{ function: { name: 'open_preview', arguments: '{"url":"https://row.example"}' } }],
}), [{ url: 'https://row.example' }]);
assert.deepEqual(previewRefsFromHistoryRow({
  role: 'tool', name: 'desktop_preview', args: { action: 'open', url: 'https://toolrow.example' },
}), [{ url: 'https://toolrow.example' }]);
assert.deepEqual(previewRefsFromHistoryRow({ role: 'assistant' }), []);
assert.deepEqual(previewRefsFromHistoryRow(null), []);

// --- live streaming: tool.start / tool.complete args feed the turn; previews survive message.complete ---
let live = newLive('ad', 100);
live = liveFrame(live, 'tool.start', {
  tool_id: 't1', name: 'desktop_preview', args: { action: 'open', url: 'example.com/live', label: 'Live' },
});
live = liveFrame(live, 'tool.start', {
  tool_id: 't2', name: 'desktop_preview', args: { action: 'close', url: 'https://closed.example' },
});
live = liveFrame(live, 'tool.start', {
  tool_id: 't3', name: 'open_preview', args_text: JSON.stringify({ url: 'https://legacy.example/p', label: 'Legacy' }),
});
assert.deepEqual(live.previews, [
  { url: 'example.com/live', label: 'Live' },
  { url: 'https://legacy.example/p', label: 'Legacy' },
]);
assert.deepEqual(liveItem(live)?.previews, live.previews);
live = liveFrame(live, 'message.start', { turn_id: 'a' });
live = liveFrame(live, 'message.delta', { text: '見てください' });
live = liveFrame(live, 'message.complete', {});
assert.deepEqual(liveItem(live)?.previews, live.previews, 'cards stay until history replaces the live turn');
assert.equal(liveItem(live)?.live, false);

// deferred-tools bridge live frames: tool.start carries both opens; repeated tool.complete does not duplicate.
let bridged = newLive('bridge', 1);
const bridgeArgs = { calls: [
  { name: 'desktop_preview', arguments: { action: 'open', url: 'https://live-one.example', label: 'One' } },
  { name: 'desktop_preview', arguments: { action: 'open', url: 'https://live-two.example' } },
] };
bridged = liveFrame(bridged, 'tool.start', { tool_id: 'b1', name: 'tool_call', args: bridgeArgs });
assert.deepEqual(bridged.previews, [
  { url: 'https://live-one.example', label: 'One' },
  { url: 'https://live-two.example' },
]);
const bridgePreviewsRef = bridged.previews;
bridged = liveFrame(bridged, 'tool.complete', { tool_id: 'b1', name: 'tool_call', args: bridgeArgs });
assert.deepEqual(bridged.previews, [
  { url: 'https://live-one.example', label: 'One' },
  { url: 'https://live-two.example' },
]);
assert.equal(bridged.previews, bridgePreviewsRef, 'unchanged previews reference when nothing new is added');

// A tool.start without args still yields its preview from tool.complete.
let late = newLive('late', 1);
late = liveFrame(late, 'tool.start', { tool_id: 't4', name: 'desktop_preview' });
assert.deepEqual(late.previews, []);
late = liveFrame(late, 'tool.complete', {
  tool_id: 't4', name: 'desktop_preview', args: { action: 'open', url: 'https://late.example', label: 'Late' },
});
assert.deepEqual(late.previews, [{ url: 'https://late.example', label: 'Late' }]);

// --- history reload: hidden assistant tool_calls attach to the visible Bot turn (call order) ---
const rows = [
  { row_id: 1, role: 'user', text: 'これを見て', timestamp: 100 },
  {
    row_id: 2, role: 'assistant', text: '', timestamp: 101,
    tool_calls: [
      { id: 'a', function: { name: 'desktop_preview', arguments: JSON.stringify({ action: 'open', url: 'example.com/history', label: 'History' }) } },
      { id: 'b', function: { name: 'desktop_preview', arguments: '{"action":"close","url":"https://ignored.example"}' } },
      { id: 'c', function: { name: 'open_preview', arguments: '{"url":"https://legacy.example/h"}' } },
      { id: 'd', function: { name: 'open_preview', arguments: '{broken' } },
    ],
  },
  { row_id: 3, role: 'assistant', text: '開きました', timestamp: 102 },
] as unknown as TranscriptMessage[];
const items = buildChatItems(rows, new Date(102_000));
const bot = items.find((x) => x.kind === 'bot');
assert(bot?.kind === 'bot');
assert.equal(bot.text, '開きました');
assert.deepEqual(bot.previews, [
  { url: 'example.com/history', label: 'History' },
  { url: 'https://legacy.example/h' },
]);
assert.equal('previews' in items.find((x) => x.kind === 'user')!, false);
const plain = buildChatItems([{ row_id: 9, role: 'assistant', text: 'ok' }] as unknown as TranscriptMessage[], new Date());
assert.equal(plain.length, 1);
assert.equal(plain[0].kind === 'bot' && 'previews' in plain[0], false);

// history reload via deferred-tools bridge: a role=tool tool_call row attaches its preview to the Bot turn.
const bridgedItems = buildChatItems([
  { row_id: 1, role: 'user', text: 'これを見て', timestamp: 100 },
  { row_id: 2, role: 'tool', name: 'tool_call', timestamp: 101, args: { calls: [
    { name: 'desktop_preview', arguments: { action: 'open', url: 'https://bridge-row.example', label: 'Bridge' } },
  ] } },
  { row_id: 3, role: 'assistant', text: '開きました', timestamp: 102 },
] as unknown as TranscriptMessage[], new Date(102_000));
const bridgedBot = bridgedItems.find((x) => x.kind === 'bot');
assert(bridgedBot?.kind === 'bot');
assert.deepEqual(bridgedBot.previews, [{ url: 'https://bridge-row.example', label: 'Bridge' }]);

// --- a routine row starts a new turn: stale pending previews are discarded, its own tool_calls stay ---
const routineItems = buildChatItems([
  {
    row_id: 1, role: 'assistant', text: '', timestamp: 100,
    tool_calls: [{ function: { name: 'open_preview', arguments: '{"url":"https://stale.example"}' } }],
  },
  {
    row_id: 2, role: 'user', timestamp: 101, text: '[bot-mode:routine] scheduled routine "Morning"\n本文',
    tool_calls: [{ function: { name: 'desktop_preview', arguments: '{"action":"open","url":"https://routine.example"}' } }],
  },
  { row_id: 3, role: 'assistant', text: '完了', timestamp: 102 },
] as unknown as TranscriptMessage[], new Date(102_000));
const routineBot = routineItems.find((x) => x.kind === 'bot');
assert(routineBot?.kind === 'bot');
assert.equal(routineBot.routine?.title, 'Morning');
assert.deepEqual(routineBot.previews, [{ url: 'https://routine.example' }]);
assert.equal(routineBot.text, '完了');
const bareRoutine = buildChatItems([
  { row_id: 1, role: 'assistant', text: '', tool_calls: [{ function: { name: 'open_preview', args: { url: 'https://stale.example' } } }] },
  { row_id: 2, role: 'user', text: '[bot-mode:routine] scheduled routine "Bare"\n本文' },
] as unknown as TranscriptMessage[], new Date());
const bareBot = bareRoutine.find((x) => x.kind === 'bot');
assert(bareBot?.kind === 'bot');
assert.equal('previews' in bareBot, false);

// --- URL normalization/validation: bare domains get https, unsafe/non-http/Gateway hosts drop ---
assert.equal(normalizePreviewUrl('example.com'), 'https://example.com/');
assert.equal(normalizePreviewUrl('  HTTPS://EXAMPLE.org:443/path  '), 'https://example.org/path');
assert.equal(normalizePreviewUrl('example.com:8443/a?b=1'), 'https://example.com:8443/a?b=1');
assert.equal(normalizePreviewUrl('HTTP://Example.COM/'), 'http://example.com/');
for (const invalid of [
  '', '   ', 'http://localhost', 'localhost:3000', 'https://127.0.0.1/x', 'http://[::1]/', 'javascript:alert(1)',
  'file:///etc/passwd', 'data:text/plain,x', 'ftp://example.com', 'https://', 'http://a b',
  'https://user:pass@example.com', '//example.com', '/relative', 123, null, undefined, {},
]) {
  assert.equal(normalizePreviewUrl(invalid), null, String(invalid));
}
assert.equal(normalizePreviewUrl('https://gateway.example/page', 'gateway.example'), null);
assert.equal(normalizePreviewUrl('gateway.example/page', 'gateway.example'), null);
assert.equal(normalizePreviewUrl('https://gateway.example/page', 'other.example'), 'https://gateway.example/page');

// --- dedupe by normalized URL (first wins), keep call order and filter invalid hosts ---
const cards = previewCards([
  { url: 'https://EXAMPLE.org', label: 'First' },
  { url: 'example.org', label: 'Second' },
  { url: 'example.org/a?b=1', label: 'A' },
  { url: 'https://example.org/a?b=1', label: 'A again' },
  { url: 'http://localhost', label: 'Local' },
  { url: 'https://gateway.example/', label: 'Gateway' },
  { url: 'javascript:alert(1)' },
  { url: 'not a url' },
], { blockedHost: 'gateway.example' });
assert.deepEqual(cards, [
  { url: 'https://example.org/', host: 'example.org', label: 'First', title: 'First' },
  { url: 'https://example.org/a?b=1', host: 'example.org', label: 'A', title: 'A' },
]);
assert.deepEqual(previewCards([{ url: 'example.com' }]), [
  { url: 'https://example.com/', host: 'example.com', title: 'example.com' },
]);

// --- title priority: live tab title > tool label > host ---
const store = new BrowserStore();
const url = 'https://example.com/page';
const id = store.open('s', url, 'Tool Label')!;
const ref: PreviewRef = { url, label: 'Tool Label' };
assert.equal(previewCards([ref], { sessionId: 's', snapshot: store.getSnapshot() })[0].title, 'Tool Label');
store.patchTab(id, { loading: false, title: 'Live Page Title' });
assert.equal(previewCards([ref], { sessionId: 's', snapshot: store.getSnapshot() })[0].title, 'Live Page Title');
assert.equal(previewCards([ref], { sessionId: 'other', snapshot: store.getSnapshot() })[0].title, 'Tool Label');
assert.equal(previewCards([ref], { snapshot: store.getSnapshot() })[0].title, 'Tool Label');
store.patchTab(id, { title: '   ' });
assert.equal(previewCards([{ url }], { sessionId: 's', snapshot: store.getSnapshot() })[0].title, 'example.com');
const tab = store.getSnapshot().tabs[0];
// Same first-matching-tab rule as BrowserStore.open(), not the most recently used one.
assert.equal(previewTitle({ url, host: 'example.com', label: 'Tool Label' }, 's', { tabs: [
  { ...tab, id: 'old', url, title: 'Old Title', lastUsedAt: 10, createdAt: 1 },
  { ...tab, id: 'new', url, title: 'New Title', lastUsedAt: 20, createdAt: 2 },
  { ...tab, id: 'else', sessionId: 'other', url, title: 'Other Session', lastUsedAt: 30, createdAt: 3 },
  { ...tab, id: 'different', url: url + '/other', title: 'Different URL', lastUsedAt: 40, createdAt: 4 },
] }), 'Old Title');
assert.equal(previewTitle({ url, host: 'example.com', label: 'Tool Label' }, 's', { tabs: [
  { ...tab, id: 'blank', url, title: '   ', lastUsedAt: 1, createdAt: 1 },
  { ...tab, id: 'new', url, title: 'New Title', lastUsedAt: 20, createdAt: 2 },
] }), 'Tool Label');

// --- tap: no session is a no-op; existing tab switches; closed tab reopens; rejection shows notice ---
const tapStore = new BrowserStore();
const tap: PreviewCardTap = { open: (sessionId, url, label) => tapStore.open(sessionId, url, label),
  show: (sessionId) => tapStore.show(sessionId) };
const card = { url: 'https://example.org/a', label: 'Example A' };
assert.equal(tapPreviewCard(tap, null, card), false);
assert.equal(tapPreviewCard(tap, undefined, card), false);
assert.equal(tapPreviewCard(tap, '', card), false);
assert.equal(tapStore.getSnapshot().tabs.length, 0);
assert.equal(tapStore.getSnapshot().shownSessionId, null);
assert.equal(tapPreviewCard(tap, 's', card), true);
const opened = tapStore.getSnapshot().tabs[0];
assert.equal(opened.url, card.url);
assert.equal(opened.label, card.label);
assert.equal(tapStore.getSnapshot().shownSessionId, 's');
assert.equal(tapStore.getSnapshot().activeTabBySession.get('s'), opened.id);
tapStore.open('s', 'https://example.org/b', 'Example B');
tapStore.show(null);
assert.equal(tapPreviewCard(tap, 's', { url: 'https://EXAMPLE.org/a' }), true);
assert.equal(tapStore.getSnapshot().tabs.length, 2);
assert.equal(tapStore.getSnapshot().activeTabBySession.get('s'), opened.id);
assert.equal(tapStore.getSnapshot().shownSessionId, 's');
tapStore.closeTab(opened.id);
tapStore.show(null);
assert.equal(tapPreviewCard(tap, 's', card), true);
const reopened = tapStore.getSnapshot().tabs.find((t) => t.url === card.url)!;
assert.notEqual(reopened.id, opened.id);
assert.equal(tapStore.getSnapshot().tabs.length, 2);
assert.equal(tapStore.getSnapshot().activeTabBySession.get('s'), reopened.id);
assert.equal(tapStore.getSnapshot().shownSessionId, 's');
assert.equal(reopened.label, card.label);
tapStore.show(null);
const before = tapStore.getSnapshot().tabs.length;
assert.equal(tapPreviewCard(tap, 's', { url: 'http://localhost' }), false);
assert.equal(tapStore.getSnapshot().tabs.length, before);
assert.equal(tapStore.getSnapshot().shownSessionId, null);
assert(tapStore.getSnapshot().notice.has('s'));
tapStore.clearAll();

// --- injected open/show: a refused open (ownership gate) never shows full screen ---
const calls: unknown[][] = [];
assert.equal(tapPreviewCard({
  open: (sessionId, url, label) => { calls.push(['open', sessionId, url, label]); return null; },
  show: () => { calls.push(['show']); },
}, 's', { url: 'https://example.org/gated', label: 'Gated' }), false);
assert.deepEqual(calls, [['open', 's', 'https://example.org/gated', 'Gated']]);
assert.equal(tapPreviewCard({
  open: () => 'tab-1',
  show: (sessionId) => { calls.push(['show', sessionId]); },
}, 's', { url: 'https://example.org/gated' }), true);
assert.deepEqual(calls.at(-1), ['show', 's']);

console.log('preview cards tests passed');
