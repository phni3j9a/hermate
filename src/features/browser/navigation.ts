import { validateBrowserUrl, type BrowserTab } from './store';

/** Android can omit isTopFrame. Apply the strict policy unless explicitly a subframe. */
export function blockedNavigation(url: string, isTopFrame = true, blockedHost = ''): string | null {
  if (!isTopFrame && (url === 'about:blank' || url === 'about:srcdoc')) return null;
  if (!/^https?:/i.test(url)) return '外部アプリへの遷移をブロックしました';
  const result = validateBrowserUrl(url, blockedHost);
  return 'reason' in result ? result.reason : null;
}

export type BrowserView = { key: number; tag: number };

export function isCurrentView(current: BrowserView | null, view: BrowserView) {
  return current?.key === view.key && current.tag === view.tag;
}

export type HistoryPhase = 'dirty' | 'cleared' | 'trusted';

// WebViewShared reports the same pre-clear snapshot again after onLoadEnd.
export function navigationHistory(phase: HistoryPhase, event: Pick<BrowserTab, 'canGoBack' | 'canGoForward'>) {
  return {
    phase: phase === 'cleared' ? 'trusted' as const : phase,
    canGoBack: phase === 'trusted' && event.canGoBack,
    canGoForward: phase === 'trusted' && event.canGoForward,
  };
}

export type LoadedPage = Pick<BrowserTab, 'url' | 'title'>;

export function downloadBlocked(page: LoadedPage | null) {
  return page ? { ...page, loading: false, error: null }
    : { loading: false, error: 'このページはダウンロードのため内蔵ブラウザで表示できません' };
}

export function pageTitle(tab: BrowserTab) {
  return tab.title.trim() || (tab.label !== tab.requestedUrl && tab.label) || new URL(tab.url).host;
}
