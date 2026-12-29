import { useSyncExternalStore } from 'react';
import { updatePrefs } from '../../storage/prefs-store';

let askTipVisible = false;
const listeners = new Set<() => void>();

/** Team reports whether its first-run tooltip is on screen, so the tab bar can dismiss it on any tap. */
export function setFirstAskTipVisible(visible: boolean): void {
  if (askTipVisible === visible) return;
  askTipVisible = visible;
  for (const l of listeners) l();
}

/** The tooltip stands where the inbox slip is. */
export const useFirstAskTipVisible = () => useSyncExternalStore(subscribe, () => askTipVisible);
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Any tab-bar touch is outside the tooltip: consume it once, persistently. */
export function dismissFirstAskTipIfVisible(): void {
  if (!askTipVisible) return;
  setFirstAskTipVisible(false);
  void updatePrefs({ firstAskTipPending: false }).catch(() => {});
}
