// Live worker card for a running task: matched by `task_id` from
// `GET /workers/active`, showing PID, profile, start time and heartbeat
// freshness (2+ minutes without a heartbeat gets the amber stale warning).
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Card } from '../../components';
import type { KanbanActiveWorker } from '../../hermes/kanban/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { MetaRow } from './detail-parts';
import { formatTaskTime } from './kanban-logic';
import { heartbeatInfo } from './kanban-phase3-logic';
import { SectionTitle, useAgentName, WarnCallout } from './parts';

export interface TaskLiveWorkerCardProps {
  worker: KanbanActiveWorker | null;
  /** Override for tests; defaults to Date.now() each render. */
  nowMs?: number;
}

export function TaskLiveWorkerCard({ worker, nowMs }: TaskLiveWorkerCardProps) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  // Keep the freshness label (and stale warning) current without network polling.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!worker) return;
    const timer = setInterval(() => setTick((value) => value + 1), 10_000);
    return () => clearInterval(timer);
  }, [worker]);
  void tick;
  if (!worker) return null;
  const effectiveNowMs = nowMs ?? Date.now();
  const heartbeat = heartbeatInfo(worker.last_heartbeat_at, effectiveNowMs);
  const started = worker.started_at ? formatTaskTime(worker.started_at) : '';
  const profile = worker.profile || worker.task_assignee || '';
  const pid = worker.worker_pid != null ? String(worker.worker_pid) : '—';

  return (
    <View style={{ gap: 8 }}>
      <SectionTitle style={{ paddingHorizontal: 2 }}>実行中のワーカー</SectionTitle>
      <Card>
        <MetaRow first label="ワーカー PID">
          <Text selectable style={{ ...TABULAR_NUMS, ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: theme.fg }}>{pid}</Text>
        </MetaRow>
        <MetaRow label="プロファイル">
          <Text style={{ ...fontStyle('500'), fontSize: 14, lineHeight: 21, color: theme.fg }}>
            {profile ? nameOf(profile) : '不明'}
          </Text>
        </MetaRow>
        <MetaRow label="開始" value={started || '不明'} />
        <MetaRow label="Heartbeat">
          <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: heartbeat.stale ? theme.red : theme.fg }}>
            {heartbeat.label}
          </Text>
        </MetaRow>
      </Card>
      {heartbeat.stale ? (
        <WarnCallout title="心拍が遅れています">
          {`ワーカーから 2 分以上 Heartbeat が届いていません（${heartbeat.label}）。ワーカーが停止している可能性があります。`}
        </WarnCallout>
      ) : null}
    </View>
  );
}
