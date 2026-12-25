// D-Routines / Today: the Today tab and HubToday default to the moon-ring Today screen (TodayScreen + MoonRing);
// the stacked Routines route lists every routine (or one Bot's) on one paper page, grouped into enabled and paused,
// with a fixed create action. Detail is its own page (RoutineDetail); run history and one run are pages too
// (RoutineRuns / RoutineRun). Edit / run now / stop are HTTP only, so a dev-attach connection does not offer them;
// TEST_PROFILE_ONLY shows a read-only test-mode notice. A duplicate navigates to RoutineNew with duplicateId.
import React from 'react';
import { RefreshControl, Text, View } from 'react-native';
import {
  AppSwitch, ConfirmDialog, EmptyState, MockPage, PressableRow, PrimaryButton, TextButton,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { routineKey, scheduleLabel } from '../../hermes/routines/routine-format';
import { routineScope, type Routine } from '../../hermes/routines/routines-api';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { Icon } from './icons';
import {
  AlertLine, Loading, NoticeLine, PageNote, PageSection, nextText, runNowBody, useBotName, useProfileRow, useRoutineConfirmation,
} from './parts';
import { TodayScreen } from './TodayScreen';
import { useRoutines } from './use-routines';

type RoutinesProps = RootScreenProps<'Routines'> | MainTabScreenProps<'TodayTab'> | HubStackScreenProps<'HubToday'>;

export function RoutinesScreen({ navigation, route }: RoutinesProps) {
  const { theme } = useTheme();
  const rootNav = navigation as RootScreenProps<'Routines'>['navigation'];
  const today = route.name === 'TodayTab' || route.name === 'HubToday';
  const scope = routineScope(route.params?.profile);
  const nameOf = useBotName();
  const rowOf = useProfileRow();
  const client = useHermesClient();
  const snap = useAuthState();
  const bot = scope ? nameOf(scope) : '';
  const {
    jobs, error, refreshing, refresh, reload, toggle, runNow, isRunning, notice, clearNotice, connected,
  } = useRoutines(scope);
  const http = !snap.devAttach;
  const testMode = TEST_PROFILE_ONLY && !snap.demo;
  const { ask, take, request } = useRoutineConfirmation();
  const confirmRun = request?.target;
  const note = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };

  const create = () => {
    if (testMode) return;
    rootNav.navigate('RoutineNew', { profile: scope });
  };
  const openDetail = (target: Routine) => {
    rootNav.navigate('RoutineDetail', { jobId: target.id, profile: target.profile ?? scope });
  };
  const openRuns = (target: Routine, focusAt?: number, previous = false) => {
    rootNav.navigate('RoutineRuns', { jobId: target.id, profile: target.profile ?? scope, focusAt, previous });
  };
  const openAll = () => rootNav.navigate('Routines');
  const reconnect = () => { void client.reconnect().catch(() => {}); };
  const doRefresh = () => { clearNotice(); void refresh(); };
  const doRetry = () => { clearNotice(); void reload(); };
  const bannerNodes: React.ReactNode[] = [];
  if (jobs && !connected) {
    bannerNodes.push(<View key="offline" style={{ gap: 6 }}>
      <AlertLine>サーバーにつながっていません。前回の内容を表示しています。</AlertLine>
      {snap.state === 'offline' ? <TextButton label="再接続" onPress={reconnect} style={{ alignSelf: 'flex-start', paddingHorizontal: 0, height: 36 }} /> : null}
    </View>);
  }
  if (testMode) bannerNodes.push(<Text key="test" style={note}>テストモードでは書き込みできません</Text>);
  if (notice) bannerNodes.push(
    <View key="notice" style={{ gap: 4 }}>
      <NoticeLine notice={notice} />
      {jobs?.some((j) => routineKey(j) === notice.jobKey) ? null : (
        <TextButton label="実行履歴" onPress={() => rootNav.navigate('RoutineRuns', {
          jobId: notice.jobId, profile: notice.profile,
        })} style={{ alignSelf: 'flex-start' }} />
      )}
    </View>,
  );
  if (jobs && error) bannerNodes.push(<AlertLine key="alert">{error}</AlertLine>);
  const banners = bannerNodes.length ? <View style={{ gap: 8, marginBottom: 6 }}>{bannerNodes}</View> : null;

  if (today) {
    return (
      <View style={{ flex: 1 }}>
        <TodayScreen
          jobs={jobs}
          error={error}
          banners={banners}
          connected={connected}
          connectionState={snap.state}
          testMode={testMode}
          http={http}
          refreshing={refreshing}
          toggle={toggle}
          isRunning={isRunning}
          onRefresh={doRefresh}
          onRetry={doRetry}
          onReconnect={reconnect}
          onCreate={create}
          onOpenAll={openAll}
          onOpenDetail={openDetail}
          onOpenRuns={openRuns}
          onRun={(target) => ask('run', target)}
          onBackToHub={route.name === 'HubToday' ? () => navigation.dispatch(BACK_TO_HUB) : undefined}
        />
        <ConfirmDialog
          visible={!!confirmRun}
          title={confirmRun?.enabled ? '今すぐ実行しますか？' : '再開して今すぐ実行しますか？'}
          body={confirmRun ? runNowBody(confirmRun, nameOf) : ''}
          confirmLabel={confirmRun?.enabled ? '実行' : '再開して実行'}
          confirmIcon="play"
          onCancel={() => take()}
          onConfirm={() => {
            const target = take('run');
            if (target && connected && http && !testMode && !isRunning(target)) void runNow(target);
          }}
        />
      </View>
    );
  }

  const title = 'ルーティン';
  const subtitle = scope ? `${bot}が決まった時刻に実行します` : '決まった時刻に自動で実行します';
  const actor = scope ? bot : 'エージェント';

  const routineRow = (j: Routine, first: boolean) => {
    const running = isRunning(j) || j.live;
    const second = running ? '実行中' : j.state === 'completed' ? '完了' : !j.enabled ? '停止中' : nextText(j);
    const sub = [scheduleLabel(j.schedule, j.runAt), second].filter(Boolean).join('・');
    const profile = j.bot ?? j.profile ?? '';
    return (
      <View key={routineKey(j)} style={{ flexDirection: 'row', alignItems: 'center', gap: 2, borderTopWidth: first ? 0 : 1, borderTopColor: theme.line }}>
        <PressableRow accessibilityLabel={`${j.title}の詳細`} onPress={() => openDetail(j)}
          style={{ flex: 1, minHeight: 58, paddingVertical: 9, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <BotAvatar row={rowOf(profile)} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: j.enabled || j.state === 'completed' ? theme.fg : theme.fg2 }}>
              {j.title}
            </Text>
            <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{sub}</Text>
          </View>
        </PressableRow>
        <AppSwitch label={`${j.title}、有効`} value={j.enabled} onValueChange={(on) => { void toggle(j, on); }} disabled={testMode || !connected || j.state === 'completed'} />
      </View>
    );
  };

  const enabledJobs = jobs?.filter((j) => j.enabled || j.state === 'completed') ?? [];
  const pausedJobs = jobs?.filter((j) => !j.enabled && j.state !== 'completed') ?? [];

  let body: React.ReactNode;
  if (!jobs) {
    if (!connected) {
      body = (
        <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、ルーティンを表示します。" style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
          {snap.state === 'offline' ? (
            <PrimaryButton label="再接続" icon="refresh-cw" onPress={reconnect} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
          ) : null}
        </EmptyState>
      );
    } else if (error) {
      body = (
        <EmptyState icon="cloud-off" title="読み込めませんでした" body="接続を確認して、もう一度お試しください。" style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
          <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={doRetry} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      );
    } else {
      body = <Loading />;
    }
  } else if (!jobs.length) {
    body = (
      <>
        <EmptyState
          style={{ paddingHorizontal: 4, paddingBottom: 20 }}
          mark={
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="calendar-clock" size={30} strokeWidth={1.8} color={theme.fg2} />
            </View>
          }
          title="ルーティンはまだありません"
          body={`決まった時刻に、${actor}が自動で動きます。\n結果はチャットに届きます。`}
        />
        <PageNote>{'ルーティンはサーバー側で動きます。アプリを閉じていても実行されます。'}</PageNote>
      </>
    );
  } else {
    body = (
      <>
        {enabledJobs.length ? (
          <View style={{ marginTop: banners ? 0 : -6 }}>{enabledJobs.map((j, i) => routineRow(j, i === 0))}</View>
        ) : null}
        {pausedJobs.length ? (
          <>
            <PageSection>{'停止中'}</PageSection>
            <View>{pausedJobs.map((j, i) => routineRow(j, i === 0))}</View>
          </>
        ) : null}
        <PageNote>{'ルーティンはサーバー側で動きます。アプリを閉じていても実行されます。'}</PageNote>
      </>
    );
  }

  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={doRefresh}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  return (
    <MockPage
      title={title}
      subtitle={subtitle}
      who={rowOf(scope)}
      onBack={() => navigation.goBack()}
      act={testMode ? null : {
        label: 'ルーティンを作成',
        onPress: create,
        icon: <Icon name="plus" size={22} strokeWidth={2.5} color={theme.invfg} />,
      }}
      refreshControl={refreshControl}
    >
      {banners}
      {body}
    </MockPage>
  );
}
