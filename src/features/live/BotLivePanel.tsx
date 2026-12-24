// The Bot Screen target of the chat live panel: one persistent viewer/DisplaySurface tree for pill, paper PIP and
// full screen. Hiding never unmounts the surface (the hook pauses RFB with a non-clean close while a human lease is
// held); only leaving the chat (engaged=false) releases the lease like ComputerScreen.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { TAB_ROW, useDockFoot, useKeyboardHeight } from '../../components';
import { ComputerLive } from '../computer/ComputerLive';
import { useDisplayViewer } from '../computer/use-display-viewer';
import { continueAfterRelease, type LiveView } from './live-panel';

export interface BotLiveSummary {
  /** Bot Screen target can be shown: status known, supported, installed, not restricted, online, not unavailable. */
  available: boolean;
  /** Pill status text ({bot}が操作中 / 手動で操作中); null when the Bot pill should stay hidden. */
  pillText: string | null;
  /** Attention tone for the pill while this viewer holds the human lease. */
  attention: boolean;
  /** Chat layout footer hint; the PIP carries quick hand-back in its own action row, so this stays false. */
  dockFooter: boolean;
}

export const EMPTY_BOT_SUMMARY: BotLiveSummary = { available: false, pillText: null, attention: false, dockFooter: false };

export function sameBotSummary(a: BotLiveSummary, b: BotLiveSummary) {
  return a.available === b.available && a.pillText === b.pillText && a.attention === b.attention && a.dockFooter === b.dockFooter;
}

export interface BotLivePanelProps {
  profile: string;
  botName: string;
  origin: string | null;
  online: boolean;
  /** Chat navigation-focused: false releases the human lease like ComputerScreen. */
  engaged: boolean;
  /** App lock coverage: pause the stream without releasing the human lease. */
  covered: boolean;
  /** Search or an in-tree overlay/drawer is hiding the chat panel. */
  suppressed: boolean;
  /** Slash completions or the focused composer leave no room for the dock: pause it, keeping its state. */
  dockSuppressed: boolean;
  panelView: LiveView;
  canContinue: boolean;
  onSummary: (summary: BotLiveSummary) => void;
  onExpand: () => void;
  onCollapseFull: () => void;
  onMinimize: () => void;
  onContinue: () => void;
}

export function BotLivePanel(props: BotLivePanelProps) {
  const {
    profile, botName, origin, online, engaged, covered, suppressed, dockSuppressed, panelView, canContinue,
    onSummary, onExpand, onCollapseFull, onMinimize, onContinue,
  } = props;
  const keyboard = useKeyboardHeight();
  const foot = useDockFoot();
  // Same offset as the chat composer: the tab bar is under the surface/toolbar when the keyboard is closed.
  const bottomInset = TAB_ROW + foot;
  // visible = engaged && not covered && view !== pill && not suppressed && dock has room.
  // Availability is checked for the visual surface and for the hook's stream plan (visible also requires available).
  const requestedVisible = engaged && !covered && panelView !== 'pill' && !suppressed
    && !(dockSuppressed && panelView === 'dock');
  const viewer = useDisplayViewer({ profile, origin, engaged, visible: requestedVisible });
  const available = !!viewer.statusKnown && !!viewer.status?.supported && !!viewer.status?.installed
    && !viewer.restricted && !viewer.statusFailed && online && !viewer.unavailable;
  const visible = requestedVisible && available;
  const showDock = visible && panelView === 'dock';
  const showFull = visible && panelView === 'full';
  const running = !!viewer.status?.running;
  const holding = viewer.holding;
  const you = viewer.mode === 'you' || (holding && !running);
  const pillText = !available ? null : you ? '手動で操作中'
    : viewer.mode === 'other-human' ? 'ほかの人が操作中'
    : running ? `${botName}が操作中` : null;
  const attention = available && you;
  // The you-mode actions live inside the PIP card (quick 戻す) and full screen; no extra footer row.
  const dockFooter = false;

  useLayoutEffect(() => {
    onSummary({ available, pillText, attention, dockFooter });
  }, [available, pillText, attention, dockFooter, onSummary]);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [continuing, setContinuing] = useState(false);
  const finish = async () => {
    if (!canContinue || viewer.busy || continuing) return;
    setContinuing(true);
    try {
      // Hand back first; only a real release requests the continuation, guarded by the chat's callback.
      const ok = await continueAfterRelease(() => viewer.handBack(), () => { if (mounted.current) onContinue(); });
      if (ok && mounted.current) onCollapseFull();
    } finally {
      if (mounted.current) setContinuing(false);
    }
  };
  const collapse = () => {
    if (viewer.live && viewer.mode === 'you' && keyboard > 0) viewer.control(false);
    onCollapseFull();
  };

  useEffect(() => {
    if (!showFull) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { collapse(); return true; });
    return () => sub.remove();
  }, [showFull, onCollapseFull, viewer.live, viewer.mode, keyboard]);

  return <ComputerLive
    viewer={viewer}
    profile={profile}
    botName={botName}
    mode={showFull ? 'full' : showDock ? 'dock' : 'hidden'}
    onExitFull={collapse}
    backLabel="全画面表示を終了"
    onExpand={onExpand}
    onMinimize={onMinimize}
    onOpenChat={collapse}
    canFinish={canContinue}
    finishing={continuing}
    onFinish={() => { void finish(); }}
    keyboard={keyboard}
    bottomInset={bottomInset}
  />;
}
