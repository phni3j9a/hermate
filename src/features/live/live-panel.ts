// Pure state and policies for the chat's Bot Screen live panel (pill / dock / full screen). No React / React
// Native imports: `poc/test-live-panel.ts` runs this module under bun.
//
// Panel state is per conversation; the Bot Screen target owns the RFB viewer lease through BotLivePanel.
export type LiveView = 'pill' | 'dock' | 'full';

export interface LivePanelState {
  view: LiveView;
  /** Epoch ms of the last user-initiated minimize to the pill; gates the auto-open cooldown. */
  minimizedAt: number | null;
}

export const AUTO_OPEN_COOLDOWN_MS = 60_000;
/** Original dock geometry for callers using the boolean footer contract. */
export const LIVE_DOCK_HEIGHT = 224;
export const LIVE_DOCK_FOOTER_HEIGHT = 48;
export const PIP_HEIGHT = 110;
export const PANEL_GAP = 8;

// The chat passes this hint through to its layout helpers. Boolean hints still describe the original dock.
export type DockHint = boolean | 'pip' | 'pip-and-pill' | 'two-pips';
export function liveDockHeight(hint: DockHint): number {
  if (hint === 'pip') return PIP_HEIGHT;
  if (hint === 'pip-and-pill') return PIP_HEIGHT + PANEL_GAP + LIVE_PILL_HEIGHT;
  if (hint === 'two-pips') return 2 * PIP_HEIGHT + PANEL_GAP;
  return LIVE_DOCK_HEIGHT + (hint ? LIVE_DOCK_FOOTER_HEIGHT : 0);
}

export function chatPanelLayout(screen: LiveView | null, browser: 'pill' | 'dock' | null): { view: LiveView | null; hint: DockHint } {
  const view = screen === 'full' ? 'full' : screen === 'dock' || browser === 'dock' ? 'dock' : screen ?? browser;
  const hint: DockHint = screen === 'dock' && browser === 'dock' ? 'two-pips'
    : screen && browser && view === 'dock' ? 'pip-and-pill' : 'pip';
  return { view, hint };
}

/** Pill hit target (36 dp visual pill centered in a 44 dp tap row). */
export const LIVE_PILL_HEIGHT = 44;
/** Gap between the live panel bottom and the chat list's top edge (date separator). */
export const LIVE_PANEL_MARGIN = 24;
/** The dock's former clearance under it (#162), kept below the margin: the date separator still touched the dock on a Pixel 3. */
export const LIVE_DOCK_CLEARANCE = 48;
export const LIVE_DOCK_SURFACE_HEIGHT = 180;
export const BOT_CONTINUE_MESSAGE = '操作が終わりました。続きをお願いします。';

/** Per-conversation manual-minimize timestamps survive chat remounts (conversation switches) for the cooldown. */
const minimizedByConversation = new Map<string, number>();

function pruneMinimized(store: Map<string, number>, now: number, cooldownMs: number) {
  for (const [key, at] of store) if (now - at >= cooldownMs) store.delete(key);
}

export function rememberMinimize(conversation: string, at: number, store = minimizedByConversation): void {
  pruneMinimized(store, at, AUTO_OPEN_COOLDOWN_MS);
  store.set(conversation, at);
}

export function lastMinimizeAt(conversation: string, now: number, store = minimizedByConversation): number | null {
  pruneMinimized(store, now, AUTO_OPEN_COOLDOWN_MS);
  return store.get(conversation) ?? null;
}

/** Yield the dock to slash completions, or to the focused chat composer while the keyboard is open and the
 *  space between the panel top and the composer top cannot fit the dock. Keying on composer focus excludes
 *  keyboards opened by the docked Bot Screen RFB keyboard. */
export function liveDockSuppressed(input: {
  slashCompletions: boolean;
  composerFocused: boolean;
  keyboard: number;
  panelTop: number;
  composerTop: number;
  dockFooter?: DockHint;
}): boolean {
  if (input.slashCompletions) return true;
  return input.composerFocused && input.keyboard > 0 && input.composerTop - input.panelTop < liveDockHeight(input.dockFooter ?? false);
}

/** Visual top inset for the inverted chat list: clears the live pill/dock and leaves a margin under it. */
export function livePanelInset(panelTop: number, view: LiveView | null, dockFooter: DockHint = false): number | null {
  if (view === 'dock') return panelTop + liveDockHeight(dockFooter) + LIVE_DOCK_CLEARANCE + LIVE_PANEL_MARGIN;
  if (view === 'pill') return panelTop + LIVE_PILL_HEIGHT + LIVE_PANEL_MARGIN;
  return null;
}

/** Keep the current panel while the Bot Screen exists; an unavailable Bot Screen drops it (a re-open starts as a pill). */
export function reconcilePanel(state: LivePanelState | null, botAvailable: boolean): LivePanelState | null {
  if (!botAvailable) return null;
  if (!state) return { view: 'pill', minimizedAt: null };
  return state;
}

export function samePanel(a: LivePanelState | null, b: LivePanelState | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.view === b.view && a.minimizedAt === b.minimizedAt;
}

/** Open the Bot Screen (pill tap): always shows the dock. */
export function openPanel(state: LivePanelState | null, botAvailable: boolean): LivePanelState | null {
  const cur = reconcilePanel(state, botAvailable);
  if (!cur) return null;
  return { view: 'dock', minimizedAt: cur.minimizedAt };
}

export function expandPanel(state: LivePanelState | null, botAvailable: boolean): LivePanelState | null {
  if (!state) return null;
  const cur = reconcilePanel(state, botAvailable);
  if (!cur) return null;
  return cur.view === 'full' ? cur : { ...cur, view: 'full' };
}

/** Full screen → dock (hardware back / exit full); no-op for the other views. */
export function collapsePanel(state: LivePanelState | null, botAvailable: boolean): LivePanelState | null {
  if (!state) return null;
  const cur = reconcilePanel(state, botAvailable);
  if (!cur) return null;
  return cur.view === 'full' ? { ...cur, view: 'dock' } : cur;
}

/** Minimize to the pill; a user-initiated minimize records `now` for the per-conversation auto-open cooldown. */
export function minimizePanel(state: LivePanelState | null, botAvailable: boolean, now: number, userInitiated = true): LivePanelState | null {
  if (!state) return null;
  const cur = reconcilePanel(state, botAvailable);
  if (!cur) return null;
  return { ...cur, view: 'pill', minimizedAt: userInitiated ? now : cur.minimizedAt };
}

export interface LiveWatermark {
  epoch: string | null;
  seq: number;
}

export interface AutoOpenInput {
  prefEnabled: boolean;
  /** Chat is focused and not covered by the app lock. */
  focused: boolean;
  /** The event belongs to the chat's current runtime session. */
  currentSession: boolean;
  eventType: string;
  toolName: string | null | undefined;
  admissionId?: string | null;
  endedAdmission?: boolean;
  /** Transport marked the frame as reconnect-recovered. */
  replayed?: boolean;
  seq?: number | null;
  replayEpoch?: string | null;
  /** Snapshot `last_sequence` (and/or the newest observed frame seq) for this session, or null when no resume
   *  snapshot has been observed (archived / not-yet-opened session). */
  watermark: LiveWatermark | null;
  state: LivePanelState | null;
  /** Status known + supported + installed + not restricted + not failed + online + not unavailable; mode off is OK. */
  botAvailable: boolean;
  now: number;
  cooldownMs?: number;
}

export type AutoOpenReason =
  | 'pref_disabled' | 'not_focused' | 'not_current_session' | 'not_tool_event' | 'not_live_tool'
  | 'replayed' | 'admission_ended' | 'bot_unavailable' | 'no_watermark' | 'missing_seq'
  | 'stale_epoch' | 'stale_seq' | 'full' | 'docked' | 'cooldown';

export type AutoOpenDecision = { open: true; state: LivePanelState } | { open: false; reason: AutoOpenReason };

/** Combine the resume snapshot's watermark with the newest seq already observed for the same epoch. Only a
 *  snapshot watermark can authorize auto-open: without a resume snapshot we cannot tell live from history replay. */
export function liveWatermark(snapshot: LiveWatermark | null, observed: { epoch?: string | null; seq: number } | null | undefined): LiveWatermark | null {
  if (!snapshot) return null;
  if (observed && observed.epoch === snapshot.epoch && observed.seq > snapshot.seq) {
    return { epoch: snapshot.epoch, seq: observed.seq };
  }
  return { ...snapshot };
}

/** Tools that drive the Bot Screen or the built-in browser (preview tool names all start with `browser_`). */
export function isLiveToolName(name: unknown): name is string {
  return typeof name === 'string' && (name === 'computer_use' || name.startsWith('browser_'));
}

/**
 * Whether a gateway tool frame should auto-open the Bot Screen dock.
 *
 * Replay suppression: `replayed` catches reconnect replay (`session.events.since` and parked frames flushed
 * with `replayed: true`). Resume/history replay is filtered by the canonical snapshot watermark: the frame must
 * carry a finite `seq` strictly greater than the snapshot's `last_sequence` / newest observed seq, and a matching
 * `replay_epoch` when both sides name one. Frames before the resume snapshot answer (no watermark) and frames
 * for an admission whose `message.complete` already arrived (`endedAdmission`) are ignored. Both `tool.start`
 * and `tool.generating` count: `tool.generating` names the upcoming tool and opens the panel a beat earlier.
 *
 * The panel must currently be in the pill (or absent): full screen is never overridden and a panel the user is
 * viewing in dock/full is never hijacked. A user-initiated minimize within `cooldownMs` suppresses auto-open
 * for that conversation.
 */
export function autoOpenPanel(input: AutoOpenInput): AutoOpenDecision {
  if (!input.prefEnabled) return { open: false, reason: 'pref_disabled' };
  if (!input.focused) return { open: false, reason: 'not_focused' };
  if (!input.currentSession) return { open: false, reason: 'not_current_session' };
  if (input.eventType !== 'tool.start' && input.eventType !== 'tool.generating') return { open: false, reason: 'not_tool_event' };
  if (!isLiveToolName(input.toolName)) return { open: false, reason: 'not_live_tool' };
  if (input.replayed) return { open: false, reason: 'replayed' };
  if (input.endedAdmission) return { open: false, reason: 'admission_ended' };
  if (!input.botAvailable) return { open: false, reason: 'bot_unavailable' };
  const watermark = input.watermark;
  if (!watermark) return { open: false, reason: 'no_watermark' };
  const seq = input.seq;
  if (typeof seq !== 'number' || !Number.isFinite(seq)) return { open: false, reason: 'missing_seq' };
  if (input.replayEpoch && watermark.epoch && input.replayEpoch !== watermark.epoch) return { open: false, reason: 'stale_epoch' };
  if (seq <= watermark.seq) return { open: false, reason: 'stale_seq' };
  if (input.state?.view === 'full') return { open: false, reason: 'full' };
  if (input.state?.view === 'dock') return { open: false, reason: 'docked' };
  const minimizedAt = input.state?.minimizedAt;
  if (minimizedAt != null && input.now - minimizedAt < (input.cooldownMs ?? AUTO_OPEN_COOLDOWN_MS)) {
    return { open: false, reason: 'cooldown' };
  }
  return { open: true, state: { view: 'dock', minimizedAt: minimizedAt ?? null } };
}

/** Hand back / resume first; send the continue message only when that release actually succeeded. */
export async function continueAfterRelease(release: () => Promise<boolean>, send: () => void): Promise<boolean> {
  if (!await release()) return false;
  send();
  return true;
}
