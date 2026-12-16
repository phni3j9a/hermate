import type { HermesClient } from '../../hermes/transport/client';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { scopeOf } from '../../storage/account-scope';
import { buildReadScript, parseReadMessage, type PageText } from './reader';
import type { BrowserStore } from './store';

const readers = new Map<string, (script: string) => void>();
const messages = new Set<(tabId: string, raw: string) => void>();

/** Mount once per WebView. Pass its injectJavaScript wrapper, not the navigation state. */
export function registerPageReader(tabId: string, inject: (script: string) => void) {
  readers.set(tabId, inject);
  return () => { if (readers.get(tabId) === inject) readers.delete(tabId); };
}

/** Forward only nativeEvent.data, using the host tab's id (never an id from the page). */
export function handlePageMessage(tabId: string, raw: string) {
  for (const receive of messages) receive(tabId, raw);
}

interface Dependencies {
  token: () => string;
  timeoutMs?: number;
  clearData?: () => Promise<void>;
  owner: { read(): Promise<string | null | undefined>; write(scope: string | null): Promise<void> };
}
const validSession = (id: unknown): id is string => typeof id === 'string' && !!id.trim();
const RETRY = 'Page text is not available yet. Retry in a moment.';

export function attachInAppBrowser(client: HermesClient, store: BrowserStore, deps: Dependencies) {
  const pending = new Map<string, () => void>();
  const abortAll = () => { for (const cancel of pending.values()) cancel(); };
  const reset = () => {
    abortAll();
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
  store.setGatewayOrigin(client.getSnapshot().origin);
  const off = [
    onAccountChange(() => {
      reset();
      const { scope, demo } = currentAccount();
      if (!demo) ensureOwner(scope);
    }),
    client.subscribe(() => {
      const { state, origin } = client.getSnapshot();
      store.setGatewayOrigin(origin);
      if (state === 'signed_out' || state === 'auth_expired') reset();
      else if (state !== 'connected') abortAll();
    }),
    client.on('preview.open', ({ session_id, payload }) => {
      if (!validSession(session_id) || typeof payload?.url !== 'string' ||
          (payload.label !== undefined && typeof payload.label !== 'string')) return;
      if (deps.clearData) {
        // Socket events can precede the account-change notification during sign-in.
        const snapshot = client.getSnapshot();
        if (snapshot.demo) return;
        const scope = scopeOf(snapshot);
        if (clearing || !scope || scope !== verifiedScope) {
          const failed = mustClear && !clearing;
          if (!clearing && scope) {
            reset();
            ensureOwner(scope);
          }
          store.setNotice(session_id, failed ? 'ブラウザデータを消去できないため開けません' : 'ブラウザデータを消去中です。もう一度開いてください');
          return;
        }
      }
      store.open(session_id, payload.url, payload.label);
    }),
    client.on('preview.close', ({ session_id, payload }) => {
      if (validSession(session_id) && payload && typeof payload === 'object' && !Array.isArray(payload) &&
          (payload.url === undefined || typeof payload.url === 'string')) store.close(session_id, payload.url);
    }),
    client.on('request.cancel', ({ payload }) => { if (payload) pending.get(payload.id)?.(); }),
    client.onServerRequest(request => {
      const { id, params } = request;
      const sessionId = params.session_id;
      if (request.method !== 'preview.read' || !validSession(sessionId)) return false;
      const tabId = store.getSnapshot().activeTabBySession.get(sessionId);
      if (!tabId || !store.isPresent(sessionId)) return false;
      if (pending.has(id)) return true;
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
        const { tabs, activeTabBySession } = store.getSnapshot();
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
        const { tabs, activeTabBySession } = store.getSnapshot();
        if (activeTabBySession.get(sessionId) !== tabId) return finish();
        const tab = tabs.find(t => t.id === tabId);
        if (!tab || !store.isPresent(sessionId) || tab.error || (token && tab.url !== injectedUrl)) return finish();
        if (tab.loading || token) return;
        const inject = readers.get(tabId);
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
  return () => { for (const unsubscribe of off) unsubscribe(); abortAll(); store.clearAll(); };
}
