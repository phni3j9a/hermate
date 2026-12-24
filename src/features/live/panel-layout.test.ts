import assert from 'node:assert/strict';
import { chatPanelLayout, liveDockHeight, liveDockSuppressed, livePanelInset, LIVE_PANEL_MARGIN, LIVE_DOCK_CLEARANCE } from './live-panel';

assert.equal(chatPanelLayout(null, null).view, null);
assert.equal(chatPanelLayout(null, 'pill').view, 'pill');
assert.equal(chatPanelLayout('full', 'dock').view, 'full');
assert.equal(chatPanelLayout('pill', 'pill').view, 'pill');
for (const [screen, browser, height] of [
  ['dock', null, 110], [null, 'dock', 110], ['pill', 'dock', 162], ['dock', 'pill', 162], ['dock', 'dock', 228],
] as const) {
  const { view, hint } = chatPanelLayout(screen, browser);
  assert.equal(view, 'dock');
  assert.equal(liveDockHeight(hint), height);
  assert.equal(livePanelInset(90, view, hint), 90 + height + LIVE_PANEL_MARGIN + LIVE_DOCK_CLEARANCE);
  assert(liveDockSuppressed({ panelTop: 90, composerTop: 90 + height - 1, composerFocused: true,
    slashCompletions: false, keyboard: 300, dockFooter: hint }));
}
