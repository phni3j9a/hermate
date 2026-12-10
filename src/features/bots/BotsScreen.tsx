// D-Bots / D-BotsEmpty: the Bot roster in collapsible folders, with the running / needs-you pill (→ Inbox), a filter
// row while anything is running or waiting, the hidden Bots at the foot, and the long-press menu (D-BotMenu).
// The quick-send dock is not implemented.
import { useFocusEffect } from '@react-navigation/native';
import { GroupIcon, RoomRow, SheetRow, useGroups } from '../groups/group-parts';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  AppIcon, BottomSheet, SectionLabel, BotFace, EmptyState, HeaderCircleButton, PressableRow, PrimaryButton, ScreenHeader, Spinner, Tap, setTabAttention,
  useDockPad, useHeaderPad, useReducedMotion,
} from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import { baselineSeen, toggleCollapsed } from '../../hermes/bots/local-state';
import { buildRoster, timeLabel, type RosterBot, type RosterFilter } from '../../hermes/bots/roster';
import type { MainTabScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { BotMenuSheet } from './BotMenuSheet';
import { updateBotsLocal, useBotsLocal, useRosterStatus } from './bots-store';
import { needsAttention } from '../notifications/inbox-model';
import { useInbox } from '../notifications/use-inbox';

/** A chevron that turns (.16 s) between its two angles. */
function Turn({ name, turned, angle }: { name: 'chevron-down' | 'chevron-right'; turned: boolean; angle: number }) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(turned ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: turned ? 1 : 0, duration: reduced ? 0 : 160, easing: Easing.ease, useNativeDriver: true }).start();
  }, [turned, reduced, v]);
  const rotate = v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${angle}deg`] });
  return <Animated.View style={{ transform: [{ rotate }] }}><BotIcon name={name} size={15} strokeWidth={2.4} color={theme.fg2} /></Animated.View>;
}

/** The 7 dp status dot; `pulse` breathes like the mock's hm-pulse (1.4 s). */
function Dot({ color, pulse }: { color: string; pulse?: boolean }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!pulse || reduced) return void v.setValue(0);
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced, v]);
  return (
    <Animated.View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: color,
      opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }),
      transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }) }] }} />
  );
}

/** A section's h2 (13/600 fg2) as a button; the chevron-down turns to -90° while folded. */
function SectionToggle({ title, open, dot, onPress, chevron = 'chevron-down', count }: {
  title: string; open: boolean; dot?: boolean; onPress: () => void; chevron?: 'chevron-down' | 'chevron-right'; count?: number;
}) {
  const { theme } = useTheme();
  const down = chevron === 'chevron-down';
  return (
    <Tap accessibilityLabel={`${title}${count != null ? ` ${count} 件` : ''}${dot ? '、要対応あり' : ''}`}
      accessibilityState={{ expanded: open }} onPress={onPress}
      style={{ alignSelf: 'flex-start', height: 44, marginTop: down ? -2 : 4, marginBottom: down ? -2 : 0, paddingTop: down ? 4 : 0, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      <Text style={{ fontSize: 13, fontWeight: '600', color: theme.fg2 }}>{title}</Text>
      <Turn name={chevron} turned={down ? !open : open} angle={down ? -90 : 90} />
      {count != null ? <Text style={{ marginLeft: 3, fontSize: 13, fontWeight: '500', color: theme.fg2 }}>{count}</Text> : null}
      {dot ? <View style={{ marginLeft: 5, width: 7, height: 7, borderRadius: 3.5, backgroundColor: theme.yellow }} /> : null}
    </Tap>
  );
}

function BotRow({ bot, now, onPress, onMenu }: { bot: RosterBot; now: Date; onPress: () => void; onMenu: () => void }) {
  const { theme } = useTheme();
  const time = bot.running ? 'いま' : timeLabel(bot.lastActive, now);
  const preview = bot.preview || 'まだ会話はありません';
  const state = bot.attention ? `承認待ち${bot.attentionText ? `、${bot.attentionText}` : ''}`
    : bot.running ? `実行中${bot.preview ? `、${bot.preview}` : ''}` : preview;
  const mark = bot.attention ? 'attention' : bot.unread > 0 ? 'unread' : null;
  const lead = (icon: React.ReactNode, word: string, rest?: string) => (
    <View style={{ minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {icon}
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 14, lineHeight: 20, color: theme.fg }}>
        <Text style={{ fontWeight: '600' }}>{word}</Text>
        {rest ? <Text style={{ color: theme.fg2 }}>{` · ${rest}`}</Text> : null}
      </Text>
    </View>
  );
  return (
    <PressableRow onPress={onPress} onLongPress={onMenu} delayLongPress={400}
      accessibilityLabel={[`${bot.name}${bot.tag ? `、${bot.tag}` : ''}`, state, time, mark === 'unread' ? `未読 ${bot.unread} 件` : ''].filter(Boolean).join('。')}
      accessibilityHint="長押しでメニュー"
      accessibilityActions={[{ name: 'longpress', label: 'メニューを開く' }]}
      onAccessibilityAction={(e) => e.nativeEvent.actionName === 'longpress' && onMenu()}
      style={{ height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <BotAvatar row={bot.row} meta={bot.meta} size={60} box={48} running={bot.running} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text numberOfLines={1} style={[
            { fontSize: 16, fontWeight: '600', lineHeight: 22, color: theme.fg },
            bot.tag ? { flexShrink: 0, maxWidth: '65%' } : { flexShrink: 1 },
          ]}>{bot.name}</Text>
          {bot.tag ? <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 12, color: theme.fg2 }}>{bot.tag}</Text> : null}
        </View>
        {bot.attention ? lead(<BotIcon name="shield-alert" size={15} strokeWidth={2.2} color={theme.yellow} />, '承認待ち', bot.attentionText)
          : bot.running ? lead(<View style={{ marginHorizontal: 1 }}><Spinner size={13} /></View>, '実行中', bot.preview)
          : <Text numberOfLines={1} style={{ fontSize: 14, lineHeight: 20, color: bot.unread > 0 && bot.preview ? theme.fg : theme.fg2 }}>{preview}</Text>}
      </View>
      {mark ? (
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text style={{ fontSize: 12, lineHeight: 22, color: theme.fg2 }}>{time}</Text>
          {mark === 'unread' ? (
            <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: theme.badge, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: theme.fg }}>{bot.unread > 99 ? '99+' : bot.unread}</Text>
            </View>
          ) : (
            <View style={{ height: 20, justifyContent: 'center' }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.yellow }} />
            </View>
          )}
        </View>
      ) : time ? (
        <Text style={{ alignSelf: 'flex-start', marginTop: 12, fontSize: 12, lineHeight: 22, color: theme.fg2 }}>{time}</Text>
      ) : null}
    </PressableRow>
  );
}

/** A filter chip (STYLES chip) in a 44 dp target; the chosen one is inv. */
function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={label} onPress={onPress}
      style={{ height: 44, justifyContent: 'center' }}>
      <View style={{ height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: 'center' }}>
        <View style={[StyleSheet.absoluteFill, { borderRadius: 13, backgroundColor: on ? theme.inv : theme.fill }]} />
        <Text style={{ fontSize: 13, fontWeight: '500', lineHeight: 20, color: on ? theme.invfg : theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

const NO_MATCH: Record<RosterFilter, string> = { all: '', running: '実行中の Bot はありません', attention: '要対応の Bot はありません' };

export function BotsScreen({ navigation }: MainTabScreenProps<'Bots'>) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const rows = useProfiles();
  const local = useBotsLocal();
  const chats = useRosterStatus(rows);
  // 1D's Inbox store: approvals a Bot waits on (any waiting session of its profile) and routine runs in progress.
  // Mounting it here also keeps its Bot-tab dot live (use-inbox.ts useInboxSummary note).
  const inbox = useInbox();
  const status = useMemo(() => {
    const out = { ...chats };
    for (const a of inbox.approvals) {
      const name = a.bot || a.profile;
      if (!out[name]?.attention) out[name] = { ...out[name], attention: true, attentionText: a.description || a.command };
    }
    return out;
  }, [chats, inbox.approvals]);
  const top = useHeaderPad();
  const bottom = useDockPad('dockt');
  const [filter, setFilter] = useState<RosterFilter>('all');
  const [showHidden, setShowHidden] = useState(false);
  const [menu, setMenu] = useState({ profile: '', open: false });
  const [refreshing, setRefreshing] = useState(false);
  const roster = useMemo(() => buildRoster(rows, { folders: local.folders, status, seen: local.seen, filter }),
    [rows, local.folders, local.seen, status, filter]);
  const { attention } = roster.counts;
  const running = roster.counts.running + inbox.items.filter((i) => i.running).length;
  const now = new Date();

  // the Inbox store sets the same dot from unread results + approvals; add what only the roster knows (clarify)
  const inboxAttention = needsAttention(inbox.items, inbox.approvals);
  useEffect(() => { setTabAttention('bots', inboxAttention || attention > 0); }, [inboxAttention, attention]);
  // a Bot seen for the first time starts read
  useEffect(() => { if (rows.length) void updateBotsLocal((s) => baselineSeen(s, rows, Date.now())).catch(() => {}); }, [rows]);

  const api = useGroups();
  const { state } = useAuthState();
  const [rooms, setRooms] = useState<Room[]>([]), [chooseCreate, setChooseCreate] = useState(false);
  const loadRooms = useRef<() => Promise<void>>(async () => {});
  useFocusEffect(useCallback(() => {
    let active = true, generation = 0;
    // A failed read keeps the last list (a transient error must not hide the groups).
    const load = loadRooms.current = async () => {
      const n = ++generation;
      const rooms = await api.list().catch(() => null);
      if (active && rooms && n === generation) setRooms(rooms);
    };
    void load();
    const off = client.onEvent(e => { if (e.type === 'groups.changed') void load(); });
    return () => { active = false; loadRooms.current = async () => {}; off(); };
  }, [api, client, state]));
  const refresh = () => {
    setRefreshing(true);
    Promise.all([Promise.resolve().then(() => client.refreshProfiles()).catch(() => {}), loadRooms.current()])
      .finally(() => setRefreshing(false));
  };
  const createSheet = <BottomSheet title="作成" visible={chooseCreate} onClose={() => setChooseCreate(false)}>
    <View style={{ marginTop: 6 }}>
      <SheetRow lead={<AppIcon name="face" size={20} />} title="新しい Bot" onPress={() => { setChooseCreate(false); navigation.navigate('BotEdit'); }} />
      <SheetRow lead={<GroupIcon name="users" size={20} />} title="新しいグループチャット" onPress={() => { setChooseCreate(false); navigation.navigate('GroupNew'); }} />
    </View>
  </BottomSheet>;
  const create = () => navigation.navigate('BotEdit');
  const open = (profile: string) => navigation.navigate('BotChat', { profile });
  const row = (bot: RosterBot) => (
    <BotRow key={bot.row.name} bot={bot} now={now} onPress={() => open(bot.row.name)} onMenu={() => setMenu({ profile: bot.row.name, open: true })} />
  );
  const plus = <HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="作成" onPress={() => setChooseCreate(true)} />;

  if (!rows.length && !rooms.length) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: bottom }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}>
          <EmptyState
            mark={<View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ marginBottom: 4 }}><BotFace name="haru" size={96} /></View>}
            title="Bot はまだありません"
            body={'名前と役割を決めるだけで作れます。\n記憶とスキルは Bot ごとに分かれます。'}>
            <PrimaryButton label="Bot を作成" icon="plus" onPress={create} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
          </EmptyState>
        </ScrollView>
        <ScreenHeader right={plus} />{createSheet}
      </View>
    );
  }

  const lone = roster.sections.length === 1 && roster.sections[0].key === 'none';
  const filters = roster.counts.running + attention > 0 || filter !== 'all';
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: top, paddingBottom: bottom }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} progressViewOffset={top}
          colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}>
        {filters ? (
          <View accessibilityRole="radiogroup" accessibilityLabel="表示する Bot" style={{ marginTop: -6, paddingHorizontal: 16, flexDirection: 'row', gap: 8 }}>
            <Chip label="すべて" on={filter === 'all'} onPress={() => setFilter('all')} />
            <Chip label={`実行中 ${roster.counts.running}`} on={filter === 'running'} onPress={() => setFilter('running')} />
            <Chip label={`要対応 ${attention}`} on={filter === 'attention'} onPress={() => setFilter('attention')} />
          </View>
        ) : null}

        {roster.sections.map((s) => {
          const open = lone || !local.collapsed[s.key];
          return (
            <React.Fragment key={s.key}>
              {lone ? null : (
                <View accessibilityRole="header">
                  <SectionToggle title={s.title} open={open} dot={!open && s.attention}
                    onPress={() => void updateBotsLocal((st) => toggleCollapsed(st, s.key)).catch(() => {})} />
                </View>
              )}
              {open ? s.bots.map(row) : null}
            </React.Fragment>
          );
        })}

        {filter !== 'all' && !roster.sections.length && !roster.hidden.length ? (
          <Text style={{ paddingHorizontal: 16, paddingTop: 12, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{NO_MATCH[filter]}</Text>
        ) : null}

        {filter === 'all' && rooms.length > 0 && <>
          <SectionLabel>グループ</SectionLabel>
          {rooms.map(room => <RoomRow key={room.room_id} room={room} onPress={() => navigation.navigate('Group', { groupId: room.room_id })} />)}
        </>}
        {roster.hidden.length ? (
          <>
            <SectionToggle title="非表示の Bot" chevron="chevron-right" count={roster.hidden.length} open={showHidden}
              onPress={() => setShowHidden((v) => !v)} />
            {showHidden ? roster.hidden.map(row) : null}
          </>
        ) : null}
      </ScrollView>

      <ScreenHeader
        left={<HeaderCircleButton icon="search" iconSize={21} label="Bot とメッセージを検索" onPress={() => navigation.navigate('BotSearch')} />}
        center={
          <Tap accessibilityLabel={`実行中 ${running}、要対応 ${attention}。受信トレイを開く`} onPress={() => navigation.navigate('Inbox')}
            style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
              flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            {([['実行中', running, theme.blue], ['要対応', attention, theme.yellow]] as const).map(([label, n, color]) => (
              <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Dot color={color} pulse={label === '実行中' && n > 0} />
                <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
                <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: '600', color: theme.fg }}>{n}</Text>
              </View>
            ))}
          </Tap>
        }
        right={plus}
      />

      {createSheet}
      <BotMenuSheet profile={menu.profile} visible={menu.open} onClose={() => setMenu((m) => ({ ...m, open: false }))}
        onChat={() => open(menu.profile)} onEdit={() => navigation.navigate('BotEdit', { profile: menu.profile })} />
    </View>
  );
}
