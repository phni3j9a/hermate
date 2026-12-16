import { validateBrowserUrl, type BrowserTab } from './store';

/** Android can omit isTopFrame. Apply the strict policy unless explicitly a subframe. */
export function blockedNavigation(url: string, isTopFrame = true, blockedHost = ''): string | null {
  if (!isTopFrame && (url === 'about:blank' || url === 'about:srcdoc')) return null;
  if (!/^https?:/i.test(url)) return '外部アプリへの遷移をブロックしました';
  const result = validateBrowserUrl(url, blockedHost);
  return 'reason' in result ? result.reason : null;
}

export function pageTitle(tab: BrowserTab) {
  return tab.title.trim() || (tab.label !== tab.requestedUrl && tab.label) || new URL(tab.url).host;
}
