// D-RoutineRuns: one routine's runs grouped 今日 / 今週 / それ以前, newest first; a run's sheet shows its result and what
// it said, naming execution failures apart from delivery failures. While a run is in flight, 今回の実行を中止 stops
// only that run (the schedule stays). A focusAt from Today / the routine detail opens the matching run's sheet once;
// a focus far from the loaded runs just shows the history.
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, Card, EmptyState, HeaderBack, PressableRow, PrimaryButton, ScreenHeader, SectionLabel, Spinner,
  useHeaderPad,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import {
  deliverLabel, durationLabel, findRunForFocus, groupRunsToday, normalizeRuns, parseDeliver, runWhen, scheduleLabel, STATUS_WORD,
  type RunRow,
} from '../../hermes/routines/routine-format';
import { fetchRunOutput, fetchRuns, routineScope, RunsUnavailable } from '../../hermes/routines/routines-api';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { AlertLine, Line, Loading, nextText, NoticeLine, ResultMark, ScheduleChip, TextBox, useBotName, WideButton } from './parts';
import { useRoutines } from './use-routines';

export function RoutineRunsScreen({ navigation, route }: RootScreenProps<'RoutineRuns'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const testMode = TEST_PROFILE_ONLY && !client.getSnapshot().demo;
  // local params (the navigation contract is shared with other screens): focusAt opens one run once
  const params = route.params as { jobId: string; profile?: string; focusAt?: number; previous?: boolean };
  const { jobId } = params;
  const focusAt = typeof params.focusAt === 'number' && Number.isFinite(params.focusAt) ? params.focusAt : undefined;
  // the owner's list: an id copied into two profiles would otherwise resolve to the default profile's copy
  const scope = routineScope(params.profile);
  const { jobs, connected, reload, stopRun, isStopping, notice } = useRoutines(scope);
  const job = jobs?.find((j) => j.id === jobId);
  const profile = job?.profile ?? scope;
  const nameOf = useBotName();
  const bot = nameOf(job?.bot ?? profile);
  const [raw, setRaw] = useState<{ data: unknown } | null>(null);
  const [failure, setFailure] = useState<'unavailable' | 'error' | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSel] = useState<RunRow | null>(null);
  const [shown, setShown] = useState(false);
  const [out, setOut] = useState<{ id: string; text: string | null; loading: boolean } | null>(null);
  const seq = useRef(0);
  const focusSeen = useRef<number | null>(null);

  const openRun = useCallback((r: RunRow) => {
    setSel(r);
    setShown(true);
    if (!r.sessionId) return setOut(null);
    setOut({ id: r.id, text: null, loading: true });
    const done = (text: string | null) => setOut((o) => (o?.id === r.id ? { id: r.id, text, loading: false } : o));
    fetchRunOutput(client, r.sessionId, profile).then(done, () => done(null));
  }, [client, profile]);

  const load = useCallback(async () => {
    if (!connected) return;
    const n = ++seq.current;
    try {
      const data = await fetchRuns(client, jobId, profile);
      if (n !== seq.current) return;
      setRaw({ data });
      setFailure(null);
    } catch (e) {
      if (n === seq.current) setFailure(e instanceof RunsUnavailable ? 'unavailable' : 'error');
    }
  }, [client, connected, jobId, profile]);

  useFocusEffect(useCallback(() => {
    if (!connected) return;
    void load();
    const off = client.on('cron.changed', () => void load());
    return () => {
      seq.current++;
      off();
    };
  }, [client, connected, load]));

  const lastStatus = job?.lastStatus;
  const rows = useMemo(() => (raw ? normalizeRuns(raw.data, { lastStatus }) : null), [raw, lastStatus]);

  const sel = rows?.find((r) => r.id === selected?.id) ?? selected;
  const destination = sel?.status === 'error' ? job?.failureDeliver ?? job?.deliver : job?.deliver;
  const chatProfile = parseDeliver(destination).chats[0] || job?.profile || job?.bot || scope;
  useEffect(() => {
    if (!rows || !jobs || focusAt === undefined || focusSeen.current === focusAt) return;
    focusSeen.current = focusAt;
    const match = findRunForFocus(rows, focusAt, params.previous);
    if (match) openRun(match);
  }, [focusAt, params.previous, rows, jobs, openRun]);

  const note = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const next = job ? nextText(job) : '';
  // a script-only run has no session row, so the job's own live execution counts too
  const live = !!job && (job.live || !!rows?.some((r) => r.status === 'running'));
  let body: React.ReactNode;
  if (!rows && !connected) {
    body = <EmptyState icon="cloud-off" title="接続を待っています" body="接続が戻ると実行履歴を表示します。" />;
  } else if (!rows && failure === 'unavailable') {
    body = <Text style={[note, { marginTop: 16, paddingHorizontal: 20 }]}>{'この接続では実行履歴を読み込めません。\nサインインして接続すると表示できます。'}</Text>;
  } else if (!rows && failure) {
    body = (
      <EmptyState icon="cloud-off" title="読み込めませんでした">
        <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => void load()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    );
  } else if (!rows) {
    body = <Loading />;
  } else {
    body = (
      <>
        {failure ? <View style={{ marginTop: 12, paddingHorizontal: 16 }}><AlertLine>実行履歴を更新できませんでした</AlertLine></View> : null}
        {rows.length ? null : <Text style={[note, { marginTop: 16, paddingHorizontal: 20 }]}>まだ実行していません。</Text>}
        {groupRunsToday(rows).map((g) => (
          <View key={g.name}>
            <SectionLabel inset={20} style={{ marginTop: 8 }}>{g.name}</SectionLabel>
            <Card style={{ marginHorizontal: 16 }}>
              {g.runs.map((r) => {
                const when = runWhen(r.startedAt);
                const result = `${STATUS_WORD[r.status]}${r.reason ? `・${r.reason}` : ''}`;
                return (
                  <PressableRow key={r.id} accessibilityLabel={`${when}、${result}`} onPress={() => openRun(r)}
                    style={{ minHeight: 64, paddingLeft: 16, paddingRight: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                    <View style={{ width: 20, alignItems: 'center' }}><ResultMark kind={r.status} size={18} /></View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: theme.fg, ...TABULAR_NUMS }}>{when}</Text>
                      <Text numberOfLines={1} style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{`${result} · ${durationLabel(r)}`}</Text>
                    </View>
                    <AppIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
                  </PressableRow>
                );
              })}
            </Card>
          </View>
        ))}
        <Text style={[note, { marginTop: 10, paddingHorizontal: 20 }]}>実行ごとの出力はサーバーに残ります。</Text>
      </>
    );
  }

  const loadingOut = !!sel && out?.id === sel.id && out.loading;
  const fetched = sel && out?.id === sel.id ? out.text : null;
  const hint = sel?.status === 'error' && job?.enabled ? '次回は予定どおり実行されます。' : null;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 28 + insets.bottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} progressViewOffset={top} colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2}
            onRefresh={() => {
              setRefreshing(true);
              // the job too: a script-only run shows only in its live execution
              void Promise.all([load(), reload()]).finally(() => setRefreshing(false));
            }} />
        }
      >
        {job ? (
          <Card style={{ marginHorizontal: 16 }}>
            <View style={{ paddingVertical: 14, paddingHorizontal: 16, gap: 8 }}>
              <Text style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{job.title}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ScheduleChip label={scheduleLabel(job.schedule, job.runAt)} />
                {next ? <Text numberOfLines={1} style={[note, { flexShrink: 1 }]}>{next}</Text> : null}
              </View>
            </View>
          </Card>
        ) : null}
        {notice ? <View style={{ marginTop: 12, paddingHorizontal: 16 }}><NoticeLine notice={notice} /></View> : null}
        {live && job && connected && !testMode ? (
          <WideButton label="今回の実行を中止" icon="square" busy={isStopping(job)} style={{ marginTop: 12, marginHorizontal: 16 }}
            onPress={() => void stopRun(job).then(load)} />
        ) : null}
        {body}
      </ScrollView>

      <ScreenHeader title="実行履歴" left={<HeaderBack label="ルーティンの一覧に戻る" onPress={() => navigation.goBack()} />} />

      <BottomSheet visible={shown} onClose={() => setShown(false)} title={sel ? `${runWhen(sel.startedAt)} の実行` : ''}>
        {sel ? (
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            <View style={{ marginTop: 4, paddingHorizontal: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 10 }}>
                <ResultMark kind={sel.status} size={22} />
                <Text style={{ flexShrink: 1, ...fontStyle('800'), fontSize: 24, lineHeight: 32, color: theme.fg }}>{STATUS_WORD[sel.status]}</Text>
              </View>
              <Line label="所要時間">{durationLabel(sel)}</Line>
              <Line label={sel.status === 'error' ? '失敗時の送信先' : '結果の送信先'}>{deliverLabel(destination, bot, nameOf)}</Line>
              {job?.model ? <Line label="モデル">{job.model}</Line> : null}
            </View>
            {sel.status === 'half' ? (
              <View style={{ marginTop: 10, paddingHorizontal: 4, gap: 6 }}>
                <AlertLine>{'実行は完了しましたが、送信できませんでした。\nサーバーの接続を確認してください。'}</AlertLine>
                {sel.reason ? <Text selectable style={note}>{`送信できなかった理由: ${sel.reason}`}</Text> : null}
              </View>
            ) : null}
            {sel.status === 'error' ? (
              <View style={{ marginTop: 10, paddingHorizontal: 4 }}>
                <Text style={{ paddingHorizontal: 4, marginBottom: 2, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>エラー</Text>
                <TextBox>{sel.reason || '原因はサーバーに記録されていません。'}</TextBox>
              </View>
            ) : null}
            <Text style={{ marginTop: 8, paddingHorizontal: 4, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>
              出力
            </Text>
            <TextBox maxHeight={240}>
              {loadingOut ? (
                <View accessible accessibilityLabel="出力を読み込んでいます" style={{ height: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <Spinner size={18} />
                </View>
              ) : fetched || sel.preview || '出力はありません。'}
            </TextBox>
            {hint ? <Text style={[note, { marginTop: 10, paddingHorizontal: 4 }]}>{hint}</Text> : null}
            {chatProfile ? (
              <WideButton label={`${nameOf(chatProfile)}のチャットを開く`} icon="message-circle" style={{ marginTop: 14 }}
                onPress={() => {
                  setShown(false);
                  navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'home', { screen: 'BotChat', params: { profile: chatProfile } }));
                }} />
            ) : null}
          </ScrollView>
        ) : null}
      </BottomSheet>
    </View>
  );
}
