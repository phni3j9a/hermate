const normalizeHost = (host: string) => host.toLowerCase().replace(/\.+$/, '');

export function validateBrowserUrl(input: string, blockedHost = ''): { url: string } | { reason: string } {
  const invalid = { reason: 'この URL はアプリ内ブラウザで開けません（http/https のみ対応）' };
  if (!/^https?:\/\/[^/\\\s]/i.test(input.trim())) return invalid;
  try {
    const url = new URL(input.trim());
    const host = normalizeHost(url.hostname);
    if (!host || url.username || url.password) return invalid;
    if (host === normalizeHost(blockedHost)) {
      return { reason: 'Gateway のページはアプリ内ブラウザでは開けません（外部ブラウザで開いてください）' };
    }
    // WHATWG URL canonicalizes short, decimal and hex IPv4 forms before this check.
    if (host === 'localhost' || host.endsWith('.localhost') || /^127\.\d+\.\d+\.\d+$/.test(host) ||
        host === '0.0.0.0' || host === '[::1]' || host === '[::]' || /^\[::ffff:(7f..:\w+|0:0)\]$/.test(host)) {
      return { reason: 'Gateway 上のローカル URL（localhost）は未対応です' };
    }
    return { url: url.href };
  } catch { return invalid; }
}

interface NavigationState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
}

export type BrowserTab = Readonly<NavigationState & {
  id: string;
  sessionId: string;
  requestedUrl: string;
  label: string;
  createdAt: number;
  lastUsedAt: number;
}>;

export type BrowserChatView = 'pill' | 'dock';

export interface BrowserPreview {
  sessionId: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface BrowserSnapshot {
  readonly tabs: readonly BrowserTab[];
  readonly activeTabBySession: ReadonlyMap<string, string>;
  readonly chatViews: ReadonlyMap<string, BrowserChatView>;
  readonly shownSessionId: string | null;
  readonly sheetSessionId: string | null;
  readonly preview: BrowserPreview | null;
  readonly acting: ReadonlyMap<string, string>;
  readonly actPaused: ReadonlySet<string>;
  readonly notice: ReadonlyMap<string, string>;
}

const empty = (): BrowserSnapshot => ({ tabs: [], activeTabBySession: new Map(), chatViews: new Map(), shownSessionId: null, sheetSessionId: null, preview: null,
  notice: new Map(), acting: new Map(), actPaused: new Set() });
let nextId = 0; // Never reuse a mounted WebView's key, even across accounts.

function without(state: BrowserSnapshot, remove: (tab: BrowserTab) => boolean): BrowserSnapshot {
  const tabs = state.tabs.filter(tab => !remove(tab));
  if (tabs.length === state.tabs.length) return state;
  const active = new Map(state.activeTabBySession);
  for (const [sessionId, id] of active) {
    if (tabs.some(tab => tab.id === id)) continue;
    const fallback = tabs.filter(tab => tab.sessionId === sessionId).at(-1);
    if (fallback) active.set(sessionId, fallback.id);
    else active.delete(sessionId);
  }
  const chatViews = new Map(state.chatViews);
  for (const sessionId of chatViews.keys()) {
    if (!active.has(sessionId)) chatViews.delete(sessionId);
  }
  const shown = state.shownSessionId;
  const preview = state.preview && active.has(state.preview.sessionId) ? state.preview : null;
  return { ...state, tabs, activeTabBySession: active, chatViews, preview, shownSessionId: shown && active.has(shown) ? shown : null };
}

export class BrowserStore {
  private state = empty();
  private listeners = new Set<() => void>();
  private noticeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private acts = new Map<string, Set<{ label: string }>>();
  private actTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private presence = new Map<string, number>();
  private gatewayHost = '';
  get blockedHost() { return this.gatewayHost; }
  setGatewayOrigin(origin: string | null) {
    let host = '';
    try { if (origin) host = normalizeHost(new URL(origin).hostname); }
    catch { return; } // A corrupt stored origin must not interrupt client subscribers.
    if (host === this.gatewayHost) return;
    this.gatewayHost = host;
    if (host) this.update(without(this.state, tab =>
      [tab.url, tab.requestedUrl].some(url => normalizeHost(new URL(url).hostname) === host)));
  }
  isPresent(sessionId: string) {
    const shown = this.state.shownSessionId;
    return this.presence.has(sessionId) && (shown === null || shown === sessionId);
  }
  registerPresence(sessionId: string) {
    this.presence.set(sessionId, (this.presence.get(sessionId) ?? 0) + 1);
    let registered = true;
    return () => {
      if (!registered) return;
      registered = false;
      const remaining = this.presence.get(sessionId)! - 1;
      if (remaining) this.presence.set(sessionId, remaining);
      else {
        this.presence.delete(sessionId);
        if (this.state.sheetSessionId === sessionId) this.showTabs(null);
        // Wake pending reads and acts before the chat's passive session.detach cleanup.
        for (const listener of this.listeners) listener();
      }
    };
  }
  private lastUse = 0;
  private tick() { return this.lastUse = Math.max(Date.now(), this.lastUse + 1); }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(state: BrowserSnapshot) {
    if (state === this.state) return;
    this.state = state;
    for (const listener of this.listeners) listener();
  }
  private clearActTimer(sessionId: string) {
    clearTimeout(this.actTimers.get(sessionId));
    this.actTimers.delete(sessionId);
  }
  private showAct(sessionId: string, label?: string) {
    if (this.state.acting.get(sessionId) === label) return;
    const acting = new Map(this.state.acting);
    if (label === undefined) acting.delete(sessionId);
    else acting.set(sessionId, label);
    this.update({ ...this.state, acting });
  }
  beginAct(sessionId: string, label: string) {
    if (this.isActPaused(sessionId)) return () => {};
    this.clearActTimer(sessionId);
    const jobs = this.acts.get(sessionId) ?? new Set<{ label: string }>();
    const job = { label };
    jobs.add(job);
    this.acts.set(sessionId, jobs);
    if (jobs.size === 1) this.showAct(sessionId, label);
    return (linger = true) => {
      if (this.acts.get(sessionId) !== jobs || !jobs.delete(job)) return;
      const next = jobs.values().next().value;
      if (next) return this.showAct(sessionId, next.label);
      this.acts.delete(sessionId);
      if (!linger) return this.showAct(sessionId);
      // Keep Stop reachable between consecutive tool calls.
      this.actTimers.set(sessionId, setTimeout(() => {
        this.actTimers.delete(sessionId);
        this.showAct(sessionId);
      }, 4000));
    };
  }
  isActPaused(sessionId: string) { return this.state.actPaused.has(sessionId); }
  pauseActs(sessionId: string) {
    this.clearActTimer(sessionId);
    this.acts.delete(sessionId);
    const acting = new Map(this.state.acting);
    acting.delete(sessionId);
    this.update({ ...this.state, acting, actPaused: new Set(this.state.actPaused).add(sessionId) });
  }
  resumeActs(sessionId: string) {
    const actPaused = new Set(this.state.actPaused);
    actPaused.delete(sessionId);
    this.update({ ...this.state, actPaused });
  }
  setNotice(sessionId: string, message: string | null) {
    const notice = new Map(this.state.notice);
    clearTimeout(this.noticeTimers.get(sessionId));
    if (message) {
      notice.set(sessionId, message);
      this.noticeTimers.set(sessionId, setTimeout(() => this.setNotice(sessionId, null), 5000));
    } else {
      notice.delete(sessionId);
      this.noticeTimers.delete(sessionId);
    }
    this.update({ ...this.state, notice });
  }
  /** Focus within the requesting session, never take over another chat's full screen. */
  open(sessionId: string, input: string, label?: string): string | null {
    const result = validateBrowserUrl(input, this.blockedHost);
    if ('reason' in result) {
      this.setNotice(sessionId, result.reason);
      return null;
    }
    const { url } = result;
    if (this.state.notice.has(sessionId)) this.setNotice(sessionId, null);
    let state = this.state;
    const own = state.tabs.filter(tab => tab.sessionId === sessionId);
    const existing = own.find(tab => tab.url === url);
    if (existing) {
      this.activate(existing.id);
      return existing.id;
    }
    if (own.length >= 5) {
      const oldest = own.find(tab => tab.id !== state.activeTabBySession.get(sessionId));
      state = without(state, tab => tab === oldest);
    }
    if (state.tabs.length >= 8) {
      const candidates = state.tabs.filter(tab => tab.sessionId !== state.shownSessionId);
      const oldest = candidates.reduce((a, b) => a.lastUsedAt < b.lastUsedAt ? a : b);
      state = without(state, tab => tab === oldest);
    }
    const id = `preview-${++nextId}`, now = this.tick();
    const tab: BrowserTab = { id, sessionId, requestedUrl: url, url, label: label?.trim() || url, title: '',
      loading: true, canGoBack: false, canGoForward: false, error: null, createdAt: now, lastUsedAt: now };
    this.update({ ...state, tabs: [...state.tabs, tab], activeTabBySession: new Map(state.activeTabBySession).set(sessionId, id) });
    return id;
  }
  close(sessionId: string, input?: string) {
    if (!input) return this.update(without(this.state, tab => tab.sessionId === sessionId));
    const target = validateBrowserUrl(input);
    if ('reason' in target) return;
    const own = this.state.tabs.filter(tab => tab.sessionId === sessionId);
    const match = own.find(tab => tab.url === target.url) ?? own.find(tab => tab.requestedUrl === target.url);
    if (match) this.closeTab(match.id);
  }
  closeTab(tabId: string) { this.update(without(this.state, tab => tab.id === tabId)); }
  private touch(tabId: string) {
    return this.state.tabs.map(t => t.id === tabId ? { ...t, lastUsedAt: this.tick() } : t);
  }
  activate(tabId: string) {
    const tab = this.state.tabs.find(t => t.id === tabId);
    if (!tab) return;
    const active = new Map(this.state.activeTabBySession).set(tab.sessionId, tabId);
    this.update({ ...this.state, activeTabBySession: active, tabs: this.touch(tabId) });
  }
  /** Chat browser target: collapsed ink pill by default, expanded PIP dock when requested. */
  chatView(sessionId: string): BrowserChatView {
    return this.state.chatViews.get(sessionId) ?? 'pill';
  }
  expandChat(sessionId: string) {
    if (!this.state.activeTabBySession.has(sessionId)) return;
    this.setChatView(sessionId, 'dock');
  }
  minimizeChat(sessionId: string) {
    if (!this.state.activeTabBySession.has(sessionId)) return;
    this.setChatView(sessionId, 'pill');
  }
  private setChatView(sessionId: string, view: BrowserChatView) {
    if (this.chatView(sessionId) === view) return;
    const chatViews = new Map(this.state.chatViews);
    if (view === 'pill') chatViews.delete(sessionId);
    else chatViews.set(sessionId, view);
    this.update({ ...this.state, chatViews });
  }
  // The last tab may be closed while the sheet remains open. Explicit dismissal, blur
  // and account changes must also close the empty sheet and discard the URL field.
  showTabs(sessionId: string | null) {
    if (sessionId && sessionId !== this.state.shownSessionId) return;
    this.update({ ...this.state, sheetSessionId: sessionId });
  }
  setPreview(sessionId: string, rect: Omit<BrowserPreview, 'sessionId'> | null) {
    const current = this.state.preview;
    if (rect) {
      if (this.chatView(sessionId) !== 'dock' || rect.width <= 0 || rect.height <= 0) return;
      if (current?.sessionId === sessionId && current.left === rect.left && current.top === rect.top &&
          current.width === rect.width && current.height === rect.height) return;
    } else if (current?.sessionId !== sessionId) return;
    this.update({ ...this.state, preview: rect && { sessionId, ...rect } });
  }
  show(sessionId: string | null) {
    const id = sessionId && this.state.activeTabBySession.get(sessionId);
    if (sessionId !== null && !id) return;
    this.update({ ...this.state, shownSessionId: sessionId, sheetSessionId: null, tabs: id ? this.touch(id) : this.state.tabs });
  }
  patchTab(tabId: string, patch: Partial<NavigationState>) {
    const tab = this.state.tabs.find(t => t.id === tabId);
    if (!tab) return;
    if (patch.url !== undefined) {
      const result = validateBrowserUrl(patch.url, this.blockedHost);
      if ('reason' in result) return this.setNotice(tab.sessionId, result.reason);
      patch = { ...patch, url: result.url };
    }
    this.update({ ...this.state, tabs: this.state.tabs.map(t => t === tab ? { ...t, ...patch } : t) });
  }
  clearAll() {
    for (const timer of this.noticeTimers.values()) clearTimeout(timer);
    this.noticeTimers.clear();
    for (const timer of this.actTimers.values()) clearTimeout(timer);
    this.actTimers.clear();
    this.acts.clear();
    this.update(empty());
  }
}

export const browserStore = new BrowserStore();
