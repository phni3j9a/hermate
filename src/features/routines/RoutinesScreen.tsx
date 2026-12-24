// D-Routines / Today: the Today tab and HubToday default to the moon-ring Today screen (TodayScreen + MoonRing);
// the stacked Routines route lists every routine (or one Bot's), grouped into enabled and paused, with the detail
// sheet. Edit / run now / stop are HTTP only, so a dev-attach connection does not offer them; TEST_PROFILE_ONLY shows
// a read-only test-mode notice. A duplicate navigates to RoutineNew with the job id in a local params variable.
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, BottomSheet, Card, ConfirmDialog, EmptyState, HeaderBack, HeaderCircleButton, PressableRow, PrimaryButton,
  ScreenHeader, SectionLabel, Separator, TextButton, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import {
  deliverLabel, lastResult, nextWhen, repeatLabel, routineKey, runWhen, scheduleLabel, STATUS_WORD,
} from '../../hermes/routines/routine-format';
import { routineScope, type Routine, type RunNotice } from '../../hermes/routines/routines-api';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { Icon } from './icons';
import {
  AlertLine, Code, Line, Loading, nextText, NoticeLine, ResultMark, SheetSection, TextBox, useBotName, WideButton,
} from './parts';
import { TodayScreen } from './TodayScreen';
import { useRoutines } from './use-routines';

type RoutinesProps = RootScreenProps<'Routines'> | MainTabScreenProps<'TodayTab'> | HubStackScreenProps<'HubToday'>;

export function RoutinesScreen({ navigation, route }: RoutinesProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(66);
  const rootNav = navigation as RootScreenProps<'Routines'>['navigation'];
  const today = route.name === 'TodayTab' || route.name === 'HubToday';
  const scope = routineScope(route.params?.profile);
  const nameOf = useBotName();
  const profiles = useProfiles();
  const client = useHermesClient();
  const snap = useAuthState();
  const bot = nameOf(scope);
  const title = today ? '今日' : scope ? `${bot}のルーティン` : 'ルーティン';
  const {
    jobs, error, refreshing, refresh, reload, toggle, remove, runNow, stopRun, isRunning, isStopping, notice, clearNotice, connected,
  } = useRoutines(scope);
  const http = !snap.devAttach;
  const testMode = TEST_PROFILE_ONLY && !snap.demo;
  // The sheet keeps the last job while it fades out (and after the job is gone).
  const [sel, setSel] = useState<Routine | null>(null);
  const [shown, setShown] = useState(false);
  const [confirmRun, setConfirmRun] = useState<Routine | null>(null);
  const [confirmStop, setConfirmStop] = useState<Routine | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Routine | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const job = sel && (jobs?.find((j) => routineKey(j) === routineKey(sel)) ?? sel);
  const note = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const alert = failed ?? error;
  const emptyStyle = { paddingHorizontal: 24, paddingBottom: 40 };

  const create = () => {
    if (testMode) return;
    rootNav.navigate('RoutineNew', { profile: scope });
  };
  const openDetail = (target: Routine) => {
    setSel(target);
    setShown(true);
  };
  const openRuns = (target: Routine, focusAt?: number, previous = false) => {
    setShown(false);
    const params = { jobId: target.id, profile: target.profile ?? scope, focusAt, previous };
    rootNav.navigate('RoutineRuns', params);
  };
  const duplicate = (target: Routine) => {
    if (testMode) return;
    setShown(false);
    const params = { profile: target.profile ?? scope, duplicateId: target.id };
    rootNav.navigate('RoutineNew', params);
  };
  const edit = (target: Routine) => {
    setShown(false);
    rootNav.navigate('RoutineNew', { profile: target.profile ?? scope, jobId: target.id });
  };
  const openAll = () => rootNav.navigate('Routines');
  const reconnect = () => { void client.reconnect().catch(() => {}); };
  const doRefresh = () => { setFailed(null); clearNotice(); void refresh(); };
  const doRetry = () => { setFailed(null); clearNotice(); void reload(); };
  const toLabel = (target: Routine) => deliverLabel(target.deliver, nameOf(target.bot ?? target.profile ?? scope), nameOf);

  const overlays = (
    <>
      <BottomSheet visible={shown && !!job} onClose={() => setShown(false)} title={job?.title ?? ''}>
        {job ? (
          <RoutineDetail
            key={routineKey(job)}
            job={job}
            bot={nameOf(job.bot ?? job.profile ?? scope)}
            http={http && connected}
            testMode={testMode}
            connected={connected}
            running={isRunning(job)}
            stopping={isStopping(job)}
            notice={notice?.jobKey === routineKey(job) ? notice : null}
            onToggle={(on) => { void toggle(job, on); }}
            onEdit={() => edit(job)}
            onRun={() => setConfirmRun(job)}
            onStop={() => setConfirmStop(job)}
            onDuplicate={() => duplicate(job)}
            onRuns={(focusAt) => openRuns(job, focusAt, true)}
            onRemove={() => setConfirmDelete(job)}
          />
        ) : null}
      </BottomSheet>

      <ConfirmDialog
        visible={!!confirmRun}
        title={confirmRun?.enabled ? '今すぐ実行しますか？' : '再開して今すぐ実行しますか？'}
        body={confirmRun ? runNowBody(confirmRun, toLabel(confirmRun)) : ''}
        confirmLabel={confirmRun?.enabled ? '実行' : '再開して実行'}
        confirmIcon="play"
        onCancel={() => setConfirmRun(null)}
        onConfirm={() => {
          const target = confirmRun;
          setConfirmRun(null);
          if (target) void runNow(target);
        }}
      />

      <ConfirmDialog
        visible={!!confirmStop}
        title="今回の実行を中止しますか？"
        body={confirmStop ? `「${confirmStop.title}」の今回の実行に中止を求めます。\n次回は予定どおり実行されます。` : ''}
        confirmLabel="中止する"
        confirmIcon="square"
        onCancel={() => setConfirmStop(null)}
        onConfirm={() => {
          const target = confirmStop;
          setConfirmStop(null);
          if (target) void stopRun(target);
        }}
      />

      <ConfirmDialog
        visible={!!confirmDelete}
        title="ルーティンを削除しますか？"
        body={`「${confirmDelete?.title ?? ''}」を削除します。\nこの操作は取り消せません。`}
        confirmLabel="削除"
        confirmIcon="trash-2"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          const target = confirmDelete;
          setConfirmDelete(null);
          setShown(false);
          if (target) void remove(target).then(() => setFailed(null), () => setFailed('削除できませんでした。接続を確かめてください'));
        }}
      />
    </>
  );

  const bannerNodes: React.ReactNode[] = [];
  if (jobs && !connected) {
    bannerNodes.push(<View key="offline">
      <AlertLine>サーバーにつながっていません。前回の内容を表示しています。</AlertLine>
      {snap.state === 'offline' ? <TextButton label="再接続" onPress={reconnect} /> : null}
    </View>);
  }
  if (testMode) bannerNodes.push(<Text key="test" style={note}>テストモードでは書き込みできません</Text>);
  if (notice) bannerNodes.push(<NoticeLine key="notice" notice={notice} />);
  if (jobs && alert) bannerNodes.push(<AlertLine key="alert">{alert}</AlertLine>);
  const banners = bannerNodes.length ? <View style={{ gap: 8, backgroundColor: theme.surface, borderRadius: 18, padding: 12 }}>{bannerNodes}</View> : null;

  if (today) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <TodayScreen
          jobs={jobs}
          error={error}
          banners={banners}
          connected={connected}
          connectionState={snap.state}
          testMode={testMode}
          http={http}
          refreshing={refreshing}
          sheetOpen={shown}
          toggle={toggle}
          isRunning={isRunning}
          onRefresh={doRefresh}
          onRetry={doRetry}
          onReconnect={reconnect}
          onCreate={create}
          onOpenAll={openAll}
          onOpenDetail={openDetail}
          onOpenRuns={openRuns}
          onRun={(target) => setConfirmRun(target)}
          onBackToHub={route.name === 'HubToday' ? () => navigation.dispatch(BACK_TO_HUB) : undefined}
        />
        {overlays}
      </View>
    );
  }

  const rowOf = (profile: string) => profiles.find((p) => p.name === profile) ?? { name: profile, path: '' };
  const routineRow = (j: Routine) => {
    const running = isRunning(j) || j.live;
    const second = running ? '実行中' : !j.enabled ? '停止中' : nextText(j);
    const sub = [scheduleLabel(j.schedule, j.runAt), second].filter(Boolean).join('・');
    const profile = j.bot ?? j.profile ?? '';
    return (
      <View key={routineKey(j)} style={{ flexDirection: 'row', alignItems: 'center', paddingRight: 4 }}>
        <PressableRow accessibilityLabel={`${j.title}の詳細`} onPress={() => openDetail(j)}
          style={{ flex: 1, minHeight: 64, paddingVertical: 10, paddingLeft: 16, paddingRight: 6, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16 }}>
          <BotAvatar row={rowOf(profile)} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: j.enabled || j.state === 'completed' ? theme.fg : theme.fg2 }}>
              {j.title}
            </Text>
            <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{sub}</Text>
          </View>
        </PressableRow>
        <View style={{ paddingRight: 8 }}>
          <AppSwitch label={`${j.title}、有効`} value={j.enabled} onValueChange={(on) => { void toggle(j, on); }} disabled={testMode || !connected} />
        </View>
      </View>
    );
  };

  const group = (list: Routine[]) => list.flatMap((j, i) => [
    i ? <Separator key={`sep-${routineKey(j)}`} left={68} /> : null,
    routineRow(j),
  ]);

  const enabledJobs = jobs?.filter((j) => j.enabled) ?? [];
  const pausedJobs = jobs?.filter((j) => !j.enabled) ?? [];
  const subtitle = scope ? `${bot}が決まった時刻に実行します` : '決まった時刻に自動で実行します';

  let body: React.ReactNode;
  if (!jobs) {
    if (!connected) {
      body = (
        <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、ルーティンを表示します。'} style={emptyStyle}>
          {snap.state === 'offline' ? (
            <PrimaryButton label="再接続" icon="refresh-cw" onPress={reconnect} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
          ) : null}
        </EmptyState>
      );
    } else if (error) {
      body = (
        <EmptyState icon="cloud-off" title="読み込めませんでした" style={emptyStyle}>
          <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={doRetry} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else {
      body = <Loading />;
    }
  } else if (!jobs.length) {
    body = (
      <EmptyState
        style={emptyStyle}
        mark={
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="calendar-clock" size={30} strokeWidth={1.8} color={theme.fg2} />
          </View>
        }
        title="ルーティンはまだありません"
        body={`決まった時刻に、${bot}が自動で動きます。\n結果はチャットに届きます。`}
      >
        <PrimaryButton label="ルーティンを作成" icon="plus" disabled={testMode || !connected} onPress={create}
          style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    );
  } else {
    body = (
      <>
        <Text style={{ paddingHorizontal: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{subtitle}</Text>
        {enabledJobs.length ? <Card><View>{group(enabledJobs)}</View></Card> : null}
        {pausedJobs.length ? (
          <>
            <SectionLabel inset={4} style={{ marginTop: 2 }}>停止中</SectionLabel>
            <Card><View>{group(pausedJobs)}</View></Card>
          </>
        ) : null}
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
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, gap: 10, paddingTop: top, paddingBottom: 16 + insets.bottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={doRefresh} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }
      >
        {banners}
        {body}
      </ScrollView>

      <ScreenHeader
        left={<HeaderBack onPress={() => navigation.goBack()} />}
        center={
          <View pointerEvents="none" accessible accessibilityRole="header" accessibilityLabel={title}
            style={{ flex: 1, height: 44, marginHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            {scope ? <BotAvatar row={rowOf(scope)} size={34} box={26} /> : null}
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 17, ...fontStyle('600'), lineHeight: 24, color: theme.fg }}>{title}</Text>
          </View>
        }
        right={testMode ? undefined : <HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="ルーティンを作成" onPress={create} />}
      />

      {overlays}
    </View>
  );
}

function runNowBody(job: Routine, to: string): string {
  const lines = [
    job.enabled
      ? `「${job.title}」を今すぐ 1 回実行します。\n次回の予定は変わりません。`
      : `「${job.title}」の一時停止を解除して、今すぐ実行します。\nこのあとも予定どおり実行されます。`,
    `結果は${to}に届きます。`,
  ];
  return lines.join('\n');
}

function RoutineDetail({ job, bot, http, testMode, connected, running, stopping, notice, onToggle, onEdit, onRun, onStop, onDuplicate, onRuns, onRemove }: {
  job: Routine; bot: string; http: boolean; testMode: boolean; connected: boolean; running: boolean; stopping: boolean;
  notice: RunNotice | null;
  onToggle: (on: boolean) => void; onEdit: () => void; onRun: () => void; onStop: () => void;
  onDuplicate: () => void; onRuns: (focusAt?: number) => void; onRemove: () => void;
}) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const nameOf = useBotName();
  const [adv, setAdv] = useState(false);
  const live = running || job.live;
  const last = lastResult(job.lastStatus, job.lastRunAt);
  const canHttp = http && !testMode && job.state !== 'completed';
  const lastText = job.lastRunAt && last !== 'none' ? `${runWhen(job.lastRunAt)}・${STATUS_WORD[last]}` : 'まだ実行していません';
  const bigWhen = scheduleLabel(job.schedule, job.runAt);
  const catchUp = job.catchUp === true ? '1 回だけ実行' : job.catchUp === false ? '実行しない' : '既定';
  const grace = job.graceMinutes != null ? `・${job.graceMinutes} 分まで` : '';
  const statusTitle = job.state === 'completed' ? '完了' : live ? '実行中' : job.enabled ? '有効' : '一時停止中';
  const statusSub = job.state === 'completed' ? '予定していた実行はすべて終わりました' : job.enabled
    ? job.nextRunAt ? `次回 ${nextWhen(job.nextRunAt)}` : '次の実行は未定です'
    : 'オンにすると、次の時刻から動きます';

  return (
    <ScrollView style={{ maxHeight: height * 0.72 }} showsVerticalScrollIndicator={false}>
      {notice ? <View style={{ marginTop: 4 }}><NoticeLine notice={notice} /></View> : null}
      {testMode ? <AlertLine>テストモードでは書き込みできません</AlertLine> : null}
      <Text style={{ marginTop: 8, paddingHorizontal: 4, ...fontStyle('800'), fontSize: 27, lineHeight: 36, letterSpacing: -0.2, color: theme.fg }}>
        {bigWhen}
      </Text>
      {job.schedule && job.schedule !== bigWhen ? (
        <View style={{ marginTop: 6, paddingHorizontal: 4, flexDirection: 'row', flexWrap: 'wrap' }}>
          <Code onCard>{job.schedule}</Code>
        </View>
      ) : null}

      <View style={{ marginTop: 8, paddingHorizontal: 4 }}>
        <View style={{ minHeight: 56, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{statusTitle}</Text>
            <Text numberOfLines={2} style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{statusSub}</Text>
          </View>
          <AppSwitch label={`${job.title}、有効`} value={job.enabled} onValueChange={onToggle} disabled={testMode || !connected} />
        </View>
      </View>

      {job.issue ? (
        <View accessible style={{ marginTop: 4, paddingHorizontal: 4, flexDirection: 'row', gap: 6 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <Icon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />
          </View>
          <Text numberOfLines={3} style={{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{job.issue}</Text>
        </View>
      ) : null}

      <SheetSection>指示</SheetSection>
      <TextBox>{job.prompt?.trim() || '—'}</TextBox>

      <SheetSection>結果の送信先</SheetSection>
      <Line label="成功したとき">{deliverLabel(job.deliver, bot, nameOf)}</Line>
      <Line label="失敗したとき">{job.failureDeliver ? deliverLabel(job.failureDeliver, bot, nameOf) : '成功時と同じ'}</Line>

      <SheetSection>履歴</SheetSection>
      <View style={{ marginTop: 2 }}>
        <PressableRow accessibilityLabel={`前回の実行、${lastText}`} onPress={() => onRuns(job.lastRunAt ?? undefined)}
          style={{ minHeight: 52, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: theme.line }}>
          <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>前回</Text>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}>
            {job.lastRunAt && last !== 'none' ? <ResultMark kind={last} size={15} /> : null}
            <Text numberOfLines={1} style={{ flexShrink: 1, ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{lastText}</Text>
          </View>
          <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        </PressableRow>
        <PressableRow accessibilityLabel="実行履歴" onPress={() => onRuns()}
          style={{ minHeight: 52, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: theme.line }}>
          <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>実行履歴</Text>
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>すべて見る</Text>
          <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        </PressableRow>
      </View>

      <PressableRow accessibilityRole="button" accessibilityLabel="詳細設定" accessibilityState={{ expanded: adv }}
        onPress={() => setAdv((v) => !v)}
        style={{ marginTop: 16, minHeight: 48, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: theme.line }}>
        <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>詳細設定</Text>
        <Icon name={adv ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.4} color={theme.fg2} />
      </PressableRow>
      {adv ? (
        <View style={{ paddingBottom: 4 }}>
          <Line label="前回の結果">{job.continuity ? '参照する' : '参照しない'}</Line>
          <Line label="タイムゾーン">{job.timezone ?? 'サーバーと同じ'}</Line>
          <Line label="取りこぼした実行">{`${catchUp}${grace}`}</Line>
          <Line label="モデル">{job.model ?? 'プロファイルの設定のまま'}</Line>
          <Line label="プロバイダー">{job.provider ?? 'プロファイルの設定のまま'}</Line>
          <Line label="回数の上限">{repeatLabel(job.repeat)}</Line>
        </View>
      ) : null}

      {canHttp ? (
        <>
          <WideButton label="編集" icon="square-pen" onPress={onEdit} style={{ marginTop: 16 }} />
          <WideButton label={live ? '実行中…' : job.enabled ? '今すぐ実行' : '再開して今すぐ実行'} icon="play" busy={live}
            onPress={onRun} style={{ marginTop: 8 }} />
          {live ? <WideButton label="今回の実行を中止" icon="square" busy={stopping} onPress={onStop} style={{ marginTop: 8 }} /> : null}
        </>
      ) : null}
      {http && !testMode ? <WideButton label="複製" icon="copy" onPress={onDuplicate} style={{ marginTop: canHttp ? 8 : 16 }} /> : null}
      <WideButton label="実行履歴" icon="history" onPress={() => onRuns()} style={{ marginTop: canHttp || !testMode ? 8 : 16 }} />
      {connected && !testMode ? <WideButton label="このルーティンを削除" icon="trash-2" danger onPress={onRemove} style={{ marginTop: 8 }} /> : null}
      {!http && !testMode ? (
        <Text style={{ marginTop: 10, textAlign: 'center', ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>
          この接続では編集と今すぐ実行はできません。
        </Text>
      ) : null}
    </ScrollView>
  );
}
