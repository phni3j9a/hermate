// The inbox tray (design/mock/js/inbox.js): a sheet over whatever screen is on. What waits on the person comes first,
// one card open at a time, and can be finished right there; then the connections to check, the new results and the
// earlier ones. Closing it leaves the screen beneath as it was, and coming back from a conversation or a task it
// opened brings it back with the same card open. A plain view rather than a Modal: the sheets and dialogs it opens
// are Modals of their own, and the app lock stays above it.
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Extrapolation, FadeOut, interpolate, LinearTransition, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import {
  AppIcon, BottomSheet, PressableRow, PrimaryButton, SecondaryButton, Spinner, SPRING_SHEET, Tap, useKeyboardHeight,
} from '../../components';
import { hapticSuccess } from '../../components/motion';
import { displayName } from '../../hermes/bots/bot-meta';
import { canonicalIds } from '../../hermes/bots/roster';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { rosterBlocked, rosterWarning, groupsApi } from '../../hermes/groups/groups-api';
import { createKanbanApi } from '../../hermes/kanban/kanban-api';
import { kanbanWritable } from '../../hermes/kanban/scope';
import type { KanbanTask } from '../../hermes/kanban/types';
import { runWhen, shortWhen } from '../../hermes/routines/routine-format';
import { fetchRunOutput } from '../../hermes/routines/routines-api';
import { TEST_PROFILE_ONLY, type ProfileRow } from '../../hermes/transport/client';
import { homeLink, isTabRoute, tabLink, type TabRoute } from '../../navigation/tabs';
import type { RootStackParamList } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { pickApprovalDetails, type ApprovalPrompt } from '../approvals/approval-card';
import { BotAvatar } from '../bots/BotAvatar';
import { MAIN_ATTENTION_KEY, reportAttention } from '../bots/bots-store';
import { isCanonical } from '../bots/conversation';
import { useToast } from '../bots/Toast';
import { APPROVAL_SCOPE_LABELS } from '../chat/logic/conversation-content';
import { ApprovalBody } from '../chat/thread/ApprovalBody';
import { CardLink, ClarifyPromptCard } from '../chat/thread/ConversationCards';
import { Markdown } from '../chat/thread/Markdown';
import { Blank, Loading, Logo, McpTile, MiniAction, Note, Notice, PageSection } from '../connectors/parts';
import { describeKanbanFailure, requeueOutcomeMessage, taskBlockedReason } from '../kanban/kanban-logic';
import { useStepUp } from '../lock/use-step-up';
import { canLoadApprovalDetails, locatePrompt, resolvedElsewhere, type InboxChoice } from './inbox-api';
import { inboxAnswerBlocked, standingApproval, type ApprovalCard, type InboxEntry } from './inbox-model';
import {
  closeInboxTray, endTrayRequest, getTray, leaveTray, setTrayCard, settleLeave, trayRouteChanged, useTray,
} from './tray-store';
import { heldByBotChat } from './use-inbox';
import { useWaiting } from './use-waiting';
import {
  approvalItemId, inputItemId, openCard, questionItemId, waitingEyebrow, waitingFrom, waitingTitle, type WaitingItem,
} from './waiting-model';

type Nav = NavigationContainerRefWithCurrent<RootStackParamList>;

const RESIZE = LinearTransition.duration(260).reduceMotion(ReduceMotion.System);
const LEAVE = FadeOut.duration(180).reduceMotion(ReduceMotion.System);
/** How long a finished card says what happened before it goes. */
const DONE_MS = 1000;
/** Earlier results are read a screenful at a time. */
const OLD_STEP = 20;
const GONE = 'この依頼は、すでに対応済みでした';
const FAILED = '回答できませんでした。接続を確かめてください。';
const DETAILS_FAILED = {
  gone: GONE,
  changed: '依頼の内容が変わりました。もう一度確認してください',
  invalid: 'この依頼の詳細は確認できません',
  unknown: '詳細を確認できませんでした。接続を確かめてください。',
} as const;

function currentTab(nav: Nav): TabRoute | undefined {
  const main = nav.getRootState()?.routes.find((r) => r.name === 'Main')?.state;
  const name = main?.routes[main.index ?? 0]?.name;
  return isTabRoute(name) ? name : undefined;
}

/** Wraps the app's screens: they keep running beneath the tray, out of a screen reader's reach. */
export function InboxTrayHost({ nav, enabled, children }: { nav: Nav; enabled: boolean; children: React.ReactNode }) {
  const tray = useTray();
  const on = enabled && tray.visible;
  const [mounted, setMounted] = useState(false);
  if ((on || (enabled && tray.left)) && !mounted) setMounted(true);

  useEffect(() => { if (!enabled) closeInboxTray(); }, [enabled]);
  useEffect(() => nav.addListener('state', () => {
    const route = nav.getCurrentRoute();
    if (!route) return;
    const tab = currentTab(nav);
    const back = trayRouteChanged({ key: route.key, root: route.name === 'BotsHome' || isTabRoute(route.name), tab });
    if (back) nav.navigate('Main', tabLink(back));
  }), [nav]);

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} importantForAccessibility={on ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={on}>{children}</View>
      {mounted ? <TraySheet nav={nav} on={on} onGone={() => { if (!getTray().visible && !getTray().left) setMounted(false); }} /> : null}
    </View>
  );
}

function TraySheet({ nav, on, onGone }: { nav: Nav; on: boolean; onGone: () => void }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions().height;
  const height = screen - insets.top - 46;
  const ty = useSharedValue(height), from = useSharedValue(0), fling = useSharedValue(0);
  const gone = useRef(onGone);
  gone.current = onGone;
  const left = useCallback(() => gone.current(), []);

  useEffect(() => {
    if (on) {
      ty.value = withSpring(0, SPRING_SHEET);
      const back = BackHandler.addEventListener('hardwareBackPress', () => { closeInboxTray(); return true; });
      return () => back.remove();
    }
    ty.value = withSpring(height, { ...SPRING_SHEET, velocity: fling.value, overshootClamping: true }, (done) => {
      if (done) scheduleOnRN(left);
    });
    fling.value = 0;
  }, [on, height, ty, fling, left]);

  // only the header follows the finger, so the list keeps its own scrolling
  const pan = usePanGesture({
    activeOffsetY: [-6, 6],
    onActivate: () => {
      'worklet';
      from.value = ty.value;
    },
    onUpdate: (e) => {
      'worklet';
      ty.value = Math.max(0, from.value + e.translationY);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && (e.velocityY > 800 || (ty.value > 90 && e.velocityY > -400))) {
        fling.value = e.velocityY;
        scheduleOnRN(closeInboxTray);
      } else ty.value = withSpring(0, SPRING_SHEET);
    },
  });
  const shade = useAnimatedStyle(() => ({ opacity: interpolate(ty.value, [0, Math.max(height, 1)], [1, 0], Extrapolation.CLAMP) }));
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: ty.value }] }));

  return (
    <View pointerEvents={on ? 'auto' : 'none'} accessibilityElementsHidden={!on} importantForAccessibility={on ? 'auto' : 'no-hide-descendants'}
      accessibilityViewIsModal={on} style={[StyleSheet.absoluteFill, { zIndex: 1 }]}>
      <Animated.View style={[StyleSheet.absoluteFill, shade]}>
        <Pressable accessibilityRole="button" accessibilityLabel="受信トレイを閉じる" onPress={closeInboxTray}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', top: insets.top + 46, left: 0, right: 0, bottom: 0, overflow: 'hidden',
        borderTopLeftRadius: 34, borderTopRightRadius: 34, backgroundColor: theme.dark ? '#21252B' : '#EBEBEC' }, sheet]}>
        <GestureDetector gesture={pan}>
          <View style={{ minHeight: 66, paddingTop: 14, paddingLeft: 22, paddingRight: 10, flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ position: 'absolute', top: 10, left: 0, right: 0, alignItems: 'center' }}>
              <View style={{ width: 44, height: 5, borderRadius: 3, backgroundColor: theme.fg, opacity: 0.22 }} />
            </View>
            <Text accessibilityRole="header" style={{ flex: 1, ...fontStyle('700'), fontSize: 23, lineHeight: 31, letterSpacing: -0.2, color: theme.fg }}>受信トレイ</Text>
            <Tap accessibilityLabel="閉じる" onPress={closeInboxTray}
              style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="x" size={24} strokeWidth={2.2} color={theme.fg} />
            </Tap>
          </View>
        </GestureDetector>
        <TrayBody nav={nav} on={on} />
      </Animated.View>
    </View>
  );
}

/** A card being answered: it stays where it was until it has said what happened, whatever the lists do meanwhile. */
type Held = { item: WaitingItem; index: number; text: string | null };

function TrayBody({ nav, on }: { nav: Nav; on: boolean }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const tray = useTray();
  const { items, inbox, store, links } = useWaiting();
  const { show: say, node: toast } = useToast();
  const authorize = useStepUp(client, connected, on);
  const [held, setHeld] = useState<Held | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [entry, setEntry] = useState<InboxEntry | null>(null);
  const [older, setOlder] = useState(OLD_STEP);
  const lock = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const live = useRef({ inbox, on, connected });
  live.current = { inbox, on, connected };

  const shown = useMemo(() => {
    if (!held || items.some((i) => i.id === held.item.id)) return items;
    const list = [...items];
    list.splice(Math.min(held.index, list.length), 0, held.item);
    return list;
  }, [items, held]);
  const open = held ? held.item.id : openCard(tray.open, shown.map((i) => i.id));

  const rowOf = useCallback((name: string) => snap.profiles.find((p) => p.name === name), [snap.profiles]);
  const nameOf = (item: WaitingItem) => {
    if (item.kind === 'room') return item.name;
    const row = rowOf(item.profile);
    return row ? displayName(row) : item.profile;
  };
  const botOf = (e: InboxEntry) => displayName(rowOf(e.bot ?? e.profile) ?? { name: e.bot ?? e.profile, path: '' });

  // ---------------------------------------------------------------- leaving for another screen
  const go = (run: () => void) => {
    leaveTray({ route: nav.getCurrentRoute()?.key, tab: currentTab(nav) });
    run();
    // the conversation may be the very screen beneath
    setTimeout(settleLeave, 700);
  };
  const openChat = (profile: string, sessionId?: string) => go(() => nav.navigate('Main', homeLink({
    screen: 'BotChat',
    params: sessionId && !isCanonical(rowOf(profile), sessionId) ? { profile, sessionId } : { profile, sessionId: undefined, draftId: undefined },
  }), { pop: true }));
  const openTask = (item: Extract<WaitingItem, { kind: 'task' }>) =>
    go(() => nav.navigate('KanbanTask', { taskId: item.blocked.task.id, board: item.blocked.board }));

  // ---------------------------------------------------------------- answering
  /** Runs one answer at a time; `run` gives the line the finished card says, or null when nothing was settled. */
  const settle = async (item: WaitingItem, run: () => Promise<string | null>): Promise<boolean> => {
    if (lock.current) return false;
    const blocked = inboxAnswerBlocked(TEST_PROFILE_ONLY, live.current.connected);
    if (blocked) {
      say(blocked);
      return false;
    }
    lock.current = true;
    setHeld({ item, index: Math.max(0, shown.findIndex((i) => i.id === item.id)), text: null });
    let text: string | null = null;
    try {
      text = await run();
    } finally {
      if (text === null) {
        lock.current = false;
        setHeld(null);
      } else {
        setHeld((h) => h && { ...h, text });
        hapticSuccess();
        timer.current = setTimeout(() => { lock.current = false; setHeld(null); }, DONE_MS);
      }
    }
    return text !== null;
  };

  const answerApproval = (item: Extract<WaitingItem, { kind: 'approval' }>, choice: InboxChoice, include?: number[]) => settle(item, async () => {
    const target = item.card, at = Date.now();
    const current = () => standingApproval(live.current.inbox.approvals, target, choice === 'deny');
    if (!target.choices.includes(choice)) return null;
    const first = current();
    if (typeof first === 'string') { say(DETAILS_FAILED[first]); return null; }
    try {
      if (choice !== 'deny') {
        const ok = await authorize(`ツールの実行を${choice === 'once' ? '今回だけ' : choice === 'always' ? '常に' : 'この会話中は'}許可する`, () =>
          live.current.on && live.current.connected && typeof current() !== 'string' && !resolvedElsewhere(target, at, live.current.inbox));
        if (!ok) return null;
      }
      const latest = current();
      if (typeof latest === 'string') { say(DETAILS_FAILED[latest]); return null; }
      if (resolvedElsewhere(target, at, live.current.inbox) || !latest.choices.includes(choice)) { say(GONE); return null; }
      const status = await live.current.inbox.answer(latest, choice, include);
      if (status === 'already_resolved') { say(GONE); return null; }
      if (status === 'selection_required' || status === 'invalid_selection') {
        say(status === 'selection_required' ? '許可するジョブを1つ以上選んでください' : 'ジョブの内容を確認できないため、許可しませんでした。もう一度確認してください');
        void live.current.inbox.refresh();
        return null;
      }
      return choice === 'deny' ? '拒否しました' : `許可しました${choice === 'once' ? '' : `（${APPROVAL_SCOPE_LABELS[choice]}）`}`;
    } catch {
      say(FAILED);
      return null;
    }
  });

  const readDetails = async (card: ApprovalCard) => {
    if (lock.current) return;
    const blocked = inboxAnswerBlocked(TEST_PROFILE_ONLY, live.current.connected);
    if (blocked) { say(blocked); return; }
    const status = await live.current.inbox.loadDetails(card).catch(() => 'unknown' as const);
    if (status === 'found') return;
    say(DETAILS_FAILED[status]);
    void live.current.inbox.refresh();
  };

  const answerRoom = (item: Extract<WaitingItem, { kind: 'room' }>, choice: string) => settle(item, async () => {
    const { room, action } = item.ask;
    if (rosterBlocked(room.members)) { say(rosterWarning); return null; }
    if (choice !== 'once' && choice !== 'deny') return null;
    try {
      if (choice === 'once' && !await authorize('グループでのツールの実行を今回だけ許可する', () => live.current.on && live.current.connected)) return null;
      await groupsApi(client).approve(room, action.attempt, action.request, choice);
      store.dropRoomAsk(room.room_id, action.request);
      return choice === 'deny' ? '拒否しました' : '許可しました';
    } catch {
      say(FAILED);
      return null;
    }
  });

  const answerQuestion = (item: Extract<WaitingItem, { kind: 'question' }>, card: ApprovalCard, answer: string) => settle(item, async () => {
    try {
      const status = await live.current.inbox.answerClarify(card, answer);
      forget(item);
      if (status === 'already_resolved') { say(GONE); return null; }
      return !answer ? 'スキップしました' : card.multiSelect ? '回答しました' : `「${answer}」と回答しました`;
    } catch {
      say(FAILED);
      return null;
    }
  });
  const forget = (item: Extract<WaitingItem, { kind: 'question' }>) =>
    reportAttention(item.profile, false, '', true, item.note.sessionId ?? MAIN_ATTENTION_KEY);

  // ---------------------------------------------------------------- a tapped notification finds its card
  const { request } = tray;
  useEffect(() => {
    if (!on || !request || !connected) return;
    let active = true;
    const { profile: scope, ...ask } = request;
    void locatePrompt(client, { ...ask, profile: scope }, client.getSnapshot().profiles.map((p) => p.name), heldByBotChat).then((found) => {
      if (!active) return;
      if (found.status === 'found' && found.card.kind === 'approval') {
        setTrayCard(approvalItemId(found.card));
        void live.current.inbox.refresh();
      } else if (found.status === 'found') {
        const { profile, question = '', sessionId } = found.card;
        const stored = request.session_id ?? sessionId;
        const side = isCanonical(client.getSnapshot().profiles.find((p) => p.name === profile), stored) ? undefined : stored;
        reportAttention(profile, true, question, true, side ?? MAIN_ATTENTION_KEY);
        setTrayCard(questionItemId(profile, side));
      } else if (found.status === 'other') {
        setTrayCard(inputItemId(found.profile, found.sessionId));
        void live.current.inbox.refresh();
      } else if (found.status === 'gone') say(GONE);
      endTrayRequest();
    });
    return () => { active = false; };
  }, [on, request, connected, client, say]);

  // Opening it reads everything again: a task finished on its own screen must be gone on the way back.
  useEffect(() => {
    if (!on || !connected) return;
    void live.current.inbox.refresh();
    void store.refresh();
  }, [on, connected, store]);

  // ---------------------------------------------------------------- the open card stays in view over the keyboard
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef(0), box = useRef({ y: 0, height: 0 });
  useEffect(() => {
    if (keyboard <= 0) return;
    const t = setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, box.current.y + box.current.height + 14 - viewport.current), animated: true }), 60);
    return () => clearTimeout(t);
  }, [keyboard]);
  // A card that closes or finishes pulls what follows it up: the open card's head comes back into sight.
  const offset = useRef(0), seen = useRef('');
  const step = `${open}\u0000${held?.text ?? ''}`;
  const placeOpen = (e: LayoutChangeEvent) => {
    box.current = e.nativeEvent.layout;
    if (seen.current === step) return;
    seen.current = step;
    const top = Math.max(0, box.current.y - 8);
    if (offset.current > top) scroll.current?.scrollTo({ y: top, animated: true });
  };

  const pull = () => {
    setRefreshing(true);
    void Promise.all([inbox.refresh(), store.refresh()]).finally(() => setRefreshing(false));
  };
  const readAll = async () => {
    const n = await inbox.markAllRead().catch(() => 0);
    say(n ? `${n}件を既読にしました` : '既読にできませんでした。接続を確かめてください。');
  };
  const openResult = (e: InboxEntry) => {
    setEntry(e);
    if (!TEST_PROFILE_ONLY) inbox.markRead(e).catch(() => say('既読にできませんでした'));
  };

  const fresh = inbox.items.filter((e) => e.unread || e.running), old = inbox.items.filter((e) => !e.unread && !e.running);
  const nothing = !shown.length && !inbox.items.length && !links.length;
  const results = (list: readonly InboxEntry[]) => (
    <Paper>
      {list.map((e, i) => <ResultRow key={e.session_id} entry={e} name={botOf(e)} row={rowOf(e.bot ?? e.profile)} first={!i} onPress={() => openResult(e)} />)}
    </Paper>
  );

  return (
    <>
      <ScrollView ref={scroll} style={{ flex: 1, marginBottom: keyboard }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 34 + insets.bottom }}
        onLayout={(e) => { viewport.current = e.nativeEvent.layout.height; }}
        onScroll={(e) => { offset.current = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />}>
        {TEST_PROFILE_ONLY ? <Notice tone="info" icon="lock" text="テストモードです。表示だけで、回答は止めています。" style={{ backgroundColor: theme.surface }} /> : null}
        {!connected ? (
          <Notice tone="offline" text="接続していません。前回の内容を表示しています。" action={snap.state === 'offline' ? '再接続' : undefined}
            onAction={() => void client.reconnect().catch(() => {})} style={{ marginTop: TEST_PROFILE_ONLY ? 8 : 0, backgroundColor: theme.surface }} />
        ) : null}
        {!inbox.loaded && connected && !shown.length ? <Loading style={{ minHeight: 220 }} /> : inbox.error && nothing ? (
          <Blank title="読み込めませんでした" style={{ paddingHorizontal: 10 }}
            action={<SecondaryButton label="再試行" icon="refresh-cw" disabled={refreshing} onPress={pull} style={{ flex: 0, alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 22 }} />}>
            接続を確認して、もう一度お試しください。
          </Blank>
        ) : nothing ? (
          <Blank title="受信はまだありません" style={{ paddingHorizontal: 10 }}
            action={<PrimaryButton label="ルーティンを作成" icon="plus" onPress={() => go(() => nav.navigate('RoutineNew'))}
              style={{ alignSelf: 'flex-start', marginTop: 12, paddingLeft: 22, paddingRight: 28 }} />}>
            エージェントからの質問、承認の依頼、ルーティンの結果がここに届きます。
          </Blank>
        ) : (
          <>
            {shown.length ? <PageSection title="対応待ち" aside={`${shown.length}件`} style={{ marginTop: 2, paddingHorizontal: 10 }} /> : (
              <View style={{ minHeight: 52, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                <AppIcon name="check" size={22} strokeWidth={2.8} color={theme.fg} />
                <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 17, lineHeight: 25, color: theme.fg }}>対応待ちはありません</Text>
              </View>
            )}
            {shown.map((item) => {
              const isOpen = item.id === open;
              const done = held?.item.id === item.id ? held.text : null;
              return (
                <WaitCard key={item.id} item={item} name={nameOf(item)} row={rowOf(item.profile)} open={isOpen} done={done}
                  onToggle={() => { if (!lock.current) setTrayCard(isOpen ? '' : item.id); }}
                  onLayout={(e) => { if (isOpen) placeOpen(e); }}>
                  {item.kind === 'approval' ? (
                    <ApprovalBody row={rowOf(item.profile)} id={item.id} command={item.card.command} description={item.card.description}
                      details={item.card} choices={item.card.choices} active={on}
                      onDetails={!item.card.detailsLoaded && canLoadApprovalDetails(item.card) ? () => readDetails(item.card) : undefined}
                      onAnswer={(choice, include) => answerApproval(item, choice as InboxChoice, include)} onOpen={() => openChat(item.card.profile, item.card.sessionId)} />
                  ) : item.kind === 'room' ? (
                    <ApprovalBody row={rowOf(item.profile)} id={item.id} command={item.ask.action.command} description={item.ask.action.description}
                      choices={[item.ask.action.allow && 'once', item.ask.action.deny && 'deny'].filter((c) => typeof c === 'string')} active={on}
                      onAnswer={(choice) => answerRoom(item, choice)}
                      onOpen={() => go(() => nav.navigate('Main', homeLink({ screen: 'Group', params: { groupId: item.ask.room.room_id } }), { pop: true }))} />
                  ) : item.kind === 'question' ? (
                    <QuestionBody item={item} sessionId={item.note.sessionId ?? mainSession(rowOf(item.profile))} connected={connected}
                      onAnswer={(card, answer) => answerQuestion(item, card, answer)}
                      onGone={() => { say(GONE); forget(item); }} onOpen={() => openChat(item.profile, item.note.sessionId)} />
                  ) : item.kind === 'task' ? (
                    <TaskBody item={item} writable={kanbanWritable(snap)} settle={(run) => settle(item, run)} say={say}
                      onDone={() => store.dropTask(item.blocked.board, item.blocked.task.id)} onOpen={() => openTask(item)} />
                  ) : (
                    <View style={{ gap: 8 }}>
                      <Notice tone="info" text="保管庫の入力は会話の専用シートで、それ以外はサーバーのターミナルで入力すると続きます。" />
                      <Note>パスワードや秘密の値は、会話の入力欄に書かないでください。</Note>
                    </View>
                  )}
                </WaitCard>
              );
            })}

            {links.length ? (
              <>
                <PageSection title="連携の確認" aside={`${links.length}件`} style={{ paddingHorizontal: 10 }} />
                <Paper>
                  {links.map((l, i) => (
                    <PressableRow key={`${l.kind}:${l.id}`} accessibilityLabel={`${l.name}、${l.status}`}
                      onPress={() => go(() => l.kind === 'app' ? nav.navigate('AppDetail', { slug: l.id }) : nav.navigate('McpDetail', { name: l.id }))}
                      style={[rowStyle, i ? { borderTopWidth: 1, borderTopColor: theme.line } : null]}>
                      {l.kind === 'app' ? <Logo url={l.logoUrl} slug={l.id} name={l.name} /> : <McpTile name={l.name} />}
                      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                        <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 24, color: theme.fg }}>{l.name}</Text>
                        <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{l.status}</Text>
                      </View>
                      <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>確認</Text>
                      <AppIcon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} />
                    </PressableRow>
                  ))}
                </Paper>
              </>
            ) : null}

            {fresh.length ? (
              <>
                <PageSection title="新着" style={{ paddingHorizontal: 10 }} action={!TEST_PROFILE_ONLY && fresh.some((e) => e.unread)
                  ? <MiniAction label="すべて既読" accessibilityLabel="すべて既読にする" onPress={() => void readAll()} /> : undefined} />
                {results(fresh)}
              </>
            ) : null}
            {old.length ? (
              <>
                <PageSection title="以前の結果" style={{ paddingHorizontal: 10 }} />
                {results(old.slice(0, older))}
                {old.length > older ? (
                  <MiniAction label={`さらに表示（${old.length - older}件）`} onPress={() => setOlder((n) => n + OLD_STEP)} style={{ alignSelf: 'center', paddingRight: 12 }} />
                ) : null}
              </>
            ) : null}
            <Note style={{ marginTop: 14, paddingHorizontal: 10 }}>既読の状態は、他の端末やデスクトップと同期されます。</Note>
          </>
        )}
      </ScrollView>
      {toast}
      <ResultSheet entry={entry} name={entry ? botOf(entry) : ''} row={entry ? rowOf(entry.bot ?? entry.profile) : undefined} onClose={() => setEntry(null)}
        onRuns={(e) => { setEntry(null); if (e.job_id) go(() => nav.navigate('RoutineRuns', { jobId: e.job_id!, profile: e.profile })); }}
        onTalk={(e) => {
          setEntry(null);
          const profile = e.bot ?? e.profile;
          // entry.bot is a job-name tag; a foreign tagged profile must not receive this profile's session id.
          openChat(profile, profile === e.profile ? e.session_id : undefined);
        }} />
    </>
  );
}

const mainSession = (row: ProfileRow | undefined) => row && canonicalIds(row)[0];

const rowStyle = { minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12 } as const;

function Paper({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  return <View style={{ borderRadius: 26, paddingHorizontal: 16, paddingVertical: 6, backgroundColor: theme.surface, boxShadow: theme.elevSoft }}>{children}</View>;
}

function WaitCard({ item, name, row, open, done, onToggle, onLayout, children }: {
  item: WaitingItem; name: string; row: React.ComponentProps<typeof BotAvatar>['row']; open: boolean; done: string | null;
  onToggle: () => void; onLayout: (e: LayoutChangeEvent) => void; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const eyebrow = waitingEyebrow(item, name), title = waitingTitle(item);
  const when = item.kind === 'approval' ? `・${shortWhen(item.card.since)}` : '';
  return (
    <Animated.View layout={RESIZE} exiting={LEAVE} onLayout={onLayout}
      style={{ marginBottom: 8, borderRadius: 26, backgroundColor: theme.surface, boxShadow: theme.elevSoft }}>
      <PressableRow accessibilityLabel={[eyebrow, title, open ? waitingFrom(item) : ''].filter(Boolean).join('、')} accessibilityState={{ expanded: open }} onPress={onToggle}
        style={{ minHeight: 74, paddingVertical: 13, paddingLeft: 14, paddingRight: 16, flexDirection: 'row', alignItems: open ? 'flex-start' : 'center', gap: 12 }}>
        {row ? <BotAvatar row={row} size={46} box={46} /> : (
          <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={item.kind === 'task' ? 'clipboard-list' : 'face'} size={23} strokeWidth={2} color={theme.fg2} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{eyebrow}</Text>
          <Text numberOfLines={open ? undefined : 2} style={{ ...fontStyle('700'), fontSize: 17, lineHeight: 25, color: theme.fg }}>{title}</Text>
          {open ? <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{waitingFrom(item)}{when}</Text> : null}
        </View>
        <View style={{ height: open ? 46 : undefined, justifyContent: 'center' }}>
          <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={19} strokeWidth={2.6} color={theme.fg2} />
        </View>
      </PressableRow>
      {open ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
          {done !== null ? (
            <View accessible accessibilityLiveRegion="polite" style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <AppIcon name="check" size={20} strokeWidth={3} color={theme.fg} />
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 24, color: theme.fg }}>{done}</Text>
            </View>
          ) : children}
        </View>
      ) : null}
    </Animated.View>
  );
}

function QuestionBody({ item, sessionId, connected, onAnswer, onGone, onOpen }: {
  item: Extract<WaitingItem, { kind: 'question' }>; sessionId?: string; connected: boolean;
  onAnswer: (card: ApprovalCard, answer: string) => Promise<boolean>; onGone: () => void; onOpen: () => void;
}) {
  const client = useHermesClient();
  // This client saw the question being asked, so its session may be read; anything else is answered in the conversation.
  const [found, setFound] = useState<ApprovalCard | 'loading' | 'elsewhere'>('loading');
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (!connected || !sessionId) { setFound((f) => typeof f === 'string' ? 'elsewhere' : f); return; }
    let live = true;
    setFound((f) => typeof f === 'string' ? 'loading' : f);
    void locatePrompt(client, { kind: 'clarify', session_id: sessionId, profile: item.profile, prompted: true }, [item.profile], heldByBotChat).then((r) => {
      if (!live) return;
      if (r.status === 'gone') gone.current();
      else setFound(r.status === 'found' && r.card.kind === 'clarify' ? r.card : 'elsewhere');
    });
    return () => { live = false; };
  }, [client, connected, sessionId, item.profile, item.note.text]);
  const card = useMemo((): ApprovalPrompt | null => typeof found === 'string' ? null : ({
    ...pickApprovalDetails(found), kind: 'clarify', prompt_id: found.requestId, execution_generation: found.generation ?? 0, question: found.question, choices: found.choices, multi_select: found.multiSelect,
  }), [found]);
  if (found === 'loading') return <Loading style={{ minHeight: 72 }} />;
  if (typeof found === 'string' || !card) return <PrimaryButton label="会話で回答" onPress={onOpen} style={{ height: 52, borderRadius: 26 }} />;
  return <ClarifyPromptCard bare card={card} onOpen={onOpen} onAnswer={(answer) => onAnswer(found, answer)} />;
}

/** Reply to a blocked task: a comment, then back to 開始待ち. Only the move is tried again when it alone failed. */
function TaskBody({ item, writable, settle, say, onDone, onOpen }: {
  item: Extract<WaitingItem, { kind: 'task' }>; writable: boolean; settle: (run: () => Promise<string | null>) => Promise<boolean>;
  say: (text: string) => void; onDone: () => void; onOpen: () => void;
}) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const { board, task } = item.blocked;
  const [reason, setReason] = useState(() => taskBlockedReason(task));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retry = useRef<(() => Promise<KanbanTask>) | null>(null);
  const [again, setAgain] = useState(false);
  const api = useMemo(() => createKanbanApi(client, { board }), [client, board]);
  useEffect(() => () => api.dispose(), [api]);
  useEffect(() => {
    let live = true;
    api.fetchTask(task.id).then((d) => { if (live) setReason(taskBlockedReason(d.task, d.events) ?? taskBlockedReason(task)); }, () => {});
    return () => { live = false; };
  }, [api, task.id, task.latest_summary]);

  const submit = async () => {
    const text = draft.trim();
    if (busy) return;
    if (!again && !text) { say('返信を入力してください'); return; }
    setBusy(true);
    setError(null);
    await settle(async () => {
      try {
        if (again && retry.current) {
          const moved = await retry.current();
          onDone();
          return requeueOutcomeMessage(moved?.status);
        }
        const result = await api.commentAndRequeue(task.id, text, { status: task.status });
        if (!result.error) {
          onDone();
          return requeueOutcomeMessage(result.task?.status, undefined, { commented: true });
        }
        setDraft('');
        retry.current = result.retry ?? null;
        setAgain(!!result.retry);
        setError(`返信は残しましたが、開始待ちに戻せませんでした。${describeKanbanFailure(result.error)}`);
      } catch (e) {
        setError(again ? `開始待ちに戻せませんでした。${describeKanbanFailure(e)}` : describeKanbanFailure(e));
      }
      return null;
    });
    setBusy(false);
  };

  return (
    <View style={{ gap: 12 }}>
      <Text style={{ ...fontStyle(), fontSize: 15, lineHeight: 25, color: theme.fg }}>{reason || '理由は書かれていません。'}</Text>
      {error ? <Notice tone="error" text={error} /> : null}
      {writable && !again ? (
        <TextInput multiline value={draft} editable={!busy} onChangeText={(v) => { setDraft(v); if (error) setError(null); }}
          accessibilityLabel={`「${task.title}」への返信`} placeholder="返信を書く" placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ minHeight: 78, maxHeight: 180, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 20, backgroundColor: theme.fill,
            textAlignVertical: 'top', ...fontStyle(), fontSize: 16, lineHeight: 24, color: theme.fg }} />
      ) : null}
      {writable ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="タスクを開く" disabled={busy} onPress={onOpen} />
          <PrimaryButton label={again ? 'もう一度戻す' : '返信して再開'} busy={busy} disabled={busy} onPress={() => void submit()} style={{ flex: 1, height: 48, borderRadius: 24 }} />
        </View>
      ) : <CardLink label="タスクを開く" onPress={onOpen} />}
    </View>
  );
}

function ResultRow({ entry: e, name, row, first, onPress }: {
  entry: InboxEntry; name: string; row: React.ComponentProps<typeof BotAvatar>['row']; first: boolean; onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <PressableRow accessibilityLabel={`${e.title}、${name}${e.running ? '、実行中' : e.unread ? '、未読' : ''}`} accessibilityState={{ disabled: e.running }}
      disabled={e.running} onPress={onPress} style={[rowStyle, first ? null : { borderTopWidth: 1, borderTopColor: theme.line }]}>
      <BotAvatar row={row} size={40} box={40} running={e.running} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 24, color: theme.fg }}>{e.title}</Text>
        <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{`${name}　${e.preview}`}</Text>
      </View>
      {e.running ? <Spinner size={20} /> : e.unread ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.fg }} /> : (
        <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{shortWhen(e.delivered_at * 1000)}</Text>
      )}
    </PressableRow>
  );
}

function ResultSheet({ entry, name, row, onClose, onRuns, onTalk }: {
  entry: InboxEntry | null; name: string; row: React.ComponentProps<typeof BotAvatar>['row'];
  onClose: () => void; onRuns: (e: InboxEntry) => void; onTalk: (e: InboxEntry) => void;
}) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const client = useHermesClient();
  const [output, setOutput] = useState<{ id: string; text: string } | null>(null);
  // the sheet keeps its content while it slides away
  const [last, setLast] = useState({ entry, name, row });
  if (entry && last.entry !== entry) setLast({ entry, name, row });
  useEffect(() => {
    if (!entry) return;
    let live = true;
    fetchRunOutput(client, entry.session_id, entry.profile).catch(() => null)
      .then((text) => { if (live) setOutput({ id: entry.session_id, text: text || entry.preview }); });
    return () => { live = false; };
  }, [client, entry]);
  const e = last.entry;
  if (!e) return null;
  return (
    <BottomSheet visible={!!entry} onClose={onClose} title={e.title}>
      <View style={{ marginTop: 2, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <BotAvatar row={last.row} size={54} box={48} />
        <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {`${last.name}・${runWhen(e.delivered_at * 1000)}`}
        </Text>
      </View>
      {output?.id === e.session_id ? (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 4 }} style={{ marginTop: 6, maxHeight: height * 0.5 }}>
          <Markdown text={output.text} base={{ fontSize: 15, lineHeight: 24 }} onSurface />
        </ScrollView>
      ) : <Loading style={{ minHeight: 72 }} />}
      <View style={{ marginTop: 16, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <SecondaryButton label="実行の詳細" disabled={!e.job_id} onPress={() => onRuns(e)} style={{ flex: 0, height: 52, borderRadius: 26, paddingHorizontal: 18 }} />
        <PrimaryButton label="チャットで続ける" style={{ flex: 1 }} onPress={() => onTalk(e)} />
      </View>
    </BottomSheet>
  );
}
