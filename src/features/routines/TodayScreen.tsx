// Today (TodayTab / HubToday): the day's occurrences around a large moon ring, the selected occurrence's paper card,
// a chronological list of the day, and the empty / loading / error / offline / test-mode states. The ring handles the
// drag physics; this screen owns the selected occurrence (keyed by job id + time so same-time slots stay selectable),
// the big clock, the card and the day list. Reads/writes go through useRoutines in RoutinesScreen.
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState, FlatList, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, Card, EmptyState, HeaderBack, HeaderCircleButton, PressableRow, PrimaryButton, Spinner, Tap,
  TextButton, useDockPad,
} from '../../components';
import { buzz, useReducedMotion } from '../../components/motion';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import type { ConnectionState, ProfileRow } from '../../hermes/transport/client';
import { clock, findRunForFocus, normalizeRuns, routineKey, scheduleLabel, WEEK } from '../../hermes/routines/routine-format';
import { fetchRunOutput, fetchRuns, type Routine } from '../../hermes/routines/routines-api';
import {
  expandToday, hourGap, relativeLabel, skyColor, skyInkColor, todayCardBody, todaySky,
  type TodayEvent,
} from '../../hermes/routines/today-timeline';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { BotAvatar } from '../bots/BotAvatar';
import { Icon, type FeatureIconName } from './icons';
import { MoonRing } from './MoonRing';
import { layDay, moonRadius, nearestEventAtPosition, posOf, sameTimeInfo } from './moon-scene';
import { ActionPill, useBotName } from './parts';

export interface TodayScreenProps {
  jobs: Routine[] | null;
  error: string | null;
  banners: React.ReactNode;
  connected: boolean;
  connectionState: ConnectionState;
  testMode: boolean;
  http: boolean;
  refreshing: boolean;
  toggle: (job: Routine, on: boolean) => Promise<void>;
  isRunning: (job: Routine) => boolean;
  onRefresh: () => void;
  onRetry: () => void;
  onReconnect: () => void;
  onCreate: () => void;
  onOpenAll: () => void;
  onOpenDetail: (job: Routine) => void;
  onOpenRuns: (job: Routine, focusAt?: number) => void;
  onRun: (job: Routine) => void;
  onBackToHub?: () => void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const mod24 = (h: number) => ((h % 24) + 24) % 24;
const hourOf = (d: Date) => d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
const eventKey = (ev: TodayEvent) => `${routineKey(ev.routine)}\u0000${ev.at}`;
const profileOf = (ev: TodayEvent) => ev.routine.bot ?? ev.profile ?? '';
/** The mock's hm(Math.round(rot * 12) / 12): five-minute steps, wrapping at midnight. */
function formatClockHour(hour: number): string {
  const bucket = Math.round(mod24(hour) * 12);
  const mins = (bucket * 5) % 1440;
  return `${Math.floor(mins / 60)}:${pad2(mins % 60)}`;
}

// Wait for the ring to settle before reading one result; never fetch a transcript for every flag passed.
function useSlotOutput(event: TodayEvent | null) {
  const client = useHermesClient();
  const [output, setOutput] = useState<{ key: string; text: string } | null>(null);
  const key = event ? eventKey(event) : null;
  const { id, profile, lastRunAt, lastStatus } = event?.routine ?? {};
  const at = event?.at;
  useEffect(() => {
    if (!id || !profile || !key || !lastRunAt || !at || lastRunAt < at) return;
    let active = true;
    const load = async () => {
      const runs = normalizeRuns(await fetchRuns(client, id, profile), { lastStatus });
      const run = findRunForFocus(runs, at);
      if (!active || !run || run.status === 'running') return;
      const text = run.sessionId ? await fetchRunOutput(client, run.sessionId, profile) : run.preview;
      if (active && text) setOutput({ key, text });
    };
    // Preview is optional: keep the schedule summary and the link to the full history if the fetch fails.
    const timer = setTimeout(() => void load().catch(() => {}), 350);
    return () => { active = false; clearTimeout(timer); };
  }, [client, id, key, profile, at, lastRunAt, lastStatus]);
  return key && output?.key === key ? output.text : null;
}

function StepButton({ icon, label, onPress }: { icon: FeatureIconName; label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} onPress={onPress}
      style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: theme.surface, boxShadow: theme.elevSoft, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={26} strokeWidth={2.4} color={theme.fg} />
    </Tap>
  );
}

export function TodayScreen({
  jobs, error, banners, connected, connectionState, testMode, http, refreshing,
  toggle, isRunning, onRefresh, onRetry, onReconnect, onCreate, onOpenAll, onOpenDetail, onOpenRuns, onRun, onBackToHub,
}: TodayScreenProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const dockPadTabs = useDockPad('dockt');
  const dockPad = onBackToHub ? 28 + insets.bottom : dockPadTabs;
  const { width, height } = useWindowDimensions();
  const profiles = useProfiles();
  const nameOf = useBotName();
  const focused = useIsFocused();
  const worldFocused = useAgentWorldFocus();
  const { invalidate: invalidateWorld } = useAgentWorld();
  const reduced = useReducedMotion();
  const compact = height < 700;
  const narrow = width > 0 && width <= 380;
  const ringR = moonRadius(width > 0 ? width : 390);

  const [now, setNow] = useState(() => new Date());
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const [listed, setListed] = useState(false);
  const [selKey, setSelKey] = useState<string | null>(null);
  const [clockHour, setClockHour] = useState(() => hourOf(new Date()));
  const [focusReq, setFocusReq] = useState<{ hour: number; index: number } | null>(null);
  const [topH, setTopH] = useState(0);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!focused || !appActive) return;
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, [focused, appActive]);

  const nowMs = now.getTime();
  const nowHour = hourOf(now);
  const events = useMemo(() => (jobs ? expandToday(jobs, now) : []), [jobs, now]);
  const eventsRef = useRef<TodayEvent[]>([]);
  eventsRef.current = events;

  const dateKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const ready = !!jobs && events.length > 0;
  const empty = !!jobs && events.length === 0;
  const offlineNoData = !jobs && !connected;
  const failedLoad = !jobs && connected && !!error;
  const loading = !jobs && connected && !error;

  const dayLayout = useMemo(() => layDay(events, ringR), [events, ringR]);
  // Same-time occurrences have distinct rim positions; "now" picks by the laid-out position (mock nearNow).
  const nearestNowIdx = useMemo(
    () => nearestEventAtPosition(dayLayout, posOf(dayLayout, nowHour)),
    [dayLayout, nowHour],
  );
  const eventIndices = useMemo(() => new Map(events.map((event, i) => [eventKey(event), i])), [events]);
  const selectedIdx = selKey ? eventIndices.get(selKey) ?? -1 : -1;
  const activeIdx = selectedIdx >= 0 ? selectedIdx : nearestNowIdx;
  const active = activeIdx >= 0 ? events[activeIdx] : null;
  const listedShown = listed && ready;
  // The shell's full-window world host sits behind this route: keep the layer registered only on the live ring.
  const ringActive = focused && appActive && !listedShown && worldFocused;
  useEffect(() => { if (ringActive) invalidateWorld(); }, [ringActive, invalidateWorld]);
  const output = useSlotOutput(http && connected && focused && appActive && !listedShown
    && active?.routine.enabled && active.at <= nowMs ? active : null);

  const card = useMemo(() => {
    const job = active?.routine;
    return job && {
      body: todayCardBody(job, output),
      toggle: scheduleLabel(job.schedule, job.runAt).startsWith('毎日') ? '毎日' : '有効',
    };
  }, [active?.routine, output]);

  const displayHour = selectedIdx < 0 && active ? active.hour : clockHour;
  const sky = todaySky(skyColor(displayHour), theme, listedShown);
  const skyInk = skyInkColor(sky);
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEK[now.getDay()]}曜日`;

  const selectIndex = useCallback((idx: number) => {
    const ev = eventsRef.current[idx];
    if (!ev || idx === activeIdx) return;
    buzz('selection', reduced);
    setSelKey(eventKey(ev));
  }, [activeIdx, reduced]);
  // Also covers midnight and editing/deleting the selected schedule while Today is in the background.
  useEffect(() => {
    if (!active) {
      setListed(false);
      setSelKey(null);
      setFocusReq(null);
    } else if (selectedIdx < 0) {
      setSelKey(eventKey(active));
      setClockHour(active.hour);
      setFocusReq({ hour: active.hour, index: activeIdx });
    }
  }, [active, activeIdx, selectedIdx]);

  const pickEvent = (idx: number) => {
    const ev = events[idx];
    if (!ev) return;
    selectIndex(idx);
    setListed(false);
    setFocusReq({ hour: ev.hour, index: idx });
  };
  const step = (dir: 1 | -1) => pickEvent((activeIdx + dir + events.length) % events.length);
  const goNow = () => pickEvent(nearestNowIdx);
  const [away, setAway] = useState(false);

  const rowOf = (profile: string): ProfileRow =>
    profiles.find((p) => p.name === profile) ?? { name: profile, path: '' };

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {onBackToHub ? <HeaderBack label="管理に戻る" onPress={onBackToHub} /> : null}
      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: ready ? skyInk : theme.fg }}>
        {dateLabel}
      </Text>
      {ready ? (
        <>
          {!listedShown ? (
            <View pointerEvents={away ? 'auto' : 'none'} accessibilityElementsHidden={!away} importantForAccessibility={away ? 'auto' : 'no-hide-descendants'}
              style={{ opacity: away ? 1 : 0 }}>
              <Tap accessibilityLabel="現在に戻る" disabled={!away} onPress={goNow}
                style={{ height: 44, justifyContent: 'center' }}>
                <View style={{ height: 36, paddingHorizontal: 11, borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elevSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>現在</Text>
                </View>
              </Tap>
            </View>
          ) : null}
          <HeaderCircleButton icon={listedShown ? 'calendar' : 'clipboard-list'} label={listedShown ? 'タイムラインに戻す' : 'リスト表示'}
            accessibilityState={{ selected: listedShown }} onPress={() => setListed((v) => !v)} />
          {testMode || !connected ? null : <HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="ルーティンを作成" onPress={onCreate} />}
        </>
      ) : null}
    </View>
  );

  // ---------------------------------------------------------------- loading / error / offline / empty
  if (!ready || !active || !card) {
    let body: React.ReactNode;
    if (offlineNoData) {
      body = (
        <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、今日の予定を表示します。'}>
          {connectionState === 'offline' ? (
            <PrimaryButton label="再接続" icon="refresh-cw" onPress={onReconnect} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
          ) : null}
        </EmptyState>
      );
    } else if (failedLoad) {
      body = (
        <EmptyState icon="cloud-off" title="予定を読み込めませんでした" body={'接続を確認して、もう一度お試しください。'}>
          <PrimaryButton label="再試行" icon="refresh-cw" onPress={onRetry} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else if (loading) {
      body = (
        <View accessible accessibilityLabel="今日の予定を読み込んでいます" style={{ flex: 1, minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <Spinner size={24} />
          <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>今日の予定を読み込んでいます</Text>
        </View>
      );
    } else if (empty) {
      body = (
        <EmptyState icon="calendar" title="今日の予定はありません" body={'毎朝の要約や、週次の点検などを自動化できます。'}>
          <PrimaryButton label="ルーティンを作成" icon="plus" disabled={testMode || !connected} onPress={onCreate}
            style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
          <TextButton label={`すべてのルーティン（${jobs?.length ?? 0}件）`} onPress={onOpenAll} style={{ marginTop: 6 }} />
        </EmptyState>
      );
    } else {
      body = null;
    }
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, gap: 8 }}>
          {header}
          {banners}
        </View>
        {body}
      </View>
    );
  }

  // ---------------------------------------------------------------- ready: ring / card / clock
  const job = active.routine;
  const botName = nameOf(job.bot ?? job.profile ?? active.profile);
  const status = relativeLabel(active, now);
  const paused = !job.enabled && job.state !== 'completed';
  const tie = sameTimeInfo(events, dayLayout, activeIdx);
  const tieCount = tie && tie.count > 1 ? tie.count : 0;
  const isPast = active.at <= nowMs;
  const running = isRunning(job) || job.live;
  const cardLabel = running ? '実行中…' : isPast ? '結果を見る' : '今実行';
  const cardDisabled = running || !connected || (!isPast && (!http || testMode || job.state === 'completed'));
  const clockText = Math.abs(hourGap(active.hour, displayHour)) < 0.001
    ? clock(active.at) : Math.abs(hourGap(nowHour, displayHour)) < 0.001
      ? clock(nowMs) : formatClockHour(displayHour);
  // Keep the ring's current-time pin and major ticks clear of the bottom controls.
  const moonTop = Math.min(Math.max(topH + (compact ? 72 : 106), height * 0.68), height - dockPad - 112);

  const insertAt = listedShown ? events.findIndex((e) => e.at > nowMs) : -1;
  const divider = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, paddingHorizontal: 12 }}>
      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>現在</Text>
      <View style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: theme.fg }} />
    </View>
  );
  const renderSlot = ({ item: ev, index: idx }: { item: TodayEvent; index: number }) => {
    const evJob = ev.routine;
    const evProfile = profileOf(ev);
    const evBot = nameOf(evJob.bot ?? evJob.profile ?? ev.profile);
    const evStatus = relativeLabel(ev, now);
    return (
      <View>
        {idx === insertAt ? divider : null}
        <PressableRow accessibilityLabel={`${clock(ev.at)}、${evJob.title}、${evBot}、${evStatus}`}
          onPress={() => pickEvent(idx)}
          style={{ minHeight: 64, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ width: 54, ...fontStyle('800'), ...TABULAR_NUMS, fontSize: 15, lineHeight: 20, color: theme.fg }}>{clock(ev.at)}</Text>
          <BotAvatar row={rowOf(evProfile)} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 21, color: evJob.enabled || evJob.state === 'completed' ? theme.fg : theme.fg2 }}>
              {evJob.title}
            </Text>
            <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{`${evBot}・${evStatus}`}</Text>
          </View>
        </PressableRow>
      </View>
    );
  };
  const allRoutines = (
    <PressableRow accessibilityLabel={`すべてのルーティン、${jobs?.length ?? 0}件`} onPress={onOpenAll}
      style={{ minHeight: 56, marginTop: 6, paddingHorizontal: 12, borderRadius: 18, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 21, color: theme.fg }}>すべてのルーティン</Text>
      <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{`${jobs?.length ?? 0}件`}</Text>
      <Icon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );

  return (
    <View style={{ flex: 1, backgroundColor: ringActive ? 'transparent' : sky }}>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { display: listedShown ? 'none' : 'flex' }]}>
        <MoonRing
          events={events}
          key={dateKey}
          initialHour={active.hour}
          nowHour={nowHour}
          nowMs={nowMs}
          selectedIndex={activeIdx}
          nearestNowIndex={nearestNowIdx}
          onAwayChange={setAway}
          moonTop={moonTop}
          bottomPad={dockPad}
          active={ringActive}
          profiles={profiles}
          focusRequest={focusReq}
          onSelect={selectIndex}
          onHourChange={setClockHour}
        />
      </View>
      <View style={{ flex: 1 }} pointerEvents="box-none">
        {listedShown ? (
          <>
            <View pointerEvents="box-none" style={{ paddingTop: insets.top + 8, paddingHorizontal: 16 }}>{header}</View>
            <Animated.View entering={FadeIn.duration(150)} style={{ flex: 1, marginHorizontal: 12, marginTop: 8, marginBottom: dockPad, gap: 8 }}>
              {banners}
              <FlatList data={events} renderItem={renderSlot} keyExtractor={eventKey}
                showsVerticalScrollIndicator={false} style={{ backgroundColor: theme.surface, borderRadius: 26 }}
                contentContainerStyle={{ padding: 8 }}
                ListFooterComponent={<>{insertAt < 0 ? divider : null}{allRoutines}</>}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh}
                  colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />} />
            </Animated.View>
          </>
        ) : (
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}
            style={{ flexGrow: 0, maxHeight: Math.max(200, moonTop - 66) }}
            onContentSizeChange={(_, h) => setTopH(h)}
            contentContainerStyle={{ paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 4, gap: compact ? 6 : 8 }}>
            {header}
            {banners}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: -8 }}>
              <StepButton icon="chevron-left" label="前の予定" onPress={() => step(-1)} />
              <Text accessibilityRole="header" accessibilityLabel={`${clockText}の予定`} numberOfLines={1} adjustsFontSizeToFit
                style={{ flex: 1, textAlign: 'center', ...fontStyle('800'), ...TABULAR_NUMS, fontSize: compact ? 64 : 76, lineHeight: compact ? 64 : 76, letterSpacing: compact ? -3.5 : -4.2, color: skyInk }}>
                {clockText}
              </Text>
              <StepButton icon="chevron-right" label="次の予定" onPress={() => step(1)} />
            </View>
            <Card>
              <View style={{ paddingTop: compact ? 14 : 18, paddingHorizontal: 20, paddingBottom: 14 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2, marginBottom: 4 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{botName}</Text>
                  <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: paused ? theme.fg2 : theme.fg }}>{status}</Text>
                  {tieCount > 1 && tie ? (
                    <View accessible accessibilityLabel={`同じ時刻に${tieCount}件。その${tie.position}件目`}
                      style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <Text importantForAccessibility="no" style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>
                        {narrow ? `${tieCount}件` : `同じ時刻に${tieCount}件`}
                      </Text>
                      {tieCount < 7 ? (
                        <View importantForAccessibility="no" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          {tie.indices.map((idx) => (
                            <View key={idx} style={{
                              width: 5,
                              height: idx === activeIdx ? 14 : 8,
                              borderRadius: 3,
                              backgroundColor: theme.fg,
                              opacity: idx === activeIdx ? 1 : 0.32,
                              transform: [{ rotate: '7deg' }],
                            }} />
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
                <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 19, lineHeight: 26, color: theme.fg }}>{job.title}</Text>
                <Text numberOfLines={compact ? 2 : 3} style={{ marginTop: 7, minHeight: 52, ...fontStyle('400'), fontSize: 15, lineHeight: 26, color: theme.fg }}>
                  {card.body}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 12 }}>
                  <View style={{ flex: 1, minWidth: 104, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <AppSwitch label={`${job.title}、有効`} value={job.enabled} onValueChange={(on) => { void toggle(job, on); }} disabled={testMode || !connected || job.state === 'completed'} />
                    <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                      {card.toggle}
                    </Text>
                  </View>
                  <ActionPill label="詳細" accessibilityLabel={`${job.title}の詳細`} onPress={() => onOpenDetail(job)} />
                  <ActionPill label={cardLabel} disabled={cardDisabled}
                    accessibilityLabel={isPast ? `${job.title}の結果を見る` : `${job.title}を今実行`}
                    onPress={() => {
                      if (isPast) onOpenRuns(job, active.at);
                      else onRun(job);
                    }} />
                </View>
              </View>
            </Card>
          </ScrollView>
        )}
      </View>
    </View>
  );
}
