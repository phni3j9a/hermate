// The conversation list drawer (#156 / #229 design): a paper sheet from the right with the Agent, the inline
// search (「このエージェントの会話を検索」+ in-conversation shortcut), the fixed main chat, side chats (unread dot,
// running spinner, draft / queued markers, an always-visible ... menu with rename / archive / restore / delete),
// a collapsible archive, and the ink 「新しいサイドチャット」 button. Mirrors the mock's #side; opened only from the
// header's list button (no edge swipe) and dragged right to close.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import AnimatedDrawer, { useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, FloatingPopover, PillButton, SPRING_SHEET, Spinner, Tap,
  useKeyboardHeight, type FloatingPopoverProps,
} from '../../components';
import { useAuthState } from '../../hermes/client-context';
import type { BotsLocalState } from '../../hermes/bots/local-state';
import { unreadCount } from '../../hermes/bots/local-state';
import { stripPreviewMarkdown } from '../../hermes/bots/roster';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useChatSearch } from '../chat/hooks/useChatSearch';
import { useSessions } from '../chat/hooks/useSessions';
import { relativeTime, type SessionSummary } from '../chat/logic/history';
import { sideRowMeta } from '../chat/logic/chat-shell';
import {
  ChatDialog, ChatIcon, DialogAction, DialogBody, HistoryFooter, PopRow, RoundRow, useSettled,
} from '../chat/parts';
import { InlineNotice } from '../chat/thread/ChatBanner';
import { friendlyError } from '../chat/thread/format';
import { BotAvatar } from './BotAvatar';
import type { Who } from './chat-parts';
import { conversationDraftKey, sideChatRows, type AgentConversation } from './conversation';
import { mergeSideSearch, sideChatPreview, sideChatTitle, sideRowUnread, type SideSearchHit } from './sidebar-logic';
import { drafts } from '../../storage/drafts-store';

/** The active side-chat list from the shell's useSessions({ archived: false, profile }). */
export interface SidebarSessions {
  rows: SessionSummary[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  rename: (id: string, title: string) => Promise<boolean>;
  setArchived: (id: string, value: boolean) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
}

export interface AgentSidebarProps {
  visible: boolean;
  onClose: () => void;
  profile: string;
  /** The Agent shown in the header (from useBot(profile)). */
  bot: Who;
  /** The open conversation, highlighted in the list. */
  conversation: AgentConversation;
  /** Whether the open conversation is the read-only archived view. */
  archived: boolean;
  /** Canonical session ids of the Agent, never listed as side chats. */
  canonical: readonly string[];
  sessions: SidebarSessions;
  /** `sessions.rows` with canonical ids and cron runs removed. */
  sideRows: SessionSummary[];
  local: BotsLocalState;
  onOpenMain: (searchQuery?: string) => void;
  /** Open a side chat; `readOnly` opens the archived (read-only) view; `searchQuery` opens its in-conversation search. */
  onOpenSession: (storedSessionId: string, readOnly?: boolean, searchQuery?: string) => void;
  onNewDraft: () => void;
  onSearchInConversation: (query?: string) => void;
  /** A mutation succeeded for this stored session id; the shell leaves it for main when it is still open. */
  onSessionGone: (storedSessionId: string) => void;
  /** An archived side chat was restored; the shell reopens it writable when it is still the current conversation. */
  onArchivedRestored: (storedSessionId: string) => Promise<void> | void;
  /** Titles currently loaded in the archive list, for unique branch names. */
  onArchivedTitles: (titles: readonly string[]) => void;
  /** Queued reservations in the open conversation (shown as 予約 N件 on its row). */
  queueCount?: number;
  /** The open conversation is running (shown on its row even before the session list catches up). */
  activeRunning?: boolean;
}

type Box = NonNullable<FloatingPopoverProps['anchor']>;
interface RowActionSpec { name: string; label: string; run: (row: SessionSummary) => void }
type Menu = { open: boolean; row: SessionSummary | null; anchor?: Box };

export function AgentSidebar(props: AgentSidebarProps) {
  const { visible } = props;
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);
  const live = useRef(visible);
  live.current = visible;
  const unmount = () => { if (!live.current) setMounted(false); };
  useEffect(() => {
    if (visible) setMounted(true);
    if (visible || mounted) progress.value = withSpring(visible ? 1 : 0, { ...SPRING_SHEET, overshootClamping: true }, (done) => {
      if (done && !visible) scheduleOnRN(unmount);
    });
  }, [visible, mounted, progress]);
  // the list, the search hook and the archive subscription live only while the drawer is open
  return mounted ? <Drawer {...props} progress={progress} /> : null;
}

function draftFor(key: string): boolean {
  return !!drafts.open(key).read()?.text?.trim();
}

function Drawer({
  visible, onClose, profile, bot, conversation, archived, canonical, sessions, sideRows, local, onOpenMain,
  onOpenSession, onNewDraft, onSearchInConversation, onSessionGone, onArchivedRestored, onArchivedTitles,
  queueCount = 0, activeRunning = false, progress,
}: AgentSidebarProps & { progress: SharedValue<number> }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const width = Math.min(344, Math.round(win.width * 0.88));
  const keyboard = useKeyboardHeight();
  const search = useChatSearch(profile);
  const q = search.query.trim();
  const connected = search.connected;
  const start = useSharedValue(0);
  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - progress.value) * (width + 24) }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.value }));

  // The archive loads with the drawer so the fold can show its count; rows refresh on the same events as the list.
  const archive = useSessions({ archived: true, profile });
  const archivedRows = useMemo(() => sideChatRows(archive.rows, canonical), [archive.rows, canonical]);
  useEffect(() => {
    onArchivedTitles(archivedRows.map((r) => r.title));
  }, [archivedRows, onArchivedTitles]);

  const [archiveOpen, setArchiveOpen] = useState(archived);
  const [menu, setMenu] = useState<Menu>({ open: false, row: null });
  const [renaming, setRenaming] = useState<SessionSummary | null>(null);
  const [searchFocus, setSearchFocus] = useState(false);
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState<SessionSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const currentId = conversation.kind === 'session' ? conversation.storedSessionId : undefined;
  const currentArchivedId = archived ? currentId : undefined;

  const pan = usePanGesture({
    enabled: visible && !menu.open && !renaming && !deleting,
    activeOffsetX: 12,
    failOffsetY: [-10, 10],
    onActivate: () => { 'worklet'; start.value = progress.value; },
    onUpdate: (e) => {
      'worklet';
      progress.value = Math.min(1, Math.max(0, start.value - e.translationX / (width + 24)));
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && (progress.value < 0.65 || e.velocityX > 800)) scheduleOnRN(onClose);
      else if (visible) progress.value = withSpring(1, SPRING_SHEET);
    },
  });

  const closeMenu = () => setMenu((m) => ({ ...m, open: false }));
  const askRename = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    setDraft(sideChatTitle(row));
    setRenaming(row);
  };
  const saveName = () => {
    const title = draft.trim();
    if (!renaming || !title) return;
    if (title !== sideChatTitle(renaming)) void sessions.rename(renaming.id, title);
    setRenaming(null);
  };
  const archiveRow = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    void sessions.setArchived(row.id, true);
    AccessibilityInfo.announceForAccessibility('アーカイブしました');
  };
  const askDelete = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    setDeleting(row);
  };
  const confirmDelete = () => {
    const row = deleting;
    setDeleting(null);
    if (!row) return;
    void sessions.remove(row.id);
  };

  // a write that failed: a short line above the foot
  useEffect(() => {
    if (!sessions.error || !sideRows.length) return;
    setNotice(friendlyError(sessions.error));
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [sessions.error, sideRows.length]);

  const hits = useMemo(() => (q ? mergeSideSearch(sideRows, search.results, canonical, q) : []),
    [q, sideRows, search.results, canonical]);
  const activeActions: RowActionSpec[] = [
    { name: 'rename', label: '名前を変更', run: askRename },
    { name: 'archive', label: 'アーカイブ', run: archiveRow },
    { name: 'delete', label: '削除', run: askDelete },
  ];

  // close first, then go: the drawer slides out over the screen being shown
  const go = (to: () => void) => () => {
    onClose();
    to();
  };
  const openArchived = (id: string) => {
    onClose();
    onOpenSession(id, true);
  };
  const openHit = (hit: SideSearchHit) => {
    const to = hit.main ? () => onOpenMain(q) : () => onOpenSession(hit.row.id, hit.archived, q);
    go(to)();
  };

  const mainKey = conversationDraftKey({ kind: 'main', profile });
  const mainCurrent = conversation.kind === 'main' && !archived;
  const mainDraft = draftFor(mainKey);
  const mainQueued = mainCurrent ? queueCount : 0;
  const mainRunning = mainCurrent ? activeRunning : false;
  const mainUnread = !mainCurrent && !!bot.row && unreadCount({ seen: local.seen }, bot.row) > 0;
  const mainPreview = stripPreviewMarkdown(bot.row?.canonical_session?.preview ?? '') || 'まだ会話はありません';
  const mainMeta = sideRowMeta({
    preview: mainPreview, draft: mainDraft, queued: mainQueued, running: mainRunning, unread: mainUnread,
    time: '', current: mainCurrent,
  });

  const draftRow = conversation.kind === 'draft' ? {
    key: `draft:${conversation.draftId}`,
    text: drafts.open(conversationDraftKey(conversation)).read()?.text?.trim() ?? '',
  } : null;

  const sideEmpty = (() => {
    if (draftRow || sideRows.length) return null;
    if (sessions.error)
      return (
        <View style={{ alignItems: 'center', paddingVertical: 18, paddingHorizontal: 16, gap: 8 }}>
          <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg2, textAlign: 'center' }}>
            サイドチャットを読み込めませんでした
          </Text>
          <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void sessions.refresh()} />
        </View>
      );
    if (!connected)
      return (
        <Text style={{ paddingVertical: 18, paddingHorizontal: 16, textAlign: 'center', ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {'サーバーにつながると、\nここに並びます。'}
        </Text>
      );
    if (sessions.loading)
      return (
        <View accessible accessibilityLabel="サイドチャットを読み込んでいます" style={{ height: 64, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={20} />
        </View>
      );
    return (
      <Text style={{ paddingVertical: 18, paddingHorizontal: 16, textAlign: 'center', ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
        サイドチャットはまだありません
      </Text>
    );
  })();

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <AnimatedDrawer.View style={[StyleSheet.absoluteFill, scrimStyle]}>
          <Pressable accessibilityRole="button" accessibilityLabel="サイドバーを閉じて会話に戻る" onPress={onClose}
            style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
        </AnimatedDrawer.View>

        <GestureDetector gesture={pan}>
          <AnimatedDrawer.View
            accessibilityViewIsModal
            accessibilityLabel="会話の一覧"
            style={[{
              position: 'absolute',
              right: 0,
              top: 0,
              bottom: 0,
              width,
              paddingTop: insets.top + 6,
              paddingLeft: 20,
              paddingRight: 16,
              borderTopLeftRadius: 34,
              borderBottomLeftRadius: 34,
              backgroundColor: theme.surface,
              boxShadow: theme.elev2,
            }, panelStyle]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <BotAvatar row={bot.row} meta={bot.meta} size={44} box={34} />
              <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 21, ...fontStyle('700'), lineHeight: 29, color: theme.fg }}>
                {bot.name}
              </Text>
              <Tap accessibilityRole="button" accessibilityLabel="閉じて会話に戻る" onPress={onClose}
                style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
                <AppIcon name="x" size={24} strokeWidth={2} color={theme.fg} />
              </Tap>
            </View>

            <View style={{
              minHeight: 50, borderRadius: 25, backgroundColor: theme.fill, paddingLeft: 14, paddingRight: search.query ? 0 : 14,
              flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 8,
              boxShadow: searchFocus ? `0 0 0 2.5px ${theme.fg}` : undefined,
            }}>
              <AppIcon name="search" size={20} strokeWidth={2.2} color={theme.fg2} />
              <TextInput
                value={search.query}
                onChangeText={search.setQuery}
                onFocus={() => setSearchFocus(true)}
                onBlur={() => setSearchFocus(false)}
                placeholder="このエージェントの会話を検索"
                placeholderTextColor={theme.fg2}
                accessibilityLabel="このエージェントの会話を検索"
                returnKeyType="search"
                cursorColor={theme.fg}
                selectionColor={theme.badge}
                style={{ flex: 1, minWidth: 0, height: 50, paddingVertical: 0, paddingHorizontal: 0, ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }}
              />
              {search.query ? (
                <Tap accessibilityLabel="検索を消す" onPress={() => search.setQuery('')}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <AppIcon name="x" size={18} strokeWidth={2.2} color={theme.fg2} />
                </Tap>
              ) : null}
            </View>

            <ScrollView
              style={{ flex: 1 }}
              accessibilityLabel={q ? '検索結果' : 'チャット一覧'}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 12 }}
            >
              {q ? (
                <>
                  {conversation.kind !== 'draft' ? (
                    <RoundRow radius={16} accessibilityRole="button" accessibilityLabel={`この会話内で「${q}」を検索`}
                      onPress={go(() => onSearchInConversation(q))}
                      style={{ minHeight: 48, paddingHorizontal: 10, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                      <ChatIcon name="text-search" size={19} strokeWidth={2} color={theme.fg2} />
                      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 22, ...fontStyle('600'), color: theme.fg }}>
                        {`この会話内で「${q}」を検索`}
                      </Text>
                      <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                    </RoundRow>
                  ) : null}
                  <SearchResults query={q} hits={hits} loading={search.loading} error={search.error} connected={connected} profile={profile}
                    mainCurrent={conversation.kind === 'main' && !archived}
                    mainRow={{ preview: mainPreview, draft: mainDraft, queued: mainQueued, running: mainRunning, current: conversation.kind === 'main' && !archived }}
                    onRetry={search.retry} onOpen={openHit} />
                </>
              ) : (
                <>
                  <MainRow current={mainCurrent} meta={mainMeta} onPress={go(onOpenMain)} />
                  <SectionHeading>サイドチャット</SectionHeading>
                  {draftRow ? (
                    <ThreadRow
                      title="新しいサイドチャット"
                      meta={sideRowMeta({ preview: draftRow.text || 'まだ会話はありません', draft: !!draftRow.text, running: activeRunning, current: true })}
                      current
                      accessibilityLabel={['新しいサイドチャット', draftRow.text ? '下書き' : 'まだ会話はありません', '現在表示中'].join('、')}
                      onPress={onClose}
                    />
                  ) : null}
                  {sideRows.map((row) => {
                    const current = row.id === currentId && !archived;
                    const running = current ? (activeRunning || row.running) : row.running;
                    const draftMark = draftFor(conversationDraftKey({ kind: 'session', profile, storedSessionId: row.id }));
                    const queued = current ? queueCount : 0;
                    const unread = sideRowUnread(local, profile, row, currentId);
                    return (
                      <SideRow
                        key={row.id}
                        row={row}
                        profile={profile}
                        current={current}
                        running={running}
                        queued={queued}
                        draft={draftMark}
                        unread={unread}
                        onPress={go(() => onOpenSession(row.id, row.archived === true))}
                        onMenu={(anchor) => setMenu({ open: true, row, anchor })}
                        actions={activeActions}
                      />
                    );
                  })}
                  {sideEmpty}
                  {sessions.hasMore ? (
                    <HistoryFooter loading={sessions.loading} loadingMore={sessions.loadingMore} loadMore={sessions.loadMore} />
                  ) : null}
                  <ArchiveToggle open={archiveOpen} count={archivedRows.length} onPress={() => setArchiveOpen((v) => !v)} />
                  {archiveOpen ? (
                    <ArchivedSection
                      profile={profile}
                      archive={archive}
                      rows={archivedRows}
                      currentId={currentArchivedId}
                      onOpen={openArchived}
                      onRestored={onArchivedRestored}
                      onSessionGone={onSessionGone}
                    />
                  ) : null}
                </>
              )}
            </ScrollView>

            {notice && !q ? (
              <View style={{ paddingBottom: 8 }}>
                <InlineNotice message={notice} onDismiss={() => setNotice(null)} />
              </View>
            ) : null}

            <View style={{ paddingTop: 10, paddingBottom: keyboard ? keyboard + 8 : 16 + insets.bottom }}>
              <Tap
                accessibilityRole="button"
                accessibilityLabel="新しいサイドチャット"
                onPress={go(onNewDraft)}
                style={{ minHeight: 52, borderRadius: 26, backgroundColor: theme.inv, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 }}
              >
                <AppIcon name="plus" size={20} strokeWidth={2.4} color={theme.invfg} />
                <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.invfg }}>新しいサイドチャット</Text>
              </Tap>
            </View>

            <FloatingPopover visible={menu.open} onClose={closeMenu} anchor={menu.anchor} align="right" width={212}
              accessibilityLabel="サイドチャットの操作">
              <View style={{ padding: 6 }}>
                {menu.row ? (
                  <>
                    <PopRow icon="pencil" label="名前を変更" onPress={() => askRename(menu.row!)} />
                    <PopRow icon="archive" label="アーカイブ" onPress={() => archiveRow(menu.row!)} />
                    <PopRow icon="trash-2" iconColor={theme.red} label="削除" onPress={() => askDelete(menu.row!)} />
                  </>
                ) : null}
              </View>
            </FloatingPopover>
          </AnimatedDrawer.View>
        </GestureDetector>

        <ChatDialog visible={!!renaming} onClose={() => setRenaming(null)} title="会話の名前を変える">
          <TextInput
            value={draft}
            onChangeText={setDraft}
            autoFocus
            selectTextOnFocus
            maxLength={120}
            returnKeyType="done"
            onSubmitEditing={saveName}
            accessibilityLabel="会話の名前"
            placeholder="会話の名前"
            placeholderTextColor={theme.fg2}
            cursorColor={theme.fg}
            selectionColor={theme.badge}
            style={{ marginTop: 6, height: 52, paddingHorizontal: 16, paddingVertical: 0, borderRadius: 18, backgroundColor: theme.fill,
              ...fontStyle('400'), fontSize: 16, lineHeight: 24, color: theme.fg }}
          />
          <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
            <DialogAction label="キャンセル" onPress={() => setRenaming(null)} />
            <DialogAction label="保存" tone="primary" disabled={!draft.trim()} onPress={saveName} />
          </View>
        </ChatDialog>

        <ChatDialog visible={!!deleting} onClose={() => setDeleting(null)} title="この会話を削除しますか？" alert>
          <DialogBody>{'サーバーから完全に削除します。\n元に戻せません。'}</DialogBody>
          <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
            <DialogAction label="キャンセル" onPress={() => setDeleting(null)} />
            <DialogAction label="削除する" icon="trash-2" tone="danger" onPress={confirmDelete} />
          </View>
        </ChatDialog>
      </GestureHandlerRootView>
    </Modal>
  );
}

function SectionHeading({ children, count }: { children: string; count?: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 42, paddingTop: 12, paddingBottom: 4, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text accessibilityRole="header" style={{ flex: 1, fontSize: 16, lineHeight: 22, ...fontStyle('700'), color: theme.fg }}>{children}</Text>
      {count !== undefined ? (
        <Text style={{ fontSize: 13, lineHeight: 20, ...fontStyle('700'), ...TABULAR_NUMS, color: theme.fg2 }}>{count}</Text>
      ) : null}
    </View>
  );
}

interface ThreadRowProps {
  title: string;
  meta: ReturnType<typeof sideRowMeta>;
  current?: boolean;
  pinned?: boolean;
  accessibilityLabel: string;
  accessibilityHint?: string;
  accessibilityActions?: { name: string; label: string }[];
  onAccessibilityAction?: (name: string) => void;
  onPress: () => void;
  onLongPress?: () => void;
  onMenu?: () => void;
  menuLabel?: string;
  menuDisabled?: boolean;
}

function ThreadRow({
  title, meta, current, pinned, accessibilityLabel, accessibilityHint, accessibilityActions, onAccessibilityAction,
  onPress, onLongPress, onMenu, menuLabel, menuDisabled,
}: ThreadRowProps) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 66 }}>
      <RoundRow
        radius={18}
        base={current ? theme.fill : undefined}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ selected: !!current }}
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={(e) => onAccessibilityAction?.(e.nativeEvent.actionName)}
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={400}
        style={{ flex: 1, minWidth: 0, minHeight: 66, paddingVertical: 7, paddingHorizontal: 10, borderRadius: 18,
          flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontSize: 16, lineHeight: 22, ...fontStyle('700'), color: theme.fg }}>{title}</Text>
          {meta.draft || meta.preview || meta.time ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
              {meta.draft ? (
                <Text numberOfLines={1} style={{ fontSize: 14, lineHeight: 20, ...fontStyle('800'), color: theme.warn }}>下書き</Text>
              ) : null}
              {meta.preview ? (
                <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, fontSize: 14, lineHeight: 20, ...fontStyle(), color: theme.fg2 }}>
                  {meta.preview}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
        {meta.running ? (
          <View accessible accessibilityLabel="実行中"><Spinner size={17} /></View>
        ) : meta.unread ? (
          <View accessible accessibilityLabel="未読" style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: theme.warn, flexShrink: 0 }} />
        ) : meta.time ? (
          <Text numberOfLines={1} style={{ flexShrink: 0, fontSize: 13, lineHeight: 20, ...fontStyle(), ...TABULAR_NUMS, color: theme.fg2 }}>{meta.time}</Text>
        ) : null}
      </RoundRow>
      {pinned ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="pin" size={19} strokeWidth={2} color={theme.fg2} />
        </View>
      ) : onMenu ? (
        <Tap accessibilityRole="button" accessibilityLabel={menuLabel ?? `${title}の操作`} accessibilityState={{ disabled: !!menuDisabled }}
          disabled={menuDisabled} onPress={onMenu}
          style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: menuDisabled ? 0.4 : 1 }}>
          <AppIcon name="ellipsis" size={22} strokeWidth={2} color={theme.fg2} />
        </Tap>
      ) : <View style={{ width: 44 }} />}
    </View>
  );
}

function MainRow({ current, meta, onPress }: {
  current: boolean; meta: ReturnType<typeof sideRowMeta>; onPress: () => void;
}) {
  const label = ['メインチャット', current ? '現在表示中' : '', meta.draft ? '下書き' : '', meta.preview, meta.running ? '実行中' : '', meta.unread ? '未読' : '', meta.time]
    .filter(Boolean).join('、');
  return (
    <ThreadRow title="メインチャット" meta={meta} current={current} pinned
      accessibilityLabel={label} onPress={onPress} />
  );
}

function SideRow({ row, profile, current, running, unread, archived, queued, draft, badge, onPress, onMenu, actions }: {
  row: SessionSummary;
  profile: string;
  current?: boolean;
  running?: boolean;
  unread?: boolean;
  archived?: boolean;
  queued?: number;
  draft?: boolean;
  /** Show the small アーカイブ label (search results can mix archived and active chats). */
  badge?: boolean;
  onPress: () => void;
  onMenu?: (anchor: Box) => void;
  actions?: RowActionSpec[];
}) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const title = sideChatTitle(row);
  const preview = sideChatPreview(row) || (row.messageCount === 0 ? 'まだ会話はありません' : '');
  const time = relativeTime(row.lastActive);
  const hasDraft = draft ?? draftFor(conversationDraftKey({ kind: 'session', profile, storedSessionId: row.id }));
  const meta = sideRowMeta({ preview, draft: hasDraft, queued, running, unread, time, current });
  const openMenu = () => ref.current?.measureInWindow((x, y, width, height) => onMenu?.({ x, y, width, height }));
  const label = [title, badge ? 'アーカイブ済み' : '', current ? '現在表示中' : '', meta.draft ? '下書き' : '',
    meta.preview, meta.unread ? '未読' : '', meta.running ? '実行中' : '', meta.time]
    .filter(Boolean).join('、');
  return (
    <View ref={ref} collapsable={false}>
      <ThreadRow
        title={badge ? `${title}（アーカイブ）` : title}
        meta={meta}
        current={current}
        accessibilityLabel={label}
        accessibilityHint={onMenu ? '長押しでも操作メニューを開きます' : undefined}
        accessibilityActions={actions?.map(({ name, label: actionLabel }) => ({ name, label: actionLabel }))}
        onAccessibilityAction={(name) => actions?.find((a) => a.name === name)?.run(row)}
        onPress={onPress}
        onLongPress={onMenu ? openMenu : undefined}
        onMenu={onMenu ? openMenu : undefined}
        menuLabel={`${title}の操作`}
      />
    </View>
  );
}

function SearchResults({ query, hits, loading, error, connected, profile, mainCurrent, mainRow, onRetry, onOpen }: {
  query: string;
  hits: SideSearchHit[];
  loading: boolean;
  error: string | null;
  connected: boolean;
  profile: string;
  mainCurrent: boolean;
  mainRow: { preview: string; draft: boolean; queued: number; running: boolean; current: boolean };
  onRetry: () => void;
  onOpen: (hit: SideSearchHit) => void;
}) {
  const { theme } = useTheme();
  const note = !connected ? 'サーバー未接続のため、読み込み済みのサイドチャットだけを検索しています。'
    : error ? friendlyError(error) : null;
  return (
    <View>
      <SectionHeading count={loading ? undefined : `${hits.length}件`}>
        {loading && !hits.length ? '検索しています…' : '検索結果'}
      </SectionHeading>
      {note ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ flex: 1, ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>{note}</Text>
          {connected && error ? (
            <Tap accessibilityLabel="検索を再試行" onPress={onRetry} style={{ height: 36, paddingHorizontal: 10, justifyContent: 'center' }}>
              <Text style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 18, color: theme.blue }}>再試行</Text>
            </Tap>
          ) : null}
        </View>
      ) : null}
      {hits.map((hit) => hit.main
        ? <MainRow key="main" current={mainCurrent}
            meta={sideRowMeta({ ...mainRow, current: mainCurrent })} onPress={() => onOpen(hit)} />
        : <SideRow key={`side:${hit.row.id}`} row={hit.row} profile={profile} current={false} archived={hit.archived}
            running={hit.row.running} badge={hit.archived} onPress={() => onOpen(hit)} />)}
      {!hits.length && !loading ? (
        <Text style={{ paddingVertical: 22, paddingHorizontal: 16, textAlign: 'center', ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
          {`「${query}」は見つかりませんでした`}
        </Text>
      ) : null}
    </View>
  );
}

function ArchiveToggle({ open, count, onPress }: { open: boolean; count: number; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={`アーカイブ、${count}件${open ? 'を閉じる' : 'を開く'}`}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={{ minHeight: 48, marginTop: 4, paddingHorizontal: 8, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, ...fontStyle('700'), color: theme.fg }}>アーカイブ</Text>
      <Text style={{ fontSize: 14, lineHeight: 20, ...fontStyle('700'), ...TABULAR_NUMS, color: theme.fg2 }}>{count}</Text>
      <AppIcon name={open ? 'chevron-down' : 'chevron-right'} size={17} strokeWidth={2.6} color={theme.fg2} />
    </Tap>
  );
}

/** Mounted only while the archive section is expanded; its session rows come from the drawer's archive hook. */
function ArchivedSection({ profile, archive, rows, currentId, onOpen, onRestored, onSessionGone }: {
  profile: string;
  archive: SidebarSessions;
  rows: SessionSummary[];
  currentId?: string;
  onOpen: (storedSessionId: string) => void;
  onRestored: (storedSessionId: string) => Promise<void> | void;
  onSessionGone: (storedSessionId: string) => void;
}) {
  const { theme } = useTheme();
  const settled = useSettled(archive.loading);
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const [menu, setMenu] = useState<Menu>({ open: false, row: null });
  const [deleting, setDeleting] = useState<SessionSummary | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    if (!archive.error) setDismissed(null);
  }, [archive.error]);

  const closeMenu = () => setMenu((m) => ({ ...m, open: false }));
  const restore = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    AccessibilityInfo.announceForAccessibility('履歴に戻しました');
    void archive.setArchived(row.id, false).then((ok) => { if (ok) void onRestored(row.id); });
  };
  const askDelete = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    setDeleting(row);
  };
  const confirmDelete = () => {
    const row = deleting;
    setDeleting(null);
    if (!row) return;
    void archive.remove(row.id).then((ok) => { if (ok) onSessionGone(row.id); });
  };

  const actions: RowActionSpec[] = [
    { name: 'restore', label: '履歴に戻す', run: restore },
    { name: 'delete', label: '削除', run: askDelete },
  ];
  const failure = archive.error && rows.length && archive.error !== dismissed ? friendlyError(archive.error) : null;

  if (!rows.length) {
    if (archive.error)
      return (
        <View style={{ alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, gap: 8 }}>
          <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg2, textAlign: 'center' }}>
            アーカイブを読み込めませんでした
          </Text>
          <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void archive.refresh()} />
        </View>
      );
    if (!connected)
      return (
        <Text style={{ paddingVertical: 16, paddingHorizontal: 16, textAlign: 'center', ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {'サーバーにつながると、\nここに並びます。'}
        </Text>
      );
    if (!settled)
      return (
        <View accessible accessibilityLabel="アーカイブを読み込んでいます" style={{ height: 56, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={18} />
        </View>
      );
    return (
      <Text style={{ paddingVertical: 16, paddingHorizontal: 16, textAlign: 'center', ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
        アーカイブはありません
      </Text>
    );
  }

  return (
    <View style={{ paddingBottom: 4 }}>
      {rows.map((row) => (
        <SideRow key={row.id} row={row} profile={profile} archived current={row.id === currentId}
          onPress={() => onOpen(row.id)}
          onMenu={(anchor) => setMenu({ open: true, row, anchor })} actions={actions} />
      ))}
      {archive.hasMore ? <HistoryFooter loading={archive.loading} loadingMore={archive.loadingMore} loadMore={archive.loadMore} /> : null}
      {failure ? <InlineNotice message={failure} onDismiss={() => setDismissed(archive.error)} /> : null}
      <FloatingPopover visible={menu.open} onClose={closeMenu} anchor={menu.anchor} align="right" width={204}
        accessibilityLabel="アーカイブ済みサイドチャットの操作">
        <View style={{ padding: 6 }}>
          {menu.row ? (
            <>
              <PopRow icon="archive-restore" label="履歴に戻す" onPress={() => restore(menu.row!)} />
              <PopRow icon="trash-2" iconColor={theme.red} label="削除" onPress={() => askDelete(menu.row!)} />
            </>
          ) : null}
        </View>
      </FloatingPopover>
      <ChatDialog visible={!!deleting} onClose={() => setDeleting(null)} title="この会話を削除しますか？" alert>
        <DialogBody>{'サーバーから完全に削除します。\n元に戻せません。'}</DialogBody>
        <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
          <DialogAction label="キャンセル" onPress={() => setDeleting(null)} />
          <DialogAction label="削除する" icon="trash-2" tone="danger" onPress={confirmDelete} />
        </View>
      </ChatDialog>
    </View>
  );
}
