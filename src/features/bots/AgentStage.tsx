// Home's stage: the Agents side by side behind the edge of the sheet, one in the middle at a time. Swiping brings the
// next one forward; the field, the words under the edge and the message bar's recipient follow (BotsScreen). Everyone
// looks towards the middle, and the one in the middle looks down at what is being typed.
import React, { useEffect, useRef } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  Extrapolation, interpolate, scrollTo, useAnimatedReaction, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle,
  useDerivedValue, useSharedValue, withSpring, type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import {
  AppIcon, LivingFace, SPRING_GENTLE, SPRING_JELLY, SPRING_SNAPPY, Spinner, Tap, agentPalette, faceOf, hapticLight, hapticSelection, peekTop,
  type Mood,
} from '../../components';
import type { RosterBot } from '../../hermes/bots/roster';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { BotIcon } from './bot-icons';
import { useBotAvatar } from './use-bot';

export function moodOf(bot: Pick<RosterBot, 'attention' | 'running'>, asleep: boolean): Mood {
  return asleep ? 'asleep' : bot.attention ? 'attention' : bot.running ? 'thinking' : 'idle';
}

/** How far the middle of one Agent is from the next. */
export const stageStep = (width: number) => Math.round(Math.min(width * 0.64, 340));

function StageFace({ bot, i, pos, gazeY, size, step, edge, asleep, live, onPress, onLongPress }: {
  bot: RosterBot; i: number; pos: SharedValue<number>; gazeY: SharedValue<number>; size: number; step: number; edge: number;
  asleep: boolean; live: boolean; onPress: () => void; onLongPress: () => void;
}) {
  const uri = useBotAvatar(bot.row, bot.meta);
  const press = useSharedValue(0);
  const gazeX = useDerivedValue(() => interpolate(pos.value - i, [-1, 0, 1], [-1.3, 0, 1.3], Extrapolation.CLAMP));
  const place = useAnimatedStyle(() => {
    const off = Math.min(1, Math.abs(pos.value - i));
    // the ones at the side stand further back: smaller, and lower behind the edge
    return { transform: [{ translateY: off * size * 0.06 }, { scale: 1 - 0.3 * off }] };
  });
  return (
    <Animated.View style={[{ position: 'absolute', left: (step - size) / 2, top: edge - peekTop(bot.face, size),
      transformOrigin: ['50%', peekTop(bot.face, size), 0] }, place]}>
      <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={400} accessible={false}
        onPressIn={() => { press.value = withSpring(1, SPRING_SNAPPY); }}
        onPressOut={() => { press.value = withSpring(0, SPRING_JELLY); }}>
        <LivingFace name={bot.face} uri={uri} size={size} mood={moodOf(bot, asleep)} live={live} gazeX={gazeX} gazeY={gazeY}
          press={press} seed={(i * 0.37) % 1} />
      </Pressable>
    </Animated.View>
  );
}

export function AgentStage({ bots, index, onIndex, onOpen, onMenu, pos, scroll, edge, size, typing, asleep, live }: {
  bots: RosterBot[];
  /** The one in the middle. A change from outside (the recipient list) glides there. */
  index: number;
  onIndex: (i: number) => void;
  onOpen: (profile: string) => void;
  onMenu: (profile: string) => void;
  /** Written here: which Agent is in the middle, fractions while swiping. */
  pos: SharedValue<number>;
  /** The page's own scroll. */
  scroll: SharedValue<number>;
  edge: number;
  size: number;
  typing: boolean;
  asleep: boolean;
  live: boolean;
}) {
  const { width } = useWindowDimensions();
  const step = stageStep(width);
  const list = useAnimatedRef<Animated.ScrollView>();
  // where a glide from outside is going; −1 while the finger decides. Only the finger reports an index, and only a new one.
  const glide = useSharedValue(index), told = useSharedValue(index);
  const last = bots.length - 1;
  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      pos.value = e.contentOffset.x / step;
      if (glide.value >= 0 && Math.abs(pos.value - glide.value) < 0.02) glide.value = -1;
    },
    onBeginDrag: () => { glide.value = -1; },
  }, [step]);
  const latest = useRef(onIndex);
  latest.current = onIndex;
  const report = (i: number) => { hapticSelection(); latest.current(i); };
  useAnimatedReaction(() => (glide.value < 0 ? Math.max(0, Math.min(last, Math.round(pos.value))) : -1), (now) => {
    if (now < 0 || now === told.value) return;
    told.value = now;
    scheduleOnRN(report, now);
  }, [last]);

  const placed = useRef(false);
  const go = (animated: boolean) => scheduleOnUI((i: number, x: number) => {
    'worklet';
    told.value = i;
    if (Math.abs(pos.value - i) < 0.5 && animated) return; // already there: the finger brought it
    glide.value = i;
    scrollTo(list, x, 0, animated);
    if (!animated) { pos.value = i; glide.value = -1; }
  }, index, index * step);
  // Another Agent is glided to. The same one at another place (the list was sorted again), a list that got shorter or a
  // turned screen is put right at once, with nobody passing by.
  const name = bots[index].row.name;
  const before = useRef({ name, count: bots.length, step });
  useEffect(() => {
    const was = before.current;
    before.current = { name, count: bots.length, step };
    if (placed.current) go(was.name !== name && was.count <= bots.length && was.step === step);
  }, [name, index, bots.length, step]);

  const look = useSharedValue(0);
  useEffect(() => { look.value = withSpring(typing ? 1.3 : 0, SPRING_GENTLE); }, [typing, look]);
  const gazeY = useDerivedValue(() => Math.max(look.value, interpolate(scroll.value, [0, 120], [0, 1.2], Extrapolation.CLAMP)));
  return (
    <Animated.ScrollView ref={list} horizontal onScroll={onScroll} scrollEventThrottle={16} showsHorizontalScrollIndicator={false}
      snapToInterval={step} decelerationRate="fast" disableIntervalMomentum scrollEnabled={bots.length > 1} keyboardShouldPersistTaps="handled"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      onContentSizeChange={() => {
        if (placed.current) return;
        placed.current = true;
        go(false);
      }}
      // taller than the stage: the faces go on below the edge, behind the sheet
      style={{ position: 'absolute', top: 0, left: 0, right: 0, height: edge + size * 0.4 }}
      contentContainerStyle={{ paddingHorizontal: (width - step) / 2 }}>
      {bots.map((bot, i) => (
        <View key={bot.row.name} style={{ width: step, height: '100%' }}>
          {Math.abs(i - index) <= 2 ? (
            <StageFace bot={bot} i={i} pos={pos} gazeY={gazeY} size={size} step={step} edge={edge} asleep={asleep}
              live={live && Math.abs(i - index) <= 1}
              onPress={() => { if (i === index) { hapticLight(); onOpen(bot.row.name); } else onIndex(i); }}
              onLongPress={() => onMenu(bot.row.name)} />
          ) : null}
        </View>
      ))}
    </Animated.ScrollView>
  );
}

/** Under the edge: who is in the middle, what they are up to, and the way into their chat. */
export function StageWords({ bot, index, pos, asleep, onOpen, onMenu, onStep }: {
  bot: RosterBot; index: number; pos: SharedValue<number>; asleep: boolean; onOpen: () => void; onMenu: () => void;
  /** To the next (1) or previous (−1) Agent; absent when there is nowhere to go. */
  onStep: { next?: () => void; previous?: () => void };
}) {
  const { theme } = useTheme();
  const { head, eyes } = agentPalette(faceOf(bot.face), theme);
  // the words change while they are out of sight, halfway between two Agents
  const words = useAnimatedStyle(() => {
    const off = Math.max(-0.5, Math.min(0.5, pos.value - index));
    return { opacity: Math.max(0, 1 - Math.abs(off) * 2.6), transform: [{ translateX: -off * 44 }] };
  }, [index]);
  const said = bot.preview || 'まだ会話はありません。';
  const [state, detail] = asleep ? ['オフライン', 'サーバーにつながると目を覚まします。']
    : bot.attention ? ['承認待ち', bot.attentionText ?? '確認が必要です。']
    : bot.running ? ['実行中', said]
    : bot.unread > 0 ? [`未読 ${bot.unread > 99 ? '99+' : bot.unread} 件`, said]
    : [bot.tag, said];
  const waiting = bot.attention && !asleep;
  const mark = waiting ? <BotIcon name="shield-alert" size={15} strokeWidth={2.3} color={theme.yellow} />
    : bot.running && !asleep ? <Spinner size={13} />
    : bot.unread > 0 && !asleep ? <View key={head} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: head }} /> : null;
  const actions = [
    { name: 'longpress', label: 'メニューを開く' },
    ...(onStep.next ? [{ name: 'next', label: '次の Agent' }] : []),
    ...(onStep.previous ? [{ name: 'previous', label: '前の Agent' }] : []),
  ];
  return (
    <Animated.View style={words}>
      <Tap onPress={onOpen} onLongPress={onMenu} delayLongPress={400} accessibilityLabel={[bot.name, state, detail].filter(Boolean).join('。')}
        accessibilityHint="チャットを開きます。長押しでメニュー" accessibilityActions={actions}
        onAccessibilityAction={({ nativeEvent: { actionName } }) =>
          actionName === 'longpress' ? onMenu() : actionName === 'next' ? onStep.next?.() : actionName === 'previous' ? onStep.previous?.() : undefined}
        style={{ paddingTop: 20, paddingBottom: 14, paddingLeft: 24, paddingRight: 20, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 30, lineHeight: 38, letterSpacing: -0.4, color: theme.fg }}>{bot.name}</Text>
          {state || mark ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {mark}
              <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle(mark || asleep ? '600' : '400'), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20,
                color: mark || asleep ? theme.fg : theme.fg2 }}>{state}</Text>
            </View>
          ) : null}
          <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 15, lineHeight: 23, color: theme.fg }}>{detail}</Text>
        </View>
        {/* keyed: another Agent's colour is another view, never a rounded one repainted (see Fill) */}
        <View key={head} style={{ height: 52, minWidth: 52, paddingHorizontal: waiting ? 20 : 0, borderRadius: 26, backgroundColor: head,
          alignItems: 'center', justifyContent: 'center' }}>
          {waiting ? <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 20, color: theme.dark ? theme.bg : theme.fg }}>確認する</Text>
            : <AppIcon name="message-circle" size={23} strokeWidth={2.2} color={eyes} />}
        </View>
      </Tap>
    </Animated.View>
  );
}
