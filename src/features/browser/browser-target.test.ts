/// <reference types="node" />
// bun src/features/browser/browser-target.test.ts — pure browser chat target/store/geometry policy.
import assert from 'node:assert/strict';
import { BrowserStore } from './store';
import { activeTabOf, browserChatTargetView, browserPipCopy, validateNewTabInput } from './presentation';
import { browserPreviewTransform } from './presentation';
// ---- chat browser view state is per session, cleaned on last-tab close/account clear ----
{
  const store = new BrowserStore(), snap = store.getSnapshot, url = 'https://example.org/';
  const first = store.open('s', url)!;
  assert.equal(store.chatView('s'), 'pill');
  assert.equal(store.chatView('missing'), 'pill');
  store.expandChat('missing');
  assert.equal(store.chatView('missing'), 'pill');
  store.expandChat('s');
  assert.equal(store.chatView('s'), 'dock');
  assert.equal(snap().chatViews.get('s'), 'dock');
  store.minimizeChat('s');
  assert.equal(store.chatView('s'), 'pill');
  assert.equal(snap().chatViews.has('s'), false);
  store.minimizeChat('s'); // no-op on the default
  assert.equal(snap().chatViews.size, 0);

  // Full-screen browser does not discard the PIP state (closing full screen returns to it).
  store.expandChat('s');
  store.show('s');
  assert.equal(snap().shownSessionId, 's');
  assert.equal(store.chatView('s'), 'dock');
  // Other sessions keep independent PIP state.
  const other = store.open('other', url + 'other')!;
  store.expandChat('other');
  store.minimizeChat('s');
  assert.equal(store.chatView('s'), 'pill');
  assert.equal(store.chatView('other'), 'dock');
  // Switching/closing another tab in the same session keeps its view.
  const second = store.open('s', url + '2')!;
  store.expandChat('s');
  store.closeTab(second);
  assert.equal(snap().activeTabBySession.get('s'), first);
  assert.equal(store.chatView('s'), 'dock');
  // Last tab of each session clears that session's view; shownSessionId closes as before.
  store.show('s');
  store.closeTab(first);
  assert.equal(snap().shownSessionId, null);
  assert.equal(snap().chatViews.has('s'), false);
  assert.equal(snap().chatViews.get('other'), 'dock');
  store.closeTab(other);
  assert.equal(snap().tabs.length, 0);
  assert.equal(snap().chatViews.size, 0);
  assert.equal(store.chatView('other'), 'pill');
  store.expandChat('s'); // no active tab -> ignored
  assert.equal(snap().chatViews.size, 0);

  // Account/gateway-origin clearing prunes tabs and their PIP state.
  store.open('g', url + 'g');
  store.expandChat('g');
  store.setGatewayOrigin('https://example.org');
  assert.equal(snap().tabs.length, 0);
  assert.equal(snap().chatViews.size, 0);
  store.clearAll();
  assert.equal(snap().chatViews.size, 0);
}

// ---- active tab ownership + PIP copy/fallback metadata ----
{
  const store = new BrowserStore(), snap = store.getSnapshot;
  const id = store.open('sess', 'https://shop.moon.example/path')!;
  const tab = activeTabOf(snap(), 'sess')!;
  assert.equal(tab.id, id);
  assert.equal(activeTabOf(snap(), 'other'), undefined);
  assert.equal(activeTabOf(snap(), null), undefined);
  let copy = browserPipCopy(snap(), 'sess', tab, 'レン');
  assert.equal(copy.livePreview, false); // still loading: fallback preview
  assert.equal(copy.heading, '読み込み中');
  assert.equal(copy.domain, 'shop.moon.example');
  assert.equal(copy.initial, 'S');
  assert.equal(copy.fallbackLabel, '読み込み中');

  store.patchTab(id, { loading: false, title: '月面便の通販' });
  copy = browserPipCopy(snap(), 'sess', activeTabOf(snap(), 'sess')!, 'レン');
  assert.equal(copy.livePreview, true);
  assert.equal(copy.heading, '月面便の通販');
  assert.equal(copy.detail, 'shop.moon.example');

  store.beginAct('sess', 'クリック中');
  copy = browserPipCopy(snap(), 'sess', activeTabOf(snap(), 'sess')!, 'レン');
  assert.equal(copy.heading, 'レンが操作中');
  assert.equal(copy.detail, 'shop.moon.example');
  assert.equal(copy.livePreview, true);

  store.pauseActs('sess');
  copy = browserPipCopy(snap(), 'sess', activeTabOf(snap(), 'sess')!, 'レン');
  assert.equal(copy.heading, '自動操作を停止中');
  assert.equal(copy.livePreview, true);
  store.resumeActs('sess');

  store.patchTab(id, { error: 'HTTP 404' });
  copy = browserPipCopy(snap(), 'sess', activeTabOf(snap(), 'sess')!, 'レン');
  assert.equal(copy.livePreview, false);
  assert.equal(copy.heading, 'ページを開けませんでした');
  assert.equal(copy.fallbackLabel, '表示できません');
  assert.equal(copy.domain, 'shop.moon.example');
}

// ---- target visibility: never leak into covered/hidden/other-session states; Bot dock/full stay independent ----
{
  const base = {
    focused: true, covered: false, suppressed: false, fullScreenSession: null as string | null, sessionId: 's' as string | null,
    hasTab: true, browserView: 'pill' as const, dockSuppressed: false, botFullScreen: false,
  };
  assert.equal(browserChatTargetView(base), 'pill');
  assert.equal(browserChatTargetView({ ...base, browserView: 'dock' }), 'dock');
  assert.equal(browserChatTargetView({ ...base, focused: false }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, covered: true }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, suppressed: true }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, fullScreenSession: 's' }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, fullScreenSession: 'other' }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, sessionId: null }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, hasTab: false }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, botFullScreen: true }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, browserView: 'dock', dockSuppressed: true }), 'hidden');
  assert.equal(browserChatTargetView({ ...base, browserView: 'pill', dockSuppressed: true }), 'pill');
}

// ---- new-tab URL validation mirrors BrowserStore.open policy ----
{
  assert.deepEqual(validateNewTabInput('   '), { reason: 'URL を入力してください' });
  assert.deepEqual(validateNewTabInput(' https://example.org '), { url: 'https://example.org/' });
  assert('reason' in validateNewTabInput('javascript:alert(1)'));
  assert('reason' in validateNewTabInput('http://localhost/'));
  assert('reason' in validateNewTabInput('https://gateway.example/', 'gateway.example'));
}

// ---- PIP geometry + in-place preview transform (WebView viewport stays full width) ----
{
  const transform = browserPreviewTransform({
    windowWidth: 412, topInset: 24, leftInset: 10, rightInset: 12, headerHeight: 62, previewWidth: 128,
  });
  assert.equal(transform.scale, 128 / 390);
  // Mapping the page's web viewport origin through the scaled inner lands on the preview's top-left.
  assert.ok(Math.abs(10 * transform.scale + transform.offsetX) < 1e-9);
  assert.ok(Math.abs((24 + 62) * transform.scale + transform.offsetY) < 1e-9);
  assert.ok(transform.scale > 0 && transform.scale < 1);
}

// ---- registered surface & sheet ownership including the empty sheet ----
{
  const store = new BrowserStore(), snap = store.getSnapshot;
  const leave = store.registerPresence('s');
  const id = store.open('s', 'https://example.org')!;
  const rect = { left: 24, top: 48, width: 136, height: 85 };
  store.setPreview('s', rect);
  assert.equal(snap().preview, null);
  store.expandChat('s');
  store.setPreview('s', rect);
  store.setPreview('other', null);
  assert.deepEqual(snap().preview, { sessionId: 's', ...rect });
  store.show('s');
  store.showTabs('s');
  store.closeTab(id);
  assert.equal(snap().preview, null);
  assert.equal(snap().shownSessionId, null);
  assert.equal(snap().sheetSessionId, 's');
  leave();
  assert.equal(snap().sheetSessionId, null);
  store.open('s', 'https://example.org');
  store.show('s');
  store.showTabs('s');
  store.clearAll();
  assert.equal(snap().sheetSessionId, null);
}
console.log('browser-target tests passed');
