import { updatePrefs } from '../../storage/prefs-store';

let askTipVisible = false;

/** Team reports whether its first-run tooltip is on screen, so the tab bar can dismiss it on any tap. */
export function setFirstAskTipVisible(visible: boolean): void {
  askTipVisible = visible;
}

/** Any tab-bar touch is outside the tooltip: consume it once, persistently. */
export function dismissFirstAskTipIfVisible(): void {
  if (!askTipVisible) return;
  askTipVisible = false;
  void updatePrefs({ firstAskTipPending: false }).catch(() => {});
}
