// bun poc/test-in-app-browser.ts — the only network peer is the ephemeral gateway below.
import assert from 'node:assert/strict';
import { blockedNavigation, downloadBlocked, historyOnLoadStart, isCurrentView, navigationHistory, pageTitle } from '../src/features/browser/navigation';
import { pillStatus, siteInitial } from '../src/features/browser/presentation';
import { BrowserStore, validateBrowserUrl } from '../src/features/browser/store';
import { attachInAppBrowser, handlePageMessage, openPreviewCard, registerPageController } from '../src/features/browser/bridge';
import { tapPreviewCard } from '../src/features/browser/preview-cards';
import { parseActMessage, parseTapRequest, toActAction } from '../src/features/browser/act';
import { PREVIEW_ACT_MESSAGE, PREVIEW_ORIGIN_CHANGED } from '../src/features/browser/act-engine';
import { buildReadScript, parseReadMessage } from '../src/features/browser/reader';
import { APP_VERSION } from '../src/features/settings/app-info';
import { HermesClient } from '../src/hermes/transport/client';
import { accountScopeKey } from '../src/storage/account-scope';
import { enterDemoAccount, switchAccount } from '../src/storage/account-data';

const url = 'https://example.org/';
assert.equal(openPreviewCard('s', url), null); // No bridge attached: card taps are a safe no-op.
assert.deepEqual(validateBrowserUrl(' HTTPS://EXAMPLE.ORG:443 '), { url });
assert.deepEqual(validateBrowserUrl('http://example.org/a b'), { url: 'http://example.org/a%20b' });
for (const input of ['javascript:void(0)', 'file:///etc', 'data:text/plain,test', 'blob:' + url, 'content://x',
  'intent://x', 'about:blank', 'test', '/a', '//example.com', 'https://', 'https:///path', 'http://a b',
  ...['localhost', 'foo.LOCALHOST.', '127.255.1.2:9000', '127.1', '2130706433', '0x7f000001', '0.0.0.0', '0',
    '[::1]', '[::]', '[::ffff:127.0.0.1]'].map(host => 'http://' + host)]) {
  assert('reason' in validateBrowserUrl(input), input);
}

const view = { key: 0, tag: 17 };
assert(isCurrentView(view, view));
assert(!isCurrentView(null, view)); // closed while harden was pending
assert(!isCurrentView({ ...view, key: 1 }, view));
assert(!isCurrentView({ ...view, tag: 19 }, view));

const stale = { canGoBack: true, canGoForward: true };
const neither = { canGoBack: false, canGoForward: false };
assert.deepEqual(navigationHistory('dirty', stale), { phase: 'dirty', ...neither });
assert.equal(historyOnLoadStart('dirty'), 'cleared');
assert.equal(historyOnLoadStart('cleared'), 'cleared');
assert.equal(historyOnLoadStart('trusted'), 'trusted');
assert.deepEqual(navigationHistory(historyOnLoadStart('ending'), stale), { phase: 'trusted', ...stale });
const cleared = navigationHistory(historyOnLoadStart('dirty'), stale); // initial onLoadStart
assert.deepEqual(cleared, { phase: 'cleared', ...neither });
assert.deepEqual(navigationHistory(cleared.phase, stale), cleared); // pushState before onLoadEnd
const ended = navigationHistory('ending', stale); // onLoadEnd followed by the same event
assert.deepEqual(ended, { phase: 'trusted', ...neither });
for (const canGoBack of [true, false]) {
  const flags = { canGoBack, canGoForward: !canGoBack };
  assert.deepEqual(navigationHistory(ended.phase, flags), { phase: 'trusted', ...flags });
}
const initialDownload = downloadBlocked(false);
assert.equal(initialDownload.loading, false);
assert.match(initialDownload.error!, /ダウンロード/);
assert.deepEqual(downloadBlocked(true), { loading: false }); // preserve the displayed URL, title and error

const store = new BrowserStore(), snap = store.getSnapshot;
const first = store.open('s', url)!;
const previous = snap();
assert.equal(siteInitial('www.example.org'), 'E');
for (const host of ['192.0.2.1', '[2001:db8::1]', 'www.xn--r8jz45g.jp', '123.example']) assert.equal(siteInitial(host), null);
const loadingTab = previous.tabs[0];
assert.equal(pillStatus(previous, loadingTab), '読み込み中');
assert.equal(pillStatus(previous, { ...loadingTab, loading: false, error: 'HTTP 404' }), 'エラー');
const acting = { ...previous, acting: new Map([['s', 'click']]) };
assert.equal(pillStatus(acting, loadingTab), '操作中');
assert.equal(pillStatus({ ...acting, actPaused: new Set(['s']) }, loadingTab), '停止中');
const other = store.open('t', url)!;
store.open('s', url + '2');
assert.equal(store.open('s', 'https://EXAMPLE.org'), first);
assert.equal(snap().activeTabBySession.get('s'), first);
assert.equal(previous.tabs.length, 1);
store.show('s');
store.patchTab(first, { url: url + 'redirect' });
assert.equal(previous.tabs[0].url, url);
const reopened = store.open('s', 'https://EXAMPLE.ORG')!;
assert.notEqual(reopened, first);
assert.equal(snap().activeTabBySession.get('s'), reopened);
store.close('s', url);
assert(!snap().tabs.some(t => t.id === reopened));
assert.equal(store.open('s', url + 'redirect'), first);
store.close('s', url + 'redirect');
assert.equal(snap().shownSessionId, 's');
store.close('s', '');
assert.equal(snap().shownSessionId, null);
assert.deepEqual(snap().tabs.map(t => t.id), [other]);
store.patchTab(other, { url: url + 'redirect' });
store.close('t', url);
assert.equal(snap().tabs.length, 0);
const five = Array.from({ length: 5 }, (_, i) => store.open('s', url + i)!);
store.activate(five[0]);
store.open('s', url + '5');
assert.equal(snap().tabs.length, 5);
assert(!snap().tabs.some(t => t.id === five[1]));
store.show('s');
const a = store.open('a', url), b = store.open('b', url);
store.open('c', url);
store.activate(a!);
store.open('d', url);
assert.equal(snap().tabs.length, 8);
assert(!snap().tabs.some(t => t.id === b));
assert.equal(snap().tabs.filter(t => t.sessionId === 's').length, 5);
store.clearAll();

const endFirst = store.beginAct('s', 'first'), endSecond = store.beginAct('s', 'second');
assert.equal(snap().acting.get('s'), 'first');
endFirst(); endFirst();
assert.equal(snap().acting.get('s'), 'second');
endSecond();
assert.equal(snap().acting.get('s'), 'second'); // Stop remains available between calls.
const endOld = store.beginAct('s', 'old');
store.pauseActs('s');
store.open('s', url);
store.close('s');
assert(store.isActPaused('s') && !snap().acting.has('s'));
store.resumeActs('s');
assert(!store.isActPaused('s'));
store.beginAct('s', 'new')();
endOld();
assert.equal(snap().acting.get('s'), 'new');
store.pauseActs('t');
store.clearAll();
assert(!snap().acting.size && !snap().actPaused.size);

const ds = new BrowserStore(), dsnap = ds.getSnapshot;
const a1 = ds.open('a', url)!, a2 = ds.open('a', url + '2')!, bTab = ds.open('b', url)!;
// Presence is allowed while nothing is full screen or only the same session is full screen.
const offPresence = ds.registerPresence('a');
assert(ds.isPresent('a'));
ds.show('b');
assert.equal(dsnap().shownSessionId, 'b');
assert.equal(dsnap().activeTabBySession.get('b'), bTab);
assert(!ds.isPresent('a')); // Another session's full screen takes presence.
ds.show(null);
assert.equal(dsnap().shownSessionId, null);
assert(ds.isPresent('a')); // Nothing full screen.
offPresence();
assert(!ds.isPresent('a'));
ds.show('missing'); // No active tab: ignored.
assert.equal(dsnap().shownSessionId, null);
ds.show('a');
assert.equal(dsnap().activeTabBySession.get('a'), a2);
ds.closeTab(a2);
assert.equal(dsnap().activeTabBySession.get('a'), a1); // Falls back to the remaining tab.
ds.closeTab(a1);
assert.equal(dsnap().shownSessionId, null); // Shown session has no tab left.
ds.clearAll();
ds.open('d', 'https://gateway.example:8080/');
ds.show('d');
ds.setGatewayOrigin('https://Gateway.Example.:8443');
assert.equal(dsnap().tabs.length, 0);
assert.equal(dsnap().shownSessionId, null);
const eTab = ds.open('e', 'https://other.example/')!;
ds.show('e');
ds.setGatewayOrigin('https://another.example');
assert.equal(dsnap().shownSessionId, 'e'); // Unaffected tabs keep their full-screen state.
assert.equal(dsnap().activeTabBySession.get('e'), eTab);
ds.clearAll();
assert.equal(dsnap().tabs.length, 0);
assert.equal(dsnap().shownSessionId, null);

// Global 8-tab eviction protects the full-screen session and ignores duplicate tab opens.
{
  const es = new BrowserStore(), esnap = es.getSnapshot;
  const shownOld = es.open('shown', url + 's1')!;
  const oldestOther = es.open('e1', url + 'o1')!;
  const other2 = es.open('e2', url + 'o2')!;
  const five = Array.from({ length: 5 }, (_, i) => es.open('e3', url + `f${i}`)!);
  assert.equal(esnap().tabs.length, 8);
  const before = esnap().tabs.find(t => t.id === shownOld)!.lastUsedAt;
  es.show('shown');
  assert.ok(esnap().tabs.find(t => t.id === shownOld)!.lastUsedAt > before); // show() refreshed it.
  es.open('e4', url + 'o3');
  assert.equal(esnap().tabs.length, 8);
  assert(esnap().tabs.some(t => t.id === shownOld)); // The shown session's tab survives.
  assert(!esnap().tabs.some(t => t.id === oldestOther)); // Oldest non-shown tab evicted instead.
  assert(esnap().tabs.some(t => t.id === other2));
  assert(five.every(id => esnap().tabs.some(t => t.id === id)));
}

function run(script: string, innerText: string) {
  let raw = '';
  const window = { ReactNativeWebView: { postMessage(data: string) { raw = data; } } };
  new Function('window', 'document', 'location', script)(window, { title: 'Page', body: { innerText } }, { href: url });
  return raw;
}
const body = '  ABC   \r\n\n\n\nDEF \t ', token = 'token"1';
const raw = run(buildReadScript(token), body);
assert.deepEqual(parseReadMessage(raw, token), { url, title: 'Page', text: 'ABC\n\nDEF', start: 0, end: 8, total: 8 });
for (const [range, start, end] of [[{}, 0, 24000], [{ count: 30000 }, 0, 24000], [{ count: 0, start: -5 }, 0, 1],
  [{ start: 26000 }, 25000, 25000], [{ start: 24999, count: 10 }, 24999, 25000]] as const) {
  const message = run(buildReadScript(token, range), 'x'.repeat(25000));
  assert.deepEqual(parseReadMessage(message, token, range), { url, title: 'Page', text: 'x'.repeat(end - start), start, end, total: 25000 });
}
for (const bad of ['invalid', 'null', '[]', raw + ' '.repeat(230000), ...[
  { token: 'wrong' }, { type: 'other' }, { url: 'file:///bad' }, { url: url + 'x'.repeat(8200) },
  { title: 1 }, { title: 'x'.repeat(4097) }, { text: [] }, { text: 'x'.repeat(24001) }, { start: '0' },
  { end: 9 }, { total: -1 }, { total: 8.1 }, { total: 7 }, { error: true },
].map(patch => JSON.stringify({ ...JSON.parse(raw), ...patch }))]) assert.equal(parseReadMessage(bad, token), null);
assert.equal(parseReadMessage(raw, token, { count: 1 }), null);

for (const action of ['back', 'forward', 'reload']) assert.deepEqual(toActAction({ action }), { nav: action });
for (const action of ['hold', 'strobe']) {
  assert.deepEqual(toActAction({ action, ref: 'ignored', selector: 'ignored' }), { action: { kind: action } });
}
assert.deepEqual(toActAction({ action: 'unpin' }), { action: { kind: 'unpin' } });
assert.deepEqual(toActAction({ action: 'type', selector: '#id', text: '', submit: true }),
  { action: { kind: 'type', selector: '#id', text: '', submit: true } });
assert.deepEqual(toActAction({ action: 'press', ref: 'a', key: 'a', allow_shortcut: true }),
  { action: { kind: 'press', ref: 'a', key: 'a', allowShortcut: true } });
for (const [max, clamped] of [[0, 1], [12, 12], [121, 120]]) {
  assert.deepEqual(toActAction({ action: 'elements', full: false, max }), { action: { kind: 'elements', full: false, max: clamped } });
}
for (const action of ['pin', 'type', 'press', 'hover', 'click', 'constructor', '__proto__']) {
  assert('error' in toActAction({ action, key: 'x', text: 'x' }));
}
for (const fields of [{ amount: Infinity }, { amount: 1e9 }, { amount: '3' }, { max: 0.2 }, { max: NaN }, { full: 1 },
  { allow_shortcut: 'true' }, { submit: [] }, { to: 'left' }, { ref: 3 }, { text: 'a'.repeat(10001) },
  { ref: 'a'.repeat(201) }, { selector: 'a'.repeat(1001) }, { key: 'a'.repeat(65) }]) {
  assert('error' in toActAction({ action: 'scroll', ...fields }));
}
const answer = (token: string, result: unknown) => JSON.stringify({ type: PREVIEW_ACT_MESSAGE, token, result });
const ok = { success: true }, validAnswer = answer(token, ok);
assert.deepEqual(toActAction({ action: 'click', selector: 'a', nativeTap: true }), { action: { kind: 'click', selector: 'a' } });
const tapRequest = (token: string, x: unknown = 0.25, y: unknown = 0.75) => JSON.stringify({ type: PREVIEW_ACT_MESSAGE, token, tap: { x, y } });
assert.deepEqual(parseTapRequest(tapRequest(token, 0, 1), token), { x: 0, y: 1 });
assert.equal(parseActMessage(tapRequest(token), token), null);
for (const raw of [tapRequest('other'), tapRequest(token, -1), tapRequest(token, 1, 1.1), tapRequest(token, '1'),
  tapRequest(token, null), tapRequest(token).replace('0.25', '1e999'), tapRequest(token) + ' '.repeat(262144), validAnswer]) {
  assert.equal(parseTapRequest(raw, token), null);
}
const paused = 'ユーザーが操作を停止しました（「再開」をタップするまで操作できません）';
for (const bad of [null, {}, 'malformed', '[]', 'null', answer('other', ok), validAnswer.replace(PREVIEW_ACT_MESSAGE, 'other'),
  validAnswer + ' '.repeat(262144), answer(token, { ...ok, extra: 'あ'.repeat(90000) })]) assert.equal(parseActMessage(bad, token), null);
const button = { ref: 'btn-send', role: 'button', label: 'Send', selector: '#send', disabled: false };
const clean = { ...ok, elements: [button], point: { x: 2, y: 4 }, delta: { added: [button], changed: [{ ref: 'x', value: 'v' }],
  removed: ['a'], rebound: ['b'], same: 1 } };
assert.deepEqual(parseActMessage(answer(token, { ...clean, extra: true, url: 'file:///bad', elements: [{ ...button, extra: 1 }],
  point: { ...clean.point, z: 9 }, delta: { ...clean.delta, extra: 2, changed: [{ ref: 'x', value: 'v', extra: true }] } }), token), clean);
for (const patch of [{ success: 1 }, { point: { x: 2, y: '4' } }, { typable: 1 }, { url: url + 'a'.repeat(8192) },
  { acted: 'a'.repeat(301) }, { title: 'a'.repeat(4097) }, { tag: 'a'.repeat(65) }, { error: 'a'.repeat(1001) },
  { elements: Array(121).fill(button) }, { elements: [{ ...button, disabled: 'no' }] }, { elements: [{ ref: 'x' }] },
  { elements: [{ ...button, value: 'x'.repeat(201) }] }, { delta: { added: Array(121).fill(button) } },
  { delta: { same: -1 } }, { delta: { same: 1e16 } }, { delta: { removed: [3] } }, { delta: { rebound: Array(1001).fill('x') } },
  { delta: { changed: Array(501).fill({ ref: 'x' }) } }]) {
  assert.deepEqual(parseActMessage(answer(token, { ...ok, ...patch }), token),
    { success: false, error: 'The page answered with an invalid result.' });
}

Object.assign(globalThis, { __DEV__: true });
let send: (frame: object) => void, drop: () => void;
const replies: any[] = [], identities: unknown[] = [];
const openRequests: object[] = [];
const gateway = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  fetch(req, server) {
    if (!server.upgrade(req, { headers: { 'Sec-WebSocket-Protocol': 'hermes-gateway-v1' } })) return new Response(null, { status: 400 });
  },
  websocket: {
    open(ws) {
      send = frame => ws.send(JSON.stringify({ jsonrpc: '2.0', ...frame }));
      drop = () => ws.close();
      send({ method: 'event', params: { type: 'gateway.ready', payload: {} } });
    },
    message(ws, frame) {
      const msg = JSON.parse(String(frame));
      if (!msg.method) { replies.push(msg); return; }
      if (msg.method === 'client.capabilities' && msg.params.client) identities.push(msg.params.client);
      const result = msg.method === 'client.capabilities' ? { declines_not_shown: true, open_requests: openRequests.splice(0) } :
        msg.method === 'runtime.describe' ? { profile_id: '/profiles/default' } : { profiles: [] };
      ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    },
  },
});
const client = new HermesClient({
  storage: { load: async () => null, save: async () => {}, clear: async () => {} },
  createSocket: (url, protocols) => {
    const socket = new WebSocket(url, protocols);
    const send = socket.send.bind(socket);
    socket.send = frame => {
      if (typeof frame === 'string' && JSON.parse(frame).id === 'failed-send') {
        socket.send = send;
        throw Error('simulated send failure');
      }
      send(frame);
    };
    return socket;
  },
});
// Dev attach supplies the real socket but has no identity. Model the live account independently of switchAccount.
const origin = 'https://Gateway.Example.:8443';
const scope = (subject: string) => accountScopeKey({ origin, subject });
const aScope = scope('a'), bScope = scope('b'), cScope = scope('c'), dScope = scope('d');
const snapshot = client.getSnapshot.bind(client);
let username: string | null = 'a', demo = false, connecting = false;
client.getSnapshot = () => ({ ...snapshot(), origin, username, demo, state: connecting ? 'connecting' : snapshot().state });
const connect = () => client.connectDevAttach({ url: `ws://127.0.0.1:${gateway.port}`, ticket: 'test' });
const changeAccount = (scope: string | null) => switchAccount(scope, {
  storage: { getAllKeys: async () => [], multiRemove: async () => {} },
  drafts: { retain: async () => {} }, sweepCache() {},
});
let owner: string | null = aScope, reads = 0, clears = 0, failDirty = false;
const writes: (string | null)[] = [];
let finishClear: (() => void) | undefined, pause = false, fail = false;
let lastToken = '', timeoutMs = 120;
const detach = attachInAppBrowser(client, store, {
  token: () => lastToken = crypto.randomUUID(), get timeoutMs() { return timeoutMs; },
  owner: {
    async read() { reads++; return owner; },
    async write(scope) {
      writes.push(scope);
      if (failDirty && scope === 'dirty') throw Error('dirty write failed');
      owner = scope;
    },
  },
  async clearData() {
    clears++;
    if (fail) throw Error('clear failed');
    if (pause) await new Promise<void>(resolve => { finishClear = resolve; });
  },
});
const event = (type: string, payload: unknown, session_id?: string) => send({ method: 'event', params: { type, payload, session_id } });
const cardUrl = url + 'card';
const tapCard = (sessionId: string, label?: string) => tapPreviewCard(
  { open: openPreviewCard, show: (id) => store.show(id) }, sessionId, { url: cardUrl, label });
const request = (id: string, method = 'preview.read') => send({ id, method, params: { session_id: 's', start: 2, count: 4 } });
const act = (id: string, action = 'elements', fields = {}) => send({ id, method: 'preview.act', params: { session_id: 's', action, ...fields } });
const resultOf = async (id: string) => JSON.parse((await reply(id)).result.value);
const navigation: string[] = [];
const controller = (scripts: string[]) => ({ inject: (script: string) => scripts.push(script),
  goBack: () => navigation.push('back'), goForward: () => navigation.push('forward'), reload: () => navigation.push('reload') });
async function until(test: () => boolean) {
  const end = Date.now() + 2000;
  while (!test()) { assert(Date.now() < end, 'timed out'); await Bun.sleep(3); }
}
async function reply(id: string) {
  await until(() => replies.some(r => r.id === id));
  return replies.find(r => r.id === id);
}
try {
  await client.signOut();
  await client.signOut();
  assert.deepEqual([reads, clears], [0, 0]); // signed_out snapshots alone
  await changeAccount(aScope); // cold start with a persisted owner
  await Bun.sleep(0);
  assert.deepEqual([reads, clears, writes], [1, 0, []]);
  await connect();
  await until(() => identities.length === 1);
  assert.deepEqual(identities[0], { name: 'hermate', kind: 'mobile', version: APP_VERSION });
  for (const method of ['preview.act', 'terminal.read', 'window.read', 'preview.read', 'theme.apply']) {
    request(method, method);
    assert.equal((await reply(method)).error.code, 4404);
  }
  event('preview.open', { url: 'http://gateway.example:9000/' }, 'gateway');
  await until(() => snap().notice.has('gateway'));
  assert.match(snap().notice.get('gateway')!, /Gateway のページ/);
  event('preview.open', { url });
  event('preview.open', { url: 1 }, 's');
  event('preview.open', { url: 'http://localhost' }, 's');
  await until(() => snap().notice.has('s'));
  assert.equal(snap().tabs.length, 0);
  event('preview.open', { url, label: 'Example' }, 's');
  event('preview.close', { url: false }, 's');
  event('preview.open', { url }, 'other');
  await until(() => snap().tabs.length === 2);
  const tab = snap().activeTabBySession.get('s')!;
  act('hidden-act');
  assert.equal((await reply('hidden-act')).error.code, 4404);
  act('invalid-session', 'elements', { session_id: ' ' });
  assert.equal((await reply('invalid-session')).error.code, 4404);
  request('hidden');
  assert.equal((await reply('hidden')).error.code, 4404);
  const hide = store.registerPresence('s'), hideAgain = store.registerPresence('s');
  hide();
  hide();
  store.show('other');
  act('covered-act');
  assert.equal((await reply('covered-act')).error.code, 4404);
  request('covered');
  assert.equal((await reply('covered')).error.code, 4404);
  store.show('s');
  assert(store.isPresent('s'));
  store.show(null);
  act('loading-act');
  assert.match((await resultOf('loading-act')).error, /still loading/);
  request('loading');
  const loading = JSON.parse((await reply('loading')).result.value);
  assert.match(loading.note, /loading/);
  assert.deepEqual([loading.start, loading.end, loading.total_chars, loading.text], [0, 0, 0, '']);
  store.patchTab(tab, { loading: false });
  act('no-controller', 'reload');
  assert.match((await resultOf('no-controller')).error, /No live page/);
  request('no-reader');
  assert.match(JSON.parse((await reply('no-reader')).result.value).note, /Retry/);
  const early: string[] = [];
  const stopEarly = registerPageController(tab, controller(early));
  request('blur');
  await until(() => early.length === 1);
  hideAgain();
  handlePageMessage(tab, run(early[0], body));
  assert.equal((await reply('blur')).error.code, 4404);
  const hideChat = store.registerPresence('s');
  request('switched');
  await until(() => early.length === 2);
  const switched = store.open('s', url + 'new')!;
  handlePageMessage(tab, run(early[1], body));
  const stale = JSON.parse((await reply('switched')).result.value);
  assert.match(stale.note, /Retry/);
  assert.equal(stale.text, '');
  assert.equal(stale.active_tab_id, undefined);
  store.closeTab(switched);
  for (const [id, reportedUrl] of [['origin', 'https://other.example/'], ['path', url + 'reported'], ['changed', url]]) {
    const index = early.length;
    request(id);
    await until(() => early.length > index);
    if (id === 'changed') store.patchTab(tab, { url: url + 'navigated' });
    handlePageMessage(tab, JSON.stringify({ ...JSON.parse(run(early[index], body)), url: reportedUrl }));
    const result = JSON.parse((await reply(id)).result.value);
    assert.equal(result.url, id === 'changed' ? url + 'navigated' : url);
    if (id === 'path') assert.equal(result.text, 'C\n\nD');
    else {
      assert.match(result.note, /Retry/);
      assert.equal(result.text, '');
    }
  }
  store.patchTab(tab, { url });
  stopEarly();
  const acts: string[] = [];
  const stopActs = registerPageController(tab, controller(acts));
  for (const [id, action, fields, pattern] of [
    ['vault-act', 'vault', {}, /vault/], ['vault-field', 'elements', { vault: { operation: 'evaluate', expression: 'bad' } }, /vault/],
    ['unknown-act', 'other', {}, /elements.*unpin/], ['bad-type', 'type', { ref: 'field' }, /text/],
    ['bad-press', 'press', { ref: 'field' }, /key/], ['bad-click', 'click', {}, /ref/],
    ['no-back', 'back', {}, /back/], ['no-forward', 'forward', {}, /forward/],
  ] as const) {
    act(id, action, fields);
    const result = await resultOf(id);
    assert.equal(result.success, false);
    assert.match(result.error, pattern);
  }
  assert.deepEqual([acts, navigation], [[], []]);
  store.patchTab(tab, { canGoBack: true, canGoForward: true });
  for (const nav of ['back', 'forward', 'reload']) {
    act(nav, nav);
    assert.deepEqual(await resultOf(nav), { success: true, acted: nav, note: 'Page is loading — call elements to see what is on it.' });
  }
  assert.deepEqual(navigation, ['back', 'forward', 'reload']);
  act('click', 'click', { ref: 'btn-send' });
  act('click', 'click', { ref: 'btn-send' }); // Duplicate delivery while pending.
  act('queued');
  act('barrier', 'unknown');
  await reply('barrier');
  assert.equal(acts.length, 1);
  assert.equal(snap().acting.get('s'), 'クリック中');
  assert.ok(acts[0].endsWith(',"https://example.org");true;'));
  const clickToken = lastToken;
  const wrong = answer(clickToken, { success: false });
  handlePageMessage('other', wrong);
  handlePageMessage(tab, wrong, 'https://other.example');
  handlePageMessage(tab, answer(clickToken, { ...ok, url: 'https://other.example/' }), url);
  handlePageMessage(tab, answer('different', ok));
  handlePageMessage(tab, answer(clickToken, clean), url);
  assert.deepEqual(await resultOf('click'), clean);
  await until(() => acts.length === 2);
  handlePageMessage(tab, wrong); // Late duplicate cannot answer the queued request.
  handlePageMessage(tab, answer(lastToken, ok));
  assert.deepEqual(await resultOf('queued'), ok);
  assert.equal(snap().acting.get('s'), 'ページを確認中');

  act('stop-now');
  act('stop-queued', 'reload');
  act('stop-sync', 'unknown');
  await reply('stop-sync');
  assert.equal(acts.length, 3);
  store.pauseActs('s');
  handlePageMessage(tab, answer(lastToken, ok));
  for (const id of ['stop-now', 'stop-queued']) {
    assert.deepEqual(await resultOf(id), { success: false, error: paused });
  }
  act('paused', 'reload');
  assert.equal((await resultOf('paused')).error, paused);
  assert.equal(navigation.length, 3);
  store.resumeActs('s');
  act('cancel-act');
  act('cancel-queued');
  act('resumed');
  await until(() => acts.length === 4);
  assert.match(acts[3], /"full":true/); // Stop discarded the previous inventory.
  const cancelled = lastToken;
  for (const id of ['cancel-queued', 'cancel-act']) event('request.cancel', { id, method: 'preview.act', reason: 'cancelled' });
  await until(() => acts.length === 5);
  assert.match(acts[4], /"full":true/); // Cancellation discarded the next one too.
  handlePageMessage(tab, answer(cancelled, { success: false }));
  const inventory = { ...ok, elements: [] };
  handlePageMessage(tab, answer(lastToken, inventory));
  assert.deepEqual(await resultOf('resumed'), inventory);

  act('budget-first');
  act('budget-second');
  await until(() => acts.length === 6);
  assert.doesNotMatch(acts[5], /"full":true/);
  await Bun.sleep(75);
  assert.equal(acts.length, 6);
  handlePageMessage(tab, answer(lastToken, ok));
  assert.deepEqual(await resultOf('budget-first'), ok);
  await until(() => acts.length === 7);
  await Bun.sleep(75); // Past arrival + 120ms, before injection + 120ms.
  handlePageMessage(tab, answer(lastToken, ok));
  assert.match((await resultOf('budget-second')).error, /did not answer/);
  timeoutMs = 3000; // Longer than reply()'s limit: navigation must finish early.
  act('navigated', 'click', { selector: 'a' });
  await until(() => acts.length === 8);
  assert.match(acts[7], /"full":true/); // Timeout, then a non-elements verb.
  store.patchTab(tab, { url: url + 'nav' });
  const navigated = await resultOf('navigated');
  assert.deepEqual([navigated.success, navigated.acted, navigated.url], [true, 'click', url + 'nav']);
  assert.match(navigated.note, /probably navigating/);
  timeoutMs = 120;
  act('spa');
  await until(() => acts.length === 9);
  assert.match(acts[8], /"full":true/); // Navigation grace elapsed.
  store.patchTab(tab, { url });
  handlePageMessage(tab, answer(lastToken, { ...ok, url }));
  assert.deepEqual(await resultOf('spa'), { ...ok, url });
  act('same-url');
  await until(() => acts.length === 10);
  store.patchTab(tab, { loading: true });
  store.patchTab(tab, { loading: false });
  assert.match((await resultOf('same-url')).note, /probably navigating/);
  store.patchTab(tab, { loading: true });
  act('switch-before');
  act('switch-sync', 'unknown');
  await reply('switch-sync');
  const temporary = store.open('s', url + 'temporary')!;
  assert.equal((await reply('switch-before')).error.code, 4404);
  assert(!snap().acting.has('s'));
  assert.equal(acts.length, 10);
  store.patchTab(temporary, { loading: false });
  const offTemporary = registerPageController(temporary, controller(acts));
  act('closed-act');
  await until(() => acts.length === 11);
  assert.doesNotMatch(acts[10], /"full":true/); // A different tab has its own baseline.
  store.closeTab(temporary);
  assert(!snap().acting.has('s'));
  handlePageMessage(temporary, answer(lastToken, ok));
  assert.equal((await resultOf('closed-act')).success, false);
  offTemporary();
  store.patchTab(tab, { loading: false });
  act('blur-after');
  await until(() => acts.length === 12);
  assert.match(acts[11], /"full":true/);
  store.show('other');
  assert.equal((await resultOf('blur-after')).success, false);
  assert(!snap().acting.has('s'));
  store.show(null);
  act('cancel-only');
  await until(() => acts.length === 13);
  assert.match(acts[12], /"full":true/);
  event('request.cancel', { id: 'cancel-only', method: 'preview.act', reason: 'cancelled' });
  act('cancel-sync', 'unknown');
  await reply('cancel-sync');
  assert(!snap().acting.has('s'));
  act('origin-guard', 'click', { selector: 'button' });
  await until(() => acts.length === 14);
  const guard = { success: false, error: PREVIEW_ORIGIN_CHANGED };
  handlePageMessage(tab, answer(lastToken, { ...guard, title: 'new page' }), 'https://other.example/');
  assert.deepEqual(await resultOf('origin-guard'), guard);
  act('stale-ref', 'click', { ref: 'gone' });
  await until(() => acts.length === 15);
  assert.match(acts[14], /"full":true/);
  handlePageMessage(tab, answer(lastToken, { success: false, error: 'stale ref' }));
  assert.equal((await resultOf('stale-ref')).success, false);
  act('recover');
  await until(() => acts.length === 16);
  assert.match(acts[15], /"full":true/); // A failed act didn't deliver the inventory.
  handlePageMessage(tab, answer(lastToken, inventory));
  assert.deepEqual(await resultOf('recover'), inventory);

  act('failed-send');
  await until(() => acts.length === 17);
  assert.doesNotMatch(acts[16], /"full":true/);
  handlePageMessage(tab, answer(lastToken, inventory));
  assert(!snap().acting.has('s'));
  act('failed-send');
  assert.deepEqual(await resultOf('failed-send'), inventory);
  assert.equal(acts.length, 17); // Replay returns the cached answer without injecting again.
  act('after-send-failure');
  await until(() => acts.length === 18);
  assert.match(acts[17], /"full":true/);
  handlePageMessage(tab, answer(lastToken, inventory));
  await reply('after-send-failure');
  stopActs();
  const moved = { success: false, error: 'The page navigated before the click could be sent. Call elements to see the current page.' };
  for (const code of ['success', 'E_BROWSER_TAP', 'E_BROWSER_TAP_UNAVAILABLE', 'paused', 'finished', 'late', 'navigated', 'cross-origin']) {
    const id = `tap-${code}`;
    const injections: string[] = [], taps: number[][] = [];
    let rejectLate: () => void;
    const offTap = registerPageController(tab, { ...controller(injections), async tap(x, y) {
      taps.push([x, y]);
      if (code === 'late') await new Promise<void>((_, reject) => { rejectLate = () => reject({ code: 'E_BROWSER_TAP_UNAVAILABLE' }); });
      if (code !== 'success') throw { code };
    } });
    act(id, 'click', { selector: 'a' });
    await until(() => injections.length === 1);
    assert.match(injections[0], /"nativeTap":true/);
    const original = lastToken, msg = tapRequest(original);
    handlePageMessage('other', msg, url);
    handlePageMessage(tab, tapRequest('wrong-token'), url);
    assert.equal(taps.length, 0);
    if (code === 'cross-origin') handlePageMessage(tab, msg, 'https://other.example');
    if (code === 'paused') store.pauseActs('s');
    if (code === 'finished') handlePageMessage(tab, answer(original, ok));
    if (code === 'navigated') store.patchTab(tab, { loading: true }); // a stale request must not tap the next page
    handlePageMessage(tab, msg, url);
    handlePageMessage(tab, msg, url);
    assert.deepEqual(taps, ['paused', 'finished', 'navigated', 'cross-origin'].includes(code) ? [] : [[0.25, 0.75]]);
    if (code === 'E_BROWSER_TAP_UNAVAILABLE') {
      await until(() => injections.length === 2);
      assert.notEqual(lastToken, original);
      assert.match(injections[1], /"nativeTap":false/);
      handlePageMessage(tab, answer(original, { success: false }));
    }
    await Promise.resolve();
    handlePageMessage(tab, answer(lastToken, ok));
    if (code === 'late') rejectLate!();
    assert.deepEqual(await resultOf(id), code === 'paused' ? { success: false, error: paused }
      : ['navigated', 'cross-origin'].includes(code) ? moved : ok);
    assert.equal(injections.length, code === 'E_BROWSER_TAP_UNAVAILABLE' ? 2 : 1);
    if (code === 'paused') store.resumeActs('s');
    if (code === 'navigated') store.patchTab(tab, { loading: false });
    offTap();
  }
  const pauseScripts: string[] = [];
  const pauseTab = store.open('r', url + '?code=secret')!;
  store.patchTab(pauseTab, { loading: false, title: 'Paused Secret Title' });
  const offPause = registerPageController(pauseTab, controller(pauseScripts));
  const offPausePresence = store.registerPresence('r');
  const readPause = (id: string) => send({ id, method: 'preview.read', params: { session_id: 'r', start: 0, count: 50 } });
  const assertPausedRead = (raw: string, id: string) => {
    const result = JSON.parse(raw);
    assert.match(result.note, /paused/i);
    assert.deepEqual(result, { note: result.note, text: '' });
    // No page-derived metadata may leak while paused (url, title, tab label/urls, text).
    assert.ok(!raw.includes('code=secret') && !raw.includes('Paused Secret Title') && !raw.includes('Example'), id);
    return result;
  };
  store.pauseActs('r');
  readPause('paused-new');
  assertPausedRead((await reply('paused-new')).result.value, 'paused-new');
  assert.equal(pauseScripts.length, 0); // Suppressed reads never inject a script.
  store.resumeActs('r');
  readPause('paused-pending');
  await until(() => pauseScripts.length === 1);
  store.pauseActs('r');
  assertPausedRead((await reply('paused-pending')).result.value, 'paused-pending');
  handlePageMessage(pauseTab, run(pauseScripts[0], body)); // Late page answer is ignored.
  await Bun.sleep(20);
  assert.equal(replies.filter(r => r.id === 'paused-pending').length, 1);
  // A tab switch while paused also answers with the fixed paused payload only.
  const pauseExtra = store.open('r', url + '?code=secret2')!;
  store.patchTab(pauseExtra, { loading: false, title: 'Changed Secret Title' });
  readPause('paused-tab-changed');
  const changedRaw = (await reply('paused-tab-changed')).result.value;
  assertPausedRead(changedRaw, 'paused-tab-changed');
  assert.ok(!changedRaw.includes('Changed Secret Title') && !changedRaw.includes('code=secret2'));
  store.closeTab(pauseExtra);
  store.resumeActs('r');
  readPause('paused-resumed');
  await until(() => pauseScripts.length === 2);
  handlePageMessage(pauseTab, run(pauseScripts[1], body));
  const resumedRead = JSON.parse((await reply('paused-resumed')).result.value);
  assert.equal(resumedRead.text, 'ABC\n\nDEF');
  assert.equal(resumedRead.title, 'Page');
  assert.equal(resumedRead.note, undefined);
  offPause();
  offPausePresence();
  store.closeTab(pauseTab);
  const scripts: string[] = [];
  const unregister = registerPageController(tab, controller(scripts));
  store.patchTab(tab, { loading: true });
  request('success');
  event('preview.open', { url: url + 'sync' }, 'other');
  await until(() => snap().tabs.length === 3);
  assert.equal(scripts.length, 0);
  store.patchTab(tab, { loading: false });
  const success = run(scripts[0], body);
  handlePageMessage('another', success);
  handlePageMessage(tab, raw);
  handlePageMessage(tab, success);
  handlePageMessage(tab, success);
  assert.deepEqual(JSON.parse((await reply('success')).result.value), {
    kind: 'url', url, title: 'Page', text: 'C\n\nD', start: 2, end: 6, total_chars: 8, active_tab_id: tab,
    tabs: [{ id: tab, kind: 'url', label: 'Example', url }],
  });
  request('timeout');
  assert.match(JSON.parse((await reply('timeout')).result.value).note, /timed out/);
  request('cancel');
  await until(() => scripts.length === 3);
  event('request.cancel', { id: 'cancel', method: 'preview.read', reason: 'cancelled' });
  request('closed');
  await until(() => scripts.length === 4);
  handlePageMessage(tab, run(scripts[2], body));
  event('preview.close', {}, 's');
  assert.equal((await reply('closed')).error.code, 4404);
  act('no-tab');
  assert.equal((await reply('no-tab')).error.code, 4404);
  unregister();
  const next = store.open('s', url)!;
  store.patchTab(next, { loading: false });
  const off = registerPageController(next, controller(scripts));
  request('disconnect');
  await until(() => scripts.length === 5);
  act('disconnect-act', 'click', { selector: 'button' });
  act('disconnect-queued', 'reload');
  await until(() => scripts.length === 6);
  drop!();
  await until(() => client.getSnapshot().state === 'offline');
  assert.equal(snap().activeTabBySession.get('s'), next);
  assert(!snap().acting.has('s'));
  store.show('other');
  openRequests.push({ id: 'disconnect-act', method: 'preview.act', params: { session_id: 's', action: 'click', selector: 'button' } });
  await connect();
  assert.deepEqual(await resultOf('disconnect-act'), { success: false,
    error: 'The connection dropped while this action was running, so it may already have happened. Call elements to check the page before retrying.' });
  store.show(null);
  // v1.1.2 deduplicates answered IDs per socket. A new socket can reuse an ID in another session.
  act('recover', 'elements', { session_id: 'unshown' });
  await until(() => replies.filter(r => r.id === 'recover').length === 2);
  assert.equal(replies.filter(r => r.id === 'recover')[1].error.code, 4404);
  for (const id of ['reload', 'click']) {
    const original = await reply(id);
    act(id, id, { ref: 'btn-send' });
    await until(() => replies.filter(r => r.id === id).length === 2);
    assert.deepEqual(replies.filter(r => r.id === id)[1], original);
  }
  assert.equal(navigation.length, 3);
  assert.equal(scripts.length, 6);
  request('account');
  await until(() => scripts.length === 7);
  act('account-act');
  await until(() => scripts.length === 8);
  assert.match(scripts[7], /"full":true/); // Disconnect.
  const accountToken = lastToken;
  handlePageMessage(next, run(scripts[4], body));
  const leave = enterDemoAccount();
  assert.equal(snap().tabs.length, 0);
  handlePageMessage(next, run(scripts[6], body));
  handlePageMessage(next, answer(accountToken, ok));
  assert(!snap().acting.size);
  assert.equal(navigation.length, 3);
  await Bun.sleep(0);
  assert.deepEqual([reads, clears, writes], [1, 0, []]); // demo never touches ownership
  act('back', 'back'); // Answered on the previous socket only. No replay cache across accounts.
  await until(() => replies.filter(r => r.id === 'back').length === 2);
  assert.equal(replies.filter(r => r.id === 'back')[1].error.code, 4404);
  leave();
  off();
  hideChat();
  await Bun.sleep(0);
  assert.deepEqual([reads, clears, writes], [2, 0, []]);
  pause = true;
  username = 'b';
  await changeAccount(bScope);
  await until(() => !!finishClear);
  assert.equal(owner, 'dirty');
  username = 'c';
  await changeAccount(cScope);
  assert.equal(clears, 1);
  // A preview-card tap goes through the same gate: refused with the clearing notice while the clear is in flight.
  assert.equal(tapCard('card', 'Card'), false);
  assert.match(snap().notice.get('card')!, /消去中/);
  assert.equal(snap().shownSessionId, null);
  assert(!snap().tabs.some(t => t.sessionId === 'card'));
  store.setNotice('card', null);
  event('preview.open', { url }, 's');
  await until(() => snap().notice.has('s'));
  assert.equal(snap().tabs.length, 0);
  pause = false;
  finishClear!();
  await Bun.sleep(0);
  assert.deepEqual([clears, writes, owner], [2, ['dirty', bScope, 'dirty', cScope], cScope]);
  await changeAccount(null);
  await Bun.sleep(0);
  assert.deepEqual([clears, writes, owner], [3, ['dirty', bScope, 'dirty', cScope, 'dirty', null], null]);
  fail = true;
  username = 'd';
  await changeAccount(dScope);
  await Bun.sleep(0);
  assert.deepEqual([clears, owner], [4, 'dirty']);
  fail = false;
  event('preview.open', { url }, 's');
  await until(() => snap().notice.has('s'));
  assert.match(snap().notice.get('s')!, /消去できない/);
  assert.equal(snap().tabs.length, 0);
  assert.deepEqual([clears, owner], [5, dScope]);
  event('preview.open', { url }, 's');
  await until(() => snap().tabs.length === 1);
  fail = true;
  await changeAccount(null);
  await Bun.sleep(0);
  assert.deepEqual([clears, owner], [6, 'dirty']);
  fail = false;
  // After a failed clear, a card tap is refused with the failure notice; once the retry clear verifies, it opens.
  assert.equal(tapCard('card', 'Card'), false);
  assert.match(snap().notice.get('card')!, /消去できない/);
  assert.equal(snap().shownSessionId, null);
  assert(!snap().tabs.some(t => t.sessionId === 'card'));
  await until(() => owner === dScope);
  assert.deepEqual([clears, owner], [7, dScope]);
  assert.equal(tapCard('card', 'Card'), true);
  const cardTab = snap().tabs.find(t => t.sessionId === 'card')!;
  assert.equal(cardTab.url, cardUrl);
  assert.equal(cardTab.label, 'Card');
  assert.equal(snap().shownSessionId, 'card');
  store.closeTab(cardTab.id);
  store.setNotice('card', null);
  store.show(null);
  await changeAccount(dScope);
  await Bun.sleep(0);
  assert.deepEqual([clears, owner], [7, dScope]);

  failDirty = true;
  await changeAccount(null);
  await Bun.sleep(0);
  assert.deepEqual([clears, owner], [7, dScope]);
  failDirty = false;
  pause = true;
  await changeAccount(dScope);
  await until(() => clears === 8);
  event('preview.open', { url }, 's');
  await until(() => snap().notice.has('s'));
  assert.equal(snap().tabs.length, 0);
  finishClear!();
  await until(() => owner === dScope);
  event('preview.open', { url }, 's');
  await until(() => snap().tabs.length === 1);

  connecting = true;
  demo = true;
  event('preview.open', { url }, 'demo');
  request('sync-demo');
  await reply('sync-demo');
  assert(!snap().notice.has('demo'));
  demo = false;
  username = null;
  event('preview.open', { url }, 'unknown');
  await until(() => snap().notice.has('unknown'));
  assert.deepEqual([snap().tabs.length, clears], [1, 8]);
  username = 'a'; // New socket, still before switchAccount.
  event('preview.open', { url }, 'early');
  await until(() => clears === 9);
  assert(snap().notice.has('early'));
  assert.equal(snap().tabs.length, 0);
  await changeAccount(bScope); // A later account change wins even while the early clear is pending.
  username = 'b';
  pause = false;
  finishClear!();
  await until(() => owner === bScope);
  assert.equal(clears, 10);
  event('preview.open', { url }, 'early');
  await until(() => snap().tabs.length === 1);
  connecting = false;
  await Bun.sleep(160);
  assert.equal(replies.filter(r => r.id === 'blur').length, 1);
  assert.deepEqual(replies.filter(r => ['account', 'cancel', 'disconnect', 'account-act', 'cancel-act', 'cancel-queued', 'cancel-only', 'disconnect-queued'].includes(r.id)), []);
  for (const id of ['success', 'disconnect-act', 'closed-act', 'stop-now', 'budget-second']) {
    assert.equal(replies.filter(r => r.id === id).length, 1);
  }
} finally {
  detach();
  client.dispose();
  gateway.stop(true);
}
assert.equal(openPreviewCard('s', url), null); // Detach clears the shared card-open gate.
store.setGatewayOrigin('https://another.example');
assert(store.open('s', 'https://gateway.example:8080/'));
store.show('s');
store.setGatewayOrigin(origin);
assert.equal(snap().tabs.length, 0);
assert.equal(snap().shownSessionId, null);
for (const top of [true, false, undefined]) {
  assert.match(blockedNavigation('http://GATEWAY.EXAMPLE.:1234/', top, store.blockedHost)!, /Gateway のページ/);
  assert.equal(blockedNavigation('https://other.gateway.example/', top, store.blockedHost), null);
  for (const input of [url, 'http://example.org/']) assert.equal(blockedNavigation(input, top), null);
  for (const input of ['intent://app', 'market://details', 'mailto:a@example.org', 'tel:123', 'javascript:void(0)',
    'file:///bad', 'data:text/html,hello', 'http://localhost/', 'https://127.1/']) assert(blockedNavigation(input, top), input);
  for (const input of ['about:blank', 'about:srcdoc']) assert.equal(blockedNavigation(input, top) === null, top === false);
}
store.open('s', url);
const page = snap().tabs[0];
assert.equal(pageTitle({ ...page, url: 'https://redirect.example:8000/long' }), 'redirect.example:8000');
assert.equal(pageTitle({ ...page, label: 'Example' }), 'Example');
assert.equal(pageTitle({ ...page, label: 'Example', title: 'Page' }), 'Page');
console.log('In-app browser navigation, store, WebView read/act bridge and Gateway protocol passed');
