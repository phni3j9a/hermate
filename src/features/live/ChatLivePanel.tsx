// The chat's live panel: panel state controller + pill row, preview dock card, browser notices, and the Bot
// Screen target (BotLivePanel). Rendered outside the inverted FlatList directly under the floating header.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Maximize2 from 'lucide-react-native/icons/maximize-2';
import Minimize2 from 'lucide-react-native/icons/minimize-2';
import Hand from 'lucide-react-native/icons/hand';
import { CircleAlert, Globe } from 'lucide-react-native';
import { SegmentedControl, Spinner, StatusDot, Tap } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { getPrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { useFlash } from '../chat/thread/InputBar';
import { pageTitle } from '../browser/navigation';
import { pillStatus } from '../browser/presentation';
import { browserStore, type BrowserSnapshot } from '../browser/store';
import { ActDot, BrowserNotice, BrowserPill, usePreviewPresence } from '../browser/PreviewMiniBar';
import { displayMountKey, displayOrigin } from '../computer/display-logic';
import { BarButton, Pulse, Tool } from '../computer/display-ui';
import { BotLivePanel, EMPTY_BOT_SUMMARY, sameBotSummary, type BotLiveSummary } from './BotLivePanel';
import {
  BOT_CONTINUE_MESSAGE, LIVE_DOCK_SURFACE_HEIGHT, LIVE_TARGET_OPTIONS, PREVIEW_CONTINUE_MESSAGE,
  autoOpenPanel, continueAfterResume, expandPanel, collapsePanel, lastMinimizeAt, minimizePanel, openPanel,
  reconcilePanel, rememberMinimize, samePanel, switchPanelTarget,
  type AutoOpenInput, type LiveAvailability, type LivePanelState, type LiveTarget, type LiveView,
} from './live-panel';

export interface ChatLivePanelOptions {
  /** The chat's runtime session id (the same id preview.open / useBrowserPreview uses). */
  sessionId: string | null;
  online: boolean;
  /** Stable conversation identity keying the auto-open cooldown across conversation remounts. */
  conversationId: string;
}

export type ChatLivePanelAutoInput =
  Omit<AutoOpenInput, 'prefEnabled' | 'focused' | 'state' | 'botAvailable' | 'now'> & { now?: number };

export interface ChatLivePanelController {
  sessionId: string | null;
  panel: LivePanelState | null;
  botSummary: BotLiveSummary;
  onBotSummary: (summary: BotLiveSummary) => void;
  focused: boolean;
  covered: boolean;
  engaged: boolean;
  snapshot: BrowserSnapshot;
  hasTab: boolean;
  botAvailable: boolean;
  previewAvailable: boolean;
  openTarget: (target: LiveTarget) => void;
  expand: () => void;
  collapse: () => void;
  minimize: (now?: number) => void;
  switchTarget: (target: LiveTarget) => void;
  maybeAutoOpen: (input: ChatLivePanelAutoInput) => boolean;
}

export function useChatLivePanel({ sessionId, online, conversationId }: ChatLivePanelOptions): ChatLivePanelController {
  const { focused, covered, snapshot, hasTab } = usePreviewPresence(sessionId);
  const [panelRaw, setPanelRaw] = useState<LivePanelState | null>(null);
  const [botSummary, setBotSummary] = useState<BotLiveSummary>(EMPTY_BOT_SUMMARY);
  const onBotSummary = useCallback((next: BotLiveSummary) => {
    setBotSummary(prev => sameBotSummary(prev, next) ? prev : next);
  }, []);
  // Engaged tracks navigation focus only so a held lease survives app-lock coverage; coverage pauses the stream.
  const engaged = focused;
  const botAvailable = botSummary.available && online;
  const previewAvailable = hasTab && !!sessionId;
  const avail = useMemo<LiveAvailability>(() => ({ botAvailable, previewAvailable }), [botAvailable, previewAvailable]);
  const panel = reconcilePanel(panelRaw, avail);
  const stateRef = useRef({ panel, avail, engaged, covered });
  stateRef.current = { panel, avail, engaged, covered };

  // Commit availability fallbacks (target switch / collapse full → dock / nothing) after render.
  useEffect(() => {
    setPanelRaw(prev => {
      const next = reconcilePanel(prev, stateRef.current.avail);
      return samePanel(prev, next) ? prev : next;
    });
  }, [botAvailable, previewAvailable]);

  const openTarget = useCallback((target: LiveTarget) => {
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.avail);
      const next = openPanel(cur, stateRef.current.avail, target);
      return samePanel(prev, next) ? prev : next;
    });
  }, []);
  const expand = useCallback(() => {
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.avail);
      const next = expandPanel(cur, stateRef.current.avail);
      return samePanel(prev, next) ? prev : next;
    });
  }, []);
  const collapse = useCallback(() => {
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.avail);
      const next = collapsePanel(cur, stateRef.current.avail);
      return samePanel(prev, next) ? prev : next;
    });
  }, []);
  const minimize = useCallback((now?: number) => {
    const at = now ?? Date.now();
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.avail);
      if (!cur) return prev;
      rememberMinimize(conversationId, at);
      const next = minimizePanel(cur, stateRef.current.avail, at, true);
      return samePanel(prev, next) ? prev : next;
    });
  }, [conversationId]);
  const switchTarget = useCallback((target: LiveTarget) => {
    setPanelRaw(prev => {
      const cur = reconcilePanel(prev, stateRef.current.avail);
      const next = switchPanelTarget(cur, stateRef.current.avail, target);
      return samePanel(prev, next) ? prev : next;
    });
  }, []);
  const maybeAutoOpen = useCallback((input: ChatLivePanelAutoInput) => {
    const cur = stateRef.current;
    if (!cur.engaged || cur.covered) return false;
    const now = input.now ?? Date.now();
    const last = lastMinimizeAt(conversationId, now);
    const state = cur.panel
      ? { ...cur.panel, minimizedAt: cur.panel.minimizedAt ?? last }
      : last != null ? { target: 'bot' as const, view: 'pill' as const, minimizedAt: last } : null;
    const decision = autoOpenPanel({
      ...input,
      prefEnabled: getPrefs().liveAutoOpen,
      focused: cur.engaged && !cur.covered,
      state,
      botAvailable: cur.avail.botAvailable,
      now,
    });
    if (!decision.open) return false;
    setPanelRaw(prev => {
      const availNow = stateRef.current.avail;
      const current = reconcilePanel(prev, availNow);
      if (!availNow.botAvailable || (current && (current.view === 'dock' || current.view === 'full'))) {
        return samePanel(prev, current) ? prev : current;
      }
      const next = reconcilePanel(decision.state, availNow);
      return samePanel(prev, next) ? prev : next;
    });
    return true;
  }, [conversationId]);

  return {
    sessionId, panel, botSummary, onBotSummary, focused, covered, engaged, snapshot, hasTab,
    botAvailable, previewAvailable, openTarget, expand, collapse, minimize, switchTarget, maybeAutoOpen,
  };
}

export interface ChatLivePanelProps {
  live: ChatLivePanelController;
  profile: string;
  botName: string;
  /** Y position of the pill/dock row (safe area top + header, +48 with the connection pill). */
  panelTop: number;
  /** Search or an in-tree overlay/drawer is open: hide the panel, keep its state. */
  suppressed: boolean;
  /** Slash completions or the focused composer leave no room for the dock: hide/undock it, keeping state. */
  dockSuppressed: boolean;
  keyboard: number;
  canContinue: boolean;
  onContinue: (message: string) => void;
}

export function ChatLivePanel({ live, profile, botName, panelTop, suppressed, dockSuppressed, keyboard, canContinue, onContinue }: ChatLivePanelProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const auth = useAuthState();
  const origin = displayOrigin(auth.origin, auth.devAttach);
  const botKey = displayMountKey(profile, origin, auth.username, auth.state);
  const { panel, snapshot, engaged, covered, sessionId } = live;
  const shown = engaged && !covered;

  // ---- browser notice flash (per chat session) ----
  const message = sessionId ? snapshot.notice.get(sessionId) : undefined;
  const previous = useRef<string | undefined>(message);
  const { note, flash } = useFlash();
  const fullPanel = panel?.view === 'full';
  useEffect(() => {
    if (message && message !== previous.current && shown && !suppressed && !fullPanel) flash(message);
    previous.current = message;
  }, [message, shown, suppressed, fullPanel, flash]);

  // ---- preview target: tab, dock measurement and lifecycle ----
  const tab = sessionId && live.previewAvailable
    ? snapshot.tabs.find(t => t.id === snapshot.activeTabBySession.get(sessionId)) : undefined;
  const previewTarget = panel?.target === 'preview' && live.previewAvailable && !!tab;
  const previewView: LiveView | null = previewTarget ? panel!.view : null;
  // Full screen preview keeps the dock registered so minimizing the browser returns to it; the card stays
  // mounted (opacity 0) so its placeholder still measures the rect. Search/blur/overlays undock.
  const previewCardShown = previewTarget && (previewView === 'dock' || previewView === 'full') && shown && !suppressed
    && !(previewView === 'dock' && dockSuppressed);
  const previewInteractive = previewCardShown && previewView === 'dock';
  const dockWanted = previewCardShown;

  const dockWantedRef = useRef(false);
  dockWantedRef.current = dockWanted && !!sessionId;
  const sessionRef = useRef<string | null>(sessionId);
  sessionRef.current = sessionId;
  const placeholderRef = useRef<React.ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (!dockWanted || !sessionId) return;
    return () => { browserStore.undock(sessionId); };
  }, [dockWanted, sessionId]);

  const measure = useCallback(() => {
    const sid = sessionRef.current;
    if (!dockWantedRef.current || !sid) return;
    const node = placeholderRef.current;
    if (!node) return;
    node.measureInWindow((x, y, width, height) => {
      if (!dockWantedRef.current || sessionRef.current !== sid) return;
      if (width > 0 && height > 0) browserStore.dock(sid, { x, y, width, height });
    });
  }, []);

  useEffect(() => {
    if (!dockWanted || !sessionId) return;
    measure();
    const raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [dockWanted, sessionId, panelTop, previewView, suppressed, winW, winH, keyboard, measure]);

  // Full-screen browser minimize calls browserStore.show(null): collapse the panel back to its dock.
  const collapse = live.collapse;
  useEffect(() => {
    if (!sessionId) return;
    if (panel?.target === 'preview' && panel.view === 'full' && snapshot.shownSessionId !== sessionId) {
      collapse();
    }
  }, [sessionId, panel?.target, panel?.view, snapshot.shownSessionId, collapse]);

  const paused = !!sessionId && snapshot.actPaused.has(sessionId);
  const title = tab ? pageTitle(tab) : '';
  const status = tab ? pillStatus(snapshot, tab) : null;
  const expandPreview = () => {
    if (!sessionId || !tab) return;
    Keyboard.dismiss();
    browserStore.show(sessionId);
    live.expand();
  };

  const previewHeader = tab ? (
    <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 2, gap: 4 }}>
      <View pointerEvents="none" style={{ width: 16, alignItems: 'center' }}>
        {status === '停止中' || status === '操作中' ? <ActDot paused={status === '停止中'} />
          : tab.loading ? <Spinner size={13} />
          : tab.error ? <CircleAlert size={15} color={theme.red} />
          : <Globe size={15} color={theme.fg2} />}
      </View>
      <Text numberOfLines={1} accessibilityLabel={[title, status].filter(Boolean).join('、')} accessibilityLiveRegion="polite"
        style={{ flex: 1, minWidth: 0, ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
        {title}{status ? <Text style={{ ...fontStyle('400'), color: theme.fg2 }}>{` · ${status}`}</Text> : null}
      </Text>
      {live.botAvailable && live.previewAvailable ? (
        <SegmentedControl<LiveTarget> compact label="ライブパネルの表示対象" track="seg" minWidth={44}
          options={LIVE_TARGET_OPTIONS} value="preview" onChange={(target) => { if (target === 'bot') live.switchTarget('bot'); }} />
      ) : null}
      <Tool icon={Maximize2} label="全画面で表示" onPress={expandPreview} />
      <Tool icon={Minimize2} label="パネルを最小化" onPress={() => live.minimize()} />
    </View>
  ) : null;

  const previewActions = paused ? (
    <View style={{ height: 60, paddingTop: 4, paddingBottom: 4, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <BarButton label="再開" primary={!canContinue} onPress={() => { if (sessionId) browserStore.resumeActs(sessionId); }} />
      {canContinue ? (
        <BarButton primary label="完了して続きを依頼" onPress={() => {
          const sid = sessionId;
          if (!sid) return;
          continueAfterResume(() => browserStore.resumeActs(sid), () => onContinue(PREVIEW_CONTINUE_MESSAGE));
        }} />
      ) : null}
    </View>
  ) : (
    <View style={{ height: 60, paddingTop: 4, paddingBottom: 4, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <BarButton primary label="引き継ぐ" icon={Hand} onPress={() => { if (sessionId) browserStore.pauseActs(sessionId); }} />
    </View>
  );

  const previewCard = previewCardShown && tab ? (
    <View pointerEvents={previewInteractive ? 'auto' : 'none'}
      importantForAccessibility={previewInteractive ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!previewInteractive}
      style={{ width: '100%', maxWidth: 560, borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elev, overflow: 'hidden',
        opacity: previewInteractive ? 1 : 0 }}>
      {previewHeader}
      <View ref={placeholderRef} collapsable={false} onLayout={measure} pointerEvents="none"
        style={{ height: LIVE_DOCK_SURFACE_HEIGHT, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
        <Globe size={22} color={theme.fg2} />
      </View>
      {previewActions}
    </View>
  ) : null;

  // ---- pill row ----
  const pillsVisible = shown && !suppressed && panel?.view === 'pill';
  const pillsNode = pillsVisible ? (
    <View pointerEvents="box-none" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      {tab ? <BrowserPill tab={tab} state={snapshot} onPress={() => { Keyboard.dismiss(); live.openTarget('preview'); }} /> : null}
      {live.botAvailable && live.botSummary.pillText ? (
        <Tap accessibilityLabel={`${botName}の画面を開く、${live.botSummary.pillText}`} haptic="light"
          onPress={() => { Keyboard.dismiss(); live.openTarget('bot'); }}
          style={{ maxWidth: '100%', height: 44, justifyContent: 'center' }}>
          <View style={{ height: 36, flexDirection: 'row', gap: 6, alignItems: 'center', paddingLeft: 12, paddingRight: 12,
            borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elev }}>
            <Pulse><StatusDot tone={live.botSummary.attention ? 'attention' : 'busy'} /></Pulse>
            <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg }}>画面</Text>
            <Text numberOfLines={1} style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{live.botSummary.pillText}</Text>
          </View>
        </Tap>
      ) : null}
    </View>
  ) : null;

  const noticeNode = shown && !suppressed && panel?.view !== 'full' && note && note === message
    ? <BrowserNotice message={note} live={false} /> : null;

  const fullBot = shown && !suppressed && panel?.target === 'bot' && panel.view === 'full';
  const hidden = !shown || suppressed;
  const rootStyle: StyleProp<ViewStyle> = fullBot
    ? { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 20, backgroundColor: theme.bg }
    : { position: 'absolute', top: panelTop, left: insets.left + 16, right: insets.right + 16, zIndex: 4, alignItems: 'center',
        ...(hidden ? { opacity: 0 } : null) };

  return (
    <View pointerEvents={fullBot ? 'auto' : hidden ? 'none' : 'box-none'}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={hidden} style={rootStyle}>
      <View pointerEvents="box-none" style={{ width: '100%', maxWidth: 560, alignItems: 'center' }}>{pillsNode}</View>
      <View pointerEvents="box-none" style={{ width: '100%', maxWidth: 560, alignItems: 'center' }}>{previewCard}</View>
      <BotLivePanel
        key={botKey}
        profile={profile}
        botName={botName}
        origin={origin}
        online={auth.state === 'connected'}
        engaged={engaged}
        covered={covered}
        suppressed={suppressed}
        dockSuppressed={dockSuppressed}
        panelTarget={panel?.target ?? null}
        panelView={panel?.view ?? 'pill'}
        bothTargets={live.botAvailable && live.previewAvailable}
        canContinue={canContinue}
        onSummary={live.onBotSummary}
        onSwitchTarget={() => live.switchTarget('preview')}
        onExpand={() => live.expand()}
        onCollapseFull={live.collapse}
        onMinimize={() => live.minimize()}
        onContinue={() => onContinue(BOT_CONTINUE_MESSAGE)}
      />
      <View pointerEvents="box-none" style={{ width: '100%', maxWidth: 560, alignItems: 'center', marginTop: noticeNode ? 6 : 0 }}>
        {noticeNode}
      </View>
    </View>
  );
}
