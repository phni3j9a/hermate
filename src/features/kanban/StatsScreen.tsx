// Board stats page (mock PAGES.bdstats): the board-scoped `GET /stats` with the
// workflow's stage order/labels, the two header figures (total + oldest Ready
// wait), stage bars, assignee bars with real faces and always-visible 未割当 row.
// Viewing only. The API instance is pinned to the route's board so another board
// can never be read or changed from this page.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { EmptyState, MockPage } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { createKanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanBoardStats } from '../../hermes/kanban/types';
import { DEFAULT_WORKFLOW, normalizeWorkflow } from '../../hermes/kanban/workflow';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  formatKanbanAge, statsAssigneeRows, statsStageRows, statsTotal, UNASSIGNED_STATS_LABEL,
  type KanbanStatsAssigneeRow,
} from './kanban-phase4-logic';
import { AssigneeFace, KanbanLoading, SectionHeading, useAgentName } from './parts';

const barWidth = (count: number, max: number): `${number}%` =>
  `${Math.min(100, Math.max(3, Math.round((count / Math.max(1, max)) * 100)))}%`;

function Bar({ count, max }: { count: number; max: number }) {
  const { theme } = useTheme();
  return (
    <View style={{ flex: 1, height: 20, borderRadius: 7, backgroundColor: theme.fill, overflow: 'hidden' }}>
      {count > 0 ? (
        <View style={{ width: barWidth(count, max), height: '100%', borderRadius: 7, backgroundColor: theme.fg }} />
      ) : null}
    </View>
  );
}

export function StatsScreen({ navigation, route }: RootScreenProps<'Stats'>) {
  const { theme } = useTheme();
  const board = (route.params.board ?? '').trim();
  const client = useHermesClient();
  const snap = useAuthState();
  const connected = snap.state === 'connected';
  const nameOf = useAgentName();
  const api = useMemo(() => createKanbanApi(client, { board }), [client, board]);
  useEffect(() => () => api.dispose(), [api]);

  const [stats, setStats] = useState<KanbanBoardStats | null>(null);
  const [workflow, setWorkflow] = useState(DEFAULT_WORKFLOW);
  const [loading, setLoading] = useState(connected && !!board);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);

  const load = useCallback(async () => {
    if (!connected || !board) {
      seqRef.current++;
      setLoading(false);
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [statsRes, workflowRes] = await Promise.allSettled([
        api.fetchStats(), api.fetchWorkflow(),
      ]);
      if (seq !== seqRef.current) return;
      if (statsRes.status === 'rejected') throw statsRes.reason;
      setStats(statsRes.value);
      setWorkflow(workflowRes.status === 'fulfilled' ? normalizeWorkflow(workflowRes.value) : DEFAULT_WORKFLOW);
      setLoading(false);
    } catch (e) {
      if (seq !== seqRef.current) return;
      setError(describeKanbanFailure(e));
      setLoading(false);
    }
  }, [api, board, connected]);

  useEffect(() => {
    void load();
    return () => { seqRef.current++; };
  }, [load, reloadTick]);

  useEffect(() => {
    setStats(null);
    setWorkflow(DEFAULT_WORKFLOW);
    setError(null);
  }, [board]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const total = statsTotal(stats);
  const stageRows = stats ? statsStageRows(stats, workflow) : [];
  const namedAssignees = stats ? statsAssigneeRows(stats, workflow) : [];
  const assigneeRows: KanbanStatsAssigneeRow[] = namedAssignees.some((row) => row.unassigned)
    ? namedAssignees
    : [...namedAssignees, { name: '', unassigned: true, total: 0, breakdown: [] }];
  const maxStage = Math.max(1, ...stageRows.map((row) => row.count));
  const maxAssignee = Math.max(1, ...assigneeRows.map((row) => row.total));
  const readyAge = stats ? formatKanbanAge(stats.oldest_ready_age_seconds) : '';

  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );

  let body: React.ReactNode;
  if (!board) {
    body = (
      <EmptyState icon="circle-alert" title="ボードが指定されていません"
        body="ボードを開き直してから統計を表示してください。"
        style={{ flex: 0, paddingVertical: 28, paddingHorizontal: 8 }} />
    );
  } else if (loading && !stats) {
    body = <KanbanLoading label="統計を読み込んでいます" />;
  } else if (error && !stats) {
    body = <Notice tone="error" text={error} action="再試行" onAction={() => setReloadTick((tick) => tick + 1)} />;
  } else if (!stats) {
    body = (
      <EmptyState icon="cloud-off" title="サーバーにつながっていません"
        body="つながると、ボードの統計を表示します。"
        style={{ flex: 0, paddingVertical: 28, paddingHorizontal: 8 }} />
    );
  } else {
    body = (
      <>
        {error ? (
          <Notice tone="error" text={error} action="再試行" onAction={() => setReloadTick((tick) => tick + 1)} />
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View accessible accessibilityLabel={`合計 ${total} 件`}
            style={{ flex: 1, borderRadius: 22, backgroundColor: theme.fill, paddingHorizontal: 16, paddingTop: 13, paddingBottom: 9 }}>
            <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>合計</Text>
            <Text style={{ ...TABULAR_NUMS, ...fontStyle('800'), fontSize: 38, lineHeight: 48, color: theme.fg }}>
              {total}
            </Text>
          </View>
          <View accessible accessibilityLabel={`最長の Ready 待ち、${readyAge || 'なし'}`}
            style={{ flex: 1.5, borderRadius: 22, backgroundColor: theme.fill, paddingHorizontal: 16, paddingTop: 13, paddingBottom: 9 }}>
            <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>最長の Ready 待ち</Text>
            {readyAge ? (
              <Text style={{ ...TABULAR_NUMS, ...fontStyle('800'), fontSize: 30, lineHeight: 48, color: theme.fg }}>
                {readyAge}
              </Text>
            ) : (
              <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 48, color: theme.fg2 }}>
                Ready のタスクはありません
              </Text>
            )}
          </View>
        </View>

        <SectionHeading title="ステータス別" />
        <View>
          {stageRows.map((row) => (
            <View key={row.key} accessible accessibilityLabel={`${row.label}、${row.count} 件`}
              style={{ minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text numberOfLines={1} style={{ width: 96, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                {row.label}
              </Text>
              <Bar count={row.count} max={maxStage} />
              <Text style={{ width: 28, textAlign: 'right', ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                {row.count}
              </Text>
            </View>
          ))}
        </View>

        <SectionHeading title="担当別" />
        <View>
          {assigneeRows.map((row) => {
            const display = row.unassigned ? UNASSIGNED_STATS_LABEL : nameOf(row.name);
            const breakdown = row.breakdown.map((part) => `${part.label} ${part.count}`).join('・');
            return (
              <View key={row.unassigned ? '__unassigned__' : row.name} accessible
                accessibilityLabel={`${display}、${row.total} 件${breakdown ? `、${breakdown}` : ''}`}
                style={{ minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {row.unassigned ? (
                  <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ ...fontStyle('600'), fontSize: 12, color: theme.fg2 }}>–</Text>
                  </View>
                ) : (
                  <AssigneeFace name={row.name} size={30} />
                )}
                <Text numberOfLines={1} style={{ width: 88, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                  {display}
                </Text>
                <Bar count={row.total} max={maxAssignee} />
                <Text style={{ width: 28, textAlign: 'right', ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                  {row.total}
                </Text>
              </View>
            );
          })}
        </View>

        <Text style={{ marginTop: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          アーカイブしたタスクは含みません。
        </Text>
      </>
    );
  }

  return (
    <MockPage
      title="ボードの統計"
      onBack={() => navigation.goBack()}
      refreshControl={refreshControl}
    >
      <View style={{ gap: 10 }}>
        {connected || !stats ? null : <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" />}
        {body}
      </View>
    </MockPage>
  );
}
