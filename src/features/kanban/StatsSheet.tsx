// Board stats sheet (Phase 4), opened from the board menu: `GET /stats`
// rendered with the board's workflow stage order/labels, per-assignee totals
// including a 未割当 row, the oldest Ready wait humanised in Japanese, and a
// refresh control. Viewing only (works in read-only mode too).
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, BottomSheet, Card, EmptyState, PillButton, Separator, Spinner,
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
  const sub = { ...fontStyle('400'), fontSize: 12.5, lineHeight: 18, color: theme.fg2 } as const;

  return (
    <BottomSheet visible={visible} onClose={onClose} title="ボード統計">
      <View style={{ gap: 10, paddingTop: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4 }}>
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
          contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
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
                  <Card>
                    <View style={{ padding: 14, gap: 10 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                        <Text style={{ flex: 1, ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>合計</Text>
                        <Text style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 22, lineHeight: 28, color: theme.fg }}>
                          {`${total} 件`}
                        </Text>
                      </View>
                      <Separator left={0} />
                      <View accessible
                        accessibilityLabel={`最古の Ready 待ち、${oldestReadyAgeText(stats.oldest_ready_age_seconds)}`}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <AppIcon name="hourglass" size={16} strokeWidth={2.1} color={theme.fg2} />
                        <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg2 }}>
                          最古の Ready 待ち
                        </Text>
                        <Text style={{ ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: theme.fg }}>
                          {oldestReadyAgeText(stats.oldest_ready_age_seconds)}
                        </Text>
                      </View>
                    </View>
                  </Card>

                  <View style={{ gap: 8 }}>
                    <SectionTitle style={{ paddingHorizontal: 2 }}>ステータス別</SectionTitle>
                    <Card>
                      {stageRows.map((row, index) => (
                        <View key={row.key}>
                          {index > 0 ? <Separator left={12} /> : null}
                          <View accessible accessibilityLabel={`${row.label}、${row.count} 件`}
                            style={{ minHeight: 46, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Text style={{ width: 18, textAlign: 'center', fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{row.icon}</Text>
                            <Text style={{ flex: 1, ...fontStyle('500'), fontSize: 14.5, lineHeight: 21, color: theme.fg }}>{row.label}</Text>
                            <Text style={{ ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: theme.fg }}>
                              {`${row.count} 件`}
                            </Text>
                          </View>
                        </View>
                      ))}
                    </Card>
                  </View>

                  <View style={{ gap: 8 }}>
                    <SectionTitle style={{ paddingHorizontal: 2 }}>担当者別</SectionTitle>
                    {assigneeRows.length ? (
                      <Card>
                        {assigneeRows.map((row, index) => {
                          const display = row.unassigned ? UNASSIGNED_STATS_LABEL : nameOf(row.name);
                          const breakdown = row.breakdown
                            .map((part) => `${part.label} ${part.count}`)
                            .join('・');
                          return (
                            <View key={row.unassigned ? '__unassigned__' : row.name}>
                              {index > 0 ? <Separator left={12} /> : null}
                              <View accessible
                                accessibilityLabel={`${display}、${row.total} 件${breakdown ? `、${breakdown}` : ''}`}
                                style={{ minHeight: 54, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                {row.unassigned ? (
                                  <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
                                    <Text style={{ ...fontStyle('600'), fontSize: 12, color: theme.fg2 }}>–</Text>
                                  </View>
                                ) : (
                                  <AssigneeFace name={row.name} size={24} />
                                )}
                                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                                  <Text numberOfLines={1} style={{ fontSize: 14.5, ...fontStyle('500'), lineHeight: 21, color: theme.fg }}>
                                    {display}
                                  </Text>
                                  {breakdown ? (
                                    <Text numberOfLines={2} style={{ ...fontStyle('400'), fontSize: 12, lineHeight: 17, color: theme.fg2 }}>
                                      {breakdown}
                                    </Text>
                                  ) : null}
                                </View>
                                <Text style={{ ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: theme.fg }}>
                                  {`${row.total} 件`}
                                </Text>
                              </View>
                            </View>
                          );
                        })}
                      </Card>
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
