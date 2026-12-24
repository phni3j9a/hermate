// Board stats sheet (Phase 4), opened from the board menu: `GET /stats`
// rendered with the board's workflow stage order/labels, per-assignee totals
// including a 未割当 row, the oldest Ready wait humanised in Japanese, and a
// refresh control. Viewing only (works in read-only mode too).
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  BottomSheet, EmptyState, PillButton, Spinner,
} from '../../components';
import type { KanbanApi } from '../../hermes/kanban/kanban-api';
import type { KanbanBoardStats, KanbanWorkflow } from '../../hermes/kanban/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Note, Notice } from '../connectors/parts';
import { describeKanbanFailure, formatTaskTime } from './kanban-logic';
import {
  oldestReadyAgeText, statsAssigneeRows, statsStageRows, statsTotal, UNASSIGNED_STATS_LABEL,
} from './kanban-phase4-logic';
import { AssigneeFace, KanbanLoading, SectionTitle, useAgentName } from './parts';

export interface StatsSheetProps {
  visible: boolean;
  api: KanbanApi;
  workflow: KanbanWorkflow;
  onClose: () => void;
}

export function StatsSheet({ visible, api, workflow, onClose }: StatsSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const nameOf = useAgentName();

  const [stats, setStats] = useState<KanbanBoardStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);
  const apiRef = useRef(api);

  useEffect(() => {
    if (!visible) {
      seqRef.current++;
      setLoading(false);
      setError(null);
      setStats(null);
      return;
    }
    if (apiRef.current !== api) {
      apiRef.current = api;
      setStats(null);
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    void api.fetchStats().then((result) => {
      if (seq !== seqRef.current) return;
      setStats(result);
      setLoading(false);
    }).catch((e) => {
      if (seq !== seqRef.current) return;
      setError(describeKanbanFailure(e));
      setLoading(false);
    });
    return () => { seqRef.current++; };
  }, [visible, api, reloadTick]);

  const total = statsTotal(stats);
  const stageRows = stats ? statsStageRows(stats, workflow) : [];
  const assigneeRows = stats ? statsAssigneeRows(stats, workflow) : [];
  const nowText = stats && Number.isFinite(stats.now) && stats.now > 0 ? formatTaskTime(stats.now) : '';
  const scrollMax = Math.max(180, Math.min(height * 0.6, height - 270));
  const sub = { ...fontStyle('400'), fontSize: 13, lineHeight: 19, color: theme.fg2 } as const;
  const maxStage = Math.max(1, ...stageRows.map((row) => row.count));
  const maxAssignee = Math.max(1, ...assigneeRows.map((row) => row.total));
  const readyAge = stats ? oldestReadyAgeText(stats.oldest_ready_age_seconds) : '';
  const hasReadyAge = stats != null && stats.oldest_ready_age_seconds != null;

  const bar = (count: number, max: number) => (
    <View style={{ flex: 1, height: 18, borderRadius: 7, backgroundColor: theme.fill, overflow: 'hidden' }}>
      {count > 0 ? (
        <View style={{ width: `${Math.max(4, Math.round((count / max) * 100))}%`, height: '100%', borderRadius: 7, backgroundColor: theme.fg }} />
      ) : null}
    </View>
  );

  return (
    <BottomSheet visible={visible} onClose={onClose} title="ボードの統計">
      <View style={{ gap: 10, paddingTop: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 2 }}>
          <Text style={{ flex: 1, ...sub }}>
            {nowText ? `基準時刻: ${nowText}` : 'アーカイブされたタスクは含みません'}
          </Text>
          <PillButton
            label={loading ? '更新中…' : '更新'}
            icon={loading ? undefined : 'refresh-cw'}
            leading={loading ? <Spinner size={14} /> : undefined}
            disabled={loading}
            accessibilityLabel="統計を更新"
            onPress={() => setReloadTick((tick) => tick + 1)}
          />
        </View>

        <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 14, paddingBottom: 8 }}>
          {loading && !stats ? (
            <KanbanLoading label="統計を読み込んでいます" />
          ) : error && !stats ? (
            <Notice tone="error" text={error} action="再試行"
              onAction={() => setReloadTick((tick) => tick + 1)} />
          ) : !stats ? null : (
            <>
              {error ? (
                <Notice tone="error" text={error} action="再試行"
                  onAction={() => setReloadTick((tick) => tick + 1)} />
              ) : null}
              {total === 0 ? (
                <EmptyState icon="activity" title="タスクはありません"
                  body="このボードにはまだタスクがありません。カードを作成すると件数や待ち時間が表示されます。"
                  style={{ flex: 0, paddingVertical: 28, paddingHorizontal: 16 }} />
              ) : (
                <>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View accessible accessibilityLabel={`合計 ${total} 件`}
                      style={{ flex: 1, borderRadius: 22, backgroundColor: theme.fill, paddingHorizontal: 16, paddingTop: 13, paddingBottom: 10 }}>
                      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>合計</Text>
                      <Text style={{ ...TABULAR_NUMS, ...fontStyle('800'), fontSize: 38, lineHeight: 48, color: theme.fg }}>
                        {total}
                        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 22, color: theme.fg }}> 件</Text>
                      </Text>
                    </View>
                    <View accessible accessibilityLabel={`最長の Ready 待ち、${readyAge}`}
                      style={{ flex: 1.5, borderRadius: 22, backgroundColor: theme.fill, paddingHorizontal: 16, paddingTop: 13, paddingBottom: 10 }}>
                      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>最長の Ready 待ち</Text>
                      {hasReadyAge ? (
                        <Text style={{ ...TABULAR_NUMS, ...fontStyle('800'), fontSize: 28, lineHeight: 48, color: theme.fg }}>
                          {readyAge}
                        </Text>
                      ) : (
                        <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 48, color: theme.fg2 }}>
                          Ready のタスクはありません
                        </Text>
                      )}
                    </View>
                  </View>

                  <View style={{ gap: 4 }}>
                    <SectionTitle>ステータス別</SectionTitle>
                    <View style={{ paddingTop: 2 }}>
                      {stageRows.map((row) => (
                        <View key={row.key} accessible accessibilityLabel={`${row.label}、${row.count} 件`}
                          style={{ minHeight: 40, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <Text numberOfLines={1} style={{ width: 96, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                            {row.label}
                          </Text>
                          {bar(row.count, maxStage)}
                          <Text style={{ width: 30, textAlign: 'right', ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                            {row.count}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>

                  <View style={{ gap: 4 }}>
                    <SectionTitle>担当者別</SectionTitle>
                    {assigneeRows.length ? (
                      <View style={{ paddingTop: 2 }}>
                        {assigneeRows.map((row) => {
                          const display = row.unassigned ? UNASSIGNED_STATS_LABEL : nameOf(row.name);
                          const breakdown = row.breakdown
                            .map((part) => `${part.label} ${part.count}`)
                            .join('・');
                          return (
                            <View key={row.unassigned ? '__unassigned__' : row.name}
                              accessible
                              accessibilityLabel={`${display}、${row.total} 件${breakdown ? `、${breakdown}` : ''}`}
                              style={{ paddingVertical: 6, gap: 4 }}>
                              <View style={{ minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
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
                                {bar(row.total, maxAssignee)}
                                <Text style={{ width: 30, textAlign: 'right', ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                                  {row.total}
                                </Text>
                              </View>
                              {breakdown ? (
                                <Text numberOfLines={2} style={{ paddingLeft: 38, ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 }}>
                                  {breakdown}
                                </Text>
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                    ) : (
                      <Note icon="info">担当が割り当てられたタスクはありません。</Note>
                    )}
                  </View>

                  <Note icon="info">件数はアーカイブされたタスクを含みません。</Note>
                </>
              )}
            </>
          )}
        </ScrollView>
      </View>
    </BottomSheet>
  );
}
