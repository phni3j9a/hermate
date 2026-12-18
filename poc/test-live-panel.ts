// bun poc/test-live-panel.ts — chat Bot Screen live panel state/policy, preview pause separation and continue ordering.
import assert from 'node:assert/strict';
import {
  AUTO_OPEN_COOLDOWN_MS, BOT_CONTINUE_MESSAGE, LIVE_DOCK_CLEARANCE, LIVE_DOCK_FOOTER_HEIGHT, LIVE_DOCK_HEIGHT, LIVE_PANEL_MARGIN,
  LIVE_PILL_HEIGHT, autoOpenPanel, collapsePanel, continueAfterRelease, expandPanel, isLiveToolName, lastMinimizeAt,
  liveDockHeight, liveDockSuppressed, livePanelInset, liveWatermark, minimizePanel, openPanel, reconcilePanel, rememberMinimize,
  samePanel, type LivePanelState,
} from '../src/features/live/live-panel';
import { BrowserStore } from '../src/features/browser/store';

// ---- panel state transitions (Bot Screen only) ----
assert.equal(reconcilePanel(null, false), null);
assert.deepEqual(reconcilePanel(null, true), { view: 'pill', minimizedAt: null });

const pill: LivePanelState = { view: 'pill', minimizedAt: null };
assert.deepEqual(openPanel(pill, true), { view: 'dock', minimizedAt: null });
assert.deepEqual(openPanel(null, true), { view: 'dock', minimizedAt: null });
assert.equal(openPanel(pill, false), null);
assert.equal(openPanel(null, false), null);

const dock: LivePanelState = { view: 'dock', minimizedAt: null };
assert.deepEqual(expandPanel(dock, true), { view: 'full', minimizedAt: null });
assert.deepEqual(expandPanel(null, true), null);
assert.equal(expandPanel(dock, false), null);
const full: LivePanelState = { view: 'full', minimizedAt: null };
assert.deepEqual(collapsePanel(full, true), dock);
assert.deepEqual(collapsePanel(dock, true), dock); // no-op outside full
assert.equal(collapsePanel(full, false), null);

// user minimize -> pill + timestamp; non-user minimize keeps old timestamp; cooldown base
const minimized = minimizePanel(dock, true, 1000);
assert.deepEqual(minimized, { view: 'pill', minimizedAt: 1000 });
assert.deepEqual(minimizePanel(dock, true, 5000, false), { view: 'pill', minimizedAt: null });
assert.equal(minimizePanel(null, true, 1000), null);
assert.equal(minimizePanel(dock, false, 1000), null);

// availability loss drops the panel; available keeps the current view
assert.equal(reconcilePanel(dock, false), null);
assert.deepEqual(reconcilePanel(dock, true), dock);
assert.deepEqual(reconcilePanel(full, true), full);
assert.deepEqual(reconcilePanel(minimized, true), minimized);
assert(samePanel(dock, { ...dock }));
assert(!samePanel(dock, full));
assert(!samePanel(dock, null));

// ---- live tool names, constants and list inset ----
assert(isLiveToolName('computer_use'));
assert(isLiveToolName('browser_navigate'));
assert(isLiveToolName('browser_exec'));
assert(!isLiveToolName('browser'));
assert(!isLiveToolName('read_file'));
assert(!isLiveToolName(null));
assert.equal(BOT_CONTINUE_MESSAGE, '操作が終わりました。続きをお願いします。');
assert.equal(LIVE_DOCK_HEIGHT, 224);
assert.equal(LIVE_DOCK_FOOTER_HEIGHT, 48);
assert.equal(liveDockHeight(false), 224);
assert.equal(liveDockHeight(true), 272);
assert.equal(LIVE_PILL_HEIGHT, 44);
assert(LIVE_PANEL_MARGIN >= 20 && LIVE_PANEL_MARGIN <= 28);
// The inverted list's visual top inset must clear the actual panel bottom with a margin.
assert.equal(livePanelInset(80, 'dock'), 80 + LIVE_DOCK_HEIGHT + LIVE_DOCK_CLEARANCE + LIVE_PANEL_MARGIN);
assert.equal(livePanelInset(80, 'dock', false), livePanelInset(80, 'dock'));
assert.equal(livePanelInset(80, 'dock', true), 80 + LIVE_DOCK_HEIGHT + LIVE_DOCK_FOOTER_HEIGHT + LIVE_DOCK_CLEARANCE + LIVE_PANEL_MARGIN);
// #162 left the date separator 48 dp under the dock and it still touched on a Pixel 3: keep that plus 20-28 dp.
assert.ok(livePanelInset(80, 'dock')! >= 80 + LIVE_DOCK_HEIGHT + 48 + 20);
assert.equal(livePanelInset(80, 'pill'), 80 + LIVE_PILL_HEIGHT + LIVE_PANEL_MARGIN);
assert.ok(livePanelInset(80, 'pill')! >= 80 + LIVE_PILL_HEIGHT + 20);
assert.equal(livePanelInset(80, 'full'), null);
assert.equal(livePanelInset(80, null), null);

// ---- per-conversation auto-open cooldown survives remounts and prunes past 60 s ----
{
  const store = new Map<string, number>();
  rememberMinimize('main:bot', 100_000, store);
  rememberMinimize('session:bot:s1', 110_000, store);
  assert.equal(lastMinimizeAt('main:bot', 100_001, store), 100_000);
  assert.equal(lastMinimizeAt('session:bot:s1', 100_002, store), 110_000); // another conversation is untouched
  assert.equal(lastMinimizeAt('draft:bot:d1', 100_003, store), null);
  // At the cooldown boundary the entry is pruned; older sibling entries prune too.
  assert.equal(lastMinimizeAt('main:bot', 159_999, store), 100_000);
  assert.equal(lastMinimizeAt('main:bot', 160_000, store), null);
  assert.equal(lastMinimizeAt('session:bot:s1', 160_000, store), 110_000);
  rememberMinimize('draft:bot:d1', 200_000, store);
  assert.deepEqual([...store.keys()], ['draft:bot:d1']); // session entry (110_000) pruned on write
}

// ---- dock yields to slash completions, or to the focused composer with the keyboard open when too cramped ----
{
  const fit = { slashCompletions: false, composerFocused: false, keyboard: 0, panelTop: 80, composerTop: 900 };
  assert.equal(liveDockSuppressed(fit), false);
  assert.equal(liveDockSuppressed({ ...fit, slashCompletions: true }), true); // completions show without focus too
  // Composer focused with keyboard open: suppress only when the space between panel top and composer top < dock.
  for (const dockFooter of [false, true]) {
    const height = liveDockHeight(dockFooter);
    const withKeyboard = { ...fit, composerFocused: true, keyboard: 300, dockFooter };
    assert.equal(liveDockSuppressed({ ...withKeyboard, composerTop: 80 + height }), false); // exactly fits
    assert.equal(liveDockSuppressed({ ...withKeyboard, composerTop: 80 + height - 1 }), true); // 1 dp short
  }
  // dockFooter omitted defaults to the compact (no-footer) dock height.
  assert.equal(liveDockSuppressed({ ...fit, composerFocused: true, keyboard: 300, composerTop: 80 + LIVE_DOCK_HEIGHT }), false);
  assert.equal(liveDockSuppressed({ ...fit, composerFocused: true, keyboard: 300, composerTop: 80 + LIVE_DOCK_HEIGHT - 1 }), true);
  // The you-mode footer adds 48 dp, so the same gap that fits the compact dock is too tight with the footer.
  assert.equal(liveDockSuppressed({ ...fit, composerFocused: true, keyboard: 300, dockFooter: true, composerTop: 80 + LIVE_DOCK_HEIGHT }), true);
  // Keyboard opened by the Bot RFB keyboard: composer not focused, never suppress for space.
  assert.equal(liveDockSuppressed({ ...fit, composerFocused: false, keyboard: 300, composerTop: 100 }), false);
}

const baseAuto = {
  prefEnabled: true,
  focused: true,
  currentSession: true,
  eventType: 'tool.start',
  toolName: 'computer_use',
  admissionId: 'ad-1',
  endedAdmission: false,
  replayed: false,
  seq: 11,
  replayEpoch: 'epoch-1',
  watermark: { epoch: 'epoch-1', seq: 10 },
  state: pill as LivePanelState | null,
  botAvailable: true,
  now: 100_000,
};
const openReason = (patch: Partial<typeof baseAuto>) => {
  const d = autoOpenPanel({ ...baseAuto, ...patch });
  return d.open ? 'open' : d.reason;
};
assert.equal(openReason({}), 'open');
assert.deepEqual(autoOpenPanel(baseAuto), { open: true, state: { view: 'dock', minimizedAt: null } });
// both tool.start and tool.generating trigger; other events / names do not
assert.equal(openReason({ eventType: 'tool.generating' }), 'open');
assert.equal(openReason({ eventType: 'tool.progress' }), 'not_tool_event');
assert.equal(openReason({ eventType: 'message.delta' }), 'not_tool_event');
assert.equal(openReason({ toolName: 'browser_open' }), 'open');
assert.equal(openReason({ toolName: 'terminal' }), 'not_live_tool');
// pref off / focus / current session / unavailable bot screen
assert.equal(openReason({ prefEnabled: false }), 'pref_disabled');
assert.equal(openReason({ focused: false }), 'not_focused');
assert.equal(openReason({ currentSession: false }), 'not_current_session');
assert.equal(openReason({ botAvailable: false }), 'bot_unavailable');
// off mode is represented by botAvailable true (caller checks supported + installed + !unavailable); allowed
assert.equal(openReason({ botAvailable: true }), 'open');
// replay suppression
assert.equal(openReason({ replayed: true }), 'replayed');
assert.equal(openReason({ endedAdmission: true }), 'admission_ended');
assert.equal(openReason({ watermark: null }), 'no_watermark');
assert.equal(openReason({ seq: null }), 'missing_seq');
assert.equal(openReason({ seq: 10 }), 'stale_seq');
assert.equal(openReason({ seq: 9 }), 'stale_seq');
assert.equal(openReason({ replayEpoch: 'epoch-old' }), 'stale_epoch');
assert.equal(openReason({ replayEpoch: null }), 'open'); // seq still advances
assert.equal(openReason({ watermark: { epoch: null, seq: 10 } }), 'open');
// never override full or a dock the user is already viewing
assert.equal(openReason({ state: null }), 'open'); // no panel yet counts like the pill
assert.equal(openReason({ state: pill }), 'open');
assert.equal(openReason({ state: { view: 'dock', minimizedAt: null } }), 'docked');
assert.equal(openReason({ state: { view: 'full', minimizedAt: null } }), 'full');
// user-initiated minimize cooldown (60 s, per conversation state)
assert.equal(openReason({ state: { ...pill, minimizedAt: 100_000 - (AUTO_OPEN_COOLDOWN_MS - 1) } }), 'cooldown');
assert.equal(openReason({ state: { ...pill, minimizedAt: 100_000 - AUTO_OPEN_COOLDOWN_MS } }), 'open');
assert.deepEqual(autoOpenPanel({ ...baseAuto, state: { ...pill, minimizedAt: 30_000 } }), {
  open: true, state: { view: 'dock', minimizedAt: 30_000 },
});

// watermark merge: snapshot is required; a newer frame seq in the same epoch advances it, an old epoch does not
assert.equal(liveWatermark(null, { epoch: 'e1', seq: 5 }), null);
assert.deepEqual(liveWatermark({ epoch: 'e1', seq: 10 }, null), { epoch: 'e1', seq: 10 });
assert.deepEqual(liveWatermark({ epoch: 'e1', seq: 10 }, { epoch: 'e1', seq: 12 }), { epoch: 'e1', seq: 12 });
assert.deepEqual(liveWatermark({ epoch: 'e1', seq: 10 }, { epoch: 'e1', seq: 9 }), { epoch: 'e1', seq: 10 });
assert.deepEqual(liveWatermark({ epoch: 'e1', seq: 10 }, { epoch: 'e0', seq: 99 }), { epoch: 'e1', seq: 10 });
assert.deepEqual(liveWatermark({ epoch: null, seq: 10 }, { epoch: null, seq: 11 }), { epoch: null, seq: 11 });

// ---- continue ordering: hand back first; never send when hand back fails ----
{
  const order: string[] = [];
  const failed = await continueAfterRelease(async () => { order.push('handBack'); return false; }, () => { order.push('send'); });
  assert.equal(failed, false);
  assert.deepEqual(order, ['handBack']);
  order.length = 0;
  const ok = await continueAfterRelease(async () => { order.push('handBack'); return true; }, () => { order.push('send'); });
  assert.equal(ok, true);
  assert.deepEqual(order, ['handBack', 'send']);
}

// ---- browser preview state stays independent of the Bot Screen panel ----
{
  const store = new BrowserStore(), snap = store.getSnapshot;
  const url = 'https://example.org/';
  const chatTab = store.open('chat-session', url)!;
  const otherTab = store.open('other-session', url + 'other')!;
  // manual takeover pauses only that session's acts/reads; each session resumes independently
  store.pauseActs('chat-session');
  store.pauseActs('other-session');
  assert(store.isActPaused('chat-session') && store.isActPaused('other-session'));
  store.resumeActs('chat-session');
  assert(!store.isActPaused('chat-session') && store.isActPaused('other-session'));
  assert.equal(snap().tabs.find(t => t.id === chatTab)?.sessionId, 'chat-session');
  assert.equal(snap().tabs.find(t => t.id === otherTab)?.sessionId, 'other-session');
  // the chat header opens the browser full screen directly for its own session, then minimizes it
  const tabsBefore = snap().tabs;
  store.show('chat-session');
  assert.equal(snap().shownSessionId, 'chat-session');
  assert.deepEqual(snap().tabs.map(t => t.id), tabsBefore.map(t => t.id));
  store.show(null);
  assert.equal(snap().shownSessionId, null);
  // presence is allowed while nothing else is full screen and withdrawn when another session takes over
  const offPresence = store.registerPresence('chat-session');
  assert(store.isPresent('chat-session'));
  store.show('other-session');
  assert(!store.isPresent('chat-session'));
  store.show(null);
  assert(store.isPresent('chat-session'));
  offPresence();
  assert(!store.isPresent('chat-session'));
  assert(store.isActPaused('other-session'));
  store.resumeActs('other-session');
  assert.equal(snap().tabs.length, 2);
}
console.log('live-panel tests passed');
