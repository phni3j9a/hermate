// Team screen (#224 Phase 3): the shared Skia team view, headline and filter pills, with the list view as a
// handoff overlay (rowTargets / onRowsSettled) over the same world. Which of the two is shown is remembered on the
// device; in the list the canvas rests and only the faces at work move. Bot/group menus and recovery paths come
// from the existing stores and screens.
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState, BackHandler, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions,
  type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BotFace, EmptyState, FloatingPopover, HeaderCircleButton, PillButton, PressableRow,
  PrimaryButton, ScreenHeader, Spinner, TAB_ROW, Tap, useDockFoot, useDockPad, useHeaderPad, useKeyboardHeight,
  type FloatingPopoverProps, type IconName,
} from '../../components';
import { readBotMeta, displayName, botTag } from '../../hermes/bots/bot-meta';
import { baselineSeen, folderChoices, pushRecent, setGroupPref, toggleCollapsed, type GroupPrefs } from '../../hermes/bots/local-state';
import { canonicalIds, buildRoster, stripPreviewMarkdown, timeLabel, type RosterBot } from '../../hermes/bots/roster';
import { rosterBlocked, rosterWarning } from '../../hermes/groups/groups-api';
import { pendingAction, timeline } from '../../hermes/groups/group-format';
import type { Room } from '../../hermes/vendor/gateway-contract.generated';
import { JsonRpcGatewayError, JSON_RPC_METHOD_NOT_FOUND } from '../../hermes/vendor/json-rpc-channel';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { tabBarGeometry } from '../../navigation/tabs';
import type { BotsStackScreenProps } from '../../navigation/types';
import { currentAccount } from '../../storage/account-data';
import { setTeamView, updatePrefs, usePrefs, type TeamView as TeamViewPref } from '../../storage/prefs-store';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { headline, TeamScene, type MateState, type ViewState } from '../agent-world';
import { supportsFeature } from '../backend-features';
import { TeamView, useAgentWorld, type TeamItem, type TeamRowTarget } from '../agent-world/react';
import type { FeedPoint } from '../agent-world/team-feed';
import { useTeamFeed } from '../agent-world/use-team-feed';
import { FaceCluster, GroupIcon, useGroups, type GroupIconName, type RoomPreview } from '../groups/group-parts';
import { useWaiting } from '../notifications/use-waiting';
import { FirstPushOfferHost } from '../notifications/FirstPushOffer';
import { noteFirstRealSend } from '../notifications/first-push-offer';
import { setFirstAskTipVisible } from '../notifications/first-run-store';
import { shouldShowFirstAskTip } from '../notifications/first-run-logic';
import { FirstAskTip } from './FirstAskTip';
import { BotAvatar } from './BotAvatar';
import * as BotMenus from './BotMenuSheet';
import { guardMessage, useBotActions } from './bot-actions';
import { newDraftId } from './conversation';
import { askFallbackId, resolveAskPick, type AskCandidate } from './ask-logic';
import { askRequestVersion, setAskOpen, subscribeAskRequest, takeAskRequest } from './ask-store';
import { queueQuickSend } from './quick-send';
import { AskDock } from './AskDock';
import { AskResults } from './AskResults';
import { useAskExtras } from './use-ask';
import { openSearchTarget } from './search-open';
import type { UnifiedItem } from './search-unified';
import { updateBotsLocal, useBotsLocal, useRosterStatus, type RosterStatus } from './bots-store';
import {
  GROUP_LOOK, agentLook, botMatchesFilter, botPreview, buildListSections, dateLabel, faceLine, filterOptions,
  mateStateForBot, mateStateForRoom, normalizeFilter, roomIdOfMate, roomLine, roomMateId, roomMemberIds,
  roomMatchesFilter, type ListSection, type TeamFilter,
} from './team-model';
import { useToast } from './Toast';

const ROW_HEIGHT = 72;
const SEARCH_HEIGHT = 50, SEARCH_MARGIN = 2;
const FOLD_HEIGHT = 48, FOLD_MARGIN = 6;
const AVATAR_SIZE = 48;
const AVATAR_CENTER_X = 12 + AVATAR_SIZE / 2;
const NO_ROWS: ReadonlyMap<string, TeamRowTarget> = new Map();
const VIEWS = [{ value: 'body', label: '全体', icon: 'layout-grid-circles' }, { value: 'list', label: '一覧', icon: 'list' }] as const;
const STATE_LABEL: Partial<Record<MateState, string>> = { wait: '対応待ち', work: '作業中', news: '新着' };

type PreviewState = RoomPreview & { running?: boolean; attentionText?: string };
type Box = NonNullable<FloatingPopoverProps['anchor']>;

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
      style={{ height: FOLD_HEIGHT, marginTop: FOLD_MARGIN, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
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
  onPress, onMenu, disabled, highlighted,
}: {
  avatar: React.ReactNode; placeholder: boolean; title: string; tag?: string; state: MateState; preview: string;
  time: string; sideActive: boolean; accessibilityLabel: string; menuLabel: string;
  onPress: () => void; onMenu: () => void;
  disabled?: boolean; highlighted?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center' }}>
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
                style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.fg }} />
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

/** Ask mode in the list: every row is a recipient, without sections or menus. */
function AskRow({ avatar, name, role, on, onPress }: { avatar: React.ReactNode; name: string; role: string; on: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={[name, role].filter(Boolean).join('、')} onPress={onPress}
      style={{ height: ROW_HEIGHT, paddingRight: 14, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 24,
        backgroundColor: on ? theme.fill : undefined }}>
      <View style={{ width: AVATAR_SIZE, height: AVATAR_SIZE, alignItems: 'center', justifyContent: 'center' }}>{avatar}</View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: theme.fg }}>{name}</Text>
        {role ? <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: on ? theme.fg : theme.fg2 }}>{role}</Text> : null}
      </View>
      {on ? <AppIcon name="check" size={22} strokeWidth={2.8} color={theme.fg} /> : null}
    </PressableRow>
  );
}

/** 全体 / 一覧 in the header (mock .vsw). */
function ViewSwitch({ value, disabled, onChange }: { value: TeamViewPref; disabled: boolean; onChange: (view: TeamViewPref) => void }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="チームの表示"
      style={{ height: 44, padding: 3, borderRadius: 22, flexDirection: 'row', backgroundColor: theme.fill }}>
      {VIEWS.map((v) => {
        const on = v.value === value;
        return (
          <Tap key={v.value} accessibilityRole="radio" accessibilityLabel={v.label} accessibilityState={{ checked: on, disabled }} disabled={disabled}
            onPress={() => onChange(v.value)} hitSlop={{ top: 5, bottom: 5 }}
            style={{ width: 44, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center',
              backgroundColor: on ? (theme.dark ? 'rgba(220, 223, 228, 0.14)' : theme.surface) : undefined,
              boxShadow: on && !theme.dark ? '0 1px 4px rgba(0, 0, 0, 0.16)' : undefined }}>
            <AppIcon name={v.icon} size={21} strokeWidth={2.1} color={on ? theme.fg : theme.fg2} />
          </Tap>
        );
      })}
    </View>
  );
}

function SearchRow({ onPress }: { onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityLabel="会話、エージェント、連携、設定を検索" onPress={onPress}
      style={{ height: SEARCH_HEIGHT, marginVertical: SEARCH_MARGIN, paddingHorizontal: 14, borderRadius: 25, backgroundColor: theme.fill,
        flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <AppIcon name="search" size={20} strokeWidth={2.2} color={theme.fg2} />
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>会話、エージェント、連携、設定を検索</Text>
    </PressableRow>
  );
}

function HiddenRow({ bot, busy, onRestore, onMenu }: { bot: RosterBot; busy: boolean; onRestore: () => void; onMenu: () => void }) {
  return (
    <ListRow avatar={<BotAvatar row={bot.row} meta={bot.meta} size={60} box={48} />} placeholder={false}
      title={bot.name} preview={busy ? '一覧に戻しています…' : 'タップで一覧に戻す'} time="" state="sleep" sideActive={false}
      accessibilityLabel={`${bot.name}、非表示、タップで一覧に戻す`} menuLabel={`${bot.name}のメニュー`}
      disabled={busy} onPress={onRestore} onMenu={onMenu} />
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

/** Long-press menu for a group (mock home.js mateMenu): shared operations plus a confirmed disband. */
export function GroupMenuSheet({ room, visible, onClose, onOpen, onDetail, onDisband, notify }: {
  room?: Room; visible: boolean; onClose: () => void; onOpen: () => void; onDetail: () => void;
  onDisband: (room: Room) => Promise<void>; notify?: (text: string) => void;
}) {
  const { theme } = useTheme();
  const local = useBotsLocal(), rows = useProfiles();
  const toast = useToast();
  const runner = BotMenus.useRunner(toast.show);
  const { busy, run } = runner;
  const [step, setStep] = useState<'main' | 'folders' | 'confirm'>('main');
  const [shown, setShown] = useState(visible);
  if (shown !== visible) {
    setShown(visible);
    if (visible) setStep('main');
  }
  const roomId = room?.room_id ?? '';
  const prefs: GroupPrefs = local.groupPrefs?.[roomId] ?? {};
  const folders = folderChoices({ folders: local.folders ?? [] }, rows);
  const folder = prefs.sectionId ? folders.find((f) => f.id === prefs.sectionId)?.name ?? prefs.sectionName ?? 'なし' : 'なし';
  const name = room?.name || 'グループ';
  const fav = !!prefs.pinned, hidden = !!prefs.hidden;
  const leave = (go: () => void) => () => { onClose(); go(); };
  const setPref = (patch: Partial<GroupPrefs>) => updateBotsLocal((s) => setGroupPref(s, roomId, patch));
  const assignFolder = async (id: string, folderName: string, created?: boolean) => {
    await setPref(id ? { sectionId: id, sectionName: folderName } : { sectionId: null, sectionName: null });
    toast.show(created ? `「${folderName}」を作成して移動しました` : folderName ? `「${folderName}」に移動しました` : 'フォルダから出しました');
  };
  const blocked = !!room && rosterBlocked(room.members);
  const dissolve = () => {
    if (!room || blocked) return;
    run('disband', async () => {
      await onDisband(room);
      setStep('main');
      onClose();
      notify?.('解散しました');
    });
  };
  return (
    <>
      <BotMenus.Sheet visible={visible && !!room && step !== 'confirm'} onClose={onClose} onBack={step === 'folders' ? () => setStep('main') : onClose}
        label={step === 'folders' ? 'フォルダへ移動' : name} pad={step === 'folders' ? 16 : 12} toast={toast.node}>
        {step === 'folders' ? (
          <>
            <BotMenus.FolderHead onBack={() => setStep('main')} />
            <BotMenus.FolderPicker current={prefs.sectionId || ''} onAssign={assignFolder} runner={runner} done={() => setStep('main')} />
          </>
        ) : (
          <>
            <BotMenus.MenuHead face={<FaceCluster members={room?.members ?? []} size={54} />} title={name} sub="グループ" onClose={onClose} />
            <ScrollView style={{ marginTop: 8 }}>
              <BotMenus.MenuRow icon="message-circle" label="会話を開く" disabled={!!busy} onPress={leave(onOpen)} />
              <BotMenus.MenuRow icon={<GroupIcon name="users" size={20} strokeWidth={2} color={theme.fg} />} label="グループの詳細" disabled={!!busy} onPress={leave(onDetail)} />
              <BotMenus.MenuRow icon="star" label={fav ? 'お気に入りから外す' : 'お気に入りに追加'} busy={busy === 'fav'} disabled={!!busy}
                onPress={() => run('fav', () => setPref({ pinned: !fav }), () =>
                  toast.show(fav ? 'お気に入りから外しました' : 'お気に入りに追加しました'))} />
              <BotMenus.MenuRow icon="folder" label="フォルダへ移動" value={folder} chevron disabled={!!busy} onPress={() => setStep('folders')} />
              <BotMenus.MenuRow icon={hidden ? 'eye' : 'eye-off'} label={hidden ? '一覧に表示する' : '一覧に表示しない'} busy={busy === 'hide'} disabled={!!busy}
                onPress={() => run('hide', () => setPref({ hidden: !hidden }), () =>
                  toast.show(hidden ? `${name}を一覧に戻しました` : `${name}を非表示にしました`))} />
              <BotMenus.MenuRow icon="trash-2" iconColor={theme.red} label="グループを解散" busy={busy === 'disband'} disabled={!!busy || blocked}
                onPress={() => setStep('confirm')} />
              {blocked ? <Text style={{ color: theme.fg2 }}>{rosterWarning}</Text> : null}
            </ScrollView>
          </>
        )}
      </BotMenus.Sheet>
      <BotMenus.ConfirmActionSheet visible={visible && !!room && step === 'confirm'} onClose={() => setStep('main')}
        title={`「${name}」を解散しますか？`} body="エージェントはそのまま残ります。元に戻せません。"
        confirmLabel="解散する" onConfirm={dissolve} toast={toast.node} />
    </>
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
  const actions = driver?.pending_actions?.map(pendingAction).filter(Boolean);
  const approval = actions?.find((a) => a?.kind === 'approval');
  return {
    // A retry or discard can follow an unrelated message from another member.
    attentionText: actions?.length ? approval?.preview : last?.kind === 'bot' ? last.body : undefined,
    text: last && stripPreviewMarkdown(last.body),
    who: last && (last.kind === 'user' ? 'あなた' : last.label),
    at: (last ? events.find((e) => e.event_id === last.key) : events[events.length - 1])?.created_at,
    attention: !!driver && (driver.blocked || !!driver.pending_actions?.length),
    running: !!driver && (driver.running || driver.working),
  };
}

export function BotsScreen({ navigation }: BotsStackScreenProps<'BotsHome'>) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const { world, invalidate } = useAgentWorld();
  const api = useGroups();
  const auth = useAuthState();
  const { state, profiles: rows, origin, username } = auth;
  const groupsSupported = supportsFeature(auth, 'groups');
  const displaySupported = supportsFeature(auth, 'display');
  const prefs = usePrefs();
  const focused = useIsFocused();
  const local = useBotsLocal();
  const collapsed = local.collapsed ?? {};
  const refreshDelay = useCallback(() =>
    !world.reducedMotion && world.mates.some(m => m.e.x > 0.003) ? 320 : 0, [world]);
  const chats = useRosterStatus(rows, local.sessionSeen, refreshDelay);
  const { items: waiting, inbox } = useWaiting();
  const { saveMeta } = useBotActions();
  const toast = useToast('team');
  const top = useHeaderPad();
  const insets = useSafeAreaInsets();
  const bottom = useDockPad('dockt', true);
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const { width: windowWidth } = useWindowDimensions();
  const now = new Date();
  const account = JSON.stringify([origin, username]);

  const [filter, setFilter] = useState<TeamFilter>('all');
  const listing = prefs.teamView === 'list';
  const [showHidden, setShowHidden] = useState(false);
  const [menu, setMenu] = useState({ profile: '', open: false });
  const [create, setCreate] = useState<{ open: boolean; anchor?: Box }>({ open: false });
  const [groupMenu, setGroupMenu] = useState({ roomId: '', open: false });
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomStatus, setRoomStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [previews, setPreviews] = useState<Record<string, PreviewState>>({});
  const [failedProfiles, setFailedProfiles] = useState<typeof rows | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restoringGroup, setRestoringGroup] = useState<string | null>(null);
  const [bodySize, setBodySize] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const [rowTargets, setRowTargets] = useState<ReadonlyMap<string, TeamRowTarget> | null>(null);
  const [rowsSnapped, setRowsSnapped] = useState(false);
  // Only 全体 → 一覧 and the way back from a conversation walk the faces to their rows; the list itself never wakes the canvas.
  const [flightSkipped, setFlightSkipped] = useState(listing);
  const handoffSkipped = flightSkipped && !world.mates.some((m) => m.e.x > 0.003);

  // Ask mode (mock 依頼): the ink dock replaces the tab bar; typing searches and auto-picks a recipient.
  const [asking, setAsking] = useState(false);
  const [tipDismissed, setTipDismissed] = useState(false);
  const [askText, setAskText] = useState('');
  const [askPickId, setAskPickId] = useState<string | null>(null);
  const [askPickedByHand, setAskPickedByHand] = useState(false);
  const [askSide, setAskSide] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [askReq, setAskReq] = useState(askRequestVersion);
  const groupSendRef = useRef<{ key: string; id: string } | null>(null);
  const askSubmitLock = useRef(false);
  const askRunRef = useRef(0);
  const askError = useRef<string | null>(null);

  const plusRef = useRef<React.ComponentRef<typeof View>>(null);
  const tipRef = useRef<React.ComponentRef<typeof View>>(null);
  const tipRect = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const tipSeen = useRef(false);
  const { start: startFeed, cancel: cancelFeed, lookRef: feedLookRef, node: feedNode } = useTeamFeed(world, invalidate);
  const syncRowsRef = useRef<() => boolean>(() => false);
  const loadRooms = useRef<() => Promise<void>>(async () => {});
  const bodySizeRef = useRef(bodySize);
  const listRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollTopRef = useRef(0);
  const askListRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const askScrollRef = useRef(0);
  const rowsSnappedRef = useRef(false);
  rowsSnappedRef.current = rowsSnapped;
  const listStart = useMemo(() => listing ? { x: 0, y: scrollTopRef.current } : undefined, [listing, asking]);

  const askExtras = useAskExtras(rows, asking && state === 'connected');
  useEffect(() => subscribeAskRequest(() => setAskReq(askRequestVersion())), []);

  const status = useMemo(() => {
    const out: Record<string, RosterStatus> = { ...chats };
    for (const a of inbox.approvals) {
      const name = a.bot || a.profile;
      if (out[name]?.attention) continue;
      const row = rows.find((r) => r.name === name);
      // A routine's [bot:…] tag may name a different profile. Only a chat owner can resume its side chat.
      const sid = row && name === a.profile && !a.routine && a.sessionId && !canonicalIds(row).includes(a.sessionId)
        ? a.sessionId : undefined;
      out[name] = {
        ...out[name],
        attention: true,
        attentionText: a.question || a.description || a.command,
        ...(sid ? { attentionSessionId: sid } : {}),
      };
    }
    // An input only its conversation can take: a tap opens that conversation.
    for (const item of waiting) {
      if (item.kind !== 'input' || out[item.profile]?.attention) continue;
      const row = rows.find((r) => r.name === item.profile);
      if (row) out[item.profile] = { ...out[item.profile], attention: true,
        ...(canonicalIds(row).includes(item.sessionId) ? {} : { attentionSessionId: item.sessionId }) };
    }
    return out;
  }, [chats, inbox.approvals, waiting, rows]);
  // Blocked tasks wait on the person too, but not in a conversation: they are said, and answered in the inbox tray.
  const owing = useMemo(() => new Set(waiting.flatMap((item) => item.kind === 'task' && item.profile ? [item.profile] : [])), [waiting]);

  const roster = useMemo(() => buildRoster(rows, { folders: local.folders, status, seen: local.seen, filter: 'all' }),
    [rows, local.folders, local.seen, status]);
  const botMap = useMemo(() => new Map([...roster.sections.flatMap((s) => s.bots), ...roster.hidden].map((b) => [b.row.name, b])), [roster]);
  const options = useMemo(() => filterOptions(local, rows), [local, rows]);
  const activeFilter = useMemo(() => normalizeFilter(filter, local.folders, rows), [filter, local.folders, rows]);
  const listSections = useMemo(() => buildListSections({ rows, folders: local.folders, roster, rooms, filter: activeFilter, groupPrefs: local.groupPrefs }),
    [rows, local.folders, roster, rooms, activeFilter, local.groupPrefs]);
  const hiddenRooms = useMemo(() => rooms.filter((room) => !!local.groupPrefs?.[room.room_id]?.hidden), [rooms, local.groupPrefs]);
  const hiddenCount = roster.hidden.length + hiddenRooms.length;

  const teamItems = useMemo<TeamItem[]>(() => {
    const agents: TeamItem[] = [];
    for (const row of rows) {
      const bot = botMap.get(row.name);
      if (!bot) continue;
      const look = agentLook(bot.row, bot.meta);
      const state = mateStateForBot(bot);
      agents.push({
        id: row.name,
        name: bot.name,
        role: bot.tag,
        ...look,
        state,
        owes: owing.has(row.name),
        line: state !== 'wait' && owing.has(row.name) ? STATE_LABEL.wait : faceLine(state, bot.attentionText),
        away: bot.meta.hidden ? true : asking ? false : !botMatchesFilter(bot.meta, activeFilter),
        row: bot.row,
        meta: bot.meta,
      });
    }
    const groups: TeamItem[] = rooms.map((room) => {
      const preview = previews[room.room_id];
      const state = mateStateForRoom(preview);
      return {
        id: roomMateId(room.room_id),
        name: room.name || 'グループ',
        role: 'グループ',
        ...GROUP_LOOK,
        members: roomMemberIds(room, rows),
        state,
        line: faceLine(state, preview?.attentionText),
        away: !roomMatchesFilter(asking ? 'all' : activeFilter, local.groupPrefs?.[room.room_id]),
      };
    });
    return [...agents, ...groups];
  }, [rows, botMap, rooms, previews, activeFilter, asking, owing, local.groupPrefs]);

  const askCandidates = useMemo<AskCandidate[]>(() => {
    const out: AskCandidate[] = [];
    for (const row of rows) {
      const bot = botMap.get(row.name);
      const meta = bot?.meta ?? readBotMeta(row);
      if (meta.hidden) continue;
      const extra = askExtras[row.name];
      const role = bot?.tag || botTag(row, meta) || row.description || '';
      const description = meta.description && meta.description !== row.description
        ? meta.description
        : row.description && row.description !== role ? row.description : '';
      out.push({
        id: row.name,
        name: bot?.name || displayName(row, meta),
        role,
        ...(description ? { description } : {}),
        ...(extra?.soul !== undefined ? { soul: extra.soul } : {}),
        ...(extra?.skills !== undefined ? { skills: extra.skills } : {}),
      });
    }
    for (const room of rooms) {
      if (local.groupPrefs?.[room.room_id]?.hidden) continue;
      out.push({ id: roomMateId(room.room_id), name: room.name || 'グループ', role: 'グループ', group: true });
    }
    return out;
  }, [rows, botMap, rooms, askExtras, local.groupPrefs]);

  const pickedAskId = useMemo(
    () => resolveAskPick(askText, askCandidates, { pickedByHand: askPickedByHand, pickId: askPickId }),
    [askText, askCandidates, askPickedByHand, askPickId],
  );
  const pickedAsk = useMemo(
    () => pickedAskId ? askCandidates.find((c) => c.id === pickedAskId) ?? null : null,
    [askCandidates, pickedAskId],
  );
  const fallbackAsk = useMemo(() => {
    const id = askFallbackId(askCandidates);
    return id ? askCandidates.find((c) => c.id === id) ?? null : null;
  }, [askCandidates]);
  const askRecipient = askPickedByHand ? pickedAsk : pickedAsk ?? fallbackAsk;
  const askSideActive = askSide && !!askRecipient && !askRecipient.group;

  const hasData = rows.length > 0 || rooms.length > 0;
  const connected = state === 'connected';
  const failed = failedProfiles === rows || roomStatus === 'error';
  const loading = !hasData && (state === 'connecting' || (connected && !failed && roomStatus === 'loading'));
  const error = connected && failed && !hasData;
  const empty = connected && !failed && roomStatus === 'ready' && !hasData;
  const teamView: ViewState = loading ? 'loading' : !connected ? 'offline' : error ? 'error' : empty ? 'empty' : 'ok';
  const headlineText = headline({
    mates: teamItems, view: teamView, asking, pick: pickedAsk ? { name: pickedAsk.name } : null,
  });
  const many = rows.length + rooms.length > 9;
  const showPills = hasData && !asking && (many || listing || activeFilter !== 'all');
  const menuRoom = groupMenu.open ? rooms.find((r) => r.room_id === groupMenu.roomId) : undefined;
  const noVisibleInTeam = hasData && (teamView === 'ok' || teamView === 'offline') && !listing
    && !teamItems.some((item) => !item.away);

  const isSectionOpen = useCallback((section: ListSection) =>
    section.kind === 'hidden' ? showHidden : !collapsed[section.key], [showHidden, collapsed]);

  // All rows have fixed heights. Cache handoff centres instead of mounting
  // an invisible ScrollView and measuring every row behind the Team canvas.
  const rowCenters = useMemo(() => {
    const centers = new Map<string, number>();
    let y = SEARCH_HEIGHT + 2 * SEARCH_MARGIN + ROW_HEIGHT / 2;
    const add = (id: string) => { centers.set(id, y); y += ROW_HEIGHT; };
    for (const section of listSections) {
      y += FOLD_HEIGHT + FOLD_MARGIN;
      if (!isSectionOpen(section) || section.kind === 'hidden') continue;
      if (section.kind === 'agents') for (const bot of section.bots) add(bot.row.name);
      for (const room of section.rooms ?? []) add(roomMateId(room.room_id));
    }
    return centers;
  }, [listSections, isSectionOpen]);
  const askCenters = useMemo(() => new Map(askCandidates.map((c, i) => [c.id, (i + 0.5) * ROW_HEIGHT])), [askCandidates]);

  const refresh = useCallback(() => {
    if (state !== 'connected') {
      void client.reconnect().catch(() => {});
      return;
    }
    if (refreshing) return;
    setRefreshing(true);
    Promise.all([
      client.refreshProfiles().then(() => setFailedProfiles(null), () => setFailedProfiles(rows)),
      loadRooms.current(),
    ]).finally(() => setRefreshing(false));
  }, [client, refreshing, state, rows]);

  const openBot = useCallback((profile: string) => {
    if (!navigation.isFocused()) return;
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

  const pickAskByHand = useCallback((id: string) => {
    setAskPickedByHand(true);
    setAskPickId(id);
  }, []);
  const handleTeamOpen = useCallback((id: string) => {
    if (asking) {
      if (askSubmitLock.current) return;
      pickAskByHand(id);
      return;
    }
    const roomId = roomIdOfMate(id);
    if (roomId !== null) {
      openRoom(roomId);
      return;
    }
    openBot(id);
  }, [asking, pickAskByHand, openBot, openRoom]);

  const handleCreatePress = () => {
    plusRef.current?.measureInWindow((x, y, width, height) => setCreate({ open: true, anchor: { x, y, width, height } }));
  };
  const closeCreate = () => setCreate((c) => ({ ...c, open: false }));
  const createAnd = (go: () => void) => () => { closeCreate(); go(); };
  const openSearch = () => navigation.navigate('BotSearch');
  const startNew = (profile: string) => navigation.navigate('BotChat', { profile, draftId: newDraftId() });

  const rememberSearch = useCallback((text: string) => {
    const q = text.trim();
    if (q) void updateBotsLocal((s) => pushRecent(s, q)).catch(() => {});
  }, []);

  const startAsk = useCallback(() => {
    askRunRef.current += 1;
    // In the list the same rows become the recipients.
    setFlightSkipped(true);
    askScrollRef.current = 0;
    setMenu({ profile: '', open: false });
    setCreate((c) => ({ ...c, open: false }));
    setGroupMenu({ roomId: '', open: false });
    setAskText('');
    setAskPickId(null);
    setAskPickedByHand(false);
    setAskSide(false);
    setAskBusy(false);
    askSubmitLock.current = false;
    setAsking(true);
    setAskOpen(true);
  }, []);

  const endAsk = useCallback(() => {
    askError.current = null;
    askRunRef.current += 1;
    setAsking(false);
    setAskText('');
    setAskPickId(null);
    setAskPickedByHand(false);
    setAskSide(false);
    setAskBusy(false);
    groupSendRef.current = null;
    askSubmitLock.current = false;
    setAskOpen(false);
  }, []);

  // First-run tooltip above the tab bar's 依頼 button: only on the main Team root, consumed on tap or outside tap.
  const showFirstAskTip = shouldShowFirstAskTip({
    pending: prefs.firstAskTipPending,
    focused,
    asking,
    dismissed: tipDismissed,
  });
  const tabGeom = tabBarGeometry(windowWidth - insets.left - insets.right);
  const tipRight = Math.max(14, insets.right + tabGeom.marginHorizontal + tabGeom.padding + tabGeom.requestWidth / 2 - 45);
  const consumeTip = useCallback(() => {
    tipSeen.current = false;
    setTipDismissed(true);
    void updatePrefs({ firstAskTipPending: false }).catch(() => {});
  }, []);
  const openAskFromTip = useCallback(() => {
    consumeTip();
    startAsk();
  }, [consumeTip, startAsk]);
  const measureTip = useCallback(() => {
    if (!showFirstAskTip) {
      tipRect.current = null;
      return;
    }
    requestAnimationFrame(() => {
      tipRef.current?.measureInWindow((x, y, width, height) => {
        tipRect.current = { x, y, width, height };
      });
    });
  }, [showFirstAskTip]);
  useEffect(() => {
    if (showFirstAskTip) {
      tipSeen.current = true;
      return;
    }
    if (tipSeen.current && !tipDismissed) consumeTip();
  }, [showFirstAskTip, tipDismissed, consumeTip]);
  useEffect(() => {
    setFirstAskTipVisible(showFirstAskTip);
    return () => setFirstAskTipVisible(false);
  }, [showFirstAskTip]);

  // Skipping the flight is not a cancellation. A pending group RPC owns its draft and event id until it settles.
  const closeAsk = useCallback(() => {
    if (askSubmitLock.current) cancelFeed('finish');
    else endAsk();
  }, [cancelFeed, endAsk]);

  const showAskError = useCallback(() => {
    if (askError.current && navigation.isFocused() && AppState.currentState === 'active') {
      toast.show(askError.current);
      askError.current = null;
    }
  }, [navigation, toast.show]);

  const submitAsk = useCallback((origin?: FeedPoint) => {
    if (!asking || askBusy || askSubmitLock.current) return;
    const text = askText.trim();
    if (!text) return;
    const recipient = askRecipient;
    if (!recipient) {
      toast.show('依頼先のエージェントがいません');
      return;
    }
    if (state !== 'connected') {
      toast.show('接続が戻ると送れます');
      return;
    }
    const groupRoom = recipient.group ? rooms.find((r) => r.room_id === roomIdOfMate(recipient.id)) : undefined;
    if (recipient.group && !groupRoom) {
      toast.show('グループが見つかりません');
      return;
    }
    if (!recipient.group && TEST_PROFILE_ONLY && recipient.id !== TEST_PROFILE) {
      toast.show(guardMessage(new Error('Test authority required')));
      return;
    }
    askSubmitLock.current = true;
    const run = askRunRef.current;
    const owner = currentAccount();
    const failed = (message: string) => {
      if (askRunRef.current !== run || owner !== currentAccount()) return;
      askSubmitLock.current = false;
      setAskBusy(false);
      askError.current = message;
      showAskError();
    };
    // Existing send path: run once after the pill lands (or immediately when the flight is skipped).
    const finish = () => {
      if (run !== askRunRef.current || owner !== currentAccount()) return;
      if (client.getSnapshot().state !== 'connected') return failed('接続が戻ると送れます');
      if (groupRoom) {
        const room = groupRoom;
        setAskBusy(true);
        const key = `${room.room_id}\0${text}`;
        if (groupSendRef.current?.key !== key) groupSendRef.current = { key, id: newDraftId() };
        const eventId = groupSendRef.current.id;
        void api.send(room, text, eventId, []).then(() => {
          if (owner !== currentAccount()) return;
          noteFirstRealSend({ members: room.members ?? [] });
          if (askRunRef.current !== run) return;
          endAsk();
          if (navigation.isFocused()) navigation.navigate('Group', { groupId: room.room_id });
        }, (e: unknown) => failed(guardMessage(e)));
        return;
      }
      const profile = recipient.id;
      syncRowsRef.current();
      if (askSideActive) {
        const draftId = newDraftId();
        queueQuickSend({ kind: 'draft', profile, draftId }, text, { literal: true });
        endAsk();
        navigation.navigate('BotChat', { profile, draftId, sessionId: undefined });
      } else {
        queueQuickSend({ kind: 'main', profile }, text, { literal: true });
        endAsk();
        navigation.navigate('BotChat', { profile, sessionId: undefined, draftId: undefined });
      }
    };
    if (startFeed(recipient.id, text, bodySizeRef.current.height > 0 ? origin : undefined, listing, finish)) setAskBusy(true);
    else finish();
  }, [asking, askBusy, askText, askRecipient, askSideActive, state, rooms, api, endAsk, toast, navigation, client, listing, startFeed, showAskError]);

  const openAskResult = useCallback((item: UnifiedItem) => {
    if (askSubmitLock.current) return;
    rememberSearch(askText);
    const query = askText.trim();
    endAsk();
    openSearchTarget(navigation, item.target, { query, inBotsStack: true });
  }, [askText, endAsk, navigation, rememberSearch]);

  const showAllAskResults = useCallback(() => {
    if (askSubmitLock.current) return;
    rememberSearch(askText);
    const query = askText.trim();
    endAsk();
    navigation.navigate('BotSearch', { query });
  }, [askText, endAsk, navigation, rememberSearch]);

  const askQuery = askText.trim();
  useEffect(() => {
    if (!asking) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) return false;
      closeAsk();
      return true;
    });
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') showAskError(); });
    return () => { sub.remove(); app.remove(); };
  }, [asking, closeAsk, navigation, showAskError]);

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
  const restoreHiddenGroup = async (room: Room) => {
    if (restoringGroup) return;
    setRestoringGroup(room.room_id);
    try {
      await updateBotsLocal((s) => setGroupPref(s, room.room_id, { hidden: false }));
      toast.show(`${room.name || 'グループ'}を一覧に戻しました`);
    } catch (e) {
      toast.show(guardMessage(e));
    } finally {
      setRestoringGroup(null);
    }
  };

  const toggleSection = (section: ListSection) => {
    if (section.kind === 'hidden') {
      setShowHidden(!showHidden);
      return;
    }
    void updateBotsLocal((s) => toggleCollapsed(s, section.key)).catch(() => {});
  };

  const onBodyLayout = useCallback((e: LayoutChangeEvent) => {
    const { x, y, width, height } = e.nativeEvent.layout;
    // The body, Ask dock and flying pill share the full-window content parent.
    const prev = bodySizeRef.current;
    if (prev.x === x && prev.y === y && prev.width === width && prev.height === height) return;
    bodySizeRef.current = { x, y, width, height };
    setBodySize(bodySizeRef.current);
  }, []);

  const onListScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    const moved = Math.abs(y - scrollTopRef.current) > 0.5;
    scrollTopRef.current = y;
    if (moved && listing && !rowsSnappedRef.current) setFlightSkipped(true);
  }, [listing]);

  useEffect(() => {
    cancelFeed('abort');
    setRooms([]);
    setPreviews({});
    setRoomStatus('loading');
    setFailedProfiles(null);
    setFilter('all');
    setShowHidden(false);
    setMenu({ profile: '', open: false });
    setCreate({ open: false });
    setGroupMenu({ roomId: '', open: false });
    setRowTargets(null);
    setRowsSnapped(false);
    setFlightSkipped(true);
    scrollTopRef.current = 0;
    listRef.current?.scrollTo({ y: 0, animated: false });
    endAsk();
    return () => { askRunRef.current++; };
  }, [account, endAsk, cancelFeed]);

  useEffect(() => {
    if (rows.length) void updateBotsLocal((s) => baselineSeen(s, rows, Date.now())).catch(() => {});
  }, [rows]);

  // Open Team's Ask state when the tab bar's 依頼 is pressed from any tab; close it when this screen blurs.
  // Registered before the room-loading focus effect: test harnesses keep the last focus callback.
  useFocusEffect(useCallback(() => {
    const requested = takeAskRequest();
    if (askSubmitLock.current || askError.current) {
      setAskOpen(true);
      showAskError();
    } else if (requested) startAsk();
    return () => {
      if (askSubmitLock.current) cancelFeed('finish');
      if (askSubmitLock.current || askError.current) setAskOpen(false);
      else endAsk();
    };
  }, [askReq, startAsk, endAsk, cancelFeed, showAskError]));

  useFocusEffect(useCallback(() => {
    if (state !== 'connected') {
      setRoomStatus('loading');
      return;
    }
    if (!groupsSupported) {
      setRoomStatus('ready');
      setRooms([]);
      setPreviews({});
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
        return;
      }
      const read = await Promise.all(list.map((r) => readPreview(api, r).catch((): PreviewState => ({}))));
      if (active && n === generation) {
        setPreviews(Object.fromEntries(list.map((r, i) => [r.room_id, read[i]])));
      }
    };
    // Keep first load immediate. On return let the expanded face start shrinking before the room fan-out.
    const delay = refreshDelay();
    if (delay) timer = setTimeout(load, delay);
    else void load();
    const off = client.onEvent((e) => {
      if (e.type !== 'groups.changed') return;
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 500);
    });
    return () => { active = false; clearTimeout(timer); loadRooms.current = async () => {}; off(); };
  }, [api, client, state, account, refreshDelay, groupsSupported]));

  useEffect(() => {
    if (!filter.startsWith('folder:')) return;
    const next = normalizeFilter(filter, local.folders, rows);
    if (next !== filter) setFilter(next);
  }, [filter, local.folders, rows]);

  const computeTargets = useCallback((): ReadonlyMap<string, TeamRowTarget> => {
    const next = new Map<string, TeamRowTarget>();
    const viewport = bodySizeRef.current.height;
    if (viewport <= 0) return next;
    const top = asking ? askScrollRef.current : scrollTopRef.current;
    for (const [mateId, center] of asking ? askCenters : rowCenters) {
      const y = center - top;
      if (y < -ROW_HEIGHT / 2 || y > viewport + ROW_HEIGHT / 2) continue;
      next.set(mateId, { x: AVATAR_CENTER_X, y, radius: 24 });
    }
    return next;
  }, [asking, askCenters, rowCenters]);

  useEffect(() => {
    if (!listing || bodySizeRef.current.height <= 0) {
      setRowTargets(null);
      return;
    }
    const next = computeTargets();
    setRowTargets((prev) => (prev && sameTargets(prev, next) ? prev : next));
  }, [listing, focused, computeTargets, bodySize.height, account]);
  // Back from a conversation: the face shrinks into its row, whatever opened that conversation.
  useEffect(() => {
    if (focused && listing && world.mates.some((m) => m.e.x > 0.003)) setFlightSkipped(false);
  }, [focused, listing, world]);
  const onRowsSettled = useCallback((settled: boolean) => {
    setRowsSnapped(settled);
    if (settled) setFlightSkipped(true);
  }, []);

  /** Puts the resting bodies where the rows are now, so a conversation grows out of its row. */
  const syncListRows = () => {
    if (!(world.scene instanceof TeamScene)) return false;
    const latest = computeTargets();
    world.scene.syncRows(world, latest, bodySizeRef.current);
    setRowTargets(latest);
    setFlightSkipped(false);
    return true;
  };
  syncRowsRef.current = listing ? syncListRows : () => false;
  const openListBot = (id: string) => {
    if (navigation.isFocused() && syncListRows()) openBot(id);
  };

  const showView = (view: TeamViewPref) => {
    if (asking || view === prefs.teamView) return;
    setFlightSkipped(false);
    setRowTargets(view === 'list' ? computeTargets() : null);
    void setTeamView(view).catch(() => {});
  };

  // The recipient found while typing may be further down the list.
  const askAt = asking && listing && pickedAskId ? askCenters.get(pickedAskId) : undefined;
  useEffect(() => {
    if (askAt === undefined) return;
    const top = askAt - ROW_HEIGHT / 2, view = bodySize.height;
    if (top < askScrollRef.current) askListRef.current?.scrollTo({ y: Math.max(0, top - 6), animated: true });
    else if (top + ROW_HEIGHT > askScrollRef.current + view) askListRef.current?.scrollTo({ y: top + ROW_HEIGHT - view + 6, animated: true });
  }, [askAt, bodySize.height]);

  const dateText = dateLabel(now);
  const headerLeft = (
    <View style={{ height: 44, paddingLeft: 10, justifyContent: 'center' }}>
      <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg }}>{dateText}</Text>
    </View>
  );
  const headerRight = (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      <ViewSwitch value={prefs.teamView} disabled={asking} onChange={showView} />
      <View ref={plusRef} collapsable={false}>
        <HeaderCircleButton icon="plus" variant="inv" iconSize={22} strokeWidth={2.3} label="エージェントまたはグループを作成"
          accessibilityState={{ expanded: create.open }} onPress={handleCreatePress} />
      </View>
    </View>
  );
  const createMenu = (
    <FloatingPopover visible={create.open} onClose={closeCreate} anchor={create.anchor} align="right" width={260} accessibilityLabel="作成">
      <View style={{ padding: 6 }}>
        <PopRow icon="face" label="エージェントを作成" onPress={createAnd(() => navigation.navigate('BotEdit'))} />
        {groupsSupported ? <PopRow icon="users" label="グループを作成" onPress={createAnd(() => navigation.navigate('GroupNew'))} /> : null}
      </View>
    </FloatingPopover>
  );
  const renderRoomRow = (room: Room, hiddenRow = false) => {
    const mateId = roomMateId(room.room_id);
    const members = room.members ?? [];
    const preview = previews[room.room_id];
    const state = mateStateForRoom(preview);
    const line = roomLine(room, preview);
    const time = preview?.at ? timeLabel(preview.at, now) : '';
    const stateWord = STATE_LABEL[state] ?? '';
    const title = room.name || 'グループ';
    const tag = `${members.length}人`;
    if (hiddenRow) {
      return (
        <ListRow key={mateId} avatar={<FaceCluster members={members} size={AVATAR_SIZE} />} placeholder={false}
          title={title} tag={tag} state="sleep"
          preview={restoringGroup === room.room_id ? '一覧に戻しています…' : 'タップで一覧に戻す'} time=""
          sideActive={false}
          accessibilityLabel={`${title}、非表示、タップで一覧に戻す`} menuLabel={`${title}のメニュー`}
          disabled={restoringGroup === room.room_id}
          onPress={() => void restoreHiddenGroup(room)} onMenu={() => openMenu(mateId)}
          highlighted={groupMenu.open && groupMenu.roomId === room.room_id} />
      );
    }
    const placeholder = !rowsSnapped && !handoffSkipped && rowTargets?.has(mateId) === true;
    return (
      <ListRow key={mateId} avatar={<FaceCluster members={members} size={AVATAR_SIZE} />} placeholder={placeholder}
        title={title} tag={tag} state={state} preview={line} time={time} sideActive={false}
        accessibilityLabel={[room.name, 'グループ', tag, stateWord, line, time].filter(Boolean).join('、')}
        menuLabel={`${title}のメニュー`}
        onPress={() => openRoom(room.room_id)} onMenu={() => openMenu(mateId)}
        highlighted={groupMenu.open && groupMenu.roomId === room.room_id} />
    );
  };
  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[theme.fg]}
      progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  let askFace: React.ReactNode = null;
  if (askRecipient) {
    if (askRecipient.group) {
      const room = rooms.find((r) => roomMateId(r.room_id) === askRecipient.id);
      askFace = room
        ? <FaceCluster members={room.members ?? []} size={36} />
        : <AppIcon name="bot" size={22} strokeWidth={2} color={theme.inv} />;
    } else {
      const row = rows.find((r) => r.name === askRecipient.id);
      askFace = row
        ? <BotAvatar row={row} meta={readBotMeta(row)} size={40} box={34} />
        : <AppIcon name="face" size={22} color={theme.inv} />;
    }
  }

  return (
    <View
      style={{ flex: 1 }}
      onStartShouldSetResponderCapture={(e) => {
        if (!showFirstAskTip) return false;
        const { pageX, pageY } = e.nativeEvent;
        const r = tipRect.current;
        if (!r || pageX < r.x || pageX > r.x + r.width || pageY < r.y || pageY > r.y + r.height) consumeTip();
        return false;
      }}
    >
      <ScreenHeader left={headerLeft} right={headerRight} />

      <View style={{ flex: 1, paddingTop: top, paddingBottom: asking ? keyboard || foot : bottom }}>
        <View style={{ paddingHorizontal: 22 }}>
          <Text accessibilityRole="header" accessibilityLiveRegion="polite"
            numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}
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

        <View style={{ flex: 1, marginTop: 4, minHeight: asking ? 76 : 0 }} onLayout={onBodyLayout}>
          <TeamView
            items={teamItems}
            view={teamView}
            bounds={bodySize}
            rowTargets={listing ? rowTargets ?? NO_ROWS : null}
            onRowsSettled={onRowsSettled}
            skipHandoff={handoffSkipped}
            asking={asking}
            pickedId={asking ? pickedAskId : null}
            feedLook={feedLookRef}
            onOpen={handleTeamOpen}
            onMenu={openMenu}
          />

          {listing && asking ? (
            <ScrollView ref={askListRef} style={StyleSheet.absoluteFill} showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled" scrollEventThrottle={16}
              onScroll={(e) => { askScrollRef.current = e.nativeEvent.contentOffset.y; }}
              contentContainerStyle={{ paddingHorizontal: 12 }}>
              <View accessibilityRole="radiogroup" accessibilityLabel="依頼先">
                {askCandidates.map((c) => {
                  const bot = botMap.get(c.id);
                  const room = c.group ? rooms.find((r) => roomMateId(r.room_id) === c.id) : undefined;
                  return (
                    <AskRow key={c.id} name={c.name} role={c.role ?? ''} on={c.id === pickedAskId} onPress={() => handleTeamOpen(c.id)}
                      avatar={room ? <FaceCluster members={room.members ?? []} size={AVATAR_SIZE} />
                        : <BotAvatar row={bot?.row} meta={bot?.meta} size={60} box={48} running={connected && bot?.running} />} />
                  );
                })}
              </View>
            </ScrollView>
          ) : null}
          {listing && !asking ? <ScrollView
            ref={listRef}
            contentOffset={listStart}
            style={StyleSheet.absoluteFill}
            pointerEvents={hasData ? 'auto' : 'none'}
            accessibilityElementsHidden={!hasData}
            importantForAccessibility={hasData ? 'auto' : 'no-hide-descendants'}
            showsVerticalScrollIndicator={false}
            onScroll={onListScroll}
            scrollEventThrottle={16}
            refreshControl={refreshControl}
            contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 16 }}
          >
            <SearchRow onPress={openSearch} />
            {listSections.map((section) => {
              const open = isSectionOpen(section);
              const count = section.kind === 'groups' ? section.rooms.length : section.bots.length + (section.rooms?.length ?? 0);
              return (
                <React.Fragment key={section.key}>
                  <FoldHeader title={section.title} count={count} open={open} onPress={() => toggleSection(section)} />
                  {open && section.kind === 'groups' ? section.rooms.map((room) => renderRoomRow(room)) : null}
                  {open && section.kind === 'agents' ? section.bots.map((bot) => {
                    const mateId = bot.row.name;
                    const base = mateStateForBot(bot);
                    const state = owing.has(mateId) ? 'wait' : base;
                    const preview = botPreview(bot) || 'まだ会話はありません';
                    const time = timeLabel(bot.lastActive, now);
                    const stateWord = STATE_LABEL[state] ?? '';
                    const sideActive = !!status[mateId]?.sideActive;
                    const placeholder = !rowsSnapped && !handoffSkipped && rowTargets?.has(mateId) === true;
                    return (
                      <ListRow
                        key={mateId}
                        avatar={<BotAvatar row={bot.row} meta={bot.meta} size={60} box={48} running={connected && bot.running} />}
                        placeholder={placeholder}
                        title={bot.name}
                        tag={bot.tag}
                        state={state}
                        preview={preview}
                        time={time}
                        sideActive={sideActive}
                        accessibilityLabel={[bot.name, bot.tag, stateWord, preview, time,
                          sideActive ? 'サイドチャットに更新あり' : ''].filter(Boolean).join('、')}
                        menuLabel={`${bot.name}のメニュー`}
                        onPress={() => openListBot(mateId)}
                        onMenu={() => openMenu(mateId)}
                        highlighted={menu.open && menu.profile === mateId}
                      />
                    );
                  }) : null}
                  {open && section.kind === 'agents' && section.rooms?.length
                    ? section.rooms.map((room) => renderRoomRow(room)) : null}
                  {open && section.kind === 'hidden' ? section.bots.map((bot) => (
                    <HiddenRow key={bot.row.name} bot={bot} busy={restoring === bot.row.name} onRestore={() => void restoreHidden(bot)} onMenu={() => openMenu(bot.row.name)} />
                  )) : null}
                  {open && section.kind === 'hidden' && section.rooms?.length
                    ? section.rooms.map((room) => renderRoomRow(room, true)) : null}
                </React.Fragment>
              );
            })}
            {!listSections.length ? (
              <View style={{ paddingTop: 28, paddingHorizontal: 12, alignItems: 'center', gap: 10 }}>
                <Text style={{ ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg2, textAlign: 'center' }}>
                  {activeFilter === 'all' ? '表示できるエージェントがいません' : '該当するエージェントがいません'}
                </Text>
                {activeFilter !== 'all' ? <PillButton label="すべて表示" onPress={() => setFilter('all')} /> : null}
              </View>
            ) : null}
          </ScrollView> : null}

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
            <View accessible accessibilityLabel="エージェントを読み込んでいます"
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
            <CenterMessage icon="list-filter" title="該当するエージェントがいません"
              body={'絞り込みを解除すると、\n全員が表示されます。'}
              actionLabel="すべて表示" onAction={() => setFilter('all')} />
          ) : null}

          {noVisibleInTeam && activeFilter === 'all' && hiddenCount > 0 ? (
            <CenterMessage icon="eye-off" title={`${hiddenCount}人を非表示にしています`}
              body={'一覧の「非表示」から、\nいつでも戻せます。'}
              actionLabel="非表示を見る"
              onAction={() => {
                setShowHidden(true);
                showView('list');
                setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
              }} />
          ) : null}
        </View>

        {asking && askQuery ? (
          <AskResults
            query={askQuery}
            side={askSideActive}
            showSideChoice={!!askRecipient && !askRecipient.group}
            onSideChange={setAskSide}
            onOpen={openAskResult}
            onShowAll={showAllAskResults}
          />
        ) : null}
        {asking ? (
          <AskDock
            value={askText}
            onChangeText={setAskText}
            onClose={closeAsk}
            onSubmit={submitAsk}
            recipientName={askRecipient?.name}
            face={askFace}
            busy={askBusy}
            canSend={!!askQuery && !!askRecipient}
          />
        ) : null}
        {feedNode}
      </View>

      {createMenu}
      <BotMenus.BotMenuSheet
        profile={menu.profile}
        visible={menu.open}
        onClose={() => setMenu((m) => ({ ...m, open: false }))}
        onMainChat={() => navigation.navigate('BotChat', { profile: menu.profile })}
        onChat={() => startNew(menu.profile)}
        onEdit={() => navigation.navigate('BotEdit', { profile: menu.profile })}
        onDetail={() => openDetail(menu.profile)}
        onComputer={displaySupported ? () => navigation.navigate('Computer', { profile: menu.profile }) : undefined}
        onNotify={toast.show}
      />
      <GroupMenuSheet
        room={menuRoom}
        visible={groupMenu.open && !!menuRoom}
        onClose={() => setGroupMenu((g) => ({ ...g, open: false }))}
        onOpen={() => { const id = groupMenu.roomId; setGroupMenu((g) => ({ ...g, open: false })); openRoom(id); }}
        onDetail={() => { const id = groupMenu.roomId; setGroupMenu((g) => ({ ...g, open: false })); openGroupDetail(id); }}
        onDisband={async (room) => { await api.disband(room); await loadRooms.current(); }}
        notify={toast.show}
      />
      {showFirstAskTip ? (
        <View ref={tipRef} collapsable={false} onLayout={measureTip}
          style={{ position: 'absolute', right: tipRight, bottom: foot + TAB_ROW + 16, zIndex: 20 }}>
          <FirstAskTip onPress={openAskFromTip} />
        </View>
      ) : null}
      <FirstPushOfferHost
        client={client}
        notify={toast.show}
        renderFace={(ctx) => {
          if (ctx.members?.length) return <FaceCluster members={ctx.members} size={84} />;
          if (ctx.profile) {
            const row = rows.find((r) => r.name === ctx.profile);
            return row
              ? <BotAvatar row={row} meta={readBotMeta(row)} size={84} box={84} />
              : <BotFace name={ctx.profile} size={84} />;
          }
          return null;
        }}
      />
      {toast.node}
    </View>
  );
}
