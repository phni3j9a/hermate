import type { HermesClient } from '../../hermes/transport/client';
import type { ServerRequest } from '../../hermes/vendor/json-rpc-channel';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { scopeOf } from '../../storage/account-scope';
import { actLabels, parseActMessage, parseTapRequest, toActAction } from './act';
import { buildActScript, PREVIEW_ORIGIN_CHANGED, type PreviewActResult } from './act-engine';
import { buildReadScript, parseReadMessage, type PageText } from './reader';
import type { BrowserStore } from './store';

interface PageController {
  inject(script: string): void;
  tap?(x: number, y: number): Promise<void>;
  goBack(): void;
  goForward(): void;
  reload(): void;
}
const pages = new Map<string, PageController>();
const messages = new Set<(tabId: string, raw: string, sourceUrl?: string) => void>();
type PreviewOpener = (sessionId: string, url: string, label?: string) => string | null;
let previewOpener: PreviewOpener | null = null;

export function registerPageController(tabId: string, page: PageController) {
  pages.set(tabId, page);
  return () => { if (pages.get(tabId) === page) pages.delete(tabId); };
}

/** Tab id and source URL come from the native host, never from the payload. */
export function handlePageMessage(tabId: string, raw: string, sourceUrl?: string) {
  for (const receive of messages) receive(tabId, raw, sourceUrl);
}

interface Dependencies {
  token: () => string;
  timeoutMs?: number;
  clearData?: () => Promise<void>;
  owner: { read(): Promise<string | null | undefined>; write(scope: string | null): Promise<void> };
}
const validSession = (id: unknown): id is string => typeof id === 'string' && !!id.trim();
/** Preview cards open through the attached bridge's account-ownership gate; no bridge attached is a no-op. */
export function openPreviewCard(sessionId: string | null | undefined, url: string, label?: string): string | null {
  if (!previewOpener || !validSession(sessionId) || typeof url !== 'string') return null;
  return previewOpener(sessionId, url, label);
}
const RETRY = 'Page text is not available yet. Retry in a moment.';

const PAUSED = 'ユーザーが操作を停止しました（「再開」をタップするまで操作できません）';
const PAUSED_READ = 'The user paused the preview. Page text is not available until they tap Resume.';
const NOTHING_OPEN = 'No live page is open in the in-app browser — open one with open_preview first.';
const NAVIGATED = 'The page stopped answering right after — it is probably navigating. Call elements to see where you landed.';
const MOVED = 'The page navigated before the click could be sent. Call elements to see the current page.';
const UNANSWERED = 'The page did not answer in time. Call elements to see whether it is still the same page.';
const INTERRUPTED = 'The connection dropped while this action was running, so it may already have happened. Call elements to check the page before retrying.';
const failure = (error: string): PreviewActResult => ({ success: false, error });

export function attachInAppBrowser(client: HermesClient, store: BrowserStore, deps: Dependencies) {
  const pending = new Map<string, () => void>();
  // Gateway open_requests can replay an already injected action after disconnect.
  const executed = new Map<string, string>();
  const replayKey = (sessionId: string, id: string) => JSON.stringify([sessionId, id]);
  const needsFull = new Set<string>();
  const queues = new Map<string, Set<() => void>>();
  const abortAll = () => {
    queues.clear(); // Ending one act must not start the next during teardown.
    for (const cancel of pending.values()) cancel();
  };
  function acceptAct(request: ServerRequest, sessionId: string, tabId: string) {
    const deadline = Date.now() + (deps.timeoutMs ?? 8000);
    const { id } = request;
    const key = replayKey(sessionId, id);
    const respond = (result: PreviewActResult) => {
      const value = JSON.stringify(result);
      if (executed.has(key)) executed.set(key, value);
      return request.respond({ value }) !== false;
    };
    const parsed = toActAction(request.params);
    if ('error' in parsed) return respond(failure(parsed.error));
    if (store.isActPaused(sessionId)) return respond(failure(PAUSED));
    const verb = 'nav' in parsed ? parsed.nav : parsed.action.kind;
    const queue = queues.get(sessionId) ?? new Set<() => void>();
    queues.set(sessionId, queue);
    const end = store.beginAct(sessionId, actLabels[verb]);
    let sent = false, sawLoad = false;
    let token: string | undefined, injectedUrl: string | undefined, navigatedUrl: string | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const markSent = () => {
      sent = true;
      executed.set(key, JSON.stringify(failure(INTERRUPTED)));
      if (executed.size > 100) executed.delete(executed.keys().next().value!);
    };
    const finish = (result?: PreviewActResult, outcome?: 'answered' | 'decline') => {
      if (!queue.has(check)) return;
      pending.delete(id);
      unsubscribe();
      messages.delete(receive);
      clearTimeout(timer);
      clearTimeout(grace);
      const delivered = !!result && respond(result) && outcome === 'answered';
      if (delivered && result.elements) needsFull.delete(tabId);
      if (sent && token && !delivered) {
        // The page may already have advanced its delta baseline without the agent seeing it.
        needsFull.add(tabId);
        const { tabs } = store.getSnapshot();
        for (const id of needsFull) if (!tabs.some(t => t.id === id)) needsFull.delete(id);
      }
      if (outcome === 'decline') request.decline?.('The preview is no longer shown.');
      // Keep our place until end() has notified the store, avoiding reentrant execution of the next act.
      end(delivered);
      queue.delete(check);
      if (!queue.size) queues.delete(sessionId);
      else if (queues.has(sessionId)) queueMicrotask(() => queue.values().next().value?.());
    };
    let tapPage: PageController | undefined;
    const receive = (source: string, raw: string, sourceUrl?: string) => {
      if (source !== tabId || !token || !injectedUrl || !messages.has(receive)) return;
      if (Date.now() >= deadline) return timeout();
      const origin = new URL(injectedUrl).origin;
      const tap = tapPage && parseTapRequest(raw, token);
      if (tap) return requestTap(tap, origin, sourceUrl);
      const result = parseActMessage(raw, token);
      if (!result) return;
      // The guard runs on the new origin. Only return our fixed error, never its page data.
      if (!result.success && result.error === PREVIEW_ORIGIN_CHANGED) return finish(failure(PREVIEW_ORIGIN_CHANGED));
      if (navigatedUrl && new URL(navigatedUrl).origin !== origin) return;
      try {
        if (sourceUrl !== undefined && new URL(sourceUrl).origin !== origin) return;
        if (result.url && new URL(result.url).origin !== origin) return;
      } catch { return; }
      finish(result, 'answered');
    };
    const requestTap = (tap: { x: number; y: number }, origin: string, sourceUrl?: string) => {
      const page = tapPage;
      tapPage = undefined;
      if (!page?.tap || pages.get(tabId) !== page || store.isActPaused(sessionId) || !('action' in parsed)) return;
      const current = store.getSnapshot().tabs.find(t => t.id === tabId);
      let moved = !!navigatedUrl || sawLoad || current?.url !== injectedUrl || !!current?.loading;
      try { moved ||= sourceUrl !== undefined && new URL(sourceUrl).origin !== origin; } catch { moved = true; }
      // Only our token asks for a tap. One that crossed a navigation would hit the next page at the old coordinates.
      if (moved) return finish(failure(MOVED));
      void page.tap(tap.x, tap.y).catch(error => {
        // A partially delivered gesture must never be repeated.
        if (error?.code !== 'E_BROWSER_TAP_UNAVAILABLE' || !messages.has(receive) ||
            store.isActPaused(sessionId) || pages.get(tabId) !== page || navigatedUrl || sawLoad) return;
        if (Date.now() >= deadline) return timeout();
        try {
          token = deps.token();
          page.inject(buildActScript(token, { ...parsed.action, nativeTap: false }, origin));
        } catch { finish(failure('Could not perform the preview action.')); }
      });
    };
    const timeout = () => finish(navigatedUrl ? { success: true, acted: verb, note: NAVIGATED, url: navigatedUrl }
      : failure(sent ? UNANSWERED : 'The page is still loading. Retry in a moment.'));
    const check = () => {
      if (queues.get(sessionId) !== queue || !queue.has(check)) return;
      if (store.isActPaused(sessionId)) return finish(failure(PAUSED));
      const { tabs, activeTabBySession } = store.getSnapshot();
      const tab = tabs.find(t => t.id === tabId);
      if (!tab || activeTabBySession.get(sessionId) !== tabId || !store.isPresent(sessionId)) {
        // A decline can cause another viewer to execute the same input again.
        return sent ? finish(failure('The preview is no longer shown.')) : finish(undefined, 'decline');
      }
      if (Date.now() >= deadline) return timeout();
      if (queue.values().next().value !== check) return;
      if (sent) {
        if (tab.loading) sawLoad = true;
        if (injectedUrl && (tab.url !== injectedUrl || (sawLoad && !tab.loading && !tab.error))) {
          navigatedUrl = tab.url;
          grace ??= setTimeout(timeout, 350); // Allow a pushState + settled inventory to answer first.
        }
        return;
      }
      if ('action' in parsed && tab.loading) return;
      const page = pages.get(tabId);
      if (!page || ('action' in parsed && tab.error)) return finish(failure(NOTHING_OPEN));
      try {
        if ('nav' in parsed) {
          const { nav } = parsed;
          if ((nav === 'back' && !tab.canGoBack) || (nav === 'forward' && !tab.canGoForward)) {
            return finish(failure(`Cannot go ${nav} from this page.`));
          }
          markSent();
          if (nav === 'back') page.goBack();
          else if (nav === 'forward') page.goForward();
          else page.reload();
          return finish({ success: true, acted: nav, note: 'Page is loading — call elements to see what is on it.' }, 'answered');
        }
        injectedUrl = tab.url;
        token = deps.token();
        messages.add(receive);
        if (needsFull.has(tabId)) parsed.action.full = true;
        markSent();
        if (parsed.action.kind === 'click' && page.tap) tapPage = page;
        const action = tapPage ? { ...parsed.action, nativeTap: true } : parsed.action;
        page.inject(buildActScript(token, action, new URL(tab.url).origin));
      } catch { finish(failure('Could not perform the preview action.')); }
    };
    const timer = setTimeout(timeout, Math.max(0, deadline - Date.now()));
    const unsubscribe = store.subscribe(check);
    pending.set(id, () => finish());
    queue.add(check);
    check();
  }
  const reset = () => {
    abortAll();
    executed.clear();
    needsFull.clear();
    store.clearAll();
  };
  let clearing: Promise<void> | undefined, verifiedScope: string | null = null, mustClear = false;
  const ensureOwner = (scope: string | null) => {
    const { clearData, owner } = deps;
    if (!clearData) return;
    // A switch can arrive while a native clear or owner write is still in flight.
    const task = (clearing ?? Promise.resolve()).then(async () => {
      if (!mustClear && await owner.read() === scope) return;
      // Real scopes start with acct1|. A failed or interrupted clear must survive a same-account login.
      await owner.write('dirty');
      await clearData();
      await owner.write(scope);
      mustClear = false;
    }).then(() => { verifiedScope = scope; }, () => {
      verifiedScope = null;
      mustClear = true; // Even the dirty marker may have failed to persist.
    });
    clearing = task;
    void task.then(() => { if (clearing === task) clearing = undefined; });
  };
  const openGated = (sessionId: string, input: string, label?: string): string | null => {
    if (deps.clearData) {
      // Socket events can precede the account-change notification during sign-in.
      const snapshot = client.getSnapshot();
      if (snapshot.demo) return null;
      const scope = scopeOf(snapshot);
      if (clearing || !scope || scope !== verifiedScope) {
        const failed = mustClear && !clearing;
        if (!clearing && scope) {
          reset();
          ensureOwner(scope);
        }
        store.setNotice(sessionId, failed ? 'ブラウザデータを消去できないため開けません' : 'ブラウザデータを消去中です。もう一度開いてください');
        return null;
      }
    }
    return store.open(sessionId, input, label);
  };
  previewOpener = openGated;
  store.setGatewayOrigin(client.getSnapshot().origin);
  const off = [
    onAccountChange(() => {
      reset();
      const { scope, demo } = currentAccount();
      if (!demo) ensureOwner(scope);
    }),
    client.subscribe(() => {
      const { state, origin } = client.getSnapshot();
      if (state === 'signed_out' || state === 'auth_expired') reset();
      else if (state !== 'connected') abortAll();
      store.setGatewayOrigin(origin);
    }),
    client.on('preview.open', ({ session_id, payload }) => {
      if (!validSession(session_id) || typeof payload?.url !== 'string' ||
          (payload.label !== undefined && typeof payload.label !== 'string')) return;
      openGated(session_id, payload.url, payload.label);
    }),
    client.on('preview.close', ({ session_id, payload }) => {
      if (validSession(session_id) && payload && typeof payload === 'object' && !Array.isArray(payload) &&
          (payload.url === undefined || typeof payload.url === 'string')) store.close(session_id, payload.url);
    }),
    client.on('request.cancel', ({ payload }) => { if (payload) pending.get(payload.id)?.(); }),
    client.onServerRequest(request => {
      const { id, params } = request;
      const sessionId = params.session_id;
      if ((request.method !== 'preview.read' && request.method !== 'preview.act') || !validSession(sessionId)) return false;
      if (pending.has(id)) return true;
      const previous = request.method === 'preview.act' && executed.get(replayKey(sessionId, id));
      if (previous) {
        request.respond({ value: previous });
        return true;
      }
      const tabId = store.getSnapshot().activeTabBySession.get(sessionId);
      if (!tabId || !store.isPresent(sessionId)) return false;
      if (request.method === 'preview.act') {
        acceptAct(request, sessionId, tabId);
        return true;
      }
      const range = { start: typeof params.start === 'number' ? params.start : undefined,
        count: typeof params.count === 'number' ? params.count : undefined };
      let token: string | undefined, injectedUrl: string | undefined;
      const cancel = () => {
        pending.delete(id);
        clearTimeout(timer);
        unsubscribe();
        messages.delete(receive);
      };
      const finish = (page?: PageText, note = RETRY) => {
        if (!pending.has(id)) return;
        cancel();
        const snapshot = store.getSnapshot();
        // A paused preview answers with only the fixed note: never leak page-derived metadata (url, title,
        // tabs, text), including when a pending read finishes after pause or the active tab changed.
        if (snapshot.actPaused.has(sessionId)) {
          request.respond({ value: JSON.stringify({ note: PAUSED_READ, text: '' }) });
          return;
        }
        const { tabs, activeTabBySession } = snapshot;
        const own = tabs.filter(t => t.sessionId === sessionId);
        const tab = own.find(t => t.id === activeTabBySession.get(sessionId));
        if (!tab || !store.isPresent(sessionId)) {
          request.decline?.('The preview is no longer shown.');
          return;
        }
        if (tab.id !== tabId) {
          request.respond({ value: JSON.stringify({ note: RETRY, text: '' }) });
          return;
        }
        if (page && (tab.url !== injectedUrl || new URL(page.url).origin !== new URL(tab.url).origin)) page = undefined;
        const result = {
          kind: 'url', url: tab.url, title: page?.title || tab.title || tab.label,
          text: page?.text ?? '', start: page?.start ?? 0, end: page?.end ?? 0, total_chars: page?.total ?? 0,
          note: page ? undefined : note, active_tab_id: tabId,
          tabs: own.map(t => ({ id: t.id, kind: 'url', label: t.label, url: t.url })),
        };
        request.respond({ value: JSON.stringify(result) });
      };
      const receive = (source: string, raw: string) => {
        if (source !== tabId || !token) return;
        const data = parseReadMessage(raw, token, range);
        if (data) finish('error' in data ? undefined : data);
      };
      const check = () => {
        const { tabs, activeTabBySession, actPaused } = store.getSnapshot();
        if (actPaused.has(sessionId)) return finish(undefined, PAUSED_READ);
        if (activeTabBySession.get(sessionId) !== tabId) return finish();
        const tab = tabs.find(t => t.id === tabId);
        if (!tab || !store.isPresent(sessionId) || tab.error || (token && tab.url !== injectedUrl)) return finish();
        if (tab.loading || token) return;
        const inject = pages.get(tabId)?.inject;
        if (!inject) return finish();
        try {
          injectedUrl = tab.url;
          token = deps.token();
          messages.add(receive);
          inject(buildReadScript(token, range));
        } catch { finish(); }
      };
      const timer = setTimeout(() => finish(undefined, token ? 'Page read timed out. Retry in a moment.' :
        'The page is still loading. Retry in a moment.'), deps.timeoutMs ?? 8000);
      const unsubscribe = store.subscribe(check);
      pending.set(id, cancel);
      check();
      return true;
    }),
  ];
  return () => {
    for (const unsubscribe of off) unsubscribe();
    if (previewOpener === openGated) previewOpener = null;
    reset();
  };
}
