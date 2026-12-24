// Today (TodayTab / HubToday): the day's occurrences around a large moon ring, the selected occurrence's paper card,
// a chronological list of the day, and the empty / loading / error / offline / test-mode states. The ring handles the
// drag physics; this screen owns the selected occurrence (keyed by job id + time so same-time slots stay selectable),
// the big clock, the card and the day list. Reads/writes go through useRoutines in RoutinesScreen.
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, Card, EmptyState, HeaderBack, HeaderCircleButton, PressableRow, PrimaryButton, Spinner, Tap,
  TextButton, useDockPad,
} from '../../components';
import { useProfiles } from '../../hermes/client-context';
import type { ConnectionState, ProfileRow } from '../../hermes/transport/client';
import { clock, lastResult } from '../../hermes/routines/routine-format';
import type { Routine, RunNotice } from '../../hermes/routines/routines-api';
import {
  expandToday, hourGap, nearestEventIndex, relativeLabel, skyColor, skyInkColor, type TodayEvent,
} from '../../hermes/routines/today-timeline';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { Notice } from '../connectors/parts';
import { Icon, type FeatureIconName } from './icons';
import { MoonRing } from './MoonRing';
import { ActionPill, AlertLine, NoticeLine, useBotName } from './parts';

export interface TodayScreenProps {
  jobs: Routine[] | null;
  error: string | null;
  notice: (RunNotice & { jobId: string }) | null;
  failed: string | null;
  connected: boolean;
  connectionState: ConnectionState;
  testMode: boolean;
  http: boolean;
  refreshing: boolean;
  sheetOpen: boolean;
  toggle: (job: Routine, on: boolean) => Promise<void>;
  isRunning: (id: string) => boolean;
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

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const pad2 = (n: number) => String(n).padStart(2, '0');
const mod24 = (h: number) => ((h % 24) + 24) % 24;
const hourOf = (d: Date) => d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
const eventKey = (ev: TodayEvent) => `${ev.routine.id}\u0000${ev.at}`;
const profileOf = (ev: TodayEvent) => ev.profile ?? ev.routine.profile ?? ev.routine.bot ?? '';
const eventClock = (ev: TodayEvent) => {
  const d = new Date(ev.at);
  return `${d.getHours()}:${pad2(d.getMinutes())}`;
};
/** The mock's hm(Math.round(rot * 12) / 12): five-minute steps, wrapping at midnight. */
function formatClockHour(hour: number): string {
  const bucket = Math.round(mod24(hour) * 12);
  const mins = (bucket * 5) % 1440;
  return `${Math.floor(mins / 60)}:${pad2(mins % 60)}`;
}
function spanWords(minutes: number): string {
  if (minutes < 60) return `${minutes}分`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}時間${m}分` : `${h}時間`;
}

/**
 * "N分前に完了" only when the job's last successful run belongs to this occurrence. A past slot with no matching
 * success stays a planned time ("30分前") — never asserted as done.
 */
function completionLabel(event: TodayEvent, events: readonly TodayEvent[], now: Date): string | null {
  const job = event.routine;
  if (!job.enabled && job.state !== 'completed') return null;
  if (event.at > now.getTime()) return null;
  if (!job.lastRunAt || lastResult(job.lastStatus, job.lastRunAt) !== 'ok') return null;
  const runAt = job.lastRunAt;
  // A run may start a few seconds before its slot due to clock rounding, but not much earlier.
  if (runAt < event.at - 60_000) return null;
  const next = events.find((e) => e.routine.id === job.id && e.at > event.at);
  if (next ? runAt >= next.at : runAt > event.at + 3_600_000) return null;
  const mins = Math.max(0, Math.round((now.getTime() - runAt) / 60_000));
  if (mins < 2) return 'ついさっき完了';
  return `${spanWords(mins)}前に完了`;
}

function eventStatus(event: TodayEvent, events: readonly TodayEvent[], now: Date): string {
  const job = event.routine;
  if (!job.enabled && job.state !== 'completed') return '停止中';
  return completionLabel(event, events, now) ?? relativeLabel(event, now);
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
  jobs, error, notice, failed, connected, connectionState, testMode, http, refreshing, sheetOpen,
  toggle, isRunning, onRefresh, onRetry, onReconnect, onCreate, onOpenAll, onOpenDetail, onOpenRuns, onRun, onBackToHub,
}: TodayScreenProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const dockPad = useDockPad('dockt');
  const { width, height } = useWindowDimensions();
  const profiles = useProfiles();
  const nameOf = useBotName();
  const focused = useIsFocused();
  const compact = height < 700;

  const [now, setNow] = useState(() => new Date());
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const [listed, setListed] = useState(false);
  const [selKey, setSelKey] = useState<string | null>(null);
  const [clockHour, setClockHour] = useState(() => hourOf(new Date()));
  const [focusReq, setFocusReq] = useState<{ hour: number; seq: number } | null>(null);
  const [topH, setTopH] = useState(0);
  const seqRef = useRef(0);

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
  const dayRef = useRef(dateKey);
  useEffect(() => {
    if (dayRef.current === dateKey) return;
    dayRef.current = dateKey;
    setSelKey(null);
    setFocusReq(null);
    setClockHour(hourOf(new Date()));
  }, [dateKey]);
  useEffect(() => {
    if (events.length) return;
    if (listed) setListed(false);
    if (focusReq) setFocusReq(null);
  }, [events.length, listed, focusReq]);

  const ready = !!jobs && events.length > 0;
  const empty = !!jobs && events.length === 0;
  const offlineNoData = !jobs && !connected;
  const failedLoad = !jobs && connected && !!error;
  const loading = !jobs && connected && !error;
  const alert = jobs ? failed ?? error : null;

  const nearestNowIdx = events.length ? nearestEventIndex(events, nowHour) : -1;
  const selectedIdx = selKey ? events.findIndex((e) => eventKey(e) === selKey) : -1;
  const activeIdx = selectedIdx >= 0 ? selectedIdx : nearestNowIdx;
  const active = activeIdx >= 0 ? events[activeIdx] : null;
  const listedShown = listed && ready;

  const sky = skyColor(clockHour);
  const skyInk = skyInkColor(sky);
  const dateLabel = (() => {
    const m = now.getMonth() + 1;
    const d = now.getDate();
    const w = WEEK[now.getDay()];
    return width < 360 ? `${m}/${d} ${w}曜` : `${m}月${d}日 ${w}曜日`;
  })();

  const selectIndex = useCallback((idx: number) => {
    const ev = eventsRef.current[idx];
    if (ev) setSelKey(eventKey(ev));
  }, []);
  const requestHour = (hour: number) => {
    seqRef.current += 1;
    setFocusReq({ hour, seq: seqRef.current });
  };
  const step = (dir: 1 | -1) => {
    if (!events.length) return;
    const base = activeIdx >= 0 ? activeIdx : 0;
    const idx = (base + dir + events.length) % events.length;
    setSelKey(eventKey(events[idx]));
    requestHour(events[idx].hour);
    if (listed) setListed(false);
  };
  const goNow = () => {
    if (nearestNowIdx < 0) return;
    setSelKey(eventKey(events[nearestNowIdx]));
    requestHour(events[nearestNowIdx].hour);
  };
  const pickEvent = (idx: number) => {
    const ev = events[idx];
    if (!ev) return;
    setListed(false);
    setSelKey(eventKey(ev));
    requestHour(ev.hour);
  };
  const away = active && nearestNowIdx >= 0
    ? Math.abs(hourGap(events[nearestNowIdx].hour, clockHour)) >= 0.3
    : false;

  const rowOf = (profile: string): ProfileRow =>
    profiles.find((p) => p.name === profile) ?? { name: profile, path: '' };

  const bannerNodes: React.ReactNode[] = [];
  if (jobs && !connected) {
    bannerNodes.push(
      <Notice key="offline" tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。"
        action={connectionState === 'offline' ? '再接続' : undefined} onAction={onReconnect} />,
    );
  }
  if (testMode) {
    bannerNodes.push(<Notice key="test" tone="info" text="テストモードでは書き込みできません" />);
  }
  if (notice) bannerNodes.push(<NoticeLine key="notice" notice={notice} />);
  if (alert) bannerNodes.push(<AlertLine key="alert">{alert}</AlertLine>);
  const banners = bannerNodes.length ? <View style={{ gap: 8 }}>{bannerNodes}</View> : null;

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
                  <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{width < 360 ? '現在' : '現在に戻る'}</Text>
                </View>
              </Tap>
            </View>
          ) : null}
          <HeaderCircleButton icon={listedShown ? 'calendar' : 'clipboard-list'} label={listedShown ? 'タイムラインに戻す' : 'リスト表示'}
            accessibilityState={{ selected: listedShown }} onPress={() => setListed((v) => !v)} />
          {testMode ? null : <HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="ルーティンを作成" onPress={onCreate} />}
        </>
      ) : null}
    </View>
  );

  // ---------------------------------------------------------------- loading / error / offline / empty
  if (!ready) {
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
          <PrimaryButton label="ルーティンを作成" icon="plus" disabled={testMode} onPress={onCreate}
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
  const job = active!.routine;
  const profile = profileOf(active!);
  const botName = nameOf(job.bot ?? job.profile ?? active!.profile);
  const status = eventStatus(active!, events, now);
  const paused = !job.enabled && job.state !== 'completed';
  const isPast = active!.at <= nowMs;
  const running = isRunning(job.id);
  const cardLabel = running ? '実行中…' : isPast ? '結果を見る' : '今実行';
  const cardDisabled = running || (!isPast && (!http || testMode || !connected));
  const clockText = Math.abs(hourGap(active!.hour, clockHour)) < 0.06 ? eventClock(active!) : formatClockHour(clockHour);
  const moonTop = Math.min(Math.max(topH + 44, height * 0.5), Math.max(120, height - 150));

  const listItems: React.ReactNode[] = [];
  const insertAt = events.findIndex((e) => e.at > nowMs);
  const divider = (key: string) => (
    <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, paddingHorizontal: 12 }}>
      <Text style={{ ...fontStyle('800'), fontSize: 13, lineHeight: 18, color: theme.fg }}>現在</Text>
      <View style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: theme.fg }} />
    </View>
  );
  events.forEach((ev, idx) => {
    if (idx === insertAt) listItems.push(divider('now'));
    const evJob = ev.routine;
    const evProfile = profileOf(ev);
    const evBot = nameOf(evJob.bot ?? evJob.profile ?? ev.profile);
    const evStatus = eventStatus(ev, events, now);
    listItems.push(
      <PressableRow key={eventKey(ev)} accessibilityLabel={`${clock(ev.at)}、${evJob.title}、${evBot}、${evStatus}`}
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
      </PressableRow>,
    );
  });
  if (insertAt === -1) listItems.push(divider('now-end'));
  listItems.push(
    <PressableRow key="all" accessibilityLabel={`すべてのルーティン、${jobs?.length ?? 0}件`} onPress={onOpenAll}
      style={{ minHeight: 56, marginTop: 6, paddingHorizontal: 12, borderRadius: 18, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 15, lineHeight: 21, color: theme.fg }}>すべてのルーティン</Text>
      <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{`${jobs?.length ?? 0}件`}</Text>
      <Icon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>,
  );

  return (
    <View style={{ flex: 1, backgroundColor: sky }}>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { display: listedShown ? 'none' : 'flex' }]}>
        <MoonRing
          events={events}
          initialHour={nowHour}
          nowHour={nowHour}
          nowMs={nowMs}
          selectedIndex={activeIdx}
          moonTop={moonTop}
          resetKey={dateKey}
          active={focused && appActive && !listedShown && !sheetOpen}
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
            <ScrollView showsVerticalScrollIndicator={false} style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: dockPad, gap: 8 }}
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} progressViewOffset={insets.top + 48}
                  colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
              }>
              {banners}
              <Card><View style={{ paddingVertical: 8, paddingHorizontal: 8 }}>{listItems}</View></Card>
            </ScrollView>
          </>
        ) : (
          <View pointerEvents="box-none" onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            setTopH((prev) => (Math.abs(prev - h) < 0.5 ? prev : h));
          }} style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, gap: compact ? 6 : 8 }}>
            {header}
            {banners}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <StepButton icon="chevron-left" label="前の予定" onPress={() => step(-1)} />
              <Text accessibilityRole="header" accessibilityLabel={`${clockText}の予定`} numberOfLines={1} adjustsFontSizeToFit
                style={{ flex: 1, textAlign: 'center', ...fontStyle('800'), ...TABULAR_NUMS, fontSize: compact ? 64 : 76, lineHeight: compact ? 72 : 86, letterSpacing: -3, color: skyInk }}>
                {clockText}
              </Text>
              <StepButton icon="chevron-right" label="次の予定" onPress={() => step(1)} />
            </View>
            <Card>
              <View style={{ paddingTop: compact ? 14 : 18, paddingHorizontal: 18, paddingBottom: 14 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{botName}</Text>
                  <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: paused ? theme.fg2 : theme.fg }}>{status}</Text>
                </View>
                <Text numberOfLines={2} style={{ ...fontStyle('700'), fontSize: 19, lineHeight: 26, color: theme.fg }}>{job.title}</Text>
                <Text numberOfLines={compact ? 2 : 3} style={{ marginTop: 7, minHeight: compact ? 44 : 48, ...fontStyle('400'), fontSize: 15, lineHeight: 24, color: theme.fg }}>
                  {job.prompt?.trim() || '指示はありません'}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
                  <AppSwitch label={`${job.title}、有効`} value={job.enabled} onValueChange={(on) => { void toggle(job, on); }} disabled={testMode} />
                  <View style={{ flex: 1 }} />
                  <ActionPill label="詳細" accessibilityLabel={`${job.title}の詳細`} onPress={() => onOpenDetail(job)} />
                  <ActionPill label={cardLabel} primary disabled={cardDisabled}
                    accessibilityLabel={isPast ? `${job.title}の結果を見る` : `${job.title}を今実行`}
                    onPress={() => {
                      if (isPast) onOpenRuns(job, active!.at);
                      else onRun(job);
                    }} />
                </View>
              </View>
            </Card>
          </View>
        )}
      </View>
    </View>
  );
}
