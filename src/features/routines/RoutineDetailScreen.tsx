// D-RoutineDetail: one routine as its own page — title, owner face and a ... menu for edit / duplicate / delete
// (delete confirms; duplicate opens RoutineNew with duplicateId so it is saved paused). The big schedule comes
// first, then the enable switch with the next run, the instruction, the delivery destinations, the last run and
// history links, the collapsible detailed settings and a fixed Edit / Run now (or Stop) bar. Run and stop confirm;
// HTTP-only actions stay disabled on dev-attach and hidden in test mode.
import React, { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import {
  BottomSheet, ConfirmDialog, EmptyState, MockPage, PrimaryButton, SwitchRow, Tap, TextButton,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  deliverLabel, lastResult, repeatLabel, routineKey, runWhen, scheduleLabel, STATUS_WORD,
} from '../../hermes/routines/routine-format';
import { routineScope } from '../../hermes/routines/routines-api';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { Icon } from './icons';
import {
  AlertLine, DetailFold, Line, Loading, NoticeLine, PageNote, PageSection, PaperRow, nextText, runNowBody, useBotName, useProfileRow, useRoutineConfirmation,
} from './parts';
import { useRoutineRuns } from './use-routine-runs';
import { useRoutines } from './use-routines';

export function RoutineDetailScreen({ navigation, route }: RootScreenProps<'RoutineDetail'>) {
  const { theme } = useTheme();
  const { jobId } = route.params;
  const scope = routineScope(route.params.profile);
  const nameOf = useBotName();
  const rowOf = useProfileRow();
  const client = useHermesClient();
  const snap = useAuthState();
  const {
    jobs, error, refreshing, refresh, reload, toggle, remove, runNow, stopRun, isRunning, isStopping, notice, clearNotice, connected,
  } = useRoutines(scope);
  const testMode = TEST_PROFILE_ONLY && !snap.demo;
  const http = !snap.devAttach;
  const job = jobs?.find((j) => j.id === jobId && j.profile === (scope ?? null));
  const { rows, load: loadRuns } = useRoutineRuns(jobId, scope, connected && http && !!job, job?.lastStatus);
  const openRuns = (focusAt?: number) => {
    navigation.navigate('RoutineRuns', { jobId, profile: scope, focusAt, previous: focusAt !== undefined });
  };
  const bot = nameOf(job?.bot ?? job?.profile ?? scope);
  const owner = job?.bot ?? job?.profile ?? scope;
  const [menuOpen, setMenuOpen] = useState(false);
  const { ask, take, request } = useRoutineConfirmation();
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const reconnect = () => { void client.reconnect().catch(() => {}); };
  const doRefresh = () => { clearNotice(); setFailed(null); void refresh(); void loadRuns(); };
  const doRetry = () => { clearNotice(); setFailed(null); void reload(); };
  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={doRefresh}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  const jobNotice = notice?.jobKey === routineKey({ id: jobId, profile: scope ?? null }) ? notice : null;
  const missing = () => {
    let body: React.ReactNode;
    if (!jobs) {
      if (!connected) {
        body = (
          <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、ルーティンの詳細を表示します。" style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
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
    } else {
      body = (
        <EmptyState icon="circle-alert" title="ルーティンが見つかりません" body="削除されたか、完了しています。" style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
          <TextButton label="戻る" onPress={() => navigation.goBack()} style={{ marginTop: 8 }} />
        </EmptyState>
      );
    }
    return (
      <MockPage
        title="ルーティン"
        who={rowOf(owner)}
        onBack={() => navigation.goBack()}
        refreshControl={refreshControl}
      >
        {jobNotice ? <NoticeLine notice={jobNotice} /> : null}
        {body}
        {jobs ? <PaperRow title="実行履歴" onPress={() => openRuns()} /> : null}
      </MockPage>
    );
  };

  if (!job) return missing();

  const live = isRunning(job) || job.live || !!rows?.some((r) => r.status === 'running');
  const last = lastResult(job.lastStatus, job.lastRunAt);
  const hasLast = !!job.lastRunAt && last !== 'none';
  const writable = !testMode && connected && !deleting;
  const canDelete = writable;
  const canDuplicate = http && writable && !!scope;
  const canEdit = canDuplicate && job.state !== 'completed';
  const canRun = canEdit && !live;
  const canStop = canDuplicate && live;
  const lastWord = last === 'none' ? '' : STATUS_WORD[last];
  const lastText = hasLast ? `${runWhen(job.lastRunAt as number)}・${lastWord}` : 'まだ実行していません';
  const bigWhen = scheduleLabel(job.schedule, job.runAt);
  const catchUp = job.catchUp === true ? '1 回だけ実行' : job.catchUp === false ? '実行しない' : '既定';
  const grace = job.catchUp !== false && job.graceMinutes != null ? `・${job.graceMinutes} 分まで` : '';
  const statusTitle = job.state === 'completed' ? '完了' : live ? '実行中' : job.enabled ? '有効' : '一時停止中';
  const statusSub = job.state === 'completed' ? '予定していた実行はすべて終わりました'
    : job.enabled ? (nextText(job) || '次の実行は未定です') : 'オンにすると、次の時刻から動きます';
  const alert = failed ?? error;
  const edit = () => {
    if (!canEdit) return;
    setMenuOpen(false);
    navigation.navigate('RoutineNew', { profile: job.profile ?? scope, jobId: job.id });
  };
  const duplicate = () => {
    if (!canDuplicate) return;
    setMenuOpen(false);
    navigation.navigate('RoutineNew', { profile: job.profile ?? scope, duplicateId: job.id });
  };
  const confirmRun = () => {
    const target = take('run');
    if (target && canRun) void runNow(target).then(loadRuns);
  };
  const confirmStop = () => {
    const target = take('stop');
    if (target && canStop) void stopRun(target).then(loadRuns);
  };
  const confirmDelete = () => {
    const target = take('delete');
    if (!canDelete || !target) return;
    setDeleting(true);
    setFailed(null);
    void remove(target).then(() => {
      if (navigation.isFocused()) navigation.goBack();
    }, () => {
      setDeleting(false);
      setFailed('削除できませんでした。接続を確かめてください');
    });
  };
  const confirmed = request?.target ?? job;
  const cancel = () => { take(); };

  const menuButton = (
    <Tap accessibilityLabel="このルーティンの操作" accessibilityState={{ expanded: menuOpen }} onPress={() => setMenuOpen(true)}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="ellipsis" size={24} strokeWidth={2.2} color={theme.fg} />
    </Tap>
  );

  const showBar = !testMode;
  const act = !showBar ? null : live ? {
    label: '今回の実行を中止',
    onPress: () => { if (canStop) ask('stop', job); },
    disabled: !canStop,
    busy: isStopping(job),
    icon: <Icon name="square" size={22} strokeWidth={2.5} color={theme.invfg} />,
  } : {
    label: job.enabled ? '今すぐ実行' : '再開して今すぐ実行',
    onPress: () => { if (canRun) ask('run', job); },
    disabled: !canRun,
    busy: isRunning(job),
    icon: <Icon name="play" size={22} strokeWidth={2.5} color={theme.invfg} />,
  };
  const alt = !showBar || live ? undefined : { label: '編集', onPress: edit, disabled: !canEdit };

  return (
    <View style={{ flex: 1 }}>
      <MockPage
        title={job.title}
        who={rowOf(owner)}
        onBack={() => navigation.goBack()}
        right={menuButton}
        act={act}
        alt={alt}
        refreshControl={refreshControl}
      >
        {jobs && !connected ? (
          <View style={{ gap: 6, marginBottom: 10 }}>
            <AlertLine>サーバーにつながっていません。前回の内容を表示しています。</AlertLine>
            {snap.state === 'offline' ? <TextButton label="再接続" onPress={reconnect} style={{ alignSelf: 'flex-start', paddingHorizontal: 0, height: 36 }} /> : null}
          </View>
        ) : null}
        {testMode ? <View style={{ marginBottom: 10 }}><AlertLine>テストモードでは書き込みできません</AlertLine></View> : null}
        {jobNotice ? <View style={{ marginBottom: 10 }}><NoticeLine notice={jobNotice} /></View> : null}
        {alert ? <View style={{ marginBottom: 10 }}><AlertLine>{alert}</AlertLine></View> : null}

        <Text style={{ ...fontStyle('800'), fontSize: 27, lineHeight: 36, letterSpacing: -0.2, color: theme.fg }}>{bigWhen}</Text>
        <View style={{ marginTop: 8 }}>
          <SwitchRow
            value={job.enabled}
            onValueChange={(on: boolean) => { setFailed(null); void toggle(job, on); }}
            label={statusTitle}
            description={statusSub}
            disabled={!writable || job.state === 'completed'}
          />
        </View>

        {job.issue ? <View style={{ marginTop: 4 }}><AlertLine>{job.issue}</AlertLine></View> : null}

        <PageSection>指示</PageSection>
        <Text selectable style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 27, color: theme.fg }}>
          {job.prompt?.trim() || '—'}
        </Text>

        <PageSection>結果の送信先</PageSection>
        <View style={{ marginTop: 2 }}>
          <Line label="成功したとき">{deliverLabel(job.deliver, bot, nameOf)}</Line>
          <Line label="失敗したとき">{job.failureDeliver ? deliverLabel(job.failureDeliver, bot, nameOf) : '成功時と同じ'}</Line>
        </View>

        <PageSection>履歴</PageSection>
        <View style={{ marginTop: 2 }}>
          {hasLast ? (
            <PaperRow first title="前回" right={lastText} onPress={() => openRuns(job.lastRunAt ?? undefined)}
              accessibilityLabel={`前回の実行、${lastText}`} />
          ) : (
            <PaperRow first title="まだ実行していません" />
          )}
          <PaperRow first={!hasLast} title="実行履歴" right="すべて見る" onPress={() => openRuns()} accessibilityLabel="実行履歴" />
        </View>

        <DetailFold title="詳細設定">
          <View style={{ marginTop: 2 }}>
            <Line label="前回の結果">{job.continuity ? '参照する' : '参照しない'}</Line>
            <Line label="タイムゾーン">{job.timezone ?? 'サーバーと同じ'}</Line>
            <Line label="取りこぼした実行">{`${catchUp}${grace}`}</Line>
            <Line label="モデル">{job.model ?? 'プロファイルの設定のまま'}</Line>
            <Line label="プロバイダー">{job.provider ?? 'プロファイルの設定のまま'}</Line>
            <Line label="回数の上限">{repeatLabel(job.repeat)}</Line>
          </View>
        </DetailFold>

        {!http && !testMode ? (
          <PageNote>この接続では編集と今すぐ実行はできません。</PageNote>
        ) : null}
      </MockPage>

      <BottomSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title={job.title}>
        <View style={{ marginTop: 8 }}>
          <PaperRow first title="編集" leading={<Icon name="square-pen" size={22} strokeWidth={2} color={theme.fg2} />}
            onPress={edit} disabled={!canEdit} chevron={false} />
          <PaperRow title="複製" leading={<Icon name="copy" size={22} strokeWidth={2} color={theme.fg2} />}
            onPress={duplicate} disabled={!canDuplicate} chevron={false} />
          <PaperRow title="削除" leading={<Icon name="trash-2" size={22} strokeWidth={2} color={theme.red} />}
            onPress={() => { setMenuOpen(false); if (canDelete) ask('delete', job); }} disabled={!canDelete} danger chevron={false} />
        </View>
      </BottomSheet>

      <ConfirmDialog
        visible={request?.kind === 'run'}
        title={confirmed.enabled ? '今すぐ実行しますか？' : '再開して今すぐ実行しますか？'}
        body={runNowBody(confirmed, nameOf)}
        confirmLabel={confirmed.enabled ? '実行' : '再開して実行'}
        confirmIcon="play"
        onCancel={cancel}
        onConfirm={confirmRun}
      />
      <ConfirmDialog
        visible={request?.kind === 'stop'}
        title="今回の実行を中止しますか？"
        body={`「${confirmed.title}」の今回の実行に中止を求めます。\n次回は予定どおり実行されます。`}
        confirmLabel="中止する"
        confirmIcon="square"
        onCancel={cancel}
        onConfirm={confirmStop}
      />
      <ConfirmDialog
        visible={request?.kind === 'delete'}
        title="ルーティンを削除しますか？"
        body={`「${confirmed.title}」を削除します。\nこの操作は取り消せません。`}
        confirmLabel="削除"
        confirmIcon="trash-2"
        onCancel={cancel}
        onConfirm={confirmDelete}
      />
    </View>
  );
}
