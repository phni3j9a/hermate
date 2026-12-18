// The Bot Chat right sidebar (#156): the Agent's header, the main chat, its side chats (pin icon, unread dot, running
// spinner, long-press menu for pin / rename / archive / delete), a collapsible archive (lazy-loaded with restore /
// delete), and a bottom search field whose local title/preview filter merges with the server's session search (with
// an action row to search the open conversation), beside the new side-chat button. Mirrors the side drawer's Modal
// + Reanimated spring, anchored on the right and dragged right to close; no edge swipe opens it (the left edge is
// the back gesture).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import AnimatedDrawer, { useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, FloatingPopover, HeaderCircleButton, PillButton, SPRING_SHEET, Spinner, StatusDot, Tap,
  useKeyboardHeight, type FloatingPopoverProps,
} from '../../components';
import { useAuthState } from '../../hermes/client-context';
import type { BotsLocalState } from '../../hermes/bots/local-state';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useChatSearch } from '../chat/hooks/useChatSearch';
import { useSessions } from '../chat/hooks/useSessions';
import { relativeTime, sessionTitle, type SessionSummary } from '../chat/logic/history';
import { ChatDialog, ChatIcon, DialogAction, DialogBody, HistoryFooter, PopRow, RoundRow, useSettled } from '../chat/parts';
import { InlineNotice } from '../chat/thread/ChatBanner';
import { friendlyError } from '../chat/thread/format';
import { BotAvatar } from './BotAvatar';
import type { Who } from './chat-parts';
import { sideChatRows, type AgentConversation } from './conversation';
import { mergeSideSearch, pinAction, sideChatPreview, sideChatTitle, sideRowUnread, type SideSearchHit } from './sidebar-logic';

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
  setPinned: (id: string, pinned: boolean) => Promise<boolean>;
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
}

type Box = NonNullable<FloatingPopoverProps['anchor']>;
interface RowActionSpec { name: string; label: string | ((row: SessionSummary) => string); run: (row: SessionSummary) => void }
type Menu = { open: boolean; row: SessionSummary | null; anchor?: Box };
const actionLabel = (action: RowActionSpec, row: SessionSummary) =>
  typeof action.label === 'function' ? action.label(row) : action.label;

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
  }, [visible, progress]);
  // the list, the search hook and the archive subscription live only while the drawer is open
  return mounted ? <Drawer {...props} progress={progress} /> : null;
}

function Drawer({ visible, onClose, profile, bot, conversation, archived, canonical, sessions, sideRows, local, onOpenMain,
  onOpenSession, onNewDraft, onSearchInConversation, onSessionGone, onArchivedRestored, onArchivedTitles, progress }: AgentSidebarProps & { progress: SharedValue<number> }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const width = Math.min(328, win.width - 64);
  const keyboard = useKeyboardHeight();
  const search = useChatSearch(profile);
  const q = search.query.trim();
  const connected = search.connected;
  const start = useSharedValue(0);
  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - progress.value) * (width + 24) }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.value }));

  const [archiveOpen, setArchiveOpen] = useState(false);
  const [menu, setMenu] = useState<Menu>({ open: false, row: null });
  const [renaming, setRenaming] = useState<SessionSummary | null>(null);
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState<SessionSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const currentId = conversation.kind === 'session' ? conversation.storedSessionId : undefined;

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
  const togglePin = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    void sessions.setPinned(row.id, !row.pinned).then((ok) => {
      if (ok) AccessibilityInfo.announceForAccessibility(row.pinned ? 'ピン留めを解除しました' : 'ピン留めしました');
    });
  };
  const askRename = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    setDraft(sessionTitle(row));
    setRenaming(row);
  };
  const saveName = () => {
    const title = draft.trim();
    if (!renaming || !title) return;
    if (title !== sessionTitle(renaming)) void sessions.rename(renaming.id, title);
    setRenaming(null);
  };
  // The shell compares the mutated id against the conversation still on screen when the write resolves, so
  // closing this drawer before that cannot leave a deleted/archived chat open.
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
    // a new error string re-arms the line
  }, [sessions.error]);

  const hits = useMemo(() => (q ? mergeSideSearch(sideRows, search.results, canonical, q) : []),
    [q, sideRows, search.results, canonical]);
  const activeActions: RowActionSpec[] = [
    { name: 'pin', label: (row) => pinAction(row).label, run: togglePin },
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

  const sideEmpty = (() => {
    if (sideRows.length) return null;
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
            accessibilityLabel="サイドチャット"
            style={[{
              position: 'absolute',
              right: 0,
              top: 0,
              bottom: 0,
              width,
              paddingTop: insets.top + 6,
              borderTopLeftRadius: 28,
              borderBottomLeftRadius: 28,
              backgroundColor: theme.bg,
              boxShadow: theme.elev2,
            }, panelStyle]}
          >
            <View style={{ paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <BotAvatar row={bot.row} meta={bot.meta} size={40} box={30} />
              <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 17, ...fontStyle('600'), lineHeight: 24, color: theme.fg }}>
                {bot.name}
              </Text>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              accessibilityLabel={q ? '検索結果' : 'チャット一覧'}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ flexGrow: 1, paddingTop: 8, paddingBottom: 12, paddingHorizontal: 8 }}
            >
              {q ? (
                <>
                  {conversation.kind !== 'draft' ? (
                    <RoundRow radius={16} accessibilityLabel={`この会話内で「${q}」を検索`}
                      onPress={go(() => onSearchInConversation(q))}
                      style={{ height: 48, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View style={{ width: 20, alignItems: 'center' }}>
                        <ChatIcon name="text-search" size={17} strokeWidth={2} color={theme.fg2} />
                      </View>
                      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 22, ...fontStyle('500'), color: theme.fg }}>
                        {`この会話内で「${q}」を検索`}
                      </Text>
                      <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                    </RoundRow>
                  ) : null}
                  <SearchResults query={q} hits={hits} loading={search.loading} error={search.error} connected={connected}
                    mainCurrent={conversation.kind === 'main'} onRetry={search.retry} onOpen={openHit} />
                </>
              ) : (
                <>
                  <MainRow current={conversation.kind === 'main'} onPress={go(onOpenMain)} />
                  <SectionHeading>サイドチャット</SectionHeading>
                  {sideRows.map((row) => (
                    <SideRow
                      key={row.id}
                      row={row}
                      current={row.id === currentId && !archived}
                      unread={sideRowUnread(local, profile, row, currentId)}
                      onPress={go(() => onOpenSession(row.id, row.archived === true))}
                      onMenu={(anchor) => setMenu({ open: true, row, anchor })}
                      actions={activeActions}
                    />
                  ))}
                  {sideEmpty}
                  {sessions.hasMore ? (
                    <HistoryFooter loading={sessions.loading} loadingMore={sessions.loadingMore} loadMore={sessions.loadMore} />
                  ) : null}
                  <ArchiveToggle open={archiveOpen} onPress={() => setArchiveOpen((v) => !v)} />
                  {archiveOpen ? (
                    <ArchivedSection
                      profile={profile}
                      canonical={canonical}
                      onOpen={openArchived}
                      onRestored={onArchivedRestored}
                      onSessionGone={onSessionGone}
                      onArchivedTitles={onArchivedTitles}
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

            <View style={{
              paddingTop: 8, paddingHorizontal: 12,
              paddingBottom: keyboard ? keyboard + 8 : 16 + insets.bottom,
              borderTopWidth: 1, borderTopColor: theme.line,
            }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 22, backgroundColor: theme.fill,
                  flexDirection: 'row', alignItems: 'center', paddingLeft: 14, gap: 8 }}>
                  <AppIcon name="search" size={17} strokeWidth={2.2} color={theme.fg2} />
                  <TextInput
                    value={search.query}
                    onChangeText={search.setQuery}
                    placeholder="検索"
                    placeholderTextColor={theme.fg2}
                    accessibilityLabel="チャットを検索"
                    returnKeyType="search"
                    cursorColor={theme.fg}
                    selectionColor={theme.badge}
                    style={{ flex: 1, height: 44, paddingVertical: 0, paddingHorizontal: 0, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg }}
                  />
                  {search.query ? (
                    <Tap accessibilityLabel="検索を消す" onPress={() => search.setQuery('')}
                      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                      <AppIcon name="x" size={17} strokeWidth={2.2} color={theme.fg2} />
                    </Tap>
                  ) : <View style={{ width: 14 }} />}
                </View>
                <HeaderCircleButton icon="square-pen" iconSize={20} label="新しいサイドチャット" onPress={go(onNewDraft)} />
              </View>
            </View>

            <FloatingPopover visible={menu.open} onClose={closeMenu} anchor={menu.anchor} align="right" width={212}
              accessibilityLabel="サイドチャットの操作">
              <View style={{ padding: 6 }}>
                {menu.row ? (
                  <>
                    <PopRow icon={pinAction(menu.row).icon} label={pinAction(menu.row).label} onPress={() => togglePin(menu.row!)} />
                    <PopRow icon="pencil" label="名前を変更" onPress={() => askRename(menu.row!)} />
                    <PopRow icon="archive" label="アーカイブ" onPress={() => archiveRow(menu.row!)} />
                    <PopRow icon="trash-2" iconColor={theme.red} label="削除" onPress={() => askDelete(menu.row!)} />
                  </>
                ) : null}
              </View>
            </FloatingPopover>
          </AnimatedDrawer.View>
        </GestureDetector>

        <ChatDialog visible={!!renaming} onClose={() => setRenaming(null)} title="サイドチャットの名前を変更">
          <TextInput
            value={draft}
            onChangeText={setDraft}
            autoFocus
            selectTextOnFocus
            maxLength={120}
            returnKeyType="done"
            onSubmitEditing={saveName}
            accessibilityLabel="サイドチャットの名前"
            placeholder="サイドチャットの名前"
            placeholderTextColor={theme.fg2}
            cursorColor={theme.fg}
            selectionColor={theme.badge}
            style={{ marginTop: 6, height: 52, paddingHorizontal: 16, paddingVertical: 0, borderRadius: 16, backgroundColor: theme.fill2,
              ...fontStyle('400'), fontSize: 16, lineHeight: 24, color: theme.fg }}
          />
          <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
            <DialogAction label="キャンセル" onPress={() => setRenaming(null)} />
            <DialogAction label="保存" tone="primary" disabled={!draft.trim()} onPress={saveName} />
          </View>
        </ChatDialog>

        <ChatDialog visible={!!deleting} onClose={() => setDeleting(null)} title="サイドチャットを削除しますか？" alert>
          <DialogBody>{'このサイドチャットをサーバーから完全に消します。\n元に戻せません。'}</DialogBody>
          <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
            <DialogAction label="キャンセル" onPress={() => setDeleting(null)} />
            <DialogAction label="削除" icon="trash-2" tone="danger" onPress={confirmDelete} />
          </View>
        </ChatDialog>
      </GestureHandlerRootView>
    </Modal>
  );
}

function SectionHeading({ children }: { children: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ height: 36, paddingTop: 8, paddingHorizontal: 12, justifyContent: 'center' }}>
      <Text accessibilityRole="header" style={{ fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg2 }}>{children}</Text>
    </View>
  );
}

function MainRow({ current, onPress }: { current: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <RoundRow
      radius={16}
      base={current ? theme.navpill : undefined}
      accessibilityLabel={`メインチャット${current ? '、現在表示中' : ''}`}
      accessibilityState={{ selected: current }}
      onPress={onPress}
      style={{ height: 48, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}
    >
      <View style={{ width: 20, alignItems: 'center' }}>
        <ChatIcon name="message-circle" size={17} strokeWidth={2} color={theme.fg2} />
      </View>
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 22, ...fontStyle(current ? '600' : '500'), color: theme.fg }}>
        メインチャット
      </Text>
    </RoundRow>
  );
}

function SideRow({ row, current, unread, archived, badge, onPress, onMenu, actions }: {
  row: SessionSummary;
  current?: boolean;
  unread?: boolean;
  archived?: boolean;
  /** Show the small アーカイブ label (search results can mix archived and active chats). */
  badge?: boolean;
  onPress: () => void;
  onMenu?: (anchor: Box) => void;
  actions?: RowActionSpec[];
}) {
  const { theme } = useTheme();
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const title = sideChatTitle(row);
  const preview = sideChatPreview(row);
  const time = relativeTime(row.lastActive);
  const openMenu = () => ref.current?.measureInWindow((x, y, width, height) => onMenu?.({ x, y, width, height }));
  const pinned = !!row.pinned && !archived;
  const label = [title, pinned ? 'ピン留め' : '', badge ? 'アーカイブ済み' : '', current ? '現在表示中' : '', unread ? '未読' : '',
    row.running ? '実行中' : '', preview, time].filter(Boolean).join('、');
  return (
    <View ref={ref} collapsable={false} style={{ minHeight: 58, borderRadius: 16, flexDirection: 'row', alignItems: 'center' }}>
      <RoundRow
        radius={16}
        base={current ? theme.navpill : undefined}
        accessibilityLabel={label}
        accessibilityHint={onMenu ? '長押しで操作メニューを開きます' : undefined}
        accessibilityState={{ selected: current }}
        accessibilityActions={actions?.map((action) => ({ name: action.name, label: actionLabel(action, row) }))}
        onAccessibilityAction={(e) => actions?.find((a) => a.name === e.nativeEvent.actionName)?.run(row)}
        onPress={onPress}
        onLongPress={onMenu ? openMenu : undefined}
        delayLongPress={400}
        style={{ flex: 1, minHeight: 58, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}
      >
        <View style={{ width: 20, alignItems: 'center' }}>
          <ChatIcon name={archived ? 'archive' : 'message-circle'} size={16} strokeWidth={2} color={theme.fg2} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, ...fontStyle(current ? '600' : '500'), color: theme.fg }}>
              {title}
            </Text>
            {pinned ? <AppIcon name="pin" size={13} strokeWidth={2.2} color={theme.fg2} /> : null}
            {badge ? <Text style={{ ...fontStyle('500'), fontSize: 11, lineHeight: 16, color: theme.fg2 }}>アーカイブ</Text> : null}
            {row.running ? <Spinner size={13} /> : null}
            {unread ? <StatusDot tone="busy" /> : null}
          </View>
          {preview || time ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, ...fontStyle(), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>
                {preview || ' '}
              </Text>
              {time ? (
                <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 11, lineHeight: 18, color: theme.fg2 }}>{time}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </RoundRow>
    </View>
  );
}

function SearchResults({ query, hits, loading, error, connected, mainCurrent, onRetry, onOpen }: {
  query: string;
  hits: SideSearchHit[];
  loading: boolean;
  error: string | null;
  connected: boolean;
  mainCurrent: boolean;
  onRetry: () => void;
  onOpen: (hit: SideSearchHit) => void;
}) {
  const { theme } = useTheme();
  const note = !connected ? 'サーバー未接続のため、読み込み済みのサイドチャットだけを検索しています。'
    : error ? friendlyError(error) : null;
  return (
    <View>
      <View style={{ height: 36, paddingTop: 8, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text accessibilityRole="header" style={{ flex: 1, fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg2 }}>
          {loading && !hits.length ? '検索しています…' : hits.length ? `${hits.length} 件` : '検索結果'}
        </Text>
        {loading ? <Spinner size={14} /> : null}
      </View>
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
        ? <MainRow key="main" current={mainCurrent} onPress={() => onOpen(hit)} />
        : <SideRow key={`side:${hit.row.id}`} row={hit.row} archived={hit.archived} badge={hit.archived} onPress={() => onOpen(hit)} />)}
      {!hits.length && !loading ? (
        <Text style={{ paddingVertical: 22, paddingHorizontal: 16, textAlign: 'center', ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {`「${query}」は見つかりませんでした`}
        </Text>
      ) : null}
    </View>
  );
}

function ArchiveToggle({ open, onPress }: { open: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <RoundRow
      radius={16}
      accessibilityLabel={`アーカイブ${open ? 'を閉じる' : 'を開く'}`}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={{ height: 48, marginTop: 4, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      <AppIcon name={open ? 'chevron-down' : 'chevron-right'} size={16} strokeWidth={2.2} color={theme.fg2} />
      <ChatIcon name="archive" size={17} strokeWidth={2} color={theme.fg2} />
      <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, ...fontStyle('500'), color: theme.fg2 }}>アーカイブ</Text>
    </RoundRow>
  );
}

/** Mounted only while the archive section is expanded: its own archived list subscribes only then. */
function ArchivedSection({ profile, canonical, onOpen, onRestored, onSessionGone, onArchivedTitles }: {
  profile: string;
  canonical: readonly string[];
  onOpen: (storedSessionId: string) => void;
  onRestored: (storedSessionId: string) => Promise<void> | void;
  onSessionGone: (storedSessionId: string) => void;
  onArchivedTitles: (titles: readonly string[]) => void;
}) {
  const { theme } = useTheme();
  const a = useSessions({ archived: true, profile });
  const rows = useMemo(() => sideChatRows(a.rows, canonical), [a.rows, canonical]);
  const settled = useSettled(a.loading);
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const [menu, setMenu] = useState<Menu>({ open: false, row: null });
  const [deleting, setDeleting] = useState<SessionSummary | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    if (!a.error) setDismissed(null);
  }, [a.error]);
  useEffect(() => {
    onArchivedTitles(rows.map((r) => r.title));
  }, [rows, onArchivedTitles]);

  const closeMenu = () => setMenu((m) => ({ ...m, open: false }));
  const restore = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    AccessibilityInfo.announceForAccessibility('履歴に戻しました');
    void a.setArchived(row.id, false).then((ok) => { if (ok) void onRestored(row.id); });
  };
  const askDelete = (row: SessionSummary) => {
    setMenu((m) => ({ ...m, open: false }));
    setDeleting(row);
  };
  const confirmDelete = () => {
    const row = deleting;
    setDeleting(null);
    if (!row) return;
    void a.remove(row.id).then((ok) => { if (ok) onSessionGone(row.id); });
  };

  const actions: RowActionSpec[] = [
    { name: 'restore', label: '履歴に戻す', run: restore },
    { name: 'delete', label: '削除', run: askDelete },
  ];
  const failure = a.error && rows.length && a.error !== dismissed ? friendlyError(a.error) : null;

  if (!rows.length) {
    if (a.error)
      return (
        <View style={{ alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, gap: 8 }}>
          <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg2, textAlign: 'center' }}>
            アーカイブを読み込めませんでした
          </Text>
          <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void a.refresh()} />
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
        <SideRow key={row.id} row={row} archived onPress={() => onOpen(row.id)}
          onMenu={(anchor) => setMenu({ open: true, row, anchor })} actions={actions} />
      ))}
      {a.hasMore ? <HistoryFooter loading={a.loading} loadingMore={a.loadingMore} loadMore={a.loadMore} /> : null}
      {failure ? <InlineNotice message={failure} onDismiss={() => setDismissed(a.error)} /> : null}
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
      <ChatDialog visible={!!deleting} onClose={() => setDeleting(null)} title="サイドチャットを削除しますか？" alert>
        <DialogBody>{'このサイドチャットをサーバーから完全に消します。\n元に戻せません。'}</DialogBody>
        <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
          <DialogAction label="キャンセル" onPress={() => setDeleting(null)} />
          <DialogAction label="削除" icon="trash-2" tone="danger" onPress={confirmDelete} />
        </View>
      </ChatDialog>
    </View>
  );
}
