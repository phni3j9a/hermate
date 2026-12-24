// Team screen (#224 Phase 3): the shared Skia team view, headline and filter pills, with the list view as a
// handoff overlay (rowTargets / onRowsSettled) over the same world. Bot/group menus, inbox badges and recovery
// paths come from the existing stores and screens.
import { useFocusEffect } from '@react-navigation/native';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshControl, ScrollView, StyleSheet, Text, View,
  type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import {
  AppIcon, BottomSheet, EmptyState, FloatingPopover, HeaderBack, HeaderCircleButton, PillButton, PressableRow,
  PrimaryButton, ScreenHeader, Spinner, Tap, setTabAttention, useDockPad, useHeaderPad,
  type FloatingPopoverProps, type IconName,
} from '../../components';
import { baselineSeen, toggleCollapsed } from '../../hermes/bots/local-state';
import { canonicalIds, buildRoster, stripPreviewMarkdown, timeLabel, type RosterBot } from '../../hermes/bots/roster';
import { timeline } from '../../hermes/groups/group-format';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import { JsonRpcGatewayError, JSON_RPC_METHOD_NOT_FOUND } from '../../hermes/vendor/json-rpc-channel';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { featureLink } from '../../navigation/hub-layout';
import { BACK_TO_HUB, InHub } from '../../navigation/hub-mode';
import type { BotsStackScreenProps } from '../../navigation/types';
import { getPrefs } from '../../storage/prefs-store';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { headline, type HeadlineMate, type MateState, type ViewState } from '../agent-world';
import { TeamView, type TeamItem, type TeamRowTarget } from '../agent-world/react';
import { FaceCluster, GroupIcon, SheetRow, useGroups, type GroupIconName, type RoomPreview } from '../groups/group-parts';
import { unreadCount } from '../notifications/inbox-model';
import { useInbox } from '../notifications/use-inbox';
import { BotAvatar } from './BotAvatar';
import { BotMenuSheet } from './BotMenuSheet';
import { guardMessage, useBotActions } from './bot-actions';
import { newDraftId } from './conversation';
import { updateBotsLocal, useBotsLocal, useRosterStatus, type RosterStatus } from './bots-store';
import {
  GROUP_LOOK, agentLook, botMatchesFilter, botPreview, buildListSections, dateLabel, filterOptions, mateStateForBot,
  mateStateForRoom, normalizeFilter, roomIdOfMate, roomLine, roomMateId, roomMemberIds, roomMatchesFilter,
  type ListSection, type TeamFilter,
} from './team-model';
import { useToast } from './Toast';

const ROW_HEIGHT = 72;
const AVATAR_SIZE = 48;
const AVATAR_CENTER_X = 12 + AVATAR_SIZE / 2;
const STATE_LABEL: Partial<Record<MateState, string>> = { wait: '返信待ち', work: '作業中', news: '新着' };

type PreviewState = RoomPreview & { running?: boolean };
type Box = NonNullable<FloatingPopoverProps['anchor']>;

// The most recent focused roster owns the room previews; only the permanent Agents tab writes the dot.
export const RoomAttention = createContext<[boolean, (on: boolean) => void]>([false, () => {}]);

function sameTargets(a: ReadonlyMap<string, TeamRowTarget>, b: ReadonlyMap<string, TeamRowTarget>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, x] of a) {
    const y = b.get(id);
    if (!y || y.x !== x.x || y.y !== x.y || (y.radius ?? 24) !== (x.radius ?? 24)) return false;
  }
  return true;
}

/** STYLES poprow: 48 dp, a 20 dp icon and a 15/500 label. */
function PopRow({ icon, label, onPress }: { icon: GroupIconName; label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityLabel={label} onPress={onPress}
      style={{ height: 48, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <GroupIcon name={icon} size={20} strokeWidth={2} />
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('500'), fontSize: 15, color: theme.fg }}>{label}</Text>
    </PressableRow>
  );
}

function FoldHeader({ title, count, open, onPress }: { title: string; count: number; open: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={`${title}、${count}件`} accessibilityState={{ expanded: open }} onPress={onPress}
      style={{ height: 48, marginTop: 6, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{title}</Text>
      <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg2, ...TABULAR_NUMS }}>{count}</Text>
      <AppIcon name={open ? 'chevron-down' : 'chevron-right'} size={17} strokeWidth={2.6} color={theme.fg2} />
    </Tap>
  );
}

function StateTag({ state }: { state: MateState }) {
  const { theme } = useTheme();
  const label = STATE_LABEL[state];
  if (!label) return null;
  const wait = state === 'wait';
  return (
    <View style={{ height: 20, paddingHorizontal: 8, borderRadius: 10, justifyContent: 'center',
      backgroundColor: wait ? theme.inv : theme.fill }}>
      <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 16, color: wait ? theme.invfg : theme.fg }}>{label}</Text>
    </View>
  );
}

function ListRow({
  avatar, placeholder, title, tag, state, preview, time, sideActive, accessibilityLabel, menuLabel,
  onPress, onMenu, onLayout, disabled, highlighted,
}: {
  avatar: React.ReactNode; placeholder: boolean; title: string; tag?: string; state: MateState; preview: string;
  time: string; sideActive: boolean; accessibilityLabel: string; menuLabel: string;
  onPress: () => void; onMenu: () => void; onLayout?: (e: LayoutChangeEvent) => void;
  disabled?: boolean; highlighted?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View onLayout={onLayout} style={{ height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center' }}>
      <PressableRow
        accessibilityLabel={accessibilityLabel}
        accessibilityHint="長押しでもメニューを開けます"
        accessibilityActions={[{ name: 'longpress', label: 'メニューを開く' }]}
        onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === 'longpress') onMenu(); }}
        onPress={onPress} onLongPress={onMenu} delayLongPress={400} disabled={disabled}
        style={[
          { flex: 1, height: ROW_HEIGHT, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16 },
          highlighted ? { backgroundColor: theme.navpill } : null,
          disabled ? { opacity: 0.55 } : null,
        ]}
      >
        <View style={{ width: AVATAR_SIZE, height: AVATAR_SIZE, alignItems: 'center', justifyContent: 'center' }}>
          {placeholder ? (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }} />
          ) : avatar}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text numberOfLines={1} style={[
              { ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg },
              tag ? { flexShrink: 0, maxWidth: '65%' } : { flexShrink: 1 },
            ]}>{title}</Text>
            {tag ? <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, ...fontStyle(), fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{tag}</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <StateTag state={state} />
            <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{preview}</Text>
          </View>
        </View>
        {time || sideActive ? (
          <View style={{ alignSelf: 'flex-start', marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {time ? <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 22, color: theme.fg2, ...TABULAR_NUMS }}>{time}</Text> : null}
            {sideActive ? (
              <View accessibilityElementsHidden importantForAccessibility="no"
                style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.red }} />
            ) : null}
          </View>
        ) : null}
      </PressableRow>
      <Tap accessibilityLabel={menuLabel} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onMenu}
        style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name="ellipsis" size={22} strokeWidth={2} color={theme.fg2} />
      </Tap>
    </View>
  );
}

function SearchRow({ onPress }: { onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityLabel="Agent とメッセージを検索" onPress={onPress}
      style={{ height: 50, marginTop: 2, marginBottom: 2, paddingHorizontal: 14, borderRadius: 25, backgroundColor: theme.fill,
        flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <AppIcon name="search" size={20} strokeWidth={2.2} color={theme.fg2} />
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>Agent とメッセージを検索</Text>
    </PressableRow>
  );
}

function HiddenRow({ bot, busy, onRestore }: { bot: RosterBot; busy: boolean; onRestore: () => void }) {
  const { theme } = useTheme();
  return (
    <View style={{ height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center' }}>
      <PressableRow accessibilityLabel={`${bot.name}、非表示、タップで一覧に戻す`}
        accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={onRestore}
        style={{ flex: 1, height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, opacity: busy ? 0.55 : 1 }}>
        <View style={{ width: AVATAR_SIZE, height: AVATAR_SIZE, alignItems: 'center', justifyContent: 'center' }}>
          <BotAvatar row={bot.row} meta={bot.meta} size={60} box={48} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg }}>{bot.name}</Text>
          <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
            {busy ? '一覧に戻しています…' : 'タップで一覧に戻す'}
          </Text>
        </View>
      </PressableRow>
      <View style={{ width: 44, height: 44 }} />
    </View>
  );
}

function StatePanel({ icon, title, body, action, refreshControl }: {
  icon?: IconName; title: string; body: string; action?: React.ReactNode; refreshControl?: React.ReactElement;
}) {
  const { theme } = useTheme();
  return (
    <ScrollView style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg }]} contentContainerStyle={{ flexGrow: 1 }}
      showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
      <EmptyState icon={icon} title={title} body={body} style={{ flex: 1 }}>
        {action}
      </EmptyState>
    </ScrollView>
  );
}

function CenterMessage({ icon, title, body, actionLabel, onAction }: {
  icon?: IconName; title: string; body: string; actionLabel: string; onAction: () => void;
}) {
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }]}>
      <EmptyState icon={icon} title={title} body={body} style={{ flex: 0, width: '100%', paddingHorizontal: 0 }}>
        <PillButton label={actionLabel} onPress={onAction} style={{ marginTop: 8 }} />
      </EmptyState>
    </View>
  );
}

function GroupMenuSheet({ room, visible, onClose, onOpen, onDetail }: {
  room?: Room; visible: boolean; onClose: () => void; onOpen: () => void; onDetail: () => void;
}) {
  return (
    <BottomSheet visible={visible && !!room} onClose={onClose} title={room?.name || 'グループ'}>
      <View style={{ paddingTop: 6 }}>
        <SheetRow lead={<GroupIcon name="message-circle" size={20} strokeWidth={2} />} title="会話を開く"
          sub="メンバーと話す" onPress={onOpen} />
        <SheetRow lead={<GroupIcon name="users" size={20} strokeWidth={2} />} title="グループの詳細"
          sub="メンバー・目的・解散" onPress={onDetail} />
      </View>
    </BottomSheet>
  );
}

/** A room's newest message and whether it waits on the user / is running; failed parts are left out. */
async function readPreview(api: ReturnType<typeof useGroups>, room: Room): Promise<PreviewState> {
  const members = room.members ?? [];
  const latest = room.latest_seq ?? 0;
  const tail = (since: number) => api.log(room.room_id, Math.max(0, since - 20), 20);
  const [state, events] = await Promise.all([
    api.state(room.room_id).catch(() => null),
    tail(latest)
      .then((page) => (page.has_more && page.latest_seq > latest ? tail(page.latest_seq) : page))
      .then((page) => page.events, () => []),
  ]);
  const items = timeline(events, members);
  const last = [...items].reverse().find((i) => i.kind === 'bot' || i.kind === 'user');
  const driver = state?.driver_status;
  return {
    text: last && stripPreviewMarkdown(last.body),
    who: last && (last.kind === 'user' ? 'あなた' : last.label),
    at: (last ? events.find((e) => e.event_id === last.key) : events[events.length - 1])?.created_at,
    attention: !!driver && (driver.blocked || !!driver.pending_actions?.length),
    running: !!driver && (driver.running || driver.working),
  };
}

export function BotsScreen({ navigation }: BotsStackScreenProps<'BotsHome'>) {
  const inHub = useContext(InHub);
  const [roomAttention, setRoomAttention] = useContext(RoomAttention);
  const { theme } = useTheme();
  const client = useHermesClient();
  const api = useGroups();
  const { state, profiles: rows, origin, username } = useAuthState();
  const local = useBotsLocal();
  const collapsed = local.collapsed ?? {};
  const chats = useRosterStatus(rows, local.sessionSeen);
  const inbox = useInbox();
  const { saveMeta } = useBotActions();
  const toast = useToast();
  const top = useHeaderPad();
  const bottom = useDockPad('dockt');
  const now = new Date();
  const account = JSON.stringify([origin, username]);

  const [filter, setFilter] = useState<TeamFilter>('all');
  const [listing, setListing] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [menu, setMenu] = useState({ profile: '', open: false });
  const [create, setCreate] = useState<{ open: boolean; anchor?: Box }>({ open: false });
  const [groupMenu, setGroupMenu] = useState({ roomId: '', open: false });
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomStatus, setRoomStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [previews, setPreviews] = useState<Record<string, PreviewState>>({});
  const [profilesFailed, setProfilesFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [bodySize, setBodySize] = useState({ width: 0, height: 0 });
  const [layoutTick, setLayoutTick] = useState(0);
  const [rowTargets, setRowTargets] = useState<ReadonlyMap<string, TeamRowTarget> | null>(null);
  const [rowsSnapped, setRowsSnapped] = useState(false);
  const [handoffSkipped, setHandoffSkipped] = useState(false);

  const plusRef = useRef<React.ComponentRef<typeof View>>(null);
  const loadRooms = useRef<() => Promise<void>>(async () => {});
  const bodySizeRef = useRef({ width: 0, height: 0 });
  const rowLayoutsRef = useRef(new Map<string, { y: number; height: number }>());
  const listRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollTopRef = useRef(0);
  const rowsSnappedRef = useRef(false);
  rowsSnappedRef.current = rowsSnapped;
  const syncScheduledRef = useRef(false);

  const status = useMemo(() => {
    const out: Record<string, RosterStatus> = { ...chats };
    for (const a of inbox.approvals) {
      const name = a.bot || a.profile;
      if (out[name]?.attention) continue;
      const row = rows.find((r) => r.name === name);
      const sid = row && a.sessionId && !canonicalIds(row).includes(a.sessionId) ? a.sessionId : undefined;
      out[name] = {
        ...out[name],
        attention: true,
        attentionText: a.description || a.command,
        ...(sid ? { attentionSessionId: sid } : {}),
      };
    }
    return out;
  }, [chats, inbox.approvals, rows]);

  const roster = useMemo(() => buildRoster(rows, { folders: local.folders, status, seen: local.seen, filter: 'all' }),
    [rows, local.folders, local.seen, status]);
  const botMap = useMemo(() => new Map([...roster.sections.flatMap((s) => s.bots), ...roster.hidden].map((b) => [b.row.name, b])), [roster]);
  const options = useMemo(() => filterOptions(local, rows), [local, rows]);
  const activeFilter = useMemo(() => normalizeFilter(filter, local.folders, rows), [filter, local.folders, rows]);
  const listSections = useMemo(() => buildListSections({ rows, folders: local.folders, roster, rooms, filter: activeFilter }),
    [rows, local.folders, roster, rooms, activeFilter]);

  const teamItems = useMemo<TeamItem[]>(() => {
    const agents: TeamItem[] = [];
    for (const row of rows) {
      const bot = botMap.get(row.name);
      if (!bot) continue;
      const look = agentLook(bot.row, bot.meta);
      const state = mateStateForBot(bot);
      const preview = botPreview(bot);
      agents.push({
        id: row.name,
        name: bot.name,
        role: bot.tag,
        color: look.color,
        darkColor: look.darkColor,
        face: look.face,
        ...(look.outline ? { outline: look.outline } : {}),
        state,
        line: preview,
        doing: state === 'work' && preview ? preview : undefined,
        away: !botMatchesFilter(bot.meta, activeFilter),
        row: bot.row,
        meta: bot.meta,
      });
    }
    const groups: TeamItem[] = rooms.map((room) => {
      const preview = previews[room.room_id];
      return {
        id: roomMateId(room.room_id),
        name: room.name || 'グループ',
        role: 'グループ',
        color: GROUP_LOOK.color,
        darkColor: GROUP_LOOK.darkColor,
        face: GROUP_LOOK.face,
        members: roomMemberIds(room, rows),
        state: mateStateForRoom(preview),
        line: roomLine(room, preview),
        away: !roomMatchesFilter(activeFilter),
      };
    });
    return [...agents, ...groups];
  }, [rows, botMap, rooms, previews, activeFilter]);

  const headlineMates = useMemo<HeadlineMate[]>(() => teamItems.map((item) => ({
    name: item.name, state: item.state, away: item.away,
    ...(item.members ? { members: item.members } : {}),
  })), [teamItems]);

  const hasData = rows.length > 0 || rooms.length > 0;
  const connected = state === 'connected';
  const failed = profilesFailed || roomStatus === 'error';
  const loading = connected && !failed && roomStatus === 'loading' && !hasData;
  const error = connected && failed && !hasData;
  const empty = connected && !failed && roomStatus === 'ready' && !hasData;
  const teamView: ViewState = !connected ? 'offline' : error ? 'error' : loading ? 'loading' : empty ? 'empty' : 'ok';
  const headlineText = headline({ mates: headlineMates, view: teamView });
  const roomWaiting = rooms.reduce((n, r) => n + (previews[r.room_id]?.attention ? 1 : 0), 0);
  const unread = unreadCount(inbox.items);
  const badge = roster.counts.attention + roomWaiting + unread;
  const many = rows.length + rooms.length > 9;
  const showPills = teamView === 'ok' && (many || listing || activeFilter !== 'all');
  const menuRoom = groupMenu.open ? rooms.find((r) => r.room_id === groupMenu.roomId) : undefined;
  const noVisibleInTeam = hasData && (teamView === 'ok' || teamView === 'offline') && !listing
    && !teamItems.some((item) => !item.away);

  const isSectionOpen = useCallback((section: ListSection) =>
    section.kind === 'hidden' ? showHidden : !collapsed[section.key], [showHidden, collapsed]);

  const targetRows = useMemo(() => {
    const out: { key: string; mateId: string }[] = [];
    for (const section of listSections) {
      if (!isSectionOpen(section)) continue;
      if (section.kind === 'groups') {
        for (const room of section.rooms) out.push({ key: roomMateId(room.room_id), mateId: roomMateId(room.room_id) });
      } else if (section.kind === 'agents') {
        for (const bot of section.bots) out.push({ key: bot.row.name, mateId: bot.row.name });
      }
    }
    return out;
  }, [listSections, isSectionOpen]);

  const region = useMemo(() => {
    const width = bodySize.width || 390, height = bodySize.height || 780;
    return { x0: 7, y0: 6, x1: Math.max(24, width - 7), y1: Math.max(66, height - 8) };
  }, [bodySize.width, bodySize.height]);

  const refresh = useCallback(() => {
    if (state !== 'connected') {
      void client.reconnect().catch(() => {});
      return;
    }
    if (refreshing) return;
    setRefreshing(true);
    Promise.all([
      client.refreshProfiles().then(() => setProfilesFailed(false), () => setProfilesFailed(true)),
      loadRooms.current(),
    ]).finally(() => setRefreshing(false));
  }, [client, refreshing, state]);

  const openInbox = () => navigation.navigate('Main', featureLink(getPrefs().pinnedTabs, 'inbox'));
  const openBot = useCallback((profile: string) => {
    const st = status[profile];
    const sessionId = st?.attention ? st.attentionSessionId : undefined;
    navigation.navigate('BotChat', sessionId ? { profile, sessionId } : { profile });
  }, [navigation, status]);
  const openRoom = useCallback((roomId: string) => navigation.navigate('Group', { groupId: roomId }), [navigation]);
  const openMenu = useCallback((id: string) => {
    const roomId = roomIdOfMate(id);
    if (roomId !== null) {
      setGroupMenu({ roomId, open: true });
      return;
    }
    setMenu({ profile: id, open: true });
  }, []);
  const openDetail = useCallback((profile: string) => navigation.navigate('BotDetail', { profile }), [navigation]);
  const openGroupDetail = useCallback((roomId: string) => navigation.navigate('GroupDetail', { groupId: roomId }), [navigation]);

  const handleTeamOpen = useCallback((id: string) => {
    const roomId = roomIdOfMate(id);
    if (roomId !== null) {
      openRoom(roomId);
      return;
    }
    openBot(id);
  }, [openBot, openRoom]);

  const handleCreatePress = () => {
    plusRef.current?.measureInWindow((x, y, width, height) => setCreate({ open: true, anchor: { x, y, width, height } }));
  };
  const closeCreate = () => setCreate((c) => ({ ...c, open: false }));
  const createAnd = (go: () => void) => () => { closeCreate(); go(); };
  const openSearch = () => navigation.navigate('BotSearch');
  const startNew = (profile: string) => navigation.navigate('BotChat', { profile, draftId: newDraftId() });

  const restoreHidden = async (bot: RosterBot) => {
    if (restoring) return;
    setRestoring(bot.row.name);
    try {
      await saveMeta(bot.row.name, { hidden: false });
      toast.show(`${bot.name}を一覧に戻しました`);
    } catch (e) {
      toast.show(guardMessage(e));
    } finally {
      setRestoring(null);
    }
  };

  const toggleSection = (section: ListSection) => {
    if (section.kind === 'hidden') {
      setShowHidden(!showHidden);
      return;
    }
    void Promise.resolve(updateBotsLocal((s) => toggleCollapsed(s, section.key))).catch(() => {});
  };

  const onRowLayout = useCallback((id: string, e: LayoutChangeEvent) => {
    const { y, height } = e.nativeEvent.layout;
    const prev = rowLayoutsRef.current.get(id);
    if (prev && prev.y === y && prev.height === height) return;
    rowLayoutsRef.current.set(id, { y, height });
    if (syncScheduledRef.current) return;
    syncScheduledRef.current = true;
    const run = () => { syncScheduledRef.current = false; setLayoutTick((t) => t + 1); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 0);
  }, []);

  const onBodyLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    bodySizeRef.current = { width, height };
    setBodySize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  const handleRowsSettled = useCallback((settled: boolean) => {
    setRowsSnapped(settled);
    if (!settled) setHandoffSkipped(false);
  }, []);

  const onListScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    const moved = Math.abs(y - scrollTopRef.current) > 0.5;
    scrollTopRef.current = y;
    if (moved && listing && !rowsSnappedRef.current) setHandoffSkipped(true);
  }, [listing]);

  useEffect(() => {
    setRooms([]);
    setPreviews({});
    setRoomStatus('loading');
    setProfilesFailed(false);
    setFilter('all');
    setListing(false);
    setShowHidden(false);
    setMenu({ profile: '', open: false });
    setCreate({ open: false });
    setGroupMenu({ roomId: '', open: false });
    setRowTargets(null);
    setRowsSnapped(false);
    setHandoffSkipped(false);
    scrollTopRef.current = 0;
    setRoomAttention(false);
    listRef.current?.scrollTo({ y: 0, animated: false });
  }, [account, setRoomAttention]);

  useEffect(() => {
    if (!inHub) setTabAttention('home', roster.counts.attention > 0 || roomAttention);
  }, [inHub, roster.counts.attention, roomAttention]);

  useEffect(() => {
    if (!inHub && rows.length) void updateBotsLocal((s) => baselineSeen(s, rows, Date.now())).catch(() => {});
  }, [inHub, rows]);

  useFocusEffect(useCallback(() => {
    if (state !== 'connected') {
      setRoomStatus('loading');
      return;
    }
    let active = true, generation = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const load = loadRooms.current = async () => {
      const n = ++generation;
      let list: Room[];
      try {
        list = await api.list();
      } catch (e) {
        if (!active || n !== generation) return;
        const code = e instanceof JsonRpcGatewayError ? e.code : (e as { code?: number } | null)?.code;
        const unsupported = code === JSON_RPC_METHOD_NOT_FOUND
          || (e instanceof Error && /method not found|-32601/i.test(e.message));
        if (unsupported) list = [];
        else return setRoomStatus('error');
      }
      if (!active || n !== generation) return;
      setRoomStatus('ready');
      setRooms(list);
      if (!list.length) {
        setPreviews({});
        setRoomAttention(false);
        return;
      }
      const read = await Promise.all(list.map((r) => readPreview(api, r).catch((): PreviewState => ({}))));
      if (active && n === generation) {
        setPreviews(Object.fromEntries(list.map((r, i) => [r.room_id, read[i]])));
        setRoomAttention(read.some((p) => !!p.attention));
      }
    };
    void load();
    const off = client.onEvent((e) => {
      if (e.type !== 'groups.changed') return;
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 500);
    });
    return () => { active = false; clearTimeout(timer); loadRooms.current = async () => {}; off(); };
  }, [api, client, state, setRoomAttention, account]));

  useEffect(() => {
    if (!filter.startsWith('folder:')) return;
    const next = normalizeFilter(filter, local.folders, rows);
    if (next !== filter) setFilter(next);
  }, [filter, local.folders, rows]);

  const computeTargets = useCallback((): ReadonlyMap<string, TeamRowTarget> => {
    const next = new Map<string, TeamRowTarget>();
    const viewport = bodySizeRef.current.height;
    if (viewport <= 0) return next;
    for (const { key, mateId } of targetRows) {
      const layout = rowLayoutsRef.current.get(key);
      if (!layout || layout.height <= 0) continue;
      const y = layout.y + layout.height / 2 - scrollTopRef.current;
      if (y < -layout.height / 2 || y > viewport + layout.height / 2) continue;
      next.set(mateId, { x: AVATAR_CENTER_X, y, radius: 24 });
    }
    return next;
  }, [targetRows]);

  useEffect(() => {
    if (!listing || bodySizeRef.current.height <= 0) {
      setRowTargets(null);
      return;
    }
    const next = computeTargets();
    setRowTargets((prev) => (prev && sameTargets(prev, next) ? prev : next));
  }, [listing, computeTargets, layoutTick, bodySize.height]);

  const toggleList = () => {
    setHandoffSkipped(false);
    if (listing) {
      setListing(false);
      setRowTargets(null);
      return;
    }
    setListing(true);
    setRowTargets(computeTargets());
  };

  const dateText = dateLabel(now);
  const back = inHub ? <HeaderBack label="管理に戻る" onPress={() => navigation.dispatch(BACK_TO_HUB)} /> : null;
  const headerLeft = inHub ? (
    <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, minWidth: 0 }}>
      {back}
      <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg }}>{dateText}</Text>
    </View>
  ) : (
    <View style={{ height: 44, justifyContent: 'center' }}>
      <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg }}>{dateText}</Text>
    </View>
  );
  const inboxLabel = badge > 0 ? `受信トレイ、${badge}件` : '受信トレイ';
  const headerRight = (
    <View style={{ flexDirection: 'row', gap: 2 }}>
      <HeaderCircleButton icon={listing ? 'layout-grid-circles' : 'list-filter'}
        iconSize={listing ? 22 : 21} label={listing ? '全体表示に戻す' : 'リスト表示'}
        accessibilityState={{ selected: listing }}
        onPress={toggleList} />
      <View>
        <HeaderCircleButton icon="inbox" iconSize={22} label={inboxLabel} onPress={openInbox} />
        {badge > 0 ? (
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ position: 'absolute', top: -2, right: -2, minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10,
              backgroundColor: theme.inv, borderWidth: 2, borderColor: theme.bg, alignItems: 'center', justifyContent: 'center' }}>
            <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 15, color: theme.invfg, ...TABULAR_NUMS }}>
              {badge > 99 ? '99+' : badge}
            </Text>
          </View>
        ) : null}
      </View>
      <View ref={plusRef} collapsable={false}>
        <HeaderCircleButton icon="plus" iconSize={22} strokeWidth={2.3} label="Agent またはグループを作成"
          accessibilityState={{ expanded: create.open }} onPress={handleCreatePress} />
      </View>
    </View>
  );
  const createMenu = (
    <FloatingPopover visible={create.open} onClose={closeCreate} anchor={create.anchor} align="right" width={260} accessibilityLabel="作成">
      <View style={{ padding: 6 }}>
        <PopRow icon="face" label="エージェントを作成" onPress={createAnd(() => navigation.navigate('BotEdit'))} />
        <PopRow icon="users" label="グループを作成" onPress={createAnd(() => navigation.navigate('GroupNew'))} />
      </View>
    </FloatingPopover>
  );
  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[theme.fg]}
      progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScreenHeader left={headerLeft} right={headerRight} />

      <View style={{ flex: 1, paddingTop: top, paddingBottom: bottom }}>
        <View style={{ paddingHorizontal: 22 }}>
          <Text accessibilityRole="header" accessibilityLiveRegion="polite"
            style={{ ...fontStyle('700'), fontSize: 29, lineHeight: 36, letterSpacing: -0.58, color: theme.fg }}>
            {headlineText}
          </Text>
        </View>

        {showPills ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8, flexGrow: 0 }}
            contentContainerStyle={{ paddingHorizontal: 22, paddingVertical: 4 }}>
            <View accessibilityRole="radiogroup" accessibilityLabel="絞り込み" style={{ flexDirection: 'row', gap: 6 }}>
              {options.map((o) => {
                const on = o.value === activeFilter;
                return (
                  <Tap key={o.value} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={o.label}
                    onPress={() => setFilter(o.value)}
                    style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, justifyContent: 'center',
                      backgroundColor: on ? theme.inv : theme.fill }}>
                    <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: on ? theme.invfg : theme.fg }}>
                      {o.label}
                    </Text>
                  </Tap>
                );
              })}
            </View>
          </ScrollView>
        ) : null}

        <View style={{ flex: 1, marginTop: 4 }} onLayout={onBodyLayout}>
          <TeamView
            items={teamItems}
            view={teamView}
            region={region}
            rowTargets={rowTargets}
            onRowsSettled={handleRowsSettled}
            onOpen={handleTeamOpen}
            onMenu={openMenu}
            style={{ flex: 1 }}
          />

          <ScrollView
            ref={listRef}
            style={[StyleSheet.absoluteFill, { opacity: listing ? 1 : 0 }]}
            pointerEvents={listing ? 'auto' : 'none'}
            accessibilityElementsHidden={!listing}
            importantForAccessibility={listing ? 'auto' : 'no-hide-descendants'}
            scrollEnabled={listing}
            showsVerticalScrollIndicator={false}
            onScroll={onListScroll}
            scrollEventThrottle={16}
            refreshControl={refreshControl}
            contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 16 }}
          >
            <SearchRow onPress={openSearch} />
            {listSections.map((section) => {
              const open = isSectionOpen(section);
              const count = section.kind === 'groups' ? section.rooms.length : section.bots.length;
              return (
                <React.Fragment key={section.key}>
                  <FoldHeader title={section.title} count={count} open={open} onPress={() => toggleSection(section)} />
                  {open && section.kind === 'groups' ? section.rooms.map((room) => {
                    const mateId = roomMateId(room.room_id);
                    const members = room.members ?? [];
                    const preview = previews[room.room_id];
                    const state = mateStateForRoom(preview);
                    const line = roomLine(room, preview);
                    const time = preview?.at ? timeLabel(preview.at, now) : '';
                    const stateWord = STATE_LABEL[state] ?? '';
                    const placeholder = listing && !rowsSnapped && !handoffSkipped && rowTargets?.has(mateId) === true;
                    return (
                      <ListRow
                        key={mateId}
                        avatar={<FaceCluster members={members} size={AVATAR_SIZE} />}
                        placeholder={placeholder}
                        title={room.name || 'グループ'}
                        tag={`${members.length} Agent${members.length === 1 ? '' : 's'}`}
                        state={state}
                        preview={line}
                        time={time}
                        sideActive={false}
                        accessibilityLabel={[room.name, 'グループ', `${members.length} Agent`, stateWord, line, time].filter(Boolean).join('、')}
                        menuLabel={`${room.name || 'グループ'}のメニュー`}
                        onPress={() => openRoom(room.room_id)}
                        onMenu={() => openMenu(mateId)}
                        onLayout={(e) => onRowLayout(mateId, e)}
                        highlighted={groupMenu.open && groupMenu.roomId === room.room_id}
                      />
                    );
                  }) : null}
                  {open && section.kind === 'agents' ? section.bots.map((bot) => {
                    const mateId = bot.row.name;
                    const state = mateStateForBot(bot);
                    const preview = botPreview(bot) || 'まだ会話はありません';
                    const time = timeLabel(bot.lastActive, now);
                    const stateWord = STATE_LABEL[state] ?? '';
                    const sideActive = !!status[mateId]?.sideActive;
                    const placeholder = listing && !rowsSnapped && !handoffSkipped && rowTargets?.has(mateId) === true;
                    return (
                      <ListRow
                        key={mateId}
                        avatar={<BotAvatar row={bot.row} meta={bot.meta} size={60} box={48} running={listing && bot.running} />}
                        placeholder={placeholder}
                        title={bot.name}
                        tag={bot.tag}
                        state={state}
                        preview={preview}
                        time={time}
                        sideActive={sideActive}
                        accessibilityLabel={[bot.name, bot.tag, stateWord, preview, time, bot.attention ? '要対応' : '',
                          sideActive ? 'サイドチャットに更新あり' : ''].filter(Boolean).join('、')}
                        menuLabel={`${bot.name}のメニュー`}
                        onPress={() => openBot(mateId)}
                        onMenu={() => openMenu(mateId)}
                        onLayout={(e) => onRowLayout(mateId, e)}
                        highlighted={menu.open && menu.profile === mateId}
                      />
                    );
                  }) : null}
                  {open && section.kind === 'hidden' ? section.bots.map((bot) => (
                    <HiddenRow key={bot.row.name} bot={bot} busy={restoring === bot.row.name} onRestore={() => void restoreHidden(bot)} />
                  )) : null}
                </React.Fragment>
              );
            })}
            {!listSections.length ? (
              <View style={{ paddingTop: 28, paddingHorizontal: 12, alignItems: 'center', gap: 10 }}>
                <Text style={{ ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>
                  {activeFilter === 'all' ? '表示できる Agent がありません' : '該当する Agent がいません'}
                </Text>
                {activeFilter !== 'all' ? <PillButton label="すべて表示" onPress={() => setFilter('all')} /> : null}
              </View>
            ) : null}
          </ScrollView>

          {!hasData && (teamView === 'offline' || teamView === 'error') ? (
            <StatePanel
              icon={teamView === 'offline' ? 'cloud-off' : 'circle-alert'}
              title="一覧を表示できません"
              body={teamView === 'offline' ? 'サーバーにつながると、ここに並びます。' : '接続を確認して、もう一度試してください。'}
              action={
                <PillButton label="再接続" icon="refresh-cw" onPress={refresh}
                  disabled={refreshing || state === 'connecting'} style={{ marginTop: 8 }} />
              }
              refreshControl={refreshControl}
            />
          ) : null}

          {teamView === 'loading' ? (
            <View accessible accessibilityLabel="Agent 一覧を読み込んでいます"
              style={[StyleSheet.absoluteFill, { backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center' }]}>
              <Spinner size={20} />
            </View>
          ) : null}

          {teamView === 'empty' ? (
            <StatePanel
              title="最初のエージェントを作成してください"
              body={'名前と役割を決めるだけで作成できます。\n記憶とスキルは、エージェントごとに独立しています。'}
              action={
                <PrimaryButton label="エージェントを作成" icon="plus" onPress={() => navigation.navigate('BotEdit')}
                  style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
              }
              refreshControl={refreshControl}
            />
          ) : null}

          {noVisibleInTeam && activeFilter !== 'all' ? (
            <CenterMessage icon="list-filter" title="該当する Agent がいません"
              body={'絞り込みを解除すると、\nすべての Agent が表示されます。'}
              actionLabel="すべて表示" onAction={() => setFilter('all')} />
          ) : null}

          {noVisibleInTeam && activeFilter === 'all' && roster.hidden.length > 0 ? (
            <CenterMessage icon="eye-off" title={`非表示の Agent が ${roster.hidden.length} 人います`}
              body={'リストの「非表示」から、\nいつでも一覧に戻せます。'}
              actionLabel="非表示の Agent を表示"
              onAction={() => {
                setShowHidden(true);
                setHandoffSkipped(false);
                setListing(true);
                setRowTargets(computeTargets());
                setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
              }} />
          ) : null}
        </View>
      </View>

      {createMenu}
      <BotMenuSheet
        profile={menu.profile}
        visible={menu.open}
        onClose={() => setMenu((m) => ({ ...m, open: false }))}
        onChat={() => startNew(menu.profile)}
        onEdit={() => navigation.navigate('BotEdit', { profile: menu.profile })}
        onDetail={() => openDetail(menu.profile)}
        onComputer={() => navigation.navigate('Computer', { profile: menu.profile })}
      />
      <GroupMenuSheet
        room={menuRoom}
        visible={groupMenu.open && !!menuRoom}
        onClose={() => setGroupMenu((g) => ({ ...g, open: false }))}
        onOpen={() => { const id = groupMenu.roomId; setGroupMenu((g) => ({ ...g, open: false })); openRoom(id); }}
        onDetail={() => { const id = groupMenu.roomId; setGroupMenu((g) => ({ ...g, open: false })); openGroupDetail(id); }}
      />
      {toast.node}
    </View>
  );
}
