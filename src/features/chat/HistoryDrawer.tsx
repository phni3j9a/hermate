// D-History: the drawer slides in from the left over a scrim. Search and a new chat at the top, the chats grouped
// by day (ピン留め / 今日 / 昨日 / 今週 / 先週 / それ以前), the current one raised; long press (or the current row's
// … button) opens the row's menu: rename, pin, archive, delete. The foot opens Settings. Each row carries its
// project's badge (#53), and a chip under the search narrows the list to one project (kept while the app runs).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo, Animated, Modal, Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, TextInput, View,
  useWindowDimensions,
} from 'react-native';
import AnimatedDrawer, { useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  SPRING_SHEET, AppIcon, EmptyState, HeaderCircleButton, PillButton, PressableRow, Spinner, StatusDot, Tap, hapticSelection,
  usePresence,
} from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { fontStyle, useTheme } from '../../theme';
import { authMethod, connectionStatus, displayHost, displayUser } from '../connection';
import { ProjectBadge } from './ProjectPicker';
import { useProjects } from './hooks/useProjects';
import { useSessions } from './hooks/useSessions';
import { onAccountChange } from '../../storage/account-data';
import { groupSessions, sessionTitle, type SessionSummary } from './logic/history';
import { filterSessions, projectBadge, projectFilters, sessionProject, type ProjectTag } from './logic/projects';
import { ChatDialog, ChatIcon, DialogAction, DialogBody, HistoryFooter, PopRow, RoundRow, useSettled } from './parts';
import { InlineNotice } from './thread/ChatBanner';
import { friendlyError } from './thread/format';

export interface HistoryDrawerProps {
  visible: boolean;
  onClose: () => void;
  onSearch: () => void;
  onNewChat: () => void;
  onSettings: () => void;
  /** Open a chat from the list (its stored session id). */
  onOpenSession: (storedSessionId: string) => void;
  /** The chat on screen: raised in the list; deleting it starts a new chat. */
  currentId?: string;
}

const MENU_W = 204;
const MENU_H = 4 * 48 + 12;

// The last list per account, so the drawer opens on it while the fresh one loads.
let lastList: { key: string; rows: SessionSummary[] } | null = null;

/** The project filter: all chats, those without a project, or one project's (its tag, so the chip keeps its name). */
type Filter = 'all' | 'none' | ProjectTag;
// kept per account while the app runs, so closing and opening the drawer does not lose it
let lastFilter: { key: string; filter: Filter } | null = null;
onAccountChange(() => { lastList = lastFilter = null; });
const filterKey = (f: Filter) => (typeof f === 'string' ? f : f.key);

export function HistoryDrawer(props: HistoryDrawerProps) {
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
  // the list (and its server subscription) lives only while the drawer is open
  return mounted ? <Drawer {...props} progress={progress} /> : null;
}

type Menu = { row: SessionSummary; top: number };

function Drawer({ onClose, onSearch, onNewChat, onSettings, onOpenSession, currentId, visible, progress }: HistoryDrawerProps & { progress: SharedValue<number> }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const width = Math.min(328, win.width - 64);
  const snap = useAuthState();
  const s = useSessions({ approvals: visible });
  const start = useSharedValue(0);
  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (progress.value - 1) * (width + 24) }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const key = `${snap.origin}|${snap.username}`;

  // --- the list: the remembered one until this drawer's first load settles ---
  const settled = useSettled(s.loading);
  useEffect(() => {
    if (settled) lastList = { key, rows: s.rows };
  }, [settled, key, s.rows]);
  const cached = !settled && lastList?.key === key ? lastList.rows : null;
  const rows = cached ?? s.rows;

  // --- the project filter ---
  const { projects } = useProjects();
  const [filter, setFilterState] = useState<Filter>(() => (lastFilter?.key === key ? lastFilter.filter : 'all'));
  const setFilter = (f: Filter) => {
    lastFilter = { key, filter: f };
    setFilterState(f);
  };
  const [filterOpen, setFilterOpen] = useState(false);
  const filterPop = usePresence(filterOpen, 140);
  const [chipBottom, setChipBottom] = useState(0);
  const choices = useMemo(() => projectFilters(rows, projects), [rows, projects]);
  const fkey = filterKey(filter);
  const shownRows = useMemo(() => filterSessions(rows, fkey, projects), [rows, fkey, projects]);
  const sections = useMemo(() => groupSessions(shownRows), [shownRows]);
  // nothing to narrow when every chat is without a project
  const filterable = choices.length > 0 || fkey !== 'all';
  const pickFilter = (f: Filter) => {
    hapticSelection();
    setFilter(f);
    setFilterOpen(false);
  };

  const [pulling, setPulling] = useState(false);
  const pull = () => {
    setPulling(true);
    void s.refresh().finally(() => setPulling(false));
  };

  // --- the row menu and its dialogs ---
  const [menu, setMenu] = useState<Menu | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const pop = usePresence(menuOpen, 140);
  const [renaming, setRenaming] = useState<SessionSummary | null>(null);
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState<SessionSummary | null>(null);

  const pan = usePanGesture({
    enabled: visible && !menuOpen && !filterOpen && !renaming && !deleting,
    activeOffsetX: -12,
    failOffsetY: [-10, 10],
    onActivate: () => { 'worklet'; start.value = progress.value; },
    onUpdate: (e) => {
      'worklet';
      progress.value = Math.min(1, Math.max(0, start.value + e.translationX / (width + 24)));
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && (progress.value < 0.65 || e.velocityX < -800)) scheduleOnRN(onClose);
      else if (visible) progress.value = withSpring(1, SPRING_SHEET);
    },
  });

  const openMenu = (row: SessionSummary, y: number, h: number) => {
    if (cached) return; // the hook can only change rows it has loaded itself
    const below = y + h + 4;
    const room = win.height - Math.max(16, insets.bottom) - 8;
    setMenu({ row, top: below + MENU_H > room ? Math.max(insets.top + 8, y - 4 - MENU_H) : below });
    setMenuOpen(true);
  };
  const closeMenu = () => setMenuOpen(false);
  const askRename = (row: SessionSummary) => {
    setMenuOpen(false);
    setDraft(sessionTitle(row));
    setRenaming(row);
  };
  const togglePin = (row: SessionSummary) => {
    setMenuOpen(false);
    void s.setPinned(row.id, !row.pinned);
    AccessibilityInfo.announceForAccessibility(row.pinned ? 'ピン留めを外しました' : 'ピン留めしました');
  };
  const archive = (row: SessionSummary) => {
    setMenuOpen(false);
    void s.setArchived(row.id, true);
    AccessibilityInfo.announceForAccessibility('アーカイブしました');
  };
  const askDelete = (row: SessionSummary) => {
    setMenuOpen(false);
    setDeleting(row);
  };
  const saveName = () => {
    const title = draft.trim();
    if (!renaming || !title) return;
    if (title !== sessionTitle(renaming)) void s.rename(renaming.id, title);
    setRenaming(null);
  };

  // Deleting the chat on screen leaves for a new one, once the server has taken it (a failure puts the row back).
  const [leaving, setLeaving] = useState<{ id: string; done: boolean } | null>(null);
  const confirmDelete = () => {
    const row = deleting;
    setDeleting(null);
    if (!row) return;
    const done = s.remove(row.id);
    if (row.id === currentId) {
      setLeaving({ id: row.id, done: false });
      void done.then(() => setLeaving((l) => (l?.id === row.id ? { ...l, done: true } : l)));
    }
  };
  useEffect(() => {
    if (!leaving?.done) return;
    setLeaving(null);
    if (!s.rows.some((r) => r.id === leaving.id)) {
      onClose();
      onNewChat();
    }
  }, [leaving, s.rows, onClose, onNewChat]);

  // --- a write that failed: a short line above the foot ---
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!s.error || !rows.length) return;
    setNotice(friendlyError(s.error));
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
    // a new error string re-arms the line; rows.length only picks this display over the empty state's
  }, [s.error]);

  const host = displayHost(snap);
  const status = connectionStatus(snap);
  const user = [displayUser(snap), authMethod(snap)].filter(Boolean).join(' · ');
  const connected = snap.state === 'connected';
  // close first, then go: the drawer slides out over the screen that is being pushed
  const go = (to: () => void) => () => {
    onClose();
    to();
  };

  const empty = (() => {
    if (rows.length && !shownRows.length)
      return (
        <EmptyState icon={fkey === 'none' ? 'message-circle' : 'folder'}
          title={s.hasMore ? '読み込み済みの履歴にはありません' : fkey === 'none' ? 'プロジェクトなしのチャットはありません' : 'このプロジェクトのチャットはありません'}
          style={{ paddingHorizontal: 24 }}>
          <PillButton label="すべて表示" icon="list-filter" onPress={() => setFilter('all')} style={{ marginTop: 8 }} />
        </EmptyState>
      );
    if (rows.length) return undefined;
    if (s.error)
      return (
        <EmptyState icon="circle-alert" title="履歴を読み込めませんでした" body={friendlyError(s.error)} style={{ paddingHorizontal: 24 }}>
          <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void s.refresh()} style={{ marginTop: 8 }} />
        </EmptyState>
      );
    if (!connected)
      return <EmptyState icon="cloud-off" title="履歴を表示できません" body={'サーバーにつながると、\nここに並びます。'} style={{ paddingHorizontal: 24 }} />;
    if (!settled)
      return (
        <View accessible accessibilityLabel="履歴を読み込んでいます" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={20} />
        </View>
      );
    return <EmptyState icon="message-circle" title="チャットはまだありません" body={'新しいチャットを始めると、\nここに並びます。'} style={{ paddingHorizontal: 24 }} />;
  })();

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
      <AnimatedDrawer.View style={[StyleSheet.absoluteFill, scrimStyle]}>
        <Pressable accessibilityRole="button" accessibilityLabel="履歴を閉じて会話に戻る" onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
      </AnimatedDrawer.View>

      <GestureDetector gesture={pan}>
      <AnimatedDrawer.View
        accessibilityViewIsModal
        accessibilityLabel="チャット履歴"
        style={[{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width,
          paddingTop: insets.top + 6,
          borderTopRightRadius: 28,
          borderBottomRightRadius: 28,
          backgroundColor: theme.bg,
          boxShadow: theme.elev2,
        }, panelStyle]}
      >
        <View style={{ paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Tap
            accessibilityLabel="チャットを検索"
            onPress={go(onSearch)}
            style={{ flex: 1, minWidth: 0, height: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: theme.fill,
              flexDirection: 'row', alignItems: 'center', gap: 8 }}
          >
            <AppIcon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />
            <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>チャットを検索</Text>
          </Tap>
          <HeaderCircleButton icon="square-pen" iconSize={20} label="新しいチャット" onPress={go(onNewChat)} />
        </View>

        {filterable ? (
          <View onLayout={(e) => setChipBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
            style={{ paddingTop: 4, paddingHorizontal: 12, flexDirection: 'row' }}>
            <FilterChip filter={filter} open={filterOpen} onOpen={() => setFilterOpen(true)} onClear={() => {
              setFilter('all');
              AccessibilityInfo.announceForAccessibility('すべてのチャットを表示します');
            }} />
          </View>
        ) : null}

        <SectionList
          accessibilityLabel="チャット"
          sections={sections}
          keyExtractor={(r) => r.id}
          stickySectionHeadersEnabled={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ flexGrow: 1, paddingTop: 6, paddingHorizontal: 8, paddingBottom: 8 }}
          refreshControl={
            <RefreshControl refreshing={pulling} onRefresh={pull} enabled={connected}
              colors={[theme.blue]} tintColor={theme.blue} progressBackgroundColor={theme.surface} />
          }
          renderSectionHeader={({ section }) => (
            <View style={{ height: 36, paddingTop: 8, paddingHorizontal: 12, justifyContent: 'center' }}>
              <Text accessibilityRole="header" style={{ fontSize: 13, lineHeight: 20, ...fontStyle('600'), color: theme.fg2 }}>{section.title}</Text>
            </View>
          )}
          renderItem={({ item }) => (
            <HistoryRow
              row={item}
              project={sessionProject(item, projects)}
              waiting={s.waiting.has(item.id)}
              current={item.id === currentId}
              onOpen={go(() => onOpenSession(item.id))}
              onMenu={openMenu}
              actions={cached ? null : { rename: askRename, pin: togglePin, archive, delete: askDelete }}
            />
          )}
          ListEmptyComponent={empty}
          ListFooterComponent={s.hasMore ? <HistoryFooter {...s} /> : undefined}
        />

        {notice ? (
          <View style={{ paddingBottom: 8 }}>
            <InlineNotice message={notice} onDismiss={() => setNotice(null)} />
          </View>
        ) : null}

        <View style={{ paddingTop: 8, paddingHorizontal: 8, paddingBottom: 16 + insets.bottom, borderTopWidth: 1, borderTopColor: theme.line }}>
          <PressableRow
            accessibilityLabel={`設定を開く。${user}、${host} ${status.label}`}
            onPress={go(onSettings)}
            style={{ height: 56, paddingLeft: 10, paddingRight: 12, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 10 }}
          >
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="user-round" size={19} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontSize: 15, ...fontStyle('600'), lineHeight: 20, color: theme.fg }}>{user}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <StatusDot tone={status.tone} />
                <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{host}</Text>
              </View>
            </View>
            <AppIcon name="settings" size={20} color={theme.fg2} />
          </PressableRow>
        </View>

        {pop.mounted && menu ? (
          <>
            {/* the veil closes the menu; the scrim beside the drawer still closes the drawer */}
            <Pressable accessibilityRole="button" accessibilityLabel="メニューを閉じる" onPress={closeMenu} style={StyleSheet.absoluteFill} />
            <Animated.View
              accessibilityViewIsModal
              style={{
                position: 'absolute',
                top: menu.top,
                left: width - 10 - MENU_W,
                width: MENU_W,
                padding: 6,
                borderRadius: 22,
                backgroundColor: theme.surface,
                boxShadow: theme.elev2,
                opacity: pop.progress,
                transform: [{ scale: pop.progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
              }}
            >
              <PopRow icon="pencil" label="名前を変更" onPress={() => askRename(menu.row)} />
              <PopRow icon={menu.row.pinned ? 'pin-off' : 'pin'} label={menu.row.pinned ? 'ピン留めを外す' : 'ピン留め'} onPress={() => togglePin(menu.row)} />
              <PopRow icon="archive" label="アーカイブ" onPress={() => archive(menu.row)} />
              <PopRow icon="trash-2" iconColor={theme.red} label="削除" onPress={() => askDelete(menu.row)} />
            </Animated.View>
          </>
        ) : null}

        {filterPop.mounted ? (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel="メニューを閉じる" onPress={() => setFilterOpen(false)} style={StyleSheet.absoluteFill} />
            <Animated.View
              accessibilityViewIsModal
              accessibilityLabel="プロジェクトで絞り込む"
              style={{
                position: 'absolute',
                top: chipBottom,
                left: 12,
                width: Math.min(272, width - 24),
                maxHeight: Math.max(160, win.height - chipBottom - insets.bottom - 24),
                padding: 6,
                borderRadius: 22,
                backgroundColor: theme.surface,
                boxShadow: theme.elev2,
                opacity: filterPop.progress,
                transform: [{ scale: filterPop.progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
              }}
            >
              <ScrollView showsVerticalScrollIndicator={false}>
                <FilterRow label="すべて" lead={<ChatIcon name="list-filter" size={18} strokeWidth={2} color={theme.fg2} />}
                  on={fkey === 'all'} onPress={() => pickFilter('all')} />
                <FilterRow label="プロジェクトなし" lead={<ChatIcon name="message-circle" size={18} strokeWidth={2} color={theme.fg2} />}
                  on={fkey === 'none'} onPress={() => pickFilter('none')} />
                {choices.length ? <View style={{ height: 1, marginVertical: 6, marginHorizontal: 12, backgroundColor: theme.line }} /> : null}
                {choices.map((t) => (
                  <FilterRow key={t.key} label={t.name} lead={<ProjectBadge tag={t} size={20} />} on={fkey === t.key} onPress={() => pickFilter(t)} />
                ))}
              </ScrollView>
            </Animated.View>
          </>
        ) : null}
      </AnimatedDrawer.View>
      </GestureDetector>

      <ChatDialog visible={!!renaming} onClose={() => setRenaming(null)} title="チャットの名前を変更">
        <TextInput
          value={draft}
          onChangeText={setDraft}
          autoFocus
          selectTextOnFocus
          maxLength={120}
          returnKeyType="done"
          onSubmitEditing={saveName}
          accessibilityLabel="チャットの名前"
          placeholder="チャットの名前"
          placeholderTextColor={theme.fg2}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          style={{ marginTop: 6, height: 52, paddingHorizontal: 16, paddingVertical: 0, borderRadius: 16, backgroundColor: theme.fill2, ...fontStyle('400'), fontSize: 16, lineHeight: 24, color: theme.fg }}
        />
        <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
          <DialogAction label="キャンセル" onPress={() => setRenaming(null)} />
          <DialogAction label="保存" tone="primary" disabled={!draft.trim()} onPress={saveName} />
        </View>
      </ChatDialog>

      <ChatDialog visible={!!deleting} onClose={() => setDeleting(null)} title="チャットを削除しますか？" alert>
        <DialogBody>{'このチャットをサーバーから完全に消します。\n元に戻せません。'}</DialogBody>
        <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
          <DialogAction label="キャンセル" onPress={() => setDeleting(null)} />
          <DialogAction label="削除" icon="trash-2" tone="danger" onPress={confirmDelete} />
        </View>
      </ChatDialog>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** The filter under the search: quiet while it shows every chat; tinted with the project, and an × that shows every
 *  chat again, while it narrows. */
function FilterChip({ filter, open, onOpen, onClear }: { filter: Filter; open: boolean; onOpen: () => void; onClear: () => void }) {
  const { theme } = useTheme();
  if (filter === 'all')
    return (
      <Tap accessibilityLabel="プロジェクトで絞り込む。いまはすべてのチャット" accessibilityState={{ expanded: open }} onPress={onOpen}
        style={{ height: 44, justifyContent: 'center' }}>
        <View style={{ height: 32, paddingLeft: 10, paddingRight: 9, borderRadius: 16, backgroundColor: theme.fill,
          flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <AppIcon name="list-filter" size={15} strokeWidth={2.2} color={theme.fg2} />
          <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>すべてのプロジェクト</Text>
          <AppIcon name="chevron-down" size={14} strokeWidth={2.4} color={theme.fg2} />
        </View>
      </Tap>
    );
  const tag = filter === 'none' ? null : filter;
  const name = tag ? tag.name : 'プロジェクトなし';
  const tint = tag ? theme[`${projectBadge(tag).accent}_t` as const] : theme.fill2;
  return (
    <View style={{ maxWidth: '100%', height: 44, flexDirection: 'row', alignItems: 'center' }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 6, bottom: 6, borderRadius: 16, backgroundColor: tint }} />
      <Tap accessibilityLabel={`プロジェクトで絞り込み中: ${name}。タップして変更`} accessibilityState={{ expanded: open }} onPress={onOpen}
        style={{ flexShrink: 1, height: 44, paddingLeft: tag ? 6 : 10, paddingRight: 2, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {tag ? <ProjectBadge tag={tag} size={20} /> : <ChatIcon name="message-circle" size={15} strokeWidth={2.2} color={theme.fg} />}
        <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{name}</Text>
        <AppIcon name="chevron-down" size={14} strokeWidth={2.4} color={theme.fg} />
      </Tap>
      <Tap accessibilityLabel="絞り込みを解除" onPress={onClear} style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="x" size={15} strokeWidth={2.4} color={theme.fg} />
      </Tap>
    </View>
  );
}

function FilterRow({ label, lead, on, onPress }: { label: string; lead: React.ReactNode; on: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <RoundRow radius={16} accessibilityLabel={`${label}${on ? '、選択中' : ''}`} accessibilityState={{ selected: on }} onPress={onPress}
      style={{ minHeight: 48, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width: 20, alignItems: 'center' }}>{lead}</View>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, lineHeight: 22, ...fontStyle('500'), color: theme.fg }}>{label}</Text>
      {on ? <ChatIcon name="check" size={18} strokeWidth={2.4} /> : null}
    </RoundRow>
  );
}

type RowAction = 'rename' | 'pin' | 'archive' | 'delete';

function HistoryRow({ row, project, waiting, current, onOpen, onMenu, actions }: {
  row: SessionSummary;
  /** Where it ran (sessionProject); null is プロジェクトなし. */
  project: ProjectTag | null;
  waiting: boolean;
  current: boolean;
  onOpen: () => void;
  onMenu: (row: SessionSummary, y: number, h: number) => void;
  /** The menu's actions for TalkBack; null while the list is still the remembered one. */
  actions: Record<RowAction, (row: SessionSummary) => void> | null;
}) {
  const { theme } = useTheme();
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const title = sessionTitle(row);
  const menu = () => ref.current?.measureInWindow((_x, y, _w, h) => onMenu(row, y, h));
  const label = title + (project ? `、プロジェクト ${project.name}` : '') + (row.pinned ? '、ピン留め' : '') +
    (waiting ? '、承認待ち' : row.running ? '、実行中' : '');
  const marks = (
    <>
      {waiting ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.yellow }} /> : row.running ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ marginRight: 1 }}>
          <Spinner size={13} />
        </View>
      ) : null}
      {row.pinned && !current ? <ChatIcon name="pin" size={15} strokeWidth={2.2} color={theme.fg2} /> : null}
    </>
  );
  return (
    <View ref={ref} collapsable={false} style={{ height: 48, borderRadius: 16, flexDirection: 'row', alignItems: 'center' }}>
      <RoundRow
        radius={16}
        base={current ? theme.navpill : undefined}
        accessibilityLabel={label}
        accessibilityHint="長押しで操作メニューを開きます"
        accessibilityState={{ selected: current }}
        accessibilityActions={actions ? [
          { name: 'rename', label: '名前を変更' },
          { name: 'pin', label: row.pinned ? 'ピン留めを外す' : 'ピン留め' },
          { name: 'archive', label: 'アーカイブ' },
          { name: 'delete', label: '削除' },
        ] : undefined}
        onAccessibilityAction={(e) => actions?.[e.nativeEvent.actionName as RowAction]?.(row)}
        onPress={onOpen}
        onLongPress={menu}
        style={{ flex: 1, height: 48, paddingLeft: 10, paddingRight: current ? 44 : 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        <View style={{ width: 22, height: 22, marginRight: 2, alignItems: 'center', justifyContent: 'center' }}>
          {project ? <ProjectBadge tag={project} size={22} /> : <ChatIcon name="message-circle" size={16} strokeWidth={2} color={theme.fg2} />}
        </View>
        <Text numberOfLines={1}
          style={[{ fontSize: 15, lineHeight: 22, ...fontStyle(current ? '600' : '400'), color: theme.fg }, current ? { flexShrink: 1 } : { flex: 1 }]}>
          {title}
        </Text>
        {marks}
      </RoundRow>
      {current ? (
        // over the row's right end, so the raised colour runs under it as one pill
        <Tap accessibilityLabel="このチャットの操作" onPress={menu}
          style={{ position: 'absolute', right: 0, top: 2, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <ChatIcon name="ellipsis" size={20} strokeWidth={2.2} />
        </Tap>
      ) : null}
    </View>
  );
}
