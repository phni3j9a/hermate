// D-RoutineRun: one run as its own page — date/time title, status word, duration, destination, model, error and
// output (the transcript is fetched lazily and never guessed), with a fixed link to the Bot chat. Dev-attach says
// the run history is unavailable instead of inventing a run; a missing id is an honest not-found page.
import React, { useEffect, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { EmptyState, MockPage, PrimaryButton, Spinner, TextButton } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import {
  deliverLabel, durationLabel, parseDeliver, runWhen, STATUS_WORD,
} from '../../hermes/routines/routine-format';
import { fetchRunOutput, routineScope } from '../../hermes/routines/routines-api';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { getPrefs } from '../../storage/prefs-store';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import {
  AlertLine, Line, Loading, PageNote, PageSection, useBotName, useProfileRow,
} from './parts';
import { useRoutineRuns } from './use-routine-runs';
import { useRoutines } from './use-routines';

export function RoutineRunScreen({ navigation, route }: RootScreenProps<'RoutineRun'>) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const nameOf = useBotName();
  const rowOf = useProfileRow();
  const { jobId, runId } = route.params;
  const scope = routineScope(route.params.profile);
  const { jobs, error: jobsError, connected, reload } = useRoutines(scope);
  const job = jobs?.find((j) => j.id === jobId && (!scope || j.profile === scope));
  const profile = job?.profile ?? scope;
  const bot = nameOf(job?.bot ?? profile);
  const { rows, failure, load } = useRoutineRuns(jobId, profile, connected, job?.lastStatus);
  const [refreshing, setRefreshing] = useState(false);
  const [outputRevision, refreshOutput] = useState(0);
  const [out, setOut] = useState<{ id: string; text: string | null; loading: boolean } | null>(null);
  const sel = rows?.find((r) => r.id === runId) ?? null;
  const sessionId = sel?.sessionId ?? null;
  const selId = sel?.id ?? null;

  useEffect(() => {
    if (!connected) return;
    if (!selId || !sessionId) {
      setOut(null);
      return;
    }
    let active = true;
    setOut({ id: selId, text: null, loading: true });
    fetchRunOutput(client, sessionId, profile).then(
      (text) => { if (active) setOut({ id: selId, text, loading: false }); },
      () => { if (active) setOut({ id: selId, text: null, loading: false }); },
    );
    return () => { active = false; };
  }, [client, profile, selId, sessionId, sel?.status, outputRevision, connected]);

  const note = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const destination = sel?.status === 'error' ? job?.failureDeliver ?? job?.deliver : job?.deliver;
  const chatProfile = parseDeliver(destination).chats[0] || job?.profile || job?.bot || scope;
  const title = sel ? `${runWhen(sel.startedAt)} の実行` : '実行';
  const jobsPending = jobs === null && connected && !jobsError;

  let body: React.ReactNode;
  if (!rows && !connected) {
    body = <EmptyState icon="cloud-off" title="接続を待っています" body="接続が戻ると実行の詳細を表示します。" style={{ paddingHorizontal: 4, paddingBottom: 24 }} />;
  } else if (!rows && failure === 'unavailable') {
    body = <Text style={[note, { marginTop: 16 }]}>{'この接続では実行履歴を読み込めません。\nサインインして接続すると表示できます。'}</Text>;
  } else if (!rows && failure) {
    body = (
      <EmptyState icon="cloud-off" title="読み込めませんでした" style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
        <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => void load()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    );
  } else if (!rows) {
    body = <Loading />;
  } else if (!sel) {
    body = (
      <EmptyState icon="circle-alert" title="この実行は見つかりませんでした" body="一覧に戻って、もう一度お試しください。" style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
        <TextButton label="戻る" onPress={() => navigation.goBack()} style={{ marginTop: 8 }} />
      </EmptyState>
    );
  } else {
    const loadingOut = connected && !!sel.sessionId && (out?.id !== sel.id || out.loading);
    const fetched = out?.id === sel.id ? out.text : null;
    const outputText = (fetched ?? sel.preview ?? '').trim();
    const destinationText = job
      ? deliverLabel(destination, bot, nameOf)
      : jobsPending ? '確認しています' : '取得できません';
    const modelText = job ? (job.model ?? 'プロファイルの設定') : jobsPending ? '確認しています' : '取得できません';
    body = (
      <>
        {failure ? <View style={{ marginBottom: 10 }}><AlertLine>実行の詳細を更新できませんでした</AlertLine></View> : null}
        <Text style={{
          ...fontStyle('800'), fontSize: 24, lineHeight: 38,
          color: sel.status === 'error' || sel.status === 'half' ? theme.red : theme.fg,
        }}>
          {STATUS_WORD[sel.status]}
        </Text>
        {sel.status === 'half' ? (
          <View style={{ marginTop: 10, gap: 6 }}>
            <AlertLine>{'実行は完了しましたが、送信できませんでした。\nサーバーの接続を確認してください。'}</AlertLine>
            {sel.reason ? <Text selectable style={note}>{`送信できなかった理由: ${sel.reason}`}</Text> : null}
          </View>
        ) : null}

        <View style={{ marginTop: 12 }}>
          <Line label="所要時間">{sel.status === 'running' ? '計測中' : durationLabel(sel)}</Line>
          <Line label={sel.status === 'error' ? '失敗時の送信先' : '結果の送信先'}>{destinationText}</Line>
          <Line label="モデル">{modelText}</Line>
          {sel.status === 'error' ? (
            <Line label="エラー">
              <Text selectable style={{ ...fontStyle('800'), fontSize: 15, lineHeight: 24, color: theme.red }}>
                {sel.reason || '原因はサーバーに記録されていません。'}
              </Text>
            </Line>
          ) : null}
        </View>

        <PageSection>出力</PageSection>
        {loadingOut ? (
          <View accessible accessibilityLabel="出力を読み込んでいます" style={{ minHeight: 44, alignItems: 'flex-start', justifyContent: 'center' }}>
            <Spinner size={18} />
          </View>
        ) : outputText ? (
          <Text selectable style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 29, color: theme.fg }}>{outputText}</Text>
        ) : (
          <PageNote style={{ marginTop: 0 }}>出力はありません。</PageNote>
        )}
        {sel.status === 'error' && job?.enabled ? <PageNote>次回は予定どおり実行されます。</PageNote> : null}
      </>
    );
  }

  const refreshControl = (
    <RefreshControl refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        refreshOutput((n) => n + 1);
        void Promise.all([load(), reload()]).finally(() => setRefreshing(false));
      }}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  const openChat = () => {
    if (!chatProfile) return;
    navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'home', { screen: 'BotChat', params: { profile: chatProfile } }));
  };

  return (
    <MockPage
      title={title}
      subtitle={job?.title}
      who={rowOf(job?.bot ?? job?.profile ?? scope)}
      onBack={() => navigation.goBack()}
      act={chatProfile ? { label: `${nameOf(chatProfile)}のチャットを開く`, onPress: openChat } : null}
      refreshControl={refreshControl}
    >
      {body}
    </MockPage>
  );
}
