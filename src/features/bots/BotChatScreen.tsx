// D-BotChat: a Bot's conversations, live against the gateway. The route component is a thin shell over one
// conversation at a time: the Agent's canonical main chat, an existing side chat (by stored session id), or a
// new side-chat draft that calls session.create on its first send. History comes from session.transcript (newest
// page first, older pages when the list reaches its top); turns stream in keyed by admission_id and are swapped
// for the stored rows once message.complete says they are persisted, which is also how other surfaces' turns
// (Desktop, routine deliveries) appear. Approval / clarify prompts are answered from cards in the list.
// The + attaches photos and files (D-ChatRich) and the mic dictates into the box (D-ChatDictate, no voice chat).
// S-6: a prompt whose answer was lost stays on screen as uncertain and is only ever retried by hand, as the same
// submission (logic/submission.ts, shared with the normal chat). S-7: the reasoning as delivered folds under its
// turn, and the header's context ring opens the normal chat's context sheet (breakdown, compaction).
import { useFocusEffect } from '@react-navigation/native';
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useReducedMotion as useInitialMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, BottomSheet, EmptyState, hapticLight, PressableRow, PrimaryButton, Spinner, Tap, useDockFoot, useKeyboardHeight, useReducedMotion } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { openCanonicalChat, readChatPage, type ChatItem } from '../../hermes/bots/canonical-chat';
import { baselineSessionSeen, markSeen, markSessionSeen, otherSideChatActivity, unreadCount } from '../../hermes/bots/local-state';
import { canonicalIds } from '../../hermes/bots/roster';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { CanonicalPendingAdmission, CanonicalSnapshot, StoredTranscriptResult, TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';
import { jsonRpcErrorReason } from '../../hermes/vendor/json-rpc-channel';
import type { BotsStackScreenProps } from '../../navigation/types';
import type { ReasoningLevel } from '../../storage/prefs-store';
import { useDraft, useReading } from '../../storage/use-drafts';
import { agentColor, agentSurface, fontStyle, mix, useTheme } from '../../theme';
import { WorldSceneLayer, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { ChatScene } from '../agent-world/chat-scene';
import { agentLook } from './team-model';
import { useStepUp } from '../lock/use-step-up';
import { promptText, stageAttachments, type Attachment } from '../chat/logic/attachments';
import { branchSession, compressSession, createChat, detachChat, effortLabels, getProfileReasoning, mutateSession, readChatSnapshot, retainChatLease, resumeChat, resumeQueue, runCommand, sessionArchived, sessionMeta, setArchived as setSessionArchived, shortModelName, toHermesEffort, uuid } from '../chat/logic/api';
import { answerBranchTarget, branchError, branchTarget, type BranchTarget } from '../chat/logic/branch';
import { buildConversationItems, approvalChoiceAllowed, type StepsRow } from '../chat/logic/conversation-content';
import { approvalRespondParams, normalizeCanonicalPrompt, normalizeCanonicalPrompts } from '../approvals/approval-card';
import type { Point } from '../chat/logic/chat-motion';
import type { ToolPart } from '../chat/logic/thread';
import { ConversationBotTurn, ConversationStepsRow, InkUserBubble } from '../chat/thread/ConversationMessages';
import { ApprovalPromptCard, ClarifyPromptCard, type ApprovalCardVisual } from '../chat/thread/ConversationCards';
import { CardCollapseGhost, ChatCardMotion, type CardMotionItem } from '../chat/thread/ChatCardMotion';
import { ToolDetailSheet } from '../chat/thread/ToolDetailSheet';
import { VaultPromptSheet } from '../chat/thread/VaultPromptSheet';
import { useVaultPromptViewer } from '../chat/hooks/useVaultPromptViewer';
import { vaultPromptStore } from '../chat/logic/vault-prompts';
import { carriedUsage, compactNote, eventUsage, type ContextUsage } from '../chat/logic/context';
import { ChatLivePanel, useChatLivePanel, type ChatLivePanelController, type ChatLivePanelAutoInput } from '../live/ChatLivePanel';
import { isLiveToolName, liveDockSuppressed, livePanelInset, liveWatermark } from '../live/live-panel';
import { useBusyQueue } from '../chat/hooks/useBusyQueue';
import { refusal } from '../chat/logic/queue';
import { BusyQueue } from '../chat/thread/BusyQueue';
import { useSlashCompletions } from '../chat/hooks/useSlashCompletions';
import { botCompletions, botSlashNeed, directiveStep, routeSlash, slashErrorText } from '../chat/logic/slash';
import { confirmSubmission, payloadFor, pendingFor, replayable, submitPayload, type Confirmation, type Ledger } from '../chat/logic/submission';
import { useRestoredContext } from '../chat/hooks/useRestoredContext';
import {
  CHAT_FACE_HEIGHT, CHAT_NAME_HEIGHT, CHAT_SUB_ROW, CHAT_SUB_TARGET, CHAT_TITLE_HEIGHT, CHAT_TITLE_WIDTH,
  chatHeaderLayout, chatSwipeExpansion, chatSwipeFade, findCountLabel, shouldCloseChatSwipe, withAlpha,
} from '../chat/logic/chat-shell';
import { AttachMenu } from '../chat/thread/Attachments';
import { FindActions, FindBar, type FindAction } from '../chat/thread/FindBar';
import { PastRequestsSheet } from '../chat/thread/ThreadSearch';
import { ContextIndicator } from '../chat/thread/ContextIndicator';
import { ContextSheet } from '../chat/thread/ContextSheet';
import { isQuotaError } from '../rate-limits/logic';
import { useRateLimits } from '../rate-limits/useRateLimits';
import { DictationStatus } from '../chat/thread/DictateBar';
import { InputBar, useComposerDraft } from '../chat/thread/InputBar';
import { deviceIO } from '../chat/thread/pickers';
import { CommandRow } from '../chat/thread/Messages';
import { SlashCompletions } from '../chat/thread/SlashCompletions';
import { friendlyError } from '../chat/thread/format';
import { useCopy } from '../chat/thread/hooks';
import { clearSessionModelSwitch, setSessionModelSwitch, setSessionReasoningSwitch } from '../chat/session-model-handoff';
import { claimPending, pendingBatch, queueCompletion, type CommandItem } from '../chat/logic/thread';
import { ArtifactHost } from '../artifacts/Artifacts';
import { advancesQueueHold, completeTail, frameTail, liveItem, markFrame, pendingTail, resumeState, resumeTail, settleTail, switchSessionTail, tailKey, type Mine, type ResumeMark, type Tail } from './chat-tail';
import { takeQuickSend, type QuickSend } from './quick-send';
import { applyStreamFrames, DeltaBatcher, isStreamDelta, type StreamFrame } from './stream-batch';
import { BotAvatar } from './BotAvatar';
import { guardMessage } from './bot-actions';
import { noteFirstRealSend } from '../notifications/first-push-offer';
import { currentAccount } from '../../storage/account-data';
import { MAIN_ATTENTION_KEY, reportAttention, updateBotsLocal, useBotsLocal } from './bots-store';
import { DayMark, Notice, type BotItem, type Prompt, type Who } from './chat-parts';
import { useToast } from './Toast';
import { holdBotSession, liveBotSession, releaseBotSession, useBot } from './use-bot';
import { conversationDraftKey, conversationFromParams, conversationKey, conversationParams, conversationSubtitle, newDraftId, sameConversation, sideChatRows, snapshotTitle, type AgentConversation, type ConversationDraftModel } from './conversation';
import { useSessions } from '../chat/hooks/useSessions';
import { AgentSidebar, type SidebarSessions } from './AgentSidebar';
import { branchAction, branchBlockReason, branchItems, branchRowId, branchWithUniqueTitle, editAction } from './branch-logic';
import type { Loose } from './live-turn';

const PAGE = 50;
const HEADER_SIDE = { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' } as const;
/** Our own turn: `gen` (execution_generation) arrives with the submit answer or the turn's first frame. */
interface Own { submission: string; text: string; admission?: string; gen?: number; stopping?: boolean }
type UserRow = Extract<ChatItem, { kind: 'user' }> & { problem?: Mine['problem']; sub?: string; wire?: string };
type Row = Exclude<ChatItem, { kind: 'user' }> | UserRow | StepsRow | { kind: 'card'; key: string; card: Prompt }
  | { kind: 'command'; key: string; item: CommandItem }
  | { kind: 'ghost'; key: string; height: number };
/** The open long-press sheet: `token` guards the async fresh-snapshot lookup against a newer selection. */
type Selection = {
  token: number; item: UserRow; loading?: boolean; session?: string;
  target?: BranchTarget; revision?: number | null; reason?: string;
};
/** The edit-resend banner's state: `text` edits the banner's composer copy; `previous` is the untouched draft. */
type EditState = { target: BranchTarget; text: string; previous: string; revision: number | null };

const Gap = () => <View style={{ height: 20 }} />;

const sendError = (e: unknown) => (e instanceof Error && e.message === 'Test authority required' ? guardMessage(e)
  : e instanceof Error && /[\u3040-\u30ff]/.test(e.message) ? e.message : '送信できませんでした');
const resendable = (list?: Attachment[]) => (list ?? []).filter((a) => /^file:/.test(a.uri));
/** A branch failure: branch-specific wording first, else the app's friendly Japanese (demo mode, offline, …). */
const branchFailure = (e: unknown) => {
  const mapped = branchError(e);
  if (!/^会話を分岐できませんでした/.test(mapped)) return mapped;
  const raw = e instanceof Error ? e.message : String((e as { data?: { reason?: unknown } })?.data?.reason ?? e);
  const friendly = friendlyError(raw);
  return friendly === '問題が起きました。もう一度試してください' ? mapped : friendly;
};
const fenceConflict = (e: unknown) => {
  const reason = String((e as { data?: { reason?: unknown } })?.data?.reason ?? (e instanceof Error ? e.message : e));
  return /revision[ _]conflict|stale_generation|セッションが更新されました/i.test(reason);
};

type SwitchOptions = { archived?: boolean; initialPrompt?: string; literal?: boolean; searchQuery?: string };

/** Route component: owns the current conversation, its remount key, archived state, param sync and the profile's
 *  side-chat list (for read marks and the header badge). The conversation itself is remounted per switch. */
export function BotChatScreen(props: BotsStackScreenProps<'BotChat'>) {
  return <ChatShell key={props.route.params.profile} {...props} />;
}

function ChatShell({ navigation, route }: BotsStackScreenProps<'BotChat'>) {
  const { profile } = route.params;
  const [scene] = useState(() => new ChatScene());
  const [stage, setStage] = useState(0);
  const showingHistory = stage >= 3;
  const advance = useCallback((next: number) => setStage(prev => Math.max(prev, next)), []);
  const top = useSafeAreaInsets().top;
  const { theme } = useTheme();
  const client = useHermesClient();
  const bot = useBot(profile);
  const canonical = useMemo(() => (bot.row ? canonicalIds(bot.row) : []), [bot.row]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [initial] = useState<AgentConversation>(() => conversationFromParams(route.params));
  const sessions = useSessions({ archived: false, profile, enabled: stage >= (initial.kind === 'session' ? 2 : 4) });
  const { refresh: refreshSessions } = sessions;
  // Keep pinned archive rows for read-only route resolution, never for active search results.
  const knownSides = useMemo(() => sideChatRows(sessions.rows, canonical), [sessions.rows, canonical]);
  const sideRows = useMemo(() => knownSides.filter((r) => !r.archived), [knownSides]);
  const local = useBotsLocal();
  // Claim once in the shell: popping before the first picture must not send old words on a later open.
  const quick = useRef<QuickSend | undefined>(undefined);
  useLayoutEffect(() => { quick.current ??= takeQuickSend(initial); }, [initial]);
  const [conversation, setConversation] = useState<AgentConversation>(initial);
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;
  const [mountKey, setMountKey] = useState(0);
  const mountKeyRef = useRef(0);
  const [archived, setArchived] = useState(false);
  const archivedRef = useRef(archived);
  archivedRef.current = archived;
  const [initialPrompt, setInitialPrompt] = useState<string | undefined>(undefined);
  const [literalPrompt, setLiteralPrompt] = useState(false);
  const [pendingSearch, setPendingSearch] = useState<string | undefined>(() => route.params.searchQuery?.trim() || undefined);
  const [searchRequest, setSearchRequest] = useState<{ id: number; query?: string }>({ id: 0 });
  const [draftModel, setDraftModel] = useState<ConversationDraftModel | undefined>(undefined);
  const [archivedTitles, setArchivedTitles] = useState<readonly string[]>([]);
  const [queueCount, setQueueCount] = useState(0);
  const [activeRunning, setActiveRunning] = useState(false);
  // An external route-param open by session id waits for its one archived lookup before mounting writable.
  const [checking, setChecking] = useState(initial.kind === 'session');
  const checkSeq = useRef(0);
  const sideRowsRef = useRef(knownSides);
  sideRowsRef.current = knownSides;

  // Incoming route.params from outside (Bots menu, Inbox, deep link, Quick Send → main) switch conversation. Params
  // equal to the current conversation (including the echo of our own setParams) are a no-op. `lastRouteKey` is set
  // synchronously before our own setParams so a params render that lands before the state update cannot re-apply
  // the switch and remount (which would wipe initialPrompt).
  const routeKey = conversationKey(conversationFromParams(route.params));
  const lastRouteKey = useRef(routeKey);
  const lastRouteParams = useRef(route.params);
  const remount = useCallback(() => {
    const next = mountKeyRef.current + 1;
    mountKeyRef.current = next;
    setMountKey(next);
  }, []);
  const knownTitles = useMemo(() => {
    const titles = new Set<string>();
    for (const row of sessions.rows) if (row.title.trim()) titles.add(row.title.trim());
    for (const title of archivedTitles) if (title.trim()) titles.add(title.trim());
    return [...titles];
  }, [sessions.rows, archivedTitles]);
  const onArchivedTitles = useCallback((titles: readonly string[]) => {
    setArchivedTitles((old) => old.length === titles.length && old.every((t, i) => t === titles[i]) ? old : [...titles]);
  }, []);

  // External opens by session id start read-only when the side chat is archived; the active list excludes archived
  // rows, so read just this session once before mounting its writable conversation.
  useEffect(() => {
    if (initial.kind !== 'session') return;
    const token = ++checkSeq.current;
    void sessionArchived(client, initial.storedSessionId, profile).catch(() => null).then((isArchived) => {
      if (token !== checkSeq.current) return;
      const readOnly = isArchived === true;
      archivedRef.current = readOnly;
      setArchived(readOnly);
      setChecking(false);
    });
    return () => { if (checkSeq.current === token) checkSeq.current++; };
  }, [client, initial, profile]);

  /** Switch the open conversation without growing the navigation history; the inner component remounts. */
  const switchTo = useCallback((next: AgentConversation, opts?: SwitchOptions) => {
    const nextArchived = next.kind === 'session' && !!opts?.archived;
    const searchQuery = opts?.searchQuery?.trim() || undefined;
    if (sameConversation(next, conversationRef.current) && nextArchived === archivedRef.current && !opts?.initialPrompt) {
      if (searchQuery) {
        setSidebarOpen(false);
        setSearchRequest((r) => ({ id: r.id + 1, query: searchQuery }));
      }
      return;
    }
    // a pending archived lookup belongs to the conversation we are leaving
    ++checkSeq.current;
    setChecking(false);
    conversationRef.current = next;
    archivedRef.current = nextArchived;
    setConversation(next);
    setArchived(nextArchived);
    setInitialPrompt(opts?.initialPrompt);
    setLiteralPrompt(!!opts?.literal);
    setDraftModel(undefined);
    setQueueCount(0);
    setActiveRunning(false);
    setPendingSearch(searchQuery);
    remount();
    setSidebarOpen(false);
    lastRouteKey.current = conversationKey(next);
    navigation.setParams({ ...conversationParams(next), searchQuery: undefined });
    if (next.kind === 'session' && !sideRowsRef.current.some((r) => r.id === next.storedSessionId)) void refreshSessions();
  }, [navigation, refreshSessions, remount]);

  const openSidebar = useCallback(() => { advance(4); setSidebarOpen(true); }, [advance]);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  /** The sidebar's in-conversation search row closes the drawer and hands off to the inner search bar. */
  const openSearch = useCallback((query?: string) =>
    setSearchRequest((r) => ({ id: r.id + 1, query: query?.trim() || undefined })), []);

  /** Draft → session after the first send: update the shell conversation and params, keep the mount key. */
  const onPromoted = useCallback((storedSessionId: string, draftId: string, promote: boolean) => {
    // bring the promoted side chat into the shell's list so the sidebar and header subtitle see it
    void refreshSessions();
    const cur = conversationRef.current;
    if (!promote || cur.kind !== 'draft' || cur.draftId !== draftId) return;
    const next: AgentConversation = { kind: 'session', profile, storedSessionId };
    conversationRef.current = next;
    archivedRef.current = false;
    setConversation(next);
    setArchived(false);
    setInitialPrompt(undefined);
    setLiteralPrompt(false);
    setPendingSearch(undefined);
    lastRouteKey.current = conversationKey(next);
    navigation.setParams({ ...conversationParams(next), searchQuery: undefined });
  }, [navigation, profile, refreshSessions]);

  /** Restoring an archived side chat refreshes the list, then remounts the conversation writable in place only
   *  when that conversation is still the one on screen. */
  const onRestored = useCallback(async () => {
    const key = conversationKey(conversationRef.current);
    const mount = mountKeyRef.current;
    await refreshSessions();
    if (mountKeyRef.current !== mount || conversationKey(conversationRef.current) !== key) return;
    archivedRef.current = false;
    setArchived(false);
    setPendingSearch(undefined);
    remount();
  }, [refreshSessions, remount]);

  const onSessionGone = useCallback((storedSessionId: string) => {
    const cur = conversationRef.current;
    if (cur.kind === 'session' && cur.storedSessionId === storedSessionId) switchTo({ kind: 'main', profile });
  }, [profile, switchTo]);

  /** A sidebar restore refreshes the active list, then reopens the conversation writable only if it is still shown. */
  const onArchivedRestored = useCallback(async (storedSessionId: string) => {
    await refreshSessions();
    const cur = conversationRef.current;
    if (cur.kind !== 'session' || cur.storedSessionId !== storedSessionId || !archivedRef.current) return;
    archivedRef.current = false;
    setArchived(false);
    setPendingSearch(undefined);
    remount();
    setSidebarOpen(false);
  }, [refreshSessions, remount]);

  useEffect(() => {
    const search = route.params.searchQuery?.trim() || undefined;
    const paramsChanged = route.params !== lastRouteParams.current;
    lastRouteParams.current = route.params;
    if (routeKey === lastRouteKey.current) {
      // Same conversation: a fresh searchQuery opens its in-thread search without remounting.
      if (search && paramsChanged) setSearchRequest((r) => ({ id: r.id + 1, query: search }));
      return;
    }
    lastRouteKey.current = routeKey;
    const next = conversationFromParams(route.params);
    const token = ++checkSeq.current;
    if (!checking && sameConversation(next, conversationRef.current)) {
      setChecking(false);
      if (search) setSearchRequest((r) => ({ id: r.id + 1, query: search }));
      return;
    }
    const apply = (isArchived: boolean) => {
      conversationRef.current = next;
      archivedRef.current = isArchived;
      setChecking(false);
      setConversation(next);
      setArchived(isArchived);
      setInitialPrompt(undefined);
      setLiteralPrompt(false);
      setDraftModel(undefined);
      setQueueCount(0);
      setActiveRunning(false);
      setPendingSearch(search);
      remount();
      setSidebarOpen(false);
      if (next.kind === 'session' && !sideRowsRef.current.some((r) => r.id === next.storedSessionId)) void refreshSessions();
    };
    if (next.kind !== 'session') return apply(false);
    // the active list can still carry pinned archived rows, so trust the row's own flag
    const known = sideRowsRef.current.find((r) => r.id === next.storedSessionId);
    if (known) return apply(known.archived === true);
    setChecking(true);
    void sessionArchived(client, next.storedSessionId, profile).catch(() => null).then((isArchived) => {
      if (token !== checkSeq.current) return;
      apply(isArchived === true);
    });
  }, [routeKey, route.params, client, profile, checking, refreshSessions, remount]);

  // Consume searchQuery from the route so a later conversation switch cannot inherit it.
  useEffect(() => {
    if (route.params.searchQuery !== undefined) navigation.setParams({ searchQuery: undefined });
  }, [navigation, route.params.searchQuery]);

  // A newly observed side chat starts read, so old sessions do not all look unread.
  useEffect(() => {
    if (!sideRows.length) return;
    void updateBotsLocal((s) => baselineSessionSeen(s, profile, sideRows, Date.now())).catch(() => {});
  }, [profile, sideRows]);

  // Side-chat read marks: when the open side chat's row/message count changes while focused, on blur and unmount.
  const currentRow = conversation.kind === 'session' ? knownSides.find((r) => r.id === conversation.storedSessionId) : undefined;
  const currentSideId = currentRow?.id, currentSideCount = currentRow?.messageCount;
  useFocusEffect(useCallback(() => {
    if (!showingHistory || checking || !currentSideId || currentSideCount == null || archived) return;
    const mark = () => {
      void updateBotsLocal((s) => markSessionSeen(s, profile, currentSideId, currentSideCount, Date.now())).catch(() => {});
    };
    mark();
    return mark;
  }, [profile, currentSideId, currentSideCount, archived, checking, showingHistory]));

  const sideBadge = useMemo(() => otherSideChatActivity(local, profile, sideRows,
    conversation.kind === 'session' ? conversation.storedSessionId : undefined)
    || (conversation.kind !== 'main' && (!!bot.row && unreadCount({ seen: local.seen }, bot.row) > 0
      || sessions.rows.some((r) => canonical.includes(r.id) && r.running))),
  [local, profile, sideRows, conversation, bot.row, sessions.rows, canonical]);
  const sideTitle = currentRow ? (currentRow.title.trim() || currentRow.preview.trim() || undefined) : undefined;

  const openMain = useCallback((searchQuery?: string) =>
    switchTo({ kind: 'main', profile }, { searchQuery }), [switchTo, profile]);
  const openSession = useCallback((storedSessionId: string, readOnly = false, searchQuery?: string) =>
    switchTo({ kind: 'session', profile, storedSessionId }, { archived: readOnly, searchQuery }), [switchTo, profile]);
  const openNewDraft = useCallback(() => switchTo({ kind: 'draft', profile, draftId: newDraftId() }), [switchTo, profile]);

  // Delete/archive success is decided by the shell against the conversation still current when the write resolves.
  const sidebarSessions = useMemo<SidebarSessions>(() => ({
    ...sessions,
    setArchived: async (id, value) => {
      const ok = await sessions.setArchived(id, value);
      if (ok && value) onSessionGone(id);
      return ok;
    },
    remove: async (id) => {
      const ok = await sessions.remove(id);
      if (ok) onSessionGone(id);
      return ok;
    },
  }), [sessions, onSessionGone]);

  return (
    <>
      <ChatBackdrop profile={profile} scene={scene}
        running={activeRunning} stage={stage} onStage={advance} />
      {checking || !stage ? (
        <View style={{ flex: 1 }}>
          <Tap accessibilityRole="button" accessibilityLabel="チームに戻る"
            onPress={() => { if (navigation.isFocused() && navigation.canGoBack()) navigation.goBack(); }}
            style={{ position: 'absolute', left: 8, top: top + 4, ...HEADER_SIDE }}>
            <AppIcon name="arrow-left" size={26} strokeWidth={2} color={theme.fg} />
          </Tap>
          <Text numberOfLines={1} style={{ position: 'absolute', top: chatHeaderLayout(top).nameTop,
            left: 22, right: 22, textAlign: 'center', fontSize: 18, ...fontStyle('800'), lineHeight: CHAT_NAME_HEIGHT, color: theme.fg }}>
            {bot.name}
          </Text>
          {stage >= 3 && <View accessible accessibilityLabel="読み込んでいます"
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }} pointerEvents="none"><Spinner size={24} /></View>}
        </View>
      ) : <BotConversation key={mountKey} scene={scene} stage={stage} navigation={navigation} conversation={conversation} archived={archived}
        initialPrompt={initialPrompt ?? (mountKey === 0 ? quick.current?.text : undefined)}
        initialPromptLiteral={initialPrompt !== undefined ? literalPrompt : quick.current?.literal} knownTitles={knownTitles}
        initialSearchQuery={pendingSearch} searchRequest={searchRequest} draftModel={draftModel}
        sidebarOpen={sidebarOpen}
        sideTitle={sideTitle} sideBadge={sideBadge} onOpenSidebar={openSidebar} onPromoted={onPromoted}
        onRestored={onRestored} onDraftModel={setDraftModel} switchTo={switchTo}
        onPendingCount={setQueueCount} onRunningChange={setActiveRunning} />}
      {(stage >= 4 || sidebarOpen) && !checking && <AgentSidebar
        visible={sidebarOpen}
        onClose={closeSidebar}
        profile={profile}
        bot={bot}
        conversation={conversation}
        archived={archived}
        canonical={canonical}
        sessions={sidebarSessions}
        sideRows={sideRows}
        local={local}
        onOpenMain={openMain}
        onOpenSession={openSession}
        onNewDraft={openNewDraft}
        onSearchInConversation={openSearch}
        onSessionGone={onSessionGone}
        onArchivedRestored={onArchivedRestored}
        onArchivedTitles={onArchivedTitles}
        queueCount={queueCount}
        activeRunning={activeRunning}
      />}
    </>
  );
}

/** Also expand during the archived-session lookup, without mounting the writable conversation early. */
const ChatBackdrop = memo(function ChatBackdrop({ profile, scene, running, stage, onStage }: {
  profile: string; scene: ChatScene; running: boolean; stage: number; onStage: (stage: number) => void;
}) {
  const { theme } = useTheme();
  const bot = useBot(profile);
  const look = useMemo(() => agentLook(bot.row ?? { name: profile, path: '' }, bot.meta), [bot.row, profile]);
  const avatars = useMemo(() => [{ id: profile, row: bot.row, meta: bot.meta }], [profile, bot.row]);
  const worldActive = useAgentWorldFocus();
  const { world, scene: worldScene, invalidate } = useAgentWorld();
  const { faceY } = chatHeaderLayout(useSafeAreaInsets().top);
  const runningRef = useRef(running);
  runningRef.current = running;
  const lookRef = useRef(look);
  lookRef.current = look;
  const outlineKey = look.outline ? look.outline.join(',') : '';
  // The selected Agent expands from the shared Team world into the conversation header; leaving collapses it and
  // restores the other bodies. The face anchor sits where the mock draws its eyes (safe top + 38).
  useLayoutEffect(() => {
    if (!worldActive) return;
    const current = lookRef.current;
    let mate = world.mates.find((m) => m.id === profile);
    const mateState = runningRef.current ? 'work' as const : 'idle' as const;
    const descriptor = {
      name: bot.name, role: bot.tag, color: current.color, darkColor: current.darkColor, face: current.face,
      outline: current.outline, state: mateState,
    };
    if (!mate) mate = world.addMate({ id: profile, ...descriptor, away: false, awake: true, x: world.W / 2, y: world.H * 0.45 });
    else {
      mate.updateFrom({ ...descriptor, away: false });
      mate.away = false;
      mate.awake = true;
    }
    scene.enter(world, profile);
    worldScene.setFaceAnchor({ y: faceY, h: 42, gap: 31 });
    worldScene.expand(profile, 1);
    invalidate();
    return () => {
      scene.leave(world);
      worldScene.setFaceAnchor(null);
      worldScene.expand(null);
      invalidate();
    };
  }, [worldActive, scene, world, worldScene, invalidate, profile, bot.name, bot.tag, look.face, look.color, look.darkColor, outlineKey, faceY]);

  const captureFrame = useCallback(() => {
    return scene.captureStage(world, stage, onStage);
  }, [world, scene, stage, onStage]);

  return <WorldSceneLayer active={worldActive} scene={scene} ground={theme.bg} chatGround={{ id: profile, color: agentSurface(look.color, theme) }}
    captureFrame={captureFrame} avatars={avatars} />;
});

interface BotConversationProps {
  scene: ChatScene;
  stage: number;
  navigation: BotsStackScreenProps<'BotChat'>['navigation'];
  conversation: AgentConversation;
  archived: boolean;
  sidebarOpen: boolean;
  initialPrompt?: string;
  initialPromptLiteral?: boolean;
  knownTitles: readonly string[];
  initialSearchQuery?: string;
  searchRequest: { id: number; query?: string };
  draftModel?: ConversationDraftModel;
  onDraftModel?: (model: ConversationDraftModel | undefined) => void;
  sideTitle?: string;
  sideBadge: boolean;
  onOpenSidebar: () => void;
  onPromoted: (storedSessionId: string, draftId: string, promote: boolean) => void;
  onRestored: () => Promise<void>;
  switchTo: (conversation: AgentConversation, opts?: SwitchOptions) => void;
  onPendingCount?: (count: number) => void;
  onRunningChange?: (running: boolean) => void;
}

function BotConversation({ scene, stage, navigation, conversation, archived, sidebarOpen, initialPrompt, initialPromptLiteral, knownTitles, initialSearchQuery, searchRequest, draftModel, onDraftModel, sideTitle, sideBadge, onOpenSidebar, onPromoted, onRestored, switchTo, onPendingCount, onRunningChange }: BotConversationProps) {
  const { profile } = conversation;
  // The mount-time conversation decides the open path; promotion (draft → session) keeps this instance alive.
  const initial = useRef(conversation).current;
  const initialKind = initial.kind;
  const initialStored = initial.kind === 'session' ? initial.storedSessionId : undefined;
  const startedAsDraft = initialKind === 'draft';
  const isMain = initialKind === 'main';
  const promoted = useRef(false);
  const { theme } = useTheme();
  const top = useSafeAreaInsets().top;
  const layout = useMemo(() => chatHeaderLayout(top), [top]);
  const { height: winH } = useWindowDimensions();
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const dockBottom = keyboard || foot;
  const client = useHermesClient();
  const auth = useAuthState();
  const online = auth.state === 'connected';
  const bot = useBot(profile);
  const who: Who = useMemo(() => ({ row: bot.row, meta: bot.meta, name: bot.name }), [bot.row, bot.name]); // meta derives from row
  const look = useMemo(() => agentLook(bot.row ?? { name: profile, path: '' }, bot.meta), [bot.row, bot.meta, profile]);
  const pageBg = agentSurface(look.color, theme);
  const accent = agentColor(look.color, theme.dark);
  const worldActive = useAgentWorldFocus();
  const { world, invalidate } = useAgentWorld();
  const showComposer = stage >= 2;
  const showHistory = stage >= 3;
  const auxiliary = stage >= 4;
  const chatScene = useRef<ChatScene | null>(scene);
  useLayoutEffect(() => {
    chatScene.current = scene;
    return () => {
      chatScene.current = null;
      scene.cardsMoving = false;
      scene.cue = {};
      scene.setExpansion(1);
      if (scene.target === profile) world.matesById.get(profile)?.mouth.set(0);
      invalidate();
    };
  }, [scene, profile, world, invalidate]);
  const { show: toast, node: toastNode } = useToast();
  // Under the test guard only the test Bot is opened for real; others are a read of their stored transcript.
  const canWrite = !TEST_PROFILE_ONLY || profile === TEST_PROFILE;
  // Archived side chats are read-only as well: no resume, no composer, restore only.
  const writable = canWrite && !archived;

  const [phase, setPhase] = useState<'loading' | 'error' | 'ready'>('loading');
  const [history, setHistory] = useState<{
    rows: TranscriptMessage[]; cursor: string | null; sessionId: string | null; latest?: number;
  }>({ rows: [], cursor: null, sessionId: null });
  const { rows, cursor } = history;
  const [liveStoredId, setLiveStoredId] = useState<string | null>(null);
  const [older, setOlder] = useState(false);
  const [tail, setTail] = useState<Tail[]>([]);
  const [cards, setCards] = useState<Prompt[]>([]);
  const reducedMotion = useReducedMotion(useInitialMotion());
  const [cardMotions, setCardMotions] = useState<CardMotionItem[]>([]);
  useLayoutEffect(() => {
    const scene = chatScene.current!;
    scene.cardsMoving = cardMotions.length > 0;
    invalidate();
  }, [cardMotions.length, invalidate]);
  const motionSeq = useRef(0);
  const mouthOwner = useRef<number | null>(null);
  const answering = useRef(new WeakSet<Prompt>());
  const [own, setOwnState] = useState<Own | null>(null);
  // S-7: the context window's fill, a turn the server reports running (any surface's), a compaction in flight,
  // and the lines a compaction leaves in the list (local, like the normal chat's command rows)
  const [usage, setUsage] = useState<ContextUsage | null>(null);
  const [contextEpoch, setContextEpoch] = useState(0);
  const [{ busy, generation }, setBusyState] = useState<{ busy: boolean; generation: number | null }>({ busy: false, generation: null });
  const [pending, setPending] = useState<CanonicalPendingAdmission[]>([]);
  // The owner's queue hold after a person's Stop (`session.interrupt hold_queue`); released with `prompt.resume_queue`.
  const [queueHeld, setQueueHeld] = useState(false);
  const [resumingQueue, setResumingQueue] = useState(false);
  const queueHoldRev = useRef(0);
  const [sending, setSending] = useState(false);
  const sendLock = useRef(false);
  const [compacting, setCompacting] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [reasoning, setReasoning] = useState<ReasoningLevel | null>(null);
  const [notes, setNotes] = useState<{ key: string; text: string }[]>([]);
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  // C: long-press branch / edit-resend, /model's scope choice, and the in-flight branch lock
  const [selection, setSelection] = useState<Selection | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [branching, setBranching] = useState(false);
  const branchLock = useRef(false);
  const selectSeq = useRef(0);
  const answerBranchSeq = useRef(0);
  const [selectedTool, setSelectedTool] = useState<ToolPart | null>(null);
  const [modelChoiceOpen, setModelChoiceOpen] = useState(false);
  const { copy } = useCopy();
  const { text, setText, entry } = useDraft(conversationDraftKey(conversation));
  const [dockH, setDockH] = useState(72);
  const room = dockH + 8 + dockBottom;
  const [composerFocused, setComposerFocused] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  // A search query from global search seeds only this mount; conversation switches remount the body.
  const seeded = initialSearchQuery?.trim() ?? '';
  const [search, setSearch] = useState(!!seeded), [query, setQuery] = useState(seeded), [hit, setHit] = useState(0);
  const [pastOpen, setPastOpen] = useState(false);
  const [commandHint, setCommandHint] = useState<string | null>(null);
  // Search hides the composer and drawers / sheets / the tool detail cover it: none may leave the mic live.
  const draft = useComposerDraft(toast,
    !writable || phase !== 'ready' || search || sidebarOpen || contextOpen || !!selection || modelChoiceOpen || pastOpen || !!selectedTool);
  const textRef = useRef(text), draftItems = useRef(draft.items), draftPicking = useRef(draft.preparing);
  textRef.current = text; draftItems.current = draft.items; draftPicking.current = draft.preparing;
  const draftModelRef = useRef(draftModel);
  draftModelRef.current = draftModel;

  const sid = useRef<string | undefined>(undefined);
  const [runtimeSessionId, setRuntimeSessionId] = useState<string | null>(null);
  // Agent-initiated vault prompts (unlock/save/code) belong only to the chat currently showing their session.
  const { viewer: vaultViewer, prompt: vaultPrompt, answer: answerVaultPrompt } = useVaultPromptViewer(profile, runtimeSessionId, writable);
  // A vault prompt is a secret input: never keep dictating into the composer behind it.
  useEffect(() => {
    if (vaultPrompt) draft.endDictation();
  }, [vaultPrompt?.id, draft.endDictation]);
  const heldSession = useRef<string | null>(null);
  const searchSeen = useRef(searchRequest.id);
  const [provider, setProvider] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const limits = useRateLimits({ profile, provider }, auxiliary || contextOpen);
  const storedSid = useRef<string | null>(null);
  const sub = useRef<{ sid: string; id: string } | undefined>(undefined);
  const ownRef = useRef<Own | null>(null);
  const busyRef = useRef(false), compactingRef = useRef(false);
  const wasRunning = useRef(false);
  // the session's CAS fences a compaction presents (snapshot, then session.info and the turns' frames)
  const fence = useRef<{ revision: number | null; generation: number | null }>({ revision: null, generation: null });
  // S-6: each submission id's exact payload (a retry replays it) and the admission it got
  const ledger = useRef<Ledger>(new Map());
  // the newest frame sequence seen per session (and its replay epoch: a restarted gateway counts from zero again).
  // A resume snapshot older than it does not undo what those frames told.
  const marks = useRef(new Map<string, ResumeMark>());
  // Canonical snapshot watermark (replay_epoch + last_sequence) of the current live session, used to reject
  // history/resume replay when deciding whether a tool frame should auto-open the live panel.
  const sessionWatermark = useRef<{ sid: string; epoch: string | null; seq: number } | null>(null);
  const liveRef = useRef<ChatLivePanelController | null>(null);
  const earlyTool = useRef<{ session: string; input: ChatLivePanelAutoInput & { now: number } } | null>(null);
  const canContinueRef = useRef(false);
  const tailRef = useRef(tail), rowsRef = useRef(rows), cardsRef = useRef(cards), phaseRef = useRef(phase);
  tailRef.current = tail; rowsRef.current = rows; cardsRef.current = cards; phaseRef.current = phase;
  const baseRef = useRef<ChatItem[]>([]);
  const gens = useRef(new Map<string, number>()); // admission → generation seen on its frames (they can beat the submit answer)
  const ended = useRef(new Set<string>()); // admissions whose message.complete arrived
  const stuck = useRef(new Set<string>()); // admissions published `unknown`: no message.complete will come
  const openSeq = useRef(0), loadSeq = useRef(0), alive = useRef(true), snapped = useRef(false);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const approvalGazeRef = useRef(new Map<object, Point>());
  // Streaming deltas coalesce into one tail update; immediate frames flush what is pending first.
  const streamQueue = useRef<DeltaBatcher<StreamFrame> | null>(null);
  if (!streamQueue.current) {
    streamQueue.current = new DeltaBatcher<StreamFrame>((frames) => {
      if (!alive.current) return;
      setTail((t) => applyStreamFrames(t, frames));
    });
  }


  const setSceneCue = useCallback((cue: Parameters<ChatScene['setCue']>[0]) => {
    chatScene.current?.setCue(cue);
    invalidate();
  }, [invalidate]);
  const updatePointer = useCallback((x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    world.ptr.x = x; world.ptr.y = y; world.ptr.t = world.t;
    invalidate();
  }, [world, invalidate]);
  // Approval hold 0..1 drives the Mate's wide.t and the fill in real time (mock askCard step).
  const onApprovalHold = useCallback((progress: number) => setSceneCue({ approvalHold: progress }), [setSceneCue]);
  // The pending paper card's centre is the gaze target until a reply / eat overrides it.
  const onApprovalGaze = useCallback((token: object, point: Point | null) => {
    const map = approvalGazeRef.current;
    if (point) map.set(token, point); else map.delete(token);
    const last = [...map.values()].at(-1) ?? null;
    setSceneCue({ approval: last });
  }, [setSceneCue]);
  const reportStreamGaze = useCallback((point: Point | null) => setSceneCue({ reply: point }), [setSceneCue]);
  const openMouth = useCallback((id: number) => {
    if (mouthOwner.current !== id || chatScene.current?.target !== profile) return;
    const mate = world.mates.find((m) => m.id === profile);
    if (mate) { mate.mouth.t = 1; invalidate(); }
  }, [world, profile, invalidate]);
  const landCard = useCallback((id: number) => {
    if (mouthOwner.current !== id) return;
    mouthOwner.current = null;
    if (chatScene.current?.target !== profile) return;
    const mate = world.mates.find((m) => m.id === profile);
    if (mate) {
      mate.mouth.t = 0;
      if (!world.reducedMotion) {
        mate.boing(160);
        mate.smile(2.2);
      }
    }
    setSceneCue({ eat: null });
  }, [world, profile, setSceneCue]);
  const finishCard = useCallback((id: number) => {
    landCard(id);
    setCardMotions((items) => items.filter((item) => item.id !== id));
  }, [landCard]);
  useLayoutEffect(() => {
    if (worldActive && !reducedMotion) return;
    // Interruption is not a landing: retire the cue without starting a new smile as continuous frames stop.
    if (mouthOwner.current !== null) {
      mouthOwner.current = null;
      if (chatScene.current?.target === profile) {
        world.mates.find((m) => m.id === profile)?.mouth.set(0);
        setSceneCue({ eat: null });
      }
    }
    setCardMotions([]);
  }, [worldActive, reducedMotion, world, profile, setSceneCue]);
  const animateAnswer = useCallback((visual: ApprovalCardVisual, denied: boolean, at: number) => {
    if (chatScene.current?.target !== profile) return;
    const mate = world.mates.find((m) => m.id === profile);
    if (!mate) return;
    const { rect } = visual;
    if (!rect || world.reducedMotion) return;
    const [x, y] = mate.mouthAt();
    const id = ++motionSeq.current;
    if (!denied) {
      mouthOwner.current = id;
      setSceneCue({ eat: { x, y: rect.y + 60 } });
    }
    const item: CardMotionItem = { id, kind: denied ? 'toss' : 'eat', visual, rect, mouth: { x, y }, at };
    setCardMotions((items) => [...items, item]);
  }, [world, profile, setSceneCue]);

  // Eyes follow the composer text while typing and widen during dictation (mock chat.tick).
  useEffect(() => {
    const scene = chatScene.current;
    if (!scene) return;
    scene.setCue({ focused: composerFocused, dictating: !!draft.dictating, caret: (edit ? edit.text : text).length });
    invalidate();
  }, [composerFocused, draft.dictating, edit, text, invalidate]);

  const setOwn = useCallback((o: Own | null) => { ownRef.current = o; setOwnState(o); }, []);
  const setBusy = useCallback((v: boolean) => {
    busyRef.current = v;
    setBusyState({ busy: v, generation: v ? fence.current.generation : null });
  }, []);
  const markMine = useCallback((key: string, problem: Mine['problem']) =>
    setTail((t) => t.map((x) => (x.t === 'mine' && x.key === key ? { ...x, problem, held: false, reserved: false } : x))), []);
  const detach = useCallback((s: { sid: string; id: string }) => {
    void detachChat(client, s.sid, s.id, profile).catch(() => {});
  }, [client, profile]);
  const pendingRead = useRef(false);
  const markRead = useCallback(() => {
    // Main keeps the canonical seen mark; side chats are marked per session by the shell.
    if (!isMain) return;
    const owner = currentAccount();
    // A completed reply needs a count newer than any already in-flight lookup.
    const joinPending = !pendingRead.current;
    pendingRead.current = false;
    void client.refreshProfiles(joinPending).catch(() => client.getSnapshot().profiles).then((all) => {
      if (owner !== currentAccount()) return;
      const row = all.find((r) => r.name === profile);
      if (!row) return;
      const count = row.canonical_session?.message_count ?? 0;
      return updateBotsLocal((s) => s.seen[profile]?.count === count ? s : markSeen(s, profile, count, Date.now()));
    }).catch(() => {});
  }, [client, isMain, profile]);
  /** Hold this conversation's runtime session for the Inbox (main also feeds BotDetail's live session). */
  const holdSession = useCallback((runtimeId: string) => {
    if (heldSession.current && heldSession.current !== runtimeId) releaseBotSession(profile, heldSession.current);
    heldSession.current = runtimeId;
    holdBotSession(profile, runtimeId);
    if (isMain) liveBotSession.set(profile, runtimeId);
  }, [isMain, profile]);

  const finish = useCallback((o: Own) => {
    setOwn(null);
    setTail((t) => t.map((x) => (x.t === 'mine' && x.key === o.submission ? { ...x, done: true } : x)));
  }, [setOwn]);
  const readPage = useCallback((id: string, owner: string | null, cursor?: string) => readChatPage(async (before) => {
    const res = await client.readRpc<StoredTranscriptResult>('session.transcript', {
      session_id: id, ...(before && { cursor: before }), limit: PAGE, order: 'latest', profile,
    });
    if (!alive.current || id !== sid.current || owner !== storedSid.current) return;
    return { rows: res.rows as TranscriptMessage[], next_cursor: res.next_cursor };
  }, cursor), [client, profile]);
  /** The newest page. An open replaces the list; a reload merges it over the loaded rows (or replaces them when
   *  they no longer meet) and drops the live turns that had ended before the read: their rows are in it now. */
  const load = useCallback(async (id: string, fresh: boolean) => {
    const owner = storedSid.current;
    const settled = new Set(tailRef.current.filter((x) => 'done' in x && x.done).map(tailKey));
    const seq = ++loadSeq.current;
    const res = await readPage(id, owner);
    // reading through hidden pages takes a while: a newer load that finished first must not be overwritten
    if (!res || seq !== loadSeq.current) return;
    const page = res.rows;
    const first = page.find((r) => r.row_id != null)?.row_id;
    setHistory((old) => {
      if (!fresh && old.sessionId === owner && first != null && old.rows.some((r) => r.row_id != null && r.row_id >= first))
        return { ...old, latest: seq, rows: [...old.rows.filter((r) => r.row_id != null && r.row_id < first), ...page],
          cursor: old.rows.some((r) => r.row_id != null && r.row_id < first) ? old.cursor : res.cursor };
      return { ...res, latest: seq, sessionId: owner };
    });
    setTail((t) => settleTail(t, page, settled, fresh));
  }, [readPage]);
  // Read only a displayed latest page, never an interrupted shell, background load or older-page fetch.
  useFocusEffect(useCallback(() => {
    if (worldActive && showHistory && phase === 'ready' && history.latest) markRead();
  }, [worldActive, showHistory, phase, history.latest, markRead]));
  // Back may cancel the 150 ms transcript reload after a streamed reply was already displayed.
  useFocusEffect(useCallback(() => () => { if (pendingRead.current) markRead(); }, [markRead]));
  // ModelPicker consumes the session-model handoff at mount; clear any leftover when this chat regains focus
  // (e.g. the picker was dismissed without taking it) so it cannot leak to another conversation.
  useFocusEffect(useCallback(() => { clearSessionModelSwitch(); }, []));

  const loadOlder = useCallback(async () => {
    const id = sid.current;
    if (!id || !cursor || older || history.sessionId !== storedSid.current) return;
    setOlder(true);
    try {
      const res = await readPage(id, history.sessionId, cursor);
      if (!res) return;
      setHistory((old) => {
        const have = new Set(old.rows.map((r) => r.row_id));
        const earlier = res.rows.filter((r) => r.row_id == null || !have.has(r.row_id));
        return { ...old, rows: [...earlier, ...old.rows], cursor: res.cursor };
      });
    } catch { /* reaching the top again retries */ } finally { setOlder(false); }
  }, [readPage, cursor, older, history.sessionId]);

  // A reservation never owns the stop button. Only a started input in this session's ledger can take it.
  const publishPending = useCallback((session: string, list: CanonicalPendingAdmission[], running: boolean) => {
    setPending(list);
    const stored = rowsRef.current;
    setTail((t) => pendingTail(t, list, stored));
    // A compiled batch has one running head; the local send may be one of its followers.
    const batch = pendingBatch(list);
    for (const p of list) {
      const key = p?.input_id;
      if (typeof key !== 'string' || p.automation) continue;
      const entry = ledger.current.get(key);
      if (entry?.session !== session) continue;
      const admission = p.admission_id;
      if (admission) entry.admission = admission;
      const cur = ownRef.current;
      const headAdmission = admission ? batch.headByAdmission.get(admission) : undefined;
      if (admission && p.status === 'unknown') {
        stuck.current.add(admission);
        if (headAdmission) stuck.current.add(headAdmission);
        if (cur?.submission === key) {
          setOwn(null);
          setTail((t) => t.map((x) => x.t === 'live' && (x.id === admission || x.id === headAdmission)
            ? { ...x, done: true } : x));
        }
        markMine(key, 'uncertain');
      } else if (p.status === 'queued' || p.steering) {
        if (cur?.submission === key) setOwn(null);
      } else if (running && p.status === 'started' && admission) {
        const tracked = headAdmission ?? admission;
        if (ended.current.has(admission) || ended.current.has(tracked) || stuck.current.has(admission) || stuck.current.has(tracked)) continue;
        const curHead = cur?.admission ? (batch.headByAdmission.get(cur.admission) ?? cur.admission) : undefined;
        // Another local member of this batch already owns the completion/stop state.
        if (cur && cur.submission !== key && curHead && curHead === tracked) continue;
        setOwn({ ...(cur?.submission === key && cur), submission: key, text: entry.payload.text, admission: tracked,
          gen: p.execution_generation ?? gens.current.get(tracked) });
      }
    }
  }, [markMine, setOwn]);

  const open = useCallback(async () => {
    if (!alive.current) return;
    const g = ++openSeq.current;
    sessionWatermark.current = null;
    earlyTool.current = null;
    // A draft makes no server call until its first send; once promoted it opens like a side chat.
    if (initialKind === 'draft' && !promoted.current && !storedSid.current) {
      if (g === openSeq.current) setPhase('ready');
      return;
    }
    const targetStored = initialKind === 'session' ? storedSid.current ?? initialStored
      : initialKind === 'draft' ? storedSid.current ?? undefined : undefined;
    // what this open's snapshot may judge: a send started while it reads keeps its own bubble and turn
    const seen = new Set(tailRef.current.map(tailKey)), o = ownRef.current;
    // The resume/open_requests delivery names the runtime session id before this call's snapshot arrives;
    // resolve() also hands over the snapshot's open_requests so replayed vault prompts need both confirmed.
    const attach = writable ? vaultPromptStore.beginAttach(vaultViewer) : undefined;
    try {
      let id: string | undefined, storedId: string | undefined;
      if (writable) {
        let snap: CanonicalSnapshot;
        if (initialKind === 'main') {
          const profiles = client.getSnapshot().profiles;
          const cached = profiles.find(row => row.name === profile);
          snap = await openCanonicalChat({ listProfiles: () => client.refreshProfiles(),
            write: <T,>(m: string, p: Record<string, unknown>) => {
              if (!alive.current || g !== openSeq.current) throw Error('Cancelled');
              return client.writeRpc<T>(m, p);
            } }, profile, cached && canonicalIds(cached).length ? profiles : undefined);
          // openCanonicalChat talks to the socket directly: count its subscription in the shared lease registry.
          retainChatLease(client, snap.subscription_id);
        } else {
          snap = (await resumeChat(client, targetStored ?? '', profile)) as unknown as CanonicalSnapshot;
        }
        const next = { sid: snap.session_id, id: snap.subscription_id };
        if (!alive.current || g !== openSeq.current) return detach(next);
        // A re-open (replay gap, reconnect) acquires a fresh lease; release the previous one (even if Hermes reused
        // the same subscription id on this socket, each acquisition holds its own count).
        if (sub.current) detach(sub.current);
        sub.current = next;
        holdSession(next.sid);
        attach?.resolve(next.sid || targetStored, snap.open_requests);
        if (g !== openSeq.current) return;
        // S-6: prompts of ours whose answer was lost, and our own turn when it had no answer yet or ended while we
        // were away, are matched by pending[].input_id, else asked about by admission (prompt.receipt). Never resent.
        const ask = tailRef.current.filter((x): x is Mine => x.t === 'mine' && seen.has(tailKey(x))
          && (x.problem === 'uncertain' || (x.key === o?.submission && (!snap.running || !o.admission || !pendingFor(snap.pending, x.key)))));
        const checked = new Map<string, Confirmation>(await Promise.all(ask.map(async (x) => [x.key, await confirmSubmission(client,
          snap.session_id, x.key, ledger.current.get(x.key)?.admission ?? (x.key === o?.submission ? o.admission : undefined),
          snap.pending, profile)] as const)));
        if (g !== openSeq.current) return;
        for (const [key, c] of checked) {
          const entry = ledger.current.get(key);
          if (entry && c.admission && entry.session === snap.session_id) entry.admission = c.admission;
        }
        // The gateway streams the session before it answers the resume: frames newer than the snapshot
        // (last_sequence) already told what ran or ended since, so its running / pending do not undo them.
        const { idle, list, started, revision, generation, queueHeld: heldQueue } = resumeState(snap, marks.current.get(snap.session_id));
        const over = (admission?: string) => !!admission && (ended.current.has(admission) || stuck.current.has(admission));
        const runtimeId = snap.session_id || targetStored;
        if (!runtimeId) throw Error('セッション情報が不正です');
        const nextStoredId = snap.stored_session_id || targetStored;
        const sameSession = sid.current === runtimeId && storedSid.current === nextStoredId;
        id = runtimeId;
        storedId = nextStoredId;
        sessionWatermark.current = {
          sid: runtimeId,
          epoch: typeof snap.replay_epoch === 'string' ? snap.replay_epoch : null,
          seq: typeof snap.last_sequence === 'number' && Number.isFinite(snap.last_sequence) ? snap.last_sequence : 0,
        };
        if (initialKind !== 'main') setSessionTitle(snapshotTitle(snap) ?? null);
        snapped.current = true;
        setCards(normalizeCanonicalPrompts(snap.prompts));
        setQueueHeld(heldQueue);
        if (!heldQueue) setResumingQueue(false);
        fence.current = { revision: revision ?? null, generation: generation ?? null };
        setBusy(!idle);
        setProvider(snap.info?.provider ?? null);
        setModel(typeof snap.info?.model === 'string' ? snap.info.model : null);
        // a resume without usage keeps this session's last reading; another session's never carries over
        const carried = carriedUsage(snap.info?.usage);
        if (carried !== undefined) setUsage(carried); else if (sid.current !== snap.session_id) setUsage(null);
        // A reconnect snapshot must settle pending text too, not resurrect it 40ms later.
        streamQueue.current?.flush();
        // A reconnect snapshot keeps this session's unsaved reply and warnings; another session's never carries over.
        setTail((t) => resumeTail(sameSession ? t : switchSessionTail(t), seen, idle, started, list, checked));
        const pendingHeads = pendingBatch(snap.pending ?? []);
        const cur = ownRef.current;
        if (cur && cur.submission !== o?.submission) { /* sent during this open: its own answer settles it */ }
        else if (idle) setOwn(null);
        else if (cur) {
          const c = checked.get(cur.submission), rawAdmission = cur.admission ?? c?.admission;
          const admission = rawAdmission ? (pendingHeads.headByAdmission.get(rawAdmission) ?? rawAdmission) : rawAdmission;
          const gen = cur.gen ?? c?.generation
            ?? list?.find((a) => a.admission_id === rawAdmission || a.admission_id === admission)?.execution_generation
            ?? snap.pending?.find((a) => a.admission_id === rawAdmission)?.execution_generation;
          if (c?.outcome === 'failed') setOwn(null);
          else if (over(admission) || c?.result?.status === 'terminal' || (started && admission && started !== admission))
            finish({ ...cur, admission });
          else if (admission !== cur.admission || gen !== cur.gen) setOwn({ ...cur, admission, gen: typeof gen === 'number' ? gen : undefined });
        } else {
          // a prompt of ours confirmed pending is our turn again (stop, and its message.complete settles it)
          const mine = [...checked].find(([, c]) => c.result?.status === 'started' && !c.result.steering && !over(c.admission));
          const x = mine && tailRef.current.find((v) => v.t === 'mine' && v.key === mine[0]);
          if (mine && x?.t === 'mine') {
            const raw = mine[1].admission, admission = raw ? (pendingHeads.headByAdmission.get(raw) ?? raw) : raw;
            const gen = mine[1].generation ?? snap.pending?.find((a) => a.admission_id === raw)?.execution_generation;
            setOwn({ submission: x.key, text: x.text, admission, gen: gen ?? undefined });
          }
        }
        publishPending(id, list, !idle);
      } else if (initialKind === 'session' && initialStored) {
        // Archived or test-guard read-only: no resume, read the stored transcript directly.
        if (g !== openSeq.current) return;
        id = targetStored ?? initialStored;
        const meta = await sessionMeta(client, id, profile).catch(() => null);
        if (g !== openSeq.current) return;
        if (meta?.title) setSessionTitle(meta.title);
      } else {
        const row = (await client.refreshProfiles()).find((r) => r.name === profile);
        if (g !== openSeq.current) return;
        id = row ? canonicalIds(row)[0] : undefined;
      }
      const owner = storedId || id || null;
      if (sid.current !== id || storedSid.current !== owner) {
        // Keep the old transcript visible but inert until a page for the new session arrives.
        streamQueue.current?.clear();
        sid.current = id;
        setRuntimeSessionId(writable ? id ?? null : null);
        storedSid.current = owner;
        setHistory((old) => ({ rows: id ? old.rows : [], cursor: null, sessionId: null }));
        setLiveStoredId(owner);
        setTail((t) => switchSessionTail(t));
      }
      if (id) await load(id, true);
      if (g === openSeq.current) setPhase('ready');
    } catch {
      if (g !== openSeq.current || !alive.current) return;
      if (phaseRef.current === 'ready') toast('会話を開けませんでした'); else setPhase('error');
    } finally {
      attach?.cancel();
    }
  }, [initialKind, initialStored, writable, client, profile, detach, holdSession, load, setOwn, setBusy, finish, toast, publishPending, vaultViewer]);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    alive.current = true;
    void open();
    return () => {
      alive.current = false;
      openSeq.current++;
      clearTimeout(reloadTimer.current);
      if (sub.current) detach(sub.current);
      const heldId = heldSession.current;
      if (heldId) {
        releaseBotSession(profile, heldId);
        if (isMain && liveBotSession.get(profile) === heldId) liveBotSession.delete(profile);
      }
      heldSession.current = null;
      sub.current = undefined;
      sessionWatermark.current = null;
    };
  }, [open, detach, profile, isMain]);

  // Back from a dropped connection: the subscription went with the socket, so resume and reload.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) void open();
    wasOnline.current = online;
  }, [online, open]);

  const attentionKey = conversation.kind === 'main' ? MAIN_ATTENTION_KEY
    : conversation.kind === 'session' ? conversation.storedSessionId
    : storedSid.current ?? conversation.draftId;
  useEffect(() => {
    if (!snapped.current) return;
    const c = cards[0];
    reportAttention(profile, cards.length > 0, c ? c.question || c.description || c.command || '' : '', c?.kind === 'clarify', attentionKey);
  }, [cards, profile, attentionKey]);
  // A promotion moves the report from the draft key to the session key; clear the old key (the cards effect above
  // reports under the new one).
  const reportedKey = useRef(attentionKey);
  useEffect(() => {
    if (reportedKey.current === attentionKey) return;
    reportAttention(profile, false, '', false, reportedKey.current);
    reportedKey.current = attentionKey;
  }, [profile, attentionKey]);
  // Leaving never clears an unanswered prompt (the Bots list / Inbox still carry it), as the old Chat did; only a
  // conversation with no pending cards clears its report.
  useEffect(() => () => {
    if (snapped.current && !cardsRef.current.length) reportAttention(profile, false, '', false, attentionKey);
  }, [profile, attentionKey]);

  // A same-session resubscribe must not drop the last delta.
  useEffect(() => () => streamQueue.current?.clear(), []);

  useEffect(() => client.onEvent((e) => {
    if (e.profile && e.profile !== profile) return;
    const p = (e.payload ?? {}) as Loose, id = e.admission_id, o = ownRef.current, type: string = e.type;
    if (queueCompletion(e)) return;
    // The newest seq observed before this frame (for the live-panel auto-open freshness check).
    const beforeMark = e.session_id ? marks.current.get(e.session_id) : undefined;
    // Mark before the session check: the first open's frames may beat the answer naming its session.
    let mark: ResumeMark | undefined;
    if (e.session_id) {
      mark = markFrame(beforeMark, e);
      if (mark) marks.current.set(e.session_id, mark);
    }
    if (!sid.current || e.session_id !== sid.current) return;
    const streaming = isStreamDelta(type);
    if (!streaming) streamQueue.current?.flush();
    // Chat live panel auto-open: prefer tool.generating (names the upcoming tool) and tool.start, but only for
    // a fresh live frame of this session; replayed/resumed frames are rejected by the pure policy.
    if ((type === 'tool.start' || type === 'tool.generating') && liveRef.current) {
      const snapWatermark = sessionWatermark.current?.sid === sid.current ? sessionWatermark.current : null;
      const watermark = liveWatermark(snapWatermark ? { epoch: snapWatermark.epoch, seq: snapWatermark.seq } : null, beforeMark);
      const input = {
        currentSession: true, eventType: type, toolName: typeof p.name === 'string' ? p.name : null,
        admissionId: id ?? null, endedAdmission: !!id && (ended.current.has(id) || stuck.current.has(id)),
        replayed: e.replayed === true, seq: typeof e.seq === 'number' ? e.seq : null,
        replayEpoch: typeof e.replay_epoch === 'string' ? e.replay_epoch : null, watermark, now: Date.now(),
      };
      const panel = liveRef.current;
      if (!panel.botAvailable && panel.engaged && !panel.covered && watermark && !input.replayed && isLiveToolName(input.toolName)) {
        earlyTool.current = { session: sid.current, input };
      } else panel.maybeAutoOpen(input);
    }
    if (id && typeof e.execution_generation === 'number') {
      gens.current.set(id, e.execution_generation);
      if (fence.current.generation !== e.execution_generation) {
        fence.current.generation = e.execution_generation;
        if (busyRef.current) setBusy(true);
      }
      if (o?.admission === id && o.gen !== e.execution_generation) setOwn({ ...o, gen: e.execution_generation });
    }
    // a turn's late (replayed) complete must not put back what a newer reading replaced
    const u = e.type === 'message.complete' && id && ended.current.has(id) ? undefined : eventUsage(e.type, p);
    if (u !== undefined) setUsage(u);
    if (type === 'session.usage' && u === null) setContextEpoch(epoch => epoch + 1);
    if (type === 'session.info' && p.provider !== undefined) setProvider(p.provider);
    if (type === 'session.info' && p.model !== undefined) setModel(typeof p.model === 'string' ? p.model : null);
    // a mutation elsewhere (session.updated) or a turn's pending publish (session.info) moves the CAS fences
    if (type === 'session.info' || type === 'session.updated') {
      if (typeof p.revision === 'number') fence.current.revision = p.revision;
      if (typeof p.execution_generation === 'number') fence.current.generation = p.execution_generation;
      // an unsequenced (stale) info cannot start a turn again
      if (typeof p.running === 'boolean' && !(p.running && e.seq === undefined)) setBusy(p.running);
      else if (busyRef.current && typeof p.execution_generation === 'number') setBusy(true);
      if (Array.isArray(p.pending)) publishPending(sid.current, p.pending, e.seq !== undefined && p.running !== false);
      // A stale/replayed info behind a newer sequence or the resume snapshot must not paint an older queue hold.
      if (typeof p.queue_held === 'boolean' && advancesQueueHold(e, beforeMark, mark,
        sessionWatermark.current?.sid === sid.current ? sessionWatermark.current : null)) {
        queueHoldRev.current += 1;
        setQueueHeld(p.queue_held);
        if (!p.queue_held) setResumingQueue(false);
      }
    }
    if (streaming) {
      if (id && ended.current.has(id)) return;
      if (id) streamQueue.current?.push({ id, type, payload: p, ts: Date.now() / 1000 });
      return;
    }
    switch (e.type) {
      case 'message.start': case 'message.interim':
      case 'tool.generating': case 'tool.start': case 'tool.progress': case 'tool.complete': case 'status.update':
      case 'subagent.spawn_requested': case 'subagent.start': case 'subagent.thinking':
      case 'subagent.tool': case 'subagent.progress': case 'subagent.complete': {
        if (id && ended.current.has(id)) break;
        if (id && e.type === 'message.start') {
          setPending((list) => claimPending(list, id, e.execution_generation));
          setBusy(true);
        }
        const ts = Date.now() / 1000;
        const after = e.type === 'message.start' ? rowsRef.current.reduce((m, r) => Math.max(m, r.row_id ?? -1), -1) : -1;
        setTail((t) => frameTail(t, id, type, p, ts, after,
          typeof e.execution_generation === 'number' ? e.execution_generation : undefined));
        break;
      }
      case 'message.complete':
        if (!e.replayed) vaultPromptStore.clearViewer(vaultViewer);
        if (isMain && worldActive && showHistory && phaseRef.current === 'ready' && navigation.isFocused() && !e.replayed) {
          pendingRead.current = true;
        }
        setBusy(false);
        if (id) { ended.current.add(id); setTail((t) => completeTail(t, id, p)); }
        if (o && (!id || o.admission === id || (typeof e.execution_generation === 'number' && o.gen === e.execution_generation))) {
          finish(o);
          if (p.status === 'error') toast('応答を作れませんでした');
        }
        clearTimeout(reloadTimer.current);
        reloadTimer.current = setTimeout(() => { if (sid.current) load(sid.current, false).catch(() => {}); }, 150);
        break;
      case 'approval.request': case 'clarify.request': {
        const generation = typeof p.execution_generation === 'number' ? p.execution_generation
          : typeof e.execution_generation === 'number' ? e.execution_generation : 0;
        // Keep every field of the snapshot/live prompt on the same normalized card (#282).
        const card = normalizeCanonicalPrompt(p, {
          kind: e.type === 'approval.request' ? 'approval' : 'clarify', generation, legacyApprovalChoices: true,
        });
        if (card) setCards((cs) => [...cs.filter((c) => c.prompt_id !== card.prompt_id), card]);
        break;
      }
      case 'approval.settled': case 'clarify.settled':
        setCards((cs) => cs.filter((c) => c.prompt_id !== p.prompt_id));
        break;
      case 'session.replay_gap':
        void openRef.current();
        break;
    }
  }), [client, profile, finish, load, setOwn, setBusy, publishPending, toast, isMain, worldActive, showHistory, navigation, vaultViewer]);

  /** `retry`: an unsent bubble sent again. `same` (uncertain): its submission id replayed with exactly what it was
   *  sent with into the session it went to (S-6: the server dedupes it to the admission it may already have; nothing
   *  is staged or uploaded again). Otherwise (failed) the bubble goes as a new submission. */
  const send = useCallback(async (value: string, fromInput: boolean, attachments: Attachment[] = [], retry?: { key: string; same: boolean }, wire?: string) => {
    const id0 = sid.current, current = (): Own | null => ownRef.current; // read afresh after each await
    const owner = currentAccount();
    const again = retry?.same ? retry.key : undefined;
    const reserve = !!current() || busyRef.current || tailRef.current.some((x) => x.t === 'live' && !x.done);
    // A draft creates its session on the first send; every other conversation needs its runtime id already.
    const canCreate = !id0 && startedAsDraft;
    if (!writable || !(value || attachments.length) || (!id0 && !canCreate) || sendLock.current || (current() && !fromInput) || compactingRef.current
      || (again && !(id0 && ledger.current.has(again) && replayable(ledger.current, again, id0)))) return;
    const submission = again ?? `hermate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const o: Own = { submission, text: value };
    sendLock.current = true;
    setSending(true);
    if (!reserve) setOwn(o);
    if (again) setTail((t) => t.map((x) => (x.t === 'mine' && x.key === again ? { ...x, problem: undefined, held: true, reserved: reserve } : x)));
    else {
      // a refused bubble sent again is a new prompt: it moves to the end, after what was sent meanwhile
      const after = rowsRef.current.reduce((m, r) => Math.max(m, r.row_id ?? -1), -1);
      setTail((t) => [...(retry ? t.filter((x) => !(x.t === 'mine' && x.key === retry.key)) : t),
        { t: 'mine', key: submission, text: value, wire, done: false, after, held: true, reserved: reserve, ...(attachments.length && { attachments }) }]);
    }
    if (fromInput) { setText(''); draft.clear(); }
    let createdSub: { sid: string; id: string } | undefined;
    let createdDraft: { stored: string; draftId: string } | undefined;
    let adopted = false;
    try {
      let id = id0;
      if (!id) {
        // New side-chat draft: session.create on the first send (source gui, no cwd / title / hidden).
        const model = draftModelRef.current;
        const snap = await createChat(client, { profile, ...(model ? { model: model.model, provider: model.provider } : {}) });
        const runtime = snap.session_id;
        const stored = snap.stored_session_id || snap.session_id;
        const draftId = initial.kind === 'draft' ? initial.draftId : '';
        createdDraft = { stored, draftId };
        createdSub = snap.subscription_id ? { sid: runtime, id: snap.subscription_id } : undefined;
        // Hold an extra lease for the in-flight submission: switching away releases the screen's own lease without
        // detaching the session before prompt.submit lands, then this one is released below.
        if (createdSub) retainChatLease(client, createdSub.id);
        id = runtime;
        if (alive.current) {
          if (sub.current) detach(sub.current);
          sub.current = createdSub;
          adopted = !!createdSub;
          holdSession(runtime);
          promoted.current = true;
          snapped.current = true;
          sid.current = runtime;
          vaultPromptStore.updateViewer(vaultViewer, { sessionId: runtime });
          setRuntimeSessionId(runtime);
          storedSid.current = stored;
          setLiveStoredId(stored);
          // A new draft session has no earlier transcript to replay: its create snapshot (when present) is the baseline.
          sessionWatermark.current = {
            sid: runtime,
            epoch: typeof snap.replay_epoch === 'string' ? snap.replay_epoch : null,
            seq: typeof snap.last_sequence === 'number' && Number.isFinite(snap.last_sequence) ? snap.last_sequence : 0,
          };
          fence.current = { revision: snap.revision ?? null, generation: snap.execution_generation ?? null };
          const info = snap.info as { provider?: string | null; model?: string | null } | undefined;
          setProvider(info?.provider ?? model?.provider ?? null);
          setModel(typeof info?.model === 'string' ? info.model : model?.model ?? null);
          setSessionTitle(snapshotTitle(snap) ?? null);
          onPromoted(stored, draftId, true);
        }
      }
      // D-ChatRich: staged on the session first (image.attach_bytes / file-upload + file.attach)
      const payload = await payloadFor(ledger.current, submission, async () => {
        const staged = await stageAttachments(client, profile, id, attachments, deviceIO);
        return { text: promptText(wire ?? value, staged), attachments: staged.attachments };
      });
      const r = await submitPayload(client, id, submission, payload, ledger.current, profile);
      if (r.outcome === 'sent' && owner === currentAccount()) noteFirstRealSend({ profile });
      // The screen moved on while the answer awaited: the submission above is complete, only UI updates/promotion
      // are skipped (the created session stays in the list with its message).
      if (!alive.current) return;
      // A pending update may have already confirmed this submission (or even started a queued turn).
      if (r.outcome === 'uncertain' && !r.admission && current()?.submission === submission && current()?.admission) return;
      // uncertain: the answer was lost and it may have been admitted, so it is never sent again by itself.
      // A replay the server answers as refused leaves the bubble failed (retried as a new prompt).
      if (r.outcome === 'uncertain' || (r.outcome === 'failed' && again)) {
        if (current()?.submission === submission) setOwn(null);
        const problem = r.outcome;
        setTail((t) => t.map((x) => x.t === 'mine' && x.key === submission && x.held
          ? { ...x, problem, held: false, reserved: false } : x));
        return;
      }
      if (r.outcome === 'failed') throw Error('送信できませんでした');
      // admitted: from now on its stored row may settle it
      const queued = r.result.status === 'queued';
      setTail((t) => t.map((x) => (x.t === 'mine' && x.key === submission && x.held ? { ...x, held: false, reserved: queued } : x)));
      if (queued) {
        if (current()?.submission === submission && !current()?.admission) setOwn(null);
        return;
      }
      if (sid.current !== id || (current()?.submission !== submission && (!reserve || current()))) return;
      const admission = r.admission;
      const next: Own = { ...o, admission, gen: r.generation ?? (admission ? gens.current.get(admission) : undefined) };
      // a replay of a turn that already ended answers terminal: its rows are stored, no frame will come
      if (!admission || ended.current.has(admission) || r.result.status === 'terminal') {
        finish(next);
        if (r.result.status === 'terminal') {
          clearTimeout(reloadTimer.current);
          reloadTimer.current = setTimeout(() => { if (sid.current) load(sid.current, false).catch(() => {}); }, 150);
        }
      } else setOwn(next);
    } catch (e) {
      if (alive.current && isQuotaError(e)) limits.refreshOnQuota();
      if (!alive.current) {
        ledger.current.delete(submission);
        // The old conversation's draft store is still keyed by its own conversation; late-safe useDraft restores it.
        if (fromInput && !textRef.current.trim() && !draftItems.current.length && !draftPicking.current) { setText(value); draft.restore(attachments); }
        return;
      }
      if (current()?.submission === submission) setOwn(null);
      const reason = jsonRpcErrorReason(e);
      const problem = reserve && typeof reason === 'string' ? refusal(reason) : null;
      toast(problem?.message ?? sendError(e));
      if (problem?.stale) void openRef.current();
      // Keep retries and command prompts (the input cannot restore a skill body) on their bubbles.
      if (retry || wire != null) return markMine(submission, again ? 'uncertain' : 'failed');
      ledger.current.delete(submission);
      setTail((t) => t.filter((x) => !(x.t === 'mine' && x.key === submission)));
      // the failed words and attachments go back together, and only into an untouched box
      if (fromInput && !textRef.current.trim() && !draftItems.current.length && !draftPicking.current) { setText(value); draft.restore(attachments); }
    } finally {
      if (createdSub) {
        // Release this submission's extra lease; a screen that no longer exists never adopted the original one.
        void detachChat(client, createdSub.sid, createdSub.id, profile).catch(() => {});
        if (!adopted) void detachChat(client, createdSub.sid, createdSub.id, profile).catch(() => {});
      }
      if (createdDraft && !alive.current) onPromoted(createdDraft.stored, createdDraft.draftId, false);
      sendLock.current = false;
      if (alive.current) setSending(false);
    }
  }, [writable, startedAsDraft, client, profile, holdSession, onPromoted, finish, load, setOwn, markMine, toast, draft.clear, draft.restore, limits.refreshOnQuota, vaultViewer]);

  /** S-6's 再送信: an uncertain prompt replays its own submission; a refused one goes as a new prompt (its local
   *  attachments staged again). */
  const retryMine = useCallback((key: string) => {
    const x = tailRef.current.find((v): v is Mine => v.t === 'mine' && v.key === key);
    if (!x?.problem || ownRef.current || compactingRef.current || !sid.current) return;
    if (x.problem === 'uncertain') void send(x.text, false, x.attachments ?? [], { key, same: true });
    else {
      ledger.current.delete(key);
      void send(x.text, false, resendable(x.attachments), { key, same: false }, x.wire);
    }
  }, [send]);
  const dropMine = useCallback((key: string) => {
    ledger.current.delete(key);
    setTail((t) => t.filter((v) => !(v.t === 'mine' && v.key === key)));
  }, []);

  const stop = useCallback(async () => {
    const o = ownRef.current, id = sid.current;
    if (!writable || !o || o.gen == null || o.stopping || !id) return;
    setOwn({ ...o, stopping: true });
    try {
      await client.writeRpc('session.interrupt', { session_id: id, profile, execution_generation: o.gen });
      if (ownRef.current?.submission === o.submission) vaultPromptStore.clearViewer(vaultViewer);
    } catch (e) {
      const cur = ownRef.current;
      if (cur?.submission === o.submission) setOwn({ ...cur, stopping: false });
      toast(e instanceof Error && e.message === 'Test authority required' ? guardMessage(e) : '停止できませんでした');
    }
  }, [client, profile, setOwn, toast, writable, vaultViewer]);

  /** Release the owner's queue hold after a Stop (`session.interrupt hold_queue`), through prompt.resume_queue. */
  const resumeHeldQueue = useCallback(async () => {
    const id = sid.current;
    if (!writable || !online || phase !== 'ready' || !id || resumingQueue || !queueHeld) return;
    const rev = queueHoldRev.current;
    setResumingQueue(true);
    try {
      await resumeQueue(client, id, profile);
      if (!alive.current || sid.current !== id) return;
      // The owner's pending fanout normally clears the hold; clear only when no newer hold report arrived.
      if (queueHoldRev.current === rev) setQueueHeld(false);
    } catch (e) {
      if (!alive.current || sid.current !== id) return;
      toast(e instanceof Error && e.message === 'Test authority required' ? guardMessage(e) : '予約を再開できませんでした');
    } finally {
      if (alive.current && sid.current === id) setResumingQueue(false);
    }
  }, [writable, online, phase, resumingQueue, queueHeld, client, profile, toast]);

  const authorize = useStepUp(profile, client);
  const respond = useCallback(async (card: Prompt, value: string, visual?: ApprovalCardVisual, include?: readonly number[]): Promise<boolean> => {
    const id = sid.current;
    if (!id || !writable) return false;
    const approval = card.kind === 'approval';
    if (approval && !approvalChoiceAllowed(card.choices, value)) return false;
    // A batched card's allow must carry its checked jobs; never send an empty/absent include as an allow.
    let responseParams: Record<string, unknown>;
    if (approval) {
      const plan = approvalRespondParams({
        sessionId: id, profile, promptId: card.prompt_id, generation: card.execution_generation,
        choice: value, jobs: card.jobs, jobsInvalid: card.jobs_invalid, selection: include,
      });
      if (!plan.ok) {
        toast(plan.reason === 'selection_required' ? '許可するジョブを 1 つ以上選択してください' : '選択したジョブを確認できませんでした');
        return false;
      }
      responseParams = plan.params;
    } else {
      responseParams = { session_id: id, profile, execution_generation: card.execution_generation,
        prompt_id: card.prompt_id, answer: value };
    }
    // A replacement prompt must never inherit a previous hold or device authorization.
    const stillCurrent = () => alive.current && navigation.isFocused() && id === sid.current && cardsRef.current.includes(card);
    if (!stillCurrent() || answering.current.has(card)) return false;
    // Keep the send lock above the virtualized list: scrolling a row out and back must not unlock it.
    answering.current.add(card);
    const at = cardsRef.current.indexOf(card);
    let sent = false;
    try {
      if (approval && value === 'always') {
        if (!await authorize('ツールの実行を常に許可する', stillCurrent) || !stillCurrent()) return false;
      }
      await client.writeRpc(approval ? 'approval.respond' : 'clarify.respond', responseParams);
      sent = true;
    } catch (e) {
      toast(sendError(e));
      return false;
    } finally {
      if (!sent) answering.current.delete(card);
    }
    if (alive.current && sid.current === id) {
      setCards((cs) => cs.filter((c) => c !== card));
      // A server event may already have removed this card, or replaced it with a different prompt of the same id.
      if (visual && navigation.isFocused() && !cardsRef.current.some((c) => c !== card && c.prompt_id === card.prompt_id)) {
        animateAnswer(visual, value === 'deny', at);
      }
    }
    return true;
  }, [client, profile, toast, authorize, writable, navigation, animateAnswer]);

  // A turn running anywhere (ours, another surface's, or one the server reports) makes the server refuse a compaction.
  const running = !!own || busy || tail.some((x) => x.t === 'live' && !x.done);
  useEffect(() => {
    const mate = worldActive ? world.mates.find((m) => m.id === profile) : undefined;
    if (!mate) { wasRunning.current = running; return; }
    mate.state = running ? 'work' : archived ? 'sleep' : 'idle';
    if (wasRunning.current && !running) mate.smile(1.4);
    wasRunning.current = running;
    invalidate();
  }, [running, archived, worldActive, world, profile, invalidate]);
  const contextSession = writable && phase === 'ready' ? sid.current ?? null : null;
  const { displayUsage, breakdown, loading: contextLoading } = useRestoredContext({
    sessionId: contextSession, profile, connected: online && (auxiliary || contextOpen), running, compacting, contextEpoch, liveUsage: usage, visible: contextOpen,
  });
  // 思考の深さ shown beside the model in the context sheet: the Agent default for the main chat / drafts, this
  // conversation's value for a side chat. Read only while the sheet opens; a failed or offline read shows —.
  useEffect(() => {
    if (!contextOpen) return;
    if (!online || (conversation.kind === 'session' && !contextSession)) { setReasoning(null); return; }
    let live = true;
    setReasoning(null);
    const session = isMain || !contextSession ? undefined : contextSession;
    getProfileReasoning(client, profile, session).then(
      (level) => { if (live) setReasoning(level); },
      () => { if (live) setReasoning(null); },
    );
    return () => { live = false; };
  }, [contextOpen, online, client, profile, isMain, contextSession, conversation.kind]);
  const queue = useBusyQueue({
    transport: client, sessionId: sid.current ?? null, profile, ledger: ledger.current, pending,
    runningGeneration: running ? generation ?? own?.gen ?? null : null,
    disabled: !writable || !online || phase !== 'ready' || compacting, refresh: () => void openRef.current(),
  });
  useEffect(() => { onPendingCount?.(queue.rows.length); }, [queue.rows.length, onPendingCount]);
  useEffect(() => { onRunningChange?.(running); }, [running, onRunningChange]);
  /** S-7: session.mutate compress against the session's revision and generation (no retry: the paid summary ran
   *  before a conflict is found), as the context sheet's button. The conversation goes on in a new stored segment,
   *  so the canonical session, its transcript and the unread mark (its message count) are read again after it. */
  const compact = useCallback(async (focus = '', report?: (text: string, tone: CommandItem['tone']) => void): Promise<boolean> => {
    const id = sid.current;
    if (!id || !writable || compactingRef.current || sendLock.current || ownRef.current || busyRef.current
      || tailRef.current.some((x) => x.t === 'live' && !x.done)) {
      report?.('応答または圧縮の実行中は圧縮できません', 'error');
      return false;
    }
    compactingRef.current = true;
    setCompacting(true);
    const note = report ?? ((text: string) => setNotes((n) => [...n, { key: 'note:' + Date.now().toString(36) + n.length, text }]));
    try {
      const r = await compressSession(client, id, focus, { ...fence.current }, profile);
      if (!alive.current) return false;
      // `--preview`: a read-only report, nothing changed
      if (r.status === 'preview') {
        note((Array.isArray(r.lines) && r.lines.join('\n')) || '（出力はありません）', 'ok');
        return true;
      }
      const done = compactNote(r);
      note(done.text, done.ok ? 'ok' : 'error');
      if (r.status !== 'noop') await openRef.current();
      return done.ok;
    } catch (e) {
      if (alive.current) {
        note(slashErrorText(e), 'error');
        // a refused compaction (another surface moved the session) takes the resume's fresh fences
        void openRef.current();
      }
      return false;
    } finally {
      compactingRef.current = false;
      if (alive.current) setCompacting(false);
    }
  }, [client, profile, writable]);

  const dismissCommand = useCallback((id: string) => setTail((t) => t.filter((x) => x.t !== 'command' || x.item.id !== id)), []);
  /** ModelPicker route params carrying this chat's profile and session (or draft) context, so its Fast / Approve
   *  card can act on this conversation; Settings / BotDetail / BotEdit navigate without it. */
  const chatPickerParams = (sessionId?: string | null) => {
    const draft = startedAsDraft && !promoted.current && !sid.current;
    const id = sessionId ?? sid.current;
    return { profile, chat: { profile, ...(draft ? { draft: true } : {}), ...(!draft && id ? { sessionId: id } : {}) } };
  };
  // C's /new, /model scope choice and draft slash handling live here: `switchTo` starts a side-chat draft and
  // commands that need a session state so instead of being silently dropped before the draft's first send.
  const runSlash = useCallback(async function run(line: string, depth = 0, id = 'cmd:' + uuid()): Promise<void> {
    const session = sid.current, route = routeSlash(line);
    if (!route) return dismissCommand(id);
    const need = botSlashNeed(route);
    if (!need) return dismissCommand(id);
    const note = (text: string, tone: CommandItem['tone'] = 'ok') => {
      const item: CommandItem = { type: 'command', id, command: line, text, tone };
      setTail((t) => t.some((x) => x.t === 'command' && x.item.id === id)
        ? t.map((x) => x.t === 'command' && x.item.id === id ? { ...x, item } : x)
        : [...t, { t: 'command', item }]);
    };
    if (need === 'blocked') return note('Agent Chat では新しい会話を始められません', 'error');
    if (need === 'new') {
      if (depth) dismissCommand(id);
      switchTo({ kind: 'draft', profile, draftId: newDraftId() });
      return;
    }
    if (!writable) return dismissCommand(id);
    if (need === 'session' && !session) return note('最初のメッセージを送信してから使えます');
    if (route.kind === 'native') {
      if (route.action === 'compact') {
        note('実行しています…', 'pending');
        await compact(route.arg, note);
        return;
      }
      if (route.action === 'stop') {
        if (!ownRef.current) return note('止める応答はありません');
        if (depth) dismissCommand(id);
        await stop();
        return;
      }
      // /model: main changes the Agent default; a side chat or draft chooses this conversation vs the default.
      if (depth) dismissCommand(id);
      if (isMain) navigation.navigate('ModelPicker', { scope: 'bot', profile, chat: chatPickerParams(session).chat });
      else setModelChoiceOpen(true);
      return;
    }
    note('実行しています…', 'pending');
    try {
      const step = directiveStep(await runCommand(client, session!, route.name, route.arg, profile), line, route.arg);
      if (!alive.current || sid.current !== session) return dismissCommand(id);
      if (step.kind === 'show') return note(step.text, step.tone);
      if (step.kind === 'alias') {
        if (depth >= 4) throw Error('コマンドの別名が循環しています');
        return run(step.line, depth + 1, id);
      }
      if (step.kind === 'send' && (sendLock.current || ownRef.current || busyRef.current || compactingRef.current)) {
        note('応答または圧縮の実行中は送れません。終わってからもう一度送ってください', 'error');
        return setText((v) => v || line);
      }
      if (step.notice) note(step.notice); else dismissCommand(id);
      if (step.kind === 'prefill') setText((v) => v || step.text);
      else await send(step.display, false, [], undefined, step.message);
    } catch (e) {
      note(slashErrorText(e), 'error');
    }
  }, [writable, client, profile, navigation, compact, stop, send, dismissCommand, switchTo, isMain, startedAsDraft]);

  // initialPrompt (branch / edit-resend) and quick send (Bots dock / Ask → main or a new side draft) are held once
  // and sent when this conversation is ready. Ask prompts are literal; a restored draft is kept instead of sent.
  const held = useRef<QuickSend | undefined>(
    initialPrompt !== undefined ? { text: initialPrompt, literal: !!initialPromptLiteral } : undefined,
  );
  useEffect(() => {
    held.current ??= takeQuickSend(initial);
  }, [initial]);
  useEffect(() => {
    const value = held.current;
    if (!value || (canWrite && phase === 'loading')) return;
    held.current = undefined;
    const ready = phase === 'ready' && (!!sid.current || startedAsDraft) && writable && online;
    // A restored draft counts as typed words: the quick send goes in front of it instead of clearing it.
    if (ready && !value.literal && routeSlash(value.text.trimStart())) void runSlash(value.text.trim());
    else if (ready && !ownRef.current && !busyRef.current && !textRef.current && !draftItems.current.length && !draftPicking.current) void send(value.text, true, []);
    else setText((v) => v ? `${value.text}\n${v}` : value.text);
  }, [phase, canWrite, startedAsDraft, writable, online, send, runSlash]);

  const content = useMemo(() => buildConversationItems(showHistory ? rows : [], new Date()), [showHistory, rows]);
  const base = content.items;
  const stepsByAnchor = content.stepsByAnchor;
  const chatBase = useMemo(() => base.filter((x): x is ChatItem => x.kind !== 'steps'), [base]);
  baseRef.current = chatBase;
  const openTool = useCallback((tool: ToolPart) => setSelectedTool(tool), []);

  /** Open the long-press sheet for a user message; persisted rows resolve their boundary from a fresh resume
   *  snapshot with the normal chat's readChatSnapshot + branchTarget pair. */
  const openSelection = useCallback((item: UserRow) => {
    const token = ++selectSeq.current;
    const rowId = branchRowId(item.key);
    const reason = branchBlockReason({
      draftWithoutSession: startedAsDraft && !promoted.current && !sid.current,
      archived,
      canWrite,
      online,
      running,
      busy: branching || sending || compacting,
      editing: !!edit,
    }, !!rowId);
    if (reason) return setSelection({ token, item, reason });
    if (!rowId) return setSelection({ token, item, reason: '未保存の発言' });
    const runtime = sid.current;
    if (!runtime) return setSelection({ token, item, reason: '履歴を確認中…' });
    setSelection({ token, item, loading: true, session: runtime });
    void readChatSnapshot(client, runtime, profile).then((fresh) => {
      if (!alive.current || token !== selectSeq.current || sid.current !== runtime) return;
      const wires = new Map<string, string>();
      for (const x of tailRef.current) if (x.t === 'sent' && x.wire != null) wires.set('row:' + x.key, x.wire);
      const result = branchTarget(branchItems(baseRef.current), rowId, fresh, wires);
      setSelection((s) => s?.token === token ? { ...s, loading: false, ...result, revision: fresh.revision ?? null } : s);
    }, (e) => {
      if (!alive.current || token !== selectSeq.current) return;
      setSelection((s) => s?.token === token ? { ...s, loading: false, reason: branchFailure(e) } : s);
    });
  }, [archived, canWrite, online, running, branching, sending, compacting, edit, startedAsDraft, client, profile]);

  /** 「この回答までで分岐」 → branchSession then open the child side chat. Main names it after the user's text. */
  const branchFrom = useCallback(async (picked: Selection) => {
    const target = picked.target;
    if (!target || branchLock.current) return;
    setSelection(null);
    const runtime = sid.current, owner = storedSid.current;
    if (!runtime || !alive.current) return toast('セッション情報を取得できません');
    const action = branchAction(isMain, picked.item.text, target);
    const branchFence = { revision: picked.revision ?? fence.current.revision, generation: action.generation };
    branchLock.current = true;
    setBranching(true);
    try {
      const child = action.title
        ? await branchWithUniqueTitle(action.title, knownTitles, (title) =>
            branchSession(client, runtime, action.through, branchFence, profile, title))
        : await branchSession(client, runtime, action.through, branchFence, profile);
      if (!alive.current || storedSid.current !== owner) return;
      switchTo({ kind: 'session', profile, storedSessionId: child });
    } catch (e) {
      if (!alive.current) return;
      toast(branchFailure(e));
      if (fenceConflict(e)) void openRef.current();
    } finally {
      branchLock.current = false;
      if (alive.current) setBranching(false);
    }
  }, [client, profile, isMain, knownTitles, switchTo, toast]);

  /** 「この回答までで分岐」: branch through the answer's last turn row from a fresh snapshot, then open the child
   *  side chat. The original conversation (and its history) stays untouched. */
  const branchAnswer = useCallback(async (item: BotItem) => {
    if (branchLock.current || running || item.routine || item.live !== undefined) return;
    const runtime = sid.current, owner = storedSid.current;
    if (!runtime || !alive.current) return void toast('セッション情報を取得できません');
    const seq = ++answerBranchSeq.current;
    branchLock.current = true;
    setBranching(true);
    try {
      const fresh = await readChatSnapshot(client, runtime, profile);
      if (!alive.current || sid.current !== runtime || storedSid.current !== owner || seq !== answerBranchSeq.current) return;
      const result = answerBranchTarget(fresh, item.key);
      if (!result.target) return void toast(result.reason ?? 'この回答は分岐できません');
      const action = branchAction(isMain, result.userText ?? '', result.target);
      const branchFence = { revision: fresh.revision ?? fence.current.revision, generation: action.generation };
      const child = action.title
        ? await branchWithUniqueTitle(action.title, knownTitles, (title) =>
            branchSession(client, runtime, action.through, branchFence, profile, title))
        : await branchSession(client, runtime, action.through, branchFence, profile);
      if (!alive.current || sid.current !== runtime || storedSid.current !== owner || seq !== answerBranchSeq.current) return;
      switchTo({ kind: 'session', profile, storedSessionId: child });
    } catch (e) {
      if (!alive.current) return;
      toast(branchFailure(e));
      if (fenceConflict(e)) void openRef.current();
    } finally {
      branchLock.current = false;
      if (alive.current) setBranching(false);
    }
  }, [client, profile, isMain, knownTitles, switchTo, toast, running]);

  /** Draft `/model` 「この会話だけ」: remember the pick for the first send's session.create (no mutation yet). */
  const applyDraftModel = useCallback(async (nextModel: string, nextProvider: string) => {
    if (!alive.current) return false;
    onDraftModel?.({ model: nextModel, provider: nextProvider });
    draftModelRef.current = { model: nextModel, provider: nextProvider };
    toast(`この会話のモデルを ${shortModelName(nextModel)} に変更しました`);
    return true;
  }, [onDraftModel, toast]);

  /** Session `/model` 「この会話だけ」: session.mutate model with the conversation's CAS fences, then refresh. */
  const applySessionModel = useCallback(async (nextModel: string, nextProvider: string) => {
    const id = sid.current;
    if (!alive.current || !id) return false;
    const result = await mutateSession(client, id, 'model', { model: nextModel, provider: nextProvider },
      { revision: fence.current.revision, generation: fence.current.generation }, undefined, profile);
    if (!alive.current || sid.current !== id) return false;
    if (typeof result?.revision === 'number') fence.current.revision = result.revision;
    if (typeof result?.execution_generation === 'number') fence.current.generation = result.execution_generation;
    setModel(nextModel); setProvider(nextProvider);
    await openRef.current();
    if (!alive.current) return true;
    // A resume snapshot that omits the model/provider must not blank the choice just applied.
    setModel(nextModel); setProvider(nextProvider);
    toast(`この会話のモデルを ${shortModelName(nextModel)} に変更しました`);
    return true;
  }, [client, profile, toast]);

  /** Session 思考の深さ: session.mutate reasoning only changes this conversation (not the Agent default). */
  const applySessionReasoning = useCallback(async (level: ReasoningLevel) => {
    const id = sid.current;
    if (!alive.current || !id || isMain) return false;
    const result = await mutateSession(client, id, 'reasoning', { effort: toHermesEffort(level) },
      { revision: fence.current.revision, generation: fence.current.generation }, undefined, profile);
    if (!alive.current || sid.current !== id) return false;
    if (typeof result?.revision === 'number') fence.current.revision = result.revision;
    if (typeof result?.execution_generation === 'number') fence.current.generation = result.execution_generation;
    toast(`この会話の思考の深さを ${effortLabels[toHermesEffort(level)]} に変更しました`);
    return true;
  }, [client, profile, isMain, toast]);

  /** The choice sheet's 「この会話だけ」: per-session ModelPicker (or the draft's remembered model). */
  const openSessionModelPicker = useCallback(() => {
    if (!alive.current) return;
    const isDraftNow = startedAsDraft && !promoted.current && !sid.current;
    setSessionModelSwitch(async (nextModel, nextProvider) =>
      isDraftNow ? applyDraftModel(nextModel, nextProvider) : (isMain ? false : applySessionModel(nextModel, nextProvider)));
    setSessionReasoningSwitch(async (level) =>
      isDraftNow || isMain ? false : applySessionReasoning(level));
    try {
      navigation.navigate('ModelPicker', {
        scope: 'session',
        currentModel: isDraftNow ? draftModel?.model ?? null : model,
        currentProvider: isDraftNow ? draftModel?.provider ?? null : provider,
        ...chatPickerParams(),
      });
    } catch (e) {
      clearSessionModelSwitch();
      toast(friendlyError(String(e)));
    }
  }, [startedAsDraft, isMain, navigation, profile, draftModel, model, provider, applyDraftModel, applySessionModel, applySessionReasoning, toast]);

  const data = useMemo(() => {
    const list: Row[] = [...base];
    let olderCommands = 0;
    for (const x of tail) {
      if (x.t === 'mine' && x.reserved) continue;
      if (x.t === 'notice') {
        list.push({ kind: 'notice', key: 'notice:' + x.key, text: x.text, ...(x.tone === 'warn' && { warn: true }) });
        continue;
      }
      if (x.t === 'sent') {
        const i = list.findIndex((v) => v.kind === 'user' && v.key === x.key);
        const row = list[i];
        if (row?.kind === 'user' && x.wire != null) list[i] = { ...row, text: x.text, wire: x.wire };
        continue;
      }
      if (x.t === 'command') {
        // An anchor outside the newest page (or before compaction) predates the visible transcript.
        const i = x.before ? list.findIndex((v) => v.key === x.before) : list.length;
        list.splice(i < 0 ? olderCommands++ : i, 0, { kind: 'command', key: x.item.id, item: x.item });
        continue;
      }
      if (x.t === 'mine') {
        list.push({ kind: 'user', key: 'mine:' + x.key, text: x.text, wire: x.wire, attachments: x.attachments, ...(x.problem && { problem: x.problem, sub: x.key }) });
      } else {
        const item = liveItem(x);
        if (item) list.push(item);
      }
    }
    for (const n of notes) list.push({ kind: 'notice', key: n.key, text: n.text });
    // Keep the answered card's slot until its eat clone reaches the mouth, then collapse it (mock shrink).
    const start = list.length;
    for (const card of cards) list.push({ kind: 'card', key: 'card:' + card.prompt_id, card });
    for (const m of cardMotions) {
      if (m.kind === 'eat') list.splice(start + m.at, 0, { kind: 'ghost', key: 'ghost:' + m.id, height: m.rect.height });
    }
    return list.reverse(); // newest first for the inverted list
  }, [base, tail, notes, cards, cardMotions]);
  const streamingLiveKey = data.find((x) => x.kind === 'bot' && x.live && x.text.trim())?.key;
  const list = useRef<FlatList<Row>>(null);
  const reading = useReading(entry, list, data, showHistory && phase === 'ready', search || !!edit);
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? data.flatMap((r, i) => (r.kind === 'user' || r.kind === 'bot') && r.text.toLowerCase().includes(q) ? [i] : []) : [];
  }, [query, data]);
  const pos = Math.min(hit, hits.length - 1), index = hits[pos], highlight = data[index]?.key;
  const retryScroll = useRef<ReturnType<typeof setTimeout>>(undefined), retries = useRef(0);
  useEffect(() => {
    retries.current = 0;
    if (showHistory && phase === 'ready' && index !== undefined) list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    return () => clearTimeout(retryScroll.current);
  }, [showHistory, phase, index, highlight, search, room]);
  const closeSearch = useCallback(() => {
    setSearch(false); setQuery(''); setHit(0); setPastOpen(false);
  }, []);
  const jumpPast = useCallback((rowId: number) => {
    const targetKey = String(rowId);
    const at = hits.findIndex((dataIndex) => data[dataIndex]?.key === targetKey);
    if (at < 0) return false;
    setHit(at);
    return true;
  }, [hits, data]);
  useEffect(() => {
    if (!search) return;
    draft.closeMenu();
    setCommandHint(null);
  }, [search, draft.closeMenu]);
  useEffect(() => {
    if (commandHint && (!text.trim() || text.trimStart().startsWith('/'))) setCommandHint(null);
  }, [text, commandHint]);
  // B2's sidebar increments searchRequest to open the in-conversation search bar; a global search result also
  // seeds its query.
  useEffect(() => {
    if (searchRequest.id === searchSeen.current) return;
    searchSeen.current = searchRequest.id;
    setSearch(true);
    if (searchRequest.query !== undefined) { setQuery(searchRequest.query); setHit(0); }
  }, [searchRequest]);
  useEffect(() => {
    if (!search) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) return false;
      closeSearch(); return true;
    });
    return () => sub.remove();
  }, [search, closeSearch, navigation]);
  // The copy / regenerate row goes under the newest Bot turn once it has finished. A routine's result has no
  // prompt of the person's to send again.
  const { lastBot, regenFrom } = useMemo(() => {
    const i = data.findIndex((x) => x.kind === 'bot');
    const botItem = data[i], before = data.slice(i + 1).find((x) => x.kind === 'user' || x.kind === 'bot');
    return { lastBot: botItem?.kind === 'bot' && !botItem.live ? botItem.key : undefined,
      regenFrom: botItem?.kind === 'bot' && !botItem.routine && before?.kind === 'user' ? before : undefined };
  }, [data]);
  // shortcut: "regenerate" re-submits the previous user text (and its local attachments) as a new turn; the
  // transcript keeps the earlier reply. A prompt whose attachments are only on the server is not offered again.
  const regenAttachments = useMemo(() => resendable(regenFrom?.attachments), [regenFrom]);
  const regen = useCallback(() => {
    // a skill turn read back from the transcript shows its invocation (`/work …`): run it again, never send it as is
    if (regenFrom?.skill && regenFrom.wire == null) void runSlash(regenFrom.text);
    else if (regenFrom) void send(regenFrom.text, false, regenAttachments, undefined, regenFrom.wire);
  }, [regenFrom, regenAttachments, send, runSlash]);
  const canRegen = writable && online && !running && !sending && !!regenFrom && regenAttachments.length === (regenFrom.attachments?.length ?? 0)
    && !!(regenFrom.text || regenAttachments.length);
  const openRoutines = useCallback(() => navigation.navigate('Routines', { profile }), [navigation, profile]);
  const canResend = writable && online && phase === 'ready' && !own && !sending && !compacting;

  const renderItem = useCallback(({ item }: { item: Row }) => {
    switch (item.kind) {
      case 'day': return <DayMark label={item.label} />;
      case 'steps': return <ConversationStepsRow steps={item.steps} onOpenTool={openTool} />;
      case 'user': {
        const sub = item.sub, problem = item.problem;
        const openActions = () => openSelection(item);
        if (!sub || !problem) {
          return <InkUserBubble highlighted={item.key === highlight} text={item.text} attachments={item.attachments}
            onOpenActions={openActions} />;
        }
        // an uncertain one is replayed only into the session it went to; after a switch it can only be dismissed
        const here = ledger.current.has(sub) && !!sid.current && replayable(ledger.current, sub, sid.current);
        const canRetry = canResend && (problem === 'uncertain' ? here : resendable(item.attachments).length === (item.attachments?.length ?? 0));
        return <InkUserBubble highlighted={item.key === highlight} text={item.text} attachments={item.attachments} problem={problem}
          onOpenActions={openActions}
          canRetry={canRetry} onRetry={() => retryMine(sub)} onDelete={problem === 'failed' || !here ? () => dropMine(sub) : undefined} />;
      }
      case 'notice': return <Notice text={item.text} warn={item.warn} />;
      case 'command': return <CommandRow item={item.item} onDismiss={dismissCommand} />;
      case 'ghost': return <CardCollapseGhost height={item.height} />;
      case 'card': return item.card.kind === 'approval'
        ? <ApprovalPromptCard card={item.card} accentColor={accent} onAnswer={(v, visual, include) => respond(item.card, v, visual, include)}
            active={worldActive} reduced={reducedMotion} onHoldProgress={onApprovalHold} onApprovalGaze={onApprovalGaze} />
        : <ClarifyPromptCard card={item.card} whoName={who.name} accentColor={accent} onAnswer={(v) => respond(item.card, v)} />;
      default: {
        // A completed live turn still has live=false until its transcript row replaces it.
        const isLive = item.live !== undefined;
        const sessionId = isLive ? liveStoredId : history.sessionId;
        // History rows are inert until their session is settled; their cards must not open into a new runtime session.
        const previewSessionId = isLive || history.sessionId ? runtimeSessionId : null;
        const routine = !!item.routine;
        const persisted = !routine && !isLive && /^[1-9]\d*$/.test(item.key);
        const branchReason = routine ? null : branchBlockReason({
          draftWithoutSession: startedAsDraft && !promoted.current && !sid.current,
          archived, canWrite, online, running,
          busy: branching || sending || compacting, editing: !!edit,
        }, persisted);
        const latest = item.key === lastBot;
        const regenReason = routine ? null
          : !latest ? '最新の回答だけ再生成できます'
            : !writable ? (archived ? 'アーカイブした会話では使えません' : !canWrite ? 'テストモードでは使えません' : '書き込みできません')
              : !online ? '接続していません'
                : running ? '実行中'
                  : sending ? '送信中'
                    : compacting ? '圧縮中'
                      : branching ? '分岐しています…'
                        : !regenFrom ? '再送できる発言がありません'
                          : regenAttachments.length !== (regenFrom.attachments?.length ?? 0) ? '添付ファイルを再送できません'
                            : !(regenFrom.text || regenAttachments.length) ? '再送できる発言がありません'
                              : null;
        return <ConversationBotTurn profile={profile} sessionId={sessionId} previewSessionId={previewSessionId}
          highlightQuery={item.key === highlight ? query : undefined} item={item} who={who}
          steps={!isLive ? stepsByAnchor.get(item.key) : undefined} onOpenTool={openTool} onRoutine={openRoutines}
          onRegenerate={!routine && regenReason === null && canRegen ? regen : undefined} regenerateReason={routine ? null : regenReason}
          onBranch={!routine && branchReason === null ? () => void branchAnswer(item) : undefined}
          branchReason={routine ? null : branchReason}
          onStreamGaze={worldActive && item.key === streamingLiveKey ? reportStreamGaze : undefined} />;
      }
    }
  }, [who, profile, liveStoredId, history.sessionId, runtimeSessionId, dismissCommand, lastBot, canRegen, regen, openRoutines,
    respond, highlight, query, canResend, retryMine, dropMine, openSelection, openTool, accent, stepsByAnchor, startedAsDraft,
    archived, canWrite, online, running, branching, sending, compacting, edit, writable, regenFrom, regenAttachments, branchAnswer,
    onApprovalHold, onApprovalGaze, worldActive, reducedMotion,
    streamingLiveKey, reportStreamGaze]);

  const connectionPill = phase !== 'error' && !online && !search;
  const shownText = edit ? edit.text : text;
  const typed = shownText.trim() !== '';
  // In edit-resend mode everything typed belongs to the edited message, never to a slash command.
  const slashLine = !edit && routeSlash(text.trimStart()) ? text.trim() : null;
  // Completion uses the live session (main, side chat or promoted draft) when there is one; a draft still gets the
  // catalog so `/new` and `/model` are offered before its first send.
  const slash = useSlashCompletions(writable && !edit ? shownText : '', sid.current, profile);
  const completions = botCompletions(slash.items, slash.replaceFrom);
  const normalCanSend = online && phase === 'ready' && (!!sid.current || startedAsDraft) && writable
    && (!!slashLine || ((typed || draft.items.length > 0) && !draft.preparing && !compacting && !sending));
  const editCanSend = !!edit && writable && online && phase === 'ready' && !running && !sending && !compacting && !branching
    && edit.text.trim() !== '';
  const canSend = edit ? editCanSend : normalCanSend;
  const submit = () => { if (normalCanSend && !edit) void send(text.trim(), true, draft.items); };

  const cancelEdit = useCallback(() => {
    if (branching) return;
    const previous = edit?.previous;
    setEdit(null);
    if (previous !== undefined) setText(previous);
  }, [branching, edit, setText]);

  /** Sending in edit-resend mode leaves the original conversation unchanged: before any prior history it starts
   *  a fresh side-chat draft with the edited words; otherwise it branches at the row before the edited message
   *  and sends them into the child. */
  const submitEdit = useCallback(async () => {
    const currentEdit = edit;
    if (!currentEdit || !editCanSend || branchLock.current) return;
    const edited = currentEdit.text.trim();
    if (!edited) return;
    const action = editAction(isMain, edited, currentEdit.target);
    // Restore the original composer draft before switching (edit text never overwrote the draft store either).
    setText(currentEdit.previous);
    if (action.kind === 'edit-draft') {
      branchLock.current = true;
      setEdit(null);
      switchTo({ kind: 'draft', profile, draftId: newDraftId() }, { initialPrompt: action.initialPrompt, literal: true });
      return;
    }
    const runtime = sid.current, owner = storedSid.current;
    if (!runtime || !alive.current) return toast('セッション情報を取得できません');
    branchLock.current = true;
    setBranching(true);
    const branchFence = { revision: currentEdit.revision ?? fence.current.revision, generation: action.generation };
    try {
      const child = action.title
        ? await branchWithUniqueTitle(action.title, knownTitles, (title) =>
            branchSession(client, runtime, action.through, branchFence, profile, title))
        : await branchSession(client, runtime, action.through, branchFence, profile);
      if (!alive.current || storedSid.current !== owner) return;
      setEdit(null);
      setText(currentEdit.previous);
      switchTo({ kind: 'session', profile, storedSessionId: child }, { initialPrompt: action.initialPrompt, literal: true });
    } catch (e) {
      if (!alive.current) return;
      toast(branchFailure(e));
      if (fenceConflict(e)) void openRef.current();
    } finally {
      branchLock.current = false;
      if (alive.current) setBranching(false);
    }
  }, [edit, editCanSend, isMain, knownTitles, profile, client, switchTo, toast, setText]);

  const selectionBaseReason = selection
    ? selection.reason ?? (selection.loading ? '履歴を確認中…' : !selection.target ? 'この発言は分岐できません' : null)
    : null;
  const editRowReason = selectionBaseReason
    ?? (selection?.target?.editText == null ? '本文をテキストで復元できません' : draft.dictating ? '音声入力中' : null);
  const branchRowReason = selectionBaseReason ?? (branching ? '分岐しています…' : null);
  const stoppable = writable && online && own?.gen != null && !own.stopping;
  const canResumeQueue = writable && online && phase === 'ready' && !!runtimeSessionId && !resumingQueue;
  const restoreArchived = useCallback(async () => {
    if (restoring || conversation.kind !== 'session') return;
    setRestoring(true);
    try {
      if (!canWrite) throw Error('Test authority required');
      await setSessionArchived(client, conversation.storedSessionId, false, undefined, profile);
      if (!alive.current) return;
      await onRestored();
    } catch (e) {
      if (alive.current) {
        toast(e instanceof Error && e.message === 'Test authority required' ? guardMessage(e)
          : e instanceof Error && /[\u3040-\u30ff]/.test(e.message) ? e.message : '履歴に戻せませんでした');
        setRestoring(false);
      }
    }
  }, [restoring, conversation, canWrite, client, profile, onRestored, toast]);
  const subtitle = conversationSubtitle(conversation, sideTitle || sessionTitle || undefined);
  const conversationTitle = subtitle ?? 'メインチャット';
  const activeModel = model ?? draftModel?.model ?? bot.row?.model ?? null;
  const modelLabel = activeModel ? shortModelName(activeModel) : null;
  const reasoningLabel = reasoning ? effortLabels[toHermesEffort(reasoning)] : null;
  const pastSessionId = runtimeSessionId ?? history.sessionId ?? (conversation.kind === 'session' ? conversation.storedSessionId : null);
  const emptyTitle = conversation.kind === 'draft' ? '新しいサイドチャット'
    : conversation.kind === 'session' ? (subtitle ?? bot.name) : bot.name;
  const emptyBody = conversation.kind === 'draft' ? `${bot.name}に何でも話しかけてください` : bot.tag || undefined;
  const reconnecting = auth.state === 'connecting' || auth.state === 'reconnecting';
  const suppressed = search || sidebarOpen || !!selection || contextOpen || modelChoiceOpen || draft.menu || pastOpen;
  const live = useChatLivePanel({ sessionId: runtimeSessionId, online, conversationId: conversationKey(conversation) });
  liveRef.current = live;
  // A fresh tool event can beat the deferred display.status. Recheck the original watermark and admission.
  useEffect(() => {
    const pending = earlyTool.current;
    if (!pending) return;
    if (!live.engaged || live.covered || !online || pending.session !== runtimeSessionId) {
      earlyTool.current = null;
    } else if (live.botAvailable) {
      earlyTool.current = null;
      const { input } = pending, id = input.admissionId;
      if (Date.now() - input.now < 3000 && !(id && (ended.current.has(id) || stuck.current.has(id)))) live.maybeAutoOpen(input);
    }
  }, [live.engaged, live.covered, live.botAvailable, live.maybeAutoOpen, online, runtimeSessionId]);
  // The full-screen Bot Screen / preview covers the composer like a sheet: do not keep recording underneath it.
  useEffect(() => {
    if (live.covered || live.panel?.view === 'full') draft.endDictation();
  }, [live.covered, live.panel?.view, draft.endDictation]);
  const canContinue = writable && online && phase === 'ready' && (!!runtimeSessionId || startedAsDraft) && !sending
    && !compacting && !branching && !edit && !own;
  canContinueRef.current = canContinue;
  const continueSend = useCallback((message: string) => {
    if (!canContinueRef.current) return;
    void send(message, false, []);
  }, [send]);
  const panelShown = live.engaged && !live.covered && !suppressed;
  const headerBottom = layout.headerHeight;
  const connectionPillTop = headerBottom + 6;
  const panelTop = headerBottom + (connectionPill ? 58 : 6);
  const dockSuppressed = liveDockSuppressed({
    slashCompletions: writable && !search && completions.length > 0,
    composerFocused,
    keyboard,
    panelTop,
    composerTop: winH - (dockBottom + dockH),
    dockFooter: live.botSummary.dockFooter,
  });
  const dockVisible = panelShown && !dockSuppressed && live.botAvailable && live.panel?.view === 'dock';
  const pillsVisible = panelShown && live.botAvailable && live.panel?.view === 'pill' && !!live.botSummary.pillText;
  const liveInset = livePanelInset(panelTop, dockVisible ? 'dock' : pillsVisible ? 'pill' : null, live.botSummary.dockFooter);
  const contentClear = liveInset ?? (connectionPill ? connectionPillTop + 44 + 8 : headerBottom + 8);
  // Inverted FlatList inside a viewport that starts under the header: paddingTop is the dock room, paddingBottom
  // is the room under the header (and any live panel / connection pill floating below it).
  const bottomPad = Math.max(8, contentClear - headerBottom);
  const emptyTop = bottomPad;
  const retry = () => {
    if (auth.state === 'offline') return void client.reconnect().catch(() => {});
    setPhase('loading');
    void open();
  };

  const canSearchOlder = !!cursor && !older && history.sessionId === storedSid.current;
  const findActions: FindAction[] = [
    { key: 'older', label: 'さらに前を読み込んで検索', icon: 'arrow-up', busy: older, disabled: !canSearchOlder, onPress: () => void loadOlder() },
    { key: 'past', label: '以前の依頼を検索', icon: 'clock', disabled: !pastSessionId,
      hint: pastSessionId ? undefined : 'この会話ではまだ検索できません', onPress: () => setPastOpen(true) },
    { key: 'global', label: 'すべての会話から検索', icon: 'search',
      onPress: () => { const failed = query.trim(); closeSearch(); navigation.navigate('BotSearch', failed ? { query: failed } : undefined); } },
  ];
  const openSearchFromSheet = useCallback(() => {
    setContextOpen(false); setQuery(''); setHit(0); setSearch(true);
  }, []);
  const changeModelFromSheet = useCallback(() => {
    setContextOpen(false);
    if (isMain) navigation.navigate('ModelPicker', { scope: 'bot', profile, chat: chatPickerParams(sid.current).chat });
    else setModelChoiceOpen(true);
  }, [isMain, navigation, profile, chatPickerParams]);
  // 思考の深さ independently from the model: the same picker opens directly (session handoff for a side chat,
  // Agent default for the main chat), where the 思考の深さ pills sit above the model list.
  const changeReasoningFromSheet = useCallback(() => {
    setContextOpen(false);
    if (isMain) navigation.navigate('ModelPicker', { scope: 'bot', profile, chat: chatPickerParams(sid.current).chat });
    else if (contextSession) openSessionModelPicker();
  }, [isMain, navigation, profile, chatPickerParams, contextSession, openSessionModelPicker]);
  const swipe = useSharedValue(1);
  const swipeDy = useRef(0);
  const resetSwipe = useCallback(() => {
    swipe.value = withSpring(1, { damping: 20, stiffness: 180, mass: 1 });
    chatScene.current?.setExpansion(1);
    invalidate();
  }, [swipe, invalidate]);
  const closeConversation = useCallback(() => {
    if (!navigation.isFocused()) return;
    // Mock closeChat: one boing(200) as the body collapses back to the Team.
    chatScene.current?.close(world);
    invalidate();
    navigation.goBack();
  }, [world, invalidate, navigation]);
  const headerPan = usePanGesture({
    runOnJS: true,
    activeOffsetY: 10,
    failOffsetX: [-24, 24],
    onBegin: () => { swipeDy.current = 0; },
    onUpdate: (e) => {
      const dy = Math.max(0, e.translationY);
      swipeDy.current = dy;
      swipe.value = chatSwipeFade(dy);
      chatScene.current?.setExpansion(chatSwipeExpansion(dy));
      invalidate();
    },
    onDeactivate: (e) => {
      const dy = swipeDy.current;
      swipeDy.current = 0;
      if (!e.canceled && shouldCloseChatSwipe(dy)) {
        if (search) {
          closeSearch();
          resetSwipe();
        } else if (navigation.canGoBack()) {
          closeConversation();
        } else {
          resetSwipe();
        }
        return;
      }
      resetSwipe();
    },
  });
  const openProfile = () => {
    world.mates.find((m) => m.id === profile)?.smile(0.6);
    invalidate();
    navigation.navigate('BotDetail', { profile });
  };
  const eating = cardMotions.some((m) => m.kind === 'eat');
  const headerFade = useAnimatedStyle(() => ({ opacity: eating ? 0 : swipe.value }));
  const reveal = useSharedValue(0);
  useEffect(() => {
    if (showHistory && phase !== 'loading') reveal.value = reducedMotion ? 1 : withTiming(1, { duration: 160 });
  }, [showHistory, phase, reducedMotion, reveal]);
  const contentFade = useAnimatedStyle(() => ({ opacity: swipe.value * (phase === 'loading' ? 1 : reveal.value) }));
  const composerFade = useAnimatedStyle(() => ({
    opacity: reducedMotion ? 1 : withTiming(showComposer ? 1 : 0, { duration: 130 }),
  }));

  return (
    <ArtifactHost><View style={{ flex: 1 }}
      onTouchStart={(e) => updatePointer(e.nativeEvent.pageX, e.nativeEvent.pageY)}
      onTouchMove={(e) => updatePointer(e.nativeEvent.pageX, e.nativeEvent.pageY)}>
      {showHistory && <Animated.View style={[{ flex: 1, marginTop: headerBottom }, contentFade]}>
        {phase === 'ready' && data.length ? (
          <FlatList
            ref={list} inverted showsVerticalScrollIndicator={false}
            initialNumToRender={Math.max(6, Math.ceil((winH - headerBottom) / 88))}
            maxToRenderPerBatch={5} updateCellsBatchingPeriod={24}
            {...reading.props}
            // Search scrolls to the centre of the visible area, excluding both the keyboard and action card.
            style={search ? { marginBottom: room } : undefined}
            onScrollToIndexFailed={({ index: missed, averageItemLength }) => {
              if (reading.onFailed({ index: missed, averageItemLength })) return;
              if (missed !== index || retries.current++ >= 4) return;
              list.current?.scrollToOffset({ offset: missed * averageItemLength, animated: false });
              clearTimeout(retryScroll.current);
              retryScroll.current = setTimeout(() => list.current?.scrollToIndex({ index: missed, viewPosition: 0.5, animated: false }), 100);
            }}
            data={data}
            keyExtractor={(x) => x.key}
            renderItem={renderItem}
            ItemSeparatorComponent={Gap}
            onEndReached={() => void loadOlder()}
            onEndReachedThreshold={0.6}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            // inverted: paddingTop is the room above the dock, paddingBottom the room under the header
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: search ? 0 : room, paddingBottom: bottomPad }}
            ListFooterComponent={older ? <View style={{ height: 44, alignItems: 'center', justifyContent: 'center' }}><Spinner size={20} /></View> : undefined}
          />
        ) : phase === 'ready' ? (
          <EmptyState
            mark={<View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ marginBottom: 4 }}><BotAvatar row={bot.row} meta={bot.meta} size={96} /></View>}
            title={emptyTitle} body={emptyBody} style={{ paddingTop: emptyTop, paddingBottom: room }} />
        ) : phase === 'error' ? (
          <EmptyState icon="circle-alert" title="会話を開けませんでした" style={{ paddingTop: emptyTop, paddingBottom: room }}>
            <PrimaryButton label="再試行" icon="refresh-cw" onPress={retry} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
          </EmptyState>
        ) : (
          <View accessible accessibilityLabel="読み込んでいます" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Spinner size={24} /></View>
        )}
      </Animated.View>}

      {showComposer && <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', inset: 0 }, composerFade]}>
      {writable && draft.dictation ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: room + 4, alignItems: 'center' }}>
          <DictationStatus phase={draft.dictation} />
        </View>
      ) : null}

      {!keyboard ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: dockBottom + 2, backgroundColor: pageBg }} /> : null}
      <View pointerEvents="box-none" onLayout={(e) => setDockH(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', left: 0, right: 0, bottom: dockBottom, paddingBottom: keyboard ? 8 : 0,
          backgroundImage: `linear-gradient(${withAlpha(pageBg, 0)} 0px, ${pageBg} 34px)` }}>
        {!search && queueHeld && phase === 'ready' ? (
          <View accessibilityLiveRegion="polite"
            style={{ marginTop: 6, marginHorizontal: 12, paddingLeft: 14, paddingRight: 4, minHeight: 44, borderRadius: 22,
              backgroundColor: theme.surface, boxShadow: theme.elevSoft, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AppIcon name="pause" size={16} strokeWidth={2.2} color={theme.fg2} />
            <Text style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>予約したメッセージは保留中です</Text>
            <Tap accessibilityRole="button" accessibilityLabel={resumingQueue ? '予約を再開しています' : '予約を再開'}
              accessibilityState={{ disabled: !canResumeQueue, busy: resumingQueue }} disabled={!canResumeQueue}
              onPress={() => void resumeHeldQueue()}
              style={{ minHeight: 44, minWidth: 56, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', opacity: canResumeQueue ? 1 : 0.5 }}>
              {resumingQueue ? <Spinner size={16} /> : <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg, textDecorationLine: 'underline' }}>再開</Text>}
            </Tap>
          </View>
        ) : null}
        {!search && writable && !edit && <BusyQueue queue={queue} text={text.trim()} hasAttachments={!!draft.items.length} canSend={normalCanSend}
          onReserve={submit} onSteered={() => { setText(''); toast('実行中の依頼に補足しました'); }} />}
        {!search && writable && edit ? (
          <View style={{ marginTop: 4, marginHorizontal: 12, paddingLeft: 14, paddingRight: 4, paddingVertical: 2, borderRadius: 18,
            backgroundColor: theme.fill2, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AppIcon name="square-pen" size={15} strokeWidth={2.2} color={theme.fg2} />
            <Text style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{branching ? '分岐しています…' : '入力を修正して別案を試す'}</Text>
            <Tap accessibilityLabel="入力を修正してキャンセル" accessibilityState={{ disabled: branching }} disabled={branching}
              onPress={cancelEdit} style={{ minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' }}>
              <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg }}>キャンセル</Text>
            </Tap>
          </View>
        ) : null}
        {!search && archived ? (
          <>
            <View accessibilityRole="text" style={{ marginTop: 6, marginHorizontal: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18,
              backgroundColor: theme.surface, boxShadow: theme.elevSoft, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <AppIcon name="archive" size={18} strokeWidth={2} color={theme.fg2} />
              <Text style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg }}>アーカイブした会話です。閲覧のみできます。</Text>
            </View>
            <Tap accessibilityRole="button" accessibilityLabel={restoring ? '履歴に戻しています' : '履歴に戻す'} accessibilityState={{ disabled: restoring, busy: restoring }}
              disabled={restoring} onPress={() => void restoreArchived()}
              style={{ minHeight: 52, marginTop: 8, marginHorizontal: 12, marginBottom: 8, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 26,
                backgroundColor: theme.inv, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
                opacity: restoring ? 0.6 : 1 }}>
              {restoring ? <Spinner size={16} color={theme.invfg} /> : <AppIcon name="archive" size={19} strokeWidth={2.2} color={theme.invfg} />}
              <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.invfg }}>{restoring ? '履歴に戻しています…' : '履歴に戻す'}</Text>
            </Tap>
          </>
        ) : null}
        {!search && !archived && !writable ? (
          <View style={{ minHeight: 52, marginTop: 8, marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 26,
            backgroundColor: theme.warnbg, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <AppIcon name="flask-conical" size={16} strokeWidth={2.2} color={theme.warnfg} />
            <View style={{ flex: 1 }}>
              {text ? <TextInput accessibilityLabel="未送信のメッセージ" value={text} onChangeText={setText}
                style={{ ...fontStyle(), fontSize: 16, color: theme.warnfg }} /> : null}
              <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.warnfg }}>{`テストモード:\n送信できるのは ${TEST_PROFILE} だけです`}</Text>
            </View>
          </View>
        ) : null}
        {!search && commandHint ? (
          <View accessibilityLiveRegion="polite"
            style={{ marginTop: 6, marginHorizontal: 12, paddingLeft: 14, paddingRight: 4, borderRadius: 16, backgroundColor: theme.surface,
              boxShadow: theme.elevSoft, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AppIcon name="info" size={16} strokeWidth={2.2} color={theme.fg2} />
            <Text style={{ flex: 1, paddingVertical: 10, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{commandHint}</Text>
            <Tap accessibilityLabel="案内を閉じる" onPress={() => setCommandHint(null)}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="x" size={16} strokeWidth={2.4} color={theme.fg2} />
            </Tap>
          </View>
        ) : null}
        {writable ? (
          // Hidden while searching: the dictation hook stops the recorder and resets dictating for it.
          <View style={search ? { display: 'none' } : undefined}>
            <InputBar draft={draft} profile={profile} value={shownText}
              onChangeText={edit ? (v) => setEdit((e) => e ? { ...e, text: v } : e) : setText}
              textOnly={!!edit} locked={branching}
              placeholder={edit ? '修正した内容を送信' : `${bot.name}にメッセージ`} inputLabel={`${bot.name}にメッセージ`}
              onSend={() => {
                hapticLight();
                if (edit) void submitEdit();
                else if (slashLine) { setText(''); void runSlash(slashLine); }
                else if (running) queue.choose();
                else submit();
              }} canSend={canSend} busySend={!edit}
              running={running && !slashLine} canStop={stoppable} onStop={() => void stop()}
              onFocusChange={setComposerFocused} accentColor={accent} focusRequest={focusRequest} />
          </View>
        ) : null}
        {search ? (
          <>
            <View style={{ marginHorizontal: 12, marginTop: 6 }}>
              <FindActions actions={findActions} collapsible={hits.length > 0} />
            </View>
            <View style={{ marginHorizontal: 12, marginTop: 6, marginBottom: 8 }}>
              <FindBar
                value={query}
                onChangeText={(v) => { setQuery(v); setHit(0); }}
                countLabel={findCountLabel(query, pos + 1, hits.length)}
                countAccessibilityLabel={!query.trim() ? '検索語を入力' : hits.length ? `一致 ${pos + 1}件目、全${hits.length}件` : '一致なし'}
                onPrev={() => { if (hits.length) setHit((pos - 1 + hits.length) % hits.length); }}
                onNext={() => { if (hits.length) setHit((pos + 1) % hits.length); }}
                onSubmit={() => { if (hits.length) setHit((pos + 1) % hits.length); }}
                disabled={!hits.length}
                autoFocus
                onClose={closeSearch}
                placeholder="この会話を検索"
                accessibilityLabel="この会話を検索"
              />
            </View>
          </>
        ) : null}
      </View>

      {writable && !search && completions.length > 0 ? (
        <SlashCompletions items={completions} bottom={dockBottom + dockH} onPick={(item) => setText(slash.accept(item))} />
      ) : null}

      </Animated.View>}

      <ChatLivePanel
        viewerReady={auxiliary}
        live={live}
        profile={profile}
        botName={bot.name}
        panelTop={panelTop}
        suppressed={suppressed}
        dockSuppressed={dockSuppressed}
        canContinue={canContinue}
        onContinue={continueSend}
      />
      {connectionPill ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', zIndex: 4, top: connectionPillTop, left: 0, right: 0, alignItems: 'center' }}>
          <Tap accessibilityRole={reconnecting ? 'text' : 'button'} accessibilityLiveRegion="polite" disabled={reconnecting}
            onPress={() => navigation.navigate('Offline', { reason: auth.state === 'auth_expired' ? 'auth' : 'down' })}
            style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {reconnecting ? <Spinner size={14} /> : <AppIcon name="cloud-off" size={16} strokeWidth={2.2} color={theme.yellow} />}
            <Text style={{ fontSize: 14, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>{reconnecting ? '再接続しています…' : '接続が切れました'}</Text>
          </Tap>
        </View>
      ) : null}

      <GestureDetector gesture={headerPan}>
        <View collapsable={false} style={{ position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0, height: headerBottom }}>
          <Tap accessibilityRole="button" accessibilityLabel={search ? '検索を閉じる' : 'チームに戻る'}
            onPress={search ? closeSearch : () => { if (navigation.canGoBack()) closeConversation(); }}
            // above the title button, which grows sideways with a long name
            style={{ position: 'absolute', zIndex: 1, left: 8, top: top + 4, ...HEADER_SIDE }}>
            <AppIcon name="arrow-left" size={26} strokeWidth={2} color={theme.fg} />
          </Tap>
          <Animated.View pointerEvents={eating ? 'none' : 'box-none'} style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }, headerFade]}>
            {/* The face (drawn by the shared canvas) and the name are one button, so a near miss still lands on it. */}
            <View pointerEvents="box-none" style={{ position: 'absolute', top: layout.faceTop, left: 22, right: 22, alignItems: 'center' }}>
              <Tap accessibilityRole="button" accessibilityLabel={`${bot.name}のプロフィールを開く`} onPress={openProfile}
                style={{ minWidth: CHAT_TITLE_WIDTH, minHeight: CHAT_TITLE_HEIGHT, maxWidth: '100%', paddingTop: CHAT_FACE_HEIGHT,
                  paddingHorizontal: 14, borderRadius: 32, alignItems: 'center' }}>
                <Text numberOfLines={1} style={{ fontSize: 18, ...fontStyle('800'), lineHeight: CHAT_NAME_HEIGHT, color: theme.fg }}>{bot.name}</Text>
              </Tap>
            </View>
            <View pointerEvents="box-none" style={{ position: 'absolute', top: layout.subTop, left: 12, right: 12, alignItems: 'center' }}>
              <Tap accessibilityRole="button"
                accessibilityLabel={`${conversationTitle}。使用率${displayUsage ? `${displayUsage.estimated ? '約' : ''}${displayUsage.percent}%${displayUsage.percent >= 90 ? '、ほぼ上限' : displayUsage.percent >= 70 ? '、残りわずか' : ''}` : '未取得'}。${modelLabel ? `モデル ${modelLabel}。` : ''}この会話の設定を開く`}
                onPress={() => setContextOpen(true)}
                style={{ minHeight: CHAT_SUB_TARGET, paddingBottom: CHAT_SUB_TARGET - CHAT_SUB_ROW, maxWidth: '100%', paddingHorizontal: 12, borderRadius: 17,
                  flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <ContextIndicator usage={displayUsage} inline />
                <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.fg2 }}>{conversationTitle}</Text>
                {modelLabel ? (
                  <>
                    <View style={{ width: 1.5, height: 14, backgroundColor: mix(theme.fg2, pageBg, 0.4) }} />
                    <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('500', true), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{modelLabel}</Text>
                  </>
                ) : null}
              </Tap>
            </View>
          </Animated.View>
          <View style={{ position: 'absolute', right: 8, top: top + 4, width: 44, height: 44 }}>
            <Tap accessibilityRole="button" accessibilityLabel={sideBadge ? '会話の一覧を開く、他の会話に未読または実行中があります' : '会話の一覧を開く'} accessibilityState={{ expanded: sidebarOpen }}
              onPress={onOpenSidebar} style={HEADER_SIDE}>
              <AppIcon name="menu-2" size={25} strokeWidth={2} color={theme.fg} />
            </Tap>
            {sideBadge ? <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={{ position: 'absolute', top: 7, right: 7, width: 11, height: 11, borderRadius: 5.5, backgroundColor: theme.warn, borderWidth: 2, borderColor: pageBg }} /> : null}
          </View>
        </View>
      </GestureDetector>

      {(auxiliary || contextOpen || draft.menu || pastOpen || selectedTool || selection || modelChoiceOpen) && <>
      <ContextSheet limits={limits} visible={contextOpen} onClose={() => setContextOpen(false)} usage={displayUsage}
        breakdown={breakdown} loading={contextLoading} sessionId={contextSession}
        running={running} offline={!online} compacting={compacting} onCompact={() => compact()}
        title={conversationTitle} subtitle={bot.name} model={modelLabel} reasoning={reasoningLabel} accentColor={look.color}
        onChangeModel={writable ? changeModelFromSheet : undefined}
        onChangeReasoning={writable && online && (isMain || !!contextSession) ? changeReasoningFromSheet : undefined}
        onSearchInConversation={openSearchFromSheet} />
      <AttachMenu anchor={draft.anchor} visible={draft.menu && !edit && !search} bottom={dockBottom + dockH - 2}
        onClose={draft.closeMenu} onPick={(src) => void draft.pick(src)}
        onCommand={() => {
          setFocusRequest((n) => n + 1);
          if (!text.trim()) {
            setCommandHint(null);
            setText('/');
          } else if (text.trimStart().startsWith('/')) {
            setCommandHint(null);
          } else {
            setCommandHint('コマンドは入力欄の先頭に「/」で入力します。入力中の下書きはそのまま残しています。');
          }
        }} />
      <PastRequestsSheet visible={pastOpen} sessionId={pastSessionId} profile={profile} initialQuery={query}
        onClose={() => setPastOpen(false)} onJump={jumpPast} />
      <ToolDetailSheet tool={selectedTool} onClose={() => setSelectedTool(null)} />

      <BottomSheet visible={!!selection} title="発言の操作" onClose={() => setSelection(null)}>
        {selection && ([{
          title: '修正して再送', icon: 'square-pen', reason: editRowReason,
          run: () => {
            if (!selection.target || selection.target.editText == null) return;
            setEdit({ target: selection.target, text: selection.target.editText, previous: textRef.current, revision: selection.revision ?? null });
            setSelection(null);
          },
        }, {
          title: 'この発言で分岐', icon: 'message-circle', reason: branchRowReason,
          run: () => void branchFrom(selection),
        }, {
          title: 'コピー', icon: 'copy', reason: null as string | null,
          run: () => { void copy(selection.item.text); setSelection(null); },
        }] as const).map(({ title, icon, reason, run }) => (
          <PressableRow key={title} accessibilityLabel={title} accessibilityHint={reason ?? undefined} accessibilityState={{ disabled: !!reason }}
            disabled={!!reason} onPress={run} style={{ minHeight: 56, paddingHorizontal: 18, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <AppIcon name={icon} size={19} color={reason ? theme.fg2 : theme.fg} />
            <View style={{ flex: 1 }}>
              <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: reason ? theme.fg2 : theme.fg }}>{title}</Text>
              {reason ? <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{reason}</Text> : null}
            </View>
          </PressableRow>
        ))}
      </BottomSheet>

      <BottomSheet visible={modelChoiceOpen} title="モデルを変更" onClose={() => setModelChoiceOpen(false)}>
        {([{
          title: 'この会話だけ', icon: 'message-circle', hint: 'この会話のモデルを変更します',
          run: () => { setModelChoiceOpen(false); openSessionModelPicker(); },
        }, {
          title: 'エージェントの既定モデル', icon: 'bot', hint: '新しい会話から使われます',
          run: () => { setModelChoiceOpen(false); navigation.navigate('ModelPicker', { scope: 'bot', profile, chat: chatPickerParams().chat }); },
        }] as const).map(({ title, icon, hint, run }) => (
          <PressableRow key={title} accessibilityLabel={title} accessibilityHint={hint} onPress={run}
            style={{ minHeight: 56, paddingHorizontal: 18, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <AppIcon name={icon} size={19} color={theme.fg} />
            <View style={{ flex: 1 }}>
              <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{title}</Text>
              <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>{hint}</Text>
            </View>
          </PressableRow>
        ))}
      </BottomSheet>

      </>}

      <VaultPromptSheet prompt={vaultPrompt} onAnswer={answerVaultPrompt} />
      {cardMotions.map((m) => (
        <ChatCardMotion key={m.id} item={m} onOpen={openMouth} onLand={landCard} onDone={finishCard} />
      ))}
      {toastNode}
    </View></ArtifactHost>
  );
}
