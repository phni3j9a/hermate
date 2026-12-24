import { monogram } from '../../theme/brand-icons';
import { pageTitle } from './navigation';
import { validateBrowserUrl, type BrowserChatView, type BrowserSnapshot, type BrowserTab } from './store';

export function siteInitial(hostname: string) {
  const name = hostname.replace(/^www\./i, '');
  return /^[a-z]/i.test(name) && !/^xn--/i.test(name) ? monogram(name) : null;
}

export function pillStatus(state: BrowserSnapshot, tab: BrowserTab) {
  if (state.actPaused.has(tab.sessionId)) return '停止中';
  if (state.acting.has(tab.sessionId)) return '操作中';
  if (tab.loading) return '読み込み中';
  return tab.error ? 'エラー' : null;
}

/** The active tab owned by this session (never another session's tab even if an id was reused). */
export function activeTabOf(
  state: Pick<BrowserSnapshot, 'tabs' | 'activeTabBySession'>,
  sessionId: string | null | undefined,
): BrowserTab | undefined {
  if (!sessionId) return undefined;
  const id = state.activeTabBySession.get(sessionId);
  return id ? state.tabs.find(tab => tab.id === id && tab.sessionId === sessionId) : undefined;
}

export interface BrowserPipCopy {
  heading: string;
  detail: string;
  domain: string;
  initial: string | null;
  /** Real WebView thumbnail is safe to show (loaded, no error); otherwise the fallback preview is used. */
  livePreview: boolean;
  fallbackLabel: string;
}

/** Pure copy + fallback preview metadata for the chat browser PIP. Only validated tab fields are exposed. */
export function browserPipCopy(state: BrowserSnapshot, sessionId: string, tab: BrowserTab, botName: string): BrowserPipCopy {
  const title = pageTitle(tab), { host: domain, hostname } = new URL(tab.url);
  const paused = state.actPaused.has(sessionId), acting = state.acting.has(sessionId);
  const livePreview = !tab.loading && !tab.error;
  const heading = paused ? '自動操作を停止中' : acting ? `${botName}が操作中`
    : tab.error ? 'ページを開けませんでした' : tab.loading ? '読み込み中' : title;
  const detail = domain;
  const fallbackLabel = tab.loading ? '読み込み中' : tab.error ? '表示できません' : 'プレビュー';
  return { heading, detail, domain, initial: siteInitial(hostname), livePreview, fallbackLabel };
}

export interface BrowserChatTargetInput {
  /** Chat is navigation-focused. */
  focused: boolean;
  /** Lock screen or this chat's full-screen browser covers the chat. */
  covered: boolean;
  /** Search or another in-tree overlay hides the live panel. */
  suppressed: boolean;
  /** Any full-screen browser session; never leak another session's page into this chat. */
  fullScreenSession: string | null;
  sessionId: string | null;
  hasTab: boolean;
  browserView: BrowserChatView;
  dockSuppressed: boolean;
  /** The Bot Screen full-screen viewer covers the chat. */
  botFullScreen: boolean;
}

/** The browser target's visible stage in this chat; hidden whenever the chat or its page is covered. */
export function browserChatTargetView(input: BrowserChatTargetInput): 'hidden' | BrowserChatView {
  if (!input.focused || input.covered || input.suppressed || input.botFullScreen) return 'hidden';
  if (!input.sessionId || !input.hasTab || input.fullScreenSession !== null) return 'hidden';
  if (input.dockSuppressed && input.browserView === 'dock') return 'hidden';
  return input.browserView;
}

/** Validate the "new tab" URL before handing it to BrowserStore.open (which validates again). */
export function validateNewTabInput(input: string, blockedHost = ''): { url: string } | { reason: string } {
  const trimmed = input.trim();
  if (!trimmed) return { reason: 'URL を入力してください' };
  return validateBrowserUrl(trimmed, blockedHost);
}

/** Where the full-window page content sits inside the scaled preview (origin at the web viewport's top-left). */
export function browserPreviewTransform({ windowWidth, topInset, leftInset, rightInset, headerHeight, previewWidth }: {
  windowWidth: number; topInset: number; leftInset: number; rightInset: number; headerHeight: number; previewWidth: number;
}) {
  const webWidth = Math.max(1, windowWidth - leftInset - rightInset);
  const scale = previewWidth / webWidth;
  return { scale, offsetX: -leftInset * scale, offsetY: -(topInset + headerHeight) * scale };
}
