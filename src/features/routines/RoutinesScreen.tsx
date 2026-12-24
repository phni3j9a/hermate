// D-Routines / D-RoutinesEmpty: a Bot's routines as cards with an on / off switch; a card opens its detail sheet,
// which edits the routine, runs it now (and stops that run), leads to the run history or deletes the routine.
// Edit / run now / stop are HTTP only, so a dev-attach connection does not offer them.
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, BottomSheet, Card, ConfirmDialog, EmptyState, HeaderBack, HeaderCircleButton, PrimaryButton,
  ScreenHeader, Tap, useDockPad, useHeaderPad,
} from '../../components';
import {
  deliverLabel, deliverShort, lastResult, nextWhen, repeatLabel, runWhen, scheduleLabel, STATUS_WORD,
} from '../../hermes/routines/routine-format';
import { routineScope, type Routine } from '../../hermes/routines/routines-api';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useAuthState, useProfiles } from '../../hermes/client-context';
import { BotAvatar } from '../bots/BotAvatar';
import { Icon } from './icons';
import { AlertLine, Code, Line, Loading, nextText, NoticeLine, ResultMark, ScheduleChip, TextBox, useBotName, WideButton } from './parts';
import { useRoutines } from './use-routines';

type RoutinesProps = RootScreenProps<'Routines'> | MainTabScreenProps<'TodayTab'> | HubStackScreenProps<'HubToday'>;

export function RoutinesScreen({ navigation, route }: RoutinesProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(66);
  const dockPad = useDockPad('dockt');
  const rootNav = navigation as RootScreenProps<'Routines'>['navigation'];
  const today = route.name === 'TodayTab' || route.name === 'HubToday';
  const scope = today ? undefined : routineScope((route as RootScreenProps<'Routines'>['route']).params?.profile);
  const nameOf = useBotName();
  const profiles = useProfiles();
  const bot = nameOf(scope);
  const title = today ? '今日' : scope ? `${bot}のルーティン` : 'ルーティン';
  const { jobs, error, refreshing, refresh, reload, toggle, remove, runNow, stopRun, isRunning, isStopping, notice, clearNotice } = useRoutines(scope);
  const http = !useAuthState().devAttach;
  // the sheet keeps the last job while it fades out (and after the job is gone)
  const [sel, setSel] = useState<Routine | null>(null);
  const [shown, setShown] = useState(false);
  const [ask, setAsk] = useState(false);
  const [askRun, setAskRun] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const job = sel && (jobs?.find((j) => j.id === sel.id) ?? sel);
  const create = () => rootNav.navigate('RoutineNew', { profile: scope });
  const note = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const alert = failed ?? error;
  // the page's 16 dp padding + 24 = the mock's 40 dp around an empty state
  const empty = { paddingHorizontal: 24, paddingBottom: 40 };

  const card = (j: Routine) => {
    const next = nextText(j);
    return (
      <Card key={j.id}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
          <Tap accessibilityLabel={`${j.title}の詳細`} onPress={() => { setSel(j); setShown(true); }}
            style={{ flex: 1, paddingVertical: 15, paddingLeft: 16, paddingRight: 4, gap: 8 }}>
            <Text style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: j.enabled ? theme.fg : theme.fg2 }}>{j.title}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ScheduleChip label={scheduleLabel(j.schedule, j.runAt)} />
              {next ? <Text numberOfLines={1} style={[note, { flexShrink: 1 }]}>{next}</Text> : null}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <ResultMark kind={lastResult(j.lastStatus, j.lastRunAt)} size={14} />
              <Text style={note}>{j.lastRunAt ? `前回 ${runWhen(j.lastRunAt)}` : '未実行'}</Text>
              <Text style={note}>·</Text>
              <Text numberOfLines={1} style={[note, { flexShrink: 1 }]}>{deliverShort(j.deliver)}</Text>
            </View>
          </Tap>
          <View style={{ paddingTop: 9, paddingRight: 12 }}>
            <AppSwitch label={`${j.title}、有効`} value={j.enabled} onValueChange={(on) => void toggle(j, on)} />
          </View>
        </View>
      </Card>
    );
  };

  let body: React.ReactNode;
  if (!jobs) {
    body = error ? (
      <EmptyState icon="cloud-off" title="読み込めませんでした" style={empty}>
        <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => void reload()}
          style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    ) : <Loading />;
  } else if (!jobs.length) {
    body = (
      <EmptyState
        style={empty}
        mark={
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="calendar-clock" size={30} strokeWidth={1.8} color={theme.fg2} />
          </View>
        }
        title="ルーティンはまだありません"
        body={`決まった時刻に、${bot}が自動で動きます。\n結果はチャットに届きます。`}
      >
        <PrimaryButton label="ルーティンを作成" icon="plus" onPress={create} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    );
  } else {
    body = (
      <>
        {alert ? <AlertLine>{alert}</AlertLine> : null}
        {jobs.map(card)}
        <View style={{ marginTop: 4, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <Icon name="info" size={15} strokeWidth={2} color={theme.fg2} />
          </View>
          <Text style={[note, { flex: 1 }]}>{'ルーティンはサーバー側で動きます。\nアプリを閉じていても実行されます。'}</Text>
        </View>
      </>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, gap: 12, paddingTop: top, paddingBottom: today ? dockPad : 16 + insets.bottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setFailed(null); clearNotice(); void refresh(); }} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }
      >
        {/* above any body: a one-off that finished may have left the list empty */}
        {notice ? <NoticeLine notice={notice} /> : null}
        {body}
      </ScrollView>

      <ScreenHeader
        left={route.name === 'TodayTab' ? null : route.name === 'HubToday'
          ? <HeaderBack label="Hub に戻る" onPress={() => navigation.dispatch(BACK_TO_HUB)} />
          : <HeaderBack onPress={() => navigation.goBack()} />}
        center={
          <View pointerEvents="none" accessible accessibilityRole="header" accessibilityLabel={title}
            style={{ flex: 1, height: 44, marginHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            {scope ? (
              <BotAvatar row={profiles.find(p => p.name === scope) ?? { name: scope, path: '' }} size={34} box={26} />
            ) : null}
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 17, ...fontStyle('600'), lineHeight: 24, color: theme.fg }}>{title}</Text>
          </View>
        }
        right={<HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="ルーティンを作成" onPress={create} />}
      />

      <BottomSheet visible={shown && !!job} onClose={() => setShown(false)} title={job?.title ?? ''}>
        {job ? (
          <RoutineDetail
            job={job}
            bot={nameOf(job.bot ?? job.profile ?? scope)}
            http={http}
            running={isRunning(job.id)}
            stopping={isStopping(job.id)}
            notice={notice?.jobId === job.id ? notice : null}
            onEdit={() => {
              setShown(false);
              rootNav.navigate('RoutineNew', { profile: job.profile ?? scope, jobId: job.id });
            }}
            onRun={() => setAskRun(true)}
            onStop={() => void stopRun(job)}
            onRuns={() => {
              setShown(false);
              rootNav.navigate('RoutineRuns', { jobId: job.id, profile: job.profile ?? scope });
            }}
            onRemove={() => setAsk(true)}
          />
        ) : null}
      </BottomSheet>

      <ConfirmDialog
        visible={askRun}
        title={job?.enabled ? '今すぐ実行しますか？' : '再開して今すぐ実行しますか？'}
        body={job ? runNowBody(job, deliverLabel(job.deliver, nameOf(job.bot ?? job.profile ?? scope), nameOf)) : ''}
        confirmLabel={job?.enabled ? '実行' : '再開して実行'}
        confirmIcon="play"
        onCancel={() => setAskRun(false)}
        onConfirm={() => {
          setAskRun(false);
          if (job) void runNow(job);
        }}
      />

      <ConfirmDialog
        visible={ask}
        title="ルーティンを削除しますか？"
        body={`「${job?.title ?? ''}」を削除します。\nこの操作は取り消せません。`}
        confirmLabel="削除"
        confirmIcon="trash-2"
        onCancel={() => setAsk(false)}
        onConfirm={() => {
          setAsk(false);
          setShown(false);
          if (job) remove(job).then(() => setFailed(null), () => setFailed('削除できませんでした。接続を確かめてください'));
        }}
      />
    </View>
  );
}

/** What a run now does: it delivers and counts like a scheduled run, and a paused routine stays resumed. */
function runNowBody(job: Routine, to: string): string {
  const lines = [
    job.enabled ? `「${job.title}」を今すぐ 1 回実行します。\n次回の予定は変わりません。` : `「${job.title}」の一時停止を解除して、今すぐ実行します。\nこのあとも予定どおり実行されます。`,
    `結果は${to}に届きます。`,
  ];
  return lines.join('\n');
}

function RoutineDetail({ job, bot, http, running, stopping, notice, onEdit, onRun, onStop, onRuns, onRemove }: {
  job: Routine; bot: string; http: boolean; running: boolean; stopping: boolean; notice: { text: string; alert: boolean } | null;
  onEdit: () => void; onRun: () => void; onStop: () => void; onRuns: () => void; onRemove: () => void;
}) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const live = running || job.live;
  const nameOf = useBotName();
  const last = lastResult(job.lastStatus, job.lastRunAt);
  return (
    <ScrollView style={{ maxHeight: height * 0.72 }} showsVerticalScrollIndicator={false}>
      {notice ? <View style={{ marginTop: 4 }}><NoticeLine notice={notice} /></View> : null}
      <View style={{ marginTop: 4, paddingHorizontal: 4 }}>
        <Line label="状態">{job.state === 'completed' ? '完了' : live ? '実行中' : job.enabled ? '有効' : '一時停止中'}</Line>
        <Line label="スケジュール">
          <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, ...TABULAR_NUMS, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg }}>{scheduleLabel(job.schedule, job.runAt)}</Text>
            {job.schedule ? <Code onCard>{job.schedule}</Code> : null}
          </View>
        </Line>
        <Line label="次回">{job.enabled && job.nextRunAt ? nextWhen(job.nextRunAt) : '—'}</Line>
        <Line label="前回">{job.lastRunAt && last !== 'none' ? `${runWhen(job.lastRunAt)} · ${STATUS_WORD[last]}` : 'まだ実行していません'}</Line>
        <Line label="結果の送信先">{deliverLabel(job.deliver, bot, nameOf)}</Line>
        {job.failureDeliver ? <Line label="失敗時の送信先">{deliverLabel(job.failureDeliver, bot, nameOf)}</Line> : null}
        {job.timezone ? <Line label="タイムゾーン">{job.timezone}</Line> : null}
        {job.repeat?.times ? <Line label="回数の上限">{repeatLabel(job.repeat)}</Line> : null}
      </View>
      {job.issue ? (
        <View accessible style={{ marginTop: 6, paddingHorizontal: 4, flexDirection: 'row', gap: 6 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <Icon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />
          </View>
          <Text numberOfLines={3} style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{job.issue}</Text>
        </View>
      ) : null}
      <Text style={{ marginTop: 8, paddingHorizontal: 4, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>指示</Text>
      <TextBox>{job.prompt || '—'}</TextBox>
      {http && job.state !== 'completed' ? (
        <>
          <WideButton label="編集" icon="square-pen" onPress={onEdit} style={{ marginTop: 16 }} />
          <WideButton label={running ? '実行中…' : job.enabled ? '今すぐ実行' : '再開して今すぐ実行'} icon="play" busy={running} onPress={onRun}
            style={{ marginTop: 8 }} />
          {live ? <WideButton label="今回の実行を中止" icon="square" busy={stopping} onPress={onStop} style={{ marginTop: 8 }} /> : null}
        </>
      ) : null}
      <WideButton label="実行履歴" icon="history" onPress={onRuns} style={{ marginTop: http && job.state !== 'completed' ? 8 : 16 }} />
      <WideButton label="このルーティンを削除" icon="trash-2" danger onPress={onRemove} style={{ marginTop: 8 }} />
      {http ? null : (
        <Text style={{ marginTop: 10, textAlign: 'center', ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>
          この接続では編集と今すぐ実行はできません。
        </Text>
      )}
    </ScrollView>
  );
}
