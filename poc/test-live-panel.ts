// bun poc/test-live-panel.ts — chat live panel state/policy, preview/bot separation and continue ordering.
import assert from 'node:assert/strict';
import {
  AUTO_OPEN_COOLDOWN_MS, BOT_CONTINUE_MESSAGE, LIVE_DOCK_HEIGHT, LIVE_TARGET_OPTIONS, PREVIEW_CONTINUE_MESSAGE,
  autoOpenPanel, collapsePanel, continueAfterRelease, continueAfterResume, expandPanel, isLiveToolName, lastMinimizeAt,
  liveDockSuppressed, liveWatermark, minimizePanel, openPanel, reconcilePanel, rememberMinimize, samePanel,
  switchPanelTarget, type LiveAvailability, type LivePanelState,
} from '../src/features/live/live-panel';
import { BrowserStore } from '../src/features/browser/store';

const both: LiveAvailability = { botAvailable: true, previewAvailable: true };
const botOnly: LiveAvailability = { botAvailable: true, previewAvailable: false };
const previewOnly: LiveAvailability = { botAvailable: false, previewAvailable: true };
const none: LiveAvailability = { botAvailable: false, previewAvailable: false };

// ---- panel state transitions ----
assert.equal(reconcilePanel(null, none), null);
assert.deepEqual(reconcilePanel(null, previewOnly), { target: 'preview', view: 'pill', minimizedAt: null });
assert.deepEqual(reconcilePanel(null, botOnly), { target: 'bot', view: 'pill', minimizedAt: null });
assert.deepEqual(reconcilePanel(null, both), { target: 'preview', view: 'pill', minimizedAt: null });

const pill: LivePanelState = { target: 'preview', view: 'pill', minimizedAt: null };
assert.deepEqual(openPanel(pill, both, 'bot'), { target: 'bot', view: 'dock', minimizedAt: null });
assert.deepEqual(openPanel(pill, both, 'preview'), { target: 'preview', view: 'dock', minimizedAt: null });
assert.deepEqual(openPanel(pill, previewOnly, 'preview'), { target: 'preview', view: 'dock', minimizedAt: null });
assert.deepEqual(openPanel(pill, previewOnly, 'bot'), pill); // unavailable target keeps the reconciled state
assert.equal(openPanel(pill, none, 'bot'), null);

const dockBot: LivePanelState = { target: 'bot', view: 'dock', minimizedAt: null };
assert.deepEqual(expandPanel(dockBot, both), { target: 'bot', view: 'full', minimizedAt: null });
const fullBot: LivePanelState = { target: 'bot', view: 'full', minimizedAt: null };
assert.deepEqual(collapsePanel(fullBot, both), dockBot);
assert.deepEqual(collapsePanel(dockBot, both), dockBot); // no-op outside full
assert.equal(expandPanel(null, both), null);

// switch target keeps view (dock, full, pill)
assert.deepEqual(switchPanelTarget(dockBot, both, 'preview'), { target: 'preview', view: 'dock', minimizedAt: null });
assert.deepEqual(switchPanelTarget(fullBot, both, 'preview'), { target: 'preview', view: 'full', minimizedAt: null });
assert.deepEqual(switchPanelTarget(pill, both, 'bot'), { target: 'bot', view: 'pill', minimizedAt: null });
assert.deepEqual(switchPanelTarget(dockBot, botOnly, 'preview'), dockBot); // no preview target available
assert.equal(switchPanelTarget(null, both, 'bot'), null);

// user minimize -> pill + timestamp; non-user minimize keeps old timestamp; cooldown base
const minimized = minimizePanel(dockBot, both, 1000);
assert.deepEqual(minimized, { target: 'bot', view: 'pill', minimizedAt: 1000 });
assert.deepEqual(minimizePanel(dockBot, both, 5000, false), { target: 'bot', view: 'pill', minimizedAt: null });
assert.equal(minimizePanel(null, both, 1000), null);

// availability loss falls back to the other target; a full-screen fallback drops to the dock
assert.deepEqual(reconcilePanel(dockBot, previewOnly), { target: 'preview', view: 'dock', minimizedAt: null });
assert.deepEqual(reconcilePanel(fullBot, previewOnly), { target: 'preview', view: 'dock', minimizedAt: null });
assert.deepEqual(reconcilePanel(minimized, previewOnly), { target: 'preview', view: 'pill', minimizedAt: 1000 });
assert.deepEqual(reconcilePanel(fullBot, botOnly), fullBot);
assert.equal(reconcilePanel(dockBot, none), null);
assert.deepEqual(reconcilePanel(dockBot, both), dockBot);
assert(samePanel(dockBot, { ...dockBot }));
assert(!samePanel(dockBot, fullBot));
assert(!samePanel(dockBot, null));

// ---- live tool names and auto-open policy ----
assert(isLiveToolName('computer_use'));
assert(isLiveToolName('browser_navigate'));
assert(isLiveToolName('browser_exec'));
assert(!isLiveToolName('browser'));
assert(!isLiveToolName('read_file'));
assert(!isLiveToolName(null));
assert.equal(LIVE_TARGET_OPTIONS[0].label, '画面');
assert.equal(LIVE_TARGET_OPTIONS[1].label, 'ブラウザ');
assert.equal(BOT_CONTINUE_MESSAGE, '操作が終わりました。続きをお願いします。');
assert.equal(PREVIEW_CONTINUE_MESSAGE, 'ブラウザでの操作が終わりました。続きをお願いします。');
assert.equal(LIVE_DOCK_HEIGHT, 284);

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
  assert.equal(liveDockSuppressed({ ...fit, composerFocused: true, keyboard: 300, composerTop: 80 + LIVE_DOCK_HEIGHT }), false);
  assert.equal(liveDockSuppressed({ ...fit, composerFocused: true, keyboard: 300, composerTop: 80 + LIVE_DOCK_HEIGHT - 1 }), true);
  // Keyboard opened by the preview WebView / Bot RFB keyboard: composer not focused, never suppress for space.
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
assert.deepEqual(autoOpenPanel(baseAuto), { open: true, state: { target: 'bot', view: 'dock', minimizedAt: null } });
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
// never override full, never hijack a preview the user is viewing in dock/full
assert.equal(openReason({ state: null }), 'open'); // no panel yet counts like the pill
assert.equal(openReason({ state: pill }), 'open');
assert.equal(openReason({ state: { target: 'preview', view: 'pill', minimizedAt: null } }), 'open');
assert.equal(openReason({ state: { target: 'bot', view: 'dock', minimizedAt: null } }), 'docked');
assert.equal(openReason({ state: { target: 'preview', view: 'dock', minimizedAt: null } }), 'docked');
assert.equal(openReason({ state: { target: 'bot', view: 'full', minimizedAt: null } }), 'full');
assert.equal(openReason({ state: { target: 'preview', view: 'full', minimizedAt: null } }), 'full');
// user-initiated minimize cooldown (60 s, per conversation state)
assert.equal(openReason({ state: { ...pill, minimizedAt: 100_000 - (AUTO_OPEN_COOLDOWN_MS - 1) } }), 'cooldown');
assert.equal(openReason({ state: { ...pill, minimizedAt: 100_000 - AUTO_OPEN_COOLDOWN_MS } }), 'open');
assert.deepEqual(autoOpenPanel({ ...baseAuto, state: { ...pill, minimizedAt: 30_000 } }), {
  open: true, state: { target: 'bot', view: 'dock', minimizedAt: 30_000 },
});

// watermark merge: snapshot is required; a newer frame seq in the same epoch advances it, an old epoch does not
assert.equal(liveWatermark(null, { epoch: 'e1', seq: 5 }), null);
assert.deepEqual(liveWatermark({ epoch: 'e1', seq: 10 }, null), { epoch: 'e1', seq: 10 });
assert.deepEqual(liveWatermark({ epoch: 'e1', seq: 10 }, { epoch: 'e1', seq: 12 }), { epoch: 'e1', seq: 12 });
assert.deepEqual(liveWatermark({ epoch: 'e1', seq: 10 }, { epoch: 'e1', seq: 9 }), { epoch: 'e1', seq: 10 });
assert.deepEqual(liveWatermark({ epoch: 'e1', seq: 10 }, { epoch: 'e0', seq: 99 }), { epoch: 'e1', seq: 10 });
assert.deepEqual(liveWatermark({ epoch: null, seq: 10 }, { epoch: null, seq: 11 }), { epoch: null, seq: 11 });

// ---- continue ordering: hand back/resume first; never send when hand back fails ----
{
  const order: string[] = [];
  const failed = await continueAfterRelease(async () => { order.push('handBack'); return false; }, () => { order.push('send'); });
  assert.equal(failed, false);
  assert.deepEqual(order, ['handBack']);
  order.length = 0;
  const ok = await continueAfterRelease(async () => { order.push('handBack'); return true; }, () => { order.push('send'); });
  assert.equal(ok, true);
  assert.deepEqual(order, ['handBack', 'send']);
  order.length = 0;
  continueAfterResume(() => { order.push('resume'); }, () => { order.push('send'); });
  assert.deepEqual(order, ['resume', 'send']);
}

// ---- preview vs bot separation: preview actions only touch the chat session's browser state ----
{
  const store = new BrowserStore(), snap = store.getSnapshot;
  const url = 'https://example.org/';
  const chatTab = store.open('chat-session', url)!;
  const otherTab = store.open('other-session', url + 'other')!;
  const rect = { x: 16, y: 120, width: 328, height: 180 };
  // dock only for the chat session; undock of another session leaves it alone
  store.dock('chat-session', rect);
  store.undock('other-session');
  assert.deepEqual(snap().dock, { sessionId: 'chat-session', rect });
  store.dock('missing-session', rect); // ignored
  assert.deepEqual(snap().dock, { sessionId: 'chat-session', rect });
  // manual takeover pauses only the chat session's acts/reads
  store.pauseActs('chat-session');
  store.pauseActs('other-session');
  assert(store.isActPaused('chat-session') && store.isActPaused('other-session'));
  store.resumeActs('chat-session');
  assert(!store.isActPaused('chat-session') && store.isActPaused('other-session'));
  assert.equal(snap().tabs.find(t => t.id === otherTab)?.sessionId, 'other-session');
  assert.equal(snap().tabs.find(t => t.id === chatTab)?.sessionId, 'chat-session');
  // switching the panel target is pure state; it never touches either session's protocol state
  const before = snap();
  const afterSwitch = switchPanelTarget({ target: 'preview', view: 'dock', minimizedAt: null }, both, 'bot');
  assert.deepEqual(afterSwitch, { target: 'bot', view: 'dock', minimizedAt: null });
  assert.equal(snap(), before);
  assert(store.isActPaused('other-session'));
  // continue-after-resume only resumes the chat session, then sends
  const order: string[] = [];
  store.pauseActs('chat-session');
  continueAfterResume(() => { store.resumeActs('chat-session'); order.push('resume'); }, () => order.push('send'));
  assert.deepEqual(order, ['resume', 'send']);
  assert(!store.isActPaused('chat-session'));
  assert(store.isActPaused('other-session'));
  store.undock('chat-session');
  assert.equal(snap().dock, null);
  assert.equal(snap().tabs.length, 2);
}
console.log('live-panel tests passed');
