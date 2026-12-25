// The chat's Bot Screen live panel: panel state controller, pill row, the Bot Screen target (BotLivePanel) and
// the in-app browser target (ink pill → paper PIP → browserStore.show full screen).
// Rendered outside the inverted FlatList directly under the floating header.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, Tap } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { getPrefs } from '../../storage/prefs-store';
import { agentColor, fontStyle, useTheme } from '../../theme';
import { useFlash } from '../chat/thread/InputBar';
import { BrowserNotice } from '../browser/BrowserChrome';
import { activeTabOf, browserChatTargetView, browserPipCopy } from '../browser/presentation';
import { browserStore, type BrowserSnapshot } from '../browser/store';
import { usePreviewPresence } from '../browser/use-preview-presence';
import { agentFaceColor } from '../bots/avatar-draft';
import { useBot } from '../bots/use-bot';
import { displayMountKey, displayOrigin } from '../computer/display-logic';
import { Pulse } from '../computer/display-ui';
import { BotLivePanel, EMPTY_BOT_SUMMARY, sameBotSummary, type BotLiveSummary } from './BotLivePanel';
import { BrowserLivePip } from './BrowserLivePip';
import {
  BOT_CONTINUE_MESSAGE, PANEL_GAP, autoOpenPanel, chatPanelLayout, collapsePanel, expandPanel, lastMinimizeAt, minimizePanel, openPanel,
  reconcilePanel, rememberMinimize, samePanel,
  type AutoOpenInput, type DockHint, type LivePanelState, type LiveView,
} from './live-panel';
import { takeMainContinue } from './live-continue';

export interface ChatLivePanelOptions {
  /** The chat's runtime session id (the same id preview.open uses). */
  sessionId: string | null;
  online: boolean;
  /** Stable conversation identity keying the auto-open cooldown across conversation remounts. */
  conversationId: string;
}

export type ChatLivePanelAutoInput =
  Omit<AutoOpenInput, 'prefEnabled' | 'focused' | 'state' | 'botAvailable' | 'now'> & { now?: number };

export interface ChatLivePanelController {
  sessionId: string | null;
  /** Stable conversation identity (conversationKey) used to scope queued continuations. */
  conversationId: string;
  /** Chat layout uses the combined stage; the RFB viewer uses only its own stage. */
  panel: LivePanelState | null;
  screenView: LiveView | null;
  botSummary: Omit<BotLiveSummary, 'dockFooter'> & { dockFooter: DockHint };
  onBotSummary: (summary: BotLiveSummary) => void;
  engaged: boolean;
  covered: boolean;
  snapshot: BrowserSnapshot;
  botAvailable: boolean;
  open: () => void;
  expand: () => void;
  collapse: () => void;
  minimize: (now?: number) => void;
  maybeAutoOpen: (input: ChatLivePanelAutoInput) => boolean;
}

export function useChatLivePanel({ sessionId, online, conversationId }: ChatLivePanelOptions): ChatLivePanelController {
  const { focused, covered: locked, snapshot } = usePreviewPresence(sessionId);
  // The fullscreen browser covers the chat like the lock screen: pause the Bot Screen stream, keep the lease.
  const covered = locked || (!!sessionId && snapshot.shownSessionId === sessionId);
  const [panelRaw, setPanelRaw] = useState<LivePanelState | null>(null);
  const [botSummary, setBotSummary] = useState<BotLiveSummary>(EMPTY_BOT_SUMMARY);
  const onBotSummary = useCallback((next: BotLiveSummary) => {
    setBotSummary(prev => sameBotSummary(prev, next) ? prev : next);
  }, []);
  // Engaged tracks navigation focus only so a held lease survives app-lock coverage; coverage pauses the stream.
  const engaged = focused;
  const botAvailable = botSummary.available && online;
  const panel = reconcilePanel(panelRaw, botAvailable);
  const stateRef = useRef({ panel, botAvailable, engaged, covered });
  stateRef.current = { panel, botAvailable, engaged, covered };

  // Commit the availability fallback (unavailable drops the panel) after render.
  useEffect(() => {
    setPanelRaw(prev => {
      const next = reconcilePanel(prev, stateRef.current.botAvailable);
      return samePanel(prev, next) ? prev : next;
    });
  }, [botAvailable]);

  const open = useCallback(() => {
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.botAvailable);
      const next = openPanel(cur, stateRef.current.botAvailable);
      return samePanel(prev, next) ? prev : next;
    });
  }, []);
  const expand = useCallback(() => {
    // Never let the chat composer keep keyboard focus behind the remote desktop.
    Keyboard.dismiss();
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.botAvailable);
      const next = expandPanel(cur, stateRef.current.botAvailable);
      return samePanel(prev, next) ? prev : next;
    });
  }, []);
  const collapse = useCallback(() => {
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.botAvailable);
      const next = collapsePanel(cur, stateRef.current.botAvailable);
      return samePanel(prev, next) ? prev : next;
    });
  }, []);
  const minimize = useCallback((now?: number) => {
    const at = now ?? Date.now();
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.botAvailable);
      if (!cur) return prev;
      rememberMinimize(conversationId, at);
      const next = minimizePanel(cur, stateRef.current.botAvailable, at, true);
      return samePanel(prev, next) ? prev : next;
    });
  }, [conversationId]);
  const maybeAutoOpen = useCallback((input: ChatLivePanelAutoInput) => {
    const cur = stateRef.current;
    if (!cur.engaged || cur.covered) return false;
    const now = input.now ?? Date.now();
    const last = lastMinimizeAt(conversationId, now);
    const state = cur.panel
      ? { ...cur.panel, minimizedAt: cur.panel.minimizedAt ?? last }
      : last != null ? { view: 'pill' as const, minimizedAt: last } : null;
    const decision = autoOpenPanel({
      ...input,
      prefEnabled: getPrefs().liveAutoOpen,
      focused: cur.engaged && !cur.covered,
      state,
      botAvailable: cur.botAvailable,
      now,
    });
    if (!decision.open) return false;
    setPanelRaw(prev => {
      const availableNow = stateRef.current.botAvailable;
      const current = reconcilePanel(prev, availableNow);
      if (!availableNow || (current && (current.view === 'dock' || current.view === 'full'))) {
        return samePanel(prev, current) ? prev : current;
      }
      const next = reconcilePanel(decision.state, availableNow);
      return samePanel(prev, next) ? prev : next;
    });
    return true;
  }, [conversationId]);

  const screenView = panel?.view === 'pill' && !botSummary.pillText ? null : panel?.view ?? null;
  const browserView = sessionId && snapshot.activeTabBySession.has(sessionId) ? snapshot.chatViews.get(sessionId) ?? 'pill' : null;
  const { view, hint } = chatPanelLayout(screenView, browserView);
  return {
    sessionId, conversationId, screenView, onBotSummary, engaged, covered, snapshot,
    panel: view ? { view, minimizedAt: panel?.minimizedAt ?? null } : null,
    botSummary: { ...botSummary, dockFooter: hint, pillText: botSummary.pillText ?? (browserView ? 'ブラウザ' : null) },
    botAvailable: botAvailable || !!browserView,
    open, expand, collapse, minimize, maybeAutoOpen,
  };
}

export interface ChatLivePanelProps {
  /** Listen for browser notices immediately; defer only the expensive viewer and its status RPC. */
  viewerReady: boolean;
  live: ChatLivePanelController;
  profile: string;
  botName: string;
  /** Y position of the pill/dock row (safe area top + header, +48 with the connection pill). */
  panelTop: number;
  /** Search or an in-tree overlay/drawer is open: hide the panel, keep its state. */
  suppressed: boolean;
  /** Slash completions or the focused composer leave no room for the dock: hide/undock it, keeping state. */
  dockSuppressed: boolean;
  canContinue: boolean;
  onContinue: (message: string) => void;
}

export function ChatLivePanel({ viewerReady, live, profile, botName, panelTop, suppressed: overlay, dockSuppressed, canContinue, onContinue }: ChatLivePanelProps) {
  // BotChatScreen drops the whole inset when the combined dock won't fit.
  const suppressed = overlay || (dockSuppressed && live.panel?.view === 'dock');
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const auth = useAuthState();
  const origin = displayOrigin(auth.origin, auth.devAttach);
  const botKey = displayMountKey(profile, origin, auth.username, auth.state);
  const { screenView, botSummary, snapshot, sessionId } = live;
  const shown = live.engaged && !live.covered;
  const bot = useBot(profile);
  const liveColor = agentColor(agentFaceColor(bot.meta.color, bot.face), theme.dark);

  // ---- browser notice flash: preview.open errors etc. surface here while the fullscreen browser is closed ----
  const message = sessionId ? snapshot.notice.get(sessionId) : undefined;
  const previous = useRef<string | undefined>(message);
  const { note, flash } = useFlash();
  const fullPanel = screenView === 'full';
  useEffect(() => {
    if (message && message !== previous.current && shown && !suppressed && !fullPanel) flash(message);
    previous.current = message;
  }, [message, shown, suppressed, fullPanel, flash]);
  const noticeNode = shown && !suppressed && !fullPanel && note && note === message
    ? <BrowserNotice message={note} live={false} /> : null;

  // ---- targets: Bot Screen and browser stay independent so one never hides the other ----
  const fullBot = shown && !suppressed && fullPanel;
  const botPillVisible = shown && !suppressed && screenView === 'pill';
  const botDockVisible = shown && !suppressed && screenView === 'dock' && !dockSuppressed;
  const botPill = botPillVisible ? (
    <Tap accessibilityLabel={`${botName}の画面を開く、${botSummary.pillText}`} haptic="light"
      onPress={() => { Keyboard.dismiss(); live.open(); }}
      style={{ maxWidth: '100%', height: 44, justifyContent: 'center' }}>
      <View style={{ height: 40, flexDirection: 'row', gap: 8, alignItems: 'center', paddingLeft: 14, paddingRight: 14,
        borderRadius: 20, backgroundColor: theme.inv }}>
        <Pulse><View accessibilityElementsHidden importantForAccessibility="no" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: liveColor }} /></Pulse>
        <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.invfg }}>画面</Text>
      </View>
    </Tap>
  ) : null;

  const browserTab = activeTabOf(snapshot, sessionId);
  const browserTargetView = sessionId ? browserChatTargetView({
    focused: live.engaged, covered: live.covered, suppressed, fullScreenSession: snapshot.shownSessionId,
    sessionId, hasTab: !!browserTab, browserView: snapshot.chatViews.get(sessionId) ?? 'pill',
    dockSuppressed, botFullScreen: fullBot,
  }) : 'hidden';
  const browserCopy = browserTab && sessionId ? browserPipCopy(snapshot, sessionId, browserTab, botName) : null;
  const browserPill = browserTargetView === 'pill' && sessionId && browserCopy ? (
    <Tap accessibilityLabel={`ブラウザを開く、${browserCopy.heading}、${browserCopy.detail}`} haptic="light"
      onPress={() => { Keyboard.dismiss(); browserStore.expandChat(sessionId); }}
      style={{ maxWidth: '100%', height: 44, justifyContent: 'center' }}>
      <View style={{ height: 40, flexDirection: 'row', gap: 8, alignItems: 'center', paddingLeft: 12, paddingRight: 14,
        borderRadius: 20, backgroundColor: theme.inv }}>
        <AppIcon name="globe" size={16} strokeWidth={2.2} color={theme.invfg} />
        <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.invfg }}>ブラウザ</Text>
        <Pulse><View accessibilityElementsHidden importantForAccessibility="no" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: liveColor }} /></Pulse>
      </View>
    </Tap>
  ) : null;
  const pillsNode = botPill || browserPill ? (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 8, maxWidth: '100%' }}>
      {botPill}{browserPill}
    </View>
  ) : null;
  const browserPipNode = browserTargetView === 'dock' && sessionId && browserTab ? (
    <View style={{ width: '100%', maxWidth: 560, alignItems: 'center', marginTop: botDockVisible || pillsNode ? PANEL_GAP : 0 }}>
      <BrowserLivePip sessionId={sessionId} tab={browserTab} state={snapshot} botName={botName} panelTop={panelTop} preceding={screenView} />
    </View>
  ) : null;

  // A standalone Computer screen finish leaves one main-chat continuation; send it once this conversation is ready.
  useEffect(() => {
    if (shown && canContinue && takeMainContinue(live.conversationId)) onContinue(BOT_CONTINUE_MESSAGE);
  }, [shown, canContinue, live.conversationId, onContinue]);

  const hidden = !shown || suppressed;
  const rootStyle: StyleProp<ViewStyle> = fullBot
    ? { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 20, backgroundColor: theme.bg }
    : { position: 'absolute', top: panelTop, left: insets.left + 16, right: insets.right + 16, zIndex: 4, alignItems: 'center',
        ...(hidden ? { opacity: 0 } : null) };

  return (
    <View pointerEvents={fullBot ? 'auto' : hidden ? 'none' : 'box-none'}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={hidden} style={rootStyle}>
      {viewerReady && <BotLivePanel
        key={botKey}
        profile={profile}
        botName={botName}
        origin={origin}
        online={auth.state === 'connected'}
        engaged={live.engaged}
        covered={live.covered}
        suppressed={suppressed}
        dockSuppressed={dockSuppressed}
        panelView={screenView ?? 'pill'}
        canContinue={canContinue}
        onSummary={live.onBotSummary}
        onExpand={live.expand}
        onCollapseFull={live.collapse}
        onMinimize={() => live.minimize()}
        onContinue={() => onContinue(BOT_CONTINUE_MESSAGE)}
      />}
      {pillsNode ? (
        <View pointerEvents="box-none" style={{ width: '100%', maxWidth: 560, alignItems: 'center', marginTop: botDockVisible ? PANEL_GAP : 0 }}>
          {pillsNode}
        </View>
      ) : null}
      {browserPipNode}
      <View pointerEvents="box-none" style={{ width: '100%', maxWidth: 560, alignItems: 'center', marginTop: noticeNode ? 6 : 0 }}>
        {noticeNode}
      </View>
    </View>
  );
}
