import { monogram } from '../../theme/brand-icons';
import type { BrowserRect, BrowserSnapshot, BrowserTab } from './store';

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

export type HostLayout =
  | { mode: 'hidden'; sessionId: null; tabId: null }
  | { mode: 'full'; sessionId: string; tabId: string }
  | { mode: 'dock'; sessionId: string; tabId: string; rect: BrowserRect };

/** Full screen wins over a docked panel; the dock survives show(null) so minimizing returns to it. */
export function hostLayout(state: BrowserSnapshot): HostLayout {
  const shown = state.shownSessionId;
  const shownTab = shown && state.activeTabBySession.get(shown);
  if (shown && shownTab) return { mode: 'full', sessionId: shown, tabId: shownTab };
  const dock = state.dock;
  const dockTab = dock && state.activeTabBySession.get(dock.sessionId);
  if (dock && dockTab) return { mode: 'dock', sessionId: dock.sessionId, tabId: dockTab, rect: dock.rect };
  return { mode: 'hidden', sessionId: null, tabId: null };
}
