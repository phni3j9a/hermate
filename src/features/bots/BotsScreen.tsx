// D-Bots / D-BotsEmpty: the Agents on a stage (AgentStage) over the sheet that lists them in collapsible folders, with the
// running / needs-you pill (→ Inbox), the groups (two-line rows with their newest message), the hidden Bots at the foot,
// the create popover on +, the long-press menu (D-BotMenu, its Bot's row lit while it is open) and the quick-send dock over
// the tab bar while a Bot is shown.
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { GroupIcon, RoomRow, useGroups, type GroupIconName, type RoomPreview } from '../groups/group-parts';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { interpolateColor, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  SectionLabel, FloatingPopover, HeaderBack, HeaderCircleButton, PeekFace, PeekPage, PressableRow, PrimaryButton, ScreenHeader, Spinner,
  TAB_ROW, Tap, agentPalette, faceOf, setTabAttention, useDockFoot, useDockPad, useHeaderPad, useKeyboardHeight, usePeekSize, useReducedMotion,
  type FloatingPopoverProps,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { baselineSeen, toggleCollapsed } from '../../hermes/bots/local-state';
import { buildRoster, stripPreviewMarkdown, timeLabel, type RosterBot } from '../../hermes/bots/roster';
import { timeline } from '../../hermes/groups/group-format';
import { BACK_TO_HUB, InHub } from '../../navigation/hub-mode';
import type { BotsStackScreenProps } from '../../navigation/types';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { AgentStage, StageWords } from './AgentStage';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { BotMenuSheet } from './BotMenuSheet';
import { newDraftId } from './conversation';
import { QuickSendDock } from './QuickSendDock';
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
      <Text style={{ ...fontStyle('600'), fontSize: 13, color: theme.fg2 }}>{title}</Text>
      <Turn name={chevron} turned={down ? !open : open} angle={down ? -90 : 90} />
      {count != null ? <Text style={{ marginLeft: 3, ...fontStyle('500'), fontSize: 13, color: theme.fg2, ...TABULAR_NUMS }}>{count}</Text> : null}
      {dot ? <View style={{ marginLeft: 5, width: 7, height: 7, borderRadius: 3.5, backgroundColor: theme.yellow }} /> : null}
    </Tap>
  );
}

/** `highlighted`: its long-press menu is open (D-BotMenu lights the row navpill). */
function BotRow({ bot, now, onPress, onMenu, highlighted }: { bot: RosterBot; now: Date; onPress: () => void; onMenu: () => void; highlighted?: boolean }) {
  const { theme } = useTheme();
  const time = bot.running ? 'いま' : timeLabel(bot.lastActive, now);
  const preview = bot.preview || 'まだ会話はありません';
  const state = bot.attention ? `承認待ち${bot.attentionText ? `、${bot.attentionText}` : ''}`
    : bot.running ? `実行中${bot.preview ? `、${bot.preview}` : ''}` : preview;
  const mark = bot.attention ? 'attention' : bot.unread > 0 ? 'unread' : null;
  const lead = (icon: React.ReactNode, word: string, rest?: string) => (
    <View style={{ minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {icon}
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>
        <Text style={fontStyle('600')}>{word}</Text>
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
      {highlighted ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.navpill }]} /> : null}
      <BotAvatar row={bot.row} meta={bot.meta} size={60} box={48} running={bot.running} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text numberOfLines={1} style={[
            { ...fontStyle('600'), fontSize: 16, lineHeight: 22, color: theme.fg },
            bot.tag ? { flexShrink: 0, maxWidth: '65%' } : { flexShrink: 1 },
          ]}>{bot.name}</Text>
          {bot.tag ? <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, ...fontStyle(), fontSize: 12, color: theme.fg2 }}>{bot.tag}</Text> : null}
        </View>
        {bot.attention ? lead(<BotIcon name="shield-alert" size={15} strokeWidth={2.2} color={theme.yellow} />, '承認待ち', bot.attentionText)
          : bot.running ? lead(<View style={{ marginHorizontal: 1 }}><Spinner size={13} /></View>, '実行中', bot.preview)
          : <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: bot.unread > 0 && bot.preview ? theme.fg : theme.fg2 }}>{preview}</Text>}
      </View>
      {mark ? (
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 22, color: theme.fg2, ...TABULAR_NUMS }}>{time}</Text>
          {mark === 'unread' ? (
            <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: theme.badge, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ ...fontStyle('700'), fontSize: 12, color: theme.fg, ...TABULAR_NUMS }}>{bot.unread > 99 ? '99+' : bot.unread}</Text>
            </View>
          ) : (
            <View style={{ height: 20, justifyContent: 'center' }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.yellow }} />
            </View>
          )}
        </View>
      ) : time ? (
        <Text style={{ alignSelf: 'flex-start', marginTop: 12, ...fontStyle(), fontSize: 12, lineHeight: 22, color: theme.fg2, ...TABULAR_NUMS }}>{time}</Text>
      ) : null}
    </PressableRow>
  );
}

/** STYLES poprow: 48 dp, a 20 dp icon and a 15/500 label; the pressed fill is PressableRow's layer. */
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

type Box = NonNullable<FloatingPopoverProps['anchor']>;

/** A room's newest message (from its last 20 events) and whether it waits on the user; a failed read leaves that part out. */
async function readPreview(api: ReturnType<typeof useGroups>, room: Room): Promise<RoomPreview> {
  const tail = (latest: number) => api.log(room.room_id, Math.max(0, latest - 20), 20);
  const [state, events] = await Promise.all([
    api.state(room.room_id).catch(() => null),
    // latest_seq may be missing from the list (older gateways): the first page then names the real end
    tail(room.latest_seq ?? 0)
      .then((page) => (page.has_more && page.latest_seq > (room.latest_seq ?? 0) ? tail(page.latest_seq) : page))
      .then((page) => page.events, () => []),
  ]);
  const last = timeline(events, room.members).reverse().find((i) => i.kind === 'bot' || i.kind === 'user');
  const driver = state?.driver_status;
  return {
    text: last && stripPreviewMarkdown(last.body),
    who: last && (last.kind === 'user' ? 'あなた' : last.label),
    at: (last ? events.find((e) => e.event_id === last.key) : events[events.length - 1])?.created_at,
    attention: !!driver && (driver.blocked || !!driver.pending_actions?.length),
  };
}

// The most recent focused roster owns the room previews; only the permanent Agents tab writes the dot.
export const RoomAttention = createContext<[boolean, (on: boolean) => void]>([false, () => {}]);

export function BotsScreen({ navigation }: BotsStackScreenProps<'BotsHome'>) {
  const inHub = useContext(InHub);
  const [roomAttention, setRoomAttention] = useContext(RoomAttention);
  const { width, fontScale } = useWindowDimensions();
  const back = inHub ? <HeaderBack label="Hub に戻る" onPress={() => navigation.dispatch(BACK_TO_HUB)} /> : null;
  const { theme } = useTheme();
  const focused = useIsFocused();
  const inset = useSafeAreaInsets().top;
  const client = useHermesClient();
  const { state, profiles: rows } = useAuthState();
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
  const [showHidden, setShowHidden] = useState(false);
  const [menu, setMenu] = useState({ profile: '', open: false });
  const [refreshing, setRefreshing] = useState(false);
  const roster = useMemo(() => buildRoster(rows, { folders: local.folders, status, seen: local.seen, filter: 'all' }),
    [rows, local.folders, local.seen, status]);
  // the quick-send recipients: every shown Bot in roster order (folded sections included)
  const shown = useMemo(() => roster.sections.flatMap((s) => s.bots), [roster]);
  const docked = shown.length > 0;
  // Who stands in the middle, and gets what is typed: the one who waits for the person, else the first, until another is
  // picked. Starting to type settles it, so a message never changes hands under the finger.
  const [picked, setPicked] = useState('');
  const [typing, setTyping] = useState(false);
  const found = shown.findIndex((b) => b.row.name === picked);
  const middle = found >= 0 ? found : Math.max(0, shown.findIndex((b) => b.attention));
  const hero = shown[middle];
  const pick = (i: number) => { if (shown[i]) setPicked(shown[i].row.name); };
  const pos = useSharedValue(middle);
  const size = usePeekSize(), edge = Math.round(inset + 58 + size * 0.57);
  const asleep = state === 'offline' || state === 'auth_expired';
  const fields = useMemo(() => shown.map((b) => agentPalette(faceOf(b.face), theme).field), [shown, theme]);
  // always a colour: a style that stops naming one keeps the last it had
  const plain = agentPalette(faceOf(hero?.face), theme).field;
  const field = useAnimatedStyle(() => ({
    backgroundColor: fields.length > 1 ? interpolateColor(pos.value, fields.map((_, i) => i), fields) : plain,
  }), [fields, plain]);
  const keyboard = useKeyboardHeight(), foot = useDockFoot();
  // with the keyboard up the dock rides on it: the last rows stay reachable above it
  const bottom = useDockPad(docked ? 'dock' : 'dockt') + (docked ? Math.max(0, keyboard - TAB_ROW - foot) : 0);
  const now = new Date();

  const api = useGroups();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomStatus, setRoomStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  // A successful profiles.list (including on reconnect) replaces the snapshot and clears its failed refresh.
  const [failedProfiles, setFailedProfiles] = useState<typeof rows | null>(null);
  const [previews, setPreviews] = useState<Record<string, RoomPreview>>({});
  const attention = roster.counts.attention + rooms.filter((r) => previews[r.room_id]?.attention).length;
  const running = roster.counts.running + inbox.items.filter((i) => i.running).length;

  // the Inbox store sets the same dot from unread results + approvals; add what only the roster knows (clarify)
  const inboxAttention = needsAttention(inbox.items, inbox.approvals);
  // (again after each Inbox refresh: its store sets the dot from its own part alone)
  useEffect(() => {
    if (!inHub) setTabAttention('agents', inboxAttention || roster.counts.attention > 0 || roomAttention);
  }, [inHub, inbox.items, inbox.approvals, inboxAttention, roster.counts.attention, roomAttention]);
  // a Bot seen for the first time starts read
  useEffect(() => { if (!inHub && rows.length) void updateBotsLocal((s) => baselineSeen(s, rows, Date.now())).catch(() => {}); }, [inHub, rows]);

  const loadRooms = useRef<() => Promise<void>>(async () => {});
  useFocusEffect(useCallback(() => {
    if (state !== 'connected') {
      setRoomStatus('loading');
      return;
    }
    let active = true, generation = 0, timer: ReturnType<typeof setTimeout> | undefined;
    // A failed read keeps the last list (a transient error must not hide the groups); the previews follow quietly.
    const load = loadRooms.current = async () => {
      const n = ++generation;
      const list = await api.list().catch(() => null);
      if (!active || n !== generation) return;
      if (!list) return setRoomStatus('error');
      setRoomStatus('ready');
      setRooms(list);
      const read = await Promise.all(list.map((r) => readPreview(api, r).catch((): RoomPreview => ({}))));
      if (active && n === generation) {
        setPreviews(Object.fromEntries(list.map((r, i) => [r.room_id, read[i]])));
        setRoomAttention(read.some(preview => !!preview.attention));
      }
    };
    void load();
    const off = client.onEvent((e) => {
      if (e.type !== 'groups.changed') return;
      clearTimeout(timer); // a burst of changes reads once
      timer = setTimeout(() => void load(), 500);
    });
    return () => { active = false; clearTimeout(timer); loadRooms.current = async () => {}; off(); };
  }, [api, client, state, setRoomAttention]));
  const refresh = () => {
    if (state !== 'connected') {
      void client.reconnect().catch(() => {});
      return;
    }
    if (refreshing) return;
    setRefreshing(true);
    Promise.all([client.refreshProfiles().catch(() => setFailedProfiles(rows)), loadRooms.current()])
      .finally(() => setRefreshing(false));
  };

  // the create menu hangs from + (mock: right 12, under the header)
  const plusRef = useRef<React.ComponentRef<typeof View>>(null);
  const [create, setCreate] = useState<{ open: boolean; anchor?: Box }>({ open: false });
  const closeCreate = () => setCreate((c) => ({ ...c, open: false }));
  const createAnd = (go: () => void) => () => { closeCreate(); go(); };
  const createMenu = (
    <FloatingPopover visible={create.open} onClose={closeCreate} anchor={create.anchor} align="right" width={260} accessibilityLabel="作成">
      <View style={{ padding: 6 }}>
        <PopRow icon="face" label="新しい Agent" onPress={createAnd(() => navigation.navigate('BotEdit'))} />
        <PopRow icon="users" label="新しいグループチャット" onPress={createAnd(() => navigation.navigate('GroupNew'))} />
      </View>
    </FloatingPopover>
  );
  const plus = (
    <View ref={plusRef} collapsable={false}>
      <HeaderCircleButton icon="plus" strokeWidth={2.3} label="Agent またはグループを作成" accessibilityState={{ expanded: create.open }}
        onPress={() => plusRef.current?.measureInWindow((x, y, width, height) => setCreate({ open: true, anchor: { x, y, width, height } }))} />
    </View>
  );
  // the one talked to last stands in the middle on the way back
  const open = (profile: string) => { setPicked(profile); navigation.navigate('BotChat', { profile }); };
  const openMenu = (profile: string) => setMenu({ profile, open: true });
  const startNew = (profile: string) => navigation.navigate('BotChat', { profile, draftId: newDraftId() });
  const row = (bot: RosterBot) => (
    <BotRow key={bot.row.name} bot={bot} now={now} onPress={() => open(bot.row.name)} onMenu={() => openMenu(bot.row.name)}
      highlighted={menu.open && menu.profile === bot.row.name} />
  );

  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={refresh} progressViewOffset={top}
    colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />;

  if (!rows.length && !rooms.length) {
    const connected = state === 'connected';
    const failed = failedProfiles === rows || roomStatus === 'error';
    const empty = connected && !failed && roomStatus === 'ready' && !refreshing;
    const [title, body] = !connected ? ['Agent 一覧を表示できません', 'サーバーにつながると、ここに並びます。']
      : failed ? ['Agent 一覧を読み込めませんでした', '接続を確認して、もう一度試してください。']
      : empty ? ['Agent はまだありません', '名前と役割を決めるだけで作れます。\n記憶とスキルは Agent ごとに分かれます。'] : ['', ''];
    return (
      <>
        <PeekPage edge={edge} field={agentPalette('haru', theme).field} refreshControl={refreshControl} style={{ paddingBottom: bottom }}
          stage={(scroll) => <PeekFace name="haru" size={size} edge={edge} scroll={scroll} live={focused}
            mood={!connected ? 'asleep' : empty || failed ? 'idle' : 'thinking'} />}
          header={(reveal) => empty || back ? <ScreenHeader reveal={reveal} left={back} right={empty ? plus : undefined} /> : null}>
          {title ? (
            <View style={{ paddingTop: 28, paddingHorizontal: 24, alignItems: 'flex-start' }}>
              <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 24, lineHeight: 34, color: theme.fg }}>{title}</Text>
              <Text style={{ marginTop: 8, ...fontStyle(), fontSize: 15, lineHeight: 25, color: theme.fg2 }}>{body}</Text>
              {empty ? <PrimaryButton label="Agent を作成" icon="plus" onPress={() => navigation.navigate('BotEdit')} style={{ marginTop: 22, paddingLeft: 22, paddingRight: 28 }} />
                : <PrimaryButton label={connected ? '再読み込み' : '再接続'} icon="refresh-cw" onPress={refresh}
                    disabled={refreshing || state === 'connecting'} style={{ marginTop: 22, paddingLeft: 22, paddingRight: 28 }} />}
            </View>
          ) : (
            <View accessible accessibilityLabel="Agent 一覧を読み込んでいます" style={{ paddingTop: 48, alignItems: 'center' }}>
              <Spinner size={20} />
            </View>
          )}
        </PeekPage>
        {empty ? createMenu : null}
      </>
    );
  }

  const search = <HeaderCircleButton icon="search" iconSize={21} label="Agent とメッセージを検索" onPress={() => navigation.navigate('BotSearch')} />;
  const inboxLabel = `実行中 ${running}、要対応 ${attention}。受信トレイを開く`;
  const compact = width < (inHub ? 234 : 184) + (6 + String(running).length + String(attention).length) * 13 * fontScale;
  const header = (reveal: SharedValue<number>) => (
    <ScreenHeader
      reveal={reveal}
      left={back ?? search}
      center={compact ? <HeaderCircleButton icon="mail" label={inboxLabel} onPress={() => navigation.navigate('Inbox')} /> :
        <Tap accessibilityLabel={inboxLabel} onPress={() => navigation.navigate('Inbox')}
          style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
            flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          {([['実行中', running, theme.blue], ['要対応', attention, theme.yellow]] as const).map(([label, n, color]) => (
            <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Dot color={color} pulse={label === '実行中' && n > 0} />
              <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
              <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg, ...TABULAR_NUMS }}>{n}</Text>
            </View>
          ))}
        </Tap>
      }
      right={inHub ? <View style={{ flexDirection: 'row', gap: 6 }}>{search}{plus}</View> : plus}
    />
  );
  const lone = roster.sections.length === 1 && roster.sections[0].key === 'none';
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <PeekPage edge={edge} field={plain} fieldStyle={field} refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled" style={{ paddingBottom: bottom }} header={header}
        stage={(scroll) => hero ? (
          <AgentStage bots={shown} index={middle} onIndex={pick} onOpen={open} onMenu={openMenu} pos={pos} scroll={scroll} edge={edge} size={size}
            typing={typing} asleep={asleep} live={focused} />
        ) : <PeekFace name="haru" size={size} edge={edge} scroll={scroll} live={focused} />}>
        {hero ? (
          <StageWords bot={hero} index={middle} pos={pos} asleep={asleep} onOpen={() => open(hero.row.name)} onMenu={() => openMenu(hero.row.name)}
            onStep={{ next: middle < shown.length - 1 ? () => pick(middle + 1) : undefined, previous: middle > 0 ? () => pick(middle - 1) : undefined }} />
        ) : (
          <Text accessibilityRole="header" style={{ paddingTop: 24, paddingBottom: 8, paddingHorizontal: 24, ...fontStyle('700'), fontSize: 20, lineHeight: 30, color: theme.fg }}>
            {roster.hidden.length ? 'Agent はすべて非表示です' : 'Agent はまだありません'}
          </Text>
        )}
        {/* a single Agent is already on the stage */}
        {lone && shown.length === 1 ? null : roster.sections.map((s) => {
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

        {rooms.length > 0 && <>
          <SectionLabel>グループ</SectionLabel>
          {rooms.map(room => <RoomRow key={room.room_id} room={room} preview={previews[room.room_id]} now={now}
            onPress={() => navigation.navigate('Group', { groupId: room.room_id })} />)}
        </>}
        {roster.hidden.length ? (
          <>
            <SectionToggle title="非表示の Agent" chevron="chevron-right" count={roster.hidden.length} open={showHidden}
              onPress={() => setShowHidden((v) => !v)} />
            {showHidden ? roster.hidden.map(row) : null}
          </>
        ) : null}
      </PeekPage>

      {hero ? (
        <QuickSendDock bots={shown} bot={hero} onPick={setPicked} onSent={open}
          onTyping={(on) => { setTyping(on); if (on) setPicked(hero.row.name); }} />
      ) : (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: TAB_ROW + foot + 14,
            backgroundImage: `linear-gradient(${theme.bg0}, ${theme.bg} 18px)`,
          }}
        />
      )}

      {createMenu}
      <BotMenuSheet profile={menu.profile} visible={menu.open} onClose={() => setMenu((m) => ({ ...m, open: false }))}
        onChat={() => startNew(menu.profile)} onEdit={() => navigation.navigate('BotEdit', { profile: menu.profile })}
        onComputer={() => navigation.navigate('Computer', { profile: menu.profile })} />
    </View>
  );
}
