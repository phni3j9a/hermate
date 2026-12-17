// bun poc/test-in-app-browser.ts — the only network peer is the ephemeral gateway below.
import assert from 'node:assert/strict';
import { blockedNavigation, downloadBlocked, isCurrentView, navigationHistory, pageTitle } from '../src/features/browser/navigation';
import { BrowserStore, validateBrowserUrl } from '../src/features/browser/store';
import { attachInAppBrowser, handlePageMessage, registerPageReader } from '../src/features/browser/bridge';
import { buildReadScript, parseReadMessage } from '../src/features/browser/reader';
import { APP_VERSION } from '../src/features/settings/app-info';
import { HermesClient } from '../src/hermes/transport/client';
import { accountScopeKey } from '../src/storage/account-scope';
import { enterDemoAccount, switchAccount } from '../src/storage/account-data';

const url = 'https://example.org/';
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
const cleared = navigationHistory('cleared', stale); // initial onLoadStart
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

Object.assign(globalThis, { __DEV__: true });
let send: (frame: object) => void, drop: () => void;
const replies: any[] = [], identities: unknown[] = [];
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
      const result = msg.method === 'client.capabilities' ? { declines_not_shown: true } :
        msg.method === 'runtime.describe' ? { profile_id: '/profiles/default' } : { profiles: [] };
      ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    },
  },
});
const client = new HermesClient({
  storage: { load: async () => null, save: async () => {}, clear: async () => {} },
  createSocket: (url, protocols) => new WebSocket(url, protocols),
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
const detach = attachInAppBrowser(client, store, {
  token: () => crypto.randomUUID(), timeoutMs: 120,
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
const request = (id: string, method = 'preview.read') => send({ id, method, params: { session_id: 's', start: 2, count: 4 } });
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
  request('hidden');
  assert.equal((await reply('hidden')).error.code, 4404);
  const hide = store.registerPresence('s'), hideAgain = store.registerPresence('s');
  hide();
  hide();
  store.show('other');
  request('covered');
  assert.equal((await reply('covered')).error.code, 4404);
  store.show('s');
  assert(store.isPresent('s'));
  store.show(null);
  request('loading');
  const loading = JSON.parse((await reply('loading')).result.value);
  assert.match(loading.note, /loading/);
  assert.deepEqual([loading.start, loading.end, loading.total_chars, loading.text], [0, 0, 0, '']);
  store.patchTab(tab, { loading: false });
  request('no-reader');
  assert.match(JSON.parse((await reply('no-reader')).result.value).note, /Retry/);
  const early: string[] = [];
  const stopEarly = registerPageReader(tab, script => early.push(script));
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
  const scripts: string[] = [];
  const unregister = registerPageReader(tab, script => scripts.push(script));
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
  unregister();
  const next = store.open('s', url)!;
  store.patchTab(next, { loading: false });
  const off = registerPageReader(next, script => scripts.push(script));
  request('disconnect');
  await until(() => scripts.length === 5);
  drop!();
  await until(() => client.getSnapshot().state === 'offline');
  assert.equal(snap().activeTabBySession.get('s'), next);
  await connect();
  request('account');
  await until(() => scripts.length === 6);
  handlePageMessage(next, run(scripts[4], body));
  const leave = enterDemoAccount();
  assert.equal(snap().tabs.length, 0);
  handlePageMessage(next, run(scripts[5], body));
  await Bun.sleep(0);
  assert.deepEqual([reads, clears, writes], [1, 0, []]); // demo never touches ownership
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
  assert.deepEqual(replies.filter(r => ['account', 'cancel', 'disconnect'].includes(r.id)), []);
  assert.equal(replies.filter(r => r.id === 'success').length, 1);
} finally {
  detach();
  client.dispose();
  gateway.stop(true);
}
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
console.log('In-app browser navigation, store, WebView read bridge and Gateway protocol passed');
