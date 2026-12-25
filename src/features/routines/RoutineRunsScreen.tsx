// D-RoutineRuns: one routine's runs as flat rows grouped 今日 / 今週 / それ以前, newest first. Run actions live on the
// routine detail page; tapping a row opens its own RoutineRun page. A focusAt from Today / routine detail opens the
// matching run once when the minute is unique; a focus far from the loaded runs just shows the history. Runs need
// HTTP: dev-attach says so without inventing history.
import React, { useEffect, useRef, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { EmptyState, MockPage, PrimaryButton } from '../../components';
import {
  durationLabel, findRunForFocus, groupRunsToday, runWhen, STATUS_WORD,
} from '../../hermes/routines/routine-format';
import { routineScope } from '../../hermes/routines/routines-api';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import {
  AlertLine, Loading, PageNote, PageSection, PaperRow, RunDot, useProfileRow,
} from './parts';
import { useRoutineRuns } from './use-routine-runs';
import { useRoutines } from './use-routines';

export function RoutineRunsScreen({ navigation, route }: RootScreenProps<'RoutineRuns'>) {
  const { theme } = useTheme();
  const rowOf = useProfileRow();
  const params = route.params;
  const { jobId } = params;
  const focusAt = typeof params.focusAt === 'number' && Number.isFinite(params.focusAt) ? params.focusAt : undefined;
  // the owner's list: an id copied into two profiles would otherwise resolve to the default profile's copy
  const scope = routineScope(params.profile);
  const { jobs, connected, reload } = useRoutines(scope);
  const job = jobs?.find((j) => j.id === jobId && (!scope || j.profile === scope));
  const profile = job?.profile ?? scope;
  const { rows, failure, load } = useRoutineRuns(jobId, profile, connected, job?.lastStatus);
  const [refreshing, setRefreshing] = useState(false);
  const focusSeen = useRef<number | null>(null);

  useEffect(() => {
    if (!rows || (!profile && !jobs) || focusAt === undefined || focusSeen.current === focusAt || !navigation.isFocused()) return;
    focusSeen.current = focusAt;
    const match = findRunForFocus(rows, focusAt, params.previous);
    if (match) navigation.navigate('RoutineRun', { jobId, runId: match.id, profile });
  }, [focusAt, navigation, params.previous, rows, jobs, jobId, profile]);

  const note = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  let body: React.ReactNode;
  if (!rows && !connected) {
    body = <EmptyState icon="cloud-off" title="接続を待っています" body="接続が戻ると実行履歴を表示します。" style={{ paddingHorizontal: 4, paddingBottom: 24 }} />;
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
  } else {
    body = (
      <>
        {failure ? <View style={{ marginBottom: 10 }}><AlertLine>実行履歴を更新できませんでした</AlertLine></View> : null}
        {rows.length ? null : <Text style={[note, { marginTop: 12 }]}>まだ実行していません。</Text>}
        {groupRunsToday(rows).map((g) => (
          <React.Fragment key={g.name}>
            <PageSection>{g.name}</PageSection>
            <View style={{ marginTop: 2 }}>
              {g.runs.map((r, i) => {
                const when = runWhen(r.startedAt);
                const result = `${STATUS_WORD[r.status]}${r.reason ? `・${r.reason}` : ''}`;
                const sub = [result, r.endedAt !== null ? durationLabel(r) : null].filter(Boolean).join('・');
                return (
                  <PaperRow key={r.id} first={i === 0} leading={<RunDot kind={r.status} />} title={when} subtitle={sub}
                    accessibilityLabel={`${when}、${result}`}
                    onPress={() => navigation.navigate('RoutineRun', { jobId, runId: r.id, profile })} />
                );
              })}
            </View>
          </React.Fragment>
        ))}
        <PageNote>実行ごとの出力はサーバーに残ります。</PageNote>
      </>
    );
  }

  const refreshControl = (
    <RefreshControl refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        // the job too: a script-only run shows only in its live execution
        void Promise.all([load(), reload()]).finally(() => setRefreshing(false));
      }}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  return (
    <MockPage
      title="実行履歴"
      subtitle={job?.title}
      who={rowOf(job?.bot ?? job?.profile ?? scope)}
      onBack={() => navigation.goBack()}
      refreshControl={refreshControl}
    >
      {body}
    </MockPage>
  );
}
