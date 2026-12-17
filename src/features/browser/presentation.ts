import { monogram } from '../../theme/brand-icons';
import type { BrowserSnapshot, BrowserTab } from './store';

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
